/**
 * <luxtronik-hydraulics-flow>
 * Ruhiges V2-Alltags-Hydraulikschema (Quelle -> Wärmepumpe -> Heizkreis/Warmwasser)
 * mit zentraler Leistungs-/Qualitätsauswertung, strikter Trennung der Betriebsarten,
 * expliziter Kennzeichnung unbekannter Aktorzustände sowie abgesicherten ZIP-/WW-Aktionen
 * für `@iobroker/web-components`.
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

const MODE_INFO = {
	0: { label: 'Heizen', quality: 'confirmed', noteCls: 'good' },
	1: { label: 'Warmwasser', quality: 'info', noteCls: 'info' },
	2: { label: 'Schwimmbad / PV', quality: 'info', noteCls: 'info' },
	3: { label: 'EVU-Sperre', quality: 'pending', noteCls: 'warn' },
	4: { label: 'Abtauen', quality: 'info', noteCls: 'info' },
	5: { label: 'Bereit', quality: 'missing', noteCls: '' },
	6: { label: '2. Erzeuger (Heizstab)', quality: 'pending', noteCls: 'warn' },
	7: { label: 'Kühlen', quality: 'info', noteCls: 'info' },
};

class LuxtronikHydraulicsFlow extends LuxtronikBaseCard {
	static get defaultAccent() {
		return 'emerald';
	}

	static get stateMap() {
		return {
			connected: 'info.connection',
			lastUpdate: 'info.lastUpdate',
			modeCode: 'Information.08_OperatingState.WP_BZ_akt',
			duration: 'Information.08_OperatingState.heatpump_duration',
			supplyTemp: 'Information.01_Temperatures.temperature_supply',
			returnTemp: 'Information.01_Temperatures.temperature_return',
			returnTarget: 'Information.01_Temperatures.temperature_target_return',
			outsideTemp: 'Information.01_Temperatures.temperature_outside',
			sourceIn: 'Information.01_Temperatures.temperature_heat_source_in',
			sourceOut: 'Information.01_Temperatures.temperature_heat_source_out',
			wwTemp: 'Information.01_Temperatures.Wamwassertemperatur_Ist',
			wwTarget: 'Information.01_Temperatures.Wamwassertemperatur_Soll',
			wwHyst: 'Settings.03_HotWater.hotWaterTemperatureHysteresis',
			vd1: 'Information.03_Outputs.VD1out',
			hup: 'Information.03_Outputs.HUPout',
			bup: 'Information.03_Outputs.BUPout',
			av: 'Information.03_Outputs.AVout',
			zw1: 'Information.03_Outputs.ZW1out',
			zipActive: 'Information.03_Outputs.Virtual_ZIP_Status',
			zipRemaining: 'Information.03_Outputs.Virtual_ZIP_Remaining_Time',
			zipAction: 'Actions.Activate_Zip',
			freq: 'Information.12_SystemInfo.pump_frequency',
			liveThermalPower: 'Information.16_Efficiency.Live.live_thermal_power',
			liveElectricalPower: 'Information.16_Efficiency.Live.live_electrical_power',
			liveQualityJson: 'Information.16_Efficiency.Live.live_quality_json',
			heatPower: 'Information.12_SystemInfo.current_heat_output',
			elecPower: 'Information.12_SystemInfo.current_power_consumption',
			hupVoltage: 'Settings.04_HUP.heating_system_circ_pump_voltage_nominal',
			pvBoost: 'Information.17_PV_Surplus.pv_boost_active',
		};
	}

	static get actionMap() {
		return {
			'activate-zip': 'Actions.Activate_Zip',
			'force-ww': 'Actions.Zwangswarmwasser',
		};
	}

	constructor() {
		super();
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
	 * Liest zentrale Leistungsdaten bevorzugt aus `16_Efficiency.Live` samt Methodik aus `live_quality_json`.
	 * Ein Fallback auf `12_SystemInfo` wird ausdrücklich kenntlich gemacht.
	 *
	 * @param {boolean} isOffline - Offline-Flag.
	 * @returns {{
	 *   thermalW: number | null,
	 *   electricalW: number | null,
	 *   thermalSource: string,
	 *   isEstimated: boolean
	 * }} Leistung und Herkunft.
	 */
	_resolveLivePower(isOffline) {
		if (isOffline) {
			return { thermalW: null, electricalW: null, thermalSource: 'keine Daten', isEstimated: false };
		}

		const qMeta = this._getStateMeta('liveQualityJson', { staleAfterSec: 0 });
		const qParsed = qMeta.isMissing || qMeta.isError ? null : this._parseJson(qMeta.confirmedVal, null);
		const qObj =
			qParsed && typeof qParsed === 'object' && !Array.isArray(qParsed)
				? /** @type {Record<string, unknown>} */ (qParsed)
				: null;

		const liveTh = this._getConfirmedNum('liveThermalPower', { staleAfterSec: 0 });
		const liveEl = this._getConfirmedNum('liveElectricalPower', { staleAfterSec: 0 });
		const fbTh = this._getConfirmedNum('heatPower', { staleAfterSec: 0 });
		const fbEl = this._getConfirmedNum('elecPower', { staleAfterSec: 0 });

		const thSrcText = String(qObj?.thermalSource || qObj?.thermalMethod || '').toLowerCase();
		const isEstimated = Boolean(
			qObj &&
			(qObj.thermalEstimated === true ||
				qObj.isEstimated === true ||
				thSrcText.includes('est') ||
				thSrcText.includes('approx') ||
				thSrcText.includes('schätz') ||
				thSrcText.includes('delta')),
		);

		let thermalW = null;
		let thermalSource = 'kein Leistungswert';
		if (liveTh !== null) {
			thermalW = liveTh;
			thermalSource = isEstimated ? 'Geschätzte Leistung (Live)' : 'Gemessene Leistung (Live)';
		} else if (fbTh !== null) {
			thermalW = fbTh;
			thermalSource = 'SystemInfo-Fallback';
		}

		const electricalW = liveEl !== null ? liveEl : fbEl;
		return { thermalW, electricalW, thermalSource, isEstimated };
	}

	/**
	 * Schaltet die Zirkulationspumpe (ZIP) mit optionalem Sicherheitsdialog und Schreib-Feedback.
	 */
	async _handleZipAction() {
		if (!this._canAct(true)) {
			return;
		}
		const zipState = this._getBoolTriState('zipActive', { staleAfterSec: 0 });
		const nextState = zipState !== true;

		if (this._settings?.confirmActions !== false) {
			const ok = await this._confirmAction({
				title: nextState ? 'Zirkulation starten?' : 'Zirkulation stoppen?',
				description: nextState
					? 'Aktiviert die Warmwasser-Zirkulationspumpe (ZIP) für die konfigurierte Laufzeit.'
					: 'Sendet einen Stopp-Befehl an die laufende Zirkulationspumpe (ZIP).',
				confirmLabel: nextState ? 'ZIP starten' : 'ZIP stoppen',
			});
			if (!ok) {
				return;
			}
		}

		await this._writeState('Actions.Activate_Zip', nextState, {
			pendingText: nextState ? 'ZIP-Start wird gesendet …' : 'ZIP-Stopp wird gesendet …',
			successText: nextState ? 'ZIP-Start übermittelt.' : 'ZIP-Stopp übermittelt. Warte auf Bestätigung.',
		});
	}

	/**
	 * Löst eine einmalige Warmwasserladung aus (ohne Basis-Sollwert zu verändern).
	 */
	async _handleForceWwAction() {
		if (!this._canAct(true)) {
			return;
		}
		if (this._settings?.confirmActions !== false) {
			const ok = await this._confirmAction({
				title: 'Warmwasser 1× aufheizen?',
				description:
					'Startet eine einmalige Speicherladung. Der gespeicherte Basis-Sollwert bleibt unverändert.',
				confirmLabel: '1× aufheizen',
			});
			if (!ok) {
				return;
			}
		}
		await this._writeState('Actions.Zwangswarmwasser', true, {
			pendingText: 'Anforderung „1× aufheizen“ wird gesendet …',
			successText: 'Anforderung „1× aufheizen“ übermittelt.',
		});
	}

	/**
	 * Formatiert einen dreiwertigen Aktorstatus ohne fehlende Werte als „Aus“ darzustellen.
	 *
	 * @param {boolean | null} state - Bestätigter Boolean oder null.
	 * @param {string} [onLabel] - Text für true.
	 * @returns {string} Klartextstatus.
	 */
	_fmtTriActor(state, onLabel = 'Ein') {
		if (state === true) {
			return onLabel;
		}
		if (state === false) {
			return 'Aus';
		}
		return 'Unbekannt';
	}

	_renderBase() {
		const tpl = document.createElement('template');
		tpl.innerHTML = `
			<style>
				${LUX_DESIGN_STYLES}

				.hyd-flow-diagram {
					display: grid;
					grid-template-columns: minmax(0, 1fr) 28px minmax(0, 1fr) 28px minmax(0, 1fr);
					align-items: center;
					gap: 8px;
					margin: 18px 0;
				}
				.hyd-node {
					text-align: center;
					background: var(--lux-soft);
					border: 1px solid var(--lux-line);
					border-radius: 15px;
					padding: 16px 11px;
					min-width: 0;
					transition: border-color 0.2s ease;
				}
				.hyd-node.active {
					border-color: color-mix(in srgb, var(--lux-accent) 48%, transparent);
				}
				.hyd-node-icon {
					display: inline-flex;
					align-items: center;
					justify-content: center;
					width: 32px;
					height: 32px;
					color: var(--lux-accent);
				}
				.hyd-node-icon svg {
					width: 28px;
					height: 28px;
				}
				.hyd-node strong {
					display: block;
					font-size: 14px;
					margin: 7px 0 4px;
				}
				.hyd-node-num {
					font-size: 24px;
					font-weight: 730;
					letter-spacing: -0.6px;
					font-variant-numeric: tabular-nums;
					overflow-wrap: anywhere;
				}
				.hyd-node-meta {
					font-size: 10.5px;
					color: var(--lux-muted);
					margin-top: 5px;
					line-height: 1.35;
					font-variant-numeric: tabular-nums;
				}

				.hyd-arrow {
					font-size: 22px;
					line-height: 1;
					color: var(--lux-accent);
					text-align: center;
					user-select: none;
				}
				.hyd-flow-diagram.unknown .hyd-arrow,
				.hyd-flow-diagram.unknown .hyd-node-icon {
					color: var(--lux-muted);
					opacity: 0.72;
				}
				.hyd-flow-diagram.animate .hyd-arrow {
					animation: hydPulse 1.8s ease-in-out infinite;
				}
				@keyframes hydPulse {
					0%, 100% { opacity: 0.45; }
					50% { opacity: 1; }
				}

				.hyd-controls {
					display: flex;
					flex-wrap: wrap;
					gap: 8px;
					margin-top: 14px;
				}
				.hyd-controls .lux-btn {
					flex: 1 1 130px;
				}
				.hyd-controls .lux-btn.zip-on {
					color: var(--lux-green);
					border-color: color-mix(in srgb, var(--lux-green) 45%, transparent);
					background: var(--lux-green-soft);
				}
				.hyd-controls .lux-btn.zip-warn {
					color: var(--lux-amber);
					border-color: color-mix(in srgb, var(--lux-amber) 45%, transparent);
					background: var(--lux-amber-soft);
				}

				:host([data-compact="true"]) .hyd-flow-diagram {
					grid-template-columns: minmax(0, 1fr);
					gap: 6px;
					margin: 12px 0;
				}
				:host([data-compact="true"]) .hyd-node {
					display: grid;
					grid-template-columns: 36px minmax(0, 1fr) auto;
					align-items: center;
					gap: 4px 10px;
					text-align: left;
					padding: 11px 12px;
				}
				:host([data-compact="true"]) .hyd-node strong { margin: 0; font-size: 13px; }
				:host([data-compact="true"]) .hyd-node-num { font-size: 18px; text-align: right; }
				:host([data-compact="true"]) .hyd-node-meta { grid-column: 2 / 4; margin-top: 2px; }
				:host([data-compact="true"]) .hyd-arrow { transform: rotate(90deg); font-size: 18px; }

				@container (max-width: 460px) {
					.hyd-flow-diagram {
						grid-template-columns: minmax(0, 1fr);
						gap: 6px;
						margin: 14px 0;
					}
					.hyd-node {
						display: grid;
						grid-template-columns: 36px minmax(0, 1fr) auto;
						align-items: center;
						gap: 4px 10px;
						text-align: left;
						padding: 12px;
					}
					.hyd-node strong { margin: 0; font-size: 13px; }
					.hyd-node-num { font-size: 19px; text-align: right; }
					.hyd-node-meta { grid-column: 2 / 4; margin-top: 2px; }
					.hyd-arrow { transform: rotate(90deg); font-size: 19px; }
				}
			</style>

			<article class="lux-card">
				<header class="lux-header">
					<div class="lux-symbol">${luxIcon('heat')}</div>
					<div class="lux-head">
						<h2 data-ref="title">Hydraulik auf einen Blick</h2>
						<p class="lux-sub" data-ref="subtitle">Vereinfachter Wirkpfad \u2013 keine erfundenen Pumpen- oder Ventilzustände</p>
					</div>
					<div class="lux-head-right" data-ref="headerBadges"></div>
				</header>

				<div class="lux-split">
					<div data-ref="modeBadgeWrap">${luxBadge('missing', 'Warte auf Daten')}</div>
					<span class="lux-small lux-muted lux-num" data-ref="powerSummary">Thermisch \u2013 · Elektrisch \u2013</span>
				</div>

				<div class="hyd-flow-diagram unknown" data-ref="flowDiagram">
					<div class="hyd-node" data-ref="nodeSource">
						<span class="hyd-node-icon">${luxIcon('sun')}</span>
						<strong>Umgebung</strong>
						<div class="hyd-node-num" data-ref="valOutside">\u2013</div>
						<div class="hyd-node-meta" data-ref="metaOutside">Außentemperatur, nicht Quellleistung</div>
					</div>

					<span class="hyd-arrow" aria-hidden="true" data-ref="arrow1">\u2192</span>

					<div class="hyd-node" data-ref="nodeHp">
						<span class="hyd-node-icon">${luxIcon('bolt')}</span>
						<strong>Wärmepumpe</strong>
						<div class="hyd-node-num" data-ref="valHpPower">\u2013</div>
						<div class="hyd-node-meta" data-ref="metaHp">kein Leistungswert</div>
					</div>

					<span class="hyd-arrow" aria-hidden="true" data-ref="arrow2">\u2192</span>

					<div class="hyd-node" data-ref="nodeTarget">
						<span class="hyd-node-icon" data-ref="targetIconWrap">${luxIcon('circuits')}</span>
						<strong data-ref="targetTitle">Ziel unbekannt</strong>
						<div class="hyd-node-num" data-ref="valTargetTemp">\u2013</div>
						<div class="hyd-node-meta" data-ref="metaTarget">\u2013</div>
					</div>
				</div>

				<div class="lux-metrics">
					<div class="lux-metric">
						<span class="lux-metric-label">Vorlauf</span>
						<strong data-ref="valSupply">\u2013</strong>
					</div>
					<div class="lux-metric">
						<span class="lux-metric-label">Rücklauf</span>
						<strong data-ref="valReturn">\u2013</strong>
					</div>
					<div class="lux-metric">
						<span class="lux-metric-label">Spreizung</span>
						<strong data-ref="valSpread">\u2013</strong>
					</div>
				</div>

				<details class="lux-details" data-ref="actorsDetails">
					<summary>Warmwasser, Quelle & bestätigte Aktorzustände</summary>
					<div style="margin-top:6px">
						<div class="lux-row"><span>Warmwasser (Ist / Soll)</span><strong data-ref="rowWw">\u2013</strong></div>
						<div class="lux-row"><span>Rücklauf-Soll</span><strong data-ref="rowReturnTarget">\u2013</strong></div>
						<div class="lux-row"><span>Wärmequelle (TWE / TWA)</span><strong data-ref="rowSource">\u2013</strong></div>
						<div class="lux-row"><span>Verdichter (VD1) / Heizstab (ZWE1)</span><strong data-ref="rowVdZwe">\u2013</strong></div>
						<div class="lux-row"><span>Heizungspumpe (HUP) / BUP</span><strong data-ref="rowHupBup">\u2013</strong></div>
					</div>
				</details>

				<div class="lux-note" data-ref="infoNote">
					Schematische Orientierung, kein vollständiger Hydraulikplan. Fehlende Aktor-/Volumenstromdaten werden nicht aus dem Verdichterstatus abgeleitet.
				</div>

				<div class="hyd-controls hidden" data-ref="controlsBar">
					<button class="lux-btn" type="button" data-ref="btnZip">Zirkulation</button>
					<button class="lux-btn primary" type="button" data-ref="btnForceWw">WW 1× aufheizen</button>
				</div>

				<div class="lux-write-feedback hidden" data-ref="writeFeedback" role="status"></div>

				<footer class="lux-footer">
					<span data-ref="footerZip">ZIP: \u2013</span>
					<span data-ref="footerAge">Messwertalter \u2013</span>
				</footer>
			</article>
		`;
		this.shadowRoot.appendChild(tpl.content.cloneNode(true));
	}

	_collectRefs() {
		super._collectRefs();
		const r = this._refs;
		if (r.btnZip) {
			r.btnZip.addEventListener('click', () => {
				void this._handleZipAction();
			});
		}
		if (r.btnForceWw) {
			r.btnForceWw.addEventListener('click', () => {
				void this._handleForceWwAction();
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

		r.title.textContent = String(cfg.title || 'Hydraulik auf einen Blick');

		const connState = this._getBoolTriState('connected', { staleAfterSec: 0 });
		const isOffline = !prefix || !this._socket || connState === false;

		const now = Date.now();
		const lastUpdateMs = this._parseTsMs(this._getStateMeta('lastUpdate', { staleAfterSec: 0 }).confirmedVal);
		const coreQual = this._getOverallQuality(['modeCode', 'supplyTemp', 'returnTemp', 'outsideTemp'], {
			staleAfterSec: 0,
		});
		const pollAgeSec = lastUpdateMs !== null ? Math.max(0, (now - lastUpdateMs) / 1000) : coreQual.maxAgeSec;
		const isStale =
			!isOffline && lastUpdateMs !== null && now - lastUpdateMs > this.constructor.defaultStaleAfterSec * 1000;

		const modeCode = isOffline ? null : this._getConfirmedNum('modeCode', { staleAfterSec: 0 });
		const vd1 = isOffline ? null : this._getBoolTriState('vd1', { staleAfterSec: 0 });
		const hup = isOffline ? null : this._getBoolTriState('hup', { staleAfterSec: 0 });
		const bup = isOffline ? null : this._getBoolTriState('bup', { staleAfterSec: 0 });
		const av = isOffline ? null : this._getBoolTriState('av', { staleAfterSec: 0 });
		const zw1 = isOffline ? null : this._getBoolTriState('zw1', { staleAfterSec: 0 });
		const pvBoost = isOffline ? null : this._getBoolTriState('pvBoost', { staleAfterSec: 0 });

		const isDefrost = !isOffline && (modeCode === 4 || av === true);
		const isCooling = !isOffline && !isDefrost && modeCode === 7;
		const isWw = !isOffline && !isDefrost && !isCooling && modeCode === 1;
		const isZwe = !isOffline && (zw1 === true || modeCode === 6);
		const isHeating = !isOffline && !isDefrost && !isCooling && !isWw && modeCode === 0;
		const isConfirmedActive = !isOffline && !isStale && (vd1 === true || isZwe || isDefrost || isCooling);

		// Header & Badges
		if (r.subtitle) {
			if (!prefix) {
				r.subtitle.textContent = 'Bitte Adapter-Instanz in den Einstellungen wählen';
			} else if (connState === false) {
				r.subtitle.textContent = `${prefix} · Keine Verbindung zur Wärmepumpe`;
			} else {
				r.subtitle.textContent = 'Vereinfachter Wirkpfad \u2013 keine erfundenen Pumpen- oder Ventilzustände';
			}
		}

		if (r.headerBadges) {
			const badges = [];
			if (pvBoost === true) {
				badges.push(luxBadge('warn', 'PV-Boost'));
			}
			if (isZwe) {
				badges.push(luxBadge('pending', 'Heizstab aktiv'));
			}
			if (this._editMode) {
				badges.push(luxBadge('info', 'Bearbeitung'));
			}
			r.headerBadges.innerHTML = badges.join('');
		}

		// Leistungsdaten (bevorzugt zentrale Live-States)
		const pwr = this._resolveLivePower(isOffline);
		const powerPrefix = isCooling ? 'Kälte' : 'Thermisch';
		if (r.powerSummary) {
			const estMark = pwr.isEstimated && pwr.thermalW !== null ? '~' : '';
			r.powerSummary.textContent = `${powerPrefix} ${estMark}${luxPower(pwr.thermalW)} · Elektrisch ${luxPower(pwr.electricalW)}`;
		}

		// Modus-Badge
		if (r.modeBadgeWrap) {
			if (isOffline) {
				r.modeBadgeWrap.innerHTML = luxBadge('missing', 'Keine Verbindung');
			} else if (coreQual.quality === 'error') {
				r.modeBadgeWrap.innerHTML = luxBadge('error', 'Sensorfehler');
			} else if (isStale) {
				r.modeBadgeWrap.innerHTML = luxBadge('stale', 'Messwerte veraltet');
			} else if (modeCode !== null && MODE_INFO[modeCode]) {
				const dur = String(this._getStateMeta('duration', { staleAfterSec: 0 }).confirmedVal || '').trim();
				const info = MODE_INFO[modeCode];
				r.modeBadgeWrap.innerHTML = luxBadge(info.quality, dur ? `${info.label} · ${dur}` : info.label);
			} else {
				r.modeBadgeWrap.innerHTML = luxBadge('missing', 'Betriebsart unbekannt');
			}
		}

		// Wirkpfad-Knoten & Pfeile
		const outsideC = isOffline ? null : this._getConfirmedNum('outsideTemp', { staleAfterSec: 0 });
		const sourceInC = isOffline ? null : this._getConfirmedNum('sourceIn', { staleAfterSec: 0 });
		const sourceOutC = isOffline ? null : this._getConfirmedNum('sourceOut', { staleAfterSec: 0 });
		const supplyC = isOffline ? null : this._getConfirmedNum('supplyTemp', { staleAfterSec: 0 });
		const returnC = isOffline ? null : this._getConfirmedNum('returnTemp', { staleAfterSec: 0 });
		const returnTargetC = isOffline ? null : this._getConfirmedNum('returnTarget', { staleAfterSec: 0 });
		const spreadK = supplyC !== null && returnC !== null ? supplyC - returnC : null;
		const wwIstC = isOffline ? null : this._getConfirmedNum('wwTemp', { staleAfterSec: 0 });
		const wwSollC = isOffline ? null : this._getConfirmedNum('wwTarget', { staleAfterSec: 0 });
		const wwHystK = isOffline ? null : this._getConfirmedNum('wwHyst', { staleAfterSec: 0 });

		const reverseFlow = isDefrost || isCooling;
		const arrowChar = reverseFlow ? '\u2190' : '\u2192';
		const isFlowKnown = !isOffline && !isStale && modeCode !== null && modeCode !== 5 && modeCode !== 3;
		const allowAnimate = cfg.animateFlow === true && isConfirmedActive && isFlowKnown;

		if (r.flowDiagram) {
			r.flowDiagram.classList.toggle('unknown', !isFlowKnown);
			r.flowDiagram.classList.toggle('animate', allowAnimate);
		}
		if (r.arrow1) {
			r.arrow1.textContent = arrowChar;
		}
		if (r.arrow2) {
			r.arrow2.textContent = arrowChar;
		}

		if (r.nodeSource) {
			r.nodeSource.classList.toggle('active', isConfirmedActive && !isZwe);
		}
		if (r.nodeHp) {
			r.nodeHp.classList.toggle('active', isConfirmedActive);
		}
		if (r.nodeTarget) {
			r.nodeTarget.classList.toggle('active', isFlowKnown);
		}

		// Knoten 1: Umgebung / Quelle
		if (r.valOutside) {
			r.valOutside.textContent = luxFmt(outsideC, 1, '°C');
		}
		if (r.metaOutside) {
			r.metaOutside.textContent =
				sourceInC !== null || sourceOutC !== null
					? `TWE ${luxFmt(sourceInC, 1, '°C')} · TWA ${luxFmt(sourceOutC, 1, '°C')}`
					: 'Außentemperatur, nicht Quellleistung';
		}

		// Knoten 2: Wärmepumpe
		const freqNum = isOffline ? null : this._getConfirmedNum('freq', { staleAfterSec: 0 });
		if (r.valHpPower) {
			r.valHpPower.textContent =
				pwr.thermalW !== null ? `${pwr.isEstimated ? '~' : ''}${luxPower(pwr.thermalW)}` : '\u2013';
		}
		if (r.metaHp) {
			const vdText =
				vd1 === true
					? freqNum !== null && freqNum > 0
						? `VD1 ${luxFmt(freqNum, 0, 'Hz')}`
						: 'VD1 Ein'
					: vd1 === false
						? 'VD1 Aus'
						: 'VD1 unbekannt';
			r.metaHp.textContent = pwr.thermalW !== null ? `${pwr.thermalSource} · ${vdText}` : vdText;
		}

		// Knoten 3: Ziel (Heizkreis / Warmwasserspeicher / Unbekannt)
		if (r.targetIconWrap && r.targetTitle && r.valTargetTemp && r.metaTarget) {
			if (isOffline || modeCode === null) {
				r.targetIconWrap.innerHTML = luxIcon('circuits');
				r.targetTitle.textContent = 'Ziel unbekannt';
				r.valTargetTemp.textContent = '\u2013';
				r.metaTarget.textContent = 'Live-Wirkpfad nicht verfügbar';
			} else if (isWw) {
				r.targetIconWrap.innerHTML = luxIcon('drop');
				r.targetTitle.textContent = 'Warmwasserspeicher';
				r.valTargetTemp.textContent = luxFmt(wwIstC, 1, '°C');
				r.metaTarget.textContent =
					wwSollC !== null ? `Speicher-Ist · Soll ${luxFmt(wwSollC, 1, '°C')}` : 'Speicher-Isttemperatur';
			} else if (isCooling) {
				r.targetIconWrap.innerHTML = luxIcon('circuits');
				r.targetTitle.textContent = 'Heizkreis (Kühlen)';
				r.valTargetTemp.textContent = luxFmt(returnC, 1, '°C');
				r.metaTarget.textContent = 'Rücklauftemperatur · Wärmeabfuhr';
			} else if (isDefrost) {
				r.targetIconWrap.innerHTML = luxIcon('circuits');
				r.targetTitle.textContent = 'Heizkreis (Abtauen)';
				r.valTargetTemp.textContent = luxFmt(returnC, 1, '°C');
				r.metaTarget.textContent = 'Wärmeentzug zum Abtauen';
			} else {
				r.targetIconWrap.innerHTML = luxIcon('circuits');
				r.targetTitle.textContent = isHeating || isZwe ? 'Heizkreis' : 'Heizkreis (Standby)';
				r.valTargetTemp.textContent = luxFmt(returnC, 1, '°C');
				r.metaTarget.textContent =
					returnTargetC !== null ? `Rücklauf · Soll ${luxFmt(returnTargetC, 1, '°C')}` : 'Rücklauftemperatur';
			}
		}

		// 3er-Temperatur-Metriken
		if (r.valSupply) {
			r.valSupply.textContent = luxFmt(supplyC, 1, '°C');
		}
		if (r.valReturn) {
			r.valReturn.textContent = luxFmt(returnC, 1, '°C');
		}
		if (r.valSpread) {
			r.valSpread.textContent = luxFmt(spreadK, 1, 'K');
		}

		// Aufklappbare Details (keine abgeleiteten Aktorzustände!)
		if (r.rowWw) {
			const reserve =
				wwIstC !== null && wwSollC !== null && wwHystK !== null
					? ` (Res. ${wwIstC - (wwSollC - wwHystK) >= 0 ? '+' : ''}${luxFmt(wwIstC - (wwSollC - wwHystK), 1, 'K')})`
					: '';
			r.rowWw.textContent = `${luxFmt(wwIstC, 1, '°C')} / ${luxFmt(wwSollC, 1, '°C')}${reserve}`;
		}
		if (r.rowReturnTarget) {
			r.rowReturnTarget.textContent = luxFmt(returnTargetC, 1, '°C');
		}
		if (r.rowSource) {
			r.rowSource.textContent = `${luxFmt(sourceInC, 1, '°C')} / ${luxFmt(sourceOutC, 1, '°C')}`;
		}
		if (r.rowVdZwe) {
			r.rowVdZwe.textContent = `${this._fmtTriActor(vd1)} / ${this._fmtTriActor(zw1, 'Aktiv')}`;
		}
		if (r.rowHupBup) {
			const hupV = isOffline ? null : this._getConfirmedNum('hupVoltage', { staleAfterSec: 0 });
			const hupTxt =
				hupV !== null ? `${this._fmtTriActor(hup)} (${luxFmt(hupV, 1, 'V')})` : this._fmtTriActor(hup);
			r.rowHupBup.textContent = `${hupTxt} / ${this._fmtTriActor(bup)}`;
		}

		// Erklärbox
		if (r.infoNote) {
			if (isOffline) {
				r.infoNote.className = 'lux-note warn';
				r.infoNote.textContent =
					'Keine Verbindung zur Wärmepumpe. Der Live-Wirkpfad ist unbekannt; fehlende Aktor- und Sensordaten werden nicht ergänzt.';
			} else if (isDefrost) {
				r.infoNote.className = 'lux-note info';
				r.infoNote.textContent =
					'Abtaubetrieb aktiv: Die Anlage entzieht dem Heizkreis kurzzeitig Wärme, um den Verdampfer abzutauen.';
			} else if (isCooling) {
				r.infoNote.className = 'lux-note info';
				r.infoNote.textContent =
					'Kühlbetrieb aktiv: Wärme wird aus dem Heizkreis über die Wärmepumpe nach außen abgeführt.';
			} else if (isZwe) {
				r.infoNote.className = 'lux-note warn';
				r.infoNote.textContent =
					'Zweiter Wärmeerzeuger (Heizstab) ist aktiv. Schematische Orientierung – kein vollständiger Hydraulikplan.';
			} else {
				const animText = allowAnimate
					? 'Dezente Flussanzeige aktiv (reduzierbar über Einstellungen / System).'
					: 'Keine künstlichen Flussanimationen.';
				r.infoNote.className = 'lux-note';
				r.infoNote.textContent = `Schematische Orientierung, kein vollständiger Hydraulikplan. Fehlende Aktor-/Volumenstromdaten werden nicht aus dem Verdichterstatus abgeleitet. ${animText}`;
			}
		}

		// Aktionen & ZIP-Pending-Sichtbarkeit (P1)
		const showControls = cfg.showControls !== false;
		const canAct = this._canAct(true) && !isOffline && !isStale;
		const zipState = isOffline ? null : this._getBoolTriState('zipActive', { staleAfterSec: 0 });
		const zipRemSec = isOffline ? null : this._getConfirmedNum('zipRemaining', { staleAfterSec: 0 });
		const zipActMeta = this._getStateMeta('zipAction', { staleAfterSec: 0 });
		const zipStopPending =
			zipActMeta.isPending && this._toTriBool(zipActMeta.requestedVal) === false && zipState === true;
		const zipStartPending =
			zipActMeta.isPending && this._toTriBool(zipActMeta.requestedVal) === true && zipState !== true;

		if (r.controlsBar) {
			r.controlsBar.classList.toggle('hidden', !showControls);
		}
		if (r.btnZip) {
			r.btnZip.disabled = !canAct;
			r.btnZip.classList.toggle('zip-on', zipState === true && !zipStopPending);
			r.btnZip.classList.toggle('zip-warn', zipStopPending || zipStartPending);
			if (zipStopPending) {
				r.btnZip.textContent = 'ZIP Stopp offen …';
			} else if (zipStartPending) {
				r.btnZip.textContent = 'ZIP Start offen …';
			} else if (zipState === true) {
				r.btnZip.textContent =
					zipRemSec !== null && zipRemSec > 0 ? `ZIP stoppen (${this._fmtSec(zipRemSec)})` : 'ZIP stoppen';
			} else {
				r.btnZip.textContent = 'ZIP starten';
			}
		}
		if (r.btnForceWw) {
			r.btnForceWw.disabled = !canAct;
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
		if (r.footerZip) {
			if (isOffline) {
				r.footerZip.textContent = 'ZIP: Live-Status unbekannt';
			} else if (zipStopPending) {
				r.footerZip.textContent = 'ZIP: Stopp unbestätigt (läuft noch)';
			} else if (zipStartPending) {
				r.footerZip.textContent = 'ZIP: Start angefordert';
			} else if (zipState === true) {
				r.footerZip.textContent =
					zipRemSec !== null && zipRemSec > 0
						? `ZIP: Läuft · ${this._fmtSec(zipRemSec)}`
						: 'ZIP: Läuft (bestätigt)';
			} else if (zipState === false) {
				r.footerZip.textContent = 'ZIP: Aus (bestätigt)';
			} else {
				r.footerZip.textContent = 'ZIP: Status unbekannt';
			}
		}
		if (r.footerAge) {
			r.footerAge.textContent =
				pollAgeSec !== null ? `Messwertalter ${luxAgeText(pollAgeSec)}` : 'Messwertalter \u2013';
		}
	}
}

if (!customElements.get('luxtronik-hydraulics-flow')) {
	customElements.define('luxtronik-hydraulics-flow', LuxtronikHydraulicsFlow);
}
