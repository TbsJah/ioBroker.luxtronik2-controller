/**
 * Konvertiert einen ioBroker Zeit-String (HH:MM oder HH:MM:SS) strikt in Luxtronik-Sekunden.
 * Lehnt ungültige Formate, Bereichsüberschreitungen (z. B. "99:99") und nachgestellten Text ab
 * und liefert in diesen Fällen NaN statt 0, damit ungültige Eingaben nicht als 00:00 geschrieben werden.
 *
 * @param timeStr Der Zeitstring aus dem ioBroker State
 * @param allowDuration Optional: true für Laufzeitdauern (> 24 h zulässig), false (Standard) für Uhrzeiten (00:00–24:00)
 * @returns Die Zeit in Sekunden oder NaN bei ungültiger Eingabe
 */
export function timeStringToSeconds(timeStr: unknown, allowDuration = false): number {
	if (typeof timeStr !== 'string') {
		return NaN;
	}

	const trimmed = timeStr.trim();
	const pattern = allowDuration ? /^(\d{1,4}):(\d{2})(?::(\d{2}))?$/ : /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/;
	const timeMatch = trimmed.match(pattern);
	if (!timeMatch) {
		return NaN;
	}

	const h = Number(timeMatch[1]);
	const m = Number(timeMatch[2]);
	const s = timeMatch[3] !== undefined ? Number(timeMatch[3]) : 0;

	if (!Number.isInteger(h) || !Number.isInteger(m) || !Number.isInteger(s)) {
		return NaN;
	}

	if (m < 0 || m > 59 || s < 0 || s > 59) {
		return NaN;
	}

	if (allowDuration) {
		if (h < 0 || h > 9999) {
			return NaN;
		}
		return h * 3600 + m * 60 + s;
	}

	// Uhrzeiten: 00:00:00 bis 23:59:59 sowie exakt 24:00(:00) als Tagesende (86400s)
	if (h < 0 || h > 24) {
		return NaN;
	}
	if (h === 24 && (m !== 0 || s !== 0)) {
		return NaN;
	}

	return h * 3600 + m * 60 + s;
}

/**
 * Validiert ein Kalenderdatum (inkl. Schaltjahre) und erzeugt den zugehörigen UTC-Unix-Timestamp in Sekunden.
 *
 * @param year Jahr (4-stellig)
 * @param month Monat (1..12)
 * @param day Tag (1..31)
 * @param hour Stunde (0..23)
 * @param minute Minute (0..59)
 * @param second Sekunde (0..59)
 * @returns Unix-Timestamp in Sekunden oder NaN bei ungültigem Datum
 */
function buildValidatedUtcSeconds(
	year: number,
	month: number,
	day: number,
	hour = 0,
	minute = 0,
	second = 0,
): number {
	if (
		!Number.isInteger(year) ||
		!Number.isInteger(month) ||
		!Number.isInteger(day) ||
		!Number.isInteger(hour) ||
		!Number.isInteger(minute) ||
		!Number.isInteger(second)
	) {
		return NaN;
	}
	if (year < 1970 || year > 2099 || month < 1 || month > 12 || day < 1 || day > 31) {
		return NaN;
	}
	if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) {
		return NaN;
	}

	const ms = Date.UTC(year, month - 1, day, hour, minute, second);
	const check = new Date(ms);
	if (
		check.getUTCFullYear() !== year ||
		check.getUTCMonth() !== month - 1 ||
		check.getUTCDate() !== day ||
		check.getUTCHours() !== hour ||
		check.getUTCMinutes() !== minute ||
		check.getUTCSeconds() !== second
	) {
		return NaN;
	}

	const seconds = Math.floor(ms / 1000);
	return seconds >= 0 && seconds <= 2147483647 ? seconds : NaN;
}

/**
 * Konvertiert einen ioBroker Datums-/Zeitstempel-Wert (z. B. "2026-07-15 00:00:00", "2026-07-15",
 * "15.07.2026", ISO-8601 oder numerische Unix-Sekunden) strikt in einen Luxtronik-Unix-Timestamp (Sekunden).
 * Liefert NaN bei ungültigen Eingaben, damit keine fehlerhaften Werte zur Hardware gelangen.
 *
 * @param dateVal Der Datumswert aus dem ioBroker State
 * @returns Unix-Timestamp in Sekunden (0 erlaubt zum Zurücksetzen) oder NaN bei ungültiger Eingabe
 */
export function dateStringToUnixSeconds(dateVal: unknown): number {
	if (typeof dateVal === 'number') {
		if (!Number.isFinite(dateVal) || dateVal < 0) {
			return NaN;
		}
		// Millisekunden-Timestamps (> 1e11) automatisch in Sekunden umrechnen
		const seconds = dateVal > 1e11 ? Math.floor(dateVal / 1000) : Math.floor(dateVal);
		return seconds <= 2147483647 ? seconds : NaN;
	}

	if (typeof dateVal !== 'string') {
		return NaN;
	}

	const trimmed = dateVal.trim();
	if (trimmed === '') {
		return NaN;
	}

	// Reine Ganzzahl als String (z. B. "0" zum Deaktivieren eines Urlaubsdatums oder Unix-Sekunden)
	if (/^\d+$/.test(trimmed)) {
		const num = Number(trimmed);
		if (!Number.isFinite(num) || num < 0) {
			return NaN;
		}
		const seconds = num > 1e11 ? Math.floor(num / 1000) : Math.floor(num);
		return seconds <= 2147483647 ? seconds : NaN;
	}

	// 1. Standard-Adapterformat: YYYY-MM-DD oder YYYY-MM-DD HH:mm(:ss) (UTC-konform zu toISOString())
	const isoLocalMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
	if (isoLocalMatch) {
		return buildValidatedUtcSeconds(
			Number(isoLocalMatch[1]),
			Number(isoLocalMatch[2]),
			Number(isoLocalMatch[3]),
			isoLocalMatch[4] !== undefined ? Number(isoLocalMatch[4]) : 0,
			isoLocalMatch[5] !== undefined ? Number(isoLocalMatch[5]) : 0,
			isoLocalMatch[6] !== undefined ? Number(isoLocalMatch[6]) : 0,
		);
	}

	// 2. Deutsches Format: DD.MM.YYYY oder DD.MM.YYYY HH:mm(:ss)
	const deMatch = trimmed.match(/^(\d{2})\.(\d{2})\.(\d{4})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
	if (deMatch) {
		return buildValidatedUtcSeconds(
			Number(deMatch[3]),
			Number(deMatch[2]),
			Number(deMatch[1]),
			deMatch[4] !== undefined ? Number(deMatch[4]) : 0,
			deMatch[5] !== undefined ? Number(deMatch[5]) : 0,
			deMatch[6] !== undefined ? Number(deMatch[6]) : 0,
		);
	}

	// 3. Vollständiges ISO-8601 mit Zeitzonenangabe (Z oder ±HH:MM)
	if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(trimmed)) {
		const datePart = trimmed.substring(0, 10).split('-').map(Number);
		// Kalenderdatum vorab gegen Überlauf (z. B. 31. Feb.) prüfen
		if (Number.isNaN(buildValidatedUtcSeconds(datePart[0], datePart[1], datePart[2]))) {
			return NaN;
		}
		const parsedMs = Date.parse(trimmed);
		if (!Number.isFinite(parsedMs) || parsedMs < 0) {
			return NaN;
		}
		const seconds = Math.floor(parsedMs / 1000);
		return seconds <= 2147483647 ? seconds : NaN;
	}

	return NaN;
}

/**
 * Verwandelt Luxtronik-Rohsekunden (z.B. 60) in einen HH:MM:SS String (z.B. "00:01:00").
 * Nützlich, falls Rohwerte manuell formatiert werden müssen.
 *
 * @param totalSeconds Die Sekunden seit Mitternacht bzw. Laufzeit in Sekunden
 * @returns Ein formatierter String im Format HH:MM:SS
 */
export function formatTimerSecondsToTime(totalSeconds: number): string {
	const numeric = Number(totalSeconds);
	const safeSeconds = Number.isFinite(numeric) ? Math.max(0, Math.floor(numeric)) : 0;
	const hours = Math.floor(safeSeconds / 3600);
	const minutes = Math.floor((safeSeconds % 3600) / 60);
	const seconds = safeSeconds % 60;
	return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}
