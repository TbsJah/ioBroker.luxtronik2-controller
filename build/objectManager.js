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
  isStateEnabled: () => isStateEnabled,
  parseCustomFactor: () => parseCustomFactor,
  sanitizeName: () => sanitizeName
});
module.exports = __toCommonJS(objectManager_exports);
var import_logger = require("./logger");
var import_stateMapping = require("./stateMapping");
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
function isProtectedDynamicId(localId) {
  if (PROTECTED_DYNAMIC_ROOTS.has(localId)) {
    return true;
  }
  return PROTECTED_DYNAMIC_PREFIXES.some((prefix) => localId.startsWith(prefix));
}
function parseCustomFactor(rawFactor) {
  if (typeof rawFactor === "number") {
    return isFinite(rawFactor) && rawFactor !== 0 ? rawFactor : 1;
  }
  if (typeof rawFactor !== "string") {
    return 1;
  }
  const cleaned = rawFactor.trim().replace(",", ".");
  if (!cleaned) {
    return 1;
  }
  if (cleaned.includes("/")) {
    const [numStr, denStr] = cleaned.split("/");
    const num = parseFloat(numStr);
    const den = parseFloat(denStr);
    if (isFinite(num) && isFinite(den) && num !== 0 && den !== 0) {
      return num / den;
    }
    return 1;
  }
  const parsed = parseFloat(cleaned);
  return isFinite(parsed) && parsed !== 0 ? parsed : 1;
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
function getValidatedCustomStates(rawCustomStates, options = {}) {
  if (!Array.isArray(rawCustomStates)) {
    return [];
  }
  const result = [];
  const seenCustomIds = /* @__PURE__ */ new Map();
  for (const entry of rawCustomStates) {
    const custom = entry;
    if (!custom || !custom.active || typeof custom.luxId !== "number" && typeof custom.luxId !== "string" || typeof custom.name !== "string" || !custom.name.trim()) {
      continue;
    }
    const rawLuxId = String(custom.luxId).trim();
    if (!/^\d+$/.test(rawLuxId)) {
      continue;
    }
    const luxId = Number(rawLuxId);
    if (!Number.isSafeInteger(luxId)) {
      continue;
    }
    const sanitized = sanitizeName(custom.name);
    if (!sanitized) {
      if (options.logWarnings) {
        (0, import_logger.writeLog)(
          `[Custom] Skipping custom datapoint '${custom.name}' because sanitized ID is empty.`,
          "warn",
          options.adapter
        );
      }
      continue;
    }
    const stateId = `Custom.${sanitized}`;
    const prevName = seenCustomIds.get(stateId);
    if (prevName !== void 0) {
      if (options.logWarnings) {
        (0, import_logger.writeLog)(
          `[Custom] Naming collision detected: '${custom.name}' and '${prevName}' both resolve to '${stateId}'. Skipping duplicate entry!`,
          "warn",
          options.adapter
        );
      }
      continue;
    }
    seenCustomIds.set(stateId, custom.name);
    const parsedFactor = custom.factor !== void 0 && custom.factor !== null && custom.factor !== "" ? parseCustomFactor(custom.factor) : null;
    result.push({
      config: custom,
      sanitized,
      stateId,
      luxId,
      parsedFactor
    });
  }
  return result;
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
  const parts = definition.folder.split(".");
  const mainCategory = parts.length > 1 ? `${parts[0]}.${parts[1]}` : parts[0];
  const catId = mainCategory.replace(/[^a-zA-Z0-9]/g, "_").toLowerCase();
  const masterKey = `sync_category_${catId}`;
  if (Object.prototype.hasOwnProperty.call(config, masterKey) && (config[masterKey] === false || String(config[masterKey]) === "false")) {
    return false;
  }
  const configKey = `sync_${key}`;
  if (Object.prototype.hasOwnProperty.call(config, configKey) && (config[configKey] === false || String(config[configKey]) === "false")) {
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
async function cleanupStates(adapter, cachedObjects) {
  const config = adapter.config;
  const activeStateIds = /* @__PURE__ */ new Set();
  for (const [key, definition] of Object.entries(import_stateMapping.STATE_MAPPING)) {
    if (isStateEnabled(key, definition, config, adapter.currentVisibilities || [])) {
      activeStateIds.add(`${definition.folder}.${key}`);
    }
  }
  try {
    const objects = cachedObjects != null ? cachedObjects : await adapter.getAdapterObjectsAsync();
    let deletedCount = 0;
    for (const fullId in objects) {
      const obj = objects[fullId];
      if (obj && obj.type === "state") {
        const localId = fullId.replace(`${adapter.namespace}.`, "");
        if (isProtectedDynamicId(localId)) {
          continue;
        }
        if (!activeStateIds.has(localId)) {
          try {
            await adapter.delStateAsync(localId);
          } catch {
          }
          try {
            await adapter.delObjectAsync(localId);
          } catch {
          }
          delete objects[fullId];
          adapter.createdStates.delete(localId);
          (0, import_logger.writeLog)(`Datapoint '${localId}' rigorously removed.`, "debug", adapter);
          deletedCount++;
        }
      }
    }
    if (deletedCount > 0) {
      (0, import_logger.writeLog)(`${deletedCount} old datapoints cleaned up.`, "info", adapter);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`Error cleaning up old datapoints: ${msg}`, "error", adapter);
  }
}
async function cleanupEmptyFolders(adapter, cachedObjects) {
  try {
    const objects = cachedObjects != null ? cachedObjects : await adapter.getAdapterObjectsAsync();
    const folderIds = Object.keys(objects).filter((id) => {
      var _a;
      const type = (_a = objects[id]) == null ? void 0 : _a.type;
      return type === "channel" || type === "folder" || type === "device";
    });
    folderIds.sort((a, b) => b.length - a.length);
    let deletedCount = 0;
    for (const fullId of folderIds) {
      if (fullId === adapter.namespace) {
        continue;
      }
      const localId = fullId.replace(`${adapter.namespace}.`, "");
      if (isProtectedDynamicId(localId)) {
        continue;
      }
      const prefix = `${fullId}.`;
      const hasChildren = Object.keys(objects).some((id) => id.startsWith(prefix));
      if (!hasChildren) {
        try {
          await adapter.delObjectAsync(localId);
        } catch {
        }
        delete objects[fullId];
        (0, import_logger.writeLog)(`Empty folder '${localId}' cleaned up.`, "debug", adapter);
        deletedCount++;
      }
    }
    if (deletedCount > 0) {
      (0, import_logger.writeLog)(`${deletedCount} empty folders removed from object tree.`, "info", adapter);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`Error cleaning up empty folders: ${msg}`, "error", adapter);
  }
}
async function cleanupCustomStates(adapter, cachedObjects) {
  const validated = getValidatedCustomStates(adapter.config.custom_states);
  const activeIds = new Set(validated.map((v) => v.stateId));
  try {
    const objects = cachedObjects != null ? cachedObjects : await adapter.getAdapterObjectsAsync();
    let deletedCount = 0;
    for (const id in objects) {
      if (id.startsWith(`${adapter.namespace}.Custom.`)) {
        const shortId = id.replace(`${adapter.namespace}.`, "");
        if (shortId === "Custom") {
          continue;
        }
        if (!activeIds.has(shortId)) {
          try {
            await adapter.delStateAsync(shortId);
          } catch {
          }
          try {
            await adapter.delObjectAsync(shortId);
          } catch {
          }
          delete objects[id];
          adapter.createdStates.delete(shortId);
          (0, import_logger.writeLog)(`Custom datapoint '${shortId}' removed.`, "debug", adapter);
          deletedCount++;
        }
      }
    }
    if (deletedCount > 0) {
      (0, import_logger.writeLog)(`${deletedCount} custom values cleaned up.`, "info", adapter);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`Error cleaning up custom values: ${msg}`, "error", adapter);
  }
}
async function ensureAllObjectsExist(adapter, cachedObjects) {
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
      let targetType = definition.type === "json" ? "string" : definition.type;
      if (definition.role && ["value.datetime", "value.time", "date"].includes(definition.role)) {
        targetType = "string";
      }
      let resolvedStates = void 0;
      if (definition.states) {
        if ("en" in definition.states || "de" in definition.states) {
          resolvedStates = definition.states[lang] || definition.states.en;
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
      const isWritableState = Boolean(definition.write || isModbusEnabled);
      const commonDef = {
        name: finalName,
        type: targetType,
        role: definition.role,
        unit: definition.unit || "",
        read: definition.role === "button" ? false : true,
        write: isWritableState,
        min: definition.min,
        max: definition.max,
        states: resolvedStates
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
        let needsUpdate = false;
        const existingCommon = existingObj.common;
        if (existingCommon.type !== targetType || existingCommon.role !== definition.role || (existingCommon.unit || "") !== (definition.unit || "") || JSON.stringify(existingCommon.name) !== JSON.stringify(commonDef.name) || existingCommon.read !== commonDef.read || existingCommon.write !== isWritableState || existingCommon.min !== definition.min || existingCommon.max !== definition.max || JSON.stringify(existingCommon.states) !== JSON.stringify(resolvedStates)) {
          needsUpdate = true;
        }
        if (needsUpdate) {
          await adapter.extendObject(stateId, { type: "state", common: commonDef });
          existingObj.common = { ...existingObj.common, ...commonDef };
          (0, import_logger.writeLog)(`Properties of '${stateId}' synchronized (Repair).`, "debug", adapter);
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
    const { config: custom, stateId, luxId, parsedFactor } = entry;
    const fullId = `${adapter.namespace}.${stateId}`;
    let role = "state";
    const targetType = custom.type === "datetime" ? "string" : custom.type;
    const isWritable = custom.source === "parameter";
    if (custom.type === "number") {
      role = "value";
    } else if (custom.type === "string") {
      role = "text";
    } else if (custom.type === "boolean") {
      role = isWritable ? "switch" : "sensor.switch";
    } else if (custom.type === "datetime") {
      role = "value.time";
    }
    const objDef = {
      type: "state",
      common: {
        name: custom.name,
        type: targetType,
        role,
        unit: custom.unit || "",
        read: true,
        write: isWritable
      },
      native: {
        luxId,
        source: custom.source,
        factor: parsedFactor,
        customType: custom.type
      }
    };
    const existingObj = existingObjects[fullId];
    if (!existingObj) {
      await adapter.setObjectNotExistsAsync(stateId, objDef);
      existingObjects[fullId] = { ...objDef, _id: fullId };
    } else {
      const exCommon = existingObj.common || {};
      const exNative = existingObj.native || {};
      const needsUpdate = exCommon.name !== objDef.common.name || exCommon.type !== objDef.common.type || exCommon.role !== objDef.common.role || (exCommon.unit || "") !== objDef.common.unit || exCommon.read !== objDef.common.read || exCommon.write !== objDef.common.write || exNative.luxId !== objDef.native.luxId || exNative.source !== objDef.native.source || exNative.factor !== objDef.native.factor || exNative.customType !== objDef.native.customType;
      if (needsUpdate) {
        await adapter.extendObject(stateId, { common: objDef.common, native: objDef.native });
        existingObj.common = { ...existingObj.common, ...objDef.common };
        existingObj.native = { ...existingObj.native, ...objDef.native };
        (0, import_logger.writeLog)(`[Custom] Properties of '${stateId}' updated.`, "debug", adapter);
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
  isStateEnabled,
  parseCustomFactor,
  sanitizeName
});
//# sourceMappingURL=objectManager.js.map
