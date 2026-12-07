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
 * Parst eine numerische Konfigurationsangabe sicher mit Fallback.
 *
 * @param val - Rohwert aus der Adapter-Konfiguration.
 * @param fallback - Standardwert bei fehlender oder ungültiger Eingabe.
 * @returns Endliche Zahl oder Fallback.
 */
function parseConfigNumber(val: unknown, fallback: number): number {
	if (typeof val === 'number') {
		return Number.isFinite(val) ? val : fallback;
	}
	if (typeof val === 'string') {
		const trimmed = val.trim();
		if (trimmed === '') {
			return fallback;
		}
		const parsed = Number(trimmed.replace(',', '.'));
		return Number.isFinite(parsed) ? parsed : fallback;
	}
	return fallback;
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

	const cfg = adapter.config as unknown as Record<string, unknown>;
	const isDe = cfg.language === 'de';
	const isSim = isSimulationMode(adapter);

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
				summary: isDe
					? 'Zwangswarmwasser abgebrochen: Warmwasser-Istwert fehlt oder ist unplausibel.'
					: 'Forced hot water aborted: Actual hot water temperature is missing or implausible.',
				reason: `wwIst=${String(wwIstState?.val)}`,
			});
			writeLog(
				`Forced hot water: Aborted - Actual hot water temperature is missing or implausible (${String(wwIstState?.val)}).`,
				'warn',
				adapter,
			);
			return;
		}

		const fallbackWw = parseConfigNumber(adapter.config.sync_warmwater_target_temperature, 54);
		const wwSoll = readFiniteNumber(wwSollState) ?? fallbackWw;
		const wwHyst = readFiniteNumber(wwHystState) ?? 2.0;

		// Niemals unter den aktuellen Sollwert absenken
		const rawForceSoll = Math.round(Math.max(wwSoll, wwIst + wwHyst + 1.5) * 10) / 10;
		const forceSoll = Math.min(CONSTANTS.MAX_WW_TARGET, Math.max(CONSTANTS.MIN_WW_TARGET, rawForceSoll));

		const nextOriginalTarget =
			adapter.config.idle_defaults_aktiv === true || isPvBoostActive(adapter) ? fallbackWw : wwSoll;

		const usesModbusWw = Boolean(
			adapter.modbusManager?.isAvailable && adapter.config.modbus_active && cfg.sync_modbus_holding_5 === true,
		);
		const channel = isSim ? 'simulation' : usesModbusWw ? 'modbus' : 'tcp';

		await adapter.syncConfigValue('temperature_hot_water_target', forceSoll);
		await recordDecision(adapter, {
			rule: 'Action',
			outcome: isSim ? 'simulated' : 'applied',
			channel,
			target: 'temperature_hot_water_target',
			requestedValue: forceSoll,
			confirmedValue: isSim ? null : forceSoll,
			summary: isDe
				? isSim
					? `Würde Zwangswarmwasser auslösen: Sollwert auf ${forceSoll} °C.`
					: `Zwangswarmwasser ausgelöst: Sollwert temporär auf ${forceSoll} °C gesetzt.`
				: isSim
					? `Would trigger forced hot water: Target set to ${forceSoll} °C.`
					: `Forced hot water triggered: Target temporarily set to ${forceSoll} °C.`,
			metrics: { wwIst, wwSoll, wwHyst },
		});

		// Im Simulationsmodus keinen echten Override-Zustand mutieren
		if (!isSim && (adapter.forcedWwOriginalTarget === null || adapter.forcedWwOriginalTarget === undefined)) {
			adapter.forcedWwOriginalTarget = nextOriginalTarget;
		}

		writeLog(
			isSim
				? `[SIMULATION] Forced hot water: Would temporarily set target to ${forceSoll}°C (actual: ${wwIst}°C, target: ${wwSoll}°C, hysteresis: ${wwHyst}K).`
				: `Forced hot water: Triggered - Target temporarily set to ${forceSoll}°C (actual: ${wwIst}°C, target: ${wwSoll}°C, hysteresis: ${wwHyst}K).`,
			'info',
			adapter,
		);
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		await recordDecision(adapter, {
			rule: 'Action',
			outcome: 'error',
			channel: 'none',
			target: 'temperature_hot_water_target',
			summary: isDe
				? 'Zwangswarmwasser fehlgeschlagen: Fehler beim Schreiben des Zielwerts.'
				: 'Forced hot water failed: Error writing target temperature.',
			reason: msg,
		});
		writeLog(`Error executing forced hot water: ${msg}`, 'error', adapter);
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

	const cfg = adapter.config as unknown as Record<string, unknown>;
	const isDe = cfg.language === 'de';
	const isSim = isSimulationMode(adapter);

	try {
		const [bzState, rlState, rlSollState, hystereseState] = await Promise.all([
			adapter.getStateAsync(getDpPath('WP_BZ_akt')),
			adapter.getStateAsync(getDpPath('temperature_return')),
			adapter.getStateAsync(getDpPath('temperature_target_return')),
			adapter.getStateAsync(getDpPath('returnTemperatureHysteresis')),
		]);

		const bzVal = readFiniteNumber(bzState);
		if (bzVal === 0) {
			await recordDecision(adapter, {
				rule: 'Action',
				outcome: 'skipped',
				channel: 'none',
				target: 'heating_temperature',
				summary: isDe
					? 'Zwangsheizen übersprungen: Wärmepumpe befindet sich bereits im Heizbetrieb.'
					: 'Forced heating skipped: Heat pump is already in heating mode.',
				metrics: { bzVal },
			});
			writeLog('Forced heating: Ignored - Heat pump is already in heating mode.', 'info', adapter);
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
			await recordDecision(adapter, {
				rule: 'Action',
				outcome: 'blocked',
				channel: 'none',
				target: 'heating_temperature',
				summary: isDe
					? 'Zwangsheizen abgebrochen: Rücklauf-Ist- oder Sollwert fehlt bzw. ist unplausibel.'
					: 'Forced heating aborted: Return temperature or target is missing or implausible.',
				reason: `rl=${String(rlState?.val)}, rlSoll=${String(rlSollState?.val)}`,
			});
			writeLog(
				`Forced heating: Aborted - Return temperature (${String(rlState?.val)}) or target (${String(rlSollState?.val)}) is missing or implausible.`,
				'warn',
				adapter,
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
			isSim
				? `[SIMULATION] Forced heating: Would raise dynamic heating offset temporarily by +${neededDeltaK} K.`
				: `Forced heating: Triggered - Dynamic heating offset temporarily raised by +${neededDeltaK} K.`,
			'info',
			adapter,
		);
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		await recordDecision(adapter, {
			rule: 'Action',
			outcome: 'error',
			channel: 'none',
			target: 'heating_temperature',
			summary: isDe
				? 'Zwangsheizen fehlgeschlagen: Fehler beim Anheben der Parallelverschiebung.'
				: 'Forced heating failed: Error raising heating offset.',
			reason: msg,
		});
		writeLog(`Error executing forced heating: ${msg}`, 'error', adapter);
	}
}
