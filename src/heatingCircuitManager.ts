import type { LuxtronikAdapter } from './types';

/** Aktuelle Schemaversion der gespeicherten Heizkreis-Summary- und Snapshot-Struktur. */
export const HEATING_CIRCUITS_SNAPSHOT_SCHEMA_VERSION = 2;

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
	/** Optionale Kreislänge in Metern für heuristische Durchfluss-Richtwerte */
	lengthM?: number;
	/** Optionaler aktuell eingestellter Durchfluss in l/min */
	currentFlowLpm?: number;
	/** Optionale fremde ioBroker-State-ID eines Raumtemperatursensors */
	roomTempDp?: string;
	/** Optionale Wunsch-Raumtemperatur in °C */
	roomTarget?: number;
}

/** Bewertungs-Statuscode für den heuristischen hydraulisch-thermischen Abgleich. */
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

/** Maschinenlesbarer Qualitätszustand eines überwachten Fremdsensors. */
export type SensorQualityStatus =
	| 'ok'
	| 'unconfigured'
	| 'missing'
	| 'deleted'
	| 'bad_quality'
	| 'unconfirmed'
	| 'invalid_number'
	| 'stale'
	| 'missing_timestamp'
	| 'invalid_timestamp'
	| 'future_timestamp';

/** Ausgang der Snapshot-Wiederherstellung beim Adapter-Start. */
export type SnapshotRestoreStatus = 'none' | 'restored' | 'partial' | 'invalidated' | 'expired' | 'legacy_discarded';

/** Strukturierte Qualitätsmetadaten einer einzelnen Sensor-Messstelle. */
export interface SensorQualitySnapshot {
	/** Aktueller Qualitätszustand des Sensors */
	status: SensorQualityStatus;
	/** Ob ein verwertbarer Messwert vorliegt */
	usable: boolean;
	/** Ob die Frische durch einen gültigen Zeitstempel innerhalb des Alterslimits belegt ist */
	freshnessVerified: boolean;
	/** Zeitstempel des letzten empfangenen ioBroker-States in Unix-ms oder null */
	ts: number | null;
	/** Alter des Messwerts in Sekunden oder null bei fehlendem/ungültigem Zeitstempel */
	ageSec: number | null;
	/** ioBroker-Qualitätskennzeichen `q` oder null */
	q: number | null;
	/** ioBroker-Bestätigungsflag `ack` oder null */
	ack: boolean | null;
}

/** Eintrag für einen fehlenden, fehlerhaften, veralteten oder zeitstempel-unverifizierten Sensor im Summary. */
export interface SensorIssueEntry {
	/** Ebene des betroffenen Sensors (`global`, `manifold` oder `circuit`) */
	scope: 'global' | 'manifold' | 'circuit';
	/** Zugehörige Kanal-ID (oder `'total_flow'` auf globaler Ebene) */
	id: string;
	/** Anzeigename des Verteilers, Heizkreises oder globalen Sensors */
	name: string;
	/** Fachliche Sensorrolle */
	sensor: 'return' | 'room' | 'supply' | 'flow' | 'total_flow';
	/** Konfigurierte fremde ioBroker-Objekt-ID */
	oid: string;
	/** Festgestellter Qualitätszustand */
	quality: SensorQualityStatus;
}

/** Zusammenfassung zur Sensor- und Snapshot-Abdeckung für Diagnose- und Heizkreiskarten. */
export interface HeatingCircuitsCoverage {
	/** Gesamtzahl aktiver Heizkreise */
	totalCircuits: number;
	/** Anzahl Heizkreise mit gültigem Live-Rücklaufmesswert */
	circuitsWithValidLiveReturn: number;
	/** Anzahl Heizkreise mit fehlendem, gelöschtem, fehlerhaftem oder veraltetem Live-Rücklauf */
	circuitsWithInvalidLiveReturn: number;
	/** Anzahl Heizkreise mit gültigem Live-Rücklauf, aber fehlendem Zeitstempel (`missing_timestamp`) */
	circuitsWithUnverifiedReturnTimestamp: number;
	/** Anzahl Heizkreise mit konfiguriertem Raumtemperatursensor */
	circuitsWithRoomSensorConfigured: number;
	/** Anzahl Heizkreise mit gültigem Live-Raumtemperaturwert */
	circuitsWithValidLiveRoom: number;
	/** Anzahl Heizkreise mit vorliegendem stabilen Snapshot */
	circuitsWithSnapshot: number;
	/** Anteil der Heizkreise mit stabilem Snapshot (0..1) */
	snapshotCoverageRatio: number;
	/** Gesamtzahl konfigurierter Verteiler */
	manifoldsTotal: number;
	/** Anzahl Verteiler mit eigenem Vorlaufsensor */
	manifoldsWithSupplySensorConfigured: number;
	/** Anzahl Verteiler mit gültigem Live-Vorlaufsensor */
	manifoldsWithValidLiveSupply: number;
	/** Anzahl Verteiler mit eigenem Durchflusssensor */
	manifoldsWithFlowSensorConfigured: number;
	/** Anzahl Verteiler mit gültigem Live-Durchflusssensor */
	manifoldsWithValidLiveFlow: number;
	/** Ob ein globaler Gesamtdurchfluss-Sensor konfiguriert ist */
	totalFlowSensorConfigured: boolean;
	/** Qualitätszustand des globalen Gesamtdurchfluss-Sensors */
	totalFlowSensorQuality: SensorQualityStatus;
	/** Ausgang der letzten Snapshot-Wiederherstellung beim Start */
	snapshotRestoreStatus: SnapshotRestoreStatus;
	/** Anzahl beim Start konservativ verworfener/invalidierter Kreis-Snapshots */
	snapshotInvalidatedCount: number;
	/** Liste aller Sensoren mit abweichendem Qualitätszustand (ungültig oder fehlender Zeitstempel) */
	sensorIssues: SensorIssueEntry[];
}

/** Fachliche Einordnung der heuristischen Durchfluss- und Abgleichsempfehlungen. */
export interface HeatingCircuitsMethodology {
	/** Kennzeichnet die Empfehlungen ausdrücklich als Heuristik */
	isHeuristic: true;
	/** Berechnungsgrundlage für Durchfluss-Richtwerte */
	flowGuidanceBasis: 'length_proportional_heuristic';
	/** Kennzeichnet, dass keine automatische Ventilverstellung abgeleitet wird */
	automaticValveControl: false;
	/** Deutscher Hinweis zur fachlichen Grenze der Heuristik */
	disclaimerDe: string;
	/** Englischer Hinweis zur fachlichen Grenze der Heuristik */
	disclaimerEn: string;
}

/** Aufbereitete Kennzahlen pro Heizkreisverteiler für JSON-Summary und Widget. */
export interface ManifoldSnapshotEntry {
	/** Eindeutiger Kanal-Slug des Verteilers */
	id: string;
	/** Anzeigename des Verteilers (z. B. EG, OG) */
	name: string;
	/** Versionierte Konfigurations-Signatur des Verteilers zur Snapshot-Validierung */
	configSignature?: string;
	/** Aktuelle Live-Vorlauftemperatur am Verteiler in °C (Sensor oder WP-Fallback) */
	supplyTemp: number | null;
	/** Eingefrorene Vorlauftemperatur am Verteiler aus dem letzten stabilen Heiztakt in °C */
	stableSupplyTemp: number | null;
	/** Gibt an, ob ein eigener gültiger Verteiler-Vorlaufsensor aktiv ist */
	hasDedicatedSupplySensor: boolean;
	/** Aktueller Temperaturabfall vom WP-Vorlauf zum Verteiler in Kelvin (negativ = Verlust) */
	supplyDropVsWp: number | null;
	/** Eingefrorener Temperaturabfall vom WP-Vorlauf zum Verteiler im letzten stabilen Heiztakt in Kelvin */
	stableSupplyDropVsWp: number | null;
	/** Summe der eingetragenen Einzelkreis-Durchflüsse an diesem Verteiler in l/min */
	calculatedFlowLpm: number;
	/** Gemessener Live-Durchfluss dieses Verteilers in l/min (falls Sensor vorhanden und gültig) */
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
	/** Qualitätszustand des optionalen Verteiler-Vorlaufsensors */
	supplyQuality: SensorQualitySnapshot;
	/** Qualitätszustand des optionalen Verteiler-Durchflusssensors */
	flowQuality: SensorQualitySnapshot;
}

/** Aufbereiteter Einzelkreis-Eintrag für den JSON-Summary-State und das Widget. */
export interface CircuitSnapshotEntry {
	/** Eindeutiger Kanal-Slug des Heizkreises */
	id: string;
	/** Anzeigename des Heizkreises */
	name: string;
	/** Versionierte Konfigurations-Signatur des Heizkreises zur Snapshot-Validierung */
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
	/** Heuristischer Durchfluss-Richtwert in l/min (längenproportional, keine Heizlastberechnung) */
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
	/** Heuristische Klartext-Empfehlung auf Basis der Live-Werte */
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
	/** Heuristische Klartext-Empfehlung für den Abgleich (Snapshot, sonst Live) */
	recommendation: string;
	/** Qualitätszustand des Rücklaufsensors */
	returnQuality: SensorQualitySnapshot;
	/** Qualitätszustand des optionalen Raumtemperatursensors */
	roomQuality: SensorQualitySnapshot;
	/** Kennzeichnet Empfehlung und Durchfluss-Richtwert ausdrücklich als Heuristik */
	isHeuristic: true;
}

/** Interner gespeicherter Rohzustand einer einzelnen Sensor-Messstelle. */
interface StoredSensorReading {
	/** Letzter gültiger Rohwert (ohne Offset) oder null bei Ungültigkeit */
	value: number | null;
	/** Originaler State-Zeitstempel in ms oder null (wird niemals still durch `Date.now()` ersetzt) */
	ts: number | null;
	/** Letzter beim Empfang festgestellter Qualitätszustand */
	status: SensorQualityStatus;
	/** Letztes ioBroker-Qualitätskennzeichen `q` oder null */
	q: number | null;
	/** Letztes ioBroker-Bestätigungsflag `ack` oder null */
	ack: boolean | null;
}

/** Interner Laufzeitzustand eines konfigurierten Heizkreisverteilers. */
interface ManifoldRuntime {
	/** Eindeutiger Kanal-Slug */
	id: string;
	/** Normalisierter Verteiler-Schlüssel */
	key: string;
	/** Versionierte Konfigurations-Signatur */
	configSignature: string;
	/** Normalisierte Verteiler-Konfiguration */
	cfg: HeatingManifoldConfig;
	/** Aktuelle Rohmessung des Verteiler-Vorlaufs */
	supplyReading: StoredSensorReading;
	/** Aktuelle Rohmessung des Verteiler-Durchflusses (in l/min) */
	flowReading: StoredSensorReading;
	/** Eingefrorene stabile Vorlauftemperatur in °C */
	stableSupply: number | null;
	/** Eingefrorener stabiler Vorlaufabfall gegenüber WP in K */
	stableSupplyDropVsWp: number | null;
}

/** Interner Laufzeitzustand eines einzelnen Heizkreises. */
interface CircuitRuntime {
	/** Eindeutiger Kanal-Slug */
	id: string;
	/** Normalisierter Schlüssel des zugeordneten Verteilers */
	manifoldKey: string;
	/** Anzeigename des zugeordneten Verteilers */
	manifoldName: string;
	/** Versionierte Konfigurations-Signatur */
	configSignature: string;
	/** Normalisierte Heizkreis-Konfiguration */
	cfg: HeatingCircuitConfig;
	/** Aktuelle Rohmessung des Rücklauffühlers */
	returnReading: StoredSensorReading;
	/** Aktuelle Rohmessung des optionalen Raumtemperaturfühlers */
	roomReading: StoredSensorReading;
	/** Eingefrorene stabile Rücklauftemperatur in °C */
	stableReturn: number | null;
	/** Eingefrorene stabile Spreizung in K */
	stableSpread: number | null;
	/** Eingefrorene stabile Raumtemperatur in °C */
	stableRoom: number | null;
}

/** Evaluierter Live-Messwert eines Sensors inklusive dynamischer Alters- und Zukunfts-Prüfung. */
interface EvaluatedSensorReading {
	/** Verwertbarer Rohwert oder null */
	value: number | null;
	/** Strukturierter Qualitäts-Snapshot für Summary und Diagnose */
	quality: SensorQualitySnapshot;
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
/** Tolerierte Uhrenabweichung in die Zukunft (60 Sekunden); darüber hinaus `future_timestamp` */
const MAX_FUTURE_TIMESTAMP_SKEW_MS = 60_000;
const STRICT_NUMBER_REGEX = /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/;

/** Fachliche Einordnung aller Heizkreis-Empfehlungen als Heuristik. */
const HEURISTIC_METHODOLOGY: Readonly<HeatingCircuitsMethodology> = {
	isHeuristic: true,
	flowGuidanceBasis: 'length_proportional_heuristic',
	automaticValveControl: false,
	disclaimerDe:
		'Heuristische Richtwerte auf Basis von Kreislängen, Rücklauftemperaturen und optionalen Raumtemperaturen – keine vollständige Heizlast- oder Rohrnetzberechnung. Keine automatische Ventilverstellung ableiten; Änderungen stets manuell und schrittweise prüfen.',
	disclaimerEn:
		'Heuristic guidance based on loop lengths, return temperatures, and optional room temperatures — not a complete heat-load or hydraulic pipe-network calculation. Do not derive automatic valve adjustments; verify changes manually and incrementally.',
};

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
 * Erzeugt einen initialen Sensor-Speicherzustand (`unconfigured` oder `missing`).
 *
 * @param configured - Ob für diese Messstelle eine Sensor-OID konfiguriert ist.
 * @returns Initialisierter `StoredSensorReading`.
 */
function createInitialSensorReading(configured: boolean): StoredSensorReading {
	return {
		value: null,
		ts: null,
		status: configured ? 'missing' : 'unconfigured',
		q: null,
		ack: null,
	};
}

/**
 * Erzeugt einen ioBroker-kompatiblen Kanalnamen aus einer Bezeichnung.
 *
 * @param name - Klartextname.
 * @param fallbackPrefix - Präfix für den Fallback.
 * @param index - Fallback-Index.
 * @returns Bereinigter Kanal-Slug.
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
 * @param explicitId - Optionale explizite ID aus der Konfiguration.
 * @param name - Klartextname.
 * @param fallbackPrefix - Präfix für den Fallback.
 * @param index - Fallback-Index.
 * @param usedLower - Menge bereits vergebener IDs (in Kleinbuchstaben).
 * @param reservedLower - Optionale Menge reservierter Namen (in Kleinbuchstaben).
 * @returns Eindeutiger Kanal-Slug.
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
 * @param name - Verteilername.
 * @returns Normalisierter Schlüssel in Kleinbuchstaben.
 */
function normKey(name: string | undefined): string {
	return (name || '').trim().toLowerCase();
}

/**
 * Rundet Zahlen sicher auf eine definierte Anzahl Nachkommastellen.
 *
 * @param val - Eingabewert.
 * @param digits - Nachkommastellen.
 * @returns Gerundete Zahl.
 */
function roundTo(val: number, digits = 2): number {
	const f = Math.pow(10, digits);
	return Math.round(val * f) / f;
}

/**
 * Wandelt einen beliebigen State- oder Konfigurationswert strikt (ohne Resttext) in eine endliche Zahl um.
 *
 * @param val - Eingabewert.
 * @returns Endliche Zahl oder null.
 */
function toNumber(val: unknown): number | null {
	if (typeof val === 'number') {
		return Number.isFinite(val) ? val : null;
	}
	if (typeof val === 'string') {
		const trimmed = val.trim();
		if (trimmed === '' || !STRICT_NUMBER_REGEX.test(trimmed)) {
			return null;
		}
		const n = Number(trimmed.replace(',', '.'));
		return Number.isFinite(n) ? n : null;
	}
	return null;
}

/**
 * Parst und klassifiziert einen eingehenden ioBroker-Fremd-State beim Empfang.
 * Erfasst fehlende, ungültige und zukünftige Zeitstempel ausdrücklich als Qualitätszustand,
 * statt stillschweigend `Date.now()` als Frischebeweis zu unterstellen.
 *
 * @param state - Empfangener ioBroker-State (`null` bei Löschung, `undefined` bei fehlendem State).
 * @param nowMs - Aktueller Zeitstempel in Unix-Millisekunden.
 * @param maxAgeMs - Maximal zulässiges Messwertalter in Millisekunden.
 * @param divisor - Optionaler Einheiten-Divisor (z. B. `60` für `l/h` → `l/min`).
 * @returns Klassifizierter `StoredSensorReading`.
 */
function parseIncomingForeignState(
	state: ioBroker.State | null | undefined,
	nowMs: number,
	maxAgeMs: number,
	divisor = 1,
): StoredSensorReading {
	if (state === null) {
		return { value: null, ts: null, status: 'deleted', q: null, ack: null };
	}
	if (state === undefined) {
		return { value: null, ts: null, status: 'missing', q: null, ack: null };
	}

	const qVal = typeof state.q === 'number' && Number.isFinite(state.q) ? state.q : null;
	const ackVal = typeof state.ack === 'boolean' ? state.ack : null;

	if (state.q !== undefined && state.q !== null && state.q !== 0) {
		return { value: null, ts: null, status: 'bad_quality', q: qVal, ack: ackVal };
	}

	if (state.ack === false) {
		return { value: null, ts: null, status: 'unconfirmed', q: qVal, ack: false };
	}

	if (state.val === null || state.val === undefined || state.val === '') {
		return { value: null, ts: null, status: 'missing', q: qVal, ack: ackVal };
	}

	const rawNum = toNumber(state.val);
	if (rawNum === null) {
		return { value: null, ts: null, status: 'invalid_number', q: qVal, ack: ackVal };
	}

	const normalizedValue = divisor !== 1 ? roundTo(rawNum / divisor, 2) : rawNum;

	if (state.ts === undefined || state.ts === null) {
		// Fehlenden Zeitstempel ausdrücklich erfassen, niemals still durch `nowMs` ersetzen
		return {
			value: normalizedValue,
			ts: null,
			status: 'missing_timestamp',
			q: qVal ?? 0,
			ack: ackVal,
		};
	}

	if (typeof state.ts !== 'number' || !Number.isFinite(state.ts) || state.ts <= 0) {
		return {
			value: null,
			ts: null,
			status: 'invalid_timestamp',
			q: qVal ?? 0,
			ack: ackVal,
		};
	}

	if (state.ts - nowMs > MAX_FUTURE_TIMESTAMP_SKEW_MS) {
		return {
			value: null,
			ts: state.ts,
			status: 'future_timestamp',
			q: qVal ?? 0,
			ack: ackVal,
		};
	}

	if (nowMs - state.ts > maxAgeMs) {
		return {
			value: null,
			ts: state.ts,
			status: 'stale',
			q: qVal ?? 0,
			ack: ackVal,
		};
	}

	return {
		value: normalizedValue,
		ts: state.ts,
		status: 'ok',
		q: qVal ?? 0,
		ack: ackVal,
	};
}

/**
 * Bewertet einen gespeicherten Sensor-Messwert zum aktuellen Auswertungszeitpunkt erneut
 * auf Alterung (`stale`) und zukünftige Zeitstempel (`future_timestamp`).
 *
 * @param reading - Gespeicherter Sensorzustand.
 * @param configured - Ob eine Sensor-OID konfiguriert ist.
 * @param nowMs - Aktueller Zeitstempel in Unix-Millisekunden.
 * @param maxAgeMs - Maximal zulässiges Messwertalter in Millisekunden.
 * @returns Ausgewerteter Messwert (oder `null`) samt Qualitäts-Snapshot.
 */
function evaluateStoredSensorReading(
	reading: StoredSensorReading,
	configured: boolean,
	nowMs: number,
	maxAgeMs: number,
): EvaluatedSensorReading {
	if (!configured) {
		return {
			value: null,
			quality: {
				status: 'unconfigured',
				usable: false,
				freshnessVerified: false,
				ts: null,
				ageSec: null,
				q: null,
				ack: null,
			},
		};
	}

	if (reading.status === 'missing_timestamp' && reading.value !== null) {
		return {
			value: reading.value,
			quality: {
				status: 'missing_timestamp',
				usable: true,
				freshnessVerified: false,
				ts: null,
				ageSec: null,
				q: reading.q,
				ack: reading.ack,
			},
		};
	}

	if (reading.status === 'ok' && reading.value !== null && reading.ts !== null) {
		const diffMs = nowMs - reading.ts;
		if (diffMs < -MAX_FUTURE_TIMESTAMP_SKEW_MS) {
			return {
				value: null,
				quality: {
					status: 'future_timestamp',
					usable: false,
					freshnessVerified: false,
					ts: reading.ts,
					ageSec: null,
					q: reading.q,
					ack: reading.ack,
				},
			};
		}
		if (diffMs > maxAgeMs) {
			return {
				value: null,
				quality: {
					status: 'stale',
					usable: false,
					freshnessVerified: false,
					ts: reading.ts,
					ageSec: Math.round(diffMs / 1000),
					q: reading.q,
					ack: reading.ack,
				},
			};
		}
		return {
			value: reading.value,
			quality: {
				status: 'ok',
				usable: true,
				freshnessVerified: true,
				ts: reading.ts,
				ageSec: Math.max(0, Math.round(diffMs / 1000)),
				q: reading.q,
				ack: reading.ack,
			},
		};
	}

	const ageSec = reading.ts !== null && nowMs >= reading.ts ? Math.round((nowMs - reading.ts) / 1000) : null;

	return {
		value: null,
		quality: {
			status: reading.status,
			usable: false,
			freshnessVerified: false,
			ts: reading.ts,
			ageSec,
			q: reading.q,
			ack: reading.ack,
		},
	};
}

/**
 * Prüft anhand einer Einheiten-Zeichenkette, ob ein Durchflusssensor in l/h statt l/min liefert.
 *
 * @param unit - Einheit aus `common.unit` des Fremd-Objekts.
 * @returns Divisor zur Umrechnung in l/min (`60` bei l/h, sonst `1`).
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
 * Erzeugt eine versionierte globale Konfigurations-Signatur für hydraulische und Bewertungs-Parameter.
 *
 * @param params - Globale Bewertungs-, Rohr- und Durchflussparameter.
 * @param params.innerDiaMm - Rohr-Innendurchmesser in mm.
 * @param params.targetSpread - Konfigurierte Ziel-Spreizung in K.
 * @param params.baseStabilizeMin - Basis-Stabilisierungszeit in Minuten.
 * @param params.totalFlowDp - Optionaler Gesamtdurchfluss-Datenpunkt.
 * @param params.configuredTotalFlowLpm - Manuell konfigurierter Gesamtdurchfluss in l/min.
 * @returns Versionierte globale Konfigurations-Signatur.
 */
function buildGlobalConfigSignature(params: {
	innerDiaMm: number;
	targetSpread: number;
	baseStabilizeMin: number;
	totalFlowDp: string;
	configuredTotalFlowLpm: number;
}): string {
	return [
		`v${HEATING_CIRCUITS_SNAPSHOT_SCHEMA_VERSION}`,
		params.innerDiaMm,
		params.targetSpread,
		params.baseStabilizeMin,
		params.totalFlowDp,
		params.configuredTotalFlowLpm,
	].join('|');
}

/**
 * Erzeugt eine versionierte Konfigurations-Signatur für einen Verteiler,
 * damit geänderte Vorlauf-/Durchflusssensoren, Offsets oder Stabilisierungszeiten Snapshots invalidieren.
 *
 * @param cfg - Normalisierte Verteiler-Konfiguration.
 * @param baseStabilizeMin - Konfigurierte Basis-Stabilisierungszeit in Minuten.
 * @returns Versionierte Verteiler-Konfigurations-Signatur.
 */
function buildManifoldConfigSignature(cfg: HeatingManifoldConfig, baseStabilizeMin: number): string {
	return [
		`v${HEATING_CIRCUITS_SNAPSHOT_SCHEMA_VERSION}`,
		normKey(cfg.name),
		cfg.supplyDp ?? '',
		cfg.offset ?? 0,
		cfg.flowDp ?? '',
		baseStabilizeMin,
	].join('|');
}

/**
 * Erzeugt eine versionierte Konfigurations-Signatur für einen Heizkreis inklusive Kalibrierung,
 * Raumziel, Rohr-/Durchflussdaten, Verteiler-Bindung und globalen Bewertungsparametern.
 *
 * @param cfg - Normalisierte Heizkreis-Konfiguration.
 * @param manifold - Zugeordneter Verteiler (falls vorhanden).
 * @param globalSig - Versionierte globale Konfigurations-Signatur.
 * @returns Versionierte Heizkreis-Konfigurations-Signatur.
 */
function buildCircuitConfigSignature(
	cfg: HeatingCircuitConfig,
	manifold: ManifoldRuntime | undefined,
	globalSig: string,
): string {
	const mSig = manifold
		? `${manifold.key}:${manifold.cfg.supplyDp ?? ''}:${manifold.cfg.offset ?? 0}:${manifold.cfg.flowDp ?? ''}`
		: '';
	return [
		`v${HEATING_CIRCUITS_SNAPSHOT_SCHEMA_VERSION}`,
		cfg.returnDp,
		cfg.offset ?? 0,
		cfg.lengthM ?? 0,
		cfg.currentFlowLpm ?? 0,
		cfg.roomTempDp ?? '',
		cfg.roomTarget ?? 0,
		mSig,
		globalSig,
	].join('|');
}

/**
 * Verwaltet externe Heizkreisverteiler-, Rücklauf- und Raumtemperatursensoren
 * für den heuristischen hydraulischen und thermischen Abgleich inklusive Durchlaufzeit-Berechnung.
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
	private globalConfigSignature = '';
	private totalFlowReading: StoredSensorReading = createInitialSensorReading(false);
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
	private snapshotRestoreStatus: SnapshotRestoreStatus = 'none';
	private snapshotInvalidatedCount = 0;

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
	 * @param adapter - Laufende Adapter-Instanz.
	 */
	public constructor(adapter: LuxtronikAdapter) {
		this.adapter = adapter;
	}

	/**
	 * Ermittelt das maximal zulässige Messwertalter für Fremdsensoren in Millisekunden.
	 *
	 * @returns Maximales Alter in ms (Standard 30 Minuten).
	 */
	private getMaxSensorAgeMs(): number {
		const cfg = this.adapter.config as unknown as Record<string, unknown>;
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
	 * Initialisiert Datenpunkte, versionierte Konfigurations-Signaturen und Fremd-State-Abonnements.
	 */
	public async init(): Promise<void> {
		this.disposed = false;
		const cfg = this.adapter.config as unknown as Record<string, unknown>;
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
		this.totalFlowDp = typeof cfg.hc_total_flow_dp === 'string' ? cfg.hc_total_flow_dp.trim() : '';
		this.totalFlowReading = createInitialSensorReading(Boolean(this.totalFlowDp));
		this.lastIsHeatingNow = false;
		this.lastStableSnapshotTs = 0;
		this.stableSupplyTemp = null;
		this.stableWpReturnTemp = null;
		this.stableTotalFlowLpm = null;
		this.snapshotRestoreStatus = 'none';
		this.snapshotInvalidatedCount = 0;

		const innerDiaMm = Math.max(6, Math.min(32, toNumber(cfg.hc_pipe_inner_diameter_mm) ?? 12));
		const targetSpread = toNumber(cfg.hc_target_spread) ?? 5.0;
		const baseStabilizeMin = Math.max(1, toNumber(cfg.hc_stabilize_minutes) ?? 15);
		const configuredTotalFlowLpm = Math.max(0, toNumber(cfg.hc_total_flow_lpm) ?? 0);

		this.globalConfigSignature = buildGlobalConfigSignature({
			innerDiaMm,
			targetSpread,
			baseStabilizeMin,
			totalFlowDp: this.totalFlowDp,
			configuredTotalFlowLpm,
		});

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
				configSignature: buildManifoldConfigSignature(normalizedManifoldCfg, baseStabilizeMin),
				cfg: normalizedManifoldCfg,
				supplyReading: createInitialSensorReading(Boolean(normalizedManifoldCfg.supplyDp)),
				flowReading: createInitialSensorReading(Boolean(normalizedManifoldCfg.flowDp)),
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
				configSignature: buildCircuitConfigSignature(
					normalizedCircuitCfg,
					matchedManifold,
					this.globalConfigSignature,
				),
				cfg: normalizedCircuitCfg,
				returnReading: createInitialSensorReading(true),
				roomReading: createInitialSensorReading(Boolean(normalizedCircuitCfg.roomTempDp)),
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
	 * Verarbeitet eingehende Änderungen und Löschungen (`state === null`) abonnierter Fremd-States aus `onStateChange()`.
	 * Behält den zuletzt bekannten Heizbetrieb bei und bündelt schnelle Updates zeitlich (300 ms Debounce).
	 *
	 * @param id - Vollständige ioBroker-State-ID.
	 * @param state - Neuer State oder null/undefined bei Löschung.
	 * @returns true, wenn der State zu einem überwachten Heizkreis-Sensor gehörte.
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
	 * Wird im regulären Poll-Zyklus (`updateData`) aufgerufen, um WP-Betriebszustand
	 * und Vorlauftemperatur auszuwerten und stabile Heiz-Snapshots einzufrieren.
	 *
	 * @param modeCode - Aktueller Betriebszustand (`WP_BZ_akt`, `0` = Heizen).
	 * @param vd1Active - Verdichter 1 aktiv (`VD1out`).
	 * @param supplyTemp - Aktuelle Vorlauftemperatur der WP (°C).
	 * @param wpReturnTemp - Aktuelle Gesamt-Rücklauftemperatur der WP (°C).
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

		this.lastSupplyTemp = supplyTemp !== null && Number.isFinite(supplyTemp) ? supplyTemp : null;
		this.lastWpReturnTemp = wpReturnTemp !== null && Number.isFinite(wpReturnTemp) ? wpReturnTemp : null;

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
	 * @param immediate - Bei true wird ohne Debounce-Wartezeit sofort neu berechnet.
	 * @returns Promise, das nach Abschluss der zugehörigen Neuberechnung auflöst.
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
	 * @returns Promise, das nach Abschluss des aktuellen bzw. Sammel-Folgelaufs auflöst.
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
	 * @param id - Relative State-ID.
	 * @param val - Neuer State-Wert (inkl. explizitem `null` bei ungültigen/unbekannten Werten).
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
	 * Prüft Qualitätskennzeichen (`q === 0`), Bestätigung (`ack !== false`), Alter,
	 * fehlende/ungültige/zukünftige Zeitstempel und Löschungen (`state === null`).
	 *
	 * @param id - Fremde State-ID.
	 * @param state - ioBroker-State oder null/undefined bei Löschung.
	 * @returns true, wenn mindestens ein Sensor zugeordnet war.
	 */
	private applyForeignValue(id: string, state: ioBroker.State | null | undefined): boolean {
		let matched = false;
		const nowMs = Date.now();
		const maxAgeMs = this.getMaxSensorAgeMs();

		const baseReading = parseIncomingForeignState(state, nowMs, maxAgeMs, 1);

		if (baseReading.status === 'bad_quality') {
			this.adapter.log.debug(
				`[HeatingCircuits] Ignoring sensor '${id}' due to bad quality flag q=${String(state?.q)}.`,
			);
		} else if (baseReading.status === 'unconfirmed') {
			this.adapter.log.debug(`[HeatingCircuits] Ignoring unconfirmed sensor '${id}' (ack=false).`);
		} else if (baseReading.status === 'stale') {
			this.adapter.log.debug(
				`[HeatingCircuits] Ignoring stale sensor '${id}' (age ${baseReading.ts !== null ? Math.round((nowMs - baseReading.ts) / 1000) : '?'}s > ${Math.round(maxAgeMs / 1000)}s).`,
			);
		} else if (baseReading.status === 'future_timestamp') {
			this.adapter.log.debug(
				`[HeatingCircuits] Ignoring sensor '${id}' due to future timestamp (${String(state?.ts)}).`,
			);
		} else if (baseReading.status === 'invalid_timestamp') {
			this.adapter.log.debug(
				`[HeatingCircuits] Ignoring sensor '${id}' due to invalid timestamp (${String(state?.ts)}).`,
			);
		} else if (baseReading.status === 'missing_timestamp') {
			this.adapter.log.debug(
				`[HeatingCircuits] Sensor '${id}' reported a value without timestamp; freshness is unverified.`,
			);
		}

		const retCircuits = this.watchedReturnIds.get(id);
		if (retCircuits) {
			for (const c of retCircuits) {
				c.returnReading = { ...baseReading };
			}
			matched = true;
		}

		const roomCircuits = this.watchedRoomIds.get(id);
		if (roomCircuits) {
			for (const c of roomCircuits) {
				c.roomReading = { ...baseReading };
			}
			matched = true;
		}

		const supManifolds = this.watchedManifoldSupplyIds.get(id);
		if (supManifolds) {
			for (const m of supManifolds) {
				m.supplyReading = { ...baseReading };
			}
			matched = true;
		}

		const flowDivisor = this.flowDivisorById.get(id) ?? 1;
		const flowReading =
			flowDivisor === 1 ? { ...baseReading } : parseIncomingForeignState(state, nowMs, maxAgeMs, flowDivisor);

		const flowManifolds = this.watchedManifoldFlowIds.get(id);
		if (flowManifolds) {
			for (const m of flowManifolds) {
				m.flowReading = { ...flowReading };
			}
			matched = true;
		}

		if (this.totalFlowDp && id === this.totalFlowDp) {
			this.totalFlowReading = { ...flowReading };
			matched = true;
		}

		return matched;
	}

	/**
	 * Liefert die effektive Live-Vorlauftemperatur für einen Heizkreis (gültiger Verteiler-Fühler oder WP-Vorlauf).
	 *
	 * @param c - Laufzeit-Objekt des Heizkreises.
	 * @param nowMs - Aktueller Zeitstempel (ms).
	 * @param maxAgeMs - Maximal zulässiges Messwertalter (ms).
	 * @returns Effektive Vorlauftemperatur in °C oder null.
	 */
	private getEffectiveSupplyForCircuit(c: CircuitRuntime, nowMs: number, maxAgeMs: number): number | null {
		if (c.manifoldKey) {
			const m = this.manifoldByKey.get(c.manifoldKey);
			if (m) {
				const evaluated = evaluateStoredSensorReading(
					m.supplyReading,
					Boolean(m.cfg.supplyDp),
					nowMs,
					maxAgeMs,
				);
				if (evaluated.value !== null) {
					return roundTo(evaluated.value + (m.cfg.offset ?? 0), 2);
				}
			}
		}
		return this.lastSupplyTemp;
	}

	/**
	 * Berechnet alle Hydraulik-, Durchlaufzeit-, Qualitäts- und Thermik-Kennzahlen getrennt für Live und Snapshot,
	 * setzt ungültige/unbekannte veröffentlichte Werte konsequent auf `null` und erhält letzte stabile Messungen separat.
	 *
	 * @param isHeatingNow - Gibt an, ob gerade aktiver Heizbetrieb mit Verdichter läuft.
	 */
	private async recalculateAndPublish(isHeatingNow: boolean): Promise<void> {
		const cfg = this.adapter.config as unknown as Record<string, unknown>;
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

		const manifoldSupplyEvalByKey = new Map<string, EvaluatedSensorReading>();
		const manifoldFlowEvalByKey = new Map<string, EvaluatedSensorReading>();
		let manifoldLiveFlowSum = 0;

		for (const m of this.manifolds) {
			const supEval = evaluateStoredSensorReading(m.supplyReading, Boolean(m.cfg.supplyDp), now, maxAgeMs);
			const flowEval = evaluateStoredSensorReading(m.flowReading, Boolean(m.cfg.flowDp), now, maxAgeMs);
			manifoldSupplyEvalByKey.set(m.key, supEval);
			manifoldFlowEvalByKey.set(m.key, flowEval);
			if (flowEval.value !== null && flowEval.value > 0) {
				manifoldLiveFlowSum += flowEval.value;
			}
		}
		manifoldLiveFlowSum = roundTo(manifoldLiveFlowSum, 2);

		const totalFlowEval = evaluateStoredSensorReading(
			this.totalFlowReading,
			Boolean(this.totalFlowDp),
			now,
			maxAgeMs,
		);
		const freshTotalFlowLpm = totalFlowEval.value;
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

		const maxTransitRounded = maxTransitMin > 0 ? roundTo(maxTransitMin, 1) : null;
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

		// Live-Sensoren aller Kreise einmalig konsistent für diesen Durchlauf auswerten
		const circuitReturnEvalById = new Map<string, EvaluatedSensorReading>();
		const circuitRoomEvalById = new Map<string, EvaluatedSensorReading>();
		for (const c of this.circuits) {
			circuitReturnEvalById.set(c.id, evaluateStoredSensorReading(c.returnReading, true, now, maxAgeMs));
			circuitRoomEvalById.set(
				c.id,
				evaluateStoredSensorReading(c.roomReading, Boolean(c.cfg.roomTempDp), now, maxAgeMs),
			);
		}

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
				const supEval = manifoldSupplyEvalByKey.get(m.key);
				if (supEval && supEval.value !== null) {
					const mSup = roundTo(supEval.value + (m.cfg.offset ?? 0), 2);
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
			const retEval = circuitReturnEvalById.get(c.id);
			const roomEval = circuitRoomEvalById.get(c.id);
			const corrRet = retEval && retEval.value !== null ? roundTo(retEval.value + (c.cfg.offset ?? 0), 2) : null;
			const liveSpread = effSupply !== null && corrRet !== null ? roundTo(effSupply - corrRet, 2) : null;

			if (captureSnapshot && corrRet !== null) {
				c.stableReturn = corrRet;
				c.stableSpread = liveSpread;
				c.stableRoom = roomEval && roomEval.value !== null ? roundTo(roomEval.value, 2) : null;
			}
		}

		// Getrennte Durchschnitte für Snapshot (Abgleich) und Live berechnen
		const refReturns: number[] = [];
		const stableReturnsOnly: number[] = [];
		const liveReturnsOnly: number[] = [];
		for (const c of this.circuits) {
			const retEval = circuitReturnEvalById.get(c.id);
			const liveCorr = retEval && retEval.value !== null ? roundTo(retEval.value + (c.cfg.offset ?? 0), 2) : null;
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
			refReturns.length >= 2 ? roundTo(Math.max(...refReturns) - Math.min(...refReturns), 2) : null;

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
			liveReturnsOnly.length >= 2
				? roundTo(Math.max(...liveReturnsOnly) - Math.min(...liveReturnsOnly), 2)
				: null;

		const summary: CircuitSnapshotEntry[] = [];
		const writes: Promise<unknown>[] = [];
		const sensorIssues: SensorIssueEntry[] = [];

		if (this.totalFlowDp && totalFlowEval.quality.status !== 'ok') {
			sensorIssues.push({
				scope: 'global',
				id: 'total_flow',
				name: 'Total flow sensor',
				sensor: 'total_flow',
				oid: this.totalFlowDp,
				quality: totalFlowEval.quality.status,
			});
		}

		let circuitsWithValidLiveReturn = 0;
		let circuitsWithInvalidLiveReturn = 0;
		let circuitsWithUnverifiedReturnTimestamp = 0;
		let circuitsWithRoomSensorConfigured = 0;
		let circuitsWithValidLiveRoom = 0;

		for (const c of this.circuits) {
			const effSupply = this.getEffectiveSupplyForCircuit(c, now, maxAgeMs);
			const retEval = circuitReturnEvalById.get(c.id)!;
			const roomEval = circuitRoomEvalById.get(c.id)!;

			if (retEval.value !== null) {
				circuitsWithValidLiveReturn++;
				if (retEval.quality.status === 'missing_timestamp') {
					circuitsWithUnverifiedReturnTimestamp++;
					sensorIssues.push({
						scope: 'circuit',
						id: c.id,
						name: c.cfg.name || c.id,
						sensor: 'return',
						oid: c.cfg.returnDp,
						quality: retEval.quality.status,
					});
				}
			} else {
				circuitsWithInvalidLiveReturn++;
				sensorIssues.push({
					scope: 'circuit',
					id: c.id,
					name: c.cfg.name || c.id,
					sensor: 'return',
					oid: c.cfg.returnDp,
					quality: retEval.quality.status,
				});
			}

			if (c.cfg.roomTempDp) {
				circuitsWithRoomSensorConfigured++;
				if (roomEval.value !== null) {
					circuitsWithValidLiveRoom++;
				}
				if (roomEval.quality.status !== 'ok') {
					sensorIssues.push({
						scope: 'circuit',
						id: c.id,
						name: c.cfg.name || c.id,
						sensor: 'room',
						oid: c.cfg.roomTempDp,
						quality: roomEval.quality.status,
					});
				}
			}

			const liveReturn = retEval.value !== null ? roundTo(retEval.value + (c.cfg.offset ?? 0), 2) : null;
			const liveSpread = effSupply !== null && liveReturn !== null ? roundTo(effSupply - liveReturn, 2) : null;
			const liveRoom = roomEval.value !== null ? roundTo(roomEval.value, 2) : null;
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
				returnQuality: retEval.quality,
				roomQuality: roomEval.quality,
				isHeuristic: true,
			};
			summary.push(entry);

			const base = `${BASE_FOLDER}.${c.id}`;
			// Live- und abgeleitete States bei Ungültigkeit konsequent auf null (unbekannt) setzen
			writes.push(this.publishStateIfChanged(`${base}.return_temp`, liveReturn));
			writes.push(this.publishStateIfChanged(`${base}.spread`, liveSpread));
			writes.push(this.publishStateIfChanged(`${base}.room_temp`, liveRoom));
			writes.push(this.publishStateIfChanged(`${base}.room_deviation`, roomDev));
			writes.push(this.publishStateIfChanged(`${base}.deviation_to_avg`, devToAvg));

			// Letzte stabile Messung getrennt erhalten; bei fehlendem/invalidiertem Snapshot ebenfalls sauber null
			writes.push(this.publishStateIfChanged(`${base}.stable_return_temp`, c.stableReturn));
			writes.push(this.publishStateIfChanged(`${base}.stable_spread`, c.stableSpread));

			writes.push(this.publishStateIfChanged(`${base}.hydraulic_share_pct`, sharePct));
			writes.push(this.publishStateIfChanged(`${base}.recommended_flow_lpm`, recFlow));
			writes.push(this.publishStateIfChanged(`${base}.water_volume_l`, waterVolumeL));
			writes.push(this.publishStateIfChanged(`${base}.transit_time_min`, transitTimeMin));
			writes.push(this.publishStateIfChanged(`${base}.flow_velocity_ms`, flowVelocityMs));
			writes.push(this.publishStateIfChanged(`${base}.expected_arrival_ts`, expectedArrivalTs));
			writes.push(this.publishStateIfChanged(`${base}.status`, status));
			writes.push(this.publishStateIfChanged(`${base}.recommendation`, recommendation));
		}

		const manifoldSummaries: ManifoldSnapshotEntry[] = [];
		const seenManifoldKeys = new Set<string>();
		const usedSummaryManifoldIdsLower = new Set<string>(this.manifolds.map(m => m.id.toLowerCase()));

		let manifoldsWithSupplySensorConfigured = 0;
		let manifoldsWithValidLiveSupply = 0;
		let manifoldsWithFlowSensorConfigured = 0;
		let manifoldsWithValidLiveFlow = 0;

		const unconfiguredQuality = (): SensorQualitySnapshot => ({
			status: 'unconfigured',
			usable: false,
			freshnessVerified: false,
			ts: null,
			ageSec: null,
			q: null,
			ack: null,
		});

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

			const supEval = mRuntime ? manifoldSupplyEvalByKey.get(mRuntime.key) : undefined;
			const flowEval = mRuntime ? manifoldFlowEvalByKey.get(mRuntime.key) : undefined;

			if (mRuntime?.cfg.supplyDp) {
				manifoldsWithSupplySensorConfigured++;
				if (supEval && supEval.value !== null) {
					manifoldsWithValidLiveSupply++;
				}
				if (supEval && supEval.quality.status !== 'ok') {
					sensorIssues.push({
						scope: 'manifold',
						id: mRuntime.id,
						name: mRuntime.cfg.name,
						sensor: 'supply',
						oid: mRuntime.cfg.supplyDp,
						quality: supEval.quality.status,
					});
				}
			}

			if (mRuntime?.cfg.flowDp) {
				manifoldsWithFlowSensorConfigured++;
				if (flowEval && flowEval.value !== null && flowEval.value > 0) {
					manifoldsWithValidLiveFlow++;
				}
				if (flowEval && flowEval.quality.status !== 'ok') {
					sensorIssues.push({
						scope: 'manifold',
						id: mRuntime.id,
						name: mRuntime.cfg.name,
						sensor: 'flow',
						oid: mRuntime.cfg.flowDp,
						quality: flowEval.quality.status,
					});
				}
			}

			const hasDedicated = Boolean(supEval && supEval.value !== null);
			const mSupply =
				mRuntime && supEval && supEval.value !== null
					? roundTo(supEval.value + (mRuntime.cfg.offset ?? 0), 2)
					: this.lastSupplyTemp;
			const supplyDrop =
				hasDedicated && mSupply !== null && this.lastSupplyTemp !== null
					? roundTo(mSupply - this.lastSupplyTemp, 2)
					: null;

			const mStableSupply = mRuntime?.stableSupply ?? (stableRetVals.length > 0 ? this.stableSupplyTemp : null);
			const mStableDrop =
				mRuntime?.stableSupplyDropVsWp ??
				(hasDedicated && mStableSupply !== null && this.stableSupplyTemp !== null
					? roundTo(mStableSupply - this.stableSupplyTemp, 2)
					: null);

			const mLiveFlow =
				flowEval && flowEval.value !== null && flowEval.value > 0 ? roundTo(flowEval.value, 2) : null;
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
				supplyQuality: supEval?.quality ?? unconfiguredQuality(),
				flowQuality: flowEval?.quality ?? unconfiguredQuality(),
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

		const hasSnapshot = stableReturnsOnly.length > 0;
		const publishedSnapshotTs = hasSnapshot && this.lastStableSnapshotTs > 0 ? this.lastStableSnapshotTs : null;

		writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.is_stable_heating`, this.isStableHeating));
		writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.calculated_total_flow_lpm`, calculatedTotalFlowLpm));
		writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.calculated_total_flow_lph`, calculatedTotalFlowLph));
		writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.max_transit_time_min`, maxTransitRounded));
		writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.effective_stabilize_min`, this.effectiveStabilizeMin));
		writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.last_stable_snapshot`, publishedSnapshotTs));
		writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.avg_circuit_return`, avgReturn));
		writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.max_return_spread`, maxReturnSpread));

		const effectiveStableSupply = hasSnapshot ? this.stableSupplyTemp : null;
		const effectiveStableTotalFlow = hasSnapshot ? (this.stableTotalFlowLpm ?? effectiveTotalFlow) : null;

		const coverage: HeatingCircuitsCoverage = {
			totalCircuits: this.circuits.length,
			circuitsWithValidLiveReturn,
			circuitsWithInvalidLiveReturn,
			circuitsWithUnverifiedReturnTimestamp,
			circuitsWithRoomSensorConfigured,
			circuitsWithValidLiveRoom,
			circuitsWithSnapshot: stableReturnsOnly.length,
			snapshotCoverageRatio:
				this.circuits.length > 0 ? roundTo(stableReturnsOnly.length / this.circuits.length, 3) : 0,
			manifoldsTotal: this.manifolds.length,
			manifoldsWithSupplySensorConfigured,
			manifoldsWithValidLiveSupply,
			manifoldsWithFlowSensorConfigured,
			manifoldsWithValidLiveFlow,
			totalFlowSensorConfigured: Boolean(this.totalFlowDp),
			totalFlowSensorQuality: totalFlowEval.quality.status,
			snapshotRestoreStatus: this.snapshotRestoreStatus,
			snapshotInvalidatedCount: this.snapshotInvalidatedCount,
			sensorIssues,
		};

		const payload = {
			schemaVersion: HEATING_CIRCUITS_SNAPSHOT_SCHEMA_VERSION,
			globalConfigSignature: this.globalConfigSignature,
			updatedAt: now,
			hasSnapshot,
			isStableHeating: this.isStableHeating,
			heatingStartTs: this.heatingStartTs,
			heatingElapsedMin: elapsedMin,
			effectiveStabilizeMin: this.effectiveStabilizeMin,
			maxTransitTimeMin: maxTransitRounded,
			lastStableSnapshotTs: publishedSnapshotTs ?? 0,
			supplyTemp: this.lastSupplyTemp,
			wpReturnTemp: this.lastWpReturnTemp,
			stableSupplyTemp: effectiveStableSupply,
			stableWpReturnTemp: hasSnapshot ? this.stableWpReturnTemp : null,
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
			totalFlowQuality: totalFlowEval.quality,
			calculatedTotalFlowLpm,
			calculatedTotalFlowLph,
			methodology: HEURISTIC_METHODOLOGY,
			coverage,
			manifolds: manifoldSummaries,
			circuits: summary,
		};
		writes.push(this.publishStateIfChanged(`${BASE_FOLDER}.circuits_summary_json`, JSON.stringify(payload)));

		await Promise.all(writes);
	}

	/**
	 * Bewertet einen einzelnen Heizkreis heuristisch (Thermik vor Hydraulik).
	 * Empfehlungen dienen als manuelle Orientierungshilfe und ersetzen keine Heizlast-/Hydraulikberechnung.
	 *
	 * @param devToAvg - Abweichung der Rücklauftemperatur zum Mittelwert (K).
	 * @param spread - Spreizung ΔT des Kreises (K).
	 * @param roomDev - Abweichung der Raumtemperatur zur Zieltemperatur (K).
	 * @param targetSpread - Konfigurierte Ziel-Spreizung (K).
	 * @param hasValidHydraulicBasis - True, wenn ein stabiler Snapshot oder aktiver stabiler Heiztakt vorliegt.
	 * @returns Statuscode und heuristische Klartext-Empfehlung.
	 */
	private evaluateCircuit(
		devToAvg: number | null,
		spread: number | null,
		roomDev: number | null,
		targetSpread: number,
		hasValidHydraulicBasis: boolean,
	): { status: CircuitStatusCode; recommendation: string } {
		if (devToAvg === null && roomDev === null) {
			return { status: 'no_data', recommendation: 'Warte auf gültige Messwerte' };
		}

		if (!hasValidHydraulicBasis) {
			if (roomDev !== null) {
				if (roomDev >= 0.5) {
					return {
						status: 'throttle_room_warm',
						recommendation: 'Hinweis (Heuristik): Raum zu warm (Hydraulik wartet auf Heiztakt)',
					};
				}
				if (roomDev <= -0.5) {
					return {
						status: 'open_room_cold',
						recommendation: 'Hinweis (Heuristik): Raum zu kalt (Hydraulik wartet auf Heiztakt)',
					};
				}
				return { status: 'waiting_cycle', recommendation: 'Raum im Ziel – Hydraulik wartet auf Heiztakt' };
			}
			return { status: 'waiting_cycle', recommendation: 'Warte auf stabilen Heiztakt für Hydraulik-Abgleich' };
		}

		if (roomDev !== null) {
			if (roomDev >= 0.5) {
				if (devToAvg !== null && devToAvg >= 0.5) {
					return {
						status: 'throttle_room_warm',
						recommendation: 'Hinweis (Heuristik): Raum zu warm & RL hoch → schrittweise drosseln prüfen',
					};
				}
				return {
					status: 'throttle_room_warm',
					recommendation: 'Hinweis (Heuristik): Raum zu warm → leichtes Drosseln prüfen',
				};
			}
			if (roomDev <= -0.5) {
				if (devToAvg !== null && devToAvg <= -0.5) {
					return {
						status: 'open_room_cold',
						recommendation: 'Hinweis (Heuristik): Raum zu kalt & RL tief → schrittweise öffnen prüfen',
					};
				}
				return {
					status: 'check_curve_cold',
					recommendation: 'Hinweis (Heuristik): Raum zu kalt trotz gutem RL → Heizkurve prüfen',
				};
			}
			if (devToAvg !== null && (devToAvg >= 1.5 || (devToAvg >= 0.8 && spread !== null && spread <= 2.0))) {
				return {
					status: 'warn_shortcircuit',
					recommendation:
						'Hinweis (Heuristik): Raum OK, aber Kurzschluss-Verdacht → leichtes Drosseln prüfen',
				};
			}
			return { status: 'ok', recommendation: 'Thermisch im Ziel (Heuristik)' };
		}

		const lowSpreadLimit = Math.max(0.5, Math.min(2.0, targetSpread - 2.0));
		if (
			devToAvg !== null &&
			(devToAvg >= 1.0 || (devToAvg >= 0.5 && spread !== null && spread <= lowSpreadLimit))
		) {
			return {
				status: 'throttle_shortcircuit',
				recommendation: 'Hinweis (Heuristik): Kurzschluss / RL zu warm → Drosseln prüfen',
			};
		}
		if (
			devToAvg !== null &&
			(devToAvg <= -1.0 || (devToAvg <= -0.5 && spread !== null && spread >= targetSpread + 2.0))
		) {
			return {
				status: 'open_undersupplied',
				recommendation: 'Hinweis (Heuristik): Unterversorgt / RL zu kalt → Öffnen prüfen',
			};
		}
		return { status: 'ok', recommendation: 'Hydraulisch ausgeglichen (Heuristik)' };
	}

	/**
	 * Stellt den zuletzt gespeicherten stabilen Snapshot inkl. Kopf- und Verteilerdaten nach einem Neustart
	 * nur dann wieder her, wenn Schema-Version (`v2`), Alter sowie globale und elementbezogene
	 * Konfigurations-Signaturen (Sensoren, Offsets, Raumziele, Rohrdaten, Bewertungsparameter) übereinstimmen.
	 * Altformate ohne Version oder Signatur werden konservativ verworfen.
	 */
	private async restorePreviousSnapshots(): Promise<void> {
		try {
			const cfg = this.adapter.config as unknown as Record<string, unknown>;
			const maxAgeDays = Math.max(1, toNumber(cfg.hc_snapshot_max_age_days) ?? DEFAULT_SNAPSHOT_MAX_AGE_DAYS);
			const maxAgeMs = maxAgeDays * 86_400_000;

			const [tsState, summaryState] = await Promise.all([
				this.adapter.getStateAsync(`${BASE_FOLDER}.last_stable_snapshot`),
				this.adapter.getStateAsync(`${BASE_FOLDER}.circuits_summary_json`),
			]);

			const tsFromState = toNumber(tsState?.val);
			if (typeof summaryState?.val !== 'string' || summaryState.val.trim() === '') {
				this.snapshotRestoreStatus = tsFromState && tsFromState > 0 ? 'legacy_discarded' : 'none';
				if (this.snapshotRestoreStatus === 'legacy_discarded') {
					this.adapter.log.info(
						'[HeatingCircuits] Unsigned legacy snapshot state found without versioned summary; discarding conservatively until next stable heating cycle.',
					);
				}
				return;
			}

			let parsedSummary: Record<string, unknown> | null = null;
			try {
				const parsed: unknown = JSON.parse(summaryState.val);
				if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
					parsedSummary = parsed as Record<string, unknown>;
				}
			} catch {
				this.snapshotRestoreStatus = 'legacy_discarded';
				this.adapter.log.info(
					'[HeatingCircuits] Corrupted previous snapshot JSON; discarding conservatively until next stable heating cycle.',
				);
				return;
			}

			if (!parsedSummary) {
				this.snapshotRestoreStatus = 'none';
				return;
			}

			// Versioniertes Schema strikt prüfen; Altformate ohne Signatur konservativ verwerfen
			const schemaVersion = toNumber(parsedSummary.schemaVersion);
			if (schemaVersion !== HEATING_CIRCUITS_SNAPSHOT_SCHEMA_VERSION) {
				this.snapshotRestoreStatus = 'legacy_discarded';
				this.snapshotInvalidatedCount = this.circuits.length;
				this.adapter.log.info(
					`[HeatingCircuits] Snapshot schema mismatch (found ${String(parsedSummary.schemaVersion)}, expected v${HEATING_CIRCUITS_SNAPSHOT_SCHEMA_VERSION}); discarding legacy snapshot conservatively.`,
				);
				return;
			}

			const prevTs = toNumber(parsedSummary.lastStableSnapshotTs) ?? tsFromState ?? 0;
			if (!prevTs || prevTs <= 0) {
				this.snapshotRestoreStatus = 'none';
				return;
			}

			const now = Date.now();
			if (prevTs - now > MAX_FUTURE_TIMESTAMP_SKEW_MS || now - prevTs > maxAgeMs) {
				this.snapshotRestoreStatus = 'expired';
				this.snapshotInvalidatedCount = this.circuits.length;
				this.adapter.log.info(
					`[HeatingCircuits] Discarding expired or future-dated snapshot (limit: ${maxAgeDays} day(s)); waiting for next stable heating cycle.`,
				);
				return;
			}

			const prevGlobalSig =
				typeof parsedSummary.globalConfigSignature === 'string' ? parsedSummary.globalConfigSignature : '';
			if (!prevGlobalSig || prevGlobalSig !== this.globalConfigSignature) {
				this.snapshotRestoreStatus = 'invalidated';
				this.snapshotInvalidatedCount = this.circuits.length;
				this.adapter.log.info(
					'[HeatingCircuits] Global hydraulic/evaluation configuration changed (pipe diameter, target spread, stabilize time, or flow config); invalidating previous snapshot.',
				);
				return;
			}

			let restoredManifolds = 0;
			if (Array.isArray(parsedSummary.manifolds)) {
				for (const rawManifold of parsedSummary.manifolds) {
					if (!rawManifold || typeof rawManifold !== 'object') {
						continue;
					}
					const pm = rawManifold as Record<string, unknown>;
					const mKey = normKey(typeof pm.name === 'string' ? pm.name : undefined);
					const mRuntime = mKey ? this.manifoldByKey.get(mKey) : undefined;
					if (!mRuntime) {
						continue;
					}
					if (typeof pm.configSignature !== 'string' || pm.configSignature !== mRuntime.configSignature) {
						this.adapter.log.info(
							`[HeatingCircuits] Manifold '${mRuntime.cfg.name}' configuration changed or unsigned; invalidating previous manifold snapshot.`,
						);
						continue;
					}
					mRuntime.stableSupply = toNumber(pm.stableSupplyTemp);
					mRuntime.stableSupplyDropVsWp = toNumber(pm.stableSupplyDropVsWp);
					restoredManifolds++;
				}
			}

			let restoredCircuits = 0;
			let invalidatedCircuits = 0;
			if (Array.isArray(parsedSummary.circuits)) {
				const byId = new Map<string, Record<string, unknown>>();
				for (const rawCircuit of parsedSummary.circuits) {
					if (rawCircuit && typeof rawCircuit === 'object') {
						const pc = rawCircuit as Record<string, unknown>;
						if (typeof pc.id === 'string') {
							byId.set(pc.id, pc);
						}
					}
				}

				for (const c of this.circuits) {
					const pc = byId.get(c.id);
					if (!pc) {
						continue;
					}
					if (typeof pc.configSignature !== 'string' || pc.configSignature !== c.configSignature) {
						invalidatedCircuits++;
						this.adapter.log.info(
							`[HeatingCircuits] Circuit '${c.cfg.name || c.id}' configuration changed or unsigned (sensor/offset/target/pipe/flow); invalidating previous snapshot.`,
						);
						continue;
					}
					const stableRet = toNumber(pc.stableReturnTemp);
					if (stableRet !== null) {
						c.stableReturn = stableRet;
						c.stableSpread = toNumber(pc.stableSpread);
						c.stableRoom = toNumber(pc.stableRoomTemp);
						restoredCircuits++;
					}
				}
			}

			this.snapshotInvalidatedCount = invalidatedCircuits;

			if (restoredCircuits > 0) {
				this.lastStableSnapshotTs = prevTs;
				this.stableSupplyTemp = toNumber(parsedSummary.stableSupplyTemp);
				this.stableWpReturnTemp = toNumber(parsedSummary.stableWpReturnTemp);
				this.stableTotalFlowLpm = toNumber(parsedSummary.stableTotalFlowLpm);
				this.snapshotRestoreStatus =
					invalidatedCircuits > 0 || restoredCircuits < this.circuits.length ? 'partial' : 'restored';
				this.adapter.log.debug(
					`[HeatingCircuits] Restored v${HEATING_CIRCUITS_SNAPSHOT_SCHEMA_VERSION} snapshot (${restoredCircuits}/${this.circuits.length} circuits, ${restoredManifolds} manifolds).`,
				);
			} else {
				this.lastStableSnapshotTs = 0;
				this.stableSupplyTemp = null;
				this.stableWpReturnTemp = null;
				this.stableTotalFlowLpm = null;
				this.snapshotRestoreStatus = invalidatedCircuits > 0 ? 'invalidated' : 'none';
			}
		} catch {
			// Ignorieren beim allerersten Start
			this.snapshotRestoreStatus = 'none';
		}
	}

	/**
	 * Legt die globalen Datenpunkte unter `Information.18_HeatingCircuits` an.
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
	 * @param m - Laufzeit-Objekt des Verteilers.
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
	 * @param c - Laufzeit-Objekt des Heizkreises.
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
			{
				id: 'recommended_flow_lpm',
				name: 'Heuristic flow guidance',
				type: 'number',
				role: 'value',
				unit: 'l/min',
			},
			{ id: 'water_volume_l', name: 'Circuit water volume', type: 'number', role: 'value', unit: 'l' },
			{ id: 'transit_time_min', name: 'Estimated loop transit time', type: 'number', role: 'value', unit: 'min' },
			{ id: 'flow_velocity_ms', name: 'Estimated flow velocity', type: 'number', role: 'value', unit: 'm/s' },
			{ id: 'expected_arrival_ts', name: 'Expected thermal front arrival', type: 'number', role: 'value.time' },
			{ id: 'status', name: 'Balancing status code', type: 'string', role: 'text' },
			{ id: 'recommendation', name: 'Heuristic balancing recommendation', type: 'string', role: 'text' },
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
