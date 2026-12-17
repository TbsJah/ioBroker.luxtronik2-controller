/**
 * <luxtronik-status-card>
 * Kompakte V2-Alltagsübersicht für `@iobroker/web-components` (VIS-2, Aura, WebUI).
 * Zeigt Betriebsart, Datenqualität, Live-Leistung & COP, Temperaturen, Warmwasser,
 * aktiven Adapter-Eingriff („Warum?“-Erklärung), klappbare Details und abgesicherte Schnellaktionen.
 */
import {
	LUX_DESIGN_STYLES,
	LuxtronikBaseCard,
	luxAgeText,
	luxBadge,
	luxEsc,
	luxFmt,
	luxIcon,
	luxPower,
} from './luxtronik-base.js';

const MODE_LABELS = {
	0: 'Heizen',
	1: 'Warmwasser',
	2: 'Schwimmbad / PV',
	3: 'EVU-Sperre',
	4: 'Abtauen',
	5: 'Bereit',
	6: '2. Erzeuger',
	7: 'Kühlen',
};

const ACTION_DIALOGS = {
	'force-ww': {
		title: 'Warmwasser 1× aufheizen?',
		description: 'Startet eine einmalige Warmwasserbereitung. Der gespeicherte Basis-Sollwert bleibt unverändert.',
		confirmLabel: 'Aufheizen starten',
		pendingText: 'Anforderung „1× Warmwasser“ wird gesendet …',
		successText: 'Anforderung „1× Warmwasser“ an Adapter übermittelt.',
	},
	'force-heating': {
		title: 'Einmalig heizen anfordern?',
		description: 'Fordert einen einmaligen Heizimpuls über den Adapter an.',
		confirmLabel: 'Heizen anfordern',
		pendingText: 'Anforderung „1× Heizen“ wird gesendet …',
		successText: 'Anforderung „1× Heizen“ an Adapter übermittelt.',
	},
	'activate-zip': {
		title: 'Zirkulation starten?',
		description: 'Aktiviert die Warmwasser-Zirkulationspumpe (ZIP) für die im Adapter konfigurierte Laufzeit.',
		confirmLabel: 'ZIP starten',
		pendingText: 'Zirkulationsanforderung wird gesendet …',
		successText: 'Zirkulationsbefehl an Adapter übermittelt.',
	},
};

class LuxtronikStatusCard extends LuxtronikBaseCard {
	static get defaultAccent() {
		return 'emerald';
	}

	static get stateMap() {
		return {
			connected: 'info.connection',
			modeCode: 'Information.08_OperatingState.WP_BZ_akt',
			duration: 'Information.08_OperatingState.heatpump_duration',
			timeWpOn: 'Information.04_Timers.Time_WPein_akt',
			heatingStatus: 'Information.08_OperatingState.opStateHeatingString',
			wwStatus: 'Information.08_OperatingState.opStateHotWaterString',
			overrideState: 'Information.08_OperatingState.adapter_override_state',
			supplyTemp: 'Information.01_Temperatures.temperature_supply',
			returnTemp: 'Information.01_Temperatures.temperature_return',
			returnTarget: 'Information.01_Temperatures.temperature_target_return',
			spread: 'Information.01_Temperatures.spreizung_vorlauf_ruecklauf',
			outsideTemp: 'Information.01_Temperatures.temperature_outside',
			wwTemp: 'Information.01_Temperatures.Wamwassertemperatur_Ist',
			wwTarget: 'Information.01_Temperatures.Wamwassertemperatur_Soll',
			compressor: 'Information.03_Outputs.VD1out',
			zipActive: 'Information.03_Outputs.Virtual_ZIP_Status',
			zipRemaining: 'Information.03_Outputs.Virtual_ZIP_Remaining_Time',
			hupVoltage: 'Settings.04_HUP.heating_system_circ_pump_voltage_nominal',
			liveThermalPower: 'Information.16_Efficiency.Live.live_thermal_power',
			liveElectricalPower: 'Information.16_Efficiency.Live.live_electrical_power',
			liveCop: 'Information.16_Efficiency.Live.live_cop',
			liveQualityJson: 'Information.16_Efficiency.Live.live_quality_json',
			heatPower: 'Information.12_SystemInfo.current_heat_output',
			elecPower: 'Information.12_SystemInfo.current_power_consumption',
			copToday: 'Information.16_Efficiency.Total.cop_total_today',
			jazYear: 'Information.16_Efficiency.Total.cop_total_year',
			pvBoost: 'Information.17_PV_Surplus.pv_boost_active',
		};
	}

	static get actionMap() {
		return {
			'force-ww': 'Actions.Zwangswarmwasser',
			'force-heating': 'Actions.Zwangsheizen',
			'activate-zip': 'Actions.Activate_Zip',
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
	 * Führt eine Schnellaktion mit optionalem Sicherheitsdialog und sichtbarem Schreib-Feedback aus.
	 *
	 * @param {string} actionKey - Schlüssel aus `actionMap`.
	 * @returns {Promise<{ ok: boolean, error?: string }>} Schreibresultat.
	 */
	async _triggerAction(actionKey) {
		const relPath = this.constructor.actionMap[actionKey];
		if (!relPath || !this._canAct(true)) {
			return { ok: false, error: 'blocked' };
		}

		const meta = ACTION_DIALOGS[actionKey] || {
			title: 'Aktion ausführen?',
			description: 'Möchtest du diesen Befehl an die Wärmepumpe senden?',
			confirmLabel: 'Ausführen',
			pendingText: 'Befehl wird gesendet …',
			successText: 'Befehl übermittelt.',
		};

		if (this._settings?.confirmActions !== false) {
			const confirmed = await this._confirmAction({
				title: meta.title,
				description: meta.description,
				note: 'Der Befehl wird erst mit Bestätigung durch den Adapter wirksam.',
				confirmLabel: meta.confirmLabel,
			});
			if (!confirmed) {
				return { ok: false, error: 'cancelled' };
			}
		}

		return this._writeState(relPath, true, {
			pendingText: meta.pendingText,
			successText: meta.successText,
		});
	}

	/**
	 * Parst eine Laufzeitangabe (`HH:MM:SS`, `MM:SS` oder Sekunden/Minuten) lesbar für den Hero-Bereich.
	 *
	 * @param {unknown} raw - Rohwert aus `timeWpOn` oder `duration`.
	 * @returns {string} Formatierte Laufzeit oder Gedankenstrich.
	 */
	_formatRunDuration(raw) {
		if (raw === null || raw === undefined || raw === '') {
			return '\u2013';
		}
		if (typeof raw === 'number' && Number.isFinite(raw)) {
			if (raw <= 0) {
				return '0 min';
			}
			const mins = Math.round(raw >= 120 ? raw / 60 : raw);
			if (mins >= 60) {
				return `${Math.floor(mins / 60)} h ${mins % 60} min`;
			}
			return `${mins} min`;
		}
		const text = String(raw).trim();
		const match = text.match(/^(\d{1,3}):(\d{2})(?::(\d{2}))?$/);
		if (match) {
			const first = parseInt(match[1], 10);
			const second = parseInt(match[2], 10);
			if (match[3] !== undefined) {
				const totalMin = first * 60 + second;
				if (totalMin >= 60) {
					return `${Math.floor(totalMin / 60)} h ${totalMin % 60} min`;
				}
				return `${totalMin} min`;
			}
			return `${first} min`;
		}
		return text;
	}

	/**
	 * Ermittelt Mess-/Schätz-Methodik aus `live_quality_json`.
	 *
	 * @returns {{ thermalMethod: string, electricalMethod: string, quality: string }} Leistungsmetadaten.
	 */
	_readPowerQuality() {
		const raw = this._parseJson(this._getStateMeta('liveQualityJson', { staleAfterSec: 0 }).confirmedVal, null);
		if (!raw || typeof raw !== 'object') {
			return { thermalMethod: '', electricalMethod: '', quality: 'confirmed' };
		}
		const qObj = /** @type {Record<string, unknown>} */ (raw);
		const thermalEstimated =
			qObj.thermalEstimated === true ||
			qObj.isEstimated === true ||
			String(qObj.thermalSource || qObj.thermalMethod || '')
				.toLowerCase()
				.includes('est') ||
			String(qObj.thermalSource || qObj.thermalMethod || '')
				.toLowerCase()
				.includes('schätz');
		const electricalEstimated =
			qObj.electricalEstimated === true ||
			String(qObj.electricalSource || qObj.electricalMethod || '')
				.toLowerCase()
				.includes('est') ||
			String(qObj.electricalSource || qObj.electricalMethod || '')
				.toLowerCase()
				.includes('schätz');
		return {
			thermalMethod: thermalEstimated ? 'geschätzt' : 'gemessen',
			electricalMethod: electricalEstimated ? 'geschätzt' : 'gemessen',
			quality: thermalEstimated || electricalEstimated ? 'estimated' : 'confirmed',
		};
	}

	/**
	 * Erzeugt die klärende „Warum?“-Aussage für die Alltagskarte.
	 *
	 * @param {{
	 *   connected: boolean | null,
	 *   overallQuality: string,
	 *   modeCode: number | null,
	 *   vd1: boolean | null,
	 *   pvBoost: boolean | null,
	 *   overrideText: string,
	 *   heatingStatus: string,
	 *   wwStatus: string,
	 *   wwPending: number | null
	 * }} info - Aktuelle Anlagenzustände.
	 * @returns {{ cls: string, text: string }} Stilklasse und Klartext.
	 */
	_buildWhyExplanation(info) {
		if (info.connected === false) {
			return {
				cls: 'warn',
				text: 'Keine Verbindung zur Wärmepumpe. Ältere Werte werden nicht als aktueller Live-Betrieb dargestellt.',
			};
		}
		if (info.overallQuality === 'error') {
			return {
				cls: 'bad',
				text: 'Mindestens ein Messwert meldet einen Sensorfehler (Qualitätsflag). Bitte Sensorik prüfen.',
			};
		}
		if (info.overallQuality === 'missing') {
			return {
				cls: 'warn',
				text: 'Warte auf bestätigte Messwerte der gewählten Adapter-Instanz.',
			};
		}
		if (info.overallQuality === 'stale') {
			return {
				cls: 'warn',
				text: 'Die aktuellen Messwerte sind veraltet. Die Anzeige spiegelt möglicherweise nicht den aktuellen Takt wider.',
			};
		}
		if (info.wwPending !== null) {
			return {
				cls: 'warn',
				text: `Warmwasser-Sollwert ${luxFmt(info.wwPending, 1, '°C')} ist angefordert, aber noch nicht vom Regler bestätigt.`,
			};
		}
		if (info.pvBoost === true) {
			return {
				cls: 'good',
				text: 'PV-Überschuss-Boost ist aktiv. Die Wärmepumpe nutzt verfügbaren Eigenstrom zur Speicheranhebung.',
			};
		}
		if (info.overrideText) {
			return {
				cls: 'info',
				text: `Aktiver Adapter-Eingriff: ${info.overrideText}.`,
			};
		}
		if (info.modeCode === 4) {
			return {
				cls: 'info',
				text: 'Der Verdampfer wird aktuell abgetaut. Danach kehrt die Anlage in den regulären Betrieb zurück.',
			};
		}
		if (info.modeCode === 3) {
			return {
				cls: 'warn',
				text: 'EVU-Sperre aktiv. Der Verdichter ist durch den Netzbetreiber vorübergehend gesperrt.',
			};
		}
		if (info.modeCode === 1) {
			return {
				cls: 'good',
				text: info.wwStatus
					? `Warmwasserbereitung aktiv (${info.wwStatus}). Alle Kernmesswerte sind bestätigt.`
					: 'Die Wärmepumpe lädt den Warmwasserspeicher. Alle Kernmesswerte sind bestätigt.',
			};
		}
		if (info.modeCode === 7) {
			return {
				cls: 'info',
				text: 'Kühlbetrieb aktiv. Die Anlage führt Wärme aus dem Heizkreis ab.',
			};
		}
		if (info.modeCode === 6) {
			return {
				cls: 'warn',
				text: 'Zweiter Wärmeerzeuger (Heizstab) ist aktiv zur Deckung der Heiz- oder Warmwasserlast.',
			};
		}
		if (info.modeCode === 0) {
			return {
				cls: 'good',
				text: info.heatingStatus
					? `Heizbetrieb aktiv (${info.heatingStatus}). Alle aktuellen Messwerte sind bestätigt.`
					: 'Die Wärmepumpe deckt den Heizbedarf. Alle aktuellen Messwerte sind bestätigt.',
			};
		}
		if (info.modeCode === 5) {
			return {
				cls: 'good',
				text:
					info.vd1 === false
						? 'Kein aktueller Heiz- oder Warmwasserbedarf. Verdichter steht im regulären Standby.'
						: 'Anlage im Bereitschaftsmodus. Alle aktuellen Messwerte sind bestätigt.',
			};
		}
		return {
			cls: '',
			text: 'Betriebszustand derzeit nicht eindeutig bestimmt.',
		};
	}

	_renderBase() {
		const tpl = document.createElement('template');
		tpl.innerHTML = `
			<style>
				${LUX_DESIGN_STYLES}
				.status-ww-pending {
					color: var(--lux-amber);
					font-weight: 650;
				}
				.status-actions-bar {
					display: flex;
					flex-wrap: wrap;
					gap: 8px;
					margin-top: 14px;
				}
				.status-actions-bar .lux-btn {
					flex: 1 1 110px;
				}
				.status-actions-bar .lux-btn.active-zip {
					color: var(--lux-green);
					border-color: color-mix(in srgb, var(--lux-green) 45%, transparent);
					background: var(--lux-green-soft);
				}
			</style>

			<article class="lux-card">
				<header class="lux-header">
					<div class="lux-symbol">${luxIcon('heat')}</div>
					<div class="lux-head">
						<h2 data-ref="title">Die Anlage im Blick</h2>
						<p class="lux-sub" data-ref="subtitle">Bitte Adapter-Instanz auswählen</p>
					</div>
					<div class="lux-head-right" data-ref="headerBadges"></div>
				</header>

				<div class="lux-hero">
					<div>
						<span class="lux-small lux-muted">Betriebsart</span>
						<div class="lux-hero-title" data-ref="modeTitle">\u2013</div>
						<div data-ref="connBadgeWrap">${luxBadge('missing', 'Warte auf Daten')}</div>
					</div>
					<div class="lux-hero-side">
						<strong data-ref="runDuration">\u2013</strong>
						<span class="lux-small lux-muted" data-ref="runCaption">aktueller Verdichtertakt</span>
					</div>
				</div>

				<div class="lux-metrics">
					<div class="lux-metric">
						<span class="lux-metric-label" data-ref="metric1Label">Thermische Leistung</span>
						<strong data-ref="metric1Val">\u2013</strong>
						<span class="lux-caption" data-ref="metric1Cap">\u2013</span>
					</div>
					<div class="lux-metric">
						<span class="lux-metric-label" data-ref="metric2Label">Elektrische Leistung</span>
						<strong data-ref="metric2Val">\u2013</strong>
						<span class="lux-caption" data-ref="metric2Cap">\u2013</span>
					</div>
					<div class="lux-metric">
						<span class="lux-metric-label" data-ref="metric3Label">Live-COP</span>
						<strong data-ref="metric3Val">\u2013</strong>
						<span class="lux-caption" data-ref="metric3Cap">Wärme / Strom</span>
					</div>
				</div>

				<div style="margin-top:12px">
					<div class="lux-row">
						<span>Vorlauf / Rücklauf</span>
						<strong data-ref="rowFlowReturn">\u2013</strong>
					</div>
					<div class="lux-row">
						<span>Außen · Spreizung</span>
						<strong data-ref="rowOutsideSpread">\u2013</strong>
					</div>
					<div class="lux-row">
						<span>Warmwasser · Zirkulation</span>
						<strong data-ref="rowWwZip">\u2013</strong>
					</div>
				</div>

				<div class="lux-note" data-ref="whyBox">
					<strong>Warum?</strong> <span data-ref="whyText">Warte auf bestätigte Messwerte …</span>
				</div>

				<details class="lux-details" data-ref="detailsBlock">
					<summary>Weitere Kennwerte (Rücklauf-Soll, HUP, COP/JAZ)</summary>
					<div style="margin-top:6px">
						<div class="lux-row"><span>Rücklauf-Soll</span><strong data-ref="detReturnTarget">\u2013</strong></div>
						<div class="lux-row"><span>Verdichter / HUP</span><strong data-ref="detVdHup">\u2013</strong></div>
						<div class="lux-row"><span>COP Heute / JAZ Jahr</span><strong data-ref="detCopJaz">\u2013</strong></div>
						<div class="lux-row"><span>Warmwasser-Soll</span><strong data-ref="detWwTarget">\u2013</strong></div>
					</div>
				</details>

				<div class="status-actions-bar hidden" data-ref="actionsBar">
					<button class="lux-btn primary" type="button" data-action="force-ww" data-ref="btnForceWw">1× Warmwasser</button>
					<button class="lux-btn" type="button" data-action="force-heating" data-ref="btnForceHz">1× Heizen</button>
					<button class="lux-btn" type="button" data-action="activate-zip" data-ref="btnZip">Zirkulation</button>
				</div>

				<div class="lux-write-feedback hidden" data-ref="writeFeedback" role="status"></div>

				<footer class="lux-footer">
					<span data-ref="footerOverride">Keine aktive Übersteuerung</span>
					<span data-ref="footerAge">Messwertalter \u2013</span>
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

		r.title.textContent = String(cfg.title || 'Die Anlage im Blick');

		const connState = this._getBoolTriState('connected', { staleAfterSec: 0 });
		const isOffline = !prefix || !this._socket || connState === false;

		const coreKeys = ['modeCode', 'supplyTemp', 'returnTemp', 'outsideTemp', 'wwTemp'];
		const overall = this._getOverallQuality(coreKeys);
		const displayQuality = isOffline ? 'missing' : overall.quality;

		if (r.subtitle) {
			if (!prefix) {
				r.subtitle.textContent = 'Bitte Adapter-Instanz in den Einstellungen wählen';
			} else if (!this._socket) {
				r.subtitle.textContent = `${prefix} · Verbinde …`;
			} else if (connState === false) {
				r.subtitle.textContent = `${prefix} · Verbindung unterbrochen`;
			} else if (overall.latestTs > 0) {
				const clockStr = new Date(overall.latestTs).toLocaleTimeString('de-DE', {
					hour: '2-digit',
					minute: '2-digit',
				});
				r.subtitle.textContent = `Aktueller Betrieb · Stand ${clockStr}`;
			} else {
				r.subtitle.textContent = `Aktueller Betrieb · ${prefix}`;
			}
		}

		const pvBoost = isOffline ? null : this._getBoolTriState('pvBoost');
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

		const modeCode = isOffline ? null : this._getConfirmedNum('modeCode');
		const modeLabel = modeCode !== null && MODE_LABELS[modeCode] ? MODE_LABELS[modeCode] : 'Unbekannt';
		const vd1 = isOffline ? null : this._getBoolTriState('compressor');
		const isCooling = modeCode === 7;

		if (r.modeTitle) {
			r.modeTitle.textContent = isOffline ? 'Offline' : modeLabel;
		}
		if (r.connBadgeWrap) {
			const badgeText =
				connState === false
					? 'Keine Verbindung'
					: !prefix || !this._socket
						? 'Nicht verbunden'
						: displayQuality === 'confirmed'
							? 'Verbindung bestätigt'
							: displayQuality === 'stale'
								? 'Messwerte veraltet'
								: displayQuality === 'error'
									? 'Sensorfehler'
									: 'Warte auf Daten';
			r.connBadgeWrap.innerHTML = luxBadge(displayQuality, badgeText);
		}

		// Laufzeit
		const timeWpOnMeta = this._getStateMeta('timeWpOn');
		const durMeta = this._getStateMeta('duration');
		const rawRun = vd1 === true && timeWpOnMeta.confirmedVal ? timeWpOnMeta.confirmedVal : durMeta.confirmedVal;
		if (r.runDuration) {
			r.runDuration.textContent = isOffline ? '\u2013' : this._formatRunDuration(rawRun);
		}
		if (r.runCaption) {
			r.runCaption.textContent = isOffline
				? 'Laufzeit unbekannt'
				: vd1 === true
					? 'aktueller Verdichtertakt'
					: vd1 === false
						? 'im aktuellen Status'
						: 'Laufzeit';
		}

		// Leistungen & Live-COP (explizit in Watt, keine Betragsheuristik)
		const powerQual = this._readPowerQuality();
		const thermalW = isOffline
			? null
			: (this._getConfirmedNum('liveThermalPower') ?? this._getConfirmedNum('heatPower'));
		const elecW = isOffline
			? null
			: (this._getConfirmedNum('liveElectricalPower') ?? this._getConfirmedNum('elecPower'));
		const directCop = isOffline ? null : this._getConfirmedNum('liveCop');
		const computedCop =
			directCop !== null && directCop > 0
				? directCop
				: thermalW !== null && thermalW > 0 && elecW !== null && elecW > 50
					? thermalW / elecW
					: null;
		const validLiveCop = computedCop !== null && computedCop > 0 && computedCop <= 15 ? computedCop : null;
		const copToday = isOffline ? null : this._getConfirmedNum('copToday', { staleAfterSec: 0 });
		const jazYear = isOffline ? null : this._getConfirmedNum('jazYear', { staleAfterSec: 0 });

		if (r.metric1Label) {
			r.metric1Label.textContent = isCooling ? 'Kälteleistung' : 'Thermische Leistung';
		}
		if (r.metric1Val) {
			r.metric1Val.textContent = luxPower(thermalW);
		}
		if (r.metric1Cap) {
			r.metric1Cap.textContent = thermalW !== null ? powerQual.thermalMethod || 'gemessen' : 'kein Wert';
		}

		if (r.metric2Val) {
			r.metric2Val.textContent = luxPower(elecW);
		}
		if (r.metric2Cap) {
			r.metric2Cap.textContent = elecW !== null ? powerQual.electricalMethod || 'gemessen' : 'kein Wert';
		}

		if (r.metric3Label && r.metric3Val && r.metric3Cap) {
			if (validLiveCop !== null) {
				r.metric3Label.textContent = isCooling ? 'Live-EER' : 'Live-COP';
				r.metric3Val.textContent = luxFmt(validLiveCop, 2);
				r.metric3Cap.textContent = isCooling ? 'Kälte / Strom' : 'Wärme / Strom';
			} else {
				r.metric3Label.textContent = 'COP Heute';
				r.metric3Val.textContent = copToday !== null && copToday > 0 ? luxFmt(copToday, 2) : '\u2013';
				r.metric3Cap.textContent = jazYear !== null && jazYear > 0 ? `JAZ ${luxFmt(jazYear, 2)}` : 'Standby';
			}
		}

		// Hauptzeilen
		const supplyC = isOffline ? null : this._getConfirmedNum('supplyTemp');
		const returnC = isOffline ? null : this._getConfirmedNum('returnTemp');
		const returnTargetC = isOffline ? null : this._getConfirmedNum('returnTarget');
		const outsideC = isOffline ? null : this._getConfirmedNum('outsideTemp');
		const spreadK = isOffline
			? null
			: (this._getConfirmedNum('spread') ?? (supplyC !== null && returnC !== null ? supplyC - returnC : null));

		if (r.rowFlowReturn) {
			r.rowFlowReturn.textContent = `${luxFmt(supplyC, 1, '°C')} / ${luxFmt(returnC, 1, '°C')}`;
		}
		if (r.rowOutsideSpread) {
			r.rowOutsideSpread.textContent = `${luxFmt(outsideC, 1, '°C')} · ${luxFmt(spreadK, 1, 'K')}`;
		}

		// Warmwasser (bestätigt vs. angefordert getrennt) & ZIP (dreiwertig)
		const wwIstC = isOffline ? null : this._getConfirmedNum('wwTemp');
		const wwTargetMeta = this._getStateMeta('wwTarget', { staleAfterSec: 0 });
		const wwConfirmedC = isOffline ? null : this._toNum(wwTargetMeta.confirmedVal);
		const wwRequestedC = isOffline ? null : this._toNum(wwTargetMeta.requestedVal);
		const zipState = isOffline ? null : this._getBoolTriState('zipActive');
		const zipRemSec = isOffline ? null : this._getConfirmedNum('zipRemaining');

		const zipText =
			zipState === null
				? 'ZIP \u2013'
				: zipState
					? zipRemSec !== null && zipRemSec > 0
						? `ZIP ${this._fmtSec(zipRemSec)}`
						: 'ZIP Aktiv'
					: 'ZIP Aus';

		if (r.rowWwZip) {
			const wwPart =
				wwRequestedC !== null
					? `${luxFmt(wwIstC, 1, '°C')} <span class="status-ww-pending">(Soll ${luxFmt(wwRequestedC, 1, '°C')} offen)</span>`
					: `${luxFmt(wwIstC, 1, '°C')}${wwConfirmedC !== null ? ` / ${luxFmt(wwConfirmedC, 0, '°C')}` : ''}`;
			r.rowWwZip.innerHTML = `${wwPart} · ${luxEsc(zipText)}`;
		}

		// Details
		if (r.detReturnTarget) {
			r.detReturnTarget.textContent = luxFmt(returnTargetC, 1, '°C');
		}
		if (r.detVdHup) {
			const vdText = vd1 === null ? '\u2013' : vd1 ? 'Ein' : 'Aus';
			const hupV = isOffline ? null : this._getConfirmedNum('hupVoltage', { staleAfterSec: 0 });
			r.detVdHup.textContent = `${vdText} / ${luxFmt(hupV, 1, 'V')}`;
		}
		if (r.detCopJaz) {
			r.detCopJaz.textContent = `${copToday !== null && copToday > 0 ? luxFmt(copToday, 2) : '\u2013'} / ${jazYear !== null && jazYear > 0 ? luxFmt(jazYear, 2) : '\u2013'}`;
		}
		if (r.detWwTarget) {
			if (wwRequestedC !== null) {
				r.detWwTarget.textContent = `${luxFmt(wwConfirmedC, 1, '°C')} (angefordert: ${luxFmt(wwRequestedC, 1, '°C')})`;
			} else {
				r.detWwTarget.textContent = luxFmt(wwConfirmedC, 1, '°C');
			}
		}

		// Override & „Warum?“-Box
		const rawOverride = isOffline
			? ''
			: String(this._getStateMeta('overrideState', { staleAfterSec: 0 }).confirmedVal || '').trim();
		const isNeutralOverride =
			!rawOverride ||
			rawOverride.toLowerCase().includes('leerlauf') ||
			rawOverride.toLowerCase().includes('standard') ||
			rawOverride.toLowerCase() === 'aus';
		const activeOverride = isNeutralOverride ? '' : rawOverride;

		const heatingStatusStr = String(this._getStateMeta('heatingStatus').confirmedVal || '').trim();
		const wwStatusStr = String(this._getStateMeta('wwStatus').confirmedVal || '').trim();

		const why = this._buildWhyExplanation({
			connected: isOffline ? false : connState,
			overallQuality: displayQuality,
			modeCode,
			vd1,
			pvBoost,
			overrideText: activeOverride,
			heatingStatus: heatingStatusStr,
			wwStatus: wwStatusStr,
			wwPending: wwRequestedC,
		});

		if (r.whyBox) {
			r.whyBox.className = `lux-note ${why.cls}`.trim();
		}
		if (r.whyText) {
			r.whyText.textContent = why.text;
		}

		// Aktionen & Schreibfeedback
		const showActions = cfg.showActions !== false;
		const canAct = this._canAct(true) && !isOffline && displayQuality !== 'missing';
		if (r.actionsBar) {
			r.actionsBar.classList.toggle('hidden', !showActions);
		}
		if (r.btnForceWw) {
			r.btnForceWw.disabled = !canAct;
		}
		if (r.btnForceHz) {
			r.btnForceHz.disabled = !canAct;
		}
		if (r.btnZip) {
			r.btnZip.disabled = !canAct;
			r.btnZip.classList.toggle('active-zip', zipState === true);
			r.btnZip.textContent =
				zipState === true && zipRemSec !== null && zipRemSec > 0
					? `ZIP (${this._fmtSec(zipRemSec)})`
					: zipState === true
						? 'ZIP läuft'
						: 'Zirkulation';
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
				: activeOverride || 'Keine aktive Übersteuerung';
		}
		if (r.footerAge) {
			r.footerAge.textContent =
				overall.maxAgeSec !== null ? `Messwertalter ${luxAgeText(overall.maxAgeSec)}` : 'Messwertalter \u2013';
		}
	}
}

if (!customElements.get('luxtronik-status-card')) {
	customElements.define('luxtronik-status-card', LuxtronikStatusCard);
}
