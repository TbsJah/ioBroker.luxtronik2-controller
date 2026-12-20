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
  HUP_STATUS_STATE_ID: () => HUP_STATUS_STATE_ID,
  getLastHupStatus: () => getLastHupStatus,
  handleHupOptimization: () => handleHupOptimization,
  validateHupBounds: () => validateHupBounds
});
module.exports = __toCommonJS(hupManager_exports);
var import_actionHandlers = require("./actionHandlers");
var import_decisionLogger = require("./decisionLogger");
var import_logger = require("./logger");
var import_stateMapping = require("./stateMapping");
const HUP_STATUS_STATE_ID = "Information.12_SystemInfo.hup_status_json";
const CONSTANTS = {
  MIN_SPREAD_PLAUSIBLE_K: -20,
  MAX_SPREAD_PLAUSIBLE_K: 40,
  MIN_VOLTAGE_V: 0,
  MAX_VOLTAGE_V: 10,
  MAX_ALLOWED_STEP_V: 2,
  DEFAULT_STEP_V: 0.25,
  DEFAULT_INTERVAL_MIN: 10,
  DEFAULT_MIN_STABLE_HEATING_MIN: 5,
  MIN_SENSOR_MAX_AGE_MS: 5 * 6e4,
  MAX_SENSOR_MAX_AGE_MS: 15 * 6e4
};
const STRICT_NUMBER_REGEX = /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/;
const hupRuntimeByAdapter = /* @__PURE__ */ new WeakMap();
function parseStrictNumber(val) {
  if (typeof val === "number") {
    return Number.isFinite(val) ? val : null;
  }
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (trimmed === "" || !STRICT_NUMBER_REGEX.test(trimmed)) {
      return null;
    }
    const parsed = Number(trimmed.replace(",", "."));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}
function getHupRuntime(adapter) {
  let runtime = hupRuntimeByAdapter.get(adapter);
  if (!runtime) {
    runtime = {
      wasHeating: false,
      heatingStartedAt: null,
      lastStatus: null
    };
    hupRuntimeByAdapter.set(adapter, runtime);
  }
  return runtime;
}
function getMaxHupSensorAgeMs(adapter) {
  var _a, _b;
  const cfg = adapter.config;
  const pollSec = (_b = parseStrictNumber((_a = cfg.interval) != null ? _a : cfg.poll_interval)) != null ? _b : 45;
  const clampedPoll = Math.min(3600, Math.max(5, pollSec));
  return Math.min(
    CONSTANTS.MAX_SENSOR_MAX_AGE_MS,
    Math.max(CONSTANTS.MIN_SENSOR_MAX_AGE_MS, Math.round(clampedPoll * 5 * 1e3))
  );
}
function validateHupBounds(adapter) {
  var _a, _b, _c, _d, _e, _f;
  const cfg = adapter.config;
  const minSpreadK = (_a = parseStrictNumber(cfg.hup_spreizung_min)) != null ? _a : 6.5;
  const maxSpreadK = (_b = parseStrictNumber(cfg.hup_spreizung_max)) != null ? _b : 7.5;
  const rawStep = parseStrictNumber(cfg.hup_voltage_step);
  const stepV = rawStep !== null ? rawStep : CONSTANTS.DEFAULT_STEP_V;
  const rawMinVolt = (_c = parseStrictNumber(cfg.hup_voltage_limit_min)) != null ? _c : 3;
  const rawMaxVolt = (_d = parseStrictNumber(cfg.hup_voltage_limit_max)) != null ? _d : 10;
  const intervalMin = Math.max(1, (_e = parseStrictNumber(cfg.hup_interval_min)) != null ? _e : CONSTANTS.DEFAULT_INTERVAL_MIN);
  const minStableHeatingMin = Math.max(
    0,
    (_f = parseStrictNumber(cfg.hup_min_stable_min)) != null ? _f : CONSTANTS.DEFAULT_MIN_STABLE_HEATING_MIN
  );
  const bounds = {
    minSpreadK,
    maxSpreadK,
    minVolt: rawMinVolt,
    maxVolt: rawMaxVolt,
    stepV,
    intervalMin,
    minStableHeatingMin
  };
  if (minSpreadK < 0.5 || maxSpreadK > 25 || minSpreadK >= maxSpreadK) {
    return {
      valid: false,
      bounds,
      reason: `invalid spread bounds (${minSpreadK}..${maxSpreadK} K)`
    };
  }
  if (rawMinVolt < CONSTANTS.MIN_VOLTAGE_V || rawMaxVolt > CONSTANTS.MAX_VOLTAGE_V || rawMinVolt >= rawMaxVolt) {
    return {
      valid: false,
      bounds,
      reason: `invalid voltage bounds (${rawMinVolt}..${rawMaxVolt} V; expected 0..10 V with min < max)`
    };
  }
  if (stepV <= 0 || stepV > CONSTANTS.MAX_ALLOWED_STEP_V || stepV > rawMaxVolt - rawMinVolt) {
    return {
      valid: false,
      bounds,
      reason: `invalid voltage step (${stepV} V; must be > 0 and <= ${Math.min(CONSTANTS.MAX_ALLOWED_STEP_V, rawMaxVolt - rawMinVolt)} V)`
    };
  }
  return { valid: true, bounds };
}
async function resolvePumpType(adapter) {
  var _a;
  let stateRejectedReason = null;
  try {
    const maxPwmState = await adapter.getStateAsync((0, import_stateMapping.getDpPath)("heating_max_circ_pump_speed"));
    if (maxPwmState !== null && maxPwmState !== void 0) {
      const validated = (0, import_actionHandlers.readValidatedNumberState)(maxPwmState, {
        min: 0,
        max: 100
      });
      if (validated.ok) {
        return {
          pumpType: validated.value > 0 ? "pwm" : "analog_0_10v",
          maxPwmSpeed: validated.value,
          reason: validated.value > 0 ? `PWM pump detected (state=${validated.value})` : "0-10V pump verified via state"
        };
      }
      if (validated.reason !== "missing") {
        stateRejectedReason = `heating_max_circ_pump_speed:${validated.reason}(${validated.detail})`;
      }
    }
  } catch {
  }
  if (stateRejectedReason) {
    return {
      pumpType: "unknown",
      maxPwmSpeed: null,
      reason: `Pump type state rejected (${stateRejectedReason})`
    };
  }
  const pwmLuxId = (0, import_stateMapping.getLuxIdByKey)("heating_max_circ_pump_speed");
  const rawIdx = pwmLuxId >= 0 ? pwmLuxId : 1032;
  const rawVal = (_a = adapter.currentRawParams) == null ? void 0 : _a[rawIdx];
  if (typeof rawVal === "number" && Number.isFinite(rawVal) && rawVal >= 0 && rawVal <= 100) {
    return {
      pumpType: rawVal > 0 ? "pwm" : "analog_0_10v",
      maxPwmSpeed: rawVal,
      reason: rawVal > 0 ? `PWM pump detected (P${rawIdx}=${rawVal})` : `0-10V pump verified via P${rawIdx}`
    };
  }
  return {
    pumpType: "unknown",
    maxPwmSpeed: null,
    reason: `Pump type unknown (neither valid state nor raw parameter P${rawIdx} available)`
  };
}
async function checkUnderlyingHupSensorStates(adapter, nowMs, maxAgeMs) {
  if (typeof adapter.getStateAsync !== "function") {
    return null;
  }
  try {
    const [lastUpdateState, spreadState, voltState] = await Promise.all([
      adapter.getStateAsync("info.lastUpdate"),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("spreizung_vorlauf_ruecklauf")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("heating_system_circ_pump_voltage_nominal"))
    ]);
    let lastUpdateMs = null;
    if (lastUpdateState && lastUpdateState.ack === true && (lastUpdateState.q === void 0 || lastUpdateState.q === 0)) {
      if (typeof lastUpdateState.val === "number" && Number.isFinite(lastUpdateState.val) && lastUpdateState.val > 0) {
        lastUpdateMs = lastUpdateState.val;
      } else if (typeof lastUpdateState.val === "string") {
        const parsed = Date.parse(lastUpdateState.val);
        if (Number.isFinite(parsed) && parsed > 0) {
          lastUpdateMs = parsed;
        }
      }
    }
    const hasFreshPoll = lastUpdateMs !== null && nowMs - lastUpdateMs <= maxAgeMs;
    if (lastUpdateMs !== null && !hasFreshPoll) {
      const ageSec = Math.round((nowMs - lastUpdateMs) / 1e3);
      const maxSec = Math.round(maxAgeMs / 1e3);
      return `telemetry_poll:stale(age=${ageSec}s>max=${maxSec}s)`;
    }
    if (spreadState !== null && spreadState !== void 0) {
      const res = (0, import_actionHandlers.readValidatedNumberState)(spreadState, {
        min: CONSTANTS.MIN_SPREAD_PLAUSIBLE_K,
        max: CONSTANTS.MAX_SPREAD_PLAUSIBLE_K,
        ...hasFreshPoll ? {} : { maxAgeMs, now: nowMs }
      });
      if (!res.ok && res.reason !== "missing") {
        return `spread_state:${res.reason}(${res.detail})`;
      }
    }
    if (voltState !== null && voltState !== void 0) {
      const res = (0, import_actionHandlers.readValidatedNumberState)(voltState, {
        min: CONSTANTS.MIN_VOLTAGE_V,
        max: CONSTANTS.MAX_VOLTAGE_V
      });
      if (!res.ok && res.reason !== "missing") {
        return `voltage_state:${res.reason}(${res.detail})`;
      }
    }
  } catch {
  }
  return null;
}
async function recordHupStatus(adapter, status) {
  const runtime = getHupRuntime(adapter);
  runtime.lastStatus = status;
  if (typeof adapter.setStateChangedAsync !== "function") {
    return;
  }
  try {
    if (typeof adapter.setObjectNotExistsAsync === "function") {
      await adapter.setObjectNotExistsAsync(HUP_STATUS_STATE_ID, {
        type: "state",
        common: {
          name: { en: "HUP optimization status (JSON)", de: "HUP-Optimierung Status (JSON)" },
          type: "string",
          role: "json",
          read: true,
          write: false
        },
        native: {}
      });
    }
    await adapter.setStateChangedAsync(HUP_STATUS_STATE_ID, {
      val: JSON.stringify(status),
      ack: true
    });
  } catch {
  }
}
function getLastHupStatus(adapter) {
  var _a;
  const status = (_a = hupRuntimeByAdapter.get(adapter)) == null ? void 0 : _a.lastStatus;
  if (!status) {
    return null;
  }
  return {
    ...status,
    bounds: { ...status.bounds }
  };
}
async function handleHupOptimization(adapter, istHeizen, spreizung, hupAktiv, lastPumpOptimization, options) {
  var _a, _b, _c;
  const config = adapter.config;
  const now = (_a = options == null ? void 0 : options.nowMs) != null ? _a : Date.now();
  const runtime = getHupRuntime(adapter);
  const boundsCheck = validateHupBounds(adapter);
  const bounds = boundsCheck.bounds;
  const checkIntervalMs = bounds.intervalMin * 6e4;
  const nextAllowedFromPrev = lastPumpOptimization > 0 ? lastPumpOptimization + checkIntervalMs : now;
  const writeChannelNote = "HUP nominal voltage (P0867) is routed via native TCP; adapter write counters are operational estimates, not a manufacturer EEPROM lifetime calculation.";
  if (!istHeizen) {
    runtime.wasHeating = false;
    runtime.heatingStartedAt = null;
    return lastPumpOptimization;
  }
  const justEnteredHeating = !runtime.wasHeating;
  if (justEnteredHeating) {
    runtime.wasHeating = true;
    runtime.heatingStartedAt = (_b = options == null ? void 0 : options.heatingStartedAt) != null ? _b : now;
  } else if ((options == null ? void 0 : options.heatingStartedAt) !== void 0) {
    runtime.heatingStartedAt = options.heatingStartedAt;
  }
  if (config.hup_optimierung_aktiv !== true) {
    return lastPumpOptimization;
  }
  if (!Number.isFinite(spreizung) || !Number.isFinite(hupAktiv) || spreizung < CONSTANTS.MIN_SPREAD_PLAUSIBLE_K || spreizung > CONSTANTS.MAX_SPREAD_PLAUSIBLE_K || hupAktiv < CONSTANTS.MIN_VOLTAGE_V || hupAktiv > CONSTANTS.MAX_VOLTAGE_V) {
    const reason = `Implausible or non-finite inputs (spread=${String(spreizung)} K, voltage=${String(hupAktiv)} V)`;
    (0, import_logger.writeLog)(`HUP: ${reason}. Skipping optimization.`, "warn", adapter);
    await recordHupStatus(adapter, {
      updatedAt: now,
      outcome: "blocked_sensor",
      pumpType: "unknown",
      channel: "none",
      reason,
      spreadK: Number.isFinite(spreizung) ? spreizung : null,
      currentVolt: Number.isFinite(hupAktiv) ? hupAktiv : null,
      lastTargetVolt: null,
      lastAdjustmentAt: lastPumpOptimization,
      nextAllowedEvaluationAt: nextAllowedFromPrev,
      bounds,
      lastError: null,
      writeChannelNote
    });
    return lastPumpOptimization;
  }
  const maxAgeMs = getMaxHupSensorAgeMs(adapter);
  const sensorIssue = await checkUnderlyingHupSensorStates(adapter, now, maxAgeMs);
  if (sensorIssue) {
    const reason = `Underlying HUP telemetry rejected (${sensorIssue})`;
    (0, import_logger.writeLog)(`HUP: ${reason}. Skipping optimization.`, "warn", adapter);
    await recordHupStatus(adapter, {
      updatedAt: now,
      outcome: "blocked_sensor",
      pumpType: "unknown",
      channel: "none",
      reason,
      spreadK: spreizung,
      currentVolt: hupAktiv,
      lastTargetVolt: null,
      lastAdjustmentAt: lastPumpOptimization,
      nextAllowedEvaluationAt: nextAllowedFromPrev,
      bounds,
      lastError: null,
      writeChannelNote
    });
    return lastPumpOptimization;
  }
  const pumpInfo = await resolvePumpType(adapter);
  if (pumpInfo.pumpType === "unknown") {
    if (adapter.isDebugLogActive) {
      (0, import_logger.writeLog)(`HUP: ${pumpInfo.reason}. 0-10V Optimierung wird \xFCbersprungen.`, "debug", adapter);
    }
    await recordHupStatus(adapter, {
      updatedAt: now,
      outcome: "blocked_sensor",
      pumpType: "unknown",
      channel: "none",
      reason: pumpInfo.reason,
      spreadK: spreizung,
      currentVolt: hupAktiv,
      lastTargetVolt: null,
      lastAdjustmentAt: lastPumpOptimization,
      nextAllowedEvaluationAt: nextAllowedFromPrev,
      bounds,
      lastError: null,
      writeChannelNote
    });
    return lastPumpOptimization;
  }
  if (pumpInfo.pumpType === "pwm") {
    if (adapter.isDebugLogActive) {
      (0, import_logger.writeLog)(`HUP: ${pumpInfo.reason}. 0-10V Optimierung wird \xFCbersprungen.`, "debug", adapter);
    }
    await recordHupStatus(adapter, {
      updatedAt: now,
      outcome: "skipped_pwm",
      pumpType: "pwm",
      channel: "none",
      reason: pumpInfo.reason,
      spreadK: spreizung,
      currentVolt: hupAktiv,
      lastTargetVolt: null,
      lastAdjustmentAt: lastPumpOptimization,
      nextAllowedEvaluationAt: nextAllowedFromPrev,
      bounds,
      lastError: null,
      writeChannelNote
    });
    return lastPumpOptimization;
  }
  if (!boundsCheck.valid) {
    const reason = `Invalid configuration bounds: ${(_c = boundsCheck.reason) != null ? _c : "unknown"}`;
    (0, import_logger.writeLog)(`HUP: ${reason}. Skipping optimization.`, "warn", adapter);
    await recordHupStatus(adapter, {
      updatedAt: now,
      outcome: "blocked_config",
      pumpType: "analog_0_10v",
      channel: "none",
      reason,
      spreadK: spreizung,
      currentVolt: hupAktiv,
      lastTargetVolt: null,
      lastAdjustmentAt: lastPumpOptimization,
      nextAllowedEvaluationAt: nextAllowedFromPrev,
      bounds,
      lastError: null,
      writeChannelNote
    });
    return lastPumpOptimization;
  }
  const minStableMs = bounds.minStableHeatingMin * 6e4;
  if (minStableMs > 0) {
    const knownDurationMs = (options == null ? void 0 : options.heatingCycleDurationMs) !== void 0 ? options.heatingCycleDurationMs : (options == null ? void 0 : options.heatingStartedAt) !== void 0 ? Math.max(0, now - options.heatingStartedAt) : lastPumpOptimization > 0 && runtime.heatingStartedAt !== null ? Math.max(0, now - runtime.heatingStartedAt) : null;
    if (knownDurationMs !== null && knownDurationMs < minStableMs) {
      const remainingSec = Math.ceil((minStableMs - knownDurationMs) / 1e3);
      const reason = `Waiting for stable heating cycle (${Math.round(knownDurationMs / 1e3)}s / ${Math.round(minStableMs / 1e3)}s)`;
      await recordHupStatus(adapter, {
        updatedAt: now,
        outcome: "waiting_stability",
        pumpType: "analog_0_10v",
        channel: "none",
        reason,
        spreadK: spreizung,
        currentVolt: hupAktiv,
        lastTargetVolt: null,
        lastAdjustmentAt: lastPumpOptimization,
        nextAllowedEvaluationAt: Math.max(nextAllowedFromPrev, now + remainingSec * 1e3),
        bounds,
        lastError: null,
        writeChannelNote
      });
      return lastPumpOptimization;
    }
  }
  if (lastPumpOptimization > 0 && now - lastPumpOptimization < checkIntervalMs) {
    await recordHupStatus(adapter, {
      updatedAt: now,
      outcome: "waiting_interval",
      pumpType: "analog_0_10v",
      channel: "none",
      reason: `Cooldown active (${Math.ceil((checkIntervalMs - (now - lastPumpOptimization)) / 1e3)}s remaining)`,
      spreadK: spreizung,
      currentVolt: hupAktiv,
      lastTargetVolt: null,
      lastAdjustmentAt: lastPumpOptimization,
      nextAllowedEvaluationAt: nextAllowedFromPrev,
      bounds,
      lastError: null,
      writeChannelNote
    });
    return lastPumpOptimization;
  }
  const isSim = (0, import_decisionLogger.isSimulationMode)(adapter);
  const isDe = config.language === "de";
  const channel = isSim ? "simulation" : "tcp";
  let direction = null;
  let newVolt = hupAktiv;
  if (spreizung < bounds.minSpreadK && hupAktiv > bounds.minVolt) {
    direction = "down";
    newVolt = Math.max(bounds.minVolt, Math.round((hupAktiv - bounds.stepV) * 100) / 100);
    if (newVolt >= hupAktiv) {
      direction = null;
    }
  } else if (spreizung > bounds.maxSpreadK && hupAktiv < bounds.maxVolt) {
    direction = "up";
    newVolt = Math.min(bounds.maxVolt, Math.round((hupAktiv + bounds.stepV) * 100) / 100);
    if (newVolt <= hupAktiv) {
      direction = null;
    }
  }
  if (!direction) {
    const atLimit = spreizung < bounds.minSpreadK && hupAktiv <= bounds.minVolt || spreizung > bounds.maxSpreadK && hupAktiv >= bounds.maxVolt;
    await recordHupStatus(adapter, {
      updatedAt: now,
      outcome: atLimit ? "at_limit" : "in_band",
      pumpType: "analog_0_10v",
      channel: "none",
      reason: atLimit ? `Spread ${spreizung} K outside [${bounds.minSpreadK}..${bounds.maxSpreadK} K], but voltage already at limit (${hupAktiv} V)` : `Spread ${spreizung} K within target band [${bounds.minSpreadK}..${bounds.maxSpreadK} K]`,
      spreadK: spreizung,
      currentVolt: hupAktiv,
      lastTargetVolt: null,
      lastAdjustmentAt: lastPumpOptimization,
      nextAllowedEvaluationAt: nextAllowedFromPrev,
      bounds,
      lastError: null,
      writeChannelNote
    });
    return lastPumpOptimization;
  }
  try {
    await adapter.syncConfigValue("heating_system_circ_pump_voltage_nominal", newVolt);
    const isDown = direction === "down";
    const summary = isDe ? isDown ? `${isSim ? "W\xFCrde HUP-Nominalspannung absenken" : "HUP-Nominalspannung angefordert"}: ${hupAktiv} V \u2192 ${newVolt} V (Spreizung ${spreizung} K < ${bounds.minSpreadK} K).` : `${isSim ? "W\xFCrde HUP-Nominalspannung anheben" : "HUP-Nominalspannung angefordert"}: ${hupAktiv} V \u2192 ${newVolt} V (Spreizung ${spreizung} K > ${bounds.maxSpreadK} K).` : isDown ? `${isSim ? "Would reduce HUP nominal voltage" : "Requested HUP nominal voltage reduction"}: ${hupAktiv} V \u2192 ${newVolt} V (spread ${spreizung} K < ${bounds.minSpreadK} K).` : `${isSim ? "Would raise HUP nominal voltage" : "Requested HUP nominal voltage increase"}: ${hupAktiv} V \u2192 ${newVolt} V (spread ${spreizung} K > ${bounds.maxSpreadK} K).`;
    await (0, import_decisionLogger.recordDecision)(adapter, {
      rule: "HUP",
      outcome: isSim ? "simulated" : "applied",
      channel,
      target: "heating_system_circ_pump_voltage_nominal",
      requestedValue: newVolt,
      confirmedValue: null,
      summary,
      metrics: {
        spreadK: spreizung,
        minSpreadK: bounds.minSpreadK,
        maxSpreadK: bounds.maxSpreadK,
        prevVolt: hupAktiv,
        newVolt,
        stepV: bounds.stepV
      }
    });
    (0, import_logger.writeLog)(
      isSim ? `[SIMULATION] HUP: Temperature spread ${isDown ? `too low (${spreizung}K < ${bounds.minSpreadK}K)` : `too high (${spreizung}K > ${bounds.maxSpreadK}K)`}. Would scale nominal voltage ${isDown ? "down" : "up"} to ${newVolt}V.` : `HUP: Temperature spread ${isDown ? `too low (${spreizung}K < ${bounds.minSpreadK}K)` : `too high (${spreizung}K > ${bounds.maxSpreadK}K)`}. Scaling nominal voltage ${isDown ? "down" : "up"} to ${newVolt}V.`,
      "info",
      adapter
    );
    await recordHupStatus(adapter, {
      updatedAt: now,
      outcome: isSim ? "simulated" : "applied",
      pumpType: "analog_0_10v",
      channel,
      reason: summary,
      spreadK: spreizung,
      currentVolt: hupAktiv,
      lastTargetVolt: newVolt,
      lastAdjustmentAt: now,
      nextAllowedEvaluationAt: now + checkIntervalMs,
      bounds,
      lastError: null,
      writeChannelNote
    });
    return now;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const summary = isDe ? `HUP-Spannungsanpassung fehlgeschlagen (${hupAktiv} V \u2192 ${newVolt} V): ${msg}` : `HUP voltage adjustment failed (${hupAktiv} V \u2192 ${newVolt} V): ${msg}`;
    await (0, import_decisionLogger.recordDecision)(adapter, {
      rule: "HUP",
      outcome: "error",
      channel,
      target: "heating_system_circ_pump_voltage_nominal",
      requestedValue: newVolt,
      confirmedValue: null,
      summary,
      reason: msg,
      metrics: { spreadK: spreizung, prevVolt: hupAktiv, newVolt }
    });
    (0, import_logger.writeLog)(`HUP: Failed to write nominal voltage ${newVolt}V: ${msg}`, "error", adapter);
    await recordHupStatus(adapter, {
      updatedAt: now,
      outcome: "error",
      pumpType: "analog_0_10v",
      channel,
      reason: summary,
      spreadK: spreizung,
      currentVolt: hupAktiv,
      lastTargetVolt: newVolt,
      lastAdjustmentAt: lastPumpOptimization,
      nextAllowedEvaluationAt: nextAllowedFromPrev,
      bounds,
      lastError: msg,
      writeChannelNote
    });
    return lastPumpOptimization;
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  HUP_STATUS_STATE_ID,
  getLastHupStatus,
  handleHupOptimization,
  validateHupBounds
});
//# sourceMappingURL=hupManager.js.map
