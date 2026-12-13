/**
 * <luxtronik-cop-cockpit>
 * Moderne COP-, EER-, JAZ- & Kosten-Übersicht (zeitgewichtete Stromkosten, ct/kWh Wärme,
 * Vergleich Heizen vs. Warmwasser) für `@iobroker/web-components`.
 */
import { LuxtronikBaseCard } from './luxtronik-base.js';

const MATRIX_ROWS = [
	{ key: 'total', label: 'Gesamt', icon: '⚡', color: '#22c55e', isWater: false, optional: false },
	{ key: 'heating', label: 'Heizen', icon: '🔥', color: '#f97316', isWater: false, optional: false },
	{ key: 'water', label: 'Warmwasser', icon: '💧', color: '#3b82f6', isWater: true, optional: false },
	{ key: 'cooling', label: 'Kühlen (EER)', icon: '❄️', color: '#38bdf8', isWater: false, optional: true },
];

const MATRIX_COLS = [
	{ key: 'today', label: 'Heute' },
	{ key: '7d', label: '7 Tage' },
	{ key: 'month', label: 'Monat' },
	{ key: 'year', label: 'Jahr' },
];

class LuxtronikCopCockpit extends LuxtronikBaseCard {
	static get stateMap() {
		return {
			total_today: 'Information.16_Efficiency.Total.cop_total_today',
			total_7d: 'Information.16_Efficiency.Total.cop_total_7d',
			total_month: 'Information.16_Efficiency.Total.cop_total_month',
			total_year: 'Information.16_Efficiency.Total.cop_total_year',
			heating_today: 'Information.16_Efficiency.Heating.cop_heating_today',
			heating_7d: 'Information.16_Efficiency.Heating.cop_heating_7d',
			heating_month: 'Information.16_Efficiency.Heating.cop_heating_month',
			heating_year: 'Information.16_Efficiency.Heating.cop_heating_year',
			water_today: 'Information.16_Efficiency.HotWater.cop_water_today',
			water_7d: 'Information.16_Efficiency.HotWater.cop_water_7d',
			water_month: 'Information.16_Efficiency.HotWater.cop_water_month',
			water_year: 'Information.16_Efficiency.HotWater.cop_water_year',
			cooling_today: 'Information.16_Efficiency.Cooling.cop_cooling_today',
			cooling_7d: 'Information.16_Efficiency.Cooling.cop_cooling_7d',
			cooling_month: 'Information.16_Efficiency.Cooling.cop_cooling_month',
			cooling_year: 'Information.16_Efficiency.Cooling.cop_cooling_year',
			costSummaryJson: 'Information.16_Efficiency.Costs.cost_summary_json',
			energyCooling: 'Information.13_Cooling.energy_cooling',
			thermalCooling: 'Information.13_Cooling.thermalenergy_cooling',
			hoursCooling: 'Information.13_Cooling.hours_cooling',
			mode: 'Information.08_OperatingState.WP_BZ_akt',
			heatPower: 'Information.12_SystemInfo.current_heat_output',
			heatPowerAlt: 'Information.09_ThermalEnergy.current_heat_output',
			elecPower: 'Information.12_SystemInfo.current_power_consumption',
			elecPowerAlt: 'Information.10_Energy.current_power_consumption',
			elecPowerExtAdapter: 'Information.10_Energy.power_consumption',
			thermalTotal: 'Information.09_ThermalEnergy.thermalenergy_total',
			energyTotal: 'Information.10_Energy.energy_total',
			vd1: 'Information.03_Outputs.VD1out',
			zw1: 'Information.03_Outputs.ZW1out',
			pvBoost: 'Information.17_PV_Surplus.pv_boost_active',
		};
	}

	constructor() {
		super();
		this._foreignSubs = [];
		this._foreignValues = {};
		this._foreignSig = '';
		this._foreignSeq = 0;
		this._adapterCfgSeq = 0;
		this._adapterCfgPrefix = '';
		this._adapterEnergyCfg = {
			wpPowerDp: '',
			wpPowerUnit: 'W',
			extElecKwhDp: '',
			extThermalKwhDp: '',
		};
		this._energyTrack = {
			elec: null,
			elecExt: null,
			thermal: null,
			thermalExt: null,
		};
	}

	set socket(value) {
		if (this.socket !== value) {
			this._unsubscribeForeign();
			this._adapterCfgPrefix = '';
		}
		super.socket = value;
		if (this._connected) {
			this._loadAdapterEnergyConfig(true);
			this._resubscribeForeign(true);
		}
	}

	get socket() {
		return super.socket;
	}

	set settings(value) {
		super.settings = value;
		if (this._connected) {
			this._loadAdapterEnergyConfig(false);
			this._resubscribeForeign(false);
		}
	}

	get settings() {
		return super.settings;
	}

	connectedCallback() {
		super.connectedCallback();
		this._loadAdapterEnergyConfig(true);
		this._resubscribeForeign(true);
	}

	disconnectedCallback() {
		this._unsubscribeForeign();
		super.disconnectedCallback();
	}

	_loadAdapterEnergyConfig(force = false) {
		const prefix = this._getInstancePrefix();
		if (!this.socket || !this._connected || !prefix) {
			return;
		}
		if (!force && prefix === this._adapterCfgPrefix) {
			return;
		}
		this._adapterCfgPrefix = prefix;
		const seq = ++this._adapterCfgSeq;

		if (typeof this.socket.getObject !== 'function') {
			return;
		}

		Promise.resolve(this.socket.getObject(`system.adapter.${prefix}`))
			.then(obj => {
				if (!this._connected || seq !== this._adapterCfgSeq) {
					return;
				}
				const n = obj && typeof obj.native === 'object' && obj.native ? obj.native : {};
				this._adapterEnergyCfg = {
					wpPowerDp: String(n.pv_wp_power_dp || '').trim(),
					wpPowerUnit: n.pv_wp_power_unit === 'kW' ? 'kW' : 'W',
					extElecKwhDp: n.cop_source_power === 'external' ? String(n.cop_oid_power_total || '').trim() : '',
					extThermalKwhDp:
						n.cop_source_thermal === 'external' ? String(n.cop_oid_thermal_total || '').trim() : '',
				};
				this._resubscribeForeign(false);
			})
			.catch(() => {});
	}

	_unsubscribeForeign() {
		this._foreignSeq++;
		if (this.socket && typeof this.socket.unsubscribeState === 'function') {
			for (const { oid, handler } of this._foreignSubs) {
				try {
					this.socket.unsubscribeState(oid, handler);
				} catch {
					/* ignore */
				}
			}
		}
		this._foreignSubs = [];
	}

	_resubscribeForeign(force = false) {
		const pairs = [];
		const aCfg = this._adapterEnergyCfg || {};
		if (aCfg.wpPowerDp) {
			pairs.push(['adapterWpPower', aCfg.wpPowerDp]);
		}
		if (aCfg.extElecKwhDp) {
			pairs.push(['adapterExtElecKwh', aCfg.extElecKwhDp]);
		}
		if (aCfg.extThermalKwhDp) {
			pairs.push(['adapterExtThermalKwh', aCfg.extThermalKwhDp]);
		}

		const sig = pairs.map(([k, o]) => `${k}=${o}`).join('|');
		if (!force && sig === this._foreignSig) {
			return;
		}
		this._foreignSig = sig;
		this._unsubscribeForeign();
		this._foreignValues = {};

		if (!this.socket || !this._connected || pairs.length === 0) {
			if (this._rendered && this._connected) {
				this._updateView();
			}
			return;
		}

		const oidToKeys = new Map();
		for (const [key, oid] of pairs) {
			if (!oidToKeys.has(oid)) {
				oidToKeys.set(oid, []);
			}
			oidToKeys.get(oid).push(key);
		}

		const seq = ++this._foreignSeq;
		for (const [oid, keys] of oidToKeys.entries()) {
			const handler = (_id, state) => {
				if (!this._connected || seq !== this._foreignSeq) {
					return;
				}
				const val = state ? state.val : null;
				for (const k of keys) {
					this._foreignValues[k] = val;
				}
				if (this._rendered) {
					this._updateView();
				}
			};
			this._foreignSubs.push({ oid, handler });

			if (typeof this.socket.subscribeState === 'function') {
				try {
					this.socket.subscribeState(oid, handler);
				} catch {
					/* ignore */
				}
			}
			if (typeof this.socket.getState === 'function') {
				Promise.resolve(this.socket.getState(oid))
					.then(state => {
						if (!this._connected || seq !== this._foreignSeq || !state) {
							return;
						}
						for (const k of keys) {
							this._foreignValues[k] = state.val;
						}
						if (this._rendered) {
							this._updateView();
						}
					})
					.catch(() => {});
			}
		}
	}

	_toWatts(val, explicitUnit = null) {
		const n = this._toNum(val);
		if (n === null || n <= 0) {
			return null;
		}
		if (explicitUnit === 'kW') {
			return n * 1000;
		}
		if (explicitUnit === 'W') {
			return n;
		}
		return n < 30 ? n * 1000 : n;
	}

	_derivePowerFromCounter(slot, kwhVal, isRunning) {
		const cur = this._toNum(kwhVal);
		const now = Date.now();
		if (cur === null || cur < 0) {
			return null;
		}
		if (!isRunning) {
			this._energyTrack[slot] = { val: cur, ts: now, anchored: false, derivedW: null, derivedTs: 0 };
			return null;
		}
		const rec = this._energyTrack[slot];
		if (!rec) {
			this._energyTrack[slot] = { val: cur, ts: now, anchored: false, derivedW: null, derivedTs: 0 };
			return null;
		}
		if (cur > rec.val) {
			if (!rec.anchored) {
				rec.val = cur;
				rec.ts = now;
				rec.anchored = true;
				return null;
			}
			const dtSec = (now - rec.ts) / 1000;
			const deltaKwh = cur - rec.val;
			if (dtSec >= 5 && dtSec <= 900) {
				const watts = (deltaKwh * 3600000) / dtSec;
				if (watts >= 40 && watts <= 30000) {
					rec.derivedW = watts;
					rec.derivedTs = now;
				}
			}
			rec.val = cur;
			rec.ts = now;
		} else if (cur < rec.val) {
			rec.val = cur;
			rec.ts = now;
			rec.anchored = false;
		}

		if (rec.derivedW !== null && now - rec.derivedTs <= 600000) {
			return rec.derivedW;
		}
		return null;
	}

	_copColor(val, isWater) {
		if (val === null || val <= 0) {
			return 'rgba(148, 163, 184, 0.35)';
		}
		if (isWater) {
			if (val < 2.0) {
				return '#ef4444';
			}
			if (val < 2.6) {
				return '#f59e0b';
			}
			if (val < 3.3) {
				return '#22c55e';
			}
			return '#06b6d4';
		}
		if (val < 2.5) {
			return '#ef4444';
		}
		if (val < 3.4) {
			return '#f59e0b';
		}
		if (val < 4.3) {
			return '#22c55e';
		}
		return '#06b6d4';
	}

	_fmtEur(val) {
		const n = this._toNum(val);
		if (n === null) {
			return '–';
		}
		return `${n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
	}

	_fmtCt(val) {
		const n = this._toNum(val);
		if (n === null) {
			return '–';
		}
		return `${n.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ct/kWh`;
	}

	_renderBase() {
		const headerCols = MATRIX_COLS.map(c => `<div class="col-head">${c.label}</div>`).join('');
		const rowCards = MATRIX_ROWS.map(row => {
			const cells = MATRIX_COLS.map(col => {
				const id = `${row.key}_${col.key}`;
				return `
					<div class="cell">
						<div class="cell-val" data-ref="val_${id}">–</div>
						<div class="bar-track"><div class="bar-fill" data-ref="bar_${id}"></div></div>
					</div>
				`;
			}).join('');
			const cls = row.optional ? 'row-card hidden' : 'row-card';
			return `
				<div class="${cls}" data-ref="row_${row.key}" style="--row-accent:${row.color}">
					<div class="row-label">
						<span class="row-icon">${row.icon}</span>
						<span>${row.label}</span>
					</div>
					${cells}
				</div>
			`;
		}).join('');

		const tpl = document.createElement('template');
		tpl.innerHTML = `
			<style>
				:host {
					--lux-surface: rgba(127, 127, 127, 0.11);
					--lux-surface-soft: rgba(127, 127, 127, 0.07);
					--lux-border: rgba(127, 127, 127, 0.22);
					--lux-pv: #eab308;
					--lux-ok: #22c55e;
					--lux-cool: #38bdf8;
					--lux-hz: #f97316;
					--lux-ww: #3b82f6;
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
				.badges { display: flex; gap: 6px; align-items: center; }

				.pill {
					padding: 3px 9px;
					border-radius: 999px;
					font-size: 0.73rem;
					font-weight: 700;
					background: var(--lux-surface);
					border: 1px solid var(--lux-border);
					font-variant-numeric: tabular-nums;
				}

				.pill.live { color: var(--lux-ok); border-color: rgba(34, 197, 94, 0.45); background: rgba(34, 197, 94, 0.14); }
				.pill.cool { color: var(--lux-cool); border-color: rgba(56, 189, 248, 0.45); background: rgba(56, 189, 248, 0.14); }
				.pill.pv { color: var(--lux-pv); border-color: rgba(234, 179, 8, 0.45); background: rgba(234, 179, 8, 0.14); }
				.hidden { display: none !important; }

				.hero-grid {
					display: grid;
					grid-template-columns: repeat(3, minmax(0, 1fr));
					gap: 8px;
				}

				.kpi {
					background: var(--lux-surface);
					border: 1px solid var(--lux-border);
					border-radius: 10px;
					padding: 8px 10px;
					display: flex;
					flex-direction: column;
					gap: 2px;
				}

				.kpi.highlight {
					border-color: rgba(34, 197, 94, 0.4);
					background: rgba(34, 197, 94, 0.1);
				}

				.kpi-lbl {
					font-size: 0.68rem;
					font-weight: 600;
					text-transform: uppercase;
					letter-spacing: 0.04em;
					opacity: 0.7;
				}

				.kpi-val {
					font-size: 1.05rem;
					font-weight: 700;
					font-variant-numeric: tabular-nums;
				}

				.kpi.highlight .kpi-val { color: var(--lux-ok); }

				.col-heads {
					display: grid;
					grid-template-columns: minmax(104px, 1.25fr) repeat(4, minmax(52px, 1fr));
					gap: 6px;
					padding: 0 10px;
				}

				.col-head {
					font-size: 0.68rem;
					font-weight: 700;
					opacity: 0.65;
					text-transform: uppercase;
					text-align: center;
					letter-spacing: 0.04em;
				}

				.rows-wrap {
					display: flex;
					flex-direction: column;
					gap: 8px;
				}

				.row-card {
					display: grid;
					grid-template-columns: minmax(104px, 1.25fr) repeat(4, minmax(52px, 1fr));
					gap: 6px;
					align-items: center;
					background: var(--lux-surface);
					border: 1px solid var(--lux-border);
					border-left: 3px solid var(--row-accent);
					border-radius: 10px;
					padding: 8px 10px;
				}

				.row-label {
					display: flex;
					align-items: center;
					gap: 6px;
					font-size: 0.82rem;
					font-weight: 600;
				}

				.row-icon { font-size: 0.88rem; }

				.cell {
					background: var(--lux-surface-soft);
					border-radius: 8px;
					padding: 6px 6px 5px;
					display: flex;
					flex-direction: column;
					gap: 4px;
					align-items: center;
				}

				.cell-val {
					font-size: 0.94rem;
					font-weight: 700;
					font-variant-numeric: tabular-nums;
				}

				.bar-track {
					width: 100%;
					height: 4px;
					border-radius: 999px;
					background: rgba(127, 127, 127, 0.22);
					overflow: hidden;
				}

				.bar-fill {
					height: 100%;
					width: 0%;
					border-radius: 999px;
					transition: width 0.35s ease, background-color 0.35s ease;
				}

				.cost-section {
					border-top: 1px solid var(--lux-border);
					padding-top: 9px;
					display: flex;
					flex-direction: column;
					gap: 7px;
				}

				.cost-head {
					display: flex;
					justify-content: space-between;
					align-items: center;
					gap: 8px;
					flex-wrap: wrap;
					font-size: 0.72rem;
				}

				.cost-title { font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; opacity: 0.78; }
				.cost-tariff { opacity: 0.76; font-variant-numeric: tabular-nums; }

				.cost-grid {
					display: grid;
					grid-template-columns: repeat(3, minmax(0, 1fr));
					gap: 7px;
				}

				.cost-card {
					background: var(--lux-surface);
					border: 1px solid var(--lux-border);
					border-radius: 9px;
					padding: 7px 9px;
					display: flex;
					flex-direction: column;
					gap: 2px;
				}

				.cost-sub {
					font-size: 0.69rem;
					opacity: 0.74;
					font-variant-numeric: tabular-nums;
				}

				.compare-grid {
					display: grid;
					grid-template-columns: repeat(2, minmax(0, 1fr));
					gap: 7px;
				}

				.compare-card {
					background: var(--lux-surface);
					border: 1px solid var(--lux-border);
					border-left: 3px solid var(--cmp-accent);
					border-radius: 9px;
					padding: 6px 9px;
					display: flex;
					justify-content: space-between;
					align-items: center;
					gap: 8px;
					font-size: 0.74rem;
					font-variant-numeric: tabular-nums;
				}

				.compare-left { font-weight: 600; }
				.compare-right { text-align: right; display: flex; flex-direction: column; gap: 1px; }
			</style>

			<div class="card">
				<div class="header">
					<div>
						<div class="title" data-ref="title">Effizienz / COP</div>
						<div class="subtitle" data-ref="subtitle">Arbeitszahlen nach Zeitraum</div>
					</div>
					<div class="badges">
						<span class="pill pv hidden" data-ref="pvBadge">PV-Boost</span>
						<span class="pill" data-ref="liveCopBadge">Standby</span>
					</div>
				</div>

				<div class="hero-grid">
					<div class="kpi highlight">
						<span class="kpi-lbl">Gesamt-JAZ</span>
						<span class="kpi-val" data-ref="lifetimeJaz">–</span>
					</div>
					<div class="kpi">
						<span class="kpi-lbl">Wärme ges.</span>
						<span class="kpi-val" data-ref="thermalTotal">–</span>
					</div>
					<div class="kpi">
						<span class="kpi-lbl">Strom ges.</span>
						<span class="kpi-val" data-ref="energyTotal">–</span>
					</div>
				</div>

				<div class="col-heads">
					<div></div>
					${headerCols}
				</div>

				<div class="rows-wrap">${rowCards}</div>

				<div class="cost-section hidden" data-ref="costSection">
					<div class="cost-head">
						<span class="cost-title">Strom- & Wärmekosten</span>
						<span class="cost-tariff" data-ref="costTariff">–</span>
					</div>

					<div class="cost-grid">
						<div class="cost-card">
							<span class="kpi-lbl">Heute</span>
							<span class="kpi-val" data-ref="costToday">–</span>
							<span class="cost-sub" data-ref="costTodayHeat">Wärme: –</span>
						</div>
						<div class="cost-card">
							<span class="kpi-lbl">Monat</span>
							<span class="kpi-val" data-ref="costMonth">–</span>
							<span class="cost-sub" data-ref="costMonthHeat">Wärme: –</span>
						</div>
						<div class="cost-card">
							<span class="kpi-lbl">Jahr</span>
							<span class="kpi-val" data-ref="costYear">–</span>
							<span class="cost-sub" data-ref="costYearHeat">Wärme: –</span>
						</div>
					</div>

					<div class="compare-grid">
						<div class="compare-card" style="--cmp-accent: var(--lux-hz)">
							<span class="compare-left">🔥 Heizen (Monat)</span>
							<div class="compare-right">
								<strong data-ref="cmpHzEur">–</strong>
								<span class="cost-sub" data-ref="cmpHzHeat">–</span>
							</div>
						</div>
						<div class="compare-card" style="--cmp-accent: var(--lux-ww)">
							<span class="compare-left">💧 Warmwasser (Monat)</span>
							<div class="compare-right">
								<strong data-ref="cmpWwEur">–</strong>
								<span class="cost-sub" data-ref="cmpWwHeat">–</span>
							</div>
						</div>
					</div>
				</div>
			</div>
		`;
		this.shadowRoot.appendChild(tpl.content.cloneNode(true));
	}

	_updateCosts() {
		const r = this._refs;
		if (!r.costSection) {
			return;
		}
		if (this._settings?.showCosts === false) {
			r.costSection.classList.add('hidden');
			return;
		}

		const data = this._parseJson(this._values.costSummaryJson, null);
		if (!data || typeof data !== 'object' || !data.enabled || !data.categories?.Total) {
			r.costSection.classList.add('hidden');
			return;
		}

		r.costSection.classList.remove('hidden');

		const p = data.pricing && typeof data.pricing === 'object' ? data.pricing : {};
		const effPrice = this._toNum(p.effectivePriceEurPerKwh);
		const effCt = effPrice !== null ? (effPrice * 100).toFixed(1).replace('.', ',') : '–';
		const feedInPrice = this._toNum(p.feedInTariffEurPerKwh);
		const pvShare = this._toNum(p.currentPvShare);
		const pvSuffix =
			p.pvTariffActive && pvShare !== null && pvShare > 0 && feedInPrice !== null
				? ` (PV ${Math.round(pvShare * 100)} % @ ${(feedInPrice * 100).toFixed(1).replace('.', ',')} ct)`
				: '';
		const srcLabel = p.source === 'external' ? (p.usedFallbackPrice ? 'Fallback' : 'Dynamisch') : 'Fix';
		if (r.costTariff) {
			r.costTariff.textContent = `Tarif (${srcLabel}): ${effCt} ct/kWh${pvSuffix}`;
		}

		const tot = data.categories.Total;
		if (r.costToday) {
			r.costToday.textContent = this._fmtEur(tot.today?.costEur);
		}
		if (r.costTodayHeat) {
			r.costTodayHeat.textContent = `Wärme: ${this._fmtCt(tot.today?.heatCostCtPerKwh)}`;
		}

		if (r.costMonth) {
			r.costMonth.textContent = this._fmtEur(tot.month?.costEur);
		}
		if (r.costMonthHeat) {
			r.costMonthHeat.textContent = `Wärme: ${this._fmtCt(tot.month?.heatCostCtPerKwh)}`;
		}

		if (r.costYear) {
			r.costYear.textContent = this._fmtEur(tot.year?.costEur);
		}
		if (r.costYearHeat) {
			r.costYearHeat.textContent = `Wärme: ${this._fmtCt(tot.year?.heatCostCtPerKwh)}`;
		}

		const hzMonth = data.categories.Heating?.month;
		const wwMonth = data.categories.HotWater?.month;

		if (r.cmpHzEur) {
			r.cmpHzEur.textContent = `${this._fmtEur(hzMonth?.costEur)} (Heute ${this._fmtEur(data.categories.Heating?.today?.costEur)})`;
		}
		if (r.cmpHzHeat) {
			r.cmpHzHeat.textContent = `Wärme: ${this._fmtCt(hzMonth?.heatCostCtPerKwh)}`;
		}

		if (r.cmpWwEur) {
			r.cmpWwEur.textContent = `${this._fmtEur(wwMonth?.costEur)} (Heute ${this._fmtEur(data.categories.HotWater?.today?.costEur)})`;
		}
		if (r.cmpWwHeat) {
			r.cmpWwHeat.textContent = `Wärme: ${this._fmtCt(wwMonth?.heatCostCtPerKwh)}`;
		}
	}

	_updateView() {
		const r = this._refs;
		if (!r.title) {
			return;
		}

		const v = this._values;
		const maxScale = Math.max(3, this._toNum(this._settings?.maxScale) ?? 5.5);
		const allowCooling = this._settings?.showCooling !== false;
		const isCoolingMode = this._toNum(v.mode) === 7;

		r.title.textContent = this._settings?.title || 'Effizienz / COP';
		if (r.pvBadge) {
			r.pvBadge.classList.toggle('hidden', !this._toBool(v.pvBoost));
		}

		const vd1 = this._toBool(v.vd1);
		const zw1 = this._toBool(v.zw1);
		const isRunning = vd1 || zw1;

		const derivedExtThermalW = this._derivePowerFromCounter(
			'thermalExt',
			this._foreignValues.adapterExtThermalKwh,
			isRunning,
		);
		const derivedThermalW = this._derivePowerFromCounter('thermal', v.thermalTotal, isRunning);
		const derivedExtElecW = this._derivePowerFromCounter(
			'elecExt',
			this._foreignValues.adapterExtElecKwh,
			isRunning,
		);
		const derivedElecW = this._derivePowerFromCounter('elec', v.energyTotal, isRunning);

		const heatW = isRunning
			? (this._toWatts(v.heatPower) ?? this._toWatts(v.heatPowerAlt) ?? derivedExtThermalW ?? derivedThermalW)
			: null;

		const elecW =
			this._toWatts(this._foreignValues.adapterWpPower, this._adapterEnergyCfg?.wpPowerUnit) ??
			this._toWatts(v.elecPower) ??
			this._toWatts(v.elecPowerAlt) ??
			this._toWatts(v.elecPowerExtAdapter) ??
			derivedExtElecW ??
			derivedElecW;

		if (r.liveCopBadge && r.subtitle) {
			if (isRunning && heatW !== null && heatW > 0 && elecW !== null && elecW > 50) {
				const liveRatio = heatW / elecW;
				if (isCoolingMode) {
					r.liveCopBadge.textContent = `Live EER ${liveRatio.toFixed(2)}`;
					r.liveCopBadge.className = 'pill cool';
					r.subtitle.textContent = `${(heatW / 1000).toFixed(2)} kW Kälte / ${(elecW / 1000).toFixed(2)} kW el.`;
				} else {
					r.liveCopBadge.textContent = `Live COP ${liveRatio.toFixed(2)}`;
					r.liveCopBadge.className = 'pill live';
					r.subtitle.textContent = `${(heatW / 1000).toFixed(2)} kW th. / ${(elecW / 1000).toFixed(2)} kW el.`;
				}
			} else if (isCoolingMode) {
				r.liveCopBadge.textContent = 'Kühlbetrieb aktiv';
				r.liveCopBadge.className = 'pill cool';
				r.subtitle.textContent = 'Arbeitszahlen nach Zeitraum (Kühlen / EER)';
			} else {
				r.liveCopBadge.textContent = vd1 ? 'Verdichter aktiv' : 'Standby';
				r.liveCopBadge.className = 'pill';
				r.subtitle.textContent = 'Arbeitszahlen nach Zeitraum';
			}
		}

		const hasCoolingData =
			isCoolingMode ||
			[
				this._toNum(v.cooling_today),
				this._toNum(v.cooling_7d),
				this._toNum(v.cooling_month),
				this._toNum(v.cooling_year),
				this._toNum(v.energyCooling),
				this._toNum(v.thermalCooling),
				this._toNum(v.hoursCooling),
			].some(val => val !== null && val > 0);

		if (r.row_cooling) {
			r.row_cooling.classList.toggle('hidden', !(allowCooling && hasCoolingData));
		}

		for (const row of MATRIX_ROWS) {
			for (const col of MATRIX_COLS) {
				const id = `${row.key}_${col.key}`;
				const num = this._toNum(v[id]);
				const valEl = r[`val_${id}`];
				const barEl = r[`bar_${id}`];

				if (valEl && barEl) {
					if (num !== null && num > 0) {
						valEl.textContent = num.toFixed(2);
						const scale = row.isWater ? Math.min(maxScale, 4.2) : maxScale;
						const pct = Math.max(5, Math.min(100, (num / scale) * 100));
						barEl.style.width = `${pct.toFixed(0)}%`;
						barEl.style.backgroundColor = this._copColor(num, row.isWater);
					} else {
						valEl.textContent = '–';
						barEl.style.width = '0%';
						barEl.style.backgroundColor = 'transparent';
					}
				}
			}
		}

		const th = this._toNum(this._foreignValues.adapterExtThermalKwh) ?? this._toNum(v.thermalTotal);
		const el = this._toNum(this._foreignValues.adapterExtElecKwh) ?? this._toNum(v.energyTotal);
		if (r.thermalTotal) {
			r.thermalTotal.textContent = th !== null ? `${Math.round(th).toLocaleString('de-DE')} kWh` : '–';
		}
		if (r.energyTotal) {
			r.energyTotal.textContent = el !== null ? `${Math.round(el).toLocaleString('de-DE')} kWh` : '–';
		}
		if (r.lifetimeJaz) {
			r.lifetimeJaz.textContent = th !== null && el !== null && el > 0 ? (th / el).toFixed(2) : '–';
		}

		this._updateCosts();
	}
}

if (!customElements.get('luxtronik-cop-cockpit')) {
	customElements.define('luxtronik-cop-cockpit', LuxtronikCopCockpit);
}
