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
