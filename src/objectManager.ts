import type { AdapterInstance } from '@iobroker/adapter-core';
import { writeLog } from './logger';
import { STATE_MAPPING, type StateDefinition } from './stateMapping';
import type { LuxtronikAdapter } from './types';

/** Dynamisch verwaltete Objekt-Präfixe, die nicht im statischen STATE_MAPPING stehen und vom Cleanup verschont bleiben */
const PROTECTED_DYNAMIC_PREFIXES = [
	'Custom.',
	'hidden.',
	'Information.18_HeatingCircuits.',
	'Information.16_Efficiency.Live.',
];
const PROTECTED_DYNAMIC_ROOTS = new Set([
	'Custom',
	'hidden',
	'Information.18_HeatingCircuits',
	'Information.16_Efficiency.Live',
]);

/**
 * Prüft, ob eine lokale ID zu einem dynamisch verwalteten Bereich gehört.
 *
 * @param localId Die relative Objekt-ID ohne Adapter-Namespace.
 * @returns True, wenn das Objekt durch eigene Manager verwaltet wird.
 */
function isProtectedDynamicId(localId: string): boolean {
	if (PROTECTED_DYNAMIC_ROOTS.has(localId)) {
		return true;
	}
	return PROTECTED_DYNAMIC_PREFIXES.some(prefix => localId.startsWith(prefix));
}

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
	/** Die Quelle der Daten ('parameter' oder 'value') */
	source: 'parameter' | 'value';
	/** Der gewünschte Zieldatentyp im ioBroker */
	type: 'number' | 'boolean' | 'datetime' | 'string';
	/** Optionaler Multiplikator zur Umrechnung (z. B. 0.1, "0,1" oder "1/3600") */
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
}

/**
 * Parst den Multiplikator eines Custom-Datenpunktes (unterstützt Zahlen, Punkt-/Komma-Strings und Brüche wie "1/3600").
 *
 * @param rawFactor Der konfigurierte Faktor.
 * @returns Gültiger numerischer Faktor (Standard: 1).
 */
export function parseCustomFactor(rawFactor: unknown): number {
	if (typeof rawFactor === 'number') {
		return isFinite(rawFactor) && rawFactor !== 0 ? rawFactor : 1;
	}
	if (typeof rawFactor !== 'string') {
		return 1;
	}
	const cleaned = rawFactor.trim().replace(',', '.');
	if (!cleaned) {
		return 1;
	}
	if (cleaned.includes('/')) {
		const [numStr, denStr] = cleaned.split('/');
		const num = parseFloat(numStr);
		const den = parseFloat(denStr);
		if (isFinite(num) && isFinite(den) && num !== 0 && den !== 0) {
			return num / den;
		}
		return 1;
	}
	const parsed = parseFloat(cleaned);
	return isFinite(parsed) && parsed !== 0 ? parsed : 1;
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
 * @param name Der zu bereinigende Ursprungsname.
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
 * Validiert und dedupliziert die konfigurierten benutzerdefinierten Datenpunkte anhand ihrer bereinigten ID.
 * Der erste gültige Eintrag pro bereinigter ID gewinnt; spätere Namenskollisionen werden konsequent ignoriert.
 *
 * @param rawCustomStates Rohliste `config.custom_states` aus der Adapter-Konfiguration.
 * @param options Optionale Steuerung für Kollisions-Warnungen und Ziel-Adapter.
 * @param options.logWarnings Aktiviert Warnmeldungen im Log bei Namenskollisionen oder leeren IDs.
 * @param options.adapter Optionale Ziel-Adapter-Instanz für das Logging.
 * @returns Validierte, eindeutige Liste aktiver Custom-Datenpunkte.
 */
export function getValidatedCustomStates(
	rawCustomStates: unknown,
	options: { logWarnings?: boolean; adapter?: AdapterInstance } = {},
): ValidatedCustomState[] {
	if (!Array.isArray(rawCustomStates)) {
		return [];
	}

	const result: ValidatedCustomState[] = [];
	const seenCustomIds = new Map<string, string>();

	for (const entry of rawCustomStates) {
		const custom = entry as CustomStateConfig | null | undefined;
		if (
			!custom ||
			!custom.active ||
			(typeof custom.luxId !== 'number' && typeof custom.luxId !== 'string') ||
			typeof custom.name !== 'string' ||
			!custom.name.trim()
		) {
			continue;
		}

		const rawLuxId = String(custom.luxId).trim();
		if (!/^\d+$/.test(rawLuxId)) {
			continue;
		}

		const luxId = Number(rawLuxId);
		if (!Number.isSafeInteger(luxId)) {
			continue;
		}

		const sanitized = sanitizeName(custom.name);
		if (!sanitized) {
			if (options.logWarnings) {
				writeLog(
					`[Custom] Skipping custom datapoint '${custom.name}' because sanitized ID is empty.`,
					'warn',
					options.adapter,
				);
			}
			continue;
		}

		const stateId = `Custom.${sanitized}`;
		const prevName = seenCustomIds.get(stateId);
		if (prevName !== undefined) {
			if (options.logWarnings) {
				writeLog(
					`[Custom] Naming collision detected: '${custom.name}' and '${prevName}' both resolve to '${stateId}'. Skipping duplicate entry!`,
					'warn',
					options.adapter,
				);
			}
			continue;
		}

		seenCustomIds.set(stateId, custom.name);

		const parsedFactor =
			custom.factor !== undefined && custom.factor !== null && custom.factor !== ''
				? parseCustomFactor(custom.factor)
				: null;

		result.push({
			config: custom,
			sanitized,
			stateId,
			luxId,
			parsedFactor,
		});
	}

	return result;
}

/**
 * Zuweisung von Datenpunkt-Präfixen zu den jeweiligen Konfigurations-Checkboxen.
 */
const PREFIX_MAPPING: [string, string][] = [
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
 * @param key Der Schlüssel des Datenpunkts aus dem Mapping.
 * @param definition Die Struktur-Definition des Datenpunkts.
 * @param config Die aktuelle Adapter-Konfiguration.
 * @param visibilities Array der Sichtbarkeiten (Visibilities) via CMD 3005.
 * @returns True, wenn der Datenpunkt aktiviert ist und angelegt werden soll.
 */
export function isStateEnabled(
	key: string,
	definition: StateDefinition,
	config: Record<string, any>,
	visibilities: number[] = [],
): boolean {
	if (definition.required) {
		return true;
	}

	// 1. MASTER-KATEGORIE PRÜFEN (Dynamisch!)
	const parts = definition.folder.split('.');
	const mainCategory = parts.length > 1 ? `${parts[0]}.${parts[1]}` : parts[0];
	const catId = mainCategory.replace(/[^a-zA-Z0-9]/g, '_').toLowerCase();

	const masterKey = `sync_category_${catId}`;
	if (
		Object.prototype.hasOwnProperty.call(config, masterKey) &&
		(config[masterKey] === false || String(config[masterKey]) === 'false')
	) {
		return false;
	}

	// 2. INDIVIDUELLEN DATENPUNKT PRÜFEN
	const configKey = `sync_${key}`;
	if (
		Object.prototype.hasOwnProperty.call(config, configKey) &&
		(config[configKey] === false || String(config[configKey]) === 'false')
	) {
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
	// DYNAMISCHE SICHTBARKEITSPRÜFUNG (BENPRU 3005 MAPPING)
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
 * Sucht und löscht Datenpunkte aus dem ioBroker-Baum, die in den Adapter-Einstellungen deaktiviert wurden.
 * Dynamisch verwaltete Bereiche (Custom, hidden, Information.18_HeatingCircuits) bleiben erhalten.
 *
 * @param adapter Die Instanz des ioBroker-Adapters.
 * @param cachedObjects Optionaler, bereits geladener Objektbaum zur Vermeidung mehrfacher DB-Reads.
 * @returns Ein Promise, das nach Abschluss der Bereinigung aufgelöst wird.
 */
export async function cleanupStates(
	adapter: LuxtronikAdapter,
	cachedObjects?: Record<string, ioBroker.Object>,
): Promise<void> {
	const config = adapter.config;
	const activeStateIds = new Set<string>();

	for (const [key, definition] of Object.entries(STATE_MAPPING)) {
		if (isStateEnabled(key, definition, config, adapter.currentVisibilities || [])) {
			activeStateIds.add(`${definition.folder}.${key}`);
		}
	}

	try {
		const objects = cachedObjects ?? (await adapter.getAdapterObjectsAsync());
		let deletedCount = 0;

		for (const fullId in objects) {
			const obj = objects[fullId];
			if (obj && obj.type === 'state') {
				const localId = fullId.replace(`${adapter.namespace}.`, '');
				if (isProtectedDynamicId(localId)) {
					continue;
				}
				if (!activeStateIds.has(localId)) {
					try {
						await adapter.delStateAsync(localId);
					} catch {
						// Ignorieren, falls State bereits nicht mehr existiert
					}
					try {
						await adapter.delObjectAsync(localId);
					} catch {
						// Ignorieren, falls Objekt bereits nicht mehr existiert
					}

					delete objects[fullId];
					adapter.createdStates.delete(localId);
					writeLog(`Datapoint '${localId}' rigorously removed.`, 'debug', adapter);
					deletedCount++;
				}
			}
		}

		if (deletedCount > 0) {
			writeLog(`${deletedCount} old datapoints cleaned up.`, 'info', adapter);
		}
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`Error cleaning up old datapoints: ${msg}`, 'error', adapter);
	}
}

/**
 * Sucht und löscht leere Ordner und Kanäle (auch mehrstufig verschachtelt) in einem Durchlauf
 * aus dem ioBroker-Baum, die keine Datenpunkte mehr enthalten.
 *
 * @param adapter Die Instanz des ioBroker-Adapters.
 * @param cachedObjects Optionaler, bereits geladener Objektbaum zur Vermeidung mehrfacher DB-Reads.
 * @returns Ein Promise, das nach Abschluss der Bereinigung aufgelöst wird.
 */
export async function cleanupEmptyFolders(
	adapter: LuxtronikAdapter,
	cachedObjects?: Record<string, ioBroker.Object>,
): Promise<void> {
	try {
		const objects = cachedObjects ?? (await adapter.getAdapterObjectsAsync());
		const folderIds = Object.keys(objects).filter(id => {
			const type = objects[id]?.type;
			return type === 'channel' || type === 'folder' || type === 'device';
		});

		// Tiefste Ordner zuerst prüfen, damit leer werdende Eltern-Ordner im selben Durchlauf mitgelöscht werden
		folderIds.sort((a, b) => b.length - a.length);

		let deletedCount = 0;

		for (const fullId of folderIds) {
			if (fullId === adapter.namespace) {
				continue;
			}

			const localId = fullId.replace(`${adapter.namespace}.`, '');
			if (isProtectedDynamicId(localId)) {
				continue;
			}

			const prefix = `${fullId}.`;
			const hasChildren = Object.keys(objects).some(id => id.startsWith(prefix));
			if (!hasChildren) {
				try {
					await adapter.delObjectAsync(localId);
				} catch {
					// ignore
				}
				delete objects[fullId];
				writeLog(`Empty folder '${localId}' cleaned up.`, 'debug', adapter);
				deletedCount++;
			}
		}

		if (deletedCount > 0) {
			writeLog(`${deletedCount} empty folders removed from object tree.`, 'info', adapter);
		}
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`Error cleaning up empty folders: ${msg}`, 'error', adapter);
	}
}

/**
 * Bereinigt benutzerdefinierte Datenpunkte aus dem Custom-Ordner, die in den Einstellungen entfernt wurden.
 * Nutzt dieselbe validierte Custom-Liste wie Erzeugung und Polling.
 *
 * @param adapter Die Instanz des ioBroker-Adapters.
 * @param cachedObjects Optionaler, bereits geladener Objektbaum zur Vermeidung mehrfacher DB-Reads.
 * @returns Ein Promise, das nach Abschluss der Bereinigung aufgelöst wird.
 */
export async function cleanupCustomStates(
	adapter: LuxtronikAdapter,
	cachedObjects?: Record<string, ioBroker.Object>,
): Promise<void> {
	const validated = getValidatedCustomStates(adapter.config.custom_states);
	const activeIds = new Set<string>(validated.map(v => v.stateId));

	try {
		const objects = cachedObjects ?? (await adapter.getAdapterObjectsAsync());
		let deletedCount = 0;

		for (const id in objects) {
			if (id.startsWith(`${adapter.namespace}.Custom.`)) {
				const shortId = id.replace(`${adapter.namespace}.`, '');
				if (shortId === 'Custom') {
					continue;
				}

				if (!activeIds.has(shortId)) {
					try {
						await adapter.delStateAsync(shortId);
					} catch {
						// ignore
					}
					try {
						await adapter.delObjectAsync(shortId);
					} catch {
						// ignore
					}
					delete objects[id];
					adapter.createdStates.delete(shortId);
					writeLog(`Custom datapoint '${shortId}' removed.`, 'debug', adapter);
					deletedCount++;
				}
			}
		}

		if (deletedCount > 0) {
			writeLog(`${deletedCount} custom values cleaned up.`, 'info', adapter);
		}
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`Error cleaning up custom values: ${msg}`, 'error', adapter);
	}
}

/**
 * Prüft und erzeugt alle im Mapping konfigurierten Standard-Datenpunkte im ioBroker-Baum.
 * Aktualisiert zudem fehlerhafte oder geänderte Eigenschaften existierender Objekte.
 *
 * @param adapter Die Instanz des ioBroker-Adapters.
 * @param cachedObjects Optionaler, bereits geladener Objektbaum zur Vermeidung mehrfacher DB-Reads.
 * @returns Ein Promise, das nach Abschluss der Erstellung aufgelöst wird.
 */
export async function ensureAllObjectsExist(
	adapter: LuxtronikAdapter,
	cachedObjects?: Record<string, ioBroker.Object>,
): Promise<void> {
	const config = adapter.config;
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

			let targetType: ioBroker.CommonType = definition.type === 'json' ? 'string' : definition.type;

			if (definition.role && ['value.datetime', 'value.time', 'date'].includes(definition.role)) {
				targetType = 'string';
			}

			let resolvedStates: Record<string, string> | undefined = undefined;
			if (definition.states) {
				if ('en' in definition.states || 'de' in definition.states) {
					resolvedStates = (definition.states as any)[lang] || (definition.states as any).en;
				} else {
					resolvedStates = definition.states as Record<string, string>;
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

			const isWritableState = Boolean(definition.write || isModbusEnabled);

			const commonDef: ioBroker.StateCommon = {
				name: finalName,
				type: targetType,
				role: definition.role,
				unit: definition.unit || '',
				read: definition.role === 'button' ? false : true,
				write: isWritableState,
				min: definition.min,
				max: definition.max,
				states: resolvedStates,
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
				let needsUpdate = false;
				const existingCommon = existingObj.common as Record<string, any>;

				if (
					existingCommon.type !== targetType ||
					existingCommon.role !== definition.role ||
					(existingCommon.unit || '') !== (definition.unit || '') ||
					JSON.stringify(existingCommon.name) !== JSON.stringify(commonDef.name) ||
					existingCommon.read !== commonDef.read ||
					existingCommon.write !== isWritableState ||
					existingCommon.min !== definition.min ||
					existingCommon.max !== definition.max ||
					JSON.stringify(existingCommon.states) !== JSON.stringify(resolvedStates)
				) {
					needsUpdate = true;
				}

				if (needsUpdate) {
					await adapter.extendObject(stateId, { type: 'state', common: commonDef });
					existingObj.common = { ...existingObj.common, ...commonDef };
					writeLog(`Properties of '${stateId}' synchronized (Repair).`, 'debug', adapter);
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
 * Erzeugt die vom Benutzer in der Konfiguration definierten Custom-Datenpunkte.
 * Nutzt `getValidatedCustomStates()`, erkennt Namenskollisionen nach ID-Bereinigung
 * und aktualisiert Objekte nur bei echten Änderungen.
 *
 * @param adapter Die Instanz des ioBroker-Adapters.
 * @param cachedObjects Optionaler, bereits geladener Objektbaum zur Vermeidung mehrfacher DB-Reads.
 * @returns Ein Promise, das nach Abschluss der Erstellung aufgelöst wird.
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
		const { config: custom, stateId, luxId, parsedFactor } = entry;
		const fullId = `${adapter.namespace}.${stateId}`;
		let role = 'state';
		const targetType: ioBroker.CommonType = custom.type === 'datetime' ? 'string' : custom.type;
		const isWritable = custom.source === 'parameter';

		if (custom.type === 'number') {
			role = 'value';
		} else if (custom.type === 'string') {
			role = 'text';
		} else if (custom.type === 'boolean') {
			role = isWritable ? 'switch' : 'sensor.switch';
		} else if (custom.type === 'datetime') {
			role = 'value.time';
		}

		const objDef = {
			type: 'state' as const,
			common: {
				name: custom.name,
				type: targetType,
				role: role,
				unit: custom.unit || '',
				read: true,
				write: isWritable,
			},
			native: {
				luxId,
				source: custom.source,
				factor: parsedFactor,
				customType: custom.type,
			},
		};

		const existingObj = existingObjects[fullId];
		if (!existingObj) {
			await adapter.setObjectNotExistsAsync(stateId, objDef);
			existingObjects[fullId] = { ...objDef, _id: fullId };
		} else {
			const exCommon = (existingObj.common || {}) as Record<string, any>;
			const exNative = (existingObj.native || {}) as Record<string, any>;

			const needsUpdate =
				exCommon.name !== objDef.common.name ||
				exCommon.type !== objDef.common.type ||
				exCommon.role !== objDef.common.role ||
				(exCommon.unit || '') !== objDef.common.unit ||
				exCommon.read !== objDef.common.read ||
				exCommon.write !== objDef.common.write ||
				exNative.luxId !== objDef.native.luxId ||
				exNative.source !== objDef.native.source ||
				exNative.factor !== objDef.native.factor ||
				exNative.customType !== objDef.native.customType;

			if (needsUpdate) {
				await adapter.extendObject(stateId, { common: objDef.common, native: objDef.native });
				existingObj.common = { ...existingObj.common, ...objDef.common };
				existingObj.native = { ...existingObj.native, ...objDef.native };
				writeLog(`[Custom] Properties of '${stateId}' updated.`, 'debug', adapter);
			}
		}

		adapter.createdStates.add(stateId);

		if (isWritable) {
			adapter.subscribeStates(stateId);
		}
	}
}
