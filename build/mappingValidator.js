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
var mappingValidator_exports = {};
__export(mappingValidator_exports, {
  validateMappings: () => validateMappings
});
module.exports = __toCommonJS(mappingValidator_exports);
var import_actions = require("./mapping/actions");
var import_info = require("./mapping/info");
var import_settings = require("./mapping/settings");
var import_tablesInfo = require("./mapping/tablesInfo");
var import_tablesSettings = require("./mapping/tablesSettings");
const MAPPING_SOURCES = [
  { sourceName: "actions.ts", map: import_actions.ACTIONS_MAPPING },
  { sourceName: "info.ts", map: import_info.INFO_MAPPING },
  { sourceName: "settings.ts", map: import_settings.SETTINGS_MAPPING },
  { sourceName: "tablesInfo.ts", map: import_tablesInfo.TABLESINFO_MAPPING },
  { sourceName: "tablesSettings.ts", map: import_tablesSettings.TABLESSETTINGS_MAPPING }
];
function validateSingleEntry(sourceName, key, def, trackers, issues) {
  var _a, _b;
  const { seenKeys, seenLuxIds, seenModbusRegs, seenModbusConfigKeys } = trackers;
  const prevKeySource = seenKeys.get(key);
  if (prevKeySource) {
    issues.push({
      severity: "error",
      code: "DUPLICATE_KEY",
      key,
      message: `[${sourceName}] Duplicate state key '${key}' (already defined in ${prevKeySource}).`
    });
  } else {
    seenKeys.set(key, sourceName);
  }
  if (!def.isVirtual && def.luxWriteId) {
    const trimmedId = def.luxWriteId.trim();
    const ns = (_a = def.dataSource) != null ? _a : "default";
    const idBucket = `${ns}:${trimmedId}`;
    const prevId = seenLuxIds.get(idBucket);
    if (prevId) {
      issues.push({
        severity: "warn",
        code: "DUPLICATE_LUX_WRITE_ID",
        key,
        message: `[${sourceName}] Duplicate luxWriteId '${trimmedId}' (${ns}) on '${key}' (also used by '${prevId.key}' in ${prevId.source}).`
      });
    } else {
      seenLuxIds.set(idBucket, { key, source: sourceName });
    }
    if (/^\d+$/.test(trimmedId) && Number(trimmedId) >= 9e3) {
      issues.push({
        severity: "warn",
        code: "PLACEHOLDER_LUX_WRITE_ID",
        key,
        message: `[${sourceName}] Placeholder luxWriteId '${trimmedId}' on '${key}' \u2014 verify if a real hardware ID is needed.`
      });
    }
  }
  if (def.modbus) {
    const regKey = `${def.modbus.type}:${def.modbus.register}`;
    const prevReg = seenModbusRegs.get(regKey);
    if (prevReg) {
      issues.push({
        severity: "warn",
        code: "DUPLICATE_MODBUS_REGISTER",
        key,
        message: `[${sourceName}] Duplicate Modbus ${regKey} on '${key}' (also used by '${prevReg.key}' in ${prevReg.source}).`
      });
    } else {
      seenModbusRegs.set(regKey, { key, source: sourceName });
    }
    if (def.modbus.configKey) {
      const prevCfg = seenModbusConfigKeys.get(def.modbus.configKey);
      if (prevCfg) {
        issues.push({
          severity: "warn",
          code: "DUPLICATE_MODBUS_CONFIG_KEY",
          key,
          message: `[${sourceName}] Duplicate Modbus configKey '${def.modbus.configKey}' on '${key}' (also used by '${prevCfg.key}' in ${prevCfg.source}).`
        });
      } else {
        seenModbusConfigKeys.set(def.modbus.configKey, { key, source: sourceName });
      }
    }
    if (def.modbus.shiRegister !== void 0) {
      const shiKey = `shi:${(_b = def.modbus.shiType) != null ? _b : def.modbus.type}:${def.modbus.shiRegister}`;
      const prevShi = seenModbusRegs.get(shiKey);
      if (prevShi) {
        issues.push({
          severity: "warn",
          code: "DUPLICATE_MODBUS_REGISTER",
          key,
          message: `[${sourceName}] Duplicate Modbus ${shiKey} on '${key}' (also used by '${prevShi.key}' in ${prevShi.source}).`
        });
      } else {
        seenModbusRegs.set(shiKey, { key, source: sourceName });
      }
    }
  }
  if (def.write === false && typeof def.role === "string" && def.role.startsWith("level")) {
    issues.push({
      severity: "warn",
      code: "READONLY_LEVEL_ROLE",
      key,
      message: `[${sourceName}] State '${key}' has write=false but role '${def.role}' (consider role 'value').`
    });
  }
  if (!def.isVirtual && def.type === "number" && def.unit === "A" && def.factor === void 0) {
    issues.push({
      severity: "warn",
      code: "MISSING_FACTOR_CANDIDATE",
      key,
      message: `[${sourceName}] State '${key}' has unit 'A' without explicit factor \u2014 verify hardware scaling.`
    });
  }
  if (typeof def.name === "object" && def.name !== null && def.name.en && !def.name.de) {
    issues.push({
      severity: "warn",
      code: "MISSING_DE_TRANSLATION",
      key,
      message: `[${sourceName}] State '${key}' defines English name '${def.name.en}' without German 'de' translation.`
    });
  }
}
function validateMappings() {
  const issues = [];
  const trackers = {
    seenKeys: /* @__PURE__ */ new Map(),
    seenLuxIds: /* @__PURE__ */ new Map(),
    seenModbusRegs: /* @__PURE__ */ new Map(),
    seenModbusConfigKeys: /* @__PURE__ */ new Map()
  };
  let totalStates = 0;
  for (const { sourceName, map } of MAPPING_SOURCES) {
    for (const [key, def] of Object.entries(map)) {
      totalStates++;
      validateSingleEntry(sourceName, key, def, trackers, issues);
    }
  }
  const errors = issues.filter((i) => i.severity === "error");
  const warnings = issues.filter((i) => i.severity === "warn");
  return {
    ok: errors.length === 0,
    errors,
    warnings,
    totalStates
  };
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  validateMappings
});
//# sourceMappingURL=mappingValidator.js.map
