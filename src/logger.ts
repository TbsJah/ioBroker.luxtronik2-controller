import type { AdapterInstance } from '@iobroker/adapter-core';
import { AsyncLocalStorage } from 'node:async_hooks';

// =========================================================
// TYPEN & INSTANZ-ISOLIERTER ZUSTAND (COMPACT-MODUS-SICHER)
// =========================================================

/**
 * Leitet die verfügbaren Log-Level automatisch aus der ioBroker Adapter-API ab.
 * (Enthält info, warn, error, debug, silly)
 */
export type LogLevel = keyof AdapterInstance['log'];

interface LoggerInstanceState {
	customDebugActive: boolean;
}

/** Instanzbezogener Debug-Status (verhindert Überschreiben zwischen Instanzen im Compact-Modus) */
const instanceStates = new WeakMap<AdapterInstance, LoggerInstanceState>();
/** Aktive Adapter-Instanzen zur sauberen Fallback-Verwaltung bei onUnload */
const activeAdapters = new Set<AdapterInstance>();
/** Asynchroner Ausführungskontext für Aufrufe ohne expliziten Adapter-Parameter */
const loggerContext = new AsyncLocalStorage<AdapterInstance>();
/** Fallback-Instanz für Legacy-Aufrufe außerhalb eines Kontexts */
let fallbackAdapter: AdapterInstance | null = null;

/**
 * Ermittelt die Ziel-Adapter-Instanz (explizit > AsyncLocalStorage > Fallback).
 *
 * @param explicitAdapter Optional explizit übergebene Adapter-Instanz
 * @returns Aufgelöste Adapter-Instanz oder null
 */
function resolveAdapter(explicitAdapter?: AdapterInstance): AdapterInstance | null {
	return explicitAdapter ?? loggerContext.getStore() ?? fallbackAdapter;
}

// =========================================================
// INITIALISIERUNG & KONTEXT
// =========================================================

/**
 * Registriert eine ioBroker Adapter-Instanz im Logger.
 * Mehrere parallele Instanzen (z. B. im Compact-Modus) bleiben sauber voneinander getrennt.
 *
 * @param adapterInstance Die Instanz des ioBroker-Adapters
 */
export function initLogger(adapterInstance: AdapterInstance): void {
	const initialDebug = Boolean((adapterInstance as { isDebugLogActive?: boolean }).isDebugLogActive);
	if (!instanceStates.has(adapterInstance)) {
		instanceStates.set(adapterInstance, { customDebugActive: initialDebug });
	}
	activeAdapters.add(adapterInstance);
	fallbackAdapter = adapterInstance;
}

/**
 * Entfernt eine Adapter-Instanz beim Shutdown aus dem Logger-Registry-Pool.
 *
 * @param adapterInstance Die beendete Adapter-Instanz
 */
export function unregisterLogger(adapterInstance: AdapterInstance): void {
	activeAdapters.delete(adapterInstance);
	instanceStates.delete(adapterInstance);

	if (fallbackAdapter === adapterInstance) {
		let nextFallback: AdapterInstance | null = null;
		for (const inst of activeAdapters) {
			nextFallback = inst;
		}
		fallbackAdapter = nextFallback;
	}
}

/**
 * Führt eine Funktion im Logging-Kontext einer bestimmten Adapter-Instanz aus.
 * Alle verschachtelten `writeLog()`-Aufrufe ohne expliziten Adapter landen automatisch bei dieser Instanz.
 *
 * @param adapterInstance Die zugehörige Adapter-Instanz
 * @param fn Die auszuführende Funktion
 * @returns Rückgabewert von `fn`
 */
export function runWithLoggerContext<T>(adapterInstance: AdapterInstance, fn: () => T): T {
	return loggerContext.run(adapterInstance, fn);
}

/**
 * Aktiviert oder deaktiviert den benutzerdefinierten Debug-Modus für die angegebene bzw. aktuelle Instanz.
 *
 * @param active True, wenn Debug-Meldungen im ioBroker Log angezeigt werden sollen
 * @param adapterInstance Optional explizite Adapter-Instanz (Standard: Kontext oder Fallback)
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
		instanceStates.set(target, { customDebugActive: active });
	}
}

/**
 * Erzeugt ein fest an eine Adapter-Instanz gebundenes Logger-Interface.
 *
 * @param adapterInstance Die Instanz des ioBroker-Adapters
 * @returns Gebundene `writeLog`- und `setCustomDebug`-Methoden
 */
export function createInstanceLogger(adapterInstance: AdapterInstance): {
	writeLog: (text: string, level?: LogLevel) => void;
	setCustomDebug: (active: boolean) => void;
} {
	initLogger(adapterInstance);
	return {
		writeLog: (text: string, level: LogLevel = 'info') => writeLog(text, level, adapterInstance),
		setCustomDebug: (active: boolean) => setCustomDebug(active, adapterInstance),
	};
}

// =========================================================
// LOG-FUNKTION
// =========================================================

/**
 * Schreibt eine formatierte Log-Nachricht in das ioBroker Log der zugehörigen Adapter-Instanz.
 *
 * @param text Der zu protokollierende Nachrichtentext
 * @param level Das ioBroker Log-Level (Standard: 'info')
 * @param adapterInstance Optional explizite Adapter-Instanz (Compact-Modus-sicher)
 */
export function writeLog(text: string, level: LogLevel = 'info', adapterInstance?: AdapterInstance): void {
	const target = resolveAdapter(adapterInstance);
	if (!target) {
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

	// Debug-Meldungen werden bei aktivierter Option als "info"
	// ausgegeben, damit sie im Standard-Log des Nutzers direkt sichtbar sind.
	const targetLevel: LogLevel = level === 'debug' ? 'info' : level;

	(target.log[targetLevel] as ((msg: string) => void) | undefined)?.(text);
}
