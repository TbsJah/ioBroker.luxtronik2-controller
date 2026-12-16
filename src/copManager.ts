import { getStateAgeMs, hasGoodStateQuality, isStateFresh, processCostData } from './costManager';
import { writeLog } from './logger';
import { STATE_MAPPING, getDpPath } from './stateMapping';
import type { LuxtronikAdapter } from './types';

/** Merker pro Adapter-Instanz (verhindert geteilten Zustand bei Neustarts oder isolierten Tests) */
const initializedAdapters = new WeakSet<LuxtronikAdapter>();
/** Cache für bereits angelegte Datenbank-Objekte pro Adapter-Instanz */
const ensuredObjectsByAdapter = new WeakMap<LuxtronikAdapter, Set<string>>();
/** Entprellungs-Zähler für konsistente Zähler-Resets (3 Polls in Folge kleiner als Referenz) */
const decreaseStreakByAdapter = new WeakMap<LuxtronikAdapter, Map<string, number>>();
/** Zeitfenster-Tracker pro Adapter für abgeleitete Live-Leistung aus Zähler-Deltas */
const livePowerTrackByAdapter = new WeakMap<LuxtronikAdapter, LivePowerTracker>();

const COP_CATEGORIES = ['Total', 'Heating', 'HotWater', 'Cooling'] as const;
const RESET_CONFIRM_POLLS = 3;
const LIVE_SENSOR_MAX_AGE_MS = 300_000;
const LIVE_SENSOR_HARD_CAP_AGE_MS = 900_000;
const DERIVED_MIN_WINDOW_SEC = 5;
const DERIVED_MAX_WINDOW_SEC = 1_800;
const DERIVED_HOLD_MS = 600_000;
const MS_PER_DAY = 86_400_000;

/** Aktuelle Schemaversion der datierten 7-Tage-COP-Historie. */
export const HISTORY_7D_SCHEMA_VERSION = 2;

/** Anzahl Kalendertage des rollierenden 7-Tage-COP-Fensters (heute + 6 Vortage). */
export const HISTORY_7D_WINDOW_DAYS = 7;

/** Interne State-ID des Recovery-Journals für unterbrochene Bucket-/Referenz-Buchungen. */
export const PENDING_TX_JOURNAL_ID = 'hidden.cop_buckets.pending_tx_json';

/** Interne State-ID für den dokumentierten Messbeginn der Adapter-Energiebuckets. */
export const TRACKING_SINCE_STATE_ID = 'hidden.cop_buckets.tracking_since';

/** Öffentliche State-ID für den Messbeginn der Gesamt-JAZ (YYYY-MM-DD oder leer bei unbekanntem Altbestand). */
export const LIFETIME_JAZ_SINCE_STATE_ID = 'Information.16_Efficiency.Live.lifetime_jaz_since';

/** Öffentliche State-ID für den getrennt ausgewiesenen kumulierten Kühl-EER. */
export const LIFETIME_COOLING_EER_STATE_ID = 'Information.16_Efficiency.Live.lifetime_cooling_eer';

/** Unterstützte COP-/EER-Auswertungskategorien. */
export type CopCategory = (typeof COP_CATEGORIES)[number];

/** Klassifikation der Ermittlungsmethode für Live-Leistungswerte. */
export type PowerQualityMethod = 'measured' | 'estimated_meter' | 'estimated_hydraulic' | 'unknown';

/** Fachlicher Kennzahltyp der Live-Effizienz (`cop`, `eer`, `idle` oder `unknown`). */
export type LiveEfficiencyMetricType = 'cop' | 'eer' | 'idle' | 'unknown';

/** Datierter Tagesstützpunkt im 7-Kalendertage-COP-Speicher (Schema v2). */
export interface DatedHistory7dPoint {
	/** Lokales Kalenderdatum im Format `YYYY-MM-DD` */
	date: string;
	/** Absoluter Strom-Bucket-Stand am Tagesbeginn in kWh */
	power: number;
	/** Absoluter Wärme- bzw. Kälte-Bucket-Stand am Tagesbeginn in kWh */
	thermal: number;
}

/** Versionierter 7-Tage-COP-Historienspeicher (Schema v2). */
export interface History7dStoreV2 {
	/** Schemaversion (immer 2 für datierte Tagesstützpunkte) */
	version: 2;
	/** Aufsteigend nach Kalenderdatum sortierte, eindeutige Tagesstützpunkte */
	points: DatedHistory7dPoint[];
	/** Kennzeichnet eine konservative Migration aus dem undatierten Altformat (v1) */
	migratedFromLegacy?: boolean;
	/** Lokales Kalenderdatum der Migration (nur Diagnose) */
	migratedAt?: string;
}

/** Ergebnis beim Parsen, Migrieren und Eingrenzen einer 7-Tage-COP-Historie. */
export interface ParsedHistory7dResult {
	/** Bereinigter und auf das 7-Tage-Kalenderfenster begrenzter Speicher */
	store: History7dStoreV2;
	/** Ob der State wegen Migration, Reparatur oder abgelaufener Stützpunkte neu gespeichert werden muss */
	needsPersist: boolean;
	/** Ob veraltete Stützpunkte außerhalb des 7-Tage-Kalenderfensters entfernt wurden */
	prunedOutOfWindow: boolean;
	/** Ob undatierte Alt-Einträge (v1) konservativ verworfen wurden */
	migratedFromLegacy: boolean;
}

/** Strukturiertes Ergebnis einer aus Zähler-Deltas abgeleiteten Live-Leistung. */
export interface DerivedPowerMeasurement {
	/** Abgeleitete Leistung in Watt oder null */
	watts: number | null;
	/** Echtes Messfenster zwischen den zwei Zählerimpulsen in Sekunden oder null */
	windowSec: number | null;
	/** Tatsächliches Alter der letzten Impulsableitung in Sekunden oder null */
	ageSec: number | null;
	/** Zeitstempel der letzten Impulsableitung in Unix-Millisekunden oder null */
	derivedAt: number | null;
}

/** Qualitäts- und Herkunftsmetadaten eines Live-Leistungskanals für `live_quality_json`. */
export interface PowerQualityInfo {
	/** Bezeichner der genutzten Datenquelle (z. B. `external_power_dp`, `energy_meter_delta`) */
	source: string;
	/** Ermittlungsmethode (`measured`, `estimated_meter`, `estimated_hydraulic`, `unknown`) */
	method: PowerQualityMethod;
	/** Explizite physikalische Einheit (immer `'W'`) */
	unit: 'W';
	/** Messfensterdauer bei Zählerableitung in Sekunden oder null */
	windowSec: number | null;
	/** Tatsächliches Alter des Messwerts bzw. der Ableitung in Sekunden oder null */
	ageSec: number | null;
	/** Ob die Quelle als belastbare Messung oder gültige Schätzung vorliegt */
	reliable: boolean;
	/** Optionaler Unix-Zeitstempel der letzten Impulsableitung in ms */
	derivedAt?: number | null;
}

/** Interner Kanal-Tracker für abgeleitete Zählerleistung. */
interface DerivedPowerChannel {
	/** Zeitstempel des letzten erkannten Zählerimpulses in ms */
	lastImpulseTs: number;
	/** Zuletzt abgeleitete Leistung in Watt oder null */
	derivedW: number | null;
	/** Zeitstempel der letzten abgeleiteten Leistung in ms */
	derivedTs: number;
	/** Dauer des letzten Impuls-Messfensters in Sekunden */
	windowSec: number;
}

/** Instanzbezogener Laufzeit-Tracker für abgeleitete elektrische und thermische Leistung. */
interface LivePowerTracker {
	/** Zuletzt gesehener Betriebszustand (`WP_BZ_akt`) */
	lastBzVal: string;
	/** Ob der Verdichter/ZWE im vorherigen Poll lief */
	wasRunning: boolean;
	/** Kanal-Tracker für elektrische Zählerleistung */
	elec: DerivedPowerChannel;
	/** Kanal-Tracker für thermische Zählerleistung */
	thermal: DerivedPowerChannel;
}

/** Einheitlicher Telemetrie-Snapshot eines Polls für Takt-Erkennung und Live-Auswertung. */
interface LiveTelemetrySnapshot {
	/** Ob Verdichter 1 aktiv ist */
	vd1: boolean;
	/** Ob Zusatzwärmeerzeuger 1 aktiv ist */
	zw1: boolean;
	/** Ob mindestens einer der Verdichter-/ZWE-Eingänge qualitativ und zeitlich gültig vorlag */
	compressorStateKnown: boolean;
	/** Ob Verdichter oder ZWE aktiv läuft (nur true bei bekanntem Zustand) */
	isRunning: boolean;
	/** Ob die Anlage im Abtaubetrieb (`WP_BZ_akt === '4'`) ist */
	isDefrost: boolean;
	/** Ob die Anlage im Kühlbetrieb (`WP_BZ_akt === '7'`) ist */
	isCooling: boolean;
	/** Gelesener State `current_heat_output` */
	heatOutState: ioBroker.State | null | undefined;
	/** Gelesener State `current_power_consumption` */
	powerOutState: ioBroker.State | null | undefined;
	/** Gelesener State `heat_amount_flow_rate` */
	flowRateState: ioBroker.State | null | undefined;
	/** Gelesener State `spreizung_vorlauf_ruecklauf` */
	spreadState: ioBroker.State | null | undefined;
	/** Gelesener State `temperature_supply` */
	supplyState: ioBroker.State | null | undefined;
	/** Gelesener State `temperature_return` */
	returnState: ioBroker.State | null | undefined;
}

/** Rein lesend geplantes Zählerdelta samt Referenz-Fortschreibung. */
interface MeterDeltaPlan {
	/** Interne Referenz-State-ID */
	id: string;
	/** Ermitteltes positives Energie-Delta in kWh */
	delta: number;
	/** Ob der Referenzzähler fortgeschrieben werden soll */
	shouldCommitRef: boolean;
	/** Neuer Referenzzählerstand oder null */
	nextRef: number | null;
	/** Bisheriger Referenzzählerstand oder null */
	prevRef: number | null;
	/** Ob ein nachhaltiger Zähler-Reset bestätigt wurde */
	resetConfirmed: boolean;
	/** Neuer Entprellungszähler für Rücksprünge */
	nextDecreaseStreak: number;
}

/** Geplante Energie-Buchung für eine COP-Kategorie. */
interface BucketBooking {
	/** Zielkategorie (`Total`, `Heating`, `HotWater`, `Cooling`) */
	category: CopCategory;
	/** Zuzubuchende elektrische Energie in kWh */
	deltaPower: number;
	/** Zuzubuchende thermische/Kälte-Energie in kWh */
	deltaThermal: number;
}

/** Einzelner geplanter oder bereits ausgeführter State-Write im Recovery-Journal. */
interface JournalWriteEntry {
	/** State-ID des geschriebenen Buckets oder Referenzzählers */
	id: string;
	/** Wert vor Beginn der Transaktion (für Rollback) */
	prevVal: ioBroker.StateValue;
	/** Zielwert der Transaktion (zur Erkennung bereits vollständig geschriebener Commits) */
	nextVal: ioBroker.StateValue;
}

/** Persistentes Recovery-Journal zur Absicherung gegen Prozessabbruch oder unvollständigen Rollback. */
interface PendingBookingJournal {
	/** Schemaversion des Recovery-Journals */
	version: 1;
	/** Startzeitpunkt der Buchung in Unix-Millisekunden */
	startedAt: number;
	/** Status des Journals (`pending` oder `rollback_incomplete`) */
	status: 'pending' | 'rollback_incomplete';
	/** Alle zu sichernden Schreibvorgänge inkl. Vorher- und Zielwert */
	entries: JournalWriteEntry[];
}

/**
 * Erstellt einen leeren Kanal-Tracker für abgeleitete Zählerleistung.
 *
 * @param anchorTs - Optionaler Startanker-Zeitstempel in ms (`0` = kein Anker).
 * @returns Initialisierter Kanal-Tracker.
 */
function createEmptyDerivedChannel(anchorTs = 0): DerivedPowerChannel {
	return {
		lastImpulseTs: anchorTs,
		derivedW: null,
		derivedTs: 0,
		windowSec: 0,
	};
}

/**
 * Erzeugt ein leeres Messergebnis für abgeleitete Zählerleistung.
 *
 * @returns Leeres `DerivedPowerMeasurement`-Objekt.
 */
function createEmptyDerivedMeasurement(): DerivedPowerMeasurement {
	return {
		watts: null,
		windowSec: null,
		ageSec: null,
		derivedAt: null,
	};
}

/**
 * Liefert den Objekt-Cache für eine Adapter-Instanz.
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @returns Set der bereits angelegten Objekt-IDs.
 */
function getEnsuredObjects(adapter: LuxtronikAdapter): Set<string> {
	let set = ensuredObjectsByAdapter.get(adapter);
	if (!set) {
		set = new Set<string>();
		ensuredObjectsByAdapter.set(adapter, set);
	}
	return set;
}

/**
 * Liefert die Map der Reset-Entprellungszähler für eine Adapter-Instanz.
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @returns Map von Tracker-ID zu Anzahl aufeinanderfolgender Rücksprünge.
 */
function getDecreaseStreakMap(adapter: LuxtronikAdapter): Map<string, number> {
	let map = decreaseStreakByAdapter.get(adapter);
	if (!map) {
		map = new Map<string, number>();
		decreaseStreakByAdapter.set(adapter, map);
	}
	return map;
}

/**
 * Formatiert einen Unix-Zeitstempel als lokales Kalenderdatum im Format `YYYY-MM-DD`.
 *
 * @param nowMs - Referenzzeitpunkt in Unix-Millisekunden.
 * @returns Lokales Kalenderdatum (`YYYY-MM-DD`).
 */
export function formatLocalCalendarDate(nowMs: number = Date.now()): string {
	const dt = new Date(nowMs);
	const y = dt.getFullYear();
	const m = String(dt.getMonth() + 1).padStart(2, '0');
	const d = String(dt.getDate()).padStart(2, '0');
	return `${y}-${m}-${d}`;
}

/**
 * Validiert einen `YYYY-MM-DD`-Datumsstring strikt gegen reale Kalenderdaten (inkl. Schaltjahren)
 * und liefert die UTC-Mitternachts-Millisekunden für DST-freie Tagesdifferenzberechnungen.
 *
 * @param dateStr - Zu prüfender Datumsstring.
 * @returns UTC-Mitternacht in Millisekunden oder null bei ungültigem Datum.
 */
function parseCalendarDateUtcMs(dateStr: unknown): number | null {
	if (typeof dateStr !== 'string') {
		return null;
	}
	const trimmed = dateStr.trim();
	const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
	if (!match) {
		return null;
	}
	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	if (year < 1970 || year > 2099 || month < 1 || month > 12 || day < 1 || day > 31) {
		return null;
	}
	const utcMs = Date.UTC(year, month - 1, day);
	const check = new Date(utcMs);
	if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
		return null;
	}
	return utcMs;
}

/**
 * Berechnet die exakte Kalendertagesdifferenz (`newerDate - olderDate`) ohne Sommerzeit-Verschiebung.
 *
 * @param olderDate - Älteres Kalenderdatum (`YYYY-MM-DD`).
 * @param newerDate - Referenzdatum (`YYYY-MM-DD`).
 * @returns Ganzzahlige Kalendertage Differenz oder null bei ungültigen Daten.
 */
function diffCalendarDays(olderDate: string, newerDate: string): number | null {
	const olderMs = parseCalendarDateUtcMs(olderDate);
	const newerMs = parseCalendarDateUtcMs(newerDate);
	if (olderMs === null || newerMs === null) {
		return null;
	}
	return Math.round((newerMs - olderMs) / MS_PER_DAY);
}

/**
 * Filtert und sortiert datierte Tagesstützpunkte strikt auf das rollierende 7-Kalendertage-Fenster
 * (`0 <= diff < HISTORY_7D_WINDOW_DAYS`, d. h. `currentDate` und die 6 vorangehenden Kalendertage).
 *
 * @param points - Liste datierter Tagesstützpunkte.
 * @param currentDate - Aktuelles lokales Kalenderdatum (`YYYY-MM-DD`).
 * @returns Gefilterte, deduplizierte und aufsteigend sortierte Stützpunkte sowie Änderungsflag.
 */
export function pruneHistory7dToCalendarWindow(
	points: ReadonlyArray<DatedHistory7dPoint>,
	currentDate: string,
): { points: DatedHistory7dPoint[]; pruned: boolean } {
	const byDate = new Map<string, DatedHistory7dPoint>();
	let pruned = false;

	for (const pt of points) {
		const diff = diffCalendarDays(pt.date, currentDate);
		if (diff === null || diff < 0 || diff >= HISTORY_7D_WINDOW_DAYS) {
			pruned = true;
			continue;
		}
		// Bei doppeltem Datum den frühesten gültigen Tagesanfangs-Stützpunkt beibehalten
		if (!byDate.has(pt.date)) {
			byDate.set(pt.date, { date: pt.date, power: pt.power, thermal: pt.thermal });
		} else {
			pruned = true;
		}
	}

	const sorted = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
	return { points: sorted, pruned };
}

/**
 * Parst, validiert, migriert und begrenzt die 7-Tage-COP-Historie auf echte Kalendertage (Schema v2).
 * - Erkennt sowohl Schema v2 (`{ version: 2, points: [...] }`) als auch Altformat v1 (undatiertes Array).
 * - Weist undatierten Alt-Einträgen niemals erfundene Vergangenheitsdaten zu (konservative Migration).
 * - Entfernt Stützpunkte außerhalb des 7-Kalendertage-Fensters (z. B. nach mehrwöchigen Pausen).
 *
 * @param rawVal - Gespeicherter State-Wert aus `hidden.cop_buckets.<cat>_history_7d`.
 * @param historyId - Die State-ID für aussagekräftige Logmeldungen.
 * @param currentDate - Aktuelles lokales Kalenderdatum (`YYYY-MM-DD`).
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @returns Bereinigter v2-Speicher samt Migrations- und Persistenzflags.
 */
export function parseHistory7dStore(
	rawVal: unknown,
	historyId: string,
	currentDate: string,
	adapter: LuxtronikAdapter,
): ParsedHistory7dResult {
	if (rawVal === null || rawVal === undefined || rawVal === '') {
		return {
			store: { version: HISTORY_7D_SCHEMA_VERSION, points: [] },
			needsPersist: false,
			prunedOutOfWindow: false,
			migratedFromLegacy: false,
		};
	}

	if (typeof rawVal !== 'string') {
		writeLog(
			`[COP] Corrupted 7d history in '${historyId}' (non-string value). Resetting to dated schema v2.`,
			'warn',
			adapter,
		);
		return {
			store: { version: HISTORY_7D_SCHEMA_VERSION, points: [] },
			needsPersist: true,
			prunedOutOfWindow: false,
			migratedFromLegacy: false,
		};
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(rawVal);
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(
			`[COP] Invalid JSON in 7d history '${historyId}' (${msg}). Resetting to dated schema v2.`,
			'warn',
			adapter,
		);
		return {
			store: { version: HISTORY_7D_SCHEMA_VERSION, points: [] },
			needsPersist: true,
			prunedOutOfWindow: false,
			migratedFromLegacy: false,
		};
	}

	const rawPoints: DatedHistory7dPoint[] = [];
	let needsPersist = false;
	let migratedFromLegacy = false;
	let droppedInvalid = false;

	const extractDatedPoint = (item: unknown): DatedHistory7dPoint | null => {
		if (!item || typeof item !== 'object' || Array.isArray(item)) {
			return null;
		}
		const rec = item as Record<string, unknown>;
		if (
			typeof rec.date === 'string' &&
			parseCalendarDateUtcMs(rec.date) !== null &&
			typeof rec.power === 'number' &&
			Number.isFinite(rec.power) &&
			rec.power >= 0 &&
			typeof rec.thermal === 'number' &&
			Number.isFinite(rec.thermal) &&
			rec.thermal >= 0
		) {
			return {
				date: rec.date.trim(),
				power: rec.power,
				thermal: rec.thermal,
			};
		}
		return null;
	};

	if (Array.isArray(parsed)) {
		// Altformat v1: Array ohne Datumsangaben -> konservativ migrieren, KEINE erfundenen Tage zuweisen
		let undatedCount = 0;
		for (const item of parsed) {
			const dated = extractDatedPoint(item);
			if (dated) {
				rawPoints.push(dated);
			} else if (
				item &&
				typeof item === 'object' &&
				!Array.isArray(item) &&
				typeof (item as Record<string, unknown>).power === 'number' &&
				typeof (item as Record<string, unknown>).thermal === 'number'
			) {
				undatedCount++;
			} else {
				droppedInvalid = true;
			}
		}

		needsPersist = true;
		if (undatedCount > 0) {
			migratedFromLegacy = true;
			writeLog(
				`[COP] Conservatively migrated ${undatedCount} undated legacy 7d history entry/entries in '${historyId}' to dated schema v2 without inventing dates.`,
				'info',
				adapter,
			);
		} else if (droppedInvalid) {
			writeLog(`[COP] Removed malformed entries from 7d history '${historyId}'.`, 'warn', adapter);
		}
	} else if (parsed && typeof parsed === 'object') {
		const obj = parsed as Record<string, unknown>;
		if (obj.version === HISTORY_7D_SCHEMA_VERSION && Array.isArray(obj.points)) {
			for (const item of obj.points) {
				const dated = extractDatedPoint(item);
				if (dated) {
					rawPoints.push(dated);
				} else {
					droppedInvalid = true;
				}
			}
			if (droppedInvalid) {
				needsPersist = true;
				writeLog(`[COP] Removed malformed dated entries from 7d history '${historyId}'.`, 'warn', adapter);
			}
		} else {
			writeLog(
				`[COP] Corrupted 7d history in '${historyId}' (unsupported object structure). Resetting to dated schema v2.`,
				'warn',
				adapter,
			);
			return {
				store: { version: HISTORY_7D_SCHEMA_VERSION, points: [] },
				needsPersist: true,
				prunedOutOfWindow: false,
				migratedFromLegacy: false,
			};
		}
	} else {
		writeLog(
			`[COP] Corrupted 7d history in '${historyId}' (expected v2 object or array, got ${parsed === null ? 'null' : typeof parsed}). Resetting.`,
			'warn',
			adapter,
		);
		return {
			store: { version: HISTORY_7D_SCHEMA_VERSION, points: [] },
			needsPersist: true,
			prunedOutOfWindow: false,
			migratedFromLegacy: false,
		};
	}

	const { points: prunedPoints, pruned } = pruneHistory7dToCalendarWindow(rawPoints, currentDate);
	if (pruned) {
		needsPersist = true;
	}

	const store: History7dStoreV2 = {
		version: HISTORY_7D_SCHEMA_VERSION,
		points: prunedPoints,
		...(migratedFromLegacy ? { migratedFromLegacy: true, migratedAt: currentDate } : {}),
	};

	return {
		store,
		needsPersist,
		prunedOutOfWindow: pruned,
		migratedFromLegacy,
	};
}

/**
 * Ermittelt die zulässige Frischegrenze für Live-Leistungssensoren in Millisekunden (5 bis 15 Minuten).
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @returns Maximales Messwertalter in ms.
 */
function getLiveSensorMaxAgeMs(adapter: LuxtronikAdapter): number {
	const rawInterval = (adapter.config as unknown as Record<string, unknown>).interval;
	const intervalSec =
		typeof rawInterval === 'number' && Number.isFinite(rawInterval) && rawInterval > 0 ? rawInterval : 45;
	return Math.min(LIVE_SENSOR_HARD_CAP_AGE_MS, Math.max(LIVE_SENSOR_MAX_AGE_MS, Math.round(intervalSec * 3 * 1000)));
}

/**
 * Extrahiert eine gültige, endliche Zahl (auch negativ, z. B. für Spreizung im Kühlbetrieb)
 * nach gemeinsamer Qualitätsprüfung (`q === 0` oder nicht gesetzt).
 *
 * @param state - Der gelesene ioBroker-State.
 * @returns Endliche Zahl oder null.
 */
function readFiniteNumber(state: ioBroker.State | null | undefined): number | null {
	if (!state || !hasGoodStateQuality(state) || state.val === null || state.val === undefined || state.val === '') {
		return null;
	}
	if (typeof state.val === 'number') {
		return Number.isFinite(state.val) ? state.val : null;
	}
	if (typeof state.val === 'string') {
		const trimmed = state.val.trim();
		if (!/^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(trimmed)) {
			return null;
		}
		const parsed = Number(trimmed.replace(',', '.'));
		return Number.isFinite(parsed) ? parsed : null;
	}
	return null;
}

/**
 * Extrahiert einen gültigen, nicht-negativen Zählerstand aus einem State oder liefert null bei Ausfall/Ungültigkeit.
 *
 * @param state - Der gelesene ioBroker-State.
 * @returns Endliche nicht-negative Zahl oder null.
 */
function readFiniteMeter(state: ioBroker.State | null | undefined): number | null {
	const num = readFiniteNumber(state);
	return num !== null && num >= 0 ? num : null;
}

/**
 * Extrahiert eine frische, qualitativ gültige endliche Zahl (inkl. Altersprüfung für Live-Auswertungen).
 *
 * @param state - Der gelesene ioBroker-State.
 * @param nowMs - Aktueller Zeitstempel in ms.
 * @param maxAgeMs - Maximal zulässiges Messwertalter in ms.
 * @returns Frische endliche Zahl oder null.
 */
function readFreshFiniteNumber(
	state: ioBroker.State | null | undefined,
	nowMs: number,
	maxAgeMs: number,
): number | null {
	if (!isStateFresh(state, maxAgeMs, nowMs)) {
		return null;
	}
	return readFiniteNumber(state);
}

/**
 * Extrahiert einen frischen, qualitativ gültigen nicht-negativen Wert (inkl. Altersprüfung für Live-Auswertungen).
 *
 * @param state - Der gelesene ioBroker-State.
 * @param nowMs - Aktueller Zeitstempel in ms.
 * @param maxAgeMs - Maximal zulässiges Messwertalter in ms.
 * @returns Frische nicht-negative Zahl oder null.
 */
function readFreshFiniteMeter(
	state: ioBroker.State | null | undefined,
	nowMs: number,
	maxAgeMs: number,
): number | null {
	const num = readFreshFiniteNumber(state, nowMs, maxAgeMs);
	return num !== null && num >= 0 ? num : null;
}

/**
 * Liest einen booleschen Betriebszustand (`VD1out`/`ZW1out`) mit Qualitäts- und Frischeprüfung.
 * Liefert null, wenn der State fehlt, fehlerhaft (`q !== 0`), veraltet oder nicht boolesch ist.
 *
 * @param state - Der gelesene ioBroker-State.
 * @param nowMs - Aktueller Zeitstempel in ms.
 * @param maxAgeMs - Maximal zulässiges Alter in ms.
 * @returns `true`, `false` oder `null` bei unbekanntem/ungültigem Zustand.
 */
function readReliableBooleanState(
	state: ioBroker.State | null | undefined,
	nowMs: number,
	maxAgeMs: number,
): boolean | null {
	if (
		!state ||
		state.val === null ||
		state.val === undefined ||
		!hasGoodStateQuality(state) ||
		!isStateFresh(state, maxAgeMs, nowMs)
	) {
		return null;
	}
	if (state.val === true || state.val === 1) {
		return true;
	}
	if (state.val === false || state.val === 0) {
		return false;
	}
	if (typeof state.val === 'string') {
		const norm = state.val.trim().toLowerCase();
		if (norm === 'true' || norm === '1') {
			return true;
		}
		if (norm === 'false' || norm === '0') {
			return false;
		}
	}
	return null;
}

/**
 * Liefert die definierte Einheit eines Schlüssels aus `STATE_MAPPING` (Standard `'W'`).
 *
 * @param mappingKey - Der Schlüssel im `STATE_MAPPING`.
 * @returns Einheit aus dem Mapping oder `'W'`.
 */
function getMappedUnit(mappingKey: string): string {
	if (!Object.prototype.hasOwnProperty.call(STATE_MAPPING, mappingKey)) {
		return 'W';
	}
	const entry = (STATE_MAPPING as Record<string, { unit?: string }>)[mappingKey];
	return typeof entry?.unit === 'string' && entry.unit.trim() !== '' ? entry.unit.trim() : 'W';
}

/**
 * Liest einen gemappten Adapter-State sicher aus (ignoriert unbekannte oder deaktivierte Schlüssel).
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @param mappingKey - Der Schlüssel im `STATE_MAPPING`.
 * @returns Der gelesene State oder null.
 */
async function getMappedStateSafe(
	adapter: LuxtronikAdapter,
	mappingKey: string,
): Promise<ioBroker.State | null | undefined> {
	if (!Object.prototype.hasOwnProperty.call(STATE_MAPPING, mappingKey)) {
		return null;
	}
	try {
		const path = getDpPath(mappingKey);
		if (!path) {
			return null;
		}
		return await adapter.getStateAsync(path);
	} catch {
		return null;
	}
}

/**
 * Liest einen externen State fehlertolerant aus (wirft bei Verbindungs-/DB-Fehlern keinen Abbruch).
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @param oid - Vollständige ioBroker-Objekt-ID.
 * @param label - Beschreibung für Logmeldungen.
 * @returns Der gelesene State oder null.
 */
async function getForeignStateSafe(
	adapter: LuxtronikAdapter,
	oid: string,
	label: string,
): Promise<ioBroker.State | null | undefined> {
	const cleanOid = oid.trim();
	if (!cleanOid) {
		return null;
	}
	try {
		return await adapter.getForeignStateAsync(cleanOid);
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`[COP] Optional external sensor '${label}' (${cleanOid}) failed: ${msg}`, 'warn', adapter);
		return null;
	}
}

/**
 * Normiert eine Leistungsangabe anhand einer expliziten Einheit (`'W'` oder `'kW'`) auf ganze Watt.
 * Verwendet bewusst keine Betragsheuristik.
 *
 * @param raw - Der Rohwert.
 * @param unit - Explizite Einheit (`'W'` oder `'kW'`).
 * @returns Leistung in Watt oder null.
 */
function normalizeToWatts(raw: number | null, unit: string): number | null {
	if (raw === null || !Number.isFinite(raw) || raw < 0) {
		return null;
	}
	if (raw === 0) {
		return 0;
	}
	if (unit.trim().toLowerCase() === 'kw') {
		return Math.round(raw * 1000);
	}
	return Math.round(raw);
}

/**
 * Prüft einen internen oder externen Live-Leistungs-State einheitlich auf Qualitätskennzeichen (`q`)
 * und Frische (`ts <= maxAgeMs`) und normiert ihn gemäß der angegebenen Einheit auf Watt.
 *
 * @param state - Der gelesene ioBroker-State.
 * @param unit - Explizite Einheit (`'W'` oder `'kW'`).
 * @param nowMs - Aktueller Zeitstempel in ms.
 * @param maxAgeMs - Maximal zulässiges Messwertalter in ms.
 * @param label - Sensor-Bezeichnung für Debug-Logs.
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @returns Validierte Leistung in Watt (oder null bei schlechter Qualität/Veraltung) sowie Alter in Sekunden.
 */
function readReliableLivePowerW(
	state: ioBroker.State | null | undefined,
	unit: string,
	nowMs: number,
	maxAgeMs: number,
	label: string,
	adapter: LuxtronikAdapter,
): { watts: number | null; ageSec: number | null } {
	if (!state) {
		return { watts: null, ageSec: null };
	}

	const ageMs = getStateAgeMs(state, nowMs);
	const ageSec = ageMs !== null ? Math.round(ageMs / 1000) : null;

	if (!hasGoodStateQuality(state)) {
		writeLog(
			`[COP] Ignoring live power sensor '${label}' due to bad quality flag q=${String(state.q)}.`,
			'debug',
			adapter,
		);
		return { watts: null, ageSec };
	}

	if (!isStateFresh(state, maxAgeMs, nowMs)) {
		writeLog(
			`[COP] Ignoring stale live power sensor '${label}' (age ${String(ageSec)}s > ${Math.round(maxAgeMs / 1000)}s).`,
			'debug',
			adapter,
		);
		return { watts: null, ageSec };
	}

	const watts = normalizeToWatts(readFiniteMeter(state), unit);
	return { watts, ageSec };
}

/**
 * Liest einen optionalen externen Live-Leistungssensor und prüft Verfügbarkeit, Qualitätsflag (`q`) und Alter (`ts`).
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @param oid - Vollständige Objekt-ID des externen Sensors.
 * @param unit - Konfigurierte Einheit (`'W'` oder `'kW'`).
 * @param nowMs - Aktueller Zeitstempel in ms.
 * @param maxAgeMs - Maximal zulässiges Messwertalter in ms.
 * @returns Leistung in Watt (oder null bei Fehler/schlechter Qualität/Veraltung) sowie Messwertalter in Sekunden.
 */
async function readReliableExternalPowerW(
	adapter: LuxtronikAdapter,
	oid: string,
	unit: string,
	nowMs: number,
	maxAgeMs: number,
): Promise<{ watts: number | null; ageSec: number | null }> {
	const cleanOid = oid.trim();
	if (!cleanOid) {
		return { watts: null, ageSec: null };
	}

	const extState = await getForeignStateSafe(adapter, cleanOid, 'pv_wp_power_dp');
	return readReliableLivePowerW(extState, unit, nowMs, maxAgeMs, cleanOid, adapter);
}

/**
 * Liest alle für Live-Leistung und Takt-Erkennung nötigen Adapter-States einmalig als konsistenten Snapshot.
 * Kennzeichnet explizit, ob gültige Verdichter-/ZWE-Zustände vorliegen (`compressorStateKnown`).
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @param bzVal - Der aktuelle Betriebszustand als String.
 * @param nowMs - Aktueller Zeitstempel in ms.
 * @returns Einheitlicher Telemetrie-Snapshot.
 */
async function readLiveTelemetrySnapshot(
	adapter: LuxtronikAdapter,
	bzVal: string,
	nowMs: number,
): Promise<LiveTelemetrySnapshot> {
	const liveMaxAgeMs = getLiveSensorMaxAgeMs(adapter);
	const [vd1State, zw1State, heatOutState, powerOutState, flowRateState, spreadState, supplyState, returnState] =
		await Promise.all([
			getMappedStateSafe(adapter, 'VD1out'),
			getMappedStateSafe(adapter, 'ZW1out'),
			getMappedStateSafe(adapter, 'current_heat_output'),
			getMappedStateSafe(adapter, 'current_power_consumption'),
			getMappedStateSafe(adapter, 'heat_amount_flow_rate'),
			getMappedStateSafe(adapter, 'spreizung_vorlauf_ruecklauf'),
			getMappedStateSafe(adapter, 'temperature_supply'),
			getMappedStateSafe(adapter, 'temperature_return'),
		]);

	const vd1Opt = readReliableBooleanState(vd1State, nowMs, liveMaxAgeMs);
	const zw1Opt = readReliableBooleanState(zw1State, nowMs, liveMaxAgeMs);
	const compressorStateKnown = vd1Opt !== null || zw1Opt !== null;
	const vd1 = vd1Opt === true;
	const zw1 = zw1Opt === true;

	return {
		vd1,
		zw1,
		compressorStateKnown,
		isRunning: compressorStateKnown && (vd1 || zw1),
		isDefrost: bzVal === '4',
		isCooling: bzVal === '7',
		heatOutState,
		powerOutState,
		flowRateState,
		spreadState,
		supplyState,
		returnState,
	};
}

/**
 * Aktualisiert einen Kanal für abgeleitete Zählerleistung über das echte Zeitfenster zwischen Impulsen
 * und liefert neben der geschätzten Leistung sowohl Fensterdauer (`windowSec`) als auch das echte Alter (`ageSec`).
 *
 * @param channel - Der Kanal-Tracker.
 * @param deltaKwh - Gebuchtes Energie-Delta dieses Polls in kWh.
 * @param nowMs - Aktueller Zeitstempel in ms.
 * @param minW - Plausible Untergrenze in Watt.
 * @param maxW - Plausible Obergrenze in Watt.
 * @returns Aktuell gültige geschätzte Leistung, Messfensterdauer und echtes Ableitungsalter.
 */
function updateDerivedPowerChannel(
	channel: DerivedPowerChannel,
	deltaKwh: number,
	nowMs: number,
	minW: number,
	maxW: number,
): DerivedPowerMeasurement {
	if (deltaKwh > 0) {
		if (channel.lastImpulseTs > 0) {
			const elapsedSec = (nowMs - channel.lastImpulseTs) / 1000;
			if (elapsedSec >= DERIVED_MIN_WINDOW_SEC && elapsedSec <= DERIVED_MAX_WINDOW_SEC) {
				const avgW = (deltaKwh * 3_600_000) / elapsedSec;
				if (Number.isFinite(avgW) && avgW >= minW && avgW <= maxW) {
					channel.derivedW = Math.round(avgW);
					channel.derivedTs = nowMs;
					channel.windowSec = Math.round(elapsedSec);
				}
			}
		}
		channel.lastImpulseTs = nowMs;
	}

	const ageMs = channel.derivedTs > 0 ? Math.max(0, nowMs - channel.derivedTs) : null;
	const isFresh = channel.derivedW !== null && ageMs !== null && ageMs <= DERIVED_HOLD_MS;
	if (!isFresh) {
		return createEmptyDerivedMeasurement();
	}

	return {
		watts: channel.derivedW,
		windowSec: channel.windowSec,
		ageSec: Math.round((ageMs ?? 0) / 1000),
		derivedAt: channel.derivedTs,
	};
}

/**
 * Ermittelt das maximale Alter in Sekunden über mehrere verwendete Sensor-States (für abgeleitete/hydraulische Werte).
 *
 * @param states - Liste beteiligter ioBroker-States.
 * @param nowMs - Aktueller Zeitstempel in ms.
 * @returns Maximales Alter in Sekunden oder null, wenn keine Zeitstempel vorliegen.
 */
function getMaxStatesAgeSec(states: ReadonlyArray<ioBroker.State | null | undefined>, nowMs: number): number | null {
	let maxAgeMs: number | null = null;
	for (const st of states) {
		const ageMs = getStateAgeMs(st, nowMs);
		if (ageMs !== null) {
			maxAgeMs = maxAgeMs === null ? ageMs : Math.max(maxAgeMs, ageMs);
		}
	}
	return maxAgeMs !== null ? Math.max(0, Math.round(maxAgeMs / 1000)) : null;
}

/**
 * Stellt einmalig pro Adapter-Laufzeit sicher, dass ein internes COP-Objekt existiert.
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @param id - Die Objekt-ID.
 * @param obj - Die Objekt-Definition.
 */
async function ensureCopObject(adapter: LuxtronikAdapter, id: string, obj: ioBroker.SettableObject): Promise<void> {
	const ensured = getEnsuredObjects(adapter);
	if (ensured.has(id)) {
		return;
	}
	await adapter.setObjectNotExistsAsync(id, obj);
	ensured.add(id);
}

/**
 * Legt die Live-Kontroll-States unter `Information.16_Efficiency.Live` an.
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 */
async function ensureLiveEfficiencyObjects(adapter: LuxtronikAdapter): Promise<void> {
	await ensureCopObject(adapter, 'Information.16_Efficiency.Live', {
		type: 'channel',
		common: { name: 'Live Efficiency & Power' },
		native: {},
	});

	const numericDefs: { id: string; name: ioBroker.StringOrTranslated; unit: string; role: string }[] = [
		{
			id: 'Information.16_Efficiency.Live.live_thermal_power',
			name: { en: 'Current Thermal Power', de: 'Thermische Leistung aktuell' },
			unit: 'W',
			role: 'value.power',
		},
		{
			id: 'Information.16_Efficiency.Live.live_electrical_power',
			name: { en: 'Current Electrical Power', de: 'Elektrische Leistung aktuell' },
			unit: 'W',
			role: 'value.power',
		},
		{
			id: 'Information.16_Efficiency.Live.live_cop',
			name: { en: 'Current Live COP / EER', de: 'COP / EER aktuell' },
			unit: '',
			role: 'value',
		},
		{
			id: 'Information.16_Efficiency.Live.lifetime_jaz',
			name: { en: 'Overall JAZ (Heating + DHW, synchronized)', de: 'Gesamt-JAZ (Heizen + WW, synchronisiert)' },
			unit: '',
			role: 'value',
		},
		{
			id: LIFETIME_COOLING_EER_STATE_ID,
			name: { en: 'Overall Cooling EER (synchronized)', de: 'Gesamt-Kühl-EER (synchronisiert)' },
			unit: '',
			role: 'value',
		},
	];

	for (const d of numericDefs) {
		await ensureCopObject(adapter, d.id, {
			type: 'state',
			common: {
				name: d.name,
				type: 'number',
				role: d.role,
				unit: d.unit,
				read: true,
				write: false,
			},
			native: {},
		});
		adapter.createdStates.add(d.id);
	}

	await ensureCopObject(adapter, LIFETIME_JAZ_SINCE_STATE_ID, {
		type: 'state',
		common: {
			name: { en: 'Overall JAZ Measurement Start', de: 'Messbeginn Gesamt-JAZ' },
			type: 'string',
			role: 'date',
			read: true,
			write: false,
		},
		native: {},
	});
	adapter.createdStates.add(LIFETIME_JAZ_SINCE_STATE_ID);

	const qualityId = 'Information.16_Efficiency.Live.live_quality_json';
	await ensureCopObject(adapter, qualityId, {
		type: 'state',
		common: {
			name: { en: 'Live Power Source Quality', de: 'Quellenqualität Live-Leistung' },
			type: 'string',
			role: 'json',
			read: true,
			write: false,
		},
		native: {},
	});
	adapter.createdStates.add(qualityId);
}

/**
 * Stellt sicher, dass der Messbeginn (`hidden.cop_buckets.tracking_since`) dokumentiert ist,
 * ohne bestehenden, bereits gefüllten Alt-Buckets ein erfundenes Startdatum zuzuweisen.
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @param currentDate - Aktuelles lokales Kalenderdatum (`YYYY-MM-DD`).
 * @returns Bekanntes Startdatum (`YYYY-MM-DD`) oder null, falls bereits unprotokollierte Altdaten vorlagen.
 */
async function ensureTrackingStartDate(adapter: LuxtronikAdapter, currentDate: string): Promise<string | null> {
	await ensureCopObject(adapter, 'hidden', {
		type: 'folder',
		common: { name: 'Hidden System Data' },
		native: {},
	});
	await ensureCopObject(adapter, 'hidden.cop_buckets', {
		type: 'folder',
		common: { name: 'COP Data Buckets' },
		native: {},
	});
	await ensureCopObject(adapter, TRACKING_SINCE_STATE_ID, {
		type: 'state',
		common: { name: 'COP Bucket Tracking Start Date', type: 'string', role: 'date', read: true, write: false },
		native: {},
	});

	const existing = await adapter.getStateAsync(TRACKING_SINCE_STATE_ID);
	if (typeof existing?.val === 'string') {
		const trimmed = existing.val.trim();
		if (trimmed === 'unknown') {
			return null;
		}
		if (parseCalendarDateUtcMs(trimmed) !== null) {
			return trimmed;
		}
	}

	const [totP, totT, coolP, coolT] = await Promise.all([
		getAbsoluteValue(adapter, 'Total', 'power'),
		getAbsoluteValue(adapter, 'Total', 'thermal'),
		getAbsoluteValue(adapter, 'Cooling', 'power'),
		getAbsoluteValue(adapter, 'Cooling', 'thermal'),
	]);

	const hasPreExistingAccumulatedData = totP > 0 || totT > 0 || coolP > 0 || coolT > 0;
	if (hasPreExistingAccumulatedData) {
		await adapter.setState(TRACKING_SINCE_STATE_ID, { val: 'unknown', ack: true });
		return null;
	}

	await adapter.setState(TRACKING_SINCE_STATE_ID, { val: currentDate, ack: true });
	return currentDate;
}

/**
 * Prüft auf ein offenes Recovery-Journal (`hidden.cop_buckets.pending_tx_json`) aus einer
 * abgestürzten oder beim Rollback unterbrochenen Buchung und stellt einen konsistenten Zustand her.
 * - Falls sämtliche Zielwerte bereits in der DB stehen, war der Commit vollständig → Journal nur leeren.
 * - Andernfalls werden alle im Journal vermerkten Vorher-Werte in umgekehrter Reihenfolge wiederhergestellt.
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 */
async function recoverInterruptedBookingJournal(adapter: LuxtronikAdapter): Promise<void> {
	let journalState: ioBroker.State | null | undefined;
	try {
		journalState = await adapter.getStateAsync(PENDING_TX_JOURNAL_ID);
	} catch {
		return;
	}

	if (!journalState || typeof journalState.val !== 'string' || journalState.val.trim() === '') {
		return;
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(journalState.val);
	} catch {
		writeLog('[COP] Clearing corrupted pending booking journal.', 'warn', adapter);
		await adapter.setState(PENDING_TX_JOURNAL_ID, { val: '', ack: true }).catch(() => undefined);
		return;
	}

	const journal = parsed as Partial<PendingBookingJournal>;
	if (journal.version !== 1 || !Array.isArray(journal.entries) || journal.entries.length === 0) {
		await adapter.setState(PENDING_TX_JOURNAL_ID, { val: '', ack: true }).catch(() => undefined);
		return;
	}

	// Prüfen, ob alle Einträge bereits ihren Commit-Zielwert tragen (Crash erst beim Löschen des Journals)
	let allCommitted = journal.status === 'pending';
	if (allCommitted) {
		for (const entry of journal.entries) {
			const cur = await adapter.getStateAsync(entry.id);
			const curVal = cur ? cur.val : null;
			if (curVal !== entry.nextVal) {
				allCommitted = false;
				break;
			}
		}
	}

	if (allCommitted) {
		writeLog(
			'[COP] Recovery journal found already-committed transaction; clearing stale journal.',
			'info',
			adapter,
		);
		await adapter.setState(PENDING_TX_JOURNAL_ID, { val: '', ack: true }).catch(() => undefined);
		return;
	}

	writeLog(
		`[COP] Recovering interrupted booking transaction (${journal.entries.length} state(s), status=${String(journal.status)}).`,
		'warn',
		adapter,
	);

	const remainingFailed: JournalWriteEntry[] = [];
	for (let i = journal.entries.length - 1; i >= 0; i--) {
		const entry = journal.entries[i];
		try {
			await adapter.setState(entry.id, { val: entry.prevVal, ack: true });
		} catch (rbErr: unknown) {
			const rbMsg = rbErr instanceof Error ? rbErr.message : String(rbErr);
			writeLog(`[COP] Journal recovery failed for state '${entry.id}': ${rbMsg}`, 'error', adapter);
			remainingFailed.unshift(entry);
		}
	}

	if (remainingFailed.length === 0) {
		await adapter.setState(PENDING_TX_JOURNAL_ID, { val: '', ack: true }).catch(() => undefined);
		writeLog('[COP] Interrupted booking transaction recovered cleanly.', 'info', adapter);
	} else {
		const nextJournal: PendingBookingJournal = {
			version: 1,
			startedAt: typeof journal.startedAt === 'number' ? journal.startedAt : Date.now(),
			status: 'rollback_incomplete',
			entries: remainingFailed,
		};
		await adapter
			.setState(PENDING_TX_JOURNAL_ID, { val: JSON.stringify(nextJournal), ack: true })
			.catch(() => undefined);
	}
}

/**
 * Berechnet das Zählerdelta rein lesend (OHNE den Referenzzähler vorab zu überschreiben).
 * Der Referenzzähler wird erst gemeinsam mit allen Verbrauchsspeichern über das Journal fortgeschrieben.
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @param id - Die interne Referenz-State-ID.
 * @param currentVal - Der aktuelle Zählerstand oder null bei Nichtverfügbarkeit.
 * @returns Der berechnete Buchungs- und Referenzplan.
 */
async function planMeterDelta(
	adapter: LuxtronikAdapter,
	id: string,
	currentVal: number | null,
): Promise<MeterDeltaPlan> {
	const streaks = getDecreaseStreakMap(adapter);
	const currentStreak = streaks.get(id) ?? 0;

	if (currentVal === null) {
		return {
			id,
			delta: 0,
			shouldCommitRef: false,
			nextRef: null,
			prevRef: null,
			resetConfirmed: false,
			nextDecreaseStreak: currentStreak,
		};
	}

	const lastState = await adapter.getStateAsync(id);
	const lastVal = readFiniteMeter(lastState);

	if (lastVal === null) {
		return {
			id,
			delta: 0,
			shouldCommitRef: true,
			nextRef: currentVal,
			prevRef: null,
			resetConfirmed: false,
			nextDecreaseStreak: 0,
		};
	}

	if (currentVal >= lastVal) {
		const delta = currentVal - lastVal;
		return {
			id,
			delta,
			shouldCommitRef: currentVal !== lastVal,
			nextRef: currentVal,
			prevRef: lastVal,
			resetConfirmed: false,
			nextDecreaseStreak: 0,
		};
	}

	const nextStreak = currentStreak + 1;
	if (nextStreak >= RESET_CONFIRM_POLLS) {
		return {
			id,
			delta: 0,
			shouldCommitRef: true,
			nextRef: currentVal,
			prevRef: lastVal,
			resetConfirmed: true,
			nextDecreaseStreak: 0,
		};
	}

	writeLog(
		`[COP] Ignored transient meter drop for '${id}' (${lastVal} -> ${currentVal} kWh, ${nextStreak}/${RESET_CONFIRM_POLLS}).`,
		'debug',
		adapter,
	);
	return {
		id,
		delta: 0,
		shouldCommitRef: false,
		nextRef: null,
		prevRef: lastVal,
		resetConfirmed: false,
		nextDecreaseStreak: nextStreak,
	};
}

/**
 * Führt Bucket-Buchungen und Referenzzähler-Updates mit vorgeschaltetem Recovery-Journal und
 * Best-Effort-Rollback aus. Hinweis: ioBroker bietet keine datenbankseitige Mehr-State-ACID-Transaktion;
 * das Journal ermöglicht jedoch deterministische Wiederherstellung nach Prozessabbruch oder Rollback-Fehlern.
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @param bookings - Liste der zu buchenden Energie-Deltas.
 * @param plans - Alle geplanten Zählerreferenz-Updates.
 */
async function executeBookingsWithJournalAndRollback(
	adapter: LuxtronikAdapter,
	bookings: BucketBooking[],
	plans: MeterDeltaPlan[],
): Promise<void> {
	const plannedWrites: JournalWriteEntry[] = [];

	for (const booking of bookings) {
		const prevPower = await getAbsoluteValue(adapter, booking.category, 'power');
		const prevThermal = await getAbsoluteValue(adapter, booking.category, 'thermal');

		plannedWrites.push({
			id: `hidden.cop_buckets.${booking.category}_power_absolute`,
			prevVal: prevPower,
			nextVal: prevPower + booking.deltaPower,
		});
		plannedWrites.push({
			id: `hidden.cop_buckets.${booking.category}_thermal_absolute`,
			prevVal: prevThermal,
			nextVal: prevThermal + booking.deltaThermal,
		});
	}

	for (const plan of plans) {
		if (plan.shouldCommitRef && plan.nextRef !== null) {
			plannedWrites.push({
				id: plan.id,
				prevVal: plan.prevRef,
				nextVal: plan.nextRef,
			});
		}
	}

	const streaks = getDecreaseStreakMap(adapter);

	if (plannedWrites.length === 0) {
		for (const plan of plans) {
			if (plan.nextDecreaseStreak > 0) {
				streaks.set(plan.id, plan.nextDecreaseStreak);
			} else {
				streaks.delete(plan.id);
			}
		}
		return;
	}

	await ensureCopObject(adapter, PENDING_TX_JOURNAL_ID, {
		type: 'state',
		common: { name: 'Pending COP Booking Journal', type: 'string', role: 'json', read: true, write: false },
		native: {},
	});

	const journal: PendingBookingJournal = {
		version: 1,
		startedAt: Date.now(),
		status: 'pending',
		entries: plannedWrites,
	};
	await adapter.setState(PENDING_TX_JOURNAL_ID, { val: JSON.stringify(journal), ack: true });

	const appliedWrites: JournalWriteEntry[] = [];

	try {
		for (const entry of plannedWrites) {
			await adapter.setState(entry.id, { val: entry.nextVal, ack: true });
			appliedWrites.push(entry);
		}

		for (const plan of plans) {
			if (plan.shouldCommitRef && plan.nextRef !== null && plan.resetConfirmed) {
				writeLog(
					`[COP] Meter reset confirmed for '${plan.id}' (${plan.prevRef} -> ${plan.nextRef} kWh). Re-seeding reference value.`,
					'info',
					adapter,
				);
			}
			if (plan.nextDecreaseStreak > 0) {
				streaks.set(plan.id, plan.nextDecreaseStreak);
			} else {
				streaks.delete(plan.id);
			}
		}

		try {
			await adapter.setState(PENDING_TX_JOURNAL_ID, { val: '', ack: true });
		} catch (clearErr: unknown) {
			const clearMsg = clearErr instanceof Error ? clearErr.message : String(clearErr);
			writeLog(`[COP] Could not clear completed booking journal: ${clearMsg}`, 'warn', adapter);
		}
	} catch (err: unknown) {
		const failedRollbacks: JournalWriteEntry[] = [];
		for (let i = appliedWrites.length - 1; i >= 0; i--) {
			const entry = appliedWrites[i];
			try {
				await adapter.setState(entry.id, { val: entry.prevVal, ack: true });
			} catch (rbErr: unknown) {
				const rbMsg = rbErr instanceof Error ? rbErr.message : String(rbErr);
				writeLog(`[COP] Best-effort rollback failed for state '${entry.id}': ${rbMsg}`, 'error', adapter);
				failedRollbacks.unshift(entry);
			}
		}

		if (failedRollbacks.length === 0) {
			await adapter.setState(PENDING_TX_JOURNAL_ID, { val: '', ack: true }).catch(() => undefined);
		} else {
			const incompleteJournal: PendingBookingJournal = {
				version: 1,
				startedAt: journal.startedAt,
				status: 'rollback_incomplete',
				entries: failedRollbacks,
			};
			await adapter
				.setState(PENDING_TX_JOURNAL_ID, { val: JSON.stringify(incompleteJournal), ack: true })
				.catch(() => undefined);
		}

		throw err;
	}
}

/**
 * Ordnet den aktuellen Betriebszustand in einen kompakten Schlüssel für `live_quality_json` ein.
 *
 * @param bzVal - Aktueller `WP_BZ_akt`-Code als String.
 * @param snapshot - Aktueller Telemetrie-Snapshot.
 * @returns Normalisierter Modusschlüssel.
 */
function classifyLiveMode(bzVal: string, snapshot: LiveTelemetrySnapshot): string {
	if (!snapshot.compressorStateKnown && bzVal === '') {
		return 'unknown';
	}
	if (snapshot.isDefrost) {
		return 'defrost';
	}
	if (snapshot.isCooling) {
		return 'cooling';
	}
	if (bzVal === '0') {
		return 'heating';
	}
	if (bzVal === '1') {
		return 'hotwater';
	}
	if (bzVal === '5') {
		return 'idle';
	}
	return snapshot.isRunning ? 'other' : snapshot.compressorStateKnown ? 'idle' : 'unknown';
}

/**
 * Berechnet die Live-Werte (Wärme aktuell, Strom aktuell, COP/EER aktuell), die Quellenqualität
 * inkl. echtem Messwert-/Ableitungsalter sowie die synchronisierte Gesamt-JAZ (mit Messbeginn)
 * und den getrennten Gesamt-Kühl-EER und schreibt sie in `Information.16_Efficiency.Live.*`.
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @param bzVal - Aktueller Betriebszustand (`WP_BZ_akt`) als String.
 * @param snapshot - Einheitlicher Telemetrie-Snapshot des aktuellen Polls.
 * @param derivedElec - Abgeleitete elektrische Leistung inkl. Zeitfenster und echtem Alter.
 * @param derivedThermal - Abgeleitete thermische Leistung inkl. Zeitfenster und echtem Alter.
 * @param nowMs - Aktueller Zeitstempel in ms.
 */
async function updateLiveEfficiencyStates(
	adapter: LuxtronikAdapter,
	bzVal: string,
	snapshot: LiveTelemetrySnapshot,
	derivedElec: DerivedPowerMeasurement,
	derivedThermal: DerivedPowerMeasurement,
	nowMs: number,
): Promise<void> {
	const config = adapter.config as unknown as Record<string, unknown>;
	await ensureLiveEfficiencyObjects(adapter);

	const { isRunning, compressorStateKnown, isDefrost, isCooling } = snapshot;
	const liveMaxAgeMs = getLiveSensorMaxAgeMs(adapter);
	const currentDate = formatLocalCalendarDate(nowMs);
	const trackingSince = await ensureTrackingStartDate(adapter, currentDate);

	// 1. Elektrische Leistung aktuell (W) — externe UND interne Sensoren mit Qualitäts- & Frischeprüfung
	let extWpPower: { watts: number | null; ageSec: number | null } = { watts: null, ageSec: null };
	if (typeof config.pv_wp_power_dp === 'string' && config.pv_wp_power_dp.trim() !== '') {
		const extUnit = config.pv_wp_power_unit === 'kW' ? 'kW' : 'W';
		extWpPower = await readReliableExternalPowerW(adapter, config.pv_wp_power_dp, extUnit, nowMs, liveMaxAgeMs);
	}

	const internalElec = readReliableLivePowerW(
		snapshot.powerOutState,
		getMappedUnit('current_power_consumption'),
		nowMs,
		liveMaxAgeMs,
		'current_power_consumption',
		adapter,
	);

	let elecW: number | null = null;
	let elecQuality: PowerQualityInfo = {
		source: 'none',
		method: 'unknown',
		unit: 'W',
		windowSec: null,
		ageSec: null,
		reliable: false,
	};

	if (extWpPower.watts !== null && (!isRunning || extWpPower.watts > 0)) {
		elecW = extWpPower.watts;
		elecQuality = {
			source: 'external_power_dp',
			method: 'measured',
			unit: 'W',
			windowSec: null,
			ageSec: extWpPower.ageSec,
			reliable: true,
		};
	} else if (internalElec.watts !== null && (!isRunning || internalElec.watts > 0)) {
		elecW = internalElec.watts;
		elecQuality = {
			source: 'current_power_consumption',
			method: 'measured',
			unit: 'W',
			windowSec: null,
			ageSec: internalElec.ageSec,
			reliable: true,
		};
	} else if (isRunning && derivedElec.watts !== null && derivedElec.watts > 0) {
		elecW = derivedElec.watts;
		elecQuality = {
			source: 'energy_meter_delta',
			method: 'estimated_meter',
			unit: 'W',
			windowSec: derivedElec.windowSec,
			ageSec: derivedElec.ageSec,
			derivedAt: derivedElec.derivedAt,
			reliable: true,
		};
	} else if (compressorStateKnown && !isRunning) {
		elecW = extWpPower.watts ?? internalElec.watts ?? 0;
		const measured = extWpPower.watts !== null || internalElec.watts !== null;
		elecQuality = {
			source:
				extWpPower.watts !== null
					? 'external_power_dp'
					: internalElec.watts !== null
						? 'current_power_consumption'
						: 'idle',
			method: measured ? 'measured' : 'unknown',
			unit: 'W',
			windowSec: null,
			ageSec: extWpPower.watts !== null ? extWpPower.ageSec : internalElec.ageSec,
			reliable: measured,
		};
	} else if (!compressorStateKnown) {
		elecQuality = {
			source: 'compressor_unknown',
			method: 'unknown',
			unit: 'W',
			windowSec: null,
			ageSec: null,
			reliable: false,
		};
	}

	// 2. Thermische Leistung aktuell (W) — ebenfalls mit Qualitäts-, Frische- & Altersprüfung
	let thermalW: number | null = null;
	let thermalQuality: PowerQualityInfo = {
		source: 'none',
		method: 'unknown',
		unit: 'W',
		windowSec: null,
		ageSec: null,
		reliable: false,
	};

	if (isDefrost) {
		thermalW = 0;
		thermalQuality = {
			source: 'defrost',
			method: 'measured',
			unit: 'W',
			windowSec: null,
			ageSec: 0,
			reliable: true,
		};
	} else if (compressorStateKnown && !isRunning) {
		thermalW = 0;
		thermalQuality = {
			source: 'idle',
			method: 'measured',
			unit: 'W',
			windowSec: null,
			ageSec: 0,
			reliable: true,
		};
	} else {
		const directHeat = readReliableLivePowerW(
			snapshot.heatOutState,
			getMappedUnit('current_heat_output'),
			nowMs,
			liveMaxAgeMs,
			'current_heat_output',
			adapter,
		);

		if (directHeat.watts !== null && (directHeat.watts > 0 || !compressorStateKnown)) {
			thermalW = directHeat.watts;
			thermalQuality = {
				source: 'current_heat_output',
				method: 'measured',
				unit: 'W',
				windowSec: null,
				ageSec: directHeat.ageSec,
				reliable: true,
			};
		} else if (isRunning && derivedThermal.watts !== null && derivedThermal.watts > 0) {
			thermalW = derivedThermal.watts;
			thermalQuality = {
				source: 'thermal_meter_delta',
				method: 'estimated_meter',
				unit: 'W',
				windowSec: derivedThermal.windowSec,
				ageSec: derivedThermal.ageSec,
				derivedAt: derivedThermal.derivedAt,
				reliable: true,
			};
		} else if (isRunning) {
			// Hydraulischer Fallback: P_th [W] = Volumenstrom [l/h] * 1,163 * ΔT [K]
			const flowLph = readFreshFiniteMeter(snapshot.flowRateState, nowMs, liveMaxAgeMs);
			const directSpread = readFreshFiniteNumber(snapshot.spreadState, nowMs, liveMaxAgeMs);
			const supplyT = readFreshFiniteNumber(snapshot.supplyState, nowMs, liveMaxAgeMs);
			const returnT = readFreshFiniteNumber(snapshot.returnState, nowMs, liveMaxAgeMs);
			const usedSpreadDirectly = directSpread !== null;
			const spreadK = usedSpreadDirectly
				? directSpread
				: supplyT !== null && returnT !== null
					? supplyT - returnT
					: null;

			if (flowLph !== null && flowLph >= 200 && flowLph <= 3000 && spreadK !== null) {
				const effectiveDeltaK = isCooling ? -spreadK : spreadK;
				if (effectiveDeltaK >= 0.5 && effectiveDeltaK <= 12) {
					const calcW = Math.round(flowLph * 1.163 * effectiveDeltaK);
					if (calcW >= 200 && calcW <= 25000) {
						const usedStates = usedSpreadDirectly
							? [snapshot.flowRateState, snapshot.spreadState]
							: [snapshot.flowRateState, snapshot.supplyState, snapshot.returnState];
						thermalW = calcW;
						thermalQuality = {
							source: 'hydraulic_flow_spread',
							method: 'estimated_hydraulic',
							unit: 'W',
							windowSec: null,
							ageSec: getMaxStatesAgeSec(usedStates, nowMs),
							reliable: true,
						};
					}
				}
			}
		} else if (!compressorStateKnown) {
			thermalQuality = {
				source: 'compressor_unknown',
				method: 'unknown',
				unit: 'W',
				windowSec: null,
				ageSec: null,
				reliable: false,
			};
		}
	}

	// 3. COP / EER aktuell (null, solange im Betrieb oder bei unbekanntem Verdichter keine belastbare Leistung vorliegt)
	let liveCop: number | null = isDefrost || (compressorStateKnown && !isRunning) ? 0 : null;
	let liveMetricType: LiveEfficiencyMetricType =
		isDefrost || (compressorStateKnown && !isRunning) ? 'idle' : 'unknown';

	if (!isDefrost && thermalW !== null && thermalW > 0 && elecW !== null && elecW > 50) {
		const ratio = Math.round((thermalW / elecW) * 100) / 100;
		if (ratio > 0 && ratio <= 15) {
			liveCop = ratio;
			liveMetricType = isCooling ? 'eer' : 'cop';
		}
	}

	// 4. Gesamt-JAZ (Heizen + Warmwasser, ohne Kühlung) & getrennter Gesamt-Kühl-EER
	const [totalPowerBucket, totalThermalBucket, coolingPowerBucket, coolingThermalBucket, copYearState] =
		await Promise.all([
			getAbsoluteValue(adapter, 'Total', 'power'),
			getAbsoluteValue(adapter, 'Total', 'thermal'),
			getAbsoluteValue(adapter, 'Cooling', 'power'),
			getAbsoluteValue(adapter, 'Cooling', 'thermal'),
			getMappedStateSafe(adapter, 'cop_total_year'),
		]);

	let lifetimeJaz = 0;
	let lifetimeJazBasis: 'heating_and_dhw_buckets' | 'year_fallback' | 'none' = 'none';
	if (totalPowerBucket > 0.5 && totalThermalBucket > 0) {
		lifetimeJaz = Math.round((totalThermalBucket / totalPowerBucket) * 100) / 100;
		lifetimeJazBasis = 'heating_and_dhw_buckets';
	} else {
		const yearVal = readFiniteMeter(copYearState);
		if (yearVal !== null && yearVal > 0) {
			lifetimeJaz = Math.round(yearVal * 100) / 100;
			lifetimeJazBasis = 'year_fallback';
		}
	}

	let lifetimeCoolingEer = 0;
	let lifetimeCoolingBasis: 'cooling_buckets' | 'none' = 'none';
	if (coolingPowerBucket > 0.5 && coolingThermalBucket > 0) {
		lifetimeCoolingEer = Math.round((coolingThermalBucket / coolingPowerBucket) * 100) / 100;
		lifetimeCoolingBasis = 'cooling_buckets';
	}

	const qualityPayload = JSON.stringify({
		version: 2,
		updatedAt: nowMs,
		mode: classifyLiveMode(bzVal, snapshot),
		bzVal,
		isRunning,
		compressorStateKnown,
		isDefrost,
		isCooling,
		liveMetricType,
		electrical: elecQuality,
		thermal: thermalQuality,
		lifetimeJaz: {
			value: lifetimeJaz,
			since: trackingSince,
			sinceKnown: trackingSince !== null,
			basis: lifetimeJazBasis,
			excludesCooling: true,
		},
		lifetimeCoolingEer: {
			value: lifetimeCoolingEer,
			since: trackingSince,
			sinceKnown: trackingSince !== null,
			basis: lifetimeCoolingBasis,
		},
	});

	await Promise.all([
		adapter.setStateChangedAsync('Information.16_Efficiency.Live.live_thermal_power', {
			val: thermalW,
			ack: true,
		}),
		adapter.setStateChangedAsync('Information.16_Efficiency.Live.live_electrical_power', {
			val: elecW,
			ack: true,
		}),
		adapter.setStateChangedAsync('Information.16_Efficiency.Live.live_cop', {
			val: liveCop,
			ack: true,
		}),
		adapter.setStateChangedAsync('Information.16_Efficiency.Live.lifetime_jaz', {
			val: lifetimeJaz,
			ack: true,
		}),
		adapter.setStateChangedAsync(LIFETIME_JAZ_SINCE_STATE_ID, {
			val: trackingSince ?? '',
			ack: true,
		}),
		adapter.setStateChangedAsync(LIFETIME_COOLING_EER_STATE_ID, {
			val: lifetimeCoolingEer,
			ack: true,
		}),
		adapter.setStateChangedAsync('Information.16_Efficiency.Live.live_quality_json', {
			val: qualityPayload,
			ack: true,
		}),
	]);
}

/**
 * Führt Live-Auswertung und Kostenberechnung unabhängig voneinander aus,
 * damit ein Fehler in der Live-Sensorik niemals die Kostenverarbeitung blockiert.
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @param bzVal - Aktueller Betriebszustand (`WP_BZ_akt`) als String.
 * @param snapshot - Einheitlicher Telemetrie-Snapshot.
 * @param derivedElec - Abgeleitete elektrische Leistung inkl. Zeitfenster und echtem Alter.
 * @param derivedThermal - Abgeleitete thermische Leistung inkl. Zeitfenster und echtem Alter.
 * @param nowMs - Aktueller Zeitstempel in ms.
 */
async function runLiveAndCostPipelines(
	adapter: LuxtronikAdapter,
	bzVal: string,
	snapshot: LiveTelemetrySnapshot,
	derivedElec: DerivedPowerMeasurement,
	derivedThermal: DerivedPowerMeasurement,
	nowMs: number,
): Promise<void> {
	try {
		await updateLiveEfficiencyStates(adapter, bzVal, snapshot, derivedElec, derivedThermal, nowMs);
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`[COP] Fehler bei der Live-Leistungsberechnung: ${msg}`, 'error', adapter);
	}

	try {
		await processCostData(adapter);
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`[COP] Fehler beim Aufruf der Kostenberechnung: ${msg}`, 'error', adapter);
	}
}

/**
 * Verarbeitet die COP-/EER-Daten und berechnet Live-Werte anhand von absoluten Zählern und Snapshots.
 * Führt bei Bedarf vorab eine Journal-Wiederherstellung unterbrochener Buchungen durch und hält
 * Kühlung (EER) strikt getrennt von Heizen/Warmwasser (`Total`).
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @param bzVal - Der aktuelle Betriebszustand der Wärmepumpe als String.
 * @returns Ein Promise, das nach Abschluss der Berechnung aufgelöst wird.
 */
export async function processCopData(adapter: LuxtronikAdapter, bzVal: string): Promise<void> {
	const config = adapter.config as unknown as Record<string, unknown>;
	if (!config.cop_calculation_active) {
		return;
	}

	try {
		writeLog(`COP Manager gestartet. Modus: ${bzVal}`, 'debug', adapter);
		await ensureLiveEfficiencyObjects(adapter);

		// Etwaige unterbrochene Buchungstransaktionen vor dem Planen neuer Deltas wiederherstellen
		await recoverInterruptedBookingJournal(adapter);

		const now = Date.now();
		const currentDate = formatLocalCalendarDate(now);
		const isExternalPower = config.cop_source_power === 'external' && Boolean(config.cop_oid_power_total);
		const isExternalThermal = config.cop_source_thermal === 'external' && Boolean(config.cop_oid_thermal_total);

		const powerSourceSignature = isExternalPower ? `external:${String(config.cop_oid_power_total)}` : 'internal';
		const thermalSourceSignature = isExternalThermal
			? `external:${String(config.cop_oid_thermal_total)}`
			: 'internal';

		// 1. ALLE STROMZÄHLER ABRUFEN (null = nicht verfügbar, strikt getrennt von echtem Zählerstand 0)
		let currentPowerTotal: number | null = null;
		let currentPowerHeating: number | null = null;
		let currentPowerWater: number | null = null;
		let currentPowerCooling: number | null = null;

		if (isExternalPower) {
			const state = await getForeignStateSafe(adapter, String(config.cop_oid_power_total), 'cop_oid_power_total');
			currentPowerTotal = readFiniteMeter(state);
		} else {
			const [sTotal, sHeat, sWater, sCool] = await Promise.all([
				getMappedStateSafe(adapter, 'energy_total'),
				getMappedStateSafe(adapter, 'energy_heating'),
				getMappedStateSafe(adapter, 'energy_warmwater'),
				getMappedStateSafe(adapter, 'energy_cooling'),
			]);
			currentPowerTotal = readFiniteMeter(sTotal);
			currentPowerHeating = readFiniteMeter(sHeat);
			currentPowerWater = readFiniteMeter(sWater);
			currentPowerCooling = readFiniteMeter(sCool);
		}

		// 2. ALLE WÄRMEMENGEN- UND KÄLTEZÄHLER ABRUFEN (null = nicht verfügbar)
		let currentThermalTotal: number | null = null;
		let currentThermalHeating: number | null = null;
		let currentThermalWater: number | null = null;
		let currentThermalCooling: number | null = null;

		if (isExternalThermal) {
			const state = await getForeignStateSafe(
				adapter,
				String(config.cop_oid_thermal_total),
				'cop_oid_thermal_total',
			);
			currentThermalTotal = readFiniteMeter(state);
		} else {
			const [sTotal, sHeat, sWater, sCool] = await Promise.all([
				getMappedStateSafe(adapter, 'thermalenergy_total'),
				getMappedStateSafe(adapter, 'thermalenergy_heating'),
				getMappedStateSafe(adapter, 'thermalenergy_warmwater'),
				getMappedStateSafe(adapter, 'thermalenergy_cooling'),
			]);
			currentThermalTotal = readFiniteMeter(sTotal);
			currentThermalHeating = readFiniteMeter(sHeat);
			currentThermalWater = readFiniteMeter(sWater);
			currentThermalCooling = readFiniteMeter(sCool);
		}

		const rawPowerTotalId = 'hidden.cop_buckets.last_raw_power';
		const rawPowerHeatId = 'hidden.cop_buckets.last_raw_power_heating';
		const rawPowerWaterId = 'hidden.cop_buckets.last_raw_power_water';
		const rawPowerCoolingId = 'hidden.cop_buckets.last_raw_power_cooling';

		const rawThermalTotalId = 'hidden.cop_buckets.last_raw_thermal';
		const rawThermalHeatId = 'hidden.cop_buckets.last_raw_thermal_heating';
		const rawThermalWaterId = 'hidden.cop_buckets.last_raw_thermal_water';
		const rawThermalCoolingId = 'hidden.cop_buckets.last_raw_thermal_cooling';

		const powerSourceId = 'hidden.cop_buckets.last_source_power';
		const thermalSourceId = 'hidden.cop_buckets.last_source_thermal';

		const powerTrackers = [
			{ id: rawPowerTotalId, name: 'Last Raw Power Total', current: currentPowerTotal },
			{ id: rawPowerHeatId, name: 'Last Raw Power Heating', current: currentPowerHeating },
			{ id: rawPowerWaterId, name: 'Last Raw Power Water', current: currentPowerWater },
			{ id: rawPowerCoolingId, name: 'Last Raw Power Cooling', current: currentPowerCooling },
		];

		const thermalTrackers = [
			{ id: rawThermalTotalId, name: 'Last Raw Thermal Total', current: currentThermalTotal },
			{ id: rawThermalHeatId, name: 'Last Raw Thermal Heating', current: currentThermalHeating },
			{ id: rawThermalWaterId, name: 'Last Raw Thermal Water', current: currentThermalWater },
			{ id: rawThermalCoolingId, name: 'Last Raw Thermal Cooling', current: currentThermalCooling },
		];

		const allTrackers = [...powerTrackers, ...thermalTrackers];

		// Einheitlichen Telemetrie-Snapshot einmalig für Takt-Erkennung & Live-Berechnung lesen
		const telemetrySnapshot = await readLiveTelemetrySnapshot(adapter, bzVal, now);

		if (!initializedAdapters.has(adapter)) {
			await ensureCopObject(adapter, 'hidden', {
				type: 'folder',
				common: { name: 'Hidden System Data' },
				native: {},
			});
			await ensureCopObject(adapter, 'hidden.cop_buckets', {
				type: 'folder',
				common: { name: 'COP Data Buckets' },
				native: {},
			});
			await ensureCopObject(adapter, powerSourceId, {
				type: 'state',
				common: { name: 'Last Power Source Signature', type: 'string', role: 'text', read: true, write: false },
				native: {},
			});
			await ensureCopObject(adapter, thermalSourceId, {
				type: 'state',
				common: {
					name: 'Last Thermal Source Signature',
					type: 'string',
					role: 'text',
					read: true,
					write: false,
				},
				native: {},
			});

			for (const tracker of allTrackers) {
				await ensureCopObject(adapter, tracker.id, {
					type: 'state',
					common: { name: tracker.name, type: 'number', role: 'value', read: true, write: false },
					native: {},
				});
			}

			const [prevPowerSrcState, prevThermalSrcState] = await Promise.all([
				adapter.getStateAsync(powerSourceId),
				adapter.getStateAsync(thermalSourceId),
			]);
			const powerSourceChanged =
				typeof prevPowerSrcState?.val === 'string' &&
				prevPowerSrcState.val !== '' &&
				prevPowerSrcState.val !== powerSourceSignature;
			const thermalSourceChanged =
				typeof prevThermalSrcState?.val === 'string' &&
				prevThermalSrcState.val !== '' &&
				prevThermalSrcState.val !== thermalSourceSignature;

			for (const tracker of powerTrackers) {
				if (powerSourceChanged) {
					await adapter.setState(tracker.id, { val: tracker.current, ack: true });
					continue;
				}
				if (tracker.current === null) {
					continue;
				}
				const stateInit = await adapter.getStateAsync(tracker.id);
				if (readFiniteMeter(stateInit) === null) {
					await adapter.setState(tracker.id, { val: tracker.current, ack: true });
				}
			}

			for (const tracker of thermalTrackers) {
				if (thermalSourceChanged) {
					await adapter.setState(tracker.id, { val: tracker.current, ack: true });
					continue;
				}
				if (tracker.current === null) {
					continue;
				}
				const stateInit = await adapter.getStateAsync(tracker.id);
				if (readFiniteMeter(stateInit) === null) {
					await adapter.setState(tracker.id, { val: tracker.current, ack: true });
				}
			}

			if (powerSourceChanged) {
				writeLog(
					`[COP] Power meter source changed to '${powerSourceSignature}'. Reference values re-seeded.`,
					'info',
					adapter,
				);
			}
			if (thermalSourceChanged) {
				writeLog(
					`[COP] Thermal meter source changed to '${thermalSourceSignature}'. Reference values re-seeded.`,
					'info',
					adapter,
				);
			}

			await adapter.setStateChangedAsync(powerSourceId, { val: powerSourceSignature, ack: true });
			await adapter.setStateChangedAsync(thermalSourceId, { val: thermalSourceSignature, ack: true });

			await ensureTrackingStartDate(adapter, currentDate);

			const initialAnchor = telemetrySnapshot.isRunning ? now : 0;
			livePowerTrackByAdapter.set(adapter, {
				lastBzVal: bzVal,
				wasRunning: telemetrySnapshot.isRunning,
				elec: createEmptyDerivedChannel(initialAnchor),
				thermal: createEmptyDerivedChannel(initialAnchor),
			});

			initializedAdapters.add(adapter);
			await handleTimeRollover(adapter, now);
			await ensureInitialSnapshots(adapter, now);
			await runLiveAndCostPipelines(
				adapter,
				bzVal,
				telemetrySnapshot,
				createEmptyDerivedMeasurement(),
				createEmptyDerivedMeasurement(),
				now,
			);
			return;
		}

		// 3. ZEITWECHSEL PRÜFEN
		await handleTimeRollover(adapter, now);

		// 4. LETZTE ZÄHLERSTÄNDE PARALLEL LADEN & DELTAS REIN LESEND PLANEN
		const plans = await Promise.all([
			planMeterDelta(adapter, rawPowerTotalId, currentPowerTotal),
			planMeterDelta(adapter, rawPowerHeatId, currentPowerHeating),
			planMeterDelta(adapter, rawPowerWaterId, currentPowerWater),
			planMeterDelta(adapter, rawPowerCoolingId, currentPowerCooling),
			planMeterDelta(adapter, rawThermalTotalId, currentThermalTotal),
			planMeterDelta(adapter, rawThermalHeatId, currentThermalHeating),
			planMeterDelta(adapter, rawThermalWaterId, currentThermalWater),
			planMeterDelta(adapter, rawThermalCoolingId, currentThermalCooling),
		]);

		const [
			planPowerTotal,
			planPowerHeating,
			planPowerWater,
			planPowerCooling,
			planThermalTotal,
			planThermalHeating,
			planThermalWater,
			planThermalCooling,
		] = plans;

		const deltaPowerTotal = planPowerTotal.delta;
		const deltaPowerHeating = planPowerHeating.delta;
		const deltaPowerWater = planPowerWater.delta;
		const deltaPowerCooling = planPowerCooling.delta;

		const deltaThermalTotal = planThermalTotal.delta;
		const deltaThermalHeating = planThermalHeating.delta;
		const deltaThermalWater = planThermalWater.delta;
		const deltaThermalCooling = planThermalCooling.delta;

		// 5. BUCHUNGSLISTE AUFBAUEN (Kühlung strikt von Total/Heizen+WW getrennt halten)
		let bookPowerHeating = 0;
		let bookPowerWater = 0;
		let bookPowerCooling = 0;
		let bookPowerTotal = 0;

		if (isExternalPower) {
			if (bzVal === '0' || bzVal === '4') {
				bookPowerHeating = deltaPowerTotal;
			} else if (bzVal === '1') {
				bookPowerWater = deltaPowerTotal;
			} else if (bzVal === '7') {
				bookPowerCooling = deltaPowerTotal;
			}
			if (bzVal !== '7') {
				bookPowerTotal = deltaPowerTotal;
			}
		} else {
			bookPowerHeating = deltaPowerHeating;
			bookPowerWater = deltaPowerWater;
			bookPowerCooling = deltaPowerCooling;

			const hasAnyDedicatedPowerDelta = deltaPowerHeating > 0 || deltaPowerWater > 0 || deltaPowerCooling > 0;
			if (!hasAnyDedicatedPowerDelta && deltaPowerTotal > 0) {
				if (bzVal === '0' || bzVal === '4') {
					bookPowerHeating = deltaPowerTotal;
				} else if (bzVal === '1') {
					bookPowerWater = deltaPowerTotal;
					writeLog(
						`[COP] WW-Stromzähler meldet 0 Delta. Nutze Delta von energy_total (${deltaPowerTotal} kWh) als Fallback.`,
						'debug',
						adapter,
					);
				} else if (bzVal === '7') {
					bookPowerCooling = deltaPowerTotal;
				}
			}

			const heatWwPowerSum = bookPowerHeating + bookPowerWater;
			const nonCoolingPowerTotal = deltaPowerTotal > 0 ? Math.max(0, deltaPowerTotal - deltaPowerCooling) : 0;
			bookPowerTotal =
				bzVal === '7' ? heatWwPowerSum : nonCoolingPowerTotal > 0 ? nonCoolingPowerTotal : heatWwPowerSum;
		}

		let bookThermalHeating = 0;
		let bookThermalWater = 0;
		let bookThermalCooling = 0;
		let bookThermalTotal = 0;

		if (isExternalThermal) {
			if (bzVal === '0' || bzVal === '4') {
				bookThermalHeating = deltaThermalTotal;
			} else if (bzVal === '1') {
				bookThermalWater = deltaThermalTotal;
			} else if (bzVal === '7') {
				bookThermalCooling = deltaThermalTotal;
			}
			if (bzVal !== '7') {
				bookThermalTotal = deltaThermalTotal;
			}
		} else {
			bookThermalHeating = deltaThermalHeating;
			bookThermalWater = deltaThermalWater;
			bookThermalCooling = deltaThermalCooling;

			const hasAnyDedicatedThermalDelta =
				deltaThermalHeating > 0 || deltaThermalWater > 0 || deltaThermalCooling > 0;
			if (!hasAnyDedicatedThermalDelta && deltaThermalTotal > 0) {
				if (bzVal === '0' || bzVal === '4') {
					bookThermalHeating = deltaThermalTotal;
				} else if (bzVal === '1') {
					bookThermalWater = deltaThermalTotal;
					writeLog(
						`[COP] WW-Wärmezähler meldet 0 Delta. Nutze Delta von thermalenergy_total (${deltaThermalTotal} kWh) als Fallback.`,
						'debug',
						adapter,
					);
				} else if (bzVal === '7') {
					bookThermalCooling = deltaThermalTotal;
				}
			}

			const heatWwThermalSum = bookThermalHeating + bookThermalWater;
			const nonCoolingThermalTotal =
				deltaThermalTotal > 0 ? Math.max(0, deltaThermalTotal - deltaThermalCooling) : 0;
			bookThermalTotal =
				bzVal === '7'
					? heatWwThermalSum
					: nonCoolingThermalTotal > 0
						? nonCoolingThermalTotal
						: heatWwThermalSum;
		}

		const bookings: BucketBooking[] = [];
		if (bookPowerHeating > 0 || bookThermalHeating > 0) {
			bookings.push({ category: 'Heating', deltaPower: bookPowerHeating, deltaThermal: bookThermalHeating });
		}
		if (bookPowerWater > 0 || bookThermalWater > 0) {
			bookings.push({ category: 'HotWater', deltaPower: bookPowerWater, deltaThermal: bookThermalWater });
		}
		if (bookPowerCooling > 0 || bookThermalCooling > 0) {
			bookings.push({ category: 'Cooling', deltaPower: bookPowerCooling, deltaThermal: bookThermalCooling });
		}
		if (bookPowerTotal > 0 || bookThermalTotal > 0) {
			bookings.push({ category: 'Total', deltaPower: bookPowerTotal, deltaThermal: bookThermalTotal });
		}

		// 6. JOURNAL-GESICHERTE BUCHUNG & REFERENZ-COMMIT MIT BEST-EFFORT-ROLLBACK
		await executeBookingsWithJournalAndRollback(adapter, bookings, plans);

		// 7. ZEITRAUM-COP / EER AUS ENERGIESUMMEN BERECHNEN UND SCHREIBEN
		await Promise.all(COP_CATEGORIES.map(cat => calculateAndWriteCop(adapter, cat, now)));

		// 8. ABGELEITETE LIVE-LEISTUNG ÜBER ECHTES IMPULS-ZEITFENSTER & TAKTWECHSEL-RESET
		const tracker = livePowerTrackByAdapter.get(adapter) ?? {
			lastBzVal: bzVal,
			wasRunning: telemetrySnapshot.isRunning,
			elec: createEmptyDerivedChannel(telemetrySnapshot.isRunning ? now : 0),
			thermal: createEmptyDerivedChannel(telemetrySnapshot.isRunning ? now : 0),
		};

		let derivedElec = createEmptyDerivedMeasurement();
		let derivedThermal = createEmptyDerivedMeasurement();

		const modeOrCycleChanged = !telemetrySnapshot.isRunning || !tracker.wasRunning || tracker.lastBzVal !== bzVal;

		if (modeOrCycleChanged) {
			const nextAnchor = telemetrySnapshot.isRunning ? now : 0;
			tracker.elec = createEmptyDerivedChannel(nextAnchor);
			tracker.thermal = createEmptyDerivedChannel(nextAnchor);
			tracker.wasRunning = telemetrySnapshot.isRunning;
			tracker.lastBzVal = bzVal;
		} else {
			const totalPowerDeltaKwh = bzVal === '7' ? bookPowerCooling : bookPowerTotal;
			const totalThermalDeltaKwh = bzVal === '7' ? bookThermalCooling : bookThermalTotal;

			derivedElec = updateDerivedPowerChannel(tracker.elec, totalPowerDeltaKwh, now, 40, 30_000);
			derivedThermal = updateDerivedPowerChannel(tracker.thermal, totalThermalDeltaKwh, now, 100, 40_000);
		}
		livePowerTrackByAdapter.set(adapter, tracker);

		// 9. LIVE-EFFIZIENZ & KOSTENBERECHNUNG UNABHÄNGIG AUSFÜHREN
		await runLiveAndCostPipelines(adapter, bzVal, telemetrySnapshot, derivedElec, derivedThermal, now);
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`Fehler bei der COP-Berechnung: ${msg}`, 'error', adapter);
	}
}

/**
 * Ermittelt den belastbaren Tagesanfangs-Stützpunkt für `currentDate` (aus dem heutigen Snapshot,
 * sofern vorhanden und nicht größer als der aktuelle Bucket-Stand, sonst aktueller Stand).
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @param category - Die COP-Kategorie.
 * @param currentDate - Aktuelles lokales Kalenderdatum (`YYYY-MM-DD`).
 * @param currentPower - Aktueller absoluter Strom-Bucket in kWh.
 * @param currentThermal - Aktueller absoluter Wärme-/Kälte-Bucket in kWh.
 * @returns Datierter Stützpunkt für `currentDate`.
 */
async function buildTodaySeedPoint(
	adapter: LuxtronikAdapter,
	category: string,
	currentDate: string,
	currentPower: number,
	currentThermal: number,
): Promise<DatedHistory7dPoint> {
	const [lastDateState, pStartState, tStartState] = await Promise.all([
		adapter.getStateAsync('hidden.cop_buckets.last_date'),
		adapter.getStateAsync(`hidden.cop_buckets.${category}_power_start_today`),
		adapter.getStateAsync(`hidden.cop_buckets.${category}_thermal_start_today`),
	]);

	if (lastDateState?.val === currentDate) {
		const pStart = readFiniteMeter(pStartState);
		const tStart = readFiniteMeter(tStartState);
		if (pStart !== null && tStart !== null && pStart <= currentPower && tStart <= currentThermal) {
			return { date: currentDate, power: pStart, thermal: tStart };
		}
	}

	return { date: currentDate, power: currentPower, thermal: currentThermal };
}

/**
 * Stellt sicher, dass für alle Kategorien (z. B. Cooling nach Update) sofort initiale Snapshots
 * und gültige datierte 7-Tage-Stützpunkte (Schema v2) existieren.
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @param nowMs - Referenzzeitpunkt in Unix-Millisekunden.
 */
async function ensureInitialSnapshots(adapter: LuxtronikAdapter, nowMs: number = Date.now()): Promise<void> {
	const timeframes = ['today', 'month', 'year'];
	const currentDate = formatLocalCalendarDate(nowMs);

	for (const cat of COP_CATEGORIES) {
		const [powerAbs, thermalAbs] = await Promise.all([
			getAbsoluteValue(adapter, cat, 'power'),
			getAbsoluteValue(adapter, cat, 'thermal'),
		]);

		for (const tf of timeframes) {
			const [pState, tState] = await Promise.all([
				adapter.getStateAsync(`hidden.cop_buckets.${cat}_power_start_${tf}`),
				adapter.getStateAsync(`hidden.cop_buckets.${cat}_thermal_start_${tf}`),
			]);
			if (readFiniteMeter(pState) === null || readFiniteMeter(tState) === null) {
				await setSnapshot(adapter, cat, tf, powerAbs, thermalAbs);
			}
		}

		const historyId = `hidden.cop_buckets.${cat}_history_7d`;
		const hState = await adapter.getStateAsync(historyId);
		const parsed = parseHistory7dStore(hState?.val, historyId, currentDate, adapter);
		if (parsed.store.points.length === 0 || parsed.needsPersist) {
			const seed = await buildTodaySeedPoint(adapter, cat, currentDate, powerAbs, thermalAbs);
			await update7DaysHistory(adapter, cat, seed.power, seed.thermal, currentDate);
		}
	}
}

/**
 * Prüft auf Tages-, Monats- oder Jahreswechsel (lokale Systemzeit) und erstellt Snapshots der Endloszähler.
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @param nowMs - Referenzzeitpunkt in Unix-Millisekunden.
 */
async function handleTimeRollover(adapter: LuxtronikAdapter, nowMs: number = Date.now()): Promise<void> {
	writeLog(`Prüfe Tageswechsel und lege Ordner an...`, 'debug', adapter);
	const dateStateId = 'hidden.cop_buckets.last_date';
	await ensureCopObject(adapter, 'hidden', {
		type: 'folder',
		common: { name: 'Hidden System Data' },
		native: {},
	});
	await ensureCopObject(adapter, 'hidden.cop_buckets', {
		type: 'folder',
		common: { name: 'COP Data Buckets' },
		native: {},
	});
	await ensureCopObject(adapter, dateStateId, {
		type: 'state',
		common: { name: 'Last calculation date', type: 'string', role: 'date', read: true, write: false },
		native: {},
	});

	const state = await adapter.getStateAsync(dateStateId);
	const lastDate = state && typeof state.val === 'string' ? state.val : '';

	const currentDate = formatLocalCalendarDate(nowMs);
	const currentMonth = currentDate.substring(0, 7);
	const currentYear = currentDate.substring(0, 4);

	if (lastDate !== currentDate) {
		const lastMonth = lastDate ? lastDate.substring(0, 7) : '';
		const lastYear = lastDate ? lastDate.substring(0, 4) : '';

		for (const cat of COP_CATEGORIES) {
			const [powerAbs, thermalAbs] = await Promise.all([
				getAbsoluteValue(adapter, cat, 'power'),
				getAbsoluteValue(adapter, cat, 'thermal'),
			]);

			await setSnapshot(adapter, cat, 'today', powerAbs, thermalAbs);
			await update7DaysHistory(adapter, cat, powerAbs, thermalAbs, currentDate);

			if (lastMonth !== currentMonth) {
				await setSnapshot(adapter, cat, 'month', powerAbs, thermalAbs);
			}

			if (lastYear !== currentYear) {
				await setSnapshot(adapter, cat, 'year', powerAbs, thermalAbs);
			}
		}

		await adapter.setState(dateStateId, { val: currentDate, ack: true });
		writeLog(`Tageswechsel erkannt. COP-Snapshots für ${currentDate} wurden gesichert.`, 'info', adapter);
	}
}

/**
 * Liest den Endloszähler für eine spezifische Kategorie aus.
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @param category - Die Kategorie (`Total`, `Heating`, `HotWater`, `Cooling`).
 * @param type - Art der Energie (`power` oder `thermal`).
 * @returns Der absolute Wert in kWh.
 */
async function getAbsoluteValue(
	adapter: LuxtronikAdapter,
	category: string,
	type: 'power' | 'thermal',
): Promise<number> {
	const id = `hidden.cop_buckets.${category}_${type}_absolute`;
	await ensureCopObject(adapter, id, {
		type: 'state',
		common: { name: `${category} ${type} Absolute`, type: 'number', role: 'value', read: true, write: false },
		native: {},
	});
	const state = await adapter.getStateAsync(id);
	return readFiniteMeter(state) ?? 0;
}

/**
 * Schreibt einen Zeitraum-Snapshot (heute, Monat, Jahr).
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @param category - Die Kategorie.
 * @param timeframe - Der Zeitraum (`today`, `month`, `year`).
 * @param power - Der zu sichernde Stromwert in kWh.
 * @param thermal - Der zu sichernde Wärme- bzw. Kältewert in kWh.
 */
async function setSnapshot(
	adapter: LuxtronikAdapter,
	category: string,
	timeframe: string,
	power: number,
	thermal: number,
): Promise<void> {
	const powerId = `hidden.cop_buckets.${category}_power_start_${timeframe}`;
	const thermalId = `hidden.cop_buckets.${category}_thermal_start_${timeframe}`;

	await Promise.all([
		ensureCopObject(adapter, powerId, {
			type: 'state',
			common: {
				name: `${category} Power Start ${timeframe}`,
				type: 'number',
				role: 'value',
				read: true,
				write: false,
			},
			native: {},
		}),
		ensureCopObject(adapter, thermalId, {
			type: 'state',
			common: {
				name: `${category} Thermal Start ${timeframe}`,
				type: 'number',
				role: 'value',
				read: true,
				write: false,
			},
			native: {},
		}),
	]);

	await Promise.all([
		adapter.setState(powerId, { val: power, ack: true }),
		adapter.setState(thermalId, { val: thermal, ack: true }),
	]);
}

/**
 * Verwaltet den datierten 7-Kalendertage-Speicher (`version: 2`) als JSON.
 * Erzwingt ein echtes 7-Tage-Kalenderfenster (keine überlebenden Alt-Stützpunkte nach langen Pausen)
 * und bewahrt einen bereits vorhandenen Tagesanfangs-Stützpunkt für `currentDate`.
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @param category - Die Kategorie (`Total`, `Heating`, `HotWater`, `Cooling`).
 * @param currentPower - Der absolute Stromzähler für `currentDate` in kWh.
 * @param currentThermal - Der absolute Wärme-/Kältezähler für `currentDate` in kWh.
 * @param currentDate - Lokales Kalenderdatum (`YYYY-MM-DD`).
 */
async function update7DaysHistory(
	adapter: LuxtronikAdapter,
	category: string,
	currentPower: number,
	currentThermal: number,
	currentDate: string,
): Promise<void> {
	const historyId = `hidden.cop_buckets.${category}_history_7d`;
	await ensureCopObject(adapter, historyId, {
		type: 'state',
		common: { name: `${category} 7 Days History`, type: 'string', role: 'json', read: true, write: false },
		native: {},
	});

	const state = await adapter.getStateAsync(historyId);
	const parsed = parseHistory7dStore(state?.val, historyId, currentDate, adapter);
	const points = [...parsed.store.points];

	if (!points.some(p => p.date === currentDate)) {
		points.push({ date: currentDate, power: currentPower, thermal: currentThermal });
	}

	const { points: prunedPoints } = pruneHistory7dToCalendarWindow(points, currentDate);
	const nextStore: History7dStoreV2 = {
		version: HISTORY_7D_SCHEMA_VERSION,
		points: prunedPoints,
		...(parsed.migratedFromLegacy ? { migratedFromLegacy: true, migratedAt: currentDate } : {}),
	};

	await adapter.setState(historyId, { val: JSON.stringify(nextStore), ack: true });
}

/**
 * Liest die Endloszähler und datierten Snapshots aus, berechnet die Zeitraum-COP/EER-Werte
 * streng aus Energiesummen (`sumThermal / sumPower`) und schreibt die Ergebnisse in die Ziel-States.
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @param category - Die auszulesende Kategorie (`Total`, `Heating`, `HotWater`, `Cooling`).
 * @param nowMs - Referenzzeitpunkt in Unix-Millisekunden.
 */
async function calculateAndWriteCop(
	adapter: LuxtronikAdapter,
	category: string,
	nowMs: number = Date.now(),
): Promise<void> {
	const dpMap: Record<string, Record<string, string>> = {
		Total: { today: 'cop_total_today', '7d': 'cop_total_7d', month: 'cop_total_month', year: 'cop_total_year' },
		Heating: {
			today: 'cop_heating_today',
			'7d': 'cop_heating_7d',
			month: 'cop_heating_month',
			year: 'cop_heating_year',
		},
		HotWater: { today: 'cop_water_today', '7d': 'cop_water_7d', month: 'cop_water_month', year: 'cop_water_year' },
		Cooling: {
			today: 'cop_cooling_today',
			'7d': 'cop_cooling_7d',
			month: 'cop_cooling_month',
			year: 'cop_cooling_year',
		},
	};

	const categoryMap = dpMap[category];
	if (!categoryMap) {
		return;
	}

	const currentDate = formatLocalCalendarDate(nowMs);
	const [currentPower, currentThermal] = await Promise.all([
		getAbsoluteValue(adapter, category, 'power'),
		getAbsoluteValue(adapter, category, 'thermal'),
	]);

	const timeframes = ['today', 'month', 'year'] as const;
	await Promise.all(
		timeframes.map(async tf => {
			const targetId = getDpPath(categoryMap[tf]);
			if (!targetId || !adapter.createdStates.has(targetId)) {
				return;
			}

			const powerStartId = `hidden.cop_buckets.${category}_power_start_${tf}`;
			const thermalStartId = `hidden.cop_buckets.${category}_thermal_start_${tf}`;

			const [pState, tState] = await Promise.all([
				adapter.getStateAsync(powerStartId),
				adapter.getStateAsync(thermalStartId),
			]);

			const pStart = readFiniteMeter(pState) ?? currentPower;
			const tStart = readFiniteMeter(tState) ?? currentThermal;

			const pUsed = currentPower - pStart;
			const tGen = currentThermal - tStart;

			let cop = 0;
			if (pUsed > 0 && tGen >= 0) {
				cop = Math.round((tGen / pUsed) * 100) / 100;
			}

			await adapter.setStateChangedAsync(targetId, { val: cop, ack: true });
		}),
	);

	const target7dId = getDpPath(categoryMap['7d']);
	if (!target7dId || !adapter.createdStates.has(target7dId)) {
		return;
	}

	const historyId = `hidden.cop_buckets.${category}_history_7d`;
	const hState = await adapter.getStateAsync(historyId);
	const parsed = parseHistory7dStore(hState?.val, historyId, currentDate, adapter);
	let points = parsed.store.points;
	let shouldPersist = parsed.needsPersist;

	if (points.length === 0) {
		const seed = await buildTodaySeedPoint(adapter, category, currentDate, currentPower, currentThermal);
		points = [seed];
		shouldPersist = true;
	}

	if (shouldPersist) {
		const repairedStore: History7dStoreV2 = {
			version: HISTORY_7D_SCHEMA_VERSION,
			points,
			...(parsed.migratedFromLegacy ? { migratedFromLegacy: true, migratedAt: currentDate } : {}),
		};
		await adapter.setState(historyId, { val: JSON.stringify(repairedStore), ack: true });
	}

	const oldest = points[0];
	const pUsed = currentPower - oldest.power;
	const tGen = currentThermal - oldest.thermal;

	let cop = 0;
	if (pUsed > 0 && tGen >= 0) {
		cop = Math.round((tGen / pUsed) * 100) / 100;
	}

	await adapter.setStateChangedAsync(target7dId, { val: cop, ack: true });
}
