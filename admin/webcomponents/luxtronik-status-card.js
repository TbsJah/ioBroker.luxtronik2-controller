/* global ResizeObserver */
/**
 * <luxtronik-status-card>
 * Aufgeräumte Kachel-Übersicht im 2-Karten-Stil (Live-Status „Wärmepumpe“ +
 * Langzeit-Summen „Wärmepumpen-Energie“) für `@iobroker/web-components` (VIS-2, Aura, WebUI).
 * Unterstützt alle 16 Farbprofile, einzeln konfigurierbare Kacheln & Statuszeilen,
 * optionale Fremd-Energiezähler, ein klappbares `(i)`-Detailfeld sowie abgesicherte Schnellaktionen.
 */
import { LUX_DESIGN_STYLES, LuxtronikBaseCard, luxAgeText, luxBadge, luxFmt, luxIcon } from './luxtronik-base.js';

const MODE_META = {
	0: { label: 'Heizen', dot: '#2563eb' },
	1: { label: 'Warmwasser', dot: '#0ea5e9' },
	2: { label: 'Schwimmbad / PV', dot: '#eab308' },
	3: { label: 'EVU-Sperre', dot: '#f59e0b' },
	4: { label: 'Abtauen', dot: '#06b6d4' },
	5: { label: 'Bereit', dot: '#10b981' },
	6: { label: '2. Erzeuger', dot: '#ef4444' },
	7: { label: 'Kühlen', dot: '#0ea5e9' },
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

function thermoIcon() {
	return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 14.76V3.5a2.5 2.5 0 0 0-5 0v11.26a4.5 4.5 0 1 0 5 0Z"/><path d="M11.5 14v-4"/></svg>';
}

class LuxtronikStatusCard extends LuxtronikBaseCard {
	static get defaultAccent() {
		return 'blue';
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
			wwTemp: 'Information.01_Temperatures.Warmwassertemperatur_Ist',
			wwTarget: 'Information.01_Temperatures.Warmwassertemperatur_Soll',
			compressor: 'Information.03_Outputs.VD1out',
			zipActive: 'Information.03_Outputs.Virtual_ZIP_Status',
			zipRemaining: 'Information.03_Outputs.Virtual_ZIP_Remaining_Time',
			liveThermalPower: 'Information.16_Efficiency.Live.live_thermal_power',
			liveElectricalPower: 'Information.16_Efficiency.Live.live_electrical_power',
			liveCop: 'Information.16_Efficiency.Live.live_cop',
			heatPower: 'Information.12_SystemInfo.current_heat_output',
			elecPower: 'Information.12_SystemInfo.current_power_consumption',
			copToday: 'Information.16_Efficiency.Total.cop_total_today',
			jazYear: 'Information.16_Efficiency.Total.cop_total_year',
			pvBoost: 'Information.17_PV_Surplus.pv_boost_active',
			thermalTotal: 'Information.09_ThermalEnergy.thermalenergy_total',
			energyTotal: 'Information.10_Energy.energy_total',
			hoursVd1: 'Information.05_OperatingHours.hours_compressor1',
			startsVd1: 'Information.05_OperatingHours.starts_compressor1',
			hoursZwe1: 'Information.05_OperatingHours.hours_2nd_heat_source1',
			hoursZwe2: 'Information.05_OperatingHours.hours_2nd_heat_source2',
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
		this._resizeObserver = null;
		this._effectiveLayout = 'desktop';
		this._infoOpen = false;
		this._customSubs = new Map();
		this._customVals = new Map();
		this._customSubSeq = 0;
	}

	set socket(value) {
		if (this.socket !== value) {
			this._unsubscribeCustomOids();
		}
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
		if (this._freshnessTimer) {
			globalThis.clearInterval(this._freshnessTimer);
		}
		this._freshnessTimer = globalThis.setInterval(() => {
			if (this._connected && this._rendered) {
				this._scheduleUpdate();
			}
		}, 15000);

		if (this._resizeObserver) {
			this._resizeObserver.disconnect();
			this._resizeObserver = null;
		}
		if (typeof ResizeObserver !== 'undefined') {
			this._resizeObserver = new ResizeObserver(() => {
				if (this._connected) {
					this._updateResponsiveLayout();
				}
			});
			if (this._refs?.stack) {
				this._resizeObserver.observe(this._refs.stack);
			}
		}
	}

	disconnectedCallback() {
		if (this._freshnessTimer) {
			globalThis.clearInterval(this._freshnessTimer);
			this._freshnessTimer = null;
		}
		if (this._resizeObserver) {
			this._resizeObserver.disconnect();
			this._resizeObserver = null;
		}
		this._unsubscribeCustomOids();
		super.disconnectedCallback();
	}

	_unsubscribeCustomOids() {
		this._customSubSeq++;
		if (this._socket && typeof this._socket.unsubscribeState === 'function') {
			for (const { oid, handler } of this._customSubs.values()) {
				try {
					this._socket.unsubscribeState(oid, handler);
				} catch {
					/* ignore */
				}
			}
		}
		this._customSubs.clear();
		this._customVals.clear();
	}

	_syncCustomOid(slotKey, rawOid) {
		const activeSocket = this._socket;
		const clean = String(rawOid || '').trim();
		const existing = this._customSubs.get(slotKey);

		if (!clean || !activeSocket) {
			if (existing) {
				if (activeSocket && typeof activeSocket.unsubscribeState === 'function') {
					try {
						activeSocket.unsubscribeState(existing.oid, existing.handler);
					} catch {
						/* ignore */
					}
				}
				this._customSubs.delete(slotKey);
				this._customVals.delete(slotKey);
			}
			return;
		}

		const prefix = this._getInstancePrefix();
		const fullOid = /^[a-z0-9_-]+\.\d+\./i.test(clean)
			? clean
			: prefix
				? `${prefix}.${clean.replace(/^\.+/, '')}`
				: clean;

		if (existing && existing.oid === fullOid) {
			return;
		}

		if (existing && typeof activeSocket.unsubscribeState === 'function') {
			try {
				activeSocket.unsubscribeState(existing.oid, existing.handler);
			} catch {
				/* ignore */
			}
		}

		const seq = ++this._customSubSeq;
		const handler = (_id, state) => {
			if (!this._connected || this._socket !== activeSocket) {
				return;
			}
			const q = typeof state?.q === 'number' ? state.q : 0;
			const valid = Boolean(state && state.val !== null && state.val !== undefined && q < 0x40);
			this._customVals.set(slotKey, valid ? this._toNum(state.val) : null);
			this._scheduleUpdate();
		};
		this._customSubs.set(slotKey, { oid: fullOid, handler });

		if (typeof activeSocket.subscribeState === 'function') {
			try {
				activeSocket.subscribeState(fullOid, handler);
			} catch {
				/* ignore */
			}
		}
		if (typeof activeSocket.getState === 'function') {
			Promise.resolve(activeSocket.getState(fullOid))
				.then(state => {
					if (!this._connected || this._socket !== activeSocket || seq > this._customSubSeq) {
						return;
					}
					const q = typeof state?.q === 'number' ? state.q : 0;
					const valid = Boolean(state && state.val !== null && state.val !== undefined && q < 0x40);
					this._customVals.set(slotKey, valid ? this._toNum(state.val) : null);
					this._scheduleUpdate();
				})
				.catch(() => {});
		}
	}

	_resolveLayoutMode() {
		const cfgMode = String(this._settings?.layoutMode || 'auto')
			.trim()
			.toLowerCase();
		if (cfgMode === 'desktop' || cfgMode === 'tablet' || cfgMode === 'mobile') {
			return cfgMode;
		}
		const width = this._refs?.stack?.clientWidth || this.clientWidth || 0;
		if (width > 0 && width <= 340) {
			return 'mobile';
		}
		if (width > 0 && width <= 460) {
			return 'tablet';
		}
		return 'desktop';
	}

	_updateResponsiveLayout() {
		const stack = this._refs?.stack;
		if (!stack) {
			return;
		}
		const nextLayout = this._resolveLayoutMode();
		this._effectiveLayout = nextLayout;
		if (stack.dataset.layout !== nextLayout) {
			stack.dataset.layout = nextLayout;
		}
	}

	/**
	 * Führt eine Schnellaktion mit optionalem Sicherheitsdialog aus.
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

	_formatRunDuration(raw) {
		if (raw === null || raw === undefined || raw === '') {
			return '';
		}
		if (typeof raw === 'number' && Number.isFinite(raw)) {
			if (raw <= 0) {
				return '';
			}
			const mins = Math.round(raw >= 120 ? raw / 60 : raw);
			return mins >= 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : `${mins} min`;
		}
		const text = String(raw).trim();
		const match = text.match(/^(\d{1,3}):(\d{2})(?::(\d{2}))?$/);
		if (match) {
			const first = parseInt(match[1], 10);
			const second = parseInt(match[2], 10);
			if (match[3] !== undefined) {
				const totalMin = first * 60 + second;
				if (totalMin <= 0) {
					return '';
				}
				return totalMin >= 60 ? `${Math.floor(totalMin / 60)} h ${totalMin % 60} min` : `${totalMin} min`;
			}
			return first > 0 ? `${first} min` : '';
		}
		return text;
	}

	_setTileNumber(valEl, unitEl, num, digits, unitStr) {
		if (!valEl) {
			return;
		}
		if (num === null || !Number.isFinite(num)) {
			valEl.textContent = '\u2013';
			if (unitEl) {
				unitEl.textContent = '';
			}
			return;
		}
		valEl.textContent = num.toLocaleString('de-DE', {
			minimumFractionDigits: digits,
			maximumFractionDigits: digits,
		});
		if (unitEl) {
			unitEl.textContent = unitStr || '';
		}
	}

	_setPowerTile(valEl, unitEl, watts) {
		if (!valEl) {
			return;
		}
		if (watts === null || !Number.isFinite(watts)) {
			valEl.textContent = '\u2013';
			if (unitEl) {
				unitEl.textContent = '';
			}
			return;
		}
		if (Math.abs(watts) >= 10000) {
			this._setTileNumber(valEl, unitEl, watts / 1000, 2, 'kW');
		} else {
			this._setTileNumber(valEl, unitEl, Math.round(watts), 0, 'W');
		}
	}

	_buildWhyExplanation(info) {
		if (info.connected === false) {
			return {
				cls: 'warn',
				text: 'Keine Verbindung zur Wärmepumpe. Ältere Werte werden nicht als Live-Betrieb dargestellt.',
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
				text: 'Die Messwerte sind veraltet. Die Anzeige spiegelt möglicherweise nicht den aktuellen Takt wider.',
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
				text: 'PV-Überschuss-Boost ist aktiv. Verfügbarer Solarstrom hebt die Speichertemperaturen an.',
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
				text: 'Abtauvorgang aktiv. Danach kehrt die Anlage in den regulären Betrieb zurück.',
			};
		}
		if (info.modeCode === 3) {
			return { cls: 'warn', text: 'EVU-Sperre aktiv. Verdichter ist durch den Netzbetreiber gesperrt.' };
		}
		if (info.modeCode === 1) {
			return {
				cls: 'good',
				text: info.wwStatus ? `Warmwasserbereitung aktiv (${info.wwStatus}).` : 'Warmwasserbereitung aktiv.',
			};
		}
		if (info.modeCode === 0) {
			return {
				cls: 'good',
				text: info.heatingStatus ? `Heizbetrieb aktiv (${info.heatingStatus}).` : 'Heizbetrieb aktiv.',
			};
		}
		if (info.modeCode === 5) {
			return {
				cls: 'good',
				text: 'Kein aktueller Heiz- oder Warmwasserbedarf. Anlage im Standby.',
			};
		}
		return { cls: '', text: 'Betriebszustand aktiv überwacht.' };
	}

	_renderBase() {
		const tpl = document.createElement('template');
		tpl.innerHTML = `
			<style>
				${LUX_DESIGN_STYLES}

				:host {
					--sc-tile-bg: #ffffff;
					--sc-tile-border: rgba(15, 23, 42, 0.05);
					--sc-tile-shadow: 0 4px 14px rgba(15, 23, 42, 0.06), 0 1px 2px rgba(15, 23, 42, 0.04);
					--sc-cyan: #0ea5e9;
					--sc-power-blue: #2563eb;
					--sc-heat-green: #15803d;
					--sc-zwe-orange: #ea580c;
				}

				:host([data-card-theme="dark"]),
				:host([data-card-theme="auto"][theme="dark"]),
				:host([data-card-theme="amoled"]),
				:host([data-card-theme="glass"]),
				:host([data-card-theme="material3-dark"]),
				:host([data-card-theme="frosted-glass"]),
				:host([data-card-theme="catppuccin-frappe"]),
				:host([data-card-theme="catppuccin-macchiato"]),
				:host([data-card-theme="catppuccin-mocha"]),
				:host([data-card-theme="liquid-glass-dark"]) {
					--sc-tile-bg: var(--lux-soft);
					--sc-tile-border: var(--lux-line);
					--sc-tile-shadow: 0 4px 14px rgba(0, 0, 0, 0.18);
					--sc-cyan: #38bdf8;
					--sc-power-blue: #60a5fa;
					--sc-heat-green: var(--lux-green);
					--sc-zwe-orange: #fb923c;
				}

				@media (prefers-color-scheme: dark) {
					:host([data-card-theme="auto"]:not([theme="light"])) {
						--sc-tile-bg: var(--lux-soft);
						--sc-tile-border: var(--lux-line);
						--sc-tile-shadow: 0 4px 14px rgba(0, 0, 0, 0.18);
						--sc-cyan: #38bdf8;
						--sc-power-blue: #60a5fa;
						--sc-heat-green: var(--lux-green);
						--sc-zwe-orange: #fb923c;
					}
				}

				:host([data-card-theme="transparent"]) {
					--sc-tile-bg: rgba(127, 127, 127, 0.12);
					--sc-tile-border: rgba(127, 127, 127, 0.22);
					--sc-tile-shadow: none;
				}

				.sc-stack {
					display: flex;
					flex-direction: column;
					gap: 14px;
					width: 100%;
					height: 100%;
					min-width: 0;
					overflow-x: hidden;
					overflow-y: auto;
					padding: 2px;
					box-sizing: border-box;
				}

				.sc-panel {
					height: auto;
					flex: 0 0 auto;
					padding: 18px 20px 20px;
					border-radius: 24px;
					gap: 0;
					overflow: visible;
				}

				.sc-top-bar {
					display: flex;
					align-items: center;
					justify-content: space-between;
					gap: 8px;
					min-width: 0;
				}

				.sc-kicker {
					display: inline-flex;
					align-items: center;
					gap: 6px;
					font-size: 11px;
					font-weight: 700;
					letter-spacing: 0.08em;
					text-transform: uppercase;
					color: var(--lux-muted);
					min-width: 0;
				}
				.sc-kicker svg {
					width: 14px;
					height: 14px;
					flex-shrink: 0;
					opacity: 0.85;
				}

				.sc-top-right {
					display: inline-flex;
					align-items: center;
					gap: 6px;
					flex-shrink: 0;
				}
				.sc-top-right .lux-badge {
					height: 22px;
					padding: 0 8px;
					font-size: 10.5px;
				}

				.sc-title {
					margin: 6px 0 0;
					font-size: 17.5px;
					font-weight: 760;
					letter-spacing: -0.3px;
					line-height: 1.2;
					color: var(--lux-text);
				}

				.sc-subtitle {
					margin: 4px 0 0;
					font-size: 12.5px;
					color: var(--lux-muted);
					line-height: 1.35;
				}

				.sc-grid {
					display: grid;
					grid-template-columns: repeat(3, minmax(0, 1fr));
					gap: 10px;
					margin-top: 15px;
					min-width: 0;
				}

				.sc-tile {
					background: var(--sc-tile-bg);
					border: 1px solid var(--sc-tile-border);
					border-radius: 16px;
					box-shadow: var(--sc-tile-shadow);
					padding: 14px 8px 13px;
					display: flex;
					flex-direction: column;
					align-items: center;
					justify-content: center;
					text-align: center;
					min-width: 0;
				}

				.sc-val-line {
					display: inline-flex;
					align-items: baseline;
					justify-content: center;
					gap: 3px;
					line-height: 1.1;
					font-variant-numeric: tabular-nums;
					max-width: 100%;
				}

				.sc-val {
					font-size: 20px;
					font-weight: 760;
					letter-spacing: -0.45px;
					color: var(--lux-text);
					white-space: nowrap;
				}
				.sc-val.cyan { color: var(--sc-cyan); }
				.sc-val.blue { color: var(--sc-power-blue); }
				.sc-val.green { color: var(--sc-heat-green); }
				.sc-val.orange { color: var(--sc-zwe-orange); }

				.sc-unit {
					font-size: 12px;
					font-weight: 600;
					color: var(--lux-muted);
					white-space: nowrap;
				}

				.sc-lbl {
					margin-top: 5px;
					font-size: 12px;
					font-weight: 500;
					color: var(--lux-muted);
					line-height: 1.2;
					white-space: nowrap;
					overflow: hidden;
					text-overflow: ellipsis;
					max-width: 100%;
				}

				/* Statuszeilen mit farbigen Punkten */
				.sc-rows {
					display: flex;
					flex-direction: column;
					gap: 11px;
					margin-top: 18px;
					padding: 0 2px;
				}

				.sc-row {
					display: flex;
					align-items: center;
					justify-content: space-between;
					gap: 12px;
					font-size: 13.5px;
					line-height: 1.25;
					min-width: 0;
				}

				.sc-row-left {
					display: inline-flex;
					align-items: center;
					gap: 9px;
					color: var(--lux-muted);
					min-width: 0;
				}

				.sc-dot {
					width: 8px;
					height: 8px;
					border-radius: 50%;
					background: var(--lux-slate);
					flex-shrink: 0;
				}

				.sc-row-val {
					font-weight: 720;
					color: var(--lux-text);
					text-align: right;
					font-variant-numeric: tabular-nums;
					overflow-wrap: anywhere;
				}
				.sc-row-val.pending {
					color: var(--lux-amber);
				}

				/* Klappbare Info-Notiz */
				.sc-info-box {
					margin-top: 14px;
					padding: 9px 12px;
					font-size: 11.5px;
				}
				.sc-info-meta {
					display: block;
					margin-top: 4px;
					font-size: 10.5px;
					opacity: 0.85;
					font-variant-numeric: tabular-nums;
				}

				/* Optionale Schnellaktionen */
				.sc-actions {
					display: flex;
					flex-wrap: wrap;
					gap: 7px;
					margin-top: 14px;
				}
				.sc-actions .lux-btn {
					flex: 1 1 96px;
					padding: 7px 10px;
					font-size: 11.5px;
					border-radius: 11px;
				}
				.sc-actions .lux-btn.active-zip {
					color: var(--lux-green);
					border-color: color-mix(in srgb, var(--lux-green) 45%, transparent);
					background: var(--lux-green-soft);
				}

				/* Kompaktmodus */
				:host([data-compact="true"]) .sc-stack { gap: 10px; }
				:host([data-compact="true"]) .sc-panel { padding: 13px 14px 14px; border-radius: 18px; }
				:host([data-compact="true"]) .sc-title { font-size: 15.5px; }
				:host([data-compact="true"]) .sc-grid { gap: 7px; margin-top: 11px; }
				:host([data-compact="true"]) .sc-tile { padding: 10px 6px; border-radius: 13px; }
				:host([data-compact="true"]) .sc-val { font-size: 17px; }
				:host([data-compact="true"]) .sc-unit { font-size: 11px; }
				:host([data-compact="true"]) .sc-lbl { font-size: 11px; margin-top: 3px; }
				:host([data-compact="true"]) .sc-rows { gap: 8px; margin-top: 13px; }
				:host([data-compact="true"]) .sc-row { font-size: 12.5px; }

				/* Tablet (<= 460 px) */
				.sc-stack[data-layout="tablet"] .sc-panel { padding: 15px 16px 16px; border-radius: 20px; }
				.sc-stack[data-layout="tablet"] .sc-val { font-size: 18px; }
				.sc-stack[data-layout="tablet"] .sc-grid { gap: 8px; }

				/* Schmale Handys (<= 340 px) */
				.sc-stack[data-layout="mobile"] .sc-panel { padding: 12px 12px 14px; border-radius: 18px; }
				.sc-stack[data-layout="mobile"] .sc-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px; }
				.sc-stack[data-layout="mobile"] .sc-val { font-size: 17.5px; }
				.sc-stack[data-layout="mobile"] .sc-row { font-size: 12.5px; }
			</style>

			<div class="sc-stack" data-ref="stack" data-layout="desktop">
				<!-- Karte 1: Live-Status -->
				<article class="lux-card sc-panel" data-ref="statusCard">
					<div class="sc-top-bar">
						<span class="sc-kicker">
							${thermoIcon()}
							<span data-ref="statusKicker">WÄRMEPUMPE</span>
						</span>
						<div class="sc-top-right">
							<span data-ref="statusBadges"></span>
							<button type="button" class="lux-info-btn" data-ref="infoBtn" aria-expanded="false" aria-label="Status-Details anzeigen" title="Status-Details &amp; Messwertalter">${luxIcon('info')}</button>
						</div>
					</div>
					<h2 class="sc-title" data-ref="title">Wärmepumpe</h2>

					<div class="sc-grid" data-ref="statusGrid">
						<div class="sc-tile" data-ref="tileOutside">
							<div class="sc-val-line">
								<span class="sc-val" data-ref="valOutside">\u2013</span>
								<span class="sc-unit" data-ref="unitOutside"></span>
							</div>
							<span class="sc-lbl">Außen</span>
						</div>
						<div class="sc-tile" data-ref="tileSupply">
							<div class="sc-val-line">
								<span class="sc-val" data-ref="valSupply">\u2013</span>
								<span class="sc-unit" data-ref="unitSupply"></span>
							</div>
							<span class="sc-lbl">Vorlauf</span>
						</div>
						<div class="sc-tile" data-ref="tileReturn">
							<div class="sc-val-line">
								<span class="sc-val" data-ref="valReturn">\u2013</span>
								<span class="sc-unit" data-ref="unitReturn"></span>
							</div>
							<span class="sc-lbl">Rücklauf</span>
						</div>
						<div class="sc-tile" data-ref="tileWw">
							<div class="sc-val-line">
								<span class="sc-val cyan" data-ref="valWw">\u2013</span>
								<span class="sc-unit" data-ref="unitWw"></span>
							</div>
							<span class="sc-lbl">Warmwasser</span>
						</div>
						<div class="sc-tile" data-ref="tilePower">
							<div class="sc-val-line">
								<span class="sc-val blue" data-ref="valPower">\u2013</span>
								<span class="sc-unit" data-ref="unitPower"></span>
							</div>
							<span class="sc-lbl">Leistung</span>
						</div>
						<div class="sc-tile hidden" data-ref="tileSixth">
							<div class="sc-val-line">
								<span class="sc-val green" data-ref="valSixth">\u2013</span>
								<span class="sc-unit" data-ref="unitSixth"></span>
							</div>
							<span class="sc-lbl" data-ref="lblSixth">Live-COP</span>
						</div>
					</div>

					<div class="sc-rows" data-ref="rowsWrap">
						<div class="sc-row" data-ref="rowMode">
							<span class="sc-row-left"><i class="sc-dot" data-ref="dotMode"></i><span>Betriebszustand</span></span>
							<span class="sc-row-val" data-ref="valMode">\u2013</span>
						</div>
						<div class="sc-row" data-ref="rowComp">
							<span class="sc-row-left"><i class="sc-dot" data-ref="dotComp"></i><span>Verdichter</span></span>
							<span class="sc-row-val" data-ref="valComp">\u2013</span>
						</div>
						<div class="sc-row" data-ref="rowWwTarget">
							<span class="sc-row-left"><i class="sc-dot" data-ref="dotWwTarget"></i><span>Warmwasser-Soll</span></span>
							<span class="sc-row-val" data-ref="valWwTarget">\u2013</span>
						</div>
						<div class="sc-row hidden" data-ref="rowReturnTarget">
							<span class="sc-row-left"><i class="sc-dot" data-ref="dotReturnTarget"></i><span>Rücklauf-Soll</span></span>
							<span class="sc-row-val" data-ref="valReturnTarget">\u2013</span>
						</div>
						<div class="sc-row hidden" data-ref="rowOverride">
							<span class="sc-row-left"><i class="sc-dot" data-ref="dotOverride"></i><span>Adapter-Eingriff</span></span>
							<span class="sc-row-val" data-ref="valOverride">\u2013</span>
						</div>
						<div class="sc-row hidden" data-ref="rowZip">
							<span class="sc-row-left"><i class="sc-dot" data-ref="dotZip"></i><span>Zirkulation (ZIP)</span></span>
							<span class="sc-row-val" data-ref="valZip">\u2013</span>
						</div>
					</div>

					<div class="lux-note sc-info-box hidden" data-ref="infoBox">
						<span data-ref="whyText">Warte auf Messwerte …</span>
						<span class="sc-info-meta" data-ref="whyMeta"></span>
					</div>

					<div class="sc-actions hidden" data-ref="actionsBar">
						<button class="lux-btn primary" type="button" data-action="force-ww" data-ref="btnForceWw">1× Warmwasser</button>
						<button class="lux-btn" type="button" data-action="force-heating" data-ref="btnForceHz">1× Heizen</button>
						<button class="lux-btn" type="button" data-action="activate-zip" data-ref="btnZip">Zirkulation</button>
					</div>

					<div class="lux-write-feedback hidden" data-ref="writeFeedback" role="status"></div>
				</article>

				<!-- Karte 2: Energie-Summen -->
				<article class="lux-card sc-panel" data-ref="energyCard">
					<div class="sc-top-bar">
						<span class="sc-kicker">
							${luxIcon('bolt')}
							<span>WÄRMEPUMPEN-ENERGIE</span>
						</span>
					</div>
					<h2 class="sc-title" data-ref="energyTitle">Wärmepumpe</h2>
					<p class="sc-subtitle" data-ref="energySubtitle">Summen seit Inbetriebnahme</p>

					<div class="sc-grid" data-ref="energyGrid">
						<div class="sc-tile" data-ref="tileEnergyHeat">
							<div class="sc-val-line">
								<span class="sc-val green" data-ref="valEnergyHeat">\u2013</span>
								<span class="sc-unit" data-ref="unitEnergyHeat"></span>
							</div>
							<span class="sc-lbl">Wärme</span>
						</div>
						<div class="sc-tile" data-ref="tileEnergyElec">
							<div class="sc-val-line">
								<span class="sc-val blue" data-ref="valEnergyElec">\u2013</span>
								<span class="sc-unit" data-ref="unitEnergyElec"></span>
							</div>
							<span class="sc-lbl">Strom</span>
						</div>
						<div class="sc-tile" data-ref="tileEnergyJaz">
							<div class="sc-val-line">
								<span class="sc-val green" data-ref="valEnergyJaz">\u2013</span>
								<span class="sc-unit" data-ref="unitEnergyJaz"></span>
							</div>
							<span class="sc-lbl">Arbeitszahl</span>
						</div>
						<div class="sc-tile" data-ref="tileEnergyHours">
							<div class="sc-val-line">
								<span class="sc-val" data-ref="valEnergyHours">\u2013</span>
								<span class="sc-unit" data-ref="unitEnergyHours"></span>
							</div>
							<span class="sc-lbl">Verdichter</span>
						</div>
						<div class="sc-tile" data-ref="tileEnergyStarts">
							<div class="sc-val-line">
								<span class="sc-val" data-ref="valEnergyStarts">\u2013</span>
								<span class="sc-unit" data-ref="unitEnergyStarts"></span>
							</div>
							<span class="sc-lbl">Starts</span>
						</div>
						<div class="sc-tile" data-ref="tileEnergyZwe">
							<div class="sc-val-line">
								<span class="sc-val orange" data-ref="valEnergyZwe">\u2013</span>
								<span class="sc-unit" data-ref="unitEnergyZwe"></span>
							</div>
							<span class="sc-lbl">Zusatzheizung</span>
						</div>
					</div>
				</article>
			</div>
		`;
		this.shadowRoot.appendChild(tpl.content.cloneNode(true));
	}

	_collectRefs() {
		super._collectRefs();
		const r = this._refs;
		if (r.infoBtn) {
			r.infoBtn.addEventListener('click', () => {
				this._infoOpen = !this._infoOpen;
				r.infoBtn.setAttribute('aria-expanded', String(this._infoOpen));
				if (r.infoBox) {
					r.infoBox.classList.toggle('hidden', !this._infoOpen);
				}
			});
		}
	}

	_updateView() {
		const r = this._refs;
		if (!r?.title) {
			return;
		}

		this._updateResponsiveLayout();
		const cfg = this._settings || {};
		const prefix = this._getInstancePrefix();

		this._syncCustomOid('thermalTotal', cfg.thermalTotalOid);
		this._syncCustomOid('energyTotal', cfg.energyTotalOid);

		const displayMode = String(cfg.displayMode || 'both').trim();
		const showStatusCard = displayMode === 'both' || displayMode === 'status';
		const showEnergyCard = displayMode === 'both' || displayMode === 'energy';

		if (r.statusCard) {
			r.statusCard.classList.toggle('hidden', !showStatusCard);
		}
		if (r.energyCard) {
			r.energyCard.classList.toggle('hidden', !showEnergyCard);
		}

		r.title.textContent = String(cfg.title || 'Wärmepumpe');
		if (r.statusKicker) {
			r.statusKicker.textContent = String(cfg.statusKicker || 'WÄRMEPUMPE');
		}
		if (r.energyTitle) {
			r.energyTitle.textContent = String(cfg.energyTitle || 'Wärmepumpe');
		}
		if (r.energySubtitle) {
			const sub = String(cfg.energySubtitle ?? 'Summen seit Inbetriebnahme').trim();
			r.energySubtitle.textContent = sub;
			r.energySubtitle.classList.toggle('hidden', !sub);
		}

		const connState = this._getBoolTriState('connected', { staleAfterSec: 0 });
		const isOffline = !prefix || !this._socket || connState === false;

		const coreKeys = ['modeCode', 'supplyTemp', 'returnTemp', 'outsideTemp', 'wwTemp'];
		const overall = this._getOverallQuality(coreKeys);
		const displayQuality = isOffline ? 'missing' : overall.quality;

		const pvBoost = isOffline ? null : this._getBoolTriState('pvBoost', { staleAfterSec: 0 });
		if (r.statusBadges) {
			const badges = [];
			if (connState === false) {
				badges.push(luxBadge('missing', 'Offline'));
			} else if (pvBoost === true) {
				badges.push(luxBadge('good', 'PV-Boost'));
			}
			if (this._editMode) {
				badges.push(luxBadge('info', 'Bearbeitung'));
			}
			r.statusBadges.innerHTML = badges.join('');
		}

		// ===== KARTE 1: LIVE-KACHELN =====
		const outsideC = isOffline ? null : this._getConfirmedNum('outsideTemp');
		const supplyC = isOffline ? null : this._getConfirmedNum('supplyTemp');
		const returnC = isOffline ? null : this._getConfirmedNum('returnTemp');
		const wwIstC = isOffline ? null : this._getConfirmedNum('wwTemp');
		const elecW = isOffline
			? null
			: (this._getConfirmedNum('liveElectricalPower') ?? this._getConfirmedNum('elecPower'));
		const thermalW = isOffline
			? null
			: (this._getConfirmedNum('liveThermalPower') ?? this._getConfirmedNum('heatPower'));
		const spreadK = isOffline
			? null
			: (this._getConfirmedNum('spread') ?? (supplyC !== null && returnC !== null ? supplyC - returnC : null));

		if (r.tileOutside) {
			r.tileOutside.classList.toggle('hidden', cfg.showOutside === false);
		}
		if (r.tileSupply) {
			r.tileSupply.classList.toggle('hidden', cfg.showSupply === false);
		}
		if (r.tileReturn) {
			r.tileReturn.classList.toggle('hidden', cfg.showReturn === false);
		}
		if (r.tileWw) {
			r.tileWw.classList.toggle('hidden', cfg.showHotWater === false);
		}
		if (r.tilePower) {
			r.tilePower.classList.toggle('hidden', cfg.showPower === false);
		}

		this._setTileNumber(r.valOutside, r.unitOutside, outsideC, 1, '°C');
		this._setTileNumber(r.valSupply, r.unitSupply, supplyC, 1, '°C');
		this._setTileNumber(r.valReturn, r.unitReturn, returnC, 1, '°C');
		this._setTileNumber(r.valWw, r.unitWw, wwIstC, 1, '°C');
		this._setPowerTile(r.valPower, r.unitPower, elecW);

		// Optionale 6. Kachel
		const sixthMode = String(cfg.sixthStatusTile || 'none').trim();
		if (r.tileSixth) {
			const showSixth = sixthMode !== 'none';
			r.tileSixth.classList.toggle('hidden', !showSixth);
			if (showSixth) {
				if (sixthMode === 'thermalPower') {
					r.lblSixth.textContent = 'Wärmeleistung';
					r.valSixth.className = 'sc-val green';
					this._setPowerTile(r.valSixth, r.unitSixth, thermalW);
				} else if (sixthMode === 'spread') {
					r.lblSixth.textContent = 'Spreizung';
					r.valSixth.className = 'sc-val';
					this._setTileNumber(r.valSixth, r.unitSixth, spreadK, 1, 'K');
				} else {
					const directCop = isOffline ? null : this._getConfirmedNum('liveCop');
					const computedCop =
						directCop !== null && directCop > 0
							? directCop
							: thermalW !== null && thermalW > 0 && elecW !== null && elecW > 50
								? thermalW / elecW
								: null;
					const validLive = computedCop !== null && computedCop > 0 && computedCop <= 15 ? computedCop : null;
					const copToday = isOffline ? null : this._getConfirmedNum('copToday', { staleAfterSec: 0 });
					r.valSixth.className = 'sc-val green';
					if (validLive !== null) {
						r.lblSixth.textContent = 'Live-COP';
						this._setTileNumber(r.valSixth, r.unitSixth, validLive, 2, '');
					} else {
						r.lblSixth.textContent = 'COP Heute';
						this._setTileNumber(r.valSixth, r.unitSixth, copToday && copToday > 0 ? copToday : null, 2, '');
					}
				}
			}
		}

		// ===== KARTE 1: STATUSZEILEN =====
		const modeCode = isOffline ? null : this._getConfirmedNum('modeCode');
		const modeInfo = modeCode !== null && MODE_META[modeCode] ? MODE_META[modeCode] : null;
		const vd1 = isOffline ? null : this._getBoolTriState('compressor');

		if (r.rowMode) {
			r.rowMode.classList.toggle('hidden', cfg.showModeRow === false);
			if (r.dotMode) {
				r.dotMode.style.backgroundColor = isOffline ? '#94a3b8' : modeInfo?.dot || '#94a3b8';
			}
			if (r.valMode) {
				r.valMode.textContent = isOffline ? 'Offline' : modeInfo ? modeInfo.label : '\u2013';
			}
		}

		const timeWpOnMeta = this._getStateMeta('timeWpOn');
		const runStr = vd1 === true ? this._formatRunDuration(timeWpOnMeta.confirmedVal) : '';
		if (r.rowComp) {
			r.rowComp.classList.toggle('hidden', cfg.showCompressorRow === false);
			r.rowComp.title = runStr ? `Aktuelle Taktlaufzeit: ${runStr}` : '';
			if (r.dotComp) {
				r.dotComp.style.backgroundColor = isOffline || vd1 === null ? '#94a3b8' : vd1 ? '#16a34a' : '#94a3b8';
			}
			if (r.valComp) {
				r.valComp.textContent = isOffline || vd1 === null ? '\u2013' : vd1 ? 'In Betrieb' : 'Aus';
			}
		}

		const wwTargetMeta = this._getStateMeta('wwTarget', { staleAfterSec: 0 });
		const wwConfirmedC = isOffline ? null : this._toNum(wwTargetMeta.confirmedVal);
		const wwRequestedC = isOffline ? null : this._toNum(wwTargetMeta.requestedVal);
		if (r.rowWwTarget) {
			r.rowWwTarget.classList.toggle('hidden', cfg.showWwTargetRow === false);
			if (r.dotWwTarget) {
				r.dotWwTarget.style.backgroundColor = wwRequestedC !== null ? '#f59e0b' : '#0ea5e9';
			}
			if (r.valWwTarget) {
				r.valWwTarget.classList.toggle('pending', wwRequestedC !== null);
				r.valWwTarget.textContent =
					wwRequestedC !== null ? `${luxFmt(wwRequestedC, 1, '°C')} (offen)` : luxFmt(wwConfirmedC, 1, '°C');
			}
		}

		const returnTargetC = isOffline ? null : this._getConfirmedNum('returnTarget');
		if (r.rowReturnTarget) {
			r.rowReturnTarget.classList.toggle('hidden', cfg.showReturnTargetRow !== true);
			if (r.dotReturnTarget) {
				r.dotReturnTarget.style.backgroundColor = '#8b5cf6';
			}
			if (r.valReturnTarget) {
				r.valReturnTarget.textContent = luxFmt(returnTargetC, 1, '°C');
			}
		}

		const rawOverride = isOffline
			? ''
			: String(this._getStateMeta('overrideState', { staleAfterSec: 0 }).confirmedVal || '').trim();
		const isNeutralOverride =
			!rawOverride ||
			rawOverride.toLowerCase().includes('leerlauf') ||
			rawOverride.toLowerCase().includes('standard') ||
			rawOverride.toLowerCase() === 'aus';
		const activeOverride = isNeutralOverride ? '' : rawOverride;

		if (r.rowOverride) {
			r.rowOverride.classList.toggle('hidden', cfg.showOverrideRow !== true);
			if (r.dotOverride) {
				r.dotOverride.style.backgroundColor =
					pvBoost === true ? '#f59e0b' : activeOverride ? '#8b5cf6' : '#94a3b8';
			}
			if (r.valOverride) {
				r.valOverride.textContent = isOffline
					? '\u2013'
					: activeOverride || (pvBoost === true ? 'PV-Boost aktiv' : 'Standard');
			}
		}

		const zipState = isOffline ? null : this._getBoolTriState('zipActive');
		const zipRemSec = isOffline ? null : this._getConfirmedNum('zipRemaining');
		if (r.rowZip) {
			r.rowZip.classList.toggle('hidden', cfg.showZipRow !== true);
			if (r.dotZip) {
				r.dotZip.style.backgroundColor = zipState === true ? '#14b8a6' : '#94a3b8';
			}
			if (r.valZip) {
				r.valZip.textContent =
					zipState === null
						? '\u2013'
						: zipState
							? zipRemSec !== null && zipRemSec > 0
								? `Aktiv (${this._fmtSec(zipRemSec)})`
								: 'Aktiv'
							: 'Aus';
			}
		}

		// ===== INFO-ICON & KLAPPBARE DIAGNOSE =====
		const showInfo = cfg.showInfoButton !== false;
		const infoWarn = displayQuality === 'stale' || displayQuality === 'missing' || wwRequestedC !== null;
		const infoBad = displayQuality === 'error';
		if (r.infoBtn) {
			r.infoBtn.classList.toggle('hidden', !showInfo);
			r.infoBtn.classList.toggle('warn', infoWarn && !infoBad);
			r.infoBtn.classList.toggle('bad', infoBad);
			r.infoBtn.setAttribute('aria-expanded', String(this._infoOpen));
		}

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

		if (r.infoBox && r.whyText && r.whyMeta) {
			r.infoBox.className = `lux-note sc-info-box ${why.cls}`.trim();
			r.infoBox.classList.toggle('hidden', !showInfo || !this._infoOpen);
			r.whyText.textContent = why.text;
			const metaParts = [];
			if (runStr) {
				metaParts.push(`Laufzeit: ${runStr}`);
			}
			if (overall.maxAgeSec !== null) {
				metaParts.push(`Messwertalter: ${luxAgeText(overall.maxAgeSec)}`);
			}
			if (prefix) {
				metaParts.push(prefix);
			}
			r.whyMeta.textContent = metaParts.join(' · ');
		}

		// ===== OPTIONALE AKTIONEN =====
		const showActions = cfg.showActions === true;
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

		// ===== KARTE 2: ENERGIE-SUMMEN =====
		const hasCustomThermal = Boolean(String(cfg.thermalTotalOid || '').trim());
		const hasCustomEnergy = Boolean(String(cfg.energyTotalOid || '').trim());

		const thermalTotal = isOffline
			? null
			: hasCustomThermal
				? (this._customVals.get('thermalTotal') ?? null)
				: this._getConfirmedNum('thermalTotal', { staleAfterSec: 0 });
		const energyTotal = isOffline
			? null
			: hasCustomEnergy
				? (this._customVals.get('energyTotal') ?? null)
				: this._getConfirmedNum('energyTotal', { staleAfterSec: 0 });

		const jazLifetime =
			thermalTotal !== null && energyTotal !== null && energyTotal > 1
				? thermalTotal / energyTotal
				: isOffline
					? null
					: this._getConfirmedNum('jazYear', { staleAfterSec: 0 });
		const validJaz = jazLifetime !== null && jazLifetime > 0 && jazLifetime <= 15 ? jazLifetime : null;

		const hoursVd1 = isOffline ? null : this._getConfirmedNum('hoursVd1', { staleAfterSec: 0 });
		const startsVd1 = isOffline ? null : this._getConfirmedNum('startsVd1', { staleAfterSec: 0 });
		const hoursZwe1 = isOffline ? null : this._getConfirmedNum('hoursZwe1', { staleAfterSec: 0 });
		const hoursZwe2 = isOffline ? null : this._getConfirmedNum('hoursZwe2', { staleAfterSec: 0 });
		const totalZweHours = hoursZwe1 !== null || hoursZwe2 !== null ? (hoursZwe1 ?? 0) + (hoursZwe2 ?? 0) : null;

		if (r.tileEnergyHeat) {
			r.tileEnergyHeat.classList.toggle('hidden', cfg.showEnergyHeat === false);
		}
		if (r.tileEnergyElec) {
			r.tileEnergyElec.classList.toggle('hidden', cfg.showEnergyElec === false);
		}
		if (r.tileEnergyJaz) {
			r.tileEnergyJaz.classList.toggle('hidden', cfg.showEnergyJaz === false);
		}
		if (r.tileEnergyHours) {
			r.tileEnergyHours.classList.toggle('hidden', cfg.showEnergyHours === false);
		}
		if (r.tileEnergyStarts) {
			r.tileEnergyStarts.classList.toggle('hidden', cfg.showEnergyStarts === false);
		}
		if (r.tileEnergyZwe) {
			r.tileEnergyZwe.classList.toggle('hidden', cfg.showEnergyZwe === false);
		}

		this._setTileNumber(
			r.valEnergyHeat,
			r.unitEnergyHeat,
			thermalTotal !== null ? Math.round(thermalTotal) : null,
			0,
			'kWh',
		);
		this._setTileNumber(
			r.valEnergyElec,
			r.unitEnergyElec,
			energyTotal !== null ? Math.round(energyTotal) : null,
			0,
			'kWh',
		);
		this._setTileNumber(r.valEnergyJaz, r.unitEnergyJaz, validJaz, 2, '');
		this._setTileNumber(
			r.valEnergyHours,
			r.unitEnergyHours,
			hoursVd1 !== null ? Math.round(hoursVd1) : null,
			0,
			'h',
		);
		this._setTileNumber(
			r.valEnergyStarts,
			r.unitEnergyStarts,
			startsVd1 !== null ? Math.round(startsVd1) : null,
			0,
			'',
		);
		if (r.valEnergyZwe) {
			r.valEnergyZwe.className = `sc-val ${totalZweHours !== null && totalZweHours > 0 ? 'orange' : ''}`.trim();
		}
		this._setTileNumber(
			r.valEnergyZwe,
			r.unitEnergyZwe,
			totalZweHours !== null ? Math.round(totalZweHours) : null,
			0,
			'h',
		);
	}
}

if (!customElements.get('luxtronik-status-card')) {
	customElements.define('luxtronik-status-card', LuxtronikStatusCard);
}
