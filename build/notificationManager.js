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
const notificationStateByAdapter = /* @__PURE__ */ new WeakMap();
function getNotificationState(adapter) {
  let state = notificationStateByAdapter.get(adapter);
  if (!state) {
    state = { pendingError: null, pendingOutage: null };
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
async function dispatchNotification(adapter, message, options = {}) {
  var _a, _b;
  const config = adapter.config;
  const category = (_a = options.category) != null ? _a : "lwpError";
  const configured = getConfiguredChannels(adapter, options.allowBell, options.allowTelegram);
  const targetChannels = options.channels ? options.channels.filter((ch) => configured.includes(ch)) : configured;
  const result = {
    attempted: [],
    succeeded: [],
    succeededLabels: [],
    failed: []
  };
  if (targetChannels.includes("notification_center")) {
    result.attempted.push("notification_center");
    if (typeof adapter.registerNotification === "function") {
      try {
        await adapter.registerNotification("luxtronik2-controller", category, message);
        (0, import_logger.writeLog)("Notification sent to ioBroker notification center.", "info", adapter);
        result.succeeded.push("notification_center");
        result.succeededLabels.push("Notification Center");
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        (0, import_logger.writeLog)(`Failed to send notification to ioBroker notification center: ${msg}`, "error", adapter);
        result.failed.push({
          channel: "notification_center",
          label: "Notification Center",
          error: msg
        });
      }
    } else {
      const unavailableMsg = "ioBroker notification center unavailable";
      (0, import_logger.writeLog)(`\u{1F6A8} ${unavailableMsg}. Message: ${message}`, "warn", adapter);
      result.failed.push({
        channel: "notification_center",
        label: "Notification Center",
        error: unavailableMsg
      });
    }
  }
  const telegramInstance = getValidTelegramInstance(config.telegram_instance);
  if (targetChannels.includes("telegram") && telegramInstance) {
    result.attempted.push("telegram");
    try {
      const sendObj = { text: message };
      const receiver = (_b = config.telegram_receiver) == null ? void 0 : _b.trim();
      if (receiver) {
        if (/^-?\d+$/.test(receiver)) {
          sendObj.chatId = Number(receiver);
        } else {
          sendObj.user = receiver;
        }
      }
      adapter.sendTo(telegramInstance, "send", sendObj);
      (0, import_logger.writeLog)(`Telegram message sent to ${telegramInstance}`, "info", adapter);
      result.succeeded.push("telegram");
      result.succeededLabels.push("Telegram");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      (0, import_logger.writeLog)(`Failed to send Telegram message to ${telegramInstance}: ${msg}`, "error", adapter);
      result.failed.push({
        channel: "telegram",
        label: "Telegram",
        error: msg
      });
    }
  }
  return result;
}
async function processPendingDelivery(adapter, kind, pending, onCommit) {
  if (pending.pendingChannels.length === 0) {
    onCommit(pending.timestamp, false);
    return null;
  }
  const dispatchResult = await dispatchNotification(adapter, pending.message, {
    channels: pending.pendingChannels,
    category: "lwpError"
  });
  if (dispatchResult.attempted.length === 0) {
    onCommit(pending.timestamp, false);
    return null;
  }
  const nextAttempts = pending.attempts + 1;
  const remainingFailedChannels = dispatchResult.failed.map((f) => f.channel);
  if (remainingFailedChannels.length === 0) {
    onCommit(pending.timestamp, dispatchResult.succeeded.length > 0);
    return null;
  }
  if (nextAttempts >= MAX_DELIVERY_RETRIES) {
    const failedNames2 = dispatchResult.failed.map((f) => `${f.label}: ${f.error}`).join("; ");
    (0, import_logger.writeLog)(
      `[Notification] ${kind} alarm delivery failed after ${MAX_DELIVERY_RETRIES} attempt(s) (${failedNames2}). Giving up retries for timestamp ${pending.timestamp}.`,
      "error",
      adapter
    );
    onCommit(pending.timestamp, dispatchResult.succeeded.length > 0);
    return null;
  }
  const failedNames = dispatchResult.failed.map((f) => f.label).join(", ");
  (0, import_logger.writeLog)(
    `[Notification] ${kind} alarm delivery incomplete (${failedNames} failed, attempt ${nextAttempts}/${MAX_DELIVERY_RETRIES}). Will retry failed channel(s) on next check.`,
    "warn",
    adapter
  );
  return {
    ...pending,
    pendingChannels: remainingFailedChannels,
    attempts: nextAttempts
  };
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
    if (obj.callback) {
      if (dispatchResult.succeededLabels.length > 0 && dispatchResult.failed.length === 0) {
        adapter.sendTo(
          obj.from,
          obj.command,
          { result: `Successfully triggered: ${dispatchResult.succeededLabels.join(" & ")}` },
          obj.callback
        );
      } else if (dispatchResult.succeededLabels.length > 0) {
        const failedSummary = dispatchResult.failed.map((f) => `${f.label} (${f.error})`).join(", ");
        adapter.sendTo(
          obj.from,
          obj.command,
          {
            result: `Partially triggered: ${dispatchResult.succeededLabels.join(" & ")} \u2014 Failed: ${failedSummary}`
          },
          obj.callback
        );
      } else {
        const failedSummary = dispatchResult.failed.map((f) => `${f.label}: ${f.error}`).join("; ");
        adapter.sendTo(
          obj.from,
          obj.command,
          { error: `Failed to trigger notification: ${failedSummary || "No active channel succeeded"}` },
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
  const state = getNotificationState(adapter);
  if (newFehlerVal) {
    const newList = safeParse(newFehlerVal);
    if (newList && newList.length > 0) {
      const newestError = newList[0];
      const currentErrorTimestamp = newestError.timestamp;
      const currentErrorCode = newestError.code;
      if (currentErrorTimestamp !== void 0 && currentErrorCode !== 0) {
        if (adapter.lastKnownErrorTimestamp === void 0 || adapter.lastKnownErrorTimestamp === null) {
          adapter.lastKnownErrorTimestamp = currentErrorTimestamp;
          (0, import_logger.writeLog)(
            "Error monitoring initialized. Last known error timestamp set silently.",
            "debug",
            adapter
          );
          return;
        }
        const isNewerThanKnown = currentErrorTimestamp > adapter.lastKnownErrorTimestamp;
        const isNewerThanPending = !state.pendingError || currentErrorTimestamp > state.pendingError.timestamp;
        if (isNewerThanKnown && isNewerThanPending && (newFehlerVal !== oldFehlerVal || !state.pendingError)) {
          const msg = `\u{1F6A8} *Heat Pump Malfunction!*
An error was registered on the heat pump:

*Code:* ${currentErrorCode}
*Error:* ${newestError.beschreibung}
*Date:* ${newestError.datum}`;
          state.pendingError = {
            timestamp: currentErrorTimestamp,
            message: msg,
            pendingChannels: getConfiguredChannels(adapter),
            attempts: 0
          };
        }
      }
    }
  }
  if (!state.pendingError) {
    return;
  }
  state.pendingError = await processPendingDelivery(adapter, "error", state.pendingError, (ts) => {
    var _a;
    adapter.lastKnownErrorTimestamp = Math.max((_a = adapter.lastKnownErrorTimestamp) != null ? _a : 0, ts);
  });
}
async function checkAndSendOutageNotifications(adapter, oldOutageVal, newOutageVal) {
  const state = getNotificationState(adapter);
  if (newOutageVal) {
    const newList = safeParse(newOutageVal);
    if (newList && newList.length > 0) {
      const newestOutage = newList[0];
      const currentOutageTimestamp = newestOutage.timestamp;
      const currentOutageCode = newestOutage.code;
      if (currentOutageTimestamp !== void 0 && currentOutageTimestamp > 0) {
        if (adapter.lastKnownOutageTimestamp === void 0 || adapter.lastKnownOutageTimestamp === null) {
          adapter.lastKnownOutageTimestamp = currentOutageTimestamp;
          (0, import_logger.writeLog)(
            "Outage monitoring initialized. Last known outage timestamp set silently.",
            "debug",
            adapter
          );
          return;
        }
        const isNewerThanKnown = currentOutageTimestamp > adapter.lastKnownOutageTimestamp;
        const isNewerThanPending = !state.pendingOutage || currentOutageTimestamp > state.pendingOutage.timestamp;
        if (isNewerThanKnown && isNewerThanPending && (newOutageVal !== oldOutageVal || !state.pendingOutage)) {
          const descLower = newestOutage.beschreibung.toLowerCase();
          const isFlowIssue = currentOutageCode === 11 || currentOutageCode === 18 || descLower.includes("durchfluss") || descLower.includes("flow");
          const isMalfunction = currentOutageCode === 0 || currentOutageCode === 1 || descLower.includes("st\xF6rung") || descLower.includes("stoerung") || descLower.includes("fault");
          if (isFlowIssue || isMalfunction) {
            const now = Date.now();
            if (!isMalfunction && adapter.lastFlowNotificationTime && now - adapter.lastFlowNotificationTime < 60 * 60 * 1e3) {
              adapter.lastKnownOutageTimestamp = currentOutageTimestamp;
              (0, import_logger.writeLog)(
                "Outage registered, but notification skipped due to 60-minute cooldown spam protection.",
                "info",
                adapter
              );
            } else {
              const msg = isMalfunction ? `\u{1F6A8} *Alarm: W\xE4rmepumpen-Abschaltung (St\xF6rung)!*
Die W\xE4rmepumpe hat sich wegen einer St\xF6rung abgeschaltet:

*Grund:* ${newestOutage.beschreibung}
*Code:* ${currentOutageCode}
*Datum:* ${newestOutage.datum}

_Hinweis: Bitte Fehlerspeicher und W\xE4rmepumpen-Status pr\xFCfen._` : `\u26A0\uFE0F *Warnung: Durchfluss-Problem!*
Die W\xE4rmepumpe hat sich wegen geringem Durchfluss abgeschaltet:

*Grund:* ${newestOutage.beschreibung}
*Code:* ${currentOutageCode}
*Datum:* ${newestOutage.datum}

_Hinweis: Die Anlage versucht meist einen Neustart. Bitte Heizkreis-Druck und Stellventile pr\xFCfen._`;
              state.pendingOutage = {
                timestamp: currentOutageTimestamp,
                message: msg,
                pendingChannels: getConfiguredChannels(adapter),
                attempts: 0,
                isFlowOutage: !isMalfunction
              };
            }
          }
        }
      }
    }
  }
  if (!state.pendingOutage) {
    return;
  }
  const isFlow = state.pendingOutage.isFlowOutage === true;
  state.pendingOutage = await processPendingDelivery(adapter, "outage", state.pendingOutage, (ts, deliveredAny) => {
    var _a;
    adapter.lastKnownOutageTimestamp = Math.max((_a = adapter.lastKnownOutageTimestamp) != null ? _a : 0, ts);
    if (isFlow && deliveredAny) {
      adapter.lastFlowNotificationTime = Date.now();
    }
  });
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
