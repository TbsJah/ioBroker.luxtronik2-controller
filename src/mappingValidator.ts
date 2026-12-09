import { ACTIONS_MAPPING } from './mapping/actions';
import { INFO_MAPPING } from './mapping/info';
import { SETTINGS_MAPPING } from './mapping/settings';
import { TABLESINFO_MAPPING } from './mapping/tablesInfo';
import { TABLESSETTINGS_MAPPING } from './mapping/tablesSettings';
import type { StateDefinition } from './stateMapping';

/**
 * Schweregrad eines Validierungsfunds in den State-Mappings.
 */
export type MappingIssueSeverity = 'error' | 'warn';

/**
 * Fehler- und Warncodes des Mapping Validators.
 */
export type MappingIssueCode =
	| 'DUPLICATE_KEY'
	| 'DUPLICATE_LUX_WRITE_ID'
	| 'DUPLICATE_MODBUS_REGISTER'
	| 'DUPLICATE_MODBUS_CONFIG_KEY'
	| 'PLACEHOLDER_LUX_WRITE_ID'
	| 'READONLY_LEVEL_ROLE'
	| 'MISSING_FACTOR_CANDIDATE'
	| 'MISSING_DE_TRANSLATION';

/**
 * Einzelner Fund (Fehler oder Warnung) aus der Mapping-Prüfung.
 */
export interface MappingIssue {
	/** Schweregrad des Funds */
	severity: MappingIssueSeverity;
	/** Maschinenlesbarer Code des Regelverstoßes */
	code: MappingIssueCode;
	/** Betroffener State-Key */
	key: string;
	/** Verständliche Beschreibung für Log oder CLI */
	message: string;
}

/**
 * Gesamtergebnis einer Validierung aller State-Mappings.
 */
export interface MappingValidationResult {
	/** true, wenn keine Fehler (severity === 'error') vorliegen */
	ok: boolean;
	/** Alle gefundenen Fehler */
	errors: MappingIssue[];
	/** Alle gefundenen Warnungen */
	warnings: MappingIssue[];
	/** Gesamtanzahl geprüfter State-Definitionen */
	totalStates: number;
}

/**
 * Beschreibt eine einzelne Mapping-Quelle samt Dateinamen.
 */
interface MappingSourceEntry {
	/** Dateiname für Logs und Fehlermeldungen */
	sourceName: string;
	/** Zuordnung von State-Key zu State-Definition */
	map: Record<string, StateDefinition>;
}

const MAPPING_SOURCES: MappingSourceEntry[] = [
	{ sourceName: 'actions.ts', map: ACTIONS_MAPPING },
	{ sourceName: 'info.ts', map: INFO_MAPPING },
	{ sourceName: 'settings.ts', map: SETTINGS_MAPPING },
	{ sourceName: 'tablesInfo.ts', map: TABLESINFO_MAPPING },
	{ sourceName: 'tablesSettings.ts', map: TABLESSETTINGS_MAPPING },
];

/**
 * Prüft einen einzelnen State-Key und seine Definition auf Struktur- und Konfigurationsprobleme.
 *
 * @param sourceName Name der Mapping-Datei.
 * @param key Schlüssel des Datenpunkts.
 * @param def State-Definition aus dem Mapping.
 * @param trackers Gemeinsame Nachverfolgungstabellen für Keys, IDs und Modbus-Zuordnungen.
 * @param trackers.seenKeys Map bereits gesehener State-Keys auf die Quelldatei.
 * @param trackers.seenLuxIds Map bereits gesehener Luxtronik-Write-IDs auf Key und Quelldatei.
 * @param trackers.seenModbusRegs Map bereits gesehener Modbus-Register auf Key und Quelldatei.
 * @param trackers.seenModbusConfigKeys Map bereits gesehener Modbus-ConfigKeys auf Key und Quelldatei.
 * @param issues Ziel-Array für erkannte Probleme.
 */
function validateSingleEntry(
	sourceName: string,
	key: string,
	def: StateDefinition,
	trackers: {
		seenKeys: Map<string, string>;
		seenLuxIds: Map<string, { key: string; source: string }>;
		seenModbusRegs: Map<string, { key: string; source: string }>;
		seenModbusConfigKeys: Map<string, { key: string; source: string }>;
	},
	issues: MappingIssue[],
): void {
	const { seenKeys, seenLuxIds, seenModbusRegs, seenModbusConfigKeys } = trackers;

	// 1. Doppelte State-Keys über alle Mapping-Dateien hinweg
	const prevKeySource = seenKeys.get(key);
	if (prevKeySource) {
		issues.push({
			severity: 'error',
			code: 'DUPLICATE_KEY',
			key,
			message: `[${sourceName}] Duplicate state key '${key}' (already defined in ${prevKeySource}).`,
		});
	} else {
		seenKeys.set(key, sourceName);
	}

	// 2. Doppelte luxWriteId bei nicht-virtuellen States (getrennt nach dataSource-Namespace)
	if (!def.isVirtual && def.luxWriteId) {
		const trimmedId = def.luxWriteId.trim();
		const ns = def.dataSource ?? 'default';
		const idBucket = `${ns}:${trimmedId}`;
		const prevId = seenLuxIds.get(idBucket);

		if (prevId) {
			issues.push({
				severity: 'warn',
				code: 'DUPLICATE_LUX_WRITE_ID',
				key,
				message: `[${sourceName}] Duplicate luxWriteId '${trimmedId}' (${ns}) on '${key}' (also used by '${prevId.key}' in ${prevId.source}).`,
			});
		} else {
			seenLuxIds.set(idBucket, { key, source: sourceName });
		}

		// Platzhalter-IDs (>= 9000) kennzeichnen
		if (/^\d+$/.test(trimmedId) && Number(trimmedId) >= 9000) {
			issues.push({
				severity: 'warn',
				code: 'PLACEHOLDER_LUX_WRITE_ID',
				key,
				message: `[${sourceName}] Placeholder luxWriteId '${trimmedId}' on '${key}' — verify if a real hardware ID is needed.`,
			});
		}
	}

	// 3. Modbus-Register & configKey prüfen
	if (def.modbus) {
		const regKey = `${def.modbus.type}:${def.modbus.register}`;
		const prevReg = seenModbusRegs.get(regKey);
		if (prevReg) {
			issues.push({
				severity: 'warn',
				code: 'DUPLICATE_MODBUS_REGISTER',
				key,
				message: `[${sourceName}] Duplicate Modbus ${regKey} on '${key}' (also used by '${prevReg.key}' in ${prevReg.source}).`,
			});
		} else {
			seenModbusRegs.set(regKey, { key, source: sourceName });
		}

		if (def.modbus.configKey) {
			const prevCfg = seenModbusConfigKeys.get(def.modbus.configKey);
			if (prevCfg) {
				issues.push({
					severity: 'warn',
					code: 'DUPLICATE_MODBUS_CONFIG_KEY',
					key,
					message: `[${sourceName}] Duplicate Modbus configKey '${def.modbus.configKey}' on '${key}' (also used by '${prevCfg.key}' in ${prevCfg.source}).`,
				});
			} else {
				seenModbusConfigKeys.set(def.modbus.configKey, { key, source: sourceName });
			}
		}
		if (def.modbus.shiRegister !== undefined) {
			const shiKey = `shi:${def.modbus.shiType ?? def.modbus.type}:${def.modbus.shiRegister}`;
			const prevShi = seenModbusRegs.get(shiKey);
			if (prevShi) {
				issues.push({
					severity: 'warn',
					code: 'DUPLICATE_MODBUS_REGISTER',
					key,
					message: `[${sourceName}] Duplicate Modbus ${shiKey} on '${key}' (also used by '${prevShi.key}' in ${prevShi.source}).`,
				});
			} else {
				seenModbusRegs.set(shiKey, { key, source: sourceName });
			}
		}
	}

	// 4. Schreibgeschützte States mit Rolle 'level'
	if (def.write === false && typeof def.role === 'string' && def.role.startsWith('level')) {
		issues.push({
			severity: 'warn',
			code: 'READONLY_LEVEL_ROLE',
			key,
			message: `[${sourceName}] State '${key}' has write=false but role '${def.role}' (consider role 'value').`,
		});
	}

	// 5. Strom-Einheit ohne Skalierungsfaktor prüfen
	if (!def.isVirtual && def.type === 'number' && def.unit === 'A' && def.factor === undefined) {
		issues.push({
			severity: 'warn',
			code: 'MISSING_FACTOR_CANDIDATE',
			key,
			message: `[${sourceName}] State '${key}' has unit 'A' without explicit factor — verify hardware scaling.`,
		});
	}

	// 6. Fehlende deutsche Übersetzung bei lokalisierten Namen prüfen
	if (typeof def.name === 'object' && def.name !== null && def.name.en && !def.name.de) {
		issues.push({
			severity: 'warn',
			code: 'MISSING_DE_TRANSLATION',
			key,
			message: `[${sourceName}] State '${key}' defines English name '${def.name.en}' without German 'de' translation.`,
		});
	}
}

/**
 * Validiert alle State-Mappings auf doppelte Keys, kollidierende Luxtronik-IDs,
 * doppelte Modbus-Register/ConfigKeys sowie Typ-, Rollen- und Übersetzungshinweise.
 *
 * @returns Aggregiertes Prüfergebnis mit Fehlern, Warnungen und Gesamtanzahl.
 */
export function validateMappings(): MappingValidationResult {
	const issues: MappingIssue[] = [];
	const trackers = {
		seenKeys: new Map<string, string>(),
		seenLuxIds: new Map<string, { key: string; source: string }>(),
		seenModbusRegs: new Map<string, { key: string; source: string }>(),
		seenModbusConfigKeys: new Map<string, { key: string; source: string }>(),
	};

	let totalStates = 0;

	for (const { sourceName, map } of MAPPING_SOURCES) {
		for (const [key, def] of Object.entries(map)) {
			totalStates++;
			validateSingleEntry(sourceName, key, def, trackers, issues);
		}
	}

	const errors = issues.filter(i => i.severity === 'error');
	const warnings = issues.filter(i => i.severity === 'warn');

	return {
		ok: errors.length === 0,
		errors,
		warnings,
		totalStates,
	};
}
