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
var backupManager_exports = {};
__export(backupManager_exports, {
  BACKUP_STATUS_STATE_ID: () => BACKUP_STATUS_STATE_ID,
  abortActiveDtaBackups: () => abortActiveDtaBackups,
  executeDtaBackup: () => executeDtaBackup,
  getLastDtaBackupResult: () => getLastDtaBackupResult,
  initAutoBackup: () => initAutoBackup,
  stopAutoBackup: () => stopAutoBackup
});
module.exports = __toCommonJS(backupManager_exports);
var schedule = __toESM(require("node-schedule"));
var import_logger = require("./logger");
const BACKUP_TIMEOUT_MS = 3e4;
const MIN_BACKUP_SIZE_BYTES = 1e3;
const MAX_BACKUP_SIZE_BYTES = 20 * 1024 * 1024;
const BACKUP_TARGET_ID = "0_userdata.0";
const BACKUP_FOLDER = "luxtronik_backups";
const DTA_FILENAME_REGEX = /^dta_(?:live|history)_(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})(?:[-.](\d{1,3}))?(?:_(\d+))?\.dta$/;
const KNOWN_DTA_VERSIONS = /* @__PURE__ */ new Set([8208, 8209, 9e3, 9001, 9003]);
const BACKUP_STATUS_STATE_ID = "Information.12_SystemInfo.dta_backup_status_json";
const DTA_ENDPOINTS = [
  { path: "/NewProc", isLive: true },
  { path: "/procdta", isLive: false },
  { path: "/proclog", isLive: false }
];
const runningBackups = /* @__PURE__ */ new WeakSet();
const activeAbortControllers = /* @__PURE__ */ new WeakMap();
const lastFilenameStateByAdapter = /* @__PURE__ */ new WeakMap();
const lastBackupResultByAdapter = /* @__PURE__ */ new WeakMap();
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
function validateDtaPayload(buffer) {
  if (buffer.byteLength < MIN_BACKUP_SIZE_BYTES) {
    return {
      valid: false,
      formatVerified: false,
      reason: `payload too small (${buffer.byteLength} bytes < ${MIN_BACKUP_SIZE_BYTES} bytes)`
    };
  }
  const previewBytes = buffer.subarray(0, Math.min(512, buffer.byteLength));
  const previewText = previewBytes.toString("utf8");
  const trimmedLower = previewText.trimStart().toLowerCase();
  if (trimmedLower.length === 0) {
    return {
      valid: false,
      formatVerified: false,
      reason: "payload header contains only whitespace"
    };
  }
  const invalidPrefixes = [
    "<!doctype html",
    "<!doctype",
    "<html",
    "<head",
    "<body",
    "<title",
    "<script",
    "<?xml",
    "404 not found",
    "403 forbidden",
    "500 internal server error",
    "not found",
    "forbidden",
    "internal server error",
    "bad gateway",
    "service unavailable"
  ];
  for (const prefix of invalidPrefixes) {
    if (trimmedLower.startsWith(prefix)) {
      return {
        valid: false,
        formatVerified: false,
        reason: `unexpected text/markup response starting with '${prefix}'`
      };
    }
  }
  if (trimmedLower.startsWith('{"') || trimmedLower.startsWith('[{"')) {
    return {
      valid: false,
      formatVerified: false,
      reason: "unexpected JSON response instead of binary DTA file"
    };
  }
  let formatVerified = false;
  if (buffer.byteLength >= 4) {
    const verLE = buffer.readUInt32LE(0);
    const verBE = buffer.readUInt32BE(0);
    if (KNOWN_DTA_VERSIONS.has(verLE) || KNOWN_DTA_VERSIONS.has(verBE)) {
      formatVerified = true;
    }
  }
  if (!formatVerified && previewBytes.includes(0)) {
    formatVerified = true;
  }
  return { valid: true, formatVerified };
}
async function fetchDtaWithLimit(adapter, url, shutdownSignal) {
  if (shutdownSignal.aborted) {
    return { buffer: null, errorKind: "aborted", detail: "DTA backup aborted before request start." };
  }
  const requestController = new AbortController();
  let timedOut = false;
  const onShutdownAbort = () => {
    requestController.abort(shutdownSignal.reason ?? new Error("DTA backup aborted."));
  };
  shutdownSignal.addEventListener("abort", onShutdownAbort, { once: true });
  const abortSignalWithTimeout = AbortSignal;
  let timeoutHandle;
  let fallbackTimeoutSignal = null;
  let onFallbackTimeout = null;
  const triggerTimeout = () => {
    timedOut = true;
    requestController.abort(new Error(`Request timed out after ${BACKUP_TIMEOUT_MS} ms`));
  };
  if (typeof adapter.setTimeout === "function") {
    timeoutHandle = adapter.setTimeout(triggerTimeout, BACKUP_TIMEOUT_MS);
  } else if (typeof abortSignalWithTimeout.timeout === "function") {
    fallbackTimeoutSignal = abortSignalWithTimeout.timeout(BACKUP_TIMEOUT_MS);
    onFallbackTimeout = triggerTimeout;
    fallbackTimeoutSignal.addEventListener("abort", onFallbackTimeout, { once: true });
  }
  try {
    let response;
    try {
      response = await fetch(url, {
        signal: requestController.signal
      });
    } catch (err) {
      if (shutdownSignal.aborted) {
        return { buffer: null, errorKind: "aborted", detail: "DTA download aborted during shutdown." };
      }
      const msg = err instanceof Error ? err.message : String(err);
      return {
        buffer: null,
        errorKind: "network_error",
        detail: timedOut ? `Timeout after ${BACKUP_TIMEOUT_MS} ms (${msg})` : msg
      };
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => void 0);
      return {
        buffer: null,
        errorKind: "endpoint_error",
        status: response.status,
        detail: `HTTP ${response.status}`
      };
    }
    const contentType = (response.headers?.get("content-type") || "").toLowerCase();
    if (contentType.includes("text/html") || contentType.includes("application/xhtml") || contentType.includes("application/json") || contentType.includes("application/xml") || contentType.includes("text/xml")) {
      await response.body?.cancel().catch(() => void 0);
      return {
        buffer: null,
        errorKind: "invalid_file",
        status: response.status,
        detail: `unexpected Content-Type '${contentType}'`
      };
    }
    const contentLengthHeader = response.headers?.get("content-length");
    if (contentLengthHeader) {
      const declaredLength = Number(contentLengthHeader);
      if (Number.isFinite(declaredLength) && declaredLength > MAX_BACKUP_SIZE_BYTES) {
        await response.body?.cancel().catch(() => void 0);
        return {
          buffer: null,
          errorKind: "invalid_file",
          status: response.status,
          sizeLimitExceeded: true,
          detail: `DTA download from ${url} aborted: Content-Length (${declaredLength} bytes) exceeds limit of ${MAX_BACKUP_SIZE_BYTES} bytes.`
        };
      }
    }
    let buffer;
    if (response.body && typeof response.body.getReader === "function") {
      const reader = response.body.getReader();
      const chunks = [];
      let totalBytes = 0;
      try {
        while (true) {
          if (shutdownSignal.aborted) {
            await reader.cancel().catch(() => void 0);
            return { buffer: null, errorKind: "aborted", detail: "DTA stream aborted during shutdown." };
          }
          const { done, value } = await reader.read();
          if (done) {
            break;
          }
          if (value) {
            totalBytes += value.byteLength;
            if (totalBytes > MAX_BACKUP_SIZE_BYTES) {
              await reader.cancel().catch(() => void 0);
              return {
                buffer: null,
                errorKind: "invalid_file",
                status: response.status,
                sizeLimitExceeded: true,
                detail: `DTA download from ${url} aborted: Stream exceeded maximum size limit of ${MAX_BACKUP_SIZE_BYTES} bytes.`
              };
            }
            chunks.push(Buffer.from(value));
          }
        }
      } catch (streamErr) {
        if (shutdownSignal.aborted) {
          return { buffer: null, errorKind: "aborted", detail: "DTA stream aborted during shutdown." };
        }
        const msg = streamErr instanceof Error ? streamErr.message : String(streamErr);
        return {
          buffer: null,
          errorKind: "network_error",
          status: response.status,
          detail: timedOut ? `Stream timeout after ${BACKUP_TIMEOUT_MS} ms (${msg})` : msg
        };
      } finally {
        reader.releaseLock();
      }
      buffer = Buffer.concat(chunks, totalBytes);
    } else {
      let arrayBuffer;
      try {
        arrayBuffer = await response.arrayBuffer();
      } catch (bodyErr) {
        if (shutdownSignal.aborted) {
          return { buffer: null, errorKind: "aborted", detail: "DTA download aborted during shutdown." };
        }
        const msg = bodyErr instanceof Error ? bodyErr.message : String(bodyErr);
        return {
          buffer: null,
          errorKind: "network_error",
          status: response.status,
          detail: timedOut ? `Body timeout after ${BACKUP_TIMEOUT_MS} ms (${msg})` : msg
        };
      }
      if (arrayBuffer.byteLength > MAX_BACKUP_SIZE_BYTES) {
        return {
          buffer: null,
          errorKind: "invalid_file",
          status: response.status,
          sizeLimitExceeded: true,
          detail: `DTA download from ${url} aborted: Payload (${arrayBuffer.byteLength} bytes) exceeds limit of ${MAX_BACKUP_SIZE_BYTES} bytes.`
        };
      }
      buffer = Buffer.from(arrayBuffer);
    }
    const payloadCheck = validateDtaPayload(buffer);
    if (!payloadCheck.valid) {
      return {
        buffer: null,
        errorKind: "invalid_file",
        status: response.status,
        detail: payloadCheck.reason
      };
    }
    return {
      buffer,
      status: response.status,
      formatVerified: payloadCheck.formatVerified
    };
  } finally {
    if (timeoutHandle !== void 0 && typeof adapter.clearTimeout === "function") {
      adapter.clearTimeout(timeoutHandle);
    }
    if (fallbackTimeoutSignal !== null && onFallbackTimeout !== null) {
      fallbackTimeoutSignal.removeEventListener("abort", onFallbackTimeout);
    }
    shutdownSignal.removeEventListener("abort", onShutdownAbort);
  }
}
function parseBackupFilenameInfo(fileName) {
  const match = fileName.match(DTA_FILENAME_REGEX);
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const ms = match[7] ? Number(match[7].padEnd(3, "0")) : 0;
  const seq = match[8] ? Number(match[8]) : 0;
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59 || !Number.isFinite(ms) || !Number.isFinite(seq)) {
    return null;
  }
  const dt = new Date(year, month - 1, day, hour, minute, second, ms);
  const ts = dt.getTime();
  if (!Number.isFinite(ts) || dt.getFullYear() !== year || dt.getMonth() !== month - 1 || dt.getDate() !== day || dt.getHours() !== hour || dt.getMinutes() !== minute || dt.getSeconds() !== second) {
    return null;
  }
  return { ts, seq };
}
function buildUniqueBackupFileName(adapter, isLive, now) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const h = String(now.getHours()).padStart(2, "0");
  const min = String(now.getMinutes()).padStart(2, "0");
  const s = String(now.getSeconds()).padStart(2, "0");
  const ms = String(now.getMilliseconds()).padStart(3, "0");
  const filePrefix = isLive ? "dta_live" : "dta_history";
  const baseKey = `${filePrefix}_${y}-${m}-${d}T${h}-${min}-${s}-${ms}`;
  const prev = lastFilenameStateByAdapter.get(adapter);
  const seq = prev && prev.baseKey === baseKey ? prev.seq + 1 : 0;
  lastFilenameStateByAdapter.set(adapter, { baseKey, seq });
  return seq > 0 ? `${baseKey}_${seq}.dta` : `${baseKey}.dta`;
}
async function recordBackupResult(adapter, result, skipStateWrite = false) {
  lastBackupResultByAdapter.set(adapter, result);
  if (skipStateWrite || typeof adapter.setStateAsync !== "function") {
    return;
  }
  try {
    if (typeof adapter.setObjectNotExistsAsync === "function") {
      await adapter.setObjectNotExistsAsync(BACKUP_STATUS_STATE_ID, {
        type: "state",
        common: {
          name: { en: "Last DTA backup status (JSON)", de: "Letzter DTA-Backup-Status (JSON)" },
          type: "string",
          role: "json",
          read: true,
          write: false
        },
        native: {}
      });
    }
    await adapter.setStateAsync(BACKUP_STATUS_STATE_ID, {
      val: JSON.stringify(result),
      ack: true
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`[Backup] Could not publish backup diagnostics state: ${msg}`, "debug", adapter);
  }
}
function getLastDtaBackupResult(adapter) {
  return lastBackupResultByAdapter.get(adapter) ?? null;
}
async function applyBackupRetention(adapter, keepFileName, shutdownSignal) {
  if (shutdownSignal.aborted) {
    return 0;
  }
  const config = adapter.config;
  const rawMaxFiles = Number(config.autoBackupMaxFiles);
  const rawRetentionDays = Number(config.autoBackupRetentionDays);
  const maxFiles = Number.isFinite(rawMaxFiles) && rawMaxFiles > 0 ? Math.floor(rawMaxFiles) : 0;
  const retentionDays = Number.isFinite(rawRetentionDays) && rawRetentionDays > 0 ? rawRetentionDays : 0;
  if (maxFiles === 0 && retentionDays === 0) {
    return 0;
  }
  if (typeof adapter.readDirAsync !== "function" || typeof adapter.delFileAsync !== "function") {
    return 0;
  }
  try {
    const entries = await adapter.readDirAsync(BACKUP_TARGET_ID, BACKUP_FOLDER);
    const dtaFiles = [];
    for (const entry of entries) {
      if (entry.isDir) {
        continue;
      }
      const parsed = parseBackupFilenameInfo(entry.file);
      if (!parsed) {
        continue;
      }
      dtaFiles.push({
        file: entry.file,
        ts: parsed.ts,
        seq: parsed.seq
      });
    }
    dtaFiles.sort((a, b) => b.ts - a.ts || b.seq - a.seq || b.file.localeCompare(a.file));
    const cutoffTs = retentionDays > 0 ? Date.now() - retentionDays * 864e5 : 0;
    let deletedCount = 0;
    for (let i = 0; i < dtaFiles.length; i++) {
      if (shutdownSignal.aborted) {
        break;
      }
      const entry = dtaFiles[i];
      if (entry.file === keepFileName) {
        continue;
      }
      const exceedsCount = maxFiles > 0 && i >= maxFiles;
      const exceedsAge = retentionDays > 0 && entry.ts > 0 && entry.ts < cutoffTs;
      if (exceedsCount || exceedsAge) {
        try {
          await adapter.delFileAsync(BACKUP_TARGET_ID, `${BACKUP_FOLDER}/${entry.file}`);
          deletedCount++;
        } catch (delErr) {
          const delMsg = delErr instanceof Error ? delErr.message : String(delErr);
          (0, import_logger.writeLog)(
            `[Backup] Could not delete expired DTA backup '${entry.file}': ${delMsg}`,
            "warn",
            adapter
          );
        }
      }
    }
    if (deletedCount > 0) {
      (0, import_logger.writeLog)(`[Backup] Retention policy removed ${deletedCount} old DTA backup file(s).`, "info", adapter);
    }
    return deletedCount;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`[Backup] Retention check skipped due to directory read error: ${msg}`, "warn", adapter);
    return 0;
  }
}
function initAutoBackup(adapter) {
  const config = adapter.config;
  stopAutoBackup(adapter);
  if (config.autoBackupActive === true && typeof config.autoBackupCron === "string") {
    const cronExpr = config.autoBackupCron.trim();
    if (!cronExpr) {
      return;
    }
    try {
      const job = schedule.scheduleJob(cronExpr, async () => {
        await executeDtaBackup(adapter);
      });
      if (!job) {
        (0, import_logger.writeLog)(
          `Failed to initialize automated DTA backup: Invalid cron expression '${cronExpr}'.`,
          "error",
          adapter
        );
        return;
      }
      adapter.backupJob = job;
      (0, import_logger.writeLog)(`Initializing automated DTA backup with cron schedule: ${cronExpr}`, "info", adapter);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      (0, import_logger.writeLog)(`Failed to initialize DTA backup cron (${cronExpr}): ${msg}`, "error", adapter);
    }
  }
}
function abortActiveDtaBackups(adapter) {
  const controllers = activeAbortControllers.get(adapter);
  if (!controllers || controllers.size === 0) {
    return;
  }
  for (const controller of controllers) {
    try {
      controller.abort(new Error("DTA backup aborted due to adapter shutdown."));
    } catch {
    }
  }
  controllers.clear();
  (0, import_logger.writeLog)("Aborted active DTA backup download(s).", "debug", adapter);
}
async function executeDtaBackup(adapter, externalSignal) {
  if (runningBackups.has(adapter)) {
    const msg = "Backup skipped: Another DTA backup is already in progress.";
    (0, import_logger.writeLog)(msg, "warn", adapter);
    return {
      ok: false,
      status: "skipped",
      timestamp: Date.now(),
      error: msg
    };
  }
  const config = adapter.config;
  const rawHost = typeof config.host === "string" ? config.host.trim() : "";
  const cleanHost = rawHost.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  if (!cleanHost) {
    const msg = "Backup aborted: No IP address configured.";
    (0, import_logger.writeLog)(msg, "warn", adapter);
    const result = {
      ok: false,
      status: "config_error",
      timestamp: Date.now(),
      error: msg
    };
    await recordBackupResult(adapter, result);
    return result;
  }
  const shutdownController = new AbortController();
  const untrackController = trackAbortController(adapter, shutdownController);
  const onExternalAbort = () => {
    shutdownController.abort(externalSignal?.reason ?? new Error("DTA backup aborted externally."));
  };
  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }
  runningBackups.add(adapter);
  try {
    let buffer = null;
    let isLive = true;
    let usedEndpoint = "";
    let usedHttpStatus;
    let formatVerified = false;
    let sawInvalidFile = false;
    let lastHttpStatus;
    const triedSummary = [];
    for (const ep of DTA_ENDPOINTS) {
      if (shutdownController.signal.aborted) {
        const abortResult = {
          ok: false,
          status: "aborted",
          timestamp: Date.now(),
          endpoint: ep.path,
          source: ep.isLive ? "live" : "history",
          error: "DTA backup aborted due to shutdown."
        };
        await recordBackupResult(adapter, abortResult, true);
        (0, import_logger.writeLog)("DTA backup aborted due to adapter shutdown.", "debug", adapter);
        return abortResult;
      }
      (0, import_logger.writeLog)(`Fetching DTA file (${ep.path})...`, "debug", adapter);
      const res = await fetchDtaWithLimit(adapter, `http://${cleanHost}${ep.path}`, shutdownController.signal);
      if (res.status !== void 0) {
        lastHttpStatus = res.status;
      }
      if (res.errorKind === "aborted") {
        const abortResult = {
          ok: false,
          status: "aborted",
          timestamp: Date.now(),
          endpoint: ep.path,
          source: ep.isLive ? "live" : "history",
          error: res.detail ?? "DTA backup aborted."
        };
        await recordBackupResult(adapter, abortResult, true);
        (0, import_logger.writeLog)(`DTA backup aborted while fetching ${ep.path}.`, "debug", adapter);
        return abortResult;
      }
      if (res.errorKind === "network_error") {
        const msg = `Network error reaching heat pump webserver (${cleanHost}): ${res.detail ?? "unknown network error"}`;
        (0, import_logger.writeLog)(`Failed to execute automated DTA backup: ${msg}`, "error", adapter);
        const netResult = {
          ok: false,
          status: "network_error",
          timestamp: Date.now(),
          endpoint: ep.path,
          source: ep.isLive ? "live" : "history",
          httpStatus: res.status,
          error: msg
        };
        await recordBackupResult(adapter, netResult);
        return netResult;
      }
      if (res.sizeLimitExceeded) {
        const msg = res.detail ?? `DTA download from ${ep.path} exceeded maximum size limit.`;
        (0, import_logger.writeLog)(`Failed to execute automated DTA backup: ${msg}`, "error", adapter);
        const limitResult = {
          ok: false,
          status: "invalid_file",
          timestamp: Date.now(),
          endpoint: ep.path,
          source: ep.isLive ? "live" : "history",
          httpStatus: res.status,
          error: msg
        };
        await recordBackupResult(adapter, limitResult);
        return limitResult;
      }
      if (res.buffer) {
        buffer = res.buffer;
        isLive = ep.isLive;
        usedEndpoint = ep.path;
        usedHttpStatus = res.status;
        formatVerified = res.formatVerified === true;
        break;
      }
      if (res.errorKind === "invalid_file") {
        sawInvalidFile = true;
      }
      const statusInfo = res.detail ? res.status !== void 0 && !res.detail.includes(`HTTP ${res.status}`) ? `HTTP ${res.status}, ${res.detail}` : res.detail : res.status !== void 0 ? `HTTP ${res.status}` : "invalid/empty";
      triedSummary.push(`${ep.path} (${statusInfo})`);
      (0, import_logger.writeLog)(
        `${ep.path} did not return a valid DTA file (${statusInfo}). Trying next endpoint...`,
        "debug",
        adapter
      );
    }
    if (!buffer) {
      const status = sawInvalidFile ? "invalid_file" : "endpoint_error";
      const msg = sawInvalidFile ? `Invalid DTA response from heat pump webserver (tried: ${triedSummary.join(", ")}).` : `HTTP Error - No valid DTA endpoint found on heat pump webserver (tried: ${triedSummary.join(", ")}).`;
      (0, import_logger.writeLog)(`Failed to execute automated DTA backup: ${msg}`, "error", adapter);
      const failResult = {
        ok: false,
        status,
        timestamp: Date.now(),
        httpStatus: lastHttpStatus,
        error: msg
      };
      await recordBackupResult(adapter, failResult);
      return failResult;
    }
    if (shutdownController.signal.aborted) {
      const abortResult = {
        ok: false,
        status: "aborted",
        timestamp: Date.now(),
        endpoint: usedEndpoint,
        source: isLive ? "live" : "history",
        error: "DTA backup aborted before writing file."
      };
      await recordBackupResult(adapter, abortResult, true);
      return abortResult;
    }
    const source = isLive ? "live" : "history";
    const shortFileName = buildUniqueBackupFileName(adapter, isLive, /* @__PURE__ */ new Date());
    const filePath = `${BACKUP_FOLDER}/${shortFileName}`;
    const sizeKb = Math.round(buffer.byteLength / 1024);
    try {
      await adapter.writeFileAsync(BACKUP_TARGET_ID, filePath, buffer);
    } catch (writeErr) {
      const writeMsg = writeErr instanceof Error ? writeErr.message : String(writeErr);
      const msg = `Storage write error saving '${BACKUP_TARGET_ID}/${filePath}': ${writeMsg}`;
      (0, import_logger.writeLog)(`Failed to execute automated DTA backup: ${msg}`, "error", adapter);
      const storageResult = {
        ok: false,
        status: "storage_error",
        timestamp: Date.now(),
        endpoint: usedEndpoint,
        source,
        filePath: `${BACKUP_TARGET_ID}/${filePath}`,
        sizeKb,
        httpStatus: usedHttpStatus,
        formatVerified,
        error: msg
      };
      await recordBackupResult(adapter, storageResult);
      return storageResult;
    }
    if (!formatVerified) {
      (0, import_logger.writeLog)(
        `[Backup] Saved DTA file '${shortFileName}' from ${usedEndpoint}, but binary header did not match known Luxtronik DTA versions.`,
        "debug",
        adapter
      );
    }
    adapter.log.info(
      `DTA Backup successfully saved from ${usedEndpoint} as ${filePath} in folder ${BACKUP_TARGET_ID} (${sizeKb} KB).`
    );
    const deletedByRetention = await applyBackupRetention(adapter, shortFileName, shutdownController.signal);
    const successResult = {
      ok: true,
      status: "success",
      timestamp: Date.now(),
      endpoint: usedEndpoint,
      source,
      filePath: `${BACKUP_TARGET_ID}/${filePath}`,
      sizeKb,
      httpStatus: usedHttpStatus,
      formatVerified,
      deletedByRetention
    };
    await recordBackupResult(adapter, successResult, shutdownController.signal.aborted);
    return successResult;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`Failed to execute automated DTA backup: ${msg}`, "error", adapter);
    const errorResult = {
      ok: false,
      status: shutdownController.signal.aborted ? "aborted" : "network_error",
      timestamp: Date.now(),
      error: msg
    };
    await recordBackupResult(adapter, errorResult, shutdownController.signal.aborted);
    return errorResult;
  } finally {
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
    untrackController();
    runningBackups.delete(adapter);
  }
}
function stopAutoBackup(adapter) {
  if (adapter.backupJob) {
    adapter.backupJob.cancel();
    adapter.backupJob = null;
    (0, import_logger.writeLog)("Automated DTA backup schedule stopped.", "debug", adapter);
  }
  abortActiveDtaBackups(adapter);
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  BACKUP_STATUS_STATE_ID,
  abortActiveDtaBackups,
  executeDtaBackup,
  getLastDtaBackupResult,
  initAutoBackup,
  stopAutoBackup
});
//# sourceMappingURL=backupManager.js.map
