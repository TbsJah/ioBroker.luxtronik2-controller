"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var fs = __toESM(require("node:fs"));
var path = __toESM(require("node:path"));
var import_actions = require("../mapping/actions");
var import_info = require("../mapping/info");
var import_settings = require("../mapping/settings");
var import_tablesInfo = require("../mapping/tablesInfo");
var import_tablesSettings = require("../mapping/tablesSettings");
var import_mappingValidator = require("../mappingValidator");
var _a, _b, _c, _d, _e, _f, _g, _h, _i;
const FULL_WIDTH = { xs: 12, sm: 12, md: 12, lg: 12, xl: 12 };
const SYSTEM_ICON = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath fill='currentColor' d='M3 17v2h6v-2H3zM3 5v2h10V5H3zm10 16v-2h8v-2h-8v-2h-2v6h2zM7 9v2H3v2h4v2h2V9H7zm14 4v-2H11v2h10zm-6-4h2V7h4V5h-4V3h-2v6z'/%3E%3C/svg%3E";
const allMappings = {
  ...import_info.INFO_MAPPING,
  ...import_settings.SETTINGS_MAPPING,
  ...import_actions.ACTIONS_MAPPING,
  ...import_tablesInfo.TABLESINFO_MAPPING,
  ...import_tablesSettings.TABLESSETTINGS_MAPPING
};
const mappingValidation = (0, import_mappingValidator.validateMappings)();
for (const warn of mappingValidation.warnings) {
  console.warn(`\u26A0\uFE0F ${warn.message}`);
}
if (!mappingValidation.ok) {
  for (const err of mappingValidation.errors) {
    console.error(`\u274C ${err.message}`);
  }
  process.exitCode = 1;
}
function getCategoryId(folder) {
  return folder.replace(/[^a-zA-Z0-9]/g, "_").toLowerCase();
}
function getLocalizedLabel(name) {
  if (typeof name === "string") {
    return { en: name, de: name };
  }
  const en = name.en || name.de || "";
  const de = name.de || en;
  return { en, de };
}
function makeCollapsablePanel(label, items, extra = {}) {
  return {
    type: "panel",
    label,
    collapsable: true,
    ...FULL_WIDTH,
    ...extra,
    items
  };
}
function markExpertOnly(item) {
  if (!item || typeof item !== "object") {
    return;
  }
  if (!item.hidden) {
    item.hidden = "!data.expert_mode";
  } else if (typeof item.hidden === "string" && !item.hidden.includes("data.expert_mode")) {
    item.hidden = `!data.expert_mode || (${item.hidden})`;
  }
}
function ensureSimulationOption(connectionItems) {
  var _a2;
  const opModeOptions = (_a2 = connectionItems == null ? void 0 : connectionItems.operation_mode) == null ? void 0 : _a2.options;
  if (!Array.isArray(opModeOptions)) {
    return;
  }
  const simLabel = {
    en: "Simulation / Dry-Run (calculate rules, block all hardware writes)",
    de: "Simulation / Dry-Run (Regeln berechnen, alle Hardware-Befehle blockieren)",
    ru: "\u0421\u0438\u043C\u0443\u043B\u044F\u0446\u0438\u044F / \u041F\u0440\u043E\u0431\u043D\u044B\u0439 \u0437\u0430\u043F\u0443\u0441\u043A (\u0440\u0430\u0441\u0447\u0451\u0442 \u043F\u0440\u0430\u0432\u0438\u043B, \u0431\u043B\u043E\u043A\u0438\u0440\u043E\u0432\u043A\u0430 \u0432\u0441\u0435\u0445 \u0437\u0430\u043F\u0438\u0441\u0435\u0439 \u0432 \u043E\u0431\u043E\u0440\u0443\u0434\u043E\u0432\u0430\u043D\u0438\u0435)",
    pt: "Simula\xE7\xE3o / Dry-Run (calcular regras, bloquear todas as grava\xE7\xF5es de hardware)",
    nl: "Simulatie / Dry-Run (regels berekenen, alle hardware-schrijfbewerkingen blokkeren)",
    fr: "Simulation / Dry-Run (calculer les r\xE8gles, bloquer toutes les \xE9critures mat\xE9rielles)",
    it: "Simulazione / Dry-Run (calcola regole, blocca tutte le scritture hardware)",
    es: "Simulaci\xF3n / Dry-Run (calcular reglas, bloquear todas las escrituras de hardware)",
    pl: "Symulacja / Dry-Run (obliczaj regu\u0142y, blokuj wszystkie zapisy sprz\u0119towe)",
    uk: "\u0421\u0438\u043C\u0443\u043B\u044F\u0446\u0456\u044F / \u041F\u0440\u043E\u0431\u043D\u0438\u0439 \u0437\u0430\u043F\u0443\u0441\u043A (\u0440\u043E\u0437\u0440\u0430\u0445\u0443\u043D\u043E\u043A \u043F\u0440\u0430\u0432\u0438\u043B, \u0431\u043B\u043E\u043A\u0443\u0432\u0430\u043D\u043D\u044F \u0432\u0441\u0456\u0445 \u0437\u0430\u043F\u0438\u0441\u0456\u0432 \u0432 \u043E\u0431\u043B\u0430\u0434\u043D\u0430\u043D\u043D\u044F)",
    "zh-cn": "\u6A21\u62DF / \u8BD5\u8FD0\u884C\uFF08\u8BA1\u7B97\u89C4\u5219\uFF0C\u963B\u6B62\u6240\u6709\u786C\u4EF6\u5199\u5165\uFF09"
  };
  const existing = opModeOptions.find((o) => (o == null ? void 0 : o.value) === "simulation");
  if (existing) {
    existing.label = simLabel;
  } else {
    opModeOptions.push({ value: "simulation", label: simLabel });
  }
}
const expertModeCheckbox = {
  type: "checkbox",
  label: {
    en: "Expert mode (show advanced registers, protection timers, factors & custom values)",
    de: "Expertenmodus (erweiterte Register, Schutzzeiten, Faktoren & Custom-Werte anzeigen)"
  },
  help: {
    en: "Default on first start: Off (Beginner mode). Operating mode and safety warnings always remain visible.",
    de: "Standard beim ersten Start: Aus (Einsteigermodus). Betriebsmodus und Sicherheitswarnungen bleiben immer sichtbar."
  },
  default: false,
  xs: 12,
  sm: 12,
  md: 8,
  lg: 8,
  xl: 8
};
const validateConfigButton = {
  type: "sendTo",
  command: "validateConfig",
  useNative: true,
  variant: "contained",
  label: {
    en: "Validate configuration & sensors",
    de: "Konfiguration & Sensoren pr\xFCfen"
  },
  help: {
    en: "Checks foreign sensors (existence, type, unit, freshness), threshold logic, custom naming collisions, and native EEPROM writes.",
    de: "Pr\xFCft Fremd-Sensoren (Existenz, Typ, Einheit, Frische), Schwellwerte, Custom-Kollisionen und native EEPROM-Schreibzugriffe."
  },
  xs: 12,
  sm: 12,
  md: 4,
  lg: 4,
  xl: 4
};
const topToolbarDivider = {
  type: "divider",
  color: "primary",
  style: { marginBottom: "12px", marginTop: "4px" },
  ...FULL_WIDTH
};
function placeTopToolbar(connectionItems) {
  const rest = {};
  for (const [k, v] of Object.entries(connectionItems)) {
    if (k === "expert_mode" || k === "validate_config_btn" || k === "divider_top_toolbar") {
      continue;
    }
    rest[k] = v;
  }
  return {
    expert_mode: expertModeCheckbox,
    validate_config_btn: validateConfigButton,
    divider_top_toolbar: topToolbarDivider,
    ...rest
  };
}
const pvGridSeparateImportCheckbox = {
  type: "checkbox",
  label: {
    en: "Meter uses a separate datapoint for grid import (export & import in two states)",
    de: "Z\xE4hler nutzt einen separaten Datenpunkt f\xFCr Netzbezug (Einspeisung & Bezug getrennt)"
  },
  help: {
    en: "Leave unchecked for bidirectional +/- meters. Enable only if your main grid datapoint stays at 0 during grid import.",
    de: "Bei Zweirichtungsz\xE4hlern (+/-) deaktiviert lassen. Nur aktivieren, wenn der obere Wert bei Netzbezug auf 0 bleibt."
  },
  default: false,
  hidden: "!data.pv_active",
  ...FULL_WIDTH
};
const pvBatterySeparateDischargeCheckbox = {
  type: "checkbox",
  label: {
    en: "Battery uses a separate datapoint for discharging (charge & discharge in two states)",
    de: "Batterie nutzt einen separaten Datenpunkt f\xFCr Entladung (Laden & Entladen getrennt)"
  },
  help: {
    en: "Leave unchecked for bidirectional +/- battery sensors. Enable only if your battery datapoint stays at 0 during discharge.",
    de: "Bei +/- Batteriesensoren deaktiviert lassen. Nur aktivieren, wenn der obere Wert beim Entladen auf 0 bleibt."
  },
  default: false,
  hidden: "!data.pv_active || !data.pv_battery_active",
  ...FULL_WIDTH
};
const pvProductionDivider = {
  type: "divider",
  color: "primary",
  hidden: "!data.pv_active",
  style: { marginBottom: "12px", marginTop: "12px" },
  ...FULL_WIDTH
};
const pvProductionDpField = {
  type: "objectId",
  label: {
    en: "Optional: Current PV generation datapoint (display only)",
    de: "Optional: Aktuelle PV-Erzeugung (nur Anzeige im PV-Cockpit)"
  },
  help: {
    en: "Purely optional display value for the PV Cockpit widget and live preview. Does not affect the surplus calculation. Leave empty to hide.",
    de: "Rein optionaler Anzeigewert f\xFCr das PV-\xDCberschuss-Cockpit und die Vorschau. Beeinflusst die \xDCberschussberechnung nicht. Leer lassen zum Ausblenden."
  },
  hidden: "!data.pv_active",
  xs: 12,
  sm: 8,
  md: 8,
  lg: 8,
  xl: 8
};
const pvProductionUnitField = {
  type: "select",
  label: {
    en: "Unit of PV generation",
    de: "Einheit der PV-Erzeugung"
  },
  default: "W",
  options: [
    { label: "Watt (W)", value: "W" },
    { label: "Kilowatt (kW)", value: "kW" }
  ],
  hidden: "!data.pv_active || !data.pv_production_dp",
  xs: 12,
  sm: 4,
  md: 4,
  lg: 4,
  xl: 4
};
const pvPreviewHeader = {
  type: "header",
  text: {
    en: "Live PV Balance Preview",
    de: "Live-Vorschau der PV-\xDCberschussbilanz"
  },
  size: 4,
  hidden: "!data.pv_active",
  ...FULL_WIDTH
};
const pvPreviewImage = {
  type: "imageSendTo",
  command: "getPvPreview",
  jsonData: '{"pv_active":"${data.pv_active}","pv_feed_in_dp":"${data.pv_feed_in_dp}","pv_feed_in_unit":"${data.pv_feed_in_unit}","pv_feed_in_sign":"${data.pv_feed_in_sign}","pv_grid_import_dp":"${data.pv_grid_import_dp}","pv_battery_active":"${data.pv_battery_active}","pv_battery_dp":"${data.pv_battery_dp}","pv_battery_unit":"${data.pv_battery_unit}","pv_battery_sign":"${data.pv_battery_sign}","pv_battery_discharge_dp":"${data.pv_battery_discharge_dp}","pv_wp_power_active":"${data.pv_wp_power_active}","pv_wp_power_dp":"${data.pv_wp_power_dp}","pv_wp_power_unit":"${data.pv_wp_power_unit}","pv_production_dp":"${data.pv_production_dp}","pv_production_unit":"${data.pv_production_unit}","pv_threshold_start":"${data.pv_threshold_start}","pv_threshold_stop":"${data.pv_threshold_stop}","language":"${data.language}"}',
  hidden: "!data.pv_active",
  width: "100%",
  ...FULL_WIDTH
};
const pvValidateButton = {
  ...validateConfigButton,
  label: {
    en: "Check PV sensors & configuration",
    de: "PV-Sensoren & Konfiguration pr\xFCfen"
  },
  hidden: "!data.pv_active",
  xs: 12,
  sm: 6,
  md: 5,
  lg: 4,
  xl: 4
};
const panels = {};
const modbusHoldings = {};
const modbusCoils = {};
for (const [key, def] of Object.entries(allMappings)) {
  const parts = def.folder.split(".");
  const mainCategory = parts.length > 1 ? `${parts[0]}.${parts[1]}` : parts[0];
  const catId = getCategoryId(mainCategory);
  const panelKey = `panel_${catId}`;
  const displayCategory = mainCategory.replace(/_/g, " ");
  if (!panels[panelKey]) {
    panels[panelKey] = {
      type: "panel",
      label: { en: displayCategory, de: displayCategory },
      collapsable: true,
      ...FULL_WIDTH,
      items: {
        [`sync_category_${catId}`]: {
          type: "checkbox",
          label: {
            en: `\u{1F31F} Enable entire category: ${displayCategory}`,
            de: `\u{1F31F} Komplette Kategorie aktivieren: ${displayCategory}`
          },
          default: true,
          ...FULL_WIDTH
        },
        [`divider_${catId}`]: {
          type: "divider",
          color: "primary",
          style: { marginBottom: "15px", marginTop: "5px" },
          ...FULL_WIDTH
        }
      }
    };
  }
  const localized = getLocalizedLabel(def.name);
  const suffixEn = def.required ? " (System critical)" : "";
  const suffixDe = def.required ? " (Systemrelevant)" : "";
  panels[panelKey].items[`sync_${key}`] = {
    type: "checkbox",
    label: { en: `${localized.en}${suffixEn}`, de: `${localized.de}${suffixDe}` },
    default: true,
    disabled: def.required ? true : `!data.sync_category_${catId}`,
    xs: 12,
    sm: 6,
    md: 3,
    lg: 3,
    xl: 3
  };
  if (def.modbus) {
    const isCoil = def.modbus.type === "coil";
    const regType = isCoil ? "Coil" : "Holding";
    const checkboxItem = {
      type: "checkbox",
      label: {
        en: `${localized.en} (${regType} ${def.modbus.register})`,
        de: `${localized.de} (${regType} ${def.modbus.register})`
      },
      default: false,
      disabled: "!data.modbus_active",
      hidden: "!data.expert_mode",
      xs: 12,
      sm: 6,
      md: 4,
      lg: 3,
      xl: 3
    };
    if (isCoil) {
      modbusCoils[def.modbus.configKey] = checkboxItem;
    } else {
      modbusHoldings[def.modbus.configKey] = checkboxItem;
    }
  }
}
const objectsPanel = makeCollapsablePanel(
  { en: "Datapoints / Objects", de: "Datenpunkte / Objekte" },
  {
    info_text: {
      type: "staticText",
      text: {
        en: "Select which datapoints should be created and updated in ioBroker. System-critical datapoints (greyed out) are always created automatically.",
        de: "W\xE4hle hier aus, welche Datenpunkte in ioBroker erzeugt und aktualisiert werden sollen. Systemkritische Datenpunkte (ausgegraut) werden automatisch immer erzeugt."
      },
      ...FULL_WIDTH
    },
    filter_visibility: {
      type: "checkbox",
      label: {
        en: "Automatically hide unsupported hardware parameters",
        de: "Nicht unterst\xFCtzte Hardware-Parameter automatisch ausblenden"
      },
      help: {
        en: "Disable this option if datapoints (e.g. Cooling or Mixing Circuits) are missing even though they are supported by your heat pump.",
        de: "Deaktiviere diese Option, falls Datenpunkte (z. B. K\xFChlung oder Mischkreise) fehlen, obwohl deine W\xE4rmepumpe sie unterst\xFCtzt."
      },
      default: true,
      hidden: "!data.expert_mode",
      ...FULL_WIDTH
    },
    include_zwe_in_heating_energy: {
      type: "checkbox",
      label: {
        en: "Include ZWE energy (P1059) in heating & total energy counters",
        de: "ZWE-Energie (P1059) in Heizungs- & Gesamt-Energiez\xE4hler einrechnen"
      },
      help: {
        en: "Matches the Luxtronik WebUI energy monitor by adding the electric backup heater counter (P1059) to heating and total electrical/thermal energy. Note: Toggling this option causes a one-time offset shift in SQL/InfluxDB histories.",
        de: "Gleicht die Werte an den Luxtronik-WebUI-Energiemonitor an, indem der Heizstab-Z\xE4hler (P1059) zu Heizungs- und Gesamt-Strom-/W\xE4rmemenge addiert wird. Hinweis: Ein Umstellen verursacht einen einmaligen Sprung in bestehenden SQL-/InfluxDB-Historien."
      },
      default: false,
      ...FULL_WIDTH
    },
    ...panels
  }
);
const modbusPanel = makeCollapsablePanel(
  { en: "Modbus (Hybrid)", de: "Modbus (Hybrid)" },
  {
    modbusInfo: {
      type: "staticText",
      text: {
        en: "<b>Hybrid Mode: Modbus TCP</b><br>Use Modbus TCP to write volatile parameters (like target temperatures or SmartGrid) directly into the RAM without causing wear to the EEPROM flash memory. Sensor data is still reliably read via the native port 8889.",
        de: "<b>Hybrid-Modus: Modbus TCP</b><br>Nutze Modbus TCP, um fl\xFCchtige Parameter (wie PV-Sollwerte oder SmartGrid) direkt in den Arbeitsspeicher zu schreiben, ohne den EEPROM-Flashspeicher der Anlage zu verschlei\xDFen. Sensordaten werden weiterhin detailliert \xFCber den nativen Port 8889 gelesen."
      },
      style: { marginBottom: "20px", fontSize: "14px" },
      ...FULL_WIDTH
    },
    modbus_active: {
      type: "checkbox",
      label: { en: "Enable Modbus TCP", de: "Modbus TCP aktivieren" },
      default: false,
      xs: 12,
      sm: 6,
      md: 4,
      lg: 4,
      xl: 4
    },
    modbusExpertHint: {
      type: "staticText",
      text: {
        en: "Enable Expert Mode above to customize Modbus port and individual Holding/Coil registers.",
        de: "Aktiviere oben den Expertenmodus, um den Modbus-Port sowie einzelne Holding- und Coil-Register anzupassen."
      },
      hidden: "!data.modbus_active || data.expert_mode",
      ...FULL_WIDTH
    },
    modbus_port: {
      type: "number",
      label: { en: "Modbus Port", de: "Modbus Port" },
      default: 502,
      disabled: "!data.modbus_active",
      hidden: "!data.expert_mode",
      xs: 12,
      sm: 6,
      md: 4,
      lg: 4,
      xl: 4
    },
    divider_modbus_holdings: {
      type: "divider",
      color: "primary",
      hidden: "!data.expert_mode",
      style: { marginBottom: "15px", marginTop: "15px" },
      ...FULL_WIDTH
    },
    headerModbusHoldings: {
      type: "header",
      text: { en: "Select Holding Registers (Parameters)", de: "Holding-Register (Parameter) ausw\xE4hlen" },
      size: 4,
      hidden: "!data.expert_mode",
      ...FULL_WIDTH
    },
    ...modbusHoldings,
    divider_modbus_coils: {
      type: "divider",
      color: "primary",
      hidden: "!data.expert_mode",
      style: { marginBottom: "15px", marginTop: "15px" },
      ...FULL_WIDTH
    },
    headerModbusCoils: {
      type: "header",
      text: { en: "Select Coils (Switches)", de: "Coils (Schalter) ausw\xE4hlen" },
      size: 4,
      hidden: "!data.expert_mode",
      ...FULL_WIDTH
    },
    ...modbusCoils
  },
  { disabled: "data.operation_mode === 'readonly'" }
);
const copPanel = makeCollapsablePanel(
  { en: "Efficiency / COP", de: "Effizienz / COP" },
  {
    infoCop: {
      type: "staticText",
      text: {
        en: "Calculate the Coefficient of Performance (COP / JAZ) of your heat pump over various timeframes (24h, 7d, 1m, 1y). You can use the internal heat pump meters or link accurate external smart meters (e.g. Shelly 3EM).",
        de: "Berechne die Arbeitszahl (COP / JAZ) deiner W\xE4rmepumpe \xFCber verschiedene Zeitr\xE4ume (Heute, 7 Tage, Monat, Jahr). Du kannst daf\xFCr die internen Sch\xE4tzwerte der Anlage nutzen oder hochpr\xE4zise externe Z\xE4hler (z.B. Shelly 3EM) verlinken."
      },
      style: { marginBottom: "20px", fontSize: "14px" },
      ...FULL_WIDTH
    },
    cop_calculation_active: {
      type: "checkbox",
      label: { en: "Enable COP / Efficiency calculation", de: "COP / Effizienz-Berechnung aktivieren" },
      default: false,
      ...FULL_WIDTH
    },
    divider_cop1: {
      type: "divider",
      color: "primary",
      style: { marginBottom: "15px", marginTop: "15px" },
      ...FULL_WIDTH
    },
    headerPower: {
      type: "header",
      text: { en: "1. Electrical Energy (Power Consumption)", de: "1. Elektrische Energie (Stromverbrauch)" },
      size: 4,
      ...FULL_WIDTH
    },
    cop_source_power: {
      type: "select",
      label: { en: "Data source for power consumption", de: "Datenquelle f\xFCr Stromverbrauch" },
      disabled: "!data.cop_calculation_active",
      options: [
        { label: "Internal (Luxtronik estimates)", value: "internal" },
        { label: "External Object ID (e.g. Shelly)", value: "external" }
      ],
      xs: 12,
      sm: 12,
      md: 6,
      lg: 6,
      xl: 6
    },
    cop_oid_power_total: {
      type: "objectId",
      label: { en: "Select External Meter OID (Total kWh)", de: "Externen Z\xE4hler OID w\xE4hlen (Gesamt kWh)" },
      hidden: "data.cop_source_power !== 'external'",
      disabled: "!data.cop_calculation_active",
      xs: 12,
      sm: 12,
      md: 6,
      lg: 6,
      xl: 6
    },
    headerThermal: {
      type: "header",
      text: { en: "2. Thermal Energy (Heat Generation)", de: "2. Thermische Energie (W\xE4rmeerzeugung)" },
      size: 4,
      style: { marginTop: "20px" },
      ...FULL_WIDTH
    },
    cop_source_thermal: {
      type: "select",
      label: { en: "Data source for thermal generation", de: "Datenquelle f\xFCr W\xE4rmeerzeugung" },
      disabled: "!data.cop_calculation_active",
      options: [
        { label: "Internal (Luxtronik meters)", value: "internal" },
        { label: "External Object ID (e.g. M-Bus meter)", value: "external" }
      ],
      xs: 12,
      sm: 12,
      md: 6,
      lg: 6,
      xl: 6
    },
    cop_oid_thermal_total: {
      type: "objectId",
      label: { en: "Select External Heat Meter OID (Total kWh)", de: "Externen WMZ OID w\xE4hlen (Gesamt kWh)" },
      hidden: "data.cop_source_thermal !== 'external'",
      disabled: "!data.cop_calculation_active",
      xs: 12,
      sm: 12,
      md: 6,
      lg: 6,
      xl: 6
    },
    divider_cop_cost: {
      type: "divider",
      color: "primary",
      style: { marginBottom: "15px", marginTop: "20px" },
      ...FULL_WIDTH
    },
    headerCosts: {
      type: "header",
      text: { en: "3. Energy & Heat Cost Calculation", de: "3. Strom- & W\xE4rmekostenberechnung" },
      size: 4,
      ...FULL_WIDTH
    },
    cop_cost_active: {
      type: "checkbox",
      label: {
        en: "Enable time-weighted electricity & heat cost calculation",
        de: "Zeitgewichtete Strom- & W\xE4rmekostenberechnung aktivieren"
      },
      default: false,
      disabled: "!data.cop_calculation_active",
      ...FULL_WIDTH
    },
    cop_price_source: {
      type: "select",
      label: { en: "Electricity tariff source", de: "Strompreis-Quelle" },
      default: "fixed",
      hidden: "!data.cop_cost_active",
      disabled: "!data.cop_calculation_active",
      options: [
        {
          label: {
            en: "Fixed tariff (\u20AC/kWh)",
            de: "Fester Arbeitspreis (\u20AC/kWh)",
            ru: "\u0424\u0438\u043A\u0441\u0438\u0440\u043E\u0432\u0430\u043D\u043D\u044B\u0439 \u0442\u0430\u0440\u0438\u0444 (\u20AC/\u043A\u0412\u0442\xB7\u0447)",
            pt: "Tarifa fixa (\u20AC/kWh)",
            nl: "Vast tarief (\u20AC/kWh)",
            fr: "Tarif fixe (\u20AC/kWh)",
            it: "Tariffa fissa (\u20AC/kWh)",
            es: "Tarifa fija (\u20AC/kWh)",
            pl: "Sta\u0142a taryfa (\u20AC/kWh)",
            uk: "\u0424\u0456\u043A\u0441\u043E\u0432\u0430\u043D\u0438\u0439 \u0442\u0430\u0440\u0438\u0444 (\u20AC/\u043A\u0412\u0442\xB7\u0433\u043E\u0434)",
            "zh-cn": "\u56FA\u5B9A\u7535\u4EF7 (\u20AC/kWh)"
          },
          value: "fixed"
        },
        {
          label: {
            en: "Dynamic tariff datapoint (e.g. Tibber / aWATTar)",
            de: "Dynamischer Strompreis-Datenpunkt (z. B. Tibber / aWATTar)",
            ru: "\u0414\u0438\u043D\u0430\u043C\u0438\u0447\u0435\u0441\u043A\u0438\u0439 \u0442\u0430\u0440\u0438\u0444 (\u0442\u043E\u0447\u043A\u0430 \u0434\u0430\u043D\u043D\u044B\u0445, \u043D\u0430\u043F\u0440. Tibber / aWATTar)",
            pt: "Ponto de dados de tarifa din\xE2mica (ex.: Tibber / aWATTar)",
            nl: "Dynamisch tarief-datapunt (bijv. Tibber / aWATTar)",
            fr: "Point de donn\xE9es de tarif dynamique (ex. Tibber / aWATTar)",
            it: "Datapoint tariffa dinamica (es. Tibber / aWATTar)",
            es: "Punto de datos de tarifa din\xE1mica (p. ej. Tibber / aWATTar)",
            pl: "Punkt danych taryfy dynamicznej (np. Tibber / aWATTar)",
            uk: "\u0414\u0438\u043D\u0430\u043C\u0456\u0447\u043D\u0438\u0439 \u0442\u0430\u0440\u0438\u0444 (\u0442\u043E\u0447\u043A\u0430 \u0434\u0430\u043D\u0438\u0445, \u043D\u0430\u043F\u0440. Tibber / aWATTar)",
            "zh-cn": "\u52A8\u6001\u7535\u4EF7\u6570\u636E\u70B9\uFF08\u4F8B\u5982 Tibber / aWATTar\uFF09"
          },
          value: "external"
        }
      ],
      xs: 12,
      sm: 6,
      md: 4,
      lg: 4,
      xl: 4
    },
    cop_price_fixed_eur: {
      type: "number",
      label: { en: "Fixed / fallback tariff (\u20AC/kWh)", de: "Fix- / Fallback-Strompreis (\u20AC/kWh)" },
      help: {
        en: "Also used as fallback if the dynamic tariff sensor is temporarily unavailable.",
        de: "Dient bei dynamischem Tarif gleichzeitig als Fallback, falls der Preis-Datenpunkt ausf\xE4llt."
      },
      default: 0.32,
      min: 0,
      max: 5,
      step: 5e-3,
      hidden: "!data.cop_cost_active",
      disabled: "!data.cop_calculation_active",
      xs: 12,
      sm: 6,
      md: 4,
      lg: 4,
      xl: 4
    },
    cop_price_unit: {
      type: "select",
      label: { en: "Unit of dynamic price datapoint", de: "Einheit des dynamischen Preis-Datenpunkts" },
      default: "eur",
      hidden: "!data.cop_cost_active || data.cop_price_source !== 'external'",
      disabled: "!data.cop_calculation_active",
      options: [
        { label: "\u20AC/kWh (z. B. 0.285)", value: "eur" },
        { label: "ct/kWh (z. B. 28.5)", value: "ct" }
      ],
      xs: 12,
      sm: 6,
      md: 4,
      lg: 4,
      xl: 4
    },
    cop_price_oid: {
      type: "objectId",
      label: { en: "Dynamic electricity price OID", de: "Dynamischer Strompreis OID" },
      hidden: "!data.cop_cost_active || data.cop_price_source !== 'external'",
      disabled: "!data.cop_calculation_active",
      xs: 12,
      sm: 12,
      md: 8,
      lg: 8,
      xl: 8
    },
    cop_pv_use_feed_in_tariff: {
      type: "checkbox",
      label: {
        en: "Value PV self-consumption using foregone feed-in tariff (instead of grid price)",
        de: "PV-Eigenverbrauch mit entgangener Einspeiseverg\xFCtung bewerten (statt Netzpreis)"
      },
      default: false,
      hidden: "!data.cop_cost_active",
      disabled: "!data.cop_calculation_active",
      xs: 12,
      sm: 8,
      md: 8,
      lg: 8,
      xl: 8
    },
    cop_pv_feed_in_tariff_eur: {
      type: "number",
      label: { en: "Feed-in tariff (\u20AC/kWh)", de: "Einspeiseverg\xFCtung (\u20AC/kWh)" },
      default: 0.082,
      min: 0,
      max: 1,
      step: 1e-3,
      hidden: "!data.cop_cost_active || !data.cop_pv_use_feed_in_tariff",
      disabled: "!data.cop_calculation_active",
      xs: 12,
      sm: 4,
      md: 4,
      lg: 4,
      xl: 4
    }
  }
);
const heatingCircuitsPanel = makeCollapsablePanel(
  { en: "Heating Circuits (Balancing)", de: "Heizkreise (Thermischer Abgleich)" },
  {
    infoHeatingCircuits: {
      type: "staticText",
      text: {
        en: "Optional hydraulic and thermal balancing assistant. Configure optional manifolds (e.g. Ground Floor / Upper Floor) with dedicated supply sensors, assign return sensors per circuit, and enter circuit lengths, flow rates, and optional room sensors. Snapshots are automatically captured during stable heating cycles.",
        de: "Optionaler Assistent f\xFCr den hydraulischen und thermischen Abgleich. Konfiguriere optionale Heizkreisverteiler (z. B. EG / OG) mit eigenen Vorlaufsensoren, weise R\xFCcklaufsensoren je Heizkreis zu und hinterlege Kreisl\xE4ngen, Durchfl\xFCsse sowie optionale Raumsensoren. Snapshots werden w\xE4hrend stabiler Heiztakte automatisch erfasst."
      },
      style: { marginBottom: "16px", fontSize: "14px" },
      ...FULL_WIDTH
    },
    heating_circuits_enabled: {
      type: "checkbox",
      label: {
        en: "Enable heating circuit monitoring & balancing",
        de: "Heizkreis-\xDCberwachung & thermischen Abgleich aktivieren"
      },
      default: false,
      ...FULL_WIDTH
    },
    hc_stabilize_minutes: {
      type: "number",
      label: {
        en: "Min. stabilization time (min)",
        de: "Min. Stabilisierungszeit (Min.)"
      },
      help: {
        en: "Automatically extended if the calculated loop transit time is longer.",
        de: "Wird automatisch verl\xE4ngert, falls die berechnete Kreislauf-Durchlaufzeit l\xE4nger ist."
      },
      default: 15,
      min: 5,
      max: 60,
      hidden: "!data.expert_mode || (!data.heating_circuits_enabled)",
      xs: 12,
      sm: 6,
      md: 3,
      lg: 3,
      xl: 3
    },
    hc_target_spread: {
      type: "number",
      label: {
        en: "Target spread \u0394T (K)",
        de: "Ziel-Spreizung \u0394T (K)"
      },
      default: 5,
      min: 2,
      max: 12,
      step: 0.5,
      hidden: "!data.heating_circuits_enabled",
      xs: 12,
      sm: 6,
      md: 3,
      lg: 3,
      xl: 3
    },
    hc_pipe_inner_diameter_mm: {
      type: "select",
      label: {
        en: "Standard pipe cross-section",
        de: "Standard-Rohrquerschnitt"
      },
      help: {
        en: "Used with circuit length and flow rate to calculate water volume, transit time, and flow velocity.",
        de: "Wird zusammen mit Kreisl\xE4nge und Durchfluss zur Berechnung von Wasservolumen, Durchlaufzeit und Str\xF6mungsgeschwindigkeit verwendet."
      },
      default: 12,
      options: [
        { label: "14 \xD7 2.0 mm (ID 10 mm \xB7 0.079 l/m)", value: 10 },
        { label: "16 \xD7 2.0 mm (ID 12 mm \xB7 0.113 l/m)", value: 12 },
        { label: "17 \xD7 2.0 mm (ID 13 mm \xB7 0.133 l/m)", value: 13 },
        { label: "20 \xD7 2.0 mm (ID 16 mm \xB7 0.201 l/m)", value: 16 }
      ],
      hidden: "!data.expert_mode || (!data.heating_circuits_enabled)",
      xs: 12,
      sm: 6,
      md: 3,
      lg: 3,
      xl: 3
    },
    hc_total_flow_lpm: {
      type: "number",
      label: {
        en: "Total flow rate (l/min, optional)",
        de: "Gesamtdurchfluss (l/min, optional)"
      },
      help: {
        en: "Leave at 0 to automatically sum the flow rates entered per heating circuit.",
        de: "Auf 0 belassen, um die eingetragenen Durchfl\xFCsse der einzelnen Heizkreise automatisch zu summieren."
      },
      default: 0,
      min: 0,
      max: 80,
      step: 0.5,
      hidden: "!data.expert_mode || (!data.heating_circuits_enabled)",
      xs: 12,
      sm: 6,
      md: 3,
      lg: 3,
      xl: 3
    },
    hc_total_flow_dp: {
      type: "objectId",
      label: {
        en: "Live total flow sensor (l/min, optional)",
        de: "Live-Gesamtdurchfluss-Sensor (l/min, optional)"
      },
      hidden: "!data.expert_mode || (!data.heating_circuits_enabled)",
      xs: 12,
      sm: 12,
      md: 6,
      lg: 6,
      xl: 6
    },
    headerManifolds: {
      type: "header",
      text: {
        en: "Heating Manifolds (e.g. Ground Floor / Upper Floor, optional)",
        de: "Heizkreisverteiler (z. B. EG / OG, optional)"
      },
      size: 4,
      hidden: "!data.expert_mode || (!data.heating_circuits_enabled)",
      ...FULL_WIDTH
    },
    heating_manifolds: {
      type: "table",
      label: {
        en: "Manifolds with dedicated supply sensors",
        de: "Verteiler mit eigenen Vorlaufsensoren"
      },
      hidden: "!data.expert_mode || (!data.heating_circuits_enabled)",
      ...FULL_WIDTH,
      items: [
        {
          type: "text",
          attr: "name",
          title: { en: "Manifold name (e.g. EG, OG)", de: "Verteilername (z. B. EG, OG)" },
          width: "180px"
        },
        {
          type: "objectId",
          attr: "supplyDp",
          title: { en: "Supply sensor (objectId)", de: "Vorlaufsensor (Object-ID)" },
          width: "280px"
        },
        {
          type: "number",
          attr: "offset",
          title: { en: "Offset (K)", de: "Offset (K)" },
          default: 0,
          step: 0.1,
          width: "95px"
        },
        {
          type: "objectId",
          attr: "flowDp",
          title: {
            en: "Manifold flow sensor (l/min, optional)",
            de: "Verteiler-Durchflusssensor (l/min, optional)"
          },
          width: "260px"
        }
      ]
    },
    headerCircuitsList: {
      type: "header",
      text: {
        en: "Heating Circuits",
        de: "Heizkreise"
      },
      size: 4,
      hidden: "!data.heating_circuits_enabled",
      ...FULL_WIDTH
    },
    heating_circuits: {
      type: "accordion",
      label: {
        en: "Heating circuits",
        de: "Heizkreise"
      },
      titleAttr: "name",
      hidden: "!data.heating_circuits_enabled",
      ...FULL_WIDTH,
      items: [
        {
          type: "checkbox",
          attr: "enabled",
          label: { en: "Active", de: "Aktiv" },
          default: true,
          xs: 6,
          sm: 3,
          md: 2,
          lg: 2,
          xl: 2
        },
        {
          type: "text",
          attr: "manifold",
          label: { en: "Manifold (e.g. EG, OG)", de: "Verteiler (z. B. EG, OG)" },
          xs: 6,
          sm: 4,
          md: 2,
          lg: 2,
          xl: 2
        },
        {
          type: "text",
          attr: "name",
          label: { en: "Circuit / Room", de: "Heizkreis / Raum" },
          xs: 12,
          sm: 5,
          md: 3,
          lg: 3,
          xl: 3
        },
        {
          type: "objectId",
          attr: "returnDp",
          label: { en: "Return temperature sensor", de: "R\xFCcklauftemperatursensor" },
          xs: 12,
          sm: 12,
          md: 5,
          lg: 5,
          xl: 5
        },
        {
          type: "number",
          attr: "offset",
          label: { en: "Sensor offset (K)", de: "Sensor-Offset (K)" },
          default: 0,
          step: 0.1,
          xs: 6,
          sm: 4,
          md: 2,
          lg: 2,
          xl: 2
        },
        {
          type: "number",
          attr: "lengthM",
          label: { en: "Circuit length (m)", de: "Kreisl\xE4nge (m)" },
          default: 0,
          min: 0,
          max: 250,
          xs: 6,
          sm: 4,
          md: 2,
          lg: 2,
          xl: 2
        },
        {
          type: "number",
          attr: "currentFlowLpm",
          label: { en: "Flow rate (l/min)", de: "Durchfluss (l/min)" },
          default: 0,
          min: 0,
          max: 10,
          step: 0.1,
          xs: 6,
          sm: 4,
          md: 2,
          lg: 2,
          xl: 2
        },
        {
          type: "objectId",
          attr: "roomTempDp",
          label: { en: "Room temperature sensor (optional)", de: "Raumtemperatursensor (optional)" },
          xs: 12,
          sm: 8,
          md: 4,
          lg: 4,
          xl: 4
        },
        {
          type: "number",
          attr: "roomTarget",
          label: { en: "Room target (\xB0C)", de: "Raum-Soll (\xB0C)" },
          default: 0,
          min: 0,
          max: 28,
          step: 0.5,
          xs: 6,
          sm: 4,
          md: 2,
          lg: 2,
          xl: 2
        }
      ]
    }
  }
);
function applyPvPanelEnhancements(pvItems) {
  if (!pvItems) {
    return pvItems;
  }
  const managedKeys = /* @__PURE__ */ new Set([
    "pv_grid_separate_import",
    "pv_battery_separate_discharge",
    "divider_pv_production",
    "pv_production_dp",
    "pv_production_unit",
    "headerPvPreview",
    "pv_preview_svg",
    "validate_config_btn_pv"
  ]);
  const rebuilt = {};
  for (const [key, rawVal] of Object.entries(pvItems)) {
    if (managedKeys.has(key)) {
      continue;
    }
    const item = rawVal && typeof rawVal === "object" ? { ...rawVal } : rawVal;
    if (key === "pv_feed_in_dp" && item) {
      item.label = {
        en: "Grid power / feed-in datapoint (bidirectional or export only)",
        de: "Netzleistung / Einspeisung (Zweirichtungsz\xE4hler oder nur Einspeisung)"
      };
      item.help = {
        en: "For bidirectional +/- meters, leave the separate grid import option below unchecked.",
        de: "Bei einem Zweirichtungsz\xE4hler (+/-) bleibt die separate Netzbezugs-Option darunter aus."
      };
      rebuilt[key] = item;
      continue;
    }
    if (key === "pv_grid_import_dp" && item) {
      rebuilt.pv_grid_separate_import = pvGridSeparateImportCheckbox;
      item.label = {
        en: "Separate grid import datapoint (power drawn from grid, same unit)",
        de: "Separater Netzbezug-Datenpunkt (Bezug aus dem Netz, gleiche Einheit)"
      };
      item.help = {
        en: "Only needed if your main grid datapoint stays at 0 during import. If left empty, grid import is assumed to be included in the main datapoint (or 0 W).",
        de: "Nur n\xF6tig, wenn der obere Netz-Datenpunkt bei Bezug auf 0 bleibt. Bleibt das Feld leer, wird nur der obere Datenpunkt ausgewertet."
      };
      item.hidden = "!data.pv_active || (!data.pv_grid_separate_import && !data.pv_grid_import_dp)";
      item.xs = 12;
      item.sm = 12;
      item.md = 6;
      item.lg = 6;
      item.xl = 6;
      rebuilt[key] = item;
      continue;
    }
    if (key === "pv_battery_dp" && item) {
      item.label = {
        en: "Battery power / charge datapoint (bidirectional or charge only)",
        de: "Batterieleistung / Ladung (Zweirichtungswert oder nur Ladung)"
      };
      rebuilt[key] = item;
      continue;
    }
    if (key === "pv_battery_discharge_dp" && item) {
      rebuilt.pv_battery_separate_discharge = pvBatterySeparateDischargeCheckbox;
      item.label = {
        en: "Separate battery discharge datapoint (power discharged from battery, same unit)",
        de: "Separater Batterieentladung-Datenpunkt (Abgabe aus der Batterie, gleiche Einheit)"
      };
      item.help = {
        en: "Only needed if your battery datapoint stays at 0 during discharge. If left empty, only the main battery datapoint is evaluated.",
        de: "Nur n\xF6tig, wenn der obere Batterie-Datenpunkt beim Entladen auf 0 bleibt. Bleibt das Feld leer, wird nur der obere Datenpunkt ausgewertet."
      };
      item.hidden = "!data.pv_active || !data.pv_battery_active || (!data.pv_battery_separate_discharge && !data.pv_battery_discharge_dp)";
      item.xs = 12;
      item.sm = 12;
      item.md = 6;
      item.lg = 6;
      item.xl = 6;
      rebuilt[key] = item;
      continue;
    }
    rebuilt[key] = item;
  }
  rebuilt.divider_pv_production = pvProductionDivider;
  rebuilt.pv_production_dp = pvProductionDpField;
  rebuilt.pv_production_unit = pvProductionUnitField;
  rebuilt.headerPvPreview = pvPreviewHeader;
  rebuilt.pv_preview_svg = pvPreviewImage;
  rebuilt.validate_config_btn_pv = pvValidateButton;
  for (const key of ["pv_sensor_max_age_sec", "pv_delay_start", "pv_delay_stop", "pv_sunset_buffer"]) {
    markExpertOnly(rebuilt[key]);
  }
  return rebuilt;
}
function applyBackupPanelEnhancements(backupItems) {
  if (!backupItems) {
    return backupItems;
  }
  const managedKeys = /* @__PURE__ */ new Set(["backupInfo", "runDtaBackupBtn", "linkNewProc", "linkProcLog", "linkProcDta"]);
  const rebuilt = {};
  for (const [key, val] of Object.entries(backupItems)) {
    if (managedKeys.has(key)) {
      continue;
    }
    rebuilt[key] = val;
    if (key === "headerBackup") {
      rebuilt.backupInfo = {
        type: "staticText",
        text: {
          en: "You can download the heat pump's internal logs (.dta) via the adapter or directly from its web interface.<br><br>\u{1F4A1} <b>Tip:</b> For graphical analysis on your PC, you can use <a href='https://dtaluchs.de/' target='_blank' rel='noopener noreferrer'>DTA-Luchs</a> or <a href='https://sourceforge.net/projects/opendta/' target='_blank' rel='noopener noreferrer'>OpenDTA</a>.<br><br>\u2022 <b>Save DTA via Adapter now (Recommended):</b> Downloads the DTA file server-side (automatic fallback <code>/NewProc</code> \u2192 <code>/procdta</code> \u2192 <code>/proclog</code>) to <code>0_userdata.0/luxtronik_backups</code> \u2014 avoids browser security warnings (e.g. Microsoft Edge blocking HTTP downloads).<br>\u2022 <b>Live DTA (/NewProc):</b> Direct browser download (case-sensitive).<br>\u2022 <b>Existing DTA (/procdta):</b> Direct browser download of the last auto-saved log (not available on all firmwares).",
          de: "Du kannst die internen Diagnose-Logs (.dta) deiner W\xE4rmepumpe \xFCber den Adapter oder direkt \xFCber deren Weboberfl\xE4che herunterladen.<br><br>\u{1F4A1} <b>Tipp:</b> Zur grafischen Auswertung eignen sich <a href='https://dtaluchs.de/' target='_blank' rel='noopener noreferrer'>DTA-Luchs</a> oder <a href='https://sourceforge.net/projects/opendta/' target='_blank' rel='noopener noreferrer'>OpenDTA</a>.<br><br>\u2022 <b>DTA jetzt \xFCber Adapter sichern (Empfohlen):</b> L\xE4dt die Datei serverseitig herunter (automatischer Fallback <code>/NewProc</code> \u2192 <code>/procdta</code> \u2192 <code>/proclog</code>) und speichert sie in <code>0_userdata.0/luxtronik_backups</code> \u2013 umgeht Browser-Warnungen (z. B. Edge-Meldung \u201Ekann nicht sicher heruntergeladen werden\u201C).<br>\u2022 <b>Live DTA (/NewProc):</b> Direkter Browser-Download (Gro\xDF-/Kleinschreibung beachten).<br>\u2022 <b>Vorhandene DTA (/procdta):</b> Direkter Browser-Download des zuletzt gespeicherten Logs (je nach Firmware ggf. nicht vorhanden)."
        },
        style: {
          marginBottom: "20px",
          fontSize: "14px"
        },
        ...FULL_WIDTH
      };
      rebuilt.runDtaBackupBtn = {
        type: "sendTo",
        command: "runDtaBackup",
        variant: "contained",
        color: "primary",
        label: {
          en: "Save DTA via Adapter now",
          de: "DTA jetzt \xFCber Adapter sichern"
        },
        help: {
          en: "Saves the current DTA file directly to 0_userdata.0/luxtronik_backups (no browser HTTP warning).",
          de: "Speichert die aktuelle DTA-Datei direkt in 0_userdata.0/luxtronik_backups (ohne Browser-HTTP-Warnung)."
        },
        xs: 12,
        sm: 12,
        md: 4,
        lg: 4,
        xl: 4
      };
      rebuilt.linkNewProc = {
        type: "staticLink",
        label: {
          en: "Live DTA (/NewProc)",
          de: "Live DTA (/NewProc)"
        },
        href: "http://${data.host}/NewProc",
        button: true,
        variant: "outlined",
        color: "primary",
        xs: 12,
        sm: 6,
        md: 4,
        lg: 4,
        xl: 4
      };
      rebuilt.linkProcDta = {
        type: "staticLink",
        label: {
          en: "Existing DTA (/procdta)",
          de: "Vorhandene DTA (/procdta)"
        },
        href: "http://${data.host}/procdta",
        button: true,
        variant: "outlined",
        color: "primary",
        xs: 12,
        sm: 6,
        md: 4,
        lg: 4,
        xl: 4
      };
    }
  }
  return rebuilt;
}
const configPath = path.resolve(process.cwd(), "admin/jsonConfig.json");
try {
  const currentConfig = JSON.parse(fs.readFileSync(configPath, "utf8"));
  const old = currentConfig.items || {};
  const isLegacyLayout = Boolean(old.idleTab || old.modbusTab || old.objectsSettings);
  if (isLegacyLayout) {
    const connectionItems = {};
    for (const [key, val] of Object.entries(old.connectionTab.items)) {
      connectionItems[key] = val;
      if (key === "infoModeModbus") {
        connectionItems.panel_modbus = modbusPanel;
      }
    }
    if (!connectionItems.panel_modbus) {
      connectionItems.panel_modbus = modbusPanel;
    }
    ensureSimulationOption(connectionItems);
    const orderedConnectionItems = placeTopToolbar(connectionItems);
    const pvItems = applyPvPanelEnhancements({ ...old.pvTab.items }) || {};
    const customValuesPanel = makeCollapsablePanel("Custom values", old.customValuesTab.items);
    markExpertOnly(customValuesPanel);
    currentConfig.items = {
      connectionTab: {
        type: "panel",
        label: "Connection",
        icon: old.connectionTab.icon,
        items: orderedConnectionItems
      },
      controlTab: {
        type: "panel",
        disabled: "data.operation_mode === 'readonly'",
        label: "Control & Pumps",
        icon: old.hupTab.icon,
        items: {
          panel_idle: makeCollapsablePanel("Idle Defaults", old.idleTab.items),
          panel_hup: makeCollapsablePanel("HUP control", old.hupTab.items),
          panel_zip: makeCollapsablePanel("Circulation pump", old.zipTab.items)
        }
      },
      automationTab: {
        type: "panel",
        disabled: "data.operation_mode === 'readonly'",
        label: "Automation & PV",
        icon: old.pvTab.icon,
        items: {
          panel_pv: makeCollapsablePanel("PV / Surplus", pvItems),
          panel_cycle_optimization: makeCollapsablePanel(
            "Cycle Optimization",
            old.cycleOptimizationTab.items
          )
        }
      },
      analyticsTab: {
        type: "panel",
        label: "Analytics & Circuits",
        icon: old.copTab.icon,
        items: {
          panel_cop: copPanel,
          panel_heating_circuits: heatingCircuitsPanel
        }
      },
      dataTab: {
        type: "panel",
        label: "Data & History",
        icon: old.historyTab.icon,
        items: {
          panel_history: makeCollapsablePanel("History & Charts (InfluxDB / SQL)", old.historyTab.items),
          panel_custom_values: customValuesPanel,
          panel_objects_settings: objectsPanel
        }
      },
      systemTab: {
        type: "panel",
        label: "System & Maintenance",
        icon: SYSTEM_ICON,
        items: {
          panel_notifications: makeCollapsablePanel("Notifications", old.notifications.items),
          panel_updates: makeCollapsablePanel("Updates", old.tab_updates.items),
          panel_backup: makeCollapsablePanel(
            "Backup & Diagnostics",
            applyBackupPanelEnhancements(old.backupTab.items) || old.backupTab.items
          )
        }
      }
    };
    console.log("\u2705 admin/jsonConfig.json erfolgreich von 14 auf 6 Haupt-Tabs migriert und gepatcht!");
  } else {
    if ((_a = old.connectionTab) == null ? void 0 : _a.items) {
      ensureSimulationOption(old.connectionTab.items);
      if (old.connectionTab.items.panel_modbus) {
        old.connectionTab.items.panel_modbus = modbusPanel;
      } else {
        const rebuilt = {};
        for (const [k, v] of Object.entries(old.connectionTab.items)) {
          rebuilt[k] = v;
          if (k === "infoModeModbus") {
            rebuilt.panel_modbus = modbusPanel;
          }
        }
        if (!rebuilt.panel_modbus) {
          rebuilt.panel_modbus = modbusPanel;
        }
        old.connectionTab.items = rebuilt;
      }
      old.connectionTab.items = placeTopToolbar(old.connectionTab.items);
    }
    if ((_d = (_c = (_b = old.automationTab) == null ? void 0 : _b.items) == null ? void 0 : _c.panel_pv) == null ? void 0 : _d.items) {
      old.automationTab.items.panel_pv.items = applyPvPanelEnhancements(old.automationTab.items.panel_pv.items);
    }
    if ((_e = old.dataTab) == null ? void 0 : _e.items) {
      markExpertOnly(old.dataTab.items.panel_custom_values);
      old.dataTab.items.panel_objects_settings = objectsPanel;
    }
    if ((_f = old.analyticsTab) == null ? void 0 : _f.items) {
      old.analyticsTab.items.panel_cop = copPanel;
      old.analyticsTab.items.panel_heating_circuits = heatingCircuitsPanel;
    }
    if ((_i = (_h = (_g = old.systemTab) == null ? void 0 : _g.items) == null ? void 0 : _h.panel_backup) == null ? void 0 : _i.items) {
      old.systemTab.items.panel_backup.items = applyBackupPanelEnhancements(
        old.systemTab.items.panel_backup.items
      );
    }
    console.log("\u2705 admin/jsonConfig.json erfolgreich im 6-Tab-Layout aktualisiert!");
  }
  fs.writeFileSync(configPath, `${JSON.stringify(currentConfig, null, "	")}
`, "utf8");
} catch (err) {
  console.error("\u274C Fehler beim Patchen der jsonConfig.json:", err);
  process.exitCode = 1;
}
//# sourceMappingURL=generateConfig.js.map
