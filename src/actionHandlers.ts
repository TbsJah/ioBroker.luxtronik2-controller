import { isSimulationMode, recordDecision } from './decisionLogger';
import { writeLog } from './logger';
import { isPvBoostActive } from './pvManager';
import { getDpPath } from './stateMapping';
import type { LuxtronikAdapter } from './types';

const CONSTANTS = {
	MIN_WW_TARGET: 30,
	MAX_WW_TARGET: 70,
	MIN_PLAUSIBLE_WW_TEMP: 5,
	MAX_PLAUSIBLE_WW_TEMP: 85,
	MIN_PLAUSIBLE_RETURN_TEMP: -20,
	MAX_PLAUSIBLE_RETURN_TEMP: 90,
	MIN_PLAUSIBLE_RETURN_TARGET: 5,
	MAX_PLAUSIBLE_RETURN_TARGET: 80,
};

/**
 * Liest eine endliche Zahl aus einem ioBroker-State oder liefert null.
 *
 * @param state - Der gelesene ioBroker-State.
 * @returns Endliche Zahl oder null bei fehlendem/ungültigem Wert.
 */
function readFiniteNumber(state: ioBroker.State | null | undefined): number | null {
	if (!state || state.val === null || state.val === undefined || state.val === '') {
		return null;
	}
	const num = typeof state.val === 'number' ? state.val : parseFloat(String(state.val).trim().replace(',', '.'));
	return Number.isFinite(num) ? num : null;
}

/**
 * Stößt eine einmalige Warmwasserbereitung (Zwangswarmwasser) durch temporäre Sollwert-Anhebung an.
 * Bricht bei fehlendem oder unplausiblem Ist-Sensor ab und begrenzt den Zielwert auf 30–70 °C.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param id - Die vollständige Objekt-ID des ausgelösten Aktions-Datenpunkts.
 */
export async function handleZwangswarmwasser(adapter: LuxtronikAdapter, id: string): Promise<void> {
	const localId = id.replace(`${adapter.namespace}.`, '');
	await adapter.setState(localId, { val: false, ack: true });

	try {
		const [wwIstState, wwSollState, wwHystState] = await Promise.all([
			adapter.getStateAsync(getDpPath('Wamwassertemperatur_Ist')),
			adapter.getStateAsync(getDpPath('Wamwassertemperatur_Soll')),
			adapter.getStateAsync(getDpPath('hotWaterTemperatureHysteresis')),
		]);

		const wwIst = readFiniteNumber(wwIstState);
		if (wwIst === null || wwIst < CONSTANTS.MIN_PLAUSIBLE_WW_TEMP || wwIst > CONSTANTS.MAX_PLAUSIBLE_WW_TEMP) {
			await recordDecision(adapter, {
				rule: 'Action',
				outcome: 'blocked',
				channel: 'none',
				target: 'temperature_hot_water_target',
				summary: 'Zwangswarmwasser abgebrochen: Warmwasser-Istwert fehlt oder ist unplausibel.',
				reason: `wwIst=${String(wwIstState?.val)}`,
			});
			writeLog(
				`Forced hot water: Aborted - Actual hot water temperature is missing or implausible (${String(wwIstState?.val)}).`,
				'warn',
			);
			return;
		}

		const fallbackWw =
			parseFloat(String(adapter.config.sync_warmwater_target_temperature ?? 54).replace(',', '.')) || 54;
		const wwSoll = readFiniteNumber(wwSollState) ?? fallbackWw;
		const wwHyst = readFiniteNumber(wwHystState) ?? 2.0;

		const rawForceSoll = Math.round((wwIst + wwHyst + 1.5) * 10) / 10;
		const forceSoll = Math.min(CONSTANTS.MAX_WW_TARGET, Math.max(CONSTANTS.MIN_WW_TARGET, rawForceSoll));

		const nextOriginalTarget =
			adapter.config.idle_defaults_aktiv === true || isPvBoostActive(adapter) ? fallbackWw : wwSoll;

		await adapter.syncConfigValue('temperature_hot_water_target', forceSoll);
		await recordDecision(adapter, {
			rule: 'Action',
			outcome: isSimulationMode(adapter) ? 'simulated' : 'applied',
			channel: isSimulationMode(adapter) ? 'simulation' : 'tcp',
			target: 'temperature_hot_water_target',
			requestedValue: forceSoll,
			confirmedValue: isSimulationMode(adapter) ? null : forceSoll,
			summary: isSimulationMode(adapter)
				? `Würde Zwangswarmwasser auslösen: Sollwert auf ${forceSoll} °C.`
				: `Zwangswarmwasser ausgelöst: Sollwert temporär auf ${forceSoll} °C gesetzt.`,
			metrics: { wwIst, wwHyst },
		});
		if (adapter.forcedWwOriginalTarget === null || adapter.forcedWwOriginalTarget === undefined) {
			adapter.forcedWwOriginalTarget = nextOriginalTarget;
		}

		writeLog(
			`Forced hot water: Triggered - Target temporarily set to ${forceSoll}°C (actual: ${wwIst}°C, hysteresis: ${wwHyst}K).`,
			'info',
		);
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`Error executing forced hot water: ${msg}`, 'error');
	}
}

/**
 * Stößt einen Heiztakt (Zwangsheizen) über eine dynamische Anhebung der Parallelverschiebung an.
 * Bricht bei fehlendem/unplausiblem Rücklauffühler oder bereits laufendem Heizbetrieb ab.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param id - Die vollständige Objekt-ID des ausgelösten Aktions-Datenpunkts.
 */
export async function handleZwangsheizen(adapter: LuxtronikAdapter, id: string): Promise<void> {
	const localId = id.replace(`${adapter.namespace}.`, '');
	await adapter.setState(localId, { val: false, ack: true });

	try {
		const [bzState, rlState, rlSollState, hystereseState] = await Promise.all([
			adapter.getStateAsync(getDpPath('WP_BZ_akt')),
			adapter.getStateAsync(getDpPath('temperature_return')),
			adapter.getStateAsync(getDpPath('temperature_target_return')),
			adapter.getStateAsync(getDpPath('returnTemperatureHysteresis')),
		]);

		const bzVal = readFiniteNumber(bzState);
		if (bzVal === 0) {
			writeLog('Forced heating: Ignored - Heat pump is already in heating mode.', 'info');
			return;
		}

		const ruecklauf = readFiniteNumber(rlState);
		const ruecklaufSoll = readFiniteNumber(rlSollState);
		if (
			ruecklauf === null ||
			ruecklauf < CONSTANTS.MIN_PLAUSIBLE_RETURN_TEMP ||
			ruecklauf > CONSTANTS.MAX_PLAUSIBLE_RETURN_TEMP ||
			ruecklaufSoll === null ||
			ruecklaufSoll < CONSTANTS.MIN_PLAUSIBLE_RETURN_TARGET ||
			ruecklaufSoll > CONSTANTS.MAX_PLAUSIBLE_RETURN_TARGET
		) {
			writeLog(
				`Forced heating: Aborted - Return temperature (${String(rlState?.val)}) or target (${String(rlSollState?.val)}) is missing or implausible.`,
				'warn',
			);
			return;
		}

		const hysterese = readFiniteNumber(hystereseState) ?? 1.5;
		const neededDeltaK = Math.max(
			hysterese + 0.5,
			Math.ceil((ruecklauf - ruecklaufSoll + hysterese + 0.5) * 10) / 10,
		);

		await adapter.activateForcedHeatingBoost('ForcedHeating', neededDeltaK);
		writeLog(
			`Forced heating: Triggered - Dynamic heating offset temporarily raised by +${neededDeltaK} K.`,
			'info',
		);
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`Error executing forced heating: ${msg}`, 'error');
	}
}
