/**
 * <luxtronik-hydraulics-flow-extended>
 * Voll konfigurierbares V2-Service-Hydraulik-, Energiefluss- & Heizkreis-Dashboard
 * für `@iobroker/web-components` (VIS-2 / Aura / Admin).
 * Nutzt explizite Leistungseinheiten ohne Betragsheuristik (W01), zentrale `live_quality_json`,
 * rAF-Burst-Bündelung, Socket-/Instanz-Generationsschutz sowie 3 Themes & Kompaktlayout.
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

const MODE_META = {
	0: { label: 'Heizen', quality: 'confirmed' },
	1: { label: 'Warmwasser', quality: 'info' },
	2: { label: 'Schwimmbad / PV', quality: 'pending' },
	3: { label: 'EVU-Sperre', quality: 'pending' },
	4: { label: 'Abtauen', quality: 'info' },
	5: { label: 'Bereit', quality: 'missing' },
	6: { label: '2. Wärmeerzeuger', quality: 'pending' },
	7: { label: 'Kühlbetrieb', quality: 'info' },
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
	['elecPowerExt', 'elecPowerDp'],
	['thermalPowerExt', 'thermalPowerDp'],
];

class LuxtronikHydraulicsFlowExtended extends LuxtronikBaseCard {
	static get defaultAccent() {
		return 'emerald';
	}

	static get stateMap() {
		return {
			connected: 'info.connection',
			lastUpdate: 'info.lastUpdate',
			supplyTemp: 'Information.01_Temperatures.temperature_supply',
			returnTemp: 'Information.01_Temperatures.temperature_return',
			returnTarget: 'Information.01_Temperatures.temperature_target_return',
			spread: 'Information.01_Temperatures.spreizung_vorlauf_ruecklauf',
			outsideTemp: 'Information.01_Temperatures.temperature_outside',
			outsideAvg: 'Information.01_Temperatures.Mitteltemperatur',
			hotGasTemp: 'Information.01_Temperatures.temperature_hot_gas',
			wwTemp: 'Information.01_Temperatures.Warmwassertemperatur_Ist',
			wwTarget: 'Information.01_Temperatures.Warmwassertemperatur_Soll',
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
			zipAction: 'Actions.Activate_Zip',
			hoursVd1: 'Information.05_OperatingHours.hours_compressor1',
			hoursHz: 'Information.05_OperatingHours.hours_heating',
			hoursWw: 'Information.05_OperatingHours.hours_warmwater',
			hoursZwe: 'Information.05_OperatingHours.hours_2nd_heat_source1',
			modeCode: 'Information.08_OperatingState.WP_BZ_akt',
			extState: 'Information.08_OperatingState.heatpump_extendet_state_string',
			overrideState: 'Information.08_OperatingState.adapter_override_state',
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
			coolingMode: 'Information.13_Cooling.cooling_operation_mode',
			coolingStatus: 'Information.13_Cooling.cooling_status',
			thermalCooling: 'Information.13_Cooling.thermalenergy_cooling',
			copToday: 'Information.16_Efficiency.Total.cop_total_today',
			copYear: 'Information.16_Efficiency.Total.cop_total_year',
			liveThermalPower: 'Information.16_Efficiency.Live.live_thermal_power',
			liveElectricalPower: 'Information.16_Efficiency.Live.live_electrical_power',
			liveCop: 'Information.16_Efficiency.Live.live_cop',
			liveQualityJson: 'Information.16_Efficiency.Live.live_quality_json',
			lifetimeJaz: 'Information.16_Efficiency.Live.lifetime_jaz',
			pvBoost: 'Information.17_PV_Surplus.pv_boost_active',
			pvStatusJson: 'Information.17_PV_Surplus.pv_status_json',
			circuitsSummaryJson: 'Information.18_HeatingCircuits.circuits_summary_json',
			hupVoltage: 'Settings.04_HUP.heating_system_circ_pump_voltage_nominal',
		};
	}

	static get actionMap() {
		return {
			'force-ww': 'Actions.Zwangswarmwasser',
			'force-hz': 'Actions.Zwangsheizen',
		};
	}

	constructor() {
		super();
		this._foreignSubs = [];
		this._foreignStates = {};
		this._foreignUnits = {};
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
		this._hcViewMode = null;
		this._circuitsOpen = null;
		this._lastHcGridSig = '';
		this._freshnessTimer = null;
	}

	set socket(value) {
		if (this.socket !== value) {
			this._unsubscribeForeign();
			this._adapterCfgPrefix = '';
			this._adapterCfgSeq++;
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
		this._adapterCfgSeq++;
		this._unsubscribeForeign();
		super.disconnectedCallback();
	}

	/**
	 * Erweitert die Basis-Theme-Zuweisung um Abwärtskompatibilität für ältere `cardBackground`-Settings.
	 */
	_applyBaseVisualAttrs() {
		super._applyBaseVisualAttrs();
		const cfg = this._settings || {};
		if (!cfg.cardTheme && cfg.cardBackground) {
			const legacy = String(cfg.cardBackground).trim().toLowerCase();
			if (legacy === 'dark-slate' || legacy === 'carbon') {
				this.setAttribute('data-card-theme', 'dark');
			} else if (legacy === 'transparent') {
				this.setAttribute('data-card-theme', 'transparent');
			}
		}
	}

	_normalizePowerUnit(rawUnit) {
		const u = String(rawUnit || '')
			.trim()
			.toLowerCase();
		if (u === 'kw' || u === 'kilowatt') {
			return 'kW';
		}
		if (u === 'w' || u === 'watt') {
			return 'W';
		}
		return '';
	}

	/**
	 * Wandelt einen Leistungswert ausschließlich anhand expliziter Einheit (`W` oder `kW`) in Watt um.
	 * Keine Betragsheuristik (Fix W01): ein Wert von 20 W bleibt 20 W.
	 *
	 * @param {unknown} val - Numerischer Rohwert.
	 * @param {'W'|'kW'|''|null} [explicitUnit] - Einheit aus Einstellung oder ioBroker-Objektvertrag.
	 * @returns {number | null} Leistung in Watt oder null.
	 */
	_toWatts(val, explicitUnit = 'W') {
		const n = this._toNum(val);
		if (n === null || n < 0) {
			return null;
		}
		if (explicitUnit === 'kW') {
			return n * 1000;
		}
		return n;
	}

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

	_loadAdapterEnergyConfig(force = false) {
		const prefix = this._getInstancePrefix();
		const activeSocket = this._socket;
		if (!activeSocket || !this._connected || !prefix) {
			return;
		}
		if (!force && prefix === this._adapterCfgPrefix) {
			return;
		}
		this._adapterCfgPrefix = prefix;
		const seq = ++this._adapterCfgSeq;

		if (typeof activeSocket.getObject !== 'function') {
			return;
		}

		Promise.resolve(activeSocket.getObject(`system.adapter.${prefix}`))
			.then(obj => {
				if (
					!this._connected ||
					seq !== this._adapterCfgSeq ||
					this._socket !== activeSocket ||
					this._getInstancePrefix() !== prefix
				) {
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
		if (this._socket && typeof this._socket.unsubscribeState === 'function') {
			for (const { oid, handler } of this._foreignSubs) {
				try {
					this._socket.unsubscribeState(oid, handler);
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
		this._foreignStates = {};
		this._foreignUnits = {};

		const activeSocket = this._socket;
		if (!activeSocket || !this._connected || pairs.length === 0) {
			if (this._rendered && this._connected) {
				this._scheduleUpdate();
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
		const powerKeys = new Set(['elecPowerExt', 'thermalPowerExt', 'adapterWpPower']);

		const storeForeignState = (keys, state, isInitial) => {
			for (const k of keys) {
				if (!state) {
					this._foreignStates[k] = { exists: false, val: null, q: null, ack: null, ts: 0 };
					continue;
				}
				const ts =
					typeof state.ts === 'number' && Number.isFinite(state.ts) ? state.ts : isInitial ? 0 : Date.now();
				const prevTs = this._foreignStates[k]?.ts;
				if (prevTs !== undefined && (isInitial ? ts <= prevTs : ts < prevTs)) {
					continue;
				}
				this._foreignStates[k] = {
					exists: true,
					val: state.val,
					q: typeof state.q === 'number' && Number.isFinite(state.q) ? state.q : 0,
					ack: state.ack !== false,
					ts,
				};
			}
		};

		for (const [oid, keys] of oidToKeys.entries()) {
			const handler = (_id, state) => {
				if (!this._connected || seq !== this._foreignSeq || this._socket !== activeSocket) {
					return;
				}
				storeForeignState(keys, state || null, false);
				if (this._rendered) {
					this._scheduleUpdate();
				}
			};
			this._foreignSubs.push({ oid, handler });

			if (typeof activeSocket.subscribeState === 'function') {
				try {
					activeSocket.subscribeState(oid, handler);
				} catch {
					/* ignore */
				}
			}
			if (typeof activeSocket.getState === 'function') {
				Promise.resolve(activeSocket.getState(oid))
					.then(state => {
						if (!this._connected || seq !== this._foreignSeq || this._socket !== activeSocket) {
							return;
						}
						storeForeignState(keys, state || null, true);
						if (this._rendered) {
							this._scheduleUpdate();
						}
					})
					.catch(() => {});
			}
			if (keys.some(k => powerKeys.has(k)) && typeof activeSocket.getObject === 'function') {
				Promise.resolve(activeSocket.getObject(oid))
					.then(obj => {
						if (!this._connected || seq !== this._foreignSeq || this._socket !== activeSocket) {
							return;
						}
						const unit = this._normalizePowerUnit(obj?.common?.unit);
						if (unit) {
							for (const k of keys) {
								this._foreignUnits[k] = unit;
							}
							if (this._rendered) {
								this._scheduleUpdate();
							}
						}
					})
					.catch(() => {});
			}
		}
	}

	/**
	 * Liest einen qualitätsgeprüften numerischen Fremd-State (`q` & Frische).
	 *
	 * @param {string} key - Fremd-State-Schlüssel.
	 * @param {number} [staleAfterSec] - Frischegrenze in Sekunden (0 = aus).
	 * @returns {number | null} Gültige Zahl oder null.
	 */
	_getForeignNum(key, staleAfterSec = 300) {
		const entry = this._foreignStates[key];
		if (!entry || !entry.exists) {
			return null;
		}
		const quality = this._classifyStateQuality(entry, Date.now(), staleAfterSec);
		if (quality === 'missing' || quality === 'error' || (staleAfterSec > 0 && quality === 'stale')) {
			return null;
		}
		return this._toNum(entry.val);
	}

	/**
	 * Führt eine Schnellaktion mit optionalem Bestätigungsdialog und sichtbarem Schreibfeedback aus.
	 *
	 * @param {'force-ww'|'force-hz'|'zip'|'cooling'} kind - Aktionsart.
	 */
	async _executeQuickAction(kind) {
		if (!this._canAct(true)) {
			return;
		}
		const needConfirm = this._settings?.confirmActions !== false;

		if (kind === 'force-ww') {
			if (needConfirm) {
				const ok = await this._confirmAction({
					title: 'Warmwasser 1× aufheizen?',
					description: 'Startet eine einmalige Speicherladung. Der Basis-Sollwert bleibt unverändert.',
					confirmLabel: '1× aufheizen',
				});
				if (!ok) {
					return;
				}
			}
			await this._writeState('Actions.Zwangswarmwasser', true, {
				pendingText: 'Anforderung „1× Warmwasser“ wird gesendet …',
				successText: 'Anforderung „1× Warmwasser“ übermittelt.',
			});
			return;
		}

		if (kind === 'force-hz') {
			if (needConfirm) {
				const ok = await this._confirmAction({
					title: 'Einmalig heizen anfordern?',
					description: 'Fordert über den Adapter einen einmaligen Heizimpuls an.',
					confirmLabel: '1× heizen',
				});
				if (!ok) {
					return;
				}
			}
			await this._writeState('Actions.Zwangsheizen', true, {
				pendingText: 'Anforderung „1× Heizen“ wird gesendet …',
				successText: 'Anforderung „1× Heizen“ übermittelt.',
			});
			return;
		}

		if (kind === 'zip') {
			const zipState = this._getBoolTriState('zipActive', { staleAfterSec: 0 });
			const nextOn = zipState !== true;
			if (needConfirm) {
				const ok = await this._confirmAction({
					title: nextOn ? 'Zirkulation starten?' : 'Zirkulation stoppen?',
					description: nextOn
						? 'Aktiviert die Warmwasser-Zirkulationspumpe (ZIP).'
						: 'Sendet einen Stopp-Befehl an die Zirkulationspumpe (ZIP).',
					confirmLabel: nextOn ? 'ZIP starten' : 'ZIP stoppen',
				});
				if (!ok) {
					return;
				}
			}
			await this._writeState('Actions.Activate_Zip', nextOn, {
				pendingText: nextOn ? 'ZIP-Start wird gesendet …' : 'ZIP-Stopp wird gesendet …',
				successText: nextOn ? 'ZIP-Start übermittelt.' : 'ZIP-Stopp übermittelt. Warte auf Bestätigung.',
			});
			return;
		}

		if (kind === 'cooling') {
			const cur = this._getConfirmedNum('coolingMode', { staleAfterSec: 0 }) ?? 0;
			const nextVal = cur > 0 ? 0 : 1;
			if (needConfirm) {
				const ok = await this._confirmAction({
					title: nextVal > 0 ? 'Kühlbetrieb auf Automatik stellen?' : 'Kühlbetrieb ausschalten?',
					description: `Ändert cooling_operation_mode auf ${nextVal > 0 ? 'Automatik (1)' : 'Aus (0)'}.`,
					confirmLabel: nextVal > 0 ? 'Kühlen: Auto' : 'Kühlen: Aus',
				});
				if (!ok) {
					return;
				}
			}
			await this._writeState('Information.13_Cooling.cooling_operation_mode', nextVal, {
				pendingText: 'Kühlmodus wird angefordert …',
				successText: `Kühlmodus (${nextVal > 0 ? 'Auto' : 'Aus'}) angefordert.`,
			});
		}
	}

	_fmtW(watts) {
		const n = this._toNum(watts);
		if (n === null) {
			return '\u2013';
		}
		if (Math.abs(n) >= 1000) {
			return `${Math.round(n).toLocaleString('de-DE')} W (${luxFmt(n / 1000, 2, 'kW')})`;
		}
		return `${Math.round(n).toLocaleString('de-DE')} W`;
	}

	_fmtShortW(watts, signed = false) {
		const n = this._toNum(watts);
		if (n === null) {
			return '\u2013';
		}
		const sign = signed && n > 0 ? '+' : n < 0 ? '\u2212' : '';
		return `${sign}${Math.round(Math.abs(n)).toLocaleString('de-DE')} W`;
	}

	_fmtDe(val, digits = 1, unit = '') {
		return luxFmt(this._toNum(val), digits, unit);
	}

	_readLiveQuality() {
		const meta = this._getStateMeta('liveQualityJson', { staleAfterSec: 0 });
		const parsed = meta.isMissing || meta.isError ? null : this._parseJson(meta.confirmedVal, null);
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
			return { isEstimated: false, stale: false, label: '', quality: meta.isError ? 'error' : 'confirmed' };
		}
		const obj = parsed;
		const methodStr = String(obj.method || obj.thermalMethod || obj.thermalSource || '').toLowerCase();
		const isEstimated =
			obj.thermalEstimated === true ||
			obj.isEstimated === true ||
			obj.estimated === true ||
			methodStr.includes('est') ||
			methodStr.includes('approx') ||
			methodStr.includes('hydraulic') ||
			methodStr.includes('delta') ||
			methodStr.includes('schätz');
		const ageSec = this._toNum(obj.ageSec);
		const stale = ageSec !== null && ageSec > this.constructor.defaultStaleAfterSec;
		const winSec = this._toNum(obj.windowSec);
		const label = `${isEstimated ? 'Geschätzt' : 'Gemessen'}${winSec !== null && winSec > 0 ? ` · ${Math.round(winSec)} s` : ''}`;
		return { isEstimated, stale, label, quality: stale ? 'stale' : isEstimated ? 'estimated' : 'confirmed' };
	}

	_renderBase() {
		const tpl = document.createElement('template');
		tpl.innerHTML = `
			<style>
				${LUX_DESIGN_STYLES}

				:host {
					--c-supply: ${LUX_COLORS.heat};
					--c-return: ${LUX_COLORS.water};
					--c-defrost: ${LUX_COLORS.defrost};
					--c-cooling: #2b9ea8;
					--c-zip: ${LUX_COLORS.override};
					--flow-speed: 1.4s;
					--fan-speed: 2.2s;
				}

				.ext-card {
					gap: 10px;
					padding: 16px 18px;
				}

				.ext-legend {
					display: inline-flex;
					align-items: center;
					gap: 10px;
					font-size: 11px;
					color: var(--lux-muted);
				}
				.ext-leg-item {
					display: inline-flex;
					align-items: center;
					gap: 5px;
				}
				.ext-leg-bar {
					width: 14px;
					height: 3px;
					border-radius: 99px;
					display: inline-block;
				}

				.ext-action-bar {
					display: flex;
					align-items: center;
					gap: 7px;
					flex-wrap: wrap;
					padding: 8px 10px;
					border-radius: 12px;
					background: var(--lux-soft);
					border: 1px solid var(--lux-line);
				}
				.ext-action-bar .lux-btn {
					display: inline-flex;
					align-items: center;
					gap: 6px;
					padding: 6px 11px;
					font-size: 11.5px;
				}
				.ext-action-bar .lux-btn.active-ww {
					color: var(--lux-blue);
					border-color: color-mix(in srgb, var(--lux-blue) 45%, transparent);
					background: var(--lux-blue-soft);
				}
				.ext-action-bar .lux-btn.active-zip {
					color: var(--lux-violet);
					border-color: color-mix(in srgb, var(--lux-violet) 45%, transparent);
					background: var(--lux-violet-soft);
				}
				.ext-action-bar .lux-btn.active-hz {
					color: var(--lux-amber);
					border-color: color-mix(in srgb, var(--lux-amber) 45%, transparent);
					background: var(--lux-amber-soft);
				}
				.ext-action-bar .lux-btn.active-cool {
					color: var(--lux-blue);
					border-color: color-mix(in srgb, var(--lux-blue) 45%, transparent);
					background: var(--lux-blue-soft);
				}

				.ext-stage {
					width: 100%;
					flex: 1 1 auto;
					min-height: 270px;
					display: flex;
					align-items: center;
					justify-content: center;
					overflow-x: auto;
					overflow-y: hidden;
					background: var(--lux-soft);
					border: 1px solid var(--lux-line);
					border-radius: 14px;
					padding: 6px;
				}

				svg.flow-svg {
					width: 100%;
					height: auto;
					max-height: 500px;
					display: block;
					overflow: hidden;
				}

				.box-panel {
					fill: var(--lux-surface);
					stroke: var(--lux-line);
					stroke-width: 1.4;
				}
				.box-sub {
					fill: var(--lux-soft);
					stroke: var(--lux-line);
					stroke-width: 1;
				}
				.svg-title {
					fill: var(--lux-text);
					font-size: 13.5px;
					font-weight: 700;
				}
				.svg-sub {
					fill: var(--lux-muted);
					font-size: 10.5px;
					font-weight: 500;
				}
				.svg-val {
					fill: var(--lux-text);
					font-size: 13px;
					font-weight: 700;
					font-variant-numeric: tabular-nums;
				}
				.svg-val-lg {
					fill: var(--lux-text);
					font-size: 17px;
					font-weight: 700;
					font-variant-numeric: tabular-nums;
				}
				.svg-mini {
					fill: var(--lux-muted);
					font-size: 9.8px;
					font-variant-numeric: tabular-nums;
				}

				.pipe-bg {
					fill: none;
					stroke: var(--lux-line);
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
					opacity: 0.16;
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

				.fan-blades, .pump-rotor {
					transform-box: fill-box;
					transform-origin: center;
				}
				.spin-active {
					animation: luxSpin var(--fan-speed) linear infinite;
				}
				.spin-pump.spin-active {
					animation-duration: 1.8s;
				}
				.zip-trigger, .svg-clickable { cursor: pointer; }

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
					border-top: 1px solid var(--lux-line);
					padding-top: 10px;
					display: flex;
					flex-direction: column;
					gap: 8px;
				}
				.hc-toggle {
					display: inline-flex;
					align-items: center;
					gap: 7px;
					background: transparent;
					border: 0;
					padding: 2px 0;
					color: var(--lux-text);
					font: inherit;
					font-size: 12.5px;
					font-weight: 700;
					cursor: pointer;
				}
				.hc-grid {
					display: grid;
					grid-template-columns: repeat(auto-fill, minmax(195px, 1fr));
					gap: 8px;
				}
				.hc-item {
					background: var(--lux-soft);
					border: 1px solid var(--lux-line);
					border-left: 3px solid var(--lux-muted);
					border-radius: 10px;
					padding: 8px 10px;
					display: flex;
					flex-direction: column;
					gap: 5px;
					font-size: 11px;
					font-variant-numeric: tabular-nums;
				}
				.hc-item.ok { border-left-color: var(--lux-green); }
				.hc-item.hot { border-left-color: var(--lux-red); }
				.hc-item.cold { border-left-color: var(--lux-blue); }
				.hc-item.warn { border-left-color: var(--lux-amber); }

				.hc-dev-track {
					position: relative;
					height: 6px;
					border-radius: 999px;
					background: var(--lux-line);
					overflow: hidden;
				}
				.hc-dev-mid {
					position: absolute;
					left: 50%;
					top: 0;
					bottom: 0;
					width: 1.5px;
					background: var(--lux-muted);
				}
				.hc-dev-fill {
					position: absolute;
					top: 0;
					bottom: 0;
					border-radius: 999px;
				}

				/* Energie-Fußleiste */
				.energy-footer {
					border-top: 1px solid var(--lux-line);
					padding-top: 10px;
					display: grid;
					grid-template-columns: repeat(auto-fit, minmax(215px, 1fr));
					gap: 8px;
				}
				.e-card {
					background: var(--lux-soft);
					border: 1px solid var(--lux-line);
					border-radius: 12px;
					padding: 10px 12px;
					display: flex;
					flex-direction: column;
					gap: 4px;
					font-size: 11.5px;
					font-variant-numeric: tabular-nums;
					min-width: 0;
				}
				.e-title {
					font-size: 10.5px;
					font-weight: 700;
					text-transform: uppercase;
					letter-spacing: 0.4px;
					color: var(--lux-muted);
					margin-bottom: 2px;
					display: flex;
					justify-content: space-between;
					gap: 6px;
				}
				.e-val.pos { color: var(--lux-green); }
				.e-val.warn { color: var(--lux-amber); }
				.e-val.neg { color: var(--lux-red); }
				.e-val.info { color: var(--lux-blue); }

				@container (max-width: 820px) {
					.ext-card { padding: 12px; }
					.ext-legend { display: none; }
					.ext-stage { justify-content: flex-start; min-height: 290px; }
					svg.flow-svg { min-width: 660px; }
				}
				@container (max-width: 580px) {
					.energy-footer { grid-template-columns: 1fr; }
				}
				@container (max-width: 900px) {
					:host([data-hide-footer-tablet="true"]) .energy-footer { display: none !important; }
				}
				@media (pointer: coarse) and (max-width: 1366px) {
					:host([data-hide-footer-tablet="true"]) .energy-footer { display: none !important; }
				}
			</style>

			<article class="lux-card ext-card">
				<header class="lux-header" style="margin-bottom:0" data-ref="header">
					<div class="lux-symbol">${luxIcon('flow')}</div>
					<div class="lux-head">
						<h2 data-ref="title">Wärmepumpe · Service-Hydraulik</h2>
						<p class="lux-sub" data-ref="subtitle">Bestätigte Sensoren, Aktorzustände und Energiefluss</p>
					</div>
					<div class="lux-head-right">
						<div class="ext-legend">
							<span class="ext-leg-item"><span class="ext-leg-bar" style="background:var(--c-supply)"></span>Vorlauf</span>
							<span class="ext-leg-item"><span class="ext-leg-bar" style="background:var(--c-return)"></span>Rücklauf</span>
							<span class="ext-leg-item" data-ref="legZipWrap"><span class="ext-leg-bar" style="background:var(--c-zip)"></span>ZIP</span>
						</div>
						<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center" data-ref="headerBadges"></div>
					</div>
				</header>

				<div class="ext-action-bar" data-ref="actionBar">
					<button class="lux-btn" type="button" data-ref="btnForceWw">
						<span>1× Aufheizen</span>
						<span class="lux-muted lux-tiny" data-ref="btnForceWwSub"></span>
					</button>
					<button class="lux-btn" type="button" data-ref="btnZip">
						<span data-ref="btnZipLabel">ZIP Start</span>
					</button>
					<button class="lux-btn" type="button" data-ref="btnForceHz">
						<span>1× Heizen</span>
						<span class="lux-muted lux-tiny" data-ref="btnForceHzSub"></span>
					</button>
					<button class="lux-btn hidden" type="button" data-ref="btnCooling">
						<span data-ref="btnCoolingLabel">Kühlen</span>
					</button>
					<span class="lux-tiny lux-muted lux-num" style="margin-left:auto" data-ref="deviceTime"></span>
				</div>

				<div class="lux-write-feedback hidden" style="margin-top:0" data-ref="writeFeedback" role="status"></div>

				<div class="ext-stage">
					<svg class="flow-svg" viewBox="10 4 942 504" preserveAspectRatio="xMidYMid meet">
						<defs>
							<linearGradient id="luxTankWarm" x1="0" y1="0" x2="0" y2="1">
								<stop offset="0%" stop-color="#e19541" stop-opacity="0.88" />
								<stop offset="52%" stop-color="#64748b" stop-opacity="0.52" />
								<stop offset="100%" stop-color="#468cd4" stop-opacity="0.85" />
							</linearGradient>
							<linearGradient id="luxTankCool" x1="0" y1="0" x2="0" y2="1">
								<stop offset="0%" stop-color="#55b7c7" stop-opacity="0.85" />
								<stop offset="100%" stop-color="#3579bd" stop-opacity="0.8" />
							</linearGradient>
							<linearGradient id="luxDhwFill" x1="0" y1="1" x2="0" y2="0">
								<stop offset="0%" stop-color="#3579bd" />
								<stop offset="58%" stop-color="#e19541" />
								<stop offset="100%" stop-color="#b13a41" />
							</linearGradient>
							<linearGradient id="luxCoilGrad" x1="0" y1="0" x2="1" y2="0">
								<stop offset="0%" stop-color="#e19541" />
								<stop offset="100%" stop-color="#468cd4" />
							</linearGradient>
							<linearGradient id="luxRadGrad" x1="0" y1="0" x2="0" y2="1">
								<stop offset="0%" stop-color="#e19541" />
								<stop offset="100%" stop-color="#468cd4" />
							</linearGradient>
							<clipPath id="luxDhwClip">
								<rect x="744" y="64" width="112" height="170" rx="26" />
							</clipPath>
						</defs>

						<!-- ROHRLEITUNGEN: WP <-> HYDRAULIK -->
						<g>
							<path class="pipe-bg" d="M 244 148 L 418 148 L 418 186 L 444 186" />
							<path class="pipe-flow supply" data-ref="pipeMainSupply" d="M 244 148 L 418 148 L 418 186 L 444 186" />
							<path class="pipe-bg" d="M 444 260 L 346 260 L 346 364 L 244 364" />
							<path class="pipe-flow return" data-ref="pipeMainReturn" d="M 444 260 L 346 260 L 346 364 L 244 364" />
						</g>

						<!-- ROHRLEITUNGEN: HYDRAULIK <-> WARMWASSER -->
						<g data-ref="dhwPipesGroup">
							<path class="pipe-bg" d="M 490 186 L 744 186" />
							<path class="pipe-flow supply" data-ref="pipeDhwSupply" d="M 490 186 L 744 186" />
							<path class="pipe-bg" d="M 744 218 L 598 218 L 598 260 L 490 260" />
							<path class="pipe-flow return" data-ref="pipeDhwReturn" d="M 744 218 L 598 218 L 598 260 L 490 260" />
						</g>

						<!-- ROHRLEITUNGEN: MIT PUFFER -->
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

						<!-- ROHRLEITUNGEN: OHNE PUFFER -->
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

						<!-- ZIRKULATION (ZIP) -->
						<g data-ref="zipLoopGroup">
							<path class="pipe-bg" d="M 856 102 L 916 102 L 916 204 L 856 204" />
							<path class="pipe-flow zip" data-ref="pipeZipLoop" d="M 856 102 L 916 102 L 916 204 L 856 204" />
							<g class="zip-trigger" data-ref="zipTrigger">
								<title>Zirkulationspumpe (ZIP) starten / stoppen</title>
								<circle class="zip-btn-bg" cx="916" cy="153" r="20" fill="var(--lux-surface)" stroke="var(--lux-line)" stroke-width="1.6" />
								<g class="pump-rotor spin-pump" data-ref="zipRotor">
									<polygon points="916,143 925,159 907,159" fill="var(--lux-muted)" data-ref="zipIconPoly" />
								</g>
								<text x="916" y="188" text-anchor="middle" class="svg-mini" font-weight="700" data-ref="zipStateLabel">ZIP \u2013</text>
								<text x="916" y="201" text-anchor="middle" class="svg-mini" data-ref="zipExtraLabel"></text>
							</g>
						</g>

						<!-- BOX 1: WÄRMEPUMPE -->
						<g>
							<text x="130" y="24" text-anchor="middle" class="svg-title">Wärmepumpe</text>
							<text x="130" y="40" text-anchor="middle" class="svg-sub" data-ref="wpModel">Luxtronik</text>
							<rect class="box-panel" x="16" y="50" width="228" height="436" rx="14" />

							<rect class="box-sub" x="34" y="62" width="192" height="32" rx="8" />
							<text x="130" y="76" text-anchor="middle" class="svg-val" style="font-size:12px" data-ref="outsideMain">Außen: \u2013</text>
							<text x="130" y="89" text-anchor="middle" class="svg-mini" data-ref="outsideAvg">\u00d8 24 h: \u2013</text>

							<circle cx="130" cy="154" r="46" fill="var(--lux-soft)" stroke="var(--lux-line)" stroke-width="2" data-ref="fanRing" />
							<g class="fan-blades" data-ref="fanBlades">
								<ellipse cx="130" cy="130" rx="9" ry="20" fill="var(--lux-muted)" opacity="0.88" data-ref="blade1" />
								<ellipse cx="154" cy="154" rx="20" ry="9" fill="var(--lux-muted)" opacity="0.88" data-ref="blade2" />
								<ellipse cx="130" cy="178" rx="9" ry="20" fill="var(--lux-muted)" opacity="0.88" data-ref="blade3" />
								<ellipse cx="106" cy="154" rx="20" ry="9" fill="var(--lux-muted)" opacity="0.88" data-ref="blade4" />
							</g>
							<circle cx="130" cy="154" r="10" fill="var(--lux-surface)" stroke="var(--lux-line)" stroke-width="2" />

							<rect class="box-sub" x="28" y="214" width="204" height="58" rx="9" stroke="var(--c-supply)" stroke-opacity="0.55" />
							<text x="130" y="229" text-anchor="middle" class="svg-mini" font-weight="700" data-ref="wpPowerHeading">AKTUELLE LEISTUNG</text>
							<text x="130" y="246" text-anchor="middle" class="svg-val" style="font-size:11.4px; fill:var(--c-supply)" data-ref="wpThermalPower">Thermisch: \u2013</text>
							<text x="130" y="263" text-anchor="middle" class="svg-val" style="font-size:11.4px; fill:var(--lux-amber)" data-ref="wpElecPower">Elektrisch: \u2013</text>

							<g data-ref="wpTelemetryGroup">
								<rect class="box-sub" x="28" y="282" width="98" height="28" rx="7" />
								<text x="77" y="300" text-anchor="middle" class="svg-mini" font-weight="700" data-ref="wpFreq">VD: \u2013</text>
								<rect class="box-sub" x="134" y="282" width="98" height="28" rx="7" />
								<text x="183" y="300" text-anchor="middle" class="svg-mini" font-weight="700" style="fill:var(--c-supply)" data-ref="wpHotGas">HG: \u2013</text>
								<rect class="box-sub" x="28" y="317" width="98" height="28" rx="7" />
								<text x="77" y="335" text-anchor="middle" class="svg-mini" font-weight="700" data-ref="wpHd">HD: \u2013</text>
								<rect class="box-sub" x="134" y="317" width="98" height="28" rx="7" />
								<text x="183" y="335" text-anchor="middle" class="svg-mini" font-weight="700" data-ref="wpNd">ND: \u2013</text>
								<rect class="box-sub" x="28" y="354" width="204" height="32" rx="8" stroke="var(--lux-green)" stroke-opacity="0.5" />
								<text x="130" y="374" text-anchor="middle" class="svg-val" style="font-size:10.6px; fill:var(--lux-green)" data-ref="wpCopLine">Live: \u2013 · Heute: \u2013 · JAZ: \u2013</text>
								<rect class="box-sub" x="28" y="396" width="204" height="44" rx="8" />
								<text x="130" y="414" text-anchor="middle" class="svg-mini" data-ref="wpRuntimeLine1">Laufzeit VD: \u2013</text>
								<text x="130" y="430" text-anchor="middle" class="svg-mini" data-ref="wpRuntimeLine2">HZ: \u2013 · WW: \u2013</text>
							</g>
							<text x="130" y="468" text-anchor="middle" class="svg-mini" data-ref="wpExtState">\u2013</text>
						</g>

						<!-- MESS-PILLS VORLAUF / RÜCKLAUF -->
						<g>
							<rect class="box-panel" x="262" y="96" width="110" height="34" rx="8" stroke="var(--c-supply)" stroke-opacity="0.7" />
							<text x="317" y="111" text-anchor="middle" class="svg-mini" style="fill:var(--c-supply)" font-weight="700">Vorlauf (TVL)</text>
							<text x="317" y="125" text-anchor="middle" class="svg-val" style="font-size:12.5px" data-ref="valSupply">\u2013</text>

							<rect class="box-panel" x="272" y="164" width="90" height="24" rx="7" />
							<text x="317" y="180" text-anchor="middle" class="svg-mini" font-weight="700" data-ref="valFlow">\u2013 l/h</text>

							<rect class="box-sub" x="260" y="218" width="104" height="30" rx="8" />
							<text x="312" y="237" text-anchor="middle" class="svg-val" style="font-size:11.5px" data-ref="valSpread">\u0394T: \u2013</text>

							<rect class="box-panel" x="258" y="382" width="112" height="44" rx="8" stroke="var(--c-return)" stroke-opacity="0.7" />
							<text x="314" y="396" text-anchor="middle" class="svg-mini" style="fill:var(--c-return)" font-weight="700">Rücklauf (TRL)</text>
							<text x="314" y="410" text-anchor="middle" class="svg-val" style="font-size:12.5px" data-ref="valReturn">\u2013</text>
							<text x="314" y="422" text-anchor="middle" class="svg-mini" data-ref="valReturnTarget">Soll: \u2013</text>
						</g>

						<!-- BOX 2: HYDRAULIKSTATION -->
						<g>
							<text x="467" y="24" text-anchor="middle" class="svg-title">Hydraulikstation</text>
							<text x="467" y="40" text-anchor="middle" class="svg-sub" data-ref="hydSubHeader">Steuerung & Pumpen</text>
							<rect class="box-panel" x="378" y="50" width="178" height="226" rx="14" />

							<g data-ref="zweBoxGroup">
								<rect class="box-sub" x="390" y="64" width="154" height="46" rx="8" data-ref="zweRect" />
								<text x="467" y="83" text-anchor="middle" class="svg-val" style="font-size:11px" data-ref="zweStatus">Heizstab (ZWE): \u2013</text>
								<text x="467" y="100" text-anchor="middle" class="svg-mini" data-ref="zweSub">LZ: \u2013 · Abtauen: \u2013</text>
							</g>

							<g transform="translate(467, 186)">
								<circle cx="0" cy="0" r="24" fill="var(--lux-soft)" stroke="var(--lux-line)" stroke-width="1.4" />
								<polygon points="-16,-9 -16,9 0,0" fill="var(--lux-muted)" data-ref="valveLeft" />
								<polygon points="16,-9 16,9 0,0" fill="var(--lux-muted)" data-ref="valveRight" />
								<polygon points="-9,16 9,16 0,0" fill="var(--lux-muted)" data-ref="valveBottom" />
								<circle cx="0" cy="0" r="3.5" fill="var(--lux-text)" />
							</g>
							<text x="467" y="152" text-anchor="middle" class="svg-mini" font-weight="700">3-Wege-Ventil</text>

							<g transform="translate(467, 260)">
								<circle cx="0" cy="0" r="18" fill="var(--lux-surface)" stroke="var(--lux-line)" stroke-width="1.6" data-ref="hupCircle" />
								<g class="pump-rotor spin-pump" data-ref="hupRotor">
									<polygon points="-8,0 6,-8 6,8" fill="var(--lux-muted)" data-ref="hupPoly" />
								</g>
							</g>
							<text x="519" y="256" text-anchor="start" class="svg-mini" font-weight="700">HUP</text>
							<text x="519" y="269" text-anchor="start" class="svg-mini" data-ref="hupVal">\u2013</text>
						</g>

						<!-- BOX 3: PUFFERSPEICHER -->
						<g data-ref="bufferGroup">
							<rect x="382" y="314" width="116" height="146" rx="26" fill="url(#luxTankWarm)" stroke="var(--lux-line)" stroke-width="1.8" data-ref="bufferTankRect" />
							<text x="440" y="378" text-anchor="middle" class="svg-title" style="fill:#ffffff; text-shadow:0 1px 3px rgba(0,0,0,0.6)" data-ref="bufferTitle">Puffer</text>
							<text x="440" y="398" text-anchor="middle" class="svg-val" style="fill:#ffffff; font-size:13.5px; text-shadow:0 1px 3px rgba(0,0,0,0.6)" data-ref="bufferTempVal">\u2013</text>
							<text x="440" y="415" text-anchor="middle" class="svg-mini" style="fill:#f1f5f9" data-ref="bufferSubVal"></text>
						</g>

						<!-- BOX 4: WARMWASSERSPEICHER -->
						<g class="svg-clickable" data-ref="dhwGroup">
							<title>Klicken für 1× Warmwasser-Aufheizen</title>
							<text x="800" y="46" text-anchor="middle" class="svg-title">Warmwasser</text>
							<rect x="744" y="64" width="112" height="170" rx="26" fill="var(--lux-surface)" stroke="var(--lux-line)" stroke-width="1.8" />
							<g clip-path="url(#luxDhwClip)">
								<rect x="744" y="234" width="112" height="0" fill="url(#luxDhwFill)" opacity="0.72" data-ref="dhwFillRect" />
							</g>
							<path d="M 744 186 L 826 186 C 834 186 834 202 826 202 L 774 202 C 766 202 766 218 774 218 L 744 218"
								fill="none" stroke="var(--lux-muted)" stroke-width="4" stroke-linecap="round" opacity="0.45" data-ref="dhwCoilPath" />
							<text x="800" y="132" text-anchor="middle" class="svg-val-lg" style="fill:#ffffff; text-shadow:0 1px 4px rgba(0,0,0,0.75)" data-ref="dhwTempBig">\u2013</text>
							<text x="800" y="152" text-anchor="middle" class="svg-mini" style="fill:#f8fafc; font-weight:600; text-shadow:0 1px 3px rgba(0,0,0,0.65)" data-ref="dhwTargetLbl">Soll: \u2013</text>

							<rect class="box-sub" x="596" y="72" width="136" height="84" rx="10" />
							<text x="664" y="92" text-anchor="middle" class="svg-mini" font-weight="700" data-ref="dhwStatusTxt">\u2013</text>
							<text x="664" y="112" text-anchor="middle" class="svg-val" style="font-size:12.5px" data-ref="dhwTempSide">\u2013</text>
							<text x="664" y="129" text-anchor="middle" class="svg-mini" data-ref="dhwEnergyTxt">Wärme WW: \u2013</text>
							<text x="664" y="145" text-anchor="middle" class="svg-mini" data-ref="dhwZipInfo">ZIP: \u2013</text>
						</g>

						<!-- BOX 5: HEIZKREIS 1 -->
						<g class="svg-clickable" data-ref="hc1Group">
							<title>Klicken für 1× Heizen</title>
							<rect class="box-panel" x="588" y="280" width="174" height="146" rx="13" />
							<text x="675" y="299" text-anchor="middle" class="svg-title" style="font-size:12.5px" data-ref="hc1Title">Fußbodenheizung</text>
							<text x="675" y="319" text-anchor="middle" class="svg-val" style="font-size:15px; fill:var(--lux-blue)" data-ref="hc1Temp">\u2013</text>
							<text x="675" y="335" text-anchor="middle" class="svg-mini" data-ref="hc1Sub1">Soll: \u2013</text>
							<text x="675" y="349" text-anchor="middle" class="svg-mini" data-ref="hc1Sub2"></text>
							<g data-ref="hc1IconFloor">
								<path d="M 616 410 L 616 368 L 634 368 L 634 402 L 652 402 L 652 368 L 670 368 L 670 402 L 688 402 L 688 368 L 706 368 L 706 402 L 732 402 L 732 410"
									fill="none" stroke="url(#luxCoilGrad)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" opacity="0.88" />
							</g>
							<g class="hidden" data-ref="hc1IconRad">
								<rect x="626" y="364" width="14" height="46" rx="4" fill="url(#luxRadGrad)" />
								<rect x="647" y="364" width="14" height="46" rx="4" fill="url(#luxRadGrad)" />
								<rect x="668" y="364" width="14" height="46" rx="4" fill="url(#luxRadGrad)" />
								<rect x="689" y="364" width="14" height="46" rx="4" fill="url(#luxRadGrad)" />
								<rect x="710" y="364" width="14" height="46" rx="4" fill="url(#luxRadGrad)" />
							</g>
							<circle cx="632" cy="442" r="10" fill="var(--lux-surface)" stroke="var(--lux-line)" stroke-width="1.3" />
							<polygon points="632,436 637,446 627,446" fill="var(--lux-muted)" data-ref="hc1PumpPoly" />
						</g>

						<!-- BOX 6: HEIZKREIS 2 -->
						<g class="svg-clickable" data-ref="hc2Group">
							<title>Klicken für 1× Heizen</title>
							<rect class="box-panel" x="774" y="280" width="170" height="146" rx="13" />
							<text x="859" y="299" text-anchor="middle" class="svg-title" style="font-size:12.5px" data-ref="hc2Title">Heizkörper OG</text>
							<text x="859" y="319" text-anchor="middle" class="svg-val" style="font-size:15px; fill:var(--lux-blue)" data-ref="hc2Temp">\u2013</text>
							<text x="859" y="335" text-anchor="middle" class="svg-mini" data-ref="hc2Sub1">Soll: \u2013</text>
							<text x="859" y="349" text-anchor="middle" class="svg-mini" data-ref="hc2Sub2"></text>
							<g class="hidden" data-ref="hc2IconFloor">
								<path d="M 802 410 L 802 368 L 820 368 L 820 402 L 838 402 L 838 368 L 856 368 L 856 402 L 874 402 L 874 368 L 892 368 L 892 402 L 916 402 L 916 410"
									fill="none" stroke="url(#luxCoilGrad)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" opacity="0.88" />
							</g>
							<g data-ref="hc2IconRad">
								<rect x="810" y="364" width="14" height="46" rx="4" fill="url(#luxRadGrad)" />
								<rect x="831" y="364" width="14" height="46" rx="4" fill="url(#luxRadGrad)" />
								<rect x="852" y="364" width="14" height="46" rx="4" fill="url(#luxRadGrad)" />
								<rect x="873" y="364" width="14" height="46" rx="4" fill="url(#luxRadGrad)" />
								<rect x="894" y="364" width="14" height="46" rx="4" fill="url(#luxRadGrad)" />
							</g>
							<circle cx="818" cy="442" r="10" fill="var(--lux-surface)" stroke="var(--lux-line)" stroke-width="1.3" />
							<polygon points="818,436 823,446 813,446" fill="var(--lux-muted)" data-ref="hc2PumpPoly" />
						</g>

						<text x="942" y="502" text-anchor="end" class="svg-mini" data-ref="hcEnergyBadge">Wärme Heizung: \u2013</text>
					</svg>
				</div>

				<!-- Einzel-Heizkreisläufe -->
				<div class="hc-section hidden" data-ref="hcSection">
					<div class="lux-split">
						<button class="hc-toggle" type="button" data-ref="hcToggle">
							<span data-ref="hcChevron">\u25be</span>
							<span>Heizkreisläufe</span>
							<span class="lux-tiny lux-muted lux-num" data-ref="hcSummaryTxt">\u2013</span>
						</button>
						<div class="lux-segments">
							<button type="button" data-ref="btnHcLive" aria-pressed="true">Live</button>
							<button type="button" data-ref="btnHcSnap" aria-pressed="false">Snapshot</button>
						</div>
					</div>
					<div class="hc-grid" data-ref="hcGrid"></div>
				</div>

				<!-- Energie-, PV- & Zähler-Fußleiste -->
				<div class="energy-footer hidden" data-ref="energyFooter">
					<div class="e-card hidden" data-ref="cardPv">
						<div class="e-title">
							<span>PV & Haus-Bilanz</span>
							<span data-ref="pvPhaseTxt">\u2013</span>
						</div>
						<div class="lux-row" style="padding:4px 0" data-ref="pvProdRow"><span>PV-Erzeugung</span><strong class="e-val warn" data-ref="pvProdVal">\u2013</strong></div>
						<div class="lux-row" style="padding:4px 0"><span data-ref="pvGridLbl">Netz</span><strong class="e-val" data-ref="pvGridVal">\u2013</strong></div>
						<div class="lux-row" style="padding:4px 0"><span>Regelbilanz (gesamt)</span><strong class="e-val" data-ref="pvSurplusVal">\u2013</strong></div>
					</div>

					<div class="e-card hidden" data-ref="cardBattery">
						<div class="e-title">
							<span>Batteriespeicher</span>
							<span data-ref="batStateTxt">\u2013</span>
						</div>
						<div class="lux-row" style="padding:4px 0" data-ref="batSocRow"><span>Ladezustand (SOC)</span><strong class="e-val info" data-ref="batSocVal">\u2013</strong></div>
						<div class="lux-row" style="padding:4px 0"><span>Leistung</span><strong class="e-val" data-ref="batPowerVal">\u2013</strong></div>
					</div>

					<div class="e-card" data-ref="cardMeters">
						<div class="e-title">
							<span>Energie- & Zählerstände</span>
							<span data-ref="meterBadge">WP</span>
						</div>
						<div class="lux-row" style="padding:4px 0"><span>Wärme ges. (HZ / WW)</span><strong class="e-val warn" data-ref="meterThermalVal">\u2013</strong></div>
						<div class="lux-row" style="padding:4px 0"><span>WP-Strom gesamt</span><strong class="e-val" data-ref="meterElecVal">\u2013</strong></div>
						<div class="lux-row hidden" style="padding:4px 0" data-ref="meterImportRow"><span>1.8.0 Netzbezug</span><strong class="e-val warn" data-ref="meterImportVal">\u2013</strong></div>
						<div class="lux-row hidden" style="padding:4px 0" data-ref="meterExportRow"><span>2.8.0 Einspeisung</span><strong class="e-val pos" data-ref="meterExportVal">\u2013</strong></div>
					</div>
				</div>

				<footer class="lux-footer">
					<span data-ref="footerQuality">Service-Ansicht · bestätigte Sensor- und Aktorzustände</span>
					<span data-ref="footerAge">Messwertalter \u2013</span>
				</footer>
			</article>
		`;
		this.shadowRoot.appendChild(tpl.content.cloneNode(true));
	}

	_collectRefs() {
		super._collectRefs();
		const r = this._refs;

		if (r.btnForceWw) {
			r.btnForceWw.addEventListener('click', () => void this._executeQuickAction('force-ww'));
		}
		if (r.dhwGroup) {
			r.dhwGroup.addEventListener('click', () => void this._executeQuickAction('force-ww'));
		}
		if (r.btnForceHz) {
			r.btnForceHz.addEventListener('click', () => void this._executeQuickAction('force-hz'));
		}
		if (r.hc1Group) {
			r.hc1Group.addEventListener('click', () => void this._executeQuickAction('force-hz'));
		}
		if (r.hc2Group) {
			r.hc2Group.addEventListener('click', () => void this._executeQuickAction('force-hz'));
		}
		if (r.btnZip) {
			r.btnZip.addEventListener('click', () => void this._executeQuickAction('zip'));
		}
		if (r.zipTrigger) {
			r.zipTrigger.addEventListener('click', () => void this._executeQuickAction('zip'));
		}
		if (r.btnCooling) {
			r.btnCooling.addEventListener('click', () => void this._executeQuickAction('cooling'));
		}
		if (r.hcToggle) {
			r.hcToggle.addEventListener('click', () => {
				this._circuitsOpen = !this._circuitsOpen;
				this._scheduleUpdate();
			});
		}
		if (r.btnHcLive) {
			r.btnHcLive.addEventListener('click', () => {
				this._hcViewMode = 'live';
				this._lastHcGridSig = '';
				this._scheduleUpdate();
			});
		}
		if (r.btnHcSnap) {
			r.btnHcSnap.addEventListener('click', () => {
				this._hcViewMode = 'snapshot';
				this._lastHcGridSig = '';
				this._scheduleUpdate();
			});
		}
	}

	_applyVisualSettings(isConfirmedRunning) {
		const cfg = this._settings || {};
		this.setAttribute('data-animate', cfg.animateFlow !== false && isConfirmedRunning ? 'true' : 'false');
		this.setAttribute('data-hide-footer-tablet', cfg.hideEnergyFooterOnTablet === true ? 'true' : 'false');

		this.style.setProperty('--c-supply', String(cfg.colorSupply || LUX_COLORS.heat));
		this.style.setProperty('--c-return', String(cfg.colorReturn || LUX_COLORS.water));
		this.style.setProperty('--c-defrost', String(cfg.colorDefrost || LUX_COLORS.defrost));
		this.style.setProperty('--c-cooling', String(cfg.colorCooling || '#2b9ea8'));
		this.style.setProperty('--c-zip', String(cfg.colorZip || LUX_COLORS.override));

		const freq = this._getConfirmedNum('pumpFreq', { staleAfterSec: 0 });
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

	_resolveCircuitDisplay(slotIdx, hcData, cfg, isOffline) {
		const isFirst = slotIdx === 1;
		const labelCfg = String(cfg[isFirst ? 'hcCircuit1Label' : 'hcCircuit2Label'] || '').trim();
		const manifoldFilter = String(cfg[isFirst ? 'hcCircuit1Manifold' : 'hcCircuit2Manifold'] || '')
			.trim()
			.toLowerCase();
		const iconType = cfg[isFirst ? 'hcCircuit1Type' : 'hcCircuit2Type'] || (isFirst ? 'floor' : 'radiator');

		const manifolds = !isOffline && Array.isArray(hcData?.manifolds) ? hcData.manifolds : [];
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
			const mSup = isLive ? matchedManifold.supplyTemp : matchedManifold.stableSupplyTemp;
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
				.map(c => this._toNum(isLive ? c.liveRoomTemp : c.stableRoomTemp))
				.filter(val => val !== null);
			const avgRoom = roomTemps.length > 0 ? roomTemps.reduce((a, b) => a + b, 0) / roomTemps.length : null;

			const sub1Parts = [];
			if (mSup !== null && mSup !== undefined) {
				sub1Parts.push(`VL ${this._fmtDe(mSup, 1, '°C')}`);
			}
			if (mFlow !== null) {
				sub1Parts.push(this._fmtDe(mFlow, 1, 'l/min'));
			}

			const sub2Parts = [];
			if (avgRoom !== null) {
				sub2Parts.push(`\u00d8 Raum ${this._fmtDe(avgRoom, 1, '°C')}`);
			}
			if (matchedManifold.circuitCount > 0) {
				sub2Parts.push(`${matchedManifold.circuitCount} Kreise`);
			}

			return {
				title: labelCfg || `Verteiler ${matchedManifold.name}`,
				mainTemp: mRet !== null && mRet !== undefined ? this._fmtDe(mRet, 1, '°C') : this._fmtDe(mSup, 1, '°C'),
				sub1:
					sub1Parts.join(' · ') ||
					`Soll ${this._fmtDe(this._getConfirmedNum('returnTarget', { staleAfterSec: 0 }), 1, '°C')}`,
				sub2: sub2Parts.join(' · '),
				iconType,
			};
		}

		const rl = isOffline ? null : this._getConfirmedNum('returnTemp', { staleAfterSec: 0 });
		const rlSoll = isOffline ? null : this._getConfirmedNum('returnTarget', { staleAfterSec: 0 });
		const room = isOffline ? null : this._getConfirmedNum('roomTemp', { staleAfterSec: 0 });
		const roomSoll = isOffline ? null : this._getConfirmedNum('roomTarget', { staleAfterSec: 0 });
		const totalFlowLpm = isOffline ? null : this._toNum(hcData?.totalFlowLpm);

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

	_updateCircuitDetails(hcData, rawSummary, isOffline) {
		const r = this._refs;
		const cfg = this._settings || {};
		if (!r?.hcSection || !r.hcGrid) {
			return;
		}

		const showSection = cfg.showCircuitDetails !== false && !isOffline;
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
			(Number(hcData.lastStableSnapshotTs) > 0 && circuits.some(c => this._toNum(c.stableReturnTemp) !== null));
		const isLive = this._hcViewMode === 'live' || !hasSnapshot;

		if (r.btnHcLive) {
			r.btnHcLive.setAttribute('aria-pressed', String(this._hcViewMode === 'live'));
		}
		if (r.btnHcSnap) {
			r.btnHcSnap.setAttribute('aria-pressed', String(this._hcViewMode === 'snapshot'));
			r.btnHcSnap.disabled = !hasSnapshot;
		}
		if (r.hcChevron) {
			r.hcChevron.textContent = this._circuitsOpen ? '\u25be' : '\u25b8';
		}

		const avgRet = isLive
			? (hcData.liveAvgCircuitReturn ?? hcData.avgCircuitReturn)
			: (hcData.stableAvgCircuitReturn ?? hcData.avgCircuitReturn);
		const maxDiff = isLive
			? (hcData.liveMaxReturnSpread ?? hcData.maxReturnSpread)
			: (hcData.stableMaxReturnSpread ?? hcData.maxReturnSpread);
		const totFlow = this._toNum(isLive ? hcData.totalFlowLpm : (hcData.stableTotalFlowLpm ?? hcData.totalFlowLpm));

		const sumParts = [`${circuits.length} Kreise`];
		if (!hasSnapshot && this._hcViewMode === 'snapshot') {
			sumParts.push('Live-Fallback');
		}
		if (avgRet !== null && avgRet !== undefined) {
			sumParts.push(`\u00d8 RL ${this._fmtDe(avgRet, 1, '°C')}`);
		}
		if (maxDiff !== null && maxDiff !== undefined) {
			sumParts.push(`Diff ${this._fmtDe(maxDiff, 1, 'K')}`);
		}
		if (totFlow !== null) {
			sumParts.push(this._fmtDe(totFlow, 1, 'l/min'));
		}
		if (r.hcSummaryTxt) {
			r.hcSummaryTxt.textContent = sumParts.join(' · ');
		}

		r.hcGrid.classList.toggle('hidden', !this._circuitsOpen);
		if (!this._circuitsOpen) {
			return;
		}

		const gridSig = `${String(rawSummary || '')}|${isLive}`;
		if (gridSig === this._lastHcGridSig) {
			return;
		}
		this._lastHcGridSig = gridSig;

		const frag = document.createDocumentFragment();
		for (const c of circuits) {
			const retVal = isLive ? this._toNum(c.liveReturnTemp) : this._toNum(c.stableReturnTemp);
			const spreadVal = isLive ? this._toNum(c.liveSpread) : this._toNum(c.stableSpread);
			const devVal = this._toNum(isLive ? (c.liveDeviationToAvg ?? c.deviationToAvg) : c.deviationToAvg);
			// Strikt getrennt: im Snapshot keine Live-Raumtemperatur erfinden
			const roomVal = this._toNum(isLive ? c.liveRoomTemp : c.stableRoomTemp);
			const flowVal = this._toNum(c.currentFlowLpm);

			const stCode =
				!isLive && retVal === null
					? 'waiting_cycle'
					: String((isLive ? (c.liveStatus ?? c.status) : c.status) || 'no_data');
			const stMeta = CIRCUIT_STATUS_META[stCode] || CIRCUIT_STATUS_META.no_data;

			const card = document.createElement('div');
			card.className = `hc-item ${stMeta.cls}`;
			card.title = String((isLive ? c.liveRecommendation : c.recommendation) || '');

			const top = document.createElement('div');
			top.className = 'lux-split';
			const nameEl = document.createElement('strong');
			nameEl.textContent = c.manifold ? `${c.manifold} · ${c.name}` : String(c.name || 'Kreis');
			const badgeEl = document.createElement('span');
			badgeEl.className = 'lux-tiny lux-muted';
			badgeEl.textContent = stMeta.short;
			top.appendChild(nameEl);
			top.appendChild(badgeEl);
			card.appendChild(top);

			const m1 = document.createElement('div');
			m1.className = 'lux-split lux-muted';
			const leftM = document.createElement('span');
			leftM.textContent = `RL ${this._fmtDe(retVal, 1, '°C')} · \u0394T ${this._fmtDe(spreadVal, 1, 'K')}`;
			const rightM = document.createElement('span');
			rightM.textContent = devVal !== null ? `${devVal > 0 ? '+' : ''}${this._fmtDe(devVal, 1, 'K')}` : '\u2013';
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
				const pct = Math.max(3, (Math.abs(clamped) / 3) * 50);
				const fill = document.createElement('div');
				fill.className = 'hc-dev-fill';
				fill.style.width = `${pct.toFixed(1)}%`;
				fill.style.left = clamped >= 0 ? '50%' : `${(50 - pct).toFixed(1)}%`;
				fill.style.backgroundColor =
					Math.abs(devVal) < 0.6 ? '#30a585' : devVal > 0 ? LUX_COLORS.heat : LUX_COLORS.water;
				track.appendChild(fill);
			}
			card.appendChild(track);

			if (roomVal !== null || flowVal !== null) {
				const m2 = document.createElement('div');
				m2.className = 'lux-split lux-tiny lux-muted';
				const s1 = document.createElement('span');
				s1.textContent = flowVal !== null ? this._fmtDe(flowVal, 1, 'l/min') : '';
				const s2 = document.createElement('span');
				const rTarget = this._toNum(c.roomTarget);
				s2.textContent =
					roomVal !== null
						? rTarget !== null
							? `Raum ${this._fmtDe(roomVal, 1)} / ${this._fmtDe(rTarget, 1, '°C')}`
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

	_updateEnergyFooter(pvSnap, isOffline) {
		const r = this._refs;
		const cfg = this._settings || {};
		if (!r?.energyFooter) {
			return;
		}
		if (cfg.showEnergyFooter === false) {
			r.energyFooter.classList.add('hidden');
			return;
		}
		r.energyFooter.classList.remove('hidden');

		const pvEnabled = !isOffline && Boolean(pvSnap && pvSnap.enabled);
		const pvFresh = pvSnap?.sensors?.mandatoryFresh !== false;

		if (r.cardPv) {
			r.cardPv.classList.toggle('hidden', !pvEnabled);
			if (pvEnabled) {
				const s = pvSnap.surplus || {};
				const prodW = this._toNum(s.pvProductionW);
				const netGridW = pvFresh ? this._toNum(s.netGridW) : null;
				const totalSurplusW = pvFresh ? this._toNum(s.totalSurplusW) : null;

				if (r.pvPhaseTxt) {
					r.pvPhaseTxt.textContent = !pvFresh
						? 'Sensor veraltet'
						: pvSnap.boost?.active
							? 'Boost aktiv'
							: String(pvSnap.phase || '');
				}
				if (r.pvProdRow && r.pvProdVal) {
					r.pvProdRow.classList.toggle('hidden', prodW === null);
					if (prodW !== null) {
						r.pvProdVal.textContent = this._fmtShortW(prodW);
					}
				}
				if (r.pvGridLbl && r.pvGridVal) {
					if (netGridW === null) {
						r.pvGridLbl.textContent = 'Netz';
						r.pvGridVal.textContent = '\u2013';
						r.pvGridVal.className = 'e-val';
					} else if (netGridW < 0) {
						r.pvGridLbl.textContent = 'Netzbezug';
						r.pvGridVal.textContent = this._fmtShortW(Math.abs(netGridW));
						r.pvGridVal.className = 'e-val warn';
					} else {
						r.pvGridLbl.textContent = 'Einspeisung';
						r.pvGridVal.textContent = this._fmtShortW(netGridW);
						r.pvGridVal.className = 'e-val pos';
					}
				}
				if (r.pvSurplusVal) {
					r.pvSurplusVal.textContent = this._fmtShortW(totalSurplusW, true);
					r.pvSurplusVal.className = `e-val ${totalSurplusW !== null && totalSurplusW > 0 ? 'pos' : ''}`;
				}
			}
		}

		const batConfigured = !isOffline && Boolean(pvSnap?.sensors?.batteryConfigured);
		const batSoc = isOffline ? null : this._getForeignNum('batterySoc', 300);
		const showBat = batConfigured || batSoc !== null;
		if (r.cardBattery) {
			r.cardBattery.classList.toggle('hidden', !showBat);
			if (showBat) {
				const batFresh = pvSnap?.sensors?.batteryFresh !== false;
				const batW = batFresh ? this._toNum(pvSnap?.surplus?.netBatteryW) : null;
				if (r.batSocRow && r.batSocVal) {
					r.batSocRow.classList.toggle('hidden', batSoc === null);
					if (batSoc !== null) {
						r.batSocVal.textContent = `${Math.round(batSoc)} %`;
						r.batSocVal.className = `e-val ${batSoc <= 15 ? 'neg' : batSoc >= 80 ? 'pos' : 'info'}`;
					}
				}
				if (r.batPowerVal && r.batStateTxt) {
					if (batW === null) {
						r.batStateTxt.textContent = batFresh ? 'Keine Daten' : 'Veraltet';
						r.batPowerVal.textContent = '\u2013';
						r.batPowerVal.className = 'e-val';
					} else if (Math.abs(batW) < 15) {
						r.batStateTxt.textContent = 'Standby';
						r.batPowerVal.textContent = '0 W';
						r.batPowerVal.className = 'e-val';
					} else if (batW > 0) {
						r.batStateTxt.textContent = 'Lädt';
						r.batPowerVal.textContent = `+${this._fmtShortW(batW)}`;
						r.batPowerVal.className = 'e-val pos';
					} else {
						r.batStateTxt.textContent = 'Entlädt';
						r.batPowerVal.textContent = this._fmtShortW(batW);
						r.batPowerVal.className = 'e-val warn';
					}
				}
			}
		}

		const thHz = isOffline ? null : this._getConfirmedNum('thermalHz', { staleAfterSec: 0 });
		const thWw = isOffline ? null : this._getConfirmedNum('thermalWw', { staleAfterSec: 0 });
		const thTot = isOffline
			? null
			: (this._getForeignNum('adapterExtThermalKwh', 0) ??
				this._getConfirmedNum('thermalTotal', { staleAfterSec: 0 }));
		const elTot = isOffline
			? null
			: (this._getForeignNum('adapterExtElecKwh', 0) ??
				this._getConfirmedNum('energyTotal', { staleAfterSec: 0 }));
		const impKwh = isOffline ? null : this._getForeignNum('meterImport', 0);
		const expKwh = isOffline ? null : this._getForeignNum('meterExport', 0);

		if (r.meterThermalVal) {
			if (thTot !== null) {
				const split = thHz !== null && thWw !== null ? ` (${Math.round(thHz)} / ${Math.round(thWw)})` : '';
				r.meterThermalVal.textContent = `${this._fmtDe(thTot, 1, 'kWh')}${split}`;
			} else {
				r.meterThermalVal.textContent = '\u2013';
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
		if (!r?.title) {
			return;
		}

		const cfg = this._settings || {};
		const prefix = this._getInstancePrefix();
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
		const modeMeta =
			modeCode !== null && MODE_META[modeCode] ? MODE_META[modeCode] : { label: 'Unbekannt', quality: 'missing' };

		// Bestätigte dreiwertige Aktorzustände (keine Ableitung aus VD1!)
		const vd1 = isOffline ? null : this._getBoolTriState('vd1', { staleAfterSec: 0 });
		const hupOut = isOffline ? null : this._getBoolTriState('hupOut', { staleAfterSec: 0 });
		const bupOut = isOffline ? null : this._getBoolTriState('bupOut', { staleAfterSec: 0 });
		const venOut = isOffline ? null : this._getBoolTriState('venOut', { staleAfterSec: 0 });
		const avOut = isOffline ? null : this._getBoolTriState('avOut', { staleAfterSec: 0 });
		const zw1Out = isOffline ? null : this._getBoolTriState('zw1Out', { staleAfterSec: 0 });
		const zipState = isOffline ? null : this._getBoolTriState('zipActive', { staleAfterSec: 0 });
		const pvBoostOn = isOffline ? null : this._getBoolTriState('pvBoost', { staleAfterSec: 0 });

		const isHeating = modeCode === 0;
		const isDefrost = !isOffline && (modeCode === 4 || avOut === true);
		const isCooling = !isOffline && !isDefrost && modeCode === 7;
		const isDhw =
			!isOffline &&
			!isDefrost &&
			!isCooling &&
			(modeCode === 1 || (bupOut === true && !isHeating && modeCode !== 5));
		const isZwe = !isOffline && (zw1Out === true || modeCode === 6);
		const isConfirmedFlow = !isOffline && !isStale && (vd1 === true || hupOut === true || isZwe || isDefrost);

		this._applyVisualSettings(isConfirmedFlow);

		// Header & Badges
		if (r.header) {
			r.header.classList.toggle('hidden', cfg.showHeader === false);
		}
		r.title.textContent = String(cfg.title || 'Wärmepumpe · Service-Hydraulik');
		if (r.subtitle) {
			r.subtitle.textContent = !prefix
				? 'Bitte Adapter-Instanz in den Einstellungen wählen'
				: connState === false
					? `${prefix} · Keine Verbindung zur Wärmepumpe`
					: isStale
						? `${prefix} · Messwerte veraltet`
						: 'Bestätigte Sensoren, Aktorzustände und Energiefluss';
		}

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

		if (r.headerBadges) {
			const badges = [];
			if (pvBoostOn === true) {
				badges.push(luxBadge('warn', 'PV-Boost'));
			}
			if (activeOverride) {
				badges.push(luxBadge('violet', activeOverride));
			}
			badges.push(
				luxBadge(
					isOffline ? 'missing' : isStale ? 'stale' : modeMeta.quality,
					isOffline ? 'Offline' : isStale ? 'Veraltet' : modeMeta.label,
				),
			);
			r.headerBadges.innerHTML = badges.join('');
		}
		if (r.deviceTime) {
			const dt = isOffline
				? ''
				: String(this._getStateMeta('deviceTime', { staleAfterSec: 0 }).confirmedVal || '').trim();
			r.deviceTime.textContent = dt;
		}
		if (r.legZipWrap) {
			r.legZipWrap.classList.toggle('hidden', cfg.showZip === false || cfg.showDhw === false);
		}

		// Schnellaktionen
		const wwIst = isOffline ? null : this._getConfirmedNum('wwTemp', { staleAfterSec: 0 });
		const wwSoll = isOffline ? null : this._getConfirmedNum('wwTarget', { staleAfterSec: 0 });
		const rlIst = isOffline ? null : this._getConfirmedNum('returnTemp', { staleAfterSec: 0 });
		const zipRem = isOffline ? null : this._getConfirmedNum('zipRemaining', { staleAfterSec: 0 });
		const zipActMeta = this._getStateMeta('zipAction', { staleAfterSec: 0 });
		const zipStopPending =
			zipActMeta.isPending && this._toTriBool(zipActMeta.requestedVal) === false && zipState === true;

		const coolModeVal = isOffline ? null : this._getConfirmedNum('coolingMode', { staleAfterSec: 0 });
		const coolStatusVal = isOffline ? null : this._getConfirmedNum('coolingStatus', { staleAfterSec: 0 });
		const hasCooling =
			coolModeVal !== null ||
			(coolStatusVal !== null && coolStatusVal > 0) ||
			(this._getConfirmedNum('thermalCooling', { staleAfterSec: 0 }) ?? 0) > 0 ||
			isCooling;

		const showWwAct = cfg.actionWarmwater !== false && cfg.showDhw !== false;
		const showZipAct = cfg.actionZip !== false && cfg.showDhw !== false && cfg.showZip !== false;
		const showHzAct = cfg.actionHeating !== false;
		const showCoolAct = cfg.actionCooling !== false && hasCooling;
		const anyActionVisible = cfg.showActions !== false && (showWwAct || showZipAct || showHzAct || showCoolAct);
		const canAct = this._canAct(true) && !isOffline && !isStale;

		if (r.actionBar) {
			r.actionBar.classList.toggle('hidden', !anyActionVisible);
		}
		if (r.btnForceWw) {
			r.btnForceWw.classList.toggle('hidden', !showWwAct);
			r.btnForceWw.classList.toggle('active-ww', isDhw && vd1 === true);
			r.btnForceWw.disabled = !canAct;
		}
		if (r.btnForceWwSub) {
			r.btnForceWwSub.textContent = wwIst !== null ? this._fmtDe(wwIst, 1, '°C') : '';
		}
		if (r.btnZip) {
			r.btnZip.classList.toggle('hidden', !showZipAct);
			r.btnZip.classList.toggle('active-zip', zipState === true);
			r.btnZip.disabled = !canAct;
		}
		if (r.btnZipLabel) {
			r.btnZipLabel.textContent = zipStopPending
				? 'ZIP Stopp offen …'
				: zipState === true
					? zipRem !== null && zipRem > 0
						? `ZIP Stopp (${this._fmtSec(zipRem)})`
						: 'ZIP Stopp'
					: 'ZIP Start';
		}
		if (r.btnForceHz) {
			r.btnForceHz.classList.toggle('hidden', !showHzAct);
			r.btnForceHz.classList.toggle('active-hz', isHeating && vd1 === true);
			r.btnForceHz.disabled = !canAct;
		}
		if (r.btnForceHzSub) {
			r.btnForceHzSub.textContent = rlIst !== null ? `RL ${this._fmtDe(rlIst, 1, '°C')}` : '';
		}
		if (r.btnCooling) {
			r.btnCooling.classList.toggle('hidden', !showCoolAct);
			r.btnCooling.classList.toggle('active-cool', (coolModeVal ?? 0) > 0 || isCooling);
			r.btnCooling.disabled = !canAct;
		}
		if (r.btnCoolingLabel) {
			r.btnCoolingLabel.textContent = (coolModeVal ?? 0) > 0 ? 'Kühlen: Auto' : 'Kühlen: Aus';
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

		// Außeneinheit / WP-Box
		if (r.wpModel) {
			const hpType = isOffline
				? ''
				: String(this._getStateMeta('hpType', { staleAfterSec: 0 }).confirmedVal || '').trim();
			r.wpModel.textContent = hpType || 'Luxtronik';
		}
		if (r.outsideMain) {
			r.outsideMain.textContent = `Außen: ${this._fmtDe(isOffline ? null : this._getConfirmedNum('outsideTemp', { staleAfterSec: 0 }), 1, '°C')}`;
		}
		if (r.outsideAvg) {
			r.outsideAvg.textContent = `\u00d8 24 h: ${this._fmtDe(isOffline ? null : this._getConfirmedNum('outsideAvg', { staleAfterSec: 0 }), 1, '°C')}`;
		}

		const fanRunning = !isOffline && !isStale && venOut === true;
		if (r.fanBlades) {
			r.fanBlades.classList.toggle('spin-active', fanRunning);
		}
		const bladeColor = isDefrost ? LUX_COLORS.defrost : fanRunning ? '#30a585' : 'var(--lux-muted)';
		for (const k of ['blade1', 'blade2', 'blade3', 'blade4']) {
			if (r[k]) {
				r[k].setAttribute('fill', bladeColor);
			}
		}
		if (r.fanRing) {
			r.fanRing.setAttribute('stroke', fanRunning ? bladeColor : 'var(--lux-line)');
		}

		// Leistungs- & Qualitätsauswertung (Fix W01: explizite Einheiten, zentrale live_quality_json)
		const pvRaw = isOffline ? null : this._getStateMeta('pvStatusJson', { staleAfterSec: 0 }).confirmedVal;
		const pvSnap = this._parseJson(pvRaw, null);
		const hcRaw = isOffline ? null : this._getStateMeta('circuitsSummaryJson', { staleAfterSec: 0 }).confirmedVal;
		const hcData = this._parseJson(hcRaw, null);

		const liveQual = this._readLiveQuality();
		const isRunning = !isOffline && !isStale && (vd1 === true || zw1Out === true);

		const extThermalUnit =
			cfg.thermalPowerUnit === 'kW' || cfg.thermalPowerUnit === 'W'
				? cfg.thermalPowerUnit
				: this._foreignUnits.thermalPowerExt || 'W';
		const extElecUnit =
			cfg.elecPowerUnit === 'kW' || cfg.elecPowerUnit === 'W'
				? cfg.elecPowerUnit
				: this._foreignUnits.elecPowerExt || 'W';
		const adapterWpUnit = this._adapterEnergyCfg?.wpPowerUnit || this._foreignUnits.adapterWpPower || 'W';

		const extThermalW = isOffline
			? null
			: this._toWatts(this._getForeignNum('thermalPowerExt', 300), extThermalUnit);
		const internalHeatW = isOffline
			? null
			: this._toWatts(this._getConfirmedNum('heatPower', { staleAfterSec: 0 }), 'W');
		const liveCentralThermalW =
			isOffline || liveQual.stale
				? null
				: this._toWatts(this._getConfirmedNum('liveThermalPower', { staleAfterSec: 0 }), 'W');

		const hasDirectHeat =
			(extThermalW !== null && extThermalW > 0) || (internalHeatW !== null && internalHeatW > 0);
		const allowApproxHeat = cfg.showApproxThermal === true || !liveQual.isEstimated;

		const heatW = isRunning
			? extThermalW !== null && extThermalW > 0
				? extThermalW
				: internalHeatW !== null && internalHeatW > 0
					? internalHeatW
					: allowApproxHeat && liveCentralThermalW !== null && liveCentralThermalW > 0
						? liveCentralThermalW
						: null
			: null;
		const isHeatEstimated = isRunning && !hasDirectHeat && heatW !== null && liveQual.isEstimated;

		const extElecW = isOffline ? null : this._toWatts(this._getForeignNum('elecPowerExt', 300), extElecUnit);
		const liveCentralElecW =
			isOffline || liveQual.stale
				? null
				: this._toWatts(this._getConfirmedNum('liveElectricalPower', { staleAfterSec: 0 }), 'W');
		const adapterWpW = isOffline ? null : this._toWatts(this._getForeignNum('adapterWpPower', 300), adapterWpUnit);
		const pvWpW =
			!isOffline && pvSnap?.sensors?.wpConfigured && pvSnap?.sensors?.wpFresh !== false
				? this._toWatts(pvSnap?.surplus?.wpPowerW, 'W')
				: null;
		const internalElecW = isOffline
			? null
			: this._toWatts(this._getConfirmedNum('elecPower', { staleAfterSec: 0 }), 'W');

		const elecW = extElecW ?? liveCentralElecW ?? adapterWpW ?? pvWpW ?? internalElecW;

		if (r.wpPowerHeading) {
			r.wpPowerHeading.textContent = liveQual.label
				? `LEISTUNG · ${liveQual.label.toUpperCase()}`
				: 'AKTUELLE LEISTUNG';
		}
		if (r.wpThermalPower) {
			const lbl = isCooling ? 'Kälte' : 'Thermisch';
			const mark = isHeatEstimated ? ' (~)' : '';
			r.wpThermalPower.textContent = `${lbl}${mark}: ${this._fmtW(heatW)}`;
		}
		if (r.wpElecPower) {
			r.wpElecPower.textContent = `Elektrisch: ${this._fmtW(elecW)}`;
		}

		if (r.wpTelemetryGroup) {
			r.wpTelemetryGroup.classList.toggle('hidden', cfg.showTelemetryBadges === false);
		}
		if (r.wpFreq) {
			const f = isOffline ? null : this._getConfirmedNum('pumpFreq', { staleAfterSec: 0 });
			r.wpFreq.textContent =
				f !== null
					? `VD: ${Math.round(f)} Hz`
					: vd1 === true
						? 'VD: EIN'
						: vd1 === false
							? 'VD: AUS'
							: 'VD: \u2013';
		}
		if (r.wpHotGas) {
			r.wpHotGas.textContent = `HG: ${this._fmtDe(isOffline ? null : this._getConfirmedNum('hotGasTemp', { staleAfterSec: 0 }), 1, '°C')}`;
		}
		if (r.wpHd) {
			r.wpHd.textContent = `HD: ${this._fmtDe(isOffline ? null : this._getConfirmedNum('hdPressure', { staleAfterSec: 0 }), 1, 'bar')}`;
		}
		if (r.wpNd) {
			r.wpNd.textContent = `ND: ${this._fmtDe(isOffline ? null : this._getConfirmedNum('ndPressure', { staleAfterSec: 0 }), 1, 'bar')}`;
		}

		const adapterLiveCop =
			isOffline || liveQual.stale ? null : this._getConfirmedNum('liveCop', { staleAfterSec: 0 });
		const liveCop =
			isRunning && heatW !== null && heatW > 0 && elecW !== null && elecW > 50
				? hasDirectHeat
					? heatW / elecW
					: adapterLiveCop !== null && adapterLiveCop > 0
						? adapterLiveCop
						: heatW / elecW
				: null;
		const validLiveCop = liveCop !== null && liveCop > 0 && liveCop <= 15 ? liveCop : null;
		const copToday = isOffline ? null : this._getConfirmedNum('copToday', { staleAfterSec: 0 });
		const jaz = isOffline
			? null
			: (this._getConfirmedNum('lifetimeJaz', { staleAfterSec: 0 }) ??
				this._getConfirmedNum('copYear', { staleAfterSec: 0 }));

		if (r.wpCopLine) {
			const mark = isHeatEstimated && validLiveCop !== null ? '~' : '';
			const liveTxt = validLiveCop !== null ? `${mark}${this._fmtDe(validLiveCop, 2)}` : '\u2013';
			const todayTxt = copToday !== null && copToday > 0 ? this._fmtDe(copToday, 2) : '\u2013';
			const jazTxt = jaz !== null && jaz > 0 ? this._fmtDe(jaz, 2) : '\u2013';
			r.wpCopLine.textContent = `${isCooling ? 'EER' : 'Live'}: ${liveTxt} · Heute: ${todayTxt} · JAZ: ${jazTxt}`;
		}
		if (r.wpRuntimeLine1) {
			r.wpRuntimeLine1.textContent = `Laufzeit VD: ${this._fmtDe(isOffline ? null : this._getConfirmedNum('hoursVd1', { staleAfterSec: 0 }), 0, 'h')}`;
		}
		if (r.wpRuntimeLine2) {
			const hHz = isOffline ? null : this._getConfirmedNum('hoursHz', { staleAfterSec: 0 });
			const hWw = isOffline ? null : this._getConfirmedNum('hoursWw', { staleAfterSec: 0 });
			r.wpRuntimeLine2.textContent = `HZ: ${this._fmtDe(hHz, 0, 'h')} · WW: ${this._fmtDe(hWw, 0, 'h')}`;
		}
		if (r.wpExtState) {
			const extStr = isOffline
				? ''
				: String(this._getStateMeta('extState', { staleAfterSec: 0 }).confirmedVal || '').trim();
			r.wpExtState.textContent = isOffline ? 'Offline' : extStr || modeMeta.label;
		}

		// Mess-Pills
		const supplyC = isOffline ? null : this._getConfirmedNum('supplyTemp', { staleAfterSec: 0 });
		const spreadK = isOffline
			? null
			: (this._getConfirmedNum('spread', { staleAfterSec: 0 }) ??
				(supplyC !== null && rlIst !== null ? supplyC - rlIst : null));
		const flowLph = isOffline
			? null
			: (this._getConfirmedNum('flowRate', { staleAfterSec: 0 }) ?? this._toNum(hcData?.totalFlowLph));

		if (r.valSupply) {
			r.valSupply.textContent = this._fmtDe(supplyC, 1, '°C');
		}
		if (r.valReturn) {
			r.valReturn.textContent = this._fmtDe(rlIst, 1, '°C');
		}
		if (r.valReturnTarget) {
			r.valReturnTarget.textContent = `Soll: ${this._fmtDe(isOffline ? null : this._getConfirmedNum('returnTarget', { staleAfterSec: 0 }), 1, '°C')}`;
		}
		if (r.valSpread) {
			r.valSpread.textContent = `\u0394T: ${this._fmtDe(spreadK, 1, 'K')}`;
		}
		if (r.valFlow) {
			r.valFlow.textContent = flowLph !== null ? `${Math.round(flowLph)} l/h` : '\u2013 l/h';
		}

		// Hydraulikstation, ZWE, Ventil & HUP (nur bestätigte Aktorzustände!)
		const sysPress = isOffline ? null : this._getForeignNum('systemPressure', 300);
		const hupV = isOffline ? null : this._getConfirmedNum('hupVoltage', { staleAfterSec: 0 });
		const hupPwm = isOffline ? null : this._getConfirmedNum('hupPwm', { staleAfterSec: 0 });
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
			const zweLabel = zw1Out === true ? 'AKTIV' : zw1Out === false ? 'Aus' : 'Unbekannt';
			r.zweStatus.textContent = `Heizstab (ZWE): ${zweLabel}`;
			r.zweStatus.style.fill = zw1Out === true ? LUX_COLORS.bad : '';
		}
		if (r.zweRect) {
			r.zweRect.setAttribute('stroke', zw1Out === true ? LUX_COLORS.bad : 'var(--lux-line)');
		}
		if (r.zweSub) {
			const defTxt = isDefrost ? 'AKTIV' : avOut === false ? 'Aus' : '\u2013';
			r.zweSub.textContent = `LZ: ${this._fmtDe(isOffline ? null : this._getConfirmedNum('hoursZwe', { staleAfterSec: 0 }), 1, 'h')} · Abtauen: ${defTxt}`;
		}

		const activePortColor = isDefrost ? 'var(--c-defrost)' : isCooling ? 'var(--c-cooling)' : 'var(--c-supply)';
		if (r.valveLeft) {
			r.valveLeft.setAttribute('fill', isConfirmedFlow ? activePortColor : 'var(--lux-muted)');
		}
		if (r.valveRight) {
			r.valveRight.setAttribute('fill', isConfirmedFlow && isDhw ? activePortColor : 'var(--lux-muted)');
		}
		if (r.valveBottom) {
			r.valveBottom.setAttribute('fill', isConfirmedFlow && !isDhw ? activePortColor : 'var(--lux-muted)');
		}

		const hupRunning = !isOffline && !isStale && hupOut === true;
		if (r.hupRotor) {
			r.hupRotor.classList.toggle('spin-active', hupRunning);
		}
		if (r.hupPoly) {
			r.hupPoly.setAttribute('fill', hupRunning ? '#30a585' : 'var(--lux-muted)');
		}
		if (r.hupCircle) {
			r.hupCircle.setAttribute('stroke', hupRunning ? '#30a585' : 'var(--lux-line)');
		}
		if (r.hupVal) {
			r.hupVal.textContent =
				hupPwm !== null && hupPwm > 0
					? `${Math.round(hupPwm)} %`
					: hupV !== null
						? this._fmtDe(hupV, 1, 'V')
						: hupOut === true
							? 'EIN'
							: hupOut === false
								? 'Aus'
								: '\u2013';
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
			r.bufferTitle.textContent = String(cfg.bufferLabel || 'Puffer');
		}
		if (r.bufferTankRect) {
			r.bufferTankRect.setAttribute('fill', isCooling ? 'url(#luxTankCool)' : 'url(#luxTankWarm)');
		}
		const bufTemp = isOffline ? null : this._getForeignNum('bufferTemp', 300);
		if (r.bufferTempVal) {
			r.bufferTempVal.textContent =
				bufTemp !== null ? this._fmtDe(bufTemp, 1, '°C') : this._fmtDe(supplyC, 1, '°C');
		}
		if (r.bufferSubVal) {
			r.bufferSubVal.textContent = bufTemp !== null ? 'Puffersensor' : supplyC !== null ? 'Vorlauf (Ref.)' : '';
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
			r.dhwStatusTxt.textContent = isDhw && vd1 === true ? 'Lädt aktiv' : `Soll: ${this._fmtDe(wwSoll, 1, '°C')}`;
			r.dhwStatusTxt.style.fill = isDhw && vd1 === true ? 'var(--lux-blue)' : '';
		}
		if (r.dhwEnergyTxt) {
			r.dhwEnergyTxt.textContent = `Wärme WW: ${this._fmtDe(isOffline ? null : this._getConfirmedNum('thermalWw', { staleAfterSec: 0 }), 0, 'kWh')}`;
		}
		if (r.dhwFillRect) {
			if (wwIst !== null) {
				const clamped = Math.max(20, Math.min(65, wwIst));
				const fillH = Math.round(((clamped - 20) / 45) * 164);
				r.dhwFillRect.setAttribute('y', String(234 - fillH));
				r.dhwFillRect.setAttribute('height', String(fillH));
			} else {
				r.dhwFillRect.setAttribute('y', '234');
				r.dhwFillRect.setAttribute('height', '0');
			}
		}
		if (r.dhwCoilPath) {
			r.dhwCoilPath.setAttribute('stroke', isDhw && isConfirmedFlow ? 'var(--c-supply)' : 'var(--lux-muted)');
			r.dhwCoilPath.setAttribute('opacity', isDhw && isConfirmedFlow ? '0.95' : '0.35');
		}

		const zipTemp = isOffline ? null : this._getForeignNum('zipTemp', 300);
		const zipRunning = !isOffline && zipState === true;
		this._setPipeState(r.pipeZipLoop, zipRunning);
		if (r.zipRotor) {
			r.zipRotor.classList.toggle('spin-active', zipRunning);
		}
		if (r.zipIconPoly) {
			r.zipIconPoly.setAttribute('fill', zipRunning ? 'var(--c-zip)' : 'var(--lux-muted)');
		}
		const zipShortTxt = zipStopPending
			? 'Stopp offen'
			: zipState === true
				? zipRem !== null && zipRem > 0
					? `ZIP ${this._fmtSec(zipRem)}`
					: 'ZIP EIN'
				: zipState === false
					? 'ZIP Aus'
					: 'ZIP \u2013';
		if (r.zipStateLabel) {
			r.zipStateLabel.textContent = zipShortTxt;
		}
		if (r.zipExtraLabel) {
			r.zipExtraLabel.textContent = zipTemp !== null ? this._fmtDe(zipTemp, 1, '°C') : '';
		}
		if (r.dhwZipInfo) {
			r.dhwZipInfo.textContent =
				zipTemp !== null ? `${zipShortTxt} · ${this._fmtDe(zipTemp, 1, '°C')}` : zipShortTxt;
		}

		// Heizkreis 1 & 2 im Schema
		const showHc1 = cfg.hcCircuit1Enabled !== false;
		const showHc2 = cfg.hcCircuit2Enabled !== false;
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
			const c1 = this._resolveCircuitDisplay(1, hcData, cfg, isOffline);
			if (r.hc1Title) {
				r.hc1Title.textContent = c1.title;
			}
			if (r.hc1Temp) {
				r.hc1Temp.textContent = c1.mainTemp;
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
		}

		if (showHc2) {
			const c2 = this._resolveCircuitDisplay(2, hcData, cfg, isOffline);
			if (r.hc2Title) {
				r.hc2Title.textContent = c2.title;
			}
			if (r.hc2Temp) {
				r.hc2Temp.textContent = c2.mainTemp;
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
		}

		if (r.hcEnergyBadge) {
			r.hcEnergyBadge.textContent = `Wärme Heizung: ${this._fmtDe(isOffline ? null : this._getConfirmedNum('thermalHz', { staleAfterSec: 0 }), 1, 'kWh')}`;
		}

		// Fluss-Animationen nur bei belegtem Betrieb
		const hcFlowActive = isConfirmedFlow && !isDhw;
		const dhwFlowActive = isConfirmedFlow && isDhw && showDhw;
		const pipeOpts = { reverse: isDefrost, defrost: isDefrost, cooling: isCooling };

		this._setPipeState(r.pipeMainSupply, isConfirmedFlow, pipeOpts);
		this._setPipeState(r.pipeMainReturn, isConfirmedFlow, { reverse: isDefrost, defrost: isDefrost });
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

		if (r.hc1PumpPoly) {
			r.hc1PumpPoly.setAttribute('fill', hcFlowActive && showHc1 ? '#30a585' : 'var(--lux-muted)');
		}
		if (r.hc2PumpPoly) {
			r.hc2PumpPoly.setAttribute('fill', hcFlowActive && showHc2 ? '#30a585' : 'var(--lux-muted)');
		}

		this._updateCircuitDetails(hcData, hcRaw, isOffline);
		this._updateEnergyFooter(pvSnap, isOffline);

		if (r.footerQuality) {
			const qualTxt = liveQual.stale
				? 'Live-Leistungsdaten veraltet'
				: liveQual.label
					? `Leistung: ${liveQual.label}`
					: 'Service-Ansicht · bestätigte Sensor- und Aktorzustände';
			r.footerQuality.textContent = isOffline ? 'Keine Live-Verbindung' : qualTxt;
		}
		if (r.footerAge) {
			r.footerAge.textContent =
				pollAgeSec !== null ? `Messwertalter ${luxAgeText(pollAgeSec)}` : 'Messwertalter \u2013';
		}
	}
}

if (!customElements.get('luxtronik-hydraulics-flow-extended')) {
	customElements.define('luxtronik-hydraulics-flow-extended', LuxtronikHydraulicsFlowExtended);
}
