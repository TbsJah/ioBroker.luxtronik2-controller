/* global ResizeObserver, requestAnimationFrame, cancelAnimationFrame */
/**
 * <luxtronik-history-chart>
 * OpenDTA-inspiriertes Verlaufsdiagramm mit Dual-Y-Achse (Temperaturen & HUP-Spannung),
 * konfigurierbaren Farben & Transparenzen für Linien, Flächen und Betriebsmodus-/ZIP-Bändern
 * (inkl. Kühlen bei aktivem Betrieb), Live-Werten, wählbarer Legende und Hover-Tooltip.
 */
import { LuxtronikBaseCard } from './luxtronik-base.js';

const TIMEFRAMES = [
	{ hours: 1, label: '1 Std', agg: 'onchange', count: 0 },
	{ hours: 6, label: '6 Std', agg: 'minmax', count: 160 },
	{ hours: 24, label: '24 Std', agg: 'minmax', count: 200 },
	{ hours: 168, label: '7 Tage', agg: 'minmax', count: 220 },
	{ hours: 720, label: '30 Tage', agg: 'minmax', count: 240 },
];

const LINE_SERIES = [
	{
		key: 'supplyTemp',
		label: 'Vorlauf',
		relId: 'Information.01_Temperatures.temperature_supply',
		defaultColor: '#3b82f6',
		defaultAlpha: 1,
		colorOpt: 'colorSupply',
		alphaOpt: 'alphaSupply',
		axis: 'left',
		unit: '°C',
		width: 1.8,
		stepped: false,
		hasFill: false,
		defaultFillAlpha: 0,
		fillAlphaOpt: null,
	},
	{
		key: 'returnTemp',
		label: 'Rücklauf',
		relId: 'Information.01_Temperatures.temperature_return',
		defaultColor: '#22c55e',
		defaultAlpha: 1,
		colorOpt: 'colorReturn',
		alphaOpt: 'alphaReturn',
		axis: 'left',
		unit: '°C',
		width: 1.8,
		stepped: false,
		hasFill: false,
		defaultFillAlpha: 0,
		fillAlphaOpt: null,
	},
	{
		key: 'returnTarget',
		label: 'Rücklauf Soll',
		relId: 'Information.01_Temperatures.temperature_target_return',
		defaultColor: '#c98b93',
		defaultAlpha: 1,
		colorOpt: 'colorReturnTarget',
		alphaOpt: 'alphaReturnTarget',
		axis: 'left',
		unit: '°C',
		width: 1.25,
		stepped: false,
		hasFill: false,
		defaultFillAlpha: 0,
		fillAlphaOpt: null,
	},
	{
		key: 'wwTemp',
		label: 'Warmwasser',
		relId: 'Information.01_Temperatures.Wamwassertemperatur_Ist',
		defaultColor: '#ef4444',
		defaultAlpha: 1,
		colorOpt: 'colorWw',
		alphaOpt: 'alphaWw',
		axis: 'left',
		unit: '°C',
		width: 1.3,
		stepped: false,
		hasFill: true,
		defaultFillAlpha: 0.08,
		fillAlphaOpt: 'alphaWwFill',
	},
	{
		key: 'outsideTemp',
		label: 'Außentemperatur',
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

function parseColorRgba(colorStr, fallbackHex, alpha) {
	const clampedAlpha = Math.max(0, Math.min(1, Number.isFinite(alpha) ? alpha : 1));
	const raw = String(colorStr || '').trim();

	const hexMatch = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(raw);
	if (hexMatch) {
		let h = hexMatch[1];
		if (h.length === 3) {
			h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
		}
		const r = parseInt(h.slice(0, 2), 16);
		const g = parseInt(h.slice(2, 4), 16);
		const b = parseInt(h.slice(4, 6), 16);
		return `rgba(${r}, ${g}, ${b}, ${clampedAlpha})`;
	}

	const rgbMatch = /^rgba?\(\s*([0-9]{1,3})\s*,\s*([0-9]{1,3})\s*,\s*([0-9]{1,3})(?:\s*,\s*[0-9.]+)?\s*\)$/i.exec(
		raw,
	);
	if (rgbMatch) {
		const r = Math.min(255, parseInt(rgbMatch[1], 10));
		const g = Math.min(255, parseInt(rgbMatch[2], 10));
		const b = Math.min(255, parseInt(rgbMatch[3], 10));
		return `rgba(${r}, ${g}, ${b}, ${clampedAlpha})`;
	}

	if (fallbackHex && fallbackHex !== raw) {
		return parseColorRgba(fallbackHex, null, clampedAlpha);
	}
	return `rgba(148, 163, 184, ${clampedAlpha})`;
}

class LuxtronikHistoryChart extends LuxtronikBaseCard {
	static get stateMap() {
		return {
			supplyTemp: 'Information.01_Temperatures.temperature_supply',
			returnTemp: 'Information.01_Temperatures.temperature_return',
			returnTarget: 'Information.01_Temperatures.temperature_target_return',
			wwTemp: 'Information.01_Temperatures.Wamwassertemperatur_Ist',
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
		this._selectionInitialized = false;
		this._lastPrefix = '';
		this._lastHistorySetting = '';
		this._lastStyleKey = '';
		this._fetchSeq = 0;
		this._cachedHistoryInstance = null;
		this._cachedHistoryPrefix = '';
		this._rangeStart = 0;
		this._rangeEnd = 0;
		this._seriesData = {};
		this._modePoints = [];
		this._zipPoints = [];
		this._hiddenKeys = new Set();
		this._hoverX = null;
		this._hoverRaf = null;
		this._plotRect = null;
		this._refreshTimer = null;
		this._resizeObserver = null;
	}

	set socket(value) {
		super.socket = value;
		if (this._connected && this._rendered) {
			this._updateView();
		}
	}

	get socket() {
		return super.socket;
	}

	connectedCallback() {
		if (super.connectedCallback) {
			super.connectedCallback();
		}
		if (this._refreshTimer) {
			globalThis.clearInterval(this._refreshTimer);
		}
		this._refreshTimer = globalThis.setInterval(() => {
			if (this._connected) {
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
					this._drawChart();
				}
			});
			const wrap = this._refs?.chartWrap;
			if (wrap) {
				this._resizeObserver.observe(wrap);
			}
		}
	}

	disconnectedCallback() {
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
		if (super.disconnectedCallback) {
			super.disconnectedCallback();
		}
	}

	_getLineStyle(s) {
		const cfg = this._settings || {};
		const baseColor = String(cfg[s.colorOpt] || s.defaultColor).trim() || s.defaultColor;
		const rawAlpha = this._toNum(cfg[s.alphaOpt]);
		const alpha = rawAlpha !== null ? Math.max(0.05, Math.min(1, rawAlpha)) : s.defaultAlpha;

		let fill = null;
		if (s.hasFill && s.fillAlphaOpt) {
			const rawFillAlpha = this._toNum(cfg[s.fillAlphaOpt]);
			const fillAlpha = rawFillAlpha !== null ? Math.max(0, Math.min(0.9, rawFillAlpha)) : s.defaultFillAlpha;
			if (fillAlpha > 0) {
				fill = parseColorRgba(baseColor, s.defaultColor, fillAlpha);
			}
		}

		return {
			baseColor,
			alpha,
			stroke: parseColorRgba(baseColor, s.defaultColor, alpha),
			fill,
		};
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
		const liveMode = this._toNum(this._values.modeCode);
		if (liveMode === 7) {
			return true;
		}
		if (this._modePoints.some(p => p.val === 7)) {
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
		const parts = [this._isCoolingVisible() ? 'cool1' : 'cool0'];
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

	_renderBase() {
		const tfButtons = TIMEFRAMES.map(
			tf => `<button type="button" class="tf-btn" data-hours="${tf.hours}">${tf.label}</button>`,
		).join('');

		const tpl = document.createElement('template');
		tpl.innerHTML = `
			<style>
				:host {
					--lux-surface: rgba(127, 127, 127, 0.11);
					--lux-surface-hover: rgba(127, 127, 127, 0.2);
					--lux-border: rgba(127, 127, 127, 0.24);
					--lux-border-hover: rgba(127, 127, 127, 0.42);
					display: block;
					width: 100%;
					height: 100%;
					box-sizing: border-box;
					font-family: inherit;
					color: inherit;
				}

				.card {
					position: relative;
					width: 100%;
					height: 100%;
					box-sizing: border-box;
					background: transparent;
					border: 1px solid var(--lux-border);
					border-radius: 10px;
					padding: 10px 14px 10px;
					display: flex;
					flex-direction: column;
					gap: 8px;
					overflow: hidden;
					user-select: none;
				}

				.top-bar {
					display: flex;
					justify-content: space-between;
					align-items: flex-start;
					gap: 10px;
					flex-wrap: wrap;
				}

				.left-head {
					display: flex;
					flex-direction: column;
					gap: 6px;
				}

				.title-row {
					display: flex;
					align-items: center;
					gap: 8px;
				}

				.title {
					font-size: 0.94rem;
					font-weight: 600;
					color: inherit;
				}

				.status-note {
					font-size: 0.72rem;
					opacity: 0.72;
				}

				.tf-group {
					display: inline-flex;
					gap: 3px;
					background: var(--lux-surface);
					padding: 2px;
					border-radius: 7px;
					border: 1px solid var(--lux-border);
					width: fit-content;
				}

				.tf-btn {
					background: transparent;
					border: none;
					color: inherit;
					opacity: 0.72;
					font-size: 0.72rem;
					font-weight: 600;
					padding: 3px 8px;
					border-radius: 5px;
					cursor: pointer;
					transition: background 0.15s ease, opacity 0.15s ease, color 0.15s ease;
				}

				.tf-btn:hover { opacity: 1; }
				.tf-btn.active { background: #2563eb; color: #ffffff; opacity: 1; }

				.live-readout {
					display: flex;
					flex-wrap: wrap;
					align-items: center;
					justify-content: flex-end;
					gap: 8px;
					font-size: 0.79rem;
					font-weight: 700;
					font-variant-numeric: tabular-nums;
				}

				.live-val { white-space: nowrap; }
				.live-badge {
					font-size: 0.73rem;
					font-weight: 600;
					opacity: 0.55;
					white-space: nowrap;
				}
				.live-badge.active { opacity: 1; }
				.hidden { display: none !important; }

				.legend {
					display: flex;
					flex-wrap: wrap;
					justify-content: center;
					align-items: center;
					gap: 8px 12px;
					font-size: 0.73rem;
					color: inherit;
				}

				.leg-btn {
					display: inline-flex;
					align-items: center;
					gap: 5px;
					background: var(--lux-surface);
					border: 1px solid var(--lux-border);
					padding: 2px 7px;
					border-radius: 6px;
					color: inherit;
					font: inherit;
					cursor: pointer;
					transition: opacity 0.15s ease, background 0.15s ease, border-color 0.15s ease;
				}

				.leg-btn:hover {
					background: var(--lux-surface-hover);
					border-color: var(--lux-border-hover);
				}
				.leg-btn.off { opacity: 0.36; text-decoration: line-through; }

				.leg-line {
					position: relative;
					width: 16px;
					height: 2px;
					border-radius: 2px;
					display: inline-block;
				}

				.leg-line::after {
					content: '';
					position: absolute;
					top: 50%;
					left: 50%;
					width: 6px;
					height: 6px;
					border-radius: 50%;
					transform: translate(-50%, -50%);
					background: #ffffff;
					border: 2px solid currentColor;
					box-sizing: border-box;
				}

				.leg-band {
					width: 12px;
					height: 10px;
					border-radius: 3px;
					border: 1px solid currentColor;
					box-sizing: border-box;
					display: inline-block;
				}

				.chart-wrap {
					position: relative;
					flex: 1;
					min-height: 180px;
					width: 100%;
				}

				canvas {
					display: block;
					width: 100%;
					height: 100%;
				}

				.tooltip {
					position: absolute;
					min-width: 195px;
					max-width: 260px;
					background: rgba(17, 22, 32, 0.96);
					color: #f8fafc;
					border: 1px solid rgba(255, 255, 255, 0.18);
					border-radius: 8px;
					padding: 8px 10px;
					box-shadow: 0 8px 22px rgba(0, 0, 0, 0.55);
					font-size: 0.73rem;
					line-height: 1.45;
					pointer-events: none;
					display: none;
					z-index: 10;
					font-variant-numeric: tabular-nums;
				}

				.tt-time {
					font-size: 0.71rem;
					font-weight: 700;
					color: #f8fafc;
					padding-bottom: 5px;
					margin-bottom: 5px;
					border-bottom: 1px solid rgba(255, 255, 255, 0.12);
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
				}
			</style>

			<div class="card">
				<div class="top-bar">
					<div class="left-head">
						<div class="title-row">
							<span class="title" data-ref="title">Übersicht</span>
							<span class="status-note" data-ref="statusNote"></span>
						</div>
						<div class="tf-group" data-ref="tfGroup">${tfButtons}</div>
					</div>
					<div class="live-readout" data-ref="liveReadout">
						<span class="live-val" data-ref="liveVl">–</span>
						<span class="live-val" data-ref="liveRl">–</span>
						<span class="live-val" data-ref="liveRlSoll">–</span>
						<span class="live-val" data-ref="liveWw">–</span>
						<span class="live-val" data-ref="liveAt">–</span>
						<span class="live-val" data-ref="liveHup">–</span>
						<span class="live-badge" data-ref="liveHz">(HZ Aus)</span>
						<span class="live-badge" data-ref="liveWwMode">(WW Aus)</span>
						<span class="live-badge" data-ref="liveAb">(AB Aus)</span>
						<span class="live-badge hidden" data-ref="liveKl">(KL Aus)</span>
						<span class="live-badge" data-ref="liveZip">(ZIP Aus)</span>
					</div>
				</div>

				<div class="legend" data-ref="legend"></div>

				<div class="chart-wrap" data-ref="chartWrap">
					<canvas data-ref="canvas"></canvas>
					<div class="tooltip" data-ref="tooltip"></div>
				</div>
			</div>
		`;
		this.shadowRoot.appendChild(tpl.content.cloneNode(true));
	}

	_collectRefs() {
		super._collectRefs();
		this._buildLegend();

		const tfGroup = this._refs.tfGroup;
		if (tfGroup) {
			tfGroup.addEventListener('click', ev => {
				const btn = ev.target.closest('.tf-btn');
				if (!btn) {
					return;
				}
				const h = parseInt(btn.dataset.hours, 10);
				if (Number.isFinite(h) && h > 0 && h !== this._hours) {
					this._hours = h;
					this._seriesData = {};
					this._modePoints = [];
					this._zipPoints = [];
					this._syncTimeframeButtons();
					void this._fetchHistory();
				}
			});
		}

		const wrap = this._refs.chartWrap;
		if (wrap) {
			wrap.addEventListener('mousemove', ev => this._handleHover(ev));
			wrap.addEventListener('mouseleave', () => this._hideHover());
		}
	}

	_buildLegend() {
		const legend = this._refs.legend;
		if (!legend) {
			return;
		}
		const frag = document.createDocumentFragment();
		const bands = this._getVisibleBands();

		for (const s of LINE_SERIES) {
			const st = this._getLineStyle(s);
			const btn = document.createElement('button');
			btn.type = 'button';
			btn.className = 'leg-btn';
			btn.dataset.key = s.key;
			btn.title = `${s.label} ein-/ausblenden`;

			const icon = document.createElement('span');
			icon.className = 'leg-line';
			icon.style.backgroundColor = st.stroke;
			icon.style.color = st.stroke;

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
			btn.title = `${b.label} ein-/ausblenden`;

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
		}
		this._drawChart();
	}

	_syncTimeframeButtons() {
		const buttons = this.shadowRoot?.querySelectorAll('.tf-btn') || [];
		for (const btn of buttons) {
			btn.classList.toggle('active', parseInt(btn.dataset.hours, 10) === this._hours);
		}
	}

	async _queryHistory(stateId, start, end, historyInstance, aggregate, count) {
		if (!this.socket || typeof this.socket.getHistory !== 'function') {
			return [];
		}
		const opts = {
			start,
			end,
			aggregate: aggregate || 'onchange',
			limit: 2000,
			from: false,
			ack: false,
			q: false,
		};
		if (count && count > 0 && aggregate && aggregate !== 'onchange' && aggregate !== 'none') {
			opts.count = count;
		}
		if (historyInstance) {
			opts.instance = historyInstance;
		}
		try {
			const res = await this.socket.getHistory(stateId, opts);
			const list = Array.isArray(res) ? res : Array.isArray(res?.result) ? res.result : [];
			return list
				.filter(p => p && typeof p.ts === 'number' && p.val !== null && p.val !== undefined)
				.sort((a, b) => a.ts - b.ts);
		} catch {
			return [];
		}
	}

	async _fetchHistory() {
		const prefix = this._getInstancePrefix();
		const r = this._refs;
		if (!prefix || !this.socket || !this._connected) {
			return;
		}

		const seq = ++this._fetchSeq;
		const end = Date.now();
		const start = end - this._hours * 3600 * 1000;
		const tf = TIMEFRAMES.find(t => t.hours === this._hours) || TIMEFRAMES[2];

		if (r.statusNote) {
			r.statusNote.textContent = 'Lade Verlaufsdaten…';
		}

		let historyInstance = String(this._settings?.historyInstance || '').trim();
		if (!historyInstance) {
			if (this._cachedHistoryPrefix === prefix && this._cachedHistoryInstance !== null) {
				historyInstance = this._cachedHistoryInstance;
			} else if (typeof this.socket.getObject === 'function') {
				try {
					const adapterObj = await this.socket.getObject(`system.adapter.${prefix}`);
					historyInstance =
						adapterObj?.native?.history_auto_config && adapterObj?.native?.history_instance
							? String(adapterObj.native.history_instance).trim()
							: '';
				} catch {
					historyInstance = '';
				}
				this._cachedHistoryPrefix = prefix;
				this._cachedHistoryInstance = historyInstance;
			}
		}

		const activeLines = LINE_SERIES.filter(s => !this._hiddenKeys.has(s.key));
		const visibleBands = this._getVisibleBands();
		const needMode = visibleBands.some(b => !b.isZip && !this._hiddenKeys.has(b.key));
		const needZip = visibleBands.some(b => b.isZip && !this._hiddenKeys.has(b.key));

		const linePromises = activeLines.map(s =>
			this._queryHistory(
				`${prefix}.${s.relId}`,
				start,
				end,
				historyInstance,
				s.stepped ? 'onchange' : tf.agg,
				s.stepped ? 0 : tf.count,
			),
		);
		const modePromise = needMode
			? this._queryHistory(
					`${prefix}.Information.08_OperatingState.WP_BZ_akt`,
					start,
					end,
					historyInstance,
					'onchange',
					0,
				)
			: Promise.resolve([]);
		const zipPromise = needZip
			? this._queryHistory(
					`${prefix}.Information.03_Outputs.Virtual_ZIP_Status`,
					start,
					end,
					historyInstance,
					'onchange',
					0,
				)
			: Promise.resolve([]);

		const results = await Promise.all([...linePromises, modePromise, zipPromise]);
		if (!this._connected || seq !== this._fetchSeq) {
			return;
		}

		const nextData = { ...this._seriesData };
		let totalPoints = 0;

		for (let i = 0; i < activeLines.length; i++) {
			const s = activeLines[i];
			const pts = results[i].map(p => ({ ts: p.ts, val: this._toNum(p.val) })).filter(p => p.val !== null);
			nextData[s.key] = pts;
			totalPoints += pts.length;
		}

		this._seriesData = nextData;
		if (needMode) {
			this._modePoints = results[activeLines.length]
				.map(p => ({ ts: p.ts, val: this._toNum(p.val) }))
				.filter(p => p.val !== null);
			totalPoints += this._modePoints.length;
		}
		if (needZip) {
			this._zipPoints = results[activeLines.length + 1].map(p => ({
				ts: p.ts,
				val: this._toBool(p.val) ? 1 : 0,
			}));
			totalPoints += this._zipPoints.length;
		}

		this._rangeStart = start;
		this._rangeEnd = end;

		this._buildLegend();
		this._updateLiveHeader();

		if (r.statusNote) {
			r.statusNote.textContent =
				totalPoints === 0 ? 'Keine History-Daten gefunden (Logging im History-Tab aktivieren)' : '';
		}

		this._drawChart();
	}

	_buildStepIntervals(points, liveVal, start, end) {
		if (!Array.isArray(points) || points.length === 0) {
			return [];
		}

		const cleaned = points.map(p => ({ ts: p.ts, val: p.val }));
		if (liveVal !== null && liveVal !== undefined) {
			const last = cleaned[cleaned.length - 1];
			if (!last || last.val !== liveVal) {
				cleaned.push({ ts: end, val: liveVal });
			}
		}

		let curVal = null;
		let idx = 0;
		for (let i = 0; i < cleaned.length; i++) {
			if (cleaned[i].ts <= start) {
				curVal = cleaned[i].val;
				idx = i + 1;
			} else {
				break;
			}
		}

		const intervals = [];
		let cursor = curVal !== null ? start : (cleaned[idx]?.ts ?? end);
		if (curVal === null && idx < cleaned.length) {
			curVal = cleaned[idx].val;
			idx++;
		}

		for (let i = idx; i < cleaned.length; i++) {
			const pt = cleaned[i];
			if (pt.ts > end) {
				break;
			}
			if (pt.ts > cursor && curVal !== null) {
				intervals.push({ start: cursor, end: pt.ts, val: curVal });
				cursor = pt.ts;
			}
			curVal = pt.val;
		}
		if (cursor < end && curVal !== null) {
			intervals.push({ start: cursor, end, val: curVal });
		}
		return intervals;
	}

	_getEffectivePoints(series) {
		const raw = this._seriesData[series.key] || [];
		const live = this._toNum(this._values[series.key]);
		if (raw.length === 0) {
			return [];
		}
		const pts = [...raw];
		if (live !== null && this._rangeEnd > 0) {
			const last = pts[pts.length - 1];
			if (!last || this._rangeEnd - last.ts > 1000) {
				pts.push({ ts: this._rangeEnd, val: live });
			}
		}
		return pts;
	}

	_computeTempScale() {
		let minVal = Infinity;
		let maxVal = -Infinity;

		for (const s of LINE_SERIES) {
			if (s.axis !== 'left' || this._hiddenKeys.has(s.key)) {
				continue;
			}
			const pts = this._getEffectivePoints(s);
			for (const p of pts) {
				if (p.ts < this._rangeStart || p.ts > this._rangeEnd) {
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
		if (!r.canvas || !r.chartWrap) {
			return;
		}

		const width = r.chartWrap.clientWidth;
		const height = r.chartWrap.clientHeight;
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
			'#94a3b8';

		const hupSeries = LINE_SERIES.find(s => s.key === 'hupVoltage');
		const showRightAxis =
			hupSeries && !this._hiddenKeys.has('hupVoltage') && (this._seriesData.hupVoltage?.length || 0) > 0;

		const padLeft = 52;
		const padRight = showRightAxis ? 36 : 12;
		const padTop = 8;
		const padBottom = 24;
		const plotW = Math.max(20, width - padLeft - padRight);
		const plotH = Math.max(20, height - padTop - padBottom);

		this._plotRect = { left: padLeft, top: padTop, width: plotW, height: plotH };

		if (!this._rangeEnd || this._rangeEnd <= this._rangeStart) {
			ctx.save();
			ctx.fillStyle = hostTextColor;
			ctx.globalAlpha = 0.68;
			ctx.font = '12px sans-serif';
			ctx.textAlign = 'center';
			ctx.fillText('Lade Verlaufsdaten...', width / 2, height / 2);
			ctx.restore();
			return;
		}

		const span = this._rangeEnd - this._rangeStart;
		const xForTs = ts => padLeft + ((ts - this._rangeStart) / span) * plotW;

		const tempScale = this._computeTempScale();
		const yForTemp = val =>
			padTop + plotH - ((val - tempScale.min) / Math.max(0.1, tempScale.max - tempScale.min)) * plotH;
		const yForVolt = val => padTop + plotH - (Math.max(0, Math.min(10, val)) / 10) * plotH;

		ctx.strokeStyle = 'rgba(127, 127, 127, 0.16)';
		ctx.lineWidth = 1;
		ctx.font = '11px sans-serif';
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
			ctx.fillText(`${t.toFixed(1)} °C`, padLeft - 7, y);
			ctx.restore();
		}

		ctx.strokeStyle = 'rgba(127, 127, 127, 0.28)';
		ctx.beginPath();
		ctx.moveTo(padLeft, padTop + 0.5);
		ctx.lineTo(padLeft + plotW, padTop + 0.5);
		ctx.moveTo(padLeft, padTop + plotH + 0.5);
		ctx.lineTo(padLeft + plotW, padTop + plotH + 0.5);
		ctx.stroke();

		if (showRightAxis) {
			ctx.save();
			ctx.fillStyle = hostTextColor;
			ctx.globalAlpha = 0.68;
			ctx.textAlign = 'left';
			for (let v = 0; v <= 10; v += 2) {
				const y = yForVolt(v);
				ctx.fillText(v.toFixed(1), padLeft + plotW + 7, y);
			}
			ctx.restore();
		}

		const targetTicks = Math.max(3, Math.floor(plotW / 110));
		const niceStepsMin = [5, 10, 15, 30, 60, 120, 180, 240, 360, 720, 1440, 2880, 4320, 7200];
		const rawStepMin = span / 60000 / targetTicks;
		const stepMin = niceStepsMin.find(m => m >= rawStepMin) || 7200;
		const stepMs = stepMin * 60000;
		const firstX = Math.ceil(this._rangeStart / stepMs) * stepMs;

		ctx.textAlign = 'center';
		ctx.textBaseline = 'top';
		for (let ts = firstX; ts <= this._rangeEnd; ts += stepMs) {
			const x = xForTs(ts);
			if (x < padLeft + 18 || x > padLeft + plotW - 18) {
				continue;
			}
			const d = new Date(ts);
			const isMidnight = d.getHours() === 0 && d.getMinutes() === 0;
			let label;
			if (this._hours >= 168) {
				label = `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.`;
			} else if (isMidnight) {
				label = `${d.getDate()}.${d.getMonth() + 1}.`;
			} else {
				label = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
			}
			ctx.save();
			ctx.fillStyle = hostTextColor;
			ctx.globalAlpha = isMidnight ? 0.95 : 0.68;
			ctx.font = isMidnight ? 'bold 11px sans-serif' : '11px sans-serif';
			ctx.fillText(label, x, padTop + plotH + 6);
			ctx.restore();
		}

		ctx.save();
		ctx.beginPath();
		ctx.rect(padLeft, padTop, plotW, plotH);
		ctx.clip();

		const visibleBands = this._getVisibleBands();
		const liveMode = this._toNum(this._values.modeCode);
		const modeIntervals = this._buildStepIntervals(this._modePoints, liveMode, this._rangeStart, this._rangeEnd);
		for (const iv of modeIntervals) {
			const band = visibleBands.find(b => !b.isZip && b.modeCode === iv.val);
			if (!band || this._hiddenKeys.has(band.key)) {
				continue;
			}
			const st = this._getBandStyle(band);
			const x1 = xForTs(iv.start);
			const x2 = xForTs(iv.end);
			ctx.fillStyle = st.fill;
			ctx.fillRect(x1, padTop, Math.max(1, x2 - x1), plotH);
		}

		const zipBand = visibleBands.find(b => b.isZip);
		if (zipBand && !this._hiddenKeys.has(zipBand.key)) {
			const liveZip = this._toBool(this._values.zipActive) ? 1 : 0;
			const zipIntervals = this._buildStepIntervals(this._zipPoints, liveZip, this._rangeStart, this._rangeEnd);
			const st = this._getBandStyle(zipBand);
			const zipTop = padTop + plotH * 0.48;
			const zipH = plotH * 0.52;
			for (const iv of zipIntervals) {
				if (iv.val !== 1) {
					continue;
				}
				const x1 = xForTs(iv.start);
				const x2 = xForTs(iv.end);
				ctx.fillStyle = st.fill;
				ctx.fillRect(x1, zipTop, Math.max(1.5, x2 - x1), zipH);
			}
		}

		for (const s of LINE_SERIES) {
			if (this._hiddenKeys.has(s.key)) {
				continue;
			}
			const pts = this._getEffectivePoints(s);
			if (pts.length === 0) {
				continue;
			}
			const st = this._getLineStyle(s);
			const yFn = s.axis === 'right' ? yForVolt : yForTemp;

			if (st.fill && pts.length >= 2) {
				ctx.beginPath();
				ctx.moveTo(xForTs(pts[0].ts), padTop + plotH);
				for (const p of pts) {
					ctx.lineTo(xForTs(p.ts), yFn(p.val));
				}
				ctx.lineTo(xForTs(pts[pts.length - 1].ts), padTop + plotH);
				ctx.closePath();
				ctx.fillStyle = st.fill;
				ctx.fill();
			}

			ctx.beginPath();
			ctx.strokeStyle = st.stroke;
			ctx.lineWidth = s.width;
			ctx.lineJoin = 'round';
			ctx.lineCap = 'round';

			if (s.stepped) {
				let prevX = xForTs(pts[0].ts);
				let prevY = yFn(pts[0].val);
				ctx.moveTo(prevX, prevY);
				for (let i = 1; i < pts.length; i++) {
					const x = xForTs(pts[i].ts);
					const y = yFn(pts[i].val);
					ctx.lineTo(x, prevY);
					ctx.lineTo(x, y);
					prevX = x;
					prevY = y;
				}
				if (prevX < padLeft + plotW) {
					ctx.lineTo(padLeft + plotW, prevY);
				}
			} else {
				ctx.moveTo(xForTs(pts[0].ts), yFn(pts[0].val));
				for (let i = 1; i < pts.length; i++) {
					ctx.lineTo(xForTs(pts[i].ts), yFn(pts[i].val));
				}
			}
			ctx.stroke();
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

	_lookupValueAt(pts, ts, stepped) {
		if (!pts || pts.length === 0) {
			return null;
		}
		if (ts <= pts[0].ts) {
			return pts[0].val;
		}
		if (ts >= pts[pts.length - 1].ts) {
			return pts[pts.length - 1].val;
		}
		let lo = 0;
		let hi = pts.length - 1;
		while (lo <= hi) {
			const mid = (lo + hi) >> 1;
			if (pts[mid].ts <= ts) {
				lo = mid + 1;
			} else {
				hi = mid - 1;
			}
		}
		const p1 = pts[Math.max(0, hi)];
		const p2 = pts[Math.min(pts.length - 1, lo)];
		if (stepped || !p2 || p2.ts === p1.ts) {
			return p1.val;
		}
		const ratio = (ts - p1.ts) / (p2.ts - p1.ts);
		return p1.val + (p2.val - p1.val) * ratio;
	}

	_handleHover(ev) {
		const r = this._refs;
		if (!r.chartWrap || !r.tooltip || !this._plotRect || !this._rangeEnd || this._rangeEnd <= this._rangeStart) {
			return;
		}

		const rect = r.chartWrap.getBoundingClientRect();
		const x = ev.clientX - rect.left;
		const y = ev.clientY - rect.top;
		const p = this._plotRect;

		if (x < p.left || x > p.left + p.width || y < p.top || y > p.top + p.height) {
			this._hideHover();
			return;
		}

		this._hoverX = x;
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

		const ratio = (x - p.left) / p.width;
		const ts = this._rangeStart + ratio * (this._rangeEnd - this._rangeStart);

		const tt = r.tooltip;
		const frag = document.createDocumentFragment();
		const visibleBands = this._getVisibleBands();

		const timeDiv = document.createElement('div');
		timeDiv.className = 'tt-time';
		timeDiv.textContent = new Date(ts).toLocaleString('de-DE', {
			day: '2-digit',
			month: '2-digit',
			hour: '2-digit',
			minute: '2-digit',
			second: '2-digit',
		});
		frag.appendChild(timeDiv);

		for (const s of LINE_SERIES) {
			if (this._hiddenKeys.has(s.key)) {
				continue;
			}
			const pts = this._getEffectivePoints(s);
			const val = this._lookupValueAt(pts, ts, s.stepped);
			if (val === null) {
				continue;
			}
			const st = this._getLineStyle(s);
			frag.appendChild(this._makeTooltipRow(st.stroke, s.label, `${val.toFixed(1)} ${s.unit}`));
		}

		const modeVal = this._lookupValueAt(this._modePoints, ts, true);
		if (modeVal !== null) {
			const band = visibleBands.find(b => !b.isZip && b.modeCode === modeVal);
			if (!band || !this._hiddenKeys.has(band.key)) {
				const dotColor = band ? this._getBandStyle(band).stroke : '#64748b';
				frag.appendChild(this._makeTooltipRow(dotColor, 'Modus', MODE_LABELS[modeVal] || String(modeVal)));
			}
		}

		const zipBand = visibleBands.find(b => b.isZip);
		const zipVal = this._lookupValueAt(this._zipPoints, ts, true);
		if (zipBand && zipVal !== null && !this._hiddenKeys.has(zipBand.key)) {
			frag.appendChild(
				this._makeTooltipRow(this._getBandStyle(zipBand).stroke, 'ZIP', zipVal === 1 ? 'Aktiv' : 'Aus'),
			);
		}

		tt.replaceChildren(frag);
		tt.style.display = 'block';
		const ttRect = tt.getBoundingClientRect();
		let left = x + 14;
		if (left + ttRect.width > rect.width - 6) {
			left = x - ttRect.width - 14;
		}
		const top = Math.max(6, Math.min(rect.height - ttRect.height - 6, y - 20));
		tt.style.left = `${Math.max(6, left).toFixed(0)}px`;
		tt.style.top = `${top.toFixed(0)}px`;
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

	_updateLiveHeader() {
		const r = this._refs;
		const v = this._values;
		const fmt = (raw, unit) => {
			const n = this._toNum(raw);
			return n === null ? '–' : `${n.toFixed(1)} ${unit}`;
		};

		const lineByKey = Object.fromEntries(LINE_SERIES.map(s => [s.key, s]));
		const applyLineHeader = (el, key, raw, unit) => {
			if (!el) {
				return;
			}
			el.textContent = fmt(raw, unit);
			el.style.color = this._getLineStyle(lineByKey[key]).stroke;
		};

		applyLineHeader(r.liveVl, 'supplyTemp', v.supplyTemp, '°C');
		applyLineHeader(r.liveRl, 'returnTemp', v.returnTemp, '°C');
		applyLineHeader(r.liveRlSoll, 'returnTarget', v.returnTarget, '°C');
		applyLineHeader(r.liveWw, 'wwTemp', v.wwTemp, '°C');
		applyLineHeader(r.liveAt, 'outsideTemp', v.outsideTemp, '°C');
		applyLineHeader(r.liveHup, 'hupVoltage', v.hupVoltage, 'V');

		const mode = this._toNum(v.modeCode);
		const hzOn = mode === 0;
		const wwOn = mode === 1;
		const abOn = mode === 4;
		const klOn = mode === 7;
		const zipOn = this._toBool(v.zipActive);
		const coolingVis = this._isCoolingVisible();

		const bandByKey = Object.fromEntries(BAND_SERIES.map(b => [b.key, b]));

		if (r.liveHz) {
			r.liveHz.textContent = hzOn ? '(HZ Aktiv)' : '(HZ Aus)';
			r.liveHz.style.color = this._getBandStyle(bandByKey.bm_hz).stroke;
			r.liveHz.classList.toggle('active', hzOn);
		}
		if (r.liveWwMode) {
			r.liveWwMode.textContent = wwOn ? '(WW Aktiv)' : '(WW Aus)';
			r.liveWwMode.style.color = this._getBandStyle(bandByKey.bm_ww).stroke;
			r.liveWwMode.classList.toggle('active', wwOn);
		}
		if (r.liveAb) {
			r.liveAb.textContent = abOn ? '(AB Aktiv)' : '(AB Aus)';
			r.liveAb.style.color = this._getBandStyle(bandByKey.bm_ab).stroke;
			r.liveAb.classList.toggle('active', abOn);
		}
		if (r.liveKl) {
			r.liveKl.classList.toggle('hidden', !coolingVis);
			r.liveKl.textContent = klOn ? '(KL Aktiv)' : '(KL Aus)';
			r.liveKl.style.color = this._getBandStyle(bandByKey.bm_kl).stroke;
			r.liveKl.classList.toggle('active', klOn);
		}
		if (r.liveZip) {
			r.liveZip.textContent = zipOn ? '(ZIP Aktiv)' : '(ZIP Aus)';
			r.liveZip.style.color = this._getBandStyle(bandByKey.bm_zip).stroke;
			r.liveZip.classList.toggle('active', zipOn);
		}
	}

	_updateView() {
		const r = this._refs;
		if (!r.title) {
			return;
		}

		this._applyInitialSeriesSelection();
		r.title.textContent = this._settings?.title || 'Übersicht';

		if (!this._hoursInitialized) {
			const cfgHours = this._toNum(this._settings?.defaultHours);
			if (cfgHours && TIMEFRAMES.some(tf => tf.hours === cfgHours)) {
				this._hours = cfgHours;
			}
			this._hoursInitialized = true;
			this._syncTimeframeButtons();
		}

		const styleSig = this._computeStyleSignature();
		if (styleSig !== this._lastStyleKey) {
			this._lastStyleKey = styleSig;
			this._buildLegend();
		}

		this._updateLiveHeader();

		const prefix = this._getInstancePrefix();
		const historySetting = String(this._settings?.historyInstance || '').trim();

		if (!prefix) {
			if (r.statusNote) {
				r.statusNote.textContent = 'Bitte Adapter-Instanz auswählen';
			}
			return;
		}

		if (!this.socket) {
			if (r.statusNote) {
				r.statusNote.textContent = 'Verbinde…';
			}
			return;
		}

		if (prefix !== this._lastPrefix || historySetting !== this._lastHistorySetting) {
			this._seriesData = {};
			this._modePoints = [];
			this._zipPoints = [];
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
