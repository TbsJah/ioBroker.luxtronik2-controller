import type { AdapterInstance } from '@iobroker/adapter-core';

const STRICT_NUMBER_REGEX = /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/;
const MAX_FUTURE_SKEW_MS = 60_000;
const MAX_NODE_TIMEOUT_MS = 2_147_483_647;

/** Maschinenlesbarer Ablehnungsgrund bei fehlgeschlagener Sensorvalidierung. */
export type ReliableNumberFailureReason =
	| 'missing'
	| 'bad_quality'
	| 'unconfirmed'
	| 'invalid_type'
	| 'invalid_number'
	| 'invalid_timestamp'
	| 'future_timestamp'
	| 'stale'
	| 'out_of_range'
	| 'unit_mismatch';

/** Erfolgreiches Ergebnis einer strikten, regelungstauglichen Sensorvalidierung. */
export interface ReliableNumberSuccess {
	/** Kennzeichnet die Validierung als erfolgreich */
	ok: true;
	/** Geprüfter endlicher Zahlenwert (echte `0` bleibt unverändert `0`) */
	value: number;
	/** Qualitätskennzeichen des States (`0` = gut) */
	quality: number;
	/** Bestätigungsstatus (`ack`), sofern vorhanden */
	ack: boolean | null;
	/** Zeitstempel des States in Unix-Millisekunden oder null */
	ts: number | null;
	/** Messwertalter in Millisekunden oder null bei fehlendem Zeitstempel */
	ageMs: number | null;
	/** Normalisierte Einheit, sofern geprüft, sonst null */
	unit: string | null;
}

/** Fehlgeschlagenes Ergebnis einer strikten Sensorvalidierung. */
export interface ReliableNumberFailure {
	/** Kennzeichnet die Validierung als fehlgeschlagen */
	ok: false;
	/** Strukturierter Ablehnungsgrund (trennt `missing`, `invalid_number`, `bad_quality`, `stale` usw.) */
	reason: ReliableNumberFailureReason;
	/** Technische Detailangabe für Protokoll und Diagnose */
	detail: string;
}

/** Diskriminiertes Ergebnis der Funktion `readReliableNumberState()`. */
export type ReliableNumberResult = ReliableNumberSuccess | ReliableNumberFailure;

/** Optionen für die gemeinsame, zyklenfreie Sensorvalidierung (`readReliableNumberState`). */
export interface ReliableNumberOptions {
	/** Untere zulässige Plausibilitätsgrenze (inklusive) */
	min?: number;
	/** Obere zulässige Plausibilitätsgrenze (inklusive) */
	max?: number;
	/** Wenn true, sind ausschließlich Ganzzahlen zulässig */
	integer?: boolean;
	/** Maximal zulässiges Sensoralter in Millisekunden (`<= 0` oder `undefined` deaktiviert Altersprüfung) */
	maxAgeMs?: number;
	/** Ob `ack !== false` erzwungen wird (Standard: true) */
	requireAck?: boolean;
	/** Ob ein gültiger Zeitstempel zwingend vorhanden sein muss (Standard: false) */
	requireTimestamp?: boolean;
	/** Optional erwartete physikalische Einheit (z. B. `'W'`, `'kW'`, `'°C'`, `'kWh'`) */
	expectedUnit?: string;
	/** Tatsächliche Einheit aus `obj.common.unit` zum Abgleich gegen `expectedUnit` */
	actualUnit?: string | null;
	/** Referenzzeitpunkt in Unix-Millisekunden (Standard: `Date.now()`) */
	nowMs?: number;
}

/** Klassifizierter Abschlussgrund einer asynchronen Wartephase (`delayWithStatus`). */
export type DelayFinishReason = 'completed' | 'aborted' | 'deadline_exceeded' | 'timer_unavailable' | 'zero_duration';

/** Optionen für abbrechbare und zeitlich begrenzte Adapter-Delays. */
export interface DelayOptions {
	/** Optionales `AbortSignal` zum sofortigen Abbruch vor oder während der Wartezeit */
	signal?: AbortSignal;
	/** Optionaler absoluter Frist-Zeitpunkt in Unix-Millisekunden (`Date.now()`) */
	deadlineMs?: number;
	/** Wenn true, wirft `delay()`/`delayWithStatus()` bei Abbruch einen Fehler statt sauber aufzulösen */
	throwOnAbort?: boolean;
	/** Wenn true, wirft `delay()`/`delayWithStatus()` bei nicht verfügbarem Adapter-Timer (`setTimeout === undefined`) */
	rejectOnUnavailableTimer?: boolean;
}

/** Strukturiertes Ergebnis eines Aufrufs von `delayWithStatus()`. */
export interface DelayResult {
	/** True nur dann, wenn die geplante Wartezeit regulär abgelaufen ist */
	completed: boolean;
	/** Eindeutiger Abschlussgrund der Wartephase */
	reason: DelayFinishReason;
	/** Tatsächlich vergangene Wartezeit in Millisekunden */
	elapsedMs: number;
}

/** Aktive Abbruch-Callbacks laufender Delays je Adapter-Instanz (für sofortigen Shutdown-Abbruch) */
const activeDelayAborters = new WeakMap<AdapterInstance, Set<() => void>>();

/**
 * Registriert einen Abbruch-Callback für ein laufendes Delay einer Adapter-Instanz.
 *
 * @param adapter - Laufende Adapter-Instanz.
 * @param abortFn - Callback zum sofortigen Beenden des Delays.
 * @returns Deregistrierungs-Funktion.
 */
function registerActiveDelay(adapter: AdapterInstance, abortFn: () => void): () => void {
	let set = activeDelayAborters.get(adapter);
	if (!set) {
		set = new Set<() => void>();
		activeDelayAborters.set(adapter, set);
	}
	set.add(abortFn);
	return () => {
		set?.delete(abortFn);
	};
}

/**
 * Normalisiert eine Einheitenangabe für case- und leerzeichenunabhängige Vergleiche.
 *
 * @param unit - Rohe Einheitenangabe.
 * @returns Normalisierte Einheit oder null.
 */
function normalizeUnitString(unit: unknown): string | null {
	if (typeof unit !== 'string') {
		return null;
	}
	const norm = unit.trim().toLowerCase().replace(/\s+/g, '');
	return norm !== '' ? norm : null;
}

/**
 * Parst eine vollständige endliche Zahl (Zahl oder Zahlenstring mit Punkt/Komma) ohne tolerierten Resttext.
 * Lehnt Booleans, Leerstrings, Resttext (z. B. `"12abc"`), `NaN` und `Infinity` strikt ab.
 *
 * @param raw - Roher Eingabewert.
 * @returns Endliche Zahl oder null.
 */
export function parseStrictFiniteNumber(raw: unknown): number | null {
	if (typeof raw === 'number') {
		return Number.isFinite(raw) ? raw : null;
	}
	if (typeof raw === 'string') {
		const trimmed = raw.trim();
		if (trimmed === '' || !STRICT_NUMBER_REGEX.test(trimmed)) {
			return null;
		}
		const parsed = Number(trimmed.replace(',', '.'));
		return Number.isFinite(parsed) ? parsed : null;
	}
	return null;
}

/**
 * Prüft, ob ein ioBroker-State vorhanden ist und ein gutes Qualitätskennzeichen (`q === undefined`, `null` oder `0`) besitzt.
 *
 * @param state - Gelesener ioBroker-State.
 * @returns true bei guter Qualität.
 */
export function hasGoodStateQuality(state: ioBroker.State | null | undefined): boolean {
	return Boolean(state && (state.q === undefined || state.q === null || state.q === 0));
}

/**
 * Prüft, ob ein ioBroker-State nicht als unbestätigte Anforderung (`ack === false`) markiert ist.
 *
 * @param state - Gelesener ioBroker-State.
 * @returns true, wenn der State existiert und `ack !== false` gilt.
 */
export function hasConfirmedState(state: ioBroker.State | null | undefined): boolean {
	return Boolean(state && state.ack !== false);
}

/**
 * Ermittelt das Alter eines ioBroker-States anhand seines Zeitstempels (`ts`) in Millisekunden.
 *
 * @param state - Gelesener ioBroker-State.
 * @param nowMs - Referenzzeitpunkt in Unix-Millisekunden.
 * @returns Alter in Millisekunden (kann bei Zukunfts-Zeitstempeln negativ sein) oder null bei fehlendem/ungültigem `ts`.
 */
export function getStateAgeMs(state: ioBroker.State | null | undefined, nowMs = Date.now()): number | null {
	if (!state || typeof state.ts !== 'number' || !Number.isFinite(state.ts) || state.ts <= 0) {
		return null;
	}
	return nowMs - state.ts;
}

/**
 * Prüft kombiniert Qualität (`q === 0`) und Frische (`ts`) eines ioBroker-States.
 *
 * @param state - Gelesener ioBroker-State.
 * @param maxAgeMs - Maximal zulässiges Alter in Millisekunden (`<= 0` deaktiviert Altersprüfung).
 * @param nowMs - Referenzzeitpunkt in Unix-Millisekunden.
 * @returns true, wenn Qualität und Frische zulässig sind.
 */
export function isStateFresh(state: ioBroker.State | null | undefined, maxAgeMs: number, nowMs = Date.now()): boolean {
	if (!hasGoodStateQuality(state)) {
		return false;
	}
	if (!Number.isFinite(maxAgeMs) || maxAgeMs <= 0) {
		return true;
	}
	const ageMs = getStateAgeMs(state, nowMs);
	if (ageMs === null) {
		return true;
	}
	return ageMs <= maxAgeMs && ageMs >= -MAX_FUTURE_SKEW_MS;
}

/**
 * Zuverlässiger, regelungstauglicher Sensorleser mit Prüfung auf Vorhandensein, Qualität (`q === 0`),
 * Bestätigung (`ack`), strenges Zahlenformat, Zeitstempel/Frische, Plausibilitätsgrenzen und Einheit.
 * Trennt fehlende Werte, ungültige Werte und eine echte `0` eindeutig voneinander.
 *
 * @param state - Der gelesene ioBroker-State.
 * @param options - Validierungsoptionen (`min`, `max`, `maxAgeMs`, `requireAck`, `expectedUnit`, `actualUnit`).
 * @returns Diskriminiertes Validierungsergebnis (`ok: true` oder strukturierter Ablehnungsgrund).
 */
export function readReliableNumberState(
	state: ioBroker.State | null | undefined,
	options: ReliableNumberOptions = {},
): ReliableNumberResult {
	if (!state || state.val === null || state.val === undefined || state.val === '') {
		return { ok: false, reason: 'missing', detail: `val=${String(state?.val)}` };
	}

	if (!hasGoodStateQuality(state)) {
		const qDetail =
			typeof state.q === 'number' && Number.isFinite(state.q) ? `0x${state.q.toString(16)}` : String(state.q);
		return { ok: false, reason: 'bad_quality', detail: `q=${qDetail}` };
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

	const nowMs = options.nowMs ?? Date.now();
	let ts: number | null = null;
	let ageMs: number | null = null;

	if (state.ts !== undefined && state.ts !== null) {
		if (typeof state.ts !== 'number' || !Number.isFinite(state.ts) || state.ts <= 0) {
			return { ok: false, reason: 'invalid_timestamp', detail: `ts=${String(state.ts)}` };
		}
		ts = state.ts;
		ageMs = nowMs - state.ts;
		if (ageMs < -MAX_FUTURE_SKEW_MS) {
			return {
				ok: false,
				reason: 'future_timestamp',
				detail: `future=${Math.round(-ageMs / 1000)}s`,
			};
		}
		if (options.maxAgeMs !== undefined && Number.isFinite(options.maxAgeMs) && options.maxAgeMs > 0) {
			if (ageMs > options.maxAgeMs) {
				return {
					ok: false,
					reason: 'stale',
					detail: `age=${Math.round(ageMs / 1000)}s>max=${Math.round(options.maxAgeMs / 1000)}s`,
				};
			}
		}
	} else if (options.requireTimestamp === true) {
		return { ok: false, reason: 'invalid_timestamp', detail: 'ts=missing' };
	}

	const expectedUnit = normalizeUnitString(options.expectedUnit);
	const actualUnit = normalizeUnitString(options.actualUnit);
	if (expectedUnit && actualUnit && expectedUnit !== actualUnit) {
		return {
			ok: false,
			reason: 'unit_mismatch',
			detail: `expected=${expectedUnit},actual=${actualUnit}`,
		};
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
		quality: typeof state.q === 'number' && Number.isFinite(state.q) ? state.q : 0,
		ack: typeof state.ack === 'boolean' ? state.ack : null,
		ts,
		ageMs: ageMs !== null ? Math.max(0, ageMs) : null,
		unit: actualUnit ?? expectedUnit,
	};
}

/**
 * Extrahiert eine endliche Zahl aus einem ioBroker-State für reine Anzeige- oder Fallback-Zwecke.
 * Hinweis: Dies ist KEINE operative Sensorvalidierung (prüft weder `q`, `ack`, `ts` noch Einheit).
 * Für Regelungs- und Sicherheitsentscheidungen stets `readReliableNumberState()` verwenden!
 *
 * @param state - Der abgerufene ioBroker-State.
 * @param fallback - Der Fallback-Wert bei fehlendem oder ungültigem Wert (Standard: `0`).
 * @returns Die strikt geparste Zahl oder der Fallback-Wert.
 */
export function getNumber(state: ioBroker.State | null | undefined, fallback = 0): number {
	const parsed = parseStrictFiniteNumber(state?.val);
	return parsed !== null ? parsed : fallback;
}

/**
 * Bricht alle aktuell wartenden `delay()`- / `delayWithStatus()`-Aufrufe einer Adapter-Instanz
 * sofort ab und gibt deren Timer frei (z. B. beim Adapter-Shutdown in `onUnload`).
 *
 * @param adapter - Die beendete Adapter-Instanz.
 */
export function abortAdapterDelays(adapter: AdapterInstance): void {
	const aborters = activeDelayAborters.get(adapter);
	if (!aborters || aborters.size === 0) {
		return;
	}
	const copy = Array.from(aborters);
	aborters.clear();
	for (const abortFn of copy) {
		try {
			abortFn();
		} catch {
			// Bereits beendet
		}
	}
}

/**
 * Erzeugt eine abbrechbare und fristbegrenzte Wartephase mit explizitem Rückgabestatus.
 * - Unterstützt `AbortSignal`, absolute Frist (`deadlineMs`) und `abortAdapterDelays(adapter)`.
 * - Definiert das Verhalten bei nicht verfügbarem Adapter-Timer (`setTimeout` liefert `undefined`)
 *   eindeutig über `reason: 'timer_unavailable'` (oder Rejection bei `rejectOnUnavailableTimer: true`).
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @param ms - Die gewünschte Wartezeit in Millisekunden.
 * @param options - Optionale Abbruch-, Frist- und Fehleroptionen.
 * @returns Strukturiertes `DelayResult` mit Abschlussgrund und tatsächlicher Wartezeit.
 */
export function delayWithStatus(
	adapter: AdapterInstance,
	ms: number,
	options: DelayOptions = {},
): Promise<DelayResult> {
	const startTs = Date.now();
	const { signal, deadlineMs, throwOnAbort = false, rejectOnUnavailableTimer = false } = options;

	if (signal?.aborted) {
		if (throwOnAbort) {
			return Promise.reject(
				signal.reason instanceof Error ? signal.reason : new Error('Delay aborted before start'),
			);
		}
		return Promise.resolve({ completed: false, reason: 'aborted', elapsedMs: 0 });
	}

	if (!Number.isFinite(ms) || ms <= 0) {
		return Promise.resolve({ completed: true, reason: 'zero_duration', elapsedMs: 0 });
	}

	let effectiveMs = Math.min(Math.round(ms), MAX_NODE_TIMEOUT_MS);
	let hitDeadline = false;

	if (deadlineMs !== undefined && Number.isFinite(deadlineMs)) {
		const remainingToDeadline = Math.floor(deadlineMs - startTs);
		if (remainingToDeadline <= 0) {
			return Promise.resolve({ completed: false, reason: 'deadline_exceeded', elapsedMs: 0 });
		}
		if (remainingToDeadline < effectiveMs) {
			effectiveMs = remainingToDeadline;
			hitDeadline = true;
		}
	}

	return new Promise<DelayResult>((resolve, reject) => {
		let settled = false;
		let handle: ioBroker.Timeout | undefined;
		let onSignalAbort: (() => void) | null = null;
		let unregisterInstanceAbort: (() => void) | null = null;

		const cleanup = (): void => {
			if (handle !== undefined) {
				try {
					adapter.clearTimeout(handle);
				} catch {
					// Timer bereits abgelaufen oder Adapter im Shutdown
				}
				handle = undefined;
			}
			if (signal && onSignalAbort) {
				signal.removeEventListener('abort', onSignalAbort);
				onSignalAbort = null;
			}
			if (unregisterInstanceAbort) {
				unregisterInstanceAbort();
				unregisterInstanceAbort = null;
			}
		};

		const finish = (completed: boolean, reason: DelayFinishReason, shouldReject = false, errMsg?: string): void => {
			if (settled) {
				return;
			}
			settled = true;
			cleanup();
			const elapsedMs = Math.max(0, Date.now() - startTs);
			if (shouldReject) {
				reject(new Error(errMsg ?? `Delay interrupted (${reason})`));
				return;
			}
			resolve({ completed, reason, elapsedMs });
		};

		onSignalAbort = (): void => {
			const msg = signal?.reason instanceof Error ? signal.reason.message : 'Delay aborted';
			finish(false, 'aborted', throwOnAbort, msg);
		};

		if (signal) {
			signal.addEventListener('abort', onSignalAbort, { once: true });
		}

		unregisterInstanceAbort = registerActiveDelay(adapter, () => {
			finish(false, 'aborted', throwOnAbort, 'Adapter delay aborted due to shutdown');
		});

		try {
			handle = adapter.setTimeout(() => {
				handle = undefined;
				if (hitDeadline) {
					finish(false, 'deadline_exceeded');
				} else {
					finish(true, 'completed');
				}
			}, effectiveMs);
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : String(err);
			finish(false, 'timer_unavailable', rejectOnUnavailableTimer, `Adapter timer unavailable: ${msg}`);
			return;
		}

		if (handle === undefined) {
			finish(false, 'timer_unavailable', rejectOnUnavailableTimer, 'Adapter timer unavailable (shutdown)');
		}
	});
}

/**
 * Erzeugt eine abwärtskompatible, abbrechbare asynchrone Pause unter Nutzung des ioBroker-Timeouts.
 * Löst bei Shutdown (`setTimeout === undefined`), `AbortSignal`, Fristablauf oder `abortAdapterDelays()`
 * unmittelbar auf, sodass Warteschlangen und Shutdown nicht festgehalten werden.
 *
 * @param adapter - Die Instanz des ioBroker-Adapters.
 * @param ms - Die Wartezeit in Millisekunden.
 * @param options - Optionale Abbruch- oder Frist-Parameter.
 * @returns Ein Promise, das nach Ablauf oder Abbruch aufgelöst wird.
 */
export async function delay(adapter: AdapterInstance, ms: number, options?: DelayOptions): Promise<void> {
	await delayWithStatus(adapter, ms, options);
}
