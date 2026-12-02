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
var import_logger = require("./logger");
var import_pvManager = require("./pvManager");
var import_stateMapping = require("./stateMapping");
const CONSTANTS = {
  /** Status-Code für den Ruhezustand der Anlage */
  STATE_IDLE: 5,
  /** Plausibilitätsgrenzen für Warmwasser-Sensor (°C) */
  WW_SENSOR_MIN: 5,
  WW_SENSOR_MAX: 85,
  /** Zulässiger Zieltemperatur-Bereich für Warmwasser (°C) */
  MIN_WW_TEMP: 30,
  MAX_WW_TEMP: 70,
  /** Plausibilitätsgrenzen für Rücklauftemperaturen (°C) */
  RETURN_SENSOR_MIN: 5,
  RETURN_SENSOR_MAX: 80,
  RETURN_TARGET_MIN: 10,
  RETURN_TARGET_MAX: 70
};
function readFiniteNumber(state) {
  if (!state || state.val === null || state.val === void 0 || state.val === "") {
    return null;
  }
  if (typeof state.val === "number") {
    return Number.isFinite(state.val) ? state.val : null;
  }
  if (typeof state.val === "string") {
    const parsed = Number(state.val.trim().replace(",", "."));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}
async function handleZwangswarmwasser(adapter, id) {
  var _a;
  try {
    const localId = id.replace(`${adapter.namespace}.`, "");
    await adapter.setState(localId, { val: false, ack: true });
    const [wwIstState, wwSollState, wwHystereseState] = await Promise.all([
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("Wamwassertemperatur_Ist")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("Wamwassertemperatur_Soll")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("hotWaterTemperatureHysteresis"))
    ]);
    const wwIst = readFiniteNumber(wwIstState);
    const wwSoll = readFiniteNumber(wwSollState);
    const rawHysterese = readFiniteNumber(wwHystereseState);
    const wwHysterese = rawHysterese !== null && rawHysterese >= 0.5 && rawHysterese <= 15 ? rawHysterese : 2;
    if (wwIst === null || wwIst < CONSTANTS.WW_SENSOR_MIN || wwIst > CONSTANTS.WW_SENSOR_MAX) {
      (0, import_logger.writeLog)(
        `Forced hot water: Aborted - Missing or implausible actual hot water temperature (${String(wwIstState == null ? void 0 : wwIstState.val)}).`,
        "warn"
      );
      return;
    }
    if (wwSoll === null || wwSoll < CONSTANTS.MIN_WW_TEMP || wwSoll > CONSTANTS.MAX_WW_TEMP) {
      (0, import_logger.writeLog)(
        `Forced hot water: Aborted - Missing or implausible hot water target temperature (${String(wwSollState == null ? void 0 : wwSollState.val)}).`,
        "warn"
      );
      return;
    }
    if (wwIst >= wwSoll - 1) {
      (0, import_logger.writeLog)(
        `Forced hot water: Ignored - Actual (${wwIst}\xB0C) is already sufficient (Target: ${wwSoll}\xB0C).`,
        "info"
      );
      return;
    }
    let forceSoll = Math.round((wwIst + wwHysterese + 1.5) * 10) / 10;
    if (forceSoll < CONSTANTS.MIN_WW_TEMP) {
      forceSoll = CONSTANTS.MIN_WW_TEMP;
    } else if (forceSoll > CONSTANTS.MAX_WW_TEMP) {
      forceSoll = CONSTANTS.MAX_WW_TEMP;
    }
    if (!Number.isFinite(forceSoll)) {
      (0, import_logger.writeLog)("Forced hot water: Aborted - Calculated target temperature is not finite.", "error");
      return;
    }
    if (adapter.forcedWwOriginalTarget === null || adapter.forcedWwOriginalTarget === void 0) {
      const parsedFallback = parseFloat(
        String((_a = adapter.config.sync_warmwater_target_temperature) != null ? _a : 54).replace(",", ".")
      );
      const fallbackWw = Number.isFinite(parsedFallback) ? parsedFallback : 54;
      adapter.forcedWwOriginalTarget = adapter.config.idle_defaults_aktiv === true || import_pvManager.pvIsBoostActive ? fallbackWw : wwSoll;
    }
    await adapter.syncConfigValue("temperature_hot_water_target", forceSoll);
    (0, import_logger.writeLog)(
      `Forced hot water: Triggered - Actual (${wwIst}\xB0C) < Target-1 (${wwSoll - 1}\xB0C). Target temperature temporarily set to ${forceSoll}\xB0C.`,
      "info"
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`Forced hot water: Error during execution - ${msg}`, "error");
  }
}
async function handleZwangsheizen(adapter, id) {
  try {
    const localId = id.replace(`${adapter.namespace}.`, "");
    await adapter.setState(localId, { val: false, ack: true });
    const [bzState, ruecklaufState, ruecklaufSollState, hystereseState] = await Promise.all([
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("WP_BZ_akt")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("temperature_return")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("temperature_target_return")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("returnTemperatureHysteresis"))
    ]);
    const bzVal = readFiniteNumber(bzState);
    const ruecklauf = readFiniteNumber(ruecklaufState);
    const ruecklaufSoll = readFiniteNumber(ruecklaufSollState);
    const rawHysterese = readFiniteNumber(hystereseState);
    const hysterese = rawHysterese !== null && rawHysterese >= 0.5 && rawHysterese <= 10 ? rawHysterese : 1.5;
    if (bzVal === null) {
      (0, import_logger.writeLog)("Forced heating: Aborted - Current operating state (WP_BZ_akt) is unavailable.", "warn");
      return;
    }
    if (bzVal !== CONSTANTS.STATE_IDLE) {
      (0, import_logger.writeLog)(`Forced heating: Ignored - System is not idle (Status: ${bzVal}).`, "info");
      return;
    }
    if (ruecklauf === null || ruecklauf < CONSTANTS.RETURN_SENSOR_MIN || ruecklauf > CONSTANTS.RETURN_SENSOR_MAX) {
      (0, import_logger.writeLog)(
        `Forced heating: Aborted - Missing or implausible return temperature (${String(ruecklaufState == null ? void 0 : ruecklaufState.val)}).`,
        "warn"
      );
      return;
    }
    if (ruecklaufSoll === null || ruecklaufSoll < CONSTANTS.RETURN_TARGET_MIN || ruecklaufSoll > CONSTANTS.RETURN_TARGET_MAX) {
      (0, import_logger.writeLog)(
        `Forced heating: Aborted - Missing or implausible target return temperature (${String(ruecklaufSollState == null ? void 0 : ruecklaufSollState.val)}).`,
        "warn"
      );
      return;
    }
    if (ruecklauf >= ruecklaufSoll + hysterese) {
      (0, import_logger.writeLog)(
        `Forced heating: Ignored - Return temperature high enough (${ruecklauf}\xB0C >= ${ruecklaufSoll + hysterese}\xB0C).`,
        "info"
      );
      return;
    }
    const neededDeltaK = Math.max(
      hysterese + 0.5,
      Math.ceil((ruecklauf - ruecklaufSoll + hysterese + 0.5) * 10) / 10
    );
    if (!Number.isFinite(neededDeltaK)) {
      (0, import_logger.writeLog)("Forced heating: Aborted - Calculated heating offset delta is not finite.", "error");
      return;
    }
    await adapter.activateForcedHeatingBoost("ForcedHeating", neededDeltaK);
    (0, import_logger.writeLog)(
      `Forced heating: Triggered - Dynamic heating offset temporarily raised by +${neededDeltaK} K.`,
      "info"
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`Forced heating: Error during execution - ${msg}`, "error");
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  handleZwangsheizen,
  handleZwangswarmwasser
});
//# sourceMappingURL=actionHandlers.js.map
