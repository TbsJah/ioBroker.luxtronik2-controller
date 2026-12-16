import { writeLog } from './logger';
import { getPvStatusSnapshot, isPvBoostActive } from './pvManager';
import { getDpPath } from './stateMapping';
import type { LuxtronikAdapter } from './types';

/** Kostenkategorie für die COP- und Kostenaufteilung. */
export type CostCategory = 'Total' | 'Heating' | 'HotWater' | 'Cooling';

/** Betrachteter Zeitraum für Energiekosten. */
export type CostTimeframe = 'today' | '7d' | 'month' | 'year';

/** Rückwärtskompatibler Status der PV-Deckungsermittlung. */
export type PvShareStatus = 'measured' | 'unknown_fallback' | 'inactive';

/** Fachliche Einordnung, ob der PV-Deckungsanteil direkt gemessen oder über Netzbilanz modelliert wurde. */
export type PvShareAttribution = 'measured' | 'modeled' | 'unknown_fallback' | 'inactive';

/** Konkret angewandte Methode zur Berechnung des PV-Deckungsanteils. */
export type PvShareMethod = 'net_grid_balance' | 'grid_import_wp_ratio' | 'fallback_grid_only' | 'inactive';

/** Quellenprofil zur Anpassung der maximal zulässigen Tarif-Alterung. */
export type TariffAgeProfile = 'quarter_hourly' | 'hourly' | 'daily' | 'static' | 'custom';

/** Maschinenlesbarer Grund, warum für den Strompreis auf den Festtarif-Fallback ausgewichen wurde. */
export type PriceFallbackReason =
	| 'none'
	| 'missing_oid'
	| 'missing_state'
	| 'bad_quality'
	| 'unconfirmed'
	| 'stale'
	| 'invalid_or_implausible'
	| 'read_error';

/** Interne State-ID des Recovery-Journals für unterbrochene Kostenbuchungen. */
export const COST_PENDING_TX_JOURNAL_ID = 'hidden.cop_buckets.cost_pending_tx_json';

/** Interne State-ID für den dokumentierten Messbeginn der Kostenbuckets (`YYYY-MM-DD` oder `'unknown'`). */
export const COST_TRACKING_SINCE_ID = 'hidden.cop_buckets.cost_tracking_since';

/** Kennzahlen zu Kosten und erzeugter/bezogener Energie für einen bestimmten Zeitraum. */
export interface CostPeriodMetrics {
	/** Aufgelaufene Kosten in Euro (bei negativen dynamischen Preisen auch negativ möglich) */
	costEur: number;
	/** Bezogene elektrische Energie in kWh */
	powerKwh: number;
	/** Erzeugte thermische bzw. Kälte-Energie in kWh */
	thermalKwh: number;
	/** Kosten je kWh erzeugter Wärme in Cent (null, wenn noch keine Wärme erzeugt wurde) */
	heatCostCtPerKwh: number | null;
	/** Effektiver gewichteter Durchschnittspreis je kWh Strom in Cent (kann bei negativen Tarifen negativ sein) */
	avgElecPriceCtPerKwh: number | null;
}

/** Zeitfenster- und Datenabdeckungs-Metadaten für einen Kosten-Bewertungszeitraum. */
export interface CostPeriodCoverage {
	/** Lokales Startdatum des bewerteten Fensters (`YYYY-MM-DD`) */
	windowStartDate: string;
	/** Lokales Enddatum des bewerteten Fensters (`YYYY-MM-DD`) */
	windowEndDate: string;
	/** Anzahl abgedeckter Kalendertage innerhalb des Fensters */
	coveredDays: number;
	/** Erwartete Kalendertage des jeweiligen Zeitraums */
	expectedDays: number;
	/** Abdeckungsgrad zwischen 0 und 1 */
	coverageRatio: number;
}

/** Gesamtübersicht zu Messbeginn, Bewertungszeiträumen und fehlenden Zählern. */
export interface CostCoverageSummary {
	/** Dokumentierter Messbeginn der Kostenbuckets (`YYYY-MM-DD`) oder null bei unbekanntem Altbestand */
	trackingSince: string | null;
	/** Ob ein eindeutiger Messbeginn bekannt ist */
	trackingSinceKnown: boolean;
	/** Aktuelles lokales Bewertungsdatum (`YYYY-MM-DD`) */
	evaluationDate: string;
	/** Kategorien, deren Strom- oder Wärmezähler im aktuellen Poll fehlten oder ungültig waren */
	missingMeterCategories: CostCategory[];
	/** Abdeckungs- und Zeitfenster-Metadaten je Zeitraum */
	periods: Record<CostTimeframe, CostPeriodCoverage>;
}

/** Preis-, Tarif-, Qualitäts- und PV-Gewichtungsparameter einer Kostenberechnung. */
export interface CostPricingSnapshot {
	/** Quelle des Strompreises (Festpreis oder externer Datenpunkt) */
	source: 'fixed' | 'external';
	/** Konfigurierte Einheit des externen Tarifs (`'eur'` oder `'ct'`) */
	priceUnit: 'eur' | 'ct';
	/** Effektives Tarif-Altersprofil (`quarter_hourly`, `hourly`, `daily`, `static`, `custom`) */
	priceProfile: TariffAgeProfile;
	/** Maximal zulässiges Tarifalter in Sekunden (0 = Altersprüfung deaktiviert) */
	priceMaxAgeSec: number;
	/** Tatsächliches Alter des externen Tarif-States in Sekunden oder null */
	priceAgeSec: number | null;
	/** Reiner Netzbezugspreis in €/kWh (kann bei negativen dynamischen Preisen negativ sein) */
	gridPriceEurPerKwh: number;
	/** Konfigurierter Fest-/Fallback-Strompreis in €/kWh */
	fallbackPriceEurPerKwh: number;
	/** Entgangene Einspeisevergütung für PV-Strom in €/kWh */
	feedInTariffEurPerKwh: number;
	/** Gibt an, ob der PV-Eigenverbrauchstarif berücksichtigt wird */
	pvTariffActive: boolean;
	/** Berechneter PV-Deckungsanteil (0..1) */
	currentPvShare: number;
	/** Rückwärtskompatibler Status der PV-Deckungsermittlung (`measured`, `unknown_fallback` oder `inactive`) */
	pvShareStatus: PvShareStatus;
	/** Fachliche Zuordnung (`modeled` statt direkter Unterzähler-Messung bei Netzbilanz-Ableitung) */
	pvShareAttribution: PvShareAttribution;
	/** Konkrete Berechnungsmethode für den PV-Deckungsanteil */
	pvShareMethod: PvShareMethod;
	/** Kennzeichnet explizit, ob die PV-Deckung direkt an der WP gemessen wurde (Netzbilanz = false) */
	pvShareMeasuredDirectly: boolean;
	/** true, wenn die PV-Deckung mangels frischer/vollständiger Sensordaten nicht bestimmt werden konnte */
	usedFallbackPvShare: boolean;
	/** Zeitgewichteter effektiver Strompreis in €/kWh */
	effectivePriceEurPerKwh: number;
	/** Gibt an, ob mangels gültiger externer Daten auf den Fallback-Preis zurückgegriffen wurde */
	usedFallbackPrice: boolean;
	/** Strukturierter Grund für einen Preis-Fallback (`'none'` bei regulärem Tarif) */
	priceFallbackReason: PriceFallbackReason;
	/** true, wenn der aktuelle Netzbezugspreis negativ ist */
	isNegativePrice: boolean;
	/** true, wenn der effektive Arbeitspreis negativ ist */
	isNegativeEffectivePrice: boolean;
	/** Optionaler Einheiten-Warnhinweis bei Abweichung zwischen `obj.common.unit` und `cop_price_unit` */
	unitWarning?: string;
}

/** Strukturierte Momentaufnahme aller Kosten-, Preis- und Datenabdeckungskennzahlen. */
export interface CostSummarySnapshot {
	/** Gibt an, ob die Kostenberechnung aktiv ist */
	enabled: boolean;
	/** Zeitstempel der letzten Berechnung in ms */
	updatedAt: number;
	/** Verwendete Währungseinheit (z. B. `'€'`) */
	currency: string;
	/** Preis-, Tarif- und PV-Gewichtungsparameter der aktuellen Berechnung */
	pricing: CostPricingSnapshot;
	/** Datenabdeckung und Bewertungszeiträume für Kostenkarten */
	coverage: CostCoverageSummary;
	/** Kosten- und Energiekennzahlen aufgeteilt nach Kategorie und Zeitraum */
	categories: Record<CostCategory, Record<CostTimeframe, CostPeriodMetrics>>;
}

/** Einzelner Tagesstützpunkt in der 7-Tage-Kostenhistorie. */
interface CostHistoryEntry {
	/** Lokales Kalenderdatum (`YYYY-MM-DD`) */
	date: string;
	/** Absoluter Kostenstand am Tagesbeginn in Euro */
	cost: number;
	/** Absoluter Stromstand am Tagesbeginn in kWh */
	power: number;
	/** Absoluter Wärme-/Kältestand am Tagesbeginn in kWh */
	thermal: number;
}

/** Instanz-Cache zum Überspringen unveränderter Leerlauf-Polls. */
interface CostIdleCache {
	/** Zuletzt verarbeitetes lokales Datum (`YYYY-MM-DD`) */
	lastDateStr: string;
	/** Signatur aller aktiven Preis-, Tarif- und PV-Parameter */
	pricingKey: string;
	/** Signatur aller absoluten Energie-Buckets */
	metersKey: string;
}

/** Geplanter State-Write inkl. Vorher-/Zielwert und Schreibphase. */
interface PlannedCostWrite {
	/** Ziel-State-ID */
	id: string;
	/** Ausgangswert vor dem Commit (für Rollback) */
	prevVal: ioBroker.StateValue;
	/** Neuer Zielwert */
	nextVal: ioBroker.StateValue;
	/** Phase (`data` vor `reference`) */
	phase: 'data' | 'reference';
}

/** Persistenter Journal-Eintrag für Recovery nach Prozessabbruch oder unvollständigem Rollback. */
interface CostJournalEntry {
	/** Ziel-State-ID */
	id: string;
	/** Ausgangswert vor dem Commit */
	prevVal: ioBroker.StateValue;
	/** Zielwert des Commits */
	nextVal: ioBroker.StateValue;
}

/** Versioniertes Recovery-Journal für mehrstufige Kostenbuchungen. */
interface PendingCostJournal {
	/** Schemaversion des Journals */
	version: 1;
	/** Startzeitpunkt der Transaktion in Unix-Millisekunden */
	startedAt: number;
	/** Journalstatus (`pending` vor Abschluss, `rollback_incomplete` bei fehlgeschlagenem Rollback) */
	status: 'pending' | 'rollback_incomplete';
	/** Liste aller beteiligten State-Writes */
	entries: CostJournalEntry[];
}

const CATEGORIES: CostCategory[] = ['Total', 'Heating', 'HotWater', 'Cooling'];
const COST_BUCKET_PREFIX = 'hidden.cop_buckets';
const MIN_PLAUSIBLE_PRICE_EUR = -2;
const MAX_PLAUSIBLE_PRICE_EUR = 5;
const QUARTER_HOURLY_PRICE_MAX_AGE_MS = 60 * 60 * 1000;
const HOURLY_PRICE_MAX_AGE_MS = 2 * 60 * 60 * 1000;
const DAILY_PRICE_MAX_AGE_MS = 26 * 60 * 60 * 1000;
const DEFAULT_EXTERNAL_PRICE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MS_PER_DAY = 86_400_000;
const STRICT_NUMBER_REGEX = /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/;
const HOURLY_TARIFF_OID_HINT_REGEX =
	/(?:tibber|awattar|epex|entsoe|nordpool|spot|hourly|stunde|strompreis_aktuell|current_price|price_now)/i;

const ensuredObjectsByAdapter = new WeakSet<LuxtronikAdapter>();
const idleCacheByAdapter = new WeakMap<LuxtronikAdapter, CostIdleCache>();

/**
 * Gemeinsame Qualitätsprüfung für ioBroker-States: akzeptiert nur vorhandene States
 * ohne gesetztes Fehler-Qualitätskennzeichen (`q === undefined` oder `q === 0`).
 *
 * @param state - Der gelesene ioBroker-State.
 * @returns true, wenn der State existiert und gute Qualität besitzt.
 */
export function hasGoodStateQuality(state: ioBroker.State | null | undefined): boolean {
	return Boolean(state && (state.q === undefined || state.q === null || state.q === 0));
}

/**
 * Prüft, ob ein ioBroker-State nicht als unbestätigte Anforderung (`ack === false`) markiert ist.
 *
 * @param state - Der gelesene ioBroker-State.
 * @returns true, wenn der State existiert und `ack !== false` gilt.
 */
export function hasConfirmedState(state: ioBroker.State | null | undefined): boolean {
	return Boolean(state && state.ack !== false);
}

/**
 * Ermittelt das Alter eines ioBroker-States anhand seines Zeitstempels (`ts`) in Millisekunden.
 *
 * @param state - Der gelesene ioBroker-State.
 * @param nowMs - Aktueller Referenzzeitstempel in Millisekunden.
 * @returns Alter in Millisekunden oder null, falls kein gültiger Zeitstempel vorhanden ist.
 */
export function getStateAgeMs(state: ioBroker.State | null | undefined, nowMs = Date.now()): number | null {
	if (!state || typeof state.ts !== 'number' || !Number.isFinite(state.ts) || state.ts <= 0) {
		return null;
	}
	return Math.max(0, nowMs - state.ts);
}

/**
 * Prüft kombiniert, ob ein State gute Qualität (`q`) besitzt und innerhalb der vorgegebenen Frischegrenze liegt.
 *
 * @param state - Der gelesene ioBroker-State.
 * @param maxAgeMs - Maximal zulässiges Alter in Millisekunden (`<= 0` deaktiviert die Altersprüfung).
 * @param nowMs - Aktueller Referenzzeitstempel in Millisekunden.
 * @returns true, wenn Qualität und Alter zulässig sind.
 */
export function isStateFresh(state: ioBroker.State | null | undefined, maxAgeMs: number, nowMs = Date.now()): boolean {
	if (!hasGoodStateQuality(state)) {
		return false;
	}
	if (!Number.isFinite(maxAgeMs) || maxAgeMs <= 0) {
		return true;
	}
	const ageMs = getStateAgeMs(state, nowMs);
	return ageMs === null || ageMs <= maxAgeMs;
}

/**
 * Prüft den vollständigen Datenvertrag für operative Mess- und Tarifwerte:
 * gute Qualität (`q === 0`), bestätigt (`ack !== false`) und innerhalb der Altersgrenze (`ts`).
 *
 * @param state - Der gelesene ioBroker-State.
 * @param maxAgeMs - Maximal zulässiges Alter in Millisekunden (`<= 0` deaktiviert die Altersprüfung).
 * @param nowMs - Aktueller Referenzzeitstempel in Millisekunden.
 * @returns true, wenn Qualität, Bestätigung und Frische erfüllt sind.
 */
export function isStateConfirmedAndFresh(
	state: ioBroker.State | null | undefined,
	maxAgeMs: number,
	nowMs = Date.now(),
): boolean {
	return hasConfirmedState(state) && isStateFresh(state, maxAgeMs, nowMs);
}

/**
 * Parst eine vollständige endliche Zahl (Punkt oder Komma, inkl. negativer Werte) ohne Resttext.
 *
 * @param val - Roher Eingabewert.
 * @param fallback - Rückgabewert bei fehlender oder ungültiger Zahl.
 * @returns Endliche Zahl oder Fallback.
 */
function parseNumber(val: unknown, fallback: number): number {
	if (typeof val === 'number' && Number.isFinite(val)) {
		return val;
	}
	if (typeof val === 'string') {
		const trimmed = val.trim();
		if (trimmed !== '' && STRICT_NUMBER_REGEX.test(trimmed)) {
			const parsed = Number(trimmed.replace(',', '.'));
			if (Number.isFinite(parsed)) {
				return parsed;
			}
		}
	}
	return fallback;
}

/**
 * Rundet eine Zahl stabil auf die gewünschte Nachkommastellenanzahl.
 *
 * @param val - Zu rundender Wert.
 * @param digits - Anzahl Nachkommastellen (Standard: 4).
 * @returns Gerundeter Wert.
 */
function roundTo(val: number, digits = 4): number {
	const factor = Math.pow(10, digits);
	return Math.round(val * factor) / factor;
}

/**
 * Formatiert ein lokales Datum als `YYYY-MM-DD`.
 *
 * @param date - Referenzdatum (Standard: jetzt).
 * @returns Lokaler Datumsstring `YYYY-MM-DD`.
 */
function getLocalDateStr(date = new Date()): string {
	const y = date.getFullYear();
	const m = String(date.getMonth() + 1).padStart(2, '0');
	const d = String(date.getDate()).padStart(2, '0');
	return `${y}-${m}-${d}`;
}

/**
 * Validiert einen Kalenderdatums-String (`YYYY-MM-DD`) und liefert dessen UTC-Mitternacht in ms.
 *
 * @param dateStr - Zu prüfender Datumsstring.
 * @returns UTC-Mitternachts-Timestamp in ms oder null bei ungültigem Datum.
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
 * Berechnet die inklusive Anzahl Kalendertage zwischen `startDate` und `endDate` (mindestens 1).
 *
 * @param startDate - Startdatum (`YYYY-MM-DD`).
 * @param endDate - Enddatum (`YYYY-MM-DD`).
 * @returns Anzahl Kalendertage inkl. Start- und Endtag.
 */
function countInclusiveCalendarDays(startDate: string, endDate: string): number {
	const startMs = parseCalendarDateUtcMs(startDate);
	const endMs = parseCalendarDateUtcMs(endDate);
	if (startMs === null || endMs === null || endMs < startMs) {
		return 1;
	}
	return Math.round((endMs - startMs) / MS_PER_DAY) + 1;
}

/**
 * Ermittelt das passende Alterslimit für externe Strompreise anhand von expliziter Stundenangabe,
 * optionalem Tarifprofil (`cop_price_profile`) oder OID-Muster (z. B. stündliche Börsenpreise vs. Festtarif).
 *
 * @param cfg - Adapter-Konfiguration.
 * @param oid - Objekt-ID des externen Stromtarifs.
 * @returns Profilkennung und maximales Alter in Millisekunden (`0` = deaktiviert).
 */
function resolveExternalPriceAgePolicy(
	cfg: Record<string, unknown>,
	oid: string,
): { profile: TariffAgeProfile; maxAgeMs: number } {
	if (
		cfg.cop_price_max_age_hours !== undefined &&
		cfg.cop_price_max_age_hours !== null &&
		cfg.cop_price_max_age_hours !== ''
	) {
		const hours = parseNumber(cfg.cop_price_max_age_hours, 24);
		if (hours <= 0) {
			return { profile: 'static', maxAgeMs: 0 };
		}
		return { profile: 'custom', maxAgeMs: Math.round(hours * 3_600_000) };
	}

	const rawProfile = typeof cfg.cop_price_profile === 'string' ? cfg.cop_price_profile.trim().toLowerCase() : '';
	if (rawProfile === 'quarter_hourly' || rawProfile === '15min') {
		return { profile: 'quarter_hourly', maxAgeMs: QUARTER_HOURLY_PRICE_MAX_AGE_MS };
	}
	if (rawProfile === 'hourly') {
		return { profile: 'hourly', maxAgeMs: HOURLY_PRICE_MAX_AGE_MS };
	}
	if (rawProfile === 'daily') {
		return { profile: 'daily', maxAgeMs: DAILY_PRICE_MAX_AGE_MS };
	}
	if (rawProfile === 'static' || rawProfile === 'fixed') {
		return { profile: 'static', maxAgeMs: 0 };
	}

	if (oid && HOURLY_TARIFF_OID_HINT_REGEX.test(oid)) {
		return { profile: 'hourly', maxAgeMs: HOURLY_PRICE_MAX_AGE_MS };
	}

	return { profile: 'daily', maxAgeMs: DEFAULT_EXTERNAL_PRICE_MAX_AGE_MS };
}

/**
 * Prüft best-effort, ob die Objekt-Einheit eines externen Stromtarifs offensichtlich
 * von der konfigurierten `cop_price_unit` (`eur` vs. `ct`) abweicht.
 *
 * @param adapter - Die laufende Adapter-Instanz.
 * @param oid - Objekt-ID des externen Stromtarifs.
 * @param configuredUnit - Konfigurierte Einheit (`'eur'` oder `'ct'`).
 * @returns Warnhinweis bei Konflikt oder undefined.
 */
async function detectTariffUnitWarning(
	adapter: LuxtronikAdapter,
	oid: string,
	configuredUnit: 'eur' | 'ct',
): Promise<string | undefined> {
	if (!oid || typeof adapter.getForeignObjectAsync !== 'function') {
		return undefined;
	}
	try {
		const obj = await adapter.getForeignObjectAsync(oid);
		const rawUnit = (obj?.common as Record<string, unknown> | undefined)?.unit;
		if (typeof rawUnit !== 'string' || rawUnit.trim() === '') {
			return undefined;
		}
		const norm = rawUnit.trim().toLowerCase();
		const looksLikeCent = norm.includes('ct') || norm.includes('cent');
		const looksLikeEur = norm.includes('€') || norm.includes('eur');

		if (configuredUnit === 'eur' && looksLikeCent && !looksLikeEur) {
			return `External tariff '${oid}' reports unit '${rawUnit.trim()}', but adapter expects €/kWh.`;
		}
		if (configuredUnit === 'ct' && looksLikeEur && !looksLikeCent) {
			return `External tariff '${oid}' reports unit '${rawUnit.trim()}', but adapter expects ct/kWh.`;
		}
	} catch {
		// Optionale Einheitenprüfung darf die Kostenberechnung niemals abbrechen
	}
	return undefined;
}

/**
 * Liest einen bestätigten (`ack !== false`), qualitativ gültigen (`q === 0`) numerischen Adapter-State.
 *
 * @param adapter - Die laufende Adapter-Instanz.
 * @param id - Lokale State-ID.
 * @returns Endliche Zahl oder null bei fehlendem, unbestätigtem oder fehlerhaftem State.
 */
async function readStateNumber(adapter: LuxtronikAdapter, id: string): Promise<number | null> {
	const st = await adapter.getStateAsync(id);
	if (
		!st ||
		!hasGoodStateQuality(st) ||
		!hasConfirmedState(st) ||
		st.val === null ||
		st.val === undefined ||
		st.val === ''
	) {
		return null;
	}
	const num = parseNumber(st.val, NaN);
	return Number.isFinite(num) ? num : null;
}

/**
 * Prüft, ob ein Ziel-Datenpunkt in `adapter.createdStates` aktiviert ist.
 *
 * @param adapter - Die laufende Adapter-Instanz.
 * @param dp - Ziel-State-Pfad.
 * @returns true, wenn der State beschrieben werden soll.
 */
function isTargetStateAvailable(adapter: LuxtronikAdapter, dp: string | undefined): dp is string {
	if (!dp) {
		return false;
	}
	if (!adapter.createdStates || adapter.createdStates.size === 0) {
		return true;
	}
	return adapter.createdStates.has(dp);
}

/**
 * Stellt einmalig pro Adapter-Start sicher, dass alle versteckten Kosten-Bucket- und Journal-Objekte existieren.
 *
 * @param adapter - Die laufende Adapter-Instanz.
 */
async function ensureCostBucketObjects(adapter: LuxtronikAdapter): Promise<void> {
	if (ensuredObjectsByAdapter.has(adapter)) {
		return;
	}

	await adapter.setObjectNotExistsAsync('hidden', {
		type: 'folder',
		common: { name: 'Hidden System Data' },
		native: {},
	});
	await adapter.setObjectNotExistsAsync(COST_BUCKET_PREFIX, {
		type: 'folder',
		common: { name: 'COP Data Buckets' },
		native: {},
	});

	const objectOps: Promise<unknown>[] = [
		adapter.setObjectNotExistsAsync(`${COST_BUCKET_PREFIX}.cost_last_date`, {
			type: 'state',
			common: { name: 'Last cost rollover date', type: 'string', role: 'text', read: true, write: false },
			native: {},
		}),
		adapter.setObjectNotExistsAsync(COST_PENDING_TX_JOURNAL_ID, {
			type: 'state',
			common: { name: 'Pending cost booking journal', type: 'string', role: 'json', read: true, write: false },
			native: {},
		}),
		adapter.setObjectNotExistsAsync(COST_TRACKING_SINCE_ID, {
			type: 'state',
			common: { name: 'Cost bucket tracking start date', type: 'string', role: 'date', read: true, write: false },
			native: {},
		}),
	];

	for (const cat of CATEGORIES) {
		const numericIds = [
			`${cat}_cost_absolute`,
			`${cat}_cost_last_power`,
			`${cat}_cost_last_thermal`,
			`${cat}_cost_start_today`,
			`${cat}_cost_start_month`,
			`${cat}_cost_start_year`,
			`${cat}_cost_power_start_today`,
			`${cat}_cost_power_start_month`,
			`${cat}_cost_power_start_year`,
			`${cat}_cost_thermal_start_today`,
			`${cat}_cost_thermal_start_month`,
			`${cat}_cost_thermal_start_year`,
		];
		for (const suffix of numericIds) {
			objectOps.push(
				adapter.setObjectNotExistsAsync(`${COST_BUCKET_PREFIX}.${suffix}`, {
					type: 'state',
					common: { name: suffix, type: 'number', role: 'value', read: true, write: false },
					native: {},
				}),
			);
		}
		objectOps.push(
			adapter.setObjectNotExistsAsync(`${COST_BUCKET_PREFIX}.${cat}_cost_history_7d`, {
				type: 'state',
				common: { name: `${cat} 7d cost history`, type: 'string', role: 'json', read: true, write: false },
				native: {},
			}),
		);
	}

	await Promise.all(objectOps);
	ensuredObjectsByAdapter.add(adapter);
}

/**
 * Stellt sicher, dass der Beginn der Kostenaufzeichnung dokumentiert ist, ohne bestehenden
 * Alt-Buckets ein erfundenes Startdatum zuzuweisen.
 *
 * @param adapter - Die laufende Adapter-Instanz.
 * @param todayStr - Aktuelles lokales Kalenderdatum (`YYYY-MM-DD`).
 * @param lastDateStr - Zuletzt gespeichertes Rollover-Datum.
 * @returns Dokumentiertes Startdatum (`YYYY-MM-DD`) oder null bei unbekanntem Altbestand.
 */
async function ensureCostTrackingStartDate(
	adapter: LuxtronikAdapter,
	todayStr: string,
	lastDateStr: string,
): Promise<string | null> {
	const existing = await adapter.getStateAsync(COST_TRACKING_SINCE_ID);
	if (typeof existing?.val === 'string') {
		const trimmed = existing.val.trim();
		if (trimmed === 'unknown') {
			return null;
		}
		if (parseCalendarDateUtcMs(trimmed) !== null) {
			return trimmed;
		}
	}

	if (lastDateStr && parseCalendarDateUtcMs(lastDateStr) !== null && lastDateStr !== todayStr) {
		await adapter.setState(COST_TRACKING_SINCE_ID, { val: 'unknown', ack: true });
		return null;
	}

	const totalCostAbs = await readStateNumber(adapter, `${COST_BUCKET_PREFIX}.Total_cost_absolute`);
	if (totalCostAbs !== null && Math.abs(totalCostAbs) > 0) {
		await adapter.setState(COST_TRACKING_SINCE_ID, { val: 'unknown', ack: true });
		return null;
	}

	await adapter.setState(COST_TRACKING_SINCE_ID, { val: todayStr, ack: true });
	return todayStr;
}

/**
 * Prüft vor Beginn einer neuen Kostenbuchung, ob ein offenes Recovery-Journal aus einem
 * Prozessabbruch oder einem unvollständigen Rollback vorliegt, und stellt einen konsistenten Zustand her.
 *
 * @param adapter - Die laufende Adapter-Instanz.
 * @returns true, wenn eine Wiederherstellung stattgefunden hat (invalidiert den Leerlauf-Cache).
 */
async function recoverInterruptedCostJournal(adapter: LuxtronikAdapter): Promise<boolean> {
	let journalState: ioBroker.State | null | undefined;
	try {
		journalState = await adapter.getStateAsync(COST_PENDING_TX_JOURNAL_ID);
	} catch {
		return false;
	}

	if (!journalState || typeof journalState.val !== 'string' || journalState.val.trim() === '') {
		return false;
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(journalState.val);
	} catch {
		writeLog('[Cost] Clearing corrupted pending cost booking journal.', 'warn', adapter);
		await adapter.setState(COST_PENDING_TX_JOURNAL_ID, { val: '', ack: true }).catch(() => undefined);
		idleCacheByAdapter.delete(adapter);
		return true;
	}

	const journal = parsed as Partial<PendingCostJournal>;
	if (journal.version !== 1 || !Array.isArray(journal.entries) || journal.entries.length === 0) {
		await adapter.setState(COST_PENDING_TX_JOURNAL_ID, { val: '', ack: true }).catch(() => undefined);
		idleCacheByAdapter.delete(adapter);
		return true;
	}

	// Prüfen, ob alle Zielwerte bereits vollständig geschrieben wurden (Crash erst beim Löschen des Journals)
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
			'[Cost] Recovery journal found already-committed transaction; clearing stale journal.',
			'info',
			adapter,
		);
		await adapter.setState(COST_PENDING_TX_JOURNAL_ID, { val: '', ack: true }).catch(() => undefined);
		idleCacheByAdapter.delete(adapter);
		return true;
	}

	writeLog(
		`[Cost] Recovering interrupted cost transaction (${journal.entries.length} state(s), status=${String(journal.status)}).`,
		'warn',
		adapter,
	);

	const remainingFailed: CostJournalEntry[] = [];
	for (let i = journal.entries.length - 1; i >= 0; i--) {
		const entry = journal.entries[i];
		try {
			await adapter.setState(entry.id, { val: entry.prevVal, ack: true });
		} catch (rbErr: unknown) {
			const rbMsg = rbErr instanceof Error ? rbErr.message : String(rbErr);
			writeLog(`[Cost] Journal recovery failed for state '${entry.id}': ${rbMsg}`, 'error', adapter);
			remainingFailed.unshift(entry);
		}
	}

	if (remainingFailed.length === 0) {
		await adapter.setState(COST_PENDING_TX_JOURNAL_ID, { val: '', ack: true }).catch(() => undefined);
		writeLog('[Cost] Interrupted cost transaction recovered cleanly.', 'info', adapter);
	} else {
		const nextJournal: PendingCostJournal = {
			version: 1,
			startedAt: typeof journal.startedAt === 'number' ? journal.startedAt : Date.now(),
			status: 'rollback_incomplete',
			entries: remainingFailed,
		};
		await adapter
			.setState(COST_PENDING_TX_JOURNAL_ID, { val: JSON.stringify(nextJournal), ack: true })
			.catch(() => undefined);
	}

	idleCacheByAdapter.delete(adapter);
	return true;
}

/**
 * Ermittelt den aktuellen Netzstrompreis (€/kWh, inkl. negativer dynamischer Preise),
 * den modellierten PV-Eigenverbrauchsanteil (0..1) und den resultierenden effektiven Arbeitspreis.
 * Prüft bei externen Tarifen Qualität (`q === 0`), Bestätigung (`ack !== false`), quellenabhängige
 * Frische (`ts`) sowie Einheitenplausibilität und greift sonst transparent auf den Fallback-Tarif zurück.
 *
 * @param adapter - Die laufende Adapter-Instanz.
 * @returns Aktuelle Preis-, Qualitäts- und PV-Gewichtungsparameter.
 */
async function resolveCurrentPricing(adapter: LuxtronikAdapter): Promise<CostPricingSnapshot> {
	const cfg = adapter.config as unknown as Record<string, unknown>;
	const source: 'fixed' | 'external' = cfg.cop_price_source === 'external' ? 'external' : 'fixed';
	const priceUnit: 'eur' | 'ct' = cfg.cop_price_unit === 'ct' ? 'ct' : 'eur';
	const fixedPriceEur = Math.max(0, parseNumber(cfg.cop_price_fixed_eur, 0.32));
	const feedInTariffEur = Math.max(0, parseNumber(cfg.cop_pv_feed_in_tariff_eur, 0.082));
	const pvTariffActive = cfg.cop_pv_use_feed_in_tariff === true;

	const oid = typeof cfg.cop_price_oid === 'string' ? cfg.cop_price_oid.trim() : '';
	const agePolicy =
		source === 'external'
			? resolveExternalPriceAgePolicy(cfg, oid)
			: { profile: 'static' as TariffAgeProfile, maxAgeMs: 0 };

	let gridPriceEur = fixedPriceEur;
	let usedFallbackPrice = false;
	let priceFallbackReason: PriceFallbackReason = 'none';
	let priceAgeSec: number | null = null;
	let unitWarning: string | undefined;

	if (source === 'external') {
		if (!oid) {
			usedFallbackPrice = true;
			priceFallbackReason = 'missing_oid';
		} else {
			try {
				const [st, detectedUnitWarning] = await Promise.all([
					adapter.getForeignStateAsync(oid),
					detectTariffUnitWarning(adapter, oid, priceUnit),
				]);
				unitWarning = detectedUnitWarning;
				if (unitWarning) {
					writeLog(`[Cost] ${unitWarning}`, 'warn', adapter);
				}

				const ageMs = getStateAgeMs(st);
				priceAgeSec = ageMs !== null ? Math.round(ageMs / 1000) : null;

				if (!st || st.val === null || st.val === undefined || st.val === '') {
					usedFallbackPrice = true;
					priceFallbackReason = 'missing_state';
					writeLog(
						`[Cost] External tariff '${oid}' has no value. Using fixed fallback price.`,
						'warn',
						adapter,
					);
				} else if (!hasGoodStateQuality(st)) {
					usedFallbackPrice = true;
					priceFallbackReason = 'bad_quality';
					writeLog(
						`[Cost] Ignoring external tariff '${oid}' due to bad quality flag (q=${String(st.q)}). Using fixed fallback price.`,
						'warn',
						adapter,
					);
				} else if (!hasConfirmedState(st)) {
					usedFallbackPrice = true;
					priceFallbackReason = 'unconfirmed';
					writeLog(
						`[Cost] Ignoring unconfirmed external tariff '${oid}' (ack=false). Using fixed fallback price.`,
						'warn',
						adapter,
					);
				} else if (!isStateFresh(st, agePolicy.maxAgeMs)) {
					usedFallbackPrice = true;
					priceFallbackReason = 'stale';
					const ageMin = Math.round((ageMs ?? 0) / 60_000);
					writeLog(
						`[Cost] Ignoring stale external tariff '${oid}' (age ${ageMin} min > ${Math.round(agePolicy.maxAgeMs / 60_000)} min, profile=${agePolicy.profile}). Using fixed fallback price.`,
						'warn',
						adapter,
					);
				} else {
					const raw = parseNumber(st.val, NaN);
					const normalizedEur = priceUnit === 'ct' ? raw / 100 : raw;
					if (
						Number.isFinite(normalizedEur) &&
						normalizedEur >= MIN_PLAUSIBLE_PRICE_EUR &&
						normalizedEur <= MAX_PLAUSIBLE_PRICE_EUR
					) {
						gridPriceEur = normalizedEur;
					} else {
						usedFallbackPrice = true;
						priceFallbackReason = 'invalid_or_implausible';
						writeLog(
							`[Cost] External tariff '${oid}' value '${String(st.val)}' (${priceUnit}) is invalid or outside [${MIN_PLAUSIBLE_PRICE_EUR}, ${MAX_PLAUSIBLE_PRICE_EUR}] €/kWh. Using fixed fallback price.`,
							'warn',
							adapter,
						);
					}
				}
			} catch {
				usedFallbackPrice = true;
				priceFallbackReason = 'read_error';
			}
		}
	}

	let currentPvShare = 0;
	let pvShareStatus: PvShareStatus = 'inactive';
	let pvShareAttribution: PvShareAttribution = 'inactive';
	let pvShareMethod: PvShareMethod = 'inactive';
	let usedFallbackPvShare = false;

	if (pvTariffActive) {
		const pvSnap = getPvStatusSnapshot(adapter);
		if (pvSnap.enabled && pvSnap.sensors.mandatoryFresh) {
			if (pvSnap.surplus.netGridW >= 0) {
				// Haus-Netzbilanz ohne Netzbezug: modellierte 100-%-Zuordnung aus PV / Hausbatterie
				currentPvShare = 1;
				pvShareStatus = 'measured';
				pvShareAttribution = 'modeled';
				pvShareMethod = 'net_grid_balance';
			} else if (pvSnap.sensors.wpConfigured && pvSnap.surplus.wpPowerW > 50) {
				// Mischbetrieb: konservativ modellierter Anteil aus Netzbezug relativ zur WP-Leistung
				const gridImportW = Math.abs(pvSnap.surplus.netGridW);
				const gridShare = Math.min(1, gridImportW / pvSnap.surplus.wpPowerW);
				currentPvShare = roundTo(Math.max(0, 1 - gridShare), 3);
				pvShareStatus = 'measured';
				pvShareAttribution = 'modeled';
				pvShareMethod = 'grid_import_wp_ratio';
			} else {
				// Netzbezug liegt vor, aber WP-Leistung ist unbekannt/zu gering -> konservativer Netzstrom-Fallback
				currentPvShare = 0;
				pvShareStatus = 'unknown_fallback';
				pvShareAttribution = 'unknown_fallback';
				pvShareMethod = 'fallback_grid_only';
				usedFallbackPvShare = true;
				if (isPvBoostActive(adapter)) {
					writeLog(
						'[Cost] PV coverage unknown during active PV boost (grid import present without valid WP power measurement). Falling back to grid tariff (currentPvShare=0).',
						'debug',
						adapter,
					);
				}
			}
		} else {
			// PV-Management deaktiviert oder Pflichtsensoren veraltet/fehlend -> konservativer Netzstrom-Fallback
			currentPvShare = 0;
			pvShareStatus = 'unknown_fallback';
			pvShareAttribution = 'unknown_fallback';
			pvShareMethod = 'fallback_grid_only';
			usedFallbackPvShare = true;
			if (isPvBoostActive(adapter)) {
				writeLog(
					'[Cost] PV coverage unknown during active PV boost (PV sensors missing or stale). Falling back to grid tariff (currentPvShare=0).',
					'debug',
					adapter,
				);
			}
		}
	}

	const effectivePriceEur = pvTariffActive
		? currentPvShare * feedInTariffEur + (1 - currentPvShare) * gridPriceEur
		: gridPriceEur;

	const roundedGridPrice = roundTo(gridPriceEur, 4);
	const roundedEffectivePrice = roundTo(effectivePriceEur, 4);

	return {
		source,
		priceUnit,
		priceProfile: agePolicy.profile,
		priceMaxAgeSec: Math.round(agePolicy.maxAgeMs / 1000),
		priceAgeSec,
		gridPriceEurPerKwh: roundedGridPrice,
		fallbackPriceEurPerKwh: roundTo(fixedPriceEur, 4),
		feedInTariffEurPerKwh: roundTo(feedInTariffEur, 4),
		pvTariffActive,
		currentPvShare: roundTo(currentPvShare, 3),
		pvShareStatus,
		pvShareAttribution,
		pvShareMethod,
		pvShareMeasuredDirectly: false,
		usedFallbackPvShare,
		effectivePriceEurPerKwh: roundedEffectivePrice,
		usedFallbackPrice,
		priceFallbackReason,
		isNegativePrice: roundedGridPrice < 0,
		isNegativeEffectivePrice: roundedEffectivePrice < 0,
		...(unitWarning ? { unitWarning } : {}),
	};
}

/**
 * Erzeugt die aufbereiteten Kosten- und spezifischen Preismetriken für einen Zeitraum.
 * Erhält negative Kosten/Gutschriften aus negativen dynamischen Strompreisen unverfälscht.
 *
 * @param costEur - Aufgelaufene Kosten in Euro (positiv oder negativ).
 * @param powerKwh - Bezogene elektrische Energie in kWh.
 * @param thermalKwh - Erzeugte thermische bzw. Kälte-Energie in kWh.
 * @returns Aufbereitete Kennzahlen für das Zeitraum-Objekt.
 */
function buildMetrics(costEur: number, powerKwh: number, thermalKwh: number): CostPeriodMetrics {
	const safeCost = roundTo(costEur, 2);
	const safePower = Math.max(0, roundTo(powerKwh, 2));
	const safeThermal = Math.max(0, roundTo(thermalKwh, 2));

	return {
		costEur: safeCost,
		powerKwh: safePower,
		thermalKwh: safeThermal,
		heatCostCtPerKwh: safeThermal > 0.05 ? roundTo((costEur / safeThermal) * 100, 2) : null,
		avgElecPriceCtPerKwh: safePower > 0.01 ? roundTo((costEur / safePower) * 100, 2) : null,
	};
}

/**
 * Parst, validiert, dedupliziert und sortiert die 7-Tage-Kostenhistorie sicher nach gültigen Kalenderdaten.
 *
 * @param raw - Gelesener ioBroker-State der Kostenhistorie.
 * @returns Aufsteigend sortierte, valide Tagesstützpunkte.
 */
function parseHistory(raw: ioBroker.State | null | undefined): CostHistoryEntry[] {
	if (!raw || typeof raw.val !== 'string' || raw.val.trim() === '') {
		return [];
	}
	try {
		const parsed: unknown = JSON.parse(raw.val);
		if (!Array.isArray(parsed)) {
			return [];
		}
		const byDate = new Map<string, CostHistoryEntry>();
		for (const item of parsed) {
			if (!item || typeof item !== 'object' || Array.isArray(item)) {
				continue;
			}
			const e = item as Record<string, unknown>;
			if (
				typeof e.date === 'string' &&
				parseCalendarDateUtcMs(e.date) !== null &&
				typeof e.cost === 'number' &&
				Number.isFinite(e.cost) &&
				typeof e.power === 'number' &&
				Number.isFinite(e.power) &&
				e.power >= 0 &&
				typeof e.thermal === 'number' &&
				Number.isFinite(e.thermal) &&
				e.thermal >= 0
			) {
				const cleanDate = e.date.trim();
				if (!byDate.has(cleanDate)) {
					byDate.set(cleanDate, {
						date: cleanDate,
						cost: e.cost,
						power: e.power,
						thermal: e.thermal,
					});
				}
			}
		}
		return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
	} catch {
		return [];
	}
}

/**
 * Ermittelt die Zeitfenster- und Datenabdeckungs-Metadaten für alle vier Auswertungszeiträume.
 *
 * @param now - Aktuelles lokales Datum.
 * @param todayStr - Aktuelles Datum als `YYYY-MM-DD`.
 * @param trackingSince - Dokumentierter Messbeginn (`YYYY-MM-DD`) oder null.
 * @param oldest7dDate - Ältester vorhandener Stützpunkt im 7-Tage-Fenster (`YYYY-MM-DD`).
 * @param missingMeterCategories - Kategorien mit im aktuellen Poll fehlenden Zählern.
 * @returns Strukturierte Abdeckungsübersicht für Kostenkarten.
 */
function buildCoverageSummary(
	now: Date,
	todayStr: string,
	trackingSince: string | null,
	oldest7dDate: string,
	missingMeterCategories: CostCategory[],
): CostCoverageSummary {
	const monthStartStr = `${todayStr.slice(0, 7)}-01`;
	const yearStartStr = `${todayStr.slice(0, 4)}-01-01`;

	const expectedMonthDays = now.getDate();
	const expectedYearDays = countInclusiveCalendarDays(yearStartStr, todayStr);

	const effectiveMonthStart = trackingSince && trackingSince > monthStartStr ? trackingSince : monthStartStr;
	const effectiveYearStart = trackingSince && trackingSince > yearStartStr ? trackingSince : yearStartStr;

	const covered7dDays = Math.min(7, countInclusiveCalendarDays(oldest7dDate, todayStr));
	const coveredMonthDays = Math.min(expectedMonthDays, countInclusiveCalendarDays(effectiveMonthStart, todayStr));
	const coveredYearDays = Math.min(expectedYearDays, countInclusiveCalendarDays(effectiveYearStart, todayStr));

	return {
		trackingSince,
		trackingSinceKnown: trackingSince !== null,
		evaluationDate: todayStr,
		missingMeterCategories,
		periods: {
			today: {
				windowStartDate: todayStr,
				windowEndDate: todayStr,
				coveredDays: 1,
				expectedDays: 1,
				coverageRatio: 1,
			},
			'7d': {
				windowStartDate: oldest7dDate,
				windowEndDate: todayStr,
				coveredDays: covered7dDays,
				expectedDays: 7,
				coverageRatio: roundTo(covered7dDays / 7, 3),
			},
			month: {
				windowStartDate: effectiveMonthStart,
				windowEndDate: todayStr,
				coveredDays: coveredMonthDays,
				expectedDays: expectedMonthDays,
				coverageRatio: roundTo(coveredMonthDays / Math.max(1, expectedMonthDays), 3),
			},
			year: {
				windowStartDate: effectiveYearStart,
				windowEndDate: todayStr,
				coveredDays: coveredYearDays,
				expectedDays: expectedYearDays,
				coverageRatio: roundTo(coveredYearDays / Math.max(1, expectedYearDays), 3),
			},
		},
	};
}

/**
 * Schreibt vor Beginn ein versioniertes Recovery-Journal, führt anschließend zuerst alle
 * Kosten-/Snapshot-/Ausgabe-States (`data`) und danach die Zähler-/Datumsreferenzen (`reference`) aus.
 * Bei einem Schreibfehler werden bereits geschriebene States in umgekehrter Reihenfolge zurückgesetzt;
 * schlägt auch ein Rollback fehl oder stürzt der Prozess ab, sichert das Journal die Wiederherstellung
 * im nächsten Poll.
 *
 * @param adapter - Die laufende Adapter-Instanz.
 * @param plannedWrites - Geplante State-Änderungen mit Vorher-/Nachher-Werten.
 */
async function executeCostWritesWithJournalAndRollback(
	adapter: LuxtronikAdapter,
	plannedWrites: PlannedCostWrite[],
): Promise<void> {
	const dataWrites = plannedWrites.filter(w => w.phase === 'data' && w.prevVal !== w.nextVal);
	const refWrites = plannedWrites.filter(w => w.phase === 'reference' && w.prevVal !== w.nextVal);
	const orderedWrites = [...dataWrites, ...refWrites];

	if (orderedWrites.length === 0) {
		return;
	}

	const journalEntries: CostJournalEntry[] = orderedWrites.map(w => ({
		id: w.id,
		prevVal: w.prevVal,
		nextVal: w.nextVal,
	}));
	const journal: PendingCostJournal = {
		version: 1,
		startedAt: Date.now(),
		status: 'pending',
		entries: journalEntries,
	};

	await adapter.setState(COST_PENDING_TX_JOURNAL_ID, { val: JSON.stringify(journal), ack: true });

	const appliedWrites: CostJournalEntry[] = [];

	try {
		for (const write of orderedWrites) {
			await adapter.setState(write.id, { val: write.nextVal, ack: true });
			appliedWrites.push({ id: write.id, prevVal: write.prevVal, nextVal: write.nextVal });
		}

		try {
			await adapter.setState(COST_PENDING_TX_JOURNAL_ID, { val: '', ack: true });
		} catch (clearErr: unknown) {
			const clearMsg = clearErr instanceof Error ? clearErr.message : String(clearErr);
			writeLog(`[Cost] Could not clear completed cost booking journal: ${clearMsg}`, 'warn', adapter);
		}
	} catch (err: unknown) {
		const failedRollbacks: CostJournalEntry[] = [];
		for (let i = appliedWrites.length - 1; i >= 0; i--) {
			const entry = appliedWrites[i];
			try {
				await adapter.setState(entry.id, { val: entry.prevVal, ack: true });
			} catch (rbErr: unknown) {
				const rbMsg = rbErr instanceof Error ? rbErr.message : String(rbErr);
				writeLog(`[Cost] Best-effort rollback failed for state '${entry.id}': ${rbMsg}`, 'error', adapter);
				failedRollbacks.unshift(entry);
			}
		}

		if (failedRollbacks.length === 0) {
			await adapter.setState(COST_PENDING_TX_JOURNAL_ID, { val: '', ack: true }).catch(() => undefined);
		} else {
			const incompleteJournal: PendingCostJournal = {
				version: 1,
				startedAt: journal.startedAt,
				status: 'rollback_incomplete',
				entries: failedRollbacks,
			};
			await adapter
				.setState(COST_PENDING_TX_JOURNAL_ID, { val: JSON.stringify(incompleteJournal), ack: true })
				.catch(() => undefined);
		}

		throw err;
	}
}

/**
 * Berechnet zeitgewichtete Strom- und Wärmekosten anhand der neuen Energie-Deltas
 * aus `hidden.cop_buckets.<Kategorie>_power_absolute` / `_thermal_absolute` und
 * publiziert sowohl Einzel-States als auch `cost_summary_json` inkl. Tarifqualität,
 * modellierter PV-Zuordnung und Bewertungszeitraum-Abdeckung für `<luxtronik-cop-cockpit>`.
 *
 * @param adapter - Die laufende Adapter-Instanz.
 */
export async function processCostData(adapter: LuxtronikAdapter): Promise<void> {
	const cfg = adapter.config as unknown as Record<string, unknown>;
	if (cfg.cop_calculation_active !== true || cfg.cop_cost_active !== true) {
		return;
	}

	try {
		await ensureCostBucketObjects(adapter);

		// Etwaige unterbrochene Buchungen aus Absturz oder fehlgeschlagenem Rollback zuerst bereinigen
		const recovered = await recoverInterruptedCostJournal(adapter);

		const pricing = await resolveCurrentPricing(adapter);
		const now = new Date();
		const todayStr = getLocalDateStr(now);
		const cutoff7dStr = getLocalDateStr(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6));

		const [lastDateState, ...absValues] = await Promise.all([
			adapter.getStateAsync(`${COST_BUCKET_PREFIX}.cost_last_date`),
			...CATEGORIES.flatMap(cat => [
				readStateNumber(adapter, `${COST_BUCKET_PREFIX}.${cat}_power_absolute`),
				readStateNumber(adapter, `${COST_BUCKET_PREFIX}.${cat}_thermal_absolute`),
			]),
		]);

		const lastDateStr = typeof lastDateState?.val === 'string' ? lastDateState.val.trim() : '';
		const absByCategory = {} as Record<CostCategory, { power: number | null; thermal: number | null }>;
		const missingMeterCategories: CostCategory[] = [];

		for (let i = 0; i < CATEGORIES.length; i++) {
			const cat = CATEGORIES[i];
			const powerVal = absValues[i * 2];
			const thermalVal = absValues[i * 2 + 1];
			absByCategory[cat] = {
				power: powerVal,
				thermal: thermalVal,
			};
			if (powerVal === null || thermalVal === null) {
				missingMeterCategories.push(cat);
			}
		}

		// Schnellpfad im Leerlauf: Datum, Zählerstände sowie alle Tarif-/Konfigurationsparameter unverändert
		const pricingKey = [
			pricing.source,
			pricing.priceUnit,
			pricing.priceProfile,
			pricing.priceMaxAgeSec,
			pricing.gridPriceEurPerKwh,
			pricing.fallbackPriceEurPerKwh,
			pricing.feedInTariffEurPerKwh,
			pricing.pvTariffActive,
			pricing.currentPvShare,
			pricing.pvShareStatus,
			pricing.pvShareAttribution,
			pricing.pvShareMethod,
			pricing.effectivePriceEurPerKwh,
			pricing.usedFallbackPrice,
			pricing.priceFallbackReason,
			pricing.unitWarning ?? '',
		].join('|');
		const metersKey = CATEGORIES.map(
			c => `${absByCategory[c].power ?? 'null'}:${absByCategory[c].thermal ?? 'null'}`,
		).join('|');
		const prevCache = idleCacheByAdapter.get(adapter);
		if (
			!recovered &&
			prevCache &&
			lastDateStr === todayStr &&
			prevCache.lastDateStr === todayStr &&
			prevCache.pricingKey === pricingKey &&
			prevCache.metersKey === metersKey
		) {
			return;
		}

		const trackingSince = await ensureCostTrackingStartDate(adapter, todayStr, lastDateStr);

		const isNewDay = Boolean(lastDateStr) && lastDateStr !== todayStr;
		const isNewMonth = isNewDay && lastDateStr.slice(0, 7) !== todayStr.slice(0, 7);
		const isNewYear = isNewDay && lastDateStr.slice(0, 4) !== todayStr.slice(0, 4);

		const categoryResults = {} as Record<CostCategory, Record<CostTimeframe, CostPeriodMetrics>>;
		const plannedWrites: PlannedCostWrite[] = [];
		let totalOldest7dDate = todayStr;

		for (const cat of CATEGORIES) {
			const [
				prevPower,
				prevThermal,
				prevCost,
				startCostToday,
				startCostMonth,
				startCostYear,
				startPowerToday,
				startPowerMonth,
				startPowerYear,
				startThermalToday,
				startThermalMonth,
				startThermalYear,
				historyState,
			] = await Promise.all([
				readStateNumber(adapter, `${COST_BUCKET_PREFIX}.${cat}_cost_last_power`),
				readStateNumber(adapter, `${COST_BUCKET_PREFIX}.${cat}_cost_last_thermal`),
				readStateNumber(adapter, `${COST_BUCKET_PREFIX}.${cat}_cost_absolute`),
				readStateNumber(adapter, `${COST_BUCKET_PREFIX}.${cat}_cost_start_today`),
				readStateNumber(adapter, `${COST_BUCKET_PREFIX}.${cat}_cost_start_month`),
				readStateNumber(adapter, `${COST_BUCKET_PREFIX}.${cat}_cost_start_year`),
				readStateNumber(adapter, `${COST_BUCKET_PREFIX}.${cat}_cost_power_start_today`),
				readStateNumber(adapter, `${COST_BUCKET_PREFIX}.${cat}_cost_power_start_month`),
				readStateNumber(adapter, `${COST_BUCKET_PREFIX}.${cat}_cost_power_start_year`),
				readStateNumber(adapter, `${COST_BUCKET_PREFIX}.${cat}_cost_thermal_start_today`),
				readStateNumber(adapter, `${COST_BUCKET_PREFIX}.${cat}_cost_thermal_start_month`),
				readStateNumber(adapter, `${COST_BUCKET_PREFIX}.${cat}_cost_thermal_start_year`),
				adapter.getStateAsync(`${COST_BUCKET_PREFIX}.${cat}_cost_history_7d`),
			]);

			const rawPower = absByCategory[cat].power;
			const rawThermal = absByCategory[cat].thermal;
			const baseCost = prevCost ?? 0;

			// Fehlender Zählerstand (null) wird strikt von echtem Zählerstand 0 unterschieden:
			// Kein Delta buchen und bestehende Referenz unverändert erhalten.
			const deltaPower =
				rawPower !== null && prevPower !== null && rawPower > prevPower ? rawPower - prevPower : 0;
			const deltaCost = deltaPower * pricing.effectivePriceEurPerKwh;
			const nextCost = roundTo(baseCost + deltaCost, 6);

			const effectivePower = rawPower ?? prevPower ?? 0;
			const effectiveThermal = rawThermal ?? prevThermal ?? 0;

			let cStartToday = startCostToday ?? nextCost;
			let cStartMonth = startCostMonth ?? nextCost;
			let cStartYear = startCostYear ?? nextCost;
			let pStartToday = startPowerToday ?? effectivePower;
			let pStartMonth = startPowerMonth ?? effectivePower;
			let pStartYear = startPowerYear ?? effectivePower;
			let tStartToday = startThermalToday ?? effectiveThermal;
			let tStartMonth = startThermalMonth ?? effectiveThermal;
			let tStartYear = startThermalYear ?? effectiveThermal;

			const prevHistoryStr = typeof historyState?.val === 'string' ? historyState.val : '';
			let history = parseHistory(historyState);
			let historyChanged = false;

			if (!lastDateStr) {
				history = [{ date: todayStr, cost: nextCost, power: effectivePower, thermal: effectiveThermal }];
				historyChanged = true;
			} else if (isNewDay) {
				// Tageswechsel: Stände VOR dem ersten Poll des neuen Tages als Tagesstart und 7d-Stützpunkt sichern
				cStartToday = baseCost;
				pStartToday = prevPower ?? effectivePower;
				tStartToday = prevThermal ?? effectiveThermal;

				if (isNewMonth) {
					cStartMonth = baseCost;
					pStartMonth = prevPower ?? effectivePower;
					tStartMonth = prevThermal ?? effectiveThermal;
				}
				if (isNewYear) {
					cStartYear = baseCost;
					pStartYear = prevPower ?? effectivePower;
					tStartYear = prevThermal ?? effectiveThermal;
				}

				if (history.length === 0 || history[history.length - 1].date !== todayStr) {
					history.push({
						date: todayStr,
						cost: cStartToday,
						power: pStartToday,
						thermal: tStartToday,
					});
					historyChanged = true;
				}
			}

			// Echtes 7-Kalendertage-Fenster erzwingen: Einträge älter als today - 6 Tage oder in der Zukunft entfernen
			const recentHistory = history.filter(e => e.date >= cutoff7dStr && e.date <= todayStr);
			const trimmedHistory =
				recentHistory.length > 7 ? recentHistory.slice(recentHistory.length - 7) : recentHistory;
			if (trimmedHistory.length !== history.length) {
				history = trimmedHistory;
				historyChanged = true;
			}

			if (history.length === 0) {
				history = [{ date: todayStr, cost: cStartToday, power: pStartToday, thermal: tStartToday }];
				historyChanged = true;
			}

			// Phase 'data': Kosten-Buckets und Snapshots (werden vor den Referenzen geschrieben)
			plannedWrites.push(
				{
					id: `${COST_BUCKET_PREFIX}.${cat}_cost_absolute`,
					prevVal: prevCost,
					nextVal: nextCost,
					phase: 'data',
				},
				{
					id: `${COST_BUCKET_PREFIX}.${cat}_cost_start_today`,
					prevVal: startCostToday,
					nextVal: cStartToday,
					phase: 'data',
				},
				{
					id: `${COST_BUCKET_PREFIX}.${cat}_cost_start_month`,
					prevVal: startCostMonth,
					nextVal: cStartMonth,
					phase: 'data',
				},
				{
					id: `${COST_BUCKET_PREFIX}.${cat}_cost_start_year`,
					prevVal: startCostYear,
					nextVal: cStartYear,
					phase: 'data',
				},
				{
					id: `${COST_BUCKET_PREFIX}.${cat}_cost_power_start_today`,
					prevVal: startPowerToday,
					nextVal: pStartToday,
					phase: 'data',
				},
				{
					id: `${COST_BUCKET_PREFIX}.${cat}_cost_power_start_month`,
					prevVal: startPowerMonth,
					nextVal: pStartMonth,
					phase: 'data',
				},
				{
					id: `${COST_BUCKET_PREFIX}.${cat}_cost_power_start_year`,
					prevVal: startPowerYear,
					nextVal: pStartYear,
					phase: 'data',
				},
				{
					id: `${COST_BUCKET_PREFIX}.${cat}_cost_thermal_start_today`,
					prevVal: startThermalToday,
					nextVal: tStartToday,
					phase: 'data',
				},
				{
					id: `${COST_BUCKET_PREFIX}.${cat}_cost_thermal_start_month`,
					prevVal: startThermalMonth,
					nextVal: tStartMonth,
					phase: 'data',
				},
				{
					id: `${COST_BUCKET_PREFIX}.${cat}_cost_thermal_start_year`,
					prevVal: startThermalYear,
					nextVal: tStartYear,
					phase: 'data',
				},
			);

			if (historyChanged) {
				plannedWrites.push({
					id: `${COST_BUCKET_PREFIX}.${cat}_cost_history_7d`,
					prevVal: prevHistoryStr,
					nextVal: JSON.stringify(history),
					phase: 'data',
				});
			}

			// Phase 'reference': Zählerreferenzen nur bei gültigem Messwert (nicht null) und erst nach allen 'data'-Writes aktualisieren
			if (rawPower !== null) {
				plannedWrites.push({
					id: `${COST_BUCKET_PREFIX}.${cat}_cost_last_power`,
					prevVal: prevPower,
					nextVal: rawPower,
					phase: 'reference',
				});
			}
			if (rawThermal !== null) {
				plannedWrites.push({
					id: `${COST_BUCKET_PREFIX}.${cat}_cost_last_thermal`,
					prevVal: prevThermal,
					nextVal: rawThermal,
					phase: 'reference',
				});
			}

			const oldest7d = history[0] ?? {
				date: todayStr,
				cost: cStartToday,
				power: pStartToday,
				thermal: tStartToday,
			};
			if (cat === 'Total') {
				totalOldest7dDate = oldest7d.date;
			}

			categoryResults[cat] = {
				today: buildMetrics(
					nextCost - cStartToday,
					effectivePower - pStartToday,
					effectiveThermal - tStartToday,
				),
				'7d': buildMetrics(
					nextCost - oldest7d.cost,
					effectivePower - oldest7d.power,
					effectiveThermal - oldest7d.thermal,
				),
				month: buildMetrics(
					nextCost - cStartMonth,
					effectivePower - pStartMonth,
					effectiveThermal - tStartMonth,
				),
				year: buildMetrics(nextCost - cStartYear, effectivePower - pStartYear, effectiveThermal - tStartYear),
			};
		}

		if (!lastDateStr || isNewDay) {
			plannedWrites.push({
				id: `${COST_BUCKET_PREFIX}.cost_last_date`,
				prevVal: lastDateStr,
				nextVal: todayStr,
				phase: 'reference',
			});
		}

		const coverage = buildCoverageSummary(now, todayStr, trackingSince, totalOldest7dDate, missingMeterCategories);

		const summary: CostSummarySnapshot = {
			enabled: true,
			updatedAt: Date.now(),
			currency: '€',
			pricing,
			coverage,
			categories: categoryResults,
		};

		const dpCostToday = getDpPath('cost_total_today');
		const dpCostMonth = getDpPath('cost_total_month');
		const dpCostYear = getDpPath('cost_total_year');
		const dpHeatToday = getDpPath('heat_cost_per_kwh_today');
		const dpHeatMonth = getDpPath('heat_cost_per_kwh_month');
		const dpSummary = getDpPath('cost_summary_json');

		const outputSpecs: Array<{ dp: string | undefined; nextVal: ioBroker.StateValue }> = [
			{ dp: dpCostToday, nextVal: categoryResults.Total.today.costEur },
			{ dp: dpCostMonth, nextVal: categoryResults.Total.month.costEur },
			{ dp: dpCostYear, nextVal: categoryResults.Total.year.costEur },
			{ dp: dpHeatToday, nextVal: categoryResults.Total.today.heatCostCtPerKwh ?? 0 },
			{ dp: dpHeatMonth, nextVal: categoryResults.Total.month.heatCostCtPerKwh ?? 0 },
			{ dp: dpSummary, nextVal: JSON.stringify(summary) },
		];

		const activeOutputs = outputSpecs.filter((o): o is { dp: string; nextVal: ioBroker.StateValue } =>
			isTargetStateAvailable(adapter, o.dp),
		);
		const prevOutputStates = await Promise.all(activeOutputs.map(o => adapter.getStateAsync(o.dp)));

		for (let i = 0; i < activeOutputs.length; i++) {
			plannedWrites.push({
				id: activeOutputs[i].dp,
				prevVal: prevOutputStates[i]?.val ?? null,
				nextVal: activeOutputs[i].nextVal,
				phase: 'data',
			});
		}

		await executeCostWritesWithJournalAndRollback(adapter, plannedWrites);

		idleCacheByAdapter.set(adapter, {
			lastDateStr: todayStr,
			pricingKey,
			metersKey,
		});
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`[Cost] Error processing time-weighted energy costs: ${msg}`, 'error', adapter);
	}
}
