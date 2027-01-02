import { writeLog } from './logger';
import type { LuxtronikAdapter } from './types';

/** Unterstützte Widget-Gruppen für die automatische History-/Bucket-Zuweisung. */
export type WidgetHistoryGroup = 'cycle_timeline' | 'pv_cockpit' | 'history_chart' | 'all';

/** Modus beim Zuweisen einer Ziel-History-Instanz auf Datenpunkte. */
export type WidgetHistoryApplyMode = 'move' | 'add' | 'missing_only';

/** Logging-Profil zur Auswahl schlanker Defaults je Datenpunkttyp. */
type LoggingProfile = 'mode_bool' | 'temperature' | 'energy_counter' | 'power_sensor' | 'voltage_step';

interface WidgetOidSpec {
	/** Vollständige oder relative State-ID. */
	oid: string;
	/** Ob es sich um einen adapterfremden Datenpunkt handelt (z. B. externer Stromzähler). */
	isForeign: boolean;
	/** Logging-Profil für `changesMinDelta`, `debounce` und `changesRelogInterval`. */
	profile: LoggingProfile;
	/** Lesbare Kurzbeschreibung für Protokoll und Rückmeldung. */
	label: string;
}

/** Eintrag einer erkannten History-/InfluxDB-/SQL-Instanz inkl. Bucket-Name für `jsonConfig`. */
export interface HistoryInstanceOption {
	/** Anzeige-Label für das Auswahlfeld (z. B. `influxdb.1 (Bucket: endlos)`). */
	label: string;
	/** Technischer Instanzname (z. B. `influxdb.1`). */
	value: string;
}

/** Parameter für den `onMessage`-Befehl `configureWidgetHistory`. */
export interface ConfigureWidgetHistoryPayload {
	/** Widget-Gruppe (`cycle_timeline`, `pv_cockpit`, `history_chart`, `all`). */
	widgetGroup?: WidgetHistoryGroup;
	/** Ziel-History-Instanz (z. B. `influxdb.1`). */
	targetInstance?: string;
	/** Zuweisungsmodus (`move` = umziehen, `add` = zusätzlich aktivieren, `missing_only` = nur fehlende). */
	mode?: WidgetHistoryApplyMode;
	/** Ob optionale PV-/Netz-Leistungssensoren (für Direkt-PV im Donut) mit eingerichtet werden sollen. */
	includeSolarSensors?: boolean;
	/** Ob der externe Rücklauf-Sensor (`temperature_return_ext`) beim Verlaufschart mit eingerichtet werden soll. */
	includeReturnExt?: boolean;
	/** Schützt Fremd-OIDs beim Modus `move`, indem dort andere History-Instanzen nicht deaktiviert werden. */
	keepForeignExisting?: boolean;
}

/** Strukturiertes Ergebnis der History-Konfiguration für UI-Feedback und Logging. */
export interface ConfigureWidgetHistoryResult {
	/** True, wenn mindestens die Ziel-Instanz gültig war und der Vorgang ohne Abbruch lief. */
	ok: boolean;
	/** Ausgewählte Ziel-Instanz. */
	targetInstance: string;
	/** Ausgewählte Widget-Gruppe. */
	widgetGroup: WidgetHistoryGroup;
	/** Anzahl neu aktivierter bzw. umgezogener Datenpunkte. */
	updated: string[];
	/** Anzahl bereits korrekt in der Ziel-Instanz aktiver Datenpunkte. */
	alreadyConfigured: string[];
	/** Übersprungene Datenpunkte (z. B. bei `missing_only`). */
	skipped: string[];
	/** Nicht existierende oder fehlgeschlagene Datenpunkte. */
	failed: Array<{ oid: string; reason: string }>;
	/** Lesbare Zusammenfassung für die Admin-UI. */
	message: string;
}

const HISTORY_INSTANCE_RE = /^(influxdb|history|sql)\.\d+$/i;

/**
 * Prüft, ob ein Config-Feld explizit auf interne Quelle gestellt wurde.
 *
 * @param val - Konfigurationswert.
 * @returns true, wenn explizit intern/deaktiviert.
 */
function isExplicitlyInternal(val: unknown): boolean {
	if (val === false) {
		return true;
	}
	if (typeof val !== 'string') {
		return false;
	}
	const s = val.trim().toLowerCase();
	return s === 'internal' || s === 'intern' || s === 'luxtronik' || s === 'off' || s === 'none';
}

/**
 * Liefert typgerechte, speicherschonende Logging-Defaults für den Endlos-Bucket.
 *
 * @param profile - Logging-Profil des Datenpunkts.
 * @param unit - Einheit aus `common.unit` (für Wh/kWh-Skalierung).
 * @returns Konfigurationsobjekt für `common.custom[targetInstance]`.
 */
function buildCustomLoggingConfig(profile: LoggingProfile, unit: string): Record<string, unknown> {
	const u = unit.trim().toLowerCase();
	switch (profile) {
		case 'mode_bool':
			return {
				enabled: true,
				changesOnly: true,
				debounce: 0,
				retention: 0,
				changesRelogInterval: 3600,
				changesMinDelta: 0,
			};
		case 'temperature':
			return {
				enabled: true,
				changesOnly: true,
				debounce: 1000,
				retention: 0,
				changesRelogInterval: 1800,
				changesMinDelta: 0.1,
			};
		case 'energy_counter':
			return {
				enabled: true,
				changesOnly: true,
				debounce: 1000,
				retention: 0,
				changesRelogInterval: 3600,
				changesMinDelta: u === 'wh' ? 50 : 0.05,
			};
		case 'power_sensor':
			return {
				enabled: true,
				changesOnly: true,
				debounce: 2000,
				retention: 0,
				changesRelogInterval: 1800,
				changesMinDelta: u === 'kw' ? 0.05 : 50,
			};
		case 'voltage_step':
			return {
				enabled: true,
				changesOnly: true,
				debounce: 500,
				retention: 0,
				changesRelogInterval: 3600,
				changesMinDelta: 0.1,
			};
	}
}

/**
 * Sammelt alle relevanten Datenpunkte für eine Widget-Gruppe inkl. konfigurierter Fremd-Zähler.
 *
 * @param adapter - Aktive Adapter-Instanz.
 * @param group - Gewählte Widget-Gruppe.
 * @param options - Zusatzoptionen (optionale Solar-/Rücklauf-Sensoren).
 * @param options.includeSolarSensors - PV-/Netz-Leistungssensoren für Direkt-PV einschließen.
 * @param options.includeReturnExt - Externen Rücklauf-Sensor einschließen.
 * @returns Deduplizierte Liste aller betroffenen Datenpunkte.
 */
function collectWidgetOidSpecs(
	adapter: LuxtronikAdapter,
	group: WidgetHistoryGroup,
	options: { includeSolarSensors: boolean; includeReturnExt: boolean },
): WidgetOidSpec[] {
	const ns = adapter.namespace;
	const cfg = adapter.config as unknown as Record<string, unknown>;
	const specs: WidgetOidSpec[] = [];
	const seen = new Set<string>();

	const addOwn = (relPath: string, profile: LoggingProfile, label: string): void => {
		const fullId = `${ns}.${relPath}`;
		if (!seen.has(fullId)) {
			seen.add(fullId);
			specs.push({ oid: fullId, isForeign: false, profile, label });
		}
	};

	const addForeign = (rawOid: unknown, profile: LoggingProfile, label: string): void => {
		const oid = typeof rawOid === 'string' ? rawOid.trim() : '';
		if (!oid || seen.has(oid)) {
			return;
		}
		seen.add(oid);
		specs.push({ oid, isForeign: !oid.startsWith(`${ns}.`), profile, label });
	};

	const extThermal =
		!isExplicitlyInternal(cfg.cop_source_thermal) && typeof cfg.cop_oid_thermal_total === 'string'
			? cfg.cop_oid_thermal_total.trim()
			: '';
	const extPower =
		!isExplicitlyInternal(cfg.cop_source_power) && typeof cfg.cop_oid_power_total === 'string'
			? cfg.cop_oid_power_total.trim()
			: '';
	const addEnergyMeters = (): void => {
		if (extThermal) {
			addForeign(extThermal, 'energy_counter', 'Externer Wärmemengenzähler');
		} else {
			addOwn('Information.09_ThermalEnergy.thermalenergy_total', 'energy_counter', 'Wärmemenge gesamt');
		}
		if (extPower) {
			addForeign(extPower, 'energy_counter', 'Externer Stromzähler');
		} else {
			addOwn('Information.10_Energy.energy_total', 'energy_counter', 'Stromverbrauch gesamt');
		}
	};

	if (group === 'cycle_timeline' || group === 'all') {
		addOwn('Information.03_Outputs.VD1out', 'mode_bool', 'Verdichter (VD1)');
		addOwn('Information.08_OperatingState.WP_BZ_akt', 'mode_bool', 'Betriebsart');
		addOwn('Information.08_OperatingState.adapter_override_state', 'mode_bool', 'Adaptereingriff');
		addOwn('Information.01_Temperatures.temperature_outside', 'temperature', 'Außentemperatur');
		addEnergyMeters();
	}

	if (group === 'pv_cockpit' || group === 'all') {
		addOwn('Information.17_PV_Surplus.pv_boost_active', 'mode_bool', 'PV-Boost aktiv');
		addOwn('Information.03_Outputs.VD1out', 'mode_bool', 'Verdichter (VD1)');
		addEnergyMeters();
		if (options.includeSolarSensors) {
			addForeign(cfg.pv_feed_in_dp, 'power_sensor', 'Netz-Einspeise-/Bezugssensor');
			addForeign(cfg.pv_production_dp, 'power_sensor', 'PV-Erzeugungssensor');
		}
	}

	if (group === 'history_chart' || group === 'all') {
		addOwn('Information.01_Temperatures.temperature_supply', 'temperature', 'Vorlauf');
		addOwn('Information.01_Temperatures.temperature_return', 'temperature', 'Rücklauf');
		if (options.includeReturnExt) {
			addOwn('Information.01_Temperatures.temperature_return_ext', 'temperature', 'Rücklauf extern');
		}
		addOwn('Information.01_Temperatures.temperature_target_return', 'temperature', 'Rücklauf Soll');
		addOwn('Information.01_Temperatures.Warmwassertemperatur_Ist', 'temperature', 'Warmwasser Ist');
		addOwn('Information.01_Temperatures.temperature_outside', 'temperature', 'Außentemperatur');
		addOwn('Settings.04_HUP.heating_system_circ_pump_voltage_nominal', 'voltage_step', 'HUP-Spannung');
		addOwn('Information.08_OperatingState.WP_BZ_akt', 'mode_bool', 'Betriebsart');
		addOwn('Information.03_Outputs.Virtual_ZIP_Status', 'mode_bool', 'ZIP-Status');
	}

	return specs;
}

/**
 * Listet alle installierten History-/InfluxDB-/SQL-Instanzen inklusive erkanntem Bucket- bzw. Datenbanknamen auf.
 *
 * @param adapter - Aktive Adapter-Instanz.
 * @returns Sortierte Optionsliste für `jsonConfig` (`sendTo`).
 */
export async function listHistoryInstancesWithBuckets(adapter: LuxtronikAdapter): Promise<HistoryInstanceOption[]> {
	const options: HistoryInstanceOption[] = [];
	try {
		const view = await adapter.getObjectViewAsync('system', 'instance', {
			startkey: 'system.adapter.',
			endkey: 'system.adapter.\u9999',
		});
		const rows = Array.isArray(view?.rows) ? view.rows : [];
		for (const row of rows) {
			const id = String(row?.id || '');
			const instName = id.replace(/^system\.adapter\./, '');
			if (!HISTORY_INSTANCE_RE.test(instName)) {
				continue;
			}
			const native = (row?.value as { native?: Record<string, unknown> } | undefined)?.native || {};
			const bucket = typeof native.bucket === 'string' && native.bucket.trim() ? native.bucket.trim() : '';
			const dbname = typeof native.dbname === 'string' && native.dbname.trim() ? native.dbname.trim() : '';
			const org =
				typeof native.organization === 'string' && native.organization.trim() ? native.organization.trim() : '';
			const detail = bucket
				? `Bucket: ${bucket}${org ? ` · ${org}` : ''}`
				: dbname
					? `DB: ${dbname}`
					: instName.startsWith('history.')
						? 'JSON-History'
						: '';
			options.push({
				value: instName,
				label: detail ? `${instName} (${detail})` : instName,
			});
		}
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`[WidgetHistory] Could not enumerate history instances: ${msg}`, 'warn', adapter);
	}

	options.sort((a, b) => a.value.localeCompare(b.value));
	return options;
}

/**
 * Konfiguriert das History-Logging (`common.custom`) für alle benötigten Datenpunkte einer Widget-Gruppe
 * auf die gewählte Ziel-Instanz (z. B. Endlos-Bucket `influxdb.1`).
 *
 * @param adapter - Aktive Adapter-Instanz.
 * @param payload - Konfigurationsparameter aus `onMessage`.
 * @returns Strukturiertes Ergebnis mit Zählern und lesbarer Rückmeldung.
 */
export async function configureWidgetHistory(
	adapter: LuxtronikAdapter,
	payload: ConfigureWidgetHistoryPayload,
): Promise<ConfigureWidgetHistoryResult> {
	const widgetGroup: WidgetHistoryGroup =
		payload.widgetGroup === 'cycle_timeline' ||
		payload.widgetGroup === 'pv_cockpit' ||
		payload.widgetGroup === 'history_chart' ||
		payload.widgetGroup === 'all'
			? payload.widgetGroup
			: 'cycle_timeline';

	const mode: WidgetHistoryApplyMode =
		payload.mode === 'move' || payload.mode === 'add' || payload.mode === 'missing_only' ? payload.mode : 'move';

	const targetInstance = String(payload.targetInstance || '').trim();
	const includeSolarSensors = payload.includeSolarSensors === true;
	const includeReturnExt = payload.includeReturnExt === true;
	const keepForeignExisting = payload.keepForeignExisting !== false;

	const result: ConfigureWidgetHistoryResult = {
		ok: false,
		targetInstance,
		widgetGroup,
		updated: [],
		alreadyConfigured: [],
		skipped: [],
		failed: [],
		message: '',
	};

	if (!HISTORY_INSTANCE_RE.test(targetInstance)) {
		result.message = 'Bitte zuerst eine gültige Ziel-Instanz (z. B. influxdb.1, history.0 oder sql.0) auswählen.';
		return result;
	}

	const specs = collectWidgetOidSpecs(adapter, widgetGroup, { includeSolarSensors, includeReturnExt });

	for (const spec of specs) {
		try {
			const obj = await adapter.getForeignObjectAsync(spec.oid);
			if (!obj) {
				result.failed.push({ oid: spec.oid, reason: 'Objekt existiert nicht' });
				continue;
			}

			const existingCustom =
				obj.common?.custom && typeof obj.common.custom === 'object'
					? (obj.common.custom as Record<string, Record<string, unknown>>)
					: {};
			const enabledInstances = Object.entries(existingCustom)
				.filter(([inst, entry]) => HISTORY_INSTANCE_RE.test(inst) && entry?.enabled === true)
				.map(([inst]) => inst);

			const targetAlreadyEnabled = enabledInstances.includes(targetInstance);
			const otherEnabled = enabledInstances.filter(inst => inst !== targetInstance);
			const shouldDisableOthers = mode === 'move' && !(spec.isForeign && keepForeignExisting);

			if (mode === 'missing_only' && enabledInstances.length > 0) {
				result.skipped.push(spec.oid);
				continue;
			}

			if (targetAlreadyEnabled && (!shouldDisableOthers || otherEnabled.length === 0)) {
				result.alreadyConfigured.push(spec.oid);
				continue;
			}

			const unit = typeof obj.common?.unit === 'string' ? obj.common.unit : '';
			const customPatch: Record<string, unknown> = {};

			if (!targetAlreadyEnabled) {
				customPatch[targetInstance] = buildCustomLoggingConfig(spec.profile, unit);
			}

			if (shouldDisableOthers) {
				for (const otherInst of otherEnabled) {
					customPatch[otherInst] = {
						...existingCustom[otherInst],
						enabled: false,
					};
				}
			}

			await adapter.extendForeignObjectAsync(spec.oid, {
				common: {
					custom: customPatch,
				},
			});
			result.updated.push(spec.oid);
		} catch (err: unknown) {
			const reason = err instanceof Error ? err.message : String(err);
			result.failed.push({ oid: spec.oid, reason });
		}
	}

	result.ok = result.failed.length === 0 || result.updated.length > 0 || result.alreadyConfigured.length > 0;
	const parts = [`${result.updated.length} aktualisiert`, `${result.alreadyConfigured.length} bereits OK`];
	if (result.skipped.length > 0) {
		parts.push(`${result.skipped.length} übersprungen`);
	}
	if (result.failed.length > 0) {
		parts.push(`${result.failed.length} fehlgeschlagen`);
	}
	result.message = `Ziel ${targetInstance} (${widgetGroup}): ${parts.join(', ')}.`;
	writeLog(`[WidgetHistory] ${result.message}`, result.failed.length > 0 ? 'warn' : 'info', adapter);
	return result;
}
