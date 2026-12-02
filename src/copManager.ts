import { writeLog } from './logger';
import { getDpPath } from './stateMapping';
import type { LuxtronikAdapter } from './types';

/** Merker pro Adapter-Instanz (verhindert geteilten Zustand bei Neustarts oder isolierten Tests) */
const initializedAdapters = new WeakSet<LuxtronikAdapter>();
/** Cache für bereits angelegte Datenbank-Objekte pro Adapter-Instanz */
const ensuredObjectsByAdapter = new WeakMap<LuxtronikAdapter, Set<string>>();
/** Entprellungs-Zähler für konsistente Zähler-Resets (3 Polls in Folge kleiner als Referenz) */
const decreaseStreakByAdapter = new WeakMap<LuxtronikAdapter, Map<string, number>>();

const COP_CATEGORIES = ['Total', 'Heating', 'HotWater', 'Cooling'] as const;
type CopCategory = (typeof COP_CATEGORIES)[number];
const RESET_CONFIRM_POLLS = 3;

interface History7dEntry {
	power: number;
	thermal: number;
}

interface MeterDeltaPlan {
	id: string;
	delta: number;
	shouldCommitRef: boolean;
	nextRef: number | null;
	prevRef: number | null;
	resetConfirmed: boolean;
	nextDecreaseStreak: number;
}

interface BucketBooking {
	category: CopCategory;
	deltaPower: number;
	deltaThermal: number;
}

interface AppliedBucketRollback {
	category: CopCategory;
	prevPower: number;
	prevThermal: number;
}

/**
 * Liefert den Objekt-Cache für eine Adapter-Instanz.
 *
 * @param adapter Die Instanz des ioBroker-Adapters.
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
 * @param adapter Die Instanz des ioBroker-Adapters.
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
 * Extrahiert einen gültigen, nicht-negativen Zählerstand aus einem State oder liefert null bei Ausfall/Ungültigkeit.
 *
 * @param state Der gelesene ioBroker-State.
 * @returns Endliche nicht-negative Zahl oder null.
 */
function readFiniteMeter(state: ioBroker.State | null | undefined): number | null {
	if (!state || state.val === null || state.val === undefined || state.val === '') {
		return null;
	}
	if (typeof state.val === 'number') {
		return Number.isFinite(state.val) && state.val >= 0 ? state.val : null;
	}
	if (typeof state.val === 'string') {
		const parsed = Number(state.val.trim().replace(',', '.'));
		return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
	}
	return null;
}

/**
 * Parst und validiert die 7-Tage-COP-Historie sicher.
 * Repariert formal gültiges, aber strukturell beschädigtes JSON (z. B. `{}` oder `null`).
 *
 * @param rawVal Der gespeicherte State-Wert.
 * @param historyId Die State-ID für aussagekräftige Logmeldungen.
 * @returns Validiertes Array und Flag, ob eine Reparatur erforderlich war.
 */
function parseHistory7d(rawVal: unknown, historyId: string): { entries: History7dEntry[]; wasRepaired: boolean } {
	if (rawVal === null || rawVal === undefined || rawVal === '') {
		return { entries: [], wasRepaired: false };
	}
	if (typeof rawVal !== 'string') {
		writeLog(`[COP] Corrupted 7d history in '${historyId}' (non-string value). Resetting history.`, 'warn');
		return { entries: [], wasRepaired: true };
	}

	try {
		const parsed: unknown = JSON.parse(rawVal);
		if (!Array.isArray(parsed)) {
			writeLog(
				`[COP] Corrupted 7d history in '${historyId}' (expected array, got ${parsed === null ? 'null' : typeof parsed}). Resetting history.`,
				'warn',
			);
			return { entries: [], wasRepaired: true };
		}

		const validEntries: History7dEntry[] = [];
		let droppedInvalid = false;

		for (const item of parsed) {
			if (
				item &&
				typeof item === 'object' &&
				!Array.isArray(item) &&
				typeof (item as Record<string, unknown>).power === 'number' &&
				Number.isFinite((item as Record<string, unknown>).power) &&
				((item as Record<string, unknown>).power as number) >= 0 &&
				typeof (item as Record<string, unknown>).thermal === 'number' &&
				Number.isFinite((item as Record<string, unknown>).thermal) &&
				((item as Record<string, unknown>).thermal as number) >= 0
			) {
				validEntries.push({
					power: (item as Record<string, number>).power,
					thermal: (item as Record<string, number>).thermal,
				});
			} else {
				droppedInvalid = true;
			}
		}

		if (droppedInvalid) {
			writeLog(`[COP] Removed malformed entries from 7d history '${historyId}'.`, 'warn');
		}

		return { entries: validEntries, wasRepaired: droppedInvalid };
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`[COP] Invalid JSON in 7d history '${historyId}' (${msg}). Resetting history.`, 'warn');
		return { entries: [], wasRepaired: true };
	}
}

/**
 * Stellt einmalig pro Adapter-Laufzeit sicher, dass ein internes COP-Objekt existiert.
 *
 * @param adapter Die Instanz des ioBroker-Adapters.
 * @param id Die Objekt-ID.
 * @param obj Die Objekt-Definition.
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
 * Berechnet das Zählerdelta rein lesend (OHNE den Referenzzähler vorab zu überschreiben).
 * Der Referenzzähler wird erst nach erfolgreicher Buchung aller Verbrauchsspeicher fortgeschrieben.
 *
 * @param adapter Die Instanz des ioBroker-Adapters.
 * @param id Die interne Referenz-State-ID.
 * @param currentVal Der aktuelle Zählerstand oder null bei Nichtverfügbarkeit.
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
		// Fehlender/nicht verfügbarer Zähler darf den Referenzwert niemals überschreiben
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

	// Zählerstand kleiner als Referenz: Entprellen gegen kurzzeitige 0-Ausreißer, echte Resets nach 3 Polls übernehmen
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
 * Schreibt die geplanten Referenzzähler erst nach erfolgreicher Buchung aller Buckets fort.
 *
 * @param adapter Die Instanz des ioBroker-Adapters.
 * @param plans Alle berechneten Zählerpläne dieses Polls.
 */
async function commitMeterReferences(adapter: LuxtronikAdapter, plans: MeterDeltaPlan[]): Promise<void> {
	const streaks = getDecreaseStreakMap(adapter);

	for (const plan of plans) {
		if (plan.shouldCommitRef && plan.nextRef !== null) {
			await adapter.setState(plan.id, { val: plan.nextRef, ack: true });
			if (plan.resetConfirmed) {
				writeLog(
					`[COP] Meter reset confirmed for '${plan.id}' (${plan.prevRef} -> ${plan.nextRef} kWh). Re-seeding reference value.`,
					'info',
				);
			}
		}

		if (plan.nextDecreaseStreak > 0) {
			streaks.set(plan.id, plan.nextDecreaseStreak);
		} else {
			streaks.delete(plan.id);
		}
	}
}

/**
 * Führt alle Bucket-Buchungen und das anschließende Fortschreiben der Referenzzähler gemeinsam aus.
 * Schlägt ein Datenbank-Schreibzugriff fehl, werden bereits gebuchte Buckets zurückgerollt und die
 * Referenzzähler unverändert belassen, sodass der nächste Poll die Energieverlust-frei wiederholt.
 *
 * @param adapter Die Instanz des ioBroker-Adapters.
 * @param bookings Liste der zu buchenden Energie-Deltas.
 * @param plans Alle geplanten Zählerreferenz-Updates.
 */
async function executeAtomicBookingsAndCommit(
	adapter: LuxtronikAdapter,
	bookings: BucketBooking[],
	plans: MeterDeltaPlan[],
): Promise<void> {
	const applied: AppliedBucketRollback[] = [];

	try {
		for (const booking of bookings) {
			const prevPower = await getAbsoluteValue(adapter, booking.category, 'power');
			const prevThermal = await getAbsoluteValue(adapter, booking.category, 'thermal');

			const powerId = `hidden.cop_buckets.${booking.category}_power_absolute`;
			const thermalId = `hidden.cop_buckets.${booking.category}_thermal_absolute`;

			await adapter.setState(powerId, { val: prevPower + booking.deltaPower, ack: true });
			try {
				await adapter.setState(thermalId, { val: prevThermal + booking.deltaThermal, ack: true });
			} catch (thermalErr: unknown) {
				// Best-Effort-Rollback des bereits geschriebenen Strom-Buckets
				try {
					await adapter.setState(powerId, { val: prevPower, ack: true });
				} catch {
					/* ignore secondary rollback error */
				}
				throw thermalErr;
			}

			applied.push({ category: booking.category, prevPower, prevThermal });
		}

		// Erst nachdem ALLE Bucket-Buchungen erfolgreich waren, Referenzzähler fortschreiben
		await commitMeterReferences(adapter, plans);
	} catch (err: unknown) {
		// Rollback aller in diesem Poll bereits geschriebenen Buckets, damit der nächste Poll exakt wiederholen kann
		for (const entry of applied.reverse()) {
			try {
				await adapter.setState(`hidden.cop_buckets.${entry.category}_power_absolute`, {
					val: entry.prevPower,
					ack: true,
				});
				await adapter.setState(`hidden.cop_buckets.${entry.category}_thermal_absolute`, {
					val: entry.prevThermal,
					ack: true,
				});
			} catch (rbErr: unknown) {
				const rbMsg = rbErr instanceof Error ? rbErr.message : String(rbErr);
				writeLog(`[COP] Rollback failed for bucket '${entry.category}': ${rbMsg}`, 'error');
			}
		}
		throw err;
	}
}

/**
 * Verarbeitet die COP-/EER-Daten und berechnet Live-Werte anhand von absoluten Zählern und Snapshots.
 *
 * @param adapter Die Instanz des ioBroker-Adapters.
 * @param bzVal Der aktuelle Betriebszustand der Wärmepumpe als String.
 * @returns Ein Promise, das nach Abschluss der Berechnung aufgelöst wird.
 */
export async function processCopData(adapter: LuxtronikAdapter, bzVal: string): Promise<void> {
	const config = adapter.config as any;
	if (!config.cop_calculation_active) {
		return;
	}

	try {
		writeLog(`COP Manager gestartet. Modus: ${bzVal}`, 'debug');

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
			const state = await adapter.getForeignStateAsync(config.cop_oid_power_total);
			currentPowerTotal = readFiniteMeter(state);
		} else {
			const [sTotal, sHeat, sWater, sCool] = await Promise.all([
				adapter.getStateAsync(getDpPath('energy_total')),
				adapter.getStateAsync(getDpPath('energy_heating')),
				adapter.getStateAsync(getDpPath('energy_warmwater')),
				adapter.getStateAsync(getDpPath('energy_cooling')),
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
			const state = await adapter.getForeignStateAsync(config.cop_oid_thermal_total);
			currentThermalTotal = readFiniteMeter(state);
		} else {
			const [sTotal, sHeat, sWater, sCool] = await Promise.all([
				adapter.getStateAsync(getDpPath('thermalenergy_total')),
				adapter.getStateAsync(getDpPath('thermalenergy_heating')),
				adapter.getStateAsync(getDpPath('thermalenergy_warmwater')),
				adapter.getStateAsync(getDpPath('thermalenergy_cooling')),
			]);
			currentThermalTotal = readFiniteMeter(sTotal);
			currentThermalHeating = readFiniteMeter(sHeat);
			currentThermalWater = readFiniteMeter(sWater);
			currentThermalCooling = readFiniteMeter(sCool);
		}

		// --- SEPARATE REFERENZ-SPEICHER (Verhindert Sprünge beim Taktwechsel!) ---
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

			// Quellenwechsel beim Start erkennen und ggf. Referenzwerte sauber neu setzen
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
				if (tracker.current === null) {
					continue;
				}
				const stateInit = await adapter.getStateAsync(tracker.id);
				if (powerSourceChanged || readFiniteMeter(stateInit) === null) {
					await adapter.setState(tracker.id, { val: tracker.current, ack: true });
				}
			}

			for (const tracker of thermalTrackers) {
				if (tracker.current === null) {
					continue;
				}
				const stateInit = await adapter.getStateAsync(tracker.id);
				if (thermalSourceChanged || readFiniteMeter(stateInit) === null) {
					await adapter.setState(tracker.id, { val: tracker.current, ack: true });
				}
			}

			if (powerSourceChanged) {
				writeLog(
					`[COP] Power meter source changed to '${powerSourceSignature}'. Reference values re-seeded.`,
					'info',
				);
			}
			if (thermalSourceChanged) {
				writeLog(
					`[COP] Thermal meter source changed to '${thermalSourceSignature}'. Reference values re-seeded.`,
					'info',
				);
			}

			await adapter.setStateChangedAsync(powerSourceId, { val: powerSourceSignature, ack: true });
			await adapter.setStateChangedAsync(thermalSourceId, { val: thermalSourceSignature, ack: true });

			initializedAdapters.add(adapter);
			await handleTimeRollover(adapter);
			await ensureInitialSnapshots(adapter);
			return;
		}

		// 3. ZEITWECHSEL PRÜFEN (vor der Buchung, damit Tageswechsel-Snapshots sauber getrennt bleiben)
		await handleTimeRollover(adapter);

		// 4. LETZTE ZÄHLERSTÄNDE PARALLEL LADEN & DELTAS REIN LESEND PLANEN (noch KEIN Schreiben der Referenzen!)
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

		// 5. BUCHUNGSLISTE MIT INTELLIGENTEM FALLBACK AUF TOTAL (HEIZEN/WW) & TRENNUNG FÜR KÜHLEN AUFBAUEN
		const bookings: BucketBooking[] = [];
		let modeDeltaPower = 0;
		let modeDeltaThermal = 0;

		if (bzVal === '0' || bzVal === '4') {
			// HEIZEN (inkl. Abtauen): Einzelzähler nutzen; falls 0 -> Fallback auf Gesamtzähler-Delta
			modeDeltaPower = isExternalPower
				? deltaPowerTotal
				: deltaPowerHeating > 0
					? deltaPowerHeating
					: deltaPowerTotal;
			modeDeltaThermal = isExternalThermal
				? deltaThermalTotal
				: deltaThermalHeating > 0
					? deltaThermalHeating
					: deltaThermalTotal;

			if (modeDeltaPower > 0 || modeDeltaThermal > 0) {
				bookings.push({ category: 'Heating', deltaPower: modeDeltaPower, deltaThermal: modeDeltaThermal });
			}
		} else if (bzVal === '1') {
			// WARMWASSER: Einzelzähler nutzen; falls 0 (z.B. Novelan Bug) -> Fallback auf Gesamtzähler-Delta
			modeDeltaPower = isExternalPower
				? deltaPowerTotal
				: deltaPowerWater > 0
					? deltaPowerWater
					: deltaPowerTotal;
			modeDeltaThermal = isExternalThermal
				? deltaThermalTotal
				: deltaThermalWater > 0
					? deltaThermalWater
					: deltaThermalTotal;

			if (!isExternalPower && deltaPowerWater === 0 && deltaPowerTotal > 0) {
				writeLog(
					`[COP] WW-Stromzähler meldet 0 Delta. Nutze Delta von energy_total (${deltaPowerTotal} kWh) als Fallback.`,
					'debug',
				);
			}
			if (!isExternalThermal && deltaThermalWater === 0 && deltaThermalTotal > 0) {
				writeLog(
					`[COP] WW-Wärmezähler meldet 0 Delta. Nutze Delta von thermalenergy_total (${deltaThermalTotal} kWh) als Fallback.`,
					'debug',
				);
			}

			if (modeDeltaPower > 0 || modeDeltaThermal > 0) {
				bookings.push({ category: 'HotWater', deltaPower: modeDeltaPower, deltaThermal: modeDeltaThermal });
			}
		} else if (bzVal === '7') {
			// KÜHLEN (EER / SEER): strikt vom Heiz-/WW-Total getrennt halten
			const coolingPower = isExternalPower ? deltaPowerTotal : deltaPowerCooling;
			const coolingThermal = isExternalThermal ? deltaThermalTotal : deltaThermalCooling;

			if (coolingPower > 0 || coolingThermal > 0) {
				bookings.push({ category: 'Cooling', deltaPower: coolingPower, deltaThermal: coolingThermal });
			}
		}

		// Nachlaufende interne Kühl-Zählerimpulse (P1135/P1139) auch nach Wechsel aus Modus 7 erfassen
		if (bzVal !== '7') {
			const delayedCoolingPower = !isExternalPower ? deltaPowerCooling : 0;
			const delayedCoolingThermal = !isExternalThermal ? deltaThermalCooling : 0;
			if (delayedCoolingPower > 0 || delayedCoolingThermal > 0) {
				bookings.push({
					category: 'Cooling',
					deltaPower: delayedCoolingPower,
					deltaThermal: delayedCoolingThermal,
				});
			}

			// TOTAL-BUCKET (Heizen + WW JAZ): im Kühlbetrieb (bzVal === '7') bewusst ausklammern
			const totalBucketPower = deltaPowerTotal > 0 ? deltaPowerTotal : modeDeltaPower;
			const totalBucketThermal = deltaThermalTotal > 0 ? deltaThermalTotal : modeDeltaThermal;

			if (totalBucketPower > 0 || totalBucketThermal > 0) {
				bookings.push({
					category: 'Total',
					deltaPower: totalBucketPower,
					deltaThermal: totalBucketThermal,
				});
			}
		}

		// 6. ATOMARE BUCHUNG & REFERENZ-COMMIT (bei DB-Fehler Rollback -> kein dauerhafter kWh-Verlust)
		await executeAtomicBookingsAndCommit(adapter, bookings, plans);

		// 7. LIVE COP / EER BERECHNEN UND SCHREIBEN
		await Promise.all(COP_CATEGORIES.map(cat => calculateAndWriteCop(adapter, cat)));
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`Fehler bei der COP-Berechnung: ${msg}`, 'error');
	}
}

/**
 * Stellt sicher, dass für neu hinzugekommene Kategorien (z. B. Cooling nach Update)
 * sofort initiale Snapshots existieren, ohne auf den nächsten Mitternachtswechsel warten zu müssen.
 *
 * @param adapter Die Instanz des ioBroker-Adapters.
 */
async function ensureInitialSnapshots(adapter: LuxtronikAdapter): Promise<void> {
	const timeframes = ['today', 'month', 'year'];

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
		const { entries, wasRepaired } = parseHistory7d(hState?.val, historyId);
		if (entries.length === 0 || wasRepaired) {
			await update7DaysHistory(adapter, cat, powerAbs, thermalAbs);
		}
	}
}

/**
 * Prüft auf Tages-, Monats- oder Jahreswechsel (lokale Systemzeit) und erstellt Snapshots der Endloszähler.
 *
 * @param adapter Die Instanz des ioBroker-Adapters.
 */
async function handleTimeRollover(adapter: LuxtronikAdapter): Promise<void> {
	writeLog(`Prüfe Tageswechsel und lege Ordner an...`, 'debug');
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

	const now = new Date();
	const y = now.getFullYear();
	const m = String(now.getMonth() + 1).padStart(2, '0');
	const d = String(now.getDate()).padStart(2, '0');
	const currentDate = `${y}-${m}-${d}`; // Lokales Datum: YYYY-MM-DD
	const currentMonth = `${y}-${m}`; // Lokaler Monat: YYYY-MM
	const currentYear = `${y}`; // Lokales Jahr: YYYY

	if (lastDate !== currentDate) {
		const lastMonth = lastDate ? lastDate.substring(0, 7) : '';
		const lastYear = lastDate ? lastDate.substring(0, 4) : '';

		for (const cat of COP_CATEGORIES) {
			const [powerAbs, thermalAbs] = await Promise.all([
				getAbsoluteValue(adapter, cat, 'power'),
				getAbsoluteValue(adapter, cat, 'thermal'),
			]);

			// IMMER: Tageswechsel Snapshot
			await setSnapshot(adapter, cat, 'today', powerAbs, thermalAbs);

			// Historie für 7-Tage-COP aktualisieren
			await update7DaysHistory(adapter, cat, powerAbs, thermalAbs);

			// Monatswechsel Snapshot
			if (lastMonth !== currentMonth) {
				await setSnapshot(adapter, cat, 'month', powerAbs, thermalAbs);
			}

			// Jahreswechsel Snapshot
			if (lastYear !== currentYear) {
				await setSnapshot(adapter, cat, 'year', powerAbs, thermalAbs);
			}
		}

		await adapter.setState(dateStateId, { val: currentDate, ack: true });
		writeLog(`Tageswechsel erkannt. COP-Snapshots für ${currentDate} wurden gesichert.`, 'info');
	}
}

/**
 * Liest den Endloszähler für eine spezifische Kategorie aus.
 *
 * @param adapter Die Instanz des ioBroker-Adapters.
 * @param category Die Kategorie (Total, Heating, HotWater, Cooling).
 * @param type Art der Energie (power oder thermal).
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
 * Schreibt einen Snapshot-Wert.
 *
 * @param adapter Die Instanz des ioBroker-Adapters.
 * @param category Die Kategorie.
 * @param timeframe Der Zeitraum (today, month, year).
 * @param power Der zu sichernde Stromwert.
 * @param thermal Der zu sichernde Wärme- bzw. Kältewert.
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
 * Verwaltet einen rollierenden 7-Tage-Speicher als JSON.
 * Validiert bestehende Inhalte strikt, sodass beschädigte JSON-Strukturen die Verarbeitung nicht blockieren.
 *
 * @param adapter Die Instanz des ioBroker-Adapters.
 * @param category Die Kategorie.
 * @param currentPower Der absolute Stromzähler.
 * @param currentThermal Der absolute Wärme-/Kältezähler.
 */
async function update7DaysHistory(
	adapter: LuxtronikAdapter,
	category: string,
	currentPower: number,
	currentThermal: number,
): Promise<void> {
	const historyId = `hidden.cop_buckets.${category}_history_7d`;
	await ensureCopObject(adapter, historyId, {
		type: 'state',
		common: { name: `${category} 7 Days History`, type: 'string', role: 'json', read: true, write: false },
		native: {},
	});

	const state = await adapter.getStateAsync(historyId);
	const { entries: history } = parseHistory7d(state?.val, historyId);

	history.push({ power: currentPower, thermal: currentThermal });
	while (history.length > 7) {
		history.shift(); // Ältesten Eintrag entfernen (Ringpuffer)
	}

	await adapter.setState(historyId, { val: JSON.stringify(history), ack: true });
}

/**
 * Liest die Endloszähler und Snapshots aus, berechnet die Differenz und schreibt den COP/EER.
 *
 * @param adapter Die Instanz des ioBroker-Adapters.
 * @param category Die auszulesende Kategorie (Total, Heating, HotWater, Cooling).
 */
async function calculateAndWriteCop(adapter: LuxtronikAdapter, category: string): Promise<void> {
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

	const [currentPower, currentThermal] = await Promise.all([
		getAbsoluteValue(adapter, category, 'power'),
		getAbsoluteValue(adapter, category, 'thermal'),
	]);

	// 1. Berechnung für Heute, Monat, Jahr (gebündelt parallel)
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

	// 2. Berechnung für rollierende 7 Tage
	const target7dId = getDpPath(categoryMap['7d']);
	if (!target7dId || !adapter.createdStates.has(target7dId)) {
		return;
	}

	const historyId = `hidden.cop_buckets.${category}_history_7d`;
	const hState = await adapter.getStateAsync(historyId);
	const { entries: history, wasRepaired } = parseHistory7d(hState?.val, historyId);

	if (wasRepaired) {
		const repaired =
			history.length > 0 ? history : [{ power: currentPower, thermal: currentThermal }];
		await adapter.setState(historyId, { val: JSON.stringify(repaired), ack: true });
	}

	if (history.length > 0) {
		const oldest = history[0];
		const pUsed = currentPower - oldest.power;
		const tGen = currentThermal - oldest.thermal;

		let cop = 0;
		if (pUsed > 0 && tGen >= 0) {
			cop = Math.round((tGen / pUsed) * 100) / 100;
		}

		await adapter.setStateChangedAsync(target7dId, { val: cop, ack: true });
	}
}
