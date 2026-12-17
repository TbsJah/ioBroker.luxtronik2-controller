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
var actions_exports = {};
__export(actions_exports, {
  ACTIONS_MAPPING: () => ACTIONS_MAPPING
});
module.exports = __toCommonJS(actions_exports);
const ACTIONS_MAPPING = {
  // ==========================================
  // Actions & VIRTUAL
  // ==========================================
  Dump_Raw_To_Log: {
    folder: "Actions",
    name: { en: "Write raw data to log", de: "Rohdaten ins Log schreiben" },
    role: "button",
    type: "boolean",
    isVirtual: true,
    capability: "virtual",
    writePersistence: "action_trigger",
    write: true,
    def: false,
    required: true
  },
  Regelung_Aktiv: {
    folder: "Actions",
    name: { en: "Toggle automatic system control", de: "Automatische Regelung aktivieren" },
    role: "switch",
    type: "boolean",
    isVirtual: true,
    capability: "virtual",
    writePersistence: "action_trigger",
    write: true,
    def: true,
    required: true
  },
  Schreibe_Debug_Log: {
    folder: "Actions",
    name: { en: "Toggle extended debug logging", de: "Erweitertes Debug-Logging aktivieren" },
    role: "switch",
    type: "boolean",
    isVirtual: true,
    capability: "virtual",
    writePersistence: "action_trigger",
    write: true,
    def: false,
    required: true
  },
  Setze_Vorgabewerte: {
    folder: "Actions",
    name: { en: "Set default values manually (e.g. idle)", de: "Vorgabewerte manuell setzen (z. B. Leerlauf)" },
    role: "button",
    type: "boolean",
    isVirtual: true,
    capability: "virtual",
    writePersistence: "action_trigger",
    write: true,
    def: false,
    required: true
  },
  Zwangsheizen: {
    folder: "Actions",
    name: { en: "Force heating (even without demand)", de: "Zwangsheizen ausl\xF6sen" },
    role: "button",
    type: "boolean",
    isVirtual: true,
    capability: "virtual",
    writePersistence: "action_trigger",
    write: true,
    def: false,
    required: true
  },
  Zwangswarmwasser: {
    folder: "Actions",
    name: { en: "Force hot water", de: "Zwangswarmwasser ausl\xF6sen" },
    role: "button",
    type: "boolean",
    isVirtual: true,
    capability: "virtual",
    writePersistence: "action_trigger",
    write: true,
    def: false,
    required: true
  },
  Activate_Zip: {
    folder: "Actions",
    name: { en: "Activate Circulation Pump (ZIP)", de: "Zirkulationspumpe (ZIP) aktivieren" },
    role: "switch",
    type: "boolean",
    write: true,
    luxWriteId: "Activate_Zip",
    isVirtual: true,
    capability: "virtual",
    writePersistence: "action_trigger",
    def: false,
    required: true,
    visiIndex: 59
  },
  action_last_result_json: {
    folder: "Actions",
    name: { en: "Last action execution result (JSON)", de: "Letztes Aktionsergebnis (JSON)" },
    role: "json",
    type: "string",
    isVirtual: true,
    capability: "virtual",
    writePersistence: "none",
    write: false,
    def: "{}",
    required: true
  },
  connection: {
    folder: "info",
    name: { en: "Connection status", de: "Verbindungsstatus" },
    role: "indicator.connected",
    type: "boolean",
    isVirtual: true,
    capability: "virtual",
    writePersistence: "none",
    write: false,
    def: false,
    required: true
  },
  lastUpdate: {
    folder: "info",
    name: { en: "Last update", de: "Letzter Abruf" },
    role: "value.time",
    type: "number",
    timeSemantics: "unix_timestamp",
    isVirtual: true,
    capability: "virtual",
    writePersistence: "none",
    write: false,
    def: 0,
    required: true
  },
  error_reset: {
    // B01-Fix: Strikte Modbus-Only-Aktion (Legacy Coil 0). Kein numerischer Native-TCP-Fallback!
    folder: "Actions",
    name: { en: "Reset Error (Modbus Legacy Coil 0 only)", de: "Fehler zur\xFCcksetzen (nur Modbus Legacy Coil 0)" },
    role: "button",
    type: "boolean",
    write: true,
    def: false,
    isVirtual: false,
    capability: "modbus_only",
    writePersistence: "action_trigger",
    availabilityNote: "Requires active Legacy Modbus TCP (Coil 0). Not supported on native TCP (8889) or V3.9x SHI without reset coil.",
    modbus: {
      type: "coil",
      register: 0,
      configKey: "sync_modbus_coil_0",
      protocolSupport: "legacy_only"
    }
  }
};
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  ACTIONS_MAPPING
});
//# sourceMappingURL=actions.js.map
