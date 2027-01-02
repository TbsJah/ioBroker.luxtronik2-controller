import * as net from 'node:net';
import { isSimulationMode, recordDecision } from './decisionLogger';
import { writeLog } from './logger';
import { getValidatedCustomStates } from './objectManager';
import { getDpPath, isKnownStateKey, resolveWriteChannelContract, STATE_MAPPING } from './stateMapping';
import type { LuxtronikAdapter } from './types';
import { delayWithStatus } from './utils';

// =========================================================
// KONSTANTEN & TYPEN
// =========================================================

const CONSTANTS = {
	CMD_WRITE: 3002,
	CMD_READ_PARAM: 3003,
	CMD_READ_VALUE: 3004,
	CMD_READ_VISIBILITY: 3005,
	PORT_TCP: 8889,
	TIMEOUT_READ: 8000,
	TIMEOUT_WRITE: 5000,
	DELAY_RECONNECT: 1000,
	INT32_MIN: -2147483648,
	INT32_MAX: 2147483647,
	/** Blockt Platzhalter-IDs >= 9000 (z. B. 9991..9999) vor nativen TCP-Schreibzugriffen */
	MAX_PARAM_ID: 8999,
	/** Standard-Höchstalter für Read-Before-Write aus dem Rohparameter-Cache (5 Minuten) */
	DEFAULT_RAW_CACHE_MAX_AGE_MS: 5 * 60 * 1000,
};

/** Reservierte TCP-Protokollkommandos / Platzhalter, die niemals als Schreibparameter zulässig sind. */
const FORBIDDEN_NATIVE_PARAM_IDS = new Set<number>([3000, 3001, 3002, 3003, 3004, 3005]);

/** Quelle eines zwischengespeicherten Rohparameter-Snapshots. */
export type RawParamCacheSource = 'tcp' | 'write_echo' | 'external';

/** Metadaten zum aktuellen Rohparameter-Cache einer Adapter-Instanz. */
export interface RawParamCacheMeta {
	/** Aufnahmezeitpunkt des letzten bestätigten CMD-3003-Snapshots in Unix-Millisekunden */
	capturedAt: number;
	/** Alter des Snapshots zum Abfragezeitpunkt in Millisekunden */
	ageMs: number;
	/** Ob der Cache innerhalb der maximalen Frischegrenze liegt */
	fresh: boolean;
	/** Datenquelle des Snapshots */
	source: RawParamCacheSource;
	/** Anzahl enthaltener Rohparameter */
	length: number;
}

/** Interner Cache-Metadatensatz je Instanz. */
interface InternalRawCacheMeta {
	capturedAt: number;
	source: RawParamCacheSource;
	length: number;
}

/**
 * Statische Positivliste aller explizit schreibbaren nativen Luxtronik-Parameter-IDs aus `STATE_MAPPING`.
 * `modbus_only`- und `virtual`-States (inkl. `error_reset` und `BOSUPout`–`FRH_out`) sind ausgeschlossen.
 */
const ALLOWED_STATIC_NATIVE_WRITE_IDS: ReadonlySet<number> = (() => {
	const allowed = new Set<number>();
	for (const key of Object.keys(STATE_MAPPING)) {
		const contract = resolveWriteChannelContract(key);
		if (contract.kind === 'native_only' || contract.kind === 'native_and_modbus') {
			if (
				Number.isInteger(contract.luxWriteId) &&
				contract.luxWriteId >= 0 &&
				contract.luxWriteId <= CONSTANTS.MAX_PARAM_ID &&
				!FORBIDDEN_NATIVE_PARAM_IDS.has(contract.luxWriteId)
			) {
				allowed.add(contract.luxWriteId);
			}
		}
	}
	return allowed;
})();

/** Gemeinsame TCP-Warteschlange je Adapter-Instanz: verhindert parallele Reads und Writes auf Port 8889 */
const tcpOperationQueues = new WeakMap<LuxtronikAdapter, Promise<void>>();
/** Aktive TCP-Sockets je Adapter-Instanz für sofortigen Abbruch bei `onUnload()` */
const activeTcpSockets = new WeakMap<LuxtronikAdapter, Set<net.Socket>>();
/** Wartende `queueWrite`-Reject-Callbacks je Instanz für sauberen Abbruch bei Shutdown */
const pendingWriteRejectors = new WeakMap<LuxtronikAdapter, Set<(err: Error) => void>>();
/** Instanzen im Shutdown (verhindert neue TCP-Verbindungen und bricht wartende Operationen sofort ab) */
const shuttingDownAdapters = new WeakSet<LuxtronikAdapter>();
/** Snapshot-Zeit und Quelle des Rohparameter-Caches (`currentRawParams`) je Adapter-Instanz */
const rawParamCacheMetaByAdapter = new WeakMap<LuxtronikAdapter, InternalRawCacheMeta>();
/** Merker für bereits geloggte Warnung bei unbekannter Firmware je Instanz */
const unknownFirmwareWarnedAdapters = new WeakSet<LuxtronikAdapter>();

/**
 * Verfolgt einen aktiven TCP-Socket für gezieltes Schließen bei Shutdown.
 *
 * @param adapter - Die ioBroker-Adapter-Instanz.
 * @param socket - Der geöffnete TCP-Socket.
 * @returns Deregistrierungs-Callback.
 */
function trackTcpSocket(adapter: LuxtronikAdapter, socket: net.Socket): () => void {
	let set = activeTcpSockets.get(adapter);
	if (!set) {
		set = new Set<net.Socket>();
		activeTcpSockets.set(adapter, set);
	}
	set.add(socket);
	return () => {
		set?.delete(socket);
	};
}

/**
 * Registriert einen Reject-Callback für einen in `adapter.writeQueue` wartenden Schreibauftrag.
 *
 * @param adapter - Die ioBroker-Adapter-Instanz.
 * @param rejectFn - Reject-Funktion des wartenden Promises.
 * @returns Deregistrierungs-Callback.
 */
function trackPendingWrite(adapter: LuxtronikAdapter, rejectFn: (err: Error) => void): () => void {
	let set = pendingWriteRejectors.get(adapter);
	if (!set) {
		set = new Set<(err: Error) => void>();
		pendingWriteRejectors.set(adapter, set);
	}
	set.add(rejectFn);
	return () => {
		set?.delete(rejectFn);
	};
}

/**
 * Erstellt einen Shutdown-resistenten Timeout (Socket-Timeout + `adapter.setTimeout()`,
 * mit `AbortSignal.timeout()`-Fallback falls der Adapter-Timer im Shutdown nicht mehr verfügbar ist).
 *
 * @param adapter - Die ioBroker-Adapter-Instanz.
 * @param socket - Zugehöriger TCP-Socket.
 * @param timeoutMs - Maximale Wartezeit in Millisekunden.
 * @param onTimeout - Callback bei Fristablauf.
 * @returns Cleanup-Funktion zum sicheren Löschen aller Timeout-Quellen.
 */
function armSocketDeadline(
	adapter: LuxtronikAdapter,
	socket: net.Socket,
	timeoutMs: number,
	onTimeout: () => void,
): () => void {
	const abortSignalWithTimeout = AbortSignal as typeof AbortSignal & {
		timeout?: (milliseconds: number) => AbortSignal;
	};
	let adapterTimer: ioBroker.Timeout | undefined;
	let fallbackTimeoutSignal: AbortSignal | null = null;
	let onFallbackTimeout: (() => void) | null = null;

	const onSocketTimeout = (): void => {
		onTimeout();
	};

	socket.setTimeout(timeoutMs, onSocketTimeout);

	try {
		if (typeof adapter.setTimeout === 'function') {
			adapterTimer = adapter.setTimeout(onTimeout, timeoutMs);
		}
	} catch {
		adapterTimer = undefined;
	}

	// Falls Adapter-Timer im Shutdown nicht mehr verfügbar ist, sichert AbortSignal.timeout() zusätzlich ab
	if (adapterTimer === undefined && typeof abortSignalWithTimeout.timeout === 'function') {
		fallbackTimeoutSignal = abortSignalWithTimeout.timeout(timeoutMs);
		onFallbackTimeout = onTimeout;
		fallbackTimeoutSignal.addEventListener('abort', onFallbackTimeout, { once: true });
	}

	return () => {
		socket.removeListener('timeout', onSocketTimeout);
		socket.setTimeout(0);
		if (adapterTimer !== undefined) {
			try {
				adapter.clearTimeout(adapterTimer);
			} catch {
				// Adapter bereits im Shutdown
			}
			adapterTimer = undefined;
		}
		if (fallbackTimeoutSignal !== null && onFallbackTimeout !== null) {
			fallbackTimeoutSignal.removeEventListener('abort', onFallbackTimeout);
			fallbackTimeoutSignal = null;
			onFallbackTimeout = null;
		}
	};
}

/**
 * Bricht alle aktuell laufenden TCP-Verbindungen (Port 8889) UND alle wartenden Schreib-/Leseaufträge
 * einer Adapter-Instanz sofort ab (z. B. bei `onUnload`).
 *
 * @param adapter - Die ioBroker-Adapter-Instanz.
 */
export function abortAllTcpConnections(adapter: LuxtronikAdapter): void {
	shuttingDownAdapters.add(adapter);

	// 1. Laufende TCP-Sockets sofort schließen
	const sockets = activeTcpSockets.get(adapter);
	if (sockets) {
		for (const socket of sockets) {
			try {
				socket.destroy(new Error('TCP connection aborted due to adapter shutdown.'));
			} catch {
				// Socket bereits geschlossen
			}
		}
		sockets.clear();
	}

	// 2. Wartende Schreibaufträge in `adapter.writeQueue` leeren und zugehörige Promises explizit ablehnen
	if (Array.isArray(adapter.writeQueue)) {
		adapter.writeQueue.length = 0;
	}
	const rejectors = pendingWriteRejectors.get(adapter);
	if (rejectors && rejectors.size > 0) {
		const abortErr = new Error('TCP write aborted due to adapter shutdown.');
		const snapshot = Array.from(rejectors);
		rejectors.clear();
		for (const rejectFn of snapshot) {
			try {
				rejectFn(abortErr);
			} catch {
				// Bereits abgewickelt
			}
		}
	}
}

/**
 * Hebt eine vorherige TCP-Shutdown-Sperre beim Adapterstart wieder auf.
 *
 * @param adapter - Die startende ioBroker-Adapter-Instanz.
 */
export function resetTcpShutdownState(adapter: LuxtronikAdapter): void {
	shuttingDownAdapters.delete(adapter);
	unknownFirmwareWarnedAdapters.delete(adapter);
}

/**
 * Liefert Host und validierten TCP-Port aus der Adapter-Konfiguration.
 *
 * @param adapter - Die ioBroker-Adapter-Instanz.
 * @returns Bereinigter Hostname und gültiger Port (`1..65535`).
 */
function resolveTcpEndpoint(adapter: LuxtronikAdapter): { host: string; port: number } {
	const rawHost = typeof adapter.config.host === 'string' ? adapter.config.host.trim() : '';
	const host = rawHost || '127.0.0.1';
	const parsedPort = Number(adapter.config.port);
	const port =
		Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : CONSTANTS.PORT_TCP;
	return { host, port };
}

/**
 * Serialisiert alle TCP-Netzwerkzugriffe auf Port 8889 pro Adapter-Instanz.
 * Bricht wartende Aufgaben sofort ab, falls inzwischen der Shutdown eingeleitet wurde.
 *
 * @param adapter - Die ioBroker-Adapter-Instanz.
 * @param task - Die auszuführende TCP-Operation.
 * @returns Das Ergebnis der TCP-Operation.
 */
function enqueueTcpOperation<T>(adapter: LuxtronikAdapter, task: () => Promise<T>): Promise<T> {
	if (shuttingDownAdapters.has(adapter)) {
		return Promise.reject(new Error('TCP operation aborted: adapter is shutting down.'));
	}
	const previous = tcpOperationQueues.get(adapter) ?? Promise.resolve();
	const guardedTask = (): Promise<T> => {
		if (shuttingDownAdapters.has(adapter)) {
			return Promise.reject(new Error('TCP operation aborted: adapter is shutting down.'));
		}
		return task();
	};
	const next = previous.then(guardedTask, guardedTask);
	tcpOperationQueues.set(
		adapter,
		next.then(
			() => undefined,
			() => undefined,
		),
	);
	return next;
}

// =========================================================
// ROHPARAMETER-CACHE METADATEN (SNAPSHOT-ZEIT & QUELLE)
// =========================================================

/**
 * Ermittelt das maximal zulässige Cache-Alter für Read-Before-Write in Millisekunden.
 *
 * @param adapter - Die ioBroker-Adapter-Instanz.
 * @returns Maximales Cache-Alter in Millisekunden.
 */
function getRawCacheMaxAgeMs(adapter: LuxtronikAdapter): number {
	const rawSec = Number(adapter.config.raw_cache_max_age_sec);
	if (Number.isFinite(rawSec) && rawSec >= 10 && rawSec <= 3600) {
		return Math.round(rawSec * 1000);
	}
	return CONSTANTS.DEFAULT_RAW_CACHE_MAX_AGE_MS;
}

/**
 * Speichert einen frischen Rohparameter-Snapshot (CMD 3003) inklusive Zeitstempel und Quelle.
 *
 * @param adapter - Die ioBroker-Adapter-Instanz.
 * @param params - Gelesenes Rohparameter-Array.
 * @param source - Quelle des Snapshots (Standard: `'tcp'`).
 * @param capturedAt - Aufnahmezeitpunkt in Unix-Millisekunden (Standard: `Date.now()`).
 */
export function markRawParamsSnapshot(
	adapter: LuxtronikAdapter,
	params: number[],
	source: RawParamCacheSource = 'tcp',
	capturedAt = Date.now(),
): void {
	adapter.currentRawParams = params;
	rawParamCacheMetaByAdapter.set(adapter, {
		capturedAt,
		source,
		length: params.length,
	});
}

/**
 * Liefert Metadaten (Zeitstempel, Alter, Frische, Quelle) zum aktuellen Rohparameter-Cache einer Instanz.
 *
 * @param adapter - Die ioBroker-Adapter-Instanz.
 * @param nowMs - Optionaler Referenzzeitpunkt in Unix-Millisekunden.
 * @returns Cache-Metadaten oder null, falls kein gestempelter Snapshot existiert.
 */
export function getRawParamsCacheMeta(adapter: LuxtronikAdapter, nowMs = Date.now()): RawParamCacheMeta | null {
	const meta = rawParamCacheMetaByAdapter.get(adapter);
	if (!meta || !adapter.currentRawParams) {
		return null;
	}
	const ageMs = Math.max(0, nowMs - meta.capturedAt);
	const maxAgeMs = getRawCacheMaxAgeMs(adapter);
	return {
		capturedAt: meta.capturedAt,
		ageMs,
		fresh: ageMs <= maxAgeMs,
		source: meta.source,
		length: adapter.currentRawParams.length,
	};
}

/**
 * Invalidiert die Frische-Metadaten des Rohparameter-Caches (erzwingt beim nächsten Write eine echte Hardware-Übertragung).
 *
 * @param adapter - Die ioBroker-Adapter-Instanz.
 */
export function invalidateRawParamsCache(adapter: LuxtronikAdapter): void {
	rawParamCacheMetaByAdapter.delete(adapter);
}

// =========================================================
// ZENTRALE SCHREIB-VALIDIERUNG, MAPPING-FREIGABE & FIRMWARE-SCHUTZ
// =========================================================

/**
 * Prüft, ob die Option „Nur Modbus (ohne EEPROM-Eingriff)“ (`modbus_no_eeprom_writes`) aktiv ist.
 * Wenn aktiv, bleiben native TCP-Lesezugriffe auf Port 8889 (`3003/3004/3005`) normal aktiv,
 * aber jeder native TCP-/EEPROM-Schreibbefehl (`CMD 3002`) wird strikt blockiert.
 *
 * @param adapter - Die ioBroker-Adapter-Instanz.
 * @returns true, wenn native EEPROM-Schreibzugriffe gesperrt sind.
 */
export function isModbusOnlyNoEepromMode(adapter: LuxtronikAdapter): boolean {
	const cfg = adapter.config as Record<string, unknown>;
	if (cfg.modbus_no_eeprom_writes !== true) {
		return false;
	}
	if (cfg.operation_mode === 'modbus') {
		return cfg.modbus_active !== false;
	}
	return cfg.operation_mode === undefined && cfg.modbus_active === true;
}

/**
 * Blockiert native TCP-/EEPROM-Schreibbefehle (`CMD 3002`), wenn `modbus_no_eeprom_writes` aktiv ist.
 *
 * @param adapter - Die ioBroker-Adapter-Instanz.
 * @param paramId - Ziel-Parameter-ID.
 * @param value - Gewünschter Rohwert.
 */
async function assertNativeEepromWriteAllowed(
	adapter: LuxtronikAdapter,
	paramId: number,
	value: number,
): Promise<void> {
	if (!isModbusOnlyNoEepromMode(adapter)) {
		return;
	}
	const isDe = adapter.config.language === 'de';
	const msg =
		`[MODBUS-ONLY] Native TCP/EEPROM write to P${paramId} (value=${value}) blocked: ` +
		`option 'modbus_no_eeprom_writes' is enabled (no EEPROM writes allowed).`;
	writeLog(msg, 'warn', adapter);
	await recordDecision(adapter, {
		rule: 'TCP',
		outcome: 'blocked',
		channel: 'none',
		target: `P${paramId}`,
		requestedValue: value,
		confirmedValue: null,
		summary: isDe
			? `Nativer TCP-/EEPROM-Schreibbefehl auf P${paramId} (${value}) blockiert: Option „Nur Modbus (ohne EEPROM-Eingriff)“ ist aktiv.`
			: `Native TCP/EEPROM write to P${paramId} (${value}) blocked: option 'modbus_no_eeprom_writes' is enabled.`,
	});
	throw new Error(msg);
}

/**
 * Liefert die statische Positivliste aller explizit schreibbaren nativen Parameter-IDs aus `STATE_MAPPING`.
 *
 * @returns Unveränderliches Set aller statisch freigegebenen nativen Parameter-IDs.
 */
export function getAllowedNativeWriteIds(): ReadonlySet<number> {
	return ALLOWED_STATIC_NATIVE_WRITE_IDS;
}

/**
 * Prüft anhand des expliziten Mapping-Vertrags (`STATE_MAPPING`) und aktivierter schreibbarer
 * Custom-Parameter (`source === 'parameter'`), ob eine numerische Parameter-ID nativ über TCP
 * geschrieben werden darf. Verhindert B01 (z. B. Platzhalter `3000` oder `modbus_only`-IDs).
 *
 * @param adapter - Die ioBroker-Adapter-Instanz.
 * @param paramId - Numerische Luxtronik-Parameter-ID.
 * @returns true nur bei expliziter nativer Schreibfreigabe.
 */
export function isAllowedNativeWriteParameter(adapter: LuxtronikAdapter, paramId: number): boolean {
	if (
		!Number.isInteger(paramId) ||
		paramId < 0 ||
		paramId > CONSTANTS.MAX_PARAM_ID ||
		FORBIDDEN_NATIVE_PARAM_IDS.has(paramId)
	) {
		return false;
	}
	if (ALLOWED_STATIC_NATIVE_WRITE_IDS.has(paramId)) {
		return true;
	}
	const customStates = getValidatedCustomStates(adapter.config.custom_states);
	return customStates.some(entry => entry.config.source === 'parameter' && entry.luxId === paramId);
}

/**
 * Prüft, ob die Firmware exakt `1.90.0` oder `2.90.0` (bzw. `1.90` / `2.90` ohne Patch `> 0`) entspricht.
 * Bugfix-Versionen wie `V1.90.1` oder `V2.90.1` bleiben zum Schreiben freigegeben.
 *
 * @param fw - Der Firmware-String der Wärmepumpe (z. B. `"V2.90.0"`, `"V2.90.1"`, `"V1.90.0-1234"`).
 * @returns true, wenn Schreibbefehle für diese Version blockiert werden müssen.
 */
function isBlockedFirmware(fw: string): boolean {
	const match = fw.match(/(?:^|[^\d])([12])\.90(?:\.(\d+))?(?:[^\d]|$)/);
	if (!match) {
		return false;
	}
	const patch = match[2] !== undefined ? parseInt(match[2], 10) : 0;
	return patch === 0;
}

/**
 * Prüft vor einem Hardware-Schreibbefehl auf gesperrte Firmware-Versionen (`V1.90.0` / `V2.90.0`)
 * und behandelt fehlende/unbekannte Firmware bewusst.
 *
 * @param adapter - Die ioBroker-Adapter-Instanz.
 * @param paramId - Ziel-Register für die Fehlermeldung.
 */
async function assertWriteAllowedByFirmware(adapter: LuxtronikAdapter, paramId: number): Promise<void> {
	let fw = typeof adapter.systemFirmware === 'string' ? adapter.systemFirmware.trim() : '';
	if ((!fw || fw.toLowerCase() === 'unknown') && typeof adapter.getStateAsync === 'function') {
		const fwState = await adapter.getStateAsync('Information.12_SystemInfo.firmware');
		fw = typeof fwState?.val === 'string' ? fwState.val.trim() : '';
	}

	if (!fw || fw.toLowerCase() === 'unknown') {
		if (adapter.config.strict_firmware_check === true) {
			const unknownMsg = `[PROTECTION] Native TCP write to P${paramId} blocked: firmware version is unknown and strict_firmware_check is enabled.`;
			writeLog(unknownMsg, 'warn', adapter);
			throw new Error(unknownMsg);
		}
		if (!unknownFirmwareWarnedAdapters.has(adapter)) {
			unknownFirmwareWarnedAdapters.add(adapter);
			writeLog(
				`[PROTECTION] Firmware version is currently unknown while writing native parameter P${paramId}; cannot verify absence of V1.90.0/V2.90.0 controller bug.`,
				'warn',
				adapter,
			);
		}
		return;
	}

	if (isBlockedFirmware(fw)) {
		const protectionMsg = `[PROTECTION] Write command to register ${paramId} blocked! Firmware ${fw} has a known manufacturer bug causing hardware crashes. Please update to >= V X.90.1 or downgrade to <= V X.89. | Schreibbefehl blockiert! Firmware ${fw} verursacht Systemabstürze. Bitte auf >= V X.90.1 updaten oder auf <= V X.89 downgraden.`;
		adapter.log.warn(protectionMsg);
		throw new Error(protectionMsg);
	}
}

/**
 * Validiert Parameter-ID (oder Mapping-Schlüssel), explizite Native-Schreibfreigabe und Int32-Schreibwert strikt.
 * Verhindert, dass `NaN`, `Infinity`, Platzhalter (`3000`, `9991–9999`) oder `modbus_only`-Aktionen
 * auf den nativen TCP-Port 8889 gelangen (B01-Schutz).
 *
 * @param adapter - Die ioBroker-Adapter-Instanz.
 * @param cmd - Parameter-ID (Zahl / Ganzzahl-String) oder bekannter Mapping-Schlüssel.
 * @param val - Der zu schreibende Wert.
 * @returns Validierte ganzzahlige Parameter-ID und gerundeter Int32-Wert.
 */
function validateWriteArgs(
	adapter: LuxtronikAdapter,
	cmd: string | number,
	val: unknown,
): { paramId: number; value: number } {
	let paramId: number;

	if (typeof cmd === 'number') {
		paramId = cmd;
	} else if (typeof cmd === 'string') {
		const trimmedCmd = cmd.trim();
		if (/^\d+$/.test(trimmedCmd)) {
			paramId = Number(trimmedCmd);
		} else if (isKnownStateKey(trimmedCmd)) {
			const contract = resolveWriteChannelContract(trimmedCmd);
			if (contract.kind === 'native_only' || contract.kind === 'native_and_modbus') {
				paramId = contract.luxWriteId;
			} else {
				throw new Error(
					`[PROTECTION] Refusing native TCP write for state '${trimmedCmd}' (write contract: ${contract.kind}).`,
				);
			}
		} else {
			throw new Error(`Invalid Luxtronik parameter ID: ${String(cmd)}`);
		}
	} else {
		throw new Error(`Invalid Luxtronik parameter ID: ${String(cmd)}`);
	}

	if (!Number.isInteger(paramId) || paramId < 0 || paramId > CONSTANTS.MAX_PARAM_ID) {
		throw new Error(`Parameter ID out of valid range (0..${CONSTANTS.MAX_PARAM_ID}): ${paramId}`);
	}

	if (!isAllowedNativeWriteParameter(adapter, paramId)) {
		throw new Error(
			`[PROTECTION] Native TCP write to parameter ${paramId} rejected: ID is not an explicitly permitted writable native parameter (or is Modbus-only/reserved).`,
		);
	}

	let numericValue: number;
	if (typeof val === 'boolean') {
		numericValue = val ? 1 : 0;
	} else if (typeof val === 'number') {
		if (!Number.isFinite(val)) {
			throw new Error(`Refusing to write non-finite numeric value (${String(val)}) to parameter ${paramId}`);
		}
		// Zwingendes Runden: Luxtronik V1.x stürzt bei Fließkommazahlen ab.
		numericValue = Math.round(val);
	} else if (typeof val === 'string') {
		const trimmed = val.trim();
		if (trimmed === '') {
			throw new Error(`Refusing to write empty string to parameter ${paramId}`);
		}
		if (!/^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(trimmed)) {
			throw new Error(`Refusing to write non-numeric string ("${val}") to parameter ${paramId}`);
		}
		const parsed = Number(trimmed.replace(',', '.'));
		if (!Number.isFinite(parsed)) {
			throw new Error(`Refusing to write non-numeric string ("${val}") to parameter ${paramId}`);
		}
		numericValue = Math.round(parsed);
	} else {
		throw new Error(`Refusing to write unsupported value type (${typeof val}) to parameter ${paramId}`);
	}

	if (!Number.isInteger(numericValue) || numericValue < CONSTANTS.INT32_MIN || numericValue > CONSTANTS.INT32_MAX) {
		throw new Error(`Value ${numericValue} for parameter ${paramId} exceeds Int32 bounds`);
	}

	return { paramId, value: numericValue };
}

// =========================================================
// INTELLIGENTE SCHREIB-FUNKTION (READ-BEFORE-WRITE MIT CACHE-FRISCHE)
// =========================================================

/**
 * Schreibt einen nativen Luxtronik-Parameter nur dann über TCP, wenn kein nachweislich frischer
 * Rohparameter-Snapshot bereits denselben Wert bestätigt (Read-Before-Write).
 * Zählt erfolgreiche native TCP-Schreibbefehle als operativen Nutzungsindikator (keine exakte physische EEPROM-Lebensdauer).
 *
 * @param adapter - Die ioBroker-Adapter-Instanz.
 * @param cmd - Die Parameter-ID (Register) oder ein gültiger nativer Mapping-Schlüssel.
 * @param val - Der zu schreibende Wert (wird validiert und bei Bedarf gerundet).
 * @returns Ein Promise, das nach Abschluss des Schreibvorgangs aufgelöst wird.
 */
export async function writePumpSafe(adapter: LuxtronikAdapter, cmd: string | number, val: unknown): Promise<void> {
	if (shuttingDownAdapters.has(adapter)) {
		throw new Error('TCP write aborted: adapter is shutting down.');
	}

	const { paramId, value } = validateWriteArgs(adapter, cmd, val);
	if (isSimulationMode(adapter)) {
		const isDe = adapter.config.language === 'de';
		writeLog(`[SIMULATION] Native TCP write blocked: Parameter P${paramId} -> ${value}`, 'info', adapter);
		await recordDecision(adapter, {
			rule: 'TCP',
			outcome: 'simulated',
			channel: 'simulation',
			target: `P${paramId}`,
			requestedValue: value,
			confirmedValue: null,
			summary: isDe
				? `Würde Luxtronik-Parameter P${paramId} auf ${value} setzen (Simulation).`
				: `Would write Luxtronik parameter P${paramId} to ${value} (simulation).`,
		});
		return;
	}

	await assertNativeEepromWriteAllowed(adapter, paramId, value);

	const cacheMeta = getRawParamsCacheMeta(adapter);
	if (adapter.currentRawParams && adapter.currentRawParams[paramId] === value) {
		if (cacheMeta && cacheMeta.fresh) {
			if (adapter.isDebugLogActive) {
				writeLog(
					`[Global SafeWrite] Parameter P${paramId} matches fresh cache (${value}, age ${Math.round(cacheMeta.ageMs / 1000)}s, source=${cacheMeta.source}). Native TCP write skipped.`,
					'debug',
					adapter,
				);
			}
			return;
		}
		if (adapter.isDebugLogActive) {
			const ageInfo = cacheMeta ? `${Math.round(cacheMeta.ageMs / 1000)}s old` : 'unverified/missing timestamp';
			writeLog(
				`[Global SafeWrite] Cached value for P${paramId} equals ${value}, but cache is stale (${ageInfo}). Proceeding with native TCP write.`,
				'debug',
				adapter,
			);
		}
	}

	if (adapter.isDebugLogActive) {
		writeLog(`writePumpSafe: Sending native TCP write -> Parameter P${paramId}, value: ${value}`, 'debug', adapter);
	}

	await writeRawParameter(adapter, paramId, value);

	if (adapter.currentRawParams) {
		adapter.currentRawParams[paramId] = value;
		if (!rawParamCacheMetaByAdapter.has(adapter)) {
			rawParamCacheMetaByAdapter.set(adapter, {
				capturedAt: Date.now(),
				source: 'write_echo',
				length: adapter.currentRawParams.length,
			});
		}
	}

	if (typeof adapter.writeCyclesToday === 'number') {
		adapter.writeCyclesToday++;
		adapter.writeCyclesTotal++;

		const dpToday = getDpPath('write_cycles_today');
		const dpTotal = getDpPath('write_cycles_total');

		if (dpToday) {
			void Promise.resolve(adapter.setState(dpToday, { val: adapter.writeCyclesToday, ack: true })).catch(
				() => undefined,
			);
		}
		if (dpTotal) {
			void Promise.resolve(adapter.setState(dpTotal, { val: adapter.writeCyclesTotal, ack: true })).catch(
				() => undefined,
			);
		}
	}
}

/**
 * Serialisiert Int32-Werte in einen Big-Endian-Befehls-Buffer.
 *
 * @param values - Sequenz ganzzahliger Int32-Werte.
 * @returns Serialisierter `Buffer`.
 */
function createCommandBuffer(...values: number[]): Buffer {
	const buffer = Buffer.alloc(values.length * 4);
	for (let i = 0; i < values.length; i++) {
		const v = values[i];
		if (!Number.isInteger(v) || v < CONSTANTS.INT32_MIN || v > CONSTANTS.INT32_MAX) {
			throw new Error(`Cannot serialize invalid Int32 command value at index ${i}: ${String(v)}`);
		}
		buffer.writeInt32BE(v, i * 4);
	}
	return buffer;
}

/**
 * Parst eine (ggf. fragmentierte) Luxtronik-TCP-Antwort für CMD 3003/3004/3005.
 *
 * @param responseData - Bisher empfangene Bytes.
 * @param command - Erwarteter Befehlscode.
 * @returns Vollständiges Werte-Array oder null bei noch unvollständiger Übertragung.
 */
function parseRawResponse(responseData: Buffer, command: number): number[] | null {
	const headerSize = command === CONSTANTS.CMD_READ_VALUE ? 12 : 8;
	const lengthOffset = command === CONSTANTS.CMD_READ_VALUE ? 8 : 4;

	if (responseData.length < headerSize) {
		return null;
	}

	const responseCommand = responseData.readInt32BE(0);
	if (responseCommand !== command) {
		throw new Error(`Unexpected response. Expected: ${command}, received: ${responseCommand}`);
	}

	const totalItems = responseData.readInt32BE(lengthOffset);
	if (totalItems < 0 || totalItems > 10000) {
		throw new Error(`Invalid element count (${totalItems}) in response ${command}`);
	}

	const isVisibility = command === CONSTANTS.CMD_READ_VISIBILITY;
	const bytesPerItem = isVisibility ? 1 : 4;
	const totalRequiredLength = headerSize + totalItems * bytesPerItem;

	if (responseData.length < totalRequiredLength) {
		return null;
	}

	const allValues = new Array<number>(totalItems);
	for (let i = 0; i < totalItems; i++) {
		if (isVisibility) {
			allValues[i] = responseData.readInt8(headerSize + i);
		} else {
			allValues[i] = responseData.readInt32BE(headerSize + i * 4);
		}
	}

	return allValues;
}

// =========================================================
// LESE- & SCHREIB-FUNKTIONEN (REIN TCP, SERIALISIERT)
// =========================================================

/**
 * Liest alle Rohdaten für den angegebenen Befehl (3003, 3004, 3005) serialisiert über TCP.
 * Stempelt bei CMD 3003 automatisch den Rohparameter-Cache mit Snapshot-Zeit und Quelle `'tcp'`.
 *
 * @param adapter - Die ioBroker-Adapter-Instanz.
 * @param command - Der Luxtronik-Befehl (`3003`, `3004` oder `3005`).
 * @returns Promise mit den gelesenen Rohwerten als Zahlen-Array.
 */
export function readAllRaw(adapter: LuxtronikAdapter, command: number): Promise<number[]> {
	return enqueueTcpOperation(
		adapter,
		() =>
			new Promise<number[]>((resolve, reject) => {
				const { host, port } = resolveTcpEndpoint(adapter);
				const client = new net.Socket();
				const untrackSocket = trackTcpSocket(adapter, client);

				let finished = false;
				let disarmDeadline: (() => void) | null = null;

				const finish = (err?: Error, data?: number[]): void => {
					if (finished) {
						return;
					}
					finished = true;
					if (disarmDeadline) {
						disarmDeadline();
						disarmDeadline = null;
					}
					untrackSocket();
					client.destroy();
					if (err) {
						reject(err);
					} else {
						const result = data as number[];
						if (command === CONSTANTS.CMD_READ_PARAM) {
							markRawParamsSnapshot(adapter, result, 'tcp', Date.now());
						}
						resolve(result);
					}
				};

				disarmDeadline = armSocketDeadline(adapter, client, CONSTANTS.TIMEOUT_READ, () => {
					finish(new Error(`Timeout reading TCP list ${command}.`));
				});

				const chunks: Buffer[] = [];
				let totalLength = 0;

				client.connect(port, host, () => {
					try {
						client.write(createCommandBuffer(command, 0));
					} catch (err: unknown) {
						finish(err instanceof Error ? err : new Error(String(err)));
					}
				});

				client.on('data', (chunk: Buffer) => {
					chunks.push(chunk);
					totalLength += chunk.length;

					try {
						const values = parseRawResponse(Buffer.concat(chunks, totalLength), command);
						if (values !== null) {
							finish(undefined, values);
						}
					} catch (err: unknown) {
						finish(err instanceof Error ? err : new Error(String(err)));
					}
				});
				client.on('error', (err: Error) => finish(err));
				client.on('close', () =>
					finish(new Error('TCP connection closed unexpectedly before response completed.')),
				);
			}),
	);
}

/**
 * Schreibt einen explizit freigegebenen nativen Parameter serialisiert über TCP (CMD 3002).
 *
 * @param adapter - Die ioBroker-Adapter-Instanz.
 * @param paramId - Freigegebene native Luxtronik-Parameter-ID.
 * @param value - Zu schreibender Int32-Wert.
 * @returns Promise, das nach bestätigter `3002`-Antwort aufgelöst wird.
 */
export async function writeRawParameter(adapter: LuxtronikAdapter, paramId: number, value: number): Promise<void> {
	if (shuttingDownAdapters.has(adapter)) {
		throw new Error('TCP write aborted: adapter is shutting down.');
	}

	const validated = validateWriteArgs(adapter, paramId, value);
	if (isSimulationMode(adapter)) {
		const isDe = adapter.config.language === 'de';
		writeLog(
			`[SIMULATION] Raw native TCP write blocked: Parameter P${validated.paramId} -> ${validated.value}`,
			'info',
			adapter,
		);
		await recordDecision(adapter, {
			rule: 'TCP',
			outcome: 'simulated',
			channel: 'simulation',
			target: `P${validated.paramId}`,
			requestedValue: validated.value,
			confirmedValue: null,
			summary: isDe
				? `Würde Luxtronik-Rohparameter P${validated.paramId} auf ${validated.value} setzen (Simulation).`
				: `Would write raw TCP parameter P${validated.paramId} to ${validated.value} (simulation).`,
		});
		return;
	}

	await assertNativeEepromWriteAllowed(adapter, validated.paramId, validated.value);
	await assertWriteAllowedByFirmware(adapter, validated.paramId);

	return enqueueTcpOperation(
		adapter,
		() =>
			new Promise<void>((resolve, reject) => {
				const { host, port } = resolveTcpEndpoint(adapter);
				const client = new net.Socket();
				const untrackSocket = trackTcpSocket(adapter, client);

				let finished = false;
				let disarmDeadline: (() => void) | null = null;

				const finish = (err?: Error): void => {
					if (finished) {
						return;
					}
					finished = true;
					if (disarmDeadline) {
						disarmDeadline();
						disarmDeadline = null;
					}
					untrackSocket();
					client.destroy();
					if (err) {
						reject(err);
					} else {
						resolve();
					}
				};

				disarmDeadline = armSocketDeadline(adapter, client, CONSTANTS.TIMEOUT_WRITE, () => {
					finish(new Error(`Timeout writing TCP parameter ${validated.paramId}.`));
				});

				const chunks: Buffer[] = [];
				let totalLength = 0;

				client.connect(port, host, () => {
					try {
						client.write(createCommandBuffer(CONSTANTS.CMD_WRITE, validated.paramId, validated.value));
					} catch (err: unknown) {
						finish(err instanceof Error ? err : new Error(String(err)));
					}
				});

				client.on('data', (chunk: Buffer) => {
					chunks.push(chunk);
					totalLength += chunk.length;

					if (totalLength >= 4) {
						const response = Buffer.concat(chunks, totalLength);
						const responseCommand = response.readInt32BE(0);
						if (responseCommand === CONSTANTS.CMD_WRITE) {
							finish();
						} else {
							finish(
								new Error(
									`Unexpected TCP write response for parameter ${validated.paramId}. Expected: ${CONSTANTS.CMD_WRITE}, received: ${responseCommand}`,
								),
							);
						}
					}
				});

				client.on('error', (err: Error) => finish(err));
				client.on('close', () =>
					finish(new Error('TCP connection closed unexpectedly before response completed.')),
				);
			}),
	);
}

// =========================================================
// LOGGING-FUNKTION (DUMP)
// =========================================================

/**
 * Schreibt alle Rohparameter, Messwerte, Sichtbarkeiten und Modbus-Diagnosen ins Adapter-Log.
 * Bricht sauber ab, falls während des Dumps ein Shutdown beginnt.
 *
 * @param adapter - Die ioBroker-Adapter-Instanz.
 */
export async function dumpAllRawToLog(adapter: LuxtronikAdapter): Promise<void> {
	try {
		const dumpList = async (command: number, title: string): Promise<void> => {
			if (shuttingDownAdapters.has(adapter)) {
				return;
			}
			const pauseResult = await delayWithStatus(adapter, CONSTANTS.DELAY_RECONNECT);
			if (!pauseResult.completed || shuttingDownAdapters.has(adapter)) {
				return;
			}

			writeLog('=======================================================', 'info', adapter);
			writeLog(`START COMPACT RAW DUMP: LIST ${command} (${title}) via TCP`, 'info', adapter);
			writeLog('=======================================================', 'info', adapter);

			try {
				const data = await readAllRaw(adapter, command);
				for (let i = 0; i < data.length; i++) {
					writeLog(`[RAW ${command}] Index ${i.toString().padStart(3, ' ')} = ${data[i]}`, 'info', adapter);
				}
				writeLog(`--- END OF LIST ${command} (Total ${data.length} indices logged) ---`, 'info', adapter);
			} catch (listErr: unknown) {
				const msg = listErr instanceof Error ? listErr.message : String(listErr);
				writeLog(`--- LIST ${command} FAILED: ${msg} ---`, 'warn', adapter);
			}
			writeLog('=======================================================', 'info', adapter);
		};

		const initialPause = await delayWithStatus(adapter, CONSTANTS.DELAY_RECONNECT);
		if (!initialPause.completed || shuttingDownAdapters.has(adapter)) {
			return;
		}
		await dumpList(CONSTANTS.CMD_READ_PARAM, 'PARAMETERS');
		await dumpList(CONSTANTS.CMD_READ_VALUE, 'VALUES');
		await dumpList(CONSTANTS.CMD_READ_VISIBILITY, 'VISIBILITIES');

		if (adapter.modbusManager && !shuttingDownAdapters.has(adapter)) {
			const modbusPause = await delayWithStatus(adapter, CONSTANTS.DELAY_RECONNECT);
			if (!modbusPause.completed || shuttingDownAdapters.has(adapter)) {
				return;
			}
			writeLog('=======================================================', 'info', adapter);
			writeLog('START MODBUS TCP DIAGNOSTIC DUMP (PORT 502)', 'info', adapter);
			writeLog('=======================================================', 'info', adapter);
			const modbusLines = await adapter.modbusManager.runDiagnosticDump();
			for (const line of modbusLines) {
				writeLog(line, 'info', adapter);
			}
			writeLog('--- END OF MODBUS DIAGNOSTIC DUMP ---', 'info', adapter);
			writeLog('=======================================================', 'info', adapter);
		}
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`Error executing raw dump: ${msg}`, 'error', adapter);
	}
}

/**
 * Reiht einen explizit freigegebenen nativen Hardware-Schreibbefehl in die serielle Schreibwarteschlange ein.
 * Lehnt ungültige, nicht freigegebene (`modbus_only`/Platzhalter), EEPROM-gesperrte, firmware-gesperrte
 * oder während des Shutdowns eingehende Befehle sofort ab.
 *
 * @param adapter - Die ioBroker-Adapter-Instanz.
 * @param cmd - Ziel-Parameter-ID oder nativer Mapping-Schlüssel.
 * @param val - Zu schreibender Rohwert.
 * @returns Promise, das nach Abarbeitung durch die Queue aufgelöst wird.
 */
export async function queueWrite(adapter: LuxtronikAdapter, cmd: string | number, val: unknown): Promise<void> {
	if (shuttingDownAdapters.has(adapter)) {
		throw new Error('TCP write aborted: adapter is shutting down.');
	}

	const { paramId, value } = validateWriteArgs(adapter, cmd, val);
	if (isSimulationMode(adapter)) {
		const isDe = adapter.config.language === 'de';
		writeLog(`[SIMULATION] Queued native TCP write blocked: Parameter P${paramId} -> ${value}`, 'info', adapter);
		await recordDecision(adapter, {
			rule: 'TCP',
			outcome: 'simulated',
			channel: 'simulation',
			target: `P${paramId}`,
			requestedValue: value,
			confirmedValue: null,
			summary: isDe
				? `Würde Luxtronik-Parameter P${paramId} auf ${value} schreiben (Simulation).`
				: `Would write Luxtronik parameter P${paramId} to ${value} (simulation).`,
		});
		return;
	}

	await assertNativeEepromWriteAllowed(adapter, paramId, value);
	await assertWriteAllowedByFirmware(adapter, paramId);

	return new Promise((resolve, reject) => {
		if (shuttingDownAdapters.has(adapter)) {
			reject(new Error('TCP write aborted: adapter is shutting down.'));
			return;
		}

		let settled = false;
		let untrackPending: (() => void) | null = null;

		const safeResolve = (): void => {
			if (settled) {
				return;
			}
			settled = true;
			untrackPending?.();
			resolve();
		};

		const safeReject = (err: Error): void => {
			if (settled) {
				return;
			}
			settled = true;
			untrackPending?.();
			reject(err);
		};

		untrackPending = trackPendingWrite(adapter, safeReject);

		adapter.writeQueue.push(async () => {
			if (shuttingDownAdapters.has(adapter)) {
				safeReject(new Error('TCP write aborted due to adapter shutdown.'));
				return;
			}
			try {
				await writePumpSafe(adapter, paramId, value);
				safeResolve();
			} catch (err: unknown) {
				safeReject(err instanceof Error ? err : new Error(String(err)));
			}
		});
		void processQueue(adapter);
	});
}

/**
 * Verarbeitet die serielle native Schreibwarteschlange mit firmware-abhängiger Pause zwischen Befehlen.
 *
 * @param adapter - Die ioBroker-Adapter-Instanz.
 */
async function processQueue(adapter: LuxtronikAdapter): Promise<void> {
	if (adapter.isWriting || adapter.writeQueue.length === 0 || shuttingDownAdapters.has(adapter)) {
		return;
	}

	adapter.isWriting = true;

	const isOldFirmware =
		adapter.systemFirmware && (adapter.systemFirmware.startsWith('1.') || adapter.systemFirmware.startsWith('V1.'));

	const delayBetweenWrites = isOldFirmware ? 500 : 100;

	try {
		while (adapter.writeQueue.length > 0 && !shuttingDownAdapters.has(adapter)) {
			const task = adapter.writeQueue.shift();

			if (task) {
				try {
					await task();
					if (adapter.writeQueue.length > 0 && !shuttingDownAdapters.has(adapter)) {
						await delayWithStatus(adapter, delayBetweenWrites);
					}
				} catch (taskError: unknown) {
					const msg = taskError instanceof Error ? taskError.message : String(taskError);
					writeLog(`Error processing specific serial write task sequence in queue: ${msg}`, 'error', adapter);
				}
			}
		}
	} finally {
		adapter.isWriting = false;
	}
}
