import type { AdapterInstance } from '@iobroker/adapter-core';
import { AsyncLocalStorage } from 'node:async_hooks';

// =========================================================
// TYPEN & INSTANZ-ISOLIERTER ZUSTAND (COMPACT-MODUS-SICHER)
// =========================================================

/**
 * Leitet die verfügbaren Log-Level automatisch aus der ioBroker Adapter-API ab.
 * (Enthält `info`, `warn`, `error`, `debug`, `silly`).
 */
export type LogLevel = keyof AdapterInstance['log'];

/** Zulässige primitive Kontextwerte für maschinenlesbare Log-Metadaten. */
export type LogContextValue = string | number | boolean | null;

/** Optionale strukturierte Metadaten für maschinenlesbare Fehlercodes, Kontext und Drosselung. */
export interface LogMeta {
	/** Maschinenlesbarer Fehler- oder Ereigniscode (z. B. `NET_TIMEOUT`, `SENSOR_BAD_QUALITY`, `MODBUS_DISCONNECT`) */
	code?: string;
	/** Betroffenes Modul oder Teilsystem (z. B. `PV`, `Modbus`, `COP`, `ZIP`) */
	component?: string;
	/** Strukturierte Schlüssel-Wert-Kontextdaten für Diagnose und Tests */
	context?: Record<string, LogContextValue>;
	/** Wenn true, umgeht die Meldung jede Drosselung und wird sofort protokolliert (z. B. kritische Zustandswechsel) */
	critical?: boolean;
	/** Optionaler Gruppierungsschlüssel zum zeitlichen Zusammenfassen wiederholter Sensor-/Netzwerkfehler */
	throttleKey?: string;
	/** Drosselungsfenster in Millisekunden (Standard bei gesetztem `throttleKey`: 60 000 ms) */
	throttleMs?: number;
}

/** Strukturierter Log-Eintrag im instanzbezogenen Diagnose-Ringpuffer. */
export interface StructuredLogEntry {
	/** Zeitstempel in Unix-Millisekunden */
	ts: number;
	/** Ursprünglich angefordertes Log-Level */
	level: LogLevel;
	/** Tatsächlich an ioBroker ausgegebenes Log-Level (bei aktivem Custom-Debug wird `debug` → `info` umgeleitet) */
	emittedLevel: LogLevel;
	/** Klartext-Meldung */
	message: string;
	/** Optionaler maschinenlesbarer Fehler- oder Ereigniscode */
	code?: string;
	/** Optionales Teilsystem */
	component?: string;
	/** Optionaler strukturierter Kontext */
	context?: Record<string, LogContextValue>;
	/** Anzahl direkt zuvor unterdrückter Wiederholungen im Drosselungsfenster */
	suppressedCount: number;
}

/** Gebundenes, Compact-Mode-sicheres Logger-Interface für eine konkrete Adapter-Instanz. */
export interface BoundInstanceLogger {
	/** Schreibt eine Log-Nachricht fest gebunden an diese Adapter-Instanz */
	writeLog: (text: string, level?: LogLevel, meta?: LogMeta) => void;
	/** Schreibt eine strukturierte Log-Nachricht mit maschinenlesbarem Code und Kontext */
	writeStructured: (code: string, text: string, level?: LogLevel, meta?: Omit<LogMeta, 'code'>) => void;
	/** Aktiviert oder deaktiviert den benutzerdefinierten Debug-Modus für diese Instanz */
	setCustomDebug: (active: boolean) => void;
	/** Liefert tief geklonte Kopien der letzten strukturierten Log-Einträge dieser Instanz */
	getRecentEntries: () => StructuredLogEntry[];
}

/**
 * Dokumentierte Logging- und Volumen-Policy des Adapters.
 * - Bei aktiviertem benutzerdefiniertem Debug-Modus (`isDebugLogActive` / `setCustomDebug(true)`)
 *   werden `debug`-Meldungen bewusst auf `info` umgeleitet, damit Nutzer Diagnoseausgaben sehen,
 *   ohne das globale ioBroker-Instanz-Loglevel umstellen zu müssen.
 * - Wiederholte Sensor-/Netzwerkfehler mit `throttleKey` werden pro Fenster zusammengefasst
 *   (hart begrenzt auf `maxThrottleKeys`), während `critical: true` immer sofort protokolliert wird.
 */
export const LOGGER_POLICY = {
	redirectCustomDebugToInfo: true,
	defaultThrottleWindowMs: 60_000,
	maxThrottleKeysPerInstance: 200,
	maxStructuredRingEntries: 100,
} as const;

/** Interner Drosselungszustand für einen wiederkehrenden Fehler-Schlüssel. */
interface ThrottleBucket {
	/** Zeitstempel der letzten tatsächlich ausgegebenen Meldung in ms */
	lastEmittedAt: number;
	/** Anzahl seitdem unterdrückter Wiederholungen */
	suppressedCount: number;
}

/** Interner instanzisolierter Zustand des Loggers. */
interface LoggerInstanceState {
	/** Ob benutzerdefinierter Debug-Modus (Debug → Info) für diese Instanz aktiv ist */
	customDebugActive: boolean;
	/** Begrenzte Drosselungs-Map für wiederholte Sensor-/Netzwerkfehler */
	throttleBuckets: Map<string, ThrottleBucket>;
	/** Begrenzter Ringpuffer der letzten strukturierten Log-Einträge */
	recentEntries: StructuredLogEntry[];
}

/** Instanzbezogener Logger-Zustand (verhindert Überschreiben zwischen Instanzen im Compact-Modus) */
const instanceStates = new WeakMap<AdapterInstance, LoggerInstanceState>();
/** Bereits sauber abgemeldete Instanzen (verhindert verspätete Logs oder Re-Registrierung nach Shutdown) */
const unregisteredAdapters = new WeakSet<AdapterInstance>();
/** Aktive Adapter-Instanzen zur sauberen Fallback-Verwaltung bei `onUnload` */
const activeAdapters = new Set<AdapterInstance>();
/** Asynchroner Ausführungskontext für Aufrufe ohne expliziten Adapter-Parameter */
const loggerContext = new AsyncLocalStorage<AdapterInstance>();
/** Legacy-Fallback-Instanz für Aufrufe außerhalb eines expliziten Kontexts */
let fallbackAdapter: AdapterInstance | null = null;

/**
 * Erstellt einen neuen instanzisolierten Logger-Zustand.
 *
 * @param customDebugActive - Initialer Debug-Modus.
 * @returns Initialisierter `LoggerInstanceState`.
 */
function createInstanceState(customDebugActive: boolean): LoggerInstanceState {
	return {
		customDebugActive,
		throttleBuckets: new Map<string, ThrottleBucket>(),
		recentEntries: [],
	};
}

/**
 * Bereinigt und klont ein optionales Kontext-Objekt tief, damit externe Mutationen den Ringpuffer nicht verändern.
 *
 * @param context - Optionales Kontext-Objekt.
 * @returns Bereinigte Kopie oder undefined.
 */
function cloneContext(
	context: Record<string, LogContextValue> | undefined,
): Record<string, LogContextValue> | undefined {
	if (!context || typeof context !== 'object' || Array.isArray(context)) {
		return undefined;
	}
	const copy: Record<string, LogContextValue> = {};
	let hasKeys = false;
	for (const [k, v] of Object.entries(context)) {
		if (v === null || typeof v === 'string' || typeof v === 'boolean') {
			copy[k] = v;
			hasKeys = true;
		} else if (typeof v === 'number') {
			copy[k] = Number.isFinite(v) ? v : null;
			hasKeys = true;
		}
	}
	return hasKeys ? copy : undefined;
}

/**
 * Ermittelt die Ziel-Adapter-Instanz (explizit > `AsyncLocalStorage` > Legacy-Fallback).
 * Bereits abgemeldete Instanzen (`unregisterLogger`) werden bewusst ausgeschlossen.
 *
 * @param explicitAdapter - Optional explizit übergebene Adapter-Instanz.
 * @returns Aufgelöste aktive Adapter-Instanz oder null.
 */
function resolveAdapter(explicitAdapter?: AdapterInstance): AdapterInstance | null {
	if (explicitAdapter) {
		return unregisteredAdapters.has(explicitAdapter) ? null : explicitAdapter;
	}
	const contextAdapter = loggerContext.getStore();
	if (contextAdapter) {
		return unregisteredAdapters.has(contextAdapter) ? null : contextAdapter;
	}
	if (fallbackAdapter && !unregisteredAdapters.has(fallbackAdapter)) {
		return fallbackAdapter;
	}
	return null;
}

/**
 * Prüft und aktualisiert die instanzbezogene Drosselung für wiederholte Meldungen mit harter Schlüssel-Obergrenze.
 *
 * @param state - Instanzzustand des Loggers.
 * @param key - Gruppierungsschlüssel (`throttleKey`).
 * @param windowMs - Drosselungsfenster in Millisekunden.
 * @param nowMs - Aktueller Zeitstempel in Unix-Millisekunden.
 * @returns Entscheidung, ob ausgegeben wird, plus Anzahl zuvor unterdrückter Wiederholungen.
 */
function evaluateThrottle(
	state: LoggerInstanceState,
	key: string,
	windowMs: number,
	nowMs: number,
): { emit: boolean; suppressedCount: number } {
	const existing = state.throttleBuckets.get(key);
	if (existing && nowMs - existing.lastEmittedAt < windowMs) {
		existing.suppressedCount += 1;
		return { emit: false, suppressedCount: 0 };
	}

	const suppressedCount = existing ? existing.suppressedCount : 0;
	if (state.throttleBuckets.has(key)) {
		state.throttleBuckets.delete(key);
	}
	state.throttleBuckets.set(key, { lastEmittedAt: nowMs, suppressedCount: 0 });

	if (state.throttleBuckets.size > LOGGER_POLICY.maxThrottleKeysPerInstance) {
		for (const [k, bucket] of state.throttleBuckets) {
			if (nowMs - bucket.lastEmittedAt >= windowMs) {
				state.throttleBuckets.delete(k);
			}
		}
		while (state.throttleBuckets.size > LOGGER_POLICY.maxThrottleKeysPerInstance) {
			const oldest = state.throttleBuckets.keys().next().value;
			if (oldest === undefined) {
				break;
			}
			state.throttleBuckets.delete(oldest);
		}
	}

	return { emit: true, suppressedCount };
}

/**
 * Formatiert eine Log-Nachricht mit optionalem maschinenlesbaren Code, Teilsystem und Drosselungszähler.
 *
 * @param text - Basismeldung.
 * @param meta - Optionale strukturierte Metadaten.
 * @param suppressedCount - Anzahl zuvor unterdrückter Wiederholungen.
 * @returns Formatierter Log-String für ioBroker.
 */
function formatLogMessage(text: string, meta: LogMeta | undefined, suppressedCount: number): string {
	const prefixes: string[] = [];
	if (meta?.component && meta.component.trim() !== '') {
		prefixes.push(`[${meta.component.trim()}]`);
	}
	if (meta?.code && meta.code.trim() !== '') {
		prefixes.push(`[${meta.code.trim()}]`);
	}

	let formatted = prefixes.length > 0 ? `${prefixes.join(' ')} ${text}` : text;
	if (suppressedCount > 0) {
		formatted += ` (+${suppressedCount} suppressed)`;
	}
	return formatted;
}

// =========================================================
// INITIALISIERUNG & KONTEXT
// =========================================================

/**
 * Registriert eine ioBroker Adapter-Instanz im Logger (auch nach vorheriger Abmeldung/Neustart).
 * Mehrere parallele Instanzen (z. B. im Compact-Modus) bleiben sauber voneinander getrennt.
 *
 * @param adapterInstance - Die Instanz des ioBroker-Adapters.
 */
export function initLogger(adapterInstance: AdapterInstance): void {
	if (!adapterInstance) {
		return;
	}
	unregisteredAdapters.delete(adapterInstance);
	const initialDebug = Boolean((adapterInstance as { isDebugLogActive?: boolean }).isDebugLogActive);
	if (!instanceStates.has(adapterInstance)) {
		instanceStates.set(adapterInstance, createInstanceState(initialDebug));
	}
	activeAdapters.add(adapterInstance);
	fallbackAdapter = adapterInstance;
}

/**
 * Entfernt eine Adapter-Instanz beim Shutdown (oder nach Startup-Fehler) zuverlässig aus der Registry.
 * Verspätete Log-Aufrufe für diese Instanz werden danach still verworfen, ohne sie neu zu registrieren.
 *
 * @param adapterInstance - Die beendete Adapter-Instanz.
 */
export function unregisterLogger(adapterInstance: AdapterInstance): void {
	if (!adapterInstance) {
		return;
	}
	unregisteredAdapters.add(adapterInstance);
	activeAdapters.delete(adapterInstance);
	const state = instanceStates.get(adapterInstance);
	if (state) {
		state.throttleBuckets.clear();
		state.recentEntries = [];
	}
	instanceStates.delete(adapterInstance);

	if (fallbackAdapter === adapterInstance) {
		let nextFallback: AdapterInstance | null = null;
		for (const inst of activeAdapters) {
			if (!unregisteredAdapters.has(inst)) {
				nextFallback = inst;
			}
		}
		fallbackAdapter = nextFallback;
	}
}

/**
 * Führt eine Funktion im Logging-Kontext einer bestimmten Adapter-Instanz aus.
 * Alle verschachtelten `writeLog()`-Aufrufe ohne expliziten Adapter landen automatisch bei dieser Instanz.
 *
 * @param adapterInstance - Die zugehörige Adapter-Instanz.
 * @param fn - Die auszuführende Funktion.
 * @returns Rückgabewert von `fn`.
 */
export function runWithLoggerContext<T>(adapterInstance: AdapterInstance, fn: () => T): T {
	return loggerContext.run(adapterInstance, fn);
}

/**
 * Aktiviert oder deaktiviert den benutzerdefinierten Debug-Modus für die angegebene bzw. aktuelle Instanz.
 * Ignoriert bereits abgemeldete Instanzen.
 *
 * @param active - True, wenn Debug-Meldungen im ioBroker Log als `info` angezeigt werden sollen.
 * @param adapterInstance - Optional explizite Adapter-Instanz (Standard: Kontext oder Fallback).
 */
export function setCustomDebug(active: boolean, adapterInstance?: AdapterInstance): void {
	const target = resolveAdapter(adapterInstance);
	if (!target) {
		return;
	}
	const existing = instanceStates.get(target);
	if (existing) {
		existing.customDebugActive = active;
	} else {
		instanceStates.set(target, createInstanceState(active));
	}
}

/**
 * Liefert tief geklonte Kopien der zuletzt protokollierten strukturierten Log-Einträge einer Instanz.
 *
 * @param adapterInstance - Die zugehörige Adapter-Instanz.
 * @returns Liste der letzten strukturierten Log-Einträge (neuester zuerst).
 */
export function getRecentStructuredLogs(adapterInstance: AdapterInstance): StructuredLogEntry[] {
	if (!adapterInstance || unregisteredAdapters.has(adapterInstance)) {
		return [];
	}
	const state = instanceStates.get(adapterInstance);
	if (!state) {
		return [];
	}
	return state.recentEntries.map(entry => ({
		...entry,
		...(entry.context ? { context: { ...entry.context } } : {}),
	}));
}

/**
 * Erzeugt ein fest an eine Adapter-Instanz gebundenes Logger-Interface.
 * Bevorzugt in Managern verwenden, damit kein globaler Legacy-Fallback benötigt wird.
 *
 * @param adapterInstance - Die Instanz des ioBroker-Adapters.
 * @returns Gebundene Methoden (`writeLog`, `writeStructured`, `setCustomDebug`, `getRecentEntries`).
 */
export function createInstanceLogger(adapterInstance: AdapterInstance): BoundInstanceLogger {
	initLogger(adapterInstance);
	return {
		writeLog: (text: string, level: LogLevel = 'info', meta?: LogMeta) =>
			writeLog(text, level, adapterInstance, meta),
		writeStructured: (code: string, text: string, level: LogLevel = 'info', meta?: Omit<LogMeta, 'code'>) =>
			writeLog(text, level, adapterInstance, { ...meta, code }),
		setCustomDebug: (active: boolean) => setCustomDebug(active, adapterInstance),
		getRecentEntries: () => getRecentStructuredLogs(adapterInstance),
	};
}

// =========================================================
// LOG-FUNKTION
// =========================================================

/**
 * Schreibt eine formatierte Log-Nachricht in das ioBroker Log der zugehörigen Adapter-Instanz.
 * - Bei aktivem benutzerdefiniertem Debug-Modus wird `debug` bewusst auf `info` umgeleitet.
 * - Bei gesetztem `meta.throttleKey` (und `meta.critical !== true`) werden wiederholte Meldungen
 *   pro Zeitfenster zusammengefasst und unterdrückte Wiederholungen beim nächsten Emit ausgewiesen.
 * - Verspätete Aufrufe nach `unregisterLogger()` oder fehlender `target.log` werden sicher verworfen.
 *
 * @param text - Der zu protokollierende Nachrichtentext.
 * @param level - Das ioBroker Log-Level (Standard: `'info'`).
 * @param adapterInstance - Optional explizite Adapter-Instanz (Compact-Modus-sicher).
 * @param meta - Optionale strukturierte Metadaten (`code`, `component`, `context`, `critical`, `throttleKey`).
 */
export function writeLog(
	text: string,
	level: LogLevel = 'info',
	adapterInstance?: AdapterInstance,
	meta?: LogMeta,
): void {
	const target = resolveAdapter(adapterInstance);
	if (!target || !target.log) {
		return;
	}

	const state = instanceStates.get(target);
	const isDebugActive = state
		? state.customDebugActive
		: Boolean((target as { isDebugLogActive?: boolean }).isDebugLogActive);

	// Wenn es eine Debug-Meldung ist, der Modus dieser Instanz aber aus ist, lautlos abbrechen
	if (level === 'debug' && !isDebugActive) {
		return;
	}

	const nowMs = Date.now();
	let suppressedCount = 0;

	if (meta?.throttleKey && meta.critical !== true && state) {
		const windowMs =
			typeof meta.throttleMs === 'number' && Number.isFinite(meta.throttleMs) && meta.throttleMs > 0
				? Math.round(meta.throttleMs)
				: LOGGER_POLICY.defaultThrottleWindowMs;
		const throttleResult = evaluateThrottle(state, meta.throttleKey, windowMs, nowMs);
		if (!throttleResult.emit) {
			return;
		}
		suppressedCount = throttleResult.suppressedCount;
	}

	// Debug-Meldungen werden bei aktivierter Option als "info" ausgegeben,
	// damit sie im Standard-Log des Nutzers direkt sichtbar sind (siehe LOGGER_POLICY).
	const targetLevel: LogLevel = level === 'debug' ? 'info' : level;
	const formattedMessage = formatLogMessage(text, meta, suppressedCount);

	if (state && (meta?.code || meta?.component || meta?.context)) {
		const entry: StructuredLogEntry = {
			ts: nowMs,
			level,
			emittedLevel: targetLevel,
			message: text,
			...(meta.code ? { code: meta.code } : {}),
			...(meta.component ? { component: meta.component } : {}),
			...(meta.context ? { context: cloneContext(meta.context) } : {}),
			suppressedCount,
		};
		state.recentEntries.unshift(entry);
		if (state.recentEntries.length > LOGGER_POLICY.maxStructuredRingEntries) {
			state.recentEntries.length = LOGGER_POLICY.maxStructuredRingEntries;
		}
	}

	const logFn = target.log[targetLevel] as ((msg: string) => void) | undefined;
	if (typeof logFn === 'function') {
		logFn.call(target.log, formattedMessage);
	}
}
