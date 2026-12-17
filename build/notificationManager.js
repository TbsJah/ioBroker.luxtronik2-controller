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
var notificationManager_exports = {};
__export(notificationManager_exports, {
  NOTIFICATION_STATUS_STATE_ID: () => NOTIFICATION_STATUS_STATE_ID,
  checkAndSendErrorNotifications: () => checkAndSendErrorNotifications,
  checkAndSendOutageNotifications: () => checkAndSendOutageNotifications,
  flushPendingNotifications: () => flushPendingNotifications,
  getConfiguredNotificationChannels: () => getConfiguredNotificationChannels,
  getNotificationDiagnostics: () => getNotificationDiagnostics,
  handleTestMessage: () => handleTestMessage,
  prepareNotificationShutdown: () => prepareNotificationShutdown,
  resetNotificationShutdownState: () => resetNotificationShutdownState,
  resetNotificationState: () => resetNotificationState,
  sendTelegramNotification: () => sendTelegramNotification,
  sendUpdateNotification: () => sendUpdateNotification
});
module.exports = __toCommonJS(notificationManager_exports);
var import_logger = require("./logger");
var import_stateMapping = require("./stateMapping");
const NOTIFICATION_STATUS_STATE_ID = "Information.12_SystemInfo.notification_status_json";
const MAX_DELIVERY_RETRIES = 3;
const MAX_PENDING_QUEUE_SIZE = 20;
const MAX_SEEN_EVENT_KEYS = 200;
const FLOW_COOLDOWN_MS = 60 * 60 * 1e3;
const DEFAULT_TELEGRAM_TIMEOUT_MS = 1e4;
const DEFAULT_NOTIFICATION_CENTER_TIMEOUT_MS = 1e4;
const DEFAULT_RETRY_BASE_BACKOFF_MS = 15e3;
const MAX_RETRY_BACKOFF_MS = 12e4;
const notificationStateByAdapter = /* @__PURE__ */ new WeakMap();
const shuttingDownAdapters = /* @__PURE__ */ new WeakSet();
function clearRetryTimer(adapter, state) {
  if (!state.retryTimer) {
    return;
  }
  if (state.retryTimerUsesAdapter && typeof adapter.clearTimeout === "function") {
    try {
      adapter.clearTimeout(state.retryTimer);
    } catch {
    }
  } else {
    global.clearTimeout(state.retryTimer);
  }
  state.retryTimer = void 0;
  state.retryTimerUsesAdapter = false;
}
function getNotificationState(adapter) {
  let state = notificationStateByAdapter.get(adapter);
  if (!state) {
    state = {
      errorInitialized: false,
      outageInitialized: false,
      errorBaselineTimestamp: 0,
      outageBaselineTimestamp: 0,
      seenErrorKeys: /* @__PURE__ */ new Set(),
      seenOutageKeys: /* @__PURE__ */ new Set(),
      errorQueue: [],
      outageQueue: [],
      highestSettledErrorTimestamp: null,
      highestSettledOutageTimestamp: null,
      activeWorker: null,
      retryTimer: void 0,
      retryTimerUsesAdapter: false,
      abortController: new AbortController(),
      confirmedDeliveries: 0,
      confirmedChannelsSet: /* @__PURE__ */ new Set(),
      droppedOverflowCount: 0,
      givenUpCount: 0,
      lastConfirmedAt: null,
      lastErrorAt: null,
      lastError: null,
      lastPublishedDiagFingerprint: ""
    };
    notificationStateByAdapter.set(adapter, state);
  }
  return state;
}
function prepareNotificationShutdown(adapter) {
  shuttingDownAdapters.add(adapter);
  const state = notificationStateByAdapter.get(adapter);
  if (!state) {
    return;
  }
  clearRetryTimer(adapter, state);
  if (!state.abortController.signal.aborted) {
    try {
      state.abortController.abort(new Error("Notification delivery aborted due to adapter shutdown."));
    } catch {
    }
  }
}
function resetNotificationShutdownState(adapter) {
  shuttingDownAdapters.delete(adapter);
}
function resetNotificationState(adapter) {
  const existing = notificationStateByAdapter.get(adapter);
  if (existing) {
    clearRetryTimer(adapter, existing);
    if (!existing.abortController.signal.aborted) {
      try {
        existing.abortController.abort(new Error("Notification state reset."));
      } catch {
      }
    }
  }
  notificationStateByAdapter.delete(adapter);
  shuttingDownAdapters.delete(adapter);
}
async function flushPendingNotifications(adapter) {
  const state = notificationStateByAdapter.get(adapter);
  if (state == null ? void 0 : state.activeWorker) {
    await state.activeWorker;
  }
}
function safeParse(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}
function buildEventKey(entry, kind) {
  var _a;
  if (typeof entry.eventKey === "string" && entry.eventKey.trim() !== "") {
    return entry.eventKey.trim();
  }
  const ts = typeof entry.timestamp === "number" && Number.isFinite(entry.timestamp) ? Math.floor(entry.timestamp) : 0;
  const hasNumericCode = typeof entry.code === "number" && Number.isFinite(entry.code);
  if (hasNumericCode && ts > 0) {
    return `${kind}:${entry.code}:${ts}`;
  }
  const codeStr = hasNumericCode ? String(entry.code) : String((_a = entry.code) != null ? _a : "");
  const desc = typeof entry.beschreibung === "string" ? entry.beschreibung.trim().toLowerCase() : "";
  return `${kind}:${codeStr}:${ts}:${desc}`;
}
function rememberSeenKey(seenSet, key) {
  if (seenSet.has(key)) {
    return;
  }
  seenSet.add(key);
  while (seenSet.size > MAX_SEEN_EVENT_KEYS) {
    const oldest = seenSet.values().next().value;
    if (oldest === void 0) {
      break;
    }
    seenSet.delete(oldest);
  }
}
function getValidTelegramInstance(rawInstance) {
  if (typeof rawInstance !== "string") {
    return null;
  }
  const trimmed = rawInstance.trim();
  if (trimmed === "" || trimmed.toLowerCase() === "none") {
    return null;
  }
  return trimmed;
}
function getTelegramTimeoutMs(adapter) {
  const raw = adapter.config.telegram_timeout_ms;
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 50 && raw <= 6e4) {
    return Math.round(raw);
  }
  return DEFAULT_TELEGRAM_TIMEOUT_MS;
}
function getNotificationCenterTimeoutMs(adapter) {
  const raw = adapter.config.notification_center_timeout_ms;
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 50 && raw <= 6e4) {
    return Math.round(raw);
  }
  return DEFAULT_NOTIFICATION_CENTER_TIMEOUT_MS;
}
function computeRetryBackoffMs(adapter, attemptNumber) {
  const rawBase = adapter.config.notification_retry_base_ms;
  const baseMs = typeof rawBase === "number" && Number.isFinite(rawBase) && rawBase >= 0 && rawBase <= MAX_RETRY_BACKOFF_MS ? Math.round(rawBase) : DEFAULT_RETRY_BASE_BACKOFF_MS;
  if (baseMs === 0) {
    return 0;
  }
  const exponent = Math.max(0, Math.min(attemptNumber - 1, 4));
  return Math.min(MAX_RETRY_BACKOFF_MS, baseMs * Math.pow(2, exponent));
}
function getConfiguredNotificationChannels(adapter, allowBell, allowTelegram) {
  const config = adapter.config;
  const channels = [];
  const bellEnabled = allowBell != null ? allowBell : config.notification_bell === true;
  const telegramInstance = getValidTelegramInstance(config.telegram_instance);
  const telegramEnabled = (allowTelegram != null ? allowTelegram : config.telegram_enabled === true) && Boolean(telegramInstance);
  if (bellEnabled) {
    channels.push("notification_center");
  }
  if (telegramEnabled) {
    channels.push("telegram");
  }
  return channels;
}
function findEarliestNextRetryAt(state) {
  let earliest = null;
  for (const item of [...state.errorQueue, ...state.outageQueue]) {
    if (item.nextAttemptAt > 0 && (earliest === null || item.nextAttemptAt < earliest)) {
      earliest = item.nextAttemptAt;
    }
  }
  return earliest;
}
function getNotificationDiagnostics(adapter) {
  var _a, _b, _c, _d, _e, _f, _g, _h;
  const state = notificationStateByAdapter.get(adapter);
  const configuredChannels = getConfiguredNotificationChannels(adapter);
  const errorQueueLength = (_a = state == null ? void 0 : state.errorQueue.length) != null ? _a : 0;
  const outageQueueLength = (_b = state == null ? void 0 : state.outageQueue.length) != null ? _b : 0;
  return {
    configuredChannels,
    errorQueueLength,
    outageQueueLength,
    totalQueueLength: errorQueueLength + outageQueueLength,
    workerRunning: Boolean(state == null ? void 0 : state.activeWorker),
    nextRetryAt: state ? findEarliestNextRetryAt(state) : null,
    confirmedDeliveries: (_c = state == null ? void 0 : state.confirmedDeliveries) != null ? _c : 0,
    confirmedChannels: state ? Array.from(state.confirmedChannelsSet) : [],
    droppedOverflowCount: (_d = state == null ? void 0 : state.droppedOverflowCount) != null ? _d : 0,
    givenUpCount: (_e = state == null ? void 0 : state.givenUpCount) != null ? _e : 0,
    lastConfirmedAt: (_f = state == null ? void 0 : state.lastConfirmedAt) != null ? _f : null,
    lastErrorAt: (_g = state == null ? void 0 : state.lastErrorAt) != null ? _g : null,
    lastError: (_h = state == null ? void 0 : state.lastError) != null ? _h : null,
    shuttingDown: shuttingDownAdapters.has(adapter),
    updatedAt: Date.now()
  };
}
async function publishNotificationDiagnostics(adapter) {
  if (shuttingDownAdapters.has(adapter) || typeof adapter.setStateChangedAsync !== "function") {
    return;
  }
  const state = notificationStateByAdapter.get(adapter);
  const snapshot = getNotificationDiagnostics(adapter);
  const { updatedAt: _ignoredTs, ...stablePayload } = snapshot;
  const fingerprint = JSON.stringify(stablePayload);
  if (state && state.lastPublishedDiagFingerprint === fingerprint) {
    return;
  }
  if (state) {
    state.lastPublishedDiagFingerprint = fingerprint;
  }
  try {
    if (typeof adapter.setObjectNotExistsAsync === "function") {
      await adapter.setObjectNotExistsAsync(NOTIFICATION_STATUS_STATE_ID, {
        type: "state",
        common: {
          name: { en: "Notification delivery diagnostics (JSON)", de: "Alarm-Zustellungsdiagnose (JSON)" },
          type: "string",
          role: "json",
          read: true,
          write: false
        },
        native: {}
      });
    }
    await adapter.setStateChangedAsync(NOTIFICATION_STATUS_STATE_ID, {
      val: JSON.stringify(snapshot),
      ack: true
    });
  } catch {
  }
}
function hasPositiveTelegramIndicator(obj) {
  if (obj.ok === true || obj.success === true || obj.result === true) {
    return true;
  }
  if (typeof obj.sent === "number" && Number.isFinite(obj.sent) && obj.sent > 0) {
    return true;
  }
  if (typeof obj.result === "number" && Number.isFinite(obj.result) && obj.result > 0) {
    return true;
  }
  if (typeof obj.message_id === "number" && Number.isFinite(obj.message_id)) {
    return true;
  }
  if (typeof obj.messageId === "number" && Number.isFinite(obj.messageId)) {
    return true;
  }
  if (Array.isArray(obj.result) && obj.result.length > 0) {
    return true;
  }
  if (obj.result && typeof obj.result === "object" && !Array.isArray(obj.result)) {
    const nested = obj.result;
    if (nested.ok === true || nested.success === true || typeof nested.sent === "number" && Number.isFinite(nested.sent) && nested.sent > 0 || typeof nested.message_id === "number" && Number.isFinite(nested.message_id) || typeof nested.messageId === "number" && Number.isFinite(nested.messageId) || nested.chat !== void 0) {
      return true;
    }
  }
  return false;
}
function evaluateTelegramResponse(response) {
  if (response === void 0 || response === null) {
    return {
      status: "accepted_unconfirmed",
      error: "Telegram send request accepted without delivery confirmation"
    };
  }
  if (response instanceof Error) {
    return { status: "failed", error: response.message || "Telegram error" };
  }
  if (typeof response === "boolean") {
    return response ? { status: "confirmed" } : { status: "failed", error: "Telegram rejected delivery (false)" };
  }
  if (typeof response === "number") {
    return Number.isFinite(response) && response > 0 ? { status: "confirmed" } : { status: "failed", error: `Telegram reported no delivered messages (${response})` };
  }
  if (typeof response === "string") {
    const trimmed = response.trim();
    if (trimmed === "" || /^(error|fail|failed)\b/i.test(trimmed)) {
      return { status: "failed", error: trimmed || "Telegram returned empty error response" };
    }
    if (/^(ok|sent|success|delivered|true)\b/i.test(trimmed)) {
      return { status: "confirmed" };
    }
    return {
      status: "accepted_unconfirmed",
      error: `Telegram returned unconfirmed text response: ${trimmed}`
    };
  }
  if (typeof response === "object") {
    const obj = response;
    if (obj.error !== void 0 && obj.error !== null && obj.error !== "" && obj.error !== false) {
      return {
        status: "failed",
        error: typeof obj.error === "string" ? obj.error : JSON.stringify(obj.error)
      };
    }
    if (obj.ok === false || obj.success === false || obj.result === false) {
      return { status: "failed", error: "Telegram reported unsuccessful delivery" };
    }
    if (typeof obj.sent === "number" && obj.sent <= 0) {
      return { status: "failed", error: `Telegram reported sent=${obj.sent}` };
    }
    if (typeof obj.result === "number" && obj.result <= 0) {
      return { status: "failed", error: `Telegram reported result=${obj.result}` };
    }
    if (obj.result !== void 0 && typeof obj.result === "object" && obj.result !== null) {
      const nested = obj.result;
      if (nested.error !== void 0 && nested.error !== null && nested.error !== "" && nested.error !== false) {
        return {
          status: "failed",
          error: typeof nested.error === "string" ? nested.error : JSON.stringify(nested.error)
        };
      }
      if (nested.ok === false || nested.success === false) {
        return { status: "failed", error: "Telegram nested result reported failure" };
      }
    }
    if (hasPositiveTelegramIndicator(obj)) {
      return { status: "confirmed" };
    }
    return {
      status: "accepted_unconfirmed",
      error: "Telegram response did not contain a positive delivery confirmation"
    };
  }
  return {
    status: "accepted_unconfirmed",
    error: `Unrecognized Telegram response type (${typeof response})`
  };
}
async function sendNotificationCenterWithConfirmation(adapter, category, message, signal) {
  if (signal == null ? void 0 : signal.aborted) {
    return { status: "accepted_unconfirmed", error: "Notification Center delivery aborted due to shutdown" };
  }
  if (typeof adapter.registerNotification !== "function") {
    return { status: "failed", error: "ioBroker notification center unavailable" };
  }
  const timeoutMs = getNotificationCenterTimeoutMs(adapter);
  let timeoutHandle;
  let usedAdapterTimer = false;
  let onAbort = null;
  const cleanup = () => {
    if (timeoutHandle) {
      if (usedAdapterTimer && typeof adapter.clearTimeout === "function") {
        try {
          adapter.clearTimeout(timeoutHandle);
        } catch {
        }
      } else {
        global.clearTimeout(timeoutHandle);
      }
      timeoutHandle = void 0;
    }
    if (signal && onAbort) {
      signal.removeEventListener("abort", onAbort);
      onAbort = null;
    }
  };
  return new Promise((resolve) => {
    let settled = false;
    const finish = (outcome) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve(outcome);
    };
    const onTimeout = () => {
      finish({
        status: "accepted_unconfirmed",
        error: `Notification Center call timed out after ${timeoutMs}ms`
      });
    };
    onAbort = () => {
      finish({
        status: "accepted_unconfirmed",
        error: "Notification Center delivery aborted due to shutdown"
      });
    };
    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }
    if (typeof adapter.setTimeout === "function") {
      usedAdapterTimer = true;
      timeoutHandle = adapter.setTimeout(onTimeout, timeoutMs);
    }
    if (!timeoutHandle) {
      usedAdapterTimer = false;
      const fallback = global.setTimeout(onTimeout, timeoutMs);
      if (typeof fallback === "object" && fallback !== null && typeof fallback.unref === "function") {
        fallback.unref();
      }
      timeoutHandle = fallback;
    }
    try {
      void Promise.resolve(adapter.registerNotification("luxtronik2-controller", category, message)).then(
        () => finish({ status: "confirmed" }),
        (err) => {
          const msg = err instanceof Error ? err.message : String(err);
          finish({ status: "failed", error: msg });
        }
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      finish({ status: "failed", error: msg });
    }
  });
}
async function sendTelegramWithConfirmation(adapter, telegramInstance, sendObj, signal) {
  if (signal == null ? void 0 : signal.aborted) {
    return { status: "accepted_unconfirmed", error: "Telegram delivery aborted due to shutdown" };
  }
  const timeoutMs = getTelegramTimeoutMs(adapter);
  let timeoutHandle;
  let usedAdapterTimer = false;
  let onAbort = null;
  const cleanup = () => {
    if (timeoutHandle) {
      if (usedAdapterTimer && typeof adapter.clearTimeout === "function") {
        try {
          adapter.clearTimeout(timeoutHandle);
        } catch {
        }
      } else {
        global.clearTimeout(timeoutHandle);
      }
      timeoutHandle = void 0;
    }
    if (signal && onAbort) {
      signal.removeEventListener("abort", onAbort);
      onAbort = null;
    }
  };
  return new Promise((resolve) => {
    let settled = false;
    const finish = (outcome) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve(outcome);
    };
    const onTimeout = () => {
      finish({
        status: "accepted_unconfirmed",
        error: `Telegram send request accepted, but no delivery confirmation received within ${timeoutMs}ms`
      });
    };
    onAbort = () => {
      finish({
        status: "accepted_unconfirmed",
        error: "Telegram delivery aborted due to shutdown"
      });
    };
    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }
    if (typeof adapter.setTimeout === "function") {
      usedAdapterTimer = true;
      timeoutHandle = adapter.setTimeout(onTimeout, timeoutMs);
      if (!timeoutHandle) {
        finish({
          status: "accepted_unconfirmed",
          error: "Adapter timer unavailable; Telegram delivery unconfirmed"
        });
        return;
      }
    } else {
      const fallback = global.setTimeout(onTimeout, timeoutMs);
      if (typeof fallback === "object" && fallback !== null && typeof fallback.unref === "function") {
        fallback.unref();
      }
      timeoutHandle = fallback;
    }
    try {
      if (typeof adapter.sendToAsync === "function") {
        void Promise.resolve(adapter.sendToAsync(telegramInstance, "send", sendObj)).then(
          (response) => finish(evaluateTelegramResponse(response)),
          (err) => {
            const msg = err instanceof Error ? err.message : String(err);
            finish({ status: "failed", error: msg });
          }
        );
      } else if (typeof adapter.sendTo === "function") {
        adapter.sendTo(telegramInstance, "send", sendObj, (response) => {
          finish(evaluateTelegramResponse(response));
        });
      } else {
        finish({ status: "failed", error: "adapter.sendTo is unavailable" });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      finish({ status: "failed", error: msg });
    }
  });
}
async function dispatchNotification(adapter, message, options = {}) {
  var _a;
  const config = adapter.config;
  const category = (_a = options.category) != null ? _a : "lwpError";
  const configured = getConfiguredNotificationChannels(adapter, options.allowBell, options.allowTelegram);
  const targetChannels = options.channels ? options.channels.filter((ch) => configured.includes(ch)) : configured;
  const result = {
    attempted: [],
    confirmed: [],
    confirmedLabels: [],
    unconfirmed: [],
    failed: []
  };
  const tasks = [];
  if (targetChannels.includes("notification_center")) {
    result.attempted.push("notification_center");
    tasks.push(
      (async () => {
        var _a2, _b, _c;
        const outcome = await sendNotificationCenterWithConfirmation(
          adapter,
          category,
          message,
          options.signal
        );
        if (outcome.status === "confirmed") {
          (0, import_logger.writeLog)("Notification confirmed by ioBroker notification center.", "info", adapter);
          result.confirmed.push("notification_center");
          result.confirmedLabels.push("Notification Center");
        } else if (outcome.status === "accepted_unconfirmed") {
          (0, import_logger.writeLog)(
            `ioBroker notification center delivery unconfirmed: ${(_a2 = outcome.error) != null ? _a2 : "timeout"}`,
            "warn",
            adapter
          );
          result.unconfirmed.push({
            channel: "notification_center",
            label: "Notification Center",
            status: "accepted_unconfirmed",
            error: (_b = outcome.error) != null ? _b : "unconfirmed"
          });
        } else {
          const errText = (_c = outcome.error) != null ? _c : "unknown error";
          (0, import_logger.writeLog)(
            `Failed to send notification to ioBroker notification center: ${errText}`,
            typeof adapter.registerNotification === "function" ? "error" : "warn",
            adapter
          );
          result.failed.push({
            channel: "notification_center",
            label: "Notification Center",
            status: "failed",
            error: errText
          });
        }
      })()
    );
  }
  const telegramInstance = getValidTelegramInstance(config.telegram_instance);
  if (targetChannels.includes("telegram") && telegramInstance) {
    result.attempted.push("telegram");
    tasks.push(
      (async () => {
        var _a2, _b, _c, _d;
        const sendObj = { text: message };
        const rawReceiver = config.telegram_receiver;
        const receiver = typeof rawReceiver === "string" ? rawReceiver.trim() : "";
        if (receiver) {
          if (/^-?\d+$/.test(receiver)) {
            sendObj.chatId = Number(receiver);
          } else {
            sendObj.user = receiver;
          }
        }
        const outcome = await sendTelegramWithConfirmation(adapter, telegramInstance, sendObj, options.signal);
        if (outcome.status === "confirmed") {
          (0, import_logger.writeLog)(`Telegram delivery confirmed by ${telegramInstance}.`, "info", adapter);
          result.confirmed.push("telegram");
          result.confirmedLabels.push("Telegram");
        } else if (outcome.status === "accepted_unconfirmed") {
          (0, import_logger.writeLog)(
            `Telegram send request accepted by ${telegramInstance}, but delivery unconfirmed: ${(_a2 = outcome.error) != null ? _a2 : "no response"}`,
            "warn",
            adapter
          );
          result.unconfirmed.push({
            channel: "telegram",
            label: "Telegram",
            status: "accepted_unconfirmed",
            error: (_b = outcome.error) != null ? _b : "unconfirmed"
          });
        } else {
          (0, import_logger.writeLog)(
            `Telegram delivery failed via ${telegramInstance}: ${(_c = outcome.error) != null ? _c : "unknown error"}`,
            "error",
            adapter
          );
          result.failed.push({
            channel: "telegram",
            label: "Telegram",
            status: "failed",
            error: (_d = outcome.error) != null ? _d : "unknown error"
          });
        }
      })()
    );
  }
  await Promise.all(tasks);
  return result;
}
function createPendingAlarm(eventKey, timestamp, message, configuredChannels, isFlowOutage = false) {
  const channelStatus = {};
  for (const ch of configuredChannels) {
    channelStatus[ch] = "pending";
  }
  return {
    eventKey,
    timestamp,
    message,
    channelStatus,
    confirmedChannels: [],
    attempts: 0,
    nextAttemptAt: 0,
    isFlowOutage
  };
}
function enqueueAlarmBounded(adapter, state, kind, queue, entry, onDroppedOverflow) {
  if (queue.some((item) => item.eventKey === entry.eventKey)) {
    return;
  }
  while (queue.length >= MAX_PENDING_QUEUE_SIZE) {
    const dropped = queue.shift();
    if (dropped) {
      state.droppedOverflowCount += 1;
      (0, import_logger.writeLog)(
        `[Notification] ${kind} delivery queue reached limit (${MAX_PENDING_QUEUE_SIZE}). Dropping oldest pending alarm (${dropped.eventKey}).`,
        "warn",
        adapter
      );
      onDroppedOverflow(dropped.timestamp);
    }
  }
  queue.push(entry);
}
function computeCommittedWatermark(currentCommitted, highestSettled, queue) {
  if (highestSettled === null) {
    return currentCommitted != null ? currentCommitted : void 0;
  }
  const base = currentCommitted != null ? currentCommitted : 0;
  if (queue.length === 0) {
    return Math.max(base, highestSettled);
  }
  const oldestPendingTs = Math.min(...queue.map((q) => q.timestamp));
  if (highestSettled < oldestPendingTs) {
    return Math.max(base, highestSettled);
  }
  return currentCommitted != null ? currentCommitted : void 0;
}
function scheduleNextRetryTimer(adapter, state, onDue) {
  clearRetryTimer(adapter, state);
  if (shuttingDownAdapters.has(adapter) || state.abortController.signal.aborted) {
    return;
  }
  const earliest = findEarliestNextRetryAt(state);
  if (earliest === null) {
    return;
  }
  const delayMs = Math.max(50, earliest - Date.now());
  const fire = () => {
    state.retryTimer = void 0;
    state.retryTimerUsesAdapter = false;
    if (!shuttingDownAdapters.has(adapter) && !state.abortController.signal.aborted && notificationStateByAdapter.get(adapter) === state) {
      onDue();
    }
  };
  if (typeof adapter.setTimeout === "function") {
    const handle = adapter.setTimeout(fire, delayMs);
    if (handle) {
      state.retryTimer = handle;
      state.retryTimerUsesAdapter = true;
      return;
    }
  }
  const fallback = global.setTimeout(fire, delayMs);
  if (typeof fallback === "object" && fallback !== null && typeof fallback.unref === "function") {
    fallback.unref();
  }
  state.retryTimer = fallback;
  state.retryTimerUsesAdapter = false;
}
async function processAlarmQueuePass(adapter, state, kind, queue, nowMs, hooks) {
  const dueItems = queue.filter((item) => item.nextAttemptAt <= nowMs);
  const configuredNow = getConfiguredNotificationChannels(adapter);
  const removeFromQueue = (target) => {
    const idx = queue.indexOf(target);
    if (idx !== -1) {
      queue.splice(idx, 1);
    }
  };
  for (const item of dueItems) {
    if (shuttingDownAdapters.has(adapter) || state.abortController.signal.aborted || notificationStateByAdapter.get(adapter) !== state || !queue.includes(item)) {
      break;
    }
    if (kind === "outage" && item.isFlowOutage === true && item.confirmedChannels.length === 0 && adapter.lastFlowNotificationTime && Date.now() - adapter.lastFlowNotificationTime < FLOW_COOLDOWN_MS) {
      (0, import_logger.writeLog)(
        `[Notification] Suppressing queued flow outage (${item.eventKey}) due to active 60-minute cooldown.`,
        "info",
        adapter
      );
      removeFromQueue(item);
      hooks.onSettled(item);
      continue;
    }
    const channelsToTry = configuredNow.filter((ch) => item.channelStatus[ch] !== "confirmed");
    if (channelsToTry.length === 0) {
      removeFromQueue(item);
      hooks.onSettled(item);
      continue;
    }
    const dispatchResult = await dispatchNotification(adapter, item.message, {
      channels: channelsToTry,
      category: "lwpError",
      signal: state.abortController.signal
    });
    if (shuttingDownAdapters.has(adapter) || state.abortController.signal.aborted || notificationStateByAdapter.get(adapter) !== state) {
      break;
    }
    for (const ch of dispatchResult.confirmed) {
      item.channelStatus[ch] = "confirmed";
      if (!item.confirmedChannels.includes(ch)) {
        item.confirmedChannels.push(ch);
      }
      state.confirmedDeliveries += 1;
      state.confirmedChannelsSet.add(ch);
      state.lastConfirmedAt = Date.now();
    }
    for (const issue of [...dispatchResult.unconfirmed, ...dispatchResult.failed]) {
      item.channelStatus[issue.channel] = issue.status;
      state.lastError = `${issue.label} (${issue.status}): ${issue.error}`;
      state.lastErrorAt = Date.now();
    }
    if (dispatchResult.confirmed.length > 0 && hooks.onFirstConfirmedDelivery) {
      hooks.onFirstConfirmedDelivery(item);
    }
    const outstandingIssues = [...dispatchResult.unconfirmed, ...dispatchResult.failed];
    if (outstandingIssues.length === 0) {
      removeFromQueue(item);
      hooks.onSettled(item);
      continue;
    }
    item.attempts += 1;
    if (item.attempts >= MAX_DELIVERY_RETRIES) {
      state.givenUpCount += 1;
      const failedSummary = outstandingIssues.map((f) => `${f.label} (${f.status}): ${f.error}`).join("; ");
      (0, import_logger.writeLog)(
        `[Notification] ${kind} alarm (${item.eventKey}) incomplete after ${MAX_DELIVERY_RETRIES} attempt(s) (${failedSummary}). Giving up remaining retries.`,
        "error",
        adapter
      );
      removeFromQueue(item);
      hooks.onSettled(item);
      continue;
    }
    const backoffMs = computeRetryBackoffMs(adapter, item.attempts);
    item.nextAttemptAt = Date.now() + backoffMs;
    const failedNames = outstandingIssues.map((f) => `${f.label} (${f.status})`).join(", ");
    (0, import_logger.writeLog)(
      `[Notification] ${kind} alarm (${item.eventKey}) incomplete (${failedNames}, attempt ${item.attempts}/${MAX_DELIVERY_RETRIES}). Next retry in ${Math.round(backoffMs / 1e3)}s.`,
      "warn",
      adapter
    );
  }
}
function triggerDeliveryWorker(adapter) {
  if (shuttingDownAdapters.has(adapter)) {
    return Promise.resolve();
  }
  const state = getNotificationState(adapter);
  if (state.activeWorker) {
    return state.activeWorker;
  }
  const nowMs = Date.now();
  const hasDueAny = state.errorQueue.some((item) => item.nextAttemptAt <= nowMs) || state.outageQueue.some((item) => item.nextAttemptAt <= nowMs);
  if (!hasDueAny) {
    scheduleNextRetryTimer(adapter, state, () => {
      void triggerDeliveryWorker(adapter);
    });
    return Promise.resolve();
  }
  let worker = null;
  worker = (async () => {
    try {
      while (!shuttingDownAdapters.has(adapter) && !state.abortController.signal.aborted && notificationStateByAdapter.get(adapter) === state) {
        const passNow = Date.now();
        const hasDueErrors = state.errorQueue.some((item) => item.nextAttemptAt <= passNow);
        const hasDueOutages = state.outageQueue.some((item) => item.nextAttemptAt <= passNow);
        if (!hasDueErrors && !hasDueOutages) {
          break;
        }
        if (hasDueErrors) {
          await processAlarmQueuePass(adapter, state, "error", state.errorQueue, passNow, {
            onSettled: (item) => {
              var _a;
              state.highestSettledErrorTimestamp = Math.max(
                (_a = state.highestSettledErrorTimestamp) != null ? _a : 0,
                item.timestamp
              );
            }
          });
          adapter.lastKnownErrorTimestamp = computeCommittedWatermark(
            adapter.lastKnownErrorTimestamp,
            state.highestSettledErrorTimestamp,
            state.errorQueue
          );
        }
        if (shuttingDownAdapters.has(adapter) || state.abortController.signal.aborted || notificationStateByAdapter.get(adapter) !== state) {
          break;
        }
        if (hasDueOutages) {
          await processAlarmQueuePass(adapter, state, "outage", state.outageQueue, passNow, {
            onFirstConfirmedDelivery: (item) => {
              if (item.isFlowOutage === true) {
                adapter.lastFlowNotificationTime = Date.now();
              }
            },
            onSettled: (item) => {
              var _a;
              state.highestSettledOutageTimestamp = Math.max(
                (_a = state.highestSettledOutageTimestamp) != null ? _a : 0,
                item.timestamp
              );
            }
          });
          adapter.lastKnownOutageTimestamp = computeCommittedWatermark(
            adapter.lastKnownOutageTimestamp,
            state.highestSettledOutageTimestamp,
            state.outageQueue
          );
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      state.lastError = msg;
      state.lastErrorAt = Date.now();
      (0, import_logger.writeLog)(`[Notification] Error in delivery worker: ${msg}`, "error", adapter);
    }
  })().finally(() => {
    if (state.activeWorker === worker) {
      state.activeWorker = null;
    }
    if (!shuttingDownAdapters.has(adapter) && !state.abortController.signal.aborted && notificationStateByAdapter.get(adapter) === state) {
      scheduleNextRetryTimer(adapter, state, () => {
        void triggerDeliveryWorker(adapter);
      });
      void publishNotificationDiagnostics(adapter);
    }
  });
  state.activeWorker = worker;
  return worker;
}
function sendTelegramNotification(adapter, message) {
  const state = notificationStateByAdapter.get(adapter);
  void dispatchNotification(adapter, message, { signal: state == null ? void 0 : state.abortController.signal }).catch((err) => {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`Failed to dispatch notification: ${msg}`, "error", adapter);
  });
}
async function handleTestMessage(adapter, obj) {
  try {
    (0, import_logger.writeLog)("Test button triggered!", "info", adapter);
    const configured = getConfiguredNotificationChannels(adapter);
    if (configured.length === 0) {
      if (obj.callback) {
        adapter.sendTo(
          obj.from,
          obj.command,
          {
            error: "Error: Neither Telegram nor Notification Center are active! Please save settings first."
          },
          obj.callback
        );
      }
      return;
    }
    const errorPath = (0, import_stateMapping.getDpPath)("Fehlerspeicher");
    const lastErrorState = errorPath ? await adapter.getStateAsync(errorPath) : null;
    let msg = "";
    if (lastErrorState && typeof lastErrorState.val === "string") {
      const errorList = safeParse(lastErrorState.val);
      if (errorList && errorList.length > 0) {
        const newestError = errorList[0];
        msg = `\u{1F6A8} *Test Alarm: Error Log*

Most recent error:
Code: ${newestError.code}
Error: ${newestError.beschreibung}
Date: ${newestError.datum}

`;
        if (errorList.length > 1) {
          const history = errorList.slice(1).map((e) => `Date: ${e.datum}
Code: ${e.code}
Error: ${e.beschreibung}`).join("\n\n");
          msg += `History:
${history}`;
        }
      }
    }
    if (msg === "") {
      msg = "\u2705 *Successful Test*\n\nThis is a generated test message. Communication via Telegram and ioBroker works perfectly! (There are currently no real heat pump errors).";
    }
    const state = notificationStateByAdapter.get(adapter);
    const dispatchResult = await dispatchNotification(adapter, msg, { signal: state == null ? void 0 : state.abortController.signal });
    const issues = [...dispatchResult.unconfirmed, ...dispatchResult.failed];
    if (obj.callback) {
      if (dispatchResult.confirmedLabels.length > 0 && issues.length === 0) {
        adapter.sendTo(
          obj.from,
          obj.command,
          { result: `Delivery confirmed: ${dispatchResult.confirmedLabels.join(" & ")}` },
          obj.callback
        );
      } else if (dispatchResult.confirmedLabels.length > 0) {
        const issueSummary = issues.map((f) => `${f.label} (${f.status}: ${f.error})`).join(", ");
        adapter.sendTo(
          obj.from,
          obj.command,
          {
            result: `Partially confirmed: ${dispatchResult.confirmedLabels.join(" & ")} \u2014 Pending/Failed: ${issueSummary}`
          },
          obj.callback
        );
      } else {
        const issueSummary = issues.map((f) => `${f.label} (${f.status}: ${f.error})`).join("; ");
        adapter.sendTo(
          obj.from,
          obj.command,
          { error: `Notification not confirmed: ${issueSummary || "No active channel confirmed delivery"}` },
          obj.callback
        );
      }
    }
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`Error processing test button: ${errorMessage}`, "error", adapter);
    if (obj.callback) {
      adapter.sendTo(obj.from, obj.command, { error: `Script error: ${errorMessage}` }, obj.callback);
    }
  }
}
async function checkAndSendErrorNotifications(adapter, oldFehlerVal, newFehlerVal, options = {}) {
  var _a;
  if (shuttingDownAdapters.has(adapter)) {
    return;
  }
  const state = getNotificationState(adapter);
  const configuredChannels = getConfiguredNotificationChannels(adapter);
  if (newFehlerVal !== void 0) {
    const newList = safeParse(newFehlerVal);
    if (Array.isArray(newList)) {
      if (!state.errorInitialized) {
        state.errorInitialized = true;
        if (adapter.lastKnownErrorTimestamp !== void 0 && adapter.lastKnownErrorTimestamp !== null) {
          state.errorBaselineTimestamp = adapter.lastKnownErrorTimestamp;
          state.highestSettledErrorTimestamp = adapter.lastKnownErrorTimestamp;
        } else {
          let maxTs = 0;
          for (const entry of newList) {
            if (entry && typeof entry.timestamp === "number" && Number.isFinite(entry.timestamp) && entry.code !== 0) {
              rememberSeenKey(state.seenErrorKeys, buildEventKey(entry, "error"));
              if (entry.timestamp > maxTs) {
                maxTs = entry.timestamp;
              }
            }
          }
          state.errorBaselineTimestamp = maxTs;
          if (maxTs > 0) {
            adapter.lastKnownErrorTimestamp = maxTs;
            state.highestSettledErrorTimestamp = maxTs;
          }
          (0, import_logger.writeLog)(
            `Error monitoring initialized (${newList.length === 0 ? "empty history" : `baseline ${maxTs}`}).`,
            "debug",
            adapter
          );
          return;
        }
      }
      const shouldScanNew = newFehlerVal !== oldFehlerVal || state.errorQueue.length === 0;
      if (shouldScanNew && newList.length > 0) {
        const baseline = Math.max((_a = adapter.lastKnownErrorTimestamp) != null ? _a : 0, state.errorBaselineTimestamp);
        const newEntries = newList.filter((entry) => {
          if (!entry || typeof entry.timestamp !== "number" || !Number.isFinite(entry.timestamp) || entry.code === 0) {
            return false;
          }
          if (entry.timestamp < baseline) {
            return false;
          }
          return !state.seenErrorKeys.has(buildEventKey(entry, "error"));
        }).sort((a, b) => a.timestamp - b.timestamp);
        for (const entry of newEntries) {
          const ts = entry.timestamp;
          const eventKey = buildEventKey(entry, "error");
          rememberSeenKey(state.seenErrorKeys, eventKey);
          state.errorBaselineTimestamp = Math.max(state.errorBaselineTimestamp, ts);
          const msg = `\u{1F6A8} *Heat Pump Malfunction!*
An error was registered on the heat pump:

*Code:* ${entry.code}
*Error:* ${entry.beschreibung}
*Date:* ${entry.datum}`;
          const pending = createPendingAlarm(eventKey, ts, msg, configuredChannels, false);
          enqueueAlarmBounded(adapter, state, "error", state.errorQueue, pending, (droppedTs) => {
            var _a2;
            state.highestSettledErrorTimestamp = Math.max(
              (_a2 = state.highestSettledErrorTimestamp) != null ? _a2 : 0,
              droppedTs
            );
          });
        }
      }
    }
  }
  if (state.errorQueue.length === 0) {
    return;
  }
  const workerPromise = triggerDeliveryWorker(adapter);
  if (options.awaitDelivery !== false) {
    await workerPromise;
  }
}
async function checkAndSendOutageNotifications(adapter, oldOutageVal, newOutageVal, options = {}) {
  var _a, _b, _c;
  if (shuttingDownAdapters.has(adapter)) {
    return;
  }
  const state = getNotificationState(adapter);
  const configuredChannels = getConfiguredNotificationChannels(adapter);
  if (newOutageVal !== void 0) {
    const newList = safeParse(newOutageVal);
    if (Array.isArray(newList)) {
      if (!state.outageInitialized) {
        state.outageInitialized = true;
        if (adapter.lastKnownOutageTimestamp !== void 0 && adapter.lastKnownOutageTimestamp !== null) {
          state.outageBaselineTimestamp = adapter.lastKnownOutageTimestamp;
          state.highestSettledOutageTimestamp = adapter.lastKnownOutageTimestamp;
        } else {
          let maxTs = 0;
          for (const entry of newList) {
            if (entry && typeof entry.timestamp === "number" && Number.isFinite(entry.timestamp)) {
              rememberSeenKey(state.seenOutageKeys, buildEventKey(entry, "outage"));
              if (entry.timestamp > maxTs) {
                maxTs = entry.timestamp;
              }
            }
          }
          state.outageBaselineTimestamp = maxTs;
          if (maxTs > 0) {
            adapter.lastKnownOutageTimestamp = maxTs;
            state.highestSettledOutageTimestamp = maxTs;
          }
          (0, import_logger.writeLog)(
            `Outage monitoring initialized (${newList.length === 0 ? "empty history" : `baseline ${maxTs}`}).`,
            "debug",
            adapter
          );
          return;
        }
      }
      const shouldScanNew = newOutageVal !== oldOutageVal || state.outageQueue.length === 0;
      if (shouldScanNew && newList.length > 0) {
        const baseline = Math.max((_a = adapter.lastKnownOutageTimestamp) != null ? _a : 0, state.outageBaselineTimestamp);
        const newEntries = newList.filter((entry) => {
          if (!entry || typeof entry.timestamp !== "number" || !Number.isFinite(entry.timestamp)) {
            return false;
          }
          if (entry.timestamp < baseline) {
            return false;
          }
          return !state.seenOutageKeys.has(buildEventKey(entry, "outage"));
        }).sort((a, b) => a.timestamp - b.timestamp);
        for (const entry of newEntries) {
          const ts = entry.timestamp;
          const eventKey = buildEventKey(entry, "outage");
          rememberSeenKey(state.seenOutageKeys, eventKey);
          state.outageBaselineTimestamp = Math.max(state.outageBaselineTimestamp, ts);
          const descLower = (entry.beschreibung || "").toLowerCase();
          const isFlowIssue = entry.code === 11 || entry.code === 18 || descLower.includes("durchfluss") || descLower.includes("flow");
          const isMalfunction = entry.code === 0 || entry.code === 1 || descLower.includes("st\xF6rung") || descLower.includes("stoerung") || descLower.includes("fault");
          if (!isFlowIssue && !isMalfunction) {
            state.highestSettledOutageTimestamp = Math.max((_b = state.highestSettledOutageTimestamp) != null ? _b : 0, ts);
            continue;
          }
          const now = Date.now();
          if (!isMalfunction && adapter.lastFlowNotificationTime && now - adapter.lastFlowNotificationTime < FLOW_COOLDOWN_MS) {
            state.highestSettledOutageTimestamp = Math.max((_c = state.highestSettledOutageTimestamp) != null ? _c : 0, ts);
            (0, import_logger.writeLog)(
              "Outage registered, but notification skipped due to 60-minute cooldown spam protection.",
              "info",
              adapter
            );
            continue;
          }
          const msg = isMalfunction ? `\u{1F6A8} *Alarm: W\xE4rmepumpen-Abschaltung (St\xF6rung)!*
Die W\xE4rmepumpe hat sich wegen einer St\xF6rung abgeschaltet:

*Grund:* ${entry.beschreibung}
*Code:* ${entry.code}
*Datum:* ${entry.datum}

_Hinweis: Bitte Fehlerspeicher und W\xE4rmepumpen-Status pr\xFCfen._` : `\u26A0\uFE0F *Warnung: Durchfluss-Problem!*
Die W\xE4rmepumpe hat sich wegen geringem Durchfluss abgeschaltet:

*Grund:* ${entry.beschreibung}
*Code:* ${entry.code}
*Datum:* ${entry.datum}

_Hinweis: Die Anlage versucht meist einen Neustart. Bitte Heizkreis-Druck und Stellventile pr\xFCfen._`;
          const pending = createPendingAlarm(eventKey, ts, msg, configuredChannels, !isMalfunction);
          enqueueAlarmBounded(adapter, state, "outage", state.outageQueue, pending, (droppedTs) => {
            var _a2;
            state.highestSettledOutageTimestamp = Math.max(
              (_a2 = state.highestSettledOutageTimestamp) != null ? _a2 : 0,
              droppedTs
            );
          });
        }
      }
    }
  }
  if (state.outageQueue.length > 0) {
    const workerPromise = triggerDeliveryWorker(adapter);
    if (options.awaitDelivery !== false) {
      await workerPromise;
    }
    return;
  }
  adapter.lastKnownOutageTimestamp = computeCommittedWatermark(
    adapter.lastKnownOutageTimestamp,
    state.highestSettledOutageTimestamp,
    state.outageQueue
  );
}
async function sendUpdateNotification(adapter, message, channels) {
  const config = adapter.config;
  const state = notificationStateByAdapter.get(adapter);
  return dispatchNotification(adapter, message, {
    channels,
    category: "lwpSystem",
    allowBell: config.update_check_notification === true,
    allowTelegram: config.update_check_telegram === true,
    signal: state == null ? void 0 : state.abortController.signal
  });
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  NOTIFICATION_STATUS_STATE_ID,
  checkAndSendErrorNotifications,
  checkAndSendOutageNotifications,
  flushPendingNotifications,
  getConfiguredNotificationChannels,
  getNotificationDiagnostics,
  handleTestMessage,
  prepareNotificationShutdown,
  resetNotificationShutdownState,
  resetNotificationState,
  sendTelegramNotification,
  sendUpdateNotification
});
//# sourceMappingURL=notificationManager.js.map
