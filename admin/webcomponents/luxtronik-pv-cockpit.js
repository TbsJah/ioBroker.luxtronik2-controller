/**
 * <luxtronik-pv-cockpit>
 * Transparenz-Cockpit für PV-Überschusssteuerung auf Basis von pv_status_json:
 * Energiefluss (PV-Erzeugung, Netz, Batterie, WP-Anteil, Netto-Überschuss),
 * Schwellen & Timer, Warmwasser- & Heizungs-Sollwerte, Sensor-Frische und Sonnenstand.
 */
import { LuxtronikBaseCard } from './luxtronik-base.js';

const PHASE_META = {
	disabled: { label: 'Deaktiviert', cls: 'muted' },
	idle: { label: 'Wartet', cls: 'idle' },
	waiting_start: { label: 'Start-Verzögerung', cls: 'warn' },
	active: { label: 'PV-Boost aktiv', cls: 'active' },
	waiting_stop: { label: 'Stopp-Verzögerung', cls: 'warn' },
	waiting_cycle: { label: 'Takt-Ende abwarten', cls: 'warn' },
	blocked_night: { label: 'Nachtsperre', cls: 'blocked' },
	blocked_cutoff: { label: 'Sonnenuntergang', cls: 'blocked' },
	blocked_stale: { label: 'Sensor veraltet', cls: 'error' },
};

const PRIORITY_LABELS = {
	both: 'Parallel (WW + Heizung)',
	ww: 'Warmwasser zuerst',
	hz: 'Heizung zuerst',
	ww_first: 'Warmwasser zuerst',
	heating_first: 'Heizung zuerst',
};

class LuxtronikPvCockpit extends LuxtronikBaseCard {
	static get stateMap() {
		return {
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
		this._lastSnapshot = null;
		this._lastRawJson = null;
	}

	set socket(value) {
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
		if (this._tickInterval) {
			globalThis.clearInterval(this._tickInterval);
		}
		this._tickInterval = globalThis.setInterval(() => {
			if (!this._connected) {
				return;
			}
			const t = this._lastSnapshot?.timers;
			if (t?.startEndsAt || t?.stopEndsAt) {
				this._updateTimerDisplay(this._lastSnapshot);
			}
		}, 1000);
	}

	disconnectedCallback() {
		if (this._tickInterval) {
			globalThis.clearInterval(this._tickInterval);
			this._tickInterval = null;
		}
		if (super.disconnectedCallback) {
			super.disconnectedCallback();
		}
	}
	_resetDisplay() {
		const r = this._refs;
		if (r.flowProd) {
			r.flowProd.textContent = '–';
		}
		if (r.flowProdSub) {
			r.flowProdSub.textContent = '–';
		}
		if (r.flowGrid) {
			r.flowGrid.textContent = '–';
			r.flowGrid.className = 'val';
		}
		if (r.flowGridSub) {
			r.flowGridSub.textContent = '–';
		}
		if (r.flowBat) {
			r.flowBat.textContent = '–';
			r.flowBat.className = 'val';
		}
		if (r.flowBatSub) {
			r.flowBatSub.textContent = '–';
		}
		if (r.flowWp) {
			r.flowWp.textContent = '–';
		}
		if (r.flowWpSub) {
			r.flowWpSub.textContent = '–';
		}
		if (r.flowTotal) {
			r.flowTotal.textContent = '–';
			r.flowTotal.className = 'val';
		}
		if (r.flowRealSub) {
			r.flowRealSub.textContent = '–';
		}
		if (r.threshLabels) {
			r.threshLabels.textContent = 'Stopp: – · Start: –';
		}
		if (r.timerText) {
			r.timerText.textContent = 'Kein Timer aktiv';
		}
		if (r.surplusBar) {
			r.surplusBar.style.width = '0%';
			r.surplusBar.className = 'bar-fill';
		}
		if (r.wwCard) {
			r.wwCard.classList.remove('applied');
		}
		if (r.wwTag) {
			r.wwTag.className = 'tag';
			r.wwTag.textContent = 'Basis';
		}
		if (r.wwTargetLine) {
			r.wwTargetLine.textContent = '–';
		}
		if (r.wwActualLine) {
			r.wwActualLine.textContent = 'Ist: –';
		}
		if (r.hzCard) {
			r.hzCard.classList.remove('applied');
		}
		if (r.hzTag) {
			r.hzTag.className = 'tag';
			r.hzTag.textContent = 'Basis';
		}
		if (r.hzTargetLine) {
			r.hzTargetLine.textContent = '–';
		}
		if (r.hzLiveLine) {
			r.hzLiveLine.textContent = 'Aktiv: –';
		}
		if (r.diagFresh) {
			r.diagFresh.textContent = 'Sensoren: –';
			r.diagFresh.style.color = '';
		}
		if (r.diagSun) {
			r.diagSun.textContent = 'Tageslicht: –';
		}
	}
	_fmtW(val, showSign = false) {
		const n = this._toNum(val);
		if (n === null) {
			return '–';
		}
		const rounded = Math.round(n);
		const prefix = showSign && rounded > 0 ? '+' : '';
		return `${prefix}${rounded.toLocaleString('de-DE')} W`;
	}

	_fmtClock(ts) {
		const n = this._toNum(ts);
		if (n === null || n <= 0) {
			return '–';
		}
		return new Date(n).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
	}

	_fmtMmSs(sec) {
		const clamped = Math.max(0, Math.round(sec));
		const m = Math.floor(clamped / 60);
		const s = clamped % 60;
		return `${m}:${String(s).padStart(2, '0')}`;
	}

	_renderBase() {
		const tpl = document.createElement('template');
		tpl.innerHTML = `
			<style>
				:host {
					--lux-surface: rgba(127, 127, 127, 0.11);
					--lux-border: rgba(127, 127, 127, 0.24);
					--lux-ok: #22c55e;
					--lux-pv: #eab308;
					--lux-warn: #f59e0b;
					--lux-err: #ef4444;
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
					background: transparent;
					display: flex;
					flex-direction: column;
					gap: 9px;
					padding: 12px;
					overflow: auto;
				}

				.header {
					display: flex;
					justify-content: space-between;
					align-items: center;
					gap: 8px;
					flex-wrap: wrap;
				}

				.title { font-size: 0.98rem; font-weight: 600; }
				.subtitle { font-size: 0.72rem; opacity: 0.72; margin-top: 2px; font-variant-numeric: tabular-nums; }

				.pill {
					display: inline-flex;
					align-items: center;
					gap: 6px;
					padding: 3px 9px;
					border-radius: 999px;
					font-size: 0.74rem;
					font-weight: 600;
					border: 1px solid var(--lux-border);
					background: var(--lux-surface);
				}

				.pill .dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
				.pill.active { color: var(--lux-pv); border-color: rgba(234, 179, 8, 0.5); background: rgba(234, 179, 8, 0.15); }
				.pill.warn { color: var(--lux-warn); border-color: rgba(245, 158, 11, 0.5); background: rgba(245, 158, 11, 0.14); }
				.pill.blocked { color: var(--lux-info); border-color: rgba(59, 130, 246, 0.45); background: rgba(59, 130, 246, 0.14); }
				.pill.error { color: var(--lux-err); border-color: rgba(239, 68, 68, 0.5); background: rgba(239, 68, 68, 0.15); }
				.pill.muted { opacity: 0.65; }

				.explain {
					background: var(--lux-surface);
					border: 1px solid var(--lux-border);
					border-left: 3px solid var(--lux-info);
					border-radius: 8px;
					padding: 7px 10px;
					font-size: 0.78rem;
					line-height: 1.35;
					font-weight: 500;
				}
				.explain.active { border-left-color: var(--lux-pv); }
				.explain.warn { border-left-color: var(--lux-warn); }
				.explain.error { border-left-color: var(--lux-err); }
				.explain.blocked { border-left-color: var(--lux-info); }

				.flow-grid {
					display: grid;
					grid-template-columns: repeat(auto-fit, minmax(105px, 1fr));
					gap: 6px;
				}

				.flow-box {
					background: var(--lux-surface);
					border: 1px solid var(--lux-border);
					border-radius: 9px;
					padding: 7px 8px;
					display: flex;
					flex-direction: column;
					gap: 2px;
				}

				.flow-box.total {
					border-color: rgba(234, 179, 8, 0.42);
					background: rgba(234, 179, 8, 0.08);
				}

				.lbl { font-size: 0.66rem; opacity: 0.7; text-transform: uppercase; letter-spacing: 0.03em; }
				.val { font-size: 0.92rem; font-weight: 700; font-variant-numeric: tabular-nums; }
				.sub { font-size: 0.67rem; opacity: 0.72; font-variant-numeric: tabular-nums; }

				.pos { color: var(--lux-ok); }
				.neg { color: var(--lux-err); }
				.wp { color: var(--lux-info); }
				.pv { color: var(--lux-pv); }

				.threshold-card {
					background: var(--lux-surface);
					border: 1px solid var(--lux-border);
					border-radius: 9px;
					padding: 8px 10px;
					display: flex;
					flex-direction: column;
					gap: 5px;
				}

				.row-between {
					display: flex;
					justify-content: space-between;
					align-items: center;
					gap: 8px;
					font-size: 0.73rem;
					font-variant-numeric: tabular-nums;
				}

				.bar-track {
					position: relative;
					height: 9px;
					border-radius: 999px;
					background: rgba(127, 127, 127, 0.24);
					overflow: hidden;
				}

				.bar-fill {
					height: 100%;
					width: 0%;
					border-radius: 999px;
					background: var(--lux-info);
					transition: width 0.25s ease;
				}

				.bar-fill.ready { background: var(--lux-ok); }
				.bar-fill.active { background: var(--lux-pv); }
				.bar-fill.low { background: var(--lux-err); }

				.targets-grid {
					display: grid;
					grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
					gap: 7px;
				}

				.target-card {
					background: var(--lux-surface);
					border: 1px solid var(--lux-border);
					border-radius: 9px;
					padding: 8px 10px;
					display: flex;
					flex-direction: column;
					gap: 4px;
				}

				.target-card.applied {
					border-color: rgba(234, 179, 8, 0.5);
					background: rgba(234, 179, 8, 0.1);
				}

				.tag {
					padding: 1px 6px;
					border-radius: 6px;
					font-size: 0.66rem;
					font-weight: 600;
					background: rgba(127, 127, 127, 0.2);
				}
				.tag.on { background: rgba(234, 179, 8, 0.22); color: var(--lux-pv); }

				.diag-bar {
					display: flex;
					justify-content: space-between;
					align-items: center;
					gap: 8px;
					flex-wrap: wrap;
					font-size: 0.7rem;
					opacity: 0.82;
					border-top: 1px solid var(--lux-border);
					padding-top: 6px;
					font-variant-numeric: tabular-nums;
				}

				.hidden { display: none !important; }
			</style>

			<div class="card">
				<div class="header">
					<div>
						<div class="title" data-ref="title">PV-Überschuss-Cockpit</div>
						<div class="subtitle" data-ref="subtitle">Bitte Adapter-Instanz auswählen</div>
					</div>
					<span class="pill idle" data-ref="phasePill">
						<span class="dot"></span>
						<span data-ref="phaseText">–</span>
					</span>
				</div>

				<div class="explain" data-ref="explain">Warte auf PV-Statusdaten...</div>

				<div class="flow-grid" data-ref="flowGrid">
					<div class="flow-box" data-ref="flowProdBox">
						<span class="lbl">PV-Erzeugung</span>
						<span class="val pv" data-ref="flowProd">–</span>
						<span class="sub" data-ref="flowProdSub">Erzeugung</span>
					</div>
					<div class="flow-box" data-ref="flowGridBox">
						<span class="lbl">Netz</span>
						<span class="val" data-ref="flowGrid">–</span>
						<span class="sub" data-ref="flowGridSub">–</span>
					</div>
					<div class="flow-box" data-ref="flowBatBox">
						<span class="lbl">Batterie</span>
						<span class="val" data-ref="flowBat">–</span>
						<span class="sub" data-ref="flowBatSub">–</span>
					</div>
					<div class="flow-box" data-ref="flowWpBox">
						<span class="lbl">WP-Anteil</span>
						<span class="val wp" data-ref="flowWp">–</span>
						<span class="sub" data-ref="flowWpSub">–</span>
					</div>
					<div class="flow-box total" data-ref="flowTotalBox">
						<span class="lbl">Überschuss</span>
						<span class="val" data-ref="flowTotal">–</span>
						<span class="sub" data-ref="flowRealSub">–</span>
					</div>
				</div>

				<div class="threshold-card" data-ref="thresholdCard">
					<div class="row-between">
						<span data-ref="threshLabels">Stopp: – · Start: –</span>
						<span data-ref="timerText">Kein Timer aktiv</span>
					</div>
					<div class="bar-track">
						<div class="bar-fill" data-ref="surplusBar"></div>
					</div>
				</div>

				<div class="targets-grid" data-ref="targetsGrid">
					<div class="target-card" data-ref="wwCard">
						<div class="row-between">
							<span class="lbl">Warmwasser</span>
							<span class="tag" data-ref="wwTag">Basis</span>
						</div>
						<div class="row-between">
							<span data-ref="wwTargetLine">–</span>
							<span class="sub" data-ref="wwActualLine">Ist: –</span>
						</div>
					</div>
					<div class="target-card" data-ref="hzCard">
						<div class="row-between">
							<span class="lbl">Heizung-Offset</span>
							<span class="tag" data-ref="hzTag">Basis</span>
						</div>
						<div class="row-between">
							<span data-ref="hzTargetLine">–</span>
							<span class="sub" data-ref="hzLiveLine">Aktiv: –</span>
						</div>
					</div>
				</div>

				<div class="diag-bar" data-ref="diagBar">
					<span data-ref="diagFresh">Sensoren: –</span>
					<span data-ref="diagSun">Tageslicht: –</span>
				</div>
			</div>
		`;
		this.shadowRoot.appendChild(tpl.content.cloneNode(true));
	}

	_updateTimerDisplay(data) {
		const r = this._refs;
		if (!r.timerText || !data?.timers) {
			return;
		}
		const now = Date.now();
		if (data.timers.startEndsAt) {
			const sec = Math.max(0, Math.round((data.timers.startEndsAt - now) / 1000));
			r.timerText.textContent = `Start in ${this._fmtMmSs(sec)} min`;
			return;
		}
		if (data.timers.stopEndsAt) {
			const sec = Math.max(0, Math.round((data.timers.stopEndsAt - now) / 1000));
			r.timerText.textContent = data.boost?.waitingForCycleEnd
				? `Takt-Schutz: ${this._fmtMmSs(sec)} min`
				: `Stopp in ${this._fmtMmSs(sec)} min`;
			return;
		}
		r.timerText.textContent = data.boost?.active ? 'Boost stabil aktiv' : 'Kein Timer aktiv';
	}

	_parseSnapshot() {
		const raw = this._values.statusJson;
		if (raw === this._lastRawJson) {
			return this._lastSnapshot;
		}
		this._lastRawJson = raw;
		const parsed = this._parseJson(raw, null);
		this._lastSnapshot = parsed && typeof parsed === 'object' && parsed.surplus ? parsed : null;
		return this._lastSnapshot;
	}

	_updateView() {
		const r = this._refs;
		if (!r.title) {
			return;
		}

		const cfg = this._settings || {};
		r.title.textContent = cfg.title || 'PV-Überschuss-Cockpit';
		const prefix = this._getInstancePrefix();
		const data = this._parseSnapshot();

		if (!prefix || !data) {
			r.subtitle.textContent = prefix
				? this.socket
					? 'Warte auf pv_status_json vom Adapter...'
					: 'Verbinde…'
				: 'Bitte Instanz in den Einstellungen wählen';
			const isAct = this._toBool(this._values.boostActive);
			r.phaseText.textContent = isAct ? 'PV-Boost aktiv' : 'Wartet';
			r.phasePill.className = `pill ${isAct ? 'active' : 'idle'}`;
			r.explain.textContent = 'Noch keine PV-Statusdaten empfangen.';
			r.explain.className = 'explain';
			this._resetDisplay();
			return;
		}

		const meta = PHASE_META[data.phase] || PHASE_META.idle;
		r.phaseText.textContent = meta.label;
		r.phasePill.className = `pill ${meta.cls}`;

		const showExplain = cfg.showExplain !== false;
		r.explain.className = `explain ${meta.cls}${showExplain ? '' : ' hidden'}`;
		r.explain.textContent = data.explanation || '–';

		const prioKey = String(data.boost?.priority || '').trim();
		const prioText = PRIORITY_LABELS[prioKey] || prioKey || 'Parallel';
		const sinceText = this._values.boostSince ? ` · Aktiv seit ${this._values.boostSince}` : '';
		r.subtitle.textContent = `Priorität: ${prioText}${sinceText}`;

		const s = data.surplus || {};
		const sens = data.sensors || {};
		const th = data.thresholds || {};
		const b = data.boost || {};
		const sun = data.sun || {};

		// 1. Energiefluss
		const prodW = this._toNum(s.pvProductionW);
		const showProd = cfg.showProduction !== false && (sens.productionConfigured !== false || prodW !== null);
		r.flowProdBox.classList.toggle('hidden', !showProd);
		if (showProd) {
			r.flowProd.textContent = prodW !== null ? this._fmtW(prodW, false) : '–';
			r.flowProdSub.textContent =
				prodW === null ? 'kein Wert' : sens.productionFresh === false ? 'veraltet' : 'Erzeugung';
		}

		const netGridW = this._toNum(s.netGridW) ?? 0;
		const showGrid = cfg.showGrid !== false;
		r.flowGridBox.classList.toggle('hidden', !showGrid);
		if (showGrid) {
			r.flowGrid.textContent = this._fmtW(netGridW, true);
			r.flowGrid.className = `val ${netGridW >= 0 ? 'pos' : 'neg'}`;
			r.flowGridSub.textContent = netGridW >= 0 ? 'Einspeisung' : 'Netzbezug';
		}

		const netBatW = this._toNum(s.netBatteryW) ?? 0;
		const showBat = cfg.showBattery !== false && sens.batteryConfigured !== false;
		r.flowBatBox.classList.toggle('hidden', !showBat);
		if (showBat) {
			r.flowBat.textContent = this._fmtW(netBatW, true);
			r.flowBat.className = `val ${netBatW >= 0 ? 'pos' : 'neg'}`;
			r.flowBatSub.textContent = netBatW >= 0 ? 'Laden' : 'Entladen';
		}

		const wpW = this._toNum(s.wpPowerW) ?? 0;
		const showWp = cfg.showWpPower !== false && sens.wpConfigured !== false;
		r.flowWpBox.classList.toggle('hidden', !showWp);
		if (showWp) {
			r.flowWp.textContent = this._fmtW(wpW, false);
			r.flowWpSub.textContent = sens.wpFresh === false ? 'veraltet' : 'kompensiert';
		}

		const totalSurplusW = this._toNum(s.totalSurplusW) ?? 0;
		const realSurplusW = this._toNum(s.realSurplusW) ?? 0;
		const startW = this._toNum(th.startW) ?? 2000;
		const stopW = this._toNum(th.stopW) ?? 0;
		const showSurplus = cfg.showSurplus !== false;
		r.flowTotalBox.classList.toggle('hidden', !showSurplus);
		if (showSurplus) {
			r.flowTotal.textContent = this._fmtW(totalSurplusW, true);
			r.flowTotal.className = `val ${totalSurplusW >= startW ? 'pos' : totalSurplusW <= stopW ? 'neg' : ''}`;
			r.flowRealSub.textContent =
				sens.wpConfigured !== false ? `Ohne WP: ${this._fmtW(realSurplusW, true)}` : 'Netto-Überschuss';
		}

		r.flowGrid.classList.toggle('hidden', false);
		r.flowGrid.parentElement.parentElement.classList.toggle(
			'hidden',
			!showProd && !showGrid && !showBat && !showWp && !showSurplus,
		);

		// 2. Schwellen & Timer
		const showThresholds = cfg.showThresholds !== false;
		r.thresholdCard.classList.toggle('hidden', !showThresholds);
		if (showThresholds) {
			r.threshLabels.textContent = `Stopp: ${this._fmtW(stopW)} · Start: ${this._fmtW(startW)}`;
			this._updateTimerDisplay(data);

			const span = Math.max(100, startW - stopW);
			const pct = Math.max(0, Math.min(100, ((totalSurplusW - stopW) / span) * 100));
			r.surplusBar.style.width = `${pct.toFixed(1)}%`;
			r.surplusBar.className = `bar-fill ${
				b.active ? 'active' : totalSurplusW >= startW ? 'ready' : totalSurplusW <= stopW ? 'low' : ''
			}`;
		}

		// 3. Basis- & Boost-Sollwerte
		const showTargets = cfg.showTargets !== false;
		r.targetsGrid.classList.toggle('hidden', !showTargets);
		if (showTargets) {
			const baseWw = this._toNum(b.baseWwC) ?? 54;
			const boostWw = this._toNum(b.boostWwK) ?? 0;
			const targetWw = this._toNum(b.targetWwC) ?? baseWw;
			const wwApplied = Boolean(b.wwApplied);

			r.wwCard.classList.toggle('applied', wwApplied);
			r.wwTag.className = `tag ${wwApplied ? 'on' : ''}`;
			r.wwTag.textContent = wwApplied ? `Boost +${boostWw} K` : boostWw > 0 ? 'Basis' : 'Aus';
			r.wwTargetLine.textContent =
				boostWw > 0 ? `${baseWw.toFixed(1)} °C → ${targetWw.toFixed(1)} °C` : `${baseWw.toFixed(1)} °C`;
			r.wwActualLine.textContent = `Ist: ${this._fmtTemp(this._values.wwActual)}`;

			const baseHz = this._toNum(b.baseHzK) ?? 0;
			const boostHz = this._toNum(b.boostHzK) ?? 0;
			const targetHz = this._toNum(b.targetHzK) ?? baseHz;
			const hzApplied = Boolean(b.hzApplied);

			r.hzCard.classList.toggle('applied', hzApplied);
			r.hzTag.className = `tag ${hzApplied ? 'on' : ''}`;
			r.hzTag.textContent = hzApplied ? `Boost +${boostHz} K` : boostHz > 0 ? 'Basis' : 'Aus';
			const signBase = baseHz > 0 ? '+' : '';
			const signTarget = targetHz > 0 ? '+' : '';
			r.hzTargetLine.textContent =
				boostHz > 0
					? `${signBase}${baseHz.toFixed(1)} K → ${signTarget}${targetHz.toFixed(1)} K`
					: `${signBase}${baseHz.toFixed(1)} K`;
			const liveHz = this._toNum(this._values.heatingOffset);
			r.hzLiveLine.textContent =
				liveHz !== null ? `Aktiv: ${liveHz > 0 ? '+' : ''}${liveHz.toFixed(1)} K` : 'Aktiv: –';
		}

		// 4. Diagnose (Sensor-Frische & Sonnenstand)
		const showDiag = cfg.showDiagnostics !== false;
		r.diagBar.classList.toggle('hidden', !showDiag);
		if (showDiag) {
			const maxAgeSec = this._toNum(sens.maxAgeSec) ?? 300;
			const gridAgeSec = this._toNum(sens.gridAgeSec);
			if (sens.mandatoryFresh !== false) {
				const ageStr = gridAgeSec !== null ? `${Math.round(gridAgeSec)} s` : 'OK';
				r.diagFresh.textContent = `Sensoren: Frisch (${ageStr} / max. ${Math.round(maxAgeSec)} s)`;
				r.diagFresh.style.color = '';
			} else {
				r.diagFresh.textContent = `Sensoren: Veraltet (${sens.staleReason || 'prüfen'})`;
				r.diagFresh.style.color = 'var(--lux-err)';
			}

			if (!sun.cutoffEnabled) {
				r.diagSun.textContent = 'Sonnenstandssperre: Aus';
			} else if (sun.sunriseTs && sun.sunsetTs) {
				const bufMin = this._toNum(sun.bufferMin) ?? 0;
				const statusTag =
					sun.status === 'night'
						? 'Nachtsperre'
						: sun.status === 'cutoff'
							? `Cutoff (${bufMin} min)`
							: 'Frei';
				r.diagSun.textContent = `Tageslicht: ${this._fmtClock(sun.sunriseTs)}–${this._fmtClock(sun.sunsetTs)} (${statusTag})`;
			} else {
				r.diagSun.textContent = 'Sonnenstandssperre: Keine Koordinaten';
			}
		}
	}
}

if (!customElements.get('luxtronik-pv-cockpit')) {
	customElements.define('luxtronik-pv-cockpit', LuxtronikPvCockpit);
}
