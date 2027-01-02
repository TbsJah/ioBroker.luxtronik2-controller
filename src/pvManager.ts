import { timeStringToSeconds } from './convert';
import { isSimulationMode, recordDecision } from './decisionLogger';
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
/** Maximal zulässiger Zeitstempel-Vorlauf gegenüber der Systemuhr (60 Sekunden) */
const MAX_FUTURE_TIMESTAMP_SKEW_MS = 60 * 1000;
/** Zulässiger Warmwasser-Sollwertbereich (°C) */
const MIN_WW_TARGET_C = 30;
const MAX_WW_TARGET_C = 70;

/** Status der Sonnenuntergangs- bzw. Nachtsperre. */
export type SunBlockStatus = 'none' | 'cutoff' | 'night';

/** Qualitätsklassifikation eines einzelnen PV-Sensors. */
export type PvSensorQuality =
	| 'unconfigured'
	| 'missing'
	| 'deleted'
	| 'bad_quality'
	| 'missing_timestamp'
	| 'future_timestamp'
	| 'invalid_number'
	| 'stale'
	| 'ok';

/** Detailstatus eines einzelnen angewendeten PV-Ziels (WW oder Heizung). */
export type PvTargetApplyState = 'inactive' | 'applied' | 'apply_failed' | 'revert_failed';

/** Mögliche Zustandsphasen des PV-Cockpits. */
export type PvCockpitPhase =
	| 'disabled'
	| 'idle'
	| 'waiting_start'
	| 'active'
	| 'waiting_stop'
	| 'waiting_cycle'
	| 'blocked_night'
	| 'blocked_cutoff'
	| 'blocked_stale'
	| 'recovery_required';

/** Strukturierter Einzelstatus eines konfigurierten oder optionalen PV-Sensors. */
export interface PvSensorDetail {
	/** Ob ein Datenpunkt für diesen Sensor konfiguriert ist */
	configured: boolean;
	/** Konfigurierte Fremd-OID (oder null, falls unkonfiguriert) */
	source: string | null;
	/** Zuletzt gültiger skalierter Messwert in Watt (oder null bei Ungültigkeit/Löschung) */
	valueW: number | null;
	/** Ob der zuletzt empfangene Wert technisch gültig war (Qualität `q === 0`, gültiger Zeitstempel & Zahl) */
	valid: boolean;
	/** Ob der Wert gültig UND innerhalb von `maxAgeSec` frisch ist (niemals true bei veralteten Sensoren) */
	fresh: boolean;
	/** Festgestellte Sensorqualität */
	quality: PvSensorQuality;
	/** Messwertalter in Sekunden (oder null ohne gültigen Zeitstempel) */
	ageSec: number | null;
	/** Empfangenes ioBroker-Qualitätskennzeichen `q` (oder null) */
	q: number | null;
	/** Originaler `state.ts`-Zeitstempel in Unix-ms (oder null) */
	stateTs: number | null;
}

/** Recovery-Informationen bei fehlgeschlagener Rücknahme oder unvollständigem Boost. */
export interface PvRecoveryInfo {
	/** True, wenn mindestens eine Rücksetzung auf Basiswerte gescheitert ist */
	required: boolean;
	/** True, wenn ein Boost nur teilweise angewendet werden konnte (z. B. WW ok, Heizung fehlgeschlagen) */
	partialBoost: boolean;
	/** Betroffene Ziel-Parameter mit fehlgeschlagenem Schreib- oder Rücknahmevorgang */
	failedTargets: string[];
	/** Zeitpunkt des ersten offenen Fehlers in Unix-ms oder null */
	since: number | null;
	/** Letzte Fehlermeldung oder null */
	lastError: string | null;
}

/** Strukturierter Live-Status für das Web Component `<luxtronik-pv-cockpit>`. */
export interface PvStatusSnapshot {
	/** Gibt an, ob die PV-Überschusssteuerung aktiviert und betriebsbereit konfiguriert ist */
	enabled: boolean;
	/** Aktuelle Betriebsphase der PV-Steuerung */
	phase: PvCockpitPhase;
	/** Benutzerfreundliche Erklärung des aktuellen Status und der Regelentscheidung */
	explanation: string;
	/** Zeitstempel der letzten Statusaktualisierung in Millisekunden */
	updatedAt: number;
	/** Modellierte Leistungsbilanz und Überschussberechnungen in Watt */
	surplus: {
		/** Skalierte Netzeinspeisung in Watt */
		gridNetW: number;
		/** Skalierter separater Netzbezug in Watt */
		gridImportW: number;
		/** Netto-Netzsaldo (`gridNetW - gridImportW`) in Watt */
		netGridW: number;
		/** Skalierte Batterieladeleistung (positiv) bzw. -entladung (negativ) in Watt */
		batteryNetW: number;
		/** Skalierte separate Batterieentladung in Watt */
		batteryDischargeW: number;
		/** Netto-Batteriesaldo in Watt */
		netBatteryW: number;
		/** Berücksichtigte WP-Kompensationsleistung in Watt */
		wpPowerW: number;
		/** Optionale PV-Erzeugungsleistung in Watt (reine Anzeige) oder null */
		pvProductionW: number | null;
		/** Reiner Netz-/Batterie-Überschuss ohne WP-Kompensation in Watt */
		realSurplusW: number;
		/** Modellierter Gesamtüberschuss inkl. optionaler WP-Kompensation in Watt */
		totalSurplusW: number;
		/** Expliziter Hinweis zur Bedeutung der modellierten Leistungsbilanz */
		balanceNote: string;
	};
	/** Konfigurierte Schwellenwerte und Verzögerungszeiten */
	thresholds: {
		/** Einschaltschwelle in Watt */
		startW: number;
		/** Ausschaltschwelle in Watt */
		stopW: number;
		/** Mindest-Nettoüberschuss ohne WP-Kompensation in Watt */
		minRealStartW: number;
		/** Einschaltverzögerung in Minuten */
		delayStartMin: number;
		/** Ausschaltverzögerung in Minuten */
		delayStopMin: number;
	};
	/** Laufende Timer für Ein- und Ausschaltverzögerung */
	timers: {
		/** Verbleibende Einschaltverzögerung in Sekunden */
		startRemainingSec: number;
		/** Verbleibende Ausschaltverzögerung in Sekunden */
		stopRemainingSec: number;
		/** Endzeitpunkt des Start-Timers in Unix-ms oder null */
		startEndsAt: number | null;
		/** Endzeitpunkt des Stop-Timers in Unix-ms oder null */
		stopEndsAt: number | null;
	};
	/** Status und Sollwertanhebungen für Warmwasser und Heizung */
	boost: {
		/** True, solange mindestens ein PV-Boost-Ziel aktiv oder in Rücknahme ist */
		active: boolean;
		/** True, wenn auf das Ende der Verdichter-Mindestlaufzeit gewartet wird */
		waitingForCycleEnd: boolean;
		/** Konfigurierte Priorität (`both`, `ww`, `hz`) */
		priority: string;
		/** True, wenn Warmwasser-Boost bestätigt angewendet wurde */
		wwApplied: boolean;
		/** True, wenn Heizungs-Boost bestätigt angewendet wurde */
		hzApplied: boolean;
		/** Feingranularer Anwendungs-/Rücknahmestatus für Warmwasser */
		wwState: PvTargetApplyState;
		/** Feingranularer Anwendungs-/Rücknahmestatus für Heizung */
		hzState: PvTargetApplyState;
		/** True, wenn bei aktiver Regelung ein Ziel angewendet wurde und das andere fehlschlug */
		partialActivation: boolean;
		/** Basis-Warmwasser-Sollwert in °C */
		baseWwC: number;
		/** Konfigurierte Warmwasser-Anhebung in K */
		boostWwK: number;
		/** Ziel-Warmwasser-Sollwert im Boost in °C */
		targetWwC: number;
		/** Basis-Heizungs-Offset in K */
		baseHzK: number;
		/** Konfigurierte Heizungs-Anhebung in K */
		boostHzK: number;
		/** Ziel-Heizungs-Offset im Boost in K */
		targetHzK: number;
	};
	/** Gültigkeit, Qualität, Quelle und Alter aller konfigurierten Sensordaten */
	sensors: {
		/** True nur, wenn alle Pflichtsensoren gültig und frisch sind */
		mandatoryFresh: boolean;
		/** Zusammenfassender Grund bei ungültigen oder veralteten Sensoren */
		staleReason: string;
		/** Maximales Messwertalter in Sekunden */
		maxAgeSec: number;
		/** True nur, wenn Netzsensor(en) gültig und frisch sind */
		gridFresh: boolean;
		/** Alter des primären Netzsensors in Sekunden oder null */
		gridAgeSec: number | null;
		/** Ob Batteriesensorik konfiguriert ist */
		batteryConfigured: boolean;
		/** True nur, wenn konfigurierte Batteriesensoren gültig und frisch sind */
		batteryFresh: boolean;
		/** Ob WP-Leistungskompensation konfiguriert ist */
		wpConfigured: boolean;
		/** True nur, wenn der WP-Leistungssensor gültig und frisch ist */
		wpFresh: boolean;
		/** Ob optionaler PV-Erzeugungssensor konfiguriert ist */
		productionConfigured: boolean;
		/** True nur, wenn der PV-Erzeugungssensor gültig und frisch ist */
		productionFresh: boolean;
		/** Detaillierter Einzelstatus pro Sensor (Messwert, Alter, Quelle, Qualität) */
		details: {
			/** Primärer Netzsensor (`pv_feed_in_dp`) */
			gridNet: PvSensorDetail;
			/** Optionaler separater Netzbezugssensor (`pv_grid_import_dp`) */
			gridImport: PvSensorDetail;
			/** Optionaler Batteriesensor (`pv_battery_dp`) */
			batteryNet: PvSensorDetail;
			/** Optionaler separater Batterieentladesensor (`pv_battery_discharge_dp`) */
			batteryDischarge: PvSensorDetail;
			/** Optionaler WP-Leistungssensor (`pv_wp_power_dp`) */
			wpPower: PvSensorDetail;
			/** Optionaler PV-Erzeugungssensor (`pv_production_dp`, nur Anzeige) */
			pvProduction: PvSensorDetail;
		};
	};
	/** Offener Recovery- oder Teilfehlerzustand */
	recovery: PvRecoveryInfo;
	/** Dämmerungs- und Sonnenstandsinformationen */
	sun: {
		/** Ob Sonnenuntergangs-/Nachtsperre aktiv ist */
		cutoffEnabled: boolean;
		/** Puffer vor Sonnenuntergang in Minuten */
		bufferMin: number;
		/** Aktueller Sonnenstands-Sperrstatus */
		status: SunBlockStatus;
		/** Heutiger Sonnenaufgang in Unix-ms oder null */
		sunriseTs: number | null;
		/** Heutiger Sonnenuntergang in Unix-ms oder null */
		sunsetTs: number | null;
		/** Cutoff-Zeitpunkt vor Sonnenuntergang in Unix-ms oder null */
		cutoffTs: number | null;
	};
}

interface InternalSensorSample {
	value: number;
	valid: boolean;
	quality: Exclude<PvSensorQuality, 'unconfigured' | 'stale'>;
	/** Originaler `state.ts`-Zeitstempel in Unix-ms (0 = fehlend/ungültig) */
	ts: number;
	/** Empfangszeitpunkt im Adapter in Unix-ms */
	receivedAt: number;
	/** Empfangenes ioBroker-Qualitätsflag `q` oder null */
	q: number | null;
	/** Zuletzt empfangene Quell-OID */
	source: string | null;
}

interface DeferredPromise {
	promise: Promise<void>;
	resolve: () => void;
	reject: (err: Error) => void;
}

interface SunBlockDetails {
	status: SunBlockStatus;
	sunriseTs: number | null;
	sunsetTs: number | null;
	cutoffTs: number | null;
	bufferMin: number;
}

interface SurplusComputation {
	gridNetW: number;
	gridImportW: number;
	netGridW: number;
	batteryNetW: number;
	batteryDischargeW: number;
	netBatteryW: number;
	effectiveWpW: number;
	pvProductionW: number | null;
	realSurplusW: number;
	totalSurplusW: number;
	mandatoryFresh: boolean;
	staleReason: string;
	gridFresh: boolean;
	gridAgeSec: number | null;
	batteryConfigured: boolean;
	batteryFresh: boolean;
	wpConfigured: boolean;
	wpFresh: boolean;
	productionConfigured: boolean;
	productionFresh: boolean;
	details: PvStatusSnapshot['sensors']['details'];
}

interface PvInstanceState {
	pvStartTimer: ioBroker.Timeout | undefined;
	pvStopTimer: ioBroker.Timeout | undefined;
	pvStartTimerEndsAt: number | null;
	pvStopTimerEndsAt: number | null;
	pvWatchdogInterval: ioBroker.Interval | undefined;
	pvIsBoostActive: boolean;
	pvWaitingForCycleEnd: boolean;
	activeBoostWwApplied: boolean;
	activeBoostHzApplied: boolean;
	wwTargetState: PvTargetApplyState;
	hzTargetState: PvTargetApplyState;
	recoveryRequired: boolean;
	recoverySince: number | null;
	lastError: string | null;
	shuttingDown: boolean;
	isEvaluatingPv: boolean;
	inFlightEvalPromise: Promise<void> | null;
	deactivatingPromise: Promise<void> | null;
	pendingEvalDeferred: DeferredPromise | null;
	pendingForceReapply: boolean;
	gridNetSample: InternalSensorSample;
	gridImportSample: InternalSensorSample;
	batteryNetSample: InternalSensorSample;
	batteryDischargeSample: InternalSensorSample;
	wpPowerSample: InternalSensorSample;
	pvProductionSample: InternalSensorSample;
	originalWw: number | null;
	originalHz: number | null;
	systemLatitude: number | null;
	systemLongitude: number | null;
	sunsetBlockLoggedDate: string;
	lastStaleWarnTs: number;
	lastStatusJson: string;
}

/** Instanz-isolierter PV-Zustand (Compact-Modus-sicher, kein geteilter Modulzustand zwischen Instanzen) */
const pvStates = new WeakMap<LuxtronikAdapter, PvInstanceState>();

function createEmptySample(): InternalSensorSample {
	return {
		value: 0,
		valid: false,
		quality: 'missing',
		ts: 0,
		receivedAt: 0,
		q: null,
		source: null,
	};
}

function createDeferred(): DeferredPromise {
	let resolve!: () => void;
	let reject!: (err: Error) => void;
	const promise = new Promise<void>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	promise.catch(() => undefined);
	return { promise, resolve, reject };
}

function createInitialPvState(): PvInstanceState {
	return {
		pvStartTimer: undefined,
		pvStopTimer: undefined,
		pvStartTimerEndsAt: null,
		pvStopTimerEndsAt: null,
		pvWatchdogInterval: undefined,
		pvIsBoostActive: false,
		pvWaitingForCycleEnd: false,
		activeBoostWwApplied: false,
		activeBoostHzApplied: false,
		wwTargetState: 'inactive',
		hzTargetState: 'inactive',
		recoveryRequired: false,
		recoverySince: null,
		lastError: null,
		shuttingDown: false,
		isEvaluatingPv: false,
		inFlightEvalPromise: null,
		deactivatingPromise: null,
		pendingEvalDeferred: null,
		pendingForceReapply: false,
		gridNetSample: createEmptySample(),
		gridImportSample: createEmptySample(),
		batteryNetSample: createEmptySample(),
		batteryDischargeSample: createEmptySample(),
		wpPowerSample: createEmptySample(),
		pvProductionSample: createEmptySample(),
		originalWw: null,
		originalHz: null,
		systemLatitude: null,
		systemLongitude: null,
		sunsetBlockLoggedDate: '',
		lastStaleWarnTs: 0,
		lastStatusJson: '',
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
 * Liest einen optionalen Konfigurationsstring sicher und getrimmt aus `unknown`.
 *
 * @param val - Roher Konfigurationswert.
 * @returns Getrimmter String oder leerer String.
 */
function asTrimmedString(val: unknown): string {
	return typeof val === 'string' ? val.trim() : '';
}

/**
 * Hilfsfunktion zum sicheren Parsen von Zahlen (fängt deutsche Kommas wie `"1,5"` ab).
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
		const trimmed = val.trim();
		if (/^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(trimmed)) {
			const parsed = Number(trimmed.replace(',', '.'));
			return Number.isFinite(parsed) ? parsed : fallback;
		}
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
function getSensorMaxAgeMs(config: Record<string, unknown>): number {
	const configuredSec = parseConfigFloat(config.pv_sensor_max_age_sec, NaN);
	if (Number.isFinite(configuredSec) && configuredSec >= 5) {
		return configuredSec * 1000;
	}
	return DEFAULT_SENSOR_MAX_AGE_MS;
}

/**
 * Berechnet das effektive Alter eines Messwerts in Sekunden (oder null ohne gültigen Zeitstempel).
 *
 * @param sample - Der gespeicherte Sensor-Sample.
 * @param now - Aktueller Zeitstempel (ms).
 * @returns Alter in Sekunden oder null.
 */
function getSampleAgeSec(sample: InternalSensorSample, now: number): number | null {
	if (sample.ts <= 0) {
		return null;
	}
	const effectiveTs = sample.receivedAt > 0 ? Math.min(sample.ts, sample.receivedAt) : sample.ts;
	return Math.max(0, Math.round((now - effectiveTs) / 1000));
}

/**
 * Prüft, ob ein Messwert gültig ist, einen gültigen Zeitstempel besitzt und innerhalb des Altersfensters liegt.
 *
 * @param sample - Der gespeicherte Sensor-Sample.
 * @param now - Aktueller Zeitstempel (ms).
 * @param maxAgeMs - Maximal zulässiges Alter (ms).
 * @returns true, wenn der Messwert gültig und frisch ist.
 */
function isSampleFresh(sample: InternalSensorSample, now: number, maxAgeMs: number): boolean {
	if (!sample.valid || sample.ts <= 0 || sample.receivedAt <= 0) {
		return false;
	}
	const effectiveTs = Math.min(sample.ts, sample.receivedAt);
	return now - effectiveTs <= maxAgeMs;
}

/**
 * Erzeugt den strukturierten Einzelstatus (`PvSensorDetail`) für einen Sensor (inkl. Alter, Quelle und Qualität).
 * Meldet veraltete Sensoren konsequent als `fresh: false` und `quality: 'stale'`.
 *
 * @param configured - Ob der Sensor konfiguriert ist.
 * @param configuredOid - Konfigurierte Fremd-OID.
 * @param sample - Interner Sensor-Cache-Eintrag.
 * @param now - Referenzzeitpunkt in Unix-ms.
 * @param maxAgeMs - Maximal zulässiges Alter in ms.
 * @returns Strukturierter `PvSensorDetail`.
 */
function buildSensorDetail(
	configured: boolean,
	configuredOid: string,
	sample: InternalSensorSample,
	now: number,
	maxAgeMs: number,
): PvSensorDetail {
	if (!configured) {
		return {
			configured: false,
			source: null,
			valueW: null,
			valid: false,
			fresh: false,
			quality: 'unconfigured',
			ageSec: null,
			q: null,
			stateTs: null,
		};
	}

	const ageSec = getSampleAgeSec(sample, now);
	const fresh = isSampleFresh(sample, now, maxAgeMs);
	let quality: PvSensorQuality = sample.quality;
	if (sample.valid && !fresh) {
		quality = 'stale';
	}

	return {
		configured: true,
		source: sample.source || configuredOid || null,
		valueW: sample.valid ? Math.round(sample.value) : null,
		valid: sample.valid,
		fresh,
		quality,
		ageSec,
		q: sample.q,
		stateTs: sample.ts > 0 ? sample.ts : null,
	};
}

/**
 * Formatiert einen prägnanten Grund für einen ungültigen oder veralteten Sensor.
 *
 * @param label - Sensorbezeichnung (z. B. `'grid feed-in'`).
 * @param detail - Ausgewerteter `PvSensorDetail`.
 * @param maxAgeSec - Maximales Messwertalter in Sekunden.
 * @returns Lesbare Begründung.
 */
function describeSensorIssue(label: string, detail: PvSensorDetail, maxAgeSec: number): string {
	switch (detail.quality) {
		case 'deleted':
			return `${label} state was deleted`;
		case 'bad_quality':
			return `${label} has bad ioBroker quality (q=${detail.q !== null ? `0x${detail.q.toString(16)}` : 'invalid'})`;
		case 'missing_timestamp':
			return `${label} is missing a valid timestamp`;
		case 'future_timestamp':
			return `${label} timestamp is in the future`;
		case 'invalid_number':
			return `${label} value is not a valid number`;
		case 'stale':
			return `${label} is stale (${detail.ageSec ?? '?'}s > ${maxAgeSec}s)`;
		default:
			return `${label} is unavailable`;
	}
}

/**
 * Formatiert Wattzahlen lesbar mit Tausendertrennzeichen für Klartext-Erklärungen.
 *
 * @param watts - Leistung in Watt.
 * @param isDe - true für deutsches Zahlenformat.
 * @returns Formatierter Watt-String.
 */
function formatWattsText(watts: number, isDe: boolean): string {
	const rounded = Math.round(watts);
	return `${rounded.toLocaleString(isDe ? 'de-DE' : 'en-US')} W`;
}

/**
 * Formatiert Sekunden als `MM:SS` für Klartext-Erklärungen.
 *
 * @param sec - Restzeit in Sekunden.
 * @returns Formatierter Zeit-String.
 */
function formatDurationMmSs(sec: number): string {
	const clamped = Math.max(0, Math.round(sec));
	const m = Math.floor(clamped / 60);
	const s = clamped % 60;
	return `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * Formatiert einen Unix-Zeitstempel als lokale `HH:MM`-Uhrzeit.
 *
 * @param ts - Zeitstempel in ms.
 * @param isDe - true für `de-DE`-Formatierung.
 * @returns Formatierte Uhrzeit oder `'–'`.
 */
function formatClockTime(ts: number | null, isDe: boolean): string {
	if (!ts) {
		return '–';
	}
	return new Date(ts).toLocaleTimeString(isDe ? 'de-DE' : 'en-GB', {
		hour: '2-digit',
		minute: '2-digit',
	});
}

/**
 * Löscht einen eventuell laufenden Start-Timer samt zugehörigem Endzeitpunkt.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param state - Der isolierte PV-Instanzzustand.
 */
function clearStartTimer(adapter: LuxtronikAdapter, state: PvInstanceState): void {
	if (state.pvStartTimer) {
		try {
			adapter.clearTimeout(state.pvStartTimer);
		} catch {
			// Adapter bereits im Shutdown
		}
		state.pvStartTimer = undefined;
	}
	state.pvStartTimerEndsAt = null;
}

/**
 * Löscht einen eventuell laufenden Stop-Timer samt zugehörigem Endzeitpunkt.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param state - Der isolierte PV-Instanzzustand.
 */
function clearStopTimer(adapter: LuxtronikAdapter, state: PvInstanceState): void {
	if (state.pvStopTimer) {
		try {
			adapter.clearTimeout(state.pvStopTimer);
		} catch {
			// Adapter bereits im Shutdown
		}
		state.pvStopTimer = undefined;
	}
	state.pvStopTimerEndsAt = null;
}

/**
 * Stoppt das laufende Watchdog-Intervall dieser Instanz sauber.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 */
function stopFreshnessWatchdog(adapter: LuxtronikAdapter): void {
	const state = getPvState(adapter);
	if (state.pvWatchdogInterval) {
		try {
			adapter.clearInterval(state.pvWatchdogInterval);
		} catch {
			// Adapter bereits im Shutdown
		}
		state.pvWatchdogInterval = undefined;
	}
}

/**
 * Startet oder stoppt den periodischen Frische-/Nacht-Watchdog bedarfsgerecht je Instanz.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 */
function syncFreshnessWatchdog(adapter: LuxtronikAdapter): void {
	const state = getPvState(adapter);
	if (state.shuttingDown) {
		stopFreshnessWatchdog(adapter);
		return;
	}

	const needsWatchdog =
		state.pvIsBoostActive ||
		state.pvWaitingForCycleEnd ||
		Boolean(state.pvStartTimer) ||
		Boolean(state.pvStopTimer);

	if (needsWatchdog) {
		if (!state.pvWatchdogInterval) {
			const maxAgeMs = getSensorMaxAgeMs(adapter.config);
			const intervalMs = Math.min(MAX_WATCHDOG_INTERVAL_MS, Math.max(1000, Math.floor(maxAgeMs / 2)));
			state.pvWatchdogInterval = adapter.setInterval(() => {
				if (!adapter.config.pv_active || state.shuttingDown) {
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
 * Liefert das lokale Datum als `YYYY-MM-DD`-String.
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
 * Ermittelt Sonnenstands-Details und den Sperrstatus für die PV-Steuerung.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param logTransition - Schreibt bei Tageswechsel einen Hinweis ins Log.
 * @returns Aktuelle Sonnenstands-Details inkl. Sperrstatus.
 */
function getSunBlockDetails(adapter: LuxtronikAdapter, logTransition = true): SunBlockDetails {
	const config = adapter.config;
	const state = getPvState(adapter);
	const bufferMin = Math.max(0, parseConfigFloat(config.pv_sunset_buffer, 60));

	if (!config.pv_sunset_cutoff_active || state.systemLatitude === null || state.systemLongitude === null) {
		return { status: 'none', sunriseTs: null, sunsetTs: null, cutoffTs: null, bufferMin };
	}

	const now = new Date();
	const nowTs = now.getTime();
	const sunriseTs = calculateSunEventTimestamp(now, state.systemLatitude, state.systemLongitude, true);
	const sunsetTs = calculateSunEventTimestamp(now, state.systemLatitude, state.systemLongitude, false);

	if (sunriseTs === null || sunsetTs === null) {
		return { status: 'none', sunriseTs, sunsetTs, cutoffTs: null, bufferMin };
	}

	const cutoffTs = sunsetTs - bufferMin * 60000;
	const todayKey = getLocalDateKey(now);

	if (nowTs < sunriseTs || nowTs >= sunsetTs) {
		if (logTransition && state.sunsetBlockLoggedDate !== `${todayKey}:night`) {
			state.sunsetBlockLoggedDate = `${todayKey}:night`;
			const sunriseStr = formatClockTime(sunriseTs, true);
			const sunsetStr = formatClockTime(sunsetTs, true);
			writeLog(
				`[PV] Night lock active (outside daylight ${sunriseStr}–${sunsetStr}): Blocking PV boost.`,
				'info',
				adapter,
			);
		}
		return { status: 'night', sunriseTs, sunsetTs, cutoffTs, bufferMin };
	}

	if (bufferMin > 0 && nowTs >= cutoffTs) {
		if (logTransition && state.sunsetBlockLoggedDate !== `${todayKey}:cutoff`) {
			state.sunsetBlockLoggedDate = `${todayKey}:cutoff`;
			const sunsetStr = formatClockTime(sunsetTs, true);
			writeLog(
				`[PV] Sunset cutoff active: Blocking new PV boost starts (${bufferMin} min buffer before sunset at ${sunsetStr}).`,
				'info',
				adapter,
			);
		}
		return { status: 'cutoff', sunriseTs, sunsetTs, cutoffTs, bufferMin };
	}

	return { status: 'none', sunriseTs, sunsetTs, cutoffTs, bufferMin };
}

/**
 * Berechnet den realen Netto-Überschuss (ohne WP) und den modellierten Gesamt-Überschuss (inkl. WP-Kompensation)
 * unter strikter Berücksichtigung von Qualität (`q`), Löschung, Zeitstempeln und Messwert-Frische.
 *
 * @param state - Der PV-Instanzzustand.
 * @param config - Adapter-Konfiguration.
 * @param now - Aktueller Zeitstempel (ms).
 * @returns Vollständige Leistungs- und Sensorqualitäts-Bilanz.
 */
function computeSurplus(state: PvInstanceState, config: Record<string, unknown>, now = Date.now()): SurplusComputation {
	const maxAgeMs = getSensorMaxAgeMs(config);
	const maxAgeSec = Math.round(maxAgeMs / 1000);

	const gridNetOid = asTrimmedString(config.pv_feed_in_dp);
	const gridImportOid = asTrimmedString(config.pv_grid_import_dp);
	const batteryActive = config.pv_battery_active === true;
	const batteryNetOid = batteryActive ? asTrimmedString(config.pv_battery_dp) : '';
	const batteryDischargeOid = batteryActive ? asTrimmedString(config.pv_battery_discharge_dp) : '';
	const wpActive = config.pv_wp_power_active === true;
	const wpPowerOid = wpActive ? asTrimmedString(config.pv_wp_power_dp) : '';
	const productionOid = asTrimmedString(config.pv_production_dp);

	const hasGridNetDp = gridNetOid !== '';
	const hasGridImportDp = gridImportOid !== '';
	const hasBatteryDp = batteryNetOid !== '';
	const hasBatteryDischargeDp = batteryDischargeOid !== '';
	const hasWpPowerDp = wpPowerOid !== '';
	const hasProductionDp = productionOid !== '';

	const gridNetDetail = buildSensorDetail(hasGridNetDp, gridNetOid, state.gridNetSample, now, maxAgeMs);
	const gridImportDetail = buildSensorDetail(hasGridImportDp, gridImportOid, state.gridImportSample, now, maxAgeMs);
	const batteryNetDetail = buildSensorDetail(hasBatteryDp, batteryNetOid, state.batteryNetSample, now, maxAgeMs);
	const batteryDischargeDetail = buildSensorDetail(
		hasBatteryDischargeDp,
		batteryDischargeOid,
		state.batteryDischargeSample,
		now,
		maxAgeMs,
	);
	const wpPowerDetail = buildSensorDetail(hasWpPowerDp, wpPowerOid, state.wpPowerSample, now, maxAgeMs);
	const pvProductionDetail = buildSensorDetail(
		hasProductionDp,
		productionOid,
		state.pvProductionSample,
		now,
		maxAgeMs,
	);

	// Stale Hilfssensoren werden NIEMALS als `fresh: true` gemeldet!
	const gridFresh = hasGridNetDp && gridNetDetail.fresh && (!hasGridImportDp || gridImportDetail.fresh);
	const batteryConfigured = hasBatteryDp || hasBatteryDischargeDp;
	const batteryFresh =
		!batteryConfigured ||
		((!hasBatteryDp || batteryNetDetail.fresh) && (!hasBatteryDischargeDp || batteryDischargeDetail.fresh));
	const wpFresh = !hasWpPowerDp || wpPowerDetail.fresh;
	const productionFresh = !hasProductionDp || pvProductionDetail.fresh;

	let mandatoryFresh = true;
	const issueReasons: string[] = [];

	if (!hasGridNetDp || !gridNetDetail.fresh) {
		mandatoryFresh = false;
		issueReasons.push(describeSensorIssue('grid feed-in', gridNetDetail, maxAgeSec));
	}
	if (hasGridImportDp && !gridImportDetail.fresh) {
		mandatoryFresh = false;
		issueReasons.push(describeSensorIssue('grid import', gridImportDetail, maxAgeSec));
	}
	if (hasBatteryDp && !batteryNetDetail.valid) {
		mandatoryFresh = false;
		issueReasons.push(describeSensorIssue('battery power', batteryNetDetail, maxAgeSec));
	}
	if (hasBatteryDischargeDp && !batteryDischargeDetail.valid) {
		mandatoryFresh = false;
		issueReasons.push(describeSensorIssue('battery discharge', batteryDischargeDetail, maxAgeSec));
	}
	if (hasWpPowerDp && !wpPowerDetail.valid) {
		mandatoryFresh = false;
		issueReasons.push(describeSensorIssue('WP power', wpPowerDetail, maxAgeSec));
	}

	const gridNetW = gridNetDetail.fresh ? state.gridNetSample.value : 0;
	const gridImportW = hasGridImportDp && gridImportDetail.fresh ? state.gridImportSample.value : 0;

	let batteryNetW = 0;
	if (hasBatteryDp && batteryNetDetail.valid) {
		if (!batteryNetDetail.fresh) {
			// Veraltete positive Ladeleistung nicht als frischen Überschuss werten; negative Entladung konservativ behalten
			batteryNetW = state.batteryNetSample.value < 0 ? state.batteryNetSample.value : 0;
			issueReasons.push(describeSensorIssue('battery power', batteryNetDetail, maxAgeSec));
		} else {
			batteryNetW = state.batteryNetSample.value;
		}
	}

	let batteryDischargeW = 0;
	if (hasBatteryDischargeDp && batteryDischargeDetail.valid) {
		batteryDischargeW = state.batteryDischargeSample.value;
		if (!batteryDischargeDetail.fresh) {
			issueReasons.push(describeSensorIssue('battery discharge', batteryDischargeDetail, maxAgeSec));
		}
	}

	let effectiveWpW = 0;
	if (hasWpPowerDp && wpPowerDetail.valid) {
		if (!wpPowerDetail.fresh) {
			// Veraltete WP-Leistung darf keinen Überschuss vortäuschen
			effectiveWpW = 0;
			issueReasons.push(describeSensorIssue('WP power compensation', wpPowerDetail, maxAgeSec));
		} else {
			effectiveWpW = state.wpPowerSample.value;
		}
	}

	// Reine Anzeige-Telemetrie (beeinflusst die Überschussbilanz NICHT)
	const pvProductionW =
		hasProductionDp && pvProductionDetail.fresh ? Math.round(Math.max(0, state.pvProductionSample.value)) : null;

	const netGridW = Math.round(gridNetW - gridImportW);
	const netBatteryW = Math.round(batteryNetW - batteryDischargeW);
	const realSurplusW = Math.round(netGridW + netBatteryW);
	const totalSurplusW = Math.round(realSurplusW + effectiveWpW);

	return {
		gridNetW: Math.round(gridNetW),
		gridImportW: Math.round(gridImportW),
		netGridW,
		batteryNetW: Math.round(batteryNetW),
		batteryDischargeW: Math.round(batteryDischargeW),
		netBatteryW,
		effectiveWpW: Math.round(effectiveWpW),
		pvProductionW,
		realSurplusW,
		totalSurplusW,
		mandatoryFresh,
		staleReason: issueReasons.join('; '),
		gridFresh,
		gridAgeSec: gridNetDetail.ageSec,
		batteryConfigured,
		batteryFresh,
		wpConfigured: hasWpPowerDp,
		wpFresh,
		productionConfigured: hasProductionDp,
		productionFresh,
		details: {
			gridNet: gridNetDetail,
			gridImport: gridImportDetail,
			batteryNet: batteryNetDetail,
			batteryDischarge: batteryDischargeDetail,
			wpPower: wpPowerDetail,
			pvProduction: pvProductionDetail,
		},
	};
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
	config: Record<string, unknown>,
	realSurplusW: number,
	effectiveWpW: number,
): boolean {
	if (config.pv_wp_power_active !== true || effectiveWpW <= 0) {
		return true;
	}
	return realSurplusW >= MIN_REAL_SURPLUS_FOR_START_W;
}

/**
 * Liefert die Liste der aktuell fehlgeschlagenen Ziel-Parameter aus dem Instanzzustand.
 *
 * @param state - Der PV-Instanzzustand.
 * @returns Array der betroffenen Parameter-Keys.
 */
function collectFailedTargets(state: PvInstanceState): string[] {
	const failed: string[] = [];
	if (state.wwTargetState === 'apply_failed' || state.wwTargetState === 'revert_failed') {
		failed.push('temperature_hot_water_target');
	}
	if (state.hzTargetState === 'apply_failed' || state.hzTargetState === 'revert_failed') {
		failed.push('heating_temperature');
	}
	return failed;
}

/**
 * Erstellt den vollständigen, strukturierten PV-Cockpit-Snapshot inkl. Sensor-Details, Recovery-Status
 * und transparenter Klartext-Erklärung der modellierten Leistungsbilanz.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @returns Aktueller `PvStatusSnapshot`.
 */
export function getPvStatusSnapshot(adapter: LuxtronikAdapter): PvStatusSnapshot {
	const config = adapter.config;
	const state = getPvState(adapter);
	const now = Date.now();
	const isDe = config.language === 'de';
	const enabled = Boolean(config.pv_active === true && asTrimmedString(config.pv_feed_in_dp) !== '');

	const surplus = computeSurplus(state, config, now);
	const sun = getSunBlockDetails(adapter, false);
	const maxAgeSec = Math.round(getSensorMaxAgeMs(config) / 1000);

	const startW = parseConfigFloat(config.pv_threshold_start, 2000);
	const stopW = parseConfigFloat(config.pv_threshold_stop, 0);
	const delayStartMin = Math.max(0, parseConfigFloat(config.pv_delay_start, 5));
	const delayStopMin = Math.max(0, parseConfigFloat(config.pv_delay_stop, 10));

	const baseWwC = state.originalWw ?? parseConfigFloat(config.sync_warmwater_target_temperature, 54);
	const boostWwK = Math.max(0, parseConfigFloat(config.pv_boost_ww, 0));
	const targetWwC = Math.min(MAX_WW_TARGET_C, Math.max(MIN_WW_TARGET_C, Math.round((baseWwC + boostWwK) * 10) / 10));

	const baseHzK = state.originalHz ?? parseConfigFloat(config.sync_heating_temperature, 0);
	const boostHzK = Math.max(0, parseConfigFloat(config.pv_boost_hz, 0));
	const isShiHeatingOffset = Boolean(
		config.modbus_active === true &&
		adapter.modbusManager?.isAvailable &&
		adapter.modbusManager.protocolVersion === 'shi' &&
		config.sync_modbus_holding_23 === true,
	);
	const maxHzOffset = isShiHeatingOffset ? 10.0 : 5.0;
	const targetHzK = Math.min(maxHzOffset, Math.max(-maxHzOffset, Math.round((baseHzK + boostHzK) * 10) / 10));

	const startRemainingSec =
		state.pvStartTimer && state.pvStartTimerEndsAt
			? Math.max(0, Math.round((state.pvStartTimerEndsAt - now) / 1000))
			: 0;
	const stopRemainingSec =
		state.pvStopTimer && state.pvStopTimerEndsAt
			? Math.max(0, Math.round((state.pvStopTimerEndsAt - now) / 1000))
			: 0;

	const failedTargets = collectFailedTargets(state);
	const partialActivation =
		state.pvIsBoostActive &&
		(state.activeBoostWwApplied || state.activeBoostHzApplied) &&
		(state.wwTargetState === 'apply_failed' || state.hzTargetState === 'apply_failed');

	const balanceParts: string[] = [
		isDe ? `Netz ${formatWattsText(surplus.netGridW, true)}` : `Grid ${formatWattsText(surplus.netGridW, false)}`,
	];
	if (surplus.batteryConfigured) {
		balanceParts.push(
			isDe
				? `Batterie ${formatWattsText(surplus.netBatteryW, true)}`
				: `Battery ${formatWattsText(surplus.netBatteryW, false)}`,
		);
	}
	if (surplus.wpConfigured) {
		balanceParts.push(
			isDe
				? `WP-Kompensation ${formatWattsText(surplus.effectiveWpW, true)}`
				: `WP compensation ${formatWattsText(surplus.effectiveWpW, false)}`,
		);
	}
	const balanceNote = isDe
		? `Modellierte Leistungsbilanz (${balanceParts.join(' + ')} = ${formatWattsText(surplus.totalSurplusW, true)}); stellt keine exakte physische Stromherkunft dar.`
		: `Modeled power balance (${balanceParts.join(' + ')} = ${formatWattsText(surplus.totalSurplusW, false)}); does not represent exact physical electricity origin.`;

	let phase: PvCockpitPhase = 'idle';
	let explanation = '';

	if (!enabled) {
		phase = 'disabled';
		explanation = isDe
			? 'PV-Überschusssteuerung ist deaktiviert oder ohne Netz-Datenpunkt konfiguriert.'
			: 'PV surplus management is disabled or missing a grid feed-in datapoint.';
	} else if (state.recoveryRequired) {
		phase = 'recovery_required';
		explanation = isDe
			? `Rücknahme unvollständig (${failedTargets.join(', ') || 'Ziel unbekannt'}): Bitte Regler-Sollwerte prüfen (${state.lastError ?? 'Schreibfehler'}).`
			: `Revert incomplete (${failedTargets.join(', ') || 'unknown target'}): Please verify controller setpoints (${state.lastError ?? 'write error'}).`;
	} else if (sun.status === 'night') {
		phase = 'blocked_night';
		const sunriseStr = formatClockTime(sun.sunriseTs, isDe);
		const sunsetStr = formatClockTime(sun.sunsetTs, isDe);
		explanation = isDe
			? `Nachtsperre aktiv (außerhalb Tageslicht ${sunriseStr}–${sunsetStr} Uhr): Kein PV-Boost.`
			: `Night lock active (outside daylight ${sunriseStr}–${sunsetStr}): Blocking PV boost.`;
	} else if (state.pvIsBoostActive) {
		if (state.pvWaitingForCycleEnd) {
			phase = 'waiting_cycle';
			explanation = isDe
				? `Boost läuft aus: Warte auf Verdichter-Mindestlaufzeit (${formatDurationMmSs(stopRemainingSec)} verbleibend).`
				: `Boost finishing: Waiting for minimum compressor runtime (${formatDurationMmSs(stopRemainingSec)} left).`;
		} else if (state.pvStopTimer) {
			phase = 'waiting_stop';
			explanation = isDe
				? `Boost aktiv – schaltet in ${formatDurationMmSs(stopRemainingSec)} ab (${formatWattsText(surplus.totalSurplusW, true)} ≤ ${formatWattsText(stopW, true)}).`
				: `Boost active – deactivating in ${formatDurationMmSs(stopRemainingSec)} (${formatWattsText(surplus.totalSurplusW, false)} ≤ ${formatWattsText(stopW, false)}).`;
		} else {
			phase = 'active';
			const activeParts: string[] = [];
			if (state.activeBoostWwApplied && boostWwK > 0) {
				activeParts.push(
					isDe
						? `WW +${boostWwK} K → ${targetWwC.toFixed(1)} °C`
						: `DHW +${boostWwK} K → ${targetWwC.toFixed(1)} °C`,
				);
			}
			if (state.activeBoostHzApplied && boostHzK > 0) {
				const hzSign = targetHzK > 0 ? '+' : '';
				activeParts.push(
					isDe
						? `Heizung +${boostHzK} K → ${hzSign}${targetHzK.toFixed(1)} K`
						: `Heating +${boostHzK} K → ${hzSign}${targetHzK.toFixed(1)} K`,
				);
			}
			const detailStr = activeParts.length > 0 ? ` (${activeParts.join(', ')})` : '';
			const partialNote = partialActivation
				? isDe
					? ` [Teilweise aktiv – fehlgeschlagen: ${failedTargets.join(', ')}]`
					: ` [Partially active – failed: ${failedTargets.join(', ')}]`
				: '';
			explanation = isDe
				? `PV-Boost aktiv bei ${formatWattsText(surplus.totalSurplusW, true)} modelliertem Überschuss${detailStr}${partialNote}.`
				: `PV boost active at ${formatWattsText(surplus.totalSurplusW, false)} modeled surplus${detailStr}${partialNote}.`;
		}
	} else if (!surplus.mandatoryFresh) {
		phase = 'blocked_stale';
		explanation = isDe
			? `Boost gesperrt: Pflicht-Sensordaten fehlen, sind fehlerhaft oder veraltet (${surplus.staleReason}).`
			: `Boost blocked: Mandatory sensor telemetry missing, bad quality, or stale (${surplus.staleReason}).`;
	} else if (sun.status === 'cutoff') {
		phase = 'blocked_cutoff';
		const sunsetStr = formatClockTime(sun.sunsetTs, isDe);
		explanation = isDe
			? `Sonnenuntergangs-Sperre aktiv (${sun.bufferMin} min vor ${sunsetStr} Uhr): Kein neuer Start.`
			: `Sunset cutoff active (${sun.bufferMin} min before ${sunsetStr}): Blocking new starts.`;
	} else if (state.pvStartTimer) {
		phase = 'waiting_start';
		explanation = isDe
			? `Boost startet in ${formatDurationMmSs(startRemainingSec)}: ${formatWattsText(surplus.totalSurplusW, true)} modellierter Überschuss (Schwelle ${formatWattsText(startW, true)}).`
			: `Boost starting in ${formatDurationMmSs(startRemainingSec)}: ${formatWattsText(surplus.totalSurplusW, false)} modeled surplus (threshold ${formatWattsText(startW, false)}).`;
	} else if (
		surplus.totalSurplusW >= startW &&
		!hasSufficientRealSurplusForStart(config, surplus.realSurplusW, surplus.effectiveWpW)
	) {
		phase = 'idle';
		explanation = isDe
			? `Start geschützt: Echter Netz-/Batterie-Überschuss ${formatWattsText(surplus.realSurplusW, true)} < ${MIN_REAL_SURPLUS_FOR_START_W} W (WP-Kompensation ${formatWattsText(surplus.effectiveWpW, true)}).`
			: `Start guarded: Real net grid/battery surplus ${formatWattsText(surplus.realSurplusW, false)} < ${MIN_REAL_SURPLUS_FOR_START_W} W (WP compensation ${formatWattsText(surplus.effectiveWpW, false)}).`;
	} else if (surplus.totalSurplusW > 0) {
		phase = 'idle';
		explanation = isDe
			? `Boost wartet: ${formatWattsText(surplus.totalSurplusW, true)} modellierter Überschuss, benötigt werden ${formatWattsText(startW, true)}.`
			: `Boost waiting: ${formatWattsText(surplus.totalSurplusW, false)} modeled surplus, needs ${formatWattsText(startW, false)}.`;
	} else {
		phase = 'idle';
		explanation = isDe
			? `Kein PV-Überschuss (${formatWattsText(surplus.totalSurplusW, true)}): Benötigt werden ${formatWattsText(startW, true)}.`
			: `No PV surplus (${formatWattsText(surplus.totalSurplusW, false)}): Needs ${formatWattsText(startW, false)}.`;
	}

	const priorityVal = asTrimmedString(config.pv_priority) || 'both';

	return {
		enabled,
		phase,
		explanation,
		updatedAt: now,
		surplus: {
			gridNetW: surplus.gridNetW,
			gridImportW: surplus.gridImportW,
			netGridW: surplus.netGridW,
			batteryNetW: surplus.batteryNetW,
			batteryDischargeW: surplus.batteryDischargeW,
			netBatteryW: surplus.netBatteryW,
			wpPowerW: surplus.effectiveWpW,
			pvProductionW: surplus.pvProductionW,
			realSurplusW: surplus.realSurplusW,
			totalSurplusW: surplus.totalSurplusW,
			balanceNote,
		},
		thresholds: {
			startW,
			stopW,
			minRealStartW: MIN_REAL_SURPLUS_FOR_START_W,
			delayStartMin,
			delayStopMin,
		},
		timers: {
			startRemainingSec,
			stopRemainingSec,
			startEndsAt: state.pvStartTimer ? state.pvStartTimerEndsAt : null,
			stopEndsAt: state.pvStopTimer ? state.pvStopTimerEndsAt : null,
		},
		boost: {
			active: state.pvIsBoostActive,
			waitingForCycleEnd: state.pvWaitingForCycleEnd,
			priority: priorityVal,
			wwApplied: state.activeBoostWwApplied,
			hzApplied: state.activeBoostHzApplied,
			wwState: state.wwTargetState,
			hzState: state.hzTargetState,
			partialActivation,
			baseWwC,
			boostWwK,
			targetWwC,
			baseHzK,
			boostHzK,
			targetHzK,
		},
		sensors: {
			mandatoryFresh: surplus.mandatoryFresh,
			staleReason: surplus.staleReason,
			maxAgeSec,
			gridFresh: surplus.gridFresh,
			gridAgeSec: surplus.gridAgeSec,
			batteryConfigured: surplus.batteryConfigured,
			batteryFresh: surplus.batteryFresh,
			wpConfigured: surplus.wpConfigured,
			wpFresh: surplus.wpFresh,
			productionConfigured: surplus.productionConfigured,
			productionFresh: surplus.productionFresh,
			details: surplus.details,
		},
		recovery: {
			required: state.recoveryRequired,
			partialBoost: partialActivation,
			failedTargets,
			since: state.recoverySince,
			lastError: state.lastError,
		},
		sun: {
			cutoffEnabled: config.pv_sunset_cutoff_active === true,
			bufferMin: sun.bufferMin,
			status: sun.status,
			sunriseTs: sun.sunriseTs,
			sunsetTs: sun.sunsetTs,
			cutoffTs: sun.cutoffTs,
		},
	};
}

/**
 * Schreibt den strukturierten PV-Cockpit-Status best-effort in `Information.17_PV_Surplus.pv_status_json`,
 * sobald sich relevante Werte geändert haben. Darf die Regelung niemals durch DB-Fehler blockieren.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 */
async function publishPvStatusSnapshot(adapter: LuxtronikAdapter): Promise<void> {
	const dpStatus = getDpPath('pv_status_json');
	if (!dpStatus) {
		return;
	}
	try {
		const state = getPvState(adapter);
		const snapshot = getPvStatusSnapshot(adapter);
		const { updatedAt: _ignoredTs, ...stablePayload } = snapshot;
		const fingerprint = JSON.stringify(stablePayload);
		if (state.lastStatusJson === fingerprint) {
			return;
		}
		state.lastStatusJson = fingerprint;
		await adapter.setStateChangedAsync(dpStatus, { val: JSON.stringify(snapshot), ack: true });
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`[PV] Non-critical error updating pv_status_json: ${msg}`, 'debug', adapter);
	}
}

/**
 * Validiert ein empfangenes ioBroker-State-Objekt streng nach B02:
 * - `null`/`undefined` → `'deleted'`
 * - `q !== 0` (z. B. `0x40`) → `'bad_quality'`
 * - fehlender/ungültiger `ts <= 0` → `'missing_timestamp'`
 * - Zukunfts-`ts` → `'future_timestamp'`
 * - nicht-endlicher Zahlenwert → `'invalid_number'`
 *
 * @param target - Zu aktualisierender interner Sample-Eintrag.
 * @param oid - Quell-OID des Sensors.
 * @param stateObj - Empfangener ioBroker-State oder `null`/`undefined`.
 * @param transform - Umrechnungsfunktion auf Watt inkl. Vorzeichenlogik.
 */
function applyValidatedSensorUpdate(
	target: InternalSensorSample,
	oid: string,
	stateObj: ioBroker.State | null | undefined,
	transform: (raw: number) => number,
): void {
	const now = Date.now();
	target.source = oid;
	target.receivedAt = now;

	if (stateObj === null || stateObj === undefined) {
		target.value = 0;
		target.valid = false;
		target.quality = 'deleted';
		target.ts = 0;
		target.q = null;
		return;
	}

	const rawQ = stateObj.q;
	target.q = typeof rawQ === 'number' && Number.isFinite(rawQ) ? rawQ : null;

	const rawTs = stateObj.ts;
	const hasValidTs = typeof rawTs === 'number' && Number.isFinite(rawTs) && rawTs > 0;
	target.ts = hasValidTs ? rawTs : 0;

	if (rawQ !== undefined && (typeof rawQ !== 'number' || !Number.isFinite(rawQ) || rawQ !== 0)) {
		target.value = 0;
		target.valid = false;
		target.quality = 'bad_quality';
		return;
	}

	if (!hasValidTs) {
		target.value = 0;
		target.valid = false;
		target.quality = 'missing_timestamp';
		return;
	}

	if (rawTs > now + MAX_FUTURE_TIMESTAMP_SKEW_MS) {
		target.value = 0;
		target.valid = false;
		target.quality = 'future_timestamp';
		return;
	}

	const baseValue = parseConfigFloat(stateObj.val, NaN);
	if (!Number.isFinite(baseValue)) {
		target.value = 0;
		target.valid = false;
		target.quality = 'invalid_number';
		return;
	}

	target.value = transform(baseValue);
	target.valid = true;
	target.quality = 'ok';
}

/**
 * Aktualisiert den instanz-spezifischen Sensor-Cache für eine geänderte oder gelöschte Fremd-ID (B02-Fix).
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param id - Die ID (OID) des geänderten Datenpunkts.
 * @param stateObj - Das neue ioBroker-State-Objekt oder `null`/`undefined` bei Löschung.
 * @returns true, wenn die ID einem konfigurierten PV-Sensor dieser Instanz entspricht.
 */
function updateSensorCache(
	adapter: LuxtronikAdapter,
	id: string,
	stateObj: ioBroker.State | null | undefined,
): boolean {
	const config = adapter.config;
	if (config.pv_active !== true) {
		return false;
	}

	const gridDp = asTrimmedString(config.pv_feed_in_dp);
	const gridImpDp = asTrimmedString(config.pv_grid_import_dp);
	const batActive = config.pv_battery_active === true;
	const batDp = batActive ? asTrimmedString(config.pv_battery_dp) : '';
	const batDisDp = batActive ? asTrimmedString(config.pv_battery_discharge_dp) : '';
	const wpActive = config.pv_wp_power_active === true;
	const wpDp = wpActive ? asTrimmedString(config.pv_wp_power_dp) : '';
	const prodDp = asTrimmedString(config.pv_production_dp);

	const isGridDp = gridDp !== '' && id === gridDp;
	const isGridImportDp = gridImpDp !== '' && id === gridImpDp;
	const isBatteryDp = batDp !== '' && id === batDp;
	const isBatteryDischargeDp = batDisDp !== '' && id === batDisDp;
	const isWpPowerDp = wpDp !== '' && id === wpDp;
	const isProductionDp = prodDp !== '' && id === prodDp;

	if (!isGridDp && !isGridImportDp && !isBatteryDp && !isBatteryDischargeDp && !isWpPowerDp && !isProductionDp) {
		return false;
	}

	const pvState = getPvState(adapter);

	if (isGridDp) {
		applyValidatedSensorUpdate(pvState.gridNetSample, id, stateObj, baseValue => {
			const watts = config.pv_feed_in_unit === 'kW' ? baseValue * 1000 : baseValue;
			return config.pv_feed_in_sign === 'negative' ? -watts : watts;
		});
	}
	if (isGridImportDp) {
		applyValidatedSensorUpdate(pvState.gridImportSample, id, stateObj, baseValue => {
			const watts = config.pv_feed_in_unit === 'kW' ? baseValue * 1000 : baseValue;
			return Math.abs(watts);
		});
	}
	if (isBatteryDp) {
		applyValidatedSensorUpdate(pvState.batteryNetSample, id, stateObj, baseValue => {
			const watts = config.pv_battery_unit === 'kW' ? baseValue * 1000 : baseValue;
			return config.pv_battery_sign === 'negative' ? -watts : watts;
		});
	}
	if (isBatteryDischargeDp) {
		applyValidatedSensorUpdate(pvState.batteryDischargeSample, id, stateObj, baseValue => {
			const watts = config.pv_battery_unit === 'kW' ? baseValue * 1000 : baseValue;
			return Math.abs(watts);
		});
	}
	if (isWpPowerDp) {
		applyValidatedSensorUpdate(pvState.wpPowerSample, id, stateObj, baseValue => {
			const watts = config.pv_wp_power_unit === 'kW' ? baseValue * 1000 : baseValue;
			return watts > 0 ? watts : 0;
		});
	}
	if (isProductionDp) {
		applyValidatedSensorUpdate(pvState.pvProductionSample, id, stateObj, baseValue => {
			const watts = config.pv_production_unit === 'kW' ? baseValue * 1000 : baseValue;
			return watts > 0 ? watts : 0;
		});
	}

	return true;
}

/**
 * Bewertet die aktuellen zwischengespeicherten PV-Sensordaten gegen Start-/Stopp-Schwellen,
 * Sensorqualität/-frische (B02) und Nachtsperre.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 */
function processSurplusThresholds(adapter: LuxtronikAdapter): void {
	const state = getPvState(adapter);
	if (state.shuttingDown) {
		return;
	}

	const config = adapter.config;
	const now = Date.now();
	const sunBlock = getSunBlockDetails(adapter, true).status;

	// Nacht-Notaus: Zwischen Sonnenuntergang und Sonnenaufgang keine Starts und hängende Boosts sauber beenden
	if (sunBlock === 'night') {
		if (state.pvStartTimer) {
			clearStartTimer(adapter, state);
			writeLog('[PV] Cancelled pending PV start timer due to night lock.', 'debug', adapter);
		}
		if (state.pvIsBoostActive && !state.deactivatingPromise) {
			clearStopTimer(adapter, state);
			writeLog(
				'[PV] Night emergency stop: Deactivating lingering PV boost outside daylight hours.',
				'warn',
				adapter,
			);
			void deactivateBoost(adapter).catch(() => undefined);
		}
		syncFreshnessWatchdog(adapter);
		void publishPvStatusSnapshot(adapter);
		return;
	}

	const { realSurplusW, totalSurplusW, effectiveWpW, mandatoryFresh, staleReason } = computeSurplus(
		state,
		config,
		now,
	);
	const thresholdStart = parseConfigFloat(config.pv_threshold_start, 2000);
	const thresholdStop = parseConfigFloat(config.pv_threshold_stop, 0);
	const delayStartMin = Math.max(0, parseConfigFloat(config.pv_delay_start, 5));
	const delayStopMin = Math.max(0, parseConfigFloat(config.pv_delay_stop, 10));
	const delayStartMs = delayStartMin * 60000;
	const delayStopMs = delayStopMin * 60000;

	// B02-Fix: Fehlende, gelöschte, fehlerhafte (q != 0) oder veraltete Pflicht-Sensordaten brechen Start-Timer SOFORT ab
	if (!mandatoryFresh) {
		if (state.pvStartTimer) {
			clearStartTimer(adapter, state);
			writeLog(`[PV] Start timer cancelled immediately: ${staleReason}.`, 'warn', adapter);
		} else if (now - state.lastStaleWarnTs > 60000) {
			state.lastStaleWarnTs = now;
			writeLog(`[PV] Blocking PV boost evaluation: ${staleReason}.`, 'debug', adapter);
		}

		if (state.pvIsBoostActive && !state.pvStopTimer && !state.pvWaitingForCycleEnd && !state.deactivatingPromise) {
			writeLog(
				`[PV] Mandatory PV telemetry unavailable/invalid/stale (${staleReason}). Starting ${delayStopMin} min deactivation timer.`,
				'warn',
				adapter,
			);
			state.pvStopTimerEndsAt = now + delayStopMs;
			state.pvStopTimer = adapter.setTimeout(() => {
				void initiateDeactivation(adapter);
			}, delayStopMs);
		}
		syncFreshnessWatchdog(adapter);
		void publishPvStatusSnapshot(adapter);
		return;
	}

	if (totalSurplusW >= thresholdStart) {
		if (state.pvStopTimer) {
			clearStopTimer(adapter, state);
			writeLog(
				`[PV] Surplus restored (${totalSurplusW} W >= ${thresholdStart} W). Stop timer cancelled.`,
				'info',
				adapter,
			);
		}
		state.pvWaitingForCycleEnd = false;

		if (!state.pvIsBoostActive) {
			if (sunBlock === 'cutoff') {
				clearStartTimer(adapter, state);
				syncFreshnessWatchdog(adapter);
				void publishPvStatusSnapshot(adapter);
				return;
			}

			if (!hasSufficientRealSurplusForStart(config, realSurplusW, effectiveWpW)) {
				if (state.pvStartTimer) {
					clearStartTimer(adapter, state);
					writeLog(
						`[PV] Start timer cancelled: Real net surplus (${realSurplusW} W) < ${MIN_REAL_SURPLUS_FOR_START_W} W while WP power compensation (${Math.round(effectiveWpW)} W) is active.`,
						'debug',
						adapter,
					);
				}
				syncFreshnessWatchdog(adapter);
				void publishPvStatusSnapshot(adapter);
				return;
			}

			if (!state.pvStartTimer) {
				writeLog(
					`[PV] Modeled surplus of ${totalSurplusW} W (net grid+battery: ${realSurplusW} W, WP comp: ${Math.round(effectiveWpW)} W) exceeds start threshold (${thresholdStart} W). Starting ${delayStartMin} min activation timer.`,
					'info',
					adapter,
				);
				state.pvStartTimerEndsAt = now + delayStartMs;
				state.pvStartTimer = adapter.setTimeout(() => {
					void activateBoost(adapter);
				}, delayStartMs);
			}
		} else {
			void evaluatePvBoost(adapter).catch(() => undefined);
		}
	} else if (totalSurplusW <= thresholdStop) {
		if (state.pvStartTimer) {
			clearStartTimer(adapter, state);
			writeLog(
				`[PV] Modeled surplus dropped to ${totalSurplusW} W (<= ${thresholdStop} W). Start timer cancelled.`,
				'debug',
				adapter,
			);
		}

		if (state.pvIsBoostActive && !state.pvStopTimer && !state.pvWaitingForCycleEnd && !state.deactivatingPromise) {
			writeLog(
				`[PV] Modeled surplus dropped to ${totalSurplusW} W (<= stop threshold ${thresholdStop} W). Starting ${delayStopMin} min deactivation timer.`,
				'info',
				adapter,
			);
			state.pvStopTimerEndsAt = now + delayStopMs;
			state.pvStopTimer = adapter.setTimeout(() => {
				void initiateDeactivation(adapter);
			}, delayStopMs);
		}
	} else {
		// Grauzone (zwischen thresholdStop und thresholdStart): Start-Timer abbrechen, Stop-Timer weiterlaufen lassen
		if (state.pvStartTimer) {
			clearStartTimer(adapter, state);
			writeLog(
				`[PV] Modeled surplus ${totalSurplusW} W is below start threshold. Start timer cancelled.`,
				'debug',
				adapter,
			);
		}
		if (state.pvIsBoostActive) {
			void evaluatePvBoost(adapter).catch(() => undefined);
		}
	}

	syncFreshnessWatchdog(adapter);
	void publishPvStatusSnapshot(adapter);
}

/**
 * Ermittelt die tatsächliche laufende Verdichter-Zeit in Minuten (statt nur die letzte Modus-Änderung).
 * Bevorzugt `Time_WPein_akt` aus dem Regler, gefolgt vom Einschaltzeitpunkt von `VD1out`.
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
	const vd1Str = hasVd1 ? String(vd1State.val).trim().toLowerCase() : '';
	const vd1Active = hasVd1
		? vd1State.val === true || vd1State.val === 1 || vd1Str === 'true' || vd1Str === '1' || vd1Str === 'ein'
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
 * Hält teilweise angewendete WW-/Heizungs-Boosts und fehlgeschlagene Rücknahmen getrennt sichtbar.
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
	if (state.shuttingDown) {
		return;
	}

	const config = adapter.config;
	const priority = asTrimmedString(config.pv_priority) || 'both';

	const boostWwAmount = Math.max(0, parseConfigFloat(config.pv_boost_ww, 0));
	const boostHzAmount = Math.max(0, parseConfigFloat(config.pv_boost_hz, 0));

	const wwDone = state.activeBoostWwApplied || boostWwAmount <= 0;
	const hzDone = state.activeBoostHzApplied || boostHzAmount <= 0;
	if (!forceReapply && wwDone && hzDone) {
		return;
	}

	const [wwIstState, rlIstState, rlSollState, hzHystState, hzLimitState, mittelTempState, threshLimitState] =
		await Promise.all([
			adapter.getStateAsync(getDpPath('Warmwassertemperatur_Ist')),
			adapter.getStateAsync(getDpPath('temperature_return')),
			adapter.getStateAsync(getDpPath('temperature_target_return')),
			adapter.getStateAsync(getDpPath('returnTemperatureHysteresis')),
			adapter.getStateAsync(getDpPath('heatingLimit')),
			adapter.getStateAsync(getDpPath('Mitteltemperatur')),
			adapter.getStateAsync(getDpPath('thresholdHeatingLimit')),
		]);

	if (state.shuttingDown) {
		return;
	}

	const wwIst = readFiniteStateNumber(wwIstState);
	const rlIst = readFiniteStateNumber(rlIstState);
	const rlSoll = readFiniteStateNumber(rlSollState);
	const hzHyst = readFiniteStateNumber(hzHystState) ?? 1.5;
	const mittelTemp = readFiniteStateNumber(mittelTempState);
	const threshLimit = readFiniteStateNumber(threshLimitState);

	const hzLimitStr =
		hzLimitState?.val !== null && hzLimitState?.val !== undefined
			? String(hzLimitState.val).trim().toLowerCase()
			: '';
	const isHeatingLimitEnabled =
		hzLimitState?.val === 1 || hzLimitState?.val === true || hzLimitStr === '1' || hzLimitStr === 'true';
	const heatingBlockedByLimit =
		isHeatingLimitEnabled && mittelTemp !== null && threshLimit !== null && mittelTemp >= threshLimit;

	const usesModbusWw = Boolean(
		config.modbus_active === true && adapter.modbusManager?.isAvailable && config.sync_modbus_holding_5 === true,
	);
	const usesModbusHz = Boolean(
		config.modbus_active === true && adapter.modbusManager?.isAvailable && config.sync_modbus_holding_23 === true,
	);
	const isShiHeatingOffset = Boolean(usesModbusHz && adapter.modbusManager?.protocolVersion === 'shi');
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

	if (priority === 'ww' || priority === 'hotwater') {
		shouldBoostWw = true;
		if (isWwFull || state.activeBoostHzApplied) {
			shouldBoostHz = true;
		}
	} else if (priority === 'hz' || priority === 'heating') {
		shouldBoostHz = true;
		if (isHzFull || state.activeBoostWwApplied) {
			shouldBoostWw = true;
		}
	} else {
		shouldBoostWw = true;
		shouldBoostHz = true;
	}

	let writeError: Error | null = null;
	const isSim = isSimulationMode(adapter);

	// 1. Warmwasser-Sollwert anwenden oder zurücksetzen
	if (shouldBoostWw && boostWwAmount > 0 && clampedWwTarget !== null) {
		if (!state.activeBoostWwApplied || forceReapply) {
			try {
				await adapter.syncConfigValue('temperature_hot_water_target', clampedWwTarget);
				state.wwTargetState = 'applied';
				if (!state.activeBoostWwApplied) {
					state.activeBoostWwApplied = true;
					writeLog(
						`[PV] Priority logic: Applying Hot Water boost (+${boostWwAmount}K -> ${clampedWwTarget}°C).`,
						'info',
						adapter,
					);
					void recordDecision(adapter, {
						rule: 'PV',
						outcome: isSim ? 'simulated' : 'applied',
						channel: isSim ? 'simulation' : usesModbusWw ? 'modbus' : 'tcp',
						target: 'temperature_hot_water_target',
						requestedValue: clampedWwTarget,
						confirmedValue: isSim ? null : clampedWwTarget,
						summary:
							config.language === 'de'
								? `${isSim ? 'Würde Warmwasser' : 'Warmwasser'} durch PV-Boost auf ${clampedWwTarget} °C erhöhen (+${boostWwAmount} K).`
								: `${isSim ? 'Would raise hot water' : 'Raised hot water'} via PV boost to ${clampedWwTarget} °C (+${boostWwAmount} K).`,
						metrics: { wwIst, baseWwC: state.originalWw, boostWwK: boostWwAmount },
					});
				}
			} catch (err: unknown) {
				const errObj = err instanceof Error ? err : new Error(String(err));
				state.wwTargetState = 'apply_failed';
				state.lastError = errObj.message;
				writeError = writeError ?? errObj;
				writeLog(`[PV] Failed to apply Hot Water boost: ${errObj.message}`, 'error', adapter);
			}
		}
	} else if (
		(state.activeBoostWwApplied || state.wwTargetState === 'revert_failed' || forceReapply) &&
		state.originalWw !== null
	) {
		try {
			await adapter.syncConfigValue('temperature_hot_water_target', state.originalWw);
			state.wwTargetState = 'inactive';
			if (state.activeBoostWwApplied) {
				state.activeBoostWwApplied = false;
				writeLog('[PV] Priority logic: Target reached. Revoking Hot Water boost.', 'info', adapter);
			}
		} catch (err: unknown) {
			const errObj = err instanceof Error ? err : new Error(String(err));
			state.wwTargetState = 'revert_failed';
			state.recoveryRequired = true;
			state.recoverySince = state.recoverySince ?? Date.now();
			state.lastError = errObj.message;
			writeError = writeError ?? errObj;
			writeLog(`[PV] Failed to revoke Hot Water boost: ${errObj.message}`, 'error', adapter);
		}
	}

	// 2. Heizungs-Offset anwenden oder zurücksetzen
	if (shouldBoostHz && boostHzAmount > 0 && clampedHzTarget !== null) {
		if (!state.activeBoostHzApplied || forceReapply) {
			if (adapter.forcedHeatingBoostActive) {
				writeLog(
					'[PV] Priority logic: Skipping Heating boost because cycle optimization / forced heating is currently active.',
					'debug',
					adapter,
				);
			} else {
				try {
					await adapter.syncConfigValue('heating_temperature', clampedHzTarget);
					state.hzTargetState = 'applied';
					if (!state.activeBoostHzApplied) {
						state.activeBoostHzApplied = true;
						writeLog(
							`[PV] Priority logic: Applying Heating boost (+${boostHzAmount}K -> ${clampedHzTarget}K).`,
							'info',
							adapter,
						);
						void recordDecision(adapter, {
							rule: 'PV',
							outcome: isSim ? 'simulated' : 'applied',
							channel: isSim ? 'simulation' : usesModbusHz ? 'modbus' : 'tcp',
							target: 'heating_temperature',
							requestedValue: clampedHzTarget,
							confirmedValue: isSim ? null : clampedHzTarget,
							summary:
								config.language === 'de'
									? `${isSim ? 'Würde Heizungs-Offset' : 'Heizungs-Offset'} durch PV-Boost auf ${clampedHzTarget} K anheben (+${boostHzAmount} K).`
									: `${isSim ? 'Would raise heating offset' : 'Raised heating offset'} via PV boost to ${clampedHzTarget} K (+${boostHzAmount} K).`,
							metrics: { rlIst, rlSoll, baseHzK: state.originalHz, boostHzK: boostHzAmount },
						});
					}
				} catch (err: unknown) {
					const errObj = err instanceof Error ? err : new Error(String(err));
					state.hzTargetState = 'apply_failed';
					state.lastError = errObj.message;
					writeError = writeError ?? errObj;
					writeLog(`[PV] Failed to apply Heating boost: ${errObj.message}`, 'error', adapter);
				}
			}
		}
	} else if (
		(state.activeBoostHzApplied || state.hzTargetState === 'revert_failed' || forceReapply) &&
		state.originalHz !== null
	) {
		if (!adapter.forcedHeatingBoostActive) {
			try {
				await adapter.syncConfigValue('heating_temperature', state.originalHz);
				state.hzTargetState = 'inactive';
				if (state.activeBoostHzApplied) {
					state.activeBoostHzApplied = false;
					writeLog('[PV] Priority logic: Target reached. Revoking Heating boost.', 'info', adapter);
				}
			} catch (err: unknown) {
				const errObj = err instanceof Error ? err : new Error(String(err));
				state.hzTargetState = 'revert_failed';
				state.recoveryRequired = true;
				state.recoverySince = state.recoverySince ?? Date.now();
				state.lastError = errObj.message;
				writeError = writeError ?? errObj;
				writeLog(`[PV] Failed to revoke Heating boost: ${errObj.message}`, 'error', adapter);
			}
		} else if (state.activeBoostHzApplied) {
			state.activeBoostHzApplied = false;
			state.hzTargetState = 'inactive';
			writeLog('[PV] Priority logic: Target reached. Revoking Heating boost.', 'info', adapter);
		}
	}

	if (state.wwTargetState !== 'revert_failed' && state.hzTargetState !== 'revert_failed') {
		state.recoveryRequired = false;
		state.recoverySince = null;
	}
	if (!writeError && state.wwTargetState !== 'apply_failed' && state.hzTargetState !== 'apply_failed') {
		state.lastError = null;
	}

	await publishPvStatusSnapshot(adapter);

	if (writeError) {
		throw writeError;
	}
}

// =========================================================
// MAIN LOGIC & SHUTDOWN CONTROL
// =========================================================

/**
 * Sperrt neue PV-Auswertungen, Start-/Stopp-Timer und Watchdogs beim Adapter-Shutdown.
 *
 * @param adapter - Die beendete Adapter-Instanz.
 */
export function preparePvShutdown(adapter: LuxtronikAdapter): void {
	const state = pvStates.get(adapter);
	if (!state) {
		return;
	}
	state.shuttingDown = true;
	clearStartTimer(adapter, state);
	clearStopTimer(adapter, state);
	stopFreshnessWatchdog(adapter);

	if (state.pendingEvalDeferred) {
		state.pendingEvalDeferred.resolve();
		state.pendingEvalDeferred = null;
		state.pendingForceReapply = false;
	}
}

/**
 * Hebt eine vorherige PV-Shutdown-Sperre beim Neustart wieder auf.
 *
 * @param adapter - Die startende Adapter-Instanz.
 */
export function resetPvShutdownState(adapter: LuxtronikAdapter): void {
	const state = pvStates.get(adapter);
	if (state) {
		state.shuttingDown = false;
	}
}

/**
 * Initialisiert die PV-Überwachung für diese Adapter-Instanz, abonniert Fremd-Datenpunkte
 * und lädt alle Initialwerte gesammelt vor der ersten Schwellenauswertung.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 */
export async function initPvManagement(adapter: LuxtronikAdapter): Promise<void> {
	const state = getPvState(adapter);
	state.shuttingDown = false;
	clearStartTimer(adapter, state);
	clearStopTimer(adapter, state);
	stopFreshnessWatchdog(adapter);

	if (state.pendingEvalDeferred) {
		state.pendingEvalDeferred.resolve();
		state.pendingEvalDeferred = null;
		state.pendingForceReapply = false;
	}

	const config = adapter.config;
	const gridDp = asTrimmedString(config.pv_feed_in_dp);
	if (config.pv_active !== true || gridDp === '') {
		writeLog('[PV] PV surplus management is disabled or no valid datapoint provided.', 'debug', adapter);
		await publishPvStatusSnapshot(adapter);
		return;
	}

	state.systemLatitude = null;
	state.systemLongitude = null;
	state.sunsetBlockLoggedDate = '';
	state.lastStaleWarnTs = 0;
	state.lastStatusJson = '';

	if (config.pv_sunset_cutoff_active === true) {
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
				const sunriseStr = formatClockTime(sunriseTs, true);
				const sunsetStr = formatClockTime(sunsetTs, true);
				const bufferMin = parseConfigFloat(config.pv_sunset_buffer, 60);
				writeLog(
					`[PV] Sunset cutoff & night lock enabled (${bufferMin} min before sunset). System coordinates loaded (${lat}, ${lon}, today's daylight: ${sunriseStr}–${sunsetStr}).`,
					'info',
					adapter,
				);
			} else {
				writeLog(
					'[PV] Sunset cutoff is enabled, but no valid latitude/longitude found in system.config. Feature paused.',
					'warn',
					adapter,
				);
			}
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : String(err);
			writeLog(`[PV] Failed to read coordinates from system.config: ${msg}`, 'warn', adapter);
		}
	}

	try {
		state.gridNetSample = createEmptySample();
		state.gridImportSample = createEmptySample();
		state.batteryNetSample = createEmptySample();
		state.batteryDischargeSample = createEmptySample();
		state.wpPowerSample = createEmptySample();
		state.pvProductionSample = createEmptySample();
		state.pvIsBoostActive = false;
		state.pvWaitingForCycleEnd = false;
		state.activeBoostWwApplied = false;
		state.activeBoostHzApplied = false;
		state.wwTargetState = 'inactive';
		state.hzTargetState = 'inactive';
		state.recoveryRequired = false;
		state.recoverySince = null;
		state.lastError = null;
		state.isEvaluatingPv = false;
		state.inFlightEvalPromise = null;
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
				adapter,
			);
			try {
				await adapter.syncConfigValue('temperature_hot_water_target', defaultWw);
				state.wwTargetState = 'inactive';
			} catch (recErr: unknown) {
				recoveryComplete = false;
				const msg = recErr instanceof Error ? recErr.message : String(recErr);
				state.wwTargetState = 'revert_failed';
				state.recoveryRequired = true;
				state.recoverySince = state.recoverySince ?? Date.now();
				state.lastError = msg;
				writeLog(`[PV] Failed to restore hot water baseline after restart: ${msg}`, 'error', adapter);
			}
			try {
				await adapter.syncConfigValue('heating_temperature', defaultHz);
				state.hzTargetState = 'inactive';
			} catch (recErr: unknown) {
				recoveryComplete = false;
				const msg = recErr instanceof Error ? recErr.message : String(recErr);
				state.hzTargetState = 'revert_failed';
				state.recoveryRequired = true;
				state.recoverySince = state.recoverySince ?? Date.now();
				state.lastError = state.lastError ?? msg;
				writeLog(`[PV] Failed to restore heating offset baseline after restart: ${msg}`, 'error', adapter);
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

		await adapter.subscribeForeignStatesAsync(gridDp);
		sensorIdsToSeed.push(gridDp);
		writeLog(`[PV] Initialized PV management. Subscribed to grid feed-in: ${gridDp}`, 'info', adapter);

		const gridImpDp = asTrimmedString(config.pv_grid_import_dp);
		if (gridImpDp !== '') {
			await adapter.subscribeForeignStatesAsync(gridImpDp);
			sensorIdsToSeed.push(gridImpDp);
			writeLog(`[PV] Subscribed to separate grid import datapoint: ${gridImpDp}`, 'info', adapter);
		}

		const batDp = config.pv_battery_active === true ? asTrimmedString(config.pv_battery_dp) : '';
		if (batDp !== '') {
			await adapter.subscribeForeignStatesAsync(batDp);
			sensorIdsToSeed.push(batDp);
			writeLog(`[PV] Battery prioritization active. Subscribed to battery datapoint: ${batDp}`, 'info', adapter);
		}

		const batDisDp = config.pv_battery_active === true ? asTrimmedString(config.pv_battery_discharge_dp) : '';
		if (batDisDp !== '') {
			await adapter.subscribeForeignStatesAsync(batDisDp);
			sensorIdsToSeed.push(batDisDp);
			writeLog(`[PV] Subscribed to separate battery discharge datapoint: ${batDisDp}`, 'info', adapter);
		}

		const wpDp = config.pv_wp_power_active === true ? asTrimmedString(config.pv_wp_power_dp) : '';
		if (wpDp !== '') {
			await adapter.subscribeForeignStatesAsync(wpDp);
			sensorIdsToSeed.push(wpDp);
			writeLog(
				`[PV] Heat pump power compensation active. Subscribed to WP power datapoint: ${wpDp}`,
				'info',
				adapter,
			);
		}

		const prodDp = asTrimmedString(config.pv_production_dp);
		if (prodDp !== '') {
			await adapter.subscribeForeignStatesAsync(prodDp);
			sensorIdsToSeed.push(prodDp);
			writeLog(`[PV] Subscribed to optional PV generation datapoint (display only): ${prodDp}`, 'info', adapter);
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

		if (seededAny && !state.shuttingDown) {
			processSurplusThresholds(adapter);
		} else {
			await publishPvStatusSnapshot(adapter);
		}
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`[PV] Error initializing PV management: ${msg}`, 'error', adapter);
	}
}

/**
 * Wird bei jeder Änderung oder Löschung (`null`/`undefined`) eines Foreign-States aufgerufen (B02-Fix).
 * Berechnet die modellierte Netto-Bilanz aus Netz + Batterie + WP-Kompensation.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param id - Die ID (OID) des geänderten Datenpunkts.
 * @param state - Das neue ioBroker-State-Objekt oder `null`/`undefined` bei Löschung.
 */
export function handlePvFeedInChange(
	adapter: LuxtronikAdapter,
	id: string,
	state: ioBroker.State | null | undefined,
): void {
	const pvState = getPvState(adapter);
	if (pvState.shuttingDown) {
		return;
	}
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
	state.pvStartTimerEndsAt = null;
	if (state.shuttingDown || state.pvIsBoostActive) {
		syncFreshnessWatchdog(adapter);
		await publishPvStatusSnapshot(adapter);
		return;
	}

	const config = adapter.config;

	// 1. Blockade durch Nachtsperre oder Sonnenuntergangs-Cutoff
	const sunBlock = getSunBlockDetails(adapter, true).status;
	if (sunBlock !== 'none') {
		writeLog(
			`[PV] Activation aborted: ${sunBlock === 'night' ? 'Night lock' : 'Sunset cutoff'} active.`,
			'info',
			adapter,
		);
		void recordDecision(adapter, {
			rule: 'PV',
			outcome: 'blocked',
			channel: 'none',
			summary:
				config.language === 'de'
					? `PV-Boost verhindert: ${sunBlock === 'night' ? 'Nachtsperre aktiv' : 'Sonnenuntergangs-Sperre aktiv'}.`
					: `PV boost blocked: ${sunBlock === 'night' ? 'Night lock active' : 'Sunset cutoff active'}.`,
			reason: sunBlock,
		});
		syncFreshnessWatchdog(adapter);
		await publishPvStatusSnapshot(adapter);
		return;
	}

	const thresholdStart = parseConfigFloat(config.pv_threshold_start, 2000);
	const { realSurplusW, totalSurplusW, effectiveWpW, mandatoryFresh, staleReason } = computeSurplus(state, config);

	// 2. Blockade durch ungültige, gelöschte oder veraltete Pflicht-Sensordaten (B02)
	if (!mandatoryFresh) {
		writeLog(`[PV] Activation aborted: ${staleReason}.`, 'warn', adapter);
		void recordDecision(adapter, {
			rule: 'PV',
			outcome: 'blocked',
			channel: 'none',
			summary:
				config.language === 'de'
					? `PV-Boost verhindert: Pflicht-Sensordaten fehlen, sind fehlerhaft oder veraltet (${staleReason}).`
					: `PV boost blocked: Mandatory sensor telemetry missing, bad quality, or stale (${staleReason}).`,
			reason: staleReason,
		});
		syncFreshnessWatchdog(adapter);
		await publishPvStatusSnapshot(adapter);
		return;
	}

	if (totalSurplusW < thresholdStart) {
		writeLog(
			`[PV] Activation aborted: Current modeled surplus (${totalSurplusW} W) is below start threshold (${thresholdStart} W).`,
			'info',
			adapter,
		);
		syncFreshnessWatchdog(adapter);
		await publishPvStatusSnapshot(adapter);
		return;
	}

	// 3. Blockade durch 100-W-Startschutz (kein realer Überschuss ohne WP-Kompensation)
	if (!hasSufficientRealSurplusForStart(config, realSurplusW, effectiveWpW)) {
		writeLog(
			`[PV] Activation aborted: Real net surplus (${realSurplusW} W) < ${MIN_REAL_SURPLUS_FOR_START_W} W while WP power compensation (${Math.round(effectiveWpW)} W) is active.`,
			'info',
			adapter,
		);
		void recordDecision(adapter, {
			rule: 'PV',
			outcome: 'blocked',
			channel: 'none',
			summary:
				config.language === 'de'
					? `PV-Boost verhindert: Echter Netto-Überschuss (${realSurplusW} W) unter ${MIN_REAL_SURPLUS_FOR_START_W} W (WP-Kompensation ${Math.round(effectiveWpW)} W).`
					: `PV boost blocked: Real net surplus (${realSurplusW} W) below ${MIN_REAL_SURPLUS_FOR_START_W} W (WP compensation ${Math.round(effectiveWpW)} W).`,
			metrics: { realSurplusW, totalSurplusW, effectiveWpW: Math.round(effectiveWpW) },
			reason: 'min_real_surplus_guard',
		});
		syncFreshnessWatchdog(adapter);
		await publishPvStatusSnapshot(adapter);
		return;
	}

	const boostWwAmount = Math.max(0, parseConfigFloat(config.pv_boost_ww, 0));
	const boostHzAmount = Math.max(0, parseConfigFloat(config.pv_boost_hz, 0));
	if (boostWwAmount <= 0 && boostHzAmount <= 0) {
		writeLog(
			'[PV] Activation skipped: Both hot water and heating boost amounts are configured to 0 K.',
			'debug',
			adapter,
		);
		syncFreshnessWatchdog(adapter);
		await publishPvStatusSnapshot(adapter);
		return;
	}

	try {
		state.originalWw = parseConfigFloat(config.sync_warmwater_target_temperature, 54);
		state.originalHz = parseConfigFloat(config.sync_heating_temperature, 0);

		state.pvIsBoostActive = true;
		state.pvWaitingForCycleEnd = false;
		state.activeBoostWwApplied = false;
		state.activeBoostHzApplied = false;
		state.wwTargetState = 'inactive';
		state.hzTargetState = 'inactive';

		writeLog(
			`[PV] Timer finished. Activating boost logic with clean config base (WW: ${state.originalWw}°C, Hz: ${state.originalHz}K)...`,
			'info',
			adapter,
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
			writeLog(`[PV] Activation failed (hardware write not confirmed): ${msg}`, 'error', adapter);
			syncFreshnessWatchdog(adapter);
			await publishPvStatusSnapshot(adapter);
			return;
		}

		if (evalError) {
			writeLog(
				`[PV] Partial activation: At least one boost setpoint was applied, but another failed (${evalError.message}).`,
				'warn',
				adapter,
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
		writeLog(`[PV] Error activating boost: ${msg}`, 'error', adapter);
	} finally {
		syncFreshnessWatchdog(adapter);
		await publishPvStatusSnapshot(adapter);
	}
}

/**
 * Evaluiert fortlaufend die Prioritäten und gibt das sekundäre Ziel frei, sobald das primäre Ziel erreicht ist.
 * Parallele Aufrufe werden sauber serialisiert und erhalten ein Promise auf den tatsächlich ausstehenden
 * Folgedurchlauf (inkl. Weiterreichung von Erfolg oder Schreibfehler).
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param forceReapply - Erzwingt das erneute Schreiben der PV-Sollwerte (z. B. nach einem Leerlauf-Reset).
 */
export async function evaluatePvBoost(adapter: LuxtronikAdapter, forceReapply = false): Promise<void> {
	const state = getPvState(adapter);
	if (state.shuttingDown || !state.pvIsBoostActive || state.pvWaitingForCycleEnd) {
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
	const evalOutcome: { firstRunError: Error | null } = { firstRunError: null };
	let isFirstRun = true;
	let currentDeferred: DeferredPromise | null = null;
	let currentForceReapply = forceReapply;

	const evalLoop = (async (): Promise<void> => {
		try {
			while (true) {
				let runError: Error | null = null;
				try {
					if (!state.shuttingDown && state.pvIsBoostActive && !state.pvWaitingForCycleEnd) {
						await runSinglePvEvaluation(adapter, state, currentForceReapply);
					}
				} catch (err: unknown) {
					runError =
						err instanceof Error
							? err
							: new Error(typeof err === 'string' ? err : 'Unexpected PV evaluation error');
				}

				if (isFirstRun) {
					evalOutcome.firstRunError = runError;
					isFirstRun = false;
				} else if (currentDeferred) {
					if (runError) {
						currentDeferred.reject(runError);
					} else {
						currentDeferred.resolve();
					}
				}

				if (!state.shuttingDown && state.pendingEvalDeferred) {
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
	})();

	state.inFlightEvalPromise = evalLoop;
	try {
		await evalLoop;
	} finally {
		if (state.inFlightEvalPromise === evalLoop) {
			state.inFlightEvalPromise = null;
		}
	}

	if (evalOutcome.firstRunError instanceof Error) {
		throw evalOutcome.firstRunError;
	}
}

/**
 * Setzt die Werte auf die Konfigurations-Standards zurück.
 * Hält fehlgeschlagene Rücknahmen separat je Ziel (`wwTargetState` / `hzTargetState`) und im `recovery`-Status sichtbar.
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

			writeLog(
				`[PV] Reverting values to original base targets (WW: ${targetWw}°C, Hz: ${targetHz}K).`,
				'info',
				adapter,
			);

			let firstError: Error | null = null;

			try {
				await adapter.syncConfigValue('temperature_hot_water_target', targetWw);
				state.activeBoostWwApplied = false;
				state.wwTargetState = 'inactive';
			} catch (err: unknown) {
				const errObj = err instanceof Error ? err : new Error(String(err));
				firstError = firstError ?? errObj;
				state.wwTargetState = 'revert_failed';
				state.recoveryRequired = true;
				state.recoverySince = state.recoverySince ?? Date.now();
				state.lastError = errObj.message;
				writeLog(
					`[PV] Failed to revert hot water target to ${targetWw}°C: ${errObj.message}`,
					'error',
					adapter,
				);
			}

			if (!adapter.forcedHeatingBoostActive) {
				try {
					await adapter.syncConfigValue('heating_temperature', targetHz);
					state.activeBoostHzApplied = false;
					state.hzTargetState = 'inactive';
				} catch (err: unknown) {
					const errObj = err instanceof Error ? err : new Error(String(err));
					firstError = firstError ?? errObj;
					state.hzTargetState = 'revert_failed';
					state.recoveryRequired = true;
					state.recoverySince = state.recoverySince ?? Date.now();
					state.lastError = state.lastError ?? errObj.message;
					writeLog(
						`[PV] Failed to revert heating offset to ${targetHz}K: ${errObj.message}`,
						'error',
						adapter,
					);
				}
			} else {
				state.activeBoostHzApplied = false;
				state.hzTargetState = 'inactive';
			}

			if (firstError) {
				state.pvWaitingForCycleEnd = false;
				throw firstError;
			}

			state.pvIsBoostActive = false;
			state.pvWaitingForCycleEnd = false;
			state.activeBoostWwApplied = false;
			state.activeBoostHzApplied = false;
			state.wwTargetState = 'inactive';
			state.hzTargetState = 'inactive';
			state.recoveryRequired = false;
			state.recoverySince = null;
			state.lastError = null;
			state.originalWw = null;
			state.originalHz = null;
			clearStopTimer(adapter, state);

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
			writeLog(`[PV] Error deactivating boost: ${msg}`, 'error', adapter);
			throw err instanceof Error ? err : new Error(msg);
		}
	})();

	run = work.finally(() => {
		if (state.deactivatingPromise === run) {
			state.deactivatingPromise = null;
		}
		syncFreshnessWatchdog(adapter);
		void publishPvStatusSnapshot(adapter);
	});

	state.deactivatingPromise = run;
	return run;
}

/**
 * Startet den Abbruch nach Ablauf der Ausschaltverzögerung.
 * Setzt inaktive Betriebsarten sofort zurück und prüft für die aktive Betriebsart
 * die tatsächliche Verdichterlaufzeit (`Time_WPein_akt` / `VD1out`) statt nur `WP_BZ_akt.lc`.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 */
async function initiateDeactivation(adapter: LuxtronikAdapter): Promise<void> {
	const state = getPvState(adapter);
	state.pvStopTimer = undefined;
	state.pvStopTimerEndsAt = null;
	if (state.shuttingDown || !state.pvIsBoostActive) {
		syncFreshnessWatchdog(adapter);
		await publishPvStatusSnapshot(adapter);
		return;
	}

	const config = adapter.config;
	const targetWw = parseConfigFloat(config.sync_warmwater_target_temperature, 54);
	const targetHz = parseConfigFloat(config.sync_heating_temperature, 0);

	writeLog('[PV] Deactivation timer finished.', 'info', adapter);

	if (config.pv_finish_cycle === true) {
		try {
			const bzPath = getDpPath('WP_BZ_akt');
			const [bzState, compressorInfo] = await Promise.all([
				bzPath ? adapter.getStateAsync(bzPath) : Promise.resolve(null),
				getCompressorRuntimeInfo(adapter),
			]);
			if (state.shuttingDown) {
				return;
			}
			const bzVal = bzState && bzState.val !== null ? Number(bzState.val) : 5;

			if (bzVal === 0 || bzVal === 4) {
				try {
					await adapter.syncConfigValue('temperature_hot_water_target', targetWw);
					state.activeBoostWwApplied = false;
					state.wwTargetState = 'inactive';
				} catch (wwErr: unknown) {
					const msg = wwErr instanceof Error ? wwErr.message : String(wwErr);
					state.wwTargetState = 'revert_failed';
					state.recoveryRequired = true;
					state.recoverySince = state.recoverySince ?? Date.now();
					state.lastError = msg;
					writeLog(`[PV] Failed to reset inactive hot water target: ${msg}`, 'error', adapter);
				}
			} else if (bzVal === 1) {
				if (!adapter.forcedHeatingBoostActive) {
					try {
						await adapter.syncConfigValue('heating_temperature', targetHz);
						state.activeBoostHzApplied = false;
						state.hzTargetState = 'inactive';
					} catch (hzErr: unknown) {
						const msg = hzErr instanceof Error ? hzErr.message : String(hzErr);
						state.hzTargetState = 'revert_failed';
						state.recoveryRequired = true;
						state.recoverySince = state.recoverySince ?? Date.now();
						state.lastError = msg;
						writeLog(`[PV] Failed to reset inactive heating offset: ${msg}`, 'error', adapter);
					}
				} else {
					state.activeBoostHzApplied = false;
					state.hzTargetState = 'inactive';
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
					adapter,
				);
				state.pvWaitingForCycleEnd = true;
				state.pvStopTimerEndsAt = Date.now() + remainingMs;
				state.pvStopTimer = adapter.setTimeout(() => {
					state.pvStopTimer = undefined;
					state.pvStopTimerEndsAt = null;
					if (!state.shuttingDown) {
						void deactivateBoost(adapter).catch(() => undefined);
					}
				}, remainingMs);
				syncFreshnessWatchdog(adapter);
				await publishPvStatusSnapshot(adapter);
				return;
			}
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : String(err);
			writeLog(`[PV] Error checking compressor status: ${msg}`, 'error', adapter);
		}
	}

	await deactivateBoost(adapter).catch(() => undefined);
}

/**
 * Überwacht den Betriebszustand (`WP_BZ_akt`). Wird aus `main.ts` aufgerufen.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param newBzVal - Der neue Wert von `WP_BZ_akt`.
 */
export async function handlePvCycleCheck(adapter: LuxtronikAdapter, newBzVal: number): Promise<void> {
	const state = getPvState(adapter);
	if (state.shuttingDown) {
		return;
	}
	if (state.pvWaitingForCycleEnd && newBzVal === 5) {
		clearStopTimer(adapter, state);
		writeLog('[PV] Compressor finished cycle (Status: 5). Resetting PV boost targets now.', 'info', adapter);
		await deactivateBoost(adapter).catch(() => undefined);
	}
}

/**
 * Bricht den PV-Boost dieser Instanz manuell oder beim Adapter-Shutdown ab,
 * wartet kontrolliert auf laufende Auswertungen und räumt alle aktiven PV-Timer auf.
 *
 * @param adapter - Die aktuelle Adapter-Instanz.
 * @param options - Optionale Steuerung (`shutdown: true` sperrt dauerhaft alle neuen PV-Arbeiten).
 * @param options.shutdown - Sperrt den PV-Manager dauerhaft für den Adapter-Shutdown.
 */
export async function forceResetPvBoost(
	adapter: LuxtronikAdapter,
	options: { shutdown?: boolean } = {},
): Promise<void> {
	const state = pvStates.get(adapter);
	if (!state) {
		return;
	}

	if (options.shutdown === true) {
		preparePvShutdown(adapter);
	} else {
		clearStartTimer(adapter, state);
		clearStopTimer(adapter, state);
		stopFreshnessWatchdog(adapter);
	}

	// Laufende Prioritätsauswertung kontrolliert auslaufen lassen, bevor Basiswerte zurückgeschrieben werden
	if (state.inFlightEvalPromise) {
		try {
			await state.inFlightEvalPromise;
		} catch {
			// Fehler einer abgebrochenen/laufenden Auswertung blockieren den Reset nicht
		}
	}

	if (state.pvIsBoostActive || state.pvWaitingForCycleEnd || state.recoveryRequired) {
		writeLog('[PV] Manual override / shutdown triggered. Cancelling active PV boost...', 'info', adapter);
		try {
			await deactivateBoost(adapter);
		} finally {
			stopFreshnessWatchdog(adapter);
		}
	} else {
		await publishPvStatusSnapshot(adapter);
	}
}
