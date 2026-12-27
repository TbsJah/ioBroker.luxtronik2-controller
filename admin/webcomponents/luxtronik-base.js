/* global requestAnimationFrame, cancelAnimationFrame */
/**
 * Gemeinsame Basisklasse & V2-Designsystem für alle Luxtronik `@iobroker/web-components`.
 * Kapselt Socket-Handling, State-Abos mit q/ack/Zeitstempel-Auswertung, rAF-Renderbündelung,
 * 16 Karten-Themes (inkl. Glass, AMOLED, Material 3, Lovelace, Catppuccin & Liquid Glass),
 * Farbwelten, Kompaktlayout, Info-Icon-Buttons, einheitlichen Datums-/Zeitraum-Popover-Selektor,
 * automatische Per-OID-History-Erkennung, Sicherheitsdialoge sowie Edit-/Read-only-Schutz.
 */

export const LUX_COLORS = {
	heat: '#e19541',
	water: '#468cd4',
	defrost: '#55b7c7',
	override: '#8a71d3',
	electrical: '#8498b3',
	unknown: '#c5cdd8',
	emerald: '#0e806b',
	blue: '#3579bd',
	amber: '#9d7133',
	violet: '#7b66bf',
	slate: '#637b99',
	ok: '#08785f',
	warn: '#93600b',
	bad: '#b13a41',
};

export const LUX_QUALITY_LABELS = {
	confirmed: ['Bestätigt', 'good'],
	estimated: ['Geschätzt', 'info'],
	pending: ['Angefordert', 'warn'],
	stale: ['Veraltet', 'warn'],
	error: ['Fehlerhaft', 'bad'],
	missing: ['Keine Daten', 'muted'],
};

const VALID_THEMES = new Set([
	'auto',
	'light',
	'dark',
	'transparent',
	'lovelace',
	'amoled',
	'glass',
	'material3',
	'material3-dark',
	'frosted-glass',
	'catppuccin-latte',
	'catppuccin-frappe',
	'catppuccin-macchiato',
	'catppuccin-mocha',
	'liquid-glass',
	'liquid-glass-dark',
]);

const VALID_ACCENTS = new Set(['emerald', 'blue', 'amber', 'violet', 'slate']);

const LUX_HTML_ENTITIES = {
	'&': 'amp',
	'<': 'lt',
	'>': 'gt',
	'"': 'quot',
	"'": '#39',
};

const LUX_MONTH_NAMES_DE = [
	'Januar',
	'Februar',
	'März',
	'April',
	'Mai',
	'Juni',
	'Juli',
	'August',
	'September',
	'Oktober',
	'November',
	'Dezember',
];

const LUX_WEEKDAYS_DE = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

export const LUX_DATE_RANGE_PRESETS = [
	{ key: 'today', label: 'Heute' },
	{ key: 'yesterday', label: 'Gestern' },
	{ key: 'this_week', label: 'Diese Woche' },
	{ key: 'last_week', label: 'Letzte Woche' },
	{ key: 'this_month', label: 'Dieser Monat' },
	{ key: 'last_month', label: 'Letzter Monat' },
	{ key: 'this_quarter', label: 'Dieses Quartal' },
	{ key: 'last_quarter', label: 'Letztes Quartal' },
	{ key: 'this_year', label: 'Dieses Jahr' },
	{ key: 'last_year', label: 'Letztes Jahr' },
];

/**
 * Escapet HTML-Sonderzeichen für sichere Textausgabe.
 *
 * @param {unknown} value - Eingabewert.
 * @returns {string} HTML-sicherer String.
 */
export function luxEsc(value) {
	return String(value ?? '').replace(/[&<>"']/g, ch => `&${LUX_HTML_ENTITIES[ch]};`);
}

/**
 * Formatiert eine endliche Zahl im deutschen Zahlenformat mit optionaler Einheit.
 *
 * @param {unknown} value - Numerischer Wert.
 * @param {number} [digits] - Anzahl Nachkommastellen.
 * @param {string} [unit] - Optionale Einheit.
 * @returns {string} Formatierte Zahl oder Gedankenstrich.
 */
export function luxFmt(value, digits = 1, unit = '') {
	return typeof value === 'number' && Number.isFinite(value)
		? `${value.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits })}${unit ? ` ${unit}` : ''}`
		: '\u2013';
}

/**
 * Formatiert eine Leistung in Watt (ab 1000 W automatisch in kW).
 *
 * @param {unknown} value - Leistung in Watt.
 * @returns {string} Formatierte Leistungsangabe.
 */
export function luxPower(value) {
	if (typeof value !== 'number' || !Number.isFinite(value)) {
		return '\u2013';
	}
	return Math.abs(value) >= 1000 ? luxFmt(value / 1000, 2, 'kW') : luxFmt(value, 0, 'W');
}

/**
 * Formatiert ein Messwertalter in Sekunden lesbar für Statuszeilen.
 *
 * @param {number | null} ageSec - Alter in Sekunden.
 * @returns {string} Lesbare Altersangabe.
 */
export function luxAgeText(ageSec) {
	if (typeof ageSec !== 'number' || !Number.isFinite(ageSec) || ageSec < 0) {
		return '\u2013';
	}
	if (ageSec < 90) {
		return `${Math.round(ageSec)} s`;
	}
	if (ageSec < 5400) {
		return `${Math.round(ageSec / 60)} min`;
	}
	return `${(ageSec / 3600).toFixed(1).replace('.', ',')} h`;
}

/**
 * Erzeugt das HTML-Markup für ein V2-Qualitäts- oder Status-Badge.
 *
 * @param {string} [quality] - Qualitätsklasse (confirmed, estimated, pending, stale, error, missing).
 * @param {string} [customText] - Optionaler eigener Beschriftungstext.
 * @returns {string} Badge-HTML.
 */
export function luxBadge(quality = 'missing', customText = '') {
	const [label, cls] = LUX_QUALITY_LABELS[quality] || LUX_QUALITY_LABELS.missing;
	return `<span class="lux-badge ${cls}"><span class="lux-dot" aria-hidden="true"></span>${luxEsc(customText || label)}</span>`;
}

/**
 * Liefert ein klares V2-Linien-SVG-Icon für Karten-Header, Info-Buttons und Schemata.
 *
 * @param {string} [kind] - Icon-Schlüssel.
 * @returns {string} SVG-Markup.
 */
export function luxIcon(kind = 'heat') {
	const paths = {
		heat: '<path d="M12 3c2 4-3 5-2 8 1-2 3-2 4-4 4 4 6 7 4 11-2 4-9 4-12 0-3-5 3-9 6-15Z"/>',
		drop: '<path d="M12 3C9 8 5 11 5 15a7 7 0 0 0 14 0c0-4-4-7-7-12Z"/>',
		bolt: '<path d="m13 2-8 12h6l-1 8 9-13h-6l0-7Z"/>',
		sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/>',
		chart: '<path d="M4 3v17h17M7 15l4-5 4 3 5-8"/>',
		clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
		service: '<path d="M14 4a6 6 0 0 0-6 8l-5 5a2 2 0 0 0 4 4l5-5a6 6 0 0 0 8-8l-4 4-4-4 4-4Z"/>',
		circuits:
			'<path d="M4 5h16M6 5v14m6-14v14m6-14v14M4 19h16"/><circle cx="6" cy="10" r="2"/><circle cx="12" cy="14" r="2"/><circle cx="18" cy="10" r="2"/>',
		gauge: '<path d="M4 17a8 8 0 1 1 16 0"/><path d="M12 17l4-5"/><circle cx="12" cy="17" r="1.5"/>',
		flow: '<path d="M3 8h11m0 0-3-3m3 3-3 3M21 16H10m0 0 3-3m-3 3 3 3"/>',
		info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4m0-4h.01"/>',
		reset: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
	};
	return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[kind] || paths.heat}</svg>`;
}

/**
 * Formatiert einen Zeitstempel als `YYYY-MM-DD`.
 *
 * @param {number} ts - Unix-Zeitstempel in ms.
 * @returns {string} Lokales ISO-Datum.
 */
export function luxFormatDateInput(ts) {
	const d = new Date(ts);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Formatiert einen Zeitstempel als `DD.MM.YYYY HH:MM`.
 *
 * @param {number} ts - Unix-Zeitstempel in ms.
 * @returns {string} Deutsches Datum mit Uhrzeit.
 */
export function luxFormatDateTimeDe(ts) {
	if (!Number.isFinite(ts) || ts <= 0) {
		return '\u2013';
	}
	const d = new Date(ts);
	const pad = n => String(n).padStart(2, '0');
	return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Parst eine Eingabe wie `24.12.2026 23:17` oder `24.12.2026` in einen lokalen Zeitstempel (ms).
 *
 * @param {string} raw - Benutzereingabe.
 * @param {boolean} [endOfDayFallback] - Bei fehlender Uhrzeit 23:59:59.999 statt 00:00:00.000 nutzen.
 * @returns {number | null} Zeitstempel in ms oder null bei ungültigem Format.
 */
export function luxParseDateTimeDe(raw, endOfDayFallback = false) {
	const clean = String(raw || '').trim();
	const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\s+(\d{1,2}):(\d{2}))?$/.exec(clean);
	if (!m) {
		return null;
	}
	const day = parseInt(m[1], 10);
	const month = parseInt(m[2], 10);
	const year = parseInt(m[3], 10);
	const hasTime = m[4] !== undefined && m[5] !== undefined;
	const hour = hasTime ? parseInt(m[4], 10) : endOfDayFallback ? 23 : 0;
	const minute = hasTime ? parseInt(m[5], 10) : endOfDayFallback ? 59 : 0;
	const sec = hasTime ? 0 : endOfDayFallback ? 59 : 0;
	const ms = hasTime ? 0 : endOfDayFallback ? 999 : 0;

	if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) {
		return null;
	}
	const d = new Date(year, month - 1, day, hour, minute, sec, ms);
	if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) {
		return null;
	}
	return d.getTime();
}

/**
 * Rechnet ein gewähltes ISO-Datum (`YYYY-MM-DD`) in das Fensterende um (`null` für heute/Live).
 *
 * @param {string} dateStr - Datum im Format `YYYY-MM-DD`.
 * @returns {number | null} End-Zeitstempel in ms oder null.
 */
export function luxDateInputToEndTs(dateStr) {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || '').trim());
	if (!m) {
		return null;
	}
	const now = Date.now();
	if (luxFormatDateInput(now) === `${m[1]}-${m[2]}-${m[3]}`) {
		return null;
	}
	const endOfDay = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59, 999).getTime();
	return endOfDay >= now ? null : endOfDay;
}

/**
 * Berechnet Start, Ende und Live-Flag für ein Zeitfenster.
 *
 * @param {number} hours - Fensterlänge in Stunden.
 * @param {number | null} customEndTs - Historischer Endzeitpunkt oder null für Live.
 * @returns {{ start: number, end: number, isLive: boolean }} Aufgelöstes Zeitfenster.
 */
export function luxResolveTimeWindow(hours, customEndTs) {
	const now = Date.now();
	const spanMs = Math.max(1, hours) * 3600 * 1000;
	if (!customEndTs || !Number.isFinite(customEndTs) || customEndTs >= now - 30000) {
		return { start: now - spanMs, end: now, isLive: true };
	}
	const end = Math.min(customEndTs, now);
	return { start: end - spanMs, end, isLive: false };
}

/**
 * Berechnet Start- und Endzeitstempel für eines der vordefinierten Presets (`Heute`, `Gestern`, `Diese Woche`, ...).
 *
 * @param {string} presetKey - Schlüssel aus `LUX_DATE_RANGE_PRESETS`.
 * @param {number} [nowTs] - Bezugszeitpunkt in ms.
 * @returns {{ start: number, end: number } | null} Zeitbereich in ms oder null.
 */
export function luxComputeDatePreset(presetKey, nowTs = Date.now()) {
	const now = new Date(nowTs);
	const y = now.getFullYear();
	const m = now.getMonth();
	const d = now.getDate();
	const startOfDay = (yr, mo, dy) => new Date(yr, mo, dy, 0, 0, 0, 0).getTime();
	const endOfDay = (yr, mo, dy) => new Date(yr, mo, dy, 23, 59, 59, 999).getTime();

	// Montag als Wochenbeginn (0 = Montag .. 6 = Sonntag)
	const mondayOffset = (now.getDay() + 6) % 7;

	switch (presetKey) {
		case 'today':
			return { start: startOfDay(y, m, d), end: nowTs };
		case 'yesterday':
			return { start: startOfDay(y, m, d - 1), end: endOfDay(y, m, d - 1) };
		case 'this_week':
			return { start: startOfDay(y, m, d - mondayOffset), end: nowTs };
		case 'last_week':
			return {
				start: startOfDay(y, m, d - mondayOffset - 7),
				end: endOfDay(y, m, d - mondayOffset - 1),
			};
		case 'this_month':
			return { start: startOfDay(y, m, 1), end: nowTs };
		case 'last_month':
			return { start: startOfDay(y, m - 1, 1), end: endOfDay(y, m, 0) };
		case 'this_quarter': {
			const qStartMonth = Math.floor(m / 3) * 3;
			return { start: startOfDay(y, qStartMonth, 1), end: nowTs };
		}
		case 'last_quarter': {
			const qStartMonth = Math.floor(m / 3) * 3 - 3;
			return { start: startOfDay(y, qStartMonth, 1), end: endOfDay(y, qStartMonth + 3, 0) };
		}
		case 'this_year':
			return { start: startOfDay(y, 0, 1), end: nowTs };
		case 'last_year':
			return { start: startOfDay(y - 1, 0, 1), end: endOfDay(y - 1, 11, 31) };
		default:
			return null;
	}
}

/**
 * Erzeugt das HTML-Markup für den Trigger und das Popover des DTA-Luchs-Stil Zeitraum-Selektors.
 *
 * @param {string} [ariaLabel] - Zugängliche Beschriftung.
 * @returns {string} HTML-Markup.
 */
export function luxDateRangePickerHtml(ariaLabel = 'Zeitraum auswählen') {
	const presetsHtml = LUX_DATE_RANGE_PRESETS.map(
		p => `<button type="button" class="lux-rp-preset" data-rp-preset="${p.key}">${luxEsc(p.label)}</button>`,
	).join('');
	const weekdaysHtml = LUX_WEEKDAYS_DE.map(w => `<span class="lux-rp-wd">${w}</span>`).join('');

	return `<div class="lux-rp-wrap" data-ref="rangePickerWrap">
		<div class="lux-rp-bar" role="group" aria-label="${luxEsc(ariaLabel)}">
			<button type="button" class="lux-rp-trigger" data-ref="rangeTrigger" aria-expanded="false" aria-haspopup="dialog" title="Zeitraum &amp; Kalender öffnen">
				<span class="lux-rp-trigger-text" data-ref="rangeTriggerText">\u2013</span>
				<span class="lux-rp-trigger-icon">${luxIcon('clock')}</span>
			</button>
			<button type="button" class="lux-rp-reset hidden" data-ref="rangeResetBtn" title="Zurück zur Live-Ansicht" aria-label="Zurück zur Live-Ansicht">${luxIcon('reset')}</button>
		</div>
		<div class="lux-rp-popover hidden" data-ref="rangePopover" role="dialog" aria-label="${luxEsc(ariaLabel)}">
			<div class="lux-rp-presets" data-ref="rangePresets">${presetsHtml}</div>
			<div class="lux-rp-main">
				<div class="lux-rp-inputs">
					<label class="lux-rp-field">
						<span>Von</span>
						<input type="text" class="lux-rp-input" data-ref="rangeFromInput" placeholder="TT.MM.JJJJ HH:MM" autocomplete="off" />
					</label>
					<label class="lux-rp-field">
						<span>Bis</span>
						<input type="text" class="lux-rp-input" data-ref="rangeToInput" placeholder="TT.MM.JJJJ HH:MM" autocomplete="off" />
					</label>
				</div>
				<div class="lux-rp-cal-head">
					<button type="button" class="lux-rp-nav-btn" data-rp-month="-1" aria-label="Vorheriger Monat">\u2039</button>
					<strong class="lux-rp-month-label" data-ref="rangeMonthLabel"></strong>
					<button type="button" class="lux-rp-nav-btn" data-rp-month="1" aria-label="Nächster Monat">\u203a</button>
				</div>
				<div class="lux-rp-weekdays">${weekdaysHtml}</div>
				<div class="lux-rp-days" data-ref="rangeDaysGrid"></div>
				<div class="lux-rp-actions">
					<button type="button" class="lux-btn" data-rp-action="cancel">Abbrechen</button>
					<button type="button" class="lux-btn primary" data-rp-action="apply">Anzeigen</button>
				</div>
			</div>
		</div>
	</div>`;
}

/**
 * Legacy-Wrapper für Abwärtskompatibilität mit älteren Aufrufen.
 *
 * @param {string} [ariaLabel] - Beschriftung.
 * @returns {string} HTML-Markup.
 */
export function luxDateNavHtml(ariaLabel = 'Datum auswählen') {
	return luxDateRangePickerHtml(ariaLabel);
}

/**
 * Interaktiver Controller für den Zeitraum-Popover-Selektor (Presets, Von/Bis-Felder, Monatskalender mit Bereichswahl).
 */
export class LuxDateRangeController {
	/**
	 * Erstellt und verdrahtet den Controller mit den DOM-Elementen im Shadow Root.
	 *
	 * @param {object} opts - Optionen.
	 * @param {ShadowRoot} opts.shadowRoot - Shadow Root der Komponente.
	 * @param {HTMLElement | null} opts.hostEl - Karten-Container für Ausrichtung/Click-Outside.
	 * @param {() => { start: number, end: number, isLive: boolean }} opts.getCurrentRange - Liefert den aktuellen Bereich.
	 * @param {(range: { start: number, end: number, presetKey: string | null }) => void} opts.onApply - Callback bei „Anzeigen“.
	 * @param {() => void} opts.onResetLive - Callback bei Klick auf Reset (`↺`).
	 */
	constructor(opts) {
		this._shadow = opts.shadowRoot;
		this._hostEl = opts.hostEl;
		this._getCurrentRange = opts.getCurrentRange;
		this._onApply = opts.onApply;
		this._onResetLive = opts.onResetLive;

		this._wrap = this._shadow?.querySelector('[data-ref="rangePickerWrap"]') || null;
		this._trigger = this._shadow?.querySelector('[data-ref="rangeTrigger"]') || null;
		this._triggerText = this._shadow?.querySelector('[data-ref="rangeTriggerText"]') || null;
		this._resetBtn = this._shadow?.querySelector('[data-ref="rangeResetBtn"]') || null;
		this._popover = this._shadow?.querySelector('[data-ref="rangePopover"]') || null;
		this._fromInput = this._shadow?.querySelector('[data-ref="rangeFromInput"]') || null;
		this._toInput = this._shadow?.querySelector('[data-ref="rangeToInput"]') || null;
		this._monthLabel = this._shadow?.querySelector('[data-ref="rangeMonthLabel"]') || null;
		this._daysGrid = this._shadow?.querySelector('[data-ref="rangeDaysGrid"]') || null;

		this._open = false;
		this._draftStart = 0;
		this._draftEnd = 0;
		this._draftPreset = null;
		this._pickingEnd = false;
		this._viewYear = new Date().getFullYear();
		this._viewMonth = new Date().getMonth();

		this._onDocPointerDown = ev => {
			if (!this._open || !this._wrap) {
				return;
			}
			const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [];
			if (!path.includes(this._wrap)) {
				this.close();
			}
		};
		this._onDocKeyDown = ev => {
			if (this._open && ev.key === 'Escape') {
				ev.stopPropagation();
				this.close();
				this._trigger?.focus?.();
			}
		};

		this._bindEvents();
	}

	_bindEvents() {
		if (!this._wrap) {
			return;
		}
		this._trigger?.addEventListener('click', () => {
			if (this._open) {
				this.close();
			} else {
				this.open();
			}
		});

		this._resetBtn?.addEventListener('click', () => {
			this.close();
			this._onResetLive?.();
		});

		this._popover?.addEventListener('click', ev => {
			const presetBtn = ev.target?.closest?.('[data-rp-preset]');
			if (presetBtn) {
				const key = presetBtn.getAttribute('data-rp-preset');
				const calc = luxComputeDatePreset(key);
				if (calc) {
					this._draftStart = calc.start;
					this._draftEnd = calc.end;
					this._draftPreset = key;
					this._pickingEnd = false;
					const endDate = new Date(calc.end);
					this._viewYear = endDate.getFullYear();
					this._viewMonth = endDate.getMonth();
					this._renderPopover();
				}
				return;
			}

			const monthBtn = ev.target?.closest?.('[data-rp-month]');
			if (monthBtn) {
				const delta = parseInt(monthBtn.getAttribute('data-rp-month'), 10);
				if (delta === -1 || delta === 1) {
					const next = new Date(this._viewYear, this._viewMonth + delta, 1);
					this._viewYear = next.getFullYear();
					this._viewMonth = next.getMonth();
					this._renderPopover();
				}
				return;
			}

			const dayBtn = ev.target?.closest?.('[data-rp-day]');
			if (dayBtn && !dayBtn.disabled) {
				const ts = parseInt(dayBtn.getAttribute('data-rp-day'), 10);
				if (Number.isFinite(ts)) {
					this._handleDayClick(ts);
				}
				return;
			}

			const actBtn = ev.target?.closest?.('[data-rp-action]');
			if (actBtn) {
				const action = actBtn.getAttribute('data-rp-action');
				if (action === 'cancel') {
					this.close();
				} else if (action === 'apply') {
					this._commitApply();
				}
			}
		});

		const syncFromInput = () => {
			const parsed = luxParseDateTimeDe(this._fromInput?.value, false);
			if (parsed !== null) {
				this._draftStart = parsed;
				if (this._draftEnd < this._draftStart) {
					this._draftEnd = Math.min(Date.now(), this._draftStart + 3600000);
				}
				this._draftPreset = null;
				const d = new Date(parsed);
				this._viewYear = d.getFullYear();
				this._viewMonth = d.getMonth();
				this._fromInput.classList.remove('invalid');
				this._renderPopover(true);
			} else if (this._fromInput) {
				this._fromInput.classList.add('invalid');
			}
		};

		const syncToInput = () => {
			const parsed = luxParseDateTimeDe(this._toInput?.value, true);
			if (parsed !== null) {
				this._draftEnd = Math.min(Date.now(), parsed);
				if (this._draftEnd < this._draftStart) {
					this._draftStart = Math.max(0, this._draftEnd - 3600000);
				}
				this._draftPreset = null;
				const d = new Date(this._draftEnd);
				this._viewYear = d.getFullYear();
				this._viewMonth = d.getMonth();
				this._toInput.classList.remove('invalid');
				this._renderPopover(true);
			} else if (this._toInput) {
				this._toInput.classList.add('invalid');
			}
		};

		this._fromInput?.addEventListener('change', syncFromInput);
		this._toInput?.addEventListener('change', syncToInput);
		this._fromInput?.addEventListener('keydown', ev => {
			if (ev.key === 'Enter') {
				syncFromInput();
				this._commitApply();
			}
		});
		this._toInput?.addEventListener('keydown', ev => {
			if (ev.key === 'Enter') {
				syncToInput();
				this._commitApply();
			}
		});
	}

	_handleDayClick(dayStartTs) {
		const now = Date.now();
		const clicked = new Date(dayStartTs);
		const endOfClicked = Math.min(
			now,
			new Date(clicked.getFullYear(), clicked.getMonth(), clicked.getDate(), 23, 59, 59, 999).getTime(),
		);
		this._draftPreset = null;

		if (!this._pickingEnd) {
			this._draftStart = dayStartTs;
			this._draftEnd = Math.max(dayStartTs, endOfClicked);
			this._pickingEnd = true;
		} else {
			const startDay = new Date(this._draftStart);
			const startDayFloor = new Date(startDay.getFullYear(), startDay.getMonth(), startDay.getDate()).getTime();
			if (dayStartTs < startDayFloor) {
				const prevEnd = Math.min(
					now,
					new Date(
						startDay.getFullYear(),
						startDay.getMonth(),
						startDay.getDate(),
						23,
						59,
						59,
						999,
					).getTime(),
				);
				this._draftStart = dayStartTs;
				this._draftEnd = Math.max(dayStartTs, prevEnd);
			} else {
				this._draftStart = startDayFloor;
				this._draftEnd = Math.max(startDayFloor, endOfClicked);
			}
			this._pickingEnd = false;
		}
		this._renderPopover();
	}

	_commitApply() {
		const now = Date.now();
		let start = this._draftStart;
		let end = Math.min(now, this._draftEnd);

		const pFrom = luxParseDateTimeDe(this._fromInput?.value, false);
		const pTo = luxParseDateTimeDe(this._toInput?.value, true);
		if (pFrom !== null) {
			start = pFrom;
		}
		if (pTo !== null) {
			end = Math.min(now, pTo);
		}
		if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
			return;
		}
		this.close();
		this._onApply?.({ start, end, presetKey: this._draftPreset });
	}

	open() {
		if (!this._popover) {
			return;
		}
		const cur = this._getCurrentRange?.() || { start: Date.now() - 86400000, end: Date.now(), isLive: true };
		this._draftStart = cur.start;
		this._draftEnd = cur.end;
		this._draftPreset = null;
		this._pickingEnd = false;

		const refDate = new Date(cur.end || Date.now());
		this._viewYear = refDate.getFullYear();
		this._viewMonth = refDate.getMonth();

		this._open = true;
		this._popover.classList.remove('hidden');
		this._trigger?.setAttribute('aria-expanded', 'true');
		this._renderPopover();
		this._positionPopover();

		document.addEventListener('pointerdown', this._onDocPointerDown, true);
		document.addEventListener('keydown', this._onDocKeyDown, true);
	}

	close() {
		if (!this._open) {
			return;
		}
		this._open = false;
		this._popover?.classList.add('hidden');
		this._trigger?.setAttribute('aria-expanded', 'false');
		document.removeEventListener('pointerdown', this._onDocPointerDown, true);
		document.removeEventListener('keydown', this._onDocKeyDown, true);
	}

	destroy() {
		this.close();
	}

	/**
	 * Synchronisiert Sichtbarkeit, Trigger-Beschriftung und Reset-Button mit dem aktiven Zeitfenster.
	 *
	 * @param {object} state - Aktueller Zustand.
	 * @param {boolean} state.visible - Ob der Datums-Selektor angezeigt werden soll.
	 * @param {number} state.start - Aktiver Start-Zeitstempel in ms.
	 * @param {number} state.end - Aktiver End-Zeitstempel in ms.
	 * @param {boolean} state.isLive - True im Live-Modus.
	 */
	sync({ visible, start, end, isLive }) {
		if (!this._wrap) {
			return;
		}
		this._wrap.classList.toggle('hidden', !visible);
		if (!visible) {
			this.close();
			return;
		}
		if (this._triggerText) {
			this._triggerText.textContent =
				start && end ? `${luxFormatDateTimeDe(start)} \u2013 ${luxFormatDateTimeDe(end)}` : '\u2013';
		}
		this._trigger?.classList.toggle('custom-active', !isLive);
		this._resetBtn?.classList.toggle('hidden', isLive);
	}

	_positionPopover() {
		if (!this._popover || !this._wrap) {
			return;
		}
		this._popover.style.left = '';
		this._popover.style.right = '';
		const hostRect = (this._hostEl || this._wrap).getBoundingClientRect();
		const wrapRect = this._wrap.getBoundingClientRect();
		const popRect = this._popover.getBoundingClientRect();

		const spaceRight = hostRect.right - wrapRect.left;
		const spaceLeft = wrapRect.right - hostRect.left;
		if (spaceRight >= popRect.width + 8) {
			this._popover.style.left = '0';
			this._popover.style.right = 'auto';
		} else if (spaceLeft >= popRect.width + 8) {
			this._popover.style.left = 'auto';
			this._popover.style.right = '0';
		} else {
			const shift = Math.max(
				hostRect.left + 8 - wrapRect.left,
				hostRect.right - 8 - popRect.width - wrapRect.left,
			);
			this._popover.style.left = `${Math.round(shift)}px`;
			this._popover.style.right = 'auto';
		}
	}

	_renderPopover(skipInputText = false) {
		if (!this._popover) {
			return;
		}
		if (!skipInputText) {
			if (this._fromInput) {
				this._fromInput.value = luxFormatDateTimeDe(this._draftStart);
				this._fromInput.classList.remove('invalid');
			}
			if (this._toInput) {
				this._toInput.value = luxFormatDateTimeDe(this._draftEnd);
				this._toInput.classList.remove('invalid');
			}
		}

		this._popover.querySelectorAll('[data-rp-preset]').forEach(btn => {
			btn.classList.toggle('active', btn.getAttribute('data-rp-preset') === this._draftPreset);
		});

		if (this._monthLabel) {
			this._monthLabel.textContent = `${LUX_MONTH_NAMES_DE[this._viewMonth]} ${this._viewYear}`;
		}

		if (!this._daysGrid) {
			return;
		}

		const now = new Date();
		const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
		const sDate = new Date(this._draftStart);
		const eDate = new Date(this._draftEnd);
		const selStartDay = new Date(sDate.getFullYear(), sDate.getMonth(), sDate.getDate()).getTime();
		const selEndDay = new Date(eDate.getFullYear(), eDate.getMonth(), eDate.getDate()).getTime();

		const firstOfMonth = new Date(this._viewYear, this._viewMonth, 1);
		const leadDays = (firstOfMonth.getDay() + 6) % 7; // Mo = 0 .. So = 6
		const gridStart = new Date(this._viewYear, this._viewMonth, 1 - leadDays);

		const frag = document.createDocumentFragment();
		for (let i = 0; i < 42; i++) {
			const cur = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
			const ts = cur.getTime();
			const isOtherMonth = cur.getMonth() !== this._viewMonth;
			const isFuture = ts > todayStart;
			const isToday = ts === todayStart;
			const isStart = ts === selStartDay;
			const isEnd = ts === selEndDay;
			const isInRange = ts > selStartDay && ts < selEndDay;

			const btn = document.createElement('button');
			btn.type = 'button';
			btn.className = 'lux-rp-day';
			btn.textContent = String(cur.getDate());
			btn.dataset.rpDay = String(ts);
			if (isOtherMonth) {
				btn.classList.add('other');
			}
			if (isToday) {
				btn.classList.add('today');
			}
			if (isInRange) {
				btn.classList.add('in-range');
			}
			if (isStart) {
				btn.classList.add('range-start');
			}
			if (isEnd) {
				btn.classList.add('range-end');
			}
			if (isFuture) {
				btn.disabled = true;
			}
			frag.appendChild(btn);
		}
		this._daysGrid.replaceChildren(frag);
	}
}

/**
 * Gemeinsames V2-Stylesheet für alle Luxtronik-Webkomponenten.
 */
export const LUX_DESIGN_STYLES = `
:host {
	--lux-bg: #f3f6fa;
	--lux-surface: #ffffff;
	--lux-soft: #f5f7fb;
	--lux-text: #192b44;
	--lux-muted: #65758a;
	--lux-line: #e2e9f2;
	--lux-shadow: 0 5px 22px rgba(24, 43, 68, 0.06);
	--lux-blur: none;

	--lux-green: #08785f;
	--lux-green-soft: #e5f4ed;
	--lux-amber: #93600b;
	--lux-amber-soft: #fff4dd;
	--lux-red: #b13a41;
	--lux-red-soft: #ffecee;
	--lux-blue: #2260b5;
	--lux-blue-soft: #e9f2ff;
	--lux-violet: #7b66bf;
	--lux-violet-soft: rgba(138, 113, 211, 0.13);
	--lux-slate: #637b99;
	--lux-slate-soft: #eef3f9;

	--lux-accent: #0e806b;
	--lux-accent-soft: #e4f5f0;

	display: block;
	width: 100%;
	height: 100%;
	min-width: 0;
	box-sizing: border-box;
	container-type: inline-size;
	color: var(--lux-text);
	font-family: 'Segoe UI', system-ui, -apple-system, sans-serif;
}

/* ===== DARK ===== */
:host([data-card-theme="dark"]),
:host([data-card-theme="auto"][theme="dark"]) {
	--lux-bg: #0c1523;
	--lux-surface: #122036;
	--lux-soft: #192940;
	--lux-text: #e8eff8;
	--lux-muted: #a2b1c6;
	--lux-line: #2b3b52;
	--lux-shadow: 0 5px 24px rgba(0, 0, 0, 0.18);

	--lux-green: #76d7b1;
	--lux-green-soft: #153a31;
	--lux-amber: #efc477;
	--lux-amber-soft: #3b3020;
	--lux-red: #fba3af;
	--lux-red-soft: #402331;
	--lux-blue: #9dc3fa;
	--lux-blue-soft: #1c3352;
	--lux-violet: #b6a3f0;
	--lux-violet-soft: rgba(138, 113, 211, 0.22);
	--lux-slate: #9eb3cc;
	--lux-slate-soft: #1e2d42;

	--lux-accent: #299c87;
	--lux-accent-soft: #153a35;
}

@media (prefers-color-scheme: dark) {
	:host([data-card-theme="auto"]:not([theme="light"])) {
		--lux-bg: #0c1523;
		--lux-surface: #122036;
		--lux-soft: #192940;
		--lux-text: #e8eff8;
		--lux-muted: #a2b1c6;
		--lux-line: #2b3b52;
		--lux-shadow: 0 5px 24px rgba(0, 0, 0, 0.18);

		--lux-green: #76d7b1;
		--lux-green-soft: #153a31;
		--lux-amber: #efc477;
		--lux-amber-soft: #3b3020;
		--lux-red: #fba3af;
		--lux-red-soft: #402331;
		--lux-blue: #9dc3fa;
		--lux-blue-soft: #1c3352;
		--lux-violet: #b6a3f0;
		--lux-violet-soft: rgba(138, 113, 211, 0.22);
		--lux-slate: #9eb3cc;
		--lux-slate-soft: #1e2d42;

		--lux-accent: #299c87;
		--lux-accent-soft: #153a35;
	}
}

/* ===== TRANSPARENT ===== */
:host([data-card-theme="transparent"]) {
	--lux-bg: #122036;
	--lux-surface: transparent;
	--lux-soft: rgba(127, 127, 127, 0.11);
	--lux-text: inherit;
	--lux-muted: color-mix(in srgb, currentColor 68%, transparent);
	--lux-line: rgba(127, 127, 127, 0.24);
	--lux-shadow: none;

	--lux-green: #16a34a;
	--lux-green-soft: rgba(34, 197, 94, 0.15);
	--lux-amber: #d97706;
	--lux-amber-soft: rgba(245, 158, 11, 0.16);
	--lux-red: #dc2626;
	--lux-red-soft: rgba(239, 68, 68, 0.16);
	--lux-blue: #2563eb;
	--lux-blue-soft: rgba(59, 130, 246, 0.16);
	--lux-violet: #7c3aed;
	--lux-violet-soft: rgba(139, 92, 246, 0.16);
	--lux-slate: #64748b;
	--lux-slate-soft: rgba(127, 127, 127, 0.14);
}
:host([data-card-theme="transparent"][theme="light"]) {
	--lux-bg: #ffffff;
}
:host([data-card-theme="transparent"][theme="dark"]) {
	--lux-bg: #122036;
	--lux-green: #4ade80;
	--lux-amber: #fbbf24;
	--lux-red: #f87171;
	--lux-blue: #60a5fa;
	--lux-violet: #c084fc;
	--lux-slate: #94a3b8;
}

/* ===== LOVELACE ===== */
:host([data-card-theme="lovelace"]) {
	--lux-bg: #ffffff;
	--lux-surface: #ffffff;
	--lux-soft: #edf2f7;
	--lux-text: #1c2430;
	--lux-muted: #5d6b7c;
	--lux-line: #d4dde7;
	--lux-shadow: 0 3px 14px rgba(15, 23, 42, 0.07);

	--lux-green: #2e9e4f;
	--lux-green-soft: #e6f6eb;
	--lux-amber: #d97706;
	--lux-amber-soft: #fff3df;
	--lux-red: #d93025;
	--lux-red-soft: #fdeaea;
	--lux-blue: #0288d1;
	--lux-blue-soft: #e1f5fe;
	--lux-violet: #7e57c2;
	--lux-violet-soft: #ede7f6;
	--lux-slate: #607d8b;
	--lux-slate-soft: #eceff1;
}

/* ===== AMOLED ===== */
:host([data-card-theme="amoled"]) {
	--lux-bg: #080a0e;
	--lux-surface: #000000;
	--lux-soft: #0e1116;
	--lux-text: #f8fafc;
	--lux-muted: #94a3b8;
	--lux-line: #1f242d;
	--lux-shadow: none;

	--lux-green: #00e676;
	--lux-green-soft: rgba(0, 230, 118, 0.14);
	--lux-amber: #ffea00;
	--lux-amber-soft: rgba(255, 234, 0, 0.14);
	--lux-red: #ff5252;
	--lux-red-soft: rgba(255, 82, 82, 0.16);
	--lux-blue: #00e5ff;
	--lux-blue-soft: rgba(0, 229, 255, 0.14);
	--lux-violet: #b388ff;
	--lux-violet-soft: rgba(179, 136, 255, 0.16);
	--lux-slate: #94a3b8;
	--lux-slate-soft: rgba(148, 163, 184, 0.14);
}

/* ===== GLASS ===== */
:host([data-card-theme="glass"]) {
	--lux-bg: #111a2e;
	--lux-surface: rgba(16, 24, 42, 0.72);
	--lux-soft: rgba(255, 255, 255, 0.06);
	--lux-text: #edf2ff;
	--lux-muted: #9fb0cc;
	--lux-line: rgba(255, 255, 255, 0.14);
	--lux-shadow: 0 10px 32px rgba(0, 0, 0, 0.34);
	--lux-blur: blur(16px) saturate(140%);

	--lux-green: #34d399;
	--lux-green-soft: rgba(52, 211, 153, 0.16);
	--lux-amber: #fbbf24;
	--lux-amber-soft: rgba(251, 191, 36, 0.16);
	--lux-red: #fb7185;
	--lux-red-soft: rgba(251, 113, 133, 0.16);
	--lux-blue: #818cf8;
	--lux-blue-soft: rgba(129, 140, 248, 0.18);
	--lux-violet: #a78bfa;
	--lux-violet-soft: rgba(167, 139, 250, 0.18);
	--lux-slate: #94a3b8;
	--lux-slate-soft: rgba(148, 163, 184, 0.14);
}

/* ===== MATERIAL 3 ===== */
:host([data-card-theme="material3"]) {
	--lux-bg: #fef7ff;
	--lux-surface: #fef7ff;
	--lux-soft: #f3edf7;
	--lux-text: #1d1b20;
	--lux-muted: #49454f;
	--lux-line: #dfd8e6;
	--lux-shadow: 0 4px 16px rgba(29, 27, 32, 0.06);

	--lux-green: #226c3b;
	--lux-green-soft: #e2f3e7;
	--lux-amber: #7d5700;
	--lux-amber-soft: #ffefcc;
	--lux-red: #b3261e;
	--lux-red-soft: #f9dedc;
	--lux-blue: #3b5ba9;
	--lux-blue-soft: #e4ecff;
	--lux-violet: #6750a4;
	--lux-violet-soft: #eaddff;
	--lux-slate: #625b71;
	--lux-slate-soft: #ece6f0;
}

/* ===== MATERIAL 3 DARK ===== */
:host([data-card-theme="material3-dark"]) {
	--lux-bg: #1b1920;
	--lux-surface: #1b1920;
	--lux-soft: #25232b;
	--lux-text: #e6e0e9;
	--lux-muted: #bfb9c7;
	--lux-line: #383540;
	--lux-shadow: 0 6px 24px rgba(0, 0, 0, 0.28);

	--lux-green: #a6d388;
	--lux-green-soft: rgba(166, 211, 136, 0.16);
	--lux-amber: #f2c97d;
	--lux-amber-soft: rgba(242, 201, 125, 0.16);
	--lux-red: #f2b8b5;
	--lux-red-soft: rgba(242, 184, 181, 0.16);
	--lux-blue: #a8c7fa;
	--lux-blue-soft: rgba(168, 199, 250, 0.16);
	--lux-violet: #d0bcff;
	--lux-violet-soft: rgba(208, 188, 255, 0.18);
	--lux-slate: #ccc2dc;
	--lux-slate-soft: rgba(204, 194, 220, 0.14);
}

/* ===== FROSTED GLASS ===== */
:host([data-card-theme="frosted-glass"]) {
	--lux-bg: #12203f;
	--lux-surface: linear-gradient(145deg, rgba(24, 38, 72, 0.72), rgba(11, 20, 42, 0.84));
	--lux-soft: rgba(255, 255, 255, 0.08);
	--lux-text: #eff5ff;
	--lux-muted: #a6bbd9;
	--lux-line: rgba(148, 184, 255, 0.22);
	--lux-shadow: 0 12px 36px rgba(3, 10, 26, 0.42);
	--lux-blur: blur(20px) saturate(165%);

	--lux-green: #34d399;
	--lux-green-soft: rgba(52, 211, 153, 0.18);
	--lux-amber: #fbbf24;
	--lux-amber-soft: rgba(251, 191, 36, 0.18);
	--lux-red: #f87171;
	--lux-red-soft: rgba(248, 113, 113, 0.18);
	--lux-blue: #7aa2f7;
	--lux-blue-soft: rgba(122, 162, 247, 0.2);
	--lux-violet: #a78bfa;
	--lux-violet-soft: rgba(167, 139, 250, 0.2);
	--lux-slate: #94a3b8;
	--lux-slate-soft: rgba(148, 163, 184, 0.16);
}

/* ===== CATPPUCCIN LATTE ===== */
:host([data-card-theme="catppuccin-latte"]) {
	--lux-bg: #eff1f5;
	--lux-surface: #eff1f5;
	--lux-soft: #e6e9ef;
	--lux-text: #4c4f69;
	--lux-muted: #6c6f85;
	--lux-line: #ccd0da;
	--lux-shadow: 0 4px 16px rgba(76, 79, 105, 0.08);

	--lux-green: #40a02b;
	--lux-green-soft: rgba(64, 160, 43, 0.14);
	--lux-amber: #df8e1d;
	--lux-amber-soft: rgba(223, 142, 29, 0.15);
	--lux-red: #d20f39;
	--lux-red-soft: rgba(210, 15, 57, 0.13);
	--lux-blue: #1e66f5;
	--lux-blue-soft: rgba(30, 102, 245, 0.13);
	--lux-violet: #8839ef;
	--lux-violet-soft: rgba(136, 57, 239, 0.13);
	--lux-slate: #7c7f93;
	--lux-slate-soft: rgba(124, 127, 147, 0.14);
}

/* ===== CATPPUCCIN FRAPPÉ ===== */
:host([data-card-theme="catppuccin-frappe"]) {
	--lux-bg: #303446;
	--lux-surface: #303446;
	--lux-soft: #414559;
	--lux-text: #c6d0f5;
	--lux-muted: #a5adce;
	--lux-line: #51576d;
	--lux-shadow: 0 6px 24px rgba(0, 0, 0, 0.24);

	--lux-green: #a6d189;
	--lux-green-soft: rgba(166, 209, 137, 0.16);
	--lux-amber: #e5c890;
	--lux-amber-soft: rgba(229, 200, 144, 0.16);
	--lux-red: #e78284;
	--lux-red-soft: rgba(231, 130, 132, 0.16);
	--lux-blue: #8caaee;
	--lux-blue-soft: rgba(140, 170, 238, 0.16);
	--lux-violet: #ca9ee6;
	--lux-violet-soft: rgba(202, 158, 230, 0.18);
	--lux-slate: #949cbb;
	--lux-slate-soft: rgba(148, 156, 187, 0.15);
}

/* ===== CATPPUCCIN MACCHIATO ===== */
:host([data-card-theme="catppuccin-macchiato"]) {
	--lux-bg: #24273a;
	--lux-surface: #24273a;
	--lux-soft: #363a4f;
	--lux-text: #cad3f5;
	--lux-muted: #a5adcb;
	--lux-line: #494d64;
	--lux-shadow: 0 6px 24px rgba(0, 0, 0, 0.28);

	--lux-green: #a6da95;
	--lux-green-soft: rgba(166, 218, 149, 0.16);
	--lux-amber: #eed49f;
	--lux-amber-soft: rgba(238, 212, 159, 0.16);
	--lux-red: #ed8796;
	--lux-red-soft: rgba(237, 135, 150, 0.16);
	--lux-blue: #8aadf4;
	--lux-blue-soft: rgba(138, 173, 244, 0.16);
	--lux-violet: #c6a0f6;
	--lux-violet-soft: rgba(198, 160, 246, 0.18);
	--lux-slate: #939ab7;
	--lux-slate-soft: rgba(147, 154, 183, 0.15);
}

/* ===== CATPPUCCIN MOCHA ===== */
:host([data-card-theme="catppuccin-mocha"]) {
	--lux-bg: #1e1e2e;
	--lux-surface: #1e1e2e;
	--lux-soft: #313244;
	--lux-text: #cdd6f4;
	--lux-muted: #a6adc8;
	--lux-line: #45475a;
	--lux-shadow: 0 6px 26px rgba(0, 0, 0, 0.32);

	--lux-green: #a6e3a1;
	--lux-green-soft: rgba(166, 227, 161, 0.16);
	--lux-amber: #f9e2af;
	--lux-amber-soft: rgba(249, 226, 175, 0.16);
	--lux-red: #f38ba8;
	--lux-red-soft: rgba(243, 139, 168, 0.16);
	--lux-blue: #89b4fa;
	--lux-blue-soft: rgba(137, 180, 250, 0.16);
	--lux-violet: #cba6f7;
	--lux-violet-soft: rgba(203, 166, 247, 0.18);
	--lux-slate: #9399b2;
	--lux-slate-soft: rgba(147, 153, 178, 0.15);
}

/* ===== LIQUID GLASS ===== */
:host([data-card-theme="liquid-glass"]) {
	--lux-bg: #f3f7fe;
	--lux-surface: linear-gradient(135deg, rgba(235, 245, 255, 0.8), rgba(248, 236, 252, 0.8));
	--lux-soft: rgba(255, 255, 255, 0.56);
	--lux-text: #142238;
	--lux-muted: #4b5d78;
	--lux-line: rgba(255, 255, 255, 0.78);
	--lux-shadow: 0 10px 30px rgba(30, 58, 108, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.75);
	--lux-blur: blur(22px) saturate(180%);

	--lux-green: #1e9e4a;
	--lux-green-soft: rgba(52, 199, 89, 0.16);
	--lux-amber: #d97706;
	--lux-amber-soft: rgba(255, 149, 0, 0.16);
	--lux-red: #e02d25;
	--lux-red-soft: rgba(255, 59, 48, 0.15);
	--lux-blue: #007aff;
	--lux-blue-soft: rgba(0, 122, 255, 0.14);
	--lux-violet: #7c3aed;
	--lux-violet-soft: rgba(124, 58, 237, 0.14);
	--lux-slate: #5c6e85;
	--lux-slate-soft: rgba(92, 110, 133, 0.14);
}

/* ===== LIQUID GLASS DARK ===== */
:host([data-card-theme="liquid-glass-dark"]) {
	--lux-bg: #0f192d;
	--lux-surface: linear-gradient(135deg, rgba(16, 26, 48, 0.76), rgba(9, 15, 29, 0.86));
	--lux-soft: rgba(255, 255, 255, 0.08);
	--lux-text: #f1f5f9;
	--lux-muted: #9eb0c8;
	--lux-line: rgba(255, 255, 255, 0.18);
	--lux-shadow: 0 12px 36px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.12);
	--lux-blur: blur(22px) saturate(180%);

	--lux-green: #30d158;
	--lux-green-soft: rgba(48, 209, 88, 0.18);
	--lux-amber: #ff9f0a;
	--lux-amber-soft: rgba(255, 159, 10, 0.18);
	--lux-red: #ff453a;
	--lux-red-soft: rgba(255, 69, 58, 0.18);
	--lux-blue: #0a84ff;
	--lux-blue-soft: rgba(10, 132, 255, 0.2);
	--lux-violet: #bf5af2;
	--lux-violet-soft: rgba(191, 90, 242, 0.2);
	--lux-slate: #98a8be;
	--lux-slate-soft: rgba(152, 168, 190, 0.16);
}

/* Akzent-Farbwelten */
:host([data-accent="emerald"]) {
	--lux-accent: var(--lux-green);
	--lux-accent-soft: var(--lux-green-soft);
}
:host([data-accent="blue"]) {
	--lux-accent: var(--lux-blue);
	--lux-accent-soft: var(--lux-blue-soft);
}
:host([data-accent="amber"]) {
	--lux-accent: var(--lux-amber);
	--lux-accent-soft: var(--lux-amber-soft);
}
:host([data-accent="violet"]) {
	--lux-accent: var(--lux-violet);
	--lux-accent-soft: var(--lux-violet-soft);
}
:host([data-accent="slate"]) {
	--lux-accent: var(--lux-slate);
	--lux-accent-soft: var(--lux-slate-soft);
}

* { box-sizing: border-box; }
.hidden, [hidden] { display: none !important; }

.lux-card {
	position: relative;
	width: 100%;
	height: 100%;
	min-width: 0;
	padding: 20px;
	background: var(--lux-surface);
	backdrop-filter: var(--lux-blur);
	-webkit-backdrop-filter: var(--lux-blur);
	border: 1px solid var(--lux-line);
	border-radius: 20px;
	box-shadow: var(--lux-shadow);
	display: flex;
	flex-direction: column;
	overflow-x: hidden;
	overflow-y: auto;
	color: var(--lux-text);
}

.lux-header {
	display: flex;
	align-items: center;
	gap: 12px;
	margin-bottom: 18px;
	min-width: 0;
}

.lux-symbol {
	display: grid;
	place-items: center;
	width: 40px;
	height: 40px;
	border-radius: 13px;
	color: var(--lux-accent);
	background: var(--lux-accent-soft);
	flex-shrink: 0;
}
.lux-symbol svg { width: 22px; height: 22px; }

.lux-head { min-width: 0; flex: 1; }
.lux-head h2 {
	margin: 0;
	font-size: 16.5px;
	font-weight: 720;
	letter-spacing: -0.3px;
	line-height: 1.25;
	overflow-wrap: anywhere;
}
.lux-sub {
	color: var(--lux-muted);
	font-size: 12px;
	margin: 4px 0 0;
	line-height: 1.45;
}

.lux-head-right {
	display: flex;
	align-items: center;
	gap: 6px;
	flex-wrap: wrap;
	justify-content: flex-end;
	flex-shrink: 0;
}

.lux-badge {
	display: inline-flex;
	gap: 5px;
	align-items: center;
	font-size: 11px;
	font-weight: 650;
	padding: 4px 9px;
	border-radius: 999px;
	background: var(--lux-soft);
	color: var(--lux-muted);
	white-space: normal;
	line-height: 1.25;
}
.lux-badge.good { color: var(--lux-green); background: var(--lux-green-soft); }
.lux-badge.warn { color: var(--lux-amber); background: var(--lux-amber-soft); }
.lux-badge.bad { color: var(--lux-red); background: var(--lux-red-soft); }
.lux-badge.info { color: var(--lux-blue); background: var(--lux-blue-soft); }
.lux-badge.violet { color: var(--lux-violet); background: var(--lux-violet-soft); }

.lux-dot {
	width: 6px;
	height: 6px;
	border-radius: 50%;
	background: currentColor;
	flex-shrink: 0;
}

/* Kompakter (i)-Info-Button */
.lux-info-btn {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	width: 22px;
	height: 22px;
	padding: 0;
	border-radius: 50%;
	border: 1px solid var(--lux-line);
	background: var(--lux-soft);
	color: var(--lux-muted);
	cursor: pointer;
	flex-shrink: 0;
	transition: color 0.15s ease, border-color 0.15s ease, background-color 0.15s ease;
}
.lux-info-btn svg { width: 13px; height: 13px; }
.lux-info-btn:hover,
.lux-info-btn[aria-expanded="true"] {
	color: var(--lux-accent);
	border-color: var(--lux-accent);
	background: var(--lux-accent-soft);
}
.lux-info-btn.warn {
	color: var(--lux-amber);
	border-color: color-mix(in srgb, var(--lux-amber) 55%, transparent);
	background: var(--lux-amber-soft);
}
.lux-info-btn.bad {
	color: var(--lux-red);
	border-color: color-mix(in srgb, var(--lux-red) 55%, transparent);
	background: var(--lux-red-soft);
}
.lux-info-btn:focus-visible {
	outline: 2px solid var(--lux-blue);
	outline-offset: 2px;
}

/* ===== DTA-LUCHS-STIL ZEITRAUM-POPOVER-SELEKTOR ===== */
.lux-rp-wrap {
	position: relative;
	display: inline-flex;
	align-items: center;
	max-width: 100%;
}
.lux-rp-bar {
	display: inline-flex;
	align-items: center;
	gap: 5px;
	max-width: 100%;
}
.lux-rp-trigger {
	display: inline-flex;
	align-items: center;
	gap: 7px;
	height: 28px;
	padding: 0 10px;
	border-radius: 9px;
	border: 1px solid var(--lux-line);
	background: var(--lux-soft);
	color: var(--lux-text);
	font: inherit;
	font-size: 11px;
	font-weight: 600;
	font-variant-numeric: tabular-nums;
	cursor: pointer;
	white-space: nowrap;
	max-width: 100%;
	transition: border-color 0.15s ease, background-color 0.15s ease;
}
.lux-rp-trigger:hover,
.lux-rp-trigger[aria-expanded="true"],
.lux-rp-trigger.custom-active {
	border-color: var(--lux-accent);
}
.lux-rp-trigger.custom-active {
	background: var(--lux-accent-soft);
}
.lux-rp-trigger-text {
	overflow: hidden;
	text-overflow: ellipsis;
}
.lux-rp-trigger-icon {
	display: inline-flex;
	color: var(--lux-muted);
	flex-shrink: 0;
}
.lux-rp-trigger-icon svg { width: 13px; height: 13px; }
.lux-rp-reset {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	width: 28px;
	height: 28px;
	padding: 0;
	border-radius: 9px;
	border: 1px solid var(--lux-line);
	background: var(--lux-soft);
	color: var(--lux-accent);
	cursor: pointer;
	flex-shrink: 0;
}
.lux-rp-reset:hover {
	border-color: var(--lux-accent);
	background: var(--lux-accent-soft);
}
.lux-rp-reset svg { width: 14px; height: 14px; }

.lux-rp-popover {
	position: absolute;
	top: calc(100% + 6px);
	left: 0;
	z-index: 40;
	display: grid;
	grid-template-columns: 146px 264px;
	width: min(410px, calc(100cqi - 16px));
	background: var(--lux-bg);
	color: var(--lux-text);
	border: 1px solid var(--lux-line);
	border-radius: 14px;
	box-shadow: 0 18px 46px rgba(0, 0, 0, 0.38);
	overflow: hidden;
}
.lux-rp-presets {
	display: flex;
	flex-direction: column;
	gap: 2px;
	padding: 10px 8px;
	border-right: 1px solid var(--lux-line);
	background: var(--lux-soft);
	overflow-y: auto;
}
.lux-rp-preset {
	font: inherit;
	font-size: 11.5px;
	font-weight: 550;
	color: var(--lux-text);
	background: transparent;
	border: 0;
	border-radius: 7px;
	padding: 6px 9px;
	text-align: left;
	cursor: pointer;
	white-space: nowrap;
}
.lux-rp-preset:hover {
	background: color-mix(in srgb, var(--lux-accent) 14%, transparent);
}
.lux-rp-preset.active {
	background: var(--lux-accent);
	color: #ffffff;
	font-weight: 650;
}
.lux-rp-main {
	padding: 12px;
	display: flex;
	flex-direction: column;
	gap: 10px;
	min-width: 0;
}
.lux-rp-inputs {
	display: grid;
	grid-template-columns: repeat(2, minmax(0, 1fr));
	gap: 8px;
}
.lux-rp-field {
	display: flex;
	flex-direction: column;
	gap: 3px;
	min-width: 0;
}
.lux-rp-field span {
	font-size: 10.5px;
	font-weight: 650;
	color: var(--lux-muted);
}
.lux-rp-input {
	width: 100%;
	font: inherit;
	font-size: 11px;
	font-variant-numeric: tabular-nums;
	color: var(--lux-text);
	background: var(--lux-soft);
	border: 1px solid var(--lux-line);
	border-radius: 8px;
	padding: 6px 7px;
	min-width: 0;
}
.lux-rp-input.invalid {
	border-color: var(--lux-red);
}
.lux-rp-cal-head {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
}
.lux-rp-month-label {
	font-size: 12.5px;
	font-weight: 700;
}
.lux-rp-nav-btn {
	width: 26px;
	height: 26px;
	border: 1px solid var(--lux-line);
	border-radius: 7px;
	background: var(--lux-soft);
	color: var(--lux-text);
	font-size: 15px;
	line-height: 1;
	cursor: pointer;
}
.lux-rp-nav-btn:hover {
	border-color: var(--lux-accent);
}
.lux-rp-weekdays,
.lux-rp-days {
	display: grid;
	grid-template-columns: repeat(7, minmax(0, 1fr));
	gap: 2px;
	text-align: center;
	font-variant-numeric: tabular-nums;
}
.lux-rp-wd {
	font-size: 10px;
	font-weight: 650;
	color: var(--lux-muted);
	padding-bottom: 3px;
}
.lux-rp-day {
	font: inherit;
	font-size: 11.5px;
	font-weight: 550;
	height: 28px;
	border: 0;
	border-radius: 7px;
	background: transparent;
	color: var(--lux-text);
	cursor: pointer;
	padding: 0;
}
.lux-rp-day:hover:not(:disabled) {
	background: color-mix(in srgb, var(--lux-accent) 22%, transparent);
}
.lux-rp-day.other {
	color: var(--lux-muted);
	opacity: 0.55;
}
.lux-rp-day.today {
	outline: 1px solid var(--lux-accent);
	outline-offset: -1px;
}
.lux-rp-day.in-range {
	background: var(--lux-accent-soft);
	color: var(--lux-text);
	border-radius: 4px;
}
.lux-rp-day.range-start,
.lux-rp-day.range-end {
	background: var(--lux-accent);
	color: #ffffff;
	font-weight: 700;
}
.lux-rp-day:disabled {
	opacity: 0.28;
	cursor: default;
}
.lux-rp-actions {
	display: flex;
	justify-content: flex-end;
	gap: 7px;
	margin-top: 2px;
}
.lux-rp-actions .lux-btn {
	padding: 6px 12px;
	font-size: 11.5px;
}

@container (max-width: 480px) {
	.lux-rp-popover {
		grid-template-columns: 1fr;
		width: min(320px, calc(100cqi - 16px));
	}
	.lux-rp-presets {
		flex-direction: row;
		overflow-x: auto;
		scrollbar-width: none;
		border-right: 0;
		border-bottom: 1px solid var(--lux-line);
		padding: 7px;
		gap: 4px;
	}
	.lux-rp-presets::-webkit-scrollbar {
		display: none;
	}
	.lux-rp-preset {
		flex-shrink: 0;
		padding: 4px 8px;
		font-size: 11px;
		border: 1px solid var(--lux-line);
	}
}

.lux-muted { color: var(--lux-muted); }
.lux-small { font-size: 12px; }
.lux-tiny { font-size: 10.5px; }
.lux-num { font-variant-numeric: tabular-nums; }

.lux-split {
	display: flex;
	justify-content: space-between;
	align-items: center;
	gap: 10px;
	flex-wrap: wrap;
	min-width: 0;
}

.lux-hero {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 14px;
	margin: 2px 0 16px;
	min-width: 0;
}
.lux-hero-number {
	font-size: 46px;
	font-weight: 740;
	letter-spacing: -1.8px;
	line-height: 1;
	font-variant-numeric: tabular-nums;
}
.lux-hero-number small {
	font-size: 19px;
	letter-spacing: 0;
	color: var(--lux-muted);
	font-weight: 600;
}
.lux-hero-title {
	font-size: 30px;
	font-weight: 740;
	letter-spacing: -0.9px;
	line-height: 1.1;
	margin: 5px 0 10px;
	overflow-wrap: anywhere;
}
.lux-hero-side {
	text-align: right;
	min-width: 0;
}
.lux-hero-side strong {
	display: block;
	font-size: 19px;
	font-weight: 720;
	margin-bottom: 4px;
	font-variant-numeric: tabular-nums;
}

.lux-metrics {
	display: grid;
	grid-template-columns: repeat(3, minmax(0, 1fr));
	gap: 10px;
	min-width: 0;
}
.lux-metrics.cols-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.lux-metrics.cols-4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }

.lux-metric {
	padding: 12px;
	border-radius: 13px;
	background: var(--lux-soft);
	min-width: 0;
}
.lux-metric-label {
	display: block;
	font-size: 11px;
	color: var(--lux-muted);
	line-height: 1.35;
}
.lux-metric strong {
	display: block;
	margin-top: 6px;
	font-size: 21px;
	font-weight: 720;
	letter-spacing: -0.5px;
	overflow-wrap: anywhere;
	font-variant-numeric: tabular-nums;
}
.lux-metric .lux-caption {
	display: block;
	color: var(--lux-muted);
	font-size: 10px;
	margin-top: 4px;
	line-height: 1.3;
}

.lux-row {
	display: flex;
	justify-content: space-between;
	align-items: center;
	gap: 12px;
	padding: 9px 0;
	border-bottom: 1px solid var(--lux-line);
	font-size: 12px;
	min-width: 0;
}
.lux-row:last-child { border-bottom: 0; }
.lux-row > span:first-child { color: var(--lux-muted); min-width: 0; }
.lux-row strong {
	text-align: right;
	font-variant-numeric: tabular-nums;
	overflow-wrap: anywhere;
}

.lux-note {
	border-radius: 12px;
	padding: 11px 13px;
	font-size: 12px;
	line-height: 1.55;
	background: var(--lux-soft);
	color: var(--lux-muted);
	margin-top: 14px;
}
.lux-note.good { background: var(--lux-green-soft); color: var(--lux-green); }
.lux-note.warn { background: var(--lux-amber-soft); color: var(--lux-amber); }
.lux-note.bad { background: var(--lux-red-soft); color: var(--lux-red); }
.lux-note.info { background: var(--lux-blue-soft); color: var(--lux-blue); }

.lux-actions {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
	margin-top: 14px;
}

.lux-btn, button.lux-btn {
	font: inherit;
	color: var(--lux-text);
	background: var(--lux-surface);
	border: 1px solid var(--lux-line);
	border-radius: 9px;
	padding: 8px 12px;
	font-size: 12px;
	font-weight: 650;
	cursor: pointer;
	transition: filter 0.15s ease, border-color 0.15s ease, background-color 0.15s ease;
}
.lux-btn.primary {
	color: #ffffff;
	background: var(--lux-accent);
	border-color: var(--lux-accent);
}
.lux-btn.danger {
	color: var(--lux-red);
	border-color: color-mix(in srgb, var(--lux-red) 45%, transparent);
	background: var(--lux-red-soft);
}
.lux-btn:hover:not(:disabled) { filter: brightness(0.96); }
.lux-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.lux-btn:focus-visible, input:focus-visible, select:focus-visible, summary:focus-visible {
	outline: 3px solid var(--lux-blue);
	outline-offset: 2px;
}

.lux-segments {
	display: inline-flex;
	flex-wrap: wrap;
	gap: 3px;
	background: var(--lux-soft);
	border-radius: 9px;
	padding: 3px;
	max-width: 100%;
}
.lux-segments button {
	font: inherit;
	color: var(--lux-muted);
	padding: 5px 9px;
	border: 0;
	border-radius: 7px;
	background: transparent;
	font-size: 11px;
	font-weight: 650;
	cursor: pointer;
}
.lux-segments button[aria-pressed="true"],
.lux-segments button.active {
	background: var(--lux-surface);
	color: var(--lux-text);
	box-shadow: 0 1px 4px rgba(25, 43, 68, 0.12);
}

.lux-scale {
	display: flex;
	justify-content: space-between;
	font-size: 10px;
	color: var(--lux-muted);
	font-variant-numeric: tabular-nums;
}

.lux-legend {
	display: flex;
	flex-wrap: wrap;
	gap: 10px 12px;
	font-size: 10.5px;
	color: var(--lux-muted);
	margin-top: 10px;
}
.lux-legend span {
	display: inline-flex;
	align-items: center;
	gap: 5px;
}
.lux-swatch {
	width: 8px;
	height: 8px;
	border-radius: 2px;
	display: inline-block;
	flex-shrink: 0;
}

.lux-empty {
	padding: 24px 14px;
	text-align: center;
	background: var(--lux-soft);
	border: 1px dashed var(--lux-line);
	border-radius: 13px;
	color: var(--lux-muted);
	font-size: 12.5px;
	line-height: 1.65;
}

.lux-footer {
	margin-top: auto;
	padding-top: 12px;
	display: flex;
	justify-content: space-between;
	align-items: center;
	gap: 8px;
	flex-wrap: wrap;
	font-size: 11px;
	color: var(--lux-muted);
	font-variant-numeric: tabular-nums;
}

.lux-write-feedback {
	margin-top: 10px;
	padding: 8px 11px;
	border-radius: 10px;
	font-size: 11.5px;
	line-height: 1.45;
}
.lux-write-feedback.pending { background: var(--lux-amber-soft); color: var(--lux-amber); }
.lux-write-feedback.ok { background: var(--lux-green-soft); color: var(--lux-green); }
.lux-write-feedback.error { background: var(--lux-red-soft); color: var(--lux-red); }

details.lux-details {
	margin-top: 12px;
	color: var(--lux-muted);
	font-size: 11.5px;
}
details.lux-details summary {
	cursor: pointer;
	padding: 4px 0;
	font-weight: 600;
	color: var(--lux-text);
}

dialog.lux-dialog {
	width: min(440px, calc(100vw - 28px));
	border: 1px solid var(--lux-line);
	background: var(--lux-bg);
	color: var(--lux-text);
	border-radius: 18px;
	padding: 22px;
	box-shadow: 0 24px 80px rgba(0, 0, 0, 0.35);
}
dialog.lux-dialog::backdrop {
	background: rgba(11, 26, 51, 0.52);
}
dialog.lux-dialog h3 {
	margin: 8px 0 10px;
	font-size: 19px;
	letter-spacing: -0.4px;
}
dialog.lux-dialog p {
	margin: 0 0 12px;
	font-size: 12.5px;
	line-height: 1.6;
	color: var(--lux-muted);
}
.lux-dialog-tag {
	font-size: 9.5px;
	font-weight: 750;
	letter-spacing: 0.9px;
	text-transform: uppercase;
	color: var(--lux-accent);
}
.lux-dialog-actions {
	display: flex;
	justify-content: flex-end;
	gap: 8px;
	margin-top: 16px;
	flex-wrap: wrap;
}

/* Expliziter Kompaktmodus */
:host([data-compact="true"]) .lux-card { padding: 14px; border-radius: 16px; }
:host([data-compact="true"]) .lux-header { gap: 9px; margin-bottom: 12px; }
:host([data-compact="true"]) .lux-symbol { width: 34px; height: 34px; border-radius: 10px; }
:host([data-compact="true"]) .lux-symbol svg { width: 18px; height: 18px; }
:host([data-compact="true"]) .lux-head h2 { font-size: 15px; }
:host([data-compact="true"]) .lux-sub { font-size: 11px; }
:host([data-compact="true"]) .lux-hero { margin: 0 0 12px; }
:host([data-compact="true"]) .lux-hero-number { font-size: 38px; }
:host([data-compact="true"]) .lux-hero-title { font-size: 24px; margin: 4px 0 8px; }
:host([data-compact="true"]) .lux-metrics { gap: 7px; }
:host([data-compact="true"]) .lux-metric { padding: 9px 10px; }
:host([data-compact="true"]) .lux-metric strong { font-size: 17px; margin-top: 4px; }
:host([data-compact="true"]) .lux-row { padding: 7px 0; font-size: 11.5px; }
:host([data-compact="true"]) .lux-note { padding: 9px 11px; font-size: 11.5px; margin-top: 10px; }
:host([data-compact="true"]) .lux-btn { padding: 7px 10px; font-size: 11.5px; }

@container (max-width: 420px) {
	.lux-card { padding: 15px; border-radius: 16px; }
	.lux-header { gap: 9px; margin-bottom: 13px; }
	.lux-metrics { gap: 7px; }
	.lux-metrics.cols-4 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
	.lux-metric { padding: 10px; }
	.lux-metric strong { font-size: 18px; }
	.lux-hero-number { font-size: 40px; }
	.lux-hero-title { font-size: 25px; }
	.lux-hero-side strong { font-size: 16px; }
	.lux-desktop-only { display: none !important; }
	.lux-mobile-only { display: block !important; }
}

@container (max-width: 320px) {
	.lux-card { padding: 12px; }
	.lux-metrics,
	.lux-metrics.cols-2,
	.lux-metrics.cols-4 { grid-template-columns: 1fr; }
	.lux-hero { align-items: flex-start; flex-direction: column; gap: 8px; }
	.lux-hero-side { text-align: left; }
	.lux-symbol { width: 32px; height: 32px; }
	.lux-head h2 { font-size: 14.5px; }
}

@media (prefers-reduced-motion: reduce) {
	* { scroll-behavior: auto !important; transition: none !important; animation: none !important; }
}
`;

export class LuxtronikBaseCard extends HTMLElement {
	static get stateMap() {
		return {};
	}

	static get actionMap() {
		return {};
	}

	static get defaultAccent() {
		return 'emerald';
	}

	static get defaultStaleAfterSec() {
		return 300;
	}

	static get sharedStyles() {
		return LUX_DESIGN_STYLES;
	}

	constructor() {
		super();
		this.attachShadow({ mode: 'open' });
		this._socket = null;
		this._settings = {};
		this._theme = '';
		this._editMode = false;
		this._values = {};
		this._states = {};
		this._subscriptions = [];
		this._subSeq = 0;
		this._rendered = false;
		this._connected = false;
		this._refs = {};
		this._valueTs = {};
		this._updateFrame = null;
		this._renderCount = 0;
		this._writeFeedback = null;
		this._writeFeedbackTimer = null;
		this._confirmDialogEl = null;
		this._baseOidHistMetaCache = new Map();
	}

	set socket(value) {
		if (this._socket === value) {
			return;
		}
		this._unsubscribeAll();
		this._baseOidHistMetaCache.clear();
		this._socket = value;
		if (this._connected) {
			this._resubscribe();
		}
	}

	get socket() {
		return this._socket;
	}

	set settings(value) {
		const prevInstance = this._getInstancePrefix();
		this._settings = value && typeof value === 'object' ? value : {};
		const nextInstance = this._getInstancePrefix();

		this._applyBaseVisualAttrs();

		if (this._connected && prevInstance !== nextInstance) {
			this._resubscribe();
		}
		if (this._rendered) {
			this._scheduleUpdate();
		}
	}

	get settings() {
		return this._settings;
	}

	set theme(value) {
		this._theme = value || '';
		if (this._theme === 'light' || this._theme === 'dark') {
			this.setAttribute('theme', this._theme);
		} else {
			this.removeAttribute('theme');
		}
		this._applyBaseVisualAttrs();
		if (this._rendered) {
			this._scheduleUpdate();
		}
	}

	get theme() {
		return this._theme;
	}

	set editMode(value) {
		const next = Boolean(value);
		if (this._editMode === next) {
			return;
		}
		this._editMode = next;
		this.toggleAttribute('data-edit-mode', next);
		if (this._rendered) {
			this._scheduleUpdate();
		}
	}

	get editMode() {
		return this._editMode;
	}

	connectedCallback() {
		this._connected = true;
		this._applyBaseVisualAttrs();
		if (!this._rendered) {
			this._renderBase();
			this._collectRefs();
			this._rendered = true;
		}
		this._resubscribe();
		this._scheduleUpdate();
	}

	disconnectedCallback() {
		this._connected = false;
		if (this._updateFrame !== null && typeof cancelAnimationFrame === 'function') {
			cancelAnimationFrame(this._updateFrame);
			this._updateFrame = null;
		}
		if (this._writeFeedbackTimer) {
			globalThis.clearTimeout(this._writeFeedbackTimer);
			this._writeFeedbackTimer = null;
		}
		this._unsubscribeAll();
	}

	/**
	 * Liest Einheit und aktivierte History-Instanzen (`common.custom`) für eine beliebige OID (gecacht).
	 *
	 * @param {string} oid - Vollständige Datenpunkt-ID.
	 * @param {Record<string, unknown>} [activeSocket] - Aktiver Socket.
	 * @returns {Promise<{ unit: string, historyInstances: string[] }>} Objekt-Metadaten.
	 */
	async _getOidHistoryMeta(oid, activeSocket = this._socket) {
		if (!oid) {
			return { unit: '', historyInstances: [] };
		}
		if (this._baseOidHistMetaCache.has(oid)) {
			return this._baseOidHistMetaCache.get(oid);
		}
		let meta = { unit: '', historyInstances: [] };
		if (typeof activeSocket?.getObject === 'function') {
			try {
				const obj = await activeSocket.getObject(oid);
				if (this._socket === activeSocket && obj) {
					const custom = obj.common?.custom;
					const instances = [];
					if (custom && typeof custom === 'object') {
						for (const [inst, entry] of Object.entries(custom)) {
							if (
								entry &&
								typeof entry === 'object' &&
								entry.enabled === true &&
								/^(influxdb|sql|history)\.\d+$/i.test(inst)
							) {
								instances.push(inst);
							}
						}
					}
					meta = {
						unit: typeof obj.common?.unit === 'string' ? obj.common.unit.trim() : '',
						historyInstances: instances,
					};
				}
			} catch {
				/* ignore */
			}
		}
		this._baseOidHistMetaCache.set(oid, meta);
		return meta;
	}

	/**
	 * Ermittelt die priorisierte Liste der abzufragenden History-Instanzen für eine OID
	 * (explizite Widget-Vorgabe -> auf der OID aktive Instanzen -> Adapter-Default -> System-Default).
	 *
	 * @param {string} oid - Vollständige Datenpunkt-ID.
	 * @param {string} explicitWidgetInst - Im Widget eingetragene History-Instanz (optional).
	 * @param {string} adapterDefaultInst - Im Adapter hinterlegte Standard-History-Instanz (optional).
	 * @param {Record<string, unknown>} [activeSocket] - Aktiver Socket.
	 * @returns {Promise<string[]>} Priorisierte Instanzliste (`''` steht für System-Default).
	 */
	async _resolveOidHistoryCandidates(
		oid,
		explicitWidgetInst = '',
		adapterDefaultInst = '',
		activeSocket = this._socket,
	) {
		const meta = await this._getOidHistoryMeta(oid, activeSocket);
		const list = [];
		const add = inst => {
			const clean = String(inst || '').trim();
			if (!list.includes(clean)) {
				list.push(clean);
			}
		};
		if (explicitWidgetInst) {
			add(explicitWidgetInst);
		}
		for (const inst of meta.historyInstances) {
			add(inst);
		}
		if (adapterDefaultInst) {
			add(adapterDefaultInst);
		}
		add('');
		return list;
	}

	_applyBaseVisualAttrs() {
		const cfg = this._settings || {};
		const rawTheme = String(cfg.cardTheme || 'auto')
			.trim()
			.toLowerCase();
		const cardTheme = VALID_THEMES.has(rawTheme) ? rawTheme : 'auto';
		this.setAttribute('data-card-theme', cardTheme);

		const rawAccent = String(cfg.accentColor || '')
			.trim()
			.toLowerCase();
		const accent = VALID_ACCENTS.has(rawAccent) ? rawAccent : this.constructor.defaultAccent || 'emerald';
		this.setAttribute('data-accent', accent);

		if (cfg.compact === true) {
			this.setAttribute('data-compact', 'true');
		} else {
			this.removeAttribute('data-compact');
		}
	}

	_scheduleUpdate() {
		if (!this._connected || !this._rendered) {
			return;
		}
		if (typeof requestAnimationFrame !== 'function') {
			this._renderCount++;
			this._updateView();
			return;
		}
		if (this._updateFrame !== null) {
			return;
		}
		this._updateFrame = requestAnimationFrame(() => {
			this._updateFrame = null;
			if (!this._connected || !this._rendered) {
				return;
			}
			this._renderCount++;
			this._updateView();
		});
	}

	_collectRefs() {
		this._refs = {};
		if (!this.shadowRoot) {
			return;
		}
		this.shadowRoot.querySelectorAll('[data-ref]').forEach(el => {
			this._refs[el.getAttribute('data-ref')] = el;
		});
		this.shadowRoot.querySelectorAll('[data-action]').forEach(btn => {
			btn.addEventListener('click', () => this._triggerAction(btn.getAttribute('data-action')));
		});
	}

	_getInstancePrefix() {
		const raw = this._settings?.instance;
		if (!raw || typeof raw !== 'string') {
			return '';
		}
		return raw.trim().replace(/^system\.adapter\./, '');
	}

	_unsubscribeAll() {
		this._subSeq++;
		if (this._socket && typeof this._socket.unsubscribeState === 'function') {
			for (const { oid, handler } of this._subscriptions) {
				try {
					this._socket.unsubscribeState(oid, handler);
				} catch {
					/* ignore */
				}
			}
		}
		this._subscriptions = [];
	}

	_classifyStateQuality(state, now = Date.now(), staleAfterSec = this.constructor.defaultStaleAfterSec) {
		if (!state || state.val === null || state.val === undefined) {
			return 'missing';
		}
		const q = typeof state.q === 'number' && Number.isFinite(state.q) ? state.q : 0;
		if (q >= 0x40 || (q & 0x01) !== 0 || (q & 0x02) !== 0 || (q & 0x20) !== 0) {
			return 'error';
		}
		if ((q & 0x10) !== 0) {
			return 'estimated';
		}
		if (state.ack === false) {
			return 'pending';
		}
		if (
			staleAfterSec > 0 &&
			typeof state.ts === 'number' &&
			state.ts > 0 &&
			now - state.ts > staleAfterSec * 1000
		) {
			return 'stale';
		}
		return 'confirmed';
	}

	_applyIncomingState(key, state, isInitial) {
		if (!state) {
			this._states[key] = {
				exists: false,
				val: null,
				confirmedVal: null,
				requestedVal: null,
				ack: null,
				q: null,
				ts: 0,
				lc: 0,
				from: '',
			};
			this._values[key] = null;
			return;
		}

		const ts = typeof state.ts === 'number' && Number.isFinite(state.ts) ? state.ts : isInitial ? 0 : Date.now();
		const prevTs = this._valueTs[key];
		if (prevTs !== undefined && (isInitial ? ts <= prevTs : ts < prevTs)) {
			return;
		}
		this._valueTs[key] = ts;

		const prev = this._states[key];
		const q = typeof state.q === 'number' && Number.isFinite(state.q) ? state.q : 0;
		const hasErrorQ = q >= 0x40 || (q & 0x01) !== 0 || (q & 0x02) !== 0 || (q & 0x20) !== 0;
		const ack = state.ack !== false;

		let confirmedVal = prev?.confirmedVal ?? null;
		let requestedVal = null;

		if (state.val === null || state.val === undefined) {
			confirmedVal = null;
			requestedVal = null;
		} else if (hasErrorQ) {
			confirmedVal = null;
			requestedVal = null;
		} else if (ack) {
			confirmedVal = state.val;
			requestedVal = null;
		} else {
			requestedVal = state.val;
		}

		this._states[key] = {
			exists: true,
			val: state.val,
			confirmedVal,
			requestedVal,
			ack,
			q,
			ts,
			lc: typeof state.lc === 'number' && Number.isFinite(state.lc) ? state.lc : ts,
			from: typeof state.from === 'string' ? state.from : '',
		};
		this._values[key] = state.val;
	}

	_resubscribe() {
		this._unsubscribeAll();
		this._values = {};
		this._states = {};
		this._valueTs = {};
		const seq = ++this._subSeq;
		const activeSocket = this._socket;

		const prefix = this._getInstancePrefix();
		if (!activeSocket || !prefix) {
			if (this._rendered && this._connected) {
				this._scheduleUpdate();
			}
			return;
		}

		const map = this.constructor.stateMap || {};
		for (const [key, relPath] of Object.entries(map)) {
			const oid = `${prefix}.${relPath}`;
			const handler = (_id, state) => {
				if (!this._connected || seq !== this._subSeq || this._socket !== activeSocket) {
					return;
				}
				this._applyIncomingState(key, state, false);
				if (this._rendered) {
					this._scheduleUpdate();
				}
			};
			this._subscriptions.push({ oid, handler });

			if (typeof activeSocket.subscribeState === 'function') {
				try {
					activeSocket.subscribeState(oid, handler);
				} catch {
					/* ignore */
				}
			}
			if (typeof activeSocket.getState === 'function') {
				Promise.resolve(activeSocket.getState(oid))
					.then(state => {
						if (!this._connected || seq !== this._subSeq || this._socket !== activeSocket) {
							return;
						}
						this._applyIncomingState(key, state || null, true);
						if (this._rendered) {
							this._scheduleUpdate();
						}
					})
					.catch(() => {});
			}
		}
	}

	_getStateMeta(key, options = {}) {
		const entry = this._states[key];
		const now = typeof options.now === 'number' ? options.now : Date.now();
		const staleAfterSec =
			typeof options.staleAfterSec === 'number' ? options.staleAfterSec : this.constructor.defaultStaleAfterSec;

		if (!entry || !entry.exists) {
			return {
				exists: false,
				val: null,
				confirmedVal: null,
				requestedVal: null,
				ack: null,
				q: null,
				ts: 0,
				lc: 0,
				ageSec: null,
				quality: 'missing',
				isConfirmed: false,
				isPending: false,
				isStale: false,
				isError: false,
				isMissing: true,
			};
		}

		const quality = this._classifyStateQuality(entry, now, staleAfterSec);
		const ageSec = entry.ts > 0 ? Math.max(0, (now - entry.ts) / 1000) : null;

		return {
			exists: true,
			val: entry.val,
			confirmedVal: entry.confirmedVal,
			requestedVal: entry.requestedVal,
			ack: entry.ack,
			q: entry.q,
			ts: entry.ts,
			lc: entry.lc,
			ageSec,
			quality,
			isConfirmed: quality === 'confirmed',
			isPending: quality === 'pending',
			isStale: quality === 'stale',
			isError: quality === 'error',
			isMissing: quality === 'missing',
		};
	}

	_getConfirmedNum(key, options = {}) {
		const meta = this._getStateMeta(key, options);
		if (meta.isMissing || meta.isError) {
			return null;
		}
		if (meta.isStale && options.allowStale === false) {
			return null;
		}
		if (meta.quality === 'estimated' && options.allowEstimated === false) {
			return null;
		}
		return this._toNum(meta.confirmedVal);
	}

	_getBoolTriState(key, options = {}) {
		const meta = this._getStateMeta(key, options);
		if (meta.isMissing || meta.isError) {
			return null;
		}
		if (meta.isStale && options.allowStale === false) {
			return null;
		}
		return this._toTriBool(meta.confirmedVal);
	}

	_getOverallQuality(keys, options = {}) {
		const rank = { error: 5, missing: 4, stale: 3, pending: 2, estimated: 1, confirmed: 0 };
		let worst = 'confirmed';
		let maxAgeSec = null;
		let latestTs = 0;
		let anyPresent = false;

		for (const key of keys) {
			const m = this._getStateMeta(key, options);
			if (m.exists) {
				anyPresent = true;
			}
			if ((rank[m.quality] ?? 0) > (rank[worst] ?? 0)) {
				worst = m.quality;
			}
			if (m.ageSec !== null && (maxAgeSec === null || m.ageSec > maxAgeSec)) {
				maxAgeSec = m.ageSec;
			}
			if (m.ts > latestTs) {
				latestTs = m.ts;
			}
		}

		return {
			quality: anyPresent ? worst : 'missing',
			maxAgeSec,
			latestTs,
		};
	}

	_canAct(requireConnectionState = true) {
		if (this._editMode || !this._connected || !this._socket || !this._getInstancePrefix()) {
			return false;
		}
		if (requireConnectionState && this._states.connected?.exists) {
			const conn = this._getBoolTriState('connected', { staleAfterSec: 0 });
			if (conn === false) {
				return false;
			}
		}
		return true;
	}

	_setWriteFeedback(status, message, clearAfterMs = 5500) {
		if (this._writeFeedbackTimer) {
			globalThis.clearTimeout(this._writeFeedbackTimer);
			this._writeFeedbackTimer = null;
		}
		this._writeFeedback = { status, message, ts: Date.now() };
		this._scheduleUpdate();

		if (clearAfterMs > 0) {
			this._writeFeedbackTimer = globalThis.setTimeout(() => {
				this._writeFeedbackTimer = null;
				this._writeFeedback = null;
				if (this._connected) {
					this._scheduleUpdate();
				}
			}, clearAfterMs);
		}
	}

	async _writeState(relPath, val, options = {}) {
		if (this._editMode) {
			if (!options.silent) {
				this._setWriteFeedback('error', 'Schreibbefehle sind im Bearbeitungsmodus gesperrt.');
			}
			return { ok: false, error: 'edit-mode' };
		}
		if (!this._connected) {
			return { ok: false, error: 'disconnected' };
		}
		const prefix = this._getInstancePrefix();
		if (!this._socket || !prefix || !relPath || typeof this._socket.setState !== 'function') {
			if (!options.silent) {
				this._setWriteFeedback('error', 'Keine aktive ioBroker-Verbindung zum Schreiben.');
			}
			return { ok: false, error: 'no-socket' };
		}

		if (!options.silent && options.pendingText) {
			this._setWriteFeedback('pending', options.pendingText, 0);
		}

		try {
			await Promise.resolve(this._socket.setState(`${prefix}.${relPath}`, val, false));
			if (!options.silent && options.successText) {
				this._setWriteFeedback('ok', options.successText, 4500);
			}
			return { ok: true };
		} catch (err) {
			const msg = err && typeof err.message === 'string' ? err.message : 'Schreibbefehl abgelehnt';
			if (!options.silent) {
				this._setWriteFeedback('error', `Schreibfehler: ${msg}`, 7000);
			}
			return { ok: false, error: msg };
		}
	}

	_confirmAction(opts) {
		if (!this.shadowRoot || typeof document === 'undefined') {
			return Promise.resolve(true);
		}
		if (!this._confirmDialogEl) {
			const dlg = document.createElement('dialog');
			dlg.className = 'lux-dialog';
			dlg.innerHTML = `
				<form method="dialog">
					<span class="lux-dialog-tag">Bestätigung erforderlich</span>
					<h3 data-dlg="title"></h3>
					<p data-dlg="desc"></p>
					<p data-dlg="note" class="lux-note" style="margin-top:0"></p>
					<div class="lux-dialog-actions">
						<button type="submit" value="cancel" class="lux-btn">Abbrechen</button>
						<button type="submit" value="confirm" class="lux-btn primary" data-dlg="confirm">Ausführen</button>
					</div>
				</form>
			`;
			this.shadowRoot.appendChild(dlg);
			this._confirmDialogEl = dlg;
		}

		const dlg = this._confirmDialogEl;
		const titleEl = dlg.querySelector('[data-dlg="title"]');
		const descEl = dlg.querySelector('[data-dlg="desc"]');
		const noteEl = dlg.querySelector('[data-dlg="note"]');
		const confirmBtn = dlg.querySelector('[data-dlg="confirm"]');

		if (titleEl) {
			titleEl.textContent = opts.title || 'Aktion bestätigen';
		}
		if (descEl) {
			descEl.textContent = opts.description || '';
		}
		if (noteEl) {
			noteEl.textContent = opts.note || '';
			noteEl.classList.toggle('hidden', !opts.note);
		}
		if (confirmBtn) {
			confirmBtn.textContent = opts.confirmLabel || 'Ausführen';
			confirmBtn.className = `lux-btn ${opts.danger ? 'danger' : 'primary'}`;
		}

		if (typeof dlg.showModal !== 'function') {
			return Promise.resolve(
				typeof globalThis.confirm === 'function'
					? globalThis.confirm(`${opts.title}\n\n${opts.description}`)
					: true,
			);
		}

		return new Promise(resolve => {
			dlg.returnValue = 'cancel';
			const onClose = () => {
				dlg.removeEventListener('close', onClose);
				resolve(dlg.returnValue === 'confirm');
			};
			dlg.addEventListener('close', onClose);
			dlg.showModal();
		});
	}

	_triggerAction(actionKey) {
		const map = this.constructor.actionMap || {};
		if (map[actionKey]) {
			return this._writeState(map[actionKey], true);
		}
		return Promise.resolve({ ok: false, error: 'unknown-action' });
	}

	_toNum(val) {
		if (val === null || val === undefined || val === '' || typeof val === 'boolean') {
			return null;
		}
		if (typeof val === 'number') {
			return Number.isFinite(val) ? val : null;
		}
		const normalized = String(val).trim().replace(',', '.');
		if (!/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(normalized)) {
			return null;
		}
		const n = Number(normalized);
		return Number.isFinite(n) ? n : null;
	}

	_toTriBool(val) {
		if (val === null || val === undefined || val === '') {
			return null;
		}
		if (typeof val === 'boolean') {
			return val;
		}
		if (typeof val === 'number') {
			if (val === 1) {
				return true;
			}
			if (val === 0) {
				return false;
			}
			return null;
		}
		const s = String(val).trim().toLowerCase();
		if (s === 'true' || s === '1' || s === 'ein' || s === 'on') {
			return true;
		}
		if (s === 'false' || s === '0' || s === 'aus' || s === 'off') {
			return false;
		}
		return null;
	}

	_toBool(val) {
		return this._toTriBool(val) === true;
	}

	_parseJson(raw, fallback = null) {
		if (raw === null || raw === undefined) {
			return fallback;
		}
		if (typeof raw === 'object') {
			return raw;
		}
		if (typeof raw !== 'string' || !raw.trim()) {
			return fallback;
		}
		try {
			return JSON.parse(raw);
		} catch {
			return fallback;
		}
	}

	_fmtTemp(val, digits = 1) {
		const n = this._toNum(val);
		return n === null ? '\u2013' : luxFmt(n, digits, '°C');
	}

	_fmtNum(val, unit = '', digits = 1) {
		const n = this._toNum(val);
		return n === null ? '\u2013' : luxFmt(n, digits, unit);
	}

	_fmtSec(sec) {
		const n = this._toNum(sec);
		if (n === null || n <= 0) {
			return '0:00';
		}
		const total = Math.round(n);
		const m = Math.floor(total / 60);
		const s = total % 60;
		return `${m}:${String(s).padStart(2, '0')}`;
	}

	_renderHeaderHtml(defaultTitle, subtitle, iconKind = 'heat', rightHtml = '') {
		const title = this._settings?.title || defaultTitle;
		return `<header class="lux-header">
			<div class="lux-symbol">${luxIcon(iconKind)}</div>
			<div class="lux-head">
				<h2 data-ref="title">${luxEsc(title)}</h2>
				<p class="lux-sub" data-ref="subtitle">${luxEsc(subtitle)}</p>
			</div>
			<div class="lux-head-right" data-ref="headerRight">${rightHtml}</div>
		</header>`;
	}

	_renderBase() {
		// In Unterklassen überschreiben
	}

	_updateView() {
		// In Unterklassen überschreiben
	}
}
