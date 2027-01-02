/* global ResizeObserver, requestAnimationFrame, cancelAnimationFrame */
/**
 * <luxtronik-history-chart>
 * V2-Verlaufsdiagramm mit Dual-Y-Achse (Temperaturen & HUP-Spannung),
 * DTA-Luchs-Stil Zeitraum-Popover (Presets, Von/Bis & Kalender), automatischer
 * Per-OID-History-Erkennung (`common.custom`), wählbarem Rücklauf-Sensor
 * (Rücklauf / Rücklauf extern / Beide), dynamischen Aktiv-Badges oben rechts,
 * platzsparendem `(i)`-Hinweis, responsivem Desktop-/Tablet-/Handy-Layout,
 * optionalem Auffüllen von Datenlücken sowie Maus-, Touch- und Tastatur-Tooltip.
 */
import {
	LUX_DESIGN_STYLES,
	LuxDateRangeController,
	LuxtronikBaseCard,
	luxBadge,
	luxDateRangePickerHtml,
	luxIcon,
} from './luxtronik-base.js';

const HISTORY_LIMIT = 2000;

const TIMEFRAMES = [
	{ hours: 1, label: '1 h' },
	{ hours: 6, label: '6 h' },
	{ hours: 24, label: '24 h' },
	{ hours: 168, label: '7 T' },
	{ hours: 720, label: '30 T' },
];

const RETURN_SOURCES = new Set(['return', 'return_ext', 'both']);

const LINE_SERIES = [
	{
		key: 'supplyTemp',
		label: 'Vorlauf',
		shortLabel: 'VL',
		relId: 'Information.01_Temperatures.temperature_supply',
		defaultColor: '#3b82f6',
		defaultAlpha: 1,
		colorOpt: 'colorSupply',
		alphaOpt: 'alphaSupply',
		axis: 'left',
		unit: '°C',
		width: 1.9,
		stepped: false,
		hasFill: false,
		defaultFillAlpha: 0,
		fillAlphaOpt: null,
	},
	{
		key: 'returnTemp',
		label: 'Rücklauf',
		shortLabel: 'RL',
		relId: 'Information.01_Temperatures.temperature_return',
		defaultColor: '#22c55e',
		defaultAlpha: 1,
		colorOpt: 'colorReturn',
		alphaOpt: 'alphaReturn',
		axis: 'left',
		unit: '°C',
		width: 1.9,
		stepped: false,
		hasFill: false,
		defaultFillAlpha: 0,
		fillAlphaOpt: null,
		returnMode: 'return',
	},
	{
		key: 'returnExtTemp',
		label: 'Rücklauf extern',
		shortLabel: 'RL ext.',
		relId: 'Information.01_Temperatures.temperature_return_ext',
		defaultColor: '#84cc16',
		defaultAlpha: 1,
		colorOpt: 'colorReturnExt',
		alphaOpt: 'alphaReturnExt',
		axis: 'left',
		unit: '°C',
		width: 1.9,
		stepped: false,
		hasFill: false,
		defaultFillAlpha: 0,
		fillAlphaOpt: null,
		returnMode: 'return_ext',
	},
	{
		key: 'returnTarget',
		label: 'Rücklauf Soll',
		shortLabel: 'RL Soll',
		relId: 'Information.01_Temperatures.temperature_target_return',
		defaultColor: '#c98b93',
		defaultAlpha: 1,
		colorOpt: 'colorReturnTarget',
		alphaOpt: 'alphaReturnTarget',
		axis: 'left',
		unit: '°C',
		width: 1.3,
		stepped: false,
		hasFill: false,
		defaultFillAlpha: 0,
		fillAlphaOpt: null,
	},
	{
		key: 'wwTemp',
		label: 'Warmwasser',
		shortLabel: 'WW',
		relId: 'Information.01_Temperatures.Warmwassertemperatur_Ist',
		defaultColor: '#ef4444',
		defaultAlpha: 1,
		colorOpt: 'colorWw',
		alphaOpt: 'alphaWw',
		axis: 'left',
		unit: '°C',
		width: 1.4,
		stepped: false,
		hasFill: true,
		defaultFillAlpha: 0.08,
		fillAlphaOpt: 'alphaWwFill',
	},
	{
		key: 'outsideTemp',
		label: 'Außen',
		shortLabel: 'AT',
		relId: 'Information.01_Temperatures.temperature_outside',
		defaultColor: '#06b6d4',
		defaultAlpha: 1,
		colorOpt: 'colorOutside',
		alphaOpt: 'alphaOutside',
		axis: 'left',
		unit: '°C',
		width: 1.5,
		stepped: false,
		hasFill: false,
		defaultFillAlpha: 0,
		fillAlphaOpt: null,
	},
	{
		key: 'hupVoltage',
		label: 'HUP',
		shortLabel: 'HUP',
		relId: 'Settings.04_HUP.heating_system_circ_pump_voltage_nominal',
		defaultColor: '#94a3b8',
		defaultAlpha: 1,
		colorOpt: 'colorHup',
		alphaOpt: 'alphaHup',
		axis: 'right',
		unit: 'V',
		width: 1.25,
		stepped: true,
		hasFill: false,
		defaultFillAlpha: 0,
		fillAlphaOpt: null,
	},
];

const BAND_SERIES = [
	{
		key: 'bm_hz',
		label: 'BM Heizen',
		modeCode: 0,
		defaultColor: '#eab308',
		defaultAlpha: 0.16,
		colorOpt: 'colorBandHeating',
		alphaOpt: 'alphaBandHeating',
		coolingOnly: false,
	},
	{
		key: 'bm_ww',
		label: 'BM Warmwasser',
		modeCode: 1,
		defaultColor: '#818cf8',
		defaultAlpha: 0.24,
		colorOpt: 'colorBandWw',
		alphaOpt: 'alphaBandWw',
		coolingOnly: false,
	},
	{
		key: 'bm_ab',
		label: 'BM Abtauen',
		modeCode: 4,
		defaultColor: '#60a5fa',
		defaultAlpha: 0.24,
		colorOpt: 'colorBandDefrost',
		alphaOpt: 'alphaBandDefrost',
		coolingOnly: false,
	},
	{
		key: 'bm_kl',
		label: 'BM Kühlen',
		modeCode: 7,
		defaultColor: '#38bdf8',
		defaultAlpha: 0.22,
		colorOpt: 'colorBandCooling',
		alphaOpt: 'alphaBandCooling',
		coolingOnly: true,
	},
	{
		key: 'bm_zip',
		label: 'ZIP',
		isZip: true,
		defaultColor: '#14b8a6',
		defaultAlpha: 0.28,
		colorOpt: 'colorBandZip',
		alphaOpt: 'alphaBandZip',
		coolingOnly: false,
	},
];

const ALL_SELECTABLE_KEYS = new Set([...LINE_SERIES.map(s => s.key), ...BAND_SERIES.map(b => b.key)]);

const MODE_LABELS = {
	0: 'Heizen',
	1: 'Warmwasser',
	2: 'Schwimmbad / PV',
	3: 'EVU-Sperre',
	4: 'Abtauen',
	5: 'Leerlauf',
	6: '2. Erzeuger',
	7: 'Kühlen',
};

const MODE_ACTIVE_PILLS = {
	0: { text: 'HZ aktiv', title: 'Heizbetrieb aktiv', bandKey: 'bm_hz', fallbackColor: '#eab308' },
	1: { text: 'WW aktiv', title: 'Warmwasserbereitung aktiv', bandKey: 'bm_ww', fallbackColor: '#818cf8' },
	2: { text: 'PV/Pool aktiv', title: 'Schwimmbad / PV aktiv', bandKey: null, fallbackColor: '#38bdf8' },
	3: { text: 'EVU-Sperre', title: 'EVU-Sperre aktiv', bandKey: null, fallbackColor: '#f59e0b' },
	4: { text: 'AB aktiv', title: 'Abtauen aktiv', bandKey: 'bm_ab', fallbackColor: '#60a5fa' },
	6: { text: '2. Erz. aktiv', title: '2. Wärmeerzeuger aktiv', bandKey: null, fallbackColor: '#f97316' },
	7: { text: 'KL aktiv', title: 'Kühlbetrieb aktiv', bandKey: 'bm_kl', fallbackColor: '#38bdf8' },
};

function parseColorRgba(colorStr, fallbackHex, alpha) {
	const clampedAlpha = Math.max(0, Math.min(1, Number.isFinite(alpha) ? alpha : 1));
	const raw = String(colorStr || '').trim();
	const hexMatch = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(raw);
	if (hexMatch) {
		let h = hexMatch[1];
		if (h.length === 3) {
			h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
		}
		return `rgba(${parseInt(h.slice(0, 2), 16)}, ${parseInt(h.slice(2, 4), 16)}, ${parseInt(h.slice(4, 6), 16)}, ${clampedAlpha})`;
	}
	const rgbMatch = /^rgba?\(\s*([0-9]{1,3})\s*,\s*([0-9]{1,3})\s*,\s*([0-9]{1,3})(?:\s*,\s*[0-9.]+)?\s*\)$/i.exec(
		raw,
	);
	if (rgbMatch) {
		return `rgba(${Math.min(255, parseInt(rgbMatch[1], 10))}, ${Math.min(255, parseInt(rgbMatch[2], 10))}, ${Math.min(255, parseInt(rgbMatch[3], 10))}, ${clampedAlpha})`;
	}
	if (fallbackHex && fallbackHex !== raw) {
		return parseColorRgba(fallbackHex, null, clampedAlpha);
	}
	return `rgba(148, 163, 184, ${clampedAlpha})`;
}

/**
 * Liefert passende Aggregations- und Lücken-Parameter dynamisch aus der gewählten Fensterdauer.
 *
 * @param {number} spanMs - Fensterlänge in ms.
 * @returns {{ agg: string, count: number, maxGapMs: number }} Parameter.
 */
function getSpanQueryParams(spanMs) {
	const hours = Math.max(0.25, spanMs / 3600000);
	if (hours <= 2) {
		return { agg: 'onchange', count: 0, maxGapMs: 15 * 60000 };
	}
	if (hours <= 8) {
		return { agg: 'minmax', count: 160, maxGapMs: 30 * 60000 };
	}
	if (hours <= 48) {
		return { agg: 'minmax', count: 200, maxGapMs: 90 * 60000 };
	}
	if (hours <= 240) {
		return { agg: 'minmax', count: 220, maxGapMs: 6 * 3600000 };
	}
	if (hours <= 900) {
		return { agg: 'minmax', count: 240, maxGapMs: 18 * 3600000 };
	}
	return { agg: 'minmax', count: 280, maxGapMs: 48 * 3600000 };
}

class LuxtronikHistoryChart extends LuxtronikBaseCard {
	static get defaultAccent() {
		return 'blue';
	}

	static get stateMap() {
		return {
			connected: 'info.connection',
			supplyTemp: 'Information.01_Temperatures.temperature_supply',
			returnTemp: 'Information.01_Temperatures.temperature_return',
			returnExtTemp: 'Information.01_Temperatures.temperature_return_ext',
			returnTarget: 'Information.01_Temperatures.temperature_target_return',
			wwTemp: 'Information.01_Temperatures.Warmwassertemperatur_Ist',
			outsideTemp: 'Information.01_Temperatures.temperature_outside',
			hupVoltage: 'Settings.04_HUP.heating_system_circ_pump_voltage_nominal',
			modeCode: 'Information.08_OperatingState.WP_BZ_akt',
			zipActive: 'Information.03_Outputs.Virtual_ZIP_Status',
		};
	}

	constructor() {
		super();
		this._hours = 24;
		this._hoursInitialized = false;
		this._customRange = null; // null = Live-Modus
		this._rangePicker = null;
		this._returnSource = 'return';
		this._lastReturnSetting = '';
		this._lastFillGaps = false;
		this._infoOpen = false;
		this._selectionInitialized = false;
		this._lastPrefix = '';
		this._lastHistorySetting = '';
		this._lastStyleKey = '';
		this._effectiveLayout = 'desktop';
		this._isNarrowMobile = false;
		this._fetchSeq = 0;
		this._cachedHistoryInstance = null;
		this._cachedHistoryPrefix = '';
		this._rangeStart = 0;
		this._rangeEnd = 0;
		this._seriesData = {};
		this._modePoints = [];
		this._zipPoints = [];
		this._historyTruncated = false;
		this._hasAnyHistory = false;
		this._hiddenKeys = new Set();
		this._hoverX = null;
		this._hoverY = 40;
		this._hoverRaf = null;
		this._plotRect = null;
		this._refreshTimer = null;
		this._resizeObserver = null;
		this._activeTouchPointerId = null;
	}

	set socket(value) {
		if (this.socket !== value) {
			this._fetchSeq++;
			this._cachedHistoryInstance = null;
			this._cachedHistoryPrefix = '';
			this._seriesData = {};
			this._modePoints = [];
			this._zipPoints = [];
		}
		super.socket = value;
		if (this._connected && this._rendered) {
			this._scheduleUpdate();
		}
	}

	get socket() {
		return super.socket;
	}

	connectedCallback() {
		super.connectedCallback();
		if (this._refreshTimer) {
			globalThis.clearInterval(this._refreshTimer);
		}
		this._refreshTimer = globalThis.setInterval(() => {
			if (this._connected && this._isLiveMode()) {
				void this._fetchHistory();
			}
		}, 60000);

		if (this._resizeObserver) {
			this._resizeObserver.disconnect();
			this._resizeObserver = null;
		}
		if (typeof ResizeObserver !== 'undefined') {
			this._resizeObserver = new ResizeObserver(() => {
				if (this._connected) {
					this._updateResponsiveLayout();
					this._drawChart();
				}
			});
			if (this._refs?.card) {
				this._resizeObserver.observe(this._refs.card);
			}
			if (this._refs?.chartWrap) {
				this._resizeObserver.observe(this._refs.chartWrap);
			}
		}
	}

	disconnectedCallback() {
		this._fetchSeq++;
		if (this._refreshTimer) {
			globalThis.clearInterval(this._refreshTimer);
			this._refreshTimer = null;
		}
		if (this._resizeObserver) {
			this._resizeObserver.disconnect();
			this._resizeObserver = null;
		}
		if (this._hoverRaf && typeof cancelAnimationFrame === 'function') {
			cancelAnimationFrame(this._hoverRaf);
			this._hoverRaf = null;
		}
		this._rangePicker?.destroy();
		super.disconnectedCallback();
	}

	_isLiveMode() {
		return this._customRange === null;
	}

	_getActiveWindow() {
		if (this._customRange) {
			return { start: this._customRange.start, end: this._customRange.end, isLive: false };
		}
		const end = Date.now();
		return { start: end - this._hours * 3600000, end, isLive: true };
	}

	_formatSpanBadge() {
		const win =
			this._rangeStart > 0 && this._rangeEnd > this._rangeStart
				? { start: this._rangeStart, end: this._rangeEnd }
				: this._getActiveWindow();
		const hours = Math.max(1, (win.end - win.start) / 3600000);
		if (hours >= 48) {
			return `${Math.round(hours / 24)} T`;
		}
		return `${Math.round(hours)} h`;
	}

	_isFillGapsEnabled() {
		return Boolean(this._settings?.fillGaps);
	}

	_resolveLayoutMode() {
		const cfgMode = String(this._settings?.layoutMode || 'auto')
			.trim()
			.toLowerCase();
		if (cfgMode === 'desktop' || cfgMode === 'tablet' || cfgMode === 'mobile') {
			return cfgMode;
		}
		const width = this._refs?.card?.clientWidth || this.clientWidth || 0;
		if (width > 0 && width <= 540) {
			return 'mobile';
		}
		if (width > 0 && width <= 860) {
			return 'tablet';
		}
		return 'desktop';
	}

	_updateResponsiveLayout() {
		const card = this._refs?.card;
		if (!card) {
			return false;
		}
		const nextLayout = this._resolveLayoutMode();
		const width = card.clientWidth || this.clientWidth || 0;
		const nextNarrow = nextLayout === 'mobile' && width > 0 && width <= 370;

		const changed = nextLayout !== this._effectiveLayout || nextNarrow !== this._isNarrowMobile;
		this._effectiveLayout = nextLayout;
		this._isNarrowMobile = nextNarrow;

		if (card.dataset.layout !== nextLayout) {
			card.dataset.layout = nextLayout;
		}
		card.classList.toggle('hc-narrow', nextNarrow);

		if (changed) {
			this._updateSubtitle();
		}
		return changed;
	}

	_syncRangePicker() {
		const showPicker = this._settings?.showDateSelector !== false;
		const win =
			this._rangeStart > 0 && this._rangeEnd > this._rangeStart
				? { start: this._rangeStart, end: this._rangeEnd, isLive: this._isLiveMode() }
				: this._getActiveWindow();

		this._rangePicker?.sync({
			visible: showPicker,
			start: win.start,
			end: win.end,
			isLive: win.isLive,
		});
	}

	_getActiveLineSeries() {
		return LINE_SERIES.filter(s => {
			if (!s.returnMode) {
				return true;
			}
			if (this._returnSource === 'both') {
				return true;
			}
			return s.returnMode === this._returnSource;
		});
	}

	_getLineStyle(s) {
		const cfg = this._settings || {};
		const useReturnColorForExt =
			s.key === 'returnExtTemp' && this._returnSource === 'return_ext' && !cfg.colorReturnExt;
		const colorKey = useReturnColorForExt ? 'colorReturn' : s.colorOpt;
		const alphaKey = useReturnColorForExt ? 'alphaReturn' : s.alphaOpt;
		const baseColor = String(cfg[colorKey] || s.defaultColor).trim() || s.defaultColor;
		const rawAlpha = this._toNum(cfg[alphaKey]);
		const alpha = rawAlpha !== null ? Math.max(0.05, Math.min(1, rawAlpha)) : s.defaultAlpha;
		let fill = null;
		if (s.hasFill && s.fillAlphaOpt) {
			const rawFillAlpha = this._toNum(cfg[s.fillAlphaOpt]);
			const fillAlpha = rawFillAlpha !== null ? Math.max(0, Math.min(0.9, rawFillAlpha)) : s.defaultFillAlpha;
			if (fillAlpha > 0) {
				fill = parseColorRgba(baseColor, s.defaultColor, fillAlpha);
			}
		}
		return { baseColor, alpha, stroke: parseColorRgba(baseColor, s.defaultColor, alpha), fill };
	}

	_getBandStyle(b) {
		const cfg = this._settings || {};
		const baseColor = String(cfg[b.colorOpt] || b.defaultColor).trim() || b.defaultColor;
		const rawAlpha = this._toNum(cfg[b.alphaOpt]);
		const alpha = rawAlpha !== null ? Math.max(0, Math.min(0.95, rawAlpha)) : b.defaultAlpha;
		return {
			baseColor,
			alpha,
			stroke: parseColorRgba(baseColor, b.defaultColor, Math.min(1, Math.max(0.45, alpha * 2.2))),
			fill: parseColorRgba(baseColor, b.defaultColor, alpha),
		};
	}

	_isCoolingVisible() {
		if (this._getConfirmedNum('modeCode', { staleAfterSec: 0 }) === 7) {
			return true;
		}
		if (this._modePoints.some(p => !p.bad && p.val === 7)) {
			return true;
		}
		const rawSel = this._settings?.visibleSeries;
		if (
			typeof rawSel === 'string' &&
			rawSel
				.split(',')
				.map(x => x.trim())
				.includes('bm_kl')
		) {
			return true;
		}
		if (Array.isArray(rawSel) && rawSel.map(x => String(x).trim()).includes('bm_kl')) {
			return true;
		}
		return false;
	}

	_getVisibleBands() {
		const coolingVis = this._isCoolingVisible();
		return BAND_SERIES.filter(b => !b.coolingOnly || coolingVis);
	}

	_computeStyleSignature() {
		const cfg = this._settings || {};
		const parts = [this._isCoolingVisible() ? 'cool1' : 'cool0', `ret:${this._returnSource}`];
		for (const s of LINE_SERIES) {
			parts.push(
				`${s.key}:${cfg[s.colorOpt] ?? ''}:${cfg[s.alphaOpt] ?? ''}:${s.fillAlphaOpt ? (cfg[s.fillAlphaOpt] ?? '') : ''}`,
			);
		}
		for (const b of BAND_SERIES) {
			parts.push(`${b.key}:${cfg[b.colorOpt] ?? ''}:${cfg[b.alphaOpt] ?? ''}`);
		}
		return parts.join('|');
	}

	_applyInitialSeriesSelection() {
		if (this._selectionInitialized) {
			return;
		}
		const rawSel = this._settings?.visibleSeries;
		let allowed = null;
		if (Array.isArray(rawSel)) {
			allowed = new Set(rawSel.map(k => String(k).trim()).filter(k => ALL_SELECTABLE_KEYS.has(k)));
		} else if (typeof rawSel === 'string' && rawSel.trim()) {
			const parts = rawSel
				.split(',')
				.map(k => k.trim())
				.filter(k => ALL_SELECTABLE_KEYS.has(k));
			if (parts.length > 0) {
				allowed = new Set(parts);
			}
		}
		this._hiddenKeys.clear();
		if (allowed && allowed.size > 0) {
			for (const key of ALL_SELECTABLE_KEYS) {
				if (!allowed.has(key)) {
					this._hiddenKeys.add(key);
				}
			}
		}
		this._selectionInitialized = true;
		this._syncLegendButtons();
	}

	_syncLegendButtons() {
		const buttons = this.shadowRoot?.querySelectorAll('.leg-btn') || [];
		for (const btn of buttons) {
			const key = btn.dataset.key;
			const isHidden = key ? this._hiddenKeys.has(key) : false;
			btn.classList.toggle('off', isHidden);
			btn.setAttribute('aria-pressed', String(!isHidden));
		}
	}

	_syncReturnButtons() {
		const group = this._refs?.returnGroup;
		if (!group) {
			return;
		}
		const showSwitch = this._settings?.showReturnSwitch !== false;
		group.classList.toggle('hidden', !showSwitch);

		const buttons = group.querySelectorAll('.ret-btn');
		for (const btn of buttons) {
			const src = btn.dataset.returnSource;
			const active = src === this._returnSource;
			btn.setAttribute('aria-pressed', String(active));
			btn.classList.toggle('active', active);
		}
	}

	_setReturnSource(nextSource) {
		if (!RETURN_SOURCES.has(nextSource) || nextSource === this._returnSource) {
			return;
		}
		this._returnSource = nextSource;

		if (nextSource === 'return' || nextSource === 'both') {
			this._hiddenKeys.delete('returnTemp');
		}
		if (nextSource === 'return_ext' || nextSource === 'both') {
			this._hiddenKeys.delete('returnExtTemp');
		}

		this._hideHover();
		this._syncReturnButtons();
		this._buildLegend();
		this._updateLiveHeader();

		const needFetch =
			((nextSource === 'return' || nextSource === 'both') && !this._seriesData.returnTemp) ||
			((nextSource === 'return_ext' || nextSource === 'both') && !this._seriesData.returnExtTemp);

		if (needFetch) {
			void this._fetchHistory();
		} else {
			this._drawChart();
		}
	}

	_renderBase() {
		const tfButtons = TIMEFRAMES.map(
			tf =>
				`<button type="button" class="tf-btn" data-hours="${tf.hours}" aria-pressed="false">${tf.label}</button>`,
		).join('');

		const tpl = document.createElement('template');
		tpl.innerHTML = `
			<style>
				${LUX_DESIGN_STYLES}

				.hc-card {
					gap: 10px;
					min-width: 0;
				}

				/* Header einzeilig exakt auf 24px ausgerichtet */
				.hc-header {
					margin-bottom: 0;
					align-items: center;
					gap: 8px 10px;
					flex-wrap: nowrap;
				}
				.hc-header .lux-head {
					min-width: 0;
					flex: 1 1 auto;
				}
				.hc-header .lux-head h2,
				.hc-header .lux-sub {
					white-space: nowrap;
					overflow: hidden;
					text-overflow: ellipsis;
				}
				.hc-head-right {
					display: flex;
					align-items: center;
					justify-content: flex-end;
					flex-wrap: nowrap;
					gap: 6px;
					margin-left: auto;
					flex-shrink: 0;
				}
				.hc-badge-wrap {
					display: inline-flex;
					align-items: center;
					flex-shrink: 0;
				}
				.hc-head-right .lux-badge {
					display: inline-flex;
					align-items: center;
					white-space: nowrap;
					height: 24px;
					padding: 0 9px;
					font-size: 11px;
					font-weight: 650;
					line-height: 1;
					border: 1px solid transparent;
					box-sizing: border-box;
				}
				.hc-head-right .lux-info-btn {
					width: 24px;
					height: 24px;
				}
				.hc-active-pills {
					display: inline-flex;
					align-items: center;
					flex-wrap: nowrap;
					gap: 5px;
				}
				.hc-active-pills:empty {
					display: none;
				}
				.hc-active-pill {
					display: inline-flex;
					align-items: center;
					gap: 5px;
					height: 24px;
					padding: 0 9px;
					border-radius: 999px;
					font-size: 11px;
					font-weight: 650;
					line-height: 1;
					border: 1px solid currentColor;
					white-space: nowrap;
					box-sizing: border-box;
				}
				.hc-active-dot {
					width: 6px;
					height: 6px;
					border-radius: 50%;
					background: currentColor;
					box-shadow: 0 0 6px currentColor;
					flex-shrink: 0;
				}

				.hc-info-note {
					margin-top: 0;
					padding: 8px 11px;
					font-size: 11.5px;
				}

				.hc-toolbar {
					display: flex;
					align-items: center;
					justify-content: space-between;
					flex-wrap: wrap;
					gap: 8px 12px;
					margin-bottom: 0;
					min-width: 0;
				}
				.hc-controls {
					display: flex;
					align-items: center;
					flex-wrap: wrap;
					gap: 6px 8px;
					min-width: 0;
				}
				.hc-return-switch button {
					white-space: nowrap;
				}

				.hc-live-readout {
					display: flex;
					flex-wrap: wrap;
					align-items: center;
					justify-content: flex-end;
					gap: 6px 10px;
					font-size: 12px;
					font-weight: 700;
					font-variant-numeric: tabular-nums;
					min-width: 0;
				}
				.hc-live-item {
					display: inline-flex;
					align-items: baseline;
					gap: 4px;
					white-space: nowrap;
				}
				.hc-live-item.dimmed {
					opacity: 0.42;
				}
				.hc-live-lbl {
					font-size: 10px;
					font-weight: 600;
					color: var(--lux-muted);
					opacity: 0.85;
				}

				.hc-legend {
					display: flex;
					flex-wrap: wrap;
					gap: 6px 7px;
					font-size: 11px;
					min-width: 0;
				}
				.leg-btn {
					display: inline-flex;
					align-items: center;
					gap: 5px;
					background: var(--lux-soft);
					border: 1px solid var(--lux-line);
					padding: 3px 8px;
					border-radius: 7px;
					color: var(--lux-text);
					font: inherit;
					cursor: pointer;
					white-space: nowrap;
					flex-shrink: 0;
				}
				.leg-btn.off {
					opacity: 0.38;
					text-decoration: line-through;
				}
				.leg-line {
					width: 14px;
					height: 2.5px;
					border-radius: 2px;
					display: inline-block;
					flex-shrink: 0;
				}
				.leg-band {
					width: 11px;
					height: 9px;
					border-radius: 3px;
					border: 1px solid currentColor;
					display: inline-block;
					flex-shrink: 0;
				}

				.hc-chart-wrap {
					position: relative;
					flex: 1 1 200px;
					min-height: 200px;
					width: 100%;
					min-width: 0;
					background: var(--lux-soft);
					border: 1px solid var(--lux-line);
					border-radius: 13px;
					padding: 4px;
					box-sizing: border-box;
				}
				.hc-chart-wrap canvas {
					display: block;
					width: 100%;
					height: 100%;
					outline: none;
					touch-action: pan-y;
				}
				.hc-chart-wrap canvas:focus-visible {
					outline: 2px solid var(--lux-blue);
					border-radius: 10px;
				}

				.hc-tooltip {
					position: absolute;
					min-width: 190px;
					max-width: 265px;
					background: rgba(18, 32, 54, 0.96);
					color: #f8fafc;
					border: 1px solid rgba(255, 255, 255, 0.18);
					border-radius: 10px;
					padding: 8px 10px;
					box-shadow: 0 10px 24px rgba(0, 0, 0, 0.45);
					font-size: 11.5px;
					line-height: 1.45;
					pointer-events: none;
					display: none;
					z-index: 12;
					font-variant-numeric: tabular-nums;
				}
				.tt-time {
					font-size: 10.5px;
					font-weight: 700;
					padding-bottom: 4px;
					margin-bottom: 4px;
					border-bottom: 1px solid rgba(255, 255, 255, 0.14);
				}
				.tt-row {
					display: flex;
					justify-content: space-between;
					align-items: center;
					gap: 10px;
				}
				.tt-left {
					display: inline-flex;
					align-items: center;
					gap: 6px;
					color: #cbd5e1;
					min-width: 0;
				}
				.tt-dot {
					width: 8px;
					height: 8px;
					border-radius: 50%;
					flex-shrink: 0;
				}
				.tt-val {
					font-weight: 700;
					color: #f8fafc;
					white-space: nowrap;
				}

				.hc-footer {
					padding-top: 2px;
					gap: 6px 10px;
				}

				/* ===== TABLET-MODUS (541–860 px oder explizit gewählt) ===== */
				.hc-card[data-layout="tablet"] {
					padding: 14px;
					gap: 8px;
				}
				.hc-card[data-layout="tablet"] .lux-head h2 {
					font-size: 15.5px;
				}
				.hc-card[data-layout="tablet"] .hc-toolbar {
					flex-direction: column;
					align-items: stretch;
					gap: 7px;
				}
				.hc-card[data-layout="tablet"] .hc-controls {
					justify-content: space-between;
				}
				.hc-card[data-layout="tablet"] .hc-live-readout {
					justify-content: flex-start;
					gap: 5px 8px;
					padding: 5px 8px;
					border-radius: 9px;
					background: var(--lux-soft);
					border: 1px solid var(--lux-line);
					font-size: 11.5px;
				}
				.hc-card[data-layout="tablet"] .leg-btn {
					padding: 4px 8px;
					min-height: 28px;
				}

				/* ===== HANDY-MODUS (<= 540 px oder explizit gewählt) ===== */
				.hc-card[data-layout="mobile"] {
					padding: 10px;
					gap: 7px;
				}
				.hc-card[data-layout="mobile"] .hc-header {
					gap: 6px;
				}
				.hc-card[data-layout="mobile"] .lux-symbol {
					width: 30px;
					height: 30px;
					border-radius: 9px;
				}
				.hc-card[data-layout="mobile"] .lux-head h2 {
					font-size: 14px;
					line-height: 1.2;
				}
				.hc-card[data-layout="mobile"] .lux-sub {
					font-size: 10.5px;
				}
				.hc-card[data-layout="mobile"] .hc-head-right {
					gap: 4px;
				}
				.hc-card[data-layout="mobile"] .hc-active-pill,
				.hc-card[data-layout="mobile"] .hc-head-right .lux-badge {
					height: 22px;
					padding: 0 7px;
					font-size: 10px;
				}
				.hc-card[data-layout="mobile"] .hc-head-right .lux-info-btn {
					width: 22px;
					height: 22px;
				}
				.hc-card[data-layout="mobile"] .hc-toolbar {
					flex-direction: column;
					align-items: stretch;
					gap: 6px;
				}
				.hc-card[data-layout="mobile"] .hc-controls {
					flex-direction: column;
					align-items: stretch;
					gap: 5px;
				}
				.hc-card[data-layout="mobile"] .lux-segments {
					display: flex;
					width: 100%;
					box-sizing: border-box;
				}
				.hc-card[data-layout="mobile"] .lux-segments button {
					flex: 1 1 0;
					padding: 5px 6px;
					min-height: 30px;
					font-size: 11.5px;
					text-align: center;
				}
				.hc-card[data-layout="mobile"] .lux-rp-wrap,
				.hc-card[data-layout="mobile"] .lux-rp-bar {
					width: 100%;
				}
				.hc-card[data-layout="mobile"] .lux-rp-trigger {
					flex: 1 1 auto;
					justify-content: space-between;
				}
				.hc-card[data-layout="mobile"] .hc-live-readout {
					display: grid;
					grid-template-columns: repeat(3, minmax(0, 1fr));
					gap: 4px;
					font-size: 11.5px;
				}
				.hc-card[data-layout="mobile"] .hc-live-item {
					justify-content: space-between;
					padding: 4px 6px;
					border-radius: 7px;
					background: var(--lux-soft);
					border: 1px solid var(--lux-line);
					gap: 3px;
				}
				.hc-card[data-layout="mobile"] .hc-live-lbl {
					font-size: 9.5px;
				}
				.hc-card[data-layout="mobile"] .hc-legend {
					flex-wrap: nowrap;
					overflow-x: auto;
					-webkit-overflow-scrolling: touch;
					scrollbar-width: none;
					padding-bottom: 2px;
					gap: 5px;
				}
				.hc-card[data-layout="mobile"] .hc-legend::-webkit-scrollbar {
					display: none;
				}
				.hc-card[data-layout="mobile"] .leg-btn {
					padding: 4px 8px;
					min-height: 28px;
					font-size: 10.5px;
				}
				.hc-card[data-layout="mobile"] .hc-chart-wrap {
					min-height: 175px;
					border-radius: 10px;
					padding: 3px;
				}
				.hc-card[data-layout="mobile"] .hc-tooltip {
					min-width: 148px;
					max-width: 196px;
					padding: 6px 8px;
					font-size: 10.5px;
					line-height: 1.38;
				}
				.hc-card[data-layout="mobile"] .hc-footer-hint {
					display: none;
				}
				.hc-card[data-layout="mobile"] .hc-footer {
					justify-content: flex-end;
					font-size: 10.5px;
				}

				/* Extra-schmale Smartphones (<= 370 px) */
				.hc-card.hc-narrow .lux-symbol {
					display: none;
				}
				.hc-card.hc-narrow .hc-live-readout {
					grid-template-columns: repeat(2, minmax(0, 1fr));
				}

				.hidden {
					display: none !important;
				}
			</style>

			<article class="lux-card hc-card" data-ref="card" data-layout="desktop">
				<header class="lux-header hc-header">
					<div class="lux-symbol">${luxIcon('chart')}</div>
					<div class="lux-head">
						<h2 data-ref="title">Temperatur- & Modusverlauf</h2>
						<p class="lux-sub" data-ref="subtitle">Gemeinsame Zeitachse mit sichtbaren Datenlücken</p>
					</div>
					<div class="lux-head-right hc-head-right">
						<div class="hc-active-pills" data-ref="activePills" aria-live="polite"></div>
						<div class="hc-badge-wrap" data-ref="statusBadgeWrap">${luxBadge('missing', 'Warte auf Daten')}</div>
						<button type="button" class="lux-info-btn" data-ref="infoBtn" aria-expanded="false" aria-label="Hinweise zum Diagramm anzeigen" title="Hinweise zum Diagramm">${luxIcon('info')}</button>
					</div>
				</header>

				<div class="lux-note hc-info-note hidden" data-ref="infoBox"></div>

				<div class="hc-toolbar">
					<div class="hc-controls">
						<div class="lux-segments" role="group" aria-label="Zeitraum" data-ref="tfGroup">${tfButtons}</div>
						${luxDateRangePickerHtml('Zeitraum für Verlaufschart wählen')}
						<div class="lux-segments hc-return-switch" role="group" aria-label="Rücklauf-Auswahl" data-ref="returnGroup">
							<button type="button" class="ret-btn" data-return-source="return" aria-pressed="true" title="Interner Rücklauf (temperature_return)">RL</button>
							<button type="button" class="ret-btn" data-return-source="return_ext" aria-pressed="false" title="Externer Rücklauf (temperature_return_ext)">RL ext.</button>
							<button type="button" class="ret-btn" data-return-source="both" aria-pressed="false" title="Beide Rücklauf-Sensoren anzeigen">Beide</button>
						</div>
					</div>
					<div class="hc-live-readout" data-ref="liveReadout">
						<span class="hc-live-item" data-ref="liveItemVl" title="Vorlauf">
							<span class="hc-live-lbl">VL</span>
							<span data-ref="liveVl">\u2013</span>
						</span>
						<span class="hc-live-item" data-ref="liveItemRl" title="Rücklauf">
							<span class="hc-live-lbl">RL</span>
							<span data-ref="liveRl">\u2013</span>
						</span>
						<span class="hc-live-item hidden" data-ref="liveItemRlExt" title="Rücklauf extern">
							<span class="hc-live-lbl">RL ext.</span>
							<span data-ref="liveRlExt">\u2013</span>
						</span>
						<span class="hc-live-item" data-ref="liveItemRlSoll" title="Rücklauf Soll">
							<span class="hc-live-lbl">Soll</span>
							<span data-ref="liveRlSoll">\u2013</span>
						</span>
						<span class="hc-live-item" data-ref="liveItemWw" title="Warmwasser">
							<span class="hc-live-lbl">WW</span>
							<span data-ref="liveWw">\u2013</span>
						</span>
						<span class="hc-live-item" data-ref="liveItemAt" title="Außentemperatur">
							<span class="hc-live-lbl">AT</span>
							<span data-ref="liveAt">\u2013</span>
						</span>
						<span class="hc-live-item" data-ref="liveItemHup" title="Heizungsumwälzpumpe">
							<span class="hc-live-lbl">HUP</span>
							<span data-ref="liveHup">\u2013</span>
						</span>
					</div>
				</div>

				<div class="hc-legend" data-ref="legend"></div>

				<div class="hc-chart-wrap" data-ref="chartWrap">
					<canvas tabindex="0" role="img" aria-label="Temperatur- und Modus-Verlaufsdiagramm. Mit Pfeiltasten links/rechts Werte prüfen." data-ref="canvas"></canvas>
					<div class="hc-tooltip" data-ref="tooltip"></div>
				</div>

				<footer class="lux-footer hc-footer hidden" data-ref="footerBar">
					<span class="hc-footer-hint" data-ref="footerInfo">Lücken bleiben sichtbar · Pfeiltasten oder Touch für Werte</span>
					<span data-ref="footerRange">\u2013</span>
				</footer>
			</article>
		`;
		this.shadowRoot.appendChild(tpl.content.cloneNode(true));
	}

	_collectRefs() {
		super._collectRefs();
		const r = this._refs;
		this._buildLegend();

		this._rangePicker = new LuxDateRangeController({
			shadowRoot: this.shadowRoot,
			hostEl: r.card,
			getCurrentRange: () =>
				this._rangeStart > 0 && this._rangeEnd > this._rangeStart
					? { start: this._rangeStart, end: this._rangeEnd, isLive: this._isLiveMode() }
					: this._getActiveWindow(),
			onApply: range => {
				this._customRange = range;
				this._seriesData = {};
				this._modePoints = [];
				this._zipPoints = [];
				this._hideHover();
				this._syncTimeframeButtons();
				this._syncRangePicker();
				this._updateSubtitle();
				void this._fetchHistory();
			},
			onResetLive: () => {
				this._customRange = null;
				this._seriesData = {};
				this._modePoints = [];
				this._zipPoints = [];
				this._hideHover();
				this._syncTimeframeButtons();
				this._syncRangePicker();
				this._updateSubtitle();
				void this._fetchHistory();
			},
		});

		if (r.infoBtn) {
			r.infoBtn.addEventListener('click', () => {
				this._infoOpen = !this._infoOpen;
				r.infoBtn.setAttribute('aria-expanded', String(this._infoOpen));
				if (r.infoBox) {
					r.infoBox.classList.toggle('hidden', !this._infoOpen);
				}
			});
		}

		if (r.tfGroup) {
			r.tfGroup.addEventListener('click', ev => {
				const btn = ev.target?.closest?.('.tf-btn');
				if (!btn) {
					return;
				}
				const h = parseInt(btn.dataset.hours, 10);
				if (Number.isFinite(h) && h > 0 && (h !== this._hours || !this._isLiveMode())) {
					this._hours = h;
					this._customRange = null;
					this._seriesData = {};
					this._modePoints = [];
					this._zipPoints = [];
					this._hideHover();
					this._syncTimeframeButtons();
					this._syncRangePicker();
					this._updateSubtitle();
					void this._fetchHistory();
				}
			});
		}

		if (r.returnGroup) {
			r.returnGroup.addEventListener('click', ev => {
				const btn = ev.target?.closest?.('.ret-btn');
				if (!btn) {
					return;
				}
				const src = btn.dataset.returnSource;
				if (src) {
					this._setReturnSource(src);
				}
			});
		}

		const wrap = r.chartWrap;
		if (wrap) {
			wrap.addEventListener('pointerdown', ev => {
				if (ev.pointerType === 'touch') {
					this._activeTouchPointerId = ev.pointerId;
				}
				this._handlePointer(ev, true);
			});
			wrap.addEventListener('pointermove', ev => {
				if (ev.pointerType === 'touch' && this._activeTouchPointerId !== ev.pointerId) {
					return;
				}
				this._handlePointer(ev, false);
			});
			wrap.addEventListener('pointerup', ev => {
				if (ev.pointerType === 'touch' && this._activeTouchPointerId === ev.pointerId) {
					this._activeTouchPointerId = null;
				}
			});
			wrap.addEventListener('pointercancel', () => {
				this._activeTouchPointerId = null;
				this._hideHover();
			});
			wrap.addEventListener('pointerleave', ev => {
				if (ev.pointerType !== 'touch') {
					this._hideHover();
				}
			});
		}

		if (r.canvas) {
			r.canvas.addEventListener('keydown', ev => {
				if (!this._plotRect) {
					return;
				}
				const p = this._plotRect;
				if (ev.key === 'Escape') {
					this._hideHover();
					return;
				}
				if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
					ev.preventDefault();
					const step = Math.max(8, p.width / 40);
					const curX = this._hoverX === null ? p.left + p.width / 2 : this._hoverX;
					const nextX = Math.max(
						p.left,
						Math.min(p.left + p.width, curX + (ev.key === 'ArrowRight' ? step : -step)),
					);
					this._applyHoverAt(nextX, p.top + 24);
				}
			});
		}
	}

	_buildLegend() {
		const legend = this._refs.legend;
		if (!legend) {
			return;
		}
		const frag = document.createDocumentFragment();
		const activeLines = this._getActiveLineSeries();
		const bands = this._getVisibleBands();

		for (const s of activeLines) {
			const st = this._getLineStyle(s);
			const btn = document.createElement('button');
			btn.type = 'button';
			btn.className = 'leg-btn';
			btn.dataset.key = s.key;
			const icon = document.createElement('span');
			icon.className = 'leg-line';
			icon.style.backgroundColor = st.stroke;
			const txt = document.createElement('span');
			txt.textContent = s.label;
			btn.appendChild(icon);
			btn.appendChild(txt);
			btn.addEventListener('click', () => this._toggleSeries(s.key, btn));
			frag.appendChild(btn);
		}

		for (const b of bands) {
			const st = this._getBandStyle(b);
			const btn = document.createElement('button');
			btn.type = 'button';
			btn.className = 'leg-btn';
			btn.dataset.key = b.key;
			const icon = document.createElement('span');
			icon.className = 'leg-band';
			icon.style.backgroundColor = st.fill;
			icon.style.borderColor = st.stroke;
			const txt = document.createElement('span');
			txt.textContent = b.label;
			btn.appendChild(icon);
			btn.appendChild(txt);
			btn.addEventListener('click', () => this._toggleSeries(b.key, btn));
			frag.appendChild(btn);
		}

		legend.replaceChildren(frag);
		this._syncLegendButtons();
	}

	_toggleSeries(key, btn) {
		if (this._hiddenKeys.has(key)) {
			this._hiddenKeys.delete(key);
			btn.classList.remove('off');
			btn.setAttribute('aria-pressed', 'true');
			this._updateLiveHeader();
			const isBand = BAND_SERIES.some(b => b.key === key);
			const missing = isBand
				? key === 'bm_zip'
					? this._zipPoints.length === 0
					: this._modePoints.length === 0
				: !this._seriesData[key];
			if (missing) {
				void this._fetchHistory();
				return;
			}
		} else {
			this._hiddenKeys.add(key);
			btn.classList.add('off');
			btn.setAttribute('aria-pressed', 'false');
			this._updateLiveHeader();
		}
		this._drawChart();
	}

	_syncTimeframeButtons() {
		const isLive = this._isLiveMode();
		const buttons = this.shadowRoot?.querySelectorAll('.tf-btn') || [];
		for (const btn of buttons) {
			const active = isLive && parseInt(btn.dataset.hours, 10) === this._hours;
			btn.setAttribute('aria-pressed', String(active));
			btn.classList.toggle('active', active);
		}
	}

	_updateSubtitle() {
		const r = this._refs;
		const fillGaps = this._isFillGapsEnabled();
		const prefix = this._getInstancePrefix();
		const spanLabel = this._formatSpanBadge();
		const periodText = this._isLiveMode() ? `Letzte ${spanLabel}` : `Zeitraum (${spanLabel})`;

		const infoMsg = fillGaps
			? 'Datenlücken werden durchgezeichnet · Maus, Touch oder Pfeiltasten für exakte Werte · History-Instanz wird automatisch je Datenpunkt erkannt.'
			: 'Datenlücken bleiben sichtbar (optional auffüllbar in den Widget-Einstellungen) · Maus, Touch oder Pfeiltasten für exakte Werte.';

		if (r.footerInfo) {
			r.footerInfo.textContent = fillGaps
				? 'Datenlücken werden aufgefüllt · Pfeiltasten oder Touch für Werte'
				: 'Lücken bleiben sichtbar · Pfeiltasten oder Touch für Werte';
		}
		if (r.infoBox) {
			const limitHint = this._historyTruncated
				? ` Hinweis: History-Limit (${HISTORY_LIMIT} Punkte) erreicht – kleineren Zeitraum wählen.`
				: '';
			r.infoBox.className = `lux-note hc-info-note ${this._historyTruncated ? 'warn' : ''}`.trim();
			r.infoBox.classList.toggle('hidden', !this._infoOpen);
			r.infoBox.textContent = `${infoMsg}${limitHint}`;
		}
		if (r.infoBtn) {
			r.infoBtn.classList.toggle('warn', this._historyTruncated);
			r.infoBtn.setAttribute('aria-expanded', String(this._infoOpen));
		}

		if (!r.subtitle) {
			return;
		}
		if (!prefix) {
			r.subtitle.textContent = 'Bitte Adapter-Instanz in den Einstellungen wählen';
			return;
		}
		if (this._effectiveLayout === 'mobile') {
			r.subtitle.textContent = fillGaps
				? `${periodText} · Datenlücken aufgefüllt`
				: `${periodText} · Temperatur- & Modusverlauf`;
		} else {
			r.subtitle.textContent = fillGaps
				? `${periodText} · gemeinsame Zeitachse (Datenlücken aufgefüllt)`
				: `${periodText} · gemeinsame Zeitachse mit sichtbaren Datenlücken`;
		}
	}

	/**
	 * Lädt History-Daten je Datenpunkt mit automatischer Per-OID-Erkennung (`common.custom`).
	 *
	 * @param {string} stateId - Vollständige State-ID.
	 * @param {number} start - Fensterbeginn in ms.
	 * @param {number} end - Fensterende in ms.
	 * @param {string} explicitWidgetHist - Optionale Widget-History-Instanz.
	 * @param {string} adapterHistoryInst - Standard-History-Instanz aus dem Adapter.
	 * @param {string} aggregate - Aggregationsmodus (`onchange`, `minmax`).
	 * @param {number} count - Stützpunktanzahl für `minmax`.
	 * @param {Record<string, unknown>} activeSocket - Aktiver Socket.
	 * @param {boolean} [withAnchor] - Vorherigen Stützpunkt vor `start` nachladen.
	 * @returns {Promise<{ points: Array<{ ts: number, val: unknown, bad: boolean }>, truncated: boolean }>} Ergebnis.
	 */
	async _queryHistory(
		stateId,
		start,
		end,
		explicitWidgetHist,
		adapterHistoryInst,
		aggregate,
		count,
		activeSocket,
		withAnchor = false,
	) {
		if (!activeSocket || typeof activeSocket.getHistory !== 'function') {
			return { points: [], truncated: false };
		}
		const normalize = res => {
			const list = Array.isArray(res) ? res : Array.isArray(res?.result) ? res.result : [];
			const pts = list
				.filter(p => p && typeof p.ts === 'number' && Number.isFinite(p.ts))
				.sort((a, b) => a.ts - b.ts)
				.map(p => {
					const q = typeof p.q === 'number' && Number.isFinite(p.q) ? p.q : 0;
					const bad = p.val === null || p.val === undefined || q >= 0x40;
					return { ts: p.ts, val: bad ? null : p.val, bad };
				});
			return { points: pts, rawCount: list.length };
		};

		const histInstances = await this._resolveOidHistoryCandidates(
			stateId,
			explicitWidgetHist,
			adapterHistoryInst,
			activeSocket,
		);

		for (const inst of histInstances) {
			const opts = {
				start,
				end,
				aggregate: aggregate || 'onchange',
				limit: HISTORY_LIMIT,
				from: false,
				ack: false,
				q: true,
			};
			if (count && count > 0 && aggregate && aggregate !== 'onchange' && aggregate !== 'none') {
				opts.count = count;
			}
			if (inst) {
				opts.instance = inst;
			}
			try {
				const res = await activeSocket.getHistory(stateId, opts);
				if (this._socket !== activeSocket) {
					return { points: [], truncated: false };
				}
				const main = normalize(res);
				const truncated = main.rawCount >= HISTORY_LIMIT;

				if (withAnchor && !main.points.some(p => p.ts <= start)) {
					const aOpts = {
						start: start - 48 * 3600000,
						end: start,
						aggregate: 'onchange',
						limit: 120,
						from: false,
						ack: false,
						q: true,
					};
					if (inst) {
						aOpts.instance = inst;
					}
					try {
						const aRes = await activeSocket.getHistory(stateId, aOpts);
						if (this._socket === activeSocket) {
							const before = normalize(aRes).points.filter(p => p.ts <= start);
							if (before.length > 0) {
								main.points.unshift(before[before.length - 1]);
							}
						}
					} catch {
						/* optional */
					}
				}

				if (main.points.length > 0) {
					return { points: main.points, truncated };
				}
			} catch {
				/* nächste History-Instanz versuchen */
			}
		}

		return { points: [], truncated: false };
	}

	async _fetchHistory() {
		const prefix = this._getInstancePrefix();
		const activeSocket = this._socket;
		const r = this._refs;
		if (!prefix || !activeSocket || !this._connected) {
			return;
		}

		const seq = ++this._fetchSeq;
		const win = this._getActiveWindow();
		const { start, end } = win;
		const spanParams = getSpanQueryParams(end - start);
		const fillGaps = this._isFillGapsEnabled();

		if (r.statusBadgeWrap) {
			r.statusBadgeWrap.innerHTML = luxBadge('info', 'Lade …');
		}

		const explicitWidgetHist = String(this._settings?.historyInstance || '').trim();
		let adapterHistoryInst = '';
		if (this._cachedHistoryPrefix === prefix && this._cachedHistoryInstance !== null) {
			adapterHistoryInst = this._cachedHistoryInstance;
		} else if (typeof activeSocket.getObject === 'function') {
			try {
				const adapterObj = await activeSocket.getObject(`system.adapter.${prefix}`);
				if (!this._connected || seq !== this._fetchSeq || this._socket !== activeSocket) {
					return;
				}
				adapterHistoryInst =
					adapterObj?.native?.history_auto_config && adapterObj?.native?.history_instance
						? String(adapterObj.native.history_instance).trim()
						: '';
			} catch {
				adapterHistoryInst = '';
			}
			this._cachedHistoryPrefix = prefix;
			this._cachedHistoryInstance = adapterHistoryInst;
		}

		const activeLines = this._getActiveLineSeries().filter(s => !this._hiddenKeys.has(s.key));
		const visibleBands = this._getVisibleBands();
		const needMode = visibleBands.some(b => !b.isZip && !this._hiddenKeys.has(b.key));
		const needZip = visibleBands.some(b => b.isZip && !this._hiddenKeys.has(b.key));

		const linePromises = activeLines.map(s =>
			this._queryHistory(
				`${prefix}.${s.relId}`,
				start,
				end,
				explicitWidgetHist,
				adapterHistoryInst,
				s.stepped ? 'onchange' : spanParams.agg,
				s.stepped ? 0 : spanParams.count,
				activeSocket,
				s.stepped || fillGaps,
			),
		);
		const modePromise = needMode
			? this._queryHistory(
					`${prefix}.Information.08_OperatingState.WP_BZ_akt`,
					start,
					end,
					explicitWidgetHist,
					adapterHistoryInst,
					'onchange',
					0,
					activeSocket,
					true,
				)
			: Promise.resolve({ points: [], truncated: false });
		const zipPromise = needZip
			? this._queryHistory(
					`${prefix}.Information.03_Outputs.Virtual_ZIP_Status`,
					start,
					end,
					explicitWidgetHist,
					adapterHistoryInst,
					'onchange',
					0,
					activeSocket,
					true,
				)
			: Promise.resolve({ points: [], truncated: false });

		const results = await Promise.all([...linePromises, modePromise, zipPromise]);
		if (
			!this._connected ||
			seq !== this._fetchSeq ||
			this._socket !== activeSocket ||
			this._getInstancePrefix() !== prefix
		) {
			return;
		}

		const nextData = { ...this._seriesData };
		let totalPoints = 0;
		let truncated = false;

		for (let i = 0; i < activeLines.length; i++) {
			const s = activeLines[i];
			const res = results[i];
			truncated = truncated || res.truncated;
			const pts = res.points.map(p => ({
				ts: p.ts,
				val: p.bad ? null : this._toNum(p.val),
				bad: p.bad || this._toNum(p.val) === null,
			}));
			nextData[s.key] = pts;
			totalPoints += pts.filter(p => !p.bad).length;
		}

		this._seriesData = nextData;
		if (needMode) {
			const mRes = results[activeLines.length];
			truncated = truncated || mRes.truncated;
			this._modePoints = mRes.points.map(p => ({
				ts: p.ts,
				val: p.bad ? null : this._toNum(p.val),
				bad: p.bad || this._toNum(p.val) === null,
			}));
			totalPoints += this._modePoints.filter(p => !p.bad).length;
		}
		if (needZip) {
			const zRes = results[activeLines.length + 1];
			truncated = truncated || zRes.truncated;
			this._zipPoints = zRes.points.map(p => {
				const tri = p.bad ? null : this._toTriBool(p.val);
				return { ts: p.ts, val: tri === null ? null : tri ? 1 : 0, bad: tri === null };
			});
			totalPoints += this._zipPoints.filter(p => !p.bad).length;
		}

		this._rangeStart = start;
		this._rangeEnd = end;
		this._historyTruncated = truncated;
		this._hasAnyHistory = totalPoints > 0;

		this._syncRangePicker();
		this._buildLegend();
		this._updateLiveHeader();
		this._updateSubtitle();

		if (r.statusBadgeWrap) {
			if (!this._hasAnyHistory) {
				r.statusBadgeWrap.innerHTML = luxBadge('missing', 'Keine Daten');
			} else if (this._historyTruncated) {
				r.statusBadgeWrap.innerHTML = luxBadge('pending', `Limit (${HISTORY_LIMIT})`);
			} else {
				r.statusBadgeWrap.innerHTML = luxBadge('confirmed', `${this._formatSpanBadge()} geladen`);
			}
		}
		if (r.footerRange) {
			const fmt = ts => new Date(ts).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
			r.footerRange.textContent = `${fmt(start)}\u2013${fmt(end)}`;
		}

		this._drawChart();
	}

	_buildStepIntervals(points, liveMeta, liveVal, start, end, fillGaps = false) {
		if (!Array.isArray(points) || points.length === 0) {
			return [];
		}
		const cleaned = points
			.map(p => ({ ts: p.ts, val: p.val, bad: Boolean(p.bad) }))
			.filter(p => !fillGaps || (!p.bad && p.val !== null));
		if (cleaned.length === 0) {
			return [];
		}
		const liveFresh =
			this._isLiveMode() &&
			liveMeta &&
			!liveMeta.isMissing &&
			!liveMeta.isError &&
			!liveMeta.isStale &&
			liveVal !== null;
		if (liveFresh && liveMeta.ts >= start && liveMeta.ts <= end) {
			const last = cleaned[cleaned.length - 1];
			if (liveMeta.ts > last.ts) {
				cleaned.push({ ts: liveMeta.ts, val: liveVal, bad: false });
			}
		}

		let curVal = null;
		let curBad = true;
		let idx = 0;
		for (let i = 0; i < cleaned.length; i++) {
			if (cleaned[i].ts <= start) {
				curVal = cleaned[i].bad ? null : cleaned[i].val;
				curBad = cleaned[i].bad;
				idx = i + 1;
			} else {
				break;
			}
		}

		const intervals = [];
		let cursor = start;
		for (let i = idx; i < cleaned.length; i++) {
			const pt = cleaned[i];
			if (pt.ts > end) {
				break;
			}
			if (pt.ts > cursor && !curBad && curVal !== null) {
				intervals.push({ start: cursor, end: pt.ts, val: curVal });
			}
			cursor = pt.ts;
			curVal = pt.bad ? null : pt.val;
			curBad = pt.bad;
		}
		if (cursor < end && !curBad && curVal !== null) {
			intervals.push({ start: cursor, end, val: curVal });
		}
		return intervals;
	}

	_getEffectivePoints(series) {
		const raw = this._seriesData[series.key] || [];
		if (raw.length === 0) {
			return [];
		}
		const pts = [...raw];
		if (this._isLiveMode()) {
			const meta = this._getStateMeta(series.key);
			const connState = this._getBoolTriState('connected', { staleAfterSec: 0 });
			if (connState !== false && !meta.isMissing && !meta.isError && !meta.isStale) {
				const live = this._toNum(meta.confirmedVal);
				if (live !== null && meta.ts > 0 && meta.ts <= this._rangeEnd) {
					const last = pts[pts.length - 1];
					if (!last || meta.ts - last.ts > 2000) {
						pts.push({ ts: meta.ts, val: live, bad: false });
					}
				}
			}
		}
		if (this._isFillGapsEnabled() && this._rangeEnd > this._rangeStart) {
			let lastValid = null;
			for (let i = pts.length - 1; i >= 0; i--) {
				if (!pts[i].bad && pts[i].val !== null) {
					lastValid = pts[i];
					break;
				}
			}
			if (lastValid && lastValid.ts < this._rangeEnd) {
				pts.push({ ts: this._rangeEnd, val: lastValid.val, bad: false });
			}
		}
		return pts;
	}

	_computeTempScale() {
		let minVal = Infinity;
		let maxVal = -Infinity;
		for (const s of this._getActiveLineSeries()) {
			if (s.axis !== 'left' || this._hiddenKeys.has(s.key)) {
				continue;
			}
			for (const p of this._getEffectivePoints(s)) {
				if (p.bad || p.val === null || p.ts < this._rangeStart || p.ts > this._rangeEnd) {
					continue;
				}
				if (p.val < minVal) {
					minVal = p.val;
				}
				if (p.val > maxVal) {
					maxVal = p.val;
				}
			}
		}
		if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) {
			return { min: 0, max: 60, step: 10 };
		}
		if (maxVal - minVal < 4) {
			minVal -= 2;
			maxVal += 2;
		}
		const pad = (maxVal - minVal) * 0.06;
		const min = Math.floor((minVal - pad) * 2) / 2;
		const max = Math.ceil((maxVal + pad) * 2) / 2;
		const span = max - min;
		const step = span > 50 ? 10 : span > 25 ? 5 : span > 10 ? 2 : 1;
		return { min, max, step };
	}

	_drawChart() {
		const r = this._refs;
		if (!r?.canvas || !r.chartWrap) {
			return;
		}
		const isMobile = this._effectiveLayout === 'mobile';
		const isTablet = this._effectiveLayout === 'tablet';
		const fillGaps = this._isFillGapsEnabled();
		const inset = isMobile ? 6 : 8;
		const width = r.chartWrap.clientWidth - inset;
		const height = r.chartWrap.clientHeight - inset;
		if (width < 40 || height < 40) {
			return;
		}

		const dpr = Math.min(globalThis.devicePixelRatio || 1, 2);
		r.canvas.width = Math.round(width * dpr);
		r.canvas.height = Math.round(height * dpr);
		const ctx = r.canvas.getContext('2d');
		if (!ctx) {
			return;
		}
		ctx.scale(dpr, dpr);
		ctx.clearRect(0, 0, width, height);

		const hostTextColor =
			(typeof globalThis.getComputedStyle === 'function' ? globalThis.getComputedStyle(this).color : '') ||
			'#65758a';

		const activeLines = this._getActiveLineSeries();
		const hupSeries = activeLines.find(s => s.key === 'hupVoltage');
		const showRightAxis =
			Boolean(hupSeries) && !this._hiddenKeys.has('hupVoltage') && (this._seriesData.hupVoltage?.length || 0) > 0;

		const padLeft = isMobile ? 34 : isTablet ? 42 : 50;
		const padRight = showRightAxis ? (isMobile ? 24 : isTablet ? 28 : 34) : isMobile ? 8 : 12;
		const padTop = 8;
		const padBottom = isMobile ? 20 : 24;
		const plotW = Math.max(20, width - padLeft - padRight);
		const plotH = Math.max(20, height - padTop - padBottom);
		this._plotRect = { left: padLeft, top: padTop, width: plotW, height: plotH };

		if (!this._rangeEnd || this._rangeEnd <= this._rangeStart || !this._hasAnyHistory) {
			ctx.save();
			ctx.fillStyle = hostTextColor;
			ctx.globalAlpha = 0.68;
			ctx.font = isMobile ? '11px sans-serif' : '12px sans-serif';
			ctx.textAlign = 'center';
			ctx.fillText(
				this._rangeEnd ? 'Keine History-Daten im gewählten Zeitraum' : 'Lade Verlaufsdaten …',
				width / 2,
				height / 2,
			);
			ctx.restore();
			return;
		}

		const span = this._rangeEnd - this._rangeStart;
		const spanParams = getSpanQueryParams(span);
		const xForTs = ts => padLeft + ((ts - this._rangeStart) / span) * plotW;

		const tempScale = this._computeTempScale();
		const yForTemp = val =>
			padTop + plotH - ((val - tempScale.min) / Math.max(0.1, tempScale.max - tempScale.min)) * plotH;
		const yForVolt = val => padTop + plotH - (Math.max(0, Math.min(10, val)) / 10) * plotH;

		const axisFont = isMobile ? '9.5px sans-serif' : '10.5px sans-serif';
		ctx.strokeStyle = 'rgba(127, 127, 127, 0.16)';
		ctx.lineWidth = 1;
		ctx.font = axisFont;
		ctx.textAlign = 'right';
		ctx.textBaseline = 'middle';

		const firstTick = Math.ceil(tempScale.min / tempScale.step) * tempScale.step;
		for (let t = firstTick; t <= tempScale.max; t += tempScale.step) {
			const y = Math.round(yForTemp(t)) + 0.5;
			ctx.beginPath();
			ctx.moveTo(padLeft, y);
			ctx.lineTo(padLeft + plotW, y);
			ctx.stroke();

			ctx.save();
			ctx.fillStyle = hostTextColor;
			ctx.globalAlpha = 0.68;
			ctx.fillText(isMobile ? `${Math.round(t)}°` : `${t.toFixed(1)}°`, padLeft - 6, y);
			ctx.restore();
		}

		if (showRightAxis) {
			ctx.save();
			ctx.fillStyle = hostTextColor;
			ctx.globalAlpha = 0.68;
			ctx.font = axisFont;
			ctx.textAlign = 'left';
			for (let v = 0; v <= 10; v += 2) {
				ctx.fillText(`${v}V`, padLeft + plotW + 5, yForVolt(v));
			}
			ctx.restore();
		}

		const minTickPx = isMobile ? 64 : isTablet ? 86 : 105;
		const targetTicks = Math.max(3, Math.floor(plotW / minTickPx));
		const niceStepsMin = [5, 10, 15, 30, 60, 120, 180, 240, 360, 720, 1440, 2880, 4320, 7200, 14400, 43200];
		const stepMs = (niceStepsMin.find(m => m >= span / 60000 / targetTicks) || 43200) * 60000;
		const firstX = Math.ceil(this._rangeStart / stepMs) * stepMs;
		const multiDay = span >= 48 * 3600000;

		ctx.textAlign = 'center';
		ctx.textBaseline = 'top';
		for (let ts = firstX; ts <= this._rangeEnd; ts += stepMs) {
			const x = xForTs(ts);
			if (x < padLeft + 16 || x > padLeft + plotW - 16) {
				continue;
			}
			const d = new Date(ts);
			const isMidnight = d.getHours() === 0 && d.getMinutes() === 0;
			const label =
				multiDay || isMidnight
					? `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.`
					: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
			ctx.save();
			ctx.fillStyle = hostTextColor;
			ctx.globalAlpha = isMidnight ? 0.95 : 0.68;
			ctx.font = isMidnight ? `600 ${axisFont}` : axisFont;
			ctx.fillText(label, x, padTop + plotH + (isMobile ? 4 : 6));
			ctx.restore();
		}

		ctx.save();
		ctx.beginPath();
		ctx.rect(padLeft, padTop, plotW, plotH);
		ctx.clip();

		// Modus- und ZIP-Bänder
		const visibleBands = this._getVisibleBands();
		const modeMeta = this._getStateMeta('modeCode');
		const modeIntervals = this._buildStepIntervals(
			this._modePoints,
			modeMeta,
			this._toNum(modeMeta.confirmedVal),
			this._rangeStart,
			this._rangeEnd,
			fillGaps,
		);
		for (const iv of modeIntervals) {
			const band = visibleBands.find(b => !b.isZip && b.modeCode === iv.val);
			if (!band || this._hiddenKeys.has(band.key)) {
				continue;
			}
			const st = this._getBandStyle(band);
			ctx.fillStyle = st.fill;
			ctx.fillRect(xForTs(iv.start), padTop, Math.max(1, xForTs(iv.end) - xForTs(iv.start)), plotH);
		}

		const zipBand = visibleBands.find(b => b.isZip);
		if (zipBand && !this._hiddenKeys.has(zipBand.key)) {
			const zipMeta = this._getStateMeta('zipActive');
			const zipTri = this._toTriBool(zipMeta.confirmedVal);
			const zipIntervals = this._buildStepIntervals(
				this._zipPoints,
				zipMeta,
				zipTri === null ? null : zipTri ? 1 : 0,
				this._rangeStart,
				this._rangeEnd,
				fillGaps,
			);
			const st = this._getBandStyle(zipBand);
			for (const iv of zipIntervals) {
				if (iv.val !== 1) {
					continue;
				}
				ctx.fillStyle = st.fill;
				ctx.fillRect(
					xForTs(iv.start),
					padTop + plotH * 0.5,
					Math.max(1.5, xForTs(iv.end) - xForTs(iv.start)),
					plotH * 0.5,
				);
			}
		}

		// Linien
		for (const s of activeLines) {
			if (this._hiddenKeys.has(s.key)) {
				continue;
			}
			const pts = this._getEffectivePoints(s);
			if (pts.length === 0) {
				continue;
			}
			const st = this._getLineStyle(s);
			const yFn = s.axis === 'right' ? yForVolt : yForTemp;

			const runs = [];
			let currentRun = [];
			for (const pt of pts) {
				if (pt.bad || pt.val === null) {
					if (!fillGaps && currentRun.length > 0) {
						runs.push(currentRun);
						currentRun = [];
					}
					continue;
				}
				if (
					!fillGaps &&
					currentRun.length > 0 &&
					!s.stepped &&
					pt.ts - currentRun[currentRun.length - 1].ts > spanParams.maxGapMs
				) {
					runs.push(currentRun);
					currentRun = [];
				}
				currentRun.push(pt);
			}
			if (currentRun.length > 0) {
				runs.push(currentRun);
			}

			for (const run of runs) {
				if (st.fill && run.length >= 2) {
					ctx.beginPath();
					ctx.moveTo(xForTs(run[0].ts), padTop + plotH);
					for (const p of run) {
						ctx.lineTo(xForTs(p.ts), yFn(p.val));
					}
					ctx.lineTo(xForTs(run[run.length - 1].ts), padTop + plotH);
					ctx.closePath();
					ctx.fillStyle = st.fill;
					ctx.fill();
				}

				ctx.beginPath();
				ctx.strokeStyle = st.stroke;
				ctx.lineWidth = isMobile ? Math.max(1.2, s.width * 0.9) : s.width;
				ctx.lineJoin = 'round';
				ctx.lineCap = 'round';
				if (s.stepped) {
					let prevY = yFn(run[0].val);
					ctx.moveTo(xForTs(run[0].ts), prevY);
					for (let i = 1; i < run.length; i++) {
						const x = xForTs(run[i].ts);
						const y = yFn(run[i].val);
						ctx.lineTo(x, prevY);
						ctx.lineTo(x, y);
						prevY = y;
					}
				} else {
					ctx.moveTo(xForTs(run[0].ts), yFn(run[0].val));
					for (let i = 1; i < run.length; i++) {
						ctx.lineTo(xForTs(run[i].ts), yFn(run[i].val));
					}
				}
				ctx.stroke();
			}
		}

		if (this._hoverX !== null && this._hoverX >= padLeft && this._hoverX <= padLeft + plotW) {
			ctx.strokeStyle = 'rgba(127, 127, 127, 0.55)';
			ctx.lineWidth = 1;
			ctx.setLineDash([4, 4]);
			ctx.beginPath();
			ctx.moveTo(this._hoverX + 0.5, padTop);
			ctx.lineTo(this._hoverX + 0.5, padTop + plotH);
			ctx.stroke();
			ctx.setLineDash([]);
		}

		ctx.restore();
	}

	_lookupValueAt(pts, ts, stepped, maxGapMs, fillGaps = false) {
		if (!pts || pts.length === 0) {
			return null;
		}
		const source = fillGaps ? pts.filter(p => !p.bad && p.val !== null) : pts;
		if (source.length === 0) {
			return null;
		}
		if (ts < source[0].ts) {
			return null;
		}
		const last = source[source.length - 1];
		if (ts > last.ts) {
			if (stepped && ts <= this._rangeEnd && !last.bad && last.val !== null) {
				return last.val;
			}
			return null;
		}
		let lo = 0;
		let hi = source.length - 1;
		while (lo <= hi) {
			const mid = (lo + hi) >> 1;
			if (source[mid].ts <= ts) {
				lo = mid + 1;
			} else {
				hi = mid - 1;
			}
		}
		const p1 = source[Math.max(0, hi)];
		const p2 = source[Math.min(source.length - 1, lo)];
		if (!p1 || p1.bad || p1.val === null) {
			return null;
		}
		if (stepped || !p2 || p2.ts === p1.ts) {
			return p1.val;
		}
		if (p2.bad || p2.val === null || (!fillGaps && p2.ts - p1.ts > maxGapMs)) {
			return null;
		}
		return p1.val + ((ts - p1.ts) / (p2.ts - p1.ts)) * (p2.val - p1.val);
	}

	_handlePointer(ev, isDown) {
		if (!this._refs.chartWrap || !this._plotRect) {
			return;
		}
		const pad = this._effectiveLayout === 'mobile' ? 3 : 4;
		const rect = this._refs.chartWrap.getBoundingClientRect();
		const x = ev.clientX - rect.left - pad;
		const y = ev.clientY - rect.top - pad;
		const p = this._plotRect;
		if (x < p.left || x > p.left + p.width || y < p.top || y > p.top + p.height) {
			this._hideHover();
			return;
		}
		if (isDown && ev.pointerType === 'touch' && this._hoverX !== null && Math.abs(this._hoverX - x) < 10) {
			this._hideHover();
			return;
		}
		this._applyHoverAt(x, y);
	}

	_applyHoverAt(x, y) {
		const r = this._refs;
		if (!r?.chartWrap || !r.tooltip || !this._plotRect || !this._rangeEnd || !this._hasAnyHistory) {
			return;
		}
		const p = this._plotRect;
		const spanParams = getSpanQueryParams(this._rangeEnd - this._rangeStart);
		const fillGaps = this._isFillGapsEnabled();

		this._hoverX = x;
		this._hoverY = y;
		if (typeof requestAnimationFrame === 'function') {
			if (!this._hoverRaf) {
				this._hoverRaf = requestAnimationFrame(() => {
					this._hoverRaf = null;
					if (this._connected) {
						this._drawChart();
					}
				});
			}
		} else {
			this._drawChart();
		}

		const ts = this._rangeStart + ((x - p.left) / p.width) * (this._rangeEnd - this._rangeStart);
		const frag = document.createDocumentFragment();
		const timeDiv = document.createElement('div');
		timeDiv.className = 'tt-time';
		timeDiv.textContent = new Date(ts).toLocaleString('de-DE', {
			day: '2-digit',
			month: '2-digit',
			year: '2-digit',
			hour: '2-digit',
			minute: '2-digit',
		});
		frag.appendChild(timeDiv);

		for (const s of this._getActiveLineSeries()) {
			if (this._hiddenKeys.has(s.key)) {
				continue;
			}
			const val = this._lookupValueAt(this._getEffectivePoints(s), ts, s.stepped, spanParams.maxGapMs, fillGaps);
			if (val === null) {
				continue;
			}
			frag.appendChild(
				this._makeTooltipRow(
					this._getLineStyle(s).stroke,
					this._effectiveLayout === 'mobile' ? s.shortLabel : s.label,
					`${val.toFixed(1).replace('.', ',')} ${s.unit}`,
				),
			);
		}

		const visibleBands = this._getVisibleBands();
		const modeVal = this._lookupValueAt(this._modePoints, ts, true, spanParams.maxGapMs, fillGaps);
		if (modeVal !== null) {
			const band = visibleBands.find(b => !b.isZip && b.modeCode === modeVal);
			if (!band || !this._hiddenKeys.has(band.key)) {
				frag.appendChild(
					this._makeTooltipRow(
						band ? this._getBandStyle(band).stroke : '#64748b',
						'Modus',
						MODE_LABELS[modeVal] || String(modeVal),
					),
				);
			}
		}

		const zipBand = visibleBands.find(b => b.isZip);
		const zipVal = this._lookupValueAt(this._zipPoints, ts, true, spanParams.maxGapMs, fillGaps);
		if (zipBand && zipVal !== null && !this._hiddenKeys.has(zipBand.key)) {
			frag.appendChild(
				this._makeTooltipRow(this._getBandStyle(zipBand).stroke, 'ZIP', zipVal === 1 ? 'Aktiv' : 'Aus'),
			);
		}

		const tt = r.tooltip;
		tt.replaceChildren(frag);
		tt.style.display = 'block';
		const rect = r.chartWrap.getBoundingClientRect();
		const ttRect = tt.getBoundingClientRect();

		let left;
		let top;
		if (this._effectiveLayout === 'mobile') {
			left = x > rect.width / 2 ? 8 : Math.max(8, rect.width - ttRect.width - 8);
			top = 8;
		} else {
			left = x + 18;
			if (left + ttRect.width > rect.width - 8) {
				left = x - ttRect.width - 10;
			}
			top = Math.max(6, Math.min(rect.height - ttRect.height - 6, y - 14));
		}

		tt.style.left = `${Math.max(6, left).toFixed(0)}px`;
		tt.style.top = `${Math.max(6, top).toFixed(0)}px`;
	}

	_makeTooltipRow(color, label, valueText) {
		const row = document.createElement('div');
		row.className = 'tt-row';
		const left = document.createElement('span');
		left.className = 'tt-left';
		const dot = document.createElement('span');
		dot.className = 'tt-dot';
		dot.style.backgroundColor = color;
		left.appendChild(dot);
		left.appendChild(document.createTextNode(label));
		const val = document.createElement('span');
		val.className = 'tt-val';
		val.textContent = valueText;
		row.appendChild(left);
		row.appendChild(val);
		return row;
	}

	_hideHover() {
		if (this._hoverRaf && typeof cancelAnimationFrame === 'function') {
			cancelAnimationFrame(this._hoverRaf);
			this._hoverRaf = null;
		}
		if (this._hoverX !== null) {
			this._hoverX = null;
			this._drawChart();
		}
		if (this._refs.tooltip) {
			this._refs.tooltip.style.display = 'none';
		}
	}

	_renderActiveHeaderPills(mode, zipOn, isOffline) {
		const container = this._refs?.activePills;
		if (!container) {
			return;
		}
		if (isOffline || this._settings?.showHeaderActivePills === false) {
			container.replaceChildren();
			return;
		}

		const bandByKey = Object.fromEntries(BAND_SERIES.map(b => [b.key, b]));
		const pills = [];

		if (mode !== null && MODE_ACTIVE_PILLS[mode]) {
			const def = MODE_ACTIVE_PILLS[mode];
			const band = def.bandKey ? bandByKey[def.bandKey] : null;
			const baseColor = band ? this._getBandStyle(band).baseColor : def.fallbackColor;
			pills.push({
				text: def.text,
				title: def.title,
				baseColor,
				fallback: def.fallbackColor,
			});
		}

		if (zipOn) {
			const zipBand = bandByKey.bm_zip;
			const baseColor = zipBand ? this._getBandStyle(zipBand).baseColor : '#14b8a6';
			pills.push({
				text: 'ZIP aktiv',
				title: 'Zirkulationspumpe aktiv',
				baseColor,
				fallback: '#14b8a6',
			});
		}

		const frag = document.createDocumentFragment();
		for (const p of pills) {
			const span = document.createElement('span');
			span.className = 'hc-active-pill';
			span.title = p.title;
			span.style.color = parseColorRgba(p.baseColor, p.fallback, 1);
			span.style.borderColor = parseColorRgba(p.baseColor, p.fallback, 0.45);
			span.style.backgroundColor = parseColorRgba(p.baseColor, p.fallback, 0.16);

			const dot = document.createElement('span');
			dot.className = 'hc-active-dot';
			span.appendChild(dot);
			span.appendChild(document.createTextNode(p.text));
			frag.appendChild(span);
		}
		container.replaceChildren(frag);
	}

	_updateLiveHeader() {
		const r = this._refs;
		const cfg = this._settings || {};
		if (r.liveReadout) {
			r.liveReadout.classList.toggle('hidden', cfg.showLiveReadout === false);
		}
		if (r.legend) {
			r.legend.classList.toggle('hidden', cfg.showLegend === false);
		}
		if (r.footerBar) {
			r.footerBar.classList.toggle('hidden', cfg.showFooter !== true);
		}

		const connState = this._getBoolTriState('connected', { staleAfterSec: 0 });
		const isOffline = connState === false;
		const lineByKey = Object.fromEntries(LINE_SERIES.map(s => [s.key, s]));

		const applyLineHeader = (itemEl, valEl, key, unit, visible = true) => {
			if (itemEl) {
				itemEl.classList.toggle('hidden', !visible);
				itemEl.classList.toggle('dimmed', this._hiddenKeys.has(key));
			}
			if (!valEl || !visible) {
				return;
			}
			const n = isOffline ? null : this._getConfirmedNum(key, { staleAfterSec: 0 });
			valEl.textContent = n === null ? '\u2013' : `${n.toFixed(1).replace('.', ',')} ${unit}`;
			valEl.style.color = this._getLineStyle(lineByKey[key]).stroke;
		};

		const showReturn = this._returnSource === 'return' || this._returnSource === 'both';
		const showReturnExt = this._returnSource === 'return_ext' || this._returnSource === 'both';

		applyLineHeader(r.liveItemVl, r.liveVl, 'supplyTemp', '°C', true);
		applyLineHeader(r.liveItemRl, r.liveRl, 'returnTemp', '°C', showReturn);
		applyLineHeader(r.liveItemRlExt, r.liveRlExt, 'returnExtTemp', '°C', showReturnExt);
		applyLineHeader(r.liveItemRlSoll, r.liveRlSoll, 'returnTarget', '°C', true);
		applyLineHeader(r.liveItemWw, r.liveWw, 'wwTemp', '°C', true);
		applyLineHeader(r.liveItemAt, r.liveAt, 'outsideTemp', '°C', true);
		applyLineHeader(r.liveItemHup, r.liveHup, 'hupVoltage', 'V', true);

		const mode = isOffline ? null : this._getConfirmedNum('modeCode', { staleAfterSec: 0 });
		const zipOn = !isOffline && this._getBoolTriState('zipActive', { staleAfterSec: 0 }) === true;
		this._renderActiveHeaderPills(mode, zipOn, isOffline);
	}

	_updateView() {
		const r = this._refs;
		if (!r?.title) {
			return;
		}

		this._applyInitialSeriesSelection();
		this._updateResponsiveLayout();
		this._syncRangePicker();
		r.title.textContent = String(this._settings?.title || 'Temperatur- & Modusverlauf');

		if (!this._hoursInitialized) {
			const cfgHours = this._toNum(this._settings?.defaultHours);
			if (cfgHours && TIMEFRAMES.some(tf => tf.hours === cfgHours)) {
				this._hours = cfgHours;
			}
			this._hoursInitialized = true;
			this._syncTimeframeButtons();
		}

		const cfgReturnRaw = String(this._settings?.returnSource || 'return').trim();
		const cfgReturn = RETURN_SOURCES.has(cfgReturnRaw) ? cfgReturnRaw : 'return';
		let returnSettingChanged = false;
		if (cfgReturn !== this._lastReturnSetting) {
			this._lastReturnSetting = cfgReturn;
			this._returnSource = cfgReturn;
			returnSettingChanged = true;
		}
		this._syncReturnButtons();

		const fillGaps = this._isFillGapsEnabled();
		let fillGapsNeedsFetch = false;
		if (fillGaps !== this._lastFillGaps) {
			this._lastFillGaps = fillGaps;
			fillGapsNeedsFetch = fillGaps;
		}

		const styleSig = this._computeStyleSignature();
		if (styleSig !== this._lastStyleKey || returnSettingChanged) {
			this._lastStyleKey = styleSig;
			this._buildLegend();
		}

		this._updateLiveHeader();

		const prefix = this._getInstancePrefix();
		const historySetting = String(this._settings?.historyInstance || '').trim();

		if (!prefix) {
			this._updateSubtitle();
			if (r.statusBadgeWrap) {
				r.statusBadgeWrap.innerHTML = luxBadge('missing', 'Keine Instanz');
			}
			return;
		}
		if (!this._socket) {
			if (r.statusBadgeWrap) {
				r.statusBadgeWrap.innerHTML = luxBadge('missing', 'Verbinde …');
			}
			return;
		}
		this._updateSubtitle();

		if (
			prefix !== this._lastPrefix ||
			historySetting !== this._lastHistorySetting ||
			returnSettingChanged ||
			fillGapsNeedsFetch
		) {
			if (prefix !== this._lastPrefix || historySetting !== this._lastHistorySetting) {
				this._seriesData = {};
				this._modePoints = [];
				this._zipPoints = [];
			}
			if (prefix !== this._lastPrefix) {
				this._cachedHistoryInstance = null;
				this._cachedHistoryPrefix = '';
			}
			this._lastPrefix = prefix;
			this._lastHistorySetting = historySetting;
			void this._fetchHistory();
		} else {
			this._drawChart();
		}
	}
}

if (!customElements.get('luxtronik-history-chart')) {
	customElements.define('luxtronik-history-chart', LuxtronikHistoryChart);
}
