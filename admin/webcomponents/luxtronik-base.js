/* global requestAnimationFrame, cancelAnimationFrame */
/**
 * Gemeinsame Basisklasse & V2-Designsystem für alle Luxtronik `@iobroker/web-components`.
 * Kapselt Socket-Handling, State-Abos mit q/ack/Zeitstempel-Auswertung, rAF-Renderbündelung,
 * 3 Karten-Themes (Hell, Dunkel, Transparent/Host), Farbwelten, Kompaktlayout,
 * Sicherheitsdialoge sowie Edit-/Read-only-Schutz.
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

const VALID_THEMES = new Set(['auto', 'light', 'dark', 'transparent']);
const VALID_ACCENTS = new Set(['emerald', 'blue', 'amber', 'violet', 'slate']);

const LUX_HTML_ENTITIES = {
	'&': 'amp',
	'<': 'lt',
	'>': 'gt',
	'"': 'quot',
	"'": '#39',
};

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
 * Liefert ein klares V2-Linien-SVG-Icon für Karten-Header und Schemata.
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
	};
	return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[kind] || paths.heat}</svg>`;
}

/**
 * Gemeinsames V2-Stylesheet für alle Luxtronik-Webkomponenten.
 * Unterstützt 3 Design-Varianten (light, dark, transparent), 5 Akzent-Farbwelten
 * sowie automatisches und manuelles Kompaktlayout via CSS Container Queries.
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

:host([data-card-theme="transparent"]) {
	--lux-bg: transparent;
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

:host([data-card-theme="transparent"][theme="dark"]) {
	--lux-green: #4ade80;
	--lux-amber: #fbbf24;
	--lux-red: #f87171;
	--lux-blue: #60a5fa;
	--lux-violet: #c084fc;
	--lux-slate: #94a3b8;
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
	width: 100%;
	height: 100%;
	min-width: 0;
	padding: 20px;
	background: var(--lux-surface);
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

/* Bestätigungsdialog im Shadow DOM */
dialog.lux-dialog {
	width: min(440px, calc(100vw - 28px));
	border: 1px solid var(--lux-line);
	background: var(--lux-surface);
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

/* Expliziter Kompaktmodus (Setting compact=true) */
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

/* Automatisches Kompaktlayout via Container Queries */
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
	/**
	 * Mapping logischer Schlüssel auf relative Adapter-State-Pfade.
	 *
	 * @returns {Record<string, string>} State-Mapping.
	 */
	static get stateMap() {
		return {};
	}

	/**
	 * Mapping logischer Aktions-Schlüssel auf relative Action-State-Pfade.
	 *
	 * @returns {Record<string, string>} Action-Mapping.
	 */
	static get actionMap() {
		return {};
	}

	/**
	 * Standard-Akzentfarbe der Komponente (`emerald`, `blue`, `amber`, `violet`, `slate`).
	 *
	 * @returns {string} Standard-Akzent.
	 */
	static get defaultAccent() {
		return 'emerald';
	}

	/**
	 * Standard-Frischegrenze in Sekunden für Messwerte (0 = deaktiviert).
	 *
	 * @returns {number} Maximales Alter in Sekunden.
	 */
	static get defaultStaleAfterSec() {
		return 300;
	}

	/**
	 * Gemeinsames V2-Basis-CSS.
	 *
	 * @returns {string} CSS-Text.
	 */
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
	}

	/**
	 * Setzt den ioBroker-Socket und abonniert bei Bedarf neu.
	 *
	 * @param {Record<string, unknown> | null} value - Socket-Instanz.
	 */
	set socket(value) {
		if (this._socket === value) {
			return;
		}
		this._unsubscribeAll();
		this._socket = value;
		if (this._connected) {
			this._resubscribe();
		}
	}

	/**
	 * Gibt den aktiven Socket zurück.
	 *
	 * @returns {Record<string, unknown> | null} Socket-Instanz.
	 */
	get socket() {
		return this._socket;
	}

	/**
	 * Setzt die Widget-Einstellungen und aktualisiert Design-Attribute sowie Abos.
	 *
	 * @param {Record<string, unknown>} value - Widget-Settings.
	 */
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

	/**
	 * Gibt die aktuellen Widget-Einstellungen zurück.
	 *
	 * @returns {Record<string, unknown>} Widget-Settings.
	 */
	get settings() {
		return this._settings;
	}

	/**
	 * Setzt das vom Dashboard vorgegebene Theme (`light`, `dark` oder leer).
	 *
	 * @param {string} value - Theme-Name.
	 */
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

	/**
	 * Gibt das gesetzte Host-Theme zurück.
	 *
	 * @returns {string} Theme-Name.
	 */
	get theme() {
		return this._theme;
	}

	/**
	 * Setzt den Dashboard-Edit-Modus (sperrt Schreibaktionen).
	 *
	 * @param {boolean} value - Edit-Mode aktiv.
	 */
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

	/**
	 * Gibt zurück, ob der Edit-Modus aktiv ist.
	 *
	 * @returns {boolean} Edit-Mode-Flag.
	 */
	get editMode() {
		return this._editMode;
	}

	/**
	 * Lifecycle-Hook beim Einhängen ins DOM.
	 */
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

	/**
	 * Lifecycle-Hook beim Entfernen aus dem DOM.
	 */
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
	 * Wendet Theme-, Akzent- und Kompakt-Attribute konsistent auf dem Host-Element an.
	 */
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

	/**
	 * Plant genau ein `_updateView()` für den nächsten Animationsframe (Burst-Bündelung).
	 */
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

	/**
	 * Sammelt `[data-ref]`-Elemente und verdrahtet `[data-action]`-Buttons.
	 */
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

	/**
	 * Gibt das normalisierte Instanz-Präfix zurück (z. B. `luxtronik2-controller.0`).
	 *
	 * @returns {string} Instanz-Präfix oder leerer String.
	 */
	_getInstancePrefix() {
		const raw = this._settings?.instance;
		if (!raw || typeof raw !== 'string') {
			return '';
		}
		return raw.trim().replace(/^system\.adapter\./, '');
	}

	/**
	 * Meldet alle aktiven State-Abos sauber ab und erhöht die Abo-Generation.
	 */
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

	/**
	 * Klassifiziert die Datenqualität eines ioBroker-State-Objekts nach `q`, `ack` und Alter.
	 *
	 * @param {{ val?: unknown, ack?: boolean, q?: number, ts?: number, lc?: number, from?: string } | null} state - ioBroker-State oder null.
	 * @param {number} [now] - Aktueller Zeitstempel in ms.
	 * @param {number} [staleAfterSec] - Frischegrenze in Sekunden (0 = aus).
	 * @returns {'confirmed'|'estimated'|'pending'|'stale'|'error'|'missing'} Qualitätsstufe.
	 */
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

	/**
	 * Übernimmt ein eingehendes State-Update inkl. `q`, `ack`, `ts`, `lc` und getrenntem confirmed/requested-Wert.
	 *
	 * @param {string} key - Schlüssel aus `stateMap`.
	 * @param {{ val?: unknown, ack?: boolean, q?: number, ts?: number, lc?: number, from?: string } | null} state - ioBroker-State oder null.
	 * @param {boolean} isInitial - True bei initialem `getState`-Ergebnis.
	 */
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

	/**
	 * Abonniert alle States aus `stateMap` für die aktive Instanz neu (inkl. Race-Condition-Schutz).
	 */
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

	/**
	 * Liefert vollständige Metadaten inkl. aktueller Qualitäts- und Altersbewertung für einen abonnierten State.
	 *
	 * @param {string} key - Schlüssel aus `stateMap`.
	 * @param {{ staleAfterSec?: number, now?: number }} [options] - Optionale Prüfparameter.
	 * @returns {{
	 *   exists: boolean,
	 *   val: unknown,
	 *   confirmedVal: unknown,
	 *   requestedVal: unknown,
	 *   ack: boolean | null,
	 *   q: number | null,
	 *   ts: number,
	 *   lc: number,
	 *   ageSec: number | null,
	 *   quality: 'confirmed'|'estimated'|'pending'|'stale'|'error'|'missing',
	 *   isConfirmed: boolean,
	 *   isPending: boolean,
	 *   isStale: boolean,
	 *   isError: boolean,
	 *   isMissing: boolean
	 * }} State-Metadaten.
	 */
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

	/**
	 * Liest einen bestätigten numerischen Wert; fehlerhafte oder fehlende Werte liefern `null`.
	 *
	 * @param {string} key - Schlüssel aus `stateMap`.
	 * @param {{ staleAfterSec?: number, allowStale?: boolean, allowEstimated?: boolean }} [options] - Optionen.
	 * @returns {number | null} Zahl oder null.
	 */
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

	/**
	 * Liest einen dreiwertigen Boolean (`true`, `false`, `null`), damit fehlende Daten nicht zu „Aus“ werden.
	 *
	 * @param {string} key - Schlüssel aus `stateMap`.
	 * @param {{ staleAfterSec?: number, allowStale?: boolean }} [options] - Optionen.
	 * @returns {boolean | null} True, false oder null (unbekannt).
	 */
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

	/**
	 * Ermittelt die kombinierte Qualität und das höchste Messwertalter über mehrere Schlüssel.
	 *
	 * @param {string[]} keys - Liste der zu prüfenden State-Schlüssel.
	 * @param {{ staleAfterSec?: number }} [options] - Optionen.
	 * @returns {{ quality: string, maxAgeSec: number | null, latestTs: number }} Aggregierte Qualität.
	 */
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

	/**
	 * Prüft, ob Schreibaktionen aktuell zulässig sind (verbunden, Instanz gesetzt, kein Edit-Mode).
	 *
	 * @param {boolean} [requireConnectionState] - Optional: Prüft zusätzlich `this._states.connected` sofern abonniert.
	 * @returns {boolean} True wenn Aktionen erlaubt sind.
	 */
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

	/**
	 * Setzt ein kurzes sichtbares Schreib-Feedback (Pending / OK / Fehler) und plant ein Update.
	 *
	 * @param {'pending'|'ok'|'error'} status - Statusklasse.
	 * @param {string} message - Hinweistext.
	 * @param {number} [clearAfterMs] - Automatisches Ausblenden in ms (0 = bleibt stehen).
	 */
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

	/**
	 * Schreibt einen relativen Adapter-State mit sichtbarer Rückmeldung und Fehlerbehandlung.
	 *
	 * @param {string} relPath - Relativer State-Pfad.
	 * @param {unknown} val - Zu schreibender Wert.
	 * @param {{ pendingText?: string, successText?: string, silent?: boolean }} [options] - Feedback-Optionen.
	 * @returns {Promise<{ ok: boolean, error?: string }>} Schreibresultat.
	 */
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

	/**
	 * Öffnet einen barrierefreien Sicherheitsdialog im Shadow DOM vor kritischen Aktionen.
	 *
	 * @param {{ title: string, description: string, note?: string, confirmLabel?: string, danger?: boolean }} opts - Dialog-Texte.
	 * @returns {Promise<boolean>} True bei Bestätigung, sonst false.
	 */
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

	/**
	 * Löst eine über `actionMap` definierte Standardaktion aus.
	 *
	 * @param {string} actionKey - Schlüssel aus `actionMap`.
	 * @returns {Promise<{ ok: boolean, error?: string }>} Schreibresultat.
	 */
	_triggerAction(actionKey) {
		const map = this.constructor.actionMap || {};
		if (map[actionKey]) {
			return this._writeState(map[actionKey], true);
		}
		return Promise.resolve({ ok: false, error: 'unknown-action' });
	}

	/**
	 * Parst eine Zahl streng (inkl. Komma-Dezimaltrenner); ungültige Werte liefern `null`.
	 *
	 * @param {unknown} val - Rohwert.
	 * @returns {number | null} Endliche Zahl oder null.
	 */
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

	/**
	 * Parst einen dreiwertigen Boolean (`true`, `false` oder `null` bei unbekanntem/leerem Wert).
	 *
	 * @param {unknown} val - Rohwert.
	 * @returns {boolean | null} Boolean oder null.
	 */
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

	/**
	 * Legacy-Boolean-Helfer für noch nicht migrierte Komponenten.
	 *
	 * @param {unknown} val - Rohwert.
	 * @returns {boolean} True bei aktivem Wert, sonst false.
	 */
	_toBool(val) {
		return this._toTriBool(val) === true;
	}

	/**
	 * Parst JSON defensiv und gibt bei Fehlern den Fallback zurück.
	 *
	 * @param {unknown} raw - JSON-String oder bereits geparstes Objekt.
	 * @param {unknown} [fallback] - Rückgabewert bei Fehler.
	 * @returns {unknown} Geparstes Objekt oder Fallback.
	 */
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

	/**
	 * Formatiert eine Temperatur in °C im deutschen Zahlenformat.
	 *
	 * @param {unknown} val - Temperaturwert.
	 * @param {number} [digits] - Nachkommastellen.
	 * @returns {string} Formatierte Temperatur oder Gedankenstrich.
	 */
	_fmtTemp(val, digits = 1) {
		const n = this._toNum(val);
		return n === null ? '\u2013' : luxFmt(n, digits, '°C');
	}

	/**
	 * Formatiert eine Zahl mit optionaler Einheit im deutschen Zahlenformat.
	 *
	 * @param {unknown} val - Numerischer Wert.
	 * @param {string} [unit] - Einheit.
	 * @param {number} [digits] - Nachkommastellen.
	 * @returns {string} Formatierter Wert oder Gedankenstrich.
	 */
	_fmtNum(val, unit = '', digits = 1) {
		const n = this._toNum(val);
		return n === null ? '\u2013' : luxFmt(n, digits, unit);
	}

	/**
	 * Formatiert Sekunden als `m:ss`.
	 *
	 * @param {unknown} sec - Dauer in Sekunden.
	 * @returns {string} Formatierte Zeitspanne.
	 */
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

	/**
	 * Erzeugt das V2-Standard-Kartenheader-Markup.
	 *
	 * @param {string} defaultTitle - Standardtitel.
	 * @param {string} subtitle - Untertitel.
	 * @param {string} [iconKind] - Icon-Typ aus `luxIcon`.
	 * @param {string} [rightHtml] - Optionales HTML für rechte Badges/Buttons.
	 * @returns {string} Header-HTML.
	 */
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

	/**
	 * Rendert das Basis-DOM im Shadow Root (wird in Unterklassen überschrieben).
	 */
	_renderBase() {
		// In Unterklassen überschreiben
	}

	/**
	 * Aktualisiert die Ansicht anhand der aktuellen State-Metadaten (wird in Unterklassen überschrieben).
	 */
	_updateView() {
		// In Unterklassen überschreiben
	}
}
