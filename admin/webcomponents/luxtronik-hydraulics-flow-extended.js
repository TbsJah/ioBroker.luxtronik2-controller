/**
 * <luxtronik-hydraulics-flow-extended>
 * Voll konfigurierbares Hydraulik-, Energiefluss- & Heizkreis-Dashboard
 * mit interaktiven Schnellaktionen für Aufheizen (WW), ZIP (Start/Stopp),
 * Heizen (Zwangsheizen) und Kühlen (Automatik/Aus) für `@iobroker/web-components`.
 */
import { LuxtronikBaseCard } from './luxtronik-base.js';

const MODE_META = {
	0: { label: 'Heizen', badgeCls: 'heating', dot: '#f97316' },
	1: { label: 'Warmwasser', badgeCls: 'dhw', dot: '#3b82f6' },
	2: { label: 'Schwimmbad / PV', badgeCls: 'pv', dot: '#eab308' },
	3: { label: 'EVU-Sperre', badgeCls: 'locked', dot: '#94a3b8' },
	4: { label: 'Abtauen', badgeCls: 'defrost', dot: '#38bdf8' },
	5: { label: 'Leerlauf', badgeCls: 'idle', dot: '#64748b' },
	6: { label: '2. Wärmeerzeuger', badgeCls: 'zwe', dot: '#ef4444' },
	7: { label: 'Kühlbetrieb', badgeCls: 'cooling', dot: '#06b6d4' },
};

const CIRCUIT_STATUS_META = {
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

const FOREIGN_SETTING_KEYS = [
	['systemPressure', 'systemPressureDp'],
	['bufferTemp', 'bufferTempDp'],
	['zipTemp', 'zipTempDp'],
	['batterySoc', 'batterySocDp'],
	['meterImport', 'smartMeterImportDp'],
	['meterExport', 'smartMeterExportDp'],
];

const ACTION_PATHS = {
	forceWw: 'Actions.Zwangswarmwasser',
	activateZip: 'Actions.Activate_Zip',
	forceHz: 'Actions.Zwangsheizen',
	coolingMode: 'Information.13_Cooling.cooling_operation_mode',
};

class LuxtronikHydraulicsFlowExtended extends LuxtronikBaseCard {
	static get stateMap() {
		return {
			supplyTemp: 'Information.01_Temperatures.temperature_supply',
			returnTemp: 'Information.01_Temperatures.temperature_return',
			returnTarget: 'Information.01_Temperatures.temperature_target_return',
			spread: 'Information.01_Temperatures.spreizung_vorlauf_ruecklauf',
			outsideTemp: 'Information.01_Temperatures.temperature_outside',
			outsideAvg: 'Information.01_Temperatures.Mitteltemperatur',
			hotGasTemp: 'Information.01_Temperatures.temperature_hot_gas',
			wwTemp: 'Information.01_Temperatures.Wamwassertemperatur_Ist',
			wwTarget: 'Information.01_Temperatures.Wamwassertemperatur_Soll',
			roomTemp: 'Information.01_Temperatures.room_thermostat_temperature',
			roomTarget: 'Information.01_Temperatures.room_thermostat_target',
			hdPressure: 'Information.02_Inputs.HDin_pressure',
			ndPressure: 'Information.02_Inputs.NDin_pressure',
			vd1: 'Information.03_Outputs.VD1out',
			hupOut: 'Information.03_Outputs.HUPout',
			bupOut: 'Information.03_Outputs.BUPout',
			venOut: 'Information.03_Outputs.VENout',
			avOut: 'Information.03_Outputs.AVout',
			zw1Out: 'Information.03_Outputs.ZW1out',
			hupPwm: 'Information.03_Outputs.circulation_pump_pwm',
			zipActive: 'Information.03_Outputs.Virtual_ZIP_Status',
			zipRemaining: 'Information.03_Outputs.Virtual_ZIP_Remaining_Time',
			hoursVd1: 'Information.05_OperatingHours.hours_compressor1',
			hoursHz: 'Information.05_OperatingHours.hours_heating',
			hoursWw: 'Information.05_OperatingHours.hours_warmwater',
			hoursZwe: 'Information.05_OperatingHours.hours_2nd_heat_source1',
			modeCode: 'Information.08_OperatingState.WP_BZ_akt',
			extState: 'Information.08_OperatingState.heatpump_extendet_state_string',
			overrideState: 'Information.08_OperatingState.adapter_override_state',
			opStateCooling: 'Information.08_OperatingState.opStateCoolingString',
			thermalHz: 'Information.09_ThermalEnergy.thermalenergy_heating',
			thermalWw: 'Information.09_ThermalEnergy.thermalenergy_warmwater',
			thermalTotal: 'Information.09_ThermalEnergy.thermalenergy_total',
			energyTotal: 'Information.10_Energy.energy_total',
			hpType: 'Information.12_SystemInfo.heatpump_type',
			pumpFreq: 'Information.12_SystemInfo.pump_frequency',
			heatPower: 'Information.12_SystemInfo.current_heat_output',
			elecPower: 'Information.12_SystemInfo.current_power_consumption',
			flowRate: 'Information.12_SystemInfo.heat_amount_flow_rate',
			deviceTime: 'Information.12_SystemInfo.deviceTime',
			coolingOpMode: 'Information.13_Cooling.cooling_operation_mode',
			coolingStatus: 'Information.13_Cooling.cooling_status',
			coolingRelease: 'Information.13_Cooling.ID_WEB_FreigabKuehl',
			hoursCooling: 'Information.13_Cooling.hours_cooling',
			thermalCooling: 'Information.13_Cooling.thermalenergy_cooling',
			copToday: 'Information.16_Efficiency.Total.cop_total_today',
			copYear: 'Information.16_Efficiency.Total.cop_total_year',
			pvBoost: 'Information.17_PV_Surplus.pv_boost_active',
			pvStatusJson: 'Information.17_PV_Surplus.pv_status_json',
			circuitsSummaryJson: 'Information.18_HeatingCircuits.circuits_summary_json',
			hupVoltage: 'Settings.04_HUP.heating_system_circ_pump_voltage_nominal',
		};
	}

	constructor() {
		super();
		this._foreignSubs = [];
		this._foreignValues = {};
		this._foreignSig = '';
		this._foreignSeq = 0;
		this._hcViewMode = null;
		this._circuitsOpen = null;
		this._feedbackTimer = null;
		this._feedbackText = '';
	}

	set socket(value) {
		if (this.socket !== value) {
			this._unsubscribeForeign();
		}
		super.socket = value;
		if (this._connected) {
			this._resubscribeForeign(true);
		}
	}

	get socket() {
		return super.socket;
	}

	set settings(value) {
		super.settings = value;
		if (this._connected) {
			this._resubscribeForeign(false);
		}
	}

	get settings() {
		return super.settings;
	}

	connectedCallback() {
		super.connectedCallback();
		this._resubscribeForeign(true);
	}

	disconnectedCallback() {
		if (this._feedbackTimer) {
			globalThis.clearTimeout(this._feedbackTimer);
			this._feedbackTimer = null;
		}
		this._unsubscribeForeign();
		super.disconnectedCallback();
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
		for (const [key, settingKey] of FOREIGN_SETTING_KEYS) {
			const oid = String(this._settings?.[settingKey] || '').trim();
			if (oid) {
				pairs.push([key, oid]);
			}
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

		const seq = ++this._foreignSeq;
		for (const [key, oid] of pairs) {
			const handler = (_id, state) => {
				if (!this._connected || seq !== this._foreignSeq) {
					return;
				}
				this._foreignValues[key] = state ? state.val : null;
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
						this._foreignValues[key] = state.val;
						if (this._rendered) {
							this._updateView();
						}
					})
					.catch(() => {});
			}
		}
	}

	_flashFeedback(text) {
		this._feedbackText = text;
		if (this._feedbackTimer) {
			globalThis.clearTimeout(this._feedbackTimer);
		}
		if (this._refs.actionFeedback) {
			this._refs.actionFeedback.textContent = text;
			this._refs.actionFeedback.classList.remove('hidden');
		}
		this._feedbackTimer = globalThis.setTimeout(() => {
			this._feedbackTimer = null;
			this._feedbackText = '';
			if (this._refs.actionFeedback) {
				this._refs.actionFeedback.textContent = '';
				this._refs.actionFeedback.classList.add('hidden');
			}
		}, 2600);
	}

	_handleActionDhw() {
		if (this._editMode || this._settings?.enableActionDhw === false) {
			return;
		}
		this._writeState(ACTION_PATHS.forceWw, true);
		this._flashFeedback('1× Warmwasser angefordert');
	}

	_handleActionZip() {
		if (this._editMode || this._settings?.enableActionZip === false) {
			return;
		}
		const zipOn = this._toBool(this._values.zipActive);
		const nextVal = !zipOn;
		this._writeState(ACTION_PATHS.activateZip, nextVal);
		this._flashFeedback(nextVal ? 'ZIP gestartet' : 'ZIP gestoppt');
	}

	_handleActionHeat() {
		if (this._editMode || this._settings?.enableActionHeat === false) {
			return;
		}
		this._writeState(ACTION_PATHS.forceHz, true);
		this._flashFeedback('1× Zwangsheizen angefordert');
	}

	_handleActionCool() {
		if (this._editMode || this._settings?.enableActionCool === false) {
			return;
		}
		const currentMode = this._toNum(this._values.coolingOpMode);
		const nextMode = currentMode === 1 ? 0 : 1;
		this._writeState(ACTION_PATHS.coolingMode, nextMode);
		this._flashFeedback(nextMode === 1 ? 'Kühlen → Automatik' : 'Kühlen → Aus');
	}

	_isCoolingVisible() {
		const opt = this._settings?.showCooling || 'auto';
		if (opt === 'always') {
			return true;
		}
		if (opt === 'never') {
			return false;
		}
		const v = this._values;
		return (
			this._toNum(v.modeCode) === 7 ||
			this._toNum(v.coolingOpMode) !== null ||
			(this._toNum(v.coolingStatus) !== null && this._toNum(v.coolingStatus) > 0) ||
			(this._toNum(v.hoursCooling) !== null && this._toNum(v.hoursCooling) > 0) ||
			(this._toNum(v.thermalCooling) !== null && this._toNum(v.thermalCooling) > 0)
		);
	}

	_fmtW(watts) {
		const n = this._toNum(watts);
		if (n === null) {
			return '–';
		}
		if (Math.abs(n) >= 1000) {
			return `${Math.round(n)} W (${(n / 1000).toFixed(2).replace('.', ',')} kW)`;
		}
		return `${Math.round(n)} W`;
	}

	_fmtShortW(watts, signed = false) {
		const n = this._toNum(watts);
		if (n === null) {
			return '–';
		}
		const sign = signed && n > 0 ? '+' : '';
		return `${sign}${Math.round(n).toLocaleString('de-DE')} W`;
	}

	_fmtDe(val, digits = 1, unit = '') {
		const n = this._toNum(val);
		if (n === null) {
			return '–';
		}
		const txt = n.toLocaleString('de-DE', {
			minimumFractionDigits: digits,
			maximumFractionDigits: digits,
		});
		return unit ? `${txt} ${unit}` : txt;
	}

	_renderBase() {
		const tpl = document.createElement('template');
		tpl.innerHTML = `
			<style>
				:host {
					--c-supply: #f97316;
					--c-return: #3b82f6;
					--c-defrost: #38bdf8;
					--c-cooling: #06b6d4;
					--c-zip: #a855f7;
					--c-ok: #22c55e;
					--c-warn: #f59e0b;
					--c-hot: #ef4444;
					--flow-speed: 1.4s;
					--fan-speed: 2.2s;

					--bg-card: #182130;
					--bg-panel: #1f2a3d;
					--bg-sub: rgba(15, 23, 42, 0.48);
					--border: rgba(148, 163, 184, 0.22);
					--pipe-track: rgba(148, 163, 184, 0.2);
					--text-main: #f1f5f9;
					--text-muted: #94a3b8;

					display: block;
					width: 100%;
					height: 100%;
					box-sizing: border-box;
					font-family: inherit;
					color: var(--text-main);
				}

				:host([data-style="transparent"]) {
					--bg-card: transparent;
					--bg-panel: rgba(127, 127, 127, 0.11);
					--bg-sub: rgba(127, 127, 127, 0.08);
					--border: rgba(127, 127, 127, 0.24);
					--pipe-track: rgba(127, 127, 127, 0.22);
					--text-main: inherit;
					--text-muted: rgba(148, 163, 184, 0.88);
				}

				:host([data-style="carbon"]) {
					--bg-card: #0f131a;
					--bg-panel: #161b24;
					--bg-sub: #1c2330;
					--border: rgba(255, 255, 255, 0.11);
					--pipe-track: rgba(255, 255, 255, 0.14);
					--text-main: #f8fafc;
					--text-muted: #94a3b8;
				}

				.card {
					width: 100%;
					height: 100%;
					box-sizing: border-box;
					background: var(--bg-card);
					border: 1px solid var(--border);
					border-radius: 14px;
					padding: 12px 14px;
					display: flex;
					flex-direction: column;
					gap: 10px;
					overflow: auto;
					color: var(--text-main);
				}

				.header {
					display: flex;
					justify-content: space-between;
					align-items: center;
					gap: 10px;
					flex-wrap: wrap;
				}

				.head-left {
					display: flex;
					align-items: center;
					gap: 12px;
					flex-wrap: wrap;
				}

				.title {
					font-size: 0.98rem;
					font-weight: 700;
					letter-spacing: 0.01em;
				}

				.legend-inline {
					display: inline-flex;
					align-items: center;
					gap: 10px;
					font-size: 0.72rem;
					color: var(--text-muted);
				}

				.leg-item {
					display: inline-flex;
					align-items: center;
					gap: 5px;
				}

				.leg-bar {
					width: 16px;
					height: 3px;
					border-radius: 99px;
					display: inline-block;
				}

				.head-right {
					display: flex;
					align-items: center;
					gap: 6px;
					flex-wrap: wrap;
				}

				.pill {
					display: inline-flex;
					align-items: center;
					gap: 6px;
					padding: 3px 10px;
					border-radius: 999px;
					font-size: 0.73rem;
					font-weight: 700;
					border: 1px solid var(--border);
					background: var(--bg-panel);
					font-variant-numeric: tabular-nums;
				}

				.pill .dot {
					width: 7px;
					height: 7px;
					border-radius: 50%;
					background: currentColor;
				}

				.pill.heating { color: #fb923c; border-color: rgba(249, 115, 22, 0.45); background: rgba(249, 115, 22, 0.14); }
				.pill.dhw { color: #60a5fa; border-color: rgba(59, 130, 246, 0.45); background: rgba(59, 130, 246, 0.14); }
				.pill.defrost { color: #38bdf8; border-color: rgba(56, 189, 248, 0.5); background: rgba(56, 189, 248, 0.15); }
				.pill.cooling { color: #22d3ee; border-color: rgba(6, 182, 212, 0.5); background: rgba(6, 182, 212, 0.15); }
				.pill.pv { color: #facc15; border-color: rgba(234, 179, 8, 0.5); background: rgba(234, 179, 8, 0.14); }
				.pill.zwe { color: #f87171; border-color: rgba(239, 68, 68, 0.5); background: rgba(239, 68, 68, 0.15); }
				.pill.idle, .pill.locked { color: var(--text-muted); }

				.pill.override {
					color: #fbbf24;
					border-color: rgba(245, 158, 11, 0.4);
					background: rgba(245, 158, 11, 0.12);
					font-weight: 600;
				}

				.meta-ts {
					font-size: 0.7rem;
					color: var(--text-muted);
					font-variant-numeric: tabular-nums;
				}

				/* Schnellaktions-Leiste */
				.action-bar {
					display: flex;
					align-items: center;
					justify-content: space-between;
					gap: 8px;
					flex-wrap: wrap;
					padding: 6px 8px;
					background: var(--bg-sub);
					border: 1px solid var(--border);
					border-radius: 10px;
				}

				.action-buttons {
					display: flex;
					align-items: center;
					gap: 6px;
					flex-wrap: wrap;
				}

				.act-btn {
					display: inline-flex;
					align-items: center;
					gap: 6px;
					padding: 5px 11px;
					border-radius: 8px;
					border: 1px solid var(--border);
					background: var(--bg-panel);
					color: var(--text-main);
					font-family: inherit;
					font-size: 0.74rem;
					font-weight: 600;
					cursor: pointer;
					transition: transform 0.1s ease, border-color 0.18s ease, background 0.18s ease;
					font-variant-numeric: tabular-nums;
				}

				.act-btn:hover {
					border-color: rgba(148, 163, 184, 0.55);
				}

				.act-btn:active {
					transform: scale(0.97);
				}

				.act-btn.dhw:hover,
				.act-btn.dhw.active {
					border-color: rgba(59, 130, 246, 0.65);
					background: rgba(59, 130, 246, 0.2);
					color: #93c5fd;
				}

				.act-btn.zip:hover,
				.act-btn.zip.active {
					border-color: rgba(168, 85, 247, 0.65);
					background: rgba(168, 85, 247, 0.22);
					color: #d8b4fe;
				}

				.act-btn.heat:hover,
				.act-btn.heat.active {
					border-color: rgba(249, 115, 22, 0.65);
					background: rgba(249, 115, 22, 0.2);
					color: #fdba74;
				}

				.act-btn.cool:hover,
				.act-btn.cool.active {
					border-color: rgba(6, 182, 212, 0.65);
					background: rgba(6, 182, 212, 0.2);
					color: #67e8f9;
				}

				.act-btn.cool.running {
					border-color: #06b6d4;
					background: rgba(6, 182, 212, 0.3);
					color: #cffafe;
					box-shadow: 0 0 10px rgba(6, 182, 212, 0.25);
				}

				.act-sub {
					font-size: 0.68rem;
					opacity: 0.82;
					font-weight: 500;
				}

				.action-feedback {
					font-size: 0.72rem;
					font-weight: 600;
					color: #22c55e;
					padding: 2px 8px;
					border-radius: 6px;
					background: rgba(34, 197, 94, 0.14);
					border: 1px solid rgba(34, 197, 94, 0.35);
				}

				.hidden {
					display: none !important;
				}

				/* SVG Stage */
				.stage {
					width: 100%;
					flex: 1;
					min-height: 310px;
					display: flex;
					align-items: center;
					justify-content: center;
				}

				svg.flow-svg {
					width: 100%;
					height: auto;
					max-height: 520px;
					display: block;
					overflow: visible;
				}

				.box-panel {
					fill: var(--bg-panel);
					stroke: var(--border);
					stroke-width: 1.4;
				}

				.box-sub {
					fill: var(--bg-sub);
					stroke: var(--border);
					stroke-width: 1;
				}

				.svg-title {
					fill: var(--text-main);
					font-size: 13.5px;
					font-weight: 700;
				}

				.svg-sub {
					fill: var(--text-muted);
					font-size: 10.5px;
					font-weight: 500;
				}

				.svg-val {
					fill: var(--text-main);
					font-size: 13px;
					font-weight: 700;
					font-variant-numeric: tabular-nums;
				}

				.svg-val-lg {
					fill: var(--text-main);
					font-size: 17px;
					font-weight: 700;
					font-variant-numeric: tabular-nums;
				}

				.svg-mini {
					fill: var(--text-muted);
					font-size: 9.8px;
					font-variant-numeric: tabular-nums;
				}

				.pipe-bg {
					fill: none;
					stroke: var(--pipe-track);
					stroke-width: 9;
					stroke-linecap: round;
					stroke-linejoin: round;
				}

				.pipe-flow {
					fill: none;
					stroke-width: 4.4;
					stroke-linecap: round;
					stroke-linejoin: round;
					stroke-dasharray: 8 7;
					opacity: 0.14;
					transition: opacity 0.25s ease, stroke 0.25s ease;
				}

				.pipe-flow.supply { stroke: var(--c-supply); }
				.pipe-flow.return { stroke: var(--c-return); }
				.pipe-flow.zip { stroke: var(--c-zip); }

				.pipe-flow.active {
					opacity: 1;
					animation: luxFlowFwd var(--flow-speed) linear infinite;
				}

				.pipe-flow.active.reverse {
					animation: luxFlowRev var(--flow-speed) linear infinite;
				}

				.pipe-flow.defrost { stroke: var(--c-defrost) !important; }
				.pipe-flow.cooling { stroke: var(--c-cooling) !important; }

				:host([data-animate="false"]) .pipe-flow.active,
				:host([data-animate="false"]) .spin-active {
					animation: none !important;
				}

				.fan-blades {
					transform-box: fill-box;
					transform-origin: center;
				}

				.pump-rotor {
					transform-box: fill-box;
					transform-origin: center;
				}

				.spin-active {
					animation: luxSpin var(--fan-speed) linear infinite;
				}

				.spin-pump.spin-active {
					animation-duration: 1.8s;
				}

				.svg-clickable {
					cursor: pointer;
				}

				.svg-clickable:hover .hover-ring {
					stroke-opacity: 0.95;
					filter: brightness(1.12);
				}

				@keyframes luxFlowFwd {
					from { stroke-dashoffset: 30; }
					to { stroke-dashoffset: 0; }
				}

				@keyframes luxFlowRev {
					from { stroke-dashoffset: 0; }
					to { stroke-dashoffset: 30; }
				}

				@keyframes luxSpin {
					from { transform: rotate(0deg); }
					to { transform: rotate(360deg); }
				}

				/* Heizkreise Detail-Leiste */
				.hc-section {
					border-top: 1px solid var(--border);
					padding-top: 8px;
					display: flex;
					flex-direction: column;
					gap: 8px;
				}

				.hc-bar {
					display: flex;
					justify-content: space-between;
					align-items: center;
					gap: 8px;
					flex-wrap: wrap;
				}

				.hc-toggle {
					display: inline-flex;
					align-items: center;
					gap: 7px;
					background: transparent;
					border: none;
					padding: 2px 4px;
					color: var(--text-main);
					font-family: inherit;
					font-size: 0.8rem;
					font-weight: 700;
					cursor: pointer;
				}

				.hc-summary-txt {
					font-size: 0.72rem;
					font-weight: 500;
					color: var(--text-muted);
					font-variant-numeric: tabular-nums;
				}

				.hc-controls {
					display: inline-flex;
					gap: 4px;
				}

				.chip-btn {
					background: var(--bg-panel);
					color: var(--text-muted);
					border: 1px solid var(--border);
					border-radius: 6px;
					padding: 3px 8px;
					font-size: 0.7rem;
					font-weight: 600;
					cursor: pointer;
				}

				.chip-btn.active {
					color: #ffffff;
					background: #2563eb;
					border-color: #2563eb;
				}

				.hc-grid {
					display: grid;
					grid-template-columns: repeat(auto-fill, minmax(205px, 1fr));
					gap: 7px;
				}

				.hc-item {
					background: var(--bg-panel);
					border: 1px solid var(--border);
					border-left-width: 3px;
					border-radius: 9px;
					padding: 7px 9px;
					display: flex;
					flex-direction: column;
					gap: 4px;
					font-size: 0.72rem;
					font-variant-numeric: tabular-nums;
				}

				.hc-item.ok { border-left-color: var(--c-ok); }
				.hc-item.hot { border-left-color: var(--c-hot); }
				.hc-item.cold { border-left-color: var(--c-return); }
				.hc-item.warn { border-left-color: var(--c-warn); }

				.hc-item-top {
					display: flex;
					justify-content: space-between;
					align-items: center;
					gap: 6px;
				}

				.hc-item-name {
					font-weight: 700;
					font-size: 0.77rem;
					white-space: nowrap;
					overflow: hidden;
					text-overflow: ellipsis;
				}

				.hc-badge {
					padding: 1px 6px;
					border-radius: 999px;
					font-size: 0.65rem;
					font-weight: 700;
					background: var(--bg-sub);
					border: 1px solid var(--border);
					white-space: nowrap;
				}

				.hc-badge.ok { color: var(--c-ok); border-color: rgba(34, 197, 94, 0.4); }
				.hc-badge.hot { color: var(--c-hot); border-color: rgba(239, 68, 68, 0.4); }
				.hc-badge.cold { color: #60a5fa; border-color: rgba(59, 130, 246, 0.45); }
				.hc-badge.warn { color: var(--c-warn); border-color: rgba(245, 158, 11, 0.45); }

				.hc-metrics {
					display: flex;
					justify-content: space-between;
					color: var(--text-muted);
					font-size: 0.7rem;
				}

				.hc-dev-track {
					position: relative;
					height: 6px;
					border-radius: 999px;
					background: rgba(127, 127, 127, 0.22);
					overflow: hidden;
				}

				.hc-dev-mid {
					position: absolute;
					left: 50%;
					top: 0;
					bottom: 0;
					width: 1.5px;
					background: rgba(255, 255, 255, 0.45);
				}

				.hc-dev-fill {
					position: absolute;
					top: 0;
					bottom: 0;
					border-radius: 999px;
				}

				/* Energie- & PV-Fußleiste */
				.energy-footer {
					border-top: 1px solid var(--border);
					padding-top: 9px;
					display: grid;
					grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
					gap: 8px;
				}

				.e-card {
					background: var(--bg-panel);
					border: 1px solid var(--border);
					border-radius: 10px;
					padding: 8px 11px;
					display: flex;
					flex-direction: column;
					gap: 3px;
					font-size: 0.74rem;
					font-variant-numeric: tabular-nums;
				}

				.e-title {
					font-size: 0.68rem;
					font-weight: 700;
					text-transform: uppercase;
					letter-spacing: 0.05em;
					color: var(--text-muted);
					margin-bottom: 2px;
					display: flex;
					justify-content: space-between;
					align-items: center;
				}

				.e-row {
					display: flex;
					justify-content: space-between;
					align-items: baseline;
					gap: 8px;
				}

				.e-lbl { color: var(--text-muted); }
				.e-val { font-weight: 700; }
				.e-val.amber { color: #fbbf24; }
				.e-val.green { color: #22c55e; }
				.e-val.blue { color: #60a5fa; }
				.e-val.cyan { color: #22d3ee; }
				.e-val.red { color: #f87171; }
				.e-val.orange { color: #fb923c; }
			</style>

			<div class="card">
				<!-- Kopfleiste -->
				<div class="header" data-ref="header">
					<div class="head-left">
						<span class="title" data-ref="title">Wärmepumpe · Hydraulik & Energiefluss</span>
						<div class="legend-inline">
							<span class="leg-item"><span class="leg-bar" style="background:var(--c-supply)"></span>Vorlauf</span>
							<span class="leg-item"><span class="leg-bar" style="background:var(--c-return)"></span>Rücklauf</span>
							<span class="leg-item" data-ref="legZipWrap"><span class="leg-bar" style="background:var(--c-zip)"></span>ZIP</span>
							<span class="leg-item hidden" data-ref="legCoolWrap"><span class="leg-bar" style="background:var(--c-cooling)"></span>Kühlen</span>
						</div>
					</div>
					<div class="head-right">
						<span class="pill pv hidden" data-ref="pvBoostPill">⚡ PV-Boost</span>
						<span class="pill override hidden" data-ref="overridePill">–</span>
						<span class="pill idle" data-ref="modePill"><span class="dot"></span><span data-ref="modeLabel">Leerlauf</span></span>
						<span class="meta-ts" data-ref="deviceTime"></span>
					</div>
				</div>

				<!-- Interaktive Schnellaktions-Leiste: Aufheizen, ZIP, Heizen, Kühlen -->
				<div class="action-bar" data-ref="actionBar">
					<div class="action-buttons">
						<button class="act-btn dhw" type="button" data-ref="btnActionDhw" title="Einmalige Warmwasserbereitung starten (Actions.Zwangswarmwasser)">
							<span>💧</span>
							<span data-ref="lblActionDhw">1× Aufheizen</span>
							<span class="act-sub" data-ref="subActionDhw"></span>
						</button>

						<button class="act-btn zip" type="button" data-ref="btnActionZip" title="Zirkulationspumpe starten oder laufenden Zyklus stoppen (Actions.Activate_Zip)">
							<span>🔄</span>
							<span data-ref="lblActionZip">ZIP Start</span>
							<span class="act-sub" data-ref="subActionZip"></span>
						</button>

						<button class="act-btn heat" type="button" data-ref="btnActionHeat" title="Einmaligen Heiztakt anstoßen (Actions.Zwangsheizen)">
							<span>🔥</span>
							<span data-ref="lblActionHeat">1× Heizen</span>
							<span class="act-sub" data-ref="subActionHeat"></span>
						</button>

						<button class="act-btn cool hidden" type="button" data-ref="btnActionCool" title="Kühlbetrieb umschalten: Automatik / Aus (cooling_operation_mode)">
							<span>❄️</span>
							<span data-ref="lblActionCool">Kühlen</span>
							<span class="act-sub" data-ref="subActionCool">Aus</span>
						</button>
					</div>
					<span class="action-feedback hidden" data-ref="actionFeedback"></span>
				</div>

				<!-- Hydraulik-SVG -->
				<div class="stage">
					<svg class="flow-svg" viewBox="0 0 960 510" preserveAspectRatio="xMidYMid meet">
						<defs>
							<linearGradient id="luxTankWarm" x1="0" y1="0" x2="0" y2="1">
								<stop offset="0%" stop-color="#f97316" stop-opacity="0.88" />
								<stop offset="52%" stop-color="#64748b" stop-opacity="0.52" />
								<stop offset="100%" stop-color="#2563eb" stop-opacity="0.85" />
							</linearGradient>
							<linearGradient id="luxTankCool" x1="0" y1="0" x2="0" y2="1">
								<stop offset="0%" stop-color="#06b6d4" stop-opacity="0.88" />
								<stop offset="100%" stop-color="#1d4ed8" stop-opacity="0.82" />
							</linearGradient>
							<linearGradient id="luxDhwFill" x1="0" y1="1" x2="0" y2="0">
								<stop offset="0%" stop-color="#2563eb" />
								<stop offset="58%" stop-color="#f97316" />
								<stop offset="100%" stop-color="#ef4444" />
							</linearGradient>
							<linearGradient id="luxCoilGrad" x1="0" y1="0" x2="1" y2="0">
								<stop offset="0%" stop-color="#fb923c" />
								<stop offset="100%" stop-color="#60a5fa" />
							</linearGradient>
							<linearGradient id="luxCoilGradCool" x1="0" y1="0" x2="1" y2="0">
								<stop offset="0%" stop-color="#22d3ee" />
								<stop offset="100%" stop-color="#2563eb" />
							</linearGradient>
							<linearGradient id="luxRadGrad" x1="0" y1="0" x2="0" y2="1">
								<stop offset="0%" stop-color="#fb923c" />
								<stop offset="100%" stop-color="#3b82f6" />
							</linearGradient>
							<linearGradient id="luxRadGradCool" x1="0" y1="0" x2="0" y2="1">
								<stop offset="0%" stop-color="#22d3ee" />
								<stop offset="100%" stop-color="#1d4ed8" />
							</linearGradient>
							<clipPath id="luxDhwClip">
								<rect x="744" y="64" width="112" height="170" rx="26" />
							</clipPath>
						</defs>

						<!-- ==================== ROHRLEITUNGEN: WP <-> HYDRAULIK ==================== -->
						<g>
							<path class="pipe-bg" d="M 244 148 L 418 148 L 418 186 L 444 186" />
							<path class="pipe-flow supply" data-ref="pipeMainSupply" d="M 244 148 L 418 148 L 418 186 L 444 186" />

							<path class="pipe-bg" d="M 444 260 L 346 260 L 346 364 L 244 364" />
							<path class="pipe-flow return" data-ref="pipeMainReturn" d="M 444 260 L 346 260 L 346 364 L 244 364" />
						</g>

						<!-- ==================== ROHRLEITUNGEN: HYDRAULIK <-> WARMWASSER ==================== -->
						<g data-ref="dhwPipesGroup">
							<path class="pipe-bg" d="M 490 186 L 744 186" />
							<path class="pipe-flow supply" data-ref="pipeDhwSupply" d="M 490 186 L 744 186" />

							<path class="pipe-bg" d="M 744 218 L 598 218 L 598 260 L 490 260" />
							<path class="pipe-flow return" data-ref="pipeDhwReturn" d="M 744 218 L 598 218 L 598 260 L 490 260" />
						</g>

						<!-- ==================== ROHRLEITUNGEN: HYDRAULIK <-> HEIZKREISE (MIT PUFFER) ==================== -->
						<g data-ref="pipesWithBuffer">
							<path class="pipe-bg" d="M 467 206 L 467 294 L 424 294 L 424 314" />
							<path class="pipe-flow supply" data-ref="pipeBufIn" d="M 467 206 L 467 294 L 424 294 L 424 314" />

							<path class="pipe-bg" d="M 498 342 L 548 342 L 548 456 L 632 456 L 632 424" />
							<path class="pipe-flow supply" data-ref="pipeBufHc1Sup" d="M 498 342 L 548 342 L 548 456 L 632 456 L 632 424" />

							<path class="pipe-bg" data-ref="pipeBufHc2SupBg" d="M 632 456 L 818 456 L 818 424" />
							<path class="pipe-flow supply" data-ref="pipeBufHc2Sup" d="M 632 456 L 818 456 L 818 424" />

							<path class="pipe-bg" d="M 728 424 L 728 482 L 522 482 L 522 430 L 498 430" />
							<path class="pipe-flow return" data-ref="pipeBufHc1Ret" d="M 728 424 L 728 482 L 522 482 L 522 430 L 498 430" />

							<path class="pipe-bg" data-ref="pipeBufHc2RetBg" d="M 906 424 L 906 482 L 728 482" />
							<path class="pipe-flow return" data-ref="pipeBufHc2Ret" d="M 906 424 L 906 482 L 728 482" />

							<path class="pipe-bg" d="M 382 430 L 346 430 L 346 364" />
							<path class="pipe-flow return" data-ref="pipeBufOut" d="M 382 430 L 346 430 L 346 364" />
						</g>

						<!-- ==================== ROHRLEITUNGEN: HYDRAULIK <-> HEIZKREISE (OHNE PUFFER) ==================== -->
						<g class="hidden" data-ref="pipesNoBuffer">
							<path class="pipe-bg" d="M 467 206 L 467 456 L 632 456 L 632 424" />
							<path class="pipe-flow supply" data-ref="pipeDirHc1Sup" d="M 467 206 L 467 456 L 632 456 L 632 424" />

							<path class="pipe-bg" data-ref="pipeDirHc2SupBg" d="M 632 456 L 818 456 L 818 424" />
							<path class="pipe-flow supply" data-ref="pipeDirHc2Sup" d="M 632 456 L 818 456 L 818 424" />

							<path class="pipe-bg" d="M 728 424 L 728 482 L 346 482 L 346 364" />
							<path class="pipe-flow return" data-ref="pipeDirHc1Ret" d="M 728 424 L 728 482 L 346 482 L 346 364" />

							<path class="pipe-bg" data-ref="pipeDirHc2RetBg" d="M 906 424 L 906 482 L 728 482" />
							<path class="pipe-flow return" data-ref="pipeDirHc2Ret" d="M 906 424 L 906 482 L 728 482" />
						</g>

						<!-- ==================== ROHRLEITUNG: ZIRKULATION (ZIP) ==================== -->
						<g data-ref="zipLoopGroup">
							<path class="pipe-bg" d="M 856 102 L 916 102 L 916 204 L 856 204" />
							<path class="pipe-flow zip" data-ref="pipeZipLoop" d="M 856 102 L 916 102 L 916 204 L 856 204" />

							<!-- Klickbare ZIP-Pumpe (Start / Stopp) -->
							<g class="svg-clickable" data-ref="zipTrigger">
								<title>Klicken: Zirkulationspumpe (ZIP) starten oder stoppen</title>
								<circle class="hover-ring" cx="916" cy="153" r="20" fill="var(--bg-panel)" stroke="var(--border)" stroke-width="1.8" data-ref="zipBtnCircle" />
								<g class="pump-rotor spin-pump" data-ref="zipRotor">
									<polygon points="916,143 925,159 907,159" fill="#94a3b8" data-ref="zipIconPoly" />
								</g>
								<text x="916" y="188" text-anchor="middle" class="svg-mini" font-weight="700" data-ref="zipStateLabel">ZIP Aus</text>
								<text x="916" y="201" text-anchor="middle" class="svg-mini" data-ref="zipExtraLabel"></text>
							</g>
						</g>

						<!-- ==================== BOX 1: AUSSENEINHEIT / WÄRMEPUMPE ==================== -->
						<g>
							<text x="130" y="24" text-anchor="middle" class="svg-title" data-ref="wpHeading">Wärmepumpe</text>
							<text x="130" y="40" text-anchor="middle" class="svg-sub" data-ref="wpModel">Luxtronik</text>

							<rect class="box-panel" x="16" y="50" width="228" height="436" rx="14" />

							<rect class="box-sub" x="34" y="62" width="192" height="32" rx="8" />
							<text x="130" y="76" text-anchor="middle" class="svg-val" style="font-size:12px" data-ref="outsideMain">Außen: –</text>
							<text x="130" y="89" text-anchor="middle" class="svg-mini" data-ref="outsideAvg">Ø 24 h: –</text>

							<!-- Ventilator -->
							<circle cx="130" cy="154" r="46" fill="var(--bg-sub)" stroke="var(--border)" stroke-width="2" data-ref="fanRing" />
							<g class="fan-blades" data-ref="fanBlades">
								<ellipse cx="130" cy="130" rx="9" ry="20" fill="#64748b" opacity="0.9" data-ref="blade1" />
								<ellipse cx="154" cy="154" rx="20" ry="9" fill="#64748b" opacity="0.9" data-ref="blade2" />
								<ellipse cx="130" cy="178" rx="9" ry="20" fill="#64748b" opacity="0.9" data-ref="blade3" />
								<ellipse cx="106" cy="154" rx="20" ry="9" fill="#64748b" opacity="0.9" data-ref="blade4" />
							</g>
							<circle cx="130" cy="154" r="10" fill="var(--bg-panel)" stroke="var(--border)" stroke-width="2" />

							<!-- Leistungs-Box -->
							<rect class="box-sub" x="28" y="214" width="204" height="58" rx="9" stroke="#f97316" stroke-opacity="0.45" data-ref="wpPowerRect" />
							<text x="130" y="229" text-anchor="middle" class="svg-mini" font-weight="700" letter-spacing="0.5">AKTUELLE LEISTUNG</text>
							<text x="130" y="246" text-anchor="middle" class="svg-val" style="font-size:11.6px; fill:#fb923c" data-ref="wpThermalPower">Thermisch: –</text>
							<text x="130" y="263" text-anchor="middle" class="svg-val" style="font-size:11.6px; fill:#facc15" data-ref="wpElecPower">Elektrisch: –</text>

							<!-- Detail-Telemetrie-Block -->
							<g data-ref="wpTelemetryGroup">
								<rect class="box-sub" x="28" y="282" width="98" height="28" rx="7" />
								<text x="77" y="300" text-anchor="middle" class="svg-mini" font-weight="700" data-ref="wpFreq">VD: –</text>

								<rect class="box-sub" x="134" y="282" width="98" height="28" rx="7" />
								<text x="183" y="300" text-anchor="middle" class="svg-mini" font-weight="700" style="fill:#fb923c" data-ref="wpHotGas">HG: –</text>

								<rect class="box-sub" x="28" y="317" width="98" height="28" rx="7" />
								<text x="77" y="335" text-anchor="middle" class="svg-mini" font-weight="700" data-ref="wpHd">HD: –</text>

								<rect class="box-sub" x="134" y="317" width="98" height="28" rx="7" />
								<text x="183" y="335" text-anchor="middle" class="svg-mini" font-weight="700" data-ref="wpNd">ND: –</text>

								<rect class="box-sub" x="28" y="354" width="204" height="32" rx="8" stroke="#22c55e" stroke-opacity="0.45" />
								<text x="130" y="374" text-anchor="middle" class="svg-val" style="font-size:12px; fill:#22c55e" data-ref="wpCopLine">COP Live: – · JAZ: –</text>

								<rect class="box-sub" x="28" y="396" width="204" height="44" rx="8" />
								<text x="130" y="414" text-anchor="middle" class="svg-mini" data-ref="wpRuntimeLine1">Laufzeit VD: –</text>
								<text x="130" y="430" text-anchor="middle" class="svg-mini" data-ref="wpRuntimeLine2">HZ: – · WW: –</text>
							</g>

							<text x="130" y="468" text-anchor="middle" class="svg-mini" data-ref="wpExtState">Standby</text>
						</g>

						<!-- ==================== MESS-PILLS AUF VORLAUF / RÜCKLAUF ==================== -->
						<g>
							<rect class="box-panel" x="262" y="96" width="110" height="34" rx="8" stroke="var(--c-supply)" stroke-opacity="0.7" data-ref="supplyPillRect" />
							<text x="317" y="111" text-anchor="middle" class="svg-mini" style="fill:var(--c-supply)" font-weight="700" data-ref="supplyPillLbl">Vorlauf (TVL)</text>
							<text x="317" y="125" text-anchor="middle" class="svg-val" style="font-size:12.5px" data-ref="valSupply">–</text>

							<rect class="box-panel" x="272" y="164" width="90" height="24" rx="7" />
							<text x="317" y="180" text-anchor="middle" class="svg-mini" font-weight="700" data-ref="valFlow">– l/h</text>

							<rect class="box-sub" x="260" y="218" width="104" height="30" rx="8" />
							<text x="312" y="237" text-anchor="middle" class="svg-val" style="font-size:11.5px" data-ref="valSpread">ΔT: –</text>

							<rect class="box-panel" x="258" y="382" width="112" height="44" rx="8" stroke="var(--c-return)" stroke-opacity="0.7" />
							<text x="314" y="396" text-anchor="middle" class="svg-mini" style="fill:var(--c-return)" font-weight="700">Rücklauf (TRL)</text>
							<text x="314" y="410" text-anchor="middle" class="svg-val" style="font-size:12.5px" data-ref="valReturn">–</text>
							<text x="314" y="422" text-anchor="middle" class="svg-mini" data-ref="valReturnTarget">Soll: –</text>
						</g>

						<!-- ==================== BOX 2: HYDRAULIKSTATION, ZWE, KÜHLEN & 3-WEGE ==================== -->
						<g>
							<text x="467" y="24" text-anchor="middle" class="svg-title">Hydraulikstation</text>
							<text x="467" y="40" text-anchor="middle" class="svg-sub" data-ref="hydSubHeader">Steuerung & Pumpen</text>

							<rect class="box-panel" x="378" y="50" width="178" height="226" rx="14" />

							<!-- Heizstab (ZWE) & Abtau-Info -->
							<g data-ref="zweBoxGroup">
								<rect class="box-sub" x="390" y="60" width="154" height="42" rx="8" data-ref="zweRect" />
								<text x="467" y="77" text-anchor="middle" class="svg-val" style="font-size:11px" data-ref="zweStatus">Heizstab (ZWE): Aus</text>
								<text x="467" y="94" text-anchor="middle" class="svg-mini" data-ref="zweSub">LZ: – · Abtauen: Aus</text>
							</g>

							<!-- Kühl-Status & Klick-Umschalter (sichtbar wenn Kühlung aktiv/konfiguriert) -->
							<g class="svg-clickable hidden" data-ref="coolSvgGroup">
								<title>Klicken: Kühlbetrieb umschalten (Automatik / Aus)</title>
								<rect class="box-sub hover-ring" x="390" y="107" width="154" height="32" rx="8" data-ref="coolSvgRect" />
								<text x="467" y="121" text-anchor="middle" class="svg-mini" font-weight="700" style="fill:#67e8f9" data-ref="coolSvgTitle">❄️ Kühlen: Aus</text>
								<text x="467" y="133" text-anchor="middle" class="svg-mini" data-ref="coolSvgSub">–</text>
							</g>

							<!-- 3-Wege-Ventil -->
							<g transform="translate(467, 186)">
								<circle cx="0" cy="0" r="24" fill="var(--bg-sub)" stroke="var(--border)" stroke-width="1.4" />
								<polygon points="-16,-9 -16,9 0,0" fill="#64748b" data-ref="valveLeft" />
								<polygon points="16,-9 16,9 0,0" fill="#64748b" data-ref="valveRight" />
								<polygon points="-9,16 9,16 0,0" fill="#64748b" data-ref="valveBottom" />
								<circle cx="0" cy="0" r="3.5" fill="var(--text-main)" />
							</g>
							<text x="467" y="156" text-anchor="middle" class="svg-mini" font-weight="700" data-ref="valveLabel">3-Wege-Ventil</text>

							<!-- HUP Umwälzpumpe -->
							<g transform="translate(467, 260)">
								<circle cx="0" cy="0" r="18" fill="var(--bg-panel)" stroke="var(--border)" stroke-width="1.6" data-ref="hupCircle" />
								<g class="pump-rotor spin-pump" data-ref="hupRotor">
									<polygon points="-8,0 6,-8 6,8" fill="#64748b" data-ref="hupPoly" />
								</g>
							</g>
							<text x="519" y="256" text-anchor="start" class="svg-mini" font-weight="700">HUP</text>
							<text x="519" y="269" text-anchor="start" class="svg-mini" data-ref="hupVal">–</text>
						</g>

						<!-- ==================== BOX 3: PUFFERSPEICHER (OPTIONAL) ==================== -->
						<g data-ref="bufferGroup">
							<rect x="382" y="314" width="116" height="146" rx="26" fill="url(#luxTankWarm)" stroke="var(--border)" stroke-width="1.8" data-ref="bufferTankRect" />
							<text x="440" y="378" text-anchor="middle" class="svg-title" style="fill:#ffffff; text-shadow:0 1px 3px rgba(0,0,0,0.6)" data-ref="bufferTitle">Puffer</text>
							<text x="440" y="398" text-anchor="middle" class="svg-val" style="fill:#ffffff; font-size:13.5px; text-shadow:0 1px 3px rgba(0,0,0,0.6)" data-ref="bufferTempVal">–</text>
							<text x="440" y="415" text-anchor="middle" class="svg-mini" style="fill:#e2e8f0" data-ref="bufferSubVal"></text>
						</g>

						<!-- ==================== BOX 4: WARMWASSERSPEICHER (KLICKBAR: 1× AUFHEIZEN) ==================== -->
						<g data-ref="dhwGroup">
							<text x="800" y="46" text-anchor="middle" class="svg-title">Warmwasser</text>

							<g class="svg-clickable" data-ref="dhwClickArea">
								<title>Klicken: 1× Warmwasser aufheizen anfordern</title>
								<rect class="hover-ring" x="744" y="64" width="112" height="170" rx="26" fill="var(--bg-panel)" stroke="var(--border)" stroke-width="1.8" data-ref="dhwOuterRect" />
								<g clip-path="url(#luxDhwClip)">
									<rect x="744" y="234" width="112" height="0" fill="url(#luxDhwFill)" opacity="0.72" data-ref="dhwFillRect" />
								</g>
								<path d="M 744 186 L 826 186 C 834 186 834 202 826 202 L 774 202 C 766 202 766 218 774 218 L 744 218"
									fill="none" stroke="#94a3b8" stroke-width="4" stroke-linecap="round" opacity="0.45" data-ref="dhwCoilPath" />

								<text x="800" y="132" text-anchor="middle" class="svg-val-lg" style="fill:#ffffff; text-shadow:0 1px 4px rgba(0,0,0,0.7)" data-ref="dhwTempBig">–</text>
								<text x="800" y="152" text-anchor="middle" class="svg-mini" style="fill:#f1f5f9; font-weight:600" data-ref="dhwTargetLbl">Soll: –</text>
							</g>

							<!-- Linkes Info-Kärtchen neben dem WW-Speicher -->
							<rect class="box-sub" x="596" y="72" width="136" height="84" rx="10" />
							<text x="664" y="92" text-anchor="middle" class="svg-mini" font-weight="700" data-ref="dhwStatusTxt">Bereit</text>
							<text x="664" y="112" text-anchor="middle" class="svg-val" style="font-size:12.5px" data-ref="dhwTempSide">–</text>
							<text x="664" y="129" text-anchor="middle" class="svg-mini" data-ref="dhwEnergyTxt">Wärme WW: –</text>
							<text x="664" y="145" text-anchor="middle" class="svg-mini" data-ref="dhwZipInfo">ZIP: Aus</text>
						</g>

						<!-- ==================== BOX 5: HEIZKREIS 1 (KLICKBAR: 1× HEIZEN) ==================== -->
						<g class="svg-clickable" data-ref="hc1Group">
							<title>Klicken: 1× Zwangsheizen anfordern</title>
							<rect class="box-panel hover-ring" x="588" y="280" width="174" height="146" rx="13" data-ref="hc1Box" />
							<text x="675" y="299" text-anchor="middle" class="svg-title" style="font-size:12.5px" data-ref="hc1Title">Fußbodenheizung</text>
							<text x="675" y="319" text-anchor="middle" class="svg-val" style="font-size:15px; fill:#60a5fa" data-ref="hc1Temp">–</text>
							<text x="675" y="335" text-anchor="middle" class="svg-mini" data-ref="hc1Sub1">Soll: –</text>
							<text x="675" y="349" text-anchor="middle" class="svg-mini" data-ref="hc1Sub2"></text>

							<g data-ref="hc1IconFloor">
								<path data-ref="hc1CoilPath" d="M 616 410 L 616 368 L 634 368 L 634 402 L 652 402 L 652 368 L 670 368 L 670 402 L 688 402 L 688 368 L 706 368 L 706 402 L 732 402 L 732 410"
									fill="none" stroke="url(#luxCoilGrad)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" opacity="0.88" />
							</g>
							<g class="hidden" data-ref="hc1IconRad">
								<rect class="hc1-rad-bar" x="626" y="364" width="14" height="46" rx="4" fill="url(#luxRadGrad)" />
								<rect class="hc1-rad-bar" x="647" y="364" width="14" height="46" rx="4" fill="url(#luxRadGrad)" />
								<rect class="hc1-rad-bar" x="668" y="364" width="14" height="46" rx="4" fill="url(#luxRadGrad)" />
								<rect class="hc1-rad-bar" x="689" y="364" width="14" height="46" rx="4" fill="url(#luxRadGrad)" />
								<rect class="hc1-rad-bar" x="710" y="364" width="14" height="46" rx="4" fill="url(#luxRadGrad)" />
							</g>

							<circle cx="632" cy="442" r="10" fill="var(--bg-panel)" stroke="var(--border)" stroke-width="1.3" />
							<polygon points="632,436 637,446 627,446" fill="#94a3b8" data-ref="hc1PumpPoly" />
						</g>

						<!-- ==================== BOX 6: HEIZKREIS 2 (OPTIONAL, KLICKBAR) ==================== -->
						<g class="svg-clickable" data-ref="hc2Group">
							<title>Klicken: 1× Zwangsheizen anfordern</title>
							<rect class="box-panel hover-ring" x="774" y="280" width="170" height="146" rx="13" data-ref="hc2Box" />
							<text x="859" y="299" text-anchor="middle" class="svg-title" style="font-size:12.5px" data-ref="hc2Title">Heizkörper OG</text>
							<text x="859" y="319" text-anchor="middle" class="svg-val" style="font-size:15px; fill:#60a5fa" data-ref="hc2Temp">–</text>
							<text x="859" y="335" text-anchor="middle" class="svg-mini" data-ref="hc2Sub1">Soll: –</text>
							<text x="859" y="349" text-anchor="middle" class="svg-mini" data-ref="hc2Sub2"></text>

							<g class="hidden" data-ref="hc2IconFloor">
								<path data-ref="hc2CoilPath" d="M 802 410 L 802 368 L 820 368 L 820 402 L 838 402 L 838 368 L 856 368 L 856 402 L 874 402 L 874 368 L 892 368 L 892 402 L 916 402 L 916 410"
									fill="none" stroke="url(#luxCoilGrad)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" opacity="0.88" />
							</g>
							<g data-ref="hc2IconRad">
								<rect class="hc2-rad-bar" x="810" y="364" width="14" height="46" rx="4" fill="url(#luxRadGrad)" />
								<rect class="hc2-rad-bar" x="831" y="364" width="14" height="46" rx="4" fill="url(#luxRadGrad)" />
								<rect class="hc2-rad-bar" x="852" y="364" width="14" height="46" rx="4" fill="url(#luxRadGrad)" />
								<rect class="hc2-rad-bar" x="873" y="364" width="14" height="46" rx="4" fill="url(#luxRadGrad)" />
								<rect class="hc2-rad-bar" x="894" y="364" width="14" height="46" rx="4" fill="url(#luxRadGrad)" />
							</g>

							<circle cx="818" cy="442" r="10" fill="var(--bg-panel)" stroke="var(--border)" stroke-width="1.3" />
							<polygon points="818,436 823,446 813,446" fill="#94a3b8" data-ref="hc2PumpPoly" />
						</g>

						<!-- Wärmemenge Heizung / Kühlung Badge unten rechts -->
						<text x="942" y="502" text-anchor="end" class="svg-mini" data-ref="hcEnergyBadge">Wärme Heizung: –</text>
					</svg>
				</div>

				<!-- Einzel-Heizkreisläufe (aus Information.18_HeatingCircuits) -->
				<div class="hc-section hidden" data-ref="hcSection">
					<div class="hc-bar">
						<button class="hc-toggle" type="button" data-ref="hcToggle">
							<span data-ref="hcChevron">▾</span>
							<span>Heizkreisläufe</span>
							<span class="hc-summary-txt" data-ref="hcSummaryTxt">–</span>
						</button>
						<div class="hc-controls">
							<button class="chip-btn active" type="button" data-ref="btnHcLive">Live</button>
							<button class="chip-btn" type="button" data-ref="btnHcSnap">Snapshot</button>
						</div>
					</div>
					<div class="hc-grid" data-ref="hcGrid"></div>
				</div>

				<!-- Energie-, PV-, Speicher- & Zähler-Fußleiste -->
				<div class="energy-footer hidden" data-ref="energyFooter">
					<div class="e-card hidden" data-ref="cardPv">
						<div class="e-title">
							<span>PV & Haus-Bilanz</span>
							<span data-ref="pvPhaseTxt">–</span>
						</div>
						<div class="e-row" data-ref="pvProdRow"><span class="e-lbl">PV-Erzeugung</span><span class="e-val amber" data-ref="pvProdVal">–</span></div>
						<div class="e-row"><span class="e-lbl" data-ref="pvGridLbl">Netz</span><span class="e-val" data-ref="pvGridVal">–</span></div>
						<div class="e-row"><span class="e-lbl">Überschuss (gesamt)</span><span class="e-val green" data-ref="pvSurplusVal">–</span></div>
					</div>

					<div class="e-card hidden" data-ref="cardBattery">
						<div class="e-title">
							<span>Batteriespeicher</span>
							<span data-ref="batStateTxt">–</span>
						</div>
						<div class="e-row" data-ref="batSocRow"><span class="e-lbl">Ladezustand (SOC)</span><span class="e-val blue" data-ref="batSocVal">–</span></div>
						<div class="e-row"><span class="e-lbl">Leistung</span><span class="e-val" data-ref="batPowerVal">–</span></div>
					</div>

					<div class="e-card" data-ref="cardMeters">
						<div class="e-title">
							<span>Energie- & Zählerstände</span>
							<span data-ref="meterBadge">WP</span>
						</div>
						<div class="e-row"><span class="e-lbl">Wärme ges. (HZ / WW)</span><span class="e-val orange" data-ref="meterThermalVal">–</span></div>
						<div class="e-row hidden" data-ref="meterCoolRow"><span class="e-lbl">Kälteenergie ges.</span><span class="e-val cyan" data-ref="meterCoolVal">–</span></div>
						<div class="e-row"><span class="e-lbl">WP-Strom gesamt</span><span class="e-val amber" data-ref="meterElecVal">–</span></div>
						<div class="e-row hidden" data-ref="meterImportRow"><span class="e-lbl">1.8.0 Netzbezug</span><span class="e-val orange" data-ref="meterImportVal">–</span></div>
						<div class="e-row hidden" data-ref="meterExportRow"><span class="e-lbl">2.8.0 Einspeisung</span><span class="e-val green" data-ref="meterExportVal">–</span></div>
					</div>
				</div>
			</div>
		`;
		this.shadowRoot.appendChild(tpl.content.cloneNode(true));
	}

	_collectRefs() {
		super._collectRefs();
		const r = this._refs;

		// Aktionsleiste
		if (r.btnActionDhw) {
			r.btnActionDhw.addEventListener('click', () => this._handleActionDhw());
		}
		if (r.btnActionZip) {
			r.btnActionZip.addEventListener('click', () => this._handleActionZip());
		}
		if (r.btnActionHeat) {
			r.btnActionHeat.addEventListener('click', () => this._handleActionHeat());
		}
		if (r.btnActionCool) {
			r.btnActionCool.addEventListener('click', () => this._handleActionCool());
		}

		// Direkte Klick-Zonen im Hydraulik-SVG
		if (r.dhwClickArea) {
			r.dhwClickArea.addEventListener('click', () => this._handleActionDhw());
		}
		if (r.zipTrigger) {
			r.zipTrigger.addEventListener('click', () => this._handleActionZip());
		}
		if (r.hc1Group) {
			r.hc1Group.addEventListener('click', () => this._handleActionHeat());
		}
		if (r.hc2Group) {
			r.hc2Group.addEventListener('click', () => this._handleActionHeat());
		}
		if (r.coolSvgGroup) {
			r.coolSvgGroup.addEventListener('click', () => this._handleActionCool());
		}

		// Einzel-Heizkreis-Leiste
		if (r.hcToggle) {
			r.hcToggle.addEventListener('click', () => {
				this._circuitsOpen = !this._circuitsOpen;
				this._updateView();
			});
		}
		if (r.btnHcLive) {
			r.btnHcLive.addEventListener('click', () => {
				this._hcViewMode = 'live';
				this._updateView();
			});
		}
		if (r.btnHcSnap) {
			r.btnHcSnap.addEventListener('click', () => {
				this._hcViewMode = 'snapshot';
				this._updateView();
			});
		}
	}

	_applyThemeAndColors() {
		const cfg = this._settings || {};
		const styleMode = cfg.cardBackground || 'dark-slate';
		this.setAttribute('data-style', styleMode);
		this.setAttribute('data-animate', cfg.animateFlow === false ? 'false' : 'true');

		this.style.setProperty('--c-supply', cfg.colorSupply || '#f97316');
		this.style.setProperty('--c-return', cfg.colorReturn || '#3b82f6');
		this.style.setProperty('--c-defrost', cfg.colorDefrost || '#38bdf8');
		this.style.setProperty('--c-cooling', cfg.colorCooling || '#06b6d4');
		this.style.setProperty('--c-zip', cfg.colorZip || '#a855f7');

		const freq = this._toNum(this._values.pumpFreq);
		const speedOpt = cfg.animationSpeed || 'auto';
		let flowSec = 1.4;
		let fanSec = 2.0;

		if (speedOpt === 'slow') {
			flowSec = 2.4;
			fanSec = 3.2;
		} else if (speedOpt === 'fast') {
			flowSec = 0.85;
			fanSec = 1.1;
		} else if (speedOpt === 'auto' && freq !== null && freq > 0) {
			const normFreq = freq > 300 ? freq / 60 : freq;
			const clamped = Math.max(20, Math.min(110, normFreq));
			flowSec = Math.max(0.75, Math.min(2.4, 2.5 - (clamped / 110) * 1.65));
			fanSec = Math.max(0.9, Math.min(3.0, 3.1 - (clamped / 110) * 2.0));
		}

		this.style.setProperty('--flow-speed', `${flowSec.toFixed(2)}s`);
		this.style.setProperty('--fan-speed', `${fanSec.toFixed(2)}s`);
	}

	_setPipeState(el, active, options = {}) {
		if (!el) {
			return;
		}
		el.classList.toggle('active', Boolean(active));
		el.classList.toggle('reverse', Boolean(options.reverse));
		el.classList.toggle('defrost', Boolean(options.defrost));
		el.classList.toggle('cooling', Boolean(options.cooling));
	}

	_updateActionBar(ctx) {
		const r = this._refs;
		const cfg = this._settings || {};
		if (!r.actionBar) {
			return;
		}

		const allowDhw = cfg.enableActionDhw !== false && cfg.showDhw !== false;
		const allowZip = cfg.enableActionZip !== false && cfg.showZip !== false && cfg.showDhw !== false;
		const allowHeat = cfg.enableActionHeat !== false;
		const allowCool = cfg.enableActionCool !== false && ctx.coolingVisible;
		const hasAnyButton = allowDhw || allowZip || allowHeat || allowCool;

		r.actionBar.classList.toggle('hidden', cfg.showActionBar === false || !hasAnyButton);

		// Klickbarkeit im SVG synchron halten
		if (r.dhwClickArea) {
			r.dhwClickArea.classList.toggle('svg-clickable', allowDhw);
		}
		if (r.zipTrigger) {
			r.zipTrigger.classList.toggle('svg-clickable', allowZip);
		}
		if (r.hc1Group) {
			r.hc1Group.classList.toggle('svg-clickable', allowHeat);
		}
		if (r.hc2Group) {
			r.hc2Group.classList.toggle('svg-clickable', allowHeat);
		}
		if (r.coolSvgGroup) {
			r.coolSvgGroup.classList.toggle('svg-clickable', allowCool);
		}

		// 1. Aufheizen (WW)
		if (r.btnActionDhw) {
			r.btnActionDhw.classList.toggle('hidden', !allowDhw);
			r.btnActionDhw.classList.toggle('active', ctx.isDhw && ctx.vd1);
		}
		if (r.lblActionDhw) {
			r.lblActionDhw.textContent = ctx.isDhw && ctx.vd1 ? 'WW lädt' : '1× Aufheizen';
		}
		if (r.subActionDhw) {
			r.subActionDhw.textContent = ctx.wwIst !== null ? `${this._fmtDe(ctx.wwIst, 1, '°C')}` : '';
		}

		// 2. ZIP (Start / Stopp)
		if (r.btnActionZip) {
			r.btnActionZip.classList.toggle('hidden', !allowZip);
			r.btnActionZip.classList.toggle('active', ctx.zipOn);
		}
		if (r.lblActionZip) {
			r.lblActionZip.textContent = ctx.zipOn ? 'ZIP Stopp' : 'ZIP Start';
		}
		if (r.subActionZip) {
			r.subActionZip.textContent = ctx.zipOn && ctx.zipRem > 0 ? this._fmtSec(ctx.zipRem) : '';
		}

		// 3. Heizen (1× Zwangsheizen)
		if (r.btnActionHeat) {
			r.btnActionHeat.classList.toggle('hidden', !allowHeat);
			r.btnActionHeat.classList.toggle('active', ctx.isHeating && ctx.vd1);
		}
		if (r.lblActionHeat) {
			r.lblActionHeat.textContent = ctx.isHeating && ctx.vd1 ? 'Heizt' : '1× Heizen';
		}
		if (r.subActionHeat) {
			r.subActionHeat.textContent = ctx.rlIst !== null ? `RL ${this._fmtDe(ctx.rlIst, 1, '°C')}` : '';
		}

		// 4. Kühlen (Auto / Aus)
		if (r.btnActionCool) {
			r.btnActionCool.classList.toggle('hidden', !allowCool);
			r.btnActionCool.classList.toggle('active', ctx.coolingModeOn && !ctx.isCooling);
			r.btnActionCool.classList.toggle('running', ctx.isCooling);
		}
		if (r.lblActionCool) {
			r.lblActionCool.textContent = ctx.isCooling ? 'Kühlt aktiv' : 'Kühlen';
		}
		if (r.subActionCool) {
			r.subActionCool.textContent = ctx.isCooling ? 'Aktiv' : ctx.coolingModeOn ? 'Auto' : 'Aus';
		}
	}

	_resolveCircuitDisplay(slotIdx, hcData, cfg) {
		const isFirst = slotIdx === 1;
		const labelCfg = String(cfg[isFirst ? 'hcCircuit1Label' : 'hcCircuit2Label'] || '').trim();
		const manifoldFilter = String(cfg[isFirst ? 'hcCircuit1Manifold' : 'hcCircuit2Manifold'] || '')
			.trim()
			.toLowerCase();
		const iconType = cfg[isFirst ? 'hcCircuit1Type' : 'hcCircuit2Type'] || (isFirst ? 'floor' : 'radiator');

		const manifolds = Array.isArray(hcData?.manifolds) ? hcData.manifolds : [];
		let matchedManifold = null;

		if (manifoldFilter) {
			matchedManifold =
				manifolds.find(
					m =>
						String(m?.name || '')
							.trim()
							.toLowerCase() === manifoldFilter,
				) || null;
		} else if (manifolds.length >= slotIdx) {
			matchedManifold = manifolds[slotIdx - 1];
		}

		const isLive = (this._hcViewMode || cfg.hcDataMode || 'live') === 'live';

		if (matchedManifold) {
			const mRet = isLive
				? (matchedManifold.liveAvgReturnTemp ?? matchedManifold.avgReturnTemp)
				: (matchedManifold.stableAvgReturnTemp ?? matchedManifold.avgReturnTemp);
			const mSup = isLive
				? matchedManifold.supplyTemp
				: (matchedManifold.stableSupplyTemp ?? matchedManifold.supplyTemp);
			const mFlow = this._toNum(matchedManifold.effectiveFlowLpm);

			const mCircuits = Array.isArray(hcData?.circuits)
				? hcData.circuits.filter(
						c =>
							String(c?.manifold || '')
								.trim()
								.toLowerCase() ===
							String(matchedManifold.name || '')
								.trim()
								.toLowerCase(),
					)
				: [];
			const roomTemps = mCircuits
				.map(c => this._toNum(isLive ? c.liveRoomTemp : (c.stableRoomTemp ?? c.liveRoomTemp)))
				.filter(v => v !== null);
			const avgRoom = roomTemps.length > 0 ? roomTemps.reduce((a, b) => a + b, 0) / roomTemps.length : null;

			const sub1Parts = [];
			if (mSup !== null && mSup !== undefined) {
				sub1Parts.push(`VL ${this._fmtDe(mSup, 1, '°C')}`);
			}
			if (mFlow !== null) {
				sub1Parts.push(`${this._fmtDe(mFlow, 1, 'l/min')}`);
			}

			const sub2Parts = [];
			if (avgRoom !== null) {
				sub2Parts.push(`Ø Raum ${this._fmtDe(avgRoom, 1, '°C')}`);
			}
			if (matchedManifold.circuitCount > 0) {
				sub2Parts.push(`${matchedManifold.circuitCount} Kreise`);
			}

			return {
				title: labelCfg || `Verteiler ${matchedManifold.name}`,
				mainTemp: mRet !== null && mRet !== undefined ? this._fmtDe(mRet, 1, '°C') : this._fmtDe(mSup, 1, '°C'),
				sub1: sub1Parts.join(' · ') || `Soll ${this._fmtDe(this._values.returnTarget, 1, '°C')}`,
				sub2: sub2Parts.join(' · '),
				iconType,
			};
		}

		const rl = this._toNum(this._values.returnTemp);
		const rlSoll = this._toNum(this._values.returnTarget);
		const room = this._toNum(this._values.roomTemp);
		const roomSoll = this._toNum(this._values.roomTarget);
		const totalFlowLpm = this._toNum(hcData?.totalFlowLpm);

		const sub2 =
			room !== null
				? roomSoll !== null
					? `Raum ${this._fmtDe(room, 1, '°C')} / ${this._fmtDe(roomSoll, 1, '°C')}`
					: `Raum ${this._fmtDe(room, 1, '°C')}`
				: totalFlowLpm !== null
					? `Durchfluss ${this._fmtDe(totalFlowLpm, 1, 'l/min')}`
					: '';

		return {
			title: labelCfg || (isFirst ? 'Fußbodenheizung' : 'Heizkreis 2'),
			mainTemp: this._fmtDe(rl, 1, '°C'),
			sub1: `Soll ${this._fmtDe(rlSoll, 1, '°C')}`,
			sub2,
			iconType,
		};
	}

	_updateCircuitDetails(hcData) {
		const r = this._refs;
		const cfg = this._settings || {};
		if (!r.hcSection || !r.hcGrid) {
			return;
		}

		const showSection = cfg.showCircuitDetails !== false;
		const circuits = Array.isArray(hcData?.circuits) ? hcData.circuits : [];
		if (!showSection || circuits.length === 0) {
			r.hcSection.classList.add('hidden');
			return;
		}

		r.hcSection.classList.remove('hidden');

		if (this._circuitsOpen === null) {
			this._circuitsOpen = cfg.circuitDetailsDefaultOpen !== false;
		}
		if (this._hcViewMode === null) {
			this._hcViewMode = cfg.hcDataMode === 'snapshot' ? 'snapshot' : 'live';
		}

		const hasSnapshot =
			hcData.hasSnapshot === true ||
			(hcData.lastStableSnapshotTs > 0 && circuits.some(c => c.stableReturnTemp !== null));
		const isLive = this._hcViewMode === 'live' || !hasSnapshot;

		if (r.btnHcLive) {
			r.btnHcLive.classList.toggle('active', this._hcViewMode === 'live');
		}
		if (r.btnHcSnap) {
			r.btnHcSnap.classList.toggle('active', this._hcViewMode === 'snapshot');
			r.btnHcSnap.disabled = !hasSnapshot;
			r.btnHcSnap.style.opacity = hasSnapshot ? '' : '0.45';
		}
		if (r.hcChevron) {
			r.hcChevron.textContent = this._circuitsOpen ? '▾' : '▸';
		}

		const avgRet = isLive
			? (hcData.liveAvgCircuitReturn ?? hcData.avgCircuitReturn)
			: (hcData.stableAvgCircuitReturn ?? hcData.avgCircuitReturn);
		const maxDiff = isLive
			? (hcData.liveMaxReturnSpread ?? hcData.maxReturnSpread)
			: (hcData.stableMaxReturnSpread ?? hcData.maxReturnSpread);
		const totFlow = this._toNum(isLive ? hcData.totalFlowLpm : (hcData.stableTotalFlowLpm ?? hcData.totalFlowLpm));

		const sumParts = [`${circuits.length} Kreise`];
		if (avgRet !== null && avgRet !== undefined) {
			sumParts.push(`Ø RL ${this._fmtDe(avgRet, 1, '°C')}`);
		}
		if (maxDiff !== null && maxDiff !== undefined) {
			sumParts.push(`Diff ${this._fmtDe(maxDiff, 1, 'K')}`);
		}
		if (totFlow !== null) {
			sumParts.push(`${this._fmtDe(totFlow, 1, 'l/min')}`);
		}
		if (r.hcSummaryTxt) {
			r.hcSummaryTxt.textContent = sumParts.join(' · ');
		}

		r.hcGrid.classList.toggle('hidden', !this._circuitsOpen);
		if (!this._circuitsOpen) {
			return;
		}

		const frag = document.createDocumentFragment();
		for (const c of circuits) {
			const useLive = isLive || c.stableReturnTemp === null;
			const stCode = useLive ? (c.liveStatus ?? c.status) : c.status;
			const stMeta = CIRCUIT_STATUS_META[stCode] || CIRCUIT_STATUS_META.no_data;

			const retVal = useLive ? c.liveReturnTemp : c.stableReturnTemp;
			const spreadVal = useLive ? c.liveSpread : c.stableSpread;
			const devVal = this._toNum(useLive ? (c.liveDeviationToAvg ?? c.deviationToAvg) : c.deviationToAvg);
			const roomVal = this._toNum(useLive ? c.liveRoomTemp : (c.stableRoomTemp ?? c.liveRoomTemp));
			const flowVal = this._toNum(c.currentFlowLpm);

			const card = document.createElement('div');
			card.className = `hc-item ${stMeta.cls}`;
			card.title = (useLive ? c.liveRecommendation : c.recommendation) || '';

			const top = document.createElement('div');
			top.className = 'hc-item-top';

			const nameEl = document.createElement('span');
			nameEl.className = 'hc-item-name';
			nameEl.textContent = c.manifold ? `${c.manifold} · ${c.name}` : c.name;

			const badge = document.createElement('span');
			badge.className = `hc-badge ${stMeta.cls}`;
			badge.textContent = stMeta.short;

			top.appendChild(nameEl);
			top.appendChild(badge);
			card.appendChild(top);

			const m1 = document.createElement('div');
			m1.className = 'hc-metrics';
			const leftM = document.createElement('span');
			leftM.textContent = `RL ${this._fmtDe(retVal, 1, '°C')} · ΔT ${this._fmtDe(spreadVal, 1, 'K')}`;
			const rightM = document.createElement('span');
			rightM.textContent = devVal !== null ? `${devVal >= 0 ? '+' : ''}${this._fmtDe(devVal, 1, 'K')}` : '–';
			m1.appendChild(leftM);
			m1.appendChild(rightM);
			card.appendChild(m1);

			const track = document.createElement('div');
			track.className = 'hc-dev-track';
			const mid = document.createElement('div');
			mid.className = 'hc-dev-mid';
			track.appendChild(mid);

			if (devVal !== null) {
				const clamped = Math.max(-3, Math.min(3, devVal));
				const pct = (Math.abs(clamped) / 3) * 50;
				const fill = document.createElement('div');
				fill.className = 'hc-dev-fill';
				fill.style.width = `${Math.max(3, pct).toFixed(1)}%`;
				fill.style.left = clamped >= 0 ? '50%' : `${(50 - pct).toFixed(1)}%`;
				fill.style.backgroundColor =
					Math.abs(devVal) < 0.6 ? 'var(--c-ok)' : devVal > 0 ? 'var(--c-hot)' : 'var(--c-return)';
				track.appendChild(fill);
			}
			card.appendChild(track);

			if (roomVal !== null || flowVal !== null) {
				const m2 = document.createElement('div');
				m2.className = 'hc-metrics';
				const s1 = document.createElement('span');
				s1.textContent = flowVal !== null ? `${this._fmtDe(flowVal, 1, 'l/min')}` : '';
				const s2 = document.createElement('span');
				const rTarget = this._toNum(c.roomTarget);
				s2.textContent =
					roomVal !== null
						? rTarget !== null
							? `Raum ${this._fmtDe(roomVal, 1, '°C')} / ${this._fmtDe(rTarget, 1, '°C')}`
							: `Raum ${this._fmtDe(roomVal, 1, '°C')}`
						: '';
				m2.appendChild(s1);
				m2.appendChild(s2);
				card.appendChild(m2);
			}

			frag.appendChild(card);
		}
		r.hcGrid.replaceChildren(frag);
	}

	_updateEnergyFooter(coolingVisible) {
		const r = this._refs;
		const cfg = this._settings || {};
		if (!r.energyFooter) {
			return;
		}
		if (cfg.showEnergyFooter === false) {
			r.energyFooter.classList.add('hidden');
			return;
		}
		r.energyFooter.classList.remove('hidden');

		const pvSnap = this._parseJson(this._values.pvStatusJson, null);
		const pvEnabled = Boolean(pvSnap && pvSnap.enabled);

		if (r.cardPv) {
			r.cardPv.classList.toggle('hidden', !pvEnabled);
			if (pvEnabled) {
				const s = pvSnap.surplus || {};
				const prodW = this._toNum(s.pvProductionW);
				const netGridW = this._toNum(s.netGridW);
				const totalSurplusW = this._toNum(s.totalSurplusW);

				if (r.pvPhaseTxt) {
					r.pvPhaseTxt.textContent = pvSnap.boost?.active ? 'Boost aktiv' : pvSnap.phase || '';
				}
				if (r.pvProdRow && r.pvProdVal) {
					r.pvProdRow.classList.toggle('hidden', prodW === null);
					if (prodW !== null) {
						r.pvProdVal.textContent = this._fmtShortW(prodW);
					}
				}
				if (r.pvGridLbl && r.pvGridVal) {
					if (netGridW !== null && netGridW < 0) {
						r.pvGridLbl.textContent = 'Haus-Netzbezug';
						r.pvGridVal.textContent = this._fmtShortW(Math.abs(netGridW));
						r.pvGridVal.className = 'e-val orange';
					} else {
						r.pvGridLbl.textContent = 'Netzeinspeisung';
						r.pvGridVal.textContent = this._fmtShortW(netGridW ?? 0);
						r.pvGridVal.className = 'e-val green';
					}
				}
				if (r.pvSurplusVal) {
					r.pvSurplusVal.textContent = this._fmtShortW(totalSurplusW, true);
					r.pvSurplusVal.className = `e-val ${(totalSurplusW ?? 0) > 0 ? 'green' : ''}`;
				}
			}
		}

		const batConfigured = Boolean(pvSnap?.sensors?.batteryConfigured);
		const batSoc = this._toNum(this._foreignValues.batterySoc);
		const showBat = batConfigured || batSoc !== null;
		if (r.cardBattery) {
			r.cardBattery.classList.toggle('hidden', !showBat);
			if (showBat) {
				const batW = this._toNum(pvSnap?.surplus?.netBatteryW);
				if (r.batSocRow && r.batSocVal) {
					r.batSocRow.classList.toggle('hidden', batSoc === null);
					if (batSoc !== null) {
						r.batSocVal.textContent = `${Math.round(batSoc)} %`;
						r.batSocVal.className = `e-val ${batSoc <= 15 ? 'red' : batSoc >= 80 ? 'green' : 'blue'}`;
					}
				}
				if (r.batPowerVal && r.batStateTxt) {
					if (batW === null || Math.abs(batW) < 15) {
						r.batStateTxt.textContent = 'Standby';
						r.batPowerVal.textContent = '0 W';
						r.batPowerVal.className = 'e-val';
					} else if (batW > 0) {
						r.batStateTxt.textContent = 'Lädt';
						r.batPowerVal.textContent = `+${this._fmtShortW(batW)}`;
						r.batPowerVal.className = 'e-val green';
					} else {
						r.batStateTxt.textContent = 'Entlädt';
						r.batPowerVal.textContent = this._fmtShortW(batW);
						r.batPowerVal.className = 'e-val orange';
					}
				}
			}
		}

		const thHz = this._toNum(this._values.thermalHz);
		const thWw = this._toNum(this._values.thermalWw);
		const thCool = this._toNum(this._values.thermalCooling);
		const thTot = this._toNum(this._values.thermalTotal);
		const elTot = this._toNum(this._values.energyTotal);
		const impKwh = this._toNum(this._foreignValues.meterImport);
		const expKwh = this._toNum(this._foreignValues.meterExport);

		if (r.meterThermalVal) {
			if (thTot !== null) {
				const split = thHz !== null && thWw !== null ? ` (${Math.round(thHz)} / ${Math.round(thWw)})` : '';
				r.meterThermalVal.textContent = `${this._fmtDe(thTot, 1, 'kWh')}${split}`;
			} else {
				r.meterThermalVal.textContent = '–';
			}
		}
		if (r.meterCoolRow && r.meterCoolVal) {
			const showCoolKwh = coolingVisible && thCool !== null && thCool > 0;
			r.meterCoolRow.classList.toggle('hidden', !showCoolKwh);
			if (showCoolKwh) {
				r.meterCoolVal.textContent = this._fmtDe(thCool, 1, 'kWh');
			}
		}
		if (r.meterElecVal) {
			r.meterElecVal.textContent = this._fmtDe(elTot, 1, 'kWh');
		}
		if (r.meterImportRow && r.meterImportVal) {
			r.meterImportRow.classList.toggle('hidden', impKwh === null);
			if (impKwh !== null) {
				r.meterImportVal.textContent = this._fmtDe(impKwh, 1, 'kWh');
			}
		}
		if (r.meterExportRow && r.meterExportVal) {
			r.meterExportRow.classList.toggle('hidden', expKwh === null);
			if (expKwh !== null) {
				r.meterExportVal.textContent = this._fmtDe(expKwh, 1, 'kWh');
			}
		}
		if (r.meterBadge) {
			r.meterBadge.textContent = impKwh !== null || expKwh !== null ? 'WP + Smartmeter' : 'WP-Zähler';
		}
	}

	_updateView() {
		const r = this._refs;
		if (!r.title) {
			return;
		}

		const cfg = this._settings || {};
		const v = this._values;
		this._applyThemeAndColors();

		const modeCode = this._toNum(v.modeCode) ?? 5;
		const modeMeta = MODE_META[modeCode] || MODE_META[5];
		const vd1 = this._toBool(v.vd1);
		const hupOn = this._toBool(v.hupOut) || vd1;
		const venOn = this._toBool(v.venOut) || vd1;
		const avOn = this._toBool(v.avOut) || modeCode === 4;
		const zw1On = this._toBool(v.zw1Out) || modeCode === 6;
		const bupOn = this._toBool(v.bupOut);
		const zipOn = this._toBool(v.zipActive);
		const zipRem = this._toNum(v.zipRemaining) ?? 0;
		const pvBoostOn = this._toBool(v.pvBoost);

		const coolingVisible = this._isCoolingVisible();
		const coolingModeOn = this._toNum(v.coolingOpMode) === 1;
		const isHeating = modeCode === 0;
		const isDhw = modeCode === 1 || (bupOn && !isHeating && modeCode !== 5 && modeCode !== 7);
		const isDefrost = avOn;
		const isCooling = modeCode === 7;
		const isFlowing = vd1 || hupOn || zw1On || isDefrost || isCooling;

		const wwIst = this._toNum(v.wwTemp);
		const wwSoll = this._toNum(v.wwTarget);
		const rlIst = this._toNum(v.returnTemp);

		// Header
		if (r.header) {
			r.header.classList.toggle('hidden', cfg.showHeader === false);
		}
		r.title.textContent = cfg.title || 'Wärmepumpe · Hydraulik & Energiefluss';
		if (r.modePill && r.modeLabel) {
			r.modePill.className = `pill ${modeMeta.badgeCls}`;
			r.modeLabel.textContent = modeMeta.label;
		}
		if (r.pvBoostPill) {
			r.pvBoostPill.classList.toggle('hidden', !pvBoostOn);
		}
		if (r.overridePill) {
			const ov = String(v.overrideState || '').trim();
			const showOv = Boolean(
				ov && !ov.toLowerCase().includes('leerlauf') && !ov.toLowerCase().includes('standard'),
			);
			r.overridePill.classList.toggle('hidden', !showOv);
			if (showOv) {
				r.overridePill.textContent = ov;
			}
		}
		if (r.deviceTime) {
			r.deviceTime.textContent = v.deviceTime ? String(v.deviceTime) : '';
		}
		if (r.legZipWrap) {
			r.legZipWrap.classList.toggle('hidden', cfg.showZip === false || cfg.showDhw === false);
		}
		if (r.legCoolWrap) {
			r.legCoolWrap.classList.toggle('hidden', !coolingVisible);
		}

		// Schnellaktions-Leiste aktualisieren
		this._updateActionBar({
			vd1,
			isHeating,
			isDhw,
			isCooling,
			coolingVisible,
			coolingModeOn,
			zipOn,
			zipRem,
			wwIst,
			rlIst,
		});

		// Außeneinheit / WP-Box
		if (r.wpModel) {
			r.wpModel.textContent = v.hpType ? String(v.hpType) : 'Luxtronik';
		}
		if (r.outsideMain) {
			r.outsideMain.textContent = `Außen: ${this._fmtDe(v.outsideTemp, 1, '°C')}`;
		}
		if (r.outsideAvg) {
			r.outsideAvg.textContent = `Ø 24 h: ${this._fmtDe(v.outsideAvg, 1, '°C')}`;
		}

		if (r.fanBlades) {
			r.fanBlades.classList.toggle('spin-active', venOn);
		}
		const bladeColor = isDefrost ? '#38bdf8' : isCooling ? '#06b6d4' : venOn ? '#22c55e' : '#64748b';
		for (const k of ['blade1', 'blade2', 'blade3', 'blade4']) {
			if (r[k]) {
				r[k].setAttribute('fill', bladeColor);
			}
		}
		if (r.fanRing) {
			r.fanRing.setAttribute('stroke', venOn ? bladeColor : 'var(--border)');
		}

		const heatW = this._toNum(v.heatPower);
		const elecW = this._toNum(v.elecPower);
		if (r.wpThermalPower) {
			const thLabel = isCooling ? 'Kälteleistung' : 'Thermisch';
			r.wpThermalPower.textContent = `${thLabel}: ${this._fmtW(heatW)}`;
			r.wpThermalPower.style.fill = isCooling ? '#22d3ee' : '#fb923c';
		}
		if (r.wpPowerRect) {
			r.wpPowerRect.setAttribute('stroke', isCooling ? '#06b6d4' : '#f97316');
		}
		if (r.wpElecPower) {
			r.wpElecPower.textContent = `Elektrisch: ${this._fmtW(elecW)}`;
		}

		if (r.wpTelemetryGroup) {
			r.wpTelemetryGroup.classList.toggle('hidden', cfg.showTelemetryBadges === false);
		}
		if (r.wpFreq) {
			const f = this._toNum(v.pumpFreq);
			r.wpFreq.textContent = f !== null ? `VD: ${Math.round(f)} Hz` : vd1 ? 'VD: EIN' : 'VD: AUS';
		}
		if (r.wpHotGas) {
			r.wpHotGas.textContent = `HG: ${this._fmtDe(v.hotGasTemp, 1, '°C')}`;
		}
		if (r.wpHd) {
			r.wpHd.textContent = `HD: ${this._fmtDe(v.hdPressure, 1, 'bar')}`;
		}
		if (r.wpNd) {
			r.wpNd.textContent = `ND: ${this._fmtDe(v.ndPressure, 1, 'bar')}`;
		}

		const liveRatio = vd1 && heatW !== null && heatW > 0 && elecW !== null && elecW > 50 ? heatW / elecW : null;
		const jaz = this._toNum(v.copYear) ?? this._toNum(v.copToday);
		if (r.wpCopLine) {
			const ratioName = isCooling ? 'EER Live' : 'COP Live';
			const liveTxt = liveRatio !== null ? this._fmtDe(liveRatio, 2) : '–';
			const jazTxt = jaz !== null ? this._fmtDe(jaz, 2) : '–';
			r.wpCopLine.textContent = `${ratioName}: ${liveTxt} · JAZ: ${jazTxt}`;
		}
		if (r.wpRuntimeLine1) {
			const coolH = this._toNum(v.hoursCooling);
			const coolPart =
				coolingVisible && coolH !== null && coolH > 0 ? ` · KL: ${this._fmtDe(coolH, 0, 'h')}` : '';
			r.wpRuntimeLine1.textContent = `Laufzeit VD: ${this._fmtDe(v.hoursVd1, 0, 'h')}${coolPart}`;
		}
		if (r.wpRuntimeLine2) {
			r.wpRuntimeLine2.textContent = `HZ: ${this._fmtDe(v.hoursHz, 0, 'h')} · WW: ${this._fmtDe(v.hoursWw, 0, 'h')}`;
		}
		if (r.wpExtState) {
			r.wpExtState.textContent = v.extState ? String(v.extState) : modeMeta.label;
		}

		// Vorlauf / Rücklauf / Spreizung / Durchfluss
		const hcData = this._parseJson(v.circuitsSummaryJson, null);
		const flowLph = this._toNum(v.flowRate) ?? this._toNum(hcData?.totalFlowLph);
		if (r.supplyPillRect && r.supplyPillLbl) {
			const supColor = isCooling ? 'var(--c-cooling)' : isDefrost ? 'var(--c-defrost)' : 'var(--c-supply)';
			r.supplyPillRect.setAttribute('stroke', supColor);
			r.supplyPillLbl.style.fill = supColor;
		}
		if (r.valSupply) {
			r.valSupply.textContent = this._fmtDe(v.supplyTemp, 1, '°C');
		}
		if (r.valReturn) {
			r.valReturn.textContent = this._fmtDe(v.returnTemp, 1, '°C');
		}
		if (r.valReturnTarget) {
			r.valReturnTarget.textContent = `Soll: ${this._fmtDe(v.returnTarget, 1, '°C')}`;
		}
		if (r.valSpread) {
			const sp =
				this._toNum(v.spread) ??
				(this._toNum(v.supplyTemp) !== null && rlIst !== null ? this._toNum(v.supplyTemp) - rlIst : null);
			r.valSpread.textContent = `ΔT: ${this._fmtDe(sp, 1, 'K')}`;
		}
		if (r.valFlow) {
			r.valFlow.textContent = flowLph !== null ? `${Math.round(flowLph)} l/h` : '– l/h';
		}

		// Hydraulikstation, ZWE, Kühlen-Badge, 3-Wege-Ventil & HUP
		const sysPress = this._toNum(this._foreignValues.systemPressure);
		const hupV = this._toNum(v.hupVoltage);
		const hupPwm = this._toNum(v.hupPwm);
		if (r.hydSubHeader) {
			if (sysPress !== null) {
				r.hydSubHeader.textContent = `Anlagendruck: ${this._fmtDe(sysPress, 1, 'bar')}`;
			} else if (hupPwm !== null && hupPwm > 0) {
				r.hydSubHeader.textContent = `HUP PWM: ${Math.round(hupPwm)} %`;
			} else if (hupV !== null) {
				r.hydSubHeader.textContent = `HUP Soll: ${this._fmtDe(hupV, 1, 'V')}`;
			} else {
				r.hydSubHeader.textContent = 'Steuerung & Pumpen';
			}
		}

		if (r.zweBoxGroup) {
			r.zweBoxGroup.classList.toggle('hidden', cfg.showZwe === false);
		}
		if (r.zweStatus) {
			r.zweStatus.textContent = zw1On ? 'Heizstab (ZWE): AKTIV' : 'Heizstab (ZWE): Aus';
			r.zweStatus.style.fill = zw1On ? '#ef4444' : '';
		}
		if (r.zweRect) {
			r.zweRect.setAttribute('stroke', zw1On ? '#ef4444' : 'var(--border)');
		}
		if (r.zweSub) {
			r.zweSub.textContent = `LZ: ${this._fmtDe(v.hoursZwe, 1, 'h')} · Abtauen: ${isDefrost ? 'AKTIV' : 'Aus'}`;
		}

		// Kühl-Badge in Hydraulikstation
		if (r.coolSvgGroup) {
			r.coolSvgGroup.classList.toggle('hidden', !coolingVisible);
			if (coolingVisible) {
				if (r.coolSvgTitle) {
					r.coolSvgTitle.textContent = isCooling
						? '❄️ Kühlen: AKTIV'
						: coolingModeOn
							? '❄️ Kühlen: Automatik'
							: '❄️ Kühlen: Aus';
					r.coolSvgTitle.style.fill = isCooling ? '#22d3ee' : coolingModeOn ? '#67e8f9' : 'var(--text-muted)';
				}
				if (r.coolSvgSub) {
					const coolTxt = String(v.opStateCooling || '').trim();
					r.coolSvgSub.textContent = coolTxt || (this._toBool(v.coolingRelease) ? 'Freigegeben' : 'Standby');
				}
				if (r.coolSvgRect) {
					r.coolSvgRect.setAttribute(
						'stroke',
						isCooling ? '#06b6d4' : coolingModeOn ? 'rgba(6, 182, 212, 0.45)' : 'var(--border)',
					);
				}
			}
		}

		const activePortColor = isDefrost ? 'var(--c-defrost)' : isCooling ? 'var(--c-cooling)' : 'var(--c-supply)';
		if (r.valveLeft) {
			r.valveLeft.setAttribute('fill', isFlowing ? activePortColor : '#64748b');
		}
		if (r.valveRight) {
			r.valveRight.setAttribute('fill', isFlowing && isDhw ? activePortColor : '#475569');
		}
		if (r.valveBottom) {
			r.valveBottom.setAttribute('fill', isFlowing && !isDhw ? activePortColor : '#475569');
		}

		if (r.hupRotor) {
			r.hupRotor.classList.toggle('spin-active', hupOn);
		}
		if (r.hupPoly) {
			r.hupPoly.setAttribute('fill', hupOn ? (isCooling ? '#22d3ee' : '#22c55e') : '#64748b');
		}
		if (r.hupCircle) {
			r.hupCircle.setAttribute('stroke', hupOn ? (isCooling ? '#06b6d4' : '#22c55e') : 'var(--border)');
		}
		if (r.hupVal) {
			r.hupVal.textContent =
				hupPwm !== null && hupPwm > 0
					? `${Math.round(hupPwm)} %`
					: hupV !== null
						? `${this._fmtDe(hupV, 1, 'V')}`
						: hupOn
							? 'EIN'
							: 'Aus';
		}

		// Pufferspeicher
		const showBuffer = cfg.showBuffer !== false;
		if (r.bufferGroup) {
			r.bufferGroup.classList.toggle('hidden', !showBuffer);
		}
		if (r.pipesWithBuffer) {
			r.pipesWithBuffer.classList.toggle('hidden', !showBuffer);
		}
		if (r.pipesNoBuffer) {
			r.pipesNoBuffer.classList.toggle('hidden', showBuffer);
		}
		if (r.bufferTitle) {
			r.bufferTitle.textContent = cfg.bufferLabel || 'Puffer';
		}
		if (r.bufferTankRect) {
			r.bufferTankRect.setAttribute('fill', isCooling ? 'url(#luxTankCool)' : 'url(#luxTankWarm)');
		}
		const bufTemp = this._toNum(this._foreignValues.bufferTemp);
		if (r.bufferTempVal) {
			r.bufferTempVal.textContent =
				bufTemp !== null ? this._fmtDe(bufTemp, 1, '°C') : this._fmtDe(v.supplyTemp, 1, '°C');
		}
		if (r.bufferSubVal) {
			r.bufferSubVal.textContent = bufTemp !== null ? 'Sensor' : isCooling ? 'Kühl-VL' : 'Vorlauf';
		}

		// Warmwasser & ZIP
		const showDhw = cfg.showDhw !== false;
		const showZip = showDhw && cfg.showZip !== false;
		if (r.dhwGroup) {
			r.dhwGroup.classList.toggle('hidden', !showDhw);
		}
		if (r.dhwPipesGroup) {
			r.dhwPipesGroup.classList.toggle('hidden', !showDhw);
		}
		if (r.zipLoopGroup) {
			r.zipLoopGroup.classList.toggle('hidden', !showZip);
		}

		if (r.dhwOuterRect) {
			r.dhwOuterRect.setAttribute('stroke', isDhw && vd1 ? '#3b82f6' : 'var(--border)');
		}
		if (r.dhwTempBig) {
			r.dhwTempBig.textContent = this._fmtDe(wwIst, 1, '°C');
		}
		if (r.dhwTempSide) {
			r.dhwTempSide.textContent = this._fmtDe(wwIst, 1, '°C');
		}
		if (r.dhwTargetLbl) {
			r.dhwTargetLbl.textContent = `Soll ${this._fmtDe(wwSoll, 0, '°C')}`;
		}
		if (r.dhwStatusTxt) {
			r.dhwStatusTxt.textContent = isDhw && vd1 ? 'Lädt aktiv' : `Soll: ${this._fmtDe(wwSoll, 1, '°C')}`;
			r.dhwStatusTxt.style.fill = isDhw && vd1 ? '#60a5fa' : '';
		}
		if (r.dhwEnergyTxt) {
			r.dhwEnergyTxt.textContent = `Wärme WW: ${this._fmtDe(v.thermalWw, 0, 'kWh')}`;
		}
		if (r.dhwFillRect) {
			if (wwIst !== null) {
				const clamped = Math.max(20, Math.min(65, wwIst));
				const ratio = (clamped - 20) / 45;
				const fillH = Math.round(ratio * 164);
				r.dhwFillRect.setAttribute('y', String(234 - fillH));
				r.dhwFillRect.setAttribute('height', String(fillH));
			} else {
				r.dhwFillRect.setAttribute('y', '234');
				r.dhwFillRect.setAttribute('height', '0');
			}
		}
		if (r.dhwCoilPath) {
			r.dhwCoilPath.setAttribute('stroke', isDhw && isFlowing ? 'var(--c-supply)' : '#94a3b8');
			r.dhwCoilPath.setAttribute('opacity', isDhw && isFlowing ? '0.95' : '0.35');
		}

		// ZIP-Loop
		const zipTemp = this._toNum(this._foreignValues.zipTemp);
		this._setPipeState(r.pipeZipLoop, zipOn);
		if (r.zipRotor) {
			r.zipRotor.classList.toggle('spin-active', zipOn);
		}
		if (r.zipBtnCircle) {
			r.zipBtnCircle.setAttribute('stroke', zipOn ? 'var(--c-zip)' : 'var(--border)');
		}
		if (r.zipIconPoly) {
			r.zipIconPoly.setAttribute('fill', zipOn ? 'var(--c-zip)' : '#94a3b8');
		}
		if (r.zipStateLabel) {
			r.zipStateLabel.textContent =
				zipOn && zipRem > 0 ? `ZIP ${this._fmtSec(zipRem)}` : zipOn ? 'ZIP EIN' : 'ZIP Aus';
		}
		if (r.zipExtraLabel) {
			r.zipExtraLabel.textContent = zipTemp !== null ? this._fmtDe(zipTemp, 1, '°C') : '';
		}
		if (r.dhwZipInfo) {
			const zipTxt = zipOn && zipRem > 0 ? `ZIP: ${this._fmtSec(zipRem)}` : zipOn ? 'ZIP: EIN' : 'ZIP: Aus';
			r.dhwZipInfo.textContent = zipTemp !== null ? `${zipTxt} · ${this._fmtDe(zipTemp, 1, '°C')}` : zipTxt;
		}

		// Heizkreis 1 & 2 im Schema (inkl. Kühl-Farbumschaltung)
		const showHc1 = cfg.hcCircuit1Enabled !== false;
		const showHc2 = cfg.hcCircuit2Enabled !== false;
		const coilStroke = isCooling ? 'url(#luxCoilGradCool)' : 'url(#luxCoilGrad)';
		const radFill = isCooling ? 'url(#luxRadGradCool)' : 'url(#luxRadGrad)';

		if (r.hc1Group) {
			r.hc1Group.classList.toggle('hidden', !showHc1);
		}
		if (r.hc2Group) {
			r.hc2Group.classList.toggle('hidden', !showHc2);
		}
		for (const refKey of [
			'pipeBufHc2SupBg',
			'pipeBufHc2Sup',
			'pipeBufHc2RetBg',
			'pipeBufHc2Ret',
			'pipeDirHc2SupBg',
			'pipeDirHc2Sup',
			'pipeDirHc2RetBg',
			'pipeDirHc2Ret',
		]) {
			if (r[refKey]) {
				r[refKey].classList.toggle('hidden', !showHc2);
			}
		}

		if (showHc1) {
			const c1 = this._resolveCircuitDisplay(1, hcData, cfg);
			if (r.hc1Title) {
				r.hc1Title.textContent = c1.title;
			}
			if (r.hc1Temp) {
				r.hc1Temp.textContent = c1.mainTemp;
				r.hc1Temp.style.fill = isCooling ? '#22d3ee' : '#60a5fa';
			}
			if (r.hc1Sub1) {
				r.hc1Sub1.textContent = c1.sub1;
			}
			if (r.hc1Sub2) {
				r.hc1Sub2.textContent = c1.sub2;
			}
			if (r.hc1IconFloor && r.hc1IconRad) {
				r.hc1IconFloor.classList.toggle('hidden', c1.iconType !== 'floor');
				r.hc1IconRad.classList.toggle('hidden', c1.iconType === 'floor');
			}
			if (r.hc1CoilPath) {
				r.hc1CoilPath.setAttribute('stroke', coilStroke);
			}
			this.shadowRoot?.querySelectorAll('.hc1-rad-bar').forEach(el => el.setAttribute('fill', radFill));
			if (r.hc1Box) {
				r.hc1Box.setAttribute(
					'stroke',
					isCooling ? '#06b6d4' : isHeating && vd1 ? 'rgba(249, 115, 22, 0.55)' : 'var(--border)',
				);
			}
		}

		if (showHc2) {
			const c2 = this._resolveCircuitDisplay(2, hcData, cfg);
			if (r.hc2Title) {
				r.hc2Title.textContent = c2.title;
			}
			if (r.hc2Temp) {
				r.hc2Temp.textContent = c2.mainTemp;
				r.hc2Temp.style.fill = isCooling ? '#22d3ee' : '#60a5fa';
			}
			if (r.hc2Sub1) {
				r.hc2Sub1.textContent = c2.sub1;
			}
			if (r.hc2Sub2) {
				r.hc2Sub2.textContent = c2.sub2;
			}
			if (r.hc2IconFloor && r.hc2IconRad) {
				r.hc2IconFloor.classList.toggle('hidden', c2.iconType !== 'floor');
				r.hc2IconRad.classList.toggle('hidden', c2.iconType === 'floor');
			}
			if (r.hc2CoilPath) {
				r.hc2CoilPath.setAttribute('stroke', coilStroke);
			}
			this.shadowRoot?.querySelectorAll('.hc2-rad-bar').forEach(el => el.setAttribute('fill', radFill));
			if (r.hc2Box) {
				r.hc2Box.setAttribute(
					'stroke',
					isCooling ? '#06b6d4' : isHeating && vd1 ? 'rgba(249, 115, 22, 0.55)' : 'var(--border)',
				);
			}
		}

		if (r.hcEnergyBadge) {
			const coolKwh = this._toNum(v.thermalCooling);
			const coolSuffix =
				coolingVisible && coolKwh !== null && coolKwh > 0 ? ` · Kälte: ${this._fmtDe(coolKwh, 1, 'kWh')}` : '';
			r.hcEnergyBadge.textContent = `Wärme Heizung: ${this._fmtDe(v.thermalHz, 1, 'kWh')}${coolSuffix}`;
		}

		// Fluss-Animationen auf allen Rohren schalten
		const hcFlowActive = isFlowing && !isDhw;
		const dhwFlowActive = isFlowing && isDhw && showDhw;
		const pipeOpts = {
			reverse: isDefrost,
			defrost: isDefrost,
			cooling: isCooling,
		};

		this._setPipeState(r.pipeMainSupply, isFlowing, pipeOpts);
		this._setPipeState(r.pipeMainReturn, isFlowing, { reverse: isDefrost, defrost: isDefrost });

		this._setPipeState(r.pipeDhwSupply, dhwFlowActive, { defrost: isDefrost });
		this._setPipeState(r.pipeDhwReturn, dhwFlowActive, { defrost: isDefrost });

		this._setPipeState(r.pipeBufIn, hcFlowActive, pipeOpts);
		this._setPipeState(r.pipeBufOut, hcFlowActive, { reverse: isDefrost, defrost: isDefrost });
		this._setPipeState(r.pipeBufHc1Sup, hcFlowActive && showHc1, pipeOpts);
		this._setPipeState(r.pipeBufHc1Ret, hcFlowActive && showHc1, { reverse: isDefrost, defrost: isDefrost });
		this._setPipeState(r.pipeBufHc2Sup, hcFlowActive && showHc2, pipeOpts);
		this._setPipeState(r.pipeBufHc2Ret, hcFlowActive && showHc2, { reverse: isDefrost, defrost: isDefrost });

		this._setPipeState(r.pipeDirHc1Sup, hcFlowActive && showHc1, pipeOpts);
		this._setPipeState(r.pipeDirHc1Ret, hcFlowActive && showHc1, { reverse: isDefrost, defrost: isDefrost });
		this._setPipeState(r.pipeDirHc2Sup, hcFlowActive && showHc2, pipeOpts);
		this._setPipeState(r.pipeDirHc2Ret, hcFlowActive && showHc2, { reverse: isDefrost, defrost: isDefrost });

		const hcPumpColor = hcFlowActive ? (isCooling ? '#22d3ee' : '#22c55e') : '#94a3b8';
		if (r.hc1PumpPoly) {
			r.hc1PumpPoly.setAttribute('fill', showHc1 ? hcPumpColor : '#94a3b8');
		}
		if (r.hc2PumpPoly) {
			r.hc2PumpPoly.setAttribute('fill', showHc2 ? hcPumpColor : '#94a3b8');
		}

		// Einzel-Heizkreise & Energie-Fußleiste aktualisieren
		this._updateCircuitDetails(hcData);
		this._updateEnergyFooter(coolingVisible);
	}
}

if (!customElements.get('luxtronik-hydraulics-flow-extended')) {
	customElements.define('luxtronik-hydraulics-flow-extended', LuxtronikHydraulicsFlowExtended);
}
