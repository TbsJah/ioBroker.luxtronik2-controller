/* global ResizeObserver */
/**
 * <luxtronik-cycle-timeline>
 * V2-Taktanalyse & 3-spurige Zustands-Timeline (Verdichter, Anlagen-Modus, Adapter-Eingriff)
 * mit Stützpunkt-Lookback ohne Rückwärts-Extrapolation (W04), Datenabdeckung,
 * Takt-Kennzahlen (Starts, Median, Kurztakt-Anteil, Abtauungen) und zeitlich
 * synchronisiertem Entscheidungs-/Simulationsprotokoll für `@iobroker/web-components`.
 */
import { LUX_COLORS, LUX_DESIGN_STYLES, LuxtronikBaseCard, luxBadge, luxFmt, luxIcon } from './luxtronik-base.js';

const DEFAULT_TRACK3_RELATIVE = 'Information.08_OperatingState.adapter_override_state';
const HISTORY_LIMIT = 2000;
const SHORT_CYCLE_MIN = 15;

const TIMEFRAMES = [
	{ hours: 1, label: '1h', stepMin: 15 },
	{ hours: 3, label: '3h', stepMin: 30 },
	{ hours: 6, label: '6h', stepMin: 60 },
	{ hours: 12, label: '12h', stepMin: 120 },
	{ hours: 24, label: '24h', stepMin: 240 },
];

const IDLE_COLOR = 'rgba(132, 152, 179, 0.24)';
const UNKNOWN_LABEL = 'Unbekannt / nicht belegt';

const MODE_MAP = {
	0: { label: 'Heizen', color: LUX_COLORS.heat },
	1: { label: 'Warmwasser', color: LUX_COLORS.water },
	2: { label: 'Schwimmbad / PV', color: '#d4a33a' },
	3: { label: 'EVU-Sperre', color: LUX_COLORS.slate },
	4: { label: 'Abtauen', color: LUX_COLORS.defrost },
	5: { label: 'Leerlauf', color: IDLE_COLOR },
	6: { label: '2. Erzeuger', color: LUX_COLORS.bad },
	7: { label: 'Kühlen', color: '#2b9ea8' },
};

const EXTRA_PALETTE = [LUX_COLORS.override, '#2a9d8f', '#d99a3e', '#c9688b', '#5d7bd5'];

const DECISION_OUTCOME_META = {
	applied: { label: 'Angewendet', cls: 'applied', quality: 'confirmed' },
	simulated: { label: 'Simulation', cls: 'simulated', quality: 'estimated' },
	blocked: { label: 'Verhindert', cls: 'blocked', quality: 'pending' },
	skipped: { label: 'Übersprungen', cls: 'blocked', quality: 'pending' },
	error: { label: 'Fehler', cls: 'error', quality: 'error' },
};

const DECISION_CHANNEL_LABELS = {
	tcp: 'TCP / EEPROM',
	modbus: 'Modbus RAM',
	relay: 'Relais',
	simulation: 'Dry-Run',
	none: 'Intern',
};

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
			decisionLogJson: 'Information.08_OperatingState.decision_log_json',
		};
	}

	constructor() {
		super();
		this._hours = 6;
		this._hoursInitialized = false;
		this._tracks = [];
		this._rangeStart = 0;
		this._rangeEnd = 0;
		this._lastPrefix = '';
		this._lastTrack3Id = '';
		this._lastHistorySetting = '';
		this._subscribedTrack3Id = '';
		this._track3Handler = null;
		this._track3Seq = 0;
		this._track3LiveVal = null;
		this._track3LiveValid = false;
		this._refreshTimer = null;
		this._resizeObserver = null;
		this._fetchSeq = 0;
		this._cachedHistoryInstance = null;
		this._cachedHistoryPrefix = '';
		this._hasLoadedHistory = false;
		this._historyTruncated = false;
		this._loggingCheckKey = '';
		this._loggingConfigured = null;
		this._decisionLogOpen = null;
		this._decisionFilter = 'all';
		this._lastDecisionRaw = null;
		this._lastDecisionRangeKey = '';
	}

	set socket(value) {
		if (this.socket !== value) {
			this._unsubscribeTrack3();
			this._fetchSeq++;
			this._cachedHistoryInstance = null;
			this._cachedHistoryPrefix = '';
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
			if (this._connected) {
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
					this._renderTimeline();
				}
			});
			const hostCard = this.shadowRoot?.querySelector('.lux-card');
			if (hostCard) {
				this._resizeObserver.observe(hostCard);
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
		this._unsubscribeTrack3();
		super.disconnectedCallback();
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
				this._updateLiveSegment();
				this._renderTimeline();
				this._updateSummaryMetrics();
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
						this._updateLiveSegment();
						this._renderTimeline();
						this._updateSummaryMetrics();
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
			const [objMode, objVd1] = await Promise.all([
				activeSocket.getObject(`${prefix}.Information.08_OperatingState.WP_BZ_akt`),
				activeSocket.getObject(`${prefix}.Information.03_Outputs.VD1out`),
			]);
			if (this._socket !== activeSocket) {
				return null;
			}
			const hasEnabledCustom = obj => {
				const custom = obj?.common?.custom;
				if (!custom || typeof custom !== 'object') {
					return false;
				}
				if (historyInstance) {
					return custom[historyInstance]?.enabled === true;
				}
				return Object.values(custom).some(
					entry => entry && typeof entry === 'object' && entry.enabled === true,
				);
			};
			const configured = hasEnabledCustom(objMode) || hasEnabledCustom(objVd1);
			this._loggingCheckKey = cacheKey;
			this._loggingConfigured = configured;
			return configured;
		} catch {
			return null;
		}
	}

	/**
	 * Liest History-Punkte inkl. Qualitätsflags und holt bei fehlendem Randwert gezielt
	 * einen Stützpunkt vor Fensterbeginn (`start`), ohne rückwirkend zu extrapolieren (W04).
	 *
	 * @param {string} stateId - Vollständige State-ID.
	 * @param {number} start - Fensterbeginn in ms.
	 * @param {number} end - Fensterende in ms.
	 * @param {string} historyInstance - Optionale History-Instanz.
	 * @param {Record<string, unknown>} activeSocket - Gebundene Socket-Instanz.
	 * @returns {Promise<{ points: Array<{ ts: number, val: unknown, unknown: boolean }>, truncated: boolean }>} History-Resultat.
	 */
	async _queryStateHistory(stateId, start, end, historyInstance, activeSocket) {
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

		const baseOpts = {
			start,
			end,
			aggregate: 'onchange',
			limit: HISTORY_LIMIT,
			from: false,
			ack: false,
			q: true,
		};
		if (historyInstance) {
			baseOpts.instance = historyInstance;
		}

		try {
			const mainRes = await activeSocket.getHistory(stateId, baseOpts);
			if (this._socket !== activeSocket) {
				return { points: [], truncated: false };
			}
			const main = normalize(mainRes);
			const truncated = main.rawCount >= HISTORY_LIMIT;

			// Stützpunkt vor Fensterbeginn nur nachladen, wenn der History-Adapter keinen geliefert hat
			const hasAnchorBeforeStart = main.points.some(p => p.ts <= start);
			if (!hasAnchorBeforeStart) {
				const lookbackStart = start - 24 * 3600 * 1000;
				const anchorOpts = {
					start: lookbackStart,
					end: start,
					aggregate: 'onchange',
					limit: 200,
					from: false,
					ack: false,
					q: true,
				};
				if (historyInstance) {
					anchorOpts.instance = historyInstance;
				}
				try {
					const anchorRes = await activeSocket.getHistory(stateId, anchorOpts);
					if (this._socket === activeSocket) {
						const anchorNorm = normalize(anchorRes);
						const before = anchorNorm.points.filter(p => p.ts <= start);
						if (before.length > 0) {
							main.points.unshift(before[before.length - 1]);
						}
					}
				} catch {
					/* Stützpunkt optional: ohne Stützpunkt bleibt Bereich vor erstem Sample unbekannt */
				}
			}

			return { points: main.points, truncated };
		} catch {
			return { points: [], truncated: false };
		}
	}

	/**
	 * Wandelt History-Punkte in Segmente um, ohne jemals rückwärts vor den ersten Stützpunkt zu extrapolieren (W04).
	 *
	 * @param {number} trackIdx - Spurindex (`0`, `1`, `2`).
	 * @param {Array<{ ts: number, val: unknown, unknown: boolean }>} points - Normalisierte History-Punkte.
	 * @param {unknown} liveVal - Aktueller bestätigter Live-Wert (optional).
	 * @param {number} start - Fensterbeginn in ms.
	 * @param {number} end - Fensterende in ms.
	 * @returns {Array<{
	 *   trackIdx: number,
	 *   start: number,
	 *   end: number,
	 *   label: string,
	 *   color: string,
	 *   unknown: boolean,
	 *   isActive: boolean,
	 *   isDefrost: boolean,
	 *   startedBeforeWindow: boolean
	 * }>} Segmente.
	 */
	_buildSegments(trackIdx, points, liveVal, start, end) {
		if (!Array.isArray(points) || points.length === 0) {
			return [];
		}

		const cleaned = points.map(p => ({ ts: p.ts, val: p.val, unknown: Boolean(p.unknown) }));

		// Aktuellen Live-Zustand nur ans Fensterende hängen, wenn echte History existiert und sich der Zustand geändert hat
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
		const end = Date.now();
		const start = end - this._hours * 3600 * 1000;

		if (r.statusBadgeWrap) {
			r.statusBadgeWrap.innerHTML = luxBadge('info', 'Lade Verlauf …');
		}

		let historyInstance = String(this._settings?.historyInstance || '').trim();
		if (!historyInstance) {
			if (this._cachedHistoryPrefix === prefix && this._cachedHistoryInstance !== null) {
				historyInstance = this._cachedHistoryInstance;
			} else if (typeof activeSocket.getObject === 'function') {
				try {
					const adapterObj = await activeSocket.getObject(`system.adapter.${prefix}`);
					if (!this._connected || seq !== this._fetchSeq || this._socket !== activeSocket) {
						return;
					}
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

		const id1 = `${prefix}.Information.03_Outputs.VD1out`;
		const id2 = `${prefix}.Information.08_OperatingState.WP_BZ_akt`;
		const id3 = this._resolveTrack3FullId(prefix);
		const connState = this._getBoolTriState('connected', { staleAfterSec: 0 });
		const liveVd1 = connState === false ? null : this._getBoolTriState('vd1', { staleAfterSec: 0 });
		const liveMode = connState === false ? null : this._getConfirmedNum('modeCode', { staleAfterSec: 0 });
		const live3 = this._getLiveTrack3Value(prefix);

		const [res1, res2, res3] = await Promise.all([
			this._queryStateHistory(id1, start, end, historyInstance, activeSocket),
			this._queryStateHistory(id2, start, end, historyInstance, activeSocket),
			this._queryStateHistory(id3, start, end, historyInstance, activeSocket),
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

		if (!this._hasLoadedHistory) {
			const configured = await this._isHistoryLoggingConfigured(prefix, historyInstance, activeSocket);
			if (!this._connected || seq !== this._fetchSeq || this._socket !== activeSocket) {
				return;
			}
			this._loggingConfigured = configured;
		}

		this._renderTimeline();
		this._updateSummaryMetrics();
		this._renderDecisionLog(true);
	}

	/**
	 * Berechnet Starts, Median-Taktlänge, Kurztakt-Anteil, Abtauungen und Datenabdeckung aus den erfassten Segmenten.
	 */
	_updateSummaryMetrics() {
		const r = this._refs;
		if (!r?.metricStartsVal) {
			return;
		}

		const span = Math.max(1, this._rangeEnd - this._rangeStart);
		const vdSegs = this._tracks[0]?.segments || [];
		const modeSegs = this._tracks[1]?.segments || [];

		const hasHistory = this._hasLoadedHistory && (vdSegs.length > 0 || modeSegs.length > 0);
		if (r.timelineWrap) {
			r.timelineWrap.classList.toggle('hidden', !hasHistory);
		}
		if (r.emptyState) {
			r.emptyState.classList.toggle('hidden', hasHistory);
			if (!hasHistory) {
				const reason =
					this._loggingConfigured === false
						? 'History-Logging für Verdichter (VD1out) und Betriebsart (WP_BZ_akt) ist noch nicht aktiviert.'
						: 'Für den gewählten Zeitraum liegen keine gespeicherten Zustandswechsel vor.';
				r.emptyState.innerHTML = `<strong>Keine Historie im Zeitraum (${this._hours} h).</strong><br>Keine erfundenen Starts oder rückwirkend verlängerten Taktzeiten.<br>${reason}`;
			}
		}

		if (!hasHistory) {
			r.metricStartsLabel.textContent = `Starts (${this._hours} h)`;
			r.metricStartsVal.textContent = '\u2013';
			r.metricStartsCap.textContent = 'kein Lebenszeitdurchschnitt';
			r.metricMedianVal.textContent = '\u2013';
			r.metricMedianCap.textContent = 'nur erfasste Takte';
			r.metricDefrostVal.textContent = '\u2013';
			r.metricDefrostCap.textContent = 'separate Betriebsart';
			if (r.coverageNote) {
				r.coverageNote.classList.add('hidden');
			}
			if (r.statusBadgeWrap) {
				r.statusBadgeWrap.innerHTML = luxBadge(
					this._loggingConfigured === false ? 'pending' : 'missing',
					this._loggingConfigured === false ? 'History inaktiv' : 'Keine Historie',
				);
			}
			return;
		}

		// Verdichtertakte & Starts (nur echte Starts innerhalb des Fensters)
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

		// Datenabdeckung über Verdichter- und Modusspur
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

		r.metricStartsLabel.textContent = `Starts (${this._hours} h)`;
		r.metricStartsVal.textContent = luxFmt(startsInWindow, 0);
		r.metricStartsCap.textContent =
			shortPct !== null ? `Kurztakte (<${SHORT_CYCLE_MIN}m): ${shortPct} %` : 'kein Lebenszeitdurchschnitt';

		r.metricMedianVal.textContent = medianMin !== null ? luxFmt(medianMin, 0, 'min') : '\u2013';
		r.metricMedianCap.textContent =
			durationsMin.length > 0 ? `${durationsMin.length} erfasste Takte` : 'keine erfassten Takte';

		r.metricDefrostVal.textContent = luxFmt(defrosts, 0);
		r.metricDefrostCap.textContent = 'separate Betriebsart';

		if (r.statusBadgeWrap) {
			const qual = this._historyTruncated || coveragePct < 90 ? 'pending' : 'confirmed';
			const text = this._historyTruncated ? `Limit (${HISTORY_LIMIT}) erreicht` : `Abdeckung ${coveragePct} %`;
			r.statusBadgeWrap.innerHTML = luxBadge(qual, text);
		}

		if (r.coverageNote) {
			r.coverageNote.classList.remove('hidden');
			const limitHint = this._historyTruncated
				? ` Hinweis: History-Limit (${HISTORY_LIMIT} Einträge) erreicht – kleineren Zeitraum wählen.`
				: '';
			r.coverageNote.className = `lux-note ${this._historyTruncated || coveragePct < 85 ? 'warn' : ''}`.trim();
			r.coverageNote.textContent = `Datenabdeckung ${coveragePct} % im ${this._hours}-h-Fenster. Unbekannte Bereiche bleiben sichtbar; Zustände werden nicht rückwirkend aufgefüllt.${limitHint}`;
		}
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

				.tl-controls {
					margin-bottom: 14px;
				}

				.tl-wrap {
					position: relative;
					margin-top: 16px;
					display: flex;
					flex-direction: column;
					gap: 10px;
					user-select: none;
				}

				.tl-track-row {
					display: grid;
					grid-template-columns: 118px minmax(0, 1fr);
					align-items: center;
					gap: 10px;
				}

				.tl-track-label {
					font-size: 11.5px;
					font-weight: 650;
					color: var(--lux-muted);
					white-space: nowrap;
					overflow: hidden;
					text-overflow: ellipsis;
				}

				.tl-lane {
					position: relative;
					height: 24px;
					border-radius: 6px;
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
					padding: 0 5px;
					font-size: 10.5px;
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
					min-width: 195px;
					max-width: 265px;
					background: #122036;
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

				/* Entscheidungsprotokoll */
				.dec-wrap {
					margin-top: 14px;
					border-top: 1px solid var(--lux-line);
					padding-top: 12px;
					display: flex;
					flex-direction: column;
					gap: 8px;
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
				.dec-list {
					max-height: 230px;
					overflow-y: auto;
					display: flex;
					flex-direction: column;
					gap: 6px;
				}
				.dec-item {
					background: var(--lux-soft);
					border: 1px solid var(--lux-line);
					border-left: 3px solid var(--lux-muted);
					border-radius: 10px;
					padding: 8px 10px;
					display: flex;
					flex-direction: column;
					gap: 4px;
					font-size: 11.5px;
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
					line-height: 1.4;
				}
				.dec-meta {
					font-size: 10.5px;
					color: var(--lux-muted);
					font-variant-numeric: tabular-nums;
					line-height: 1.35;
				}

				@container (max-width: 480px) {
					.tl-track-row {
						grid-template-columns: 1fr;
						gap: 4px;
					}
					.tl-axis-row {
						grid-template-columns: 1fr;
					}
					.tl-axis-spacer {
						display: none;
					}
					.dec-preview {
						display: none;
					}
				}
			</style>

			<article class="lux-card">
				<header class="lux-header">
					<div class="lux-symbol">${luxIcon('clock')}</div>
					<div class="lux-head">
						<h2 data-ref="title">Takte verstehen</h2>
						<p class="lux-sub" data-ref="subtitle">Verdichter, Betriebsart und Adaptereingriff auf einer Zeitachse</p>
					</div>
					<div class="lux-head-right" data-ref="statusBadgeWrap">${luxBadge('missing', 'Warte auf Daten')}</div>
				</header>

				<div class="lux-split tl-controls">
					<div class="lux-segments" role="group" aria-label="Zeitraum auswählen" data-ref="tfGroup">${btns}</div>
					<span class="lux-tiny lux-muted lux-num" data-ref="rangeLabel">\u2013</span>
				</div>

				<div class="lux-metrics">
					<div class="lux-metric">
						<span class="lux-metric-label" data-ref="metricStartsLabel">Starts</span>
						<strong data-ref="metricStartsVal">\u2013</strong>
						<span class="lux-caption" data-ref="metricStartsCap">kein Lebenszeitdurchschnitt</span>
					</div>
					<div class="lux-metric">
						<span class="lux-metric-label">Median-Taktlänge</span>
						<strong data-ref="metricMedianVal">\u2013</strong>
						<span class="lux-caption" data-ref="metricMedianCap">nur erfasste Takte</span>
					</div>
					<div class="lux-metric">
						<span class="lux-metric-label">Abtauungen</span>
						<strong data-ref="metricDefrostVal">\u2013</strong>
						<span class="lux-caption" data-ref="metricDefrostCap">separate Betriebsart</span>
					</div>
				</div>

				<div class="lux-empty hidden" style="margin-top:16px" data-ref="emptyState"></div>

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

				<div class="lux-legend" data-ref="legend"></div>
				<div class="lux-note hidden" data-ref="coverageNote"></div>

				<div class="dec-wrap" data-ref="decisionWrap">
					<button class="dec-toggle" type="button" data-ref="decisionToggle" aria-expanded="false">
						<span class="dec-toggle-left">
							<span data-ref="decisionChevron">\u25b8</span>
							<span data-ref="decisionHeaderText">Warum macht die Wärmepumpe das? (0)</span>
						</span>
						<span class="dec-preview" data-ref="decisionPreview">Noch keine Einträge</span>
					</button>
					<div class="hidden" style="display:flex;flex-direction:column;gap:8px" data-ref="decisionPanel">
						<div class="lux-segments" role="group" aria-label="Entscheidungen filtern" data-ref="decisionFilters">
							<button type="button" data-dfilter="all" aria-pressed="true">Alle</button>
							<button type="button" data-dfilter="applied" aria-pressed="false">Eingriffe</button>
							<button type="button" data-dfilter="simulated" aria-pressed="false">Simulation</button>
							<button type="button" data-dfilter="blocked" aria-pressed="false">Verhindert</button>
							<button type="button" data-dfilter="error" aria-pressed="false">Fehler</button>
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

		if (r.tfGroup) {
			r.tfGroup.addEventListener('click', ev => {
				const btn = ev.target?.closest?.('.tf-btn');
				if (!btn) {
					return;
				}
				const h = parseInt(btn.dataset.hours, 10);
				if (Number.isFinite(h) && h > 0 && h !== this._hours) {
					this._hours = h;
					this._syncTimeframeButtons();
					void this._fetchHistory();
				}
			});
		}

		if (r.timelineWrap) {
			r.timelineWrap.addEventListener('mousemove', ev => this._handleHover(ev));
			r.timelineWrap.addEventListener('mouseleave', () => this._hideTooltip());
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
	}

	_syncTimeframeButtons() {
		const buttons = this.shadowRoot?.querySelectorAll('.tf-btn') || [];
		for (const btn of buttons) {
			const active = parseInt(btn.dataset.hours, 10) === this._hours;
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

				if (!seg.unknown && !isIdle && pxWidth >= 34) {
					const maxChars = Math.floor((pxWidth - 10) / 6.5);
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
		const tfMeta = TIMEFRAMES.find(tf => tf.hours === this._hours) || TIMEFRAMES[2];
		const lanePx = r.axisLane.clientWidth || 560;
		const minStepMin = lanePx < 300 ? Math.max(tfMeta.stepMin * 2, 60) : tfMeta.stepMin;
		const stepMs = minStepMin * 60 * 1000;
		const firstTick = Math.ceil(this._rangeStart / stepMs) * stepMs;

		for (let ts = firstTick; ts <= this._rangeEnd; ts += stepMs) {
			const pct = ((ts - this._rangeStart) / span) * 100;
			if (pct < 4 || pct > 96) {
				continue;
			}
			const tick = document.createElement('span');
			tick.className = 'tl-axis-tick';
			tick.style.left = `${pct.toFixed(2)}%`;
			const d = new Date(ts);
			tick.textContent = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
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

		if (this._decisionLogOpen === null) {
			this._decisionLogOpen = this._settings?.decisionLogDefaultOpen === true;
		}

		const rangeEnd = this._rangeEnd || Date.now();
		const rangeStart = this._rangeStart || rangeEnd - this._hours * 3600 * 1000;
		const rangeKey = `${this._hours}|${Math.floor(rangeStart / 30000)}`;

		const decMeta = this._getStateMeta('decisionLogJson', { staleAfterSec: 0 });
		const raw = decMeta.isMissing || decMeta.isError ? null : decMeta.confirmedVal;
		if (!force && raw === this._lastDecisionRaw && rangeKey === this._lastDecisionRangeKey) {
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
			r.decisionHeaderText.textContent = `Warum macht die Wärmepumpe das? (${entries.length} · ${this._hours} h)`;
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
				r.decisionPreview.textContent = `Keine Einträge in den letzten ${this._hours} h`;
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

		const filtered = entries.filter(item => {
			if (this._decisionFilter === 'all') {
				return true;
			}
			if (this._decisionFilter === 'blocked') {
				return item.outcome === 'blocked' || item.outcome === 'skipped';
			}
			return item.outcome === this._decisionFilter;
		});

		if (filtered.length === 0) {
			const empty = document.createElement('div');
			empty.className = 'lux-empty';
			empty.textContent =
				entries.length === 0
					? `Keine Regelentscheidungen im ${this._hours}-h-Zeitraum.`
					: 'Keine Einträge für den gewählten Filter.';
			r.decisionList.replaceChildren(empty);
			return;
		}

		const listFrag = document.createDocumentFragment();
		for (const item of filtered) {
			const meta = DECISION_OUTCOME_META[item.outcome] || {
				label: String(item.outcome || 'Info'),
				cls: 'blocked',
				quality: 'pending',
			};

			const row = document.createElement('div');
			row.className = `dec-item ${meta.cls}`;

			const head = document.createElement('div');
			head.className = 'dec-head';

			const tags = document.createElement('div');
			tags.className = 'dec-tags';
			tags.innerHTML = `${luxBadge('missing', String(item.rule || 'System'))}${luxBadge(meta.quality, meta.label)}${
				item.channel && DECISION_CHANNEL_LABELS[item.channel]
					? luxBadge('info', DECISION_CHANNEL_LABELS[item.channel])
					: ''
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

	_handleHover(ev) {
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
		let left = ev.clientX - wrapRect.left + 14;
		if (left + ttRect.width > wrapRect.width - 8) {
			left = ev.clientX - wrapRect.left - ttRect.width - 14;
		}
		let top = ev.clientY - wrapRect.top - 12;
		if (top + ttRect.height > wrapRect.height - 6) {
			top = wrapRect.height - ttRect.height - 6;
		}
		r.tooltip.style.left = `${Math.max(6, left).toFixed(0)}px`;
		r.tooltip.style.top = `${Math.max(4, top).toFixed(0)}px`;
	}

	_hideTooltip() {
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

		r.title.textContent = String(this._settings?.title || 'Takte verstehen');

		if (!this._hoursInitialized) {
			const cfgHours = this._toNum(this._settings?.defaultHours);
			if (cfgHours && TIMEFRAMES.some(tf => tf.hours === cfgHours)) {
				this._hours = cfgHours;
			}
			this._hoursInitialized = true;
			this._syncTimeframeButtons();
		}

		const prefix = this._getInstancePrefix();
		const track3Id = prefix ? this._resolveTrack3FullId(prefix) : '';
		const historySetting = String(this._settings?.historyInstance || '').trim();

		if (!prefix) {
			if (r.subtitle) {
				r.subtitle.textContent = 'Bitte Adapter-Instanz in den Einstellungen wählen';
			}
			if (r.statusBadgeWrap) {
				r.statusBadgeWrap.innerHTML = luxBadge('missing', 'Keine Instanz');
			}
			this._renderDecisionLog(true);
			return;
		}

		if (!this._socket) {
			if (r.subtitle) {
				r.subtitle.textContent = `${prefix} · Verbinde …`;
			}
			if (r.statusBadgeWrap) {
				r.statusBadgeWrap.innerHTML = luxBadge('missing', 'Verbinde …');
			}
			this._renderDecisionLog(false);
			return;
		}

		if (r.subtitle) {
			r.subtitle.textContent = `Letzte ${this._hours} h · Verdichter, Betriebsart und Adaptereingriff`;
		}

		this._ensureTrack3Subscribed(prefix);

		if (
			prefix !== this._lastPrefix ||
			track3Id !== this._lastTrack3Id ||
			historySetting !== this._lastHistorySetting
		) {
			if (prefix !== this._lastPrefix || historySetting !== this._lastHistorySetting) {
				this._hasLoadedHistory = false;
				this._historyTruncated = false;
				this._loggingConfigured = null;
				this._loggingCheckKey = '';
				this._cachedHistoryInstance = null;
				this._cachedHistoryPrefix = '';
				this._tracks = [];
			}
			this._lastPrefix = prefix;
			this._lastTrack3Id = track3Id;
			this._lastHistorySetting = historySetting;
			void this._fetchHistory();
		} else {
			this._updateLiveSegment();
			this._renderTimeline();
			this._updateSummaryMetrics();
		}

		this._renderDecisionLog(false);
	}
}

if (!customElements.get('luxtronik-cycle-timeline')) {
	customElements.define('luxtronik-cycle-timeline', LuxtronikCycleTimeline);
}
