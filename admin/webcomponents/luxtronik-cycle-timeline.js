/* global ResizeObserver */
/**
 * <luxtronik-cycle-timeline>
 * 3-spurige Zustands-Timeline (Verdichter, Anlagen-Modus, Adapter-Eingriff)
 * mit History-Auswertung, Live-Updates, Dauer-Tooltip, Farblegende und
 * ausklappbarem Entscheidungs-/Simulationsprotokoll für `@iobroker/web-components`.
 */
import { LuxtronikBaseCard } from './luxtronik-base.js';

const DEFAULT_TRACK3_RELATIVE = 'Information.08_OperatingState.adapter_override_state';

const TIMEFRAMES = [
	{ hours: 1, label: '1h', stepMin: 10 },
	{ hours: 3, label: '3h', stepMin: 10 },
	{ hours: 6, label: '6h', stepMin: 30 },
	{ hours: 12, label: '12h', stepMin: 60 },
	{ hours: 24, label: '24h', stepMin: 120 },
];

const IDLE_COLOR = 'rgba(15, 23, 42, 0.48)';

const MODE_MAP = {
	0: { label: 'Heizen', color: '#4a7fd4' },
	1: { label: 'Warmwasser', color: '#c43140' },
	2: { label: 'Schwimmbad / PV', color: '#eab308' },
	3: { label: 'EVU-Sperre', color: '#64748b' },
	4: { label: 'Abtauen', color: '#9fb3d6' },
	5: { label: 'Leerlauf', color: IDLE_COLOR },
	6: { label: '2. Erzeuger', color: '#ef4444' },
	7: { label: 'Kühlbetrieb', color: '#06b6d4' },
};

const EXTRA_PALETTE = ['#8b5cf6', '#14b8a6', '#f59e0b', '#ec4899', '#6366f1'];

const DECISION_OUTCOME_META = {
	applied: { label: 'Angewendet', cls: 'applied' },
	simulated: { label: 'Simulation', cls: 'simulated' },
	blocked: { label: 'Verhindert', cls: 'blocked' },
	skipped: { label: 'Übersprungen', cls: 'blocked' },
	error: { label: 'Fehler', cls: 'error' },
};

const DECISION_CHANNEL_LABELS = {
	tcp: 'TCP / EEPROM',
	modbus: 'Modbus RAM',
	relay: 'Relais',
	simulation: 'Dry-Run',
	none: 'Intern',
};

class LuxtronikCycleTimeline extends LuxtronikBaseCard {
	static get stateMap() {
		return {
			vd1: 'Information.03_Outputs.VD1out',
			modeCode: 'Information.08_OperatingState.WP_BZ_akt',
			overrideState: DEFAULT_TRACK3_RELATIVE,
			pvBoost: 'Information.17_PV_Surplus.pv_boost_active',
			decisionLogJson: 'Information.08_OperatingState.decision_log_json',
		};
	}

	constructor() {
		super();
		this._hours = 3;
		this._hoursInitialized = false;
		this._tracks = [];
		this._rangeStart = 0;
		this._rangeEnd = 0;
		this._lastPrefix = '';
		this._lastTrack3Id = '';
		this._lastHistorySetting = '';
		this._subscribedTrack3Id = '';
		this._track3Handler = null;
		this._track3LiveVal = null;
		this._refreshTimer = null;
		this._resizeObserver = null;
		this._fetchSeq = 0;
		this._cachedHistoryInstance = null;
		this._cachedHistoryPrefix = '';
		this._hasLoadedHistory = false;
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
		}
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
			const hostCard = this.shadowRoot?.querySelector('.card');
			if (hostCard) {
				this._resizeObserver.observe(hostCard);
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
		this._unsubscribeTrack3();
		if (super.disconnectedCallback) {
			super.disconnectedCallback();
		}
	}

	_unsubscribeTrack3() {
		if (this._subscribedTrack3Id && this.socket && typeof this.socket.unsubscribeState === 'function') {
			try {
				this.socket.unsubscribeState(this._subscribedTrack3Id, this._track3Handler || undefined);
			} catch {
				// Ignore unsubscribe errors
			}
		}
		this._subscribedTrack3Id = '';
		this._track3Handler = null;
	}

	_ensureTrack3Subscribed(prefix) {
		if (!prefix || !this.socket || typeof this.socket.subscribeState !== 'function') {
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
			this._subscribedTrack3Id = fullId;
			this._track3Handler = (_id, state) => {
				if (!this._connected) {
					return;
				}
				this._track3LiveVal = state ? state.val : null;
				this._updateLiveSegment();
				this._renderTimeline();
			};
			this.socket.subscribeState(fullId, this._track3Handler);
			if (typeof this.socket.getState === 'function') {
				Promise.resolve(this.socket.getState(fullId))
					.then(state => {
						if (!this._connected || this._subscribedTrack3Id !== fullId || !state) {
							return;
						}
						this._track3LiveVal = state.val;
						this._updateLiveSegment();
						this._renderTimeline();
					})
					.catch(() => {
						// Ignore initial custom state read error
					});
			}
		}
	}

	_getLiveTrack3Value(prefix) {
		const fullId = this._resolveTrack3FullId(prefix);
		if (fullId === `${prefix}.${DEFAULT_TRACK3_RELATIVE}`) {
			return this._values.overrideState ?? (this._values.pvBoost ? '3. PV-Boost aktiv' : 'Leerlauf / Standard');
		}
		if (fullId === `${prefix}.Information.17_PV_Surplus.pv_boost_active`) {
			return this._values.pvBoost;
		}
		return this._track3LiveVal;
	}

	_updateLiveSegment() {
		const prefix = this._getInstancePrefix();
		if (!prefix || this._tracks.length < 3 || !this._rangeEnd) {
			return;
		}
		const now = Date.now();
		this._rangeEnd = now;
		this._rangeStart = now - this._hours * 3600 * 1000;

		const liveValues = [this._values.vd1, this._values.modeCode, this._getLiveTrack3Value(prefix)];
		for (let t = 0; t < 3; t++) {
			const val = liveValues[t];
			const segs = this._tracks[t]?.segments;
			if (!segs || val === null || val === undefined) {
				continue;
			}
			const meta = this._mapTrackValue(t, val);
			const last = segs[segs.length - 1];
			if (last && last.label === meta.label && last.color === meta.color) {
				last.end = now;
			} else if (last) {
				last.end = now;
				segs.push({ trackIdx: t, start: now, end: now, label: meta.label, color: meta.color });
			} else {
				segs.push({ trackIdx: t, start: this._rangeStart, end: now, label: meta.label, color: meta.color });
			}
		}
	}

	_renderBase() {
		const btns = TIMEFRAMES.map(
			tf => `<button type="button" class="tf-btn" data-hours="${tf.hours}">${tf.label}</button>`,
		).join('');

		const tpl = document.createElement('template');
		tpl.innerHTML = `
			<style>
				:host {
					--lux-surface: rgba(127, 127, 127, 0.11);
					--lux-surface-strong: rgba(127, 127, 127, 0.18);
					--lux-border: rgba(127, 127, 127, 0.24);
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
					padding: 12px;
					display: flex;
					flex-direction: column;
					gap: 10px;
					overflow-y: auto;
					overflow-x: hidden;
					user-select: none;
				}

				.header {
					display: flex;
					justify-content: space-between;
					align-items: center;
					gap: 8px;
					flex-wrap: wrap;
				}

				.title-wrap {
					display: flex;
					align-items: center;
					gap: 8px;
				}

				.title {
					font-size: 0.96rem;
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

				.tf-btn:hover {
					opacity: 1;
				}

				.tf-btn.active {
					background: #2563eb;
					color: #ffffff;
					opacity: 1;
				}

				.timeline-area {
					position: relative;
					flex: 1;
					min-height: 135px;
					display: flex;
					flex-direction: column;
					justify-content: space-between;
					gap: 8px;
				}

				.track-row {
					flex: 1;
					min-height: 32px;
					display: grid;
					grid-template-columns: 126px 1fr;
					align-items: center;
					gap: 10px;
				}

				.track-label {
					font-size: 0.76rem;
					font-weight: 500;
					opacity: 0.85;
					text-align: right;
					white-space: nowrap;
					overflow: hidden;
					text-overflow: ellipsis;
				}

				.track-lane {
					position: relative;
					height: 100%;
					background: var(--lux-surface);
					border-radius: 5px;
					overflow: hidden;
					border: 1px solid var(--lux-border);
				}

				.seg {
					position: absolute;
					top: 0;
					bottom: 0;
					display: flex;
					align-items: center;
					justify-content: center;
					padding: 0 6px;
					box-sizing: border-box;
					font-size: 0.73rem;
					font-weight: 700;
					color: #ffffff;
					white-space: nowrap;
					overflow: hidden;
					text-shadow: 0 1px 2px rgba(0, 0, 0, 0.55);
					border-right: 1px solid rgba(15, 23, 42, 0.35);
					transition: filter 0.12s ease;
				}

				.seg.hovered {
					filter: brightness(1.16);
					outline: 1px solid rgba(255, 255, 255, 0.6);
					z-index: 2;
				}

				.axis-row {
					display: grid;
					grid-template-columns: 126px 1fr;
					gap: 10px;
					height: 16px;
				}

				.axis-lane {
					position: relative;
					height: 100%;
					font-size: 0.69rem;
					opacity: 0.72;
					font-variant-numeric: tabular-nums;
				}

				.axis-tick {
					position: absolute;
					top: 0;
					transform: translateX(-50%);
					white-space: nowrap;
				}

				.crosshair {
					position: absolute;
					top: 0;
					bottom: 18px;
					width: 0;
					border-left: 1px dashed rgba(148, 163, 184, 0.65);
					pointer-events: none;
					display: none;
					z-index: 5;
				}

				.tooltip {
					position: absolute;
					min-width: 195px;
					max-width: 260px;
					background: rgba(20, 24, 32, 0.94);
					color: #f8fafc;
					border: 1px solid rgba(255, 255, 255, 0.18);
					border-radius: 7px;
					padding: 8px 10px;
					box-shadow: 0 8px 20px rgba(0, 0, 0, 0.45);
					font-size: 0.73rem;
					line-height: 1.45;
					pointer-events: none;
					display: none;
					z-index: 10;
					font-variant-numeric: tabular-nums;
				}

				.tt-range {
					color: #cbd5e1;
					font-size: 0.7rem;
					padding-bottom: 5px;
					margin-bottom: 5px;
					border-bottom: 1px solid rgba(255, 255, 255, 0.14);
				}

				.tt-row {
					display: flex;
					justify-content: space-between;
					align-items: center;
					gap: 10px;
				}

				.tt-key {
					color: #94a3b8;
				}

				.tt-val {
					display: inline-flex;
					align-items: center;
					gap: 6px;
					font-weight: 700;
					color: #f8fafc;
				}

				.tt-dot {
					width: 8px;
					height: 8px;
					border-radius: 50%;
					flex-shrink: 0;
				}

				.legend {
					display: flex;
					flex-wrap: wrap;
					align-items: center;
					gap: 12px;
					padding-top: 2px;
					font-size: 0.72rem;
					opacity: 0.88;
				}

				.leg-item {
					display: inline-flex;
					align-items: center;
					gap: 5px;
				}

				.leg-swatch {
					width: 11px;
					height: 5px;
					border-radius: 2px;
					border: 1px solid var(--lux-border);
				}

				.decision-wrap {
					border-top: 1px solid var(--lux-border);
					padding-top: 8px;
					display: flex;
					flex-direction: column;
					gap: 6px;
				}

				.decision-toggle {
					width: 100%;
					display: flex;
					justify-content: space-between;
					align-items: center;
					gap: 8px;
					background: var(--lux-surface);
					color: inherit;
					border: 1px solid var(--lux-border);
					border-radius: 7px;
					padding: 6px 10px;
					cursor: pointer;
					font-family: inherit;
					font-size: 0.75rem;
					text-align: left;
				}

				.decision-toggle:hover {
					border-color: #3b82f6;
					background: var(--lux-surface-strong);
				}

				.decision-toggle-left {
					display: flex;
					align-items: center;
					gap: 6px;
					font-weight: 600;
					white-space: nowrap;
				}

				.decision-preview {
					flex: 1;
					min-width: 0;
					overflow: hidden;
					text-overflow: ellipsis;
					white-space: nowrap;
					font-size: 0.71rem;
					opacity: 0.72;
					text-align: right;
				}

				.decision-panel {
					display: flex;
					flex-direction: column;
					gap: 6px;
				}

				.decision-filters {
					display: flex;
					gap: 5px;
					flex-wrap: wrap;
				}

				.decision-chip {
					background: var(--lux-surface);
					color: inherit;
					opacity: 0.76;
					border: 1px solid var(--lux-border);
					border-radius: 999px;
					padding: 2px 8px;
					font-size: 0.69rem;
					font-weight: 600;
					cursor: pointer;
				}

				.decision-chip:hover {
					opacity: 1;
				}

				.decision-chip.active {
					opacity: 1;
					color: #ffffff;
					border-color: #2563eb;
					background: rgba(37, 99, 235, 0.78);
				}

				.decision-list {
					max-height: 220px;
					overflow-y: auto;
					display: flex;
					flex-direction: column;
					gap: 5px;
					user-select: text;
				}

				.decision-item {
					background: var(--lux-surface);
					border: 1px solid var(--lux-border);
					border-left: 3px solid #64748b;
					border-radius: 7px;
					padding: 6px 8px;
					display: flex;
					flex-direction: column;
					gap: 3px;
					font-size: 0.73rem;
				}

				.decision-item.applied { border-left-color: #22c55e; }
				.decision-item.simulated { border-left-color: #a855f7; }
				.decision-item.blocked { border-left-color: #f59e0b; }
				.decision-item.error { border-left-color: #ef4444; }

				.decision-head {
					display: flex;
					justify-content: space-between;
					align-items: center;
					gap: 6px;
					flex-wrap: wrap;
				}

				.decision-tags {
					display: flex;
					align-items: center;
					gap: 4px;
					flex-wrap: wrap;
				}

				.d-badge {
					padding: 1px 6px;
					border-radius: 5px;
					font-size: 0.66rem;
					font-weight: 600;
					background: var(--lux-surface-strong);
					color: inherit;
				}

				.d-badge.applied { color: #22c55e; background: rgba(34, 197, 94, 0.16); }
				.d-badge.simulated { color: #a855f7; background: rgba(168, 85, 247, 0.2); }
				.d-badge.blocked { color: #f59e0b; background: rgba(245, 158, 11, 0.18); }
				.d-badge.error { color: #ef4444; background: rgba(239, 68, 68, 0.18); }

				.decision-time {
					font-size: 0.68rem;
					opacity: 0.72;
					font-variant-numeric: tabular-nums;
				}

				.decision-summary {
					font-weight: 500;
					color: inherit;
					line-height: 1.32;
				}

				.decision-meta {
					font-size: 0.68rem;
					opacity: 0.72;
					font-variant-numeric: tabular-nums;
					line-height: 1.3;
				}

				.decision-empty {
					text-align: center;
					font-size: 0.73rem;
					opacity: 0.72;
					padding: 10px;
					border: 1px dashed var(--lux-border);
					border-radius: 7px;
				}

				.hidden {
					display: none !important;
				}
			</style>

			<div class="card" data-ref="card">
				<div class="header">
					<div class="title-wrap">
						<span class="title" data-ref="title">Funktionsweise: Intelligente Takt-Optimierung (Live-Timeline)</span>
						<span class="status-note" data-ref="statusNote"></span>
					</div>
					<div class="tf-group" data-ref="tfGroup">${btns}</div>
				</div>

				<div class="timeline-area" data-ref="timelineArea">
					<div class="track-row">
						<div class="track-label">1. Verdichter</div>
						<div class="track-lane" data-track="0" data-ref="lane0"></div>
					</div>
					<div class="track-row">
						<div class="track-label">2. Anlagen-Modus</div>
						<div class="track-lane" data-track="1" data-ref="lane1"></div>
					</div>
					<div class="track-row">
						<div class="track-label">3. Adapter-Eingriff</div>
						<div class="track-lane" data-track="2" data-ref="lane2"></div>
					</div>
					<div class="axis-row">
						<div></div>
						<div class="axis-lane" data-ref="axisLane"></div>
					</div>

					<div class="crosshair" data-ref="crosshair"></div>
					<div class="tooltip" data-ref="tooltip"></div>
				</div>

				<div class="legend" data-ref="legend"></div>

				<div class="decision-wrap" data-ref="decisionWrap">
					<button class="decision-toggle" type="button" data-ref="decisionToggle">
						<span class="decision-toggle-left">
							<span data-ref="decisionChevron">▸</span>
							<span data-ref="decisionHeaderText">Warum macht die Wärmepumpe das? (0)</span>
						</span>
						<span class="decision-preview" data-ref="decisionPreview">Noch keine Einträge</span>
					</button>
					<div class="decision-panel hidden" data-ref="decisionPanel">
						<div class="decision-filters" data-ref="decisionFilters">
							<button class="decision-chip active" type="button" data-dfilter="all">Alle</button>
							<button class="decision-chip" type="button" data-dfilter="applied">Eingriffe</button>
							<button class="decision-chip" type="button" data-dfilter="simulated">Simulation</button>
							<button class="decision-chip" type="button" data-dfilter="blocked">Verhindert</button>
							<button class="decision-chip" type="button" data-dfilter="error">Fehler</button>
						</div>
						<div class="decision-list" data-ref="decisionList"></div>
					</div>
				</div>
			</div>
		`;
		this.shadowRoot.appendChild(tpl.content.cloneNode(true));
	}

	_collectRefs() {
		super._collectRefs();
		const r = this._refs;

		if (r.tfGroup) {
			r.tfGroup.addEventListener('click', ev => {
				const btn = ev.target.closest('.tf-btn');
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

		if (r.timelineArea) {
			r.timelineArea.addEventListener('mousemove', ev => this._handleHover(ev));
			r.timelineArea.addEventListener('mouseleave', () => this._hideTooltip());
		}

		if (r.decisionToggle) {
			r.decisionToggle.addEventListener('click', () => {
				this._decisionLogOpen = !this._decisionLogOpen;
				this._renderDecisionLog(true);
			});
		}

		if (r.decisionFilters) {
			r.decisionFilters.addEventListener('click', ev => {
				const btn = ev.target.closest('[data-dfilter]');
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
			btn.classList.toggle('active', parseInt(btn.dataset.hours, 10) === this._hours);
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
		if (trackIdx === 0) {
			const active = this._toBool(rawVal);
			return active ? { label: 'EIN (Verdichter läuft)', color: '#579455' } : { label: 'AUS', color: IDLE_COLOR };
		}

		if (trackIdx === 1) {
			const num = this._toNum(rawVal);
			if (num !== null && MODE_MAP[num]) {
				return MODE_MAP[num];
			}
			const text =
				rawVal === null || rawVal === undefined || String(rawVal).trim() === '' ? 'Unbekannt' : String(rawVal);
			return { label: text, color: '#64748b' };
		}

		if (typeof rawVal === 'boolean' || rawVal === 0 || rawVal === 1 || rawVal === '0' || rawVal === '1') {
			const active = this._toBool(rawVal);
			return active
				? { label: 'Adapter-Eingriff aktiv', color: '#e07a22' }
				: { label: 'Leerlauf / Standard', color: IDLE_COLOR };
		}

		const str = String(rawVal ?? 'Leerlauf / Standard').trim();
		const lower = str.toLowerCase();
		if (lower === '' || lower.includes('leerlauf') || lower.includes('standard') || lower === 'aus') {
			return { label: str || 'Leerlauf / Standard', color: IDLE_COLOR };
		}
		if (
			lower.includes('takt') ||
			lower.includes('kopplung') ||
			lower.includes('vorheiz') ||
			lower.includes('nachheiz') ||
			lower.includes('verlänger')
		) {
			return { label: str, color: '#e07a22' };
		}
		if (lower.includes('warmwasser') || lower.includes('ww')) {
			return { label: str, color: '#d95f6b' };
		}
		if (lower.includes('pv') || lower.includes('boost')) {
			return { label: str, color: '#eab308' };
		}
		if (lower.includes('zwangsheiz') || lower.includes('heiz')) {
			return { label: str, color: '#3b82f6' };
		}

		let hash = 0;
		for (let i = 0; i < str.length; i++) {
			hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
		}
		return { label: str, color: EXTRA_PALETTE[hash % EXTRA_PALETTE.length] };
	}

	async _isHistoryLoggingConfigured(prefix, historyInstance) {
		const cacheKey = `${prefix}|${historyInstance}`;
		if (this._loggingCheckKey === cacheKey && this._loggingConfigured !== null) {
			return this._loggingConfigured;
		}
		if (!this.socket || typeof this.socket.getObject !== 'function') {
			return null;
		}
		try {
			const [objMode, objVd1] = await Promise.all([
				this.socket.getObject(`${prefix}.Information.08_OperatingState.WP_BZ_akt`),
				this.socket.getObject(`${prefix}.Information.03_Outputs.VD1out`),
			]);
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

	async _queryStateHistory(stateId, start, end, historyInstance) {
		if (!this.socket || typeof this.socket.getHistory !== 'function') {
			return [];
		}
		const opts = {
			start,
			end,
			aggregate: 'onchange',
			limit: 2000,
			from: false,
			ack: false,
			q: false,
		};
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

	_buildSegments(trackIdx, points, liveVal, start, end) {
		const cleaned = [...points];

		if (liveVal !== null && liveVal !== undefined) {
			const last = cleaned[cleaned.length - 1];
			if (!last || last.val !== liveVal) {
				cleaned.push({ val: liveVal, ts: end });
			}
		}

		if (cleaned.length === 0) {
			return [];
		}

		let currentVal = cleaned[0].val;
		let startIndex = 0;
		for (let i = 0; i < cleaned.length; i++) {
			if (cleaned[i].ts <= start) {
				currentVal = cleaned[i].val;
				startIndex = i + 1;
			} else {
				break;
			}
		}

		const rawSegments = [];
		let cursor = start;

		for (let i = startIndex; i < cleaned.length; i++) {
			const pt = cleaned[i];
			if (pt.ts > end) {
				break;
			}
			if (pt.ts > cursor) {
				rawSegments.push({ val: currentVal, start: cursor, end: pt.ts });
				cursor = pt.ts;
			}
			currentVal = pt.val;
		}

		if (cursor < end) {
			rawSegments.push({ val: currentVal, start: cursor, end });
		}

		const merged = [];
		for (const seg of rawSegments) {
			const meta = this._mapTrackValue(trackIdx, seg.val);
			const prev = merged[merged.length - 1];
			if (prev && prev.label === meta.label && prev.color === meta.color) {
				prev.end = seg.end;
			} else {
				merged.push({
					trackIdx,
					start: seg.start,
					end: seg.end,
					label: meta.label,
					color: meta.color,
				});
			}
		}
		return merged;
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

		if (r.statusNote) {
			r.statusNote.textContent = 'Lade Verlauf…';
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

		const id1 = `${prefix}.Information.03_Outputs.VD1out`;
		const id2 = `${prefix}.Information.08_OperatingState.WP_BZ_akt`;
		const id3 = this._resolveTrack3FullId(prefix);
		const live3 = this._getLiveTrack3Value(prefix);

		const [h1, h2, h3] = await Promise.all([
			this._queryStateHistory(id1, start, end, historyInstance),
			this._queryStateHistory(id2, start, end, historyInstance),
			this._queryStateHistory(id3, start, end, historyInstance),
		]);

		if (!this._connected || seq !== this._fetchSeq) {
			return;
		}

		this._rangeStart = start;
		this._rangeEnd = end;
		this._tracks = [
			{ name: '1. Verdichter', segments: this._buildSegments(0, h1, this._values.vd1, start, end) },
			{ name: '2. Anlagen-Modus', segments: this._buildSegments(1, h2, this._values.modeCode, start, end) },
			{ name: '3. Adapter-Eingriff', segments: this._buildSegments(2, h3, live3, start, end) },
		];

		this._renderTimeline();
		this._renderDecisionLog(true);

		const totalPoints = h1.length + h2.length + h3.length;
		if (totalPoints > 0) {
			this._hasLoadedHistory = true;
			if (r.statusNote) {
				r.statusNote.textContent = '';
			}
			return;
		}

		const hasLive = this._values.vd1 !== undefined || this._values.modeCode !== undefined;
		let noteText = '';
		if (this._hasLoadedHistory) {
			noteText = 'Keine Zustandsänderungen im Zeitraum';
		} else {
			const isLoggingConfigured = await this._isHistoryLoggingConfigured(prefix, historyInstance);
			if (!this._connected || seq !== this._fetchSeq) {
				return;
			}
			if (isLoggingConfigured === false) {
				noteText = 'History-Logging für WP_BZ_akt / VD1out aktivieren';
			} else if (hasLive) {
				noteText = 'Keine Zustandsänderungen im Zeitraum';
			}
		}

		if (r.statusNote) {
			r.statusNote.textContent = noteText;
		}
	}

	_renderTimeline() {
		const r = this._refs;
		if (
			!r.lane0 ||
			!r.lane1 ||
			!r.lane2 ||
			!r.axisLane ||
			!r.legend ||
			!this._rangeEnd ||
			this._rangeEnd <= this._rangeStart
		) {
			return;
		}

		const span = this._rangeEnd - this._rangeStart;
		const lanes = [r.lane0, r.lane1, r.lane2];
		const legendMap = new Map();

		for (let t = 0; t < 3; t++) {
			const lane = lanes[t];
			const laneWidth = lane.clientWidth || 600;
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
				el.className = 'seg';
				el.dataset.track = String(t);
				el.dataset.seg = String(s);
				el.style.left = `${leftPct.toFixed(4)}%`;
				el.style.width = `${Math.max(0.15, widthPct).toFixed(4)}%`;
				el.style.backgroundColor = seg.color;

				if (pxWidth >= 22) {
					const maxChars = Math.floor((pxWidth - 10) / 6.8);
					el.textContent =
						seg.label.length <= maxChars ? seg.label : maxChars >= 2 ? seg.label.slice(0, maxChars) : '';
				}

				frag.appendChild(el);
			}
			lane.replaceChildren(frag);
		}

		const axisFrag = document.createDocumentFragment();
		const tfMeta = TIMEFRAMES.find(tf => tf.hours === this._hours) || TIMEFRAMES[1];
		const stepMs = tfMeta.stepMin * 60 * 1000;
		const firstTick = Math.ceil(this._rangeStart / stepMs) * stepMs;

		for (let ts = firstTick; ts <= this._rangeEnd; ts += stepMs) {
			const pct = ((ts - this._rangeStart) / span) * 100;
			if (pct < 2 || pct > 98) {
				continue;
			}
			const tick = document.createElement('span');
			tick.className = 'axis-tick';
			tick.style.left = `${pct.toFixed(2)}%`;
			const d = new Date(ts);
			tick.textContent = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
			axisFrag.appendChild(tick);
		}
		r.axisLane.replaceChildren(axisFrag);

		const legFrag = document.createDocumentFragment();
		for (const [label, color] of legendMap.entries()) {
			const item = document.createElement('span');
			item.className = 'leg-item';

			const swatch = document.createElement('span');
			swatch.className = 'leg-swatch';
			swatch.style.backgroundColor = color;

			const txt = document.createElement('span');
			txt.textContent = label;

			item.appendChild(swatch);
			item.appendChild(txt);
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

		const raw = this._values.decisionLogJson;
		if (!force && raw === this._lastDecisionRaw && rangeKey === this._lastDecisionRangeKey) {
			return;
		}
		this._lastDecisionRaw = raw;
		this._lastDecisionRangeKey = rangeKey;

		const parsed = this._parseJson(raw, []);
		const allEntries = Array.isArray(parsed) ? parsed : [];

		const entries = allEntries.filter(
			item => typeof item?.ts === 'number' && item.ts >= rangeStart && item.ts <= rangeEnd,
		);

		if (r.decisionChevron) {
			r.decisionChevron.textContent = this._decisionLogOpen ? '▾' : '▸';
		}
		if (r.decisionHeaderText) {
			r.decisionHeaderText.textContent = `Warum macht die Wärmepumpe das? (${entries.length} · ${this._hours}h)`;
		}
		r.decisionPanel.classList.toggle('hidden', !this._decisionLogOpen);

		if (r.decisionPreview) {
			if (entries.length > 0 && entries[0]?.summary) {
				const latestTime = new Date(entries[0].ts).toLocaleTimeString('de-DE', {
					hour: '2-digit',
					minute: '2-digit',
				});
				r.decisionPreview.textContent = `${latestTime} · ${entries[0].summary}`;
			} else {
				r.decisionPreview.textContent = `Keine Einträge in den letzten ${this._hours}h`;
			}
		}

		if (!this._decisionLogOpen) {
			return;
		}

		r.decisionFilters.querySelectorAll('[data-dfilter]').forEach(btn => {
			btn.classList.toggle('active', btn.getAttribute('data-dfilter') === this._decisionFilter);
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

		const list = r.decisionList;
		if (filtered.length === 0) {
			const empty = document.createElement('div');
			empty.className = 'decision-empty';
			empty.textContent =
				entries.length === 0
					? 'Noch keine Regelentscheidungen im Protokoll.'
					: 'Keine Einträge für den gewählten Filter.';
			list.replaceChildren(empty);
			return;
		}

		const listFrag = document.createDocumentFragment();
		for (const item of filtered) {
			const meta = DECISION_OUTCOME_META[item.outcome] || {
				label: String(item.outcome || 'Info'),
				cls: 'blocked',
			};

			const row = document.createElement('div');
			row.className = `decision-item ${meta.cls}`;

			const head = document.createElement('div');
			head.className = 'decision-head';

			const tags = document.createElement('div');
			tags.className = 'decision-tags';

			const ruleBadge = document.createElement('span');
			ruleBadge.className = 'd-badge';
			ruleBadge.textContent = item.rule || 'System';
			tags.appendChild(ruleBadge);

			const outcomeBadge = document.createElement('span');
			outcomeBadge.className = `d-badge ${meta.cls}`;
			outcomeBadge.textContent = meta.label;
			tags.appendChild(outcomeBadge);

			if (item.channel && DECISION_CHANNEL_LABELS[item.channel]) {
				const chBadge = document.createElement('span');
				chBadge.className = 'd-badge';
				chBadge.textContent = DECISION_CHANNEL_LABELS[item.channel];
				tags.appendChild(chBadge);
			}

			const timeEl = document.createElement('span');
			timeEl.className = 'decision-time';
			timeEl.textContent = item.ts
				? new Date(item.ts).toLocaleTimeString('de-DE', {
						hour: '2-digit',
						minute: '2-digit',
						second: '2-digit',
					})
				: '–';

			head.appendChild(tags);
			head.appendChild(timeEl);
			row.appendChild(head);

			const summaryEl = document.createElement('div');
			summaryEl.className = 'decision-summary';
			summaryEl.textContent = item.summary || '–';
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
					.filter(([, v]) => v !== null && v !== undefined && v !== '')
					.map(([k, v]) => `${k}=${String(v)}`)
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
				metaEl.className = 'decision-meta';
				metaEl.textContent = detailParts.join(' · ');
				row.appendChild(metaEl);
			}

			listFrag.appendChild(row);
		}
		list.replaceChildren(listFrag);
	}

	_fmtTimestamp(ts) {
		const d = new Date(ts);
		const pad = n => String(n).padStart(2, '0');
		return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
	}

	_fmtDuration(ms) {
		const totalSec = Math.max(0, Math.round(ms / 1000));
		const h = Math.floor(totalSec / 3600);
		const m = Math.floor((totalSec % 3600) / 60);
		const s = totalSec % 60;
		if (h > 0) {
			return `${h}h ${m}m`;
		}
		if (m > 0) {
			return `${m}m ${s}s`;
		}
		return `${s}s`;
	}

	_handleHover(ev) {
		const r = this._refs;
		if (
			!r.lane0 ||
			!r.timelineArea ||
			!r.crosshair ||
			!r.tooltip ||
			!this._rangeEnd ||
			this._rangeEnd <= this._rangeStart
		) {
			return;
		}

		const areaRect = r.timelineArea.getBoundingClientRect();
		const laneRect = r.lane0.getBoundingClientRect();

		if (ev.clientX < laneRect.left || ev.clientX > laneRect.right) {
			this._hideTooltip();
			return;
		}

		const relX = ev.clientX - laneRect.left;
		const ratio = Math.max(0, Math.min(1, relX / laneRect.width));
		const hoverTs = this._rangeStart + ratio * (this._rangeEnd - this._rangeStart);

		r.crosshair.style.display = 'block';
		r.crosshair.style.left = `${(ev.clientX - areaRect.left).toFixed(1)}px`;

		const segEl = ev.target.closest('.seg');
		this.shadowRoot.querySelectorAll('.seg.hovered').forEach(el => el.classList.remove('hovered'));

		let activeTrackIdx = 1;
		if (segEl) {
			segEl.classList.add('hovered');
			activeTrackIdx = parseInt(segEl.dataset.track, 10);
		} else {
			const laneEl = ev.target.closest('.track-lane');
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
		rangeDiv.className = 'tt-range';
		rangeDiv.textContent = `${this._fmtTimestamp(seg.start)} - ${this._fmtTimestamp(seg.end)}`;

		const row1 = document.createElement('div');
		row1.className = 'tt-row';
		const k1 = document.createElement('span');
		k1.className = 'tt-key';
		k1.textContent = track.name;
		const v1 = document.createElement('span');
		v1.className = 'tt-val';
		const dot = document.createElement('span');
		dot.className = 'tt-dot';
		dot.style.backgroundColor = seg.color;
		v1.appendChild(document.createTextNode(seg.label));
		v1.appendChild(dot);
		row1.appendChild(k1);
		row1.appendChild(v1);

		const row2 = document.createElement('div');
		row2.className = 'tt-row';
		const k2 = document.createElement('span');
		k2.className = 'tt-key';
		k2.textContent = 'Dauer';
		const v2 = document.createElement('span');
		v2.className = 'tt-val';
		v2.textContent = this._fmtDuration(seg.end - seg.start);
		row2.appendChild(k2);
		row2.appendChild(v2);

		frag.appendChild(rangeDiv);
		frag.appendChild(row1);
		frag.appendChild(row2);
		r.tooltip.replaceChildren(frag);
		r.tooltip.style.display = 'block';

		const ttRect = r.tooltip.getBoundingClientRect();
		let left = ev.clientX - areaRect.left + 14;
		if (left + ttRect.width > areaRect.width - 8) {
			left = ev.clientX - areaRect.left - ttRect.width - 14;
		}
		let top = ev.clientY - areaRect.top - 12;
		if (top + ttRect.height > areaRect.height - 6) {
			top = areaRect.height - ttRect.height - 6;
		}
		r.tooltip.style.left = `${Math.max(6, left).toFixed(0)}px`;
		r.tooltip.style.top = `${Math.max(4, top).toFixed(0)}px`;
	}

	_hideTooltip() {
		const r = this._refs;
		if (r.crosshair) {
			r.crosshair.style.display = 'none';
		}
		if (r.tooltip) {
			r.tooltip.style.display = 'none';
		}
		this.shadowRoot?.querySelectorAll('.seg.hovered').forEach(el => el.classList.remove('hovered'));
	}

	_updateView() {
		const r = this._refs;
		if (!r.title) {
			return;
		}

		r.title.textContent = this._settings?.title || 'Funktionsweise: Intelligente Takt-Optimierung (Live-Timeline)';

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
			if (r.statusNote) {
				r.statusNote.textContent = 'Bitte Adapter-Instanz auswählen';
			}
			this._renderDecisionLog(true);
			return;
		}

		if (!this.socket) {
			if (r.statusNote) {
				r.statusNote.textContent = 'Verbinde…';
			}
			this._renderDecisionLog(false);
			return;
		}

		this._ensureTrack3Subscribed(prefix);

		if (
			prefix !== this._lastPrefix ||
			track3Id !== this._lastTrack3Id ||
			historySetting !== this._lastHistorySetting
		) {
			if (prefix !== this._lastPrefix || historySetting !== this._lastHistorySetting) {
				this._hasLoadedHistory = false;
				this._loggingConfigured = null;
				this._loggingCheckKey = '';
			}
			this._lastPrefix = prefix;
			this._lastTrack3Id = track3Id;
			this._lastHistorySetting = historySetting;
			void this._fetchHistory();
		} else {
			this._updateLiveSegment();
			this._renderTimeline();
		}

		this._renderDecisionLog(false);
	}
}

if (!customElements.get('luxtronik-cycle-timeline')) {
	customElements.define('luxtronik-cycle-timeline', LuxtronikCycleTimeline);
}
