/**
 * <luxtronik-heating-circuits>
 * Übersicht und Abgleichs-Assistent für Heizkreisverteiler (z. B. EG / OG) und einzelne
 * Heizkreisläufe inkl. sauber getrennter Snapshot- und Live-Ansicht, Durchlaufzeit,
 * erwartetem Front-Zeitpunkt und Raumtemperatur-Abgleich.
 */
import { LuxtronikBaseCard } from './luxtronik-base.js';

const STATUS_STYLE = {
	ok: { cls: 'ok', short: 'OK' },
	throttle_shortcircuit: { cls: 'hot', short: 'Drosseln' },
	throttle_room_warm: { cls: 'hot', short: 'Drosseln' },
	warn_shortcircuit: { cls: 'warn', short: 'Kurzschluss?' },
	open_undersupplied: { cls: 'cold', short: 'Öffnen' },
	open_room_cold: { cls: 'cold', short: 'Öffnen' },
	check_curve_cold: { cls: 'warn', short: 'Heizkurve' },
	no_data: { cls: 'muted', short: 'Keine Daten' },
	waiting_cycle: { cls: 'muted', short: 'Warte auf Takt' },
};

class LuxtronikHeatingCircuits extends LuxtronikBaseCard {
	static get stateMap() {
		return {
			summaryJson: 'Information.18_HeatingCircuits.circuits_summary_json',
		};
	}

	constructor() {
		super();
		this._viewMode = 'snapshot';
		this._onlyIssues = false;
		this._modeInitialized = false;
	}

	_fmtClock(ts) {
		if (!ts || ts <= 0) {
			return '–';
		}
		return new Date(ts).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
	}

	_renderBase() {
		const tpl = document.createElement('template');
		tpl.innerHTML = `
			<style>
				:host {
					--lux-surface: rgba(127, 127, 127, 0.11);
					--lux-surface-strong: rgba(127, 127, 127, 0.17);
					--lux-border: rgba(127, 127, 127, 0.24);
					--lux-ok: #22c55e;
					--lux-hot: #ef4444;
					--lux-cold: #3b82f6;
					--lux-warn: #f59e0b;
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
					overflow: hidden;
				}

				.header {
					display: flex;
					justify-content: space-between;
					align-items: flex-start;
					gap: 8px;
					flex-wrap: wrap;
				}

				.title { font-size: 0.98rem; font-weight: 600; }
				.subtitle { font-size: 0.73rem; opacity: 0.72; font-variant-numeric: tabular-nums; margin-top: 2px; }

				.controls {
					display: flex;
					gap: 6px;
					align-items: center;
					flex-wrap: wrap;
				}

				.chip-btn {
					background: var(--lux-surface);
					color: inherit;
					border: 1px solid var(--lux-border);
					border-radius: 7px;
					padding: 4px 8px;
					font-size: 0.72rem;
					font-weight: 600;
					cursor: pointer;
					opacity: 0.78;
				}

				.chip-btn.active {
					opacity: 1;
					border-color: var(--lux-cold);
					background: rgba(59, 130, 246, 0.16);
				}

				.kpi-row {
					display: grid;
					grid-template-columns: repeat(4, minmax(0, 1fr));
					gap: 6px;
				}

				.kpi {
					background: var(--lux-surface);
					border: 1px solid var(--lux-border);
					border-radius: 8px;
					padding: 6px 8px;
				}

				.kpi-lbl { font-size: 0.66rem; opacity: 0.66; text-transform: uppercase; letter-spacing: 0.03em; }
				.kpi-val { font-size: 0.86rem; font-weight: 700; font-variant-numeric: tabular-nums; margin-top: 2px; }
				.kpi-sub { font-size: 0.67rem; opacity: 0.68; font-variant-numeric: tabular-nums; }

				.list {
					flex: 1;
					min-height: 0;
					overflow: auto;
					display: flex;
					flex-direction: column;
					gap: 8px;
				}

				.group {
					display: flex;
					flex-direction: column;
					gap: 6px;
				}

				.group-head {
					display: flex;
					justify-content: space-between;
					align-items: center;
					gap: 8px;
					flex-wrap: wrap;
					background: var(--lux-surface-strong);
					border: 1px solid var(--lux-border);
					border-radius: 8px;
					padding: 5px 10px;
					font-size: 0.76rem;
					font-variant-numeric: tabular-nums;
				}

				.group-title { font-weight: 700; }
				.group-stats { opacity: 0.82; font-size: 0.72rem; }

				.row {
					background: var(--lux-surface);
					border: 1px solid var(--lux-border);
					border-left-width: 3px;
					border-radius: 9px;
					padding: 8px 10px;
					display: flex;
					flex-direction: column;
					gap: 5px;
				}

				.row.ok { border-left-color: var(--lux-ok); }
				.row.hot { border-left-color: var(--lux-hot); }
				.row.cold { border-left-color: var(--lux-cold); }
				.row.warn { border-left-color: var(--lux-warn); }

				.row-top {
					display: flex;
					justify-content: space-between;
					align-items: center;
					gap: 8px;
					flex-wrap: wrap;
				}

				.row-name-wrap { display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; }
				.row-name { font-size: 0.84rem; font-weight: 700; }
				.row-meta { font-size: 0.71rem; opacity: 0.7; font-variant-numeric: tabular-nums; }

				.badges { display: flex; gap: 5px; align-items: center; flex-wrap: wrap; }

				.pill {
					padding: 2px 7px;
					border-radius: 999px;
					font-size: 0.69rem;
					font-weight: 600;
					border: 1px solid var(--lux-border);
					background: rgba(127, 127, 127, 0.14);
					font-variant-numeric: tabular-nums;
				}

				.pill.ok { color: var(--lux-ok); border-color: rgba(34, 197, 94, 0.42); background: rgba(34, 197, 94, 0.14); }
				.pill.hot { color: var(--lux-hot); border-color: rgba(239, 68, 68, 0.45); background: rgba(239, 68, 68, 0.14); }
				.pill.cold { color: var(--lux-cold); border-color: rgba(59, 130, 246, 0.45); background: rgba(59, 130, 246, 0.14); }
				.pill.warn { color: var(--lux-warn); border-color: rgba(245, 158, 11, 0.45); background: rgba(245, 158, 11, 0.14); }

				.bar-row {
					display: grid;
					grid-template-columns: 122px 1fr 84px;
					align-items: center;
					gap: 8px;
					font-size: 0.74rem;
					font-variant-numeric: tabular-nums;
				}

				.bar-track {
					position: relative;
					height: 10px;
					border-radius: 999px;
					background: rgba(127, 127, 127, 0.22);
					overflow: hidden;
				}

				.bar-center {
					position: absolute;
					left: 50%;
					top: 0;
					bottom: 0;
					width: 2px;
					background: rgba(255, 255, 255, 0.55);
				}

				.bar-dev {
					position: absolute;
					top: 1px;
					bottom: 1px;
					border-radius: 999px;
				}

				.row-foot {
					display: flex;
					justify-content: space-between;
					align-items: center;
					gap: 8px;
					flex-wrap: wrap;
					font-size: 0.71rem;
					opacity: 0.78;
				}

				.vel-warn { color: var(--lux-warn); font-weight: 600; }

				.empty {
					flex: 1;
					display: flex;
					align-items: center;
					justify-content: center;
					text-align: center;
					font-size: 0.8rem;
					opacity: 0.68;
					border: 1px dashed var(--lux-border);
					border-radius: 9px;
					padding: 16px;
				}

				@media (max-width: 520px) {
					.kpi-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
				}
			</style>

			<div class="card">
				<div class="header">
					<div>
						<div class="title" data-ref="title">Heizkreise & Thermischer Abgleich</div>
						<div class="subtitle" data-ref="subtitle">Warte auf Daten...</div>
					</div>
					<div class="controls">
						<button class="chip-btn active" type="button" data-ref="btnSnapshot" title="Eingefrorener Messzustand aus dem letzten stabilen Heiztakt (für den Abgleich)">Snapshot</button>
						<button class="chip-btn" type="button" data-ref="btnLive" title="Aktuelle ungefilterte Echtzeit-Messwerte aller Sensoren">Live</button>
						<button class="chip-btn" type="button" data-ref="btnIssues" title="Nur Heizkreise mit Handlungsbedarf anzeigen">Nur Abweichungen</button>
					</div>
				</div>

				<div class="kpi-row">
					<div class="kpi" title="Vorlauf- und Rücklauftemperatur an der Wärmepumpe (Snapshot = letzter stabiler Heiztakt, Live = Echtzeit)">
						<div class="kpi-lbl" data-ref="kpiSupplyLbl">Vorlauf WP</div>
						<div class="kpi-val" data-ref="kpiSupply">–</div>
						<div class="kpi-sub" data-ref="kpiSupplySub"></div>
					</div>
					<div class="kpi" title="Durchschnittlicher Rücklauf aller Kreise sowie Differenz zwischen wärmstem und kältestem Rücklauf (Ziel < 1,0 K)">
						<div class="kpi-lbl" data-ref="kpiAvgLbl">Ø RL / Max-Diff</div>
						<div class="kpi-val" data-ref="kpiAvg">–</div>
						<div class="kpi-sub" data-ref="kpiMaxDiff"></div>
					</div>
					<div class="kpi" title="Gesamtdurchfluss über alle Heizkreise (Sensor oder Summe der Einzelkreise)">
						<div class="kpi-lbl">Durchfluss ges.</div>
						<div class="kpi-val" data-ref="kpiFlow">–</div>
						<div class="kpi-sub" data-ref="kpiFlowSub"></div>
					</div>
					<div class="kpi" title="Status des laufenden Heiztakts bis zur stabilen Snapshot-Erfassung">
						<div class="kpi-lbl">Messphase</div>
						<div class="kpi-val" data-ref="kpiStable">–</div>
						<div class="kpi-sub" data-ref="kpiStableSub"></div>
					</div>
				</div>

				<div class="list" data-ref="list"></div>
			</div>
		`;
		this.shadowRoot.appendChild(tpl.content.cloneNode(true));
	}

	_collectRefs() {
		super._collectRefs();
		const r = this._refs;
		if (!r.btnSnapshot) {
			return;
		}
		r.btnSnapshot.addEventListener('click', () => {
			this._viewMode = 'snapshot';
			this._updateView();
		});
		r.btnLive.addEventListener('click', () => {
			this._viewMode = 'live';
			this._updateView();
		});
		r.btnIssues.addEventListener('click', () => {
			this._onlyIssues = !this._onlyIssues;
			this._updateView();
		});
	}

	_getCircuitStatus(c, isLiveMode) {
		const useLive = isLiveMode || c.stableReturnTemp === null;
		return useLive ? (c.liveStatus ?? c.status) : c.status;
	}

	_buildCircuitRow(c, isLiveMode) {
		const useLive = isLiveMode || c.stableReturnTemp === null;
		const statusCode = this._getCircuitStatus(c, isLiveMode);
		const stMeta = STATUS_STYLE[statusCode] || STATUS_STYLE.no_data;

		const retVal = useLive ? c.liveReturnTemp : c.stableReturnTemp;
		const spreadVal = useLive ? c.liveSpread : c.stableSpread;
		const roomVal = useLive ? c.liveRoomTemp : (c.stableRoomTemp ?? c.liveRoomTemp);
		const dev = useLive ? (c.liveDeviationToAvg ?? c.deviationToAvg) : c.deviationToAvg;
		const rDiff = useLive ? (c.liveRoomDeviation ?? c.roomDeviation) : c.roomDeviation;
		const recText = useLive ? (c.liveRecommendation ?? c.recommendation) : c.recommendation;

		const row = document.createElement('div');
		row.className = `row ${stMeta.cls}`;

		const top = document.createElement('div');
		top.className = 'row-top';

		const nameWrap = document.createElement('div');
		nameWrap.className = 'row-name-wrap';

		const nameEl = document.createElement('span');
		nameEl.className = 'row-name';
		nameEl.textContent = c.name;
		nameWrap.appendChild(nameEl);

		const metaParts = [];
		if (c.lengthM > 0) {
			metaParts.push(`${c.lengthM} m`);
		}
		if (c.currentFlowLpm !== null) {
			const recPart = c.recommendedFlowLpm !== null ? ` (Richtw. ${c.recommendedFlowLpm.toFixed(1)})` : '';
			metaParts.push(`${c.currentFlowLpm.toFixed(1)} l/min${recPart}`);
		} else if (c.recommendedFlowLpm !== null) {
			metaParts.push(`Richtw. ${c.recommendedFlowLpm.toFixed(1)} l/min`);
		} else if (c.hydraulicSharePct !== null) {
			metaParts.push(`${c.hydraulicSharePct.toFixed(0)} %`);
		}
		if (c.transitTimeMin !== null) {
			metaParts.push(`~${c.transitTimeMin.toFixed(1)} Min.`);
		}
		if (metaParts.length > 0) {
			const metaEl = document.createElement('span');
			metaEl.className = 'row-meta';
			metaEl.title = 'Rohrlänge · eingestellter Durchfluss (hydraulischer Richtwert) · rechnerische Umlaufzeit';
			metaEl.textContent = metaParts.join(' · ');
			nameWrap.appendChild(metaEl);
		}

		const badges = document.createElement('div');
		badges.className = 'badges';

		if (c.expectedArrivalTs !== null && c.expectedArrivalTs > 0) {
			const frontBadge = document.createElement('span');
			frontBadge.className = `pill ${c.frontArrived ? 'ok' : ''}`;
			frontBadge.textContent = c.frontArrived ? '✓ durchlaufen' : `Front ~${this._fmtClock(c.expectedArrivalTs)}`;
			badges.appendChild(frontBadge);
		}

		if (roomVal !== null) {
			const roomBadge = document.createElement('span');
			const rCls = rDiff !== null ? (rDiff >= 0.5 ? 'hot' : rDiff <= -0.5 ? 'cold' : 'ok') : '';
			roomBadge.className = `pill ${rCls}`;
			roomBadge.title = 'Ist-Raumtemperatur / Soll-Raumtemperatur';
			roomBadge.textContent =
				c.roomTarget !== null
					? `Raum ${roomVal.toFixed(1)}° / ${c.roomTarget.toFixed(1)}°`
					: `Raum ${roomVal.toFixed(1)}°`;
			badges.appendChild(roomBadge);
		}

		const statusBadge = document.createElement('span');
		statusBadge.className = `pill ${stMeta.cls}`;
		statusBadge.textContent = stMeta.short;
		badges.appendChild(statusBadge);

		top.appendChild(nameWrap);
		top.appendChild(badges);

		const barRow = document.createElement('div');
		barRow.className = 'bar-row';

		const rlText = document.createElement('span');
		rlText.title = 'Rücklauftemperatur dieses Kreises · Spreizung ΔT (Vorlauf minus Rücklauf)';
		rlText.textContent = `RL ${this._fmtTemp(retVal)} · ΔT ${spreadVal !== null ? `${spreadVal.toFixed(1)} K` : '–'}`;

		const track = document.createElement('div');
		track.className = 'bar-track';
		track.title = 'Abweichung vom durchschnittlichen Rücklauf (Mitte = 0 K, links = kühler, rechts = wärmer)';

		const center = document.createElement('div');
		center.className = 'bar-center';
		track.appendChild(center);

		if (dev !== null) {
			const clamped = Math.max(-3, Math.min(3, dev));
			const pct = (Math.abs(clamped) / 3) * 50;
			const fill = document.createElement('div');
			fill.className = 'bar-dev';
			fill.style.width = `${Math.max(2, pct).toFixed(1)}%`;
			fill.style.left = clamped >= 0 ? '50%' : `${(50 - pct).toFixed(1)}%`;
			fill.style.backgroundColor =
				Math.abs(dev) < 0.6 ? 'var(--lux-ok)' : dev > 0 ? 'var(--lux-hot)' : 'var(--lux-cold)';
			track.appendChild(fill);
		}

		const devText = document.createElement('span');
		devText.style.textAlign = 'right';
		devText.title = 'Abweichung dieses Rücklaufs zum Durchschnitt aller Heizkreise';
		devText.textContent = dev !== null ? `${dev >= 0 ? '+' : ''}${dev.toFixed(1)} K Ø` : '–';

		barRow.appendChild(rlText);
		barRow.appendChild(track);
		barRow.appendChild(devText);

		const foot = document.createElement('div');
		foot.className = 'row-foot';

		const recEl = document.createElement('span');
		recEl.textContent = recText;
		foot.appendChild(recEl);

		if (c.flowVelocityMs !== null) {
			const velEl = document.createElement('span');
			const isSlow = c.flowVelocityMs < 0.15;
			const isFast = c.flowVelocityMs > 0.5;
			if (isSlow || isFast) {
				velEl.className = 'vel-warn';
			}
			velEl.title = 'Wasservolumen im Heizkreis · Fließgeschwindigkeit (optimal 0,15–0,45 m/s)';
			const volTxt = c.waterVolumeL !== null ? `${c.waterVolumeL.toFixed(1)} l · ` : '';
			const hint = isSlow ? ' (langsam)' : isFast ? ' (Geräusch?)' : '';
			velEl.textContent = `${volTxt}${c.flowVelocityMs.toFixed(2)} m/s${hint}`;
			foot.appendChild(velEl);
		}

		row.appendChild(top);
		row.appendChild(barRow);
		row.appendChild(foot);
		return row;
	}

	_updateView() {
		const r = this._refs;
		if (!r.title) {
			return;
		}

		if (!this._modeInitialized && this._settings?.defaultMode) {
			this._viewMode = this._settings.defaultMode === 'live' ? 'live' : 'snapshot';
			this._modeInitialized = true;
		}

		r.title.textContent = this._settings?.title || 'Heizkreise & Thermischer Abgleich';
		r.btnSnapshot.classList.toggle('active', this._viewMode === 'snapshot');
		r.btnLive.classList.toggle('active', this._viewMode === 'live');
		r.btnIssues.classList.toggle('active', this._onlyIssues);

		let data = null;
		const raw = this._values.summaryJson;
		if (typeof raw === 'string' && raw.trim()) {
			try {
				data = JSON.parse(raw);
			} catch {
				data = null;
			}
		}

		const list = r.list;
		while (list.firstChild) {
			list.removeChild(list.firstChild);
		}

		if (!data || !Array.isArray(data.circuits) || data.circuits.length === 0) {
			r.subtitle.textContent = 'Heizkreis-Überwachung in den Adapter-Einstellungen aktivieren';
			r.kpiSupply.textContent = '–';
			r.kpiSupplySub.textContent = '';
			r.kpiAvg.textContent = '–';
			r.kpiMaxDiff.textContent = '';
			r.kpiFlow.textContent = '–';
			r.kpiFlowSub.textContent = '';
			r.kpiStable.textContent = 'Inaktiv';
			r.kpiStableSub.textContent = '';
			const empty = document.createElement('div');
			empty.className = 'empty';
			empty.textContent = 'Noch keine Heizkreise konfiguriert oder keine Messwerte vorhanden.';
			list.appendChild(empty);
			return;
		}

		const hasSnapshot =
			data.hasSnapshot === true ||
			(data.lastStableSnapshotTs > 0 && data.circuits.some(c => c.stableReturnTemp !== null));
		const isLiveMode = this._viewMode === 'live' || !hasSnapshot;

		const snapText = hasSnapshot
			? `Stabiler Snapshot: ${new Date(data.lastStableSnapshotTs).toLocaleString('de-DE')}`
			: 'Noch kein stabiler Heiztakt erfasst (zeige Live-Werte)';
		r.subtitle.textContent = this._viewMode === 'live' ? 'Live-Ansicht (aktuelle Echtzeitwerte)' : snapText;

		// KPI 1: Vorlauf / Rücklauf WP getrennt nach Modus
		const kpiSupplyVal = isLiveMode ? data.supplyTemp : (data.stableSupplyTemp ?? data.supplyTemp);
		const kpiWpReturnVal = isLiveMode ? data.wpReturnTemp : (data.stableWpReturnTemp ?? null);
		r.kpiSupplyLbl.textContent = isLiveMode ? 'Vorlauf WP (Live)' : 'Vorlauf WP (Snap)';
		r.kpiSupply.textContent = this._fmtTemp(kpiSupplyVal);
		if (kpiWpReturnVal !== null && kpiWpReturnVal !== undefined) {
			r.kpiSupplySub.textContent = `RL WP ${this._fmtTemp(kpiWpReturnVal)}`;
		} else {
			r.kpiSupplySub.textContent = isLiveMode ? '' : 'aus stabilem Takt';
		}

		// KPI 2: Ø RL & Max-Diff getrennt nach Modus
		const kpiAvgVal = isLiveMode
			? (data.liveAvgCircuitReturn ?? data.avgCircuitReturn)
			: (data.stableAvgCircuitReturn ?? data.avgCircuitReturn);
		const kpiMaxDiffVal = isLiveMode
			? (data.liveMaxReturnSpread ?? data.maxReturnSpread)
			: (data.stableMaxReturnSpread ?? data.maxReturnSpread);
		r.kpiAvgLbl.textContent = isLiveMode ? 'Ø RL (Live)' : 'Ø RL (Snapshot)';
		r.kpiAvg.textContent = this._fmtTemp(kpiAvgVal);
		r.kpiMaxDiff.textContent =
			kpiMaxDiffVal !== null && kpiMaxDiffVal !== undefined
				? `Max-Diff ${Number(kpiMaxDiffVal).toFixed(1)} K`
				: '';

		// KPI 3: Durchfluss getrennt nach Modus
		const flowLpm = isLiveMode ? data.totalFlowLpm : (data.stableTotalFlowLpm ?? data.totalFlowLpm);
		const flowLph = isLiveMode ? data.totalFlowLph : (data.stableTotalFlowLph ?? data.totalFlowLph);
		if (flowLpm !== null && flowLpm !== undefined) {
			r.kpiFlow.textContent = `${Number(flowLpm).toFixed(1)} l/min`;
			const srcHint = data.totalFlowSource === 'calculated' ? ' (ber.)' : '';
			r.kpiFlowSub.textContent = `${flowLph ?? Math.round(flowLpm * 60)} l/h${srcHint}`;
		} else {
			r.kpiFlow.textContent = '–';
			r.kpiFlowSub.textContent = 'Kein Durchfluss';
		}

		// KPI 4: Messphase (immer Live-Status der Anlage)
		if (data.isStableHeating) {
			r.kpiStable.textContent = 'Stabil ●';
			r.kpiStable.style.color = 'var(--lux-ok)';
			r.kpiStableSub.textContent = `ab ${data.effectiveStabilizeMin ?? 15} Min.`;
		} else if (data.heatingStartTs) {
			r.kpiStable.textContent = `${Math.floor(data.heatingElapsedMin ?? 0)} / ${data.effectiveStabilizeMin ?? 15} Min.`;
			r.kpiStable.style.color = 'var(--lux-warn)';
			r.kpiStableSub.textContent =
				data.maxTransitTimeMin > 0 ? `max. Laufzeit ${data.maxTransitTimeMin} m` : 'Heiztakt läuft';
		} else {
			r.kpiStable.textContent = 'Wartet';
			r.kpiStable.style.color = '';
			r.kpiStableSub.textContent =
				data.maxTransitTimeMin > 0 ? `Einschwingz. ${data.effectiveStabilizeMin} m` : 'Kein Heiztakt';
		}

		const visible = this._onlyIssues
			? data.circuits.filter(c => {
					const st = this._getCircuitStatus(c, isLiveMode);
					return st !== 'ok' && st !== 'waiting_cycle';
				})
			: data.circuits;
		if (visible.length === 0) {
			const empty = document.createElement('div');
			empty.className = 'empty';
			empty.textContent = 'Alle Heizkreise liegen aktuell im Zielbereich.';
			list.appendChild(empty);
			return;
		}

		const manifolds = Array.isArray(data.manifolds) ? data.manifolds : [];
		const hasGroups = manifolds.length > 0 && visible.some(c => c.manifold && c.manifold.trim() !== '');

		if (!hasGroups) {
			for (const c of visible) {
				list.appendChild(this._buildCircuitRow(c, isLiveMode));
			}
			return;
		}

		const renderedIds = new Set();

		for (const m of manifolds) {
			const mKey = m.name.trim().toLowerCase();
			const mCircuits = visible.filter(c => (c.manifold || '').trim().toLowerCase() === mKey);
			if (mCircuits.length === 0) {
				continue;
			}

			const group = document.createElement('div');
			group.className = 'group';

			const head = document.createElement('div');
			head.className = 'group-head';

			const gTitle = document.createElement('span');
			gTitle.className = 'group-title';
			gTitle.textContent = `Verteiler ${m.name}`;

			const mSupply = isLiveMode ? m.supplyTemp : (m.stableSupplyTemp ?? m.supplyTemp);
			const mDrop = isLiveMode ? m.supplyDropVsWp : (m.stableSupplyDropVsWp ?? null);
			const mAvgRet = isLiveMode
				? (m.liveAvgReturnTemp ?? m.avgReturnTemp)
				: (m.stableAvgReturnTemp ?? m.avgReturnTemp);

			const statsParts = [];
			if (mSupply !== null && mSupply !== undefined) {
				const dropTxt =
					mDrop !== null && mDrop !== undefined
						? ` (${mDrop >= 0 ? '+' : ''}${mDrop.toFixed(1)} K vs WP)`
						: '';
				statsParts.push(`VL ${this._fmtTemp(mSupply)}${dropTxt}`);
			}
			if (m.effectiveFlowLpm !== null && m.effectiveFlowLpm !== undefined) {
				statsParts.push(`${m.effectiveFlowLpm.toFixed(1)} l/min (${Math.round(m.effectiveFlowLpm * 60)} l/h)`);
			}
			if (mAvgRet !== null && mAvgRet !== undefined) {
				statsParts.push(`Ø RL ${this._fmtTemp(mAvgRet)}`);
			}

			const gStats = document.createElement('span');
			gStats.className = 'group-stats';
			gStats.textContent = statsParts.join(' · ');

			head.appendChild(gTitle);
			head.appendChild(gStats);
			group.appendChild(head);

			for (const c of mCircuits) {
				renderedIds.add(c.id);
				group.appendChild(this._buildCircuitRow(c, isLiveMode));
			}
			list.appendChild(group);
		}

		// Nicht zugeordnete Kreise am Ende anzeigen
		const unassigned = visible.filter(c => !renderedIds.has(c.id));
		if (unassigned.length > 0) {
			const group = document.createElement('div');
			group.className = 'group';

			const head = document.createElement('div');
			head.className = 'group-head';
			const gTitle = document.createElement('span');
			gTitle.className = 'group-title';
			gTitle.textContent = 'Weitere Heizkreise';
			head.appendChild(gTitle);
			group.appendChild(head);

			for (const c of unassigned) {
				group.appendChild(this._buildCircuitRow(c, isLiveMode));
			}
			list.appendChild(group);
		}
	}
}

if (!customElements.get('luxtronik-heating-circuits')) {
	customElements.define('luxtronik-heating-circuits', LuxtronikHeatingCircuits);
}
