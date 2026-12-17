/**
 * <luxtronik-schedule-radar>
 * V2-24h-Zeitprogramm-Ansicht für Heizung (Absenkung), Warmwasser (Sperrzeit) und
 * Zirkulation (Zeitprogramm-Freigabe) mit Tagesnavigation, Vortagsüberhang,
 * Qualitätsprüfung (`q`/`ack`) und Anzeige des nächsten Programmwechsels.
 */
import { LUX_COLORS, LUX_DESIGN_STYLES, LuxtronikBaseCard, luxBadge, luxEsc, luxIcon } from './luxtronik-base.js';

const DAYS_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAYS_DE = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const DAY_BUTTONS = [
	{ jsDay: 1, short: 'Mo', full: 'Montag' },
	{ jsDay: 2, short: 'Di', full: 'Dienstag' },
	{ jsDay: 3, short: 'Mi', full: 'Mittwoch' },
	{ jsDay: 4, short: 'Do', full: 'Donnerstag' },
	{ jsDay: 5, short: 'Fr', full: 'Freitag' },
	{ jsDay: 6, short: 'Sa', full: 'Samstag' },
	{ jsDay: 0, short: 'So', full: 'Sonntag' },
];

const TABLE_MODE_LABELS = { 0: 'Woche', 1: '5+2', 2: 'Tage' };

const MODE_LABELS = {
	0: 'Heizen',
	1: 'Warmwasser',
	2: 'Schwimmbad / PV',
	3: 'EVU-Sperre',
	4: 'Abtauen',
	5: 'Bereit',
	6: '2. Erzeuger',
	7: 'Kühlen',
};

const TRACKS = [
	{
		id: 'hz',
		title: 'Heizung · Absenkung',
		kindLabel: 'Absenkung',
		inBlockText: 'Absenkung aktiv',
		outBlockText: 'Normalbetrieb (Plan)',
		inEventText: 'Heizungsabsenkung beginnt.',
		outEventText: 'Heizungsabsenkung endet.',
		color: LUX_COLORS.heat,
		inQuality: 'pending',
		outQuality: 'confirmed',
	},
	{
		id: 'ww',
		title: 'Warmwasser · Sperrzeit',
		kindLabel: 'Sperrzeit',
		inBlockText: 'Sperrzeit aktiv',
		outBlockText: 'Zeitprogramm freigegeben',
		inEventText: 'Warmwasser-Sperrzeit beginnt.',
		outEventText: 'Warmwasser-Zeitprogramm wird freigegeben.',
		color: LUX_COLORS.water,
		inQuality: 'error',
		outQuality: 'confirmed',
	},
	{
		id: 'zip',
		title: 'Zirkulation · Zeitprogramm-Freigabe',
		kindLabel: 'Zeitprogramm-Freigabe',
		inBlockText: 'Zeitprogramm freigegeben',
		outBlockText: 'Zeitprogramm pausiert',
		inEventText: 'Zirkulations-Zeitprogramm wird freigegeben.',
		outEventText: 'Zirkulations-Zeitprogramm wird pausiert.',
		color: '#30a585',
		inQuality: 'confirmed',
		outQuality: 'missing',
	},
];

class LuxtronikScheduleRadar extends LuxtronikBaseCard {
	static get defaultAccent() {
		return 'amber';
	}

	static get stateMap() {
		const map = {
			connected: 'info.connection',
			modeCode: 'Information.08_OperatingState.WP_BZ_akt',
			deviceTime: 'Information.12_SystemInfo.deviceTime',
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
		this._selectedDay = null;
		this._clockTimer = null;
		this._lastTrackSigs = {};
	}

	connectedCallback() {
		super.connectedCallback();
		if (this._clockTimer) {
			globalThis.clearInterval(this._clockTimer);
		}
		this._clockTimer = globalThis.setInterval(() => {
			if (this._rendered && this._connected) {
				this._scheduleUpdate();
			}
		}, 30000);
	}

	disconnectedCallback() {
		if (this._clockTimer) {
			globalThis.clearInterval(this._clockTimer);
			this._clockTimer = null;
		}
		super.disconnectedCallback();
	}

	/**
	 * Konvertiert eine Uhrzeit (`HH:MM`, Minuten `0..1440` oder Sekunden `0..86400`) strikt in Minuten.
	 * Ungültige Werte (z. B. `25:99`, negative Zahlen oder Textreste) liefern `null`.
	 *
	 * @param {unknown} val - Rohwert.
	 * @returns {number | null} Minuten im Bereich `0..1440` oder `null`.
	 */
	_toMinutes(val) {
		if (val === null || val === undefined || val === '' || typeof val === 'boolean') {
			return null;
		}
		if (typeof val === 'number') {
			if (!Number.isFinite(val) || val < 0 || val > 86400) {
				return null;
			}
			const mins = val > 1440 ? Math.round(val / 60) : Math.round(val);
			return mins >= 0 && mins <= 1440 ? mins : null;
		}
		const text = String(val).trim();
		const timeMatch = text.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
		if (timeMatch) {
			const h = parseInt(timeMatch[1], 10);
			const m = parseInt(timeMatch[2], 10);
			const sec = timeMatch[3] !== undefined ? parseInt(timeMatch[3], 10) : 0;
			if (h < 0 || h > 24 || m < 0 || m > 59 || sec < 0 || sec > 59) {
				return null;
			}
			if (h === 24 && (m !== 0 || sec !== 0)) {
				return null;
			}
			return h * 60 + m;
		}
		const num = this._toNum(text);
		if (num !== null && num >= 0 && num <= 86400) {
			const mins = num > 1440 ? Math.round(num / 60) : Math.round(num);
			return mins >= 0 && mins <= 1440 ? mins : null;
		}
		return null;
	}

	/**
	 * Formatiert eine Minutenzahl (`0..1440`) als `HH:MM`.
	 *
	 * @param {number} min - Minuten seit Mitternacht.
	 * @returns {string} Formatierte Uhrzeit.
	 */
	_fmtMin(min) {
		const clamped = Math.max(0, Math.min(1440, Math.round(min)));
		const h = Math.floor(clamped / 60);
		const m = clamped % 60;
		return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
	}

	/**
	 * Parst eine Zeittabelle und unterscheidet zwischen gültiger leerer Tabelle und Formatfehler.
	 *
	 * @param {unknown} raw - Rohwert des ioBroker-Tabellenstates.
	 * @returns {{ pairs: Array<[number, number]>, invalid: boolean }} Geparste Zeitpaare und Fehlerflag.
	 */
	_parseIntervals(raw) {
		if (raw === null || raw === undefined) {
			return { pairs: [], invalid: false };
		}

		let data = raw;
		if (typeof raw === 'string') {
			const trimmed = raw.trim();
			if (!trimmed || trimmed === '[]' || trimmed === '{}' || trimmed === '-' || trimmed === '\u2013') {
				return { pairs: [], invalid: false };
			}
			const parsed = this._parseJson(trimmed, null);
			if (parsed !== null) {
				data = parsed;
			} else {
				const pairs = [];
				const re = /(\d{1,2}:\d{2}(?::\d{2})?)\s*[-\u2013]\s*(\d{1,2}:\d{2}(?::\d{2})?)/g;
				let match;
				let foundAny = false;
				let invalidFound = false;
				while ((match = re.exec(trimmed)) !== null) {
					foundAny = true;
					const s = this._toMinutes(match[1]);
					const e = this._toMinutes(match[2]);
					if (s === null || e === null) {
						invalidFound = true;
					} else if (s !== e) {
						pairs.push([s, e]);
					}
				}
				return { pairs, invalid: !foundAny || invalidFound };
			}
		}

		const pairs = [];
		let invalid = false;

		const addPair = (a, b) => {
			if ((a === null || a === undefined || a === '') && (b === null || b === undefined || b === '')) {
				return;
			}
			const s = this._toMinutes(a);
			const e = this._toMinutes(b);
			if (s === null || e === null) {
				invalid = true;
				return;
			}
			if (s !== e) {
				pairs.push([s, e]);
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
						const trimmedEntry = entry.trim();
						if (!trimmedEntry) {
							continue;
						}
						const m = trimmedEntry.match(
							/^(\d{1,2}:\d{2}(?::\d{2})?)\s*[-\u2013]\s*(\d{1,2}:\d{2}(?::\d{2})?)$/,
						);
						if (m) {
							addPair(m[1], m[2]);
						} else {
							invalid = true;
						}
					} else if (entry && typeof entry === 'object') {
						const obj = /** @type {Record<string, unknown>} */ (entry);
						const s = obj.on ?? obj.start ?? obj.from ?? obj.von ?? obj.Start;
						const e = obj.off ?? obj.end ?? obj.to ?? obj.bis ?? obj.End ?? obj.Ende;
						addPair(s, e);
					} else if (entry !== null && entry !== undefined) {
						invalid = true;
					}
				}
			}
		} else if (data && typeof data === 'object') {
			const obj = /** @type {Record<string, unknown>} */ (data);
			const keys = Object.keys(obj);
			let matchedSlot = false;
			for (let i = 1; i <= 5; i++) {
				const sKey = keys.find(k => new RegExp(`(start|on|von).*${i}$`, 'i').test(k));
				const eKey = keys.find(k => new RegExp(`(end|ende|off|bis).*${i}$`, 'i').test(k));
				if (sKey && eKey) {
					matchedSlot = true;
					addPair(obj[sKey], obj[eKey]);
				}
			}
			if (keys.length > 0 && !matchedSlot) {
				invalid = true;
			}
		} else {
			invalid = true;
		}

		return { pairs, invalid: invalid && pairs.length === 0 };
	}

	/**
	 * Führt überlappende oder direkt angrenzende Zeitfenster zusammen.
	 *
	 * @param {Array<[number, number]>} rawSegments - Unsortierte Intervalle.
	 * @returns {Array<[number, number]>} Sortierte, zusammengeführte Intervalle.
	 */
	_mergeSegments(rawSegments) {
		const valid = rawSegments
			.filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e) && s >= 0 && e <= 1440 && e > s)
			.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
		if (valid.length === 0) {
			return [];
		}
		const merged = [[valid[0][0], valid[0][1]]];
		for (let i = 1; i < valid.length; i++) {
			const prev = merged[merged.length - 1];
			const cur = valid[i];
			if (cur[0] <= prev[1]) {
				prev[1] = Math.max(prev[1], cur[1]);
			} else {
				merged.push([cur[0], cur[1]]);
			}
		}
		return /** @type {Array<[number, number]>} */ (merged);
	}

	/**
	 * Erstellt die zusammengeführten Tagessegmente inkl. Mitternachtsüberhang des Vortags.
	 *
	 * @param {Array<[number, number]>} dayPairs - Zeitpaare des gewählten Tages.
	 * @param {Array<[number, number]>} prevDayPairs - Zeitpaare des Vortags.
	 * @returns {{ segments: Array<[number, number]>, carryover: Array<[number, number]> }} Tagessegmente.
	 */
	_buildDaySegments(dayPairs, prevDayPairs) {
		const rawSegments = [];
		const carryover = [];

		for (const [s, e] of prevDayPairs) {
			if (s > e && e > 0) {
				rawSegments.push([0, e]);
				carryover.push([0, e]);
			}
		}

		for (const [s, e] of dayPairs) {
			if (s < e) {
				rawSegments.push([s, e]);
			} else if (s > e) {
				rawSegments.push([s, 1440]);
			}
		}

		return {
			segments: this._mergeSegments(rawSegments),
			carryover: this._mergeSegments(carryover),
		};
	}

	/**
	 * Liest Tabellenmodus, Tages- und Vortags-State inkl. Qualitäts-Metadaten (`q`/`ack`).
	 *
	 * @param {string} trackId - Spur-ID (`hz`, `ww`, `zip`).
	 * @param {number} dayIdx - Wochentag (`0=So .. 6=Sa`).
	 * @returns {{
	 *   mode: number,
	 *   quality: string,
	 *   raw: unknown,
	 *   prevRaw: unknown
	 * }} Tabellen-Kontext.
	 */
	_selectTableContext(trackId, dayIdx) {
		const selMeta = this._getStateMeta(`${trackId}_sel`, { staleAfterSec: 0 });
		const modeNum = !selMeta.isError && !selMeta.isMissing ? this._toNum(selMeta.confirmedVal) : null;
		const mode = modeNum !== null && (modeNum === 0 || modeNum === 1 || modeNum === 2) ? modeNum : 0;
		const prevDayIdx = (dayIdx + 6) % 7;

		const keyForDay = idx => {
			if (mode === 1) {
				const isWeekend = idx === 0 || idx === 6;
				return isWeekend ? `${trackId}_satsun` : `${trackId}_monfri`;
			}
			if (mode === 2) {
				return `${trackId}_${DAYS_EN[idx]}`;
			}
			return `${trackId}_week`;
		};

		const dayMeta = this._getStateMeta(keyForDay(dayIdx), { staleAfterSec: 0 });
		const prevMeta = this._getStateMeta(keyForDay(prevDayIdx), { staleAfterSec: 0 });

		let quality = 'confirmed';
		if (selMeta.isError || dayMeta.isError) {
			quality = 'error';
		} else if (dayMeta.isMissing) {
			quality = 'missing';
		} else if (selMeta.isPending || dayMeta.isPending) {
			quality = 'pending';
		}

		return {
			mode,
			quality,
			raw: dayMeta.isPending ? dayMeta.requestedVal : dayMeta.confirmedVal,
			prevRaw: prevMeta.isError || prevMeta.isMissing ? null : prevMeta.confirmedVal,
		};
	}

	/**
	 * Berechnet den nächsten anstehenden Programmwechsel heute über alle gültigen Spuren.
	 *
	 * @param {Array<{ track: typeof TRACKS[number], segments: Array<[number, number]>, valid: boolean }>} evaluated - Ausgewertete Spuren.
	 * @param {number} nowMin - Aktuelle Minute des Tages.
	 * @returns {{ timeMin: number, events: string[] } | null} Nächster Wechsel oder null.
	 */
	_findNextSwitch(evaluated, nowMin) {
		let bestTime = Infinity;
		let events = [];

		for (const item of evaluated) {
			if (!item.valid) {
				continue;
			}
			for (const [s, e] of item.segments) {
				if (s > nowMin) {
					if (s < bestTime) {
						bestTime = s;
						events = [item.track.inEventText];
					} else if (s === bestTime) {
						events.push(item.track.inEventText);
					}
				}
				if (e > nowMin && e < 1440) {
					if (e < bestTime) {
						bestTime = e;
						events = [item.track.outEventText];
					} else if (e === bestTime) {
						events.push(item.track.outEventText);
					}
				}
			}
		}

		return Number.isFinite(bestTime) ? { timeMin: bestTime, events } : null;
	}

	_renderBase() {
		const dayButtonsHtml = DAY_BUTTONS.map(
			d =>
				`<button type="button" data-day="${d.jsDay}" aria-pressed="false" title="${d.full}">${d.short}</button>`,
		).join('');

		const tracksHtml = TRACKS.map(
			t => `
				<div class="sch-row">
					<div class="lux-split sch-row-head">
						<div class="sch-row-title">
							<h3>${luxEsc(t.title)}</h3>
							<span class="lux-tiny lux-muted" data-ref="meta_${t.id}"></span>
						</div>
						<span data-ref="badge_${t.id}">${luxBadge('missing', 'Keine Daten')}</span>
					</div>
					<div class="sch-track" role="img" aria-label="${luxEsc(t.title)}" data-ref="track_${t.id}">
						<div class="sch-blocks" data-ref="blocks_${t.id}"></div>
						<span class="sch-now hidden" data-ref="now_${t.id}"></span>
					</div>
					<p class="lux-sub sch-slots" data-ref="slots_${t.id}">Keine Tabelle geladen</p>
				</div>
			`,
		).join('');

		const tpl = document.createElement('template');
		tpl.innerHTML = `
			<style>
				${LUX_DESIGN_STYLES}

				.sch-days {
					display: grid;
					grid-template-columns: repeat(7, minmax(0, 1fr));
					width: 100%;
				}
				.sch-days button {
					padding: 6px 4px;
					text-align: center;
					position: relative;
				}
				.sch-days button.is-today::after {
					content: '';
					position: absolute;
					bottom: 2px;
					left: 50%;
					width: 4px;
					height: 4px;
					border-radius: 50%;
					background: var(--lux-accent);
					transform: translateX(-50%);
				}

				.sch-row {
					margin-top: 15px;
				}
				.sch-row-head {
					margin-bottom: 7px;
				}
				.sch-row-title {
					display: flex;
					align-items: baseline;
					gap: 6px;
					flex-wrap: wrap;
					min-width: 0;
				}
				.sch-row h3 {
					margin: 0;
					font-size: 12.5px;
					font-weight: 700;
				}

				.sch-track {
					position: relative;
					height: 15px;
					border-radius: 6px;
					background: var(--lux-soft);
					overflow: hidden;
					border: 1px solid var(--lux-line);
				}
				.sch-blocks {
					position: absolute;
					inset: 0;
				}
				.sch-interval {
					position: absolute;
					top: 0;
					bottom: 0;
					border-radius: 4px;
					opacity: 0.9;
				}
				.sch-now {
					position: absolute;
					top: 0;
					bottom: 0;
					width: 2px;
					background: var(--lux-text);
					z-index: 2;
				}

				.sch-slots {
					margin-top: 5px;
					font-size: 11px;
					font-variant-numeric: tabular-nums;
				}

				.sch-axis {
					margin-top: 16px;
				}

				@container (max-width: 340px) {
					.sch-days button {
						font-size: 10.5px;
						padding: 5px 2px;
					}
					.sch-row h3 {
						font-size: 12px;
					}
				}
			</style>

			<article class="lux-card">
				<header class="lux-header">
					<div class="lux-symbol">${luxIcon('clock')}</div>
					<div class="lux-head">
						<h2 data-ref="title">Zeitprogramme</h2>
						<p class="lux-sub" data-ref="subtitle">Die Freigabe eines Programms ist kein Aktorstatus</p>
					</div>
					<div class="lux-head-right" data-ref="headerRight"></div>
				</header>

				<div class="lux-segments sch-days" role="group" aria-label="Wochentag auswählen" data-ref="dayGroup">
					${dayButtonsHtml}
				</div>

				<div>${tracksHtml}</div>

				<div class="lux-scale sch-axis">
					<span>00:00</span>
					<span>06:00</span>
					<span>12:00</span>
					<span>18:00</span>
					<span>24:00</span>
				</div>

				<div class="lux-note" data-ref="nextNote">Warte auf Zeittabellen …</div>

				<p class="lux-sub hidden" data-ref="offlineHint" style="margin-top:8px">
					Gespeichertes Zeitprogramm. Keine Aussage zur aktuellen Gerätefreigabe.
				</p>

				<footer class="lux-footer">
					<span data-ref="footerMode">Betriebsmodus: \u2013</span>
					<span data-ref="footerClock">\u2013</span>
				</footer>
			</article>
		`;
		this.shadowRoot.appendChild(tpl.content.cloneNode(true));
	}

	_collectRefs() {
		super._collectRefs();
		const r = this._refs;
		if (r.dayGroup) {
			r.dayGroup.addEventListener('click', ev => {
				const btn = ev.target?.closest?.('button[data-day]');
				if (!btn) {
					return;
				}
				const clickedDay = parseInt(btn.dataset.day, 10);
				if (!Number.isFinite(clickedDay) || clickedDay < 0 || clickedDay > 6) {
					return;
				}
				const today = new Date().getDay();
				this._selectedDay = clickedDay === today ? null : clickedDay;
				this._scheduleUpdate();
			});
		}
	}

	_updateView() {
		const r = this._refs;
		if (!r?.title) {
			return;
		}

		const cfg = this._settings || {};
		const prefix = this._getInstancePrefix();

		r.title.textContent = String(cfg.title || 'Zeitprogramme');

		const now = new Date();
		const todayIdx = now.getDay();
		const activeDayIdx = this._selectedDay === null ? todayIdx : this._selectedDay;
		const isToday = activeDayIdx === todayIdx;
		const nowMin = now.getHours() * 60 + now.getMinutes();
		const nowPct = (nowMin / 1440) * 100;

		const connState = this._getBoolTriState('connected', { staleAfterSec: 0 });
		const isOffline = !prefix || !this._socket || connState === false;

		if (r.subtitle) {
			r.subtitle.textContent = !prefix
				? 'Bitte Adapter-Instanz in den Einstellungen wählen'
				: 'Die Freigabe eines Programms ist kein Aktorstatus';
		}

		if (r.headerRight) {
			const badges = [];
			if (connState === false) {
				badges.push(luxBadge('missing', 'Offline'));
			}
			if (this._editMode) {
				badges.push(luxBadge('info', 'Bearbeitung'));
			}
			r.headerRight.innerHTML = badges.join('');
		}

		if (r.dayGroup) {
			r.dayGroup.querySelectorAll('button[data-day]').forEach(btn => {
				const d = parseInt(btn.dataset.day, 10);
				btn.setAttribute('aria-pressed', String(d === activeDayIdx));
				btn.classList.toggle('is-today', d === todayIdx);
			});
		}

		const evaluated = [];

		for (const track of TRACKS) {
			const ctx = this._selectTableContext(track.id, activeDayIdx);
			const parsedDay =
				ctx.quality === 'missing' || ctx.quality === 'error'
					? { pairs: [], invalid: false }
					: this._parseIntervals(ctx.raw);
			const parsedPrev =
				ctx.prevRaw !== null && ctx.prevRaw !== undefined
					? this._parseIntervals(ctx.prevRaw)
					: { pairs: [], invalid: false };

			const hasValidTable =
				Boolean(prefix && this._socket) &&
				ctx.quality !== 'missing' &&
				ctx.quality !== 'error' &&
				!parsedDay.invalid;

			const { segments, carryover } = hasValidTable
				? this._buildDaySegments(parsedDay.pairs, parsedPrev.pairs)
				: { segments: [], carryover: [] };

			const isInBlock = hasValidTable && isToday && segments.some(([s, e]) => nowMin >= s && nowMin < e);
			evaluated.push({ track, segments, valid: hasValidTable && ctx.quality === 'confirmed' });

			const metaEl = r[`meta_${track.id}`];
			if (metaEl) {
				metaEl.textContent = hasValidTable ? `(${TABLE_MODE_LABELS[ctx.mode] || 'Woche'})` : '';
			}

			const badgeEl = r[`badge_${track.id}`];
			if (badgeEl) {
				if (!prefix || !this._socket || ctx.quality === 'missing') {
					badgeEl.innerHTML = luxBadge('missing', 'Keine Tabelle');
				} else if (ctx.quality === 'error' || parsedDay.invalid) {
					badgeEl.innerHTML = luxBadge('error', parsedDay.invalid ? 'Formatfehler' : 'Fehlerhaft');
				} else if (ctx.quality === 'pending') {
					badgeEl.innerHTML = luxBadge('pending', 'Unbestätigt');
				} else if (!isToday) {
					badgeEl.innerHTML = luxBadge(
						'info',
						`${segments.length} ${segments.length === 1 ? 'Fenster' : 'Fenster'}`,
					);
				} else {
					badgeEl.innerHTML = luxBadge(
						isInBlock ? track.inQuality : track.outQuality,
						isInBlock ? track.inBlockText : track.outBlockText,
					);
				}
			}

			const nowLine = r[`now_${track.id}`];
			if (nowLine) {
				nowLine.classList.toggle('hidden', !isToday);
				if (isToday) {
					nowLine.style.left = `${nowPct.toFixed(2)}%`;
				}
			}

			const sig = JSON.stringify({
				hasValidTable,
				segments,
				day: activeDayIdx,
				mode: ctx.mode,
				quality: ctx.quality,
			});

			if (this._lastTrackSigs[track.id] !== sig) {
				this._lastTrackSigs[track.id] = sig;

				const blocksEl = r[`blocks_${track.id}`];
				if (blocksEl) {
					const frag = document.createDocumentFragment();
					for (const [s, e] of segments) {
						const el = document.createElement('span');
						el.className = 'sch-interval';
						el.style.left = `${((s / 1440) * 100).toFixed(2)}%`;
						el.style.width = `${(((e - s) / 1440) * 100).toFixed(2)}%`;
						el.style.backgroundColor = track.color;
						el.title = `${track.kindLabel}: ${this._fmtMin(s)}\u2013${this._fmtMin(e)}`;
						frag.appendChild(el);
					}
					blocksEl.replaceChildren(frag);
				}

				const slotsEl = r[`slots_${track.id}`];
				if (slotsEl) {
					if (!prefix || !this._socket || ctx.quality === 'missing') {
						slotsEl.textContent = 'Keine Zeittabelle empfangen';
					} else if (ctx.quality === 'error' || parsedDay.invalid) {
						slotsEl.textContent = parsedDay.invalid
							? 'Ungültiges Tabellenformat – Zeitfenster nicht darstellbar'
							: 'Tabellendaten fehlerhaft (Qualitätsflag)';
					} else {
						const labels = [
							...carryover.map(([, e]) => `00:00\u2013${this._fmtMin(e)} (Vortag)`),
							...parsedDay.pairs.map(([s, e]) => `${this._fmtMin(s)}\u2013${this._fmtMin(e)}`),
						];
						const prefixTxt = ctx.quality === 'pending' ? 'Unbestätigt: ' : '';
						slotsEl.textContent =
							labels.length > 0
								? `${prefixTxt}${labels.join(' · ')}`
								: `${prefixTxt}Kein Zeitfenster hinterlegt`;
					}
				}
			}
		}

		// Hinweisbox (nächster Wechsel oder Tageshinweis)
		if (r.nextNote) {
			const anyValid = evaluated.some(e => e.valid);
			if (!prefix || !this._socket) {
				r.nextNote.className = 'lux-note warn';
				r.nextNote.textContent = 'Bitte eine aktive Adapter-Instanz auswählen, um Zeittabellen zu laden.';
			} else if (!anyValid) {
				r.nextNote.className = 'lux-note warn';
				r.nextNote.textContent =
					'Keine bestätigten Zeittabellen vorhanden. Fehlende oder unbestätigte Tabellen werden nicht als gültige Freigabe gewertet.';
			} else if (!isToday) {
				r.nextNote.className = 'lux-note';
				r.nextNote.textContent = `Ansicht für ${DAYS_DE[activeDayIdx]}. Der Jetzt-Marker und der nächste Wechsel werden für den heutigen Tag (${DAYS_DE[todayIdx]}) angezeigt.`;
			} else {
				const nextSwitch = this._findNextSwitch(evaluated, nowMin);
				r.nextNote.className = 'lux-note';
				if (nextSwitch) {
					r.nextNote.innerHTML = `<strong>Nächster Wechsel: ${luxEsc(this._fmtMin(nextSwitch.timeMin))}.</strong> ${luxEsc(nextSwitch.events.join(' '))}`;
				} else {
					r.nextNote.textContent = 'Heute steht kein weiterer programmierter Zeitwechsel mehr an.';
				}
			}
		}

		if (r.offlineHint) {
			r.offlineHint.classList.toggle('hidden', !isOffline || !prefix);
		}

		// Fußzeile: separater Anlagen-Betriebsmodus & Uhrzeit
		const modeCode = isOffline ? null : this._getConfirmedNum('modeCode', { staleAfterSec: 0 });
		const modeLabel = modeCode !== null && MODE_LABELS[modeCode] ? MODE_LABELS[modeCode] : '\u2013';
		if (r.footerMode) {
			r.footerMode.textContent = isOffline ? 'Betriebsmodus: Offline' : `Betriebsmodus: ${modeLabel}`;
		}
		if (r.footerClock) {
			const devTimeRaw = isOffline
				? ''
				: String(this._getStateMeta('deviceTime', { staleAfterSec: 0 }).confirmedVal || '').trim();
			const devClockMatch = devTimeRaw.match(/(\d{1,2}:\d{2})/);
			const devSuffix =
				devClockMatch && devClockMatch[1] !== this._fmtMin(nowMin) ? ` · WP ${devClockMatch[1]}` : '';
			r.footerClock.textContent = `${DAYS_DE[todayIdx]} · ${this._fmtMin(nowMin)}${devSuffix}`;
		}
	}
}

if (!customElements.get('luxtronik-schedule-radar')) {
	customElements.define('luxtronik-schedule-radar', LuxtronikScheduleRadar);
}
