import type { LuxtronikAdapter } from './types';

/** Konfiguration eines Heizkreisverteilers (z. B. EG oder OG). */
export interface HeatingManifoldConfig {
	/** Optionale explizite, stabile Kanal-ID des Verteilers */
	id?: string;
	/** Kurzname des Verteilers (z. B. EG, OG) */
	name: string;
	/** Fremde ioBroker-State-ID des Verteiler-Vorlaufsensors */
	supplyDp?: string;
	/** Optionaler Kalibrier-Offset des Vorlauffühlers in Kelvin */
	offset?: number;
	/** Optionale fremde ioBroker-State-ID eines Verteiler-Durchflusssensors (l/min oder l/h) */
	flowDp?: string;
}

/** Konfiguration eines einzelnen Heizkreislaufs aus der Adapter-Config. */
export interface HeatingCircuitConfig {
	/** Optionale explizite, stabile Kanal-ID des Heizkreises */
	id?: string;
	/** Gibt an, ob dieser Heizkreis in der Auswertung berücksichtigt wird */
	enabled: boolean;
	/** Optionaler Name des zugehörigen Verteilers (z. B. EG, OG) */
	manifold?: string;
	/** Klartextname des Heizkreises bzw. Raums */
	name: string;
	/** Fremde ioBroker-State-ID des Rücklauf-Temperatursensors */
	returnDp: string;
	/** Optionaler Kalibrier-Offset des Rücklauffühlers in Kelvin */
	offset?: number;
	/** Optionale Kreislänge in Metern für hydraulische Richtwerte */
	lengthM?: number;
	/** Optionaler aktuell eingestellter Durchfluss in l/min */
	currentFlowLpm?: number;
	/** Optionale fremde ioBroker-State-ID eines Raumtemperatursensors */
	roomTempDp?: string;
	/** Optionale Wunsch-Raumtemperatur in °C */
	roomTarget?: number;
}

/** Bewertungs-Statuscode für den hydraulisch-thermischen Abgleich. */
export type CircuitStatusCode =
	| 'ok'
	| 'throttle_shortcircuit'
	| 'open_undersupplied'
	| 'throttle_room_warm'
	| 'open_room_cold'
	| 'check_curve_cold'
	| 'warn_shortcircuit'
	| 'waiting_cycle'
	| 'no_data';

/** Aufbereitete Kennzahlen pro Heizkreisverteiler für JSON-Summary und Widget. */
export interface ManifoldSnapshotEntry {
	/** Eindeutiger Kanal-Slug des Verteilers */
	id: string;
	/** Anzeigename des Verteilers (z. B. EG, OG) */
	name: string;
	/** Konfigurations-Signatur des Verteilers zur Snapshot-Validierung */
	configSignature?: string;
	/** Aktuelle Live-Vorlauftemperatur am Verteiler in °C (Sensor oder WP-Fallback) */
	supplyTemp: number | null;
	/** Eingefrorene Vorlauftemperatur am Verteiler aus dem letzten stabilen Heiztakt in °C */
	stableSupplyTemp: number | null;
	/** Gibt an, ob ein eigener Verteiler-Vorlaufsensor aktiv ist */
	hasDedicatedSupplySensor: boolean;
	/** Aktueller Temperaturabfall vom WP-Vorlauf zum Verteiler in Kelvin (negativ = Verlust) */
	supplyDropVsWp: number | null;
	/** Eingefrorener Temperaturabfall vom WP-Vorlauf zum Verteiler im letzten stabilen Heiztakt in Kelvin */
	stableSupplyDropVsWp: number | null;
	/** Summe der eingetragenen Einzelkreis-Durchflüsse an diesem Verteiler in l/min */
	calculatedFlowLpm: number;
	/** Gemessener Live-Durchfluss dieses Verteilers in l/min (falls Sensor vorhanden) */
	liveFlowLpm: number | null;
	/** Effektiver Durchfluss dieses Verteilers in l/min */
	effectiveFlowLpm: number | null;
	/** Durchschnittliche Rücklauftemperatur der Kreise an diesem Verteiler (Snapshot, sonst Live) in °C */
	avgReturnTemp: number | null;
	/** Durchschnittliche Rücklauftemperatur im letzten stabilen Snapshot in °C */
	stableAvgReturnTemp: number | null;
	/** Aktuelle durchschnittliche Live-Rücklauftemperatur der Kreise an diesem Verteiler in °C */
	liveAvgReturnTemp: number | null;
	/** Anzahl aktiver Heizkreise an diesem Verteiler */
	circuitCount: number;
}

/** Aufbereiteter Einzelkreis-Eintrag für den JSON-Summary-State und das Widget. */
export interface CircuitSnapshotEntry {
	/** Eindeutiger Kanal-Slug des Heizkreises */
	id: string;
	/** Anzeigename des Heizkreises */
	name: string;
	/** Konfigurations-Signatur des Heizkreises zur Snapshot-Validierung */
	configSignature?: string;
	/** Name des zugeordneten Verteilers (leer falls keiner zugeordnet) */
	manifold: string;
	/** Konfigurierte Kreislänge in Metern */
	lengthM: number;
	/** Berechneter Wasserinhalt des Heizkreises in Litern */
	waterVolumeL: number | null;
	/** Ungefähre Durchlaufzeit vom Vorlauf zum Rücklauf in Minuten */
	transitTimeMin: number | null;
	/** Erwarteter Ankunftszeitpunkt der Wärmefront am Rücklauf (Unix-ms) */
	expectedArrivalTs: number | null;
	/** Gibt an, ob die berechnete Durchlaufzeit seit Taktstart bereits erreicht ist */
	frontArrived: boolean;
	/** Berechnete Strömungsgeschwindigkeit im Rohr in m/s */
	flowVelocityMs: number | null;
	/** Verwendete Live-Vorlauftemperatur für die Spreizungsberechnung in °C */
	effectiveSupplyTemp: number | null;
	/** Theoretischer Längenanteil an der Gesamtlänge in Prozent */
	hydraulicSharePct: number | null;
	/** Konfigurierter aktueller Durchfluss in l/min */
	currentFlowLpm: number | null;
	/** Berechneter Durchfluss-Richtwert in l/min */
	recommendedFlowLpm: number | null;
	/** Kalibrierte Live-Rücklauftemperatur in °C */
	liveReturnTemp: number | null;
	/** Aktuelle Live-Spreizung ΔT in Kelvin */
	liveSpread: number | null;
	/** Aktuelle Raumtemperatur in °C */
	liveRoomTemp: number | null;
	/** Aktuelle Live-Abweichung der Rücklauftemperatur zum Live-Durchschnitt in Kelvin */
	liveDeviationToAvg: number | null;
	/** Aktuelle Live-Abweichung der Raumtemperatur zur Zieltemperatur in Kelvin */
	liveRoomDeviation: number | null;
	/** Bewertungs-Statuscode auf Basis der Live-Werte */
	liveStatus: CircuitStatusCode;
	/** Klartext-Empfehlung auf Basis der Live-Werte */
	liveRecommendation: string;
	/** Konfigurierte Ziel-Raumtemperatur in °C */
	roomTarget: number | null;
	/** Rücklauftemperatur aus dem letzten stabilen Heiztakt in °C */
	stableReturnTemp: number | null;
	/** Spreizung ΔT aus dem letzten stabilen Heiztakt in Kelvin */
	stableSpread: number | null;
	/** Raumtemperatur aus dem letzten stabilen Heiztakt in °C */
	stableRoomTemp: number | null;
	/** Abweichung der Rücklauftemperatur zum Durchschnitt aller aktiven Kreise (Snapshot, sonst Live) in Kelvin */
	deviationToAvg: number | null;
	/** Abweichung der Raumtemperatur zur Zieltemperatur (Snapshot, sonst Live) in Kelvin */
	roomDeviation: number | null;
	/** Ermittelter Abgleichs-Statuscode (Snapshot, sonst Live) */
	status: CircuitStatusCode;
	/** Klartext-Handlungsempfehlung für den Abgleich (Snapshot, sonst Live) */
	recommendation: string;
}

interface ManifoldRuntime {
	id: string;
	key: string;
	configSignature: string;
	cfg: HeatingManifoldConfig;
	rawSupply: number | null;
	rawSupplyTs: number | null;
	rawFlow: number | null;
	rawFlowTs: number | null;
	stableSupply: number | null;
	stableSupplyDropVsWp: number | null;
}

interface CircuitRuntime {
	id: string;
	manifoldKey: string;
	manifoldName: string;
	configSignature: string;
	cfg: HeatingCircuitConfig;
	rawReturn: number | null;
	rawReturnTs: number | null;
	rawRoom: number | null;
	rawRoomTs: number | null;
	stableReturn: number | null;
	stableSpread: number | null;
	stableRoom: number | null;
}

const BASE_FOLDER = 'Information.18_HeatingCircuits';
/** Zeitfenster zum Bündeln schneller Fremd-Sensor-Updates (ms) */
const SENSOR_DEBOUNCE_MS = 300;
/** Obergrenze der Verzögerung bei durchgehenden Sensor-Bursts (ms) */
const SENSOR_MAX_DEBOUNCE_WAIT_MS = 1000;
/** Maximales Alter wiederhergestellter Heizkreis-Snapshots (14 Tage) */
const DEFAULT_SNAPSHOT_MAX_AGE_DAYS = 14;
/** Maximales zulässiges Messwertalter für Live-Fremdsensoren (30 Minuten) */
const DEFAULT_SENSOR_MAX_AGE_MS = 30 * 60_000;

/** Gemeinsame Definition aller globalen States unter Information.18_HeatingCircuits */
const GLOBAL_STATE_DEFS: ReadonlyArray<{
	id: string;
	name: string;
	type: ioBroker.CommonType;
	role: string;
	unit?: string;
}> = [
	{ id: 'is_stable_heating', name: 'Stable heating phase active', type: 'boolean', role: 'indicator' },
	{ id: 'last_stable_snapshot', name: 'Last stable snapshot timestamp', type: 'number', role: 'value.time' },
	{
		id: 'avg_circuit_return',
		name: 'Average circuit return temperature',
		type: 'number',
		role: 'value.temperature',
		unit: '°C',
	},
	{
		id: 'max_return_spread',
		name: 'Max return difference across circuits',
		type: 'number',
		role: 'value.temperature',
		unit: 'K',
	},
	{
		id: 'calculated_total_flow_lpm',
		name: 'Calculated total flow rate (l/min)',
		type: 'number',
		role: 'value',
		unit: 'l/min',
	},
	{
		id: 'calculated_total_flow_lph',
		name: 'Calculated total flow rate (l/h)',
		type: 'number',
		role: 'value',
		unit: 'l/h',
	},
	{
		id: 'max_transit_time_min',
		name: 'Longest circuit transit time',
		type: 'number',
		role: 'value',
		unit: 'min',
	},
	{
		id: 'effective_stabilize_min',
		name: 'Effective snapshot stabilization time',
		type: 'number',
		role: 'value',
		unit: 'min',
	},
	{ id: 'circuits_summary_json', name: 'Heating circuits summary JSON', type: 'string', role: 'json' },
];

/** Alle reservierten Namen auf oberster Ebene unter Information.18_HeatingCircuits (verhindert Überschneidungen mit globalen States) */
const RESERVED_CIRCUIT_SLUGS_LOWER = new Set<string>([
	'manifolds',
	...GLOBAL_STATE_DEFS.map(def => def.id.toLowerCase()),
]);

/**
 * Erzeugt einen ioBroker-kompatiblen Kanalnamen aus einer Bezeichnung.
 *
 * @param name - Klartextname
 * @param fallbackPrefix - Präfix für den Fallback
 * @param index - Fallback-Index
 * @returns Bereinigter Kanal-Slug
 */
function toSlug(name: string, fallbackPrefix: string, index: number): string {
	const cleaned = (name || `${fallbackPrefix}_${index + 1}`)
		.trim()
		.replace(/ä/gi, 'ae')
		.replace(/ö/gi, 'oe')
		.replace(/ü/gi, 'ue')
		.replace(/ß/g, 'ss')
		.replace(/[^a-zA-Z0-9_-]+/g, '_')
		.replace(/^_+|_+$/g, '');
	return cleaned || `${fallbackPrefix}_${index + 1}`;
}

/**
 * Ermittelt eine garantiert eindeutige Kanal-ID (bevorzugt explizite ID, sonst Slug aus Name)
 * und zählt bei Kollisionen mit anderen Kreisen oder globalen State-IDs hoch.
 *
 * @param explicitId - Optionale explizite ID aus der Konfiguration
 * @param name - Klartextname
 * @param fallbackPrefix - Präfix für den Fallback
 * @param index - Fallback-Index
 * @param usedLower - Menge bereits vergebener IDs (in Kleinbuchstaben)
 * @param reservedLower - Optionale Menge reservierter Namen (in Kleinbuchstaben)
 * @returns Eindeutiger Kanal-Slug
 */
function resolveUniqueSlug(
	explicitId: string | undefined,
	name: string,
	fallbackPrefix: string,
	index: number,
	usedLower: Set<string>,
	reservedLower?: Set<string>,
): string {
	const preferredRaw = typeof explicitId === 'string' && explicitId.trim() !== '' ? explicitId.trim() : name;
	const base = toSlug(preferredRaw, fallbackPrefix, index);

	const isTaken = (candidate: string): boolean => {
		const lower = candidate.toLowerCase();
		return usedLower.has(lower) || Boolean(reservedLower?.has(lower));
	};

	let candidate = base;
	let suffix = 2;
	while (isTaken(candidate)) {
		candidate = `${base}_${suffix}`;
		suffix++;
	}

	usedLower.add(candidate.toLowerCase());
	return candidate;
}

/**
 * Normalisiert Verteilernamen für den fehlertoleranten Abgleich.
 *
 * @param name - Verteilername
 * @returns Normalisierter Schlüssel in Kleinbuchstaben
 */
function normKey(name: string | undefined): string {
	return (name || '').trim().toLowerCase();
}

/**
 * Rundet Zahlen sicher auf eine definierte Anzahl Nachkommastellen.
 *
 * @param val - Eingabewert
 * @param digits - Nachkommastellen
 * @returns Gerundete Zahl
 */
function roundTo(val: number, digits = 2): number {
	const f = Math.pow(10, digits);
	return Math.round(val * f) / f;
}

/**
 * Wandelt einen beliebigen State-Wert typsicher in eine endliche Zahl um.
 *
 * @param val - State-Wert
 * @returns Endliche Zahl oder null
 */
function toNumber(val: unknown): number | null {
	if (typeof val === 'number') {
		return Number.isFinite(val) ? val : null;
	}
	if (typeof val === 'string') {
		const trimmed = val.trim();
		if (trimmed === '') {
			return null;
		}
		const n = Number(trimmed.replace(',', '.'));
		return Number.isFinite(n) ? n : null;
	}
	return null;
}

/**
 * Liefert einen gespeicherten Messwert nur dann zurück, wenn sein Zeitstempel noch innerhalb der Frischegrenze liegt.
 *
 * @param val - Gespeicherter Messwert
 * @param ts - Zeitstempel des Messwerts (ms)
 * @param nowMs - Aktueller Zeitstempel (ms)
 * @param maxAgeMs - Maximal zulässiges Messwertalter (ms)
 * @returns Frischer Messwert oder null
 */
function getFreshValue(val: number | null, ts: number | null, nowMs: number, maxAgeMs: number): number | null {
	if (val === null) {
		return null;
	}
	if (ts !== null && ts > 0 && nowMs - ts > maxAgeMs) {
		return null;
	}
	return val;
}

/**
 * Prüft anhand einer Einheiten-Zeichenkette, ob ein Durchflusssensor in l/h statt l/min liefert.
 *
 * @param unit - Einheit aus `common.unit` des Fremd-Objekts
 * @returns Divisor zur Umrechnung in l/min (`60` bei l/h, sonst `1`)
 */
function resolveFlowDivisor(unit: unknown): number {
	if (typeof unit !== 'string') {
		return 1;
	}
	const norm = unit.trim().toLowerCase().replace(/\s+/g, '');
	if (norm === 'l/h' || norm === 'lph' || norm === 'l/std' || norm === 'liter/h') {
		return 60;
	}
	return 1;
}

/**
 * Erzeugt eine deterministische Konfigurations-Signatur für einen Verteiler,
 * damit geänderte Vorlauf-Sensoren oder Offsets veraltete Snapshots sicher invalidieren.
 *
 * @param cfg - Normalisierte Verteiler-Konfiguration
 * @returns Konfigurations-Signatur
 */
function buildManifoldConfigSignature(cfg: HeatingManifoldConfig): string {
	return `${cfg.supplyDp ?? ''}|${cfg.offset ?? 0}|${cfg.flowDp ?? ''}`;
}

/**
 * Erzeugt eine deterministische Konfigurations-Signatur für einen Heizkreis,
 * damit geänderte Sensoren, Offsets, Kreislängen oder Rohrparameter veraltete Snapshots invalidieren.
 *
 * @param cfg - Normalisierte Heizkreis-Konfiguration
 * @param manifold - Zugeordneter Verteiler (falls vorhanden)
 * @param innerDiaMm - Konfigurierter Rohr-Innendurchmesser in mm
 * @returns Konfigurations-Signatur
 */
function buildCircuitConfigSignature(
	cfg: HeatingCircuitConfig,
	manifold: ManifoldRuntime | undefined,
	innerDiaMm: number,
): string {
	const mSig = manifold ? `${manifold.key}:${manifold.cfg.supplyDp ?? ''}:${manifold.cfg.offset ?? 0}` : '';
	return [cfg.returnDp, cfg.offset ?? 0, cfg.lengthM ?? 0, cfg.roomTempDp ?? '', mSig, innerDiaMm].join('|');
}

/**
 * Verwaltet externe Heizkreisverteiler-, Rücklauf- und Raumtemperatursensoren
 * für den hydraulischen und thermischen Abgleich inklusive Durchlaufzeit-Berechnung.
 */
export class HeatingCircuitManager {
	private readonly adapter: LuxtronikAdapter;
	private manifolds: ManifoldRuntime[] = [];
	private manifoldByKey = new Map<string, ManifoldRuntime>();
	private circuits: CircuitRuntime[] = [];

	private watchedReturnIds = new Map<string, CircuitRuntime[]>();
	private watchedRoomIds = new Map<string, CircuitRuntime[]>();
	private watchedManifoldSupplyIds = new Map<string, ManifoldRuntime[]>();
	private watchedManifoldFlowIds = new Map<string, ManifoldRuntime[]>();
	private flowDivisorById = new Map<string, number>();

	private totalFlowDp = '';
	private liveTotalFlowLpm: number | null = null;
	private liveTotalFlowTs: number | null = null;
	private heatingStartTs: number | null = null;
	private lastIsHeatingNow = false;
	private isStableHeating = false;
	private effectiveStabilizeMin = 15;
	private lastStableSnapshotTs = 0;
	private lastSupplyTemp: number | null = null;
	private lastWpReturnTemp: number | null = null;
	private stableSupplyTemp: number | null = null;
	private stableWpReturnTemp: number | null = null;
	private stableTotalFlowLpm: number | null = null;

	/** Cache zuletzt geschriebener State-Werte zur Reduzierung unnötiger DB-Writes */
	private lastPublishedValues = new Map<string, ioBroker.StateValue>();
	/** Serialisierungs- und zeitlicher Debounce-Zustand für schnelle Sensor-Bursts */
	private disposed = false;
	private isRecalculating = false;
	private recalcPending = false;
	private debounceTimer: ioBroker.Timeout | undefined;
	private debounceFirstRequestTs: number | null = null;
	private debouncePromise: Promise<void> | null = null;
	private debounceResolvers: Array<() => void> = [];
	private followUpPromise: Promise<void> | null = null;
	private followUpResolvers: Array<() => void> = [];

	/**
	 * Erstellt eine neue Manager-Instanz.
	 *
	 * @param adapter - Laufende Adapter-Instanz
	 */
	public constructor(adapter: LuxtronikAdapter) {
		this.adapter = adapter;
	}

	/**
	 * Ermittelt das maximal zulässige Messwertalter für Fremdsensoren in Millisekunden.
	 *
	 * @returns Maximales Alter in ms (Standard 30 Minuten)
	 */
	private getMaxSensorAgeMs(): number {
		const cfg = this.adapter.config as Record<string, any>;
		const mins = toNumber(cfg.hc_sensor_max_age_min);
		if (mins !== null && mins > 0) {
			return Math.round(mins * 60_000);
		}
		return DEFAULT_SENSOR_MAX_AGE_MS;
	}

	/**
	 * Räumt offene Debounce-Timer und wartende Promises beim Adapter-Shutdown sauber auf.
	 */
	public dispose(): void {
		this.disposed = true;
		this.recalcPending = false;
		if (this.debounceTimer) {
			this.adapter.clearTimeout(this.debounceTimer);
			this.debounceTimer = undefined;
		}
		this.debounceFirstRequestTs = null;
		const debounceResolvers = this.debounceResolvers;
		this.debounceResolvers = [];
		this.debouncePromise = null;
		for (const resolve of debounceResolvers) {
			resolve();
		}
		const followUpResolvers = this.followUpResolvers;
		this.followUpResolvers = [];
		this.followUpPromise = null;
		for (const resolve of followUpResolvers) {
			resolve();
		}
	}

	/**
	 * Initialisiert Datenpunkte und Fremd-State-Abonnements bei aktivierter Option.
	 */
	public async init(): Promise<void> {
		this.disposed = false;
		const cfg = this.adapter.config as Record<string, any>;
		if (cfg.heating_circuits_enabled !== true) {
			return;
		}

		const rawList = Array.isArray(cfg.heating_circuits) ? (cfg.heating_circuits as HeatingCircuitConfig[]) : [];
		const activeList = rawList.filter(
			c => c && c.enabled !== false && typeof c.returnDp === 'string' && c.returnDp.trim() !== '',
		);

		if (activeList.length === 0) {
			this.adapter.log.info('[HeatingCircuits] Enabled, but no active circuits with return sensors configured.');
			return;
		}

		await this.ensureGlobalObjects();

		this.manifolds = [];
		this.manifoldByKey.clear();
		this.circuits = [];
		this.watchedReturnIds.clear();
		this.watchedRoomIds.clear();
		this.watchedManifoldSupplyIds.clear();
		this.watchedManifoldFlowIds.clear();
		this.flowDivisorById.clear();
		this.lastPublishedValues.clear();
		this.liveTotalFlowLpm = null;
		this.liveTotalFlowTs = null;
		this.lastIsHeatingNow = false;
		this.lastStableSnapshotTs = 0;
		this.stableSupplyTemp = null;
		this.stableWpReturnTemp = null;
		this.stableTotalFlowLpm = null;

		const innerDiaMm = Math.max(6, Math.min(32, toNumber(cfg.hc_pipe_inner_diameter_mm) ?? 12));

		// 1. Heizkreisverteiler (EG, OG, ...) initialisieren
		const rawManifolds = Array.isArray(cfg.heating_manifolds)
			? (cfg.heating_manifolds as HeatingManifoldConfig[])
			: [];
		const usedManifoldSlugsLower = new Set<string>();

		for (let i = 0; i < rawManifolds.length; i++) {
			const m = rawManifolds[i];
			if (!m || typeof m.name !== 'string' || m.name.trim() === '') {
				continue;
			}
			const cleanName = m.name.trim();
			const key = normKey(cleanName);
			if (this.manifoldByKey.has(key)) {
				continue;
			}

			const slug = resolveUniqueSlug(m.id, cleanName, 'manifold', i, usedManifoldSlugsLower);
			const normalizedManifoldCfg: HeatingManifoldConfig = {
				id: slug,
				name: cleanName,
				supplyDp: m.supplyDp?.trim() || '',
				offset: toNumber(m.offset) ?? 0,
				flowDp: m.flowDp?.trim() || '',
			};

			const mRuntime: ManifoldRuntime = {
				id: slug,
				key,
				configSignature: buildManifoldConfigSignature(normalizedManifoldCfg),
				cfg: normalizedManifoldCfg,
				rawSupply: null,
				rawSupplyTs: null,
				rawFlow: null,
				rawFlowTs: null,
				stableSupply: null,
				stableSupplyDropVsWp: null,
			};

			await this.ensureManifoldObjects(mRuntime);
			this.manifolds.push(mRuntime);
			this.manifoldByKey.set(key, mRuntime);

			if (mRuntime.cfg.supplyDp) {
				const sList = this.watchedManifoldSupplyIds.get(mRuntime.cfg.supplyDp) || [];
				sList.push(mRuntime);
				this.watchedManifoldSupplyIds.set(mRuntime.cfg.supplyDp, sList);
			}
			if (mRuntime.cfg.flowDp) {
				const fList = this.watchedManifoldFlowIds.get(mRuntime.cfg.flowDp) || [];
				fList.push(mRuntime);
				this.watchedManifoldFlowIds.set(mRuntime.cfg.flowDp, fList);
			}
		}

		// 2. Einzelne Heizkreise initialisieren (garantiert kollisionsfrei gegenüber anderen Kreisen und globalen States)
		const usedSlugsLower = new Set<string>();
		for (let i = 0; i < activeList.length; i++) {
			const c = activeList[i];
			const slug = resolveUniqueSlug(c.id, c.name, 'circuit', i, usedSlugsLower, RESERVED_CIRCUIT_SLUGS_LOWER);

			const rawManifoldName = typeof c.manifold === 'string' ? c.manifold.trim() : '';
			const mKey = normKey(rawManifoldName);
			const matchedManifold = mKey ? this.manifoldByKey.get(mKey) : undefined;

			const normalizedCircuitCfg: HeatingCircuitConfig = {
				...c,
				id: slug,
				manifold: rawManifoldName,
				returnDp: c.returnDp.trim(),
				roomTempDp: c.roomTempDp?.trim() || '',
				offset: toNumber(c.offset) ?? 0,
				lengthM: toNumber(c.lengthM) ?? 0,
				currentFlowLpm: toNumber(c.currentFlowLpm) ?? 0,
				roomTarget: toNumber(c.roomTarget) ?? 0,
			};

			const runtime: CircuitRuntime = {
				id: slug,
				manifoldKey: mKey,
				manifoldName: matchedManifold ? matchedManifold.cfg.name : rawManifoldName,
				configSignature: buildCircuitConfigSignature(normalizedCircuitCfg, matchedManifold, innerDiaMm),
				cfg: normalizedCircuitCfg,
				rawReturn: null,
				rawReturnTs: null,
				rawRoom: null,
				rawRoomTs: null,
				stableReturn: null,
				stableSpread: null,
				stableRoom: null,
			};

			await this.ensureCircuitObjects(runtime);
			this.circuits.push(runtime);

			const rList = this.watchedReturnIds.get(runtime.cfg.returnDp) || [];
			rList.push(runtime);
			this.watchedReturnIds.set(runtime.cfg.returnDp, rList);

			if (runtime.cfg.roomTempDp) {
				const rmList = this.watchedRoomIds.get(runtime.cfg.roomTempDp) || [];
				rmList.push(runtime);
				this.watchedRoomIds.set(runtime.cfg.roomTempDp, rmList);
			}
		}

		// 3. Alle Fremd-States abonnieren, Einheiten für Durchflusssensoren erkennen und Initialwerte laden
		this.totalFlowDp = typeof cfg.hc_total_flow_dp === 'string' ? cfg.hc_total_flow_dp.trim() : '';

		const flowSensorIds = new Set<string>(this.watchedManifoldFlowIds.keys());
		if (this.totalFlowDp) {
			flowSensorIds.add(this.totalFlowDp);
		}

		const allForeignIds = new Set<string>([
			...this.watchedReturnIds.keys(),
			...this.watchedRoomIds.keys(),
			...this.watchedManifoldSupplyIds.keys(),
			...flowSensorIds,
		]);

		for (const foreignId of allForeignIds) {
			try {
				if (flowSensorIds.has(foreignId) && typeof this.adapter.getForeignObjectAsync === 'function') {
					const fObj = await this.adapter.getForeignObjectAsync(foreignId);
					const divisor = resolveFlowDivisor((fObj?.common as Record<string, unknown> | undefined)?.unit);
					this.flowDivisorById.set(foreignId, divisor);
					if (divisor === 60) {
						this.adapter.log.info(
							`[HeatingCircuits] Flow sensor '${foreignId}' reports unit 'l/h'; automatically converting to 'l/min'.`,
						);
					}
				}
				await this.adapter.subscribeForeignStatesAsync(foreignId);
				const st = await this.adapter.getForeignStateAsync(foreignId);
				this.applyForeignValue(foreignId, st);
			} catch (err: unknown) {
				const msg = err instanceof Error ? err.message : String(err);
				this.adapter.log.warn(`[HeatingCircuits] Could not subscribe to ${foreignId}: ${msg}`);
			}
		}

		await this.restorePreviousSnapshots();

		this.adapter.log.info(
			`[HeatingCircuits] Initialized ${this.circuits.length} active heating circuits across ${this.manifolds.length} configured manifolds.`,
		);
		await this.scheduleRecalculate(true);
	}

	/**
	 * Verarbeitet eingehende Änderungen und Löschungen (`state === null`) abonnierter Fremd-States aus onStateChange().
	 * Behält den zuletzt bekannten Heizbetrieb bei und bündelt schnelle Updates zeitlich (300 ms Debounce).
	 *
	 * @param id - Vollständige ioBroker-State-ID
	 * @param state - Neuer State oder null/undefined bei Löschung
	 * @returns true, wenn der State zu einem überwachten Heizkreis-Sensor gehörte
	 */
	public async handleForeignStateChange(id: string, state: ioBroker.State | null | undefined): Promise<boolean> {
		if (this.disposed || this.circuits.length === 0) {
			return false;
		}
		const matched = this.applyForeignValue(id, state);
		if (matched) {
			await this.scheduleRecalculate(false);
		}
		return matched;
	}

	/**
	 * Wird im regulären Poll-Zyklus (updateData) aufgerufen, um WP-Betriebszustand
	 * und Vorlauftemperatur auszuwerten und stabile Heiz-Snapshots einzufrieren.
	 *
	 * @param modeCode - Aktueller Betriebszustand (WP_BZ_akt, 0 = Heizen)
	 * @param vd1Active - Verdichter 1 aktiv (VD1out)
	 * @param supplyTemp - Aktuelle Vorlauftemperatur der WP (°C)
	 * @param wpReturnTemp - Aktuelle Gesamt-Rücklauftemperatur der WP (°C)
	 */
	public async onHeatpumpPoll(
		modeCode: number | null,
		vd1Active: boolean,
		supplyTemp: number | null,
		wpReturnTemp: number | null,
	): Promise<void> {
		if (this.disposed || this.circuits.length === 0) {
			return;
		}

		this.lastSupplyTemp = supplyTemp;
		this.lastWpReturnTemp = wpReturnTemp;

		const isHeatingNow = modeCode === 0 && vd1Active;
		this.lastIsHeatingNow = isHeatingNow;
		const now = Date.now();

		if (isHeatingNow) {
			if (this.heatingStartTs === null) {
				this.heatingStartTs = now;
			}
		} else {
			this.heatingStartTs = null;
			this.isStableHeating = false;
		}

		await this.scheduleRecalculate(true);
	}

	/**
	 * Bündelt Fremd-Sensor-Updates über ein zeitliches Debounce-Fenster (300 ms, max. 1000 ms),
	 * während Poll-Zyklen und Initialisierung sofort flushen und wartende Sensor-Aufrufe mitauflösen.
	 *
	 * @param immediate - Bei true wird ohne Debounce-Wartezeit sofort neu berechnet
	 * @returns Promise, das nach Abschluss der zugehörigen Neuberechnung auflöst
	 */
	private scheduleRecalculate(immediate = false): Promise<void> {
		if (this.disposed) {
			return Promise.resolve();
		}

		if (immediate) {
			if (this.debounceTimer) {
				this.adapter.clearTimeout(this.debounceTimer);
				this.debounceTimer = undefined;
			}
			this.debounceFirstRequestTs = null;
			const pendingResolvers = this.debounceResolvers;
			this.debounceResolvers = [];
			this.debouncePromise = null;

			return this.runSerializedRecalculate().finally(() => {
				for (const resolve of pendingResolvers) {
					resolve();
				}
			});
		}

		if (!this.debouncePromise) {
			this.debouncePromise = new Promise<void>(resolve => {
				this.debounceResolvers.push(resolve);
			});
		}

		const now = Date.now();
		if (this.debounceFirstRequestTs === null) {
			this.debounceFirstRequestTs = now;
		}
		const elapsed = now - this.debounceFirstRequestTs;
		const delayMs = Math.max(0, Math.min(SENSOR_DEBOUNCE_MS, SENSOR_MAX_DEBOUNCE_WAIT_MS - elapsed));

		if (this.debounceTimer) {
			this.adapter.clearTimeout(this.debounceTimer);
			this.debounceTimer = undefined;
		}

		const timerHandle = this.adapter.setTimeout(() => {
			this.debounceTimer = undefined;
			this.debounceFirstRequestTs = null;
			const resolvers = this.debounceResolvers;
			this.debounceResolvers = [];
			this.debouncePromise = null;

			if (this.disposed) {
				for (const resolve of resolvers) {
					resolve();
				}
				return;
			}

			void this.runSerializedRecalculate().finally(() => {
				for (const resolve of resolvers) {
					resolve();
				}
			});
		}, delayMs);

		if (timerHandle) {
			this.debounceTimer = timerHandle;
		} else {
			// Fallback (z. B. während Shutdown, wenn adapter.setTimeout undefined liefert)
			this.debounceFirstRequestTs = null;
			const resolvers = this.debounceResolvers;
			this.debounceResolvers = [];
			this.debouncePromise = null;
			for (const resolve of resolvers) {
				resolve();
			}
			return Promise.resolve();
		}

		return this.debouncePromise;
	}

	/**
	 * Führt `recalculateAndPublish` exklusiv aus und stößt bei Bedarf exakt einen Sammel-Folgelauf an.
	 *
	 * @returns Promise, das nach Abschluss des aktuellen bzw. Sammel-Folgelaufs auflöst
	 */
	private runSerializedRecalculate(): Promise<void> {
		if (this.disposed) {
			return Promise.resolve();
		}

		if (this.isRecalculating) {
			this.recalcPending = true;
			if (!this.followUpPromise) {
				this.followUpPromise = new Promise<void>(resolve => {
					this.followUpResolvers.push(resolve);
				});
			}
			return this.followUpPromise;
		}

		this.isRecalculating = true;
		return (async () => {
			try {
				await this.recalculateAndPublish(this.lastIsHeatingNow);
			} catch (err: unknown) {
				const msg = err instanceof Error ? err.message : String(err);
				this.adapter.log.error(`[HeatingCircuits] Error during recalculation: ${msg}`);
			} finally {
				this.isRecalculating = false;
				if (!this.disposed && this.recalcPending) {
					this.recalcPending = false;
					const resolvers = this.followUpResolvers;
					this.followUpResolvers = [];
					this.followUpPromise = null;
					void this.runSerializedRecalculate().finally(() => {
						for (const resolve of resolvers) {
							resolve();
						}
					});
				} else {
					this.recalcPending = false;
					const resolvers = this.followUpResolvers;
					this.followUpResolvers = [];
					this.followUpPromise = null;
					for (const resolve of resolvers) {
						resolve();
					}
				}
			}
		})();
	}

	/**
	 * Schreibt einen Datenpunkt nur dann in die ioBroker-DB, wenn sich der Wert gegenüber dem letzten Publish geändert hat.
	 *
	 * @param id - Relative State-ID
	 * @param val - Neuer State-Wert (inkl. explizitem null bei ungültigen/gelöschten Livewerten)
	 */
	private async publishStateIfChanged(id: string, val: ioBroker.StateValue): Promise<void> {
		if (this.lastPublishedValues.has(id) && this.lastPublishedValues.get(id) === val) {
			return;
		}

		if (typeof this.adapter.setStateChangedAsync === 'function') {
			await this.adapter.setStateChangedAsync(id, { val, ack: true });
		} else {
			await this.adapter.setState(id, { val, ack: true });
		}
		this.lastPublishedValues.set(id, val);
	}

	/**
	 * Überträgt den Wert eines abonnierten Fremd-States auf die zugehörigen Laufzeit-Objekte.
	 * Prüft Qualitätskennzeichen (`q === 0` oder nicht gesetzt), Messwertalter (`ts`) und Löschungen (`state === null`).
	 *
	 * @param id - Fremde State-ID
	 * @param state - ioBroker-State oder null/undefined bei Löschung
	 * @returns true, wenn mindestens ein Sensor zugeordnet war
	 */
	private applyForeignValue(id: string, state: ioBroker.State | null | undefined): boolean {
		let matched = false;
		const nowMs = Date.now();
		const maxAgeMs = this.getMaxSensorAgeMs();

		let val: number | null = null;
		let ts: number | null = null;

		if (state !== null && state !== undefined) {
			const qualityOk = state.q === undefined || state.q === 0;
			const stateTs = typeof state.ts === 'number' && Number.isFinite(state.ts) && state.ts > 0 ? state.ts : null;
			const isStale = stateTs !== null && nowMs - stateTs > maxAgeMs;

			if (!qualityOk) {
				this.adapter.log.debug(
					`[HeatingCircuits] Ignoring sensor '${id}' due to bad quality flag q=${String(state.q)}.`,
				);
			} else if (isStale) {
				this.adapter.log.debug(
					`[HeatingCircuits] Ignoring stale sensor '${id}' (age ${Math.round((nowMs - stateTs) / 1000)}s > ${Math.round(maxAgeMs / 1000)}s).`,
				);
			} else {
				val = toNumber(state.val);
				ts = val !== null ? (stateTs ?? nowMs) : null;
			}
		}

		const retCircuits = this.watchedReturnIds.get(id);
		if (retCircuits) {
			for (const c of retCircuits) {
				c.rawReturn = val;
				c.rawReturnTs = ts;
			}
			matched = true;
		}

		const roomCircuits = this.watchedRoomIds.get(id);
		if (roomCircuits) {
			for (const c of roomCircuits) {
				c.rawRoom = val;
				c.rawRoomTs = ts;
			}
			matched = true;
		}

		const supManifolds = this.watchedManifoldSupplyIds.get(id);
		if (supManifolds) {
			for (const m of supManifolds) {
				m.rawSupply = val;
				m.rawSupplyTs = ts;
			}
			matched = true;
		}

		const flowDivisor = this.flowDivisorById.get(id) ?? 1;
		const normalizedFlow = val !== null ? roundTo(val / flowDivisor, 2) : null;

		const flowManifolds = this.watchedManifoldFlowIds.get(id);
		if (flowManifolds) {
			for (const m of flowManifolds) {
				m.rawFlow = normalizedFlow;
				m.rawFlowTs = normalizedFlow !== null ? ts : null;
			}
			matched = true;
		}

		if (this.totalFlowDp && id === this.totalFlowDp) {
			this.liveTotalFlowLpm = normalizedFlow;
			this.liveTotalFlowTs = normalizedFlow !== null ? ts : null;
			matched = true;
		}

		return matched;
	}

	/**
	 * Liefert die effektive Live-Vorlauftemperatur für einen Heizkreis (frischer Verteiler-Fühler oder WP-Vorlauf).
	 *
	 * @param c - Laufzeit-Objekt des Heizkreises
	 * @param nowMs - Aktueller Zeitstempel (ms)
	 * @param maxAgeMs - Maximal zulässiges Messwertalter (ms)
	 * @returns Effektive Vorlauftemperatur in °C oder null
	 */
	private getEffectiveSupplyForCircuit(c: CircuitRuntime, nowMs: number, maxAgeMs: number): number | null {
		if (c.manifoldKey) {
			const m = this.manifoldByKey.get(c.manifoldKey);
			if (m) {
				const freshSupply = getFreshValue(m.rawSupply, m.rawSupplyTs, nowMs, maxAgeMs);
				if (freshSupply !== null) {
					return roundTo(freshSupply + (m.cfg.offset ?? 0), 2);
				}
			}
		}
		return this.lastSupplyTemp;
	}

	/**
	 * Berechnet alle Hydraulik-, Durchlaufzeit- und Thermik-Kennzahlen getrennt für Live und Snapshot,
	 * setzt ungültige/gelöschte Live-States ausdrücklich auf null und behält stabile Snapshots unberührt.
	 *
	 * @param isHeatingNow - Gibt an, ob gerade aktiver Heizbetrieb mit Verdichter läuft
	 */
	private async recalculateAndPublish(isHeatingNow: boolean): Promise<void> {
		const cfg = this.adapter.config as Record<string, any>;
		const baseStabilizeMin = Math.max(1, toNumber(cfg.hc_stabilize_minutes) ?? 15);
		const targetSpread = toNumber(cfg.hc_target_spread) ?? 5.0;
		const innerDiaMm = Math.max(6, Math.min(32, toNumber(cfg.hc_pipe_inner_diameter_mm) ?? 12));
		const literPerMeter = (Math.PI * innerDiaMm * innerDiaMm) / 4000;
		const now = Date.now();
		const maxAgeMs = this.getMaxSensorAgeMs();

		const totalLength = this.circuits.reduce((sum, c) => sum + Math.max(0, c.cfg.lengthM ?? 0), 0);
		const calculatedTotalFlowLpm = roundTo(
			this.circuits.reduce((sum, c) => sum + Math.max(0, c.cfg.currentFlowLpm ?? 0), 0),
			2,
		);
		const calculatedTotalFlowLph = Math.round(calculatedTotalFlowLpm * 60);

		let manifoldLiveFlowSum = 0;
		for (const m of this.manifolds) {
			const freshFlow = getFreshValue(m.rawFlow, m.rawFlowTs, now, maxAgeMs);
			if (freshFlow !== null && freshFlow > 0) {
				manifoldLiveFlowSum += freshFlow;
			}
		}
		manifoldLiveFlowSum = roundTo(manifoldLiveFlowSum, 2);

		const freshTotalFlowLpm = getFreshValue(this.liveTotalFlowLpm, this.liveTotalFlowTs, now, maxAgeMs);
		const configuredFlow = toNumber(cfg.hc_total_flow_lpm) ?? 0;
		const effectiveTotalFlow =
			freshTotalFlowLpm !== null && freshTotalFlowLpm > 0
				? freshTotalFlowLpm
				: manifoldLiveFlowSum > 0
					? manifoldLiveFlowSum
					: configuredFlow > 0
						? configuredFlow
						: calculatedTotalFlowLpm > 0
							? calculatedTotalFlowLpm
							: null;

		const totalFlowSource: 'sensor' | 'manifolds' | 'manual' | 'calculated' | 'none' =
			freshTotalFlowLpm !== null && freshTotalFlowLpm > 0
				? 'sensor'
				: manifoldLiveFlowSum > 0
					? 'manifolds'
					: configuredFlow > 0
						? 'manual'
						: calculatedTotalFlowLpm > 0
							? 'calculated'
							: 'none';

		let maxTransitMin = 0;
		for (const c of this.circuits) {
			const lengthM = Math.max(0, c.cfg.lengthM ?? 0);
			if (lengthM <= 0) {
				continue;
			}
			const sharePct = totalLength > 0 ? (lengthM / totalLength) * 100 : 0;
			const recFlow = effectiveTotalFlow !== null && sharePct > 0 ? (effectiveTotalFlow * sharePct) / 100 : null;
			const curFlow = c.cfg.currentFlowLpm && c.cfg.currentFlowLpm > 0 ? c.cfg.currentFlowLpm : null;
			const flowForTransit = curFlow ?? recFlow;
			if (flowForTransit && flowForTransit > 0) {
				const volL = lengthM * literPerMeter;
				const tMin = volL / flowForTransit;
				if (tMin > maxTransitMin) {
					maxTransitMin = tMin;
				}
			}
		}

		const maxTransitRounded = maxTransitMin > 0 ? roundTo(maxTransitMin, 1) : 0;
		this.effectiveStabilizeMin =
			maxTransitMin > 0
				? Math.min(60, Math.max(baseStabilizeMin, Math.ceil(maxTransitMin) + 2))
				: baseStabilizeMin;

		if (isHeatingNow && this.heatingStartTs !== null) {
			this.isStableHeating = now - this.heatingStartTs >= this.effectiveStabilizeMin * 60_000;
		} else {
			this.isStableHeating = false;
		}
		const captureSnapshot = this.isStableHeating;

		if (captureSnapshot) {
			this.lastStableSnapshotTs = now;
			if (this.lastSupplyTemp !== null) {
				this.stableSupplyTemp = this.lastSupplyTemp;
			}
			if (this.lastWpReturnTemp !== null) {
				this.stableWpReturnTemp = this.lastWpReturnTemp;
			}
			if (effectiveTotalFlow !== null) {
				this.stableTotalFlowLpm = effectiveTotalFlow;
			}
			for (const m of this.manifolds) {
				const freshManifoldSupply = getFreshValue(m.rawSupply, m.rawSupplyTs, now, maxAgeMs);
				if (freshManifoldSupply !== null) {
					const mSup = roundTo(freshManifoldSupply + (m.cfg.offset ?? 0), 2);
					m.stableSupply = mSup;
					m.stableSupplyDropVsWp =
						this.lastSupplyTemp !== null ? roundTo(mSup - this.lastSupplyTemp, 2) : null;
				} else if (!m.cfg.supplyDp && this.lastSupplyTemp !== null) {
					m.stableSupply = this.lastSupplyTemp;
					m.stableSupplyDropVsWp = null;
				}
			}
		}

		for (const c of this.circuits) {
			const effSupply = this.getEffectiveSupplyForCircuit(c, now, maxAgeMs);
			const freshReturn = getFreshValue(c.rawReturn, c.rawReturnTs, now, maxAgeMs);
			const freshRoom = getFreshValue(c.rawRoom, c.rawRoomTs, now, maxAgeMs);
			const corrRet = freshReturn !== null ? roundTo(freshReturn + (c.cfg.offset ?? 0), 2) : null;
			const liveSpread = effSupply !== null && corrRet !== null ? roundTo(effSupply - corrRet, 2) : null;

			if (captureSnapshot && corrRet !== null) {
				c.stableReturn = corrRet;
				c.stableSpread = liveSpread;
				c.stableRoom = freshRoom !== null ? roundTo(freshRoom, 2) : null;
			}
		}

		// Getrennte Durchschnitte für Snapshot (Abgleich) und Live berechnen
		const refReturns: number[] = [];
		const stableReturnsOnly: number[] = [];
		const liveReturnsOnly: number[] = [];
		for (const c of this.circuits) {
			const freshReturn = getFreshValue(c.rawReturn, c.rawReturnTs, now, maxAgeMs);
			const liveCorr = freshReturn !== null ? roundTo(freshReturn + (c.cfg.offset ?? 0), 2) : null;
			if (liveCorr !== null) {
				liveReturnsOnly.push(liveCorr);
			}
			if (c.stableReturn !== null) {
				stableReturnsOnly.push(c.stableReturn);
			}
			const refVal = c.stableReturn !== null ? c.stableReturn : liveCorr;
			if (refVal !== null) {
				refReturns.push(refVal);
			}
		}

		const avgReturn =
			refReturns.length > 0 ? roundTo(refReturns.reduce((a, b) => a + b, 0) / refReturns.length, 2) : null;
		const maxReturnSpread =
			refReturns.length >= 2 ? roundTo(Math.max(...refReturns) - Math.min(...refReturns), 2) : 0;

		const stableAvgReturn =
			stableReturnsOnly.length > 0
				? roundTo(stableReturnsOnly.reduce((a, b) => a + b, 0) / stableReturnsOnly.length, 2)
				: null;
		const stableMaxReturnSpread =
			stableReturnsOnly.length >= 2
				? roundTo(Math.max(...stableReturnsOnly) - Math.min(...stableReturnsOnly), 2)
				: null;

		const liveAvgReturn =
			liveReturnsOnly.length > 0
				? roundTo(liveReturnsOnly.reduce((a, b) => a + b, 0) / liveReturnsOnly.length, 2)
				: null;
		const liveMaxReturnSpread =
			liveReturnsOnly.length >= 2 ? roundTo(Math.max(...liveReturnsOnly) - Math.min(...liveReturnsOnly), 2) : 0;

		const summary: CircuitSnapshotEntry[] = [];
		const writes: Promise<unknown>[] = [];

		for (const c of this.circuits) {
			const effSupply = this.getEffectiveSupplyForCircuit(c, now, maxAgeMs);
			const freshReturn = getFreshValue(c.rawReturn, c.rawReturnTs, now, maxAgeMs);
			const freshRoom = getFreshValue(c.rawRoom, c.rawRoomTs, now, maxAgeMs);
			const liveReturn = freshReturn !== null ? roundTo(freshReturn + (c.cfg.offset ?? 0), 2) : null;
			const liveSpread = effSupply !== null && liveReturn !== null ? roundTo(effSupply - liveReturn, 2) : null;
			const liveRoom = freshRoom !== null ? roundTo(freshRoom, 2) : null;
			const roomTarget = c.cfg.roomTarget && c.cfg.roomTarget > 0 ? c.cfg.roomTarget : null;

			const evalReturn = c.stableReturn !== null ? c.stableReturn : liveReturn;
			const evalSpread = c.stableSpread !== null ? c.stableSpread : liveSpread;
			const evalRoom = c.stableRoom !== null ? c.stableRoom : liveRoom;

			const devToAvg = evalReturn !== null && avgReturn !== null ? roundTo(evalReturn - avgReturn, 2) : null;
			const roomDev = evalRoom !== null && roomTarget !== null ? roundTo(evalRoom - roomTarget, 2) : null;

			const liveDevToAvg =
				liveReturn !== null && liveAvgReturn !== null ? roundTo(liveReturn - liveAvgReturn, 2) : null;
			const liveRoomDev = liveRoom !== null && roomTarget !== null ? roundTo(liveRoom - roomTarget, 2) : null;

			const lengthM = Math.max(0, c.cfg.lengthM ?? 0);
			const sharePct = totalLength > 0 && lengthM > 0 ? roundTo((lengthM / totalLength) * 100, 1) : null;
			const recFlow =
				effectiveTotalFlow !== null && sharePct !== null
					? roundTo((effectiveTotalFlow * sharePct) / 100, 2)
					: null;
			const curFlow = c.cfg.currentFlowLpm && c.cfg.currentFlowLpm > 0 ? c.cfg.currentFlowLpm : null;

			const waterVolumeL = lengthM > 0 ? roundTo(lengthM * literPerMeter, 2) : null;
			const flowForTransit = curFlow ?? recFlow;
			const transitTimeMin =
				waterVolumeL !== null && flowForTransit !== null && flowForTransit > 0
					? roundTo(waterVolumeL / flowForTransit, 1)
					: null;
			const flowVelocityMs =
				flowForTransit !== null && flowForTransit > 0 ? roundTo(flowForTransit / 60 / literPerMeter, 2) : null;
			const expectedArrivalTs =
				this.heatingStartTs !== null && transitTimeMin !== null
					? Math.round(this.heatingStartTs + transitTimeMin * 60_000)
					: null;
			const frontArrived = expectedArrivalTs !== null && now >= expectedArrivalTs;

			const hasValidHydraulicBasis = c.stableReturn !== null || this.isStableHeating;
			const { status, recommendation } = this.evaluateCircuit(
				devToAvg,
				evalSpread,
				roomDev,
				targetSpread,
				hasValidHydraulicBasis,
			);
			const { status: liveStatus, recommendation: liveRecommendation } = this.evaluateCircuit(
				liveDevToAvg,
				liveSpread,
				liveRoomDev,
				targetSpread,
				this.isStableHeating,
			);

			const entry: CircuitSnapshotEntry = {
				id: c.id,
				name: c.cfg.name || c.id,
				configSignature: c.configSignature,
				manifold: c.manifoldName,
				lengthM,
				waterVolumeL,
				transitTimeMin,
				expectedArrivalTs,
				frontArrived,
				flowVelocityMs,
				effectiveSupplyTemp: effSupply,
				hydraulicSharePct: sharePct,
				currentFlowLpm: curFlow,
				recommendedFlowLpm: recFlow,
				liveReturnTemp: liveReturn,
				liveSpread,
				liveRoomTemp: liveRoom,
				liveDeviationToAvg: liveDevToAvg,
				liveRoomDeviation: liveRoomDev,
				liveStatus,
				liveRecommendation,
				roomTarget,
				stableReturnTemp: c.stableReturn,
				stableSpread: c.stableSpread,
				stableRoomTemp: c.stableRoom,
				deviationToAvg: devToAvg,
				roomDeviation: roomDev,
				status,
				recommendation,
			};
			summary.push(entry);

			const base = `${BASE_FOLDER}.${c.id}`;
			// Live-States bei ungültigen/gelöschten Sensoren ausdrücklich auf null zurücksetzen
			writes.push(this.publishStateIfChanged(`${base}.return_temp`, liveReturn));
			writes.push(this.publishStateIfChanged(`${base}.spread`, liveSpread));
			writes.push(this.publishStateIfChanged(`${base}.room_temp`, liveRoom));
			writes.push(this.publishStateIfChanged(`${base}.room_deviation`, roomDev));
			writes.push(this.publishStateIfChanged(`${base}.deviation_to_avg`, devToAvg));

			// Letzte stabile Snapshots getrennt von Live-Ausfällen behalten
			if (c.stableReturn !== null) {
				writes.push(this.publishStateIfChanged(`${base}.stable_return_temp`, c.stableReturn));
			}
			if (c.stableSpread !== null) {
				writes.push(this.publishStateIfChanged(`${base}.stable_spread`, c.stableSpread));
			}
			if (sharePct !== null) {
				writes.push(this.publishStateIfChanged(`${base}.hydraulic_share_pct`, sharePct));
			}
			if (recFlow !== null) {
				writes.push(this.publishStateIfChanged(`${base}.recommended_flow_lpm`, recFlow));
			}
			if (waterVolumeL !== null) {
				writes.push(this.publishStateIfChanged(`${base}.water_volume_l`, waterVolumeL));
			}
			if (transitTimeMin !== null) {
				writes.push(this.publishStateIfChanged(`${base}.transit_time_min`, transitTimeMin));
			}
			if (flowVelocityMs !== null) {
				writes.push(this.publishStateIfChanged(`${base}.flow_velocity_ms`, flowVelocityMs));
			}
			writes.push(this.publishStateIfChanged(`${base}.expected_arrival_ts`, expectedArrivalTs ?? 0));
			writes.push(this.publishStateIfChanged(`${base}.status`, status));
			writes.push(this.publishStateIfChanged(`${base}.recommendation`, recommendation));
		}

		const manifoldSummaries: ManifoldSnapshotEntry[] = [];
		const seenManifoldKeys = new Set<string>();
		const usedSummaryManifoldIdsLower = new Set<string>(this.manifolds.map(m => m.id.toLowerCase()));

		const buildManifoldEntry = (
			id: string,
			key: string,
			name: string,
			mRuntime?: ManifoldRuntime,
		): ManifoldSnapshotEntry => {
			const groupCircuits = summary.filter(e => normKey(e.manifold) === key);
			const calcFlow = roundTo(
				groupCircuits.reduce((s, e) => s + (e.currentFlowLpm ?? 0), 0),
				2,
			);
			const retVals = groupCircuits
				.map(e => (e.stableReturnTemp !== null ? e.stableReturnTemp : e.liveReturnTemp))
				.filter((v): v is number => v !== null);
			const mAvgRet = retVals.length > 0 ? roundTo(retVals.reduce((a, b) => a + b, 0) / retVals.length, 2) : null;

			const stableRetVals = groupCircuits.map(e => e.stableReturnTemp).filter((v): v is number => v !== null);
			const mStableAvgRet =
				stableRetVals.length > 0
					? roundTo(stableRetVals.reduce((a, b) => a + b, 0) / stableRetVals.length, 2)
					: null;

			const liveRetVals = groupCircuits.map(e => e.liveReturnTemp).filter((v): v is number => v !== null);
			const mLiveAvgRet =
				liveRetVals.length > 0 ? roundTo(liveRetVals.reduce((a, b) => a + b, 0) / liveRetVals.length, 2) : null;

			const freshManifoldSupply = mRuntime
				? getFreshValue(mRuntime.rawSupply, mRuntime.rawSupplyTs, now, maxAgeMs)
				: null;
			const hasDedicated = freshManifoldSupply !== null;
			const mSupply =
				mRuntime && freshManifoldSupply !== null
					? roundTo(freshManifoldSupply + (mRuntime.cfg.offset ?? 0), 2)
					: this.lastSupplyTemp;
			const supplyDrop =
				hasDedicated && mSupply !== null && this.lastSupplyTemp !== null
					? roundTo(mSupply - this.lastSupplyTemp, 2)
					: null;

			// Falls noch kein expliziter Verteiler-Snapshot gespeichert ist (z. B. Upgrade aus Altversion),
			// lässt sich der Snapshot-Vorlauf exakt aus stableReturnTemp + stableSpread rekonstruieren.
			const inferredStableSupply = (() => {
				const pairs = groupCircuits
					.filter(e => e.stableReturnTemp !== null && e.stableSpread !== null)
					.map(e => (e.stableReturnTemp as number) + (e.stableSpread as number));
				return pairs.length > 0 ? roundTo(pairs.reduce((a, b) => a + b, 0) / pairs.length, 2) : null;
			})();
			const mStableSupply = mRuntime?.stableSupply ?? this.stableSupplyTemp ?? inferredStableSupply;
			const mStableDrop =
				mRuntime?.stableSupplyDropVsWp ??
				(hasDedicated && mStableSupply !== null && this.stableSupplyTemp !== null
					? roundTo(mStableSupply - this.stableSupplyTemp, 2)
					: null);

			const freshManifoldFlow = mRuntime
				? getFreshValue(mRuntime.rawFlow, mRuntime.rawFlowTs, now, maxAgeMs)
				: null;
			const mLiveFlow =
				freshManifoldFlow !== null && freshManifoldFlow > 0 ? roundTo(freshManifoldFlow, 2) : null;
			const mEffFlow = mLiveFlow ?? (calcFlow > 0 ? calcFlow : null);

			return {
				id,
				name,
				configSignature: mRuntime?.configSignature,
				supplyTemp: mSupply,
				stableSupplyTemp: mStableSupply,
				hasDedicatedSupplySensor: hasDedicated,
				supplyDropVsWp: supplyDrop,
				stableSupplyDropVsWp: mStableDrop,
				calculatedFlowLpm: calcFlow,
				liveFlowLpm: mLiveFlow,
				effectiveFlowLpm: mEffFlow,
				avgReturnTemp: mAvgRet,
				stableAvgReturnTemp: mStableAvgRet,
				liveAvgReturnTemp: mLiveAvgRet,
				circuitCount: groupCircuits.length,
			};
		};

		for (const m of this.manifolds) {
			seenManifoldKeys.add(m.key);
			const mEntry = buildManifoldEntry(m.id, m.key, m.cfg.name, m);
			manifoldSummaries.push(mEntry);

			const mBase = `${BASE_FOLDER}.Manifolds.${m.id}`;
			writes.push(this.publishStateIfChanged(`${mBase}.supply_temp`, mEntry.supplyTemp));
			writes.push(this.publishStateIfChanged(`${mBase}.supply_drop_vs_wp`, mEntry.supplyDropVsWp));
			writes.push(this.publishStateIfChanged(`${mBase}.calculated_flow_lpm`, mEntry.calculatedFlowLpm));
			writes.push(this.publishStateIfChanged(`${mBase}.avg_return_temp`, mEntry.avgReturnTemp));
		}

		for (let i = 0; i < this.circuits.length; i++) {
			const c = this.circuits[i];
			if (c.manifoldKey && !seenManifoldKeys.has(c.manifoldKey)) {
				seenManifoldKeys.add(c.manifoldKey);
				const groupId = resolveUniqueSlug(undefined, c.manifoldName, 'group', i, usedSummaryManifoldIdsLower);
				manifoldSummaries.push(buildManifoldEntry(groupId, c.manifoldKey, c.manifoldName));
			}
		}

		const elapsedMin =
			this.heatingStartTs !== null ? roundTo(Math.max(0, (now - this.heatingStartTs) / 60_000), 1) : 0;

		writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.is_stable_heating`, this.isStableHeating));
		writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.calculated_total_flow_lpm`, calculatedTotalFlowLpm));
		writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.calculated_total_flow_lph`, calculatedTotalFlowLph));
		writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.max_transit_time_min`, maxTransitRounded));
		writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.effective_stabilize_min`, this.effectiveStabilizeMin));
		if (this.lastStableSnapshotTs > 0) {
			writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.last_stable_snapshot`, this.lastStableSnapshotTs));
		}
		writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.avg_circuit_return`, avgReturn));
		writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.max_return_spread`, maxReturnSpread));

		const hasSnapshot = stableReturnsOnly.length > 0;
		const effectiveStableSupply =
			this.stableSupplyTemp ??
			(() => {
				const pairs = summary
					.filter(e => e.stableReturnTemp !== null && e.stableSpread !== null)
					.map(e => (e.stableReturnTemp as number) + (e.stableSpread as number));
				return pairs.length > 0 ? roundTo(pairs.reduce((a, b) => a + b, 0) / pairs.length, 2) : null;
			})();

		const effectiveStableTotalFlow = this.stableTotalFlowLpm ?? effectiveTotalFlow;

		const payload = {
			hasSnapshot,
			isStableHeating: this.isStableHeating,
			heatingStartTs: this.heatingStartTs,
			heatingElapsedMin: elapsedMin,
			effectiveStabilizeMin: this.effectiveStabilizeMin,
			maxTransitTimeMin: maxTransitRounded,
			lastStableSnapshotTs: this.lastStableSnapshotTs,
			supplyTemp: this.lastSupplyTemp,
			wpReturnTemp: this.lastWpReturnTemp,
			stableSupplyTemp: effectiveStableSupply,
			stableWpReturnTemp: this.stableWpReturnTemp,
			avgCircuitReturn: avgReturn,
			maxReturnSpread,
			stableAvgCircuitReturn: stableAvgReturn,
			stableMaxReturnSpread,
			liveAvgCircuitReturn: liveAvgReturn,
			liveMaxReturnSpread,
			targetSpread,
			pipeInnerDiameterMm: innerDiaMm,
			totalFlowLpm: effectiveTotalFlow,
			totalFlowLph: effectiveTotalFlow !== null ? Math.round(effectiveTotalFlow * 60) : null,
			stableTotalFlowLpm: effectiveStableTotalFlow,
			stableTotalFlowLph: effectiveStableTotalFlow !== null ? Math.round(effectiveStableTotalFlow * 60) : null,
			totalFlowSource,
			calculatedTotalFlowLpm,
			calculatedTotalFlowLph,
			manifolds: manifoldSummaries,
			circuits: summary,
		};
		writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.circuits_summary_json`, JSON.stringify(payload)));

		await Promise.all(writes);
	}

	/**
	 * Bewertet einen einzelnen Heizkreis (Thermik vor Hydraulik).
	 *
	 * @param devToAvg - Abweichung der Rücklauftemperatur zum Mittelwert (K)
	 * @param spread - Spreizung ΔT des Kreises (K)
	 * @param roomDev - Abweichung der Raumtemperatur zur Zieltemperatur (K)
	 * @param targetSpread - Konfigurierte Ziel-Spreizung (K)
	 * @param hasValidHydraulicBasis - True, wenn ein stabiler Snapshot oder aktiver stabiler Heiztakt vorliegt
	 * @returns Statuscode und Klartext-Empfehlung
	 */
	private evaluateCircuit(
		devToAvg: number | null,
		spread: number | null,
		roomDev: number | null,
		targetSpread: number,
		hasValidHydraulicBasis: boolean,
	): { status: CircuitStatusCode; recommendation: string } {
		if (devToAvg === null && roomDev === null) {
			return { status: 'no_data', recommendation: 'Warte auf Messwerte' };
		}

		if (!hasValidHydraulicBasis) {
			if (roomDev !== null) {
				if (roomDev >= 0.5) {
					return {
						status: 'throttle_room_warm',
						recommendation: 'Raum zu warm (Hydraulik wartet auf Heiztakt)',
					};
				}
				if (roomDev <= -0.5) {
					return { status: 'open_room_cold', recommendation: 'Raum zu kalt (Hydraulik wartet auf Heiztakt)' };
				}
				return { status: 'waiting_cycle', recommendation: 'Raum im Ziel – Hydraulik wartet auf Heiztakt' };
			}
			return { status: 'waiting_cycle', recommendation: 'Warte auf stabilen Heiztakt für Hydraulik-Abgleich' };
		}

		if (roomDev !== null) {
			if (roomDev >= 0.5) {
				if (devToAvg !== null && devToAvg >= 0.5) {
					return { status: 'throttle_room_warm', recommendation: 'Raum zu warm & RL hoch → drosseln' };
				}
				return { status: 'throttle_room_warm', recommendation: 'Raum zu warm → leicht drosseln' };
			}
			if (roomDev <= -0.5) {
				if (devToAvg !== null && devToAvg <= -0.5) {
					return { status: 'open_room_cold', recommendation: 'Raum zu kalt & RL tief → öffnen' };
				}
				return {
					status: 'check_curve_cold',
					recommendation: 'Raum zu kalt trotz gutem RL → Heizkurve prüfen',
				};
			}
			if (devToAvg !== null && (devToAvg >= 1.5 || (devToAvg >= 0.8 && spread !== null && spread <= 2.0))) {
				return {
					status: 'warn_shortcircuit',
					recommendation: 'Raum OK, aber Kurzschluss-Verdacht → leicht drosseln',
				};
			}
			return { status: 'ok', recommendation: 'Thermisch im Ziel' };
		}

		const lowSpreadLimit = Math.max(0.5, Math.min(2.0, targetSpread - 2.0));
		if (
			devToAvg !== null &&
			(devToAvg >= 1.0 || (devToAvg >= 0.5 && spread !== null && spread <= lowSpreadLimit))
		) {
			return { status: 'throttle_shortcircuit', recommendation: 'Kurzschluss / RL zu warm → drosseln' };
		}
		if (
			devToAvg !== null &&
			(devToAvg <= -1.0 || (devToAvg <= -0.5 && spread !== null && spread >= targetSpread + 2.0))
		) {
			return { status: 'open_undersupplied', recommendation: 'Unterversorgt / RL zu kalt → öffnen' };
		}
		return { status: 'ok', recommendation: 'Hydraulisch ausgeglichen' };
	}

	/**
	 * Stellt den zuletzt gespeicherten stabilen Snapshot inkl. Kopf- und Verteilerdaten nach einem Neustart
	 * wieder her, sofern Alter und Konfigurations-Signatur (Sensoren, Offsets, Kreislängen) noch passen.
	 */
	private async restorePreviousSnapshots(): Promise<void> {
		try {
			const cfg = this.adapter.config as Record<string, any>;
			const maxAgeDays = Math.max(1, toNumber(cfg.hc_snapshot_max_age_days) ?? DEFAULT_SNAPSHOT_MAX_AGE_DAYS);
			const maxAgeMs = maxAgeDays * 86_400_000;

			const [tsState, summaryState] = await Promise.all([
				this.adapter.getStateAsync(`${BASE_FOLDER}.last_stable_snapshot`),
				this.adapter.getStateAsync(`${BASE_FOLDER}.circuits_summary_json`),
			]);

			const ts = toNumber(tsState?.val);
			if (ts && ts > 0) {
				this.lastStableSnapshotTs = ts;
			}

			let parsedSummary: Record<string, any> | null = null;
			if (typeof summaryState?.val === 'string' && summaryState.val.trim() !== '') {
				try {
					const parsed = JSON.parse(summaryState.val) as Record<string, any>;
					if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
						parsedSummary = parsed;
						const prevTs = toNumber(parsed.lastStableSnapshotTs);
						if (prevTs && prevTs > 0 && this.lastStableSnapshotTs <= 0) {
							this.lastStableSnapshotTs = prevTs;
						}
					}
				} catch {
					// Ungültiges Alt-JSON ignorieren, Fallback über Einzelstates unten
				}
			}

			// Altersprüfung: zu alte Snapshots nach langer Sommer-/Stillstandspause verwerfen
			if (this.lastStableSnapshotTs > 0 && Date.now() - this.lastStableSnapshotTs > maxAgeMs) {
				this.adapter.log.info(
					`[HeatingCircuits] Discarding stale snapshot older than ${maxAgeDays} day(s); waiting for next stable heating cycle.`,
				);
				this.lastStableSnapshotTs = 0;
				return;
			}

			const invalidatedCircuitIds = new Set<string>();

			if (parsedSummary) {
				this.stableSupplyTemp = toNumber(parsedSummary.stableSupplyTemp);
				this.stableWpReturnTemp = toNumber(parsedSummary.stableWpReturnTemp);
				this.stableTotalFlowLpm = toNumber(parsedSummary.stableTotalFlowLpm);

				if (Array.isArray(parsedSummary.manifolds)) {
					for (const pm of parsedSummary.manifolds) {
						const mKey = normKey(pm?.name);
						const mRuntime = mKey ? this.manifoldByKey.get(mKey) : undefined;
						if (!mRuntime) {
							continue;
						}
						if (
							typeof pm.configSignature === 'string' &&
							pm.configSignature !== '' &&
							pm.configSignature !== mRuntime.configSignature
						) {
							this.adapter.log.info(
								`[HeatingCircuits] Manifold '${mRuntime.cfg.name}' configuration changed; invalidating previous manifold snapshot.`,
							);
							continue;
						}
						mRuntime.stableSupply = toNumber(pm.stableSupplyTemp);
						mRuntime.stableSupplyDropVsWp = toNumber(pm.stableSupplyDropVsWp);
					}
				}

				if (Array.isArray(parsedSummary.circuits)) {
					const byId = new Map<string, Record<string, any>>();
					for (const pc of parsedSummary.circuits) {
						if (pc && typeof pc.id === 'string') {
							byId.set(pc.id, pc);
						}
					}
					for (const c of this.circuits) {
						const pc = byId.get(c.id);
						if (!pc) {
							continue;
						}
						if (
							typeof pc.configSignature === 'string' &&
							pc.configSignature !== '' &&
							pc.configSignature !== c.configSignature
						) {
							invalidatedCircuitIds.add(c.id);
							this.adapter.log.info(
								`[HeatingCircuits] Circuit '${c.cfg.name || c.id}' configuration changed (sensor/offset/length); invalidating previous snapshot.`,
							);
							continue;
						}
						c.stableReturn = toNumber(pc.stableReturnTemp);
						c.stableSpread = toNumber(pc.stableSpread);
						c.stableRoom = toNumber(pc.stableRoomTemp);
					}
				}
			}

			await Promise.all(
				this.circuits.map(async c => {
					if (invalidatedCircuitIds.has(c.id) || (c.stableReturn !== null && c.stableSpread !== null)) {
						return;
					}
					const base = `${BASE_FOLDER}.${c.id}`;
					const [sr, ss] = await Promise.all([
						this.adapter.getStateAsync(`${base}.stable_return_temp`),
						this.adapter.getStateAsync(`${base}.stable_spread`),
					]);
					if (c.stableReturn === null) {
						c.stableReturn = toNumber(sr?.val);
					}
					if (c.stableSpread === null) {
						c.stableSpread = toNumber(ss?.val);
					}
				}),
			);
		} catch {
			// Ignorieren beim allerersten Start
		}
	}

	/**
	 * Legt die globalen Datenpunkte unter Information.18_HeatingCircuits an.
	 */
	private async ensureGlobalObjects(): Promise<void> {
		await this.adapter.setObjectNotExistsAsync(BASE_FOLDER, {
			type: 'channel',
			common: { name: { en: 'Heating Circuits', de: 'Heizkreisläufe' } },
			native: {},
		});

		await Promise.all(
			GLOBAL_STATE_DEFS.map(d =>
				this.adapter.setObjectNotExistsAsync(`${BASE_FOLDER}.${d.id}`, {
					type: 'state',
					common: { name: d.name, type: d.type, role: d.role, unit: d.unit, read: true, write: false },
					native: {},
				}),
			),
		);
	}

	/**
	 * Legt die Datenpunkte für einen konfigurierten Heizkreisverteiler an.
	 *
	 * @param m - Laufzeit-Objekt des Verteilers
	 */
	private async ensureManifoldObjects(m: ManifoldRuntime): Promise<void> {
		const root = `${BASE_FOLDER}.Manifolds`;
		await this.adapter.setObjectNotExistsAsync(root, {
			type: 'channel',
			common: { name: { en: 'Manifolds', de: 'Heizkreisverteiler' } },
			native: {},
		});

		const base = `${root}.${m.id}`;
		await this.adapter.setObjectNotExistsAsync(base, {
			type: 'channel',
			common: { name: m.cfg.name },
			native: {},
		});

		const defs: Array<{ id: string; name: string; type: ioBroker.CommonType; role: string; unit?: string }> = [
			{
				id: 'supply_temp',
				name: 'Manifold supply temperature',
				type: 'number',
				role: 'value.temperature',
				unit: '°C',
			},
			{
				id: 'supply_drop_vs_wp',
				name: 'Supply drop vs heat pump',
				type: 'number',
				role: 'value.temperature',
				unit: 'K',
			},
			{
				id: 'calculated_flow_lpm',
				name: 'Sum of circuit flow rates',
				type: 'number',
				role: 'value',
				unit: 'l/min',
			},
			{
				id: 'avg_return_temp',
				name: 'Average return temperature',
				type: 'number',
				role: 'value.temperature',
				unit: '°C',
			},
		];

		await Promise.all(
			defs.map(d =>
				this.adapter.setObjectNotExistsAsync(`${base}.${d.id}`, {
					type: 'state',
					common: { name: d.name, type: d.type, role: d.role, unit: d.unit, read: true, write: false },
					native: {},
				}),
			),
		);
	}

	/**
	 * Legt alle Datenpunkte für einen einzelnen Heizkreis an.
	 *
	 * @param c - Laufzeit-Objekt des Heizkreises
	 */
	private async ensureCircuitObjects(c: CircuitRuntime): Promise<void> {
		const base = `${BASE_FOLDER}.${c.id}`;
		await this.adapter.setObjectNotExistsAsync(base, {
			type: 'channel',
			common: { name: c.cfg.name || c.id },
			native: {},
		});

		const defs: Array<{ id: string; name: string; type: ioBroker.CommonType; role: string; unit?: string }> = [
			{
				id: 'return_temp',
				name: 'Live return temperature',
				type: 'number',
				role: 'value.temperature',
				unit: '°C',
			},
			{ id: 'spread', name: 'Live spread ΔT', type: 'number', role: 'value.temperature', unit: 'K' },
			{
				id: 'stable_return_temp',
				name: 'Stable snapshot return temperature',
				type: 'number',
				role: 'value.temperature',
				unit: '°C',
			},
			{
				id: 'stable_spread',
				name: 'Stable snapshot spread ΔT',
				type: 'number',
				role: 'value.temperature',
				unit: 'K',
			},
			{ id: 'room_temp', name: 'Room actual temperature', type: 'number', role: 'value.temperature', unit: '°C' },
			{
				id: 'room_deviation',
				name: 'Room deviation to target',
				type: 'number',
				role: 'value.temperature',
				unit: 'K',
			},
			{
				id: 'deviation_to_avg',
				name: 'Return deviation to circuit average',
				type: 'number',
				role: 'value.temperature',
				unit: 'K',
			},
			{ id: 'hydraulic_share_pct', name: 'Hydraulic length share', type: 'number', role: 'value', unit: '%' },
			{ id: 'recommended_flow_lpm', name: 'Recommended flow rate', type: 'number', role: 'value', unit: 'l/min' },
			{ id: 'water_volume_l', name: 'Circuit water volume', type: 'number', role: 'value', unit: 'l' },
			{ id: 'transit_time_min', name: 'Estimated loop transit time', type: 'number', role: 'value', unit: 'min' },
			{ id: 'flow_velocity_ms', name: 'Estimated flow velocity', type: 'number', role: 'value', unit: 'm/s' },
			{ id: 'expected_arrival_ts', name: 'Expected thermal front arrival', type: 'number', role: 'value.time' },
			{ id: 'status', name: 'Balancing status code', type: 'string', role: 'text' },
			{ id: 'recommendation', name: 'Balancing recommendation', type: 'string', role: 'text' },
		];

		await Promise.all(
			defs.map(d =>
				this.adapter.setObjectNotExistsAsync(`${base}.${d.id}`, {
					type: 'state',
					common: { name: d.name, type: d.type, role: d.role, unit: d.unit, read: true, write: false },
					native: {},
				}),
			),
		);
	}
}
