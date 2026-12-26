import { writeLog } from './logger';
import { getDpPath } from './stateMapping';
import type { LuxtronikAdapter } from './types';

/** Auslösende Regel oder Teilsystem einer protokollierten Entscheidung. */
export type DecisionRule = 'PV' | 'CycleOpt' | 'HUP' | 'ZIP' | 'IdleDefaults' | 'Action' | 'Modbus' | 'TCP' | 'System';

/** Ergebnisstatus einer Regel- oder Aktionsausführung. */
export type DecisionOutcome = 'applied' | 'simulated' | 'blocked' | 'skipped' | 'error';

/** Verwendeter Übertragungs- bzw. Ausführungskanal einer Entscheidung. */
export type DecisionChannel = 'tcp' | 'modbus' | 'relay' | 'simulation' | 'none';

/** Fachliche Unterscheidung zwischen physischer Änderung, Adapteranforderung, Simulation und Diagnose. */
export type DecisionEventKind = 'physical_change' | 'adapter_request' | 'simulation' | 'diagnostic';

/** Expliziter Bestätigungsstatus einer protokollierten Entscheidung. */
export type DecisionConfirmationState = 'confirmed' | 'unconfirmed' | 'simulated' | 'not_applicable';

/** Zulässige primitive Werttypen für Soll-, Ist- und Kennzahlfelder im Entscheidungsprotokoll. */
export type DecisionPrimitiveValue = string | number | boolean | null;

/** Ein einzelner nachvollziehbarer Eintrag im Entscheidungs- & Simulationsprotokoll. */
export interface DecisionLogEntry {
	/** Zeitstempel in Unix-Millisekunden */
	ts: number;
	/** Auslösende Regel oder Teilsystem */
	rule: DecisionRule;
	/** Ergebnis der Regelausführung */
	outcome: DecisionOutcome;
	/** Fachliche Einordnung (`physical_change`, `adapter_request`, `simulation` oder `diagnostic`) */
	eventKind?: DecisionEventKind;
	/** Verständliche Klartext-Zusammenfassung für UI & Diagnose */
	summary: string;
	/** Auslösende Quelle bzw. Daten-/Regelherkunft (Standard: `rule`) */
	source?: string;
	/** Betroffener Parameter, Aktor oder Register-Bezeichner */
	target?: string;
	/** Angeforderter Zielwert */
	requestedValue?: DecisionPrimitiveValue;
	/** Von der Hardware bestätigter Wert (null bei Simulation/Blockade/Fehler oder ausstehender Bestätigung) */
	confirmedValue?: DecisionPrimitiveValue;
	/** Strukturierter Bestätigungsstatus (`confirmed`, `unconfirmed`, `simulated`, `not_applicable`) */
	confirmationState?: DecisionConfirmationState;
	/** Verwendeter Übertragungskanal */
	channel?: DecisionChannel;
	/** Ausschlaggebende Messwerte zum Entscheidungszeitpunkt */
	metrics?: Record<string, DecisionPrimitiveValue>;
	/** Optionaler technischer Detail- oder Blockiergrund */
	reason?: string;
}

/** Eingabeobjekt zum Protokollieren einer neuen Entscheidung. */
export type DecisionInput = Omit<DecisionLogEntry, 'ts'>;

/** Optionale Laufzeitparameter für das Schreiben eines Protokolleintrags. */
export interface RecordDecisionOptions {
	/** Maximale Wartezeit für den Datenbank-Schreibvorgang in Millisekunden (Standard: 3000 ms) */
	writeTimeoutMs?: number;
}

/** Interner instanzisolierter Zustand des Entscheidungsprotokolls. */
interface DecisionInstanceState {
	/** Ringpuffer der protokollierten Entscheidungen (neuester zuerst) */
	entries: DecisionLogEntry[];
	/** Begrenzte Deduplizierungs-Map für wiederholte Meldungen (chronologisch geordnet) */
	lastDedupeMap: Map<string, number>;
	/** Markiert eine durch Shutdown geschlossene Instanz */
	closed: boolean;
	/** Aktive AbortController zum sofortigen Abbruch hängender Schreib-Wartezeiten bei Shutdown */
	abortControllers: Set<AbortController>;
	/** Zeigt an, dass nach Abschluss des aktuellen Writes ein neuer Snapshot geschrieben werden muss */
	pendingFlush: boolean;
	/** Aktuell laufender koaleszierter Schreibvorgang oder null */
	activeFlushPromise: Promise<void> | null;
}

/** Unterdrückt identische wiederholte Blockier-/Skip-/Simulationsmeldungen innerhalb von 60 s */
const DEDUPE_WINDOW_MS = 60_000;

/** Harte Obergrenze für gespeicherte Deduplizierungs-Schlüssel pro Instanz (Schutz bei Bursts) */
const MAX_DEDUPE_ENTRIES = 200;

/** Maximale Wartezeit auf einen DB-Write, damit hängende Writes Aktionen/Shutdown nicht blockieren */
const DEFAULT_DECISION_WRITE_TIMEOUT_MS = 3_000;

const DEFAULT_MAX_DECISION_ENTRIES = 100;
const DEFAULT_DECISION_RETENTION_HOURS = 48;
const MIN_DECISION_ENTRIES = 10;
const MAX_ALLOWED_DECISION_ENTRIES = 500;

const VALID_RULES = new Set<DecisionRule>([
	'PV',
	'CycleOpt',
	'HUP',
	'ZIP',
	'IdleDefaults',
	'Action',
	'Modbus',
	'TCP',
	'System',
]);
const VALID_OUTCOMES = new Set<DecisionOutcome>(['applied', 'simulated', 'blocked', 'skipped', 'error']);
const VALID_CHANNELS = new Set<DecisionChannel>(['tcp', 'modbus', 'relay', 'simulation', 'none']);

/** Instanz-isolierter Zustand für das Entscheidungsprotokoll (Compact-Modus-sicher) */
const decisionStates = new WeakMap<LuxtronikAdapter, DecisionInstanceState>();

/** Bereits über `clearDecisionLog()` geschlossene Instanzen (verhindert Re-Registrierung nach Shutdown) */
const closedAdapters = new WeakSet<LuxtronikAdapter>();

/**
 * Parst eine optionale ganzzahlige Konfigurationsangabe sicher oder liefert null.
 *
 * @param val - Roher Konfigurationswert.
 * @returns Gerundete endliche Ganzzahl oder null.
 */
function parseOptionalInt(val: unknown): number | null {
	if (val === undefined || val === null) {
		return null;
	}
	if (typeof val === 'number') {
		return Number.isFinite(val) ? Math.round(val) : null;
	}
	if (typeof val === 'string') {
		const trimmed = val.trim();
		if (trimmed === '') {
			return null;
		}
		const parsed = Number(trimmed.replace(',', '.'));
		return Number.isFinite(parsed) ? Math.round(parsed) : null;
	}
	return null;
}

/**
 * Berechnet die wirksamen Ringpuffer- und Aufbewahrungsgrenzen aus der Adapter-Konfiguration.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @returns Maximale Eintragszahl und Aufbewahrungsdauer in Millisekunden.
 */
function getDecisionLogLimits(adapter: LuxtronikAdapter): { maxEntries: number; retentionMs: number } {
	const cfg = adapter.config as unknown as Record<string, unknown>;
	const rawMax = parseOptionalInt(cfg.decision_log_max_entries);
	const maxEntries =
		rawMax !== null
			? Math.min(MAX_ALLOWED_DECISION_ENTRIES, Math.max(MIN_DECISION_ENTRIES, rawMax))
			: DEFAULT_MAX_DECISION_ENTRIES;

	const rawHours = parseOptionalInt(cfg.decision_log_retention_hours);
	const retentionHours = rawHours !== null ? Math.min(720, Math.max(0, rawHours)) : DEFAULT_DECISION_RETENTION_HOURS;

	return { maxEntries, retentionMs: retentionHours * 3600 * 1000 };
}

/**
 * Bereinigt eine Liste von Entscheidungseinträgen nach Alter und maximaler Anzahl.
 *
 * @param entries - Zu filternde Einträge (neuester zuerst).
 * @param maxEntries - Maximale Anzahl zu behaltender Einträge.
 * @param retentionMs - Maximales Alter in Millisekunden (`0` deaktiviert die Altersgrenze).
 * @param now - Referenzzeitpunkt in Unix-Millisekunden.
 * @returns Bereinigtes Array.
 */
function pruneDecisionEntries(
	entries: DecisionLogEntry[],
	maxEntries: number,
	retentionMs: number,
	now: number,
): DecisionLogEntry[] {
	const cutoff = retentionMs > 0 ? now - retentionMs : 0;
	const filtered = cutoff > 0 ? entries.filter(item => item.ts >= cutoff) : entries;
	return filtered.slice(0, maxEntries);
}

/**
 * Normalisiert einen primitiven Wert für Soll-/Ist- und Metrikfelder.
 *
 * @param val - Roher Wert.
 * @returns Bereinigter primitiver Wert oder undefined bei nicht darstellbaren Typen.
 */
function sanitizePrimitiveValue(val: unknown): DecisionPrimitiveValue | undefined {
	if (val === null) {
		return null;
	}
	if (typeof val === 'string' || typeof val === 'boolean') {
		return val;
	}
	if (typeof val === 'number') {
		return Number.isFinite(val) ? val : null;
	}
	return undefined;
}

/**
 * Erstellt eine tiefe, bereinigte Kopie eines Metrik-Objekts.
 *
 * @param metrics - Optionales Metrik-Objekt.
 * @returns Neu allokierte Metrik-Kopie oder undefined.
 */
function cloneMetrics(
	metrics: Record<string, DecisionPrimitiveValue> | undefined,
): Record<string, DecisionPrimitiveValue> | undefined {
	if (!metrics || typeof metrics !== 'object' || Array.isArray(metrics)) {
		return undefined;
	}
	const copy: Record<string, DecisionPrimitiveValue> = {};
	let hasEntries = false;
	for (const [key, rawVal] of Object.entries(metrics)) {
		const sanitized = sanitizePrimitiveValue(rawVal);
		if (sanitized !== undefined) {
			copy[key] = sanitized;
			hasEntries = true;
		}
	}
	return hasEntries ? copy : undefined;
}

/**
 * Erstellt eine tiefe Kopie eines einzelnen Entscheidungseintrags inkl. verschachtelter `metrics`,
 * sodass externe Mutationen niemals den internen Ringpuffer verändern können.
 *
 * @param entry - Zu klonender Entscheidungseintrag.
 * @returns Vollständig entkoppelte Kopie des Eintrags.
 */
function cloneDecisionEntry(entry: DecisionLogEntry): DecisionLogEntry {
	const clonedMetrics = cloneMetrics(entry.metrics);
	return {
		ts: entry.ts,
		rule: entry.rule,
		outcome: entry.outcome,
		...(entry.eventKind !== undefined ? { eventKind: entry.eventKind } : {}),
		summary: entry.summary,
		...(entry.source !== undefined ? { source: entry.source } : {}),
		...(entry.target !== undefined ? { target: entry.target } : {}),
		...(entry.requestedValue !== undefined ? { requestedValue: entry.requestedValue } : {}),
		...(entry.confirmedValue !== undefined ? { confirmedValue: entry.confirmedValue } : {}),
		...(entry.confirmationState !== undefined ? { confirmationState: entry.confirmationState } : {}),
		...(entry.channel !== undefined ? { channel: entry.channel } : {}),
		...(clonedMetrics !== undefined ? { metrics: clonedMetrics } : {}),
		...(entry.reason !== undefined ? { reason: entry.reason } : {}),
	};
}

/**
 * Erzeugt einen konsistent normalisierten `DecisionLogEntry` mit klar getrennter Ereignisart,
 * Quelle, Übertragungskanal und tatsächlicher Hardware-Bestätigung.
 *
 * @param input - Rohe Entscheidungsdaten.
 * @param ts - Zeitstempel in Unix-Millisekunden.
 * @returns Konsistent normalisierter und tief geklonter Entscheidungseintrag.
 */
function normalizeDecisionEntry(input: DecisionInput, ts: number): DecisionLogEntry {
	const outcome: DecisionOutcome = VALID_OUTCOMES.has(input.outcome) ? input.outcome : 'error';
	const rule: DecisionRule = VALID_RULES.has(input.rule) ? input.rule : 'System';

	const channel: DecisionChannel =
		outcome === 'simulated'
			? 'simulation'
			: input.channel && VALID_CHANNELS.has(input.channel)
				? input.channel
				: 'none';

	const source = typeof input.source === 'string' && input.source.trim() !== '' ? input.source.trim() : rule;
	const target = typeof input.target === 'string' && input.target.trim() !== '' ? input.target.trim() : undefined;
	const reason = typeof input.reason === 'string' && input.reason.trim() !== '' ? input.reason.trim() : undefined;
	const requestedValue =
		input.requestedValue !== undefined ? sanitizePrimitiveValue(input.requestedValue) : undefined;

	// Simulationen, Blockaden, Skips und Fehler dürfen niemals als physisch bestätigt markiert sein
	const rawConfirmed =
		outcome === 'applied' && input.confirmedValue !== undefined
			? sanitizePrimitiveValue(input.confirmedValue)
			: outcome !== 'applied' && (input.confirmedValue !== undefined || requestedValue !== undefined)
				? null
				: undefined;

	let confirmationState: DecisionConfirmationState;
	if (outcome === 'simulated') {
		confirmationState = 'simulated';
	} else if (outcome === 'applied') {
		confirmationState = rawConfirmed !== undefined && rawConfirmed !== null ? 'confirmed' : 'unconfirmed';
	} else {
		confirmationState = 'not_applicable';
	}

	const eventKind: DecisionEventKind =
		input.eventKind ??
		(outcome === 'simulated'
			? 'simulation'
			: outcome === 'applied'
				? confirmationState === 'confirmed'
					? 'physical_change'
					: 'adapter_request'
				: 'diagnostic');

	const clonedMetrics = cloneMetrics(input.metrics);

	return {
		ts,
		rule,
		outcome,
		eventKind,
		summary: input.summary,
		source,
		channel,
		confirmationState,
		...(target !== undefined ? { target } : {}),
		...(requestedValue !== undefined ? { requestedValue } : {}),
		...(rawConfirmed !== undefined ? { confirmedValue: rawConfirmed } : {}),
		...(clonedMetrics !== undefined ? { metrics: clonedMetrics } : {}),
		...(reason !== undefined ? { reason } : {}),
	};
}

/**
 * Erstellt einen frischen Instanzzustand für das Entscheidungsprotokoll.
 *
 * @returns Initialisierter `DecisionInstanceState`.
 */
function createDecisionState(): DecisionInstanceState {
	return {
		entries: [],
		lastDedupeMap: new Map<string, number>(),
		closed: false,
		abortControllers: new Set<AbortController>(),
		pendingFlush: false,
		activeFlushPromise: null,
	};
}

/**
 * Liefert den aktiven Instanzzustand oder null, wenn die Instanz bereits geschlossen wurde.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @returns Aktiver `DecisionInstanceState` oder null nach Shutdown.
 */
function getActiveDecisionState(adapter: LuxtronikAdapter): DecisionInstanceState | null {
	if (closedAdapters.has(adapter)) {
		return null;
	}
	let state = decisionStates.get(adapter);
	if (!state) {
		state = createDecisionState();
		decisionStates.set(adapter, state);
	}
	return state.closed ? null : state;
}

/**
 * Erzwingt die harte Obergrenze (`MAX_DEDUPE_ENTRIES`) auf der Deduplizierungs-Map.
 * Löscht zunächst abgelaufene Schlüssel und verdrängt bei anhaltendem Burst die ältesten Einträge.
 *
 * @param map - Instanzbezogene Deduplizierungs-Map.
 * @param key - Einzutragender Deduplizierungs-Schlüssel.
 * @param now - Aktueller Zeitstempel in Unix-Millisekunden.
 */
function recordDedupeKeyWithHardCap(map: Map<string, number>, key: string, now: number): void {
	if (map.has(key)) {
		map.delete(key);
	}
	map.set(key, now);

	if (map.size <= MAX_DEDUPE_ENTRIES) {
		return;
	}

	for (const [existingKey, ts] of map) {
		if (now - ts >= DEDUPE_WINDOW_MS) {
			map.delete(existingKey);
		}
	}

	while (map.size > MAX_DEDUPE_ENTRIES) {
		const oldestKey = map.keys().next().value;
		if (oldestKey === undefined) {
			break;
		}
		map.delete(oldestKey);
	}
}

/**
 * Begrenzt einen asynchronen Datenbank-Schreibaufruf durch ioBroker-Timeout (`adapter.setTimeout`)
 * und Shutdown-AbortSignal, damit ein hängender DB-Promise weder Aktions-Handler noch Shutdown unbegrenzt blockiert.
 *
 * @param adapter - Die aktuelle Adapter-Instanz (für ioBroker-Timerverwaltung).
 * @param operation - Der auszuführende DB-Schreib-Promise.
 * @param timeoutMs - Maximale Wartezeit in Millisekunden.
 * @param signal - AbortSignal für sofortigen Abbruch bei Shutdown.
 * @returns Ausgang des Wartens (`completed`, `timeout`, `aborted` oder `error`).
 */
async function raceWriteWithTimeoutAndAbort(
	adapter: LuxtronikAdapter,
	operation: Promise<unknown>,
	timeoutMs: number,
	signal: AbortSignal,
): Promise<{ status: 'completed' | 'timeout' | 'aborted' | 'error'; errorMessage?: string }> {
	if (signal.aborted) {
		operation.catch(() => undefined);
		return { status: 'aborted' };
	}

	const safeTimeoutMs =
		Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.round(timeoutMs) : DEFAULT_DECISION_WRITE_TIMEOUT_MS;
	const abortSignalWithTimeout = AbortSignal as typeof AbortSignal & {
		timeout?: (milliseconds: number) => AbortSignal;
	};

	return await new Promise(resolve => {
		let settled = false;
		let timer: ioBroker.Timeout | undefined;
		let fallbackTimeoutSignal: AbortSignal | null = null;
		let onFallbackTimeout: (() => void) | null = null;
		let onAbort: (() => void) | null = null;

		const finish = (result: {
			status: 'completed' | 'timeout' | 'aborted' | 'error';
			errorMessage?: string;
		}): void => {
			if (settled) {
				return;
			}
			settled = true;
			if (timer !== undefined && typeof adapter.clearTimeout === 'function') {
				adapter.clearTimeout(timer);
				timer = undefined;
			}
			if (fallbackTimeoutSignal !== null && onFallbackTimeout !== null) {
				fallbackTimeoutSignal.removeEventListener('abort', onFallbackTimeout);
				fallbackTimeoutSignal = null;
				onFallbackTimeout = null;
			}
			if (onAbort !== null) {
				signal.removeEventListener('abort', onAbort);
				onAbort = null;
			}
			resolve(result);
		};

		onAbort = (): void => {
			finish({ status: 'aborted' });
		};

		signal.addEventListener('abort', onAbort, { once: true });

		if (typeof adapter.setTimeout === 'function') {
			timer = adapter.setTimeout(() => {
				finish({ status: 'timeout' });
			}, safeTimeoutMs);
		} else if (typeof abortSignalWithTimeout.timeout === 'function') {
			fallbackTimeoutSignal = abortSignalWithTimeout.timeout(safeTimeoutMs);
			onFallbackTimeout = (): void => {
				finish({ status: 'timeout' });
			};
			fallbackTimeoutSignal.addEventListener('abort', onFallbackTimeout, { once: true });
		}

		operation.then(
			() => finish({ status: 'completed' }),
			(err: unknown) =>
				finish({
					status: 'error',
					errorMessage: err instanceof Error ? err.message : String(err),
				}),
		);
	});
}

/**
 * Persistiert den aktuellen Ringpuffer koalesziert und zeitlich begrenzt in `decision_log_json`.
 * Bei Bursts wird nach einem laufenden Write nur noch der jeweils neueste Snapshot geschrieben.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param state - Aktiver Instanzzustand.
 * @param dp - Ziel-State-Pfad für `decision_log_json`.
 * @param writeTimeoutMs - Maximale Wartezeit je Schreibversuch in Millisekunden.
 */
async function flushDecisionLog(
	adapter: LuxtronikAdapter,
	state: DecisionInstanceState,
	dp: string,
	writeTimeoutMs: number,
): Promise<void> {
	if (state.closed || closedAdapters.has(adapter)) {
		return;
	}

	state.pendingFlush = true;

	if (state.activeFlushPromise) {
		await state.activeFlushPromise;
		return;
	}

	const runFlushLoop = async (): Promise<void> => {
		try {
			while (state.pendingFlush && !state.closed && !closedAdapters.has(adapter)) {
				state.pendingFlush = false;
				const serialized = JSON.stringify(state.entries);
				const controller = new AbortController();
				state.abortControllers.add(controller);

				try {
					const writePromise = Promise.resolve(
						adapter.setStateChangedAsync(dp, { val: serialized, ack: true }),
					);
					const outcome = await raceWriteWithTimeoutAndAbort(
						adapter,
						writePromise,
						writeTimeoutMs,
						controller.signal,
					);

					if (outcome.status === 'error') {
						writeLog(
							`[DecisionLog] Non-critical error writing decision_log_json: ${outcome.errorMessage ?? 'unknown'}`,
							'debug',
							adapter,
						);
					} else if (outcome.status === 'timeout') {
						writeLog(
							`[DecisionLog] Timed out writing decision_log_json after ${writeTimeoutMs} ms; continuing without blocking.`,
							'debug',
							adapter,
						);
						// Bei hängender DB keinen Endlos-Nachlauf direkt hinterher erzwingen
						break;
					} else if (outcome.status === 'aborted') {
						break;
					}
				} finally {
					state.abortControllers.delete(controller);
				}
			}
		} finally {
			state.activeFlushPromise = null;
		}
	};

	const loopPromise = runFlushLoop();
	state.activeFlushPromise = loopPromise;
	await loopPromise;
}

/**
 * Prüft zentral, ob die Adapter-Instanz im Simulationsmodus (Dry-Run) läuft.
 * Im Simulationsmodus werden alle Regeln mit echten Sensordaten berechnet,
 * Hardware- und Relais-Schreibbefehle jedoch zentral blockiert und protokolliert.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @returns true bei aktivem Simulationsmodus.
 */
export function isSimulationMode(adapter: LuxtronikAdapter): boolean {
	const cfg = adapter.config as unknown as Record<string, unknown>;
	return cfg.operation_mode === 'simulation';
}

/**
 * Lädt beim Adapter-Start (oder expliziten Neustart) vorhandene Protokolleinträge aus `decision_log_json`,
 * damit die Historie über Neustarts hinweg erhalten bleibt. Bricht sauber ab, falls während des Ladens
 * bereits ein Shutdown (`clearDecisionLog()`) ausgelöst wurde.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 */
export async function initDecisionLog(adapter: LuxtronikAdapter): Promise<void> {
	// Expliziter Lebenszyklus-Start hebt einen vorherigen Shutdown-Marker derselben Instanz auf
	closedAdapters.delete(adapter);
	const state = createDecisionState();
	decisionStates.set(adapter, state);

	const dp = getDpPath('decision_log_json');
	if (!dp) {
		return;
	}

	try {
		const existing = await adapter.getStateAsync(dp);
		if (state.closed || closedAdapters.has(adapter)) {
			return;
		}

		if (existing && typeof existing.val === 'string' && existing.val.trim() !== '') {
			const parsed: unknown = JSON.parse(existing.val);
			if (Array.isArray(parsed)) {
				const validEntries: DecisionLogEntry[] = [];
				for (const item of parsed) {
					if (!item || typeof item !== 'object' || Array.isArray(item)) {
						continue;
					}
					const raw = item as Record<string, unknown>;
					if (typeof raw.ts !== 'number' || !Number.isFinite(raw.ts) || typeof raw.summary !== 'string') {
						continue;
					}
					const normalized = normalizeDecisionEntry(
						{
							rule: VALID_RULES.has(raw.rule as DecisionRule) ? (raw.rule as DecisionRule) : 'System',
							outcome: VALID_OUTCOMES.has(raw.outcome as DecisionOutcome)
								? (raw.outcome as DecisionOutcome)
								: 'applied',
							eventKind:
								raw.eventKind === 'physical_change' ||
								raw.eventKind === 'adapter_request' ||
								raw.eventKind === 'simulation' ||
								raw.eventKind === 'diagnostic'
									? raw.eventKind
									: undefined,
							summary: raw.summary,
							source: typeof raw.source === 'string' ? raw.source : undefined,
							target: typeof raw.target === 'string' ? raw.target : undefined,
							requestedValue: sanitizePrimitiveValue(raw.requestedValue),
							confirmedValue: sanitizePrimitiveValue(raw.confirmedValue),
							channel: VALID_CHANNELS.has(raw.channel as DecisionChannel)
								? (raw.channel as DecisionChannel)
								: undefined,
							metrics: cloneMetrics(raw.metrics as Record<string, DecisionPrimitiveValue> | undefined),
							reason: typeof raw.reason === 'string' ? raw.reason : undefined,
						},
						raw.ts,
					);
					validEntries.push(normalized);
				}

				validEntries.sort((a, b) => b.ts - a.ts);
				const { maxEntries, retentionMs } = getDecisionLogLimits(adapter);
				state.entries = pruneDecisionEntries(validEntries, maxEntries, retentionMs, Date.now());

				// Falls beim Start alte/überzählige Einträge weggefallen sind, State zeitlich begrenzt bereinigen
				if (state.entries.length !== validEntries.length && !state.closed && !closedAdapters.has(adapter)) {
					await flushDecisionLog(adapter, state, dp, DEFAULT_DECISION_WRITE_TIMEOUT_MS);
				}
			}
		}
	} catch {
		if (!state.closed) {
			state.entries = [];
		}
	}

	if (state.closed || closedAdapters.has(adapter)) {
		return;
	}

	if (isSimulationMode(adapter)) {
		const isDe = (adapter.config as unknown as Record<string, unknown>).language === 'de';
		await recordDecision(adapter, {
			rule: 'System',
			outcome: 'simulated',
			source: 'System',
			channel: 'simulation',
			confirmedValue: null,
			summary: isDe
				? 'Simulationsmodus (Dry-Run) aktiv: Regeln werden live berechnet, alle Hardware- & Relaisbefehle sind blockiert.'
				: 'Simulation mode (Dry-Run) active: Rules run on live telemetry while all hardware & relay writes are blocked.',
		});
	}
}

/**
 * Schreibt eine Entscheidung strukturiert in den Ringpuffer und aktualisiert `decision_log_json`
 * mit begrenzter Wartezeit. Ignoriert Aufrufe nach `clearDecisionLog()` ohne Re-Registrierung
 * und begrenzt die Deduplizierungs-Map strikt auf `MAX_DEDUPE_ENTRIES`.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param input - Die zu protokollierende Entscheidung.
 * @param options - Optionale Laufzeitparameter (z. B. `writeTimeoutMs`).
 */
export async function recordDecision(
	adapter: LuxtronikAdapter,
	input: DecisionInput,
	options?: RecordDecisionOptions,
): Promise<void> {
	const state = getActiveDecisionState(adapter);
	if (!state) {
		return;
	}

	const now = Date.now();
	const entry = normalizeDecisionEntry(input, now);

	if (entry.outcome === 'blocked' || entry.outcome === 'skipped' || entry.outcome === 'simulated') {
		const dedupeKey = `${entry.rule}|${entry.outcome}|${entry.target ?? ''}|${String(entry.requestedValue ?? '')}|${entry.reason ?? ''}|${entry.summary}`;
		const prevTs = state.lastDedupeMap.get(dedupeKey);
		if (prevTs !== undefined && now - prevTs < DEDUPE_WINDOW_MS) {
			return;
		}
		recordDedupeKeyWithHardCap(state.lastDedupeMap, dedupeKey, now);
	}

	state.entries.unshift(entry);
	const { maxEntries, retentionMs } = getDecisionLogLimits(adapter);
	state.entries = pruneDecisionEntries(state.entries, maxEntries, retentionMs, now);

	const dp = getDpPath('decision_log_json');
	if (!dp) {
		return;
	}

	const timeoutMs = options?.writeTimeoutMs ?? DEFAULT_DECISION_WRITE_TIMEOUT_MS;
	await flushDecisionLog(adapter, state, dp, timeoutMs);
}

/**
 * Liefert eine tief geklonte Kopie der aktuell im Speicher gehaltenen Entscheidungen dieser Instanz.
 * Verschachtelte Mutationen am Rückgabewert (inkl. `metrics`) verändern den internen Ringpuffer nicht.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @returns Aktuelle Liste der Entscheidungseinträge (neuester zuerst, tief geklont).
 */
export function getDecisionLog(adapter: LuxtronikAdapter): DecisionLogEntry[] {
	const state = decisionStates.get(adapter);
	if (!state || state.closed || closedAdapters.has(adapter)) {
		return [];
	}
	return state.entries.map(cloneDecisionEntry);
}

/**
 * Räumt den In-Memory-Zustand des Entscheidungsprotokolls beim Adapter-Shutdown auf,
 * bricht wartende Schreibvorgänge sofort ab und verhindert Re-Registrierung durch verspätete Aufrufe.
 *
 * @param adapter - Die beendete Adapter-Instanz.
 */
export function clearDecisionLog(adapter: LuxtronikAdapter): void {
	closedAdapters.add(adapter);
	const state = decisionStates.get(adapter);
	if (state) {
		state.closed = true;
		state.pendingFlush = false;
		for (const controller of state.abortControllers) {
			try {
				controller.abort();
			} catch {
				// Controller bereits abgebrochen
			}
		}
		state.abortControllers.clear();
		state.entries = [];
		state.lastDedupeMap.clear();
	}
	decisionStates.delete(adapter);
}
