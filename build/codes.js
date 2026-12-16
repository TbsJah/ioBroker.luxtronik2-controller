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
var codes_exports = {};
__export(codes_exports, {
  CODE_CATALOG_META: () => CODE_CATALOG_META,
  ERROR_CODES: () => ERROR_CODES,
  HP_TYPES: () => HP_TYPES,
  OUTAGE_CODES: () => OUTAGE_CODES,
  STATE_HEATING: () => STATE_HEATING,
  STATE_LINE_1: () => STATE_LINE_1,
  STATE_LINE_2: () => STATE_LINE_2,
  STATE_LINE_3: () => STATE_LINE_3,
  buildCodeEventKey: () => buildCodeEventKey,
  getCodeLabel: () => getCodeLabel,
  getErrorCodeLabel: () => getErrorCodeLabel,
  getHeatPumpTypeLabel: () => getHeatPumpTypeLabel,
  getOperatingStateLabel: () => getOperatingStateLabel,
  getOutageCodeLabel: () => getOutageCodeLabel,
  normalizeCodeLanguage: () => normalizeCodeLanguage,
  resolveCode: () => resolveCode
});
module.exports = __toCommonJS(codes_exports);
const CODE_CATALOG_META = {
  error: {
    domain: "error",
    source: "ait-deutschland Luxtronik 2.x/3.x Fehlercode-Referenz & Community-Protokolldokumentation",
    firmwareScope: "Luxtronik 2.x / 3.x (CMD 3004 Fehlerspeicher-Codes 701\u2013793)",
    codeZeroMeaning: "Kein Fehler / leerer Fehlerspeicher-Eintrag"
  },
  outage: {
    domain: "outage",
    source: "ait-deutschland Luxtronik 2.x/3.x Abschaltgr\xFCnde & Community-Protokolldokumentation",
    firmwareScope: "Luxtronik 2.x / 3.x (CMD 3004 Abschalt-Codes 0\u201331)",
    codeZeroMeaning: "W\xE4rmepumpen-St\xF6rung (echter St\xF6rungs-Abschaltgrund)"
  },
  state_line_1: {
    domain: "state_line_1",
    source: "ait-deutschland Luxtronik 2.x/3.x Statusanzeige Zeile 1 (ID_WEB_WP_BZ_akt / Hauptzustand)",
    firmwareScope: "Luxtronik 2.x / 3.x (CMD 3004 Index 117)",
    codeZeroMeaning: "W\xE4rmepumpe l\xE4uft"
  },
  state_line_2: {
    domain: "state_line_2",
    source: "ait-deutschland Luxtronik 2.x/3.x Statusanzeige Zeile 2 (Zeitbezug)",
    firmwareScope: "Luxtronik 2.x / 3.x (CMD 3004 Index 118)",
    codeZeroMeaning: "seit"
  },
  state_line_3: {
    domain: "state_line_3",
    source: "ait-deutschland Luxtronik 2.x/3.x Statusanzeige Zeile 3 (Detail-Betriebsart)",
    firmwareScope: "Luxtronik 2.x / 3.x (CMD 3004 Index 119)",
    codeZeroMeaning: "Heizbetrieb"
  },
  heating_state: {
    domain: "heating_state",
    source: "ait-deutschland Luxtronik 2.x/3.x Heizkreis-Betriebsstatus",
    firmwareScope: "Luxtronik 2.x / 3.x (CMD 3004 Heizungsstatus 0\u20134)",
    codeZeroMeaning: "Abgesenkt (Reduced)"
  },
  hp_type: {
    domain: "hp_type",
    source: "ait-deutschland / Bouni / Community-Liste der Luxtronik-W\xE4rmepumpentypen",
    firmwareScope: "Luxtronik 1.x / 2.x / 3.x (CMD 3004 Ger\xE4tetyp-ID 0\u201380)",
    codeZeroMeaning: "Ger\xE4tetyp ERC"
  }
};
const ERROR_CODES = {
  en: {
    701: "Low pressure fault - Please call installer",
    702: "Low pressure lock - Auto RESET",
    703: "Frost protection - Please call installer",
    704: "Hot gas fault - Reset in hh:mm",
    705: "Motor protection VEN - Please call installer",
    706: "Motor protection BSUP - Please call installer",
    707: "Coding WP - Please call installer",
    708: "Sensor return - Please call installer",
    709: "Sensor supply - Please call installer",
    710: "Sensor hot gas - Please call installer",
    711: "Sensor outside temp. - Please call installer",
    712: "Sensor hot water - Please call installer",
    713: "Sensor heat source in - Please call installer",
    714: "Hot gas HW - Reset in hh:mm",
    715: "High pressure switch-off - Auto RESET",
    716: "High pressure fault - Please call installer",
    717: "Flow heat source - Please call installer",
    718: "Max. outside temp. - Auto RESET",
    719: "Min. outside temp. - Auto RESET",
    720: "Heat source temp. - Auto RESET in hh:mm",
    721: "Low pressure switch-off - Auto RESET",
    722: "Temp. diff. heating water - Please call installer",
    723: "Temp. diff. hot water - Please call installer",
    724: "Temp. diff. defrost - Please call installer",
    725: "System fault HW - Please call installer",
    726: "Sensor mixing circuit 1 - Please call installer",
    727: "Brine pressure - Please call installer",
    728: "Sensor heat source out - Please call installer",
    729: "Rotary field fault - Please call installer",
    730: "Power heating out - Please call installer",
    732: "Cooling fault - Please call installer",
    733: "Anode fault - Please call installer",
    734: "Anode fault - Please call installer",
    735: "Sensor ext. energy source - Please call installer",
    736: "Sensor solar collector - Please call installer",
    737: "Sensor solar buffer - Please call installer",
    738: "Sensor mixing circuit 2 - Please call installer",
    750: "Sensor ext. return - Please call installer",
    751: "Phase monitor fault",
    752: "Phase monitor / Flow fault",
    755: "Connection to slave lost - Please call installer",
    756: "Connection to master lost - Please call installer",
    757: "LP fault HW device",
    758: "Defrost fault",
    759: "TDI message",
    760: "Defrost fault",
    761: "LIN connection interrupted",
    762: "Sensor suction compressor",
    763: "Sensor suction evaporator",
    764: "Sensor compressor heating",
    765: "Overheating",
    766: "Operating limits compressor",
    767: "STB electrical heater",
    770: "Low overheating",
    771: "High overheating",
    776: "Operating limits compressor",
    777: "Expansion valve",
    778: "Sensor low pressure",
    779: "Sensor high pressure",
    780: "Sensor EVI",
    781: "Sensor liquid, before Ex-valve",
    782: "Sensor EVI suction gas",
    783: "Communication SEC-Inverter",
    784: "VSS locked",
    785: "SEC-Board defective",
    786: "Communication SEC-Inverter",
    787: "Compressor alarm",
    788: "Severe inverter fault",
    789: "LIN/Coding missing",
    790: "Severe inverter fault",
    791: "ModBus connection lost",
    792: "LIN connection interrupted",
    793: "Severe inverter fault",
    [-1]: "Unknown error"
  },
  de: {
    701: "Niederdruckst\xF6rung - Bitte Installateur rufen",
    702: "Niederdrucksperre - Auto RESET",
    703: "Frostschutz - Bitte Installateur rufen",
    704: "Hei\xDFgasst\xF6rung - Reset in hh:mm",
    705: "Motorschutz VEN - Bitte Installateur rufen",
    706: "Motorschutz BSUP - Bitte Installateur rufen",
    707: "Codierung WP - Bitte Installateur rufen",
    708: "F\xFChler R\xFCcklauf - Bitte Installateur rufen",
    709: "F\xFChler Vorlauf - Bitte Installateur rufen",
    710: "F\xFChler Hei\xDFgas - Bitte Installateur rufen",
    711: "F\xFChler Au\xDFentemperatur - Bitte Installateur rufen",
    712: "F\xFChler Warmwasser - Bitte Installateur rufen",
    713: "F\xFChler W\xE4rmequelle Ein - Bitte Installateur rufen",
    714: "Hei\xDFgas WW - Reset in hh:mm",
    715: "Hochdruckabschaltung - Auto RESET",
    716: "Hochdruckst\xF6rung - Bitte Installateur rufen",
    717: "Durchfluss W\xE4rmequelle - Bitte Installateur rufen",
    718: "Max. Au\xDFentemperatur - Auto RESET",
    719: "Min. Au\xDFentemperatur - Auto RESET",
    720: "W\xE4rmequellentemperatur - Auto RESET in hh:mm",
    721: "Niederdruckabschaltung - Auto RESET",
    722: "Temp.-Diff. Heizwasser - Bitte Installateur rufen",
    723: "Temp.-Diff. Warmwasser - Bitte Installateur rufen",
    724: "Temp.-Diff. Abtauen - Bitte Installateur rufen",
    725: "Anlagenst\xF6rung WW - Bitte Installateur rufen",
    726: "F\xFChler Mischkreis 1 - Bitte Installateur rufen",
    727: "Soledruck - Bitte Installateur rufen",
    728: "F\xFChler W\xE4rmequelle Aus - Bitte Installateur rufen",
    729: "Drehfeldfehler - Bitte Installateur rufen",
    730: "Leistung Heizen Aus - Bitte Installateur rufen",
    732: "K\xFChlungsst\xF6rung - Bitte Installateur rufen",
    733: "Anodenst\xF6rung - Bitte Installateur rufen",
    734: "Anodenst\xF6rung - Bitte Installateur rufen",
    735: "F\xFChler ext. Energiequelle - Bitte Installateur rufen",
    736: "F\xFChler Solarkollektor - Bitte Installateur rufen",
    737: "F\xFChler Solarspeicher - Bitte Installateur rufen",
    738: "F\xFChler Mischkreis 2 - Bitte Installateur rufen",
    750: "F\xFChler ext. R\xFCcklauf - Bitte Installateur rufen",
    751: "Phasen\xFCberwachungsfehler",
    752: "Phasen\xFCberwachung / Durchflussfehler",
    755: "Verbindung zu Slave verloren - Bitte Installateur rufen",
    756: "Verbindung zu Master verloren - Bitte Installateur rufen",
    757: "ND-St\xF6rung WW-Ger\xE4t",
    758: "Abtaust\xF6rung",
    759: "TDI-Meldung",
    760: "Abtaust\xF6rung",
    761: "LIN-Verbindung unterbrochen",
    762: "F\xFChler Sauggas Verdichter",
    763: "F\xFChler Sauggas Verdampfer",
    764: "F\xFChler Verdichterheizung",
    765: "\xDCberhitzung",
    766: "Einsatzgrenzen Verdichter",
    767: "STB Elektroheizstab",
    770: "Niedrige \xDCberhitzung",
    771: "Hohe \xDCberhitzung",
    776: "Einsatzgrenzen Verdichter",
    777: "Expansionsventil",
    778: "F\xFChler Niederdruck",
    779: "F\xFChler Hochdruck",
    780: "F\xFChler EVI",
    781: "F\xFChler fl\xFCssig, vor Ex-Ventil",
    782: "F\xFChler EVI-Sauggas",
    783: "Kommunikation SEC-Inverter",
    784: "VSS gesperrt",
    785: "SEC-Board defekt",
    786: "Kommunikation SEC-Inverter",
    787: "Verdichteralarm",
    788: "Schwerer Inverterfehler",
    789: "LIN/Codierung fehlt",
    790: "Schwerer Inverterfehler",
    791: "ModBus-Verbindung verloren",
    792: "LIN-Verbindung unterbrochen",
    793: "Schwerer Inverterfehler",
    [-1]: "Unbekannter Fehler"
  }
};
const OUTAGE_CODES = {
  en: {
    [-1]: "Unknown outage",
    0: "Heat pump fault",
    1: "System fault",
    2: "Operating mode second heat generator",
    3: "Utility block",
    4: "Reset",
    5: "Defrosting (air/water devices only)",
    6: "Temperature operating limit max",
    7: "Temperature operating limit min",
    8: "Lower operating limit",
    9: "No demand",
    10: "External energy source",
    11: "Low flow rate",
    12: "Low pressure pause",
    13: "Superheating pause",
    14: "Inverter pause",
    15: "Desuperheater pause",
    16: "Operation mode switchover",
    17: "Other shutdown",
    18: "Min. flow cooling",
    19: "PV max",
    20: "Hot gas pause",
    21: "Overheating hot gas pause",
    22: "No demand (alt)",
    23: "Min. heat source out cooling",
    24: "Limit power consumption (LPC)",
    25: "Restart",
    26: "Max. return temperature increase",
    27: "Max. flow temperature",
    28: "Undefined (28)",
    29: "Undefined (29)",
    30: "Undefined (30)",
    31: "Undefined (31)"
  },
  de: {
    [-1]: "Unbekannte Abschaltung",
    0: "W\xE4rmepumpen-St\xF6rung",
    1: "Anlagenst\xF6rung",
    2: "Betriebsart Zweiter W\xE4rmeerzeuger",
    3: "EVU-Sperre",
    4: "Reset",
    5: "Abtauen (nur Luft/Wasser)",
    6: "Temperatur Einsatzgrenze Max",
    7: "Temperatur Einsatzgrenze Min",
    8: "Untere Einsatzgrenze",
    9: "Kein Bedarf",
    10: "Externe Energiequelle",
    11: "Geringer Durchfluss",
    12: "Niederdruckpause",
    13: "\xDCberhitzungspause",
    14: "Inverterpause",
    15: "Enthitzerpause",
    16: "Umschaltung Betriebsart",
    17: "Sonstige Abschaltung",
    18: "Min. Durchfluss K\xFChlung",
    19: "PV Max",
    20: "Hei\xDFgaspause",
    21: "\xDCberhitzung Hei\xDFgaspause",
    22: "Kein Bedarf",
    23: "Min. W\xE4rmequellen-Austritt K\xFChlung",
    24: "Leistungsbegrenzung (LPC)",
    25: "Neustart",
    26: "Max. R\xFCcklaufanstieg",
    27: "Max. Vorlauftemperatur",
    28: "Undefiniert (28)",
    29: "Undefiniert (29)",
    30: "Undefiniert (30)",
    31: "Undefiniert (31)"
  }
};
const STATE_LINE_1 = {
  en: {
    0: "Heat pump running",
    1: "Heat pump idle",
    2: "Heat pump coming",
    3: "Error code",
    4: "Defrosting",
    5: "Waiting for LIN connection",
    7: "Compressor heating up",
    8: "Pump pre-run"
  },
  de: {
    0: "W\xE4rmepumpe l\xE4uft",
    1: "W\xE4rmepumpe steht",
    2: "W\xE4rmepumpe kommt",
    3: "Fehlercode",
    4: "Abtauen",
    5: "Warte auf LIN-Verbindung",
    7: "Verdichter heizt",
    8: "Vorlauf Pumpe"
  }
};
const STATE_LINE_2 = {
  en: { 0: "since", 1: "in" },
  de: { 0: "seit", 1: "in" }
};
const STATE_LINE_3 = {
  en: {
    0: "Heating operation",
    1: "No demand",
    2: "Grid switch-on delay",
    3: "Cycle lock",
    4: "Lock time",
    5: "Hot water",
    6: "Info heating out program",
    7: "Defrosting",
    8: "Pump pre-run",
    9: "Thermal disinfection",
    10: "Cooling operation",
    12: "Swimming pool / Photovoltaics",
    13: "Heating ext. energy source",
    14: "Hot water ext. energy source",
    16: "Flow monitoring",
    17: "Second heat generator 1 operation"
  },
  de: {
    0: "Heizbetrieb",
    1: "Kein Bedarf",
    2: "Netz-Einschaltverz\xF6gerung",
    3: "Schaltspielsperre",
    4: "Sperrzeit",
    5: "Warmwasser",
    6: "Info Estrichtrocknung",
    7: "Abtauen",
    8: "Vorlauf Pumpe",
    9: "Thermische Desinfektion",
    10: "K\xFChlbetrieb",
    12: "Schwimmbad / PV",
    13: "Heizen ext. Quelle",
    14: "Warmwasser ext. Quelle",
    16: "Durchfluss\xFCberwachung",
    17: "Zweiter Erzeuger 1"
  }
};
const STATE_HEATING = {
  en: { 0: "Reduced", 1: "Normal", 2: "Heating limit", 3: "Off", 4: "Frost protection" },
  de: { 0: "Abgesenkt", 1: "Normal", 2: "Heizgrenze", 3: "Aus", 4: "Frostschutz" }
};
const HP_TYPES = {
  0: "ERC",
  1: "SW1",
  2: "SW2",
  3: "WW1",
  4: "WW2",
  5: "L1I",
  6: "L2I",
  7: "L1A",
  8: "L2A",
  9: "KSW",
  10: "KLW",
  11: "SWC",
  12: "LWC",
  13: "L2G",
  14: "WZS",
  15: "L1I407",
  16: "L2I407",
  17: "L1A407",
  18: "L2A407",
  19: "L2G407",
  20: "LWC407",
  21: "L1AREV",
  22: "L2AREV",
  23: "WWC1",
  24: "WWC2",
  25: "L2G404",
  26: "WZW",
  27: "L1S",
  28: "L1H",
  29: "L2H",
  30: "WZWD",
  31: "ERC",
  40: "WWB_20",
  41: "LD5",
  42: "LD7",
  43: "SW 37_45",
  44: "SW 58_69",
  45: "SW 29_56",
  46: "LD5 (230V)",
  47: "LD7 (230 V)",
  48: "LD9",
  49: "LD5 REV",
  50: "LD7 REV",
  51: "LD5 REV 230V",
  52: "LD7 REV 230V",
  53: "LD9 REV 230V",
  54: "SW 291",
  55: "LW SEC",
  56: "HMD 2",
  57: "MSW 4",
  58: "MSW 6",
  59: "MSW 8",
  60: "MSW 10",
  61: "MSW 12",
  62: "MSW 14",
  63: "MSW 17",
  64: "MSW 19",
  65: "MSW 23",
  66: "MSW 26",
  67: "MSW 30",
  68: "MSW 4S",
  69: "MSW 6S",
  70: "MSW 8S",
  71: "MSW 10S",
  72: "MSW 13S",
  73: "MSW 16S",
  74: "MSW2-6S",
  75: "MSW4-16",
  76: "LD2AG",
  77: "LWD90V",
  78: "MSW3-12",
  79: "MSW3-12S",
  80: "MSW2-9S",
  [-1]: "Unknown type"
};
const STRICT_INT_REGEX = /^[+-]?\d+$/;
const LOCALIZED_CATALOGS = {
  error: ERROR_CODES,
  outage: OUTAGE_CODES,
  state_line_1: STATE_LINE_1,
  state_line_2: STATE_LINE_2,
  state_line_3: STATE_LINE_3,
  heating_state: STATE_HEATING
};
const UNKNOWN_DOMAIN_LABELS = {
  error: { en: "Unknown error", de: "Unbekannter Fehler" },
  outage: { en: "Unknown outage", de: "Unbekannte Abschaltung" },
  state_line_1: { en: "Unknown operating state", de: "Unbekannter Betriebszustand" },
  state_line_2: { en: "Unknown state qualifier", de: "Unbekannter Zeitbezug" },
  state_line_3: { en: "Unknown operating mode", de: "Unbekannte Betriebsart" },
  heating_state: { en: "Unknown heating state", de: "Unbekannter Heizstatus" },
  hp_type: { en: "Unknown heat pump type", de: "Unbekannter W\xE4rmepumpentyp" }
};
const NO_ERROR_LABEL = {
  en: "No error",
  de: "Kein Fehler"
};
function normalizeCodeLanguage(language) {
  if (typeof language === "string") {
    const lower = language.trim().toLowerCase();
    if (lower === "de" || lower.startsWith("de-") || lower.startsWith("de_")) {
      return "de";
    }
  }
  return "en";
}
function parseStrictCodeInt(rawCode) {
  if (typeof rawCode === "number") {
    return Number.isInteger(rawCode) ? rawCode : null;
  }
  if (typeof rawCode === "string") {
    const trimmed = rawCode.trim();
    if (!trimmed || !STRICT_INT_REGEX.test(trimmed)) {
      return null;
    }
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  return null;
}
function lookupOwnCode(dict, code) {
  if (!dict || !Object.prototype.hasOwnProperty.call(dict, code)) {
    return void 0;
  }
  const val = dict[code];
  return typeof val === "string" && val.length > 0 ? val : void 0;
}
function buildCodeEventKey(domain, rawCode, timestamp) {
  const code = parseStrictCodeInt(rawCode);
  const base = `${domain}:${code !== null ? code : "unknown"}`;
  if (typeof timestamp === "number" && Number.isFinite(timestamp) && timestamp > 0) {
    return `${base}:${Math.trunc(timestamp)}`;
  }
  return base;
}
function resolveCode(domain, rawCode, language) {
  const requestedLang = normalizeCodeLanguage(language);
  const code = parseStrictCodeInt(rawCode);
  const key = buildCodeEventKey(domain, code);
  const unknownPrefix = UNKNOWN_DOMAIN_LABELS[domain][requestedLang];
  if (code === null) {
    return {
      domain,
      code: null,
      key,
      label: unknownPrefix,
      known: false,
      empty: true,
      isNone: false,
      language: requestedLang,
      usedLanguageFallback: false
    };
  }
  if (domain === "error" && code === 0) {
    return {
      domain,
      code: 0,
      key,
      label: NO_ERROR_LABEL[requestedLang],
      known: true,
      empty: false,
      isNone: true,
      language: requestedLang,
      usedLanguageFallback: false
    };
  }
  if (code === -1) {
    return {
      domain,
      code: -1,
      key,
      label: `${unknownPrefix} (-1)`,
      known: false,
      empty: false,
      isNone: false,
      language: requestedLang,
      usedLanguageFallback: false
    };
  }
  if (domain === "hp_type") {
    const hit = lookupOwnCode(HP_TYPES, code);
    if (hit !== void 0) {
      return {
        domain,
        code,
        key,
        label: hit,
        known: true,
        empty: false,
        isNone: false,
        language: requestedLang,
        usedLanguageFallback: false
      };
    }
    return {
      domain,
      code,
      key,
      label: `${unknownPrefix} (${code})`,
      known: false,
      empty: false,
      isNone: false,
      language: requestedLang,
      usedLanguageFallback: false
    };
  }
  const catalog = LOCALIZED_CATALOGS[domain];
  const localizedHit = lookupOwnCode(catalog[requestedLang], code);
  if (localizedHit !== void 0) {
    return {
      domain,
      code,
      key,
      label: localizedHit,
      known: true,
      empty: false,
      isNone: false,
      language: requestedLang,
      usedLanguageFallback: false
    };
  }
  if (requestedLang !== "en") {
    const englishFallback = lookupOwnCode(catalog.en, code);
    if (englishFallback !== void 0) {
      return {
        domain,
        code,
        key,
        label: englishFallback,
        known: true,
        empty: false,
        isNone: false,
        language: "en",
        usedLanguageFallback: true
      };
    }
  }
  return {
    domain,
    code,
    key,
    label: `${unknownPrefix} (${code})`,
    known: false,
    empty: false,
    isNone: false,
    language: requestedLang,
    usedLanguageFallback: false
  };
}
function getCodeLabel(domain, rawCode, language) {
  return resolveCode(domain, rawCode, language).label;
}
function getErrorCodeLabel(rawCode, language) {
  return resolveCode("error", rawCode, language).label;
}
function getOutageCodeLabel(rawCode, language) {
  return resolveCode("outage", rawCode, language).label;
}
function getOperatingStateLabel(line, rawCode, language) {
  return resolveCode(line, rawCode, language).label;
}
function getHeatPumpTypeLabel(rawCode, language) {
  return resolveCode("hp_type", rawCode, language).label;
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  CODE_CATALOG_META,
  ERROR_CODES,
  HP_TYPES,
  OUTAGE_CODES,
  STATE_HEATING,
  STATE_LINE_1,
  STATE_LINE_2,
  STATE_LINE_3,
  buildCodeEventKey,
  getCodeLabel,
  getErrorCodeLabel,
  getHeatPumpTypeLabel,
  getOperatingStateLabel,
  getOutageCodeLabel,
  normalizeCodeLanguage,
  resolveCode
});
//# sourceMappingURL=codes.js.map
