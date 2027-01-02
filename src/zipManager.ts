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
	MODBUS_VERIFY_DELAY_MS: 5000, // Rückleseprüfung nach ~5s (WP setzt 10070 bei Pausenzeit nach ~3s zurück)
	PERSISTED_CONFIG_ID: 'hidden.zip_original_config',
	MAX_STOP_RETRIES: 3,
	STOP_RETRY_BASE_DELAY_MS: 5000, // 5s, 10s, 15s Backoff für unbestätigte Stopps / Rollbacks
	MAX_DURATION_SECONDS: 14400, // 4 Stunden Obergrenze (verhindert Node 32-Bit-Timer-Überlauf)
	MAX_NODE_TIMEOUT_MS: 2_147_483_647,
	DISPLAY_WRITE_TIMEOUT_MS: 2500, // Begrenzt hängende DB-Anzeige-Writes in der seriellen Queue
	IO_OP_TIMEOUT_MS: 5000, // Begrenzt hängende Aktor-/Modbus-Promises in der seriellen Queue
};

/** State-ID für den strukturierten ZIP-Laufzeit- und Recovery-Status (JSON). */
export const ZIP_STATUS_STATE_ID = 'Information.12_SystemInfo.zip_status_json';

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

/** Pflicht-Schlüssel, die beim Regler-Eingriff überschrieben werden und vorab vollständig gesichert sein müssen. */
const REQUIRED_CONTROLLER_BACKUP_KEYS = [
	'hotWaterCircPumpTimerTableSelected',
	'Zirkulation_MoSo_Start1',
	'Zirkulation_MoSo_End1',
	'Zirkulation_MoSo_Start2',
	'Zirkulation_MoSo_End2',
	'hotWaterCircPumpOnTime',
	'hotWaterCircPumpOffTime',
] as const;

const CONTROLLER_TIME_KEYS = new Set<string>([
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
]);

// =========================================================
// LEGACY STATE ID MAPPINGS
// =========================================================

const LEGACY_DAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];

// =========================================================
// TYPES & INTERFACES
// =========================================================

/** Gesicherte Originalkonfiguration der Zirkulationspumpe vor einem temporären Eingriff. */
export type ZipConfig = Partial<Record<keyof typeof STATE_MAPPING, ioBroker.StateValue | null>>;

/** Laufzeitzustand der ZIP je Adapter-Instanz (trennt bestätigten Betrieb, unbestätigten Stopp und Recovery-Fehler). */
export type ZipRuntimeState = 'idle' | 'running' | 'unconfirmed_stop' | 'recovery_error';

/** Ergebnis der nachgelagerten Modbus-Rückleseprüfung (Holding `10070` / Coil `7` + echter Ausgang `ZIPout`). */
export type ZipModbusFeedbackState = 'pending' | 'confirmed' | 'rejected' | 'unavailable' | null;

/** Ergebnis einer vollständigen Validierung der gesicherten ZIP-Originalkonfiguration. */
export interface ZipBackupValidationResult {
	/** Gibt an, ob alle Pflichtparameter gültig und wiederherstellbar sind. */
	valid: boolean;
	/** Fehlende oder ungültige Pflichtschlüssel. */
	invalidRequiredKeys: string[];
	/** Ungültige optionale Schlüssel (werden gemeldet, blockieren aber nicht allein ohne Pflichtfehler). */
	invalidOptionalKeys: string[];
	/** Validierte und geparste Rohwerte aller wiederherstellbaren Schlüssel. */
	parsedValues: Array<{ key: keyof typeof STATE_MAPPING; rawVal: number; originalVal: ioBroker.StateValue }>;
}

/** Strukturierter Laufzeit- und Recovery-Status der ZIP für UI, Diagnose und Tests. */
export interface ZipStatusSnapshot {
	/** Aktueller Laufzeitzustand (`idle`, `running`, `unconfirmed_stop`, `recovery_error`). */
	state: ZipRuntimeState;
	/** True ausschließlich bei bestätigt laufender Pumpe mit aktivem Abschalttimer. */
	confirmedRunning: boolean;
	/** True, wenn ein Stopp oder Rollback nicht vollständig bestätigt werden konnte. */
	unconfirmedStop: boolean;
	/** True, wenn ein manueller oder automatischer Recovery-Bedarf besteht. */
	recoveryRequired: boolean;
	/** Konfigurierter ZIP-Steuerungsmodus (`controller`, `actor`, `modbus`). */
	mode: string;
	/** Status der Modbus-Read-Back-Prüfung (`pending`, `confirmed`, `rejected`, `unavailable` oder `null`). */
	modbusFeedback: ZipModbusFeedbackState;
	/** Aktuelle monotone Laufgeneration. */
	generation: number;
	/** Betroffene Hardware-Parameter oder Aktoren des aktuellen bzw. letzten Eingriffs. */
	affectedParameters: string[];
	/** Fehlende oder ungültige Pflichtschlüssel einer beschädigten Sicherung. */
	invalidBackupKeys: string[];
	/** Fehlgeschlagene Ziele beim letzten Stopp- oder Rollback-Versuch. */
	failedTargets: string[];
	/** Aktuelle Wiederholungsnummer bei automatischem Stopp-Retry (`0` = kein Retry aktiv). */
	retryAttempt: number;
	/** Maximale Anzahl automatischer Wiederholungen. */
	maxRetries: number;
	/** Geplanter Zeitpunkt des nächsten automatischen Retries in Unix-ms oder `null`. */
	nextRetryAt: number | null;
	/** Zeitpunkt der letzten bestätigten Zustandsänderung in Unix-ms oder `null`. */
	lastConfirmedAt: number | null;
	/** Zeitpunkt dieser Statusaktualisierung in Unix-ms. */
	updatedAt: number;
	/** Letzte Fehlermeldung oder `null`. */
	lastError: string | null;
}

/** Internes Ladeergebnis für `hidden.zip_original_config`. */
interface PersistedBackupLoadResult {
	/** Ladezustand (`empty` = keine Sicherung, `loaded` = Objekt geladen, `invalid` = beschädigtes JSON). */
	status: 'empty' | 'loaded' | 'invalid';
	/** Geladenes Konfigurationsobjekt oder `null`. */
	config: ZipConfig | null;
	/** Optionaler Diagnosegrund bei beschädigtem JSON. */
	error?: string;
}

/** Internes Ergebnis von `restoreOriginalZipConfigInternal()`. */
interface RestoreZipConfigOutcome {
	/** True nur bei vollständig fehlerfreier Wiederherstellung aller Pflichtparameter. */
	ok: boolean;
	/** Ob eine beschädigte/unvollständige Sicherung (nicht-transienter Recovery-Fehler) vorlag. */
	backupInvalid: boolean;
	/** Ungültige oder fehlende Pflichtschlüssel der Sicherung. */
	invalidBackupKeys: string[];
	/** Parameter, deren Hardware-Write fehlgeschlagen ist. */
	failedWriteKeys: string[];
	/** Alle betroffenen Parameter-Schlüssel. */
	affectedParameters: string[];
	/** Fehlermeldung für Diagnose und Protokoll. */
	error?: string;
}

// =========================================================
// PER-ADAPTER QUEUE, RETRY, GENERATION, RUNTIME & SHUTDOWN STATE
// =========================================================

/** Serielle Operationswarteschlange je Adapter-Instanz (verhindert Race Conditions bei parallelen Starts/Stopps). */
const zipOperationQueues = new WeakMap<LuxtronikAdapter, Promise<void>>();
/** Begrenzter Wiederholungs-Timer bei fehlgeschlagenem Stopp oder Rollback. */
const zipStopRetryTimers = new WeakMap<LuxtronikAdapter, ioBroker.Timeout>();
/** Nachgelagerter Read-Back-Verifikationstimer für Modbus-ZIP-Aktivierungen (~5 s). */
const zipVerifyTimers = new WeakMap<LuxtronikAdapter, ioBroker.Timeout>();
/** Bestätigter Laufzeitzustand je Adapter-Instanz. */
const zipRuntimeStates = new WeakMap<LuxtronikAdapter, ZipRuntimeState>();
/** Zuletzt publizierter detaillierter Laufzeit- & Recovery-Snapshot je Adapter-Instanz. */
const zipStatusSnapshots = new WeakMap<LuxtronikAdapter, ZipStatusSnapshot>();
/** Monotone Laufgeneration je Adapter-Instanz (verhindert, dass alte Timer-Stopps neue Verlängerungen abbrechen). */
const zipRunGenerations = new WeakMap<LuxtronikAdapter, number>();
/** Merker für Adapter-Instanzen im Shutdown (sperrt ausstehende Aktivierungen & Stopp-Retries). */
const shuttingDownAdapters = new WeakSet<LuxtronikAdapter>();
/** Merker für bereits angelegte Persistenz-Objekte je Adapter-Instanz. */
const ensuredZipStorage = new WeakSet<LuxtronikAdapter>();

/**
 * Liefert den konfigurierten ZIP-Steuerungsmodus mit sicherem Fallback auf `'controller'`.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @returns Aktiver Steuerungsmodus (`controller`, `actor` oder `modbus`).
 */
function getZipControlMode(adapter: LuxtronikAdapter): string {
	const raw = adapter.config.zip_control_mode;
	return typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : 'controller';
}

/**
 * Prüft, ob die konfigurierte Adaptersprache auf Deutsch eingestellt ist.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @returns true bei deutscher Spracheinstellung.
 */
function isGermanLanguage(adapter: LuxtronikAdapter): boolean {
	return (adapter.config as unknown as Record<string, unknown>).language === 'de';
}

/**
 * Liefert eine optionale Read-Back-Funktion des `ModbusManager`, falls vorhanden (kompatibel mit schmalen Mocks).
 *
 * @param modbusManager - Referenz auf `adapter.modbusManager`.
 * @returns Aufrufbare Read-Back-Funktion oder `null`.
 */
function getZipFeedbackReader(modbusManager: unknown): (() => Promise<boolean | null>) | null {
	if (
		modbusManager &&
		typeof modbusManager === 'object' &&
		'readZipRequestFeedback' in modbusManager &&
		typeof (modbusManager as { readZipRequestFeedback?: unknown }).readZipRequestFeedback === 'function'
	) {
		return () =>
			(modbusManager as { readZipRequestFeedback: () => Promise<boolean | null> }).readZipRequestFeedback();
	}
	return null;
}

/**
 * Liefert das lesbare Modbus-Ziel-Label passend zur aktiven Protokollgeneration (`Holding 10070` vs. `Coil 7`).
 *
 * @param modbusManager - Referenz auf `adapter.modbusManager`.
 * @returns Lesbare Zielbeschreibung für Status und Logs.
 */
function getModbusZipTargetLabel(modbusManager: unknown): string {
	if (
		modbusManager &&
		typeof modbusManager === 'object' &&
		'protocolVersion' in modbusManager &&
		(modbusManager as { protocolVersion?: unknown }).protocolVersion === 'shi'
	) {
		return 'Holding 10070 (SHI ZIP)';
	}
	return `Coil ${CONSTANTS.MODBUS_COIL_ZIP}`;
}

/**
 * Liefert die aktuelle Laufgeneration einer Adapter-Instanz.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @returns Aktuelle Laufgeneration.
 */
function getZipRunGeneration(adapter: LuxtronikAdapter): number {
	return zipRunGenerations.get(adapter) ?? 0;
}

/**
 * Erhöht die Laufgeneration einer Adapter-Instanz um 1 und liefert den neuen Wert.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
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
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param task - Die auszuführende asynchrone Transaktion.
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
 * Begrenzt einen asynchronen Aufruf zeitlich, damit hängende DB-, Aktor- oder Modbus-Promises
 * die serielle ZIP-Queue und zeitgesteuerte Hardwarestopps nicht dauerhaft blockieren.
 *
 * @param promise - Der zeitlich zu begrenzende Promise.
 * @param timeoutMs - Maximale Wartezeit in Millisekunden.
 * @param label - Beschreibung für die Timeout-Fehlermeldung.
 * @returns Ergebnis des Promises oder Rejection bei Timeout.
 */
async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
	let timer: ReturnType<typeof globalThis.setTimeout> | null = null;
	try {
		return await new Promise<T>((resolve, reject) => {
			timer = globalThis.setTimeout(() => {
				reject(new Error(`${label} timed out after ${timeoutMs} ms`));
			}, timeoutMs);
			if (
				typeof timer === 'object' &&
				timer !== null &&
				typeof (timer as { unref?: () => void }).unref === 'function'
			) {
				(timer as { unref: () => void }).unref();
			}
			promise.then(resolve, reject);
		});
	} finally {
		if (timer !== null) {
			globalThis.clearTimeout(timer);
		}
	}
}

/**
 * Löscht einen eventuell anstehenden Wiederholungs-Timer nach einem fehlgeschlagenen ZIP-Stopp.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 */
function clearZipStopRetryTimer(adapter: LuxtronikAdapter): void {
	const existing = zipStopRetryTimers.get(adapter);
	if (existing) {
		adapter.clearTimeout(existing);
		zipStopRetryTimers.delete(adapter);
	}
}

/**
 * Löscht einen eventuell anstehenden Modbus-Read-Back-Verifikationstimer.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 */
function clearZipVerifyTimer(adapter: LuxtronikAdapter): void {
	const existing = zipVerifyTimers.get(adapter);
	if (existing) {
		adapter.clearTimeout(existing);
		zipVerifyTimers.delete(adapter);
	}
}

/**
 * Sperrt neue ZIP-Aktivierungen und Wiederholungs-/Verifikations-Timer während der Shutdown-Phase des Adapters.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 */
export function prepareZipShutdown(adapter: LuxtronikAdapter): void {
	shuttingDownAdapters.add(adapter);
	clearZipStopRetryTimer(adapter);
	clearZipVerifyTimer(adapter);
}

/**
 * Hebt eine vorherige Shutdown-Sperre beim Adapterstart auf.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 */
export function resetZipShutdownState(adapter: LuxtronikAdapter): void {
	shuttingDownAdapters.delete(adapter);
	zipRuntimeStates.delete(adapter);
	zipStatusSnapshots.delete(adapter);
	zipRunGenerations.delete(adapter);
	clearZipStopRetryTimer(adapter);
	clearZipVerifyTimer(adapter);
}

/**
 * Liefert eine Kopie des zuletzt aufgezeichneten ZIP-Laufzeit- und Recovery-Status einer Instanz.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @returns Aktueller `ZipStatusSnapshot` oder `null`, falls noch kein Lauf stattfand.
 */
export function getZipRuntimeStatus(adapter: LuxtronikAdapter): ZipStatusSnapshot | null {
	const snap = zipStatusSnapshots.get(adapter);
	if (!snap) {
		return null;
	}
	return {
		...snap,
		affectedParameters: [...snap.affectedParameters],
		invalidBackupKeys: [...snap.invalidBackupKeys],
		failedTargets: [...snap.failedTargets],
	};
}

// =========================================================
// HELPER FUNCTIONS
// =========================================================

/**
 * Validiert und begrenzt eine angeforderte ZIP-Laufzeit auf `[1, MAX_DURATION_SECONDS]`.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param durationSeconds - Angeforderte Dauer in Sekunden.
 * @param fallbackSeconds - Ersatzwert bei nicht-endlicher Eingabe.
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
 * @param state - Der gelesene ioBroker-State.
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
 * Liest eine endliche Zahl aus einem ioBroker-State oder liefert `null`.
 *
 * @param state - Der gelesene ioBroker-State.
 * @returns Endliche Zahl oder `null`.
 */
function readFiniteNumber(state: ioBroker.State | null | undefined): number | null {
	if (!state || state.val === null || state.val === undefined || state.val === '') {
		return null;
	}
	const num = typeof state.val === 'number' ? state.val : Number(String(state.val).trim().replace(',', '.'));
	return Number.isFinite(num) ? num : null;
}

/**
 * Wandelt einen gesicherten Originalwert schlüsselspezifisch in einen gültigen Rohwert um
 * oder liefert `null`, falls Wert, Format oder Wertebereich ungültig sind.
 *
 * @param key - Betroffener Datenpunkt-Schlüssel im `STATE_MAPPING`.
 * @param val - Der gesicherte Konfigurationswert.
 * @returns Endlicher, bereichsgeprüfter numerischer Rohwert oder `null`.
 */
function parseRestorableRawValueForKey(
	key: keyof typeof STATE_MAPPING,
	val: ioBroker.StateValue | null | undefined,
): number | null {
	if (val === null || val === undefined || val === '') {
		return null;
	}

	let num: number | null = null;
	if (typeof val === 'string') {
		const trimmed = val.trim();
		if (trimmed === '') {
			return null;
		}
		if (trimmed.includes(':')) {
			// Schaltuhr-Slots sind strikt Uhrzeiten (00:00..24:00), keine beliebigen Dauern
			const parsed = timeStringToSeconds(trimmed, false);
			num = Number.isFinite(parsed) ? parsed : null;
		} else if (/^[+-]?\d+(?:\.\d+)?$/.test(trimmed)) {
			const parsed = Number(trimmed);
			num = Number.isFinite(parsed) ? parsed : null;
		} else {
			return null;
		}
	} else if (typeof val === 'boolean') {
		num = val ? 1 : 0;
	} else if (typeof val === 'number') {
		num = Number.isFinite(val) ? val : null;
	} else {
		return null;
	}

	if (num === null || !Number.isFinite(num)) {
		return null;
	}

	if (CONTROLLER_TIME_KEYS.has(key)) {
		return Number.isInteger(num) && num >= 0 && num <= 86400 ? num : null;
	}
	if (key === 'hotWaterCircPumpTimerTableSelected') {
		return Number.isInteger(num) && num >= 0 && num <= 2 ? num : null;
	}
	if (key === 'hotWaterCircPumpOnTime' || key === 'hotWaterCircPumpOffTime') {
		return num >= 0 && num <= 1440 ? num : null;
	}

	return num;
}

/**
 * Validiert eine gesicherte ZIP-Originalkonfiguration vollständig vor ihrer Nutzung (B04).
 * Prüft alle Pflichtschlüssel sowie vorhandene optionale Schlüssel auf Typ, Format und Wertebereich.
 *
 * @param config - Die zu prüfende Originalkonfiguration.
 * @returns Strukturiertes Validierungsergebnis inkl. ungültiger Pflichtschlüssel und geparster Rohwerte.
 */
export function validateOriginalZipConfig(config: ZipConfig | null | undefined): ZipBackupValidationResult {
	if (!config || typeof config !== 'object' || Array.isArray(config)) {
		return {
			valid: false,
			invalidRequiredKeys: [...REQUIRED_CONTROLLER_BACKUP_KEYS],
			invalidOptionalKeys: [],
			parsedValues: [],
		};
	}

	const requiredSet = new Set<string>(REQUIRED_CONTROLLER_BACKUP_KEYS);
	const invalidRequiredKeys: string[] = [];
	const invalidOptionalKeys: string[] = [];
	const parsedValues: Array<{ key: keyof typeof STATE_MAPPING; rawVal: number; originalVal: ioBroker.StateValue }> =
		[];

	// 1. Alle Pflichtschlüssel strikt prüfen
	for (const reqKey of REQUIRED_CONTROLLER_BACKUP_KEYS) {
		const rawVal = parseRestorableRawValueForKey(reqKey, config[reqKey]);
		if (rawVal === null) {
			invalidRequiredKeys.push(reqKey);
		} else {
			parsedValues.push({
				key: reqKey,
				rawVal,
				originalVal: config[reqKey] as ioBroker.StateValue,
			});
		}
	}

	// 2. Optionale gesicherte Schlüssel prüfen (falls vorhanden und ungültig, als Diagnose vermerken)
	for (const [key, val] of Object.entries(config)) {
		if (requiredSet.has(key) || val === null || val === undefined) {
			continue;
		}
		if (!Object.prototype.hasOwnProperty.call(STATE_MAPPING, key)) {
			continue;
		}
		const typedKey = key;
		const def = STATE_MAPPING[typedKey];
		if (!def || !def.luxWriteId) {
			continue;
		}
		const rawVal = parseRestorableRawValueForKey(typedKey, val);
		if (rawVal === null) {
			invalidOptionalKeys.push(key);
		} else {
			parsedValues.push({ key: typedKey, rawVal, originalVal: val });
		}
	}

	return {
		valid: invalidRequiredKeys.length === 0,
		invalidRequiredKeys,
		invalidOptionalKeys,
		parsedValues,
	};
}

/**
 * Rechnet einen wiederhergestellten Hardware-Rohwert anhand der Mapping-Definition
 * in den passenden ioBroker-Anzeigewert um (z. B. Sekunden -> `"HH:MM:SS"` für Zeit-Strings).
 *
 * @param key - Der betroffene Datenpunkt-Schlüssel im `STATE_MAPPING`.
 * @param rawVal - Der zurückgeschriebene Hardware-Rohwert.
 * @param fallbackVal - Ursprünglich gesicherter Wert als Fallback.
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
 * Liest den aktuellen Rohwert (`0` oder `1`) eines booleschen Hardware-Registers aus RAM-Cache oder bestätigtem State.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param key - Der Datenpunkt-Schlüssel.
 * @param luxId - Die zugehörige Luxtronik-Register-ID.
 * @returns `1` falls aktiv, sonst `0`.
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
 * Best-Effort-Aktualisierung eines reinen Anzeige-/Steuer-States mit Timeout-Schutz,
 * damit ein hängender DB-Write weder die serielle Queue noch einen Hardwarestopp blockiert.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param stateId - Die relative State-ID.
 * @param val - Der neue Wert.
 * @param useChangedOnly - Nutzt `setStateChangedAsync`, falls `true`.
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
		const op = useChangedOnly
			? Promise.resolve(adapter.setStateChangedAsync(stateId, { val, ack: true }))
			: Promise.resolve(adapter.setState(stateId, { val, ack: true }));
		await withTimeout(op, CONSTANTS.DISPLAY_WRITE_TIMEOUT_MS, `ZIP display write '${stateId}'`);
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`[ZIP] Non-critical display state update failed for '${stateId}': ${msg}`, 'warn', adapter);
	}
}

/**
 * Aktualisiert den instanzbezogenen Laufzeit- und Recovery-Status und publiziert ihn best-effort
 * als JSON-State (`Information.12_SystemInfo.zip_status_json`) für UI und Diagnose.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param update - Aktualisierte Statusfelder.
 * @param update.state - Neuer Laufzeitzustand.
 * @param update.modbusFeedback - Optionaler Status der Modbus-Read-Back-Prüfung.
 * @param update.affectedParameters - Betroffene Parameter oder Aktoren.
 * @param update.invalidBackupKeys - Ungültige/fehlende Pflichtschlüssel bei Recovery-Fehler.
 * @param update.failedTargets - Fehlgeschlagene Ziele beim Stopp/Rollback.
 * @param update.retryAttempt - Aktuelle Retry-Nummer.
 * @param update.nextRetryAt - Geplanter nächster Retry-Zeitpunkt oder `null`.
 * @param update.confirmedNow - Ob der aktuelle Zustandswechsel bestätigt wurde.
 * @param update.lastError - Letzte Fehlermeldung oder `null`.
 */
async function publishZipStatus(
	adapter: LuxtronikAdapter,
	update: {
		state: ZipRuntimeState;
		modbusFeedback?: ZipModbusFeedbackState;
		affectedParameters?: string[];
		invalidBackupKeys?: string[];
		failedTargets?: string[];
		retryAttempt?: number;
		nextRetryAt?: number | null;
		confirmedNow?: boolean;
		lastError?: string | null;
	},
): Promise<void> {
	const now = Date.now();
	const prev = zipStatusSnapshots.get(adapter);
	const snapshot: ZipStatusSnapshot = {
		state: update.state,
		confirmedRunning: update.state === 'running',
		unconfirmedStop: update.state === 'unconfirmed_stop',
		recoveryRequired: update.state === 'unconfirmed_stop' || update.state === 'recovery_error',
		mode: getZipControlMode(adapter),
		modbusFeedback: update.modbusFeedback !== undefined ? update.modbusFeedback : (prev?.modbusFeedback ?? null),
		generation: getZipRunGeneration(adapter),
		affectedParameters: update.affectedParameters ?? prev?.affectedParameters ?? [],
		invalidBackupKeys: update.invalidBackupKeys ?? [],
		failedTargets: update.failedTargets ?? [],
		retryAttempt: update.retryAttempt ?? 0,
		maxRetries: CONSTANTS.MAX_STOP_RETRIES,
		nextRetryAt: update.nextRetryAt ?? null,
		lastConfirmedAt: update.confirmedNow ? now : (prev?.lastConfirmedAt ?? null),
		updatedAt: now,
		lastError: update.lastError ?? null,
	};

	zipRuntimeStates.set(adapter, update.state);
	zipStatusSnapshots.set(adapter, snapshot);

	if (typeof adapter.setStateChangedAsync !== 'function') {
		return;
	}

	try {
		if (typeof adapter.setObjectNotExistsAsync === 'function') {
			await withTimeout(
				Promise.resolve(
					adapter.setObjectNotExistsAsync(ZIP_STATUS_STATE_ID, {
						type: 'state',
						common: {
							name: {
								en: 'ZIP runtime & recovery status (JSON)',
								de: 'ZIP Laufzeit- & Recovery-Status (JSON)',
							},
							type: 'string',
							role: 'json',
							read: true,
							write: false,
						},
						native: {},
					}),
				),
				CONSTANTS.DISPLAY_WRITE_TIMEOUT_MS,
				'ZIP status object creation',
			);
		}
		await withTimeout(
			Promise.resolve(
				adapter.setStateChangedAsync(ZIP_STATUS_STATE_ID, { val: JSON.stringify(snapshot), ack: true }),
			),
			CONSTANTS.DISPLAY_WRITE_TIMEOUT_MS,
			'ZIP status state write',
		);
	} catch {
		// Diagnose-State ist best-effort und darf Hardware-Steuerung nie blockieren
	}
}

/**
 * Markiert einen unbestätigten Stopp- oder Recovery-Fehler sichtbar über `zip_status_json` und
 * `Virtual_ZIP_Status = true`. Bei transienten Hardware-/Aktor-Fehlern werden bis zu `MAX_STOP_RETRIES`
 * begrenzte, generationsgebundene Wiederholungen geplant; bei einer beschädigten Sicherung
 * (`backupInvalid === true`) wird der Recovery-Fehler ohne endlose Fehlversuche erhalten.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param options - Fehlerdetails für Diagnose und Retry-Steuerung.
 * @param options.failedTargets - Liste fehlgeschlagener Ziele.
 * @param options.affectedParameters - Betroffene Parameter oder Aktoren.
 * @param options.invalidBackupKeys - Fehlende/ungültige Pflichtschlüssel bei beschädigter Sicherung.
 * @param options.backupInvalid - True bei dauerhaft ungültiger/beschädigter Sicherung (B04).
 * @param options.isShutdown - Gibt an, ob der Vorgang während `onUnload` stattfindet.
 * @param options.retryAttempt - Bisherige Anzahl der Wiederholungen (`0` = Erstversuch).
 * @param options.lastError - Zusammenfassende Fehlermeldung.
 */
async function handleUnconfirmedStopOrRollback(
	adapter: LuxtronikAdapter,
	options: {
		failedTargets: string[];
		affectedParameters: string[];
		invalidBackupKeys: string[];
		backupInvalid: boolean;
		isShutdown: boolean;
		retryAttempt: number;
		lastError: string;
	},
): Promise<void> {
	const { failedTargets, affectedParameters, invalidBackupKeys, backupInvalid, isShutdown, retryAttempt, lastError } =
		options;
	const nextState: ZipRuntimeState = backupInvalid ? 'recovery_error' : 'unconfirmed_stop';

	await safeUpdateDisplayState(adapter, getDpPath('Virtual_ZIP_Remaining_Time'), 0, true);
	await safeUpdateDisplayState(adapter, getDpPath('Virtual_ZIP_Status'), true, true);

	if (backupInvalid) {
		await publishZipStatus(adapter, {
			state: 'recovery_error',
			affectedParameters,
			invalidBackupKeys,
			failedTargets,
			retryAttempt,
			nextRetryAt: null,
			lastError,
		});
		writeLog(
			`[ZIP] Recovery error: persisted backup is incomplete or invalid (keys: ${invalidBackupKeys.join(', ') || 'unknown'}). Preserving backup without deletion and keeping Virtual_ZIP_Status=true.`,
			'error',
			adapter,
		);
		return;
	}

	if (!isShutdown && !shuttingDownAdapters.has(adapter)) {
		const nextAttempt = retryAttempt + 1;
		if (nextAttempt <= CONSTANTS.MAX_STOP_RETRIES) {
			const retryDelayMs = CONSTANTS.STOP_RETRY_BASE_DELAY_MS * nextAttempt;
			const nextRetryAt = Date.now() + retryDelayMs;
			const retryGeneration = getZipRunGeneration(adapter);

			await publishZipStatus(adapter, {
				state: nextState,
				affectedParameters,
				invalidBackupKeys,
				failedTargets,
				retryAttempt: nextAttempt,
				nextRetryAt,
				lastError,
			});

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
			await publishZipStatus(adapter, {
				state: nextState,
				affectedParameters,
				invalidBackupKeys,
				failedTargets,
				retryAttempt,
				nextRetryAt: null,
				lastError,
			});
			writeLog(
				`[ZIP] Stop/rollback NOT confirmed after ${CONSTANTS.MAX_STOP_RETRIES} retries (failed target(s): ${failedTargets.join(', ') || 'unknown'}). Giving up automatic retries; Virtual_ZIP_Status remains true!`,
				'error',
				adapter,
			);
		}
	} else {
		await publishZipStatus(adapter, {
			state: nextState,
			affectedParameters,
			invalidBackupKeys,
			failedTargets,
			retryAttempt,
			nextRetryAt: null,
			lastError,
		});
		writeLog(
			`[ZIP] Stop/rollback NOT fully confirmed during shutdown (failed target(s): ${failedTargets.join(', ') || 'unknown'}). Keeping Virtual_ZIP_Status=true for recovery on next start.`,
			'error',
			adapter,
		);
	}
}

/**
 * Sichert oder löscht die persistente Kopie von `originalZipConfig` im `hidden`-Ordner (Crash-Schutz).
 * Wirft beim Sichern (`config !== null`) Fehler explizit weiter, damit kein Hardware-Eingriff ohne gültige Sicherung startet.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param config - Die zu sichernde Originalkonfiguration oder `null` zum Löschen.
 */
async function persistOriginalZipConfig(adapter: LuxtronikAdapter, config: ZipConfig | null): Promise<void> {
	try {
		if (!ensuredZipStorage.has(adapter)) {
			await withTimeout(
				Promise.resolve(
					adapter.setObjectNotExistsAsync('hidden', {
						type: 'folder',
						common: { name: 'Hidden System Data' },
						native: {},
					}),
				),
				CONSTANTS.IO_OP_TIMEOUT_MS,
				'ZIP hidden folder creation',
			);
			await withTimeout(
				Promise.resolve(
					adapter.setObjectNotExistsAsync(CONSTANTS.PERSISTED_CONFIG_ID, {
						type: 'state',
						common: {
							name: 'Persisted original ZIP configuration for crash recovery',
							type: 'string',
							role: 'json',
							read: true,
							write: false,
						},
						native: {},
					}),
				),
				CONSTANTS.IO_OP_TIMEOUT_MS,
				'ZIP backup state creation',
			);
			ensuredZipStorage.add(adapter);
		}
		await withTimeout(
			Promise.resolve(
				adapter.setState(CONSTANTS.PERSISTED_CONFIG_ID, {
					val: config ? JSON.stringify(config) : '',
					ack: true,
				}),
			),
			CONSTANTS.IO_OP_TIMEOUT_MS,
			'ZIP backup persistence write',
		);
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
 * Lädt eine eventuell aus einem früheren Lauf/Absturz persistierte Originalkonfiguration
 * und unterscheidet strikt zwischen fehlender Sicherung (`empty`) und beschädigtem JSON (`invalid`).
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @returns Strukturiertes Ladeergebnis ohne stilles Verwerfen beschädigter Sicherungen.
 */
async function loadPersistedOriginalZipConfig(adapter: LuxtronikAdapter): Promise<PersistedBackupLoadResult> {
	try {
		const state = await withTimeout(
			Promise.resolve(adapter.getStateAsync(CONSTANTS.PERSISTED_CONFIG_ID)),
			CONSTANTS.IO_OP_TIMEOUT_MS,
			'ZIP persisted backup read',
		);
		if (!state || state.val === null || state.val === undefined) {
			return { status: 'empty', config: null };
		}
		if (typeof state.val !== 'string') {
			return {
				status: 'invalid',
				config: null,
				error: `Persisted ZIP backup has unexpected type '${typeof state.val}'.`,
			};
		}
		const trimmed = state.val.trim();
		if (trimmed === '') {
			return { status: 'empty', config: null };
		}
		const parsed: unknown = JSON.parse(trimmed);
		if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
			return { status: 'loaded', config: parsed };
		}
		return {
			status: 'invalid',
			config: null,
			error: 'Persisted ZIP backup JSON is not an object.',
		};
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`[ZIP] Could not parse persisted original ZIP config: ${msg}`, 'warn', adapter);
		return {
			status: 'invalid',
			config: null,
			error: `Corrupted persisted ZIP backup JSON: ${msg}`,
		};
	}
}

/**
 * Schützt den Speicher durch Read-Before-Write direkt auf Rohwert-Ebene.
 * Überspringt den Schreibvorgang nur dann, wenn ein bestätigter State (`ack: true`) und der Rohparameter-Cache bereits übereinstimmen.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param key - Der betroffene Datenpunkt-Schlüssel.
 * @param luxId - Die Luxtronik-ID.
 * @param rawValue - Der rohe Messwert.
 * @param skipDelay - Überspringt die künstliche Wartezeit (z. B. beim Shutdown).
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
			const parsed = timeStringToSeconds(state.val, false);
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
 * Stoppt Haupt-Timeout, Countdown-Intervall und einen eventuell laufenden Modbus-Verifikationstimer der ZIP.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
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
	clearZipVerifyTimer(adapter);
}

/**
 * Startet bzw. verlängert den Haupt-Abschalttimer und den sichtbaren Restlaufzeit-Countdown.
 * Bindet jeden Abschalttimer an eine eindeutige Laufgeneration und prüft ausdrücklich,
 * ob ein gültiger Ersatz-Timer erzeugt wurde, BEVOR bestehende Timer gelöscht werden.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param durationSeconds - Die Dauer in Sekunden.
 * @param onTimeoutCallback - Callback mit zugehöriger Laufgeneration, wenn der Timer abläuft.
 * @returns true, wenn der Abschalttimer erfolgreich geplant wurde; sonst false (bestehende Timer bleiben unberührt).
 */
async function startZipTimerAndCountdown(
	adapter: LuxtronikAdapter,
	durationSeconds: number,
	onTimeoutCallback: (generation: number) => Promise<void>,
): Promise<boolean> {
	if (shuttingDownAdapters.has(adapter)) {
		return false;
	}

	const remainingDp = getDpPath('Virtual_ZIP_Remaining_Time');
	const clampedSeconds = clampDurationSeconds(adapter, durationSeconds, 60);
	const timeoutMs = Math.min(clampedSeconds * 1000, CONSTANTS.MAX_NODE_TIMEOUT_MS);
	const nextEndTime = Date.now() + timeoutMs;
	const nextGeneration = getZipRunGeneration(adapter) + 1;

	// 1. Ersatz-Abschalttimer zuerst synchron anlegen und Ergebnis explizit prüfen.
	// Wichtig: adapter.zipTimer hier NICHT synchron außerhalb der Queue löschen —
	// feuert ein alter Timer, während eine Verlängerung bereits in der Queue steht,
	// würde ein vorzeitiges clearZipTimer() `isConfirmedRunning` verfälschen und doppelt einschalten.
	const newZipTimer = adapter.setTimeout(() => {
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
			if (
				shuttingDownAdapters.has(adapter) ||
				!adapter.zipEndTime ||
				getZipRunGeneration(adapter) !== nextGeneration
			) {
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

	// 5. Anzeige der Restlaufzeit best-effort (mit Timeout) aktualisieren — darf den Abschalttimer niemals gefährden
	await safeUpdateDisplayState(adapter, remainingDp, clampedSeconds, true);
	return true;
}

/**
 * Verifiziert ~5 Sekunden nach einem Modbus-ZIP-Start, ob die Wärmepumpe die Anforderung (`Holding 10070` / `Coil 7`)
 * beibehalten bzw. den echten Ausgang `ZIPout` eingeschaltet hat.
 * Hat die Wärmepumpe `10070` (z. B. wegen aktiver ZIP-Pausenzeit) selbst auf `0` zurückgesetzt und ist `ZIPout` aus,
 * werden Timer und `Virtual_ZIP_Status` sauber zurückgesetzt.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param expectedGeneration - Die Laufgeneration der zu prüfenden Aktivierung.
 * @param localId - Relative ID des auslösenden Steuer-Datenpunkts (`Actions.Activate_Zip`).
 */
async function verifyModbusZipActivationInternal(
	adapter: LuxtronikAdapter,
	expectedGeneration: number,
	localId: string,
): Promise<void> {
	if (
		shuttingDownAdapters.has(adapter) ||
		getZipRunGeneration(adapter) !== expectedGeneration ||
		zipRuntimeStates.get(adapter) !== 'running'
	) {
		return;
	}

	const feedbackReader = getZipFeedbackReader(adapter.modbusManager);
	if (!feedbackReader) {
		return;
	}

	const targetLabel = getModbusZipTargetLabel(adapter.modbusManager);
	let modbusReqActive: boolean | null = null;
	try {
		modbusReqActive = await withTimeout(
			feedbackReader(),
			CONSTANTS.IO_OP_TIMEOUT_MS,
			`ZIP Modbus read-back (${targetLabel})`,
		);
	} catch (err: unknown) {
		if (adapter.isDebugLogActive) {
			const msg = err instanceof Error ? err.message : String(err);
			writeLog(`[ZIP] Modbus read-back timed out/failed (${targetLabel}): ${msg}`, 'debug', adapter);
		}
		return;
	}

	// Nach dem Await erneut prüfen, ob diese Generation noch aktuell ist
	if (
		shuttingDownAdapters.has(adapter) ||
		getZipRunGeneration(adapter) !== expectedGeneration ||
		zipRuntimeStates.get(adapter) !== 'running'
	) {
		return;
	}

	const zipOutState = await adapter.getStateAsync(getDpPath('ZIPout'));
	const physicalOutputOn =
		isConfirmedStateValue(zipOutState) &&
		(zipOutState.val === 1 || zipOutState.val === true || String(zipOutState.val) === '1');

	if (modbusReqActive === false && !physicalOutputOn) {
		const isDe = isGermanLanguage(adapter);
		const reasonMsg = isDe
			? `ZIP-Anforderung (${targetLabel}) wurde von der Wärmepumpe zurückgesetzt (z. B. aktive ZIP-Pausenzeit) und echter Ausgang ZIPout ist AUS.`
			: `ZIP request (${targetLabel}) was reset by the heat pump (e.g. active pause time) and physical output ZIPout is OFF.`;

		clearZipTimer(adapter);
		await safeUpdateDisplayState(adapter, getDpPath('Virtual_ZIP_Remaining_Time'), 0, true);
		await safeUpdateDisplayState(adapter, getDpPath('Virtual_ZIP_Status'), false, true);
		await safeUpdateDisplayState(adapter, localId, false, false);
		await safeUpdateDisplayState(adapter, getDpPath('Activate_Zip'), false, true);

		await publishZipStatus(adapter, {
			state: 'idle',
			modbusFeedback: 'rejected',
			affectedParameters: [targetLabel],
			invalidBackupKeys: [],
			failedTargets: [],
			retryAttempt: 0,
			nextRetryAt: null,
			confirmedNow: false,
			lastError: reasonMsg,
		});

		writeLog(`[ZIP] ${reasonMsg}`, 'warn', adapter);
		void recordDecision(adapter, {
			rule: 'ZIP',
			outcome: 'blocked',
			channel: 'modbus',
			target: targetLabel,
			requestedValue: true,
			confirmedValue: false,
			summary: reasonMsg,
		});
		return;
	}

	if (modbusReqActive === true || physicalOutputOn) {
		await publishZipStatus(adapter, {
			state: 'running',
			modbusFeedback: 'confirmed',
			affectedParameters: [targetLabel],
			invalidBackupKeys: [],
			failedTargets: [],
			retryAttempt: 0,
			nextRetryAt: null,
			confirmedNow: true,
			lastError: null,
		});
		if (adapter.isDebugLogActive) {
			writeLog(
				`[ZIP] Modbus read-back confirmed (${targetLabel}=${String(modbusReqActive)}, ZIPout=${physicalOutputOn ? 1 : 0}).`,
				'debug',
				adapter,
			);
		}
		return;
	}

	await publishZipStatus(adapter, {
		state: 'running',
		modbusFeedback: 'unavailable',
		affectedParameters: [targetLabel],
	});
}

/**
 * Plant die nachgelagerte Read-Back-Prüfung (~5 s) für eine Modbus-ZIP-Aktivierung ein.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param expectedGeneration - Laufgeneration des gestarteten Zyklus.
 * @param localId - Relative State-ID des Auslösers.
 */
function scheduleModbusZipVerification(adapter: LuxtronikAdapter, expectedGeneration: number, localId: string): void {
	clearZipVerifyTimer(adapter);
	if (shuttingDownAdapters.has(adapter)) {
		return;
	}
	const handle = adapter.setTimeout(() => {
		zipVerifyTimers.delete(adapter);
		if (!shuttingDownAdapters.has(adapter)) {
			void enqueueZipOp(adapter, () =>
				verifyModbusZipActivationInternal(adapter, expectedGeneration, localId),
			).catch((err: unknown) => {
				const msg = err instanceof Error ? err.message : String(err);
				writeLog(`[ZIP] Error during Modbus read-back verification: ${msg}`, 'debug', adapter);
			});
		}
	}, CONSTANTS.MODBUS_VERIFY_DELAY_MS);
	if (handle) {
		zipVerifyTimers.set(adapter, handle);
	}
}

/**
 * Liefert Präfix und End-Suffix für die Zirkulations-Zeittabelle eines bestimmten Wochentags.
 *
 * @param tableMode - Aktiver Tabellenmodus (`0` = Woche, `1` = 5+2, `2` = Tage).
 * @param dayOfWeek - Wochentag (`0` = Sonntag .. `6` = Samstag).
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
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param prefix - Das Tabellenpräfix.
 * @param endSuffix - Das Suffix für Endzeiten (`'End'` oder `'Ende'`).
 * @returns Liste gültiger `[startSec, endSec]`-Paare.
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
			typeof startState.val === 'number' ? startState.val : timeStringToSeconds(String(startState.val), false);
		const endSec =
			typeof endState.val === 'number' ? endState.val : timeStringToSeconds(String(endState.val), false);

		if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || startSec === endSec) {
			continue;
		}
		validSlots.push([startSec, endSec]);
	}

	return validSlots;
}

/**
 * Prüft dynamisch, ob die aktuelle Uhrzeit laut Luxtronik-Zeitprogrammen für Zirkulation freigegeben ist
 * (inkl. Über-Mitternacht-Fenstern und überhängenden Fenstern vom Vortag).
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @returns true, wenn Zirkulation laut Zeitprogramm aktuell erlaubt ist.
 */
async function isZipAllowedBySchedule(adapter: LuxtronikAdapter): Promise<boolean> {
	const config = adapter.config;

	// Bei Modbus oder deaktivierten Hardware-Timern immer freigeben
	if (getZipControlMode(adapter) === 'modbus' || config.zip_lWP_aktiv === true) {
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
 * Interne Implementierung zur Wiederherstellung der Originalkonfiguration (muss innerhalb von `enqueueZipOp` laufen).
 * Validiert persistente oder zwischengespeicherte Sicherungen VOR jedem Schreibbefehl vollständig (B04):
 * Fehlen Pflichtwerte oder sind sie ungültig, wird die Sicherung NICHT gelöscht und ein Recovery-Fehler gemeldet.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param skipDelay - Überspringt die künstliche Wartezeit (z. B. beim Shutdown).
 * @returns Detailliertes Recovery-Ergebnis inkl. ungültiger/fehlgeschlagener Schlüssel.
 */
async function restoreOriginalZipConfigInternal(
	adapter: LuxtronikAdapter,
	skipDelay = false,
): Promise<RestoreZipConfigOutcome> {
	if (!adapter.originalZipConfig) {
		const persisted = await loadPersistedOriginalZipConfig(adapter);
		if (persisted.status === 'invalid') {
			return {
				ok: false,
				backupInvalid: true,
				invalidBackupKeys: ['persisted_backup_json'],
				failedWriteKeys: [],
				affectedParameters: [...REQUIRED_CONTROLLER_BACKUP_KEYS],
				error: persisted.error ?? 'Persisted ZIP backup is corrupted.',
			};
		}
		if (persisted.status === 'loaded' && persisted.config) {
			adapter.originalZipConfig = persisted.config;
		}
	}

	if (!adapter.originalZipConfig) {
		return {
			ok: true,
			backupInvalid: false,
			invalidBackupKeys: [],
			failedWriteKeys: [],
			affectedParameters: [],
		};
	}

	// B04: Sicherung vor Nutzung vollständig validieren — fehlende/ungültige Pflichtwerte niemals still überspringen!
	const validation = validateOriginalZipConfig(adapter.originalZipConfig);
	if (!validation.valid) {
		const errorMsg = `Cannot restore ZIP configuration: missing or invalid required backup parameter(s): ${validation.invalidRequiredKeys.join(', ')}.`;
		writeLog(`[ZIP] ${errorMsg} Preserving backup for manual/recovery inspection.`, 'error', adapter);
		return {
			ok: false,
			backupInvalid: true,
			invalidBackupKeys: validation.invalidRequiredKeys,
			failedWriteKeys: [],
			affectedParameters: validation.invalidRequiredKeys,
			error: errorMsg,
		};
	}

	if (validation.invalidOptionalKeys.length > 0) {
		writeLog(
			`[ZIP] Skipping invalid optional cached value(s) during restore: ${validation.invalidOptionalKeys.join(', ')}.`,
			'warn',
			adapter,
		);
	}

	const failedWriteKeys: string[] = [];
	const affectedParameters: string[] = [];

	for (const item of validation.parsedValues) {
		const def = STATE_MAPPING[item.key];
		if (!def || !def.luxWriteId) {
			continue;
		}
		const luxId = Number(def.luxWriteId);
		if (Number.isNaN(luxId)) {
			continue;
		}

		affectedParameters.push(item.key);
		try {
			await queueWrite(adapter, luxId, item.rawVal);
			const displayVal = formatRestoredDisplayValue(item.key, item.rawVal, item.originalVal);
			await safeUpdateDisplayState(adapter, getDpPath(item.key), displayVal, false);
			if (!skipDelay) {
				await delay(adapter, CONSTANTS.WRITE_DELAY);
			}
		} catch (err: unknown) {
			failedWriteKeys.push(item.key);
			const msg = err instanceof Error ? err.message : String(err);
			writeLog(`Error restoring ZIP parameter '${item.key}': ${msg}`, 'error', adapter);
		}
	}

	if (failedWriteKeys.length === 0) {
		adapter.originalZipConfig = null;
		await persistOriginalZipConfig(adapter, null);
		return {
			ok: true,
			backupInvalid: false,
			invalidBackupKeys: [],
			failedWriteKeys: [],
			affectedParameters,
		};
	}

	return {
		ok: false,
		backupInvalid: false,
		invalidBackupKeys: [],
		failedWriteKeys,
		affectedParameters,
		error: `Failed restoring ZIP parameter(s): ${failedWriteKeys.join(', ')}`,
	};
}

/**
 * Interne Implementierung zum Stoppen von ZIP und Entlüftung (muss innerhalb von `enqueueZipOp` laufen).
 * Prüft bei generationsgebundenen Timer-/Retry-Aufträgen vor und nach Await-Phasen, ob zwischenzeitlich
 * eine neuere Laufgeneration gestartet wurde, und begrenzt hängende Aktor-/Modbus-Aufrufe zeitlich.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param isShutdown - Gibt an, ob der Stopp während `onUnload` erfolgt.
 * @param retryAttempt - Aktuelle Wiederholungsnummer (`0` = Erstversuch).
 * @param expectedGeneration - Optionale Laufgeneration für Timer- oder Retry-gebundene Abschaltungen.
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
	const activeGeneration = expectedGeneration ?? advanceZipRunGeneration(adapter);

	if (isSimulationMode(adapter)) {
		const isDe = isGermanLanguage(adapter);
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

	const mode = getZipControlMode(adapter);
	const actors = Array.isArray(adapter.config.actors) ? adapter.config.actors : [];
	const validActors = actors.filter(
		(a: { zip_external_relay_id?: unknown }) =>
			typeof a?.zip_external_relay_id === 'string' && a.zip_external_relay_id.trim() !== '',
	);

	clearZipTimer(adapter);
	clearZipStopRetryTimer(adapter);

	let stopFullyConfirmed = true;
	let backupInvalid = false;
	const failedTargets: string[] = [];
	const affectedParameters: string[] = [];
	const invalidBackupKeys: string[] = [];
	let lastError = '';

	// 1. Externe Aktoren einzeln und zeitlich begrenzt abschalten
	if (mode === 'actor' && validActors.length > 0) {
		for (const actor of validActors) {
			const relayId = String(actor.zip_external_relay_id).trim();
			affectedParameters.push(relayId);
			try {
				await withTimeout(
					Promise.resolve(adapter.setForeignStateAsync(relayId, false, false)),
					CONSTANTS.IO_OP_TIMEOUT_MS,
					`ZIP relay stop '${relayId}'`,
				);
			} catch (err: unknown) {
				stopFullyConfirmed = false;
				failedTargets.push(relayId);
				const msg = err instanceof Error ? err.message : String(err);
				lastError = lastError || msg;
				writeLog(`[ZIP] Error switching off external relay '${relayId}': ${msg}`, 'error', adapter);
			}
		}
		if (adapter.isDebugLogActive && validActors.length > 0 && failedTargets.length === 0) {
			writeLog(`[ZIP] Stop command sent for all ${validActors.length} external relay(s).`, 'debug', adapter);
		}
	}

	// 2. Modbus Coil 7 / SHI Holding 10070 zeitlich begrenzt abschalten (falls Modus = 'modbus')
	if (mode === 'modbus') {
		const targetLabel = getModbusZipTargetLabel(adapter.modbusManager);
		affectedParameters.push(targetLabel);
		try {
			if (adapter.modbusManager && adapter.modbusManager.isAvailable) {
				await withTimeout(
					Promise.resolve(adapter.modbusManager.writeRegister(CONSTANTS.MODBUS_COIL_ZIP, 0, true)),
					CONSTANTS.IO_OP_TIMEOUT_MS,
					`ZIP Modbus ${targetLabel} stop`,
				);
				if (adapter.isDebugLogActive) {
					writeLog(`[ZIP] Modbus ${targetLabel} switched OFF.`, 'debug', adapter);
				}
			} else {
				const virtualBefore = await adapter.getStateAsync(getDpPath('Virtual_ZIP_Status'));
				if (virtualBefore?.val === true) {
					stopFullyConfirmed = false;
					failedTargets.push(`Modbus ${targetLabel} (unavailable)`);
					lastError = lastError || 'Modbus interface unavailable';
					writeLog(
						`[ZIP] Cannot confirm Modbus ${targetLabel} OFF: Modbus interface unavailable.`,
						'error',
						adapter,
					);
				}
			}
		} catch (err: unknown) {
			stopFullyConfirmed = false;
			failedTargets.push(`Modbus ${targetLabel}`);
			const msg = err instanceof Error ? err.message : String(err);
			lastError = lastError || msg;
			writeLog(`[ZIP] Error switching off Modbus ${targetLabel}: ${msg}`, 'error', adapter);
		}
	}

	// 3. Internen Luxtronik-Regler zurücksetzen (falls Modus = 'controller' oder eine Sicherung existiert)
	try {
		const [activateZipState, virtualZipState, runDeaerateState, persistedLoad] = await Promise.all([
			adapter.getStateAsync(getDpPath('Activate_Zip')),
			adapter.getStateAsync(getDpPath('Virtual_ZIP_Status')),
			adapter.getStateAsync(getDpPath('runDeaerate')),
			adapter.originalZipConfig
				? Promise.resolve<PersistedBackupLoadResult>({ status: 'loaded', config: adapter.originalZipConfig })
				: loadPersistedOriginalZipConfig(adapter),
		]);

		if (!adapter.originalZipConfig && persistedLoad.status === 'loaded' && persistedLoad.config) {
			adapter.originalZipConfig = persistedLoad.config;
		}

		const hasPersistedOrCachedBackup = adapter.originalZipConfig !== null || persistedLoad.status === 'invalid';
		const isZipActive =
			activateZipState?.val === true || virtualZipState?.val === true || hasPersistedOrCachedBackup;
		const isDeaerateActive = runDeaerateState?.val === 1 || runDeaerateState?.val === true;

		if ((mode === 'controller' && (isZipActive || isDeaerateActive)) || hasPersistedOrCachedBackup) {
			if (adapter.isDebugLogActive || isShutdown) {
				writeLog('Stopping active controller ZIP macro and deaeration program...', 'info', adapter);
			}

			const restoreOutcome = await restoreOriginalZipConfigInternal(adapter, isShutdown);
			affectedParameters.push(...restoreOutcome.affectedParameters);
			if (!restoreOutcome.ok) {
				stopFullyConfirmed = false;
				if (restoreOutcome.backupInvalid) {
					backupInvalid = true;
					invalidBackupKeys.push(...restoreOutcome.invalidBackupKeys);
					failedTargets.push('originalZipConfig(invalid)');
				} else {
					failedTargets.push(
						...(restoreOutcome.failedWriteKeys.length > 0
							? restoreOutcome.failedWriteKeys
							: ['originalZipConfig']),
					);
				}
				lastError = lastError || restoreOutcome.error || 'ZIP config restore failed';
			}

			try {
				await safeRawWrite(adapter, 'runDeaerate', CONSTANTS.CMD_DEAERATE, 0, isShutdown);
				const dpDeaerate = getDpPath('runDeaerate');
				if (dpDeaerate) {
					await withTimeout(
						Promise.resolve(adapter.setOwnStateIfDifferent(dpDeaerate, false, true)),
						CONSTANTS.DISPLAY_WRITE_TIMEOUT_MS,
						'ZIP runDeaerate display write',
					);
				}
			} catch (err: unknown) {
				stopFullyConfirmed = false;
				failedTargets.push('runDeaerate');
				const msg = err instanceof Error ? err.message : String(err);
				lastError = lastError || msg;
				writeLog(`[ZIP] Error resetting runDeaerate: ${msg}`, 'error', adapter);
			}

			try {
				await safeRawWrite(adapter, 'hotWaterCircPumpDeaerate', CONSTANTS.CMD_ZIP, 0, isShutdown);
				const dpCircDeaerate = getDpPath('hotWaterCircPumpDeaerate');
				if (dpCircDeaerate) {
					await withTimeout(
						Promise.resolve(adapter.setOwnStateIfDifferent(dpCircDeaerate, false, true)),
						CONSTANTS.DISPLAY_WRITE_TIMEOUT_MS,
						'ZIP hotWaterCircPumpDeaerate display write',
					);
				}
			} catch (err: unknown) {
				stopFullyConfirmed = false;
				failedTargets.push('hotWaterCircPumpDeaerate');
				const msg = err instanceof Error ? err.message : String(err);
				lastError = lastError || msg;
				writeLog(`[ZIP] Error resetting hotWaterCircPumpDeaerate: ${msg}`, 'error', adapter);
			}
		}
	} catch (err: unknown) {
		stopFullyConfirmed = false;
		const msg = err instanceof Error ? err.message : String(err);
		lastError = lastError || msg;
		writeLog(`Error stopping ZIP/Deaeration: ${msg}`, 'error', adapter);
	} finally {
		// Generationsprüfung auch nach Await-Phasen: keine Überschreibung einer neueren Laufgeneration
		if (getZipRunGeneration(adapter) !== activeGeneration) {
			writeLog(
				`[ZIP] Skipping final idle state update for superseded generation ${activeGeneration} (current: ${getZipRunGeneration(adapter)}).`,
				'debug',
				adapter,
			);
		} else {
			const remainingDp = getDpPath('Virtual_ZIP_Remaining_Time');
			const dpZip = getDpPath('Activate_Zip');
			const virtualDp = getDpPath('Virtual_ZIP_Status');

			// Restlaufzeit-Timer ist abgelaufen/gestoppt -> immer auf 0 setzen
			await safeUpdateDisplayState(adapter, remainingDp, 0, true);
			// Steuerbefehl IMMER mit ack: true quittieren (niemals ack: false, sonst Rückkopplungsschleife!)
			await safeUpdateDisplayState(adapter, dpZip, false, true);

			if (stopFullyConfirmed) {
				await publishZipStatus(adapter, {
					state: 'idle',
					modbusFeedback: null,
					affectedParameters: Array.from(new Set(affectedParameters)),
					invalidBackupKeys: [],
					failedTargets: [],
					retryAttempt: 0,
					nextRetryAt: null,
					confirmedNow: true,
					lastError: null,
				});
				await safeUpdateDisplayState(adapter, virtualDp, false, true);
			} else {
				await handleUnconfirmedStopOrRollback(adapter, {
					failedTargets: Array.from(new Set(failedTargets)),
					affectedParameters: Array.from(new Set(affectedParameters)),
					invalidBackupKeys: Array.from(new Set(invalidBackupKeys)),
					backupInvalid,
					isShutdown,
					retryAttempt,
					lastError: lastError || 'ZIP stop/rollback not fully confirmed',
				});
			}
		}
	}
}

/**
 * Reiht einen timergebundenen Abschaltauftrag für eine bestimmte Laufgeneration in die ZIP-Warteschlange ein.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param expectedGeneration - Die Laufgeneration, die den Timer angelegt hat.
 * @returns Promise nach Abschluss der eingereihten Abschaltung.
 */
function stopZipForGeneration(adapter: LuxtronikAdapter, expectedGeneration: number): Promise<void> {
	return enqueueZipOp(adapter, () => stopZipAndDeaerationInternal(adapter, false, 0, expectedGeneration));
}

// =========================================================
// MAIN EXPORTS
// =========================================================

/**
 * Stellt die gesicherte Originalkonfiguration der Zirkulationspumpe aus Cache oder Persistenz wieder her.
 * Validiert alle Pflichtparameter vor dem Zurückschreiben (B04) und löscht beschädigte Sicherungen nicht.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @returns true bei vollständiger Wiederherstellung, sonst false.
 */
export async function restoreOriginalZipConfig(adapter: LuxtronikAdapter): Promise<boolean> {
	return enqueueZipOp(adapter, async () => {
		const outcome = await restoreOriginalZipConfigInternal(adapter, false);
		if (!outcome.ok) {
			await publishZipStatus(adapter, {
				state: outcome.backupInvalid ? 'recovery_error' : 'unconfirmed_stop',
				affectedParameters: outcome.affectedParameters,
				invalidBackupKeys: outcome.invalidBackupKeys,
				failedTargets: outcome.backupInvalid ? ['originalZipConfig(invalid)'] : outcome.failedWriteKeys,
				lastError: outcome.error ?? 'ZIP restore failed',
			});
		}
		return outcome.ok;
	});
}

/**
 * Stoppt das aktive Zirkulationspumpen-Makro und das Entlüftungsprogramm in allen Modi.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param isShutdown - Gibt an, ob der Stopp im Rahmen von `onUnload` erfolgt.
 */
export async function stopZipAndDeaeration(adapter: LuxtronikAdapter, isShutdown = false): Promise<void> {
	return enqueueZipOp(adapter, () => stopZipAndDeaerationInternal(adapter, isShutdown, 0));
}

/**
 * Prüft beim Adapterstart auf eine nach einem Absturz verbliebene ZIP-Aktivierung oder beschädigte Sicherung
 * und stellt den sicheren Zustand her bzw. meldet einen Recovery-Fehler ohne Datenverlust.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 */
export async function recoverZipAfterCrash(adapter: LuxtronikAdapter): Promise<void> {
	return enqueueZipOp(adapter, async () => {
		const persistedLoad = await loadPersistedOriginalZipConfig(adapter);
		const virtualStatus = await adapter.getStateAsync(getDpPath('Virtual_ZIP_Status'));
		const wasLeftRunning =
			virtualStatus?.val === true || persistedLoad.status === 'loaded' || persistedLoad.status === 'invalid';

		if (!wasLeftRunning) {
			return;
		}

		writeLog(
			'[ZIP] Detected unfinished ZIP operation from previous session/crash. Restoring safe configuration...',
			'warn',
			adapter,
		);
		if (persistedLoad.status === 'loaded' && persistedLoad.config && !adapter.originalZipConfig) {
			adapter.originalZipConfig = persistedLoad.config;
		}
		await stopZipAndDeaerationInternal(adapter, false, 0);
	});
}

/**
 * Aktiviert die Zirkulationspumpe (ZIP) im gewählten Steuerungsmodus für eine definierte Dauer.
 * Serialisiert je Instanz, begrenzt Laufzeiten und hängende I/O-Aufrufe, prüft Shutdown-Sperren
 * auch nach Await-Phasen, validiert Originalkonfigurationen vollständig, verifiziert Modbus-Starts
 * per Read-Back (~5 s) gegen `10070` und den echten Ausgang `ZIPout` und trennt bestätigten Betrieb
 * sauber von unbestätigten Stopps und Recovery-Fehlern.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param id - Die ID des auslösenden Datenpunkts.
 * @param durationSeconds - Die gewünschte Laufzeit in Sekunden.
 */
export async function handleActivateZip(adapter: LuxtronikAdapter, id: string, durationSeconds: number): Promise<void> {
	return enqueueZipOp(adapter, async () => {
		const localId = id.replace(`${adapter.namespace}.`, '');
		const isDe = isGermanLanguage(adapter);

		if (shuttingDownAdapters.has(adapter)) {
			await safeUpdateDisplayState(adapter, localId, false, false);
			return;
		}

		if (isSimulationMode(adapter)) {
			const mode = getZipControlMode(adapter);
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

		const mode = getZipControlMode(adapter);
		const actors = Array.isArray(adapter.config.actors) ? adapter.config.actors : [];
		const validActors = actors.filter(
			(a: { zip_external_relay_id?: unknown }) =>
				typeof a?.zip_external_relay_id === 'string' && a.zip_external_relay_id.trim() !== '',
		);

		if (Number.isFinite(durationSeconds) && durationSeconds <= 0) {
			await safeUpdateDisplayState(adapter, localId, false, false);
			await stopZipAndDeaerationInternal(adapter, false, 0);
			return;
		}

		// Neue Anforderung bricht einen eventuell noch wartenden Stopp-Retry ab
		clearZipStopRetryTimer(adapter);

		const safeDurationSeconds = clampDurationSeconds(adapter, durationSeconds, 60);

		// Nur bei BESTÄTIGT laufender Pumpe mit aktivem Abschalttimer wird verlängert.
		// Ein unbestätigter Stopp oder Recovery-Fehler wird nicht still als laufend behandelt.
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
			if (extended && !shuttingDownAdapters.has(adapter)) {
				await publishZipStatus(adapter, {
					state: 'running',
					confirmedNow: true,
					lastError: null,
				});
				await safeUpdateDisplayState(adapter, localId, true, false);
				if (mode === 'modbus' && getZipFeedbackReader(adapter.modbusManager)) {
					scheduleModbusZipVerification(adapter, getZipRunGeneration(adapter), localId);
				}
			}
			return;
		}

		// =========================================================
		// WEICHE 1: EXTERNER AKTOR (z. B. Shelly)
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
			const switchedRelays: string[] = [];
			for (const actor of validActors) {
				if (shuttingDownAdapters.has(adapter)) {
					break;
				}
				const relayId = String(actor.zip_external_relay_id).trim();
				try {
					await withTimeout(
						Promise.resolve(adapter.setForeignStateAsync(relayId, true, false)),
						CONSTANTS.IO_OP_TIMEOUT_MS,
						`ZIP relay start '${relayId}'`,
					);
					switchedCount++;
					switchedRelays.push(relayId);
				} catch (err) {
					const msg = err instanceof Error ? err.message : String(err);
					writeLog(`[ZIP] Error switching on ${relayId}: ${msg}`, 'error', adapter);
				}
			}

			if (shuttingDownAdapters.has(adapter)) {
				if (switchedCount > 0) {
					await stopZipAndDeaerationInternal(adapter, true, 0);
				} else {
					await safeUpdateDisplayState(adapter, localId, false, false);
				}
				return;
			}

			if (switchedCount === 0) {
				await safeUpdateDisplayState(adapter, localId, false, false);
				return;
			}

			const timerScheduled = await startZipTimerAndCountdown(adapter, safeDurationSeconds, async gen => {
				await stopZipForGeneration(adapter, gen);
			});
			if (!timerScheduled || shuttingDownAdapters.has(adapter)) {
				await stopZipAndDeaerationInternal(adapter, shuttingDownAdapters.has(adapter), 0);
				return;
			}

			await publishZipStatus(adapter, {
				state: 'running',
				modbusFeedback: null,
				affectedParameters: switchedRelays,
				invalidBackupKeys: [],
				failedTargets: [],
				retryAttempt: 0,
				nextRetryAt: null,
				confirmedNow: true,
				lastError: null,
			});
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
		// WEICHE 2: MODBUS TCP (Legacy Coil 7 / V3.9x SHI Holding 10070 + Read-Back)
		// =========================================================
		if (mode === 'modbus') {
			if (!adapter.modbusManager || !adapter.modbusManager.isAvailable) {
				writeLog('[ZIP] Mode is set to Modbus TCP, but Modbus is disabled or unreachable!', 'warn', adapter);
				await safeUpdateDisplayState(adapter, localId, false, false);
				return;
			}

			const targetLabel = getModbusZipTargetLabel(adapter.modbusManager);
			if (adapter.isDebugLogActive) {
				writeLog(`[ZIP] Switching ON via Modbus ${targetLabel} for ${safeDurationSeconds}s`, 'debug', adapter);
			}

			try {
				await withTimeout(
					Promise.resolve(adapter.modbusManager.writeRegister(CONSTANTS.MODBUS_COIL_ZIP, 1, true)),
					CONSTANTS.IO_OP_TIMEOUT_MS,
					`ZIP Modbus ${targetLabel} start`,
				);
			} catch (err: unknown) {
				const msg = err instanceof Error ? err.message : String(err);
				writeLog(`[ZIP] Failed to switch on Modbus ${targetLabel}: ${msg}`, 'error', adapter);
				await safeUpdateDisplayState(adapter, localId, false, false);
				return;
			}

			if (shuttingDownAdapters.has(adapter)) {
				await stopZipAndDeaerationInternal(adapter, true, 0);
				return;
			}

			const timerScheduled = await startZipTimerAndCountdown(adapter, safeDurationSeconds, async gen => {
				await stopZipForGeneration(adapter, gen);
			});
			if (!timerScheduled || shuttingDownAdapters.has(adapter)) {
				await stopZipAndDeaerationInternal(adapter, shuttingDownAdapters.has(adapter), 0);
				return;
			}

			const hasFeedbackReader = getZipFeedbackReader(adapter.modbusManager) !== null;
			const currentGeneration = getZipRunGeneration(adapter);

			await publishZipStatus(adapter, {
				state: 'running',
				modbusFeedback: hasFeedbackReader ? 'pending' : 'unavailable',
				affectedParameters: [targetLabel],
				invalidBackupKeys: [],
				failedTargets: [],
				retryAttempt: 0,
				nextRetryAt: null,
				confirmedNow: !hasFeedbackReader,
				lastError: null,
			});
			await safeUpdateDisplayState(adapter, localId, true, false);
			await safeUpdateDisplayState(adapter, getDpPath('Virtual_ZIP_Status'), true, true);
			void recordDecision(adapter, {
				rule: 'ZIP',
				outcome: 'applied',
				channel: 'modbus',
				target: targetLabel,
				requestedValue: safeDurationSeconds,
				confirmedValue: safeDurationSeconds,
				summary: isDe
					? `Zirkulationspumpe über Modbus (${targetLabel}) für ${safeDurationSeconds} s angefordert.`
					: `Circulation pump requested via Modbus (${targetLabel}) for ${safeDurationSeconds} s.`,
			});

			if (hasFeedbackReader) {
				scheduleModbusZipVerification(adapter, currentGeneration, localId);
			}
			return;
		}

		// =========================================================
		// WEICHE 3: INTERNER LUXTRONIK REGLER (Standard)
		// =========================================================
		const bzState = await adapter.getStateAsync(getDpPath('WP_BZ_akt'));
		const bzVal = readFiniteNumber(bzState) ?? 5;

		const [wwIstS, wwSollS, wwHystS, rLState, rSollState, hzHystState] = await Promise.all([
			adapter.getStateAsync(getDpPath('Warmwassertemperatur_Ist')),
			adapter.getStateAsync(getDpPath('Warmwassertemperatur_Soll')),
			adapter.getStateAsync(getDpPath('hotWaterTemperatureHysteresis')),
			adapter.getStateAsync(getDpPath('temperature_return')),
			adapter.getStateAsync(getDpPath('temperature_target_return')),
			adapter.getStateAsync(getDpPath('returnTemperatureHysteresis')),
		]);

		if (shuttingDownAdapters.has(adapter)) {
			await safeUpdateDisplayState(adapter, localId, false, false);
			return;
		}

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

			if (shuttingDownAdapters.has(adapter)) {
				await safeUpdateDisplayState(adapter, localId, false, false);
				return;
			}

			let wroteDeaerate = false;
			let wroteCircDeaerate = false;

			try {
				wroteDeaerate = await safeRawWrite(adapter, 'runDeaerate', CONSTANTS.CMD_DEAERATE, 1);
				if (shuttingDownAdapters.has(adapter)) {
					throw new Error('Adapter shutdown started during deaeration activation');
				}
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
					await handleUnconfirmedStopOrRollback(adapter, {
						failedTargets: rollbackFailures,
						affectedParameters: ['runDeaerate', 'hotWaterCircPumpDeaerate'],
						invalidBackupKeys: [],
						backupInvalid: false,
						isShutdown: shuttingDownAdapters.has(adapter),
						retryAttempt: 0,
						lastError: msg,
					});
				}
				return;
			}

			const timerScheduled = await startZipTimerAndCountdown(adapter, safeDurationSeconds, async gen => {
				await stopZipForGeneration(adapter, gen);
			});
			if (!timerScheduled || shuttingDownAdapters.has(adapter)) {
				await stopZipAndDeaerationInternal(adapter, shuttingDownAdapters.has(adapter), 0);
				return;
			}

			await publishZipStatus(adapter, {
				state: 'running',
				modbusFeedback: null,
				affectedParameters: ['runDeaerate', 'hotWaterCircPumpDeaerate'],
				invalidBackupKeys: [],
				failedTargets: [],
				retryAttempt: 0,
				nextRetryAt: null,
				confirmedNow: true,
				lastError: null,
			});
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

			if (shuttingDownAdapters.has(adapter)) {
				await safeUpdateDisplayState(adapter, localId, false, false);
				return;
			}

			const savedConfig: ZipConfig = {};
			CONTROLLER_BACKUP_KEYS.forEach((key, index) => {
				// 1. Priorität: aktueller Hardware-Rohparameter aus dem Regler-Snapshot (verhindert unbestätigte Sollwerte)
				const luxId = Number(STATE_MAPPING[key]?.luxWriteId);
				const rawCached = !Number.isNaN(luxId) ? adapter.currentRawParams?.[luxId] : undefined;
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
			const validation = validateOriginalZipConfig(savedConfig);
			if (!validation.valid) {
				writeLog(
					`[ZIP] Aborting controller ZIP activation: incomplete or unconfirmed original configuration (missing/invalid: ${validation.invalidRequiredKeys.join(', ')}). No hardware parameters modified.`,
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
			const validation = validateOriginalZipConfig(adapter.originalZipConfig);
			if (!validation.valid) {
				writeLog(
					`[ZIP] Aborting controller ZIP activation: cached original configuration is incomplete or invalid (missing/invalid: ${validation.invalidRequiredKeys.join(', ')}).`,
					'error',
					adapter,
				);
				await safeUpdateDisplayState(adapter, localId, false, false);
				return;
			}
		}

		if (shuttingDownAdapters.has(adapter)) {
			await safeUpdateDisplayState(adapter, localId, false, false);
			return;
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
				if (shuttingDownAdapters.has(adapter)) {
					throw new Error('Adapter shutdown started during controller ZIP activation');
				}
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
			const restoreOutcome = await restoreOriginalZipConfigInternal(adapter, shuttingDownAdapters.has(adapter));
			await safeUpdateDisplayState(adapter, localId, false, false);
			if (!restoreOutcome.ok) {
				advanceZipRunGeneration(adapter);
				await handleUnconfirmedStopOrRollback(adapter, {
					failedTargets: restoreOutcome.backupInvalid
						? ['originalZipConfig(invalid)']
						: restoreOutcome.failedWriteKeys.length > 0
							? restoreOutcome.failedWriteKeys
							: ['originalZipConfig'],
					affectedParameters: updates.map(u => u.key),
					invalidBackupKeys: restoreOutcome.invalidBackupKeys,
					backupInvalid: restoreOutcome.backupInvalid,
					isShutdown: shuttingDownAdapters.has(adapter),
					retryAttempt: 0,
					lastError: restoreOutcome.error ?? msg,
				});
			} else {
				await publishZipStatus(adapter, {
					state: 'idle',
					modbusFeedback: null,
					affectedParameters: updates.map(u => u.key),
					invalidBackupKeys: [],
					failedTargets: [],
					retryAttempt: 0,
					nextRetryAt: null,
					confirmedNow: true,
					lastError: null,
				});
				await safeUpdateDisplayState(adapter, getDpPath('Virtual_ZIP_Status'), false, true);
			}
			return;
		}

		const timerScheduled = await startZipTimerAndCountdown(adapter, safeDurationSeconds, async gen => {
			await stopZipForGeneration(adapter, gen);
		});
		if (!timerScheduled || shuttingDownAdapters.has(adapter)) {
			await stopZipAndDeaerationInternal(adapter, shuttingDownAdapters.has(adapter), 0);
			return;
		}

		await publishZipStatus(adapter, {
			state: 'running',
			modbusFeedback: null,
			affectedParameters: updates.map(u => u.key),
			invalidBackupKeys: [],
			failedTargets: [],
			retryAttempt: 0,
			nextRetryAt: null,
			confirmedNow: true,
			lastError: null,
		});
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
 * @param adapter - Die aktuelle Adapter-Instanz.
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
 * Prüft bei einem `StateChange`, ob ein abonnierter Bewegungsmelder ausgelöst hat.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param id - Die ID des Datenpunkts.
 * @param state - Der neue Status des Datenpunkts.
 * @returns true, wenn der `StateChange` zu einem konfigurierten Bewegungsmelder gehörte.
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

	const matchedSensor = config.motionSensors.find(
		(s: { oid?: unknown; name?: string }) => typeof s?.oid === 'string' && s.oid.trim() === id,
	);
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

		const minRunIntervalSec =
			typeof config.zip_last_run_min === 'number' &&
			Number.isFinite(config.zip_last_run_min) &&
			config.zip_last_run_min > 0
				? config.zip_last_run_min
				: 600;

		if (isCurrentlyActive || now - lastZipChange > minRunIntervalSec * 1000) {
			if (adapter.isDebugLogActive) {
				writeLog(
					`Motion registered at sensor '${matchedSensor.name || id}'. Launching or extending circulation pump ZIP macro sequence.`,
					'debug',
					adapter,
				);
			}
			await adapter.setState(getDpPath('Activate_Zip'), { val: true, ack: false });
		} else if (adapter.isDebugLogActive) {
			writeLog(
				`Motion registered at sensor '${matchedSensor.name || id}' but circulation pump execution suppressed due to anti-cycling protective interval timer.`,
				'debug',
				adapter,
			);
		}
	}

	return true;
}

/**
 * Deaktiviert die regulären Hardware-Timer der Zirkulationspumpe beim Adapter-Start.
 * Serialisiert über die ZIP-Queue, damit sich der Start-Reset nicht mit einem frühen `Activate_Zip` überlappt.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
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
		if (getZipControlMode(adapter) === 'modbus') {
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
					if (shuttingDownAdapters.has(adapter)) {
						return;
					}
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
