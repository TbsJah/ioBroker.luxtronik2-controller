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

interface DerivedPowerChannel {
	lastImpulseTs: number;
	derivedW: number | null;
	derivedTs: number;
	windowSec: number;
}

interface LivePowerTracker {
	lastBzVal: string;
	wasRunning: boolean;
	elec: DerivedPowerChannel;
	thermal: DerivedPowerChannel;
}

/** Zeitfenster-Tracker pro Adapter für abgeleitete Live-Leistung aus Zähler-Deltas */
const livePowerTrackByAdapter = new WeakMap<LuxtronikAdapter, LivePowerTracker>();

const COP_CATEGORIES = ['Total', 'Heating', 'HotWater', 'Cooling'] as const;
type CopCategory = (typeof COP_CATEGORIES)[number];
const RESET_CONFIRM_POLLS = 3;
const LIVE_SENSOR_MAX_AGE_MS = 300_000;
const LIVE_SENSOR_HARD_CAP_AGE_MS = 900_000;
const DERIVED_MIN_WINDOW_SEC = 5;
const DERIVED_MAX_WINDOW_SEC = 1_800;
const DERIVED_HOLD_MS = 600_000;

type PowerQualityMethod = 'measured' | 'estimated_meter' | 'estimated_hydraulic' | 'unknown';

interface PowerQualityInfo {
	source: string;
	method: PowerQualityMethod;
	windowSec: number | null;
	ageSec: number | null;
}

interface LiveTelemetrySnapshot {
	vd1: boolean;
	zw1: boolean;
	isRunning: boolean;
	isDefrost: boolean;
	isCooling: boolean;
	heatOutState: ioBroker.State | null | undefined;
	powerOutState: ioBroker.State | null | undefined;
	flowRateState: ioBroker.State | null | undefined;
	spreadState: ioBroker.State | null | undefined;
	supplyState: ioBroker.State | null | undefined;
	returnState: ioBroker.State | null | undefined;
}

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

interface AppliedStateWrite {
	id: string;
	prevVal: ioBroker.StateValue;
}

/**
 * Erstellt einen leeren Kanal-Tracker für abgeleitete Zählerleistung.
 *
 * @param anchorTs Optionaler Startanker-Zeitstempel in ms (0 = kein Anker).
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
 * Ermittelt die zulässige Frischegrenze für Live-Leistungssensoren in Millisekunden (5 bis 15 Minuten).
 *
 * @param adapter Die Instanz des ioBroker-Adapters.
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
 * @param state Der gelesene ioBroker-State.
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
		const parsed = Number(state.val.trim().replace(',', '.'));
		return Number.isFinite(parsed) ? parsed : null;
	}
	return null;
}

/**
 * Extrahiert einen gültigen, nicht-negativen Zählerstand aus einem State oder liefert null bei Ausfall/Ungültigkeit.
 *
 * @param state Der gelesene ioBroker-State.
 * @returns Endliche nicht-negative Zahl oder null.
 */
function readFiniteMeter(state: ioBroker.State | null | undefined): number | null {
	const num = readFiniteNumber(state);
	return num !== null && num >= 0 ? num : null;
}

/**
 * Extrahiert eine frische, qualitativ gültige endliche Zahl (inkl. Altersprüfung für Live-Auswertungen).
 *
 * @param state Der gelesene ioBroker-State.
 * @param nowMs Aktueller Zeitstempel in ms.
 * @param maxAgeMs Maximal zulässiges Messwertalter in ms.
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
 * @param state Der gelesene ioBroker-State.
 * @param nowMs Aktueller Zeitstempel in ms.
 * @param maxAgeMs Maximal zulässiges Messwertalter in ms.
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
 * Liefert die definierte Einheit eines Schlüssels aus STATE_MAPPING (Standard 'W').
 *
 * @param mappingKey Der Schlüssel im STATE_MAPPING.
 * @returns Einheit aus dem Mapping oder 'W'.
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
 * @param adapter Die Instanz des ioBroker-Adapters.
 * @param mappingKey Der Schlüssel im STATE_MAPPING.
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
 * @param adapter Die Instanz des ioBroker-Adapters.
 * @param oid Vollständige ioBroker-Objekt-ID.
 * @param label Beschreibung für Logmeldungen.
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
 * Normiert eine Leistungsangabe anhand einer expliziten Einheit ('W' oder 'kW') auf ganze Watt.
 * Verwendet bewusst keine Betragsheuristik.
 *
 * @param raw Der Rohwert.
 * @param unit Explizite Einheit ('W' oder 'kW').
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
 * @param state Der gelesene ioBroker-State.
 * @param unit Explizite Einheit ('W' oder 'kW').
 * @param nowMs Aktueller Zeitstempel in ms.
 * @param maxAgeMs Maximal zulässiges Messwertalter in ms.
 * @param label Sensor-Bezeichnung für Debug-Logs.
 * @param adapter Die Instanz des ioBroker-Adapters.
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
 * @param adapter Die Instanz des ioBroker-Adapters.
 * @param oid Vollständige Objekt-ID des externen Sensors.
 * @param unit Konfigurierte Einheit ('W' oder 'kW').
 * @param nowMs Aktueller Zeitstempel in ms.
 * @param maxAgeMs Maximal zulässiges Messwertalter in ms.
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
 *
 * @param adapter Die Instanz des ioBroker-Adapters.
 * @param bzVal Der aktuelle Betriebszustand als String.
 * @returns Einheitlicher Telemetrie-Snapshot.
 */
async function readLiveTelemetrySnapshot(adapter: LuxtronikAdapter, bzVal: string): Promise<LiveTelemetrySnapshot> {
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

	const vd1 = vd1State?.val === true || vd1State?.val === 1 || String(vd1State?.val).toLowerCase() === 'true';
	const zw1 = zw1State?.val === true || zw1State?.val === 1 || String(zw1State?.val).toLowerCase() === 'true';

	return {
		vd1,
		zw1,
		isRunning: vd1 || zw1,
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
 * Aktualisiert einen Kanal für abgeleitete Zählerleistung über das echte Zeitfenster zwischen Impulsen.
 *
 * @param channel Der Kanal-Tracker.
 * @param deltaKwh Gebuchtes Energie-Delta dieses Polls in kWh.
 * @param nowMs Aktueller Zeitstempel in ms.
 * @param minW Plausible Untergrenze in Watt.
 * @param maxW Plausible Obergrenze in Watt.
 * @returns Aktuell gültige geschätzte Leistung (oder null) und Fensterdauer in Sekunden.
 */
function updateDerivedPowerChannel(
	channel: DerivedPowerChannel,
	deltaKwh: number,
	nowMs: number,
	minW: number,
	maxW: number,
): { watts: number | null; windowSec: number | null } {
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

	const isFresh = channel.derivedW !== null && channel.derivedTs > 0 && nowMs - channel.derivedTs <= DERIVED_HOLD_MS;
	return {
		watts: isFresh ? channel.derivedW : null,
		windowSec: isFresh ? channel.windowSec : null,
	};
}

/**
 * Parst und validiert die 7-Tage-COP-Historie sicher.
 * Repariert formal gültiges, aber strukturell beschädigtes JSON (z. B. `{}` oder `null`).
 *
 * @param rawVal Der gespeicherte State-Wert.
 * @param historyId Die State-ID für aussagekräftige Logmeldungen.
 * @param adapter Die Instanz des ioBroker-Adapters.
 * @returns Validiertes Array und Flag, ob eine Reparatur erforderlich war.
 */
function parseHistory7d(
	rawVal: unknown,
	historyId: string,
	adapter: LuxtronikAdapter,
): { entries: History7dEntry[]; wasRepaired: boolean } {
	if (rawVal === null || rawVal === undefined || rawVal === '') {
		return { entries: [], wasRepaired: false };
	}
	if (typeof rawVal !== 'string') {
		writeLog(
			`[COP] Corrupted 7d history in '${historyId}' (non-string value). Resetting history.`,
			'warn',
			adapter,
		);
		return { entries: [], wasRepaired: true };
	}

	try {
		const parsed: unknown = JSON.parse(rawVal);
		if (!Array.isArray(parsed)) {
			writeLog(
				`[COP] Corrupted 7d history in '${historyId}' (expected array, got ${parsed === null ? 'null' : typeof parsed}). Resetting history.`,
				'warn',
				adapter,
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
			writeLog(`[COP] Removed malformed entries from 7d history '${historyId}'.`, 'warn', adapter);
		}

		return { entries: validEntries, wasRepaired: droppedInvalid };
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`[COP] Invalid JSON in 7d history '${historyId}' (${msg}). Resetting history.`, 'warn', adapter);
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
 * Legt die Live-Kontroll-States unter `Information.16_Efficiency.Live` an.
 *
 * @param adapter Die Instanz des ioBroker-Adapters.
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
			name: { en: 'Overall JAZ (Synchronized)', de: 'Gesamt-JAZ (synchronisiert)' },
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
 * Berechnet das Zählerdelta rein lesend (OHNE den Referenzzähler vorab zu überschreiben).
 * Der Referenzzähler wird erst gemeinsam mit allen Verbrauchsspeichern transaktional fortgeschrieben.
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
 * Führt alle Bucket-Buchungen und das anschließende Fortschreiben der Referenzzähler gemeinsam aus.
 * Schlägt ein beliebiger Datenbank-Schreibzugriff (Bucket ODER Referenz) fehl, werden sämtliche
 * bereits geschriebenen Buckets UND Referenzzähler in umgekehrter Reihenfolge zurückgesetzt.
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
	const appliedWrites: AppliedStateWrite[] = [];

	try {
		for (const booking of bookings) {
			const prevPower = await getAbsoluteValue(adapter, booking.category, 'power');
			const prevThermal = await getAbsoluteValue(adapter, booking.category, 'thermal');

			const powerId = `hidden.cop_buckets.${booking.category}_power_absolute`;
			const thermalId = `hidden.cop_buckets.${booking.category}_thermal_absolute`;

			await adapter.setState(powerId, { val: prevPower + booking.deltaPower, ack: true });
			appliedWrites.push({ id: powerId, prevVal: prevPower });

			await adapter.setState(thermalId, { val: prevThermal + booking.deltaThermal, ack: true });
			appliedWrites.push({ id: thermalId, prevVal: prevThermal });
		}

		for (const plan of plans) {
			if (plan.shouldCommitRef && plan.nextRef !== null) {
				await adapter.setState(plan.id, { val: plan.nextRef, ack: true });
				appliedWrites.push({ id: plan.id, prevVal: plan.prevRef });
			}
		}

		const streaks = getDecreaseStreakMap(adapter);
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
	} catch (err: unknown) {
		for (let i = appliedWrites.length - 1; i >= 0; i--) {
			const entry = appliedWrites[i];
			try {
				await adapter.setState(entry.id, { val: entry.prevVal, ack: true });
			} catch (rbErr: unknown) {
				const rbMsg = rbErr instanceof Error ? rbErr.message : String(rbErr);
				writeLog(`[COP] Rollback failed for state '${entry.id}': ${rbMsg}`, 'error', adapter);
			}
		}
		throw err;
	}
}

/**
 * Berechnet die Live-Werte (Wärme aktuell, Strom aktuell, COP aktuell), die Quellenqualität
 * sowie die synchronisierte Gesamt-JAZ und schreibt sie in `Information.16_Efficiency.Live.*`.
 * Erzwingt einheitliche Qualitäts- und Frischegrenzen für externe UND interne Live-Sensoren.
 *
 * @param adapter Die Instanz des ioBroker-Adapters.
 * @param snapshot Einheitlicher Telemetrie-Snapshot des aktuellen Polls.
 * @param derivedElec Abgeleitete elektrische Leistung aus Zähler-Deltas inkl. Zeitfenster.
 * @param derivedElec.watts Abgeleitete elektrische Leistung in Watt (oder null).
 * @param derivedElec.windowSec Messfensterdauer in Sekunden (oder null).
 * @param derivedThermal Abgeleitete thermische Leistung aus Zähler-Deltas inkl. Zeitfenster.
 * @param derivedThermal.watts Abgeleitete thermische Leistung in Watt (oder null).
 * @param derivedThermal.windowSec Messfensterdauer in Sekunden (oder null).
 * @param nowMs Aktueller Zeitstempel in ms.
 */
async function updateLiveEfficiencyStates(
	adapter: LuxtronikAdapter,
	snapshot: LiveTelemetrySnapshot,
	derivedElec: { watts: number | null; windowSec: number | null },
	derivedThermal: { watts: number | null; windowSec: number | null },
	nowMs: number,
): Promise<void> {
	const config = adapter.config as Record<string, any>;
	await ensureLiveEfficiencyObjects(adapter);

	const { isRunning, isDefrost, isCooling } = snapshot;
	const liveMaxAgeMs = getLiveSensorMaxAgeMs(adapter);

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
	let elecQuality: PowerQualityInfo = { source: 'none', method: 'unknown', windowSec: null, ageSec: null };

	if (extWpPower.watts !== null && (!isRunning || extWpPower.watts > 0)) {
		elecW = extWpPower.watts;
		elecQuality = {
			source: 'external_power_dp',
			method: 'measured',
			windowSec: null,
			ageSec: extWpPower.ageSec,
		};
	} else if (internalElec.watts !== null && (!isRunning || internalElec.watts > 0)) {
		elecW = internalElec.watts;
		elecQuality = {
			source: 'current_power_consumption',
			method: 'measured',
			windowSec: null,
			ageSec: internalElec.ageSec,
		};
	} else if (isRunning && derivedElec.watts !== null && derivedElec.watts > 0) {
		elecW = derivedElec.watts;
		elecQuality = {
			source: 'energy_meter_delta',
			method: 'estimated_meter',
			windowSec: derivedElec.windowSec,
			ageSec: 0,
		};
	} else if (!isRunning) {
		elecW = extWpPower.watts ?? internalElec.watts ?? 0;
		elecQuality = {
			source:
				extWpPower.watts !== null
					? 'external_power_dp'
					: internalElec.watts !== null
						? 'current_power_consumption'
						: 'idle',
			method: extWpPower.watts !== null || internalElec.watts !== null ? 'measured' : 'unknown',
			windowSec: null,
			ageSec: extWpPower.watts !== null ? extWpPower.ageSec : internalElec.ageSec,
		};
	}

	// 2. Thermische Leistung aktuell (W) — ebenfalls mit Qualitäts- & Frischeprüfung
	let thermalW: number | null = null;
	let thermalQuality: PowerQualityInfo = { source: 'none', method: 'unknown', windowSec: null, ageSec: null };

	if (!isRunning || isDefrost) {
		thermalW = 0;
		thermalQuality = {
			source: isDefrost ? 'defrost' : 'idle',
			method: 'measured',
			windowSec: null,
			ageSec: 0,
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

		if (directHeat.watts !== null && directHeat.watts > 0) {
			thermalW = directHeat.watts;
			thermalQuality = {
				source: 'current_heat_output',
				method: 'measured',
				windowSec: null,
				ageSec: directHeat.ageSec,
			};
		} else if (derivedThermal.watts !== null && derivedThermal.watts > 0) {
			thermalW = derivedThermal.watts;
			thermalQuality = {
				source: 'thermal_meter_delta',
				method: 'estimated_meter',
				windowSec: derivedThermal.windowSec,
				ageSec: 0,
			};
		} else {
			// Hydraulischer Fallback: P_th [W] = Volumenstrom [l/h] * 1,163 * ΔT [K]
			const flowLph = readFreshFiniteMeter(snapshot.flowRateState, nowMs, liveMaxAgeMs);
			const supplyT = readFreshFiniteNumber(snapshot.supplyState, nowMs, liveMaxAgeMs);
			const returnT = readFreshFiniteNumber(snapshot.returnState, nowMs, liveMaxAgeMs);
			const spreadK =
				readFreshFiniteNumber(snapshot.spreadState, nowMs, liveMaxAgeMs) ??
				(supplyT !== null && returnT !== null ? supplyT - returnT : null);

			if (flowLph !== null && flowLph >= 200 && flowLph <= 3000 && spreadK !== null) {
				const effectiveDeltaK = isCooling ? -spreadK : spreadK;
				if (effectiveDeltaK >= 0.5 && effectiveDeltaK <= 12) {
					const calcW = Math.round(flowLph * 1.163 * effectiveDeltaK);
					if (calcW >= 200 && calcW <= 25000) {
						thermalW = calcW;
						thermalQuality = {
							source: 'hydraulic_flow_spread',
							method: 'estimated_hydraulic',
							windowSec: null,
							ageSec: 0,
						};
					}
				}
			}
		}
	}

	// 3. COP / EER aktuell (null im laufenden Takt, solange keine belastbare Leistung vorliegt)
	let liveCop: number | null = !isRunning || isDefrost ? 0 : null;
	if (isRunning && !isDefrost && thermalW !== null && thermalW > 0 && elecW !== null && elecW > 50) {
		const ratio = Math.round((thermalW / elecW) * 100) / 100;
		if (ratio > 0 && ratio <= 15) {
			liveCop = ratio;
		}
	}

	// 4. Gesamt-JAZ aus synchronisierten Total-Buckets (Fallback auf Jahres-JAZ)
	const [totalPowerBucket, totalThermalBucket, copYearState] = await Promise.all([
		getAbsoluteValue(adapter, 'Total', 'power'),
		getAbsoluteValue(adapter, 'Total', 'thermal'),
		getMappedStateSafe(adapter, 'cop_total_year'),
	]);

	let lifetimeJaz = 0;
	if (totalPowerBucket > 0.5 && totalThermalBucket > 0) {
		lifetimeJaz = Math.round((totalThermalBucket / totalPowerBucket) * 100) / 100;
	} else {
		const yearVal = readFiniteMeter(copYearState);
		if (yearVal !== null && yearVal > 0) {
			lifetimeJaz = Math.round(yearVal * 100) / 100;
		}
	}

	const qualityPayload = JSON.stringify({
		updatedAt: nowMs,
		isRunning,
		electrical: elecQuality,
		thermal: thermalQuality,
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
 * @param adapter Die Instanz des ioBroker-Adapters.
 * @param snapshot Einheitlicher Telemetrie-Snapshot.
 * @param derivedElec Abgeleitete elektrische Leistung inkl. Zeitfenster.
 * @param derivedElec.watts Abgeleitete elektrische Leistung in Watt (oder null).
 * @param derivedElec.windowSec Messfensterdauer in Sekunden (oder null).
 * @param derivedThermal Abgeleitete thermische Leistung inkl. Zeitfenster.
 * @param derivedThermal.watts Abgeleitete thermische Leistung in Watt (oder null).
 * @param derivedThermal.windowSec Messfensterdauer in Sekunden (oder null).
 * @param nowMs Aktueller Zeitstempel in ms.
 */
async function runLiveAndCostPipelines(
	adapter: LuxtronikAdapter,
	snapshot: LiveTelemetrySnapshot,
	derivedElec: { watts: number | null; windowSec: number | null },
	derivedThermal: { watts: number | null; windowSec: number | null },
	nowMs: number,
): Promise<void> {
	try {
		await updateLiveEfficiencyStates(adapter, snapshot, derivedElec, derivedThermal, nowMs);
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
 *
 * @param adapter Die Instanz des ioBroker-Adapters.
 * @param bzVal Der aktuelle Betriebszustand der Wärmepumpe als String.
 * @returns Ein Promise, das nach Abschluss der Berechnung aufgelöst wird.
 */
export async function processCopData(adapter: LuxtronikAdapter, bzVal: string): Promise<void> {
	const config = adapter.config as Record<string, any>;
	if (!config.cop_calculation_active) {
		return;
	}

	try {
		writeLog(`COP Manager gestartet. Modus: ${bzVal}`, 'debug', adapter);
		await ensureLiveEfficiencyObjects(adapter);

		const now = Date.now();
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
		const telemetrySnapshot = await readLiveTelemetrySnapshot(adapter, bzVal);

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

			const initialAnchor = telemetrySnapshot.isRunning ? now : 0;
			livePowerTrackByAdapter.set(adapter, {
				lastBzVal: bzVal,
				wasRunning: telemetrySnapshot.isRunning,
				elec: createEmptyDerivedChannel(initialAnchor),
				thermal: createEmptyDerivedChannel(initialAnchor),
			});

			initializedAdapters.add(adapter);
			await handleTimeRollover(adapter);
			await ensureInitialSnapshots(adapter);
			await runLiveAndCostPipelines(
				adapter,
				telemetrySnapshot,
				{ watts: null, windowSec: null },
				{ watts: null, windowSec: null },
				now,
			);
			return;
		}

		// 3. ZEITWECHSEL PRÜFEN
		await handleTimeRollover(adapter);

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

		// 5. BUCHUNGSLISTE AUFBAUEN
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
				}
			}

			const heatWwPowerSum = bookPowerHeating + bookPowerWater;
			bookPowerTotal = bzVal === '7' ? heatWwPowerSum : deltaPowerTotal > 0 ? deltaPowerTotal : heatWwPowerSum;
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
				}
			}

			const heatWwThermalSum = bookThermalHeating + bookThermalWater;
			bookThermalTotal =
				bzVal === '7' ? heatWwThermalSum : deltaThermalTotal > 0 ? deltaThermalTotal : heatWwThermalSum;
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

		// 6. ATOMARE BUCHUNG & REFERENZ-COMMIT
		await executeAtomicBookingsAndCommit(adapter, bookings, plans);

		// 7. ZEITRAUM-COP / EER BERECHNEN UND SCHREIBEN
		await Promise.all(COP_CATEGORIES.map(cat => calculateAndWriteCop(adapter, cat)));

		// 8. ABGELEITETE LIVE-LEISTUNG ÜBER ECHTES IMPULS-ZEITFENSTER & TAKTWECHSEL-RESET
		const tracker = livePowerTrackByAdapter.get(adapter) ?? {
			lastBzVal: bzVal,
			wasRunning: telemetrySnapshot.isRunning,
			elec: createEmptyDerivedChannel(telemetrySnapshot.isRunning ? now : 0),
			thermal: createEmptyDerivedChannel(telemetrySnapshot.isRunning ? now : 0),
		};

		let derivedElec: { watts: number | null; windowSec: number | null } = { watts: null, windowSec: null };
		let derivedThermal: { watts: number | null; windowSec: number | null } = { watts: null, windowSec: null };

		const modeOrCycleChanged = !telemetrySnapshot.isRunning || !tracker.wasRunning || tracker.lastBzVal !== bzVal;

		if (modeOrCycleChanged) {
			const nextAnchor = telemetrySnapshot.isRunning ? now : 0;
			tracker.elec = createEmptyDerivedChannel(nextAnchor);
			tracker.thermal = createEmptyDerivedChannel(nextAnchor);
			tracker.wasRunning = telemetrySnapshot.isRunning;
			tracker.lastBzVal = bzVal;
		} else {
			const totalPowerDeltaKwh = Math.max(bookPowerTotal, bookPowerCooling);
			const totalThermalDeltaKwh = Math.max(bookThermalTotal, bookThermalCooling);

			derivedElec = updateDerivedPowerChannel(tracker.elec, totalPowerDeltaKwh, now, 40, 30_000);
			derivedThermal = updateDerivedPowerChannel(tracker.thermal, totalThermalDeltaKwh, now, 100, 40_000);
		}
		livePowerTrackByAdapter.set(adapter, tracker);

		// 9. LIVE-EFFIZIENZ & KOSTENBERECHNUNG UNABHÄNGIG AUSFÜHREN
		await runLiveAndCostPipelines(adapter, telemetrySnapshot, derivedElec, derivedThermal, now);
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`Fehler bei der COP-Berechnung: ${msg}`, 'error', adapter);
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
		const { entries, wasRepaired } = parseHistory7d(hState?.val, historyId, adapter);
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

	const now = new Date();
	const y = now.getFullYear();
	const m = String(now.getMonth() + 1).padStart(2, '0');
	const d = String(now.getDate()).padStart(2, '0');
	const currentDate = `${y}-${m}-${d}`;
	const currentMonth = `${y}-${m}`;
	const currentYear = `${y}`;

	if (lastDate !== currentDate) {
		const lastMonth = lastDate ? lastDate.substring(0, 7) : '';
		const lastYear = lastDate ? lastDate.substring(0, 4) : '';

		for (const cat of COP_CATEGORIES) {
			const [powerAbs, thermalAbs] = await Promise.all([
				getAbsoluteValue(adapter, cat, 'power'),
				getAbsoluteValue(adapter, cat, 'thermal'),
			]);

			await setSnapshot(adapter, cat, 'today', powerAbs, thermalAbs);
			await update7DaysHistory(adapter, cat, powerAbs, thermalAbs);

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
	const { entries: history } = parseHistory7d(state?.val, historyId, adapter);

	history.push({ power: currentPower, thermal: currentThermal });
	while (history.length > 7) {
		history.shift();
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
	const { entries: history, wasRepaired } = parseHistory7d(hState?.val, historyId, adapter);

	if (wasRepaired) {
		const repaired = history.length > 0 ? history : [{ power: currentPower, thermal: currentThermal }];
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
