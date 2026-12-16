/** Maximale signierte 32-Bit-Unix-Sekunde (2038-01-19T03:14:07Z) für Luxtronik-Parameter. */
export const MAX_INT32_UNIX_SECONDS = 2147483647;

/** Schwellwert zur Unterscheidung zwischen Unix-Sekunden und Unix-Millisekunden. */
export const UNIX_MS_THRESHOLD = 1e11;

/** Zeitzonen-Interpretationsmodus für naive Datumsstrings ohne expliziten Offset. */
export type CalendarTimezoneMode = 'utc' | 'local';

/** Zeitbezug eines Zeitstempels für einheitliche Backend- und UI-Darstellung. */
export type TimestampReference = 'device_utc' | 'host_local' | 'browser_local';

/** Unterstützte Ausgabesprache für formatierte Zeit- und Statustexte. */
export type ConvertDisplayLanguage = 'en' | 'de';

/** Semantische Klassifikation eines formatierten Zeit- oder Zeitstempelwerts. */
export type FormattedTimeKind = 'value' | 'reset' | 'missing' | 'invalid';

/** Unterstützte explizite Leistungseinheiten ohne Betragsheuristik. */
export type PowerUnit = 'W' | 'kW' | 'MW';

/** Unterstützte explizite Energieeinheiten ohne Betragsheuristik. */
export type EnergyUnit = 'Wh' | 'kWh' | 'MWh';

/** Verbindliche Zeitstempel-Konventionen zwischen Luxtronik-Controller, Backend und Webkomponenten. */
export interface TimestampConventions {
	/** Einheit der Luxtronik-Hardware-Zeitstempel in CMD 3003/3004 (32-Bit-Unix-Sekunden, 0 = deaktiviert) */
	luxtronikParamUnit: 'unix_seconds_int32';
	/** Einheit der ioBroker-State- und Protokoll-Zeitstempel (`state.ts`, `info.lastUpdate`, `decision_log_json`) */
	iobrokerStateUnit: 'unix_milliseconds_utc';
	/** Hinweis zur Anzeige von Gerätezeit vs. Browser-/Hostzeit in der UI */
	displayRule: string;
}

/**
 * Gemeinsame Backend-/UI-Konvention für Zeitstempel.
 * - Luxtronik-Parameter (z. B. Urlaubsdaten, Fehlerspeicher) nutzen 32-Bit-Unix-Sekunden (`0` = Reset/deaktiviert).
 * - ioBroker-States (`state.ts`, `info.lastUpdate`, Entscheidungsprotokoll) nutzen UTC-Unix-Millisekunden.
 * - Die UI kennzeichnet Abweichungen zwischen Gerätezeit (UTC/Controller-Uhr) und lokaler Browserzeit explizit.
 */
export const TIMESTAMP_CONVENTIONS: Readonly<TimestampConventions> = {
	luxtronikParamUnit: 'unix_seconds_int32',
	iobrokerStateUnit: 'unix_milliseconds_utc',
	displayRule:
		'Always distinguish device time (controller clock/UTC) from browser/host local time; never treat 0, missing, and invalid values identically.',
};

/** Optionen für die Formatierung von Uhrzeiten und Laufzeitdauern. */
export interface TimeDisplayOptions {
	/** Ausgabesprache für Sonderzustände (`'de'` oder `'en'`, Standard: `'en'`) */
	language?: ConvertDisplayLanguage;
	/** Ob Sekundenanteile (`:SS`) ausgegeben werden (Standard: true) */
	includeSeconds?: boolean;
	/** Wenn true, wird der Wert `0` explizit als Rücksetzen/Aus (`kind: 'reset'`) gekennzeichnet */
	zeroMeansReset?: boolean;
	/** Benutzerdefinierter Anzeigetext für fehlende Werte (Standard: `'–'`) */
	missingText?: string;
	/** Benutzerdefinierter Anzeigetext für ungültige Werte */
	invalidText?: string;
	/** Benutzerdefinierter Anzeigetext für den Reset-Wert `0` */
	resetText?: string;
}

/** Strukturiertes Ergebnis einer Uhrzeit- oder Dauerformatierung. */
export interface FormattedTimeResult {
	/** Semantische Einordnung (`value`, `reset`, `missing`, `invalid`) */
	kind: FormattedTimeKind;
	/** Normierte Sekunden bei gültigem Wert oder Reset, sonst null */
	seconds: number | null;
	/** Anzeigetext für UI und Diagnose */
	text: string;
}

/** Optionen für die Formatierung eines Unix-Zeitstempels mit explizitem Zeitbezug. */
export interface TimestampFormatOptions {
	/** Zeitbezug der Formatierung (`device_utc`, `host_local`, `browser_local`; Standard: `'device_utc'`) */
	reference?: TimestampReference;
	/** Ausgabesprache für Sonderzustände (`'de'` oder `'en'`, Standard: `'en'`) */
	language?: ConvertDisplayLanguage;
	/** Ob Sekunden ausgegeben werden (Standard: true) */
	includeSeconds?: boolean;
	/** Ob der Zeitbezug (z. B. `UTC` / `Lokal`) im Anzeigetext sichtbar ergänzt wird (Standard: true) */
	includeReferenceLabel?: boolean;
	/** Wenn true, wird `0` als deaktiviert/Reset statt 1970-01-01 behandelt (Standard: true) */
	zeroMeansReset?: boolean;
}

/** Strukturiertes Ergebnis einer Zeitstempelformatierung mit explizitem Zeitbezug. */
export interface FormattedTimestampResult {
	/** Semantische Einordnung (`value`, `reset`, `missing`, `invalid`) */
	kind: FormattedTimeKind;
	/** Normierte Unix-Sekunden (Int32-geprüft) oder null */
	unixSeconds: number | null;
	/** Normierte Unix-Millisekunden oder null */
	unixMs: number | null;
	/** Verwendeter Zeitbezug (`device_utc`, `host_local`, `browser_local`) */
	reference: TimestampReference;
	/** ISO-8601-UTC-Darstellung bei gültigem Zeitstempel, sonst null */
	isoUtc: string | null;
	/** Formatierter Anzeigetext inkl. sauber getrennter Sonderzustände */
	text: string;
}

/** Optionale Erweiterungen für den abwärtskompatiblen Helfer `formatTimerSecondsToTime()`. */
export interface LegacyTimerFormatOptions {
	/** Wenn true, werden fehlende, ungültige und 0-Reset-Werte nicht auf `'00:00:00'` reduziert */
	distinguishSpecialStates?: boolean;
	/** Ausgabesprache für Sonderzustände (`'de'` oder `'en'`, Standard: `'en'`) */
	language?: ConvertDisplayLanguage;
	/** Wenn true (zusammen mit `distinguishSpecialStates`), wird `0` als Reset markiert */
	zeroMeansReset?: boolean;
}

const STRICT_NUMBER_REGEX = /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/;
const ISO_OFFSET_DATETIME_REGEX =
	/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|([+-])(\d{2}):(\d{2}))$/;

const POWER_UNIT_TO_WATTS: Readonly<Record<PowerUnit, number>> = {
	W: 1,
	kW: 1000,
	MW: 1_000_000,
};

const ENERGY_UNIT_TO_WH: Readonly<Record<EnergyUnit, number>> = {
	Wh: 1,
	kWh: 1000,
	MWh: 1_000_000,
};

/**
 * Parst eine vollständige endliche Zahl (mit Punkt oder Komma) ohne Resttext.
 *
 * @param raw - Zu parsender Rohwert.
 * @returns Endliche Zahl oder null.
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
		const parsed = Number(trimmed.replace(',', '.'));
		return Number.isFinite(parsed) ? parsed : null;
	}
	return null;
}

/**
 * Prüft, ob ein Eingabewert semantisch leer/fehlend ist (`null`, `undefined`, Leerstring).
 *
 * @param raw - Zu prüfender Rohwert.
 * @returns true, wenn kein Wert vorliegt.
 */
function isMissingValue(raw: unknown): boolean {
	if (raw === null || raw === undefined) {
		return true;
	}
	return typeof raw === 'string' && raw.trim() === '';
}

/**
 * Konvertiert einen strikten Uhrzeit-String (`HH:MM` oder `HH:MM:SS`) für Schaltuhr-Slots
 * in Sekunden seit Mitternacht (`0` bis `86400`).
 * Akzeptiert `00:00(:00)` bis `23:59:59` sowie exakt `24:00(:00)` als Tagesende und lehnt
 * `24:01`, längere Laufzeiten, Resttext sowie ungültige Werte strikt mit `NaN` ab.
 *
 * @param timeStr - Uhrzeitstring aus einem Schaltuhr-Slot oder ioBroker-State.
 * @returns Sekunden seit Mitternacht (`0..86400`) oder `NaN` bei ungültiger Eingabe.
 */
export function clockTimeToSeconds(timeStr: unknown): number {
	if (typeof timeStr !== 'string') {
		return NaN;
	}

	const trimmed = timeStr.trim();
	const timeMatch = trimmed.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
	if (!timeMatch) {
		return NaN;
	}

	const h = Number(timeMatch[1]);
	const m = Number(timeMatch[2]);
	const s = timeMatch[3] !== undefined ? Number(timeMatch[3]) : 0;

	if (!Number.isInteger(h) || !Number.isInteger(m) || !Number.isInteger(s)) {
		return NaN;
	}
	if (h < 0 || h > 24 || m < 0 || m > 59 || s < 0 || s > 59) {
		return NaN;
	}
	if (h === 24 && (m !== 0 || s !== 0)) {
		return NaN;
	}

	return h * 3600 + m * 60 + s;
}

/**
 * Konvertiert eine Laufzeitdauer (`H:MM`, `HH:MM(:SS)` bis `9999:59:59`) strikt in Sekunden.
 * Nicht für Schaltuhr-Uhrzeiten verwenden (dafür `clockTimeToSeconds()` nutzen).
 *
 * @param durationStr - Dauer-String aus einem ioBroker-State.
 * @returns Laufzeitdauer in Sekunden oder `NaN` bei ungültiger Eingabe.
 */
export function durationStringToSeconds(durationStr: unknown): number {
	if (typeof durationStr !== 'string') {
		return NaN;
	}

	const trimmed = durationStr.trim();
	const durationMatch = trimmed.match(/^(\d{1,4}):(\d{2})(?::(\d{2}))?$/);
	if (!durationMatch) {
		return NaN;
	}

	const h = Number(durationMatch[1]);
	const m = Number(durationMatch[2]);
	const s = durationMatch[3] !== undefined ? Number(durationMatch[3]) : 0;

	if (!Number.isInteger(h) || !Number.isInteger(m) || !Number.isInteger(s)) {
		return NaN;
	}
	if (h < 0 || h > 9999 || m < 0 || m > 59 || s < 0 || s > 59) {
		return NaN;
	}

	return h * 3600 + m * 60 + s;
}

/**
 * Konvertiert einen ioBroker Zeit-String (`HH:MM` oder `HH:MM:SS`) strikt in Luxtronik-Sekunden.
 * Delegiert je nach `allowDuration` ausdrücklich an `durationStringToSeconds()` (Laufzeitdauer)
 * oder `clockTimeToSeconds()` (Schaltuhr-Uhrzeit `00:00–24:00`).
 *
 * @param timeStr - Der Zeitstring aus dem ioBroker-State.
 * @param allowDuration - `true` für Laufzeitdauern (> 24 h zulässig), `false` (Standard) für Uhrzeiten (`00:00–24:00`).
 * @returns Die Zeit in Sekunden oder `NaN` bei ungültiger Eingabe.
 */
export function timeStringToSeconds(timeStr: unknown, allowDuration = false): number {
	return allowDuration ? durationStringToSeconds(timeStr) : clockTimeToSeconds(timeStr);
}

/**
 * Prüft Kalender- und Uhrzeitkomponenten gegen Schaltjahr- und Monatsüberläufe (ohne Int32-Obergrenze).
 *
 * @param year - 4-stelliges Jahr (`1970..2099`).
 * @param month - Monat (`1..12`).
 * @param day - Tag (`1..31`).
 * @param hour - Stunde (`0..23`).
 * @param minute - Minute (`0..59`).
 * @param second - Sekunde (`0..59`).
 * @returns true, wenn alle Komponenten ein gültiges Kalenderdatum mit Uhrzeit bilden.
 */
function hasValidCalendarComponents(
	year: number,
	month: number,
	day: number,
	hour = 0,
	minute = 0,
	second = 0,
): boolean {
	if (
		!Number.isInteger(year) ||
		!Number.isInteger(month) ||
		!Number.isInteger(day) ||
		!Number.isInteger(hour) ||
		!Number.isInteger(minute) ||
		!Number.isInteger(second)
	) {
		return false;
	}
	if (year < 1970 || year > 2099 || month < 1 || month > 12 || day < 1 || day > 31) {
		return false;
	}
	if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) {
		return false;
	}

	const check = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
	return (
		check.getUTCFullYear() === year &&
		check.getUTCMonth() === month - 1 &&
		check.getUTCDate() === day &&
		check.getUTCHours() === hour &&
		check.getUTCMinutes() === minute &&
		check.getUTCSeconds() === second
	);
}

/**
 * Validiert ein UTC-Kalenderdatum (inkl. Schaltjahre) und liefert den Int32-begrenzten Unix-Timestamp in Sekunden.
 *
 * @param year - Jahr (4-stellig).
 * @param month - Monat (`1..12`).
 * @param day - Tag (`1..31`).
 * @param hour - Stunde (`0..23`).
 * @param minute - Minute (`0..59`).
 * @param second - Sekunde (`0..59`).
 * @returns Unix-Timestamp in Sekunden (`0..2147483647`) oder `NaN` bei ungültigem Datum/Überlauf.
 */
function buildValidatedUtcSeconds(year: number, month: number, day: number, hour = 0, minute = 0, second = 0): number {
	if (!hasValidCalendarComponents(year, month, day, hour, minute, second)) {
		return NaN;
	}
	const ms = Date.UTC(year, month - 1, day, hour, minute, second);
	const seconds = Math.floor(ms / 1000);
	return seconds >= 0 && seconds <= MAX_INT32_UNIX_SECONDS ? seconds : NaN;
}

/**
 * Validiert ein lokales Kalenderdatum (Host-/Browser-Zeitzone) inkl. Prüfung auf nicht existierende
 * Uhrzeiten beim Sommerzeit-Sprung (DST) und liefert den Int32-begrenzten Unix-Timestamp in Sekunden.
 *
 * @param year - Jahr (4-stellig).
 * @param month - Monat (`1..12`).
 * @param day - Tag (`1..31`).
 * @param hour - Stunde (`0..23`).
 * @param minute - Minute (`0..59`).
 * @param second - Sekunde (`0..59`).
 * @returns Unix-Timestamp in Sekunden (`0..2147483647`) oder `NaN` bei ungültigem/nicht existentem lokalen Datum.
 */
function buildValidatedLocalSeconds(
	year: number,
	month: number,
	day: number,
	hour = 0,
	minute = 0,
	second = 0,
): number {
	if (!hasValidCalendarComponents(year, month, day, hour, minute, second)) {
		return NaN;
	}
	const dt = new Date(year, month - 1, day, hour, minute, second, 0);
	if (
		dt.getFullYear() !== year ||
		dt.getMonth() !== month - 1 ||
		dt.getDate() !== day ||
		dt.getHours() !== hour ||
		dt.getMinutes() !== minute ||
		dt.getSeconds() !== second
	) {
		// Fängt u. a. übersprungene lokale Uhrzeiten bei Sommerzeit-Umstellung ab
		return NaN;
	}
	const ms = dt.getTime();
	if (!Number.isFinite(ms) || ms < 0) {
		return NaN;
	}
	const seconds = Math.floor(ms / 1000);
	return seconds >= 0 && seconds <= MAX_INT32_UNIX_SECONDS ? seconds : NaN;
}

/**
 * Normalisiert einen numerischen oder ganzzahligen Unix-Zeitstempel (Sekunden oder Millisekunden)
 * auf Unix-Sekunden unter Beachtung der 32-Bit-Int32-Grenze (optional).
 *
 * @param raw - Numerischer Zeitstempel oder reiner Ganzzahl-String (`0` = Reset erlaubt).
 * @param enforceInt32 - Ob die Luxtronik-Int32-Obergrenze (`2147483647`) erzwungen wird (Standard: true).
 * @returns Normierte Unix-Sekunden oder null bei ungültiger Eingabe.
 */
export function normalizeUnixTimestampSeconds(raw: unknown, enforceInt32 = true): number | null {
	let numeric: number;
	if (typeof raw === 'number') {
		numeric = raw;
	} else if (typeof raw === 'string') {
		const trimmed = raw.trim();
		if (!/^\d+$/.test(trimmed)) {
			return null;
		}
		numeric = Number(trimmed);
	} else {
		return null;
	}

	if (!Number.isFinite(numeric) || numeric < 0) {
		return null;
	}

	const seconds = numeric > UNIX_MS_THRESHOLD ? Math.floor(numeric / 1000) : Math.floor(numeric);
	if (!Number.isFinite(seconds) || seconds < 0) {
		return null;
	}
	if (enforceInt32 && seconds > MAX_INT32_UNIX_SECONDS) {
		return null;
	}
	return seconds;
}

/**
 * Normalisiert einen numerischen Unix-Zeitstempel (Sekunden oder Millisekunden) oder ISO-String
 * einheitlich in ioBroker-konforme UTC-Unix-Millisekunden.
 *
 * @param raw - Rohzeitstempel (Unix-Sekunden, Unix-Millisekunden oder ISO-8601-String).
 * @returns Unix-Millisekunden (UTC) oder null bei ungültiger Eingabe.
 */
export function normalizeUnixTimestampMs(raw: unknown): number | null {
	if (typeof raw === 'number') {
		if (!Number.isFinite(raw) || raw < 0) {
			return null;
		}
		return raw > UNIX_MS_THRESHOLD ? Math.floor(raw) : Math.floor(raw * 1000);
	}
	if (typeof raw === 'string') {
		const trimmed = raw.trim();
		if (!trimmed) {
			return null;
		}
		if (/^\d+$/.test(trimmed)) {
			const num = Number(trimmed);
			if (!Number.isFinite(num) || num < 0) {
				return null;
			}
			return num > UNIX_MS_THRESHOLD ? Math.floor(num) : Math.floor(num * 1000);
		}
		const secs = dateStringToUnixSeconds(trimmed, 'utc');
		return Number.isFinite(secs) ? secs * 1000 : null;
	}
	return null;
}

/**
 * Interne Implementierung zur strikten Konvertierung von Datumsstrings/Timestamps in Unix-Sekunden
 * mit explizitem Zeitzonenmodus für naive Datumsangaben ohne Offset.
 *
 * @param dateVal - Datumswert (Zahl, Ganzzahl-String, `YYYY-MM-DD`, `DD.MM.YYYY` oder ISO-8601 mit Offset).
 * @param timezoneMode - `'utc'` (Geräte-/UTC-Datum) oder `'local'` (lokale Host-/Browserzeit) für naive Strings.
 * @returns Unix-Timestamp in Sekunden (`0..2147483647`, `0` zum Zurücksetzen) oder `NaN`.
 */
function parseDateToUnixSeconds(dateVal: unknown, timezoneMode: CalendarTimezoneMode): number {
	const numericSeconds = normalizeUnixTimestampSeconds(dateVal, true);
	if (numericSeconds !== null) {
		return numericSeconds;
	}

	if (typeof dateVal !== 'string') {
		return NaN;
	}

	const trimmed = dateVal.trim();
	if (trimmed === '') {
		return NaN;
	}

	const buildNaive = timezoneMode === 'local' ? buildValidatedLocalSeconds : buildValidatedUtcSeconds;

	// 1. Standard-Adapterformat: YYYY-MM-DD oder YYYY-MM-DD HH:mm(:ss)
	const isoNaiveMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
	if (isoNaiveMatch) {
		return buildNaive(
			Number(isoNaiveMatch[1]),
			Number(isoNaiveMatch[2]),
			Number(isoNaiveMatch[3]),
			isoNaiveMatch[4] !== undefined ? Number(isoNaiveMatch[4]) : 0,
			isoNaiveMatch[5] !== undefined ? Number(isoNaiveMatch[5]) : 0,
			isoNaiveMatch[6] !== undefined ? Number(isoNaiveMatch[6]) : 0,
		);
	}

	// 2. Deutsches Format: DD.MM.YYYY oder DD.MM.YYYY HH:mm(:ss)
	const deMatch = trimmed.match(/^(\d{2})\.(\d{2})\.(\d{4})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
	if (deMatch) {
		return buildNaive(
			Number(deMatch[3]),
			Number(deMatch[2]),
			Number(deMatch[1]),
			deMatch[4] !== undefined ? Number(deMatch[4]) : 0,
			deMatch[5] !== undefined ? Number(deMatch[5]) : 0,
			deMatch[6] !== undefined ? Number(deMatch[6]) : 0,
		);
	}

	// 3. Vollständiges ISO-8601 mit expliziter Zeitzonenangabe (Z oder ±HH:MM)
	const isoOffsetMatch = trimmed.match(ISO_OFFSET_DATETIME_REGEX);
	if (isoOffsetMatch) {
		const year = Number(isoOffsetMatch[1]);
		const month = Number(isoOffsetMatch[2]);
		const day = Number(isoOffsetMatch[3]);
		const hour = Number(isoOffsetMatch[4]);
		const minute = Number(isoOffsetMatch[5]);
		const second = isoOffsetMatch[6] !== undefined ? Number(isoOffsetMatch[6]) : 0;

		if (!hasValidCalendarComponents(year, month, day, hour, minute, second)) {
			return NaN;
		}

		// Offset-Bereich (±00:00 bis ±23:59) strikt prüfen
		if (isoOffsetMatch[8] !== 'Z') {
			const offHours = Number(isoOffsetMatch[10]);
			const offMinutes = Number(isoOffsetMatch[11]);
			if (offHours < 0 || offHours > 23 || offMinutes < 0 || offMinutes > 59) {
				return NaN;
			}
		}

		const parsedMs = Date.parse(trimmed);
		if (!Number.isFinite(parsedMs) || parsedMs < 0) {
			return NaN;
		}
		const seconds = Math.floor(parsedMs / 1000);
		return seconds >= 0 && seconds <= MAX_INT32_UNIX_SECONDS ? seconds : NaN;
	}

	return NaN;
}

/**
 * Konvertiert ein UTC-/Geräte-Kalenderdatum oder einen Zeitstempel strikt in Luxtronik-Unix-Sekunden.
 * Naive Datumsangaben ohne Zeitzonen-Offset werden ausdrücklich als UTC interpretiert.
 *
 * @param dateVal - Datumswert oder numerischer Unix-Timestamp (Sekunden oder Millisekunden).
 * @returns Unix-Timestamp in Sekunden (`0..2147483647`) oder `NaN` bei ungültiger Eingabe.
 */
export function utcDateStringToUnixSeconds(dateVal: unknown): number {
	return parseDateToUnixSeconds(dateVal, 'utc');
}

/**
 * Konvertiert ein lokales Kalenderdatum (Host-/Browser-Zeitzone) oder einen Zeitstempel strikt in Unix-Sekunden.
 * Naive Datumsangaben werden in der lokalen Zeitzone ausgewertet; übersprungene DST-Uhrzeiten liefern `NaN`.
 * Strings mit explizitem ISO-Offset (`Z` oder `±HH:MM`) behalten stets ihren angegebenen Offset.
 *
 * @param dateVal - Lokaler Datumswert oder numerischer Unix-Timestamp.
 * @returns Unix-Timestamp in Sekunden (`0..2147483647`) oder `NaN` bei ungültiger Eingabe.
 */
export function localDateStringToUnixSeconds(dateVal: unknown): number {
	return parseDateToUnixSeconds(dateVal, 'local');
}

/**
 * Konvertiert einen ioBroker Datums-/Zeitstempel-Wert (z. B. `"2026-07-15 00:00:00"`, `"2026-07-15"`,
 * `"15.07.2026"`, ISO-8601 oder numerische Unix-Sekunden/-Millisekunden) strikt in Luxtronik-Unix-Sekunden.
 * Liefert `NaN` bei ungültigen Eingaben, damit keine fehlerhaften Werte zur Hardware gelangen.
 *
 * @param dateVal - Der Datumswert aus dem ioBroker-State.
 * @param timezoneMode - Interpretation naiver Datumsstrings (`'utc'` Standard für Luxtronik-Kompatibilität, `'local'` für Ortszeit).
 * @returns Unix-Timestamp in Sekunden (`0` erlaubt zum Zurücksetzen) oder `NaN` bei ungültiger Eingabe.
 */
export function dateStringToUnixSeconds(dateVal: unknown, timezoneMode: CalendarTimezoneMode = 'utc'): number {
	return parseDateToUnixSeconds(dateVal, timezoneMode);
}

/**
 * Formatiert eine gültige, nicht-negative Sekundenzahl als `HH:MM` oder `HH:MM:SS`.
 *
 * @param totalSeconds - Validierte nicht-negative Ganzzahl in Sekunden.
 * @param includeSeconds - Ob `:SS` angehängt wird.
 * @returns Formatierter Zeitstring.
 */
function formatPositiveSeconds(totalSeconds: number, includeSeconds: boolean): string {
	const safeSeconds = Math.floor(totalSeconds);
	const hours = Math.floor(safeSeconds / 3600);
	const minutes = Math.floor((safeSeconds % 3600) / 60);
	const seconds = safeSeconds % 60;
	const hh = String(hours).padStart(2, '0');
	const mm = String(minutes).padStart(2, '0');
	return includeSeconds ? `${hh}:${mm}:${String(seconds).padStart(2, '0')}` : `${hh}:${mm}`;
}

/**
 * Formatiert eine Schaltuhr-Uhrzeit (`0..86400` Sekunden) und trennt ausdrücklich zwischen
 * fehlendem Wert (`missing`), Reset (`0` bei `zeroMeansReset`), ungültigem Wert (`invalid`) und normaler Uhrzeit.
 *
 * @param rawSeconds - Rohwert in Sekunden seit Mitternacht.
 * @param options - Darstellungsoptionen (Sprache, Sekundenanzeige, Reset-Markierung).
 * @returns Strukturiertes Formatierungsergebnis.
 */
export function formatClockSeconds(rawSeconds: unknown, options: TimeDisplayOptions = {}): FormattedTimeResult {
	const isDe = options.language === 'de';
	const includeSeconds = options.includeSeconds !== false;

	if (isMissingValue(rawSeconds)) {
		return {
			kind: 'missing',
			seconds: null,
			text: options.missingText ?? '–',
		};
	}

	const num = parseStrictFiniteNumber(rawSeconds);
	if (num === null || num < 0 || num > 86400) {
		return {
			kind: 'invalid',
			seconds: null,
			text: options.invalidText ?? (isDe ? 'Ungültig' : 'Invalid'),
		};
	}

	const wholeSeconds = Math.floor(num);
	if (wholeSeconds === 0 && options.zeroMeansReset === true) {
		return {
			kind: 'reset',
			seconds: 0,
			text: options.resetText ?? (isDe ? 'Zurückgesetzt (00:00)' : 'Reset (00:00)'),
		};
	}

	return {
		kind: 'value',
		seconds: wholeSeconds,
		text: formatPositiveSeconds(wholeSeconds, includeSeconds),
	};
}

/**
 * Formatiert eine Laufzeitdauer (`>= 0` Sekunden, auch `> 24 h`) und unterscheidet ausdrücklich
 * zwischen fehlendem Wert (`missing`), Reset (`0` bei `zeroMeansReset`), ungültiger Eingabe (`invalid`)
 * und gültiger Dauer (`value`).
 *
 * @param rawSeconds - Rohwert der Laufzeitdauer in Sekunden.
 * @param options - Darstellungsoptionen (Sprache, Sekundenanzeige, Reset-Markierung).
 * @returns Strukturiertes Formatierungsergebnis.
 */
export function formatDurationSeconds(rawSeconds: unknown, options: TimeDisplayOptions = {}): FormattedTimeResult {
	const isDe = options.language === 'de';
	const includeSeconds = options.includeSeconds !== false;

	if (isMissingValue(rawSeconds)) {
		return {
			kind: 'missing',
			seconds: null,
			text: options.missingText ?? '–',
		};
	}

	const num = parseStrictFiniteNumber(rawSeconds);
	if (num === null || num < 0) {
		return {
			kind: 'invalid',
			seconds: null,
			text: options.invalidText ?? (isDe ? 'Ungültig' : 'Invalid'),
		};
	}

	const wholeSeconds = Math.floor(num);
	if (wholeSeconds === 0 && options.zeroMeansReset === true) {
		return {
			kind: 'reset',
			seconds: 0,
			text: options.resetText ?? (isDe ? 'Aus / Reset (0s)' : 'Off / Reset (0s)'),
		};
	}

	return {
		kind: 'value',
		seconds: wholeSeconds,
		text: formatPositiveSeconds(wholeSeconds, includeSeconds),
	};
}

/**
 * Formatiert einen Unix-Zeitstempel (Sekunden oder Millisekunden) mit expliziter Kennzeichnung von
 * Gerätezeit (`device_utc`) vs. lokaler Host-/Browserzeit sowie getrennter Darstellung für `0` (Reset),
 * fehlende und ungültige Werte.
 *
 * @param rawTimestamp - Roher Zeitstempel (Sekunden, Millisekunden oder ISO-String).
 * @param options - Optionen für Zeitbezug, Sprache und Reset-Erkennung.
 * @returns Strukturiertes Zeitstempel-Formatierungsergebnis.
 */
export function formatUnixTimestamp(
	rawTimestamp: unknown,
	options: TimestampFormatOptions = {},
): FormattedTimestampResult {
	const reference: TimestampReference = options.reference ?? 'device_utc';
	const isDe = options.language === 'de';
	const includeSeconds = options.includeSeconds !== false;
	const includeReferenceLabel = options.includeReferenceLabel !== false;
	const zeroMeansReset = options.zeroMeansReset !== false;

	if (isMissingValue(rawTimestamp)) {
		return {
			kind: 'missing',
			unixSeconds: null,
			unixMs: null,
			reference,
			isoUtc: null,
			text: '–',
		};
	}

	const unixSeconds = dateStringToUnixSeconds(rawTimestamp, reference === 'device_utc' ? 'utc' : 'local');
	if (!Number.isFinite(unixSeconds)) {
		return {
			kind: 'invalid',
			unixSeconds: null,
			unixMs: null,
			reference,
			isoUtc: null,
			text: isDe ? 'Ungültig' : 'Invalid',
		};
	}

	if (unixSeconds === 0 && zeroMeansReset) {
		return {
			kind: 'reset',
			unixSeconds: 0,
			unixMs: 0,
			reference,
			isoUtc: null,
			text: isDe ? 'Deaktiviert (0)' : 'Disabled (0)',
		};
	}

	const unixMs = unixSeconds * 1000;
	const dt = new Date(unixMs);
	const useUtc = reference === 'device_utc';

	const y = useUtc ? dt.getUTCFullYear() : dt.getFullYear();
	const m = String((useUtc ? dt.getUTCMonth() : dt.getMonth()) + 1).padStart(2, '0');
	const d = String(useUtc ? dt.getUTCDate() : dt.getDate()).padStart(2, '0');
	const hh = String(useUtc ? dt.getUTCHours() : dt.getHours()).padStart(2, '0');
	const mm = String(useUtc ? dt.getUTCMinutes() : dt.getMinutes()).padStart(2, '0');
	const ss = String(useUtc ? dt.getUTCSeconds() : dt.getSeconds()).padStart(2, '0');

	const datePart = `${y}-${m}-${d}`;
	const timePart = includeSeconds ? `${hh}:${mm}:${ss}` : `${hh}:${mm}`;
	const refLabel = !includeReferenceLabel
		? ''
		: reference === 'device_utc'
			? isDe
				? ' (Gerätezeit/UTC)'
				: ' (Device/UTC)'
			: reference === 'browser_local'
				? isDe
					? ' (Browserzeit)'
					: ' (Browser local)'
				: isDe
					? ' (Lokalzeit)'
					: ' (Local)';

	return {
		kind: 'value',
		unixSeconds,
		unixMs,
		reference,
		isoUtc: dt.toISOString(),
		text: `${datePart} ${timePart}${refLabel}`,
	};
}

/**
 * Verwandelt Luxtronik-Rohsekunden (z. B. `60`) in einen `HH:MM:SS`-String (z. B. `"00:01:00"`).
 * Bleibt standardmäßig abwärtskompatibel; mit `options.distinguishSpecialStates = true` werden
 * fehlende Werte, Reset (`0`) und ungültige Eingaben nicht auf denselben Anzeigetext reduziert.
 *
 * @param totalSeconds - Die Sekunden seit Mitternacht bzw. Laufzeit in Sekunden.
 * @param options - Optionale Steuerung für strikte Sonderzustands-Ausgabe.
 * @returns Ein formatierter String im Format `HH:MM:SS` (oder expliziter Sondertext).
 */
export function formatTimerSecondsToTime(totalSeconds: number, options?: LegacyTimerFormatOptions): string {
	if (options?.distinguishSpecialStates) {
		return formatDurationSeconds(totalSeconds, {
			language: options.language,
			includeSeconds: true,
			zeroMeansReset: options.zeroMeansReset,
		}).text;
	}

	const numeric = Number(totalSeconds);
	const safeSeconds = Number.isFinite(numeric) ? Math.max(0, Math.floor(numeric)) : 0;
	return formatPositiveSeconds(safeSeconds, true);
}

/**
 * Parst eine explizite Leistungseinheiten-Zeichenkette (`W`, `kW`, `MW`) ohne Betragsheuristik.
 *
 * @param rawUnit - Einheitenangabe aus Konfiguration oder ioBroker-Objekt (`common.unit`).
 * @returns Normierte Leistungseinheit (`'W' | 'kW' | 'MW'`) oder null bei unbekannter Einheit.
 */
export function parsePowerUnit(rawUnit: unknown): PowerUnit | null {
	if (typeof rawUnit !== 'string') {
		return null;
	}
	const norm = rawUnit.trim().toLowerCase();
	if (norm === 'w' || norm === 'watt' || norm === 'watts') {
		return 'W';
	}
	if (norm === 'kw' || norm === 'kilowatt' || norm === 'kilowatts') {
		return 'kW';
	}
	if (norm === 'mw' || norm === 'megawatt' || norm === 'megawatts') {
		return 'MW';
	}
	return null;
}

/**
 * Parst eine explizite Energieeinheiten-Zeichenkette (`Wh`, `kWh`, `MWh`) ohne Betragsheuristik.
 *
 * @param rawUnit - Einheitenangabe aus Konfiguration oder ioBroker-Objekt (`common.unit`).
 * @returns Normierte Energieeinheit (`'Wh' | 'kWh' | 'MWh'`) oder null bei unbekannter Einheit.
 */
export function parseEnergyUnit(rawUnit: unknown): EnergyUnit | null {
	if (typeof rawUnit !== 'string') {
		return null;
	}
	const norm = rawUnit.trim().toLowerCase();
	if (norm === 'wh') {
		return 'Wh';
	}
	if (norm === 'kwh') {
		return 'kWh';
	}
	if (norm === 'mwh') {
		return 'MWh';
	}
	return null;
}

/**
 * Konvertiert einen Leistungswert strikt anhand expliziter Quell- und Zieleinheiten (`W`, `kW`, `MW`).
 * Verwendet niemals eine Betragsheuristik (20 W bleiben exakt 20 W, 0,02 kW werden zu 20 W).
 *
 * @param rawValue - Roher Zahlenwert oder Zahlenstring (Punkt/Komma, kein Resttext).
 * @param fromUnit - Explizite Quelleinheit (`'W'`, `'kW'` oder `'MW'`).
 * @param toUnit - Explizite Zieleinheit (Standard: `'W'`).
 * @returns Umgerechneter endlicher Leistungswert oder null bei ungültiger Zahl/Einheit.
 */
export function convertPowerUnit(rawValue: unknown, fromUnit: PowerUnit, toUnit: PowerUnit = 'W'): number | null {
	const num = parseStrictFiniteNumber(rawValue);
	const fromFactor = POWER_UNIT_TO_WATTS[fromUnit];
	const toFactor = POWER_UNIT_TO_WATTS[toUnit];
	if (num === null || !fromFactor || !toFactor) {
		return null;
	}
	const result = (num * fromFactor) / toFactor;
	return Number.isFinite(result) ? result : null;
}

/**
 * Konvertiert einen Energiewert strikt anhand expliziter Quell- und Zieleinheiten (`Wh`, `kWh`, `MWh`).
 *
 * @param rawValue - Roher Zahlenwert oder Zahlenstring (Punkt/Komma, kein Resttext).
 * @param fromUnit - Explizite Quelleinheit (`'Wh'`, `'kWh'` oder `'MWh'`).
 * @param toUnit - Explizite Zieleinheit (Standard: `'kWh'`).
 * @returns Umgerechneter endlicher Energiewert oder null bei ungültiger Zahl/Einheit.
 */
export function convertEnergyUnit(rawValue: unknown, fromUnit: EnergyUnit, toUnit: EnergyUnit = 'kWh'): number | null {
	const num = parseStrictFiniteNumber(rawValue);
	const fromFactor = ENERGY_UNIT_TO_WH[fromUnit];
	const toFactor = ENERGY_UNIT_TO_WH[toUnit];
	if (num === null || !fromFactor || !toFactor) {
		return null;
	}
	const result = (num * fromFactor) / toFactor;
	return Number.isFinite(result) ? result : null;
}
