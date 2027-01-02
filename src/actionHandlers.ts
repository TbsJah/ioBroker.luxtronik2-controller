import { isSimulationMode, recordDecision } from './decisionLogger';
import { writeLog } from './logger';
import { isPvBoostActive } from './pvManager';
import { getDpPath } from './stateMapping';
import type { LuxtronikAdapter } from './types';

const CONSTANTS = {
	MIN_WW_TARGET: 30,
	MAX_WW_TARGET: 70,
	DEFAULT_WW_TARGET: 54,
	DEFAULT_WW_HYSTERESIS: 2.0,
	DEFAULT_RETURN_HYSTERESIS: 1.5,
	MIN_HYSTERESIS: 0.1,
	MAX_HYSTERESIS: 15,
	MIN_PLAUSIBLE_WW_TEMP: 5,
	MAX_PLAUSIBLE_WW_TEMP: 85,
	MIN_PLAUSIBLE_WW_TARGET: 10,
	MAX_PLAUSIBLE_WW_TARGET: 75,
	MIN_PLAUSIBLE_RETURN_TEMP: -20,
	MAX_PLAUSIBLE_RETURN_TEMP: 90,
	MIN_PLAUSIBLE_RETURN_TARGET: 5,
	MAX_PLAUSIBLE_RETURN_TARGET: 80,
	MIN_BZ_CODE: 0,
	MAX_BZ_CODE: 15,
	MIN_SENSOR_MAX_AGE_MS: 10 * 60 * 1000,
	MAX_FUTURE_SKEW_MS: 60 * 1000,
};

const STRICT_NUMBER_REGEX = /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/;

/** Maschinenlesbarer Ablehnungsgrund bei fehlgeschlagener Sensorvalidierung. */
export type SensorValidationFailureReason =
	| 'missing'
	| 'bad_quality'
	| 'unconfirmed'
	| 'invalid_type'
	| 'invalid_number'
	| 'invalid_timestamp'
	| 'stale'
	| 'out_of_range';

/** Erfolgreiches Ergebnis einer numerischen Sensorvalidierung. */
export interface ValidatedNumberSuccess {
	/** Kennzeichnet die Validierung als erfolgreich */
	ok: true;
	/** Geprüfter endlicher Zahlenwert */
	value: number;
	/** Zeitstempel des ioBroker-States in Unix-Millisekunden oder null */
	ts: number | null;
	/** Ermitteltes Alter des Messwerts in Millisekunden oder null */
	ageMs: number | null;
	/** ioBroker-Qualitätskennzeichen des States (0 = gut) */
	quality: number;
}

/** Fehlgeschlagenes Ergebnis einer numerischen Sensorvalidierung. */
export interface ValidatedNumberFailure {
	/** Kennzeichnet die Validierung als fehlgeschlagen */
	ok: false;
	/** Strukturierter Ablehnungsgrund */
	reason: SensorValidationFailureReason;
	/** Technische Detailangabe für Protokoll und Diagnose */
	detail: string;
}

/** Diskriminiertes Ergebnis der Funktion `readValidatedNumberState()`. */
export type ValidatedNumberResult = ValidatedNumberSuccess | ValidatedNumberFailure;

/** Konfigurationsoptionen für die strikte Validierung eines numerischen ioBroker-States. */
export interface ReadValidatedNumberOptions {
	/** Untere zulässige Plausibilitätsgrenze (inklusive) */
	min?: number;
	/** Obere zulässige Plausibilitätsgrenze (inklusive) */
	max?: number;
	/** Wenn true, sind ausschließlich Ganzzahlen zulässig */
	integer?: boolean;
	/** Maximal zulässiges Sensoralter in Millisekunden */
	maxAgeMs?: number;
	/** Ob `ack !== false` erzwungen wird (Standard: true) */
	requireAck?: boolean;
	/** Ob ein gültiger Zeitstempel zwingend vorhanden sein muss (Standard: false) */
	requireTimestamp?: boolean;
	/** Referenzzeitpunkt in Unix-Millisekunden (Standard: `Date.now()`) */
	now?: number;
}

/** Strukturierter Ausgang einer ausgelösten Benutzeraktion. */
export type ActionOutcome = 'applied' | 'blocked' | 'skipped' | 'simulated' | 'error';

/** Strukturiertes Ausführungsergebnis für Zwangswarmwasser und Zwangsheizen. */
export interface ActionExecutionResult {
	/** Name der ausgeführten Aktion */
	action: 'zwangswarmwasser' | 'zwangsheizen';
	/** Ergebnisstatus der Ausführung */
	outcome: ActionOutcome;
	/** Genutzter Übertragungs- bzw. Simulationskanal */
	channel: 'modbus' | 'tcp' | 'simulation' | 'none';
	/** Betroffener Zielparameter der Wärmepumpe */
	target: string;
	/** Angeforderter Zielwert oder Delta */
	requestedValue?: number | null;
	/** Von der Hardware bestätigter Wert (null bis zur Rücklesebestätigung) */
	confirmedValue?: number | null;
	/** Menschenlesbare Zusammenfassung für UI und Entscheidungsprotokoll */
	summary: string;
	/** Optionaler technischer Ablehnungs- oder Fehlergrund */
	reason?: string;
	/** Relevante Mess- und Kontextwerte zum Ausführungszeitpunkt */
	metrics?: Record<string, number | string | boolean | null>;
	/** Ausführungszeitpunkt in Unix-Millisekunden */
	ts: number;
}

/** Gespeicherte Metadaten eines aktiven Zwangswarmwasser-Overrides zur sicheren Wiederherstellung. */
export interface ForcedWwOverrideMeta {
	/** Vor dem Eingriff ermittelter Ursprungs-Sollwert in °C */
	originalTarget: number;
	/** Temporär angeforderter Zwangswarmwasser-Sollwert in °C */
	appliedTarget: number;
	/** Zeitstempel der Anforderung in Unix-Millisekunden */
	appliedAt: number;
	/** Verwendeter Hardware-Schreibkanal */
	channel: 'modbus' | 'tcp';
	/** Ob zum Zeitpunkt der Auslösung ein PV-Boost aktiv war */
	pvBoostActive: boolean;
}

/** Ergebnis der zentralen Poll-Frischeprüfung über `info.lastUpdate`. */
type TelemetryPollFreshness =
	{ status: 'fresh'; pollMs: number } | { status: 'stale'; detail: string } | { status: 'unavailable' };

/** Instanzisolierte Metadaten zu aktiven Zwangswarmwasser-Eingriffen für sichere Wiederherstellung in main.ts */
const forcedWwOverrideMetaByAdapter = new WeakMap<LuxtronikAdapter, ForcedWwOverrideMeta>();

/**
 * Liefert die gespeicherten Metadaten eines aktiven Zwangswarmwasser-Overrides.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @returns Metadaten oder null, wenn kein Override aktiv ist.
 */
export function getForcedWwOverrideMeta(adapter: LuxtronikAdapter): ForcedWwOverrideMeta | null {
	return forcedWwOverrideMetaByAdapter.get(adapter) ?? null;
}

/**
 * Löscht die gespeicherten Metadaten eines Zwangswarmwasser-Overrides nach erfolgter Wiederherstellung.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 */
export function clearForcedWwOverrideMeta(adapter: LuxtronikAdapter): void {
	forcedWwOverrideMetaByAdapter.delete(adapter);
}

/**
 * Parst eine vollständige endliche Zahl ohne tolerierten Resttext.
 *
 * @param raw - Rohwert (Zahl oder Zahlenstring mit Punkt oder Komma).
 * @returns Endliche Zahl oder null bei ungültiger Eingabe.
 */
function parseStrictFiniteNumber(raw: unknown): number | null {
	if (typeof raw === 'number') {
		return Number.isFinite(raw) ? raw : null;
	}
	if (typeof raw === 'string') {
		const trimmed = raw.trim();
		if (!trimmed || !STRICT_NUMBER_REGEX.test(trimmed)) {
			return null;
		}
		const num = Number(trimmed.replace(',', '.'));
		return Number.isFinite(num) ? num : null;
	}
	return null;
}

/**
 * Parst eine numerische Konfigurationsangabe sicher mit Fallback.
 *
 * @param val - Rohwert aus der Adapter-Konfiguration.
 * @param fallback - Standardwert bei fehlender oder ungültiger Eingabe.
 * @returns Endliche Zahl oder Fallback.
 */
function parseConfigNumber(val: unknown, fallback: number): number {
	const parsed = parseStrictFiniteNumber(val);
	return parsed !== null ? parsed : fallback;
}

/**
 * Berechnet das zulässige Maximalalter für Live-Telemetriedaten anhand des konfigurierten Poll-Intervalls.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @returns Maximales Sensoralter in Millisekunden.
 */
function getMaxTelemetryAgeMs(adapter: LuxtronikAdapter): number {
	const cfg = adapter.config as unknown as Record<string, unknown>;
	const pollSec = parseConfigNumber(cfg.poll_interval ?? cfg.interval ?? cfg.intervall, 45);
	const clampedPollSec = Math.min(3600, Math.max(5, pollSec));
	return Math.max(CONSTANTS.MIN_SENSOR_MAX_AGE_MS, clampedPollSec * 5 * 1000);
}

/**
 * Prüft anhand von `info.lastUpdate`, ob der letzte erfolgreiche Live-Telemetrie-Poll (CMD 3004)
 * innerhalb von `maxAgeMs` liegt. Verhindert falsche Stale-Ablehnungen bei unveränderten
 * Adapter-States (z. B. `WP_BZ_akt` im Dauer-Leerlauf), die per `setStateChangedAsync` geschrieben werden.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param maxAgeMs - Maximal zulässiges Poll-Alter in Millisekunden.
 * @param nowMs - Referenzzeitpunkt in Unix-Millisekunden.
 * @returns `'fresh'`, `'stale'` (mit Detailtext) oder `'unavailable'` (Fallback auf Einzel-State-Alter).
 */
async function checkTelemetryPollFreshness(
	adapter: LuxtronikAdapter,
	maxAgeMs: number,
	nowMs: number,
): Promise<TelemetryPollFreshness> {
	try {
		const lastUpdate = await adapter.getStateAsync('info.lastUpdate');
		if (!lastUpdate || lastUpdate.val === null || lastUpdate.val === undefined || lastUpdate.val === '') {
			return { status: 'unavailable' };
		}
		if (lastUpdate.ack === false) {
			return { status: 'unavailable' };
		}
		if (
			lastUpdate.q !== undefined &&
			lastUpdate.q !== null &&
			(typeof lastUpdate.q !== 'number' || !Number.isFinite(lastUpdate.q) || lastUpdate.q !== 0)
		) {
			return { status: 'unavailable' };
		}

		let pollMs: number | null = null;
		if (typeof lastUpdate.val === 'number' && Number.isFinite(lastUpdate.val) && lastUpdate.val > 0) {
			pollMs = lastUpdate.val;
		} else if (typeof lastUpdate.val === 'string') {
			const parsed = Date.parse(lastUpdate.val);
			if (Number.isFinite(parsed) && parsed > 0) {
				pollMs = parsed;
			}
		}
		if (pollMs === null) {
			return { status: 'unavailable' };
		}

		const ageMs = nowMs - pollMs;
		if (ageMs > maxAgeMs) {
			return {
				status: 'stale',
				detail: `age=${Math.round(ageMs / 1000)}s>max=${Math.round(maxAgeMs / 1000)}s`,
			};
		}
		if (ageMs < -CONSTANTS.MAX_FUTURE_SKEW_MS) {
			return { status: 'unavailable' };
		}
		return { status: 'fresh', pollMs };
	} catch {
		return { status: 'unavailable' };
	}
}

/**
 * Prüft, ob ein bestimmtes Modbus-Register im aktuellen Adapter- und Protokollzustand schreibbar ist.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param configKey - Name der zugehörigen Modbus-Konfigurationsoption.
 * @param register - Klassische Registeradresse.
 * @param isCoil - Ob es sich um ein Coil handelt.
 * @returns true, wenn der Schreibpfad über Modbus aktiv und unterstützt ist.
 */
function isModbusChannelEnabled(
	adapter: LuxtronikAdapter,
	configKey: string,
	register: number,
	isCoil = false,
): boolean {
	const cfg = adapter.config as unknown as Record<string, unknown>;
	const modbusMgr = adapter.modbusManager as
		{ isAvailable?: boolean; supportsWrite?: (reg: number, coil?: boolean) => boolean } | undefined;
	return Boolean(
		modbusMgr?.isAvailable &&
		adapter.config.modbus_active &&
		cfg[configKey] === true &&
		(typeof modbusMgr.supportsWrite !== 'function' || modbusMgr.supportsWrite(register, isCoil)),
	);
}

/**
 * Validiert einen numerischen ioBroker-State anhand von Typ, vollständiger Zahl,
 * Qualitätskennzeichen (`q === 0`), Bestätigung (`ack`), Zeitstempel/Alter und Plausibilitätsgrenzen.
 *
 * @param state - Der gelesene ioBroker-State.
 * @param options - Validierungsoptionen (Grenzen, Maximalalter, Ganzzahl, ACK-Pflicht).
 * @returns Strukturiertes Validierungsergebnis mit Wert oder Ablehnungsgrund.
 */
export function readValidatedNumberState(
	state: ioBroker.State | null | undefined,
	options: ReadValidatedNumberOptions = {},
): ValidatedNumberResult {
	if (!state || state.val === null || state.val === undefined || state.val === '') {
		return { ok: false, reason: 'missing', detail: `val=${String(state?.val)}` };
	}

	if (state.q !== undefined && state.q !== null) {
		if (typeof state.q !== 'number' || !Number.isFinite(state.q) || state.q !== 0) {
			const qDetail =
				typeof state.q === 'number' && Number.isFinite(state.q) ? `0x${state.q.toString(16)}` : String(state.q);
			return { ok: false, reason: 'bad_quality', detail: `q=${qDetail}` };
		}
	}

	if (options.requireAck !== false && state.ack === false) {
		return { ok: false, reason: 'unconfirmed', detail: 'ack=false' };
	}

	if (typeof state.val !== 'number' && typeof state.val !== 'string') {
		return { ok: false, reason: 'invalid_type', detail: `type=${typeof state.val}` };
	}

	const num = parseStrictFiniteNumber(state.val);
	if (num === null) {
		return { ok: false, reason: 'invalid_number', detail: `val=${String(state.val)}` };
	}

	if (options.integer === true && !Number.isInteger(num)) {
		return { ok: false, reason: 'invalid_number', detail: `non-integer=${num}` };
	}

	const now = options.now ?? Date.now();
	let ts: number | null = null;
	let ageMs: number | null = null;

	if (state.ts !== undefined && state.ts !== null) {
		if (typeof state.ts !== 'number' || !Number.isFinite(state.ts) || state.ts <= 0) {
			return { ok: false, reason: 'invalid_timestamp', detail: `ts=${String(state.ts)}` };
		}
		ts = state.ts;
		ageMs = now - state.ts;
		if (options.maxAgeMs !== undefined && options.maxAgeMs > 0) {
			if (ageMs > options.maxAgeMs) {
				return {
					ok: false,
					reason: 'stale',
					detail: `age=${Math.round(ageMs / 1000)}s>max=${Math.round(options.maxAgeMs / 1000)}s`,
				};
			}
			if (ageMs < -CONSTANTS.MAX_FUTURE_SKEW_MS) {
				return {
					ok: false,
					reason: 'invalid_timestamp',
					detail: `future=${Math.round(-ageMs / 1000)}s`,
				};
			}
		}
	} else if (options.requireTimestamp === true) {
		return { ok: false, reason: 'invalid_timestamp', detail: 'ts=missing' };
	}

	if ((options.min !== undefined && num < options.min) || (options.max !== undefined && num > options.max)) {
		return {
			ok: false,
			reason: 'out_of_range',
			detail: `val=${num},range=[${options.min ?? '-inf'},${options.max ?? '+inf'}]`,
		};
	}

	return {
		ok: true,
		value: num,
		ts,
		ageMs,
		quality: typeof state.q === 'number' ? state.q : 0,
	};
}

/**
 * Stößt eine einmalige Warmwasserbereitung (Zwangswarmwasser) durch temporäre Sollwert-Anhebung an.
 * Bricht bei fehlendem, fehlerhaftem, unbestätigtem, veraltetem oder unplausiblem Ist-Sensor ab
 * und begrenzt den Zielwert auf 30–70 °C.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param id - Die vollständige Objekt-ID des ausgelösten Aktions-Datenpunkts.
 * @returns Strukturiertes Aktionsergebnis für Protokollierung und UI.
 */
export async function handleZwangswarmwasser(adapter: LuxtronikAdapter, id: string): Promise<ActionExecutionResult> {
	const localId = id.replace(`${adapter.namespace}.`, '');
	await adapter.setState(localId, { val: false, ack: true });

	const cfg = adapter.config as unknown as Record<string, unknown>;
	const isDe = cfg.language === 'de';
	const isSim = isSimulationMode(adapter);
	const now = Date.now();
	const maxAgeMs = getMaxTelemetryAgeMs(adapter);

	try {
		const [pollFreshness, wwIstState, wwSollState, wwHystState] = await Promise.all([
			checkTelemetryPollFreshness(adapter, maxAgeMs, now),
			adapter.getStateAsync(getDpPath('Warmwassertemperatur_Ist')),
			adapter.getStateAsync(getDpPath('Warmwassertemperatur_Soll')),
			adapter.getStateAsync(getDpPath('hotWaterTemperatureHysteresis')),
		]);

		if (pollFreshness.status === 'stale') {
			const summary = isDe
				? 'Zwangswarmwasser abgebrochen: Letzter Telemetrie-Poll (info.lastUpdate) ist veraltet.'
				: 'Forced hot water aborted: Last telemetry poll (info.lastUpdate) is stale.';
			const reason = `telemetry_poll:stale(${pollFreshness.detail})`;
			await recordDecision(adapter, {
				rule: 'Action',
				outcome: 'blocked',
				channel: 'none',
				target: 'temperature_hot_water_target',
				summary,
				reason,
			});
			writeLog(`Forced hot water: Aborted - Telemetry poll rejected (${reason}).`, 'warn', adapter);
			return {
				action: 'zwangswarmwasser',
				outcome: 'blocked',
				channel: 'none',
				target: 'temperature_hot_water_target',
				summary,
				reason,
				ts: now,
			};
		}

		const wwIstResult = readValidatedNumberState(wwIstState, {
			min: CONSTANTS.MIN_PLAUSIBLE_WW_TEMP,
			max: CONSTANTS.MAX_PLAUSIBLE_WW_TEMP,
			...(pollFreshness.status === 'fresh' ? {} : { maxAgeMs }),
			now,
		});

		if (!wwIstResult.ok) {
			const summary = isDe
				? 'Zwangswarmwasser abgebrochen: Warmwasser-Istwert fehlt, ist fehlerhaft, veraltet oder unplausibel.'
				: 'Forced hot water aborted: Actual hot water temperature is missing, invalid, stale, or implausible.';
			const reason = `wwIst:${wwIstResult.reason}(${wwIstResult.detail})`;
			await recordDecision(adapter, {
				rule: 'Action',
				outcome: 'blocked',
				channel: 'none',
				target: 'temperature_hot_water_target',
				summary,
				reason,
			});
			writeLog(`Forced hot water: Aborted - Actual hot water temperature rejected (${reason}).`, 'warn', adapter);
			return {
				action: 'zwangswarmwasser',
				outcome: 'blocked',
				channel: 'none',
				target: 'temperature_hot_water_target',
				summary,
				reason,
				ts: now,
			};
		}

		const wwIst = wwIstResult.value;
		const rawFallbackWw = parseConfigNumber(
			adapter.config.sync_warmwater_target_temperature,
			CONSTANTS.DEFAULT_WW_TARGET,
		);
		const fallbackWw = Math.min(CONSTANTS.MAX_WW_TARGET, Math.max(CONSTANTS.MIN_WW_TARGET, rawFallbackWw));

		const wwSollResult = readValidatedNumberState(wwSollState, {
			min: CONSTANTS.MIN_PLAUSIBLE_WW_TARGET,
			max: CONSTANTS.MAX_PLAUSIBLE_WW_TARGET,
			now,
		});
		const wwSoll = wwSollResult.ok ? wwSollResult.value : fallbackWw;

		const wwHystResult = readValidatedNumberState(wwHystState, {
			min: CONSTANTS.MIN_HYSTERESIS,
			max: CONSTANTS.MAX_HYSTERESIS,
			now,
		});
		const wwHyst = wwHystResult.ok ? wwHystResult.value : CONSTANTS.DEFAULT_WW_HYSTERESIS;

		// Niemals unter den aktuellen Sollwert absenken
		const rawForceSoll = Math.round(Math.max(wwSoll, wwIst + wwHyst + 1.5) * 10) / 10;
		const forceSoll = Math.min(CONSTANTS.MAX_WW_TARGET, Math.max(CONSTANTS.MIN_WW_TARGET, rawForceSoll));

		const pvBoostActive = isPvBoostActive(adapter);
		const nextOriginalTarget = adapter.config.idle_defaults_aktiv === true || pvBoostActive ? fallbackWw : wwSoll;

		const usesModbusWw = isModbusChannelEnabled(adapter, 'sync_modbus_holding_5', 5, false);
		const channel: 'modbus' | 'tcp' | 'simulation' = isSim ? 'simulation' : usesModbusWw ? 'modbus' : 'tcp';

		await adapter.syncConfigValue('temperature_hot_water_target', forceSoll);

		// Original-Sollwert und Override-Metadaten erst nach erfolgreichem Schreibaufruf (und nie in Simulation) sichern
		if (!isSim) {
			if (adapter.forcedWwOriginalTarget === null || adapter.forcedWwOriginalTarget === undefined) {
				adapter.forcedWwOriginalTarget = nextOriginalTarget;
			}
			forcedWwOverrideMetaByAdapter.set(adapter, {
				originalTarget: adapter.forcedWwOriginalTarget,
				appliedTarget: forceSoll,
				appliedAt: Date.now(),
				channel: usesModbusWw ? 'modbus' : 'tcp',
				pvBoostActive,
			});
		}

		const summary = isDe
			? isSim
				? `Würde Zwangswarmwasser auslösen: Sollwert auf ${forceSoll} °C.`
				: `Zwangswarmwasser angefordert: Sollwert temporär auf ${forceSoll} °C gesetzt.`
			: isSim
				? `Would trigger forced hot water: Target set to ${forceSoll} °C.`
				: `Forced hot water requested: Target temporarily set to ${forceSoll} °C.`;
		const metrics: Record<string, number | string | boolean | null> = {
			wwIst,
			wwSoll,
			wwHyst,
			pvBoostActive,
			wwSollFallback: !wwSollResult.ok,
			wwHystFallback: !wwHystResult.ok,
		};

		await recordDecision(adapter, {
			rule: 'Action',
			outcome: isSim ? 'simulated' : 'applied',
			channel,
			target: 'temperature_hot_water_target',
			requestedValue: forceSoll,
			confirmedValue: null,
			summary,
			metrics,
		});

		writeLog(
			isSim
				? `[SIMULATION] Forced hot water: Would temporarily set target to ${forceSoll}°C (actual: ${wwIst}°C, target: ${wwSoll}°C, hysteresis: ${wwHyst}K).`
				: `Forced hot water: Triggered - Target temporarily set to ${forceSoll}°C (actual: ${wwIst}°C, target: ${wwSoll}°C, hysteresis: ${wwHyst}K).`,
			'info',
			adapter,
		);

		return {
			action: 'zwangswarmwasser',
			outcome: isSim ? 'simulated' : 'applied',
			channel,
			target: 'temperature_hot_water_target',
			requestedValue: forceSoll,
			confirmedValue: null,
			summary,
			metrics,
			ts: Date.now(),
		};
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		const summary = isDe
			? 'Zwangswarmwasser fehlgeschlagen: Fehler beim Schreiben des Zielwerts.'
			: 'Forced hot water failed: Error writing target temperature.';
		await recordDecision(adapter, {
			rule: 'Action',
			outcome: 'error',
			channel: 'none',
			target: 'temperature_hot_water_target',
			summary,
			reason: msg,
		});
		writeLog(`Error executing forced hot water: ${msg}`, 'error', adapter);
		return {
			action: 'zwangswarmwasser',
			outcome: 'error',
			channel: 'none',
			target: 'temperature_hot_water_target',
			summary,
			reason: msg,
			ts: Date.now(),
		};
	}
}

/**
 * Stößt einen Heiztakt (Zwangsheizen) über eine dynamische Anhebung der Parallelverschiebung an.
 * Bricht bei fehlendem, fehlerhaftem, veraltetem oder unplausiblem Betriebszustand bzw. Rücklauffühler
 * sowie bei bereits laufendem Heizbetrieb ab.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param id - Die vollständige Objekt-ID des ausgelösten Aktions-Datenpunkts.
 * @returns Strukturiertes Aktionsergebnis für Protokollierung und UI.
 */
export async function handleZwangsheizen(adapter: LuxtronikAdapter, id: string): Promise<ActionExecutionResult> {
	const localId = id.replace(`${adapter.namespace}.`, '');
	await adapter.setState(localId, { val: false, ack: true });

	const cfg = adapter.config as unknown as Record<string, unknown>;
	const isDe = cfg.language === 'de';
	const isSim = isSimulationMode(adapter);
	const now = Date.now();
	const maxAgeMs = getMaxTelemetryAgeMs(adapter);

	try {
		const [pollFreshness, bzState, rlState, rlSollState, hystereseState] = await Promise.all([
			checkTelemetryPollFreshness(adapter, maxAgeMs, now),
			adapter.getStateAsync(getDpPath('WP_BZ_akt')),
			adapter.getStateAsync(getDpPath('temperature_return')),
			adapter.getStateAsync(getDpPath('temperature_target_return')),
			adapter.getStateAsync(getDpPath('returnTemperatureHysteresis')),
		]);

		if (pollFreshness.status === 'stale') {
			const summary = isDe
				? 'Zwangsheizen abgebrochen: Letzter Telemetrie-Poll (info.lastUpdate) ist veraltet.'
				: 'Forced heating aborted: Last telemetry poll (info.lastUpdate) is stale.';
			const reason = `telemetry_poll:stale(${pollFreshness.detail})`;
			await recordDecision(adapter, {
				rule: 'Action',
				outcome: 'blocked',
				channel: 'none',
				target: 'heating_temperature',
				summary,
				reason,
			});
			writeLog(`Forced heating: Aborted - Telemetry poll rejected (${reason}).`, 'warn', adapter);
			return {
				action: 'zwangsheizen',
				outcome: 'blocked',
				channel: 'none',
				target: 'heating_temperature',
				summary,
				reason,
				ts: now,
			};
		}

		const stateFreshnessOpt = pollFreshness.status === 'fresh' ? {} : { maxAgeMs };

		const bzResult = readValidatedNumberState(bzState, {
			min: CONSTANTS.MIN_BZ_CODE,
			max: CONSTANTS.MAX_BZ_CODE,
			integer: true,
			...stateFreshnessOpt,
			now,
		});

		if (!bzResult.ok) {
			const summary = isDe
				? 'Zwangsheizen abgebrochen: Betriebszustand fehlt, ist fehlerhaft oder veraltet.'
				: 'Forced heating aborted: Operating state is missing, invalid, or stale.';
			const reason = `WP_BZ_akt:${bzResult.reason}(${bzResult.detail})`;
			await recordDecision(adapter, {
				rule: 'Action',
				outcome: 'blocked',
				channel: 'none',
				target: 'heating_temperature',
				summary,
				reason,
			});
			writeLog(`Forced heating: Aborted - Operating state rejected (${reason}).`, 'warn', adapter);
			return {
				action: 'zwangsheizen',
				outcome: 'blocked',
				channel: 'none',
				target: 'heating_temperature',
				summary,
				reason,
				ts: now,
			};
		}

		const bzVal = bzResult.value;
		if (bzVal === 0) {
			const summary = isDe
				? 'Zwangsheizen übersprungen: Wärmepumpe befindet sich bereits im Heizbetrieb.'
				: 'Forced heating skipped: Heat pump is already in heating mode.';
			await recordDecision(adapter, {
				rule: 'Action',
				outcome: 'skipped',
				channel: 'none',
				target: 'heating_temperature',
				summary,
				metrics: { bzVal },
			});
			writeLog('Forced heating: Ignored - Heat pump is already in heating mode.', 'info', adapter);
			return {
				action: 'zwangsheizen',
				outcome: 'skipped',
				channel: 'none',
				target: 'heating_temperature',
				summary,
				metrics: { bzVal },
				ts: now,
			};
		}

		const rlResult = readValidatedNumberState(rlState, {
			min: CONSTANTS.MIN_PLAUSIBLE_RETURN_TEMP,
			max: CONSTANTS.MAX_PLAUSIBLE_RETURN_TEMP,
			...stateFreshnessOpt,
			now,
		});
		const rlSollResult = readValidatedNumberState(rlSollState, {
			min: CONSTANTS.MIN_PLAUSIBLE_RETURN_TARGET,
			max: CONSTANTS.MAX_PLAUSIBLE_RETURN_TARGET,
			...stateFreshnessOpt,
			now,
		});

		if (!rlResult.ok || !rlSollResult.ok) {
			const reasons: string[] = [];
			if (!rlResult.ok) {
				reasons.push(`rl:${rlResult.reason}(${rlResult.detail})`);
			}
			if (!rlSollResult.ok) {
				reasons.push(`rlSoll:${rlSollResult.reason}(${rlSollResult.detail})`);
			}
			const reason = reasons.join(', ');
			const summary = isDe
				? 'Zwangsheizen abgebrochen: Rücklauf-Ist- oder Sollwert fehlt, ist fehlerhaft, veraltet oder unplausibel.'
				: 'Forced heating aborted: Return temperature or target is missing, invalid, stale, or implausible.';
			await recordDecision(adapter, {
				rule: 'Action',
				outcome: 'blocked',
				channel: 'none',
				target: 'heating_temperature',
				summary,
				reason,
			});
			writeLog(`Forced heating: Aborted - Return sensor check failed (${reason}).`, 'warn', adapter);
			return {
				action: 'zwangsheizen',
				outcome: 'blocked',
				channel: 'none',
				target: 'heating_temperature',
				summary,
				reason,
				ts: now,
			};
		}

		const ruecklauf = rlResult.value;
		const ruecklaufSoll = rlSollResult.value;
		const hystereseResult = readValidatedNumberState(hystereseState, {
			min: CONSTANTS.MIN_HYSTERESIS,
			max: CONSTANTS.MAX_HYSTERESIS,
			now,
		});
		const hysterese = hystereseResult.ok ? hystereseResult.value : CONSTANTS.DEFAULT_RETURN_HYSTERESIS;

		const neededDeltaK = Math.max(
			hysterese + 0.5,
			Math.ceil((ruecklauf - ruecklaufSoll + hysterese + 0.5) * 10) / 10,
		);

		const usesModbusHeating = isModbusChannelEnabled(adapter, 'sync_modbus_holding_23', 23, false);
		const channel: 'modbus' | 'tcp' | 'simulation' = isSim ? 'simulation' : usesModbusHeating ? 'modbus' : 'tcp';

		await adapter.activateForcedHeatingBoost('ForcedHeating', neededDeltaK);

		const summary = isDe
			? isSim
				? `Würde Zwangsheizen auslösen: Parallelverschiebung temporär um +${neededDeltaK} K anheben.`
				: `Zwangsheizen angefordert: Parallelverschiebung temporär um +${neededDeltaK} K angehoben.`
			: isSim
				? `Would trigger forced heating: Temporarily raise heating offset by +${neededDeltaK} K.`
				: `Forced heating requested: Temporarily raised heating offset by +${neededDeltaK} K.`;

		writeLog(
			isSim
				? `[SIMULATION] Forced heating: Would raise dynamic heating offset temporarily by +${neededDeltaK} K.`
				: `Forced heating: Triggered - Dynamic heating offset temporarily raised by +${neededDeltaK} K.`,
			'info',
			adapter,
		);

		return {
			action: 'zwangsheizen',
			outcome: isSim ? 'simulated' : 'applied',
			channel,
			target: 'heating_temperature',
			requestedValue: neededDeltaK,
			confirmedValue: null,
			summary,
			metrics: {
				bzVal,
				ruecklauf,
				ruecklaufSoll,
				hysterese,
				hystereseFallback: !hystereseResult.ok,
				pvBoostActive: isPvBoostActive(adapter),
			},
			ts: Date.now(),
		};
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		const summary = isDe
			? 'Zwangsheizen fehlgeschlagen: Fehler beim Anheben der Parallelverschiebung.'
			: 'Forced heating failed: Error raising heating offset.';
		await recordDecision(adapter, {
			rule: 'Action',
			outcome: 'error',
			channel: 'none',
			target: 'heating_temperature',
			summary,
			reason: msg,
		});
		writeLog(`Error executing forced heating: ${msg}`, 'error', adapter);
		return {
			action: 'zwangsheizen',
			outcome: 'error',
			channel: 'none',
			target: 'heating_temperature',
			summary,
			reason: msg,
			ts: Date.now(),
		};
	}
}
