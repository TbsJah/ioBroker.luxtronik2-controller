/* global ResizeObserver */
/**
 * <luxtronik-pv-cockpit>
 * V2-Transparenz-Cockpit für PV-Überschusssteuerung auf Basis von `pv_status_json`
 * plus historischer PV-Gewinn- & Anteilsanalyse (SVG-Donut + Wärme/Strom/Ersparnis/Boosts
 * über 24 h / 7 T / 30 T) sowie responsivem Desktop-, Tablet- und Handy-Layout.
 */
import {
	LUX_DESIGN_STYLES,
	LuxtronikBaseCard,
	luxAgeText,
	luxBadge,
	luxFmt,
	luxIcon,
	luxPower,
} from './luxtronik-base.js';

const HISTORY_LIMIT = 2000;
const GAIN_REFRESH_MS = 300000;
const DONUT_RADIUS = 44;
const DONUT_CIRCUMFERENCE = 2 * Math.PI * DONUT_RADIUS;
const DEFAULT_THERMAL_RELATIVE = 'Information.09_ThermalEnergy.thermalenergy_total';
const DEFAULT_ENERGY_RELATIVE = 'Information.10_Energy.energy_total';

const GAIN_PERIODS = [
	{ hours: 24, label: '24 h', aggCount: 180 },
	{ hours: 168, label: '7 T', aggCount: 240 },
	{ hours: 720, label: '30 T', aggCount: 300 },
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

function extractEnabledHistoryInstances(obj) {
	const custom = obj?.common?.custom;
	if (!custom || typeof custom !== 'object') {
		return [];
	}
	const found = [];
	for (const [inst, entry] of Object.entries(custom)) {
		if (
			entry &&
			typeof entry === 'object' &&
			entry.enabled === true &&
			/^(influxdb|sql|history)\.\d+$/i.test(inst)
		) {
			found.push(inst);
		}
	}
	return found;
}

function normalizeTariffToCt(rawVal) {
	if (rawVal === null || rawVal === undefined || rawVal === '' || typeof rawVal === 'boolean') {
		return null;
	}
	const n = typeof rawVal === 'number' ? rawVal : Number(String(rawVal).trim().replace(',', '.'));
	if (!Number.isFinite(n) || n <= 0) {
		return null;
	}
	// Werte <= 2,5 sind typischerweise €/kWh (z. B. 0,32 €/kWh -> 32 ct/kWh)
	return n <= 2.5 ? n * 100 : n;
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
			wwActual: 'Information.01_Temperatures.Wamwassertemperatur_Ist',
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

		this._gainHours = 24;
		this._gainHoursInitialized = false;
		this._gainFetchSeq = 0;
		this._gainLoading = false;
		this._gainData = null;
		this._selectedSegment = null;
		this._lastGainPrefix = '';
		this._lastGainHistSetting = '';
		this._cachedAdapterPrefix = '';
		this._cachedAdapterCfg = null;
		this._oidMetaCache = new Map();
	}

	set socket(value) {
		if (this.socket !== value) {
			this._gainFetchSeq++;
			this._cachedAdapterPrefix = '';
			this._cachedAdapterCfg = null;
			this._oidMetaCache.clear();
			this._gainData = null;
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
			if (this._connected && this._settings?.showGainAnalytics !== false) {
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
		super.disconnectedCallback();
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

	/**
	 * Parst den `pv_status_json`-Snapshot gecacht und validiert seine Grundstruktur.
	 *
	 * @returns {Record<string, unknown> | null} Geparster Snapshot oder null.
	 */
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
				cfg.gridInverted = isInvertedGridSign(n.pv_feed_in_sign);
				cfg.gridSeparateImport = Boolean(n.pv_grid_separate_import && String(n.pv_grid_import_dp || '').trim());

				cfg.pvProdOid = String(n.pv_production_dp || '').trim();
				cfg.pvProdUnit = String(n.pv_production_unit || 'W').trim() || 'W';

				cfg.adapterGridPriceCt = normalizeTariffToCt(
					n.cost_fixed_price ?? n.cost_electricity_price ?? n.electricity_price ?? n.cost_grid_price,
				);
				cfg.adapterFeedInCt = normalizeTariffToCt(
					n.cost_feed_in_tariff ?? n.cost_pv_feed_in_tariff ?? n.feed_in_tariff ?? n.pv_feed_in_tariff,
				);
			} catch {
				/* Fallback */
			}
		}
		this._cachedAdapterPrefix = prefix;
		this._cachedAdapterCfg = cfg;
		return cfg;
	}

	async _getOidMeta(oid, activeSocket) {
		if (!oid) {
			return { unit: '', historyInstances: [] };
		}
		if (this._oidMetaCache.has(oid)) {
			return this._oidMetaCache.get(oid);
		}
		let meta = { unit: '', historyInstances: [] };
		if (typeof activeSocket?.getObject === 'function') {
			try {
				const obj = await activeSocket.getObject(oid);
				if (this._socket === activeSocket && obj) {
					meta = {
						unit: typeof obj.common?.unit === 'string' ? obj.common.unit.trim() : '',
						historyInstances: extractEnabledHistoryInstances(obj),
					};
				}
			} catch {
				/* ignore */
			}
		}
		this._oidMetaCache.set(oid, meta);
		return meta;
	}

	_buildHistoryCandidates(explicitWidgetInst, oidMeta, adapterHistoryInst, requireExplicitLogging = false) {
		const list = [];
		const add = inst => {
			const clean = String(inst || '').trim();
			if (!list.includes(clean)) {
				list.push(clean);
			}
		};
		const enabledOnOid = oidMeta?.historyInstances || [];
		if (requireExplicitLogging && enabledOnOid.length === 0) {
			return [];
		}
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

			if (pts.length > 0) {
				const series = [...pts];
				if (liveRawVal !== null) {
					const last = series[series.length - 1];
					if (!last || end >= last.ts) {
						series.push({ ts: end, val: liveRawVal * factor });
					}
				}
				return series;
			}
		}

		return [];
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

	_estimateDirectSolarFraction(startTs, endTs, avgWpW, gridPts, prodPts, gridSeparateImport, maxGapMs) {
		if (!gridPts || gridPts.length === 0) {
			return 0;
		}
		const midTs = (startTs + endTs) / 2;
		const gridW = this._sampleSeriesAt(gridPts, midTs, maxGapMs);
		if (gridW === null) {
			return 0;
		}
		const prodW = prodPts && prodPts.length > 0 ? this._sampleSeriesAt(prodPts, midTs, maxGapMs) : null;
		const sunLikely = prodW !== null ? prodW >= 60 : this._isDaytimeTs(midTs);

		// Bei getrennter Import-Konfiguration zeigt gridPts nur Einspeisung (>= 0)
		if (gridSeparateImport) {
			return gridW >= 30 && sunLikely ? 1 : 0;
		}

		// Zweirichtungszähler: gridW >= 0 = Einspeisung, gridW < 0 = Netzbezug
		if (gridW >= -30 && sunLikely) {
			return 1;
		}
		if (gridW < -30 && prodW !== null && prodW >= 60) {
			const importW = Math.abs(gridW);
			return Math.max(0, Math.min(1, prodW / (prodW + importW)));
		}
		if (gridW < -30 && sunLikely && avgWpW !== null && avgWpW > 200) {
			const importW = Math.abs(gridW);
			if (importW < avgWpW) {
				return Math.max(0, Math.min(1, (avgWpW - importW) / avgWpW));
			}
		}
		return 0;
	}

	_splitCounterEnergy(
		counterPts,
		start,
		end,
		boostIntervals,
		vd1Intervals,
		gridPts,
		prodPts,
		gridSeparateImport,
		isElectrical,
	) {
		if (!counterPts || counterPts.length < 2) {
			return null;
		}
		const maxGapMs = this._gainHours >= 720 ? 6 * 3600000 : this._gainHours >= 168 ? 3 * 3600000 : 90 * 60000;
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

			// Falls VD1-Historie vorhanden ist, Energie auf aktive Verdichter-Zeiten im Intervall verteilen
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

			const avgWpW = isElectrical ? (deltaKwh * 3600000 * 1000) / activeMs : null;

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

	_splitRuntime(vd1Intervals, boostIntervals, gridPts, prodPts, gridSeparateImport) {
		if (!vd1Intervals || vd1Intervals.length === 0) {
			return { totalMs: 0, pvBoostMs: 0, pvDirectMs: 0, nonPvMs: 0 };
		}
		const maxGapMs = this._gainHours >= 720 ? 6 * 3600000 : this._gainHours >= 168 ? 3 * 3600000 : 90 * 60000;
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
					null,
					gridPts,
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
		const end = Date.now();
		const start = end - this._gainHours * 3600 * 1000;
		const periodMeta = GAIN_PERIODS.find(p => p.hours === this._gainHours) || GAIN_PERIODS[0];

		this._gainLoading = true;
		this._renderGainSection();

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

		const [boostMeta, vd1Meta, thermalMeta, energyMeta, gridMeta, prodMeta] = await Promise.all([
			this._getOidMeta(boostOid, activeSocket),
			this._getOidMeta(vd1Oid, activeSocket),
			this._getOidMeta(thermalOid, activeSocket),
			this._getOidMeta(energyOid, activeSocket),
			adapterCfg.gridFeedInOid
				? this._getOidMeta(adapterCfg.gridFeedInOid, activeSocket)
				: Promise.resolve({ unit: '', historyInstances: [] }),
			adapterCfg.pvProdOid
				? this._getOidMeta(adapterCfg.pvProdOid, activeSocket)
				: Promise.resolve({ unit: '', historyInstances: [] }),
		]);

		if (!this._connected || seq !== this._gainFetchSeq || this._socket !== activeSocket) {
			return;
		}

		const connState = this._getBoolTriState('connected', { staleAfterSec: 0 });
		const isOffline = connState === false;
		const liveBoost = isOffline ? null : this._getBoolTriState('boostActive', { staleAfterSec: 0 });

		const [liveThermalRaw, liveEnergyRaw] = await Promise.all([
			isOffline ? Promise.resolve(null) : this._readLiveNumericVal(thermalOid, 'thermalTotal', activeSocket),
			isOffline ? Promise.resolve(null) : this._readLiveNumericVal(energyOid, 'energyTotal', activeSocket),
		]);

		if (!this._connected || seq !== this._gainFetchSeq || this._socket !== activeSocket) {
			return;
		}

		const boostCands = this._buildHistoryCandidates(explicitHist, boostMeta, adapterCfg.historyInstance, false);
		const vd1Cands = this._buildHistoryCandidates(explicitHist, vd1Meta, adapterCfg.historyInstance, false);
		const thermalCands = this._buildHistoryCandidates(explicitHist, thermalMeta, adapterCfg.historyInstance, false);
		const energyCands = this._buildHistoryCandidates(explicitHist, energyMeta, adapterCfg.historyInstance, false);
		// Für optionale Fremd-Sensoren nur abfragen, wenn History explizit aktiviert ist (kein No-Data-Logspam)
		const gridCands = this._buildHistoryCandidates(explicitHist, gridMeta, adapterCfg.historyInstance, true);
		const prodCands = this._buildHistoryCandidates(explicitHist, prodMeta, adapterCfg.historyInstance, true);

		const gridFactor =
			unitToWattsFactor(gridMeta.unit, adapterCfg.gridFeedInUnit) * (adapterCfg.gridInverted ? -1 : 1);
		const prodFactor = unitToWattsFactor(prodMeta.unit, adapterCfg.pvProdUnit);

		const [boostRes, vd1Res, thermalPtsPrimary, energyPtsPrimary, gridPts, prodPts] = await Promise.all([
			this._queryBoolIntervals(boostOid, start, end, boostCands, activeSocket, liveBoost),
			this._queryBoolIntervals(vd1Oid, start, end, vd1Cands, activeSocket, null),
			this._queryNumericSeries(
				thermalOid,
				start,
				end,
				thermalCands,
				activeSocket,
				unitToKwhFactor(thermalMeta.unit),
				periodMeta.aggCount,
				liveThermalRaw,
			),
			this._queryNumericSeries(
				energyOid,
				start,
				end,
				energyCands,
				activeSocket,
				unitToKwhFactor(energyMeta.unit),
				periodMeta.aggCount,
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
						periodMeta.aggCount,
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
						periodMeta.aggCount,
						null,
					)
				: Promise.resolve([]),
		]);

		if (!this._connected || seq !== this._gainFetchSeq || this._socket !== activeSocket) {
			return;
		}

		// Fallback auf interne Zähler, falls konfigurierter externer Zähler keine History hat
		let thermalPts = thermalPtsPrimary;
		if (thermalPts.length < 2 && fallbackThermalOid) {
			const fbMeta = await this._getOidMeta(fallbackThermalOid, activeSocket);
			const fbCands = this._buildHistoryCandidates(explicitHist, fbMeta, adapterCfg.historyInstance, false);
			const fbLive = isOffline ? null : this._getConfirmedNum('thermalTotal', { staleAfterSec: 0 });
			thermalPts = await this._queryNumericSeries(
				fallbackThermalOid,
				start,
				end,
				fbCands,
				activeSocket,
				unitToKwhFactor(fbMeta.unit),
				periodMeta.aggCount,
				fbLive,
			);
		}

		let energyPts = energyPtsPrimary;
		if (energyPts.length < 2 && fallbackEnergyOid) {
			const fbMeta = await this._getOidMeta(fallbackEnergyOid, activeSocket);
			const fbCands = this._buildHistoryCandidates(explicitHist, fbMeta, adapterCfg.historyInstance, false);
			const fbLive = isOffline ? null : this._getConfirmedNum('energyTotal', { staleAfterSec: 0 });
			energyPts = await this._queryNumericSeries(
				fallbackEnergyOid,
				start,
				end,
				fbCands,
				activeSocket,
				unitToKwhFactor(fbMeta.unit),
				periodMeta.aggCount,
				fbLive,
			);
		}

		if (!this._connected || seq !== this._gainFetchSeq || this._socket !== activeSocket) {
			return;
		}

		const thermalSplit = this._splitCounterEnergy(
			thermalPts,
			start,
			end,
			boostRes.intervals,
			vd1Res.intervals,
			gridPts,
			prodPts,
			adapterCfg.gridSeparateImport,
			false,
		);
		const energySplit = this._splitCounterEnergy(
			energyPts,
			start,
			end,
			boostRes.intervals,
			vd1Res.intervals,
			gridPts,
			prodPts,
			adapterCfg.gridSeparateImport,
			true,
		);
		const runtimeSplit = this._splitRuntime(
			vd1Res.intervals,
			boostRes.intervals,
			gridPts,
			prodPts,
			adapterCfg.gridSeparateImport,
		);

		this._gainData = {
			hours: this._gainHours,
			thermalSplit,
			energySplit,
			runtimeSplit,
			boostActivations: boostRes.activations,
			boostActiveMs: boostRes.activeMs,
			hasBoostHistory: boostRes.hasHistory,
			hasVd1History: vd1Res.hasHistory,
			hasDirectSolarDetection: gridPts.length >= 2,
			adapterGridPriceCt: adapterCfg.adapterGridPriceCt,
			adapterFeedInCt: adapterCfg.adapterFeedInCt,
		};
		this._gainLoading = false;
		this._renderGainSection();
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
		const buttons = this.shadowRoot?.querySelectorAll('.gain-tf-btn') || [];
		for (const btn of buttons) {
			const active = parseInt(btn.dataset.hours, 10) === this._gainHours;
			btn.setAttribute('aria-pressed', String(active));
			btn.classList.toggle('active', active);
		}
	}

	_renderGainSection() {
		const r = this._refs;
		if (!r?.gainWrap) {
			return;
		}
		const showGain = this._settings?.showGainAnalytics !== false;
		r.gainWrap.classList.toggle('hidden', !showGain);
		if (!showGain) {
			return;
		}

		this._syncGainPeriodButtons();

		const d = this._gainData;
		if (this._gainLoading && !d) {
			if (r.donutPct) {
				r.donutPct.textContent = '\u2026';
			}
			if (r.donutLbl) {
				r.donutLbl.textContent = 'lade';
			}
			if (r.gainSourceNote) {
				r.gainSourceNote.textContent = 'Lade PV-Auswertung aus History …';
			}
			return;
		}

		const hasAnyData = Boolean(
			d &&
			(d.thermalSplit || d.energySplit || (d.hasVd1History && d.runtimeSplit.totalMs > 0) || d.hasBoostHistory),
		);

		if (!hasAnyData) {
			this._setDonutSegments([]);
			if (r.donutPct) {
				r.donutPct.textContent = '\u2013';
			}
			if (r.donutLbl) {
				r.donutLbl.textContent = 'keine Daten';
			}
			if (r.gainLegend) {
				r.gainLegend.replaceChildren();
			}
			if (r.gainHeatVal) {
				r.gainHeatVal.textContent = '\u2013';
			}
			if (r.gainHeatSub) {
				r.gainHeatSub.textContent = 'keine Zähler-Historie';
			}
			if (r.gainElecVal) {
				r.gainElecVal.textContent = '\u2013';
			}
			if (r.gainElecSub) {
				r.gainElecSub.textContent = 'keine Zähler-Historie';
			}
			if (r.gainSaveVal) {
				r.gainSaveVal.textContent = '\u2013';
			}
			if (r.gainSaveSub) {
				r.gainSaveSub.textContent = 'History erforderlich';
			}
			if (r.gainBoostVal) {
				r.gainBoostVal.textContent = '\u2013';
			}
			if (r.gainBoostSub) {
				const lastStr = this._fmtShortLastBoost(
					this._getStateMeta('boostLast', { staleAfterSec: 0 }).confirmedVal,
				);
				r.gainBoostSub.textContent = lastStr ? `Zuletzt: ${lastStr}` : 'keine Boost-Historie';
			}
			if (r.gainSourceNote) {
				r.gainSourceNote.textContent =
					'Für den PV-Anteil bitte History-Logging für PV-Boost und Energie-/Wärmezähler aktivieren.';
			}
			return;
		}

		// Primäre Donut-Basis wählen: Strom (kWh) > Wärme (kWh) > Verdichter-Laufzeit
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
					label: 'PV-Mitnahme',
					color: GAIN_COLORS.pvDirect,
					val: directVal,
					frac: directVal / totalVal,
				});
			}
			if (nonPvVal > 0.0005 || segments.length === 0) {
				segments.push({
					key: 'nonPv',
					label: d.hasDirectSolarDetection ? 'Ohne PV' : 'Normalbetrieb',
					color: GAIN_COLORS.nonPv,
					val: nonPvVal,
					frac: Math.max(0, nonPvVal / totalVal),
				});
			}
		}

		this._setDonutSegments(segments);

		// Center-Anzeige (Standard: Gesamt-PV-Anteil %, bei Hover/Klick: ausgewähltes Segment)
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

		// Kompakte interaktive Legende unter dem Donut
		if (r.gainLegend) {
			const legItems = [
				{
					key: 'pvBoost',
					label: 'PV-Boost',
					color: GAIN_COLORS.pvBoost,
					pct: totalVal > 0 ? Math.round((boostVal / totalVal) * 100) : 0,
					val: boostVal,
				},
				...(d.hasDirectSolarDetection || directVal > 0.0005
					? [
							{
								key: 'pvDirect',
								label: 'PV-Mitnahme',
								color: GAIN_COLORS.pvDirect,
								pct: totalVal > 0 ? Math.round((directVal / totalVal) * 100) : 0,
								val: directVal,
							},
						]
					: []),
				{
					key: 'nonPv',
					label: d.hasDirectSolarDetection ? 'Ohne PV' : 'Ohne Boost',
					color: GAIN_COLORS.nonPv,
					pct: totalVal > 0 ? Math.round((nonPvVal / totalVal) * 100) : 0,
					val: nonPvVal,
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
				btn.title = `${item.label}: ${valStr} (${item.pct} %)`;

				const dot = document.createElement('span');
				dot.className = 'pv-leg-dot';
				dot.style.backgroundColor = item.color;
				const txt = document.createElement('span');
				txt.textContent = `${item.label} ${item.pct} %`;
				btn.appendChild(dot);
				btn.appendChild(txt);
				frag.appendChild(btn);
			}
			r.gainLegend.replaceChildren(frag);
		}

		// 4 Gewinn-Kacheln
		const heatPv = d.thermalSplit ? d.thermalSplit.pvBoost + d.thermalSplit.pvDirect : null;
		const heatTotal = d.thermalSplit ? d.thermalSplit.total : null;
		if (r.gainHeatVal && r.gainHeatSub) {
			r.gainHeatVal.textContent = this._fmtKwh(heatPv);
			r.gainHeatVal.classList.toggle('pos', heatPv !== null && heatPv > 0.05);
			r.gainHeatSub.textContent =
				heatTotal !== null ? `von ${this._fmtKwh(heatTotal)} gesamt` : 'keine WMZ-Historie';
		}

		const elecPv = d.energySplit ? d.energySplit.pvBoost + d.energySplit.pvDirect : null;
		const elecTotal = d.energySplit ? d.energySplit.total : null;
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
			if (d.hasBoostHistory) {
				r.gainBoostVal.textContent = `${d.boostActivations}× · ${this._fmtDurationShort(d.boostActiveMs)}`;
				r.gainBoostVal.classList.toggle('pos', d.boostActivations > 0);
				if (d.boostActivations > 0) {
					r.gainBoostSub.textContent = `aktiv im ${d.hours >= 168 ? `${Math.round(d.hours / 24)}-Tage` : `${d.hours}-h`}-Fenster`;
				} else {
					const lastStr = this._fmtShortLastBoost(
						this._getStateMeta('boostLast', { staleAfterSec: 0 }).confirmedVal,
					);
					r.gainBoostSub.textContent = lastStr ? `Zuletzt: ${lastStr}` : 'kein Boost im Fenster';
				}
			} else {
				r.gainBoostVal.textContent = '\u2013';
				r.gainBoostVal.classList.remove('pos');
				const lastStr = this._fmtShortLastBoost(
					this._getStateMeta('boostLast', { staleAfterSec: 0 }).confirmedVal,
				);
				r.gainBoostSub.textContent = lastStr ? `Zuletzt: ${lastStr}` : 'keine Boost-Historie';
			}
		}

		if (r.gainSourceNote) {
			const basisText =
				basisType === 'energy'
					? 'Stromzähler'
					: basisType === 'thermal'
						? 'Wärmezähler'
						: 'Verdichter-Laufzeit';
			const solarSource = d.hasDirectSolarDetection ? 'PV-Boost + Netzbilanz' : 'PV-Boost-Status';
			r.gainSourceNote.textContent = `Donut-Basis: ${basisText} (${solarSource}) · Schätzung, kein geeichter Herkunftsnachweis.`;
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
		}
		if (r.flowGridVal) {
			r.flowGridVal.textContent = '\u2013';
			r.flowGridVal.className = 'pv-flow-val';
		}
		if (r.flowGridSub) {
			r.flowGridSub.textContent = 'ungültige Bilanz';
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

				/* Header einzeilig mit Status-Badge & PV-Erzeugung */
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
				.pv-head-right .lux-badge {
					white-space: nowrap;
					height: 24px;
					padding: 0 9px;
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
					font-weight: 700;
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

				/* ===== PV-GEWINN & ANTEIL (DONUT + 4 KPIs) ===== */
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
					gap: 8px;
					flex-wrap: wrap;
				}
				.pv-gain-title {
					font-size: 13px;
					font-weight: 700;
					letter-spacing: -0.15px;
				}
				.pv-gain-body {
					display: grid;
					grid-template-columns: 152px minmax(0, 1fr);
					gap: 14px;
					align-items: center;
					min-width: 0;
				}
				.pv-donut-col {
					display: flex;
					flex-direction: column;
					align-items: center;
					gap: 8px;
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

				.pv-gain-legend {
					display: flex;
					flex-wrap: wrap;
					justify-content: center;
					gap: 4px;
				}
				.pv-leg-chip {
					display: inline-flex;
					align-items: center;
					gap: 4px;
					padding: 2px 6px;
					border-radius: 6px;
					border: 1px solid var(--lux-line);
					background: var(--lux-soft);
					color: var(--lux-muted);
					font: inherit;
					font-size: 10px;
					font-weight: 650;
					cursor: pointer;
					white-space: nowrap;
					font-variant-numeric: tabular-nums;
				}
				.pv-leg-chip.active {
					color: var(--lux-text);
					border-color: var(--lux-accent);
				}
				.pv-leg-dot {
					width: 7px;
					height: 7px;
					border-radius: 50%;
					flex-shrink: 0;
				}

				.pv-gain-kpis {
					display: grid;
					grid-template-columns: repeat(2, minmax(0, 1fr));
					gap: 8px;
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

				.pv-source-note {
					margin: 0;
					font-size: 10.5px;
					color: var(--lux-muted);
					line-height: 1.35;
				}

				/* Kompaktmodus */
				:host([data-compact="true"]) .pv-card { gap: 8px; }
				:host([data-compact="true"]) .pv-flow-item { padding: 8px 10px; }
				:host([data-compact="true"]) .pv-flow-val { font-size: 16px; }
				:host([data-compact="true"]) .pv-decision-num { font-size: 25px; }
				:host([data-compact="true"]) .pv-gain-wrap { margin-top: 4px; padding-top: 10px; gap: 8px; }
				:host([data-compact="true"]) .pv-donut-box { width: 106px; height: 106px; }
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
					height: 21px;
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
				.pv-card[data-layout="mobile"] .pv-gain-head .lux-segments {
					display: flex;
					width: 100%;
				}
				.pv-card[data-layout="mobile"] .pv-gain-head .lux-segments button {
					flex: 1 1 0;
					text-align: center;
					min-height: 28px;
				}
				.pv-card[data-layout="mobile"] .pv-gain-body {
					grid-template-columns: 1fr;
					gap: 10px;
				}
				.pv-card[data-layout="mobile"] .pv-donut-box {
					width: 112px;
					height: 112px;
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
						<div data-ref="phaseBadgeWrap">${luxBadge('missing', 'Warte auf Daten')}</div>
						<div data-ref="headerBadges"></div>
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
						<span class="lux-small lux-muted">Für die Regelentscheidung</span>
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

				<div class="lux-note pv-why" data-ref="whyBox">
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
						<span class="pv-gain-title">PV-Gewinn & Anteil</span>
						<div class="lux-segments" role="group" aria-label="Auswertungszeitraum" data-ref="gainPeriodGroup">${periodBtns}</div>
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

					<p class="pv-source-note" data-ref="gainSourceNote">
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

		if (r.gainPeriodGroup) {
			r.gainPeriodGroup.addEventListener('click', ev => {
				const btn = ev.target?.closest?.('.gain-tf-btn');
				if (!btn) {
					return;
				}
				const h = parseInt(btn.dataset.hours, 10);
				if (Number.isFinite(h) && h > 0 && h !== this._gainHours) {
					this._gainHours = h;
					this._selectedSegment = null;
					this._syncGainPeriodButtons();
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

		// PV-Gewinn-Auswertung bei Instanz-/History-Wechsel anstoßen
		const histSetting = String(cfg.historyInstance || '').trim();
		if (prefix && this._socket && cfg.showGainAnalytics !== false) {
			if (prefix !== this._lastGainPrefix || histSetting !== this._lastGainHistSetting) {
				this._lastGainPrefix = prefix;
				this._lastGainHistSetting = histSetting;
				this._cachedAdapterPrefix = '';
				this._cachedAdapterCfg = null;
				this._oidMetaCache.clear();
				this._gainData = null;
				void this._fetchGainAnalytics();
			} else {
				this._renderGainSection();
			}
		} else {
			this._renderGainSection();
		}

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
			if (r.whyBox && r.whyText) {
				r.whyBox.className = 'lux-note pv-why warn';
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
				r.prodMeta.classList.toggle('active', prodFresh && prodW >= 50);
				r.prodMeta.textContent = prodFresh
					? `PV ${luxPower(prodW)}`
					: sens.productionFresh === false
						? 'PV \u2013 (veraltet)'
						: 'PV \u2013';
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
		if (r.flowBatBox && r.flowBatVal && r.flowBatSub) {
			r.flowBatBox.classList.toggle('hidden', !showBat);
			if (showBat) {
				if (batValid && netBatW !== null) {
					r.flowBatVal.textContent = this._fmtPower(Math.abs(netBatW), false);
					r.flowBatVal.className = `pv-flow-val ${netBatW >= 0 ? 'pos' : 'neg'}`;
					r.flowBatSub.textContent = netBatW >= 0 ? 'Ladeleistung' : 'Entladeleistung';
				} else {
					r.flowBatVal.textContent = '\u2013';
					r.flowBatVal.className = 'pv-flow-val';
					r.flowBatSub.textContent = sens.batteryFresh === false ? 'Sensor veraltet' : 'kein Messwert';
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

		// 3. „Warum?“-Erklärung
		if (r.whyBox && r.whyText) {
			r.whyBox.classList.toggle('hidden', cfg.showExplain === false);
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
