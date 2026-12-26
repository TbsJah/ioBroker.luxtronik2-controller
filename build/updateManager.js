"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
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
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
var updateManager_exports = {};
__export(updateManager_exports, {
  UPDATE_STATUS_STATE_ID: () => UPDATE_STATUS_STATE_ID,
  abortActiveUpdateChecks: () => abortActiveUpdateChecks,
  checkFirmwareUpdate: () => checkFirmwareUpdate,
  getLastFirmwareCheckReport: () => getLastFirmwareCheckReport,
  resetUpdateShutdownState: () => resetUpdateShutdownState
});
module.exports = __toCommonJS(updateManager_exports);
var https = __toESM(require("node:https"));
var import_logger = require("./logger");
var import_notificationManager = require("./notificationManager");
var import_stateMapping = require("./stateMapping");
const DOWNLOAD_PORTAL_URL = "https://www.heatpump24.com/software/fetchSoftware.php?softwareID=";
const CHANGELOG_URL = "https://www.heatpump24.com/software/fetchSoftware.php?changeLog=";
const LAST_NOTIFIED_VERSION_ID = "hidden.update_manager.last_notified_version";
const LAST_NOTIFIED_CHANNELS_ID = "hidden.update_manager.last_notified_channels";
const MAX_RESPONSE_BODY_BYTES = 512 * 1024;
const MIN_TIMEOUT_MS = 5e3;
const MAX_TIMEOUT_MS = 3e5;
const DEFAULT_CHANNEL_DISPATCH_TIMEOUT_MS = 15e3;
const UPDATE_STATUS_STATE_ID = "Information.12_SystemInfo.firmware_check_status_json";
const ensuredUpdateStorage = /* @__PURE__ */ new WeakSet();
const activeCheckByAdapter = /* @__PURE__ */ new WeakMap();
const activeAbortControllers = /* @__PURE__ */ new WeakMap();
const shuttingDownAdapters = /* @__PURE__ */ new WeakSet();
const lastReportByAdapter = /* @__PURE__ */ new WeakMap();
function createEmptyDeliveryStatus() {
  return {
    configuredChannels: [],
    confirmedChannels: [],
    pendingChannels: [],
    failedChannels: [],
    allConfirmed: true
  };
}
function trackAbortController(adapter, controller) {
  let set = activeAbortControllers.get(adapter);
  if (!set) {
    set = /* @__PURE__ */ new Set();
    activeAbortControllers.set(adapter, set);
  }
  set.add(controller);
  return () => {
    set?.delete(controller);
  };
}
function abortActiveUpdateChecks(adapter) {
  shuttingDownAdapters.add(adapter);
  const controllers = activeAbortControllers.get(adapter);
  if (!controllers || controllers.size === 0) {
    return;
  }
  for (const controller of controllers) {
    try {
      controller.abort(new Error("Firmware update check aborted due to adapter shutdown."));
    } catch {
    }
  }
  controllers.clear();
  (0, import_logger.writeLog)("[Update] Aborted active firmware update check(s) due to shutdown.", "debug", adapter);
}
function resetUpdateShutdownState(adapter) {
  shuttingDownAdapters.delete(adapter);
}
function getLastFirmwareCheckReport(adapter) {
  const report = lastReportByAdapter.get(adapter);
  if (!report) {
    return null;
  }
  return {
    ...report,
    delivery: {
      configuredChannels: [...report.delivery.configuredChannels],
      confirmedChannels: [...report.delivery.confirmedChannels],
      pendingChannels: [...report.delivery.pendingChannels],
      failedChannels: report.delivery.failedChannels.map((f) => ({ ...f })),
      allConfirmed: report.delivery.allConfirmed
    }
  };
}
async function publishFirmwareCheckReport(adapter, report, skipStateWrite = false) {
  lastReportByAdapter.set(adapter, report);
  if (skipStateWrite || shuttingDownAdapters.has(adapter) || typeof adapter.setStateAsync !== "function") {
    return;
  }
  try {
    if (typeof adapter.setObjectNotExistsAsync === "function") {
      await adapter.setObjectNotExistsAsync(UPDATE_STATUS_STATE_ID, {
        type: "state",
        common: {
          name: { en: "Firmware update check status (JSON)", de: "Firmware-Update-Pr\xFCfstatus (JSON)" },
          type: "string",
          role: "json",
          read: true,
          write: false
        },
        native: {}
      });
    }
    await adapter.setStateAsync(UPDATE_STATUS_STATE_ID, {
      val: JSON.stringify(report),
      ack: true
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`[Update] Could not publish firmware check diagnostics state: ${msg}`, "debug", adapter);
  }
}
async function ensureNotifiedVersionState(adapter) {
  if (ensuredUpdateStorage.has(adapter)) {
    return;
  }
  await adapter.setObjectNotExistsAsync("hidden", {
    type: "folder",
    common: { name: "Hidden System Data" },
    native: {}
  });
  await adapter.setObjectNotExistsAsync("hidden.update_manager", {
    type: "folder",
    common: { name: "Firmware Update Manager State" },
    native: {}
  });
  await adapter.setObjectNotExistsAsync(LAST_NOTIFIED_VERSION_ID, {
    type: "state",
    common: {
      name: "Last fully notified firmware version",
      type: "string",
      role: "text",
      read: true,
      write: false
    },
    native: {}
  });
  await adapter.setObjectNotExistsAsync(LAST_NOTIFIED_CHANNELS_ID, {
    type: "state",
    common: {
      name: "Confirmed notification channels per firmware version",
      type: "string",
      role: "json",
      read: true,
      write: false
    },
    native: {}
  });
  ensuredUpdateStorage.add(adapter);
}
function parseNotifiedChannelsRecord(rawVal) {
  if (rawVal === null || rawVal === void 0) {
    return { status: "empty", record: null };
  }
  if (typeof rawVal !== "string") {
    return { status: "corrupted", record: null };
  }
  const trimmed = rawVal.trim();
  if (trimmed === "") {
    return { status: "empty", record: null };
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { status: "corrupted", record: null };
    }
    const rec = parsed;
    if (typeof rec.version !== "string" || rec.version.trim() === "" || !Array.isArray(rec.channels)) {
      return { status: "corrupted", record: null };
    }
    const validChannels = rec.channels.filter(
      (ch) => ch === "notification_center" || ch === "telegram"
    );
    return {
      status: "valid",
      record: {
        version: rec.version.trim(),
        channels: [...new Set(validChannels)]
      }
    };
  } catch {
    return { status: "corrupted", record: null };
  }
}
function getFirmwareDownloadId(installedVersion) {
  if (!installedVersion) {
    return null;
  }
  if (installedVersion.startsWith("V1.")) {
    return 0;
  }
  if (installedVersion.startsWith("V2.")) {
    return 1;
  }
  if (installedVersion.startsWith("V3.")) {
    return 2;
  }
  if (installedVersion.startsWith("V4.")) {
    return 3;
  }
  if (installedVersion.startsWith("F1.")) {
    return 4;
  }
  if (installedVersion.startsWith("WWB1.")) {
    return 5;
  }
  if (installedVersion.startsWith("smo")) {
    return 6;
  }
  return null;
}
function isVersionNewer(availableVersion, currentVersion) {
  const parseParts = (v) => (v.match(/\d+(?:\.\d+)*/)?.[0] ?? "").split(".").filter(Boolean).map(Number);
  const v1Parts = parseParts(availableVersion);
  const v2Parts = parseParts(currentVersion);
  if (v1Parts.length === 0 || v2Parts.length === 0) {
    return false;
  }
  for (let i = 0; i < Math.max(v1Parts.length, v2Parts.length); i++) {
    const part1 = Number.isFinite(v1Parts[i]) ? v1Parts[i] : 0;
    const part2 = Number.isFinite(v2Parts[i]) ? v2Parts[i] : 0;
    if (part1 > part2) {
      return true;
    }
    if (part1 < part2) {
      return false;
    }
  }
  return false;
}
function extractFilenameAndVersion(rawDisposition) {
  const header = Array.isArray(rawDisposition) ? rawDisposition.join("; ") : rawDisposition || "";
  if (!header) {
    return { filename: null, availableVersion: null };
  }
  let filename = null;
  const extMatch = header.match(/filename\*\s*=\s*(?:UTF-8''|utf-8'')?"?([^";\r\n]+)"?/i);
  if (extMatch && extMatch[1]) {
    const rawExt = extMatch[1].replace(/"/g, "").trim();
    try {
      filename = decodeURIComponent(rawExt);
    } catch {
      filename = rawExt;
    }
  }
  if (!filename) {
    const stdMatch = header.match(/filename\s*=\s*"?([^";\r\n]+)"?/i);
    if (stdMatch && stdMatch[1]) {
      filename = stdMatch[1].replace(/"/g, "").trim();
    }
  }
  if (!filename) {
    return { filename: null, availableVersion: null };
  }
  const baseName = filename.split(/[\\/]/).pop() ?? filename;
  const versionMatch = baseName.match(/(?:[BVF]|WWB|smo)\d+\.\d+(?:\.\d+)?(?:-\d+)?/i);
  const availableVersion = versionMatch ? versionMatch[0].split("-")[0] : null;
  return {
    filename: baseName,
    availableVersion
  };
}
function fetchUrl(url, abortAfterHeaders = false, timeoutMs = 12e4, signal) {
  if (signal?.aborted) {
    return Promise.reject(new Error("HTTP request aborted before start."));
  }
  return new Promise((resolve, reject) => {
    const safeTimeoutMs = Number.isFinite(timeoutMs) ? Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.round(timeoutMs))) : 12e4;
    const options = {
      method: "GET",
      rejectUnauthorized: true,
      timeout: safeTimeoutMs,
      headers: {
        "User-Agent": "ioBroker.luxtronik2-controller",
        Accept: "*/*"
      }
    };
    let settled = false;
    let intentionalAbort = false;
    let activeResponse = null;
    let onSignalAbort = null;
    const cleanupSignal = () => {
      if (signal && onSignalAbort) {
        signal.removeEventListener("abort", onSignalAbort);
        onSignalAbort = null;
      }
    };
    const finishResolve = (headers, data) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanupSignal();
      resolve({ headers, data });
    };
    const finishReject = (err) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanupSignal();
      reject(err);
    };
    const req = https.request(url, options, (res) => {
      activeResponse = res;
      const statusCode = res.statusCode ?? 0;
      if (statusCode < 200 || statusCode >= 300) {
        res.resume();
        intentionalAbort = true;
        req.destroy();
        finishReject(new Error(`HTTP request failed with status ${statusCode} for ${url}`));
        return;
      }
      if (abortAfterHeaders) {
        intentionalAbort = true;
        finishResolve(res.headers, "");
        res.destroy();
        req.destroy();
        return;
      }
      const chunks = [];
      let totalBytes = 0;
      let completed = false;
      res.on("data", (chunk) => {
        if (signal?.aborted) {
          return;
        }
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8");
        totalBytes += buf.length;
        if (totalBytes > MAX_RESPONSE_BODY_BYTES) {
          intentionalAbort = true;
          res.destroy();
          req.destroy();
          finishReject(
            new Error(`Response body exceeded maximum limit of ${MAX_RESPONSE_BODY_BYTES} bytes.`)
          );
          return;
        }
        chunks.push(buf);
      });
      res.on("end", () => {
        completed = true;
        const body = Buffer.concat(chunks, totalBytes).toString("utf8");
        finishResolve(res.headers, body);
      });
      res.on("aborted", () => {
        if (!completed && !intentionalAbort) {
          finishReject(new Error("HTTP response was aborted before completion."));
        }
      });
      res.on("error", (err) => {
        if (!intentionalAbort) {
          finishReject(err instanceof Error ? err : new Error(String(err)));
        }
      });
      res.on("close", () => {
        if (!completed && !intentionalAbort) {
          finishReject(new Error("HTTP response closed prematurely before end of body."));
        }
      });
    });
    onSignalAbort = () => {
      intentionalAbort = true;
      const abortErr = new Error("HTTP request aborted due to adapter shutdown.");
      if (activeResponse) {
        activeResponse.destroy();
      }
      req.destroy(abortErr);
      finishReject(abortErr);
    };
    if (signal) {
      signal.addEventListener("abort", onSignalAbort, { once: true });
    }
    req.on("error", (err) => {
      if (!intentionalAbort) {
        finishReject(err instanceof Error ? err : new Error(String(err)));
      }
    });
    req.on("timeout", () => {
      intentionalAbort = true;
      const timeoutErr = new Error(`HTTP request timed out after ${safeTimeoutMs} ms.`);
      req.destroy(timeoutErr);
      finishReject(timeoutErr);
    });
    req.end();
  });
}
async function dispatchSingleChannelWithDeadline(adapter, channel, message, timeoutMs, signal) {
  if (signal.aborted) {
    return {
      confirmed: [],
      unconfirmed: [
        { channel, label: channel, status: "accepted_unconfirmed", error: "Aborted due to shutdown" }
      ],
      failed: []
    };
  }
  const abortSignalWithTimeout = AbortSignal;
  return await new Promise((resolve) => {
    let settled = false;
    let timer;
    let fallbackTimeoutSignal = null;
    let onFallbackTimeout = null;
    let onAbort = null;
    const finish = (result) => {
      if (settled) {
        return;
      }
      settled = true;
      if (timer !== void 0 && typeof adapter.clearTimeout === "function") {
        try {
          adapter.clearTimeout(timer);
        } catch {
        }
        timer = void 0;
      }
      if (fallbackTimeoutSignal !== null && onFallbackTimeout !== null) {
        fallbackTimeoutSignal.removeEventListener("abort", onFallbackTimeout);
        fallbackTimeoutSignal = null;
        onFallbackTimeout = null;
      }
      if (onAbort !== null) {
        signal.removeEventListener("abort", onAbort);
        onAbort = null;
      }
      resolve(result);
    };
    const onTimeout = () => {
      finish({
        confirmed: [],
        unconfirmed: [
          {
            channel,
            label: channel,
            status: "accepted_unconfirmed",
            error: `Channel dispatch timed out after ${timeoutMs} ms`
          }
        ],
        failed: []
      });
    };
    onAbort = () => {
      finish({
        confirmed: [],
        unconfirmed: [
          { channel, label: channel, status: "accepted_unconfirmed", error: "Aborted due to shutdown" }
        ],
        failed: []
      });
    };
    signal.addEventListener("abort", onAbort, { once: true });
    if (typeof adapter.setTimeout === "function") {
      timer = adapter.setTimeout(onTimeout, timeoutMs);
    }
    if (timer === void 0 && typeof abortSignalWithTimeout.timeout === "function") {
      fallbackTimeoutSignal = abortSignalWithTimeout.timeout(timeoutMs);
      onFallbackTimeout = onTimeout;
      fallbackTimeoutSignal.addEventListener("abort", onFallbackTimeout, { once: true });
    }
    Promise.resolve((0, import_notificationManager.sendUpdateNotification)(adapter, message, [channel])).then(
      (res) => finish(res),
      (err) => {
        const msg = err instanceof Error ? err.message : String(err);
        finish({
          confirmed: [],
          unconfirmed: [],
          failed: [{ channel, label: channel, status: "failed", error: msg }]
        });
      }
    );
  });
}
function safeFromCodePoint(cp, fallback) {
  return Number.isInteger(cp) && cp >= 0 && cp <= 1114111 ? String.fromCodePoint(cp) : fallback;
}
function sanitizeChangelogText(raw) {
  if (!raw) {
    return "";
  }
  const namedEntities = {
    "&nbsp;": " ",
    "&amp;": "&",
    "&lt;": "<",
    "&gt;": ">",
    "&quot;": '"',
    "&#39;": "'",
    "&apos;": "'",
    "&auml;": "\xE4",
    "&ouml;": "\xF6",
    "&uuml;": "\xFC",
    "&Auml;": "\xC4",
    "&Ouml;": "\xD6",
    "&Uuml;": "\xDC",
    "&szlig;": "\xDF"
  };
  let text = raw.replace(/\r\n?/g, "\n").replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|h[1-6]|tr)>/gi, "\n").replace(/<li[^>]*>/gi, "- ").replace(/<\/li>/gi, "\n");
  let previous;
  do {
    previous = text;
    text = text.replace(/<[^>]*>/g, "");
  } while (text !== previous);
  return text.replace(/&#(\d+);/g, (match, dec) => safeFromCodePoint(Number(dec), match)).replace(/&#x([0-9a-f]+);/gi, (match, hex) => safeFromCodePoint(parseInt(hex, 16), match)).replace(/&[a-z0-9#]+;/gi, (match) => namedEntities[match] ?? namedEntities[match.toLowerCase()] ?? match).split("\n").map((line) => line.trimEnd()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
async function executeFirmwareUpdateCheck(adapter, manualTrigger) {
  const config = adapter.config;
  const parsedTimeoutSec = config.update_check_timeout ? Number(config.update_check_timeout) : 120;
  const timeoutMs = Number.isFinite(parsedTimeoutSec) ? parsedTimeoutSec * 1e3 : 12e4;
  const rawDispatchTimeoutSec = config.update_dispatch_timeout_sec ? Number(config.update_dispatch_timeout_sec) : 15;
  const dispatchTimeoutMs = Number.isFinite(rawDispatchTimeoutSec) && rawDispatchTimeoutSec > 0 ? Math.min(6e4, Math.max(2e3, Math.round(rawDispatchTimeoutSec * 1e3))) : DEFAULT_CHANNEL_DISPATCH_TIMEOUT_MS;
  const shutdownController = new AbortController();
  const untrackController = trackAbortController(adapter, shutdownController);
  let installedVersion = null;
  let availableVersion = null;
  let downloadId = null;
  let filename = null;
  let changelogLoaded = false;
  const delivery = createEmptyDeliveryStatus();
  try {
    if (shuttingDownAdapters.has(adapter)) {
      const abortReport = {
        checkedAt: Date.now(),
        status: "aborted",
        manualTrigger,
        installedVersion,
        availableVersion,
        updateAvailable: false,
        downloadId,
        filename,
        changelogLoaded,
        delivery,
        lastError: "Aborted due to adapter shutdown."
      };
      await publishFirmwareCheckReport(adapter, abortReport, true);
      return abortReport;
    }
    const firmwareState = await adapter.getStateAsync((0, import_stateMapping.getDpPath)("firmware"));
    installedVersion = firmwareState && typeof firmwareState.val === "string" && firmwareState.val.trim() !== "" ? firmwareState.val.trim() : null;
    if (!installedVersion) {
      const msg = "Aktuelle Firmware-Version ist noch nicht bekannt.";
      (0, import_logger.writeLog)(`Update-Pr\xFCfung abgebrochen: ${msg}`, "debug", adapter);
      const report = {
        checkedAt: Date.now(),
        status: "error",
        manualTrigger,
        installedVersion: null,
        availableVersion: null,
        updateAvailable: false,
        downloadId: null,
        filename: null,
        changelogLoaded: false,
        delivery,
        lastError: msg
      };
      await publishFirmwareCheckReport(adapter, report);
      return report;
    }
    downloadId = getFirmwareDownloadId(installedVersion);
    if (downloadId === null) {
      const msg = `Unbekannter Firmware-Typ (${installedVersion}).`;
      (0, import_logger.writeLog)(`Update-Pr\xFCfung abgebrochen: ${msg}`, "debug", adapter);
      const report = {
        checkedAt: Date.now(),
        status: "error",
        manualTrigger,
        installedVersion,
        availableVersion: null,
        updateAvailable: false,
        downloadId: null,
        filename: null,
        changelogLoaded: false,
        delivery,
        lastError: msg
      };
      await publishFirmwareCheckReport(adapter, report);
      return report;
    }
    const response = await fetchUrl(
      `${DOWNLOAD_PORTAL_URL}${downloadId}`,
      true,
      timeoutMs,
      shutdownController.signal
    );
    const extracted = extractFilenameAndVersion(response.headers["content-disposition"]);
    filename = extracted.filename;
    availableVersion = extracted.availableVersion;
    if (!filename || !availableVersion) {
      const msg = !filename ? "Konnte keinen Dateinamen im Download-Portal finden." : `Konnte keine g\xFCltige Versionsnummer aus Dateiname '${filename}' extrahieren.`;
      (0, import_logger.writeLog)(`Update-Pr\xFCfung: ${msg}`, "debug", adapter);
      const report = {
        checkedAt: Date.now(),
        status: "error",
        manualTrigger,
        installedVersion,
        availableVersion: null,
        updateAvailable: false,
        downloadId,
        filename,
        changelogLoaded: false,
        delivery,
        lastError: msg
      };
      await publishFirmwareCheckReport(adapter, report);
      return report;
    }
    if (shuttingDownAdapters.has(adapter) || shutdownController.signal.aborted) {
      const abortReport = {
        checkedAt: Date.now(),
        status: "aborted",
        manualTrigger,
        installedVersion,
        availableVersion,
        updateAvailable: false,
        downloadId,
        filename,
        changelogLoaded,
        delivery,
        lastError: "Aborted due to adapter shutdown."
      };
      await publishFirmwareCheckReport(adapter, abortReport, true);
      return abortReport;
    }
    const availableDp = (0, import_stateMapping.getDpPath)("firmware_available");
    const updateStateDp = (0, import_stateMapping.getDpPath)("firmware_update_available");
    const changelogDp = (0, import_stateMapping.getDpPath)("firmware_changelog");
    await ensureNotifiedVersionState(adapter);
    const [oldAvailableState, oldUpdateState, lastNotifiedState, lastChannelsState] = await Promise.all([
      adapter.getStateAsync(availableDp),
      adapter.getStateAsync(updateStateDp),
      adapter.getStateAsync(LAST_NOTIFIED_VERSION_ID),
      adapter.getStateAsync(LAST_NOTIFIED_CHANNELS_ID)
    ]);
    const oldAvailableVersion = oldAvailableState && typeof oldAvailableState.val === "string" ? oldAvailableState.val.trim() : "";
    const lastNotifiedVersion = lastNotifiedState && typeof lastNotifiedState.val === "string" ? lastNotifiedState.val.trim() : "";
    const parsedTracker = parseNotifiedChannelsRecord(lastChannelsState?.val);
    if (parsedTracker.status === "corrupted") {
      (0, import_logger.writeLog)(
        "[Update] Persisted notification channel tracker is corrupted; treating active channels as unconfirmed until verified.",
        "warn",
        adapter
      );
    }
    const channelRecord = parsedTracker.record;
    await adapter.setStateChangedAsync(availableDp, { val: availableVersion, ack: true });
    const isNewer = isVersionNewer(availableVersion, installedVersion);
    await adapter.setStateChangedAsync(updateStateDp, { val: isNewer, ack: true });
    if (!isNewer) {
      if (changelogDp) {
        await adapter.setStateChangedAsync(changelogDp, { val: "", ack: true });
      }
      (0, import_logger.writeLog)(`Firmware ist auf dem neuesten Stand (${installedVersion}).`, "debug", adapter);
      const upToDateReport = {
        checkedAt: Date.now(),
        status: "up_to_date",
        manualTrigger,
        installedVersion,
        availableVersion,
        updateAvailable: false,
        downloadId,
        filename,
        changelogLoaded: false,
        delivery,
        lastError: null
      };
      await publishFirmwareCheckReport(adapter, upToDateReport);
      return upToDateReport;
    }
    let cleanChangelog = "Kein Changelog verf\xFCgbar.";
    try {
      const clResponse = await fetchUrl(
        `${CHANGELOG_URL}${downloadId}`,
        false,
        timeoutMs,
        shutdownController.signal
      );
      const sanitizedChangelog = sanitizeChangelogText(clResponse.data);
      if (sanitizedChangelog !== "") {
        cleanChangelog = sanitizedChangelog;
        changelogLoaded = true;
        if (changelogDp) {
          await adapter.setStateChangedAsync(changelogDp, {
            val: cleanChangelog,
            ack: true
          });
        }
      }
    } catch (clErr) {
      if (shuttingDownAdapters.has(adapter) || shutdownController.signal.aborted) {
        throw clErr;
      }
      const clMsg = clErr instanceof Error ? clErr.message : String(clErr);
      (0, import_logger.writeLog)(`Update-Pr\xFCfung: Changelog konnte nicht geladen werden (${clMsg}).`, "warn", adapter);
    }
    (0, import_logger.writeLog)(
      `Neues Firmware-Update verf\xFCgbar: ${availableVersion} (Aktuell: ${installedVersion})`,
      "info",
      adapter
    );
    const configuredChannels = (0, import_notificationManager.getConfiguredNotificationChannels)(
      adapter,
      config.update_check_notification === true,
      config.update_check_telegram === true
    );
    delivery.configuredChannels = [...configuredChannels];
    if (configuredChannels.length === 0) {
      (0, import_logger.writeLog)(
        `Keine Benachrichtigungskan\xE4le f\xFCr Firmware-Updates aktiviert (${availableVersion}).`,
        "debug",
        adapter
      );
      if (parsedTracker.status !== "valid" || !channelRecord || channelRecord.version !== availableVersion) {
        await adapter.setState(LAST_NOTIFIED_CHANNELS_ID, {
          val: JSON.stringify({
            version: availableVersion,
            channels: []
          }),
          ack: true
        });
      }
      delivery.confirmedChannels = channelRecord && channelRecord.version === availableVersion ? [...channelRecord.channels] : [];
      delivery.allConfirmed = true;
      const noChannelReport = {
        checkedAt: Date.now(),
        status: "update_available",
        manualTrigger,
        installedVersion,
        availableVersion,
        updateAvailable: true,
        downloadId,
        filename,
        changelogLoaded,
        delivery,
        lastError: null
      };
      await publishFirmwareCheckReport(adapter, noChannelReport);
      return noChannelReport;
    }
    const confirmedChannels = /* @__PURE__ */ new Set();
    const hasCurrentChannelRecord = parsedTracker.status === "valid" && channelRecord !== null && channelRecord.version === availableVersion;
    if (hasCurrentChannelRecord) {
      for (const ch of channelRecord.channels) {
        confirmedChannels.add(ch);
      }
    } else if (parsedTracker.status === "empty" && (lastNotifiedVersion === availableVersion || lastNotifiedVersion === "" && oldUpdateState?.val === true && oldAvailableVersion === availableVersion)) {
      for (const ch of configuredChannels) {
        confirmedChannels.add(ch);
      }
    }
    const pendingChannels = configuredChannels.filter((ch) => !confirmedChannels.has(ch));
    if (pendingChannels.length === 0) {
      (0, import_logger.writeLog)(
        `Benachrichtigung \xFCbersprungen (Version ${availableVersion} auf allen aktiven Kan\xE4len bereits best\xE4tigt).`,
        "debug",
        adapter
      );
      delivery.confirmedChannels = [...confirmedChannels];
      delivery.pendingChannels = [];
      delivery.allConfirmed = true;
      const skippedReport = {
        checkedAt: Date.now(),
        status: "update_available",
        manualTrigger,
        installedVersion,
        availableVersion,
        updateAvailable: true,
        downloadId,
        filename,
        changelogLoaded,
        delivery,
        lastError: null
      };
      await publishFirmwareCheckReport(adapter, skippedReport);
      return skippedReport;
    }
    (0, import_logger.writeLog)(
      `Sende Benachrichtigungen \xFCber neues Firmware-Update (${availableVersion}) \xFCber: ${pendingChannels.join(", ")}...`,
      "info",
      adapter
    );
    const messageText = `Achtung: F\xFCr die W\xE4rmepumpe steht ein neues Firmware-Update bereit!

Aktuell: ${installedVersion}
Neu: ${availableVersion}

Changelog:
${cleanChangelog}

Bitte das Update manuell \xFCber den USB-Stick installieren.`;
    const channelResults = await Promise.all(
      pendingChannels.map(
        (ch) => dispatchSingleChannelWithDeadline(
          adapter,
          ch,
          messageText,
          dispatchTimeoutMs,
          shutdownController.signal
        )
      )
    );
    const unconfirmedItems = [];
    const failedItems = [];
    for (const res of channelResults) {
      for (const ch of res.confirmed) {
        confirmedChannels.add(ch);
      }
      unconfirmedItems.push(...res.unconfirmed);
      failedItems.push(...res.failed);
    }
    const updatedRecord = {
      version: availableVersion,
      channels: [...confirmedChannels]
    };
    await adapter.setState(LAST_NOTIFIED_CHANNELS_ID, {
      val: JSON.stringify(updatedRecord),
      ack: true
    });
    const remainingPending = configuredChannels.filter((ch) => !confirmedChannels.has(ch));
    const allConfirmed = remainingPending.length === 0 && failedItems.length === 0 && unconfirmedItems.length === 0;
    if (allConfirmed) {
      await adapter.setState(LAST_NOTIFIED_VERSION_ID, { val: availableVersion, ack: true });
    } else {
      if (lastNotifiedVersion === availableVersion) {
        await adapter.setState(LAST_NOTIFIED_VERSION_ID, { val: "", ack: true });
      }
      const pendingSummary = [...unconfirmedItems, ...failedItems].map((item) => `${item.label} (${item.status}: ${item.error})`).join("; ");
      (0, import_logger.writeLog)(
        `Firmware-Update-Benachrichtigung (${availableVersion}) noch nicht auf allen Kan\xE4len best\xE4tigt (${pendingSummary || "unbekannt"}). Ausstehende Kan\xE4le werden bei der n\xE4chsten Pr\xFCfung erneut versucht.`,
        "warn",
        adapter
      );
    }
    delivery.confirmedChannels = [...confirmedChannels];
    delivery.pendingChannels = remainingPending;
    delivery.failedChannels = [...unconfirmedItems, ...failedItems].map((item) => ({
      channel: item.channel,
      status: item.status,
      error: item.error
    }));
    delivery.allConfirmed = allConfirmed;
    const finalReport = {
      checkedAt: Date.now(),
      status: shuttingDownAdapters.has(adapter) ? "aborted" : "update_available",
      manualTrigger,
      installedVersion,
      availableVersion,
      updateAvailable: true,
      downloadId,
      filename,
      changelogLoaded,
      delivery,
      lastError: delivery.failedChannels.length > 0 ? delivery.failedChannels.map((f) => `${f.channel}: ${f.error}`).join("; ") : null
    };
    await publishFirmwareCheckReport(adapter, finalReport, shuttingDownAdapters.has(adapter));
    return finalReport;
  } catch (err) {
    const isAborted = shuttingDownAdapters.has(adapter) || shutdownController.signal.aborted;
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(
      isAborted ? `Firmware-Update-Pr\xFCfung abgebrochen: ${msg}` : `Fehler bei der Firmware-Update-Pr\xFCfung: ${msg}`,
      isAborted ? "debug" : "error",
      adapter
    );
    const errorReport = {
      checkedAt: Date.now(),
      status: isAborted ? "aborted" : "error",
      manualTrigger,
      installedVersion,
      availableVersion,
      updateAvailable: false,
      downloadId,
      filename,
      changelogLoaded,
      delivery,
      lastError: msg
    };
    await publishFirmwareCheckReport(adapter, errorReport, isAborted);
    return errorReport;
  } finally {
    untrackController();
  }
}
async function checkFirmwareUpdate(adapter, manualTrigger = false) {
  const config = adapter.config;
  if (!manualTrigger && config.update_check_active !== true) {
    return {
      checkedAt: Date.now(),
      status: "skipped_disabled",
      manualTrigger,
      installedVersion: null,
      availableVersion: null,
      updateAvailable: false,
      downloadId: null,
      filename: null,
      changelogLoaded: false,
      delivery: createEmptyDeliveryStatus(),
      lastError: null
    };
  }
  const existing = activeCheckByAdapter.get(adapter);
  if (existing) {
    (0, import_logger.writeLog)("[Update] Joining already running firmware update check (single-flight).", "debug", adapter);
    return existing;
  }
  const checkPromise = executeFirmwareUpdateCheck(adapter, manualTrigger).finally(() => {
    if (activeCheckByAdapter.get(adapter) === checkPromise) {
      activeCheckByAdapter.delete(adapter);
    }
  });
  activeCheckByAdapter.set(adapter, checkPromise);
  return checkPromise;
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  UPDATE_STATUS_STATE_ID,
  abortActiveUpdateChecks,
  checkFirmwareUpdate,
  getLastFirmwareCheckReport,
  resetUpdateShutdownState
});
//# sourceMappingURL=updateManager.js.map
