import { ACTIONS_MAPPING } from './mapping/actions';
import { INFO_MAPPING } from './mapping/info';
import { SETTINGS_MAPPING } from './mapping/settings';
import { TABLESINFO_MAPPING } from './mapping/tablesInfo';
import { TABLESSETTINGS_MAPPING } from './mapping/tablesSettings';
import {
	DYNAMIC_STATE_SCHEMA,
	hasKnownStatePath,
	resolveModbusProtocolSupport,
	resolveStateCapability,
	type DynamicStateContract,
	type StateDefinition,
} from './stateMapping';

/** Schweregrad eines Validierungsfunds in den State-Mappings. */
export type MappingIssueSeverity = 'error' | 'warn';

/**
 * Fachliche Kategorie eines Validierungsfunds zur klaren Trennung von gefährlichen Schreibpfaden,
 * Schemafehlern, absichtlichen Aliasbelegungen und hardwareseitig unverifizierten Registern.
 */
export type MappingIssueCategory = 'dangerous_write_path' | 'schema_error' | 'intentional_alias' | 'unverified';

/**
 * Fehler- und Warncodes des Mapping Validators.
 */
export type MappingIssueCode =
	| 'DUPLICATE_KEY'
	| 'DUPLICATE_LUX_WRITE_ID'
	| 'DUPLICATE_MODBUS_REGISTER'
	| 'DUPLICATE_MODBUS_CONFIG_KEY'
	| 'PLACEHOLDER_LUX_WRITE_ID'
	| 'MODBUS_ONLY_WITH_NATIVE_ID'
	| 'MODBUS_ONLY_MISSING_MODBUS'
	| 'VIRTUAL_WITH_NUMERIC_WRITE_ID'
	| 'DERIVED_JSON_WRITABLE'
	| 'NATIVE_WRITABLE_MISSING_ID'
	| 'INVALID_BOUNDS'
	| 'INVALID_FACTOR'
	| 'INVALID_TIME_SEMANTICS'
	| 'MODBUS_PROTOCOL_MISMATCH'
	| 'MISSING_MODBUS_PROTOCOL_SUPPORT'
	| 'MISSING_DATASOURCE'
	| 'MISSING_UNIT_FOR_MEASUREMENT'
	| 'READONLY_LEVEL_ROLE'
	| 'MISSING_FACTOR_CANDIDATE'
	| 'MISSING_DE_TRANSLATION'
	| 'UNVERIFIED_HARDWARE_REGISTER'
	| 'DUPLICATE_DYNAMIC_STATE_PATH'
	| 'INVALID_DYNAMIC_STATE_CONTRACT'
	| 'UNKNOWN_WEB_STATE_PATH'
	| 'COMPATIBILITY_ALIAS_PATH';

/** Einzelner Fund (Fehler oder Warnung) aus der Mapping-Prüfung. */
export interface MappingIssue {
	/** Schweregrad des Funds */
	severity: MappingIssueSeverity;
	/** Fachliche Kategorie (`dangerous_write_path`, `schema_error`, `intentional_alias`, `unverified`) */
	category: MappingIssueCategory;
	/** Maschinenlesbarer Code des Regelverstoßes */
	code: MappingIssueCode;
	/** Betroffener State-Key oder relativer State-Pfad */
	key: string;
	/** Verständliche Beschreibung für Log oder CLI */
	message: string;
}

/** Zähler je Kategorie für schnelle Auswertung in Tests und CLI-Berichten. */
export interface MappingCategorySummary {
	/** Anzahl kritischer Schreibkanal-/Routing-Befunde */
	dangerous_write_path: number;
	/** Anzahl struktureller Schemafehler */
	schema_error: number;
	/** Anzahl dokumentierter absichtlicher Alias-/Kompatibilitätspfade */
	intentional_alias: number;
	/** Anzahl unverifizierter Hardware-/Übersetzungs-/Metadaten-Hinweise */
	unverified: number;
}

/** Gesamtergebnis einer Validierung aller State-Mappings, dynamischen Verträge und Web-Statepfade. */
export interface MappingValidationResult {
	/** true, wenn keine Fehler (`severity === 'error'`) vorliegen */
	ok: boolean;
	/** Alle gefundenen Fehler */
	errors: MappingIssue[];
	/** Alle gefundenen Warnungen */
	warnings: MappingIssue[];
	/** Aggregierte Zählung aller Befunde nach Kategorie */
	summaryByCategory: MappingCategorySummary;
	/** Gesamtanzahl geprüfter statischer State-Definitionen */
	totalStates: number;
	/** Gesamtanzahl geprüfter dynamischer State-Verträge */
	totalDynamicStates: number;
	/** Gesamtanzahl geprüfter Web-Statepfade */
	totalWebPathsChecked: number;
}

/** Beschreibt eine einzelne Mapping-Quelle samt Dateinamen. */
export interface MappingSourceEntry {
	/** Dateiname für Logs und Fehlermeldungen */
	sourceName: string;
	/** Zuordnung von State-Key zu `StateDefinition` */
	map: Record<string, StateDefinition>;
}

/** Dokumentation eines bewusst erlaubten Webkomponenten-Kompatibilitätspfads. */
export interface AllowedWebCompatibilityPath {
	/** Relativer State-Pfad, den ältere Widgets oder Layouts noch abonnieren dürfen */
	path: string;
	/** Bevorzugter kanonischer Zielpfad im aktuellen Schema */
	canonicalPath: string;
	/** Begründung für die Beibehaltung als Kompatibilitätsalias */
	reason: string;
}

/** Optionale Eingaben für benutzerdefinierte Katalog- und Webpfad-Prüfungen (z. B. in Regressionstests). */
export interface MappingValidationOptions {
	/** Optional abweichende Mapping-Quellen (Standard: alle fünf Adapter-Mapping-Dateien) */
	sources?: ReadonlyArray<MappingSourceEntry>;
	/** Optional abweichendes dynamisches State-Schema (Standard: `DYNAMIC_STATE_SCHEMA`) */
	dynamicStates?: ReadonlyArray<DynamicStateContract>;
	/** Optionale Liste relativer Webkomponenten-Statepfade, die gegen das Schema geprüft werden */
	webStatePaths?: ReadonlyArray<string>;
}

/** Reservierte Luxtronik-TCP-Protokollkommandos, die niemals als Parameter-Write-IDs zulässig sind (B01). */
const RESERVED_PROTOCOL_WRITE_IDS = new Set<number>([3000, 3001, 3002, 3003, 3004, 3005]);

/** Standard-Mapping-Quellen des Adapters. */
const DEFAULT_MAPPING_SOURCES: ReadonlyArray<MappingSourceEntry> = [
	{ sourceName: 'actions.ts', map: ACTIONS_MAPPING },
	{ sourceName: 'info.ts', map: INFO_MAPPING },
	{ sourceName: 'settings.ts', map: SETTINGS_MAPPING },
	{ sourceName: 'tablesInfo.ts', map: TABLESINFO_MAPPING },
	{ sourceName: 'tablesSettings.ts', map: TABLESSETTINGS_MAPPING },
];

/**
 * Bewusst erlaubte Web-Kompatibilitätspfade (keine Fehler, sondern dokumentierte `intentional_alias`-Hinweise).
 */
export const ALLOWED_WEB_COMPATIBILITY_PATHS: ReadonlyArray<AllowedWebCompatibilityPath> = [
	{
		path: 'Information.12_SystemInfo.modbus_status_json',
		canonicalPath: 'Information.12_SystemInfo.modbus_status_json',
		reason: 'Dynamic diagnostics state published on demand by ModbusManager.',
	},
	{
		path: 'Information.12_SystemInfo.notification_status_json',
		canonicalPath: 'Information.12_SystemInfo.notification_status_json',
		reason: 'Dynamic diagnostics state published on demand by NotificationManager.',
	},
];

/**
 * Kanonische Standard-Statepfade der mitgelieferten Webkomponenten (Cockpits, Tuner, Radar, Timeline).
 * Werden bei jedem `validateMappings()`-Lauf automatisch gegen das gemeinsame Schema geprüft.
 */
export const STANDARD_WEB_COMPONENT_STATE_PATHS: ReadonlyArray<string> = [
	'Information.01_Temperatures.temperature_supply',
	'Information.01_Temperatures.temperature_return',
	'Information.01_Temperatures.temperature_target_return',
	'Information.01_Temperatures.temperature_outside',
	'Information.01_Temperatures.Warmwassertemperatur_Ist',
	'Information.01_Temperatures.Warmwassertemperatur_Soll',
	'Information.03_Outputs.VD1out',
	'Information.03_Outputs.HUPout',
	'Information.03_Outputs.ZIPout',
	'Information.03_Outputs.Virtual_ZIP_Status',
	'Information.03_Outputs.Virtual_ZIP_Remaining_Time',
	'Information.06_ErrorLog.Fehlerspeicher',
	'Information.07_Outages.Abschaltungen',
	'Information.08_OperatingState.WP_BZ_akt',
	'Information.08_OperatingState.decision_log_json',
	'Information.08_OperatingState.cycle_optimization_active',
	'Information.08_OperatingState.adapter_override_state',
	'Information.11_Tables.Heating.heatingOperationTimerTableWeek',
	'Information.11_Tables.HotWater.hotWaterTableWeek',
	'Information.11_Tables.Circulation.hotWaterCircPumpTimerTableWeek',
	'Information.12_SystemInfo.current_heat_output',
	'Information.12_SystemInfo.current_power_consumption',
	'Information.12_SystemInfo.write_cycles_today',
	'Information.16_Efficiency.Total.cop_total_today',
	'Information.16_Efficiency.Costs.cost_summary_json',
	'Information.16_Efficiency.Live.live_thermal_power',
	'Information.16_Efficiency.Live.live_electrical_power',
	'Information.16_Efficiency.Live.live_cop',
	'Information.16_Efficiency.Live.live_quality_json',
	'Information.17_PV_Surplus.pv_boost_active',
	'Information.17_PV_Surplus.pv_status_json',
	'Information.18_HeatingCircuits.circuits_summary_json',
	'Settings.02_Heating.heating_curve_end_point',
	'Settings.02_Heating.heating_curve_parallel_offset',
	'Settings.02_Heating.heating_temperature',
	'Settings.02_Heating.thresholdHeatingLimit',
	'Settings.03_HotWater.temperature_hot_water_target',
	'Settings.07_Tables.heatingOperationTimerTableSelected',
	'Settings.07_Tables.hotWaterOperationTimerTableSelected',
	'Settings.07_Tables.hotWaterCircPumpTimerTableSelected',
	'Actions.Activate_Zip',
	'Actions.action_last_result_json',
];

/** Erwartete physikalische Einheiten für zentrale Mess- und Sollwert-Rollen. */
const EXPECTED_UNITS_BY_ROLE: Readonly<Record<string, ReadonlyArray<string>>> = {
	'value.temperature': ['°C', 'K'],
	'level.temperature': ['°C', 'K'],
	'value.power': ['W', 'kW'],
	'value.power.consumption': ['W', 'kW'],
	'value.energy.consumed': ['kWh', 'Wh'],
	'level.voltage': ['V'],
	'value.pressure': ['bar'],
};

/**
 * Prüft, ob ein Wert als reine nicht-negative Ganzzahl formatiert ist.
 *
 * @param raw - Zu prüfender String.
 * @returns Geparste Ganzzahl oder `null`.
 */
function parseStrictUint(raw: string | undefined): number | null {
	if (typeof raw !== 'string') {
		return null;
	}
	const trimmed = raw.trim();
	if (!/^\d+$/.test(trimmed)) {
		return null;
	}
	const parsed = Number(trimmed);
	return Number.isSafeInteger(parsed) ? parsed : null;
}

/**
 * Prüft einen einzelnen State-Key und seine Definition auf Kanal-, Schreib-, Grenz-, Einheiten- und Protokollkonsistenz.
 *
 * @param sourceName - Name der Mapping-Datei.
 * @param key - Schlüssel des Datenpunkts.
 * @param def - `StateDefinition` aus dem Mapping.
 * @param trackers - Gemeinsame Nachverfolgungstabellen für Keys, IDs und Modbus-Zuordnungen.
 * @param trackers.seenKeys - Bereits gesehene State-Keys auf Quelldatei.
 * @param trackers.seenLuxIds - Bereits gesehene Luxtronik-IDs je `dataSource`-Namespace.
 * @param trackers.seenModbusRegs - Bereits gesehene Modbus-Register.
 * @param trackers.seenModbusConfigKeys - Bereits gesehene Modbus-Konfigurationsschlüssel.
 * @param issues - Ziel-Array für erkannte Probleme.
 */
function validateSingleEntry(
	sourceName: string,
	key: string,
	def: StateDefinition,
	trackers: {
		seenKeys: Map<string, string>;
		seenLuxIds: Map<string, { key: string; source: string }>;
		seenModbusRegs: Map<string, { key: string; source: string }>;
		seenModbusConfigKeys: Map<string, { key: string; source: string; register: number; shiType: string }>;
	},
	issues: MappingIssue[],
): void {
	const { seenKeys, seenLuxIds, seenModbusRegs, seenModbusConfigKeys } = trackers;
	const capability = resolveStateCapability(def);
	const numericLuxId = parseStrictUint(def.luxWriteId);

	// 1. Doppelte State-Keys über alle Mapping-Dateien hinweg
	const prevKeySource = seenKeys.get(key);
	if (prevKeySource) {
		issues.push({
			severity: 'error',
			category: 'schema_error',
			code: 'DUPLICATE_KEY',
			key,
			message: `[${sourceName}] Duplicate state key '${key}' (already defined in ${prevKeySource}).`,
		});
	} else {
		seenKeys.set(key, sourceName);
	}

	// 2. P0: Explizite Kanal- und Schreibzulässigkeit (B01-Schutz)
	if (def.capability === 'modbus_only') {
		if (!def.modbus) {
			issues.push({
				severity: 'error',
				category: 'dangerous_write_path',
				code: 'MODBUS_ONLY_MISSING_MODBUS',
				key,
				message: `[${sourceName}] State '${key}' is marked capability='modbus_only' but defines no modbus register.`,
			});
		}
		if (numericLuxId !== null) {
			issues.push({
				severity: 'error',
				category: 'dangerous_write_path',
				code: 'MODBUS_ONLY_WITH_NATIVE_ID',
				key,
				message: `[${sourceName}] Modbus-only state '${key}' must not define numeric luxWriteId '${numericLuxId}' (prevents B01 native TCP fallback).`,
			});
		}
	}

	if (def.isVirtual === true && def.write === true && numericLuxId !== null) {
		issues.push({
			severity: 'error',
			category: 'dangerous_write_path',
			code: 'VIRTUAL_WITH_NUMERIC_WRITE_ID',
			key,
			message: `[${sourceName}] Writable virtual action/state '${key}' must not define numeric luxWriteId '${numericLuxId}'.`,
		});
	}

	if (def.isDerivedJson === true && def.write === true) {
		issues.push({
			severity: 'error',
			category: 'dangerous_write_path',
			code: 'DERIVED_JSON_WRITABLE',
			key,
			message: `[${sourceName}] Derived JSON state '${key}' must be read-only (write: false).`,
		});
	}

	if (numericLuxId !== null) {
		const isReservedOrPlaceholder = numericLuxId >= 9000 || RESERVED_PROTOCOL_WRITE_IDS.has(numericLuxId);
		if (isReservedOrPlaceholder) {
			issues.push({
				severity: def.write === true ? 'error' : 'warn',
				category: def.write === true ? 'dangerous_write_path' : 'unverified',
				code: 'PLACEHOLDER_LUX_WRITE_ID',
				key,
				message: `[${sourceName}] State '${key}' uses placeholder/reserved numeric luxWriteId '${numericLuxId}' (B01 / >= 9000 risk).`,
			});
		}
	}

	if (
		def.write === true &&
		(capability === 'native_only' || capability === 'native_and_modbus') &&
		numericLuxId === null
	) {
		issues.push({
			severity: 'error',
			category: 'dangerous_write_path',
			code: 'NATIVE_WRITABLE_MISSING_ID',
			key,
			message: `[${sourceName}] Writable native state '${key}' (${capability}) is missing a valid numeric luxWriteId.`,
		});
	}

	// 3. Doppelte luxWriteId bei nicht-virtuellen States (getrennt nach dataSource-Namespace)
	if (!def.isVirtual && def.capability !== 'modbus_only' && def.luxWriteId) {
		const trimmedId = def.luxWriteId.trim();
		const ns = def.dataSource ?? 'default';
		const idBucket = `${ns}:${trimmedId}`;
		const prevId = seenLuxIds.get(idBucket);

		if (prevId) {
			issues.push({
				severity: 'warn',
				category: 'intentional_alias',
				code: 'DUPLICATE_LUX_WRITE_ID',
				key,
				message: `[${sourceName}] Duplicate luxWriteId '${trimmedId}' (${ns}) on '${key}' (also used by '${prevId.key}' in ${prevId.source}).`,
			});
		} else {
			seenLuxIds.set(idBucket, { key, source: sourceName });
		}
	}

	if (!def.isVirtual && def.capability !== 'modbus_only' && numericLuxId !== null && !def.dataSource) {
		issues.push({
			severity: 'warn',
			category: 'unverified',
			code: 'MISSING_DATASOURCE',
			key,
			message: `[${sourceName}] Non-virtual state '${key}' has numeric luxWriteId '${numericLuxId}' without explicit dataSource.`,
		});
	}

	// 4. Modbus-Register, configKey & Legacy-/SHI-Protokollkonsistenz prüfen
	if (def.modbus) {
		const resolvedProto = resolveModbusProtocolSupport(def);

		// Reine SHI-Input-Register (FC04 ohne schreibbares Legacy-Coil/Holding) sind strikt schreibgeschützt
		const isDirectShiInput =
			def.modbus.shiType === 'input' && (def.modbus.register >= 10000 || resolvedProto === 'shi_only');
		if (isDirectShiInput && def.write === true) {
			issues.push({
				severity: 'error',
				category: 'dangerous_write_path',
				code: 'MODBUS_PROTOCOL_MISMATCH',
				key,
				message: `[${sourceName}] State '${key}' maps to read-only SHI input register ${def.modbus.shiRegister ?? def.modbus.register} (FC04) but sets write=true.`,
			});
		}

		// Bitmaske auf gültigen 16-Bit-Bereich prüfen
		if (
			def.modbus.shiBitMask !== undefined &&
			(!Number.isInteger(def.modbus.shiBitMask) || def.modbus.shiBitMask <= 0 || def.modbus.shiBitMask > 0xffff)
		) {
			issues.push({
				severity: 'error',
				category: 'schema_error',
				code: 'MODBUS_PROTOCOL_MISMATCH',
				key,
				message: `[${sourceName}] State '${key}' defines invalid shiBitMask (${String(def.modbus.shiBitMask)}; expected integer 1..65535).`,
			});
		}

		const bitSuffix = def.modbus.shiBitMask !== undefined ? `:bit${def.modbus.shiBitMask}` : '';
		const effectiveRegType =
			def.modbus.register >= 10000 && def.modbus.shiType ? def.modbus.shiType : def.modbus.type;
		const regKey = `${effectiveRegType}:${def.modbus.register}${bitSuffix}`;
		const prevReg = seenModbusRegs.get(regKey);
		if (prevReg) {
			issues.push({
				severity: 'warn',
				category: 'intentional_alias',
				code: 'DUPLICATE_MODBUS_REGISTER',
				key,
				message: `[${sourceName}] Duplicate Modbus ${regKey} on '${key}' (also used by '${prevReg.key}' in ${prevReg.source}).`,
			});
		} else {
			seenModbusRegs.set(regKey, { key, source: sourceName });
		}

		if (def.modbus.configKey) {
			const effectiveShiType = def.modbus.shiType ?? def.modbus.type;
			const prevCfg = seenModbusConfigKeys.get(def.modbus.configKey);
			const isDerivedBitOnSameRegister =
				def.modbus.shiBitMask !== undefined &&
				prevCfg !== undefined &&
				prevCfg.register === def.modbus.register &&
				prevCfg.shiType === effectiveShiType;

			if (prevCfg && !isDerivedBitOnSameRegister) {
				issues.push({
					severity: 'warn',
					category: 'intentional_alias',
					code: 'DUPLICATE_MODBUS_CONFIG_KEY',
					key,
					message: `[${sourceName}] Duplicate Modbus configKey '${def.modbus.configKey}' on '${key}' (also used by '${prevCfg.key}' in ${prevCfg.source}).`,
				});
			} else if (!prevCfg) {
				seenModbusConfigKeys.set(def.modbus.configKey, {
					key,
					source: sourceName,
					register: def.modbus.register,
					shiType: effectiveShiType,
				});
			}
		}

		if (def.modbus.shiRegister !== undefined) {
			const shiKey = `shi:${def.modbus.shiType ?? def.modbus.type}:${def.modbus.shiRegister}${bitSuffix}`;
			const prevShi = seenModbusRegs.get(shiKey);
			if (prevShi) {
				issues.push({
					severity: 'warn',
					category: 'intentional_alias',
					code: 'DUPLICATE_MODBUS_REGISTER',
					key,
					message: `[${sourceName}] Duplicate Modbus ${shiKey} on '${key}' (also used by '${prevShi.key}' in ${prevShi.source}).`,
				});
			} else {
				seenModbusRegs.set(shiKey, { key, source: sourceName });
			}
		}

		if (!def.modbus.protocolSupport) {
			issues.push({
				severity: 'warn',
				category: 'unverified',
				code: 'MISSING_MODBUS_PROTOCOL_SUPPORT',
				key,
				message: `[${sourceName}] Modbus mapping on '${key}' omits explicit protocolSupport ('legacy_only' | 'shi_only' | 'legacy_and_shi').`,
			});
		}

		if (
			(resolvedProto === 'shi_only' && def.modbus.shiRegister === undefined && def.modbus.register < 10000) ||
			(resolvedProto === 'legacy_and_shi' && def.modbus.shiRegister === undefined) ||
			(def.modbus.shiModeRegister !== undefined && def.modbus.shiModeValue === undefined)
		) {
			issues.push({
				severity: 'error',
				category: 'schema_error',
				code: 'MODBUS_PROTOCOL_MISMATCH',
				key,
				message: `[${sourceName}] Inconsistent Modbus Legacy/SHI declaration on '${key}' (protocolSupport='${resolvedProto}', register=${def.modbus.register}, shiRegister=${String(def.modbus.shiRegister)}).`,
			});
		}
	}

	// 5. Grenzen (`min`/`max`), Faktor & Zeitsemantik prüfen
	if (def.min !== undefined && !Number.isFinite(def.min)) {
		issues.push({
			severity: 'error',
			category: 'schema_error',
			code: 'INVALID_BOUNDS',
			key,
			message: `[${sourceName}] State '${key}' defines non-finite min bound (${String(def.min)}).`,
		});
	}
	if (def.max !== undefined && !Number.isFinite(def.max)) {
		issues.push({
			severity: 'error',
			category: 'schema_error',
			code: 'INVALID_BOUNDS',
			key,
			message: `[${sourceName}] State '${key}' defines non-finite max bound (${String(def.max)}).`,
		});
	}
	if (
		def.min !== undefined &&
		def.max !== undefined &&
		Number.isFinite(def.min) &&
		Number.isFinite(def.max) &&
		def.min > def.max
	) {
		issues.push({
			severity: 'error',
			category: 'schema_error',
			code: 'INVALID_BOUNDS',
			key,
			message: `[${sourceName}] State '${key}' has inverted bounds (min=${def.min} > max=${def.max}).`,
		});
	}

	if (def.factor !== undefined && (!Number.isFinite(def.factor) || def.factor <= 0)) {
		issues.push({
			severity: 'error',
			category: 'schema_error',
			code: 'INVALID_FACTOR',
			key,
			message: `[${sourceName}] State '${key}' defines invalid scaling factor (${String(def.factor)}; must be finite and > 0).`,
		});
	}

	if (def.isDurationFormat === true && def.type !== 'string') {
		issues.push({
			severity: 'error',
			category: 'schema_error',
			code: 'INVALID_TIME_SEMANTICS',
			key,
			message: `[${sourceName}] State '${key}' sets isDurationFormat=true but type='${def.type}' (expected 'string').`,
		});
	}

	if (
		def.timeSemantics === 'clock_time' &&
		((def.min !== undefined && def.min < 0) || (def.max !== undefined && def.max > 86400))
	) {
		issues.push({
			severity: 'error',
			category: 'schema_error',
			code: 'INVALID_TIME_SEMANTICS',
			key,
			message: `[${sourceName}] Clock-time state '${key}' exceeds 0..86400 s day range (min=${String(def.min)}, max=${String(def.max)}).`,
		});
	}

	// 6. Einheiten- und Rollenkonsistenz
	const expectedUnits = EXPECTED_UNITS_BY_ROLE[def.role];
	if (expectedUnits && (!def.unit || !expectedUnits.includes(def.unit))) {
		issues.push({
			severity: 'warn',
			category: 'unverified',
			code: 'MISSING_UNIT_FOR_MEASUREMENT',
			key,
			message: `[${sourceName}] State '${key}' has role '${def.role}' with unit '${def.unit ?? ''}' (expected one of: ${expectedUnits.join(', ')}).`,
		});
	}

	if (def.write === false && typeof def.role === 'string' && def.role.startsWith('level')) {
		issues.push({
			severity: 'warn',
			category: 'unverified',
			code: 'READONLY_LEVEL_ROLE',
			key,
			message: `[${sourceName}] State '${key}' has write=false but role '${def.role}' (consider role 'value').`,
		});
	}

	// 7. Strom-Einheit ohne Skalierungsfaktor prüfen
	if (!def.isVirtual && def.type === 'number' && def.unit === 'A' && def.factor === undefined) {
		issues.push({
			severity: 'warn',
			category: 'unverified',
			code: 'MISSING_FACTOR_CANDIDATE',
			key,
			message: `[${sourceName}] State '${key}' has unit 'A' without explicit factor — verify hardware scaling.`,
		});
	}

	// 8. Hardwareseitig unverifizierte Register explizit als 'unverified' trennen
	if (typeof def.availabilityNote === 'string' && /hardware verification required/i.test(def.availabilityNote)) {
		issues.push({
			severity: 'warn',
			category: 'unverified',
			code: 'UNVERIFIED_HARDWARE_REGISTER',
			key,
			message: `[${sourceName}] State '${key}' is marked as hardware-unverified (${def.availabilityNote}).`,
		});
	}

	// 9. Fehlende deutsche Übersetzung bei lokalisierten Namen prüfen
	if (typeof def.name === 'object' && def.name !== null && def.name.en && !def.name.de) {
		issues.push({
			severity: 'warn',
			category: 'unverified',
			code: 'MISSING_DE_TRANSLATION',
			key,
			message: `[${sourceName}] State '${key}' defines English name '${def.name.en}' without German 'de' translation.`,
		});
	}
}

/**
 * Validiert alle dynamischen Manager-Verträge (`DYNAMIC_STATE_SCHEMA`) auf Duplikate,
 * Schreibschutz, Einheitenkonsistenz (inkl. W01 `W` für Live-Leistung) und gültige Grenzen.
 *
 * @param dynamicStates - Liste der dynamischen Verträge.
 * @param issues - Ziel-Array für erkannte Probleme.
 */
function validateDynamicStateContracts(
	dynamicStates: ReadonlyArray<DynamicStateContract>,
	issues: MappingIssue[],
): void {
	const seenDynamicPaths = new Set<string>();

	for (const entry of dynamicStates) {
		if (!entry.path || typeof entry.path !== 'string') {
			issues.push({
				severity: 'error',
				category: 'schema_error',
				code: 'INVALID_DYNAMIC_STATE_CONTRACT',
				key: String(entry.path),
				message: '[dynamicSchema] Dynamic state contract is missing a valid relative path.',
			});
			continue;
		}

		if (seenDynamicPaths.has(entry.path)) {
			issues.push({
				severity: 'error',
				category: 'schema_error',
				code: 'DUPLICATE_DYNAMIC_STATE_PATH',
				key: entry.path,
				message: `[dynamicSchema] Duplicate dynamic state path '${entry.path}'.`,
			});
		} else {
			seenDynamicPaths.add(entry.path);
		}

		if (
			entry.min !== undefined &&
			entry.max !== undefined &&
			(!Number.isFinite(entry.min) || !Number.isFinite(entry.max) || entry.min > entry.max)
		) {
			issues.push({
				severity: 'error',
				category: 'schema_error',
				code: 'INVALID_BOUNDS',
				key: entry.path,
				message: `[dynamicSchema] Dynamic state '${entry.path}' defines invalid bounds (min=${entry.min}, max=${entry.max}).`,
			});
		}

		// W01: Live-Leistungs-States müssen strikt in Watt ('W') geführt werden
		if (
			(entry.path.endsWith('.live_thermal_power') || entry.path.endsWith('.live_electrical_power')) &&
			entry.unit !== 'W'
		) {
			issues.push({
				severity: 'error',
				category: 'schema_error',
				code: 'INVALID_DYNAMIC_STATE_CONTRACT',
				key: entry.path,
				message: `[dynamicSchema] Live power state '${entry.path}' must use unit 'W' (W01), got '${entry.unit ?? ''}'.`,
			});
		}
	}
}

/**
 * Prüft eine Liste relativer Webkomponenten-Statepfade gegen das gemeinsame Schema
 * (`STATE_MAPPING`, `DYNAMIC_STATE_SCHEMA` und `ALLOWED_WEB_COMPATIBILITY_PATHS`).
 *
 * @param webPaths - Relative State-Pfade ohne Adapter-Namespace.
 * @returns Liste aller Befunde (`UNKNOWN_WEB_STATE_PATH` als `error`, erlaubte Aliase als `warn`/`intentional_alias`).
 */
export function validateWebStatePaths(webPaths: ReadonlyArray<string>): MappingIssue[] {
	const issues: MappingIssue[] = [];
	const compatByPath = new Map<string, AllowedWebCompatibilityPath>(
		ALLOWED_WEB_COMPATIBILITY_PATHS.map(entry => [entry.path, entry]),
	);

	for (const rawPath of webPaths) {
		const path = typeof rawPath === 'string' ? rawPath.trim() : '';
		if (!path) {
			issues.push({
				severity: 'error',
				category: 'schema_error',
				code: 'UNKNOWN_WEB_STATE_PATH',
				key: String(rawPath),
				message: '[webSchema] Empty or invalid web component state path.',
			});
			continue;
		}

		if (hasKnownStatePath(path)) {
			continue;
		}

		const compat = compatByPath.get(path);
		if (compat) {
			issues.push({
				severity: 'warn',
				category: 'intentional_alias',
				code: 'COMPATIBILITY_ALIAS_PATH',
				key: path,
				message: `[webSchema] Allowed compatibility path '${path}' -> '${compat.canonicalPath}' (${compat.reason}).`,
			});
			continue;
		}

		issues.push({
			severity: 'error',
			category: 'schema_error',
			code: 'UNKNOWN_WEB_STATE_PATH',
			key: path,
			message: `[webSchema] Web component subscribes to unknown state path '${path}' (not present in STATE_MAPPING, DYNAMIC_STATE_SCHEMA, or ALLOWED_WEB_COMPATIBILITY_PATHS).`,
		});
	}

	return issues;
}

/**
 * Validiert alle statischen State-Mappings, dynamischen Manager-Verträge (`DYNAMIC_STATE_SCHEMA`)
 * und Webkomponenten-Statepfade auf Kanalzulässigkeit (P0/B01), Grenzen, Einheiten, Protokollkonsistenz
 * und klassifizierte Warnkategorien.
 *
 * @param options - Optionale Overrides für Tests (Quellen, dynamische Verträge, Web-Statepfade).
 * @returns Aggregiertes Prüfergebnis mit Fehlern, Warnungen, Kategoriezählern und Gesamtanzahlen.
 */
export function validateMappings(options: MappingValidationOptions = {}): MappingValidationResult {
	const sources = options.sources ?? DEFAULT_MAPPING_SOURCES;
	const dynamicStates = options.dynamicStates ?? DYNAMIC_STATE_SCHEMA;
	const webStatePaths = options.webStatePaths ?? STANDARD_WEB_COMPONENT_STATE_PATHS;

	const issues: MappingIssue[] = [];
	const trackers = {
		seenKeys: new Map<string, string>(),
		seenLuxIds: new Map<string, { key: string; source: string }>(),
		seenModbusRegs: new Map<string, { key: string; source: string }>(),
		seenModbusConfigKeys: new Map<string, { key: string; source: string; register: number; shiType: string }>(),
	};

	let totalStates = 0;

	for (const { sourceName, map } of sources) {
		for (const [key, def] of Object.entries(map)) {
			totalStates++;
			validateSingleEntry(sourceName, key, def, trackers, issues);
		}
	}

	validateDynamicStateContracts(dynamicStates, issues);
	issues.push(...validateWebStatePaths(webStatePaths));

	const errors = issues.filter(i => i.severity === 'error');
	const warnings = issues.filter(i => i.severity === 'warn');

	const summaryByCategory: MappingCategorySummary = {
		dangerous_write_path: 0,
		schema_error: 0,
		intentional_alias: 0,
		unverified: 0,
	};
	for (const issue of issues) {
		summaryByCategory[issue.category] += 1;
	}

	return {
		ok: errors.length === 0,
		errors,
		warnings,
		summaryByCategory,
		totalStates,
		totalDynamicStates: dynamicStates.length,
		totalWebPathsChecked: webStatePaths.length,
	};
}
