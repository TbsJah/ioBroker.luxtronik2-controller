"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
var historyConfigurator_exports = {};
__export(historyConfigurator_exports, {
  syncHistoryLogging: () => syncHistoryLogging
});
module.exports = __toCommonJS(historyConfigurator_exports);
const HISTORY_RULES = [
  {
    configKey: "hist_log_mode",
    states: ["Information.08_OperatingState.WP_BZ_akt"],
    changesOnly: true
  },
  {
    configKey: "hist_log_compressor",
    states: ["Information.03_Outputs.VD1out"],
    changesOnly: true
  },
  {
    configKey: "hist_log_pv_boost",
    states: [
      "Information.17_PV_Surplus.pv_boost_active",
      "Information.08_OperatingState.cycle_optimization_active",
      "Information.08_OperatingState.adapter_override_state"
    ],
    changesOnly: true
  },
  {
    configKey: "hist_log_temps",
    states: [
      "Information.01_Temperatures.temperature_supply",
      "Information.01_Temperatures.temperature_return",
      "Information.01_Temperatures.temperature_target_return",
      "Information.01_Temperatures.Wamwassertemperatur_Ist",
      "Information.01_Temperatures.temperature_outside"
    ],
    changesOnly: false
  },
  {
    configKey: "hist_log_source",
    states: [
      "Information.01_Temperatures.temperature_heat_source_in",
      "Information.01_Temperatures.temperature_heat_source_out"
    ],
    changesOnly: false
  },
  {
    configKey: "hist_log_zip",
    states: ["Information.03_Outputs.Virtual_ZIP_Status"],
    changesOnly: true
  },
  {
    configKey: "hist_log_outputs",
    states: [
      "Information.03_Outputs.HUPout",
      "Information.03_Outputs.BUPout",
      "Information.03_Outputs.AVout",
      "Information.03_Outputs.ZW1out",
      "Settings.04_HUP.heating_system_circ_pump_voltage_nominal"
    ],
    changesOnly: true
  },
  {
    configKey: "hist_log_power",
    states: [
      "Information.12_SystemInfo.current_power_consumption",
      "Information.12_SystemInfo.current_heat_output"
    ],
    changesOnly: false
  },
  {
    configKey: "hist_log_inverter",
    states: ["Information.12_SystemInfo.pump_frequency"],
    changesOnly: true
  },
  {
    configKey: "hist_log_cop",
    states: [
      "Information.16_Efficiency.Total.cop_total_today",
      "Information.16_Efficiency.Heating.cop_heating_today",
      "Information.16_Efficiency.HotWater.cop_water_today",
      "Information.16_Efficiency.Cooling.cop_cooling_today",
      "Information.16_Efficiency.Total.cop_total_year",
      "Information.16_Efficiency.Costs.cost_total_today"
    ],
    changesOnly: true
  },
  {
    configKey: "hist_log_energy",
    states: [
      "Information.09_ThermalEnergy.thermalenergy_total",
      "Information.10_Energy.energy_total",
      "Information.13_Cooling.thermalenergy_cooling",
      "Information.13_Cooling.energy_cooling"
    ],
    changesOnly: true
  },
  {
    configKey: "hist_log_counters",
    states: ["Information.05_OperatingHours.hours_compressor1", "Information.05_OperatingHours.starts_compressor1"],
    changesOnly: true
  }
];
async function syncHistoryLogging(adapter) {
  const cfg = adapter.config;
  if (cfg.history_auto_config !== true) {
    return;
  }
  const historyInstance = String(cfg.history_instance || "").trim();
  if (!historyInstance) {
    adapter.log.warn(
      "[History] Auto-configuration is enabled, but no target instance (influxdb/sql/history) is selected."
    );
    return;
  }
  if (typeof adapter.getForeignObjectAsync === "function") {
    try {
      const instObj = await adapter.getForeignObjectAsync(`system.adapter.${historyInstance}`);
      if (!instObj || String(instObj.type) !== "instance") {
        adapter.log.warn(
          `[History] Configured target instance '${historyInstance}' does not exist (system.adapter.${historyInstance} not found). Skipping auto-configuration.`
        );
        return;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      adapter.log.debug(`[History] Could not verify target instance '${historyInstance}': ${msg}`);
    }
  }
  const logAllTelemetry = cfg.hist_log_all_telemetry === true;
  let enabledCount = 0;
  let disabledCount = 0;
  const tasks = [];
  for (const rule of HISTORY_RULES) {
    const shouldEnable = logAllTelemetry || cfg[rule.configKey] === true;
    for (const relId of rule.states) {
      tasks.push(
        (async () => {
          var _a, _b;
          try {
            const obj = await adapter.getObjectAsync(relId);
            if (!obj || obj.type !== "state") {
              return;
            }
            const currentCustom = ((_b = (_a = obj.common) == null ? void 0 : _a.custom) == null ? void 0 : _b[historyInstance]) || {};
            const currentlyEnabled = currentCustom.enabled === true;
            if (currentlyEnabled === shouldEnable) {
              return;
            }
            const nextCustom = {
              ...currentCustom,
              enabled: shouldEnable
            };
            if (shouldEnable && currentCustom.changesOnly === void 0) {
              nextCustom.changesOnly = rule.changesOnly;
            }
            await adapter.extendObjectAsync(relId, {
              common: {
                custom: {
                  [historyInstance]: nextCustom
                }
              }
            });
            if (shouldEnable) {
              enabledCount++;
            } else {
              disabledCount++;
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            adapter.log.debug(`[History] Could not update custom config for ${relId}: ${msg}`);
          }
        })()
      );
    }
  }
  await Promise.all(tasks);
  if (enabledCount > 0 || disabledCount > 0) {
    adapter.log.info(
      `[History] Updated ${historyInstance} logging settings (${enabledCount} enabled, ${disabledCount} disabled).`
    );
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  syncHistoryLogging
});
//# sourceMappingURL=historyConfigurator.js.map
