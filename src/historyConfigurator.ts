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
		states: ['Information.17_PV_Surplus.pv_boost_active'],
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
		configKey: 'hist_log_zip',
		states: ['Information.03_Outputs.Virtual_ZIP_Status'],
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

	let enabledCount = 0;
	let disabledCount = 0;

	for (const rule of HISTORY_RULES) {
		const shouldEnable = cfg[rule.configKey] === true;

		for (const relId of rule.states) {
			try {
				const obj = await adapter.getObjectAsync(relId);
				if (!obj || obj.type !== 'state') {
					continue;
				}

				const currentCustom = (obj.common?.custom?.[historyInstance] as Record<string, any>) || {};
				const currentlyEnabled = currentCustom.enabled === true;

				if (currentlyEnabled === shouldEnable) {
					continue;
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
		}
	}

	if (enabledCount > 0 || disabledCount > 0) {
		adapter.log.info(
			`[History] Updated ${historyInstance} logging settings (${enabledCount} enabled, ${disabledCount} disabled).`,
		);
	}
}
