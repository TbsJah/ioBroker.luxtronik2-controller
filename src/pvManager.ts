import { writeLog } from './logger';
import { getDpPath } from './stateMapping';
import type { LuxtronikAdapter } from './types';

// =========================================================
// CONSTANTS & STATE VARIABLES
// =========================================================

/** Mindest-Nettoüberschuss (Netz + Batterie) in Watt für einen Boost-Start, wenn WP-Kompensation aktiv ist */
const MIN_REAL_SURPLUS_FOR_START_W = 100;
/** Zulässiger Warmwasser-Sollwertbereich (°C) */
const MIN_WW_TARGET_C = 30;
const MAX_WW_TARGET_C = 70;

let pvStartTimer: ioBroker.Timeout | undefined;
let pvStopTimer: ioBroker.Timeout | undefined;
export let pvIsBoostActive = false;
export let pvWaitingForCycleEnd = false;

// Flags für die dynamische Prioritätssteuerung & Nebenläufigkeitsschutz
let activeBoostWwApplied = false;
let activeBoostHzApplied = false;
let isEvaluatingPv = false;
let isDeactivatingPv = false;
let pendingEvaluation = false;
let pendingForceReapply = false;

// Vorzeichenbehaftete Live-Werte für die Netto-Überschuss-Bilanz:
// Netz: + = Einspeisung, - = Netzbezug
// Batterie: + = Laden, - = Entladen
// WP: >= 0 (aktuelle Leistungsaufnahme der Wärmepumpe)
let currentGridNetW = 0;
let currentGridImportW = 0;
let currentBatteryNetW = 0;
let currentBatteryDischargeW = 0;
let currentWpPowerW = 0;

// Cache für die ursprünglichen Werte vor dem Boost
let originalWw: number | null = null;
let originalHz: number | null = null;

// Koordinaten aus system.config für Sonnenaufgang / Sonnenuntergangs-Puffer
let systemLatitude: number | null = null;
let systemLongitude: number | null = null;
let sunsetBlockLoggedDate = '';

type SunBlockStatus = 'none' | 'cutoff' | 'night';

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
	if (!config.pv_sunset_cutoff_active || systemLatitude === null || systemLongitude === null) {
		return 'none';
	}

	const bufferMinutes = Math.max(0, parseConfigFloat(config.pv_sunset_buffer, 60));
	const now = new Date();
	const nowTs = now.getTime();

	const sunriseTs = calculateSunEventTimestamp(now, systemLatitude, systemLongitude, true);
	const sunsetTs = calculateSunEventTimestamp(now, systemLatitude, systemLongitude, false);

	if (sunriseTs === null || sunsetTs === null) {
		return 'none';
	}

	const todayKey = getLocalDateKey(now);

	if (nowTs < sunriseTs || nowTs >= sunsetTs) {
		if (sunsetBlockLoggedDate !== `${todayKey}:night`) {
			sunsetBlockLoggedDate = `${todayKey}:night`;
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
		if (sunsetBlockLoggedDate !== `${todayKey}:cutoff`) {
			sunsetBlockLoggedDate = `${todayKey}:cutoff`;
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
 * Berechnet den realen Netto-Überschuss (ohne WP) und den Gesamt-Überschuss (inkl. WP-Kompensation).
 *
 * @param config - Adapter-Konfiguration.
 * @returns realSurplusW (Netz + Batterie) und totalSurplusW (inkl. WP-Eigenverbrauch).
 */
function computeSurplus(config: Record<string, any>): { realSurplusW: number; totalSurplusW: number } {
	const netGridW = currentGridNetW - currentGridImportW;
	const netBatteryW = currentBatteryNetW - currentBatteryDischargeW;
	const wpCompensationW = config.pv_wp_power_active ? currentWpPowerW : 0;

	const realSurplusW = Math.round(netGridW + netBatteryW);
	const totalSurplusW = Math.round(realSurplusW + wpCompensationW);
	return { realSurplusW, totalSurplusW };
}

/**
 * Prüft, ob ein neuer PV-Boost-Start bei aktiver WP-Leistungskompensation zulässig ist.
 * Verhindert Eigenauslösung durch die laufende WP, wenn kein echter Netto-Überschuss (>= 100 W) anliegt.
 *
 * @param config - Adapter-Konfiguration.
 * @param realSurplusW - Reiner Netz-/Batterie-Überschuss ohne WP-Leistung.
 * @returns true, wenn ein neuer Boost-Start plausibel ist.
 */
function hasSufficientRealSurplusForStart(config: Record<string, any>, realSurplusW: number): boolean {
	if (!config.pv_wp_power_active || currentWpPowerW <= 0) {
		return true;
	}
	return realSurplusW >= MIN_REAL_SURPLUS_FOR_START_W;
}

/**
 * Aktualisiert den internen Sensor-Cache für eine geänderte Fremd-ID, ohne bereits Schwellen auszuwerten.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param id - Die ID (OID) des geänderten Datenpunkts.
 * @param state - Das neue ioBroker State-Objekt.
 * @returns true, wenn die ID einem konfigurierten PV-Sensor entspricht und gültig verarbeitet wurde.
 */
function updateSensorCache(adapter: LuxtronikAdapter, id: string, state: ioBroker.State): boolean {
	const config = adapter.config;
	if (!config.pv_active || !state || state.val === null || state.val === undefined) {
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

	const baseValue = parseConfigFloat(state.val, NaN);
	if (!Number.isFinite(baseValue)) {
		return false;
	}

	// 1. Netz-Leistung (+ = Einspeisung, - = Bezug) + optionaler separater Bezug
	if (isGridDp) {
		const watts = config.pv_feed_in_unit === 'kW' ? baseValue * 1000 : baseValue;
		currentGridNetW = config.pv_feed_in_sign === 'negative' ? -watts : watts;
	}
	if (isGridImportDp) {
		const watts = config.pv_feed_in_unit === 'kW' ? baseValue * 1000 : baseValue;
		currentGridImportW = Math.abs(watts);
	}

	// 2. Batterie-Leistung (+ = Laden, - = Entladen) + optionale separate Entladung
	if (isBatteryDp) {
		const watts = config.pv_battery_unit === 'kW' ? baseValue * 1000 : baseValue;
		currentBatteryNetW = config.pv_battery_sign === 'negative' ? -watts : watts;
	}
	if (isBatteryDischargeDp) {
		const watts = config.pv_battery_unit === 'kW' ? baseValue * 1000 : baseValue;
		currentBatteryDischargeW = Math.abs(watts);
	}

	// 3. Aktuelle WP-Leistungsaufnahme (>= 0 W)
	if (isWpPowerDp) {
		const watts = config.pv_wp_power_unit === 'kW' ? baseValue * 1000 : baseValue;
		currentWpPowerW = watts > 0 ? watts : 0;
	}

	return true;
}

/**
 * Bewertet die aktuellen zwischengespeicherten PV-Sensordaten gegen Start-/Stopp-Schwellen und Nachtsperre.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 */
function processSurplusThresholds(adapter: LuxtronikAdapter): void {
	const config = adapter.config as Record<string, any>;
	const sunBlock = getSunBlockStatus(adapter);

	// Nacht-Notaus: Zwischen Sonnenuntergang und Sonnenaufgang keine Starts und hängende Boosts sauber beenden
	if (sunBlock === 'night') {
		if (pvStartTimer) {
			adapter.clearTimeout(pvStartTimer);
			pvStartTimer = undefined;
			writeLog('[PV] Cancelled pending PV start timer due to night lock.', 'debug');
		}
		if (pvIsBoostActive && !isDeactivatingPv) {
			if (pvStopTimer) {
				adapter.clearTimeout(pvStopTimer);
				pvStopTimer = undefined;
			}
			writeLog(
				'[PV] Night emergency stop: Deactivating lingering PV boost outside daylight hours.',
				'warn',
			);
			void deactivateBoost(adapter);
		}
		return;
	}

	const { realSurplusW, totalSurplusW } = computeSurplus(config);
	const thresholdStart = parseConfigFloat(config.pv_threshold_start, 2000);
	const thresholdStop = parseConfigFloat(config.pv_threshold_stop, 0);
	const delayStartMs = Math.max(0, parseConfigFloat(config.pv_delay_start, 5)) * 60000;
	const delayStopMs = Math.max(0, parseConfigFloat(config.pv_delay_stop, 10)) * 60000;

	if (totalSurplusW >= thresholdStart) {
		if (pvStopTimer) {
			adapter.clearTimeout(pvStopTimer);
			pvStopTimer = undefined;
			writeLog(`[PV] Surplus restored (${totalSurplusW} W >= ${thresholdStart} W). Stop timer cancelled.`, 'info');
		}
		pvWaitingForCycleEnd = false;

		if (!pvIsBoostActive) {
			if (sunBlock === 'cutoff') {
				if (pvStartTimer) {
					adapter.clearTimeout(pvStartTimer);
					pvStartTimer = undefined;
				}
				return;
			}

			if (!hasSufficientRealSurplusForStart(config, realSurplusW)) {
				if (pvStartTimer) {
					adapter.clearTimeout(pvStartTimer);
					pvStartTimer = undefined;
					writeLog(
						`[PV] Start timer cancelled: Real net surplus (${realSurplusW} W) < ${MIN_REAL_SURPLUS_FOR_START_W} W while WP power compensation (${Math.round(currentWpPowerW)} W) is active.`,
						'debug',
					);
				}
				return;
			}

			if (!pvStartTimer) {
				writeLog(
					`[PV] Surplus of ${totalSurplusW} W (net: ${realSurplusW} W, WP: ${Math.round(currentWpPowerW)} W) exceeds start threshold (${thresholdStart} W). Starting ${config.pv_delay_start} min activation timer.`,
					'info',
				);
				pvStartTimer = adapter.setTimeout(() => {
					void activateBoost(adapter);
				}, delayStartMs);
			}
		} else {
			void evaluatePvBoost(adapter);
		}
	} else if (totalSurplusW <= thresholdStop) {
		if (pvStartTimer) {
			adapter.clearTimeout(pvStartTimer);
			pvStartTimer = undefined;
			writeLog(
				`[PV] Surplus dropped to ${totalSurplusW} W (<= ${thresholdStop} W). Start timer cancelled.`,
				'debug',
			);
		}

		if (pvIsBoostActive && !pvStopTimer && !pvWaitingForCycleEnd) {
			writeLog(
				`[PV] Surplus dropped to ${totalSurplusW} W (<= stop threshold ${thresholdStop} W). Starting ${config.pv_delay_stop} min deactivation timer.`,
				'info',
			);
			pvStopTimer = adapter.setTimeout(() => {
				void initiateDeactivation(adapter);
			}, delayStopMs);
		}
	} else {
		// Grauzone (zwischen thresholdStop und thresholdStart, z.B. 1 W bis 1499 W):
		// Nur den Start-Timer abbrechen! Den pvStopTimer NICHT abbrechen, damit kurzes
		// Ausregeln des Wechselrichters (z.B. 10 W) nicht das Abschalten verhindert.
		if (pvStartTimer) {
			adapter.clearTimeout(pvStartTimer);
			pvStartTimer = undefined;
			writeLog(`[PV] Surplus ${totalSurplusW} W is below start threshold. Start timer cancelled.`, 'debug');
		}
		if (pvIsBoostActive) {
			void evaluatePvBoost(adapter);
		}
	}
}

// =========================================================
// MAIN LOGIC
// =========================================================

/**
 * Initialisiert die PV-Überwachung, abonniert Fremd-Datenpunkte und lädt alle Initialwerte
 * gesammelt vor der ersten Schwellenauswertung.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 */
export async function initPvManagement(adapter: LuxtronikAdapter): Promise<void> {
	if (pvStartTimer) {
		adapter.clearTimeout(pvStartTimer);
		pvStartTimer = undefined;
	}
	if (pvStopTimer) {
		adapter.clearTimeout(pvStopTimer);
		pvStopTimer = undefined;
	}

	const config = adapter.config;
	if (!config.pv_active || !config.pv_feed_in_dp || config.pv_feed_in_dp.trim() === '') {
		writeLog('[PV] PV surplus management is disabled or no valid datapoint provided.', 'debug');
		return;
	}

	systemLatitude = null;
	systemLongitude = null;
	sunsetBlockLoggedDate = '';

	if (config.pv_sunset_cutoff_active) {
		try {
			const sysConfig = await adapter.getForeignObjectAsync('system.config');
			const sysCommon = sysConfig?.common as Record<string, unknown> | undefined;
			const lat = parseConfigFloat(sysCommon?.latitude, NaN);
			const lon = parseConfigFloat(sysCommon?.longitude, NaN);
			if (Number.isFinite(lat) && Number.isFinite(lon) && (lat !== 0 || lon !== 0)) {
				systemLatitude = lat;
				systemLongitude = lon;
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
		currentGridNetW = 0;
		currentGridImportW = 0;
		currentBatteryNetW = 0;
		currentBatteryDischargeW = 0;
		currentWpPowerW = 0;
		pvIsBoostActive = false;
		pvWaitingForCycleEnd = false;
		activeBoostWwApplied = false;
		activeBoostHzApplied = false;
		isEvaluatingPv = false;
		isDeactivatingPv = false;
		pendingEvaluation = false;
		pendingForceReapply = false;
		originalWw = null;
		originalHz = null;

		const dpActive = getDpPath('pv_boost_active');
		const dpSince = getDpPath('pv_boost_active_since');

		// RECOVERY NACH ADAPTER-NEUSTART:
		// Falls vor einem Adapter-Neustart noch ein Boost aktiv war, setzen wir die Sollwerte
		// sauber auf die Normalwerte zurück, damit keine 60°C als Geisterwert hängen bleiben.
		const prevActiveState = dpActive ? await adapter.getStateAsync(dpActive) : null;
		if (prevActiveState?.val === true) {
			const defaultWw = parseConfigFloat(config.sync_warmwater_target_temperature, 54);
			const defaultHz = parseConfigFloat(config.sync_heating_temperature, 0);
			writeLog(
				`[PV] Previous PV boost was active before restart. Restoring baseline (WW: ${defaultWw}°C, Heating Offset: ${defaultHz}K).`,
				'info',
			);
			await adapter.syncConfigValue('temperature_hot_water_target', defaultWw);
			await adapter.syncConfigValue('heating_temperature', defaultHz);
		}

		if (dpActive) {
			await adapter.setState(dpActive, { val: false, ack: true });
		}
		if (dpSince) {
			await adapter.setState(dpSince, { val: '', ack: true });
		}

		const sensorIdsToSeed: string[] = [];

		// 1. Netz-Datenpunkt abonnieren
		const gridDp = config.pv_feed_in_dp.trim();
		await adapter.subscribeForeignStatesAsync(gridDp);
		sensorIdsToSeed.push(gridDp);
		writeLog(`[PV] Initialized PV management. Subscribed to grid feed-in: ${gridDp}`, 'info');

		// 1b. Optionaler separater Netzbezug-Datenpunkt (falls Netz-DP nur Einspeisung >= 0 liefert)
		if (config.pv_grid_import_dp && config.pv_grid_import_dp.trim() !== '') {
			const gridImpDp = config.pv_grid_import_dp.trim();
			await adapter.subscribeForeignStatesAsync(gridImpDp);
			sensorIdsToSeed.push(gridImpDp);
			writeLog(`[PV] Subscribed to separate grid import datapoint: ${gridImpDp}`, 'info');
		}

		// 2. Batterie-Datenpunkt abonnieren (falls aktiv)
		if (config.pv_battery_active && config.pv_battery_dp && config.pv_battery_dp.trim() !== '') {
			const batDp = config.pv_battery_dp.trim();
			await adapter.subscribeForeignStatesAsync(batDp);
			sensorIdsToSeed.push(batDp);
			writeLog(`[PV] Battery prioritization active. Subscribed to battery datapoint: ${batDp}`, 'info');
		}

		// 2b. Optionaler separater Batterie-Entlade-Datenpunkt (falls Batterie-DP nur Ladung >= 0 liefert)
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

		// 3. WP-Leistungsaufnahme abonnieren (falls aktiv)
		if (config.pv_wp_power_active && config.pv_wp_power_dp && config.pv_wp_power_dp.trim() !== '') {
			const wpDp = config.pv_wp_power_dp.trim();
			await adapter.subscribeForeignStatesAsync(wpDp);
			sensorIdsToSeed.push(wpDp);
			writeLog(`[PV] Heat pump power compensation active. Subscribed to WP power datapoint: ${wpDp}`, 'info');
		}

		// Alle Initialwerte erst vollständig einlesen, danach EINMAL gemeinsam auswerten (verhindert Teilwerte-Fehlstarts)
		let seededAny = false;
		await Promise.all(
			sensorIdsToSeed.map(async oid => {
				try {
					const initialState = await adapter.getForeignStateAsync(oid);
					if (initialState && updateSensorCache(adapter, oid, initialState)) {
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
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 */
async function activateBoost(adapter: LuxtronikAdapter): Promise<void> {
	pvStartTimer = undefined;
	if (pvIsBoostActive) {
		return;
	}

	const config = adapter.config as Record<string, any>;

	const sunBlock = getSunBlockStatus(adapter);
	if (sunBlock !== 'none') {
		writeLog(`[PV] Activation aborted: ${sunBlock === 'night' ? 'Night lock' : 'Sunset cutoff'} active.`, 'info');
		return;
	}

	// SICHERHEITS-CHECK: Prüfen, ob jetzt im Moment überhaupt noch genügend echter Überschuss da ist!
	const thresholdStart = parseConfigFloat(config.pv_threshold_start, 2000);
	const { realSurplusW, totalSurplusW } = computeSurplus(config);

	if (totalSurplusW < thresholdStart) {
		writeLog(
			`[PV] Activation aborted: Current surplus (${totalSurplusW} W) is below start threshold (${thresholdStart} W).`,
			'info',
		);
		return;
	}

	if (!hasSufficientRealSurplusForStart(config, realSurplusW)) {
		writeLog(
			`[PV] Activation aborted: Real net surplus (${realSurplusW} W) < ${MIN_REAL_SURPLUS_FOR_START_W} W while WP power compensation (${Math.round(currentWpPowerW)} W) is active.`,
			'info',
		);
		return;
	}

	try {
		// Vorgabewert aus der Konfiguration als sichere Basis
		originalWw = parseConfigFloat(config.sync_warmwater_target_temperature, 54);
		originalHz = parseConfigFloat(config.sync_heating_temperature, 0);

		pvIsBoostActive = true;
		pvWaitingForCycleEnd = false;
		activeBoostWwApplied = false;
		activeBoostHzApplied = false;

		writeLog(
			`[PV] Timer finished. Activating boost logic with clean config base (WW: ${originalWw}°C, Hz: ${originalHz}K)...`,
			'info',
		);
		await evaluatePvBoost(adapter, true);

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
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`[PV] Error activating boost: ${msg}`, 'error');
	}
}

/**
 * Evaluiert fortlaufend die Prioritäten und gibt das sekundäre Ziel frei, sobald das primäre Ziel erreicht ist.
 * Serialisiert parallele Aufrufe bei hochfrequenten Sensor-Updates.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param forceReapply - Erzwingt das erneute Schreiben der PV-Sollwerte (z.B. nach einem Leerlauf-Reset).
 */
export async function evaluatePvBoost(adapter: LuxtronikAdapter, forceReapply = false): Promise<void> {
	if (!pvIsBoostActive || pvWaitingForCycleEnd) {
		return;
	}

	if (isEvaluatingPv) {
		pendingEvaluation = true;
		pendingForceReapply = pendingForceReapply || forceReapply;
		return;
	}

	isEvaluatingPv = true;
	try {
		const config = adapter.config as Record<string, any>;
		const priority = config.pv_priority || 'both';

		const boostWwAmount = Math.max(0, parseConfigFloat(config.pv_boost_ww, 0));
		const boostHzAmount = Math.max(0, parseConfigFloat(config.pv_boost_hz, 0));

		const wwDone = activeBoostWwApplied || boostWwAmount <= 0;
		const hzDone = activeBoostHzApplied || boostHzAmount <= 0;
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
			originalWw !== null
				? Math.min(MAX_WW_TARGET_C, Math.max(MIN_WW_TARGET_C, Math.round((originalWw + boostWwAmount) * 10) / 10))
				: null;
		const clampedHzTarget =
			originalHz !== null
				? Math.min(maxHzOffset, Math.max(-maxHzOffset, Math.round((originalHz + boostHzAmount) * 10) / 10))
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
			if (isWwFull || activeBoostHzApplied) {
				shouldBoostHz = true;
			}
		} else if (priority === 'hz') {
			shouldBoostHz = true;
			if (isHzFull || activeBoostWwApplied) {
				shouldBoostWw = true;
			}
		} else {
			shouldBoostWw = true;
			shouldBoostHz = true;
		}

		if (shouldBoostWw && boostWwAmount > 0 && clampedWwTarget !== null) {
			if (!activeBoostWwApplied || forceReapply) {
				await adapter.syncConfigValue('temperature_hot_water_target', clampedWwTarget);
				if (!activeBoostWwApplied) {
					activeBoostWwApplied = true;
					writeLog(
						`[PV] Priority logic: Applying Hot Water boost (+${boostWwAmount}K -> ${clampedWwTarget}°C).`,
						'info',
					);
				}
			}
		} else if ((activeBoostWwApplied || forceReapply) && originalWw !== null) {
			await adapter.syncConfigValue('temperature_hot_water_target', originalWw);
			if (activeBoostWwApplied) {
				activeBoostWwApplied = false;
				writeLog(`[PV] Priority logic: Target reached. Revoking Hot Water boost.`, 'info');
			}
		}

		if (shouldBoostHz && boostHzAmount > 0 && clampedHzTarget !== null) {
			if (!activeBoostHzApplied || forceReapply) {
				if (adapter.forcedHeatingBoostActive) {
					writeLog(
						'[PV] Priority logic: Skipping Heating boost because cycle optimization / forced heating is currently active.',
						'debug',
					);
				} else {
					await adapter.syncConfigValue('heating_temperature', clampedHzTarget);
					if (!activeBoostHzApplied) {
						activeBoostHzApplied = true;
						writeLog(
							`[PV] Priority logic: Applying Heating boost (+${boostHzAmount}K -> ${clampedHzTarget}K).`,
							'info',
						);
					}
				}
			}
		} else if ((activeBoostHzApplied || forceReapply) && originalHz !== null) {
			if (!adapter.forcedHeatingBoostActive) {
				await adapter.syncConfigValue('heating_temperature', originalHz);
			}
			if (activeBoostHzApplied) {
				activeBoostHzApplied = false;
				writeLog(`[PV] Priority logic: Target reached. Revoking Heating boost.`, 'info');
			}
		}
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`[PV] Error evaluating boost priority: ${msg}`, 'error');
	} finally {
		isEvaluatingPv = false;
		if (pendingEvaluation && pvIsBoostActive && !pvWaitingForCycleEnd) {
			const nextForce = pendingForceReapply;
			pendingEvaluation = false;
			pendingForceReapply = false;
			void evaluatePvBoost(adapter, nextForce);
		} else {
			pendingEvaluation = false;
			pendingForceReapply = false;
		}
	}
}

/**
 * Setzt die Werte hart auf die Konfigurations-Standards zurück.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 */
async function deactivateBoost(adapter: LuxtronikAdapter): Promise<void> {
	if (isDeactivatingPv) {
		return;
	}
	isDeactivatingPv = true;
	try {
		const config = adapter.config;

		// Rückfallwerte IMMER aus der Konfiguration nehmen
		const targetWw = parseConfigFloat(config.sync_warmwater_target_temperature, 54);
		const targetHz = parseConfigFloat(config.sync_heating_temperature, 0);

		writeLog(`[PV] Reverting values to original base targets (WW: ${targetWw}°C, Hz: ${targetHz}K).`, 'info');

		await adapter.syncConfigValue('temperature_hot_water_target', targetWw);
		if (!adapter.forcedHeatingBoostActive) {
			await adapter.syncConfigValue('heating_temperature', targetHz);
		}

		pvIsBoostActive = false;
		pvWaitingForCycleEnd = false;
		activeBoostWwApplied = false;
		activeBoostHzApplied = false;
		originalWw = null;
		originalHz = null;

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
	} finally {
		isDeactivatingPv = false;
	}
}

/**
 * Startet den Abbruch nach Ablauf der Ausschaltverzögerung.
 * Setzt die Sollwerte auf Normalwerte zurück, damit ein laufender Takt nur noch bis zum Normalwert
 * zu Ende gefahren wird (inkl. 10-Minuten-Mindestlaufzeitschutz gegen Kurztakte).
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 */
async function initiateDeactivation(adapter: LuxtronikAdapter): Promise<void> {
	pvStopTimer = undefined;
	if (!pvIsBoostActive) {
		return;
	}

	const config = adapter.config;
	// Rückfallwerte IMMER aus der Konfiguration nehmen
	const targetWw = parseConfigFloat(config.sync_warmwater_target_temperature, 54);
	const targetHz = parseConfigFloat(config.sync_heating_temperature, 0);

	writeLog('[PV] Deactivation timer finished.', 'info');

	if (config.pv_finish_cycle) {
		try {
			const bzPath = getDpPath('WP_BZ_akt');
			const bzState = bzPath ? await adapter.getStateAsync(bzPath) : null;
			const bzVal = bzState && bzState.val !== null ? Number(bzState.val) : 5;
			const runningMinutes = bzState?.lc ? (Date.now() - bzState.lc) / 60000 : 999;

			// 1. Inaktive Betriebsart IMMER sofort auf Normalwert zurücksetzen!
			if (bzVal === 0 || bzVal === 4) {
				await adapter.syncConfigValue('temperature_hot_water_target', targetWw);
				activeBoostWwApplied = false;
			} else if (bzVal === 1) {
				if (!adapter.forcedHeatingBoostActive) {
					await adapter.syncConfigValue('heating_temperature', targetHz);
				}
				activeBoostHzApplied = false;
			}

			// 2. Falls der Verdichter gerade erst angelaufen ist (< 10 Min), warten wir exakt
			// die restliche Zeit bis zur 10-Minuten-Mindestlaufzeit ab, bevor wir die aktive
			// Betriebsart auf Normalwert zurücksetzen (verhindert Kurztakte).
			if (bzVal !== 5 && runningMinutes < 10) {
				const remainingMs = Math.max(10000, Math.ceil((10 - runningMinutes) * 60000));
				writeLog(
					`[PV] Compressor running for ${Math.round(runningMinutes)} min (< 10 min minimum runtime). Delaying final reset by ${Math.ceil(remainingMs / 60000)} min.`,
					'info',
				);
				pvWaitingForCycleEnd = true;
				pvStopTimer = adapter.setTimeout(() => {
					pvStopTimer = undefined;
					void deactivateBoost(adapter);
				}, remainingMs);
				return;
			}
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : String(err);
			writeLog(`[PV] Error checking compressor status: ${msg}`, 'error');
		}
	}

	await deactivateBoost(adapter);
}

/**
 * Überwacht den Betriebszustand (WP_BZ_akt). Wird aus der main.ts aufgerufen.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param newBzVal - Der neue Wert von WP_BZ_akt.
 */
export async function handlePvCycleCheck(adapter: LuxtronikAdapter, newBzVal: number): Promise<void> {
	if (pvWaitingForCycleEnd && newBzVal === 5) {
		if (pvStopTimer) {
			adapter.clearTimeout(pvStopTimer);
			pvStopTimer = undefined;
		}
		writeLog('[PV] Compressor finished cycle (Status: 5). Resetting PV boost targets now.', 'info');
		await deactivateBoost(adapter);
	}
}

/**
 * Bricht den PV-Boost manuell oder beim Adapter-Shutdown ab und räumt alle aktiven PV-Timer auf.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 */
export async function forceResetPvBoost(adapter: LuxtronikAdapter): Promise<void> {
	if (pvStartTimer) {
		adapter.clearTimeout(pvStartTimer);
		pvStartTimer = undefined;
	}
	if (pvStopTimer) {
		adapter.clearTimeout(pvStopTimer);
		pvStopTimer = undefined;
	}

	if (pvIsBoostActive || pvWaitingForCycleEnd) {
		writeLog('[PV] Manual override / shutdown triggered. Cancelling active PV boost...', 'info');
		await deactivateBoost(adapter);
	}
}
