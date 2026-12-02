import { writeLog } from './logger';
import { getDpPath } from './stateMapping';
import type { LuxtronikAdapter } from './types';

// =========================================================
// STATE VARIABLES
// =========================================================

let pvStartTimer: ioBroker.Timeout | undefined;
let pvStopTimer: ioBroker.Timeout | undefined;
export let pvIsBoostActive = false;
export let pvWaitingForCycleEnd = false;

// Flags für die dynamische Prioritätssteuerung
let activeBoostWwApplied = false;
let activeBoostHzApplied = false;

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

// Koordinaten aus system.config für den Sonnenuntergangs-Puffer
let systemLatitude: number | null = null;
let systemLongitude: number | null = null;
let sunsetBlockLoggedDate = '';

/**
 * Hilfsfunktion zum sicheren Parsen von Zahlen (fängt deutsche Kommas wie "1,5" ab).
 *
 * @param val - Der zu parsende Konfigurationswert.
 * @param fallback - Fallback-Wert bei ungültiger Eingabe.
 * @returns Die geparste Zahl.
 */
function parseConfigFloat(val: unknown, fallback = 0): number {
	if (typeof val === 'number' && !isNaN(val)) {
		return val;
	}
	if (typeof val === 'string' && val.trim() !== '') {
		const parsed = parseFloat(val.replace(',', '.'));
		return isNaN(parsed) ? fallback : parsed;
	}
	return fallback;
}

/**
 * Berechnet den lokalen Sonnenuntergang (Unix-Timestamp in ms) für das angegebene Datum
 * anhand der Standard-USNO/NOAA-Formel (Zenit 90,833° inkl. Refraktion) ohne externe Abhängigkeiten.
 *
 * @param date - Datum, für das der Sonnenuntergang berechnet werden soll.
 * @param lat - Breitengrad in Dezimalgrad (Nord positiv).
 * @param lon - Längengrad in Dezimalgrad (Ost positiv).
 * @returns Unix-Timestamp des Sonnenuntergangs in ms oder null bei Polartag/-nacht.
 */
function calculateSunsetTimestamp(date: Date, lat: number, lon: number): number | null {
	const rad = Math.PI / 180;
	const deg = 180 / Math.PI;

	const startOfYear = Date.UTC(date.getFullYear(), 0, 1);
	const currentDay = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
	const dayOfYear = Math.floor((currentDay - startOfYear) / 86400000) + 1;

	const lngHour = lon / 15;
	const t = dayOfYear + (18 - lngHour) / 24;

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

	const hourAngle = (Math.acos(cosH) * deg) / 15;
	const localMeanTime = hourAngle + rightAscension - 0.06571 * t - 6.622;
	const utcHours = (((localMeanTime - lngHour) % 24) + 24) % 24;

	const solarNoonUtcHours = 12 - lngHour;
	const hoursAfterNoon = (((utcHours - solarNoonUtcHours) % 24) + 24) % 24;
	return currentDay + (solarNoonUtcHours + hoursAfterNoon) * 3600000;
}

/**
 * Prüft, ob ein neuer PV-Boost wegen des konfigurierten Sonnenuntergangs-Puffers blockiert ist.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @returns true, wenn der Puffer vor Sonnenuntergang bereits erreicht oder überschritten ist.
 */
function isBlockedBySunsetCutoff(adapter: LuxtronikAdapter): boolean {
	const config = adapter.config;
	if (!config.pv_sunset_cutoff_active || systemLatitude === null || systemLongitude === null) {
		return false;
	}

	const bufferMinutes = parseConfigFloat(config.pv_sunset_buffer, 60);
	if (bufferMinutes <= 0) {
		return false;
	}

	const now = new Date();
	const sunsetTs = calculateSunsetTimestamp(now, systemLatitude, systemLongitude);
	if (sunsetTs === null) {
		return false;
	}

	const cutoffTs = sunsetTs - bufferMinutes * 60000;
	if (now.getTime() >= cutoffTs) {
		const todayKey = now.toISOString().substring(0, 10);
		if (sunsetBlockLoggedDate !== todayKey) {
			sunsetBlockLoggedDate = todayKey;
			const sunsetStr = new Date(sunsetTs).toLocaleTimeString('de-DE', {
				hour: '2-digit',
				minute: '2-digit',
			});
			writeLog(
				`[PV] Sunset cutoff active: Blocking new PV boost starts (${bufferMinutes} min buffer before sunset at ${sunsetStr}).`,
				'info',
			);
		}
		return true;
	}

	return false;
}

// =========================================================
// MAIN LOGIC
// =========================================================

/**
 * Initialisiert die PV-Überwachung, abonniert Fremd-Datenpunkte und lädt Initialwerte.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 */
export async function initPvManagement(adapter: LuxtronikAdapter): Promise<void> {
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
			if (!isNaN(lat) && !isNaN(lon) && (lat !== 0 || lon !== 0)) {
				systemLatitude = lat;
				systemLongitude = lon;
				const sunsetTs = calculateSunsetTimestamp(new Date(), lat, lon);
				const sunsetStr = sunsetTs
					? new Date(sunsetTs).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
					: 'n/a';
				const bufferMin = parseConfigFloat(config.pv_sunset_buffer, 60);
				writeLog(
					`[PV] Sunset cutoff enabled (${bufferMin} min before sunset). System coordinates loaded (${lat}, ${lon}, today's sunset: ${sunsetStr}).`,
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
		pvIsBoostActive = false;
		pvWaitingForCycleEnd = false;
		activeBoostWwApplied = false;
		activeBoostHzApplied = false;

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

		// 1. Netz-Datenpunkt abonnieren
		const gridDp = config.pv_feed_in_dp.trim();
		await adapter.subscribeForeignStatesAsync(gridDp);
		writeLog(`[PV] Initialized PV management. Subscribed to grid feed-in: ${gridDp}`, 'info');

		// 1b. Optionaler separater Netzbezug-Datenpunkt (falls Netz-DP nur Einspeisung >= 0 liefert)
		if (config.pv_grid_import_dp && config.pv_grid_import_dp.trim() !== '') {
			const gridImpDp = config.pv_grid_import_dp.trim();
			await adapter.subscribeForeignStatesAsync(gridImpDp);
			writeLog(`[PV] Subscribed to separate grid import datapoint: ${gridImpDp}`, 'info');
			try {
				const initialImpState = await adapter.getForeignStateAsync(gridImpDp);
				if (initialImpState) {
					handlePvFeedInChange(adapter, gridImpDp, initialImpState);
				}
			} catch {
				/* ignore initial fetch error */
			}
		}

		// 2. Batterie-Datenpunkt abonnieren & Initialwert holen (falls aktiv)
		if (config.pv_battery_active && config.pv_battery_dp && config.pv_battery_dp.trim() !== '') {
			const batDp = config.pv_battery_dp.trim();
			await adapter.subscribeForeignStatesAsync(batDp);
			writeLog(`[PV] Battery prioritization active. Subscribed to battery datapoint: ${batDp}`, 'info');

			try {
				const initialBatState = await adapter.getForeignStateAsync(batDp);
				if (initialBatState) {
					handlePvFeedInChange(adapter, batDp, initialBatState);
				}
			} catch {
				/* ignore initial fetch error */
			}
		}
		// 2b. Optionaler separater Batterie-Entlade-Datenpunkt (falls Batterie-DP nur Ladung >= 0 liefert)
		if (
			config.pv_battery_active &&
			config.pv_battery_discharge_dp &&
			config.pv_battery_discharge_dp.trim() !== ''
		) {
			const batDisDp = config.pv_battery_discharge_dp.trim();
			await adapter.subscribeForeignStatesAsync(batDisDp);
			writeLog(`[PV] Subscribed to separate battery discharge datapoint: ${batDisDp}`, 'info');
			try {
				const initialDisState = await adapter.getForeignStateAsync(batDisDp);
				if (initialDisState) {
					handlePvFeedInChange(adapter, batDisDp, initialDisState);
				}
			} catch {
				/* ignore initial fetch error */
			}
		}

		// 3. WP-Leistungsaufnahme abonnieren & Initialwert holen (falls aktiv)
		if (config.pv_wp_power_active && config.pv_wp_power_dp && config.pv_wp_power_dp.trim() !== '') {
			const wpDp = config.pv_wp_power_dp.trim();
			await adapter.subscribeForeignStatesAsync(wpDp);
			writeLog(`[PV] Heat pump power compensation active. Subscribed to WP power datapoint: ${wpDp}`, 'info');

			try {
				const initialWpState = await adapter.getForeignStateAsync(wpDp);
				if (initialWpState) {
					handlePvFeedInChange(adapter, wpDp, initialWpState);
				}
			} catch {
				/* ignore initial fetch error */
			}
		}
		try {
			const initialGridState = await adapter.getForeignStateAsync(gridDp);
			if (initialGridState) {
				handlePvFeedInChange(adapter, gridDp, initialGridState);
			}
		} catch {
			/* ignore initial fetch error */
		}
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`[PV] Error initializing PV management: ${msg}`, 'error');
	}
}

/**
 * Wird bei jeder Änderung eines Foreign-States aufgerufen. Berechnet die Summe aus Netz + Batterie.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param id - Die ID (OID) des geänderten Datenpunkts.
 * @param state - Das neue ioBroker State-Objekt.
 */
export function handlePvFeedInChange(adapter: LuxtronikAdapter, id: string, state: ioBroker.State): void {
	const config = adapter.config;
	if (!config.pv_active || !state || state.val === null || state.val === undefined) {
		return;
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
		return;
	}

	let rawValue = parseConfigFloat(state.val, NaN);
	if (isNaN(rawValue)) {
		return;
	}

	// 1. Netz-Leistung (+ = Einspeisung, - = Bezug) + optionaler separater Bezug
	if (isGridDp) {
		if (config.pv_feed_in_unit === 'kW') {
			rawValue *= 1000;
		}
		currentGridNetW = config.pv_feed_in_sign === 'negative' ? -rawValue : rawValue;
	}
	if (isGridImportDp) {
		if (config.pv_feed_in_unit === 'kW') {
			rawValue *= 1000;
		}
		currentGridImportW = Math.abs(rawValue);
	}

	// 2. Batterie-Leistung (+ = Laden, - = Entladen) + optionale separate Entladung
	if (isBatteryDp) {
		if (config.pv_battery_unit === 'kW') {
			rawValue *= 1000;
		}
		currentBatteryNetW = config.pv_battery_sign === 'negative' ? -rawValue : rawValue;
	}
	if (isBatteryDischargeDp) {
		if (config.pv_battery_unit === 'kW') {
			rawValue *= 1000;
		}
		currentBatteryDischargeW = Math.abs(rawValue);
	}

	// 3. Aktuelle WP-Leistungsaufnahme (>= 0 W)
	if (isWpPowerDp) {
		if (config.pv_wp_power_unit === 'kW') {
			rawValue *= 1000;
		}
		currentWpPowerW = rawValue > 0 ? rawValue : 0;
	}

	// Netto-Überschuss = (Einspeisung - Bezug) + (Laden - Entladen) + WP-Eigenverbrauch
	const netGridW = currentGridNetW - currentGridImportW;
	const netBatteryW = currentBatteryNetW - currentBatteryDischargeW;
	const totalSurplus = Math.round(netGridW + netBatteryW + currentWpPowerW);

	const thresholdStart = parseConfigFloat(config.pv_threshold_start, 2000);
	const thresholdStop = parseConfigFloat(config.pv_threshold_stop, 0);
	const delayStartMs = parseConfigFloat(config.pv_delay_start, 5) * 60000;
	const delayStopMs = parseConfigFloat(config.pv_delay_stop, 10) * 60000;

	if (totalSurplus >= thresholdStart) {
		if (pvStopTimer) {
			adapter.clearTimeout(pvStopTimer);
			pvStopTimer = undefined;
			writeLog(`[PV] Surplus restored (${totalSurplus} W >= ${thresholdStart} W). Stop timer cancelled.`, 'info');
		}
		pvWaitingForCycleEnd = false;

		if (!pvIsBoostActive && !pvStartTimer) {
			if (isBlockedBySunsetCutoff(adapter)) {
				return;
			}
			writeLog(
				`[PV] Surplus of ${totalSurplus} W exceeds start threshold (${thresholdStart} W). Starting ${config.pv_delay_start} min activation timer.`,
				'info',
			);
			pvStartTimer = adapter.setTimeout(() => activateBoost(adapter), delayStartMs);
		} else if (pvIsBoostActive) {
			void evaluatePvBoost(adapter);
		}
	} else if (totalSurplus <= thresholdStop) {
		if (pvStartTimer) {
			adapter.clearTimeout(pvStartTimer);
			pvStartTimer = undefined;
			writeLog(
				`[PV] Surplus dropped to ${totalSurplus} W (<= ${thresholdStop} W). Start timer cancelled.`,
				'debug',
			);
		}

		if (pvIsBoostActive && !pvStopTimer && !pvWaitingForCycleEnd) {
			writeLog(
				`[PV] Surplus dropped to ${totalSurplus} W (<= stop threshold ${thresholdStop} W). Starting ${config.pv_delay_stop} min deactivation timer.`,
				'info',
			);
			pvStopTimer = adapter.setTimeout(() => initiateDeactivation(adapter), delayStopMs);
		}
	} else {
		// Grauzone (zwischen thresholdStop und thresholdStart, z.B. 1 W bis 1499 W):
		// Nur den Start-Timer abbrechen! Den pvStopTimer NICHT abbrechen, damit kurzes
		// Ausregeln des Wechselrichters (z.B. 10 W) nicht das Abschalten verhindert.
		if (pvStartTimer) {
			adapter.clearTimeout(pvStartTimer);
			pvStartTimer = undefined;
			writeLog(`[PV] Surplus ${totalSurplus} W is below start threshold. Start timer cancelled.`, 'debug');
		}
		if (pvIsBoostActive) {
			void evaluatePvBoost(adapter);
		}
	}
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

	const config = adapter.config;

	// SICHERHEITS-CHECK: Prüfen, ob jetzt im Moment überhaupt noch genügend Überschuss da ist!
	const thresholdStart = parseConfigFloat(config.pv_threshold_start, 2000);
	const totalSurplus = Math.round(
		currentGridNetW - currentGridImportW + currentBatteryNetW - currentBatteryDischargeW + currentWpPowerW,
	);
	if (totalSurplus < thresholdStart) {
		writeLog(
			`[PV] Activation aborted: Current surplus (${totalSurplus} W) is below start threshold (${thresholdStart} W).`,
			'info',
		);
		return;
	}
	if (isBlockedBySunsetCutoff(adapter)) {
		writeLog('[PV] Activation aborted: Sunset cutoff window reached during start delay.', 'info');
		return;
	}
	try {
		// GENIAL EINFACH & SICHER: Wir nehmen den Vorgabewert aus der Konfiguration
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
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param forceReapply - Erzwingt das erneute Schreiben der PV-Sollwerte (z.B. nach einem Leerlauf-Reset).
 */
export async function evaluatePvBoost(adapter: LuxtronikAdapter, forceReapply = false): Promise<void> {
	if (!pvIsBoostActive || pvWaitingForCycleEnd) {
		return;
	}

	try {
		const config = adapter.config;
		const priority = config.pv_priority || 'both';

		const boostWwAmount = parseConfigFloat(config.pv_boost_ww, 0);
		const boostHzAmount = parseConfigFloat(config.pv_boost_hz, 0);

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

		const wwIst = wwIstState && typeof wwIstState.val === 'number' ? wwIstState.val : 0;
		const rlIst = rlIstState && typeof rlIstState.val === 'number' ? rlIstState.val : 0;
		const rlSoll = rlSollState && typeof rlSollState.val === 'number' ? rlSollState.val : 0;
		const hzHyst = hzHystState && typeof hzHystState.val === 'number' ? hzHystState.val : 1.5;

		const heatingBlockedByLimit =
			Number(hzLimitState?.val) === 1 && Number(mittelTempState?.val) >= Number(threshLimitState?.val);

		const isWwFull = boostWwAmount <= 0 || (originalWw !== null && wwIst >= originalWw + boostWwAmount);
		const isHzFull = boostHzAmount <= 0 || heatingBlockedByLimit || (rlSoll > 0 && rlIst >= rlSoll + hzHyst);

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

		if (shouldBoostWw && boostWwAmount > 0 && originalWw !== null) {
			if (!activeBoostWwApplied || forceReapply) {
				await adapter.syncConfigValue('temperature_hot_water_target', originalWw + boostWwAmount);
				if (!activeBoostWwApplied) {
					activeBoostWwApplied = true;
					writeLog(
						`[PV] Priority logic: Applying Hot Water boost (+${boostWwAmount}K -> ${originalWw + boostWwAmount}°C).`,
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

		if (shouldBoostHz && boostHzAmount > 0 && originalHz !== null) {
			if (!activeBoostHzApplied || forceReapply) {
				if (adapter.forcedHeatingBoostActive) {
					writeLog(
						'[PV] Priority logic: Skipping Heating boost because cycle optimization / forced heating is currently active.',
						'debug',
					);
				} else {
					await adapter.syncConfigValue('heating_temperature', originalHz + boostHzAmount);
					if (!activeBoostHzApplied) {
						activeBoostHzApplied = true;
						writeLog(
							`[PV] Priority logic: Applying Heating boost (+${boostHzAmount}K -> ${originalHz + boostHzAmount}K).`,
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
	}
}

/**
 * Setzt die Werte hart auf die Konfigurations-Standards zurück.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 */
async function deactivateBoost(adapter: LuxtronikAdapter): Promise<void> {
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
 * Bricht den PV-Boost manuell ab (z.B. wenn der Benutzer den Reset-Button drückt).
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 */
export async function forceResetPvBoost(adapter: LuxtronikAdapter): Promise<void> {
	if (pvIsBoostActive || pvStartTimer || pvStopTimer) {
		writeLog('[PV] Manual override triggered. Cancelling active PV boost...', 'info');

		if (pvStartTimer) {
			adapter.clearTimeout(pvStartTimer);
			pvStartTimer = undefined;
		}
		if (pvStopTimer) {
			adapter.clearTimeout(pvStopTimer);
			pvStopTimer = undefined;
		}

		await deactivateBoost(adapter);
	}
}
