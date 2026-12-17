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
var objectManager_exports = {};
__export(objectManager_exports, {
  cleanupCustomStates: () => cleanupCustomStates,
  cleanupEmptyFolders: () => cleanupEmptyFolders,
  cleanupStates: () => cleanupStates,
  ensureAllObjectsExist: () => ensureAllObjectsExist,
  ensureCustomObjectsExist: () => ensureCustomObjectsExist,
  getValidatedCustomStates: () => getValidatedCustomStates,
  isProtectedDynamicId: () => isProtectedDynamicId,
  isStateEnabled: () => isStateEnabled,
  migrateObsoleteManagerObjects: () => migrateObsoleteManagerObjects,
  parseCustomFactor: () => parseCustomFactor,
  parseCustomFactorStrict: () => parseCustomFactorStrict,
  sanitizeName: () => sanitizeName,
  validateCustomStates: () => validateCustomStates
});
module.exports = __toCommonJS(objectManager_exports);
var import_logger = require("./logger");
var import_stateMapping = require("./stateMapping");
const MAX_CUSTOM_LUX_ID = 8999;
const FORBIDDEN_CUSTOM_PARAMETER_IDS = /* @__PURE__ */ new Set([3e3, 3001, 3002, 3003, 3004, 3005]);
const STRICT_FACTOR_NUMBER_REGEX = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;
const ALLOWED_CUSTOM_SOURCES = /* @__PURE__ */ new Set(["parameter", "value"]);
const ALLOWED_CUSTOM_TYPES = /* @__PURE__ */ new Set(["number", "boolean", "datetime", "string"]);
const PRESERVED_USER_COMMON_KEYS = ["custom", "smartName", "alias", "color", "icon", "desc"];
const PROTECTED_DYNAMIC_PREFIXES = [
  "Custom.",
  "hidden.",
  "Information.18_HeatingCircuits.",
  "Information.16_Efficiency.Live."
];
const PROTECTED_DYNAMIC_ROOTS = /* @__PURE__ */ new Set([
  "Custom",
  "hidden",
  "Information.18_HeatingCircuits",
  "Information.16_Efficiency.Live"
]);
const PROTECTED_DYNAMIC_EXACT_IDS = /* @__PURE__ */ new Set([
  ...import_stateMapping.DYNAMIC_STATE_SCHEMA.map((entry) => entry.path),
  "Information.12_SystemInfo.modbus_status_json",
  "Information.12_SystemInfo.notification_status_json"
]);
const OBSOLETE_MANAGER_OBJECT_IDS = [];
const READONLY_NATIVE_PARAM_IDS = (() => {
  const ids = /* @__PURE__ */ new Set();
  for (const def of Object.values(import_stateMapping.STATE_MAPPING)) {
    if (def.dataSource === "raw_parameter" && def.write !== true && def.luxWriteId && /^\d+$/.test(def.luxWriteId.trim())) {
      const num = parseInt(def.luxWriteId.trim(), 10);
      if (Number.isInteger(num) && num >= 0) {
        ids.add(num);
      }
    }
  }
  return ids;
})();
function isProtectedDynamicId(localId) {
  if (PROTECTED_DYNAMIC_ROOTS.has(localId) || PROTECTED_DYNAMIC_EXACT_IDS.has(localId)) {
    return true;
  }
  return PROTECTED_DYNAMIC_PREFIXES.some((prefix) => localId.startsWith(prefix));
}
function isNotFoundError(err) {
  if (!err) {
    return false;
  }
  const rec = err;
  const code = typeof rec.code === "string" ? rec.code.toUpperCase() : "";
  if (code === "ENOENT" || code === "NOT_FOUND") {
    return true;
  }
  const msg = err instanceof Error ? err.message : typeof rec.message === "string" ? rec.message : typeof err === "string" ? err : "";
  return /not exist|not found|does not exist|no such/i.test(msg);
}
function parseCustomFactorStrict(rawFactor) {
  if (rawFactor === void 0 || rawFactor === null) {
    return { ok: true, value: null };
  }
  if (typeof rawFactor === "number") {
    if (!Number.isFinite(rawFactor) || rawFactor === 0) {
      return { ok: false, error: `Invalid numeric factor '${String(rawFactor)}' (must be finite and non-zero).` };
    }
    return { ok: true, value: rawFactor };
  }
  if (typeof rawFactor !== "string") {
    return { ok: false, error: `Unsupported factor type '${typeof rawFactor}'.` };
  }
  const trimmed = rawFactor.trim();
  if (trimmed === "") {
    return { ok: true, value: null };
  }
  const normalized = trimmed.replace(/,/g, ".");
  if (normalized.includes("/")) {
    const parts = normalized.split("/");
    if (parts.length !== 2) {
      return {
        ok: false,
        error: `Invalid fraction '${trimmed}': only a single division 'a/b' is permitted.`
      };
    }
    const numStr = parts[0].trim();
    const denStr = parts[1].trim();
    if (!STRICT_FACTOR_NUMBER_REGEX.test(numStr) || !STRICT_FACTOR_NUMBER_REGEX.test(denStr)) {
      return {
        ok: false,
        error: `Invalid fraction '${trimmed}': numerator and denominator must be strict numbers.`
      };
    }
    const num = Number(numStr);
    const den = Number(denStr);
    if (!Number.isFinite(num) || !Number.isFinite(den) || num === 0 || den === 0) {
      return {
        ok: false,
        error: `Invalid fraction '${trimmed}': numerator and denominator must be finite and non-zero.`
      };
    }
    const quotient = num / den;
    if (!Number.isFinite(quotient) || quotient === 0) {
      return { ok: false, error: `Fraction '${trimmed}' evaluates to an invalid factor.` };
    }
    return { ok: true, value: quotient };
  }
  if (!STRICT_FACTOR_NUMBER_REGEX.test(normalized)) {
    return {
      ok: false,
      error: `Invalid factor '${trimmed}': trailing characters or malformed number syntax are not allowed.`
    };
  }
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed === 0) {
    return { ok: false, error: `Invalid factor '${trimmed}': must be finite and non-zero.` };
  }
  return { ok: true, value: parsed };
}
function parseCustomFactor(rawFactor) {
  const parsed = parseCustomFactorStrict(rawFactor);
  return parsed.ok ? parsed.value : null;
}
const CHAR_MAP = {
  \u00E4: "ae",
  \u00F6: "oe",
  \u00FC: "ue",
  \u00C4: "Ae",
  \u00D6: "Oe",
  \u00DC: "Ue",
  \u00DF: "ss"
};
function sanitizeName(name) {
  return name.replace(/[äöüÄÖÜß]/g, (match) => CHAR_MAP[match]).replace(/[^a-zA-Z0-9_]/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "");
}
function validateCustomStates(rawCustomStates, options = {}) {
  if (!Array.isArray(rawCustomStates)) {
    return { valid: [], issues: [] };
  }
  const valid = [];
  const issues = [];
  const seenCustomIds = /* @__PURE__ */ new Map();
  const recordIssue = (issue) => {
    issues.push(issue);
    if (options.logWarnings) {
      (0, import_logger.writeLog)(`[Custom] (${issue.field}) ${issue.message}`, "warn", options.adapter);
    }
  };
  for (let index = 0; index < rawCustomStates.length; index++) {
    const rawEntry = rawCustomStates[index];
    if (!rawEntry || typeof rawEntry !== "object" || rawEntry.active !== true) {
      continue;
    }
    const sourceRaw = typeof rawEntry.source === "string" ? rawEntry.source.trim() : "";
    if (!ALLOWED_CUSTOM_SOURCES.has(sourceRaw)) {
      recordIssue({
        index,
        field: `custom_states[${index}].source`,
        severity: "error",
        code: "INVALID_SOURCE",
        message: `Invalid data source '${String(rawEntry.source)}' (expected 'parameter' or 'value'). Skipping entry.`
      });
      continue;
    }
    const source = sourceRaw;
    const typeRaw = typeof rawEntry.type === "string" ? rawEntry.type.trim() : "";
    if (!ALLOWED_CUSTOM_TYPES.has(typeRaw)) {
      recordIssue({
        index,
        field: `custom_states[${index}].type`,
        severity: "error",
        code: "INVALID_TYPE",
        message: `Invalid datatype '${String(rawEntry.type)}' (expected 'number', 'boolean', 'datetime', or 'string'). Skipping entry.`
      });
      continue;
    }
    const type = typeRaw;
    const nameRaw = typeof rawEntry.name === "string" ? rawEntry.name.trim() : "";
    if (!nameRaw) {
      recordIssue({
        index,
        field: `custom_states[${index}].name`,
        severity: "error",
        code: "INVALID_NAME",
        message: "Missing custom datapoint name. Skipping entry."
      });
      continue;
    }
    const sanitized = sanitizeName(nameRaw);
    if (!sanitized) {
      recordIssue({
        index,
        field: `custom_states[${index}].name`,
        severity: "error",
        code: "INVALID_NAME",
        message: `Custom datapoint name '${nameRaw}' resolves to an empty ID. Skipping entry.`
      });
      continue;
    }
    const rawLuxIdVal = rawEntry.luxId;
    if (typeof rawLuxIdVal !== "number" && typeof rawLuxIdVal !== "string") {
      recordIssue({
        index,
        field: `custom_states[${index}].luxId`,
        severity: "error",
        code: "INVALID_LUX_ID",
        message: `Missing or non-numeric luxId for '${nameRaw}'. Skipping entry.`
      });
      continue;
    }
    const rawLuxIdStr = String(rawLuxIdVal).trim();
    if (!/^\d+$/.test(rawLuxIdStr)) {
      recordIssue({
        index,
        field: `custom_states[${index}].luxId`,
        severity: "error",
        code: "INVALID_LUX_ID",
        message: `Invalid luxId '${rawLuxIdStr}' for '${nameRaw}' (must be a non-negative integer). Skipping entry.`
      });
      continue;
    }
    const luxId = Number(rawLuxIdStr);
    if (!Number.isSafeInteger(luxId) || luxId < 0 || luxId > MAX_CUSTOM_LUX_ID) {
      recordIssue({
        index,
        field: `custom_states[${index}].luxId`,
        severity: "error",
        code: "FORBIDDEN_REGISTER",
        message: `Register ID ${luxId} for '${nameRaw}' is outside valid range (0..${MAX_CUSTOM_LUX_ID}). Skipping entry.`
      });
      continue;
    }
    if (source === "parameter" && FORBIDDEN_CUSTOM_PARAMETER_IDS.has(luxId)) {
      recordIssue({
        index,
        field: `custom_states[${index}].luxId`,
        severity: "error",
        code: "FORBIDDEN_REGISTER",
        message: `Register ID ${luxId} for '${nameRaw}' is a reserved Luxtronik TCP command and cannot be used as a custom parameter. Skipping entry.`
      });
      continue;
    }
    const factorResult = parseCustomFactorStrict(rawEntry.factor);
    if (!factorResult.ok) {
      recordIssue({
        index,
        field: `custom_states[${index}].factor`,
        severity: "error",
        code: "INVALID_FACTOR",
        message: `Skipping '${nameRaw}': ${factorResult.error}`
      });
      continue;
    }
    const stateId = `Custom.${sanitized}`;
    const prevName = seenCustomIds.get(stateId);
    if (prevName !== void 0) {
      recordIssue({
        index,
        field: `custom_states[${index}].name`,
        severity: "error",
        code: "NAME_COLLISION",
        message: `Naming collision detected: '${nameRaw}' and '${prevName}' both resolve to '${stateId}'. Skipping duplicate entry.`
      });
      continue;
    }
    seenCustomIds.set(stateId, nameRaw);
    let isWritable = source === "parameter";
    if (isWritable && READONLY_NATIVE_PARAM_IDS.has(luxId)) {
      isWritable = false;
      recordIssue({
        index,
        field: `custom_states[${index}].luxId`,
        severity: "warning",
        code: "READONLY_PARAMETER_FORCED",
        message: `Parameter P${luxId} ('${nameRaw}') is a known read-only counter/system parameter; forcing read-only mode.`
      });
    }
    const normalizedConfig = {
      active: true,
      luxId,
      name: nameRaw,
      source,
      type,
      factor: rawEntry.factor,
      unit: typeof rawEntry.unit === "string" ? rawEntry.unit : ""
    };
    valid.push({
      config: normalizedConfig,
      sanitized,
      stateId,
      luxId,
      parsedFactor: factorResult.value,
      isWritable
    });
  }
  return { valid, issues };
}
function getValidatedCustomStates(rawCustomStates, options = {}) {
  return validateCustomStates(rawCustomStates, options).valid;
}
const PREFIX_MAPPING = [
  ["HZ_MoSo_", "sync_heatingOperationTimerTableWeek"],
  ["HZ_MoFr_", "sync_heatingOperationTimerTable52MonFri"],
  ["HZ_SaSo_", "sync_heatingOperationTimerTable52SatSun"],
  ["HZ_Montag_", "sync_heatingOperationTimerTableDayMonday"],
  ["HZ_Dienstag_", "sync_heatingOperationTimerTableDayTuesday"],
  ["HZ_Mittwoch_", "sync_heatingOperationTimerTableDayWednesday"],
  ["HZ_Donnerstag_", "sync_heatingOperationTimerTableDayThursday"],
  ["HZ_Freitag_", "sync_heatingOperationTimerTableDayFriday"],
  ["HZ_Samstag_", "sync_heatingOperationTimerTableDaySaturday"],
  ["HZ_Sonntag_", "sync_heatingOperationTimerTableDaySunday"],
  ["WW_MoSo_", "sync_hotWaterTableWeek"],
  ["WW_MoFr_", "sync_hotWaterTable52MonFri"],
  ["WW_SaSo_", "sync_hotWaterTable52SatSun"],
  ["WW_Montag_", "sync_hotWaterTableDayMonday"],
  ["WW_Dienstag_", "sync_hotWaterTableDayTuesday"],
  ["WW_Mittwoch_", "sync_hotWaterTableDayWednesday"],
  ["WW_Donnerstag_", "sync_hotWaterTableDayThursday"],
  ["WW_Freitag_", "sync_hotWaterTableDayFriday"],
  ["WW_Samstag_", "sync_hotWaterTableDaySaturday"],
  ["WW_Sonntag_", "sync_hotWaterTableDaySunday"],
  ["Zirkulation_MoSo_", "sync_hotWaterCircPumpTimerTableWeek"],
  ["Zirkulation_MoFr_", "sync_hotWaterCircPumpTimerTable52MonFri"],
  ["Zirkulation_SaSo_", "sync_hotWaterCircPumpTimerTable52SatSun"],
  ["Zirkulation_Montag_", "sync_hotWaterCircPumpTimerTableDayMonday"],
  ["Zirkulation_Dienstag_", "sync_hotWaterCircPumpTimerTableDayTuesday"],
  ["Zirkulation_Mittwoch_", "sync_hotWaterCircPumpTimerTableDayWednesday"],
  ["Zirkulation_Donnerstag_", "sync_hotWaterCircPumpTimerTableDayThursday"],
  ["Zirkulation_Freitag_", "sync_hotWaterCircPumpTimerTableDayFriday"],
  ["Zirkulation_Samstag_", "sync_hotWaterCircPumpTimerTableDaySaturday"],
  ["Zirkulation_Sonntag_", "sync_hotWaterCircPumpTimerTableDaySunday"]
];
function isStateEnabled(key, definition, config, visibilities = []) {
  if (definition.required) {
    return true;
  }
  const isExplicitFalse = (val) => val === false || typeof val === "string" && val === "false";
  const parts = definition.folder.split(".");
  const mainCategory = parts.length > 1 ? `${parts[0]}.${parts[1]}` : parts[0];
  const catId = mainCategory.replace(/[^a-zA-Z0-9]/g, "_").toLowerCase();
  const masterKey = `sync_category_${catId}`;
  if (Object.prototype.hasOwnProperty.call(config, masterKey) && isExplicitFalse(config[masterKey])) {
    return false;
  }
  const configKey = `sync_${key}`;
  if (Object.prototype.hasOwnProperty.call(config, configKey) && isExplicitFalse(config[configKey])) {
    return false;
  }
  for (const [prefix, mapKey] of PREFIX_MAPPING) {
    if (key.startsWith(prefix)) {
      if (Object.prototype.hasOwnProperty.call(config, mapKey) && config[mapKey] === false) {
        return false;
      }
    }
  }
  if (config.filter_visibility !== false && visibilities.length > 0) {
    if (definition.visiIndex !== void 0) {
      if (visibilities[definition.visiIndex] === 0) {
        return false;
      }
    }
    if (definition.folder && definition.folder.includes("Cooling") && visibilities[5] === 0) {
      return false;
    }
  }
  if (Object.prototype.hasOwnProperty.call(config, key) && (config[key] === false || config[`sync_${key}`] === false)) {
    return false;
  }
  return true;
}
async function deleteStateAndObjectConfirmed(adapter, localId) {
  try {
    await adapter.delStateAsync(localId);
  } catch (stateErr) {
    if (!isNotFoundError(stateErr)) {
      const msg = stateErr instanceof Error ? stateErr.message : String(stateErr);
      (0, import_logger.writeLog)(`[ObjectManager] Failed to delete state value for '${localId}': ${msg}`, "warn", adapter);
    }
  }
  try {
    await adapter.delObjectAsync(localId);
    return true;
  } catch (objErr) {
    if (isNotFoundError(objErr)) {
      return true;
    }
    const msg = objErr instanceof Error ? objErr.message : String(objErr);
    (0, import_logger.writeLog)(
      `[ObjectManager] DB object deletion failed for '${localId}' (kept in cache): ${msg}`,
      "error",
      adapter
    );
    return false;
  }
}
async function deleteObjectConfirmed(adapter, localId) {
  try {
    await adapter.delObjectAsync(localId);
    return true;
  } catch (err) {
    if (isNotFoundError(err)) {
      return true;
    }
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(
      `[ObjectManager] Failed to delete folder '${localId}' from DB (kept in cache): ${msg}`,
      "error",
      adapter
    );
    return false;
  }
}
async function safeExtendObject(adapter, stateId, patch) {
  if (typeof adapter.extendObjectAsync === "function") {
    await adapter.extendObjectAsync(stateId, patch);
  } else {
    await Promise.resolve(adapter.extendObject(stateId, patch));
  }
}
function mergeCommonPreservingUserMetadata(existingCommon, targetCommon) {
  const merged = { ...targetCommon };
  for (const key of PRESERVED_USER_COMMON_KEYS) {
    if (existingCommon[key] !== void 0) {
      merged[key] = existingCommon[key];
    }
  }
  return merged;
}
async function cleanupStates(adapter, cachedObjects) {
  const config = adapter.config;
  const activeStateIds = /* @__PURE__ */ new Set();
  const result = { deleted: 0, failed: 0, skippedProtected: 0 };
  for (const [key, definition] of Object.entries(import_stateMapping.STATE_MAPPING)) {
    if (isStateEnabled(key, definition, config, adapter.currentVisibilities || [])) {
      activeStateIds.add(`${definition.folder}.${key}`);
    }
  }
  try {
    const objects = cachedObjects != null ? cachedObjects : await adapter.getAdapterObjectsAsync();
    for (const fullId in objects) {
      const obj = objects[fullId];
      if (obj && obj.type === "state") {
        const localId = fullId.replace(`${adapter.namespace}.`, "");
        if (isProtectedDynamicId(localId)) {
          result.skippedProtected++;
          continue;
        }
        if (!activeStateIds.has(localId)) {
          const deletedOk = await deleteStateAndObjectConfirmed(adapter, localId);
          if (deletedOk) {
            delete objects[fullId];
            adapter.createdStates.delete(localId);
            (0, import_logger.writeLog)(`Datapoint '${localId}' rigorously removed.`, "debug", adapter);
            result.deleted++;
          } else {
            result.failed++;
          }
        }
      }
    }
    if (result.deleted > 0) {
      (0, import_logger.writeLog)(`${result.deleted} old datapoints cleaned up.`, "info", adapter);
    }
    if (result.failed > 0) {
      (0, import_logger.writeLog)(`${result.failed} old datapoints could not be deleted from DB.`, "warn", adapter);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`Error cleaning up old datapoints: ${msg}`, "error", adapter);
  }
  return result;
}
async function migrateObsoleteManagerObjects(adapter, cachedObjects, obsoleteIds = OBSOLETE_MANAGER_OBJECT_IDS) {
  const result = { deleted: 0, failed: 0, skippedProtected: 0 };
  if (obsoleteIds.length === 0) {
    return result;
  }
  try {
    const objects = cachedObjects != null ? cachedObjects : await adapter.getAdapterObjectsAsync();
    for (const localId of obsoleteIds) {
      if (!localId || PROTECTED_DYNAMIC_EXACT_IDS.has(localId)) {
        result.skippedProtected++;
        continue;
      }
      const fullId = `${adapter.namespace}.${localId}`;
      if (!objects[fullId]) {
        continue;
      }
      const deletedOk = await deleteStateAndObjectConfirmed(adapter, localId);
      if (deletedOk) {
        delete objects[fullId];
        adapter.createdStates.delete(localId);
        (0, import_logger.writeLog)(`[Migration] Obsolete manager object '${localId}' removed.`, "info", adapter);
        result.deleted++;
      } else {
        result.failed++;
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`[Migration] Error migrating obsolete manager objects: ${msg}`, "error", adapter);
  }
  return result;
}
async function cleanupEmptyFolders(adapter, cachedObjects) {
  const result = { deleted: 0, failed: 0, skippedProtected: 0 };
  try {
    const objects = cachedObjects != null ? cachedObjects : await adapter.getAdapterObjectsAsync();
    const folderIds = Object.keys(objects).filter((id) => {
      var _a;
      const type = (_a = objects[id]) == null ? void 0 : _a.type;
      return type === "channel" || type === "folder" || type === "device";
    });
    folderIds.sort((a, b) => b.length - a.length);
    for (const fullId of folderIds) {
      if (fullId === adapter.namespace) {
        continue;
      }
      const localId = fullId.replace(`${adapter.namespace}.`, "");
      if (isProtectedDynamicId(localId)) {
        result.skippedProtected++;
        continue;
      }
      const prefix = `${fullId}.`;
      const hasChildren = Object.keys(objects).some((id) => id.startsWith(prefix));
      if (!hasChildren) {
        const deletedOk = await deleteObjectConfirmed(adapter, localId);
        if (deletedOk) {
          delete objects[fullId];
          (0, import_logger.writeLog)(`Empty folder '${localId}' cleaned up.`, "debug", adapter);
          result.deleted++;
        } else {
          result.failed++;
        }
      }
    }
    if (result.deleted > 0) {
      (0, import_logger.writeLog)(`${result.deleted} empty folders removed from object tree.`, "info", adapter);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`Error cleaning up empty folders: ${msg}`, "error", adapter);
  }
  return result;
}
async function cleanupCustomStates(adapter, cachedObjects) {
  const validated = getValidatedCustomStates(adapter.config.custom_states);
  const activeIds = new Set(validated.map((v) => v.stateId));
  const result = { deleted: 0, failed: 0, skippedProtected: 0 };
  try {
    const objects = cachedObjects != null ? cachedObjects : await adapter.getAdapterObjectsAsync();
    for (const id in objects) {
      if (id.startsWith(`${adapter.namespace}.Custom.`)) {
        const shortId = id.replace(`${adapter.namespace}.`, "");
        if (shortId === "Custom") {
          continue;
        }
        if (!activeIds.has(shortId)) {
          const deletedOk = await deleteStateAndObjectConfirmed(adapter, shortId);
          if (deletedOk) {
            delete objects[id];
            adapter.createdStates.delete(shortId);
            (0, import_logger.writeLog)(`Custom datapoint '${shortId}' removed.`, "debug", adapter);
            result.deleted++;
          } else {
            result.failed++;
          }
        }
      }
    }
    if (result.deleted > 0) {
      (0, import_logger.writeLog)(`${result.deleted} custom values cleaned up.`, "info", adapter);
    }
    if (result.failed > 0) {
      (0, import_logger.writeLog)(`${result.failed} custom values could not be deleted from DB.`, "warn", adapter);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`Error cleaning up custom values: ${msg}`, "error", adapter);
  }
  return result;
}
async function ensureAllObjectsExist(adapter, cachedObjects) {
  var _a;
  const config = adapter.config;
  const lang = config.language === "de" ? "de" : "en";
  try {
    const existingObjects = cachedObjects != null ? cachedObjects : await adapter.getAdapterObjectsAsync();
    const ensuredFolders = /* @__PURE__ */ new Set();
    for (const [fullId, obj] of Object.entries(existingObjects)) {
      if (obj && (obj.type === "folder" || obj.type === "channel" || obj.type === "device")) {
        ensuredFolders.add(fullId.replace(`${adapter.namespace}.`, ""));
      }
    }
    for (const [key, definition] of Object.entries(import_stateMapping.STATE_MAPPING)) {
      if (!isStateEnabled(key, definition, config, adapter.currentVisibilities || [])) {
        continue;
      }
      const stateId = `${definition.folder}.${key}`;
      const fullId = `${adapter.namespace}.${stateId}`;
      const targetType = definition.type === "json" ? "string" : definition.type;
      let resolvedStates;
      if (definition.states) {
        if ("en" in definition.states || "de" in definition.states) {
          const localized = definition.states;
          resolvedStates = (_a = localized[lang]) != null ? _a : localized.en;
        } else {
          resolvedStates = definition.states;
        }
      }
      let finalName = definition.name;
      const isModbusEnabled = Boolean(
        config.modbus_active && definition.modbus && config[definition.modbus.configKey] === true
      );
      if (isModbusEnabled) {
        if (typeof finalName === "string") {
          finalName = `${finalName} (Modbus)`;
        } else {
          finalName = {
            en: `${finalName.en} (Modbus)`,
            de: finalName.de ? `${finalName.de} (Modbus)` : `${finalName.en} (Modbus)`
          };
        }
      }
      const capability = (0, import_stateMapping.resolveStateCapability)(definition);
      let isWritableState = false;
      if (definition.write === true && definition.isDerivedJson !== true) {
        if (capability === "modbus_only") {
          isWritableState = isModbusEnabled;
        } else {
          isWritableState = true;
        }
      }
      const targetMin = targetType === "number" ? definition.min : void 0;
      const targetMax = targetType === "number" ? definition.max : void 0;
      const commonDef = {
        name: finalName,
        type: targetType,
        role: definition.role,
        unit: definition.unit || "",
        read: definition.role === "button" ? false : true,
        write: isWritableState,
        ...targetMin !== void 0 ? { min: targetMin } : {},
        ...targetMax !== void 0 ? { max: targetMax } : {},
        ...resolvedStates !== void 0 ? { states: resolvedStates } : {}
      };
      const existingObj = existingObjects[fullId];
      if (!existingObj) {
        const folderParts = definition.folder.split(".");
        let currentFolder = "";
        for (const part of folderParts) {
          currentFolder = currentFolder === "" ? part : `${currentFolder}.${part}`;
          if (!ensuredFolders.has(currentFolder)) {
            const folderObj = {
              type: currentFolder.includes(".") ? "channel" : "folder",
              common: { name: part },
              native: {}
            };
            await adapter.setObjectNotExistsAsync(currentFolder, folderObj);
            ensuredFolders.add(currentFolder);
            existingObjects[`${adapter.namespace}.${currentFolder}`] = {
              ...folderObj,
              _id: `${adapter.namespace}.${currentFolder}`
            };
          }
        }
        const stateObj = { type: "state", common: commonDef, native: {} };
        await adapter.setObjectNotExistsAsync(stateId, stateObj);
        existingObjects[fullId] = { ...stateObj, _id: fullId };
      } else {
        const existingCommon = existingObj.common || {};
        const needsUpdate = existingCommon.type !== targetType || existingCommon.role !== definition.role || (typeof existingCommon.unit === "string" ? existingCommon.unit : "") !== (definition.unit || "") || JSON.stringify(existingCommon.name) !== JSON.stringify(commonDef.name) || existingCommon.read !== commonDef.read || existingCommon.write !== isWritableState || existingCommon.min !== targetMin || existingCommon.max !== targetMax || JSON.stringify(existingCommon.states) !== JSON.stringify(resolvedStates);
        if (needsUpdate) {
          const mergedCommon = mergeCommonPreservingUserMetadata(existingCommon, commonDef);
          await safeExtendObject(adapter, stateId, { type: "state", common: mergedCommon });
          existingObj.common = { ...existingObj.common, ...mergedCommon };
          (0, import_logger.writeLog)(
            `Properties of '${stateId}' synchronized (Repair, user metadata preserved).`,
            "debug",
            adapter
          );
        }
      }
      if (isWritableState) {
        adapter.subscribeStates(stateId);
      }
      adapter.createdStates.add(stateId);
      if (definition.def !== void 0 || definition.folder === "Actions") {
        const currentState = await adapter.getStateAsync(stateId);
        if (!currentState || currentState.val === null) {
          await adapter.setState(stateId, {
            val: definition.def !== void 0 ? definition.def : false,
            ack: true
          });
        } else if (definition.folder === "Actions" && currentState.ack === false) {
          const valToSet = definition.role === "button" ? false : currentState.val;
          await adapter.setState(stateId, { val: valToSet, ack: true });
        }
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`Error during object validation: ${msg}`, "error", adapter);
  }
}
async function ensureCustomObjectsExist(adapter, cachedObjects) {
  const validatedStates = getValidatedCustomStates(adapter.config.custom_states, {
    logWarnings: true,
    adapter
  });
  const existingObjects = cachedObjects != null ? cachedObjects : await adapter.getAdapterObjectsAsync();
  if (validatedStates.length > 0) {
    const customRootFullId = `${adapter.namespace}.Custom`;
    if (!existingObjects[customRootFullId]) {
      const rootObj = {
        type: "channel",
        common: { name: "Custom values" },
        native: {}
      };
      await adapter.setObjectNotExistsAsync("Custom", rootObj);
      existingObjects[customRootFullId] = { ...rootObj, _id: customRootFullId };
    }
  }
  for (const entry of validatedStates) {
    const { config: custom, stateId, luxId, parsedFactor, isWritable } = entry;
    const fullId = `${adapter.namespace}.${stateId}`;
    let role = "state";
    const targetType = custom.type === "datetime" ? "string" : custom.type;
    if (custom.type === "number") {
      role = "value";
    } else if (custom.type === "string") {
      role = "text";
    } else if (custom.type === "boolean") {
      role = isWritable ? "switch" : "sensor.switch";
    } else if (custom.type === "datetime") {
      role = "value.time";
    }
    const targetCommon = {
      name: custom.name,
      type: targetType,
      role,
      unit: custom.unit || "",
      read: true,
      write: isWritable
    };
    const targetNative = {
      luxId,
      source: custom.source,
      factor: parsedFactor,
      customType: custom.type
    };
    const objDef = {
      type: "state",
      common: targetCommon,
      native: targetNative
    };
    const existingObj = existingObjects[fullId];
    if (!existingObj) {
      await adapter.setObjectNotExistsAsync(stateId, objDef);
      existingObjects[fullId] = { ...objDef, _id: fullId };
    } else {
      const exCommon = existingObj.common || {};
      const exNative = existingObj.native || {};
      const needsUpdate = exCommon.name !== targetCommon.name || exCommon.type !== targetCommon.type || exCommon.role !== targetCommon.role || (typeof exCommon.unit === "string" ? exCommon.unit : "") !== targetCommon.unit || exCommon.read !== targetCommon.read || exCommon.write !== targetCommon.write || exNative.luxId !== targetNative.luxId || exNative.source !== targetNative.source || exNative.factor !== targetNative.factor || exNative.customType !== targetNative.customType;
      if (needsUpdate) {
        const mergedCommon = mergeCommonPreservingUserMetadata(exCommon, targetCommon);
        await safeExtendObject(adapter, stateId, { common: mergedCommon, native: targetNative });
        existingObj.common = { ...existingObj.common, ...mergedCommon };
        existingObj.native = { ...existingObj.native, ...targetNative };
        (0, import_logger.writeLog)(`[Custom] Properties of '${stateId}' updated (user metadata preserved).`, "debug", adapter);
      }
    }
    adapter.createdStates.add(stateId);
    if (isWritable) {
      adapter.subscribeStates(stateId);
    }
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  cleanupCustomStates,
  cleanupEmptyFolders,
  cleanupStates,
  ensureAllObjectsExist,
  ensureCustomObjectsExist,
  getValidatedCustomStates,
  isProtectedDynamicId,
  isStateEnabled,
  migrateObsoleteManagerObjects,
  parseCustomFactor,
  parseCustomFactorStrict,
  sanitizeName,
  validateCustomStates
});
//# sourceMappingURL=objectManager.js.map
