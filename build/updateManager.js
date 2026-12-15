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
  checkFirmwareUpdate: () => checkFirmwareUpdate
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
const ensuredUpdateStorage = /* @__PURE__ */ new WeakSet();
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
  if (typeof rawVal !== "string" || rawVal.trim() === "") {
    return null;
  }
  try {
    const parsed = JSON.parse(rawVal);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const rec = parsed;
    if (typeof rec.version !== "string" || !Array.isArray(rec.channels)) {
      return null;
    }
    const validChannels = rec.channels.filter(
      (ch) => ch === "notification_center" || ch === "telegram"
    );
    return {
      version: rec.version.trim(),
      channels: [...new Set(validChannels)]
    };
  } catch {
    return null;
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
  const parseParts = (v) => {
    var _a, _b;
    return ((_b = (_a = v.match(/\d+(?:\.\d+)*/)) == null ? void 0 : _a[0]) != null ? _b : "").split(".").filter(Boolean).map(Number);
  };
  const v1Parts = parseParts(availableVersion);
  const v2Parts = parseParts(currentVersion);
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
function fetchUrl(url, abortAfterHeaders = false, timeoutMs = 12e4) {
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
    const finishResolve = (headers, data) => {
      if (settled) {
        return;
      }
      settled = true;
      resolve({ headers, data });
    };
    const finishReject = (err) => {
      if (settled) {
        return;
      }
      settled = true;
      reject(err);
    };
    const req = https.request(url, options, (res) => {
      var _a;
      const statusCode = (_a = res.statusCode) != null ? _a : 0;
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
  return text.replace(/&#(\d+);/g, (match, dec) => safeFromCodePoint(Number(dec), match)).replace(/&#x([0-9a-f]+);/gi, (match, hex) => safeFromCodePoint(parseInt(hex, 16), match)).replace(/&[a-z0-9#]+;/gi, (match) => {
    var _a, _b;
    return (_b = (_a = namedEntities[match]) != null ? _a : namedEntities[match.toLowerCase()]) != null ? _b : match;
  }).split("\n").map((line) => line.trimEnd()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
async function checkFirmwareUpdate(adapter, manualTrigger = false) {
  const config = adapter.config;
  if (!manualTrigger && config.update_check_active !== true) {
    return;
  }
  const parsedTimeoutSec = config.update_check_timeout ? Number(config.update_check_timeout) : 120;
  const timeoutMs = Number.isFinite(parsedTimeoutSec) ? parsedTimeoutSec * 1e3 : 12e4;
  try {
    const firmwareState = await adapter.getStateAsync((0, import_stateMapping.getDpPath)("firmware"));
    const currentFirmware = firmwareState && typeof firmwareState.val === "string" ? firmwareState.val.trim() : null;
    if (!currentFirmware) {
      (0, import_logger.writeLog)("Update-Pr\xFCfung abgebrochen: Aktuelle Firmware-Version ist noch nicht bekannt.", "debug", adapter);
      return;
    }
    const downloadId = getFirmwareDownloadId(currentFirmware);
    if (downloadId === null) {
      (0, import_logger.writeLog)(`Update-Pr\xFCfung abgebrochen: Unbekannter Firmware-Typ (${currentFirmware}).`, "debug", adapter);
      return;
    }
    const response = await fetchUrl(`${DOWNLOAD_PORTAL_URL}${downloadId}`, true, timeoutMs);
    const rawDisposition = response.headers["content-disposition"];
    const contentDisposition = Array.isArray(rawDisposition) ? rawDisposition.join("; ") : rawDisposition || "";
    const filenameMatch = contentDisposition.match(/filename\*?=(?:UTF-8'')?"?([^";\r\n]+)"?/i);
    if (!filenameMatch) {
      (0, import_logger.writeLog)("Update-Pr\xFCfung: Konnte keinen Dateinamen im Download-Portal finden.", "debug", adapter);
      return;
    }
    const filename = filenameMatch[1].replace(/"/g, "").trim();
    const versionMatch = filename.match(/(?:[BVF]|WWB|smo)\d+\.\d+(?:\.\d+)?(?:-\d+)?/i);
    const availableVersion = versionMatch ? versionMatch[0].split("-")[0] : null;
    if (!availableVersion) {
      return;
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
    const channelRecord = parseNotifiedChannelsRecord(lastChannelsState == null ? void 0 : lastChannelsState.val);
    await adapter.setStateChangedAsync(availableDp, { val: availableVersion, ack: true });
    const isNewer = isVersionNewer(availableVersion, currentFirmware);
    await adapter.setStateChangedAsync(updateStateDp, { val: isNewer, ack: true });
    if (isNewer) {
      let cleanChangelog = "Kein Changelog verf\xFCgbar.";
      try {
        const clResponse = await fetchUrl(`${CHANGELOG_URL}${downloadId}`, false, timeoutMs);
        const sanitizedChangelog = sanitizeChangelogText(clResponse.data);
        if (sanitizedChangelog !== "") {
          cleanChangelog = sanitizedChangelog;
          if (changelogDp) {
            await adapter.setStateChangedAsync(changelogDp, {
              val: cleanChangelog,
              ack: true
            });
          }
        }
      } catch (clErr) {
        const clMsg = clErr instanceof Error ? clErr.message : String(clErr);
        (0, import_logger.writeLog)(`Update-Pr\xFCfung: Changelog konnte nicht geladen werden (${clMsg}).`, "warn", adapter);
      }
      (0, import_logger.writeLog)(
        `Neues Firmware-Update verf\xFCgbar: ${availableVersion} (Aktuell: ${currentFirmware})`,
        "info",
        adapter
      );
      const configuredChannels = (0, import_notificationManager.getConfiguredNotificationChannels)(
        adapter,
        config.update_check_notification === true,
        config.update_check_telegram === true
      );
      if (configuredChannels.length === 0) {
        (0, import_logger.writeLog)(
          `Keine Benachrichtigungskan\xE4le f\xFCr Firmware-Updates aktiviert (${availableVersion}).`,
          "debug",
          adapter
        );
        if (!channelRecord || channelRecord.version !== availableVersion) {
          await adapter.setState(LAST_NOTIFIED_CHANNELS_ID, {
            val: JSON.stringify({
              version: availableVersion,
              channels: []
            }),
            ack: true
          });
        }
        return;
      }
      const confirmedChannels = /* @__PURE__ */ new Set();
      const hasCurrentChannelRecord = channelRecord !== null && channelRecord.version === availableVersion;
      if (hasCurrentChannelRecord) {
        for (const ch of channelRecord.channels) {
          confirmedChannels.add(ch);
        }
      } else if (lastNotifiedVersion === availableVersion || lastNotifiedVersion === "" && channelRecord === null && (oldUpdateState == null ? void 0 : oldUpdateState.val) === true && oldAvailableVersion === availableVersion) {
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
        return;
      }
      (0, import_logger.writeLog)(
        `Sende Benachrichtigungen \xFCber neues Firmware-Update (${availableVersion}) \xFCber: ${pendingChannels.join(", ")}...`,
        "info",
        adapter
      );
      const dispatchResult = await (0, import_notificationManager.sendUpdateNotification)(
        adapter,
        `Achtung: F\xFCr die W\xE4rmepumpe steht ein neues Firmware-Update bereit!

Aktuell: ${currentFirmware}
Neu: ${availableVersion}

Changelog:
${cleanChangelog}

Bitte das Update manuell \xFCber den USB-Stick installieren.`,
        pendingChannels
      );
      for (const ch of dispatchResult.confirmed) {
        confirmedChannels.add(ch);
      }
      const updatedRecord = {
        version: availableVersion,
        channels: [...confirmedChannels]
      };
      await adapter.setState(LAST_NOTIFIED_CHANNELS_ID, {
        val: JSON.stringify(updatedRecord),
        ack: true
      });
      const allConfirmed = configuredChannels.every((ch) => confirmedChannels.has(ch)) && dispatchResult.failed.length === 0 && dispatchResult.unconfirmed.length === 0;
      if (allConfirmed) {
        await adapter.setState(LAST_NOTIFIED_VERSION_ID, { val: availableVersion, ack: true });
      } else {
        const pendingSummary = [...dispatchResult.unconfirmed, ...dispatchResult.failed].map((item) => `${item.label} (${item.status}: ${item.error})`).join("; ");
        (0, import_logger.writeLog)(
          `Firmware-Update-Benachrichtigung (${availableVersion}) noch nicht auf allen Kan\xE4len best\xE4tigt (${pendingSummary || "unbekannt"}). Ausstehende Kan\xE4le werden bei der n\xE4chsten Pr\xFCfung erneut versucht.`,
          "warn",
          adapter
        );
      }
    } else {
      if (changelogDp) {
        await adapter.setStateChangedAsync(changelogDp, { val: "", ack: true });
      }
      (0, import_logger.writeLog)(`Firmware ist auf dem neuesten Stand (${currentFirmware}).`, "debug", adapter);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`Fehler bei der Firmware-Update-Pr\xFCfung: ${msg}`, "error", adapter);
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  checkFirmwareUpdate
});
//# sourceMappingURL=updateManager.js.map
