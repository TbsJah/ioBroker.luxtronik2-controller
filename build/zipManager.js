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
  ZIP_STATUS_STATE_ID: () => ZIP_STATUS_STATE_ID,
  checkAndHandleMotionSensor: () => checkAndHandleMotionSensor,
  disableHardwareZipTimer: () => disableHardwareZipTimer,
  getZipRuntimeStatus: () => getZipRuntimeStatus,
  handleActivateZip: () => handleActivateZip,
  prepareZipShutdown: () => prepareZipShutdown,
  recoverZipAfterCrash: () => recoverZipAfterCrash,
  resetZipShutdownState: () => resetZipShutdownState,
  restoreOriginalZipConfig: () => restoreOriginalZipConfig,
  stopZipAndDeaeration: () => stopZipAndDeaeration,
  subscribeMotionSensors: () => subscribeMotionSensors,
  validateOriginalZipConfig: () => validateOriginalZipConfig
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
  MODBUS_VERIFY_DELAY_MS: 5e3,
  // Rückleseprüfung nach ~5s (WP setzt 10070 bei Pausenzeit nach ~3s zurück)
  PERSISTED_CONFIG_ID: "hidden.zip_original_config",
  MAX_STOP_RETRIES: 3,
  STOP_RETRY_BASE_DELAY_MS: 5e3,
  // 5s, 10s, 15s Backoff für unbestätigte Stopps / Rollbacks
  MAX_DURATION_SECONDS: 14400,
  // 4 Stunden Obergrenze (verhindert Node 32-Bit-Timer-Überlauf)
  MAX_NODE_TIMEOUT_MS: 2147483647,
  DISPLAY_WRITE_TIMEOUT_MS: 2500,
  // Begrenzt hängende DB-Anzeige-Writes in der seriellen Queue
  IO_OP_TIMEOUT_MS: 5e3
  // Begrenzt hängende Aktor-/Modbus-Promises in der seriellen Queue
};
const ZIP_STATUS_STATE_ID = "Information.12_SystemInfo.zip_status_json";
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
const CONTROLLER_TIME_KEYS = /* @__PURE__ */ new Set([
  "Zirkulation_MoSo_Start1",
  "Zirkulation_MoSo_End1",
  "Zirkulation_MoSo_Start2",
  "Zirkulation_MoSo_End2",
  "Zirkulation_MoSo_Start3",
  "Zirkulation_MoSo_End3",
  "Zirkulation_MoSo_Start4",
  "Zirkulation_MoSo_End4",
  "Zirkulation_MoSo_Start5",
  "Zirkulation_MoSo_End5"
]);
const LEGACY_DAYS = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
const zipOperationQueues = /* @__PURE__ */ new WeakMap();
const zipStopRetryTimers = /* @__PURE__ */ new WeakMap();
const zipVerifyTimers = /* @__PURE__ */ new WeakMap();
const zipRuntimeStates = /* @__PURE__ */ new WeakMap();
const zipStatusSnapshots = /* @__PURE__ */ new WeakMap();
const zipRunGenerations = /* @__PURE__ */ new WeakMap();
const shuttingDownAdapters = /* @__PURE__ */ new WeakSet();
const ensuredZipStorage = /* @__PURE__ */ new WeakSet();
function getZipControlMode(adapter) {
  const raw = adapter.config.zip_control_mode;
  return typeof raw === "string" && raw.trim() !== "" ? raw.trim() : "controller";
}
function isGermanLanguage(adapter) {
  return adapter.config.language === "de";
}
function getZipFeedbackReader(modbusManager) {
  if (modbusManager && typeof modbusManager === "object" && "readZipRequestFeedback" in modbusManager && typeof modbusManager.readZipRequestFeedback === "function") {
    return () => modbusManager.readZipRequestFeedback();
  }
  return null;
}
function getModbusZipTargetLabel(modbusManager) {
  if (modbusManager && typeof modbusManager === "object" && "protocolVersion" in modbusManager && modbusManager.protocolVersion === "shi") {
    return "Holding 10070 (SHI ZIP)";
  }
  return `Coil ${CONSTANTS.MODBUS_COIL_ZIP}`;
}
function getZipRunGeneration(adapter) {
  return zipRunGenerations.get(adapter) ?? 0;
}
function advanceZipRunGeneration(adapter) {
  const next = getZipRunGeneration(adapter) + 1;
  zipRunGenerations.set(adapter, next);
  return next;
}
function enqueueZipOp(adapter, task) {
  const previous = zipOperationQueues.get(adapter) ?? Promise.resolve();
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
async function withTimeout(promise, timeoutMs, label) {
  let timer = null;
  try {
    return await new Promise((resolve, reject) => {
      timer = globalThis.setTimeout(() => {
        reject(new Error(`${label} timed out after ${timeoutMs} ms`));
      }, timeoutMs);
      if (typeof timer === "object" && timer !== null && typeof timer.unref === "function") {
        timer.unref();
      }
      promise.then(resolve, reject);
    });
  } finally {
    if (timer !== null) {
      globalThis.clearTimeout(timer);
    }
  }
}
function clearZipStopRetryTimer(adapter) {
  const existing = zipStopRetryTimers.get(adapter);
  if (existing) {
    adapter.clearTimeout(existing);
    zipStopRetryTimers.delete(adapter);
  }
}
function clearZipVerifyTimer(adapter) {
  const existing = zipVerifyTimers.get(adapter);
  if (existing) {
    adapter.clearTimeout(existing);
    zipVerifyTimers.delete(adapter);
  }
}
function prepareZipShutdown(adapter) {
  shuttingDownAdapters.add(adapter);
  clearZipStopRetryTimer(adapter);
  clearZipVerifyTimer(adapter);
}
function resetZipShutdownState(adapter) {
  shuttingDownAdapters.delete(adapter);
  zipRuntimeStates.delete(adapter);
  zipStatusSnapshots.delete(adapter);
  zipRunGenerations.delete(adapter);
  clearZipStopRetryTimer(adapter);
  clearZipVerifyTimer(adapter);
}
function getZipRuntimeStatus(adapter) {
  const snap = zipStatusSnapshots.get(adapter);
  if (!snap) {
    return null;
  }
  return {
    ...snap,
    affectedParameters: [...snap.affectedParameters],
    invalidBackupKeys: [...snap.invalidBackupKeys],
    failedTargets: [...snap.failedTargets]
  };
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
function parseRestorableRawValueForKey(key, val) {
  if (val === null || val === void 0 || val === "") {
    return null;
  }
  let num = null;
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (trimmed === "") {
      return null;
    }
    if (trimmed.includes(":")) {
      const parsed = (0, import_convert.timeStringToSeconds)(trimmed, false);
      num = Number.isFinite(parsed) ? parsed : null;
    } else if (/^[+-]?\d+(?:\.\d+)?$/.test(trimmed)) {
      const parsed = Number(trimmed);
      num = Number.isFinite(parsed) ? parsed : null;
    } else {
      return null;
    }
  } else if (typeof val === "boolean") {
    num = val ? 1 : 0;
  } else if (typeof val === "number") {
    num = Number.isFinite(val) ? val : null;
  } else {
    return null;
  }
  if (num === null || !Number.isFinite(num)) {
    return null;
  }
  if (CONTROLLER_TIME_KEYS.has(key)) {
    return Number.isInteger(num) && num >= 0 && num <= 86400 ? num : null;
  }
  if (key === "hotWaterCircPumpTimerTableSelected") {
    return Number.isInteger(num) && num >= 0 && num <= 2 ? num : null;
  }
  if (key === "hotWaterCircPumpOnTime" || key === "hotWaterCircPumpOffTime") {
    return num >= 0 && num <= 1440 ? num : null;
  }
  return num;
}
function validateOriginalZipConfig(config) {
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    return {
      valid: false,
      invalidRequiredKeys: [...REQUIRED_CONTROLLER_BACKUP_KEYS],
      invalidOptionalKeys: [],
      parsedValues: []
    };
  }
  const requiredSet = new Set(REQUIRED_CONTROLLER_BACKUP_KEYS);
  const invalidRequiredKeys = [];
  const invalidOptionalKeys = [];
  const parsedValues = [];
  for (const reqKey of REQUIRED_CONTROLLER_BACKUP_KEYS) {
    const rawVal = parseRestorableRawValueForKey(reqKey, config[reqKey]);
    if (rawVal === null) {
      invalidRequiredKeys.push(reqKey);
    } else {
      parsedValues.push({
        key: reqKey,
        rawVal,
        originalVal: config[reqKey]
      });
    }
  }
  for (const [key, val] of Object.entries(config)) {
    if (requiredSet.has(key) || val === null || val === void 0) {
      continue;
    }
    if (!Object.prototype.hasOwnProperty.call(import_stateMapping.STATE_MAPPING, key)) {
      continue;
    }
    const typedKey = key;
    const def = import_stateMapping.STATE_MAPPING[typedKey];
    if (!def || !def.luxWriteId) {
      continue;
    }
    const rawVal = parseRestorableRawValueForKey(typedKey, val);
    if (rawVal === null) {
      invalidOptionalKeys.push(key);
    } else {
      parsedValues.push({ key: typedKey, rawVal, originalVal: val });
    }
  }
  return {
    valid: invalidRequiredKeys.length === 0,
    invalidRequiredKeys,
    invalidOptionalKeys,
    parsedValues
  };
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
async function readCurrentRawFlag(adapter, key, luxId) {
  const cached = adapter.currentRawParams?.[luxId];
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
    const op = useChangedOnly ? Promise.resolve(adapter.setStateChangedAsync(stateId, { val, ack: true })) : Promise.resolve(adapter.setState(stateId, { val, ack: true }));
    await withTimeout(op, CONSTANTS.DISPLAY_WRITE_TIMEOUT_MS, `ZIP display write '${stateId}'`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`[ZIP] Non-critical display state update failed for '${stateId}': ${msg}`, "warn", adapter);
  }
}
async function publishZipStatus(adapter, update) {
  const now = Date.now();
  const prev = zipStatusSnapshots.get(adapter);
  const snapshot = {
    state: update.state,
    confirmedRunning: update.state === "running",
    unconfirmedStop: update.state === "unconfirmed_stop",
    recoveryRequired: update.state === "unconfirmed_stop" || update.state === "recovery_error",
    mode: getZipControlMode(adapter),
    modbusFeedback: update.modbusFeedback !== void 0 ? update.modbusFeedback : prev?.modbusFeedback ?? null,
    generation: getZipRunGeneration(adapter),
    affectedParameters: update.affectedParameters ?? prev?.affectedParameters ?? [],
    invalidBackupKeys: update.invalidBackupKeys ?? [],
    failedTargets: update.failedTargets ?? [],
    retryAttempt: update.retryAttempt ?? 0,
    maxRetries: CONSTANTS.MAX_STOP_RETRIES,
    nextRetryAt: update.nextRetryAt ?? null,
    lastConfirmedAt: update.confirmedNow ? now : prev?.lastConfirmedAt ?? null,
    updatedAt: now,
    lastError: update.lastError ?? null
  };
  zipRuntimeStates.set(adapter, update.state);
  zipStatusSnapshots.set(adapter, snapshot);
  if (typeof adapter.setStateChangedAsync !== "function") {
    return;
  }
  try {
    if (typeof adapter.setObjectNotExistsAsync === "function") {
      await withTimeout(
        Promise.resolve(
          adapter.setObjectNotExistsAsync(ZIP_STATUS_STATE_ID, {
            type: "state",
            common: {
              name: {
                en: "ZIP runtime & recovery status (JSON)",
                de: "ZIP Laufzeit- & Recovery-Status (JSON)"
              },
              type: "string",
              role: "json",
              read: true,
              write: false
            },
            native: {}
          })
        ),
        CONSTANTS.DISPLAY_WRITE_TIMEOUT_MS,
        "ZIP status object creation"
      );
    }
    await withTimeout(
      Promise.resolve(
        adapter.setStateChangedAsync(ZIP_STATUS_STATE_ID, { val: JSON.stringify(snapshot), ack: true })
      ),
      CONSTANTS.DISPLAY_WRITE_TIMEOUT_MS,
      "ZIP status state write"
    );
  } catch {
  }
}
async function handleUnconfirmedStopOrRollback(adapter, options) {
  const { failedTargets, affectedParameters, invalidBackupKeys, backupInvalid, isShutdown, retryAttempt, lastError } = options;
  const nextState = backupInvalid ? "recovery_error" : "unconfirmed_stop";
  await safeUpdateDisplayState(adapter, (0, import_stateMapping.getDpPath)("Virtual_ZIP_Remaining_Time"), 0, true);
  await safeUpdateDisplayState(adapter, (0, import_stateMapping.getDpPath)("Virtual_ZIP_Status"), true, true);
  if (backupInvalid) {
    await publishZipStatus(adapter, {
      state: "recovery_error",
      affectedParameters,
      invalidBackupKeys,
      failedTargets,
      retryAttempt,
      nextRetryAt: null,
      lastError
    });
    (0, import_logger.writeLog)(
      `[ZIP] Recovery error: persisted backup is incomplete or invalid (keys: ${invalidBackupKeys.join(", ") || "unknown"}). Preserving backup without deletion and keeping Virtual_ZIP_Status=true.`,
      "error",
      adapter
    );
    return;
  }
  if (!isShutdown && !shuttingDownAdapters.has(adapter)) {
    const nextAttempt = retryAttempt + 1;
    if (nextAttempt <= CONSTANTS.MAX_STOP_RETRIES) {
      const retryDelayMs = CONSTANTS.STOP_RETRY_BASE_DELAY_MS * nextAttempt;
      const nextRetryAt = Date.now() + retryDelayMs;
      const retryGeneration = getZipRunGeneration(adapter);
      await publishZipStatus(adapter, {
        state: nextState,
        affectedParameters,
        invalidBackupKeys,
        failedTargets,
        retryAttempt: nextAttempt,
        nextRetryAt,
        lastError
      });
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
      await publishZipStatus(adapter, {
        state: nextState,
        affectedParameters,
        invalidBackupKeys,
        failedTargets,
        retryAttempt,
        nextRetryAt: null,
        lastError
      });
      (0, import_logger.writeLog)(
        `[ZIP] Stop/rollback NOT confirmed after ${CONSTANTS.MAX_STOP_RETRIES} retries (failed target(s): ${failedTargets.join(", ") || "unknown"}). Giving up automatic retries; Virtual_ZIP_Status remains true!`,
        "error",
        adapter
      );
    }
  } else {
    await publishZipStatus(adapter, {
      state: nextState,
      affectedParameters,
      invalidBackupKeys,
      failedTargets,
      retryAttempt,
      nextRetryAt: null,
      lastError
    });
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
      await withTimeout(
        Promise.resolve(
          adapter.setObjectNotExistsAsync("hidden", {
            type: "folder",
            common: { name: "Hidden System Data" },
            native: {}
          })
        ),
        CONSTANTS.IO_OP_TIMEOUT_MS,
        "ZIP hidden folder creation"
      );
      await withTimeout(
        Promise.resolve(
          adapter.setObjectNotExistsAsync(CONSTANTS.PERSISTED_CONFIG_ID, {
            type: "state",
            common: {
              name: "Persisted original ZIP configuration for crash recovery",
              type: "string",
              role: "json",
              read: true,
              write: false
            },
            native: {}
          })
        ),
        CONSTANTS.IO_OP_TIMEOUT_MS,
        "ZIP backup state creation"
      );
      ensuredZipStorage.add(adapter);
    }
    await withTimeout(
      Promise.resolve(
        adapter.setState(CONSTANTS.PERSISTED_CONFIG_ID, {
          val: config ? JSON.stringify(config) : "",
          ack: true
        })
      ),
      CONSTANTS.IO_OP_TIMEOUT_MS,
      "ZIP backup persistence write"
    );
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
    const state = await withTimeout(
      Promise.resolve(adapter.getStateAsync(CONSTANTS.PERSISTED_CONFIG_ID)),
      CONSTANTS.IO_OP_TIMEOUT_MS,
      "ZIP persisted backup read"
    );
    if (!state || state.val === null || state.val === void 0) {
      return { status: "empty", config: null };
    }
    if (typeof state.val !== "string") {
      return {
        status: "invalid",
        config: null,
        error: `Persisted ZIP backup has unexpected type '${typeof state.val}'.`
      };
    }
    const trimmed = state.val.trim();
    if (trimmed === "") {
      return { status: "empty", config: null };
    }
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return { status: "loaded", config: parsed };
    }
    return {
      status: "invalid",
      config: null,
      error: "Persisted ZIP backup JSON is not an object."
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`[ZIP] Could not parse persisted original ZIP config: ${msg}`, "warn", adapter);
    return {
      status: "invalid",
      config: null,
      error: `Corrupted persisted ZIP backup JSON: ${msg}`
    };
  }
}
async function safeRawWrite(adapter, key, luxId, rawValue, skipDelay = false) {
  const dpPath = (0, import_stateMapping.getDpPath)(key);
  if (!dpPath) {
    return false;
  }
  const state = await adapter.getStateAsync(dpPath);
  const cachedRaw = adapter.currentRawParams?.[luxId];
  const cacheMatches = cachedRaw === void 0 || cachedRaw === rawValue;
  if (isConfirmedStateValue(state) && cacheMatches) {
    let currentRaw = null;
    if (typeof state.val === "boolean") {
      currentRaw = state.val ? 1 : 0;
    } else if (typeof state.val === "number") {
      currentRaw = state.val;
    } else if (typeof state.val === "string") {
      const parsed = (0, import_convert.timeStringToSeconds)(state.val, false);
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
  clearZipVerifyTimer(adapter);
}
async function startZipTimerAndCountdown(adapter, durationSeconds, onTimeoutCallback) {
  if (shuttingDownAdapters.has(adapter)) {
    return false;
  }
  const remainingDp = (0, import_stateMapping.getDpPath)("Virtual_ZIP_Remaining_Time");
  const clampedSeconds = clampDurationSeconds(adapter, durationSeconds, 60);
  const timeoutMs = Math.min(clampedSeconds * 1e3, CONSTANTS.MAX_NODE_TIMEOUT_MS);
  const nextEndTime = Date.now() + timeoutMs;
  const nextGeneration = getZipRunGeneration(adapter) + 1;
  const newZipTimer = adapter.setTimeout(() => {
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
      if (shuttingDownAdapters.has(adapter) || !adapter.zipEndTime || getZipRunGeneration(adapter) !== nextGeneration) {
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
async function verifyModbusZipActivationInternal(adapter, expectedGeneration, localId) {
  if (shuttingDownAdapters.has(adapter) || getZipRunGeneration(adapter) !== expectedGeneration || zipRuntimeStates.get(adapter) !== "running") {
    return;
  }
  const feedbackReader = getZipFeedbackReader(adapter.modbusManager);
  if (!feedbackReader) {
    return;
  }
  const targetLabel = getModbusZipTargetLabel(adapter.modbusManager);
  let modbusReqActive = null;
  try {
    modbusReqActive = await withTimeout(
      feedbackReader(),
      CONSTANTS.IO_OP_TIMEOUT_MS,
      `ZIP Modbus read-back (${targetLabel})`
    );
  } catch (err) {
    if (adapter.isDebugLogActive) {
      const msg = err instanceof Error ? err.message : String(err);
      (0, import_logger.writeLog)(`[ZIP] Modbus read-back timed out/failed (${targetLabel}): ${msg}`, "debug", adapter);
    }
    return;
  }
  if (shuttingDownAdapters.has(adapter) || getZipRunGeneration(adapter) !== expectedGeneration || zipRuntimeStates.get(adapter) !== "running") {
    return;
  }
  const zipOutState = await adapter.getStateAsync((0, import_stateMapping.getDpPath)("ZIPout"));
  const physicalOutputOn = isConfirmedStateValue(zipOutState) && (zipOutState.val === 1 || zipOutState.val === true || String(zipOutState.val) === "1");
  if (modbusReqActive === false && !physicalOutputOn) {
    const isDe = isGermanLanguage(adapter);
    const reasonMsg = isDe ? `ZIP-Anforderung (${targetLabel}) wurde von der W\xE4rmepumpe zur\xFCckgesetzt (z. B. aktive ZIP-Pausenzeit) und echter Ausgang ZIPout ist AUS.` : `ZIP request (${targetLabel}) was reset by the heat pump (e.g. active pause time) and physical output ZIPout is OFF.`;
    clearZipTimer(adapter);
    await safeUpdateDisplayState(adapter, (0, import_stateMapping.getDpPath)("Virtual_ZIP_Remaining_Time"), 0, true);
    await safeUpdateDisplayState(adapter, (0, import_stateMapping.getDpPath)("Virtual_ZIP_Status"), false, true);
    await safeUpdateDisplayState(adapter, localId, false, false);
    await safeUpdateDisplayState(adapter, (0, import_stateMapping.getDpPath)("Activate_Zip"), false, true);
    await publishZipStatus(adapter, {
      state: "idle",
      modbusFeedback: "rejected",
      affectedParameters: [targetLabel],
      invalidBackupKeys: [],
      failedTargets: [],
      retryAttempt: 0,
      nextRetryAt: null,
      confirmedNow: false,
      lastError: reasonMsg
    });
    (0, import_logger.writeLog)(`[ZIP] ${reasonMsg}`, "warn", adapter);
    void (0, import_decisionLogger.recordDecision)(adapter, {
      rule: "ZIP",
      outcome: "blocked",
      channel: "modbus",
      target: targetLabel,
      requestedValue: true,
      confirmedValue: false,
      summary: reasonMsg
    });
    return;
  }
  if (modbusReqActive === true || physicalOutputOn) {
    await publishZipStatus(adapter, {
      state: "running",
      modbusFeedback: "confirmed",
      affectedParameters: [targetLabel],
      invalidBackupKeys: [],
      failedTargets: [],
      retryAttempt: 0,
      nextRetryAt: null,
      confirmedNow: true,
      lastError: null
    });
    if (adapter.isDebugLogActive) {
      (0, import_logger.writeLog)(
        `[ZIP] Modbus read-back confirmed (${targetLabel}=${String(modbusReqActive)}, ZIPout=${physicalOutputOn ? 1 : 0}).`,
        "debug",
        adapter
      );
    }
    return;
  }
  await publishZipStatus(adapter, {
    state: "running",
    modbusFeedback: "unavailable",
    affectedParameters: [targetLabel]
  });
}
function scheduleModbusZipVerification(adapter, expectedGeneration, localId) {
  clearZipVerifyTimer(adapter);
  if (shuttingDownAdapters.has(adapter)) {
    return;
  }
  const handle = adapter.setTimeout(() => {
    zipVerifyTimers.delete(adapter);
    if (!shuttingDownAdapters.has(adapter)) {
      void enqueueZipOp(
        adapter,
        () => verifyModbusZipActivationInternal(adapter, expectedGeneration, localId)
      ).catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        (0, import_logger.writeLog)(`[ZIP] Error during Modbus read-back verification: ${msg}`, "debug", adapter);
      });
    }
  }, CONSTANTS.MODBUS_VERIFY_DELAY_MS);
  if (handle) {
    zipVerifyTimers.set(adapter, handle);
  }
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
    const startSec = typeof startState.val === "number" ? startState.val : (0, import_convert.timeStringToSeconds)(String(startState.val), false);
    const endSec = typeof endState.val === "number" ? endState.val : (0, import_convert.timeStringToSeconds)(String(endState.val), false);
    if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || startSec === endSec) {
      continue;
    }
    validSlots.push([startSec, endSec]);
  }
  return validSlots;
}
async function isZipAllowedBySchedule(adapter) {
  const config = adapter.config;
  if (getZipControlMode(adapter) === "modbus" || config.zip_lWP_aktiv === true) {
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
    if (persisted.status === "invalid") {
      return {
        ok: false,
        backupInvalid: true,
        invalidBackupKeys: ["persisted_backup_json"],
        failedWriteKeys: [],
        affectedParameters: [...REQUIRED_CONTROLLER_BACKUP_KEYS],
        error: persisted.error ?? "Persisted ZIP backup is corrupted."
      };
    }
    if (persisted.status === "loaded" && persisted.config) {
      adapter.originalZipConfig = persisted.config;
    }
  }
  if (!adapter.originalZipConfig) {
    return {
      ok: true,
      backupInvalid: false,
      invalidBackupKeys: [],
      failedWriteKeys: [],
      affectedParameters: []
    };
  }
  const validation = validateOriginalZipConfig(adapter.originalZipConfig);
  if (!validation.valid) {
    const errorMsg = `Cannot restore ZIP configuration: missing or invalid required backup parameter(s): ${validation.invalidRequiredKeys.join(", ")}.`;
    (0, import_logger.writeLog)(`[ZIP] ${errorMsg} Preserving backup for manual/recovery inspection.`, "error", adapter);
    return {
      ok: false,
      backupInvalid: true,
      invalidBackupKeys: validation.invalidRequiredKeys,
      failedWriteKeys: [],
      affectedParameters: validation.invalidRequiredKeys,
      error: errorMsg
    };
  }
  if (validation.invalidOptionalKeys.length > 0) {
    (0, import_logger.writeLog)(
      `[ZIP] Skipping invalid optional cached value(s) during restore: ${validation.invalidOptionalKeys.join(", ")}.`,
      "warn",
      adapter
    );
  }
  const failedWriteKeys = [];
  const affectedParameters = [];
  for (const item of validation.parsedValues) {
    const def = import_stateMapping.STATE_MAPPING[item.key];
    if (!def || !def.luxWriteId) {
      continue;
    }
    const luxId = Number(def.luxWriteId);
    if (Number.isNaN(luxId)) {
      continue;
    }
    affectedParameters.push(item.key);
    try {
      await (0, import_rawFunctions.queueWrite)(adapter, luxId, item.rawVal);
      const displayVal = formatRestoredDisplayValue(item.key, item.rawVal, item.originalVal);
      await safeUpdateDisplayState(adapter, (0, import_stateMapping.getDpPath)(item.key), displayVal, false);
      if (!skipDelay) {
        await (0, import_utils.delay)(adapter, CONSTANTS.WRITE_DELAY);
      }
    } catch (err) {
      failedWriteKeys.push(item.key);
      const msg = err instanceof Error ? err.message : String(err);
      (0, import_logger.writeLog)(`Error restoring ZIP parameter '${item.key}': ${msg}`, "error", adapter);
    }
  }
  if (failedWriteKeys.length === 0) {
    adapter.originalZipConfig = null;
    await persistOriginalZipConfig(adapter, null);
    return {
      ok: true,
      backupInvalid: false,
      invalidBackupKeys: [],
      failedWriteKeys: [],
      affectedParameters
    };
  }
  return {
    ok: false,
    backupInvalid: false,
    invalidBackupKeys: [],
    failedWriteKeys,
    affectedParameters,
    error: `Failed restoring ZIP parameter(s): ${failedWriteKeys.join(", ")}`
  };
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
  const activeGeneration = expectedGeneration ?? advanceZipRunGeneration(adapter);
  if ((0, import_decisionLogger.isSimulationMode)(adapter)) {
    const isDe = isGermanLanguage(adapter);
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
  const mode = getZipControlMode(adapter);
  const actors = Array.isArray(adapter.config.actors) ? adapter.config.actors : [];
  const validActors = actors.filter(
    (a) => typeof a?.zip_external_relay_id === "string" && a.zip_external_relay_id.trim() !== ""
  );
  clearZipTimer(adapter);
  clearZipStopRetryTimer(adapter);
  let stopFullyConfirmed = true;
  let backupInvalid = false;
  const failedTargets = [];
  const affectedParameters = [];
  const invalidBackupKeys = [];
  let lastError = "";
  if (mode === "actor" && validActors.length > 0) {
    for (const actor of validActors) {
      const relayId = String(actor.zip_external_relay_id).trim();
      affectedParameters.push(relayId);
      try {
        await withTimeout(
          Promise.resolve(adapter.setForeignStateAsync(relayId, false, false)),
          CONSTANTS.IO_OP_TIMEOUT_MS,
          `ZIP relay stop '${relayId}'`
        );
      } catch (err) {
        stopFullyConfirmed = false;
        failedTargets.push(relayId);
        const msg = err instanceof Error ? err.message : String(err);
        lastError = lastError || msg;
        (0, import_logger.writeLog)(`[ZIP] Error switching off external relay '${relayId}': ${msg}`, "error", adapter);
      }
    }
    if (adapter.isDebugLogActive && validActors.length > 0 && failedTargets.length === 0) {
      (0, import_logger.writeLog)(`[ZIP] Stop command sent for all ${validActors.length} external relay(s).`, "debug", adapter);
    }
  }
  if (mode === "modbus") {
    const targetLabel = getModbusZipTargetLabel(adapter.modbusManager);
    affectedParameters.push(targetLabel);
    try {
      if (adapter.modbusManager && adapter.modbusManager.isAvailable) {
        await withTimeout(
          Promise.resolve(adapter.modbusManager.writeRegister(CONSTANTS.MODBUS_COIL_ZIP, 0, true)),
          CONSTANTS.IO_OP_TIMEOUT_MS,
          `ZIP Modbus ${targetLabel} stop`
        );
        if (adapter.isDebugLogActive) {
          (0, import_logger.writeLog)(`[ZIP] Modbus ${targetLabel} switched OFF.`, "debug", adapter);
        }
      } else {
        const virtualBefore = await adapter.getStateAsync((0, import_stateMapping.getDpPath)("Virtual_ZIP_Status"));
        if (virtualBefore?.val === true) {
          stopFullyConfirmed = false;
          failedTargets.push(`Modbus ${targetLabel} (unavailable)`);
          lastError = lastError || "Modbus interface unavailable";
          (0, import_logger.writeLog)(
            `[ZIP] Cannot confirm Modbus ${targetLabel} OFF: Modbus interface unavailable.`,
            "error",
            adapter
          );
        }
      }
    } catch (err) {
      stopFullyConfirmed = false;
      failedTargets.push(`Modbus ${targetLabel}`);
      const msg = err instanceof Error ? err.message : String(err);
      lastError = lastError || msg;
      (0, import_logger.writeLog)(`[ZIP] Error switching off Modbus ${targetLabel}: ${msg}`, "error", adapter);
    }
  }
  try {
    const [activateZipState, virtualZipState, runDeaerateState, persistedLoad] = await Promise.all([
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("Activate_Zip")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("Virtual_ZIP_Status")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("runDeaerate")),
      adapter.originalZipConfig ? Promise.resolve({ status: "loaded", config: adapter.originalZipConfig }) : loadPersistedOriginalZipConfig(adapter)
    ]);
    if (!adapter.originalZipConfig && persistedLoad.status === "loaded" && persistedLoad.config) {
      adapter.originalZipConfig = persistedLoad.config;
    }
    const hasPersistedOrCachedBackup = adapter.originalZipConfig !== null || persistedLoad.status === "invalid";
    const isZipActive = activateZipState?.val === true || virtualZipState?.val === true || hasPersistedOrCachedBackup;
    const isDeaerateActive = runDeaerateState?.val === 1 || runDeaerateState?.val === true;
    if (mode === "controller" && (isZipActive || isDeaerateActive) || hasPersistedOrCachedBackup) {
      if (adapter.isDebugLogActive || isShutdown) {
        (0, import_logger.writeLog)("Stopping active controller ZIP macro and deaeration program...", "info", adapter);
      }
      const restoreOutcome = await restoreOriginalZipConfigInternal(adapter, isShutdown);
      affectedParameters.push(...restoreOutcome.affectedParameters);
      if (!restoreOutcome.ok) {
        stopFullyConfirmed = false;
        if (restoreOutcome.backupInvalid) {
          backupInvalid = true;
          invalidBackupKeys.push(...restoreOutcome.invalidBackupKeys);
          failedTargets.push("originalZipConfig(invalid)");
        } else {
          failedTargets.push(
            ...restoreOutcome.failedWriteKeys.length > 0 ? restoreOutcome.failedWriteKeys : ["originalZipConfig"]
          );
        }
        lastError = lastError || restoreOutcome.error || "ZIP config restore failed";
      }
      try {
        await safeRawWrite(adapter, "runDeaerate", CONSTANTS.CMD_DEAERATE, 0, isShutdown);
        const dpDeaerate = (0, import_stateMapping.getDpPath)("runDeaerate");
        if (dpDeaerate) {
          await withTimeout(
            Promise.resolve(adapter.setOwnStateIfDifferent(dpDeaerate, false, true)),
            CONSTANTS.DISPLAY_WRITE_TIMEOUT_MS,
            "ZIP runDeaerate display write"
          );
        }
      } catch (err) {
        stopFullyConfirmed = false;
        failedTargets.push("runDeaerate");
        const msg = err instanceof Error ? err.message : String(err);
        lastError = lastError || msg;
        (0, import_logger.writeLog)(`[ZIP] Error resetting runDeaerate: ${msg}`, "error", adapter);
      }
      try {
        await safeRawWrite(adapter, "hotWaterCircPumpDeaerate", CONSTANTS.CMD_ZIP, 0, isShutdown);
        const dpCircDeaerate = (0, import_stateMapping.getDpPath)("hotWaterCircPumpDeaerate");
        if (dpCircDeaerate) {
          await withTimeout(
            Promise.resolve(adapter.setOwnStateIfDifferent(dpCircDeaerate, false, true)),
            CONSTANTS.DISPLAY_WRITE_TIMEOUT_MS,
            "ZIP hotWaterCircPumpDeaerate display write"
          );
        }
      } catch (err) {
        stopFullyConfirmed = false;
        failedTargets.push("hotWaterCircPumpDeaerate");
        const msg = err instanceof Error ? err.message : String(err);
        lastError = lastError || msg;
        (0, import_logger.writeLog)(`[ZIP] Error resetting hotWaterCircPumpDeaerate: ${msg}`, "error", adapter);
      }
    }
  } catch (err) {
    stopFullyConfirmed = false;
    const msg = err instanceof Error ? err.message : String(err);
    lastError = lastError || msg;
    (0, import_logger.writeLog)(`Error stopping ZIP/Deaeration: ${msg}`, "error", adapter);
  } finally {
    if (getZipRunGeneration(adapter) !== activeGeneration) {
      (0, import_logger.writeLog)(
        `[ZIP] Skipping final idle state update for superseded generation ${activeGeneration} (current: ${getZipRunGeneration(adapter)}).`,
        "debug",
        adapter
      );
    } else {
      const remainingDp = (0, import_stateMapping.getDpPath)("Virtual_ZIP_Remaining_Time");
      const dpZip = (0, import_stateMapping.getDpPath)("Activate_Zip");
      const virtualDp = (0, import_stateMapping.getDpPath)("Virtual_ZIP_Status");
      await safeUpdateDisplayState(adapter, remainingDp, 0, true);
      await safeUpdateDisplayState(adapter, dpZip, false, true);
      if (stopFullyConfirmed) {
        await publishZipStatus(adapter, {
          state: "idle",
          modbusFeedback: null,
          affectedParameters: Array.from(new Set(affectedParameters)),
          invalidBackupKeys: [],
          failedTargets: [],
          retryAttempt: 0,
          nextRetryAt: null,
          confirmedNow: true,
          lastError: null
        });
        await safeUpdateDisplayState(adapter, virtualDp, false, true);
      } else {
        await handleUnconfirmedStopOrRollback(adapter, {
          failedTargets: Array.from(new Set(failedTargets)),
          affectedParameters: Array.from(new Set(affectedParameters)),
          invalidBackupKeys: Array.from(new Set(invalidBackupKeys)),
          backupInvalid,
          isShutdown,
          retryAttempt,
          lastError: lastError || "ZIP stop/rollback not fully confirmed"
        });
      }
    }
  }
}
function stopZipForGeneration(adapter, expectedGeneration) {
  return enqueueZipOp(adapter, () => stopZipAndDeaerationInternal(adapter, false, 0, expectedGeneration));
}
async function restoreOriginalZipConfig(adapter) {
  return enqueueZipOp(adapter, async () => {
    const outcome = await restoreOriginalZipConfigInternal(adapter, false);
    if (!outcome.ok) {
      await publishZipStatus(adapter, {
        state: outcome.backupInvalid ? "recovery_error" : "unconfirmed_stop",
        affectedParameters: outcome.affectedParameters,
        invalidBackupKeys: outcome.invalidBackupKeys,
        failedTargets: outcome.backupInvalid ? ["originalZipConfig(invalid)"] : outcome.failedWriteKeys,
        lastError: outcome.error ?? "ZIP restore failed"
      });
    }
    return outcome.ok;
  });
}
async function stopZipAndDeaeration(adapter, isShutdown = false) {
  return enqueueZipOp(adapter, () => stopZipAndDeaerationInternal(adapter, isShutdown, 0));
}
async function recoverZipAfterCrash(adapter) {
  return enqueueZipOp(adapter, async () => {
    const persistedLoad = await loadPersistedOriginalZipConfig(adapter);
    const virtualStatus = await adapter.getStateAsync((0, import_stateMapping.getDpPath)("Virtual_ZIP_Status"));
    const wasLeftRunning = virtualStatus?.val === true || persistedLoad.status === "loaded" || persistedLoad.status === "invalid";
    if (!wasLeftRunning) {
      return;
    }
    (0, import_logger.writeLog)(
      "[ZIP] Detected unfinished ZIP operation from previous session/crash. Restoring safe configuration...",
      "warn",
      adapter
    );
    if (persistedLoad.status === "loaded" && persistedLoad.config && !adapter.originalZipConfig) {
      adapter.originalZipConfig = persistedLoad.config;
    }
    await stopZipAndDeaerationInternal(adapter, false, 0);
  });
}
async function handleActivateZip(adapter, id, durationSeconds) {
  return enqueueZipOp(adapter, async () => {
    const localId = id.replace(`${adapter.namespace}.`, "");
    const isDe = isGermanLanguage(adapter);
    if (shuttingDownAdapters.has(adapter)) {
      await safeUpdateDisplayState(adapter, localId, false, false);
      return;
    }
    if ((0, import_decisionLogger.isSimulationMode)(adapter)) {
      const mode2 = getZipControlMode(adapter);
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
    const mode = getZipControlMode(adapter);
    const actors = Array.isArray(adapter.config.actors) ? adapter.config.actors : [];
    const validActors = actors.filter(
      (a) => typeof a?.zip_external_relay_id === "string" && a.zip_external_relay_id.trim() !== ""
    );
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
      if (extended && !shuttingDownAdapters.has(adapter)) {
        await publishZipStatus(adapter, {
          state: "running",
          confirmedNow: true,
          lastError: null
        });
        await safeUpdateDisplayState(adapter, localId, true, false);
        if (mode === "modbus" && getZipFeedbackReader(adapter.modbusManager)) {
          scheduleModbusZipVerification(adapter, getZipRunGeneration(adapter), localId);
        }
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
      const switchedRelays = [];
      for (const actor of validActors) {
        if (shuttingDownAdapters.has(adapter)) {
          break;
        }
        const relayId = String(actor.zip_external_relay_id).trim();
        try {
          await withTimeout(
            Promise.resolve(adapter.setForeignStateAsync(relayId, true, false)),
            CONSTANTS.IO_OP_TIMEOUT_MS,
            `ZIP relay start '${relayId}'`
          );
          switchedCount++;
          switchedRelays.push(relayId);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          (0, import_logger.writeLog)(`[ZIP] Error switching on ${relayId}: ${msg}`, "error", adapter);
        }
      }
      if (shuttingDownAdapters.has(adapter)) {
        if (switchedCount > 0) {
          await stopZipAndDeaerationInternal(adapter, true, 0);
        } else {
          await safeUpdateDisplayState(adapter, localId, false, false);
        }
        return;
      }
      if (switchedCount === 0) {
        await safeUpdateDisplayState(adapter, localId, false, false);
        return;
      }
      const timerScheduled2 = await startZipTimerAndCountdown(adapter, safeDurationSeconds, async (gen) => {
        await stopZipForGeneration(adapter, gen);
      });
      if (!timerScheduled2 || shuttingDownAdapters.has(adapter)) {
        await stopZipAndDeaerationInternal(adapter, shuttingDownAdapters.has(adapter), 0);
        return;
      }
      await publishZipStatus(adapter, {
        state: "running",
        modbusFeedback: null,
        affectedParameters: switchedRelays,
        invalidBackupKeys: [],
        failedTargets: [],
        retryAttempt: 0,
        nextRetryAt: null,
        confirmedNow: true,
        lastError: null
      });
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
      const targetLabel = getModbusZipTargetLabel(adapter.modbusManager);
      if (adapter.isDebugLogActive) {
        (0, import_logger.writeLog)(`[ZIP] Switching ON via Modbus ${targetLabel} for ${safeDurationSeconds}s`, "debug", adapter);
      }
      try {
        await withTimeout(
          Promise.resolve(adapter.modbusManager.writeRegister(CONSTANTS.MODBUS_COIL_ZIP, 1, true)),
          CONSTANTS.IO_OP_TIMEOUT_MS,
          `ZIP Modbus ${targetLabel} start`
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        (0, import_logger.writeLog)(`[ZIP] Failed to switch on Modbus ${targetLabel}: ${msg}`, "error", adapter);
        await safeUpdateDisplayState(adapter, localId, false, false);
        return;
      }
      if (shuttingDownAdapters.has(adapter)) {
        await stopZipAndDeaerationInternal(adapter, true, 0);
        return;
      }
      const timerScheduled2 = await startZipTimerAndCountdown(adapter, safeDurationSeconds, async (gen) => {
        await stopZipForGeneration(adapter, gen);
      });
      if (!timerScheduled2 || shuttingDownAdapters.has(adapter)) {
        await stopZipAndDeaerationInternal(adapter, shuttingDownAdapters.has(adapter), 0);
        return;
      }
      const hasFeedbackReader = getZipFeedbackReader(adapter.modbusManager) !== null;
      const currentGeneration = getZipRunGeneration(adapter);
      await publishZipStatus(adapter, {
        state: "running",
        modbusFeedback: hasFeedbackReader ? "pending" : "unavailable",
        affectedParameters: [targetLabel],
        invalidBackupKeys: [],
        failedTargets: [],
        retryAttempt: 0,
        nextRetryAt: null,
        confirmedNow: !hasFeedbackReader,
        lastError: null
      });
      await safeUpdateDisplayState(adapter, localId, true, false);
      await safeUpdateDisplayState(adapter, (0, import_stateMapping.getDpPath)("Virtual_ZIP_Status"), true, true);
      void (0, import_decisionLogger.recordDecision)(adapter, {
        rule: "ZIP",
        outcome: "applied",
        channel: "modbus",
        target: targetLabel,
        requestedValue: safeDurationSeconds,
        confirmedValue: safeDurationSeconds,
        summary: isDe ? `Zirkulationspumpe \xFCber Modbus (${targetLabel}) f\xFCr ${safeDurationSeconds} s angefordert.` : `Circulation pump requested via Modbus (${targetLabel}) for ${safeDurationSeconds} s.`
      });
      if (hasFeedbackReader) {
        scheduleModbusZipVerification(adapter, currentGeneration, localId);
      }
      return;
    }
    const bzState = await adapter.getStateAsync((0, import_stateMapping.getDpPath)("WP_BZ_akt"));
    const bzVal = readFiniteNumber(bzState) ?? 5;
    const [wwIstS, wwSollS, wwHystS, rLState, rSollState, hzHystState] = await Promise.all([
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("Warmwassertemperatur_Ist")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("Warmwassertemperatur_Soll")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("hotWaterTemperatureHysteresis")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("temperature_return")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("temperature_target_return")),
      adapter.getStateAsync((0, import_stateMapping.getDpPath)("returnTemperatureHysteresis"))
    ]);
    if (shuttingDownAdapters.has(adapter)) {
      await safeUpdateDisplayState(adapter, localId, false, false);
      return;
    }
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
      if (shuttingDownAdapters.has(adapter)) {
        await safeUpdateDisplayState(adapter, localId, false, false);
        return;
      }
      let wroteDeaerate = false;
      let wroteCircDeaerate = false;
      try {
        wroteDeaerate = await safeRawWrite(adapter, "runDeaerate", CONSTANTS.CMD_DEAERATE, 1);
        if (shuttingDownAdapters.has(adapter)) {
          throw new Error("Adapter shutdown started during deaeration activation");
        }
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
          await handleUnconfirmedStopOrRollback(adapter, {
            failedTargets: rollbackFailures,
            affectedParameters: ["runDeaerate", "hotWaterCircPumpDeaerate"],
            invalidBackupKeys: [],
            backupInvalid: false,
            isShutdown: shuttingDownAdapters.has(adapter),
            retryAttempt: 0,
            lastError: msg
          });
        }
        return;
      }
      const timerScheduled2 = await startZipTimerAndCountdown(adapter, safeDurationSeconds, async (gen) => {
        await stopZipForGeneration(adapter, gen);
      });
      if (!timerScheduled2 || shuttingDownAdapters.has(adapter)) {
        await stopZipAndDeaerationInternal(adapter, shuttingDownAdapters.has(adapter), 0);
        return;
      }
      await publishZipStatus(adapter, {
        state: "running",
        modbusFeedback: null,
        affectedParameters: ["runDeaerate", "hotWaterCircPumpDeaerate"],
        invalidBackupKeys: [],
        failedTargets: [],
        retryAttempt: 0,
        nextRetryAt: null,
        confirmedNow: true,
        lastError: null
      });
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
      if (shuttingDownAdapters.has(adapter)) {
        await safeUpdateDisplayState(adapter, localId, false, false);
        return;
      }
      const savedConfig = {};
      CONTROLLER_BACKUP_KEYS.forEach((key, index) => {
        const luxId = Number(import_stateMapping.STATE_MAPPING[key]?.luxWriteId);
        const rawCached = !Number.isNaN(luxId) ? adapter.currentRawParams?.[luxId] : void 0;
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
      const validation = validateOriginalZipConfig(savedConfig);
      if (!validation.valid) {
        (0, import_logger.writeLog)(
          `[ZIP] Aborting controller ZIP activation: incomplete or unconfirmed original configuration (missing/invalid: ${validation.invalidRequiredKeys.join(", ")}). No hardware parameters modified.`,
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
      const validation = validateOriginalZipConfig(adapter.originalZipConfig);
      if (!validation.valid) {
        (0, import_logger.writeLog)(
          `[ZIP] Aborting controller ZIP activation: cached original configuration is incomplete or invalid (missing/invalid: ${validation.invalidRequiredKeys.join(", ")}).`,
          "error",
          adapter
        );
        await safeUpdateDisplayState(adapter, localId, false, false);
        return;
      }
    }
    if (shuttingDownAdapters.has(adapter)) {
      await safeUpdateDisplayState(adapter, localId, false, false);
      return;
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
        if (shuttingDownAdapters.has(adapter)) {
          throw new Error("Adapter shutdown started during controller ZIP activation");
        }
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
      const restoreOutcome = await restoreOriginalZipConfigInternal(adapter, shuttingDownAdapters.has(adapter));
      await safeUpdateDisplayState(adapter, localId, false, false);
      if (!restoreOutcome.ok) {
        advanceZipRunGeneration(adapter);
        await handleUnconfirmedStopOrRollback(adapter, {
          failedTargets: restoreOutcome.backupInvalid ? ["originalZipConfig(invalid)"] : restoreOutcome.failedWriteKeys.length > 0 ? restoreOutcome.failedWriteKeys : ["originalZipConfig"],
          affectedParameters: updates.map((u) => u.key),
          invalidBackupKeys: restoreOutcome.invalidBackupKeys,
          backupInvalid: restoreOutcome.backupInvalid,
          isShutdown: shuttingDownAdapters.has(adapter),
          retryAttempt: 0,
          lastError: restoreOutcome.error ?? msg
        });
      } else {
        await publishZipStatus(adapter, {
          state: "idle",
          modbusFeedback: null,
          affectedParameters: updates.map((u) => u.key),
          invalidBackupKeys: [],
          failedTargets: [],
          retryAttempt: 0,
          nextRetryAt: null,
          confirmedNow: true,
          lastError: null
        });
        await safeUpdateDisplayState(adapter, (0, import_stateMapping.getDpPath)("Virtual_ZIP_Status"), false, true);
      }
      return;
    }
    const timerScheduled = await startZipTimerAndCountdown(adapter, safeDurationSeconds, async (gen) => {
      await stopZipForGeneration(adapter, gen);
    });
    if (!timerScheduled || shuttingDownAdapters.has(adapter)) {
      await stopZipAndDeaerationInternal(adapter, shuttingDownAdapters.has(adapter), 0);
      return;
    }
    await publishZipStatus(adapter, {
      state: "running",
      modbusFeedback: null,
      affectedParameters: updates.map((u) => u.key),
      invalidBackupKeys: [],
      failedTargets: [],
      retryAttempt: 0,
      nextRetryAt: null,
      confirmedNow: true,
      lastError: null
    });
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
  const matchedSensor = config.motionSensors.find(
    (s) => typeof s?.oid === "string" && s.oid.trim() === id
  );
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
    const lastZipChange = activateZipState?.lc || 0;
    const isCurrentlyActive = activateZipState?.val === true;
    const minRunIntervalSec = typeof config.zip_last_run_min === "number" && Number.isFinite(config.zip_last_run_min) && config.zip_last_run_min > 0 ? config.zip_last_run_min : 600;
    if (isCurrentlyActive || now - lastZipChange > minRunIntervalSec * 1e3) {
      if (adapter.isDebugLogActive) {
        (0, import_logger.writeLog)(
          `Motion registered at sensor '${matchedSensor.name || id}'. Launching or extending circulation pump ZIP macro sequence.`,
          "debug",
          adapter
        );
      }
      await adapter.setState((0, import_stateMapping.getDpPath)("Activate_Zip"), { val: true, ack: false });
    } else if (adapter.isDebugLogActive) {
      (0, import_logger.writeLog)(
        `Motion registered at sensor '${matchedSensor.name || id}' but circulation pump execution suppressed due to anti-cycling protective interval timer.`,
        "debug",
        adapter
      );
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
    if (getZipControlMode(adapter) === "modbus") {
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
          if (shuttingDownAdapters.has(adapter)) {
            return;
          }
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
  ZIP_STATUS_STATE_ID,
  checkAndHandleMotionSensor,
  disableHardwareZipTimer,
  getZipRuntimeStatus,
  handleActivateZip,
  prepareZipShutdown,
  recoverZipAfterCrash,
  resetZipShutdownState,
  restoreOriginalZipConfig,
  stopZipAndDeaeration,
  subscribeMotionSensors,
  validateOriginalZipConfig
});
//# sourceMappingURL=zipManager.js.map
