/**
 * <luxtronik-dhw-tank>
 * V2-Warmwasser- & Zirkulationskarte für `@iobroker/web-components`.
 * Zeigt Speicher-Ist-Temperatur, Temperaturskala mit Nachladeschwelle und Reserve,
 * strikt getrennten bestätigten vs. angeforderten Sollwert sowie getrennte Aktionen
 * (Sollwert speichern, 1× aufheizen, Zirkulation).
 */
import { LUX_DESIGN_STYLES, LuxtronikBaseCard, luxAgeText, luxBadge, luxFmt, luxIcon } from './luxtronik-base.js';

const DEFAULT_TARGET_MIN = 35;
const DEFAULT_TARGET_MAX = 65;
const TARGET_REL_PATH = 'Settings.03_HotWater.temperature_hot_water_target';

class LuxtronikDhwTank extends LuxtronikBaseCard {
	static get defaultAccent() {
		return 'blue';
	}

	static get stateMap() {
		return {
			connected: 'info.connection',
			lastUpdate: 'info.lastUpdate',
			wwTemp: 'Information.01_Temperatures.Warmwassertemperatur_Ist',
			wwTarget: 'Information.01_Temperatures.Warmwassertemperatur_Soll',
			wwTargetSetting: TARGET_REL_PATH,
			wwHyst: 'Settings.03_HotWater.hotWaterTemperatureHysteresis',
			wwStatus: 'Information.08_OperatingState.opStateHotWaterString',
			modeCode: 'Information.08_OperatingState.WP_BZ_akt',
			vd1: 'Information.03_Outputs.VD1out',
			zipActive: 'Information.03_Outputs.Virtual_ZIP_Status',
			zipRemaining: 'Information.03_Outputs.Virtual_ZIP_Remaining_Time',
			zipAction: 'Actions.Activate_Zip',
			zipDurationNormal: 'Settings.05_ZIP.zip_aktiv',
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
		this._draftTarget = null;
		this._localPendingTarget = null;
		this._targetMin = DEFAULT_TARGET_MIN;
		this._targetMax = DEFAULT_TARGET_MAX;
		this._boundsSeq = 0;
		this._boundsPrefix = '';
		this._lastPrefix = '';
		this._freshnessTimer = null;
	}

	set socket(value) {
		if (this.socket !== value) {
			this._boundsPrefix = '';
			this._boundsSeq++;
		}
		super.socket = value;
		if (this._connected) {
			this._loadTargetBounds(true);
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
			this._draftTarget = null;
			this._localPendingTarget = null;
			this._boundsPrefix = '';
			if (this._connected) {
				this._loadTargetBounds(true);
			}
		}
	}

	get settings() {
		return super.settings;
	}

	connectedCallback() {
		super.connectedCallback();
		this._loadTargetBounds(true);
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
	 * Liest die gültigen Min-/Max-Grenzen des Warmwasser-Sollwerts aus dem ioBroker-Objektvertrag.
	 *
	 * @param {boolean} [force] - Erzwingt erneutes Auslesen.
	 */
	_loadTargetBounds(force = false) {
		const prefix = this._getInstancePrefix();
		if (!prefix || !this._socket || !this._connected) {
			return;
		}
		if (!force && prefix === this._boundsPrefix) {
			return;
		}
		this._boundsPrefix = prefix;
		this._targetMin = DEFAULT_TARGET_MIN;
		this._targetMax = DEFAULT_TARGET_MAX;

		const socketObj = this._socket;
		if (typeof socketObj.getObject !== 'function') {
			return;
		}

		const seq = ++this._boundsSeq;
		const oid = `${prefix}.${TARGET_REL_PATH}`;

		Promise.resolve(socketObj.getObject(oid))
			.then(obj => {
				if (!this._connected || seq !== this._boundsSeq || this._socket !== socketObj) {
					return;
				}
				const common =
					obj && typeof obj === 'object' && obj.common && typeof obj.common === 'object' ? obj.common : null;
				const minNum = this._toNum(common?.min);
				const maxNum = this._toNum(common?.max);
				if (minNum !== null && maxNum !== null && maxNum > minNum && minNum >= 20 && maxNum <= 75) {
					this._targetMin = minNum;
					this._targetMax = maxNum;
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
	_parseLastUpdateMs(raw) {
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
	 * Begrenzt einen Sollwert auf die gültigen Objektgrenzen in 0,5-K-Schritten.
	 *
	 * @param {number} val - Rohwert in °C.
	 * @returns {number} Begrenzter Wert.
	 */
	_clampTarget(val) {
		const rounded = Math.round(val * 2) / 2;
		return Math.max(this._targetMin, Math.min(this._targetMax, rounded));
	}

	/**
	 * Liefert den aktuell bestätigten Sollwert (ohne unbestätigte `ack=false`-Werte).
	 *
	 * @returns {number | null} Bestätigter Sollwert in °C oder null.
	 */
	_getConfirmedTarget() {
		const liveMeta = this._getStateMeta('wwTarget', { staleAfterSec: 0 });
		const setMeta = this._getStateMeta('wwTargetSetting', { staleAfterSec: 0 });
		const liveVal = !liveMeta.isError && !liveMeta.isMissing ? this._toNum(liveMeta.confirmedVal) : null;
		const setVal = !setMeta.isError && !setMeta.isMissing ? this._toNum(setMeta.confirmedVal) : null;
		return liveVal ?? setVal;
	}

	/**
	 * Liefert einen ausstehenden, noch nicht bestätigten Sollwert (`ack=false`).
	 *
	 * @returns {number | null} Angeforderter Sollwert oder null.
	 */
	_getRequestedTarget() {
		const setMeta = this._getStateMeta('wwTargetSetting', { staleAfterSec: 0 });
		const liveMeta = this._getStateMeta('wwTarget', { staleAfterSec: 0 });

		const setReq = !setMeta.isError ? this._toNum(setMeta.requestedVal) : null;
		const liveReq = !liveMeta.isError ? this._toNum(liveMeta.requestedVal) : null;

		if (this._localPendingTarget) {
			const confirmed = this._getConfirmedTarget();
			const elapsed = Date.now() - this._localPendingTarget.ts;
			const confirmedAfterSend =
				(setMeta.isConfirmed && setMeta.ts >= this._localPendingTarget.ts) ||
				(confirmed !== null && Math.abs(confirmed - this._localPendingTarget.value) < 0.05);
			if (confirmedAfterSend || elapsed > 45000) {
				this._localPendingTarget = null;
			}
		}

		return setReq ?? liveReq ?? this._localPendingTarget?.value ?? null;
	}

	/**
	 * Speichert den lokal vorgewählten Sollwert nach optionaler Sicherheitsabfrage.
	 */
	async _saveTarget() {
		if (!this._canAct(true)) {
			return;
		}
		const confirmed = this._getConfirmedTarget();
		if (this._draftTarget === null) {
			return;
		}
		const target = this._clampTarget(this._draftTarget);
		if (confirmed !== null && Math.abs(target - confirmed) < 0.05) {
			this._draftTarget = null;
			this._scheduleUpdate();
			return;
		}

		if (this._settings?.confirmActions !== false) {
			const ok = await this._confirmAction({
				title: 'Warmwasser-Sollwert speichern?',
				description: `Neuen Sollwert ${luxFmt(target, 1, '°C')} an den Regler anfordern.${confirmed !== null ? ` Bis zur Bestätigung bleibt ${luxFmt(confirmed, 1, '°C')} als bestätigter Wert sichtbar.` : ''}`,
				note: 'Der Wert wird über den konfigurierten Schreibkanal des Adapters übertragen.',
				confirmLabel: 'Sollwert anfordern',
			});
			if (!ok) {
				return;
			}
		}

		this._localPendingTarget = { value: target, ts: Date.now() };
		const res = await this._writeState(TARGET_REL_PATH, target, {
			pendingText: `Sollwert ${luxFmt(target, 1, '°C')} wird angefordert …`,
			successText: `Sollwert ${luxFmt(target, 1, '°C')} angefordert. Warte auf Regler-Bestätigung.`,
		});

		if (res.ok) {
			this._draftTarget = null;
		} else {
			this._localPendingTarget = null;
		}
		this._scheduleUpdate();
	}

	/**
	 * Löst eine einmalige Warmwasserbereitung aus, ohne den Basis-Sollwert zu ändern.
	 */
	async _triggerForceHotWater() {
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
	 * Startet oder stoppt die Warmwasser-Zirkulationspumpe (ZIP).
	 */
	async _toggleZip() {
		if (!this._canAct(true)) {
			return;
		}
		const zipState = this._getBoolTriState('zipActive', { staleAfterSec: 0 });
		const nextState = zipState !== true;

		if (this._settings?.confirmActions !== false) {
			const ok = await this._confirmAction({
				title: nextState ? 'Zirkulation starten?' : 'Zirkulation stoppen?',
				description: nextState
					? 'Aktiviert die Warmwasser-Zirkulationspumpe (ZIP) für die im Adapter hinterlegte Laufzeit.'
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

	_renderBase() {
		const tpl = document.createElement('template');
		tpl.innerHTML = `
			<style>
				${LUX_DESIGN_STYLES}

				.dhw-temp-bar {
					position: relative;
					height: 13px;
					border-radius: 10px;
					background: linear-gradient(90deg, #c7e5fb, #b6d8e5 45%, #f6c79b 80%, #f1aa9d);
					margin: 18px 0 8px;
				}
				.dhw-marker {
					position: absolute;
					top: -7px;
					width: 3px;
					height: 27px;
					border-radius: 3px;
					background: var(--lux-text);
					transform: translateX(-50%);
				}
				.dhw-marker.target {
					top: -5px;
					height: 23px;
					background: var(--lux-accent);
				}
				.dhw-marker.recharge {
					top: -2px;
					height: 17px;
					width: 2px;
					background: var(--lux-muted);
					opacity: 0.85;
				}
				.dhw-marker.pending {
					top: -6px;
					height: 25px;
					width: 3px;
					background: var(--lux-amber);
				}

				.dhw-input-row {
					display: flex;
					align-items: center;
					justify-content: space-between;
					gap: 10px;
					margin-top: 14px;
					flex-wrap: wrap;
				}
				.dhw-input-label {
					font-size: 12px;
					line-height: 1.35;
					min-width: 110px;
					flex: 1;
				}
				.dhw-stepper {
					display: inline-flex;
					align-items: center;
					gap: 5px;
				}
				.dhw-step-btn {
					width: 32px;
					height: 32px;
					padding: 0;
					display: grid;
					place-items: center;
					font-size: 15px;
					line-height: 1;
				}
				.dhw-input {
					width: 76px;
					height: 32px;
					padding: 4px 6px;
					border: 1px solid var(--lux-line);
					border-radius: 9px;
					background: var(--lux-surface);
					color: var(--lux-text);
					text-align: center;
					font-size: 13px;
					font-weight: 700;
					font-variant-numeric: tabular-nums;
				}
				.dhw-input:disabled {
					opacity: 0.45;
					cursor: not-allowed;
				}

				.dhw-actions {
					display: flex;
					flex-wrap: wrap;
					gap: 8px;
					margin-top: 14px;
				}
				.dhw-actions .lux-btn {
					flex: 1 1 112px;
				}
				.dhw-actions .lux-btn.zip-on {
					color: var(--lux-green);
					border-color: color-mix(in srgb, var(--lux-green) 45%, transparent);
					background: var(--lux-green-soft);
				}
				.dhw-actions .lux-btn.zip-warn {
					color: var(--lux-amber);
					border-color: color-mix(in srgb, var(--lux-amber) 45%, transparent);
					background: var(--lux-amber-soft);
				}

				.dhw-zip-bar {
					margin-top: 10px;
					height: 5px;
					border-radius: 999px;
					background: var(--lux-soft);
					overflow: hidden;
				}
				.dhw-zip-bar > i {
					display: block;
					height: 100%;
					width: 0%;
					border-radius: 999px;
					background: var(--lux-green);
					transition: width 0.35s linear;
				}

				@container (max-width: 320px) {
					.dhw-input-row {
						flex-direction: column;
						align-items: stretch;
					}
					.dhw-stepper {
						width: 100%;
					}
					.dhw-input {
						flex: 1;
					}
				}
			</style>

			<article class="lux-card">
				<header class="lux-header">
					<div class="lux-symbol">${luxIcon('drop')}</div>
					<div class="lux-head">
						<h2 data-ref="title">Warmwasser</h2>
						<p class="lux-sub" data-ref="subtitle">Temperatur statt scheinbarer Speicherfüllstand</p>
					</div>
					<div class="lux-head-right" data-ref="headerBadges"></div>
				</header>

				<div class="lux-hero">
					<div class="lux-hero-number" data-ref="heroTemp">\u2013 <small>°C</small></div>
					<div class="lux-hero-side" data-ref="statusBadgeWrap">${luxBadge('missing', 'Warte auf Daten')}</div>
				</div>

				<div class="dhw-temp-bar" role="img" aria-label="Warmwasser-Temperaturskala" data-ref="tempBar">
					<span class="dhw-marker recharge hidden" data-ref="markerRecharge" title="Nachladen ab"></span>
					<span class="dhw-marker target hidden" data-ref="markerTarget" title="Bestätigter Sollwert"></span>
					<span class="dhw-marker pending hidden" data-ref="markerPending" title="Angeforderter Sollwert"></span>
					<span class="dhw-marker hidden" data-ref="markerActual" title="Ist-Temperatur"></span>
				</div>
				<div class="lux-scale">
					<span data-ref="scaleMin">30 °C</span>
					<span data-ref="scaleMid">50 °C</span>
					<span data-ref="scaleMax">70 °C</span>
				</div>

				<div style="margin-top:12px">
					<div class="lux-row">
						<span data-ref="lblConfirmed">Bestätigter Sollwert</span>
						<strong data-ref="valConfirmed">\u2013</strong>
					</div>
					<div class="lux-row">
						<span>Nachladen ab</span>
						<strong data-ref="valRecharge">\u2013</strong>
					</div>
					<div class="lux-row">
						<span>Temperaturreserve</span>
						<strong data-ref="valReserve">\u2013</strong>
					</div>
				</div>

				<div class="lux-note warn hidden" data-ref="pendingNote" role="status"></div>

				<div class="dhw-input-row" data-ref="targetCtrlRow">
					<label class="dhw-input-label" for="dhw-target-input">
						Neuer Sollwert<br>
						<span class="lux-muted lux-tiny" data-ref="boundsHint">35–65 °C · lokale Vorschau</span>
					</label>
					<div class="dhw-stepper">
						<button class="lux-btn dhw-step-btn" type="button" data-ref="btnMinus" aria-label="Sollwert um 0,5 Grad verringern">\u2212</button>
						<input id="dhw-target-input" class="dhw-input" type="number" min="35" max="65" step="0.5" inputmode="decimal" data-ref="targetInput" />
						<button class="lux-btn dhw-step-btn" type="button" data-ref="btnPlus" aria-label="Sollwert um 0,5 Grad erhöhen">+</button>
						<button class="lux-btn dhw-step-btn hidden" type="button" data-ref="btnResetDraft" aria-label="Vorschau verwerfen" title="Vorschau verwerfen">\u2715</button>
					</div>
				</div>

				<div class="dhw-actions" data-ref="actionsRow">
					<button class="lux-btn primary" type="button" data-ref="btnSaveTarget">Sollwert speichern</button>
					<button class="lux-btn" type="button" data-ref="btnForceWw">1× aufheizen</button>
					<button class="lux-btn" type="button" data-ref="btnZip">Zirkulation</button>
				</div>

				<div class="dhw-zip-bar hidden" data-ref="zipProgressWrap">
					<i data-ref="zipProgressFill"></i>
				</div>

				<div class="lux-write-feedback hidden" data-ref="writeFeedback" role="status"></div>

				<footer class="lux-footer">
					<span data-ref="footerZip">Zirkulation: \u2013</span>
					<span data-ref="footerAge">Messwertalter \u2013</span>
				</footer>
			</article>
		`;
		this.shadowRoot.appendChild(tpl.content.cloneNode(true));
	}

	_collectRefs() {
		super._collectRefs();
		const r = this._refs;

		if (r.btnMinus) {
			r.btnMinus.addEventListener('click', () => {
				const base = this._draftTarget ?? this._getConfirmedTarget();
				if (base === null) {
					return;
				}
				this._draftTarget = this._clampTarget(base - 0.5);
				this._scheduleUpdate();
			});
		}

		if (r.btnPlus) {
			r.btnPlus.addEventListener('click', () => {
				const base = this._draftTarget ?? this._getConfirmedTarget();
				if (base === null) {
					return;
				}
				this._draftTarget = this._clampTarget(base + 0.5);
				this._scheduleUpdate();
			});
		}

		if (r.btnResetDraft) {
			r.btnResetDraft.addEventListener('click', () => {
				this._draftTarget = null;
				this._scheduleUpdate();
			});
		}

		if (r.targetInput) {
			r.targetInput.addEventListener('input', () => {
				const raw = r.targetInput.value.trim();
				if (!raw) {
					this._draftTarget = null;
					this._scheduleUpdate();
					return;
				}
				const val = this._toNum(raw);
				if (val !== null && val >= this._targetMin && val <= this._targetMax) {
					this._draftTarget = Math.round(val * 2) / 2;
				} else {
					this._draftTarget = null;
				}
				this._scheduleUpdate();
			});

			r.targetInput.addEventListener('change', () => {
				const val = this._toNum(r.targetInput.value);
				this._draftTarget = val !== null ? this._clampTarget(val) : null;
				this._scheduleUpdate();
			});
		}

		if (r.btnSaveTarget) {
			r.btnSaveTarget.addEventListener('click', () => {
				void this._saveTarget();
			});
		}

		if (r.btnForceWw) {
			r.btnForceWw.addEventListener('click', () => {
				void this._triggerForceHotWater();
			});
		}

		if (r.btnZip) {
			r.btnZip.addEventListener('click', () => {
				void this._toggleZip();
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
			this._draftTarget = null;
			this._localPendingTarget = null;
			this._loadTargetBounds(true);
		}

		r.title.textContent = String(cfg.title || 'Warmwasser');

		const connState = this._getBoolTriState('connected', { staleAfterSec: 0 });
		const isOffline = !prefix || !this._socket || connState === false;

		const now = Date.now();
		const lastUpdateMs = this._parseLastUpdateMs(
			this._getStateMeta('lastUpdate', { staleAfterSec: 0 }).confirmedVal,
		);
		const wwMeta = this._getStateMeta('wwTemp', { staleAfterSec: 0 });
		const pollAgeSec = lastUpdateMs !== null ? Math.max(0, (now - lastUpdateMs) / 1000) : wwMeta.ageSec;
		const isPollStale =
			!isOffline && lastUpdateMs !== null && now - lastUpdateMs > this.constructor.defaultStaleAfterSec * 1000;

		let wwQuality = wwMeta.quality;
		if (isOffline) {
			wwQuality = 'missing';
		} else if (wwQuality === 'confirmed' && isPollStale) {
			wwQuality = 'stale';
		}

		const wwActualC =
			!isOffline && wwQuality !== 'missing' && wwQuality !== 'error' && wwQuality !== 'stale'
				? this._toNum(wwMeta.confirmedVal)
				: null;
		const confirmedC = isOffline ? null : this._getConfirmedTarget();
		const requestedC = isOffline ? null : this._getRequestedTarget();
		const hystK = isOffline ? null : this._getConfirmedNum('wwHyst', { staleAfterSec: 0 });
		const rechargeC = confirmedC !== null && hystK !== null ? confirmedC - hystK : null;
		const reserveK = wwActualC !== null && rechargeC !== null ? wwActualC - rechargeC : null;

		const modeCode = isOffline ? null : this._getConfirmedNum('modeCode', { staleAfterSec: 0 });
		const vd1 = isOffline ? null : this._getBoolTriState('vd1', { staleAfterSec: 0 });
		const isCharging = !isOffline && wwActualC !== null && modeCode === 1 && vd1 === true;
		const pvBoost = isOffline ? null : this._getBoolTriState('pvBoost', { staleAfterSec: 0 });

		// Header-Untertitel & Badges
		if (r.subtitle) {
			if (!prefix) {
				r.subtitle.textContent = 'Bitte Adapter-Instanz in den Einstellungen wählen';
			} else if (connState === false) {
				r.subtitle.textContent = `${prefix} · Keine Verbindung zur Wärmepumpe`;
			} else {
				r.subtitle.textContent = 'Temperatur statt scheinbarer Speicherfüllstand';
			}
		}

		if (r.headerBadges) {
			const badges = [];
			if (pvBoost === true) {
				badges.push(luxBadge('warn', 'PV-Boost'));
			}
			if (this._editMode) {
				badges.push(luxBadge('info', 'Bearbeitung'));
			}
			r.headerBadges.innerHTML = badges.join('');
		}

		// Hero-Temperatur & Qualitätsbadge
		if (r.heroTemp) {
			r.heroTemp.innerHTML = `${wwActualC !== null ? luxFmt(wwActualC, 1) : '\u2013'} <small>°C</small>`;
		}
		if (r.statusBadgeWrap) {
			const badgeQual = requestedC !== null ? 'pending' : wwQuality;
			const wwStatusText = String(this._getStateMeta('wwStatus', { staleAfterSec: 0 }).confirmedVal || '').trim();
			const badgeLabel =
				requestedC !== null
					? 'Sollwert angefordert'
					: isCharging
						? 'Lädt aktiv'
						: wwQuality === 'confirmed'
							? wwStatusText || 'Bestätigt'
							: wwQuality === 'stale'
								? 'Messwert veraltet'
								: wwQuality === 'error'
									? 'Sensorfehler'
									: connState === false
										? 'Offline'
										: 'Keine Daten';
			r.statusBadgeWrap.innerHTML = luxBadge(badgeQual, badgeLabel);
		}

		// Temperaturskala
		const scaleMin = Math.min(30, Math.floor(this._targetMin / 5) * 5);
		const scaleMax = Math.max(70, Math.ceil(this._targetMax / 5) * 5);
		const scaleMid = Math.round((scaleMin + scaleMax) / 2);
		const posPct = val => Math.max(0, Math.min(100, ((val - scaleMin) / Math.max(1, scaleMax - scaleMin)) * 100));

		if (r.scaleMin) {
			r.scaleMin.textContent = `${scaleMin} °C`;
		}
		if (r.scaleMid) {
			r.scaleMid.textContent = `${scaleMid} °C`;
		}
		if (r.scaleMax) {
			r.scaleMax.textContent = `${scaleMax} °C`;
		}

		if (r.markerActual) {
			r.markerActual.classList.toggle('hidden', wwActualC === null);
			if (wwActualC !== null) {
				r.markerActual.style.left = `${posPct(wwActualC).toFixed(1)}%`;
				r.markerActual.title = `Ist-Temperatur: ${luxFmt(wwActualC, 1, '°C')}`;
			}
		}
		if (r.markerTarget) {
			r.markerTarget.classList.toggle('hidden', confirmedC === null);
			if (confirmedC !== null) {
				r.markerTarget.style.left = `${posPct(confirmedC).toFixed(1)}%`;
				r.markerTarget.title = `Bestätigter Sollwert: ${luxFmt(confirmedC, 1, '°C')}`;
			}
		}
		if (r.markerRecharge) {
			r.markerRecharge.classList.toggle('hidden', rechargeC === null);
			if (rechargeC !== null) {
				r.markerRecharge.style.left = `${posPct(rechargeC).toFixed(1)}%`;
				r.markerRecharge.title = `Nachladen ab: ${luxFmt(rechargeC, 1, '°C')}`;
			}
		}
		if (r.markerPending) {
			r.markerPending.classList.toggle('hidden', requestedC === null);
			if (requestedC !== null) {
				r.markerPending.style.left = `${posPct(requestedC).toFixed(1)}%`;
				r.markerPending.title = `Angeforderter Sollwert: ${luxFmt(requestedC, 1, '°C')}`;
			}
		}

		// Kennwertzeilen
		if (r.lblConfirmed) {
			r.lblConfirmed.textContent = isOffline ? 'Zuletzt bestätigter Sollwert' : 'Bestätigter Sollwert';
		}
		if (r.valConfirmed) {
			r.valConfirmed.textContent = luxFmt(confirmedC, 1, '°C');
		}
		if (r.valRecharge) {
			r.valRecharge.textContent = luxFmt(rechargeC, 1, '°C');
		}
		if (r.valReserve) {
			r.valReserve.textContent =
				reserveK !== null ? `${reserveK > 0 ? '+' : ''}${luxFmt(reserveK, 1, 'K')}` : '\u2013';
		}

		// Hinweis auf ausstehende Sollwert-Anforderung (W03)
		if (r.pendingNote) {
			if (requestedC !== null) {
				r.pendingNote.classList.remove('hidden');
				r.pendingNote.innerHTML = `<strong>${luxFmt(requestedC, 1, '°C')} angefordert.</strong> ${
					confirmedC !== null
						? `Der bestätigte Sollwert bleibt ${luxFmt(confirmedC, 1, '°C')} bis zur Rückmeldung des Reglers.`
						: 'Warte auf Bestätigung durch den Regler.'
				}`;
			} else {
				r.pendingNote.classList.add('hidden');
				r.pendingNote.textContent = '';
			}
		}

		// Sollwert-Steuerung (W06: Eingabefeld leeren bei fehlenden Daten)
		const showTargetCtrl = cfg.showTargetControl !== false;
		const showForceBtn = cfg.showForceButton !== false;
		const showZipBtn = cfg.showZipButton !== false;
		const canAct = this._canAct(true) && !isOffline;
		const canEditTarget =
			canAct && showTargetCtrl && confirmedC !== null && requestedC === null && wwQuality !== 'error';

		if (r.targetCtrlRow) {
			r.targetCtrlRow.classList.toggle('hidden', !showTargetCtrl);
		}
		if (r.boundsHint) {
			r.boundsHint.textContent = `${luxFmt(this._targetMin, 0)}\u2013${luxFmt(this._targetMax, 0, '°C')} · lokale Vorschau`;
		}

		const isDirty =
			this._draftTarget !== null && confirmedC !== null && Math.abs(this._draftTarget - confirmedC) >= 0.05;

		if (r.targetInput) {
			r.targetInput.min = String(this._targetMin);
			r.targetInput.max = String(this._targetMax);
			r.targetInput.disabled = !canEditTarget;

			if (this.shadowRoot?.activeElement !== r.targetInput) {
				if (this._draftTarget !== null && confirmedC !== null && !isOffline) {
					r.targetInput.value = this._draftTarget.toFixed(1);
				} else if (confirmedC !== null && !isOffline) {
					r.targetInput.value = confirmedC.toFixed(1);
				} else {
					r.targetInput.value = '';
				}
			}
		}
		if (r.btnMinus) {
			r.btnMinus.disabled = !canEditTarget;
		}
		if (r.btnPlus) {
			r.btnPlus.disabled = !canEditTarget;
		}
		if (r.btnResetDraft) {
			r.btnResetDraft.classList.toggle('hidden', !isDirty);
			r.btnResetDraft.disabled = !canEditTarget;
		}

		// Getrennte Aktionsbuttons
		const zipState = isOffline ? null : this._getBoolTriState('zipActive', { staleAfterSec: 0 });
		const zipRemSec = isOffline ? null : this._getConfirmedNum('zipRemaining', { staleAfterSec: 0 });
		const zipBaseDur = this._getConfirmedNum('zipDurationNormal', { staleAfterSec: 0 }) ?? 120;
		const zipActMeta = this._getStateMeta('zipAction', { staleAfterSec: 0 });
		const zipStopPending =
			zipActMeta.isPending && this._toTriBool(zipActMeta.requestedVal) === false && zipState === true;
		const zipStartPending =
			zipActMeta.isPending && this._toTriBool(zipActMeta.requestedVal) === true && zipState !== true;

		if (r.actionsRow) {
			r.actionsRow.classList.toggle('hidden', !showTargetCtrl && !showForceBtn && !showZipBtn);
		}
		if (r.btnSaveTarget) {
			r.btnSaveTarget.classList.toggle('hidden', !showTargetCtrl);
			r.btnSaveTarget.disabled = !canEditTarget || !isDirty;
			r.btnSaveTarget.textContent = isDirty
				? `Sollwert ${luxFmt(this._draftTarget, 1, '°C')} speichern`
				: 'Sollwert speichern';
		}
		if (r.btnForceWw) {
			r.btnForceWw.classList.toggle('hidden', !showForceBtn);
			r.btnForceWw.disabled = !canAct || wwQuality === 'missing';
		}
		if (r.btnZip) {
			r.btnZip.classList.toggle('hidden', !showZipBtn);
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
				r.btnZip.textContent = 'Zirkulation';
			}
		}

		// ZIP-Fortschrittsbalken
		if (r.zipProgressWrap && r.zipProgressFill) {
			const showBar = zipState === true && zipRemSec !== null && zipRemSec > 0;
			r.zipProgressWrap.classList.toggle('hidden', !showBar);
			if (showBar) {
				const maxSec = Math.max(zipBaseDur, zipRemSec, 1);
				const pct = Math.max(0, Math.min(100, (zipRemSec / maxSec) * 100));
				r.zipProgressFill.style.width = `${pct.toFixed(1)}%`;
			}
		}

		// Schreibfeedback
		if (r.writeFeedback) {
			if (this._writeFeedback) {
				r.writeFeedback.className = `lux-write-feedback ${this._writeFeedback.status}`;
				r.writeFeedback.textContent = this._writeFeedback.message;
			} else {
				r.writeFeedback.className = 'lux-write-feedback hidden';
				r.writeFeedback.textContent = '';
			}
		}

		// Fußzeile (ZIP-Zustand & Messwertalter)
		if (r.footerZip) {
			if (isOffline) {
				r.footerZip.textContent = 'ZIP: Live-Status unbekannt';
			} else if (zipStopPending) {
				r.footerZip.textContent = 'ZIP: Stopp unbestätigt (Relais läuft noch)';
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

if (!customElements.get('luxtronik-dhw-tank')) {
	customElements.define('luxtronik-dhw-tank', LuxtronikDhwTank);
}
