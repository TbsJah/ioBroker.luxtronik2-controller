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
var widgetHistoryManager_exports = {};
__export(widgetHistoryManager_exports, {
  configureWidgetHistory: () => configureWidgetHistory,
  listHistoryInstancesWithBuckets: () => listHistoryInstancesWithBuckets
});
module.exports = __toCommonJS(widgetHistoryManager_exports);
var import_logger = require("./logger");
const HISTORY_INSTANCE_RE = /^(influxdb|history|sql)\.\d+$/i;
function isExplicitlyInternal(val) {
  if (val === false) {
    return true;
  }
  if (typeof val !== "string") {
    return false;
  }
  const s = val.trim().toLowerCase();
  return s === "internal" || s === "intern" || s === "luxtronik" || s === "off" || s === "none";
}
function buildCustomLoggingConfig(profile, unit) {
  const u = unit.trim().toLowerCase();
  switch (profile) {
    case "mode_bool":
      return {
        enabled: true,
        changesOnly: true,
        debounce: 0,
        retention: 0,
        changesRelogInterval: 3600,
        changesMinDelta: 0
      };
    case "temperature":
      return {
        enabled: true,
        changesOnly: true,
        debounce: 1e3,
        retention: 0,
        changesRelogInterval: 1800,
        changesMinDelta: 0.1
      };
    case "energy_counter":
      return {
        enabled: true,
        changesOnly: true,
        debounce: 1e3,
        retention: 0,
        changesRelogInterval: 3600,
        changesMinDelta: u === "wh" ? 50 : 0.05
      };
    case "power_sensor":
      return {
        enabled: true,
        changesOnly: true,
        debounce: 2e3,
        retention: 0,
        changesRelogInterval: 1800,
        changesMinDelta: u === "kw" ? 0.05 : 50
      };
    case "voltage_step":
      return {
        enabled: true,
        changesOnly: true,
        debounce: 500,
        retention: 0,
        changesRelogInterval: 3600,
        changesMinDelta: 0.1
      };
  }
}
function collectWidgetOidSpecs(adapter, group, options) {
  const ns = adapter.namespace;
  const cfg = adapter.config;
  const specs = [];
  const seen = /* @__PURE__ */ new Set();
  const addOwn = (relPath, profile, label) => {
    const fullId = `${ns}.${relPath}`;
    if (!seen.has(fullId)) {
      seen.add(fullId);
      specs.push({ oid: fullId, isForeign: false, profile, label });
    }
  };
  const addForeign = (rawOid, profile, label) => {
    const oid = typeof rawOid === "string" ? rawOid.trim() : "";
    if (!oid || seen.has(oid)) {
      return;
    }
    seen.add(oid);
    specs.push({ oid, isForeign: !oid.startsWith(`${ns}.`), profile, label });
  };
  const extThermal = !isExplicitlyInternal(cfg.cop_source_thermal) && typeof cfg.cop_oid_thermal_total === "string" ? cfg.cop_oid_thermal_total.trim() : "";
  const extPower = !isExplicitlyInternal(cfg.cop_source_power) && typeof cfg.cop_oid_power_total === "string" ? cfg.cop_oid_power_total.trim() : "";
  const addEnergyMeters = () => {
    if (extThermal) {
      addForeign(extThermal, "energy_counter", "Externer W\xE4rmemengenz\xE4hler");
    } else {
      addOwn("Information.09_ThermalEnergy.thermalenergy_total", "energy_counter", "W\xE4rmemenge gesamt");
    }
    if (extPower) {
      addForeign(extPower, "energy_counter", "Externer Stromz\xE4hler");
    } else {
      addOwn("Information.10_Energy.energy_total", "energy_counter", "Stromverbrauch gesamt");
    }
  };
  if (group === "cycle_timeline" || group === "all") {
    addOwn("Information.03_Outputs.VD1out", "mode_bool", "Verdichter (VD1)");
    addOwn("Information.08_OperatingState.WP_BZ_akt", "mode_bool", "Betriebsart");
    addOwn("Information.08_OperatingState.adapter_override_state", "mode_bool", "Adaptereingriff");
    addOwn("Information.01_Temperatures.temperature_outside", "temperature", "Au\xDFentemperatur");
    addEnergyMeters();
  }
  if (group === "pv_cockpit" || group === "all") {
    addOwn("Information.17_PV_Surplus.pv_boost_active", "mode_bool", "PV-Boost aktiv");
    addOwn("Information.03_Outputs.VD1out", "mode_bool", "Verdichter (VD1)");
    addEnergyMeters();
    if (options.includeSolarSensors) {
      addForeign(cfg.pv_feed_in_dp, "power_sensor", "Netz-Einspeise-/Bezugssensor");
      addForeign(cfg.pv_production_dp, "power_sensor", "PV-Erzeugungssensor");
    }
  }
  if (group === "history_chart" || group === "all") {
    addOwn("Information.01_Temperatures.temperature_supply", "temperature", "Vorlauf");
    addOwn("Information.01_Temperatures.temperature_return", "temperature", "R\xFCcklauf");
    if (options.includeReturnExt) {
      addOwn("Information.01_Temperatures.temperature_return_ext", "temperature", "R\xFCcklauf extern");
    }
    addOwn("Information.01_Temperatures.temperature_target_return", "temperature", "R\xFCcklauf Soll");
    addOwn("Information.01_Temperatures.Warmwassertemperatur_Ist", "temperature", "Warmwasser Ist");
    addOwn("Information.01_Temperatures.temperature_outside", "temperature", "Au\xDFentemperatur");
    addOwn("Settings.04_HUP.heating_system_circ_pump_voltage_nominal", "voltage_step", "HUP-Spannung");
    addOwn("Information.08_OperatingState.WP_BZ_akt", "mode_bool", "Betriebsart");
    addOwn("Information.03_Outputs.Virtual_ZIP_Status", "mode_bool", "ZIP-Status");
  }
  return specs;
}
async function listHistoryInstancesWithBuckets(adapter) {
  const options = [];
  try {
    const view = await adapter.getObjectViewAsync("system", "instance", {
      startkey: "system.adapter.",
      endkey: "system.adapter.\u9999"
    });
    const rows = Array.isArray(view?.rows) ? view.rows : [];
    for (const row of rows) {
      const id = String(row?.id || "");
      const instName = id.replace(/^system\.adapter\./, "");
      if (!HISTORY_INSTANCE_RE.test(instName)) {
        continue;
      }
      const native = row?.value?.native || {};
      const bucket = typeof native.bucket === "string" && native.bucket.trim() ? native.bucket.trim() : "";
      const dbname = typeof native.dbname === "string" && native.dbname.trim() ? native.dbname.trim() : "";
      const org = typeof native.organization === "string" && native.organization.trim() ? native.organization.trim() : "";
      const detail = bucket ? `Bucket: ${bucket}${org ? ` \xB7 ${org}` : ""}` : dbname ? `DB: ${dbname}` : instName.startsWith("history.") ? "JSON-History" : "";
      options.push({
        value: instName,
        label: detail ? `${instName} (${detail})` : instName
      });
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`[WidgetHistory] Could not enumerate history instances: ${msg}`, "warn", adapter);
  }
  options.sort((a, b) => a.value.localeCompare(b.value));
  return options;
}
async function configureWidgetHistory(adapter, payload) {
  const widgetGroup = payload.widgetGroup === "cycle_timeline" || payload.widgetGroup === "pv_cockpit" || payload.widgetGroup === "history_chart" || payload.widgetGroup === "all" ? payload.widgetGroup : "cycle_timeline";
  const mode = payload.mode === "move" || payload.mode === "add" || payload.mode === "missing_only" ? payload.mode : "move";
  const targetInstance = String(payload.targetInstance || "").trim();
  const includeSolarSensors = payload.includeSolarSensors === true;
  const includeReturnExt = payload.includeReturnExt === true;
  const keepForeignExisting = payload.keepForeignExisting !== false;
  const result = {
    ok: false,
    targetInstance,
    widgetGroup,
    updated: [],
    alreadyConfigured: [],
    skipped: [],
    failed: [],
    message: ""
  };
  if (!HISTORY_INSTANCE_RE.test(targetInstance)) {
    result.message = "Bitte zuerst eine g\xFCltige Ziel-Instanz (z. B. influxdb.1, history.0 oder sql.0) ausw\xE4hlen.";
    return result;
  }
  const specs = collectWidgetOidSpecs(adapter, widgetGroup, { includeSolarSensors, includeReturnExt });
  for (const spec of specs) {
    try {
      const obj = await adapter.getForeignObjectAsync(spec.oid);
      if (!obj) {
        result.failed.push({ oid: spec.oid, reason: "Objekt existiert nicht" });
        continue;
      }
      const existingCustom = obj.common?.custom && typeof obj.common.custom === "object" ? obj.common.custom : {};
      const enabledInstances = Object.entries(existingCustom).filter(([inst, entry]) => HISTORY_INSTANCE_RE.test(inst) && entry?.enabled === true).map(([inst]) => inst);
      const targetAlreadyEnabled = enabledInstances.includes(targetInstance);
      const otherEnabled = enabledInstances.filter((inst) => inst !== targetInstance);
      const shouldDisableOthers = mode === "move" && !(spec.isForeign && keepForeignExisting);
      if (mode === "missing_only" && enabledInstances.length > 0) {
        result.skipped.push(spec.oid);
        continue;
      }
      if (targetAlreadyEnabled && (!shouldDisableOthers || otherEnabled.length === 0)) {
        result.alreadyConfigured.push(spec.oid);
        continue;
      }
      const unit = typeof obj.common?.unit === "string" ? obj.common.unit : "";
      const customPatch = {};
      if (!targetAlreadyEnabled) {
        customPatch[targetInstance] = buildCustomLoggingConfig(spec.profile, unit);
      }
      if (shouldDisableOthers) {
        for (const otherInst of otherEnabled) {
          customPatch[otherInst] = {
            ...existingCustom[otherInst],
            enabled: false
          };
        }
      }
      await adapter.extendForeignObjectAsync(spec.oid, {
        common: {
          custom: customPatch
        }
      });
      result.updated.push(spec.oid);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      result.failed.push({ oid: spec.oid, reason });
    }
  }
  result.ok = result.failed.length === 0 || result.updated.length > 0 || result.alreadyConfigured.length > 0;
  const parts = [`${result.updated.length} aktualisiert`, `${result.alreadyConfigured.length} bereits OK`];
  if (result.skipped.length > 0) {
    parts.push(`${result.skipped.length} \xFCbersprungen`);
  }
  if (result.failed.length > 0) {
    parts.push(`${result.failed.length} fehlgeschlagen`);
  }
  result.message = `Ziel ${targetInstance} (${widgetGroup}): ${parts.join(", ")}.`;
  (0, import_logger.writeLog)(`[WidgetHistory] ${result.message}`, result.failed.length > 0 ? "warn" : "info", adapter);
  return result;
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  configureWidgetHistory,
  listHistoryInstancesWithBuckets
});
//# sourceMappingURL=widgetHistoryManager.js.map
