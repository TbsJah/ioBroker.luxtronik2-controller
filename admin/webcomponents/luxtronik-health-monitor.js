/**
 * <luxtronik-health-monitor>
 * V2-Verdichter-, Takt- & Sperrzeit-Übersicht für `@iobroker/web-components`.
 * Trennt Lebenszeitdurchschnitt von aktueller Taktqualität (24 h / 7 T aus History),
 * wertet Verdichter-/Heizstab-/Abtaustatus dreiwertig aus (W03/W06), berücksichtigt
 * Counter-Resets, zeigt Sperr-Timer mit Grund sowie letzte Takt-/Pumpenkorrekturen.
 */
import {
	LUX_COLORS,
	LUX_DESIGN_STYLES,
	LuxtronikBaseCard,
	luxAgeText,
	luxBadge,
	luxFmt,
	luxIcon,
} from './luxtronik-base.js';

const ARC_LEN = Math.PI * 66;
const SHORT_CYCLE_MIN = 15;
const HISTORY_LIMIT = 2000;

const TIMER_DEFS = [
	{ key: 'timerDelay', label: 'Einschaltverzögerung', reason: 'Regler-Anlaufpause', color: LUX_COLORS.water },
	{ key: 'timerVdStand', label: 'VD-Stillstandszeit', reason: 'Mindestpause Verdichter', color: LUX_COLORS.heat },
	{ key: 'timerLockOff', label: 'Sperrzeit AUS', reason: 'Schaltspiel-Schutz', color: LUX_COLORS.bad },
	{ key: 'timerLockOn', label: 'Sperrzeit EIN', reason: 'Mindestlaufzeit', color: LUX_COLORS.amber },
	{ key: 'timerDhwBlock', label: 'WW-Sperr-Timer', reason: 'Warmwasser-Pause', color: LUX_COLORS.override },
	{ key: 'timerDefrost', label: 'Abtau-Timer', reason: 'Abtau-Intervall', color: LUX_COLORS.defrost },
];

class LuxtronikHealthMonitor extends LuxtronikBaseCard {
	static get defaultAccent() {
		return 'amber';
	}

	static get stateMap() {
		return {
			connected: 'info.connection',
			lastUpdate: 'info.lastUpdate',
			hoursVd1: 'Information.05_OperatingHours.hours_compressor1',
			startsVd1: 'Information.05_OperatingHours.starts_compressor1',
			hoursHeating: 'Information.05_OperatingHours.hours_heating',
			hoursWw: 'Information.05_OperatingHours.hours_warmwater',
			hoursZwe1: 'Information.05_OperatingHours.hours_2nd_heat_source1',
			vd1: 'Information.03_Outputs.VD1out',
			zw1: 'Information.03_Outputs.ZW1out',
			modeCode: 'Information.08_OperatingState.WP_BZ_akt',
			overrideState: 'Information.08_OperatingState.adapter_override_state',
			decisionLogJson: 'Information.08_OperatingState.decision_log_json',
			timeWpOn: 'Information.04_Timers.Time_WPein_akt',
			timerDelay: 'Information.04_Timers.Timer_EinschVerz',
			timerVdStand: 'Information.04_Timers.Time_VDStd_akt',
			timerLockOff: 'Information.04_Timers.Time_SSPAUS_akt',
			timerLockOn: 'Information.04_Timers.Time_SSPEIN_akt',
			timerDhwBlock: 'Information.04_Timers.Time_SBW_akt',
			timerDefrost: 'Information.04_Timers.Time_AbtIn',
			writesToday: 'Information.12_SystemInfo.write_cycles_today',
			writesTotal: 'Information.12_SystemInfo.write_cycles_total',
		};
	}

	constructor() {
		super();
		this._periodHours = 24;
		this._fetchSeq = 0;
		this._lastHistKey = '';
		this._cachedHistoryPrefix = '';
		this._cachedHistoryInstance = null;
		this._recentStats = {
			status: 'idle',
			starts: null,
			medianMin: null,
			shortPct: null,
			defrosts: null,
			cycleCount: 0,
			truncated: false,
		};
		this._prevCounters = { hours: null, starts: null };
		this._counterResetDetected = false;
		this._refreshTimer = null;
		this._freshnessTimer = null;
	}

	set socket(value) {
		if (this.socket !== value) {
			this._fetchSeq++;
			this._lastHistKey = '';
			this._cachedHistoryPrefix = '';
			this._cachedHistoryInstance = null;
		}
		super.socket = value;
		if (this._connected && this._rendered) {
			this._scheduleUpdate();
		}
	}

	get socket() {
		return super.socket;
	}

	set settings(value) {
		const prevPrefix = this._getInstancePrefix();
		super.settings = value;
		if (prevPrefix !== this._getInstancePrefix()) {
			this._prevCounters = { hours: null, starts: null };
			this._counterResetDetected = false;
			this._lastHistKey = '';
		}
	}

	get settings() {
		return super.settings;
	}

	connectedCallback() {
		super.connectedCallback();
		if (this._refreshTimer) {
			globalThis.clearInterval(this._refreshTimer);
		}
		this._refreshTimer = globalThis.setInterval(() => {
			if (this._connected) {
				void this._fetchRecentCycleStats(true);
			}
		}, 120000);

		if (this._freshnessTimer) {
			globalThis.clearInterval(this._freshnessTimer);
		}
		this._freshnessTimer = globalThis.setInterval(() => {
			if (this._connected && this._rendered) {
				this._scheduleUpdate();
			}
		}, 15000);
	}

	disconnectedCallback() {
		this._fetchSeq++;
		if (this._refreshTimer) {
			globalThis.clearInterval(this._refreshTimer);
			this._refreshTimer = null;
		}
		if (this._freshnessTimer) {
			globalThis.clearInterval(this._freshnessTimer);
			this._freshnessTimer = null;
		}
		super.disconnectedCallback();
	}

	_parseTsMs(raw) {
		if (raw === null || raw === undefined || raw === '') {
			return null;
		}
		if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
			return raw < 1e12 ? raw * 1000 : raw;
		}
		const text = String(raw).trim();
		if (/^\d+$/.test(text)) {
			const n = Number(text);
			return Number.isFinite(n) && n > 0 ? (n < 1e12 ? n * 1000 : n) : null;
		}
		const parsed = Date.parse(text);
		return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
	}

	_parseDurationSec(val) {
		if (val === null || val === undefined || val === '') {
			return 0;
		}
		if (typeof val === 'number') {
			return Number.isFinite(val) ? Math.max(0, val) : 0;
		}
		const s = String(val).trim();
		const parts = s.split(':').map(p => parseInt(p, 10));
		if (parts.some(n => Number.isNaN(n))) {
			return 0;
		}
		if (parts.length === 3) {
			return parts[0] * 3600 + parts[1] * 60 + parts[2];
		}
		if (parts.length === 2) {
			return parts[0] * 60 + parts[1];
		}
		return 0;
	}

	async _queryHistoryRaw(stateId, start, end, historyInstance, activeSocket) {
		if (!activeSocket || typeof activeSocket.getHistory !== 'function') {
			return { points: [], truncated: false };
		}
		const opts = {
			start,
			end,
			aggregate: 'onchange',
			limit: HISTORY_LIMIT,
			from: false,
			ack: false,
			q: true,
		};
		if (historyInstance) {
			opts.instance = historyInstance;
		}
		try {
			const res = await activeSocket.getHistory(stateId, opts);
			if (this._socket !== activeSocket) {
				return { points: [], truncated: false };
			}
			const list = Array.isArray(res) ? res : Array.isArray(res?.result) ? res.result : [];
			const cleaned = list
				.filter(p => p && typeof p.ts === 'number' && Number.isFinite(p.ts))
				.sort((a, b) => a.ts - b.ts)
				.map(p => {
					const q = typeof p.q === 'number' && Number.isFinite(p.q) ? p.q : 0;
					const bad = p.val === null || p.val === undefined || q >= 0x40;
					return { ts: p.ts, val: bad ? null : p.val, bad };
				});
			return { points: cleaned, truncated: list.length >= HISTORY_LIMIT };
		} catch {
			return { points: [], truncated: false };
		}
	}

	/**
	 * Lädt aktuelle Taktkennzahlen (Starts, Median-Taktlänge, Kurztakt-Anteil, Abtauungen)
	 * für 24 h oder 7 Tage ohne Rückwärts-Extrapolation aus der History.
	 *
	 * @param {boolean} [force] - Erzwingt Neuladen.
	 */
	async _fetchRecentCycleStats(force = false) {
		const prefix = this._getInstancePrefix();
		const activeSocket = this._socket;
		if (!prefix || !activeSocket || !this._connected) {
			return;
		}

		const histSetting = String(this._settings?.historyInstance || '').trim();
		const histKey = `${prefix}|${histSetting}|${this._periodHours}`;
		if (!force && histKey === this._lastHistKey) {
			return;
		}
		this._lastHistKey = histKey;

		const seq = ++this._fetchSeq;
		const end = Date.now();
		const start = end - this._periodHours * 3600 * 1000;

		let historyInstance = histSetting;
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

		const [vdRes, modeRes] = await Promise.all([
			this._queryHistoryRaw(`${prefix}.Information.03_Outputs.VD1out`, start, end, historyInstance, activeSocket),
			this._queryHistoryRaw(
				`${prefix}.Information.08_OperatingState.WP_BZ_akt`,
				start,
				end,
				historyInstance,
				activeSocket,
			),
		]);

		if (
			!this._connected ||
			seq !== this._fetchSeq ||
			this._socket !== activeSocket ||
			this._getInstancePrefix() !== prefix
		) {
			return;
		}

		if (vdRes.points.length === 0 && modeRes.points.length === 0) {
			this._recentStats = {
				status: 'empty',
				starts: null,
				medianMin: null,
				shortPct: null,
				defrosts: null,
				cycleCount: 0,
				truncated: false,
			};
			this._scheduleUpdate();
			return;
		}

		// Verdichter-Starts und abgeschlossene/laufende Taktlängen im Fenster berechnen
		let starts = 0;
		const durationsMin = [];
		let prevOn = null;
		let cycleStartTs = null;

		for (const pt of vdRes.points) {
			if (pt.bad) {
				prevOn = null;
				cycleStartTs = null;
				continue;
			}
			const on = this._toTriBool(pt.val);
			if (on === null) {
				continue;
			}
			if (on === true && prevOn !== true) {
				if (pt.ts >= start && pt.ts <= end) {
					starts++;
				}
				cycleStartTs = Math.max(pt.ts, start);
			} else if (on === false && prevOn === true && cycleStartTs !== null) {
				const durMin = (Math.min(pt.ts, end) - cycleStartTs) / 60000;
				if (durMin >= 0.5) {
					durationsMin.push(durMin);
				}
				cycleStartTs = null;
			}
			prevOn = on;
		}

		if (prevOn === true && cycleStartTs !== null) {
			const durMin = (end - cycleStartTs) / 60000;
			if (durMin >= 0.5) {
				durationsMin.push(durMin);
			}
		}

		durationsMin.sort((a, b) => a - b);
		const medianMin =
			durationsMin.length > 0
				? durationsMin.length % 2 === 1
					? durationsMin[(durationsMin.length - 1) >> 1]
					: (durationsMin[durationsMin.length / 2 - 1] + durationsMin[durationsMin.length / 2]) / 2
				: null;
		const shortCount = durationsMin.filter(d => d < SHORT_CYCLE_MIN).length;
		const shortPct = durationsMin.length > 0 ? Math.round((shortCount / durationsMin.length) * 100) : null;

		// Abtauungen über Modus 4 zählen
		let defrosts = 0;
		let prevDefrost = false;
		for (const pt of modeRes.points) {
			if (pt.bad) {
				prevDefrost = false;
				continue;
			}
			const m = this._toNum(pt.val);
			const isDef = m === 4;
			if (isDef && !prevDefrost && pt.ts >= start && pt.ts <= end) {
				defrosts++;
			}
			prevDefrost = isDef;
		}

		this._recentStats = {
			status: 'ok',
			starts: vdRes.points.length > 0 ? starts : null,
			medianMin,
			shortPct,
			defrosts: modeRes.points.length > 0 ? defrosts : null,
			cycleCount: durationsMin.length,
			truncated: vdRes.truncated || modeRes.truncated,
		};
		this._scheduleUpdate();
	}

	/**
	 * Extrahiert die letzte Takt-/Pumpenoptimierungs-Korrektur aus dem Entscheidungsprotokoll.
	 *
	 * @returns {string} Kurzbeschreibung oder leerer String.
	 */
	_findLastOptimizationNote() {
		const meta = this._getStateMeta('decisionLogJson', { staleAfterSec: 0 });
		if (meta.isMissing || meta.isError) {
			return '';
		}
		const parsed = this._parseJson(meta.confirmedVal, []);
		if (!Array.isArray(parsed)) {
			return '';
		}
		const match = parsed.find(item => {
			if (!item || typeof item !== 'object') {
				return false;
			}
			const txt = `${String(item.rule || '')} ${String(item.summary || '')}`.toLowerCase();
			return (
				txt.includes('takt') ||
				txt.includes('pump') ||
				txt.includes('hup') ||
				txt.includes('koppl') ||
				txt.includes('zykl')
			);
		});
		if (!match) {
			return '';
		}
		const tsStr =
			typeof match.ts === 'number' && match.ts > 0
				? new Date(match.ts).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
				: '';
		return tsStr ? `${tsStr} · ${String(match.summary || '')}` : String(match.summary || '');
	}

	_renderBase() {
		const tpl = document.createElement('template');
		tpl.innerHTML = `
			<style>
				${LUX_DESIGN_STYLES}

				.hm-section-label {
					font-size: 11px;
					font-weight: 700;
					text-transform: uppercase;
					letter-spacing: 0.45px;
					color: var(--lux-muted);
				}

				.hm-lifetime-grid {
					display: grid;
					grid-template-columns: minmax(145px, 170px) minmax(0, 1fr);
					gap: 12px;
					align-items: center;
					margin-top: 14px;
				}

				.hm-gauge-box {
					background: var(--lux-soft);
					border: 1px solid var(--lux-line);
					border-radius: 14px;
					padding: 10px 8px 6px;
					display: flex;
					flex-direction: column;
					align-items: center;
				}
				.hm-gauge-svg {
					width: 152px;
					height: 96px;
					display: block;
				}
				.hm-arc-bg {
					fill: none;
					stroke: var(--lux-line);
					stroke-width: 11;
					stroke-linecap: round;
				}
				.hm-arc-fg {
					fill: none;
					stroke: var(--lux-accent);
					stroke-width: 11;
					stroke-linecap: round;
					stroke-dasharray: ${ARC_LEN.toFixed(2)};
					stroke-dashoffset: ${ARC_LEN.toFixed(2)};
					transition: stroke-dashoffset 0.4s ease, stroke 0.3s ease;
				}

				.hm-stats-box {
					background: var(--lux-soft);
					border: 1px solid var(--lux-line);
					border-radius: 14px;
					padding: 4px 12px;
					min-width: 0;
				}

				.hm-timers {
					margin-top: 14px;
					display: flex;
					flex-direction: column;
					gap: 6px;
				}
				.hm-timer-chip {
					display: flex;
					justify-content: space-between;
					align-items: center;
					gap: 10px;
					padding: 8px 11px;
					border-radius: 10px;
					background: var(--lux-soft);
					border: 1px solid var(--lux-line);
					border-left-width: 3px;
					font-size: 12px;
					font-variant-numeric: tabular-nums;
				}
				.hm-timer-left {
					display: flex;
					flex-direction: column;
					gap: 1px;
					min-width: 0;
				}

				.hm-writes-row {
					margin-top: 14px;
					padding-top: 10px;
					border-top: 1px solid var(--lux-line);
				}

				@container (max-width: 420px) {
					.hm-lifetime-grid {
						grid-template-columns: 1fr;
					}
				}
			</style>

			<article class="lux-card">
				<header class="lux-header">
					<div class="lux-symbol">${luxIcon('gauge')}</div>
					<div class="lux-head">
						<h2 data-ref="title">Verdichter & Takte</h2>
						<p class="lux-sub" data-ref="subtitle">Aktuelle Taktqualität getrennt vom Lebenszeitdurchschnitt</p>
					</div>
					<div class="lux-head-right" data-ref="headerBadges"></div>
				</header>

				<!-- Abschnitt 1: Aktuelle Taktqualität (24 h / 7 Tage) -->
				<div class="lux-split" style="margin-bottom:10px">
					<span class="hm-section-label">Aktuelle Taktqualität</span>
					<div class="lux-segments" role="group" aria-label="Messzeitraum für Taktqualität" data-ref="periodGroup">
						<button type="button" data-hours="24" aria-pressed="true">24 h</button>
						<button type="button" data-hours="168" aria-pressed="false">7 Tage</button>
					</div>
				</div>

				<div class="lux-metrics">
					<div class="lux-metric">
						<span class="lux-metric-label" data-ref="recentStartsLbl">Starts (24 h)</span>
						<strong data-ref="recentStartsVal">\u2013</strong>
						<span class="lux-caption" data-ref="recentShortCap">History-Auswertung</span>
					</div>
					<div class="lux-metric">
						<span class="lux-metric-label">Median-Taktlänge</span>
						<strong data-ref="recentMedianVal">\u2013</strong>
						<span class="lux-caption" data-ref="recentMedianCap">nur erfasste Takte</span>
					</div>
					<div class="lux-metric">
						<span class="lux-metric-label">Abtauungen</span>
						<strong data-ref="recentDefrostVal">\u2013</strong>
						<span class="lux-caption" data-ref="recentDefrostCap">separate Betriebsart</span>
					</div>
				</div>

				<!-- Abschnitt 2: Lebenszeitdurchschnitt (Stunden / Starts) -->
				<div class="lux-split" style="margin-top:16px">
					<span class="hm-section-label">Lebenszeitdurchschnitt (Zähler)</span>
					<div data-ref="lifetimeBadgeWrap">${luxBadge('missing', 'Keine Daten')}</div>
				</div>

				<div class="hm-lifetime-grid">
					<div class="hm-gauge-box">
						<svg class="hm-gauge-svg" viewBox="0 0 164 102" role="img" aria-label="Lebenszeit-Durchschnitt Minuten pro Verdichtertakt">
							<path class="hm-arc-bg" d="M 16 84 A 66 66 0 0 1 148 84" />
							<path class="hm-arc-fg" data-ref="gaugeArc" d="M 16 84 A 66 66 0 0 1 148 84" />
							<text x="82" y="64" text-anchor="middle" font-size="22" font-weight="720" fill="currentColor" data-ref="avgMinVal">\u2013</text>
							<text x="82" y="80" text-anchor="middle" font-size="9" font-weight="650" fill="currentColor" opacity="0.68">\u00d8 MIN / TAKT (GES.)</text>
							<text x="16" y="98" text-anchor="middle" font-size="8.5" fill="currentColor" opacity="0.55">0</text>
							<text x="148" y="98" text-anchor="middle" font-size="8.5" fill="currentColor" opacity="0.55" data-ref="gaugeMaxLbl">60</text>
						</svg>
					</div>

					<div class="hm-stats-box">
						<div class="lux-row"><span>Starts / Stunden</span><strong data-ref="startsHours">\u2013</strong></div>
						<div class="lux-row"><span>Heizen / Warmwasser</span><strong data-ref="splitHours">\u2013</strong></div>
						<div class="lux-row"><span>Heizstab (ZWE1)</span><strong data-ref="zweHours">\u2013</strong></div>
						<div class="lux-row"><span>Aktueller Takt</span><strong data-ref="currentRun">\u2013</strong></div>
					</div>
				</div>

				<div class="lux-note warn hidden" data-ref="resetWarning">
					Hinweis: Zählerstand wurde reduziert oder zurückgesetzt. Durchschnittswerte prüfen.
				</div>

				<!-- Abschnitt 3: Aktive Sperr- & Verzögerungstimer -->
				<div class="hm-timers" data-ref="timersWrap"></div>

				<!-- Abschnitt 4: Letzte Optimierung & Bewertungs-Einordnung -->
				<div class="lux-note" data-ref="contextNote"></div>

				<!-- Abschnitt 5: Native Schreibbefehle (kein physischer EEPROM-Lebensdauernachweis) -->
				<div class="hm-writes-row">
					<div class="lux-row" style="padding:5px 0">
						<span>Native Schreibbefehle heute / gesamt</span>
						<strong data-ref="writesLine">\u2013</strong>
					</div>
					<p class="lux-sub" style="margin-top:2px">
						Zähler dokumentiert nur Adapter-Befehle – kein exakter physischer EEPROM-Lebensdauernachweis.
					</p>
				</div>

				<footer class="lux-footer">
					<span data-ref="footerThresholds">Richtwerte konfigurierbar</span>
					<span data-ref="footerAge">Messwertalter \u2013</span>
				</footer>
			</article>
		`;
		this.shadowRoot.appendChild(tpl.content.cloneNode(true));
	}

	_collectRefs() {
		super._collectRefs();
		const r = this._refs;
		if (r.periodGroup) {
			r.periodGroup.addEventListener('click', ev => {
				const btn = ev.target?.closest?.('button[data-hours]');
				if (!btn) {
					return;
				}
				const hours = parseInt(btn.dataset.hours, 10);
				if (Number.isFinite(hours) && hours > 0 && hours !== this._periodHours) {
					this._periodHours = hours;
					this._scheduleUpdate();
					void this._fetchRecentCycleStats(true);
				}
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

		r.title.textContent = String(cfg.title || 'Verdichter & Takte');

		const connState = this._getBoolTriState('connected', { staleAfterSec: 0 });
		const isOffline = !prefix || !this._socket || connState === false;

		const now = Date.now();
		const lastUpdateMs = this._parseTsMs(this._getStateMeta('lastUpdate', { staleAfterSec: 0 }).confirmedVal);
		const coreQual = this._getOverallQuality(['vd1', 'hoursVd1', 'startsVd1'], { staleAfterSec: 0 });
		const pollAgeSec = lastUpdateMs !== null ? Math.max(0, (now - lastUpdateMs) / 1000) : coreQual.maxAgeSec;
		const isStale =
			!isOffline && lastUpdateMs !== null && now - lastUpdateMs > this.constructor.defaultStaleAfterSec * 1000;

		const maxMin = Math.max(30, this._toNum(cfg.targetMinutes) ?? 60);
		const warnMin = Math.max(5, Math.min(maxMin - 10, this._toNum(cfg.warnMinutes) ?? 20));
		const goodMin = Math.max(warnMin + 5, Math.min(maxMin, this._toNum(cfg.goodMinutes) ?? 40));

		// Zeitraum-Buttons
		if (r.periodGroup) {
			r.periodGroup.querySelectorAll('button[data-hours]').forEach(btn => {
				const active = parseInt(btn.dataset.hours, 10) === this._periodHours;
				btn.setAttribute('aria-pressed', String(active));
				btn.classList.toggle('active', active);
			});
		}

		// History bei Bedarf anstoßen
		if (prefix && this._socket && !isOffline) {
			void this._fetchRecentCycleStats(false);
		}

		// Dreiwertige Status (P1: kein falsches „VD1 Aus“!)
		const vd1 = isOffline || isStale ? null : this._getBoolTriState('vd1', { staleAfterSec: 0 });
		const zw1 = isOffline || isStale ? null : this._getBoolTriState('zw1', { staleAfterSec: 0 });
		const modeCode = isOffline || isStale ? null : this._getConfirmedNum('modeCode', { staleAfterSec: 0 });
		const isDefrost = modeCode === 4;
		const isZwe = zw1 === true || modeCode === 6;

		if (r.subtitle) {
			r.subtitle.textContent = !prefix
				? 'Bitte Adapter-Instanz in den Einstellungen wählen'
				: connState === false
					? `${prefix} · Keine Verbindung zur Wärmepumpe`
					: 'Aktuelle Taktqualität getrennt vom Lebenszeitdurchschnitt';
		}

		if (r.headerBadges) {
			const badges = [];
			if (isOffline) {
				badges.push(luxBadge('missing', 'Offline'));
			} else if (isStale) {
				badges.push(luxBadge('stale', 'Daten veraltet'));
			} else if (vd1 === true) {
				badges.push(luxBadge('confirmed', 'VD1 läuft'));
			} else if (vd1 === false) {
				badges.push(luxBadge('missing', 'VD1 Aus'));
			} else {
				badges.push(luxBadge('missing', 'VD1 unbekannt'));
			}
			if (isDefrost) {
				badges.push(luxBadge('info', 'Abtauen'));
			}
			if (isZwe) {
				badges.push(luxBadge('pending', 'Heizstab aktiv'));
			}
			r.headerBadges.innerHTML = badges.join('');
		}

		// Aktuelle Taktqualität (24 h / 7 T aus History)
		const periodLbl = this._periodHours === 168 ? '7 T' : '24 h';
		const rs = this._recentStats;
		if (r.recentStartsLbl) {
			r.recentStartsLbl.textContent = `Starts (${periodLbl})`;
		}
		if (r.recentStartsVal) {
			r.recentStartsVal.textContent =
				!isOffline && rs.status === 'ok' && rs.starts !== null ? luxFmt(rs.starts, 0) : '\u2013';
		}
		if (r.recentShortCap) {
			r.recentShortCap.textContent =
				rs.status === 'ok' && rs.shortPct !== null
					? `Kurztakte (<${SHORT_CYCLE_MIN}m): ${rs.shortPct} %`
					: rs.status === 'empty'
						? 'Keine History-Daten'
						: 'History-Auswertung';
		}
		if (r.recentMedianVal) {
			r.recentMedianVal.textContent =
				!isOffline && rs.status === 'ok' && rs.medianMin !== null ? luxFmt(rs.medianMin, 0, 'min') : '\u2013';
		}
		if (r.recentMedianCap) {
			r.recentMedianCap.textContent =
				rs.status === 'ok' && rs.cycleCount > 0
					? `${rs.cycleCount} Takte${rs.truncated ? ' (Limit)' : ''}`
					: 'nur erfasste Takte';
		}
		if (r.recentDefrostVal) {
			r.recentDefrostVal.textContent =
				!isOffline && rs.status === 'ok' && rs.defrosts !== null ? luxFmt(rs.defrosts, 0) : '\u2013';
		}

		// Lebenszeitdurchschnitt + Counter-Reset-Erkennung
		const hours = isOffline ? null : this._getConfirmedNum('hoursVd1', { staleAfterSec: 0 });
		const starts = isOffline ? null : this._getConfirmedNum('startsVd1', { staleAfterSec: 0 });

		if (hours !== null) {
			if (this._prevCounters.hours !== null && hours < this._prevCounters.hours - 0.5) {
				this._counterResetDetected = true;
			}
			this._prevCounters.hours = hours;
		}
		if (starts !== null) {
			if (this._prevCounters.starts !== null && starts < this._prevCounters.starts) {
				this._counterResetDetected = true;
			}
			this._prevCounters.starts = starts;
		}

		if (r.resetWarning) {
			r.resetWarning.classList.toggle('hidden', !this._counterResetDetected);
		}
		if (r.gaugeMaxLbl) {
			r.gaugeMaxLbl.textContent = String(Math.round(maxMin));
		}

		if (hours !== null && starts !== null && starts > 0 && hours >= 0) {
			const avgMin = (hours * 60) / starts;
			const ratio = Math.max(0, Math.min(1, avgMin / maxMin));
			if (r.avgMinVal) {
				r.avgMinVal.textContent = luxFmt(avgMin, 1);
			}
			if (r.gaugeArc) {
				r.gaugeArc.style.strokeDashoffset = (ARC_LEN * (1 - ratio)).toFixed(2);
			}

			let badgeQual = 'confirmed';
			let badgeLabel = 'Lange Takte';
			let strokeCol = LUX_COLORS.emerald;
			if (avgMin < warnMin) {
				badgeQual = 'error';
				badgeLabel = 'Viele Kurztakte';
				strokeCol = LUX_COLORS.bad;
			} else if (avgMin < goodMin) {
				badgeQual = 'pending';
				badgeLabel = 'Mittlere Takte';
				strokeCol = LUX_COLORS.heat;
			}

			if (r.gaugeArc) {
				r.gaugeArc.style.stroke = strokeCol;
			}
			if (r.lifetimeBadgeWrap) {
				r.lifetimeBadgeWrap.innerHTML = luxBadge(badgeQual, badgeLabel);
			}
		} else {
			if (r.avgMinVal) {
				r.avgMinVal.textContent = '\u2013';
			}
			if (r.gaugeArc) {
				r.gaugeArc.style.strokeDashoffset = ARC_LEN.toFixed(2);
				r.gaugeArc.style.stroke = 'var(--lux-muted)';
			}
			if (r.lifetimeBadgeWrap) {
				r.lifetimeBadgeWrap.innerHTML = luxBadge('missing', 'Zähler fehlen');
			}
		}

		if (r.startsHours) {
			r.startsHours.textContent = `${luxFmt(starts, 0)} / ${luxFmt(hours, 0, 'h')}`;
		}
		if (r.splitHours) {
			const hHz = isOffline ? null : this._getConfirmedNum('hoursHeating', { staleAfterSec: 0 });
			const hWw = isOffline ? null : this._getConfirmedNum('hoursWw', { staleAfterSec: 0 });
			r.splitHours.textContent = `${luxFmt(hHz, 0, 'h')} / ${luxFmt(hWw, 0, 'h')}`;
		}
		if (r.zweHours) {
			const hZwe = isOffline ? null : this._getConfirmedNum('hoursZwe1', { staleAfterSec: 0 });
			r.zweHours.textContent = luxFmt(hZwe, 1, 'h');
		}
		if (r.currentRun) {
			const wpOnStr = String(this._getStateMeta('timeWpOn', { staleAfterSec: 0 }).confirmedVal || '').trim();
			r.currentRun.textContent = vd1 === true ? wpOnStr || 'Läuft' : vd1 === false ? 'Inaktiv' : 'Unbekannt';
		}

		// Aktive Sperr- & Verzögerungstimer mit Grund
		if (r.timersWrap) {
			const frag = document.createDocumentFragment();
			let activeCount = 0;

			if (!isOffline) {
				for (const def of TIMER_DEFS) {
					const meta = this._getStateMeta(def.key, { staleAfterSec: 0 });
					if (meta.isMissing || meta.isError) {
						continue;
					}
					const sec = this._parseDurationSec(meta.confirmedVal);
					if (sec > 0) {
						activeCount++;
						const chip = document.createElement('div');
						chip.className = 'hm-timer-chip';
						chip.style.borderLeftColor = def.color;

						const left = document.createElement('div');
						left.className = 'hm-timer-left';
						const nameEl = document.createElement('strong');
						nameEl.textContent = def.label;
						const reasonEl = document.createElement('span');
						reasonEl.className = 'lux-tiny lux-muted';
						reasonEl.textContent = def.reason;
						left.appendChild(nameEl);
						left.appendChild(reasonEl);

						const valEl = document.createElement('strong');
						valEl.textContent = String(meta.confirmedVal);

						chip.appendChild(left);
						chip.appendChild(valEl);
						frag.appendChild(chip);
					}
				}
			}

			if (activeCount === 0) {
				const empty = document.createElement('div');
				empty.className = 'lux-empty';
				empty.style.padding = '12px';
				empty.textContent = isOffline
					? 'Sperr- und Verzögerungstimer bei fehlender Verbindung unbekannt.'
					: 'Keine aktiven Sperr- oder Verzögerungstimer.';
				frag.appendChild(empty);
			}
			r.timersWrap.replaceChildren(frag);
		}

		// Kontext- & Optimierungshinweis
		if (r.contextNote) {
			const lastOpt = isOffline ? '' : this._findLastOptimizationNote();
			const rawOverride = isOffline
				? ''
				: String(this._getStateMeta('overrideState', { staleAfterSec: 0 }).confirmedVal || '').trim();
			const hasOverride =
				rawOverride &&
				!rawOverride.toLowerCase().includes('leerlauf') &&
				!rawOverride.toLowerCase().includes('standard') &&
				rawOverride.toLowerCase() !== 'aus';

			if (lastOpt) {
				r.contextNote.className = 'lux-note info';
				r.contextNote.textContent = `Letzte Takt-/Pumpenkorrektur: ${lastOpt}`;
			} else if (hasOverride) {
				r.contextNote.className = 'lux-note info';
				r.contextNote.textContent = `Aktiver Adapter-Eingriff: ${rawOverride}`;
			} else {
				r.contextNote.className = 'lux-note';
				r.contextNote.textContent = `Einordnung (<${Math.round(warnMin)} / \u2265${Math.round(goodMin)} min/Takt) ist ein witterungs- und modellabhängiger Richtwert (Inverter vs. On/Off).`;
			}
		}

		// Native Schreibbefehle
		if (r.writesLine) {
			const wt = isOffline ? null : this._getConfirmedNum('writesToday', { staleAfterSec: 0 });
			const wtot = isOffline ? null : this._getConfirmedNum('writesTotal', { staleAfterSec: 0 });
			r.writesLine.textContent = `${luxFmt(wt, 0)} heute · ${luxFmt(wtot, 0)} gesamt`;
		}

		// Fußzeile
		if (r.footerThresholds) {
			r.footerThresholds.textContent = `Richtwerte: <${Math.round(warnMin)} / \u2265${Math.round(goodMin)} min`;
		}
		if (r.footerAge) {
			r.footerAge.textContent =
				pollAgeSec !== null ? `Messwertalter ${luxAgeText(pollAgeSec)}` : 'Messwertalter \u2013';
		}
	}
}

if (!customElements.get('luxtronik-health-monitor')) {
	customElements.define('luxtronik-health-monitor', LuxtronikHealthMonitor);
}
