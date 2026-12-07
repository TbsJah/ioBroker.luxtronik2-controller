import { writeLog } from './logger';
import { getDpPath } from './stateMapping';
import type { LuxtronikAdapter } from './types';

export type DecisionRule = 'PV' | 'CycleOpt' | 'HUP' | 'ZIP' | 'IdleDefaults' | 'Action' | 'Modbus' | 'TCP' | 'System';
export type DecisionOutcome = 'applied' | 'simulated' | 'blocked' | 'skipped' | 'error';
export type DecisionChannel = 'tcp' | 'modbus' | 'relay' | 'simulation' | 'none';

/** Ein einzelner nachvollziehbarer Eintrag im Entscheidungs- & Simulationsprotokoll. */
export interface DecisionLogEntry {
	/** Zeitstempel in Unix-Millisekunden */
	ts: number;
	/** Auslösende Regel oder Teilsystem */
	rule: DecisionRule;
	/** Ergebnis der Regelausführung */
	outcome: DecisionOutcome;
	/** Verständliche Klartext-Zusammenfassung für UI & Diagnose */
	summary: string;
	/** Betroffener Parameter, Aktor oder Register-Bezeichner */
	target?: string;
	/** Angeforderter Zielwert */
	requestedValue?: string | number | boolean | null;
	/** Von der Hardware bestätigter Wert (null bei Simulation/Blockade/Fehler) */
	confirmedValue?: string | number | boolean | null;
	/** Verwendeter Übertragungskanal */
	channel?: DecisionChannel;
	/** Ausschlaggebende Messwerte zum Entscheidungszeitpunkt */
	metrics?: Record<string, string | number | boolean | null>;
	/** Optionaler technischer Detail- oder Blockiergrund */
	reason?: string;
}

/** Eingabeobjekt zum Protokollieren einer neuen Entscheidung. */
export interface DecisionInput {
	/** Auslösende Regel oder Teilsystem */
	rule: DecisionRule;
	/** Ergebnis der Regelausführung */
	outcome: DecisionOutcome;
	/** Verständliche Klartext-Zusammenfassung für UI & Diagnose */
	summary: string;
	/** Betroffener Parameter, Aktor oder Register-Bezeichner */
	target?: string;
	/** Angeforderter Zielwert */
	requestedValue?: string | number | boolean | null;
	/** Von der Hardware bestätigter Wert (null bei Simulation/Blockade/Fehler) */
	confirmedValue?: string | number | boolean | null;
	/** Verwendeter Übertragungskanal */
	channel?: DecisionChannel;
	/** Ausschlaggebende Messwerte zum Entscheidungszeitpunkt */
	metrics?: Record<string, string | number | boolean | null>;
	/** Optionaler technischer Detail- oder Blockiergrund */
	reason?: string;
}

interface DecisionInstanceState {
	entries: DecisionLogEntry[];
	lastDedupeMap: Map<string, number>;
	writeChain: Promise<void>;
}

/** Unterdrückt identische wiederholte Blockier-/Skip-/Simulationsmeldungen innerhalb von 60 s */
const DEDUPE_WINDOW_MS = 60_000;

/** Instanz-isolierter Zustand für das Entscheidungsprotokoll (Compact-Modus-sicher) */
const decisionStates = new WeakMap<LuxtronikAdapter, DecisionInstanceState>();

const DEFAULT_MAX_DECISION_ENTRIES = 100;
const DEFAULT_DECISION_RETENTION_HOURS = 48;
const MIN_DECISION_ENTRIES = 10;
const MAX_ALLOWED_DECISION_ENTRIES = 500;

function getDecisionLogLimits(adapter: LuxtronikAdapter): { maxEntries: number; retentionMs: number } {
	const cfg = adapter.config as unknown as Record<string, unknown>;
	const rawMax = Number(cfg.decision_log_max_entries);
	const maxEntries = Number.isFinite(rawMax)
		? Math.min(MAX_ALLOWED_DECISION_ENTRIES, Math.max(MIN_DECISION_ENTRIES, Math.round(rawMax)))
		: DEFAULT_MAX_DECISION_ENTRIES;

	const rawHours = Number(cfg.decision_log_retention_hours);
	const retentionHours = Number.isFinite(rawHours)
		? Math.min(720, Math.max(0, Math.round(rawHours)))
		: DEFAULT_DECISION_RETENTION_HOURS;

	return { maxEntries, retentionMs: retentionHours * 3600 * 1000 };
}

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

function getDecisionState(adapter: LuxtronikAdapter): DecisionInstanceState {
	let state = decisionStates.get(adapter);
	if (!state) {
		state = {
			entries: [],
			lastDedupeMap: new Map<string, number>(),
			writeChain: Promise.resolve(),
		};
		decisionStates.set(adapter, state);
	}
	return state;
}

/**
 * Prüft zentral, ob die Adapter-Instanz im Simulationsmodus (Dry-Run) läuft.
 * Im Simulationsmodus werden alle Regeln mit echten Sensordaten berechnet,
 * Hardware- und Relais-Schreibbefehle jedoch zentral blockiert und protokolliert.
 *
 * @param adapter Die aktuelle Adapter-Instanz.
 * @returns true bei aktivem Simulationsmodus.
 */
export function isSimulationMode(adapter: LuxtronikAdapter): boolean {
	const cfg = adapter.config as Record<string, unknown>;
	return cfg.operation_mode === 'simulation';
}

/**
 * Lädt beim Adapter-Start vorhandene Protokolleinträge aus `decision_log_json`,
 * damit die Historie über Neustarts hinweg erhalten bleibt.
 *
 * @param adapter Die aktuelle Adapter-Instanz.
 */
export async function initDecisionLog(adapter: LuxtronikAdapter): Promise<void> {
	const state = getDecisionState(adapter);
	const dp = getDpPath('decision_log_json');
	if (!dp) {
		return;
	}

	try {
		const existing = await adapter.getStateAsync(dp);
		if (existing && typeof existing.val === 'string' && existing.val.trim() !== '') {
			const parsed: unknown = JSON.parse(existing.val);
			if (Array.isArray(parsed)) {
				const validEntries = parsed.filter(
					(item): item is DecisionLogEntry =>
						Boolean(item) &&
						typeof item === 'object' &&
						typeof (item as DecisionLogEntry).ts === 'number' &&
						typeof (item as DecisionLogEntry).summary === 'string',
				);
				const { maxEntries, retentionMs } = getDecisionLogLimits(adapter);
				state.entries = pruneDecisionEntries(validEntries, maxEntries, retentionMs, Date.now());

				// Falls beim Start alte/überzählige Einträge weggefallen sind, State direkt bereinigen
				if (state.entries.length !== validEntries.length) {
					await adapter.setStateChangedAsync(dp, { val: JSON.stringify(state.entries), ack: true });
				}
			}
		}
	} catch {
		state.entries = [];
	}

	if (isSimulationMode(adapter)) {
		const isDe = (adapter.config as Record<string, unknown>).language === 'de';
		await recordDecision(adapter, {
			rule: 'System',
			outcome: 'simulated',
			channel: 'simulation',
			summary: isDe
				? 'Simulationsmodus (Dry-Run) aktiv: Regeln werden live berechnet, alle Hardware- & Relaisbefehle sind blockiert.'
				: 'Simulation mode (Dry-Run) active: Rules run on live telemetry while all hardware & relay writes are blocked.',
		});
	}
}

/**
 * Schreibt eine Entscheidung strukturiert in den Ringpuffer und aktualisiert `decision_log_json`.
 * Identische wiederholte `blocked`/`skipped`/`simulated`-Meldungen werden innerhalb von 60 s entprellt.
 *
 * @param adapter Die aktuelle Adapter-Instanz.
 * @param input Die zu protokollierende Entscheidung.
 */
export async function recordDecision(adapter: LuxtronikAdapter, input: DecisionInput): Promise<void> {
	const state = getDecisionState(adapter);
	const now = Date.now();

	if (input.outcome === 'blocked' || input.outcome === 'skipped' || input.outcome === 'simulated') {
		const dedupeKey = `${input.rule}|${input.outcome}|${input.target ?? ''}|${String(input.requestedValue ?? '')}|${input.summary}`;
		const prevTs = state.lastDedupeMap.get(dedupeKey);
		if (prevTs !== undefined && now - prevTs < DEDUPE_WINDOW_MS) {
			return;
		}
		state.lastDedupeMap.set(dedupeKey, now);
		if (state.lastDedupeMap.size > 200) {
			for (const [k, ts] of state.lastDedupeMap) {
				if (now - ts >= DEDUPE_WINDOW_MS) {
					state.lastDedupeMap.delete(k);
				}
			}
		}
	}

	const entry: DecisionLogEntry = {
		ts: now,
		rule: input.rule,
		outcome: input.outcome,
		summary: input.summary,
		...(input.target !== undefined ? { target: input.target } : {}),
		...(input.requestedValue !== undefined ? { requestedValue: input.requestedValue } : {}),
		...(input.confirmedValue !== undefined ? { confirmedValue: input.confirmedValue } : {}),
		...(input.channel !== undefined ? { channel: input.channel } : {}),
		...(input.metrics !== undefined ? { metrics: input.metrics } : {}),
		...(input.reason !== undefined ? { reason: input.reason } : {}),
	};

	state.entries.unshift(entry);
	const { maxEntries, retentionMs } = getDecisionLogLimits(adapter);
	state.entries = pruneDecisionEntries(state.entries, maxEntries, retentionMs, now);
	const dp = getDpPath('decision_log_json');
	if (!dp) {
		return;
	}

	const serialized = JSON.stringify(state.entries);
	const writeOp = state.writeChain.then(async () => {
		try {
			await adapter.setStateChangedAsync(dp, { val: serialized, ack: true });
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : String(err);
			writeLog(`[DecisionLog] Non-critical error writing decision_log_json: ${msg}`, 'debug', adapter);
		}
	});
	state.writeChain = writeOp.catch(() => undefined);
	await writeOp;
}

/**
 * Liefert eine Kopie der aktuell im Speicher gehaltenen Entscheidungen dieser Instanz.
 *
 * @param adapter Die aktuelle Adapter-Instanz.
 * @returns Aktuelle Liste der Entscheidungseinträge (neuester zuerst).
 */
export function getDecisionLog(adapter: LuxtronikAdapter): DecisionLogEntry[] {
	const state = decisionStates.get(adapter);
	return state ? [...state.entries] : [];
}

/**
 * Räumt den In-Memory-Zustand des Entscheidungsprotokolls beim Adapter-Shutdown auf.
 *
 * @param adapter Die beendete Adapter-Instanz.
 */
export function clearDecisionLog(adapter: LuxtronikAdapter): void {
	decisionStates.delete(adapter);
}
