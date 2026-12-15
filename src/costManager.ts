import { writeLog } from './logger';
import { getPvStatusSnapshot, isPvBoostActive } from './pvManager';
import { getDpPath } from './stateMapping';
import type { LuxtronikAdapter } from './types';

/** Kostenkategorie für die COP- und Kostenaufteilung */
export type CostCategory = 'Total' | 'Heating' | 'HotWater' | 'Cooling';
/** Betrachteter Zeitraum für Energiekosten */
export type CostTimeframe = 'today' | '7d' | 'month' | 'year';
/** Status der PV-Deckungsermittlung */
export type PvShareStatus = 'measured' | 'unknown_fallback' | 'inactive';

/** Kennzahlen zu Kosten und erzeugter/bezogener Energie für einen bestimmten Zeitraum */
export interface CostPeriodMetrics {
	/** Aufgelaufene Kosten in Euro */
	costEur: number;
	/** Bezogene elektrische Energie in kWh */
	powerKwh: number;
	/** Erzeugte thermische Energie in kWh */
	thermalKwh: number;
	/** Kosten je kWh erzeugter Wärme in Cent (null, wenn noch keine Wärme erzeugt wurde) */
	heatCostCtPerKwh: number | null;
	/** Effektiver gewichteter Durchschnittspreis je kWh Strom in Cent */
	avgElecPriceCtPerKwh: number | null;
}

/** Strukturierte Momentaufnahme aller Kosten- und Preiskennzahlen */
export interface CostSummarySnapshot {
	/** Gibt an, ob die Kostenberechnung aktiv ist */
	enabled: boolean;
	/** Zeitstempel der letzten Berechnung in ms */
	updatedAt: number;
	/** Verwendete Währungseinheit (z. B. '€') */
	currency: string;
	/** Preis- und Tarifparameter der aktuellen Berechnung */
	pricing: {
		/** Quelle des Strompreises (Festpreis oder externer Datenpunkt) */
		source: 'fixed' | 'external';
		/** Reiner Netzbezugspreis in €/kWh */
		gridPriceEurPerKwh: number;
		/** Entgangene Einspeisevergütung für PV-Strom in €/kWh */
		feedInTariffEurPerKwh: number;
		/** Gibt an, ob der PV-Eigenverbrauchstarif berücksichtigt wird */
		pvTariffActive: boolean;
		/** Berechneter PV-Deckungsanteil (0..1) */
		currentPvShare: number;
		/** Status der PV-Deckungsermittlung ('measured', 'unknown_fallback' oder 'inactive') */
		pvShareStatus: PvShareStatus;
		/** true, wenn die PV-Deckung mangels frischer/vollständiger Sensordaten nicht gemessen werden konnte */
		usedFallbackPvShare: boolean;
		/** Zeitgewichteter effektiver Strompreis in €/kWh */
		effectivePriceEurPerKwh: number;
		/** Gibt an, ob mangels externer Daten auf den Fallback-Preis zurückgegriffen wurde */
		usedFallbackPrice: boolean;
	};
	/** Kosten- und Energiekennzahlen aufgeteilt nach Kategorie und Zeitraum */
	categories: Record<CostCategory, Record<CostTimeframe, CostPeriodMetrics>>;
}

interface CostHistoryEntry {
	date: string;
	cost: number;
	power: number;
	thermal: number;
}

interface CostIdleCache {
	lastDateStr: string;
	pricingKey: string;
	metersKey: string;
}

interface PlannedCostWrite {
	id: string;
	prevVal: ioBroker.StateValue;
	nextVal: ioBroker.StateValue;
	phase: 'data' | 'reference';
}

interface AppliedCostWrite {
	id: string;
	prevVal: ioBroker.StateValue;
}

const CATEGORIES: CostCategory[] = ['Total', 'Heating', 'HotWater', 'Cooling'];
const COST_BUCKET_PREFIX = 'hidden.cop_buckets';
const MIN_PLAUSIBLE_PRICE_EUR = -2;
const MAX_PLAUSIBLE_PRICE_EUR = 5;
const DEFAULT_EXTERNAL_PRICE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const ensuredObjectsByAdapter = new WeakSet<LuxtronikAdapter>();
const idleCacheByAdapter = new WeakMap<LuxtronikAdapter, CostIdleCache>();

/**
 * Gemeinsame Qualitätsprüfung für ioBroker-States: akzeptiert nur vorhandene States
 * ohne gesetztes Fehler-Qualitätskennzeichen (`q === undefined` oder `q === 0`).
 *
 * @param state Der gelesene ioBroker-State.
 * @returns true, wenn der State existiert und gute Qualität besitzt.
 */
export function hasGoodStateQuality(state: ioBroker.State | null | undefined): boolean {
	return Boolean(state && (state.q === undefined || state.q === 0));
}

/**
 * Ermittelt das Alter eines ioBroker-States anhand seines Zeitstempels (`ts`) in Millisekunden.
 *
 * @param state Der gelesene ioBroker-State.
 * @param nowMs Aktueller Referenzzeitstempel in Millisekunden.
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
 * @param state Der gelesene ioBroker-State.
 * @param maxAgeMs Maximal zulässiges Alter in Millisekunden (`<= 0` deaktiviert die Altersprüfung).
 * @param nowMs Aktueller Referenzzeitstempel in Millisekunden.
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

function parseNumber(val: unknown, fallback: number): number {
	if (typeof val === 'number' && Number.isFinite(val)) {
		return val;
	}
	if (typeof val === 'string' && val.trim() !== '') {
		const parsed = Number(val.trim().replace(',', '.'));
		if (Number.isFinite(parsed)) {
			return parsed;
		}
	}
	return fallback;
}

function roundTo(val: number, digits = 4): number {
	const factor = Math.pow(10, digits);
	return Math.round(val * factor) / factor;
}

function getLocalDateStr(date = new Date()): string {
	const y = date.getFullYear();
	const m = String(date.getMonth() + 1).padStart(2, '0');
	const d = String(date.getDate()).padStart(2, '0');
	return `${y}-${m}-${d}`;
}

function getExternalPriceMaxAgeMs(cfg: Record<string, any>): number {
	if (
		cfg.cop_price_max_age_hours === undefined ||
		cfg.cop_price_max_age_hours === null ||
		cfg.cop_price_max_age_hours === ''
	) {
		return DEFAULT_EXTERNAL_PRICE_MAX_AGE_MS;
	}
	const hours = parseNumber(cfg.cop_price_max_age_hours, 24);
	if (hours <= 0) {
		return 0;
	}
	return Math.round(hours * 3_600_000);
}

async function readStateNumber(adapter: LuxtronikAdapter, id: string): Promise<number | null> {
	const st = await adapter.getStateAsync(id);
	if (!st || !hasGoodStateQuality(st) || st.val === null || st.val === undefined || st.val === '') {
		return null;
	}
	const num = parseNumber(st.val, NaN);
	return Number.isFinite(num) ? num : null;
}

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
 * Stellt einmalig pro Adapter-Start sicher, dass alle versteckten Kosten-Bucket-Objekte existieren.
 *
 * @param adapter Die laufende Adapter-Instanz.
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
 * Ermittelt den aktuellen Netzstrompreis (€/kWh), den gemessenen PV-Eigenverbrauchsanteil (0..1)
 * und den daraus resultierenden effektiven Arbeitspreis (inkl. optionaler entgangener Einspeisevergütung).
 * Prüft bei externen Tarifen Qualitätskennzeichen (`q`) und Aktualität (`ts`) und greift bei
 * fehlenden, fehlerhaften oder veralteten Sensordaten auf den Festpreis- bzw. Netzstrom-Fallback zurück.
 *
 * @param adapter Die laufende Adapter-Instanz.
 * @returns Aktuelle Preis- und PV-Gewichtungsparameter.
 */
async function resolveCurrentPricing(adapter: LuxtronikAdapter): Promise<CostSummarySnapshot['pricing']> {
	const cfg = adapter.config as Record<string, any>;
	const source: 'fixed' | 'external' = cfg.cop_price_source === 'external' ? 'external' : 'fixed';
	const fixedPriceEur = Math.max(0, parseNumber(cfg.cop_price_fixed_eur, 0.32));
	const feedInTariffEur = Math.max(0, parseNumber(cfg.cop_pv_feed_in_tariff_eur, 0.082));
	const pvTariffActive = cfg.cop_pv_use_feed_in_tariff === true;

	let gridPriceEur = fixedPriceEur;
	let usedFallbackPrice = false;

	if (source === 'external') {
		const oid = typeof cfg.cop_price_oid === 'string' ? cfg.cop_price_oid.trim() : '';
		const maxPriceAgeMs = getExternalPriceMaxAgeMs(cfg);
		if (oid) {
			try {
				const st = await adapter.getForeignStateAsync(oid);
				if (!st || !hasGoodStateQuality(st)) {
					usedFallbackPrice = true;
					writeLog(
						`[Cost] Ignoring external tariff '${oid}' due to missing state or bad quality flag (q=${String(st?.q)}). Using fixed fallback price.`,
						'warn',
						adapter,
					);
				} else if (!isStateFresh(st, maxPriceAgeMs)) {
					usedFallbackPrice = true;
					const ageMin = Math.round((getStateAgeMs(st) ?? 0) / 60_000);
					writeLog(
						`[Cost] Ignoring stale external tariff '${oid}' (age ${ageMin} min > ${Math.round(maxPriceAgeMs / 60_000)} min). Using fixed fallback price.`,
						'warn',
						adapter,
					);
				} else {
					const raw = parseNumber(st.val, NaN);
					const unit = cfg.cop_price_unit === 'ct' ? 'ct' : 'eur';
					const normalizedEur = unit === 'ct' ? raw / 100 : raw;
					if (
						Number.isFinite(normalizedEur) &&
						normalizedEur >= MIN_PLAUSIBLE_PRICE_EUR &&
						normalizedEur <= MAX_PLAUSIBLE_PRICE_EUR
					) {
						gridPriceEur = normalizedEur;
					} else {
						usedFallbackPrice = true;
					}
				}
			} catch {
				usedFallbackPrice = true;
			}
		} else {
			usedFallbackPrice = true;
		}
	}

	let currentPvShare = 0;
	let pvShareStatus: PvShareStatus = 'inactive';
	let usedFallbackPvShare = false;

	if (pvTariffActive) {
		const pvSnap = getPvStatusSnapshot(adapter);
		if (pvSnap.enabled && pvSnap.sensors.mandatoryFresh) {
			if (pvSnap.surplus.netGridW >= 0) {
				// Kein Netzbezug: 100 % der WP-Leistung stammt nachweislich aus PV / Batterie
				currentPvShare = 1;
				pvShareStatus = 'measured';
			} else if (pvSnap.sensors.wpConfigured && pvSnap.surplus.wpPowerW > 50) {
				// Mischbetrieb: Netzbezug anteilig von der gemessenen WP-Leistung abziehen
				const gridImportW = Math.abs(pvSnap.surplus.netGridW);
				const gridShare = Math.min(1, gridImportW / pvSnap.surplus.wpPowerW);
				currentPvShare = roundTo(Math.max(0, 1 - gridShare), 3);
				pvShareStatus = 'measured';
			} else {
				// Netzbezug liegt vor, aber WP-Leistung ist unbekannt/zu gering -> keine 100-%-Deckung annehmen
				currentPvShare = 0;
				pvShareStatus = 'unknown_fallback';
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

	return {
		source,
		gridPriceEurPerKwh: roundTo(gridPriceEur, 4),
		feedInTariffEurPerKwh: roundTo(feedInTariffEur, 4),
		pvTariffActive,
		currentPvShare: roundTo(currentPvShare, 3),
		pvShareStatus,
		usedFallbackPvShare,
		effectivePriceEurPerKwh: roundTo(effectivePriceEur, 4),
		usedFallbackPrice,
	};
}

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

function parseHistory(raw: ioBroker.State | null | undefined): CostHistoryEntry[] {
	if (!raw || typeof raw.val !== 'string' || raw.val.trim() === '') {
		return [];
	}
	try {
		const parsed: unknown = JSON.parse(raw.val);
		if (!Array.isArray(parsed)) {
			return [];
		}
		return parsed.filter(
			(e): e is CostHistoryEntry =>
				Boolean(e) &&
				typeof e === 'object' &&
				typeof (e as CostHistoryEntry).date === 'string' &&
				typeof (e as CostHistoryEntry).cost === 'number' &&
				Number.isFinite((e as CostHistoryEntry).cost) &&
				typeof (e as CostHistoryEntry).power === 'number' &&
				Number.isFinite((e as CostHistoryEntry).power) &&
				typeof (e as CostHistoryEntry).thermal === 'number' &&
				Number.isFinite((e as CostHistoryEntry).thermal),
		);
	} catch {
		return [];
	}
}

/**
 * Schreibt zuerst alle Kosten-/Snapshot-/Ausgabe-States ('data') und erst nach deren
 * vollständigem Erfolg die Zähler- und Datumsreferenzen ('reference').
 * Schlägt ein beliebiger Schreibzugriff fehl, werden alle bereits geschriebenen States
 * in umgekehrter Reihenfolge auf ihre Ausgangswerte zurückgesetzt, sodass der nächste
 * Poll die Kostenbuchung vollständig und verlustfrei wiederholen kann.
 *
 * @param adapter Die laufende Adapter-Instanz.
 * @param plannedWrites Geplante State-Änderungen mit Vorher-/Nachher-Werten.
 */
async function executeAtomicCostWrites(adapter: LuxtronikAdapter, plannedWrites: PlannedCostWrite[]): Promise<void> {
	const appliedWrites: AppliedCostWrite[] = [];
	const dataWrites = plannedWrites.filter(w => w.phase === 'data' && w.prevVal !== w.nextVal);
	const refWrites = plannedWrites.filter(w => w.phase === 'reference' && w.prevVal !== w.nextVal);

	try {
		for (const write of dataWrites) {
			await adapter.setState(write.id, { val: write.nextVal, ack: true });
			appliedWrites.push({ id: write.id, prevVal: write.prevVal });
		}

		for (const write of refWrites) {
			await adapter.setState(write.id, { val: write.nextVal, ack: true });
			appliedWrites.push({ id: write.id, prevVal: write.prevVal });
		}
	} catch (err: unknown) {
		for (let i = appliedWrites.length - 1; i >= 0; i--) {
			const entry = appliedWrites[i];
			try {
				await adapter.setState(entry.id, { val: entry.prevVal, ack: true });
			} catch (rbErr: unknown) {
				const rbMsg = rbErr instanceof Error ? rbErr.message : String(rbErr);
				writeLog(`[Cost] Rollback failed for state '${entry.id}': ${rbMsg}`, 'error', adapter);
			}
		}
		throw err;
	}
}

/**
 * Berechnet zeitgewichtete Strom- und Wärmekosten anhand der neuen Energie-Deltas
 * aus `hidden.cop_buckets.<Kategorie>_power_absolute` / `_thermal_absolute` und
 * publiziert sowohl Einzel-States als auch `cost_summary_json` für `<luxtronik-cop-cockpit>`.
 *
 * @param adapter Die laufende Adapter-Instanz.
 */
export async function processCostData(adapter: LuxtronikAdapter): Promise<void> {
	const cfg = adapter.config as Record<string, any>;
	if (cfg.cop_calculation_active !== true || cfg.cop_cost_active !== true) {
		return;
	}

	try {
		await ensureCostBucketObjects(adapter);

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

		for (let i = 0; i < CATEGORIES.length; i++) {
			const cat = CATEGORIES[i];
			absByCategory[cat] = {
				power: absValues[i * 2],
				thermal: absValues[i * 2 + 1],
			};
		}

		// Schnellpfad im Leerlauf: Datum, Zählerstände (inkl. 'null' ungenutzter Kategorien) und Preis/PV-Anteil unverändert
		const pricingKey = `${pricing.source}|${pricing.gridPriceEurPerKwh}|${pricing.feedInTariffEurPerKwh}|${pricing.pvTariffActive}|${pricing.currentPvShare}|${pricing.pvShareStatus}|${pricing.effectivePriceEurPerKwh}|${pricing.usedFallbackPrice}`;
		const metersKey = CATEGORIES.map(
			c => `${absByCategory[c].power ?? 'null'}:${absByCategory[c].thermal ?? 'null'}`,
		).join('|');
		const prevCache = idleCacheByAdapter.get(adapter);
		if (
			prevCache &&
			lastDateStr === todayStr &&
			prevCache.lastDateStr === todayStr &&
			prevCache.pricingKey === pricingKey &&
			prevCache.metersKey === metersKey
		) {
			return;
		}

		const isNewDay = Boolean(lastDateStr) && lastDateStr !== todayStr;
		const isNewMonth = isNewDay && lastDateStr.slice(0, 7) !== todayStr.slice(0, 7);
		const isNewYear = isNewDay && lastDateStr.slice(0, 4) !== todayStr.slice(0, 4);

		const categoryResults = {} as Record<CostCategory, Record<CostTimeframe, CostPeriodMetrics>>;
		const plannedWrites: PlannedCostWrite[] = [];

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

			// Echtes 7-Kalendertage-Fenster erzwingen: nach mehrtägigen Pausen fallen Einträge älter als today - 6 Tage heraus
			const recentHistory = history.filter(e => e.date >= cutoff7dStr);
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

			const oldest7d = history[0] ?? { cost: cStartToday, power: pStartToday, thermal: tStartToday };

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

		const summary: CostSummarySnapshot = {
			enabled: true,
			updatedAt: Date.now(),
			currency: '€',
			pricing,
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

		await executeAtomicCostWrites(adapter, plannedWrites);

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
