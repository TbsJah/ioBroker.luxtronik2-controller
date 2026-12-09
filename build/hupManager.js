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
var hupManager_exports = {};
__export(hupManager_exports, {
  handleHupOptimization: () => handleHupOptimization
});
module.exports = __toCommonJS(hupManager_exports);
var import_decisionLogger = require("./decisionLogger");
var import_logger = require("./logger");
var import_stateMapping = require("./stateMapping");
function parseConfigNumber(val, fallback) {
  if (typeof val === "number") {
    return Number.isFinite(val) ? val : fallback;
  }
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (trimmed === "") {
      return fallback;
    }
    const parsed = Number(trimmed.replace(",", "."));
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}
async function handleHupOptimization(adapter, istHeizen, spreizung, hupAktiv, lastPumpOptimization) {
  var _a;
  const config = adapter.config;
  if (!istHeizen || config.hup_optimierung_aktiv !== true || !Number.isFinite(spreizung) || !Number.isFinite(hupAktiv)) {
    return lastPumpOptimization;
  }
  let maxPwmSpeed = null;
  try {
    const maxPwmState = await adapter.getStateAsync((0, import_stateMapping.getDpPath)("heating_max_circ_pump_speed"));
    if (maxPwmState && maxPwmState.val !== null && maxPwmState.val !== void 0 && maxPwmState.val !== "") {
      const parsed = parseConfigNumber(maxPwmState.val, NaN);
      if (Number.isFinite(parsed)) {
        maxPwmSpeed = parsed;
      }
    }
  } catch {
  }
  if (maxPwmSpeed === null) {
    const pwmLuxId = (0, import_stateMapping.getLuxIdByKey)("heating_max_circ_pump_speed");
    const rawIdx = pwmLuxId >= 0 ? pwmLuxId : 1032;
    const rawVal = (_a = adapter.currentRawParams) == null ? void 0 : _a[rawIdx];
    if (typeof rawVal === "number" && Number.isFinite(rawVal)) {
      maxPwmSpeed = rawVal;
    }
  }
  if (maxPwmSpeed === null) {
    if (adapter.isDebugLogActive) {
      (0, import_logger.writeLog)(
        "HUP: Pumpentyp nicht bestimmbar (weder Drehzahl-State noch Rohparameter P1032 verf\xFCgbar). 0-10V Optimierung wird \xFCbersprungen.",
        "debug",
        adapter
      );
    }
    return lastPumpOptimization;
  }
  if (maxPwmSpeed > 0) {
    if (adapter.isDebugLogActive) {
      (0, import_logger.writeLog)(
        `HUP: PWM-Pumpe erkannt (max_speed=${maxPwmSpeed} > 0). 0-10V Optimierung wird \xFCbersprungen.`,
        "debug",
        adapter
      );
    }
    return lastPumpOptimization;
  }
  const now = Date.now();
  const intervalMin = Math.max(1, parseConfigNumber(config.hup_interval_min, 10));
  const checkIntervalMs = intervalMin * 6e4;
  if (now - lastPumpOptimization < checkIntervalMs) {
    return lastPumpOptimization;
  }
  const minSpreizung = parseConfigNumber(config.hup_spreizung_min, 6.5);
  const maxSpreizung = parseConfigNumber(config.hup_spreizung_max, 7.5);
  const rawStep = parseConfigNumber(config.hup_voltage_step, 0.25);
  const step = rawStep > 0 ? rawStep : 0.25;
  const minVolt = Math.max(0, Math.min(10, parseConfigNumber(config.hup_voltage_limit_min, 3)));
  const maxVolt = Math.max(0, Math.min(10, parseConfigNumber(config.hup_voltage_limit_max, 10)));
  if (minSpreizung >= maxSpreizung || minVolt >= maxVolt) {
    (0, import_logger.writeLog)(
      `HUP: Invalid configuration bounds (spread ${minSpreizung}..${maxSpreizung} K, voltage ${minVolt}..${maxVolt} V). Skipping optimization.`,
      "warn",
      adapter
    );
    return lastPumpOptimization;
  }
  const isSim = (0, import_decisionLogger.isSimulationMode)(adapter);
  const isDe = config.language === "de";
  if (spreizung < minSpreizung && hupAktiv > minVolt) {
    const newVolt = Math.max(minVolt, Math.round((hupAktiv - step) * 100) / 100);
    if (newVolt >= hupAktiv) {
      return lastPumpOptimization;
    }
    await adapter.syncConfigValue("heating_system_circ_pump_voltage_nominal", newVolt);
    await (0, import_decisionLogger.recordDecision)(adapter, {
      rule: "HUP",
      outcome: isSim ? "simulated" : "applied",
      channel: isSim ? "simulation" : "tcp",
      target: "heating_system_circ_pump_voltage_nominal",
      requestedValue: newVolt,
      confirmedValue: isSim ? null : newVolt,
      summary: isDe ? `${isSim ? "W\xFCrde HUP-Nominalspannung absenken" : "HUP-Nominalspannung abgesenkt"}: ${hupAktiv} V \u2192 ${newVolt} V (Spreizung ${spreizung} K < ${minSpreizung} K).` : `${isSim ? "Would reduce HUP nominal voltage" : "Reduced HUP nominal voltage"}: ${hupAktiv} V \u2192 ${newVolt} V (spread ${spreizung} K < ${minSpreizung} K).`,
      metrics: { spreadK: spreizung, minSpreadK: minSpreizung, prevVolt: hupAktiv, newVolt }
    });
    (0, import_logger.writeLog)(
      isSim ? `[SIMULATION] HUP: Temperature spread too low (${spreizung}K < ${minSpreizung}K). Would scale nominal voltage down to ${newVolt}V.` : `HUP: Temperature spread too low (${spreizung}K < ${minSpreizung}K). Scaling nominal voltage down to ${newVolt}V.`,
      "info",
      adapter
    );
    return now;
  } else if (spreizung > maxSpreizung && hupAktiv < maxVolt) {
    const newVolt = Math.min(maxVolt, Math.round((hupAktiv + step) * 100) / 100);
    if (newVolt <= hupAktiv) {
      return lastPumpOptimization;
    }
    await adapter.syncConfigValue("heating_system_circ_pump_voltage_nominal", newVolt);
    await (0, import_decisionLogger.recordDecision)(adapter, {
      rule: "HUP",
      outcome: isSim ? "simulated" : "applied",
      channel: isSim ? "simulation" : "tcp",
      target: "heating_system_circ_pump_voltage_nominal",
      requestedValue: newVolt,
      confirmedValue: isSim ? null : newVolt,
      summary: isDe ? `${isSim ? "W\xFCrde HUP-Nominalspannung anheben" : "HUP-Nominalspannung angehoben"}: ${hupAktiv} V \u2192 ${newVolt} V (Spreizung ${spreizung} K > ${maxSpreizung} K).` : `${isSim ? "Would raise HUP nominal voltage" : "Raised HUP nominal voltage"}: ${hupAktiv} V \u2192 ${newVolt} V (spread ${spreizung} K > ${maxSpreizung} K).`,
      metrics: { spreadK: spreizung, maxSpreadK: maxSpreizung, prevVolt: hupAktiv, newVolt }
    });
    (0, import_logger.writeLog)(
      isSim ? `[SIMULATION] HUP: Temperature spread too high (${spreizung}K > ${maxSpreizung}K). Would scale nominal voltage up to ${newVolt}V.` : `HUP: Temperature spread too high (${spreizung}K > ${maxSpreizung}K). Scaling nominal voltage up to ${newVolt}V.`,
      "info",
      adapter
    );
    return now;
  }
  return lastPumpOptimization;
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  handleHupOptimization
});
//# sourceMappingURL=hupManager.js.map
