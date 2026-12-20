import { readValidatedNumberState } from './actionHandlers';
import { isSimulationMode, recordDecision } from './decisionLogger';
import { writeLog } from './logger';
import { getDpPath, getLuxIdByKey } from './stateMapping';
import type { LuxtronikAdapter } from './types';

/** State-ID für den strukturierten HUP-Regelungs- und Diagnosestatus (JSON). */
export const HUP_STATUS_STATE_ID = 'Information.12_SystemInfo.hup_status_json';

const CONSTANTS = {
	MIN_SPREAD_PLAUSIBLE_K: -20,
	MAX_SPREAD_PLAUSIBLE_K: 40,
	MIN_VOLTAGE_V: 0,
	MAX_VOLTAGE_V: 10,
	MAX_ALLOWED_STEP_V: 2.0,
	DEFAULT_STEP_V: 0.25,
	DEFAULT_INTERVAL_MIN: 10,
	DEFAULT_MIN_STABLE_HEATING_MIN: 5,
	MIN_SENSOR_MAX_AGE_MS: 5 * 60_000,
	MAX_SENSOR_MAX_AGE_MS: 15 * 60_000,
};

const STRICT_NUMBER_REGEX = /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/;

/** Erkannter Pumpentyp für die 0–10-V-HUP-Optimierung. */
export type HupPumpType = 'analog_0_10v' | 'pwm' | 'unknown';

/** Strukturierter Ausgang eines HUP-Bewertungsdurchlaufs. */
export type HupEvaluationOutcome =
	| 'applied'
	| 'simulated'
	| 'in_band'
	| 'at_limit'
	| 'waiting_interval'
	| 'waiting_stability'
	| 'skipped_pwm'
	| 'skipped_inactive'
	| 'blocked_sensor'
	| 'blocked_config'
	| 'error';

/** Validierte Regelgrenzen und Parameter der HUP-Optimierung. */
export interface HupBoundsConfig {
	/** Untere Ziel-Spreizung in Kelvin */
	minSpreadK: number;
	/** Obere Ziel-Spreizung in Kelvin */
	maxSpreadK: number;
	/** Untere zulässige HUP-Spannungsgrenze in Volt */
	minVolt: number;
	/** Obere zulässige HUP-Spannungsgrenze in Volt */
	maxVolt: number;
	/** Zulässige Schrittweite je Eingriff in Volt */
	stepV: number;
	/** Sperrintervall zwischen zwei Anpassungen in Minuten */
	intervalMin: number;
	/** Erforderliche Mindeststabilität des Heiztakts nach Moduswechsel in Minuten */
	minStableHeatingMin: number;
}

/** Ergebnis der zentralen Validierung aller HUP-Regelgrenzen. */
export interface HupBoundsValidationResult {
	/** Ob alle Grenzen und Schrittweiten gültig sind */
	valid: boolean;
	/** Normalisierte Grenzen (nur bei `valid === true` operativ nutzbar) */
	bounds: HupBoundsConfig;
	/** Konkreter Ablehnungsgrund bei ungültiger Konfiguration */
	reason?: string;
}

/** Strukturierter Diagnose- und Laufzeitstatus der HUP-Optimierung für UI und Tests. */
export interface HupOptimizationStatus {
	/** Zeitstempel der letzten Bewertung in Unix-Millisekunden */
	updatedAt: number;
	/** Ergebnisstatus der letzten Bewertung */
	outcome: HupEvaluationOutcome;
	/** Erkannter Pumpentyp (`analog_0_10v`, `pwm` oder `unknown`) */
	pumpType: HupPumpType;
	/** Tatsächlicher Schreibkanal (`tcp`, `simulation` oder `none`) */
	channel: 'tcp' | 'simulation' | 'none';
	/** Verständliche Begründung des letzten Bewertungsergebnisses */
	reason: string;
	/** Aktuell geprüfte Spreizung in Kelvin oder null */
	spreadK: number | null;
	/** Aktuell geprüfte Nominalspannung in Volt oder null */
	currentVolt: number | null;
	/** Zuletzt angeforderte Zielspannung in Volt oder null */
	lastTargetVolt: number | null;
	/** Zeitstempel der letzten erfolgreichen/simulierten Anpassung in ms (0 = bisher keine) */
	lastAdjustmentAt: number;
	/** Frühester Zeitpunkt der nächsten zulässigen Anpassung in ms */
	nextAllowedEvaluationAt: number;
	/** Wirksame konfigurierte Grenzen und Schrittweite */
	bounds: HupBoundsConfig;
	/** Letzte Fehlermeldung bei fehlgeschlagenem Schreibversuch oder null */
	lastError: string | null;
	/** Hinweis zur Einordnung nativer Schreibzähler (keine Hersteller-EEPROM-Lebensdauerberechnung) */
	writeChannelNote: string;
}

/** Optionale Laufzeitkontext-Parameter für `handleHupOptimization()`. */
export interface HupOptimizationOptions {
	/** Referenzzeitpunkt in Unix-Millisekunden (Standard: `Date.now()`) */
	nowMs?: number;
	/** Optional bereits bekannte laufende Heiztakt-Dauer in Millisekunden */
	heatingCycleDurationMs?: number;
	/** Optionaler expliziter Startzeitpunkt des aktuellen Heiztakts in Unix-ms */
	heatingStartedAt?: number;
}

/** Interner instanzisolierter Zustand zur Taktstabilitäts- und Statusverfolgung. */
interface HupInstanceRuntime {
	/** Ob der vorherige Aufruf im Heizbetrieb war */
	wasHeating: boolean;
	/** Erkannter Startzeitpunkt des aktuellen ununterbrochenen Heiztakts (ms) oder null */
	heatingStartedAt: number | null;
	/** Zuletzt publizierter Diagnosestatus */
	lastStatus: HupOptimizationStatus | null;
}

/** Instanzisolierter Laufzeitspeicher für Taktstabilität und HUP-Diagnose */
const hupRuntimeByAdapter = new WeakMap<LuxtronikAdapter, HupInstanceRuntime>();

/**
 * Parst eine vollständige numerische Konfigurationsangabe sicher (ohne Resttext, mit Komma-Unterstützung).
 *
 * @param val - Rohwert aus der Adapter-Konfiguration.
 * @returns Endliche Zahl oder null bei fehlender oder ungültiger Eingabe.
 */
function parseStrictNumber(val: unknown): number | null {
	if (typeof val === 'number') {
		return Number.isFinite(val) ? val : null;
	}
	if (typeof val === 'string') {
		const trimmed = val.trim();
		if (trimmed === '' || !STRICT_NUMBER_REGEX.test(trimmed)) {
			return null;
		}
		const parsed = Number(trimmed.replace(',', '.'));
		return Number.isFinite(parsed) ? parsed : null;
	}
	return null;
}

/**
 * Liefert oder initialisiert den instanzisolierten Laufzeitzustand für den HUP-Manager.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @returns Instanzspezifischer Laufzeitzustand.
 */
function getHupRuntime(adapter: LuxtronikAdapter): HupInstanceRuntime {
	let runtime = hupRuntimeByAdapter.get(adapter);
	if (!runtime) {
		runtime = {
			wasHeating: false,
			heatingStartedAt: null,
			lastStatus: null,
		};
		hupRuntimeByAdapter.set(adapter, runtime);
	}
	return runtime;
}

/**
 * Berechnet das maximal zulässige Sensoralter für Live-HUP-Sensoren anhand des Poll-Intervalls.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @returns Maximales Messwertalter in Millisekunden (5 bis 15 Minuten).
 */
function getMaxHupSensorAgeMs(adapter: LuxtronikAdapter): number {
	const cfg = adapter.config as unknown as Record<string, unknown>;
	const pollSec = parseStrictNumber(cfg.interval ?? cfg.poll_interval) ?? 45;
	const clampedPoll = Math.min(3600, Math.max(5, pollSec));
	return Math.min(
		CONSTANTS.MAX_SENSOR_MAX_AGE_MS,
		Math.max(CONSTANTS.MIN_SENSOR_MAX_AGE_MS, Math.round(clampedPoll * 5 * 1000)),
	);
}

/**
 * Validiert alle HUP-Regelgrenzen (Spreizung, Spannung, Schrittweite, Intervall, Mindeststabilität) zentral.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @returns Validierungsergebnis inkl. konkretem Ablehnungsgrund bei fehlerhafter Konfiguration.
 */
export function validateHupBounds(adapter: LuxtronikAdapter): HupBoundsValidationResult {
	const cfg = adapter.config as unknown as Record<string, unknown>;

	const minSpreadK = parseStrictNumber(cfg.hup_spreizung_min) ?? 6.5;
	const maxSpreadK = parseStrictNumber(cfg.hup_spreizung_max) ?? 7.5;
	const rawStep = parseStrictNumber(cfg.hup_voltage_step);
	const stepV = rawStep !== null ? rawStep : CONSTANTS.DEFAULT_STEP_V;
	const rawMinVolt = parseStrictNumber(cfg.hup_voltage_limit_min) ?? 3.0;
	const rawMaxVolt = parseStrictNumber(cfg.hup_voltage_limit_max) ?? 10.0;
	const intervalMin = Math.max(1, parseStrictNumber(cfg.hup_interval_min) ?? CONSTANTS.DEFAULT_INTERVAL_MIN);
	const minStableHeatingMin = Math.max(
		0,
		parseStrictNumber(cfg.hup_min_stable_min) ?? CONSTANTS.DEFAULT_MIN_STABLE_HEATING_MIN,
	);

	const bounds: HupBoundsConfig = {
		minSpreadK,
		maxSpreadK,
		minVolt: rawMinVolt,
		maxVolt: rawMaxVolt,
		stepV,
		intervalMin,
		minStableHeatingMin,
	};

	if (minSpreadK < 0.5 || maxSpreadK > 25 || minSpreadK >= maxSpreadK) {
		return {
			valid: false,
			bounds,
			reason: `invalid spread bounds (${minSpreadK}..${maxSpreadK} K)`,
		};
	}

	if (rawMinVolt < CONSTANTS.MIN_VOLTAGE_V || rawMaxVolt > CONSTANTS.MAX_VOLTAGE_V || rawMinVolt >= rawMaxVolt) {
		return {
			valid: false,
			bounds,
			reason: `invalid voltage bounds (${rawMinVolt}..${rawMaxVolt} V; expected 0..10 V with min < max)`,
		};
	}

	if (stepV <= 0 || stepV > CONSTANTS.MAX_ALLOWED_STEP_V || stepV > rawMaxVolt - rawMinVolt) {
		return {
			valid: false,
			bounds,
			reason: `invalid voltage step (${stepV} V; must be > 0 and <= ${Math.min(CONSTANTS.MAX_ALLOWED_STEP_V, rawMaxVolt - rawMinVolt)} V)`,
		};
	}

	return { valid: true, bounds };
}

/**
 * Bestimmt den Pumpentyp (`analog_0_10v`, `pwm` oder `unknown`) mit Qualitäts- und Frischeprüfung
 * des States `heating_max_circ_pump_speed` sowie sicherem Rohparameter-Fallback (`P1032`).
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @returns Erkannter Pumpentyp, Rohwert (falls bekannt) und Diagnosegrund.
 */
async function resolvePumpType(
	adapter: LuxtronikAdapter,
): Promise<{ pumpType: HupPumpType; maxPwmSpeed: number | null; reason: string }> {
	let stateRejectedReason: string | null = null;

	try {
		const maxPwmState = await adapter.getStateAsync(getDpPath('heating_max_circ_pump_speed'));
		if (maxPwmState !== null && maxPwmState !== undefined) {
			const validated = readValidatedNumberState(maxPwmState, {
				min: 0,
				max: 100,
			});
			if (validated.ok) {
				return {
					pumpType: validated.value > 0 ? 'pwm' : 'analog_0_10v',
					maxPwmSpeed: validated.value,
					reason:
						validated.value > 0
							? `PWM pump detected (state=${validated.value})`
							: '0-10V pump verified via state',
				};
			}
			// Bei explizit schlechter Qualität (`q !== 0`) oder unbestätigt nicht blind als gültig akzeptieren
			if (validated.reason !== 'missing') {
				stateRejectedReason = `heating_max_circ_pump_speed:${validated.reason}(${validated.detail})`;
			}
		}
	} catch {
		// Fallback auf Rohparameter-Cache prüfen
	}
	if (stateRejectedReason) {
		return {
			pumpType: 'unknown',
			maxPwmSpeed: null,
			reason: `Pump type state rejected (${stateRejectedReason})`,
		};
	}

	const pwmLuxId = getLuxIdByKey('heating_max_circ_pump_speed');
	const rawIdx = pwmLuxId >= 0 ? pwmLuxId : 1032;
	const rawVal = adapter.currentRawParams?.[rawIdx];
	if (typeof rawVal === 'number' && Number.isFinite(rawVal) && rawVal >= 0 && rawVal <= 100) {
		return {
			pumpType: rawVal > 0 ? 'pwm' : 'analog_0_10v',
			maxPwmSpeed: rawVal,
			reason: rawVal > 0 ? `PWM pump detected (P${rawIdx}=${rawVal})` : `0-10V pump verified via P${rawIdx}`,
		};
	}

	return {
		pumpType: 'unknown',
		maxPwmSpeed: null,
		reason: `Pump type unknown (neither valid state nor raw parameter P${rawIdx} available)`,
	};
}

/**
 * Prüft optionale zugehörige Adapter-States (`spreizung_vorlauf_ruecklauf`, `heating_system_circ_pump_voltage_nominal`)
 * auf schlechte Qualität (`q !== 0`), fehlende Bestätigung (`ack === false`) oder Veraltung.
 * Fehlen die States im Mock/Objektbaum, greift die direkte Plausibilitätsprüfung der übergebenen Zahlenwerte.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param nowMs - Referenzzeitpunkt in Unix-Millisekunden.
 * @param maxAgeMs - Maximal zulässiges Sensoralter in Millisekunden.
 * @returns Ablehnungsgrund bei fehlerhaftem/veraltetem State oder null.
 */
async function checkUnderlyingHupSensorStates(
	adapter: LuxtronikAdapter,
	nowMs: number,
	maxAgeMs: number,
): Promise<string | null> {
	if (typeof adapter.getStateAsync !== 'function') {
		return null;
	}

	try {
		const [lastUpdateState, spreadState, voltState] = await Promise.all([
			adapter.getStateAsync('info.lastUpdate'),
			adapter.getStateAsync(getDpPath('spreizung_vorlauf_ruecklauf')),
			adapter.getStateAsync(getDpPath('heating_system_circ_pump_voltage_nominal')),
		]);

		let lastUpdateMs: number | null = null;
		if (
			lastUpdateState &&
			lastUpdateState.ack === true &&
			(lastUpdateState.q === undefined || lastUpdateState.q === 0)
		) {
			if (
				typeof lastUpdateState.val === 'number' &&
				Number.isFinite(lastUpdateState.val) &&
				lastUpdateState.val > 0
			) {
				lastUpdateMs = lastUpdateState.val;
			} else if (typeof lastUpdateState.val === 'string') {
				const parsed = Date.parse(lastUpdateState.val);
				if (Number.isFinite(parsed) && parsed > 0) {
					lastUpdateMs = parsed;
				}
			}
		}

		const hasFreshPoll = lastUpdateMs !== null && nowMs - lastUpdateMs <= maxAgeMs;
		if (lastUpdateMs !== null && !hasFreshPoll) {
			const ageSec = Math.round((nowMs - lastUpdateMs) / 1000);
			const maxSec = Math.round(maxAgeMs / 1000);
			return `telemetry_poll:stale(age=${ageSec}s>max=${maxSec}s)`;
		}

		if (spreadState !== null && spreadState !== undefined) {
			const res = readValidatedNumberState(spreadState, {
				min: CONSTANTS.MIN_SPREAD_PLAUSIBLE_K,
				max: CONSTANTS.MAX_SPREAD_PLAUSIBLE_K,
				...(hasFreshPoll ? {} : { maxAgeMs, now: nowMs }),
			});
			if (!res.ok && res.reason !== 'missing') {
				return `spread_state:${res.reason}(${res.detail})`;
			}
		}

		if (voltState !== null && voltState !== undefined) {
			const res = readValidatedNumberState(voltState, {
				min: CONSTANTS.MIN_VOLTAGE_V,
				max: CONSTANTS.MAX_VOLTAGE_V,
			});
			if (!res.ok && res.reason !== 'missing') {
				return `voltage_state:${res.reason}(${res.detail})`;
			}
		}
	} catch {
		// Optionale State-Prüfung darf bei nicht vorhandenen States keinen Abbruch erzwingen
	}

	return null;
}

/**
 * Speichert den aktuellen HUP-Diagnosestatus im Instanz-Cache und publiziert ihn best-effort als JSON-State.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param status - Erzeugter HUP-Diagnosestatus.
 */
async function recordHupStatus(adapter: LuxtronikAdapter, status: HupOptimizationStatus): Promise<void> {
	const runtime = getHupRuntime(adapter);
	runtime.lastStatus = status;

	if (typeof adapter.setStateChangedAsync !== 'function') {
		return;
	}

	try {
		if (typeof adapter.setObjectNotExistsAsync === 'function') {
			await adapter.setObjectNotExistsAsync(HUP_STATUS_STATE_ID, {
				type: 'state',
				common: {
					name: { en: 'HUP optimization status (JSON)', de: 'HUP-Optimierung Status (JSON)' },
					type: 'string',
					role: 'json',
					read: true,
					write: false,
				},
				native: {},
			});
		}
		await adapter.setStateChangedAsync(HUP_STATUS_STATE_ID, {
			val: JSON.stringify(status),
			ack: true,
		});
	} catch {
		// Diagnose-State ist best-effort und darf Regelung nie blockieren
	}
}

/**
 * Liefert eine Kopie des zuletzt aufgezeichneten HUP-Optimierungsstatus einer Adapter-Instanz.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @returns Letzter `HupOptimizationStatus` oder null.
 */
export function getLastHupStatus(adapter: LuxtronikAdapter): HupOptimizationStatus | null {
	const status = hupRuntimeByAdapter.get(adapter)?.lastStatus;
	if (!status) {
		return null;
	}
	return {
		...status,
		bounds: { ...status.bounds },
	};
}

/**
 * Übernimmt die dynamische Regelung der Heizungsumwälzpumpe (HUP) anhand der Spreizung.
 * Prüft Sensorqualität, Frische, Pumpentyp, zentrale Grenzen/Schrittweite sowie Heiztakt-Stabilität
 * und dokumentiert Kanal, Begrenzungen, Grund und nächste zulässige Bewertung.
 *
 * @param adapter - Die erweiterte Adapter-Instanz.
 * @param istHeizen - Boolean, ob sich die Anlage aktuell im stabilen Heizbetrieb befindet.
 * @param spreizung - Die aktuell berechnete Temperaturspreizung (Vorlauf - Rücklauf) in Kelvin.
 * @param hupAktiv - Die aktuell anliegende Nominalspannung der HUP in Volt.
 * @param lastPumpOptimization - Timestamp der letzten Anpassung in ms (für Intervall-Sperre).
 * @param options - Optionale Laufzeitparameter (Referenzzeitpunkt, bekannte Heiztakt-Dauer).
 * @returns Den aktualisierten Timestamp der letzten Anpassung (unverändert bei Blockade/Fehler).
 */
export async function handleHupOptimization(
	adapter: LuxtronikAdapter,
	istHeizen: boolean,
	spreizung: number,
	hupAktiv: number,
	lastPumpOptimization: number,
	options?: HupOptimizationOptions,
): Promise<number> {
	const config = adapter.config;
	const now = options?.nowMs ?? Date.now();
	const runtime = getHupRuntime(adapter);
	const boundsCheck = validateHupBounds(adapter);
	const bounds = boundsCheck.bounds;
	const checkIntervalMs = bounds.intervalMin * 60_000;
	const nextAllowedFromPrev = lastPumpOptimization > 0 ? lastPumpOptimization + checkIntervalMs : now;
	const writeChannelNote =
		'HUP nominal voltage (P0867) is routed via native TCP; adapter write counters are operational estimates, not a manufacturer EEPROM lifetime calculation.';

	// Heiztakt-Übergang verfolgen, um transiente Umschaltungen (z. B. nach Abtauen/WW) abzufangen
	if (!istHeizen) {
		runtime.wasHeating = false;
		runtime.heatingStartedAt = null;
		return lastPumpOptimization;
	}

	const justEnteredHeating = !runtime.wasHeating;
	if (justEnteredHeating) {
		runtime.wasHeating = true;
		runtime.heatingStartedAt = options?.heatingStartedAt ?? now;
	} else if (options?.heatingStartedAt !== undefined) {
		runtime.heatingStartedAt = options.heatingStartedAt;
	}

	if (config.hup_optimierung_aktiv !== true) {
		return lastPumpOptimization;
	}

	if (
		!Number.isFinite(spreizung) ||
		!Number.isFinite(hupAktiv) ||
		spreizung < CONSTANTS.MIN_SPREAD_PLAUSIBLE_K ||
		spreizung > CONSTANTS.MAX_SPREAD_PLAUSIBLE_K ||
		hupAktiv < CONSTANTS.MIN_VOLTAGE_V ||
		hupAktiv > CONSTANTS.MAX_VOLTAGE_V
	) {
		const reason = `Implausible or non-finite inputs (spread=${String(spreizung)} K, voltage=${String(hupAktiv)} V)`;
		writeLog(`HUP: ${reason}. Skipping optimization.`, 'warn', adapter);
		await recordHupStatus(adapter, {
			updatedAt: now,
			outcome: 'blocked_sensor',
			pumpType: 'unknown',
			channel: 'none',
			reason,
			spreadK: Number.isFinite(spreizung) ? spreizung : null,
			currentVolt: Number.isFinite(hupAktiv) ? hupAktiv : null,
			lastTargetVolt: null,
			lastAdjustmentAt: lastPumpOptimization,
			nextAllowedEvaluationAt: nextAllowedFromPrev,
			bounds,
			lastError: null,
			writeChannelNote,
		});
		return lastPumpOptimization;
	}

	const maxAgeMs = getMaxHupSensorAgeMs(adapter);

	// 1. Sensorqualität & Frische zugrunde liegender States absichern
	const sensorIssue = await checkUnderlyingHupSensorStates(adapter, now, maxAgeMs);
	if (sensorIssue) {
		const reason = `Underlying HUP telemetry rejected (${sensorIssue})`;
		writeLog(`HUP: ${reason}. Skipping optimization.`, 'warn', adapter);
		await recordHupStatus(adapter, {
			updatedAt: now,
			outcome: 'blocked_sensor',
			pumpType: 'unknown',
			channel: 'none',
			reason,
			spreadK: spreizung,
			currentVolt: hupAktiv,
			lastTargetVolt: null,
			lastAdjustmentAt: lastPumpOptimization,
			nextAllowedEvaluationAt: nextAllowedFromPrev,
			bounds,
			lastError: null,
			writeChannelNote,
		});
		return lastPumpOptimization;
	}

	// 2. Pumpentyp mit Qualitäts-/Frischeprüfung & P1032-Fallback bestimmen
	const pumpInfo = await resolvePumpType(adapter);
	if (pumpInfo.pumpType === 'unknown') {
		if (adapter.isDebugLogActive) {
			writeLog(`HUP: ${pumpInfo.reason}. 0-10V Optimierung wird übersprungen.`, 'debug', adapter);
		}
		await recordHupStatus(adapter, {
			updatedAt: now,
			outcome: 'blocked_sensor',
			pumpType: 'unknown',
			channel: 'none',
			reason: pumpInfo.reason,
			spreadK: spreizung,
			currentVolt: hupAktiv,
			lastTargetVolt: null,
			lastAdjustmentAt: lastPumpOptimization,
			nextAllowedEvaluationAt: nextAllowedFromPrev,
			bounds,
			lastError: null,
			writeChannelNote,
		});
		return lastPumpOptimization;
	}

	if (pumpInfo.pumpType === 'pwm') {
		if (adapter.isDebugLogActive) {
			writeLog(`HUP: ${pumpInfo.reason}. 0-10V Optimierung wird übersprungen.`, 'debug', adapter);
		}
		await recordHupStatus(adapter, {
			updatedAt: now,
			outcome: 'skipped_pwm',
			pumpType: 'pwm',
			channel: 'none',
			reason: pumpInfo.reason,
			spreadK: spreizung,
			currentVolt: hupAktiv,
			lastTargetVolt: null,
			lastAdjustmentAt: lastPumpOptimization,
			nextAllowedEvaluationAt: nextAllowedFromPrev,
			bounds,
			lastError: null,
			writeChannelNote,
		});
		return lastPumpOptimization;
	}

	// 3. Zentrale Bounds- und Schrittweiten-Validierung
	if (!boundsCheck.valid) {
		const reason = `Invalid configuration bounds: ${boundsCheck.reason ?? 'unknown'}`;
		writeLog(`HUP: ${reason}. Skipping optimization.`, 'warn', adapter);
		await recordHupStatus(adapter, {
			updatedAt: now,
			outcome: 'blocked_config',
			pumpType: 'analog_0_10v',
			channel: 'none',
			reason,
			spreadK: spreizung,
			currentVolt: hupAktiv,
			lastTargetVolt: null,
			lastAdjustmentAt: lastPumpOptimization,
			nextAllowedEvaluationAt: nextAllowedFromPrev,
			bounds,
			lastError: null,
			writeChannelNote,
		});
		return lastPumpOptimization;
	}

	// 4. Mindeststabilität des Heiztakts bei expliziter Dauer oder nach erkanntem Moduswechsel prüfen
	const minStableMs = bounds.minStableHeatingMin * 60_000;
	if (minStableMs > 0) {
		const knownDurationMs =
			options?.heatingCycleDurationMs !== undefined
				? options.heatingCycleDurationMs
				: options?.heatingStartedAt !== undefined
					? Math.max(0, now - options.heatingStartedAt)
					: lastPumpOptimization > 0 && runtime.heatingStartedAt !== null
						? Math.max(0, now - runtime.heatingStartedAt)
						: null;

		if (knownDurationMs !== null && knownDurationMs < minStableMs) {
			const remainingSec = Math.ceil((minStableMs - knownDurationMs) / 1000);
			const reason = `Waiting for stable heating cycle (${Math.round(knownDurationMs / 1000)}s / ${Math.round(minStableMs / 1000)}s)`;
			await recordHupStatus(adapter, {
				updatedAt: now,
				outcome: 'waiting_stability',
				pumpType: 'analog_0_10v',
				channel: 'none',
				reason,
				spreadK: spreizung,
				currentVolt: hupAktiv,
				lastTargetVolt: null,
				lastAdjustmentAt: lastPumpOptimization,
				nextAllowedEvaluationAt: Math.max(nextAllowedFromPrev, now + remainingSec * 1000),
				bounds,
				lastError: null,
				writeChannelNote,
			});
			return lastPumpOptimization;
		}
	}

	// 5. Schutz-Intervall prüfen
	if (lastPumpOptimization > 0 && now - lastPumpOptimization < checkIntervalMs) {
		await recordHupStatus(adapter, {
			updatedAt: now,
			outcome: 'waiting_interval',
			pumpType: 'analog_0_10v',
			channel: 'none',
			reason: `Cooldown active (${Math.ceil((checkIntervalMs - (now - lastPumpOptimization)) / 1000)}s remaining)`,
			spreadK: spreizung,
			currentVolt: hupAktiv,
			lastTargetVolt: null,
			lastAdjustmentAt: lastPumpOptimization,
			nextAllowedEvaluationAt: nextAllowedFromPrev,
			bounds,
			lastError: null,
			writeChannelNote,
		});
		return lastPumpOptimization;
	}

	const isSim = isSimulationMode(adapter);
	const isDe = (config as unknown as Record<string, unknown>).language === 'de';
	const channel: 'tcp' | 'simulation' = isSim ? 'simulation' : 'tcp';

	let direction: 'down' | 'up' | null = null;
	let newVolt = hupAktiv;

	if (spreizung < bounds.minSpreadK && hupAktiv > bounds.minVolt) {
		direction = 'down';
		newVolt = Math.max(bounds.minVolt, Math.round((hupAktiv - bounds.stepV) * 100) / 100);
		if (newVolt >= hupAktiv) {
			direction = null;
		}
	} else if (spreizung > bounds.maxSpreadK && hupAktiv < bounds.maxVolt) {
		direction = 'up';
		newVolt = Math.min(bounds.maxVolt, Math.round((hupAktiv + bounds.stepV) * 100) / 100);
		if (newVolt <= hupAktiv) {
			direction = null;
		}
	}

	if (!direction) {
		const atLimit =
			(spreizung < bounds.minSpreadK && hupAktiv <= bounds.minVolt) ||
			(spreizung > bounds.maxSpreadK && hupAktiv >= bounds.maxVolt);
		await recordHupStatus(adapter, {
			updatedAt: now,
			outcome: atLimit ? 'at_limit' : 'in_band',
			pumpType: 'analog_0_10v',
			channel: 'none',
			reason: atLimit
				? `Spread ${spreizung} K outside [${bounds.minSpreadK}..${bounds.maxSpreadK} K], but voltage already at limit (${hupAktiv} V)`
				: `Spread ${spreizung} K within target band [${bounds.minSpreadK}..${bounds.maxSpreadK} K]`,
			spreadK: spreizung,
			currentVolt: hupAktiv,
			lastTargetVolt: null,
			lastAdjustmentAt: lastPumpOptimization,
			nextAllowedEvaluationAt: nextAllowedFromPrev,
			bounds,
			lastError: null,
			writeChannelNote,
		});
		return lastPumpOptimization;
	}

	try {
		await adapter.syncConfigValue('heating_system_circ_pump_voltage_nominal', newVolt);

		const isDown = direction === 'down';
		const summary = isDe
			? isDown
				? `${isSim ? 'Würde HUP-Nominalspannung absenken' : 'HUP-Nominalspannung angefordert'}: ${hupAktiv} V → ${newVolt} V (Spreizung ${spreizung} K < ${bounds.minSpreadK} K).`
				: `${isSim ? 'Würde HUP-Nominalspannung anheben' : 'HUP-Nominalspannung angefordert'}: ${hupAktiv} V → ${newVolt} V (Spreizung ${spreizung} K > ${bounds.maxSpreadK} K).`
			: isDown
				? `${isSim ? 'Would reduce HUP nominal voltage' : 'Requested HUP nominal voltage reduction'}: ${hupAktiv} V → ${newVolt} V (spread ${spreizung} K < ${bounds.minSpreadK} K).`
				: `${isSim ? 'Would raise HUP nominal voltage' : 'Requested HUP nominal voltage increase'}: ${hupAktiv} V → ${newVolt} V (spread ${spreizung} K > ${bounds.maxSpreadK} K).`;

		await recordDecision(adapter, {
			rule: 'HUP',
			outcome: isSim ? 'simulated' : 'applied',
			channel,
			target: 'heating_system_circ_pump_voltage_nominal',
			requestedValue: newVolt,
			confirmedValue: null,
			summary,
			metrics: {
				spreadK: spreizung,
				minSpreadK: bounds.minSpreadK,
				maxSpreadK: bounds.maxSpreadK,
				prevVolt: hupAktiv,
				newVolt,
				stepV: bounds.stepV,
			},
		});

		writeLog(
			isSim
				? `[SIMULATION] HUP: Temperature spread ${isDown ? `too low (${spreizung}K < ${bounds.minSpreadK}K)` : `too high (${spreizung}K > ${bounds.maxSpreadK}K)`}. Would scale nominal voltage ${isDown ? 'down' : 'up'} to ${newVolt}V.`
				: `HUP: Temperature spread ${isDown ? `too low (${spreizung}K < ${bounds.minSpreadK}K)` : `too high (${spreizung}K > ${bounds.maxSpreadK}K)`}. Scaling nominal voltage ${isDown ? 'down' : 'up'} to ${newVolt}V.`,
			'info',
			adapter,
		);

		await recordHupStatus(adapter, {
			updatedAt: now,
			outcome: isSim ? 'simulated' : 'applied',
			pumpType: 'analog_0_10v',
			channel,
			reason: summary,
			spreadK: spreizung,
			currentVolt: hupAktiv,
			lastTargetVolt: newVolt,
			lastAdjustmentAt: now,
			nextAllowedEvaluationAt: now + checkIntervalMs,
			bounds,
			lastError: null,
			writeChannelNote,
		});

		return now;
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		const summary = isDe
			? `HUP-Spannungsanpassung fehlgeschlagen (${hupAktiv} V → ${newVolt} V): ${msg}`
			: `HUP voltage adjustment failed (${hupAktiv} V → ${newVolt} V): ${msg}`;

		await recordDecision(adapter, {
			rule: 'HUP',
			outcome: 'error',
			channel,
			target: 'heating_system_circ_pump_voltage_nominal',
			requestedValue: newVolt,
			confirmedValue: null,
			summary,
			reason: msg,
			metrics: { spreadK: spreizung, prevVolt: hupAktiv, newVolt },
		});
		writeLog(`HUP: Failed to write nominal voltage ${newVolt}V: ${msg}`, 'error', adapter);

		await recordHupStatus(adapter, {
			updatedAt: now,
			outcome: 'error',
			pumpType: 'analog_0_10v',
			channel,
			reason: summary,
			spreadK: spreizung,
			currentVolt: hupAktiv,
			lastTargetVolt: newVolt,
			lastAdjustmentAt: lastPumpOptimization,
			nextAllowedEvaluationAt: nextAllowedFromPrev,
			bounds,
			lastError: msg,
			writeChannelNote,
		});

		return lastPumpOptimization;
	}
}
