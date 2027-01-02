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
  ALLOWED_WEB_COMPATIBILITY_PATHS: () => ALLOWED_WEB_COMPATIBILITY_PATHS,
  STANDARD_WEB_COMPONENT_STATE_PATHS: () => STANDARD_WEB_COMPONENT_STATE_PATHS,
  validateMappings: () => validateMappings,
  validateWebStatePaths: () => validateWebStatePaths
});
module.exports = __toCommonJS(mappingValidator_exports);
var import_actions = require("./mapping/actions");
var import_info = require("./mapping/info");
var import_settings = require("./mapping/settings");
var import_tablesInfo = require("./mapping/tablesInfo");
var import_tablesSettings = require("./mapping/tablesSettings");
var import_stateMapping = require("./stateMapping");
const RESERVED_PROTOCOL_WRITE_IDS = /* @__PURE__ */ new Set([3e3, 3001, 3002, 3003, 3004, 3005]);
const DEFAULT_MAPPING_SOURCES = [
  { sourceName: "actions.ts", map: import_actions.ACTIONS_MAPPING },
  { sourceName: "info.ts", map: import_info.INFO_MAPPING },
  { sourceName: "settings.ts", map: import_settings.SETTINGS_MAPPING },
  { sourceName: "tablesInfo.ts", map: import_tablesInfo.TABLESINFO_MAPPING },
  { sourceName: "tablesSettings.ts", map: import_tablesSettings.TABLESSETTINGS_MAPPING }
];
const ALLOWED_WEB_COMPATIBILITY_PATHS = [
  {
    path: "Information.12_SystemInfo.modbus_status_json",
    canonicalPath: "Information.12_SystemInfo.modbus_status_json",
    reason: "Dynamic diagnostics state published on demand by ModbusManager."
  },
  {
    path: "Information.12_SystemInfo.notification_status_json",
    canonicalPath: "Information.12_SystemInfo.notification_status_json",
    reason: "Dynamic diagnostics state published on demand by NotificationManager."
  }
];
const STANDARD_WEB_COMPONENT_STATE_PATHS = [
  "Information.01_Temperatures.temperature_supply",
  "Information.01_Temperatures.temperature_return",
  "Information.01_Temperatures.temperature_target_return",
  "Information.01_Temperatures.temperature_outside",
  "Information.01_Temperatures.Warmwassertemperatur_Ist",
  "Information.01_Temperatures.Warmwassertemperatur_Soll",
  "Information.03_Outputs.VD1out",
  "Information.03_Outputs.HUPout",
  "Information.03_Outputs.ZIPout",
  "Information.03_Outputs.Virtual_ZIP_Status",
  "Information.03_Outputs.Virtual_ZIP_Remaining_Time",
  "Information.06_ErrorLog.Fehlerspeicher",
  "Information.07_Outages.Abschaltungen",
  "Information.08_OperatingState.WP_BZ_akt",
  "Information.08_OperatingState.decision_log_json",
  "Information.08_OperatingState.cycle_optimization_active",
  "Information.08_OperatingState.adapter_override_state",
  "Information.11_Tables.Heating.heatingOperationTimerTableWeek",
  "Information.11_Tables.HotWater.hotWaterTableWeek",
  "Information.11_Tables.Circulation.hotWaterCircPumpTimerTableWeek",
  "Information.12_SystemInfo.current_heat_output",
  "Information.12_SystemInfo.current_power_consumption",
  "Information.12_SystemInfo.write_cycles_today",
  "Information.16_Efficiency.Total.cop_total_today",
  "Information.16_Efficiency.Costs.cost_summary_json",
  "Information.16_Efficiency.Live.live_thermal_power",
  "Information.16_Efficiency.Live.live_electrical_power",
  "Information.16_Efficiency.Live.live_cop",
  "Information.16_Efficiency.Live.live_quality_json",
  "Information.17_PV_Surplus.pv_boost_active",
  "Information.17_PV_Surplus.pv_status_json",
  "Information.18_HeatingCircuits.circuits_summary_json",
  "Settings.02_Heating.heating_curve_end_point",
  "Settings.02_Heating.heating_curve_parallel_offset",
  "Settings.02_Heating.heating_temperature",
  "Settings.02_Heating.thresholdHeatingLimit",
  "Settings.03_HotWater.temperature_hot_water_target",
  "Settings.07_Tables.heatingOperationTimerTableSelected",
  "Settings.07_Tables.hotWaterOperationTimerTableSelected",
  "Settings.07_Tables.hotWaterCircPumpTimerTableSelected",
  "Actions.Activate_Zip",
  "Actions.action_last_result_json"
];
const EXPECTED_UNITS_BY_ROLE = {
  "value.temperature": ["\xB0C", "K"],
  "level.temperature": ["\xB0C", "K"],
  "value.power": ["W", "kW"],
  "value.power.consumption": ["W", "kW"],
  "value.energy.consumed": ["kWh", "Wh"],
  "level.voltage": ["V"],
  "value.pressure": ["bar"]
};
function parseStrictUint(raw) {
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) ? parsed : null;
}
function validateSingleEntry(sourceName, key, def, trackers, issues) {
  const { seenKeys, seenLuxIds, seenModbusRegs, seenModbusConfigKeys } = trackers;
  const capability = (0, import_stateMapping.resolveStateCapability)(def);
  const numericLuxId = parseStrictUint(def.luxWriteId);
  const prevKeySource = seenKeys.get(key);
  if (prevKeySource) {
    issues.push({
      severity: "error",
      category: "schema_error",
      code: "DUPLICATE_KEY",
      key,
      message: `[${sourceName}] Duplicate state key '${key}' (already defined in ${prevKeySource}).`
    });
  } else {
    seenKeys.set(key, sourceName);
  }
  if (def.capability === "modbus_only") {
    if (!def.modbus) {
      issues.push({
        severity: "error",
        category: "dangerous_write_path",
        code: "MODBUS_ONLY_MISSING_MODBUS",
        key,
        message: `[${sourceName}] State '${key}' is marked capability='modbus_only' but defines no modbus register.`
      });
    }
    if (numericLuxId !== null) {
      issues.push({
        severity: "error",
        category: "dangerous_write_path",
        code: "MODBUS_ONLY_WITH_NATIVE_ID",
        key,
        message: `[${sourceName}] Modbus-only state '${key}' must not define numeric luxWriteId '${numericLuxId}' (prevents B01 native TCP fallback).`
      });
    }
  }
  if (def.isVirtual === true && def.write === true && numericLuxId !== null) {
    issues.push({
      severity: "error",
      category: "dangerous_write_path",
      code: "VIRTUAL_WITH_NUMERIC_WRITE_ID",
      key,
      message: `[${sourceName}] Writable virtual action/state '${key}' must not define numeric luxWriteId '${numericLuxId}'.`
    });
  }
  if (def.isDerivedJson === true && def.write === true) {
    issues.push({
      severity: "error",
      category: "dangerous_write_path",
      code: "DERIVED_JSON_WRITABLE",
      key,
      message: `[${sourceName}] Derived JSON state '${key}' must be read-only (write: false).`
    });
  }
  if (numericLuxId !== null) {
    const isReservedOrPlaceholder = numericLuxId >= 9e3 || RESERVED_PROTOCOL_WRITE_IDS.has(numericLuxId);
    if (isReservedOrPlaceholder) {
      issues.push({
        severity: def.write === true ? "error" : "warn",
        category: def.write === true ? "dangerous_write_path" : "unverified",
        code: "PLACEHOLDER_LUX_WRITE_ID",
        key,
        message: `[${sourceName}] State '${key}' uses placeholder/reserved numeric luxWriteId '${numericLuxId}' (B01 / >= 9000 risk).`
      });
    }
  }
  if (def.write === true && (capability === "native_only" || capability === "native_and_modbus") && numericLuxId === null) {
    issues.push({
      severity: "error",
      category: "dangerous_write_path",
      code: "NATIVE_WRITABLE_MISSING_ID",
      key,
      message: `[${sourceName}] Writable native state '${key}' (${capability}) is missing a valid numeric luxWriteId.`
    });
  }
  if (!def.isVirtual && def.capability !== "modbus_only" && def.luxWriteId) {
    const trimmedId = def.luxWriteId.trim();
    const ns = def.dataSource ?? "default";
    const idBucket = `${ns}:${trimmedId}`;
    const prevId = seenLuxIds.get(idBucket);
    if (prevId) {
      issues.push({
        severity: "warn",
        category: "intentional_alias",
        code: "DUPLICATE_LUX_WRITE_ID",
        key,
        message: `[${sourceName}] Duplicate luxWriteId '${trimmedId}' (${ns}) on '${key}' (also used by '${prevId.key}' in ${prevId.source}).`
      });
    } else {
      seenLuxIds.set(idBucket, { key, source: sourceName });
    }
  }
  if (!def.isVirtual && def.capability !== "modbus_only" && numericLuxId !== null && !def.dataSource) {
    issues.push({
      severity: "warn",
      category: "unverified",
      code: "MISSING_DATASOURCE",
      key,
      message: `[${sourceName}] Non-virtual state '${key}' has numeric luxWriteId '${numericLuxId}' without explicit dataSource.`
    });
  }
  if (def.modbus) {
    const resolvedProto = (0, import_stateMapping.resolveModbusProtocolSupport)(def);
    const isDirectShiInput = def.modbus.shiType === "input" && (def.modbus.register >= 1e4 || resolvedProto === "shi_only");
    if (isDirectShiInput && def.write === true) {
      issues.push({
        severity: "error",
        category: "dangerous_write_path",
        code: "MODBUS_PROTOCOL_MISMATCH",
        key,
        message: `[${sourceName}] State '${key}' maps to read-only SHI input register ${def.modbus.shiRegister ?? def.modbus.register} (FC04) but sets write=true.`
      });
    }
    if (def.modbus.shiBitMask !== void 0 && (!Number.isInteger(def.modbus.shiBitMask) || def.modbus.shiBitMask <= 0 || def.modbus.shiBitMask > 65535)) {
      issues.push({
        severity: "error",
        category: "schema_error",
        code: "MODBUS_PROTOCOL_MISMATCH",
        key,
        message: `[${sourceName}] State '${key}' defines invalid shiBitMask (${String(def.modbus.shiBitMask)}; expected integer 1..65535).`
      });
    }
    const bitSuffix = def.modbus.shiBitMask !== void 0 ? `:bit${def.modbus.shiBitMask}` : "";
    const effectiveRegType = def.modbus.register >= 1e4 && def.modbus.shiType ? def.modbus.shiType : def.modbus.type;
    const regKey = `${effectiveRegType}:${def.modbus.register}${bitSuffix}`;
    const prevReg = seenModbusRegs.get(regKey);
    if (prevReg) {
      issues.push({
        severity: "warn",
        category: "intentional_alias",
        code: "DUPLICATE_MODBUS_REGISTER",
        key,
        message: `[${sourceName}] Duplicate Modbus ${regKey} on '${key}' (also used by '${prevReg.key}' in ${prevReg.source}).`
      });
    } else {
      seenModbusRegs.set(regKey, { key, source: sourceName });
    }
    if (def.modbus.configKey) {
      const effectiveShiType = def.modbus.shiType ?? def.modbus.type;
      const prevCfg = seenModbusConfigKeys.get(def.modbus.configKey);
      const isDerivedBitOnSameRegister = def.modbus.shiBitMask !== void 0 && prevCfg !== void 0 && prevCfg.register === def.modbus.register && prevCfg.shiType === effectiveShiType;
      if (prevCfg && !isDerivedBitOnSameRegister) {
        issues.push({
          severity: "warn",
          category: "intentional_alias",
          code: "DUPLICATE_MODBUS_CONFIG_KEY",
          key,
          message: `[${sourceName}] Duplicate Modbus configKey '${def.modbus.configKey}' on '${key}' (also used by '${prevCfg.key}' in ${prevCfg.source}).`
        });
      } else if (!prevCfg) {
        seenModbusConfigKeys.set(def.modbus.configKey, {
          key,
          source: sourceName,
          register: def.modbus.register,
          shiType: effectiveShiType
        });
      }
    }
    if (def.modbus.shiRegister !== void 0) {
      const shiKey = `shi:${def.modbus.shiType ?? def.modbus.type}:${def.modbus.shiRegister}${bitSuffix}`;
      const prevShi = seenModbusRegs.get(shiKey);
      if (prevShi) {
        issues.push({
          severity: "warn",
          category: "intentional_alias",
          code: "DUPLICATE_MODBUS_REGISTER",
          key,
          message: `[${sourceName}] Duplicate Modbus ${shiKey} on '${key}' (also used by '${prevShi.key}' in ${prevShi.source}).`
        });
      } else {
        seenModbusRegs.set(shiKey, { key, source: sourceName });
      }
    }
    if (!def.modbus.protocolSupport) {
      issues.push({
        severity: "warn",
        category: "unverified",
        code: "MISSING_MODBUS_PROTOCOL_SUPPORT",
        key,
        message: `[${sourceName}] Modbus mapping on '${key}' omits explicit protocolSupport ('legacy_only' | 'shi_only' | 'legacy_and_shi').`
      });
    }
    if (resolvedProto === "shi_only" && def.modbus.shiRegister === void 0 && def.modbus.register < 1e4 || resolvedProto === "legacy_and_shi" && def.modbus.shiRegister === void 0 || def.modbus.shiModeRegister !== void 0 && def.modbus.shiModeValue === void 0) {
      issues.push({
        severity: "error",
        category: "schema_error",
        code: "MODBUS_PROTOCOL_MISMATCH",
        key,
        message: `[${sourceName}] Inconsistent Modbus Legacy/SHI declaration on '${key}' (protocolSupport='${resolvedProto}', register=${def.modbus.register}, shiRegister=${String(def.modbus.shiRegister)}).`
      });
    }
  }
  if (def.min !== void 0 && !Number.isFinite(def.min)) {
    issues.push({
      severity: "error",
      category: "schema_error",
      code: "INVALID_BOUNDS",
      key,
      message: `[${sourceName}] State '${key}' defines non-finite min bound (${String(def.min)}).`
    });
  }
  if (def.max !== void 0 && !Number.isFinite(def.max)) {
    issues.push({
      severity: "error",
      category: "schema_error",
      code: "INVALID_BOUNDS",
      key,
      message: `[${sourceName}] State '${key}' defines non-finite max bound (${String(def.max)}).`
    });
  }
  if (def.min !== void 0 && def.max !== void 0 && Number.isFinite(def.min) && Number.isFinite(def.max) && def.min > def.max) {
    issues.push({
      severity: "error",
      category: "schema_error",
      code: "INVALID_BOUNDS",
      key,
      message: `[${sourceName}] State '${key}' has inverted bounds (min=${def.min} > max=${def.max}).`
    });
  }
  if (def.factor !== void 0 && (!Number.isFinite(def.factor) || def.factor <= 0)) {
    issues.push({
      severity: "error",
      category: "schema_error",
      code: "INVALID_FACTOR",
      key,
      message: `[${sourceName}] State '${key}' defines invalid scaling factor (${String(def.factor)}; must be finite and > 0).`
    });
  }
  if (def.isDurationFormat === true && def.type !== "string") {
    issues.push({
      severity: "error",
      category: "schema_error",
      code: "INVALID_TIME_SEMANTICS",
      key,
      message: `[${sourceName}] State '${key}' sets isDurationFormat=true but type='${def.type}' (expected 'string').`
    });
  }
  if (def.timeSemantics === "clock_time" && (def.min !== void 0 && def.min < 0 || def.max !== void 0 && def.max > 86400)) {
    issues.push({
      severity: "error",
      category: "schema_error",
      code: "INVALID_TIME_SEMANTICS",
      key,
      message: `[${sourceName}] Clock-time state '${key}' exceeds 0..86400 s day range (min=${String(def.min)}, max=${String(def.max)}).`
    });
  }
  const expectedUnits = EXPECTED_UNITS_BY_ROLE[def.role];
  if (expectedUnits && (!def.unit || !expectedUnits.includes(def.unit))) {
    issues.push({
      severity: "warn",
      category: "unverified",
      code: "MISSING_UNIT_FOR_MEASUREMENT",
      key,
      message: `[${sourceName}] State '${key}' has role '${def.role}' with unit '${def.unit ?? ""}' (expected one of: ${expectedUnits.join(", ")}).`
    });
  }
  if (def.write === false && typeof def.role === "string" && def.role.startsWith("level")) {
    issues.push({
      severity: "warn",
      category: "unverified",
      code: "READONLY_LEVEL_ROLE",
      key,
      message: `[${sourceName}] State '${key}' has write=false but role '${def.role}' (consider role 'value').`
    });
  }
  if (!def.isVirtual && def.type === "number" && def.unit === "A" && def.factor === void 0) {
    issues.push({
      severity: "warn",
      category: "unverified",
      code: "MISSING_FACTOR_CANDIDATE",
      key,
      message: `[${sourceName}] State '${key}' has unit 'A' without explicit factor \u2014 verify hardware scaling.`
    });
  }
  if (typeof def.availabilityNote === "string" && /hardware verification required/i.test(def.availabilityNote)) {
    issues.push({
      severity: "warn",
      category: "unverified",
      code: "UNVERIFIED_HARDWARE_REGISTER",
      key,
      message: `[${sourceName}] State '${key}' is marked as hardware-unverified (${def.availabilityNote}).`
    });
  }
  if (typeof def.name === "object" && def.name !== null && def.name.en && !def.name.de) {
    issues.push({
      severity: "warn",
      category: "unverified",
      code: "MISSING_DE_TRANSLATION",
      key,
      message: `[${sourceName}] State '${key}' defines English name '${def.name.en}' without German 'de' translation.`
    });
  }
}
function validateDynamicStateContracts(dynamicStates, issues) {
  const seenDynamicPaths = /* @__PURE__ */ new Set();
  for (const entry of dynamicStates) {
    if (!entry.path || typeof entry.path !== "string") {
      issues.push({
        severity: "error",
        category: "schema_error",
        code: "INVALID_DYNAMIC_STATE_CONTRACT",
        key: String(entry.path),
        message: "[dynamicSchema] Dynamic state contract is missing a valid relative path."
      });
      continue;
    }
    if (seenDynamicPaths.has(entry.path)) {
      issues.push({
        severity: "error",
        category: "schema_error",
        code: "DUPLICATE_DYNAMIC_STATE_PATH",
        key: entry.path,
        message: `[dynamicSchema] Duplicate dynamic state path '${entry.path}'.`
      });
    } else {
      seenDynamicPaths.add(entry.path);
    }
    if (entry.min !== void 0 && entry.max !== void 0 && (!Number.isFinite(entry.min) || !Number.isFinite(entry.max) || entry.min > entry.max)) {
      issues.push({
        severity: "error",
        category: "schema_error",
        code: "INVALID_BOUNDS",
        key: entry.path,
        message: `[dynamicSchema] Dynamic state '${entry.path}' defines invalid bounds (min=${entry.min}, max=${entry.max}).`
      });
    }
    if ((entry.path.endsWith(".live_thermal_power") || entry.path.endsWith(".live_electrical_power")) && entry.unit !== "W") {
      issues.push({
        severity: "error",
        category: "schema_error",
        code: "INVALID_DYNAMIC_STATE_CONTRACT",
        key: entry.path,
        message: `[dynamicSchema] Live power state '${entry.path}' must use unit 'W' (W01), got '${entry.unit ?? ""}'.`
      });
    }
  }
}
function validateWebStatePaths(webPaths) {
  const issues = [];
  const compatByPath = new Map(
    ALLOWED_WEB_COMPATIBILITY_PATHS.map((entry) => [entry.path, entry])
  );
  for (const rawPath of webPaths) {
    const path = typeof rawPath === "string" ? rawPath.trim() : "";
    if (!path) {
      issues.push({
        severity: "error",
        category: "schema_error",
        code: "UNKNOWN_WEB_STATE_PATH",
        key: String(rawPath),
        message: "[webSchema] Empty or invalid web component state path."
      });
      continue;
    }
    if ((0, import_stateMapping.hasKnownStatePath)(path)) {
      continue;
    }
    const compat = compatByPath.get(path);
    if (compat) {
      issues.push({
        severity: "warn",
        category: "intentional_alias",
        code: "COMPATIBILITY_ALIAS_PATH",
        key: path,
        message: `[webSchema] Allowed compatibility path '${path}' -> '${compat.canonicalPath}' (${compat.reason}).`
      });
      continue;
    }
    issues.push({
      severity: "error",
      category: "schema_error",
      code: "UNKNOWN_WEB_STATE_PATH",
      key: path,
      message: `[webSchema] Web component subscribes to unknown state path '${path}' (not present in STATE_MAPPING, DYNAMIC_STATE_SCHEMA, or ALLOWED_WEB_COMPATIBILITY_PATHS).`
    });
  }
  return issues;
}
function validateMappings(options = {}) {
  const sources = options.sources ?? DEFAULT_MAPPING_SOURCES;
  const dynamicStates = options.dynamicStates ?? import_stateMapping.DYNAMIC_STATE_SCHEMA;
  const webStatePaths = options.webStatePaths ?? STANDARD_WEB_COMPONENT_STATE_PATHS;
  const issues = [];
  const trackers = {
    seenKeys: /* @__PURE__ */ new Map(),
    seenLuxIds: /* @__PURE__ */ new Map(),
    seenModbusRegs: /* @__PURE__ */ new Map(),
    seenModbusConfigKeys: /* @__PURE__ */ new Map()
  };
  let totalStates = 0;
  for (const { sourceName, map } of sources) {
    for (const [key, def] of Object.entries(map)) {
      totalStates++;
      validateSingleEntry(sourceName, key, def, trackers, issues);
    }
  }
  validateDynamicStateContracts(dynamicStates, issues);
  issues.push(...validateWebStatePaths(webStatePaths));
  const errors = issues.filter((i) => i.severity === "error");
  const warnings = issues.filter((i) => i.severity === "warn");
  const summaryByCategory = {
    dangerous_write_path: 0,
    schema_error: 0,
    intentional_alias: 0,
    unverified: 0
  };
  for (const issue of issues) {
    summaryByCategory[issue.category] += 1;
  }
  return {
    ok: errors.length === 0,
    errors,
    warnings,
    summaryByCategory,
    totalStates,
    totalDynamicStates: dynamicStates.length,
    totalWebPathsChecked: webStatePaths.length
  };
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  ALLOWED_WEB_COMPATIBILITY_PATHS,
  STANDARD_WEB_COMPONENT_STATE_PATHS,
  validateMappings,
  validateWebStatePaths
});
//# sourceMappingURL=mappingValidator.js.map
