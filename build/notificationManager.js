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
  checkAndSendErrorNotifications: () => checkAndSendErrorNotifications,
  checkAndSendOutageNotifications: () => checkAndSendOutageNotifications,
  handleTestMessage: () => handleTestMessage,
  resetNotificationState: () => resetNotificationState,
  sendTelegramNotification: () => sendTelegramNotification,
  sendUpdateNotification: () => sendUpdateNotification
});
module.exports = __toCommonJS(notificationManager_exports);
var import_logger = require("./logger");
var import_stateMapping = require("./stateMapping");
const MAX_DELIVERY_RETRIES = 3;
const MAX_PENDING_QUEUE_SIZE = 20;
const FLOW_COOLDOWN_MS = 60 * 60 * 1e3;
const DEFAULT_TELEGRAM_TIMEOUT_MS = 1e4;
const notificationStateByAdapter = /* @__PURE__ */ new WeakMap();
function getNotificationState(adapter) {
  let state = notificationStateByAdapter.get(adapter);
  if (!state) {
    state = {
      errorQueue: [],
      outageQueue: [],
      highestEnqueuedErrorTimestamp: null,
      highestSettledErrorTimestamp: null,
      highestEnqueuedOutageTimestamp: null,
      highestSettledOutageTimestamp: null
    };
    notificationStateByAdapter.set(adapter, state);
  }
  return state;
}
function resetNotificationState(adapter) {
  notificationStateByAdapter.delete(adapter);
}
function safeParse(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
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
function getConfiguredChannels(adapter, allowBell, allowTelegram) {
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
    return { status: "confirmed" };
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
    return { status: "confirmed" };
  }
  return {
    status: "accepted_unconfirmed",
    error: `Unrecognized Telegram response type (${typeof response})`
  };
}
async function sendTelegramWithConfirmation(adapter, telegramInstance, sendObj) {
  const timeoutMs = getTelegramTimeoutMs(adapter);
  let timeoutHandle;
  let usedAdapterTimer = false;
  const clearTimer = () => {
    if (!timeoutHandle) {
      return;
    }
    if (usedAdapterTimer && typeof adapter.clearTimeout === "function") {
      adapter.clearTimeout(timeoutHandle);
    } else {
      global.clearTimeout(timeoutHandle);
    }
    timeoutHandle = void 0;
  };
  return new Promise((resolve) => {
    let settled = false;
    const finish = (outcome) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimer();
      resolve(outcome);
    };
    const onTimeout = () => {
      finish({
        status: "accepted_unconfirmed",
        error: `Telegram send request accepted, but no delivery confirmation received within ${timeoutMs}ms`
      });
    };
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
      timeoutHandle = global.setTimeout(onTimeout, timeoutMs);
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
  var _a, _b, _c, _d, _e, _f;
  const config = adapter.config;
  const category = (_a = options.category) != null ? _a : "lwpError";
  const configured = getConfiguredChannels(adapter, options.allowBell, options.allowTelegram);
  const targetChannels = options.channels ? options.channels.filter((ch) => configured.includes(ch)) : configured;
  const result = {
    attempted: [],
    confirmed: [],
    confirmedLabels: [],
    unconfirmed: [],
    failed: []
  };
  if (targetChannels.includes("notification_center")) {
    result.attempted.push("notification_center");
    if (typeof adapter.registerNotification === "function") {
      try {
        await adapter.registerNotification("luxtronik2-controller", category, message);
        (0, import_logger.writeLog)("Notification confirmed by ioBroker notification center.", "info", adapter);
        result.confirmed.push("notification_center");
        result.confirmedLabels.push("Notification Center");
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        (0, import_logger.writeLog)(`Failed to send notification to ioBroker notification center: ${msg}`, "error", adapter);
        result.failed.push({
          channel: "notification_center",
          label: "Notification Center",
          status: "failed",
          error: msg
        });
      }
    } else {
      const unavailableMsg = "ioBroker notification center unavailable";
      (0, import_logger.writeLog)(`\u{1F6A8} ${unavailableMsg}. Message: ${message}`, "warn", adapter);
      result.failed.push({
        channel: "notification_center",
        label: "Notification Center",
        status: "failed",
        error: unavailableMsg
      });
    }
  }
  const telegramInstance = getValidTelegramInstance(config.telegram_instance);
  if (targetChannels.includes("telegram") && telegramInstance) {
    result.attempted.push("telegram");
    const sendObj = { text: message };
    const receiver = (_b = config.telegram_receiver) == null ? void 0 : _b.trim();
    if (receiver) {
      if (/^-?\d+$/.test(receiver)) {
        sendObj.chatId = Number(receiver);
      } else {
        sendObj.user = receiver;
      }
    }
    const outcome = await sendTelegramWithConfirmation(adapter, telegramInstance, sendObj);
    if (outcome.status === "confirmed") {
      (0, import_logger.writeLog)(`Telegram delivery confirmed by ${telegramInstance}.`, "info", adapter);
      result.confirmed.push("telegram");
      result.confirmedLabels.push("Telegram");
    } else if (outcome.status === "accepted_unconfirmed") {
      (0, import_logger.writeLog)(
        `Telegram send request accepted by ${telegramInstance}, but delivery unconfirmed: ${(_c = outcome.error) != null ? _c : "no response"}`,
        "warn",
        adapter
      );
      result.unconfirmed.push({
        channel: "telegram",
        label: "Telegram",
        status: "accepted_unconfirmed",
        error: (_d = outcome.error) != null ? _d : "unconfirmed"
      });
    } else {
      (0, import_logger.writeLog)(
        `Telegram delivery failed via ${telegramInstance}: ${(_e = outcome.error) != null ? _e : "unknown error"}`,
        "error",
        adapter
      );
      result.failed.push({
        channel: "telegram",
        label: "Telegram",
        status: "failed",
        error: (_f = outcome.error) != null ? _f : "unknown error"
      });
    }
  }
  return result;
}
function createPendingAlarm(timestamp, message, configuredChannels, isFlowOutage = false) {
  const channelStatus = {};
  for (const ch of configuredChannels) {
    channelStatus[ch] = "pending";
  }
  return {
    timestamp,
    message,
    channelStatus,
    confirmedChannels: [],
    attempts: 0,
    isFlowOutage
  };
}
function enqueueAlarmBounded(adapter, kind, queue, entry, onDroppedOverflow) {
  if (queue.some((item) => item.timestamp === entry.timestamp)) {
    return;
  }
  while (queue.length >= MAX_PENDING_QUEUE_SIZE) {
    const dropped = queue.shift();
    if (dropped) {
      (0, import_logger.writeLog)(
        `[Notification] ${kind} delivery queue reached limit (${MAX_PENDING_QUEUE_SIZE}). Dropping oldest pending alarm (timestamp ${dropped.timestamp}).`,
        "warn",
        adapter
      );
      onDroppedOverflow(dropped.timestamp);
    }
  }
  queue.push(entry);
}
async function processAlarmQueue(adapter, kind, queue, hooks) {
  const remaining = [];
  const configuredNow = getConfiguredChannels(adapter);
  for (const item of queue) {
    if (kind === "outage" && item.isFlowOutage === true && item.confirmedChannels.length === 0 && adapter.lastFlowNotificationTime && Date.now() - adapter.lastFlowNotificationTime < FLOW_COOLDOWN_MS) {
      (0, import_logger.writeLog)(
        `[Notification] Suppressing queued flow outage (timestamp ${item.timestamp}) due to active 60-minute cooldown.`,
        "info",
        adapter
      );
      hooks.onSettled(item);
      continue;
    }
    const channelsToTry = configuredNow.filter(
      (ch) => item.channelStatus[ch] !== "confirmed" && ch in item.channelStatus
    );
    if (channelsToTry.length === 0) {
      hooks.onSettled(item);
      continue;
    }
    const dispatchResult = await dispatchNotification(adapter, item.message, {
      channels: channelsToTry,
      category: "lwpError"
    });
    for (const ch of dispatchResult.confirmed) {
      item.channelStatus[ch] = "confirmed";
      if (!item.confirmedChannels.includes(ch)) {
        item.confirmedChannels.push(ch);
      }
    }
    for (const issue of [...dispatchResult.unconfirmed, ...dispatchResult.failed]) {
      item.channelStatus[issue.channel] = issue.status;
    }
    if (dispatchResult.confirmed.length > 0 && hooks.onFirstConfirmedDelivery) {
      hooks.onFirstConfirmedDelivery(item);
    }
    const outstandingIssues = [...dispatchResult.unconfirmed, ...dispatchResult.failed];
    if (outstandingIssues.length === 0) {
      hooks.onSettled(item);
      continue;
    }
    item.attempts += 1;
    if (item.attempts >= MAX_DELIVERY_RETRIES) {
      const failedSummary = outstandingIssues.map((f) => `${f.label} (${f.status}): ${f.error}`).join("; ");
      (0, import_logger.writeLog)(
        `[Notification] ${kind} alarm (timestamp ${item.timestamp}) incomplete after ${MAX_DELIVERY_RETRIES} attempt(s) (${failedSummary}). Giving up remaining retries.`,
        "error",
        adapter
      );
      hooks.onSettled(item);
      continue;
    }
    const failedNames = outstandingIssues.map((f) => `${f.label} (${f.status})`).join(", ");
    (0, import_logger.writeLog)(
      `[Notification] ${kind} alarm (timestamp ${item.timestamp}) incomplete (${failedNames}, attempt ${item.attempts}/${MAX_DELIVERY_RETRIES}). Keeping in queue for retry.`,
      "warn",
      adapter
    );
    remaining.push(item);
  }
  return remaining;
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
function sendTelegramNotification(adapter, message) {
  void dispatchNotification(adapter, message).catch((err) => {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`Failed to dispatch notification: ${msg}`, "error", adapter);
  });
}
async function handleTestMessage(adapter, obj) {
  try {
    (0, import_logger.writeLog)("Test button triggered!", "info", adapter);
    const configured = getConfiguredChannels(adapter);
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
    const dispatchResult = await dispatchNotification(adapter, msg);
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
        const issueSummary = issues.map((f) => `${f.label} (${f.status}): ${f.error}`).join("; ");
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
async function checkAndSendErrorNotifications(adapter, oldFehlerVal, newFehlerVal) {
  var _a, _b;
  const state = getNotificationState(adapter);
  const configuredChannels = getConfiguredChannels(adapter);
  if (newFehlerVal) {
    const newList = safeParse(newFehlerVal);
    if (newList && newList.length > 0) {
      const newestError = newList[0];
      if (adapter.lastKnownErrorTimestamp === void 0 || adapter.lastKnownErrorTimestamp === null) {
        if (newestError.timestamp !== void 0 && newestError.code !== 0) {
          adapter.lastKnownErrorTimestamp = newestError.timestamp;
          state.highestEnqueuedErrorTimestamp = newestError.timestamp;
          state.highestSettledErrorTimestamp = newestError.timestamp;
          (0, import_logger.writeLog)(
            "Error monitoring initialized. Last known error timestamp set silently.",
            "debug",
            adapter
          );
        }
        return;
      }
      const highWatermark = Math.max(adapter.lastKnownErrorTimestamp, (_a = state.highestEnqueuedErrorTimestamp) != null ? _a : 0);
      const shouldScanNew = newFehlerVal !== oldFehlerVal || state.highestEnqueuedErrorTimestamp === null;
      if (shouldScanNew) {
        const newEntries = newList.filter(
          (entry) => Boolean(entry) && typeof entry.timestamp === "number" && Number.isFinite(entry.timestamp) && entry.timestamp > highWatermark && entry.code !== 0
        ).sort((a, b) => a.timestamp - b.timestamp);
        for (const entry of newEntries) {
          const ts = entry.timestamp;
          const msg = `\u{1F6A8} *Heat Pump Malfunction!*
An error was registered on the heat pump:

*Code:* ${entry.code}
*Error:* ${entry.beschreibung}
*Date:* ${entry.datum}`;
          const pending = createPendingAlarm(ts, msg, configuredChannels, false);
          enqueueAlarmBounded(adapter, "error", state.errorQueue, pending, (droppedTs) => {
            var _a2;
            state.highestSettledErrorTimestamp = Math.max(
              (_a2 = state.highestSettledErrorTimestamp) != null ? _a2 : 0,
              droppedTs
            );
          });
          state.highestEnqueuedErrorTimestamp = Math.max((_b = state.highestEnqueuedErrorTimestamp) != null ? _b : 0, ts);
        }
      }
    }
  }
  if (state.errorQueue.length === 0) {
    return;
  }
  state.errorQueue = await processAlarmQueue(adapter, "error", state.errorQueue, {
    onSettled: (item) => {
      var _a2;
      state.highestSettledErrorTimestamp = Math.max((_a2 = state.highestSettledErrorTimestamp) != null ? _a2 : 0, item.timestamp);
    }
  });
  adapter.lastKnownErrorTimestamp = computeCommittedWatermark(
    adapter.lastKnownErrorTimestamp,
    state.highestSettledErrorTimestamp,
    state.errorQueue
  );
}
async function checkAndSendOutageNotifications(adapter, oldOutageVal, newOutageVal) {
  var _a, _b, _c, _d;
  const state = getNotificationState(adapter);
  const configuredChannels = getConfiguredChannels(adapter);
  if (newOutageVal) {
    const newList = safeParse(newOutageVal);
    if (newList && newList.length > 0) {
      const newestOutage = newList[0];
      if (adapter.lastKnownOutageTimestamp === void 0 || adapter.lastKnownOutageTimestamp === null) {
        if (newestOutage.timestamp !== void 0 && newestOutage.timestamp > 0) {
          adapter.lastKnownOutageTimestamp = newestOutage.timestamp;
          state.highestEnqueuedOutageTimestamp = newestOutage.timestamp;
          state.highestSettledOutageTimestamp = newestOutage.timestamp;
          (0, import_logger.writeLog)(
            "Outage monitoring initialized. Last known outage timestamp set silently.",
            "debug",
            adapter
          );
        }
        return;
      }
      const highWatermark = Math.max(adapter.lastKnownOutageTimestamp, (_a = state.highestEnqueuedOutageTimestamp) != null ? _a : 0);
      const shouldScanNew = newOutageVal !== oldOutageVal || state.highestEnqueuedOutageTimestamp === null;
      if (shouldScanNew) {
        const newEntries = newList.filter(
          (entry) => Boolean(entry) && typeof entry.timestamp === "number" && Number.isFinite(entry.timestamp) && entry.timestamp > highWatermark
        ).sort((a, b) => a.timestamp - b.timestamp);
        for (const entry of newEntries) {
          const ts = entry.timestamp;
          state.highestEnqueuedOutageTimestamp = Math.max((_b = state.highestEnqueuedOutageTimestamp) != null ? _b : 0, ts);
          const descLower = (entry.beschreibung || "").toLowerCase();
          const isFlowIssue = entry.code === 11 || entry.code === 18 || descLower.includes("durchfluss") || descLower.includes("flow");
          const isMalfunction = entry.code === 0 || entry.code === 1 || descLower.includes("st\xF6rung") || descLower.includes("stoerung") || descLower.includes("fault");
          if (!isFlowIssue && !isMalfunction) {
            state.highestSettledOutageTimestamp = Math.max((_c = state.highestSettledOutageTimestamp) != null ? _c : 0, ts);
            continue;
          }
          const now = Date.now();
          if (!isMalfunction && adapter.lastFlowNotificationTime && now - adapter.lastFlowNotificationTime < FLOW_COOLDOWN_MS) {
            state.highestSettledOutageTimestamp = Math.max((_d = state.highestSettledOutageTimestamp) != null ? _d : 0, ts);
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
          const pending = createPendingAlarm(ts, msg, configuredChannels, !isMalfunction);
          enqueueAlarmBounded(adapter, "outage", state.outageQueue, pending, (droppedTs) => {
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
    state.outageQueue = await processAlarmQueue(adapter, "outage", state.outageQueue, {
      onFirstConfirmedDelivery: (item) => {
        if (item.isFlowOutage === true) {
          adapter.lastFlowNotificationTime = Date.now();
        }
      },
      onSettled: (item) => {
        var _a2;
        state.highestSettledOutageTimestamp = Math.max(
          (_a2 = state.highestSettledOutageTimestamp) != null ? _a2 : 0,
          item.timestamp
        );
      }
    });
  }
  adapter.lastKnownOutageTimestamp = computeCommittedWatermark(
    adapter.lastKnownOutageTimestamp,
    state.highestSettledOutageTimestamp,
    state.outageQueue
  );
}
async function sendUpdateNotification(adapter, message) {
  const config = adapter.config;
  await dispatchNotification(adapter, message, {
    category: "lwpSystem",
    allowBell: config.update_check_notification === true,
    allowTelegram: config.update_check_telegram === true
  });
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  checkAndSendErrorNotifications,
  checkAndSendOutageNotifications,
  handleTestMessage,
  resetNotificationState,
  sendTelegramNotification,
  sendUpdateNotification
});
//# sourceMappingURL=notificationManager.js.map
