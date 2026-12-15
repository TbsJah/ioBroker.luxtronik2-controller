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
var configValidator_exports = {};
__export(configValidator_exports, {
  generatePvPreviewSvg: () => generatePvPreviewSvg,
  validateAdapterConfig: () => validateAdapterConfig
});
module.exports = __toCommonJS(configValidator_exports);
var import_logger = require("./logger");
var import_objectManager = require("./objectManager");
var import_stateMapping = require("./stateMapping");
function cleanStr(val) {
  if (typeof val !== "string") {
    return "";
  }
  const trimmed = val.trim();
  if (trimmed === "" || trimmed === "undefined" || trimmed === "null") {
    return "";
  }
  return trimmed;
}
function cleanBool(val) {
  if (typeof val === "boolean") {
    return val;
  }
  if (typeof val === "number") {
    return val === 1;
  }
  const s = cleanStr(val).toLowerCase();
  return s === "true" || s === "1";
}
function cleanNum(val, fallback) {
  if (typeof val === "number" && Number.isFinite(val)) {
    return val;
  }
  if (typeof val === "string") {
    const s = cleanStr(val).replace(",", ".");
    if (s !== "") {
      const parsed = Number(s);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }
  return fallback;
}
function isCoercibleBooleanValue(val) {
  if (val === 0 || val === 1) {
    return true;
  }
  if (typeof val === "string") {
    const norm = val.trim().toLowerCase();
    return norm === "true" || norm === "false" || norm === "0" || norm === "1";
  }
  return false;
}
function escapeXml(text) {
  const amp = "&";
  return text.replace(/&/g, `${amp}amp;`).replace(/</g, `${amp}lt;`).replace(/>/g, `${amp}gt;`).replace(/"/g, `${amp}quot;`).replace(/'/g, `${amp}#39;`);
}
function normalizeUnit(unit) {
  return typeof unit === "string" ? unit.trim().toLowerCase() : "";
}
async function checkForeignSensor(adapter, spec, isDe) {
  const findings = [];
  const oid = spec.oid.trim();
  if (!oid) {
    return findings;
  }
  let obj;
  try {
    obj = await adapter.getForeignObjectAsync(oid);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    findings.push({
      severity: "error",
      category: spec.category,
      message: isDe ? `${spec.label} (${oid}): Objekt konnte nicht gelesen werden (${msg}).` : `${spec.label} (${oid}): Failed to read object (${msg}).`
    });
    return findings;
  }
  if (!obj || obj.type !== "state") {
    findings.push({
      severity: "error",
      category: spec.category,
      message: isDe ? `${spec.label} (${oid}): Datenpunkt existiert nicht oder ist kein State.` : `${spec.label} (${oid}): Datapoint does not exist or is not a state.`
    });
    return findings;
  }
  const common = obj.common || {};
  const objType = typeof common.type === "string" ? common.type : "";
  if (objType && objType !== spec.expectedType && objType !== "mixed") {
    findings.push({
      severity: "warn",
      category: spec.category,
      message: isDe ? `${spec.label} (${oid}): Typ ist '${objType}', erwartet '${spec.expectedType}'.` : `${spec.label} (${oid}): Type is '${objType}', expected '${spec.expectedType}'.`
    });
  }
  if (spec.requireWritable && common.write === false) {
    findings.push({
      severity: "error",
      category: spec.category,
      message: isDe ? `${spec.label} (${oid}): Datenpunkt ist schreibgesch\xFCtzt (write=false).` : `${spec.label} (${oid}): Datapoint is read-only (write=false).`
    });
  }
  const objUnit = normalizeUnit(common.unit);
  if (spec.expectedUnit && objUnit) {
    if (spec.expectedUnit === "W" && (objUnit === "kw" || objUnit === "kwh")) {
      findings.push({
        severity: "warn",
        category: spec.category,
        message: isDe ? `${spec.label} (${oid}): Einheit im Objekt ist '${String(common.unit)}', konfiguriert ist 'W' (Faktor 1000 pr\xFCfen!).` : `${spec.label} (${oid}): Object unit is '${String(common.unit)}', configured as 'W' (check factor 1000!).`
      });
    } else if (spec.expectedUnit === "kW" && (objUnit === "w" || objUnit === "wh")) {
      findings.push({
        severity: "warn",
        category: spec.category,
        message: isDe ? `${spec.label} (${oid}): Einheit im Objekt ist '${String(common.unit)}', konfiguriert ist 'kW' (Faktor 1000 pr\xFCfen!).` : `${spec.label} (${oid}): Object unit is '${String(common.unit)}', configured as 'kW' (check factor 1000!).`
      });
    } else if (spec.expectedUnit === "kWh" && (objUnit === "wh" || objUnit === "w" || objUnit === "kw")) {
      findings.push({
        severity: "warn",
        category: spec.category,
        message: isDe ? `${spec.label} (${oid}): Einheit '${String(common.unit)}' weicht von 'kWh' ab.` : `${spec.label} (${oid}): Unit '${String(common.unit)}' differs from expected 'kWh'.`
      });
    }
  }
  try {
    const st = await adapter.getForeignStateAsync(oid);
    if (!st || st.val === null || st.val === void 0) {
      findings.push({
        severity: "warn",
        category: spec.category,
        message: isDe ? `${spec.label} (${oid}): Liefert aktuell keinen Wert (null/leer).` : `${spec.label} (${oid}): Currently has no value (null/empty).`
      });
      return findings;
    }
    if (st.q !== void 0 && st.q !== 0) {
      findings.push({
        severity: "warn",
        category: spec.category,
        message: isDe ? `${spec.label} (${oid}): Qualit\xE4tskennzeichen meldet Fehler/St\xF6rung (q=${String(st.q)}).` : `${spec.label} (${oid}): Quality flag indicates uncertain/bad value (q=${String(st.q)}).`
      });
    }
    let numeric = NaN;
    if (spec.expectedType === "number") {
      numeric = cleanNum(st.val, NaN);
      if (!Number.isFinite(numeric)) {
        findings.push({
          severity: "error",
          category: spec.category,
          message: isDe ? `${spec.label} (${oid}): Aktueller Wert '${String(st.val)}' ist keine g\xFCltige Zahl.` : `${spec.label} (${oid}): Current value '${String(st.val)}' is not a valid number.`
        });
      }
    } else if (spec.expectedType === "boolean") {
      if (typeof st.val !== "boolean") {
        if (isCoercibleBooleanValue(st.val)) {
          findings.push({
            severity: "warn",
            category: spec.category,
            message: isDe ? `${spec.label} (${oid}): Aktueller Wert '${String(st.val)}' ist kein nativer Boolean (erwartet true/false).` : `${spec.label} (${oid}): Current value '${String(st.val)}' is not a native boolean (expected true/false).`
          });
        } else {
          findings.push({
            severity: "error",
            category: spec.category,
            message: isDe ? `${spec.label} (${oid}): Aktueller Wert '${String(st.val)}' ist kein g\xFCltiger Boolean-Wert.` : `${spec.label} (${oid}): Current value '${String(st.val)}' is not a valid boolean value.`
          });
        }
      }
    }
    if (spec.maxAgeSec && typeof st.ts === "number" && st.ts > 0) {
      const ageSec = Math.max(0, Math.round((Date.now() - st.ts) / 1e3));
      const isIdleZero = spec.ignoreStaleWhenZero === true && Number.isFinite(numeric) && Math.abs(numeric) < 1e-3;
      if (ageSec > spec.maxAgeSec && !isIdleZero) {
        findings.push({
          severity: "warn",
          category: spec.category,
          message: isDe ? `${spec.label} (${oid}): Messwert ist ${ageSec} s alt (Limit: ${spec.maxAgeSec} s).` : `${spec.label} (${oid}): Value is ${ageSec} s old (limit: ${spec.maxAgeSec} s).`
        });
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    findings.push({
      severity: "warn",
      category: spec.category,
      message: isDe ? `${spec.label} (${oid}): Aktueller State nicht lesbar (${msg}).` : `${spec.label} (${oid}): Could not read current state (${msg}).`
    });
  }
  return findings;
}
async function validateAdapterConfig(adapter, incomingConfig) {
  var _a, _b;
  const cfg = {
    ...adapter.config,
    ...incomingConfig && typeof incomingConfig === "object" ? incomingConfig : {}
  };
  const isDe = cfg.language === "de";
  const findings = [];
  const eepromItems = [];
  const host = cleanStr(cfg.host);
  if (!host) {
    findings.push({
      severity: "error",
      category: isDe ? "Verbindung" : "Connection",
      message: isDe ? "Keine IP-Adresse / kein Hostname konfiguriert." : "No heat pump IP/host configured."
    });
  }
  const intervalSec = cleanNum(cfg.interval, 45);
  if (intervalSec < 10 || intervalSec > 3600) {
    findings.push({
      severity: "warn",
      category: isDe ? "Verbindung" : "Connection",
      message: isDe ? `Abfrageintervall (${intervalSec} s) liegt au\xDFerhalb von 10\u20133600 s und wird intern begrenzt.` : `Polling interval (${intervalSec} s) is outside 10\u20133600 s and will be clamped automatically.`
    });
  }
  const opMode = cleanStr(cfg.operation_mode) || "readonly";
  const isReadOnly = opMode === "readonly";
  const isSimulation = opMode === "simulation";
  const isModbusMode = opMode === "modbus";
  let isCompressorRunning = true;
  try {
    const vdState = await adapter.getStateAsync((0, import_stateMapping.getDpPath)("VD1out"));
    if (vdState && (vdState.val === 0 || vdState.val === false || vdState.val === "0")) {
      isCompressorRunning = false;
    }
  } catch {
  }
  if (!isReadOnly && cleanBool(cfg.hup_optimierung_aktiv)) {
    const minHz = cleanNum(cfg.sync_heating_system_circ_pump_voltage_minimal_heating, 3);
    const maxHz = cleanNum(cfg.sync_heating_system_circ_pump_voltage_nominal_heating, 7);
    if (minHz >= maxHz) {
      findings.push({
        severity: "error",
        category: "HUP",
        message: isDe ? `HUP Heizen: Minimalspannung (${minHz} V) muss kleiner als Nominalspannung (${maxHz} V) sein.` : `HUP Heating: Minimal voltage (${minHz} V) must be smaller than nominal voltage (${maxHz} V).`
      });
    }
    const minWw = cleanNum(cfg.sync_heating_system_circ_pump_voltage_minimal_water, 3);
    const maxWw = cleanNum(cfg.sync_heating_system_circ_pump_voltage_nominal_water, 10);
    if (minWw >= maxWw) {
      findings.push({
        severity: "error",
        category: "HUP",
        message: isDe ? `HUP Warmwasser: Minimalspannung (${minWw} V) muss kleiner als Nominalspannung (${maxWw} V) sein.` : `HUP Hot Water: Minimal voltage (${minWw} V) must be smaller than nominal voltage (${maxWw} V).`
      });
    }
    const spreadMin = cleanNum(cfg.hup_spreizung_min, 6.5);
    const spreadMax = cleanNum(cfg.hup_spreizung_max, 7.5);
    if (spreadMin >= spreadMax) {
      findings.push({
        severity: "error",
        category: "HUP",
        message: isDe ? `HUP Spreizung: Minimum (${spreadMin} K) muss kleiner als Maximum (${spreadMax} K) sein.` : `HUP spread: Minimum (${spreadMin} K) must be smaller than maximum (${spreadMax} K).`
      });
    }
    const voltLimMin = cleanNum(cfg.hup_voltage_limit_min, 3);
    const voltLimMax = cleanNum(cfg.hup_voltage_limit_max, 10);
    if (voltLimMin >= voltLimMax) {
      findings.push({
        severity: "error",
        category: "HUP",
        message: isDe ? `HUP Spannungsgrenzen: Minimum (${voltLimMin} V) muss kleiner als Maximum (${voltLimMax} V) sein.` : `HUP voltage limits: Minimum (${voltLimMin} V) must be smaller than maximum (${voltLimMax} V).`
      });
    }
    const hupStep = cleanNum(cfg.hup_voltage_step, 0.25);
    if (hupStep <= 0) {
      findings.push({
        severity: "error",
        category: "HUP",
        message: isDe ? `HUP Schrittweite (${hupStep} V) muss gr\xF6\xDFer als 0 sein.` : `HUP voltage step (${hupStep} V) must be greater than 0.`
      });
    }
    const hupIntervalMin = cleanNum(cfg.hup_interval_min, 10);
    if (hupIntervalMin < 1) {
      findings.push({
        severity: "warn",
        category: "HUP",
        message: isDe ? `HUP Pr\xFCfintervall (${hupIntervalMin} min) ist zu klein und wird intern auf mindestens 1 min begrenzt.` : `HUP interval (${hupIntervalMin} min) is too small and will be clamped to at least 1 min.`
      });
    }
  }
  const sensorChecks = [];
  if (!isReadOnly && cleanBool(cfg.pv_active)) {
    const startW = cleanNum(cfg.pv_threshold_start, 2e3);
    const stopW = cleanNum(cfg.pv_threshold_stop, 0);
    if (startW <= stopW) {
      findings.push({
        severity: "error",
        category: "PV",
        message: isDe ? `PV-Startschwelle (${startW} W) muss gr\xF6\xDFer als Stoppschwelle (${stopW} W) sein.` : `PV start threshold (${startW} W) must be greater than stop threshold (${stopW} W).`
      });
    }
    const boostWw = cleanNum(cfg.pv_boost_ww, 0);
    const boostHz = cleanNum(cfg.pv_boost_hz, 0);
    if (boostWw <= 0 && boostHz <= 0) {
      findings.push({
        severity: "warn",
        category: "PV",
        message: isDe ? "PV-\xDCberschuss ist aktiv, aber sowohl WW-Boost als auch Heizungs-Boost stehen auf 0 K." : "PV surplus is enabled, but both DHW boost and heating boost are set to 0 K."
      });
    }
    const maxAgeSec = Math.max(5, cleanNum(cfg.pv_sensor_max_age_sec, 300));
    const gridUnit = cleanStr(cfg.pv_feed_in_unit) === "kW" ? "kW" : "W";
    const batUnit = cleanStr(cfg.pv_battery_unit) === "kW" ? "kW" : "W";
    const wpUnit = cleanStr(cfg.pv_wp_power_unit) === "kW" ? "kW" : "W";
    const prodUnit = cleanStr(cfg.pv_production_unit) === "kW" ? "kW" : "W";
    const gridDp = cleanStr(cfg.pv_feed_in_dp);
    const gridImportDp = cleanStr(cfg.pv_grid_import_dp);
    if (!gridDp) {
      findings.push({
        severity: "error",
        category: "PV",
        message: isDe ? "PV-\xDCberschuss ist aktiv, aber kein Netz-Datenpunkt ausgew\xE4hlt." : "PV surplus is enabled, but no grid datapoint is selected."
      });
    } else {
      sensorChecks.push({
        category: "PV",
        label: isDe ? "Netz-Datenpunkt" : "Grid datapoint",
        oid: gridDp,
        expectedType: "number",
        expectedUnit: gridUnit,
        maxAgeSec,
        ignoreStaleWhenZero: Boolean(gridImportDp)
      });
    }
    if (gridImportDp) {
      sensorChecks.push({
        category: "PV",
        label: isDe ? "Separater Netzbezug" : "Separate grid import",
        oid: gridImportDp,
        expectedType: "number",
        expectedUnit: gridUnit
      });
    }
    if (cleanBool(cfg.pv_battery_active)) {
      const batDp = cleanStr(cfg.pv_battery_dp);
      if (!batDp) {
        findings.push({
          severity: "warn",
          category: "PV",
          message: isDe ? "Batterie-Ber\xFCcksichtigung ist aktiv, aber kein Batterie-Datenpunkt gew\xE4hlt." : "Battery integration is enabled, but no battery datapoint is selected."
        });
      } else {
        sensorChecks.push({
          category: "PV",
          label: isDe ? "Batterie-Leistung" : "Battery power",
          oid: batDp,
          expectedType: "number",
          expectedUnit: batUnit,
          maxAgeSec,
          ignoreStaleWhenZero: true
        });
      }
      const batDisDp = cleanStr(cfg.pv_battery_discharge_dp);
      if (batDisDp) {
        sensorChecks.push({
          category: "PV",
          label: isDe ? "Batterie-Entladung" : "Battery discharge",
          oid: batDisDp,
          expectedType: "number",
          expectedUnit: batUnit
        });
      }
    }
    if (cleanBool(cfg.pv_wp_power_active)) {
      const wpDp = cleanStr(cfg.pv_wp_power_dp);
      if (!wpDp) {
        findings.push({
          severity: "warn",
          category: "PV",
          message: isDe ? "WP-Leistungskompensation ist aktiv, aber kein WP-Leistungsdatenpunkt gew\xE4hlt." : "Heat pump power compensation is enabled, but no WP power datapoint is selected."
        });
      } else {
        sensorChecks.push({
          category: "PV",
          label: isDe ? "WP-Leistung" : "Heat pump power",
          oid: wpDp,
          expectedType: "number",
          expectedUnit: wpUnit,
          maxAgeSec,
          ignoreStaleWhenZero: !isCompressorRunning
        });
      }
    }
    const prodDp = cleanStr(cfg.pv_production_dp);
    if (prodDp) {
      sensorChecks.push({
        category: "PV",
        label: isDe ? "Aktuelle PV-Erzeugung (Anzeige)" : "Current PV production (display)",
        oid: prodDp,
        expectedType: "number",
        expectedUnit: prodUnit
      });
    }
    if (cleanBool(cfg.pv_sunset_cutoff_active)) {
      try {
        const sysConfig = await adapter.getForeignObjectAsync("system.config");
        const sysCommon = (sysConfig == null ? void 0 : sysConfig.common) || {};
        const lat = cleanNum(sysCommon.latitude, NaN);
        const lon = cleanNum(sysCommon.longitude, NaN);
        if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat === 0 && lon === 0) {
          findings.push({
            severity: "warn",
            category: "PV",
            message: isDe ? "Sonnenuntergangs-/Nachtsperre aktiv, aber in system.config fehlen Geokoordinaten (Breiten-/L\xE4ngengrad)." : "Sunset cutoff / night lock is enabled, but system.config has no valid latitude/longitude."
          });
        }
      } catch {
      }
    }
  }
  if (cleanBool(cfg.cop_calculation_active)) {
    if (cleanStr(cfg.cop_source_power) === "external") {
      const oid = cleanStr(cfg.cop_oid_power_total);
      if (!oid) {
        findings.push({
          severity: "error",
          category: "COP",
          message: isDe ? 'COP-Stromquelle steht auf "Extern", aber keine Stromz\xE4hler-OID ist eingetragen.' : 'COP power source is set to "External", but no meter OID is configured.'
        });
      } else {
        sensorChecks.push({
          category: "COP",
          label: isDe ? "Externer Stromz\xE4hler" : "External power meter",
          oid,
          expectedType: "number",
          expectedUnit: "kWh"
        });
      }
    }
    if (cleanStr(cfg.cop_source_thermal) === "external") {
      const oid = cleanStr(cfg.cop_oid_thermal_total);
      if (!oid) {
        findings.push({
          severity: "error",
          category: "COP",
          message: isDe ? 'COP-W\xE4rmequelle steht auf "Extern", aber keine WMZ-OID ist eingetragen.' : 'COP thermal source is set to "External", but no heat meter OID is configured.'
        });
      } else {
        sensorChecks.push({
          category: "COP",
          label: isDe ? "Externer W\xE4rmemengenz\xE4hler" : "External heat meter",
          oid,
          expectedType: "number",
          expectedUnit: "kWh"
        });
      }
    }
    if (cleanBool(cfg.cop_cost_active) && cleanStr(cfg.cop_price_source) === "external") {
      const oid = cleanStr(cfg.cop_price_oid);
      if (!oid) {
        findings.push({
          severity: "error",
          category: "COP",
          message: isDe ? "Dynamischer Strompreis ist aktiviert, aber keine Preis-OID eingetragen." : "Dynamic electricity price is enabled, but no price OID is configured."
        });
      } else {
        sensorChecks.push({
          category: "COP",
          label: isDe ? "Dynamischer Strompreis" : "Dynamic electricity price",
          oid,
          expectedType: "number"
        });
      }
    }
  }
  if (!isReadOnly && cleanBool(cfg.zip_optimierung_aktiv)) {
    const zipMode = cleanStr(cfg.zip_control_mode) || "controller";
    const actors = Array.isArray(cfg.actors) ? cfg.actors : [];
    const validActors = actors.filter((a) => cleanStr(a == null ? void 0 : a.zip_external_relay_id) !== "");
    if (zipMode === "actor" && validActors.length === 0) {
      findings.push({
        severity: "error",
        category: "ZIP",
        message: isDe ? 'ZIP-Modus steht auf "Externer Aktor", aber kein Relais-Datenpunkt ist konfiguriert.' : 'ZIP mode is set to "External actor", but no relay datapoint is configured.'
      });
    }
    if (zipMode === "modbus" && (!isModbusMode || !cleanBool(cfg.sync_modbus_coil_7))) {
      findings.push({
        severity: "warn",
        category: "ZIP",
        message: isDe ? 'ZIP-Modus steht auf "Modbus", aber der Betriebsmodus ist nicht "Modbus" oder Coil 7 (ZIP / 10070) ist nicht aktiviert.' : 'ZIP mode is set to "Modbus", but operating mode is not "Modbus" or Coil 7 (ZIP / 10070) is disabled.'
      });
    }
    for (const actor of validActors) {
      sensorChecks.push({
        category: "ZIP",
        label: `Relais '${cleanStr(actor.name) || actor.zip_external_relay_id}'`,
        oid: cleanStr(actor.zip_external_relay_id),
        expectedType: "boolean",
        requireWritable: true
      });
    }
    if (cleanBool(cfg.motion_sensors_aktiv) && Array.isArray(cfg.motionSensors)) {
      for (const sensor of cfg.motionSensors) {
        const oid = cleanStr(sensor == null ? void 0 : sensor.oid);
        if (oid) {
          sensorChecks.push({
            category: "ZIP",
            label: `${isDe ? "Bewegungsmelder" : "Motion sensor"} '${cleanStr(sensor.name) || oid}'`,
            oid,
            expectedType: "boolean"
          });
        }
      }
    }
  }
  if (cleanBool(cfg.heating_circuits_enabled)) {
    const totalFlowDp = cleanStr(cfg.hc_total_flow_dp);
    if (totalFlowDp) {
      sensorChecks.push({
        category: isDe ? "Heizkreise" : "Heating Circuits",
        label: isDe ? "Gesamtdurchfluss-Sensor" : "Total flow sensor",
        oid: totalFlowDp,
        expectedType: "number"
      });
    }
    if (Array.isArray(cfg.heating_manifolds)) {
      for (const m of cfg.heating_manifolds) {
        const mName = cleanStr(m == null ? void 0 : m.name) || "Manifold";
        const sDp = cleanStr(m == null ? void 0 : m.supplyDp);
        const fDp = cleanStr(m == null ? void 0 : m.flowDp);
        if (sDp) {
          sensorChecks.push({
            category: isDe ? "Heizkreise" : "Heating Circuits",
            label: `${mName} (${isDe ? "Vorlauf" : "Supply"})`,
            oid: sDp,
            expectedType: "number"
          });
        }
        if (fDp) {
          sensorChecks.push({
            category: isDe ? "Heizkreise" : "Heating Circuits",
            label: `${mName} (${isDe ? "Durchfluss" : "Flow"})`,
            oid: fDp,
            expectedType: "number"
          });
        }
      }
    }
    if (Array.isArray(cfg.heating_circuits)) {
      for (const c of cfg.heating_circuits) {
        if (!c || c.enabled === false) {
          continue;
        }
        const cName = cleanStr(c.name) || "Circuit";
        const rDp = cleanStr(c.returnDp);
        if (rDp) {
          sensorChecks.push({
            category: isDe ? "Heizkreise" : "Heating Circuits",
            label: `${cName} (${isDe ? "R\xFCcklauf" : "Return"})`,
            oid: rDp,
            expectedType: "number"
          });
        }
        const rmDp = cleanStr(c.roomTempDp);
        if (rmDp) {
          sensorChecks.push({
            category: isDe ? "Heizkreise" : "Heating Circuits",
            label: `${cName} (${isDe ? "Raum" : "Room"})`,
            oid: rmDp,
            expectedType: "number"
          });
        }
      }
    }
  }
  if (cleanBool(cfg.history_auto_config)) {
    const historyInstance = cleanStr(cfg.history_instance);
    if (!historyInstance) {
      findings.push({
        severity: "warn",
        category: "History",
        message: isDe ? "History-Autokonfiguration ist aktiviert, aber keine Ziel-Instanz (z. B. influxdb.0 / history.0) ausgew\xE4hlt." : "History auto-configuration is enabled, but no target instance (e.g. influxdb.0 / history.0) is selected."
      });
    } else {
      try {
        const instObj = await adapter.getForeignObjectAsync(`system.adapter.${historyInstance}`);
        if (!instObj || String(instObj.type) !== "instance") {
          findings.push({
            severity: "error",
            category: "History",
            message: isDe ? `Gew\xE4hlte History-Instanz '${historyInstance}' existiert nicht (system.adapter.${historyInstance} nicht gefunden).` : `Selected history instance '${historyInstance}' does not exist (system.adapter.${historyInstance} not found).`
          });
        }
      } catch {
      }
    }
  }
  if (Array.isArray(cfg.custom_states)) {
    const seenCustom = /* @__PURE__ */ new Map();
    for (const rawEntry of cfg.custom_states) {
      if (!(rawEntry == null ? void 0 : rawEntry.active) || !rawEntry.name) {
        continue;
      }
      const clean = (0, import_objectManager.sanitizeName)(rawEntry.name);
      if (!clean) {
        findings.push({
          severity: "warn",
          category: "Custom",
          message: isDe ? `Custom-Datenpunkt '${rawEntry.name}' ergibt nach Bereinigung eine leere ID.` : `Custom datapoint '${rawEntry.name}' results in an empty sanitized ID.`
        });
        continue;
      }
      const prev = seenCustom.get(clean);
      if (prev) {
        findings.push({
          severity: "error",
          category: "Custom",
          message: isDe ? `Namenskollision: '${rawEntry.name}' und '${prev}' f\xFChren beide auf 'Custom.${clean}'.` : `Naming collision: '${rawEntry.name}' and '${prev}' both resolve to 'Custom.${clean}'.`
        });
      } else {
        seenCustom.set(clean, rawEntry.name);
      }
    }
  }
  const sensorResults = await Promise.all(sensorChecks.map((spec) => checkForeignSensor(adapter, spec, isDe)));
  for (const list of sensorResults) {
    findings.push(...list);
  }
  if (!isReadOnly && !isSimulation) {
    const modbusUsable = isModbusMode && Boolean((_a = adapter.modbusManager) == null ? void 0 : _a.isAvailable);
    const isShi = modbusUsable && ((_b = adapter.modbusManager) == null ? void 0 : _b.protocolVersion) === "shi";
    const hasModbusHz = modbusUsable && cleanBool(cfg.sync_modbus_holding_23);
    const hasModbusWw = modbusUsable && cleanBool(cfg.sync_modbus_holding_5);
    const hasModbusZip = modbusUsable && cleanBool(cfg.sync_modbus_coil_7);
    if (cleanBool(cfg.pv_active)) {
      if (cleanNum(cfg.pv_boost_ww, 0) > 0 && !hasModbusWw) {
        eepromItems.push(
          isDe ? "PV-Boost Warmwasser (Holding 5 / 10006 nicht \xFCber Modbus aktiv)" : "PV Boost Hot Water (Holding 5 / 10006 not routed via Modbus)"
        );
      }
      if (cleanNum(cfg.pv_boost_hz, 0) > 0 && !hasModbusHz) {
        eepromItems.push(
          isDe ? "PV-Boost Heizung-Offset (Holding 23 / 10002 nicht \xFCber Modbus aktiv)" : "PV Boost Heating Offset (Holding 23 / 10002 not routed via Modbus)"
        );
      }
    }
    if (cleanBool(cfg.regelung_aktiv)) {
      if (!hasModbusHz || !hasModbusWw) {
        eepromItems.push(
          isDe ? "Takt-Optimierung (schreibt Parallelverschiebung / WW-Soll nativ, solange Modbus-Register Holding 5 & 23 nicht aktiv sind)" : "Cycle Optimization (writes heating offset / DHW target natively unless Modbus Holding 5 & 23 are enabled)"
        );
      }
    }
    if (cleanBool(cfg.hup_optimierung_aktiv)) {
      eepromItems.push(
        isDe ? "HUP-Spannungsoptimierung (P0867/P0868 \u2013 immer nativer EEPROM-Write)" : "HUP voltage optimization (P0867/P0868 \u2013 always native EEPROM write)"
      );
    }
    if (cleanBool(cfg.zip_optimierung_aktiv)) {
      const zipMode = cleanStr(cfg.zip_control_mode) || "controller";
      if (zipMode === "controller" || zipMode === "modbus" && !hasModbusZip) {
        eepromItems.push(
          isDe ? "ZIP-Steuerung \xFCber internen Luxtronik-Regler (schreibt Zeittabellen / Entl\xFCftung ins EEPROM)" : "ZIP control via internal Luxtronik controller (writes timer tables / deaeration to EEPROM)"
        );
      }
    }
    if (cleanBool(cfg.idle_defaults_aktiv) && !isShi) {
      eepromItems.push(
        isDe ? "Leerlauf-Vorgabewerte (Endpunkt, Fu\xDFpunkt, Hysteresen ohne SHI-Bypass)" : "Idle defaults (curve endpoints and hystereses without SHI bypass)"
      );
    }
  }
  const errors = findings.filter((f) => f.severity === "error").length;
  const warnings = findings.filter((f) => f.severity === "warn").length;
  const ok = errors === 0;
  const lines = [];
  if (errors === 0 && warnings === 0) {
    lines.push(
      isDe ? `\u2705 Konfiguration gepr\xFCft: Keine Fehler oder Warnungen (${sensorChecks.length} Sensoren \xFCberpr\xFCft).` : `\u2705 Configuration validated: No errors or warnings (${sensorChecks.length} sensors checked).`
    );
  } else {
    lines.push(
      isDe ? `Pr\xFCfergebnis: ${errors} Fehler, ${warnings} Warnung(en) (${sensorChecks.length} Sensoren \xFCberpr\xFCft):` : `Validation result: ${errors} error(s), ${warnings} warning(s) (${sensorChecks.length} sensors checked):`
    );
    for (const f of findings) {
      const icon = f.severity === "error" ? "\u274C" : "\u26A0\uFE0F";
      lines.push(`${icon} [${f.category}] ${f.message}`);
    }
  }
  lines.push("");
  if (isReadOnly) {
    lines.push(
      isDe ? "\u{1F512} Betriebsmodus Read-Only: Keine EEPROM- oder Modbus-Schreibzugriffe aktiv." : "\u{1F512} Read-Only mode: No EEPROM or Modbus hardware writes active."
    );
  } else if (isSimulation) {
    lines.push(
      isDe ? "\u{1F9EA} Simulationsmodus (Dry-Run): Alle Hardware-Schreibzugriffe werden blockiert und im Entscheidungsprotokoll geloggt." : "\u{1F9EA} Simulation mode (Dry-Run): All hardware writes are blocked and logged to the decision log."
    );
  } else if (eepromItems.length === 0) {
    lines.push(
      isDe ? "\u{1F6E1}\uFE0F EEPROM-Check: Alle aktiven Regelungen laufen verschlei\xDFfrei (Modbus-RAM / externe Aktoren)." : "\u{1F6E1}\uFE0F EEPROM check: All active controls run wear-free (Modbus RAM / external relays)."
    );
  } else {
    lines.push(
      isDe ? "\u2139\uFE0F Folgende aktive Einstellungen nutzen native EEPROM-Schreibzugriffe (Port 8889):" : "\u2139\uFE0F The following active settings use native EEPROM writes (Port 8889):"
    );
    for (const item of eepromItems) {
      lines.push(`\u2022 ${item}`);
    }
  }
  return {
    ok,
    errors,
    warnings,
    findings,
    eepromItems,
    summaryText: lines.join("\n")
  };
}
async function generatePvPreviewSvg(adapter, incomingParams = {}) {
  const cfg = {
    ...adapter.config,
    ...incomingParams
  };
  const isDe = cleanStr(cfg.language) === "de" || adapter.config.language === "de";
  const warnings = [];
  const readSensorWatts = async (oid, unitSetting, signSetting, absOnly, label) => {
    var _a;
    if (!oid) {
      return { watts: 0, rawText: "\u2013", valid: false };
    }
    try {
      const [st, obj] = await Promise.all([
        adapter.getForeignStateAsync(oid),
        adapter.getForeignObjectAsync(oid)
      ]);
      if (!st || st.val === null || st.val === void 0) {
        warnings.push(isDe ? `${label}: kein aktueller Wert` : `${label}: no current value`);
        return { watts: 0, rawText: "null", valid: false };
      }
      const rawNum = cleanNum(st.val, NaN);
      if (!Number.isFinite(rawNum)) {
        warnings.push(isDe ? `${label}: ung\xFCltige Zahl` : `${label}: invalid number`);
        return { watts: 0, rawText: String(st.val), valid: false };
      }
      const objUnit = normalizeUnit((_a = obj == null ? void 0 : obj.common) == null ? void 0 : _a.unit);
      const isKw = unitSetting === "kW";
      if (!isKw && objUnit === "kw") {
        warnings.push(
          isDe ? `${label}: Objekt meldet kW, Einstellung ist W!` : `${label}: Object reports kW, setting is W!`
        );
      } else if (isKw && objUnit === "w") {
        warnings.push(
          isDe ? `${label}: Objekt meldet W, Einstellung ist kW!` : `${label}: Object reports W, setting is kW!`
        );
      }
      let watts = isKw ? rawNum * 1e3 : rawNum;
      if (absOnly) {
        watts = Math.abs(watts);
      } else if (signSetting === "negative") {
        watts = -watts;
      }
      const unitLabel = isKw ? "kW" : "W";
      return { watts: Math.round(watts), rawText: `${rawNum} ${unitLabel}`, valid: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      (0, import_logger.writeLog)(`[ConfigValidator] PV preview read failed for '${oid}': ${msg}`, "debug", adapter);
      warnings.push(isDe ? `${label}: nicht lesbar` : `${label}: unreadable`);
      return { watts: 0, rawText: "err", valid: false };
    }
  };
  const gridDp = cleanStr(cfg.pv_feed_in_dp);
  const gridImpDp = cleanStr(cfg.pv_grid_import_dp);
  const batActive = cleanBool(cfg.pv_battery_active);
  const batDp = batActive ? cleanStr(cfg.pv_battery_dp) : "";
  const batDisDp = batActive ? cleanStr(cfg.pv_battery_discharge_dp) : "";
  const wpActive = cleanBool(cfg.pv_wp_power_active);
  const wpDp = wpActive ? cleanStr(cfg.pv_wp_power_dp) : "";
  const prodDp = cleanStr(cfg.pv_production_dp);
  const gridUnit = cleanStr(cfg.pv_feed_in_unit) === "kW" ? "kW" : "W";
  const gridSign = cleanStr(cfg.pv_feed_in_sign) === "negative" ? "negative" : "positive";
  const batUnit = cleanStr(cfg.pv_battery_unit) === "kW" ? "kW" : "W";
  const batSign = cleanStr(cfg.pv_battery_sign) === "negative" ? "negative" : "positive";
  const wpUnit = cleanStr(cfg.pv_wp_power_unit) === "kW" ? "kW" : "W";
  const prodUnit = cleanStr(cfg.pv_production_unit) === "kW" ? "kW" : "W";
  const [gridRes, gridImpRes, batRes, batDisRes, wpRes, prodRes] = await Promise.all([
    readSensorWatts(gridDp, gridUnit, gridSign, false, isDe ? "Netz" : "Grid"),
    readSensorWatts(gridImpDp, gridUnit, null, true, isDe ? "Netzbezug" : "Grid import"),
    readSensorWatts(batDp, batUnit, batSign, false, isDe ? "Batterie" : "Battery"),
    readSensorWatts(batDisDp, batUnit, null, true, isDe ? "Bat.-Entladung" : "Bat. discharge"),
    readSensorWatts(wpDp, wpUnit, null, false, "WP"),
    readSensorWatts(prodDp, prodUnit, null, true, isDe ? "PV-Erzeugung" : "PV production")
  ]);
  const netGridW = gridRes.watts - gridImpRes.watts;
  const netBatteryW = batRes.watts - batDisRes.watts;
  const wpPowerW = wpRes.watts > 0 ? wpRes.watts : 0;
  const pvProductionW = prodDp && prodRes.valid ? prodRes.watts : null;
  const realSurplusW = netGridW + netBatteryW;
  const totalSurplusW = realSurplusW + wpPowerW;
  const startW = cleanNum(cfg.pv_threshold_start, 2e3);
  const stopW = cleanNum(cfg.pv_threshold_stop, 0);
  if (startW <= stopW) {
    warnings.push(
      isDe ? `Start (${startW} W) <= Stopp (${stopW} W)!` : `Start (${startW} W) <= Stop (${stopW} W)!`
    );
  }
  const fmtW = (w, signed = true) => `${signed && w > 0 ? "+" : ""}${Math.round(w)} W`;
  const colorFor = (w) => w > 0 ? "#22c55e" : w < 0 ? "#ef4444" : "#94a3b8";
  const statusText = !gridDp ? isDe ? "Kein Netz-Datenpunkt gew\xE4hlt" : "No grid datapoint selected" : totalSurplusW >= startW ? isDe ? `Startschwelle erreicht (${fmtW(totalSurplusW, false)} \u2265 ${startW} W)` : `Start threshold reached (${fmtW(totalSurplusW, false)} \u2265 ${startW} W)` : totalSurplusW <= stopW ? isDe ? `Unter Stoppschwelle (${fmtW(totalSurplusW, false)} \u2264 ${stopW} W)` : `Below stop threshold (${fmtW(totalSurplusW, false)} \u2264 ${stopW} W)` : isDe ? `Wartet: ${fmtW(totalSurplusW, false)} von ${startW} W ben\xF6tigt` : `Waiting: ${fmtW(totalSurplusW, false)} of ${startW} W needed`;
  const statusColor = totalSurplusW >= startW ? "#22c55e" : totalSurplusW <= stopW ? "#ef4444" : "#eab308";
  const warnLine = warnings.length > 0 ? `\u26A0 ${warnings.slice(0, 2).join(" \xB7 ")}` : "";
  const prodInfo = pvProductionW !== null ? isDe ? ` \xB7 PV-Erzeugung: ${fmtW(pvProductionW, false)}` : ` \xB7 PV production: ${fmtW(pvProductionW, false)}` : "";
  const title = isDe ? "PV-Live-Bilanzvorschau (mit aktuellen Vorzeichen & Einheiten)" : "PV Live Balance Preview (with selected signs & units)";
  const lblGrid = isDe ? "Netz (+Einsp. / -Bezug)" : "Grid (+Export / -Import)";
  const lblBat = isDe ? "Batterie (+Laden / -Entl.)" : "Battery (+Chg / -Disch)";
  const lblWp = isDe ? "WP-Kompensation" : "WP Compensation";
  const lblTotal = isDe ? "Berechneter \xDCberschuss" : "Calculated Surplus";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 156" width="720" height="156">
  <rect x="1" y="1" width="718" height="154" rx="10" fill="#141820" stroke="#2c3545" stroke-width="1.5"/>
  <text x="16" y="24" fill="#f1f5f9" font-family="Segoe UI, Arial, sans-serif" font-size="13" font-weight="700">${escapeXml(title)}</text>
  <text x="704" y="24" text-anchor="end" fill="${statusColor}" font-family="Segoe UI, Arial, sans-serif" font-size="12" font-weight="700">${escapeXml(statusText)}</text>

  <g font-family="Segoe UI, Arial, sans-serif">
    <rect x="16" y="38" width="160" height="72" rx="8" fill="#1c2330" stroke="#2c3545"/>
    <text x="26" y="56" fill="#94a3b8" font-size="10.5">${escapeXml(lblGrid)}</text>
    <text x="26" y="81" fill="${colorFor(netGridW)}" font-size="18" font-weight="700">${escapeXml(fmtW(netGridW))}</text>
    <text x="26" y="100" fill="#64748b" font-size="10">Raw: ${escapeXml(gridRes.rawText)}</text>

    <text x="184" y="79" text-anchor="middle" fill="#64748b" font-size="16" font-weight="700">+</text>

    <rect x="192" y="38" width="160" height="72" rx="8" fill="#1c2330" stroke="#2c3545"/>
    <text x="202" y="56" fill="#94a3b8" font-size="10.5">${escapeXml(lblBat)}</text>
    <text x="202" y="81" fill="${batActive ? colorFor(netBatteryW) : "#64748b"}" font-size="18" font-weight="700">${escapeXml(batActive ? fmtW(netBatteryW) : "\u2013")}</text>
    <text x="202" y="100" fill="#64748b" font-size="10">${escapeXml(batActive ? `Raw: ${batRes.rawText}` : isDe ? "inaktiv" : "disabled")}</text>

    <text x="360" y="79" text-anchor="middle" fill="#64748b" font-size="16" font-weight="700">+</text>

    <rect x="368" y="38" width="152" height="72" rx="8" fill="#1c2330" stroke="#2c3545"/>
    <text x="378" y="56" fill="#94a3b8" font-size="10.5">${escapeXml(lblWp)}</text>
    <text x="378" y="81" fill="${wpActive ? "#38bdf8" : "#64748b"}" font-size="18" font-weight="700">${escapeXml(wpActive ? fmtW(wpPowerW, false) : "\u2013")}</text>
    <text x="378" y="100" fill="#64748b" font-size="10">${escapeXml(wpActive ? `Raw: ${wpRes.rawText}` : isDe ? "inaktiv" : "disabled")}</text>

    <text x="529" y="79" text-anchor="middle" fill="#eab308" font-size="18" font-weight="700">=</text>

    <rect x="538" y="38" width="166" height="72" rx="8" fill="#1e241b" stroke="#eab308" stroke-opacity="0.6"/>
    <text x="548" y="56" fill="#fde047" font-size="10.5" font-weight="600">${escapeXml(lblTotal)}</text>
    <text x="548" y="81" fill="${statusColor}" font-size="19" font-weight="700">${escapeXml(fmtW(totalSurplusW))}</text>
    <text x="548" y="100" fill="#94a3b8" font-size="10">${escapeXml(isDe ? `Ohne WP: ${fmtW(realSurplusW)}` : `Excl. WP: ${fmtW(realSurplusW)}`)}</text>
  </g>

  <text x="16" y="138" fill="${warnLine ? "#f59e0b" : "#94a3b8"}" font-family="Segoe UI, Arial, sans-serif" font-size="11">${escapeXml(
    warnLine || (isDe ? `Schwellen: Stopp ${stopW} W \xB7 Start ${startW} W \xB7 Vorzeichen Netz='${gridSign}', Batterie='${batSign}'${prodInfo}` : `Thresholds: Stop ${stopW} W \xB7 Start ${startW} W \xB7 Signs grid='${gridSign}', battery='${batSign}'${prodInfo}`)
  )}</text>
</svg>`;
  const base64DataUri = `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
  return {
    svg,
    base64DataUri,
    netGridW,
    netBatteryW,
    wpPowerW,
    pvProductionW,
    realSurplusW,
    totalSurplusW,
    warnings
  };
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  generatePvPreviewSvg,
  validateAdapterConfig
});
//# sourceMappingURL=configValidator.js.map
