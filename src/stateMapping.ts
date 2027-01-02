import { ACTIONS_MAPPING } from './mapping/actions';
import { INFO_MAPPING } from './mapping/info';
import { SETTINGS_MAPPING } from './mapping/settings';
import { TABLESINFO_MAPPING } from './mapping/tablesInfo';
import { TABLESSETTINGS_MAPPING } from './mapping/tablesSettings';

/** Explizite Kanal- und Ausführungsfähigkeit eines Datenpunkts (verhindert stille Native-Fallbacks wie B01). */
export type StateChannelCapability = 'virtual' | 'native_only' | 'modbus_only' | 'native_and_modbus';

/** Explizite Protokollunterstützung eines Modbus-Registers (Legacy 0..23 vs. V3.9x SHI 10000+). */
export type ModbusProtocolSupport = 'legacy_only' | 'shi_only' | 'legacy_and_shi';

/** Semantik von zeitbasierten Datenpunkten zur Trennung von Schaltuhrzeit, Laufzeitdauer und Unix-Zeitstempel. */
export type StateTimeSemantics = 'clock_time' | 'duration' | 'unix_timestamp';

/** Fachliche Einordnung eines Schreibvorgangs (permanenter Parameter, temporärer Override, Schaltuhr-Slot, Aktion). */
export type StateWritePersistence =
	'none' | 'permanent_setting' | 'temporary_override' | 'schedule_slot' | 'action_trigger';

/** Definition eines Modbus-TCP-Registers (klassisch und/oder SHI). */
export interface ModbusRegisterDefinition {
	/** Registertyp im klassischen Modbus-Protokoll */
	type: 'holding' | 'coil';
	/** Klassisches Register (0..23) oder direkte V3.9x SHI-Adresse (`10000+`) */
	register: number;
	/** Neues V3.9x SHI-Register (10000+) */
	shiRegister?: number;
	/** Typ im SHI-Protokoll (Standard: `'holding'`, für reine Lese-/Messwerte `'input'`) */
	shiType?: 'holding' | 'input';
	/** Optionales SHI-Mode-Register, das beim Schreiben mitgeschaltet werden muss (z. B. `10000` oder `10005`) */
	shiModeRegister?: number;
	/** Wert für das SHI-Mode-Register bei aktivem Schreibbefehl (`1` = Setpoint, `2` = Offset) */
	shiModeValue?: number;
	/** Setzt `shiModeRegister` wieder auf `0` (`no influence`), sobald der geschriebene Wert `0` ist */
	shiResetModeOnZero?: boolean;
	/** Optionale Bitmaske für abgeleitete Boolean-States aus einem SHI-Statusregister (z. B. Input `10000`: 1, 2, 4, 8, 16) */
	shiBitMask?: number;
	/** Markiert vorzeichenlose 16-Bit-Register (`UINT16`, `0..65535`) */
	isUnsigned?: boolean;
	/** Markiert 32-Bit-Doppelregister (2 × 16 Bit, z. B. Kühlenergie `10316`/`10317` und `10326`/`10327`) */
	is32Bit?: boolean;
	/** Konfigurationsschlüssel in `adapter.config` zur Aktivierung dieses Registers */
	configKey: string;
	/** Explizite Protokollunterstützung (`legacy_only`, `shi_only` oder `legacy_and_shi`) */
	protocolSupport?: ModbusProtocolSupport;
}

/**
 * Discriminated Union für erlaubte Schreibkanäle eines Datenpunkts.
 * Erzwingt zur Laufzeit und im Typsystem, dass `modbus_only`-States niemals einen nativen TCP-Fallback erhalten.
 */
export type StateWriteChannelContract =
	| {
			/** Schreibgeschützter Datenpunkt */
			kind: 'read_only';
	  }
	| {
			/** Virtuelle Adapter-Aktion (Button/Switch ohne direkten Rohparameter-Write) */
			kind: 'virtual_action';
			/** Kennzeichnet, dass ein dedizierter Aktions-Handler erforderlich ist */
			handlerRequired: true;
	  }
	| {
			/** Ausschließlicher nativer TCP-Parameter (CMD 3002/3003) */
			kind: 'native_only';
			/** Numerische Luxtronik-Parameter-ID */
			luxWriteId: number;
	  }
	| {
			/** Ausschließlicher Modbus-Datenpunkt — niemals nativer TCP-Fallback (B01-Schutz) */
			kind: 'modbus_only';
			/** Zugehörige Modbus-Registerdefinition */
			modbus: ModbusRegisterDefinition;
			/** Explizite Protokollunterstützung */
			protocolSupport: ModbusProtocolSupport;
			/** Verhindert jeden nativen TCP-Fallback */
			allowNativeFallback: false;
	  }
	| {
			/** Hybrider Datenpunkt mit nativem TCP-Parameter und optionalem Modbus-Register */
			kind: 'native_and_modbus';
			/** Numerische Luxtronik-Parameter-ID */
			luxWriteId: number;
			/** Zugehörige Modbus-Registerdefinition */
			modbus: ModbusRegisterDefinition;
			/** Explizite Protokollunterstützung */
			protocolSupport: ModbusProtocolSupport;
	  };

/**
 * Definiert die Struktur für einen statisch gemappten ioBroker-Datenpunkt.
 */
export interface StateDefinition {
	/** Name des Datenpunkts (einfacher String oder i18n-Objekt `en`/`de`) */
	name: string | { en: string; de?: string };
	/** ioBroker-Rolle des Datenpunkts */
	role: string;
	/** Datentyp des Datenpunkts */
	type: 'number' | 'string' | 'boolean' | 'json';
	/** Einheit des Wertes (optional) */
	unit?: string;
	/** Schreibzugriff erlaubt (optional) */
	write?: boolean;
	/** Ziel-Ordner im ioBroker-Objektbaum */
	folder: string;
	/** Die numerische ID oder der Schlüssel, den luxtronik2 zum Schreiben/Lesen erwartet (nicht für `modbus_only`!) */
	luxWriteId?: string;
	/** Kennzeichnung für rein virtuelle/berechnete Datenpunkte */
	isVirtual?: boolean;
	/** Kennzeichnung für abgeleitete, schreibgeschützte JSON-Ansichten (z. B. Zeitprogramm-Tabellen) */
	isDerivedJson?: boolean;
	/** Explizite Kanal- und Ausführungsfähigkeit (`virtual`, `native_only`, `modbus_only`, `native_and_modbus`) */
	capability?: StateChannelCapability;
	/** Fachliche Persistenz-Semantik bei Schreibvorgängen */
	writePersistence?: StateWritePersistence;
	/** Explizite Zeitsemantik (`clock_time` für 00:00–24:00, `duration` für > 24 h, `unix_timestamp`) */
	timeSemantics?: StateTimeSemantics;
	/** Zeigt an, dass dieses Objekt vom System benötigt wird und nicht in der UI abwählbar ist */
	required?: boolean;
	/** Steuert die interne Formatierung von rohen Sekunden zu `HH:MM:SS` */
	isDurationFormat?: boolean;
	/** Optionaler Standardwert für den Datenpunkt */
	def?: string | number | boolean | null;
	/** Optionaler Minimalwert (vor Skalierung in Anzeigeeinheit) */
	min?: number;
	/** Optionaler Maximalwert (vor Skalierung in Anzeigeeinheit) */
	max?: number;
	/** Maximal zulässiges Messwertalter in Sekunden für Live-/Regelungsauswertungen */
	maxAgeSec?: number;
	/** Optionaler Umrechnungsfaktor (Rohwert / factor = Anzeigewert) */
	factor?: number;
	/** Optionales Mapping für numerische Werte zu Texten (unterstützt `en`/`de` i18n) */
	states?: Record<string, Record<number, string>> | Record<number, string>;
	/** Bestimmt explizit die exakte Datenquelle an der Luxtronik */
	dataSource?: 'raw_value' | 'raw_parameter' | 'value' | 'parameter' | 'additional';
	/** Optionaler Index aus Befehl 3005 (Visibilities), der steuert, ob dieser Datenpunkt sichtbar ist */
	visiIndex?: number;
	/** Optionaler Hinweis zur Firmware-/Gerätetyp-Verfügbarkeit oder zu Sentinelwerten */
	availabilityNote?: string;
	/** Optional: Definition für flüchtiges Schreiben/Lesen über Modbus TCP */
	modbus?: ModbusRegisterDefinition;
}

/**
 * Zentraler Vertrags-Eintrag für dynamisch durch Manager erzeugte Live-, Effizienz- und Diagnose-States.
 * Dient als gemeinsame Quelle für Schema-Tests und Webkomponenten-Pfadprüfungen.
 */
export interface DynamicStateContract {
	/** Relativer ioBroker-State-Pfad innerhalb des Adapter-Namespaces */
	path: string;
	/** Erzeugendes Teilsystem */
	owner:
		| 'copManager'
		| 'heatingCircuitManager'
		| 'dtaBackupManager'
		| 'configValidator'
		| 'historyConfigurator'
		| 'hupManager'
		| 'zipManager'
		| 'updateManager';
	/** Datentyp */
	type: 'number' | 'string' | 'boolean';
	/** ioBroker-Rolle */
	role: string;
	/** Explizite physikalische Einheit (sofern numerisch) */
	unit?: string;
	/** Optionaler Minimalwert */
	min?: number;
	/** Optionaler Maximalwert */
	max?: number;
	/** Optionales maximales Alter in Sekunden für Live-Qualitätsprüfungen */
	maxAgeSec?: number;
	/** Dynamische Telemetrie-/Diagnosestates sind grundsätzlich schreibgeschützt */
	write: false;
}

/** Bekannte Legacy-Platzhalter-IDs, die niemals als reale native Luxtronik-Parameter geschrieben werden dürfen. */
const PLACEHOLDER_NATIVE_IDS = new Set<number>([3000, 9991, 9992, 9993, 9994, 9995, 9996, 9997, 9999]);

/**
 * Gemeinsames Schema aller dynamisch von Managern erzeugten Live-, Qualitäts- und Diagnose-States.
 */
export const DYNAMIC_STATE_SCHEMA: ReadonlyArray<DynamicStateContract> = [
	{
		path: 'Information.16_Efficiency.Live.live_thermal_power',
		owner: 'copManager',
		type: 'number',
		role: 'value.power',
		unit: 'W',
		min: 0,
		max: 50_000,
		maxAgeSec: 300,
		write: false,
	},
	{
		path: 'Information.16_Efficiency.Live.live_electrical_power',
		owner: 'copManager',
		type: 'number',
		role: 'value.power',
		unit: 'W',
		min: 0,
		max: 30_000,
		maxAgeSec: 300,
		write: false,
	},
	{
		path: 'Information.16_Efficiency.Live.live_cop',
		owner: 'copManager',
		type: 'number',
		role: 'value',
		min: 0,
		max: 15,
		maxAgeSec: 300,
		write: false,
	},
	{
		path: 'Information.16_Efficiency.Live.lifetime_jaz',
		owner: 'copManager',
		type: 'number',
		role: 'value',
		min: 0,
		max: 15,
		write: false,
	},
	{
		path: 'Information.16_Efficiency.Live.lifetime_jaz_since',
		owner: 'copManager',
		type: 'string',
		role: 'date',
		write: false,
	},
	{
		path: 'Information.16_Efficiency.Live.lifetime_cooling_eer',
		owner: 'copManager',
		type: 'number',
		role: 'value',
		min: 0,
		max: 15,
		write: false,
	},
	{
		path: 'Information.16_Efficiency.Live.live_quality_json',
		owner: 'copManager',
		type: 'string',
		role: 'json',
		write: false,
	},
	{
		path: 'Information.12_SystemInfo.dta_backup_status_json',
		owner: 'dtaBackupManager',
		type: 'string',
		role: 'json',
		write: false,
	},
	{
		path: 'Information.12_SystemInfo.config_validation_json',
		owner: 'configValidator',
		type: 'string',
		role: 'json',
		write: false,
	},
	{
		path: 'Information.12_SystemInfo.history_config_status_json',
		owner: 'historyConfigurator',
		type: 'string',
		role: 'json',
		write: false,
	},
	{
		path: 'Information.12_SystemInfo.hup_status_json',
		owner: 'hupManager',
		type: 'string',
		role: 'json',
		write: false,
	},
	{
		path: 'Information.12_SystemInfo.zip_status_json',
		owner: 'zipManager',
		type: 'string',
		role: 'json',
		write: false,
	},
	{
		path: 'Information.12_SystemInfo.firmware_check_status_json',
		owner: 'updateManager',
		type: 'string',
		role: 'json',
		write: false,
	},
	{
		path: 'Information.18_HeatingCircuits.is_stable_heating',
		owner: 'heatingCircuitManager',
		type: 'boolean',
		role: 'indicator',
		write: false,
	},
	{
		path: 'Information.18_HeatingCircuits.last_stable_snapshot',
		owner: 'heatingCircuitManager',
		type: 'number',
		role: 'value.time',
		write: false,
	},
	{
		path: 'Information.18_HeatingCircuits.avg_circuit_return',
		owner: 'heatingCircuitManager',
		type: 'number',
		role: 'value.temperature',
		unit: '°C',
		write: false,
	},
	{
		path: 'Information.18_HeatingCircuits.max_return_spread',
		owner: 'heatingCircuitManager',
		type: 'number',
		role: 'value.temperature',
		unit: 'K',
		write: false,
	},
	{
		path: 'Information.18_HeatingCircuits.calculated_total_flow_lpm',
		owner: 'heatingCircuitManager',
		type: 'number',
		role: 'value',
		unit: 'l/min',
		write: false,
	},
	{
		path: 'Information.18_HeatingCircuits.calculated_total_flow_lph',
		owner: 'heatingCircuitManager',
		type: 'number',
		role: 'value',
		unit: 'l/h',
		write: false,
	},
	{
		path: 'Information.18_HeatingCircuits.max_transit_time_min',
		owner: 'heatingCircuitManager',
		type: 'number',
		role: 'value',
		unit: 'min',
		write: false,
	},
	{
		path: 'Information.18_HeatingCircuits.effective_stabilize_min',
		owner: 'heatingCircuitManager',
		type: 'number',
		role: 'value',
		unit: 'min',
		write: false,
	},
	{
		path: 'Information.18_HeatingCircuits.circuits_summary_json',
		owner: 'heatingCircuitManager',
		type: 'string',
		role: 'json',
		write: false,
	},
];

/**
 * Mapping-Katalog für alle statischen Luxtronik- und Adapter-States.
 */
export const STATE_MAPPING: Record<string, StateDefinition> = {
	...INFO_MAPPING,
	...SETTINGS_MAPPING,
	...TABLESINFO_MAPPING,
	...TABLESSETTINGS_MAPPING,
	...ACTIONS_MAPPING,
};

/** Typisierter Schlüsselname für statische Einträge in `STATE_MAPPING`. */
export type StateKey = keyof typeof STATE_MAPPING;

// Runtime Injection für fehlende symbolische IDs (niemals für explizite `modbus_only`-States!)
for (const key of Object.keys(STATE_MAPPING)) {
	const entry = STATE_MAPPING[key];
	if (!entry.luxWriteId && entry.capability !== 'modbus_only') {
		entry.luxWriteId = key;
	}
}

/**
 * Prüft zur Laufzeit, ob ein beliebiger Schlüssel im `STATE_MAPPING` existiert.
 *
 * @param key - Zu prüfender Schlüsselstring.
 * @returns true, wenn der Schlüssel eine bekannte Definition besitzt.
 */
export function isKnownStateKey(key: string): key is StateKey {
	return typeof key === 'string' && Object.prototype.hasOwnProperty.call(STATE_MAPPING, key);
}

/**
 * Ermittelt die effektive Kanal- und Ausführungsfähigkeit einer `StateDefinition`.
 * Erkennt sowohl explizite `capability`-Felder als auch Modbus-Only-Platzhalter sicher.
 *
 * @param def - Die zu klassifizierende `StateDefinition`.
 * @returns Eindeutige `StateChannelCapability`.
 */
export function resolveStateCapability(def: StateDefinition): StateChannelCapability {
	if (def.capability) {
		return def.capability;
	}
	if (def.isDerivedJson) {
		return 'virtual';
	}
	const rawId = def.luxWriteId && /^\d+$/.test(def.luxWriteId.trim()) ? parseInt(def.luxWriteId.trim(), 10) : -1;
	if (def.modbus && (rawId < 0 || PLACEHOLDER_NATIVE_IDS.has(rawId))) {
		return 'modbus_only';
	}
	if (def.isVirtual) {
		return 'virtual';
	}
	if (def.modbus) {
		return 'native_and_modbus';
	}
	return 'native_only';
}

/**
 * Ermittelt die Protokollunterstützung (`legacy_only`, `shi_only`, `legacy_and_shi` oder `'none'`)
 * für die Modbus-Definition eines Datenpunkts.
 *
 * @param def - Die zu prüfende `StateDefinition`.
 * @returns Protokollunterstützung oder `'none'`.
 */
export function resolveModbusProtocolSupport(def: StateDefinition): ModbusProtocolSupport | 'none' {
	if (!def.modbus) {
		return 'none';
	}
	if (def.modbus.protocolSupport) {
		return def.modbus.protocolSupport;
	}
	if (def.modbus.shiRegister !== undefined) {
		return def.modbus.register >= 10000 ? 'shi_only' : 'legacy_and_shi';
	}
	return def.modbus.register >= 10000 ? 'shi_only' : 'legacy_only';
}

/**
 * Liefert den vollständigen ioBroker-Pfad für einen bekannten Datenpunkt-Schlüssel.
 * Wirft bei unbekanntem Schlüssel einen aussagekräftigen Fehler.
 *
 * @param key - Der Schlüssel des Datenpunkts im Mapping.
 * @returns Der generierte Pfad-String (`<folder>.<key>`).
 */
export function getDpPath(key: StateKey): string {
	if (!isKnownStateKey(key)) {
		throw new Error(`Kritischer Fehler: Datenpunkt-Schlüssel '${String(key)}' existiert nicht im Mapping!`);
	}
	const def = STATE_MAPPING[key];
	return `${def.folder}.${key}`;
}

/**
 * Fehlertolerante Variante von `getDpPath()` für externe oder dynamische Eingaben (wirft nicht).
 *
 * @param key - Zu suchender Datenpunkt-Schlüssel.
 * @returns Generierter Pfad oder null bei unbekanntem Schlüssel.
 */
export function tryGetDpPath(key: string): string | null {
	if (!isKnownStateKey(key)) {
		return null;
	}
	const def = STATE_MAPPING[key];
	return `${def.folder}.${key}`;
}

/**
 * Sucht die reale numerische Luxtronik-Register-/Parameter-ID für einen Schlüssel.
 * Liefert für unbekannte, rein virtuelle, `modbus_only`- und bekannte Platzhalter-IDs konsequent `-1`
 * (verhindert versehentliche native TCP-Schreibzugriffe wie B01).
 *
 * @param key - Der Schlüssel des Datenpunkts im Mapping.
 * @returns Reale numerische Luxtronik-ID oder `-1`.
 */
export function getLuxIdByKey(key: string): number {
	if (!isKnownStateKey(key)) {
		return -1;
	}
	const entry = STATE_MAPPING[key];
	const capability = resolveStateCapability(entry);
	if (capability === 'modbus_only' || capability === 'virtual') {
		return -1;
	}
	if (entry.luxWriteId && /^\d+$/.test(entry.luxWriteId.trim())) {
		const parsed = parseInt(entry.luxWriteId.trim(), 10);
		if (Number.isFinite(parsed) && !PLACEHOLDER_NATIVE_IDS.has(parsed)) {
			return parsed;
		}
	}
	return -1;
}

/**
 * Liefert den verbindlichen Schreibkanal-Vertrag (Discriminated Union) für einen Datenpunkt-Schlüssel.
 *
 * @param key - Der Schlüssel des Datenpunkts im Mapping.
 * @returns Diskriminierter `StateWriteChannelContract`.
 */
export function resolveWriteChannelContract(key: string): StateWriteChannelContract {
	if (!isKnownStateKey(key)) {
		return { kind: 'read_only' };
	}
	const def = STATE_MAPPING[key];
	if (def.write !== true || def.isDerivedJson === true) {
		return { kind: 'read_only' };
	}

	const capability = resolveStateCapability(def);
	if (capability === 'virtual') {
		return { kind: 'virtual_action', handlerRequired: true };
	}

	if (capability === 'modbus_only' && def.modbus) {
		const protocolSupport = resolveModbusProtocolSupport(def);
		if (def.modbus.shiType === 'input' && (def.modbus.register >= 10000 || protocolSupport === 'shi_only')) {
			return { kind: 'read_only' };
		}
		return {
			kind: 'modbus_only',
			modbus: def.modbus,
			protocolSupport: protocolSupport === 'none' ? 'legacy_only' : protocolSupport,
			allowNativeFallback: false,
		};
	}

	const nativeId = getLuxIdByKey(key);
	if (capability === 'native_and_modbus' && def.modbus && nativeId >= 0) {
		const protocolSupport = resolveModbusProtocolSupport(def);
		return {
			kind: 'native_and_modbus',
			luxWriteId: nativeId,
			modbus: def.modbus,
			protocolSupport: protocolSupport === 'none' ? 'legacy_only' : protocolSupport,
		};
	}

	if (nativeId >= 0) {
		return { kind: 'native_only', luxWriteId: nativeId };
	}

	return { kind: 'read_only' };
}

/**
 * Prüft für UI und Objekt-Erzeugung, ob ein Datenpunkt unter dem aktuellen Betriebsmodus
 * und den tatsächlich verfügbaren Hardwarekanälen schreibbar ist.
 *
 * @param key - Datenpunkt-Schlüssel im `STATE_MAPPING`.
 * @param ctx - Laufzeitkontext (Betriebsmodus, Modbus-Verfügbarkeit, SHI-Modus, EEPROM-Schreibsperre).
 * @param ctx.operationMode - Aktiver Betriebsmodus (`readonly`, `simulation`, `native`, `modbus`).
 * @param ctx.modbusAvailable - Ob Modbus TCP aktiv und erreichbar ist.
 * @param ctx.modbusShiActive - Ob der Controller das V3.9x SHI-Protokoll nutzt.
 * @param ctx.modbusNoEepromWrites - Ob native TCP-/EEPROM-Schreibbefehle (CMD 3002) gesperrt sind.
 * @returns true, wenn ein unterstützter Schreibkanal verfügbar ist.
 */
export function isUiWritableForChannel(
	key: string,
	ctx: {
		operationMode: string;
		modbusAvailable: boolean;
		modbusShiActive?: boolean;
		modbusNoEepromWrites?: boolean;
	},
): boolean {
	const contract = resolveWriteChannelContract(key);
	if (contract.kind === 'read_only') {
		return false;
	}
	if (ctx.operationMode === 'readonly') {
		return key === 'Dump_Raw_To_Log' || key === 'Schreibe_Debug_Log' || key === 'check_firmware';
	}
	if (contract.kind === 'virtual_action') {
		return true;
	}
	const isModbusProtocolMatch = (support: ModbusProtocolSupport, shiType?: 'holding' | 'input'): boolean => {
		if (!ctx.modbusAvailable) {
			return false;
		}
		if (ctx.modbusShiActive) {
			if (shiType === 'input') {
				return false;
			}
			return support === 'shi_only' || support === 'legacy_and_shi';
		}
		return support === 'legacy_only' || support === 'legacy_and_shi';
	};
	if (contract.kind === 'modbus_only') {
		return isModbusProtocolMatch(contract.protocolSupport, contract.modbus.shiType);
	}
	if (ctx.operationMode === 'modbus' && ctx.modbusNoEepromWrites === true) {
		if (contract.kind === 'native_only') {
			return false;
		}
		return isModbusProtocolMatch(contract.protocolSupport, contract.modbus.shiType);
	}
	return true;
}

/**
 * Liefert alle bekannten relativen State-Pfade (statisches `STATE_MAPPING` + `DYNAMIC_STATE_SCHEMA`)
 * zur Schema-Prüfung von Webkomponenten und Tests.
 *
 * @returns Sortierte Liste aller bekannten State-Pfade.
 */
export function getAllKnownStatePaths(): string[] {
	const paths = new Set<string>();
	for (const key of Object.keys(STATE_MAPPING)) {
		paths.add(`${STATE_MAPPING[key].folder}.${key}`);
	}
	for (const dyn of DYNAMIC_STATE_SCHEMA) {
		paths.add(dyn.path);
	}
	return Array.from(paths).sort();
}

/**
 * Prüft, ob ein relativer State-Pfad (z. B. aus einer Webkomponente) im gemeinsamen Schema existiert.
 *
 * @param statePath - Relativer Pfad ohne Adapter-Namespace (z. B. `'Information.16_Efficiency.Live.live_cop'`).
 * @returns true, wenn der Pfad statisch oder dynamisch im Schema definiert ist.
 */
export function hasKnownStatePath(statePath: string): boolean {
	if (!statePath || typeof statePath !== 'string') {
		return false;
	}
	if (DYNAMIC_STATE_SCHEMA.some(d => d.path === statePath)) {
		return true;
	}
	const lastDot = statePath.lastIndexOf('.');
	if (lastDot <= 0) {
		return false;
	}
	const folder = statePath.slice(0, lastDot);
	const key = statePath.slice(lastDot + 1);
	return isKnownStateKey(key) && STATE_MAPPING[key].folder === folder;
}
