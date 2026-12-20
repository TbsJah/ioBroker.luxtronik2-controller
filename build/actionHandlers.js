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
  clearForcedWwOverrideMeta: () => clearForcedWwOverrideMeta,
  getForcedWwOverrideMeta: () => getForcedWwOverrideMeta,
  handleZwangsheizen: () => handleZwangsheizen,
  handleZwangswarmwasser: () => handleZwangswarmwasser,
  readValidatedNumberState: () => readValidatedNumberState
});
module.exports = __toCommonJS(actionHandlers_exports);
var import_decisionLogger = require("./decisionLogger");
var import_logger = require("./logger");
var import_pvManager = require("./pvManager");
var import_stateMapping = require("./stateMapping");
const CONSTANTS = {
  MIN_WW_TARGET: 30,
  MAX_WW_TARGET: 70,
  DEFAULT_WW_TARGET: 54,
  DEFAULT_WW_HYSTERESIS: 2,
  DEFAULT_RETURN_HYSTERESIS: 1.5,
  MIN_HYSTERESIS: 0.1,
  MAX_HYSTERESIS: 15,
  MIN_PLAUSIBLE_WW_TEMP: 5,
  MAX_PLAUSIBLE_WW_TEMP: 85,
  MIN_PLAUSIBLE_WW_TARGET: 10,
  MAX_PLAUSIBLE_WW_TARGET: 75,
  MIN_PLAUSIBLE_RETURN_TEMP: -20,
  MAX_PLAUSIBLE_RETURN_TEMP: 90,
  MIN_PLAUSIBLE_RETURN_TARGET: 5,
  MAX_PLAUSIBLE_RETURN_TARGET: 80,
  MIN_BZ_CODE: 0,
  MAX_BZ_CODE: 15,
  MIN_SENSOR_MAX_AGE_MS: 10 * 60 * 1e3,
  MAX_FUTURE_SKEW_MS: 60 * 1e3
};
const STRICT_NUMBER_REGEX = /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/;
const forcedWwOverrideMetaByAdapter = /* @__PURE__ */ new WeakMap();
function getForcedWwOverrideMeta(adapter) {
  var _a;
  return (_a = forcedWwOverrideMetaByAdapter.get(adapter)) != null ? _a : null;
}
function clearForcedWwOverrideMeta(adapter) {
  forcedWwOverrideMetaByAdapter.delete(adapter);
}
function parseStrictFiniteNumber(raw) {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed || !STRICT_NUMBER_REGEX.test(trimmed)) {
      return null;
    }
    const num = Number(trimmed.replace(",", "."));
    return Number.isFinite(num) ? num : null;
  }
  return null;
}
function parseConfigNumber(val, fallback) {
  const parsed = parseStrictFiniteNumber(val);
  return parsed !== null ? parsed : fallback;
}
function getMaxTelemetryAgeMs(adapter) {
  var _a, _b;
  const cfg = adapter.config;
  const pollSec = parseConfigNumber((_b = (_a = cfg.poll_interval) != null ? _a : cfg.interval) != null ? _b : cfg.intervall, 45);
  const clampedPollSec = Math.min(3600, Math.max(5, pollSec));
  return Math.max(CONSTANTS.MIN_SENSOR_MAX_AGE_MS, clampedPollSec * 5 * 1e3);
}
async function checkTelemetryPollFreshness(adapter, maxAgeMs, nowMs) {
  try {
    const lastUpdate = await adapter.getStateAsync("info.lastUpdate");
    if (!lastUpdate || lastUpdate.val === null || lastUpdate.val === void 0 || lastUpdate.val === "") {
      return { status: "unavailable" };
    }
    if (lastUpdate.ack === false) {
      return { status: "unavailable" };
    }
    if (lastUpdate.q !== void 0 && lastUpdate.q !== null && (typeof lastUpdate.q !== "number" || !Number.isFinite(lastUpdate.q) || lastUpdate.q !== 0)) {
      return { status: "unavailable" };
    }
    let pollMs = null;
    if (typeof lastUpdate.val === "number" && Number.isFinite(lastUpdate.val) && lastUpdate.val > 0) {
      pollMs = lastUpdate.val;
    } else if (typeof lastUpdate.val === "string") {
      const parsed = Date.parse(lastUpdate.val);
      if (Number.isFinite(parsed) && parsed > 0) {
        pollMs = parsed;
      }
    }
    if (pollMs === null) {
      return { status: "unavailable" };
    }
    const ageMs = nowMs - pollMs;
    if (ageMs > maxAgeMs) {
      return {
        status: "stale",
        detail: `age=${Math.round(ageMs / 1e3)}s>max=${Math.round(maxAgeMs / 1e3)}s`
      };
    }
    if (ageMs < -CONSTANTS.MAX_FUTURE_SKEW_MS) {
      return { status: "unavailable" };
    }
    return { status: "fresh", pollMs };
  } catch {
    return { status: "unavailable" };
  }
}
function isModbusChannelEnabled(adapter, configKey, register, isCoil = false) {
  const cfg = adapter.config;
  const modbusMgr = adapter.modbusManager;
  return Boolean(
    (modbusMgr == null ? void 0 : modbusMgr.isAvailable) && adapter.config.modbus_active && cfg[configKey] === true && (typeof modbusMgr.supportsWrite !== "function" || modbusMgr.supportsWrite(register, isCoil))
  );
}
function readValidatedNumberState(state, options = {}) {
  var _a, _b, _c;
  if (!state || state.val === null || state.val === void 0 || state.val === "") {
    return { ok: false, reason: "missing", detail: `val=${String(state == null ? void 0 : state.val)}` };
  }
  if (state.q !== void 0 && state.q !== null) {
    if (typeof state.q !== "number" || !Number.isFinite(state.q) || state.q !== 0) {
      const qDetail = typeof state.q === "number" && Number.isFinite(state.q) ? `0x${state.q.toString(16)}` : String(state.q);
      return { ok: false, reason: "bad_quality", detail: `q=${qDetail}` };
    }
  }
  if (options.requireAck !== false && state.ack === false) {
    return { ok: false, reason: "unconfirmed", detail: "ack=false" };
  }
  if (typeof state.val !== "number" && typeof state.val !== "string") {
    return { ok: false, reason: "invalid_type", detail: `type=${typeof state.val}` };
  }
  const num = parseStrictFiniteNumber(state.val);
  if (num === null) {
    return { ok: false, reason: "invalid_number", detail: `val=${String(state.val)}` };
  }
  if (options.integer === true && !Number.isInteger(num)) {
    return { ok: false, reason: "invalid_number", detail: `non-integer=${num}` };
  }
  const now = (_a = options.now) != null ? _a : Date.now();
  let ts = null;
  let ageMs = null;
  if (state.ts !== void 0 && state.ts !== null) {
    if (typeof state.ts !== "number" || !Number.isFinite(state.ts) || state.ts <= 0) {
      return { ok: false, reason: "invalid_timestamp", detail: `ts=${String(state.ts)}` };
    }
    ts = state.ts;
    ageMs = now - state.ts;
    if (options.maxAgeMs !== void 0 && options.maxAgeMs > 0) {
      if (ageMs > options.maxAgeMs) {
        return {
          ok: false,
          reason: "stale",
          detail: `age=${Math.round(ageMs / 1e3)}s>max=${Math.round(options.maxAgeMs / 1e3)}s`
        };
      }
      if (ageMs < -CONSTANTS.MAX_FUTURE_SKEW_MS) {
        return {
          ok: false,
          reason: "invalid_timestamp",
          detail: `future=${Math.round(-ageMs / 1e3)}s`
        };
      }
    }
  } else if (options.requireTimestamp === true) {
    return { ok: false, reason: "invalid_timestamp", detail: "ts=missing" };
  }
  if (options.min !== void 0 && num < options.min || options.max !== void 0 && num > options.max) {
    return {
      ok: false,
      reason: "out_of_range",
      detail: `val=${num},range=[${(_b = options.min) != null ? _b : "-inf"},${(_c = options.max) != null ? _c : "+inf"}]`
    };
  }
  return {
    ok: true,
    value: num,
    ts,
    ageMs,
    quality: typeof state.q === "number" ? state.q : 0
  };
}
async function handleZwangswarmwasser(adapter, id) {
  const localId = id.replace(`${adapter.namespace}.`, "");
  await adapter.setState(localId, { val: false, ack: true });
  const cfg = adapter.config;
  const isDe = cfg.language === "de";
  const isSim = (0, import_decisionLogger.isSimulationMode)(adapter);
  const now = Date.now();
  const maxAgeMs = getMaxTelemetryAgeMs(adapter);
  try {
    const [pollFreshness, wwIstState, wwSollState, wwHystState] = await Promise.all([
      checkTelemetryPollFreshness(adapter, maxAgeMs, now),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("Wamwassertemperatur_Ist")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("Wamwassertemperatur_Soll")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("hotWaterTemperatureHysteresis"))
    ]);
    if (pollFreshness.status === "stale") {
      const summary2 = isDe ? "Zwangswarmwasser abgebrochen: Letzter Telemetrie-Poll (info.lastUpdate) ist veraltet." : "Forced hot water aborted: Last telemetry poll (info.lastUpdate) is stale.";
      const reason = `telemetry_poll:stale(${pollFreshness.detail})`;
      await (0, import_decisionLogger.recordDecision)(adapter, {
        rule: "Action",
        outcome: "blocked",
        channel: "none",
        target: "temperature_hot_water_target",
        summary: summary2,
        reason
      });
      (0, import_logger.writeLog)(`Forced hot water: Aborted - Telemetry poll rejected (${reason}).`, "warn", adapter);
      return {
        action: "zwangswarmwasser",
        outcome: "blocked",
        channel: "none",
        target: "temperature_hot_water_target",
        summary: summary2,
        reason,
        ts: now
      };
    }
    const wwIstResult = readValidatedNumberState(wwIstState, {
      min: CONSTANTS.MIN_PLAUSIBLE_WW_TEMP,
      max: CONSTANTS.MAX_PLAUSIBLE_WW_TEMP,
      ...pollFreshness.status === "fresh" ? {} : { maxAgeMs },
      now
    });
    if (!wwIstResult.ok) {
      const summary2 = isDe ? "Zwangswarmwasser abgebrochen: Warmwasser-Istwert fehlt, ist fehlerhaft, veraltet oder unplausibel." : "Forced hot water aborted: Actual hot water temperature is missing, invalid, stale, or implausible.";
      const reason = `wwIst:${wwIstResult.reason}(${wwIstResult.detail})`;
      await (0, import_decisionLogger.recordDecision)(adapter, {
        rule: "Action",
        outcome: "blocked",
        channel: "none",
        target: "temperature_hot_water_target",
        summary: summary2,
        reason
      });
      (0, import_logger.writeLog)(`Forced hot water: Aborted - Actual hot water temperature rejected (${reason}).`, "warn", adapter);
      return {
        action: "zwangswarmwasser",
        outcome: "blocked",
        channel: "none",
        target: "temperature_hot_water_target",
        summary: summary2,
        reason,
        ts: now
      };
    }
    const wwIst = wwIstResult.value;
    const rawFallbackWw = parseConfigNumber(
      adapter.config.sync_warmwater_target_temperature,
      CONSTANTS.DEFAULT_WW_TARGET
    );
    const fallbackWw = Math.min(CONSTANTS.MAX_WW_TARGET, Math.max(CONSTANTS.MIN_WW_TARGET, rawFallbackWw));
    const wwSollResult = readValidatedNumberState(wwSollState, {
      min: CONSTANTS.MIN_PLAUSIBLE_WW_TARGET,
      max: CONSTANTS.MAX_PLAUSIBLE_WW_TARGET,
      now
    });
    const wwSoll = wwSollResult.ok ? wwSollResult.value : fallbackWw;
    const wwHystResult = readValidatedNumberState(wwHystState, {
      min: CONSTANTS.MIN_HYSTERESIS,
      max: CONSTANTS.MAX_HYSTERESIS,
      now
    });
    const wwHyst = wwHystResult.ok ? wwHystResult.value : CONSTANTS.DEFAULT_WW_HYSTERESIS;
    const rawForceSoll = Math.round(Math.max(wwSoll, wwIst + wwHyst + 1.5) * 10) / 10;
    const forceSoll = Math.min(CONSTANTS.MAX_WW_TARGET, Math.max(CONSTANTS.MIN_WW_TARGET, rawForceSoll));
    const pvBoostActive = (0, import_pvManager.isPvBoostActive)(adapter);
    const nextOriginalTarget = adapter.config.idle_defaults_aktiv === true || pvBoostActive ? fallbackWw : wwSoll;
    const usesModbusWw = isModbusChannelEnabled(adapter, "sync_modbus_holding_5", 5, false);
    const channel = isSim ? "simulation" : usesModbusWw ? "modbus" : "tcp";
    await adapter.syncConfigValue("temperature_hot_water_target", forceSoll);
    if (!isSim) {
      if (adapter.forcedWwOriginalTarget === null || adapter.forcedWwOriginalTarget === void 0) {
        adapter.forcedWwOriginalTarget = nextOriginalTarget;
      }
      forcedWwOverrideMetaByAdapter.set(adapter, {
        originalTarget: adapter.forcedWwOriginalTarget,
        appliedTarget: forceSoll,
        appliedAt: Date.now(),
        channel: usesModbusWw ? "modbus" : "tcp",
        pvBoostActive
      });
    }
    const summary = isDe ? isSim ? `W\xFCrde Zwangswarmwasser ausl\xF6sen: Sollwert auf ${forceSoll} \xB0C.` : `Zwangswarmwasser angefordert: Sollwert tempor\xE4r auf ${forceSoll} \xB0C gesetzt.` : isSim ? `Would trigger forced hot water: Target set to ${forceSoll} \xB0C.` : `Forced hot water requested: Target temporarily set to ${forceSoll} \xB0C.`;
    const metrics = {
      wwIst,
      wwSoll,
      wwHyst,
      pvBoostActive,
      wwSollFallback: !wwSollResult.ok,
      wwHystFallback: !wwHystResult.ok
    };
    await (0, import_decisionLogger.recordDecision)(adapter, {
      rule: "Action",
      outcome: isSim ? "simulated" : "applied",
      channel,
      target: "temperature_hot_water_target",
      requestedValue: forceSoll,
      confirmedValue: null,
      summary,
      metrics
    });
    (0, import_logger.writeLog)(
      isSim ? `[SIMULATION] Forced hot water: Would temporarily set target to ${forceSoll}\xB0C (actual: ${wwIst}\xB0C, target: ${wwSoll}\xB0C, hysteresis: ${wwHyst}K).` : `Forced hot water: Triggered - Target temporarily set to ${forceSoll}\xB0C (actual: ${wwIst}\xB0C, target: ${wwSoll}\xB0C, hysteresis: ${wwHyst}K).`,
      "info",
      adapter
    );
    return {
      action: "zwangswarmwasser",
      outcome: isSim ? "simulated" : "applied",
      channel,
      target: "temperature_hot_water_target",
      requestedValue: forceSoll,
      confirmedValue: null,
      summary,
      metrics,
      ts: Date.now()
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const summary = isDe ? "Zwangswarmwasser fehlgeschlagen: Fehler beim Schreiben des Zielwerts." : "Forced hot water failed: Error writing target temperature.";
    await (0, import_decisionLogger.recordDecision)(adapter, {
      rule: "Action",
      outcome: "error",
      channel: "none",
      target: "temperature_hot_water_target",
      summary,
      reason: msg
    });
    (0, import_logger.writeLog)(`Error executing forced hot water: ${msg}`, "error", adapter);
    return {
      action: "zwangswarmwasser",
      outcome: "error",
      channel: "none",
      target: "temperature_hot_water_target",
      summary,
      reason: msg,
      ts: Date.now()
    };
  }
}
async function handleZwangsheizen(adapter, id) {
  const localId = id.replace(`${adapter.namespace}.`, "");
  await adapter.setState(localId, { val: false, ack: true });
  const cfg = adapter.config;
  const isDe = cfg.language === "de";
  const isSim = (0, import_decisionLogger.isSimulationMode)(adapter);
  const now = Date.now();
  const maxAgeMs = getMaxTelemetryAgeMs(adapter);
  try {
    const [pollFreshness, bzState, rlState, rlSollState, hystereseState] = await Promise.all([
      checkTelemetryPollFreshness(adapter, maxAgeMs, now),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("WP_BZ_akt")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("temperature_return")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("temperature_target_return")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("returnTemperatureHysteresis"))
    ]);
    if (pollFreshness.status === "stale") {
      const summary2 = isDe ? "Zwangsheizen abgebrochen: Letzter Telemetrie-Poll (info.lastUpdate) ist veraltet." : "Forced heating aborted: Last telemetry poll (info.lastUpdate) is stale.";
      const reason = `telemetry_poll:stale(${pollFreshness.detail})`;
      await (0, import_decisionLogger.recordDecision)(adapter, {
        rule: "Action",
        outcome: "blocked",
        channel: "none",
        target: "heating_temperature",
        summary: summary2,
        reason
      });
      (0, import_logger.writeLog)(`Forced heating: Aborted - Telemetry poll rejected (${reason}).`, "warn", adapter);
      return {
        action: "zwangsheizen",
        outcome: "blocked",
        channel: "none",
        target: "heating_temperature",
        summary: summary2,
        reason,
        ts: now
      };
    }
    const stateFreshnessOpt = pollFreshness.status === "fresh" ? {} : { maxAgeMs };
    const bzResult = readValidatedNumberState(bzState, {
      min: CONSTANTS.MIN_BZ_CODE,
      max: CONSTANTS.MAX_BZ_CODE,
      integer: true,
      ...stateFreshnessOpt,
      now
    });
    if (!bzResult.ok) {
      const summary2 = isDe ? "Zwangsheizen abgebrochen: Betriebszustand fehlt, ist fehlerhaft oder veraltet." : "Forced heating aborted: Operating state is missing, invalid, or stale.";
      const reason = `WP_BZ_akt:${bzResult.reason}(${bzResult.detail})`;
      await (0, import_decisionLogger.recordDecision)(adapter, {
        rule: "Action",
        outcome: "blocked",
        channel: "none",
        target: "heating_temperature",
        summary: summary2,
        reason
      });
      (0, import_logger.writeLog)(`Forced heating: Aborted - Operating state rejected (${reason}).`, "warn", adapter);
      return {
        action: "zwangsheizen",
        outcome: "blocked",
        channel: "none",
        target: "heating_temperature",
        summary: summary2,
        reason,
        ts: now
      };
    }
    const bzVal = bzResult.value;
    if (bzVal === 0) {
      const summary2 = isDe ? "Zwangsheizen \xFCbersprungen: W\xE4rmepumpe befindet sich bereits im Heizbetrieb." : "Forced heating skipped: Heat pump is already in heating mode.";
      await (0, import_decisionLogger.recordDecision)(adapter, {
        rule: "Action",
        outcome: "skipped",
        channel: "none",
        target: "heating_temperature",
        summary: summary2,
        metrics: { bzVal }
      });
      (0, import_logger.writeLog)("Forced heating: Ignored - Heat pump is already in heating mode.", "info", adapter);
      return {
        action: "zwangsheizen",
        outcome: "skipped",
        channel: "none",
        target: "heating_temperature",
        summary: summary2,
        metrics: { bzVal },
        ts: now
      };
    }
    const rlResult = readValidatedNumberState(rlState, {
      min: CONSTANTS.MIN_PLAUSIBLE_RETURN_TEMP,
      max: CONSTANTS.MAX_PLAUSIBLE_RETURN_TEMP,
      ...stateFreshnessOpt,
      now
    });
    const rlSollResult = readValidatedNumberState(rlSollState, {
      min: CONSTANTS.MIN_PLAUSIBLE_RETURN_TARGET,
      max: CONSTANTS.MAX_PLAUSIBLE_RETURN_TARGET,
      ...stateFreshnessOpt,
      now
    });
    if (!rlResult.ok || !rlSollResult.ok) {
      const reasons = [];
      if (!rlResult.ok) {
        reasons.push(`rl:${rlResult.reason}(${rlResult.detail})`);
      }
      if (!rlSollResult.ok) {
        reasons.push(`rlSoll:${rlSollResult.reason}(${rlSollResult.detail})`);
      }
      const reason = reasons.join(", ");
      const summary2 = isDe ? "Zwangsheizen abgebrochen: R\xFCcklauf-Ist- oder Sollwert fehlt, ist fehlerhaft, veraltet oder unplausibel." : "Forced heating aborted: Return temperature or target is missing, invalid, stale, or implausible.";
      await (0, import_decisionLogger.recordDecision)(adapter, {
        rule: "Action",
        outcome: "blocked",
        channel: "none",
        target: "heating_temperature",
        summary: summary2,
        reason
      });
      (0, import_logger.writeLog)(`Forced heating: Aborted - Return sensor check failed (${reason}).`, "warn", adapter);
      return {
        action: "zwangsheizen",
        outcome: "blocked",
        channel: "none",
        target: "heating_temperature",
        summary: summary2,
        reason,
        ts: now
      };
    }
    const ruecklauf = rlResult.value;
    const ruecklaufSoll = rlSollResult.value;
    const hystereseResult = readValidatedNumberState(hystereseState, {
      min: CONSTANTS.MIN_HYSTERESIS,
      max: CONSTANTS.MAX_HYSTERESIS,
      now
    });
    const hysterese = hystereseResult.ok ? hystereseResult.value : CONSTANTS.DEFAULT_RETURN_HYSTERESIS;
    const neededDeltaK = Math.max(
      hysterese + 0.5,
      Math.ceil((ruecklauf - ruecklaufSoll + hysterese + 0.5) * 10) / 10
    );
    const usesModbusHeating = isModbusChannelEnabled(adapter, "sync_modbus_holding_23", 23, false);
    const channel = isSim ? "simulation" : usesModbusHeating ? "modbus" : "tcp";
    await adapter.activateForcedHeatingBoost("ForcedHeating", neededDeltaK);
    const summary = isDe ? isSim ? `W\xFCrde Zwangsheizen ausl\xF6sen: Parallelverschiebung tempor\xE4r um +${neededDeltaK} K anheben.` : `Zwangsheizen angefordert: Parallelverschiebung tempor\xE4r um +${neededDeltaK} K angehoben.` : isSim ? `Would trigger forced heating: Temporarily raise heating offset by +${neededDeltaK} K.` : `Forced heating requested: Temporarily raised heating offset by +${neededDeltaK} K.`;
    (0, import_logger.writeLog)(
      isSim ? `[SIMULATION] Forced heating: Would raise dynamic heating offset temporarily by +${neededDeltaK} K.` : `Forced heating: Triggered - Dynamic heating offset temporarily raised by +${neededDeltaK} K.`,
      "info",
      adapter
    );
    return {
      action: "zwangsheizen",
      outcome: isSim ? "simulated" : "applied",
      channel,
      target: "heating_temperature",
      requestedValue: neededDeltaK,
      confirmedValue: null,
      summary,
      metrics: {
        bzVal,
        ruecklauf,
        ruecklaufSoll,
        hysterese,
        hystereseFallback: !hystereseResult.ok,
        pvBoostActive: (0, import_pvManager.isPvBoostActive)(adapter)
      },
      ts: Date.now()
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const summary = isDe ? "Zwangsheizen fehlgeschlagen: Fehler beim Anheben der Parallelverschiebung." : "Forced heating failed: Error raising heating offset.";
    await (0, import_decisionLogger.recordDecision)(adapter, {
      rule: "Action",
      outcome: "error",
      channel: "none",
      target: "heating_temperature",
      summary,
      reason: msg
    });
    (0, import_logger.writeLog)(`Error executing forced heating: ${msg}`, "error", adapter);
    return {
      action: "zwangsheizen",
      outcome: "error",
      channel: "none",
      target: "heating_temperature",
      summary,
      reason: msg,
      ts: Date.now()
    };
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  clearForcedWwOverrideMeta,
  getForcedWwOverrideMeta,
  handleZwangsheizen,
  handleZwangswarmwasser,
  readValidatedNumberState
});
//# sourceMappingURL=actionHandlers.js.map
