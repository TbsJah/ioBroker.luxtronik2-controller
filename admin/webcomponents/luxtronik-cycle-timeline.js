/* global ResizeObserver */
/**
 * <luxtronik-cycle-timeline>
 * 3-spurige Zustands-Timeline (Verdichter, Anlagen-Modus, Adapter-Eingriff)
 * mit History-Auswertung, Dauer-Tooltip und Farblegende für `@iobroker/web-components`.
 */
import { LuxtronikBaseCard } from './luxtronik-base.js';

const TIMEFRAMES = [
	{ hours: 1, label: '1h', stepMin: 10 },
	{ hours: 3, label: '3h', stepMin: 10 },
	{ hours: 6, label: '6h', stepMin: 30 },
	{ hours: 12, label: '12h', stepMin: 60 },
	{ hours: 24, label: '24h', stepMin: 120 },
];

const MODE_MAP = {
	0: { label: 'Heizen', color: '#4a7fd4' },
	1: { label: 'Warmwasser', color: '#c43140' },
	2: { label: 'Schwimmbad / PV', color: '#eab308' },
	3: { label: 'EVU-Sperre', color: '#64748b' },
	4: { label: 'Abtauen', color: '#9fb3d6' },
	5: { label: 'Leerlauf', color: '#090d16' },
	6: { label: '2. Erzeuger', color: '#ef4444' },
	7: { label: 'Kühlbetrieb', color: '#06b6d4' },
};

const CORE_LEGEND = [
	{ label: 'EIN (Verdichter läuft)', color: '#579455' },
	{ label: 'Heizen', color: '#4a7fd4' },
	{ label: 'Warmwasser', color: '#c43140' },
	{ label: 'Abtauen', color: '#9fb3d6' },
	{ label: 'Adapter-Eingriff aktiv', color: '#d95f6b' },
	{ label: 'Leerlauf / AUS', color: '#090d16' },
];

class LuxtronikCycleTimeline extends LuxtronikBaseCard {
	static get stateMap() {
		return {
			vd1: 'Information.03_Outputs.VD1out',
			modeCode: 'Information.08_OperatingState.WP_BZ_akt',
			pvBoost: 'Information.17_PV_Surplus.pv_boost_active',
		};
	}

	constructor() {
		super();
		this._hours = 3;
		this._hoursInitialized = false;
		this._tracks = [];
		this._rangeStart = 0;
		this._rangeEnd = 0;
		this._lastTrack3Id = '';
		this._track3LiveVal = undefined;
		this._refreshTimer = null;
		this._resizeObserver = null;
		this._isFetching = false;
	}

	set socket(value) {
		super.socket = value;
		if (value && this._connected) {
			this._ensureTrack3Subscribed();
			this._fetchHistory();
		}
	}

	get socket() {
		return super.socket;
	}

	set settings(value) {
		super.settings = value;
		if (this._connected) {
			this._initTimeframeFromSettings();
			this._ensureTrack3Subscribed();
			this._updateView();
			this._fetchHistory();
		}
	}

	get settings() {
		return super.settings;
	}

	_renderBase() {
		this.shadowRoot.innerHTML = this._getTemplate();
		this._collectRefs();
		this._bindEvents();
	}

	connectedCallback() {
		super.connectedCallback();
		this._initTimeframeFromSettings();
		this._ensureTrack3Subscribed();
		this._startAutoRefresh();

		if (typeof ResizeObserver !== 'undefined' && this._refs.tracksContainer) {
			this._resizeObserver = new ResizeObserver(() => {
				this._renderTimeline();
			});
			this._resizeObserver.observe(this._refs.tracksContainer);
		}

		// Sofort initiale Timeline mit Live-Werten rendern, damit das Widget nicht leer bleibt
		this._initDefaultTimeline();
		this._fetchHistory();
	}

	disconnectedCallback() {
		if (this._refreshTimer) {
			clearInterval(this._refreshTimer);
			this._refreshTimer = null;
		}
		if (this._resizeObserver) {
			this._resizeObserver.disconnect();
			this._resizeObserver = null;
		}
		super.disconnectedCallback();
	}

	_initDefaultTimeline() {
		const end = Date.now();
		const start = end - this._hours * 3600 * 1000;
		this._rangeStart = start;
		this._rangeEnd = end;
		const live3 = this._resolveTrack3LiveValue();

		this._tracks = [
			{ name: '1. Verdichter', segments: this._buildSegments(0, [], this._values.vd1 ?? 0, start, end) },
			{ name: '2. Anlagen-Modus', segments: this._buildSegments(1, [], this._values.modeCode ?? 5, start, end) },
			{ name: '3. Adapter-Eingriff', segments: this._buildSegments(2, [], live3 ?? false, start, end) },
		];
		this._renderTimeline();
	}

	_updateView() {
		const r = this._refs;
		if (!r || !r.title) {
			return;
		}
		r.title.textContent = this._settings?.title || 'Funktionsweise: Intelligente Takt-Optimierung (Live-Timeline)';
		this._updateTfButtons();
		this._updateLiveSegment();
		this._renderTimeline();
	}

	_updateLiveSegment() {
		if (!this._tracks || this._tracks.length < 3) {
			return;
		}
		const now = Date.now();
		this._rangeEnd = now;
		this._rangeStart = now - this._hours * 3600 * 1000;

		const liveVals = [this._values.vd1 ?? 0, this._values.modeCode ?? 5, this._resolveTrack3LiveValue() ?? false];

		for (let t = 0; t < 3; t++) {
			const track = this._tracks[t];
			if (!track) {
				continue;
			}
			const meta = this._mapTrackValue(t, liveVals[t]);
			if (!track.segments || track.segments.length === 0) {
				track.segments = [
					{
						start: this._rangeStart,
						end: now,
						label: meta.label,
						color: meta.color,
					},
				];
			} else {
				const last = track.segments[track.segments.length - 1];
				if (last.label === meta.label) {
					last.end = now;
				} else {
					last.end = now;
					track.segments.push({
						start: now,
						end: now,
						label: meta.label,
						color: meta.color,
					});
				}
			}
		}
	}

	_startAutoRefresh() {
		if (this._refreshTimer) {
			clearInterval(this._refreshTimer);
		}
		// Alle 45 Sekunden History aktualisieren
		this._refreshTimer = setInterval(() => {
			this._fetchHistory();
		}, 45000);
	}

	_initTimeframeFromSettings() {
		if (this._hoursInitialized) {
			return;
		}
		const cfgHours = Number(this._settings?.defaultHours);
		if (!Number.isNaN(cfgHours) && cfgHours > 0) {
			const match = TIMEFRAMES.find(tf => tf.hours === cfgHours);
			this._hours = match ? match.hours : cfgHours;
			this._hoursInitialized = true;
		}
	}

	_ensureTrack3Subscribed() {
		const prefix = this._getInstancePrefix();
		if (!prefix || !this.socket || typeof this.socket.subscribeState !== 'function') {
			return;
		}
		const fullId = this._resolveTrack3FullId(prefix);
		if (fullId && fullId !== this._lastTrack3Id) {
			if (this._lastTrack3Id && typeof this.socket.unsubscribeState === 'function') {
				try {
					this.socket.unsubscribeState(this._lastTrack3Id);
				} catch {
					// Ignore unsubscribe errors
				}
			}
			this._lastTrack3Id = fullId;
			const handler = (_id, state) => {
				this._track3LiveVal = state ? state.val : null;
				this._updateLiveSegment();
				this._renderTimeline();
			};
			this.socket.subscribeState(fullId, handler);
			if (typeof this.socket.getState === 'function') {
				Promise.resolve(this.socket.getState(fullId))
					.then(state => {
						if (state) {
							this._track3LiveVal = state.val;
							this._updateLiveSegment();
							this._renderTimeline();
						}
					})
					.catch(() => {});
			}
		}
	}

	_resolveTrack3FullId(prefix) {
		const raw = String(this._settings?.track3State || 'Information.17_PV_Surplus.pv_boost_active').trim();
		if (!raw) {
			return `${prefix}.Information.17_PV_Surplus.pv_boost_active`;
		}
		if (raw.includes('.')) {
			const parts = raw.split('.');
			if (
				parts[0] === '0_userdata' ||
				parts[0] === 'alias' ||
				parts[0].includes('-') ||
				parts[0].includes('controller')
			) {
				return raw;
			}
			if (/^\d+$/.test(parts[1])) {
				return raw;
			}
		}
		return `${prefix}.${raw.replace(/^\.+/, '')}`;
	}

	_resolveTrack3LiveValue() {
		return this._track3LiveVal !== undefined ? this._track3LiveVal : this._values.pvBoost;
	}

	_getTemplate() {
		return `
			<style>
				:host {
					display: block;
					width: 100%;
					box-sizing: border-box;
					font-family: var(--lux-font, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
					color: var(--lux-text, #f1f5f9);
				}

				.card {
					background: transparent !important;
					border: none;
					padding: 2px 0;
					display: flex;
					flex-direction: column;
					gap: 12px;
					box-sizing: border-box;
					position: relative;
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
					font-size: 0.94rem;
					font-weight: 600;
					color: #f8fafc;
				}

				.status-note {
					font-size: 0.72rem;
					color: var(--lux-muted, #94a3b8);
				}

				.tf-group {
					display: inline-flex;
					gap: 3px;
					background: rgba(255, 255, 255, 0.04);
					padding: 2px;
					border-radius: 7px;
					border: 1px solid var(--lux-border, rgba(255, 255, 255, 0.08));
				}

				.tf-btn {
					background: transparent;
					border: none;
					color: var(--lux-muted, #94a3b8);
					font-size: 0.72rem;
					font-weight: 600;
					padding: 3px 8px;
					border-radius: 5px;
					cursor: pointer;
					transition: all 0.15s ease;
				}

				.tf-btn:hover {
					color: #ffffff;
					background: rgba(255, 255, 255, 0.08);
				}

				.tf-btn.active {
					color: #ffffff;
					background: var(--lux-primary, #3b82f6);
				}

				.tracks-wrap {
					position: relative;
					width: 100%;
				}

				.tracks {
					display: flex;
					flex-direction: column;
					gap: 8px;
					width: 100%;
				}

				.track-row {
					display: grid;
					grid-template-columns: 130px 1fr;
					align-items: center;
					gap: 12px;
					min-height: 32px;
				}

				.track-label {
					font-size: 0.78rem;
					font-weight: 600;
					color: #e2e8f0;
					text-align: right;
					white-space: nowrap;
					overflow: hidden;
					text-overflow: ellipsis;
				}

				.track-lane {
					position: relative;
					height: 32px;
					background: rgba(0, 0, 0, 0.32);
					border-radius: 6px;
					overflow: hidden;
					border: 1px solid rgba(255, 255, 255, 0.08);
				}

				.seg {
					position: absolute;
					top: 0;
					bottom: 0;
					display: flex;
					align-items: center;
					justify-content: center;
					padding: 0 4px;
					box-sizing: border-box;
					font-size: 0.73rem;
					font-weight: 700;
					color: #ffffff;
					text-shadow: 0 1px 3px rgba(0, 0, 0, 0.85);
					border-right: 1px solid rgba(255, 255, 255, 0.12);
					overflow: hidden;
					cursor: pointer;
					transition: filter 0.12s ease;
				}

				.seg:hover, .seg.hovered {
					filter: brightness(1.22);
					outline: 1px solid rgba(255, 255, 255, 0.7);
					z-index: 2;
				}

				.seg-text {
					overflow: hidden;
					text-overflow: ellipsis;
					white-space: nowrap;
					text-align: center;
					max-width: 100%;
					pointer-events: none;
				}

				.axis-row {
					min-height: 22px;
					margin-top: 2px;
				}

				.axis-label {
					font-size: 0.72rem;
					color: var(--lux-muted, #94a3b8);
					font-weight: 500;
				}

				.axis-lane {
					position: relative;
					height: 22px;
					font-size: 0.67rem;
					color: var(--lux-muted, #94a3b8);
					font-variant-numeric: tabular-nums;
				}

				.axis-tick {
					position: absolute;
					top: 0;
					transform: translateX(-50%);
					white-space: nowrap;
					display: flex;
					flex-direction: column;
					align-items: center;
					pointer-events: none;
				}

				.axis-tick::before {
					content: '';
					display: block;
					width: 1px;
					height: 4px;
					background: rgba(255, 255, 255, 0.28);
					margin-bottom: 2px;
				}

				.crosshair {
					position: absolute;
					top: 0;
					bottom: 22px;
					width: 0;
					border-left: 1px dashed rgba(255, 255, 255, 0.45);
					pointer-events: none;
					display: none;
					z-index: 5;
				}

				.tooltip {
					position: absolute;
					min-width: 200px;
					max-width: 280px;
					background: rgba(18, 22, 30, 0.96);
					border: 1px solid rgba(255, 255, 255, 0.18);
					border-radius: 7px;
					padding: 8px 12px;
					box-shadow: 0 8px 24px rgba(0, 0, 0, 0.65);
					font-size: 0.73rem;
					line-height: 1.45;
					pointer-events: none;
					display: none;
					z-index: 10;
					color: #f8fafc;
					backdrop-filter: blur(4px);
				}

				.tt-range {
					font-weight: 700;
					color: #ffffff;
					margin-bottom: 6px;
					padding-bottom: 5px;
					border-bottom: 1px solid rgba(255, 255, 255, 0.12);
					font-variant-numeric: tabular-nums;
				}

				.tt-row {
					display: flex;
					justify-content: space-between;
					align-items: center;
					gap: 12px;
					margin: 2px 0;
				}

				.tt-key {
					color: var(--lux-muted, #94a3b8);
				}

				.tt-val {
					font-weight: 600;
					display: inline-flex;
					align-items: center;
					gap: 6px;
				}

				.tt-dot {
					width: 8px;
					height: 8px;
					border-radius: 50%;
					display: inline-block;
				}

				.legend {
					display: flex;
					flex-wrap: wrap;
					gap: 8px 14px;
					margin-top: 4px;
					padding-top: 10px;
					border-top: 1px solid rgba(255, 255, 255, 0.08);
					justify-content: center;
				}

				.leg-item {
					display: inline-flex;
					align-items: center;
					gap: 6px;
					font-size: 0.72rem;
					color: #cbd5e1;
				}

				.leg-swatch {
					width: 10px;
					height: 10px;
					border-radius: 2px;
					display: inline-block;
				}

				@media (max-width: 600px) {
					.track-row {
						grid-template-columns: 100px 1fr;
						gap: 8px;
					}
					.track-label {
						font-size: 0.72rem;
					}
				}
			</style>

			<div class="card">
				<div class="header">
					<div class="title-wrap">
						<span class="title" data-ref="title">Funktionsweise: Intelligente Takt-Optimierung (Live-Timeline)</span>
						<span class="status-note" data-ref="statusNote"></span>
					</div>
					<div class="tf-group" data-ref="tfGroup">
						<button class="tf-btn" data-hours="1">1h</button>
						<button class="tf-btn active" data-hours="3">3h</button>
						<button class="tf-btn" data-hours="6">6h</button>
						<button class="tf-btn" data-hours="12">12h</button>
						<button class="tf-btn" data-hours="24">24h</button>
					</div>
				</div>

				<div class="tracks-wrap" data-ref="tracksWrap">
					<div class="tracks" data-ref="tracksContainer">
						<div class="track-row">
							<span class="track-label">1. Verdichter</span>
							<div class="track-lane" data-ref="lane0" data-track-index="0"></div>
						</div>
						<div class="track-row">
							<span class="track-label">2. Anlagen-Modus</span>
							<div class="track-lane" data-ref="lane1" data-track-index="1"></div>
						</div>
						<div class="track-row">
							<span class="track-label">3. Adapter-Eingriff</span>
							<div class="track-lane" data-ref="lane2" data-track-index="2"></div>
						</div>
						<div class="track-row axis-row">
							<span class="track-label axis-label">Zeitachse</span>
							<div class="axis-lane" data-ref="axisLane"></div>
						</div>
					</div>

					<div class="crosshair" data-ref="crosshair"></div>
					<div class="tooltip" data-ref="tooltip"></div>
				</div>

				<div class="legend" data-ref="legend"></div>
			</div>
		`;
	}

	_bindEvents() {
		const r = this._refs;
		if (r.tfGroup) {
			r.tfGroup.addEventListener('click', ev => {
				const btn = ev.target.closest('.tf-btn');
				if (!btn) {
					return;
				}
				const h = Number(btn.dataset.hours);
				if (h && h !== this._hours) {
					this._hours = h;
					this._updateTfButtons();
					this._fetchHistory();
				}
			});
		}

		if (r.tracksWrap) {
			r.tracksWrap.addEventListener('mousemove', ev => this._handleHover(ev));
			r.tracksWrap.addEventListener('mouseleave', () => this._clearHover());
		}
	}

	_updateTfButtons() {
		const r = this._refs;
		if (!r || !r.tfGroup) {
			return;
		}
		const btns = r.tfGroup.querySelectorAll('.tf-btn');
		btns.forEach(b => {
			const h = Number(b.dataset.hours);
			b.classList.toggle('active', h === this._hours);
		});
	}

	_mapTrackValue(trackIdx, rawVal) {
		// Track 0: 1. Verdichter (VD1out)
		// false / 0 = "AUS" (dunkel/schwarz #090d16), true / 1 = "EIN (Verdichter laeuft)" (gruen #579455)
		if (trackIdx === 0) {
			const active = rawVal === true || rawVal === 1 || rawVal === '1' || rawVal === 'true';
			return active ? { label: 'EIN (Verdichter läuft)', color: '#579455' } : { label: 'AUS', color: '#090d16' };
		}

		// Track 1: 2. Anlagen-Modus (WP_BZ_akt)
		// 0 = Heizen (#4a7fd4), 1 = Warmwasser (#c43140), 4 = Abtauen (#9fb3d6), 5 = Leerlauf (#090d16)
		if (trackIdx === 1) {
			const num = Number(rawVal);
			if (!Number.isNaN(num) && MODE_MAP[num]) {
				return MODE_MAP[num];
			}
			const str = String(rawVal ?? '')
				.toLowerCase()
				.trim();
			if (str.includes('heizen') || str.includes('heizung')) {
				return MODE_MAP[0];
			}
			if (str.includes('warmwasser') || str === 'ww') {
				return MODE_MAP[1];
			}
			if (str.includes('schwimmbad')) {
				return MODE_MAP[2];
			}
			if (str.includes('evu')) {
				return MODE_MAP[3];
			}
			if (str.includes('abtauen')) {
				return MODE_MAP[4];
			}
			if (str.includes('leerlauf') || str === 'aus') {
				return MODE_MAP[5];
			}
			if (str.includes('zweiter') || str.includes('erzeuger')) {
				return MODE_MAP[6];
			}
			if (str.includes('kühl')) {
				return MODE_MAP[7];
			}
			return { label: String(rawVal ?? 'Unbekannt'), color: '#64748b' };
		}

		// Track 2: 3. Adapter-Eingriff (pv_boost_active / custom)
		// false / 0 = "Leerlauf / Standard" (dunkel/schwarz #090d16), true / 1 = "Adapter-Eingriff aktiv" (hellrot #d95f6b)
		if (trackIdx === 2) {
			if (
				typeof rawVal === 'boolean' ||
				rawVal === 0 ||
				rawVal === 1 ||
				rawVal === '0' ||
				rawVal === '1' ||
				rawVal === 'true' ||
				rawVal === 'false'
			) {
				const active = rawVal === true || rawVal === 1 || rawVal === '1' || rawVal === 'true';
				return active
					? { label: 'Adapter-Eingriff aktiv', color: '#d95f6b' }
					: { label: 'Leerlauf / Standard', color: '#090d16' };
			}
			const str = String(rawVal ?? '')
				.toLowerCase()
				.trim();
			if (str.includes('aktiv') || str.includes('boost') || str.includes('ein') || str.includes('true')) {
				return { label: 'Adapter-Eingriff aktiv', color: '#d95f6b' };
			}
			return { label: 'Leerlauf / Standard', color: '#090d16' };
		}

		return { label: String(rawVal ?? ''), color: '#64748b' };
	}

	_buildSegments(trackIdx, rawHistory, liveValue, rangeStart, rangeEnd) {
		const events = (rawHistory || [])
			.filter(p => p && typeof p.ts === 'number' && p.val !== null && p.val !== undefined)
			.sort((a, b) => a.ts - b.ts);

		const segments = [];
		let curMeta = null;
		let segStart = rangeStart;

		if (events.length === 0) {
			const fallback = this._mapTrackValue(trackIdx, liveValue);
			return [
				{
					start: rangeStart,
					end: rangeEnd,
					label: fallback.label,
					color: fallback.color,
					raw: liveValue,
				},
			];
		}

		let initialVal = liveValue;
		for (let i = 0; i < events.length; i++) {
			if (events[i].ts <= rangeStart) {
				initialVal = events[i].val;
			} else {
				if (initialVal === undefined || initialVal === null) {
					initialVal = events[i].val;
				}
				break;
			}
		}
		if (initialVal === undefined || initialVal === null) {
			initialVal = events[0].val;
		}

		curMeta = this._mapTrackValue(trackIdx, initialVal);
		segStart = rangeStart;

		for (let i = 0; i < events.length; i++) {
			const ev = events[i];
			if (ev.ts <= rangeStart) {
				continue;
			}
			if (ev.ts >= rangeEnd) {
				break;
			}

			const meta = this._mapTrackValue(trackIdx, ev.val);
			if (meta.label !== curMeta.label) {
				segments.push({
					start: segStart,
					end: ev.ts,
					label: curMeta.label,
					color: curMeta.color,
				});
				curMeta = meta;
				segStart = ev.ts;
			}
		}

		if (curMeta && segStart < rangeEnd) {
			segments.push({
				start: segStart,
				end: rangeEnd,
				label: curMeta.label,
				color: curMeta.color,
			});
		}

		return segments.length > 0
			? segments
			: [
					{
						start: rangeStart,
						end: rangeEnd,
						label: curMeta ? curMeta.label : 'Leerlauf',
						color: curMeta ? curMeta.color : '#090d16',
					},
				];
	}

	async _queryStateHistory(stateId, start, end, historyInstance) {
		if (!this.socket || typeof this.socket.getHistory !== 'function') {
			return [];
		}
		const opts = {
			start,
			end,
			aggregate: 'onchange',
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

	async _fetchHistory() {
		const prefix = this._getInstancePrefix();
		const r = this._refs;
		if (!prefix || !this.socket || this._isFetching) {
			return;
		}

		this._isFetching = true;
		const end = Date.now();
		const start = end - this._hours * 3600 * 1000;
		const historyInstance = String(this._settings?.historyInstance || '').trim();

		const id1 = `${prefix}.Information.03_Outputs.VD1out`;
		const id2 = `${prefix}.Information.08_OperatingState.WP_BZ_akt`;
		const id3 = this._resolveTrack3FullId(prefix);

		try {
			// Spur 1: VD1out
			let h1 = await this._queryStateHistory(id1, start, end, historyInstance);
			if (h1.length === 0 && !historyInstance) {
				h1 = await this._queryStateHistory(id1, start, end, 'influxdb.1');
			}

			// Spur 2: WP_BZ_akt mit Fallback auf Alias
			let h2 = await this._queryStateHistory(id2, start, end, historyInstance);
			if (h2.length === 0 && !historyInstance) {
				h2 = await this._queryStateHistory(id2, start, end, 'influxdb.1');
			}
			if (h2.length === 0) {
				h2 = await this._queryStateHistory(
					'alias.0.Heizung.Betriebsmodus.WP_BZ_akt',
					start,
					end,
					historyInstance || 'influxdb.1',
				);
			}

			// Spur 3: Adapter-Eingriff
			let h3 = await this._queryStateHistory(id3, start, end, historyInstance);
			if (h3.length === 0 && !historyInstance) {
				h3 = await this._queryStateHistory(id3, start, end, 'influxdb.1');
			}

			this._rangeStart = start;
			this._rangeEnd = end;

			const live3 = this._resolveTrack3LiveValue();

			this._tracks = [
				{ name: '1. Verdichter', segments: this._buildSegments(0, h1, this._values.vd1, start, end) },
				{ name: '2. Anlagen-Modus', segments: this._buildSegments(1, h2, this._values.modeCode, start, end) },
				{ name: '3. Adapter-Eingriff', segments: this._buildSegments(2, h3, live3, start, end) },
			];

			const totalPoints = h1.length + h2.length + h3.length;
			if (r && r.statusNote) {
				r.statusNote.textContent =
					totalPoints === 0 && !this._values.vd1 && !this._values.modeCode
						? 'Warte auf History-Daten...'
						: '';
			}

			this._renderTimeline();
		} finally {
			this._isFetching = false;
		}
	}

	_renderTimeline() {
		const r = this._refs;
		if (!r || !r.lane0 || !this._rangeEnd || this._rangeEnd <= this._rangeStart) {
			return;
		}

		const span = this._rangeEnd - this._rangeStart;
		const lanes = [r.lane0, r.lane1, r.lane2];
		const activeLabelsInTimeline = new Map();

		for (let t = 0; t < 3; t++) {
			const lane = lanes[t];
			if (!lane) {
				continue;
			}
			const laneWidth = lane.clientWidth || 600;
			while (lane.firstChild) {
				lane.removeChild(lane.firstChild);
			}

			const segs = this._tracks[t]?.segments || [];
			for (let s = 0; s < segs.length; s++) {
				const seg = segs[s];
				if (!activeLabelsInTimeline.has(seg.label)) {
					activeLabelsInTimeline.set(seg.label, seg.color);
				}

				const leftPct = Math.max(0, Math.min(100, ((seg.start - this._rangeStart) / span) * 100));
				const rightPct = Math.max(0, Math.min(100, ((seg.end - this._rangeStart) / span) * 100));
				const widthPct = Math.max(0, rightPct - leftPct);
				const pxWidth = (widthPct / 100) * laneWidth;

				const el = document.createElement('div');
				el.className = 'seg';
				el.style.left = `${leftPct.toFixed(2)}%`;
				el.style.width = `${widthPct.toFixed(2)}%`;
				el.style.backgroundColor = seg.color;
				el.dataset.trackIndex = String(t);
				el.dataset.segIndex = String(s);

				if (seg.color === '#090d16') {
					el.style.boxShadow = 'inset 0 0 0 1px rgba(255, 255, 255, 0.05)';
				}

				// Zentrierte weiße Beschriftung mit sauberem Ellipsis bei schmalen Balken
				if (pxWidth >= 22) {
					const spanText = document.createElement('span');
					spanText.className = 'seg-text';
					spanText.textContent = seg.label;
					el.appendChild(spanText);
				}

				lane.appendChild(el);
			}
		}

		// X-Achsen-Beschriftung im 10-Minuten-Takt (oder je nach gewähltem Zeitraum)
		if (r.axisLane) {
			while (r.axisLane.firstChild) {
				r.axisLane.removeChild(r.axisLane.firstChild);
			}

			const tfMeta = TIMEFRAMES.find(tf => tf.hours === this._hours) || TIMEFRAMES[1];
			const stepMs = tfMeta.stepMin * 60 * 1000;
			const firstTick = Math.ceil(this._rangeStart / stepMs) * stepMs;
			const laneW = r.lane0.clientWidth || 600;

			// Auf sehr schmalen Screens (<420px) bei 10-Min-Takt jeden zweiten auslassen
			const skipFactor = laneW < 420 && tfMeta.stepMin <= 10 ? 2 : 1;
			let tickIdx = 0;

			for (let ts = firstTick; ts <= this._rangeEnd; ts += stepMs) {
				const pct = ((ts - this._rangeStart) / span) * 100;
				if (pct < 1 || pct > 99) {
					tickIdx++;
					continue;
				}

				if (tickIdx % skipFactor === 0) {
					const tick = document.createElement('span');
					tick.className = 'axis-tick';
					tick.style.left = `${pct.toFixed(2)}%`;
					const d = new Date(ts);
					tick.textContent = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
					r.axisLane.appendChild(tick);
				}
				tickIdx++;
			}
		}

		// Farblegende unterhalb der Zeitachse
		if (r.legend) {
			while (r.legend.firstChild) {
				r.legend.removeChild(r.legend.firstChild);
			}

			const legendItems = new Map();
			// Basis-Legende immer vollständig anzeigen
			for (const item of CORE_LEGEND) {
				legendItems.set(item.label, item.color);
			}
			// Dynamische Einträge ergänzen (z. B. 2. Erzeuger, Kühlung etc.)
			for (const [lbl, col] of activeLabelsInTimeline.entries()) {
				if (lbl === 'AUS' || lbl === 'Leerlauf' || lbl === 'Leerlauf / Standard') {
					continue;
				}
				if (!legendItems.has(lbl)) {
					legendItems.set(lbl, col);
				}
			}

			for (const [label, color] of legendItems.entries()) {
				const item = document.createElement('span');
				item.className = 'leg-item';

				const swatch = document.createElement('span');
				swatch.className = 'leg-swatch';
				swatch.style.backgroundColor = color;
				if (color === '#090d16') {
					swatch.style.border = '1px solid rgba(255, 255, 255, 0.45)';
				}

				const txt = document.createElement('span');
				txt.textContent = label;

				item.appendChild(swatch);
				item.appendChild(txt);
				r.legend.appendChild(item);
			}
		}
	}

	_handleHover(ev) {
		const r = this._refs;
		if (!r || !r.tracksWrap || !r.tooltip || !r.crosshair || !r.lane0) {
			return;
		}

		const rect = r.tracksWrap.getBoundingClientRect();
		const laneRect = r.lane0.getBoundingClientRect();
		const mouseX = ev.clientX - laneRect.left;

		if (mouseX < 0 || mouseX > laneRect.width) {
			this._clearHover();
			return;
		}

		const span = this._rangeEnd - this._rangeStart;
		if (span <= 0) {
			return;
		}

		const hoverTs = this._rangeStart + (mouseX / laneRect.width) * span;

		// Crosshair positionieren
		const crossX = ev.clientX - rect.left;
		r.crosshair.style.left = `${crossX}px`;
		r.crosshair.style.display = 'block';

		// Finde das passende Segment
		let targetTrackIdx = 0;
		for (let t = 0; t < 3; t++) {
			const lane = r[`lane${t}`];
			if (lane) {
				const lr = lane.getBoundingClientRect();
				if (ev.clientY >= lr.top && ev.clientY <= lr.bottom) {
					targetTrackIdx = t;
					break;
				}
			}
		}

		const track = this._tracks[targetTrackIdx];
		if (!track || !track.segments) {
			this._clearHover();
			return;
		}

		let activeSeg = null;
		for (let i = 0; i < track.segments.length; i++) {
			const s = track.segments[i];
			if (hoverTs >= s.start && hoverTs <= s.end) {
				activeSeg = s;
				break;
			}
		}
		if (!activeSeg && track.segments.length > 0) {
			activeSeg = track.segments[track.segments.length - 1];
		}
		if (!activeSeg) {
			this._clearHover();
			return;
		}

		// Tooltip aufbauen
		r.tooltip.innerHTML = '';

		const rangeDiv = document.createElement('div');
		rangeDiv.className = 'tt-range';
		rangeDiv.textContent = this._fmtTimeRange(activeSeg.start, activeSeg.end);

		const rowTrack = document.createElement('div');
		rowTrack.className = 'tt-row';
		const kTrack = document.createElement('span');
		kTrack.className = 'tt-key';
		kTrack.textContent = 'Spur';
		const vTrack = document.createElement('span');
		vTrack.className = 'tt-val';
		vTrack.textContent = track.name;
		rowTrack.appendChild(kTrack);
		rowTrack.appendChild(vTrack);

		const rowStatus = document.createElement('div');
		rowStatus.className = 'tt-row';
		const kStatus = document.createElement('span');
		kStatus.className = 'tt-key';
		kStatus.textContent = 'Status';
		const vStatus = document.createElement('span');
		vStatus.className = 'tt-val';
		const dot = document.createElement('span');
		dot.className = 'tt-dot';
		dot.style.backgroundColor = activeSeg.color;
		if (activeSeg.color === '#090d16') {
			dot.style.border = '1px solid rgba(255, 255, 255, 0.45)';
		}
		vStatus.appendChild(dot);
		vStatus.appendChild(document.createTextNode(activeSeg.label));
		rowStatus.appendChild(kStatus);
		rowStatus.appendChild(vStatus);

		const rowDuration = document.createElement('div');
		rowDuration.className = 'tt-row';
		const kDuration = document.createElement('span');
		kDuration.className = 'tt-key';
		kDuration.textContent = 'Dauer';
		const vDuration = document.createElement('span');
		vDuration.className = 'tt-val';
		vDuration.textContent = this._fmtDuration(activeSeg.end - activeSeg.start);
		rowDuration.appendChild(kDuration);
		rowDuration.appendChild(vDuration);

		r.tooltip.appendChild(rangeDiv);
		r.tooltip.appendChild(rowTrack);
		r.tooltip.appendChild(rowStatus);
		r.tooltip.appendChild(rowDuration);

		// Tooltip positionieren
		r.tooltip.style.display = 'block';
		const ttWidth = r.tooltip.offsetWidth || 220;
		let left = crossX + 14;
		if (left + ttWidth > rect.width) {
			left = crossX - ttWidth - 14;
		}
		r.tooltip.style.left = `${Math.max(4, left)}px`;
		r.tooltip.style.top = '10px';
	}

	_clearHover() {
		const r = this._refs;
		if (!r) {
			return;
		}
		if (r.crosshair) {
			r.crosshair.style.display = 'none';
		}
		if (r.tooltip) {
			r.tooltip.style.display = 'none';
		}
	}

	_fmtTimeRange(start, end) {
		const d1 = new Date(start);
		const d2 = new Date(end);
		const pad = n => String(n).padStart(2, '0');
		const t1 = `${pad(d1.getHours())}:${pad(d1.getMinutes())}:${pad(d1.getSeconds())}`;
		const t2 = `${pad(d2.getHours())}:${pad(d2.getMinutes())}:${pad(d2.getSeconds())}`;
		const sameDay =
			d1.getDate() === d2.getDate() && d1.getMonth() === d2.getMonth() && d1.getFullYear() === d2.getFullYear();
		if (sameDay) {
			return `${t1} - ${t2} Uhr`;
		}
		return `${pad(d1.getDate())}.${pad(d1.getMonth() + 1)}. ${t1} - ${pad(d2.getDate())}.${pad(d2.getMonth() + 1)}. ${t2} Uhr`;
	}

	_fmtDuration(ms) {
		const totalSec = Math.max(0, Math.round(ms / 1000));
		const h = Math.floor(totalSec / 3600);
		const m = Math.floor((totalSec % 3600) / 60);
		const s = totalSec % 60;
		if (h > 0) {
			return m > 0 ? `${h}h ${m}m` : `${h}h`;
		}
		if (m > 0) {
			return s > 0 ? `${m}m ${s}s` : `${m}m`;
		}
		return `${s}s`;
	}
}

if (!customElements.get('luxtronik-cycle-timeline')) {
	customElements.define('luxtronik-cycle-timeline', LuxtronikCycleTimeline);
}

export { LuxtronikCycleTimeline };
