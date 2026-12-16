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
  HISTORY_ANALYSIS_POLICY: () => HISTORY_ANALYSIS_POLICY,
  HISTORY_RULES: () => HISTORY_RULES,
  HISTORY_STATUS_STATE_ID: () => HISTORY_STATUS_STATE_ID,
  MANAGED_HISTORY_CUSTOM_FLAGS: () => MANAGED_HISTORY_CUSTOM_FLAGS,
  getLastHistorySyncReport: () => getLastHistorySyncReport,
  syncHistoryLogging: () => syncHistoryLogging
});
module.exports = __toCommonJS(historyConfigurator_exports);
const HISTORY_STATUS_STATE_ID = "Information.12_SystemInfo.history_config_status_json";
const MANAGED_HISTORY_CUSTOM_FLAGS = ["enabled", "changesOnly (initial default only)"];
const MIN_RECOMMENDED_RETENTION_SEC = 7 * 86400;
const HISTORY_ANALYSIS_POLICY = {
  requirePreWindowAnchor: true,
  changesOnlyIsNotMissingData: true,
  recommendedPreWindowLookbackSec: 86400
};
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
      "Information.12_SystemInfo.current_heat_output",
      "Information.16_Efficiency.Live.live_electrical_power",
      "Information.16_Efficiency.Live.live_thermal_power"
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
      "Information.16_Efficiency.Live.live_cop",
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
const activeSyncByAdapter = /* @__PURE__ */ new WeakMap();
const lastReportByAdapter = /* @__PURE__ */ new WeakMap();
function parseOptionalNonNegativeNumber(val) {
  if (typeof val === "number") {
    return Number.isFinite(val) && val >= 0 ? val : null;
  }
  if (typeof val === "string" && val.trim() !== "") {
    const num = Number(val.trim().replace(",", "."));
    return Number.isFinite(num) && num >= 0 ? num : null;
  }
  return null;
}
function assessRetentionAndCoverage(customCfg, instanceStatus) {
  const retentionSec = parseOptionalNonNegativeNumber(customCfg.retention);
  const changesRelogIntervalSec = parseOptionalNonNegativeNumber(customCfg.changesRelogInterval);
  const notes = [];
  let retentionGapRisk = false;
  if (instanceStatus === "disabled") {
    retentionGapRisk = true;
    notes.push("Target history instance is currently disabled; no new samples are recorded.");
  }
  if (retentionSec !== null && retentionSec > 0 && retentionSec < MIN_RECOMMENDED_RETENTION_SEC) {
    retentionGapRisk = true;
    notes.push(`Retention (${retentionSec}s) is shorter than 7 days.`);
  }
  if (customCfg.changesOnly === true && (changesRelogIntervalSec === null || changesRelogIntervalSec === 0)) {
    notes.push("changesOnly active without relog interval; analytics require a pre-window anchor.");
  }
  return {
    retentionSec,
    changesRelogIntervalSec,
    retentionGapRisk,
    ...notes.length > 0 ? { retentionNote: notes.join(" ") } : {}
  };
}
async function publishHistorySyncReport(adapter, report) {
  lastReportByAdapter.set(adapter, report);
  if (typeof adapter.setStateAsync !== "function") {
    return;
  }
  try {
    if (typeof adapter.setObjectNotExistsAsync === "function") {
      await adapter.setObjectNotExistsAsync(HISTORY_STATUS_STATE_ID, {
        type: "state",
        common: {
          name: {
            en: "History auto-configuration status (JSON)",
            de: "History-Autokonfiguration Status (JSON)"
          },
          type: "string",
          role: "json",
          read: true,
          write: false
        },
        native: {}
      });
    }
    await adapter.setStateAsync(HISTORY_STATUS_STATE_ID, {
      val: JSON.stringify(report),
      ack: true
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    adapter.log.debug(`[History] Could not publish history status diagnostics state: ${msg}`);
  }
}
function getLastHistorySyncReport(adapter) {
  var _a;
  return (_a = lastReportByAdapter.get(adapter)) != null ? _a : null;
}
async function runSyncHistoryLogging(adapter) {
  const cfg = adapter.config;
  const now = Date.now();
  if (cfg.history_auto_config !== true) {
    const report2 = {
      timestamp: now,
      autoConfigEnabled: false,
      targetInstance: "",
      instanceStatus: "disabled_by_config",
      instanceEnabled: null,
      enabledCount: 0,
      disabledCount: 0,
      errorCount: 0,
      lastError: null,
      managedFlags: MANAGED_HISTORY_CUSTOM_FLAGS,
      analysisPolicy: HISTORY_ANALYSIS_POLICY,
      states: []
    };
    lastReportByAdapter.set(adapter, report2);
    return report2;
  }
  const historyInstance = typeof cfg.history_instance === "string" ? cfg.history_instance.trim() : "";
  if (!historyInstance) {
    const msg = "Auto-configuration is enabled, but no target instance (influxdb/sql/history) is selected.";
    adapter.log.warn(`[History] ${msg}`);
    const report2 = {
      timestamp: now,
      autoConfigEnabled: true,
      targetInstance: "",
      instanceStatus: "missing_config",
      instanceEnabled: null,
      enabledCount: 0,
      disabledCount: 0,
      errorCount: 1,
      lastError: msg,
      managedFlags: MANAGED_HISTORY_CUSTOM_FLAGS,
      analysisPolicy: HISTORY_ANALYSIS_POLICY,
      states: []
    };
    await publishHistorySyncReport(adapter, report2);
    return report2;
  }
  let instanceStatus = "unverified";
  let instanceEnabled = null;
  if (typeof adapter.getForeignObjectAsync === "function") {
    try {
      const instObj = await adapter.getForeignObjectAsync(`system.adapter.${historyInstance}`);
      if (!instObj || String(instObj.type) !== "instance") {
        const msg = `Configured target instance '${historyInstance}' does not exist (system.adapter.${historyInstance} not found). Skipping auto-configuration.`;
        adapter.log.warn(`[History] ${msg}`);
        const report2 = {
          timestamp: now,
          autoConfigEnabled: true,
          targetInstance: historyInstance,
          instanceStatus: "missing",
          instanceEnabled: false,
          enabledCount: 0,
          disabledCount: 0,
          errorCount: 1,
          lastError: msg,
          managedFlags: MANAGED_HISTORY_CUSTOM_FLAGS,
          analysisPolicy: HISTORY_ANALYSIS_POLICY,
          states: []
        };
        await publishHistorySyncReport(adapter, report2);
        return report2;
      }
      const instCommon = instObj.common || {};
      instanceEnabled = instCommon.enabled !== false;
      instanceStatus = instanceEnabled ? "ok" : "disabled";
      if (!instanceEnabled) {
        adapter.log.warn(
          `[History] Target instance '${historyInstance}' exists but is currently disabled. Updating custom flags anyway; no samples will be recorded until '${historyInstance}' is enabled.`
        );
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      const msg = `Could not verify target instance '${historyInstance}' (${errMsg}). Aborting auto-configuration instead of assuming existence.`;
      adapter.log.warn(`[History] ${msg}`);
      const report2 = {
        timestamp: now,
        autoConfigEnabled: true,
        targetInstance: historyInstance,
        instanceStatus: "verification_failed",
        instanceEnabled: null,
        enabledCount: 0,
        disabledCount: 0,
        errorCount: 1,
        lastError: msg,
        managedFlags: MANAGED_HISTORY_CUSTOM_FLAGS,
        analysisPolicy: HISTORY_ANALYSIS_POLICY,
        states: []
      };
      await publishHistorySyncReport(adapter, report2);
      return report2;
    }
  }
  const logAllTelemetry = cfg.hist_log_all_telemetry === true;
  let enabledCount = 0;
  let disabledCount = 0;
  let errorCount = 0;
  const stateStatuses = [];
  const tasks = [];
  for (const rule of HISTORY_RULES) {
    const shouldEnable = logAllTelemetry || cfg[rule.configKey] === true;
    for (const relId of rule.states) {
      tasks.push(
        (async () => {
          var _a;
          try {
            const obj = await adapter.getObjectAsync(relId);
            if (!obj || obj.type !== "state") {
              stateStatuses.push({
                id: relId,
                configKey: rule.configKey,
                targetInstance: historyInstance,
                desiredEnabled: shouldEnable,
                loggingActive: false,
                objectExists: false,
                changesOnly: null,
                changesRelogIntervalSec: null,
                retentionSec: null,
                retentionGapRisk: shouldEnable,
                ...shouldEnable ? { retentionNote: "Target state object does not exist." } : {},
                updated: false,
                lastError: null
              });
              return;
            }
            const customMap = ((_a = obj.common) == null ? void 0 : _a.custom) || {};
            const currentCustom = customMap[historyInstance] && typeof customMap[historyInstance] === "object" ? { ...customMap[historyInstance] } : {};
            const currentlyEnabled = currentCustom.enabled === true;
            let effectiveCustom = currentCustom;
            let updated = false;
            if (currentlyEnabled !== shouldEnable) {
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
              effectiveCustom = nextCustom;
              updated = true;
              if (shouldEnable) {
                enabledCount++;
              } else {
                disabledCount++;
              }
            }
            const loggingActive = effectiveCustom.enabled === true;
            const retentionEval = assessRetentionAndCoverage(effectiveCustom, instanceStatus);
            stateStatuses.push({
              id: relId,
              configKey: rule.configKey,
              targetInstance: historyInstance,
              desiredEnabled: shouldEnable,
              loggingActive,
              objectExists: true,
              changesOnly: typeof effectiveCustom.changesOnly === "boolean" ? effectiveCustom.changesOnly : null,
              changesRelogIntervalSec: retentionEval.changesRelogIntervalSec,
              retentionSec: retentionEval.retentionSec,
              retentionGapRisk: loggingActive && retentionEval.retentionGapRisk,
              ...loggingActive && retentionEval.retentionNote ? { retentionNote: retentionEval.retentionNote } : {},
              updated,
              lastError: null
            });
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            errorCount++;
            adapter.log.warn(`[History] Could not update custom config for ${relId}: ${msg}`);
            stateStatuses.push({
              id: relId,
              configKey: rule.configKey,
              targetInstance: historyInstance,
              desiredEnabled: shouldEnable,
              loggingActive: false,
              objectExists: true,
              changesOnly: null,
              changesRelogIntervalSec: null,
              retentionSec: null,
              retentionGapRisk: shouldEnable,
              updated: false,
              lastError: msg
            });
          }
        })()
      );
    }
  }
  await Promise.all(tasks);
  stateStatuses.sort((a, b) => a.id.localeCompare(b.id));
  if (enabledCount > 0 || disabledCount > 0) {
    adapter.log.info(
      `[History] Updated ${historyInstance} logging settings (${enabledCount} enabled, ${disabledCount} disabled).`
    );
  }
  const report = {
    timestamp: Date.now(),
    autoConfigEnabled: true,
    targetInstance: historyInstance,
    instanceStatus,
    instanceEnabled,
    enabledCount,
    disabledCount,
    errorCount,
    lastError: errorCount > 0 ? `${errorCount} state update(s) failed` : null,
    managedFlags: MANAGED_HISTORY_CUSTOM_FLAGS,
    analysisPolicy: HISTORY_ANALYSIS_POLICY,
    states: stateStatuses
  };
  await publishHistorySyncReport(adapter, report);
  return report;
}
async function syncHistoryLogging(adapter) {
  const previous = activeSyncByAdapter.get(adapter);
  const nextRun = (previous ? previous.catch(() => void 0) : Promise.resolve()).then(
    () => runSyncHistoryLogging(adapter)
  );
  activeSyncByAdapter.set(adapter, nextRun);
  try {
    return await nextRun;
  } finally {
    if (activeSyncByAdapter.get(adapter) === nextRun) {
      activeSyncByAdapter.delete(adapter);
    }
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  HISTORY_ANALYSIS_POLICY,
  HISTORY_RULES,
  HISTORY_STATUS_STATE_ID,
  MANAGED_HISTORY_CUSTOM_FLAGS,
  getLastHistorySyncReport,
  syncHistoryLogging
});
//# sourceMappingURL=historyConfigurator.js.map
