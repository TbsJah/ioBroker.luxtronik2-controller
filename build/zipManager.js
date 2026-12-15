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
var zipManager_exports = {};
__export(zipManager_exports, {
  checkAndHandleMotionSensor: () => checkAndHandleMotionSensor,
  disableHardwareZipTimer: () => disableHardwareZipTimer,
  handleActivateZip: () => handleActivateZip,
  prepareZipShutdown: () => prepareZipShutdown,
  recoverZipAfterCrash: () => recoverZipAfterCrash,
  resetZipShutdownState: () => resetZipShutdownState,
  restoreOriginalZipConfig: () => restoreOriginalZipConfig,
  stopZipAndDeaeration: () => stopZipAndDeaeration,
  subscribeMotionSensors: () => subscribeMotionSensors
});
module.exports = __toCommonJS(zipManager_exports);
var import_convert = require("./convert");
var import_decisionLogger = require("./decisionLogger");
var import_logger = require("./logger");
var import_rawFunctions = require("./rawFunctions");
var import_stateMapping = require("./stateMapping");
var import_utils = require("./utils");
const CONSTANTS = {
  CMD_DEAERATE: 158,
  CMD_ZIP: 684,
  MODBUS_COIL_ZIP: 7,
  END_OF_DAY: 86340,
  WRITE_DELAY: 100,
  COUNTDOWN_TICK_MS: 5e3,
  // Update-Intervall für Restlaufzeit (5s schont DB)
  PERSISTED_CONFIG_ID: "hidden.zip_original_config",
  MAX_STOP_RETRIES: 3,
  STOP_RETRY_BASE_DELAY_MS: 5e3,
  // 5s, 10s, 15s Backoff für unbestätigte Stopps / Rollbacks
  MAX_DURATION_SECONDS: 14400,
  // 4 Stunden Obergrenze (verhindert Node 32-Bit-Timer-Überlauf)
  MAX_NODE_TIMEOUT_MS: 2147483647
};
const CONTROLLER_BACKUP_KEYS = [
  "hotWaterCircPumpTimerTableSelected",
  "Zirkulation_MoSo_Start1",
  "Zirkulation_MoSo_End1",
  "Zirkulation_MoSo_Start2",
  "Zirkulation_MoSo_End2",
  "Zirkulation_MoSo_Start3",
  "Zirkulation_MoSo_End3",
  "Zirkulation_MoSo_Start4",
  "Zirkulation_MoSo_End4",
  "Zirkulation_MoSo_Start5",
  "Zirkulation_MoSo_End5",
  "hotWaterCircPumpOnTime",
  "hotWaterCircPumpOffTime"
];
const REQUIRED_CONTROLLER_BACKUP_KEYS = [
  "hotWaterCircPumpTimerTableSelected",
  "Zirkulation_MoSo_Start1",
  "Zirkulation_MoSo_End1",
  "Zirkulation_MoSo_Start2",
  "Zirkulation_MoSo_End2",
  "hotWaterCircPumpOnTime",
  "hotWaterCircPumpOffTime"
];
const LEGACY_DAYS = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
const zipOperationQueues = /* @__PURE__ */ new WeakMap();
const zipStopRetryTimers = /* @__PURE__ */ new WeakMap();
const zipRuntimeStates = /* @__PURE__ */ new WeakMap();
const zipRunGenerations = /* @__PURE__ */ new WeakMap();
const shuttingDownAdapters = /* @__PURE__ */ new WeakSet();
const ensuredZipStorage = /* @__PURE__ */ new WeakSet();
function getZipRunGeneration(adapter) {
  var _a;
  return (_a = zipRunGenerations.get(adapter)) != null ? _a : 0;
}
function advanceZipRunGeneration(adapter) {
  const next = getZipRunGeneration(adapter) + 1;
  zipRunGenerations.set(adapter, next);
  return next;
}
function enqueueZipOp(adapter, task) {
  var _a;
  const previous = (_a = zipOperationQueues.get(adapter)) != null ? _a : Promise.resolve();
  const next = previous.then(task, task);
  zipOperationQueues.set(
    adapter,
    next.then(
      () => void 0,
      () => void 0
    )
  );
  return next;
}
function clearZipStopRetryTimer(adapter) {
  const existing = zipStopRetryTimers.get(adapter);
  if (existing) {
    adapter.clearTimeout(existing);
    zipStopRetryTimers.delete(adapter);
  }
}
function prepareZipShutdown(adapter) {
  shuttingDownAdapters.add(adapter);
  clearZipStopRetryTimer(adapter);
}
function resetZipShutdownState(adapter) {
  shuttingDownAdapters.delete(adapter);
  zipRuntimeStates.delete(adapter);
  zipRunGenerations.delete(adapter);
  clearZipStopRetryTimer(adapter);
}
function clampDurationSeconds(adapter, durationSeconds, fallbackSeconds = 60) {
  const raw = Number.isFinite(durationSeconds) ? Math.round(durationSeconds) : fallbackSeconds;
  if (raw > CONSTANTS.MAX_DURATION_SECONDS) {
    (0, import_logger.writeLog)(
      `[ZIP] Requested duration (${raw}s) exceeds maximum allowed duration (${CONSTANTS.MAX_DURATION_SECONDS}s). Clamping to ${CONSTANTS.MAX_DURATION_SECONDS}s.`,
      "warn",
      adapter
    );
    return CONSTANTS.MAX_DURATION_SECONDS;
  }
  return Math.max(1, raw);
}
function isConfirmedStateValue(state) {
  return Boolean(
    state && state.ack === true && (state.q === void 0 || state.q === 0) && state.val !== void 0 && state.val !== null && state.val !== ""
  );
}
function readFiniteNumber(state) {
  if (!state || state.val === null || state.val === void 0 || state.val === "") {
    return null;
  }
  const num = typeof state.val === "number" ? state.val : Number(String(state.val).trim().replace(",", "."));
  return Number.isFinite(num) ? num : null;
}
function parseRestorableRawValue(val) {
  if (val === null || val === void 0 || val === "") {
    return null;
  }
  if (typeof val === "string" && val.includes(":")) {
    const parsed = (0, import_convert.timeStringToSeconds)(val);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (typeof val === "boolean") {
    return val ? 1 : 0;
  }
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}
function formatRestoredDisplayValue(key, rawVal, fallbackVal) {
  const def = import_stateMapping.STATE_MAPPING[key];
  if (!def) {
    return fallbackVal;
  }
  if (def.type === "string") {
    return (0, import_convert.formatTimerSecondsToTime)(rawVal);
  }
  if (def.type === "boolean") {
    return rawVal !== 0;
  }
  if (def.type === "number") {
    const factor = typeof def.factor === "number" && Number.isFinite(def.factor) && def.factor !== 0 ? def.factor : 1;
    return factor !== 1 ? rawVal / factor : rawVal;
  }
  return fallbackVal;
}
function findMissingOriginalBackupKeys(config) {
  const missing = [];
  for (const key of REQUIRED_CONTROLLER_BACKUP_KEYS) {
    if (parseRestorableRawValue(config[key]) === null) {
      missing.push(key);
    }
  }
  return missing;
}
async function readCurrentRawFlag(adapter, key, luxId) {
  var _a;
  const cached = (_a = adapter.currentRawParams) == null ? void 0 : _a[luxId];
  if (typeof cached === "number" && Number.isFinite(cached)) {
    return cached !== 0 ? 1 : 0;
  }
  const dpPath = (0, import_stateMapping.getDpPath)(key);
  if (dpPath) {
    const st = await adapter.getStateAsync(dpPath);
    if (isConfirmedStateValue(st)) {
      return st.val === true || st.val === 1 || String(st.val) === "1" ? 1 : 0;
    }
  }
  return 0;
}
async function safeUpdateDisplayState(adapter, stateId, val, useChangedOnly = true) {
  if (!stateId) {
    return;
  }
  try {
    if (useChangedOnly) {
      await adapter.setStateChangedAsync(stateId, { val, ack: true });
    } else {
      await adapter.setState(stateId, { val, ack: true });
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`[ZIP] Non-critical display state update failed for '${stateId}': ${msg}`, "warn", adapter);
  }
}
async function handleUnconfirmedStopOrRollback(adapter, failedTargets, isShutdown, retryAttempt) {
  zipRuntimeStates.set(adapter, "unconfirmed_stop");
  await safeUpdateDisplayState(adapter, (0, import_stateMapping.getDpPath)("Virtual_ZIP_Remaining_Time"), 0, true);
  await safeUpdateDisplayState(adapter, (0, import_stateMapping.getDpPath)("Virtual_ZIP_Status"), true, true);
  if (!isShutdown && !shuttingDownAdapters.has(adapter)) {
    const nextAttempt = retryAttempt + 1;
    if (nextAttempt <= CONSTANTS.MAX_STOP_RETRIES) {
      const retryDelayMs = CONSTANTS.STOP_RETRY_BASE_DELAY_MS * nextAttempt;
      const retryGeneration = getZipRunGeneration(adapter);
      (0, import_logger.writeLog)(
        `[ZIP] Stop/rollback NOT fully confirmed (failed target(s): ${failedTargets.join(", ") || "unknown"}). Keeping Virtual_ZIP_Status=true and scheduling bounded retry ${nextAttempt}/${CONSTANTS.MAX_STOP_RETRIES} in ${Math.round(retryDelayMs / 1e3)}s.`,
        "warn",
        adapter
      );
      clearZipStopRetryTimer(adapter);
      const retryHandle = adapter.setTimeout(() => {
        zipStopRetryTimers.delete(adapter);
        if (!shuttingDownAdapters.has(adapter)) {
          void enqueueZipOp(
            adapter,
            () => stopZipAndDeaerationInternal(adapter, false, nextAttempt, retryGeneration)
          );
        }
      }, retryDelayMs);
      if (retryHandle) {
        zipStopRetryTimers.set(adapter, retryHandle);
      }
    } else {
      (0, import_logger.writeLog)(
        `[ZIP] Stop/rollback NOT confirmed after ${CONSTANTS.MAX_STOP_RETRIES} retries (failed target(s): ${failedTargets.join(", ") || "unknown"}). Giving up automatic retries; Virtual_ZIP_Status remains true!`,
        "error",
        adapter
      );
    }
  } else {
    (0, import_logger.writeLog)(
      `[ZIP] Stop/rollback NOT fully confirmed during shutdown (failed target(s): ${failedTargets.join(", ") || "unknown"}). Keeping Virtual_ZIP_Status=true for recovery on next start.`,
      "error",
      adapter
    );
  }
}
async function persistOriginalZipConfig(adapter, config) {
  try {
    if (!ensuredZipStorage.has(adapter)) {
      await adapter.setObjectNotExistsAsync("hidden", {
        type: "folder",
        common: { name: "Hidden System Data" },
        native: {}
      });
      await adapter.setObjectNotExistsAsync(CONSTANTS.PERSISTED_CONFIG_ID, {
        type: "state",
        common: {
          name: "Persisted original ZIP configuration for crash recovery",
          type: "string",
          role: "json",
          read: true,
          write: false
        },
        native: {}
      });
      ensuredZipStorage.add(adapter);
    }
    await adapter.setState(CONSTANTS.PERSISTED_CONFIG_ID, {
      val: config ? JSON.stringify(config) : "",
      ack: true
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (config !== null) {
      (0, import_logger.writeLog)(
        `[ZIP] Failed to persist original ZIP config before hardware modification: ${msg}`,
        "error",
        adapter
      );
      throw err instanceof Error ? err : new Error(msg);
    }
    (0, import_logger.writeLog)(`[ZIP] Failed to clear persisted original ZIP config after restore: ${msg}`, "warn", adapter);
  }
}
async function loadPersistedOriginalZipConfig(adapter) {
  try {
    const state = await adapter.getStateAsync(CONSTANTS.PERSISTED_CONFIG_ID);
    if (!state || typeof state.val !== "string" || state.val.trim() === "") {
      return null;
    }
    const parsed = JSON.parse(state.val);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed;
    }
    return null;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`[ZIP] Could not parse persisted original ZIP config: ${msg}`, "warn", adapter);
    return null;
  }
}
async function safeRawWrite(adapter, key, luxId, rawValue, skipDelay = false) {
  var _a;
  const dpPath = (0, import_stateMapping.getDpPath)(key);
  if (!dpPath) {
    return false;
  }
  const state = await adapter.getStateAsync(dpPath);
  const cachedRaw = (_a = adapter.currentRawParams) == null ? void 0 : _a[luxId];
  const cacheMatches = cachedRaw === void 0 || cachedRaw === rawValue;
  if (isConfirmedStateValue(state) && cacheMatches) {
    let currentRaw = null;
    if (typeof state.val === "boolean") {
      currentRaw = state.val ? 1 : 0;
    } else if (typeof state.val === "number") {
      currentRaw = state.val;
    } else if (typeof state.val === "string") {
      const parsed = (0, import_convert.timeStringToSeconds)(state.val);
      currentRaw = Number.isFinite(parsed) ? parsed : null;
    }
    if (currentRaw === rawValue) {
      if (adapter.isDebugLogActive) {
        (0, import_logger.writeLog)(
          `[SafeWrite] Value for '${key}' is already at target (${rawValue}). Write blocked!`,
          "debug",
          adapter
        );
      }
      return false;
    }
  }
  if (adapter.isDebugLogActive) {
    (0, import_logger.writeLog)(`[SafeWrite] Change detected. Writing ${rawValue} to register ${luxId} (${key})...`, "debug", adapter);
  }
  await (0, import_rawFunctions.queueWrite)(adapter, luxId, rawValue);
  if (!skipDelay) {
    await (0, import_utils.delay)(adapter, CONSTANTS.WRITE_DELAY);
  }
  return true;
}
function clearZipTimer(adapter) {
  if (adapter.zipTimer) {
    adapter.clearTimeout(adapter.zipTimer);
    adapter.zipTimer = void 0;
  }
  if (adapter.zipCountdownInterval) {
    adapter.clearInterval(adapter.zipCountdownInterval);
    adapter.zipCountdownInterval = void 0;
  }
  adapter.zipEndTime = void 0;
}
async function startZipTimerAndCountdown(adapter, durationSeconds, onTimeoutCallback) {
  const remainingDp = (0, import_stateMapping.getDpPath)("Virtual_ZIP_Remaining_Time");
  const clampedSeconds = clampDurationSeconds(adapter, durationSeconds, 60);
  const timeoutMs = Math.min(clampedSeconds * 1e3, CONSTANTS.MAX_NODE_TIMEOUT_MS);
  const nextEndTime = Date.now() + timeoutMs;
  const nextGeneration = getZipRunGeneration(adapter) + 1;
  const newZipTimer = adapter.setTimeout(() => {
    if (adapter.zipTimer === newZipTimer) {
      clearZipTimer(adapter);
    }
    void onTimeoutCallback(nextGeneration).catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      (0, import_logger.writeLog)(`[ZIP] Error in scheduled ZIP shutoff callback: ${msg}`, "error", adapter);
    });
  }, timeoutMs);
  if (!newZipTimer) {
    (0, import_logger.writeLog)(
      "[ZIP] Failed to schedule shutoff timer (adapter.setTimeout returned no handle). Existing timer left untouched.",
      "error",
      adapter
    );
    return false;
  }
  zipRunGenerations.set(adapter, nextGeneration);
  let newCountdownInterval;
  try {
    newCountdownInterval = adapter.setInterval(() => {
      if (!adapter.zipEndTime || getZipRunGeneration(adapter) !== nextGeneration) {
        return;
      }
      const remaining = Math.max(0, Math.round((adapter.zipEndTime - Date.now()) / 1e3));
      void safeUpdateDisplayState(adapter, remainingDp, remaining, true);
    }, CONSTANTS.COUNTDOWN_TICK_MS);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(
      `[ZIP] Countdown interval could not be created (shutoff timer remains active): ${msg}`,
      "warn",
      adapter
    );
  }
  const prevZipTimer = adapter.zipTimer;
  const prevCountdownInterval = adapter.zipCountdownInterval;
  adapter.zipTimer = newZipTimer;
  adapter.zipCountdownInterval = newCountdownInterval;
  adapter.zipEndTime = nextEndTime;
  if (prevZipTimer && prevZipTimer !== newZipTimer) {
    adapter.clearTimeout(prevZipTimer);
  }
  if (prevCountdownInterval && prevCountdownInterval !== newCountdownInterval) {
    adapter.clearInterval(prevCountdownInterval);
  }
  await safeUpdateDisplayState(adapter, remainingDp, clampedSeconds, true);
  return true;
}
function getZipSchedulePrefix(tableMode, dayOfWeek) {
  if (tableMode === 1) {
    return {
      prefix: dayOfWeek >= 1 && dayOfWeek <= 5 ? "Zirkulation_MoFr" : "Zirkulation_SaSo",
      endSuffix: "Ende"
    };
  }
  if (tableMode === 2) {
    return {
      prefix: `Zirkulation_${LEGACY_DAYS[dayOfWeek]}`,
      endSuffix: "Ende"
    };
  }
  return {
    prefix: "Zirkulation_MoSo",
    endSuffix: "End"
  };
}
async function readZipScheduleSlots(adapter, prefix, endSuffix) {
  const slotPromises = Array.from({ length: 5 }, (_, idx) => {
    const i = idx + 1;
    return Promise.all([
      adapter.getStateAsync((0, import_stateMapping.getDpPath)(`${prefix}_Start${i}`)),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)(`${prefix}_${endSuffix}${i}`))
    ]);
  });
  const rawSlots = await Promise.all(slotPromises);
  const validSlots = [];
  for (const [startState, endState] of rawSlots) {
    if (!startState || startState.val === null || startState.val === void 0) {
      continue;
    }
    if (!endState || endState.val === null || endState.val === void 0) {
      continue;
    }
    const startSec = typeof startState.val === "number" ? startState.val : (0, import_convert.timeStringToSeconds)(String(startState.val));
    const endSec = typeof endState.val === "number" ? endState.val : (0, import_convert.timeStringToSeconds)(String(endState.val));
    if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || startSec === endSec) {
      continue;
    }
    validSlots.push([startSec, endSec]);
  }
  return validSlots;
}
async function isZipAllowedBySchedule(adapter) {
  const config = adapter.config;
  if (config.zip_control_mode === "modbus" || config.zip_lWP_aktiv === true) {
    return true;
  }
  try {
    const tableState = await adapter.getStateAsync((0, import_stateMapping.getDpPath)("hotWaterCircPumpTimerTableSelected"));
    const tableMode = tableState ? Number(tableState.val) : 0;
    const now = /* @__PURE__ */ new Date();
    const day = now.getDay();
    const prevDay = (day + 6) % 7;
    const currentSeconds = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
    const todaySpec = getZipSchedulePrefix(tableMode, day);
    const todaySlots = await readZipScheduleSlots(adapter, todaySpec.prefix, todaySpec.endSuffix);
    for (const [startSec, endSec] of todaySlots) {
      if (startSec < endSec) {
        if (currentSeconds >= startSec && currentSeconds < endSec) {
          return true;
        }
      } else {
        if (currentSeconds >= startSec) {
          return true;
        }
      }
    }
    const prevSpec = getZipSchedulePrefix(tableMode, prevDay);
    const prevSlots = prevSpec.prefix === todaySpec.prefix ? todaySlots : await readZipScheduleSlots(adapter, prevSpec.prefix, prevSpec.endSuffix);
    for (const [startSec, endSec] of prevSlots) {
      if (startSec > endSec && endSec > 0 && currentSeconds < endSec) {
        return true;
      }
    }
    return false;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (adapter.isDebugLogActive) {
      (0, import_logger.writeLog)(`[ZIP] Error during schedule check: ${msg}`, "error", adapter);
    }
    return true;
  }
}
async function restoreOriginalZipConfigInternal(adapter, skipDelay = false) {
  if (!adapter.originalZipConfig) {
    const persisted = await loadPersistedOriginalZipConfig(adapter);
    if (persisted) {
      adapter.originalZipConfig = persisted;
    }
  }
  if (!adapter.originalZipConfig) {
    return true;
  }
  let hadWriteError = false;
  for (const [key, val] of Object.entries(adapter.originalZipConfig)) {
    if (val === null || val === void 0) {
      continue;
    }
    const def = import_stateMapping.STATE_MAPPING[key];
    if (!def || !def.luxWriteId) {
      continue;
    }
    const rawVal = parseRestorableRawValue(val);
    if (rawVal === null) {
      (0, import_logger.writeLog)(`[ZIP] Skipping restore of invalid cached value for '${key}': ${String(val)}`, "warn", adapter);
      continue;
    }
    const luxId = Number(def.luxWriteId);
    if (!isNaN(luxId)) {
      try {
        await (0, import_rawFunctions.queueWrite)(adapter, luxId, rawVal);
        const displayVal = formatRestoredDisplayValue(key, rawVal, val);
        await safeUpdateDisplayState(adapter, (0, import_stateMapping.getDpPath)(key), displayVal, false);
        if (!skipDelay) {
          await (0, import_utils.delay)(adapter, CONSTANTS.WRITE_DELAY);
        }
      } catch (err) {
        hadWriteError = true;
        const msg = err instanceof Error ? err.message : String(err);
        (0, import_logger.writeLog)(`Error restoring ZIP parameter '${key}': ${msg}`, "error", adapter);
      }
    }
  }
  if (!hadWriteError) {
    adapter.originalZipConfig = null;
    await persistOriginalZipConfig(adapter, null);
  }
  return !hadWriteError;
}
async function stopZipAndDeaerationInternal(adapter, isShutdown = false, retryAttempt = 0, expectedGeneration) {
  if (expectedGeneration !== void 0 && getZipRunGeneration(adapter) !== expectedGeneration) {
    (0, import_logger.writeLog)(
      `[ZIP] Ignoring stale ZIP stop request for generation ${expectedGeneration} (current generation: ${getZipRunGeneration(adapter)}).`,
      "debug",
      adapter
    );
    return;
  }
  if (expectedGeneration === void 0) {
    advanceZipRunGeneration(adapter);
  }
  if ((0, import_decisionLogger.isSimulationMode)(adapter)) {
    const isDe = adapter.config.language === "de";
    (0, import_logger.writeLog)("[SIMULATION] Would stop ZIP / deaeration (no relay/controller command sent).", "info", adapter);
    await (0, import_decisionLogger.recordDecision)(adapter, {
      rule: "ZIP",
      outcome: "simulated",
      channel: "simulation",
      target: "ZIP",
      requestedValue: false,
      confirmedValue: null,
      summary: isDe ? "W\xFCrde Zirkulationspumpe / Entl\xFCftung ausschalten (Simulation)." : "Would stop circulation pump / deaeration (simulation)."
    });
    return;
  }
  const mode = adapter.config.zip_control_mode || "controller";
  const actors = adapter.config.actors || [];
  const validActors = actors.filter((a) => a.zip_external_relay_id && a.zip_external_relay_id.trim() !== "");
  clearZipTimer(adapter);
  clearZipStopRetryTimer(adapter);
  let stopFullyConfirmed = true;
  const failedTargets = [];
  if (mode === "actor" && validActors.length > 0) {
    for (const actor of validActors) {
      const relayId = String(actor.zip_external_relay_id).trim();
      try {
        await adapter.setForeignStateAsync(relayId, false, false);
      } catch (err) {
        stopFullyConfirmed = false;
        failedTargets.push(relayId);
        const msg = err instanceof Error ? err.message : String(err);
        (0, import_logger.writeLog)(`[ZIP] Error switching off external relay '${relayId}': ${msg}`, "error", adapter);
      }
    }
    if (adapter.isDebugLogActive && validActors.length > 0 && failedTargets.length === 0) {
      (0, import_logger.writeLog)(`[ZIP] Stop command sent for all ${validActors.length} external relay(s).`, "debug", adapter);
    }
  }
  if (mode === "modbus") {
    try {
      if (adapter.modbusManager && adapter.modbusManager.isAvailable) {
        await adapter.modbusManager.writeRegister(CONSTANTS.MODBUS_COIL_ZIP, 0, true);
        if (adapter.isDebugLogActive) {
          (0, import_logger.writeLog)(`[ZIP] Modbus Coil ${CONSTANTS.MODBUS_COIL_ZIP} switched OFF.`, "debug", adapter);
        }
      } else {
        const virtualBefore = await adapter.getStateAsync((0, import_stateMapping.getDpPath)("Virtual_ZIP_Status"));
        if ((virtualBefore == null ? void 0 : virtualBefore.val) === true) {
          stopFullyConfirmed = false;
          failedTargets.push(`Modbus Coil ${CONSTANTS.MODBUS_COIL_ZIP} (unavailable)`);
          (0, import_logger.writeLog)(
            `[ZIP] Cannot confirm Modbus Coil ${CONSTANTS.MODBUS_COIL_ZIP} OFF: Modbus interface unavailable.`,
            "error",
            adapter
          );
        }
      }
    } catch (err) {
      stopFullyConfirmed = false;
      failedTargets.push(`Modbus Coil ${CONSTANTS.MODBUS_COIL_ZIP}`);
      const msg = err instanceof Error ? err.message : String(err);
      (0, import_logger.writeLog)(`[ZIP] Error switching off Modbus Coil 7: ${msg}`, "error", adapter);
    }
  }
  try {
    const [activateZipState, virtualZipState, runDeaerateState, persistedConfig] = await Promise.all([
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("Activate_Zip")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("Virtual_ZIP_Status")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("runDeaerate")),
      adapter.originalZipConfig ? Promise.resolve(adapter.originalZipConfig) : loadPersistedOriginalZipConfig(adapter)
    ]);
    if (!adapter.originalZipConfig && persistedConfig) {
      adapter.originalZipConfig = persistedConfig;
    }
    const hasSavedOriginal = adapter.originalZipConfig !== null;
    const isZipActive = (activateZipState == null ? void 0 : activateZipState.val) === true || (virtualZipState == null ? void 0 : virtualZipState.val) === true || hasSavedOriginal;
    const isDeaerateActive = (runDeaerateState == null ? void 0 : runDeaerateState.val) === 1 || (runDeaerateState == null ? void 0 : runDeaerateState.val) === true;
    if (mode === "controller" && (isZipActive || isDeaerateActive) || hasSavedOriginal) {
      if (adapter.isDebugLogActive || isShutdown) {
        (0, import_logger.writeLog)("Stopping active controller ZIP macro and deaeration program...", "info", adapter);
      }
      const restoredOk = await restoreOriginalZipConfigInternal(adapter, isShutdown);
      if (!restoredOk) {
        stopFullyConfirmed = false;
        failedTargets.push("originalZipConfig");
      }
      try {
        await safeRawWrite(adapter, "runDeaerate", CONSTANTS.CMD_DEAERATE, 0, isShutdown);
        const dpDeaerate = (0, import_stateMapping.getDpPath)("runDeaerate");
        if (dpDeaerate) {
          await adapter.setOwnStateIfDifferent(dpDeaerate, false, true);
        }
      } catch (err) {
        stopFullyConfirmed = false;
        failedTargets.push("runDeaerate");
        const msg = err instanceof Error ? err.message : String(err);
        (0, import_logger.writeLog)(`[ZIP] Error resetting runDeaerate: ${msg}`, "error", adapter);
      }
      try {
        await safeRawWrite(adapter, "hotWaterCircPumpDeaerate", CONSTANTS.CMD_ZIP, 0, isShutdown);
        const dpCircDeaerate = (0, import_stateMapping.getDpPath)("hotWaterCircPumpDeaerate");
        if (dpCircDeaerate) {
          await adapter.setOwnStateIfDifferent(dpCircDeaerate, false, true);
        }
      } catch (err) {
        stopFullyConfirmed = false;
        failedTargets.push("hotWaterCircPumpDeaerate");
        const msg = err instanceof Error ? err.message : String(err);
        (0, import_logger.writeLog)(`[ZIP] Error resetting hotWaterCircPumpDeaerate: ${msg}`, "error", adapter);
      }
    }
  } catch (err) {
    stopFullyConfirmed = false;
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`Error stopping ZIP/Deaeration: ${msg}`, "error", adapter);
  } finally {
    const remainingDp = (0, import_stateMapping.getDpPath)("Virtual_ZIP_Remaining_Time");
    const dpZip = (0, import_stateMapping.getDpPath)("Activate_Zip");
    const virtualDp = (0, import_stateMapping.getDpPath)("Virtual_ZIP_Status");
    await safeUpdateDisplayState(adapter, remainingDp, 0, true);
    await safeUpdateDisplayState(adapter, dpZip, false, true);
    if (stopFullyConfirmed) {
      zipRuntimeStates.set(adapter, "idle");
      await safeUpdateDisplayState(adapter, virtualDp, false, true);
    } else {
      await handleUnconfirmedStopOrRollback(adapter, failedTargets, isShutdown, retryAttempt);
    }
  }
}
function stopZipForGeneration(adapter, expectedGeneration) {
  return enqueueZipOp(adapter, () => stopZipAndDeaerationInternal(adapter, false, 0, expectedGeneration));
}
async function restoreOriginalZipConfig(adapter) {
  await enqueueZipOp(adapter, () => restoreOriginalZipConfigInternal(adapter, false));
}
async function stopZipAndDeaeration(adapter, isShutdown = false) {
  return enqueueZipOp(adapter, () => stopZipAndDeaerationInternal(adapter, isShutdown, 0));
}
async function recoverZipAfterCrash(adapter) {
  return enqueueZipOp(adapter, async () => {
    const persisted = await loadPersistedOriginalZipConfig(adapter);
    const virtualStatus = await adapter.getStateAsync((0, import_stateMapping.getDpPath)("Virtual_ZIP_Status"));
    const wasLeftRunning = (virtualStatus == null ? void 0 : virtualStatus.val) === true || persisted !== null;
    if (!wasLeftRunning) {
      return;
    }
    (0, import_logger.writeLog)(
      "[ZIP] Detected unfinished ZIP operation from previous session/crash. Restoring safe configuration...",
      "warn",
      adapter
    );
    if (persisted && !adapter.originalZipConfig) {
      adapter.originalZipConfig = persisted;
    }
    await stopZipAndDeaerationInternal(adapter, false, 0);
  });
}
async function handleActivateZip(adapter, id, durationSeconds) {
  return enqueueZipOp(adapter, async () => {
    var _a;
    const localId = id.replace(`${adapter.namespace}.`, "");
    const isDe = adapter.config.language === "de";
    if (shuttingDownAdapters.has(adapter)) {
      await safeUpdateDisplayState(adapter, localId, false, false);
      return;
    }
    if ((0, import_decisionLogger.isSimulationMode)(adapter)) {
      const mode2 = adapter.config.zip_control_mode || "controller";
      const durSec = Number.isFinite(durationSeconds) && durationSeconds > 0 ? clampDurationSeconds(adapter, durationSeconds, 120) : 120;
      await adapter.setState(localId, { val: false, ack: true });
      (0, import_logger.writeLog)(
        `[SIMULATION] Would activate ZIP (${mode2}) for ${durSec} s (no relay/controller command sent).`,
        "info",
        adapter
      );
      await (0, import_decisionLogger.recordDecision)(adapter, {
        rule: "ZIP",
        outcome: "simulated",
        channel: "simulation",
        target: `ZIP (${mode2})`,
        requestedValue: durSec,
        confirmedValue: null,
        summary: isDe ? `W\xFCrde Zirkulationspumpe (Modus: ${mode2}) f\xFCr ${durSec} s einschalten (Simulation).` : `Would activate circulation pump (mode: ${mode2}) for ${durSec} s (simulation).`
      });
      return;
    }
    const mode = adapter.config.zip_control_mode || "controller";
    const actors = adapter.config.actors || [];
    const validActors = actors.filter((a) => a.zip_external_relay_id && a.zip_external_relay_id.trim() !== "");
    if (Number.isFinite(durationSeconds) && durationSeconds <= 0) {
      await safeUpdateDisplayState(adapter, localId, false, false);
      await stopZipAndDeaerationInternal(adapter, false, 0);
      return;
    }
    clearZipStopRetryTimer(adapter);
    const safeDurationSeconds = clampDurationSeconds(adapter, durationSeconds, 60);
    const isConfirmedRunning = zipRuntimeStates.get(adapter) === "running" && Boolean(adapter.zipTimer);
    if (isConfirmedRunning) {
      if (adapter.isDebugLogActive) {
        (0, import_logger.writeLog)(
          `[ZIP] Pump is confirmed running (Mode: ${mode}). Extending timer to ${safeDurationSeconds}s.`,
          "debug",
          adapter
        );
      }
      const extended = await startZipTimerAndCountdown(adapter, safeDurationSeconds, async (gen) => {
        await stopZipForGeneration(adapter, gen);
      });
      if (extended) {
        await safeUpdateDisplayState(adapter, localId, true, false);
      }
      return;
    }
    if (mode === "actor") {
      if (validActors.length === 0) {
        (0, import_logger.writeLog)(
          "[ZIP] Mode is set to external actor, but no valid actor OIDs are configured!",
          "warn",
          adapter
        );
        await safeUpdateDisplayState(adapter, localId, false, false);
        return;
      }
      if (adapter.isDebugLogActive) {
        (0, import_logger.writeLog)(
          `[ZIP] Switching ON ${validActors.length} external actor(s) for ${safeDurationSeconds}s`,
          "debug",
          adapter
        );
      }
      let switchedCount = 0;
      for (const actor of validActors) {
        const relayId = String(actor.zip_external_relay_id).trim();
        try {
          await adapter.setForeignStateAsync(relayId, true, false);
          switchedCount++;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          (0, import_logger.writeLog)(`[ZIP] Error switching on ${relayId}: ${msg}`, "error", adapter);
        }
      }
      if (switchedCount === 0) {
        await safeUpdateDisplayState(adapter, localId, false, false);
        return;
      }
      const timerScheduled2 = await startZipTimerAndCountdown(adapter, safeDurationSeconds, async (gen) => {
        await stopZipForGeneration(adapter, gen);
      });
      if (!timerScheduled2) {
        await stopZipAndDeaerationInternal(adapter, false, 0);
        return;
      }
      zipRuntimeStates.set(adapter, "running");
      await safeUpdateDisplayState(adapter, localId, true, false);
      await safeUpdateDisplayState(adapter, (0, import_stateMapping.getDpPath)("Virtual_ZIP_Status"), true, true);
      void (0, import_decisionLogger.recordDecision)(adapter, {
        rule: "ZIP",
        outcome: "applied",
        channel: "relay",
        target: "ZIP (actor)",
        requestedValue: safeDurationSeconds,
        confirmedValue: safeDurationSeconds,
        summary: isDe ? `Zirkulationspumpe \xFCber externes Relais f\xFCr ${safeDurationSeconds} s eingeschaltet.` : `Circulation pump activated via external relay for ${safeDurationSeconds} s.`
      });
      return;
    }
    if (mode === "modbus") {
      if (!adapter.modbusManager || !adapter.modbusManager.isAvailable) {
        (0, import_logger.writeLog)("[ZIP] Mode is set to Modbus TCP, but Modbus is disabled or unreachable!", "warn", adapter);
        await safeUpdateDisplayState(adapter, localId, false, false);
        return;
      }
      if (adapter.isDebugLogActive) {
        (0, import_logger.writeLog)(
          `[ZIP] Switching ON via Modbus Coil ${CONSTANTS.MODBUS_COIL_ZIP} for ${safeDurationSeconds}s`,
          "debug",
          adapter
        );
      }
      try {
        await adapter.modbusManager.writeRegister(CONSTANTS.MODBUS_COIL_ZIP, 1, true);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        (0, import_logger.writeLog)(
          `[ZIP] Failed to switch on Modbus Coil ${CONSTANTS.MODBUS_COIL_ZIP}: ${msg}`,
          "error",
          adapter
        );
        await safeUpdateDisplayState(adapter, localId, false, false);
        return;
      }
      const timerScheduled2 = await startZipTimerAndCountdown(adapter, safeDurationSeconds, async (gen) => {
        await stopZipForGeneration(adapter, gen);
      });
      if (!timerScheduled2) {
        await stopZipAndDeaerationInternal(adapter, false, 0);
        return;
      }
      zipRuntimeStates.set(adapter, "running");
      await safeUpdateDisplayState(adapter, localId, true, false);
      await safeUpdateDisplayState(adapter, (0, import_stateMapping.getDpPath)("Virtual_ZIP_Status"), true, true);
      void (0, import_decisionLogger.recordDecision)(adapter, {
        rule: "ZIP",
        outcome: "applied",
        channel: "modbus",
        target: `Coil ${CONSTANTS.MODBUS_COIL_ZIP}`,
        requestedValue: safeDurationSeconds,
        confirmedValue: safeDurationSeconds,
        summary: isDe ? `Zirkulationspumpe \xFCber Modbus (Coil ${CONSTANTS.MODBUS_COIL_ZIP}) f\xFCr ${safeDurationSeconds} s eingeschaltet.` : `Circulation pump activated via Modbus (Coil ${CONSTANTS.MODBUS_COIL_ZIP}) for ${safeDurationSeconds} s.`
      });
      return;
    }
    const bzState = await adapter.getStateAsync((0, import_stateMapping.getDpPath)("WP_BZ_akt"));
    const bzVal = (_a = readFiniteNumber(bzState)) != null ? _a : 5;
    const [wwIstS, wwSollS, wwHystS, rLState, rSollState, hzHystState] = await Promise.all([
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("Wamwassertemperatur_Ist")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("Wamwassertemperatur_Soll")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("hotWaterTemperatureHysteresis")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("temperature_return")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("temperature_target_return")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("returnTemperatureHysteresis"))
    ]);
    const wwIst = readFiniteNumber(wwIstS);
    const wwSoll = readFiniteNumber(wwSollS);
    const wwHyst = readFiniteNumber(wwHystS);
    const rL = readFiniteNumber(rLState);
    const rSoll = readFiniteNumber(rSollState);
    const hzHyst = readFiniteNumber(hzHystState);
    const useDeaeration = bzVal === 5 && wwIst !== null && wwSoll !== null && wwHyst !== null && rL !== null && rSoll !== null && hzHyst !== null && wwIst > wwSoll - wwHyst && rL > rSoll - hzHyst;
    if (useDeaeration) {
      const prevDeaerate = await readCurrentRawFlag(adapter, "runDeaerate", CONSTANTS.CMD_DEAERATE);
      const prevCircDeaerate = await readCurrentRawFlag(adapter, "hotWaterCircPumpDeaerate", CONSTANTS.CMD_ZIP);
      let wroteDeaerate = false;
      let wroteCircDeaerate = false;
      try {
        wroteDeaerate = await safeRawWrite(adapter, "runDeaerate", CONSTANTS.CMD_DEAERATE, 1);
        wroteCircDeaerate = await safeRawWrite(adapter, "hotWaterCircPumpDeaerate", CONSTANTS.CMD_ZIP, 1);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        (0, import_logger.writeLog)(
          `[ZIP] Failed to start deaeration ZIP mode (${msg}). Rolling back changed registers...`,
          "error",
          adapter
        );
        const rollbackFailures = [];
        if (wroteCircDeaerate) {
          try {
            await (0, import_rawFunctions.queueWrite)(adapter, CONSTANTS.CMD_ZIP, prevCircDeaerate);
            const dpCirc = (0, import_stateMapping.getDpPath)("hotWaterCircPumpDeaerate");
            if (dpCirc) {
              await adapter.setOwnStateIfDifferent(dpCirc, prevCircDeaerate === 1, true);
            }
          } catch (rbErr) {
            rollbackFailures.push("hotWaterCircPumpDeaerate");
            const rbMsg = rbErr instanceof Error ? rbErr.message : String(rbErr);
            (0, import_logger.writeLog)(`[ZIP] Failed to roll back hotWaterCircPumpDeaerate: ${rbMsg}`, "error", adapter);
          }
        }
        if (wroteDeaerate) {
          try {
            await (0, import_rawFunctions.queueWrite)(adapter, CONSTANTS.CMD_DEAERATE, prevDeaerate);
            const dpDeaer = (0, import_stateMapping.getDpPath)("runDeaerate");
            if (dpDeaer) {
              await adapter.setOwnStateIfDifferent(dpDeaer, prevDeaerate === 1, true);
            }
          } catch (rbErr) {
            rollbackFailures.push("runDeaerate");
            const rbMsg = rbErr instanceof Error ? rbErr.message : String(rbErr);
            (0, import_logger.writeLog)(`[ZIP] Failed to roll back runDeaerate: ${rbMsg}`, "error", adapter);
          }
        }
        await safeUpdateDisplayState(adapter, localId, false, false);
        if (rollbackFailures.length > 0) {
          advanceZipRunGeneration(adapter);
          await handleUnconfirmedStopOrRollback(adapter, rollbackFailures, false, 0);
        }
        return;
      }
      const timerScheduled2 = await startZipTimerAndCountdown(adapter, safeDurationSeconds, async (gen) => {
        await stopZipForGeneration(adapter, gen);
      });
      if (!timerScheduled2) {
        await stopZipAndDeaerationInternal(adapter, false, 0);
        return;
      }
      zipRuntimeStates.set(adapter, "running");
      const dpDeaerate = (0, import_stateMapping.getDpPath)("runDeaerate");
      const dpCircDeaerate = (0, import_stateMapping.getDpPath)("hotWaterCircPumpDeaerate");
      if (dpDeaerate) {
        await adapter.setOwnStateIfDifferent(dpDeaerate, true, true);
      }
      if (dpCircDeaerate) {
        await adapter.setOwnStateIfDifferent(dpCircDeaerate, true, true);
      }
      await safeUpdateDisplayState(adapter, localId, true, false);
      await safeUpdateDisplayState(adapter, (0, import_stateMapping.getDpPath)("Virtual_ZIP_Status"), true, true);
      void (0, import_decisionLogger.recordDecision)(adapter, {
        rule: "ZIP",
        outcome: "applied",
        channel: "tcp",
        target: "ZIP (deaeration)",
        requestedValue: safeDurationSeconds,
        confirmedValue: safeDurationSeconds,
        summary: isDe ? `Zirkulationspumpe \xFCber Entl\xFCftungsprogramm f\xFCr ${safeDurationSeconds} s eingeschaltet.` : `Circulation pump activated via deaeration program for ${safeDurationSeconds} s.`
      });
      return;
    }
    const onTimeMinutes = Math.ceil(safeDurationSeconds / 60);
    if (!adapter.originalZipConfig) {
      const states = await Promise.all(CONTROLLER_BACKUP_KEYS.map((key) => adapter.getStateAsync((0, import_stateMapping.getDpPath)(key))));
      const savedConfig = {};
      CONTROLLER_BACKUP_KEYS.forEach((key, index) => {
        var _a2, _b;
        const luxId = Number((_a2 = import_stateMapping.STATE_MAPPING[key]) == null ? void 0 : _a2.luxWriteId);
        const rawCached = !isNaN(luxId) ? (_b = adapter.currentRawParams) == null ? void 0 : _b[luxId] : void 0;
        if (typeof rawCached === "number" && Number.isFinite(rawCached)) {
          savedConfig[key] = rawCached;
          return;
        }
        const state = states[index];
        if (isConfirmedStateValue(state)) {
          savedConfig[key] = state.val;
        } else {
          savedConfig[key] = null;
        }
      });
      const missingKeys = findMissingOriginalBackupKeys(savedConfig);
      if (missingKeys.length > 0) {
        (0, import_logger.writeLog)(
          `[ZIP] Aborting controller ZIP activation: incomplete or unconfirmed original configuration (missing: ${missingKeys.join(", ")}). No hardware parameters modified.`,
          "error",
          adapter
        );
        await safeUpdateDisplayState(adapter, localId, false, false);
        return;
      }
      try {
        await persistOriginalZipConfig(adapter, savedConfig);
      } catch {
        await safeUpdateDisplayState(adapter, localId, false, false);
        return;
      }
      adapter.originalZipConfig = savedConfig;
    } else {
      const missingKeys = findMissingOriginalBackupKeys(adapter.originalZipConfig);
      if (missingKeys.length > 0) {
        (0, import_logger.writeLog)(
          `[ZIP] Aborting controller ZIP activation: cached original configuration is incomplete (missing: ${missingKeys.join(", ")}).`,
          "error",
          adapter
        );
        await safeUpdateDisplayState(adapter, localId, false, false);
        return;
      }
    }
    const updates = [
      { key: "hotWaterCircPumpTimerTableSelected", raw: 0 },
      { key: "Zirkulation_MoSo_Start1", raw: 0 },
      { key: "Zirkulation_MoSo_End1", raw: CONSTANTS.END_OF_DAY },
      { key: "Zirkulation_MoSo_Start2", raw: 0 },
      { key: "Zirkulation_MoSo_End2", raw: 0 },
      { key: "hotWaterCircPumpOnTime", raw: onTimeMinutes },
      { key: "hotWaterCircPumpOffTime", raw: 60 }
    ];
    try {
      for (const u of updates) {
        const def = import_stateMapping.STATE_MAPPING[u.key];
        if (def && def.luxWriteId) {
          await safeRawWrite(adapter, u.key, parseInt(def.luxWriteId, 10), u.raw);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      (0, import_logger.writeLog)(
        `[ZIP] Hardware write failed during controller ZIP activation (${msg}). Rolling back.`,
        "error",
        adapter
      );
      const restoredOk = await restoreOriginalZipConfigInternal(adapter, false);
      await safeUpdateDisplayState(adapter, localId, false, false);
      if (!restoredOk) {
        advanceZipRunGeneration(adapter);
        await handleUnconfirmedStopOrRollback(adapter, ["originalZipConfig"], false, 0);
      } else {
        zipRuntimeStates.set(adapter, "idle");
        await safeUpdateDisplayState(adapter, (0, import_stateMapping.getDpPath)("Virtual_ZIP_Status"), false, true);
      }
      return;
    }
    const timerScheduled = await startZipTimerAndCountdown(adapter, safeDurationSeconds, async (gen) => {
      await stopZipForGeneration(adapter, gen);
    });
    if (!timerScheduled) {
      await stopZipAndDeaerationInternal(adapter, false, 0);
      return;
    }
    zipRuntimeStates.set(adapter, "running");
    await safeUpdateDisplayState(adapter, localId, true, false);
    await safeUpdateDisplayState(adapter, (0, import_stateMapping.getDpPath)("Virtual_ZIP_Status"), true, true);
    void (0, import_decisionLogger.recordDecision)(adapter, {
      rule: "ZIP",
      outcome: "applied",
      channel: "tcp",
      target: "ZIP (controller)",
      requestedValue: safeDurationSeconds,
      confirmedValue: safeDurationSeconds,
      summary: isDe ? `Zirkulationspumpe \xFCber Regler-Zeitprogramm f\xFCr ${safeDurationSeconds} s eingeschaltet.` : `Circulation pump activated via controller schedule for ${safeDurationSeconds} s.`
    });
  });
}
function subscribeMotionSensors(adapter) {
  const config = adapter.config;
  if (config.motion_sensors_aktiv && Array.isArray(config.motionSensors)) {
    for (const sensor of config.motionSensors) {
      if (sensor.oid && typeof sensor.oid === "string" && sensor.oid.trim() !== "") {
        adapter.subscribeForeignStates(sensor.oid.trim());
        if (adapter.isDebugLogActive) {
          (0, import_logger.writeLog)(`Motion sensor subscribed: ${sensor.name} (${sensor.oid})`, "info", adapter);
        }
      }
    }
  }
}
async function checkAndHandleMotionSensor(adapter, id, state) {
  const config = adapter.config;
  if (!config.motion_sensors_aktiv || !config.motionSensors || !Array.isArray(config.motionSensors)) {
    return false;
  }
  const matchedSensor = config.motionSensors.find((s) => s.oid && s.oid.trim() === id);
  if (!matchedSensor) {
    return false;
  }
  if (state.val === true) {
    if (!state.ack) {
      return false;
    }
    const isAllowedBySchedule = await isZipAllowedBySchedule(adapter);
    if (!isAllowedBySchedule) {
      if (adapter.isDebugLogActive) {
        (0, import_logger.writeLog)(
          `Motion registered at sensor '${matchedSensor.name || id}', but action ignored because it is outside the configured Luxtronik ZIP schedule.`,
          "debug",
          adapter
        );
      }
      return true;
    }
    const activateZipState = await adapter.getStateAsync((0, import_stateMapping.getDpPath)("Activate_Zip"));
    const now = Date.now();
    const lastZipChange = (activateZipState == null ? void 0 : activateZipState.lc) || 0;
    const isCurrentlyActive = (activateZipState == null ? void 0 : activateZipState.val) === true;
    if (isCurrentlyActive || now - lastZipChange > (config.zip_last_run_min || 600) * 1e3) {
      if (adapter.isDebugLogActive) {
        (0, import_logger.writeLog)(
          `Motion registered at sensor '${matchedSensor.name || id}'. Launching or extending circulation pump ZIP macro sequence.`,
          "debug",
          adapter
        );
      }
      await adapter.setState((0, import_stateMapping.getDpPath)("Activate_Zip"), { val: true, ack: false });
    } else {
      if (adapter.isDebugLogActive) {
        (0, import_logger.writeLog)(
          `Motion registered at sensor '${matchedSensor.name || id}' but circulation pump execution suppressed due to anti-cycling protective interval timer.`,
          "debug",
          adapter
        );
      }
    }
  }
  return true;
}
async function disableHardwareZipTimer(adapter) {
  return enqueueZipOp(adapter, async () => {
    if (shuttingDownAdapters.has(adapter)) {
      return;
    }
    if ((0, import_decisionLogger.isSimulationMode)(adapter)) {
      (0, import_logger.writeLog)("[SIMULATION] Skipped disableHardwareZipTimer() on startup.", "info", adapter);
      return;
    }
    const config = adapter.config;
    if (config.zip_control_mode === "modbus") {
      return;
    }
    if (config.zip_lWP_aktiv === true) {
      if (adapter.isDebugLogActive) {
        (0, import_logger.writeLog)("Applying safe hardware defaults for ZIP timers...", "info", adapter);
      }
      try {
        await safeRawWrite(adapter, "hotWaterCircPumpTimerTableSelected", 506, 0);
        await adapter.setOwnStateIfDifferent((0, import_stateMapping.getDpPath)("hotWaterCircPumpTimerTableSelected"), 0, true);
        await safeRawWrite(adapter, "hotWaterCircPumpOnTime", 697, 0);
        await adapter.setOwnStateIfDifferent((0, import_stateMapping.getDpPath)("hotWaterCircPumpOnTime"), 0, true);
        await safeRawWrite(adapter, "hotWaterCircPumpOffTime", 698, 60);
        await adapter.setOwnStateIfDifferent((0, import_stateMapping.getDpPath)("hotWaterCircPumpOffTime"), 60, true);
        const timeIds = [
          { key: "Zirkulation_MoSo_Start1", id: 507 },
          { key: "Zirkulation_MoSo_End1", id: 508 },
          { key: "Zirkulation_MoSo_Start2", id: 509 },
          { key: "Zirkulation_MoSo_End2", id: 510 },
          { key: "Zirkulation_MoSo_Start3", id: 511 },
          { key: "Zirkulation_MoSo_End3", id: 512 },
          { key: "Zirkulation_MoSo_Start4", id: 513 },
          { key: "Zirkulation_MoSo_End4", id: 514 },
          { key: "Zirkulation_MoSo_Start5", id: 515 },
          { key: "Zirkulation_MoSo_End5", id: 516 }
        ];
        for (const t of timeIds) {
          await safeRawWrite(adapter, t.key, t.id, 0);
          await adapter.setOwnStateIfDifferent((0, import_stateMapping.getDpPath)(t.key), (0, import_convert.formatTimerSecondsToTime)(0), true);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        (0, import_logger.writeLog)(`Error applying safe ZIP defaults: ${msg}`, "error", adapter);
      }
    }
  });
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  checkAndHandleMotionSensor,
  disableHardwareZipTimer,
  handleActivateZip,
  prepareZipShutdown,
  recoverZipAfterCrash,
  resetZipShutdownState,
  restoreOriginalZipConfig,
  stopZipAndDeaeration,
  subscribeMotionSensors
});
//# sourceMappingURL=zipManager.js.map
