/**
 * <luxtronik-pv-cockpit>
 * PV-Überschuss-Cockpit für `@iobroker/web-components`: zeigt Boost-Status,
 * Aktiv-Dauer, letzte Aktivierung, Netz-/Batterie-/WP-Leistung und Sensor-/Nachtsperr-Hinweise.
 */
import { LuxtronikBaseCard } from './luxtronik-base.js';

class LuxtronikPvCockpit extends LuxtronikBaseCard {
	static get stateMap() {
		return {
			pvBoost: 'Information.17_PV_Surplus.pv_boost_active',
			pvActiveSince: 'Information.17_PV_Surplus.pv_boost_active_since',
			pvLastActivation: 'Information.17_PV_Surplus.pv_boost_last_activation',
			pvStatusJson: 'Information.17_PV_Surplus.pv_status_json',
		};
	}

	_renderBase() {
		const tpl = document.createElement('template');
		tpl.innerHTML = `
			<style>
				:host {
					--lux-surface: rgba(127, 127, 127, 0.11);
					--lux-border: rgba(127, 127, 127, 0.24);
					--lux-pv: #eab308;
					--lux-ok: #22c55e;
					--lux-warn: #f59e0b;
					--lux-muted: rgba(148, 163, 184, 0.78);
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
					gap: 10px;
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
				.subtitle { font-size: 0.74rem; opacity: 0.72; }

				.pill {
					padding: 3px 9px;
					border-radius: 999px;
					font-size: 0.73rem;
					font-weight: 700;
					background: var(--lux-surface);
					border: 1px solid var(--lux-border);
					color: var(--lux-muted);
				}

				.pill.active {
					color: var(--lux-pv);
					border-color: rgba(234, 179, 8, 0.5);
					background: rgba(234, 179, 8, 0.16);
				}

				.pill.blocked {
					color: var(--lux-warn);
					border-color: rgba(245, 158, 11, 0.45);
					background: rgba(245, 158, 11, 0.14);
				}

				.grid {
					display: grid;
					grid-template-columns: repeat(3, minmax(0, 1fr));
					gap: 8px;
				}

				.tile {
					background: var(--lux-surface);
					border: 1px solid var(--lux-border);
					border-radius: 10px;
					padding: 8px 10px;
					display: flex;
					flex-direction: column;
					gap: 2px;
				}

				.lbl {
					font-size: 0.68rem;
					font-weight: 600;
					text-transform: uppercase;
					letter-spacing: 0.04em;
					opacity: 0.7;
				}

				.val {
					font-size: 1rem;
					font-weight: 700;
					font-variant-numeric: tabular-nums;
				}

				.box {
					background: var(--lux-surface);
					border: 1px solid var(--lux-border);
					border-radius: 10px;
					padding: 8px 10px;
					font-size: 0.76rem;
					line-height: 1.4;
					font-variant-numeric: tabular-nums;
				}

				.summary { font-weight: 600; }
				.diag { margin-top: 6px; font-size: 0.71rem; opacity: 0.78; }
				.hidden { display: none !important; }

				@media (max-width: 480px) {
					.grid { grid-template-columns: 1fr; }
				}
			</style>

			<div class="card">
				<div class="header">
					<div>
						<div class="title" data-ref="title">PV-Überschuss-Cockpit</div>
						<div class="subtitle" data-ref="subtitle">Überschuss & Boost-Status</div>
					</div>
					<span class="pill" data-ref="statusPill">Inaktiv</span>
				</div>

				<div class="grid">
					<div class="tile">
						<span class="lbl">Netto-Überschuss</span>
						<span class="val" data-ref="surplusVal">–</span>
					</div>
					<div class="tile">
						<span class="lbl">Aktiv seit</span>
						<span class="val" data-ref="sinceVal">–</span>
					</div>
					<div class="tile">
						<span class="lbl">Letzter Boost</span>
						<span class="val" data-ref="lastVal">–</span>
					</div>
				</div>

				<div class="box">
					<div class="summary" data-ref="summaryText">Kein aktiver PV-Boost</div>
					<div class="diag" data-ref="diagText">–</div>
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

		const v = this._values;
		const isBoost = this._toBool(v.pvBoost);
		const statusObj = this._parseJson(v.pvStatusJson, {});
		const info = statusObj && typeof statusObj === 'object' ? statusObj : {};
		const showDiag = this._settings?.showDiagnostics !== false;

		r.title.textContent = this._settings?.title || 'PV-Überschuss-Cockpit';

		const surplusW = this._toNum(info.surplusW ?? info.netSurplusW);
		if (r.surplusVal) {
			r.surplusVal.textContent = surplusW !== null ? `${Math.round(surplusW)} W` : '–';
		}

		if (r.sinceVal) {
			r.sinceVal.textContent = isBoost && v.pvActiveSince ? String(v.pvActiveSince) : '–';
		}

		if (r.lastVal) {
			r.lastVal.textContent = v.pvLastActivation ? String(v.pvLastActivation) : '–';
		}

		const isBlocked = Boolean(info.blocked || info.nightBlocked || info.sunBlocked);
		if (r.statusPill) {
			if (isBoost) {
				r.statusPill.textContent = 'PV-Boost aktiv';
				r.statusPill.className = 'pill active';
			} else if (isBlocked) {
				r.statusPill.textContent = 'Gesperrt';
				r.statusPill.className = 'pill blocked';
			} else {
				r.statusPill.textContent = 'Bereit / Inaktiv';
				r.statusPill.className = 'pill';
			}
		}

		if (r.summaryText) {
			const reason = info.reason || info.summary || info.statusText;
			if (typeof reason === 'string' && reason.trim()) {
				r.summaryText.textContent = reason.trim();
			} else {
				r.summaryText.textContent = isBoost
					? 'PV-Boost läuft aktuell zur Wärmepumpen-Nutzung.'
					: 'Kein aktiver PV-Boost.';
			}
		}

		if (r.diagText) {
			r.diagText.classList.toggle('hidden', !showDiag);
			if (showDiag) {
				const parts = [];
				if (info.gridW !== undefined && this._toNum(info.gridW) !== null) {
					parts.push(`Netz: ${Math.round(this._toNum(info.gridW))} W`);
				}
				if (info.batteryW !== undefined && this._toNum(info.batteryW) !== null) {
					parts.push(`Batterie: ${Math.round(this._toNum(info.batteryW))} W`);
				}
				if (info.hpPowerW !== undefined && this._toNum(info.hpPowerW) !== null) {
					parts.push(`WP: ${Math.round(this._toNum(info.hpPowerW))} W`);
				}
				if (info.blockReason) {
					parts.push(`Sperre: ${String(info.blockReason)}`);
				}
				r.diagText.textContent = parts.length > 0 ? parts.join(' · ') : 'Keine zusätzlichen Diagnosewerte';
			}
		}
	}
}

if (!customElements.get('luxtronik-pv-cockpit')) {
	customElements.define('luxtronik-pv-cockpit', LuxtronikPvCockpit);
}
