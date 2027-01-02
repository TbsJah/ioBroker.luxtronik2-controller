import ModbusRTU from 'modbus-serial';
import { isSimulationMode, recordDecision } from './decisionLogger';
import { writeLog } from './logger';
import type { LuxtronikAdapter } from './types';
import { delayWithStatus } from './utils';

const INT16_MIN = -32768;
const INT16_MAX = 32767;
const UINT16_MIN = 0;
const UINT16_MAX = 65535;
const DEFAULT_RECHECK_BACKOFF_MS = 30_000;
const DEFAULT_MAX_RECHECK_BACKOFF_MS = 300_000;
const DEFAULT_OPERATION_DEADLINE_MS = 10_000;

/** State-ID für den strukturierten Modbus-Laufzeit-, Queue- und Recovery-Status (JSON). */
export const MODBUS_STATUS_STATE_ID = 'Information.12_SystemInfo.modbus_status_json';

/**
 * Ergebnisstruktur eines vollständigen Modbus-Lesezyklus.
 */
export interface ModbusReadResult {
	/** Ausgelesene Holding-/Input-Werte gemappt auf den klassischen Index (`0..23`) */
	holdings: number[];
	/** Ausgelesene Coils/Status-Bits gemappt auf den klassischen Index (`0..13`) */
	coils: boolean[];
	/** Direkt ausgelesene V3.9x SHI-Holding-Register (`10000+`, FC03), nach Registeradresse indiziert */
	shiHoldings?: Record<number, number>;
	/** Direkt ausgelesene V3.9x SHI-Input-Register (`10000+`, FC04), getrennt von Holdings (z. B. `10000`/`10006`) */
	shiInputs?: Record<number, number>;
}

/** Strukturierter Recovery-Zustand bei fehlgeschlagener oder unbestätigter Mehrregister-SHI-Transaktion (B03). */
export interface ModbusRecoveryState {
	/** True, wenn mindestens ein Register nach einem Teilfehler nicht bestätigt zurückgesetzt werden konnte */
	required: boolean;
	/** Betroffene Operation (z. B. `'SHI heating setpoint (register 2)'`) oder null */
	operation: string | null;
	/** Registeradressen, die vor dem Abbruch bereits beschrieben wurden */
	modifiedRegisters: number[];
	/** Ob eine automatische Rücknahme versucht wurde */
	rollbackAttempted: boolean;
	/** Ob die Rücknahme vollständig erfolgreich war */
	rollbackSucceeded: boolean;
	/** Aufgetretene Fehler während der Rücknahme */
	rollbackErrors: string[];
	/** Zeitstempel des unbestätigten Teilfehlers in Unix-Millisekunden oder null */
	since: number | null;
	/** Zusammenfassender Diagnosegrund oder null */
	reason: string | null;
}

/** Strukturierter Diagnose-Snapshot des `ModbusManager` für UI, Diagnosekarten und Tests. */
export interface ModbusDiagnosticsSnapshot {
	/** Ob Modbus in der Adapter-Konfiguration aktiviert ist */
	enabled: boolean;
	/** Ob zyklisches Modbus-Polling aktiviert ist (`false` schützt den 10-Minuten-SHI-Watchdog externer Steuerungen) */
	pollingEnabled: boolean;
	/** Aktuelle Erreichbarkeit der Schnittstelle */
	available: boolean;
	/** Erkannte Protokollgeneration (`'legacy'` = `0..23`, `'shi'` = `10000+`) */
	protocolVersion: 'legacy' | 'shi';
	/** Ziel-Host */
	host: string;
	/** Ziel-Port */
	port: number;
	/** Anzahl wartender + aktiver Operationen in der seriellen Queue */
	queueDepth: number;
	/** Anzahl aktuell ausgeführter Operationen (`0` oder `1`) */
	inFlight: number;
	/** Anzahl aufeinanderfolgender Verbindungs-/Prüffehler */
	consecutiveFailures: number;
	/** Frühester Zeitpunkt für den nächsten automatischen Re-Check in Unix-ms (`0` = sofort) */
	nextRetryAt: number;
	/** Zeitpunkt der letzten erfolgreichen Modbus-Operation in Unix-ms oder null */
	lastSuccessAt: number | null;
	/** Zeitpunkt des letzten Modbus-Fehlers in Unix-ms oder null */
	lastErrorAt: number | null;
	/** Letzte Fehlermeldung oder null */
	lastError: string | null;
	/** Gibt an, ob der Manager für den Shutdown gesperrt wurde */
	shuttingDown: boolean;
	/** Offener Recovery-Zustand nach fehlgeschlagener SHI-Transaktion */
	recovery: ModbusRecoveryState;
	/** Aktualisierungszeitpunkt dieses Snapshots in Unix-ms */
	updatedAt: number;
}

/** Einzelner Schritt einer transaktionalen Mehrregister-SHI-Schreibfolge. */
interface ShiWriteStep {
	/** Ziel-Holding-Register (`10000+`) */
	register: number;
	/** Zu schreibender Wire-Wert (`0..65535`) */
	wireValue: number;
	/** Gesicherter vorheriger Rohwert für Rollback (oder `undefined`, falls nicht lesbar) */
	previousWireValue?: number;
	/** Optionaler sicherer Fallback-Rollback-Wert (z. B. `0` für Mode-Register `10000`/`10005`), falls Vorher-Read scheiterte */
	fallbackRollbackWireValue?: number;
	/** Lesbare Beschreibung für Diagnose und Logs */
	label: string;
}

/**
 * Erstellt einen leeren, fehlerfreien Recovery-Zustand.
 *
 * @returns Initialisierter `ModbusRecoveryState`.
 */
function createCleanRecoveryState(): ModbusRecoveryState {
	return {
		required: false,
		operation: null,
		modifiedRegisters: [],
		rollbackAttempted: false,
		rollbackSucceeded: true,
		rollbackErrors: [],
		since: null,
		reason: null,
	};
}

/**
 * Konvertiert einen 16-Bit-Rohwert (`0..65535`) in einen vorzeichenbehafteten `Int16`-Wert (`-32768..32767`).
 *
 * @param raw - Roher Registerwert (`0..65535`).
 * @returns Vorzeichenbehafteter 16-Bit-Wert.
 */
function toSignedInt16(raw: number): number {
	return raw > 32767 ? raw - 65536 : raw;
}

/**
 * Prüft, ob ein vorzeichenbehafteter 16-Bit-SHI-Rohwert (`INT16`) den Sentinel „nicht verfügbar“ (`0x7FFF`) darstellt.
 * `0xFFFF` bleibt zulässig, da es im Zweierkomplement `-1` (z. B. `-0,1 °C` / `-0,1 K`) entspricht.
 *
 * @param raw - Roher 16-Bit-Registerwert (`0..65535`).
 * @returns true, falls kein gültiger Messwert vorliegt.
 */
function isShiUnavailableSigned16(raw: number | undefined): boolean {
	return typeof raw !== 'number' || raw === 0x7fff;
}

/**
 * Prüft, ob ein vorzeichenloser 16-Bit-SHI-Rohwert (`UINT16` / Bitmaske) den Sentinel „nicht verfügbar“ (`0x7FFF` / `0xFFFF`) darstellt.
 *
 * @param raw - Roher 16-Bit-Registerwert (`0..65535`).
 * @returns true, falls kein gültiger Wert vorliegt.
 */
function isShiUnavailableUnsigned16(raw: number | undefined): boolean {
	return typeof raw !== 'number' || raw === 0x7fff || raw === 0xffff;
}

/**
 * Dekodiert zwei aufeinanderfolgende 16-Bit-SHI-Register (Big-Endian: High-Word zuerst) als vorzeichenbehafteten `INT32`-Wert.
 * Filtert bekannte „kein Wert“-Sentinels (`0x7FFFFFFF`, `0x7FFF/0x7FFF`, `0xFFFF/0xFFFF`, `0x8000/0x0000`)
 * sowie optional negative Werte (z. B. für Energiezähler) sauber heraus.
 *
 * @param highWord - Erstes 16-Bit-Register (Basisadresse).
 * @param lowWord - Zweites 16-Bit-Register (Basisadresse + 1).
 * @param nonNegativeOnly - Optional: lehnt negative Werte ab (Standard: `false`).
 * @returns Dekodierter `INT32`-Wert oder `null` bei ungültigem/nicht verfügbarem Wert.
 */
export function decodeShiInt32(
	highWord: number | undefined,
	lowWord: number | undefined,
	nonNegativeOnly = false,
): number | null {
	if (typeof highWord !== 'number' || typeof lowWord !== 'number') {
		return null;
	}
	const hi = highWord & 0xffff;
	const lo = lowWord & 0xffff;

	if (
		(hi === 0x7fff && lo === 0xffff) ||
		(hi === 0x7fff && lo === 0x7fff) ||
		(hi === 0xffff && lo === 0xffff) ||
		(hi === 0x8000 && lo === 0x0000)
	) {
		return null;
	}

	const combined = (hi << 16) | lo;
	if (nonNegativeOnly && combined < 0) {
		return null;
	}
	return combined;
}

/**
 * Prüft, ob ein Modbus-Fehler auf eine unterbrochene Verbindung oder ein Timeout hindeutet
 * (im Gegensatz zu einzelnen nicht unterstützten Registern wie Illegal Data Address).
 *
 * @param err - Der aufgetretene Fehler.
 * @returns true bei TCP-/Socket-/Timeout-Verbindungsfehlern.
 */
function isModbusConnectionError(err: unknown): boolean {
	if (!err) {
		return false;
	}
	const record = err as { code?: unknown; errno?: unknown; message?: unknown };
	const code = typeof record.code === 'string' ? record.code.toUpperCase() : '';
	if (
		code === 'ECONNREFUSED' ||
		code === 'ECONNRESET' ||
		code === 'EHOSTUNREACH' ||
		code === 'ENETUNREACH' ||
		code === 'ETIMEDOUT' ||
		code === 'EPIPE' ||
		code === 'ECONNABORTED'
	) {
		return true;
	}
	const msg =
		err instanceof Error
			? err.message
			: typeof record.message === 'string'
				? record.message
				: typeof err === 'string'
					? err
					: '';
	return /timed out|timeout|port not open|client not open|econnrefused|econnreset|ehostunreach|enetunreach|epipe|socket.*closed|connection.*lost|connect/i.test(
		msg,
	);
}

/**
 * Parst eine Konfigurationszahl fehlertolerant (inkl. deutschem Komma) ohne `any`.
 *
 * @param raw - Roher Konfigurationswert.
 * @param fallback - Standardwert bei ungültiger Eingabe.
 * @returns Geparste Zahl oder Fallback.
 */
function parseConfigNumber(raw: unknown, fallback: number): number {
	if (typeof raw === 'number' && Number.isFinite(raw)) {
		return raw;
	}
	if (typeof raw === 'string' && raw.trim() !== '') {
		const parsed = parseFloat(raw.trim().replace(',', '.'));
		if (Number.isFinite(parsed)) {
			return parsed;
		}
	}
	return fallback;
}

/**
 * Manager class to handle volatile Modbus TCP read and write operations (Legacy `0..23` and V3.9x SHI `10000+`)
 * with transactional SHI writes + rollback (B03), direct SHI holding & input register pass-through (incl. 32-bit counters),
 * strict coil validation, watchdog-aware polling control, diagnostics, and shutdown cancellation.
 */
export class ModbusManager {
	/** Indicates whether the Modbus interface on the heat pump is reachable */
	public isAvailable = false;
	/** Erkannte Modbus-Generation (`'legacy'` = `0..23`, `'shi'` = `10000+` ab V3.90) */
	public protocolVersion: 'legacy' | 'shi' = 'legacy';
	private adapter: LuxtronikAdapter;
	private host: string;
	private port: number;
	private unitId: number;
	private baseRecheckBackoffMs: number;
	private maxRecheckBackoffMs: number;
	private operationDeadlineMs: number;
	private consecutiveCheckFailures = 0;
	private nextAvailabilityCheckTs = 0;
	private lastSuccessAt: number | null = null;
	private lastErrorAt: number | null = null;
	private lastError: string | null = null;
	private queueDepth = 0;
	private inFlight = 0;
	private isShuttingDown = false;
	private recoveryState: ModbusRecoveryState = createCleanRecoveryState();
	private lastPublishedDiagFingerprint = '';
	/** Promise-Queue zur Vermeidung gleichzeitiger Socket-Zugriffe auf Port 502 */
	private operationQueue: Promise<void> = Promise.resolve();
	/** Aktive ModbusRTU-Clients für gezieltes Schließen bei Shutdown oder Deadline */
	private activeClients = new Set<ModbusRTU>();
	/** Wartende Operationen in der Queue für sofortigen Abbruch bei Shutdown */
	private pendingRejectors = new Set<(err: Error) => void>();

	/**
	 * Initializes the Modbus manager with the adapter configuration.
	 *
	 * @param adapter - The ioBroker adapter instance.
	 */
	constructor(adapter: LuxtronikAdapter) {
		this.adapter = adapter;
		const cfg = adapter.config as Record<string, unknown>;
		const rawHost = typeof adapter.config.host === 'string' ? adapter.config.host.trim() : '';
		this.host = rawHost || '127.0.0.1';

		const parsedPort = Number(adapter.config.modbus_port);
		this.port = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : 502;

		const parsedUnitId = Number(cfg.modbus_unit_id);
		this.unitId = Number.isInteger(parsedUnitId) && parsedUnitId >= 0 && parsedUnitId <= 247 ? parsedUnitId : 1;

		const rawBaseBackoff = Number(cfg.modbus_recheck_backoff_ms);
		this.baseRecheckBackoffMs =
			Number.isFinite(rawBaseBackoff) && rawBaseBackoff >= 10 && rawBaseBackoff <= DEFAULT_MAX_RECHECK_BACKOFF_MS
				? Math.round(rawBaseBackoff)
				: DEFAULT_RECHECK_BACKOFF_MS;

		const rawMaxBackoff = Number(cfg.modbus_max_recheck_backoff_ms);
		this.maxRecheckBackoffMs =
			Number.isFinite(rawMaxBackoff) && rawMaxBackoff >= this.baseRecheckBackoffMs
				? Math.round(rawMaxBackoff)
				: Math.max(this.baseRecheckBackoffMs, DEFAULT_MAX_RECHECK_BACKOFF_MS);

		const rawDeadline = Number(cfg.modbus_operation_deadline_ms);
		this.operationDeadlineMs =
			Number.isFinite(rawDeadline) && rawDeadline >= 500 && rawDeadline <= 60_000
				? Math.round(rawDeadline)
				: DEFAULT_OPERATION_DEADLINE_MS;
	}

	/**
	 * Prüft, ob zyklisches Modbus-Polling erlaubt und mindestens ein Modbus-Register aktiviert ist.
	 * Verhindert unnötige TCP-Verbindungen auf Port 502 und schützt den 10-Minuten-SHI-Watchdog
	 * externer Energiemanager (z. B. evcc, eigene Skripte).
	 *
	 * @returns true, wenn mindestens ein Modbus-Register zyklisch gelesen werden soll.
	 */
	private hasAnyPollingRegisterEnabled(): boolean {
		const cfg = this.adapter.config as Record<string, unknown>;
		if (cfg.modbus_poll_enabled === false) {
			return false;
		}
		return Object.entries(cfg).some(([key, val]) => key.startsWith('sync_modbus_') && val === true);
	}

	/**
	 * Liefert den frühesten Zeitstempel (Unix-ms) für den nächsten automatischen Verfügbarkeitstest.
	 *
	 * @returns Zeitstempel in ms (`0` = sofort prüfbar).
	 */
	public getNextAvailabilityCheckTs(): number {
		return this.nextAvailabilityCheckTs;
	}

	/**
	 * Liefert eine Kopie des aktuellen Recovery-Zustands (z. B. nach fehlgeschlagener SHI-Rücknahme).
	 *
	 * @returns Kopie von `ModbusRecoveryState`.
	 */
	public getRecoveryState(): ModbusRecoveryState {
		return {
			...this.recoveryState,
			modifiedRegisters: [...this.recoveryState.modifiedRegisters],
			rollbackErrors: [...this.recoveryState.rollbackErrors],
		};
	}

	/**
	 * Setzt einen offenen Recovery-Zustand explizit zurück (z. B. nach manueller Bestätigung oder erfolgreichem Folge-Write).
	 */
	public clearRecoveryState(): void {
		this.recoveryState = createCleanRecoveryState();
		void this.publishDiagnostics();
	}

	/**
	 * Liefert einen vollständigen Diagnose-Snapshot über Verfügbarkeit, Rückstau, Fehler, Retry und Recovery.
	 *
	 * @returns Aktueller `ModbusDiagnosticsSnapshot`.
	 */
	public getDiagnostics(): ModbusDiagnosticsSnapshot {
		const cfg = this.adapter.config as Record<string, unknown>;
		return {
			enabled: Boolean(this.adapter.config.modbus_active),
			pollingEnabled: cfg.modbus_poll_enabled !== false,
			available: this.isAvailable,
			protocolVersion: this.protocolVersion,
			host: this.host,
			port: this.port,
			queueDepth: this.queueDepth,
			inFlight: this.inFlight,
			consecutiveFailures: this.consecutiveCheckFailures,
			nextRetryAt: this.nextAvailabilityCheckTs,
			lastSuccessAt: this.lastSuccessAt,
			lastErrorAt: this.lastErrorAt,
			lastError: this.lastError,
			shuttingDown: this.isShuttingDown,
			recovery: this.getRecoveryState(),
			updatedAt: Date.now(),
		};
	}

	/**
	 * Bricht alle wartenden Modbus-Operationen in der Queue und aktive Client-Verbindungen sofort ab (Shutdown).
	 */
	public abortPendingOperations(): void {
		this.isShuttingDown = true;

		const abortErr = new Error('[Modbus] Operation aborted due to adapter shutdown.');
		if (this.pendingRejectors.size > 0) {
			const rejectors = Array.from(this.pendingRejectors);
			this.pendingRejectors.clear();
			for (const rejectFn of rejectors) {
				try {
					rejectFn(abortErr);
				} catch {
					// Bereits abgewickelt
				}
			}
		}

		for (const client of this.activeClients) {
			try {
				client.close(() => {
					/* ignore callback */
				});
			} catch {
				/* ignore close errors */
			}
		}
		this.activeClients.clear();
	}

	/**
	 * Hebt eine vorherige Shutdown-Sperre beim Adapterstart wieder auf.
	 */
	public resetShutdownState(): void {
		this.isShuttingDown = false;
	}

	/**
	 * Publiziert den aktuellen Modbus-Diagnose-Snapshot best-effort in `Information.12_SystemInfo.modbus_status_json`,
	 * sofern sich relevante Felder geändert haben.
	 */
	private async publishDiagnostics(): Promise<void> {
		if (this.isShuttingDown || typeof this.adapter.setStateChangedAsync !== 'function') {
			return;
		}
		const snapshot = this.getDiagnostics();
		const { updatedAt: _ignoredTs, ...stablePayload } = snapshot;
		const fingerprint = JSON.stringify(stablePayload);
		if (fingerprint === this.lastPublishedDiagFingerprint) {
			return;
		}
		this.lastPublishedDiagFingerprint = fingerprint;

		try {
			if (typeof this.adapter.setObjectNotExistsAsync === 'function') {
				await this.adapter.setObjectNotExistsAsync(MODBUS_STATUS_STATE_ID, {
					type: 'state',
					common: {
						name: {
							en: 'Modbus TCP diagnostics & recovery status (JSON)',
							de: 'Modbus TCP Diagnose- & Recovery-Status (JSON)',
						},
						type: 'string',
						role: 'json',
						read: true,
						write: false,
					},
					native: {},
				});
			}
			await this.adapter.setStateChangedAsync(MODBUS_STATUS_STATE_ID, {
				val: JSON.stringify(snapshot),
				ack: true,
			});
		} catch {
			// Diagnose-State ist best-effort und darf Modbus-Operationen nie blockieren
		}
	}

	/**
	 * Markiert die Modbus-Schnittstelle konsistent als nicht erreichbar und plant den nächsten
	 * Verfügbarkeitstest mit begrenztem exponentiellem Backoff ein.
	 *
	 * @param reason - Fehlerbeschreibung für die Protokollierung.
	 * @param logAsWarn - Protokolliert den Übergang auf `warn`-Level (Standard: true bei Zustandswechsel).
	 */
	private markUnavailable(reason: string, logAsWarn?: boolean): void {
		const wasAvailable = this.isAvailable;
		this.isAvailable = false;
		this.consecutiveCheckFailures += 1;
		this.lastError = reason;
		this.lastErrorAt = Date.now();

		const exponent = Math.min(this.consecutiveCheckFailures - 1, 5);
		const backoffMs = Math.min(this.maxRecheckBackoffMs, this.baseRecheckBackoffMs * Math.pow(2, exponent));
		this.nextAvailabilityCheckTs = Date.now() + backoffMs;

		const shouldWarn = logAsWarn ?? wasAvailable;
		writeLog(
			`[Modbus] Schnittstelle nicht erreichbar (${reason}). Nächster Verfügbarkeitstest in ${Math.round(backoffMs / 1000)}s.`,
			shouldWarn ? 'warn' : 'debug',
			this.adapter,
		);
		void this.publishDiagnostics();
	}

	/**
	 * Markiert die Modbus-Schnittstelle nach erfolgreicher Kommunikation wieder als verfügbar
	 * und setzt den Backoff-Zähler zurück.
	 */
	private markAvailable(): void {
		this.isAvailable = true;
		this.consecutiveCheckFailures = 0;
		this.nextAvailabilityCheckTs = 0;
		this.lastSuccessAt = Date.now();
		this.lastError = null;
		void this.publishDiagnostics();
	}

	/**
	 * Begrenzt eine laufende Modbus-Operation zusätzlich mit einer harten Deadline über `adapter.setTimeout()`,
	 * damit hängende Socket-/Bibliotheks-Promises die serielle Queue nicht dauerhaft blockieren.
	 *
	 * @param task - Auszuführende Operation.
	 * @param client - Zugehöriger `ModbusRTU`-Client (wird bei Deadline geschlossen).
	 * @param label - Beschreibung für Fehlermeldungen.
	 * @param deadlineMs - Maximale Laufzeit in ms.
	 * @returns Ergebnis der Operation.
	 */
	private async withOperationDeadline<T>(
		task: () => Promise<T>,
		client: ModbusRTU,
		label: string,
		deadlineMs = this.operationDeadlineMs,
	): Promise<T> {
		const abortSignalWithTimeout = AbortSignal as typeof AbortSignal & {
			timeout?: (milliseconds: number) => AbortSignal;
		};

		return await new Promise<T>((resolve, reject) => {
			let settled = false;
			let timer: ioBroker.Timeout | undefined;
			let fallbackTimeoutSignal: AbortSignal | null = null;
			let onFallbackTimeout: (() => void) | null = null;

			const cleanup = (): void => {
				if (timer !== undefined && typeof this.adapter.clearTimeout === 'function') {
					this.adapter.clearTimeout(timer);
					timer = undefined;
				}
				if (fallbackTimeoutSignal !== null && onFallbackTimeout !== null) {
					fallbackTimeoutSignal.removeEventListener('abort', onFallbackTimeout);
					fallbackTimeoutSignal = null;
					onFallbackTimeout = null;
				}
			};

			const settleResolve = (val: T): void => {
				if (!settled) {
					settled = true;
					cleanup();
					resolve(val);
				}
			};
			const settleReject = (err: unknown): void => {
				if (!settled) {
					settled = true;
					cleanup();
					reject(err instanceof Error ? err : new Error(String(err)));
				}
			};

			const onDeadline = (): void => {
				try {
					client.close(() => {
						/* ignore callback */
					});
				} catch {
					/* ignore close errors */
				}
				settleReject(new Error(`[Modbus] ${label} exceeded deadline of ${deadlineMs} ms`));
			};

			if (typeof this.adapter.setTimeout === 'function') {
				timer = this.adapter.setTimeout(onDeadline, deadlineMs);
			}
			if (timer === undefined && typeof abortSignalWithTimeout.timeout === 'function') {
				fallbackTimeoutSignal = abortSignalWithTimeout.timeout(deadlineMs);
				onFallbackTimeout = onDeadline;
				fallbackTimeoutSignal.addEventListener('abort', onFallbackTimeout, { once: true });
			}

			try {
				task().then(settleResolve, settleReject);
			} catch (err: unknown) {
				settleReject(err);
			}
		});
	}

	/**
	 * Reiht eine Modbus-Operation in die serielle Warteschlange ein, verfolgt den Rückstau (`queueDepth`)
	 * und bricht wartende Aufgaben sofort ab, sobald `abortPendingOperations()` ausgelöst wird.
	 *
	 * @param task - Die auszuführende asynchrone Funktion.
	 * @returns Das Ergebnis der ausgeführten Funktion.
	 */
	private enqueue<T>(task: () => Promise<T>): Promise<T> {
		if (this.isShuttingDown) {
			return Promise.reject(new Error('[Modbus] Operation aborted: manager is shutting down.'));
		}

		this.queueDepth += 1;

		return new Promise<T>((resolve, reject) => {
			let settled = false;
			let started = false;
			let abortQueued: ((err: Error) => void) | null = null;

			const finishResolve = (val: T): void => {
				if (settled) {
					return;
				}
				settled = true;
				if (abortQueued) {
					this.pendingRejectors.delete(abortQueued);
				}
				resolve(val);
			};

			const finishReject = (err: Error): void => {
				if (settled) {
					return;
				}
				settled = true;
				if (abortQueued) {
					this.pendingRejectors.delete(abortQueued);
				}
				reject(err);
			};

			abortQueued = (err: Error): void => {
				if (!started) {
					this.queueDepth = Math.max(0, this.queueDepth - 1);
					finishReject(err);
				}
			};

			this.pendingRejectors.add(abortQueued);

			const runTask = async (): Promise<void> => {
				if (settled) {
					return;
				}
				started = true;
				if (abortQueued) {
					this.pendingRejectors.delete(abortQueued);
				}

				if (this.isShuttingDown) {
					this.queueDepth = Math.max(0, this.queueDepth - 1);
					finishReject(new Error('[Modbus] Operation aborted due to adapter shutdown.'));
					return;
				}

				this.inFlight += 1;
				try {
					const res = await task();
					finishResolve(res);
				} catch (err: unknown) {
					finishReject(err instanceof Error ? err : new Error(String(err)));
				} finally {
					this.inFlight = Math.max(0, this.inFlight - 1);
					this.queueDepth = Math.max(0, this.queueDepth - 1);
				}
			};

			this.operationQueue = this.operationQueue.then(runTask, runTask);
		});
	}

	/**
	 * Schließt den Modbus-Client sicher und wartet kurz, damit die Hardware den Port freigibt.
	 *
	 * @param client - Die geöffnete `ModbusRTU`-Instanz.
	 */
	private async safeClose(client: ModbusRTU): Promise<void> {
		this.activeClients.delete(client);
		const wasOpen = client.isOpen;
		try {
			client.close(() => {
				/* ignore callback */
			});
		} catch {
			/* ignore close errors */
		}
		if (wasOpen && !this.isShuttingDown) {
			await delayWithStatus(this.adapter, 50);
		}
	}

	/**
	 * Liest ein einzelnes Holding-Register best-effort als Wire-Wert (`0..65535`) für Pre-Write-Snapshots.
	 *
	 * @param client - Verbundener `ModbusRTU`-Client.
	 * @param register - Zu lesende Holding-Register-Adresse.
	 * @returns Rohwert (`0..65535`) oder `undefined`, falls nicht lesbar.
	 */
	private async tryReadHoldingWireValue(client: ModbusRTU, register: number): Promise<number | undefined> {
		try {
			const res = await client.readHoldingRegisters(register, 1);
			const raw = res?.data?.[0];
			if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= 65535) {
				return raw;
			}
			return undefined;
		} catch {
			return undefined;
		}
	}

	/**
	 * Führt eine mehrstufige SHI-Register-Sequenz transaktional aus (B03-Fix):
	 * - Schreibt Zielwerte VOR der Aktivierung von Mode-Registern (`10000`/`10005`).
	 * - Stellt bei jedem Teilfehler bereits geschriebene Register in umgekehrter Reihenfolge wieder her.
	 * - Markiert unbestätigte Eingriffe (fehlgeschlagener Rollback) dauerhaft im `recoveryState`.
	 *
	 * @param client - Verbundener `ModbusRTU`-Client.
	 * @param operationLabel - Beschreibung der Transaktion für Logs und Recovery-Diagnose.
	 * @param steps - Geordnete Liste der auszuführenden SHI-Schreibschritte.
	 */
	private async executeShiTransaction(
		client: ModbusRTU,
		operationLabel: string,
		steps: ShiWriteStep[],
	): Promise<void> {
		const appliedSteps: ShiWriteStep[] = [];

		for (const step of steps) {
			if (this.isShuttingDown) {
				throw new Error(`[Modbus SHI] ${operationLabel} aborted due to adapter shutdown.`);
			}
			try {
				await client.writeRegister(step.register, step.wireValue);
				appliedSteps.push(step);
			} catch (stepErr: unknown) {
				const stepMsg = stepErr instanceof Error ? stepErr.message : String(stepErr);
				writeLog(
					`[Modbus SHI] Step '${step.label}' (register ${step.register}=${step.wireValue}) failed during ${operationLabel}: ${stepMsg}`,
					'error',
					this.adapter,
				);

				if (appliedSteps.length > 0) {
					const rollbackErrors: string[] = [];
					const modifiedRegs = appliedSteps.map(s => s.register);
					let rollbackAttempted = false;

					for (let i = appliedSteps.length - 1; i >= 0; i--) {
						const prev = appliedSteps[i];
						const restoreVal =
							prev.previousWireValue !== undefined
								? prev.previousWireValue
								: prev.fallbackRollbackWireValue;
						if (restoreVal === undefined) {
							rollbackErrors.push(
								`register ${prev.register} (${prev.label}): no saved previous value for rollback`,
							);
							continue;
						}
						rollbackAttempted = true;
						try {
							await client.writeRegister(prev.register, restoreVal);
							writeLog(
								`[Modbus SHI] Rolled back register ${prev.register} (${prev.label}) to ${restoreVal}.`,
								'warn',
								this.adapter,
							);
						} catch (rbErr: unknown) {
							const rbMsg = rbErr instanceof Error ? rbErr.message : String(rbErr);
							rollbackErrors.push(`register ${prev.register} (${prev.label}): ${rbMsg}`);
							writeLog(
								`[Modbus SHI] Rollback FAILED for register ${prev.register} (${prev.label}) -> ${restoreVal}: ${rbMsg}`,
								'error',
								this.adapter,
							);
						}
					}

					if (rollbackErrors.length > 0) {
						this.recoveryState = {
							required: true,
							operation: operationLabel,
							modifiedRegisters: modifiedRegs,
							rollbackAttempted,
							rollbackSucceeded: false,
							rollbackErrors,
							since: Date.now(),
							reason: `${operationLabel} failed at register ${step.register} (${stepMsg}) and rollback was incomplete.`,
						};
						this.lastError = this.recoveryState.reason;
						this.lastErrorAt = Date.now();
						void this.publishDiagnostics();
					} else {
						writeLog(
							`[Modbus SHI] Partial failure during ${operationLabel} cleanly rolled back (${modifiedRegs.join(', ')}).`,
							'warn',
							this.adapter,
						);
					}
				}

				throw stepErr instanceof Error ? stepErr : new Error(stepMsg);
			}
		}

		// Vollständig bestätigte Transaktion bereinigt einen eventuell früheren offenen Recovery-Zustand
		if (this.recoveryState.required) {
			this.recoveryState = createCleanRecoveryState();
		}
	}

	/**
	 * Validiert Registeradresse und Schreibwert strikt vor einem Modbus-Schreibvorgang.
	 * Coils akzeptieren ausschließlich `boolean` oder exakt numerisch `0` / `1` (keine beliebige Truthiness).
	 *
	 * @param register - Die Ziel-Registeradresse (`0..65535`).
	 * @param value - Der zu schreibende Wert.
	 * @param isCoil - Ob ein Coil (`boolean`/`0`/`1`) oder ein Holding-Register geschrieben wird.
	 * @param isUnsigned - Erlaubt `UINT16` (`0..65535`) statt `INT16` (`-32768..32767`) für Holding-Register.
	 * @returns Validierte Daten für den Transfer.
	 */
	private validateWriteInput(
		register: number,
		value: number | boolean,
		isCoil: boolean,
		isUnsigned = false,
	): { rounded: number; wireValue: number; coilVal: boolean } {
		if (!Number.isInteger(register) || register < 0 || register > 65535) {
			throw new Error(`[Modbus] Invalid register address: ${String(register)}`);
		}

		if (isCoil) {
			if (typeof value === 'boolean') {
				return { rounded: value ? 1 : 0, wireValue: value ? 1 : 0, coilVal: value };
			}
			if (typeof value === 'number' && (value === 0 || value === 1)) {
				const coilVal = value === 1;
				return { rounded: value, wireValue: value, coilVal };
			}
			throw new Error(
				`[Modbus] Invalid coil value (${String(value)}) for coil ${register}: only boolean or 0/1 allowed.`,
			);
		}

		if (typeof value !== 'number' || !Number.isFinite(value)) {
			throw new Error(`[Modbus] Refusing to write non-finite value (${String(value)}) to register ${register}`);
		}

		const rounded = Math.round(value);
		if (isUnsigned) {
			if (rounded < UINT16_MIN || rounded > UINT16_MAX) {
				throw new Error(
					`[Modbus] Value ${rounded} for unsigned register ${register} exceeds UInt16 bounds (${UINT16_MIN}..${UINT16_MAX})`,
				);
			}
			return { rounded, wireValue: rounded, coilVal: rounded !== 0 };
		}

		if (rounded < INT16_MIN || rounded > INT16_MAX) {
			throw new Error(
				`[Modbus] Value ${rounded} for register ${register} exceeds Int16 bounds (${INT16_MIN}..${INT16_MAX})`,
			);
		}

		const wireValue = rounded < 0 ? 65536 + rounded : rounded;
		return { rounded, wireValue, coilVal: rounded !== 0 };
	}

	/**
	 * Stellt bei aktiviertem Modbus mit begrenztem Backoff sicher, ob die Schnittstelle wieder erreichbar ist.
	 *
	 * @returns true, wenn Modbus aktuell oder nach erneutem Check verfügbar ist.
	 */
	public async ensureAvailability(): Promise<boolean> {
		if (!this.adapter.config.modbus_active || this.isShuttingDown) {
			return false;
		}
		if (this.isAvailable) {
			return true;
		}
		if (Date.now() < this.nextAvailabilityCheckTs) {
			return false;
		}
		return this.checkAvailability();
	}

	/**
	 * Prüft direkt (unabhängig vom Backoff), ob das neue V3.9x SHI (`10000+`) oder das klassische Modbus (`0..23`) aktiv ist.
	 *
	 * @returns true, wenn ein unterstütztes Modbus-Protokoll erkannt wurde.
	 */
	public async checkAvailability(): Promise<boolean> {
		if (!this.adapter.config.modbus_active || this.isShuttingDown) {
			return false;
		}

		return this.enqueue(async () => {
			const client = new ModbusRTU();
			this.activeClients.add(client);
			try {
				return await this.withOperationDeadline(
					async () => {
						client.setTimeout(2000);
						await client.connectTCP(this.host, { port: this.port });
						client.setID(this.unitId);

						// 1. Test auf V3.9x SHI-Protokoll (Holding 10000 = Heating SHI mode / Input 10400 = Firmware Major)
						try {
							await client.readHoldingRegisters(10000, 1);
							const recovered = this.consecutiveCheckFailures > 0;
							this.protocolVersion = 'shi';
							this.markAvailable();

							let fwInfo = '';
							try {
								const fwRes = await client.readInputRegisters(10400, 3);
								fwInfo = ` (SHI Firmware V${fwRes.data[0]}.${fwRes.data[1]}.${fwRes.data[2]})`;
							} catch {
								/* ignore optional fw read */
							}

							writeLog(
								`[Modbus] ${recovered ? 'Verbindung wiederhergestellt' : 'Pre-Check erfolgreich'} auf Port ${this.port}! Modernes V3.9x Smart Home Interface (Register 10000+) erkannt${fwInfo}.`,
								'info',
								this.adapter,
							);
							return true;
						} catch {
							// Kein SHI auf 10000 -> prüfe klassisches Mapping (0..23)
						}

						// 2. Test auf klassische Register (0..23)
						const legacyProbes = [1, 0, 2, 5, 7, 8, 15, 16, 23];
						for (const reg of legacyProbes) {
							try {
								await client.readHoldingRegisters(reg, 1);
								const recovered = this.consecutiveCheckFailures > 0;
								this.protocolVersion = 'legacy';
								this.markAvailable();
								writeLog(
									`[Modbus] ${recovered ? 'Verbindung wiederhergestellt' : 'Pre-Check erfolgreich'} auf Port ${this.port}! Klassisches Register-Mapping (0..23) erkannt.`,
									'info',
									this.adapter,
								);
								return true;
							} catch {
								// Nächstes Register testen
							}
						}

						this.markUnavailable(
							`Port ${this.port} erreichbar, aber weder SHI (10000+) noch klassische Register (0..23) antworten`,
							this.consecutiveCheckFailures === 0,
						);
						return false;
					},
					client,
					'Availability check',
				);
			} catch (err: unknown) {
				const msg = err instanceof Error ? err.message : String(err);
				this.markUnavailable(msg, this.consecutiveCheckFailures === 0);
				return false;
			} finally {
				await this.safeClose(client);
			}
		});
	}

	/**
	 * Liest die ZIP-Anforderung per Modbus zurück (`Holding 10070` im SHI-Modus, `Coil 7` im Legacy-Modus),
	 * damit `zipManager.ts` nach dem Einschalten verifizieren kann, ob die Wärmepumpe den Befehl angenommen
	 * oder (z. B. wegen einer aktiven Pausenzeit) selbstständig auf `0` zurückgesetzt hat.
	 *
	 * @returns `true` (Anforderung aktiv), `false` (von WP zurückgesetzt/aus) oder `null` bei Lesefehler.
	 */
	public async readZipRequestFeedback(): Promise<boolean | null> {
		if (!this.isAvailable || this.isShuttingDown) {
			return null;
		}

		return this.enqueue(async () => {
			if (!this.isAvailable || this.isShuttingDown) {
				return null;
			}
			const client = new ModbusRTU();
			this.activeClients.add(client);
			try {
				return await this.withOperationDeadline(
					async () => {
						client.setTimeout(2000);
						await client.connectTCP(this.host, { port: this.port });
						client.setID(this.unitId);

						if (this.protocolVersion === 'shi') {
							const res = await client.readHoldingRegisters(10070, 1);
							const raw = res?.data?.[0];
							if (typeof raw !== 'number' || raw === 0x7fff) {
								return null;
							}
							this.markAvailable();
							return raw === 1;
						}

						const res = await client.readCoils(7, 1);
						this.markAvailable();
						return Boolean(res?.data?.[0]);
					},
					client,
					'ZIP read-back verification',
				);
			} catch (err: unknown) {
				if (this.adapter.isDebugLogActive) {
					const msg = err instanceof Error ? err.message : String(err);
					writeLog(`[Modbus] ZIP read-back verification failed: ${msg}`, 'debug', this.adapter);
				}
				return null;
			} finally {
				await this.safeClose(client);
			}
		});
	}

	/**
	 * Liest die aktivierten Register passend zur Protokoll-Version (`'legacy'` oder `'shi'`) aus
	 * und legt sie auf `holdings[reg]`, `coils[reg]` sowie (im SHI-Modus) getrennt auf
	 * `shiHoldings[shiReg]` (FC03) und `shiInputs[shiReg]` (FC04) ab.
	 * Überspringt den TCP-Verbindungsaufbau komplett, falls Polling deaktiviert oder kein Register angehakt ist.
	 *
	 * @returns Ausgelesene Registerwerte oder null bei deaktiviertem Polling/Nichtverfügbarkeit/Verbindungsfehler.
	 */
	public async readAllRegisters(): Promise<ModbusReadResult | null> {
		if (!this.adapter.config.modbus_active || this.isShuttingDown) {
			return null;
		}
		if (!this.hasAnyPollingRegisterEnabled()) {
			return null;
		}
		if (!this.isAvailable) {
			const recovered = await this.ensureAvailability();
			if (!recovered) {
				return null;
			}
		}

		return this.enqueue(async () => {
			if (!this.isAvailable || this.isShuttingDown) {
				return null;
			}

			const client = new ModbusRTU();
			this.activeClients.add(client);
			try {
				return await this.withOperationDeadline(
					async () => {
						client.setTimeout(2500);
						await client.connectTCP(this.host, { port: this.port });
						client.setID(this.unitId);

						const config = this.adapter.config as Record<string, unknown>;
						const holdings = new Array<number>(24);
						const coils = new Array<boolean>(14);
						const shiHoldings: Record<number, number> = {};
						const shiInputs: Record<number, number> = {};

						let attemptedReads = 0;
						let successfulReads = 0;
						let lastConnectionErr = '';

						const recordReadError = (err: unknown): void => {
							if (isModbusConnectionError(err)) {
								lastConnectionErr = err instanceof Error ? err.message : String(err);
							}
						};

						if (this.protocolVersion === 'shi') {
							// 1. Außentemperatur (Input 10108)
							if (config.sync_modbus_holding_0 === true) {
								attemptedReads++;
								try {
									const res = await client.readInputRegisters(10108, 1);
									successfulReads++;
									const raw = res.data[0];
									if (!isShiUnavailableSigned16(raw)) {
										holdings[0] = toSignedInt16(raw);
									}
								} catch (regErr: unknown) {
									recordReadError(regErr);
									if (this.adapter.isDebugLogActive) {
										const msg = regErr instanceof Error ? regErr.message : String(regErr);
										writeLog(
											`[Modbus SHI] Register 10108 nicht lesbar: ${msg}`,
											'debug',
											this.adapter,
										);
									}
								}
							}

							// 2. Heizungs-Block (Holding 10000 = Mode, 10001 = Rücklauf-Soll, 10002 = Parallelverschiebung)
							const wantReturnSetpoint = config.sync_modbus_holding_2 === true;
							const wantHeatingOffset = config.sync_modbus_holding_23 === true;
							const wantShiHeatingMode = config.sync_modbus_shi_10000 === true;
							const wantShiHeatingSetpoint = config.sync_modbus_shi_10001 === true;
							const wantShiHeatingOffset = config.sync_modbus_shi_10002 === true;
							if (
								wantReturnSetpoint ||
								wantHeatingOffset ||
								wantShiHeatingMode ||
								wantShiHeatingSetpoint ||
								wantShiHeatingOffset
							) {
								attemptedReads++;
								try {
									const res = await client.readHoldingRegisters(10000, 3);
									successfulReads++;
									const mode = res.data[0];
									const rawSetpoint = res.data[1];
									const rawOffset = res.data[2];

									if (!isShiUnavailableUnsigned16(mode)) {
										shiHoldings[10000] = mode;
									}
									if (!isShiUnavailableUnsigned16(rawSetpoint)) {
										shiHoldings[10001] = rawSetpoint;
										if (wantReturnSetpoint && mode === 1) {
											holdings[2] = shiHoldings[10001];
										}
									}
									if (!isShiUnavailableSigned16(rawOffset)) {
										shiHoldings[10002] = toSignedInt16(rawOffset);
										if (wantHeatingOffset && mode === 2) {
											holdings[23] = shiHoldings[10002];
										}
									}
								} catch (regErr: unknown) {
									recordReadError(regErr);
									if (this.adapter.isDebugLogActive) {
										const msg = regErr instanceof Error ? regErr.message : String(regErr);
										writeLog(
											`[Modbus SHI] Heizungs-Block (10000..10002) nicht lesbar: ${msg}`,
											'debug',
											this.adapter,
										);
									}
								}
							}

							// 3. Warmwasser-Block (Holding 10005 = Mode, 10006 = Sollwert, 10007 = Offset)
							const wantDhwSetpoint = config.sync_modbus_holding_5 === true;
							const wantShiDhwMode = config.sync_modbus_shi_10005 === true;
							const wantShiDhwSetpoint = config.sync_modbus_shi_10006 === true;
							const wantShiDhwOffset = config.sync_modbus_shi_10007 === true;
							if (wantDhwSetpoint || wantShiDhwMode || wantShiDhwSetpoint || wantShiDhwOffset) {
								attemptedReads++;
								try {
									const count = wantShiDhwOffset ? 3 : 2;
									const res = await client.readHoldingRegisters(10005, count);
									successfulReads++;
									const mode = res.data[0];
									const rawSetpoint = res.data[1];
									const rawOffset = count >= 3 ? res.data[2] : undefined;

									if (!isShiUnavailableUnsigned16(mode)) {
										shiHoldings[10005] = mode;
									}
									if (!isShiUnavailableUnsigned16(rawSetpoint)) {
										shiHoldings[10006] = rawSetpoint;
										if (wantDhwSetpoint && mode === 1) {
											holdings[5] = shiHoldings[10006];
										}
									}
									if (rawOffset !== undefined && !isShiUnavailableSigned16(rawOffset)) {
										shiHoldings[10007] = toSignedInt16(rawOffset);
									}
								} catch (regErr: unknown) {
									recordReadError(regErr);
									if (this.adapter.isDebugLogActive) {
										const msg = regErr instanceof Error ? regErr.message : String(regErr);
										writeLog(
											`[Modbus SHI] Warmwasser-Block (10005..10007) nicht lesbar: ${msg}`,
											'debug',
											this.adapter,
										);
									}
								}
							}

							// 4. Kühlung Vorgaben Mischkreis 1 (Holding 10015 = Modus, 10016 = Sollwert, 10017 = Offset)
							const coolingMk1Holdings: Array<{ reg: number; cfgKey: string; signed: boolean }> = [
								{ reg: 10015, cfgKey: 'sync_modbus_shi_10015', signed: false },
								{ reg: 10016, cfgKey: 'sync_modbus_shi_10016', signed: false },
								{ reg: 10017, cfgKey: 'sync_modbus_shi_10017', signed: true },
							];
							const activeCoolingHoldings = coolingMk1Holdings.filter(
								item => config[item.cfgKey] === true,
							);
							if (activeCoolingHoldings.length > 0) {
								attemptedReads++;
								try {
									const res = await client.readHoldingRegisters(10015, 3);
									successfulReads++;
									for (const item of activeCoolingHoldings) {
										const raw = res.data[item.reg - 10015];
										if (item.signed) {
											if (!isShiUnavailableSigned16(raw)) {
												shiHoldings[item.reg] = toSignedInt16(raw);
											}
										} else if (!isShiUnavailableUnsigned16(raw)) {
											shiHoldings[item.reg] = raw;
										}
									}
								} catch (blockErr: unknown) {
									if (isModbusConnectionError(blockErr)) {
										recordReadError(blockErr);
									} else {
										// Fallback auf Einzel-Reads, falls eine Firmware nur Teile von 10015..10017 freigibt
										for (const item of activeCoolingHoldings) {
											attemptedReads++;
											try {
												const single = await client.readHoldingRegisters(item.reg, 1);
												successfulReads++;
												const raw = single.data[0];
												if (item.signed) {
													if (!isShiUnavailableSigned16(raw)) {
														shiHoldings[item.reg] = toSignedInt16(raw);
													}
												} else if (!isShiUnavailableUnsigned16(raw)) {
													shiHoldings[item.reg] = raw;
												}
											} catch (singleErr: unknown) {
												recordReadError(singleErr);
												if (this.adapter.isDebugLogActive) {
													const msg =
														singleErr instanceof Error
															? singleErr.message
															: String(singleErr);
													writeLog(
														`[Modbus SHI] Holding ${item.reg} nicht lesbar: ${msg}`,
														'debug',
														this.adapter,
													);
												}
											}
										}
									}
								}
							}

							// 5. Leistungsbegrenzung im RAM (10040 = Modus, 10041 = Leistungsgrenze — z. B. § 14a EnWG)
							if (config.sync_modbus_shi_10040 === true || config.sync_modbus_shi_10041 === true) {
								attemptedReads++;
								try {
									const res = await client.readHoldingRegisters(10040, 2);
									successfulReads++;
									const rawMode = res.data[0];
									const rawLimit = res.data[1];
									if (!isShiUnavailableUnsigned16(rawMode)) {
										shiHoldings[10040] = rawMode;
									}
									if (!isShiUnavailableUnsigned16(rawLimit)) {
										shiHoldings[10041] = rawLimit;
									}
								} catch (regErr: unknown) {
									recordReadError(regErr);
									if (this.adapter.isDebugLogActive) {
										const msg = regErr instanceof Error ? regErr.message : String(regErr);
										writeLog(
											`[Modbus SHI] Leistungsbegrenzung (10040..10041) nicht lesbar: ${msg}`,
											'debug',
											this.adapter,
										);
									}
								}
							}

							// 6. Sperren (10050 = Heizen, 10051 = Warmwasser, 10052 = Kühlen, 10053 = Schwimmbad)
							if (
								config.sync_modbus_shi_10050 === true ||
								config.sync_modbus_shi_10051 === true ||
								config.sync_modbus_shi_10052 === true ||
								config.sync_modbus_shi_10053 === true
							) {
								attemptedReads++;
								try {
									const res = await client.readHoldingRegisters(10050, 4);
									successfulReads++;
									for (let i = 0; i < 4; i++) {
										const raw = res.data[i];
										if (!isShiUnavailableUnsigned16(raw)) {
											shiHoldings[10050 + i] = raw;
										}
									}
								} catch (regErr: unknown) {
									recordReadError(regErr);
									if (this.adapter.isDebugLogActive) {
										const msg = regErr instanceof Error ? regErr.message : String(regErr);
										writeLog(
											`[Modbus SHI] Sperren-Block (10050..10053) nicht lesbar: ${msg}`,
											'debug',
											this.adapter,
										);
									}
								}
							}

							// 7. Raumthermostat-Soll (Holding 10060)
							if (config.sync_modbus_holding_1 === true) {
								attemptedReads++;
								try {
									const res = await client.readHoldingRegisters(10060, 1);
									successfulReads++;
									const raw = res.data[0];
									if (!isShiUnavailableSigned16(raw)) {
										shiHoldings[10060] = toSignedInt16(raw);
									}
								} catch (regErr: unknown) {
									recordReadError(regErr);
									if (this.adapter.isDebugLogActive) {
										const msg = regErr instanceof Error ? regErr.message : String(regErr);
										writeLog(
											`[Modbus SHI] Register 10060 nicht lesbar: ${msg}`,
											'debug',
											this.adapter,
										);
									}
								}
							}

							// 8. SHI Heizungssperre / Freigabe (Holding 10065)
							if (config.sync_modbus_shi_10065 === true) {
								attemptedReads++;
								try {
									const res = await client.readHoldingRegisters(10065, 1);
									successfulReads++;
									const raw = res.data[0];
									if (!isShiUnavailableUnsigned16(raw)) {
										shiHoldings[10065] = raw;
									}
								} catch (regErr: unknown) {
									recordReadError(regErr);
									if (this.adapter.isDebugLogActive) {
										const msg = regErr instanceof Error ? regErr.message : String(regErr);
										writeLog(
											`[Modbus SHI] Register 10065 nicht lesbar: ${msg}`,
											'debug',
											this.adapter,
										);
									}
								}
							}

							// 9. ZIP-Anforderung (10070) & Extra-Warmwasser (10071) – strikt getrennt vom echten Ausgang ZIPout!
							if (config.sync_modbus_shi_10070 === true || config.sync_modbus_shi_10071 === true) {
								attemptedReads++;
								try {
									const res = await client.readHoldingRegisters(10070, 2);
									successfulReads++;
									const rawZip = res.data[0];
									const rawExtraDhw = res.data[1];
									if (!isShiUnavailableUnsigned16(rawZip)) {
										shiHoldings[10070] = rawZip;
									}
									if (!isShiUnavailableUnsigned16(rawExtraDhw)) {
										shiHoldings[10071] = rawExtraDhw;
									}
								} catch (regErr: unknown) {
									recordReadError(regErr);
									if (this.adapter.isDebugLogActive) {
										const msg = regErr instanceof Error ? regErr.message : String(regErr);
										writeLog(
											`[Modbus SHI] ZIP / Extra-WW (10070..10071) nicht lesbar: ${msg}`,
											'debug',
											this.adapter,
										);
									}
								}
							}

							// 10. SHI Allgemeine & Kühlungs-Status-Inputs (FC04, UINT16 / Bitmaske / Boolean — einzeln gelesen)
							const shiSingleUnsignedInputs: Array<{ reg: number; cfgKey: string; label: string }> = [
								{ reg: 10000, cfgKey: 'sync_modbus_shi_input_10000', label: 'Status-Bits (VD/ZWE)' },
								{ reg: 10006, cfgKey: 'sync_modbus_shi_input_10006', label: 'Status Kühlung' },
								{ reg: 10205, cfgKey: 'sync_modbus_shi_input_10205', label: 'Kühlung konfiguriert' },
								{ reg: 10207, cfgKey: 'sync_modbus_shi_input_10207', label: 'Kühlfreigabe erfüllt' },
								{ reg: 10302, cfgKey: 'sync_modbus_shi_input_10302', label: 'Min. elektr. Leistung' },
							];
							for (const item of shiSingleUnsignedInputs) {
								if (config[item.cfgKey] === true) {
									attemptedReads++;
									try {
										const res = await client.readInputRegisters(item.reg, 1);
										successfulReads++;
										const raw = res.data[0];
										if (!isShiUnavailableUnsigned16(raw)) {
											shiInputs[item.reg] = raw;
										}
									} catch (regErr: unknown) {
										recordReadError(regErr);
										if (this.adapter.isDebugLogActive) {
											const msg = regErr instanceof Error ? regErr.message : String(regErr);
											writeLog(
												`[Modbus SHI] Input ${item.reg} (${item.label}) nicht lesbar: ${msg}`,
												'debug',
												this.adapter,
											);
										}
									}
								}
							}

							// 11. SHI Mischkreis 1 Temperaturen (Input 10140..10143: Ist, Soll, Min, Max — INT16, 0,1 °C)
							const mk1TempInputs: Array<{ reg: number; cfgKey: string }> = [
								{ reg: 10140, cfgKey: 'sync_modbus_shi_input_10140' },
								{ reg: 10141, cfgKey: 'sync_modbus_shi_input_10141' },
								{ reg: 10142, cfgKey: 'sync_modbus_shi_input_10142' },
								{ reg: 10143, cfgKey: 'sync_modbus_shi_input_10143' },
							];
							const activeMk1Temps = mk1TempInputs.filter(item => config[item.cfgKey] === true);
							if (activeMk1Temps.length > 0) {
								attemptedReads++;
								try {
									const res = await client.readInputRegisters(10140, 4);
									successfulReads++;
									for (const item of activeMk1Temps) {
										const raw = res.data[item.reg - 10140];
										if (!isShiUnavailableSigned16(raw)) {
											shiInputs[item.reg] = toSignedInt16(raw);
										}
									}
								} catch (blockErr: unknown) {
									if (isModbusConnectionError(blockErr)) {
										recordReadError(blockErr);
									} else {
										// Einzel-Read-Fallback, falls einzelne MK1-Register auf der Firmware fehlen
										for (const item of activeMk1Temps) {
											attemptedReads++;
											try {
												const single = await client.readInputRegisters(item.reg, 1);
												successfulReads++;
												const raw = single.data[0];
												if (!isShiUnavailableSigned16(raw)) {
													shiInputs[item.reg] = toSignedInt16(raw);
												}
											} catch (singleErr: unknown) {
												recordReadError(singleErr);
												if (this.adapter.isDebugLogActive) {
													const msg =
														singleErr instanceof Error
															? singleErr.message
															: String(singleErr);
													writeLog(
														`[Modbus SHI] Input ${item.reg} (MK1 Temperatur) nicht lesbar: ${msg}`,
														'debug',
														this.adapter,
													);
												}
											}
										}
									}
								}
							}

							// 12. SHI Kühlung Energie 32-Bit (Input 10316/10317 el., 10326/10327 therm. — INT32, 0,1 kWh)
							const coolingEnergy32Inputs: Array<{ reg: number; cfgKey: string; label: string }> = [
								{ reg: 10316, cfgKey: 'sync_modbus_shi_input_10316', label: 'el. Energie Kühlen' },
								{ reg: 10326, cfgKey: 'sync_modbus_shi_input_10326', label: 'therm. Energie Kühlen' },
							];
							for (const item of coolingEnergy32Inputs) {
								if (config[item.cfgKey] === true) {
									attemptedReads++;
									try {
										const res = await client.readInputRegisters(item.reg, 2);
										successfulReads++;
										const val32 = decodeShiInt32(res.data[0], res.data[1], true);
										if (val32 !== null) {
											shiInputs[item.reg] = val32;
										}
									} catch (regErr: unknown) {
										recordReadError(regErr);
										if (this.adapter.isDebugLogActive) {
											const msg = regErr instanceof Error ? regErr.message : String(regErr);
											writeLog(
												`[Modbus SHI] 32-Bit Input ${item.reg} (${item.label}) nicht lesbar: ${msg}`,
												'debug',
												this.adapter,
											);
										}
									}
								}
							}

							// 13. Ausgänge im SHI (ausschließlich echte Hardware-Ausgänge über Input 10350..10356; 10070 bewusst entfernt!)
							const shiCoilMap: Array<{
								legacyCoil: number;
								shiReg: number;
								fc: 'holding' | 'input';
							}> = [
								{ legacyCoil: 2, shiReg: 10354, fc: 'input' }, // HUPout
								{ legacyCoil: 5, shiReg: 10355, fc: 'input' }, // BUPout
								{ legacyCoil: 6, shiReg: 10350, fc: 'input' }, // VBOout / BOSUP
								{ legacyCoil: 8, shiReg: 10351, fc: 'input' }, // FP1out
								{ legacyCoil: 9, shiReg: 10353, fc: 'input' }, // FP3out
							];

							for (const item of shiCoilMap) {
								if (config[`sync_modbus_coil_${item.legacyCoil}`] === true) {
									attemptedReads++;
									try {
										const res =
											item.fc === 'input'
												? await client.readInputRegisters(item.shiReg, 1)
												: await client.readHoldingRegisters(item.shiReg, 1);
										successfulReads++;
										const raw = res.data[0];
										if (!isShiUnavailableUnsigned16(raw)) {
											coils[item.legacyCoil] = raw === 1;
										}
									} catch (coilErr: unknown) {
										recordReadError(coilErr);
									}
								}
							}

							if (attemptedReads > 0 && successfulReads === 0 && lastConnectionErr !== '') {
								this.markUnavailable(lastConnectionErr);
								return null;
							}

							this.markAvailable();
							return { holdings, coils, shiHoldings, shiInputs };
						}

						// KLASSISCHES LEGACY MODBUS (0..23)
						const holdingRegs = [0, 1, 2, 5, 7, 8, 15, 16, 23];
						for (const reg of holdingRegs) {
							if (config[`sync_modbus_holding_${reg}`] === true) {
								attemptedReads++;
								try {
									const res = await client.readHoldingRegisters(reg, 1);
									successfulReads++;
									const val = res.data[0];
									holdings[reg] = toSignedInt16(val);
								} catch (regErr: unknown) {
									recordReadError(regErr);
									if (this.adapter.isDebugLogActive) {
										const msg = regErr instanceof Error ? regErr.message : String(regErr);
										writeLog(
											`[Modbus] Holding ${reg} konnte nicht gelesen werden: ${msg}`,
											'debug',
											this.adapter,
										);
									}
								}
							}
						}

						const coilRegs = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
						for (const reg of coilRegs) {
							if (config[`sync_modbus_coil_${reg}`] === true) {
								attemptedReads++;
								try {
									const res = await client.readCoils(reg, 1);
									successfulReads++;
									coils[reg] = Boolean(res.data[0]);
								} catch (coilErr: unknown) {
									recordReadError(coilErr);
									if (this.adapter.isDebugLogActive) {
										const msg = coilErr instanceof Error ? coilErr.message : String(coilErr);
										writeLog(
											`[Modbus] Coil ${reg} konnte nicht gelesen werden: ${msg}`,
											'debug',
											this.adapter,
										);
									}
								}
							}
						}

						if (attemptedReads > 0 && successfulReads === 0 && lastConnectionErr !== '') {
							this.markUnavailable(lastConnectionErr);
							return null;
						}

						this.markAvailable();
						return { holdings, coils };
					},
					client,
					'Read registers',
				);
			} catch (err: unknown) {
				const msg = err instanceof Error ? err.message : String(err);
				this.markUnavailable(msg);
				return null;
			} finally {
				await this.safeClose(client);
			}
		});
	}

	/**
	 * Prüft, ob das angegebene Register im aktuell erkannten Modbus-Protokoll schreibend unterstützt wird.
	 *
	 * @param register - Die zu prüfende Register- oder Coil-Adresse.
	 * @param isCoil - Gibt an, ob es sich um einen Coil (true) oder ein Holding-Register (false) handelt.
	 * @returns true, falls das Register im aktuellen Protokoll schreibbar ist.
	 */
	public supportsWrite(register: number, isCoil = false): boolean {
		if (!this.isAvailable || this.isShuttingDown) {
			return false;
		}
		if (this.protocolVersion === 'legacy') {
			return register < 10000;
		}
		if (isCoil) {
			return register === 7;
		}
		return register === 2 || register === 5 || register === 23 || register >= 10000;
	}

	/**
	 * Schreibt einen flüchtigen Wert per Modbus TCP.
	 * - Übersetzt im SHI-Modus (V3.9x) die klassischen Komfort-Register (`2`, `5`, `23`) transaktional
	 *   (Sollwert VOR Mode-Aktivierung, mit Vorher-Snapshot, Rollback bei Teilfehlern und Recovery-Markierung).
	 * - Reicht direkte SHI-Register (`>= 10000`) 1:1 ohne versteckte Zusatz-Schreibvorgänge durch.
	 * - Akzeptiert für Coils strikt nur `boolean` oder `0`/`1`.
	 *
	 * @param register - Die Modbus-Register- oder Coil-Adresse (z. B. `2`, `5`, `23`, Coil `7` oder SHI `10000+`).
	 * @param value - Der zu schreibende Rohwert (bei Coils nur `boolean` oder `0`/`1`).
	 * @param isCoil - Gibt an, ob es sich um einen booleschen Coil (true) oder ein Holding-Register (false) handelt.
	 * @param isUnsigned - Erlaubt `UINT16` (`0..65535`) statt `INT16` für direkte Holding-Register (z. B. `10041`).
	 * @returns Ein Promise, das erst nach vollständiger Bestätigung aller beteiligten Register aufgelöst wird.
	 */
	public async writeRegister(
		register: number,
		value: number | boolean,
		isCoil = false,
		isUnsigned = false,
	): Promise<void> {
		if (this.isShuttingDown) {
			throw new Error('[Modbus] Abbruch: Manager befindet sich im Shutdown.');
		}
		if (!this.isAvailable) {
			const errMsg = `[Modbus] Abbruch: Modbus nicht erreichbar. Kann Register ${register} nicht schreiben.`;
			writeLog(errMsg, 'warn', this.adapter);
			throw new Error(errMsg);
		}

		const { rounded, wireValue, coilVal } = this.validateWriteInput(register, value, isCoil, isUnsigned);

		if (isSimulationMode(this.adapter)) {
			const isDe = this.adapter.config.language === 'de';
			const targetLabel = `${isCoil ? 'Coil' : 'Holding'} ${register}`;
			const requestedVal = isCoil ? coilVal : rounded;
			writeLog(
				`[SIMULATION] Modbus write blocked: ${targetLabel} -> ${String(requestedVal)}`,
				'info',
				this.adapter,
			);
			await recordDecision(this.adapter, {
				rule: 'Modbus',
				outcome: 'simulated',
				channel: 'simulation',
				target: targetLabel,
				requestedValue: requestedVal,
				confirmedValue: null,
				summary: isDe
					? `Würde Modbus ${targetLabel} auf ${String(requestedVal)} setzen.`
					: `Would write Modbus ${targetLabel} to ${String(requestedVal)}.`,
			});
			return;
		}

		return this.enqueue(async () => {
			if (!this.isAvailable || this.isShuttingDown) {
				throw new Error(`[Modbus] Abbruch: Schnittstelle für Register ${register} nicht verfügbar.`);
			}

			const client = new ModbusRTU();
			this.activeClients.add(client);
			try {
				await this.withOperationDeadline(
					async () => {
						client.setTimeout(3000);
						await client.connectTCP(this.host, { port: this.port });
						client.setID(this.unitId);

						// =========================================================
						// 1. MODERNES V3.9x SHI-PROTOKOLL (Register 10000+, B03-Fix)
						// =========================================================
						if (this.protocolVersion === 'shi') {
							if (isCoil) {
								if (register === 7) {
									const zipVal = coilVal ? 1 : 0;
									await client.writeRegister(10070, zipVal);
									this.markAvailable();
									if (this.adapter.isDebugLogActive) {
										writeLog(
											`[Modbus SHI] ZIP-Anforderung (Holding 10070) auf ${zipVal} geschrieben.`,
											'debug',
											this.adapter,
										);
									}
									return;
								}
								const unsupportedCoilMsg = `[Modbus SHI] Coil ${register} wird im V3.9x SHI-Protokoll nicht schreibend unterstützt.`;
								writeLog(unsupportedCoilMsg, 'warn', this.adapter);
								throw new Error(unsupportedCoilMsg);
							}

							if (register === 2) {
								const prev10000 = await this.tryReadHoldingWireValue(client, 10000);
								const prev10001 = await this.tryReadHoldingWireValue(client, 10001);

								// B03-Fix: Zielwert (10001) VOR Aktivierung des SHI-Modus (10000=1) schreiben!
								// 10065 wird bewusst NICHT automatisch zurückgesetzt, damit externe Sperren (evcc / § 14a) erhalten bleiben.
								await this.executeShiTransaction(client, 'SHI heating return setpoint (register 2)', [
									{
										register: 10001,
										wireValue,
										previousWireValue: prev10001,
										label: 'heating_setpoint',
									},
									{
										register: 10000,
										wireValue: 1,
										previousWireValue: prev10000,
										fallbackRollbackWireValue: 0,
										label: 'heating_shi_mode',
									},
								]);

								if (this.adapter.isDebugLogActive) {
									writeLog(
										`[Modbus SHI] Rücklauf-Soll (10001) transaktional auf ${rounded} gesetzt (Mode 10000=1).`,
										'debug',
										this.adapter,
									);
								}
							} else if (register === 23) {
								const prev10000 = await this.tryReadHoldingWireValue(client, 10000);
								const prev10002 = await this.tryReadHoldingWireValue(client, 10002);

								if (rounded === 0) {
									// Deaktivierung: zuerst Mode abschalten (10000=0), dann Offset auf 0 (10002=0)
									await this.executeShiTransaction(
										client,
										'SHI heating offset reset (register 23 -> 0)',
										[
											{
												register: 10000,
												wireValue: 0,
												previousWireValue: prev10000,
												fallbackRollbackWireValue: 0,
												label: 'heating_shi_mode_off',
											},
											{
												register: 10002,
												wireValue: 0,
												previousWireValue: prev10002,
												label: 'heating_offset_zero',
											},
										],
									);
								} else {
									// B03-Fix: Offset-Wert (10002) VOR Aktivierung des SHI-Modus (10000=2) schreiben!
									await this.executeShiTransaction(
										client,
										`SHI heating offset (register 23 -> ${rounded})`,
										[
											{
												register: 10002,
												wireValue,
												previousWireValue: prev10002,
												label: 'heating_offset',
											},
											{
												register: 10000,
												wireValue: 2,
												previousWireValue: prev10000,
												fallbackRollbackWireValue: 0,
												label: 'heating_shi_mode',
											},
										],
									);
								}

								if (this.adapter.isDebugLogActive) {
									writeLog(
										`[Modbus SHI] Parallelverschiebung (10002) transaktional auf ${rounded} gesetzt (Mode 10000=${rounded === 0 ? 0 : 2}).`,
										'debug',
										this.adapter,
									);
								}
							} else if (register === 5) {
								const config = this.adapter.config as Record<string, unknown>;
								const parsedBaseWw = parseConfigNumber(config.sync_warmwater_target_temperature, 54);
								const baseWwRaw = Number.isFinite(parsedBaseWw) ? Math.round(parsedBaseWw * 10) : NaN;
								const prev10005 = await this.tryReadHoldingWireValue(client, 10005);
								const prev10006 = await this.tryReadHoldingWireValue(client, 10006);

								if (Number.isFinite(baseWwRaw) && rounded === baseWwRaw) {
									await this.executeShiTransaction(
										client,
										`SHI DHW setpoint reset (register 5 -> ${rounded})`,
										[
											{
												register: 10005,
												wireValue: 0,
												previousWireValue: prev10005,
												fallbackRollbackWireValue: 0,
												label: 'dhw_shi_mode_off',
											},
											{
												register: 10006,
												wireValue,
												previousWireValue: prev10006,
												label: 'dhw_setpoint_base',
											},
										],
									);
									if (this.adapter.isDebugLogActive) {
										writeLog(
											`[Modbus SHI] WW-Soll (10006) transaktional auf Basiswert ${rounded} zurückgesetzt und SHI-Override beendet (Mode 10005=0).`,
											'debug',
											this.adapter,
										);
									}
								} else {
									// B03-Fix: WW-Sollwert (10006) VOR Aktivierung des SHI-Modus (10005=1) schreiben!
									await this.executeShiTransaction(
										client,
										`SHI DHW setpoint override (register 5 -> ${rounded})`,
										[
											{
												register: 10006,
												wireValue,
												previousWireValue: prev10006,
												label: 'dhw_setpoint',
											},
											{
												register: 10005,
												wireValue: 1,
												previousWireValue: prev10005,
												fallbackRollbackWireValue: 0,
												label: 'dhw_shi_mode',
											},
										],
									);
									if (this.adapter.isDebugLogActive) {
										writeLog(
											`[Modbus SHI] WW-Soll (10006) transaktional auf ${rounded} gesetzt (Mode 10005=1).`,
											'debug',
											this.adapter,
										);
									}
								}
							} else if (register >= 10000) {
								// 1:1 Direktzugriff für transparente SHI-Register (ohne versteckte Zusatz-Writes!)
								await client.writeRegister(register, wireValue);
								if (this.adapter.isDebugLogActive) {
									writeLog(
										`[Modbus SHI] Direktes Holding-Register ${register} erfolgreich auf ${rounded} (wire: ${wireValue}) gesetzt.`,
										'debug',
										this.adapter,
									);
								}
							} else {
								const unsupportedRegMsg = `[Modbus SHI] Klassisches Holding-Register ${register} hat kein direktes Gegenstück im V3.9x SHI-Protokoll.`;
								writeLog(unsupportedRegMsg, 'warn', this.adapter);
								throw new Error(unsupportedRegMsg);
							}
							this.markAvailable();
							return;
						}

						// =========================================================
						// 2. KLASSISCHES LEGACY-PROTOKOLL (Register 0..23)
						// =========================================================
						if (register >= 10000) {
							const unsupportedShiMsg = `[Modbus Legacy] SHI-Register ${register} wird vom klassischen Legacy-Protokoll (0..23) nicht unterstützt.`;
							writeLog(unsupportedShiMsg, 'warn', this.adapter);
							throw new Error(unsupportedShiMsg);
						}

						if (isCoil) {
							await client.writeCoil(register, coilVal);
							if (this.adapter.isDebugLogActive) {
								writeLog(
									`[Modbus] Coil ${register} erfolgreich auf ${coilVal} gesetzt.`,
									'debug',
									this.adapter,
								);
							}
						} else {
							await client.writeRegister(register, wireValue);
							if (this.adapter.isDebugLogActive) {
								writeLog(
									`[Modbus] Holding-Register ${register} erfolgreich auf ${rounded} gesetzt.`,
									'debug',
									this.adapter,
								);
							}
						}
						this.markAvailable();
					},
					client,
					`Write ${isCoil ? 'coil' : 'register'} ${register}`,
				);
			} catch (err: unknown) {
				const msg = err instanceof Error ? err.message : String(err);
				this.lastError = msg;
				this.lastErrorAt = Date.now();
				if (isModbusConnectionError(err)) {
					this.markUnavailable(msg);
				} else {
					void this.publishDiagnostics();
				}
				writeLog(`[Modbus] Schreibfehler auf Register ${register}: ${msg}`, 'error', this.adapter);
				throw err instanceof Error ? err : new Error(msg);
			} finally {
				await this.safeClose(client);
			}
		});
	}

	/**
	 * Führt einen vollständigen Register-Scan für `Dump_Raw_To_Log` durch (Legacy + V3.92.3 SHI).
	 *
	 * @returns Formatierte Diagnosezeilen für das Adapter-Log.
	 */
	public async runDiagnosticDump(): Promise<string[]> {
		const lines: string[] = [];
		const config = this.adapter.config as Record<string, unknown>;
		const opMode = typeof config.operation_mode === 'string' ? config.operation_mode : 'unknown';

		lines.push(
			`Modbus Config Status     : modbus_active=${Boolean(config.modbus_active)} | modbus_poll_enabled=${config.modbus_poll_enabled !== false} | modbus_no_eeprom_writes=${Boolean(config.modbus_no_eeprom_writes)} | operation_mode=${opMode}`,
		);
		lines.push(`Modbus Target Endpoint   : ${this.host}:${this.port} (Unit ID ${this.unitId})`);
		lines.push(`Modbus Runtime Available : ${this.isAvailable} (Protocol: ${this.protocolVersion})`);
		lines.push(
			`Modbus Recovery Status   : required=${this.recoveryState.required}${this.recoveryState.reason ? ` (${this.recoveryState.reason})` : ''}`,
		);

		if (this.isShuttingDown) {
			lines.push('Modbus Diagnostic Dump   : ABORTED (adapter shutting down)');
			return lines;
		}

		return this.enqueue(async () => {
			const client = new ModbusRTU();
			this.activeClients.add(client);
			try {
				await this.withOperationDeadline(
					async () => {
						client.setTimeout(1500);
						await client.connectTCP(this.host, { port: this.port });
						client.setID(this.unitId);
						lines.push(`TCP Socket Connection    : SUCCESS (Port ${this.port} reachable)`);

						const holdingCandidates = [
							0, 1, 2, 5, 7, 8, 15, 16, 23, 10000, 10001, 10002, 10003, 10005, 10006, 10007, 10008, 10010,
							10011, 10012, 10015, 10016, 10017, 10020, 10021, 10022, 10040, 10041, 10050, 10051, 10052,
							10053, 10060, 10065, 10066, 10067, 10070, 10071,
						];
						for (const reg of holdingCandidates) {
							if (this.isShuttingDown) {
								break;
							}
							try {
								const res = await client.readHoldingRegisters(reg, 1);
								const raw = res.data[0];
								const signed = toSignedInt16(raw);
								lines.push(
									`[MODBUS HOLDING ${reg.toString().padStart(5, ' ')}] = ${signed} (raw: ${raw})`,
								);
							} catch (e: unknown) {
								const msg = e instanceof Error ? e.message : String(e);
								lines.push(
									`[MODBUS HOLDING ${reg.toString().padStart(5, ' ')}] = UNSUPPORTED (${msg})`,
								);
							}
						}

						const inputCandidates = [
							10000, 10002, 10003, 10004, 10006, 10100, 10101, 10102, 10103, 10104, 10105, 10106, 10107,
							10108, 10109, 10110, 10111, 10120, 10121, 10123, 10124, 10140, 10141, 10142, 10143, 10201,
							10205, 10207, 10300, 10301, 10302, 10310, 10311, 10316, 10317, 10320, 10321, 10326, 10327,
							10350, 10354, 10355, 10356, 10360, 10361, 10400, 10401, 10402, 10500, 10501, 10502,
						];
						for (const reg of inputCandidates) {
							if (this.isShuttingDown) {
								break;
							}
							try {
								const res = await client.readInputRegisters(reg, 1);
								const raw = res.data[0];
								const signed = toSignedInt16(raw);
								lines.push(
									`[MODBUS INPUT   ${reg.toString().padStart(5, ' ')}] = ${signed} (raw: ${raw})`,
								);
							} catch (e: unknown) {
								const msg = e instanceof Error ? e.message : String(e);
								lines.push(
									`[MODBUS INPUT   ${reg.toString().padStart(5, ' ')}] = UNSUPPORTED (${msg})`,
								);
							}
						}
					},
					client,
					'Diagnostic dump',
					Math.max(this.operationDeadlineMs, 30_000),
				);
			} catch (err: unknown) {
				const msg = err instanceof Error ? err.message : String(err);
				lines.push(`TCP Socket Connection    : FAILED (${msg})`);
			} finally {
				await this.safeClose(client);
			}
			return lines;
		});
	}
}
