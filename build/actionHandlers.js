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
var actionHandlers_exports = {};
__export(actionHandlers_exports, {
  handleZwangsheizen: () => handleZwangsheizen,
  handleZwangswarmwasser: () => handleZwangswarmwasser
});
module.exports = __toCommonJS(actionHandlers_exports);
var import_decisionLogger = require("./decisionLogger");
var import_logger = require("./logger");
var import_pvManager = require("./pvManager");
var import_stateMapping = require("./stateMapping");
const CONSTANTS = {
  MIN_WW_TARGET: 30,
  MAX_WW_TARGET: 70,
  MIN_PLAUSIBLE_WW_TEMP: 5,
  MAX_PLAUSIBLE_WW_TEMP: 85,
  MIN_PLAUSIBLE_RETURN_TEMP: -20,
  MAX_PLAUSIBLE_RETURN_TEMP: 90,
  MIN_PLAUSIBLE_RETURN_TARGET: 5,
  MAX_PLAUSIBLE_RETURN_TARGET: 80
};
function readFiniteNumber(state) {
  if (!state || state.val === null || state.val === void 0 || state.val === "") {
    return null;
  }
  const num = typeof state.val === "number" ? state.val : parseFloat(String(state.val).trim().replace(",", "."));
  return Number.isFinite(num) ? num : null;
}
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
async function handleZwangswarmwasser(adapter, id) {
  var _a, _b, _c;
  const localId = id.replace(`${adapter.namespace}.`, "");
  await adapter.setState(localId, { val: false, ack: true });
  const cfg = adapter.config;
  const isDe = cfg.language === "de";
  const isSim = (0, import_decisionLogger.isSimulationMode)(adapter);
  try {
    const [wwIstState, wwSollState, wwHystState] = await Promise.all([
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("Wamwassertemperatur_Ist")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("Wamwassertemperatur_Soll")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("hotWaterTemperatureHysteresis"))
    ]);
    const wwIst = readFiniteNumber(wwIstState);
    if (wwIst === null || wwIst < CONSTANTS.MIN_PLAUSIBLE_WW_TEMP || wwIst > CONSTANTS.MAX_PLAUSIBLE_WW_TEMP) {
      await (0, import_decisionLogger.recordDecision)(adapter, {
        rule: "Action",
        outcome: "blocked",
        channel: "none",
        target: "temperature_hot_water_target",
        summary: isDe ? "Zwangswarmwasser abgebrochen: Warmwasser-Istwert fehlt oder ist unplausibel." : "Forced hot water aborted: Actual hot water temperature is missing or implausible.",
        reason: `wwIst=${String(wwIstState == null ? void 0 : wwIstState.val)}`
      });
      (0, import_logger.writeLog)(
        `Forced hot water: Aborted - Actual hot water temperature is missing or implausible (${String(wwIstState == null ? void 0 : wwIstState.val)}).`,
        "warn",
        adapter
      );
      return;
    }
    const fallbackWw = parseConfigNumber(adapter.config.sync_warmwater_target_temperature, 54);
    const wwSoll = (_a = readFiniteNumber(wwSollState)) != null ? _a : fallbackWw;
    const wwHyst = (_b = readFiniteNumber(wwHystState)) != null ? _b : 2;
    const rawForceSoll = Math.round(Math.max(wwSoll, wwIst + wwHyst + 1.5) * 10) / 10;
    const forceSoll = Math.min(CONSTANTS.MAX_WW_TARGET, Math.max(CONSTANTS.MIN_WW_TARGET, rawForceSoll));
    const nextOriginalTarget = adapter.config.idle_defaults_aktiv === true || (0, import_pvManager.isPvBoostActive)(adapter) ? fallbackWw : wwSoll;
    const usesModbusWw = Boolean(
      ((_c = adapter.modbusManager) == null ? void 0 : _c.isAvailable) && adapter.config.modbus_active && cfg.sync_modbus_holding_5 === true
    );
    const channel = isSim ? "simulation" : usesModbusWw ? "modbus" : "tcp";
    await adapter.syncConfigValue("temperature_hot_water_target", forceSoll);
    await (0, import_decisionLogger.recordDecision)(adapter, {
      rule: "Action",
      outcome: isSim ? "simulated" : "applied",
      channel,
      target: "temperature_hot_water_target",
      requestedValue: forceSoll,
      confirmedValue: isSim ? null : forceSoll,
      summary: isDe ? isSim ? `W\xFCrde Zwangswarmwasser ausl\xF6sen: Sollwert auf ${forceSoll} \xB0C.` : `Zwangswarmwasser ausgel\xF6st: Sollwert tempor\xE4r auf ${forceSoll} \xB0C gesetzt.` : isSim ? `Would trigger forced hot water: Target set to ${forceSoll} \xB0C.` : `Forced hot water triggered: Target temporarily set to ${forceSoll} \xB0C.`,
      metrics: { wwIst, wwSoll, wwHyst }
    });
    if (!isSim && (adapter.forcedWwOriginalTarget === null || adapter.forcedWwOriginalTarget === void 0)) {
      adapter.forcedWwOriginalTarget = nextOriginalTarget;
    }
    (0, import_logger.writeLog)(
      isSim ? `[SIMULATION] Forced hot water: Would temporarily set target to ${forceSoll}\xB0C (actual: ${wwIst}\xB0C, target: ${wwSoll}\xB0C, hysteresis: ${wwHyst}K).` : `Forced hot water: Triggered - Target temporarily set to ${forceSoll}\xB0C (actual: ${wwIst}\xB0C, target: ${wwSoll}\xB0C, hysteresis: ${wwHyst}K).`,
      "info",
      adapter
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await (0, import_decisionLogger.recordDecision)(adapter, {
      rule: "Action",
      outcome: "error",
      channel: "none",
      target: "temperature_hot_water_target",
      summary: isDe ? "Zwangswarmwasser fehlgeschlagen: Fehler beim Schreiben des Zielwerts." : "Forced hot water failed: Error writing target temperature.",
      reason: msg
    });
    (0, import_logger.writeLog)(`Error executing forced hot water: ${msg}`, "error", adapter);
  }
}
async function handleZwangsheizen(adapter, id) {
  var _a;
  const localId = id.replace(`${adapter.namespace}.`, "");
  await adapter.setState(localId, { val: false, ack: true });
  const cfg = adapter.config;
  const isDe = cfg.language === "de";
  const isSim = (0, import_decisionLogger.isSimulationMode)(adapter);
  try {
    const [bzState, rlState, rlSollState, hystereseState] = await Promise.all([
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("WP_BZ_akt")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("temperature_return")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("temperature_target_return")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("returnTemperatureHysteresis"))
    ]);
    const bzVal = readFiniteNumber(bzState);
    if (bzVal === 0) {
      await (0, import_decisionLogger.recordDecision)(adapter, {
        rule: "Action",
        outcome: "skipped",
        channel: "none",
        target: "heating_temperature",
        summary: isDe ? "Zwangsheizen \xFCbersprungen: W\xE4rmepumpe befindet sich bereits im Heizbetrieb." : "Forced heating skipped: Heat pump is already in heating mode.",
        metrics: { bzVal }
      });
      (0, import_logger.writeLog)("Forced heating: Ignored - Heat pump is already in heating mode.", "info", adapter);
      return;
    }
    const ruecklauf = readFiniteNumber(rlState);
    const ruecklaufSoll = readFiniteNumber(rlSollState);
    if (ruecklauf === null || ruecklauf < CONSTANTS.MIN_PLAUSIBLE_RETURN_TEMP || ruecklauf > CONSTANTS.MAX_PLAUSIBLE_RETURN_TEMP || ruecklaufSoll === null || ruecklaufSoll < CONSTANTS.MIN_PLAUSIBLE_RETURN_TARGET || ruecklaufSoll > CONSTANTS.MAX_PLAUSIBLE_RETURN_TARGET) {
      await (0, import_decisionLogger.recordDecision)(adapter, {
        rule: "Action",
        outcome: "blocked",
        channel: "none",
        target: "heating_temperature",
        summary: isDe ? "Zwangsheizen abgebrochen: R\xFCcklauf-Ist- oder Sollwert fehlt bzw. ist unplausibel." : "Forced heating aborted: Return temperature or target is missing or implausible.",
        reason: `rl=${String(rlState == null ? void 0 : rlState.val)}, rlSoll=${String(rlSollState == null ? void 0 : rlSollState.val)}`
      });
      (0, import_logger.writeLog)(
        `Forced heating: Aborted - Return temperature (${String(rlState == null ? void 0 : rlState.val)}) or target (${String(rlSollState == null ? void 0 : rlSollState.val)}) is missing or implausible.`,
        "warn",
        adapter
      );
      return;
    }
    const hysterese = (_a = readFiniteNumber(hystereseState)) != null ? _a : 1.5;
    const neededDeltaK = Math.max(
      hysterese + 0.5,
      Math.ceil((ruecklauf - ruecklaufSoll + hysterese + 0.5) * 10) / 10
    );
    await adapter.activateForcedHeatingBoost("ForcedHeating", neededDeltaK);
    (0, import_logger.writeLog)(
      isSim ? `[SIMULATION] Forced heating: Would raise dynamic heating offset temporarily by +${neededDeltaK} K.` : `Forced heating: Triggered - Dynamic heating offset temporarily raised by +${neededDeltaK} K.`,
      "info",
      adapter
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await (0, import_decisionLogger.recordDecision)(adapter, {
      rule: "Action",
      outcome: "error",
      channel: "none",
      target: "heating_temperature",
      summary: isDe ? "Zwangsheizen fehlgeschlagen: Fehler beim Anheben der Parallelverschiebung." : "Forced heating failed: Error raising heating offset.",
      reason: msg
    });
    (0, import_logger.writeLog)(`Error executing forced heating: ${msg}`, "error", adapter);
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  handleZwangsheizen,
  handleZwangswarmwasser
});
//# sourceMappingURL=actionHandlers.js.map
