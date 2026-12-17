import type { AdapterInstance } from '@iobroker/adapter-core';
import { writeLog } from './logger';
import { DYNAMIC_STATE_SCHEMA, resolveStateCapability, STATE_MAPPING, type StateDefinition } from './stateMapping';
import type { LuxtronikAdapter } from './types';

// =========================================================
// KONSTANTEN & SCHUTZLISTEN
// =========================================================

const MAX_CUSTOM_LUX_ID = 8999;
const FORBIDDEN_CUSTOM_PARAMETER_IDS = new Set<number>([3000, 3001, 3002, 3003, 3004, 3005]);
const STRICT_FACTOR_NUMBER_REGEX = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;
const ALLOWED_CUSTOM_SOURCES = new Set<string>(['parameter', 'value']);
const ALLOWED_CUSTOM_TYPES = new Set<string>(['number', 'boolean', 'datetime', 'string']);

/** Nutzermetadaten auf `common`, die bei jeder Objekt-Reparatur zwingend erhalten bleiben müssen. */
const PRESERVED_USER_COMMON_KEYS = ['custom', 'smartName', 'alias', 'color', 'icon', 'desc'] as const;

/** Dynamisch verwaltete Objekt-Präfixe, die nicht im statischen `STATE_MAPPING` stehen und vom Cleanup verschont bleiben. */
const PROTECTED_DYNAMIC_PREFIXES = [
	'Custom.',
	'hidden.',
	'Information.18_HeatingCircuits.',
	'Information.16_Efficiency.Live.',
];

const PROTECTED_DYNAMIC_ROOTS = new Set<string>([
	'Custom',
	'hidden',
	'Information.18_HeatingCircuits',
	'Information.16_Efficiency.Live',
]);

/** Dynamisch erzeugte Diagnose- und Live-States aus `DYNAMIC_STATE_SCHEMA` plus Manager-Status-States. */
const PROTECTED_DYNAMIC_EXACT_IDS = new Set<string>([
	...DYNAMIC_STATE_SCHEMA.map(entry => entry.path),
	'Information.12_SystemInfo.modbus_status_json',
	'Information.12_SystemInfo.notification_status_json',
]);

/**
 * Explizite Liste veralteter, nicht mehr erzeugter Manager-Objekte für gezielte Migration beim Start.
 * Nur explizit hier gelistete historische Pfade werden durch `migrateObsoleteManagerObjects()` entfernt.
 */
const OBSOLETE_MANAGER_OBJECT_IDS: ReadonlyArray<string> = [];

/**
 * Bekannte schreibgeschützte native Parameter-IDs (z. B. Energiezähler, Seriennummern, Stufen) aus `STATE_MAPPING`,
 * die auch über `Custom`-Einträge nicht versehentlich schreibbar freigegeben werden dürfen.
 */
const READONLY_NATIVE_PARAM_IDS: ReadonlySet<number> = (() => {
	const ids = new Set<number>();
	for (const def of Object.values(STATE_MAPPING)) {
		if (
			def.dataSource === 'raw_parameter' &&
			def.write !== true &&
			def.luxWriteId &&
			/^\d+$/.test(def.luxWriteId.trim())
		) {
			const num = parseInt(def.luxWriteId.trim(), 10);
			if (Number.isInteger(num) && num >= 0) {
				ids.add(num);
			}
		}
	}
	return ids;
})();

/**
 * Prüft, ob eine lokale ID zu einem dynamisch verwalteten Manager-Bereich gehört.
 *
 * @param localId - Die relative Objekt-ID ohne Adapter-Namespace.
 * @returns True, wenn das Objekt durch eigene Manager verwaltet und beim Standard-Cleanup geschützt wird.
 */
export function isProtectedDynamicId(localId: string): boolean {
	if (PROTECTED_DYNAMIC_ROOTS.has(localId) || PROTECTED_DYNAMIC_EXACT_IDS.has(localId)) {
		return true;
	}
	return PROTECTED_DYNAMIC_PREFIXES.some(prefix => localId.startsWith(prefix));
}

// =========================================================
// TYPEN & INTERFACES
// =========================================================

/**
 * Konfiguration eines benutzerdefinierten Datenpunktes aus den Adapter-Einstellungen.
 */
export interface CustomStateConfig {
	/** Gibt an, ob der benutzerdefinierte Datenpunkt aktiv ist */
	active: boolean;
	/** Die Luxtronik-ID des abzufragenden Parameters oder Wertes */
	luxId?: number | string;
	/** Der vom Benutzer vergebene Klartext-Name */
	name: string;
	/** Die Quelle der Daten (`'parameter'` oder `'value'`) */
	source: 'parameter' | 'value';
	/** Der gewünschte Zieldatentyp im ioBroker */
	type: 'number' | 'boolean' | 'datetime' | 'string';
	/** Optionaler Multiplikator zur Umrechnung (z. B. `0.1`, `"0,1"` oder `"1/3600"`) */
	factor?: number | string | null;
	/** Optionale physikalische Einheit */
	unit?: string;
}

/**
 * Validierter, kollisionsfreier Eintrag für Custom-Datenpunkte.
 * Wird einheitlich für Objekt-Erzeugung, Cleanup, Polling und Schreibzugriffe verwendet.
 */
export interface ValidatedCustomState {
	/** Ursprüngliche Konfiguration aus den Adapter-Einstellungen */
	config: CustomStateConfig;
	/** Bereinigter ioBroker-ID-Name ohne Präfix */
	sanitized: string;
	/** Relative State-ID (`Custom.<sanitized>`) */
	stateId: string;
	/** Numerischer Luxtronik-Index */
	luxId: number;
	/** Geparster numerischer Faktor (oder null, falls nicht gesetzt) */
	parsedFactor: number | null;
	/** Ob dieses Custom-Register nach zentraler Validierung schreibbar sein darf */
	isWritable: boolean;
}

/** Strukturierter Validierungsbefund mit Feldbezug für einen benutzerdefinierten Datenpunkt. */
export interface CustomStateValidationIssue {
	/** 0-basierter Index in `config.custom_states` */
	index: number;
	/** Konkretes Konfigurationsfeld (z. B. `custom_states[0].factor`) */
	field: string;
	/** Schweregrad (`'error'` verwirft den Eintrag, `'warning'` weist auf Einschränkung hin) */
	severity: 'error' | 'warning';
	/** Maschinenlesbarer Befundcode */
	code:
		| 'INVALID_SOURCE'
		| 'INVALID_TYPE'
		| 'INVALID_LUX_ID'
		| 'FORBIDDEN_REGISTER'
		| 'INVALID_NAME'
		| 'NAME_COLLISION'
		| 'INVALID_FACTOR'
		| 'READONLY_PARAMETER_FORCED';
	/** Klartextbeschreibung für Protokoll und Diagnose */
	message: string;
}

/** Gesamtergebnis der zentralen Custom-Datenpunkt-Validierung. */
export interface CustomStateValidationResult {
	/** Alle gültigen, kollisionsfreien Einträge */
	valid: ValidatedCustomState[];
	/** Alle festgestellten Validierungsfehler und Hinweise mit Feldbezug */
	issues: CustomStateValidationIssue[];
}

/** Diskriminiertes Ergebnis des strengen Faktor-Parsers (`parseCustomFactorStrict`). */
export type CustomFactorParseResult =
	| {
			/** Kennzeichnet das Parsing als erfolgreich */
			ok: true;
			/** Geparster Faktor oder null, wenn kein Faktor angegeben wurde */
			value: number | null;
	  }
	| {
			/** Kennzeichnet das Parsing als fehlgeschlagen */
			ok: false;
			/** Fehlerbeschreibung für Protokoll und Feldvalidierung */
			error: string;
	  };

/** Strukturiertes Ergebnis eines Objekt-/Ordner-Cleanup-Laufs. */
export interface CleanupResult {
	/** Anzahl durch die Datenbank bestätigter Löschungen */
	deleted: number;
	/** Anzahl fehlgeschlagener Löschungen (blieben im Cache erhalten) */
	failed: number;
	/** Anzahl übersprungener geschützter Manager-Objekte */
	skippedProtected: number;
}

// =========================================================
// PARSER & HELFER
// =========================================================

/**
 * Prüft, ob ein Datenbank-Fehler lediglich ein bereits nicht mehr vorhandenes Objekt/State anzeigt.
 *
 * @param err - Aufgetretener Fehler aus `delObjectAsync` / `delStateAsync`.
 * @returns True nur bei eindeutigem „nicht gefunden“-Fehler.
 */
function isNotFoundError(err: unknown): boolean {
	if (!err) {
		return false;
	}
	const rec = err as { code?: unknown; message?: unknown };
	const code = typeof rec.code === 'string' ? rec.code.toUpperCase() : '';
	if (code === 'ENOENT' || code === 'NOT_FOUND') {
		return true;
	}
	const msg =
		err instanceof Error
			? err.message
			: typeof rec.message === 'string'
				? rec.message
				: typeof err === 'string'
					? err
					: '';
	return /not exist|not found|does not exist|no such/i.test(msg);
}

/**
 * Parst einen Custom-Faktor vollständig und streng (endliche Zahl != 0 oder einfacher Bruch `a/b`).
 * Lehnt Resttext (z. B. `"0.1abc"`), mehrteilige Brüche (`"1/3600/2"`), `0`, `NaN` und `Infinity` strikt ab.
 *
 * @param rawFactor - Der konfigurierte Faktorwert.
 * @returns Diskriminiertes Parsing-Ergebnis (`ok: true` mit Wert/`null` oder `ok: false` mit Fehlergrund).
 */
export function parseCustomFactorStrict(rawFactor: unknown): CustomFactorParseResult {
	if (rawFactor === undefined || rawFactor === null) {
		return { ok: true, value: null };
	}
	if (typeof rawFactor === 'number') {
		if (!Number.isFinite(rawFactor) || rawFactor === 0) {
			return { ok: false, error: `Invalid numeric factor '${String(rawFactor)}' (must be finite and non-zero).` };
		}
		return { ok: true, value: rawFactor };
	}
	if (typeof rawFactor !== 'string') {
		return { ok: false, error: `Unsupported factor type '${typeof rawFactor}'.` };
	}

	const trimmed = rawFactor.trim();
	if (trimmed === '') {
		return { ok: true, value: null };
	}

	const normalized = trimmed.replace(/,/g, '.');
	if (normalized.includes('/')) {
		const parts = normalized.split('/');
		if (parts.length !== 2) {
			return {
				ok: false,
				error: `Invalid fraction '${trimmed}': only a single division 'a/b' is permitted.`,
			};
		}
		const numStr = parts[0].trim();
		const denStr = parts[1].trim();
		if (!STRICT_FACTOR_NUMBER_REGEX.test(numStr) || !STRICT_FACTOR_NUMBER_REGEX.test(denStr)) {
			return {
				ok: false,
				error: `Invalid fraction '${trimmed}': numerator and denominator must be strict numbers.`,
			};
		}
		const num = Number(numStr);
		const den = Number(denStr);
		if (!Number.isFinite(num) || !Number.isFinite(den) || num === 0 || den === 0) {
			return {
				ok: false,
				error: `Invalid fraction '${trimmed}': numerator and denominator must be finite and non-zero.`,
			};
		}
		const quotient = num / den;
		if (!Number.isFinite(quotient) || quotient === 0) {
			return { ok: false, error: `Fraction '${trimmed}' evaluates to an invalid factor.` };
		}
		return { ok: true, value: quotient };
	}

	if (!STRICT_FACTOR_NUMBER_REGEX.test(normalized)) {
		return {
			ok: false,
			error: `Invalid factor '${trimmed}': trailing characters or malformed number syntax are not allowed.`,
		};
	}

	const parsed = Number(normalized);
	if (!Number.isFinite(parsed) || parsed === 0) {
		return { ok: false, error: `Invalid factor '${trimmed}': must be finite and non-zero.` };
	}
	return { ok: true, value: parsed };
}

/**
 * Strenger Multiplikator-Parser für Custom-Datenpunkte (Zahlen, Komma-Strings, einfache Brüche wie `"1/3600"`).
 * Liefert bei ungültigen Eingaben (z. B. `"0.1abc"`, `"1/3600/2"`, `0`, `NaN`) ausdrücklich `null` statt still `1`.
 *
 * @param rawFactor - Der konfigurierte Faktor.
 * @returns Gültiger numerischer Faktor oder `null` bei leerer oder ungültiger Eingabe.
 */
export function parseCustomFactor(rawFactor: unknown): number | null {
	const parsed = parseCustomFactorStrict(rawFactor);
	return parsed.ok ? parsed.value : null;
}

/**
 * Zeichen-Mapping zum Ersetzen von Umlauten und Sonderzeichen in IDs.
 */
const CHAR_MAP: Record<string, string> = {
	ä: 'ae',
	ö: 'oe',
	ü: 'ue',
	Ä: 'Ae',
	Ö: 'Oe',
	Ü: 'Ue',
	ß: 'ss',
};

/**
 * Bereinigt Klartext-Namen so, dass sie als gültige ioBroker-IDs verwendet werden können.
 *
 * @param name - Der zu bereinigende Ursprungsname.
 * @returns Der bereinigte, ID-sichere Name.
 */
export function sanitizeName(name: string): string {
	return name
		.replace(/[äöüÄÖÜß]/g, match => CHAR_MAP[match])
		.replace(/[^a-zA-Z0-9_]/g, '_')
		.replace(/_+/g, '_')
		.replace(/^_|_$/g, '');
}

/**
 * Führt eine zentrale, feldbezogene Validierung aller aktiven benutzerdefinierten Datenpunkte durch.
 * Prüft Datenquelle, Typ, Registerbereich, reservierte IDs, Faktor-Syntax, Namenskollisionen und Schreibfreigabe.
 *
 * @param rawCustomStates - Rohliste `config.custom_states` aus der Adapter-Konfiguration.
 * @param options - Optionale Steuerung für Protokollwarnungen und Ziel-Adapter.
 * @param options.logWarnings - Aktiviert feldbezogene Warnmeldungen im Adapter-Log.
 * @param options.adapter - Optionale Ziel-Adapter-Instanz für das Logging.
 * @returns Valide Einträge plus alle festgestellten Validierungsbefunde.
 */
export function validateCustomStates(
	rawCustomStates: unknown,
	options: { logWarnings?: boolean; adapter?: AdapterInstance } = {},
): CustomStateValidationResult {
	if (!Array.isArray(rawCustomStates)) {
		return { valid: [], issues: [] };
	}

	const valid: ValidatedCustomState[] = [];
	const issues: CustomStateValidationIssue[] = [];
	const seenCustomIds = new Map<string, string>();

	const recordIssue = (issue: CustomStateValidationIssue): void => {
		issues.push(issue);
		if (options.logWarnings) {
			writeLog(`[Custom] (${issue.field}) ${issue.message}`, 'warn', options.adapter);
		}
	};

	for (let index = 0; index < rawCustomStates.length; index++) {
		const rawEntry = rawCustomStates[index] as Record<string, unknown> | null | undefined;
		if (!rawEntry || typeof rawEntry !== 'object' || rawEntry.active !== true) {
			continue;
		}

		// 1. Datenquelle prüfen
		const sourceRaw = typeof rawEntry.source === 'string' ? rawEntry.source.trim() : '';
		if (!ALLOWED_CUSTOM_SOURCES.has(sourceRaw)) {
			recordIssue({
				index,
				field: `custom_states[${index}].source`,
				severity: 'error',
				code: 'INVALID_SOURCE',
				message: `Invalid data source '${String(rawEntry.source)}' (expected 'parameter' or 'value'). Skipping entry.`,
			});
			continue;
		}
		const source = sourceRaw as CustomStateConfig['source'];

		// 2. Datentyp prüfen
		const typeRaw = typeof rawEntry.type === 'string' ? rawEntry.type.trim() : '';
		if (!ALLOWED_CUSTOM_TYPES.has(typeRaw)) {
			recordIssue({
				index,
				field: `custom_states[${index}].type`,
				severity: 'error',
				code: 'INVALID_TYPE',
				message: `Invalid datatype '${String(rawEntry.type)}' (expected 'number', 'boolean', 'datetime', or 'string'). Skipping entry.`,
			});
			continue;
		}
		const type = typeRaw as CustomStateConfig['type'];

		// 3. Name & bereinigte ID prüfen
		const nameRaw = typeof rawEntry.name === 'string' ? rawEntry.name.trim() : '';
		if (!nameRaw) {
			recordIssue({
				index,
				field: `custom_states[${index}].name`,
				severity: 'error',
				code: 'INVALID_NAME',
				message: 'Missing custom datapoint name. Skipping entry.',
			});
			continue;
		}

		const sanitized = sanitizeName(nameRaw);
		if (!sanitized) {
			recordIssue({
				index,
				field: `custom_states[${index}].name`,
				severity: 'error',
				code: 'INVALID_NAME',
				message: `Custom datapoint name '${nameRaw}' resolves to an empty ID. Skipping entry.`,
			});
			continue;
		}

		// 4. Register-ID und Bereich streng prüfen
		const rawLuxIdVal = rawEntry.luxId;
		if (typeof rawLuxIdVal !== 'number' && typeof rawLuxIdVal !== 'string') {
			recordIssue({
				index,
				field: `custom_states[${index}].luxId`,
				severity: 'error',
				code: 'INVALID_LUX_ID',
				message: `Missing or non-numeric luxId for '${nameRaw}'. Skipping entry.`,
			});
			continue;
		}

		const rawLuxIdStr = String(rawLuxIdVal).trim();
		if (!/^\d+$/.test(rawLuxIdStr)) {
			recordIssue({
				index,
				field: `custom_states[${index}].luxId`,
				severity: 'error',
				code: 'INVALID_LUX_ID',
				message: `Invalid luxId '${rawLuxIdStr}' for '${nameRaw}' (must be a non-negative integer). Skipping entry.`,
			});
			continue;
		}

		const luxId = Number(rawLuxIdStr);
		if (!Number.isSafeInteger(luxId) || luxId < 0 || luxId > MAX_CUSTOM_LUX_ID) {
			recordIssue({
				index,
				field: `custom_states[${index}].luxId`,
				severity: 'error',
				code: 'FORBIDDEN_REGISTER',
				message: `Register ID ${luxId} for '${nameRaw}' is outside valid range (0..${MAX_CUSTOM_LUX_ID}). Skipping entry.`,
			});
			continue;
		}

		if (source === 'parameter' && FORBIDDEN_CUSTOM_PARAMETER_IDS.has(luxId)) {
			recordIssue({
				index,
				field: `custom_states[${index}].luxId`,
				severity: 'error',
				code: 'FORBIDDEN_REGISTER',
				message: `Register ID ${luxId} for '${nameRaw}' is a reserved Luxtronik TCP command and cannot be used as a custom parameter. Skipping entry.`,
			});
			continue;
		}

		// 5. Faktor vollständig und streng parsen (kein stilles Zurückfallen auf 1 bei fehlerhafter Eingabe)
		const factorResult = parseCustomFactorStrict(rawEntry.factor);
		if (!factorResult.ok) {
			recordIssue({
				index,
				field: `custom_states[${index}].factor`,
				severity: 'error',
				code: 'INVALID_FACTOR',
				message: `Skipping '${nameRaw}': ${factorResult.error}`,
			});
			continue;
		}

		// 6. Namenskollision nach ID-Bereinigung prüfen
		const stateId = `Custom.${sanitized}`;
		const prevName = seenCustomIds.get(stateId);
		if (prevName !== undefined) {
			recordIssue({
				index,
				field: `custom_states[${index}].name`,
				severity: 'error',
				code: 'NAME_COLLISION',
				message: `Naming collision detected: '${nameRaw}' and '${prevName}' both resolve to '${stateId}'. Skipping duplicate entry.`,
			});
			continue;
		}
		seenCustomIds.set(stateId, nameRaw);

		// 7. Zentrale Schreibfreigabe für Custom-Parameter prüfen
		let isWritable = source === 'parameter';
		if (isWritable && READONLY_NATIVE_PARAM_IDS.has(luxId)) {
			isWritable = false;
			recordIssue({
				index,
				field: `custom_states[${index}].luxId`,
				severity: 'warning',
				code: 'READONLY_PARAMETER_FORCED',
				message: `Parameter P${luxId} ('${nameRaw}') is a known read-only counter/system parameter; forcing read-only mode.`,
			});
		}

		const normalizedConfig: CustomStateConfig = {
			active: true,
			luxId,
			name: nameRaw,
			source,
			type,
			factor: rawEntry.factor as number | string | null | undefined,
			unit: typeof rawEntry.unit === 'string' ? rawEntry.unit : '',
		};

		valid.push({
			config: normalizedConfig,
			sanitized,
			stateId,
			luxId,
			parsedFactor: factorResult.value,
			isWritable,
		});
	}

	return { valid, issues };
}

/**
 * Validiert und dedupliziert die konfigurierten benutzerdefinierten Datenpunkte anhand ihrer bereinigten ID.
 * Der erste gültige Eintrag pro bereinigter ID gewinnt; fehlerhafte Einträge und Kollisionen werden abgewiesen.
 *
 * @param rawCustomStates - Rohliste `config.custom_states` aus der Adapter-Konfiguration.
 * @param options - Optionale Steuerung für Warnmeldungen und Ziel-Adapter.
 * @param options.logWarnings - Aktiviert Warnmeldungen im Log bei Validierungsfehlern oder Namenskollisionen.
 * @param options.adapter - Optionale Ziel-Adapter-Instanz für das Logging.
 * @returns Validierte, eindeutige Liste aktiver Custom-Datenpunkte.
 */
export function getValidatedCustomStates(
	rawCustomStates: unknown,
	options: { logWarnings?: boolean; adapter?: AdapterInstance } = {},
): ValidatedCustomState[] {
	return validateCustomStates(rawCustomStates, options).valid;
}

/**
 * Zuweisung von Datenpunkt-Präfixen zu den jeweiligen Konfigurations-Checkboxen.
 */
const PREFIX_MAPPING: ReadonlyArray<readonly [string, string]> = [
	['HZ_MoSo_', 'sync_heatingOperationTimerTableWeek'],
	['HZ_MoFr_', 'sync_heatingOperationTimerTable52MonFri'],
	['HZ_SaSo_', 'sync_heatingOperationTimerTable52SatSun'],
	['HZ_Montag_', 'sync_heatingOperationTimerTableDayMonday'],
	['HZ_Dienstag_', 'sync_heatingOperationTimerTableDayTuesday'],
	['HZ_Mittwoch_', 'sync_heatingOperationTimerTableDayWednesday'],
	['HZ_Donnerstag_', 'sync_heatingOperationTimerTableDayThursday'],
	['HZ_Freitag_', 'sync_heatingOperationTimerTableDayFriday'],
	['HZ_Samstag_', 'sync_heatingOperationTimerTableDaySaturday'],
	['HZ_Sonntag_', 'sync_heatingOperationTimerTableDaySunday'],
	['WW_MoSo_', 'sync_hotWaterTableWeek'],
	['WW_MoFr_', 'sync_hotWaterTable52MonFri'],
	['WW_SaSo_', 'sync_hotWaterTable52SatSun'],
	['WW_Montag_', 'sync_hotWaterTableDayMonday'],
	['WW_Dienstag_', 'sync_hotWaterTableDayTuesday'],
	['WW_Mittwoch_', 'sync_hotWaterTableDayWednesday'],
	['WW_Donnerstag_', 'sync_hotWaterTableDayThursday'],
	['WW_Freitag_', 'sync_hotWaterTableDayFriday'],
	['WW_Samstag_', 'sync_hotWaterTableDaySaturday'],
	['WW_Sonntag_', 'sync_hotWaterTableDaySunday'],
	['Zirkulation_MoSo_', 'sync_hotWaterCircPumpTimerTableWeek'],
	['Zirkulation_MoFr_', 'sync_hotWaterCircPumpTimerTable52MonFri'],
	['Zirkulation_SaSo_', 'sync_hotWaterCircPumpTimerTable52SatSun'],
	['Zirkulation_Montag_', 'sync_hotWaterCircPumpTimerTableDayMonday'],
	['Zirkulation_Dienstag_', 'sync_hotWaterCircPumpTimerTableDayTuesday'],
	['Zirkulation_Mittwoch_', 'sync_hotWaterCircPumpTimerTableDayWednesday'],
	['Zirkulation_Donnerstag_', 'sync_hotWaterCircPumpTimerTableDayThursday'],
	['Zirkulation_Freitag_', 'sync_hotWaterCircPumpTimerTableDayFriday'],
	['Zirkulation_Samstag_', 'sync_hotWaterCircPumpTimerTableDaySaturday'],
	['Zirkulation_Sonntag_', 'sync_hotWaterCircPumpTimerTableDaySunday'],
];

/**
 * Prüft anhand der Adapter-Konfiguration, ob ein bestimmter Datenpunkt angelegt werden soll.
 *
 * @param key - Der Schlüssel des Datenpunkts aus dem Mapping.
 * @param definition - Die Struktur-Definition des Datenpunkts.
 * @param config - Die aktuelle Adapter-Konfiguration.
 * @param visibilities - Array der Sichtbarkeiten (Visibilities) via CMD 3005.
 * @returns True, wenn der Datenpunkt aktiviert ist und angelegt werden soll.
 */
export function isStateEnabled(
	key: string,
	definition: StateDefinition,
	config: Record<string, unknown>,
	visibilities: number[] = [],
): boolean {
	if (definition.required) {
		return true;
	}

	const isExplicitFalse = (val: unknown): boolean => val === false || (typeof val === 'string' && val === 'false');

	// 1. MASTER-KATEGORIE PRÜFEN (Dynamisch!)
	const parts = definition.folder.split('.');
	const mainCategory = parts.length > 1 ? `${parts[0]}.${parts[1]}` : parts[0];
	const catId = mainCategory.replace(/[^a-zA-Z0-9]/g, '_').toLowerCase();

	const masterKey = `sync_category_${catId}`;
	if (Object.prototype.hasOwnProperty.call(config, masterKey) && isExplicitFalse(config[masterKey])) {
		return false;
	}

	// 2. INDIVIDUELLEN DATENPUNKT PRÜFEN
	const configKey = `sync_${key}`;
	if (Object.prototype.hasOwnProperty.call(config, configKey) && isExplicitFalse(config[configKey])) {
		return false;
	}

	for (const [prefix, mapKey] of PREFIX_MAPPING) {
		if (key.startsWith(prefix)) {
			if (Object.prototype.hasOwnProperty.call(config, mapKey) && config[mapKey] === false) {
				return false;
			}
		}
	}

	// =========================================================
	// DYNAMISCHE SICHTBARKEITSPRÜFUNG (CMD 3005 MAPPING)
	// =========================================================
	if (config.filter_visibility !== false && visibilities.length > 0) {
		if (definition.visiIndex !== undefined) {
			if (visibilities[definition.visiIndex] === 0) {
				return false;
			}
		}

		if (definition.folder && definition.folder.includes('Cooling') && visibilities[5] === 0) {
			return false;
		}
	}

	// Fallback Check
	if (
		Object.prototype.hasOwnProperty.call(config, key) &&
		(config[key] === false || config[`sync_${key}`] === false)
	) {
		return false;
	}

	return true;
}

/**
 * Löscht einen einzelnen State samt Objekt in der Datenbank und meldet Erfolg erst nach
 * bestätigter DB-Löschung (`delObjectAsync` erfolgreich oder echtes `not found`).
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @param localId - Relative State-ID ohne Namespace.
 * @returns True nur bei bestätigter Entfernung aus der DB, sonst false.
 */
async function deleteStateAndObjectConfirmed(adapter: LuxtronikAdapter, localId: string): Promise<boolean> {
	try {
		await adapter.delStateAsync(localId);
	} catch (stateErr: unknown) {
		if (!isNotFoundError(stateErr)) {
			const msg = stateErr instanceof Error ? stateErr.message : String(stateErr);
			writeLog(`[ObjectManager] Failed to delete state value for '${localId}': ${msg}`, 'warn', adapter);
		}
	}

	try {
		await adapter.delObjectAsync(localId);
		return true;
	} catch (objErr: unknown) {
		if (isNotFoundError(objErr)) {
			return true;
		}
		const msg = objErr instanceof Error ? objErr.message : String(objErr);
		writeLog(
			`[ObjectManager] DB object deletion failed for '${localId}' (kept in cache): ${msg}`,
			'error',
			adapter,
		);
		return false;
	}
}

/**
 * Löscht ein einzelnes Ordner-/Kanal-Objekt erst nach bestätigter DB-Löschung.
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @param localId - Relative Objekt-ID ohne Namespace.
 * @returns True nur bei bestätigter Entfernung aus der DB, sonst false.
 */
async function deleteObjectConfirmed(adapter: LuxtronikAdapter, localId: string): Promise<boolean> {
	try {
		await adapter.delObjectAsync(localId);
		return true;
	} catch (err: unknown) {
		if (isNotFoundError(err)) {
			return true;
		}
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(
			`[ObjectManager] Failed to delete folder '${localId}' from DB (kept in cache): ${msg}`,
			'error',
			adapter,
		);
		return false;
	}
}

/**
 * Führt `extendObjectAsync` (mit Fallback auf `extendObject`) sicher aus.
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @param stateId - Relative State-ID.
 * @param patch - Zu übertragender Objekt-Patch.
 */
async function safeExtendObject(
	adapter: LuxtronikAdapter,
	stateId: string,
	patch: ioBroker.PartialObject,
): Promise<void> {
	if (typeof adapter.extendObjectAsync === 'function') {
		await adapter.extendObjectAsync(stateId, patch);
	} else {
		await Promise.resolve(adapter.extendObject(stateId, patch));
	}
}

/**
 * Erzeugt ein repariertes `common`-Objekt, das bestehende Nutzermetadaten (`common.custom`, `smartName`,
 * `alias`, `color`, `icon`, `desc`) vollständig bewahrt.
 *
 * @param existingCommon - Bisheriges `common`-Objekt aus der ioBroker-Datenbank.
 * @param targetCommon - Gewünschte Schema-Eigenschaften.
 * @returns Zusammengeführtes `StateCommon` mit erhaltenen Nutzermetadaten.
 */
function mergeCommonPreservingUserMetadata(
	existingCommon: Record<string, unknown>,
	targetCommon: ioBroker.StateCommon,
): ioBroker.StateCommon {
	const merged: Record<string, unknown> = { ...targetCommon };
	for (const key of PRESERVED_USER_COMMON_KEYS) {
		if (existingCommon[key] !== undefined) {
			merged[key] = existingCommon[key];
		}
	}
	return merged as unknown as ioBroker.StateCommon;
}

// =========================================================
// CLEANUP & MIGRATION
// =========================================================

/**
 * Sucht und löscht Datenpunkte aus dem ioBroker-Baum, die in den Adapter-Einstellungen deaktiviert wurden.
 * Dynamisch verwaltete Manager-Bereiche und `DYNAMIC_STATE_SCHEMA`-States bleiben geschützt;
 * Cache-Einträge werden erst nach bestätigter Datenbanklöschung entfernt.
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @param cachedObjects - Optionaler, bereits geladener Objektbaum zur Vermeidung mehrfacher DB-Reads.
 * @returns Strukturiertes `CleanupResult` (gelöscht, fehlgeschlagen, geschützt).
 */
export async function cleanupStates(
	adapter: LuxtronikAdapter,
	cachedObjects?: Record<string, ioBroker.Object>,
): Promise<CleanupResult> {
	const config = adapter.config as Record<string, unknown>;
	const activeStateIds = new Set<string>();
	const result: CleanupResult = { deleted: 0, failed: 0, skippedProtected: 0 };

	for (const [key, definition] of Object.entries(STATE_MAPPING)) {
		if (isStateEnabled(key, definition, config, adapter.currentVisibilities || [])) {
			activeStateIds.add(`${definition.folder}.${key}`);
		}
	}

	try {
		const objects = cachedObjects ?? (await adapter.getAdapterObjectsAsync());

		for (const fullId in objects) {
			const obj = objects[fullId];
			if (obj && obj.type === 'state') {
				const localId = fullId.replace(`${adapter.namespace}.`, '');
				if (isProtectedDynamicId(localId)) {
					result.skippedProtected++;
					continue;
				}
				if (!activeStateIds.has(localId)) {
					const deletedOk = await deleteStateAndObjectConfirmed(adapter, localId);
					if (deletedOk) {
						delete objects[fullId];
						adapter.createdStates.delete(localId);
						writeLog(`Datapoint '${localId}' rigorously removed.`, 'debug', adapter);
						result.deleted++;
					} else {
						result.failed++;
					}
				}
			}
		}

		if (result.deleted > 0) {
			writeLog(`${result.deleted} old datapoints cleaned up.`, 'info', adapter);
		}
		if (result.failed > 0) {
			writeLog(`${result.failed} old datapoints could not be deleted from DB.`, 'warn', adapter);
		}
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`Error cleaning up old datapoints: ${msg}`, 'error', adapter);
	}

	return result;
}

/**
 * Entfernt gezielt explizit als veraltet deklarierte Manager-Objekte (`OBSOLETE_MANAGER_OBJECT_IDS`)
 * ohne aktive dynamische Manager-States zu gefährden.
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @param cachedObjects - Optionaler, bereits geladener Objektbaum.
 * @param obsoleteIds - Optionale Liste zu migrierender relativer Objekt-IDs (Standard: `OBSOLETE_MANAGER_OBJECT_IDS`).
 * @returns Strukturiertes `CleanupResult`.
 */
export async function migrateObsoleteManagerObjects(
	adapter: LuxtronikAdapter,
	cachedObjects?: Record<string, ioBroker.Object>,
	obsoleteIds: ReadonlyArray<string> = OBSOLETE_MANAGER_OBJECT_IDS,
): Promise<CleanupResult> {
	const result: CleanupResult = { deleted: 0, failed: 0, skippedProtected: 0 };
	if (obsoleteIds.length === 0) {
		return result;
	}

	try {
		const objects = cachedObjects ?? (await adapter.getAdapterObjectsAsync());
		for (const localId of obsoleteIds) {
			if (!localId || PROTECTED_DYNAMIC_EXACT_IDS.has(localId)) {
				result.skippedProtected++;
				continue;
			}
			const fullId = `${adapter.namespace}.${localId}`;
			if (!objects[fullId]) {
				continue;
			}
			const deletedOk = await deleteStateAndObjectConfirmed(adapter, localId);
			if (deletedOk) {
				delete objects[fullId];
				adapter.createdStates.delete(localId);
				writeLog(`[Migration] Obsolete manager object '${localId}' removed.`, 'info', adapter);
				result.deleted++;
			} else {
				result.failed++;
			}
		}
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`[Migration] Error migrating obsolete manager objects: ${msg}`, 'error', adapter);
	}

	return result;
}

/**
 * Sucht und löscht leere Ordner und Kanäle (auch mehrstufig verschachtelt) in einem Durchlauf
 * aus dem ioBroker-Baum. Aktualisiert den Cache erst nach bestätigter Datenbanklöschung.
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @param cachedObjects - Optionaler, bereits geladener Objektbaum zur Vermeidung mehrfacher DB-Reads.
 * @returns Strukturiertes `CleanupResult`.
 */
export async function cleanupEmptyFolders(
	adapter: LuxtronikAdapter,
	cachedObjects?: Record<string, ioBroker.Object>,
): Promise<CleanupResult> {
	const result: CleanupResult = { deleted: 0, failed: 0, skippedProtected: 0 };
	try {
		const objects = cachedObjects ?? (await adapter.getAdapterObjectsAsync());
		const folderIds = Object.keys(objects).filter(id => {
			const type = objects[id]?.type;
			return type === 'channel' || type === 'folder' || type === 'device';
		});

		// Tiefste Ordner zuerst prüfen, damit leer werdende Eltern-Ordner im selben Durchlauf mitgelöscht werden
		folderIds.sort((a, b) => b.length - a.length);

		for (const fullId of folderIds) {
			if (fullId === adapter.namespace) {
				continue;
			}

			const localId = fullId.replace(`${adapter.namespace}.`, '');
			if (isProtectedDynamicId(localId)) {
				result.skippedProtected++;
				continue;
			}

			const prefix = `${fullId}.`;
			const hasChildren = Object.keys(objects).some(id => id.startsWith(prefix));
			if (!hasChildren) {
				const deletedOk = await deleteObjectConfirmed(adapter, localId);
				if (deletedOk) {
					delete objects[fullId];
					writeLog(`Empty folder '${localId}' cleaned up.`, 'debug', adapter);
					result.deleted++;
				} else {
					result.failed++;
				}
			}
		}

		if (result.deleted > 0) {
			writeLog(`${result.deleted} empty folders removed from object tree.`, 'info', adapter);
		}
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`Error cleaning up empty folders: ${msg}`, 'error', adapter);
	}

	return result;
}

/**
 * Bereinigt benutzerdefinierte Datenpunkte aus dem `Custom`-Ordner, die in den Einstellungen entfernt wurden
 * oder ungültig geworden sind. Entfernt Cache-Einträge erst nach bestätigter DB-Löschung.
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @param cachedObjects - Optionaler, bereits geladener Objektbaum zur Vermeidung mehrfacher DB-Reads.
 * @returns Strukturiertes `CleanupResult`.
 */
export async function cleanupCustomStates(
	adapter: LuxtronikAdapter,
	cachedObjects?: Record<string, ioBroker.Object>,
): Promise<CleanupResult> {
	const validated = getValidatedCustomStates(adapter.config.custom_states);
	const activeIds = new Set<string>(validated.map(v => v.stateId));
	const result: CleanupResult = { deleted: 0, failed: 0, skippedProtected: 0 };

	try {
		const objects = cachedObjects ?? (await adapter.getAdapterObjectsAsync());

		for (const id in objects) {
			if (id.startsWith(`${adapter.namespace}.Custom.`)) {
				const shortId = id.replace(`${adapter.namespace}.`, '');
				if (shortId === 'Custom') {
					continue;
				}

				if (!activeIds.has(shortId)) {
					const deletedOk = await deleteStateAndObjectConfirmed(adapter, shortId);
					if (deletedOk) {
						delete objects[id];
						adapter.createdStates.delete(shortId);
						writeLog(`Custom datapoint '${shortId}' removed.`, 'debug', adapter);
						result.deleted++;
					} else {
						result.failed++;
					}
				}
			}
		}

		if (result.deleted > 0) {
			writeLog(`${result.deleted} custom values cleaned up.`, 'info', adapter);
		}
		if (result.failed > 0) {
			writeLog(`${result.failed} custom values could not be deleted from DB.`, 'warn', adapter);
		}
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`Error cleaning up custom values: ${msg}`, 'error', adapter);
	}

	return result;
}

// =========================================================
// OBJEKT-ANLAGE & REPARATUR (MIT METADATEN-ERHALT)
// =========================================================

/**
 * Prüft und erzeugt alle im Mapping konfigurierten Standard-Datenpunkte im ioBroker-Baum.
 * - Beachtet explizite `capability` (`modbus_only`, `isDerivedJson`) bei der Schreibbarkeit.
 * - Bewahrt `common.custom` und andere Nutzermetadaten bei jeder Reparatur vollständig.
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @param cachedObjects - Optionaler, bereits geladener Objektbaum zur Vermeidung mehrfacher DB-Reads.
 */
export async function ensureAllObjectsExist(
	adapter: LuxtronikAdapter,
	cachedObjects?: Record<string, ioBroker.Object>,
): Promise<void> {
	const config = adapter.config as Record<string, unknown>;
	const lang = config.language === 'de' ? 'de' : 'en';

	try {
		const existingObjects = cachedObjects ?? (await adapter.getAdapterObjectsAsync());
		const ensuredFolders = new Set<string>();

		for (const [fullId, obj] of Object.entries(existingObjects)) {
			if (obj && (obj.type === 'folder' || obj.type === 'channel' || obj.type === 'device')) {
				ensuredFolders.add(fullId.replace(`${adapter.namespace}.`, ''));
			}
		}

		for (const [key, definition] of Object.entries(STATE_MAPPING)) {
			if (!isStateEnabled(key, definition, config, adapter.currentVisibilities || [])) {
				continue;
			}

			const stateId = `${definition.folder}.${key}`;
			const fullId = `${adapter.namespace}.${stateId}`;

			// Datentyp exakt aus dem Schema ableiten (`json` -> `string`, `number` wie `lastUpdate` bleibt `number`)
			const targetType: ioBroker.CommonType = definition.type === 'json' ? 'string' : definition.type;

			let resolvedStates: Record<string, string> | undefined;
			if (definition.states) {
				if ('en' in definition.states || 'de' in definition.states) {
					const localized = definition.states;
					resolvedStates = localized[lang] ?? localized.en;
				} else {
					resolvedStates = definition.states as unknown as Record<string, string>;
				}
			}

			let finalName = definition.name;
			const isModbusEnabled = Boolean(
				config.modbus_active && definition.modbus && config[definition.modbus.configKey] === true,
			);

			if (isModbusEnabled) {
				if (typeof finalName === 'string') {
					finalName = `${finalName} (Modbus)`;
				} else {
					finalName = {
						en: `${finalName.en} (Modbus)`,
						de: finalName.de ? `${finalName.de} (Modbus)` : `${finalName.en} (Modbus)`,
					};
				}
			}

			// Schreibbarkeit strikt aus Schema + Kanalvertrag ableiten (niemals schreibgeschützte Sensoren/JSONs öffnen)
			const capability = resolveStateCapability(definition);
			let isWritableState = false;
			if (definition.write === true && definition.isDerivedJson !== true) {
				if (capability === 'modbus_only') {
					isWritableState = isModbusEnabled;
				} else {
					isWritableState = true;
				}
			}

			const targetMin = targetType === 'number' ? definition.min : undefined;
			const targetMax = targetType === 'number' ? definition.max : undefined;

			const commonDef: ioBroker.StateCommon = {
				name: finalName,
				type: targetType,
				role: definition.role,
				unit: definition.unit || '',
				read: definition.role === 'button' ? false : true,
				write: isWritableState,
				...(targetMin !== undefined ? { min: targetMin } : {}),
				...(targetMax !== undefined ? { max: targetMax } : {}),
				...(resolvedStates !== undefined ? { states: resolvedStates } : {}),
			};

			const existingObj = existingObjects[fullId];

			if (!existingObj) {
				const folderParts = definition.folder.split('.');
				let currentFolder = '';
				for (const part of folderParts) {
					currentFolder = currentFolder === '' ? part : `${currentFolder}.${part}`;
					if (!ensuredFolders.has(currentFolder)) {
						const folderObj: ioBroker.SettableObject = {
							type: currentFolder.includes('.') ? 'channel' : 'folder',
							common: { name: part },
							native: {},
						};
						await adapter.setObjectNotExistsAsync(currentFolder, folderObj);
						ensuredFolders.add(currentFolder);
						existingObjects[`${adapter.namespace}.${currentFolder}`] = {
							...folderObj,
							_id: `${adapter.namespace}.${currentFolder}`,
						} as ioBroker.Object;
					}
				}
				const stateObj: ioBroker.SettableObject = { type: 'state', common: commonDef, native: {} };
				await adapter.setObjectNotExistsAsync(stateId, stateObj);
				existingObjects[fullId] = { ...stateObj, _id: fullId };
			} else {
				const existingCommon = (existingObj.common || {}) as Record<string, unknown>;
				const needsUpdate =
					existingCommon.type !== targetType ||
					existingCommon.role !== definition.role ||
					(typeof existingCommon.unit === 'string' ? existingCommon.unit : '') !== (definition.unit || '') ||
					JSON.stringify(existingCommon.name) !== JSON.stringify(commonDef.name) ||
					existingCommon.read !== commonDef.read ||
					existingCommon.write !== isWritableState ||
					existingCommon.min !== targetMin ||
					existingCommon.max !== targetMax ||
					JSON.stringify(existingCommon.states) !== JSON.stringify(resolvedStates);

				if (needsUpdate) {
					const mergedCommon = mergeCommonPreservingUserMetadata(existingCommon, commonDef);
					await safeExtendObject(adapter, stateId, { type: 'state', common: mergedCommon });
					existingObj.common = { ...existingObj.common, ...mergedCommon };
					writeLog(
						`Properties of '${stateId}' synchronized (Repair, user metadata preserved).`,
						'debug',
						adapter,
					);
				}
			}

			if (isWritableState) {
				adapter.subscribeStates(stateId);
			}

			adapter.createdStates.add(stateId);

			if (definition.def !== undefined || definition.folder === 'Actions') {
				const currentState = await adapter.getStateAsync(stateId);

				if (!currentState || currentState.val === null) {
					await adapter.setState(stateId, {
						val: definition.def !== undefined ? definition.def : false,
						ack: true,
					});
				} else if (definition.folder === 'Actions' && currentState.ack === false) {
					const valToSet = definition.role === 'button' ? false : currentState.val;
					await adapter.setState(stateId, { val: valToSet, ack: true });
				}
			}
		}
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`Error during object validation: ${msg}`, 'error', adapter);
	}
}

/**
 * Erzeugt die vom Benutzer in der Konfiguration definierten Custom-Datenpunkte nach zentraler Validierung.
 * Bewahrt `common.custom` und Nutzermetadaten bei Objekt-Aktualisierungen vollständig.
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @param cachedObjects - Optionaler, bereits geladener Objektbaum zur Vermeidung mehrfacher DB-Reads.
 */
export async function ensureCustomObjectsExist(
	adapter: LuxtronikAdapter,
	cachedObjects?: Record<string, ioBroker.Object>,
): Promise<void> {
	const validatedStates = getValidatedCustomStates(adapter.config.custom_states, {
		logWarnings: true,
		adapter,
	});

	const existingObjects = cachedObjects ?? (await adapter.getAdapterObjectsAsync());

	if (validatedStates.length > 0) {
		const customRootFullId = `${adapter.namespace}.Custom`;
		if (!existingObjects[customRootFullId]) {
			const rootObj: ioBroker.SettableObject = {
				type: 'channel',
				common: { name: 'Custom values' },
				native: {},
			};
			await adapter.setObjectNotExistsAsync('Custom', rootObj);
			existingObjects[customRootFullId] = { ...rootObj, _id: customRootFullId };
		}
	}

	for (const entry of validatedStates) {
		const { config: custom, stateId, luxId, parsedFactor, isWritable } = entry;
		const fullId = `${adapter.namespace}.${stateId}`;
		let role = 'state';
		const targetType: ioBroker.CommonType = custom.type === 'datetime' ? 'string' : custom.type;

		if (custom.type === 'number') {
			role = 'value';
		} else if (custom.type === 'string') {
			role = 'text';
		} else if (custom.type === 'boolean') {
			role = isWritable ? 'switch' : 'sensor.switch';
		} else if (custom.type === 'datetime') {
			role = 'value.time';
		}

		const targetCommon: ioBroker.StateCommon = {
			name: custom.name,
			type: targetType,
			role,
			unit: custom.unit || '',
			read: true,
			write: isWritable,
		};

		const targetNative = {
			luxId,
			source: custom.source,
			factor: parsedFactor,
			customType: custom.type,
		};

		const objDef: ioBroker.SettableObject = {
			type: 'state',
			common: targetCommon,
			native: targetNative,
		};

		const existingObj = existingObjects[fullId];
		if (!existingObj) {
			await adapter.setObjectNotExistsAsync(stateId, objDef);
			existingObjects[fullId] = { ...objDef, _id: fullId };
		} else {
			const exCommon = (existingObj.common || {}) as Record<string, unknown>;
			const exNative = (existingObj.native || {}) as Record<string, unknown>;

			const needsUpdate =
				exCommon.name !== targetCommon.name ||
				exCommon.type !== targetCommon.type ||
				exCommon.role !== targetCommon.role ||
				(typeof exCommon.unit === 'string' ? exCommon.unit : '') !== targetCommon.unit ||
				exCommon.read !== targetCommon.read ||
				exCommon.write !== targetCommon.write ||
				exNative.luxId !== targetNative.luxId ||
				exNative.source !== targetNative.source ||
				exNative.factor !== targetNative.factor ||
				exNative.customType !== targetNative.customType;

			if (needsUpdate) {
				const mergedCommon = mergeCommonPreservingUserMetadata(exCommon, targetCommon);
				await safeExtendObject(adapter, stateId, { common: mergedCommon, native: targetNative });
				existingObj.common = { ...existingObj.common, ...mergedCommon };
				existingObj.native = { ...existingObj.native, ...targetNative };
				writeLog(`[Custom] Properties of '${stateId}' updated (user metadata preserved).`, 'debug', adapter);
			}
		}

		adapter.createdStates.add(stateId);

		if (isWritable) {
			adapter.subscribeStates(stateId);
		}
	}
}
