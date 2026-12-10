/* global ResizeObserver,  requestAnimationFrame, cancelAnimationFrame */
/**
 * <luxtronik-dta-analytics>
 * Schaltergesteuertes DTA-Analyse-Dashboard (Übersicht, Zeitreihen, Kennzahlen)
 * für `@iobroker/web-components` (VIS-2 / Aura / Admin).
 */
import { LuxtronikBaseCard } from './luxtronik-base.js';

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
		color: '#2563eb',
		width: 1.85,
	},
	{
		key: 'returnTemp',
		label: 'Rücklauf',
		relId: 'Information.01_Temperatures.temperature_return',
		color: '#ea580c',
		width: 1.85,
	},
	{
		key: 'returnTarget',
		label: 'Rücklauf Soll',
		relId: 'Information.01_Temperatures.temperature_target_return',
		color: '#9333ea',
		width: 1.3,
		dashed: true,
	},
	{
		key: 'outsideTemp',
		label: 'Außentemperatur',
		relId: 'Information.01_Temperatures.temperature_outside',
		color: '#16a34a',
		width: 1.65,
	},
	{
		key: 'wwTemp',
		label: 'Warmwasser',
		relId: 'Information.01_Temperatures.Wamwassertemperatur_Ist',
		color: '#ca8a04',
		width: 1.75,
	},
];

const SIGNAL_ROWS = [
	{ key: 'vd1', label: 'Verdichter', color: '#2563eb' },
	{ key: 'av', label: 'Abtauventil', color: '#0891b2' },
	{ key: 'hup', label: 'Heizungspumpe', color: '#2563eb' },
	{ key: 'zw1', label: 'Zusätzl. Wärmeerzeuger', color: '#d97706' },
	{ key: 'mode', label: 'Betriebszustand', isMode: true },
];

const MODE_META = {
	0: { label: 'Heizen', color: '#2563eb', textColor: '#ffffff' },
	1: { label: 'Warmwasser', color: '#ea580c', textColor: '#ffffff' },
	2: { label: 'Schwimmbad / PV', color: '#eab308', textColor: '#1c1917' },
	3: { label: 'EVU-Sperre', color: '#64748b', textColor: '#ffffff' },
	4: { label: 'Abtauen', color: '#06b6d4', textColor: '#0f172a' },
	5: { label: 'Leerlauf', color: '#15803d', textColor: '#ffffff' },
	6: { label: '2. Erzeuger', color: '#dc2626', textColor: '#ffffff' },
	7: { label: 'Kühlen', color: '#0d9488', textColor: '#ffffff' },
};

const FW_PALETTE = ['#d6cfc2', '#c7bfb0', '#b8afa0', '#a89f90', '#968d7e'];

function localDateKey(ts) {
	const d = new Date(ts);
	const y = d.getFullYear();
	const m = String(d.getMonth() + 1).padStart(2, '0');
	const day = String(d.getDate()).padStart(2, '0');
	return `${y}-${m}-${day}`;
}

function startOfLocalDay(ts) {
	const d = new Date(ts);
	d.setHours(0, 0, 0, 0);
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

class LuxtronikDtaAnalytics extends LuxtronikBaseCard {
	static get stateMap() {
		return {
			supplyTemp: 'Information.01_Temperatures.temperature_supply',
			returnTemp: 'Information.01_Temperatures.temperature_return',
			returnTarget: 'Information.01_Temperatures.temperature_target_return',
			outsideTemp: 'Information.01_Temperatures.temperature_outside',
			wwTemp: 'Information.01_Temperatures.Wamwassertemperatur_Ist',
			vd1: 'Information.03_Outputs.VD1out',
			av: 'Information.03_Outputs.AVout',
			hup: 'Information.03_Outputs.HUPout',
			zw1: 'Information.03_Outputs.ZW1out',
			modeCode: 'Information.08_OperatingState.WP_BZ_akt',
			pumpFreq: 'Information.12_SystemInfo.pump_frequency',
			firmware: 'Information.12_SystemInfo.firmware_version',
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
		};
	}

	constructor() {
		super();
		this._activeTab = null;
		this._viewMode = 'chart'; // 'chart' | 'table'
		this._tsHours = null;
		this._kpiDays = null;
		this._kpiGroupBy = 'day'; // 'day' | 'week' | 'month'
		this._hiddenTempKeys = new Set(['returnTarget']);
		this._visibleTracks = {
			temp: true,
			freq: true,
			sig: true,
		};

		// Externer Ansichts-Schalter (viewStateDp)
		this._viewDpSub = null;
		this._viewDpSig = '';
		this._viewDpSeq = 0;
		this._viewDpType = 'number'; // 'boolean' | 'number' | 'string'

		this._lastPrefix = '';
		this._lastHistoryInst = '';
		this._isFetchingTs = false;
		this._isFetchingKpi = false;
		this._fetchedKpiSpanDays = 0;

		this._tsRange = { start: 0, end: 0 };
		this._tsData = {
			temps: {},
			freq: [],
			vd1: [],
			av: [],
			hup: [],
			zw1: [],
			mode: [],
		};

		this._dailyBuckets = [];
		this._fwTimeline = [];
		this._dataSpanInfo = { firstTs: 0, lastTs: 0, totalSamples: 0 };

		this._tsHoverX = null;
		this._kpiHoverIdx = null;
		this._rafId = null;
		this._resizeObserver = null;
		this._refreshTimer = null;
	}

	set socket(value) {
		if (this.socket !== value) {
			this._unsubscribeViewDp();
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
			const card = this._refs?.card;
			if (card) {
				this._resizeObserver.observe(card);
			}
		}
	}

	disconnectedCallback() {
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
		if (this._viewDpSub && this.socket && typeof this.socket.unsubscribeState === 'function') {
			try {
				this.socket.unsubscribeState(this._viewDpSub.oid, this._viewDpSub.handler);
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

		if (!oid || !this.socket || !this._connected) {
			return;
		}

		const seq = ++this._viewDpSeq;
		const applyExternalVal = val => {
			if (!this._connected || seq !== this._viewDpSeq) {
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

		if (typeof this.socket.getObject === 'function') {
			Promise.resolve(this.socket.getObject(oid))
				.then(obj => {
					if (!this._connected || seq !== this._viewDpSeq) {
						return;
					}
					const t = obj?.common?.type;
					if (t === 'boolean' || t === 'number' || t === 'string') {
						this._viewDpType = t;
					}
				})
				.catch(() => {});
		}

		if (typeof this.socket.subscribeState === 'function') {
			try {
				this.socket.subscribeState(oid, handler);
			} catch {
				/* ignore */
			}
		}

		if (typeof this.socket.getState === 'function') {
			Promise.resolve(this.socket.getState(oid))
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
		if (!this.socket || typeof this.socket.setState !== 'function') {
			return;
		}

		let payload;
		if (this._viewDpType === 'boolean') {
			payload = tab !== 'overview';
		} else if (this._viewDpType === 'string') {
			payload = tab;
		} else {
			payload = tab === 'timeseries' ? 1 : tab === 'kpis' ? 2 : 0;
		}
		Promise.resolve(this.socket.setState(oid, payload, false)).catch(() => {});
	}

	_fmtDe(val, digits = 1, unit = '') {
		const n = this._toNum(val);
		if (n === null || !Number.isFinite(n)) {
			return '–';
		}
		const txt = n.toLocaleString('de-DE', {
			minimumFractionDigits: digits,
			maximumFractionDigits: digits,
		});
		return unit ? `${txt} ${unit}` : txt;
	}

	_applyCardStyle() {
		const cfg = this._settings || {};
		const styleMode = cfg.cardBackground || 'transparent';
		this.setAttribute('data-style', styleMode);
	}

	_isDarkVisual() {
		const styleMode = this._settings?.cardBackground || 'transparent';
		if (styleMode === 'dark-slate') {
			return true;
		}
		if (styleMode === 'warm-light') {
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

	_isFreqAvailable() {
		const mode = this._settings?.showFreqChart || 'auto';
		if (mode === 'never') {
			return false;
		}
		if (mode === 'always') {
			return true;
		}
		return this._tsData.freq.some(p => p.val > 0) || (this._toNum(this._values.pumpFreq) ?? 0) > 0;
	}

	_renderBase() {
		const tsTfHtml = TS_TIMEFRAMES.map(
			t => `<button type="button" class="sw-btn" data-ts-hours="${t.hours}">${t.label}</button>`,
		).join('');
		const kpiTfHtml = KPI_TIMEFRAMES.map(
			t => `<button type="button" class="sw-btn" data-kpi-days="${t.days}">${t.label}</button>`,
		).join('');

		const tpl = document.createElement('template');
		tpl.innerHTML = `
			<style>
				:host {
					--bg-card: transparent;
					--bg-panel: rgba(127, 127, 127, 0.11);
					--bg-sub: rgba(127, 127, 127, 0.08);
					--border: rgba(127, 127, 127, 0.24);
					--text-main: inherit;
					--text-muted: rgba(148, 163, 184, 0.9);
					--accent: #2563eb;
					--accent-text: #ffffff;

					display: block;
					width: 100%;
					height: 100%;
					box-sizing: border-box;
					font-family: inherit;
					color: var(--text-main);
				}

				:host([data-style="warm-light"]) {
					--bg-card: #f4f1ea;
					--bg-panel: #fbf9f5;
					--bg-sub: #efeae0;
					--border: #e3dcd0;
					--text-main: #1c1917;
					--text-muted: #78716c;
					--accent: #b45309;
					--accent-text: #ffffff;
				}

				:host([data-style="dark-slate"]) {
					--bg-card: #121620;
					--bg-panel: #191f2d;
					--bg-sub: #222a3b;
					--border: rgba(255, 255, 255, 0.12);
					--text-main: #f1f5f9;
					--text-muted: #94a3b8;
					--accent: #d97706;
					--accent-text: #ffffff;
				}

				.card {
					width: 100%;
					height: 100%;
					box-sizing: border-box;
					background: var(--bg-card);
					border: 1px solid var(--border);
					border-radius: 12px;
					padding: 10px 12px;
					display: flex;
					flex-direction: column;
					gap: 9px;
					overflow: hidden;
					color: var(--text-main);
					user-select: none;
				}

				/* Kompakte Schalter-Leiste */
				.switch-bar {
					display: flex;
					align-items: center;
					justify-content: space-between;
					gap: 8px;
					flex-wrap: wrap;
					flex-shrink: 0;
				}

				.sw-left, .sw-right {
					display: flex;
					align-items: center;
					gap: 6px;
					flex-wrap: wrap;
				}

				.seg-switch {
					display: inline-flex;
					background: var(--bg-sub);
					border: 1px solid var(--border);
					border-radius: 8px;
					padding: 2px;
					gap: 2px;
				}

				.sw-btn {
					background: transparent;
					border: none;
					color: var(--text-muted);
					font-family: inherit;
					font-size: 0.74rem;
					font-weight: 700;
					padding: 4px 10px;
					border-radius: 6px;
					cursor: pointer;
					font-variant-numeric: tabular-nums;
					transition: background-color 0.15s ease, color 0.15s ease;
				}

				.sw-btn:hover { color: var(--text-main); }
				.sw-btn.active {
					background: var(--accent);
					color: var(--accent-text);
				}

				/* Spur-Kippschalter (°C / Hz / Signale) */
				.track-switch {
					display: inline-flex;
					align-items: center;
					gap: 5px;
					background: var(--bg-panel);
					border: 1px solid var(--border);
					border-radius: 999px;
					padding: 3px 9px 3px 6px;
					font-family: inherit;
					font-size: 0.71rem;
					font-weight: 600;
					color: var(--text-muted);
					cursor: pointer;
					transition: border-color 0.15s ease, color 0.15s ease;
				}

				.track-switch .knob {
					width: 11px;
					height: 11px;
					border-radius: 50%;
					background: rgba(148, 163, 184, 0.45);
					transition: background-color 0.15s ease;
				}

				.track-switch.on {
					color: var(--text-main);
					border-color: var(--accent);
				}

				.track-switch.on .knob {
					background: #22c55e;
				}

				.icon-btn {
					background: var(--bg-panel);
					border: 1px solid var(--border);
					border-radius: 7px;
					color: var(--text-main);
					font-family: inherit;
					padding: 4px 8px;
					font-size: 0.73rem;
					font-weight: 600;
					cursor: pointer;
				}

				.icon-btn:hover { border-color: var(--accent); }

				.muted-note {
					font-size: 0.7rem;
					color: var(--text-muted);
					font-variant-numeric: tabular-nums;
				}

				.hidden { display: none !important; }

				/* Scrollbarer Hauptbereich */
				.body-scroll {
					flex: 1 1 auto;
					min-height: 0;
					overflow-y: auto;
					overflow-x: hidden;
					display: flex;
					flex-direction: column;
					gap: 10px;
				}

				/* ==================== ANSICHT 1: ÜBERSICHT ==================== */
				.ov-hero {
					background: var(--bg-panel);
					border: 1px solid var(--border);
					border-radius: 10px;
					padding: 9px 12px;
					display: flex;
					flex-direction: column;
					gap: 7px;
				}

				.section-head {
					display: flex;
					justify-content: space-between;
					align-items: center;
					gap: 8px;
					flex-wrap: wrap;
				}

				.section-title {
					font-size: 0.82rem;
					font-weight: 700;
				}

				.ov-live-row {
					display: flex;
					align-items: center;
					gap: 20px;
					flex-wrap: wrap;
				}

				.ov-metric {
					display: flex;
					flex-direction: column;
					gap: 1px;
				}

				.ov-metric-lbl {
					font-size: 0.69rem;
					color: var(--text-muted);
				}

				.ov-metric-val {
					font-size: 1.26rem;
					font-weight: 800;
					font-variant-numeric: tabular-nums;
				}

				.ov-metric-val small {
					font-size: 0.74rem;
					font-weight: 600;
					color: var(--text-muted);
					margin-left: 2px;
				}

				.status-pills {
					display: flex;
					gap: 6px;
					flex-wrap: wrap;
					margin-left: auto;
				}

				.st-pill {
					display: inline-flex;
					align-items: center;
					gap: 6px;
					padding: 4px 10px;
					border-radius: 999px;
					font-size: 0.72rem;
					font-weight: 600;
					background: var(--bg-sub);
					border: 1px solid var(--border);
				}

				.st-pill .dot {
					width: 7px;
					height: 7px;
					border-radius: 50%;
					background: #78716c;
				}

				.st-pill.running .dot { background: #16a34a; }
				.st-pill.heating .dot { background: #2563eb; }
				.st-pill.ww .dot { background: #ea580c; }
				.st-pill.defrost .dot { background: #06b6d4; }

				.kpi-cards-grid {
					display: grid;
					grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
					gap: 9px;
				}

				.spark-card {
					background: var(--bg-panel);
					border: 1px solid var(--border);
					border-radius: 10px;
					padding: 9px 11px 7px;
					display: flex;
					flex-direction: column;
					gap: 5px;
				}

				.spark-title {
					font-size: 0.73rem;
					font-weight: 700;
				}

				.spark-cols {
					display: grid;
					grid-template-columns: 1fr 1fr;
					gap: 8px;
				}

				.spark-col {
					display: flex;
					flex-direction: column;
					gap: 1px;
				}

				.spark-period {
					font-size: 0.66rem;
					font-weight: 700;
					color: var(--text-muted);
				}

				.spark-num {
					font-size: 1.18rem;
					font-weight: 800;
					line-height: 1.15;
					font-variant-numeric: tabular-nums;
				}

				.spark-num small {
					font-size: 0.7rem;
					font-weight: 600;
					color: var(--text-muted);
					margin-left: 2px;
				}

				.spark-sub {
					font-size: 0.66rem;
					color: var(--text-muted);
					min-height: 13px;
					font-variant-numeric: tabular-nums;
				}

				.spark-svg {
					width: 100%;
					height: 28px;
					display: block;
					margin-top: 2px;
				}

				/* Bestand / Firmware-Zeitleiste */
				.stock-box {
					background: var(--bg-panel);
					border: 1px solid var(--border);
					border-radius: 10px;
					padding: 9px 12px;
					display: flex;
					flex-direction: column;
					gap: 6px;
				}

				.fw-track {
					width: 100%;
					height: 20px;
					border-radius: 6px;
					background: var(--bg-sub);
					border: 1px solid var(--border);
					display: flex;
					overflow: hidden;
				}

				.fw-seg {
					height: 100%;
					display: flex;
					align-items: center;
					justify-content: center;
					font-size: 0.68rem;
					font-weight: 700;
					color: #1c1917;
					border-right: 1px solid rgba(255, 255, 255, 0.5);
					white-space: nowrap;
					overflow: hidden;
					padding: 0 6px;
				}

				/* ==================== ANSICHT 2: ZEITREIHEN ==================== */
				.ts-panels {
					position: relative;
					background: var(--bg-panel);
					border: 1px solid var(--border);
					border-radius: 10px;
					display: flex;
					flex-direction: column;
					flex: 1 1 auto;
					min-height: 360px;
				}

				.ts-row {
					display: grid;
					grid-template-columns: 180px minmax(0, 1fr);
					border-bottom: 1px solid var(--border);
				}

				.ts-row:last-of-type { border-bottom: none; }
				.ts-row.temp { flex: 2.3 1 180px; min-height: 160px; }
				.ts-row.freq { flex: 1.2 1 110px; min-height: 100px; }
				.ts-row.sig { flex: 1.5 1 130px; min-height: 125px; }

				.ts-side {
					padding: 7px 10px;
					border-right: 1px solid var(--border);
					display: flex;
					flex-direction: column;
					gap: 3px;
					font-size: 0.71rem;
				}

				.ts-side-head {
					font-weight: 700;
					color: var(--text-muted);
					margin-bottom: 2px;
				}

				.ts-leg-btn {
					display: flex;
					align-items: center;
					gap: 6px;
					background: transparent;
					border: none;
					padding: 2px 3px;
					border-radius: 4px;
					color: var(--text-main);
					font-family: inherit;
					font-size: 0.7rem;
					text-align: left;
					cursor: pointer;
				}

				.ts-leg-btn:hover { background: var(--bg-sub); }
				.ts-leg-btn.off { opacity: 0.38; text-decoration: line-through; }

				.ts-swatch {
					width: 11px;
					height: 2.5px;
					border-radius: 2px;
					flex-shrink: 0;
				}

				.sig-lane-lbl {
					height: 18px;
					display: flex;
					align-items: center;
					font-size: 0.69rem;
					white-space: nowrap;
					overflow: hidden;
					text-overflow: ellipsis;
				}

				.ts-canvas-wrap {
					position: relative;
					width: 100%;
					height: 100%;
					min-height: 0;
				}

				.ts-canvas-wrap canvas,
				.kpi-canvas-wrap canvas {
					display: block;
					width: 100%;
					height: 100%;
				}

				/* ==================== ANSICHT 3: KENNZAHLEN ==================== */
				.kpi-strip {
					background: var(--bg-panel);
					border: 1px solid var(--border);
					border-radius: 10px;
					padding: 9px 12px;
					display: flex;
					flex-wrap: wrap;
					gap: 12px 22px;
					align-items: baseline;
				}

				.ks-item {
					display: flex;
					flex-direction: column;
					gap: 1px;
				}

				.ks-val {
					font-size: 1.12rem;
					font-weight: 800;
					font-variant-numeric: tabular-nums;
				}

				.ks-val small {
					font-size: 0.71rem;
					font-weight: 600;
					color: var(--text-muted);
				}

				.ks-lbl {
					font-size: 0.67rem;
					color: var(--text-muted);
				}

				.kpi-charts-box {
					position: relative;
					background: var(--bg-panel);
					border: 1px solid var(--border);
					border-radius: 10px;
					display: flex;
					flex-direction: column;
					flex: 1 1 auto;
					min-height: 360px;
				}

				.kpi-chart-panel {
					display: flex;
					flex-direction: column;
					padding: 6px 12px 4px;
					border-bottom: 1px solid var(--border);
					flex: 1 1 120px;
					min-height: 112px;
				}

				.kpi-chart-panel:last-of-type { border-bottom: none; }

				.kpi-panel-head {
					display: flex;
					align-items: center;
					gap: 12px;
					font-size: 0.7rem;
					color: var(--text-muted);
					margin-bottom: 2px;
				}

				.kpi-leg {
					display: inline-flex;
					align-items: center;
					gap: 5px;
					color: var(--text-main);
					font-weight: 600;
				}

				.kpi-dot {
					width: 8px;
					height: 8px;
					border-radius: 50%;
					display: inline-block;
				}

				.kpi-canvas-wrap {
					position: relative;
					flex: 1 1 auto;
					min-height: 80px;
					width: 100%;
				}

				/* Gemeinsamer Tooltip */
				.chart-tooltip {
					position: absolute;
					min-width: 185px;
					max-width: 260px;
					background: #1e293b;
					color: #f8fafc;
					border: 1px solid rgba(148, 163, 184, 0.35);
					border-radius: 8px;
					padding: 8px 10px;
					box-shadow: 0 8px 22px rgba(0, 0, 0, 0.3);
					font-size: 0.72rem;
					line-height: 1.45;
					pointer-events: none;
					display: none;
					z-index: 20;
					font-variant-numeric: tabular-nums;
				}

				.tt-head {
					font-weight: 700;
					padding-bottom: 4px;
					margin-bottom: 4px;
					border-bottom: 1px solid rgba(148, 163, 184, 0.25);
				}

				.tt-row {
					display: flex;
					justify-content: space-between;
					align-items: center;
					gap: 10px;
				}

				.tt-lbl {
					display: inline-flex;
					align-items: center;
					gap: 6px;
					color: #cbd5e1;
				}

				/* Tabellen-Ansicht */
				.table-wrap {
					background: var(--bg-panel);
					border: 1px solid var(--border);
					border-radius: 10px;
					overflow: auto;
					max-height: 440px;
				}

				table.dta-table {
					width: 100%;
					border-collapse: collapse;
					font-size: 0.73rem;
					font-variant-numeric: tabular-nums;
				}

				table.dta-table th,
				table.dta-table td {
					padding: 6px 10px;
					border-bottom: 1px solid var(--border);
					text-align: right;
					white-space: nowrap;
				}

				table.dta-table th:first-child,
				table.dta-table td:first-child {
					text-align: left;
				}

				table.dta-table th {
					position: sticky;
					top: 0;
					background: var(--bg-sub);
					font-weight: 700;
					color: var(--text-muted);
				}

				@media (max-width: 720px) {
					.ts-row {
						grid-template-columns: 1fr;
					}
					.ts-side {
						flex-direction: row;
						flex-wrap: wrap;
						border-right: none;
						border-bottom: 1px solid var(--border);
					}
				}
			</style>

			<div class="card" data-ref="card">
				<!-- Kompakte Schalter-Leiste -->
				<div class="switch-bar" data-ref="switchBar">
					<div class="sw-left">
						<!-- Haupt-Schalter: Übersicht | Zeitreihen | Kennzahlen -->
						<div class="seg-switch" data-ref="tabSwitchGroup">
							<button type="button" class="sw-btn active" data-tab="overview">Übersicht</button>
							<button type="button" class="sw-btn" data-tab="timeseries">Zeitreihen</button>
							<button type="button" class="sw-btn" data-tab="kpis">Kennzahlen</button>
						</div>

						<!-- Zeitraum-Schalter (Zeitreihen / Kennzahlen) -->
						<div class="seg-switch hidden" data-ref="tsTfGroup">${tsTfHtml}</div>
						<div class="seg-switch hidden" data-ref="kpiTfGroup">${kpiTfHtml}</div>

						<!-- Spur-Kippschalter (nur in Zeitreihen) -->
						<div class="sw-left hidden" data-ref="trackSwitchGroup">
							<button type="button" class="track-switch on" data-track-toggle="temp"><span class="knob"></span><span>°C</span></button>
							<button type="button" class="track-switch on" data-track-toggle="freq" data-ref="btnTrackFreq"><span class="knob"></span><span>Hz</span></button>
							<button type="button" class="track-switch on" data-track-toggle="sig"><span class="knob"></span><span>Signale</span></button>
						</div>
					</div>

					<div class="sw-right">
						<!-- Gruppierung (nur in Kennzahlen) -->
						<div class="seg-switch hidden" data-ref="groupByGroup">
							<button type="button" class="sw-btn active" data-group-by="day">Tag</button>
							<button type="button" class="sw-btn" data-group-by="week">Woche</button>
							<button type="button" class="sw-btn" data-group-by="month">Monat</button>
						</div>

						<!-- Diagramm / Tabelle Schalter -->
						<div class="seg-switch hidden" data-ref="viewModeGroup">
							<button type="button" class="sw-btn active" data-view-mode="chart">Diagramm</button>
							<button type="button" class="sw-btn" data-view-mode="table">Tabelle</button>
						</div>

						<span class="muted-note" data-ref="dataStatusTxt"></span>
						<button type="button" class="icon-btn" data-ref="refreshBtn" title="Aktualisieren">↻</button>
					</div>
				</div>

				<!-- Scrollbarer Hauptbereich -->
				<div class="body-scroll">
					<!-- ==================== TAB 1: ÜBERSICHT ==================== -->
					<div data-ref="viewOverview" style="display:flex; flex-direction:column; gap:10px;">
						<div class="ov-hero">
							<div class="section-head">
								<div>
									<span class="section-title">Aktueller Stand</span>
									<span class="muted-note" style="margin-left:8px" data-ref="ovLastTs">–</span>
								</div>
								<button type="button" class="icon-btn" data-ref="btnJumpTs">Zeitreihen (48 h) →</button>
							</div>
							<div class="ov-live-row">
								<div class="ov-metric">
									<span class="ov-metric-lbl">Außen</span>
									<span class="ov-metric-val" data-ref="ovOutTemp">–</span>
								</div>
								<div class="ov-metric">
									<span class="ov-metric-lbl">Vorlauf</span>
									<span class="ov-metric-val" data-ref="ovSupTemp">–</span>
								</div>
								<div class="ov-metric">
									<span class="ov-metric-lbl">Rücklauf</span>
									<span class="ov-metric-val" data-ref="ovRetTemp">–</span>
								</div>
								<div class="ov-metric">
									<span class="ov-metric-lbl">Warmwasser</span>
									<span class="ov-metric-val" data-ref="ovDhwTemp">–</span>
								</div>
								<div class="status-pills">
									<span class="st-pill" data-ref="ovPillComp"><span class="dot"></span><span data-ref="ovPillCompTxt">Verdichter aus</span></span>
									<span class="st-pill" data-ref="ovPillMode"><span class="dot"></span><span data-ref="ovPillModeTxt">Leerlauf</span></span>
								</div>
							</div>
						</div>

						<div class="section-head">
							<div>
								<span class="section-title">Kennzahlen</span>
								<span class="muted-note" style="margin-left:8px">7 und 30 Tage bis heute</span>
							</div>
							<button type="button" class="icon-btn" data-ref="btnJumpKpis">Alle Kennzahlen →</button>
						</div>

						<div class="kpi-cards-grid">
							<div class="spark-card">
								<div class="spark-title">Laufzeit Verdichter</div>
								<div class="spark-cols">
									<div class="spark-col"><span class="spark-period">7 T</span><span class="spark-num" data-ref="ovRun7">–</span><span class="spark-sub" data-ref="ovRun7Sub"></span></div>
									<div class="spark-col"><span class="spark-period">30 T</span><span class="spark-num" data-ref="ovRun30">–</span><span class="spark-sub" data-ref="ovRun30Sub"></span></div>
								</div>
								<svg class="spark-svg" viewBox="0 0 210 28" preserveAspectRatio="none" data-ref="sparkRun"></svg>
							</div>

							<div class="spark-card">
								<div class="spark-title">Starts</div>
								<div class="spark-cols">
									<div class="spark-col"><span class="spark-period">7 T</span><span class="spark-num" data-ref="ovStarts7">–</span><span class="spark-sub"></span></div>
									<div class="spark-col"><span class="spark-period">30 T</span><span class="spark-num" data-ref="ovStarts30">–</span><span class="spark-sub"></span></div>
								</div>
								<svg class="spark-svg" viewBox="0 0 210 28" preserveAspectRatio="none" data-ref="sparkStarts"></svg>
							</div>

							<div class="spark-card">
								<div class="spark-title">Abtauungen</div>
								<div class="spark-cols">
									<div class="spark-col"><span class="spark-period">7 T</span><span class="spark-num" data-ref="ovDef7">–</span><span class="spark-sub"></span></div>
									<div class="spark-col"><span class="spark-period">30 T</span><span class="spark-num" data-ref="ovDef30">–</span><span class="spark-sub"></span></div>
								</div>
								<svg class="spark-svg" viewBox="0 0 210 28" preserveAspectRatio="none" data-ref="sparkDef"></svg>
							</div>

							<div class="spark-card">
								<div class="spark-title">Heizstab</div>
								<div class="spark-cols">
									<div class="spark-col"><span class="spark-period">7 T</span><span class="spark-num" data-ref="ovZwe7">–</span><span class="spark-sub"></span></div>
									<div class="spark-col"><span class="spark-period">30 T</span><span class="spark-num" data-ref="ovZwe30">–</span><span class="spark-sub"></span></div>
								</div>
								<svg class="spark-svg" viewBox="0 0 210 28" preserveAspectRatio="none" data-ref="sparkZwe"></svg>
							</div>

							<div class="spark-card">
								<div class="spark-title">Wärme</div>
								<div class="spark-cols">
									<div class="spark-col"><span class="spark-period">7 T</span><span class="spark-num" data-ref="ovHeat7">–</span><span class="spark-sub" data-ref="ovHeat7Sub"></span></div>
									<div class="spark-col"><span class="spark-period">30 T</span><span class="spark-num" data-ref="ovHeat30">–</span><span class="spark-sub" data-ref="ovHeat30Sub"></span></div>
								</div>
								<svg class="spark-svg" viewBox="0 0 210 28" preserveAspectRatio="none" data-ref="sparkHeat"></svg>
							</div>

							<div class="spark-card">
								<div class="spark-title">Strom</div>
								<div class="spark-cols">
									<div class="spark-col"><span class="spark-period">7 T</span><span class="spark-num" data-ref="ovElec7">–</span><span class="spark-sub"></span></div>
									<div class="spark-col"><span class="spark-period">30 T</span><span class="spark-num" data-ref="ovElec30">–</span><span class="spark-sub"></span></div>
								</div>
								<svg class="spark-svg" viewBox="0 0 210 28" preserveAspectRatio="none" data-ref="sparkElec"></svg>
							</div>

							<div class="spark-card">
								<div class="spark-title">Arbeitszahl (COP)</div>
								<div class="spark-cols">
									<div class="spark-col"><span class="spark-period">7 T</span><span class="spark-num" data-ref="ovCop7">–</span><span class="spark-sub" data-ref="ovCop7Sub"></span></div>
									<div class="spark-col"><span class="spark-period">30 T</span><span class="spark-num" data-ref="ovCop30">–</span><span class="spark-sub" data-ref="ovCop30Sub"></span></div>
								</div>
								<svg class="spark-svg" viewBox="0 0 210 28" preserveAspectRatio="none" data-ref="sparkCop"></svg>
							</div>

							<div class="spark-card">
								<div class="spark-title">Außen im Mittel</div>
								<div class="spark-cols">
									<div class="spark-col"><span class="spark-period">7 T</span><span class="spark-num" data-ref="ovAt7">–</span><span class="spark-sub"></span></div>
									<div class="spark-col"><span class="spark-period">30 T</span><span class="spark-num" data-ref="ovAt30">–</span><span class="spark-sub"></span></div>
								</div>
								<svg class="spark-svg" viewBox="0 0 210 28" preserveAspectRatio="none" data-ref="sparkAt"></svg>
							</div>
						</div>

						<div class="stock-box">
							<div class="section-head">
								<div>
									<span class="section-title">Bestand &amp; Firmware-Verlauf</span>
									<span class="muted-note" style="margin-left:8px" data-ref="ovStockMeta">–</span>
								</div>
							</div>
							<div class="fw-track" data-ref="ovFwTrack"></div>
							<div class="muted-note" data-ref="ovGapInfo">–</div>
						</div>
					</div>

					<!-- ==================== TAB 2: ZEITREIHEN ==================== -->
					<div class="hidden" data-ref="viewTimeseries" style="display:flex; flex-direction:column; gap:9px; flex:1 1 auto;">
						<div class="ts-panels" data-ref="tsChartWrap">
							<div class="ts-row temp" data-ref="tsRowTemp">
								<div class="ts-side" data-ref="tsLegendTemp"></div>
								<div class="ts-canvas-wrap"><canvas data-ref="tsCanvasTemp"></canvas></div>
							</div>
							<div class="ts-row freq" data-ref="tsRowFreq">
								<div class="ts-side">
									<div class="ts-side-head">Hz</div>
									<div class="ts-leg-btn" style="cursor:default"><span class="ts-swatch" style="background:#2563eb"></span><span>Verdichterdrehzahl</span></div>
								</div>
								<div class="ts-canvas-wrap"><canvas data-ref="tsCanvasFreq"></canvas></div>
							</div>
							<div class="ts-row sig" data-ref="tsRowSig">
								<div class="ts-side">
									<div class="ts-side-head">Signale</div>
									<div class="sig-lane-lbl">Verdichter</div>
									<div class="sig-lane-lbl">Abtauventil</div>
									<div class="sig-lane-lbl">Heizungspumpe</div>
									<div class="sig-lane-lbl">Zusätzl. Wärmeerzeuger</div>
									<div class="sig-lane-lbl">Betriebszustand</div>
								</div>
								<div class="ts-canvas-wrap"><canvas data-ref="tsCanvasSig"></canvas></div>
							</div>
							<div class="chart-tooltip" data-ref="tsTooltip"></div>
						</div>

						<div class="table-wrap hidden" data-ref="tsTableWrap"></div>
					</div>

					<!-- ==================== TAB 3: KENNZAHLEN ==================== -->
					<div class="hidden" data-ref="viewKpis" style="display:flex; flex-direction:column; gap:9px; flex:1 1 auto;">
						<div class="kpi-strip">
							<div class="ks-item"><span class="ks-val" data-ref="ksCop">–</span><span class="ks-lbl">Arbeitszahl</span></div>
							<div class="ks-item"><span class="ks-val" data-ref="ksRuntime">–</span><span class="ks-lbl" data-ref="ksRuntimeSub">Laufzeit Verdichter</span></div>
							<div class="ks-item"><span class="ks-val" data-ref="ksStarts">–</span><span class="ks-lbl">Starts</span></div>
							<div class="ks-item"><span class="ks-val" data-ref="ksDefrost">–</span><span class="ks-lbl">Abtauungen</span></div>
							<div class="ks-item"><span class="ks-val" data-ref="ksZwe">–</span><span class="ks-lbl">Heizstab</span></div>
							<div class="ks-item"><span class="ks-val" data-ref="ksHeat">–</span><span class="ks-lbl">Wärme</span></div>
							<div class="ks-item"><span class="ks-val" data-ref="ksElec">–</span><span class="ks-lbl">Strom Verdichter</span></div>
							<div class="ks-item"><span class="ks-val" data-ref="ksAt">–</span><span class="ks-lbl">Außen im Mittel</span></div>
						</div>

						<div class="kpi-charts-box" data-ref="kpiChartWrap">
							<div class="kpi-chart-panel">
								<div class="kpi-panel-head">
									<span>Außen °C</span>
									<span class="kpi-leg"><span class="kpi-dot" style="background:#64748b"></span>Mittel (mit Min/Max-Spanne)</span>
								</div>
								<div class="kpi-canvas-wrap"><canvas data-ref="kpiCanvasAt"></canvas></div>
							</div>

							<div class="kpi-chart-panel">
								<div class="kpi-panel-head">
									<span>h</span>
									<span class="kpi-leg"><span class="kpi-dot" style="background:#2563eb"></span>Heizen</span>
									<span class="kpi-leg"><span class="kpi-dot" style="background:#ea580c"></span>Warmwasser</span>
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
			</div>
		`;
		this.shadowRoot.appendChild(tpl.content.cloneNode(true));
	}

	_collectRefs() {
		super._collectRefs();
		const r = this._refs;

		// Legende für Temperaturen aufbauen
		if (r.tsLegendTemp) {
			const head = document.createElement('div');
			head.className = 'ts-side-head';
			head.textContent = '°C';
			r.tsLegendTemp.appendChild(head);

			for (const s of TEMP_SERIES) {
				const btn = document.createElement('button');
				btn.type = 'button';
				btn.className = `ts-leg-btn${this._hiddenTempKeys.has(s.key) ? ' off' : ''}`;
				btn.dataset.tempKey = s.key;
				const sw = document.createElement('span');
				sw.className = 'ts-swatch';
				sw.style.backgroundColor = s.color;
				btn.appendChild(sw);
				btn.appendChild(document.createTextNode(s.label));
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

		// Haupt-Ansichtsschalter
		r.tabSwitchGroup?.addEventListener('click', ev => {
			const btn = ev.target.closest('.sw-btn');
			if (btn?.dataset.tab) {
				this._setActiveTab(btn.dataset.tab, true);
			}
		});

		r.btnJumpTs?.addEventListener('click', () => {
			this._tsHours = 48;
			this._setActiveTab('timeseries', true);
			void this._fetchTimeseries();
		});

		r.btnJumpKpis?.addEventListener('click', () => {
			this._setActiveTab('kpis', true);
		});

		// Spur-Kippschalter (°C / Hz / Signale)
		r.trackSwitchGroup?.addEventListener('click', ev => {
			const btn = ev.target.closest('.track-switch');
			const key = btn?.dataset.trackToggle;
			if (!key || !(key in this._visibleTracks)) {
				return;
			}
			const nextVal = !this._visibleTracks[key];
			// Mindestens eine Spur bleibt aktiv
			const activeCount = Object.values(this._visibleTracks).filter(Boolean).length;
			if (!nextVal && activeCount <= 1) {
				return;
			}
			this._visibleTracks[key] = nextVal;
			this._syncToolbarState();
			this._scheduleDraw();
		});

		// Diagramm / Tabelle Schalter
		r.viewModeGroup?.addEventListener('click', ev => {
			const btn = ev.target.closest('.sw-btn');
			if (btn?.dataset.viewMode && btn.dataset.viewMode !== this._viewMode) {
				this._viewMode = btn.dataset.viewMode;
				this._syncToolbarState();
				this._scheduleDraw();
			}
		});

		// Zeitreihen Timeframes
		r.tsTfGroup?.addEventListener('click', ev => {
			const btn = ev.target.closest('.sw-btn');
			const h = Number(btn?.dataset.tsHours);
			if (Number.isFinite(h) && h > 0 && h !== this._tsHours) {
				this._tsHours = h;
				this._syncToolbarState();
				void this._fetchTimeseries();
			}
		});

		// Kennzahlen Timeframes
		r.kpiTfGroup?.addEventListener('click', ev => {
			const btn = ev.target.closest('.sw-btn');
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

		// Kennzahlen Gruppierung (Tag / Woche / Monat)
		r.groupByGroup?.addEventListener('click', ev => {
			const btn = ev.target.closest('.sw-btn');
			if (btn?.dataset.groupBy && btn.dataset.groupBy !== this._kpiGroupBy) {
				this._kpiGroupBy = btn.dataset.groupBy;
				this._syncToolbarState();
				this._renderKpisView();
			}
		});

		r.refreshBtn?.addEventListener('click', () => {
			void this._loadAllData(true);
		});

		// Hover-Interaktionen auf Zeitreihen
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

		// Hover-Interaktionen auf Kennzahlen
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

		for (const b of r.tabSwitchGroup?.querySelectorAll('.sw-btn') || []) {
			b.classList.toggle('active', b.dataset.tab === tab);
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

		for (const b of r.viewModeGroup?.querySelectorAll('.sw-btn') || []) {
			b.classList.toggle('active', b.dataset.viewMode === this._viewMode);
		}
		for (const b of r.tsTfGroup?.querySelectorAll('.sw-btn') || []) {
			b.classList.toggle('active', Number(b.dataset.tsHours) === this._tsHours);
		}
		for (const b of r.kpiTfGroup?.querySelectorAll('.sw-btn') || []) {
			b.classList.toggle('active', Number(b.dataset.kpiDays) === this._kpiDays);
		}
		for (const b of r.groupByGroup?.querySelectorAll('.sw-btn') || []) {
			b.classList.toggle('active', b.dataset.groupBy === this._kpiGroupBy);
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

	async _resolveHistoryInstance(prefix) {
		let hist = String(this._settings?.historyInstance || '').trim();
		if (!hist && typeof this.socket?.getObject === 'function') {
			try {
				const obj = await this.socket.getObject(`system.adapter.${prefix}`);
				if (obj?.native?.history_auto_config && obj?.native?.history_instance) {
					hist = String(obj.native.history_instance).trim();
				}
			} catch {
				// Standard-History-Instanz nutzen
			}
		}
		return hist;
	}

	async _queryHistory(stateId, start, end, historyInstance, aggregate, count) {
		if (!this.socket || typeof this.socket.getHistory !== 'function') {
			return [];
		}
		const opts = {
			start,
			end,
			aggregate: aggregate || 'onchange',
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

	async _loadAllData(force = false) {
		const prefix = this._getInstancePrefix();
		if (!prefix || !this.socket || !this._connected) {
			return;
		}
		const histInst = await this._resolveHistoryInstance(prefix);
		if (!force && prefix === this._lastPrefix && histInst === this._lastHistoryInst) {
			return;
		}
		this._lastPrefix = prefix;
		this._lastHistoryInst = histInst;

		const targetKpiDays = Math.max(30, this._kpiDays || 30);
		await Promise.all([this._fetchTimeseries(), this._fetchKpiHistory(targetKpiDays)]);
	}

	async _fetchTimeseries() {
		const prefix = this._getInstancePrefix();
		if (!prefix || !this.socket || this._isFetchingTs || !this._connected) {
			return;
		}
		this._isFetchingTs = true;
		const hours = this._tsHours || 48;
		const tf = TS_TIMEFRAMES.find(t => t.hours === hours) || TS_TIMEFRAMES[2];
		const end = Date.now();
		const start = end - hours * 3600000;
		const histInst = await this._resolveHistoryInstance(prefix);

		try {
			const tempPromises = TEMP_SERIES.map(s =>
				this._queryHistory(`${prefix}.${s.relId}`, start, end, histInst, tf.agg, tf.count),
			);
			const freqPromise = this._queryHistory(
				`${prefix}.Information.12_SystemInfo.pump_frequency`,
				start,
				end,
				histInst,
				tf.agg,
				tf.count,
			);
			const vdPromise = this._queryHistory(
				`${prefix}.Information.03_Outputs.VD1out`,
				start,
				end,
				histInst,
				'onchange',
				0,
			);
			const avPromise = this._queryHistory(
				`${prefix}.Information.03_Outputs.AVout`,
				start,
				end,
				histInst,
				'onchange',
				0,
			);
			const hupPromise = this._queryHistory(
				`${prefix}.Information.03_Outputs.HUPout`,
				start,
				end,
				histInst,
				'onchange',
				0,
			);
			const zwPromise = this._queryHistory(
				`${prefix}.Information.03_Outputs.ZW1out`,
				start,
				end,
				histInst,
				'onchange',
				0,
			);
			const modePromise = this._queryHistory(
				`${prefix}.Information.08_OperatingState.WP_BZ_akt`,
				start,
				end,
				histInst,
				'onchange',
				0,
			);

			const results = await Promise.all([
				...tempPromises,
				freqPromise,
				vdPromise,
				avPromise,
				hupPromise,
				zwPromise,
				modePromise,
			]);
			if (!this._connected) {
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
				mode: results[baseIdx + 5]
					.map(p => ({ ts: p.ts, val: this._toNum(p.val) }))
					.filter(p => p.val !== null),
			};
			this._tsRange = { start, end };
			this._syncToolbarState();
			if (this._activeTab === 'timeseries') {
				this._scheduleDraw();
			}
		} finally {
			this._isFetchingTs = false;
		}
	}

	async _fetchKpiHistory(days) {
		const prefix = this._getInstancePrefix();
		if (!prefix || !this.socket || this._isFetchingKpi || !this._connected) {
			return;
		}
		this._isFetchingKpi = true;
		const spanDays = Math.max(30, days);
		const end = Date.now();
		const start = startOfLocalDay(end - spanDays * 86400000);
		const histInst = await this._resolveHistoryInstance(prefix);
		const bucketCount = Math.min(1500, spanDays * 24);

		try {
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
				avPts,
				vdPts,
				modePts,
				fwPts,
			] = await Promise.all([
				this._queryHistory(
					`${prefix}.Information.01_Temperatures.temperature_outside`,
					start,
					end,
					histInst,
					'minmax',
					bucketCount,
				),
				this._queryHistory(
					`${prefix}.Information.05_OperatingHours.hours_compressor1`,
					start,
					end,
					histInst,
					'minmax',
					bucketCount,
				),
				this._queryHistory(
					`${prefix}.Information.05_OperatingHours.hours_heating`,
					start,
					end,
					histInst,
					'minmax',
					bucketCount,
				),
				this._queryHistory(
					`${prefix}.Information.05_OperatingHours.hours_warmwater`,
					start,
					end,
					histInst,
					'minmax',
					bucketCount,
				),
				this._queryHistory(
					`${prefix}.Information.05_OperatingHours.hours_2nd_heat_source1`,
					start,
					end,
					histInst,
					'minmax',
					bucketCount,
				),
				this._queryHistory(
					`${prefix}.Information.05_OperatingHours.starts_compressor1`,
					start,
					end,
					histInst,
					'minmax',
					bucketCount,
				),
				this._queryHistory(
					`${prefix}.Information.09_ThermalEnergy.thermalenergy_total`,
					start,
					end,
					histInst,
					'minmax',
					bucketCount,
				),
				this._queryHistory(
					`${prefix}.Information.09_ThermalEnergy.thermalenergy_heating`,
					start,
					end,
					histInst,
					'minmax',
					bucketCount,
				),
				this._queryHistory(
					`${prefix}.Information.09_ThermalEnergy.thermalenergy_warmwater`,
					start,
					end,
					histInst,
					'minmax',
					bucketCount,
				),
				this._queryHistory(
					`${prefix}.Information.10_Energy.energy_total`,
					start,
					end,
					histInst,
					'minmax',
					bucketCount,
				),
				this._queryHistory(`${prefix}.Information.03_Outputs.AVout`, start, end, histInst, 'onchange', 0),
				this._queryHistory(`${prefix}.Information.03_Outputs.VD1out`, start, end, histInst, 'onchange', 0),
				this._queryHistory(
					`${prefix}.Information.08_OperatingState.WP_BZ_akt`,
					start,
					end,
					histInst,
					'onchange',
					0,
				),
				this._queryHistory(
					`${prefix}.Information.12_SystemInfo.firmware_version`,
					start,
					end,
					histInst,
					'onchange',
					0,
				),
			]);

			if (!this._connected) {
				return;
			}

			const dayMap = new Map();
			for (let i = spanDays - 1; i >= 0; i--) {
				const dayTs = startOfLocalDay(end - i * 86400000);
				const key = localDateKey(dayTs);
				dayMap.set(key, {
					key,
					ts: dayTs,
					atSum: 0,
					atCount: 0,
					atMin: Infinity,
					atMax: -Infinity,
					runH: 0,
					hzH: 0,
					wwH: 0,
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
			const totalSamples = atPts.length + vdPts.length + modePts.length;
			for (const p of atPts) {
				const n = this._toNum(p.val);
				if (n === null) {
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
					.map(p => ({ ts: p.ts, val: this._toNum(p.val) }))
					.filter(p => p.val !== null && p.val >= 0);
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
				const sortedKeys = Array.from(perDayStats.keys()).sort();
				for (const k of sortedKeys) {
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

			const dRun = calcDailyCounterDeltas(hVdPts, this._values.hoursVd1, 24);
			const dHz = calcDailyCounterDeltas(hHzPts, this._values.hoursHz, 24);
			const dWw = calcDailyCounterDeltas(hWwPts, this._values.hoursWw, 24);
			const dZwe = calcDailyCounterDeltas(hZwePts, this._values.hoursZwe, 24);
			const dStarts = calcDailyCounterDeltas(startsPts, this._values.startsVd1, 200);
			const dThTot = calcDailyCounterDeltas(thTotPts, this._values.thermalTotal, 600);
			const dThHz = calcDailyCounterDeltas(thHzPts, this._values.thermalHz, 600);
			const dThWw = calcDailyCounterDeltas(thWwPts, this._values.thermalWw, 600);
			const dElTot = calcDailyCounterDeltas(elTotPts, this._values.energyTotal, 250);

			const calcEdgesAndHours = pts => {
				const edges = new Map();
				const hoursMap = new Map();
				let prevOn = false;
				let prevTs = null;
				for (const p of pts) {
					const on = this._toBool(p.val);
					const k = localDateKey(p.ts);
					if (on && !prevOn) {
						edges.set(k, (edges.get(k) || 0) + 1);
					}
					if (prevOn && prevTs !== null && p.ts > prevTs) {
						const dtH = Math.min(24, (p.ts - prevTs) / 3600000);
						hoursMap.set(k, (hoursMap.get(k) || 0) + dtH);
					}
					prevOn = on;
					prevTs = p.ts;
				}
				return { edges, hoursMap };
			};

			const avStats = calcEdgesAndHours(avPts);
			const vdStats = calcEdgesAndHours(vdPts);

			for (const [k, b] of dayMap.entries()) {
				const runH = dRun.get(k) ?? vdStats.hoursMap.get(k) ?? 0;
				let hzH = dHz.get(k) ?? 0;
				let wwH = dWw.get(k) ?? 0;
				if (hzH === 0 && wwH === 0 && runH > 0) {
					hzH = runH;
				} else if (hzH + wwH > runH && runH > 0) {
					const scale = runH / (hzH + wwH);
					hzH *= scale;
					wwH *= scale;
				}

				b.runH = runH;
				b.hzH = hzH;
				b.wwH = wwH;
				b.zweH = dZwe.get(k) ?? 0;
				b.starts = Math.round(dStarts.get(k) ?? vdStats.edges.get(k) ?? 0);
				b.defrosts = avStats.edges.get(k) || 0;

				const thA = dThTot.get(k) ?? 0;
				const thB = (dThHz.get(k) ?? 0) + (dThWw.get(k) ?? 0);
				if (thA > 0 && thB > 0) {
					b.heatMinKwh = Math.min(thA, thB);
					b.heatMaxKwh = Math.max(thA, thB);
				} else {
					const val = Math.max(thA, thB);
					b.heatMinKwh = val;
					b.heatMaxKwh = val;
				}
				b.elecKwh = dElTot.get(k) ?? 0;
			}

			this._dailyBuckets = Array.from(dayMap.values());
			this._fetchedKpiSpanDays = spanDays;

			const fwChanges = [];
			for (const p of fwPts) {
				const label = String(p.val || '').trim();
				if (!label) {
					continue;
				}
				if (fwChanges.length === 0 || fwChanges[fwChanges.length - 1].version !== label) {
					fwChanges.push({ ts: p.ts, version: label });
				}
			}
			const curFw = String(this._values.firmware || '').trim();
			if (fwChanges.length === 0 && curFw) {
				fwChanges.push({ ts: start, version: curFw });
			}
			this._fwTimeline = fwChanges;
			this._dataSpanInfo = {
				firstTs: Number.isFinite(firstTs) ? firstTs : start,
				lastTs: lastTs > 0 ? lastTs : end,
				totalSamples,
			};

			if (this._refs.dataStatusTxt) {
				const tsStr = new Date(this._dataSpanInfo.lastTs).toLocaleTimeString('de-DE', {
					hour: '2-digit',
					minute: '2-digit',
				});
				this._refs.dataStatusTxt.textContent = `Stand ${tsStr}`;
			}

			this._renderOverviewView();
			if (this._activeTab === 'kpis') {
				this._renderKpisView();
			}
		} finally {
			this._isFetchingKpi = false;
		}
	}

	/* ==================== ANSICHT 1: ÜBERSICHT RENDERING ==================== */
	_renderSparkBars(svgEl, values, colorLight, colorDark, splitLast = 7) {
		if (!svgEl) {
			return;
		}
		const n = values.length;
		if (n === 0) {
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

		const base = document.createElementNS(ns, 'line');
		base.setAttribute('x1', '0');
		base.setAttribute('x2', String(w));
		base.setAttribute('y1', '27.5');
		base.setAttribute('y2', '27.5');
		base.setAttribute('stroke', 'currentColor');
		base.setAttribute('stroke-opacity', '0.16');
		frag.appendChild(base);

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

	_renderSparkLine(svgEl, values, colorLight, colorDark, withArea = false, splitLast = 7) {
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
		const xFor = i => (i / (n - 1)) * w;
		const yFor = v => h - 3 - ((v - minV) / span) * (h - 6);

		const ns = 'http://www.w3.org/2000/svg';
		const frag = document.createDocumentFragment();
		const splitIdx = n - splitLast;
		const buildPts = subset => subset.map(p => `${xFor(p.idx).toFixed(1)},${yFor(p.v).toFixed(1)}`).join(' ');

		if (withArea) {
			const area = document.createElementNS(ns, 'polygon');
			const first = valid[0];
			const last = valid[valid.length - 1];
			area.setAttribute(
				'points',
				`${xFor(first.idx).toFixed(1)},${h} ${buildPts(valid)} ${xFor(last.idx).toFixed(1)},${h}`,
			);
			area.setAttribute('fill', colorLight);
			frag.appendChild(area);
		}

		const early = valid.filter(p => p.idx <= splitIdx);
		if (early.length >= 2) {
			const pl1 = document.createElementNS(ns, 'polyline');
			pl1.setAttribute('points', buildPts(early));
			pl1.setAttribute('fill', 'none');
			pl1.setAttribute('stroke', colorLight);
			pl1.setAttribute('stroke-width', '1.8');
			frag.appendChild(pl1);
		}

		const recent = valid.filter(p => p.idx >= splitIdx - 1);
		if (recent.length >= 2) {
			const pl2 = document.createElementNS(ns, 'polyline');
			pl2.setAttribute('points', buildPts(recent));
			pl2.setAttribute('fill', 'none');
			pl2.setAttribute('stroke', colorDark);
			pl2.setAttribute('stroke-width', '2.1');
			frag.appendChild(pl2);
		}

		svgEl.replaceChildren(frag);
	}

	_summarizeBuckets(buckets) {
		let runH = 0;
		let hzH = 0;
		let wwH = 0;
		let zweH = 0;
		let starts = 0;
		let defrosts = 0;
		let heatMin = 0;
		let heatMax = 0;
		let elec = 0;
		let atSum = 0;
		let atCnt = 0;

		for (const b of buckets) {
			runH += b.runH;
			hzH += b.hzH;
			wwH += b.wwH;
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

		const copMin = elec > 0.5 ? heatMin / elec : null;
		const copMax = elec > 0.5 ? heatMax / elec : null;
		const atAvg = atCnt > 0 ? atSum / atCnt : null;

		return { runH, hzH, wwH, zweH, starts, defrosts, heatMin, heatMax, elec, copMin, copMax, atAvg };
	}

	_renderOverviewView() {
		const r = this._refs;
		const v = this._values;

		if (r.ovLastTs) {
			r.ovLastTs.textContent = v.deviceTime ? String(v.deviceTime) : '';
		}
		if (r.ovOutTemp) {
			r.ovOutTemp.innerHTML = `${this._fmtDe(v.outsideTemp, 1)}<small>°C</small>`;
		}
		if (r.ovSupTemp) {
			r.ovSupTemp.innerHTML = `${this._fmtDe(v.supplyTemp, 1)}<small>°C</small>`;
		}
		if (r.ovRetTemp) {
			r.ovRetTemp.innerHTML = `${this._fmtDe(v.returnTemp, 1)}<small>°C</small>`;
		}
		if (r.ovDhwTemp) {
			r.ovDhwTemp.innerHTML = `${this._fmtDe(v.wwTemp, 1)}<small>°C</small>`;
		}

		const vd1 = this._toBool(v.vd1);
		const modeCode = this._toNum(v.modeCode) ?? 5;
		const modeMeta = MODE_META[modeCode] || MODE_META[5];

		if (r.ovPillComp && r.ovPillCompTxt) {
			r.ovPillComp.className = `st-pill ${vd1 ? 'running' : ''}`;
			r.ovPillCompTxt.textContent = vd1 ? 'Verdichter läuft' : 'Verdichter aus';
		}
		if (r.ovPillMode && r.ovPillModeTxt) {
			const cls = modeCode === 0 ? 'heating' : modeCode === 1 ? 'ww' : modeCode === 4 ? 'defrost' : '';
			r.ovPillMode.className = `st-pill ${cls}`;
			r.ovPillModeTxt.textContent = modeMeta.label;
		}

		const last30 = this._dailyBuckets.slice(-30);
		const last7 = last30.slice(-7);
		if (last30.length === 0) {
			return;
		}

		const s7 = this._summarizeBuckets(last7);
		const s30 = this._summarizeBuckets(last30);

		if (r.ovRun7) {
			r.ovRun7.innerHTML = `${Math.round(s7.runH)}<small>h</small>`;
		}
		if (r.ovRun7Sub) {
			r.ovRun7Sub.textContent = `davon Warmwasser ${Math.round(s7.wwH)} h`;
		}
		if (r.ovRun30) {
			r.ovRun30.innerHTML = `${Math.round(s30.runH)}<small>h</small>`;
		}
		if (r.ovRun30Sub) {
			r.ovRun30Sub.textContent = `davon Warmwasser ${Math.round(s30.wwH)} h`;
		}
		this._renderSparkBars(
			r.sparkRun,
			last30.map(b => b.runH),
			'#93c5fd',
			'#2563eb',
		);

		if (r.ovStarts7) {
			r.ovStarts7.textContent = String(s7.starts);
		}
		if (r.ovStarts30) {
			r.ovStarts30.textContent = String(s30.starts);
		}
		this._renderSparkBars(
			r.sparkStarts,
			last30.map(b => b.starts),
			'#f9a8d4',
			'#db2777',
		);

		if (r.ovDef7) {
			r.ovDef7.textContent = String(s7.defrosts);
		}
		if (r.ovDef30) {
			r.ovDef30.textContent = String(s30.defrosts);
		}
		this._renderSparkBars(
			r.sparkDef,
			last30.map(b => b.defrosts),
			'#6ee7b7',
			'#059669',
		);

		if (r.ovZwe7) {
			r.ovZwe7.innerHTML = `${this._fmtDe(s7.zweH, 1)}<small>h</small>`;
		}
		if (r.ovZwe30) {
			r.ovZwe30.innerHTML = `${this._fmtDe(s30.zweH, 1)}<small>h</small>`;
		}
		this._renderSparkBars(
			r.sparkZwe,
			last30.map(b => b.zweH),
			'#fde68a',
			'#d97706',
		);

		if (r.ovHeat7) {
			r.ovHeat7.innerHTML = `${Math.round(s7.heatMin)}<small>kWh</small>`;
		}
		if (r.ovHeat7Sub) {
			r.ovHeat7Sub.textContent = s7.heatMax > s7.heatMin + 2 ? `bis ${Math.round(s7.heatMax)} kWh` : '';
		}
		if (r.ovHeat30) {
			r.ovHeat30.innerHTML = `${Math.round(s30.heatMin)}<small>kWh</small>`;
		}
		if (r.ovHeat30Sub) {
			r.ovHeat30Sub.textContent = s30.heatMax > s30.heatMin + 2 ? `bis ${Math.round(s30.heatMax)} kWh` : '';
		}
		this._renderSparkBars(
			r.sparkHeat,
			last30.map(b => b.heatMinKwh),
			'#86efac',
			'#15803d',
		);

		if (r.ovElec7) {
			r.ovElec7.innerHTML = `${Math.round(s7.elec)}<small>kWh</small>`;
		}
		if (r.ovElec30) {
			r.ovElec30.innerHTML = `${Math.round(s30.elec)}<small>kWh</small>`;
		}
		this._renderSparkBars(
			r.sparkElec,
			last30.map(b => b.elecKwh),
			'#a5b4fc',
			'#4f46e5',
		);

		if (r.ovCop7) {
			r.ovCop7.textContent = this._fmtDe(s7.copMin, 2);
		}
		if (r.ovCop7Sub) {
			r.ovCop7Sub.textContent =
				s7.copMax !== null && s7.copMin !== null && s7.copMax > s7.copMin + 0.05
					? `bis ${this._fmtDe(s7.copMax, 2)}`
					: '';
		}
		if (r.ovCop30) {
			r.ovCop30.textContent = this._fmtDe(s30.copMin, 2);
		}
		if (r.ovCop30Sub) {
			r.ovCop30Sub.textContent =
				s30.copMax !== null && s30.copMin !== null && s30.copMax > s30.copMin + 0.05
					? `bis ${this._fmtDe(s30.copMax, 2)}`
					: '';
		}
		this._renderSparkLine(
			r.sparkCop,
			last30.map(b => (b.elecKwh > 0.2 ? b.heatMinKwh / b.elecKwh : null)),
			'rgba(22, 163, 74, 0.32)',
			'#15803d',
			true,
		);

		if (r.ovAt7) {
			r.ovAt7.innerHTML = `${this._fmtDe(s7.atAvg, 1)}<small>°C</small>`;
		}
		if (r.ovAt30) {
			r.ovAt30.innerHTML = `${this._fmtDe(s30.atAvg, 1)}<small>°C</small>`;
		}
		this._renderSparkLine(
			r.sparkAt,
			last30.map(b => (b.atCount > 0 ? b.atSum / b.atCount : null)),
			'#94a3b8',
			this._isDarkVisual() ? '#f1f5f9' : '#1c1917',
			false,
		);

		if (r.ovStockMeta) {
			const d1 = new Date(this._dataSpanInfo.firstTs).toLocaleDateString('de-DE');
			const d2 = new Date(this._dataSpanInfo.lastTs).toLocaleDateString('de-DE');
			r.ovStockMeta.textContent = `${d1} bis ${d2} · ${this._dataSpanInfo.totalSamples.toLocaleString('de-DE')} History-Einträge`;
		}
		if (r.ovFwTrack) {
			const frag = document.createDocumentFragment();
			const list = this._fwTimeline.length > 0 ? this._fwTimeline : [{ ts: 0, version: 'Luxtronik' }];
			const spanTotal = Math.max(1, this._dataSpanInfo.lastTs - this._dataSpanInfo.firstTs);
			for (let i = 0; i < list.length; i++) {
				const cur = list[i];
				const nextTs = i + 1 < list.length ? list[i + 1].ts : this._dataSpanInfo.lastTs;
				const pct =
					list.length === 1
						? 100
						: Math.max(12, ((nextTs - Math.max(cur.ts, this._dataSpanInfo.firstTs)) / spanTotal) * 100);
				const seg = document.createElement('div');
				seg.className = 'fw-seg';
				seg.style.width = `${pct.toFixed(1)}%`;
				seg.style.backgroundColor = FW_PALETTE[i % FW_PALETTE.length];
				seg.textContent = cur.version;
				seg.title = cur.version;
				frag.appendChild(seg);
			}
			r.ovFwTrack.replaceChildren(frag);
		}
		if (r.ovGapInfo) {
			const activeDays = last30.filter(b => b.atCount > 0 || b.runH > 0).length;
			r.ovGapInfo.textContent = `${activeDays} von ${last30.length} Tagen mit History-Daten erfasst`;
		}
	}

	/* ==================== ANSICHT 2: ZEITREIHEN RENDERING ==================== */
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
		const list = pts.map(p => ({ ts: p.ts, val: p.val }));
		if (liveVal !== null && liveVal !== undefined) {
			const last = list[list.length - 1];
			if (!last || last.val !== liveVal) {
				list.push({ ts: end, val: liveVal });
			}
		}
		if (list.length === 0) {
			return [];
		}
		let cur = list[0].val;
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
		let cursor = start;
		for (let i = idx; i < list.length; i++) {
			const p = list[i];
			if (p.ts > end) {
				break;
			}
			if (p.ts > cursor) {
				out.push({ start: cursor, end: p.ts, val: cur });
				cursor = p.ts;
			}
			cur = p.val;
		}
		if (cursor < end) {
			out.push({ start: cursor, end, val: cur });
		}
		return out;
	}

	_drawTimeAxis(ctx, padL, plotW, topY, start, end, isDark) {
		const span = end - start;
		const ticks = Math.max(3, Math.floor(plotW / 95));
		const stepsMin = [15, 30, 60, 120, 240, 360, 720, 1440, 2880, 4320];
		const rawMin = span / 60000 / ticks;
		const stepMs = (stepsMin.find(m => m >= rawMin) || 4320) * 60000;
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
			ctx.fillStyle = midnight ? (isDark ? '#f1f5f9' : '#1c1917') : isDark ? '#94a3b8' : '#78716c';
			ctx.font = midnight ? 'bold 10.5px sans-serif' : '10.5px sans-serif';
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
		const gridCol = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(28,25,23,0.09)';
		const axisCol = isDark ? '#94a3b8' : '#78716c';
		const padL = 38;
		const padR = 12;
		const span = end - start;

		// 1. Temperaturen (°C)
		if (this._visibleTracks.temp) {
			const cTemp = this._prepCanvas(r.tsCanvasTemp);
			if (cTemp) {
				const { ctx, w, h } = cTemp;
				const padT = 8;
				const padB = 20;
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
				const yMin = Math.floor((minV - 2) / 5) * 5;
				const yMax = Math.ceil((maxV + 2) / 5) * 5;
				const yStep = yMax - yMin > 40 ? 20 : yMax - yMin > 20 ? 10 : 5;
				const yFor = v => padT + plotH - ((v - yMin) / Math.max(1, yMax - yMin)) * plotH;

				ctx.strokeStyle = gridCol;
				ctx.fillStyle = axisCol;
				ctx.font = '10.5px sans-serif';
				ctx.textAlign = 'right';
				ctx.textBaseline = 'middle';
				for (let v = yMin; v <= yMax; v += yStep) {
					const y = Math.round(yFor(v)) + 0.5;
					ctx.beginPath();
					ctx.moveTo(padL, y);
					ctx.lineTo(padL + plotW, y);
					ctx.stroke();
					ctx.fillText(String(v), padL - 6, y);
				}
				this._drawTimeAxis(ctx, padL, plotW, padT + plotH + 4, start, end, isDark);

				ctx.save();
				ctx.beginPath();
				ctx.rect(padL, padT, plotW, plotH);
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
					ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.45)' : 'rgba(28,25,23,0.4)';
					ctx.setLineDash([3, 3]);
					ctx.beginPath();
					ctx.moveTo(this._tsHoverX, padT);
					ctx.lineTo(this._tsHoverX, padT + plotH);
					ctx.stroke();
					ctx.setLineDash([]);
				}
				ctx.restore();
			}
		}

		// 2. Verdichterdrehzahl (Hz)
		if (this._isFreqAvailable() && this._visibleTracks.freq) {
			const cFreq = this._prepCanvas(r.tsCanvasFreq);
			if (cFreq) {
				const { ctx, w, h } = cFreq;
				const padT = 8;
				const padB = 20;
				const plotW = w - padL - padR;
				const plotH = h - padT - padB;
				const xFor = ts => padL + ((ts - start) / span) * plotW;

				const maxF = Math.max(60, ...this._tsData.freq.map(p => p.val));
				const yMax = Math.ceil(maxF / 20) * 20;
				const yFor = v => padT + plotH - (Math.max(0, v) / yMax) * plotH;

				ctx.strokeStyle = gridCol;
				ctx.fillStyle = axisCol;
				ctx.font = '10.5px sans-serif';
				ctx.textAlign = 'right';
				ctx.textBaseline = 'middle';
				for (let v = 0; v <= yMax; v += 20) {
					const y = Math.round(yFor(v)) + 0.5;
					ctx.beginPath();
					ctx.moveTo(padL, y);
					ctx.lineTo(padL + plotW, y);
					ctx.stroke();
					ctx.fillText(String(v), padL - 6, y);
				}
				this._drawTimeAxis(ctx, padL, plotW, padT + plotH + 4, start, end, isDark);

				ctx.save();
				ctx.beginPath();
				ctx.rect(padL, padT, plotW, plotH);
				ctx.clip();

				const pts = this._tsData.freq;
				if (pts.length > 0) {
					ctx.beginPath();
					ctx.strokeStyle = '#2563eb';
					ctx.lineWidth = 1.8;
					ctx.moveTo(xFor(pts[0].ts), yFor(pts[0].val));
					for (let i = 1; i < pts.length; i++) {
						ctx.lineTo(xFor(pts[i].ts), yFor(pts[i].val));
					}
					ctx.stroke();
				}

				if (this._tsHoverX !== null) {
					ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.45)' : 'rgba(28,25,23,0.4)';
					ctx.setLineDash([3, 3]);
					ctx.beginPath();
					ctx.moveTo(this._tsHoverX, padT);
					ctx.lineTo(this._tsHoverX, padT + plotH);
					ctx.stroke();
					ctx.setLineDash([]);
				}
				ctx.restore();
			}
		}

		// 3. Signale & Betriebszustand
		if (this._visibleTracks.sig) {
			const cSig = this._prepCanvas(r.tsCanvasSig);
			if (cSig) {
				const { ctx, w, h } = cSig;
				const padT = 22;
				const padB = 20;
				const plotW = w - padL - padR;
				const plotH = h - padT - padB;
				const xFor = ts => padL + ((ts - start) / span) * plotW;

				this._drawTimeAxis(ctx, padL, plotW, padT + plotH + 4, start, end, isDark);

				const rowH = 15;
				const rowGap = Math.max(3, (plotH - SIGNAL_ROWS.length * rowH) / (SIGNAL_ROWS.length - 1));
				const trackBg = isDark ? 'rgba(255,255,255,0.07)' : 'rgba(28,25,23,0.08)';

				const rowData = [
					{ pts: this._tsData.vd1, live: this._toBool(this._values.vd1) ? 1 : 0 },
					{ pts: this._tsData.av, live: this._toBool(this._values.av) ? 1 : 0 },
					{ pts: this._tsData.hup, live: this._toBool(this._values.hup) ? 1 : 0 },
					{ pts: this._tsData.zw1, live: this._toBool(this._values.zw1) ? 1 : 0 },
					{ pts: this._tsData.mode, live: this._toNum(this._values.modeCode) },
				];

				for (let idx = 0; idx < SIGNAL_ROWS.length; idx++) {
					const meta = SIGNAL_ROWS[idx];
					const y = padT + idx * (rowH + rowGap);

					ctx.fillStyle = trackBg;
					ctx.fillRect(padL, y, plotW, rowH);

					const ivs = this._buildIntervals(rowData[idx].pts, rowData[idx].live, start, end);
					for (const iv of ivs) {
						const x1 = xFor(iv.start);
						const x2 = xFor(iv.end);
						const bw = Math.max(1.5, x2 - x1);

						if (meta.isMode) {
							const m = MODE_META[iv.val] || MODE_META[5];
							ctx.fillStyle = m.color;
							ctx.fillRect(x1, y, bw, rowH);
							if (bw > 22) {
								ctx.fillStyle = m.textColor;
								ctx.font = 'bold 10px sans-serif';
								ctx.textAlign = 'center';
								ctx.textBaseline = 'middle';
								ctx.fillText(String(iv.val), x1 + bw / 2, y + rowH / 2 + 0.5);
							}
						} else if (iv.val === 1) {
							ctx.fillStyle = meta.color;
							ctx.fillRect(x1, y, bw, rowH);
						}
					}
				}

				if (this._tsHoverX !== null) {
					ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.45)' : 'rgba(28,25,23,0.4)';
					ctx.setLineDash([3, 3]);
					ctx.beginPath();
					ctx.moveTo(this._tsHoverX, padT);
					ctx.lineTo(this._tsHoverX, padT + plotH);
					ctx.stroke();
					ctx.setLineDash([]);
				}
			}
		}
	}

	_lookupAt(pts, ts, stepped = false) {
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
		return p1.val + ((ts - p1.ts) / (p2.ts - p1.ts)) * (p2.val - p1.val);
	}

	_getActiveTsCanvas() {
		const r = this._refs;
		if (this._visibleTracks.temp && r.tsCanvasTemp && r.tsCanvasTemp.clientWidth > 0) {
			return r.tsCanvasTemp;
		}
		if (this._isFreqAvailable() && this._visibleTracks.freq && r.tsCanvasFreq && r.tsCanvasFreq.clientWidth > 0) {
			return r.tsCanvasFreq;
		}
		if (this._visibleTracks.sig && r.tsCanvasSig && r.tsCanvasSig.clientWidth > 0) {
			return r.tsCanvasSig;
		}
		return null;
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
		const padL = 38;
		const padR = 12;
		const plotW = canvasRect.width - padL - padR;

		if (x < padL || x > padL + plotW) {
			this._tsHoverX = null;
			r.tsTooltip.style.display = 'none';
			this._scheduleDraw();
			return;
		}

		this._tsHoverX = x;
		this._scheduleDraw();

		const ratio = (x - padL) / plotW;
		const ts = this._tsRange.start + ratio * (this._tsRange.end - this._tsRange.start);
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
				frag.appendChild(this._makeTtRow(s.color, s.label, `${this._fmtDe(val, 1, '°C')}`));
			}
		}

		if (this._isFreqAvailable()) {
			const fVal = this._lookupAt(this._tsData.freq, ts, false);
			if (fVal !== null) {
				frag.appendChild(this._makeTtRow('#2563eb', 'Verdichter', `${Math.round(fVal)} Hz`));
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
		const left = relX + 14 + ttW > wrapRect.width - 8 ? relX - ttW - 14 : relX + 14;
		r.tsTooltip.style.left = `${Math.max(8, left).toFixed(0)}px`;
		r.tsTooltip.style.top = `${Math.max(8, relY - 16).toFixed(0)}px`;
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
		const step = Math.max(1, Math.floor(basePts.length / 120));
		const showHz = this._isFreqAvailable();
		const table = document.createElement('table');
		table.className = 'dta-table';
		table.innerHTML = `<thead><tr>
			<th>Zeitpunkt</th><th>Vorlauf</th><th>Rücklauf</th><th>Warmwasser</th><th>Außen</th>${showHz ? '<th>Frequenz</th>' : ''}<th>Modus</th>
		</tr></thead>`;
		const tbody = document.createElement('tbody');

		for (let i = basePts.length - 1; i >= 0; i -= step) {
			const ts = basePts[i].ts;
			const tr = document.createElement('tr');
			const mVal = this._lookupAt(this._tsData.mode, ts, true);
			const mTxt = mVal !== null ? MODE_META[mVal]?.label || String(mVal) : '–';
			const fVal = showHz ? this._lookupAt(this._tsData.freq, ts, false) : null;
			tr.innerHTML = `
				<td>${new Date(ts).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</td>
				<td>${this._fmtDe(this._lookupAt(this._tsData.temps.supplyTemp, ts, false), 1, '°C')}</td>
				<td>${this._fmtDe(this._lookupAt(this._tsData.temps.returnTemp, ts, false), 1, '°C')}</td>
				<td>${this._fmtDe(this._lookupAt(this._tsData.temps.wwTemp, ts, false), 1, '°C')}</td>
				<td>${this._fmtDe(this._lookupAt(this._tsData.temps.outsideTemp, ts, false), 1, '°C')}</td>
				${showHz ? `<td>${fVal !== null ? `${Math.round(fVal)} Hz` : '–'}</td>` : ''}
				<td>${mTxt}</td>
			`;
			tbody.appendChild(tr);
		}
		table.appendChild(tbody);
		wrap.replaceChildren(table);
	}

	/* ==================== ANSICHT 3: KENNZAHLEN RENDERING ==================== */
	_getGroupedKpiBuckets() {
		const days = this._kpiDays || 30;
		const slice = this._dailyBuckets.slice(-days);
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
					atSum: 0,
					atCount: 0,
					atMin: Infinity,
					atMax: -Infinity,
					runH: 0,
					hzH: 0,
					wwH: 0,
					zweH: 0,
					starts: 0,
					defrosts: 0,
					heatMinKwh: 0,
					heatMaxKwh: 0,
					elecKwh: 0,
				};
				groups.set(gKey, g);
			}
			g.runH += b.runH;
			g.hzH += b.hzH;
			g.wwH += b.wwH;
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

		return Array.from(groups.values()).map(g => ({
			...g,
			atAvg: g.atCount > 0 ? g.atSum / g.atCount : null,
		}));
	}

	_renderKpisView() {
		const r = this._refs;
		const buckets = this._getGroupedKpiBuckets();
		const sum = this._summarizeBuckets(buckets);

		if (r.ksCop) {
			const copTxt =
				sum.copMax !== null && sum.copMin !== null && sum.copMax > sum.copMin + 0.05
					? `${this._fmtDe(sum.copMin, 2)} bis ${this._fmtDe(sum.copMax, 2)}`
					: this._fmtDe(sum.copMin, 2);
			r.ksCop.textContent = copTxt;
		}
		if (r.ksRuntime) {
			r.ksRuntime.innerHTML = `${Math.round(sum.runH)}<small> h</small>`;
		}
		if (r.ksRuntimeSub) {
			r.ksRuntimeSub.textContent = `Laufzeit (davon WW ${Math.round(sum.wwH)} h)`;
		}
		if (r.ksStarts) {
			r.ksStarts.textContent = String(sum.starts);
		}
		if (r.ksDefrost) {
			r.ksDefrost.textContent = String(sum.defrosts);
		}
		if (r.ksZwe) {
			r.ksZwe.innerHTML = `${this._fmtDe(sum.zweH, 1)}<small> h</small>`;
		}
		if (r.ksHeat) {
			const hTxt =
				sum.heatMax > sum.heatMin + 2
					? `${Math.round(sum.heatMin)} bis ${Math.round(sum.heatMax)}`
					: `${Math.round(sum.heatMin)}`;
			r.ksHeat.innerHTML = `${hTxt}<small> kWh</small>`;
		}
		if (r.ksElec) {
			r.ksElec.innerHTML = `${Math.round(sum.elec)}<small> kWh</small>`;
		}
		if (r.ksAt) {
			r.ksAt.innerHTML = `${this._fmtDe(sum.atAvg, 1)}<small> °C</small>`;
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
		const gridCol = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(28,25,23,0.09)';
		const axisCol = isDark ? '#94a3b8' : '#78716c';
		const padL = 34;
		const padR = 12;

		const drawXLabels = (ctx, plotW, yPos) => {
			const slotW = plotW / n;
			const every = Math.max(1, Math.ceil(46 / Math.max(8, slotW)));
			ctx.fillStyle = axisCol;
			ctx.font = '10px sans-serif';
			ctx.textAlign = 'center';
			ctx.textBaseline = 'top';
			for (let i = 0; i < n; i += every) {
				const cx = padL + (i + 0.5) * slotW;
				ctx.fillText(buckets[i].label, cx, yPos);
			}
		};

		// 1. Außen °C (Mittel + Min/Max-Band)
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
				if (Number.isFinite(b.atMin)) {
					allTemps.push(b.atMin);
				}
				if (Number.isFinite(b.atMax)) {
					allTemps.push(b.atMax);
				}
			}
			const minT = allTemps.length ? Math.floor(Math.min(0, ...allTemps) / 5) * 5 : 0;
			const maxT = allTemps.length ? Math.ceil(Math.max(20, ...allTemps) / 5) * 5 : 25;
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

			const validBand = buckets
				.map((b, i) => ({ i, min: b.atMin, max: b.atMax, avg: b.atAvg }))
				.filter(p => p.avg !== null && Number.isFinite(p.min) && Number.isFinite(p.max));

			if (validBand.length >= 2) {
				ctx.beginPath();
				for (let j = 0; j < validBand.length; j++) {
					const p = validBand[j];
					const x = padL + (p.i + 0.5) * slotW;
					if (j === 0) {
						ctx.moveTo(x, yFor(p.max));
					} else {
						ctx.lineTo(x, yFor(p.max));
					}
				}
				for (let j = validBand.length - 1; j >= 0; j--) {
					const p = validBand[j];
					const x = padL + (p.i + 0.5) * slotW;
					ctx.lineTo(x, yFor(p.min));
				}
				ctx.closePath();
				ctx.fillStyle = isDark ? 'rgba(148, 163, 184, 0.24)' : 'rgba(120, 113, 108, 0.2)';
				ctx.fill();
			}

			ctx.beginPath();
			ctx.strokeStyle = isDark ? '#f1f5f9' : '#1c1917';
			ctx.lineWidth = 1.7;
			let started = false;
			for (let i = 0; i < n; i++) {
				const v = buckets[i].atAvg;
				if (v === null) {
					continue;
				}
				const x = padL + (i + 0.5) * slotW;
				if (!started) {
					ctx.moveTo(x, yFor(v));
					started = true;
				} else {
					ctx.lineTo(x, yFor(v));
				}
			}
			ctx.stroke();

			if (this._kpiHoverIdx !== null && this._kpiHoverIdx < n) {
				ctx.fillStyle = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(28,25,23,0.07)';
				ctx.fillRect(padL + this._kpiHoverIdx * slotW, padT, slotW, plotH);
			}
		}

		// 2. Gestapelte Stunden (Heizen, Warmwasser, Heizstab)
		const cHrs = this._prepCanvas(r.kpiCanvasHours);
		if (cHrs) {
			const { ctx, w, h } = cHrs;
			const padT = 6;
			const padB = 18;
			const plotW = w - padL - padR;
			const plotH = h - padT - padB;
			const slotW = plotW / n;
			const barW = Math.max(3, Math.min(24, slotW * 0.55));

			const maxH = Math.max(10, ...buckets.map(b => b.hzH + b.wwH + b.zweH));
			const yMax = Math.ceil(maxH / 5) * 5;
			const yFor = v => padT + plotH - (v / yMax) * plotH;

			ctx.strokeStyle = gridCol;
			ctx.fillStyle = axisCol;
			ctx.font = '10px sans-serif';
			ctx.textAlign = 'right';
			ctx.textBaseline = 'middle';
			const step = yMax > 20 ? 10 : 5;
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

				if (this._kpiHoverIdx === i) {
					ctx.fillStyle = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(28,25,23,0.07)';
					ctx.fillRect(padL + i * slotW, padT, slotW, plotH);
				}

				const segs = [
					{ val: b.hzH, color: '#2563eb' },
					{ val: b.wwH, color: '#ea580c' },
					{ val: b.zweH, color: '#eab308' },
				];
				for (const seg of segs) {
					if (seg.val <= 0) {
						continue;
					}
					const bh = (seg.val / yMax) * plotH;
					ctx.fillStyle = seg.color;
					ctx.fillRect(x, curY - bh, barW, bh);
					curY -= bh;
				}
			}
		}

		// 3. Starts & Abtauungen
		const cCnt = this._prepCanvas(r.kpiCanvasCounts);
		if (cCnt) {
			const { ctx, w, h } = cCnt;
			const padT = 6;
			const padB = 18;
			const plotW = w - padL - padR;
			const plotH = h - padT - padB;
			const slotW = plotW / n;
			const singleW = Math.max(2.5, Math.min(14, slotW * 0.34));

			const maxC = Math.max(4, ...buckets.map(b => Math.max(b.starts, b.defrosts)));
			const yMax = Math.ceil(maxC / 2) * 2;
			const yFor = v => padT + plotH - (v / yMax) * plotH;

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

				if (this._kpiHoverIdx === i) {
					ctx.fillStyle = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(28,25,23,0.07)';
					ctx.fillRect(padL + i * slotW, padT, slotW, plotH);
				}

				if (b.starts > 0) {
					const bh = (b.starts / yMax) * plotH;
					ctx.fillStyle = '#ec4899';
					ctx.fillRect(cx - singleW - 1, padT + plotH - bh, singleW, bh);
				}
				if (b.defrosts > 0) {
					const bh = (b.defrosts / yMax) * plotH;
					ctx.fillStyle = '#10b981';
					ctx.fillRect(cx + 1, padT + plotH - bh, singleW, bh);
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
		const padR = 12;
		const plotW = cRect.width - padL - padR;

		if (x < padL || x > padL + plotW) {
			this._kpiHoverIdx = null;
			r.kpiTooltip.style.display = 'none';
			this._scheduleDraw();
			return;
		}

		const idx = Math.min(buckets.length - 1, Math.max(0, Math.floor(((x - padL) / plotW) * buckets.length)));
		if (idx !== this._kpiHoverIdx) {
			this._kpiHoverIdx = idx;
			this._scheduleDraw();
		}

		const b = buckets[idx];
		const cop = b.elecKwh > 0.2 ? b.heatMinKwh / b.elecKwh : null;
		const frag = document.createDocumentFragment();
		const head = document.createElement('div');
		head.className = 'tt-head';
		head.textContent = b.label;
		frag.appendChild(head);

		frag.appendChild(this._makeTtRow('#94a3b8', 'Außen Ø', this._fmtDe(b.atAvg, 1, '°C')));
		frag.appendChild(this._makeTtRow('#2563eb', 'Heizen', this._fmtDe(b.hzH, 1, 'h')));
		frag.appendChild(this._makeTtRow('#ea580c', 'Warmwasser', this._fmtDe(b.wwH, 1, 'h')));
		frag.appendChild(this._makeTtRow('#ec4899', 'Starts', String(b.starts)));
		frag.appendChild(this._makeTtRow('#10b981', 'Abtauungen', String(b.defrosts)));
		frag.appendChild(
			this._makeTtRow('#15803d', 'Wärme / Strom', `${Math.round(b.heatMinKwh)} / ${Math.round(b.elecKwh)} kWh`),
		);
		if (cop !== null) {
			frag.appendChild(this._makeTtRow('#d97706', 'Arbeitszahl', this._fmtDe(cop, 2)));
		}

		r.kpiTooltip.replaceChildren(frag);
		r.kpiTooltip.style.display = 'block';
		const relX = ev.clientX - wRect.left;
		const relY = ev.clientY - wRect.top;
		const ttW = r.kpiTooltip.offsetWidth || 200;
		const left = relX + 14 + ttW > wRect.width - 8 ? relX - ttW - 14 : relX + 14;
		r.kpiTooltip.style.left = `${Math.max(8, left).toFixed(0)}px`;
		r.kpiTooltip.style.top = `${Math.max(8, relY - 16).toFixed(0)}px`;
	}

	_renderKpiTable(buckets) {
		const wrap = this._refs.kpiTableWrap;
		if (!wrap) {
			return;
		}
		const table = document.createElement('table');
		table.className = 'dta-table';
		table.innerHTML = `<thead><tr>
			<th>Zeitraum</th><th>Außen Ø</th><th>Heizen</th><th>Warmwasser</th><th>Heizstab</th><th>Starts</th><th>Abtauungen</th><th>Wärme</th><th>Strom</th><th>COP</th>
		</tr></thead>`;
		const tbody = document.createElement('tbody');
		for (let i = buckets.length - 1; i >= 0; i--) {
			const b = buckets[i];
			const cop = b.elecKwh > 0.2 ? b.heatMinKwh / b.elecKwh : null;
			const tr = document.createElement('tr');
			tr.innerHTML = `
				<td>${b.label}</td>
				<td>${this._fmtDe(b.atAvg, 1, '°C')}</td>
				<td>${this._fmtDe(b.hzH, 1, 'h')}</td>
				<td>${this._fmtDe(b.wwH, 1, 'h')}</td>
				<td>${this._fmtDe(b.zweH, 1, 'h')}</td>
				<td>${b.starts}</td>
				<td>${b.defrosts}</td>
				<td>${this._fmtDe(b.heatMinKwh, 1, 'kWh')}</td>
				<td>${this._fmtDe(b.elecKwh, 1, 'kWh')}</td>
				<td>${this._fmtDe(cop, 2)}</td>
			`;
			tbody.appendChild(tr);
		}
		table.appendChild(tbody);
		wrap.replaceChildren(table);
	}

	_updateView() {
		const r = this._refs;
		const cfg = this._settings || {};
		if (!r.switchBar) {
			return;
		}

		this._applyCardStyle();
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

		this._renderOverviewView();
		void this._loadAllData(false);
	}
}

if (!customElements.get('luxtronik-dta-analytics')) {
	customElements.define('luxtronik-dta-analytics', LuxtronikDtaAnalytics);
}
