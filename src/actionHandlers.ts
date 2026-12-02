import { writeLog } from './logger';
import { pvIsBoostActive } from './pvManager';
import { getDpPath } from './stateMapping';
import type { LuxtronikAdapter } from './types';

// =========================================================
// TYPEN & KONSTANTEN
// =========================================================

const CONSTANTS = {
	/** Status-Code für den Ruhezustand der Anlage */
	STATE_IDLE: 5,
	/** Plausibilitätsgrenzen für Warmwasser-Sensor (°C) */
	WW_SENSOR_MIN: 5,
	WW_SENSOR_MAX: 85,
	/** Zulässiger Zieltemperatur-Bereich für Warmwasser (°C) */
	MIN_WW_TEMP: 30,
	MAX_WW_TEMP: 70,
	/** Plausibilitätsgrenzen für Rücklauftemperaturen (°C) */
	RETURN_SENSOR_MIN: 5,
	RETURN_SENSOR_MAX: 80,
	RETURN_TARGET_MIN: 10,
	RETURN_TARGET_MAX: 70,
};

/**
 * Extrahiert eine endliche Zahl aus einem ioBroker-State oder liefert null bei fehlendem/ungültigem Wert.
 *
 * @param state Der gelesene ioBroker-State.
 * @returns Endliche Zahl oder null.
 */
function readFiniteNumber(state: ioBroker.State | null | undefined): number | null {
	if (!state || state.val === null || state.val === undefined || state.val === '') {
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

// =========================================================
// AKTIONEN
// =========================================================

/**
 * Erzwingt die Warmwasserbereitung durch temporäre Erhöhung des Sollwerts.
 *
 * @param adapter Die Instanz des ioBroker-Adapters.
 * @param id Die ID des auslösenden Datenpunkts.
 */
export async function handleZwangswarmwasser(adapter: LuxtronikAdapter, id: string): Promise<void> {
	try {
		const localId = id.replace(`${adapter.namespace}.`, '');
		await adapter.setState(localId, { val: false, ack: true });

		// Hysterese zusätzlich auslesen, um den perfekten Zielwert zu berechnen
		const [wwIstState, wwSollState, wwHystereseState] = await Promise.all([
			adapter.getStateAsync(getDpPath('Wamwassertemperatur_Ist')),
			adapter.getStateAsync(getDpPath('Wamwassertemperatur_Soll')),
			adapter.getStateAsync(getDpPath('hotWaterTemperatureHysteresis')),
		]);

		const wwIst = readFiniteNumber(wwIstState);
		const wwSoll = readFiniteNumber(wwSollState);
		const rawHysterese = readFiniteNumber(wwHystereseState);
		const wwHysterese = rawHysterese !== null && rawHysterese >= 0.5 && rawHysterese <= 15 ? rawHysterese : 2;

		if (wwIst === null || wwIst < CONSTANTS.WW_SENSOR_MIN || wwIst > CONSTANTS.WW_SENSOR_MAX) {
			writeLog(
				`Forced hot water: Aborted - Missing or implausible actual hot water temperature (${String(wwIstState?.val)}).`,
				'warn',
			);
			return;
		}

		if (wwSoll === null || wwSoll < CONSTANTS.MIN_WW_TEMP || wwSoll > CONSTANTS.MAX_WW_TEMP) {
			writeLog(
				`Forced hot water: Aborted - Missing or implausible hot water target temperature (${String(wwSollState?.val)}).`,
				'warn',
			);
			return;
		}

		if (wwIst >= wwSoll - 1) {
			writeLog(
				`Forced hot water: Ignored - Actual (${wwIst}°C) is already sufficient (Target: ${wwSoll}°C).`,
				'info',
			);
			return;
		}

		// Neuen Sollwert berechnen: Ist-Wert + aktuelle Hysterese + 1.5K Puffer
		let forceSoll = Math.round((wwIst + wwHysterese + 1.5) * 10) / 10;

		// Sicherheitsprüfung: Sollwert auf zulässigen Parameterbereich (30..70 °C) begrenzen
		if (forceSoll < CONSTANTS.MIN_WW_TEMP) {
			forceSoll = CONSTANTS.MIN_WW_TEMP;
		} else if (forceSoll > CONSTANTS.MAX_WW_TEMP) {
			forceSoll = CONSTANTS.MAX_WW_TEMP;
		}

		if (!Number.isFinite(forceSoll)) {
			writeLog('Forced hot water: Aborted - Calculated target temperature is not finite.', 'error');
			return;
		}

		if (adapter.forcedWwOriginalTarget === null || adapter.forcedWwOriginalTarget === undefined) {
			const parsedFallback = parseFloat(
				String(adapter.config.sync_warmwater_target_temperature ?? 54).replace(',', '.'),
			);
			const fallbackWw = Number.isFinite(parsedFallback) ? parsedFallback : 54;
			adapter.forcedWwOriginalTarget =
				adapter.config.idle_defaults_aktiv === true || pvIsBoostActive ? fallbackWw : wwSoll;
		}

		// Statt der Hysterese wird nun der Warmwasser-Sollwert überschrieben
		await adapter.syncConfigValue('temperature_hot_water_target', forceSoll);

		writeLog(
			`Forced hot water: Triggered - Actual (${wwIst}°C) < Target-1 (${wwSoll - 1}°C). Target temperature temporarily set to ${forceSoll}°C.`,
			'info',
		);
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`Forced hot water: Error during execution - ${msg}`, 'error');
	}
}

/**
 * Erzwingt den Heizbetrieb durch temporäre Erhöhung der Parallelverschiebung.
 *
 * @param adapter Die Instanz des ioBroker-Adapters.
 * @param id Die ID des auslösenden Datenpunkts.
 */
export async function handleZwangsheizen(adapter: LuxtronikAdapter, id: string): Promise<void> {
	try {
		const localId = id.replace(`${adapter.namespace}.`, '');
		await adapter.setState(localId, { val: false, ack: true });

		const [bzState, ruecklaufState, ruecklaufSollState, hystereseState] = await Promise.all([
			adapter.getStateAsync(getDpPath('WP_BZ_akt')),
			adapter.getStateAsync(getDpPath('temperature_return')),
			adapter.getStateAsync(getDpPath('temperature_target_return')),
			adapter.getStateAsync(getDpPath('returnTemperatureHysteresis')),
		]);

		const bzVal = readFiniteNumber(bzState);
		const ruecklauf = readFiniteNumber(ruecklaufState);
		const ruecklaufSoll = readFiniteNumber(ruecklaufSollState);
		const rawHysterese = readFiniteNumber(hystereseState);
		const hysterese = rawHysterese !== null && rawHysterese >= 0.5 && rawHysterese <= 10 ? rawHysterese : 1.5;

		if (bzVal === null) {
			writeLog('Forced heating: Aborted - Current operating state (WP_BZ_akt) is unavailable.', 'warn');
			return;
		}

		if (bzVal !== CONSTANTS.STATE_IDLE) {
			writeLog(`Forced heating: Ignored - System is not idle (Status: ${bzVal}).`, 'info');
			return;
		}

		if (
			ruecklauf === null ||
			ruecklauf < CONSTANTS.RETURN_SENSOR_MIN ||
			ruecklauf > CONSTANTS.RETURN_SENSOR_MAX
		) {
			writeLog(
				`Forced heating: Aborted - Missing or implausible return temperature (${String(ruecklaufState?.val)}).`,
				'warn',
			);
			return;
		}

		if (
			ruecklaufSoll === null ||
			ruecklaufSoll < CONSTANTS.RETURN_TARGET_MIN ||
			ruecklaufSoll > CONSTANTS.RETURN_TARGET_MAX
		) {
			writeLog(
				`Forced heating: Aborted - Missing or implausible target return temperature (${String(ruecklaufSollState?.val)}).`,
				'warn',
			);
			return;
		}

		if (ruecklauf >= ruecklaufSoll + hysterese) {
			writeLog(
				`Forced heating: Ignored - Return temperature high enough (${ruecklauf}°C >= ${ruecklaufSoll + hysterese}°C).`,
				'info',
			);
			return;
		}

		const neededDeltaK = Math.max(
			hysterese + 0.5,
			Math.ceil((ruecklauf - ruecklaufSoll + hysterese + 0.5) * 10) / 10,
		);

		if (!Number.isFinite(neededDeltaK)) {
			writeLog('Forced heating: Aborted - Calculated heating offset delta is not finite.', 'error');
			return;
		}

		await adapter.activateForcedHeatingBoost('ForcedHeating', neededDeltaK);
		writeLog(
			`Forced heating: Triggered - Dynamic heating offset temporarily raised by +${neededDeltaK} K.`,
			'info',
		);
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`Forced heating: Error during execution - ${msg}`, 'error');
	}
}
