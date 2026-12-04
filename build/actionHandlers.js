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
async function handleZwangswarmwasser(adapter, id) {
  var _a, _b, _c;
  const localId = id.replace(`${adapter.namespace}.`, "");
  await adapter.setState(localId, { val: false, ack: true });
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
        summary: "Zwangswarmwasser abgebrochen: Warmwasser-Istwert fehlt oder ist unplausibel.",
        reason: `wwIst=${String(wwIstState == null ? void 0 : wwIstState.val)}`
      });
      (0, import_logger.writeLog)(
        `Forced hot water: Aborted - Actual hot water temperature is missing or implausible (${String(wwIstState == null ? void 0 : wwIstState.val)}).`,
        "warn"
      );
      return;
    }
    const fallbackWw = parseFloat(String((_a = adapter.config.sync_warmwater_target_temperature) != null ? _a : 54).replace(",", ".")) || 54;
    const wwSoll = (_b = readFiniteNumber(wwSollState)) != null ? _b : fallbackWw;
    const wwHyst = (_c = readFiniteNumber(wwHystState)) != null ? _c : 2;
    const rawForceSoll = Math.round((wwIst + wwHyst + 1.5) * 10) / 10;
    const forceSoll = Math.min(CONSTANTS.MAX_WW_TARGET, Math.max(CONSTANTS.MIN_WW_TARGET, rawForceSoll));
    const nextOriginalTarget = adapter.config.idle_defaults_aktiv === true || (0, import_pvManager.isPvBoostActive)(adapter) ? fallbackWw : wwSoll;
    await adapter.syncConfigValue("temperature_hot_water_target", forceSoll);
    await (0, import_decisionLogger.recordDecision)(adapter, {
      rule: "Action",
      outcome: (0, import_decisionLogger.isSimulationMode)(adapter) ? "simulated" : "applied",
      channel: (0, import_decisionLogger.isSimulationMode)(adapter) ? "simulation" : "tcp",
      target: "temperature_hot_water_target",
      requestedValue: forceSoll,
      confirmedValue: (0, import_decisionLogger.isSimulationMode)(adapter) ? null : forceSoll,
      summary: (0, import_decisionLogger.isSimulationMode)(adapter) ? `W\xFCrde Zwangswarmwasser ausl\xF6sen: Sollwert auf ${forceSoll} \xB0C.` : `Zwangswarmwasser ausgel\xF6st: Sollwert tempor\xE4r auf ${forceSoll} \xB0C gesetzt.`,
      metrics: { wwIst, wwHyst }
    });
    if (adapter.forcedWwOriginalTarget === null || adapter.forcedWwOriginalTarget === void 0) {
      adapter.forcedWwOriginalTarget = nextOriginalTarget;
    }
    (0, import_logger.writeLog)(
      `Forced hot water: Triggered - Target temporarily set to ${forceSoll}\xB0C (actual: ${wwIst}\xB0C, hysteresis: ${wwHyst}K).`,
      "info"
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`Error executing forced hot water: ${msg}`, "error");
  }
}
async function handleZwangsheizen(adapter, id) {
  var _a;
  const localId = id.replace(`${adapter.namespace}.`, "");
  await adapter.setState(localId, { val: false, ack: true });
  try {
    const [bzState, rlState, rlSollState, hystereseState] = await Promise.all([
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("WP_BZ_akt")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("temperature_return")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("temperature_target_return")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("returnTemperatureHysteresis"))
    ]);
    const bzVal = readFiniteNumber(bzState);
    if (bzVal === 0) {
      (0, import_logger.writeLog)("Forced heating: Ignored - Heat pump is already in heating mode.", "info");
      return;
    }
    const ruecklauf = readFiniteNumber(rlState);
    const ruecklaufSoll = readFiniteNumber(rlSollState);
    if (ruecklauf === null || ruecklauf < CONSTANTS.MIN_PLAUSIBLE_RETURN_TEMP || ruecklauf > CONSTANTS.MAX_PLAUSIBLE_RETURN_TEMP || ruecklaufSoll === null || ruecklaufSoll < CONSTANTS.MIN_PLAUSIBLE_RETURN_TARGET || ruecklaufSoll > CONSTANTS.MAX_PLAUSIBLE_RETURN_TARGET) {
      (0, import_logger.writeLog)(
        `Forced heating: Aborted - Return temperature (${String(rlState == null ? void 0 : rlState.val)}) or target (${String(rlSollState == null ? void 0 : rlSollState.val)}) is missing or implausible.`,
        "warn"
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
      `Forced heating: Triggered - Dynamic heating offset temporarily raised by +${neededDeltaK} K.`,
      "info"
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`Error executing forced heating: ${msg}`, "error");
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  handleZwangsheizen,
  handleZwangswarmwasser
});
//# sourceMappingURL=actionHandlers.js.map
