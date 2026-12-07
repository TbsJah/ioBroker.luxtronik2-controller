import type { LuxtronikAdapter } from './types';

interface HistoryRule {
	configKey: string;
	states: string[];
	changesOnly: boolean;
}

const HISTORY_RULES: HistoryRule[] = [
	{
		configKey: 'hist_log_mode',
		states: ['Information.08_OperatingState.WP_BZ_akt'],
		changesOnly: true,
	},
	{
		configKey: 'hist_log_compressor',
		states: ['Information.03_Outputs.VD1out'],
		changesOnly: true,
	},
	{
		configKey: 'hist_log_pv_boost',
		states: [
			'Information.17_PV_Surplus.pv_boost_active',
			'Information.08_OperatingState.cycle_optimization_active',
			'Information.08_OperatingState.adapter_override_state',
		],
		changesOnly: true,
	},
	{
		configKey: 'hist_log_temps',
		states: [
			'Information.01_Temperatures.temperature_supply',
			'Information.01_Temperatures.temperature_return',
			'Information.01_Temperatures.temperature_target_return',
			'Information.01_Temperatures.Wamwassertemperatur_Ist',
			'Information.01_Temperatures.temperature_outside',
		],
		changesOnly: false,
	},
	{
		configKey: 'hist_log_source',
		states: [
			'Information.01_Temperatures.temperature_heat_source_in',
			'Information.01_Temperatures.temperature_heat_source_out',
		],
		changesOnly: false,
	},
	{
		configKey: 'hist_log_zip',
		states: ['Information.03_Outputs.Virtual_ZIP_Status'],
		changesOnly: true,
	},
	{
		configKey: 'hist_log_outputs',
		states: [
			'Information.03_Outputs.HUPout',
			'Information.03_Outputs.BUPout',
			'Information.03_Outputs.AVout',
			'Information.03_Outputs.ZW1out',
			'Settings.04_HUP.heating_system_circ_pump_voltage_nominal',
		],
		changesOnly: true,
	},
	{
		configKey: 'hist_log_power',
		states: [
			'Information.12_SystemInfo.current_power_consumption',
			'Information.12_SystemInfo.current_heat_output',
		],
		changesOnly: false,
	},
	{
		configKey: 'hist_log_inverter',
		states: ['Information.12_SystemInfo.pump_frequency'],
		changesOnly: true,
	},
	{
		configKey: 'hist_log_cop',
		states: [
			'Information.16_Efficiency.Total.cop_total_today',
			'Information.16_Efficiency.Heating.cop_heating_today',
			'Information.16_Efficiency.HotWater.cop_water_today',
			'Information.16_Efficiency.Cooling.cop_cooling_today',
			'Information.16_Efficiency.Total.cop_total_year',
			'Information.16_Efficiency.Costs.cost_total_today',
		],
		changesOnly: true,
	},
	{
		configKey: 'hist_log_energy',
		states: [
			'Information.09_ThermalEnergy.thermalenergy_total',
			'Information.10_Energy.energy_total',
			'Information.13_Cooling.thermalenergy_cooling',
			'Information.13_Cooling.energy_cooling',
		],
		changesOnly: true,
	},
	{
		configKey: 'hist_log_counters',
		states: ['Information.05_OperatingHours.hours_compressor1', 'Information.05_OperatingHours.starts_compressor1'],
		changesOnly: true,
	},
];

/**
 * Aktiviert oder deaktiviert die History-Aufzeichnung (InfluxDB, SQL, History)
 * auf den konfigurierten Datenpunkten, ohne bestehende Detail-Einstellungen zu überschreiben.
 *
 * @param adapter - Laufende Adapter-Instanz
 */
export async function syncHistoryLogging(adapter: LuxtronikAdapter): Promise<void> {
	const cfg = adapter.config as Record<string, any>;
	if (cfg.history_auto_config !== true) {
		return;
	}

	const historyInstance = String(cfg.history_instance || '').trim();
	if (!historyInstance) {
		adapter.log.warn(
			'[History] Auto-configuration is enabled, but no target instance (influxdb/sql/history) is selected.',
		);
		return;
	}

	// Existenz der konfigurierten History-Instanz prüfen, um tote custom-Einträge bei Tippfehlern zu vermeiden
	if (typeof adapter.getForeignObjectAsync === 'function') {
		try {
			const instObj = await adapter.getForeignObjectAsync(`system.adapter.${historyInstance}`);
			if (!instObj || String(instObj.type) !== 'instance') {
				adapter.log.warn(
					`[History] Configured target instance '${historyInstance}' does not exist (system.adapter.${historyInstance} not found). Skipping auto-configuration.`,
				);
				return;
			}
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : String(err);
			adapter.log.debug(`[History] Could not verify target instance '${historyInstance}': ${msg}`);
		}
	}

	const logAllTelemetry = cfg.hist_log_all_telemetry === true;
	let enabledCount = 0;
	let disabledCount = 0;

	const tasks: Promise<void>[] = [];

	for (const rule of HISTORY_RULES) {
		const shouldEnable = logAllTelemetry || cfg[rule.configKey] === true;

		for (const relId of rule.states) {
			tasks.push(
				(async () => {
					try {
						const obj = await adapter.getObjectAsync(relId);
						if (!obj || obj.type !== 'state') {
							return;
						}

						const currentCustom = (obj.common?.custom?.[historyInstance] as Record<string, any>) || {};
						const currentlyEnabled = currentCustom.enabled === true;

						if (currentlyEnabled === shouldEnable) {
							return;
						}

						const nextCustom: Record<string, any> = {
							...currentCustom,
							enabled: shouldEnable,
						};

						if (shouldEnable && currentCustom.changesOnly === undefined) {
							nextCustom.changesOnly = rule.changesOnly;
						}

						await adapter.extendObjectAsync(relId, {
							common: {
								custom: {
									[historyInstance]: nextCustom,
								},
							},
						});

						if (shouldEnable) {
							enabledCount++;
						} else {
							disabledCount++;
						}
					} catch (err: unknown) {
						const msg = err instanceof Error ? err.message : String(err);
						adapter.log.debug(`[History] Could not update custom config for ${relId}: ${msg}`);
					}
				})(),
			);
		}
	}

	await Promise.all(tasks);

	if (enabledCount > 0 || disabledCount > 0) {
		adapter.log.info(
			`[History] Updated ${historyInstance} logging settings (${enabledCount} enabled, ${disabledCount} disabled).`,
		);
	}
}
