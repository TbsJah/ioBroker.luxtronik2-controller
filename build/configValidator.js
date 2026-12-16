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
  CONFIG_VALIDATION_STATE_ID: () => CONFIG_VALIDATION_STATE_ID,
  generatePvPreviewSvg: () => generatePvPreviewSvg,
  getLastConfigValidationReport: () => getLastConfigValidationReport,
  parseStrictCustomFactor: () => parseStrictCustomFactor,
  validateAdapterConfig: () => validateAdapterConfig
});
module.exports = __toCommonJS(configValidator_exports);
var import_actionHandlers = require("./actionHandlers");
var import_logger = require("./logger");
var import_objectManager = require("./objectManager");
var import_stateMapping = require("./stateMapping");
const CONFIG_VALIDATION_STATE_ID = "Information.12_SystemInfo.config_validation_json";
const STRICT_NUMBER_REGEX = /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/;
const STRICT_FRACTION_REGEX = /^([+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+))\s*\/\s*([+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+))$/;
const lastValidationReportByAdapter = /* @__PURE__ */ new WeakMap();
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
function parseStrictFiniteNumber(val) {
  if (typeof val === "number") {
    return Number.isFinite(val) ? val : null;
  }
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (!trimmed || !STRICT_NUMBER_REGEX.test(trimmed)) {
      return null;
    }
    const parsed = Number(trimmed.replace(",", "."));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}
function hasExplicitConfigValue(val) {
  if (val === void 0 || val === null) {
    return false;
  }
  if (typeof val === "string") {
    const trimmed = val.trim();
    return trimmed !== "" && trimmed !== "undefined" && trimmed !== "null";
  }
  return true;
}
function readStrictConfigNumber(cfg, field, fallback, options) {
  var _a, _b;
  const raw = cfg[field];
  if (!hasExplicitConfigValue(raw)) {
    return { value: fallback, invalid: false };
  }
  const parsed = parseStrictFiniteNumber(raw);
  if (parsed !== null) {
    return { value: parsed, invalid: false };
  }
  const suggestion = options.isDe ? (_a = options.suggestionDe) != null ? _a : `G\xFCltige Zahl eingeben (z. B. ${fallback}).` : (_b = options.suggestionEn) != null ? _b : `Enter a valid number (e.g. ${fallback}).`;
  options.findings.push({
    severity: "error",
    category: options.category,
    field,
    suggestion,
    message: options.isDe ? `${options.labelDe} (${field}): Ung\xFCltiger Zahlenwert '${String(raw)}'. ${suggestion}` : `${options.labelEn} (${field}): Invalid numeric value '${String(raw)}'. ${suggestion}`
  });
  return { value: fallback, invalid: true };
}
function parseStrictCustomFactor(raw) {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw !== 0 ? raw : null;
  }
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  const simple = parseStrictFiniteNumber(trimmed);
  if (simple !== null) {
    return simple !== 0 ? simple : null;
  }
  const frac = trimmed.match(STRICT_FRACTION_REGEX);
  if (!frac) {
    return null;
  }
  const num = Number(frac[1].replace(",", "."));
  const den = Number(frac[2].replace(",", "."));
  if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) {
    return null;
  }
  const res = num / den;
  return Number.isFinite(res) && res !== 0 ? res : null;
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
  return typeof unit === "string" ? unit.trim().toLowerCase().replace(/\s+/g, "") : "";
}
function detectUnitConflict(expectedUnit, rawObjUnit, isDe) {
  if (!expectedUnit) {
    return null;
  }
  const objUnit = normalizeUnit(rawObjUnit);
  if (!objUnit) {
    return null;
  }
  const displayUnit = String(rawObjUnit).trim();
  if (expectedUnit === "W" && (objUnit === "kw" || objUnit === "kwh" || objUnit === "mw" || objUnit === "mwh")) {
    return {
      message: isDe ? `Einheit im Objekt ist '${displayUnit}', konfiguriert ist 'W' (Faktor 1000 pr\xFCfen!).` : `Object unit is '${displayUnit}', configured as 'W' (check factor 1000!).`,
      suggestion: isDe ? "Einheit in der Adapter-Konfiguration auf 'kW' umstellen oder passenden Watt-Datenpunkt w\xE4hlen." : "Change the configured unit to 'kW' or select a Watt datapoint."
    };
  }
  if (expectedUnit === "kW" && (objUnit === "w" || objUnit === "wh" || objUnit === "mw" || objUnit === "mwh")) {
    return {
      message: isDe ? `Einheit im Objekt ist '${displayUnit}', konfiguriert ist 'kW' (Faktor 1000 pr\xFCfen!).` : `Object unit is '${displayUnit}', configured as 'kW' (check factor 1000!).`,
      suggestion: isDe ? "Einheit in der Adapter-Konfiguration auf 'W' umstellen oder passenden kW-Datenpunkt w\xE4hlen." : "Change the configured unit to 'W' or select a kW datapoint."
    };
  }
  if (expectedUnit === "kWh" && (objUnit === "wh" || objUnit === "w" || objUnit === "kw" || objUnit === "mwh")) {
    return {
      message: isDe ? `Einheit '${displayUnit}' weicht von erwarteten 'kWh' ab.` : `Unit '${displayUnit}' differs from expected 'kWh'.`,
      suggestion: isDe ? "Z\xE4hler-Datenpunkt mit Einheit kWh w\xE4hlen oder Umrechnung pr\xFCfen." : "Select an energy counter datapoint in kWh or verify unit scaling."
    };
  }
  return null;
}
function formatValidationFailure(reason, detail, isDe) {
  switch (reason) {
    case "missing":
      return isDe ? "kein aktueller Wert (null/leer)" : "no current value (null/empty)";
    case "bad_quality":
      return isDe ? `schlechte Sensorqualit\xE4t (${detail})` : `bad sensor quality (${detail})`;
    case "unconfirmed":
      return isDe ? "Wert ist unbest\xE4tigt (ack=false)" : "value is unconfirmed (ack=false)";
    case "stale":
      return isDe ? `Messwert veraltet (${detail})` : `stale value (${detail})`;
    case "invalid_timestamp":
      return isDe ? `ung\xFCltiger Zeitstempel (${detail})` : `invalid timestamp (${detail})`;
    case "invalid_type":
    case "invalid_number":
      return isDe ? `ung\xFCltige Zahl (${detail})` : `invalid number (${detail})`;
    case "out_of_range":
      return isDe ? `au\xDFerhalb des zul\xE4ssigen Bereichs (${detail})` : `value out of range (${detail})`;
  }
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
      field: spec.field,
      message: isDe ? `${spec.label} (${oid}): Objekt konnte nicht gelesen werden (${msg}).` : `${spec.label} (${oid}): Failed to read object (${msg}).`
    });
    return findings;
  }
  if (!obj || obj.type !== "state") {
    findings.push({
      severity: "error",
      category: spec.category,
      field: spec.field,
      suggestion: isDe ? "G\xFCltige State-Objekt-ID \xFCber den Objekt-Browser ausw\xE4hlen." : "Select an existing state object ID via the object browser.",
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
      field: spec.field,
      message: isDe ? `${spec.label} (${oid}): Typ ist '${objType}', erwartet '${spec.expectedType}'.` : `${spec.label} (${oid}): Type is '${objType}', expected '${spec.expectedType}'.`
    });
  }
  if (spec.requireWritable && common.write === false) {
    findings.push({
      severity: "error",
      category: spec.category,
      field: spec.field,
      suggestion: isDe ? "Einen beschreibbaren Aktor-Datenpunkt (write=true) w\xE4hlen." : "Select a writable actuator datapoint (write=true).",
      message: isDe ? `${spec.label} (${oid}): Datenpunkt ist schreibgesch\xFCtzt (write=false).` : `${spec.label} (${oid}): Datapoint is read-only (write=false).`
    });
  }
  const unitConflict = detectUnitConflict(spec.expectedUnit, common.unit, isDe);
  if (unitConflict) {
    findings.push({
      severity: "warn",
      category: spec.category,
      field: spec.field,
      suggestion: unitConflict.suggestion,
      message: `${spec.label} (${oid}): ${unitConflict.message}`
    });
  }
  try {
    const st = await adapter.getForeignStateAsync(oid);
    if (!st || st.val === null || st.val === void 0 || st.val === "") {
      findings.push({
        severity: "warn",
        category: spec.category,
        field: spec.field,
        message: isDe ? `${spec.label} (${oid}): Liefert aktuell keinen Wert (null/leer).` : `${spec.label} (${oid}): Currently has no value (null/empty).`
      });
      return findings;
    }
    if (st.q !== void 0 && st.q !== null && st.q !== 0) {
      const qText = typeof st.q === "number" && Number.isFinite(st.q) ? `0x${st.q.toString(16)}` : String(st.q);
      findings.push({
        severity: "warn",
        category: spec.category,
        field: spec.field,
        message: isDe ? `${spec.label} (${oid}): Qualit\xE4tskennzeichen meldet Fehler/St\xF6rung (q=${qText}).` : `${spec.label} (${oid}): Quality flag indicates uncertain/bad value (q=${qText}).`
      });
    }
    if (st.ack === false) {
      findings.push({
        severity: "warn",
        category: spec.category,
        field: spec.field,
        message: isDe ? `${spec.label} (${oid}): Aktueller Wert ist unbest\xE4tigt (ack=false).` : `${spec.label} (${oid}): Current value is unconfirmed (ack=false).`
      });
    }
    let numeric = NaN;
    if (spec.expectedType === "number") {
      const numRes = (0, import_actionHandlers.readValidatedNumberState)(
        { ...st, q: 0, ack: true },
        {
          requireAck: false,
          maxAgeMs: void 0
        }
      );
      if (!numRes.ok) {
        findings.push({
          severity: "error",
          category: spec.category,
          field: spec.field,
          message: isDe ? `${spec.label} (${oid}): Aktueller Wert '${String(st.val)}' ist keine g\xFCltige Zahl (${numRes.detail}).` : `${spec.label} (${oid}): Current value '${String(st.val)}' is not a valid number (${numRes.detail}).`
        });
      } else {
        numeric = numRes.value;
      }
    } else if (spec.expectedType === "boolean") {
      if (typeof st.val !== "boolean") {
        if (isCoercibleBooleanValue(st.val)) {
          findings.push({
            severity: "warn",
            category: spec.category,
            field: spec.field,
            message: isDe ? `${spec.label} (${oid}): Aktueller Wert '${String(st.val)}' ist kein nativer Boolean (erwartet true/false).` : `${spec.label} (${oid}): Current value '${String(st.val)}' is not a native boolean (expected true/false).`
          });
        } else {
          findings.push({
            severity: "error",
            category: spec.category,
            field: spec.field,
            message: isDe ? `${spec.label} (${oid}): Aktueller Wert '${String(st.val)}' ist kein g\xFCltiger Boolean-Wert.` : `${spec.label} (${oid}): Current value '${String(st.val)}' is not a valid boolean value.`
          });
        }
      }
    }
    if (spec.maxAgeSec && typeof st.ts === "number" && Number.isFinite(st.ts) && st.ts > 0) {
      const ageSec = Math.max(0, Math.round((Date.now() - st.ts) / 1e3));
      const isIdleZero = spec.ignoreStaleWhenZero === true && Number.isFinite(numeric) && Math.abs(numeric) < 1e-3;
      if (ageSec > spec.maxAgeSec && !isIdleZero) {
        findings.push({
          severity: "warn",
          category: spec.category,
          field: spec.field,
          message: isDe ? `${spec.label} (${oid}): Messwert ist ${ageSec} s alt (Limit: ${spec.maxAgeSec} s).` : `${spec.label} (${oid}): Value is ${ageSec} s old (limit: ${spec.maxAgeSec} s).`
        });
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    findings.push({
      severity: "warn",
      category: spec.category,
      field: spec.field,
      message: isDe ? `${spec.label} (${oid}): Aktueller State nicht lesbar (${msg}).` : `${spec.label} (${oid}): Could not read current state (${msg}).`
    });
  }
  return findings;
}
function evaluateChannelCapabilities(adapter, cfg, isDe, findings) {
  const opMode = cleanStr(cfg.operation_mode) || "readonly";
  const isReadOnly = opMode === "readonly";
  const isSimulation = opMode === "simulation";
  const isModbusMode = opMode === "modbus";
  const modbusActiveCfg = cleanBool(cfg.modbus_active);
  const modbusMgr = adapter.modbusManager;
  const modbusAvailable = Boolean(modbusMgr == null ? void 0 : modbusMgr.isAvailable);
  const protocolVersion = cleanStr(modbusMgr == null ? void 0 : modbusMgr.protocolVersion) || "unknown";
  const supportsWrite = (register, isCoil = false) => {
    if (!modbusMgr) {
      return false;
    }
    if (typeof modbusMgr.supportsWrite === "function") {
      return modbusMgr.supportsWrite(register, isCoil);
    }
    return modbusAvailable;
  };
  const modbusUsable = isModbusMode && modbusActiveCfg && modbusAvailable;
  const isShiReady = modbusUsable && protocolVersion === "shi";
  if (isModbusMode && !modbusActiveCfg) {
    findings.push({
      severity: "warn",
      category: "Modbus",
      field: "modbus_active",
      suggestion: isDe ? "Modbus TCP im Verbindungspanel aktivieren oder Betriebsmodus auf Nativ umstellen." : "Enable Modbus TCP in the connection panel or switch operating mode to Native.",
      message: isDe ? 'Betriebsmodus steht auf "Modbus", aber "Modbus TCP aktivieren" ist ausgeschaltet \u2013 Schreibbefehle weichen auf natives TCP aus oder werden blockiert.' : 'Operating mode is set to "Modbus", but "Enable Modbus TCP" is disabled \u2014 writes will fall back to native TCP or be blocked.'
    });
  } else if (isModbusMode && modbusActiveCfg && modbusMgr && !modbusAvailable) {
    findings.push({
      severity: "warn",
      category: "Modbus",
      field: "modbus_port",
      suggestion: isDe ? "Modbus-TCP-Verbindung, Port (Standard 502) und Freigabe in der W\xE4rmepumpen-Steuerung pr\xFCfen." : "Verify Modbus TCP connectivity, port (default 502), and heat pump controller settings.",
      message: isDe ? "Modbus TCP ist konfiguriert, aber derzeit nicht verf\xFCgbar (offline/Handshake fehlgeschlagen). Unterst\xFCtzte Schreibkan\xE4le fallen ggf. auf natives TCP zur\xFCck; Modbus-exklusive Aktionen (z. B. Fehler-Reset) sind gesperrt." : "Modbus TCP is configured, but currently unavailable (offline/handshake failed). Supported writes may fall back to native TCP; Modbus-only actions (e.g. error reset) are blocked."
    });
  }
  const checkRegisterOp = (spec) => {
    const modbusConfigured = isModbusMode && modbusActiveCfg && cleanBool(cfg[spec.configKey]);
    const modbusSupported = modbusConfigured && modbusAvailable && supportsWrite(spec.register, spec.isCoil);
    if (modbusConfigured && modbusAvailable && typeof (modbusMgr == null ? void 0 : modbusMgr.supportsWrite) === "function" && !modbusMgr.supportsWrite(spec.register, spec.isCoil)) {
      findings.push({
        severity: "warn",
        category: "Modbus",
        field: spec.configKey,
        suggestion: isDe ? spec.nativeFallbackAllowed ? `Option '${spec.configKey}' deaktivieren oder Firmware-/Protokollunterst\xFCtzung (${protocolVersion}) pr\xFCfen.` : `Diese Aktion steht im Protokoll '${protocolVersion}' nicht \xFCber Modbus zur Verf\xFCgung.` : spec.nativeFallbackAllowed ? `Disable '${spec.configKey}' or check firmware/protocol support (${protocolVersion}).` : `This action is not supported via Modbus in protocol '${protocolVersion}'.`,
        message: isDe ? `${spec.labelDe} (${spec.configKey}, ${spec.isCoil ? "Coil" : "Holding"} ${spec.register}): Im aktuellen Modbus-Protokoll '${protocolVersion}' nicht unterst\xFCtzt (${spec.nativeFallbackAllowed ? "Fallback auf natives TCP" : "Aktion blockiert"}).` : `${spec.labelEn} (${spec.configKey}, ${spec.isCoil ? "Coil" : "Holding"} ${spec.register}): Not supported by active Modbus protocol '${protocolVersion}' (${spec.nativeFallbackAllowed ? "falls back to native TCP" : "action blocked"}).`
      });
    }
    let effectiveRoute;
    let note;
    if (isReadOnly) {
      effectiveRoute = "readonly";
      note = isDe ? "Read-Only aktiv \u2013 keine Schreibzugriffe" : "Read-only active \u2014 writes disabled";
    } else if (isSimulation) {
      effectiveRoute = "simulation";
      note = isDe ? "Simulationsmodus \u2013 Schreibzugriffe nur protokolliert" : "Simulation mode \u2014 writes logged only";
    } else if (modbusSupported) {
      effectiveRoute = "modbus";
      note = isDe ? `\xDCber Modbus (${protocolVersion}) unterst\xFCtzt` : `Supported via Modbus (${protocolVersion})`;
    } else if (spec.altRoute) {
      effectiveRoute = spec.altRoute;
      note = spec.altRoute === "actor" ? isDe ? "Externer Aktor konfiguriert" : "External relay actor configured" : isDe ? "Kein unterst\xFCtzter Modbus-Kanal verf\xFCgbar (blockiert)" : "No supported Modbus channel available (blocked)";
    } else if (spec.nativeFallbackAllowed) {
      effectiveRoute = "tcp";
      note = isDe ? "Schreibt voraussichtlich \xFCber natives TCP (Port 8889)" : "Estimated to write via native TCP (Port 8889)";
    } else {
      effectiveRoute = "blocked";
      note = isDe ? "Nur \xFCber unterst\xFCtzten Modbus-Kanal erlaubt \u2013 derzeit blockiert" : "Allowed only via a supported Modbus channel \u2014 currently blocked";
    }
    return {
      usable: modbusSupported,
      status: {
        operation: spec.operation,
        effectiveRoute,
        modbusConfigured,
        modbusSupported,
        modbusAvailable,
        protocolVersion,
        note
      }
    };
  };
  const hzOp = checkRegisterOp({
    operation: "heating_offset",
    labelDe: "Heizung Parallelverschiebung",
    labelEn: "Heating offset",
    configKey: "sync_modbus_holding_23",
    register: 23,
    isCoil: false,
    nativeFallbackAllowed: true
  });
  const wwOp = checkRegisterOp({
    operation: "dhw_target",
    labelDe: "Warmwasser-Sollwert",
    labelEn: "DHW target temperature",
    configKey: "sync_modbus_holding_5",
    register: 5,
    isCoil: false,
    nativeFallbackAllowed: true
  });
  const zipMode = cleanStr(cfg.zip_control_mode) || "controller";
  const zipOp = checkRegisterOp({
    operation: "zip_pump",
    labelDe: "Zirkulationspumpe ZIP",
    labelEn: "Circulation pump ZIP",
    configKey: "sync_modbus_coil_7",
    register: 7,
    isCoil: true,
    nativeFallbackAllowed: zipMode !== "actor",
    altRoute: zipMode === "actor" ? "actor" : void 0
  });
  const resetOp = checkRegisterOp({
    operation: "error_reset",
    labelDe: "Ger\xE4tefehler-Reset",
    labelEn: "Device error reset",
    configKey: "sync_modbus_coil_6",
    register: 6,
    isCoil: true,
    nativeFallbackAllowed: false
  });
  return {
    channels: [hzOp.status, wwOp.status, zipOp.status, resetOp.status],
    hasModbusHz: hzOp.usable,
    hasModbusWw: wwOp.usable,
    hasModbusZip: zipOp.usable,
    hasModbusErrorReset: resetOp.usable,
    isShiReady
  };
}
async function publishValidationReport(adapter, report) {
  lastValidationReportByAdapter.set(adapter, report);
  if (typeof adapter.setStateAsync !== "function") {
    return;
  }
  try {
    if (typeof adapter.setObjectNotExistsAsync === "function") {
      await adapter.setObjectNotExistsAsync(CONFIG_VALIDATION_STATE_ID, {
        type: "state",
        common: {
          name: {
            en: "Configuration & channel validation report (JSON)",
            de: "Konfigurations- & Kanal-Pr\xFCfbericht (JSON)"
          },
          type: "string",
          role: "json",
          read: true,
          write: false
        },
        native: {}
      });
    }
    await adapter.setStateAsync(CONFIG_VALIDATION_STATE_ID, {
      val: JSON.stringify({
        ok: report.ok,
        errors: report.errors,
        warnings: report.warnings,
        timestamp: report.timestamp,
        operationMode: report.operationMode,
        checkedSensors: report.checkedSensors,
        findings: report.findings,
        channels: report.channels,
        eepromItems: report.eepromItems,
        eepromAssessmentNote: report.eepromAssessmentNote
      }),
      ack: true
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`[ConfigValidator] Could not publish validation diagnostics state: ${msg}`, "debug", adapter);
  }
}
function getLastConfigValidationReport(adapter) {
  var _a;
  return (_a = lastValidationReportByAdapter.get(adapter)) != null ? _a : null;
}
async function validateAdapterConfig(adapter, incomingConfig) {
  var _a, _b;
  const cfg = {
    ...adapter.config,
    ...incomingConfig && typeof incomingConfig === "object" ? incomingConfig : {}
  };
  const isDe = cleanStr(cfg.language) === "de";
  const findings = [];
  const eepromItems = [];
  const host = cleanStr(cfg.host);
  if (!host) {
    findings.push({
      severity: "error",
      category: isDe ? "Verbindung" : "Connection",
      field: "host",
      suggestion: isDe ? "IP-Adresse oder Hostnamen der Luxtronik-Steuerung eintragen." : "Enter the IP address or hostname of the Luxtronik controller.",
      message: isDe ? "Keine IP-Adresse / kein Hostname konfiguriert." : "No heat pump IP/host configured."
    });
  }
  const intervalRes = readStrictConfigNumber(cfg, "interval", 45, {
    category: isDe ? "Verbindung" : "Connection",
    labelDe: "Abfrageintervall",
    labelEn: "Polling interval",
    isDe,
    findings,
    suggestionDe: "Ganzzahl zwischen 10 und 3600 Sekunden eingeben (Standard: 45).",
    suggestionEn: "Enter a number between 10 and 3600 seconds (default: 45)."
  });
  if (!intervalRes.invalid && (intervalRes.value < 10 || intervalRes.value > 3600)) {
    findings.push({
      severity: "warn",
      category: isDe ? "Verbindung" : "Connection",
      field: "interval",
      suggestion: isDe ? "Wert zwischen 10 und 3600 s w\xE4hlen." : "Choose a value between 10 and 3600 s.",
      message: isDe ? `Abfrageintervall (${intervalRes.value} s) liegt au\xDFerhalb von 10\u20133600 s und wird intern begrenzt.` : `Polling interval (${intervalRes.value} s) is outside 10\u20133600 s and will be clamped automatically.`
    });
  }
  const opMode = cleanStr(cfg.operation_mode) || "readonly";
  const isReadOnly = opMode === "readonly";
  const isSimulation = opMode === "simulation";
  const isModbusMode = opMode === "modbus";
  if (isModbusMode && cleanBool(cfg.modbus_active)) {
    const modbusPortRes = readStrictConfigNumber(cfg, "modbus_port", 502, {
      category: "Modbus",
      labelDe: "Modbus Port",
      labelEn: "Modbus port",
      isDe,
      findings,
      suggestionDe: "G\xFCltigen TCP-Port zwischen 1 und 65535 eingeben (Standard: 502).",
      suggestionEn: "Enter a valid TCP port between 1 and 65535 (default: 502)."
    });
    if (!modbusPortRes.invalid && (!Number.isInteger(modbusPortRes.value) || modbusPortRes.value < 1 || modbusPortRes.value > 65535)) {
      findings.push({
        severity: "error",
        category: "Modbus",
        field: "modbus_port",
        suggestion: isDe ? "Standardport 502 verwenden." : "Use standard port 502.",
        message: isDe ? `Modbus Port (${modbusPortRes.value}) ist kein g\xFCltiger TCP-Port (1\u201365535).` : `Modbus port (${modbusPortRes.value}) is not a valid TCP port (1\u201365535).`
      });
    }
  }
  const channelEval = evaluateChannelCapabilities(adapter, cfg, isDe, findings);
  let isCompressorRunning = true;
  try {
    const vdState = await adapter.getStateAsync((0, import_stateMapping.getDpPath)("VD1out"));
    if (vdState && (vdState.val === 0 || vdState.val === false || vdState.val === "0")) {
      isCompressorRunning = false;
    }
  } catch {
  }
  if (!isReadOnly && cleanBool(cfg.hup_optimierung_aktiv)) {
    const minHzRes = readStrictConfigNumber(cfg, "sync_heating_system_circ_pump_voltage_minimal_heating", 3, {
      category: "HUP",
      labelDe: "HUP Heizen Minimalspannung",
      labelEn: "HUP Heating minimal voltage",
      isDe,
      findings
    });
    const maxHzRes = readStrictConfigNumber(cfg, "sync_heating_system_circ_pump_voltage_nominal_heating", 7, {
      category: "HUP",
      labelDe: "HUP Heizen Nominalspannung",
      labelEn: "HUP Heating nominal voltage",
      isDe,
      findings
    });
    if (!minHzRes.invalid && !maxHzRes.invalid && minHzRes.value >= maxHzRes.value) {
      findings.push({
        severity: "error",
        category: "HUP",
        field: "sync_heating_system_circ_pump_voltage_minimal_heating",
        suggestion: isDe ? "Minimalspannung kleiner als Nominalspannung setzen." : "Set minimal voltage lower than nominal voltage.",
        message: isDe ? `HUP Heizen: Minimalspannung (${minHzRes.value} V) muss kleiner als Nominalspannung (${maxHzRes.value} V) sein.` : `HUP Heating: Minimal voltage (${minHzRes.value} V) must be smaller than nominal voltage (${maxHzRes.value} V).`
      });
    }
    const minWwRes = readStrictConfigNumber(cfg, "sync_heating_system_circ_pump_voltage_minimal_water", 3, {
      category: "HUP",
      labelDe: "HUP Warmwasser Minimalspannung",
      labelEn: "HUP Hot Water minimal voltage",
      isDe,
      findings
    });
    const maxWwRes = readStrictConfigNumber(cfg, "sync_heating_system_circ_pump_voltage_nominal_water", 10, {
      category: "HUP",
      labelDe: "HUP Warmwasser Nominalspannung",
      labelEn: "HUP Hot Water nominal voltage",
      isDe,
      findings
    });
    if (!minWwRes.invalid && !maxWwRes.invalid && minWwRes.value >= maxWwRes.value) {
      findings.push({
        severity: "error",
        category: "HUP",
        field: "sync_heating_system_circ_pump_voltage_minimal_water",
        suggestion: isDe ? "Minimalspannung kleiner als Nominalspannung setzen." : "Set minimal voltage lower than nominal voltage.",
        message: isDe ? `HUP Warmwasser: Minimalspannung (${minWwRes.value} V) muss kleiner als Nominalspannung (${maxWwRes.value} V) sein.` : `HUP Hot Water: Minimal voltage (${minWwRes.value} V) must be smaller than nominal voltage (${maxWwRes.value} V).`
      });
    }
    const spreadMinRes = readStrictConfigNumber(cfg, "hup_spreizung_min", 6.5, {
      category: "HUP",
      labelDe: "HUP Spreizung Minimum",
      labelEn: "HUP spread minimum",
      isDe,
      findings
    });
    const spreadMaxRes = readStrictConfigNumber(cfg, "hup_spreizung_max", 7.5, {
      category: "HUP",
      labelDe: "HUP Spreizung Maximum",
      labelEn: "HUP spread maximum",
      isDe,
      findings
    });
    if (!spreadMinRes.invalid && !spreadMaxRes.invalid && spreadMinRes.value >= spreadMaxRes.value) {
      findings.push({
        severity: "error",
        category: "HUP",
        field: "hup_spreizung_min",
        suggestion: isDe ? "Unteres Spreizungslimit kleiner als oberes Limit w\xE4hlen (z. B. 6,5 / 7,5 K)." : "Set minimum spread lower than maximum spread (e.g. 6.5 / 7.5 K).",
        message: isDe ? `HUP Spreizung: Minimum (${spreadMinRes.value} K) muss kleiner als Maximum (${spreadMaxRes.value} K) sein.` : `HUP spread: Minimum (${spreadMinRes.value} K) must be smaller than maximum (${spreadMaxRes.value} K).`
      });
    }
    const voltLimMinRes = readStrictConfigNumber(cfg, "hup_voltage_limit_min", 3, {
      category: "HUP",
      labelDe: "HUP Spannungsgrenze Minimum",
      labelEn: "HUP voltage limit minimum",
      isDe,
      findings
    });
    const voltLimMaxRes = readStrictConfigNumber(cfg, "hup_voltage_limit_max", 10, {
      category: "HUP",
      labelDe: "HUP Spannungsgrenze Maximum",
      labelEn: "HUP voltage limit maximum",
      isDe,
      findings
    });
    if (!voltLimMinRes.invalid && !voltLimMaxRes.invalid && voltLimMinRes.value >= voltLimMaxRes.value) {
      findings.push({
        severity: "error",
        category: "HUP",
        field: "hup_voltage_limit_min",
        suggestion: isDe ? "Minimale Spannungsgrenze kleiner als maximale Grenze setzen." : "Set minimum voltage limit lower than maximum voltage limit.",
        message: isDe ? `HUP Spannungsgrenzen: Minimum (${voltLimMinRes.value} V) muss kleiner als Maximum (${voltLimMaxRes.value} V) sein.` : `HUP voltage limits: Minimum (${voltLimMinRes.value} V) must be smaller than maximum (${voltLimMaxRes.value} V).`
      });
    }
    const hupStepRes = readStrictConfigNumber(cfg, "hup_voltage_step", 0.25, {
      category: "HUP",
      labelDe: "HUP Schrittweite",
      labelEn: "HUP voltage step",
      isDe,
      findings
    });
    if (!hupStepRes.invalid && hupStepRes.value <= 0) {
      findings.push({
        severity: "error",
        category: "HUP",
        field: "hup_voltage_step",
        suggestion: isDe ? "Positive Schrittweite setzen (z. B. 0,25 V)." : "Set a positive step (e.g. 0.25 V).",
        message: isDe ? `HUP Schrittweite (${hupStepRes.value} V) muss gr\xF6\xDFer als 0 sein.` : `HUP voltage step (${hupStepRes.value} V) must be greater than 0.`
      });
    }
    const hupIntervalRes = readStrictConfigNumber(cfg, "hup_interval_min", 10, {
      category: "HUP",
      labelDe: "HUP Pr\xFCfintervall",
      labelEn: "HUP check interval",
      isDe,
      findings
    });
    if (!hupIntervalRes.invalid && hupIntervalRes.value < 1) {
      findings.push({
        severity: "warn",
        category: "HUP",
        field: "hup_interval_min",
        suggestion: isDe ? "Mindestens 1 Minute w\xE4hlen (empfohlen: 10 min)." : "Use at least 1 min (recommended: 10 min).",
        message: isDe ? `HUP Pr\xFCfintervall (${hupIntervalRes.value} min) ist zu klein und wird intern auf mindestens 1 min begrenzt.` : `HUP interval (${hupIntervalRes.value} min) is too small and will be clamped to at least 1 min.`
      });
    }
  }
  const sensorChecks = [];
  if (!isReadOnly && cleanBool(cfg.pv_active)) {
    const startWRes = readStrictConfigNumber(cfg, "pv_threshold_start", 2e3, {
      category: "PV",
      labelDe: "PV-Startschwelle",
      labelEn: "PV start threshold",
      isDe,
      findings
    });
    const stopWRes = readStrictConfigNumber(cfg, "pv_threshold_stop", 0, {
      category: "PV",
      labelDe: "PV-Stoppschwelle",
      labelEn: "PV stop threshold",
      isDe,
      findings
    });
    if (!startWRes.invalid && !stopWRes.invalid && startWRes.value <= stopWRes.value) {
      findings.push({
        severity: "error",
        category: "PV",
        field: "pv_threshold_start",
        suggestion: isDe ? "Startschwelle deutlich h\xF6her als Stoppschwelle setzen (Hysterese)." : "Set start threshold higher than stop threshold (hysteresis).",
        message: isDe ? `PV-Startschwelle (${startWRes.value} W) muss gr\xF6\xDFer als Stoppschwelle (${stopWRes.value} W) sein.` : `PV start threshold (${startWRes.value} W) must be greater than stop threshold (${stopWRes.value} W).`
      });
    }
    const boostWwRes = readStrictConfigNumber(cfg, "pv_boost_ww", 0, {
      category: "PV",
      labelDe: "PV WW-Boost",
      labelEn: "PV DHW boost",
      isDe,
      findings
    });
    const boostHzRes = readStrictConfigNumber(cfg, "pv_boost_hz", 0, {
      category: "PV",
      labelDe: "PV Heizungs-Boost",
      labelEn: "PV heating boost",
      isDe,
      findings
    });
    if (!boostWwRes.invalid && !boostHzRes.invalid && boostWwRes.value <= 0 && boostHzRes.value <= 0) {
      findings.push({
        severity: "warn",
        category: "PV",
        field: "pv_boost_ww",
        suggestion: isDe ? "Mindestens WW-Boost oder Heizungs-Boost gr\xF6\xDFer 0 K konfigurieren." : "Configure either DHW boost or heating boost above 0 K.",
        message: isDe ? "PV-\xDCberschuss ist aktiv, aber sowohl WW-Boost als auch Heizungs-Boost stehen auf 0 K." : "PV surplus is enabled, but both DHW boost and heating boost are set to 0 K."
      });
    }
    const maxAgeRes = readStrictConfigNumber(cfg, "pv_sensor_max_age_sec", 300, {
      category: "PV",
      labelDe: "PV Sensor-Maximalalter",
      labelEn: "PV sensor max age",
      isDe,
      findings
    });
    const maxAgeSec = Math.max(5, maxAgeRes.value);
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
        field: "pv_feed_in_dp",
        suggestion: isDe ? "Netz-Einspeise-/Salden-Datenpunkt im PV-Panel ausw\xE4hlen." : "Select a grid export/balance datapoint in the PV panel.",
        message: isDe ? "PV-\xDCberschuss ist aktiv, aber kein Netz-Datenpunkt ausgew\xE4hlt." : "PV surplus is enabled, but no grid datapoint is selected."
      });
    } else {
      sensorChecks.push({
        category: "PV",
        label: isDe ? "Netz-Datenpunkt" : "Grid datapoint",
        field: "pv_feed_in_dp",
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
        field: "pv_grid_import_dp",
        oid: gridImportDp,
        expectedType: "number",
        expectedUnit: gridUnit,
        maxAgeSec,
        ignoreStaleWhenZero: true
      });
    }
    if (cleanBool(cfg.pv_battery_active)) {
      const batDp = cleanStr(cfg.pv_battery_dp);
      if (!batDp) {
        findings.push({
          severity: "warn",
          category: "PV",
          field: "pv_battery_dp",
          message: isDe ? "Batterie-Ber\xFCcksichtigung ist aktiv, aber kein Batterie-Datenpunkt gew\xE4hlt." : "Battery integration is enabled, but no battery datapoint is selected."
        });
      } else {
        sensorChecks.push({
          category: "PV",
          label: isDe ? "Batterie-Leistung" : "Battery power",
          field: "pv_battery_dp",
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
          field: "pv_battery_discharge_dp",
          oid: batDisDp,
          expectedType: "number",
          expectedUnit: batUnit,
          maxAgeSec,
          ignoreStaleWhenZero: true
        });
      }
    }
    if (cleanBool(cfg.pv_wp_power_active)) {
      const wpDp = cleanStr(cfg.pv_wp_power_dp);
      if (!wpDp) {
        findings.push({
          severity: "warn",
          category: "PV",
          field: "pv_wp_power_dp",
          message: isDe ? "WP-Leistungskompensation ist aktiv, aber kein WP-Leistungsdatenpunkt gew\xE4hlt." : "Heat pump power compensation is enabled, but no WP power datapoint is selected."
        });
      } else {
        sensorChecks.push({
          category: "PV",
          label: isDe ? "WP-Leistung" : "Heat pump power",
          field: "pv_wp_power_dp",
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
        field: "pv_production_dp",
        oid: prodDp,
        expectedType: "number",
        expectedUnit: prodUnit
      });
    }
    if (cleanBool(cfg.pv_sunset_cutoff_active)) {
      try {
        const sysConfig = await adapter.getForeignObjectAsync("system.config");
        const sysCommon = (sysConfig == null ? void 0 : sysConfig.common) || {};
        const lat = parseStrictFiniteNumber(sysCommon.latitude);
        const lon = parseStrictFiniteNumber(sysCommon.longitude);
        if (lat === null || lon === null || lat === 0 && lon === 0) {
          findings.push({
            severity: "warn",
            category: "PV",
            field: "pv_sunset_cutoff_active",
            suggestion: isDe ? "Breiten- und L\xE4ngengrad in den ioBroker-Systemeinstellungen (system.config) hinterlegen." : "Configure latitude and longitude in ioBroker system settings (system.config).",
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
          field: "cop_oid_power_total",
          message: isDe ? 'COP-Stromquelle steht auf "Extern", aber keine Stromz\xE4hler-OID ist eingetragen.' : 'COP power source is set to "External", but no meter OID is configured.'
        });
      } else {
        sensorChecks.push({
          category: "COP",
          label: isDe ? "Externer Stromz\xE4hler" : "External power meter",
          field: "cop_oid_power_total",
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
          field: "cop_oid_thermal_total",
          message: isDe ? 'COP-W\xE4rmequelle steht auf "Extern", aber keine WMZ-OID ist eingetragen.' : 'COP thermal source is set to "External", but no heat meter OID is configured.'
        });
      } else {
        sensorChecks.push({
          category: "COP",
          label: isDe ? "Externer W\xE4rmemengenz\xE4hler" : "External heat meter",
          field: "cop_oid_thermal_total",
          oid,
          expectedType: "number",
          expectedUnit: "kWh"
        });
      }
    }
    if (cleanBool(cfg.cop_cost_active)) {
      const fixedPriceRes = readStrictConfigNumber(cfg, "cop_price_fixed_eur", 0.32, {
        category: "COP",
        labelDe: "Fix-/Fallback-Strompreis",
        labelEn: "Fixed/fallback electricity price",
        isDe,
        findings,
        suggestionDe: "Nicht-negativen Preis in \u20AC/kWh eingeben (z. B. 0,32).",
        suggestionEn: "Enter a non-negative price in \u20AC/kWh (e.g. 0.32)."
      });
      if (!fixedPriceRes.invalid && fixedPriceRes.value < 0) {
        findings.push({
          severity: "error",
          category: "COP",
          field: "cop_price_fixed_eur",
          suggestion: isDe ? "Wert \u2265 0 \u20AC/kWh eingeben." : "Enter a value \u2265 0 \u20AC/kWh.",
          message: isDe ? `Fix-Strompreis (${fixedPriceRes.value} \u20AC/kWh) darf nicht negativ sein.` : `Fixed electricity price (${fixedPriceRes.value} \u20AC/kWh) must not be negative.`
        });
      }
      if (cleanBool(cfg.cop_pv_use_feed_in_tariff)) {
        const feedInRes = readStrictConfigNumber(cfg, "cop_pv_feed_in_tariff_eur", 0.082, {
          category: "COP",
          labelDe: "PV-Einspeiseverg\xFCtung",
          labelEn: "PV feed-in tariff",
          isDe,
          findings
        });
        if (!feedInRes.invalid && feedInRes.value < 0) {
          findings.push({
            severity: "error",
            category: "COP",
            field: "cop_pv_feed_in_tariff_eur",
            suggestion: isDe ? "Wert \u2265 0 \u20AC/kWh eingeben." : "Enter a value \u2265 0 \u20AC/kWh.",
            message: isDe ? `Einspeiseverg\xFCtung (${feedInRes.value} \u20AC/kWh) darf nicht negativ sein.` : `Feed-in tariff (${feedInRes.value} \u20AC/kWh) must not be negative.`
          });
        }
      }
      if (cleanStr(cfg.cop_price_source) === "external") {
        const oid = cleanStr(cfg.cop_price_oid);
        if (!oid) {
          findings.push({
            severity: "error",
            category: "COP",
            field: "cop_price_oid",
            message: isDe ? "Dynamischer Strompreis ist aktiviert, aber keine Preis-OID eingetragen." : "Dynamic electricity price is enabled, but no price OID is configured."
          });
        } else {
          sensorChecks.push({
            category: "COP",
            label: isDe ? "Dynamischer Strompreis" : "Dynamic electricity price",
            field: "cop_price_oid",
            oid,
            expectedType: "number"
          });
        }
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
        field: "actors",
        message: isDe ? 'ZIP-Modus steht auf "Externer Aktor", aber kein Relais-Datenpunkt ist konfiguriert.' : 'ZIP mode is set to "External actor", but no relay datapoint is configured.'
      });
    }
    if (zipMode === "modbus" && (!isModbusMode || !cleanBool(cfg.sync_modbus_coil_7))) {
      findings.push({
        severity: "warn",
        category: "ZIP",
        field: "sync_modbus_coil_7",
        suggestion: isDe ? 'Betriebsmodus auf "Modbus" stellen und Coil 7 (ZIP / 10070) aktivieren.' : 'Switch operating mode to "Modbus" and enable Coil 7 (ZIP / 10070).',
        message: isDe ? 'ZIP-Modus steht auf "Modbus", aber der Betriebsmodus ist nicht "Modbus" oder Coil 7 (ZIP / 10070) ist nicht aktiviert.' : 'ZIP mode is set to "Modbus", but operating mode is not "Modbus" or Coil 7 (ZIP / 10070) is disabled.'
      });
    }
    for (const actor of validActors) {
      const relayOid = cleanStr(actor.zip_external_relay_id);
      sensorChecks.push({
        category: "ZIP",
        label: `Relais '${cleanStr(actor.name) || relayOid}'`,
        field: "actors",
        oid: relayOid,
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
            field: "motionSensors",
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
        field: "hc_total_flow_dp",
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
            field: "heating_manifolds",
            oid: sDp,
            expectedType: "number"
          });
        }
        if (fDp) {
          sensorChecks.push({
            category: isDe ? "Heizkreise" : "Heating Circuits",
            label: `${mName} (${isDe ? "Durchfluss" : "Flow"})`,
            field: "heating_manifolds",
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
            field: "heating_circuits",
            oid: rDp,
            expectedType: "number"
          });
        }
        const rmDp = cleanStr(c.roomTempDp);
        if (rmDp) {
          sensorChecks.push({
            category: isDe ? "Heizkreise" : "Heating Circuits",
            label: `${cName} (${isDe ? "Raum" : "Room"})`,
            field: "heating_circuits",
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
        field: "history_instance",
        message: isDe ? "History-Autokonfiguration ist aktiviert, aber keine Ziel-Instanz (z. B. influxdb.0 / history.0) ausgew\xE4hlt." : "History auto-configuration is enabled, but no target instance (e.g. influxdb.0 / history.0) is selected."
      });
    } else {
      try {
        const instObj = await adapter.getForeignObjectAsync(`system.adapter.${historyInstance}`);
        if (!instObj || String(instObj.type) !== "instance") {
          findings.push({
            severity: "error",
            category: "History",
            field: "history_instance",
            message: isDe ? `Gew\xE4hlte History-Instanz '${historyInstance}' existiert nicht (system.adapter.${historyInstance} nicht gefunden).` : `Selected history instance '${historyInstance}' does not exist (system.adapter.${historyInstance} not found).`
          });
        }
      } catch {
      }
    }
  }
  if (Array.isArray(cfg.custom_states)) {
    const seenCustom = /* @__PURE__ */ new Map();
    const customEntries = cfg.custom_states;
    for (let i = 0; i < customEntries.length; i++) {
      const rawEntry = customEntries[i];
      if (!(rawEntry == null ? void 0 : rawEntry.active)) {
        continue;
      }
      if (rawEntry.name) {
        const clean = (0, import_objectManager.sanitizeName)(rawEntry.name);
        if (!clean) {
          findings.push({
            severity: "warn",
            category: "Custom",
            field: `custom_states[${i}].name`,
            message: isDe ? `Custom-Datenpunkt '${rawEntry.name}' ergibt nach Bereinigung eine leere ID.` : `Custom datapoint '${rawEntry.name}' results in an empty sanitized ID.`
          });
        } else {
          const prev = seenCustom.get(clean);
          if (prev) {
            findings.push({
              severity: "error",
              category: "Custom",
              field: `custom_states[${i}].name`,
              suggestion: isDe ? "Eindeutigen Namen f\xFCr jeden Custom-Datenpunkt vergeben." : "Assign a unique name to each custom datapoint.",
              message: isDe ? `Namenskollision: '${rawEntry.name}' und '${prev}' f\xFChren beide auf 'Custom.${clean}'.` : `Naming collision: '${rawEntry.name}' and '${prev}' both resolve to 'Custom.${clean}'.`
            });
          } else {
            seenCustom.set(clean, rawEntry.name);
          }
        }
      }
      const rawFactor = rawEntry.factor;
      if (hasExplicitConfigValue(rawFactor) && parseStrictCustomFactor(rawFactor) === null) {
        const suggestion = isDe ? "G\xFCltige Zahl ungleich 0 oder Bruch eingeben (z. B. '0.1', '0,1' oder '1/3600')." : "Enter a valid non-zero number or fraction (e.g. '0.1' or '1/3600').";
        findings.push({
          severity: "error",
          category: "Custom",
          field: `custom_states[${i}].factor`,
          suggestion,
          message: isDe ? `Custom-Datenpunkt '${rawEntry.name || `#${i + 1}`}': Ung\xFCltiger Umrechnungsfaktor '${String(rawFactor)}'. ${suggestion}` : `Custom datapoint '${rawEntry.name || `#${i + 1}`}': Invalid conversion factor '${String(rawFactor)}'. ${suggestion}`
        });
      }
      const rawIndex = rawEntry.index;
      if (hasExplicitConfigValue(rawIndex)) {
        const parsedIdx = parseStrictFiniteNumber(rawIndex);
        if (parsedIdx === null || !Number.isInteger(parsedIdx) || parsedIdx < 0) {
          const suggestion = isDe ? "Nicht-negative Ganzzahl als Register-Index angeben (z. B. 10)." : "Provide a non-negative integer register index (e.g. 10).";
          findings.push({
            severity: "error",
            category: "Custom",
            field: `custom_states[${i}].index`,
            suggestion,
            message: isDe ? `Custom-Datenpunkt '${rawEntry.name || `#${i + 1}`}': Ung\xFCltiger Index '${String(rawIndex)}'. ${suggestion}` : `Custom datapoint '${rawEntry.name || `#${i + 1}`}': Invalid index '${String(rawIndex)}'. ${suggestion}`
          });
        }
      }
    }
  }
  const sensorResults = await Promise.all(sensorChecks.map((spec) => checkForeignSensor(adapter, spec, isDe)));
  for (const list of sensorResults) {
    findings.push(...list);
  }
  if (!isReadOnly && !isSimulation) {
    const { hasModbusHz, hasModbusWw, hasModbusZip, isShiReady } = channelEval;
    if (cleanBool(cfg.pv_active)) {
      const boostWw = (_a = parseStrictFiniteNumber(cfg.pv_boost_ww)) != null ? _a : 0;
      const boostHz = (_b = parseStrictFiniteNumber(cfg.pv_boost_hz)) != null ? _b : 0;
      if (boostWw > 0 && !hasModbusWw) {
        eepromItems.push(
          isDe ? "PV-Boost Warmwasser (Holding 5 / 10006 aktuell nicht \xFCber unterst\xFCtzten Modbus-Kanal aktiv \u2192 gesch\xE4tzter nativer TCP-Write)" : "PV Boost Hot Water (Holding 5 / 10006 not active via supported Modbus channel \u2192 estimated native TCP write)"
        );
      }
      if (boostHz > 0 && !hasModbusHz) {
        eepromItems.push(
          isDe ? "PV-Boost Heizung-Offset (Holding 23 / 10002 aktuell nicht \xFCber unterst\xFCtzten Modbus-Kanal aktiv \u2192 gesch\xE4tzter nativer TCP-Write)" : "PV Boost Heating Offset (Holding 23 / 10002 not active via supported Modbus channel \u2192 estimated native TCP write)"
        );
      }
    }
    if (cleanBool(cfg.regelung_aktiv)) {
      if (!hasModbusHz || !hasModbusWw) {
        eepromItems.push(
          isDe ? "Takt-Optimierung (schreibt Parallelverschiebung / WW-Soll nativ \xFCber TCP, solange Holding 5 & 23 nicht \xFCber Modbus unterst\xFCtzt sind)" : "Cycle Optimization (writes heating offset / DHW target via native TCP unless Holding 5 & 23 are supported via Modbus)"
        );
      }
    }
    if (cleanBool(cfg.hup_optimierung_aktiv)) {
      eepromItems.push(
        isDe ? "HUP-Spannungsoptimierung (P0867/P0868 \u2013 Routing immer \xFCber natives TCP)" : "HUP voltage optimization (P0867/P0868 \u2013 always routed via native TCP)"
      );
    }
    if (cleanBool(cfg.zip_optimierung_aktiv)) {
      const zipMode = cleanStr(cfg.zip_control_mode) || "controller";
      if (zipMode === "controller" || zipMode === "modbus" && !hasModbusZip) {
        eepromItems.push(
          isDe ? "ZIP-Steuerung \xFCber internen Luxtronik-Regler (schreibt Zeittabellen / Entl\xFCftung \xFCber natives TCP)" : "ZIP control via internal Luxtronik controller (writes timer tables / deaeration via native TCP)"
        );
      }
    }
    if (cleanBool(cfg.idle_defaults_aktiv) && !isShiReady) {
      eepromItems.push(
        isDe ? "Leerlauf-Vorgabewerte (Endpunkt, Fu\xDFpunkt, Hysteresen ohne aktiven SHI-Bypass \u2192 natives TCP)" : "Idle defaults (curve endpoints and hystereses without active SHI bypass \u2192 native TCP)"
      );
    }
  }
  const eepromAssessmentNote = isDe ? "Hinweis: Die EEPROM-/Routing-Auswertung basiert auf der aktuellen Adapter-Konfiguration und erkannten Modbus-F\xE4higkeiten; sie ist eine technische Einsch\xE4tzung und keine Hersteller-Lebensdauergarantie." : "Note: The EEPROM/routing assessment reflects current adapter configuration and detected Modbus capabilities; it is a technical routing estimate, not a manufacturer flash-lifetime guarantee.";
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
      isDe ? "\u{1F6E1}\uFE0F Routing-Einsch\xE4tzung: Alle aktiven Regelungen sind aktuell auf Modbus-RAM oder externe Aktoren geroutet (keine Hersteller-Lebensdauergarantie)." : "\u{1F6E1}\uFE0F Routing estimate: All active controls are currently routed to Modbus RAM or external relays (not a manufacturer lifetime guarantee)."
    );
  } else {
    lines.push(
      isDe ? "\u2139\uFE0F Routing-Einsch\xE4tzung \u2013 folgende aktive Einstellungen schreiben voraussichtlich nativ \xFCber TCP/Port 8889 (potenzieller EEPROM-Zugriff):" : "\u2139\uFE0F Routing estimate \u2014 the following active settings are estimated to write via native TCP/Port 8889 (potential EEPROM writes):"
    );
    for (const item of eepromItems) {
      lines.push(`\u2022 ${item}`);
    }
  }
  const report = {
    ok,
    errors,
    warnings,
    findings,
    eepromItems,
    summaryText: lines.join("\n"),
    timestamp: Date.now(),
    operationMode: opMode,
    checkedSensors: sensorChecks.length,
    channels: channelEval.channels,
    eepromAssessmentNote
  };
  await publishValidationReport(adapter, report);
  return report;
}
async function generatePvPreviewSvg(adapter, incomingParams = {}) {
  var _a, _b, _c, _d, _e, _f, _g, _h;
  const cfg = {
    ...adapter.config,
    ...incomingParams
  };
  const isDe = cleanStr(cfg.language) === "de" || adapter.config.language === "de";
  const warnings = [];
  const now = Date.now();
  const parsedMaxAge = parseStrictFiniteNumber(cfg.pv_sensor_max_age_sec);
  if (hasExplicitConfigValue(cfg.pv_sensor_max_age_sec) && parsedMaxAge === null) {
    warnings.push(
      isDe ? `Sensor-Maximalalter '${String(cfg.pv_sensor_max_age_sec)}' ung\xFCltig` : `Invalid sensor max age '${String(cfg.pv_sensor_max_age_sec)}'`
    );
  }
  const maxAgeSec = Math.max(5, parsedMaxAge != null ? parsedMaxAge : 300);
  const maxAgeMs = maxAgeSec * 1e3;
  let isCompressorRunning = true;
  try {
    const vdState = await adapter.getStateAsync((0, import_stateMapping.getDpPath)("VD1out"));
    if (vdState && (vdState.val === 0 || vdState.val === false || vdState.val === "0")) {
      isCompressorRunning = false;
    }
  } catch {
  }
  const readSensorWatts = async (oid, unitSetting, signSetting, absOnly, label, options = {}) => {
    var _a2;
    if (!oid) {
      return { oid: "", watts: 0, rawText: "\u2013", valid: false };
    }
    try {
      const [st, obj] = await Promise.all([
        adapter.getForeignStateAsync(oid),
        adapter.getForeignObjectAsync(oid)
      ]);
      const baseValidation = (0, import_actionHandlers.readValidatedNumberState)(st, {
        requireAck: true,
        now
      });
      if (!baseValidation.ok) {
        const reasonText = formatValidationFailure(baseValidation.reason, baseValidation.detail, isDe);
        warnings.push(`${label}: ${reasonText}`);
        return {
          oid,
          watts: 0,
          rawText: (st == null ? void 0 : st.val) === null || (st == null ? void 0 : st.val) === void 0 ? "null" : String(st.val),
          valid: false,
          failureReason: baseValidation.reason,
          quality: typeof (st == null ? void 0 : st.q) === "number" ? st.q : void 0
        };
      }
      const rawNum = baseValidation.value;
      const ageSec = baseValidation.ageMs !== null ? Math.max(0, Math.round(baseValidation.ageMs / 1e3)) : null;
      if (options.enforceFreshness && baseValidation.ageMs !== null && baseValidation.ageMs > maxAgeMs) {
        const isIdleZero = options.ignoreStaleWhenZero === true && Math.abs(rawNum) < 1e-3;
        if (!isIdleZero) {
          warnings.push(
            isDe ? `${label}: Messwert veraltet (${ageSec} s > ${maxAgeSec} s)` : `${label}: stale value (${ageSec} s > ${maxAgeSec} s)`
          );
          return {
            oid,
            watts: 0,
            rawText: `${rawNum} ${unitSetting} (${ageSec}s)`,
            valid: false,
            failureReason: "stale",
            quality: baseValidation.quality,
            ageSec
          };
        }
      }
      const unitConflict = detectUnitConflict(
        unitSetting,
        (_a2 = obj == null ? void 0 : obj.common) == null ? void 0 : _a2.unit,
        isDe
      );
      if (unitConflict) {
        warnings.push(`${label}: ${unitConflict.message}`);
      }
      const isKw = unitSetting === "kW";
      let watts = isKw ? rawNum * 1e3 : rawNum;
      if (absOnly) {
        watts = Math.abs(watts);
      } else if (signSetting === "negative") {
        watts = -watts;
      }
      return {
        oid,
        watts: Math.round(watts),
        rawText: `${rawNum} ${unitSetting}`,
        valid: true,
        quality: baseValidation.quality,
        ageSec
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      (0, import_logger.writeLog)(`[ConfigValidator] PV preview read failed for '${oid}': ${msg}`, "debug", adapter);
      warnings.push(isDe ? `${label}: nicht lesbar` : `${label}: unreadable`);
      return { oid, watts: 0, rawText: "err", valid: false, failureReason: "unreadable" };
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
    readSensorWatts(gridDp, gridUnit, gridSign, false, isDe ? "Netz" : "Grid", {
      enforceFreshness: true,
      ignoreStaleWhenZero: Boolean(gridImpDp)
    }),
    readSensorWatts(gridImpDp, gridUnit, null, true, isDe ? "Netzbezug" : "Grid import", {
      enforceFreshness: true,
      ignoreStaleWhenZero: true
    }),
    readSensorWatts(batDp, batUnit, batSign, false, isDe ? "Batterie" : "Battery", {
      enforceFreshness: true,
      ignoreStaleWhenZero: true
    }),
    readSensorWatts(batDisDp, batUnit, null, true, isDe ? "Bat.-Entladung" : "Bat. discharge", {
      enforceFreshness: true,
      ignoreStaleWhenZero: true
    }),
    readSensorWatts(wpDp, wpUnit, null, false, "WP", {
      enforceFreshness: true,
      ignoreStaleWhenZero: !isCompressorRunning
    }),
    readSensorWatts(prodDp, prodUnit, null, true, isDe ? "PV-Erzeugung" : "PV production")
  ]);
  const netGridW = gridRes.watts - gridImpRes.watts;
  const netBatteryW = batRes.watts - batDisRes.watts;
  const wpPowerW = wpRes.watts > 0 ? wpRes.watts : 0;
  const pvProductionW = prodDp && prodRes.valid ? prodRes.watts : null;
  const realSurplusW = netGridW + netBatteryW;
  const totalSurplusW = realSurplusW + wpPowerW;
  const parsedStart = parseStrictFiniteNumber(cfg.pv_threshold_start);
  const parsedStop = parseStrictFiniteNumber(cfg.pv_threshold_stop);
  if (hasExplicitConfigValue(cfg.pv_threshold_start) && parsedStart === null) {
    warnings.push(
      isDe ? `Startschwelle '${String(cfg.pv_threshold_start)}' ung\xFCltig` : `Invalid start threshold '${String(cfg.pv_threshold_start)}'`
    );
  }
  if (hasExplicitConfigValue(cfg.pv_threshold_stop) && parsedStop === null) {
    warnings.push(
      isDe ? `Stoppschwelle '${String(cfg.pv_threshold_stop)}' ung\xFCltig` : `Invalid stop threshold '${String(cfg.pv_threshold_stop)}'`
    );
  }
  const startW = parsedStart != null ? parsedStart : 2e3;
  const stopW = parsedStop != null ? parsedStop : 0;
  if (startW <= stopW) {
    warnings.push(
      isDe ? `Start (${startW} W) <= Stopp (${stopW} W)!` : `Start (${startW} W) <= Stop (${stopW} W)!`
    );
  }
  let operationalValid = true;
  let blockedReason;
  if (!gridDp) {
    operationalValid = false;
    blockedReason = isDe ? "Kein Netz-Datenpunkt gew\xE4hlt" : "No grid datapoint selected";
  } else if (!gridRes.valid) {
    operationalValid = false;
    blockedReason = isDe ? `Blockiert: Netz-Sensor ung\xFCltig (${(_a = gridRes.failureReason) != null ? _a : "unbekannt"})` : `Blocked: Grid sensor invalid (${(_b = gridRes.failureReason) != null ? _b : "unknown"})`;
  } else if (gridImpDp && !gridImpRes.valid) {
    operationalValid = false;
    blockedReason = isDe ? `Blockiert: Netzbezug-Sensor ung\xFCltig (${(_c = gridImpRes.failureReason) != null ? _c : "unbekannt"})` : `Blocked: Grid import sensor invalid (${(_d = gridImpRes.failureReason) != null ? _d : "unknown"})`;
  } else if (batActive && batDp && !batRes.valid) {
    operationalValid = false;
    blockedReason = isDe ? `Blockiert: Batterie-Sensor ung\xFCltig (${(_e = batRes.failureReason) != null ? _e : "unbekannt"})` : `Blocked: Battery sensor invalid (${(_f = batRes.failureReason) != null ? _f : "unknown"})`;
  } else if (wpActive && wpDp && !wpRes.valid) {
    operationalValid = false;
    blockedReason = isDe ? `Blockiert: WP-Leistungssensor ung\xFCltig (${(_g = wpRes.failureReason) != null ? _g : "unbekannt"})` : `Blocked: WP power sensor invalid (${(_h = wpRes.failureReason) != null ? _h : "unknown"})`;
  }
  const fmtW = (w, signed = true) => `${signed && w > 0 ? "+" : ""}${Math.round(w)} W`;
  const colorFor = (w) => w > 0 ? "#22c55e" : w < 0 ? "#ef4444" : "#94a3b8";
  const statusText = !operationalValid ? blockedReason != null ? blockedReason : isDe ? "Blockiert: Sensordaten ung\xFCltig" : "Blocked: Sensor data invalid" : totalSurplusW >= startW ? isDe ? `Startschwelle erreicht (${fmtW(totalSurplusW, false)} \u2265 ${startW} W)` : `Start threshold reached (${fmtW(totalSurplusW, false)} \u2265 ${startW} W)` : totalSurplusW <= stopW ? isDe ? `Unter Stoppschwelle (${fmtW(totalSurplusW, false)} \u2264 ${stopW} W)` : `Below stop threshold (${fmtW(totalSurplusW, false)} \u2264 ${stopW} W)` : isDe ? `Wartet: ${fmtW(totalSurplusW, false)} von ${startW} W ben\xF6tigt` : `Waiting: ${fmtW(totalSurplusW, false)} of ${startW} W needed`;
  const statusColor = !operationalValid ? "#ef4444" : totalSurplusW >= startW ? "#22c55e" : totalSurplusW <= stopW ? "#ef4444" : "#eab308";
  const warnLine = warnings.length > 0 ? `\u26A0 ${warnings.slice(0, 2).join(" \xB7 ")}` : "";
  const prodInfo = pvProductionW !== null ? isDe ? ` \xB7 PV-Erzeugung: ${fmtW(pvProductionW, false)}` : ` \xB7 PV production: ${fmtW(pvProductionW, false)}` : "";
  const title = isDe ? "PV-Live-Bilanzvorschau (mit aktuellen Vorzeichen & Einheiten)" : "PV Live Balance Preview (with selected signs & units)";
  const lblGrid = isDe ? "Netz (+Einsp. / -Bezug)" : "Grid (+Export / -Import)";
  const lblBat = isDe ? "Batterie (+Laden / -Entl.)" : "Battery (+Chg / -Disch)";
  const lblWp = isDe ? "WP-Kompensation" : "WP Compensation";
  const lblTotal = isDe ? "Berechneter \xDCberschuss" : "Calculated Surplus";
  const gridDisplay = gridRes.valid ? fmtW(netGridW) : "\u2013";
  const batDisplay = batActive ? batRes.valid ? fmtW(netBatteryW) : "\u2013" : "\u2013";
  const wpDisplay = wpActive ? wpRes.valid ? fmtW(wpPowerW, false) : "\u2013" : "\u2013";
  const totalDisplay = operationalValid ? fmtW(totalSurplusW) : "\u2013";
  const realDisplay = operationalValid ? isDe ? `Ohne WP: ${fmtW(realSurplusW)}` : `Excl. WP: ${fmtW(realSurplusW)}` : isDe ? "Operativ blockiert" : "Operationally blocked";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 156" width="720" height="156">
  <rect x="1" y="1" width="718" height="154" rx="10" fill="#141820" stroke="#2c3545" stroke-width="1.5"/>
  <text x="16" y="24" fill="#f1f5f9" font-family="Segoe UI, Arial, sans-serif" font-size="13" font-weight="700">${escapeXml(title)}</text>
  <text x="704" y="24" text-anchor="end" fill="${statusColor}" font-family="Segoe UI, Arial, sans-serif" font-size="12" font-weight="700">${escapeXml(statusText)}</text>

  <g font-family="Segoe UI, Arial, sans-serif">
    <rect x="16" y="38" width="160" height="72" rx="8" fill="#1c2330" stroke="${gridRes.valid ? "#2c3545" : "#ef4444"}"/>
    <text x="26" y="56" fill="#94a3b8" font-size="10.5">${escapeXml(lblGrid)}</text>
    <text x="26" y="81" fill="${gridRes.valid ? colorFor(netGridW) : "#ef4444"}" font-size="18" font-weight="700">${escapeXml(gridDisplay)}</text>
    <text x="26" y="100" fill="#64748b" font-size="10">Raw: ${escapeXml(gridRes.rawText)}</text>

    <text x="184" y="79" text-anchor="middle" fill="#64748b" font-size="16" font-weight="700">+</text>

    <rect x="192" y="38" width="160" height="72" rx="8" fill="#1c2330" stroke="${!batActive || batRes.valid ? "#2c3545" : "#ef4444"}"/>
    <text x="202" y="56" fill="#94a3b8" font-size="10.5">${escapeXml(lblBat)}</text>
    <text x="202" y="81" fill="${batActive ? batRes.valid ? colorFor(netBatteryW) : "#ef4444" : "#64748b"}" font-size="18" font-weight="700">${escapeXml(batDisplay)}</text>
    <text x="202" y="100" fill="#64748b" font-size="10">${escapeXml(batActive ? `Raw: ${batRes.rawText}` : isDe ? "inaktiv" : "disabled")}</text>

    <text x="360" y="79" text-anchor="middle" fill="#64748b" font-size="16" font-weight="700">+</text>

    <rect x="368" y="38" width="152" height="72" rx="8" fill="#1c2330" stroke="${!wpActive || wpRes.valid ? "#2c3545" : "#ef4444"}"/>
    <text x="378" y="56" fill="#94a3b8" font-size="10.5">${escapeXml(lblWp)}</text>
    <text x="378" y="81" fill="${wpActive ? wpRes.valid ? "#38bdf8" : "#ef4444" : "#64748b"}" font-size="18" font-weight="700">${escapeXml(wpDisplay)}</text>
    <text x="378" y="100" fill="#64748b" font-size="10">${escapeXml(wpActive ? `Raw: ${wpRes.rawText}` : isDe ? "inaktiv" : "disabled")}</text>

    <text x="529" y="79" text-anchor="middle" fill="#eab308" font-size="18" font-weight="700">=</text>

    <rect x="538" y="38" width="166" height="72" rx="8" fill="#1e241b" stroke="${operationalValid ? "#eab308" : "#ef4444"}" stroke-opacity="0.7"/>
    <text x="548" y="56" fill="#fde047" font-size="10.5" font-weight="600">${escapeXml(lblTotal)}</text>
    <text x="548" y="81" fill="${statusColor}" font-size="19" font-weight="700">${escapeXml(totalDisplay)}</text>
    <text x="548" y="100" fill="#94a3b8" font-size="10">${escapeXml(realDisplay)}</text>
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
    warnings,
    operationalValid,
    blockedReason,
    sensors: {
      grid: gridRes,
      gridImport: gridImpRes,
      battery: batRes,
      batteryDischarge: batDisRes,
      wpPower: wpRes,
      production: prodRes
    }
  };
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  CONFIG_VALIDATION_STATE_ID,
  generatePvPreviewSvg,
  getLastConfigValidationReport,
  parseStrictCustomFactor,
  validateAdapterConfig
});
//# sourceMappingURL=configValidator.js.map
