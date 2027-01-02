/* global ResizeObserver */
/**
 * <luxtronik-pv-cockpit>
 * V2-Transparenz-Cockpit für PV-Überschusssteuerung auf Basis von `pv_status_json`
 * plus historischer PV-Gewinn- & Anteilsanalyse (SVG-Donut, DTA-Luchs-Stil Zeitraum-Popover,
 * automatische Per-OID- & Multi-Bucket-History-Erkennung, automatischem Netz-Vorzeichen-Abgleich,
 * Tageslicht-/Autarkie-Balken, COP-Vergleich PV vs. Netz, CO₂-Ersparnis, Aktiv/Passiv-Boost-Dauer
 * & neutraler Batterie-Standby-Anzeige), ein-/ausblendbaren `(i)`-Hinweisen sowie responsivem
 * Desktop-, Tablet- und Handy-Layout für `@iobroker/web-components`.
 */
import {
	LUX_DESIGN_STYLES,
	LuxDateRangeController,
	LuxtronikBaseCard,
	luxAgeText,
	luxBadge,
	luxDateRangePickerHtml,
	luxFmt,
	luxIcon,
	luxPower,
} from './luxtronik-base.js';

const HISTORY_LIMIT = 2000;
const GAIN_REFRESH_MS = 300000;
const DONUT_RADIUS = 44;
const DONUT_CIRCUMFERENCE = 2 * Math.PI * DONUT_RADIUS;
const MIN_ENERGY_FOR_COP_KWH = 0.05;
const CO2_KG_PER_KWH = 0.38;
const DEFAULT_THERMAL_RELATIVE = 'Information.09_ThermalEnergy.thermalenergy_total';
const DEFAULT_ENERGY_RELATIVE = 'Information.10_Energy.energy_total';

const GAIN_PERIODS = [
	{ hours: 24, label: '24 h' },
	{ hours: 168, label: '7 T' },
	{ hours: 720, label: '30 T' },
];

const GAIN_COLORS = {
	pvBoost: '#10b981',
	pvDirect: '#f59e0b',
	nonPv: '#475569',
};

const PHASE_META = {
	disabled: { label: 'Deaktiviert', quality: 'missing', noteCls: '' },
	idle: { label: 'Wartet auf Überschuss', quality: 'info', noteCls: '' },
	waiting_start: { label: 'Startschwelle erreicht', quality: 'confirmed', noteCls: 'good' },
	active: { label: 'PV-Boost aktiv', quality: 'confirmed', noteCls: 'good' },
	waiting_stop: { label: 'Stopp-Verzögerung', quality: 'pending', noteCls: 'warn' },
	waiting_cycle: { label: 'Takt-Ende abwarten', quality: 'pending', noteCls: 'warn' },
	blocked_night: { label: 'Nachtsperre', quality: 'info', noteCls: 'info' },
	blocked_cutoff: { label: 'Sonnenuntergang-Sperre', quality: 'info', noteCls: 'info' },
	blocked_stale: { label: 'Sensor veraltet', quality: 'error', noteCls: 'warn' },
};

const PRIORITY_LABELS = {
	both: 'Parallel (WW + Heizung)',
	ww: 'Warmwasser zuerst',
	hz: 'Heizung zuerst',
	ww_first: 'Warmwasser zuerst',
	heating_first: 'Heizung zuerst',
};

function unitToKwhFactor(unitStr) {
	const u = String(unitStr || '')
		.trim()
		.toLowerCase();
	if (u === 'wh') {
		return 0.001;
	}
	if (u === 'mwh') {
		return 1000;
	}
	if (u === 'ws' || u === 'j') {
		return 1 / 3600000;
	}
	if (u === 'kj') {
		return 1 / 3600;
	}
	return 1;
}

function unitToWattsFactor(unitStr, fallbackUnit = 'W') {
	const u = String(unitStr || fallbackUnit || 'W')
		.trim()
		.toLowerCase();
	if (u === 'kw') {
		return 1000;
	}
	if (u === 'mw') {
		return 1000000;
	}
	return 1;
}

function isExplicitlyInternalSource(val) {
	if (val === false) {
		return true;
	}
	const s = String(val ?? '')
		.trim()
		.toLowerCase();
	return s === 'internal' || s === 'intern' || s === 'luxtronik' || s === 'off' || s === 'none';
}

function isInvertedGridSign(val) {
	if (val === -1 || val === true) {
		return true;
	}
	const s = String(val ?? '')
		.trim()
		.toLowerCase();
	return s === '-1' || s.includes('neg') || s.includes('invert');
}

function normalizeTariffToCt(rawVal) {
	if (rawVal === null || rawVal === undefined || rawVal === '' || typeof rawVal === 'boolean') {
		return null;
	}
	const n = typeof rawVal === 'number' ? rawVal : Number(String(rawVal).trim().replace(',', '.'));
	if (!Number.isFinite(n) || n <= 0) {
		return null;
	}
	return n <= 2.5 ? n * 100 : n;
}

function calcSafeCop(thermalKwh, elecKwh) {
	if (thermalKwh === null || elecKwh === null || elecKwh < MIN_ENERGY_FOR_COP_KWH) {
		return null;
	}
	const ratio = thermalKwh / elecKwh;
	return Number.isFinite(ratio) && ratio > 0 && ratio <= 15 ? ratio : null;
}

function getGainSpanParams(spanMs) {
	const hours = Math.max(1, spanMs / 3600000);
	if (hours <= 48) {
		return { aggCount: 220, maxGapMs: 3 * 3600000 };
	}
	if (hours <= 240) {
		return { aggCount: 260, maxGapMs: 6 * 3600000 };
	}
	if (hours <= 900) {
		return { aggCount: 300, maxGapMs: 12 * 3600000 };
	}
	return { aggCount: 360, maxGapMs: 24 * 3600000 };
}

class LuxtronikPvCockpit extends LuxtronikBaseCard {
	static get defaultAccent() {
		return 'emerald';
	}

	static get stateMap() {
		return {
			connected: 'info.connection',
			statusJson: 'Information.17_PV_Surplus.pv_status_json',
			boostActive: 'Information.17_PV_Surplus.pv_boost_active',
			boostSince: 'Information.17_PV_Surplus.pv_boost_active_since',
			boostLast: 'Information.17_PV_Surplus.pv_boost_last_activation',
			wwActual: 'Information.01_Temperatures.Warmwassertemperatur_Ist',
			heatingOffset: 'Settings.02_Heating.heating_temperature',
			thermalTotal: DEFAULT_THERMAL_RELATIVE,
			energyTotal: DEFAULT_ENERGY_RELATIVE,
		};
	}

	constructor() {
		super();
		this._tickInterval = null;
		this._gainRefreshTimer = null;
		this._resizeObserver = null;
		this._tickCounter = 0;
		this._lastSnapshot = null;
		this._lastRawJson = null;
		this._effectiveLayout = 'desktop';
		this._isNarrowMobile = false;

		this._whyInfoOpen = false;
		this._gainInfoOpen = false;

		this._gainHours = 24;
		this._gainHoursInitialized = false;
		this._customRange = null; // null = Live-Modus
		this._rangePicker = null;
		this._gainStart = 0;
		this._gainEnd = 0;
		this._gainFetchSeq = 0;
		this._gainLoading = false;
		this._gainError = '';
		this._gainData = null;
		this._selectedSegment = null;
		this._lastGainPrefix = '';
		this._lastGainHistSetting = '';
		this._cachedAdapterPrefix = '';
		this._cachedAdapterCfg = null;
	}

	set socket(value) {
		if (this.socket !== value) {
			this._gainFetchSeq++;
			this._cachedAdapterPrefix = '';
			this._cachedAdapterCfg = null;
			this._gainData = null;
			this._gainError = '';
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
		if (this._tickInterval) {
			globalThis.clearInterval(this._tickInterval);
		}
		this._tickInterval = globalThis.setInterval(() => {
			if (!this._connected || !this._rendered) {
				return;
			}
			this._tickCounter++;
			const timers = this._lastSnapshot?.timers;
			const hasTimer = Boolean(timers && typeof timers === 'object' && (timers.startEndsAt || timers.stopEndsAt));
			if (hasTimer) {
				this._updateTimerDisplay(this._lastSnapshot, true);
			}
			if (this._tickCounter % 15 === 0) {
				this._scheduleUpdate();
			}
		}, 1000);

		if (this._gainRefreshTimer) {
			globalThis.clearInterval(this._gainRefreshTimer);
		}
		this._gainRefreshTimer = globalThis.setInterval(() => {
			if (this._connected && this._isGainLiveMode() && this._settings?.showGainAnalytics !== false) {
				void this._fetchGainAnalytics();
			}
		}, GAIN_REFRESH_MS);

		if (this._resizeObserver) {
			this._resizeObserver.disconnect();
			this._resizeObserver = null;
		}
		if (typeof ResizeObserver !== 'undefined') {
			this._resizeObserver = new ResizeObserver(() => {
				if (this._connected) {
					this._updateResponsiveLayout();
				}
			});
			if (this._refs?.card) {
				this._resizeObserver.observe(this._refs.card);
			}
		}
	}

	disconnectedCallback() {
		this._gainFetchSeq++;
		if (this._tickInterval) {
			globalThis.clearInterval(this._tickInterval);
			this._tickInterval = null;
		}
		if (this._gainRefreshTimer) {
			globalThis.clearInterval(this._gainRefreshTimer);
			this._gainRefreshTimer = null;
		}
		if (this._resizeObserver) {
			this._resizeObserver.disconnect();
			this._resizeObserver = null;
		}
		this._rangePicker?.destroy();
		super.disconnectedCallback();
	}

	_isGainLiveMode() {
		return this._customRange === null;
	}

	_getGainWindow() {
		if (this._customRange) {
			return { start: this._customRange.start, end: this._customRange.end, isLive: false };
		}
		const end = Date.now();
		return { start: end - this._gainHours * 3600000, end, isLive: true };
	}

	_formatGainSpanText(spanMs) {
		const hours = Math.max(1, spanMs / 3600000);
		if (hours >= 48) {
			return `${Math.round(hours / 24)}-Tage`;
		}
		return `${Math.round(hours)}-h`;
	}

	_syncGainRangePicker() {
		const showPicker = this._settings?.showDateSelector !== false && this._settings?.showGainAnalytics !== false;
		const win =
			this._gainStart > 0 && this._gainEnd > this._gainStart
				? { start: this._gainStart, end: this._gainEnd, isLive: this._isGainLiveMode() }
				: this._getGainWindow();
		this._rangePicker?.sync({
			visible: showPicker,
			start: win.start,
			end: win.end,
			isLive: win.isLive,
		});
	}

	_resolveLayoutMode() {
		const cfgMode = String(this._settings?.layoutMode || 'auto')
			.trim()
			.toLowerCase();
		if (cfgMode === 'desktop' || cfgMode === 'tablet' || cfgMode === 'mobile') {
			return cfgMode;
		}
		const width = this._refs?.card?.clientWidth || this.clientWidth || 0;
		if (width > 0 && width <= 460) {
			return 'mobile';
		}
		if (width > 0 && width <= 660) {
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
		const nextNarrow = nextLayout === 'mobile' && width > 0 && width <= 350;

		const changed = nextLayout !== this._effectiveLayout || nextNarrow !== this._isNarrowMobile;
		this._effectiveLayout = nextLayout;
		this._isNarrowMobile = nextNarrow;

		if (card.dataset.layout !== nextLayout) {
			card.dataset.layout = nextLayout;
		}
		card.classList.toggle('pv-narrow', nextNarrow);
		return changed;
	}

	_parseSnapshot() {
		const meta = this._getStateMeta('statusJson', { staleAfterSec: 0 });
		if (meta.isMissing || meta.isError) {
			this._lastRawJson = null;
			this._lastSnapshot = null;
			return null;
		}
		const raw = meta.confirmedVal;
		if (raw === this._lastRawJson) {
			return this._lastSnapshot;
		}
		this._lastRawJson = raw;
		const parsed = this._parseJson(raw, null);
		if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
			const obj = parsed;
			this._lastSnapshot = obj.surplus && typeof obj.surplus === 'object' ? obj : null;
		} else {
			this._lastSnapshot = null;
		}
		return this._lastSnapshot;
	}

	_fmtPower(val, signed = false) {
		const n = this._toNum(val);
		if (n === null) {
			return '\u2013';
		}
		if (signed && n > 0) {
			return `+${luxPower(n)}`;
		}
		if (n < 0) {
			return `\u2212${luxPower(Math.abs(n))}`;
		}
		return luxPower(n);
	}

	_fmtClock(ts) {
		const n = this._toNum(ts);
		if (n === null || n <= 0) {
			return '\u2013';
		}
		return new Date(n).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
	}

	_fmtMmSs(sec) {
		const clamped = Math.max(0, Math.round(sec));
		const m = Math.floor(clamped / 60);
		const s = clamped % 60;
		return `${m}:${String(s).padStart(2, '0')}`;
	}

	_fmtDurationShort(ms) {
		const totalMin = Math.round(Math.max(0, ms) / 60000);
		if (totalMin <= 0) {
			return '0 min';
		}
		const h = Math.floor(totalMin / 60);
		const m = totalMin % 60;
		if (h > 0) {
			return m > 0 ? `${h} h ${m} min` : `${h} h`;
		}
		return `${m} min`;
	}

	_fmtDurationCompact(ms) {
		const totalMin = Math.round(Math.max(0, ms) / 60000);
		if (totalMin <= 0) {
			return '0m';
		}
		const h = Math.floor(totalMin / 60);
		const m = totalMin % 60;
		if (h > 0) {
			return m > 0 ? `${h}h ${m}m` : `${h}h`;
		}
		return `${m}m`;
	}

	_fmtKwh(val) {
		if (val === null || !Number.isFinite(val)) {
			return '\u2013';
		}
		const digits = val < 10 ? 2 : 1;
		return luxFmt(val, digits, 'kWh');
	}

	_fmtShortLastBoost(rawStr) {
		const str = String(rawStr || '').trim();
		if (!str) {
			return '';
		}
		const parsed = Date.parse(str.replace(' ', 'T'));
		if (Number.isFinite(parsed) && parsed > 0) {
			const d = new Date(parsed);
			return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}. ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
		}
		return str.length > 16 ? str.slice(0, 16) : str;
	}

	_getSnapshotAgeSec(data, stateTs) {
		const rawUpdated = data?.updatedAt;
		let ts = null;
		if (typeof rawUpdated === 'number' && Number.isFinite(rawUpdated) && rawUpdated > 0) {
			ts = rawUpdated < 1e12 ? rawUpdated * 1000 : rawUpdated;
		} else if (typeof rawUpdated === 'string' && rawUpdated.trim()) {
			const parsed = Date.parse(rawUpdated);
			if (Number.isFinite(parsed) && parsed > 0) {
				ts = parsed;
			}
		}
		if (ts === null && stateTs > 0) {
			ts = stateTs;
		}
		if (ts === null) {
			return null;
		}
		return Math.max(0, (Date.now() - ts) / 1000);
	}

	_updateTimerDisplay(data, validBalance) {
		const r = this._refs;
		if (!r?.timerVal || !r?.timerCaption) {
			return;
		}

		if (!validBalance || !data) {
			r.timerVal.textContent = '\u2013';
			r.timerCaption.textContent = 'Start gesperrt';
			return;
		}

		const timers = data.timers && typeof data.timers === 'object' ? data.timers : {};
		const boost = data.boost && typeof data.boost === 'object' ? data.boost : {};
		const phase = String(data.phase || 'idle');
		const now = Date.now();

		const startEndsAt = this._toNum(timers.startEndsAt);
		if (startEndsAt !== null && startEndsAt > 0) {
			const sec = Math.round((startEndsAt - now) / 1000);
			if (sec > 0) {
				r.timerVal.textContent = this._fmtMmSs(sec);
				r.timerCaption.textContent = 'bis zum Start';
			} else {
				r.timerVal.textContent = '0:00';
				r.timerCaption.textContent = 'warte auf Bewertung';
			}
			return;
		}

		const stopEndsAt = this._toNum(timers.stopEndsAt);
		if (stopEndsAt !== null && stopEndsAt > 0) {
			const sec = Math.round((stopEndsAt - now) / 1000);
			if (sec > 0) {
				r.timerVal.textContent = this._fmtMmSs(sec);
				r.timerCaption.textContent = boost.waitingForCycleEnd === true ? 'Takt-Schutz läuft' : 'bis zum Stopp';
			} else {
				r.timerVal.textContent = '0:00';
				r.timerCaption.textContent = 'warte auf Bestätigung';
			}
			return;
		}

		if (boost.active === true || phase === 'active') {
			const since = String(this._getStateMeta('boostSince', { staleAfterSec: 0 }).confirmedVal || '').trim();
			r.timerVal.textContent = 'Aktiv';
			r.timerCaption.textContent = since ? `seit ${since}` : 'Boost bestätigt';
			return;
		}

		if (phase === 'blocked_night' || phase === 'blocked_cutoff') {
			r.timerVal.textContent = 'Gesperrt';
			r.timerCaption.textContent = phase === 'blocked_night' ? 'Nachtsperre' : 'Sonnenstand';
			return;
		}

		r.timerVal.textContent = '\u2013';
		r.timerCaption.textContent = 'kein Timer aktiv';
	}

	// =========================================================
	// PV-GEWINN & ANTEIL (HISTORY-ANALYSE FÜR DONUT + KPIs)
	// =========================================================

	async _loadAdapterConfig(prefix, activeSocket) {
		if (this._cachedAdapterPrefix === prefix && this._cachedAdapterCfg !== null) {
			return this._cachedAdapterCfg;
		}
		const cfg = {
			historyInstance: '',
			extThermalOid: '',
			extPowerOid: '',
			gridFeedInOid: '',
			gridFeedInUnit: 'W',
			gridImportOid: '',
			gridImportUnit: 'W',
			gridInverted: false,
			gridSeparateImport: false,
			pvProdOid: '',
			pvProdUnit: 'W',
			adapterGridPriceCt: null,
			adapterFeedInCt: null,
		};
		if (typeof activeSocket?.getObject === 'function') {
			try {
				const adapterObj = await activeSocket.getObject(`system.adapter.${prefix}`);
				if (this._socket !== activeSocket) {
					return cfg;
				}
				const n = adapterObj?.native || {};
				cfg.historyInstance =
					n.history_auto_config && n.history_instance ? String(n.history_instance).trim() : '';

				const rawThermal = String(
					n.cop_oid_thermal_total || n.cop_thermal_oid || n.thermal_meter_oid || '',
				).trim();
				if (rawThermal && !isExplicitlyInternalSource(n.cop_source_thermal)) {
					cfg.extThermalOid = rawThermal;
				}

				const rawPower = String(
					n.cop_oid_power_total || n.cop_power_oid || n.cop_oid_energy_total || n.energy_meter_oid || '',
				).trim();
				if (rawPower && !isExplicitlyInternalSource(n.cop_source_power)) {
					cfg.extPowerOid = rawPower;
				}

				cfg.gridFeedInOid = String(n.pv_feed_in_dp || '').trim();
				cfg.gridFeedInUnit = String(n.pv_feed_in_unit || 'W').trim() || 'W';
				cfg.gridImportOid = String(n.pv_grid_import_dp || '').trim();
				cfg.gridImportUnit = String(n.pv_grid_import_unit || cfg.gridFeedInUnit || 'W').trim() || 'W';
				cfg.gridInverted =
					n.pv_feed_in_inverted === true ||
					n.pv_invert_feed_in === true ||
					n.pv_grid_inverted === true ||
					isInvertedGridSign(n.pv_feed_in_sign ?? n.pv_grid_sign);
				cfg.gridSeparateImport = Boolean(
					(n.pv_grid_import_separate || n.pv_grid_separate_import) && cfg.gridImportOid,
				);

				cfg.pvProdOid = String(n.pv_production_dp || '').trim();
				cfg.pvProdUnit = String(n.pv_production_unit || 'W').trim() || 'W';

				cfg.adapterGridPriceCt = normalizeTariffToCt(
					n.cop_price_fixed_eur ??
						n.cost_fixed_price ??
						n.cost_electricity_price ??
						n.electricity_price ??
						n.cost_grid_price,
				);
				cfg.adapterFeedInCt = normalizeTariffToCt(
					n.cop_pv_feed_in_tariff_eur ??
						n.cost_feed_in_tariff ??
						n.cost_pv_feed_in_tariff ??
						n.feed_in_tariff ??
						n.pv_feed_in_tariff,
				);
			} catch {
				/* Fallback */
			}
		}
		this._cachedAdapterPrefix = prefix;
		this._cachedAdapterCfg = cfg;
		return cfg;
	}

	_buildHistoryCandidatesFromMeta(explicitWidgetInst, oidMeta, adapterHistoryInst, requireExplicitLogging = false) {
		const enabledOnOid = oidMeta?.historyInstances || [];
		if (requireExplicitLogging && enabledOnOid.length === 0) {
			return [];
		}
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
		for (const inst of enabledOnOid) {
			add(inst);
		}
		if (adapterHistoryInst) {
			add(adapterHistoryInst);
		}
		if (!requireExplicitLogging) {
			add('');
		}
		return list;
	}

	async _readLiveNumericVal(oid, fallbackStateKey, activeSocket) {
		const prefix = this._getInstancePrefix();
		if (fallbackStateKey && oid === `${prefix}.${this.constructor.stateMap[fallbackStateKey]}`) {
			return this._getConfirmedNum(fallbackStateKey, { staleAfterSec: 0 });
		}
		if (!oid || typeof activeSocket?.getState !== 'function') {
			return null;
		}
		try {
			const st = await activeSocket.getState(oid);
			if (this._socket !== activeSocket || !st) {
				return null;
			}
			const q = typeof st.q === 'number' && Number.isFinite(st.q) ? st.q : 0;
			if (q >= 0x40 || st.val === null || st.val === undefined) {
				return null;
			}
			return this._toNum(st.val);
		} catch {
			return null;
		}
	}

	async _queryBoolIntervals(oid, start, end, histInstances, activeSocket, liveVal) {
		if (!oid || !activeSocket || typeof activeSocket.getHistory !== 'function' || histInstances.length === 0) {
			return { intervals: [], hasHistory: false, activations: 0, activeMs: 0 };
		}

		const parsePts = res => {
			const list = Array.isArray(res) ? res : Array.isArray(res?.result) ? res.result : [];
			return list
				.filter(p => p && typeof p.ts === 'number' && Number.isFinite(p.ts))
				.sort((a, b) => a.ts - b.ts)
				.map(p => {
					const q = typeof p.q === 'number' && Number.isFinite(p.q) ? p.q : 0;
					const bad = p.val === null || p.val === undefined || q >= 0x40;
					const tri = bad ? null : this._toTriBool(p.val);
					return { ts: p.ts, val: tri, bad: tri === null };
				});
		};

		let pts = [];
		for (const inst of histInstances) {
			const query = async opts => {
				const qOpts = { ...opts };
				if (inst) {
					qOpts.instance = inst;
				}
				try {
					const res = await activeSocket.getHistory(oid, qOpts);
					if (this._socket !== activeSocket) {
						return [];
					}
					return parsePts(res);
				} catch {
					return [];
				}
			};

			pts = await query({
				start,
				end,
				aggregate: 'onchange',
				limit: HISTORY_LIMIT,
				from: false,
				ack: false,
				q: true,
			});

			if (!pts.some(p => p.ts <= start)) {
				const anchorPts = await query({
					start: start - 7 * 24 * 3600 * 1000,
					end: start,
					aggregate: 'onchange',
					limit: 120,
					from: false,
					ack: false,
					q: true,
				});
				const before = anchorPts.filter(p => p.ts <= start);
				if (before.length > 0) {
					pts.unshift(before[before.length - 1]);
				}
			}
			if (pts.length > 0) {
				break;
			}
		}

		if (pts.length === 0) {
			return { intervals: [], hasHistory: false, activations: 0, activeMs: 0 };
		}

		const cleaned = [...pts];
		if (liveVal !== null && liveVal !== undefined) {
			const last = cleaned[cleaned.length - 1];
			if (last.ts < end && (last.bad || last.val !== liveVal)) {
				cleaned.push({ ts: end, val: liveVal, bad: false });
			}
		}

		let curVal = false;
		let curBad = true;
		let idx = 0;
		for (let i = 0; i < cleaned.length; i++) {
			if (cleaned[i].ts <= start) {
				curVal = cleaned[i].bad ? false : cleaned[i].val === true;
				curBad = cleaned[i].bad;
				idx = i + 1;
			} else {
				break;
			}
		}

		const intervals = [];
		let cursor = start;
		let activations = 0;
		let activeMs = 0;
		let prevWasTrue = !curBad && curVal;

		for (let i = idx; i < cleaned.length; i++) {
			const pt = cleaned[i];
			if (pt.ts > end) {
				break;
			}
			if (pt.ts > cursor && !curBad && curVal) {
				intervals.push({ start: cursor, end: pt.ts });
				activeMs += pt.ts - cursor;
			}
			cursor = pt.ts;
			const nextTrue = !pt.bad && pt.val === true;
			if (nextTrue && !prevWasTrue) {
				activations++;
			}
			prevWasTrue = nextTrue;
			curVal = nextTrue;
			curBad = pt.bad;
		}

		if (cursor < end && !curBad && curVal) {
			intervals.push({ start: cursor, end });
			activeMs += end - cursor;
		}
		if (activations === 0 && intervals.length > 0) {
			activations = 1;
		}

		return { intervals, hasHistory: true, activations, activeMs };
	}

	async _queryNumericSeries(oid, start, end, histInstances, activeSocket, factor, aggCount, liveRawVal = null) {
		if (!oid || !activeSocket || typeof activeSocket.getHistory !== 'function' || histInstances.length === 0) {
			return [];
		}

		const parsePts = res => {
			const list = Array.isArray(res) ? res : Array.isArray(res?.result) ? res.result : [];
			return list
				.filter(p => p && typeof p.ts === 'number' && Number.isFinite(p.ts))
				.map(p => {
					const q = typeof p.q === 'number' && Number.isFinite(p.q) ? p.q : 0;
					const bad = p.val === null || p.val === undefined || q >= 0x40;
					const num = bad ? null : this._toNum(p.val);
					return { ts: p.ts, val: num === null ? null : num * factor };
				})
				.filter(p => p.val !== null)
				.sort((a, b) => a.ts - b.ts);
		};

		const fetchFromInstance = async inst => {
			const query = async opts => {
				const qOpts = { ...opts };
				if (inst) {
					qOpts.instance = inst;
				}
				try {
					const res = await activeSocket.getHistory(oid, qOpts);
					if (this._socket !== activeSocket) {
						return [];
					}
					return parsePts(res);
				} catch {
					return [];
				}
			};

			let pts = await query({
				start,
				end,
				aggregate: 'minmax',
				count: aggCount,
				limit: HISTORY_LIMIT,
				from: false,
				ack: false,
				q: true,
			});

			if (pts.length < 2) {
				const alt = await query({
					start,
					end,
					aggregate: 'onchange',
					limit: HISTORY_LIMIT,
					from: false,
					ack: false,
					q: true,
				});
				if (alt.length > pts.length) {
					pts = alt;
				}
			}

			if (!pts.some(p => p.ts <= start)) {
				const anchor = await query({
					start: start - 7 * 24 * 3600 * 1000,
					end: start,
					aggregate: 'minmax',
					count: 32,
					limit: 160,
					from: false,
					ack: false,
					q: true,
				});
				const before = anchor.filter(p => p.ts <= start);
				if (before.length > 0) {
					pts.unshift(before[before.length - 1]);
				}
			}
			return pts;
		};

		const namedInstances = histInstances.filter(Boolean);
		let merged = [];

		if (namedInstances.length > 0) {
			const allResults = await Promise.all(namedInstances.map(inst => fetchFromInstance(inst)));
			if (this._socket !== activeSocket) {
				return [];
			}
			const byTs = new Map();
			for (const pts of allResults) {
				for (const pt of pts) {
					if (!byTs.has(pt.ts)) {
						byTs.set(pt.ts, pt.val);
					}
				}
			}
			merged = Array.from(byTs.entries())
				.map(([ts, val]) => ({ ts, val }))
				.sort((a, b) => a.ts - b.ts);
		}

		if (merged.length === 0 && histInstances.includes('')) {
			merged = await fetchFromInstance('');
			if (this._socket !== activeSocket) {
				return [];
			}
		}

		if (merged.length > 0 && liveRawVal !== null) {
			const last = merged[merged.length - 1];
			if (!last || end >= last.ts) {
				merged.push({ ts: end, val: liveRawVal * factor });
			}
		}

		return merged;
	}

	_overlapMs(aStart, aEnd, intervals) {
		let sum = 0;
		for (const iv of intervals) {
			if (iv.end <= aStart) {
				continue;
			}
			if (iv.start >= aEnd) {
				break;
			}
			const s = Math.max(aStart, iv.start);
			const e = Math.min(aEnd, iv.end);
			if (e > s) {
				sum += e - s;
			}
		}
		return sum;
	}

	_subtractIntervals(aStart, aEnd, subtractList) {
		let pieces = [{ start: aStart, end: aEnd }];
		for (const sub of subtractList) {
			if (sub.end <= aStart) {
				continue;
			}
			if (sub.start >= aEnd) {
				break;
			}
			const next = [];
			for (const p of pieces) {
				if (sub.end <= p.start || sub.start >= p.end) {
					next.push(p);
				} else {
					if (sub.start > p.start) {
						next.push({ start: p.start, end: sub.start });
					}
					if (sub.end < p.end) {
						next.push({ start: sub.end, end: p.end });
					}
				}
			}
			pieces = next;
			if (pieces.length === 0) {
				break;
			}
		}
		return pieces;
	}

	_sampleSeriesAt(pts, ts, maxGapMs) {
		if (!pts || pts.length === 0) {
			return null;
		}
		if (ts < pts[0].ts - maxGapMs || ts > pts[pts.length - 1].ts + maxGapMs) {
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
		if (!p1) {
			return null;
		}
		if (!p2 || p2.ts === p1.ts) {
			return Math.abs(ts - p1.ts) <= maxGapMs ? p1.val : null;
		}
		if (p2.ts - p1.ts > maxGapMs) {
			return null;
		}
		return p1.val + ((ts - p1.ts) / (p2.ts - p1.ts)) * (p2.val - p1.val);
	}

	_isDaytimeTs(ts) {
		const d = new Date(ts);
		const minOfDay = d.getHours() * 60 + d.getMinutes();
		const sun = this._lastSnapshot?.sun;
		if (sun?.sunriseTs && sun?.sunsetTs) {
			const sr = new Date(sun.sunriseTs);
			const ss = new Date(sun.sunsetTs);
			const srMin = sr.getHours() * 60 + sr.getMinutes();
			const ssMin = ss.getHours() * 60 + ss.getMinutes();
			if (ssMin > srMin) {
				return minOfDay >= srMin && minOfDay <= ssMin;
			}
		}
		return minOfDay >= 360 && minOfDay <= 1260;
	}

	_estimateDirectSolarFraction(
		startTs,
		endTs,
		avgWpW,
		gridPts,
		gridImportPts,
		prodPts,
		gridSeparateImport,
		maxGapMs,
	) {
		const hasGrid = Array.isArray(gridPts) && gridPts.length > 0;
		const hasImp = Array.isArray(gridImportPts) && gridImportPts.length > 0;
		const hasProd = Array.isArray(prodPts) && prodPts.length > 0;
		if (!hasGrid && !hasProd) {
			return 0;
		}

		const spanMs = Math.max(1, endTs - startTs);
		const stepMs = spanMs > 6 * 3600000 ? 15 * 60000 : 5 * 60000;
		const sampleCount = Math.max(1, Math.min(24, Math.ceil(spanMs / stepMs)));
		let sumFrac = 0;
		let validSamples = 0;

		for (let k = 0; k < sampleCount; k++) {
			const ts = startTs + ((k + 0.5) / sampleCount) * spanMs;
			const gridW = hasGrid ? this._sampleSeriesAt(gridPts, ts, maxGapMs) : null;
			const impW = hasImp ? this._sampleSeriesAt(gridImportPts, ts, maxGapMs) : null;
			const prodW = hasProd ? this._sampleSeriesAt(prodPts, ts, maxGapMs) : null;

			if (gridW === null && impW === null && prodW === null) {
				continue;
			}
			validSamples++;

			let frac = 0;
			if (prodW !== null) {
				if (prodW < 30) {
					frac = 0;
				} else if (gridSeparateImport) {
					if (impW !== null) {
						const absImp = Math.max(0, impW);
						frac = absImp <= 30 ? 1 : Math.max(0, Math.min(1, prodW / (prodW + absImp)));
					} else if (gridW !== null && gridW >= 30) {
						frac = 1;
					} else {
						const refW = avgWpW !== null && avgWpW > 100 ? avgWpW : 1800;
						frac = Math.max(0, Math.min(1, prodW / refW));
					}
				} else if (gridW !== null) {
					if (gridW >= -30) {
						frac = 1;
					} else {
						const importW = Math.abs(gridW);
						frac = Math.max(0, Math.min(1, prodW / (prodW + importW)));
					}
				} else {
					const refW = avgWpW !== null && avgWpW > 100 ? avgWpW : 1800;
					frac = Math.max(0, Math.min(1, prodW / refW));
				}
			} else if (gridW !== null && this._isDaytimeTs(ts)) {
				if (gridSeparateImport) {
					frac = gridW >= 30 ? 1 : 0;
				} else if (gridW >= -30) {
					frac = 1;
				} else if (avgWpW !== null && avgWpW > 200) {
					const importW = Math.abs(gridW);
					if (importW < avgWpW) {
						frac = Math.max(0, Math.min(1, (avgWpW - importW) / avgWpW));
					}
				}
			}
			sumFrac += frac;
		}

		return validSamples > 0 ? sumFrac / validSamples : 0;
	}

	_splitCounterEnergy(
		counterPts,
		start,
		end,
		boostIntervals,
		vd1Intervals,
		gridPts,
		gridImportPts,
		prodPts,
		gridSeparateImport,
		isElectrical,
		maxGapMs,
		fallbackWpW = null,
	) {
		if (!counterPts || counterPts.length < 2) {
			return null;
		}
		let total = 0;
		let pvBoost = 0;
		let pvDirect = 0;
		let nonPv = 0;

		for (let i = 1; i < counterPts.length; i++) {
			const p0 = counterPts[i - 1];
			const p1 = counterPts[i];
			if (p1.ts <= start || p0.ts >= end || p1.ts <= p0.ts) {
				continue;
			}
			const rawDelta = p1.val - p0.val;
			if (rawDelta <= 0) {
				continue;
			}
			const fullSpan = p1.ts - p0.ts;
			const tA = Math.max(start, p0.ts);
			const tB = Math.min(end, p1.ts);
			if (tB <= tA) {
				continue;
			}
			const deltaKwh = rawDelta * ((tB - tA) / fullSpan);
			if (deltaKwh <= 0) {
				continue;
			}
			total += deltaKwh;

			let activeSlices = [{ start: tA, end: tB }];
			if (vd1Intervals && vd1Intervals.length > 0) {
				const vdSlices = [];
				for (const iv of vd1Intervals) {
					if (iv.end <= tA) {
						continue;
					}
					if (iv.start >= tB) {
						break;
					}
					const s = Math.max(tA, iv.start);
					const e = Math.min(tB, iv.end);
					if (e > s) {
						vdSlices.push({ start: s, end: e });
					}
				}
				if (vdSlices.length > 0) {
					activeSlices = vdSlices;
				}
			}

			const activeMs = activeSlices.reduce((acc, sl) => acc + (sl.end - sl.start), 0);
			if (activeMs <= 0) {
				nonPv += deltaKwh;
				continue;
			}

			const avgWpW = isElectrical ? (deltaKwh * 3600000 * 1000) / activeMs : fallbackWpW;

			for (const sl of activeSlices) {
				const slKwh = deltaKwh * ((sl.end - sl.start) / activeMs);
				const boostMs = this._overlapMs(sl.start, sl.end, boostIntervals);
				const slMs = sl.end - sl.start;
				const boostFrac = slMs > 0 ? Math.max(0, Math.min(1, boostMs / slMs)) : 0;

				pvBoost += slKwh * boostFrac;

				if (boostFrac < 1) {
					const nonBoostPieces = this._subtractIntervals(sl.start, sl.end, boostIntervals);
					for (const piece of nonBoostPieces) {
						const pMs = piece.end - piece.start;
						const pKwh = slKwh * (pMs / slMs);
						const directFrac = this._estimateDirectSolarFraction(
							piece.start,
							piece.end,
							avgWpW,
							gridPts,
							gridImportPts,
							prodPts,
							gridSeparateImport,
							maxGapMs,
						);
						pvDirect += pKwh * directFrac;
						nonPv += pKwh * (1 - directFrac);
					}
				}
			}
		}

		return { total, pvBoost, pvDirect, nonPv };
	}

	_splitRuntime(
		vd1Intervals,
		boostIntervals,
		gridPts,
		gridImportPts,
		prodPts,
		gridSeparateImport,
		maxGapMs,
		fallbackWpW = null,
	) {
		if (!vd1Intervals || vd1Intervals.length === 0) {
			return { totalMs: 0, pvBoostMs: 0, pvDirectMs: 0, nonPvMs: 0 };
		}
		let totalMs = 0;
		let pvBoostMs = 0;
		let pvDirectMs = 0;
		let nonPvMs = 0;

		for (const iv of vd1Intervals) {
			const ms = iv.end - iv.start;
			if (ms <= 0) {
				continue;
			}
			totalMs += ms;
			const bMs = this._overlapMs(iv.start, iv.end, boostIntervals);
			pvBoostMs += bMs;

			const remPieces = this._subtractIntervals(iv.start, iv.end, boostIntervals);
			for (const p of remPieces) {
				const pMs = p.end - p.start;
				const dFrac = this._estimateDirectSolarFraction(
					p.start,
					p.end,
					fallbackWpW,
					gridPts,
					gridImportPts,
					prodPts,
					gridSeparateImport,
					maxGapMs,
				);
				pvDirectMs += pMs * dFrac;
				nonPvMs += pMs * (1 - dFrac);
			}
		}
		return { totalMs, pvBoostMs, pvDirectMs, nonPvMs };
	}

	async _fetchGainAnalytics() {
		const prefix = this._getInstancePrefix();
		const activeSocket = this._socket;
		if (!prefix || !activeSocket || !this._connected || this._settings?.showGainAnalytics === false) {
			return;
		}

		const seq = ++this._gainFetchSeq;
		const win = this._getGainWindow();
		const { start, end, isLive } = win;
		const spanMs = Math.max(60000, end - start);
		const { aggCount, maxGapMs } = getGainSpanParams(spanMs);

		this._gainStart = start;
		this._gainEnd = end;
		this._gainLoading = true;
		this._gainError = '';
		this._syncGainRangePicker();
		this._renderGainSection();

		try {
			const adapterCfg = await this._loadAdapterConfig(prefix, activeSocket);
			if (!this._connected || seq !== this._gainFetchSeq || this._socket !== activeSocket) {
				return;
			}

			const explicitHist = String(this._settings?.historyInstance || '').trim();
			const boostOid = `${prefix}.Information.17_PV_Surplus.pv_boost_active`;
			const vd1Oid = `${prefix}.Information.03_Outputs.VD1out`;
			const thermalOid = adapterCfg.extThermalOid || `${prefix}.${DEFAULT_THERMAL_RELATIVE}`;
			const energyOid = adapterCfg.extPowerOid || `${prefix}.${DEFAULT_ENERGY_RELATIVE}`;
			const fallbackThermalOid = adapterCfg.extThermalOid ? `${prefix}.${DEFAULT_THERMAL_RELATIVE}` : '';
			const fallbackEnergyOid = adapterCfg.extPowerOid ? `${prefix}.${DEFAULT_ENERGY_RELATIVE}` : '';

			const [boostMeta, vd1Meta, thermalMeta, energyMeta, gridMeta, gridImpMeta, prodMeta] = await Promise.all([
				this._getOidHistoryMeta(boostOid, activeSocket),
				this._getOidHistoryMeta(vd1Oid, activeSocket),
				this._getOidHistoryMeta(thermalOid, activeSocket),
				this._getOidHistoryMeta(energyOid, activeSocket),
				adapterCfg.gridFeedInOid
					? this._getOidHistoryMeta(adapterCfg.gridFeedInOid, activeSocket)
					: Promise.resolve({ unit: '', historyInstances: [] }),
				adapterCfg.gridSeparateImport && adapterCfg.gridImportOid
					? this._getOidHistoryMeta(adapterCfg.gridImportOid, activeSocket)
					: Promise.resolve({ unit: '', historyInstances: [] }),
				adapterCfg.pvProdOid
					? this._getOidHistoryMeta(adapterCfg.pvProdOid, activeSocket)
					: Promise.resolve({ unit: '', historyInstances: [] }),
			]);

			if (!this._connected || seq !== this._gainFetchSeq || this._socket !== activeSocket) {
				return;
			}

			const connState = this._getBoolTriState('connected', { staleAfterSec: 0 });
			const allowLive = isLive && connState !== false;
			const liveBoost = allowLive ? this._getBoolTriState('boostActive', { staleAfterSec: 0 }) : null;

			const [liveThermalRaw, liveEnergyRaw, liveGridRaw] = await Promise.all([
				allowLive ? this._readLiveNumericVal(thermalOid, 'thermalTotal', activeSocket) : Promise.resolve(null),
				allowLive ? this._readLiveNumericVal(energyOid, 'energyTotal', activeSocket) : Promise.resolve(null),
				adapterCfg.gridFeedInOid && !adapterCfg.gridSeparateImport
					? this._readLiveNumericVal(adapterCfg.gridFeedInOid, null, activeSocket)
					: Promise.resolve(null),
			]);

			if (!this._connected || seq !== this._gainFetchSeq || this._socket !== activeSocket) {
				return;
			}

			// Automatisches Vorzeichen-Matching gegen pv_status_json.surplus.netGridW (auch beim Kaltstart)
			const rawGridUnitFactor = unitToWattsFactor(gridMeta.unit, adapterCfg.gridFeedInUnit);
			let effectiveInverted = adapterCfg.gridInverted;
			let snapNetGridW = this._toNum(this._lastSnapshot?.surplus?.netGridW);
			if (
				snapNetGridW === null &&
				!adapterCfg.gridSeparateImport &&
				typeof activeSocket?.getState === 'function'
			) {
				try {
					const stSnap = await activeSocket.getState(`${prefix}.${this.constructor.stateMap.statusJson}`);
					const parsedSnap = this._parseJson(stSnap?.val, null);
					snapNetGridW = this._toNum(parsedSnap?.surplus?.netGridW);
				} catch {
					/* optional */
				}
			}
			if (
				!adapterCfg.gridSeparateImport &&
				liveGridRaw !== null &&
				snapNetGridW !== null &&
				Math.abs(liveGridRaw * rawGridUnitFactor) >= 30 &&
				Math.abs(snapNetGridW) >= 30
			) {
				effectiveInverted = liveGridRaw * rawGridUnitFactor * snapNetGridW < 0;
			}

			const boostCands = this._buildHistoryCandidatesFromMeta(
				explicitHist,
				boostMeta,
				adapterCfg.historyInstance,
				false,
			);
			const vd1Cands = this._buildHistoryCandidatesFromMeta(
				explicitHist,
				vd1Meta,
				adapterCfg.historyInstance,
				false,
			);
			const thermalCands = this._buildHistoryCandidatesFromMeta(
				explicitHist,
				thermalMeta,
				adapterCfg.historyInstance,
				false,
			);
			const energyCands = this._buildHistoryCandidatesFromMeta(
				explicitHist,
				energyMeta,
				adapterCfg.historyInstance,
				false,
			);
			const gridCands = this._buildHistoryCandidatesFromMeta(
				explicitHist,
				gridMeta,
				adapterCfg.historyInstance,
				true,
			);
			const gridImpCands = this._buildHistoryCandidatesFromMeta(
				explicitHist,
				gridImpMeta,
				adapterCfg.historyInstance,
				true,
			);
			const prodCands = this._buildHistoryCandidatesFromMeta(
				explicitHist,
				prodMeta,
				adapterCfg.historyInstance,
				true,
			);

			const gridFactor = rawGridUnitFactor * (effectiveInverted ? -1 : 1);
			const gridImpFactor = unitToWattsFactor(gridImpMeta.unit, adapterCfg.gridImportUnit);
			const prodFactor = unitToWattsFactor(prodMeta.unit, adapterCfg.pvProdUnit);

			const [boostRes, vd1Res, thermalPtsPrimary, energyPtsPrimary, gridPts, gridImportPts, prodPts] =
				await Promise.all([
					this._queryBoolIntervals(boostOid, start, end, boostCands, activeSocket, liveBoost),
					this._queryBoolIntervals(vd1Oid, start, end, vd1Cands, activeSocket, null),
					this._queryNumericSeries(
						thermalOid,
						start,
						end,
						thermalCands,
						activeSocket,
						unitToKwhFactor(thermalMeta.unit),
						aggCount,
						liveThermalRaw,
					),
					this._queryNumericSeries(
						energyOid,
						start,
						end,
						energyCands,
						activeSocket,
						unitToKwhFactor(energyMeta.unit),
						aggCount,
						liveEnergyRaw,
					),
					gridCands.length > 0
						? this._queryNumericSeries(
								adapterCfg.gridFeedInOid,
								start,
								end,
								gridCands,
								activeSocket,
								gridFactor,
								aggCount,
								null,
							)
						: Promise.resolve([]),
					gridImpCands.length > 0
						? this._queryNumericSeries(
								adapterCfg.gridImportOid,
								start,
								end,
								gridImpCands,
								activeSocket,
								gridImpFactor,
								aggCount,
								null,
							)
						: Promise.resolve([]),
					prodCands.length > 0
						? this._queryNumericSeries(
								adapterCfg.pvProdOid,
								start,
								end,
								prodCands,
								activeSocket,
								prodFactor,
								aggCount,
								null,
							)
						: Promise.resolve([]),
				]);

			if (!this._connected || seq !== this._gainFetchSeq || this._socket !== activeSocket) {
				return;
			}

			let thermalPts = thermalPtsPrimary;
			if (thermalPts.length < 2 && fallbackThermalOid) {
				const fbMeta = await this._getOidHistoryMeta(fallbackThermalOid, activeSocket);
				const fbCands = this._buildHistoryCandidatesFromMeta(
					explicitHist,
					fbMeta,
					adapterCfg.historyInstance,
					false,
				);
				const fbLive = allowLive ? this._getConfirmedNum('thermalTotal', { staleAfterSec: 0 }) : null;
				thermalPts = await this._queryNumericSeries(
					fallbackThermalOid,
					start,
					end,
					fbCands,
					activeSocket,
					unitToKwhFactor(fbMeta.unit),
					aggCount,
					fbLive,
				);
			}

			let energyPts = energyPtsPrimary;
			if (energyPts.length < 2 && fallbackEnergyOid) {
				const fbMeta = await this._getOidHistoryMeta(fallbackEnergyOid, activeSocket);
				const fbCands = this._buildHistoryCandidatesFromMeta(
					explicitHist,
					fbMeta,
					adapterCfg.historyInstance,
					false,
				);
				const fbLive = allowLive ? this._getConfirmedNum('energyTotal', { staleAfterSec: 0 }) : null;
				energyPts = await this._queryNumericSeries(
					fallbackEnergyOid,
					start,
					end,
					fbCands,
					activeSocket,
					unitToKwhFactor(fbMeta.unit),
					aggCount,
					fbLive,
				);
			}

			if (!this._connected || seq !== this._gainFetchSeq || this._socket !== activeSocket) {
				return;
			}

			const energySplit = this._splitCounterEnergy(
				energyPts,
				start,
				end,
				boostRes.intervals,
				vd1Res.intervals,
				gridPts,
				gridImportPts,
				prodPts,
				adapterCfg.gridSeparateImport,
				true,
				maxGapMs,
			);
			const fallbackWpW =
				energySplit && energySplit.total > 0 && vd1Res.activeMs > 0
					? (energySplit.total * 3600000 * 1000) / vd1Res.activeMs
					: null;
			const thermalSplit = this._splitCounterEnergy(
				thermalPts,
				start,
				end,
				boostRes.intervals,
				vd1Res.intervals,
				gridPts,
				gridImportPts,
				prodPts,
				adapterCfg.gridSeparateImport,
				false,
				maxGapMs,
				fallbackWpW,
			);
			const runtimeSplit = this._splitRuntime(
				vd1Res.intervals,
				boostRes.intervals,
				gridPts,
				gridImportPts,
				prodPts,
				adapterCfg.gridSeparateImport,
				maxGapMs,
				fallbackWpW,
			);

			let boostRunningMs = 0;
			if (vd1Res.hasHistory && boostRes.intervals.length > 0) {
				for (const iv of boostRes.intervals) {
					boostRunningMs += this._overlapMs(iv.start, iv.end, vd1Res.intervals);
				}
			}
			boostRunningMs = Math.min(boostRes.activeMs, boostRunningMs);
			const boostPassiveMs = Math.max(0, boostRes.activeMs - boostRunningMs);

			const maxValOf = pts => {
				if (!pts || pts.length === 0) {
					return null;
				}
				let m = -Infinity;
				for (const p of pts) {
					if (p.val > m) {
						m = p.val;
					}
				}
				return Number.isFinite(m) ? m : null;
			};

			this._gainData = {
				spanMs,
				thermalSplit,
				energySplit,
				runtimeSplit,
				boostActivations: boostRes.activations,
				boostActiveMs: boostRes.activeMs,
				boostRunningMs,
				boostPassiveMs,
				hasBoostHistory: boostRes.hasHistory,
				hasVd1History: vd1Res.hasHistory,
				hasDirectSolarDetection: gridPts.length >= 2 || prodPts.length >= 2,
				gridPtsCount: gridPts.length,
				prodPtsCount: prodPts.length,
				gridMaxW: maxValOf(gridPts),
				prodMaxW: maxValOf(prodPts),
				gridSignInverted: effectiveInverted,
				adapterGridPriceCt: adapterCfg.adapterGridPriceCt,
				adapterFeedInCt: adapterCfg.adapterFeedInCt,
			};
		} catch (err) {
			if (seq === this._gainFetchSeq) {
				this._gainError =
					err && typeof err.message === 'string' ? err.message : 'Fehler beim Laden der PV-Historie';
			}
		} finally {
			if (this._connected && seq === this._gainFetchSeq) {
				this._gainLoading = false;
				this._syncGainRangePicker();
				this._renderGainSection();
			}
		}
	}

	_getTariffInfo() {
		const cfg = this._settings || {};
		const rawGrid = this._toNum(cfg.gridPriceCt);
		const rawFeed = this._toNum(cfg.feedInTariffCt);
		const gridCt =
			rawGrid !== null && rawGrid > 0
				? rawGrid
				: rawGrid === 0
					? (this._gainData?.adapterGridPriceCt ?? null)
					: (this._gainData?.adapterGridPriceCt ?? 32);
		const feedInCt = rawFeed !== null && rawFeed >= 0 ? rawFeed : (this._gainData?.adapterFeedInCt ?? 8.2);

		if (gridCt === null || gridCt <= 0) {
			return { gridCt: null, feedInCt, advantageCt: null };
		}
		const advantageCt = Math.max(0, gridCt - feedInCt);
		return { gridCt, feedInCt, advantageCt };
	}

	_syncGainPeriodButtons() {
		const isLive = this._isGainLiveMode();
		const buttons = this.shadowRoot?.querySelectorAll('.gain-tf-btn') || [];
		for (const btn of buttons) {
			const active = isLive && parseInt(btn.dataset.hours, 10) === this._gainHours;
			btn.setAttribute('aria-pressed', String(active));
			btn.classList.toggle('active', active);
		}
	}

	_renderDaylightBar(autarkyPct) {
		const r = this._refs;
		if (!r?.daylightWrap || !r.daylightFill || !r.daylightText || !r.daylightAutarky) {
			return;
		}
		const showBar = this._settings?.showDaylightBar !== false;
		r.daylightWrap.classList.toggle('hidden', !showBar);
		if (!showBar) {
			return;
		}

		const sun = this._lastSnapshot?.sun && typeof this._lastSnapshot.sun === 'object' ? this._lastSnapshot.sun : {};
		const sr = this._toNum(sun.sunriseTs);
		const ss = this._toNum(sun.sunsetTs);

		r.daylightAutarky.textContent = autarkyPct !== null ? `Autarkie ${autarkyPct} %` : 'Autarkie \u2013';

		if (sr && ss && ss > sr) {
			const now = Date.now();
			const totalMs = ss - sr;
			const srTxt = this._fmtClock(sr);
			const ssTxt = this._fmtClock(ss);

			if (now < sr) {
				r.daylightFill.style.width = '0%';
				r.daylightFill.className = 'pv-daylight-fill night';
				r.daylightText.textContent = `PV-Fenster ${srTxt}\u2013${ssTxt} · Start in ${this._fmtDurationShort(sr - now)}`;
			} else if (now <= ss) {
				const pct = Math.max(0, Math.min(100, ((now - sr) / totalMs) * 100));
				r.daylightFill.style.width = `${pct.toFixed(1)}%`;
				r.daylightFill.className = `pv-daylight-fill ${sun.status === 'cutoff' ? 'warn' : 'day'}`;
				r.daylightText.textContent = `PV-Fenster ${srTxt}\u2013${ssTxt} · noch ${this._fmtDurationShort(ss - now)}`;
			} else {
				r.daylightFill.style.width = '100%';
				r.daylightFill.className = 'pv-daylight-fill night';
				r.daylightText.textContent = `PV-Fenster ${srTxt}\u2013${ssTxt} · beendet`;
			}
		} else {
			r.daylightFill.style.width = autarkyPct !== null ? `${Math.max(0, Math.min(100, autarkyPct))}%` : '0%';
			r.daylightFill.className = 'pv-daylight-fill day';
			r.daylightText.textContent = 'PV-Anteil im Zeitraum';
		}
	}

	_renderGainSection() {
		const r = this._refs;
		if (!r?.gainWrap) {
			return;
		}
		const cfg = this._settings || {};
		const showGain = cfg.showGainAnalytics !== false;
		r.gainWrap.classList.toggle('hidden', !showGain);
		if (!showGain) {
			return;
		}

		this._syncGainPeriodButtons();
		this._syncGainRangePicker();

		if (r.gainExtras) {
			r.gainExtras.classList.toggle('hidden', cfg.showCopCo2Extras === false);
		}
		if (r.gainInfoBtn) {
			r.gainInfoBtn.classList.toggle('warn', Boolean(this._gainError));
			r.gainInfoBtn.setAttribute('aria-expanded', String(this._gainInfoOpen));
		}

		const d = this._gainData;
		if (this._gainLoading && !d) {
			this._renderDaylightBar(null);
			if (r.donutPct) {
				r.donutPct.textContent = '\u2026';
				r.donutPct.style.color = '';
			}
			if (r.donutLbl) {
				r.donutLbl.textContent = 'lade';
			}
			if (r.gainSourceNote) {
				r.gainSourceNote.textContent = 'Lade PV-Auswertung aus History …';
				r.gainSourceNote.classList.toggle('hidden', !this._gainInfoOpen);
			}
			return;
		}

		const hasAnyData = Boolean(
			d &&
			(d.thermalSplit || d.energySplit || (d.hasVd1History && d.runtimeSplit.totalMs > 0) || d.hasBoostHistory),
		);

		if (!hasAnyData) {
			this._setDonutSegments([]);
			this._renderDaylightBar(null);
			if (r.donutPct) {
				r.donutPct.textContent = '\u2013';
				r.donutPct.style.color = '';
			}
			if (r.donutLbl) {
				r.donutLbl.textContent = this._gainError ? 'Fehler' : 'keine Daten';
			}
			if (r.gainLegend) {
				r.gainLegend.replaceChildren();
			}
			if (r.gainCopCompare) {
				r.gainCopCompare.textContent = 'PV \u2013 · Netz \u2013';
			}
			if (r.gainCo2Val) {
				r.gainCo2Val.textContent = '\u2013';
				r.gainCo2Val.classList.remove('pos');
			}
			if (r.gainHeatVal) {
				r.gainHeatVal.textContent = '\u2013';
				r.gainHeatVal.classList.remove('pos');
			}
			if (r.gainHeatSub) {
				r.gainHeatSub.textContent = 'keine Zähler-Historie';
			}
			if (r.gainElecVal) {
				r.gainElecVal.textContent = '\u2013';
				r.gainElecVal.classList.remove('pos');
			}
			if (r.gainElecSub) {
				r.gainElecSub.textContent = 'keine Zähler-Historie';
			}
			if (r.gainSaveVal) {
				r.gainSaveVal.textContent = '\u2013';
				r.gainSaveVal.classList.remove('pos');
			}
			if (r.gainSaveSub) {
				r.gainSaveSub.textContent = 'History erforderlich';
			}
			if (r.gainBoostVal) {
				r.gainBoostVal.textContent = '\u2013';
				r.gainBoostVal.classList.remove('pos');
			}
			if (r.gainBoostSub) {
				const lastStr = this._fmtShortLastBoost(
					this._getStateMeta('boostLast', { staleAfterSec: 0 }).confirmedVal,
				);
				r.gainBoostSub.textContent = lastStr ? `Zuletzt: ${lastStr}` : 'keine Boost-Historie';
			}
			if (r.gainSourceNote) {
				r.gainSourceNote.textContent = this._gainError
					? `Fehler bei PV-Auswertung: ${this._gainError}`
					: 'Für den PV-Anteil bitte History-Logging in den Adapter-Einstellungen („History- & Bucket-Zuweisung“) aktivieren.';
				r.gainSourceNote.classList.toggle('hidden', !this._gainInfoOpen);
			}
			return;
		}

		let basisType = 'runtime';
		let totalVal = d.runtimeSplit.totalMs / 3600000;
		let boostVal = d.runtimeSplit.pvBoostMs / 3600000;
		let directVal = d.runtimeSplit.pvDirectMs / 3600000;
		let nonPvVal = d.runtimeSplit.nonPvMs / 3600000;
		let unitLabel = 'h';

		if (d.energySplit && d.energySplit.total > 0) {
			basisType = 'energy';
			totalVal = d.energySplit.total;
			boostVal = d.energySplit.pvBoost;
			directVal = d.energySplit.pvDirect;
			nonPvVal = d.energySplit.nonPv;
			unitLabel = 'kWh Strom';
		} else if (d.thermalSplit && d.thermalSplit.total > 0) {
			basisType = 'thermal';
			totalVal = d.thermalSplit.total;
			boostVal = d.thermalSplit.pvBoost;
			directVal = d.thermalSplit.pvDirect;
			nonPvVal = d.thermalSplit.nonPv;
			unitLabel = 'kWh Wärme';
		}

		const pvTotalVal = boostVal + directVal;
		const pvSharePct = totalVal > 0 ? Math.round((pvTotalVal / totalVal) * 100) : 0;
		this._renderDaylightBar(totalVal > 0 ? pvSharePct : null);

		const segments = [];
		if (totalVal > 0) {
			if (boostVal > 0.0005) {
				segments.push({
					key: 'pvBoost',
					label: 'PV-Boost',
					color: GAIN_COLORS.pvBoost,
					val: boostVal,
					frac: boostVal / totalVal,
				});
			}
			if (directVal > 0.0005) {
				segments.push({
					key: 'pvDirect',
					label: 'Direkt-PV',
					color: GAIN_COLORS.pvDirect,
					val: directVal,
					frac: directVal / totalVal,
				});
			}
			if (nonPvVal > 0.0005 || segments.length === 0) {
				segments.push({
					key: 'nonPv',
					label: d.hasDirectSolarDetection ? 'Ohne PV' : 'Ohne Boost',
					color: GAIN_COLORS.nonPv,
					val: nonPvVal,
					frac: Math.max(0, nonPvVal / totalVal),
				});
			}
		}

		this._setDonutSegments(segments);

		const activeSeg = this._selectedSegment ? segments.find(s => s.key === this._selectedSegment) : null;
		if (r.donutPct && r.donutLbl) {
			if (totalVal <= 0) {
				r.donutPct.textContent = '0 %';
				r.donutLbl.textContent = 'kein Betrieb';
				r.donutPct.style.color = '';
			} else if (activeSeg) {
				r.donutPct.textContent = `${Math.round(activeSeg.frac * 100)} %`;
				r.donutLbl.textContent = activeSeg.label;
				r.donutPct.style.color = activeSeg.key === 'nonPv' ? '' : activeSeg.color;
			} else {
				r.donutPct.textContent = `${pvSharePct} %`;
				r.donutLbl.textContent = basisType === 'runtime' ? 'Laufzeit PV' : 'PV-Anteil';
				r.donutPct.style.color = pvSharePct > 0 ? GAIN_COLORS.pvBoost : '';
			}
		}

		if (r.gainLegend) {
			const legItems = [
				{
					key: 'pvBoost',
					label: 'PV-Boost',
					color: GAIN_COLORS.pvBoost,
					pct: totalVal > 0 ? Math.round((boostVal / totalVal) * 100) : 0,
					val: boostVal,
					desc: 'Aktiv durch PV-Boost angesteuert',
				},
				...(d.hasDirectSolarDetection || directVal > 0.0005
					? [
							{
								key: 'pvDirect',
								label: 'Direkt-PV',
								color: GAIN_COLORS.pvDirect,
								pct: totalVal > 0 ? Math.round((directVal / totalVal) * 100) : 0,
								val: directVal,
								desc: 'Normaler Takt mit direkt genutztem Solarstrom',
							},
						]
					: []),
				{
					key: 'nonPv',
					label: d.hasDirectSolarDetection ? 'Ohne PV' : 'Ohne Boost',
					color: GAIN_COLORS.nonPv,
					pct: totalVal > 0 ? Math.round((nonPvVal / totalVal) * 100) : 0,
					val: nonPvVal,
					desc: 'Betrieb ohne PV-Anteil',
				},
			];

			const frag = document.createDocumentFragment();
			for (const item of legItems) {
				const btn = document.createElement('button');
				btn.type = 'button';
				btn.className = `pv-leg-chip${this._selectedSegment === item.key ? ' active' : ''}`;
				btn.dataset.seg = item.key;
				const valStr =
					basisType === 'runtime'
						? this._fmtDurationShort(item.val * 3600000)
						: `${luxFmt(item.val, item.val < 10 ? 2 : 1)} ${unitLabel}`;
				btn.title = `${item.label}: ${valStr} (${item.pct} %) · ${item.desc}`;

				const left = document.createElement('span');
				left.className = 'pv-leg-left';
				const dot = document.createElement('span');
				dot.className = 'pv-leg-dot';
				dot.style.backgroundColor = item.color;
				const lbl = document.createElement('span');
				lbl.textContent = item.label;
				left.appendChild(dot);
				left.appendChild(lbl);

				const pctEl = document.createElement('span');
				pctEl.className = 'pv-leg-pct';
				pctEl.textContent = `${item.pct} %`;

				btn.appendChild(left);
				btn.appendChild(pctEl);
				frag.appendChild(btn);
			}
			r.gainLegend.replaceChildren(frag);
		}

		const heatPv = d.thermalSplit ? d.thermalSplit.pvBoost + d.thermalSplit.pvDirect : null;
		const heatNonPv = d.thermalSplit ? d.thermalSplit.nonPv : null;
		const heatTotal = d.thermalSplit ? d.thermalSplit.total : null;

		const elecPv = d.energySplit ? d.energySplit.pvBoost + d.energySplit.pvDirect : null;
		const elecNonPv = d.energySplit ? d.energySplit.nonPv : null;
		const elecTotal = d.energySplit ? d.energySplit.total : null;

		const copPv = calcSafeCop(heatPv, elecPv);
		const copNonPv = calcSafeCop(heatNonPv, elecNonPv);

		if (r.gainCopCompare) {
			const pvStr = copPv !== null ? luxFmt(copPv, 2) : '\u2013';
			const netStr = copNonPv !== null ? luxFmt(copNonPv, 2) : '\u2013';
			r.gainCopCompare.innerHTML = `<span class="pv-cop-pv${copPv !== null ? ' active' : ''}">PV ${pvStr}</span> <span class="lux-muted">·</span> <span>Netz ${netStr}</span>`;
		}
		if (r.gainCo2Val) {
			if (elecPv !== null) {
				const co2Kg = elecPv * CO2_KG_PER_KWH;
				r.gainCo2Val.textContent = luxFmt(co2Kg, co2Kg < 10 ? 2 : 1, 'kg');
				r.gainCo2Val.classList.toggle('pos', co2Kg >= 0.05);
			} else {
				r.gainCo2Val.textContent = '\u2013';
				r.gainCo2Val.classList.remove('pos');
			}
		}

		if (r.gainHeatVal && r.gainHeatSub) {
			r.gainHeatVal.textContent = this._fmtKwh(heatPv);
			r.gainHeatVal.classList.toggle('pos', heatPv !== null && heatPv > 0.05);
			r.gainHeatSub.textContent =
				heatTotal !== null ? `von ${this._fmtKwh(heatTotal)} gesamt` : 'keine WMZ-Historie';
		}

		if (r.gainElecVal && r.gainElecSub) {
			r.gainElecVal.textContent = this._fmtKwh(elecPv);
			r.gainElecVal.classList.toggle('pos', elecPv !== null && elecPv > 0.02);
			r.gainElecSub.textContent =
				elecTotal !== null ? `von ${this._fmtKwh(elecTotal)} gesamt` : 'keine Strom-Historie';
		}

		const tariff = this._getTariffInfo();
		if (r.gainSaveVal && r.gainSaveSub) {
			if (elecPv !== null && tariff.advantageCt !== null) {
				const euro = (elecPv * tariff.advantageCt) / 100;
				r.gainSaveVal.textContent = luxFmt(euro, 2, '€');
				r.gainSaveVal.classList.toggle('pos', euro >= 0.01);
				r.gainSaveSub.textContent = `bei ${luxFmt(tariff.advantageCt, 1)} ct/kWh Vorteil`;
			} else if (tariff.advantageCt === null) {
				r.gainSaveVal.textContent = '\u2013';
				r.gainSaveVal.classList.remove('pos');
				r.gainSaveSub.textContent = 'Tarif in Einstellungen';
			} else {
				r.gainSaveVal.textContent = '\u2013';
				r.gainSaveVal.classList.remove('pos');
				r.gainSaveSub.textContent = 'benötigt Strom-Historie';
			}
		}

		if (r.gainBoostVal && r.gainBoostSub) {
			const boostTile = r.gainBoostVal.closest?.('.pv-gain-kpi');
			if (d.hasBoostHistory) {
				r.gainBoostVal.textContent = `${d.boostActivations}× · ${this._fmtDurationShort(d.boostActiveMs)}`;
				r.gainBoostVal.classList.toggle('pos', d.boostActivations > 0);
				if (d.boostActivations > 0 && d.hasVd1History) {
					r.gainBoostSub.innerHTML = `<span class="pv-boost-act">Aktiv ${this._fmtDurationCompact(d.boostRunningMs)}</span> · Passiv ${this._fmtDurationCompact(d.boostPassiveMs)}`;
					if (boostTile) {
						boostTile.title = `PV-Boosts gesamt: ${d.boostActivations}× (${this._fmtDurationShort(d.boostActiveMs)}) · Aktiv (Verdichter EIN): ${this._fmtDurationShort(d.boostRunningMs)} · Passiv (Standby / Ziel erreicht): ${this._fmtDurationShort(d.boostPassiveMs)}`;
					}
				} else if (d.boostActivations > 0) {
					r.gainBoostSub.textContent = `aktiv im ${this._formatGainSpanText(d.spanMs)}-Fenster`;
					if (boostTile) {
						boostTile.title = '';
					}
				} else {
					const lastStr = this._fmtShortLastBoost(
						this._getStateMeta('boostLast', { staleAfterSec: 0 }).confirmedVal,
					);
					r.gainBoostSub.textContent = lastStr ? `Zuletzt: ${lastStr}` : 'kein Boost im Fenster';
					if (boostTile) {
						boostTile.title = '';
					}
				}
			} else {
				r.gainBoostVal.textContent = '\u2013';
				r.gainBoostVal.classList.remove('pos');
				const lastStr = this._fmtShortLastBoost(
					this._getStateMeta('boostLast', { staleAfterSec: 0 }).confirmedVal,
				);
				r.gainBoostSub.textContent = lastStr ? `Zuletzt: ${lastStr}` : 'keine Boost-Historie';
				if (boostTile) {
					boostTile.title = '';
				}
			}
		}

		if (r.gainSourceNote) {
			const basisText =
				basisType === 'energy'
					? 'Stromzähler'
					: basisType === 'thermal'
						? 'Wärmezähler'
						: 'Verdichter-Laufzeit';
			const signText = d.gridSignInverted ? 'invertiert' : 'normal';
			const gridPeak = d.gridMaxW !== null ? `, max ${this._fmtPower(d.gridMaxW, true)}` : '';
			const prodPeak = d.prodMaxW !== null ? ` (max ${luxPower(d.prodMaxW)})` : '';
			r.gainSourceNote.textContent = `Donut-Basis: ${basisText} · Direkt-PV-Daten: Netz ${d.gridPtsCount || 0} Pkt. (${signText}${gridPeak}), PV-Erzeugung ${d.prodPtsCount || 0} Pkt.${prodPeak} · CO₂-Schätzung mit ${luxFmt(CO2_KG_PER_KWH, 2)} kg/kWh.`;
			r.gainSourceNote.classList.toggle('hidden', !this._gainInfoOpen);
		}
	}

	_setDonutSegments(segments) {
		const group = this._refs?.donutSegments;
		if (!group) {
			return;
		}
		const svgNs = 'http://www.w3.org/2000/svg';
		const frag = document.createDocumentFragment();
		let cumFrac = 0;

		for (const seg of segments) {
			const dashLen = Math.max(0.5, seg.frac * DONUT_CIRCUMFERENCE);
			const circle = document.createElementNS(svgNs, 'circle');
			circle.setAttribute('cx', '60');
			circle.setAttribute('cy', '60');
			circle.setAttribute('r', String(DONUT_RADIUS));
			circle.setAttribute('fill', 'none');
			circle.setAttribute('stroke', seg.color);
			circle.setAttribute('stroke-width', this._selectedSegment === seg.key ? '15.5' : '13');
			circle.setAttribute('stroke-dasharray', `${dashLen.toFixed(2)} ${DONUT_CIRCUMFERENCE.toFixed(2)}`);
			circle.setAttribute('stroke-dashoffset', (-cumFrac * DONUT_CIRCUMFERENCE).toFixed(2));
			circle.setAttribute('transform', 'rotate(-90 60 60)');
			circle.setAttribute('class', 'pv-donut-seg');
			circle.dataset.seg = seg.key;
			if (this._selectedSegment && this._selectedSegment !== seg.key) {
				circle.setAttribute('opacity', '0.45');
			}
			frag.appendChild(circle);
			cumFrac += seg.frac;
		}
		group.replaceChildren(frag);
	}

	_resetDisplay() {
		const r = this._refs;
		if (r.prodMeta) {
			r.prodMeta.textContent = 'PV \u2013';
			r.prodMeta.classList.remove('active', 'warn');
			r.prodMeta.title = '';
		}
		if (r.flowGridVal) {
			r.flowGridVal.textContent = '\u2013';
			r.flowGridVal.className = 'pv-flow-val';
		}
		if (r.flowGridSub) {
			r.flowGridSub.textContent = 'ungültige Bilanz';
		}
		if (r.flowBatBox) {
			r.flowBatBox.title = '';
		}
		if (r.flowBatVal) {
			r.flowBatVal.textContent = '\u2013';
			r.flowBatVal.className = 'pv-flow-val';
		}
		if (r.flowBatSub) {
			r.flowBatSub.textContent = 'keine Daten';
		}
		if (r.flowWpVal) {
			r.flowWpVal.textContent = '\u2013';
		}
		if (r.flowWpSub) {
			r.flowWpSub.textContent = 'keine Daten';
		}
		if (r.decisionVal) {
			r.decisionVal.textContent = '\u2013';
		}
		if (r.timerVal) {
			r.timerVal.textContent = '\u2013';
		}
		if (r.timerCaption) {
			r.timerCaption.textContent = 'Start gesperrt';
		}
		if (r.threshFill) {
			r.threshFill.style.width = '0%';
			r.threshFill.className = 'pv-fill';
		}
		if (r.lblStop) {
			r.lblStop.textContent = 'Stopp \u2013';
		}
		if (r.lblStart) {
			r.lblStart.textContent = 'Start \u2013';
		}
		if (r.wwTargetCard) {
			r.wwTargetCard.classList.remove('applied', 'issue');
		}
		if (r.wwBadgeWrap) {
			r.wwBadgeWrap.innerHTML = luxBadge('missing', 'Keine Daten');
		}
		if (r.wwTargetLine) {
			r.wwTargetLine.textContent = '\u2013';
		}
		if (r.wwLiveLine) {
			r.wwLiveLine.textContent = 'Ist: \u2013';
		}
		if (r.hzTargetCard) {
			r.hzTargetCard.classList.remove('applied', 'issue');
		}
		if (r.hzBadgeWrap) {
			r.hzBadgeWrap.innerHTML = luxBadge('missing', 'Keine Daten');
		}
		if (r.hzTargetLine) {
			r.hzTargetLine.textContent = '\u2013';
		}
		if (r.hzLiveLine) {
			r.hzLiveLine.textContent = 'Aktiv: \u2013';
		}
		if (r.footerFresh) {
			r.footerFresh.textContent = 'Sensoren: \u2013';
		}
		if (r.footerSun) {
			r.footerSun.textContent = 'Tageslicht: \u2013';
		}
	}

	_renderBase() {
		const periodBtns = GAIN_PERIODS.map(
			p =>
				`<button type="button" class="gain-tf-btn" data-hours="${p.hours}" aria-pressed="false">${p.label}</button>`,
		).join('');

		const tpl = document.createElement('template');
		tpl.innerHTML = `
			<style>
				${LUX_DESIGN_STYLES}

				.pv-card {
					gap: 10px;
					min-width: 0;
				}

				/* Header exakt einzeilig ausgerichtet */
				.pv-header {
					margin-bottom: 0;
					align-items: center;
					gap: 8px 10px;
					flex-wrap: nowrap;
				}
				.pv-header .lux-head {
					min-width: 0;
					flex: 1 1 auto;
				}
				.pv-header .lux-head h2,
				.pv-header .lux-sub {
					white-space: nowrap;
					overflow: hidden;
					text-overflow: ellipsis;
				}
				.pv-head-right {
					display: flex;
					align-items: center;
					justify-content: flex-end;
					flex-wrap: nowrap;
					gap: 6px;
					margin-left: auto;
					flex-shrink: 0;
				}
				.pv-badge-wrap {
					display: inline-flex;
					align-items: center;
					flex-shrink: 0;
				}
				.pv-badge-wrap:empty {
					display: none;
				}
				.pv-head-right .lux-badge {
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
				.pv-prod-pill {
					display: inline-flex;
					align-items: center;
					gap: 4px;
					height: 24px;
					padding: 0 9px;
					border-radius: 999px;
					font-size: 11px;
					font-weight: 650;
					line-height: 1;
					background: var(--lux-soft);
					border: 1px solid var(--lux-line);
					color: var(--lux-muted);
					white-space: nowrap;
					font-variant-numeric: tabular-nums;
					box-sizing: border-box;
				}
				.pv-prod-pill.active {
					color: var(--lux-amber);
					background: var(--lux-amber-soft);
					border-color: color-mix(in srgb, var(--lux-amber) 45%, transparent);
				}
				.pv-prod-pill.warn {
					color: var(--lux-amber);
					border-color: color-mix(in srgb, var(--lux-amber) 45%, transparent);
				}

				.pv-label-row {
					display: inline-flex;
					align-items: center;
					gap: 6px;
					min-width: 0;
				}

				.pv-flow-items {
					display: grid;
					grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
					gap: 8px;
					margin-top: 2px;
				}
				.pv-flow-item {
					border: 1px solid var(--lux-line);
					background: var(--lux-soft);
					border-radius: 12px;
					padding: 10px 11px;
					min-width: 0;
				}
				.pv-flow-val {
					display: block;
					font-size: 18px;
					font-weight: 720;
					margin: 4px 0 3px;
					font-variant-numeric: tabular-nums;
					overflow-wrap: anywhere;
				}
				.pv-flow-val.pos { color: var(--lux-green); }
				.pv-flow-val.neg { color: var(--lux-red); }
				.pv-flow-val.info { color: var(--lux-blue); }

				.pv-decision-hero {
					margin: 6px 0 2px;
				}
				.pv-decision-num {
					font-size: 31px;
					font-weight: 740;
					letter-spacing: -1px;
					margin-top: 3px;
					font-variant-numeric: tabular-nums;
				}

				.pv-threshold {
					height: 10px;
					border-radius: 10px;
					background: var(--lux-soft);
					position: relative;
					overflow: hidden;
					margin: 6px 0 5px;
				}
				.pv-fill {
					height: 100%;
					width: 0%;
					border-radius: 10px;
					background: var(--lux-accent);
					transition: width 0.25s ease, background-color 0.25s ease;
				}
				.pv-fill.warn { background: var(--lux-amber); }
				.pv-fill.bad { background: var(--lux-red); }

				.pv-why {
					margin-top: 0;
					padding: 9px 12px;
				}

				.pv-targets {
					display: grid;
					grid-template-columns: repeat(2, minmax(0, 1fr));
					gap: 8px;
					margin-top: 0;
				}
				.pv-target {
					border: 1px solid var(--lux-line);
					border-radius: 12px;
					padding: 9px 11px;
					background: var(--lux-soft);
					display: flex;
					flex-direction: column;
					gap: 5px;
					min-width: 0;
				}
				.pv-target.applied {
					border-color: color-mix(in srgb, var(--lux-green) 45%, transparent);
					background: var(--lux-green-soft);
				}
				.pv-target.issue {
					border-color: color-mix(in srgb, var(--lux-amber) 55%, transparent);
					background: var(--lux-amber-soft);
				}
				.pv-target-val {
					font-size: 13px;
					font-weight: 700;
					font-variant-numeric: tabular-nums;
				}

				/* ===== PV-GEWINN & ANTEIL (DONUT + OPTION A + OPTION B + 4 KPIs) ===== */
				.pv-gain-wrap {
					margin-top: 8px;
					padding-top: 14px;
					border-top: 1px solid var(--lux-line);
					display: flex;
					flex-direction: column;
					gap: 10px;
					min-width: 0;
				}
				.pv-gain-head {
					display: flex;
					align-items: center;
					justify-content: space-between;
					gap: 6px 8px;
					flex-wrap: wrap;
				}
				.pv-gain-controls {
					display: flex;
					align-items: center;
					flex-wrap: wrap;
					gap: 6px;
					margin-left: auto;
					min-width: 0;
				}
				.pv-gain-title {
					font-size: 13px;
					font-weight: 700;
					letter-spacing: -0.15px;
				}

				/* Beide Spalten gleich hoch gestreckt -> Unterkante "Ohne PV" = Unterkante "Ersparnis (ca.)" */
				.pv-gain-body {
					display: grid;
					grid-template-columns: 148px minmax(0, 1fr);
					gap: 14px;
					align-items: stretch;
					min-width: 0;
				}
				.pv-donut-col {
					display: flex;
					flex-direction: column;
					align-items: center;
					justify-content: space-between;
					gap: 10px;
					min-width: 0;
				}
				.pv-donut-box {
					position: relative;
					width: 118px;
					height: 118px;
					flex-shrink: 0;
				}
				.pv-donut-svg {
					width: 100%;
					height: 100%;
					display: block;
					overflow: visible;
				}
				.pv-donut-seg {
					cursor: pointer;
					transition: stroke-width 0.16s ease, opacity 0.16s ease;
				}
				.pv-donut-center {
					position: absolute;
					inset: 0;
					display: flex;
					flex-direction: column;
					align-items: center;
					justify-content: center;
					pointer-events: none;
					text-align: center;
					padding: 0 12px;
				}
				.pv-donut-pct {
					font-size: 21px;
					font-weight: 760;
					letter-spacing: -0.6px;
					line-height: 1.05;
					font-variant-numeric: tabular-nums;
				}
				.pv-donut-lbl {
					font-size: 9.5px;
					font-weight: 650;
					color: var(--lux-muted);
					margin-top: 2px;
					line-height: 1.15;
					max-width: 78px;
					overflow: hidden;
					text-overflow: ellipsis;
					white-space: nowrap;
				}

				/* Legenden-Chips: linksbündig & exakt gleich breit */
				.pv-gain-legend {
					display: flex;
					flex-direction: column;
					align-items: stretch;
					width: 100%;
					gap: 5px;
				}
				.pv-leg-chip {
					width: 100%;
					display: flex;
					align-items: center;
					justify-content: space-between;
					gap: 6px;
					padding: 4px 8px;
					border-radius: 7px;
					border: 1px solid var(--lux-line);
					background: var(--lux-soft);
					color: var(--lux-muted);
					font: inherit;
					font-size: 10.5px;
					font-weight: 650;
					text-align: left;
					cursor: pointer;
					white-space: nowrap;
					font-variant-numeric: tabular-nums;
					box-sizing: border-box;
				}
				.pv-leg-chip.active {
					color: var(--lux-text);
					border-color: var(--lux-accent);
				}
				.pv-leg-left {
					display: inline-flex;
					align-items: center;
					gap: 6px;
					min-width: 0;
				}
				.pv-leg-dot {
					width: 7px;
					height: 7px;
					border-radius: 50%;
					flex-shrink: 0;
				}
				.pv-leg-pct {
					font-weight: 720;
					color: var(--lux-text);
					flex-shrink: 0;
				}

				/* Rechte Spalte: Option B + Option A oben, 4 Kacheln bündig unten */
				.pv-gain-right {
					display: flex;
					flex-direction: column;
					gap: 8px;
					min-width: 0;
				}

				.pv-daylight-box {
					border: 1px solid var(--lux-line);
					background: var(--lux-soft);
					border-radius: 10px;
					padding: 7px 10px;
					display: flex;
					flex-direction: column;
					gap: 5px;
				}
				.pv-daylight-meta {
					display: flex;
					align-items: center;
					justify-content: space-between;
					gap: 8px;
					font-size: 10.5px;
					font-variant-numeric: tabular-nums;
				}
				.pv-daylight-text {
					color: var(--lux-muted);
					white-space: nowrap;
					overflow: hidden;
					text-overflow: ellipsis;
				}
				.pv-daylight-autarky {
					font-weight: 700;
					color: var(--lux-accent);
					white-space: nowrap;
					flex-shrink: 0;
				}
				.pv-daylight-track {
					height: 5px;
					border-radius: 999px;
					background: color-mix(in srgb, var(--lux-line) 85%, transparent);
					overflow: hidden;
				}
				.pv-daylight-fill {
					height: 100%;
					width: 0%;
					border-radius: 999px;
					transition: width 0.3s ease;
				}
				.pv-daylight-fill.day {
					background: linear-gradient(90deg, var(--lux-amber), var(--lux-green));
				}
				.pv-daylight-fill.warn {
					background: var(--lux-amber);
				}
				.pv-daylight-fill.night {
					background: var(--lux-slate);
					opacity: 0.55;
				}

				.pv-gain-extras {
					display: grid;
					grid-template-columns: repeat(2, minmax(0, 1fr));
					gap: 8px;
				}
				.pv-extra-pill {
					border: 1px solid var(--lux-line);
					background: var(--lux-soft);
					border-radius: 10px;
					padding: 6px 10px;
					display: flex;
					align-items: center;
					justify-content: space-between;
					gap: 6px;
					font-size: 11px;
					font-variant-numeric: tabular-nums;
					min-width: 0;
				}
				.pv-extra-lbl {
					font-size: 10px;
					color: var(--lux-muted);
					white-space: nowrap;
				}
				.pv-extra-val {
					font-weight: 720;
					white-space: nowrap;
					overflow: hidden;
					text-overflow: ellipsis;
				}
				.pv-extra-val.pos,
				.pv-cop-pv.active {
					color: var(--lux-green);
				}

				.pv-gain-kpis {
					display: grid;
					grid-template-columns: repeat(2, minmax(0, 1fr));
					gap: 8px;
					margin-top: auto;
					min-width: 0;
				}
				.pv-gain-kpi {
					border: 1px solid var(--lux-line);
					background: var(--lux-soft);
					border-radius: 11px;
					padding: 9px 10px;
					min-width: 0;
				}
				.pv-gain-kpi-lbl {
					display: block;
					font-size: 10.5px;
					color: var(--lux-muted);
					line-height: 1.25;
				}
				.pv-gain-kpi-val {
					display: block;
					margin-top: 4px;
					font-size: 16.5px;
					font-weight: 730;
					letter-spacing: -0.35px;
					font-variant-numeric: tabular-nums;
					overflow-wrap: anywhere;
				}
				.pv-gain-kpi-val.pos {
					color: var(--lux-green);
				}
				.pv-gain-kpi-sub {
					display: block;
					margin-top: 3px;
					font-size: 10px;
					color: var(--lux-muted);
					line-height: 1.25;
					white-space: nowrap;
					overflow: hidden;
					text-overflow: ellipsis;
				}
				.pv-boost-act {
					color: var(--lux-green);
					font-weight: 650;
				}

				.pv-source-note {
					margin: 0;
					padding: 8px 10px;
					border-radius: 10px;
					background: var(--lux-soft);
					font-size: 10.5px;
					color: var(--lux-muted);
					line-height: 1.4;
				}

				/* Kompaktmodus */
				:host([data-compact="true"]) .pv-card { gap: 8px; }
				:host([data-compact="true"]) .pv-flow-item { padding: 8px 10px; }
				:host([data-compact="true"]) .pv-flow-val { font-size: 16px; }
				:host([data-compact="true"]) .pv-decision-num { font-size: 25px; }
				:host([data-compact="true"]) .pv-gain-wrap { margin-top: 4px; padding-top: 10px; gap: 8px; }
				:host([data-compact="true"]) .pv-donut-box { width: 108px; height: 108px; }
				:host([data-compact="true"]) .pv-gain-kpi { padding: 7px 9px; }
				:host([data-compact="true"]) .pv-gain-kpi-val { font-size: 15px; }

				/* ===== TABLET-MODUS (461–660 px oder explizit gewählt) ===== */
				.pv-card[data-layout="tablet"] {
					padding: 15px;
					gap: 9px;
				}
				.pv-card[data-layout="tablet"] .lux-head h2 { font-size: 15.5px; }
				.pv-card[data-layout="tablet"] .pv-decision-num { font-size: 27px; }
				.pv-card[data-layout="tablet"] .pv-gain-body {
					grid-template-columns: 138px minmax(0, 1fr);
					gap: 10px;
				}
				.pv-card[data-layout="tablet"] .pv-donut-box {
					width: 108px;
					height: 108px;
				}
				.pv-card[data-layout="tablet"] .pv-extra-pill {
					flex-direction: column;
					align-items: flex-start;
					gap: 2px;
				}

				/* ===== HANDY-MODUS (<= 460 px oder explizit gewählt) ===== */
				.pv-card[data-layout="mobile"] {
					padding: 11px;
					gap: 8px;
					border-radius: 16px;
				}
				.pv-card[data-layout="mobile"] .lux-symbol {
					width: 30px;
					height: 30px;
					border-radius: 9px;
				}
				.pv-card[data-layout="mobile"] .lux-symbol svg {
					width: 17px;
					height: 17px;
				}
				.pv-card[data-layout="mobile"] .lux-head h2 { font-size: 14px; }
				.pv-card[data-layout="mobile"] .lux-sub { font-size: 10.5px; margin-top: 2px; }
				.pv-card[data-layout="mobile"] .pv-head-right .lux-badge,
				.pv-card[data-layout="mobile"] .pv-prod-pill {
					height: 22px;
					padding: 0 7px;
					font-size: 10px;
				}
				.pv-card[data-layout="mobile"] .pv-prod-pill {
					display: none;
				}
				.pv-card[data-layout="mobile"] .pv-flow-items {
					grid-template-columns: 1fr;
					gap: 6px;
				}
				.pv-card[data-layout="mobile"] .pv-flow-item {
					display: grid;
					grid-template-columns: minmax(0, 1fr) auto;
					gap: 2px 10px;
					align-items: center;
					padding: 8px 10px;
				}
				.pv-card[data-layout="mobile"] .pv-flow-val {
					grid-column: 2;
					grid-row: 1 / 3;
					margin: 0;
					font-size: 16px;
					text-align: right;
				}
				.pv-card[data-layout="mobile"] .pv-decision-num { font-size: 25px; }
				.pv-card[data-layout="mobile"] .pv-targets {
					grid-template-columns: 1fr;
					gap: 6px;
				}
				.pv-card[data-layout="mobile"] .pv-gain-head {
					flex-direction: column;
					align-items: stretch;
					gap: 6px;
				}
				.pv-card[data-layout="mobile"] .pv-gain-controls {
					margin-left: 0;
					flex-direction: column;
					align-items: stretch;
					width: 100%;
				}
				.pv-card[data-layout="mobile"] .pv-gain-head .lux-segments {
					display: flex;
					width: 100%;
				}
				.pv-card[data-layout="mobile"] .pv-gain-head .lux-segments button {
					flex: 1 1 0;
					text-align: center;
					min-height: 28px;
				}
				.pv-card[data-layout="mobile"] .lux-rp-wrap,
				.pv-card[data-layout="mobile"] .lux-rp-bar {
					width: 100%;
				}
				.pv-card[data-layout="mobile"] .lux-rp-trigger {
					flex: 1 1 auto;
					justify-content: space-between;
				}
				.pv-card[data-layout="mobile"] .pv-gain-body {
					grid-template-columns: 1fr;
					gap: 10px;
				}
				.pv-card[data-layout="mobile"] .pv-donut-box {
					width: 112px;
					height: 112px;
				}
				.pv-card[data-layout="mobile"] .pv-gain-legend {
					max-width: 220px;
				}
				.pv-card[data-layout="mobile"] .pv-gain-extras {
					gap: 6px;
				}
				.pv-card[data-layout="mobile"] .pv-extra-pill {
					flex-direction: column;
					align-items: flex-start;
					gap: 2px;
					padding: 6px 8px;
				}
				.pv-card[data-layout="mobile"] .pv-gain-kpis {
					gap: 6px;
				}
				.pv-card[data-layout="mobile"] .pv-gain-kpi {
					padding: 8px 9px;
				}
				.pv-card[data-layout="mobile"] .pv-gain-kpi-val {
					font-size: 15px;
				}
				.pv-card[data-layout="mobile"] .lux-footer {
					font-size: 10px;
				}

				/* Extra-schmale Smartphones (<= 350 px) */
				.pv-card.pv-narrow .lux-symbol {
					display: none;
				}
			</style>

			<article class="lux-card pv-card" data-ref="card" data-layout="desktop">
				<header class="lux-header pv-header">
					<div class="lux-symbol">${luxIcon('sun')}</div>
					<div class="lux-head">
						<h2 data-ref="title">PV sinnvoll nutzen</h2>
						<p class="lux-sub" data-ref="subtitle">Bilanz, Schwellen und eine klare Startentscheidung</p>
					</div>
					<div class="lux-head-right pv-head-right">
						<span class="pv-prod-pill" data-ref="prodMeta">PV \u2013</span>
						<div class="pv-badge-wrap" data-ref="phaseBadgeWrap">${luxBadge('missing', 'Warte auf Daten')}</div>
						<div class="pv-badge-wrap" data-ref="headerBadges"></div>
					</div>
				</header>

				<div class="pv-flow-items" data-ref="flowItems">
					<div class="pv-flow-item" data-ref="flowGridBox">
						<span class="lux-tiny lux-muted">Netz</span>
						<strong class="pv-flow-val" data-ref="flowGridVal">\u2013</strong>
						<span class="lux-tiny lux-muted" data-ref="flowGridSub">\u2013</span>
					</div>
					<div class="pv-flow-item" data-ref="flowBatBox">
						<span class="lux-tiny lux-muted">Batterie</span>
						<strong class="pv-flow-val" data-ref="flowBatVal">\u2013</strong>
						<span class="lux-tiny lux-muted" data-ref="flowBatSub">\u2013</span>
					</div>
					<div class="pv-flow-item" data-ref="flowWpBox">
						<span class="lux-tiny lux-muted">WP-Kompensation</span>
						<strong class="pv-flow-val info" data-ref="flowWpVal">\u2013</strong>
						<span class="lux-tiny lux-muted" data-ref="flowWpSub">\u2013</span>
					</div>
				</div>

				<div class="lux-hero pv-decision-hero" data-ref="decisionHero">
					<div>
						<div class="pv-label-row">
							<span class="lux-small lux-muted">Für die Regelentscheidung</span>
							<button type="button" class="lux-info-btn" data-ref="whyInfoBtn" aria-expanded="false" aria-label="Erklärung zur Regelentscheidung einblenden" title="Warum? Erklärung ein-/ausblenden">${luxIcon('info')}</button>
						</div>
						<div class="pv-decision-num" data-ref="decisionVal">\u2013</div>
					</div>
					<div class="lux-hero-side">
						<strong data-ref="timerVal">\u2013</strong>
						<span class="lux-small lux-muted" data-ref="timerCaption">Start gesperrt</span>
					</div>
				</div>

				<div data-ref="thresholdWrap">
					<div class="pv-threshold" role="progressbar" aria-label="PV-Überschuss im Verhältnis zur Startschwelle">
						<div class="pv-fill" data-ref="threshFill"></div>
					</div>
					<div class="lux-scale">
						<span data-ref="lblStop">Stopp \u2013</span>
						<span data-ref="lblStart">Start \u2013</span>
					</div>
				</div>

				<div class="lux-note pv-why hidden" data-ref="whyBox">
					<strong>Warum?</strong> <span data-ref="whyText">Warte auf PV-Statusdaten …</span>
				</div>

				<div class="pv-targets" data-ref="targetsGrid">
					<div class="pv-target" data-ref="wwTargetCard">
						<div class="lux-split">
							<span class="lux-tiny lux-muted">Warmwasser</span>
							<span data-ref="wwBadgeWrap">${luxBadge('missing', 'Basis')}</span>
						</div>
						<div class="pv-target-val" data-ref="wwTargetLine">\u2013</div>
						<span class="lux-tiny lux-muted lux-num" data-ref="wwLiveLine">Ist: \u2013</span>
					</div>

					<div class="pv-target" data-ref="hzTargetCard">
						<div class="lux-split">
							<span class="lux-tiny lux-muted">Heizung-Offset</span>
							<span data-ref="hzBadgeWrap">${luxBadge('missing', 'Basis')}</span>
						</div>
						<div class="pv-target-val" data-ref="hzTargetLine">\u2013</div>
						<span class="lux-tiny lux-muted lux-num" data-ref="hzLiveLine">Aktiv: \u2013</span>
					</div>
				</div>

				<section class="pv-gain-wrap" data-ref="gainWrap" aria-label="PV-Gewinn und Anteil">
					<div class="pv-gain-head">
						<div class="pv-label-row">
							<span class="pv-gain-title">PV-Gewinn & Anteil</span>
							<button type="button" class="lux-info-btn" data-ref="gainInfoBtn" aria-expanded="false" aria-label="Berechnungsgrundlage einblenden" title="Berechnungsgrundlage ein-/ausblenden">${luxIcon('info')}</button>
						</div>
						<div class="pv-gain-controls">
							<div class="lux-segments" role="group" aria-label="Auswertungszeitraum" data-ref="gainPeriodGroup">${periodBtns}</div>
							${luxDateRangePickerHtml('Zeitraum für PV-Gewinn wählen')}
						</div>
					</div>

					<div class="pv-gain-body">
						<div class="pv-donut-col">
							<div class="pv-donut-box">
								<svg class="pv-donut-svg" viewBox="0 0 120 120" aria-hidden="true">
									<circle cx="60" cy="60" r="${DONUT_RADIUS}" fill="none" stroke="var(--lux-line)" stroke-width="13" opacity="0.55" />
									<g data-ref="donutSegments"></g>
								</svg>
								<div class="pv-donut-center">
									<span class="pv-donut-pct" data-ref="donutPct">\u2013</span>
									<span class="pv-donut-lbl" data-ref="donutLbl">PV-Anteil</span>
								</div>
							</div>
							<div class="pv-gain-legend" data-ref="gainLegend"></div>
						</div>

						<div class="pv-gain-right">
							<div class="pv-daylight-box" data-ref="daylightWrap">
								<div class="pv-daylight-meta">
									<span class="pv-daylight-text" data-ref="daylightText">PV-Fenster \u2013</span>
									<span class="pv-daylight-autarky" data-ref="daylightAutarky">Autarkie \u2013</span>
								</div>
								<div class="pv-daylight-track" aria-hidden="true">
									<div class="pv-daylight-fill day" data-ref="daylightFill"></div>
								</div>
							</div>

							<div class="pv-gain-extras" data-ref="gainExtras">
								<div class="pv-extra-pill" title="Durchschnittlicher COP im PV-Betrieb vs. Netzbetrieb">
									<span class="pv-extra-lbl">Ø COP</span>
									<span class="pv-extra-val" data-ref="gainCopCompare">PV \u2013 · Netz \u2013</span>
								</div>
								<div class="pv-extra-pill" title="Geschätzte CO₂-Einsparung (ca. 0,38 kg/kWh Strommix)">
									<span class="pv-extra-lbl">CO₂ gespart</span>
									<span class="pv-extra-val" data-ref="gainCo2Val">\u2013</span>
								</div>
							</div>

							<div class="pv-gain-kpis">
								<div class="pv-gain-kpi">
									<span class="pv-gain-kpi-lbl">Wärme mit PV</span>
									<strong class="pv-gain-kpi-val" data-ref="gainHeatVal">\u2013</strong>
									<span class="pv-gain-kpi-sub" data-ref="gainHeatSub">\u2013</span>
								</div>
								<div class="pv-gain-kpi">
									<span class="pv-gain-kpi-lbl">Strom mit PV</span>
									<strong class="pv-gain-kpi-val" data-ref="gainElecVal">\u2013</strong>
									<span class="pv-gain-kpi-sub" data-ref="gainElecSub">\u2013</span>
								</div>
								<div class="pv-gain-kpi">
									<span class="pv-gain-kpi-lbl">Ersparnis (ca.)</span>
									<strong class="pv-gain-kpi-val" data-ref="gainSaveVal">\u2013</strong>
									<span class="pv-gain-kpi-sub" data-ref="gainSaveSub">\u2013</span>
								</div>
								<div class="pv-gain-kpi">
									<span class="pv-gain-kpi-lbl">PV-Boosts</span>
									<strong class="pv-gain-kpi-val" data-ref="gainBoostVal">\u2013</strong>
									<span class="pv-gain-kpi-sub" data-ref="gainBoostSub">\u2013</span>
								</div>
							</div>
						</div>
					</div>

					<p class="pv-source-note hidden" data-ref="gainSourceNote">
						Regelbilanz ≠ PV-Erzeugung. Schätzung auf Basis der Zähler- & PV-Historie.
					</p>
				</section>

				<footer class="lux-footer" data-ref="diagBar">
					<span data-ref="footerFresh">Sensoren: \u2013</span>
					<span data-ref="footerSun">Tageslicht: \u2013</span>
				</footer>
			</article>
		`;
		this.shadowRoot.appendChild(tpl.content.cloneNode(true));
	}

	_collectRefs() {
		super._collectRefs();
		const r = this._refs;

		this._rangePicker = new LuxDateRangeController({
			shadowRoot: this.shadowRoot,
			hostEl: r.card,
			getCurrentRange: () =>
				this._gainStart > 0 && this._gainEnd > this._gainStart
					? { start: this._gainStart, end: this._gainEnd, isLive: this._isGainLiveMode() }
					: this._getGainWindow(),
			onApply: range => {
				this._customRange = range;
				this._selectedSegment = null;
				this._syncGainPeriodButtons();
				this._syncGainRangePicker();
				void this._fetchGainAnalytics();
			},
			onResetLive: () => {
				this._customRange = null;
				this._selectedSegment = null;
				this._syncGainPeriodButtons();
				this._syncGainRangePicker();
				void this._fetchGainAnalytics();
			},
		});

		if (r.whyInfoBtn) {
			r.whyInfoBtn.addEventListener('click', () => {
				this._whyInfoOpen = !this._whyInfoOpen;
				r.whyInfoBtn.setAttribute('aria-expanded', String(this._whyInfoOpen));
				if (r.whyBox) {
					r.whyBox.classList.toggle('hidden', !this._whyInfoOpen || this._settings?.showExplain === false);
				}
			});
		}

		if (r.gainInfoBtn) {
			r.gainInfoBtn.addEventListener('click', () => {
				this._gainInfoOpen = !this._gainInfoOpen;
				r.gainInfoBtn.setAttribute('aria-expanded', String(this._gainInfoOpen));
				if (r.gainSourceNote) {
					r.gainSourceNote.classList.toggle('hidden', !this._gainInfoOpen);
				}
			});
		}

		if (r.gainPeriodGroup) {
			r.gainPeriodGroup.addEventListener('click', ev => {
				const btn = ev.target?.closest?.('.gain-tf-btn');
				if (!btn) {
					return;
				}
				const h = parseInt(btn.dataset.hours, 10);
				if (Number.isFinite(h) && h > 0 && (h !== this._gainHours || !this._isGainLiveMode())) {
					this._gainHours = h;
					this._customRange = null;
					this._selectedSegment = null;
					this._syncGainPeriodButtons();
					this._syncGainRangePicker();
					void this._fetchGainAnalytics();
				}
			});
		}

		const selectSegment = key => {
			if (!key) {
				return;
			}
			this._selectedSegment = this._selectedSegment === key ? null : key;
			this._renderGainSection();
		};

		if (r.donutSegments) {
			r.donutSegments.addEventListener('click', ev => {
				const seg = ev.target?.closest?.('[data-seg]');
				if (seg) {
					selectSegment(seg.dataset.seg);
				}
			});
			r.donutSegments.addEventListener('pointerover', ev => {
				if (ev.pointerType === 'touch') {
					return;
				}
				const seg = ev.target?.closest?.('[data-seg]');
				if (seg && seg.dataset.seg !== this._selectedSegment) {
					this._selectedSegment = seg.dataset.seg;
					this._renderGainSection();
				}
			});
			r.donutSegments.addEventListener('pointerleave', ev => {
				if (ev.pointerType !== 'touch' && this._selectedSegment !== null) {
					this._selectedSegment = null;
					this._renderGainSection();
				}
			});
		}

		if (r.gainLegend) {
			r.gainLegend.addEventListener('click', ev => {
				const btn = ev.target?.closest?.('[data-seg]');
				if (btn) {
					selectSegment(btn.dataset.seg);
				}
			});
		}
	}

	_updateView() {
		const r = this._refs;
		if (!r?.title) {
			return;
		}

		this._updateResponsiveLayout();
		const cfg = this._settings || {};
		const prefix = this._getInstancePrefix();

		r.title.textContent = String(cfg.title || 'PV sinnvoll nutzen');

		if (!this._gainHoursInitialized) {
			const cfgH = this._toNum(cfg.gainDefaultHours);
			if (cfgH && GAIN_PERIODS.some(p => p.hours === cfgH)) {
				this._gainHours = cfgH;
			}
			this._gainHoursInitialized = true;
			this._syncGainPeriodButtons();
		}

		const connState = this._getBoolTriState('connected', { staleAfterSec: 0 });
		const isOffline = !prefix || !this._socket || connState === false;
		const statusMeta = this._getStateMeta('statusJson', { staleAfterSec: 0 });
		const data = isOffline ? null : this._parseSnapshot();

		if (r.headerBadges) {
			r.headerBadges.innerHTML = this._editMode ? luxBadge('info', 'Bearbeitung') : '';
		}

		const histSetting = String(cfg.historyInstance || '').trim();
		if (prefix && this._socket && cfg.showGainAnalytics !== false) {
			if (prefix !== this._lastGainPrefix || histSetting !== this._lastGainHistSetting) {
				this._lastGainPrefix = prefix;
				this._lastGainHistSetting = histSetting;
				this._cachedAdapterPrefix = '';
				this._cachedAdapterCfg = null;
				this._gainData = null;
				void this._fetchGainAnalytics();
			} else {
				this._renderGainSection();
			}
		} else {
			this._renderGainSection();
		}

		const explainAllowed = cfg.showExplain !== false;

		if (isOffline || !data) {
			if (r.subtitle) {
				r.subtitle.textContent = !prefix
					? 'Bitte Adapter-Instanz in den Einstellungen wählen'
					: connState === false
						? `${prefix} · Keine Verbindung zur Wärmepumpe`
						: !this._socket
							? `${prefix} · Verbinde …`
							: 'Warte auf pv_status_json vom Adapter …';
			}
			if (r.phaseBadgeWrap) {
				r.phaseBadgeWrap.innerHTML = luxBadge(
					connState === false ? 'missing' : statusMeta.isError ? 'error' : 'missing',
					connState === false ? 'Keine Verbindung' : statusMeta.isError ? 'Statusfehler' : 'Keine PV-Daten',
				);
			}
			if (r.whyInfoBtn) {
				r.whyInfoBtn.classList.toggle('hidden', !explainAllowed);
				r.whyInfoBtn.classList.add('warn');
				r.whyInfoBtn.setAttribute('aria-expanded', String(this._whyInfoOpen));
			}
			if (r.whyBox && r.whyText) {
				r.whyBox.className = 'lux-note pv-why warn';
				r.whyBox.classList.toggle('hidden', !explainAllowed || !this._whyInfoOpen);
				r.whyText.textContent =
					connState === false
						? 'Keine Live-Verbindung. Alte PV-Bilanzen werden nicht als aktueller Zustand dargestellt.'
						: 'Noch kein gültiger PV-Status-Snapshot empfangen. Kein vorgetäuschter 0-W-Messwert.';
			}
			this._resetDisplay();
			return;
		}

		const s = data.surplus && typeof data.surplus === 'object' ? data.surplus : {};
		const sens = data.sensors && typeof data.sensors === 'object' ? data.sensors : {};
		const th = data.thresholds && typeof data.thresholds === 'object' ? data.thresholds : {};
		const b = data.boost && typeof data.boost === 'object' ? data.boost : {};
		const sun = data.sun && typeof data.sun === 'object' ? data.sun : {};

		const maxAgeSec = this._toNum(sens.maxAgeSec) ?? 300;
		const snapAgeSec = this._getSnapshotAgeSec(data, statusMeta.ts);
		const snapshotStale = snapAgeSec !== null && maxAgeSec > 0 && snapAgeSec > Math.max(maxAgeSec * 1.5, 360);

		const phase = String(data.phase || 'idle');
		const baseMeta = PHASE_META[phase] || PHASE_META.idle;
		const isNightNow = phase === 'blocked_night' || sun.status === 'night' || !this._isDaytimeTs(Date.now());

		const netGridW = this._toNum(s.netGridW);
		const gridInvalid =
			sens.mandatoryFresh === false || phase === 'blocked_stale' || snapshotStale || netGridW === null;

		const validBalance = !gridInvalid && phase !== 'disabled';

		if (r.subtitle) {
			const prioKey = String(b.priority || '').trim();
			const prioText = PRIORITY_LABELS[prioKey] || prioKey;
			r.subtitle.textContent = prioText
				? `Bilanz, Schwellen & Entscheidung · ${prioText}`
				: 'Bilanz, Schwellen und eine klare Startentscheidung';
		}

		const prodW = this._toNum(s.pvProductionW);
		const showProd = cfg.showProduction !== false && (sens.productionConfigured !== false || prodW !== null);

		if (r.phaseBadgeWrap) {
			const badgeQual = snapshotStale ? 'stale' : gridInvalid ? 'error' : baseMeta.quality;
			const badgeLabel = snapshotStale ? 'Snapshot veraltet' : gridInvalid ? 'Bilanz ungültig' : baseMeta.label;
			r.phaseBadgeWrap.innerHTML = luxBadge(badgeQual, badgeLabel);
		}

		if (r.prodMeta) {
			r.prodMeta.classList.toggle('hidden', !showProd);
			if (showProd) {
				const prodFresh = !snapshotStale && sens.productionFresh !== false && prodW !== null;
				r.prodMeta.classList.remove('active', 'warn');

				if (prodFresh && prodW >= 5) {
					r.prodMeta.classList.toggle('active', prodW >= 50);
					r.prodMeta.textContent = `PV ${luxPower(prodW)}`;
					r.prodMeta.title = `Aktuelle PV-Erzeugung: ${luxPower(prodW)}`;
				} else if (isNightNow || (prodW !== null && prodW < 5)) {
					r.prodMeta.textContent = 'PV inaktiv';
					r.prodMeta.title = 'Keine PV-Produktion (Nacht / Wechselrichter im Standby)';
				} else if (sens.productionFresh === false) {
					r.prodMeta.classList.add('warn');
					r.prodMeta.textContent = 'PV (veraltet)';
					r.prodMeta.title = 'PV-Erzeugungssensor liefert tagsüber keine aktuellen Werte';
				} else {
					r.prodMeta.textContent = 'PV \u2013';
					r.prodMeta.title = 'Kein Messwert für PV-Erzeugung';
				}
			}
		}

		// 1. Energiefluss-Kacheln
		const flowAllowed = cfg.showPowerFlow !== false;
		const showGrid = flowAllowed && cfg.showGrid !== false;
		const showBat = flowAllowed && cfg.showBattery !== false && sens.batteryConfigured !== false;
		const showWp = flowAllowed && cfg.showWpPower !== false && sens.wpConfigured !== false;

		if (r.flowItems) {
			r.flowItems.classList.toggle('hidden', !showGrid && !showBat && !showWp);
		}

		if (r.flowGridBox && r.flowGridVal && r.flowGridSub) {
			r.flowGridBox.classList.toggle('hidden', !showGrid);
			if (showGrid) {
				if (validBalance && netGridW !== null) {
					r.flowGridVal.textContent = this._fmtPower(Math.abs(netGridW), false);
					r.flowGridVal.className = `pv-flow-val ${netGridW >= 0 ? 'pos' : 'neg'}`;
					r.flowGridSub.textContent = netGridW >= 0 ? 'Einspeisung' : 'Netzbezug';
				} else {
					r.flowGridVal.textContent = '\u2013';
					r.flowGridVal.className = 'pv-flow-val';
					r.flowGridSub.textContent = snapshotStale ? 'Snapshot veraltet' : 'ungültige Bilanz';
				}
			}
		}

		const netBatW = this._toNum(s.netBatteryW);
		const batValid = !snapshotStale && sens.batteryFresh !== false && netBatW !== null;
		const batStandby =
			!snapshotStale &&
			((batValid && Math.abs(netBatW) < 5) ||
				(sens.batteryFresh === false && (isNightNow || (netBatW !== null && Math.abs(netBatW) < 5))));
		if (r.flowBatBox && r.flowBatVal && r.flowBatSub) {
			r.flowBatBox.classList.toggle('hidden', !showBat);
			if (showBat) {
				if (batStandby) {
					r.flowBatVal.textContent = '0 W';
					r.flowBatVal.className = 'pv-flow-val';
					r.flowBatSub.textContent = 'Standby (ruhend)';
					r.flowBatBox.title =
						sens.batteryFresh === false
							? 'Batterie auf 0 W (Standby / unverändert seit letztem Update)'
							: 'Batterie im Standby (0 W)';
				} else if (batValid && netBatW !== null) {
					r.flowBatVal.textContent = this._fmtPower(Math.abs(netBatW), false);
					r.flowBatVal.className = `pv-flow-val ${netBatW >= 0 ? 'pos' : 'neg'}`;
					r.flowBatSub.textContent = netBatW >= 0 ? 'Ladeleistung' : 'Entladeleistung';
					r.flowBatBox.title = '';
				} else {
					r.flowBatVal.textContent = '\u2013';
					r.flowBatVal.className = 'pv-flow-val';
					r.flowBatSub.textContent = sens.batteryFresh === false ? 'Sensor veraltet' : 'kein Messwert';
					r.flowBatBox.title =
						sens.batteryFresh === false ? 'Batteriesensor liefert im Betrieb keine aktuellen Werte' : '';
				}
			}
		}

		const wpW = this._toNum(s.wpPowerW);
		const wpValid = !snapshotStale && sens.wpFresh !== false && wpW !== null;
		if (r.flowWpBox && r.flowWpVal && r.flowWpSub) {
			r.flowWpBox.classList.toggle('hidden', !showWp);
			if (showWp) {
				r.flowWpVal.textContent = wpValid && wpW !== null ? luxPower(wpW) : '\u2013';
				r.flowWpSub.textContent =
					sens.wpFresh === false ? 'WP-Sensor veraltet' : wpValid ? 'gemessene WP-Leistung' : 'kein Messwert';
			}
		}

		// 2. Regelentscheidung, Timer & Schwellenbalken
		const totalSurplusW = validBalance ? this._toNum(s.totalSurplusW) : null;
		const realSurplusW = validBalance ? this._toNum(s.realSurplusW) : null;
		const startW = this._toNum(th.startW);
		const stopW = this._toNum(th.stopW);

		if (r.decisionHero) {
			r.decisionHero.classList.toggle('hidden', cfg.showSurplus === false);
		}
		if (r.decisionVal) {
			r.decisionVal.textContent = totalSurplusW !== null ? this._fmtPower(totalSurplusW, true) : '\u2013';
		}

		this._updateTimerDisplay(data, validBalance);

		const showThresh = cfg.showThresholds !== false;
		if (r.thresholdWrap) {
			r.thresholdWrap.classList.toggle('hidden', !showThresh);
		}
		if (showThresh && r.threshFill && r.lblStop && r.lblStart) {
			r.lblStop.textContent = `Stopp ${luxPower(stopW)}`;
			r.lblStart.textContent = `Start ${luxPower(startW)}`;
			if (validBalance && totalSurplusW !== null && startW !== null && stopW !== null && startW > stopW) {
				const pct = Math.max(0, Math.min(100, ((totalSurplusW - stopW) / (startW - stopW)) * 100));
				r.threshFill.style.width = `${pct.toFixed(1)}%`;
				r.threshFill.className = `pv-fill ${
					totalSurplusW <= stopW ? 'bad' : totalSurplusW < startW && b.active !== true ? 'warn' : ''
				}`.trim();
			} else {
				r.threshFill.style.width = '0%';
				r.threshFill.className = 'pv-fill';
			}
		}

		// 3. „Warum?“-Erklärung (erst nach Klick auf das (i)-Symbol sichtbar)
		const whyIsWarn = snapshotStale || gridInvalid;
		if (r.whyInfoBtn) {
			r.whyInfoBtn.classList.toggle('hidden', !explainAllowed);
			r.whyInfoBtn.classList.toggle('warn', whyIsWarn);
			r.whyInfoBtn.setAttribute('aria-expanded', String(this._whyInfoOpen));
		}
		if (r.whyBox && r.whyText) {
			const backendReason = String(data.explanation || '').trim();
			if (snapshotStale) {
				r.whyBox.className = 'lux-note pv-why warn';
				r.whyText.textContent = `PV-Status ist seit ${luxAgeText(snapAgeSec)} unverändert. Startentscheidung pausiert, bis frische Sensordaten vorliegen.`;
			} else if (gridInvalid) {
				const reasonDetail = sens.staleReason ? ` (${String(sens.staleReason)})` : '';
				r.whyBox.className = 'lux-note pv-why warn';
				r.whyText.textContent = `Netzbilanz fehlt oder ist fehlerhaft${reasonDetail}. Kein neuer PV-Start und kein vorgetäuschter 0-W-Messwert.`;
			} else if (backendReason) {
				const extra =
					realSurplusW !== null && wpValid && wpW !== null && wpW > 0
						? ` Echter Netto-Überschuss: ${this._fmtPower(realSurplusW, true)} (zzgl. ${luxPower(wpW)} WP-Kompensation).`
						: '';
				r.whyBox.className = `lux-note pv-why ${baseMeta.noteCls}`.trim();
				r.whyText.textContent = `${backendReason}${extra}`;
			} else {
				r.whyBox.className = `lux-note pv-why ${baseMeta.noteCls}`.trim();
				r.whyText.textContent = 'PV-Regelstatus aktiv ausgewertet.';
			}
			r.whyBox.classList.toggle('hidden', !explainAllowed || !this._whyInfoOpen);
		}

		// 4. Zielwerte (WW & Heizung)
		const showTargets = cfg.showTargets !== false;
		if (r.targetsGrid) {
			r.targetsGrid.classList.toggle('hidden', !showTargets);
		}
		if (showTargets) {
			const baseWw = this._toNum(b.baseWwC);
			const boostWw = this._toNum(b.boostWwK) ?? 0;
			const targetWw = this._toNum(b.targetWwC) ?? baseWw;
			const wwApplied = b.wwApplied === true;
			const wwIssue = Boolean(b.wwError || b.wwRollbackPending || b.wwFailed);

			if (r.wwTargetCard && r.wwBadgeWrap && r.wwTargetLine && r.wwLiveLine) {
				r.wwTargetCard.classList.toggle('applied', wwApplied && !wwIssue);
				r.wwTargetCard.classList.toggle('issue', wwIssue);
				if (wwIssue) {
					r.wwBadgeWrap.innerHTML = luxBadge('error', 'Schreib-/Rücknahmefehler');
				} else if (wwApplied) {
					r.wwBadgeWrap.innerHTML = luxBadge('confirmed', `Boost +${luxFmt(boostWw, 1, 'K')}`);
				} else if (b.active === true && boostWw > 0) {
					r.wwBadgeWrap.innerHTML = luxBadge('pending', 'Nicht aktiv / Ziel erreicht');
				} else {
					r.wwBadgeWrap.innerHTML = luxBadge('missing', boostWw > 0 ? 'Basis' : 'Aus');
				}
				r.wwTargetLine.textContent =
					baseWw !== null && targetWw !== null && boostWw > 0
						? `${luxFmt(baseWw, 1, '°C')} \u2192 ${luxFmt(targetWw, 1, '°C')}`
						: luxFmt(baseWw, 1, '°C');
				const wwActual = this._getConfirmedNum('wwActual');
				r.wwLiveLine.textContent = `Ist: ${luxFmt(wwActual, 1, '°C')}`;
			}

			const baseHz = this._toNum(b.baseHzK);
			const boostHz = this._toNum(b.boostHzK) ?? 0;
			const targetHz = this._toNum(b.targetHzK) ?? baseHz;
			const hzApplied = b.hzApplied === true;
			const hzIssue = Boolean(b.hzError || b.hzRollbackPending || b.hzFailed);
			const hzMeta = this._getStateMeta('heatingOffset', { staleAfterSec: 0 });
			const liveHzConfirmed = this._toNum(hzMeta.confirmedVal);
			const liveHzRequested = this._toNum(hzMeta.requestedVal);

			if (r.hzTargetCard && r.hzBadgeWrap && r.hzTargetLine && r.hzLiveLine) {
				r.hzTargetCard.classList.toggle('applied', hzApplied && !hzIssue);
				r.hzTargetCard.classList.toggle('issue', hzIssue || liveHzRequested !== null);
				if (hzIssue) {
					r.hzBadgeWrap.innerHTML = luxBadge('error', 'Schreib-/Rücknahmefehler');
				} else if (liveHzRequested !== null) {
					r.hzBadgeWrap.innerHTML = luxBadge('pending', 'Offset angefordert');
				} else if (hzApplied) {
					r.hzBadgeWrap.innerHTML = luxBadge('confirmed', `Boost +${luxFmt(boostHz, 1, 'K')}`);
				} else if (b.active === true && boostHz > 0) {
					r.hzBadgeWrap.innerHTML = luxBadge('pending', 'Nicht aktiv / pausiert');
				} else {
					r.hzBadgeWrap.innerHTML = luxBadge('missing', boostHz > 0 ? 'Basis' : 'Aus');
				}

				const fmtSignedK = val => (val === null ? '\u2013' : `${val > 0 ? '+' : ''}${luxFmt(val, 1, 'K')}`);

				r.hzTargetLine.textContent =
					baseHz !== null && targetHz !== null && boostHz > 0
						? `${fmtSignedK(baseHz)} \u2192 ${fmtSignedK(targetHz)}`
						: fmtSignedK(baseHz);
				r.hzLiveLine.textContent =
					liveHzRequested !== null
						? `Aktiv: ${fmtSignedK(liveHzConfirmed)} (offen: ${fmtSignedK(liveHzRequested)})`
						: `Aktiv: ${fmtSignedK(liveHzConfirmed)}`;
			}
		}

		// 5. Diagnose-Fußzeile
		const showDiag = cfg.showDiagnostics !== false;
		if (r.diagBar) {
			r.diagBar.classList.toggle('hidden', !showDiag);
		}
		if (showDiag) {
			if (r.footerFresh) {
				const gridAgeSec = this._toNum(sens.gridAgeSec);
				if (snapshotStale) {
					r.footerFresh.textContent = `Snapshot veraltet (${luxAgeText(snapAgeSec)})`;
				} else if (sens.mandatoryFresh !== false) {
					const agePart = gridAgeSec !== null ? luxAgeText(gridAgeSec) : 'OK';
					r.footerFresh.textContent = `Sensoren frisch (${agePart} / max. ${luxAgeText(maxAgeSec)})`;
				} else {
					r.footerFresh.textContent = `Sensoren veraltet (${String(sens.staleReason || 'prüfen')})`;
				}
			}

			if (r.footerSun) {
				if (sun.cutoffEnabled !== true) {
					r.footerSun.textContent = 'Sonnenstandssperre: Aus';
				} else if (sun.sunriseTs && sun.sunsetTs) {
					const bufMin = this._toNum(sun.bufferMin) ?? 0;
					const statusTag =
						sun.status === 'night'
							? 'Nachtsperre'
							: sun.status === 'cutoff'
								? `Cutoff (${Math.round(bufMin)} min)`
								: 'Frei';
					r.footerSun.textContent = `Tageslicht: ${this._fmtClock(sun.sunriseTs)}\u2013${this._fmtClock(sun.sunsetTs)} (${statusTag})`;
				} else {
					r.footerSun.textContent = 'Sonnenstandssperre: Keine Koordinaten';
				}
			}
		}
	}
}

if (!customElements.get('luxtronik-pv-cockpit')) {
	customElements.define('luxtronik-pv-cockpit', LuxtronikPvCockpit);
}
