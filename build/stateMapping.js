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
var stateMapping_exports = {};
__export(stateMapping_exports, {
  DYNAMIC_STATE_SCHEMA: () => DYNAMIC_STATE_SCHEMA,
  STATE_MAPPING: () => STATE_MAPPING,
  getAllKnownStatePaths: () => getAllKnownStatePaths,
  getDpPath: () => getDpPath,
  getLuxIdByKey: () => getLuxIdByKey,
  hasKnownStatePath: () => hasKnownStatePath,
  isKnownStateKey: () => isKnownStateKey,
  isUiWritableForChannel: () => isUiWritableForChannel,
  resolveModbusProtocolSupport: () => resolveModbusProtocolSupport,
  resolveStateCapability: () => resolveStateCapability,
  resolveWriteChannelContract: () => resolveWriteChannelContract,
  tryGetDpPath: () => tryGetDpPath
});
module.exports = __toCommonJS(stateMapping_exports);
var import_actions = require("./mapping/actions");
var import_info = require("./mapping/info");
var import_settings = require("./mapping/settings");
var import_tablesInfo = require("./mapping/tablesInfo");
var import_tablesSettings = require("./mapping/tablesSettings");
const PLACEHOLDER_NATIVE_IDS = /* @__PURE__ */ new Set([3e3, 9991, 9992, 9993, 9994, 9995, 9996, 9997, 9999]);
const DYNAMIC_STATE_SCHEMA = [
  {
    path: "Information.16_Efficiency.Live.live_thermal_power",
    owner: "copManager",
    type: "number",
    role: "value.power",
    unit: "W",
    min: 0,
    max: 5e4,
    maxAgeSec: 300,
    write: false
  },
  {
    path: "Information.16_Efficiency.Live.live_electrical_power",
    owner: "copManager",
    type: "number",
    role: "value.power",
    unit: "W",
    min: 0,
    max: 3e4,
    maxAgeSec: 300,
    write: false
  },
  {
    path: "Information.16_Efficiency.Live.live_cop",
    owner: "copManager",
    type: "number",
    role: "value",
    min: 0,
    max: 15,
    maxAgeSec: 300,
    write: false
  },
  {
    path: "Information.16_Efficiency.Live.lifetime_jaz",
    owner: "copManager",
    type: "number",
    role: "value",
    min: 0,
    max: 15,
    write: false
  },
  {
    path: "Information.16_Efficiency.Live.lifetime_jaz_since",
    owner: "copManager",
    type: "string",
    role: "date",
    write: false
  },
  {
    path: "Information.16_Efficiency.Live.lifetime_cooling_eer",
    owner: "copManager",
    type: "number",
    role: "value",
    min: 0,
    max: 15,
    write: false
  },
  {
    path: "Information.16_Efficiency.Live.live_quality_json",
    owner: "copManager",
    type: "string",
    role: "json",
    write: false
  },
  {
    path: "Information.12_SystemInfo.dta_backup_status_json",
    owner: "dtaBackupManager",
    type: "string",
    role: "json",
    write: false
  },
  {
    path: "Information.12_SystemInfo.config_validation_json",
    owner: "configValidator",
    type: "string",
    role: "json",
    write: false
  },
  {
    path: "Information.12_SystemInfo.history_config_status_json",
    owner: "historyConfigurator",
    type: "string",
    role: "json",
    write: false
  },
  {
    path: "Information.12_SystemInfo.hup_status_json",
    owner: "hupManager",
    type: "string",
    role: "json",
    write: false
  },
  {
    path: "Information.12_SystemInfo.zip_status_json",
    owner: "zipManager",
    type: "string",
    role: "json",
    write: false
  },
  {
    path: "Information.12_SystemInfo.firmware_check_status_json",
    owner: "updateManager",
    type: "string",
    role: "json",
    write: false
  },
  {
    path: "Information.18_HeatingCircuits.is_stable_heating",
    owner: "heatingCircuitManager",
    type: "boolean",
    role: "indicator",
    write: false
  },
  {
    path: "Information.18_HeatingCircuits.last_stable_snapshot",
    owner: "heatingCircuitManager",
    type: "number",
    role: "value.time",
    write: false
  },
  {
    path: "Information.18_HeatingCircuits.avg_circuit_return",
    owner: "heatingCircuitManager",
    type: "number",
    role: "value.temperature",
    unit: "\xB0C",
    write: false
  },
  {
    path: "Information.18_HeatingCircuits.max_return_spread",
    owner: "heatingCircuitManager",
    type: "number",
    role: "value.temperature",
    unit: "K",
    write: false
  },
  {
    path: "Information.18_HeatingCircuits.calculated_total_flow_lpm",
    owner: "heatingCircuitManager",
    type: "number",
    role: "value",
    unit: "l/min",
    write: false
  },
  {
    path: "Information.18_HeatingCircuits.calculated_total_flow_lph",
    owner: "heatingCircuitManager",
    type: "number",
    role: "value",
    unit: "l/h",
    write: false
  },
  {
    path: "Information.18_HeatingCircuits.max_transit_time_min",
    owner: "heatingCircuitManager",
    type: "number",
    role: "value",
    unit: "min",
    write: false
  },
  {
    path: "Information.18_HeatingCircuits.effective_stabilize_min",
    owner: "heatingCircuitManager",
    type: "number",
    role: "value",
    unit: "min",
    write: false
  },
  {
    path: "Information.18_HeatingCircuits.circuits_summary_json",
    owner: "heatingCircuitManager",
    type: "string",
    role: "json",
    write: false
  }
];
const STATE_MAPPING = {
  ...import_info.INFO_MAPPING,
  ...import_settings.SETTINGS_MAPPING,
  ...import_tablesInfo.TABLESINFO_MAPPING,
  ...import_tablesSettings.TABLESSETTINGS_MAPPING,
  ...import_actions.ACTIONS_MAPPING
};
for (const key of Object.keys(STATE_MAPPING)) {
  const entry = STATE_MAPPING[key];
  if (!entry.luxWriteId && entry.capability !== "modbus_only") {
    entry.luxWriteId = key;
  }
}
function isKnownStateKey(key) {
  return typeof key === "string" && Object.prototype.hasOwnProperty.call(STATE_MAPPING, key);
}
function resolveStateCapability(def) {
  if (def.capability) {
    return def.capability;
  }
  if (def.isDerivedJson) {
    return "virtual";
  }
  const rawId = def.luxWriteId && /^\d+$/.test(def.luxWriteId.trim()) ? parseInt(def.luxWriteId.trim(), 10) : -1;
  if (def.modbus && (rawId < 0 || PLACEHOLDER_NATIVE_IDS.has(rawId))) {
    return "modbus_only";
  }
  if (def.isVirtual) {
    return "virtual";
  }
  if (def.modbus) {
    return "native_and_modbus";
  }
  return "native_only";
}
function resolveModbusProtocolSupport(def) {
  if (!def.modbus) {
    return "none";
  }
  if (def.modbus.protocolSupport) {
    return def.modbus.protocolSupport;
  }
  if (def.modbus.shiRegister !== void 0) {
    return def.modbus.register >= 1e4 ? "shi_only" : "legacy_and_shi";
  }
  return def.modbus.register >= 1e4 ? "shi_only" : "legacy_only";
}
function getDpPath(key) {
  if (!isKnownStateKey(key)) {
    throw new Error(`Kritischer Fehler: Datenpunkt-Schl\xFCssel '${String(key)}' existiert nicht im Mapping!`);
  }
  const def = STATE_MAPPING[key];
  return `${def.folder}.${key}`;
}
function tryGetDpPath(key) {
  if (!isKnownStateKey(key)) {
    return null;
  }
  const def = STATE_MAPPING[key];
  return `${def.folder}.${key}`;
}
function getLuxIdByKey(key) {
  if (!isKnownStateKey(key)) {
    return -1;
  }
  const entry = STATE_MAPPING[key];
  const capability = resolveStateCapability(entry);
  if (capability === "modbus_only" || capability === "virtual") {
    return -1;
  }
  if (entry.luxWriteId && /^\d+$/.test(entry.luxWriteId.trim())) {
    const parsed = parseInt(entry.luxWriteId.trim(), 10);
    if (Number.isFinite(parsed) && !PLACEHOLDER_NATIVE_IDS.has(parsed)) {
      return parsed;
    }
  }
  return -1;
}
function resolveWriteChannelContract(key) {
  if (!isKnownStateKey(key)) {
    return { kind: "read_only" };
  }
  const def = STATE_MAPPING[key];
  if (def.write !== true || def.isDerivedJson === true) {
    return { kind: "read_only" };
  }
  const capability = resolveStateCapability(def);
  if (capability === "virtual") {
    return { kind: "virtual_action", handlerRequired: true };
  }
  if (capability === "modbus_only" && def.modbus) {
    const protocolSupport = resolveModbusProtocolSupport(def);
    if (def.modbus.shiType === "input" && (def.modbus.register >= 1e4 || protocolSupport === "shi_only")) {
      return { kind: "read_only" };
    }
    return {
      kind: "modbus_only",
      modbus: def.modbus,
      protocolSupport: protocolSupport === "none" ? "legacy_only" : protocolSupport,
      allowNativeFallback: false
    };
  }
  const nativeId = getLuxIdByKey(key);
  if (capability === "native_and_modbus" && def.modbus && nativeId >= 0) {
    const protocolSupport = resolveModbusProtocolSupport(def);
    return {
      kind: "native_and_modbus",
      luxWriteId: nativeId,
      modbus: def.modbus,
      protocolSupport: protocolSupport === "none" ? "legacy_only" : protocolSupport
    };
  }
  if (nativeId >= 0) {
    return { kind: "native_only", luxWriteId: nativeId };
  }
  return { kind: "read_only" };
}
function isUiWritableForChannel(key, ctx) {
  const contract = resolveWriteChannelContract(key);
  if (contract.kind === "read_only") {
    return false;
  }
  if (ctx.operationMode === "readonly") {
    return key === "Dump_Raw_To_Log" || key === "Schreibe_Debug_Log" || key === "check_firmware";
  }
  if (contract.kind === "virtual_action") {
    return true;
  }
  const isModbusProtocolMatch = (support, shiType) => {
    if (!ctx.modbusAvailable) {
      return false;
    }
    if (ctx.modbusShiActive) {
      if (shiType === "input") {
        return false;
      }
      return support === "shi_only" || support === "legacy_and_shi";
    }
    return support === "legacy_only" || support === "legacy_and_shi";
  };
  if (contract.kind === "modbus_only") {
    return isModbusProtocolMatch(contract.protocolSupport, contract.modbus.shiType);
  }
  if (ctx.operationMode === "modbus" && ctx.modbusNoEepromWrites === true) {
    if (contract.kind === "native_only") {
      return false;
    }
    return isModbusProtocolMatch(contract.protocolSupport, contract.modbus.shiType);
  }
  return true;
}
function getAllKnownStatePaths() {
  const paths = /* @__PURE__ */ new Set();
  for (const key of Object.keys(STATE_MAPPING)) {
    paths.add(`${STATE_MAPPING[key].folder}.${key}`);
  }
  for (const dyn of DYNAMIC_STATE_SCHEMA) {
    paths.add(dyn.path);
  }
  return Array.from(paths).sort();
}
function hasKnownStatePath(statePath) {
  if (!statePath || typeof statePath !== "string") {
    return false;
  }
  if (DYNAMIC_STATE_SCHEMA.some((d) => d.path === statePath)) {
    return true;
  }
  const lastDot = statePath.lastIndexOf(".");
  if (lastDot <= 0) {
    return false;
  }
  const folder = statePath.slice(0, lastDot);
  const key = statePath.slice(lastDot + 1);
  return isKnownStateKey(key) && STATE_MAPPING[key].folder === folder;
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  DYNAMIC_STATE_SCHEMA,
  STATE_MAPPING,
  getAllKnownStatePaths,
  getDpPath,
  getLuxIdByKey,
  hasKnownStatePath,
  isKnownStateKey,
  isUiWritableForChannel,
  resolveModbusProtocolSupport,
  resolveStateCapability,
  resolveWriteChannelContract,
  tryGetDpPath
});
//# sourceMappingURL=stateMapping.js.map
