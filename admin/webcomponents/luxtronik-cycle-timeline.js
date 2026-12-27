/* global ResizeObserver, requestAnimationFrame, cancelAnimationFrame */
/**
 * <luxtronik-cycle-timeline>
 * V2-Taktanalyse & 3-spurige Zustands-Timeline (Verdichter, Anlagen-Modus, Adapter-Eingriff)
 * mit DTA-Luchs-Stil Zeitraum-Popover (Presets, Von/Bis & Kalender), automatischer
 * Per-OID-History-Erkennung, einzeiligem Status-/Modus-Header, ein-/ausblendbarem `(i)`-Hinweis,
 * optionalen Zeitraum-Kennzahlen (Starts, Median, Abtauungen, Wärmemenge, Energie, COP & Ø Außen),
 * Stützpunkt-Lookback ohne Rückwärts-Extrapolation (W04), responsivem Desktop-/Tablet-/Handy-Layout
 * sowie abgesetztem Entscheidungs-/Simulationsprotokoll inkl. Modbus-/EEPROM-Filter.
 */
import {
	LUX_COLORS,
	LUX_DESIGN_STYLES,
	LuxDateRangeController,
	LuxtronikBaseCard,
	luxBadge,
	luxDateRangePickerHtml,
	luxFmt,
	luxIcon,
} from './luxtronik-base.js';

const DEFAULT_TRACK3_RELATIVE = 'Information.08_OperatingState.adapter_override_state';
const DEFAULT_THERMAL_RELATIVE = 'Information.09_ThermalEnergy.thermalenergy_total';
const DEFAULT_ENERGY_RELATIVE = 'Information.10_Energy.energy_total';
const DEFAULT_OUTSIDE_TEMP_RELATIVE = 'Information.01_Temperatures.temperature_outside';
const HISTORY_LIMIT = 2000;
const SHORT_CYCLE_MIN = 15;
const MIN_ENERGY_FOR_COP_KWH = 0.05;
const MAX_INTEGRATION_GAP_MS = 6 * 3600 * 1000;

const TIMEFRAMES = [
	{ hours: 1, label: '1h' },
	{ hours: 3, label: '3h' },
	{ hours: 6, label: '6h' },
	{ hours: 12, label: '12h' },
	{ hours: 24, label: '24h' },
];

const IDLE_COLOR = 'rgba(132, 152, 179, 0.24)';
const UNKNOWN_LABEL = 'Unbekannt / nicht belegt';

const MODE_MAP = {
	0: { label: 'Heizen', shortLabel: 'Heizen', color: LUX_COLORS.heat },
	1: { label: 'Warmwasser', shortLabel: 'WW', color: LUX_COLORS.water },
	2: { label: 'Schwimmbad / PV', shortLabel: 'PV/Pool', color: '#d4a33a' },
	3: { label: 'EVU-Sperre', shortLabel: 'EVU', color: LUX_COLORS.slate },
	4: { label: 'Abtauen', shortLabel: 'Abtauen', color: LUX_COLORS.defrost },
	5: { label: 'Leerlauf', shortLabel: 'Leerlauf', color: IDLE_COLOR, pillColor: LUX_COLORS.slate },
	6: { label: '2. Erzeuger', shortLabel: '2. Erz.', color: LUX_COLORS.bad },
	7: { label: 'Kühlen', shortLabel: 'Kühlen', color: '#2b9ea8' },
};

const EXTRA_PALETTE = [LUX_COLORS.override, '#2a9d8f', '#d99a3e', '#c9688b', '#5d7bd5'];

const DECISION_OUTCOME_META = {
	applied: { label: 'Angewendet', cls: 'applied', quality: 'confirmed' },
	simulated: { label: 'Simulation', cls: 'simulated', quality: 'estimated' },
	blocked: { label: 'Verhindert', cls: 'blocked', quality: 'pending' },
	skipped: { label: 'Übersprungen', cls: 'blocked', quality: 'pending' },
	error: { label: 'Fehler', cls: 'error', quality: 'error' },
};

const DECISION_CHANNEL_META = {
	tcp: { label: 'TCP / EEPROM', quality: 'pending' },
	modbus: { label: 'Modbus RAM', quality: 'info' },
	relay: { label: 'Relais', quality: 'info' },
	simulation: { label: 'Dry-Run', quality: 'estimated' },
	none: { label: 'Intern', quality: 'missing' },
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

function unitToKwFactor(unitStr, fallbackUnit = 'W') {
	const u = String(unitStr || fallbackUnit || 'W')
		.trim()
		.toLowerCase();
	if (u === 'kw') {
		return 1;
	}
	if (u === 'mw') {
		return 1000;
	}
	return 0.001;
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

class LuxtronikCycleTimeline extends LuxtronikBaseCard {
	static get defaultAccent() {
		return 'amber';
	}

	static get stateMap() {
		return {
			connected: 'info.connection',
			vd1: 'Information.03_Outputs.VD1out',
			modeCode: 'Information.08_OperatingState.WP_BZ_akt',
			overrideState: DEFAULT_TRACK3_RELATIVE,
			pvBoost: 'Information.17_PV_Surplus.pv_boost_active',
			zipActive: 'Information.03_Outputs.Virtual_ZIP_Status',
			thermalTotal: DEFAULT_THERMAL_RELATIVE,
			energyTotal: DEFAULT_ENERGY_RELATIVE,
			outsideTemp: DEFAULT_OUTSIDE_TEMP_RELATIVE,
			decisionLogJson: 'Information.08_OperatingState.decision_log_json',
		};
	}

	constructor() {
		super();
		this._hours = 6;
		this._hoursInitialized = false;
		this._customRange = null; // null = Live-Modus, sonst { start, end, presetKey }
		this._rangePicker = null;
		this._effectiveLayout = 'desktop';
		this._isWideDesktop = false;
		this._isNarrowMobile = false;
		this._tracks = [];
		this._rangeStart = 0;
		this._rangeEnd = 0;
		this._lastPrefix = '';
		this._lastTrack3Id = '';
		this._lastHistorySetting = '';
		this._lastMetricFetchKey = '';
		this._subscribedTrack3Id = '';
		this._track3Handler = null;
		this._track3Seq = 0;
		this._track3LiveVal = null;
		this._track3LiveValid = false;
		this._refreshTimer = null;
		this._resizeObserver = null;
		this._heightRaf = null;
		this._fetchSeq = 0;
		this._cachedAdapterPrefix = '';
		this._cachedAdapterCfg = null;
		this._hasLoadedHistory = false;
		this._historyTruncated = false;
		this._loggingCheckKey = '';
		this._loggingConfigured = null;
		this._energySummary = {
			thermalKwh: null,
			thermalCaption: 'keine Zähler-Historie',
			thermalSourceInfo: '',
			energyKwh: null,
			energyCaption: 'keine Zähler-Historie',
			energySourceInfo: '',
			cop: null,
		};
		this._tempSummary = {
			avg: null,
			min: null,
			max: null,
			sourceInfo: '',
		};
		this._decisionLogOpen = null;
		this._decisionFilter = 'all';
		this._decisionChannelFilter = 'all';
		this._coverageInfoOpen = false;
		this._lastDecisionRaw = null;
		this._lastDecisionRangeKey = '';
		this._activeTouchPointerId = null;
		this._lastHoverX = null;
	}

	set socket(value) {
		if (this.socket !== value) {
			this._unsubscribeTrack3();
			this._fetchSeq++;
			this._cachedAdapterPrefix = '';
			this._cachedAdapterCfg = null;
			this._loggingCheckKey = '';
			this._loggingConfigured = null;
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
		}, 30000);

		if (this._resizeObserver) {
			this._resizeObserver.disconnect();
			this._resizeObserver = null;
		}
		if (typeof ResizeObserver !== 'undefined') {
			this._resizeObserver = new ResizeObserver(() => {
				if (this._connected) {
					this._updateResponsiveLayout();
					this._syncMetricsVisibility();
					this._renderTimeline();
					this._scheduleDecisionHeightSync();
				}
			});
			if (this._refs?.card) {
				this._resizeObserver.observe(this._refs.card);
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
		if (this._heightRaf && typeof cancelAnimationFrame === 'function') {
			cancelAnimationFrame(this._heightRaf);
			this._heightRaf = null;
		}
		this._rangePicker?.destroy();
		this._unsubscribeTrack3();
		super.disconnectedCallback();
	}

	_isLiveMode() {
		return this._customRange === null;
	}

	_getActiveWindow() {
		if (this._customRange) {
			return {
				start: this._customRange.start,
				end: this._customRange.end,
				isLive: false,
			};
		}
		const end = Date.now();
		return {
			start: end - this._hours * 3600 * 1000,
			end,
			isLive: true,
		};
	}

	_formatSpanBadge() {
		if (this._isLiveMode()) {
			return `${this._hours} h`;
		}
		const spanMs = Math.max(60000, this._customRange.end - this._customRange.start);
		const hours = spanMs / 3600000;
		if (hours >= 48) {
			return `${Math.round(hours / 24)} T`;
		}
		return `${Math.max(1, Math.round(hours))} h`;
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
		const nextWide = nextLayout === 'desktop' && (width === 0 || width >= 960);
		const nextNarrow = nextLayout === 'mobile' && width > 0 && width <= 370;

		const changed =
			nextLayout !== this._effectiveLayout ||
			nextWide !== this._isWideDesktop ||
			nextNarrow !== this._isNarrowMobile;

		this._effectiveLayout = nextLayout;
		this._isWideDesktop = nextWide;
		this._isNarrowMobile = nextNarrow;

		if (card.dataset.layout !== nextLayout) {
			card.dataset.layout = nextLayout;
		}
		card.classList.toggle('tl-wide', nextWide);
		card.classList.toggle('tl-narrow', nextNarrow);

		if (changed) {
			this._updateSubtitle();
			this._renderHeaderStatusPills();
			this._updateSummaryMetrics();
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

		if (this._refs?.rangeLabel) {
			this._refs.rangeLabel.classList.toggle('hidden', showPicker);
		}
	}

	_updateSubtitle() {
		const sub = this._refs?.subtitle;
		if (!sub) {
			return;
		}
		const prefix = this._getInstancePrefix();
		if (!prefix) {
			sub.textContent = 'Bitte Adapter-Instanz in den Einstellungen wählen';
			return;
		}
		if (!this._socket) {
			sub.textContent = `${prefix} · Verbinde …`;
			return;
		}
		const spanText = this._isLiveMode() ? `Letzte ${this._hours} h` : `Zeitraum (${this._formatSpanBadge()})`;
		if (this._effectiveLayout === 'mobile') {
			sub.textContent = `${spanText} · Takte & Effizienz`;
		} else {
			sub.textContent = `${spanText} · Verdichter, Betriebsart, Adaptereingriff & Effizienz`;
		}
	}

	_unsubscribeTrack3() {
		this._track3Seq++;
		if (this._subscribedTrack3Id && this._socket && typeof this._socket.unsubscribeState === 'function') {
			try {
				this._socket.unsubscribeState(this._subscribedTrack3Id, this._track3Handler || undefined);
			} catch {
				/* ignore */
			}
		}
		this._subscribedTrack3Id = '';
		this._track3Handler = null;
		this._track3LiveVal = null;
		this._track3LiveValid = false;
	}

	_ensureTrack3Subscribed(prefix) {
		const activeSocket = this._socket;
		if (!prefix || !activeSocket || typeof activeSocket.subscribeState !== 'function') {
			return;
		}
		const fullId = this._resolveTrack3FullId(prefix);
		const defaultId = `${prefix}.${DEFAULT_TRACK3_RELATIVE}`;
		const pvId = `${prefix}.Information.17_PV_Surplus.pv_boost_active`;

		if (fullId === defaultId || fullId === pvId) {
			this._unsubscribeTrack3();
			return;
		}

		if (fullId && fullId !== this._subscribedTrack3Id) {
			this._unsubscribeTrack3();
			const seq = ++this._track3Seq;
			this._subscribedTrack3Id = fullId;
			this._track3Handler = (_id, state) => {
				if (!this._connected || seq !== this._track3Seq || this._socket !== activeSocket) {
					return;
				}
				const q = typeof state?.q === 'number' ? state.q : 0;
				const valid = Boolean(state && state.val !== null && state.val !== undefined && q < 0x40);
				this._track3LiveValid = valid;
				this._track3LiveVal = valid ? state.val : null;
				if (this._isLiveMode()) {
					this._updateLiveSegment();
					this._renderTimeline();
					this._updateSummaryMetrics();
				}
				this._renderHeaderStatusPills();
			};
			try {
				activeSocket.subscribeState(fullId, this._track3Handler);
			} catch {
				/* ignore */
			}
			if (typeof activeSocket.getState === 'function') {
				Promise.resolve(activeSocket.getState(fullId))
					.then(state => {
						if (!this._connected || seq !== this._track3Seq || this._socket !== activeSocket) {
							return;
						}
						const q = typeof state?.q === 'number' ? state.q : 0;
						const valid = Boolean(state && state.val !== null && state.val !== undefined && q < 0x40);
						this._track3LiveValid = valid;
						this._track3LiveVal = valid ? state.val : null;
						if (this._isLiveMode()) {
							this._updateLiveSegment();
							this._renderTimeline();
							this._updateSummaryMetrics();
						}
						this._renderHeaderStatusPills();
					})
					.catch(() => {});
			}
		}
	}

	_getLiveTrack3Value(prefix) {
		const connState = this._getBoolTriState('connected', { staleAfterSec: 0 });
		if (connState === false) {
			return null;
		}
		const fullId = this._resolveTrack3FullId(prefix);
		if (fullId === `${prefix}.${DEFAULT_TRACK3_RELATIVE}`) {
			const ovMeta = this._getStateMeta('overrideState', { staleAfterSec: 0 });
			if (
				!ovMeta.isMissing &&
				!ovMeta.isError &&
				ovMeta.confirmedVal !== null &&
				ovMeta.confirmedVal !== undefined
			) {
				return ovMeta.confirmedVal;
			}
			const pv = this._getBoolTriState('pvBoost', { staleAfterSec: 0 });
			if (pv === true) {
				return 'PV-Boost aktiv';
			}
			if (pv === false) {
				return 'Leerlauf / Standard';
			}
			return null;
		}
		if (fullId === `${prefix}.Information.17_PV_Surplus.pv_boost_active`) {
			return this._getBoolTriState('pvBoost', { staleAfterSec: 0 });
		}
		return this._track3LiveValid ? this._track3LiveVal : null;
	}

	_updateLiveSegment() {
		if (!this._isLiveMode()) {
			return;
		}
		const prefix = this._getInstancePrefix();
		const connState = this._getBoolTriState('connected', { staleAfterSec: 0 });
		if (!prefix || !this._hasLoadedHistory || this._tracks.length < 3 || !this._rangeEnd || connState === false) {
			return;
		}
		const now = Date.now();
		this._rangeEnd = now;
		this._rangeStart = now - this._hours * 3600 * 1000;

		const liveValues = [
			this._getBoolTriState('vd1', { staleAfterSec: 0 }),
			this._getConfirmedNum('modeCode', { staleAfterSec: 0 }),
			this._getLiveTrack3Value(prefix),
		];

		for (let t = 0; t < 3; t++) {
			const val = liveValues[t];
			const segs = this._tracks[t]?.segments;
			if (!segs || segs.length === 0) {
				continue;
			}
			if (val === null || val === undefined) {
				const last = segs[segs.length - 1];
				if (last.unknown) {
					last.end = now;
				} else {
					last.end = now;
					segs.push({
						trackIdx: t,
						start: now,
						end: now,
						label: UNKNOWN_LABEL,
						color: LUX_COLORS.unknown,
						unknown: true,
						isActive: false,
						isDefrost: false,
					});
				}
				continue;
			}
			const meta = this._mapTrackValue(t, val);
			const last = segs[segs.length - 1];
			if (!last.unknown && last.label === meta.label && last.color === meta.color) {
				last.end = now;
			} else {
				last.end = now;
				segs.push({
					trackIdx: t,
					start: now,
					end: now,
					label: meta.label,
					color: meta.color,
					unknown: false,
					isActive: meta.isActive === true,
					isDefrost: meta.isDefrost === true,
				});
			}
		}
		this._syncRangePicker();
	}

	_resolveTrack3FullId(prefix) {
		const raw = String(this._settings?.track3State || '').trim();
		if (!raw || raw.toLowerCase() === 'auto') {
			return `${prefix}.${DEFAULT_TRACK3_RELATIVE}`;
		}
		if (/^[a-z0-9_-]+\.\d+\./i.test(raw)) {
			return raw;
		}
		return `${prefix}.${raw.replace(/^\.+/, '')}`;
	}

	_normalizeOid(prefix, rawOid) {
		const clean = String(rawOid || '').trim();
		if (!clean) {
			return '';
		}
		return /^[a-z0-9_-]+\.\d+\./i.test(clean) ? clean : `${prefix}.${clean.replace(/^\.+/, '')}`;
	}

	async _loadAdapterConfig(prefix, activeSocket) {
		if (this._cachedAdapterPrefix === prefix && this._cachedAdapterCfg !== null) {
			return this._cachedAdapterCfg;
		}
		const cfg = {
			historyInstance: '',
			extThermalOid: '',
			extPowerOid: '',
			pvWpPowerOid: '',
			pvWpPowerUnit: 'W',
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

				const rawPvWpPower = String(n.pv_wp_power_dp || '').trim();
				if (rawPvWpPower) {
					cfg.pvWpPowerOid = rawPvWpPower;
					cfg.pvWpPowerUnit = String(n.pv_wp_power_unit || 'W').trim() || 'W';
				}
			} catch {
				/* Fallback */
			}
		}
		this._cachedAdapterPrefix = prefix;
		this._cachedAdapterCfg = cfg;
		return cfg;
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

	async _fetchNumericHistoryPoints(oid, start, end, historyInstances, activeSocket, factor) {
		if (!oid || !activeSocket || typeof activeSocket.getHistory !== 'function') {
			return [];
		}

		const parsePts = res => {
			const rawList = Array.isArray(res) ? res : Array.isArray(res?.result) ? res.result : [];
			return rawList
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

		for (const inst of historyInstances) {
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
				count: 180,
				limit: HISTORY_LIMIT,
				from: false,
				ack: false,
				q: true,
			});

			if (pts.length < 2) {
				const altPts = await query({
					start,
					end,
					aggregate: 'onchange',
					limit: HISTORY_LIMIT,
					from: false,
					ack: false,
					q: true,
				});
				if (altPts.length > pts.length) {
					pts = altPts;
				}
			}

			if (!pts.some(p => p.ts <= start)) {
				const anchorPts = await query({
					start: start - 7 * 24 * 3600 * 1000,
					end: start,
					aggregate: 'minmax',
					count: 40,
					limit: 200,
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
				return pts;
			}
		}

		return [];
	}

	async _queryCounterDeltaKwh(
		oid,
		start,
		end,
		explicitWidgetInst,
		adapterHistoryInst,
		activeSocket,
		fallbackStateKey,
		allowLive,
	) {
		if (!oid) {
			return null;
		}
		const meta = await this._getOidHistoryMeta(oid, activeSocket);
		if (this._socket !== activeSocket) {
			return null;
		}
		const factor = unitToKwhFactor(meta.unit);
		const histInstances = await this._resolveOidHistoryCandidates(
			oid,
			explicitWidgetInst,
			adapterHistoryInst,
			activeSocket,
		);

		const [pts, liveRaw] = await Promise.all([
			this._fetchNumericHistoryPoints(oid, start, end, histInstances, activeSocket, factor),
			allowLive ? this._readLiveNumericVal(oid, fallbackStateKey, activeSocket) : Promise.resolve(null),
		]);

		if (this._socket !== activeSocket || pts.length === 0) {
			return null;
		}

		const series = [...pts];
		if (liveRaw !== null) {
			const liveKwh = liveRaw * factor;
			const last = series[series.length - 1];
			if (!last || end >= last.ts) {
				series.push({ ts: end, val: liveKwh });
			}
		}

		if (series.length < 2) {
			return null;
		}

		let startIdx = 0;
		for (let i = 0; i < series.length; i++) {
			if (series[i].ts <= start) {
				startIdx = i;
			} else {
				break;
			}
		}

		const windowPts = series.slice(startIdx).filter(p => p.ts <= end);
		if (windowPts.length < 2) {
			return null;
		}

		const firstVal = windowPts[0].val;
		const lastVal = windowPts[windowPts.length - 1].val;
		if (lastVal >= firstVal) {
			return Math.max(0, lastVal - firstVal);
		}

		let sum = 0;
		for (let i = 1; i < windowPts.length; i++) {
			const diff = windowPts[i].val - windowPts[i - 1].val;
			if (diff > 0) {
				sum += diff;
			}
		}
		return Math.max(0, sum);
	}

	async _queryPowerIntegralKwh(
		oid,
		start,
		end,
		explicitWidgetInst,
		adapterHistoryInst,
		activeSocket,
		fallbackUnit,
		allowLive,
	) {
		if (!oid) {
			return null;
		}
		const meta = await this._getOidHistoryMeta(oid, activeSocket);
		if (this._socket !== activeSocket) {
			return null;
		}
		const factor = unitToKwFactor(meta.unit, fallbackUnit);
		const histInstances = await this._resolveOidHistoryCandidates(
			oid,
			explicitWidgetInst,
			adapterHistoryInst,
			activeSocket,
		);

		const [pts, liveRaw] = await Promise.all([
			this._fetchNumericHistoryPoints(oid, start, end, histInstances, activeSocket, factor),
			allowLive ? this._readLiveNumericVal(oid, null, activeSocket) : Promise.resolve(null),
		]);

		if (this._socket !== activeSocket || pts.length === 0) {
			return null;
		}

		const series = pts.map(p => ({ ts: p.ts, val: Math.max(0, p.val) }));
		if (liveRaw !== null) {
			const last = series[series.length - 1];
			if (!last || end >= last.ts) {
				series.push({ ts: end, val: Math.max(0, liveRaw * factor) });
			}
		}

		if (series.length < 2) {
			return null;
		}

		let totalKwh = 0;
		let coveredMs = 0;
		for (let i = 1; i < series.length; i++) {
			const p0 = series[i - 1];
			const p1 = series[i];
			if (p1.ts <= start || p0.ts >= end) {
				continue;
			}
			const dtRaw = p1.ts - p0.ts;
			if (dtRaw <= 0 || dtRaw > MAX_INTEGRATION_GAP_MS) {
				continue;
			}
			const tA = Math.max(start, p0.ts);
			const tB = Math.min(end, p1.ts);
			if (tB <= tA) {
				continue;
			}
			const ratioA = (tA - p0.ts) / dtRaw;
			const ratioB = (tB - p0.ts) / dtRaw;
			const vA = p0.val + (p1.val - p0.val) * ratioA;
			const vB = p0.val + (p1.val - p0.val) * ratioB;
			totalKwh += ((vA + vB) / 2) * ((tB - tA) / 3600000);
			coveredMs += tB - tA;
		}

		return coveredMs > 0 ? Math.max(0, totalKwh) : null;
	}

	async _queryTempStats(oid, start, end, explicitWidgetInst, adapterHistoryInst, activeSocket, allowLive) {
		if (!oid) {
			return { avg: null, min: null, max: null, sourceInfo: '' };
		}
		const histInstances = await this._resolveOidHistoryCandidates(
			oid,
			explicitWidgetInst,
			adapterHistoryInst,
			activeSocket,
		);

		const [pts, liveRaw] = await Promise.all([
			this._fetchNumericHistoryPoints(oid, start, end, histInstances, activeSocket, 1),
			allowLive ? this._readLiveNumericVal(oid, 'outsideTemp', activeSocket) : Promise.resolve(null),
		]);

		if (this._socket !== activeSocket || pts.length === 0) {
			return { avg: null, min: null, max: null, sourceInfo: `Geprüft (ohne History): ${oid}` };
		}

		const series = [...pts];
		if (liveRaw !== null) {
			const last = series[series.length - 1];
			if (!last || end >= last.ts) {
				series.push({ ts: end, val: liveRaw });
			}
		}

		let minVal = Infinity;
		let maxVal = -Infinity;
		let weightedSum = 0;
		let coveredMs = 0;
		let inWinSum = 0;
		let inWinCount = 0;

		for (const pt of series) {
			if (pt.ts >= start && pt.ts <= end) {
				if (pt.val < minVal) {
					minVal = pt.val;
				}
				if (pt.val > maxVal) {
					maxVal = pt.val;
				}
				inWinSum += pt.val;
				inWinCount++;
			}
		}

		for (let i = 1; i < series.length; i++) {
			const p0 = series[i - 1];
			const p1 = series[i];
			if (p1.ts <= start || p0.ts >= end) {
				continue;
			}
			const dtRaw = p1.ts - p0.ts;
			if (dtRaw <= 0 || dtRaw > MAX_INTEGRATION_GAP_MS) {
				continue;
			}
			const tA = Math.max(start, p0.ts);
			const tB = Math.min(end, p1.ts);
			if (tB <= tA) {
				continue;
			}
			const ratioA = (tA - p0.ts) / dtRaw;
			const ratioB = (tB - p0.ts) / dtRaw;
			const vA = p0.val + (p1.val - p0.val) * ratioA;
			const vB = p0.val + (p1.val - p0.val) * ratioB;
			if (vA < minVal) {
				minVal = vA;
			}
			if (vA > maxVal) {
				maxVal = vA;
			}
			if (vB < minVal) {
				minVal = vB;
			}
			if (vB > maxVal) {
				maxVal = vB;
			}
			const dt = tB - tA;
			weightedSum += ((vA + vB) / 2) * dt;
			coveredMs += dt;
		}

		const avg = coveredMs > 0 ? weightedSum / coveredMs : inWinCount > 0 ? inWinSum / inWinCount : null;
		return {
			avg,
			min: Number.isFinite(minVal) ? minVal : avg,
			max: Number.isFinite(maxVal) ? maxVal : avg,
			sourceInfo: `Quelle: ${oid}`,
		};
	}

	async _resolveWindowEnergyMetric(
		candidates,
		start,
		end,
		explicitWidgetInst,
		adapterHistoryInst,
		activeSocket,
		allowLive,
	) {
		const checked = [];
		const seen = new Set();

		for (const cand of candidates) {
			if (!cand?.oid || seen.has(`${cand.kind}:${cand.oid}`)) {
				continue;
			}
			seen.add(`${cand.kind}:${cand.oid}`);
			checked.push(cand.oid);

			const kwh =
				cand.kind === 'power'
					? await this._queryPowerIntegralKwh(
							cand.oid,
							start,
							end,
							explicitWidgetInst,
							adapterHistoryInst,
							activeSocket,
							cand.fallbackUnit || 'W',
							allowLive,
						)
					: await this._queryCounterDeltaKwh(
							cand.oid,
							start,
							end,
							explicitWidgetInst,
							adapterHistoryInst,
							activeSocket,
							cand.stateKey || null,
							allowLive,
						);

			if (this._socket !== activeSocket) {
				return { kwh: null, caption: 'keine Zähler-Historie', sourceInfo: '' };
			}
			if (kwh !== null) {
				return {
					kwh,
					caption: cand.caption,
					sourceInfo: `Quelle: ${cand.oid}`,
				};
			}
		}

		return {
			kwh: null,
			caption: 'keine Zähler-Historie',
			sourceInfo: checked.length > 0 ? `Geprüft (ohne History): ${checked.join(', ')}` : '',
		};
	}

	_mapTrackValue(trackIdx, rawVal) {
		if (rawVal === null || rawVal === undefined) {
			return {
				label: UNKNOWN_LABEL,
				color: LUX_COLORS.unknown,
				unknown: true,
				isActive: false,
				isDefrost: false,
			};
		}

		if (trackIdx === 0) {
			const tri = this._toTriBool(rawVal);
			if (tri === null) {
				return {
					label: UNKNOWN_LABEL,
					color: LUX_COLORS.unknown,
					unknown: true,
					isActive: false,
					isDefrost: false,
				};
			}
			return tri
				? { label: 'Verdichter EIN', color: LUX_COLORS.heat, unknown: false, isActive: true, isDefrost: false }
				: { label: 'AUS', color: IDLE_COLOR, unknown: false, isActive: false, isDefrost: false };
		}

		if (trackIdx === 1) {
			const num = this._toNum(rawVal);
			if (num !== null && MODE_MAP[num]) {
				const m = MODE_MAP[num];
				return {
					label: m.label,
					color: m.color,
					unknown: false,
					isActive: num !== 5 && num !== 3,
					isDefrost: num === 4,
				};
			}
			const text = String(rawVal).trim();
			if (!text) {
				return {
					label: UNKNOWN_LABEL,
					color: LUX_COLORS.unknown,
					unknown: true,
					isActive: false,
					isDefrost: false,
				};
			}
			return {
				label: text,
				color: LUX_COLORS.slate,
				unknown: false,
				isActive: false,
				isDefrost: text.toLowerCase().includes('abtau'),
			};
		}

		const tri = this._toTriBool(rawVal);
		if (tri !== null) {
			return tri
				? {
						label: 'Adapter-Eingriff aktiv',
						color: LUX_COLORS.override,
						unknown: false,
						isActive: true,
						isDefrost: false,
					}
				: { label: 'Kein Eingriff', color: IDLE_COLOR, unknown: false, isActive: false, isDefrost: false };
		}

		const str = String(rawVal).trim();
		const lower = str.toLowerCase();
		if (!str || lower.includes('leerlauf') || lower.includes('standard') || lower === 'aus' || lower === 'none') {
			return { label: 'Kein Eingriff', color: IDLE_COLOR, unknown: false, isActive: false, isDefrost: false };
		}
		if (
			lower.includes('takt') ||
			lower.includes('kopplung') ||
			lower.includes('vorheiz') ||
			lower.includes('nachheiz') ||
			lower.includes('verlänger')
		) {
			return { label: str, color: LUX_COLORS.override, unknown: false, isActive: true, isDefrost: false };
		}
		if (lower.includes('warmwasser') || lower.includes('ww')) {
			return { label: str, color: LUX_COLORS.water, unknown: false, isActive: true, isDefrost: false };
		}
		if (lower.includes('pv') || lower.includes('boost')) {
			return { label: str, color: '#d4a33a', unknown: false, isActive: true, isDefrost: false };
		}
		if (lower.includes('zwangsheiz') || lower.includes('heiz')) {
			return { label: str, color: LUX_COLORS.heat, unknown: false, isActive: true, isDefrost: false };
		}

		let hash = 0;
		for (let i = 0; i < str.length; i++) {
			hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
		}
		return {
			label: str,
			color: EXTRA_PALETTE[hash % EXTRA_PALETTE.length],
			unknown: false,
			isActive: true,
			isDefrost: false,
		};
	}

	async _isHistoryLoggingConfigured(prefix, historyInstance, activeSocket) {
		const cacheKey = `${prefix}|${historyInstance}`;
		if (this._loggingCheckKey === cacheKey && this._loggingConfigured !== null) {
			return this._loggingConfigured;
		}
		if (!activeSocket || typeof activeSocket.getObject !== 'function') {
			return null;
		}
		try {
			const [metaMode, metaVd1] = await Promise.all([
				this._getOidHistoryMeta(`${prefix}.Information.08_OperatingState.WP_BZ_akt`, activeSocket),
				this._getOidHistoryMeta(`${prefix}.Information.03_Outputs.VD1out`, activeSocket),
			]);
			if (this._socket !== activeSocket) {
				return null;
			}
			const configured = metaMode.historyInstances.length > 0 || metaVd1.historyInstances.length > 0;
			this._loggingCheckKey = cacheKey;
			this._loggingConfigured = configured;
			return configured;
		} catch {
			return null;
		}
	}

	/**
	 * Liest History-Punkte für eine Spur mit automatischer Per-OID-Instanz-Erkennung (`common.custom`).
	 *
	 * @param {string} stateId - Vollständige State-ID.
	 * @param {number} start - Fensterbeginn in ms.
	 * @param {number} end - Fensterende in ms.
	 * @param {string} explicitWidgetInst - Optionale Widget-Instanzvorgabe.
	 * @param {string} adapterHistoryInst - Standard-History-Instanz aus Adapter.
	 * @param {Record<string, unknown>} activeSocket - Aktiver Socket.
	 * @returns {Promise<{ points: Array<{ ts: number, val: unknown, unknown: boolean }>, truncated: boolean }>} History-Punkte.
	 */
	async _queryStateHistory(stateId, start, end, explicitWidgetInst, adapterHistoryInst, activeSocket) {
		if (!activeSocket || typeof activeSocket.getHistory !== 'function') {
			return { points: [], truncated: false };
		}

		const normalize = res => {
			const rawList = Array.isArray(res) ? res : Array.isArray(res?.result) ? res.result : [];
			const sorted = rawList
				.filter(p => p && typeof p.ts === 'number' && Number.isFinite(p.ts))
				.sort((a, b) => a.ts - b.ts);
			const deduped = [];
			for (const pt of sorted) {
				const q = typeof pt.q === 'number' && Number.isFinite(pt.q) ? pt.q : 0;
				const isBad = pt.val === null || pt.val === undefined || q >= 0x40;
				const normalizedPt = { ts: pt.ts, val: isBad ? null : pt.val, unknown: isBad };
				if (deduped.length > 0 && deduped[deduped.length - 1].ts === normalizedPt.ts) {
					deduped[deduped.length - 1] = normalizedPt;
				} else {
					deduped.push(normalizedPt);
				}
			}
			return { points: deduped, rawCount: rawList.length };
		};

		const histInstances = await this._resolveOidHistoryCandidates(
			stateId,
			explicitWidgetInst,
			adapterHistoryInst,
			activeSocket,
		);

		for (const inst of histInstances) {
			const baseOpts = {
				start,
				end,
				aggregate: 'onchange',
				limit: HISTORY_LIMIT,
				from: false,
				ack: false,
				q: true,
			};
			if (inst) {
				baseOpts.instance = inst;
			}
			try {
				const mainRes = await activeSocket.getHistory(stateId, baseOpts);
				if (this._socket !== activeSocket) {
					return { points: [], truncated: false };
				}
				const main = normalize(mainRes);
				const truncated = main.rawCount >= HISTORY_LIMIT;

				if (!main.points.some(p => p.ts <= start)) {
					const anchorOpts = {
						start: start - 48 * 3600 * 1000,
						end: start,
						aggregate: 'onchange',
						limit: 200,
						from: false,
						ack: false,
						q: true,
					};
					if (inst) {
						anchorOpts.instance = inst;
					}
					try {
						const anchorRes = await activeSocket.getHistory(stateId, anchorOpts);
						if (this._socket === activeSocket) {
							const before = normalize(anchorRes).points.filter(p => p.ts <= start);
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
				/* nächste Instanz versuchen */
			}
		}

		return { points: [], truncated: false };
	}

	_buildSegments(trackIdx, points, liveVal, start, end) {
		if (!Array.isArray(points) || points.length === 0) {
			return [];
		}

		const cleaned = points.map(p => ({ ts: p.ts, val: p.val, unknown: Boolean(p.unknown) }));

		if (liveVal !== null && liveVal !== undefined) {
			const last = cleaned[cleaned.length - 1];
			if (last.ts < end && (last.unknown || last.val !== liveVal)) {
				cleaned.push({ ts: end, val: liveVal, unknown: false });
			}
		}

		let anchor = null;
		let startIndex = 0;
		for (let i = 0; i < cleaned.length; i++) {
			if (cleaned[i].ts <= start) {
				anchor = cleaned[i];
				startIndex = i + 1;
			} else {
				break;
			}
		}

		const rawSegments = [];
		let cursor = start;
		let currentVal = anchor && !anchor.unknown ? anchor.val : null;
		let currentUnknown = !anchor || anchor.unknown;
		let startedBeforeWindow = Boolean(anchor && !anchor.unknown);

		for (let i = startIndex; i < cleaned.length; i++) {
			const pt = cleaned[i];
			if (pt.ts > end) {
				break;
			}
			if (pt.ts > cursor) {
				rawSegments.push({
					val: currentVal,
					unknown: currentUnknown,
					start: cursor,
					end: pt.ts,
					startedBeforeWindow,
				});
				cursor = pt.ts;
				startedBeforeWindow = false;
			}
			currentVal = pt.unknown ? null : pt.val;
			currentUnknown = pt.unknown;
		}

		if (cursor < end) {
			rawSegments.push({
				val: currentVal,
				unknown: currentUnknown,
				start: cursor,
				end,
				startedBeforeWindow,
			});
		}

		const merged = [];
		for (const seg of rawSegments) {
			const meta = seg.unknown
				? { label: UNKNOWN_LABEL, color: LUX_COLORS.unknown, unknown: true, isActive: false, isDefrost: false }
				: this._mapTrackValue(trackIdx, seg.val);
			const prev = merged[merged.length - 1];
			if (prev && prev.unknown === meta.unknown && prev.label === meta.label && prev.color === meta.color) {
				prev.end = seg.end;
			} else {
				merged.push({
					trackIdx,
					start: seg.start,
					end: seg.end,
					label: meta.label,
					color: meta.color,
					unknown: meta.unknown,
					isActive: meta.isActive === true,
					isDefrost: meta.isDefrost === true,
					startedBeforeWindow: seg.startedBeforeWindow,
				});
			}
		}
		return merged;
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
		const { start, end, isLive } = win;
		const cfg = this._settings || {};

		if (r.statusBadgeWrap && cfg.showCoverageBadge !== false) {
			r.statusBadgeWrap.innerHTML = luxBadge('info', 'Lade …');
		}

		const adapterCfg = await this._loadAdapterConfig(prefix, activeSocket);
		if (!this._connected || seq !== this._fetchSeq || this._socket !== activeSocket) {
			return;
		}

		const explicitWidgetHist = String(cfg.historyInstance || '').trim();

		const id1 = `${prefix}.Information.03_Outputs.VD1out`;
		const id2 = `${prefix}.Information.08_OperatingState.WP_BZ_akt`;
		const id3 = this._resolveTrack3FullId(prefix);

		const needHeat = cfg.showMetricHeat !== false || cfg.showMetricCop !== false;
		const needEnergy = cfg.showMetricEnergy !== false || cfg.showMetricCop !== false;
		const needTemp = cfg.showMetricAvgTemp !== false;

		const manualThermalOid = this._normalizeOid(prefix, cfg.thermalEnergyOid);
		const manualEnergyOid = this._normalizeOid(prefix, cfg.electricalEnergyOid);
		const outsideTempOid =
			this._normalizeOid(prefix, cfg.outsideTempOid) || `${prefix}.${DEFAULT_OUTSIDE_TEMP_RELATIVE}`;

		const thermalCandidates = [
			...(manualThermalOid ? [{ kind: 'counter', oid: manualThermalOid, caption: 'WMZ (Widget)' }] : []),
			...(adapterCfg.extThermalOid
				? [{ kind: 'counter', oid: adapterCfg.extThermalOid, caption: 'externer WMZ' }]
				: []),
			{
				kind: 'counter',
				oid: `${prefix}.${DEFAULT_THERMAL_RELATIVE}`,
				stateKey: 'thermalTotal',
				caption: 'thermisch (Zähler)',
			},
			{
				kind: 'power',
				oid: `${prefix}.Information.16_Efficiency.Live.live_thermal_power`,
				fallbackUnit: 'W',
				caption: 'thermisch (Leistung)',
			},
			{
				kind: 'power',
				oid: `${prefix}.Information.12_SystemInfo.current_heat_output`,
				fallbackUnit: 'W',
				caption: 'thermisch (Leistung)',
			},
		];

		const energyCandidates = [
			...(manualEnergyOid ? [{ kind: 'counter', oid: manualEnergyOid, caption: 'Stromzähler (Widget)' }] : []),
			...(adapterCfg.extPowerOid
				? [{ kind: 'counter', oid: adapterCfg.extPowerOid, caption: 'externer Stromzähler' }]
				: []),
			{
				kind: 'counter',
				oid: `${prefix}.${DEFAULT_ENERGY_RELATIVE}`,
				stateKey: 'energyTotal',
				caption: 'elektrisch (Zähler)',
			},
			{
				kind: 'power',
				oid: `${prefix}.Information.16_Efficiency.Live.live_electrical_power`,
				fallbackUnit: 'W',
				caption: 'elektrisch (Leistung)',
			},
			{
				kind: 'power',
				oid: `${prefix}.Information.12_SystemInfo.current_power_consumption`,
				fallbackUnit: 'W',
				caption: 'elektrisch (Leistung)',
			},
			...(adapterCfg.pvWpPowerOid
				? [
						{
							kind: 'power',
							oid: adapterCfg.pvWpPowerOid,
							fallbackUnit: adapterCfg.pvWpPowerUnit,
							caption: 'elektrisch (PV-Sensor)',
						},
					]
				: []),
		];

		const connState = this._getBoolTriState('connected', { staleAfterSec: 0 });
		const allowLive = isLive && connState !== false;
		const liveVd1 = allowLive ? this._getBoolTriState('vd1', { staleAfterSec: 0 }) : null;
		const liveMode = allowLive ? this._getConfirmedNum('modeCode', { staleAfterSec: 0 }) : null;
		const live3 = allowLive ? this._getLiveTrack3Value(prefix) : null;

		const [res1, res2, res3, thermalRes, energyRes, tempRes] = await Promise.all([
			this._queryStateHistory(id1, start, end, explicitWidgetHist, adapterCfg.historyInstance, activeSocket),
			this._queryStateHistory(id2, start, end, explicitWidgetHist, adapterCfg.historyInstance, activeSocket),
			this._queryStateHistory(id3, start, end, explicitWidgetHist, adapterCfg.historyInstance, activeSocket),
			needHeat
				? this._resolveWindowEnergyMetric(
						thermalCandidates,
						start,
						end,
						explicitWidgetHist,
						adapterCfg.historyInstance,
						activeSocket,
						allowLive,
					)
				: Promise.resolve({ kwh: null, caption: 'deaktiviert', sourceInfo: '' }),
			needEnergy
				? this._resolveWindowEnergyMetric(
						energyCandidates,
						start,
						end,
						explicitWidgetHist,
						adapterCfg.historyInstance,
						activeSocket,
						allowLive,
					)
				: Promise.resolve({ kwh: null, caption: 'deaktiviert', sourceInfo: '' }),
			needTemp
				? this._queryTempStats(
						outsideTempOid,
						start,
						end,
						explicitWidgetHist,
						adapterCfg.historyInstance,
						activeSocket,
						allowLive,
					)
				: Promise.resolve({ avg: null, min: null, max: null, sourceInfo: '' }),
		]);

		if (
			!this._connected ||
			seq !== this._fetchSeq ||
			this._socket !== activeSocket ||
			this._getInstancePrefix() !== prefix
		) {
			return;
		}

		const totalPoints = res1.points.length + res2.points.length + res3.points.length;
		this._hasLoadedHistory = totalPoints > 0;
		this._historyTruncated = res1.truncated || res2.truncated || res3.truncated;
		this._rangeStart = start;
		this._rangeEnd = end;
		this._tracks = [
			{ name: 'Verdichter', segments: this._buildSegments(0, res1.points, liveVd1, start, end) },
			{ name: 'Anlagen-Modus', segments: this._buildSegments(1, res2.points, liveMode, start, end) },
			{ name: 'Adapter-Eingriff', segments: this._buildSegments(2, res3.points, live3, start, end) },
		];

		let computedCop = null;
		if (thermalRes.kwh !== null && energyRes.kwh !== null && energyRes.kwh >= MIN_ENERGY_FOR_COP_KWH) {
			const ratio = thermalRes.kwh / energyRes.kwh;
			if (Number.isFinite(ratio) && ratio > 0 && ratio <= 15) {
				computedCop = ratio;
			}
		}
		this._energySummary = {
			thermalKwh: thermalRes.kwh,
			thermalCaption: thermalRes.caption,
			thermalSourceInfo: thermalRes.sourceInfo,
			energyKwh: energyRes.kwh,
			energyCaption: energyRes.caption,
			energySourceInfo: energyRes.sourceInfo,
			cop: computedCop,
		};
		this._tempSummary = tempRes;

		if (!this._hasLoadedHistory) {
			const configured = await this._isHistoryLoggingConfigured(
				prefix,
				explicitWidgetHist || adapterCfg.historyInstance,
				activeSocket,
			);
			if (!this._connected || seq !== this._fetchSeq || this._socket !== activeSocket) {
				return;
			}
			this._loggingConfigured = configured;
		}

		this._syncRangePicker();
		this._renderHeaderStatusPills();
		this._renderTimeline();
		this._updateSummaryMetrics();
		this._renderDecisionLog(true);
	}

	_syncMetricsVisibility() {
		const r = this._refs;
		if (!r?.metricsGrid) {
			return;
		}
		const cfg = this._settings || {};
		const tileDefs = [
			[r.metricStartsTile, cfg.showMetricStarts !== false],
			[r.metricMedianTile, cfg.showMetricMedian !== false],
			[r.metricDefrostTile, cfg.showMetricDefrost !== false],
			[r.metricHeatTile, cfg.showMetricHeat !== false],
			[r.metricEnergyTile, cfg.showMetricEnergy !== false],
			[r.metricCopTile, cfg.showMetricCop !== false],
			[r.metricTempTile, cfg.showMetricAvgTemp !== false],
		];

		let visibleCount = 0;
		for (const [el, visible] of tileDefs) {
			if (el) {
				el.classList.toggle('hidden', !visible);
				if (visible) {
					visibleCount++;
				}
			}
		}

		r.metricsGrid.classList.toggle('hidden', visibleCount === 0);
		if (visibleCount === 0) {
			return;
		}

		let cols;
		if (this._effectiveLayout === 'mobile') {
			cols = Math.min(2, visibleCount);
		} else if (this._effectiveLayout === 'tablet') {
			cols = visibleCount <= 2 ? visibleCount : Math.min(3, visibleCount);
		} else if (this._isWideDesktop) {
			cols = Math.min(visibleCount, 7);
		} else {
			cols = visibleCount <= 4 ? visibleCount : Math.min(4, Math.ceil(visibleCount / 2));
		}
		r.metricsGrid.style.setProperty('--tl-metric-cols', String(Math.max(1, cols)));
	}

	_renderHeaderStatusPills() {
		const container = this._refs?.statusPills;
		if (!container) {
			return;
		}
		if (this._settings?.showHeaderStatusPills === false) {
			container.replaceChildren();
			container.classList.add('hidden');
			return;
		}
		container.classList.remove('hidden');

		const prefix = this._getInstancePrefix();
		const connState = this._getBoolTriState('connected', { staleAfterSec: 0 });
		if (!prefix || !this._socket || connState === false) {
			container.replaceChildren();
			return;
		}

		const isMobile = this._effectiveLayout === 'mobile';
		const pills = [];

		const modeCode = this._getConfirmedNum('modeCode', { staleAfterSec: 0 });
		if (modeCode !== null && MODE_MAP[modeCode]) {
			const m = MODE_MAP[modeCode];
			const accent = m.pillColor || m.color;
			pills.push({
				text: isMobile ? m.shortLabel : m.label,
				title: `Aktueller Anlagen-Modus: ${m.label}`,
				color: accent,
				solidGlow: modeCode !== 5,
			});
		}

		const vd1 = this._getBoolTriState('vd1', { staleAfterSec: 0 });
		if (vd1 === true) {
			pills.push({
				text: isMobile ? 'VD' : 'Verdichter EIN',
				title: 'Verdichter läuft aktuell',
				color: LUX_COLORS.heat,
				solidGlow: true,
			});
		}

		const zipOn = this._getBoolTriState('zipActive', { staleAfterSec: 0 }) === true;
		if (zipOn) {
			pills.push({
				text: isMobile ? 'ZIP' : 'ZIP aktiv',
				title: 'Zirkulationspumpe aktiv',
				color: '#14b8a6',
				solidGlow: true,
			});
		}

		const pvBoost = this._getBoolTriState('pvBoost', { staleAfterSec: 0 }) === true;
		const liveOv = this._getLiveTrack3Value(prefix);
		const ovMeta = liveOv !== null && liveOv !== undefined ? this._mapTrackValue(2, liveOv) : null;

		if (pvBoost) {
			pills.push({
				text: isMobile ? 'PV' : 'PV-Boost',
				title: 'PV-Überschuss-Boost aktiv',
				color: '#d4a33a',
				solidGlow: true,
			});
		} else if (!isMobile && ovMeta && ovMeta.isActive && !ovMeta.unknown) {
			const cleanLabel = ovMeta.label.length > 18 ? `${ovMeta.label.slice(0, 17)}\u2026` : ovMeta.label;
			pills.push({
				text: cleanLabel,
				title: `Aktiver Adapter-Eingriff: ${ovMeta.label}`,
				color: ovMeta.color,
				solidGlow: true,
			});
		}

		const frag = document.createDocumentFragment();
		for (const p of pills) {
			const span = document.createElement('span');
			span.className = 'tl-status-pill';
			span.title = p.title;
			span.style.color = parseColorRgba(p.color, LUX_COLORS.slate, 1);
			span.style.borderColor = parseColorRgba(p.color, LUX_COLORS.slate, 0.42);
			span.style.backgroundColor = parseColorRgba(p.color, LUX_COLORS.slate, 0.16);

			const dot = document.createElement('span');
			dot.className = `tl-status-dot${p.solidGlow ? ' glow' : ''}`;
			span.appendChild(dot);
			span.appendChild(document.createTextNode(p.text));
			frag.appendChild(span);
		}
		container.replaceChildren(frag);
	}

	_fmtKwh(val) {
		if (val === null || !Number.isFinite(val)) {
			return '\u2013';
		}
		const digits = val < 10 ? 2 : 1;
		return luxFmt(val, digits, 'kWh');
	}

	_updateEnergyAndTempMetrics() {
		const r = this._refs;
		const e = this._energySummary;
		const t = this._tempSummary;
		const spanLabel = this._formatSpanBadge();

		if (r.metricHeatLabel) {
			r.metricHeatLabel.textContent = `Wärmemenge (${spanLabel})`;
		}
		if (r.metricEnergyLabel) {
			r.metricEnergyLabel.textContent = `Energie (${spanLabel})`;
		}
		if (r.metricCopLabel) {
			r.metricCopLabel.textContent = `COP (${spanLabel})`;
		}
		if (r.metricTempLabel) {
			r.metricTempLabel.textContent = `Ø Außen (${spanLabel})`;
		}

		if (r.metricHeatVal && r.metricHeatCap) {
			r.metricHeatVal.textContent = this._fmtKwh(e.thermalKwh);
			r.metricHeatCap.textContent = e.thermalCaption;
			if (r.metricHeatTile) {
				r.metricHeatTile.title = e.thermalSourceInfo || '';
			}
		}

		if (r.metricEnergyVal && r.metricEnergyCap) {
			r.metricEnergyVal.textContent = this._fmtKwh(e.energyKwh);
			r.metricEnergyCap.textContent = e.energyCaption;
			if (r.metricEnergyTile) {
				r.metricEnergyTile.title = e.energySourceInfo || '';
			}
		}

		if (r.metricCopVal && r.metricCopCap) {
			r.metricCopVal.textContent = e.cop !== null ? luxFmt(e.cop, 2) : '\u2013';
			r.metricCopVal.classList.remove('cop-good', 'cop-warn', 'cop-bad');
			if (e.cop !== null) {
				if (e.cop >= 3.5) {
					r.metricCopVal.classList.add('cop-good');
				} else if (e.cop >= 2.5) {
					r.metricCopVal.classList.add('cop-warn');
				} else {
					r.metricCopVal.classList.add('cop-bad');
				}
				r.metricCopCap.textContent = 'Wärme / Strom';
			} else if (e.thermalKwh !== null && e.energyKwh !== null && e.energyKwh < MIN_ENERGY_FOR_COP_KWH) {
				r.metricCopCap.textContent = 'Verbrauch < 0,05 kWh';
			} else {
				r.metricCopCap.textContent = 'Wärme / Strom';
			}
		}

		if (r.metricTempVal && r.metricTempCap) {
			r.metricTempVal.textContent = t.avg !== null ? luxFmt(t.avg, 1, '°C') : '\u2013';
			if (t.avg !== null && t.min !== null && t.max !== null) {
				r.metricTempCap.textContent = `Min ${luxFmt(t.min, 1)}° · Max ${luxFmt(t.max, 1)}°`;
			} else {
				r.metricTempCap.textContent = 'keine Temp.-Historie';
			}
			if (r.metricTempTile) {
				r.metricTempTile.title = t.sourceInfo || '';
			}
		}
	}

	_updateSummaryMetrics() {
		const r = this._refs;
		if (!r?.metricStartsVal) {
			return;
		}
		const cfg = this._settings || {};
		const spanLabel = this._formatSpanBadge();

		this._syncMetricsVisibility();
		this._updateEnergyAndTempMetrics();

		const span = Math.max(1, this._rangeEnd - this._rangeStart);
		const vdSegs = this._tracks[0]?.segments || [];
		const modeSegs = this._tracks[1]?.segments || [];

		const showTimeline = cfg.showTimeline !== false;
		const showLegend = cfg.showLegend !== false;
		const showCov = cfg.showCoverageBadge !== false;

		if (r.statusBadgeWrap) {
			r.statusBadgeWrap.classList.toggle('hidden', !showCov);
		}

		const hasHistory = this._hasLoadedHistory && (vdSegs.length > 0 || modeSegs.length > 0);
		if (r.timelineWrap) {
			r.timelineWrap.classList.toggle('hidden', !showTimeline || !hasHistory);
		}
		if (r.legend) {
			r.legend.classList.toggle('hidden', !showTimeline || !showLegend || !hasHistory);
		}
		if (r.emptyState) {
			r.emptyState.classList.toggle('hidden', !showTimeline || hasHistory);
			if (!hasHistory) {
				const reason =
					this._loggingConfigured === false
						? 'History-Logging für Verdichter (VD1out) und Betriebsart (WP_BZ_akt) ist noch nicht aktiviert (in den Adapter-Einstellungen konfigurierbar).'
						: 'Für den gewählten Zeitraum liegen keine gespeicherten Zustandswechsel vor.';
				r.emptyState.innerHTML = `<strong>Keine Historie im Zeitraum (${spanLabel}).</strong><br>Keine erfundenen Starts oder rückwirkend verlängerten Taktzeiten.<br>${reason}`;
			}
		}

		if (!hasHistory) {
			r.metricStartsLabel.textContent = `Starts (${spanLabel})`;
			r.metricStartsVal.textContent = '\u2013';
			r.metricStartsCap.textContent = 'kein Lebenszeitdurchschnitt';
			r.metricMedianVal.textContent = '\u2013';
			r.metricMedianCap.textContent = 'nur erfasste Takte';
			r.metricDefrostVal.textContent = '\u2013';
			r.metricDefrostCap.textContent = 'separate Betriebsart';
			if (r.coverageInfoBtn) {
				r.coverageInfoBtn.classList.add('hidden');
				r.coverageInfoBtn.setAttribute('aria-expanded', 'false');
			}
			if (r.coverageNote) {
				r.coverageNote.classList.add('hidden');
			}
			if (r.statusBadgeWrap && showCov) {
				r.statusBadgeWrap.innerHTML = luxBadge(
					this._loggingConfigured === false ? 'pending' : 'missing',
					this._loggingConfigured === false ? 'History inaktiv' : 'Keine Historie',
				);
			}
			return;
		}

		const runningSegs = vdSegs.filter(s => !s.unknown && s.isActive);
		const startsInWindow = runningSegs.filter(s => !s.startedBeforeWindow).length;
		const durationsMin = runningSegs
			.map(s => (Math.min(s.end, this._rangeEnd) - Math.max(s.start, this._rangeStart)) / 60000)
			.filter(d => d >= 0.25)
			.sort((a, b) => a - b);

		const medianMin =
			durationsMin.length > 0
				? durationsMin.length % 2 === 1
					? durationsMin[(durationsMin.length - 1) >> 1]
					: (durationsMin[durationsMin.length / 2 - 1] + durationsMin[durationsMin.length / 2]) / 2
				: null;

		const shortCount = durationsMin.filter(d => d < SHORT_CYCLE_MIN).length;
		const shortPct = durationsMin.length > 0 ? Math.round((shortCount / durationsMin.length) * 100) : null;

		const defrosts = modeSegs.filter(s => !s.unknown && s.isDefrost).length;

		const calcCoverage = segs => {
			if (segs.length === 0) {
				return 0;
			}
			let knownMs = 0;
			for (const s of segs) {
				if (s.unknown) {
					continue;
				}
				const a = Math.max(s.start, this._rangeStart);
				const b = Math.min(s.end, this._rangeEnd);
				if (b > a) {
					knownMs += b - a;
				}
			}
			return Math.max(0, Math.min(100, (knownMs / span) * 100));
		};

		const covVd = vdSegs.length > 0 ? calcCoverage(vdSegs) : null;
		const covMode = modeSegs.length > 0 ? calcCoverage(modeSegs) : null;
		const covParts = [covVd, covMode].filter(v => v !== null);
		const coveragePct = covParts.length > 0 ? Math.round(Math.min(...covParts)) : 0;

		r.metricStartsLabel.textContent = `Starts (${spanLabel})`;
		r.metricStartsVal.textContent = luxFmt(startsInWindow, 0);
		r.metricStartsCap.textContent =
			shortPct !== null ? `Kurztakte (<${SHORT_CYCLE_MIN}m): ${shortPct} %` : 'kein Lebenszeitdurchschnitt';

		r.metricMedianVal.textContent = medianMin !== null ? luxFmt(medianMin, 0, 'min') : '\u2013';
		r.metricMedianCap.textContent =
			durationsMin.length > 0 ? `${durationsMin.length} erfasste Takte` : 'keine erfassten Takte';

		r.metricDefrostVal.textContent = luxFmt(defrosts, 0);
		r.metricDefrostCap.textContent = 'separate Betriebsart';

		if (r.statusBadgeWrap && showCov) {
			const qual = this._historyTruncated || coveragePct < 90 ? 'pending' : 'confirmed';
			const text = this._historyTruncated
				? `Limit (${HISTORY_LIMIT})`
				: this._effectiveLayout === 'mobile'
					? `${coveragePct} %`
					: `Abdeckung ${coveragePct} %`;
			r.statusBadgeWrap.innerHTML = luxBadge(qual, text);
		}

		const isCoverageWarn = this._historyTruncated || coveragePct < 85;
		if (r.coverageInfoBtn) {
			r.coverageInfoBtn.classList.toggle('hidden', !showCov);
			r.coverageInfoBtn.classList.toggle('warn', isCoverageWarn);
			r.coverageInfoBtn.setAttribute('aria-expanded', String(this._coverageInfoOpen));
		}

		if (r.coverageNote) {
			const limitHint = this._historyTruncated
				? ` Hinweis: History-Limit (${HISTORY_LIMIT} Einträge) erreicht – kleineren Zeitraum wählen.`
				: '';
			r.coverageNote.className = `lux-note tl-note ${isCoverageWarn ? 'warn' : ''}`.trim();
			r.coverageNote.classList.toggle('hidden', !showCov || !this._coverageInfoOpen);
			r.coverageNote.textContent = `Datenabdeckung ${coveragePct} % im ${spanLabel}-Fenster. Unbekannte Bereiche bleiben sichtbar; Zustände werden nicht rückwirkend aufgefüllt.${limitHint}`;
		}
	}

	_syncDecisionListHeight() {
		const list = this._refs?.decisionList;
		if (!list || !this._decisionLogOpen) {
			return;
		}
		const visCountRaw = this._toNum(this._settings?.decisionVisibleCount);
		const visCount = visCountRaw !== null ? Math.max(1, Math.min(10, Math.round(visCountRaw))) : 3;
		const items = list.querySelectorAll('.dec-item');
		if (items.length === 0) {
			list.style.maxHeight = '';
			return;
		}

		const count = Math.min(visCount, items.length);
		const gap = 6;
		let totalHeight = 0;

		for (let i = 0; i < count; i++) {
			const rectH = items[i].getBoundingClientRect().height;
			const h = rectH > 0 ? rectH : items[i].offsetHeight;
			if (h <= 0) {
				list.style.maxHeight = `${visCount * 74 + Math.max(0, visCount - 1) * gap}px`;
				return;
			}
			totalHeight += h;
		}

		totalHeight += Math.max(0, count - 1) * gap + 2;
		list.style.maxHeight = `${Math.ceil(totalHeight)}px`;
	}

	_scheduleDecisionHeightSync() {
		if (!this._decisionLogOpen) {
			return;
		}
		if (typeof requestAnimationFrame !== 'function') {
			this._syncDecisionListHeight();
			return;
		}
		if (this._heightRaf) {
			cancelAnimationFrame(this._heightRaf);
		}
		this._heightRaf = requestAnimationFrame(() => {
			this._heightRaf = null;
			if (this._connected) {
				this._syncDecisionListHeight();
			}
		});
	}

	_renderBase() {
		const btns = TIMEFRAMES.map(
			tf =>
				`<button type="button" class="tf-btn" data-hours="${tf.hours}" aria-pressed="false">${tf.label}</button>`,
		).join('');

		const tpl = document.createElement('template');
		tpl.innerHTML = `
			<style>
				${LUX_DESIGN_STYLES}

				.tl-card {
					gap: 10px;
					min-width: 0;
				}

				/* Header: Titel + Betriebszustand + Abdeckung + (i)-Icon exakt auf einer Linie */
				.tl-header {
					margin-bottom: 2px;
					align-items: center;
					gap: 8px 10px;
					flex-wrap: nowrap;
				}
				.tl-header .lux-head {
					min-width: 0;
					flex: 1 1 auto;
				}
				.tl-header .lux-head h2,
				.tl-header .lux-sub {
					white-space: nowrap;
					overflow: hidden;
					text-overflow: ellipsis;
				}
				.tl-head-right {
					display: flex;
					align-items: center;
					justify-content: flex-end;
					flex-wrap: nowrap;
					gap: 6px;
					margin-left: auto;
					flex-shrink: 0;
				}
				.tl-badge-wrap {
					display: inline-flex;
					align-items: center;
					flex-shrink: 0;
				}
				.tl-head-right .lux-badge {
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
				.tl-head-right .lux-info-btn {
					width: 24px;
					height: 24px;
				}

				.tl-status-pills {
					display: inline-flex;
					align-items: center;
					flex-wrap: nowrap;
					gap: 5px;
				}
				.tl-status-pills:empty {
					display: none;
				}
				.tl-status-pill {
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
					flex-shrink: 0;
				}
				.tl-status-dot {
					width: 6px;
					height: 6px;
					border-radius: 50%;
					background: currentColor;
					flex-shrink: 0;
				}
				.tl-status-dot.glow {
					box-shadow: 0 0 6px currentColor;
				}

				.tl-controls {
					margin-bottom: 0;
					gap: 6px 10px;
				}
				.tl-controls-left {
					display: flex;
					align-items: center;
					flex-wrap: wrap;
					gap: 6px 8px;
					min-width: 0;
				}
				.tl-range-label {
					white-space: nowrap;
					flex-shrink: 0;
				}

				.tl-metrics {
					display: grid;
					grid-template-columns: repeat(var(--tl-metric-cols, 7), minmax(0, 1fr));
					gap: 8px;
					min-width: 0;
				}
				.tl-metrics .lux-metric {
					padding: 10px 10px;
				}
				.tl-metrics .lux-metric strong {
					font-size: 18px;
					margin-top: 4px;
				}
				.tl-metrics .lux-metric strong.cop-good { color: var(--lux-green); }
				.tl-metrics .lux-metric strong.cop-warn { color: var(--lux-amber); }
				.tl-metrics .lux-metric strong.cop-bad { color: var(--lux-red); }

				/* Größere, besser lesbare 3 Balken-Spuren */
				.tl-wrap {
					position: relative;
					margin-top: 4px;
					display: flex;
					flex-direction: column;
					gap: 10px;
					user-select: none;
					touch-action: pan-y;
				}

				.tl-track-row {
					display: grid;
					grid-template-columns: 118px minmax(0, 1fr);
					align-items: center;
					gap: 10px;
				}

				.tl-track-label {
					font-size: 12px;
					font-weight: 650;
					color: var(--lux-muted);
					white-space: nowrap;
					overflow: hidden;
					text-overflow: ellipsis;
				}

				.tl-lane {
					position: relative;
					height: 34px;
					border-radius: 8px;
					background: var(--lux-soft);
					border: 1px solid var(--lux-line);
					overflow: hidden;
				}

				.tl-seg {
					position: absolute;
					top: 0;
					bottom: 0;
					display: flex;
					align-items: center;
					justify-content: center;
					padding: 0 6px;
					font-size: 11.5px;
					font-weight: 700;
					color: #ffffff;
					white-space: nowrap;
					overflow: hidden;
					text-shadow: 0 1px 2px rgba(0, 0, 0, 0.45);
					border-right: 1px solid rgba(15, 23, 42, 0.18);
					transition: filter 0.12s ease;
				}
				.tl-seg.idle {
					color: var(--lux-muted);
					text-shadow: none;
				}
				.tl-seg.unknown {
					background-image: repeating-linear-gradient(
						-45deg,
						rgba(148, 163, 184, 0.25) 0 4px,
						rgba(148, 163, 184, 0.45) 4px 8px
					);
					color: var(--lux-muted);
					text-shadow: none;
				}
				.tl-seg.hovered {
					filter: brightness(1.12);
					outline: 1.5px solid var(--lux-text);
					z-index: 2;
				}

				.tl-axis-row {
					display: grid;
					grid-template-columns: 118px minmax(0, 1fr);
					gap: 10px;
					height: 16px;
				}
				.tl-axis-lane {
					position: relative;
					font-size: 10px;
					color: var(--lux-muted);
					font-variant-numeric: tabular-nums;
				}
				.tl-axis-tick {
					position: absolute;
					top: 0;
					transform: translateX(-50%);
					white-space: nowrap;
				}

				.tl-crosshair {
					position: absolute;
					top: 0;
					bottom: 18px;
					width: 0;
					border-left: 1.5px dashed var(--lux-accent);
					pointer-events: none;
					display: none;
					z-index: 5;
				}

				.tl-tooltip {
					position: absolute;
					min-width: 190px;
					max-width: 265px;
					background: rgba(18, 32, 54, 0.96);
					color: #f8fafc;
					border: 1px solid rgba(255, 255, 255, 0.18);
					border-radius: 10px;
					padding: 9px 11px;
					box-shadow: 0 10px 26px rgba(0, 0, 0, 0.42);
					font-size: 11.5px;
					line-height: 1.45;
					pointer-events: none;
					display: none;
					z-index: 12;
					font-variant-numeric: tabular-nums;
				}
				.tl-tt-range {
					color: #cbd5e1;
					font-size: 10.5px;
					padding-bottom: 5px;
					margin-bottom: 5px;
					border-bottom: 1px solid rgba(255, 255, 255, 0.14);
				}
				.tl-tt-row {
					display: flex;
					justify-content: space-between;
					align-items: center;
					gap: 10px;
				}
				.tl-tt-key { color: #94a3b8; }
				.tl-tt-val {
					display: inline-flex;
					align-items: center;
					gap: 6px;
					font-weight: 700;
					color: #f8fafc;
				}
				.tl-tt-dot {
					width: 8px;
					height: 8px;
					border-radius: 50%;
					flex-shrink: 0;
				}

				.tl-legend {
					margin-top: 2px;
					gap: 6px 12px;
				}
				.tl-note {
					margin-top: 2px;
					padding: 9px 12px;
				}

				/* Entscheidungsprotokoll deutlich abgesetzt + Kanal-Unterteilung (Modbus / EEPROM) */
				.dec-wrap {
					margin-top: 18px;
					border-top: 1px solid var(--lux-line);
					padding-top: 16px;
					display: flex;
					flex-direction: column;
					gap: 8px;
					min-width: 0;
				}
				.dec-toggle {
					width: 100%;
					display: flex;
					justify-content: space-between;
					align-items: center;
					gap: 8px;
					background: var(--lux-soft);
					color: var(--lux-text);
					border: 1px solid var(--lux-line);
					border-radius: 10px;
					padding: 8px 11px;
					cursor: pointer;
					font: inherit;
					font-size: 12px;
					text-align: left;
				}
				.dec-toggle-left {
					display: inline-flex;
					align-items: center;
					gap: 6px;
					font-weight: 650;
					white-space: nowrap;
				}
				.dec-preview {
					flex: 1;
					min-width: 0;
					overflow: hidden;
					text-overflow: ellipsis;
					white-space: nowrap;
					font-size: 11px;
					color: var(--lux-muted);
					text-align: right;
				}
				.dec-panel {
					display: flex;
					flex-direction: column;
					gap: 8px;
					min-width: 0;
				}
				.dec-filters-row {
					display: flex;
					align-items: center;
					justify-content: space-between;
					flex-wrap: wrap;
					gap: 6px 10px;
					min-width: 0;
				}
				.dec-channel-group {
					display: inline-flex;
					align-items: center;
					gap: 6px;
					min-width: 0;
				}
				.dec-channel-label {
					font-size: 10.5px;
					font-weight: 650;
					color: var(--lux-muted);
					white-space: nowrap;
				}
				.dec-channel-filters button[data-cfilter="modbus"].active {
					color: var(--lux-blue);
				}
				.dec-channel-filters button[data-cfilter="eeprom"].active {
					color: var(--lux-amber);
				}
				.dec-list {
					max-height: calc(var(--dec-visible-items, 3) * 76px);
					overflow-y: auto;
					display: flex;
					flex-direction: column;
					gap: 6px;
					padding-right: 2px;
				}
				.dec-item {
					background: var(--lux-soft);
					border: 1px solid var(--lux-line);
					border-left: 3px solid var(--lux-muted);
					border-radius: 10px;
					padding: 7px 10px;
					display: flex;
					flex-direction: column;
					gap: 3px;
					font-size: 11.5px;
					flex-shrink: 0;
				}
				.dec-item.applied { border-left-color: var(--lux-green); }
				.dec-item.simulated { border-left-color: var(--lux-violet); }
				.dec-item.blocked { border-left-color: var(--lux-amber); }
				.dec-item.error { border-left-color: var(--lux-red); }
				.dec-head {
					display: flex;
					justify-content: space-between;
					align-items: center;
					gap: 6px;
					flex-wrap: wrap;
				}
				.dec-tags {
					display: flex;
					gap: 5px;
					flex-wrap: wrap;
					align-items: center;
				}
				.dec-summary {
					font-weight: 600;
					line-height: 1.35;
				}
				.dec-meta {
					font-size: 10.5px;
					color: var(--lux-muted);
					font-variant-numeric: tabular-nums;
					line-height: 1.3;
					overflow-wrap: anywhere;
				}

				/* Kompaktmodus */
				:host([data-compact="true"]) .tl-card { gap: 7px; }
				:host([data-compact="true"]) .tl-wrap { gap: 8px; }
				:host([data-compact="true"]) .tl-lane { height: 30px; }
				:host([data-compact="true"]) .tl-metrics .lux-metric strong { font-size: 16.5px; }
				:host([data-compact="true"]) .dec-wrap { margin-top: 14px; padding-top: 12px; gap: 6px; }
				:host([data-compact="true"]) .dec-item { padding: 6px 9px; }

				/* ===== TABLET-MODUS (541–860 px oder explizit gewählt) ===== */
				.tl-card[data-layout="tablet"] {
					padding: 15px;
					gap: 9px;
				}
				.tl-card[data-layout="tablet"] .lux-head h2 { font-size: 15.5px; }
				.tl-card[data-layout="tablet"] .tl-metrics { gap: 7px; }
				.tl-card[data-layout="tablet"] .tl-metrics .lux-metric strong { font-size: 17.5px; }
				.tl-card[data-layout="tablet"] .tl-track-row,
				.tl-card[data-layout="tablet"] .tl-axis-row {
					grid-template-columns: 102px minmax(0, 1fr);
					gap: 8px;
				}
				.tl-card[data-layout="tablet"] .tl-lane { height: 32px; }
				.tl-card[data-layout="tablet"] .lux-segments button {
					padding: 6px 10px;
					min-height: 30px;
				}
				.tl-card[data-layout="tablet"] .dec-wrap {
					margin-top: 16px;
					padding-top: 14px;
				}

				/* ===== HANDY-MODUS (<= 540 px oder explizit gewählt) ===== */
				.tl-card[data-layout="mobile"] {
					padding: 11px;
					gap: 8px;
					border-radius: 16px;
				}
				.tl-card[data-layout="mobile"] .tl-header {
					gap: 6px;
					flex-wrap: nowrap;
				}
				.tl-card[data-layout="mobile"] .lux-symbol {
					width: 30px;
					height: 30px;
					border-radius: 9px;
				}
				.tl-card[data-layout="mobile"] .lux-symbol svg {
					width: 17px;
					height: 17px;
				}
				.tl-card[data-layout="mobile"] .lux-head h2 { font-size: 14px; }
				.tl-card[data-layout="mobile"] .lux-sub { font-size: 10.5px; margin-top: 2px; }
				.tl-card[data-layout="mobile"] .tl-head-right { gap: 4px; }
				.tl-card[data-layout="mobile"] .tl-status-pill,
				.tl-card[data-layout="mobile"] .tl-head-right .lux-badge {
					height: 22px;
					padding: 0 7px;
					font-size: 10px;
				}
				.tl-card[data-layout="mobile"] .tl-head-right .lux-info-btn {
					width: 22px;
					height: 22px;
				}
				.tl-card[data-layout="mobile"] .tl-controls {
					flex-direction: column;
					align-items: stretch;
					gap: 6px;
				}
				.tl-card[data-layout="mobile"] .tl-controls-left {
					flex-direction: column;
					align-items: stretch;
					gap: 5px;
				}
				.tl-card[data-layout="mobile"] .tl-controls .lux-segments {
					display: flex;
					width: 100%;
				}
				.tl-card[data-layout="mobile"] .tl-controls .lux-segments button {
					flex: 1 1 0;
					padding: 6px 4px;
					min-height: 30px;
					font-size: 11.5px;
					text-align: center;
				}
				.tl-card[data-layout="mobile"] .lux-rp-wrap,
				.tl-card[data-layout="mobile"] .lux-rp-bar {
					width: 100%;
				}
				.tl-card[data-layout="mobile"] .lux-rp-trigger {
					flex: 1 1 auto;
					justify-content: space-between;
				}
				.tl-card[data-layout="mobile"] .tl-controls .tl-range-label {
					align-self: flex-end;
				}
				.tl-card[data-layout="mobile"] .tl-metrics { gap: 6px; }
				.tl-card[data-layout="mobile"] .tl-metrics .lux-metric { padding: 8px 9px; }
				.tl-card[data-layout="mobile"] .tl-metrics .lux-metric strong {
					font-size: 16.5px;
					margin-top: 3px;
				}
				.tl-card[data-layout="mobile"] .tl-wrap { gap: 8px; }
				.tl-card[data-layout="mobile"] .tl-track-row {
					grid-template-columns: 1fr;
					gap: 3px;
				}
				.tl-card[data-layout="mobile"] .tl-lane { height: 28px; }
				.tl-card[data-layout="mobile"] .tl-seg { font-size: 10.5px; }
				.tl-card[data-layout="mobile"] .tl-axis-row { grid-template-columns: 1fr; }
				.tl-card[data-layout="mobile"] .tl-axis-spacer { display: none; }
				.tl-card[data-layout="mobile"] .tl-legend {
					flex-wrap: nowrap;
					overflow-x: auto;
					-webkit-overflow-scrolling: touch;
					scrollbar-width: none;
					padding-bottom: 2px;
				}
				.tl-card[data-layout="mobile"] .tl-legend::-webkit-scrollbar { display: none; }
				.tl-card[data-layout="mobile"] .tl-legend span {
					white-space: nowrap;
					flex-shrink: 0;
				}
				.tl-card[data-layout="mobile"] .tl-note { font-size: 11px; padding: 8px 10px; }
				.tl-card[data-layout="mobile"] .dec-wrap { margin-top: 14px; padding-top: 12px; }
				.tl-card[data-layout="mobile"] .dec-preview { display: none; }
				.tl-card[data-layout="mobile"] .dec-filters-row {
					flex-direction: column;
					align-items: stretch;
					gap: 5px;
				}
				.tl-card[data-layout="mobile"] .dec-channel-label { display: none; }
				.tl-card[data-layout="mobile"] .dec-panel .lux-segments {
					display: flex;
					flex-wrap: nowrap;
					overflow-x: auto;
					scrollbar-width: none;
					width: 100%;
				}
				.tl-card[data-layout="mobile"] .dec-panel .lux-segments::-webkit-scrollbar { display: none; }
				.tl-card[data-layout="mobile"] .dec-panel .lux-segments button {
					white-space: nowrap;
					flex-shrink: 0;
					padding: 5px 8px;
					min-height: 28px;
				}
				.tl-card[data-layout="mobile"] .dec-channel-filters button {
					flex: 1 1 0;
					text-align: center;
				}
				.tl-card[data-layout="mobile"] .tl-tooltip {
					min-width: 155px;
					max-width: 220px;
					padding: 7px 9px;
					font-size: 10.5px;
				}

				/* Extra-schmale Smartphones (<= 370 px) */
				.tl-card.tl-narrow .lux-symbol { display: none; }
				.tl-card.tl-narrow .tl-metrics .lux-metric strong { font-size: 15.5px; }
			</style>

			<article class="lux-card tl-card" data-ref="card" data-layout="desktop">
				<header class="lux-header tl-header">
					<div class="lux-symbol">${luxIcon('clock')}</div>
					<div class="lux-head">
						<h2 data-ref="title">Takte verstehen</h2>
						<p class="lux-sub" data-ref="subtitle">Verdichter, Betriebsart und Adaptereingriff auf einer Zeitachse</p>
					</div>
					<div class="lux-head-right tl-head-right">
						<div class="tl-status-pills" data-ref="statusPills" aria-live="polite"></div>
						<div class="tl-badge-wrap" data-ref="statusBadgeWrap">${luxBadge('missing', 'Warte auf Daten')}</div>
						<button type="button" class="lux-info-btn hidden" data-ref="coverageInfoBtn" aria-expanded="false" aria-label="Hinweis zur Datenabdeckung anzeigen" title="Hinweis zur Datenabdeckung">${luxIcon('info')}</button>
					</div>
				</header>

				<div class="lux-split tl-controls">
					<div class="tl-controls-left">
						<div class="lux-segments" role="group" aria-label="Zeitraum auswählen" data-ref="tfGroup">${btns}</div>
						${luxDateRangePickerHtml('Zeitraum für Taktanalyse wählen')}
					</div>
					<span class="lux-tiny lux-muted lux-num tl-range-label hidden" data-ref="rangeLabel">\u2013</span>
				</div>

				<div class="tl-metrics" data-ref="metricsGrid">
					<div class="lux-metric" data-ref="metricStartsTile">
						<span class="lux-metric-label" data-ref="metricStartsLabel">Starts</span>
						<strong data-ref="metricStartsVal">\u2013</strong>
						<span class="lux-caption" data-ref="metricStartsCap">kein Lebenszeitdurchschnitt</span>
					</div>
					<div class="lux-metric" data-ref="metricMedianTile">
						<span class="lux-metric-label">Median-Taktlänge</span>
						<strong data-ref="metricMedianVal">\u2013</strong>
						<span class="lux-caption" data-ref="metricMedianCap">nur erfasste Takte</span>
					</div>
					<div class="lux-metric" data-ref="metricDefrostTile">
						<span class="lux-metric-label">Abtauungen</span>
						<strong data-ref="metricDefrostVal">\u2013</strong>
						<span class="lux-caption" data-ref="metricDefrostCap">separate Betriebsart</span>
					</div>
					<div class="lux-metric" data-ref="metricHeatTile">
						<span class="lux-metric-label" data-ref="metricHeatLabel">Wärmemenge</span>
						<strong data-ref="metricHeatVal">\u2013</strong>
						<span class="lux-caption" data-ref="metricHeatCap">thermisch (Zähler)</span>
					</div>
					<div class="lux-metric" data-ref="metricEnergyTile">
						<span class="lux-metric-label" data-ref="metricEnergyLabel">Energie</span>
						<strong data-ref="metricEnergyVal">\u2013</strong>
						<span class="lux-caption" data-ref="metricEnergyCap">elektrisch (Zähler)</span>
					</div>
					<div class="lux-metric" data-ref="metricCopTile">
						<span class="lux-metric-label" data-ref="metricCopLabel">COP</span>
						<strong data-ref="metricCopVal">\u2013</strong>
						<span class="lux-caption" data-ref="metricCopCap">Wärme / Strom</span>
					</div>
					<div class="lux-metric" data-ref="metricTempTile">
						<span class="lux-metric-label" data-ref="metricTempLabel">Ø Außen</span>
						<strong data-ref="metricTempVal">\u2013</strong>
						<span class="lux-caption" data-ref="metricTempCap">Min / Max</span>
					</div>
				</div>

				<div class="lux-empty hidden" style="margin-top:8px" data-ref="emptyState"></div>

				<div class="tl-wrap" data-ref="timelineWrap">
					<div class="tl-track-row">
						<span class="tl-track-label">Verdichter</span>
						<div class="tl-lane" data-track="0" data-ref="lane0"></div>
					</div>
					<div class="tl-track-row">
						<span class="tl-track-label">Anlagen-Modus</span>
						<div class="tl-lane" data-track="1" data-ref="lane1"></div>
					</div>
					<div class="tl-track-row">
						<span class="tl-track-label">Adaptereingriff</span>
						<div class="tl-lane" data-track="2" data-ref="lane2"></div>
					</div>
					<div class="tl-axis-row">
						<div class="tl-axis-spacer"></div>
						<div class="tl-axis-lane" data-ref="axisLane"></div>
					</div>
					<div class="tl-crosshair" data-ref="crosshair"></div>
					<div class="tl-tooltip" data-ref="tooltip"></div>
				</div>

				<div class="lux-legend tl-legend" data-ref="legend"></div>
				<div class="lux-note tl-note hidden" data-ref="coverageNote"></div>

				<div class="dec-wrap" data-ref="decisionWrap">
					<button class="dec-toggle" type="button" data-ref="decisionToggle" aria-expanded="false">
						<span class="dec-toggle-left">
							<span data-ref="decisionChevron">\u25b8</span>
							<span data-ref="decisionHeaderText">Warum macht die Wärmepumpe das? (0)</span>
						</span>
						<span class="dec-preview" data-ref="decisionPreview">Noch keine Einträge</span>
					</button>
					<div class="dec-panel hidden" data-ref="decisionPanel">
						<div class="dec-filters-row">
							<div class="lux-segments" role="group" aria-label="Entscheidungen filtern" data-ref="decisionFilters">
								<button type="button" data-dfilter="all" aria-pressed="true">Alle</button>
								<button type="button" data-dfilter="applied" aria-pressed="false">Eingriffe</button>
								<button type="button" data-dfilter="simulated" aria-pressed="false">Simulation</button>
								<button type="button" data-dfilter="blocked" aria-pressed="false">Verhindert</button>
								<button type="button" data-dfilter="error" aria-pressed="false">Fehler</button>
							</div>
							<div class="dec-channel-group">
								<span class="dec-channel-label">Kanal:</span>
								<div class="lux-segments dec-channel-filters" role="group" aria-label="Schreibkanal filtern" data-ref="decisionChannelFilters">
									<button type="button" data-cfilter="all" aria-pressed="true" data-ref="channelBtnAll">Alle</button>
									<button type="button" data-cfilter="modbus" aria-pressed="false" data-ref="channelBtnModbus">Modbus (0)</button>
									<button type="button" data-cfilter="eeprom" aria-pressed="false" data-ref="channelBtnEeprom">EEPROM (0)</button>
								</div>
							</div>
						</div>
						<div class="dec-list" data-ref="decisionList"></div>
					</div>
				</div>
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
				this._rangeStart > 0 && this._rangeEnd > this._rangeStart
					? { start: this._rangeStart, end: this._rangeEnd, isLive: this._isLiveMode() }
					: this._getActiveWindow(),
			onApply: range => {
				this._customRange = range;
				this._hideTooltip();
				this._syncTimeframeButtons();
				this._syncRangePicker();
				this._updateSubtitle();
				void this._fetchHistory();
			},
			onResetLive: () => {
				this._customRange = null;
				this._hideTooltip();
				this._syncTimeframeButtons();
				this._syncRangePicker();
				this._updateSubtitle();
				void this._fetchHistory();
			},
		});

		if (r.coverageInfoBtn) {
			r.coverageInfoBtn.addEventListener('click', () => {
				this._coverageInfoOpen = !this._coverageInfoOpen;
				r.coverageInfoBtn.setAttribute('aria-expanded', String(this._coverageInfoOpen));
				if (r.coverageNote) {
					r.coverageNote.classList.toggle('hidden', !this._coverageInfoOpen);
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
					this._hideTooltip();
					this._syncTimeframeButtons();
					this._syncRangePicker();
					this._updateSubtitle();
					void this._fetchHistory();
				}
			});
		}

		if (r.timelineWrap) {
			r.timelineWrap.addEventListener('pointerdown', ev => {
				if (ev.pointerType === 'touch') {
					this._activeTouchPointerId = ev.pointerId;
				}
				this._handleHover(ev, true);
			});
			r.timelineWrap.addEventListener('pointermove', ev => {
				if (ev.pointerType === 'touch' && this._activeTouchPointerId !== ev.pointerId) {
					return;
				}
				this._handleHover(ev, false);
			});
			r.timelineWrap.addEventListener('pointerup', ev => {
				if (ev.pointerType === 'touch' && this._activeTouchPointerId === ev.pointerId) {
					this._activeTouchPointerId = null;
				}
			});
			r.timelineWrap.addEventListener('pointercancel', () => {
				this._activeTouchPointerId = null;
				this._hideTooltip();
			});
			r.timelineWrap.addEventListener('pointerleave', ev => {
				if (ev.pointerType !== 'touch') {
					this._hideTooltip();
				}
			});
		}

		if (r.decisionToggle) {
			r.decisionToggle.addEventListener('click', () => {
				this._decisionLogOpen = !this._decisionLogOpen;
				this._renderDecisionLog(true);
			});
		}

		if (r.decisionFilters) {
			r.decisionFilters.addEventListener('click', ev => {
				const btn = ev.target?.closest?.('[data-dfilter]');
				if (!btn) {
					return;
				}
				const nextFilter = btn.getAttribute('data-dfilter') || 'all';
				if (nextFilter !== this._decisionFilter) {
					this._decisionFilter = nextFilter;
					this._renderDecisionLog(true);
				}
			});
		}

		if (r.decisionChannelFilters) {
			r.decisionChannelFilters.addEventListener('click', ev => {
				const btn = ev.target?.closest?.('[data-cfilter]');
				if (!btn) {
					return;
				}
				const nextChannel = btn.getAttribute('data-cfilter') || 'all';
				if (nextChannel !== this._decisionChannelFilter) {
					this._decisionChannelFilter = nextChannel;
					this._renderDecisionLog(true);
				}
			});
		}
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

	_renderTimeline() {
		const r = this._refs;
		if (
			!r?.lane0 ||
			!r.lane1 ||
			!r.lane2 ||
			!r.axisLane ||
			!r.legend ||
			!this._rangeEnd ||
			this._rangeEnd <= this._rangeStart
		) {
			return;
		}

		if (r.rangeLabel) {
			const fmtClock = ts => new Date(ts).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
			r.rangeLabel.textContent = `${fmtClock(this._rangeStart)}\u2013${fmtClock(this._rangeEnd)}`;
		}

		const span = this._rangeEnd - this._rangeStart;
		const lanes = [r.lane0, r.lane1, r.lane2];
		const legendMap = new Map();

		for (let t = 0; t < 3; t++) {
			const lane = lanes[t];
			const laneWidth = lane.clientWidth || 560;
			const frag = document.createDocumentFragment();
			const segs = this._tracks[t]?.segments || [];

			for (let s = 0; s < segs.length; s++) {
				const seg = segs[s];
				const visStart = Math.max(seg.start, this._rangeStart);
				const visEnd = Math.min(seg.end, this._rangeEnd);
				if (visEnd <= visStart) {
					continue;
				}

				if (!legendMap.has(seg.label)) {
					legendMap.set(seg.label, seg.color);
				}

				const leftPct = ((visStart - this._rangeStart) / span) * 100;
				const widthPct = ((visEnd - visStart) / span) * 100;
				const pxWidth = (widthPct / 100) * laneWidth;

				const el = document.createElement('div');
				const isIdle = !seg.unknown && seg.color === IDLE_COLOR;
				el.className = `tl-seg${seg.unknown ? ' unknown' : isIdle ? ' idle' : ''}`;
				el.dataset.track = String(t);
				el.dataset.seg = String(s);
				el.style.left = `${leftPct.toFixed(4)}%`;
				el.style.width = `${Math.max(0.2, widthPct).toFixed(4)}%`;
				if (!seg.unknown) {
					el.style.backgroundColor = seg.color;
				}

				if (!seg.unknown && !isIdle && pxWidth >= 30) {
					const maxChars = Math.floor((pxWidth - 10) / 6.8);
					el.textContent =
						seg.label.length <= maxChars
							? seg.label
							: maxChars >= 3
								? `${seg.label.slice(0, maxChars - 1)}\u2026`
								: '';
				}

				frag.appendChild(el);
			}
			lane.replaceChildren(frag);
		}

		const axisFrag = document.createDocumentFragment();
		const lanePx = r.axisLane.clientWidth || 560;
		const spanMin = span / 60000;
		const targetTicks = Math.max(3, Math.floor(lanePx / (lanePx < 360 ? 72 : 98)));
		const niceStepsMin = [15, 30, 60, 120, 180, 240, 360, 720, 1440, 2880, 4320, 10080, 20160, 43200];
		const stepMs = (niceStepsMin.find(m => m >= spanMin / targetTicks) || 43200) * 60000;
		const firstTick = Math.ceil(this._rangeStart / stepMs) * stepMs;
		const multiDay = span >= 48 * 3600 * 1000;

		for (let ts = firstTick; ts <= this._rangeEnd; ts += stepMs) {
			const pct = ((ts - this._rangeStart) / span) * 100;
			if (pct < 4 || pct > 96) {
				continue;
			}
			const tick = document.createElement('span');
			tick.className = 'tl-axis-tick';
			tick.style.left = `${pct.toFixed(2)}%`;
			const d = new Date(ts);
			const isMidnight = d.getHours() === 0 && d.getMinutes() === 0;
			tick.textContent =
				multiDay || isMidnight
					? `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.`
					: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
			axisFrag.appendChild(tick);
		}
		r.axisLane.replaceChildren(axisFrag);

		const legFrag = document.createDocumentFragment();
		for (const [label, color] of legendMap.entries()) {
			const item = document.createElement('span');
			const swatch = document.createElement('i');
			swatch.className = 'lux-swatch';
			swatch.style.backgroundColor = color;
			item.appendChild(swatch);
			item.appendChild(document.createTextNode(label));
			legFrag.appendChild(item);
		}
		r.legend.replaceChildren(legFrag);
	}

	_renderDecisionLog(force = false) {
		const r = this._refs;
		if (!r?.decisionWrap || !r.decisionList || !r.decisionPanel || !r.decisionFilters) {
			return;
		}

		const showLog = this._settings?.showDecisionLog !== false;
		r.decisionWrap.classList.toggle('hidden', !showLog);
		if (!showLog) {
			return;
		}

		const visCountRaw = this._toNum(this._settings?.decisionVisibleCount);
		const visCount = visCountRaw !== null ? Math.max(1, Math.min(10, Math.round(visCountRaw))) : 3;
		r.decisionList.style.setProperty('--dec-visible-items', String(visCount));

		if (this._decisionLogOpen === null) {
			this._decisionLogOpen = this._settings?.decisionLogDefaultOpen !== false;
		}

		const win =
			this._rangeStart > 0 && this._rangeEnd > this._rangeStart
				? { start: this._rangeStart, end: this._rangeEnd }
				: this._getActiveWindow();
		const rangeStart = win.start;
		const rangeEnd = win.end;
		const spanLabel = this._formatSpanBadge();
		const rangeKey = `${spanLabel}|${Math.floor(rangeStart / 30000)}|${Math.floor(rangeEnd / 30000)}|${visCount}|${this._decisionFilter}|${this._decisionChannelFilter}`;

		const decMeta = this._getStateMeta('decisionLogJson', { staleAfterSec: 0 });
		const raw = decMeta.isMissing || decMeta.isError ? null : decMeta.confirmedVal;
		if (!force && raw === this._lastDecisionRaw && rangeKey === this._lastDecisionRangeKey) {
			this._scheduleDecisionHeightSync();
			return;
		}
		this._lastDecisionRaw = raw;
		this._lastDecisionRangeKey = rangeKey;

		const parsed = this._parseJson(raw, []);
		const allEntries = Array.isArray(parsed) ? parsed : [];
		const entries = allEntries.filter(
			item =>
				item &&
				typeof item === 'object' &&
				typeof item.ts === 'number' &&
				item.ts >= rangeStart &&
				item.ts <= rangeEnd,
		);

		if (r.decisionToggle) {
			r.decisionToggle.setAttribute('aria-expanded', String(this._decisionLogOpen));
		}
		if (r.decisionChevron) {
			r.decisionChevron.textContent = this._decisionLogOpen ? '\u25be' : '\u25b8';
		}
		if (r.decisionHeaderText) {
			r.decisionHeaderText.textContent = `Warum macht die Wärmepumpe das? (${entries.length} · ${spanLabel})`;
		}
		r.decisionPanel.classList.toggle('hidden', !this._decisionLogOpen);

		if (r.decisionPreview) {
			if (entries.length > 0 && entries[0]?.summary) {
				const latestTime = new Date(entries[0].ts).toLocaleTimeString('de-DE', {
					hour: '2-digit',
					minute: '2-digit',
				});
				r.decisionPreview.textContent = `${latestTime} · ${String(entries[0].summary)}`;
			} else {
				r.decisionPreview.textContent = `Keine Einträge im gewählten Zeitraum (${spanLabel})`;
			}
		}

		if (!this._decisionLogOpen) {
			return;
		}

		r.decisionFilters.querySelectorAll('[data-dfilter]').forEach(btn => {
			const isActive = btn.getAttribute('data-dfilter') === this._decisionFilter;
			btn.setAttribute('aria-pressed', String(isActive));
			btn.classList.toggle('active', isActive);
		});

		const statusFiltered = entries.filter(item => {
			if (this._decisionFilter === 'all') {
				return true;
			}
			if (this._decisionFilter === 'blocked') {
				return item.outcome === 'blocked' || item.outcome === 'skipped';
			}
			return item.outcome === this._decisionFilter;
		});

		const modbusCount = statusFiltered.filter(item => item.channel === 'modbus').length;
		const eepromCount = statusFiltered.filter(item => item.channel === 'tcp').length;

		if (r.channelBtnModbus) {
			r.channelBtnModbus.textContent = `Modbus (${modbusCount})`;
		}
		if (r.channelBtnEeprom) {
			r.channelBtnEeprom.textContent = `EEPROM (${eepromCount})`;
		}
		if (r.decisionChannelFilters) {
			r.decisionChannelFilters.querySelectorAll('[data-cfilter]').forEach(btn => {
				const isActive = btn.getAttribute('data-cfilter') === this._decisionChannelFilter;
				btn.setAttribute('aria-pressed', String(isActive));
				btn.classList.toggle('active', isActive);
			});
		}

		const filtered = statusFiltered.filter(item => {
			if (this._decisionChannelFilter === 'all') {
				return true;
			}
			if (this._decisionChannelFilter === 'modbus') {
				return item.channel === 'modbus';
			}
			if (this._decisionChannelFilter === 'eeprom') {
				return item.channel === 'tcp';
			}
			return true;
		});

		if (filtered.length === 0) {
			const empty = document.createElement('div');
			empty.className = 'lux-empty';
			empty.textContent =
				entries.length === 0
					? `Keine Regelentscheidungen im gewählten Zeitraum (${spanLabel}).`
					: this._decisionChannelFilter === 'eeprom'
						? 'Keine EEPROM-Schreibvorgänge für den gewählten Filter (0 % Flash-Verschleiß).'
						: 'Keine Einträge für den gewählten Filter.';
			r.decisionList.replaceChildren(empty);
			r.decisionList.style.maxHeight = '';
			return;
		}

		const listFrag = document.createDocumentFragment();
		for (const item of filtered) {
			const meta = DECISION_OUTCOME_META[item.outcome] || {
				label: String(item.outcome || 'Info'),
				cls: 'blocked',
				quality: 'pending',
			};
			const chMeta = item.channel ? DECISION_CHANNEL_META[item.channel] : null;

			const row = document.createElement('div');
			row.className = `dec-item ${meta.cls}`;

			const head = document.createElement('div');
			head.className = 'dec-head';

			const tags = document.createElement('div');
			tags.className = 'dec-tags';
			tags.innerHTML = `${luxBadge('missing', String(item.rule || 'System'))}${luxBadge(meta.quality, meta.label)}${
				chMeta ? luxBadge(chMeta.quality, chMeta.label) : ''
			}`;

			const timeEl = document.createElement('span');
			timeEl.className = 'lux-tiny lux-muted lux-num';
			timeEl.textContent = item.ts
				? new Date(item.ts).toLocaleTimeString('de-DE', {
						hour: '2-digit',
						minute: '2-digit',
						second: '2-digit',
					})
				: '\u2013';

			head.appendChild(tags);
			head.appendChild(timeEl);
			row.appendChild(head);

			const summaryEl = document.createElement('div');
			summaryEl.className = 'dec-summary';
			summaryEl.textContent = String(item.summary || '\u2013');
			row.appendChild(summaryEl);

			const detailParts = [];
			if (item.target) {
				let targetStr = String(item.target);
				if (item.requestedValue !== undefined && item.requestedValue !== null) {
					targetStr += `: ${String(item.requestedValue)}`;
					if (item.confirmedValue !== undefined && item.confirmedValue !== null) {
						targetStr += ` (bestätigt: ${String(item.confirmedValue)})`;
					}
				}
				detailParts.push(targetStr);
			}
			if (item.metrics && typeof item.metrics === 'object') {
				const metricStr = Object.entries(item.metrics)
					.filter(([, val]) => val !== null && val !== undefined && val !== '')
					.map(([k, val]) => `${k}=${String(val)}`)
					.join(', ');
				if (metricStr) {
					detailParts.push(metricStr);
				}
			}
			if (item.reason) {
				detailParts.push(`Grund: ${String(item.reason)}`);
			}
			if (detailParts.length > 0) {
				const metaEl = document.createElement('div');
				metaEl.className = 'dec-meta';
				metaEl.textContent = detailParts.join(' · ');
				row.appendChild(metaEl);
			}

			listFrag.appendChild(row);
		}
		r.decisionList.replaceChildren(listFrag);
		this._syncDecisionListHeight();
		this._scheduleDecisionHeightSync();
	}

	_fmtTimestamp(ts) {
		const d = new Date(ts);
		const pad = n => String(n).padStart(2, '0');
		return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}. ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
	}

	_fmtDuration(ms) {
		const totalSec = Math.max(0, Math.round(ms / 1000));
		const h = Math.floor(totalSec / 3600);
		const m = Math.floor((totalSec % 3600) / 60);
		const s = totalSec % 60;
		if (h > 0) {
			return `${h} h ${m} min`;
		}
		if (m > 0) {
			return `${m} min ${s} s`;
		}
		return `${s} s`;
	}

	_handleHover(ev, isDown) {
		const r = this._refs;
		if (
			!r?.lane0 ||
			!r.timelineWrap ||
			!r.crosshair ||
			!r.tooltip ||
			!this._rangeEnd ||
			this._rangeEnd <= this._rangeStart
		) {
			return;
		}

		const wrapRect = r.timelineWrap.getBoundingClientRect();
		const laneRect = r.lane0.getBoundingClientRect();
		if (ev.clientX < laneRect.left || ev.clientX > laneRect.right) {
			this._hideTooltip();
			return;
		}

		const relX = ev.clientX - laneRect.left;
		if (
			isDown &&
			ev.pointerType === 'touch' &&
			this._lastHoverX !== null &&
			Math.abs(this._lastHoverX - relX) < 12
		) {
			this._hideTooltip();
			return;
		}
		this._lastHoverX = relX;

		const ratio = Math.max(0, Math.min(1, relX / laneRect.width));
		const hoverTs = this._rangeStart + ratio * (this._rangeEnd - this._rangeStart);

		r.crosshair.style.display = 'block';
		r.crosshair.style.left = `${(ev.clientX - wrapRect.left).toFixed(1)}px`;

		const segEl = ev.target?.closest?.('.tl-seg');
		this.shadowRoot.querySelectorAll('.tl-seg.hovered').forEach(el => el.classList.remove('hovered'));

		let activeTrackIdx = 1;
		if (segEl) {
			segEl.classList.add('hovered');
			activeTrackIdx = parseInt(segEl.dataset.track, 10);
		} else {
			const laneEl = ev.target?.closest?.('.tl-lane');
			if (laneEl) {
				activeTrackIdx = parseInt(laneEl.dataset.track, 10);
			}
		}

		const track = this._tracks[activeTrackIdx];
		const seg = track?.segments.find(s => hoverTs >= s.start && hoverTs <= s.end);
		if (!seg) {
			r.tooltip.style.display = 'none';
			return;
		}

		const frag = document.createDocumentFragment();
		const rangeDiv = document.createElement('div');
		rangeDiv.className = 'tl-tt-range';
		rangeDiv.textContent = `${this._fmtTimestamp(seg.start)} \u2013 ${this._fmtTimestamp(seg.end)}`;

		const row1 = document.createElement('div');
		row1.className = 'tl-tt-row';
		const k1 = document.createElement('span');
		k1.className = 'tl-tt-key';
		k1.textContent = track.name;
		const v1 = document.createElement('span');
		v1.className = 'tl-tt-val';
		const dot = document.createElement('span');
		dot.className = 'tl-tt-dot';
		dot.style.backgroundColor = seg.color;
		v1.appendChild(dot);
		v1.appendChild(document.createTextNode(seg.label));
		row1.appendChild(k1);
		row1.appendChild(v1);

		const row2 = document.createElement('div');
		row2.className = 'tl-tt-row';
		const k2 = document.createElement('span');
		k2.className = 'tl-tt-key';
		k2.textContent = 'Dauer';
		const v2 = document.createElement('span');
		v2.className = 'tl-tt-val';
		v2.textContent = this._fmtDuration(seg.end - seg.start);
		row2.appendChild(k2);
		row2.appendChild(v2);

		frag.appendChild(rangeDiv);
		frag.appendChild(row1);
		frag.appendChild(row2);
		r.tooltip.replaceChildren(frag);
		r.tooltip.style.display = 'block';

		const ttRect = r.tooltip.getBoundingClientRect();
		let left;
		let top;
		if (this._effectiveLayout === 'mobile') {
			left = relX > laneRect.width / 2 ? 6 : Math.max(6, wrapRect.width - ttRect.width - 6);
			top = -ttRect.height - 6;
			if (wrapRect.top + top < 20) {
				top = wrapRect.height + 4;
			}
		} else {
			left = ev.clientX - wrapRect.left + 14;
			if (left + ttRect.width > wrapRect.width - 8) {
				left = ev.clientX - wrapRect.left - ttRect.width - 14;
			}
			top = ev.clientY - wrapRect.top - 12;
			if (top + ttRect.height > wrapRect.height - 6) {
				top = wrapRect.height - ttRect.height - 6;
			}
		}
		r.tooltip.style.left = `${Math.max(6, left).toFixed(0)}px`;
		r.tooltip.style.top = `${top.toFixed(0)}px`;
	}

	_hideTooltip() {
		this._lastHoverX = null;
		const r = this._refs;
		if (r?.crosshair) {
			r.crosshair.style.display = 'none';
		}
		if (r?.tooltip) {
			r.tooltip.style.display = 'none';
		}
		this.shadowRoot?.querySelectorAll('.tl-seg.hovered').forEach(el => el.classList.remove('hovered'));
	}

	_updateView() {
		const r = this._refs;
		if (!r?.title) {
			return;
		}
		const cfg = this._settings || {};

		this._updateResponsiveLayout();
		this._syncRangePicker();
		this._syncMetricsVisibility();
		r.title.textContent = String(cfg.title || 'Takte verstehen');

		if (!this._hoursInitialized) {
			const cfgHours = this._toNum(cfg.defaultHours);
			if (cfgHours && TIMEFRAMES.some(tf => tf.hours === cfgHours)) {
				this._hours = cfgHours;
			}
			this._hoursInitialized = true;
			this._syncTimeframeButtons();
		}

		const prefix = this._getInstancePrefix();
		const track3Id = prefix ? this._resolveTrack3FullId(prefix) : '';
		const historySetting = String(cfg.historyInstance || '').trim();
		const metricFetchKey = [
			String(cfg.thermalEnergyOid || '').trim(),
			String(cfg.electricalEnergyOid || '').trim(),
			String(cfg.outsideTempOid || '').trim(),
			cfg.showMetricHeat !== false ? '1' : '0',
			cfg.showMetricEnergy !== false ? '1' : '0',
			cfg.showMetricCop !== false ? '1' : '0',
			cfg.showMetricAvgTemp !== false ? '1' : '0',
		].join('|');

		this._renderHeaderStatusPills();

		if (!prefix) {
			this._updateSubtitle();
			if (r.statusBadgeWrap) {
				r.statusBadgeWrap.innerHTML = luxBadge('missing', 'Keine Instanz');
			}
			if (r.coverageInfoBtn) {
				r.coverageInfoBtn.classList.add('hidden');
			}
			if (r.coverageNote) {
				r.coverageNote.classList.add('hidden');
			}
			this._renderDecisionLog(true);
			return;
		}

		if (!this._socket) {
			this._updateSubtitle();
			if (r.statusBadgeWrap) {
				r.statusBadgeWrap.innerHTML = luxBadge('missing', 'Verbinde …');
			}
			this._renderDecisionLog(false);
			return;
		}

		this._updateSubtitle();
		this._ensureTrack3Subscribed(prefix);

		if (
			prefix !== this._lastPrefix ||
			track3Id !== this._lastTrack3Id ||
			historySetting !== this._lastHistorySetting ||
			metricFetchKey !== this._lastMetricFetchKey
		) {
			if (prefix !== this._lastPrefix || historySetting !== this._lastHistorySetting) {
				this._hasLoadedHistory = false;
				this._historyTruncated = false;
				this._loggingConfigured = null;
				this._loggingCheckKey = '';
				this._cachedAdapterPrefix = '';
				this._cachedAdapterCfg = null;
				this._tracks = [];
			}
			this._lastPrefix = prefix;
			this._lastTrack3Id = track3Id;
			this._lastHistorySetting = historySetting;
			this._lastMetricFetchKey = metricFetchKey;
			void this._fetchHistory();
		} else {
			if (this._isLiveMode()) {
				this._updateLiveSegment();
			}
			this._renderTimeline();
			this._updateSummaryMetrics();
		}

		this._renderDecisionLog(false);
	}
}

if (!customElements.get('luxtronik-cycle-timeline')) {
	customElements.define('luxtronik-cycle-timeline', LuxtronikCycleTimeline);
}
