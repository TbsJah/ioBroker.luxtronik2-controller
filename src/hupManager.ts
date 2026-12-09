import { isSimulationMode, recordDecision } from './decisionLogger';
import { writeLog } from './logger';
import { getDpPath, getLuxIdByKey } from './stateMapping';
import type { LuxtronikAdapter } from './types';

/**
 * Parst eine numerische Konfigurationsangabe sicher (unterstützt Komma-Dezimaltrennzeichen
 * und behandelt leere Strings als fehlend statt als 0).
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
 * Übernimmt die dynamische Regelung der Heizungsumwälzpumpe (HUP) anhand der Spreizung.
 *
 * @param adapter - Die erweiterte Adapter-Instanz
 * @param istHeizen - Boolean, ob sich die Anlage aktuell im Heizbetrieb befindet
 * @param spreizung - Die aktuell berechnete Temperaturspreizung (Vorlauf - Rücklauf)
 * @param hupAktiv - Die aktuell anliegende Nominalspannung der HUP
 * @param lastPumpOptimization - Timestamp der letzten Anpassung (für Intervall-Sperre)
 * @returns Den aktualisierten Timestamp der letzten Anpassung
 */
export async function handleHupOptimization(
	adapter: LuxtronikAdapter,
	istHeizen: boolean,
	spreizung: number,
	hupAktiv: number,
	lastPumpOptimization: number,
): Promise<number> {
	const config = adapter.config;

	// Abbruch, wenn nicht geheizt wird, das Feature deaktiviert ist oder Messwerte ungültig sind
	if (
		!istHeizen ||
		config.hup_optimierung_aktiv !== true ||
		!Number.isFinite(spreizung) ||
		!Number.isFinite(hupAktiv)
	) {
		return lastPumpOptimization;
	}

	// Erkennung einer PWM-Pumpe (State -> Rohparameter-Fallback P1032 -> bei unbekanntem Typ sicher abbrechen).
	let maxPwmSpeed: number | null = null;
	try {
		const maxPwmState = await adapter.getStateAsync(getDpPath('heating_max_circ_pump_speed'));
		if (maxPwmState && maxPwmState.val !== null && maxPwmState.val !== undefined && maxPwmState.val !== '') {
			const parsed = parseConfigNumber(maxPwmState.val, NaN);
			if (Number.isFinite(parsed)) {
				maxPwmSpeed = parsed;
			}
		}
	} catch {
		// Fallback auf Rohparameter-Cache prüfen
	}

	if (maxPwmSpeed === null) {
		const pwmLuxId = getLuxIdByKey('heating_max_circ_pump_speed');
		const rawIdx = pwmLuxId >= 0 ? pwmLuxId : 1032;
		const rawVal = adapter.currentRawParams?.[rawIdx];
		if (typeof rawVal === 'number' && Number.isFinite(rawVal)) {
			maxPwmSpeed = rawVal;
		}
	}

	if (maxPwmSpeed === null) {
		if (adapter.isDebugLogActive) {
			writeLog(
				'HUP: Pumpentyp nicht bestimmbar (weder Drehzahl-State noch Rohparameter P1032 verfügbar). 0-10V Optimierung wird übersprungen.',
				'debug',
				adapter,
			);
		}
		return lastPumpOptimization;
	}

	if (maxPwmSpeed > 0) {
		if (adapter.isDebugLogActive) {
			writeLog(
				`HUP: PWM-Pumpe erkannt (max_speed=${maxPwmSpeed} > 0). 0-10V Optimierung wird übersprungen.`,
				'debug',
				adapter,
			);
		}
		return lastPumpOptimization;
	}

	const now = Date.now();
	const intervalMin = Math.max(1, parseConfigNumber(config.hup_interval_min, 10));
	const checkIntervalMs = intervalMin * 60_000;

	// Prüfen, ob das Schutz-Intervall abgelaufen ist
	if (now - lastPumpOptimization < checkIntervalMs) {
		return lastPumpOptimization;
	}

	const minSpreizung = parseConfigNumber(config.hup_spreizung_min, 6.5);
	const maxSpreizung = parseConfigNumber(config.hup_spreizung_max, 7.5);
	const rawStep = parseConfigNumber(config.hup_voltage_step, 0.25);
	const step = rawStep > 0 ? rawStep : 0.25;
	const minVolt = Math.max(0, Math.min(10, parseConfigNumber(config.hup_voltage_limit_min, 3.0)));
	const maxVolt = Math.max(0, Math.min(10, parseConfigNumber(config.hup_voltage_limit_max, 10.0)));

	if (minSpreizung >= maxSpreizung || minVolt >= maxVolt) {
		writeLog(
			`HUP: Invalid configuration bounds (spread ${minSpreizung}..${maxSpreizung} K, voltage ${minVolt}..${maxVolt} V). Skipping optimization.`,
			'warn',
			adapter,
		);
		return lastPumpOptimization;
	}

	const isSim = isSimulationMode(adapter);
	const isDe = (config as unknown as Record<string, unknown>).language === 'de';

	if (spreizung < minSpreizung && hupAktiv > minVolt) {
		const newVolt = Math.max(minVolt, Math.round((hupAktiv - step) * 100) / 100);
		if (newVolt >= hupAktiv) {
			return lastPumpOptimization;
		}
		await adapter.syncConfigValue('heating_system_circ_pump_voltage_nominal', newVolt);
		await recordDecision(adapter, {
			rule: 'HUP',
			outcome: isSim ? 'simulated' : 'applied',
			channel: isSim ? 'simulation' : 'tcp',
			target: 'heating_system_circ_pump_voltage_nominal',
			requestedValue: newVolt,
			confirmedValue: isSim ? null : newVolt,
			summary: isDe
				? `${isSim ? 'Würde HUP-Nominalspannung absenken' : 'HUP-Nominalspannung abgesenkt'}: ${hupAktiv} V → ${newVolt} V (Spreizung ${spreizung} K < ${minSpreizung} K).`
				: `${isSim ? 'Would reduce HUP nominal voltage' : 'Reduced HUP nominal voltage'}: ${hupAktiv} V → ${newVolt} V (spread ${spreizung} K < ${minSpreizung} K).`,
			metrics: { spreadK: spreizung, minSpreadK: minSpreizung, prevVolt: hupAktiv, newVolt },
		});
		writeLog(
			isSim
				? `[SIMULATION] HUP: Temperature spread too low (${spreizung}K < ${minSpreizung}K). Would scale nominal voltage down to ${newVolt}V.`
				: `HUP: Temperature spread too low (${spreizung}K < ${minSpreizung}K). Scaling nominal voltage down to ${newVolt}V.`,
			'info',
			adapter,
		);
		return now;
	} else if (spreizung > maxSpreizung && hupAktiv < maxVolt) {
		const newVolt = Math.min(maxVolt, Math.round((hupAktiv + step) * 100) / 100);
		if (newVolt <= hupAktiv) {
			return lastPumpOptimization;
		}
		await adapter.syncConfigValue('heating_system_circ_pump_voltage_nominal', newVolt);
		await recordDecision(adapter, {
			rule: 'HUP',
			outcome: isSim ? 'simulated' : 'applied',
			channel: isSim ? 'simulation' : 'tcp',
			target: 'heating_system_circ_pump_voltage_nominal',
			requestedValue: newVolt,
			confirmedValue: isSim ? null : newVolt,
			summary: isDe
				? `${isSim ? 'Würde HUP-Nominalspannung anheben' : 'HUP-Nominalspannung angehoben'}: ${hupAktiv} V → ${newVolt} V (Spreizung ${spreizung} K > ${maxSpreizung} K).`
				: `${isSim ? 'Would raise HUP nominal voltage' : 'Raised HUP nominal voltage'}: ${hupAktiv} V → ${newVolt} V (spread ${spreizung} K > ${maxSpreizung} K).`,
			metrics: { spreadK: spreizung, maxSpreadK: maxSpreizung, prevVolt: hupAktiv, newVolt },
		});
		writeLog(
			isSim
				? `[SIMULATION] HUP: Temperature spread too high (${spreizung}K > ${maxSpreizung}K). Would scale nominal voltage up to ${newVolt}V.`
				: `HUP: Temperature spread too high (${spreizung}K > ${maxSpreizung}K). Scaling nominal voltage up to ${newVolt}V.`,
			'info',
			adapter,
		);
		return now;
	}

	return lastPumpOptimization;
}
