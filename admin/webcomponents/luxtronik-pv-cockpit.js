/**
 * <luxtronik-pv-cockpit>
 * V2-Transparenz-Cockpit für PV-Überschusssteuerung auf Basis von `pv_status_json`.
 * Zeigt Netz-/Batteriebilanz, WP-Kompensation, Regelentscheidung, Schwellenbalken,
 * Start-/Stopp-Countdown, getrennte WW-/Heizungs-Ziele, „Warum?“-Erklärung und Sensorfrische.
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
			wwActual: 'Information.01_Temperatures.Wamwassertemperatur_Ist',
			heatingOffset: 'Settings.02_Heating.heating_temperature',
		};
	}

	constructor() {
		super();
		this._tickInterval = null;
		this._tickCounter = 0;
		this._lastSnapshot = null;
		this._lastRawJson = null;
	}

	set socket(value) {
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
	}

	disconnectedCallback() {
		if (this._tickInterval) {
			globalThis.clearInterval(this._tickInterval);
			this._tickInterval = null;
		}
		super.disconnectedCallback();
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
			const obj = /** @type {Record<string, unknown>} */ (parsed);
			this._lastSnapshot = obj.surplus && typeof obj.surplus === 'object' ? obj : null;
		} else {
			this._lastSnapshot = null;
		}
		return this._lastSnapshot;
	}

	/**
	 * Formatiert eine Leistung in W/kW optional mit explizitem Vorzeichen.
	 *
	 * @param {unknown} val - Leistung in Watt.
	 * @param {boolean} [signed] - Vorzeichen für positive Werte anzeigen.
	 * @returns {string} Formatierte Leistung oder Gedankenstrich.
	 */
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

	/**
	 * Formatiert einen Unix-Zeitstempel als `HH:MM`.
	 *
	 * @param {unknown} ts - Zeitstempel in ms.
	 * @returns {string} Uhrzeit oder Gedankenstrich.
	 */
	_fmtClock(ts) {
		const n = this._toNum(ts);
		if (n === null || n <= 0) {
			return '\u2013';
		}
		return new Date(n).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
	}

	/**
	 * Formatiert Sekunden als `m:ss`.
	 *
	 * @param {number} sec - Restzeit in Sekunden.
	 * @returns {string} Formatierte Dauer.
	 */
	_fmtMmSs(sec) {
		const clamped = Math.max(0, Math.round(sec));
		const m = Math.floor(clamped / 60);
		const s = clamped % 60;
		return `${m}:${String(s).padStart(2, '0')}`;
	}

	/**
	 * Ermittelt das Snapshot-Alter in Sekunden anhand von `updatedAt` (oder State-Timestamp).
	 *
	 * @param {Record<string, unknown> | null} data - PV-Snapshot.
	 * @param {number} stateTs - Zeitstempel des ioBroker-States.
	 * @returns {number | null} Alter in Sekunden oder null.
	 */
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

	/**
	 * Aktualisiert Countdown-Wert und Untertitel rechts neben der Regelbilanz.
	 * Ein abgelaufener Timer (`0:00`) signalisiert „Warte auf Bewertung“, nicht automatisch „Boost aktiv“.
	 *
	 * @param {Record<string, unknown> | null} data - PV-Snapshot.
	 * @param {boolean} validBalance - True wenn Netzbilanz und Snapshot gültig sind.
	 */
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

		const timers =
			data.timers && typeof data.timers === 'object' ? /** @type {Record<string, unknown>} */ (data.timers) : {};
		const boost =
			data.boost && typeof data.boost === 'object' ? /** @type {Record<string, unknown>} */ (data.boost) : {};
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

	/**
	 * Setzt alle dynamischen Felder bei Offline-Zustand oder fehlendem Snapshot sauber zurück.
	 */
	_resetDisplay() {
		const r = this._refs;
		if (r.prodMeta) {
			r.prodMeta.textContent = 'PV-Erzeugung \u2013';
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
		const tpl = document.createElement('template');
		tpl.innerHTML = `
			<style>
				${LUX_DESIGN_STYLES}

				.pv-flow-items {
					display: grid;
					grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
					gap: 8px;
					margin-top: 14px;
				}
				.pv-flow-item {
					border: 1px solid var(--lux-line);
					background: var(--lux-soft);
					border-radius: 12px;
					padding: 11px 12px;
					min-width: 0;
				}
				.pv-flow-val {
					display: block;
					font-size: 18px;
					font-weight: 720;
					margin: 6px 0 4px;
					font-variant-numeric: tabular-nums;
					overflow-wrap: anywhere;
				}
				.pv-flow-val.pos { color: var(--lux-green); }
				.pv-flow-val.neg { color: var(--lux-red); }
				.pv-flow-val.info { color: var(--lux-blue); }

				.pv-decision-hero {
					margin: 18px 0 8px;
				}
				.pv-decision-num {
					font-size: 34px;
					font-weight: 740;
					letter-spacing: -1px;
					margin-top: 5px;
					font-variant-numeric: tabular-nums;
				}

				.pv-threshold {
					height: 11px;
					border-radius: 10px;
					background: var(--lux-soft);
					position: relative;
					overflow: hidden;
					margin: 12px 0 7px;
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

				.pv-targets {
					display: grid;
					grid-template-columns: repeat(2, minmax(0, 1fr));
					gap: 8px;
					margin-top: 14px;
				}
				.pv-target {
					border: 1px solid var(--lux-line);
					border-radius: 12px;
					padding: 10px 12px;
					background: var(--lux-soft);
					display: flex;
					flex-direction: column;
					gap: 6px;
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

				@container (max-width: 420px) {
					.pv-flow-items {
						grid-template-columns: 1fr;
					}
					.pv-flow-item {
						display: grid;
						grid-template-columns: minmax(0, 1fr) auto;
						gap: 2px 10px;
						align-items: center;
					}
					.pv-flow-val {
						grid-column: 2;
						grid-row: 1 / 3;
						margin: 0;
						text-align: right;
					}
					.pv-targets {
						grid-template-columns: 1fr;
					}
					.pv-decision-num {
						font-size: 28px;
					}
				}

				:host([data-compact="true"]) .pv-flow-item { padding: 9px 10px; }
				:host([data-compact="true"]) .pv-flow-val { font-size: 16px; }
				:host([data-compact="true"]) .pv-decision-num { font-size: 26px; }
			</style>

			<article class="lux-card">
				<header class="lux-header">
					<div class="lux-symbol">${luxIcon('sun')}</div>
					<div class="lux-head">
						<h2 data-ref="title">PV sinnvoll nutzen</h2>
						<p class="lux-sub" data-ref="subtitle">Bilanz, Schwellen und eine klare Startentscheidung</p>
					</div>
					<div class="lux-head-right" data-ref="headerBadges"></div>
				</header>

				<div class="lux-split">
					<div data-ref="phaseBadgeWrap">${luxBadge('missing', 'Warte auf Daten')}</div>
					<span class="lux-small lux-muted lux-num" data-ref="prodMeta">PV-Erzeugung \u2013</span>
				</div>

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

				<div class="lux-note" data-ref="whyBox">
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

				<p class="lux-sub" style="margin-top:12px">
					Regelbilanz ≠ PV-Erzeugung. Kein exakter Herkunftsnachweis für jede verbrauchte Kilowattstunde.
				</p>

				<footer class="lux-footer" data-ref="diagBar">
					<span data-ref="footerFresh">Sensoren: \u2013</span>
					<span data-ref="footerSun">Tageslicht: \u2013</span>
				</footer>
			</article>
		`;
		this.shadowRoot.appendChild(tpl.content.cloneNode(true));
	}

	_updateView() {
		const r = this._refs;
		if (!r?.title) {
			return;
		}

		const cfg = this._settings || {};
		const prefix = this._getInstancePrefix();

		r.title.textContent = String(cfg.title || 'PV sinnvoll nutzen');

		const connState = this._getBoolTriState('connected', { staleAfterSec: 0 });
		const isOffline = !prefix || !this._socket || connState === false;
		const statusMeta = this._getStateMeta('statusJson', { staleAfterSec: 0 });
		const data = isOffline ? null : this._parseSnapshot();

		if (r.headerBadges) {
			r.headerBadges.innerHTML = this._editMode ? luxBadge('info', 'Bearbeitung') : '';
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
				r.whyBox.className = 'lux-note warn';
				r.whyText.textContent =
					connState === false
						? 'Keine Live-Verbindung. Alte PV-Bilanzen werden nicht als aktueller Zustand dargestellt.'
						: 'Noch kein gültiger PV-Status-Snapshot empfangen. Kein vorgetäuschter 0-W-Messwert.';
			}
			this._resetDisplay();
			return;
		}

		const s =
			data.surplus && typeof data.surplus === 'object'
				? /** @type {Record<string, unknown>} */ (data.surplus)
				: {};
		const sens =
			data.sensors && typeof data.sensors === 'object'
				? /** @type {Record<string, unknown>} */ (data.sensors)
				: {};
		const th =
			data.thresholds && typeof data.thresholds === 'object'
				? /** @type {Record<string, unknown>} */ (data.thresholds)
				: {};
		const b =
			data.boost && typeof data.boost === 'object' ? /** @type {Record<string, unknown>} */ (data.boost) : {};
		const sun = data.sun && typeof data.sun === 'object' ? /** @type {Record<string, unknown>} */ (data.sun) : {};

		const maxAgeSec = this._toNum(sens.maxAgeSec) ?? 300;
		const snapAgeSec = this._getSnapshotAgeSec(data, statusMeta.ts);
		const snapshotStale = snapAgeSec !== null && maxAgeSec > 0 && snapAgeSec > Math.max(maxAgeSec * 1.5, 360);

		const phase = String(data.phase || 'idle');
		const baseMeta = PHASE_META[phase] || PHASE_META.idle;

		const netGridW = this._toNum(s.netGridW);
		const gridInvalid =
			sens.mandatoryFresh === false || phase === 'blocked_stale' || snapshotStale || netGridW === null;

		const validBalance = !gridInvalid && phase !== 'disabled';

		// Untertitel (Priorität)
		if (r.subtitle) {
			const prioKey = String(b.priority || '').trim();
			const prioText = PRIORITY_LABELS[prioKey] || prioKey;
			r.subtitle.textContent = prioText
				? `Bilanz, Schwellen & Entscheidung · ${prioText}`
				: 'Bilanz, Schwellen und eine klare Startentscheidung';
		}

		// Status-Badge & PV-Erzeugung
		const prodW = this._toNum(s.pvProductionW);
		const showProd = cfg.showProduction !== false && (sens.productionConfigured !== false || prodW !== null);

		if (r.phaseBadgeWrap) {
			const badgeQual = snapshotStale ? 'stale' : gridInvalid ? 'error' : baseMeta.quality;
			const badgeLabel = snapshotStale
				? 'PV-Snapshot veraltet'
				: gridInvalid
					? 'Netzbilanz ungültig'
					: baseMeta.label;
			r.phaseBadgeWrap.innerHTML = luxBadge(badgeQual, badgeLabel);
		}

		if (r.prodMeta) {
			r.prodMeta.classList.toggle('hidden', !showProd);
			if (showProd) {
				const staleTag = sens.productionFresh === false ? ' (veraltet)' : '';
				r.prodMeta.textContent = `PV-Erzeugung ${luxPower(prodW)}${staleTag}`;
			}
		}

		// 1. Energiefluss-Kacheln (keine 0-W-Fakes bei fehlenden Werten)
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

		// 3. „Warum?“-Erklärung (inkl. Unterscheidung echter Überschuss vs. WP-Kompensation)
		if (r.whyBox && r.whyText) {
			r.whyBox.classList.toggle('hidden', cfg.showExplain === false);
			const backendReason = String(data.explanation || '').trim();
			if (snapshotStale) {
				r.whyBox.className = 'lux-note warn';
				r.whyText.textContent = `PV-Status ist seit ${luxAgeText(snapAgeSec)} unverändert. Startentscheidung pausiert, bis frische Sensordaten vorliegen.`;
			} else if (gridInvalid) {
				const reasonDetail = sens.staleReason ? ` (${String(sens.staleReason)})` : '';
				r.whyBox.className = 'lux-note warn';
				r.whyText.textContent = `Netzbilanz fehlt oder ist fehlerhaft${reasonDetail}. Kein neuer PV-Start und kein vorgetäuschter 0-W-Messwert.`;
			} else if (backendReason) {
				const extra =
					realSurplusW !== null && wpValid && wpW !== null && wpW > 0
						? ` Echter Netto-Überschuss: ${this._fmtPower(realSurplusW, true)} (zzgl. ${luxPower(wpW)} WP-Kompensation).`
						: '';
				r.whyBox.className = `lux-note ${baseMeta.noteCls}`.trim();
				r.whyText.textContent = `${backendReason}${extra}`;
			} else {
				r.whyBox.className = `lux-note ${baseMeta.noteCls}`.trim();
				r.whyText.textContent = 'PV-Regelstatus aktiv ausgewertet.';
			}
		}

		// 4. Zielwerte (WW & Heizung inkl. Teilanwendung & Rücknahme-/Schreibfehler)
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

		// 5. Diagnose-Fußzeile (Frische & Tageslichtfenster)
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
