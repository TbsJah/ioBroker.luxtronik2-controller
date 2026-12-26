import type { AdapterInstance } from '@iobroker/adapter-core';
import { buildCodeEventKey, normalizeCodeLanguage, resolveCode, type CodeDomain } from './codes';
import { formatUnixTimestamp, MAX_INT32_UNIX_SECONDS, timeStringToSeconds } from './convert';
import { hasConfirmedState, hasGoodStateQuality, isStateFresh } from './costManager';
import { writeLog } from './logger';
import { getValidatedCustomStates } from './objectManager';
import { getDpPath, getLuxIdByKey } from './stateMapping';

const SUM_ZERO_RESET_CONFIRM_POLLS = 3;
const MIN_TELEMETRY_MAX_AGE_MS = 5 * 60_000;
const MAX_TELEMETRY_MAX_AGE_MS = 15 * 60_000;
const STRICT_NUMBER_REGEX = /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/;

/** Struktur eines Eintrags in der Fehler- oder Abschalthistorie (`Fehlerspeicher` / `Abschaltungen`). */
export interface VirtualHistoryEntry {
	/** Laufende Nummer (1 = neuestes Ereignis) */
	index: number;
	/** Fachliche Domäne zur Trennung von Fehler- und Abschalthistorie */
	domain: Extract<CodeDomain, 'error' | 'outage'>;
	/** Kennzeichnet den Eintrag ausdrücklich als historischen Speicherwert (nicht aktuelle Live-Störung) */
	recordType: 'history';
	/** Sprachunabhängige Ereignisidentität (`<domain>:<code>:<timestamp>`) */
	eventKey: string;
	/** Numerischer Luxtronik-Code */
	code: number;
	/** Ob der Code im statischen Katalog bekannt war */
	known: boolean;
	/** Lokalisierte Klartext-Beschreibung (bei unbekannten Codes inkl. numerischer Kennung) */
	beschreibung: string;
	/** Formatiertes Kalenderdatum mit explizitem UTC-/Gerätezeit-Bezug */
	datum: string;
	/** ISO-8601-Zeitstempel in UTC */
	isoUtc: string;
	/** Expliziter Zeitbezug (`device_utc`) zur Vermeidung unbeschrifteter UTC-/Lokalzeit-Mischung */
	timeReference: 'device_utc';
	/** Roher 32-Bit-Unix-Zeitstempel in Sekunden */
	timestamp: number;
}

/** Interner Cache-Zustand für Timer-Tabellen-JSONs je Adapter-Instanz. */
interface TimerTableCacheState {
	/** Signatur der aktiven Tabellen-States zur automatischen Invalidierung bei Objekt-/Konfigurationswechsel */
	signature: string;
	/** Zuletzt erfolgreich geschriebene JSON-Payloads je Ziel-State-ID */
	payloads: Map<string, string>;
}

/** Entprellung gegen kurzzeitige 0-Ausreißer bei Summenzählern je Adapter-Instanz */
const sumZeroDropStreaks = new WeakMap<AdapterInstance, Map<string, number>>();
/** Cache der zuletzt erfolgreich geschriebenen Timer-Tabellen-JSONs je Adapter-Instanz */
const timerTableJsonCache = new WeakMap<AdapterInstance, TimerTableCacheState>();

/**
 * Liefert die instanzisolierte Map der 0-Drop-Entprellungszähler.
 *
 * @param adapter - Laufende ioBroker-Adapter-Instanz.
 * @returns Map von Ziel-State-ID zu Anzahl aufeinanderfolgender 0-Rücksprünge.
 */
function getSumZeroStreakMap(adapter: AdapterInstance): Map<string, number> {
	let map = sumZeroDropStreaks.get(adapter);
	if (!map) {
		map = new Map<string, number>();
		sumZeroDropStreaks.set(adapter, map);
	}
	return map;
}

/**
 * Liefert den Timer-Tabellen-Cache einer Instanz und invalidiert ihn automatisch,
 * sobald sich die Objekt-/Tabellensignatur geändert hat.
 *
 * @param adapter - Laufende ioBroker-Adapter-Instanz.
 * @param signature - Aktuelle Signatur der aktivierten Timer-Tabellen-States.
 * @returns Aktuelle Cache-Map der zuletzt bestätigten JSON-Payloads.
 */
function getTimerCacheMap(adapter: AdapterInstance, signature: string): Map<string, string> {
	let entry = timerTableJsonCache.get(adapter);
	if (!entry || entry.signature !== signature) {
		entry = {
			signature,
			payloads: new Map<string, string>(),
		};
		timerTableJsonCache.set(adapter, entry);
	}
	return entry.payloads;
}

/**
 * Invalidiert den Timer-Tabellen-JSON-Cache einer Adapter-Instanz explizit
 * (z. B. nach Objekt-, Tabellen- oder Konfigurationsänderungen).
 *
 * @param adapter - Laufende ioBroker-Adapter-Instanz.
 */
export function invalidateTimerTableCache(adapter: AdapterInstance): void {
	timerTableJsonCache.delete(adapter);
}

/**
 * Räumt alle In-Memory-Caches dieses Moduls für eine Adapter-Instanz beim Shutdown auf.
 *
 * @param adapter - Beendete ioBroker-Adapter-Instanz.
 */
export function clearVirtualStatesState(adapter: AdapterInstance): void {
	sumZeroDropStreaks.delete(adapter);
	timerTableJsonCache.delete(adapter);
}

/**
 * Ermittelt die Luxtronik-Register-ID für einen Schlüssel mit sicherem Fallback.
 *
 * @param key - Datenpunkt-Schlüssel im `STATE_MAPPING`.
 * @param fallback - Fallback-Index.
 * @returns Aufgelöste Register-ID.
 */
function resolveLuxId(key: string, fallback: number): number {
	const id = getLuxIdByKey(key);
	return id >= 0 ? id : fallback;
}

/**
 * Berechnet das maximal zulässige Messwertalter für abgeleitete Live-Telemetrie anhand des Poll-Intervalls.
 *
 * @param adapter - Laufende ioBroker-Adapter-Instanz.
 * @returns Maximales Alter in Millisekunden (5 bis 15 Minuten).
 */
function getMaxTelemetryAgeMs(adapter: AdapterInstance): number {
	const cfg = adapter.config as unknown as Record<string, unknown>;
	const rawInterval = cfg.interval;
	const intervalSec =
		typeof rawInterval === 'number' && Number.isFinite(rawInterval) && rawInterval > 0 ? rawInterval : 45;
	return Math.min(MAX_TELEMETRY_MAX_AGE_MS, Math.max(MIN_TELEMETRY_MAX_AGE_MS, Math.round(intervalSec * 5 * 1000)));
}

/**
 * Prüft, ob der letzte erfolgreiche Live-Telemetrie-Poll (`info.lastUpdate`) innerhalb von `maxAgeMs` liegt.
 * Verhindert falsche Stale-Ablehnungen bei konstanten Werten, die über `setStateChangedAsync` geschrieben werden.
 *
 * @param adapter - Laufende ioBroker-Adapter-Instanz.
 * @param maxAgeMs - Maximal zulässiges Poll-Alter in Millisekunden.
 * @param nowMs - Referenzzeitpunkt in Unix-Millisekunden.
 * @returns true, wenn die Wärmepumpe innerhalb von `maxAgeMs` frische Live-Daten geliefert hat.
 */
async function hasFreshTelemetryPoll(adapter: AdapterInstance, maxAgeMs: number, nowMs: number): Promise<boolean> {
	try {
		const lastUpdate = await adapter.getStateAsync('info.lastUpdate');
		if (!lastUpdate || !hasConfirmedState(lastUpdate) || !hasGoodStateQuality(lastUpdate)) {
			return false;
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
		return pollMs !== null && nowMs - pollMs <= maxAgeMs;
	} catch {
		return false;
	}
}

/**
 * Parst eine vollständige endliche Zahl (Punkt/Komma, ohne Resttext).
 *
 * @param val - Roher Wert.
 * @returns Endliche Zahl oder null.
 */
function parseStrictFinite(val: unknown): number | null {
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
 * Liest eine qualitäts-, bestätigungs- und frischegeprüfte endliche Zahl aus einem ioBroker-State.
 *
 * @param state - Gelesener ioBroker-State.
 * @param maxAgeMs - Maximal zulässiges Messwertalter in Millisekunden (`0` = ohne Altersgrenze).
 * @param nowMs - Referenzzeitpunkt in Unix-Millisekunden.
 * @returns Validierte endliche Zahl oder null bei fehlendem, fehlerhaftem, unbestätigtem oder veraltetem State.
 */
function readValidatedFiniteNumber(
	state: ioBroker.State | null | undefined,
	maxAgeMs: number,
	nowMs: number,
): number | null {
	if (
		!state ||
		state.val === null ||
		state.val === undefined ||
		state.val === '' ||
		!hasGoodStateQuality(state) ||
		!hasConfirmedState(state) ||
		!isStateFresh(state, maxAgeMs, nowMs)
	) {
		return null;
	}
	return parseStrictFinite(state.val);
}

/**
 * Liest einen qualitäts-, bestätigungs- und frischegeprüften nicht-negativen Zählerwert aus einem State.
 *
 * @param state - Gelesener ioBroker-State.
 * @param maxAgeMs - Maximal zulässiges Alter in Millisekunden (`0` = ohne Altersgrenze).
 * @param nowMs - Referenzzeitpunkt in Unix-Millisekunden.
 * @returns Validierte nicht-negative Zahl oder null.
 */
function readValidatedNonNegative(
	state: ioBroker.State | null | undefined,
	maxAgeMs: number,
	nowMs: number,
): number | null {
	const num = readValidatedFiniteNumber(state, maxAgeMs, nowMs);
	return num !== null && num >= 0 ? num : null;
}

/**
 * Formatiert Sekunden seit Mitternacht (`0..86400`) als `HH:MM` für Timer-Tabellen.
 *
 * @param seconds - Sekunden seit Mitternacht.
 * @returns Zeitstring im Format `HH:MM`.
 */
function formatSecondsToHHMM(seconds: number): string {
	if (!Number.isFinite(seconds) || seconds < 0) {
		return '00:00';
	}
	const clamped = Math.min(86400, Math.floor(seconds));
	const h = Math.floor(clamped / 3600)
		.toString()
		.padStart(2, '0');
	const m = Math.floor((clamped % 3600) / 60)
		.toString()
		.padStart(2, '0');
	return `${h}:${m}`;
}

/**
 * Prüft, ob ein abgeleiteter State in `adapter.createdStates` aktiviert ist (oder ob kein Filter vorliegt).
 *
 * @param adapter - Laufende Adapter-Instanz.
 * @param dp - Ziel-State-Pfad.
 * @returns true, wenn der State beschrieben werden soll.
 */
function isCreatedStateAvailable(adapter: AdapterInstance, dp: string | undefined): dp is string {
	if (!dp) {
		return false;
	}
	const createdStates = (adapter as unknown as { createdStates?: Set<string> }).createdStates;
	if (!createdStates || createdStates.size === 0) {
		return true;
	}
	return createdStates.has(dp);
}

// ==========================================
// CALCULATIONS (DRY-Principle)
// ==========================================

/**
 * Addiert zwei qualitäts-, bestätigungs- und frischegeprüfte Energiezähler aus dem ioBroker-State-Baum,
 * mit Fallback auf frische Rohwerte aus dem aktuellen Poll.
 * Fehlen gültige Summanden (oder sind sie fehlerhaft/veraltet ohne Rohdaten-Fallback), wird der
 * abgeleitete Ziel-State ausdrücklich auf `null` (unbekannt) gesetzt.
 *
 * @param adapter - Laufende ioBroker-Adapter-Instanz.
 * @param sourceId1 - Pfad des ersten Quell-States.
 * @param sourceId2 - Pfad des zweiten Quell-States.
 * @param targetId - Pfad des abgeleiteten Ziel-States.
 * @param logName - Anzeigename für Logmeldungen.
 * @param rawValues - Optionale Rohwerte aus dem aktuellen Poll als Fallback.
 * @param rawIndex1 - Rohwert-Index für Summand 1.
 * @param rawIndex2 - Rohwert-Index für Summand 2.
 * @param factor - Skalierungsfaktor für Rohwerte (z. B. `0.1` oder `0.01`).
 */
async function calculateSum(
	adapter: AdapterInstance,
	sourceId1: string,
	sourceId2: string,
	targetId: string,
	logName: string,
	rawValues?: number[],
	rawIndex1?: number,
	rawIndex2?: number,
	factor = 0.1,
): Promise<void> {
	if (!targetId) {
		return;
	}

	try {
		const nowMs = Date.now();
		const maxAgeMs = getMaxTelemetryAgeMs(adapter);
		const [hasFreshPoll, state1, state2, currentState] = await Promise.all([
			hasFreshTelemetryPoll(adapter, maxAgeMs, nowMs),
			adapter.getStateAsync(sourceId1),
			adapter.getStateAsync(sourceId2),
			adapter.getStateAsync(targetId),
		]);
		const effectiveMaxAgeMs = hasFreshPoll ? 0 : maxAgeMs;

		let val1 = readValidatedNonNegative(state1, effectiveMaxAgeMs, nowMs);
		let val2 = readValidatedNonNegative(state2, effectiveMaxAgeMs, nowMs);

		const config = adapter.config as unknown as Record<string, unknown>;
		const rawParamsCache = (adapter as unknown as { currentRawParams?: number[] }).currentRawParams;
		const includeZwe = config.include_zwe_in_heating_energy === true;
		const zweKwh =
			includeZwe &&
			rawParamsCache &&
			typeof rawParamsCache[1059] === 'number' &&
			Number.isFinite(rawParamsCache[1059]) &&
			rawParamsCache[1059] > 0
				? Math.round((rawParamsCache[1059] / 10) * 100) / 100
				: 0;

		if (rawValues && rawIndex1 !== undefined && val1 === null) {
			const rawVal1 = rawValues[rawIndex1];
			if (typeof rawVal1 === 'number' && Number.isFinite(rawVal1) && rawVal1 >= 0) {
				val1 = rawVal1 * factor;
				if (zweKwh > 0 && (rawIndex1 === 151 || rawIndex1 === 1136)) {
					val1 += zweKwh;
				}
			}
		}

		if (rawValues && rawIndex2 !== undefined && val2 === null) {
			const rawVal2 = rawValues[rawIndex2];
			if (typeof rawVal2 === 'number' && Number.isFinite(rawVal2) && rawVal2 >= 0) {
				val2 = rawVal2 * factor;
			}
		}

		const streaks = getSumZeroStreakMap(adapter);

		if (val1 === null || val2 === null) {
			streaks.delete(targetId);
			await adapter.setStateChangedAsync(targetId, { val: null, ack: true });
			writeLog(
				`[VirtualStates] ${logName} marked unknown (null): missing, bad-quality, unconfirmed, or stale operand.`,
				'debug',
				adapter,
			);
			return;
		}

		const newSum = Math.round((val1 + val2) * 100) / 100;
		const currentVal = readValidatedNonNegative(currentState, 0, nowMs);

		if (currentVal !== null && newSum < currentVal) {
			if (newSum === 0) {
				const nextStreak = (streaks.get(targetId) ?? 0) + 1;
				if (nextStreak < SUM_ZERO_RESET_CONFIRM_POLLS) {
					streaks.set(targetId, nextStreak);
					writeLog(
						`Ignored transient zero drop for ${logName} (${currentVal} -> 0 kWh, ${nextStreak}/${SUM_ZERO_RESET_CONFIRM_POLLS}).`,
						'debug',
						adapter,
					);
					return;
				}
				streaks.delete(targetId);
				writeLog(
					`Confirmed zero meter reset for ${logName} (${currentVal} -> 0 kWh). Updating total.`,
					'info',
					adapter,
				);
			} else {
				streaks.delete(targetId);
				writeLog(
					`Detected meter reset or adjustment for ${logName} (${currentVal} -> ${newSum} kWh). Updating total.`,
					'info',
					adapter,
				);
			}
		} else {
			streaks.delete(targetId);
		}

		await adapter.setStateChangedAsync(targetId, { val: newSum, ack: true });
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`Error calculating ${logName}: ${msg}`, 'error', adapter);
	}
}

/**
 * Berechnet die gesamte thermische Energie (Heizung + Warmwasser) und schreibt sie in `thermalenergy_total`.
 *
 * @param adapter - Laufende ioBroker-Adapter-Instanz.
 * @param rawValues - Optionale Rohwerte aus CMD 3004 als Fallback.
 */
export async function calculateTotalThermalEnergy(adapter: AdapterInstance, rawValues?: number[]): Promise<void> {
	await calculateSum(
		adapter,
		getDpPath('thermalenergy_heating'),
		getDpPath('thermalenergy_warmwater'),
		getDpPath('thermalenergy_total'),
		'Total Thermal Energy',
		rawValues,
		151,
		152,
		0.1,
	);
}

/**
 * Berechnet den gesamten Stromverbrauch (Heizung + Warmwasser) und schreibt ihn in `energy_total`.
 *
 * @param adapter - Laufende ioBroker-Adapter-Instanz.
 * @param rawParams - Optionale Rohparameter aus CMD 3003 als Fallback.
 */
export async function calculateTotalEnergy(adapter: AdapterInstance, rawParams?: number[]): Promise<void> {
	await calculateSum(
		adapter,
		getDpPath('energy_heating'),
		getDpPath('energy_warmwater'),
		getDpPath('energy_total'),
		'Total Energy',
		rawParams,
		1136,
		1137,
		0.01,
	);
}

// ==========================================
// HISTORY & LOGS (DRY-Principle)
// ==========================================

/**
 * Erzeugt die strukturierte Fehler- oder Abschalthistorie aus den Rohdaten (CMD 3004)
 * mit expliziter Domänentrennung, sprachunabhängigem `eventKey` und konsistenter UTC-Gerätezeit.
 *
 * @param adapter - Laufende Adapter-Instanz.
 * @param rawValues - Rohwerte von der Wärmepumpe.
 * @param timeStartIndex - Startindex der 5 Zeitstempel in `rawValues`.
 * @param codeStartIndex - Startindex der 5 Codes in `rawValues`.
 * @param targetStateId - Ziel-State-ID für das JSON.
 * @param domain - Fachliche Domäne (`'error'` oder `'outage'`).
 * @param lang - Normalisierte Ausgabesprache (`'de'` oder `'en'`).
 */
async function updateHistory(
	adapter: AdapterInstance,
	rawValues: number[],
	timeStartIndex: number,
	codeStartIndex: number,
	targetStateId: string,
	domain: Extract<CodeDomain, 'error' | 'outage'>,
	lang: 'de' | 'en',
): Promise<void> {
	try {
		const rawEntries: Array<Omit<VirtualHistoryEntry, 'index'>> = [];

		for (let i = 0; i < 5; i++) {
			const code = rawValues[codeStartIndex + i];
			const timestamp = rawValues[timeStartIndex + i];

			if (
				typeof timestamp !== 'number' ||
				!Number.isFinite(timestamp) ||
				timestamp <= 0 ||
				timestamp > MAX_INT32_UNIX_SECONDS
			) {
				continue;
			}

			const formattedTs = formatUnixTimestamp(timestamp, {
				reference: 'device_utc',
				language: lang,
				includeSeconds: true,
				includeReferenceLabel: false,
				zeroMeansReset: true,
			});
			if (formattedTs.kind !== 'value' || !formattedTs.isoUtc || formattedTs.unixSeconds === null) {
				continue;
			}

			const resolved = resolveCode(domain, code, lang);
			const normalizedCode = resolved.code ?? -1;

			rawEntries.push({
				domain,
				recordType: 'history',
				eventKey: buildCodeEventKey(domain, normalizedCode, formattedTs.unixSeconds),
				code: normalizedCode,
				known: resolved.known,
				beschreibung: resolved.label,
				datum: `${formattedTs.text} UTC`,
				isoUtc: formattedTs.isoUtc,
				timeReference: 'device_utc',
				timestamp: formattedTs.unixSeconds,
			});
		}

		rawEntries.sort((a, b) => b.timestamp - a.timestamp || a.eventKey.localeCompare(b.eventKey));

		const cleanList: VirtualHistoryEntry[] = rawEntries.map((entry, idx) => ({
			index: idx + 1,
			...entry,
		}));
		const jsonStr = JSON.stringify(cleanList);

		const result = await adapter.setStateChangedAsync(targetStateId, { val: jsonStr, ack: true });
		if (result) {
			writeLog(`History for ${targetStateId} updated from raw data.`, 'debug', adapter);
		}
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`Error updating history: ${msg}`, 'error', adapter);
	}
}

/**
 * Aktualisiert die Fehlerhistorie (`Fehlerspeicher`) aus den Rohdaten (Domäne `error`).
 *
 * @param adapter - Laufende Adapter-Instanz.
 * @param rawValues - Rohwerte aus CMD 3004.
 */
export async function updateErrorHistory(adapter: AdapterInstance, rawValues: number[]): Promise<void> {
	const cfg = adapter.config as unknown as Record<string, unknown>;
	const lang = normalizeCodeLanguage(cfg.language);
	const dpPath = getDpPath('Fehlerspeicher');

	if (dpPath) {
		await updateHistory(adapter, rawValues, 95, 100, dpPath, 'error', lang);
	}
}

/**
 * Aktualisiert die Abschalthistorie (`Abschaltungen`) aus den Rohdaten (Domäne `outage`).
 *
 * @param adapter - Laufende Adapter-Instanz.
 * @param rawValues - Rohwerte aus CMD 3004.
 */
export async function updateOutageHistory(adapter: AdapterInstance, rawValues: number[]): Promise<void> {
	const cfg = adapter.config as unknown as Record<string, unknown>;
	const lang = normalizeCodeLanguage(cfg.language);
	const dpPath = getDpPath('Abschaltungen');

	if (dpPath) {
		await updateHistory(adapter, rawValues, 111, 106, dpPath, 'outage', lang);
	}
}

/**
 * Berechnet die Temperaturspreizung (Vorlauf − Rücklauf) aus qualitäts-, bestätigungs- und frischegeprüften States.
 * Ist mindestens ein Eingangssensor fehlend, fehlerhaft (`q !== 0`), unbestätigt (`ack === false`) oder veraltet,
 * wird `spreizung_vorlauf_ruecklauf` ausdrücklich auf `null` (unbekannt) gesetzt.
 *
 * @param adapter - Laufende ioBroker-Adapter-Instanz.
 */
export async function calculateTemperatureSpread(adapter: AdapterInstance): Promise<void> {
	try {
		const vorlaufPath = getDpPath('temperature_supply');
		const ruecklaufPath = getDpPath('temperature_return');
		const targetSpreadPath = getDpPath('spreizung_vorlauf_ruecklauf');

		if (!vorlaufPath || !ruecklaufPath || !targetSpreadPath) {
			return;
		}

		const nowMs = Date.now();
		const maxAgeMs = getMaxTelemetryAgeMs(adapter);

		const [hasFreshPoll, vorlaufState, ruecklaufState] = await Promise.all([
			hasFreshTelemetryPoll(adapter, maxAgeMs, nowMs),
			adapter.getStateAsync(vorlaufPath),
			adapter.getStateAsync(ruecklaufPath),
		]);
		const effectiveMaxAgeMs = hasFreshPoll ? 0 : maxAgeMs;

		const supplyVal = readValidatedFiniteNumber(vorlaufState, effectiveMaxAgeMs, nowMs);
		const returnVal = readValidatedFiniteNumber(ruecklaufState, effectiveMaxAgeMs, nowMs);

		if (supplyVal === null || returnVal === null) {
			await adapter.setStateChangedAsync(targetSpreadPath, { val: null, ack: true });
			writeLog(
				'[VirtualStates] Temperature spread marked unknown (null): supply or return sensor missing, bad-quality, unconfirmed, or stale.',
				'debug',
				adapter,
			);
			return;
		}

		const spreizung = parseFloat((supplyVal - returnVal).toFixed(2));
		await adapter.setStateChangedAsync(targetSpreadPath, { val: spreizung, ack: true });
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`Error calculating temperature spread: ${msg}`, 'error', adapter);
	}
}

/**
 * Aktualisiert die lokalisierten Statustexte aus Rohwerten und Parametern.
 * Nutzt `resolveCode()` zur sauberen Domänentrennung (normale Betriebsart vs. aktive Störung vs. Historie)
 * und konsistenten Darstellung bei Sprachwechseln (`de` ↔ `en`).
 *
 * @param adapter - Laufende Adapter-Instanz.
 * @param rawValues - Rohwerte-Array aus CMD 3004.
 * @param rawParams - Rohparameter-Array aus CMD 3003.
 */
export async function updateStatusStrings(
	adapter: AdapterInstance,
	rawValues: number[],
	rawParams: number[],
): Promise<void> {
	try {
		const cfg = adapter.config as unknown as Record<string, unknown>;
		const lang = normalizeCodeLanguage(cfg.language);

		let zeitSec = rawValues[120];
		const codeZ1 = rawValues[117];
		const codeZ3 = rawValues[119];
		const isModernFirmware = (codeZ1 === undefined || codeZ1 === 0) && (codeZ3 === undefined || codeZ3 === 0);

		if (isModernFirmware && (zeitSec === undefined || zeitSec === 0)) {
			const bzState = await adapter.getStateAsync(getDpPath('WP_BZ_akt'));
			if (bzState && typeof bzState.lc === 'number' && Number.isFinite(bzState.lc) && bzState.lc > 0) {
				zeitSec = Math.max(0, Math.floor((Date.now() - bzState.lc) / 1000));
			} else {
				zeitSec = 0;
			}
		}

		const safeZeitSec =
			typeof zeitSec === 'number' && Number.isFinite(zeitSec) && zeitSec >= 0 ? Math.floor(zeitSec) : 0;
		const h = Math.floor(safeZeitSec / 3600);
		const m = Math.floor((safeZeitSec % 3600) / 60);
		const s = safeZeitSec % 60;
		const zeitStringDuration = `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;

		const hText = lang === 'de' ? (h === 1 ? 'Stunde' : 'Stunden') : h === 1 ? 'hour' : 'hours';
		const mText = lang === 'de' ? (m === 1 ? 'Minute' : 'Minuten') : m === 1 ? 'minute' : 'minutes';
		const sText = lang === 'de' ? (s === 1 ? 'Sekunde' : 'Sekunden') : s === 1 ? 'second' : 'seconds';
		const zeitStringText = `${h} ${hText} ${m} ${mText} ${s} ${sText}`;

		const Absenkung = (rawParams[getLuxIdByKey('deltaHeatingReduction')] ?? 0) / 10;
		const AbsenkungMax = (rawParams[getLuxIdByKey('thresholdTemperatureSetBack')] ?? 0) / 10;
		const RücklaufSollMin = (rawParams[getLuxIdByKey('returnTemperatureTargetMin')] ?? 150) / 10;
		const BetriebsartHeizung = rawParams[getLuxIdByKey('heating_operation_mode')] ?? 0;
		const Außentemperatur = (rawValues[getLuxIdByKey('temperature_outside')] ?? 0) / 10;
		const HeatingLimit = rawParams[getLuxIdByKey('heatingLimit')] ?? 0;
		const opStateHeatingVal = rawValues[getLuxIdByKey('opStateHeating')];
		const Mitteltemperatur = (rawValues[getLuxIdByKey('Mitteltemperatur')] ?? 150) / 10;
		const thresholdHeatingLimit = (rawParams[getLuxIdByKey('thresholdHeatingLimit')] ?? 150) / 10;
		const temperature_target_return = (rawValues[getLuxIdByKey('temperature_target_return')] ?? 150) / 10;
		const Parallelverschiebung = (rawParams[getLuxIdByKey('heating_temperature')] ?? 0) / 10;
		const isAtHeatingLimit = HeatingLimit === 1 && Mitteltemperatur >= thresholdHeatingLimit;

		const heatingResolved = resolveCode('heating_state', opStateHeatingVal, lang);
		let heatingStr = heatingResolved.label;

		if (opStateHeatingVal === 2) {
			heatingStr += ` (Target ${RücklaufSollMin} °C)`;
		} else if (opStateHeatingVal === 4) {
			heatingStr += ` (Target 20 °C)`;
		} else if (opStateHeatingVal === 0 || opStateHeatingVal === 1) {
			if (isAtHeatingLimit) {
				if (Außentemperatur < 10) {
					const textFrost = lang === 'de' ? 'Frostschutz' : 'Frost protection';
					heatingStr = `${textFrost} ${temperature_target_return} °C`;
				} else {
					const text = lang === 'de' ? 'Heizgrenze' : 'Heating limit';
					heatingStr = `${text} ${temperature_target_return} °C`;
				}
			} else if (opStateHeatingVal === 0) {
				if (Absenkung !== 0) {
					const vorzeichen = Absenkung > 0 ? '-' : '+';
					heatingStr = `${resolveCode('heating_state', 0, lang).label} ${vorzeichen}${Math.abs(Absenkung)} °C`;
				} else {
					heatingStr = lang === 'de' ? 'Normal (Zeitprogramm)' : 'Normal (Timer)';
				}
			} else if (opStateHeatingVal === 1) {
				heatingStr = resolveCode('heating_state', 1, lang).label;

				if (BetriebsartHeizung === 0 && Außentemperatur < AbsenkungMax) {
					const textNormal = lang === 'de' ? ' da AT' : ' because outside temp';
					heatingStr += `${textNormal} < ${AbsenkungMax} °C`;
				}
			}

			if (Parallelverschiebung !== 0 && !isAtHeatingLimit) {
				const vorzeichen = Parallelverschiebung > 0 ? '+' : '';
				heatingStr += ` (Offset ${vorzeichen}${Parallelverschiebung} °C)`;
			}
		}

		const dpHeating = getDpPath('opStateHeatingString');
		if (isCreatedStateAvailable(adapter, dpHeating)) {
			await adapter.setStateChangedAsync(dpHeating, { val: heatingStr, ack: true });
		}

		let stateStr = lang === 'de' ? 'Unbekannt' : 'Unknown';
		let extStateStr = lang === 'de' ? 'Unbekannt' : 'Unknown';

		if (!isModernFirmware) {
			const codeZ2 = rawValues[118];
			const z1Resolved = resolveCode('state_line_1', codeZ1, lang);
			const z2Resolved = resolveCode('state_line_2', codeZ2, lang);
			const z3Resolved = resolveCode('state_line_3', codeZ3, lang);

			// Aktive Störung (Zeile 1 = Code 3) ausdrücklich von normaler Betriebsart trennen
			if (codeZ1 === 3) {
				const activeFault = resolveCode('error', codeZ3, lang);
				stateStr = activeFault.known ? activeFault.label : `${z1Resolved.label}: ${activeFault.label}`;
				extStateStr = `${z1Resolved.label} (${activeFault.code ?? '?'})`;
			} else {
				stateStr = z3Resolved.label;
				if (z1Resolved.known) {
					const textZ2 = z2Resolved.known ? z2Resolved.label : '';
					extStateStr = `${z1Resolved.label} ${textZ2} ${zeitStringDuration}`.trim();
				}
			}
		} else {
			const bzMapEn: Record<number, string> = {
				0: 'Heating operation',
				1: 'Hot water',
				2: 'Swimming pool / Photovoltaics',
				3: 'Lock time',
				4: 'Defrosting',
				5: 'No demand',
				6: 'Ext. heat source',
				7: 'Cooling',
			};
			const bzMapDe: Record<number, string> = {
				0: 'Heizbetrieb',
				1: 'Warmwasser',
				2: 'Schwimmbad / PV',
				3: 'EVU-Sperre',
				4: 'Abtauen',
				5: 'Kein Bedarf',
				6: 'Zweiter Erzeuger',
				7: 'Kühlbetrieb',
			};
			const bzMap = lang === 'de' ? bzMapDe : bzMapEn;

			const currentStateCode = rawValues[getLuxIdByKey('WP_BZ_akt')] ?? 5;
			stateStr = bzMap[currentStateCode] || `Status ${currentStateCode}`;

			const modeDuration = formatDurationDetailed(zeitSec || 0, lang);
			const sinceWord = lang === 'de' ? 'seit' : 'since';

			// Präziser Text: nennt die tatsächliche Betriebsart statt pauschal „Wärmepumpe läuft“
			extStateStr = `${stateStr} ${sinceWord} ${modeDuration.text}`;

			const dpDuration = getDpPath('heatpump_duration');
			if (isCreatedStateAvailable(adapter, dpDuration)) {
				await adapter.setStateChangedAsync(dpDuration, { val: zeitStringDuration, ack: true });
			}
		}

		const dpExtState = getDpPath('heatpump_extendet_state_string');
		if (isCreatedStateAvailable(adapter, dpExtState)) {
			await adapter.setStateChangedAsync(dpExtState, { val: stateStr, ack: true });
		}

		const dpState = getDpPath('heatpump_state_string');
		if (isCreatedStateAvailable(adapter, dpState)) {
			await adapter.setStateChangedAsync(dpState, { val: extStateStr, ack: true });
		}

		// Durchgehende Verdichterlaufzeit über Moduswechsel (Heizen <-> WW <-> Abtauen) hinweg
		const vd1Idx = getLuxIdByKey('VD1out');
		const vd1Raw = vd1Idx >= 0 ? rawValues[vd1Idx] : undefined;
		const vd1On = vd1Raw === 1 || String(vd1Raw).toLowerCase() === 'true';

		const vd1Path = getDpPath('VD1out');
		const vd1State = vd1Path ? await adapter.getStateAsync(vd1Path) : null;
		const vd1LcSec =
			vd1State && typeof vd1State.lc === 'number' && vd1State.lc > 0
				? Math.max(0, Math.floor((Date.now() - vd1State.lc) / 1000))
				: 0;

		const wpEinIdx = getLuxIdByKey('Time_WPein_akt');
		const wpEinSec =
			wpEinIdx >= 0 && typeof rawValues[wpEinIdx] === 'number' && rawValues[wpEinIdx] > 0
				? rawValues[wpEinIdx]
				: 0;

		// Wenn Verdichter läuft, den größeren plausiblen Wert aus VD1out.lc und Regler-Timer nehmen
		const compSec = vd1On ? Math.max(vd1LcSec, wpEinSec) : vd1LcSec;
		const compFmt = formatDurationDetailed(compSec, lang);
		const compPrefix =
			lang === 'de'
				? vd1On
					? 'Verdichter läuft seit'
					: 'Verdichter aus seit'
				: vd1On
					? 'Compressor running since'
					: 'Compressor idle since';

		const dpCompDur = getDpPath('compressor_runtime_current');
		if (isCreatedStateAvailable(adapter, dpCompDur)) {
			await adapter.setStateChangedAsync(dpCompDur, { val: vd1On ? compFmt.compact : '00:00:00', ack: true });
		}

		const dpCompStr = getDpPath('compressor_runtime_string');
		if (isCreatedStateAvailable(adapter, dpCompStr)) {
			await adapter.setStateChangedAsync(dpCompStr, { val: `${compPrefix} ${compFmt.text}`, ack: true });
		}

		const hotWaterBoilerValve = rawValues[resolveLuxId('BUPout', 38)] ?? 0;
		const opStateHotWaterOriginal = rawValues[124];
		let hotWaterStr = lang === 'de' ? 'Unbekannt' : 'Unknown';

		if (opStateHotWaterOriginal === 0) {
			hotWaterStr = lang === 'de' ? 'Sperrzeit' : 'Lock time';
		} else if (opStateHotWaterOriginal === 1 && hotWaterBoilerValve === 1) {
			hotWaterStr = lang === 'de' ? 'Aufheizen' : 'Heating up';
		} else if (opStateHotWaterOriginal === 1 && hotWaterBoilerValve === 0) {
			hotWaterStr = 'Temp. OK';
		} else if (opStateHotWaterOriginal === 3) {
			hotWaterStr = lang === 'de' ? 'Aus' : 'Off';
		} else {
			hotWaterStr = `Unknown [${opStateHotWaterOriginal ?? '?'}/${hotWaterBoilerValve}]`;
		}

		const dpHotWater = getDpPath('opStateHotWaterString');
		if (isCreatedStateAvailable(adapter, dpHotWater)) {
			await adapter.setStateChangedAsync(dpHotWater, { val: hotWaterStr, ack: true });
		}

		const coolingOpMode = rawParams[getLuxIdByKey('cooling_operation_mode')];
		const coolingReleaseTemp = (rawParams[resolveLuxId('cooling_release_temperature', 110)] ?? 0) / 10;

		const rawFreigabe = rawValues[resolveLuxId('ID_WEB_FreigabKuehl', 146)];
		const isReleased = rawFreigabe === 1 || String(rawFreigabe).toLowerCase() === 'true';

		const currentStateCode = rawValues[getLuxIdByKey('WP_BZ_akt')];

		let coolingStr = lang === 'de' ? 'Unbekannt' : 'Unknown';

		if (coolingOpMode === 0) {
			coolingStr = lang === 'de' ? 'Aus' : 'Off';
		} else if (coolingOpMode === 1) {
			if (currentStateCode === 7) {
				coolingStr = lang === 'de' ? `Kühlen seit ${zeitStringText}` : `Cooling since ${zeitStringText}`;
			} else if (coolingReleaseTemp > Außentemperatur) {
				const textKuehlgrenze = lang === 'de' ? 'Kühlgrenze' : 'Cooling limit';
				coolingStr = `${textKuehlgrenze} (${coolingReleaseTemp.toFixed(1)} °C)`;
			} else if (!isReleased) {
				coolingStr = lang === 'de' ? 'Wartet auf Timer-Freigabe' : 'Waiting for timer release';
			} else {
				coolingStr = lang === 'de' ? 'Keine Anforderung / Bereit' : 'No demand / Ready';
			}
		}

		const dpCooling = getDpPath('opStateCoolingString');
		if (isCreatedStateAvailable(adapter, dpCooling)) {
			await adapter.setStateChangedAsync(dpCooling, { val: coolingStr, ack: true });
		}
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`Error updating status strings: ${msg}`, 'error', adapter);
	}
}

/**
 * Erzeugt formatierte JSON-Timer-Tabellen aus dem Rohparameter-Snapshot (CMD 3003)
 * und aktualisiert den In-Memory-Cache erst nach bestätigtem Datenbank-Write.
 * Invalidiert den Cache automatisch bei Änderungen an den aktivierten Tabellen-States.
 *
 * @param adapter - Laufende Adapter-Instanz.
 * @param rawParams - Optionale Rohparameter (CMD 3003); Standard: `adapter.currentRawParams`.
 */
export async function updateTimerTables(adapter: AdapterInstance, rawParams?: number[]): Promise<void> {
	try {
		const effectiveRawParams =
			rawParams && rawParams.length > 0
				? rawParams
				: (adapter as unknown as { currentRawParams?: number[] }).currentRawParams;
		const hasRawSnapshot = Boolean(effectiveRawParams && effectiveRawParams.length > 0);
		const createdStates = (adapter as unknown as { createdStates?: Set<string> }).createdStates;

		const configs = [
			{ target: 'heatingOperationTimerTableWeek', prefix: 'HZ_MoSo_', end: 'End', slots: 3 },
			{ target: 'heatingOperationTimerTable52MonFri', prefix: 'HZ_MoFr_', end: 'Ende', slots: 3 },
			{ target: 'heatingOperationTimerTable52SatSun', prefix: 'HZ_SaSo_', end: 'Ende', slots: 3 },
			{ target: 'heatingOperationTimerTableDayMonday', prefix: 'HZ_Montag_', end: 'Ende', slots: 3 },
			{ target: 'heatingOperationTimerTableDayTuesday', prefix: 'HZ_Dienstag_', end: 'Ende', slots: 3 },
			{ target: 'heatingOperationTimerTableDayWednesday', prefix: 'HZ_Mittwoch_', end: 'Ende', slots: 3 },
			{ target: 'heatingOperationTimerTableDayThursday', prefix: 'HZ_Donnerstag_', end: 'Ende', slots: 3 },
			{ target: 'heatingOperationTimerTableDayFriday', prefix: 'HZ_Freitag_', end: 'Ende', slots: 3 },
			{ target: 'heatingOperationTimerTableDaySaturday', prefix: 'HZ_Samstag_', end: 'Ende', slots: 3 },
			{ target: 'heatingOperationTimerTableDaySunday', prefix: 'HZ_Sonntag_', end: 'Ende', slots: 3 },
			{ target: 'hotWaterTableWeek', prefix: 'WW_MoSo_', end: 'End', slots: 5 },
			{ target: 'hotWaterTable52MonFri', prefix: 'WW_MoFr_', end: 'Ende', slots: 5 },
			{ target: 'hotWaterTable52SatSun', prefix: 'WW_SaSo_', end: 'Ende', slots: 5 },
			{ target: 'hotWaterTableDayMonday', prefix: 'WW_Montag_', end: 'Ende', slots: 5 },
			{ target: 'hotWaterTableDayTuesday', prefix: 'WW_Dienstag_', end: 'Ende', slots: 5 },
			{ target: 'hotWaterTableDayWednesday', prefix: 'WW_Mittwoch_', end: 'Ende', slots: 5 },
			{ target: 'hotWaterTableDayThursday', prefix: 'WW_Donnerstag_', end: 'Ende', slots: 5 },
			{ target: 'hotWaterTableDayFriday', prefix: 'WW_Freitag_', end: 'Ende', slots: 5 },
			{ target: 'hotWaterTableDaySaturday', prefix: 'WW_Samstag_', end: 'Ende', slots: 5 },
			{ target: 'hotWaterTableDaySunday', prefix: 'WW_Sonntag_', end: 'Ende', slots: 5 },
			{ target: 'hotWaterCircPumpTimerTableWeek', prefix: 'Zirkulation_MoSo_', end: 'End', slots: 5 },
			{ target: 'hotWaterCircPumpTimerTable52MonFri', prefix: 'Zirkulation_MoFr_', end: 'Ende', slots: 5 },
			{ target: 'hotWaterCircPumpTimerTable52SatSun', prefix: 'Zirkulation_SaSo_', end: 'Ende', slots: 5 },
			{ target: 'hotWaterCircPumpTimerTableDayMonday', prefix: 'Zirkulation_Montag_', end: 'Ende', slots: 5 },
			{ target: 'hotWaterCircPumpTimerTableDayTuesday', prefix: 'Zirkulation_Dienstag_', end: 'Ende', slots: 5 },
			{
				target: 'hotWaterCircPumpTimerTableDayWednesday',
				prefix: 'Zirkulation_Mittwoch_',
				end: 'Ende',
				slots: 5,
			},
			{
				target: 'hotWaterCircPumpTimerTableDayThursday',
				prefix: 'Zirkulation_Donnerstag_',
				end: 'Ende',
				slots: 5,
			},
			{ target: 'hotWaterCircPumpTimerTableDayFriday', prefix: 'Zirkulation_Freitag_', end: 'Ende', slots: 5 },
			{ target: 'hotWaterCircPumpTimerTableDaySaturday', prefix: 'Zirkulation_Samstag_', end: 'Ende', slots: 5 },
			{ target: 'hotWaterCircPumpTimerTableDaySunday', prefix: 'Zirkulation_Sonntag_', end: 'Ende', slots: 5 },
		];

		// Signatur der aktiven Tabellen-Objekte zur automatischen Cache-Invalidierung bei Objektwechsel
		const activeTablePaths = configs
			.map(c => getDpPath(c.target))
			.filter(
				(p): p is string => Boolean(p) && (!createdStates || createdStates.size === 0 || createdStates.has(p)),
			);
		const cacheSignature = `${hasRawSnapshot ? 'raw' : 'state'}|${activeTablePaths.join(',')}`;
		const jsonCache = getTimerCacheMap(adapter, cacheSignature);
		const fallbackTimeCache = new Map<string, string>();

		const getTime = async (key: string): Promise<string> => {
			if (hasRawSnapshot && effectiveRawParams) {
				const luxIdx = getLuxIdByKey(key);
				if (luxIdx !== undefined && luxIdx >= 0 && effectiveRawParams[luxIdx] !== undefined) {
					return formatSecondsToHHMM(effectiveRawParams[luxIdx]);
				}
			}

			if (fallbackTimeCache.has(key)) {
				return fallbackTimeCache.get(key) || '00:00';
			}

			try {
				const dpPath = getDpPath(key);
				if (!dpPath) {
					return '00:00';
				}

				const state = await adapter.getStateAsync(dpPath);
				if (state && hasGoodStateQuality(state) && hasConfirmedState(state)) {
					if (typeof state.val === 'number' && Number.isFinite(state.val)) {
						const formatted = formatSecondsToHHMM(state.val);
						fallbackTimeCache.set(key, formatted);
						return formatted;
					}
					if (typeof state.val === 'string') {
						const sec = timeStringToSeconds(state.val, false);
						if (Number.isFinite(sec)) {
							const formatted = formatSecondsToHHMM(sec);
							fallbackTimeCache.set(key, formatted);
							return formatted;
						}
					}
				}
				return '00:00';
			} catch {
				return '00:00';
			}
		};

		const processTable = async (
			targetKey: string,
			prefix: string,
			endStr: string,
			slots: number,
		): Promise<void> => {
			try {
				const targetPath = getDpPath(targetKey);
				if (!targetPath) {
					return;
				}
				if (createdStates && createdStates.size > 0 && !createdStates.has(targetPath)) {
					return;
				}

				const table: { on: string; off: string }[] = [];

				for (let i = 1; i <= slots; i++) {
					const [onTime, offTime] = await Promise.all([
						getTime(`${prefix}Start${i}`),
						getTime(`${prefix}${endStr}${i}`),
					]);
					table.push({ on: onTime, off: offTime });
				}

				const jsonStr = JSON.stringify(table, null, 2);
				if (jsonCache.get(targetPath) === jsonStr) {
					return;
				}

				// Cache erst NACH bestätigtem Datenbank-Write aktualisieren
				await adapter.setStateChangedAsync(targetPath, { val: jsonStr, ack: true });
				jsonCache.set(targetPath, jsonStr);
			} catch (tableErr: unknown) {
				const msg = tableErr instanceof Error ? tableErr.message : String(tableErr);
				writeLog(`[VirtualStates] Failed updating timer table '${targetKey}': ${msg}`, 'debug', adapter);
			}
		};

		await Promise.all(configs.map(cfg => processTable(cfg.target, cfg.prefix, cfg.end, cfg.slots)));
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`Error generating JSON timer tables: ${msg}`, 'error', adapter);
	}
}

/**
 * Aktualisiert benutzerdefinierte Datenpunkte (`Custom.*`) strikt isoliert pro Eintrag,
 * sodass ein einzelner ungültiger Wert oder Schreibfehler niemals weitere gültige Einträge blockiert.
 *
 * @param adapter - Laufende ioBroker-Adapter-Instanz.
 * @param rawValues - Roh-Telemetriewerte (CMD 3004).
 * @param rawParams - Rohparameter (CMD 3003).
 */
export async function updateCustomStates(
	adapter: AdapterInstance,
	rawValues: number[],
	rawParams: number[],
): Promise<void> {
	const cfg = adapter.config as unknown as Record<string, unknown>;
	const lang = normalizeCodeLanguage(cfg.language);
	const validatedStates = getValidatedCustomStates(cfg.custom_states);

	for (const entry of validatedStates) {
		try {
			const { config: custom, luxId, stateId, parsedFactor } = entry;
			const rawArray = custom.source === 'parameter' ? rawParams : rawValues;
			const rawVal = rawArray[luxId];

			if (rawVal === undefined) {
				continue;
			}

			let finalVal: string | number | boolean | null;

			if (custom.type === 'number') {
				const numericRaw = Number(rawVal);
				const factor = parsedFactor ?? 1;
				finalVal = Number.isFinite(numericRaw) ? Math.round(numericRaw * factor * 10000) / 10000 : null;
			} else if (custom.type === 'boolean') {
				finalVal = rawVal === 1 || String(rawVal).toLowerCase() === 'true';
			} else if (custom.type === 'datetime') {
				const formatted = formatUnixTimestamp(rawVal, {
					reference: 'device_utc',
					language: lang,
					includeSeconds: true,
					includeReferenceLabel: true,
					zeroMeansReset: true,
				});
				finalVal = formatted.text;
			} else {
				finalVal = String(rawVal);
			}

			await adapter.setStateChangedAsync(stateId, { val: finalVal, ack: true });
		} catch (entryErr: unknown) {
			const msg = entryErr instanceof Error ? entryErr.message : String(entryErr);
			writeLog(`[VirtualStates] Error updating custom state '${entry.stateId}': ${msg}`, 'warn', adapter);
		}
	}
}

/**
 * Universeller Helfer zum Aktualisieren von System-Datenpunkten.
 *
 * @param adapter - Laufende Adapter-Instanz.
 * @param key - Schlüssel des System-Datenpunkts.
 * @param value - Neuer Stringwert.
 */
async function setChangedSystemState(adapter: AdapterInstance, key: string, value: string): Promise<void> {
	const dp = getDpPath(key);
	if (dp) {
		await adapter.setStateChangedAsync(dp, { val: value, ack: true });
	}
}

/**
 * Konvertiert ein Array aus ASCII-Zahlen in einen bereinigten Firmware-String.
 *
 * @param buf - Array aus ASCII-Werten.
 * @returns Bereinigter Firmware-String oder `'Unknown'`.
 */
function createFirmwareString(buf: number[]): string {
	if (!buf || !Array.isArray(buf)) {
		return 'Unknown';
	}
	const str = buf
		.filter(v => typeof v === 'number' && Number.isFinite(v) && v !== 0)
		.map(v => String.fromCharCode(v))
		.join('')
		.trim();
	return str || 'Unknown';
}

/**
 * Konvertiert eine 32-Bit-Ganzzahl in eine IPv4-Adresse.
 *
 * @param value - 32-Bit-Ganzzahl.
 * @returns Formatierte IPv4-Adresse.
 */
function int2ipAddress(value: number): string {
	if (typeof value !== 'number' || !Number.isFinite(value)) {
		return '0.0.0.0';
	}

	const part1 = value & 255;
	const part2 = (value >>> 8) & 255;
	const part3 = (value >>> 16) & 255;
	const part4 = (value >>> 24) & 255;

	return `${part4}.${part3}.${part2}.${part1}`;
}

/**
 * Aktualisiert Systeminformationen wie Firmware, Netzwerkadressen und Wärmepumpentyp.
 *
 * @param adapter - Laufende Adapter-Instanz.
 * @param rawValues - Rohwerte-Array aus CMD 3004.
 */
export async function updateSystemInfos(adapter: AdapterInstance, rawValues: number[]): Promise<void> {
	try {
		const cfg = adapter.config as unknown as Record<string, unknown>;
		const lang = normalizeCodeLanguage(cfg.language);

		const firmwareBuf = rawValues.slice(81, 91);
		const firmwareString = createFirmwareString(firmwareBuf);
		(adapter as unknown as { systemFirmware?: string }).systemFirmware = firmwareString;

		await setChangedSystemState(adapter, 'firmware', firmwareString);

		const ipAddress = int2ipAddress(rawValues[91]);
		await setChangedSystemState(adapter, 'ip_address', ipAddress);

		const subnet = int2ipAddress(rawValues[92]);
		await setChangedSystemState(adapter, 'subnet', subnet);

		const broadcastAddress = int2ipAddress(rawValues[93]);
		await setChangedSystemState(adapter, 'broadcast_address', broadcastAddress);

		const gateway = int2ipAddress(rawValues[94]);
		await setChangedSystemState(adapter, 'standard_gateway', gateway);

		const hpTypeIndex = rawValues[78];
		const hpTypeString = resolveCode('hp_type', hpTypeIndex, lang).label;
		await setChangedSystemState(adapter, 'heatpump_type', hpTypeString);
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`Error updating system information: ${msg}`, 'error', adapter);
	}
}

/**
 * Formatiert eine Dauer in Sekunden sowohl kompakt (`[Xd ]HH:MM:SS`) als auch als
 * lokalisierten Klartext (`X Tage Y Stunden Z Minuten W Sekunden`).
 *
 * @param totalSeconds - Dauer in Sekunden (negative/ungültige Werte werden als `0` behandelt).
 * @param lang - Ausgabesprache (`'de'` oder `'en'`).
 * @returns Objekt mit kompakter Zeitdarstellung (`compact`) und ausführlichem Text (`text`).
 */
function formatDurationDetailed(totalSeconds: number, lang: 'de' | 'en'): { compact: string; text: string } {
	const safeSec = Number.isFinite(totalSeconds) && totalSeconds > 0 ? Math.floor(totalSeconds) : 0;
	const d = Math.floor(safeSec / 86400);
	const h = Math.floor((safeSec % 86400) / 3600);
	const m = Math.floor((safeSec % 3600) / 60);
	const s = safeSec % 60;

	const hms = `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
	const compact = d > 0 ? `${d}d ${hms}` : hms;

	const dText = lang === 'de' ? (d === 1 ? 'Tag' : 'Tage') : d === 1 ? 'day' : 'days';
	const hText = lang === 'de' ? (h === 1 ? 'Stunde' : 'Stunden') : h === 1 ? 'hour' : 'hours';
	const mText = lang === 'de' ? (m === 1 ? 'Minute' : 'Minuten') : m === 1 ? 'minute' : 'minutes';
	const sText = lang === 'de' ? (s === 1 ? 'Sekunde' : 'Sekunden') : s === 1 ? 'second' : 'seconds';

	const parts: string[] = [];
	if (d > 0) {
		parts.push(`${d} ${dText}`);
	}
	parts.push(`${h} ${hText}`, `${m} ${mText}`, `${s} ${sText}`);

	return { compact, text: parts.join(' ') };
}
