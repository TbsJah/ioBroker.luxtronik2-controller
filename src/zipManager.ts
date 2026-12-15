import { formatTimerSecondsToTime, timeStringToSeconds } from './convert';
import { isSimulationMode, recordDecision } from './decisionLogger';
import { writeLog } from './logger';
import { queueWrite } from './rawFunctions';
import { getDpPath, STATE_MAPPING } from './stateMapping';
import type { LuxtronikAdapter } from './types';
import { delay } from './utils';

// =========================================================
// CONSTANTS
// =========================================================

const CONSTANTS = {
	CMD_DEAERATE: 158,
	CMD_ZIP: 684,
	MODBUS_COIL_ZIP: 7,
	END_OF_DAY: 86340,
	WRITE_DELAY: 100,
	COUNTDOWN_TICK_MS: 5000, // Update-Intervall für Restlaufzeit (5s schont DB)
	PERSISTED_CONFIG_ID: 'hidden.zip_original_config',
	MAX_STOP_RETRIES: 3,
	STOP_RETRY_BASE_DELAY_MS: 5000, // 5s, 10s, 15s Backoff für unbestätigte Stopps / Rollbacks
	MAX_DURATION_SECONDS: 14400, // 4 Stunden Obergrenze (verhindert Node 32-Bit-Timer-Überlauf)
	MAX_NODE_TIMEOUT_MS: 2_147_483_647,
};

const CONTROLLER_BACKUP_KEYS = [
	'hotWaterCircPumpTimerTableSelected',
	'Zirkulation_MoSo_Start1',
	'Zirkulation_MoSo_End1',
	'Zirkulation_MoSo_Start2',
	'Zirkulation_MoSo_End2',
	'Zirkulation_MoSo_Start3',
	'Zirkulation_MoSo_End3',
	'Zirkulation_MoSo_Start4',
	'Zirkulation_MoSo_End4',
	'Zirkulation_MoSo_Start5',
	'Zirkulation_MoSo_End5',
	'hotWaterCircPumpOnTime',
	'hotWaterCircPumpOffTime',
] as const;

/** Pflicht-Schlüssel, die beim Regler-Eingriff überschrieben werden und vorab vollständig gesichert sein müssen */
const REQUIRED_CONTROLLER_BACKUP_KEYS = [
	'hotWaterCircPumpTimerTableSelected',
	'Zirkulation_MoSo_Start1',
	'Zirkulation_MoSo_End1',
	'Zirkulation_MoSo_Start2',
	'Zirkulation_MoSo_End2',
	'hotWaterCircPumpOnTime',
	'hotWaterCircPumpOffTime',
] as const;

// =========================================================
// LEGACY STATE ID MAPPINGS
// =========================================================
const LEGACY_DAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];

// =========================================================
// TYPES & INTERFACES
// =========================================================

/** Gesicherte Originalkonfiguration der Zirkulationspumpe vor einem temporären Eingriff */
export type ZipConfig = Partial<Record<keyof typeof STATE_MAPPING, ioBroker.StateValue | null>>;

/** Laufzeitzustand der ZIP je Adapter-Instanz (trennt bestätigten Betrieb von unbestätigtem Stopp) */
type ZipRuntimeState = 'idle' | 'running' | 'unconfirmed_stop';

// =========================================================
// PER-ADAPTER QUEUE, RETRY, GENERATION, RUNTIME & SHUTDOWN STATE
// =========================================================

/** Serielle Operationswarteschlange je Adapter-Instanz (verhindert Race Conditions bei parallelen Starts/Stopps) */
const zipOperationQueues = new WeakMap<LuxtronikAdapter, Promise<void>>();
/** Begrenzter Wiederholungs-Timer bei fehlgeschlagenem Stopp oder Rollback */
const zipStopRetryTimers = new WeakMap<LuxtronikAdapter, ioBroker.Timeout>();
/** Bestätigter Laufzeitzustand je Adapter-Instanz */
const zipRuntimeStates = new WeakMap<LuxtronikAdapter, ZipRuntimeState>();
/** Monotone Laufgeneration je Adapter-Instanz (verhindert, dass alte Timer-Stopps neue Verlängerungen abbrechen) */
const zipRunGenerations = new WeakMap<LuxtronikAdapter, number>();
/** Merker für Adapter-Instanzen im Shutdown (sperrt ausstehende Aktivierungen & Stopp-Retries) */
const shuttingDownAdapters = new WeakSet<LuxtronikAdapter>();
/** Merker für bereits angelegte Persistenz-Objekte je Adapter-Instanz */
const ensuredZipStorage = new WeakSet<LuxtronikAdapter>();

/**
 * Liefert die aktuelle Laufgeneration einer Adapter-Instanz.
 *
 * @param adapter Die aktuelle Adapter-Instanz.
 * @returns Aktuelle Laufgeneration.
 */
function getZipRunGeneration(adapter: LuxtronikAdapter): number {
	return zipRunGenerations.get(adapter) ?? 0;
}

/**
 * Erhöht die Laufgeneration einer Adapter-Instanz um 1 und liefert den neuen Wert.
 *
 * @param adapter Die aktuelle Adapter-Instanz.
 * @returns Neue Laufgeneration.
 */
function advanceZipRunGeneration(adapter: LuxtronikAdapter): number {
	const next = getZipRunGeneration(adapter) + 1;
	zipRunGenerations.set(adapter, next);
	return next;
}

/**
 * Reiht eine ZIP-Transaktion in die serielle Operationswarteschlange der Adapter-Instanz ein.
 *
 * @param adapter Die aktuelle Adapter-Instanz.
 * @param task Die auszuführende asynchrone Transaktion.
 * @returns Das Ergebnis der Transaktion.
 */
function enqueueZipOp<T>(adapter: LuxtronikAdapter, task: () => Promise<T>): Promise<T> {
	const previous = zipOperationQueues.get(adapter) ?? Promise.resolve();
	const next = previous.then(task, task);
	zipOperationQueues.set(
		adapter,
		next.then(
			() => undefined,
			() => undefined,
		),
	);
	return next;
}

/**
 * Löscht einen eventuell anstehenden Wiederholungs-Timer nach einem fehlgeschlagenen ZIP-Stopp.
 *
 * @param adapter Die aktuelle Adapter-Instanz.
 */
function clearZipStopRetryTimer(adapter: LuxtronikAdapter): void {
	const existing = zipStopRetryTimers.get(adapter);
	if (existing) {
		adapter.clearTimeout(existing);
		zipStopRetryTimers.delete(adapter);
	}
}

/**
 * Sperrt neue ZIP-Aktivierungen und Wiederholungs-Timer während der Shutdown-Phase des Adapters.
 *
 * @param adapter Die aktuelle Adapter-Instanz.
 */
export function prepareZipShutdown(adapter: LuxtronikAdapter): void {
	shuttingDownAdapters.add(adapter);
	clearZipStopRetryTimer(adapter);
}

/**
 * Hebt eine vorherige Shutdown-Sperre beim Adapterstart auf.
 *
 * @param adapter Die aktuelle Adapter-Instanz.
 */
export function resetZipShutdownState(adapter: LuxtronikAdapter): void {
	shuttingDownAdapters.delete(adapter);
	zipRuntimeStates.delete(adapter);
	zipRunGenerations.delete(adapter);
	clearZipStopRetryTimer(adapter);
}

// =========================================================
// HELPER FUNCTIONS
// =========================================================

/**
 * Validiert und begrenzt eine angeforderte ZIP-Laufzeit auf [1, MAX_DURATION_SECONDS].
 *
 * @param adapter Die aktuelle Adapter-Instanz.
 * @param durationSeconds Angeforderte Dauer in Sekunden.
 * @param fallbackSeconds Ersatzwert bei nicht-endlicher Eingabe.
 * @returns Begrenzte Dauer in ganzen Sekunden.
 */
function clampDurationSeconds(adapter: LuxtronikAdapter, durationSeconds: number, fallbackSeconds = 60): number {
	const raw = Number.isFinite(durationSeconds) ? Math.round(durationSeconds) : fallbackSeconds;
	if (raw > CONSTANTS.MAX_DURATION_SECONDS) {
		writeLog(
			`[ZIP] Requested duration (${raw}s) exceeds maximum allowed duration (${CONSTANTS.MAX_DURATION_SECONDS}s). Clamping to ${CONSTANTS.MAX_DURATION_SECONDS}s.`,
			'warn',
			adapter,
		);
		return CONSTANTS.MAX_DURATION_SECONDS;
	}
	return Math.max(1, raw);
}

/**
 * Prüft, ob ein ioBroker-State ein bestätigter, qualitativ gültiger Hardware-Messwert ist.
 *
 * @param state Der gelesene ioBroker-State.
 * @returns true, wenn `ack === true`, kein Qualitätsfehler gesetzt und ein nicht-leerer Wert vorhanden ist.
 */
function isConfirmedStateValue(state: ioBroker.State | null | undefined): state is ioBroker.State {
	return Boolean(
		state &&
		state.ack === true &&
		(state.q === undefined || state.q === 0) &&
		state.val !== undefined &&
		state.val !== null &&
		state.val !== '',
	);
}

/**
 * Liest eine endliche Zahl aus einem ioBroker-State oder liefert null.
 *
 * @param state Der gelesene ioBroker-State.
 * @returns Endliche Zahl oder null.
 */
function readFiniteNumber(state: ioBroker.State | null | undefined): number | null {
	if (!state || state.val === null || state.val === undefined || state.val === '') {
		return null;
	}
	const num = typeof state.val === 'number' ? state.val : Number(String(state.val).trim().replace(',', '.'));
	return Number.isFinite(num) ? num : null;
}

/**
 * Wandelt einen gesicherten Originalwert in einen gültigen Rohwert um oder liefert null, falls ungültig.
 *
 * @param val Der gesicherte Konfigurationswert.
 * @returns Endlicher numerischer Rohwert oder null.
 */
function parseRestorableRawValue(val: ioBroker.StateValue | null | undefined): number | null {
	if (val === null || val === undefined || val === '') {
		return null;
	}
	if (typeof val === 'string' && val.includes(':')) {
		const parsed = timeStringToSeconds(val);
		return Number.isFinite(parsed) ? parsed : null;
	}
	if (typeof val === 'boolean') {
		return val ? 1 : 0;
	}
	const num = Number(val);
	return Number.isFinite(num) ? num : null;
}

/**
 * Rechnet einen wiederhergestellten Hardware-Rohwert anhand der Mapping-Definition
 * in den passenden ioBroker-Anzeigewert um (z. B. Sekunden -> "HH:MM:SS" für Zeit-Strings).
 *
 * @param key Der betroffene Datenpunkt-Schlüssel im STATE_MAPPING.
 * @param rawVal Der zurückgeschriebene Hardware-Rohwert.
 * @param fallbackVal Ursprünglich gesicherter Wert als Fallback.
 * @returns Typgerechter ioBroker-Anzeigewert.
 */
function formatRestoredDisplayValue(
	key: keyof typeof STATE_MAPPING,
	rawVal: number,
	fallbackVal: ioBroker.StateValue,
): ioBroker.StateValue {
	const def = STATE_MAPPING[key];
	if (!def) {
		return fallbackVal;
	}
	if (def.type === 'string') {
		return formatTimerSecondsToTime(rawVal);
	}
	if (def.type === 'boolean') {
		return rawVal !== 0;
	}
	if (def.type === 'number') {
		const factor =
			typeof def.factor === 'number' && Number.isFinite(def.factor) && def.factor !== 0 ? def.factor : 1;
		return factor !== 1 ? rawVal / factor : rawVal;
	}
	return fallbackVal;
}

/**
 * Prüft, ob alle Pflicht-Parameter, die beim Regler-Eingriff überschrieben werden,
 * mit gültigen, wiederherstellbaren Originalwerten gesichert sind.
 *
 * @param config Die vorbereitete Originalkonfiguration.
 * @returns Liste fehlender oder ungültiger Pflicht-Schlüssel (leer = vollständig).
 */
function findMissingOriginalBackupKeys(config: ZipConfig): string[] {
	const missing: string[] = [];
	for (const key of REQUIRED_CONTROLLER_BACKUP_KEYS) {
		if (parseRestorableRawValue(config[key]) === null) {
			missing.push(key);
		}
	}
	return missing;
}

/**
 * Liest den aktuellen Rohwert (0 oder 1) eines booleschen Hardware-Registers aus RAM-Cache oder bestätigtem State.
 *
 * @param adapter Die aktuelle Adapter-Instanz.
 * @param key Der Datenpunkt-Schlüssel.
 * @param luxId Die zugehörige Luxtronik-Register-ID.
 * @returns 1 falls aktiv, sonst 0.
 */
async function readCurrentRawFlag(
	adapter: LuxtronikAdapter,
	key: keyof typeof STATE_MAPPING,
	luxId: number,
): Promise<number> {
	const cached = adapter.currentRawParams?.[luxId];
	if (typeof cached === 'number' && Number.isFinite(cached)) {
		return cached !== 0 ? 1 : 0;
	}
	const dpPath = getDpPath(key);
	if (dpPath) {
		const st = await adapter.getStateAsync(dpPath);
		if (isConfirmedStateValue(st)) {
			return st.val === true || st.val === 1 || String(st.val) === '1' ? 1 : 0;
		}
	}
	return 0;
}

/**
 * Best-Effort-Aktualisierung eines reinen Anzeige-/Steuer-States ohne Abbruch der Hardware-Logik.
 *
 * @param adapter Die aktuelle Adapter-Instanz.
 * @param stateId Die relative State-ID.
 * @param val Der neue Wert.
 * @param useChangedOnly Nutzt `setStateChangedAsync`, falls true.
 */
async function safeUpdateDisplayState(
	adapter: LuxtronikAdapter,
	stateId: string | undefined,
	val: ioBroker.StateValue,
	useChangedOnly = true,
): Promise<void> {
	if (!stateId) {
		return;
	}
	try {
		if (useChangedOnly) {
			await adapter.setStateChangedAsync(stateId, { val, ack: true });
		} else {
			await adapter.setState(stateId, { val, ack: true });
		}
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`[ZIP] Non-critical display state update failed for '${stateId}': ${msg}`, 'warn', adapter);
	}
}

/**
 * Markiert einen unbestätigten Stopp- oder Rollback-Zustand sichtbar über `Virtual_ZIP_Status = true`
 * und plant bis zu `MAX_STOP_RETRIES` begrenzte, generationsgebundene Wiederholungen.
 *
 * @param adapter Die aktuelle Adapter-Instanz.
 * @param failedTargets Liste fehlgeschlagener Ziele für die Protokollierung.
 * @param isShutdown Gibt an, ob der Vorgang während onUnload stattfindet.
 * @param retryAttempt Bisherige Anzahl der Wiederholungen (0 = Erstversuch).
 */
async function handleUnconfirmedStopOrRollback(
	adapter: LuxtronikAdapter,
	failedTargets: string[],
	isShutdown: boolean,
	retryAttempt: number,
): Promise<void> {
	zipRuntimeStates.set(adapter, 'unconfirmed_stop');
	await safeUpdateDisplayState(adapter, getDpPath('Virtual_ZIP_Remaining_Time'), 0, true);
	await safeUpdateDisplayState(adapter, getDpPath('Virtual_ZIP_Status'), true, true);

	if (!isShutdown && !shuttingDownAdapters.has(adapter)) {
		const nextAttempt = retryAttempt + 1;
		if (nextAttempt <= CONSTANTS.MAX_STOP_RETRIES) {
			const retryDelayMs = CONSTANTS.STOP_RETRY_BASE_DELAY_MS * nextAttempt;
			const retryGeneration = getZipRunGeneration(adapter);
			writeLog(
				`[ZIP] Stop/rollback NOT fully confirmed (failed target(s): ${failedTargets.join(', ') || 'unknown'}). Keeping Virtual_ZIP_Status=true and scheduling bounded retry ${nextAttempt}/${CONSTANTS.MAX_STOP_RETRIES} in ${Math.round(retryDelayMs / 1000)}s.`,
				'warn',
				adapter,
			);
			clearZipStopRetryTimer(adapter);
			const retryHandle = adapter.setTimeout(() => {
				zipStopRetryTimers.delete(adapter);
				if (!shuttingDownAdapters.has(adapter)) {
					void enqueueZipOp(adapter, () =>
						stopZipAndDeaerationInternal(adapter, false, nextAttempt, retryGeneration),
					);
				}
			}, retryDelayMs);
			if (retryHandle) {
				zipStopRetryTimers.set(adapter, retryHandle);
			}
		} else {
			writeLog(
				`[ZIP] Stop/rollback NOT confirmed after ${CONSTANTS.MAX_STOP_RETRIES} retries (failed target(s): ${failedTargets.join(', ') || 'unknown'}). Giving up automatic retries; Virtual_ZIP_Status remains true!`,
				'error',
				adapter,
			);
		}
	} else {
		writeLog(
			`[ZIP] Stop/rollback NOT fully confirmed during shutdown (failed target(s): ${failedTargets.join(', ') || 'unknown'}). Keeping Virtual_ZIP_Status=true for recovery on next start.`,
			'error',
			adapter,
		);
	}
}

/**
 * Sichert oder löscht die persistente Kopie von `originalZipConfig` im hidden-Ordner (Crash-Schutz).
 * Wirft beim Sichern (`config !== null`) Fehler explizit weiter, damit kein Hardware-Eingriff ohne gültige Sicherung startet.
 *
 * @param adapter Die aktuelle Adapter-Instanz.
 * @param config Die zu sichernde Originalkonfiguration oder null zum Löschen.
 */
async function persistOriginalZipConfig(adapter: LuxtronikAdapter, config: ZipConfig | null): Promise<void> {
	try {
		if (!ensuredZipStorage.has(adapter)) {
			await adapter.setObjectNotExistsAsync('hidden', {
				type: 'folder',
				common: { name: 'Hidden System Data' },
				native: {},
			});
			await adapter.setObjectNotExistsAsync(CONSTANTS.PERSISTED_CONFIG_ID, {
				type: 'state',
				common: {
					name: 'Persisted original ZIP configuration for crash recovery',
					type: 'string',
					role: 'json',
					read: true,
					write: false,
				},
				native: {},
			});
			ensuredZipStorage.add(adapter);
		}
		await adapter.setState(CONSTANTS.PERSISTED_CONFIG_ID, {
			val: config ? JSON.stringify(config) : '',
			ack: true,
		});
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		if (config !== null) {
			writeLog(
				`[ZIP] Failed to persist original ZIP config before hardware modification: ${msg}`,
				'error',
				adapter,
			);
			throw err instanceof Error ? err : new Error(msg);
		}
		writeLog(`[ZIP] Failed to clear persisted original ZIP config after restore: ${msg}`, 'warn', adapter);
	}
}

/**
 * Lädt eine eventuell aus einem früheren Lauf/Absturz persistierte Originalkonfiguration.
 *
 * @param adapter Die aktuelle Adapter-Instanz.
 * @returns Das geladene Konfigurationsobjekt oder null.
 */
async function loadPersistedOriginalZipConfig(adapter: LuxtronikAdapter): Promise<ZipConfig | null> {
	try {
		const state = await adapter.getStateAsync(CONSTANTS.PERSISTED_CONFIG_ID);
		if (!state || typeof state.val !== 'string' || state.val.trim() === '') {
			return null;
		}
		const parsed = JSON.parse(state.val);
		if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
			return parsed as ZipConfig;
		}
		return null;
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`[ZIP] Could not parse persisted original ZIP config: ${msg}`, 'warn', adapter);
		return null;
	}
}

/**
 * Schützt den Speicher durch Read-Before-Write direkt auf Rohwert-Ebene.
 * Überspringt den Schreibvorgang nur dann, wenn ein bestätigter State (ack: true) und der Rohparameter-Cache bereits übereinstimmen.
 *
 * @param adapter Die aktuelle Adapter-Instanz.
 * @param key Der betroffene Datenpunkt-Schlüssel.
 * @param luxId Die Luxtronik-ID.
 * @param rawValue Der rohe Messwert.
 * @param skipDelay Überspringt die künstliche Wartezeit (z. B. beim Shutdown).
 * @returns true, wenn tatsächlich ein Hardware-Schreibbefehl gesendet wurde.
 */
async function safeRawWrite(
	adapter: LuxtronikAdapter,
	key: keyof typeof STATE_MAPPING,
	luxId: number,
	rawValue: number,
	skipDelay = false,
): Promise<boolean> {
	const dpPath = getDpPath(key);
	if (!dpPath) {
		return false;
	}

	const state = await adapter.getStateAsync(dpPath);
	const cachedRaw = adapter.currentRawParams?.[luxId];
	const cacheMatches = cachedRaw === undefined || cachedRaw === rawValue;

	if (isConfirmedStateValue(state) && cacheMatches) {
		let currentRaw: number | null = null;

		if (typeof state.val === 'boolean') {
			currentRaw = state.val ? 1 : 0;
		} else if (typeof state.val === 'number') {
			currentRaw = state.val;
		} else if (typeof state.val === 'string') {
			const parsed = timeStringToSeconds(state.val);
			currentRaw = Number.isFinite(parsed) ? parsed : null;
		}

		if (currentRaw === rawValue) {
			if (adapter.isDebugLogActive) {
				writeLog(
					`[SafeWrite] Value for '${key}' is already at target (${rawValue}). Write blocked!`,
					'debug',
					adapter,
				);
			}
			return false;
		}
	}

	if (adapter.isDebugLogActive) {
		writeLog(`[SafeWrite] Change detected. Writing ${rawValue} to register ${luxId} (${key})...`, 'debug', adapter);
	}
	await queueWrite(adapter, luxId, rawValue);

	if (!skipDelay) {
		await delay(adapter, CONSTANTS.WRITE_DELAY);
	}
	return true;
}

/**
 * Stoppt sowohl den Haupt-Timeout als auch das Countdown-Intervall der ZIP.
 *
 * @param adapter Die aktuelle Adapter-Instanz.
 */
function clearZipTimer(adapter: LuxtronikAdapter): void {
	if (adapter.zipTimer) {
		adapter.clearTimeout(adapter.zipTimer);
		adapter.zipTimer = undefined;
	}
	if (adapter.zipCountdownInterval) {
		adapter.clearInterval(adapter.zipCountdownInterval);
		adapter.zipCountdownInterval = undefined;
	}
	adapter.zipEndTime = undefined;
}

/**
 * Startet bzw. verlängert den Haupt-Abschalttimer und den sichtbaren Restlaufzeit-Countdown.
 * Bindet jeden Abschalttimer an eine eindeutige Laufgeneration und prüft ausdrücklich,
 * ob ein gültiger Ersatz-Timer erzeugt wurde, BEVOR bestehende Timer gelöscht werden.
 *
 * @param adapter Die aktuelle Adapter-Instanz.
 * @param durationSeconds Die Dauer in Sekunden.
 * @param onTimeoutCallback Callback mit zugehöriger Laufgeneration, wenn der Timer abläuft.
 * @returns true, wenn der Abschalttimer erfolgreich geplant wurde; sonst false (bestehende Timer bleiben unberührt).
 */
async function startZipTimerAndCountdown(
	adapter: LuxtronikAdapter,
	durationSeconds: number,
	onTimeoutCallback: (generation: number) => Promise<void>,
): Promise<boolean> {
	const remainingDp = getDpPath('Virtual_ZIP_Remaining_Time');
	const clampedSeconds = clampDurationSeconds(adapter, durationSeconds, 60);
	const timeoutMs = Math.min(clampedSeconds * 1000, CONSTANTS.MAX_NODE_TIMEOUT_MS);
	const nextEndTime = Date.now() + timeoutMs;
	const nextGeneration = getZipRunGeneration(adapter) + 1;

	// 1. Ersatz-Abschalttimer zuerst synchron anlegen und Ergebnis explizit prüfen
	const newZipTimer = adapter.setTimeout(() => {
		if (adapter.zipTimer === newZipTimer) {
			clearZipTimer(adapter);
		}
		void onTimeoutCallback(nextGeneration).catch((err: unknown) => {
			const msg = err instanceof Error ? err.message : String(err);
			writeLog(`[ZIP] Error in scheduled ZIP shutoff callback: ${msg}`, 'error', adapter);
		});
	}, timeoutMs);

	if (!newZipTimer) {
		writeLog(
			'[ZIP] Failed to schedule shutoff timer (adapter.setTimeout returned no handle). Existing timer left untouched.',
			'error',
			adapter,
		);
		return false;
	}

	// 2. Laufgeneration verbindlich auf den neuen Timer fortschreiben
	zipRunGenerations.set(adapter, nextGeneration);

	// 3. Countdown-Intervall anlegen (Fehler hier darf den Abschalttimer nicht verhindern)
	let newCountdownInterval: ioBroker.Interval | undefined;
	try {
		newCountdownInterval = adapter.setInterval(() => {
			if (!adapter.zipEndTime || getZipRunGeneration(adapter) !== nextGeneration) {
				return;
			}
			const remaining = Math.max(0, Math.round((adapter.zipEndTime - Date.now()) / 1000));
			void safeUpdateDisplayState(adapter, remainingDp, remaining, true);
		}, CONSTANTS.COUNTDOWN_TICK_MS);
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(
			`[ZIP] Countdown interval could not be created (shutoff timer remains active): ${msg}`,
			'warn',
			adapter,
		);
	}

	// 4. Erst nach bestätigter Ersatzplanung die bisherigen Timer ablösen
	const prevZipTimer = adapter.zipTimer;
	const prevCountdownInterval = adapter.zipCountdownInterval;

	adapter.zipTimer = newZipTimer;
	adapter.zipCountdownInterval = newCountdownInterval;
	adapter.zipEndTime = nextEndTime;

	if (prevZipTimer && prevZipTimer !== newZipTimer) {
		adapter.clearTimeout(prevZipTimer);
	}
	if (prevCountdownInterval && prevCountdownInterval !== newCountdownInterval) {
		adapter.clearInterval(prevCountdownInterval);
	}

	// 5. Anzeige der Restlaufzeit best-effort aktualisieren — darf den Abschalttimer niemals gefährden
	await safeUpdateDisplayState(adapter, remainingDp, clampedSeconds, true);
	return true;
}

/**
 * Liefert Präfix und End-Suffix für die Zirkulations-Zeittabelle eines bestimmten Wochentags.
 *
 * @param tableMode Aktiver Tabellenmodus (0 = Woche, 1 = 5+2, 2 = Tage).
 * @param dayOfWeek Wochentag (0 = Sonntag .. 6 = Samstag).
 * @returns Präfix und Suffix für die zugehörigen State-Keys.
 */
function getZipSchedulePrefix(tableMode: number, dayOfWeek: number): { prefix: string; endSuffix: string } {
	if (tableMode === 1) {
		return {
			prefix: dayOfWeek >= 1 && dayOfWeek <= 5 ? 'Zirkulation_MoFr' : 'Zirkulation_SaSo',
			endSuffix: 'Ende',
		};
	}
	if (tableMode === 2) {
		return {
			prefix: `Zirkulation_${LEGACY_DAYS[dayOfWeek]}`,
			endSuffix: 'Ende',
		};
	}
	return {
		prefix: 'Zirkulation_MoSo',
		endSuffix: 'End',
	};
}

/**
 * Liest alle 5 Zeitfenster (Start/Ende in Sekunden) für ein Tabellenpräfix aus.
 *
 * @param adapter Die aktuelle Adapter-Instanz.
 * @param prefix Das Tabellenpräfix.
 * @param endSuffix Das Suffix für Endzeiten ('End' oder 'Ende').
 * @returns Liste gültiger [startSec, endSec]-Paare.
 */
async function readZipScheduleSlots(
	adapter: LuxtronikAdapter,
	prefix: string,
	endSuffix: string,
): Promise<[number, number][]> {
	const slotPromises = Array.from({ length: 5 }, (_, idx) => {
		const i = idx + 1;
		return Promise.all([
			adapter.getStateAsync(getDpPath(`${prefix}_Start${i}`)),
			adapter.getStateAsync(getDpPath(`${prefix}_${endSuffix}${i}`)),
		]);
	});

	const rawSlots = await Promise.all(slotPromises);
	const validSlots: [number, number][] = [];

	for (const [startState, endState] of rawSlots) {
		if (!startState || startState.val === null || startState.val === undefined) {
			continue;
		}
		if (!endState || endState.val === null || endState.val === undefined) {
			continue;
		}

		const startSec =
			typeof startState.val === 'number' ? startState.val : timeStringToSeconds(String(startState.val));
		const endSec = typeof endState.val === 'number' ? endState.val : timeStringToSeconds(String(endState.val));

		if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || startSec === endSec) {
			continue;
		}
		validSlots.push([startSec, endSec]);
	}

	return validSlots;
}

/**
 * Dynamically checks whether the current time is enabled for circulation according to the Luxtronik schedules,
 * including overnight windows (e.g. 22:00-06:00) and overhanging windows from the previous day.
 *
 * @param adapter Die aktuelle Adapter-Instanz.
 * @returns true, wenn Zirkulation laut Zeitprogramm aktuell erlaubt ist.
 */
async function isZipAllowedBySchedule(adapter: LuxtronikAdapter): Promise<boolean> {
	const config = adapter.config;

	// Bei Modbus oder deaktivierten Hardware-Timern immer freigeben
	if (config.zip_control_mode === 'modbus' || config.zip_lWP_aktiv === true) {
		return true;
	}

	try {
		const tableState = await adapter.getStateAsync(getDpPath('hotWaterCircPumpTimerTableSelected'));
		const tableMode = tableState ? Number(tableState.val) : 0;

		const now = new Date();
		const day = now.getDay();
		const prevDay = (day + 6) % 7;
		const currentSeconds = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();

		// 1. Slots des aktuellen Tages prüfen
		const todaySpec = getZipSchedulePrefix(tableMode, day);
		const todaySlots = await readZipScheduleSlots(adapter, todaySpec.prefix, todaySpec.endSuffix);

		for (const [startSec, endSec] of todaySlots) {
			if (startSec < endSec) {
				if (currentSeconds >= startSec && currentSeconds < endSec) {
					return true;
				}
			} else {
				// Über-Mitternacht-Fenster (z. B. 22:00 - 06:00 oder 22:00 - 00:00)
				if (currentSeconds >= startSec) {
					return true;
				}
			}
		}

		// 2. Überhängende Mitternachts-Slots des Vortages prüfen
		const prevSpec = getZipSchedulePrefix(tableMode, prevDay);
		const prevSlots =
			prevSpec.prefix === todaySpec.prefix
				? todaySlots
				: await readZipScheduleSlots(adapter, prevSpec.prefix, prevSpec.endSuffix);

		for (const [startSec, endSec] of prevSlots) {
			if (startSec > endSec && endSec > 0 && currentSeconds < endSec) {
				return true;
			}
		}

		return false;
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		if (adapter.isDebugLogActive) {
			writeLog(`[ZIP] Error during schedule check: ${msg}`, 'error', adapter);
		}
		return true;
	}
}

// =========================================================
// INTERNE SERIALISIERTE KERNFUNKTIONEN
// =========================================================

/**
 * Interne Implementierung zur Wiederherstellung der Originalkonfiguration (muss innerhalb von enqueueZipOp laufen).
 * Formatiert Hardware-Rohwerte vor dem Schreiben in ioBroker-States typgerecht (z. B. Sekunden -> "HH:MM:SS").
 *
 * @param adapter Die aktuelle Adapter-Instanz.
 * @param skipDelay Überspringt die künstliche Wartezeit (z. B. beim Shutdown).
 * @returns true, wenn alle gesicherten Parameter fehlerfrei wiederhergestellt wurden.
 */
async function restoreOriginalZipConfigInternal(adapter: LuxtronikAdapter, skipDelay = false): Promise<boolean> {
	if (!adapter.originalZipConfig) {
		const persisted = await loadPersistedOriginalZipConfig(adapter);
		if (persisted) {
			adapter.originalZipConfig = persisted;
		}
	}

	if (!adapter.originalZipConfig) {
		return true;
	}

	let hadWriteError = false;
	for (const [key, val] of Object.entries(adapter.originalZipConfig)) {
		if (val === null || val === undefined) {
			continue;
		}

		const def = STATE_MAPPING[key];
		if (!def || !def.luxWriteId) {
			continue;
		}

		const rawVal = parseRestorableRawValue(val);
		if (rawVal === null) {
			writeLog(`[ZIP] Skipping restore of invalid cached value for '${key}': ${String(val)}`, 'warn', adapter);
			continue;
		}

		const luxId = Number(def.luxWriteId);
		if (!isNaN(luxId)) {
			try {
				await queueWrite(adapter, luxId, rawVal);
				const displayVal = formatRestoredDisplayValue(key, rawVal, val);
				await safeUpdateDisplayState(adapter, getDpPath(key), displayVal, false);
				if (!skipDelay) {
					await delay(adapter, CONSTANTS.WRITE_DELAY);
				}
			} catch (err: unknown) {
				hadWriteError = true;
				const msg = err instanceof Error ? err.message : String(err);
				writeLog(`Error restoring ZIP parameter '${key}': ${msg}`, 'error', adapter);
			}
		}
	}

	if (!hadWriteError) {
		adapter.originalZipConfig = null;
		await persistOriginalZipConfig(adapter, null);
	}
	return !hadWriteError;
}

/**
 * Interne Implementierung zum Stoppen von ZIP und Entlüftung (muss innerhalb von enqueueZipOp laufen).
 * Prüft bei generationsgebundenen Timer-/Retry-Aufträgen ausdrücklich, ob zwischenzeitlich eine neuere
 * Laufgeneration gestartet wurde, damit veraltete Abschaltungen niemals neue Verlängerungen abbrechen.
 *
 * @param adapter Die aktuelle Adapter-Instanz.
 * @param isShutdown Gibt an, ob der Stopp während onUnload erfolgt.
 * @param retryAttempt Aktuelle Wiederholungsnummer (0 = Erstversuch).
 * @param expectedGeneration Optionale Laufgeneration für Timer- oder Retry-gebundene Abschaltungen.
 */
async function stopZipAndDeaerationInternal(
	adapter: LuxtronikAdapter,
	isShutdown = false,
	retryAttempt = 0,
	expectedGeneration?: number,
): Promise<void> {
	if (expectedGeneration !== undefined && getZipRunGeneration(adapter) !== expectedGeneration) {
		writeLog(
			`[ZIP] Ignoring stale ZIP stop request for generation ${expectedGeneration} (current generation: ${getZipRunGeneration(adapter)}).`,
			'debug',
			adapter,
		);
		return;
	}

	// Explizite/manuelle Stopps (ohne expectedGeneration) invalidieren ältere noch ausstehende Timer/Retries
	if (expectedGeneration === undefined) {
		advanceZipRunGeneration(adapter);
	}

	if (isSimulationMode(adapter)) {
		const isDe = (adapter.config as Record<string, unknown>).language === 'de';
		writeLog('[SIMULATION] Would stop ZIP / deaeration (no relay/controller command sent).', 'info', adapter);
		await recordDecision(adapter, {
			rule: 'ZIP',
			outcome: 'simulated',
			channel: 'simulation',
			target: 'ZIP',
			requestedValue: false,
			confirmedValue: null,
			summary: isDe
				? 'Würde Zirkulationspumpe / Entlüftung ausschalten (Simulation).'
				: 'Would stop circulation pump / deaeration (simulation).',
		});
		return;
	}

	const mode = adapter.config.zip_control_mode || 'controller';
	const actors = adapter.config.actors || [];
	const validActors = actors.filter((a: any) => a.zip_external_relay_id && a.zip_external_relay_id.trim() !== '');

	clearZipTimer(adapter);
	clearZipStopRetryTimer(adapter);

	let stopFullyConfirmed = true;
	const failedTargets: string[] = [];

	// 1. Externe Aktoren einzeln abschalten — ein defektes Relais darf weitere Abschaltversuche nicht verhindern!
	if (mode === 'actor' && validActors.length > 0) {
		for (const actor of validActors) {
			const relayId = String(actor.zip_external_relay_id).trim();
			try {
				await adapter.setForeignStateAsync(relayId, false, false);
			} catch (err: unknown) {
				stopFullyConfirmed = false;
				failedTargets.push(relayId);
				const msg = err instanceof Error ? err.message : String(err);
				writeLog(`[ZIP] Error switching off external relay '${relayId}': ${msg}`, 'error', adapter);
			}
		}
		if (adapter.isDebugLogActive && validActors.length > 0 && failedTargets.length === 0) {
			writeLog(`[ZIP] Stop command sent for all ${validActors.length} external relay(s).`, 'debug', adapter);
		}
	}

	// 2. Modbus Coil 7 abschalten (falls Modus = 'modbus')
	if (mode === 'modbus') {
		try {
			if (adapter.modbusManager && adapter.modbusManager.isAvailable) {
				await adapter.modbusManager.writeRegister(CONSTANTS.MODBUS_COIL_ZIP, 0, true);
				if (adapter.isDebugLogActive) {
					writeLog(`[ZIP] Modbus Coil ${CONSTANTS.MODBUS_COIL_ZIP} switched OFF.`, 'debug', adapter);
				}
			} else {
				const virtualBefore = await adapter.getStateAsync(getDpPath('Virtual_ZIP_Status'));
				if (virtualBefore?.val === true) {
					stopFullyConfirmed = false;
					failedTargets.push(`Modbus Coil ${CONSTANTS.MODBUS_COIL_ZIP} (unavailable)`);
					writeLog(
						`[ZIP] Cannot confirm Modbus Coil ${CONSTANTS.MODBUS_COIL_ZIP} OFF: Modbus interface unavailable.`,
						'error',
						adapter,
					);
				}
			}
		} catch (err: unknown) {
			stopFullyConfirmed = false;
			failedTargets.push(`Modbus Coil ${CONSTANTS.MODBUS_COIL_ZIP}`);
			const msg = err instanceof Error ? err.message : String(err);
			writeLog(`[ZIP] Error switching off Modbus Coil 7: ${msg}`, 'error', adapter);
		}
	}

	// 3. Internen Luxtronik-Regler zurücksetzen (falls Modus = 'controller' oder eine gesicherte Originalkonfiguration existiert)
	try {
		const [activateZipState, virtualZipState, runDeaerateState, persistedConfig] = await Promise.all([
			adapter.getStateAsync(getDpPath('Activate_Zip')),
			adapter.getStateAsync(getDpPath('Virtual_ZIP_Status')),
			adapter.getStateAsync(getDpPath('runDeaerate')),
			adapter.originalZipConfig
				? Promise.resolve(adapter.originalZipConfig)
				: loadPersistedOriginalZipConfig(adapter),
		]);

		if (!adapter.originalZipConfig && persistedConfig) {
			adapter.originalZipConfig = persistedConfig;
		}

		const hasSavedOriginal = adapter.originalZipConfig !== null;
		const isZipActive = activateZipState?.val === true || virtualZipState?.val === true || hasSavedOriginal;
		const isDeaerateActive = runDeaerateState?.val === 1 || runDeaerateState?.val === true;

		if ((mode === 'controller' && (isZipActive || isDeaerateActive)) || hasSavedOriginal) {
			if (adapter.isDebugLogActive || isShutdown) {
				writeLog('Stopping active controller ZIP macro and deaeration program...', 'info', adapter);
			}

			const restoredOk = await restoreOriginalZipConfigInternal(adapter, isShutdown);
			if (!restoredOk) {
				stopFullyConfirmed = false;
				failedTargets.push('originalZipConfig');
			}

			try {
				await safeRawWrite(adapter, 'runDeaerate', CONSTANTS.CMD_DEAERATE, 0, isShutdown);
				const dpDeaerate = getDpPath('runDeaerate');
				if (dpDeaerate) {
					await adapter.setOwnStateIfDifferent(dpDeaerate, false, true);
				}
			} catch (err: unknown) {
				stopFullyConfirmed = false;
				failedTargets.push('runDeaerate');
				const msg = err instanceof Error ? err.message : String(err);
				writeLog(`[ZIP] Error resetting runDeaerate: ${msg}`, 'error', adapter);
			}

			try {
				await safeRawWrite(adapter, 'hotWaterCircPumpDeaerate', CONSTANTS.CMD_ZIP, 0, isShutdown);
				const dpCircDeaerate = getDpPath('hotWaterCircPumpDeaerate');
				if (dpCircDeaerate) {
					await adapter.setOwnStateIfDifferent(dpCircDeaerate, false, true);
				}
			} catch (err: unknown) {
				stopFullyConfirmed = false;
				failedTargets.push('hotWaterCircPumpDeaerate');
				const msg = err instanceof Error ? err.message : String(err);
				writeLog(`[ZIP] Error resetting hotWaterCircPumpDeaerate: ${msg}`, 'error', adapter);
			}
		}
	} catch (err: unknown) {
		stopFullyConfirmed = false;
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`Error stopping ZIP/Deaeration: ${msg}`, 'error', adapter);
	} finally {
		const remainingDp = getDpPath('Virtual_ZIP_Remaining_Time');
		const dpZip = getDpPath('Activate_Zip');
		const virtualDp = getDpPath('Virtual_ZIP_Status');

		// Restlaufzeit-Timer ist abgelaufen/gestoppt -> immer auf 0 setzen
		await safeUpdateDisplayState(adapter, remainingDp, 0, true);
		// Steuerbefehl IMMER mit ack: true quittieren (niemals ack: false, sonst entsteht eine Rückkopplungsschleife!)
		await safeUpdateDisplayState(adapter, dpZip, false, true);

		if (stopFullyConfirmed) {
			zipRuntimeStates.set(adapter, 'idle');
			await safeUpdateDisplayState(adapter, virtualDp, false, true);
		} else {
			await handleUnconfirmedStopOrRollback(adapter, failedTargets, isShutdown, retryAttempt);
		}
	}
}

/**
 * Reiht einen timergebundenen Abschaltauftrag für eine bestimmte Laufgeneration in die ZIP-Warteschlange ein.
 *
 * @param adapter Die aktuelle Adapter-Instanz.
 * @param expectedGeneration Die Laufgeneration, die den Timer angelegt hat.
 */
function stopZipForGeneration(adapter: LuxtronikAdapter, expectedGeneration: number): Promise<void> {
	return enqueueZipOp(adapter, () => stopZipAndDeaerationInternal(adapter, false, 0, expectedGeneration));
}

// =========================================================
// MAIN EXPORTS
// =========================================================

/**
 * Restores the original circulation pump configuration from the saved cache or persisted recovery state.
 *
 * @param adapter Die aktuelle Adapter-Instanz.
 */
export async function restoreOriginalZipConfig(adapter: LuxtronikAdapter): Promise<void> {
	await enqueueZipOp(adapter, () => restoreOriginalZipConfigInternal(adapter, false));
}

/**
 * Stops the active circulation pump macro and deaeration program across all modes.
 *
 * @param adapter Die aktuelle Adapter-Instanz.
 * @param isShutdown Gibt an, ob der Stopp im Rahmen von onUnload erfolgt.
 */
export async function stopZipAndDeaeration(adapter: LuxtronikAdapter, isShutdown = false): Promise<void> {
	return enqueueZipOp(adapter, () => stopZipAndDeaerationInternal(adapter, isShutdown, 0));
}

/**
 * Prüft beim Adapterstart auf eine nach einem Absturz verbliebene ZIP-Aktivierung und stellt den sicheren Zustand her.
 *
 * @param adapter Die aktuelle Adapter-Instanz.
 */
export async function recoverZipAfterCrash(adapter: LuxtronikAdapter): Promise<void> {
	return enqueueZipOp(adapter, async () => {
		const persisted = await loadPersistedOriginalZipConfig(adapter);
		const virtualStatus = await adapter.getStateAsync(getDpPath('Virtual_ZIP_Status'));
		const wasLeftRunning = virtualStatus?.val === true || persisted !== null;

		if (!wasLeftRunning) {
			return;
		}

		writeLog(
			'[ZIP] Detected unfinished ZIP operation from previous session/crash. Restoring safe configuration...',
			'warn',
			adapter,
		);
		if (persisted && !adapter.originalZipConfig) {
			adapter.originalZipConfig = persisted;
		}
		await stopZipAndDeaerationInternal(adapter, false, 0);
	});
}

/**
 * Activates the circulation pump (ZIP) via the selected control mode for a specified duration.
 * Serialized per adapter instance; clamps excessive durations, binds shutoff timers to a monotonic
 * run generation, distinguishes confirmed running state from unconfirmed stops, prefers confirmed
 * hardware raw parameters for original backups, and secures failed rollbacks with bounded retries.
 *
 * @param adapter Die aktuelle Adapter-Instanz.
 * @param id Die ID des Datenpunkts.
 * @param durationSeconds Die Dauer in Sekunden.
 */
export async function handleActivateZip(adapter: LuxtronikAdapter, id: string, durationSeconds: number): Promise<void> {
	return enqueueZipOp(adapter, async () => {
		const localId = id.replace(`${adapter.namespace}.`, '');
		const isDe = (adapter.config as Record<string, unknown>).language === 'de';

		if (shuttingDownAdapters.has(adapter)) {
			await safeUpdateDisplayState(adapter, localId, false, false);
			return;
		}

		if (isSimulationMode(adapter)) {
			const mode = adapter.config.zip_control_mode || 'controller';
			const durSec =
				Number.isFinite(durationSeconds) && durationSeconds > 0
					? clampDurationSeconds(adapter, durationSeconds, 120)
					: 120;
			await adapter.setState(localId, { val: false, ack: true });
			writeLog(
				`[SIMULATION] Would activate ZIP (${mode}) for ${durSec} s (no relay/controller command sent).`,
				'info',
				adapter,
			);
			await recordDecision(adapter, {
				rule: 'ZIP',
				outcome: 'simulated',
				channel: 'simulation',
				target: `ZIP (${mode})`,
				requestedValue: durSec,
				confirmedValue: null,
				summary: isDe
					? `Würde Zirkulationspumpe (Modus: ${mode}) für ${durSec} s einschalten (Simulation).`
					: `Would activate circulation pump (mode: ${mode}) for ${durSec} s (simulation).`,
			});
			return;
		}

		const mode = adapter.config.zip_control_mode || 'controller';
		const actors = adapter.config.actors || [];
		const validActors = actors.filter((a: any) => a.zip_external_relay_id && a.zip_external_relay_id.trim() !== '');

		if (Number.isFinite(durationSeconds) && durationSeconds <= 0) {
			await safeUpdateDisplayState(adapter, localId, false, false);
			await stopZipAndDeaerationInternal(adapter, false, 0);
			return;
		}

		// Neue Anforderung bricht einen eventuell noch wartenden Stopp-Retry ab
		clearZipStopRetryTimer(adapter);

		const safeDurationSeconds = clampDurationSeconds(adapter, durationSeconds, 60);

		// Nur bei BESTÄTIGT laufender Pumpe mit aktivem Abschalttimer wird verlängert.
		// Ein unbestätigter Stopp (Virtual_ZIP_Status=true ohne aktiven Timer) sendet den Einschaltbefehl erneut.
		const isConfirmedRunning = zipRuntimeStates.get(adapter) === 'running' && Boolean(adapter.zipTimer);

		if (isConfirmedRunning) {
			if (adapter.isDebugLogActive) {
				writeLog(
					`[ZIP] Pump is confirmed running (Mode: ${mode}). Extending timer to ${safeDurationSeconds}s.`,
					'debug',
					adapter,
				);
			}
			const extended = await startZipTimerAndCountdown(adapter, safeDurationSeconds, async gen => {
				await stopZipForGeneration(adapter, gen);
			});
			if (extended) {
				await safeUpdateDisplayState(adapter, localId, true, false);
			}
			return;
		}

		// =========================================================
		// WEICHE 1: EXTERNER AKTOR (z.B. Shelly)
		// =========================================================
		if (mode === 'actor') {
			if (validActors.length === 0) {
				writeLog(
					'[ZIP] Mode is set to external actor, but no valid actor OIDs are configured!',
					'warn',
					adapter,
				);
				await safeUpdateDisplayState(adapter, localId, false, false);
				return;
			}

			if (adapter.isDebugLogActive) {
				writeLog(
					`[ZIP] Switching ON ${validActors.length} external actor(s) for ${safeDurationSeconds}s`,
					'debug',
					adapter,
				);
			}

			let switchedCount = 0;
			for (const actor of validActors) {
				const relayId = String(actor.zip_external_relay_id).trim();
				try {
					await adapter.setForeignStateAsync(relayId, true, false);
					switchedCount++;
				} catch (err) {
					const msg = err instanceof Error ? err.message : String(err);
					writeLog(`[ZIP] Error switching on ${relayId}: ${msg}`, 'error', adapter);
				}
			}

			if (switchedCount === 0) {
				await safeUpdateDisplayState(adapter, localId, false, false);
				return;
			}

			// Abschalttimer unmittelbar nach Einschalten garantieren; bei Fehler sofort sicher abschalten
			const timerScheduled = await startZipTimerAndCountdown(adapter, safeDurationSeconds, async gen => {
				await stopZipForGeneration(adapter, gen);
			});
			if (!timerScheduled) {
				await stopZipAndDeaerationInternal(adapter, false, 0);
				return;
			}

			zipRuntimeStates.set(adapter, 'running');
			await safeUpdateDisplayState(adapter, localId, true, false);
			await safeUpdateDisplayState(adapter, getDpPath('Virtual_ZIP_Status'), true, true);
			void recordDecision(adapter, {
				rule: 'ZIP',
				outcome: 'applied',
				channel: 'relay',
				target: 'ZIP (actor)',
				requestedValue: safeDurationSeconds,
				confirmedValue: safeDurationSeconds,
				summary: isDe
					? `Zirkulationspumpe über externes Relais für ${safeDurationSeconds} s eingeschaltet.`
					: `Circulation pump activated via external relay for ${safeDurationSeconds} s.`,
			});
			return;
		}

		// =========================================================
		// WEICHE 2: MODBUS TCP (Coil 7)
		// =========================================================
		if (mode === 'modbus') {
			if (!adapter.modbusManager || !adapter.modbusManager.isAvailable) {
				writeLog('[ZIP] Mode is set to Modbus TCP, but Modbus is disabled or unreachable!', 'warn', adapter);
				await safeUpdateDisplayState(adapter, localId, false, false);
				return;
			}

			if (adapter.isDebugLogActive) {
				writeLog(
					`[ZIP] Switching ON via Modbus Coil ${CONSTANTS.MODBUS_COIL_ZIP} for ${safeDurationSeconds}s`,
					'debug',
					adapter,
				);
			}

			try {
				await adapter.modbusManager.writeRegister(CONSTANTS.MODBUS_COIL_ZIP, 1, true);
			} catch (err: unknown) {
				const msg = err instanceof Error ? err.message : String(err);
				writeLog(
					`[ZIP] Failed to switch on Modbus Coil ${CONSTANTS.MODBUS_COIL_ZIP}: ${msg}`,
					'error',
					adapter,
				);
				await safeUpdateDisplayState(adapter, localId, false, false);
				return;
			}

			const timerScheduled = await startZipTimerAndCountdown(adapter, safeDurationSeconds, async gen => {
				await stopZipForGeneration(adapter, gen);
			});
			if (!timerScheduled) {
				await stopZipAndDeaerationInternal(adapter, false, 0);
				return;
			}

			zipRuntimeStates.set(adapter, 'running');
			await safeUpdateDisplayState(adapter, localId, true, false);
			await safeUpdateDisplayState(adapter, getDpPath('Virtual_ZIP_Status'), true, true);
			void recordDecision(adapter, {
				rule: 'ZIP',
				outcome: 'applied',
				channel: 'modbus',
				target: `Coil ${CONSTANTS.MODBUS_COIL_ZIP}`,
				requestedValue: safeDurationSeconds,
				confirmedValue: safeDurationSeconds,
				summary: isDe
					? `Zirkulationspumpe über Modbus (Coil ${CONSTANTS.MODBUS_COIL_ZIP}) für ${safeDurationSeconds} s eingeschaltet.`
					: `Circulation pump activated via Modbus (Coil ${CONSTANTS.MODBUS_COIL_ZIP}) for ${safeDurationSeconds} s.`,
			});
			return;
		}

		// =========================================================
		// WEICHE 3: INTERNER LUXTRONIK REGLER (Standard)
		// =========================================================
		const bzState = await adapter.getStateAsync(getDpPath('WP_BZ_akt'));
		const bzVal = readFiniteNumber(bzState) ?? 5;

		const [wwIstS, wwSollS, wwHystS, rLState, rSollState, hzHystState] = await Promise.all([
			adapter.getStateAsync(getDpPath('Wamwassertemperatur_Ist')),
			adapter.getStateAsync(getDpPath('Wamwassertemperatur_Soll')),
			adapter.getStateAsync(getDpPath('hotWaterTemperatureHysteresis')),
			adapter.getStateAsync(getDpPath('temperature_return')),
			adapter.getStateAsync(getDpPath('temperature_target_return')),
			adapter.getStateAsync(getDpPath('returnTemperatureHysteresis')),
		]);

		const wwIst = readFiniteNumber(wwIstS);
		const wwSoll = readFiniteNumber(wwSollS);
		const wwHyst = readFiniteNumber(wwHystS);
		const rL = readFiniteNumber(rLState);
		const rSoll = readFiniteNumber(rSollState);
		const hzHyst = readFiniteNumber(hzHystState);

		const useDeaeration =
			bzVal === 5 &&
			wwIst !== null &&
			wwSoll !== null &&
			wwHyst !== null &&
			rL !== null &&
			rSoll !== null &&
			hzHyst !== null &&
			wwIst > wwSoll - wwHyst &&
			rL > rSoll - hzHyst;

		if (useDeaeration) {
			const prevDeaerate = await readCurrentRawFlag(adapter, 'runDeaerate', CONSTANTS.CMD_DEAERATE);
			const prevCircDeaerate = await readCurrentRawFlag(adapter, 'hotWaterCircPumpDeaerate', CONSTANTS.CMD_ZIP);

			let wroteDeaerate = false;
			let wroteCircDeaerate = false;

			try {
				wroteDeaerate = await safeRawWrite(adapter, 'runDeaerate', CONSTANTS.CMD_DEAERATE, 1);
				wroteCircDeaerate = await safeRawWrite(adapter, 'hotWaterCircPumpDeaerate', CONSTANTS.CMD_ZIP, 1);
			} catch (err: unknown) {
				const msg = err instanceof Error ? err.message : String(err);
				writeLog(
					`[ZIP] Failed to start deaeration ZIP mode (${msg}). Rolling back changed registers...`,
					'error',
					adapter,
				);

				const rollbackFailures: string[] = [];

				if (wroteCircDeaerate) {
					try {
						await queueWrite(adapter, CONSTANTS.CMD_ZIP, prevCircDeaerate);
						const dpCirc = getDpPath('hotWaterCircPumpDeaerate');
						if (dpCirc) {
							await adapter.setOwnStateIfDifferent(dpCirc, prevCircDeaerate === 1, true);
						}
					} catch (rbErr: unknown) {
						rollbackFailures.push('hotWaterCircPumpDeaerate');
						const rbMsg = rbErr instanceof Error ? rbErr.message : String(rbErr);
						writeLog(`[ZIP] Failed to roll back hotWaterCircPumpDeaerate: ${rbMsg}`, 'error', adapter);
					}
				}

				if (wroteDeaerate) {
					try {
						await queueWrite(adapter, CONSTANTS.CMD_DEAERATE, prevDeaerate);
						const dpDeaer = getDpPath('runDeaerate');
						if (dpDeaer) {
							await adapter.setOwnStateIfDifferent(dpDeaer, prevDeaerate === 1, true);
						}
					} catch (rbErr: unknown) {
						rollbackFailures.push('runDeaerate');
						const rbMsg = rbErr instanceof Error ? rbErr.message : String(rbErr);
						writeLog(`[ZIP] Failed to roll back runDeaerate: ${rbMsg}`, 'error', adapter);
					}
				}

				await safeUpdateDisplayState(adapter, localId, false, false);
				if (rollbackFailures.length > 0) {
					advanceZipRunGeneration(adapter);
					await handleUnconfirmedStopOrRollback(adapter, rollbackFailures, false, 0);
				}
				return;
			}

			// Abschalttimer zuerst garantieren; scheitert er, Entlüftung sofort wieder abschalten
			const timerScheduled = await startZipTimerAndCountdown(adapter, safeDurationSeconds, async gen => {
				await stopZipForGeneration(adapter, gen);
			});
			if (!timerScheduled) {
				await stopZipAndDeaerationInternal(adapter, false, 0);
				return;
			}

			zipRuntimeStates.set(adapter, 'running');
			const dpDeaerate = getDpPath('runDeaerate');
			const dpCircDeaerate = getDpPath('hotWaterCircPumpDeaerate');
			if (dpDeaerate) {
				await adapter.setOwnStateIfDifferent(dpDeaerate, true, true);
			}
			if (dpCircDeaerate) {
				await adapter.setOwnStateIfDifferent(dpCircDeaerate, true, true);
			}
			await safeUpdateDisplayState(adapter, localId, true, false);
			await safeUpdateDisplayState(adapter, getDpPath('Virtual_ZIP_Status'), true, true);
			void recordDecision(adapter, {
				rule: 'ZIP',
				outcome: 'applied',
				channel: 'tcp',
				target: 'ZIP (deaeration)',
				requestedValue: safeDurationSeconds,
				confirmedValue: safeDurationSeconds,
				summary: isDe
					? `Zirkulationspumpe über Entlüftungsprogramm für ${safeDurationSeconds} s eingeschaltet.`
					: `Circulation pump activated via deaeration program for ${safeDurationSeconds} s.`,
			});
			return;
		}

		const onTimeMinutes = Math.ceil(safeDurationSeconds / 60);
		if (!adapter.originalZipConfig) {
			const states = await Promise.all(CONTROLLER_BACKUP_KEYS.map(key => adapter.getStateAsync(getDpPath(key))));

			const savedConfig: ZipConfig = {};
			CONTROLLER_BACKUP_KEYS.forEach((key, index) => {
				// 1. Priorität: aktueller Hardware-Rohparameter aus dem Regler-Snapshot (verhindert unbestätigte Sollwerte)
				const luxId = Number(STATE_MAPPING[key]?.luxWriteId);
				const rawCached = !isNaN(luxId) ? adapter.currentRawParams?.[luxId] : undefined;
				if (typeof rawCached === 'number' && Number.isFinite(rawCached)) {
					savedConfig[key] = rawCached;
					return;
				}

				// 2. Fallback: ausschließlich bestätigter State (ack === true, gute Qualität)
				const state = states[index];
				if (isConfirmedStateValue(state)) {
					savedConfig[key] = state.val;
				} else {
					savedConfig[key] = null;
				}
			});

			// VOLLSTÄNDIGKEITSPRÜFUNG VOR PERSISTIERUNG & HARDWARE-EINGRIFF:
			const missingKeys = findMissingOriginalBackupKeys(savedConfig);
			if (missingKeys.length > 0) {
				writeLog(
					`[ZIP] Aborting controller ZIP activation: incomplete or unconfirmed original configuration (missing: ${missingKeys.join(', ')}). No hardware parameters modified.`,
					'error',
					adapter,
				);
				await safeUpdateDisplayState(adapter, localId, false, false);
				return;
			}

			// GARANTIERTE PERSISTIERUNG VOR DEM ERSTEN HARDWARE-EINGRIFF:
			try {
				await persistOriginalZipConfig(adapter, savedConfig);
			} catch {
				await safeUpdateDisplayState(adapter, localId, false, false);
				return;
			}
			adapter.originalZipConfig = savedConfig;
		} else {
			const missingKeys = findMissingOriginalBackupKeys(adapter.originalZipConfig);
			if (missingKeys.length > 0) {
				writeLog(
					`[ZIP] Aborting controller ZIP activation: cached original configuration is incomplete (missing: ${missingKeys.join(', ')}).`,
					'error',
					adapter,
				);
				await safeUpdateDisplayState(adapter, localId, false, false);
				return;
			}
		}

		const updates = [
			{ key: 'hotWaterCircPumpTimerTableSelected', raw: 0 },
			{ key: 'Zirkulation_MoSo_Start1', raw: 0 },
			{ key: 'Zirkulation_MoSo_End1', raw: CONSTANTS.END_OF_DAY },
			{ key: 'Zirkulation_MoSo_Start2', raw: 0 },
			{ key: 'Zirkulation_MoSo_End2', raw: 0 },
			{ key: 'hotWaterCircPumpOnTime', raw: onTimeMinutes },
			{ key: 'hotWaterCircPumpOffTime', raw: 60 },
		] as const;

		try {
			for (const u of updates) {
				const def = STATE_MAPPING[u.key];
				if (def && def.luxWriteId) {
					await safeRawWrite(adapter, u.key, parseInt(def.luxWriteId, 10), u.raw);
				}
			}
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : String(err);
			writeLog(
				`[ZIP] Hardware write failed during controller ZIP activation (${msg}). Rolling back.`,
				'error',
				adapter,
			);
			const restoredOk = await restoreOriginalZipConfigInternal(adapter, false);
			await safeUpdateDisplayState(adapter, localId, false, false);
			if (!restoredOk) {
				// Sicherung bleibt erhalten, unbestätigter Zustand wird sichtbar und begrenzte Retries starten
				advanceZipRunGeneration(adapter);
				await handleUnconfirmedStopOrRollback(adapter, ['originalZipConfig'], false, 0);
			} else {
				zipRuntimeStates.set(adapter, 'idle');
				await safeUpdateDisplayState(adapter, getDpPath('Virtual_ZIP_Status'), false, true);
			}
			return;
		}

		// Abschalttimer unmittelbar nach Hardware-Änderung garantieren; scheitert er, sofort zurückrollen
		const timerScheduled = await startZipTimerAndCountdown(adapter, safeDurationSeconds, async gen => {
			await stopZipForGeneration(adapter, gen);
		});
		if (!timerScheduled) {
			await stopZipAndDeaerationInternal(adapter, false, 0);
			return;
		}

		zipRuntimeStates.set(adapter, 'running');
		await safeUpdateDisplayState(adapter, localId, true, false);
		await safeUpdateDisplayState(adapter, getDpPath('Virtual_ZIP_Status'), true, true);
		void recordDecision(adapter, {
			rule: 'ZIP',
			outcome: 'applied',
			channel: 'tcp',
			target: 'ZIP (controller)',
			requestedValue: safeDurationSeconds,
			confirmedValue: safeDurationSeconds,
			summary: isDe
				? `Zirkulationspumpe über Regler-Zeitprogramm für ${safeDurationSeconds} s eingeschaltet.`
				: `Circulation pump activated via controller schedule for ${safeDurationSeconds} s.`,
		});
	});
}

/**
 * Abonniert die in der Konfiguration hinterlegten Bewegungsmelder (Foreign States).
 *
 * @param adapter Die aktuelle Adapter-Instanz.
 */
export function subscribeMotionSensors(adapter: LuxtronikAdapter): void {
	const config = adapter.config;
	if (config.motion_sensors_aktiv && Array.isArray(config.motionSensors)) {
		for (const sensor of config.motionSensors) {
			if (sensor.oid && typeof sensor.oid === 'string' && sensor.oid.trim() !== '') {
				adapter.subscribeForeignStates(sensor.oid.trim());
				if (adapter.isDebugLogActive) {
					writeLog(`Motion sensor subscribed: ${sensor.name} (${sensor.oid})`, 'info', adapter);
				}
			}
		}
	}
}

/**
 * Prüft bei einem StateChange, ob ein abonnierter Bewegungsmelder ausgelöst hat.
 *
 * @param adapter Die aktuelle Adapter-Instanz.
 * @param id Die ID des Datenpunkts.
 * @param state Der neue Status des Datenpunkts.
 * @returns true, wenn der StateChange zu einem konfigurierten Bewegungsmelder gehörte.
 */
export async function checkAndHandleMotionSensor(
	adapter: LuxtronikAdapter,
	id: string,
	state: ioBroker.State,
): Promise<boolean> {
	const config = adapter.config;

	if (!config.motion_sensors_aktiv || !config.motionSensors || !Array.isArray(config.motionSensors)) {
		return false;
	}

	const matchedSensor = config.motionSensors.find((s: any) => s.oid && s.oid.trim() === id);
	if (!matchedSensor) {
		return false;
	}

	if (state.val === true) {
		if (!state.ack) {
			return false;
		}
		const isAllowedBySchedule = await isZipAllowedBySchedule(adapter);

		if (!isAllowedBySchedule) {
			if (adapter.isDebugLogActive) {
				writeLog(
					`Motion registered at sensor '${matchedSensor.name || id}', but action ignored because it is outside the configured Luxtronik ZIP schedule.`,
					'debug',
					adapter,
				);
			}
			return true;
		}

		const activateZipState = await adapter.getStateAsync(getDpPath('Activate_Zip'));
		const now = Date.now();
		const lastZipChange = activateZipState?.lc || 0;
		const isCurrentlyActive = activateZipState?.val === true;

		if (isCurrentlyActive || now - lastZipChange > (config.zip_last_run_min || 600) * 1000) {
			if (adapter.isDebugLogActive) {
				writeLog(
					`Motion registered at sensor '${matchedSensor.name || id}'. Launching or extending circulation pump ZIP macro sequence.`,
					'debug',
					adapter,
				);
			}
			await adapter.setState(getDpPath('Activate_Zip'), { val: true, ack: false });
		} else {
			if (adapter.isDebugLogActive) {
				writeLog(
					`Motion registered at sensor '${matchedSensor.name || id}' but circulation pump execution suppressed due to anti-cycling protective interval timer.`,
					'debug',
					adapter,
				);
			}
		}
	}

	return true;
}

/**
 * Deaktiviert die regulären Hardware-Timer der Zirkulationspumpe beim Adapter-Start.
 * Serialisiert über die ZIP-Queue, damit sich der Start-Reset nicht mit einem frühen Activate_Zip überlappt.
 *
 * @param adapter Die aktuelle Adapter-Instanz.
 */
export async function disableHardwareZipTimer(adapter: LuxtronikAdapter): Promise<void> {
	return enqueueZipOp(adapter, async () => {
		if (shuttingDownAdapters.has(adapter)) {
			return;
		}
		if (isSimulationMode(adapter)) {
			writeLog('[SIMULATION] Skipped disableHardwareZipTimer() on startup.', 'info', adapter);
			return;
		}
		const config = adapter.config;

		// Bei Modbus-Steuerung müssen wir die internen Timer nicht anfassen
		if (config.zip_control_mode === 'modbus') {
			return;
		}

		if (config.zip_lWP_aktiv === true) {
			if (adapter.isDebugLogActive) {
				writeLog('Applying safe hardware defaults for ZIP timers...', 'info', adapter);
			}

			try {
				await safeRawWrite(adapter, 'hotWaterCircPumpTimerTableSelected', 506, 0);
				await adapter.setOwnStateIfDifferent(getDpPath('hotWaterCircPumpTimerTableSelected'), 0, true);

				await safeRawWrite(adapter, 'hotWaterCircPumpOnTime', 697, 0);
				await adapter.setOwnStateIfDifferent(getDpPath('hotWaterCircPumpOnTime'), 0, true);

				await safeRawWrite(adapter, 'hotWaterCircPumpOffTime', 698, 60);
				await adapter.setOwnStateIfDifferent(getDpPath('hotWaterCircPumpOffTime'), 60, true);

				const timeIds = [
					{ key: 'Zirkulation_MoSo_Start1', id: 507 },
					{ key: 'Zirkulation_MoSo_End1', id: 508 },
					{ key: 'Zirkulation_MoSo_Start2', id: 509 },
					{ key: 'Zirkulation_MoSo_End2', id: 510 },
					{ key: 'Zirkulation_MoSo_Start3', id: 511 },
					{ key: 'Zirkulation_MoSo_End3', id: 512 },
					{ key: 'Zirkulation_MoSo_Start4', id: 513 },
					{ key: 'Zirkulation_MoSo_End4', id: 514 },
					{ key: 'Zirkulation_MoSo_Start5', id: 515 },
					{ key: 'Zirkulation_MoSo_End5', id: 516 },
				] as const;

				for (const t of timeIds) {
					await safeRawWrite(adapter, t.key, t.id, 0);
					await adapter.setOwnStateIfDifferent(getDpPath(t.key), formatTimerSecondsToTime(0), true);
				}
			} catch (err: unknown) {
				const msg = err instanceof Error ? err.message : String(err);
				writeLog(`Error applying safe ZIP defaults: ${msg}`, 'error', adapter);
			}
		}
	});
}
