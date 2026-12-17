/**
 * <luxtronik-cop-cockpit>
 * V2-Effizienz-, COP-/EER-, JAZ- & Kosten-Übersicht für `@iobroker/web-components`.
 * Nutzt `live_quality_json` für gemessene vs. geschätzte Leistung inkl. Messfenster,
 * schaltet auf schmalen Kacheln automatisch auf eine kompakte Einzelzeitraum-Ansicht um
 * und unterstützt negative Strompreise, Fallback-Tarife sowie Kühlbetrieb (EER / Kälte).
 */
import {
	LUX_COLORS,
	LUX_DESIGN_STYLES,
	LuxtronikBaseCard,
	luxAgeText,
	luxBadge,
	luxEsc,
	luxFmt,
	luxIcon,
	luxPower,
} from './luxtronik-base.js';

const MATRIX_ROWS = [
	{ key: 'total', label: 'Gesamt', color: LUX_COLORS.emerald, isWater: false, optional: false },
	{ key: 'heating', label: 'Heizen', color: LUX_COLORS.heat, isWater: false, optional: false },
	{ key: 'water', label: 'Warmwasser', color: LUX_COLORS.water, isWater: true, optional: false },
	{ key: 'cooling', label: 'Kühlen (EER)', color: LUX_COLORS.defrost, isWater: false, optional: true },
];

const PERIODS = [
	{ key: 'today', label: 'Heute' },
	{ key: '7d', label: '7 Tage' },
	{ key: 'month', label: 'Monat' },
	{ key: 'year', label: 'Jahr' },
];

class LuxtronikCopCockpit extends LuxtronikBaseCard {
	static get defaultAccent() {
		return 'blue';
	}

	static get stateMap() {
		return {
			connected: 'info.connection',
			lastUpdate: 'info.lastUpdate',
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
			liveThermalPower: 'Information.16_Efficiency.Live.live_thermal_power',
			liveElectricalPower: 'Information.16_Efficiency.Live.live_electrical_power',
			liveCop: 'Information.16_Efficiency.Live.live_cop',
			liveQualityJson: 'Information.16_Efficiency.Live.live_quality_json',
			lifetimeJaz: 'Information.16_Efficiency.Live.lifetime_jaz',
			costSummaryJson: 'Information.16_Efficiency.Costs.cost_summary_json',
			energyCooling: 'Information.13_Cooling.energy_cooling',
			thermalCooling: 'Information.13_Cooling.thermalenergy_cooling',
			hoursCooling: 'Information.13_Cooling.hours_cooling',
			mode: 'Information.08_OperatingState.WP_BZ_akt',
			thermalTotal: 'Information.09_ThermalEnergy.thermalenergy_total',
			energyTotal: 'Information.10_Energy.energy_total',
			vd1: 'Information.03_Outputs.VD1out',
			zw1: 'Information.03_Outputs.ZW1out',
			pvBoost: 'Information.17_PV_Surplus.pv_boost_active',
		};
	}

	constructor() {
		super();
		this._activePeriod = 'today';
		this._freshnessTimer = null;
	}

	connectedCallback() {
		super.connectedCallback();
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
		if (this._freshnessTimer) {
			globalThis.clearInterval(this._freshnessTimer);
			this._freshnessTimer = null;
		}
		super.disconnectedCallback();
	}

	/**
	 * Parst einen Zeitstempel (`info.lastUpdate` oder JSON-Timestamp) in Millisekunden.
	 *
	 * @param {unknown} raw - Zeitstempel-Rohwert.
	 * @returns {number | null} Unix-Zeitstempel in ms oder null.
	 */
	_parseTimestampMs(raw) {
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

	/**
	 * Liefert Farbe und Klartext-Einordnung für einen COP-/EER-Wert (Zugänglichkeit nicht allein über Farben).
	 *
	 * @param {number | null} val - COP/EER-Wert.
	 * @param {boolean} isWater - True für Warmwasser-Skala.
	 * @returns {{ color: string, rating: string }} Balkenfarbe und Textbewertung.
	 */
	_evaluateCop(val, isWater) {
		if (val === null || val <= 0) {
			return { color: 'transparent', rating: 'keine Daten' };
		}
		if (isWater) {
			if (val < 2.0) {
				return { color: LUX_COLORS.bad, rating: 'niedrig' };
			}
			if (val < 2.6) {
				return { color: LUX_COLORS.heat, rating: 'mittel' };
			}
			if (val < 3.3) {
				return { color: LUX_COLORS.emerald, rating: 'gut' };
			}
			return { color: LUX_COLORS.defrost, rating: 'sehr gut' };
		}
		if (val < 2.5) {
			return { color: LUX_COLORS.bad, rating: 'niedrig' };
		}
		if (val < 3.4) {
			return { color: LUX_COLORS.heat, rating: 'mittel' };
		}
		if (val < 4.3) {
			return { color: LUX_COLORS.emerald, rating: 'gut' };
		}
		return { color: LUX_COLORS.defrost, rating: 'sehr gut' };
	}

	/**
	 * Formatiert Euro-Beträge inkl. sauberem Vorzeichen für negative Kosten/Vergütungen.
	 *
	 * @param {unknown} val - Betrag in EUR.
	 * @returns {string} Formatierter Betrag oder Gedankenstrich.
	 */
	_fmtEur(val) {
		const n = this._toNum(val);
		if (n === null) {
			return '\u2013';
		}
		const sign = n < 0 ? '\u2212' : '';
		return `${sign}${luxFmt(Math.abs(n), 2, '€')}`;
	}

	/**
	 * Formatiert ct/kWh-Preise inkl. negativer Börsenpreise.
	 *
	 * @param {unknown} val - Preis in ct/kWh.
	 * @returns {string} Formatierter Preis oder Gedankenstrich.
	 */
	_fmtCt(val) {
		const n = this._toNum(val);
		if (n === null) {
			return '\u2013';
		}
		const sign = n < 0 ? '\u2212' : '';
		return `${sign}${luxFmt(Math.abs(n), 1, 'ct/kWh')}`;
	}

	/**
	 * Liest Qualitäts- und Messfenster-Informationen aus `live_quality_json`.
	 *
	 * @returns {{
	 *   hasJson: boolean,
	 *   thermalEstimated: boolean,
	 *   electricalEstimated: boolean,
	 *   windowSec: number | null,
	 *   methodLabel: string,
	 *   measurementStart: string,
	 *   quality: string
	 * }} Geparste Live-Qualität.
	 */
	_readLiveQuality() {
		const meta = this._getStateMeta('liveQualityJson', { staleAfterSec: 0 });
		const parsed = meta.isMissing || meta.isError ? null : this._parseJson(meta.confirmedVal, null);
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
			return {
				hasJson: false,
				thermalEstimated: false,
				electricalEstimated: false,
				windowSec: null,
				methodLabel: 'Live-Messung',
				measurementStart: '',
				quality: meta.isError ? 'error' : 'confirmed',
			};
		}

		const obj = parsed;
		const thSrc = String(obj.thermalSource || obj.thermalMethod || obj.thermal_source || '').toLowerCase();
		const elSrc = String(obj.electricalSource || obj.electricalMethod || obj.electrical_source || '').toLowerCase();

		const thermalEstimated =
			obj.thermalEstimated === true ||
			obj.isEstimated === true ||
			obj.estimated === true ||
			thSrc.includes('est') ||
			thSrc.includes('approx') ||
			thSrc.includes('delta') ||
			thSrc.includes('schätz') ||
			thSrc.includes('hydraulic');

		const electricalEstimated =
			obj.electricalEstimated === true ||
			elSrc.includes('est') ||
			elSrc.includes('approx') ||
			elSrc.includes('delta') ||
			elSrc.includes('schätz');

		const windowSec =
			this._toNum(obj.windowSec) ??
			this._toNum(obj.sampleWindowSec) ??
			this._toNum(obj.measurementWindowSec) ??
			this._toNum(obj.window_sec);

		const startTs = this._parseTimestampMs(
			obj.jazStartTs ?? obj.measurementStartTs ?? obj.startedAt ?? obj.sinceTs ?? obj.since,
		);
		const measurementStart = startTs
			? new Date(startTs).toLocaleDateString('de-DE')
			: typeof obj.measurementStart === 'string'
				? obj.measurementStart.trim()
				: '';

		const isEstimated = thermalEstimated || electricalEstimated;
		const winSuffix = windowSec !== null && windowSec > 0 ? ` · Fenster ${Math.round(windowSec)} s` : '';
		const methodLabel = `${isEstimated ? 'Geschätzt' : 'Gemessen'}${winSuffix}`;

		return {
			hasJson: true,
			thermalEstimated,
			electricalEstimated,
			windowSec,
			methodLabel,
			measurementStart,
			quality: isEstimated ? 'estimated' : 'confirmed',
		};
	}

	_renderBase() {
		const periodButtons = PERIODS.map(
			p => `<button type="button" data-period="${p.key}" aria-pressed="${p.key === 'today'}">${p.label}</button>`,
		).join('');

		const matrixHeads = PERIODS.map(
			p => `<div class="cop-col-head" data-ref="colHead_${p.key}">${p.label}</div>`,
		).join('');

		const matrixRowsHtml = MATRIX_ROWS.map(row => {
			const cells = PERIODS.map(col => {
				const id = `${row.key}_${col.key}`;
				return `
					<div class="cop-cell" data-ref="cell_${id}">
						<strong class="cop-cell-val" data-ref="val_${id}">\u2013</strong>
						<div class="cop-bar-track"><i data-ref="bar_${id}"></i></div>
					</div>
				`;
			}).join('');
			return `
				<div class="cop-matrix-row${row.optional ? ' hidden' : ''}" data-ref="mrow_${row.key}">
					<div class="cop-row-label">
						<i class="lux-swatch" style="background:${row.color}"></i>
						<span>${luxEsc(row.label)}</span>
					</div>
					${cells}
				</div>
			`;
		}).join('');

		const compactRowsHtml = MATRIX_ROWS.map(
			row => `
				<div class="cop-compact-item${row.optional ? ' hidden' : ''}" data-ref="crow_${row.key}">
					<div class="lux-split">
						<span class="cop-row-label">
							<i class="lux-swatch" style="background:${row.color}"></i>
							<span>${luxEsc(row.label)}</span>
						</span>
						<span class="cop-compact-right">
							<strong data-ref="cval_${row.key}">\u2013</strong>
							<span class="lux-tiny lux-muted" data-ref="crating_${row.key}"></span>
						</span>
					</div>
					<div class="cop-bar-track"><i data-ref="cbar_${row.key}"></i></div>
				</div>
			`,
		).join('');

		const tpl = document.createElement('template');
		tpl.innerHTML = `
			<style>
				${LUX_DESIGN_STYLES}

				.cop-toolbar {
					margin-bottom: 14px;
				}

				.cop-live-strip {
					display: grid;
					grid-template-columns: repeat(3, minmax(0, 1fr));
					gap: 10px;
					margin-bottom: 14px;
				}

				.cop-matrix-wrap {
					margin-top: 14px;
					display: flex;
					flex-direction: column;
					gap: 7px;
				}

				.cop-matrix-heads {
					display: grid;
					grid-template-columns: minmax(104px, 1.3fr) repeat(4, minmax(56px, 1fr));
					gap: 6px;
					padding: 0 10px;
				}

				.cop-col-head {
					font-size: 10px;
					font-weight: 700;
					text-transform: uppercase;
					letter-spacing: 0.4px;
					color: var(--lux-muted);
					text-align: center;
				}
				.cop-col-head.active {
					color: var(--lux-accent);
				}

				.cop-matrix-row {
					display: grid;
					grid-template-columns: minmax(104px, 1.3fr) repeat(4, minmax(56px, 1fr));
					gap: 6px;
					align-items: center;
					background: var(--lux-soft);
					border: 1px solid var(--lux-line);
					border-radius: 12px;
					padding: 8px 10px;
				}

				.cop-row-label {
					display: inline-flex;
					align-items: center;
					gap: 7px;
					font-size: 12px;
					font-weight: 650;
					min-width: 0;
				}

				.cop-cell {
					background: var(--lux-surface);
					border: 1px solid transparent;
					border-radius: 8px;
					padding: 6px 6px 5px;
					display: flex;
					flex-direction: column;
					align-items: center;
					gap: 4px;
					min-width: 0;
				}
				.cop-cell.active-col {
					border-color: color-mix(in srgb, var(--lux-accent) 45%, transparent);
				}

				.cop-cell-val {
					font-size: 13px;
					font-weight: 720;
					font-variant-numeric: tabular-nums;
				}

				.cop-bar-track {
					width: 100%;
					height: 5px;
					border-radius: 999px;
					background: var(--lux-line);
					overflow: hidden;
				}
				.cop-bar-track > i {
					display: block;
					height: 100%;
					width: 0%;
					border-radius: 999px;
					transition: width 0.3s ease, background-color 0.3s ease;
				}

				.cop-compact-wrap {
					display: none;
					flex-direction: column;
					gap: 8px;
					margin-top: 14px;
				}
				.cop-compact-item {
					background: var(--lux-soft);
					border: 1px solid var(--lux-line);
					border-radius: 12px;
					padding: 10px 12px;
					display: flex;
					flex-direction: column;
					gap: 7px;
				}
				.cop-compact-right {
					display: inline-flex;
					align-items: baseline;
					gap: 6px;
					font-variant-numeric: tabular-nums;
				}
				.cop-compact-right strong {
					font-size: 15px;
					font-weight: 730;
				}

				/* Kostenbereich */
				.cop-cost-section {
					margin-top: 16px;
					padding-top: 14px;
					border-top: 1px solid var(--lux-line);
					display: flex;
					flex-direction: column;
					gap: 10px;
				}
				.cop-cost-title {
					font-size: 12px;
					font-weight: 700;
				}
				.cop-cost-compare {
					display: grid;
					grid-template-columns: repeat(2, minmax(0, 1fr));
					gap: 8px;
				}
				.cop-cost-box {
					background: var(--lux-soft);
					border: 1px solid var(--lux-line);
					border-radius: 11px;
					padding: 9px 11px;
					display: flex;
					flex-direction: column;
					gap: 3px;
					min-width: 0;
				}
				.cop-cost-box strong {
					font-size: 14px;
					font-variant-numeric: tabular-nums;
				}
				.cop-neg { color: var(--lux-green); }

				table.cop-table {
					width: 100%;
					border-collapse: collapse;
					font-size: 11px;
					margin-top: 6px;
					font-variant-numeric: tabular-nums;
				}
				table.cop-table th,
				table.cop-table td {
					padding: 6px 5px;
					border-bottom: 1px solid var(--lux-line);
					text-align: right;
				}
				table.cop-table th:first-child,
				table.cop-table td:first-child {
					text-align: left;
				}

				/* Kompaktmodus oder schmale Kachel: Matrix gegen Einzelzeitraum-Karten tauschen */
				:host([data-compact="true"]) .cop-matrix-wrap { display: none; }
				:host([data-compact="true"]) .cop-compact-wrap { display: flex; }

				@container (max-width: 460px) {
					.cop-matrix-wrap { display: none; }
					.cop-compact-wrap { display: flex; }
					.cop-cost-compare { grid-template-columns: 1fr; }
				}
				@container (max-width: 340px) {
					.cop-live-strip { grid-template-columns: 1fr; }
				}
			</style>

			<article class="lux-card">
				<header class="lux-header">
					<div class="lux-symbol">${luxIcon('chart')}</div>
					<div class="lux-head">
						<h2 data-ref="title">Energie & Effizienz</h2>
						<p class="lux-sub" data-ref="subtitle">Gleicher Zeitraum, getrennte Einheiten und Quellen</p>
					</div>
					<div class="lux-head-right" data-ref="headerBadges"></div>
				</header>

				<div class="lux-split cop-toolbar">
					<div class="lux-segments" role="group" aria-label="Effizienz-Zeitraum" data-ref="periodGroup">${periodButtons}</div>
					<div data-ref="qualityBadgeWrap">${luxBadge('missing', 'Warte auf Daten')}</div>
				</div>

				<div class="lux-metrics">
					<div class="lux-metric">
						<span class="lux-metric-label" data-ref="kpiJazLabel">Gesamt-JAZ</span>
						<strong data-ref="kpiJazVal">\u2013</strong>
						<span class="lux-caption" data-ref="kpiJazCap">\u03a3 Wärme / \u03a3 Strom</span>
					</div>
					<div class="lux-metric">
						<span class="lux-metric-label" data-ref="kpiThermalLabel">Wärme gesamt</span>
						<strong data-ref="kpiThermalVal">\u2013</strong>
						<span class="lux-caption" data-ref="kpiThermalCap">Zählerstand</span>
					</div>
					<div class="lux-metric">
						<span class="lux-metric-label">Strom gesamt</span>
						<strong data-ref="kpiElecVal">\u2013</strong>
						<span class="lux-caption" data-ref="kpiElecCap">Zählerstand</span>
					</div>
				</div>

				<div class="lux-note" style="margin-top:12px" data-ref="liveSummaryBox">
					<strong data-ref="liveSummaryTitle">Live-Status:</strong>
					<span data-ref="liveSummaryText">Warte auf Messwerte …</span>
				</div>

				<!-- Desktop-Matrix -->
				<div class="cop-matrix-wrap" data-ref="matrixWrap">
					<div class="cop-matrix-heads">
						<div></div>
						${matrixHeads}
					</div>
					${matrixRowsHtml}
				</div>

				<!-- Kompakt- & Mobil-Ansicht (kein horizontaler Überlauf bei ~300 px) -->
				<div class="cop-compact-wrap" data-ref="compactWrap">
					${compactRowsHtml}
				</div>

				<!-- Strom- & Wärmekosten -->
				<section class="cop-cost-section hidden" data-ref="costSection">
					<div class="lux-split">
						<span class="cop-cost-title" data-ref="costSectionTitle">Strom- & Wärmekosten</span>
						<div data-ref="tariffBadgeWrap"></div>
					</div>
					<p class="lux-sub" style="margin-top:0" data-ref="costTariffLine">\u2013</p>

					<div class="lux-metrics">
						<div class="lux-metric">
							<span class="lux-metric-label">Heute</span>
							<strong data-ref="costToday">\u2013</strong>
							<span class="lux-caption" data-ref="costTodayHeat">Wärme: \u2013</span>
						</div>
						<div class="lux-metric">
							<span class="lux-metric-label">Monat</span>
							<strong data-ref="costMonth">\u2013</strong>
							<span class="lux-caption" data-ref="costMonthHeat">Wärme: \u2013</span>
						</div>
						<div class="lux-metric">
							<span class="lux-metric-label">Jahr</span>
							<strong data-ref="costYear">\u2013</strong>
							<span class="lux-caption" data-ref="costYearHeat">Wärme: \u2013</span>
						</div>
					</div>

					<div class="cop-cost-compare">
						<div class="cop-cost-box">
							<span class="lux-tiny lux-muted">Heizen (Monat / Heute)</span>
							<strong data-ref="cmpHzEur">\u2013</strong>
							<span class="lux-tiny lux-muted" data-ref="cmpHzHeat">Wärme: \u2013</span>
						</div>
						<div class="cop-cost-box">
							<span class="lux-tiny lux-muted">Warmwasser (Monat / Heute)</span>
							<strong data-ref="cmpWwEur">\u2013</strong>
							<span class="lux-tiny lux-muted" data-ref="cmpWwHeat">Wärme: \u2013</span>
						</div>
					</div>
				</section>

				<details class="lux-details" data-ref="tableDetails">
					<summary>Arbeitszahlen als Tabelle anzeigen</summary>
					<div data-ref="tableWrap"></div>
				</details>

				<footer class="lux-footer">
					<span>\u03a3 Wärme / \u03a3 Strom · keine Mittelung einzelner COP-Werte</span>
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
				const btn = ev.target?.closest?.('button[data-period]');
				if (!btn) {
					return;
				}
				const next = btn.dataset.period;
				if (next && PERIODS.some(p => p.key === next) && next !== this._activePeriod) {
					this._activePeriod = next;
					this._scheduleUpdate();
				}
			});
		}
	}

	/**
	 * Aktualisiert den Kostenbereich inkl. Fallback-Tarif, negativen Preisen und unbekannter PV-Deckung.
	 *
	 * @param {boolean} isOffline - Offline-Flag.
	 * @param {boolean} isCoolingMode - True im Kühlbetrieb (Modus 7).
	 */
	_updateCosts(isOffline, isCoolingMode) {
		const r = this._refs;
		if (!r?.costSection) {
			return;
		}
		if (this._settings?.showCosts === false || isOffline) {
			r.costSection.classList.add('hidden');
			return;
		}

		const costMeta = this._getStateMeta('costSummaryJson', { staleAfterSec: 0 });
		const parsed = costMeta.isMissing || costMeta.isError ? null : this._parseJson(costMeta.confirmedVal, null);
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
			r.costSection.classList.add('hidden');
			return;
		}
		const data = parsed;
		const categories = data.categories && typeof data.categories === 'object' ? data.categories : null;
		const tot = categories?.Total && typeof categories.Total === 'object' ? categories.Total : null;

		if (data.enabled !== true || !tot) {
			r.costSection.classList.add('hidden');
			return;
		}

		r.costSection.classList.remove('hidden');

		const energyUnitLabel = isCoolingMode ? 'Kälte' : 'Wärme';
		if (r.costSectionTitle) {
			r.costSectionTitle.textContent = isCoolingMode ? 'Strom- & Kältekosten' : 'Strom- & Wärmekosten';
		}

		const p = data.pricing && typeof data.pricing === 'object' ? data.pricing : {};
		const effPrice = this._toNum(p.effectivePriceEurPerKwh);
		const effCt = effPrice !== null ? this._fmtCt(effPrice * 100) : '\u2013';
		const feedInPrice = this._toNum(p.feedInTariffEurPerKwh);
		const pvShare = this._toNum(p.currentPvShare);
		const usedFallback = p.usedFallbackPrice === true;
		const isExternalTariff = p.source === 'external';

		let pvSuffix = '';
		if (p.pvTariffActive === true) {
			if (p.pvCoverageUnknown === true || pvShare === null) {
				pvSuffix = ' · PV-Deckung unbekannt';
			} else if (pvShare > 0 && feedInPrice !== null) {
				pvSuffix = ` · PV ${Math.round(pvShare * 100)} % @ ${this._fmtCt(feedInPrice * 100)}`;
			} else {
				pvSuffix = ' · PV 0 %';
			}
		}

		if (r.tariffBadgeWrap) {
			if (usedFallback) {
				r.tariffBadgeWrap.innerHTML = luxBadge('pending', 'Fallback-Tarif aktiv');
			} else if (effPrice !== null && effPrice < 0) {
				r.tariffBadgeWrap.innerHTML = luxBadge('confirmed', 'Negativer Strompreis');
			} else {
				r.tariffBadgeWrap.innerHTML = luxBadge('info', isExternalTariff ? 'Dynamischer Tarif' : 'Fester Tarif');
			}
		}

		if (r.costTariffLine) {
			const srcLabel = isExternalTariff ? (usedFallback ? 'Fallback' : 'Dynamisch') : 'Fix';
			r.costTariffLine.textContent = `Tarif (${srcLabel}): ${effCt}${pvSuffix}`;
		}

		const readBucket = (catObj, periodKey) => {
			if (!catObj || typeof catObj !== 'object') {
				return {};
			}
			const sub = catObj[periodKey];
			return sub && typeof sub === 'object' ? sub : {};
		};

		const totToday = readBucket(tot, 'today');
		const totMonth = readBucket(tot, 'month');
		const totYear = readBucket(tot, 'year');

		const applyEur = (el, rawVal) => {
			if (!el) {
				return;
			}
			const n = this._toNum(rawVal);
			el.textContent = this._fmtEur(n);
			el.classList.toggle('cop-neg', n !== null && n < 0);
		};

		applyEur(r.costToday, totToday.costEur);
		if (r.costTodayHeat) {
			r.costTodayHeat.textContent = `${energyUnitLabel}: ${this._fmtCt(totToday.heatCostCtPerKwh)}`;
		}
		applyEur(r.costMonth, totMonth.costEur);
		if (r.costMonthHeat) {
			r.costMonthHeat.textContent = `${energyUnitLabel}: ${this._fmtCt(totMonth.heatCostCtPerKwh)}`;
		}
		applyEur(r.costYear, totYear.costEur);
		if (r.costYearHeat) {
			r.costYearHeat.textContent = `${energyUnitLabel}: ${this._fmtCt(totYear.heatCostCtPerKwh)}`;
		}

		const hzMonth = readBucket(categories?.Heating, 'month');
		const hzToday = readBucket(categories?.Heating, 'today');
		const wwMonth = readBucket(categories?.HotWater, 'month');
		const wwToday = readBucket(categories?.HotWater, 'today');

		if (r.cmpHzEur) {
			r.cmpHzEur.textContent = `${this._fmtEur(hzMonth.costEur)} · Heute ${this._fmtEur(hzToday.costEur)}`;
		}
		if (r.cmpHzHeat) {
			r.cmpHzHeat.textContent = `Wärme: ${this._fmtCt(hzMonth.heatCostCtPerKwh)}`;
		}
		if (r.cmpWwEur) {
			r.cmpWwEur.textContent = `${this._fmtEur(wwMonth.costEur)} · Heute ${this._fmtEur(wwToday.costEur)}`;
		}
		if (r.cmpWwHeat) {
			r.cmpWwHeat.textContent = `Wärme: ${this._fmtCt(wwMonth.heatCostCtPerKwh)}`;
		}
	}

	_updateView() {
		const r = this._refs;
		if (!r?.title) {
			return;
		}

		const cfg = this._settings || {};
		const prefix = this._getInstancePrefix();
		const maxScale = Math.max(3, this._toNum(cfg.maxScale) ?? 5.5);
		const allowCooling = cfg.showCooling !== false;

		r.title.textContent = String(cfg.title || 'Energie & Effizienz');

		const connState = this._getBoolTriState('connected', { staleAfterSec: 0 });
		const isOffline = !prefix || !this._socket || connState === false;

		const now = Date.now();
		const lastUpdateMs = this._parseTimestampMs(
			this._getStateMeta('lastUpdate', { staleAfterSec: 0 }).confirmedVal,
		);
		const coreQual = this._getOverallQuality(['liveCop', 'total_today', 'thermalTotal', 'energyTotal'], {
			staleAfterSec: 0,
		});
		const pollAgeSec = lastUpdateMs !== null ? Math.max(0, (now - lastUpdateMs) / 1000) : coreQual.maxAgeSec;
		const isStale =
			!isOffline && lastUpdateMs !== null && now - lastUpdateMs > this.constructor.defaultStaleAfterSec * 1000;

		const modeCode = isOffline ? null : this._getConfirmedNum('mode', { staleAfterSec: 0 });
		const isCoolingMode = modeCode === 7;
		const isDefrostMode = modeCode === 4;
		const vd1 = isOffline ? null : this._getBoolTriState('vd1', { staleAfterSec: 0 });
		const zw1 = isOffline ? null : this._getBoolTriState('zw1', { staleAfterSec: 0 });
		const pvBoost = isOffline ? null : this._getBoolTriState('pvBoost', { staleAfterSec: 0 });

		const liveQual = this._readLiveQuality();
		const heatW = isOffline ? null : this._getConfirmedNum('liveThermalPower', { staleAfterSec: 0 });
		const elecW = isOffline ? null : this._getConfirmedNum('liveElectricalPower', { staleAfterSec: 0 });
		const liveRatio = isOffline ? null : this._getConfirmedNum('liveCop', { staleAfterSec: 0 });

		const isRunning = vd1 === true || zw1 === true;
		const isZweOnly = zw1 === true && vd1 === false;

		// Zeitraum-Buttons synchronisieren
		if (r.periodGroup) {
			r.periodGroup.querySelectorAll('button[data-period]').forEach(btn => {
				const active = btn.dataset.period === this._activePeriod;
				btn.setAttribute('aria-pressed', String(active));
				btn.classList.toggle('active', active);
			});
		}
		for (const p of PERIODS) {
			if (r[`colHead_${p.key}`]) {
				r[`colHead_${p.key}`].classList.toggle('active', p.key === this._activePeriod);
			}
		}

		// Header-Untertitel & Badges
		if (r.subtitle) {
			if (!prefix) {
				r.subtitle.textContent = 'Bitte Adapter-Instanz in den Einstellungen wählen';
			} else if (connState === false) {
				r.subtitle.textContent = `${prefix} · Keine Verbindung zur Wärmepumpe`;
			} else if (isCoolingMode) {
				r.subtitle.textContent = 'Kühlbetrieb (EER & Kälte) · getrennte Einheiten und Quellen';
			} else {
				r.subtitle.textContent = 'Gleicher Zeitraum, getrennte Einheiten und Quellen';
			}
		}

		if (r.headerBadges) {
			const badges = [];
			if (pvBoost === true) {
				badges.push(luxBadge('warn', 'PV-Boost'));
			}
			if (isOffline) {
				badges.push(luxBadge('missing', 'Offline'));
			} else if (isDefrostMode) {
				badges.push(luxBadge('info', 'Abtauen'));
			} else if (isZweOnly) {
				badges.push(luxBadge('pending', 'Heizstab (ZWE1)'));
			} else if (isRunning && liveRatio !== null && liveRatio > 0) {
				const badgeQual = liveQual.quality === 'estimated' ? 'estimated' : 'confirmed';
				const prefixLbl = isCoolingMode ? 'Live-EER' : 'Live-COP';
				const tilde = liveQual.quality === 'estimated' ? '~' : '';
				badges.push(luxBadge(badgeQual, `${prefixLbl} ${tilde}${luxFmt(liveRatio, 2)}`));
			} else if (isCoolingMode) {
				badges.push(luxBadge('info', 'Kühlen aktiv'));
			} else if (vd1 === true) {
				badges.push(luxBadge('confirmed', 'Verdichter aktiv'));
			} else if (vd1 === false) {
				badges.push(luxBadge('missing', 'Standby'));
			} else {
				badges.push(luxBadge('missing', 'Status unbekannt'));
			}
			r.headerBadges.innerHTML = badges.join('');
		}

		if (r.qualityBadgeWrap) {
			if (isOffline) {
				r.qualityBadgeWrap.innerHTML = luxBadge('missing', 'Keine Verbindung');
			} else if (coreQual.quality === 'error') {
				r.qualityBadgeWrap.innerHTML = luxBadge('error', 'Messfehler');
			} else if (isStale) {
				r.qualityBadgeWrap.innerHTML = luxBadge('stale', 'Daten veraltet');
			} else if (liveQual.hasJson) {
				r.qualityBadgeWrap.innerHTML = luxBadge(liveQual.quality, liveQual.methodLabel);
			} else {
				r.qualityBadgeWrap.innerHTML = luxBadge(
					coreQual.quality === 'missing' ? 'missing' : 'confirmed',
					coreQual.quality === 'missing' ? 'Keine Zählerdaten' : 'Zählerdaten bestätigt',
				);
			}
		}

		// Hero-Kennzahlen (Gesamt-JAZ, Wärme/Kälte, Strom)
		const thTotal = isOffline ? null : this._getConfirmedNum('thermalTotal', { staleAfterSec: 0 });
		const elTotal = isOffline ? null : this._getConfirmedNum('energyTotal', { staleAfterSec: 0 });
		const jazVal = isOffline
			? null
			: (this._getConfirmedNum('lifetimeJaz', { staleAfterSec: 0 }) ??
				this._getConfirmedNum('total_year', { staleAfterSec: 0 }));

		if (r.kpiJazVal) {
			r.kpiJazVal.textContent = jazVal !== null && jazVal > 0 ? luxFmt(jazVal, 2) : '\u2013';
		}
		if (r.kpiJazCap) {
			r.kpiJazCap.textContent = liveQual.measurementStart
				? `seit ${liveQual.measurementStart}`
				: '\u03a3 Wärme / \u03a3 Strom';
		}
		if (r.kpiThermalLabel) {
			r.kpiThermalLabel.textContent = isCoolingMode ? 'Wärme / Kälte ges.' : 'Wärme gesamt';
		}
		if (r.kpiThermalVal) {
			r.kpiThermalVal.textContent = thTotal !== null ? luxFmt(thTotal, 0, 'kWh') : '\u2013';
		}
		if (r.kpiThermalCap) {
			const thCool = isOffline ? null : this._getConfirmedNum('thermalCooling', { staleAfterSec: 0 });
			r.kpiThermalCap.textContent =
				isCoolingMode && thCool !== null && thCool > 0
					? `Kälte: ${luxFmt(thCool, 0, 'kWh')}`
					: 'Wärmemengenzähler';
		}
		if (r.kpiElecVal) {
			r.kpiElecVal.textContent = elTotal !== null ? luxFmt(elTotal, 0, 'kWh') : '\u2013';
		}

		// Live-Leistungs- & Betriebs-Erklärbox
		if (r.liveSummaryBox && r.liveSummaryTitle && r.liveSummaryText) {
			if (isOffline) {
				r.liveSummaryBox.className = 'lux-note warn';
				r.liveSummaryTitle.textContent = 'Offline:';
				r.liveSummaryText.textContent =
					'Keine Live-Verbindung. Fehlende Zählerstände sind kein Verbrauch von 0 kWh.';
			} else if (isDefrostMode) {
				r.liveSummaryBox.className = 'lux-note info';
				r.liveSummaryTitle.textContent = 'Abtauen aktiv:';
				r.liveSummaryText.textContent = `Elektrische Aufnahme ${luxPower(elecW)}. Während der Abtauung wird kein regulärer Heiz-COP ausgewiesen.`;
			} else if (isZweOnly) {
				r.liveSummaryBox.className = 'lux-note warn';
				r.liveSummaryTitle.textContent = 'Heizstab (ZWE1) ohne Verdichter:';
				r.liveSummaryText.textContent = `Thermisch ${luxPower(heatW)} / Elektrisch ${luxPower(elecW)} (direkte elektrische Nachheizung).`;
			} else if (isRunning && (heatW !== null || elecW !== null)) {
				const unitType = isCoolingMode ? 'Kälte' : 'Wärme';
				const ratioLbl = isCoolingMode ? 'Live-EER' : 'Live-COP';
				const srcNote = liveQual.hasJson ? ` (${liveQual.methodLabel})` : '';
				r.liveSummaryBox.className = `lux-note ${liveQual.quality === 'estimated' ? 'info' : 'good'}`;
				r.liveSummaryTitle.textContent = `${ratioLbl}:`;
				r.liveSummaryText.textContent = `${luxPower(heatW)} ${unitType} / ${luxPower(elecW)} Strom${
					liveRatio !== null && liveRatio > 0 ? ` = ${luxFmt(liveRatio, 2)}` : ''
				}${srcNote}.`;
			} else {
				const activePeriodObj = PERIODS.find(p => p.key === this._activePeriod) || PERIODS[0];
				const periodCop = this._getConfirmedNum(`total_${this._activePeriod}`, { staleAfterSec: 0 });
				r.liveSummaryBox.className = 'lux-note';
				r.liveSummaryTitle.textContent = vd1 === false ? 'Standby:' : 'Zeitraum-COP:';
				r.liveSummaryText.textContent =
					periodCop !== null && periodCop > 0
						? `Verdichter im Leerlauf. Gesamt-Arbeitszahl (${activePeriodObj.label}): ${luxFmt(periodCop, 2)}.`
						: 'Verdichter im Leerlauf. Für den gewählten Zeitraum liegen noch keine vollständigen Arbeitszahlen vor.';
			}
		}

		// Kühlzeile nur bei vorhandenen Kühlungsdaten einblenden
		const hasCoolingData =
			!isOffline &&
			(isCoolingMode ||
				[
					this._getConfirmedNum('cooling_today', { staleAfterSec: 0 }),
					this._getConfirmedNum('cooling_7d', { staleAfterSec: 0 }),
					this._getConfirmedNum('cooling_month', { staleAfterSec: 0 }),
					this._getConfirmedNum('cooling_year', { staleAfterSec: 0 }),
					this._getConfirmedNum('energyCooling', { staleAfterSec: 0 }),
					this._getConfirmedNum('thermalCooling', { staleAfterSec: 0 }),
					this._getConfirmedNum('hoursCooling', { staleAfterSec: 0 }),
				].some(val => val !== null && val > 0));

		const showCoolRow = allowCooling && hasCoolingData;
		if (r.mrow_cooling) {
			r.mrow_cooling.classList.toggle('hidden', !showCoolRow);
		}
		if (r.crow_cooling) {
			r.crow_cooling.classList.toggle('hidden', !showCoolRow);
		}

		// Matrix & Kompaktansicht füllen
		const tableRows = [];
		for (const row of MATRIX_ROWS) {
			const rowHidden = row.optional && !showCoolRow;
			const scale = row.isWater ? Math.min(maxScale, 4.2) : maxScale;
			const rowCells = [];

			for (const col of PERIODS) {
				const id = `${row.key}_${col.key}`;
				const rawNum = isOffline ? null : this._getConfirmedNum(id, { staleAfterSec: 0 });
				const validNum = rawNum !== null && rawNum > 0 ? rawNum : null;
				const evalRes = this._evaluateCop(validNum, row.isWater);

				const cellEl = r[`cell_${id}`];
				const valEl = r[`val_${id}`];
				const barEl = r[`bar_${id}`];

				if (cellEl) {
					cellEl.classList.toggle('active-col', col.key === this._activePeriod);
				}
				if (valEl && barEl) {
					if (validNum !== null) {
						valEl.textContent = luxFmt(validNum, 2);
						const pct = Math.max(6, Math.min(100, (validNum / scale) * 100));
						barEl.style.width = `${pct.toFixed(0)}%`;
						barEl.style.backgroundColor = evalRes.color;
					} else {
						valEl.textContent = '\u2013';
						barEl.style.width = '0%';
						barEl.style.backgroundColor = 'transparent';
					}
				}

				if (col.key === this._activePeriod) {
					const cVal = r[`cval_${row.key}`];
					const cRating = r[`crating_${row.key}`];
					const cBar = r[`cbar_${row.key}`];
					if (cVal) {
						cVal.textContent = validNum !== null ? luxFmt(validNum, 2) : '\u2013';
					}
					if (cRating) {
						cRating.textContent = validNum !== null ? evalRes.rating : 'keine Daten';
					}
					if (cBar) {
						const pct = validNum !== null ? Math.max(6, Math.min(100, (validNum / scale) * 100)) : 0;
						cBar.style.width = `${pct.toFixed(0)}%`;
						cBar.style.backgroundColor = evalRes.color;
					}
				}

				rowCells.push(validNum !== null ? luxFmt(validNum, 2) : '\u2013');
			}

			if (!rowHidden) {
				tableRows.push({ label: row.label, cells: rowCells });
			}
		}

		// Barrierefreie Tabelle unter <details>
		if (r.tableWrap) {
			r.tableWrap.innerHTML = `<table class="cop-table">
				<thead><tr><th>Bereich</th>${PERIODS.map(p => `<th>${luxEsc(p.label)}</th>`).join('')}</tr></thead>
				<tbody>${tableRows.map(tr => `<tr><td>${luxEsc(tr.label)}</td>${tr.cells.map(c => `<td>${luxEsc(c)}</td>`).join('')}</tr>`).join('')}</tbody>
			</table>`;
		}

		this._updateCosts(isOffline, isCoolingMode);

		if (r.footerAge) {
			r.footerAge.textContent =
				pollAgeSec !== null ? `Messwertalter ${luxAgeText(pollAgeSec)}` : 'Messwertalter \u2013';
		}
	}
}

if (!customElements.get('luxtronik-cop-cockpit')) {
	customElements.define('luxtronik-cop-cockpit', LuxtronikCopCockpit);
}
