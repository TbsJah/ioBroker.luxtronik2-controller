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
var stateUsages_exports = {};
__export(stateUsages_exports, {
  collectStateUsages: () => collectStateUsages
});
module.exports = __toCommonJS(stateUsages_exports);
function normalizeOid(value) {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed === "" || trimmed === "undefined" || trimmed === "null") {
    return null;
  }
  return trimmed;
}
function isConfigEnabled(value) {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    return value === 1;
  }
  if (typeof value === "string") {
    const norm = value.trim().toLowerCase();
    return norm === "true" || norm === "1";
  }
  return false;
}
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function pickOid(entry, keys) {
  for (const key of keys) {
    const candidate = normalizeOid(entry[key]);
    if (candidate) {
      return candidate;
    }
  }
  return null;
}
function collectStateUsages(adapter, request = {}) {
  const cfg = adapter.config || {};
  const rawLang = typeof request.lang === "string" && request.lang.trim() !== "" ? request.lang : typeof cfg.language === "string" ? cfg.language : "en";
  const isDe = rawLang.trim().toLowerCase().startsWith("de");
  const t = (de, en) => isDe ? de : en;
  const instanceObjectId = `system.adapter.${adapter.namespace}`;
  const instanceConfigLink = `#tab-instances/config/${instanceObjectId}`;
  const opMode = typeof cfg.operation_mode === "string" ? cfg.operation_mode.trim() : "readonly";
  const isWritableMode = opMode !== "readonly";
  const usages = [];
  const addUsage = (rawId, where, access, active) => {
    const id = normalizeOid(rawId);
    if (!id) {
      return;
    }
    if (adapter.namespace && id.startsWith(`${adapter.namespace}.`)) {
      return;
    }
    usages.push({
      id,
      access,
      where,
      objectId: instanceObjectId,
      link: instanceConfigLink,
      active
    });
  };
  const copActive = isConfigEnabled(cfg.cop_calculation_active);
  const powerSource = typeof cfg.cop_source_power === "string" ? cfg.cop_source_power.trim() : "";
  const thermalSource = typeof cfg.cop_source_thermal === "string" ? cfg.cop_source_thermal.trim() : "";
  const priceSource = typeof cfg.cop_price_source === "string" ? cfg.cop_price_source.trim() : "";
  addUsage(
    cfg.cop_oid_power_total,
    [t("Effizienz & COP", "Efficiency & COP"), t("Externer Stromz\xE4hler", "External power meter")],
    ["read"],
    copActive && powerSource === "external"
  );
  addUsage(
    cfg.cop_oid_thermal_total,
    [t("Effizienz & COP", "Efficiency & COP"), t("Externer W\xE4rmemengenz\xE4hler", "External heat meter")],
    ["read"],
    copActive && thermalSource === "external"
  );
  addUsage(
    cfg.cop_price_oid,
    [t("Effizienz & Kosten", "Efficiency & Costs"), t("Dynamischer Strompreis", "Dynamic electricity price")],
    ["read"],
    copActive && isConfigEnabled(cfg.cop_cost_active) && priceSource === "external"
  );
  const pvActive = isWritableMode && isConfigEnabled(cfg.pv_active);
  const pvBatteryActive = pvActive && isConfigEnabled(cfg.pv_battery_active);
  const pvWpPowerActive = pvActive && isConfigEnabled(cfg.pv_wp_power_active) || copActive;
  addUsage(
    cfg.pv_feed_in_dp,
    [t("PV-\xDCberschuss", "PV Surplus"), t("Netz-Einspeisung / Saldo", "Grid feed-in / balance")],
    ["read", "trigger"],
    pvActive
  );
  addUsage(
    cfg.pv_grid_import_dp,
    [t("PV-\xDCberschuss", "PV Surplus"), t("Separater Netzbezug", "Separate grid import")],
    ["read", "trigger"],
    pvActive
  );
  addUsage(
    cfg.pv_battery_dp,
    [t("PV-\xDCberschuss", "PV Surplus"), t("Batterie-Leistung", "Battery power")],
    ["read", "trigger"],
    pvBatteryActive
  );
  addUsage(
    cfg.pv_battery_discharge_dp,
    [t("PV-\xDCberschuss", "PV Surplus"), t("Batterie-Entladung", "Battery discharge")],
    ["read", "trigger"],
    pvBatteryActive
  );
  addUsage(
    cfg.pv_wp_power_dp,
    [t("PV-\xDCberschuss & COP", "PV Surplus & COP"), t("WP-Leistungsaufnahme", "Heat pump power consumption")],
    ["read", "trigger"],
    pvWpPowerActive
  );
  addUsage(
    cfg.pv_production_dp,
    [t("PV-\xDCberschuss", "PV Surplus"), t("Aktuelle PV-Erzeugung (Anzeige)", "Current PV production (display)")],
    ["read"],
    pvActive
  );
  const zipOptActive = isWritableMode && isConfigEnabled(cfg.zip_optimierung_aktiv);
  const zipMode = typeof cfg.zip_control_mode === "string" ? cfg.zip_control_mode.trim() : "controller";
  const zipActorActive = zipOptActive && zipMode === "actor";
  if (Array.isArray(cfg.actors)) {
    cfg.actors.forEach((entry, idx) => {
      if (!isRecord(entry)) {
        return;
      }
      const label = normalizeOid(entry.name) ?? `#${idx + 1}`;
      addUsage(
        entry.zip_external_relay_id,
        [t("ZIP-Steuerung", "ZIP Control"), t(`Externes Relais (${label})`, `External relay (${label})`)],
        ["read", "write"],
        zipActorActive
      );
    });
  }
  const motionActive = zipOptActive && isConfigEnabled(cfg.motion_sensors_aktiv);
  if (Array.isArray(cfg.motionSensors)) {
    cfg.motionSensors.forEach((entry, idx) => {
      if (!isRecord(entry)) {
        return;
      }
      const label = normalizeOid(entry.name) ?? `#${idx + 1}`;
      addUsage(
        entry.oid,
        [t("ZIP-Steuerung", "ZIP Control"), t(`Bewegungsmelder (${label})`, `Motion sensor (${label})`)],
        ["read", "trigger"],
        motionActive
      );
    });
  }
  const hcActive = isConfigEnabled(cfg.heating_circuits_enabled);
  addUsage(
    cfg.hc_total_flow_dp,
    [t("Heizkreise", "Heating Circuits"), t("Gesamtdurchfluss-Sensor", "Total flow sensor")],
    ["read", "trigger"],
    hcActive
  );
  if (Array.isArray(cfg.heating_manifolds)) {
    cfg.heating_manifolds.forEach((entry, idx) => {
      if (!isRecord(entry)) {
        return;
      }
      const name = normalizeOid(entry.name) ?? `#${idx + 1}`;
      addUsage(
        pickOid(entry, ["supplyDp", "supply_dp"]),
        [t("Heizkreise", "Heating Circuits"), t(`Verteiler ${name} (Vorlauf)`, `Manifold ${name} (Supply)`)],
        ["read", "trigger"],
        hcActive
      );
      addUsage(
        pickOid(entry, ["flowDp", "flow_dp"]),
        [t("Heizkreise", "Heating Circuits"), t(`Verteiler ${name} (Durchfluss)`, `Manifold ${name} (Flow)`)],
        ["read", "trigger"],
        hcActive
      );
    });
  }
  if (Array.isArray(cfg.heating_circuits)) {
    cfg.heating_circuits.forEach((entry, idx) => {
      if (!isRecord(entry)) {
        return;
      }
      const name = normalizeOid(entry.name) ?? `#${idx + 1}`;
      const circuitEnabled = hcActive && entry.enabled !== false;
      addUsage(
        pickOid(entry, ["returnDp", "return_dp"]),
        [t("Heizkreise", "Heating Circuits"), t(`Kreis ${name} (R\xFCcklauf)`, `Circuit ${name} (Return)`)],
        ["read", "trigger"],
        circuitEnabled
      );
      addUsage(
        pickOid(entry, ["roomTempDp", "room_temp_dp"]),
        [t("Heizkreise", "Heating Circuits"), t(`Kreis ${name} (Raumtemperatur)`, `Circuit ${name} (Room)`)],
        ["read", "trigger"],
        circuitEnabled
      );
    });
  }
  if (Array.isArray(request.ids) && request.ids.length > 0) {
    const requestedIds = new Set(request.ids);
    return {
      version: 1,
      usages: usages.filter((entry) => requestedIds.has(entry.id))
    };
  }
  return {
    version: 1,
    usages
  };
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  collectStateUsages
});
//# sourceMappingURL=stateUsages.js.map
