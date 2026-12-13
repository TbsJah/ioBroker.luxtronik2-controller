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
  executeDtaBackup: () => executeDtaBackup,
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
const DTA_FILENAME_REGEX = /^dta_(?:live|history)_(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})\.dta$/;
const DTA_ENDPOINTS = [
  { path: "/NewProc", isLive: true },
  { path: "/procdta", isLive: false },
  { path: "/proclog", isLive: false }
];
const runningBackups = /* @__PURE__ */ new WeakSet();
async function fetchDtaWithLimit(url) {
  var _a, _b, _c, _d, _e;
  let response;
  try {
    response = await fetch(url, {
      signal: AbortSignal.timeout(BACKUP_TIMEOUT_MS)
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { buffer: null, networkError: msg };
  }
  if (!response.ok) {
    await ((_a = response.body) == null ? void 0 : _a.cancel().catch(() => void 0));
    return { buffer: null, status: response.status };
  }
  const contentType = (((_b = response.headers) == null ? void 0 : _b.get("content-type")) || "").toLowerCase();
  if (contentType.includes("text/html")) {
    await ((_c = response.body) == null ? void 0 : _c.cancel().catch(() => void 0));
    return { buffer: null, status: response.status };
  }
  const contentLengthHeader = (_d = response.headers) == null ? void 0 : _d.get("content-length");
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_BACKUP_SIZE_BYTES) {
      await ((_e = response.body) == null ? void 0 : _e.cancel().catch(() => void 0));
      throw new Error(
        `DTA download from ${url} aborted: Content-Length (${declaredLength} bytes) exceeds limit of ${MAX_BACKUP_SIZE_BYTES} bytes.`
      );
    }
  }
  let buffer;
  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    const chunks = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > MAX_BACKUP_SIZE_BYTES) {
            await reader.cancel().catch(() => void 0);
            throw new Error(
              `DTA download from ${url} aborted: Stream exceeded maximum size limit of ${MAX_BACKUP_SIZE_BYTES} bytes.`
            );
          }
          chunks.push(Buffer.from(value));
        }
      }
    } finally {
      reader.releaseLock();
    }
    buffer = Buffer.concat(chunks, totalBytes);
  } else {
    const arrayBuffer = await response.arrayBuffer();
    if (arrayBuffer.byteLength > MAX_BACKUP_SIZE_BYTES) {
      throw new Error(
        `DTA download from ${url} aborted: Payload (${arrayBuffer.byteLength} bytes) exceeds limit of ${MAX_BACKUP_SIZE_BYTES} bytes.`
      );
    }
    buffer = Buffer.from(arrayBuffer);
  }
  if (buffer.byteLength < MIN_BACKUP_SIZE_BYTES) {
    return { buffer: null, status: response.status };
  }
  const headerPreview = buffer.subarray(0, 64).toString("utf8").trimStart().toLowerCase();
  if (headerPreview.startsWith("<!doctype html") || headerPreview.startsWith("<html")) {
    return { buffer: null, status: response.status };
  }
  return { buffer, status: response.status };
}
function parseBackupTimestamp(fileName) {
  const match = fileName.match(DTA_FILENAME_REGEX);
  if (!match) {
    return null;
  }
  const ts = new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    Number(match[6])
  ).getTime();
  return Number.isFinite(ts) ? ts : null;
}
async function applyBackupRetention(adapter, keepFileName) {
  const config = adapter.config;
  const rawMaxFiles = Number(config.autoBackupMaxFiles);
  const rawRetentionDays = Number(config.autoBackupRetentionDays);
  const maxFiles = Number.isFinite(rawMaxFiles) && rawMaxFiles > 0 ? Math.floor(rawMaxFiles) : 0;
  const retentionDays = Number.isFinite(rawRetentionDays) && rawRetentionDays > 0 ? rawRetentionDays : 0;
  if (maxFiles === 0 && retentionDays === 0) {
    return;
  }
  if (typeof adapter.readDirAsync !== "function" || typeof adapter.delFileAsync !== "function") {
    return;
  }
  try {
    const entries = await adapter.readDirAsync(BACKUP_TARGET_ID, BACKUP_FOLDER);
    const dtaFiles = entries.filter((e) => !e.isDir && DTA_FILENAME_REGEX.test(e.file)).map((e) => {
      var _a;
      return {
        file: e.file,
        ts: (_a = parseBackupTimestamp(e.file)) != null ? _a : 0
      };
    }).sort((a, b) => b.ts - a.ts || b.file.localeCompare(a.file));
    const cutoffTs = retentionDays > 0 ? Date.now() - retentionDays * 864e5 : 0;
    let deletedCount = 0;
    for (let i = 0; i < dtaFiles.length; i++) {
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
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`[Backup] Retention check skipped due to directory read error: ${msg}`, "warn", adapter);
  }
}
function initAutoBackup(adapter) {
  const config = adapter.config;
  stopAutoBackup(adapter);
  if (config.autoBackupActive && config.autoBackupCron) {
    const cronExpr = String(config.autoBackupCron).trim();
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
async function executeDtaBackup(adapter) {
  if (runningBackups.has(adapter)) {
    const msg = "Backup skipped: Another DTA backup is already in progress.";
    (0, import_logger.writeLog)(msg, "warn", adapter);
    return { ok: false, error: msg };
  }
  const config = adapter.config;
  const rawHost = typeof config.host === "string" ? config.host.trim() : "";
  const cleanHost = rawHost.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  if (!cleanHost) {
    const msg = "Backup aborted: No IP address configured.";
    (0, import_logger.writeLog)(msg, "warn", adapter);
    return { ok: false, error: msg };
  }
  runningBackups.add(adapter);
  try {
    let buffer = null;
    let isLive = true;
    let usedEndpoint = "";
    const triedSummary = [];
    for (const ep of DTA_ENDPOINTS) {
      (0, import_logger.writeLog)(`Fetching DTA file (${ep.path})...`, "debug", adapter);
      const res = await fetchDtaWithLimit(`http://${cleanHost}${ep.path}`);
      if (res.networkError) {
        throw new Error(`Network error reaching heat pump webserver (${cleanHost}): ${res.networkError}`);
      }
      if (res.buffer) {
        buffer = res.buffer;
        isLive = ep.isLive;
        usedEndpoint = ep.path;
        break;
      }
      const statusInfo = res.status !== void 0 ? `HTTP ${res.status}` : "invalid/empty";
      triedSummary.push(`${ep.path} (${statusInfo})`);
      (0, import_logger.writeLog)(
        `${ep.path} did not return a valid DTA file (${statusInfo}). Trying next endpoint...`,
        "debug",
        adapter
      );
    }
    if (!buffer) {
      throw new Error(
        `HTTP Error - No valid DTA file found on heat pump webserver (tried: ${triedSummary.join(", ")}).`
      );
    }
    const now = /* @__PURE__ */ new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    const h = String(now.getHours()).padStart(2, "0");
    const min = String(now.getMinutes()).padStart(2, "0");
    const s = String(now.getSeconds()).padStart(2, "0");
    const timestamp = `${y}-${m}-${d}T${h}-${min}-${s}`;
    const filePrefix = isLive ? "dta_live" : "dta_history";
    const shortFileName = `${filePrefix}_${timestamp}.dta`;
    const filePath = `${BACKUP_FOLDER}/${shortFileName}`;
    const sizeKb = Math.round(buffer.byteLength / 1024);
    await adapter.writeFileAsync(BACKUP_TARGET_ID, filePath, buffer);
    adapter.log.info(
      `DTA Backup successfully saved from ${usedEndpoint} as ${filePath} in folder ${BACKUP_TARGET_ID} (${sizeKb} KB).`
    );
    await applyBackupRetention(adapter, shortFileName);
    return {
      ok: true,
      endpoint: usedEndpoint,
      filePath: `${BACKUP_TARGET_ID}/${filePath}`,
      sizeKb
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`Failed to execute automated DTA backup: ${msg}`, "error", adapter);
    return { ok: false, error: msg };
  } finally {
    runningBackups.delete(adapter);
  }
}
function stopAutoBackup(adapter) {
  if (adapter.backupJob) {
    adapter.backupJob.cancel();
    adapter.backupJob = null;
    (0, import_logger.writeLog)("Automated DTA backup schedule stopped.", "debug", adapter);
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  executeDtaBackup,
  initAutoBackup,
  stopAutoBackup
});
//# sourceMappingURL=backupManager.js.map
