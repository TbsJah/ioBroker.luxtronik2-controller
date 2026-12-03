import { timeStringToSeconds } from './convert';
import { writeLog } from './logger';
import { getDpPath } from './stateMapping';
import type { LuxtronikAdapter } from './types';

// =========================================================
// CONSTANTS & TYPES
// =========================================================

/** Mindest-Nettoüberschuss (Netz + Batterie) in Watt für einen Boost-Start, wenn WP-Kompensation aktiv ist */
const MIN_REAL_SURPLUS_FOR_START_W = 100;
/** Standard-Höchstalter für PV-Messwerte (5 Minuten), bevor veraltete Überschüsse ignoriert/gesperrt werden */
const DEFAULT_SENSOR_MAX_AGE_MS = 5 * 60 * 1000;
/** Obergrenze für das Intervall des periodischen Frische-/Nacht-Watchdogs (60 Sekunden) */
const MAX_WATCHDOG_INTERVAL_MS = 60 * 1000;
/** Zulässiger Warmwasser-Sollwertbereich (°C) */
const MIN_WW_TARGET_C = 30;
const MAX_WW_TARGET_C = 70;

type SunBlockStatus = 'none' | 'cutoff' | 'night';

interface SensorSample {
	value: number;
	valid: boolean;
	/** Zeitstempel des ioBroker-States (state.ts) oder Empfangszeitpunkt, falls state.ts fehlt */
	ts: number;
	/** Zeitpunkt der letzten lokalen Aktualisierung im Adapter */
	receivedAt: number;
}

interface DeferredPromise {
	promise: Promise<void>;
	resolve: () => void;
	reject: (err: Error) => void;
}

interface PvInstanceState {
	pvStartTimer: ioBroker.Timeout | undefined;
	pvStopTimer: ioBroker.Timeout | undefined;
	pvWatchdogInterval: ioBroker.Interval | undefined;
	pvIsBoostActive: boolean;
	pvWaitingForCycleEnd: boolean;
	activeBoostWwApplied: boolean;
	activeBoostHzApplied: boolean;
	isEvaluatingPv: boolean;
	deactivatingPromise: Promise<void> | null;
	pendingEvalDeferred: DeferredPromise | null;
	pendingForceReapply: boolean;
	gridNetSample: SensorSample;
	gridImportSample: SensorSample;
	batteryNetSample: SensorSample;
	batteryDischargeSample: SensorSample;
	wpPowerSample: SensorSample;
	originalWw: number | null;
	originalHz: number | null;
	systemLatitude: number | null;
	systemLongitude: number | null;
	sunsetBlockLoggedDate: string;
	lastStaleWarnTs: number;
}

/** Instanz-isolierter PV-Zustand (Compact-Modus-sicher, kein geteilter Modulzustand zwischen Instanzen) */
const pvStates = new WeakMap<LuxtronikAdapter, PvInstanceState>();

function createEmptySample(): SensorSample {
	return { value: 0, valid: false, ts: 0, receivedAt: 0 };
}

function createDeferred(): DeferredPromise {
	let resolve!: () => void;
	let reject!: (err: Error) => void;
	const promise = new Promise<void>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	// Verhindert Node-UnhandledRejection-Warnungen, falls ein Fire-and-Forget-Aufrufer nicht auf das Promise wartet;
	// Aufrufer, die `await deferred.promise` nutzen, erhalten den Fehler weiterhin vollständig.
	promise.catch(() => undefined);
	return { promise, resolve, reject };
}

function createInitialPvState(): PvInstanceState {
	return {
		pvStartTimer: undefined,
		pvStopTimer: undefined,
		pvWatchdogInterval: undefined,
		pvIsBoostActive: false,
		pvWaitingForCycleEnd: false,
		activeBoostWwApplied: false,
		activeBoostHzApplied: false,
		isEvaluatingPv: false,
		deactivatingPromise: null,
		pendingEvalDeferred: null,
		pendingForceReapply: false,
		gridNetSample: createEmptySample(),
		gridImportSample: createEmptySample(),
		batteryNetSample: createEmptySample(),
		batteryDischargeSample: createEmptySample(),
		wpPowerSample: createEmptySample(),
		originalWw: null,
		originalHz: null,
		systemLatitude: null,
		systemLongitude: null,
		sunsetBlockLoggedDate: '',
		lastStaleWarnTs: 0,
	};
}

/**
 * Liefert den isolierten PV-Zustand für die übergebene Adapter-Instanz.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @returns Der zugehörige PV-Zustand.
 */
function getPvState(adapter: LuxtronikAdapter): PvInstanceState {
	let state = pvStates.get(adapter);
	if (!state) {
		state = createInitialPvState();
		pvStates.set(adapter, state);
	}
	return state;
}

/**
 * Gibt zurück, ob für diese Adapter-Instanz aktuell ein PV-Boost aktiv ist.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @returns true bei aktivem PV-Boost.
 */
export function isPvBoostActive(adapter: LuxtronikAdapter): boolean {
	return pvStates.get(adapter)?.pvIsBoostActive ?? false;
}

/**
 * Gibt zurück, ob für diese Adapter-Instanz der PV-Boost aktuell auf das Taktende wartet.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @returns true, wenn auf das Ende des laufenden Verdichtertakts gewartet wird.
 */
export function isPvWaitingForCycleEnd(adapter: LuxtronikAdapter): boolean {
	return pvStates.get(adapter)?.pvWaitingForCycleEnd ?? false;
}

// =========================================================
// HELPER FUNCTIONS
// =========================================================

/**
 * Hilfsfunktion zum sicheren Parsen von Zahlen (fängt deutsche Kommas wie "1,5" ab).
 *
 * @param val - Der zu parsende Konfigurationswert.
 * @param fallback - Fallback-Wert bei ungültiger Eingabe.
 * @returns Die geparste Zahl.
 */
function parseConfigFloat(val: unknown, fallback = 0): number {
	if (typeof val === 'number' && Number.isFinite(val)) {
		return val;
	}
	if (typeof val === 'string' && val.trim() !== '') {
		const parsed = parseFloat(val.trim().replace(',', '.'));
		return Number.isFinite(parsed) ? parsed : fallback;
	}
	return fallback;
}

/**
 * Liest eine endliche Zahl aus einem ioBroker-State oder liefert null.
 *
 * @param state - Der gelesene ioBroker-State.
 * @returns Endliche Zahl oder null.
 */
function readFiniteStateNumber(state: ioBroker.State | null | undefined): number | null {
	if (!state || state.val === null || state.val === undefined || state.val === '') {
		return null;
	}
	const parsed = parseConfigFloat(state.val, NaN);
	return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Liefert das konfigurierte Höchstalter für PV-Sensordaten in Millisekunden.
 *
 * @param config - Adapter-Konfiguration.
 * @returns Höchstalter in ms.
 */
function getSensorMaxAgeMs(config: Record<string, any>): number {
	const configuredSec = parseConfigFloat(config.pv_sensor_max_age_sec, NaN);
	if (Number.isFinite(configuredSec) && configuredSec >= 5) {
		return configuredSec * 1000;
	}
	return DEFAULT_SENSOR_MAX_AGE_MS;
}

/**
 * Prüft, ob ein Messwert gültig und innerhalb des erlaubten Altersfensters liegt.
 *
 * @param sample - Der gespeicherte Sensor-Sample.
 * @param now - Aktueller Zeitstempel (ms).
 * @param maxAgeMs - Maximal zulässiges Alter (ms).
 * @returns true, wenn der Messwert gültig und frisch ist.
 */
function isSampleFresh(sample: SensorSample, now: number, maxAgeMs: number): boolean {
	if (!sample.valid || sample.receivedAt <= 0) {
		return false;
	}
	const effectiveTs = sample.ts > 0 ? Math.min(sample.ts, sample.receivedAt) : sample.receivedAt;
	return now - effectiveTs <= maxAgeMs;
}

/**
 * Stoppt das laufende Watchdog-Intervall dieser Instanz sauber.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 */
function stopFreshnessWatchdog(adapter: LuxtronikAdapter): void {
	const state = getPvState(adapter);
	if (state.pvWatchdogInterval) {
		adapter.clearInterval(state.pvWatchdogInterval);
		state.pvWatchdogInterval = undefined;
	}
}

/**
 * Startet oder stoppt den periodischen Frische-/Nacht-Watchdog bedarfsgerecht je Instanz.
 * Solange ein Boost oder Start-/Stop-Timer aktiv ist, prüft der Watchdog regelmäßig
 * Sensor-Frische und Nachtsperre — auch wenn sämtliche Sensorereignisse ausbleiben.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 */
function syncFreshnessWatchdog(adapter: LuxtronikAdapter): void {
	const state = getPvState(adapter);
	const needsWatchdog =
		state.pvIsBoostActive ||
		state.pvWaitingForCycleEnd ||
		Boolean(state.pvStartTimer) ||
		Boolean(state.pvStopTimer);

	if (needsWatchdog) {
		if (!state.pvWatchdogInterval) {
			const maxAgeMs = getSensorMaxAgeMs(adapter.config as Record<string, any>);
			const intervalMs = Math.min(MAX_WATCHDOG_INTERVAL_MS, Math.max(1000, Math.floor(maxAgeMs / 2)));
			state.pvWatchdogInterval = adapter.setInterval(() => {
				if (!adapter.config.pv_active) {
					stopFreshnessWatchdog(adapter);
					return;
				}
				processSurplusThresholds(adapter);
			}, intervalMs);
		}
	} else {
		stopFreshnessWatchdog(adapter);
	}
}

/**
 * Liefert das lokale Datum als YYYY-MM-DD String.
 *
 * @param date - Zu formatierendes Datum.
 * @returns Lokaler Datums-Schlüssel.
 */
function getLocalDateKey(date: Date): string {
	const y = date.getFullYear();
	const m = String(date.getMonth() + 1).padStart(2, '0');
	const d = String(date.getDate()).padStart(2, '0');
	return `${y}-${m}-${d}`;
}

/**
 * Berechnet Sonnenaufgang oder Sonnenuntergang (Unix-Timestamp in ms) für das angegebene Datum
 * anhand der Standard-USNO/NOAA-Formel (Zenit 90,833° inkl. Refraktion) ohne externe Abhängigkeiten.
 *
 * @param date - Datum, für das der Zeitpunkt berechnet werden soll.
 * @param lat - Breitengrad in Dezimalgrad (Nord positiv).
 * @param lon - Längengrad in Dezimalgrad (Ost positiv).
 * @param isSunrise - true für Sonnenaufgang, false für Sonnenuntergang.
 * @returns Unix-Timestamp in ms oder null bei Polartag/-nacht.
 */
function calculateSunEventTimestamp(date: Date, lat: number, lon: number, isSunrise: boolean): number | null {
	const rad = Math.PI / 180;
	const deg = 180 / Math.PI;

	const startOfYear = Date.UTC(date.getFullYear(), 0, 1);
	const currentDay = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
	const dayOfYear = Math.floor((currentDay - startOfYear) / 86400000) + 1;

	const lngHour = lon / 15;
	const t = dayOfYear + ((isSunrise ? 6 : 18) - lngHour) / 24;

	const meanAnomaly = 0.9856 * t - 3.289;
	let trueLong = meanAnomaly + 1.916 * Math.sin(meanAnomaly * rad) + 0.02 * Math.sin(2 * meanAnomaly * rad) + 282.634;
	trueLong = ((trueLong % 360) + 360) % 360;

	let rightAscension = Math.atan(0.91764 * Math.tan(trueLong * rad)) * deg;
	rightAscension = ((rightAscension % 360) + 360) % 360;

	const lQuadrant = Math.floor(trueLong / 90) * 90;
	const raQuadrant = Math.floor(rightAscension / 90) * 90;
	rightAscension = (rightAscension + (lQuadrant - raQuadrant)) / 15;

	const sinDec = 0.39782 * Math.sin(trueLong * rad);
	const cosDec = Math.cos(Math.asin(sinDec));

	const cosH = (Math.cos(90.8333 * rad) - sinDec * Math.sin(lat * rad)) / (cosDec * Math.cos(lat * rad));
	if (cosH > 1 || cosH < -1) {
		return null;
	}

	const hourAngle = isSunrise ? (360 - Math.acos(cosH) * deg) / 15 : (Math.acos(cosH) * deg) / 15;
	const localMeanTime = hourAngle + rightAscension - 0.06571 * t - 6.622;
	const utcHours = (((localMeanTime - lngHour) % 24) + 24) % 24;

	const solarNoonUtcHours = 12 - lngHour;
	if (isSunrise) {
		const hoursBeforeNoon = (((solarNoonUtcHours - utcHours) % 24) + 24) % 24;
		return currentDay + (solarNoonUtcHours - hoursBeforeNoon) * 3600000;
	}

	const hoursAfterNoon = (((utcHours - solarNoonUtcHours) % 24) + 24) % 24;
	return currentDay + (solarNoonUtcHours + hoursAfterNoon) * 3600000;
}

/**
 * Ermittelt den Sonnenstands-Sperrstatus für die PV-Steuerung:
 * - 'night': Zwischen Sonnenuntergang und Sonnenaufgang (inkl. 00:00..Sonnenaufgang) -> blockiert Starts & löst Notaus aus.
 * - 'cutoff': Im Pufferfenster vor Sonnenuntergang -> blockiert neue Boost-Starts, laufender Boost darf sauber auslaufen.
 * - 'none': Regulärer Tagesbetrieb.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @returns Aktueller Sperrstatus.
 */
function getSunBlockStatus(adapter: LuxtronikAdapter): SunBlockStatus {
	const config = adapter.config;
	const state = getPvState(adapter);
	if (!config.pv_sunset_cutoff_active || state.systemLatitude === null || state.systemLongitude === null) {
		return 'none';
	}

	const bufferMinutes = Math.max(0, parseConfigFloat(config.pv_sunset_buffer, 60));
	const now = new Date();
	const nowTs = now.getTime();

	const sunriseTs = calculateSunEventTimestamp(now, state.systemLatitude, state.systemLongitude, true);
	const sunsetTs = calculateSunEventTimestamp(now, state.systemLatitude, state.systemLongitude, false);

	if (sunriseTs === null || sunsetTs === null) {
		return 'none';
	}

	const todayKey = getLocalDateKey(now);

	if (nowTs < sunriseTs || nowTs >= sunsetTs) {
		if (state.sunsetBlockLoggedDate !== `${todayKey}:night`) {
			state.sunsetBlockLoggedDate = `${todayKey}:night`;
			const sunriseStr = new Date(sunriseTs).toLocaleTimeString('de-DE', {
				hour: '2-digit',
				minute: '2-digit',
			});
			const sunsetStr = new Date(sunsetTs).toLocaleTimeString('de-DE', {
				hour: '2-digit',
				minute: '2-digit',
			});
			writeLog(
				`[PV] Night lock active (outside daylight ${sunriseStr}–${sunsetStr}): Blocking PV boost.`,
				'info',
			);
		}
		return 'night';
	}

	const cutoffTs = sunsetTs - bufferMinutes * 60000;
	if (bufferMinutes > 0 && nowTs >= cutoffTs) {
		if (state.sunsetBlockLoggedDate !== `${todayKey}:cutoff`) {
			state.sunsetBlockLoggedDate = `${todayKey}:cutoff`;
			const sunsetStr = new Date(sunsetTs).toLocaleTimeString('de-DE', {
				hour: '2-digit',
				minute: '2-digit',
			});
			writeLog(
				`[PV] Sunset cutoff active: Blocking new PV boost starts (${bufferMinutes} min buffer before sunset at ${sunsetStr}).`,
				'info',
			);
		}
		return 'cutoff';
	}

	return 'none';
}

/**
 * Berechnet den realen Netto-Überschuss (ohne WP) und den Gesamt-Überschuss (inkl. WP-Kompensation)
 * unter Berücksichtigung von Sensor-Gültigkeit und Messwert-Frische für diese Instanz.
 *
 * @param state - Der PV-Instanzzustand.
 * @param config - Adapter-Konfiguration.
 * @param now - Aktueller Zeitstempel (ms).
 * @returns Überschusswerte sowie Flag, ob die Pflicht-Sensoren frisch und vertrauenswürdig sind.
 */
function computeSurplus(
	state: PvInstanceState,
	config: Record<string, any>,
	now = Date.now(),
): {
	realSurplusW: number;
	totalSurplusW: number;
	effectiveWpW: number;
	mandatoryFresh: boolean;
	staleReason: string;
} {
	const maxAgeMs = getSensorMaxAgeMs(config);

	const hasGridImportDp = Boolean(config.pv_grid_import_dp?.trim());
	const hasBatteryDp = Boolean(config.pv_battery_active && config.pv_battery_dp?.trim());
	const hasBatteryDischargeDp = Boolean(config.pv_battery_active && config.pv_battery_discharge_dp?.trim());
	const hasWpPowerDp = Boolean(config.pv_wp_power_active && config.pv_wp_power_dp?.trim());

	let mandatoryFresh = true;
	let staleReason = '';

	if (!isSampleFresh(state.gridNetSample, now, maxAgeMs)) {
		mandatoryFresh = false;
		staleReason = state.gridNetSample.valid
			? `grid feed-in value is stale (> ${Math.round(maxAgeMs / 1000)}s old)`
			: 'grid feed-in value is unavailable/invalid';
	} else if (hasGridImportDp && !state.gridImportSample.valid) {
		mandatoryFresh = false;
		staleReason = 'grid import value is unavailable/invalid';
	} else if (hasBatteryDp && !state.batteryNetSample.valid) {
		mandatoryFresh = false;
		staleReason = 'battery power value is unavailable/invalid';
	} else if (hasBatteryDischargeDp && !state.batteryDischargeSample.valid) {
		mandatoryFresh = false;
		staleReason = 'battery discharge value is unavailable/invalid';
	} else if (hasWpPowerDp && !state.wpPowerSample.valid) {
		mandatoryFresh = false;
		staleReason = 'WP power value is unavailable/invalid';
	}

	const gridNetW = isSampleFresh(state.gridNetSample, now, maxAgeMs) ? state.gridNetSample.value : 0;
	const gridImportW = hasGridImportDp && state.gridImportSample.valid ? state.gridImportSample.value : 0;

	let batteryNetW = 0;
	if (hasBatteryDp && state.batteryNetSample.valid) {
		if (state.batteryNetSample.value > 0 && !isSampleFresh(state.batteryNetSample, now, maxAgeMs)) {
			batteryNetW = 0;
			if (!staleReason) {
				staleReason = 'battery charge surplus value is stale';
			}
		} else {
			batteryNetW = state.batteryNetSample.value;
		}
	}
	const batteryDischargeW =
		hasBatteryDischargeDp && state.batteryDischargeSample.valid ? state.batteryDischargeSample.value : 0;

	let effectiveWpW = 0;
	if (hasWpPowerDp && state.wpPowerSample.valid) {
		if (state.wpPowerSample.value > 0 && !isSampleFresh(state.wpPowerSample, now, maxAgeMs)) {
			effectiveWpW = 0;
			if (!staleReason) {
				staleReason = 'WP power compensation value is stale';
			}
		} else {
			effectiveWpW = state.wpPowerSample.value;
		}
	}

	const netGridW = gridNetW - gridImportW;
	const netBatteryW = batteryNetW - batteryDischargeW;
	const realSurplusW = Math.round(netGridW + netBatteryW);
	const totalSurplusW = Math.round(realSurplusW + effectiveWpW);

	return { realSurplusW, totalSurplusW, effectiveWpW, mandatoryFresh, staleReason };
}

/**
 * Prüft, ob ein neuer PV-Boost-Start bei aktiver WP-Leistungskompensation zulässig ist.
 * Verhindert Eigenauslösung durch die laufende WP, wenn kein echter Netto-Überschuss (>= 100 W) anliegt.
 *
 * @param config - Adapter-Konfiguration.
 * @param realSurplusW - Reiner Netz-/Batterie-Überschuss ohne WP-Leistung.
 * @param effectiveWpW - Aktuell angerechnete WP-Leistung in Watt.
 * @returns true, wenn ein neuer Boost-Start plausibel ist.
 */
function hasSufficientRealSurplusForStart(
	config: Record<string, any>,
	realSurplusW: number,
	effectiveWpW: number,
): boolean {
	if (!config.pv_wp_power_active || effectiveWpW <= 0) {
		return true;
	}
	return realSurplusW >= MIN_REAL_SURPLUS_FOR_START_W;
}

/**
 * Aktualisiert den instanz-spezifischen Sensor-Cache für eine geänderte Fremd-ID (inkl. Invalidierung bei null/NaN).
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param id - Die ID (OID) des geänderten Datenpunkts.
 * @param stateObj - Das neue ioBroker State-Objekt.
 * @returns true, wenn die ID einem konfigurierten PV-Sensor dieser Instanz entspricht.
 */
function updateSensorCache(
	adapter: LuxtronikAdapter,
	id: string,
	stateObj: ioBroker.State | null | undefined,
): boolean {
	const config = adapter.config;
	if (!config.pv_active) {
		return false;
	}

	const isGridDp = id === config.pv_feed_in_dp?.trim();
	const isGridImportDp = Boolean(config.pv_grid_import_dp?.trim()) && id === config.pv_grid_import_dp.trim();
	const isBatteryDp = config.pv_battery_active && id === config.pv_battery_dp?.trim();
	const isBatteryDischargeDp =
		config.pv_battery_active &&
		Boolean(config.pv_battery_discharge_dp?.trim()) &&
		id === config.pv_battery_discharge_dp.trim();
	const isWpPowerDp = config.pv_wp_power_active && id === config.pv_wp_power_dp?.trim();

	if (!isGridDp && !isGridImportDp && !isBatteryDp && !isBatteryDischargeDp && !isWpPowerDp) {
		return false;
	}

	const pvState = getPvState(adapter);
	const now = Date.now();
	const stateTs =
		stateObj && typeof stateObj.ts === 'number' && Number.isFinite(stateObj.ts) && stateObj.ts > 0
			? stateObj.ts
			: now;
	const baseValue = stateObj ? parseConfigFloat(stateObj.val, NaN) : NaN;
	const isValidNum = Number.isFinite(baseValue);

	const writeInvalid = (target: SensorSample): void => {
		target.value = 0;
		target.valid = false;
		target.ts = stateTs;
		target.receivedAt = now;
	};

	const writeValid = (target: SensorSample, val: number): void => {
		target.value = val;
		target.valid = true;
		target.ts = stateTs;
		target.receivedAt = now;
	};

	if (isGridDp) {
		if (!isValidNum) {
			writeInvalid(pvState.gridNetSample);
		} else {
			const watts = config.pv_feed_in_unit === 'kW' ? baseValue * 1000 : baseValue;
			writeValid(pvState.gridNetSample, config.pv_feed_in_sign === 'negative' ? -watts : watts);
		}
	}
	if (isGridImportDp) {
		if (!isValidNum) {
			writeInvalid(pvState.gridImportSample);
		} else {
			const watts = config.pv_feed_in_unit === 'kW' ? baseValue * 1000 : baseValue;
			writeValid(pvState.gridImportSample, Math.abs(watts));
		}
	}

	if (isBatteryDp) {
		if (!isValidNum) {
			writeInvalid(pvState.batteryNetSample);
		} else {
			const watts = config.pv_battery_unit === 'kW' ? baseValue * 1000 : baseValue;
			writeValid(pvState.batteryNetSample, config.pv_battery_sign === 'negative' ? -watts : watts);
		}
	}
	if (isBatteryDischargeDp) {
		if (!isValidNum) {
			writeInvalid(pvState.batteryDischargeSample);
		} else {
			const watts = config.pv_battery_unit === 'kW' ? baseValue * 1000 : baseValue;
			writeValid(pvState.batteryDischargeSample, Math.abs(watts));
		}
	}

	if (isWpPowerDp) {
		if (!isValidNum) {
			writeInvalid(pvState.wpPowerSample);
		} else {
			const watts = config.pv_wp_power_unit === 'kW' ? baseValue * 1000 : baseValue;
			writeValid(pvState.wpPowerSample, watts > 0 ? watts : 0);
		}
	}

	return true;
}

/**
 * Bewertet die aktuellen zwischengespeicherten PV-Sensordaten gegen Start-/Stopp-Schwellen, Frische und Nachtsperre.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 */
function processSurplusThresholds(adapter: LuxtronikAdapter): void {
	const config = adapter.config as Record<string, any>;
	const state = getPvState(adapter);
	const now = Date.now();
	const sunBlock = getSunBlockStatus(adapter);

	// Nacht-Notaus: Zwischen Sonnenuntergang und Sonnenaufgang keine Starts und hängende Boosts sauber beenden
	if (sunBlock === 'night') {
		if (state.pvStartTimer) {
			adapter.clearTimeout(state.pvStartTimer);
			state.pvStartTimer = undefined;
			writeLog('[PV] Cancelled pending PV start timer due to night lock.', 'debug');
		}
		if (state.pvIsBoostActive && !state.deactivatingPromise) {
			if (state.pvStopTimer) {
				adapter.clearTimeout(state.pvStopTimer);
				state.pvStopTimer = undefined;
			}
			writeLog('[PV] Night emergency stop: Deactivating lingering PV boost outside daylight hours.', 'warn');
			void deactivateBoost(adapter).catch(() => undefined);
		}
		syncFreshnessWatchdog(adapter);
		return;
	}

	const { realSurplusW, totalSurplusW, effectiveWpW, mandatoryFresh, staleReason } = computeSurplus(
		state,
		config,
		now,
	);
	const thresholdStart = parseConfigFloat(config.pv_threshold_start, 2000);
	const thresholdStop = parseConfigFloat(config.pv_threshold_stop, 0);
	const delayStartMs = Math.max(0, parseConfigFloat(config.pv_delay_start, 5)) * 60000;
	const delayStopMs = Math.max(0, parseConfigFloat(config.pv_delay_stop, 10)) * 60000;

	// Fehlende oder veraltete Pflicht-Sensordaten: Start-Timer sofort abbrechen, bei aktivem Boost Stop-Timer anstoßen
	if (!mandatoryFresh) {
		if (state.pvStartTimer) {
			adapter.clearTimeout(state.pvStartTimer);
			state.pvStartTimer = undefined;
			writeLog(`[PV] Start timer cancelled: ${staleReason}.`, 'warn');
		} else if (now - state.lastStaleWarnTs > 60000) {
			state.lastStaleWarnTs = now;
			writeLog(`[PV] Blocking PV boost evaluation: ${staleReason}.`, 'debug');
		}

		if (state.pvIsBoostActive && !state.pvStopTimer && !state.pvWaitingForCycleEnd && !state.deactivatingPromise) {
			writeLog(
				`[PV] Mandatory PV telemetry unavailable/stale (${staleReason}). Starting ${config.pv_delay_stop} min deactivation timer.`,
				'warn',
			);
			state.pvStopTimer = adapter.setTimeout(() => {
				void initiateDeactivation(adapter);
			}, delayStopMs);
		}
		syncFreshnessWatchdog(adapter);
		return;
	}

	if (totalSurplusW >= thresholdStart) {
		if (state.pvStopTimer) {
			adapter.clearTimeout(state.pvStopTimer);
			state.pvStopTimer = undefined;
			writeLog(
				`[PV] Surplus restored (${totalSurplusW} W >= ${thresholdStart} W). Stop timer cancelled.`,
				'info',
			);
		}
		state.pvWaitingForCycleEnd = false;

		if (!state.pvIsBoostActive) {
			if (sunBlock === 'cutoff') {
				if (state.pvStartTimer) {
					adapter.clearTimeout(state.pvStartTimer);
					state.pvStartTimer = undefined;
				}
				syncFreshnessWatchdog(adapter);
				return;
			}

			if (!hasSufficientRealSurplusForStart(config, realSurplusW, effectiveWpW)) {
				if (state.pvStartTimer) {
					adapter.clearTimeout(state.pvStartTimer);
					state.pvStartTimer = undefined;
					writeLog(
						`[PV] Start timer cancelled: Real net surplus (${realSurplusW} W) < ${MIN_REAL_SURPLUS_FOR_START_W} W while WP power compensation (${Math.round(effectiveWpW)} W) is active.`,
						'debug',
					);
				}
				syncFreshnessWatchdog(adapter);
				return;
			}

			if (!state.pvStartTimer) {
				writeLog(
					`[PV] Surplus of ${totalSurplusW} W (net: ${realSurplusW} W, WP: ${Math.round(effectiveWpW)} W) exceeds start threshold (${thresholdStart} W). Starting ${config.pv_delay_start} min activation timer.`,
					'info',
				);
				state.pvStartTimer = adapter.setTimeout(() => {
					void activateBoost(adapter);
				}, delayStartMs);
			}
		} else {
			void evaluatePvBoost(adapter).catch(() => undefined);
		}
	} else if (totalSurplusW <= thresholdStop) {
		if (state.pvStartTimer) {
			adapter.clearTimeout(state.pvStartTimer);
			state.pvStartTimer = undefined;
			writeLog(
				`[PV] Surplus dropped to ${totalSurplusW} W (<= ${thresholdStop} W). Start timer cancelled.`,
				'debug',
			);
		}

		if (state.pvIsBoostActive && !state.pvStopTimer && !state.pvWaitingForCycleEnd && !state.deactivatingPromise) {
			writeLog(
				`[PV] Surplus dropped to ${totalSurplusW} W (<= stop threshold ${thresholdStop} W). Starting ${config.pv_delay_stop} min deactivation timer.`,
				'info',
			);
			state.pvStopTimer = adapter.setTimeout(() => {
				void initiateDeactivation(adapter);
			}, delayStopMs);
		}
	} else {
		// Grauzone (zwischen thresholdStop und thresholdStart):
		// Nur den Start-Timer abbrechen; laufenden Stop-Timer nicht abbrechen.
		if (state.pvStartTimer) {
			adapter.clearTimeout(state.pvStartTimer);
			state.pvStartTimer = undefined;
			writeLog(`[PV] Surplus ${totalSurplusW} W is below start threshold. Start timer cancelled.`, 'debug');
		}
		if (state.pvIsBoostActive) {
			void evaluatePvBoost(adapter).catch(() => undefined);
		}
	}

	syncFreshnessWatchdog(adapter);
}

/**
 * Ermittelt die tatsächliche laufende Verdichter-Zeit in Minuten (statt nur die letzte Modus-Änderung).
 * Bevorzugt Time_WPein_akt aus dem Regler, gefolgt vom Einschaltzeitpunkt von VD1out.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @returns Objekt mit Verdichterstatus und Laufzeit in Minuten (null falls unbekannt).
 */
async function getCompressorRuntimeInfo(
	adapter: LuxtronikAdapter,
): Promise<{ isCompressorRunning: boolean; runtimeMinutes: number | null }> {
	const [vd1State, wpOnTimerState] = await Promise.all([
		adapter.getStateAsync(getDpPath('VD1out')),
		adapter.getStateAsync(getDpPath('Time_WPein_akt')),
	]);

	const hasVd1 = vd1State !== null && vd1State !== undefined && vd1State.val !== null && vd1State.val !== undefined;
	const vd1Active = hasVd1
		? vd1State.val === true ||
			vd1State.val === 1 ||
			String(vd1State.val).trim().toLowerCase() === 'true' ||
			String(vd1State.val).trim() === '1' ||
			String(vd1State.val).trim().toLowerCase() === 'ein'
		: false;

	if (hasVd1 && !vd1Active) {
		return { isCompressorRunning: false, runtimeMinutes: 0 };
	}

	if (wpOnTimerState && wpOnTimerState.val !== null && wpOnTimerState.val !== undefined) {
		let seconds = NaN;
		if (typeof wpOnTimerState.val === 'number' && Number.isFinite(wpOnTimerState.val)) {
			seconds = wpOnTimerState.val;
		} else if (typeof wpOnTimerState.val === 'string') {
			seconds = timeStringToSeconds(wpOnTimerState.val, true);
		}
		if (Number.isFinite(seconds) && seconds > 0) {
			return { isCompressorRunning: true, runtimeMinutes: seconds / 60 };
		}
	}

	if (vd1Active && typeof vd1State?.lc === 'number' && vd1State.lc > 0) {
		return { isCompressorRunning: true, runtimeMinutes: Math.max(0, (Date.now() - vd1State.lc) / 60000) };
	}

	return { isCompressorRunning: vd1Active, runtimeMinutes: null };
}

/**
 * Führt einen einzelnen Auswertungsdurchlauf für die Prioritäts- und Sollwertsteuerung aus.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param state - Der isolierte PV-Instanzzustand.
 * @param forceReapply - Erzwingt das erneute Schreiben der Sollwerte.
 */
async function runSinglePvEvaluation(
	adapter: LuxtronikAdapter,
	state: PvInstanceState,
	forceReapply: boolean,
): Promise<void> {
	const config = adapter.config as Record<string, any>;
	const priority = config.pv_priority || 'both';

	const boostWwAmount = Math.max(0, parseConfigFloat(config.pv_boost_ww, 0));
	const boostHzAmount = Math.max(0, parseConfigFloat(config.pv_boost_hz, 0));

	const wwDone = state.activeBoostWwApplied || boostWwAmount <= 0;
	const hzDone = state.activeBoostHzApplied || boostHzAmount <= 0;
	if (!forceReapply && wwDone && hzDone) {
		return;
	}

	const [wwIstState, rlIstState, rlSollState, hzHystState, hzLimitState, mittelTempState, threshLimitState] =
		await Promise.all([
			adapter.getStateAsync(getDpPath('Wamwassertemperatur_Ist')),
			adapter.getStateAsync(getDpPath('temperature_return')),
			adapter.getStateAsync(getDpPath('temperature_target_return')),
			adapter.getStateAsync(getDpPath('returnTemperatureHysteresis')),
			adapter.getStateAsync(getDpPath('heatingLimit')),
			adapter.getStateAsync(getDpPath('Mitteltemperatur')),
			adapter.getStateAsync(getDpPath('thresholdHeatingLimit')),
		]);

	const wwIst = readFiniteStateNumber(wwIstState);
	const rlIst = readFiniteStateNumber(rlIstState);
	const rlSoll = readFiniteStateNumber(rlSollState);
	const hzHyst = readFiniteStateNumber(hzHystState) ?? 1.5;
	const mittelTemp = readFiniteStateNumber(mittelTempState);
	const threshLimit = readFiniteStateNumber(threshLimitState);

	const isHeatingLimitEnabled =
		hzLimitState?.val === 1 ||
		hzLimitState?.val === true ||
		String(hzLimitState?.val) === '1' ||
		String(hzLimitState?.val).toLowerCase() === 'true';
	const heatingBlockedByLimit =
		isHeatingLimitEnabled && mittelTemp !== null && threshLimit !== null && mittelTemp >= threshLimit;

	const isShiHeatingOffset = Boolean(
		config.modbus_active &&
		adapter.modbusManager?.isAvailable &&
		adapter.modbusManager.protocolVersion === 'shi' &&
		config.sync_modbus_holding_23 === true,
	);
	const maxHzOffset = isShiHeatingOffset ? 10.0 : 5.0;

	const clampedWwTarget =
		state.originalWw !== null
			? Math.min(
					MAX_WW_TARGET_C,
					Math.max(MIN_WW_TARGET_C, Math.round((state.originalWw + boostWwAmount) * 10) / 10),
				)
			: null;
	const clampedHzTarget =
		state.originalHz !== null
			? Math.min(maxHzOffset, Math.max(-maxHzOffset, Math.round((state.originalHz + boostHzAmount) * 10) / 10))
			: null;

	const isWwFull = boostWwAmount <= 0 || (clampedWwTarget !== null && wwIst !== null && wwIst >= clampedWwTarget);
	const isHzFull =
		boostHzAmount <= 0 ||
		heatingBlockedByLimit ||
		(rlIst !== null && rlSoll !== null && rlSoll > 0 && rlIst >= rlSoll + hzHyst);

	let shouldBoostWw = false;
	let shouldBoostHz = false;

	if (priority === 'ww') {
		shouldBoostWw = true;
		if (isWwFull || state.activeBoostHzApplied) {
			shouldBoostHz = true;
		}
	} else if (priority === 'hz') {
		shouldBoostHz = true;
		if (isHzFull || state.activeBoostWwApplied) {
			shouldBoostWw = true;
		}
	} else {
		shouldBoostWw = true;
		shouldBoostHz = true;
	}

	let writeError: Error | null = null;

	// 1. Warmwasser-Sollwert anwenden oder zurücksetzen (Statusflag erst NACH bestätigtem Write ändern)
	if (shouldBoostWw && boostWwAmount > 0 && clampedWwTarget !== null) {
		if (!state.activeBoostWwApplied || forceReapply) {
			try {
				await adapter.syncConfigValue('temperature_hot_water_target', clampedWwTarget);
				if (!state.activeBoostWwApplied) {
					state.activeBoostWwApplied = true;
					writeLog(
						`[PV] Priority logic: Applying Hot Water boost (+${boostWwAmount}K -> ${clampedWwTarget}°C).`,
						'info',
					);
				}
			} catch (err: unknown) {
				const errObj = err instanceof Error ? err : new Error(String(err));
				writeError = writeError ?? errObj;
				writeLog(`[PV] Failed to apply Hot Water boost: ${errObj.message}`, 'error');
			}
		}
	} else if ((state.activeBoostWwApplied || forceReapply) && state.originalWw !== null) {
		try {
			await adapter.syncConfigValue('temperature_hot_water_target', state.originalWw);
			if (state.activeBoostWwApplied) {
				state.activeBoostWwApplied = false;
				writeLog(`[PV] Priority logic: Target reached. Revoking Hot Water boost.`, 'info');
			}
		} catch (err: unknown) {
			const errObj = err instanceof Error ? err : new Error(String(err));
			writeError = writeError ?? errObj;
			writeLog(`[PV] Failed to revoke Hot Water boost: ${errObj.message}`, 'error');
		}
	}

	// 2. Heizungs-Offset anwenden oder zurücksetzen (Statusflag erst NACH bestätigtem Write ändern)
	if (shouldBoostHz && boostHzAmount > 0 && clampedHzTarget !== null) {
		if (!state.activeBoostHzApplied || forceReapply) {
			if (adapter.forcedHeatingBoostActive) {
				writeLog(
					'[PV] Priority logic: Skipping Heating boost because cycle optimization / forced heating is currently active.',
					'debug',
				);
			} else {
				try {
					await adapter.syncConfigValue('heating_temperature', clampedHzTarget);
					if (!state.activeBoostHzApplied) {
						state.activeBoostHzApplied = true;
						writeLog(
							`[PV] Priority logic: Applying Heating boost (+${boostHzAmount}K -> ${clampedHzTarget}K).`,
							'info',
						);
					}
				} catch (err: unknown) {
					const errObj = err instanceof Error ? err : new Error(String(err));
					writeError = writeError ?? errObj;
					writeLog(`[PV] Failed to apply Heating boost: ${errObj.message}`, 'error');
				}
			}
		}
	} else if ((state.activeBoostHzApplied || forceReapply) && state.originalHz !== null) {
		if (!adapter.forcedHeatingBoostActive) {
			try {
				await adapter.syncConfigValue('heating_temperature', state.originalHz);
				if (state.activeBoostHzApplied) {
					state.activeBoostHzApplied = false;
					writeLog(`[PV] Priority logic: Target reached. Revoking Heating boost.`, 'info');
				}
			} catch (err: unknown) {
				const errObj = err instanceof Error ? err : new Error(String(err));
				writeError = writeError ?? errObj;
				writeLog(`[PV] Failed to revoke Heating boost: ${errObj.message}`, 'error');
			}
		} else if (state.activeBoostHzApplied) {
			state.activeBoostHzApplied = false;
			writeLog(`[PV] Priority logic: Target reached. Revoking Heating boost.`, 'info');
		}
	}

	if (writeError) {
		throw writeError;
	}
}

// =========================================================
// MAIN LOGIC
// =========================================================

/**
 * Initialisiert die PV-Überwachung für diese Adapter-Instanz, abonniert Fremd-Datenpunkte
 * und lädt alle Initialwerte gesammelt vor der ersten Schwellenauswertung.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 */
export async function initPvManagement(adapter: LuxtronikAdapter): Promise<void> {
	const state = getPvState(adapter);
	if (state.pvStartTimer) {
		adapter.clearTimeout(state.pvStartTimer);
		state.pvStartTimer = undefined;
	}
	if (state.pvStopTimer) {
		adapter.clearTimeout(state.pvStopTimer);
		state.pvStopTimer = undefined;
	}
	stopFreshnessWatchdog(adapter);

	if (state.pendingEvalDeferred) {
		state.pendingEvalDeferred.resolve();
		state.pendingEvalDeferred = null;
		state.pendingForceReapply = false;
	}

	const config = adapter.config;
	if (!config.pv_active || !config.pv_feed_in_dp || config.pv_feed_in_dp.trim() === '') {
		writeLog('[PV] PV surplus management is disabled or no valid datapoint provided.', 'debug');
		return;
	}

	state.systemLatitude = null;
	state.systemLongitude = null;
	state.sunsetBlockLoggedDate = '';
	state.lastStaleWarnTs = 0;

	if (config.pv_sunset_cutoff_active) {
		try {
			const sysConfig = await adapter.getForeignObjectAsync('system.config');
			const sysCommon = sysConfig?.common as Record<string, unknown> | undefined;
			const lat = parseConfigFloat(sysCommon?.latitude, NaN);
			const lon = parseConfigFloat(sysCommon?.longitude, NaN);
			if (Number.isFinite(lat) && Number.isFinite(lon) && (lat !== 0 || lon !== 0)) {
				state.systemLatitude = lat;
				state.systemLongitude = lon;
				const now = new Date();
				const sunriseTs = calculateSunEventTimestamp(now, lat, lon, true);
				const sunsetTs = calculateSunEventTimestamp(now, lat, lon, false);
				const sunriseStr = sunriseTs
					? new Date(sunriseTs).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
					: 'n/a';
				const sunsetStr = sunsetTs
					? new Date(sunsetTs).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
					: 'n/a';
				const bufferMin = parseConfigFloat(config.pv_sunset_buffer, 60);
				writeLog(
					`[PV] Sunset cutoff & night lock enabled (${bufferMin} min before sunset). System coordinates loaded (${lat}, ${lon}, today's daylight: ${sunriseStr}–${sunsetStr}).`,
					'info',
				);
			} else {
				writeLog(
					'[PV] Sunset cutoff is enabled, but no valid latitude/longitude found in system.config. Feature paused.',
					'warn',
				);
			}
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : String(err);
			writeLog(`[PV] Failed to read coordinates from system.config: ${msg}`, 'warn');
		}
	}

	try {
		state.gridNetSample = createEmptySample();
		state.gridImportSample = createEmptySample();
		state.batteryNetSample = createEmptySample();
		state.batteryDischargeSample = createEmptySample();
		state.wpPowerSample = createEmptySample();
		state.pvIsBoostActive = false;
		state.pvWaitingForCycleEnd = false;
		state.activeBoostWwApplied = false;
		state.activeBoostHzApplied = false;
		state.isEvaluatingPv = false;
		state.deactivatingPromise = null;
		state.pendingEvalDeferred = null;
		state.pendingForceReapply = false;
		state.originalWw = null;
		state.originalHz = null;

		const dpActive = getDpPath('pv_boost_active');
		const dpSince = getDpPath('pv_boost_active_since');

		// RECOVERY NACH ADAPTER-NEUSTART
		const prevActiveState = dpActive ? await adapter.getStateAsync(dpActive) : null;
		let recoveryComplete = true;
		if (prevActiveState?.val === true) {
			const defaultWw = parseConfigFloat(config.sync_warmwater_target_temperature, 54);
			const defaultHz = parseConfigFloat(config.sync_heating_temperature, 0);
			writeLog(
				`[PV] Previous PV boost was active before restart. Restoring baseline (WW: ${defaultWw}°C, Heating Offset: ${defaultHz}K).`,
				'info',
			);
			try {
				await adapter.syncConfigValue('temperature_hot_water_target', defaultWw);
			} catch (recErr: unknown) {
				recoveryComplete = false;
				const msg = recErr instanceof Error ? recErr.message : String(recErr);
				writeLog(`[PV] Failed to restore hot water baseline after restart: ${msg}`, 'error');
			}
			try {
				await adapter.syncConfigValue('heating_temperature', defaultHz);
			} catch (recErr: unknown) {
				recoveryComplete = false;
				const msg = recErr instanceof Error ? recErr.message : String(recErr);
				writeLog(`[PV] Failed to restore heating offset baseline after restart: ${msg}`, 'error');
			}
		}

		if (recoveryComplete) {
			if (dpActive) {
				await adapter.setState(dpActive, { val: false, ack: true });
			}
			if (dpSince) {
				await adapter.setState(dpSince, { val: '', ack: true });
			}
		}

		const sensorIdsToSeed: string[] = [];

		const gridDp = config.pv_feed_in_dp.trim();
		await adapter.subscribeForeignStatesAsync(gridDp);
		sensorIdsToSeed.push(gridDp);
		writeLog(`[PV] Initialized PV management. Subscribed to grid feed-in: ${gridDp}`, 'info');

		if (config.pv_grid_import_dp && config.pv_grid_import_dp.trim() !== '') {
			const gridImpDp = config.pv_grid_import_dp.trim();
			await adapter.subscribeForeignStatesAsync(gridImpDp);
			sensorIdsToSeed.push(gridImpDp);
			writeLog(`[PV] Subscribed to separate grid import datapoint: ${gridImpDp}`, 'info');
		}

		if (config.pv_battery_active && config.pv_battery_dp && config.pv_battery_dp.trim() !== '') {
			const batDp = config.pv_battery_dp.trim();
			await adapter.subscribeForeignStatesAsync(batDp);
			sensorIdsToSeed.push(batDp);
			writeLog(`[PV] Battery prioritization active. Subscribed to battery datapoint: ${batDp}`, 'info');
		}

		if (
			config.pv_battery_active &&
			config.pv_battery_discharge_dp &&
			config.pv_battery_discharge_dp.trim() !== ''
		) {
			const batDisDp = config.pv_battery_discharge_dp.trim();
			await adapter.subscribeForeignStatesAsync(batDisDp);
			sensorIdsToSeed.push(batDisDp);
			writeLog(`[PV] Subscribed to separate battery discharge datapoint: ${batDisDp}`, 'info');
		}

		if (config.pv_wp_power_active && config.pv_wp_power_dp && config.pv_wp_power_dp.trim() !== '') {
			const wpDp = config.pv_wp_power_dp.trim();
			await adapter.subscribeForeignStatesAsync(wpDp);
			sensorIdsToSeed.push(wpDp);
			writeLog(`[PV] Heat pump power compensation active. Subscribed to WP power datapoint: ${wpDp}`, 'info');
		}

		let seededAny = false;
		await Promise.all(
			sensorIdsToSeed.map(async oid => {
				try {
					const initialState = await adapter.getForeignStateAsync(oid);
					if (updateSensorCache(adapter, oid, initialState)) {
						seededAny = true;
					}
				} catch {
					/* ignore initial fetch error */
				}
			}),
		);

		if (seededAny) {
			processSurplusThresholds(adapter);
		}
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`[PV] Error initializing PV management: ${msg}`, 'error');
	}
}

/**
 * Wird bei jeder Änderung eines Foreign-States aufgerufen. Berechnet die Netto-Bilanz aus Netz + Batterie + WP.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param id - Die ID (OID) des geänderten Datenpunkts.
 * @param state - Das neue ioBroker State-Objekt.
 */
export function handlePvFeedInChange(adapter: LuxtronikAdapter, id: string, state: ioBroker.State): void {
	if (!updateSensorCache(adapter, id, state)) {
		return;
	}
	processSurplusThresholds(adapter);
}

/**
 * Startet den dynamischen PV-Boost basierend auf den strikten Konfigurationswerten.
 * Markiert den Boost nur dann als aktiv, wenn mindestens ein Sollwert erfolgreich auf die Hardware geschrieben wurde.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 */
async function activateBoost(adapter: LuxtronikAdapter): Promise<void> {
	const state = getPvState(adapter);
	state.pvStartTimer = undefined;
	if (state.pvIsBoostActive) {
		syncFreshnessWatchdog(adapter);
		return;
	}

	const config = adapter.config as Record<string, any>;

	const sunBlock = getSunBlockStatus(adapter);
	if (sunBlock !== 'none') {
		writeLog(`[PV] Activation aborted: ${sunBlock === 'night' ? 'Night lock' : 'Sunset cutoff'} active.`, 'info');
		syncFreshnessWatchdog(adapter);
		return;
	}

	const thresholdStart = parseConfigFloat(config.pv_threshold_start, 2000);
	const { realSurplusW, totalSurplusW, effectiveWpW, mandatoryFresh, staleReason } = computeSurplus(state, config);

	if (!mandatoryFresh) {
		writeLog(`[PV] Activation aborted: ${staleReason}.`, 'warn');
		syncFreshnessWatchdog(adapter);
		return;
	}

	if (totalSurplusW < thresholdStart) {
		writeLog(
			`[PV] Activation aborted: Current surplus (${totalSurplusW} W) is below start threshold (${thresholdStart} W).`,
			'info',
		);
		syncFreshnessWatchdog(adapter);
		return;
	}

	if (!hasSufficientRealSurplusForStart(config, realSurplusW, effectiveWpW)) {
		writeLog(
			`[PV] Activation aborted: Real net surplus (${realSurplusW} W) < ${MIN_REAL_SURPLUS_FOR_START_W} W while WP power compensation (${Math.round(effectiveWpW)} W) is active.`,
			'info',
		);
		syncFreshnessWatchdog(adapter);
		return;
	}

	const boostWwAmount = Math.max(0, parseConfigFloat(config.pv_boost_ww, 0));
	const boostHzAmount = Math.max(0, parseConfigFloat(config.pv_boost_hz, 0));
	if (boostWwAmount <= 0 && boostHzAmount <= 0) {
		writeLog('[PV] Activation skipped: Both hot water and heating boost amounts are configured to 0 K.', 'debug');
		syncFreshnessWatchdog(adapter);
		return;
	}

	try {
		state.originalWw = parseConfigFloat(config.sync_warmwater_target_temperature, 54);
		state.originalHz = parseConfigFloat(config.sync_heating_temperature, 0);

		state.pvIsBoostActive = true;
		state.pvWaitingForCycleEnd = false;
		state.activeBoostWwApplied = false;
		state.activeBoostHzApplied = false;

		writeLog(
			`[PV] Timer finished. Activating boost logic with clean config base (WW: ${state.originalWw}°C, Hz: ${state.originalHz}K)...`,
			'info',
		);

		let evalError: Error | null = null;
		try {
			await evaluatePvBoost(adapter, true);
		} catch (err: unknown) {
			evalError =
				err instanceof Error
					? err
					: new Error(typeof err === 'string' ? err : 'Unexpected PV evaluation error');
		}

		// Wurde KEIN einziger Sollwert erfolgreich auf die Hardware geschrieben -> Boost nicht als aktiv markieren!
		if (!state.activeBoostWwApplied && !state.activeBoostHzApplied) {
			state.pvIsBoostActive = false;
			state.pvWaitingForCycleEnd = false;
			state.originalWw = null;
			state.originalHz = null;
			const msg = evalError ? evalError.message : 'no boost setpoint could be applied';
			writeLog(`[PV] Activation failed (hardware write not confirmed): ${msg}`, 'error');
			syncFreshnessWatchdog(adapter);
			return;
		}

		if (evalError) {
			writeLog(
				`[PV] Partial activation: At least one boost setpoint was applied, but another failed (${evalError.message}).`,
				'warn',
			);
		}

		const nowStr = new Date().toISOString().replace('T', ' ').substring(0, 19);
		const dpActive = getDpPath('pv_boost_active');
		const dpSince = getDpPath('pv_boost_active_since');
		const dpLast = getDpPath('pv_boost_last_activation');

		if (dpActive) {
			await adapter.setState(dpActive, { val: true, ack: true });
		}
		if (dpSince) {
			await adapter.setState(dpSince, { val: nowStr, ack: true });
		}
		if (dpLast) {
			await adapter.setState(dpLast, { val: nowStr, ack: true });
		}
	} catch (err: unknown) {
		if (!state.activeBoostWwApplied && !state.activeBoostHzApplied) {
			state.pvIsBoostActive = false;
			state.originalWw = null;
			state.originalHz = null;
		}
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`[PV] Error activating boost: ${msg}`, 'error');
	} finally {
		syncFreshnessWatchdog(adapter);
	}
}

/**
 * Evaluiert fortlaufend die Prioritäten und gibt das sekundäre Ziel frei, sobald das primäre Ziel erreicht ist.
 * Parallele Aufrufe werden sauber serialisiert und erhalten ein Promise auf den tatsächlich ausstehenden
 * Folgedurchlauf (inkl. Weiterreichung von Erfolg oder Schreibfehler).
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param forceReapply - Erzwingt das erneute Schreiben der PV-Sollwerte (z.B. nach einem Leerlauf-Reset).
 */
export async function evaluatePvBoost(adapter: LuxtronikAdapter, forceReapply = false): Promise<void> {
	const state = getPvState(adapter);
	if (!state.pvIsBoostActive || state.pvWaitingForCycleEnd) {
		return;
	}

	if (state.isEvaluatingPv) {
		state.pendingForceReapply = state.pendingForceReapply || forceReapply;
		if (!state.pendingEvalDeferred) {
			state.pendingEvalDeferred = createDeferred();
		}
		return state.pendingEvalDeferred.promise;
	}

	state.isEvaluatingPv = true;
	let firstRunError: Error | null = null;
	let isFirstRun = true;
	let currentDeferred: DeferredPromise | null = null;
	let currentForceReapply = forceReapply;

	try {
		while (true) {
			let runError: Error | null = null;
			try {
				if (state.pvIsBoostActive && !state.pvWaitingForCycleEnd) {
					await runSinglePvEvaluation(adapter, state, currentForceReapply);
				}
			} catch (err: unknown) {
				runError =
					err instanceof Error
						? err
						: new Error(typeof err === 'string' ? err : 'Unexpected PV evaluation error');
			}

			if (isFirstRun) {
				firstRunError = runError;
				isFirstRun = false;
			} else if (currentDeferred) {
				if (runError) {
					currentDeferred.reject(runError);
				} else {
					currentDeferred.resolve();
				}
			}

			if (state.pendingEvalDeferred) {
				currentDeferred = state.pendingEvalDeferred;
				currentForceReapply = state.pendingForceReapply;
				state.pendingEvalDeferred = null;
				state.pendingForceReapply = false;
			} else {
				break;
			}
		}
	} finally {
		state.isEvaluatingPv = false;
		if (state.pendingEvalDeferred) {
			state.pendingEvalDeferred.resolve();
			state.pendingEvalDeferred = null;
			state.pendingForceReapply = false;
		}
	}

	if (firstRunError) {
		throw firstRunError;
	}
}

/**
 * Setzt die Werte auf die Konfigurations-Standards zurück.
 * Parallele Aufrufe warten auf denselben laufenden Reset-Vorgang; `pvIsBoostActive` wird nur
 * dann auf false gesetzt, wenn alle erforderlichen Hardware-Rücksetzungen bestätigt wurden.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 */
function deactivateBoost(adapter: LuxtronikAdapter): Promise<void> {
	const state = getPvState(adapter);
	if (state.deactivatingPromise) {
		return state.deactivatingPromise;
	}

	let run: Promise<void> | null = null;
	const work = (async (): Promise<void> => {
		try {
			const config = adapter.config;

			const targetWw = parseConfigFloat(config.sync_warmwater_target_temperature, 54);
			const targetHz = parseConfigFloat(config.sync_heating_temperature, 0);

			writeLog(`[PV] Reverting values to original base targets (WW: ${targetWw}°C, Hz: ${targetHz}K).`, 'info');

			let firstError: Error | null = null;

			try {
				await adapter.syncConfigValue('temperature_hot_water_target', targetWw);
				state.activeBoostWwApplied = false;
			} catch (err: unknown) {
				const errObj = err instanceof Error ? err : new Error(String(err));
				firstError = firstError ?? errObj;
				writeLog(`[PV] Failed to revert hot water target to ${targetWw}°C: ${errObj.message}`, 'error');
			}

			if (!adapter.forcedHeatingBoostActive) {
				try {
					await adapter.syncConfigValue('heating_temperature', targetHz);
					state.activeBoostHzApplied = false;
				} catch (err: unknown) {
					const errObj = err instanceof Error ? err : new Error(String(err));
					firstError = firstError ?? errObj;
					writeLog(`[PV] Failed to revert heating offset to ${targetHz}K: ${errObj.message}`, 'error');
				}
			} else {
				state.activeBoostHzApplied = false;
			}

			if (firstError) {
				state.pvWaitingForCycleEnd = false;
				throw firstError;
			}

			state.pvIsBoostActive = false;
			state.pvWaitingForCycleEnd = false;
			state.activeBoostWwApplied = false;
			state.activeBoostHzApplied = false;
			state.originalWw = null;
			state.originalHz = null;

			const dpActive = getDpPath('pv_boost_active');
			const dpSince = getDpPath('pv_boost_active_since');

			if (dpActive) {
				await adapter.setState(dpActive, { val: false, ack: true });
			}
			if (dpSince) {
				await adapter.setState(dpSince, { val: '', ack: true });
			}
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : String(err);
			writeLog(`[PV] Error deactivating boost: ${msg}`, 'error');
			throw err instanceof Error ? err : new Error(msg);
		}
	})();

	run = work.finally(() => {
		if (state.deactivatingPromise === run) {
			state.deactivatingPromise = null;
		}
		syncFreshnessWatchdog(adapter);
	});

	state.deactivatingPromise = run;
	return run;
}

/**
 * Startet den Abbruch nach Ablauf der Ausschaltverzögerung.
 * Setzt inaktive Betriebsarten sofort zurück und prüft für die aktive Betriebsart
 * die tatsächliche Verdichterlaufzeit (Time_WPein_akt / VD1out) statt nur WP_BZ_akt.lc.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 */
async function initiateDeactivation(adapter: LuxtronikAdapter): Promise<void> {
	const state = getPvState(adapter);
	state.pvStopTimer = undefined;
	if (!state.pvIsBoostActive) {
		syncFreshnessWatchdog(adapter);
		return;
	}

	const config = adapter.config;
	const targetWw = parseConfigFloat(config.sync_warmwater_target_temperature, 54);
	const targetHz = parseConfigFloat(config.sync_heating_temperature, 0);

	writeLog('[PV] Deactivation timer finished.', 'info');

	if (config.pv_finish_cycle) {
		try {
			const bzPath = getDpPath('WP_BZ_akt');
			const [bzState, compressorInfo] = await Promise.all([
				bzPath ? adapter.getStateAsync(bzPath) : Promise.resolve(null),
				getCompressorRuntimeInfo(adapter),
			]);
			const bzVal = bzState && bzState.val !== null ? Number(bzState.val) : 5;

			if (bzVal === 0 || bzVal === 4) {
				try {
					await adapter.syncConfigValue('temperature_hot_water_target', targetWw);
					state.activeBoostWwApplied = false;
				} catch (wwErr: unknown) {
					const msg = wwErr instanceof Error ? wwErr.message : String(wwErr);
					writeLog(`[PV] Failed to reset inactive hot water target: ${msg}`, 'error');
				}
			} else if (bzVal === 1) {
				if (!adapter.forcedHeatingBoostActive) {
					try {
						await adapter.syncConfigValue('heating_temperature', targetHz);
						state.activeBoostHzApplied = false;
					} catch (hzErr: unknown) {
						const msg = hzErr instanceof Error ? hzErr.message : String(hzErr);
						writeLog(`[PV] Failed to reset inactive heating offset: ${msg}`, 'error');
					}
				} else {
					state.activeBoostHzApplied = false;
				}
			}

			const runtimeMinutes =
				compressorInfo.runtimeMinutes !== null
					? compressorInfo.runtimeMinutes
					: bzState?.lc
						? (Date.now() - bzState.lc) / 60000
						: 999;

			if (compressorInfo.isCompressorRunning && bzVal !== 5 && runtimeMinutes < 10) {
				const remainingMs = Math.max(10000, Math.ceil((10 - runtimeMinutes) * 60000));
				writeLog(
					`[PV] Compressor running for ${Math.round(runtimeMinutes)} min (< 10 min minimum runtime). Delaying final reset by ${Math.ceil(remainingMs / 60000)} min.`,
					'info',
				);
				state.pvWaitingForCycleEnd = true;
				state.pvStopTimer = adapter.setTimeout(() => {
					state.pvStopTimer = undefined;
					void deactivateBoost(adapter).catch(() => undefined);
				}, remainingMs);
				syncFreshnessWatchdog(adapter);
				return;
			}
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : String(err);
			writeLog(`[PV] Error checking compressor status: ${msg}`, 'error');
		}
	}

	await deactivateBoost(adapter).catch(() => undefined);
}

/**
 * Überwacht den Betriebszustand (WP_BZ_akt). Wird aus der main.ts aufgerufen.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param newBzVal - Der neue Wert von WP_BZ_akt.
 */
export async function handlePvCycleCheck(adapter: LuxtronikAdapter, newBzVal: number): Promise<void> {
	const state = getPvState(adapter);
	if (state.pvWaitingForCycleEnd && newBzVal === 5) {
		if (state.pvStopTimer) {
			adapter.clearTimeout(state.pvStopTimer);
			state.pvStopTimer = undefined;
		}
		writeLog('[PV] Compressor finished cycle (Status: 5). Resetting PV boost targets now.', 'info');
		await deactivateBoost(adapter).catch(() => undefined);
	}
}

/**
 * Bricht den PV-Boost dieser Instanz manuell oder beim Adapter-Shutdown ab und räumt alle aktiven PV-Timer auf.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 */
export async function forceResetPvBoost(adapter: LuxtronikAdapter): Promise<void> {
	const state = pvStates.get(adapter);
	if (!state) {
		return;
	}

	if (state.pvStartTimer) {
		adapter.clearTimeout(state.pvStartTimer);
		state.pvStartTimer = undefined;
	}
	if (state.pvStopTimer) {
		adapter.clearTimeout(state.pvStopTimer);
		state.pvStopTimer = undefined;
	}
	stopFreshnessWatchdog(adapter);

	if (state.pvIsBoostActive || state.pvWaitingForCycleEnd) {
		writeLog('[PV] Manual override / shutdown triggered. Cancelling active PV boost...', 'info');
		try {
			await deactivateBoost(adapter);
		} finally {
			stopFreshnessWatchdog(adapter);
		}
	}
}
