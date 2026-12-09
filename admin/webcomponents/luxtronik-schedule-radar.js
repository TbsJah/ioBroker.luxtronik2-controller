/**
 * <luxtronik-schedule-radar>
 * 24-Stunden-Zeitbalken für Heizung (Absenkung), Warmwasser (Sperrzeit) und Zirkulation (Freigabe)
 * mit wanderndem Jetzt-Marker für `@iobroker/web-components`.
 */
import { LuxtronikBaseCard } from './luxtronik-base.js';

const DAYS_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAYS_DE = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const TABLE_MODE_LABELS = { 0: 'Woche', 1: '5+2', 2: 'Tage' };

const TRACKS = [
	{
		id: 'hz',
		label: 'Heizung',
		kindLabel: 'Absenkung',
		inBlockText: 'Abgesenkt',
		outBlockText: 'Normal',
		color: '#f59e0b',
		inBlockCls: 'warn',
		outBlockCls: 'ok',
	},
	{
		id: 'ww',
		label: 'Warmwasser',
		kindLabel: 'Sperrzeit',
		inBlockText: 'Gesperrt',
		outBlockText: 'Freigegeben',
		color: '#ef4444',
		inBlockCls: 'bad',
		outBlockCls: 'ok',
	},
	{
		id: 'zip',
		label: 'Zirkulation',
		kindLabel: 'Freigabe',
		inBlockText: 'Freigegeben',
		outBlockText: 'Pausiert',
		color: '#3b82f6',
		inBlockCls: 'info',
		outBlockCls: 'muted',
	},
];

class LuxtronikScheduleRadar extends LuxtronikBaseCard {
	static get stateMap() {
		const map = {
			hz_sel: 'Settings.07_Tables.heatingOperationTimerTableSelected',
			ww_sel: 'Settings.07_Tables.hotWaterOperationTimerTableSelected',
			zip_sel: 'Settings.07_Tables.hotWaterCircPumpTimerTableSelected',
			hz_week: 'Information.11_Tables.Heating.heatingOperationTimerTableWeek',
			hz_monfri: 'Information.11_Tables.Heating.heatingOperationTimerTable52MonFri',
			hz_satsun: 'Information.11_Tables.Heating.heatingOperationTimerTable52SatSun',
			ww_week: 'Information.11_Tables.HotWater.hotWaterTableWeek',
			ww_monfri: 'Information.11_Tables.HotWater.hotWaterTable52MonFri',
			ww_satsun: 'Information.11_Tables.HotWater.hotWaterTable52SatSun',
			zip_week: 'Information.11_Tables.Circulation.hotWaterCircPumpTimerTableWeek',
			zip_monfri: 'Information.11_Tables.Circulation.hotWaterCircPumpTimerTable52MonFri',
			zip_satsun: 'Information.11_Tables.Circulation.hotWaterCircPumpTimerTable52SatSun',
		};
		for (const day of DAYS_EN) {
			map[`hz_${day}`] = `Information.11_Tables.Heating.heatingOperationTimerTableDay${day}`;
			map[`ww_${day}`] = `Information.11_Tables.HotWater.hotWaterTableDay${day}`;
			map[`zip_${day}`] = `Information.11_Tables.Circulation.hotWaterCircPumpTimerTableDay${day}`;
		}
		return map;
	}

	constructor() {
		super();
		this._clockTimer = null;
	}

	connectedCallback() {
		super.connectedCallback();
		if (!this._clockTimer) {
			this._clockTimer = globalThis.setInterval(() => {
				if (this._rendered && this._connected) {
					this._updateView();
				}
			}, 60000);
		}
	}

	disconnectedCallback() {
		if (this._clockTimer) {
			globalThis.clearInterval(this._clockTimer);
			this._clockTimer = null;
		}
		super.disconnectedCallback();
	}

	_toMinutes(val) {
		if (val === null || val === undefined || val === '' || typeof val === 'boolean') {
			return null;
		}
		if (typeof val === 'number') {
			if (!Number.isFinite(val)) {
				return null;
			}
			return val > 1440 ? Math.round(val / 60) : Math.round(val);
		}
		const s = String(val).trim();
		const m = s.match(/^(\d{1,2}):(\d{2})/);
		if (m) {
			return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
		}
		const num = this._toNum(s);
		if (num !== null) {
			return num > 1440 ? Math.round(num / 60) : Math.round(num);
		}
		return null;
	}

	_fmtMin(min) {
		const m = Math.max(0, Math.min(1440, Math.round(min)));
		const h = Math.floor(m / 60);
		const mm = m % 60;
		return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
	}

	_parseIntervals(raw) {
		if (!raw) {
			return [];
		}
		let data = raw;
		if (typeof raw === 'string') {
			const trimmed = raw.trim();
			if (!trimmed) {
				return [];
			}
			const parsed = this._parseJson(trimmed, null);
			if (parsed !== null) {
				data = parsed;
			} else {
				const pairs = [];
				const re = /(\d{1,2}:\d{2})\s*[-–]\s*(\d{1,2}:\d{2})/g;
				let match;
				while ((match = re.exec(trimmed)) !== null) {
					const s = this._toMinutes(match[1]);
					const e = this._toMinutes(match[2]);
					if (s !== null && e !== null && s !== e) {
						pairs.push([s, e]);
					}
				}
				return pairs;
			}
		}

		const rawPairs = [];
		const addPair = (a, b) => {
			const s = this._toMinutes(a);
			const e = this._toMinutes(b);
			if (s !== null && e !== null && s !== e) {
				rawPairs.push([s, e]);
			}
		};

		if (Array.isArray(data)) {
			if (data.length > 0 && data.every(x => typeof x === 'number')) {
				for (let i = 0; i + 1 < data.length; i += 2) {
					addPair(data[i], data[i + 1]);
				}
			} else {
				for (const entry of data) {
					if (Array.isArray(entry) && entry.length >= 2) {
						addPair(entry[0], entry[1]);
					} else if (typeof entry === 'string') {
						const m = entry.match(/(\d{1,2}:\d{2})\s*[-–]\s*(\d{1,2}:\d{2})/);
						if (m) {
							addPair(m[1], m[2]);
						}
					} else if (entry && typeof entry === 'object') {
						const s = entry.on ?? entry.start ?? entry.from ?? entry.von ?? entry.Start;
						const e = entry.off ?? entry.end ?? entry.to ?? entry.bis ?? entry.End ?? entry.Ende;
						addPair(s, e);
					}
				}
			}
		} else if (data && typeof data === 'object') {
			const keys = Object.keys(data);
			for (let i = 1; i <= 5; i++) {
				const sKey = keys.find(k => new RegExp(`(start|on|von).*${i}$`, 'i').test(k));
				const eKey = keys.find(k => new RegExp(`(end|ende|off|bis).*${i}$`, 'i').test(k));
				if (sKey && eKey) {
					addPair(data[sKey], data[eKey]);
				}
			}
		}

		return rawPairs;
	}

	_buildDaySegments(todayPairs, prevDayPairs) {
		const segments = [];
		const carryover = [];

		// 1. Überhängende Mitternachts-Zeitfenster des Vortags (z. B. 22:00–06:00 -> heute 00:00–06:00)
		for (const [s, e] of prevDayPairs) {
			if (s > e && e > 0) {
				segments.push([0, e]);
				carryover.push([0, e]);
			}
		}

		// 2. Zeitfenster des aktuellen Tages (über Mitternacht nur bis 24:00, Rest gehört zu morgen)
		for (const [s, e] of todayPairs) {
			if (s < e) {
				segments.push([s, e]);
			} else if (s > e) {
				segments.push([s, 1440]);
			}
		}

		return { segments, carryover };
	}

	_selectTableValue(prefix, now) {
		const mode = this._toNum(this._values[`${prefix}_sel`]) ?? 0;
		const dayIdx = now.getDay();
		const prevDayIdx = (dayIdx + 6) % 7;

		const readDayTable = idx => {
			if (mode === 1) {
				const isWeekend = idx === 0 || idx === 6;
				return this._values[isWeekend ? `${prefix}_satsun` : `${prefix}_monfri`];
			}
			if (mode === 2) {
				return this._values[`${prefix}_${DAYS_EN[idx]}`];
			}
			return this._values[`${prefix}_week`];
		};

		return {
			mode,
			raw: readDayTable(dayIdx),
			prevRaw: readDayTable(prevDayIdx),
		};
	}

	_renderBase() {
		const tracksHtml = TRACKS.map(
			t => `
				<div class="track-card">
					<div class="track-head">
						<div class="track-left">
							<span class="dot" style="background:${t.color}"></span>
							<span class="track-name">${t.label}</span>
							<span class="track-meta" data-ref="meta_${t.id}">–</span>
						</div>
						<span class="pill" data-ref="state_${t.id}">–</span>
					</div>
					<div class="bar-wrap">
						<div class="bar-blocks" data-ref="blocks_${t.id}"></div>
						<div class="now-line" data-ref="now_${t.id}"></div>
					</div>
					<div class="slots-text" data-ref="slots_${t.id}">Keine Zeitfenster hinterlegt</div>
				</div>
			`,
		).join('');

		const tpl = document.createElement('template');
		tpl.innerHTML = `
			<style>
				:host {
					--lux-surface: rgba(127, 127, 127, 0.11);
					--lux-border: rgba(127, 127, 127, 0.24);
					--lux-ok: #22c55e;
					--lux-warn: #f59e0b;
					--lux-bad: #ef4444;
					--lux-info: #3b82f6;
					display: block;
					width: 100%;
					height: 100%;
					box-sizing: border-box;
					font-family: inherit;
					color: inherit;
				}

				.card {
					width: 100%;
					height: 100%;
					box-sizing: border-box;
					display: flex;
					flex-direction: column;
					gap: 8px;
					padding: 12px;
					overflow: auto;
				}

				.header {
					display: flex;
					justify-content: space-between;
					align-items: center;
					gap: 8px;
				}

				.title { font-size: 0.98rem; font-weight: 600; }
				.clock { font-size: 0.78rem; font-weight: 600; opacity: 0.78; font-variant-numeric: tabular-nums; }

				.tracks {
					display: flex;
					flex-direction: column;
					gap: 8px;
					flex: 1;
				}

				.track-card {
					background: var(--lux-surface);
					border: 1px solid var(--lux-border);
					border-radius: 10px;
					padding: 8px 10px;
					display: flex;
					flex-direction: column;
					gap: 6px;
				}

				.track-head {
					display: flex;
					justify-content: space-between;
					align-items: center;
					gap: 8px;
				}

				.track-left { display: flex; align-items: center; gap: 6px; }
				.dot { width: 8px; height: 8px; border-radius: 50%; }
				.track-name { font-size: 0.82rem; font-weight: 600; }
				.track-meta { font-size: 0.72rem; opacity: 0.65; }

				.pill {
					padding: 1px 7px;
					border-radius: 999px;
					font-size: 0.7rem;
					font-weight: 600;
					background: var(--lux-surface);
					border: 1px solid var(--lux-border);
				}

				.pill.ok { color: var(--lux-ok); border-color: rgba(34, 197, 94, 0.4); background: rgba(34, 197, 94, 0.14); }
				.pill.warn { color: var(--lux-warn); border-color: rgba(245, 158, 11, 0.45); background: rgba(245, 158, 11, 0.14); }
				.pill.bad { color: var(--lux-bad); border-color: rgba(239, 68, 68, 0.45); background: rgba(239, 68, 68, 0.14); }
				.pill.info { color: var(--lux-info); border-color: rgba(59, 130, 246, 0.45); background: rgba(59, 130, 246, 0.14); }
				.pill.muted { opacity: 0.72; }

				.bar-wrap {
					position: relative;
					height: 14px;
					border-radius: 6px;
					background: rgba(127, 127, 127, 0.2);
					overflow: hidden;
				}

				.bar-blocks {
					position: absolute;
					inset: 0;
				}

				.block {
					position: absolute;
					top: 0;
					bottom: 0;
					border-radius: 3px;
					opacity: 0.82;
				}

				.now-line {
					position: absolute;
					top: -2px;
					bottom: -2px;
					width: 2px;
					background: #ffffff;
					box-shadow: 0 0 6px rgba(255, 255, 255, 0.9);
					z-index: 2;
				}

				.slots-text {
					font-size: 0.71rem;
					opacity: 0.72;
					font-variant-numeric: tabular-nums;
				}

				.axis {
					display: flex;
					justify-content: space-between;
					padding: 0 10px;
					font-size: 0.68rem;
					opacity: 0.6;
					font-variant-numeric: tabular-nums;
				}
			</style>

			<div class="card">
				<div class="header">
					<div class="title" data-ref="title">Zeitschaltprogramme (Heute)</div>
					<div class="clock" data-ref="clock">–</div>
				</div>

				<div class="tracks">${tracksHtml}</div>

				<div class="axis">
					<span>00:00</span><span>04:00</span><span>08:00</span><span>12:00</span><span>16:00</span><span>20:00</span><span>24:00</span>
				</div>
			</div>
		`;
		this.shadowRoot.appendChild(tpl.content.cloneNode(true));
	}

	_updateView() {
		const r = this._refs;
		if (!r.title) {
			return;
		}

		const now = new Date();
		const nowMin = now.getHours() * 60 + now.getMinutes();
		const nowPct = (nowMin / 1440) * 100;

		r.title.textContent = this._settings?.title || 'Zeitschaltprogramme (Heute)';
		if (r.clock) {
			r.clock.textContent = `${DAYS_DE[now.getDay()]} · ${this._fmtMin(nowMin)}`;
		}

		for (const t of TRACKS) {
			const { mode, raw, prevRaw } = this._selectTableValue(t.id, now);
			const modeName = TABLE_MODE_LABELS[mode] || 'Woche';

			const metaEl = r[`meta_${t.id}`];
			if (metaEl) {
				metaEl.textContent = `(${t.kindLabel} · ${modeName})`;
			}

			const pairs = this._parseIntervals(raw);
			const prevPairs = this._parseIntervals(prevRaw);
			const { segments, carryover } = this._buildDaySegments(pairs, prevPairs);
			const isInBlock = segments.some(([s, e]) => nowMin >= s && nowMin < e);

			const badge = r[`state_${t.id}`];
			if (badge) {
				badge.textContent = isInBlock ? t.inBlockText : t.outBlockText;
				badge.className = `pill ${isInBlock ? t.inBlockCls : t.outBlockCls}`;
			}

			const nowLine = r[`now_${t.id}`];
			if (nowLine) {
				nowLine.style.left = `${nowPct.toFixed(2)}%`;
			}

			const container = r[`blocks_${t.id}`];
			if (container) {
				const frag = document.createDocumentFragment();
				for (const [s, e] of segments) {
					const el = document.createElement('div');
					el.className = 'block';
					el.style.left = `${((s / 1440) * 100).toFixed(2)}%`;
					el.style.width = `${(((e - s) / 1440) * 100).toFixed(2)}%`;
					el.style.backgroundColor = t.color;
					el.title = `${t.kindLabel}: ${this._fmtMin(s)} – ${this._fmtMin(e)}`;
					frag.appendChild(el);
				}
				container.replaceChildren(frag);
			}

			const slotsEl = r[`slots_${t.id}`];
			if (slotsEl) {
				const labels = [
					...carryover.map(([, e]) => `00:00–${this._fmtMin(e)} (Vortag)`),
					...pairs.map(([s, e]) => `${this._fmtMin(s)}–${this._fmtMin(e)}`),
				];
				slotsEl.textContent =
					labels.length > 0 ? `${t.kindLabel}: ${labels.join(' · ')}` : `Keine ${t.kindLabel} aktiv`;
			}
		}
	}
}

if (!customElements.get('luxtronik-schedule-radar')) {
	customElements.define('luxtronik-schedule-radar', LuxtronikScheduleRadar);
}
