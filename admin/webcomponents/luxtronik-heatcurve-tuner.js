/**
 * <luxtronik-heatcurve-tuner>
 * V2-Heizkurven-Referenzmodell & Offset-Vorschau für `@iobroker/web-components`.
 * Trennt bestätigte Kurve, reale Ist-/Soll-Messwerte, ausstehende Anforderungen (ack=false)
 * und lokale Offset-Vorschau strikt voneinander; begrenzt den Slider auf den gültigen
 * Backend-/Objektvertrag und bietet ein überlauffreies Kompaktlayout.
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

const SVG_NS = 'http://www.w3.org/2000/svg';
const OFFSET_REL_PATH = 'Settings.02_Heating.heating_temperature';
const DEFAULT_OFFSET_MIN = -5;
const DEFAULT_OFFSET_MAX = 5;

const CHART = {
	left: 46,
	right: 548,
	top: 24,
	bottom: 186,
	tOutMin: -20,
	tOutMax: 20,
};

class LuxtronikHeatcurveTuner extends LuxtronikBaseCard {
	static get defaultAccent() {
		return 'violet';
	}

	static get stateMap() {
		return {
			connected: 'info.connection',
			lastUpdate: 'info.lastUpdate',
			basePoint: 'Settings.02_Heating.heating_curve_parallel_offset',
			endPoint: 'Settings.02_Heating.heating_curve_end_point',
			offset: OFFSET_REL_PATH,
			hysteresis: 'Settings.02_Heating.returnTemperatureHysteresis',
			heatingLimitActive: 'Settings.02_Heating.heatingLimit',
			heatingLimitTemp: 'Settings.02_Heating.thresholdHeatingLimit',
			outsideTemp: 'Information.01_Temperatures.temperature_outside',
			avgOutsideTemp: 'Information.01_Temperatures.Mitteltemperatur',
			returnTemp: 'Information.01_Temperatures.temperature_return',
			returnTarget: 'Information.01_Temperatures.temperature_target_return',
			heatingStatus: 'Information.08_OperatingState.opStateHeatingString',
			overrideState: 'Information.08_OperatingState.adapter_override_state',
			pvBoost: 'Information.17_PV_Surplus.pv_boost_active',
		};
	}

	constructor() {
		super();
		this._draftOffset = null;
		this._localPendingOffset = null;
		this._offsetMin = DEFAULT_OFFSET_MIN;
		this._offsetMax = DEFAULT_OFFSET_MAX;
		this._boundsSeq = 0;
		this._boundsPrefix = '';
		this._lastPrefix = '';
		this._lastGridSig = '';
		this._freshnessTimer = null;
	}

	set socket(value) {
		if (this.socket !== value) {
			this._boundsPrefix = '';
			this._boundsSeq++;
		}
		super.socket = value;
		if (this._connected) {
			this._loadOffsetBounds(true);
		}
	}

	get socket() {
		return super.socket;
	}

	set settings(value) {
		const prevPrefix = this._getInstancePrefix();
		super.settings = value;
		const nextPrefix = this._getInstancePrefix();
		if (prevPrefix !== nextPrefix) {
			this._draftOffset = null;
			this._localPendingOffset = null;
			this._boundsPrefix = '';
			if (this._connected) {
				this._loadOffsetBounds(true);
			}
		}
	}

	get settings() {
		return super.settings;
	}

	connectedCallback() {
		super.connectedCallback();
		this._loadOffsetBounds(true);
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
		this._boundsSeq++;
		super.disconnectedCallback();
	}

	/**
	 * Liest die verbindlichen Min-/Max-Grenzen aus dem ioBroker-Objektvertrag für `heating_temperature`.
	 * Eine dynamische Erweiterung über die Backend-Grenzen hinaus findet bewusst nicht statt.
	 *
	 * @param {boolean} [force] - Erzwingt erneutes Auslesen.
	 */
	_loadOffsetBounds(force = false) {
		const prefix = this._getInstancePrefix();
		const activeSocket = this._socket;
		if (!prefix || !activeSocket || !this._connected) {
			return;
		}
		if (!force && prefix === this._boundsPrefix) {
			return;
		}
		this._boundsPrefix = prefix;
		this._offsetMin = DEFAULT_OFFSET_MIN;
		this._offsetMax = DEFAULT_OFFSET_MAX;

		if (typeof activeSocket.getObject !== 'function') {
			return;
		}

		const seq = ++this._boundsSeq;
		const oid = `${prefix}.${OFFSET_REL_PATH}`;

		Promise.resolve(activeSocket.getObject(oid))
			.then(obj => {
				if (!this._connected || seq !== this._boundsSeq || this._socket !== activeSocket) {
					return;
				}
				const common =
					obj && typeof obj === 'object' && obj.common && typeof obj.common === 'object' ? obj.common : null;
				const minNum = this._toNum(common?.min);
				const maxNum = this._toNum(common?.max);
				if (minNum !== null && maxNum !== null && maxNum > minNum && minNum >= -15 && maxNum <= 15) {
					this._offsetMin = minNum;
					this._offsetMax = maxNum;
					this._scheduleUpdate();
				}
			})
			.catch(() => {});
	}

	/**
	 * Parst einen Zeitstempel (`info.lastUpdate`) in Millisekunden.
	 *
	 * @param {unknown} raw - Rohwert.
	 * @returns {number | null} Unix-Zeitstempel in ms oder null.
	 */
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

	/**
	 * Begrenzt einen Offset-Wert strikt auf `[this._offsetMin, this._offsetMax]` in 0,5-K-Schritten.
	 *
	 * @param {number} val - Rohwert in Kelvin.
	 * @returns {number} Begrenzter Offset.
	 */
	_clampOffset(val) {
		const rounded = Math.round(val * 2) / 2;
		return Math.max(this._offsetMin, Math.min(this._offsetMax, rounded));
	}

	/**
	 * Formatiert einen Offset-Wert in Kelvin mit Vorzeichen.
	 *
	 * @param {number | null} val - Offset in Kelvin.
	 * @returns {string} Formatierter String.
	 */
	_fmtSignedK(val) {
		if (val === null || !Number.isFinite(val)) {
			return '\u2013';
		}
		if (val > 0) {
			return `+${luxFmt(val, 1, 'K')}`;
		}
		if (val < 0) {
			return `\u2212${luxFmt(Math.abs(val), 1, 'K')}`;
		}
		return luxFmt(0, 1, 'K');
	}

	/**
	 * Liefert den bestätigten Offset (`ack === true`) ohne unbestätigte Anforderungen.
	 *
	 * @returns {number | null} Bestätigter Offset oder null.
	 */
	_getConfirmedOffset() {
		const meta = this._getStateMeta('offset', { staleAfterSec: 0 });
		if (meta.isMissing || meta.isError) {
			return null;
		}
		return this._toNum(meta.confirmedVal);
	}

	/**
	 * Liefert einen ausstehenden, unbestätigten Offset (`ack === false` oder lokal gesendet).
	 *
	 * @returns {number | null} Angeforderter Offset oder null.
	 */
	_getRequestedOffset() {
		const meta = this._getStateMeta('offset', { staleAfterSec: 0 });
		const stateReq = !meta.isError ? this._toNum(meta.requestedVal) : null;

		if (this._localPendingOffset) {
			const confirmed = this._getConfirmedOffset();
			const elapsed = Date.now() - this._localPendingOffset.ts;
			const confirmedNow =
				(meta.isConfirmed && meta.ts >= this._localPendingOffset.ts) ||
				(confirmed !== null && Math.abs(confirmed - this._localPendingOffset.value) < 0.05);
			if (confirmedNow || elapsed > 45000) {
				this._localPendingOffset = null;
			}
		}

		return stateReq ?? this._localPendingOffset?.value ?? null;
	}

	/**
	 * Berechnet die vereinfachte lineare Referenztemperatur für eine Außentemperatur.
	 *
	 * @param {number} tOut - Außentemperatur in °C.
	 * @param {number} fp - Fußpunkt bei +20 °C.
	 * @param {number} ep - Endpunkt bei −20 °C.
	 * @param {number} offset - Parallelverschiebung in K.
	 * @returns {number} Referenz-Rücklauftemperatur in °C.
	 */
	_curveTemp(tOut, fp, ep, offset) {
		return fp + ((ep - fp) * (20 - tOut)) / 40 + offset;
	}

	_xForOutside(tOut) {
		const ratio = (tOut - CHART.tOutMin) / (CHART.tOutMax - CHART.tOutMin);
		return CHART.left + Math.max(0, Math.min(1, ratio)) * (CHART.right - CHART.left);
	}

	_yForTemp(temp, yMin, yMax) {
		const ratio = (temp - yMin) / Math.max(1, yMax - yMin);
		return CHART.bottom - Math.max(0, Math.min(1, ratio)) * (CHART.bottom - CHART.top);
	}

	_drawGrid(yMin, yMax) {
		const sig = `${yMin}|${yMax}`;
		if (sig === this._lastGridSig) {
			return;
		}
		this._lastGridSig = sig;

		const layer = this._refs.gridLayer;
		if (!layer) {
			return;
		}
		const frag = document.createDocumentFragment();

		const xTicks = [-20, -10, 0, 10, 20];
		for (const t of xTicks) {
			const x = this._xForOutside(t);
			const line = document.createElementNS(SVG_NS, 'line');
			line.setAttribute('class', 'hc-grid-line');
			line.setAttribute('x1', x.toFixed(1));
			line.setAttribute('x2', x.toFixed(1));
			line.setAttribute('y1', String(CHART.top));
			line.setAttribute('y2', String(CHART.bottom));
			frag.appendChild(line);

			const lbl = document.createElementNS(SVG_NS, 'text');
			lbl.setAttribute('class', 'hc-axis-lbl');
			lbl.setAttribute('x', x.toFixed(1));
			lbl.setAttribute('y', String(CHART.bottom + 18));
			lbl.setAttribute('text-anchor', 'middle');
			lbl.textContent = `${t < 0 ? `\u2212${Math.abs(t)}` : String(t)} °C`;
			frag.appendChild(lbl);
		}

		const span = yMax - yMin;
		const step = span > 28 ? 10 : span > 14 ? 5 : 2;
		const firstY = Math.ceil(yMin / step) * step;
		for (let val = firstY; val <= yMax; val += step) {
			const y = this._yForTemp(val, yMin, yMax);
			const line = document.createElementNS(SVG_NS, 'line');
			line.setAttribute('class', 'hc-grid-line');
			line.setAttribute('x1', String(CHART.left));
			line.setAttribute('x2', String(CHART.right));
			line.setAttribute('y1', y.toFixed(1));
			line.setAttribute('y2', y.toFixed(1));
			frag.appendChild(line);

			const lbl = document.createElementNS(SVG_NS, 'text');
			lbl.setAttribute('class', 'hc-axis-lbl');
			lbl.setAttribute('x', String(CHART.left - 8));
			lbl.setAttribute('y', (y + 3.5).toFixed(1));
			lbl.setAttribute('text-anchor', 'end');
			lbl.textContent = `${val}°`;
			frag.appendChild(lbl);
		}

		layer.replaceChildren(frag);
	}

	/**
	 * Übernimmt die lokale Offset-Vorschau nach optionalem Sicherheitsdialog.
	 * Abgelehnte Schreibbefehle bleiben sichtbar im Feedback-Banner und der Vorschau erhalten.
	 */
	async _applyOffset() {
		if (!this._canAct(true) || this._draftOffset === null) {
			return;
		}
		const confirmed = this._getConfirmedOffset();
		const nextOffset = this._clampOffset(this._draftOffset);
		if (confirmed !== null && Math.abs(nextOffset - confirmed) < 0.05) {
			this._draftOffset = null;
			this._scheduleUpdate();
			return;
		}

		if (this._settings?.confirmActions !== false) {
			const ok = await this._confirmAction({
				title: 'Heizkurven-Offset übernehmen?',
				description: `Parallelverschiebung auf ${this._fmtSignedK(nextOffset)} anfordern.${
					confirmed !== null ? ` Bisher bestätigter Offset: ${this._fmtSignedK(confirmed)}.` : ''
				}`,
				note: 'Die Änderung wird erst mit Bestätigung durch den Regler wirksam.',
				confirmLabel: 'Offset anfordern',
			});
			if (!ok) {
				return;
			}
		}

		this._localPendingOffset = { value: nextOffset, ts: Date.now() };
		const res = await this._writeState(OFFSET_REL_PATH, nextOffset, {
			pendingText: `Offset ${this._fmtSignedK(nextOffset)} wird angefordert …`,
			successText: `Offset ${this._fmtSignedK(nextOffset)} angefordert. Warte auf Regler-Bestätigung.`,
		});

		if (res.ok) {
			this._draftOffset = null;
		} else {
			this._localPendingOffset = null;
		}
		this._scheduleUpdate();
	}

	_renderBase() {
		const tpl = document.createElement('template');
		tpl.innerHTML = `
			<style>
				${LUX_DESIGN_STYLES}

				.hc-chart-box {
					margin-top: 16px;
				}
				.hc-svg {
					width: 100%;
					height: auto;
					display: block;
					color: var(--lux-muted);
				}
				.hc-grid-line {
					stroke: currentColor;
					stroke-opacity: 0.14;
					stroke-width: 1;
				}
				.hc-axis-lbl {
					font-size: 10.5px;
					fill: currentColor;
					font-variant-numeric: tabular-nums;
				}
				.hc-hyst-band {
					fill: ${LUX_COLORS.heat};
					fill-opacity: 0.12;
				}
				.hc-curve-ref {
					fill: none;
					stroke: ${LUX_COLORS.heat};
					stroke-width: 3;
					stroke-linecap: round;
				}
				.hc-curve-preview {
					fill: none;
					stroke: ${LUX_COLORS.override};
					stroke-width: 2.5;
					stroke-dasharray: 6 5;
					stroke-linecap: round;
				}
				.hc-limit-line {
					stroke: ${LUX_COLORS.defrost};
					stroke-width: 1.5;
					stroke-dasharray: 4 3;
				}
				.hc-limit-lbl {
					font-size: 10px;
					font-weight: 650;
					fill: ${LUX_COLORS.defrost};
				}

				/* Kompaktes Anker-Raster für schmale Karten (~300 px) */
				.hc-anchors {
					display: none;
					grid-template-columns: repeat(3, minmax(0, 1fr));
					gap: 8px;
					margin-top: 12px;
					text-align: center;
				}
				.hc-anchor {
					background: var(--lux-soft);
					border: 1px solid var(--lux-line);
					border-radius: 12px;
					padding: 10px 6px;
				}
				.hc-anchor strong {
					display: block;
					font-size: 17px;
					font-weight: 720;
					margin-top: 5px;
					font-variant-numeric: tabular-nums;
				}

				.hc-tuner {
					margin-top: 14px;
					padding-top: 14px;
					border-top: 1px solid var(--lux-line);
					display: flex;
					flex-direction: column;
					gap: 10px;
				}
				.hc-slider-wrap {
					display: flex;
					align-items: center;
					gap: 8px;
				}
				.hc-step-btn {
					width: 32px;
					height: 32px;
					padding: 0;
					display: grid;
					place-items: center;
					font-size: 15px;
					flex-shrink: 0;
				}
				input[type="range"].hc-range {
					flex: 1;
					min-width: 0;
					width: 100%;
					accent-color: var(--lux-accent);
					margin: 0;
					cursor: pointer;
				}
				input[type="range"].hc-range:disabled {
					opacity: 0.45;
					cursor: not-allowed;
				}
				.hc-tuner-actions {
					display: flex;
					flex-wrap: wrap;
					gap: 8px;
				}
				.hc-tuner-actions .lux-btn {
					flex: 1 1 120px;
				}

				:host([data-compact="true"]) .hc-svg { display: none; }
				:host([data-compact="true"]) .hc-anchors { display: grid; }

				@container (max-width: 420px) {
					.hc-svg { display: none; }
					.hc-anchors { display: grid; }
				}
				@container (max-width: 300px) {
					.hc-anchors { grid-template-columns: 1fr; }
				}
			</style>

			<article class="lux-card">
				<header class="lux-header">
					<div class="lux-symbol">${luxIcon('chart')}</div>
					<div class="lux-head">
						<h2 data-ref="title">Heizkurve bewusst verändern</h2>
						<p class="lux-sub" data-ref="subtitle">Referenz, reale Messwerte und Vorschau klar trennen</p>
					</div>
					<div class="lux-head-right" data-ref="headerBadges"></div>
				</header>

				<div class="lux-split">
					<div data-ref="modelBadgeWrap">${luxBadge('estimated', 'Vereinfachtes Referenzmodell')}</div>
					<span class="lux-small lux-muted" data-ref="modeHint">Kein Schreiben beim Ziehen</span>
				</div>

				<div class="lux-empty hidden" style="margin-top:14px" data-ref="emptyState"></div>

				<div class="hc-chart-box" data-ref="chartBox">
					<svg class="hc-svg" viewBox="0 0 570 218" role="img" aria-label="Vereinfachte lineare Referenzkurve und lokale Offsetvorschau" data-ref="svgChart">
						<g data-ref="gridLayer"></g>
						<polygon class="hc-hyst-band hidden" data-ref="hystPoly" points="" />
						<line class="hc-limit-line hidden" data-ref="limitLine" x1="0" x2="0" y1="${CHART.top}" y2="${CHART.bottom}" />
						<text class="hc-limit-lbl hidden" data-ref="limitLabel" x="0" y="${CHART.top + 11}" text-anchor="start">Heizgrenze</text>
						<line class="hc-curve-ref" data-ref="refLine" x1="0" y1="0" x2="0" y2="0" />
						<line class="hc-curve-preview hidden" data-ref="previewLine" x1="0" y1="0" x2="0" y2="0" />
						<circle class="hidden" data-ref="targetDot" r="5" fill="${LUX_COLORS.emerald}" stroke="#ffffff" stroke-width="1.5" />
						<circle class="hidden" data-ref="actualDot" r="5.2" fill="${LUX_COLORS.water}" stroke="#ffffff" stroke-width="1.5" />
					</svg>

					<div class="hc-anchors" data-ref="mobileAnchors">
						<div class="hc-anchor">
							<span class="lux-tiny lux-muted">Außen \u221220 °C</span>
							<strong data-ref="ancM20">\u2013</strong>
							<span class="lux-tiny lux-muted" data-ref="ancM20Sub"></span>
						</div>
						<div class="hc-anchor">
							<span class="lux-tiny lux-muted">Außen 0 °C</span>
							<strong data-ref="anc0">\u2013</strong>
							<span class="lux-tiny lux-muted" data-ref="anc0Sub"></span>
						</div>
						<div class="hc-anchor">
							<span class="lux-tiny lux-muted">Außen +20 °C</span>
							<strong data-ref="ancP20">\u2013</strong>
							<span class="lux-tiny lux-muted" data-ref="ancP20Sub"></span>
						</div>
					</div>
				</div>

				<div class="lux-legend" data-ref="legendRow">
					<span><i class="lux-swatch" style="background:${LUX_COLORS.heat}"></i>Referenz</span>
					<span><i class="lux-swatch" style="background:${LUX_COLORS.override}"></i>Vorschau</span>
					<span><i class="lux-swatch" style="background:${LUX_COLORS.water}"></i>Rücklauf-Ist</span>
					<span><i class="lux-swatch" style="background:${LUX_COLORS.emerald}"></i>Regler-Soll</span>
				</div>

				<div style="margin-top:12px">
					<div class="lux-row">
						<span>Rücklauf-Ist / Regler-Soll</span>
						<strong data-ref="rowActualTarget">\u2013</strong>
					</div>
					<div class="lux-row">
						<span>Fußpunkt / Endpunkt · Hysterese</span>
						<strong data-ref="rowCurveParams">\u2013</strong>
					</div>
					<div class="lux-row">
						<span>Außen (\u00d8 24 h) · Heizgrenze</span>
						<strong data-ref="rowOutsideLimit">\u2013</strong>
					</div>
					<div class="lux-row">
						<span>Bestätigter Offset</span>
						<strong data-ref="rowConfirmedOffset">\u2013</strong>
					</div>
				</div>

				<div class="lux-note warn hidden" data-ref="pendingNote" role="status"></div>

				<section class="hc-tuner" data-ref="tunerSection">
					<div class="lux-split">
						<label for="hc-offset-slider" class="lux-small">
							Offset-Vorschau <strong data-ref="previewOffsetLabel">\u2013</strong>
						</label>
						<button type="button" class="lux-btn" data-ref="btnReset" disabled>Zurücksetzen</button>
					</div>

					<div class="hc-slider-wrap">
						<button type="button" class="lux-btn hc-step-btn" data-ref="btnMinus" aria-label="Offset-Vorschau um 0,5 Kelvin verringern">\u2212</button>
						<input id="hc-offset-slider" class="hc-range" type="range" min="-5" max="5" step="0.5" value="0" aria-label="Lokale Heizkurven-Offsetvorschau in Kelvin" data-ref="offsetSlider" />
						<button type="button" class="lux-btn hc-step-btn" data-ref="btnPlus" aria-label="Offset-Vorschau um 0,5 Kelvin erhöhen">+</button>
					</div>

					<div class="lux-scale">
						<span data-ref="scaleMin">\u22125 K</span>
						<span>0 K</span>
						<span data-ref="scaleMax">+5 K</span>
					</div>

					<div class="hc-tuner-actions">
						<button type="button" class="lux-btn primary" data-ref="btnApply" disabled>Änderung übernehmen</button>
					</div>
				</section>

				<div class="lux-write-feedback hidden" data-ref="writeFeedback" role="status"></div>

				<p class="lux-sub" style="margin-top:12px">
					Diese lineare Kurve ist nur ein Erklärmodell. Der reale Herstelleralgorithmus, Heizgrenzen, Hysteresen und Overrides können davon abweichen. Der Slider verändert ausschließlich die Vorschau.
				</p>

				<footer class="lux-footer">
					<span data-ref="footerOverride">Keine aktive Übersteuerung</span>
					<span data-ref="footerAge">Messwertalter \u2013</span>
				</footer>
			</article>
		`;
		this.shadowRoot.appendChild(tpl.content.cloneNode(true));
	}

	_collectRefs() {
		super._collectRefs();
		const r = this._refs;

		if (r.offsetSlider) {
			r.offsetSlider.addEventListener('input', () => {
				const parsed = this._toNum(r.offsetSlider.value);
				if (parsed !== null) {
					this._draftOffset = this._clampOffset(parsed);
					this._scheduleUpdate();
				}
			});
		}

		if (r.btnMinus) {
			r.btnMinus.addEventListener('click', () => {
				const base = this._draftOffset ?? this._getConfirmedOffset();
				if (base === null) {
					return;
				}
				this._draftOffset = this._clampOffset(base - 0.5);
				this._scheduleUpdate();
			});
		}

		if (r.btnPlus) {
			r.btnPlus.addEventListener('click', () => {
				const base = this._draftOffset ?? this._getConfirmedOffset();
				if (base === null) {
					return;
				}
				this._draftOffset = this._clampOffset(base + 0.5);
				this._scheduleUpdate();
			});
		}

		if (r.btnReset) {
			r.btnReset.addEventListener('click', () => {
				this._draftOffset = null;
				this._scheduleUpdate();
			});
		}

		if (r.btnApply) {
			r.btnApply.addEventListener('click', () => {
				void this._applyOffset();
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
		if (prefix !== this._lastPrefix) {
			this._lastPrefix = prefix;
			this._draftOffset = null;
			this._localPendingOffset = null;
			this._loadOffsetBounds(true);
		}

		r.title.textContent = String(cfg.title || 'Heizkurve bewusst verändern');

		const connState = this._getBoolTriState('connected', { staleAfterSec: 0 });
		const isOffline = !prefix || !this._socket || connState === false;

		const now = Date.now();
		const lastUpdateMs = this._parseTsMs(this._getStateMeta('lastUpdate', { staleAfterSec: 0 }).confirmedVal);
		const coreQual = this._getOverallQuality(['basePoint', 'endPoint', 'offset', 'outsideTemp', 'returnTemp'], {
			staleAfterSec: 0,
		});
		const pollAgeSec = lastUpdateMs !== null ? Math.max(0, (now - lastUpdateMs) / 1000) : coreQual.maxAgeSec;
		const isPollStale =
			!isOffline && lastUpdateMs !== null && now - lastUpdateMs > this.constructor.defaultStaleAfterSec * 1000;

		const fp = isOffline ? null : this._getConfirmedNum('basePoint', { staleAfterSec: 0 });
		const ep = isOffline ? null : this._getConfirmedNum('endPoint', { staleAfterSec: 0 });
		const confirmedOffset = isOffline ? null : this._getConfirmedOffset();
		const requestedOffset = isOffline ? null : this._getRequestedOffset();
		const hyst = isOffline ? null : this._getConfirmedNum('hysteresis', { staleAfterSec: 0 });

		const limitOn = isOffline ? null : this._getBoolTriState('heatingLimitActive', { staleAfterSec: 0 });
		const limitTemp = isOffline ? null : this._getConfirmedNum('heatingLimitTemp', { staleAfterSec: 0 });
		const tOut = isOffline || isPollStale ? null : this._getConfirmedNum('outsideTemp', { staleAfterSec: 0 });
		const tAvg = isOffline || isPollStale ? null : this._getConfirmedNum('avgOutsideTemp', { staleAfterSec: 0 });
		const rlIst = isOffline || isPollStale ? null : this._getConfirmedNum('returnTemp', { staleAfterSec: 0 });
		const rlSoll = isOffline || isPollStale ? null : this._getConfirmedNum('returnTarget', { staleAfterSec: 0 });

		const pvBoost = isOffline ? null : this._getBoolTriState('pvBoost', { staleAfterSec: 0 });
		const rawOverride = isOffline
			? ''
			: String(this._getStateMeta('overrideState', { staleAfterSec: 0 }).confirmedVal || '').trim();
		const activeOverride =
			rawOverride &&
			!rawOverride.toLowerCase().includes('leerlauf') &&
			!rawOverride.toLowerCase().includes('standard') &&
			rawOverride.toLowerCase() !== 'aus'
				? rawOverride
				: '';

		const hasValidReference = !isOffline && !isPollStale && fp !== null && ep !== null && confirmedOffset !== null;
		const allowEdit = cfg.allowEdit !== false;
		const canEdit = allowEdit && hasValidReference && this._canAct(true) && requestedOffset === null;

		const previewOffset = this._draftOffset ?? requestedOffset ?? confirmedOffset;
		const isDraftDirty =
			this._draftOffset !== null &&
			confirmedOffset !== null &&
			Math.abs(this._draftOffset - confirmedOffset) >= 0.05;
		const showPreviewCurve =
			hasValidReference &&
			previewOffset !== null &&
			confirmedOffset !== null &&
			Math.abs(previewOffset - confirmedOffset) >= 0.05;

		// Header & Badges
		if (r.subtitle) {
			r.subtitle.textContent = !prefix
				? 'Bitte Adapter-Instanz in den Einstellungen wählen'
				: connState === false
					? `${prefix} · Keine Verbindung zur Wärmepumpe`
					: 'Referenz, reale Messwerte und Vorschau klar trennen';
		}

		if (r.headerBadges) {
			const badges = [];
			if (pvBoost === true) {
				badges.push(luxBadge('warn', 'PV-Boost aktiv'));
			}
			if (activeOverride) {
				badges.push(luxBadge('violet', activeOverride));
			}
			const heatStatus = isOffline
				? ''
				: String(this._getStateMeta('heatingStatus', { staleAfterSec: 0 }).confirmedVal || '').trim();
			if (isOffline) {
				badges.push(luxBadge('missing', 'Offline'));
			} else if (isPollStale) {
				badges.push(luxBadge('stale', 'Daten veraltet'));
			} else if (requestedOffset !== null) {
				badges.push(luxBadge('pending', 'Offset angefordert'));
			} else if (heatStatus) {
				badges.push(luxBadge('confirmed', heatStatus));
			}
			r.headerBadges.innerHTML = badges.join('');
		}

		if (r.modelBadgeWrap) {
			r.modelBadgeWrap.innerHTML = hasValidReference
				? luxBadge('estimated', 'Vereinfachtes Referenzmodell')
				: luxBadge(isPollStale ? 'stale' : 'missing', isPollStale ? 'Referenz veraltet' : 'Referenz fehlt');
		}
		if (r.modeHint) {
			r.modeHint.textContent = !allowEdit
				? 'Nur Ansicht (Schreibschutz)'
				: this._editMode
					? 'Bearbeitungsmodus gesperrt'
					: isDraftDirty
						? 'Lokale Vorschau aktiv'
						: 'Kein Schreiben beim Ziehen';
		}

		// Chart vs. Leerzustand (P2: fehlende/alte Kurvenpunkte nicht als gültige Referenz darstellen)
		if (r.emptyState && r.chartBox && r.legendRow) {
			r.emptyState.classList.toggle('hidden', hasValidReference);
			r.chartBox.classList.toggle('hidden', !hasValidReference);
			r.legendRow.classList.toggle('hidden', !hasValidReference);

			if (!hasValidReference) {
				r.emptyState.innerHTML = isOffline
					? '<strong>Keine Verbindung zur Wärmepumpe.</strong><br>Ohne aktuelle Kurvenparameter wird keine Referenzkurve dargestellt.'
					: isPollStale
						? '<strong>Mess- und Kurvendaten sind veraltet.</strong><br>Alte Werte werden nicht als gültige Referenzkurve verwendet.'
						: '<strong>Keine vollständigen Heizkurven-Parameter vorhanden.</strong><br>Für die Referenzkurve werden Fußpunkt, Endpunkt und bestätigter Offset benötigt.';
			}
		}

		if (hasValidReference && fp !== null && ep !== null && confirmedOffset !== null && previewOffset !== null) {
			const refLeft = this._curveTemp(-20, fp, ep, confirmedOffset);
			const refRight = this._curveTemp(20, fp, ep, confirmedOffset);
			const prevLeft = this._curveTemp(-20, fp, ep, previewOffset);
			const prevRight = this._curveTemp(20, fp, ep, previewOffset);
			const hystVal = hyst !== null && hyst > 0 ? hyst : 0;

			const sampleVals = [
				refLeft - hystVal,
				refLeft + hystVal,
				refRight - hystVal,
				refRight + hystVal,
				prevLeft,
				prevRight,
			];
			if (rlIst !== null) {
				sampleVals.push(rlIst);
			}
			if (rlSoll !== null) {
				sampleVals.push(rlSoll);
			}
			const yMin = Math.floor((Math.min(...sampleVals) - 2) / 2) * 2;
			const yMax = Math.max(yMin + 10, Math.ceil((Math.max(...sampleVals) + 2) / 2) * 2);

			this._drawGrid(yMin, yMax);

			const xL = CHART.left;
			const xR = CHART.right;
			if (r.refLine) {
				r.refLine.setAttribute('x1', xL.toFixed(1));
				r.refLine.setAttribute('y1', this._yForTemp(refLeft, yMin, yMax).toFixed(1));
				r.refLine.setAttribute('x2', xR.toFixed(1));
				r.refLine.setAttribute('y2', this._yForTemp(refRight, yMin, yMax).toFixed(1));
			}

			if (r.hystPoly) {
				if (hystVal > 0) {
					r.hystPoly.classList.remove('hidden');
					const yLH = this._yForTemp(refLeft + hystVal, yMin, yMax).toFixed(1);
					const yLL = this._yForTemp(refLeft - hystVal, yMin, yMax).toFixed(1);
					const yRH = this._yForTemp(refRight + hystVal, yMin, yMax).toFixed(1);
					const yRL = this._yForTemp(refRight - hystVal, yMin, yMax).toFixed(1);
					r.hystPoly.setAttribute(
						'points',
						`${xL.toFixed(1)},${yLH} ${xR.toFixed(1)},${yRH} ${xR.toFixed(1)},${yRL} ${xL.toFixed(1)},${yLL}`,
					);
				} else {
					r.hystPoly.classList.add('hidden');
				}
			}

			if (r.previewLine) {
				r.previewLine.classList.toggle('hidden', !showPreviewCurve);
				if (showPreviewCurve) {
					r.previewLine.setAttribute('x1', xL.toFixed(1));
					r.previewLine.setAttribute('y1', this._yForTemp(prevLeft, yMin, yMax).toFixed(1));
					r.previewLine.setAttribute('x2', xR.toFixed(1));
					r.previewLine.setAttribute('y2', this._yForTemp(prevRight, yMin, yMax).toFixed(1));
				}
			}

			if (r.limitLine && r.limitLabel) {
				const showLimit =
					limitOn === true && limitTemp !== null && limitTemp >= CHART.tOutMin && limitTemp <= CHART.tOutMax;
				r.limitLine.classList.toggle('hidden', !showLimit);
				r.limitLabel.classList.toggle('hidden', !showLimit);
				if (showLimit && limitTemp !== null) {
					const xLim = this._xForOutside(limitTemp);
					r.limitLine.setAttribute('x1', xLim.toFixed(1));
					r.limitLine.setAttribute('x2', xLim.toFixed(1));
					const anchorRight = xLim > CHART.right - 90;
					r.limitLabel.setAttribute('text-anchor', anchorRight ? 'end' : 'start');
					r.limitLabel.setAttribute('x', (anchorRight ? xLim - 5 : xLim + 5).toFixed(1));
					r.limitLabel.textContent = `Heizgrenze ${luxFmt(limitTemp, 1, '°C')}`;
				}
			}

			if (r.targetDot) {
				const showTarget = tOut !== null && rlSoll !== null;
				r.targetDot.classList.toggle('hidden', !showTarget);
				if (showTarget && tOut !== null && rlSoll !== null) {
					r.targetDot.setAttribute('cx', this._xForOutside(tOut).toFixed(1));
					r.targetDot.setAttribute('cy', this._yForTemp(rlSoll, yMin, yMax).toFixed(1));
				}
			}

			if (r.actualDot) {
				const showActual = tOut !== null && rlIst !== null;
				r.actualDot.classList.toggle('hidden', !showActual);
				if (showActual && tOut !== null && rlIst !== null) {
					r.actualDot.setAttribute('cx', this._xForOutside(tOut).toFixed(1));
					r.actualDot.setAttribute('cy', this._yForTemp(rlIst, yMin, yMax).toFixed(1));
				}
			}

			// Kompakte Ankerwerte (-20 / 0 / +20 °C)
			const fillAnchor = (valEl, subEl, outside) => {
				const refT = this._curveTemp(outside, fp, ep, confirmedOffset);
				const prevT = this._curveTemp(outside, fp, ep, previewOffset);
				if (valEl) {
					valEl.textContent = luxFmt(prevT, 1, '°C');
				}
				if (subEl) {
					subEl.textContent = showPreviewCurve ? `Ref ${luxFmt(refT, 1, '°C')}` : 'Referenz';
				}
			};
			fillAnchor(r.ancM20, r.ancM20Sub, -20);
			fillAnchor(r.anc0, r.anc0Sub, 0);
			fillAnchor(r.ancP20, r.ancP20Sub, 20);
		}

		// Kennwertzeilen
		if (r.rowActualTarget) {
			r.rowActualTarget.textContent = `${luxFmt(rlIst, 1, '°C')} / ${luxFmt(rlSoll, 1, '°C')}`;
		}
		if (r.rowCurveParams) {
			const hystTxt = hyst !== null ? `\u00b1${luxFmt(hyst, 1, 'K')}` : '\u2013';
			r.rowCurveParams.textContent = `${luxFmt(fp, 1, '°C')} / ${luxFmt(ep, 1, '°C')} · ${hystTxt}`;
		}
		if (r.rowOutsideLimit) {
			const avgPart = tAvg !== null ? ` (\u00d8 ${luxFmt(tAvg, 1, '°C')})` : '';
			const limPart =
				limitOn === true && limitTemp !== null
					? ` · HG ${luxFmt(limitTemp, 1, '°C')}`
					: limitOn === false
						? ' · HG Aus'
						: '';
			r.rowOutsideLimit.textContent = `${luxFmt(tOut, 1, '°C')}${avgPart}${limPart}`;
		}
		if (r.rowConfirmedOffset) {
			r.rowConfirmedOffset.textContent = this._fmtSignedK(confirmedOffset);
		}

		// Ausstehende Anforderung (W03)
		if (r.pendingNote) {
			if (requestedOffset !== null) {
				r.pendingNote.classList.remove('hidden');
				r.pendingNote.innerHTML = `<strong>Offset ${this._fmtSignedK(requestedOffset)} angefordert.</strong> ${
					confirmedOffset !== null
						? `Der bestätigte Wert bleibt ${this._fmtSignedK(confirmedOffset)} bis zur Rückmeldung des Reglers.`
						: 'Warte auf Bestätigung durch den Regler.'
				}`;
			} else {
				r.pendingNote.classList.add('hidden');
				r.pendingNote.textContent = '';
			}
		}

		// Tuner-Steuerung (strikt innerhalb der Backend-/Objektgrenzen!)
		if (r.tunerSection) {
			r.tunerSection.classList.toggle('hidden', !allowEdit);
		}
		if (allowEdit) {
			if (r.scaleMin) {
				r.scaleMin.textContent = this._fmtSignedK(this._offsetMin);
			}
			if (r.scaleMax) {
				r.scaleMax.textContent = this._fmtSignedK(this._offsetMax);
			}
			if (r.previewOffsetLabel) {
				const diffHint =
					isDraftDirty && confirmedOffset !== null && previewOffset !== null
						? ` (Ref ${this._fmtSignedK(confirmedOffset)})`
						: '';
				r.previewOffsetLabel.textContent = `${this._fmtSignedK(previewOffset)}${diffHint}`;
			}
			if (r.offsetSlider) {
				r.offsetSlider.min = String(this._offsetMin);
				r.offsetSlider.max = String(this._offsetMax);
				r.offsetSlider.disabled = !canEdit;
				if (this.shadowRoot?.activeElement !== r.offsetSlider) {
					const sliderVal = previewOffset !== null ? this._clampOffset(previewOffset) : 0;
					r.offsetSlider.value = String(sliderVal);
				}
			}
			if (r.btnMinus) {
				r.btnMinus.disabled = !canEdit;
			}
			if (r.btnPlus) {
				r.btnPlus.disabled = !canEdit;
			}
			if (r.btnReset) {
				r.btnReset.disabled = !isDraftDirty;
			}
			if (r.btnApply) {
				r.btnApply.disabled = !canEdit || !isDraftDirty;
				r.btnApply.textContent =
					isDraftDirty && this._draftOffset !== null
						? `Offset ${this._fmtSignedK(this._draftOffset)} übernehmen`
						: 'Änderung übernehmen';
			}
		}

		if (r.writeFeedback) {
			if (this._writeFeedback) {
				r.writeFeedback.className = `lux-write-feedback ${this._writeFeedback.status}`;
				r.writeFeedback.textContent = this._writeFeedback.message;
			} else {
				r.writeFeedback.className = 'lux-write-feedback hidden';
				r.writeFeedback.textContent = '';
			}
		}

		// Fußzeile
		if (r.footerOverride) {
			r.footerOverride.textContent = isOffline
				? 'Übersteuerung unbekannt'
				: activeOverride
					? `Übersteuerung: ${activeOverride}`
					: pvBoost === true
						? 'PV-Boost aktiv'
						: 'Keine aktive Übersteuerung';
		}
		if (r.footerAge) {
			r.footerAge.textContent =
				pollAgeSec !== null ? `Messwertalter ${luxAgeText(pollAgeSec)}` : 'Messwertalter \u2013';
		}
	}
}

if (!customElements.get('luxtronik-heatcurve-tuner')) {
	customElements.define('luxtronik-heatcurve-tuner', LuxtronikHeatcurveTuner);
}
