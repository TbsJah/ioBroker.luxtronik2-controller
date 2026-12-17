import type { AdapterInstance } from '@iobroker/adapter-core';
import type { Job } from 'node-schedule';
import type { ModbusManager } from './modbusManager';

// =========================================================
// GEMEINSAME DOMÄNEN-, QUALITÄTS- & TRANSAKTIONSVERTRÄGE
// =========================================================

/** Unterstützte Betriebsmodi des Adapters. */
export type OperationMode = 'readonly' | 'native' | 'modbus' | 'simulation';

/** Unterstützte Anzeigesprachen für Status- und Diagnosetexte. */
export type AdapterLanguage = 'de' | 'en';

/** Physischer oder virtueller Kanal für Lese- und Schreibvorgänge. */
export type HardwareChannel = 'tcp' | 'websocket' | 'modbus' | 'relay' | 'http' | 'simulation' | 'none';

/**
 * Eindeutig getrennte Ausführungs- und Bestätigungszustände für Regelungs-,
 * Aktions- und Schreibvorgänge.
 */
export type OperationOutcomeState =
	'confirmed' | 'requested' | 'simulated' | 'unconfirmed' | 'failed' | 'blocked' | 'skipped';

/** Klassifikation eines offenen Wiederherstellungsbedarfs nach Schreib- oder Rollback-Fehlern. */
export type RecoveryRequirement = 'none' | 'retry_scheduled' | 'manual_required' | 'journal_pending';

/** Strukturierter Rückgabevertrag für Hardware-, Relais- und Konfigurations-Transaktionen. */
export interface HardwareTransactionResult<TValue = ioBroker.StateValue> {
	/** Fachlicher Ausführungs- und Bestätigungsstatus */
	status: OperationOutcomeState;
	/** Tatsächlich verwendeter Hardware- oder Simulationskanal */
	channel: HardwareChannel;
	/** Betroffener Parameter, Aktor, Register- oder Befehlsbezeichner */
	target?: string;
	/** Angeforderter Zielwert */
	requestedValue?: TValue;
	/** Von der Hardware bestätigter Wert (null bei Simulation, Blockade oder fehlender Bestätigung) */
	confirmedValue?: TValue | null;
	/** Gibt an, ob ein Rollback- oder Recovery-Bedarf offen geblieben ist */
	recoveryNeeded: boolean;
	/** Konkreter Recovery-Status */
	recoveryState: RecoveryRequirement;
	/** Abschlusszeitpunkt in Unix-Millisekunden */
	timestamp: number;
	/** Optionaler fachlicher Grund (z. B. Blockade- oder Skip-Ursache) */
	reason?: string;
	/** Optionale technische Fehlermeldung bei `failed` oder `unconfirmed` */
	error?: string;
}

/** Gemeinsamer Qualitätszustand für gelesene interne oder externe Sensorproben. */
export type SampleQualityStatus =
	| 'ok'
	| 'missing'
	| 'deleted'
	| 'bad_quality'
	| 'unconfirmed'
	| 'invalid_number'
	| 'stale'
	| 'missing_timestamp'
	| 'invalid_timestamp'
	| 'future_timestamp'
	| 'out_of_range'
	| 'unit_mismatch';

/** Gemeinsame Sensorprobe mit Wert, Einheit, Qualität, Quelle und Zeitstempeln. */
export interface SensorSample<TValue = number> {
	/** Validierter Messwert oder null bei Ungültigkeit */
	value: TValue | null;
	/** Explizite physikalische Einheit (z. B. `'W'`, `'kW'`, `'°C'`, `'kWh'`, `'l/min'`) oder null */
	unit: string | null;
	/** Festgestellter Qualitätszustand der Probe */
	quality: SampleQualityStatus;
	/** Datenquelle oder ioBroker-Objekt-ID */
	source: string;
	/** Zeitpunkt der Auswertung/Snapshot-Erzeugung in Unix-Millisekunden */
	snapshotTs: number;
	/** Originaler State-Zeitstempel (`state.ts`) in Unix-Millisekunden oder null */
	stateTs: number | null;
	/** Messwertalter in Millisekunden oder null bei fehlendem Zeitstempel */
	ageMs: number | null;
	/** ioBroker-Qualitätskennzeichen `q` oder null */
	q: number | null;
	/** ioBroker-Bestätigungsflag `ack` oder null */
	ack: boolean | null;
}

/** Typisierter Rohdaten-Snapshot eines Luxtronik-Polls (CMD 3003 / 3004 / 3005). */
export interface RawControllerSnapshot {
	/** Aufnahmezeitpunkt des Snapshots in Unix-Millisekunden */
	capturedAt: number;
	/** Verwendeter Lesekanal */
	source: 'tcp' | 'websocket' | 'modbus';
	/** Rohparameter-Array aus CMD 3003 */
	rawParams: ReadonlyArray<number>;
	/** Roh-Telemetriewerte aus CMD 3004 */
	rawValues: ReadonlyArray<number>;
	/** Optionale Hardware-Sichtbarkeiten aus CMD 3005 */
	visibilities?: ReadonlyArray<number>;
}

// =========================================================
// TYPISIERTE ADAPTER-KONFIGURATION
// =========================================================

/** Konfigurierter externer Schaltaktor (z. B. Shelly-Relais) für die Zirkulationspumpe (ZIP). */
export interface ZipActorConfig {
	/** Optionaler Anzeigename des Aktors */
	name?: string;
	/** Fremde ioBroker-State-ID des Schaltrelais */
	zip_external_relay_id?: string;
}

/** Konfigurierter Bewegungsmelder oder Taster zum Auslösen der Zirkulationspumpe (ZIP). */
export interface ZipMotionSensorConfig {
	/** Optionaler Anzeigename des Sensors */
	name?: string;
	/** Fremde ioBroker-State-ID des Sensors */
	oid?: string;
}

/** Konfigurierter benutzerdefinierter Luxtronik-Datenpunkt im Ordner `Custom`. */
export interface CustomStateConfigEntry {
	/** Aktiv-Flag */
	enabled?: boolean;
	/** Luxtronik-Registerindex */
	luxId?: number | string;
	/** Datenquelle (`value` = CMD 3004, `parameter` = CMD 3003) */
	source?: 'value' | 'parameter';
	/** Anzeigename / Slug */
	name?: string;
	/** Datentyp */
	type?: 'number' | 'string' | 'boolean' | 'datetime';
	/** Optionaler Umrechnungsfaktor (z. B. `0.1` oder `1/3600`) */
	factor?: number | string;
	/** Optionale physikalische Einheit */
	unit?: string;
}

/**
 * Typisierte Adapter-Konfiguration für `ioBroker.luxtronik2-controller`.
 * Übernimmt alle generierten Felder aus `ioBroker.AdapterConfig` (`adapter-config.d.ts`)
 * ohne Vererbungskonflikte und ersetzt `Record<string, any>` durch `Record<string, unknown>`.
 */
export type LuxtronikAdapterConfig = ioBroker.AdapterConfig & Record<string, unknown>;

/** Typisierte Sicherung der ursprünglichen ZIP-Konfiguration ohne `any`. */
export type ZipBackupConfig = Partial<Record<string, ioBroker.StateValue | null>>;

// =========================================================
// SCHMALE, ENTKOPPELTE MANAGER-INTERFACES
// =========================================================

/** Schmaler Timer-Vertrag auf Basis der realen ioBroker-Adapter-Signaturen. */
export type LuxtronikTimerPort = Pick<AdapterInstance, 'setTimeout' | 'clearTimeout' | 'setInterval' | 'clearInterval'>;

/** Schmaler State- und Objekt-Zugriffsvertrag für entkoppelte Sub-Module. */
export type LuxtronikStateStoragePort = Pick<
	AdapterInstance,
	| 'namespace'
	| 'log'
	| 'getStateAsync'
	| 'setState'
	| 'setStateAsync'
	| 'setStateChangedAsync'
	| 'getObjectAsync'
	| 'setObjectNotExistsAsync'
	| 'extendObjectAsync'
	| 'getForeignStateAsync'
	| 'setForeignStateAsync'
	| 'getForeignObjectAsync'
>;

/** Schmaler Modbus-Port für Manager ohne Vollabhängigkeit auf die gesamte `ModbusManager`-Implementierung. */
export interface LuxtronikModbusPort {
	/** Gibt an, ob Modbus TCP aktiv und erreichbar ist */
	readonly isAvailable: boolean;
	/** Schreibt ein Holding-Register oder Coil über Modbus TCP */
	writeRegister(address: number, value: number, isCoil?: boolean): Promise<boolean>;
}

/** Schmaler Lese-Cache-Vertrag für Rohparameter, Sichtbarkeiten und angelegte States. */
export interface LuxtronikTelemetryCachePort {
	/** Set aller während der Laufzeit erstellten oder verifizierten Datenpunkt-IDs */
	createdStates: Set<string>;
	/** Cache für die Sichtbarkeiten (Visibilities, CMD 3005) */
	currentVisibilities?: number[];
	/** Cache der aktuellen Roh-Parameter (CMD 3003) */
	currentRawParams?: number[];
	/** Firmware-Version der Wärmepumpe */
	systemFirmware?: string;
	/** Gibt an, ob das erweiterte Debug-Logging aktiv ist */
	isDebugLogActive?: boolean;
}

/** Schmaler Schreib- und Regelungs-Port für Aktionen, PV-, HUP- und Takt-Optimierung. */
export interface LuxtronikWriteControlPort {
	/** Sperr-Flag: Zeigt an, dass aktuell Schreibbefehle gesendet werden */
	isWriting: boolean;
	/** Warteschlange für auszuführende Schreibbefehle */
	writeQueue: Array<() => Promise<void>>;
	/** Anzahl der nativen Schreibvorgänge am heutigen Tag */
	writeCyclesToday: number;
	/** Gesamte Anzahl der nativen Schreibvorgänge seit Zähler-Start */
	writeCyclesTotal: number;
	/** Gibt an, ob Takt-Optimierung oder Zwangsheizen aktuell einen temporären Heiz-Offset hält */
	forcedHeatingBoostActive?: boolean;
	/** Merkt sich den ursprünglichen WW-Sollwert bei temporärer Zwangswarmwasser-Anhebung */
	forcedWwOriginalTarget?: number | null;
	/**
	 * Synchronisiert einen Konfigurationswert sicher mit der Luxtronik.
	 *
	 * @param key - Der Schlüssel aus dem State-Mapping.
	 * @param value - Der zu schreibende Wert.
	 */
	syncConfigValue: (key: string, value: ioBroker.StateValue) => Promise<void>;
	/**
	 * Aktualisiert einen ioBroker-Datenpunkt nur, wenn sich der Wert geändert hat.
	 *
	 * @param dpPath - Der vollständige bzw. relative ioBroker-Pfad.
	 * @param value - Der neue Wert.
	 * @param ack - Bestätigungs-Flag (Standard: false).
	 */
	setOwnStateIfDifferent: (dpPath: string, value: ioBroker.StateValue, ack?: boolean) => Promise<void>;
	/**
	 * Aktiviert eine temporäre Heizungsanhebung über die Parallelverschiebung (flüchtig via Modbus oder nativ).
	 *
	 * @param reason - Optionaler Kontext für das Debug-Log.
	 * @param deltaK - Relative Anhebung in Kelvin über dem Basis-Offset (Standard: 2.0 K).
	 */
	activateForcedHeatingBoost: (reason?: string, deltaK?: number) => Promise<void>;
	/**
	 * Setzt eine aktive temporäre Heizungsanhebung wieder zurück.
	 *
	 * @param reapplyPv - Stellt bei aktivem PV-Boost dessen Sollwert wieder her (Standard: true).
	 */
	resetForcedHeatingBoost: (reapplyPv?: boolean) => Promise<void>;
}

/** Schmaler Laufzeit-Port für ZIP-Timer und Sicherungs-Cache. */
export interface LuxtronikZipRuntimePort {
	/** Zwischengespeicherte Original-Einstellungen der Zirkulationspumpe */
	originalZipConfig?: ZipBackupConfig | null;
	/** ioBroker Timeout für die Zirkulationspumpe */
	zipTimer?: ioBroker.Timeout;
	/** ioBroker Interval für den Restlaufzeit-Countdown der Zirkulationspumpe */
	zipCountdownInterval?: ioBroker.Interval;
	/** Endzeitpunkt (Unix-Timestamp in ms) des aktuellen ZIP-Laufs */
	zipEndTime?: number;
}

// =========================================================
// ZENTRALES ADAPTER-INTERFACE
// =========================================================

/**
 * Zentrales Interface für den Luxtronik2 ioBroker Adapter.
 * Setzt sich aus dem echten `AdapterInstance`-Vertrag und den schmalen Manager-Ports zusammen.
 */
export interface LuxtronikAdapter
	extends AdapterInstance, LuxtronikTelemetryCachePort, LuxtronikWriteControlPort, LuxtronikZipRuntimePort {
	/** Typisierte Adapter-Konfiguration aus der Benutzeroberfläche */
	config: LuxtronikAdapterConfig;

	/** Cron-Job für das DTA-Backup */
	backupJob?: Job | null;

	/** Zeitstempel des zuletzt bekannten Fehlers (Spam-Schutz) */
	lastKnownErrorTimestamp?: number | null;

	/** Zeitstempel der zuletzt bekannten Abschaltung (Spam-Schutz) */
	lastKnownOutageTimestamp?: number | null;

	/** Zeitstempel der letzten Durchfluss-Warnung */
	lastFlowNotificationTime?: number;

	/** Sperr-Flag: Zeigt an, dass aktuell ein Lesezyklus läuft */
	updateRunning: boolean;

	/** Modbus Manager für hybride Schreibvorgänge */
	modbusManager: ModbusManager;
}
