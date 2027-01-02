/* global ResizeObserver, requestAnimationFrame, cancelAnimationFrame */
/**
 * <luxtronik-dta-analytics>
 * Schaltergesteuertes V2-DTA-Analyse-Dashboard (Übersicht, Zeitreihen, Kennzahlen)
 * für `@iobroker/web-components` (VIS-2 / Aura / Admin).
 * Fixes: Request-Generationsschutz ohne blockierendes Busy-Flag (W02), getrennte
 * Kühlbetrieb-Auswertung Modus 7 (W05), keine erfundenen Nullkennzahlen ohne Historie (W06)
 * sowie DST-sichere Kalendertage und TTL-gecachte History-Prüfung.
 */
import { LUX_COLORS, LUX_DESIGN_STYLES, LuxtronikBaseCard, luxBadge, luxFmt } from './luxtronik-base.js';

const HISTORY_CACHE_TTL_MS = 5 * 60 * 1000;

const TS_TIMEFRAMES = [
	{ hours: 6, label: '6 h', agg: 'minmax', count: 360 },
	{ hours: 24, label: '24 h', agg: 'minmax', count: 420 },
	{ hours: 48, label: '48 h', agg: 'minmax', count: 480 },
	{ hours: 168, label: '7 T', agg: 'minmax', count: 500 },
	{ hours: 720, label: '30 T', agg: 'minmax', count: 540 },
];

const KPI_TIMEFRAMES = [
	{ days: 7, label: '7 T' },
	{ days: 30, label: '30 T' },
	{ days: 90, label: '90 T' },
	{ days: 365, label: '1 J' },
];

const TEMP_SERIES = [
	{
		key: 'supplyTemp',
		label: 'Vorlauf',
		relId: 'Information.01_Temperatures.temperature_supply',
		color: '#3b82f6',
		width: 1.9,
	},
	{
		key: 'returnTemp',
		label: 'Rücklauf',
		relId: 'Information.01_Temperatures.temperature_return',
		color: LUX_COLORS.heat,
		width: 1.9,
	},
	{
		key: 'returnTarget',
		label: 'Rücklauf Soll',
		relId: 'Information.01_Temperatures.temperature_target_return',
		color: LUX_COLORS.override,
		width: 1.35,
		dashed: true,
	},
	{
		key: 'outsideTemp',
		label: 'Außen',
		relId: 'Information.01_Temperatures.temperature_outside',
		color: '#10b981',
		width: 1.75,
	},
	{
		key: 'wwTemp',
		label: 'Warmwasser',
		relId: 'Information.01_Temperatures.Warmwassertemperatur_Ist',
		color: '#d97706',
		width: 1.8,
	},
];

const SIGNAL_ROWS = [
	{ key: 'vd1', label: 'Verdichter', color: '#3b82f6' },
	{ key: 'av', label: 'Abtauventil', color: LUX_COLORS.defrost },
	{ key: 'hup', label: 'Heizungspumpe', color: '#3b82f6' },
	{ key: 'zw1', label: 'Heizstab (ZWE)', color: '#f59e0b' },
	{ key: 'mode', label: 'Betriebszustand', isMode: true },
];

const MODE_META = {
	0: { label: 'Heizen', color: LUX_COLORS.heat, textColor: '#ffffff' },
	1: { label: 'Warmwasser', color: LUX_COLORS.water, textColor: '#ffffff' },
	2: { label: 'Schwimmbad / PV', color: '#eab308', textColor: '#1c1917' },
	3: { label: 'EVU-Sperre', color: '#64748b', textColor: '#ffffff' },
	4: { label: 'Abtauen', color: LUX_COLORS.defrost, textColor: '#0f172a' },
	5: { label: 'Leerlauf', color: '#15803d', textColor: '#ffffff' },
	6: { label: '2. Erzeuger', color: LUX_COLORS.bad, textColor: '#ffffff' },
	7: { label: 'Kühlen', color: '#0d9488', textColor: '#ffffff' },
};

const FW_PALETTE = ['#cbd5e1', '#94a3b8', '#64748b', '#475569'];

const SIG_PAD_TOP = 26;
const SIG_BAR_H = 18;
const SIG_ROW_GAP = 6;
const SIG_PANEL_H = SIG_PAD_TOP + SIGNAL_ROWS.length * SIG_BAR_H + (SIGNAL_ROWS.length - 1) * SIG_ROW_GAP + 28;

function localDateKey(ts) {
	const d = new Date(ts);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function startOfLocalDay(ts) {
	const d = new Date(ts);
	d.setHours(0, 0, 0, 0);
	return d.getTime();
}

function nextLocalMidnight(ts) {
	const d = new Date(ts);
	d.setHours(24, 0, 0, 0);
	return d.getTime();
}

function isoWeekKey(ts) {
	const d = new Date(ts);
	d.setHours(0, 0, 0, 0);
	d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7));
	const week1 = new Date(d.getFullYear(), 0, 4);
	const weekNo = 1 + Math.round(((d.getTime() - week1.getTime()) / 86400000 - 3 + ((week1.getDay() + 6) % 7)) / 7);
	return `${d.getFullYear()}-KW${String(weekNo).padStart(2, '0')}`;
}

function roundRectPath(ctx, x, y, w, h, r) {
	const radius = Math.max(0, Math.min(r, w / 2, h / 2));
	ctx.beginPath();
	ctx.moveTo(x + radius, y);
	ctx.lineTo(x + w - radius, y);
	ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
	ctx.lineTo(x + w, y + h - radius);
	ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
	ctx.lineTo(x + radius, y + h);
	ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
	ctx.lineTo(x, y + radius);
	ctx.quadraticCurveTo(x, y, x + radius, y);
	ctx.closePath();
}

class LuxtronikDtaAnalytics extends LuxtronikBaseCard {
	static get defaultAccent() {
		return 'amber';
	}

	static get stateMap() {
		return {
			connected: 'info.connection',
			supplyTemp: 'Information.01_Temperatures.temperature_supply',
			returnTemp: 'Information.01_Temperatures.temperature_return',
			returnTarget: 'Information.01_Temperatures.temperature_target_return',
			outsideTemp: 'Information.01_Temperatures.temperature_outside',
			wwTemp: 'Information.01_Temperatures.Warmwassertemperatur_Ist',
			vd1: 'Information.03_Outputs.VD1out',
			av: 'Information.03_Outputs.AVout',
			hup: 'Information.03_Outputs.HUPout',
			zw1: 'Information.03_Outputs.ZW1out',
			modeCode: 'Information.08_OperatingState.WP_BZ_akt',
			pumpFreq: 'Information.12_SystemInfo.pump_frequency',
			firmware: 'Information.12_SystemInfo.firmware',
			deviceTime: 'Information.12_SystemInfo.deviceTime',
			hoursVd1: 'Information.05_OperatingHours.hours_compressor1',
			hoursHz: 'Information.05_OperatingHours.hours_heating',
			hoursWw: 'Information.05_OperatingHours.hours_warmwater',
			hoursZwe: 'Information.05_OperatingHours.hours_2nd_heat_source1',
			startsVd1: 'Information.05_OperatingHours.starts_compressor1',
			thermalTotal: 'Information.09_ThermalEnergy.thermalenergy_total',
			thermalHz: 'Information.09_ThermalEnergy.thermalenergy_heating',
			thermalWw: 'Information.09_ThermalEnergy.thermalenergy_warmwater',
			energyTotal: 'Information.10_Energy.energy_total',
			copToday: 'Information.16_Efficiency.Total.cop_total_today',
			cop7d: 'Information.16_Efficiency.Total.cop_total_7d',
			copMonth: 'Information.16_Efficiency.Total.cop_total_month',
			copYear: 'Information.16_Efficiency.Total.cop_total_year',
		};
	}

	constructor() {
		super();
		this._activeTab = null;
		this._viewMode = 'chart';
		this._tsHours = null;
		this._kpiDays = null;
		this._kpiGroupBy = 'day';
		this._hiddenTempKeys = new Set(['returnTarget']);
		this._visibleTracks = { temp: true, freq: true, sig: true };

		this._viewDpSub = null;
		this._viewDpSig = '';
		this._viewDpSeq = 0;
		this._viewDpType = 'number';

		this._lastPrefix = '';
		this._lastHistoryInst = '';
		this._historyEnabledCache = new Map();
		this._tsFetchSeq = 0;
		this._kpiFetchSeq = 0;
		this._fetchedKpiSpanDays = 0;
		this._kpiOriginLabel = '';

		this._tsRange = { start: 0, end: 0 };
		this._tsData = { temps: {}, freq: [], vd1: [], av: [], hup: [], zw1: [], mode: [] };
		this._dailyBuckets = [];
		this._fwTimeline = [];
		this._dataSpanInfo = { firstTs: 0, lastTs: 0, totalSamples: 0 };

		this._tsHoverX = null;
		this._kpiHoverIdx = null;
		this._rafId = null;
		this._resizeObserver = null;
		this._refreshTimer = null;
		this._legValEls = {};
	}

	set socket(value) {
		if (this.socket !== value) {
			this._unsubscribeViewDp();
			this._historyEnabledCache.clear();
			this._tsFetchSeq++;
			this._kpiFetchSeq++;
			this._dailyBuckets = [];
			this._tsData = { temps: {}, freq: [], vd1: [], av: [], hup: [], zw1: [], mode: [] };
		}
		super.socket = value;
		if (this._connected) {
			this._resubscribeViewDp(true);
		}
	}

	get socket() {
		return super.socket;
	}

	set settings(value) {
		super.settings = value;
		if (this._connected) {
			this._resubscribeViewDp(false);
		}
	}

	get settings() {
		return super.settings;
	}

	connectedCallback() {
		super.connectedCallback();
		this._resubscribeViewDp(true);
		if (this._refreshTimer) {
			globalThis.clearInterval(this._refreshTimer);
		}
		this._refreshTimer = globalThis.setInterval(() => {
			if (this._connected) {
				void this._loadAllData(true);
			}
		}, 120000);

		if (this._resizeObserver) {
			this._resizeObserver.disconnect();
		}
		if (typeof ResizeObserver !== 'undefined') {
			this._resizeObserver = new ResizeObserver(() => {
				if (this._connected) {
					this._scheduleDraw();
				}
			});
			if (this._refs?.card) {
				this._resizeObserver.observe(this._refs.card);
			}
		}
	}

	disconnectedCallback() {
		this._tsFetchSeq++;
		this._kpiFetchSeq++;
		this._unsubscribeViewDp();
		if (this._refreshTimer) {
			globalThis.clearInterval(this._refreshTimer);
			this._refreshTimer = null;
		}
		if (this._resizeObserver) {
			this._resizeObserver.disconnect();
			this._resizeObserver = null;
		}
		if (this._rafId && typeof cancelAnimationFrame === 'function') {
			cancelAnimationFrame(this._rafId);
			this._rafId = null;
		}
		super.disconnectedCallback();
	}

	_applyBaseVisualAttrs() {
		super._applyBaseVisualAttrs();
		const cfg = this._settings || {};
		if (!cfg.cardTheme && cfg.cardBackground) {
			const legacy = String(cfg.cardBackground).trim().toLowerCase();
			if (legacy === 'dark-slate') {
				this.setAttribute('data-card-theme', 'dark');
			} else if (legacy === 'warm-light') {
				this.setAttribute('data-card-theme', 'light');
			} else if (legacy === 'transparent') {
				this.setAttribute('data-card-theme', 'transparent');
			}
		}
	}

	_isDarkVisual() {
		const themeAttr = this.getAttribute('data-card-theme');
		if (themeAttr === 'dark') {
			return true;
		}
		if (themeAttr === 'light') {
			return false;
		}
		if (this._theme === 'dark') {
			return true;
		}
		if (this._theme === 'light') {
			return false;
		}
		return (
			typeof globalThis.matchMedia === 'function' && globalThis.matchMedia('(prefers-color-scheme: dark)').matches
		);
	}

	_mapExternalView(val) {
		if (val === null || val === undefined || val === '') {
			return null;
		}
		if (typeof val === 'boolean') {
			return val ? 'timeseries' : 'overview';
		}
		const s = String(val).trim().toLowerCase();
		if (s === '0' || s === 'false' || s === 'overview' || s === 'uebersicht' || s === 'übersicht') {
			return 'overview';
		}
		if (s === '1' || s === 'true' || s === 'timeseries' || s === 'zeitreihen' || s === 'chart') {
			return 'timeseries';
		}
		if (s === '2' || s === 'kpis' || s === 'kennzahlen' || s === 'stats' || s === 'statistik') {
			return 'kpis';
		}
		return null;
	}

	_unsubscribeViewDp() {
		this._viewDpSeq++;
		if (this._viewDpSub && this._socket && typeof this._socket.unsubscribeState === 'function') {
			try {
				this._socket.unsubscribeState(this._viewDpSub.oid, this._viewDpSub.handler);
			} catch {
				/* ignore */
			}
		}
		this._viewDpSub = null;
	}

	_resubscribeViewDp(force = false) {
		const oid = String(this._settings?.viewStateDp || '').trim();
		if (!force && oid === this._viewDpSig) {
			return;
		}
		this._viewDpSig = oid;
		this._unsubscribeViewDp();
		const activeSocket = this._socket;
		if (!oid || !activeSocket || !this._connected) {
			return;
		}

		const seq = ++this._viewDpSeq;
		const applyExternalVal = val => {
			if (!this._connected || seq !== this._viewDpSeq || this._socket !== activeSocket) {
				return;
			}
			if (typeof val === 'boolean') {
				this._viewDpType = 'boolean';
			} else if (typeof val === 'number') {
				this._viewDpType = 'number';
			} else if (typeof val === 'string' && val.trim() !== '') {
				this._viewDpType = 'string';
			}
			const mapped = this._mapExternalView(val);
			if (mapped && mapped !== this._activeTab) {
				this._setActiveTab(mapped, false);
			}
		};

		const handler = (_id, state) => {
			if (state) {
				applyExternalVal(state.val);
			}
		};
		this._viewDpSub = { oid, handler };

		if (typeof activeSocket.getObject === 'function') {
			Promise.resolve(activeSocket.getObject(oid))
				.then(obj => {
					if (!this._connected || seq !== this._viewDpSeq || this._socket !== activeSocket) {
						return;
					}
					const t = obj?.common?.type;
					if (t === 'boolean' || t === 'number' || t === 'string') {
						this._viewDpType = t;
					}
				})
				.catch(() => {});
		}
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
					if (state) {
						applyExternalVal(state.val);
					}
				})
				.catch(() => {});
		}
	}

	_writeViewStateBack(tab) {
		const oid = String(this._settings?.viewStateDp || '').trim();
		if (!oid || this._settings?.syncViewState === false || this._editMode || !this._connected) {
			return;
		}
		if (!this._socket || typeof this._socket.setState !== 'function') {
			return;
		}
		const payload =
			this._viewDpType === 'boolean'
				? tab !== 'overview'
				: this._viewDpType === 'string'
					? tab
					: tab === 'timeseries'
						? 1
						: tab === 'kpis'
							? 2
							: 0;
		Promise.resolve(this._socket.setState(oid, payload, false)).catch(() => {});
	}

	_fmtDe(val, digits = 1, unit = '') {
		return luxFmt(this._toNum(val), digits, unit);
	}

	_isFreqAvailable() {
		const mode = this._settings?.showFreqChart || 'auto';
		if (mode === 'never') {
			return false;
		}
		if (mode === 'always') {
			return true;
		}
		return (
			this._tsData.freq.some(p => p.val > 0) || (this._getConfirmedNum('pumpFreq', { staleAfterSec: 0 }) ?? 0) > 0
		);
	}

	_renderBase() {
		const tsTfHtml = TS_TIMEFRAMES.map(
			t => `<button type="button" data-ts-hours="${t.hours}" aria-pressed="false">${t.label}</button>`,
		).join('');
		const kpiTfHtml = KPI_TIMEFRAMES.map(
			t => `<button type="button" data-kpi-days="${t.days}" aria-pressed="false">${t.label}</button>`,
		).join('');

		const tpl = document.createElement('template');
		tpl.innerHTML = `
			<style>
				${LUX_DESIGN_STYLES}

				.dta-card { gap: 10px; padding: 14px 16px; }
				.dta-bar { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
				.dta-bar-group { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }

				.track-switch {
					display: inline-flex;
					align-items: center;
					gap: 5px;
					background: var(--lux-soft);
					border: 1px solid var(--lux-line);
					border-radius: 999px;
					padding: 4px 10px 4px 7px;
					font: inherit;
					font-size: 11px;
					font-weight: 650;
					color: var(--lux-muted);
					cursor: pointer;
				}
				.track-switch .knob { width: 7px; height: 7px; border-radius: 50%; background: var(--lux-muted); opacity: 0.45; }
				.track-switch.on { color: var(--lux-text); border-color: color-mix(in srgb, var(--lux-accent) 45%, transparent); background: var(--lux-accent-soft); }
				.track-switch.on .knob { background: var(--lux-accent); opacity: 1; }

				.dta-scroll { flex: 1 1 auto; min-height: 0; overflow-y: auto; overflow-x: hidden; display: flex; flex-direction: column; gap: 10px; }

				.dta-panel { background: var(--lux-soft); border: 1px solid var(--lux-line); border-radius: 13px; padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; }
				.dta-live-row { display: flex; align-items: center; gap: 18px; flex-wrap: wrap; }
				.dta-live-metric strong { display: block; font-size: 20px; font-weight: 740; font-variant-numeric: tabular-nums; }

				.dta-spark-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(205px, 1fr)); gap: 9px; }
				.dta-spark-card { background: var(--lux-soft); border: 1px solid var(--lux-line); border-radius: 12px; padding: 10px 12px; display: flex; flex-direction: column; gap: 5px; }
				.dta-spark-cols { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
				.dta-spark-num { font-size: 18px; font-weight: 740; font-variant-numeric: tabular-nums; display: block; }
				.dta-spark-svg { width: 100%; height: 28px; display: block; margin-top: 2px; }

				.fw-track { width: 100%; height: 20px; border-radius: 6px; background: var(--lux-surface); border: 1px solid var(--lux-line); display: flex; overflow: hidden; }
				.fw-seg { height: 100%; display: flex; align-items: center; justify-content: center; font-size: 10px; font-weight: 700; color: #0f172a; padding: 0 6px; white-space: nowrap; overflow: hidden; }

				/* Zeitreihen */
				.ts-panels { position: relative; background: var(--lux-soft); border: 1px solid var(--lux-line); border-radius: 13px; display: flex; flex-direction: column; flex: 1 1 auto; min-height: 360px; overflow: hidden; }
				.ts-row { display: grid; grid-template-columns: 205px minmax(0, 1fr); border-bottom: 1px solid var(--lux-line); }
				.ts-row:last-of-type { border-bottom: 0; }
				.ts-row.temp { flex: 1 1 230px; min-height: 195px; }
				.ts-row.freq { flex: 0 0 130px; height: 130px; }
				.ts-row.sig { flex: 0 0 ${SIG_PANEL_H}px; height: ${SIG_PANEL_H}px; }

				.ts-side { padding: 10px 10px 10px 14px; display: flex; flex-direction: column; gap: 3px; font-size: 11.5px; }
				.ts-leg-btn { display: flex; align-items: center; justify-content: space-between; gap: 6px; background: transparent; border: 0; padding: 4px 6px; border-radius: 6px; color: var(--lux-text); font: inherit; cursor: pointer; text-align: left; }
				.ts-leg-btn.off { opacity: 0.36; text-decoration: line-through; }
				.ts-swatch { width: 12px; height: 2.5px; border-radius: 2px; flex-shrink: 0; display: inline-block; }

				.ts-side.sig-side { padding: 0 10px 0 14px; gap: 0; }
				.sig-side-head { height: ${SIG_PAD_TOP}px; display: flex; align-items: center; font-size: 11.5px; font-weight: 700; }
				.sig-lanes { display: flex; flex-direction: column; gap: ${SIG_ROW_GAP}px; }
				.sig-lane-lbl { height: ${SIG_BAR_H}px; line-height: ${SIG_BAR_H}px; font-size: 11px; color: var(--lux-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

				.ts-canvas-wrap, .kpi-canvas-wrap { position: relative; width: 100%; height: 100%; min-height: 0; }
				.ts-canvas-wrap canvas, .kpi-canvas-wrap canvas { display: block; width: 100%; height: 100%; }

				/* Kennzahlen */
				.kpi-strip { background: var(--lux-soft); border: 1px solid var(--lux-line); border-radius: 12px; padding: 10px 14px; display: flex; flex-wrap: wrap; gap: 10px 22px; align-items: baseline; }
				.ks-item strong { display: block; font-size: 17px; font-weight: 740; font-variant-numeric: tabular-nums; }
				.kpi-charts-box { position: relative; background: var(--lux-soft); border: 1px solid var(--lux-line); border-radius: 13px; display: flex; flex-direction: column; flex: 1 1 auto; min-height: 340px; }
				.kpi-chart-panel { display: flex; flex-direction: column; padding: 8px 14px 4px; border-bottom: 1px solid var(--lux-line); flex: 1 1 112px; min-height: 108px; }
				.kpi-chart-panel:last-of-type { border-bottom: 0; }
				.kpi-panel-head { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; font-size: 11px; color: var(--lux-muted); margin-bottom: 2px; }
				.kpi-leg { display: inline-flex; align-items: center; gap: 5px; color: var(--lux-text); font-weight: 600; }
				.kpi-dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }

				.chart-tooltip {
					position: absolute;
					min-width: 190px;
					max-width: 260px;
					background: #122036;
					color: #f8fafc;
					border: 1px solid rgba(255, 255, 255, 0.18);
					border-radius: 10px;
					padding: 9px 11px;
					box-shadow: 0 10px 26px rgba(0, 0, 0, 0.38);
					font-size: 11.5px;
					line-height: 1.45;
					pointer-events: none;
					display: none;
					z-index: 20;
					font-variant-numeric: tabular-nums;
				}
				.tt-head { font-weight: 700; padding-bottom: 4px; margin-bottom: 4px; border-bottom: 1px solid rgba(255, 255, 255, 0.16); }
				.tt-row { display: flex; justify-content: space-between; align-items: center; gap: 10px; }
				.tt-lbl { display: inline-flex; align-items: center; gap: 6px; color: #cbd5e1; }

				.table-wrap { background: var(--lux-soft); border: 1px solid var(--lux-line); border-radius: 12px; overflow: auto; max-height: 430px; }
				table.dta-table { width: 100%; border-collapse: collapse; font-size: 11.5px; font-variant-numeric: tabular-nums; }
				table.dta-table th, table.dta-table td { padding: 6px 9px; border-bottom: 1px solid var(--lux-line); text-align: right; white-space: nowrap; }
				table.dta-table th:first-child, table.dta-table td:first-child { text-align: left; }
				table.dta-table th { position: sticky; top: 0; background: var(--lux-surface); font-weight: 700; color: var(--lux-muted); }

				@container (max-width: 720px) {
					.ts-row { grid-template-columns: 1fr; }
					.ts-row.sig { height: auto; flex: 0 0 auto; }
					.ts-row.sig .ts-canvas-wrap { height: ${SIG_PANEL_H}px; }
					.ts-side { flex-direction: row; flex-wrap: wrap; padding: 8px 12px; }
					.ts-side.sig-side { display: none; }
				}
			</style>

			<article class="lux-card dta-card" data-ref="card">
				<div class="dta-bar" data-ref="switchBar">
					<div class="dta-bar-group">
						<div class="lux-segments" role="tablist" data-ref="tabSwitchGroup">
							<button type="button" data-tab="overview" aria-pressed="true">Übersicht</button>
							<button type="button" data-tab="timeseries" aria-pressed="false">Zeitreihen</button>
							<button type="button" data-tab="kpis" aria-pressed="false">Kennzahlen</button>
						</div>
						<div class="lux-segments hidden" data-ref="tsTfGroup">${tsTfHtml}</div>
						<div class="lux-segments hidden" data-ref="kpiTfGroup">${kpiTfHtml}</div>
						<div class="dta-bar-group hidden" data-ref="trackSwitchGroup">
							<button type="button" class="track-switch on" data-track-toggle="temp"><span class="knob"></span><span>°C</span></button>
							<button type="button" class="track-switch on" data-track-toggle="freq" data-ref="btnTrackFreq"><span class="knob"></span><span>Hz</span></button>
							<button type="button" class="track-switch on" data-track-toggle="sig"><span class="knob"></span><span>Signale</span></button>
						</div>
					</div>
					<div class="dta-bar-group">
						<div class="lux-segments hidden" data-ref="groupByGroup">
							<button type="button" data-group-by="day" aria-pressed="true">Tag</button>
							<button type="button" data-group-by="week" aria-pressed="false">Woche</button>
							<button type="button" data-group-by="month" aria-pressed="false">Monat</button>
						</div>
						<div class="lux-segments hidden" data-ref="viewModeGroup">
							<button type="button" data-view-mode="chart" aria-pressed="true">Diagramm</button>
							<button type="button" data-view-mode="table" aria-pressed="false">Tabelle</button>
						</div>
						<div data-ref="coverageBadgeWrap">${luxBadge('missing', 'Lade …')}</div>
						<button type="button" class="lux-btn" style="padding:5px 9px" data-ref="refreshBtn" title="Aktualisieren">\u21bb</button>
					</div>
				</div>

				<div class="dta-scroll">
					<!-- TAB 1: ÜBERSICHT -->
					<div data-ref="viewOverview" style="display:flex;flex-direction:column;gap:10px">
						<div class="dta-panel">
							<div class="lux-split">
								<div>
									<strong>Aktueller Stand</strong>
									<span class="lux-tiny lux-muted" style="margin-left:8px" data-ref="ovLastTs">\u2013</span>
								</div>
								<button type="button" class="lux-btn" style="padding:5px 10px" data-ref="btnJumpTs">Zeitreihen (48 h) \u2192</button>
							</div>
							<div class="dta-live-row">
								<div class="dta-live-metric"><span class="lux-tiny lux-muted">Außen</span><strong data-ref="ovOutTemp">\u2013</strong></div>
								<div class="dta-live-metric"><span class="lux-tiny lux-muted">Vorlauf</span><strong data-ref="ovSupTemp">\u2013</strong></div>
								<div class="dta-live-metric"><span class="lux-tiny lux-muted">Rücklauf</span><strong data-ref="ovRetTemp">\u2013</strong></div>
								<div class="dta-live-metric"><span class="lux-tiny lux-muted">Warmwasser</span><strong data-ref="ovDhwTemp">\u2013</strong></div>
								<div style="display:flex;gap:6px;flex-wrap:wrap;margin-left:auto" data-ref="ovStatusBadges"></div>
							</div>
						</div>

						<div class="lux-split">
							<div><strong>Kennzahlen</strong> <span class="lux-tiny lux-muted" style="margin-left:6px">7 und 30 Tage bis heute</span></div>
							<button type="button" class="lux-btn" style="padding:5px 10px" data-ref="btnJumpKpis">Alle Kennzahlen \u2192</button>
						</div>

						<div class="dta-spark-grid">
							<div class="dta-spark-card"><strong class="lux-small">Laufzeit Verdichter</strong><div class="dta-spark-cols"><div><span class="lux-tiny lux-muted">7 T</span><span class="dta-spark-num" data-ref="ovRun7">\u2013</span><span class="lux-tiny lux-muted" data-ref="ovRun7Sub"></span></div><div><span class="lux-tiny lux-muted">30 T</span><span class="dta-spark-num" data-ref="ovRun30">\u2013</span><span class="lux-tiny lux-muted" data-ref="ovRun30Sub"></span></div></div><svg class="dta-spark-svg" viewBox="0 0 210 28" preserveAspectRatio="none" data-ref="sparkRun"></svg></div>
							<div class="dta-spark-card"><strong class="lux-small">Starts</strong><div class="dta-spark-cols"><div><span class="lux-tiny lux-muted">7 T</span><span class="dta-spark-num" data-ref="ovStarts7">\u2013</span></div><div><span class="lux-tiny lux-muted">30 T</span><span class="dta-spark-num" data-ref="ovStarts30">\u2013</span></div></div><svg class="dta-spark-svg" viewBox="0 0 210 28" preserveAspectRatio="none" data-ref="sparkStarts"></svg></div>
							<div class="dta-spark-card"><strong class="lux-small">Abtauungen</strong><div class="dta-spark-cols"><div><span class="lux-tiny lux-muted">7 T</span><span class="dta-spark-num" data-ref="ovDef7">\u2013</span></div><div><span class="lux-tiny lux-muted">30 T</span><span class="dta-spark-num" data-ref="ovDef30">\u2013</span></div></div><svg class="dta-spark-svg" viewBox="0 0 210 28" preserveAspectRatio="none" data-ref="sparkDef"></svg></div>
							<div class="dta-spark-card"><strong class="lux-small">Heizstab</strong><div class="dta-spark-cols"><div><span class="lux-tiny lux-muted">7 T</span><span class="dta-spark-num" data-ref="ovZwe7">\u2013</span></div><div><span class="lux-tiny lux-muted">30 T</span><span class="dta-spark-num" data-ref="ovZwe30">\u2013</span></div></div><svg class="dta-spark-svg" viewBox="0 0 210 28" preserveAspectRatio="none" data-ref="sparkZwe"></svg></div>
							<div class="dta-spark-card"><strong class="lux-small">Wärme</strong><div class="dta-spark-cols"><div><span class="lux-tiny lux-muted">7 T</span><span class="dta-spark-num" data-ref="ovHeat7">\u2013</span><span class="lux-tiny lux-muted" data-ref="ovHeat7Sub"></span></div><div><span class="lux-tiny lux-muted">30 T</span><span class="dta-spark-num" data-ref="ovHeat30">\u2013</span><span class="lux-tiny lux-muted" data-ref="ovHeat30Sub"></span></div></div><svg class="dta-spark-svg" viewBox="0 0 210 28" preserveAspectRatio="none" data-ref="sparkHeat"></svg></div>
							<div class="dta-spark-card"><strong class="lux-small">Strom</strong><div class="dta-spark-cols"><div><span class="lux-tiny lux-muted">7 T</span><span class="dta-spark-num" data-ref="ovElec7">\u2013</span></div><div><span class="lux-tiny lux-muted">30 T</span><span class="dta-spark-num" data-ref="ovElec30">\u2013</span></div></div><svg class="dta-spark-svg" viewBox="0 0 210 28" preserveAspectRatio="none" data-ref="sparkElec"></svg></div>
							<div class="dta-spark-card"><strong class="lux-small">Arbeitszahl (COP)</strong><div class="dta-spark-cols"><div><span class="lux-tiny lux-muted">7 T</span><span class="dta-spark-num" data-ref="ovCop7">\u2013</span></div><div><span class="lux-tiny lux-muted">30 T</span><span class="dta-spark-num" data-ref="ovCop30">\u2013</span></div></div><svg class="dta-spark-svg" viewBox="0 0 210 28" preserveAspectRatio="none" data-ref="sparkCop"></svg></div>
							<div class="dta-spark-card"><strong class="lux-small">Außen im Mittel</strong><div class="dta-spark-cols"><div><span class="lux-tiny lux-muted">7 T</span><span class="dta-spark-num" data-ref="ovAt7">\u2013</span></div><div><span class="lux-tiny lux-muted">30 T</span><span class="dta-spark-num" data-ref="ovAt30">\u2013</span></div></div><svg class="dta-spark-svg" viewBox="0 0 210 28" preserveAspectRatio="none" data-ref="sparkAt"></svg></div>
						</div>

						<div class="dta-panel">
							<div class="lux-split">
								<strong>Bestand & Firmware-Verlauf</strong>
								<span class="lux-tiny lux-muted" data-ref="ovStockMeta">\u2013</span>
							</div>
							<div class="fw-track" data-ref="ovFwTrack"></div>
							<div class="lux-tiny lux-muted" data-ref="ovGapInfo">\u2013</div>
						</div>
					</div>

					<!-- TAB 2: ZEITREIHEN -->
					<div class="hidden" data-ref="viewTimeseries" style="display:flex;flex-direction:column;gap:9px;flex:1 1 auto">
						<div class="ts-panels" data-ref="tsChartWrap">
							<div class="ts-row temp" data-ref="tsRowTemp">
								<div class="ts-side" data-ref="tsLegendTemp"></div>
								<div class="ts-canvas-wrap"><canvas data-ref="tsCanvasTemp"></canvas></div>
							</div>
							<div class="ts-row freq" data-ref="tsRowFreq">
								<div class="ts-side">
									<strong>Hz</strong>
									<div class="ts-leg-btn" style="cursor:default">
										<span><span class="ts-swatch" style="background:#3b82f6"></span> Verdichter</span>
										<span class="lux-tiny lux-muted lux-num" data-ref="legFreqVal">\u2013</span>
									</div>
								</div>
								<div class="ts-canvas-wrap"><canvas data-ref="tsCanvasFreq"></canvas></div>
							</div>
							<div class="ts-row sig" data-ref="tsRowSig">
								<div class="ts-side sig-side">
									<div class="sig-side-head">Signale</div>
									<div class="sig-lanes">
										<div class="sig-lane-lbl">Verdichter</div>
										<div class="sig-lane-lbl">Abtauventil</div>
										<div class="sig-lane-lbl">Heizungspumpe</div>
										<div class="sig-lane-lbl">Heizstab (ZWE)</div>
										<div class="sig-lane-lbl">Betriebszustand</div>
									</div>
								</div>
								<div class="ts-canvas-wrap"><canvas data-ref="tsCanvasSig"></canvas></div>
							</div>
							<div class="chart-tooltip" data-ref="tsTooltip"></div>
						</div>
						<div class="table-wrap hidden" data-ref="tsTableWrap"></div>
					</div>

					<!-- TAB 3: KENNZAHLEN -->
					<div class="hidden" data-ref="viewKpis" style="display:flex;flex-direction:column;gap:9px;flex:1 1 auto">
						<div class="kpi-strip">
							<div class="ks-item"><strong data-ref="ksCop">\u2013</strong><span class="lux-tiny lux-muted">Arbeitszahl</span></div>
							<div class="ks-item"><strong data-ref="ksRuntime">\u2013</strong><span class="lux-tiny lux-muted" data-ref="ksRuntimeSub">Laufzeit</span></div>
							<div class="ks-item hidden" data-ref="ksCoolItem"><strong data-ref="ksCool">\u2013</strong><span class="lux-tiny lux-muted">Kühlen</span></div>
							<div class="ks-item"><strong data-ref="ksStarts">\u2013</strong><span class="lux-tiny lux-muted">Starts</span></div>
							<div class="ks-item"><strong data-ref="ksDefrost">\u2013</strong><span class="lux-tiny lux-muted">Abtauungen</span></div>
							<div class="ks-item"><strong data-ref="ksZwe">\u2013</strong><span class="lux-tiny lux-muted">Heizstab</span></div>
							<div class="ks-item"><strong data-ref="ksHeat">\u2013</strong><span class="lux-tiny lux-muted">Wärme</span></div>
							<div class="ks-item"><strong data-ref="ksElec">\u2013</strong><span class="lux-tiny lux-muted">Strom</span></div>
							<div class="ks-item"><strong data-ref="ksAt">\u2013</strong><span class="lux-tiny lux-muted">Außen \u00d8</span></div>
							<span class="lux-tiny lux-muted" style="margin-left:auto" data-ref="ksCoverageHint"></span>
						</div>

						<div class="kpi-charts-box" data-ref="kpiChartWrap">
							<div class="kpi-chart-panel">
								<div class="kpi-panel-head"><span>Außen °C</span><span class="kpi-leg"><span class="kpi-dot" style="background:#64748b"></span>Mittel (Min/Max)</span></div>
								<div class="kpi-canvas-wrap"><canvas data-ref="kpiCanvasAt"></canvas></div>
							</div>
							<div class="kpi-chart-panel">
								<div class="kpi-panel-head">
									<span>h</span>
									<span class="kpi-leg"><span class="kpi-dot" style="background:${LUX_COLORS.heat}"></span>Heizen</span>
									<span class="kpi-leg"><span class="kpi-dot" style="background:${LUX_COLORS.water}"></span>Warmwasser</span>
									<span class="kpi-leg"><span class="kpi-dot" style="background:#0d9488"></span>Kühlen</span>
									<span class="kpi-leg"><span class="kpi-dot" style="background:#eab308"></span>Heizstab</span>
								</div>
								<div class="kpi-canvas-wrap"><canvas data-ref="kpiCanvasHours"></canvas></div>
							</div>
							<div class="kpi-chart-panel">
								<div class="kpi-panel-head">
									<span>Anzahl</span>
									<span class="kpi-leg"><span class="kpi-dot" style="background:#ec4899"></span>Starts</span>
									<span class="kpi-leg"><span class="kpi-dot" style="background:#10b981"></span>Abtauungen</span>
								</div>
								<div class="kpi-canvas-wrap"><canvas data-ref="kpiCanvasCounts"></canvas></div>
							</div>
							<div class="chart-tooltip" data-ref="kpiTooltip"></div>
						</div>
						<div class="table-wrap hidden" data-ref="kpiTableWrap"></div>
					</div>
				</div>
			</article>
		`;
		this.shadowRoot.appendChild(tpl.content.cloneNode(true));
	}

	_collectRefs() {
		super._collectRefs();
		const r = this._refs;
		this._legValEls = {};

		if (r.tsLegendTemp) {
			const head = document.createElement('strong');
			head.textContent = '°C';
			r.tsLegendTemp.appendChild(head);
			for (const s of TEMP_SERIES) {
				const btn = document.createElement('button');
				btn.type = 'button';
				btn.className = `ts-leg-btn${this._hiddenTempKeys.has(s.key) ? ' off' : ''}`;
				const left = document.createElement('span');
				const sw = document.createElement('span');
				sw.className = 'ts-swatch';
				sw.style.backgroundColor = s.color;
				left.appendChild(sw);
				left.appendChild(document.createTextNode(` ${s.label}`));
				const valEl = document.createElement('span');
				valEl.className = 'lux-tiny lux-muted lux-num';
				valEl.textContent = '\u2013';
				this._legValEls[s.key] = valEl;
				btn.appendChild(left);
				btn.appendChild(valEl);
				btn.addEventListener('click', () => {
					if (this._hiddenTempKeys.has(s.key)) {
						this._hiddenTempKeys.delete(s.key);
						btn.classList.remove('off');
					} else {
						this._hiddenTempKeys.add(s.key);
						btn.classList.add('off');
					}
					this._scheduleDraw();
				});
				r.tsLegendTemp.appendChild(btn);
			}
		}

		r.tabSwitchGroup?.addEventListener('click', ev => {
			const btn = ev.target?.closest?.('button[data-tab]');
			if (btn?.dataset.tab) {
				this._setActiveTab(btn.dataset.tab, true);
			}
		});
		r.btnJumpTs?.addEventListener('click', () => {
			this._tsHours = 48;
			this._setActiveTab('timeseries', true);
			void this._fetchTimeseries();
		});
		r.btnJumpKpis?.addEventListener('click', () => this._setActiveTab('kpis', true));

		r.trackSwitchGroup?.addEventListener('click', ev => {
			const btn = ev.target?.closest?.('.track-switch');
			const key = btn?.dataset.trackToggle;
			if (!key || !(key in this._visibleTracks)) {
				return;
			}
			const nextVal = !this._visibleTracks[key];
			if (!nextVal && Object.values(this._visibleTracks).filter(Boolean).length <= 1) {
				return;
			}
			this._visibleTracks[key] = nextVal;
			this._syncToolbarState();
			this._scheduleDraw();
		});

		r.viewModeGroup?.addEventListener('click', ev => {
			const btn = ev.target?.closest?.('button[data-view-mode]');
			if (btn?.dataset.viewMode && btn.dataset.viewMode !== this._viewMode) {
				this._viewMode = btn.dataset.viewMode;
				this._syncToolbarState();
				this._scheduleDraw();
			}
		});

		r.tsTfGroup?.addEventListener('click', ev => {
			const btn = ev.target?.closest?.('button[data-ts-hours]');
			const h = Number(btn?.dataset.tsHours);
			if (Number.isFinite(h) && h > 0 && h !== this._tsHours) {
				this._tsHours = h;
				this._syncToolbarState();
				void this._fetchTimeseries();
			}
		});

		r.kpiTfGroup?.addEventListener('click', ev => {
			const btn = ev.target?.closest?.('button[data-kpi-days]');
			const d = Number(btn?.dataset.kpiDays);
			if (Number.isFinite(d) && d > 0 && d !== this._kpiDays) {
				this._kpiDays = d;
				this._syncToolbarState();
				if (d > this._fetchedKpiSpanDays) {
					void this._fetchKpiHistory(d);
				} else {
					this._renderKpisView();
				}
			}
		});

		r.groupByGroup?.addEventListener('click', ev => {
			const btn = ev.target?.closest?.('button[data-group-by]');
			if (btn?.dataset.groupBy && btn.dataset.groupBy !== this._kpiGroupBy) {
				this._kpiGroupBy = btn.dataset.groupBy;
				this._syncToolbarState();
				this._renderKpisView();
			}
		});

		r.refreshBtn?.addEventListener('click', () => {
			this._historyEnabledCache.clear();
			void this._loadAllData(true);
		});

		r.tsChartWrap?.addEventListener('mousemove', ev => this._handleTsHover(ev));
		r.tsChartWrap?.addEventListener('mouseleave', () => {
			if (this._tsHoverX !== null) {
				this._tsHoverX = null;
				if (r.tsTooltip) {
					r.tsTooltip.style.display = 'none';
				}
				this._scheduleDraw();
			}
		});

		r.kpiChartWrap?.addEventListener('mousemove', ev => this._handleKpiHover(ev));
		r.kpiChartWrap?.addEventListener('mouseleave', () => {
			if (this._kpiHoverIdx !== null) {
				this._kpiHoverIdx = null;
				if (r.kpiTooltip) {
					r.kpiTooltip.style.display = 'none';
				}
				this._scheduleDraw();
			}
		});
	}

	_setActiveTab(tab, syncExternal = true) {
		this._activeTab = tab;
		const r = this._refs;
		for (const b of r.tabSwitchGroup?.querySelectorAll('button[data-tab]') || []) {
			b.setAttribute('aria-pressed', String(b.dataset.tab === tab));
		}
		r.viewOverview?.classList.toggle('hidden', tab !== 'overview');
		r.viewTimeseries?.classList.toggle('hidden', tab !== 'timeseries');
		r.viewKpis?.classList.toggle('hidden', tab !== 'kpis');
		if (syncExternal) {
			this._writeViewStateBack(tab);
		}
		this._syncToolbarState();
		this._scheduleDraw();
	}

	_syncToolbarState() {
		const r = this._refs;
		const isTs = this._activeTab === 'timeseries';
		const isKpi = this._activeTab === 'kpis';

		r.tsTfGroup?.classList.toggle('hidden', !isTs);
		r.trackSwitchGroup?.classList.toggle('hidden', !isTs);
		r.kpiTfGroup?.classList.toggle('hidden', !isKpi);
		r.groupByGroup?.classList.toggle('hidden', !isKpi);
		r.viewModeGroup?.classList.toggle('hidden', !isTs && !isKpi);

		for (const b of r.viewModeGroup?.querySelectorAll('button[data-view-mode]') || []) {
			b.setAttribute('aria-pressed', String(b.dataset.viewMode === this._viewMode));
		}
		for (const b of r.tsTfGroup?.querySelectorAll('button[data-ts-hours]') || []) {
			b.setAttribute('aria-pressed', String(Number(b.dataset.tsHours) === this._tsHours));
		}
		for (const b of r.kpiTfGroup?.querySelectorAll('button[data-kpi-days]') || []) {
			b.setAttribute('aria-pressed', String(Number(b.dataset.kpiDays) === this._kpiDays));
		}
		for (const b of r.groupByGroup?.querySelectorAll('button[data-group-by]') || []) {
			b.setAttribute('aria-pressed', String(b.dataset.groupBy === this._kpiGroupBy));
		}

		const freqAvail = this._isFreqAvailable();
		r.btnTrackFreq?.classList.toggle('hidden', !freqAvail);
		for (const b of r.trackSwitchGroup?.querySelectorAll('.track-switch') || []) {
			const key = b.dataset.trackToggle;
			if (key && key in this._visibleTracks) {
				b.classList.toggle('on', Boolean(this._visibleTracks[key]));
			}
		}

		if (isTs) {
			r.tsChartWrap?.classList.toggle('hidden', this._viewMode !== 'chart');
			r.tsTableWrap?.classList.toggle('hidden', this._viewMode !== 'table');
			r.tsRowTemp?.classList.toggle('hidden', !this._visibleTracks.temp);
			r.tsRowFreq?.classList.toggle('hidden', !freqAvail || !this._visibleTracks.freq);
			r.tsRowSig?.classList.toggle('hidden', !this._visibleTracks.sig);
		} else if (isKpi) {
			r.kpiChartWrap?.classList.toggle('hidden', this._viewMode !== 'chart');
			r.kpiTableWrap?.classList.toggle('hidden', this._viewMode !== 'table');
		}
	}

	_updateLegendLiveValues() {
		const isOffline = this._getBoolTriState('connected', { staleAfterSec: 0 }) === false;
		for (const s of TEMP_SERIES) {
			const el = this._legValEls[s.key];
			if (el) {
				const num = isOffline ? null : this._getConfirmedNum(s.key, { staleAfterSec: 0 });
				el.textContent = num !== null ? `${this._fmtDe(num, 1)}°` : '\u2013';
			}
		}
		if (this._refs.legFreqVal) {
			const f = isOffline ? null : this._getConfirmedNum('pumpFreq', { staleAfterSec: 0 });
			this._refs.legFreqVal.textContent = f !== null ? `${Math.round(f)} Hz` : '\u2013';
		}
	}

	_scheduleDraw() {
		if (this._rafId && typeof cancelAnimationFrame === 'function') {
			cancelAnimationFrame(this._rafId);
		}
		if (typeof requestAnimationFrame === 'function') {
			this._rafId = requestAnimationFrame(() => {
				this._rafId = null;
				if (!this._connected) {
					return;
				}
				if (this._activeTab === 'timeseries') {
					if (this._viewMode === 'table') {
						this._renderTimeseriesTable();
					} else {
						this._drawTimeseriesCharts();
					}
				} else if (this._activeTab === 'kpis') {
					this._renderKpisView();
				}
			});
		}
	}

	async _resolveAdapterContext(prefix, activeSocket) {
		let historyInstance = String(this._settings?.historyInstance || '').trim();
		let extElecOid = '';
		let extThermalOid = '';
		if (typeof activeSocket?.getObject === 'function') {
			try {
				const obj = await activeSocket.getObject(`system.adapter.${prefix}`);
				const n = obj?.native && typeof obj.native === 'object' ? obj.native : {};
				if (!historyInstance && n.history_auto_config && n.history_instance) {
					historyInstance = String(n.history_instance).trim();
				}
				if (n.cop_source_power === 'external' && n.cop_oid_power_total) {
					extElecOid = String(n.cop_oid_power_total).trim();
				}
				if (n.cop_source_thermal === 'external' && n.cop_oid_thermal_total) {
					extThermalOid = String(n.cop_oid_thermal_total).trim();
				}
			} catch {
				/* ignore */
			}
			if (!historyInstance) {
				try {
					const sysCfg = await activeSocket.getObject('system.config');
					if (sysCfg?.common?.defaultHistory) {
						historyInstance = String(sysCfg.common.defaultHistory).trim();
					}
				} catch {
					/* ignore */
				}
			}
		}
		return { historyInstance, extElecOid, extThermalOid };
	}

	async _isHistoryEnabled(stateId, historyInstance, activeSocket) {
		if (!stateId || !activeSocket || typeof activeSocket.getObject !== 'function') {
			return true;
		}
		const cacheKey = `${historyInstance || '*'}::${stateId}`;
		const cached = this._historyEnabledCache.get(cacheKey);
		if (cached && Date.now() - cached.ts < HISTORY_CACHE_TTL_MS) {
			return cached.enabled;
		}
		try {
			const obj = await activeSocket.getObject(stateId);
			const custom = obj?.common?.custom;
			let enabled = false;
			if (custom && typeof custom === 'object') {
				enabled = historyInstance
					? custom[historyInstance]?.enabled === true
					: Object.values(custom).some(entry => entry && entry.enabled === true);
			}
			this._historyEnabledCache.set(cacheKey, { enabled, ts: Date.now() });
			return enabled;
		} catch {
			return false;
		}
	}

	async _queryHistory(stateId, start, end, historyInstance, aggregate, count, activeSocket) {
		if (!stateId || !activeSocket || typeof activeSocket.getHistory !== 'function') {
			return [];
		}
		const isLogged = await this._isHistoryEnabled(stateId, historyInstance, activeSocket);
		if (!isLogged || this._socket !== activeSocket) {
			return [];
		}
		const opts = { start, end, aggregate: aggregate || 'onchange', from: false, ack: false, q: true };
		if (count && count > 0 && aggregate && aggregate !== 'onchange' && aggregate !== 'none') {
			opts.count = count;
		}
		if (historyInstance) {
			opts.instance = historyInstance;
		}
		try {
			const res = await activeSocket.getHistory(stateId, opts);
			if (this._socket !== activeSocket) {
				return [];
			}
			const list = Array.isArray(res) ? res : Array.isArray(res?.result) ? res.result : [];
			return list
				.filter(
					p =>
						p &&
						typeof p.ts === 'number' &&
						p.val !== null &&
						p.val !== undefined &&
						(typeof p.q !== 'number' || p.q < 0x40),
				)
				.sort((a, b) => a.ts - b.ts);
		} catch {
			return [];
		}
	}

	async _loadAllData(force = false) {
		const prefix = this._getInstancePrefix();
		const activeSocket = this._socket;
		if (!prefix || !activeSocket || !this._connected) {
			return;
		}
		const ctx = await this._resolveAdapterContext(prefix, activeSocket);
		if (!this._connected || this._socket !== activeSocket || this._getInstancePrefix() !== prefix) {
			return;
		}
		const changedTarget = prefix !== this._lastPrefix || ctx.historyInstance !== this._lastHistoryInst;
		if (!force && !changedTarget) {
			return;
		}
		if (changedTarget) {
			this._historyEnabledCache.clear();
			this._dailyBuckets = [];
			this._fetchedKpiSpanDays = 0;
		}
		this._lastPrefix = prefix;
		this._lastHistoryInst = ctx.historyInstance;

		const targetKpiDays = Math.max(30, this._kpiDays || 30);
		await Promise.all([this._fetchTimeseries(), this._fetchKpiHistory(targetKpiDays)]);
	}

	async _fetchTimeseries() {
		const prefix = this._getInstancePrefix();
		const activeSocket = this._socket;
		if (!prefix || !activeSocket || !this._connected) {
			return;
		}
		const seq = ++this._tsFetchSeq;
		const hours = this._tsHours || 48;
		const tf = TS_TIMEFRAMES.find(t => t.hours === hours) || TS_TIMEFRAMES[2];
		const end = Date.now();
		const start = end - hours * 3600000;
		const { historyInstance } = await this._resolveAdapterContext(prefix, activeSocket);
		if (
			!this._connected ||
			seq !== this._tsFetchSeq ||
			this._socket !== activeSocket ||
			this._getInstancePrefix() !== prefix
		) {
			return;
		}
		const queryFreq = (this._settings?.showFreqChart || 'auto') !== 'never';

		const results = await Promise.all([
			...TEMP_SERIES.map(s =>
				this._queryHistory(`${prefix}.${s.relId}`, start, end, historyInstance, tf.agg, tf.count, activeSocket),
			),
			queryFreq
				? this._queryHistory(
						`${prefix}.Information.12_SystemInfo.pump_frequency`,
						start,
						end,
						historyInstance,
						tf.agg,
						tf.count,
						activeSocket,
					)
				: Promise.resolve([]),
			this._queryHistory(
				`${prefix}.Information.03_Outputs.VD1out`,
				start,
				end,
				historyInstance,
				'onchange',
				0,
				activeSocket,
			),
			this._queryHistory(
				`${prefix}.Information.03_Outputs.AVout`,
				start,
				end,
				historyInstance,
				'onchange',
				0,
				activeSocket,
			),
			this._queryHistory(
				`${prefix}.Information.03_Outputs.HUPout`,
				start,
				end,
				historyInstance,
				'onchange',
				0,
				activeSocket,
			),
			this._queryHistory(
				`${prefix}.Information.03_Outputs.ZW1out`,
				start,
				end,
				historyInstance,
				'onchange',
				0,
				activeSocket,
			),
			this._queryHistory(
				`${prefix}.Information.08_OperatingState.WP_BZ_akt`,
				start,
				end,
				historyInstance,
				'onchange',
				0,
				activeSocket,
			),
		]);

		if (
			!this._connected ||
			seq !== this._tsFetchSeq ||
			this._socket !== activeSocket ||
			this._getInstancePrefix() !== prefix
		) {
			return;
		}

		const temps = {};
		for (let i = 0; i < TEMP_SERIES.length; i++) {
			temps[TEMP_SERIES[i].key] = results[i]
				.map(p => ({ ts: p.ts, val: this._toNum(p.val) }))
				.filter(p => p.val !== null);
		}
		const baseIdx = TEMP_SERIES.length;
		this._tsData = {
			temps,
			freq: results[baseIdx].map(p => ({ ts: p.ts, val: this._toNum(p.val) })).filter(p => p.val !== null),
			vd1: results[baseIdx + 1].map(p => ({ ts: p.ts, val: this._toBool(p.val) ? 1 : 0 })),
			av: results[baseIdx + 2].map(p => ({ ts: p.ts, val: this._toBool(p.val) ? 1 : 0 })),
			hup: results[baseIdx + 3].map(p => ({ ts: p.ts, val: this._toBool(p.val) ? 1 : 0 })),
			zw1: results[baseIdx + 4].map(p => ({ ts: p.ts, val: this._toBool(p.val) ? 1 : 0 })),
			mode: results[baseIdx + 5].map(p => ({ ts: p.ts, val: this._toNum(p.val) })).filter(p => p.val !== null),
		};
		this._tsRange = { start, end };
		this._syncToolbarState();
		if (this._activeTab === 'timeseries') {
			this._scheduleDraw();
		}
	}

	/**
	 * Teilt eine Laufzeitspanne DST-sicher über lokale Kalendertage auf (inkl. 25-h-Zeitumstellungstag).
	 *
	 * @param {Map<string, number>} map - Ziel-Map (YYYY-MM-DD -> Stunden).
	 * @param {number} segStart - Segmentbeginn in ms.
	 * @param {number} segEnd - Segmentende in ms.
	 * @param {number} clampStart - Untergrenze in ms.
	 * @param {number} clampEnd - Obergrenze in ms.
	 */
	_addDurationAcrossDays(map, segStart, segEnd, clampStart, clampEnd) {
		let cur = Math.max(segStart, clampStart);
		const lim = Math.min(segEnd, clampEnd);
		if (lim <= cur) {
			return;
		}
		while (cur < lim) {
			const dayStart = startOfLocalDay(cur);
			const nextMid = nextLocalMidnight(cur);
			const dayMaxH = Math.max(23, (nextMid - dayStart) / 3600000);
			const segTo = Math.min(lim, nextMid);
			const k = localDateKey(cur);
			map.set(k, Math.min(dayMaxH, (map.get(k) || 0) + (segTo - cur) / 3600000));
			cur = segTo;
		}
	}

	/**
	 * Rekonstruiert Laufzeiten und Ereignisse aus History-Wechseln.
	 * Fix W05: Modus 7 (Kühlen) wird getrennt in `coolHours` gezählt, nicht als Heizen!
	 *
	 * @param {Array<{ ts: number, val: unknown }>} vdPts - Verdichter-History.
	 * @param {Array<{ ts: number, val: unknown }>} modePts - Modus-History.
	 * @param {Array<{ ts: number, val: unknown }>} avPts - Abtauventil-History.
	 * @param {Array<{ ts: number, val: unknown }>} zwPts - Heizstab-History.
	 * @param {number} rangeStart - Fensterbeginn.
	 * @param {number} rangeEnd - Fensterende.
	 * @returns {Record<string, Map<string, number>>} Tageskarten je Betriebsart.
	 */
	_computeRuntimeAndEvents(vdPts, modePts, avPts, zwPts, rangeStart, rangeEnd) {
		const hzHours = new Map();
		const wwHours = new Map();
		const coolHours = new Map();
		const zweHours = new Map();
		const totalRunHours = new Map();
		const startEdges = new Map();
		const defrostEdges = new Map();

		const inRangeTs = [
			...vdPts.filter(p => p.ts >= rangeStart).map(p => p.ts),
			...modePts.filter(p => p.ts >= rangeStart).map(p => p.ts),
		];
		const effStart = inRangeTs.length > 0 ? Math.max(rangeStart, Math.min(...inRangeTs)) : rangeStart;

		const events = [];
		for (const p of vdPts) {
			events.push({ ts: p.ts, kind: 'vd', val: this._toBool(p.val) });
		}
		for (const p of modePts) {
			const m = this._toNum(p.val);
			if (m !== null) {
				events.push({ ts: p.ts, kind: 'mode', val: m });
			}
		}
		for (const p of zwPts) {
			events.push({ ts: p.ts, kind: 'zw', val: this._toBool(p.val) });
		}
		events.sort((a, b) => a.ts - b.ts);

		let vdOn = false;
		let zwOn = false;
		let curMode = null;
		let prevTs = null;
		let prevDefrostMode = false;

		const recordSegment = (segFrom, segTo) => {
			if (segTo <= segFrom) {
				return;
			}
			if (vdOn) {
				this._addDurationAcrossDays(totalRunHours, segFrom, segTo, effStart, rangeEnd);
				if (curMode === 1) {
					this._addDurationAcrossDays(wwHours, segFrom, segTo, effStart, rangeEnd);
				} else if (curMode === 7) {
					this._addDurationAcrossDays(coolHours, segFrom, segTo, effStart, rangeEnd);
				} else if (curMode === 6) {
					this._addDurationAcrossDays(zweHours, segFrom, segTo, effStart, rangeEnd);
				} else if (curMode === 0 || curMode === 2 || curMode === null) {
					this._addDurationAcrossDays(hzHours, segFrom, segTo, effStart, rangeEnd);
				}
			}
			if (zwOn && curMode !== 6) {
				this._addDurationAcrossDays(zweHours, segFrom, segTo, effStart, rangeEnd);
			}
		};

		for (const ev of events) {
			if (prevTs !== null && ev.ts > prevTs && ev.ts > effStart) {
				recordSegment(Math.max(prevTs, effStart), Math.min(ev.ts, rangeEnd));
			}
			if (ev.kind === 'vd') {
				if (ev.val && !vdOn && ev.ts >= effStart && ev.ts <= rangeEnd) {
					const k = localDateKey(ev.ts);
					startEdges.set(k, (startEdges.get(k) || 0) + 1);
				}
				vdOn = ev.val;
			} else if (ev.kind === 'mode') {
				const isDef = ev.val === 4;
				if (isDef && !prevDefrostMode && ev.ts >= effStart && ev.ts <= rangeEnd) {
					const k = localDateKey(ev.ts);
					defrostEdges.set(k, (defrostEdges.get(k) || 0) + 1);
				}
				prevDefrostMode = isDef;
				curMode = ev.val;
			} else if (ev.kind === 'zw') {
				zwOn = ev.val;
			}
			prevTs = ev.ts;
		}

		if (prevTs !== null && prevTs < rangeEnd) {
			recordSegment(Math.max(prevTs, effStart), Math.min(rangeEnd, prevTs + 6 * 3600000));
		}

		const avEdges = new Map();
		let prevAv = false;
		for (const p of avPts) {
			const on = this._toBool(p.val);
			if (on && !prevAv && p.ts >= effStart && p.ts <= rangeEnd) {
				const k = localDateKey(p.ts);
				avEdges.set(k, (avEdges.get(k) || 0) + 1);
			}
			prevAv = on;
		}
		return {
			hzHours,
			wwHours,
			coolHours,
			zweHours,
			totalRunHours,
			startEdges,
			finalDefrosts: avPts.length > 0 ? avEdges : defrostEdges,
		};
	}

	async _fetchKpiHistory(days) {
		const prefix = this._getInstancePrefix();
		const activeSocket = this._socket;
		if (!prefix || !activeSocket || !this._connected) {
			return;
		}
		const seq = ++this._kpiFetchSeq;
		const spanDays = Math.max(30, days);
		const end = Date.now();
		const start = startOfLocalDay(end - spanDays * 86400000);
		const { historyInstance, extElecOid, extThermalOid } = await this._resolveAdapterContext(prefix, activeSocket);
		if (
			!this._connected ||
			seq !== this._kpiFetchSeq ||
			this._socket !== activeSocket ||
			this._getInstancePrefix() !== prefix
		) {
			return;
		}
		const bucketCount = Math.min(1500, spanDays * 24);

		const [
			atPts,
			hVdPts,
			hHzPts,
			hWwPts,
			hZwePts,
			startsPts,
			thTotPts,
			thHzPts,
			thWwPts,
			elTotPts,
			extElPts,
			extThPts,
			avPts,
			vdPts,
			zwPts,
			modePts,
			fwPts,
		] = await Promise.all([
			this._queryHistory(
				`${prefix}.Information.01_Temperatures.temperature_outside`,
				start,
				end,
				historyInstance,
				'minmax',
				bucketCount,
				activeSocket,
			),
			this._queryHistory(
				`${prefix}.Information.05_OperatingHours.hours_compressor1`,
				start,
				end,
				historyInstance,
				'minmax',
				bucketCount,
				activeSocket,
			),
			this._queryHistory(
				`${prefix}.Information.05_OperatingHours.hours_heating`,
				start,
				end,
				historyInstance,
				'minmax',
				bucketCount,
				activeSocket,
			),
			this._queryHistory(
				`${prefix}.Information.05_OperatingHours.hours_warmwater`,
				start,
				end,
				historyInstance,
				'minmax',
				bucketCount,
				activeSocket,
			),
			this._queryHistory(
				`${prefix}.Information.05_OperatingHours.hours_2nd_heat_source1`,
				start,
				end,
				historyInstance,
				'minmax',
				bucketCount,
				activeSocket,
			),
			this._queryHistory(
				`${prefix}.Information.05_OperatingHours.starts_compressor1`,
				start,
				end,
				historyInstance,
				'minmax',
				bucketCount,
				activeSocket,
			),
			this._queryHistory(
				`${prefix}.Information.09_ThermalEnergy.thermalenergy_total`,
				start,
				end,
				historyInstance,
				'minmax',
				bucketCount,
				activeSocket,
			),
			this._queryHistory(
				`${prefix}.Information.09_ThermalEnergy.thermalenergy_heating`,
				start,
				end,
				historyInstance,
				'minmax',
				bucketCount,
				activeSocket,
			),
			this._queryHistory(
				`${prefix}.Information.09_ThermalEnergy.thermalenergy_warmwater`,
				start,
				end,
				historyInstance,
				'minmax',
				bucketCount,
				activeSocket,
			),
			this._queryHistory(
				`${prefix}.Information.10_Energy.energy_total`,
				start,
				end,
				historyInstance,
				'minmax',
				bucketCount,
				activeSocket,
			),
			this._queryHistory(extElecOid, start, end, historyInstance, 'minmax', bucketCount, activeSocket),
			this._queryHistory(extThermalOid, start, end, historyInstance, 'minmax', bucketCount, activeSocket),
			this._queryHistory(
				`${prefix}.Information.03_Outputs.AVout`,
				start,
				end,
				historyInstance,
				'onchange',
				0,
				activeSocket,
			),
			this._queryHistory(
				`${prefix}.Information.03_Outputs.VD1out`,
				start,
				end,
				historyInstance,
				'onchange',
				0,
				activeSocket,
			),
			this._queryHistory(
				`${prefix}.Information.03_Outputs.ZW1out`,
				start,
				end,
				historyInstance,
				'onchange',
				0,
				activeSocket,
			),
			this._queryHistory(
				`${prefix}.Information.08_OperatingState.WP_BZ_akt`,
				start,
				end,
				historyInstance,
				'onchange',
				0,
				activeSocket,
			),
			this._queryHistory(
				`${prefix}.Information.12_SystemInfo.firmware`,
				start,
				end,
				historyInstance,
				'onchange',
				0,
				activeSocket,
			),
		]);

		if (
			!this._connected ||
			seq !== this._kpiFetchSeq ||
			this._socket !== activeSocket ||
			this._getInstancePrefix() !== prefix
		) {
			return;
		}

		const dayMap = new Map();
		for (let i = spanDays - 1; i >= 0; i--) {
			const dayTs = startOfLocalDay(end - i * 86400000);
			const key = localDateKey(dayTs);
			dayMap.set(key, {
				key,
				ts: dayTs,
				hasData: false,
				atSum: 0,
				atCount: 0,
				atMin: Infinity,
				atMax: -Infinity,
				runH: 0,
				hzH: 0,
				wwH: 0,
				coolH: 0,
				zweH: 0,
				starts: 0,
				defrosts: 0,
				heatMinKwh: 0,
				heatMaxKwh: 0,
				elecKwh: 0,
			});
		}

		let firstTs = Infinity;
		let lastTs = 0;
		const totalSamples = atPts.length + vdPts.length + modePts.length + hVdPts.length;
		for (const p of atPts) {
			const n = this._toNum(p.val);
			if (n === null || p.ts < start) {
				continue;
			}
			if (p.ts < firstTs) {
				firstTs = p.ts;
			}
			if (p.ts > lastTs) {
				lastTs = p.ts;
			}
			const b = dayMap.get(localDateKey(p.ts));
			if (b) {
				b.hasData = true;
				b.atSum += n;
				b.atCount += 1;
				if (n < b.atMin) {
					b.atMin = n;
				}
				if (n > b.atMax) {
					b.atMax = n;
				}
			}
		}

		const calcDailyCounterDeltas = (pts, liveVal, maxDailyVal = 500) => {
			const combined = pts
				.filter(p => p.ts >= start - 86400000)
				.map(p => ({ ts: p.ts, val: this._toNum(p.val) }))
				.filter(p => p.val !== null && p.val >= 0);
			if (combined.length === 0) {
				return new Map();
			}
			const liveNum = this._toNum(liveVal);
			if (liveNum !== null && liveNum >= 0) {
				combined.push({ ts: end, val: liveNum });
			}
			const perDayStats = new Map();
			for (const p of combined) {
				const k = localDateKey(p.ts);
				const cur = perDayStats.get(k);
				if (!cur) {
					perDayStats.set(k, { min: p.val, max: p.val, last: p.val });
				} else {
					if (p.val < cur.min) {
						cur.min = p.val;
					}
					if (p.val > cur.max) {
						cur.max = p.val;
					}
					cur.last = p.val;
				}
			}
			const deltas = new Map();
			let prevLast = null;
			for (const k of Array.from(perDayStats.keys()).sort()) {
				const st = perDayStats.get(k);
				const base = prevLast !== null && prevLast <= st.max ? prevLast : st.min;
				const d = Math.max(0, st.max - base);
				if (d <= maxDailyVal) {
					deltas.set(k, d);
				}
				prevLast = st.last;
			}
			return deltas;
		};

		const dRun = calcDailyCounterDeltas(hVdPts, this._getConfirmedNum('hoursVd1', { staleAfterSec: 0 }), 25);
		const dHz = calcDailyCounterDeltas(hHzPts, this._getConfirmedNum('hoursHz', { staleAfterSec: 0 }), 25);
		const dWw = calcDailyCounterDeltas(hWwPts, this._getConfirmedNum('hoursWw', { staleAfterSec: 0 }), 25);
		const dZwe = calcDailyCounterDeltas(hZwePts, this._getConfirmedNum('hoursZwe', { staleAfterSec: 0 }), 25);
		const dStarts = calcDailyCounterDeltas(
			startsPts,
			this._getConfirmedNum('startsVd1', { staleAfterSec: 0 }),
			200,
		);
		const dThTot = calcDailyCounterDeltas(
			thTotPts,
			this._getConfirmedNum('thermalTotal', { staleAfterSec: 0 }),
			600,
		);
		const dThHz = calcDailyCounterDeltas(thHzPts, this._getConfirmedNum('thermalHz', { staleAfterSec: 0 }), 600);
		const dThWw = calcDailyCounterDeltas(thWwPts, this._getConfirmedNum('thermalWw', { staleAfterSec: 0 }), 600);
		const dElTot = calcDailyCounterDeltas(
			elTotPts,
			this._getConfirmedNum('energyTotal', { staleAfterSec: 0 }),
			250,
		);
		const dExtEl = calcDailyCounterDeltas(extElPts, null, 250);
		const dExtTh = calcDailyCounterDeltas(extThPts, null, 600);

		const rt = this._computeRuntimeAndEvents(vdPts, modePts, avPts, zwPts, start, end);
		this._kpiOriginLabel =
			dRun.size > 0 ? 'Zählerdelta' : rt.totalRunHours.size > 0 ? 'Ereignisrekonstruktion' : 'Keine Historie';

		for (const [k, b] of dayMap.entries()) {
			const dayMaxH = Math.max(23, (nextLocalMidnight(b.ts) - b.ts) / 3600000);
			const rtTotal = rt.totalRunHours.get(k) ?? 0;
			const rtHz = rt.hzHours.get(k) ?? 0;
			const rtWw = rt.wwHours.get(k) ?? 0;
			const rtCool = rt.coolHours.get(k) ?? 0;
			const rtZwe = rt.zweHours.get(k) ?? 0;

			const runH = Math.min(dayMaxH, dRun.get(k) ?? rtTotal);
			let hzH = dHz.get(k) ?? rtHz;
			let wwH = dWw.get(k) ?? rtWw;
			const coolH = Math.min(dayMaxH, rtCool);
			const zweH = Math.min(dayMaxH, dZwe.get(k) ?? rtZwe);

			if (hzH === 0 && wwH === 0 && coolH === 0 && runH > 0) {
				hzH = runH;
			} else if (hzH + wwH + coolH > 0 && runH > 0 && Math.abs(hzH + wwH + coolH - runH) > 0.1) {
				const scale = runH / (hzH + wwH + coolH);
				hzH *= scale;
				wwH *= scale;
			}

			b.runH = Math.min(dayMaxH, runH);
			b.hzH = Math.min(dayMaxH, hzH);
			b.wwH = Math.min(Math.max(0, dayMaxH - b.hzH), wwH);
			b.coolH = coolH;
			b.zweH = zweH;
			b.starts = Math.round(dStarts.get(k) ?? rt.startEdges.get(k) ?? 0);
			b.defrosts = rt.finalDefrosts.get(k) || 0;

			const thA = dExtTh.get(k) ?? dThTot.get(k) ?? 0;
			const thB = (dThHz.get(k) ?? 0) + (dThWw.get(k) ?? 0);
			b.heatMinKwh = thA > 0 && thB > 0 ? Math.min(thA, thB) : Math.max(thA, thB);
			b.heatMaxKwh = thA > 0 && thB > 0 ? Math.max(thA, thB) : b.heatMinKwh;
			b.elecKwh = dExtEl.get(k) ?? dElTot.get(k) ?? 0;

			if (b.runH > 0 || b.coolH > 0 || b.starts > 0 || b.defrosts > 0 || b.heatMinKwh > 0 || b.elecKwh > 0) {
				b.hasData = true;
			}
		}

		this._dailyBuckets = Array.from(dayMap.values());
		this._fetchedKpiSpanDays = spanDays;

		const fwChanges = [];
		for (const p of fwPts) {
			const label = String(p.val || '').trim();
			if (label && (fwChanges.length === 0 || fwChanges[fwChanges.length - 1].version !== label)) {
				fwChanges.push({ ts: p.ts, version: label });
			}
		}
		const curFw = String(this._getStateMeta('firmware', { staleAfterSec: 0 }).confirmedVal || '').trim();
		if (fwChanges.length === 0 && curFw) {
			fwChanges.push({ ts: start, version: curFw });
		}
		this._fwTimeline = fwChanges;
		this._dataSpanInfo = {
			firstTs: Number.isFinite(firstTs) ? firstTs : start,
			lastTs: lastTs > 0 ? lastTs : end,
			totalSamples,
		};

		const activeDays = this._dailyBuckets.filter(b => b.hasData).length;
		if (this._refs.coverageBadgeWrap) {
			this._refs.coverageBadgeWrap.innerHTML =
				activeDays === 0
					? luxBadge('missing', 'Keine Historie')
					: luxBadge('confirmed', `${activeDays}/${this._dailyBuckets.length} T · ${this._kpiOriginLabel}`);
		}

		this._renderOverviewView();
		if (this._activeTab === 'kpis') {
			this._renderKpisView();
		}
	}

	_renderSparkBars(svgEl, values, colorLight, colorDark, splitLast = 7) {
		if (!svgEl) {
			return;
		}
		const n = values.length;
		if (n === 0 || values.every(v => v <= 0)) {
			svgEl.replaceChildren();
			return;
		}
		const maxV = Math.max(0.001, ...values);
		const w = 210;
		const h = 28;
		const gap = 1.5;
		const barW = Math.max(2, (w - gap * (n - 1)) / n);
		const ns = 'http://www.w3.org/2000/svg';
		const frag = document.createDocumentFragment();
		for (let i = 0; i < n; i++) {
			const v = Math.max(0, values[i]);
			const bh = v > 0 ? Math.max(2, (v / maxV) * (h - 3)) : 0;
			if (bh <= 0) {
				continue;
			}
			const rect = document.createElementNS(ns, 'rect');
			rect.setAttribute('x', (i * (barW + gap)).toFixed(1));
			rect.setAttribute('y', (h - bh).toFixed(1));
			rect.setAttribute('width', barW.toFixed(1));
			rect.setAttribute('height', bh.toFixed(1));
			rect.setAttribute('rx', '1');
			rect.setAttribute('fill', i >= n - splitLast ? colorDark : colorLight);
			frag.appendChild(rect);
		}
		svgEl.replaceChildren(frag);
	}

	_renderSparkLine(svgEl, values, colorLight, colorDark) {
		if (!svgEl) {
			return;
		}
		const valid = values.map((v, idx) => ({ idx, v })).filter(p => p.v !== null && Number.isFinite(p.v));
		if (valid.length < 2) {
			svgEl.replaceChildren();
			return;
		}
		const minV = Math.min(...valid.map(p => p.v));
		const maxV = Math.max(...valid.map(p => p.v));
		const span = Math.max(0.5, maxV - minV);
		const w = 210;
		const h = 28;
		const n = Math.max(2, values.length);
		const pts = valid
			.map(p => `${((p.idx / (n - 1)) * w).toFixed(1)},${(h - 3 - ((p.v - minV) / span) * (h - 6)).toFixed(1)}`)
			.join(' ');
		const ns = 'http://www.w3.org/2000/svg';
		const pl = document.createElementNS(ns, 'polyline');
		pl.setAttribute('points', pts);
		pl.setAttribute('fill', 'none');
		pl.setAttribute('stroke', colorDark || colorLight);
		pl.setAttribute('stroke-width', '2');
		svgEl.replaceChildren(pl);
	}

	_summarizeBuckets(buckets) {
		let hasAny = false;
		let runH = 0;
		let hzH = 0;
		let wwH = 0;
		let coolH = 0;
		let zweH = 0;
		let starts = 0;
		let defrosts = 0;
		let heatMin = 0;
		let heatMax = 0;
		let elec = 0;
		let atSum = 0;
		let atCnt = 0;

		for (const b of buckets) {
			if (b.hasData) {
				hasAny = true;
			}
			runH += b.runH;
			hzH += b.hzH;
			wwH += b.wwH;
			coolH += b.coolH || 0;
			zweH += b.zweH;
			starts += b.starts;
			defrosts += b.defrosts;
			heatMin += b.heatMinKwh;
			heatMax += b.heatMaxKwh;
			elec += b.elecKwh;
			if (b.atCount > 0) {
				atSum += b.atSum / b.atCount;
				atCnt += 1;
			}
		}
		return {
			hasAny,
			runH,
			hzH,
			wwH,
			coolH,
			zweH,
			starts,
			defrosts,
			heatMin,
			heatMax,
			elec,
			copMin: elec > 0.5 ? heatMin / elec : null,
			copMax: elec > 0.5 ? heatMax / elec : null,
			atAvg: atCnt > 0 ? atSum / atCnt : null,
		};
	}

	_renderOverviewView() {
		const r = this._refs;
		const isOffline = this._getBoolTriState('connected', { staleAfterSec: 0 }) === false;

		if (r.ovLastTs) {
			const dt = isOffline
				? ''
				: String(this._getStateMeta('deviceTime', { staleAfterSec: 0 }).confirmedVal || '').trim();
			r.ovLastTs.textContent = isOffline ? 'Offline' : dt || '\u2013';
		}
		if (r.ovOutTemp) {
			r.ovOutTemp.textContent = this._fmtDe(
				isOffline ? null : this._getConfirmedNum('outsideTemp', { staleAfterSec: 0 }),
				1,
				'°C',
			);
		}
		if (r.ovSupTemp) {
			r.ovSupTemp.textContent = this._fmtDe(
				isOffline ? null : this._getConfirmedNum('supplyTemp', { staleAfterSec: 0 }),
				1,
				'°C',
			);
		}
		if (r.ovRetTemp) {
			r.ovRetTemp.textContent = this._fmtDe(
				isOffline ? null : this._getConfirmedNum('returnTemp', { staleAfterSec: 0 }),
				1,
				'°C',
			);
		}
		if (r.ovDhwTemp) {
			r.ovDhwTemp.textContent = this._fmtDe(
				isOffline ? null : this._getConfirmedNum('wwTemp', { staleAfterSec: 0 }),
				1,
				'°C',
			);
		}

		const vd1 = isOffline ? null : this._getBoolTriState('vd1', { staleAfterSec: 0 });
		const modeCode = isOffline ? null : this._getConfirmedNum('modeCode', { staleAfterSec: 0 });
		const modeMeta = modeCode !== null && MODE_META[modeCode] ? MODE_META[modeCode] : null;
		if (r.ovStatusBadges) {
			const vdBadge = isOffline
				? luxBadge('missing', 'Offline')
				: vd1 === true
					? luxBadge('confirmed', 'Verdichter läuft')
					: vd1 === false
						? luxBadge('missing', 'Verdichter aus')
						: luxBadge('missing', 'VD unbekannt');
			const modeBadge = modeMeta ? luxBadge('info', modeMeta.label) : luxBadge('missing', 'Modus \u2013');
			r.ovStatusBadges.innerHTML = `${vdBadge}${modeBadge}`;
		}

		const last30 = this._dailyBuckets.slice(-30);
		const last7 = last30.slice(-7);
		const s7 = this._summarizeBuckets(last7);
		const s30 = this._summarizeBuckets(last30);

		// W06: Keine erfundenen Nullkennzahlen, wenn keine History vorliegt
		const valOrDash = (hasData, formatted) => (hasData ? formatted : '\u2013');

		if (r.ovRun7) {
			r.ovRun7.textContent = valOrDash(s7.hasAny, `${Math.round(s7.runH)} h`);
		}
		if (r.ovRun7Sub) {
			r.ovRun7Sub.textContent = s7.hasAny
				? `WW ${this._fmtDe(s7.wwH, 1, 'h')}${s7.coolH > 0 ? ` · KL ${this._fmtDe(s7.coolH, 1, 'h')}` : ''}`
				: '';
		}
		if (r.ovRun30) {
			r.ovRun30.textContent = valOrDash(s30.hasAny, `${Math.round(s30.runH)} h`);
		}
		if (r.ovRun30Sub) {
			r.ovRun30Sub.textContent = s30.hasAny
				? `WW ${this._fmtDe(s30.wwH, 1, 'h')}${s30.coolH > 0 ? ` · KL ${this._fmtDe(s30.coolH, 1, 'h')}` : ''}`
				: '';
		}
		this._renderSparkBars(
			r.sparkRun,
			last30.map(b => b.runH),
			'#93c5fd',
			'#2563eb',
		);

		if (r.ovStarts7) {
			r.ovStarts7.textContent = valOrDash(s7.hasAny, String(s7.starts));
		}
		if (r.ovStarts30) {
			r.ovStarts30.textContent = valOrDash(s30.hasAny, String(s30.starts));
		}
		this._renderSparkBars(
			r.sparkStarts,
			last30.map(b => b.starts),
			'#f9a8d4',
			'#db2777',
		);

		if (r.ovDef7) {
			r.ovDef7.textContent = valOrDash(s7.hasAny, String(s7.defrosts));
		}
		if (r.ovDef30) {
			r.ovDef30.textContent = valOrDash(s30.hasAny, String(s30.defrosts));
		}
		this._renderSparkBars(
			r.sparkDef,
			last30.map(b => b.defrosts),
			'#6ee7b7',
			'#059669',
		);

		if (r.ovZwe7) {
			r.ovZwe7.textContent = valOrDash(s7.hasAny, this._fmtDe(s7.zweH, 1, 'h'));
		}
		if (r.ovZwe30) {
			r.ovZwe30.textContent = valOrDash(s30.hasAny, this._fmtDe(s30.zweH, 1, 'h'));
		}
		this._renderSparkBars(
			r.sparkZwe,
			last30.map(b => b.zweH),
			'#fde68a',
			'#d97706',
		);

		if (r.ovHeat7) {
			r.ovHeat7.textContent = s7.heatMin > 0 ? `${Math.round(s7.heatMin)} kWh` : '\u2013';
		}
		if (r.ovHeat30) {
			r.ovHeat30.textContent = s30.heatMin > 0 ? `${Math.round(s30.heatMin)} kWh` : '\u2013';
		}
		this._renderSparkBars(
			r.sparkHeat,
			last30.map(b => b.heatMinKwh),
			'#86efac',
			'#15803d',
		);

		if (r.ovElec7) {
			r.ovElec7.textContent = s7.elec > 0 ? `${Math.round(s7.elec)} kWh` : '\u2013';
		}
		if (r.ovElec30) {
			r.ovElec30.textContent = s30.elec > 0 ? `${Math.round(s30.elec)} kWh` : '\u2013';
		}
		this._renderSparkBars(
			r.sparkElec,
			last30.map(b => b.elecKwh),
			'#a5b4fc',
			'#4f46e5',
		);

		const cop7Val = s7.copMin ?? (s7.hasAny ? this._getConfirmedNum('cop7d', { staleAfterSec: 0 }) : null);
		const cop30Val = s30.copMin ?? (s30.hasAny ? this._getConfirmedNum('copMonth', { staleAfterSec: 0 }) : null);
		if (r.ovCop7) {
			r.ovCop7.textContent = this._fmtDe(cop7Val, 2);
		}
		if (r.ovCop30) {
			r.ovCop30.textContent = this._fmtDe(cop30Val, 2);
		}
		this._renderSparkLine(
			r.sparkCop,
			last30.map(b => (b.elecKwh > 0.2 ? b.heatMinKwh / b.elecKwh : null)),
			'#86efac',
			'#15803d',
		);

		if (r.ovAt7) {
			r.ovAt7.textContent = this._fmtDe(s7.atAvg, 1, '°C');
		}
		if (r.ovAt30) {
			r.ovAt30.textContent = this._fmtDe(s30.atAvg, 1, '°C');
		}
		this._renderSparkLine(
			r.sparkAt,
			last30.map(b => (b.atCount > 0 ? b.atSum / b.atCount : null)),
			'#94a3b8',
			this._isDarkVisual() ? '#f1f5f9' : '#192b44',
		);

		if (r.ovStockMeta) {
			if (this._dataSpanInfo.totalSamples > 0) {
				r.ovStockMeta.textContent = `${new Date(this._dataSpanInfo.firstTs).toLocaleDateString('de-DE')} bis ${new Date(this._dataSpanInfo.lastTs).toLocaleDateString('de-DE')} · ${this._dataSpanInfo.totalSamples.toLocaleString('de-DE')} Samples`;
			} else {
				r.ovStockMeta.textContent = 'Keine History-Samples im Zeitraum';
			}
		}
		if (r.ovFwTrack) {
			const frag = document.createDocumentFragment();
			const list =
				this._fwTimeline.length > 0 ? this._fwTimeline : [{ ts: 0, version: 'Keine Firmware-Historie' }];
			const spanTotal = Math.max(1, this._dataSpanInfo.lastTs - this._dataSpanInfo.firstTs);
			for (let i = 0; i < list.length; i++) {
				const cur = list[i];
				const nextTs = i + 1 < list.length ? list[i + 1].ts : this._dataSpanInfo.lastTs;
				const pct =
					list.length === 1
						? 100
						: Math.max(14, ((nextTs - Math.max(cur.ts, this._dataSpanInfo.firstTs)) / spanTotal) * 100);
				const seg = document.createElement('div');
				seg.className = 'fw-seg';
				seg.style.width = `${pct.toFixed(1)}%`;
				seg.style.backgroundColor = FW_PALETTE[i % FW_PALETTE.length];
				seg.textContent = cur.version;
				frag.appendChild(seg);
			}
			r.ovFwTrack.replaceChildren(frag);
		}
		if (r.ovGapInfo) {
			const activeDays = last30.filter(b => b.hasData).length;
			r.ovGapInfo.textContent =
				last30.length > 0
					? `${activeDays} von ${last30.length} Tagen mit History-Daten erfasst · Quelle: ${this._kpiOriginLabel || 'unbekannt'}`
					: 'Noch keine History-Daten geladen';
		}
	}

	_prepCanvas(canvas) {
		if (!canvas || !canvas.parentElement) {
			return null;
		}
		const w = canvas.parentElement.clientWidth;
		const h = canvas.parentElement.clientHeight;
		if (w < 30 || h < 30) {
			return null;
		}
		const dpr = Math.min(globalThis.devicePixelRatio || 1, 2);
		canvas.width = Math.round(w * dpr);
		canvas.height = Math.round(h * dpr);
		const ctx = canvas.getContext('2d');
		if (!ctx) {
			return null;
		}
		ctx.scale(dpr, dpr);
		ctx.clearRect(0, 0, w, h);
		return { ctx, w, h };
	}

	_buildIntervals(pts, liveVal, start, end) {
		if (!pts || pts.length === 0) {
			return [];
		}
		const list = pts.map(p => ({ ts: p.ts, val: p.val }));
		if (liveVal !== null && liveVal !== undefined) {
			const last = list[list.length - 1];
			if (!last || last.val !== liveVal) {
				list.push({ ts: end, val: liveVal });
			}
		}
		let cur = null;
		let idx = 0;
		for (let i = 0; i < list.length; i++) {
			if (list[i].ts <= start) {
				cur = list[i].val;
				idx = i + 1;
			} else {
				break;
			}
		}
		const out = [];
		let cursor = cur !== null ? start : (list[idx]?.ts ?? end);
		if (cur === null && idx < list.length) {
			cur = list[idx].val;
			idx++;
		}
		for (let i = idx; i < list.length; i++) {
			const p = list[i];
			if (p.ts > end) {
				break;
			}
			if (p.ts > cursor && cur !== null) {
				out.push({ start: cursor, end: p.ts, val: cur });
				cursor = p.ts;
			}
			cur = p.val;
		}
		if (cursor < end && cur !== null) {
			out.push({ start: cursor, end, val: cur });
		}
		return out;
	}

	_drawTimeAxis(ctx, padL, plotW, topY, start, end, isDark) {
		const span = end - start;
		const ticks = Math.max(3, Math.floor(plotW / 100));
		const stepsMin = [15, 30, 60, 120, 240, 360, 720, 1440, 2880, 4320];
		const stepMs = (stepsMin.find(m => m >= span / 60000 / ticks) || 4320) * 60000;
		const first = Math.ceil(start / stepMs) * stepMs;
		ctx.textAlign = 'center';
		ctx.textBaseline = 'top';
		for (let ts = first; ts <= end; ts += stepMs) {
			const x = padL + ((ts - start) / span) * plotW;
			if (x < padL + 16 || x > padL + plotW - 16) {
				continue;
			}
			const d = new Date(ts);
			const midnight = d.getHours() === 0 && d.getMinutes() === 0;
			const lbl =
				this._tsHours >= 168 || midnight
					? `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.`
					: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
			ctx.fillStyle = midnight ? (isDark ? '#e8eff8' : '#192b44') : isDark ? '#a2b1c6' : '#65758a';
			ctx.font = midnight ? '600 10.5px sans-serif' : '10.5px sans-serif';
			ctx.fillText(lbl, x, topY);
		}
	}

	_drawTimeseriesCharts() {
		const r = this._refs;
		const { start, end } = this._tsRange;
		if (!end || end <= start) {
			return;
		}
		const isDark = this._isDarkVisual();
		const gridCol = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(25,43,68,0.08)';
		const axisCol = isDark ? '#a2b1c6' : '#65758a';
		const padL = 36;
		const padR = 16;
		const span = end - start;

		if (this._visibleTracks.temp) {
			const cTemp = this._prepCanvas(r.tsCanvasTemp);
			if (cTemp) {
				const { ctx, w, h } = cTemp;
				const padT = 20;
				const padB = 22;
				const plotW = w - padL - padR;
				const plotH = h - padT - padB;
				const xFor = ts => padL + ((ts - start) / span) * plotW;
				let minV = Infinity;
				let maxV = -Infinity;
				for (const s of TEMP_SERIES) {
					if (this._hiddenTempKeys.has(s.key)) {
						continue;
					}
					for (const p of this._tsData.temps[s.key] || []) {
						if (p.val < minV) {
							minV = p.val;
						}
						if (p.val > maxV) {
							maxV = p.val;
						}
					}
				}
				if (!Number.isFinite(minV)) {
					minV = 0;
					maxV = 60;
				}
				const yStep = Math.max(10, maxV - minV) > 48 ? 20 : Math.max(10, maxV - minV) > 22 ? 10 : 5;
				const yMin = Math.floor((minV - 1) / yStep) * yStep;
				const yMax = Math.ceil((maxV + 1) / yStep) * yStep;
				const yFor = v => padT + plotH - ((v - yMin) / Math.max(1, yMax - yMin)) * plotH;

				ctx.fillStyle = axisCol;
				ctx.font = '10px sans-serif';
				ctx.textAlign = 'right';
				ctx.textBaseline = 'middle';
				ctx.strokeStyle = gridCol;
				for (let v = yMin; v <= yMax; v += yStep) {
					const y = Math.round(yFor(v)) + 0.5;
					ctx.beginPath();
					ctx.moveTo(padL, y);
					ctx.lineTo(padL + plotW, y);
					ctx.stroke();
					ctx.fillText(String(v), padL - 7, y);
				}
				this._drawTimeAxis(ctx, padL, plotW, padT + plotH + 5, start, end, isDark);

				ctx.save();
				ctx.beginPath();
				ctx.rect(padL, padT - 2, plotW, plotH + 4);
				ctx.clip();
				for (const s of TEMP_SERIES) {
					if (this._hiddenTempKeys.has(s.key)) {
						continue;
					}
					const pts = this._tsData.temps[s.key] || [];
					if (pts.length === 0) {
						continue;
					}
					ctx.beginPath();
					ctx.strokeStyle = s.color;
					ctx.lineWidth = s.width;
					ctx.setLineDash(s.dashed ? [4, 4] : []);
					ctx.moveTo(xFor(pts[0].ts), yFor(pts[0].val));
					for (let i = 1; i < pts.length; i++) {
						ctx.lineTo(xFor(pts[i].ts), yFor(pts[i].val));
					}
					ctx.stroke();
					ctx.setLineDash([]);
				}
				if (this._tsHoverX !== null) {
					ctx.strokeStyle = axisCol;
					ctx.setLineDash([3, 3]);
					ctx.beginPath();
					ctx.moveTo(this._tsHoverX + 0.5, padT);
					ctx.lineTo(this._tsHoverX + 0.5, padT + plotH);
					ctx.stroke();
					ctx.setLineDash([]);
				}
				ctx.restore();
			}
		}

		if (this._isFreqAvailable() && this._visibleTracks.freq) {
			const cFreq = this._prepCanvas(r.tsCanvasFreq);
			if (cFreq) {
				const { ctx, w, h } = cFreq;
				const padT = 18;
				const padB = 22;
				const plotW = w - padL - padR;
				const plotH = h - padT - padB;
				const xFor = ts => padL + ((ts - start) / span) * plotW;
				const yMax = Math.ceil(Math.max(60, ...this._tsData.freq.map(p => p.val)) / 20) * 20;
				const yFor = v => padT + plotH - (Math.max(0, v) / yMax) * plotH;
				ctx.fillStyle = axisCol;
				ctx.strokeStyle = gridCol;
				ctx.font = '10px sans-serif';
				ctx.textAlign = 'right';
				ctx.textBaseline = 'middle';
				for (let v = 0; v <= yMax; v += 20) {
					const y = Math.round(yFor(v)) + 0.5;
					ctx.beginPath();
					ctx.moveTo(padL, y);
					ctx.lineTo(padL + plotW, y);
					ctx.stroke();
					ctx.fillText(String(v), padL - 7, y);
				}
				this._drawTimeAxis(ctx, padL, plotW, padT + plotH + 5, start, end, isDark);
				const pts = this._tsData.freq;
				if (pts.length > 0) {
					ctx.beginPath();
					ctx.strokeStyle = '#3b82f6';
					ctx.lineWidth = 1.8;
					ctx.moveTo(xFor(pts[0].ts), yFor(pts[0].val));
					for (let i = 1; i < pts.length; i++) {
						ctx.lineTo(xFor(pts[i].ts), yFor(pts[i].val));
					}
					ctx.stroke();
				}
			}
		}

		if (this._visibleTracks.sig) {
			const cSig = this._prepCanvas(r.tsCanvasSig);
			if (cSig) {
				const { ctx, w } = cSig;
				const plotW = w - padL - padR;
				const xFor = ts => padL + ((ts - start) / span) * plotW;
				const totalBarsH = SIGNAL_ROWS.length * SIG_BAR_H + (SIGNAL_ROWS.length - 1) * SIG_ROW_GAP;
				const trackBg = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(25,43,68,0.06)';
				this._drawTimeAxis(ctx, padL, plotW, SIG_PAD_TOP + totalBarsH + 6, start, end, isDark);

				const rowData = [
					{
						pts: this._tsData.vd1,
						live: this._getBoolTriState('vd1', { staleAfterSec: 0 }) === true ? 1 : null,
					},
					{
						pts: this._tsData.av,
						live: this._getBoolTriState('av', { staleAfterSec: 0 }) === true ? 1 : null,
					},
					{
						pts: this._tsData.hup,
						live: this._getBoolTriState('hup', { staleAfterSec: 0 }) === true ? 1 : null,
					},
					{
						pts: this._tsData.zw1,
						live: this._getBoolTriState('zw1', { staleAfterSec: 0 }) === true ? 1 : null,
					},
					{ pts: this._tsData.mode, live: this._getConfirmedNum('modeCode', { staleAfterSec: 0 }) },
				];
				for (let idx = 0; idx < SIGNAL_ROWS.length; idx++) {
					const meta = SIGNAL_ROWS[idx];
					const y = SIG_PAD_TOP + idx * (SIG_BAR_H + SIG_ROW_GAP);
					ctx.save();
					roundRectPath(ctx, padL, y, plotW, SIG_BAR_H, 4);
					ctx.fillStyle = trackBg;
					ctx.fill();
					ctx.clip();
					for (const iv of this._buildIntervals(rowData[idx].pts, rowData[idx].live, start, end)) {
						const x1 = xFor(iv.start);
						const bw = Math.max(1.5, xFor(iv.end) - x1);
						if (meta.isMode) {
							const m = MODE_META[iv.val] || MODE_META[5];
							ctx.fillStyle = m.color;
							ctx.fillRect(x1, y, bw + 0.5, SIG_BAR_H);
						} else if (iv.val === 1) {
							ctx.fillStyle = meta.color;
							roundRectPath(ctx, x1, y, bw, SIG_BAR_H, Math.min(3, bw / 2));
							ctx.fill();
						}
					}
					ctx.restore();
				}
			}
		}
	}

	_lookupAt(pts, ts, stepped = false) {
		if (!pts || pts.length === 0) {
			return null;
		}
		if (ts < pts[0].ts || ts > pts[pts.length - 1].ts) {
			return null;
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
		return p1.val + ((ts - p1.ts) / (p2.ts - p1.ts)) * (p2.val - p1.val);
	}

	_getActiveTsCanvas() {
		const r = this._refs;
		if (this._visibleTracks.temp && r.tsCanvasTemp?.clientWidth > 0) {
			return r.tsCanvasTemp;
		}
		if (this._isFreqAvailable() && this._visibleTracks.freq && r.tsCanvasFreq?.clientWidth > 0) {
			return r.tsCanvasFreq;
		}
		return this._visibleTracks.sig && r.tsCanvasSig?.clientWidth > 0 ? r.tsCanvasSig : null;
	}

	_handleTsHover(ev) {
		const r = this._refs;
		const refCanvas = this._getActiveTsCanvas();
		if (!refCanvas || !r.tsTooltip || !this._tsRange.end) {
			return;
		}
		const canvasRect = refCanvas.getBoundingClientRect();
		const wrapRect = r.tsChartWrap.getBoundingClientRect();
		const x = ev.clientX - canvasRect.left;
		const padL = 36;
		const plotW = canvasRect.width - padL - 16;
		if (x < padL || x > padL + plotW) {
			this._tsHoverX = null;
			r.tsTooltip.style.display = 'none';
			this._scheduleDraw();
			return;
		}
		this._tsHoverX = x;
		this._scheduleDraw();
		const ts = this._tsRange.start + ((x - padL) / plotW) * (this._tsRange.end - this._tsRange.start);
		const frag = document.createDocumentFragment();
		const head = document.createElement('div');
		head.className = 'tt-head';
		head.textContent = new Date(ts).toLocaleString('de-DE', {
			day: '2-digit',
			month: '2-digit',
			hour: '2-digit',
			minute: '2-digit',
		});
		frag.appendChild(head);
		for (const s of TEMP_SERIES) {
			if (this._hiddenTempKeys.has(s.key)) {
				continue;
			}
			const val = this._lookupAt(this._tsData.temps[s.key], ts, false);
			if (val !== null) {
				frag.appendChild(this._makeTtRow(s.color, s.label, this._fmtDe(val, 1, '°C')));
			}
		}
		const mVal = this._lookupAt(this._tsData.mode, ts, true);
		if (mVal !== null) {
			const m = MODE_META[mVal] || { label: String(mVal), color: '#64748b' };
			frag.appendChild(this._makeTtRow(m.color, 'Modus', m.label));
		}
		r.tsTooltip.replaceChildren(frag);
		r.tsTooltip.style.display = 'block';
		const relX = ev.clientX - wrapRect.left;
		const relY = ev.clientY - wrapRect.top;
		const ttW = r.tsTooltip.offsetWidth || 200;
		const left = relX > wrapRect.width * 0.58 ? relX - ttW - 16 : relX + 16;
		r.tsTooltip.style.left = `${Math.max(8, left).toFixed(0)}px`;
		r.tsTooltip.style.top = `${Math.max(8, Math.min(wrapRect.height - 120, relY - 16)).toFixed(0)}px`;
	}

	_makeTtRow(color, label, valText) {
		const row = document.createElement('div');
		row.className = 'tt-row';
		const left = document.createElement('span');
		left.className = 'tt-lbl';
		const dot = document.createElement('span');
		dot.className = 'kpi-dot';
		dot.style.backgroundColor = color;
		left.appendChild(dot);
		left.appendChild(document.createTextNode(label));
		const val = document.createElement('strong');
		val.textContent = valText;
		row.appendChild(left);
		row.appendChild(val);
		return row;
	}

	_renderTimeseriesTable() {
		const wrap = this._refs.tsTableWrap;
		if (!wrap) {
			return;
		}
		const basePts = this._tsData.temps.supplyTemp || this._tsData.temps.outsideTemp || [];
		if (basePts.length === 0) {
			wrap.innerHTML = '<div class="lux-empty">Keine Zeitreihen-Daten im gewählten Zeitraum.</div>';
			return;
		}
		const step = Math.max(1, Math.floor(basePts.length / 120));
		const table = document.createElement('table');
		table.className = 'dta-table';
		table.innerHTML =
			'<thead><tr><th>Zeitpunkt</th><th>Vorlauf</th><th>Rücklauf</th><th>Warmwasser</th><th>Außen</th><th>Modus</th></tr></thead>';
		const tbody = document.createElement('tbody');
		for (let i = basePts.length - 1; i >= 0; i -= step) {
			const ts = basePts[i].ts;
			const mVal = this._lookupAt(this._tsData.mode, ts, true);
			const tr = document.createElement('tr');
			tr.innerHTML = `<td>${new Date(ts).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</td><td>${this._fmtDe(this._lookupAt(this._tsData.temps.supplyTemp, ts, false), 1, '°C')}</td><td>${this._fmtDe(this._lookupAt(this._tsData.temps.returnTemp, ts, false), 1, '°C')}</td><td>${this._fmtDe(this._lookupAt(this._tsData.temps.wwTemp, ts, false), 1, '°C')}</td><td>${this._fmtDe(this._lookupAt(this._tsData.temps.outsideTemp, ts, false), 1, '°C')}</td><td>${mVal !== null ? MODE_META[mVal]?.label || String(mVal) : '\u2013'}</td>`;
			tbody.appendChild(tr);
		}
		table.appendChild(tbody);
		wrap.replaceChildren(table);
	}

	_getGroupedKpiBuckets() {
		const days = this._kpiDays || 30;
		let slice = this._dailyBuckets.slice(-days);
		const firstDataIdx = slice.findIndex(b => b.hasData);
		if (firstDataIdx === -1) {
			return [];
		}
		if (firstDataIdx > 0) {
			slice = slice.slice(firstDataIdx);
		}
		if (this._kpiGroupBy === 'day') {
			return slice.map(b => {
				const d = new Date(b.ts);
				return {
					...b,
					label: `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.`,
					atAvg: b.atCount > 0 ? b.atSum / b.atCount : null,
				};
			});
		}
		const groups = new Map();
		for (const b of slice) {
			const d = new Date(b.ts);
			const gKey =
				this._kpiGroupBy === 'week'
					? isoWeekKey(b.ts)
					: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
			const gLabel =
				this._kpiGroupBy === 'week'
					? gKey.split('-')[1]
					: d.toLocaleDateString('de-DE', { month: 'short', year: '2-digit' });
			let g = groups.get(gKey);
			if (!g) {
				g = {
					key: gKey,
					label: gLabel,
					ts: b.ts,
					hasData: false,
					atSum: 0,
					atCount: 0,
					atMin: Infinity,
					atMax: -Infinity,
					runH: 0,
					hzH: 0,
					wwH: 0,
					coolH: 0,
					zweH: 0,
					starts: 0,
					defrosts: 0,
					heatMinKwh: 0,
					heatMaxKwh: 0,
					elecKwh: 0,
				};
				groups.set(gKey, g);
			}
			if (b.hasData) {
				g.hasData = true;
			}
			g.runH += b.runH;
			g.hzH += b.hzH;
			g.wwH += b.wwH;
			g.coolH += b.coolH || 0;
			g.zweH += b.zweH;
			g.starts += b.starts;
			g.defrosts += b.defrosts;
			g.heatMinKwh += b.heatMinKwh;
			g.heatMaxKwh += b.heatMaxKwh;
			g.elecKwh += b.elecKwh;
			if (b.atCount > 0) {
				g.atSum += b.atSum / b.atCount;
				g.atCount += 1;
				if (b.atMin < g.atMin) {
					g.atMin = b.atMin;
				}
				if (b.atMax > g.atMax) {
					g.atMax = b.atMax;
				}
			}
		}
		return Array.from(groups.values()).map(g => ({ ...g, atAvg: g.atCount > 0 ? g.atSum / g.atCount : null }));
	}

	_renderKpisView() {
		const r = this._refs;
		const buckets = this._getGroupedKpiBuckets();
		const sum = this._summarizeBuckets(buckets);

		// W06: Keine erfundenen Nullkennzahlen bei leerer Historie
		const valOrDash = (hasData, txt) => (hasData ? txt : '\u2013');
		if (r.ksCop) {
			r.ksCop.textContent = this._fmtDe(sum.copMin, 2);
		}
		if (r.ksRuntime) {
			r.ksRuntime.textContent = valOrDash(sum.hasAny, this._fmtDe(sum.runH, 1, 'h'));
		}
		if (r.ksRuntimeSub) {
			r.ksRuntimeSub.textContent = sum.hasAny ? `Laufzeit (WW ${this._fmtDe(sum.wwH, 1, 'h')})` : 'Laufzeit';
		}
		if (r.ksCoolItem && r.ksCool) {
			r.ksCoolItem.classList.toggle('hidden', sum.coolH <= 0);
			r.ksCool.textContent = this._fmtDe(sum.coolH, 1, 'h');
		}
		if (r.ksStarts) {
			r.ksStarts.textContent = valOrDash(sum.hasAny, String(sum.starts));
		}
		if (r.ksDefrost) {
			r.ksDefrost.textContent = valOrDash(sum.hasAny, String(sum.defrosts));
		}
		if (r.ksZwe) {
			r.ksZwe.textContent = valOrDash(sum.hasAny, this._fmtDe(sum.zweH, 1, 'h'));
		}
		if (r.ksHeat) {
			r.ksHeat.textContent = sum.heatMin > 0 ? `${Math.round(sum.heatMin)} kWh` : '\u2013';
		}
		if (r.ksElec) {
			r.ksElec.textContent = sum.elec > 0 ? `${Math.round(sum.elec)} kWh` : '\u2013';
		}
		if (r.ksAt) {
			r.ksAt.textContent = this._fmtDe(sum.atAvg, 1, '°C');
		}
		if (r.ksCoverageHint) {
			r.ksCoverageHint.textContent =
				buckets.length > 0
					? `${buckets.length} Zeiträume · ${this._kpiOriginLabel}`
					: 'Keine History-Daten im Zeitraum';
		}

		if (this._viewMode === 'table') {
			this._renderKpiTable(buckets);
		} else {
			this._drawKpiCharts(buckets);
		}
	}

	_drawKpiCharts(buckets) {
		const r = this._refs;
		const n = buckets.length;
		if (n === 0) {
			return;
		}
		const isDark = this._isDarkVisual();
		const gridCol = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(25,43,68,0.08)';
		const axisCol = isDark ? '#a2b1c6' : '#65758a';
		const padL = 34;
		const padR = 14;

		const drawXLabels = (ctx, plotW, yPos) => {
			const slotW = plotW / n;
			const every = Math.max(1, Math.ceil(46 / Math.max(8, slotW)));
			ctx.fillStyle = axisCol;
			ctx.font = '10px sans-serif';
			ctx.textAlign = 'center';
			ctx.textBaseline = 'top';
			for (let i = 0; i < n; i += every) {
				ctx.fillText(buckets[i].label, padL + (i + 0.5) * slotW, yPos);
			}
		};

		const cAt = this._prepCanvas(r.kpiCanvasAt);
		if (cAt) {
			const { ctx, w, h } = cAt;
			const padT = 6;
			const padB = 18;
			const plotW = w - padL - padR;
			const plotH = h - padT - padB;
			const slotW = plotW / n;
			const allTemps = [];
			for (const b of buckets) {
				if (b.atAvg !== null) {
					allTemps.push(b.atAvg);
				}
			}
			const minT = allTemps.length ? Math.floor(Math.min(0, ...allTemps) / 5) * 5 : 0;
			const maxT = allTemps.length ? Math.ceil(Math.max(15, ...allTemps) / 5) * 5 : 20;
			const yFor = v => padT + plotH - ((v - minT) / Math.max(1, maxT - minT)) * plotH;
			ctx.strokeStyle = gridCol;
			ctx.fillStyle = axisCol;
			ctx.font = '10px sans-serif';
			ctx.textAlign = 'right';
			ctx.textBaseline = 'middle';
			const step = maxT - minT > 25 ? 10 : 5;
			for (let v = minT; v <= maxT; v += step) {
				const y = Math.round(yFor(v)) + 0.5;
				ctx.beginPath();
				ctx.moveTo(padL, y);
				ctx.lineTo(padL + plotW, y);
				ctx.stroke();
				ctx.fillText(String(v), padL - 6, y);
			}
			drawXLabels(ctx, plotW, padT + plotH + 4);
			ctx.beginPath();
			ctx.strokeStyle = isDark ? '#e8eff8' : '#192b44';
			ctx.lineWidth = 1.8;
			let started = false;
			for (let i = 0; i < n; i++) {
				if (buckets[i].atAvg === null) {
					continue;
				}
				const x = padL + (i + 0.5) * slotW;
				if (!started) {
					ctx.moveTo(x, yFor(buckets[i].atAvg));
					started = true;
				} else {
					ctx.lineTo(x, yFor(buckets[i].atAvg));
				}
			}
			ctx.stroke();
		}

		const cHrs = this._prepCanvas(r.kpiCanvasHours);
		if (cHrs) {
			const { ctx, w, h } = cHrs;
			const padT = 6;
			const padB = 18;
			const plotW = w - padL - padR;
			const plotH = h - padT - padB;
			const slotW = plotW / n;
			const barW = Math.max(4, Math.min(34, slotW * 0.45));
			const maxH = Math.max(6, ...buckets.map(b => b.hzH + b.wwH + (b.coolH || 0) + b.zweH));
			const yMax = this._kpiGroupBy === 'day' ? Math.min(25, Math.ceil(maxH / 4) * 4) : Math.ceil(maxH / 10) * 10;
			const yFor = v => padT + plotH - (Math.min(yMax, v) / Math.max(1, yMax)) * plotH;
			ctx.strokeStyle = gridCol;
			ctx.fillStyle = axisCol;
			ctx.font = '10px sans-serif';
			ctx.textAlign = 'right';
			ctx.textBaseline = 'middle';
			const step = yMax > 40 ? 20 : yMax > 16 ? 6 : 4;
			for (let v = 0; v <= yMax; v += step) {
				const y = Math.round(yFor(v)) + 0.5;
				ctx.beginPath();
				ctx.moveTo(padL, y);
				ctx.lineTo(padL + plotW, y);
				ctx.stroke();
				ctx.fillText(String(v), padL - 6, y);
			}
			drawXLabels(ctx, plotW, padT + plotH + 4);
			for (let i = 0; i < n; i++) {
				const b = buckets[i];
				const x = padL + (i + 0.5) * slotW - barW / 2;
				let curY = padT + plotH;
				for (const seg of [
					{ val: b.hzH, color: LUX_COLORS.heat },
					{ val: b.wwH, color: LUX_COLORS.water },
					{ val: b.coolH || 0, color: '#0d9488' },
					{ val: b.zweH, color: '#eab308' },
				]) {
					if (seg.val <= 0) {
						continue;
					}
					const bh = (seg.val / Math.max(1, yMax)) * plotH;
					ctx.fillStyle = seg.color;
					roundRectPath(ctx, x, curY - bh, barW, bh, 3);
					ctx.fill();
					curY -= bh;
				}
			}
		}

		const cCnt = this._prepCanvas(r.kpiCanvasCounts);
		if (cCnt) {
			const { ctx, w, h } = cCnt;
			const padT = 6;
			const padB = 18;
			const plotW = w - padL - padR;
			const plotH = h - padT - padB;
			const slotW = plotW / n;
			const singleW = Math.max(3, Math.min(20, slotW * 0.22));
			const yMax = Math.ceil(Math.max(4, ...buckets.map(b => Math.max(b.starts, b.defrosts))) / 2) * 2;
			const yFor = v => padT + plotH - (v / Math.max(1, yMax)) * plotH;
			ctx.strokeStyle = gridCol;
			ctx.fillStyle = axisCol;
			ctx.font = '10px sans-serif';
			ctx.textAlign = 'right';
			ctx.textBaseline = 'middle';
			const step = yMax > 12 ? 4 : 2;
			for (let v = 0; v <= yMax; v += step) {
				const y = Math.round(yFor(v)) + 0.5;
				ctx.beginPath();
				ctx.moveTo(padL, y);
				ctx.lineTo(padL + plotW, y);
				ctx.stroke();
				ctx.fillText(String(v), padL - 6, y);
			}
			drawXLabels(ctx, plotW, padT + plotH + 4);
			for (let i = 0; i < n; i++) {
				const b = buckets[i];
				const cx = padL + (i + 0.5) * slotW;
				if (b.starts > 0) {
					const bh = (b.starts / yMax) * plotH;
					ctx.fillStyle = '#ec4899';
					roundRectPath(ctx, cx - singleW - 1.5, padT + plotH - bh, singleW, bh, 3);
					ctx.fill();
				}
				if (b.defrosts > 0) {
					const bh = (b.defrosts / yMax) * plotH;
					ctx.fillStyle = '#10b981';
					roundRectPath(ctx, cx + 1.5, padT + plotH - bh, singleW, bh, 3);
					ctx.fill();
				}
			}
		}
	}

	_handleKpiHover(ev) {
		const r = this._refs;
		const buckets = this._getGroupedKpiBuckets();
		if (!r.kpiCanvasAt || !r.kpiTooltip || buckets.length === 0) {
			return;
		}
		const cRect = r.kpiCanvasAt.getBoundingClientRect();
		const wRect = r.kpiChartWrap.getBoundingClientRect();
		const x = ev.clientX - cRect.left;
		const padL = 34;
		const plotW = cRect.width - padL - 14;
		if (x < padL || x > padL + plotW) {
			this._kpiHoverIdx = null;
			r.kpiTooltip.style.display = 'none';
			return;
		}
		const idx = Math.min(buckets.length - 1, Math.max(0, Math.floor(((x - padL) / plotW) * buckets.length)));
		this._kpiHoverIdx = idx;
		const b = buckets[idx];
		const frag = document.createDocumentFragment();
		const head = document.createElement('div');
		head.className = 'tt-head';
		head.textContent = b.label;
		frag.appendChild(head);
		frag.appendChild(this._makeTtRow('#94a3b8', 'Außen \u00d8', this._fmtDe(b.atAvg, 1, '°C')));
		frag.appendChild(this._makeTtRow(LUX_COLORS.heat, 'Heizen', this._fmtDe(b.hzH, 1, 'h')));
		frag.appendChild(this._makeTtRow(LUX_COLORS.water, 'Warmwasser', this._fmtDe(b.wwH, 1, 'h')));
		if (b.coolH > 0) {
			frag.appendChild(this._makeTtRow('#0d9488', 'Kühlen', this._fmtDe(b.coolH, 1, 'h')));
		}
		if (b.zweH > 0) {
			frag.appendChild(this._makeTtRow('#eab308', 'Heizstab', this._fmtDe(b.zweH, 1, 'h')));
		}
		frag.appendChild(this._makeTtRow('#ec4899', 'Starts', String(b.starts)));
		frag.appendChild(this._makeTtRow('#10b981', 'Abtauungen', String(b.defrosts)));
		r.kpiTooltip.replaceChildren(frag);
		r.kpiTooltip.style.display = 'block';
		const relX = ev.clientX - wRect.left;
		const relY = ev.clientY - wRect.top;
		const ttW = r.kpiTooltip.offsetWidth || 200;
		const left = relX > wRect.width * 0.58 ? relX - ttW - 16 : relX + 16;
		r.kpiTooltip.style.left = `${Math.max(8, left).toFixed(0)}px`;
		r.kpiTooltip.style.top = `${Math.max(8, Math.min(wRect.height - 130, relY - 16)).toFixed(0)}px`;
	}

	_renderKpiTable(buckets) {
		const wrap = this._refs.kpiTableWrap;
		if (!wrap) {
			return;
		}
		if (buckets.length === 0) {
			wrap.innerHTML = '<div class="lux-empty">Keine History-Daten für den gewählten Zeitraum vorhanden.</div>';
			return;
		}
		const table = document.createElement('table');
		table.className = 'dta-table';
		table.innerHTML =
			'<thead><tr><th>Zeitraum</th><th>Außen \u00d8</th><th>Heizen</th><th>WW</th><th>Kühlen</th><th>ZWE</th><th>Starts</th><th>Abtau.</th><th>Wärme</th><th>Strom</th><th>COP</th></tr></thead>';
		const tbody = document.createElement('tbody');
		for (let i = buckets.length - 1; i >= 0; i--) {
			const b = buckets[i];
			const cop = b.elecKwh > 0.2 ? b.heatMinKwh / b.elecKwh : null;
			const tr = document.createElement('tr');
			tr.innerHTML = `<td>${b.label}</td><td>${this._fmtDe(b.atAvg, 1, '°C')}</td><td>${this._fmtDe(b.hzH, 1, 'h')}</td><td>${this._fmtDe(b.wwH, 1, 'h')}</td><td>${this._fmtDe(b.coolH || 0, 1, 'h')}</td><td>${this._fmtDe(b.zweH, 1, 'h')}</td><td>${b.starts}</td><td>${b.defrosts}</td><td>${b.heatMinKwh > 0 ? this._fmtDe(b.heatMinKwh, 1, 'kWh') : '\u2013'}</td><td>${b.elecKwh > 0 ? this._fmtDe(b.elecKwh, 1, 'kWh') : '\u2013'}</td><td>${this._fmtDe(cop, 2)}</td>`;
			tbody.appendChild(tr);
		}
		table.appendChild(tbody);
		wrap.replaceChildren(table);
	}

	_updateView() {
		const r = this._refs;
		const cfg = this._settings || {};
		if (!r?.switchBar) {
			return;
		}
		r.switchBar.classList.toggle('hidden', cfg.showSwitchBar === false);
		if (this._tsHours === null) {
			this._tsHours = this._toNum(cfg.defaultTsHours) || 48;
		}
		if (this._kpiDays === null) {
			this._kpiDays = this._toNum(cfg.defaultKpiDays) || 30;
		}
		if (this._activeTab === null) {
			const defTab = ['overview', 'timeseries', 'kpis'].includes(cfg.defaultTab) ? cfg.defaultTab : 'overview';
			this._setActiveTab(defTab, false);
		} else {
			this._syncToolbarState();
		}
		this._updateLegendLiveValues();
		this._renderOverviewView();
		void this._loadAllData(false);
	}
}

if (!customElements.get('luxtronik-dta-analytics')) {
	customElements.define('luxtronik-dta-analytics', LuxtronikDtaAnalytics);
}
