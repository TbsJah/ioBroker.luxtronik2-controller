import type { LuxtronikAdapter } from './types';

/** Art des Zugriffs auf einen konfigurierten Fremd-Datenpunkt gemäß ioBroker `StateUsages`-Vertrag. */
export type StateUsageAccess = 'read' | 'write' | 'trigger';

/**
 * Eingehende Anfrage-Payload für die ioBroker-Admin-Nachricht `getStateUsages`.
 * Lokal typisiert für volle Abwärtskompatibilität mit älteren `@iobroker/types`- und `js-controller`-Versionen.
 */
export interface StateUsagesRequest {
	/** Optionale Liste gezielt angefragter State-IDs (ohne Angabe werden alle Verwendungen geliefert) */
	ids?: string[];
	/** Gewünschte Ausgabesprache für die Beschreibungstexte in `where` (z. B. `'de'` oder `'en'`) */
	lang?: string;
}

/** Einzelner Verwendungsnachweis eines benutzerkonfigurierten Fremd-Datenpunkts. */
export interface StateUsage {
	/** Vollständige ioBroker-State-ID des referenzierten Fremd-Datenpunkts */
	id: string;
	/** Optional true, wenn `id` ein Wildcard-Muster ist */
	pattern?: boolean;
	/** Zugriffsarten des Adapters auf diesen Datenpunkt */
	access?: StateUsageAccess[];
	/** Hierarchischer Ort der Verwendung für die Anzeige im Admin-Objekte-Tab */
	where: string[];
	/** Objekt-ID der referenzierenden Adapter-Instanz (`system.adapter.<namespace>`) */
	objectId?: string;
	/** Direkter Admin-Link in die Instanz-Konfiguration */
	link?: string;
	/** True, wenn die zugehörige Funktion aktuell aktiv ist; false bei hinterlegter, aber deaktivierter Option */
	active?: boolean;
	/** Optional true für rein zur Laufzeit ermittelte statt fest konfigurierte Verwendungen */
	runtime?: boolean;
}

/** Standardisierte Antwort-Payload (Version 1) auf `sendTo('<instance>', 'getStateUsages', ...)`. */
export interface StateUsagesAnswer {
	/** Protokollversion des Antwortformats (immer `1`) */
	version: 1;
	/** Liste aller ermittelten Verwendungen externer Datenpunkte */
	usages: StateUsage[];
	/** Optionale Fehlermeldung, falls die Auswertung fehlschlug */
	error?: string;
}

/**
 * Bereinigt eine konfigurierte Objekt-ID und filtert leere sowie Platzhalterwerte (`"undefined"`, `"null"`).
 *
 * @param value - Roher Konfigurationswert.
 * @returns Bereinigte Objekt-ID oder `null`.
 */
function normalizeOid(value: unknown): string | null {
	if (typeof value !== 'string') {
		return null;
	}
	const trimmed = value.trim();
	if (trimmed === '' || trimmed === 'undefined' || trimmed === 'null') {
		return null;
	}
	return trimmed;
}

/**
 * Prüft fehlertolerant, ob ein Konfigurationsschalter aktiviert ist.
 *
 * @param value - Roher Konfigurationswert.
 * @returns `true`, wenn der Wert boolesch `true`, `1` oder `'true'` ist.
 */
function isConfigEnabled(value: unknown): boolean {
	if (typeof value === 'boolean') {
		return value;
	}
	if (typeof value === 'number') {
		return value === 1;
	}
	if (typeof value === 'string') {
		const norm = value.trim().toLowerCase();
		return norm === 'true' || norm === '1';
	}
	return false;
}

/**
 * Prüft, ob ein unbekannter Wert ein reguläres Objekt (kein Array und nicht `null`) ist.
 *
 * @param value - Zu prüfender Wert.
 * @returns Type-Guard auf `Record<string, unknown>`.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Liest die erste gültige Objekt-ID aus einer Prioritätsliste möglicher Feldnamen eines Tabelleneintrags.
 *
 * @param entry - Konfigurations-Tabelleneintrag.
 * @param keys - Zu prüfende Feldnamen in Prioritätsreihenfolge.
 * @returns Erste gültige Objekt-ID oder `null`.
 */
function pickOid(entry: Record<string, unknown>, keys: ReadonlyArray<string>): string | null {
	for (const key of keys) {
		const candidate = normalizeOid(entry[key]);
		if (candidate) {
			return candidate;
		}
	}
	return null;
}

/**
 * Sammelt synchron und ohne langsame Datenbankabfragen alle benutzerkonfigurierten externen Datenpunkte
 * aus `adapter.config` für die ioBroker-Admin-Nachricht `getStateUsages`.
 * Eigene Adapter-States (`<namespace>.*`) sowie History-/Custom-Einträge werden bewusst ausgeschlossen.
 *
 * @param adapter - Aktive Instanz des Luxtronik-Adapters.
 * @param request - Optionale Anfrageparameter (`ids`-Filter, `lang`).
 * @returns Standardkonforme `StateUsagesAnswer` (Version 1).
 */
export function collectStateUsages(adapter: LuxtronikAdapter, request: StateUsagesRequest = {}): StateUsagesAnswer {
	const cfg = (adapter.config || {}) as unknown as Record<string, unknown>;
	const rawLang =
		typeof request.lang === 'string' && request.lang.trim() !== ''
			? request.lang
			: typeof cfg.language === 'string'
				? cfg.language
				: 'en';
	const isDe = rawLang.trim().toLowerCase().startsWith('de');
	const t = (de: string, en: string): string => (isDe ? de : en);

	const instanceObjectId = `system.adapter.${adapter.namespace}`;
	const instanceConfigLink = `#tab-instances/config/${instanceObjectId}`;
	const opMode = typeof cfg.operation_mode === 'string' ? cfg.operation_mode.trim() : 'readonly';
	const isWritableMode = opMode !== 'readonly';

	const usages: StateUsage[] = [];

	const addUsage = (rawId: unknown, where: string[], access: StateUsageAccess[], active: boolean): void => {
		const id = normalizeOid(rawId);
		if (!id) {
			return;
		}
		if (adapter.namespace && id.startsWith(`${adapter.namespace}.`)) {
			return;
		}
		usages.push({
			id,
			access,
			where,
			objectId: instanceObjectId,
			link: instanceConfigLink,
			active,
		});
	};

	// =========================================================
	// 1. Effizienz / COP & dynamische Stromkosten
	// =========================================================
	const copActive = isConfigEnabled(cfg.cop_calculation_active);
	const powerSource = typeof cfg.cop_source_power === 'string' ? cfg.cop_source_power.trim() : '';
	const thermalSource = typeof cfg.cop_source_thermal === 'string' ? cfg.cop_source_thermal.trim() : '';
	const priceSource = typeof cfg.cop_price_source === 'string' ? cfg.cop_price_source.trim() : '';

	addUsage(
		cfg.cop_oid_power_total,
		[t('Effizienz & COP', 'Efficiency & COP'), t('Externer Stromzähler', 'External power meter')],
		['read'],
		copActive && powerSource === 'external',
	);
	addUsage(
		cfg.cop_oid_thermal_total,
		[t('Effizienz & COP', 'Efficiency & COP'), t('Externer Wärmemengenzähler', 'External heat meter')],
		['read'],
		copActive && thermalSource === 'external',
	);
	addUsage(
		cfg.cop_price_oid,
		[t('Effizienz & Kosten', 'Efficiency & Costs'), t('Dynamischer Strompreis', 'Dynamic electricity price')],
		['read'],
		copActive && isConfigEnabled(cfg.cop_cost_active) && priceSource === 'external',
	);

	// =========================================================
	// 2. PV-Überschusssteuerung & WP-Leistungssensor
	// =========================================================
	const pvActive = isWritableMode && isConfigEnabled(cfg.pv_active);
	const pvBatteryActive = pvActive && isConfigEnabled(cfg.pv_battery_active);
	const pvWpPowerActive = (pvActive && isConfigEnabled(cfg.pv_wp_power_active)) || copActive;

	addUsage(
		cfg.pv_feed_in_dp,
		[t('PV-Überschuss', 'PV Surplus'), t('Netz-Einspeisung / Saldo', 'Grid feed-in / balance')],
		['read', 'trigger'],
		pvActive,
	);
	addUsage(
		cfg.pv_grid_import_dp,
		[t('PV-Überschuss', 'PV Surplus'), t('Separater Netzbezug', 'Separate grid import')],
		['read', 'trigger'],
		pvActive,
	);
	addUsage(
		cfg.pv_battery_dp,
		[t('PV-Überschuss', 'PV Surplus'), t('Batterie-Leistung', 'Battery power')],
		['read', 'trigger'],
		pvBatteryActive,
	);
	addUsage(
		cfg.pv_battery_discharge_dp,
		[t('PV-Überschuss', 'PV Surplus'), t('Batterie-Entladung', 'Battery discharge')],
		['read', 'trigger'],
		pvBatteryActive,
	);
	addUsage(
		cfg.pv_wp_power_dp,
		[t('PV-Überschuss & COP', 'PV Surplus & COP'), t('WP-Leistungsaufnahme', 'Heat pump power consumption')],
		['read', 'trigger'],
		pvWpPowerActive,
	);
	addUsage(
		cfg.pv_production_dp,
		[t('PV-Überschuss', 'PV Surplus'), t('Aktuelle PV-Erzeugung (Anzeige)', 'Current PV production (display)')],
		['read'],
		pvActive,
	);

	// =========================================================
	// 3. Zirkulationspumpe (ZIP): Externe Relais & Bewegungsmelder
	// =========================================================
	const zipOptActive = isWritableMode && isConfigEnabled(cfg.zip_optimierung_aktiv);
	const zipMode = typeof cfg.zip_control_mode === 'string' ? cfg.zip_control_mode.trim() : 'controller';
	const zipActorActive = zipOptActive && zipMode === 'actor';

	if (Array.isArray(cfg.actors)) {
		cfg.actors.forEach((entry, idx) => {
			if (!isRecord(entry)) {
				return;
			}
			const label = normalizeOid(entry.name) ?? `#${idx + 1}`;
			addUsage(
				entry.zip_external_relay_id,
				[t('ZIP-Steuerung', 'ZIP Control'), t(`Externes Relais (${label})`, `External relay (${label})`)],
				['read', 'write'],
				zipActorActive,
			);
		});
	}

	const motionActive = zipOptActive && isConfigEnabled(cfg.motion_sensors_aktiv);
	if (Array.isArray(cfg.motionSensors)) {
		cfg.motionSensors.forEach((entry, idx) => {
			if (!isRecord(entry)) {
				return;
			}
			const label = normalizeOid(entry.name) ?? `#${idx + 1}`;
			addUsage(
				entry.oid,
				[t('ZIP-Steuerung', 'ZIP Control'), t(`Bewegungsmelder (${label})`, `Motion sensor (${label})`)],
				['read', 'trigger'],
				motionActive,
			);
		});
	}

	// =========================================================
	// 4. Heizkreise (Thermischer Abgleich)
	// =========================================================
	const hcActive = isConfigEnabled(cfg.heating_circuits_enabled);

	addUsage(
		cfg.hc_total_flow_dp,
		[t('Heizkreise', 'Heating Circuits'), t('Gesamtdurchfluss-Sensor', 'Total flow sensor')],
		['read', 'trigger'],
		hcActive,
	);

	if (Array.isArray(cfg.heating_manifolds)) {
		cfg.heating_manifolds.forEach((entry, idx) => {
			if (!isRecord(entry)) {
				return;
			}
			const name = normalizeOid(entry.name) ?? `#${idx + 1}`;
			addUsage(
				pickOid(entry, ['supplyDp', 'supply_dp']),
				[t('Heizkreise', 'Heating Circuits'), t(`Verteiler ${name} (Vorlauf)`, `Manifold ${name} (Supply)`)],
				['read', 'trigger'],
				hcActive,
			);
			addUsage(
				pickOid(entry, ['flowDp', 'flow_dp']),
				[t('Heizkreise', 'Heating Circuits'), t(`Verteiler ${name} (Durchfluss)`, `Manifold ${name} (Flow)`)],
				['read', 'trigger'],
				hcActive,
			);
		});
	}

	if (Array.isArray(cfg.heating_circuits)) {
		cfg.heating_circuits.forEach((entry, idx) => {
			if (!isRecord(entry)) {
				return;
			}
			const name = normalizeOid(entry.name) ?? `#${idx + 1}`;
			const circuitEnabled = hcActive && entry.enabled !== false;
			addUsage(
				pickOid(entry, ['returnDp', 'return_dp']),
				[t('Heizkreise', 'Heating Circuits'), t(`Kreis ${name} (Rücklauf)`, `Circuit ${name} (Return)`)],
				['read', 'trigger'],
				circuitEnabled,
			);
			addUsage(
				pickOid(entry, ['roomTempDp', 'room_temp_dp']),
				[t('Heizkreise', 'Heating Circuits'), t(`Kreis ${name} (Raumtemperatur)`, `Circuit ${name} (Room)`)],
				['read', 'trigger'],
				circuitEnabled,
			);
		});
	}

	if (Array.isArray(request.ids) && request.ids.length > 0) {
		const requestedIds = new Set(request.ids);
		return {
			version: 1,
			usages: usages.filter(entry => requestedIds.has(entry.id)),
		};
	}

	return {
		version: 1,
		usages,
	};
}
