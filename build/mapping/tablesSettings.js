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
var tablesSettings_exports = {};
__export(tablesSettings_exports, {
  TABLESSETTINGS_MAPPING: () => TABLESSETTINGS_MAPPING
});
module.exports = __toCommonJS(tablesSettings_exports);
const FIVE_SLOT_GROUPS = [
  { groupKey: "MoSo", folder: "Mo-Su", shortLabel: "Mo-Su", baseLuxIdOffset: 0 },
  { groupKey: "MoFr", folder: "52_MoFr_SaSu", shortLabel: "Mo-Fr", baseLuxIdOffset: 10 },
  { groupKey: "SaSo", folder: "52_MoFr_SaSu", shortLabel: "Sa-Su", baseLuxIdOffset: 20 },
  { groupKey: "Sonntag", folder: "Days.Sunday", shortLabel: "Su", baseLuxIdOffset: 30 },
  { groupKey: "Montag", folder: "Days.Monday", shortLabel: "Mo", baseLuxIdOffset: 40 },
  { groupKey: "Dienstag", folder: "Days.Tuesday", shortLabel: "Tu", baseLuxIdOffset: 50 },
  { groupKey: "Mittwoch", folder: "Days.Wednesday", shortLabel: "We", baseLuxIdOffset: 60 },
  { groupKey: "Donnerstag", folder: "Days.Thursday", shortLabel: "Th", baseLuxIdOffset: 70 },
  { groupKey: "Freitag", folder: "Days.Friday", shortLabel: "Fr", baseLuxIdOffset: 80 },
  { groupKey: "Samstag", folder: "Days.Saturday", shortLabel: "Sa", baseLuxIdOffset: 90 }
];
function buildFiveSlotTimerEntries(options) {
  const entries = {};
  const slotCount = 5;
  for (const group of FIVE_SLOT_GROUPS) {
    const isMoSo = group.groupKey === "MoSo";
    const endKeyPart = isMoSo ? "End" : "Ende";
    const folder = `Settings.07_Tables.${options.domainFolder}.Parameter.${group.folder}`;
    for (let slot = 1; slot <= slotCount; slot++) {
      const startLuxId = options.firstLuxId + group.baseLuxIdOffset + (slot - 1) * 2;
      const endLuxId = startLuxId + 1;
      const baseDef = {
        folder,
        role: "text",
        type: "string",
        isDurationFormat: true,
        dataSource: "raw_parameter",
        write: true,
        ...options.requiredMoSo && isMoSo ? { required: true } : {},
        ...options.visiIndex !== void 0 ? { visiIndex: options.visiIndex } : {}
      };
      entries[`${options.prefix}_${group.groupKey}_Start${slot}`] = {
        ...baseDef,
        name: `${options.domainLabelEn} timer start ${slot} (${group.shortLabel})`,
        luxWriteId: String(startLuxId)
      };
      entries[`${options.prefix}_${group.groupKey}_${endKeyPart}${slot}`] = {
        ...baseDef,
        name: `${options.domainLabelEn} timer end ${slot} (${group.shortLabel})`,
        luxWriteId: String(endLuxId)
      };
    }
  }
  return entries;
}
const TABLESSETTINGS_MAPPING = {
  // Timer Tables Selection
  heatingOperationTimerTableSelected: {
    folder: "Settings.07_Tables",
    name: "Currently selected heating timer table",
    role: "level",
    type: "number",
    write: true,
    luxWriteId: "222",
    dataSource: "raw_parameter",
    states: {
      en: { 0: "Week (Mo-Su)", 1: "5+2 (Mo-Fr, Sa-Su)", 2: "Days (Mo, Tu, ...)" },
      de: { 0: "Woche (Mo-So)", 1: "5+2 (Mo-Fr, Sa-So)", 2: "Tage (Mo, Di, ...)" }
    }
  },
  hotWaterCircPumpTimerTableSelected: {
    folder: "Settings.07_Tables",
    name: "Currently selected circulation timer table",
    role: "level",
    type: "number",
    write: true,
    luxWriteId: "506",
    dataSource: "raw_parameter",
    states: {
      en: { 0: "Week (Mo-Su)", 1: "5+2 (Mo-Fr, Sa-Su)", 2: "Days (Mo, Tu, ...)" },
      de: { 0: "Woche (Mo-So)", 1: "5+2 (Mo-Fr, Sa-So)", 2: "Tage (Mo, Di, ...)" }
    },
    required: true,
    visiIndex: 59
  },
  hotWaterOperationTimerTableSelected: {
    folder: "Settings.07_Tables",
    name: "Currently selected hot water timer table",
    role: "level",
    type: "number",
    write: true,
    luxWriteId: "405",
    dataSource: "raw_parameter",
    states: {
      en: { 0: "Week (Mo-Su)", 1: "5+2 (Mo-Fr, Sa-Su)", 2: "Days (Mo, Tu, ...)" },
      de: { 0: "Woche (Mo-So)", 1: "5+2 (Mo-Fr, Sa-So)", 2: "Tage (Mo, Di, ...)" }
    },
    required: true
  },
  // =========================================================
  // HEATING TIMER: WEEK (MO-SU)
  // =========================================================
  HZ_MoSo_Start1: {
    folder: "Settings.07_Tables.Heating.Parameter.Mo-Su",
    name: "Heating timer start 1 (Mo-Su)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "223",
    write: true
  },
  HZ_MoSo_End1: {
    folder: "Settings.07_Tables.Heating.Parameter.Mo-Su",
    name: "Heating timer end 1 (Mo-Su)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "224",
    write: true
  },
  HZ_MoSo_Start2: {
    folder: "Settings.07_Tables.Heating.Parameter.Mo-Su",
    name: "Heating timer start 2 (Mo-Su)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "225",
    write: true
  },
  HZ_MoSo_End2: {
    folder: "Settings.07_Tables.Heating.Parameter.Mo-Su",
    name: "Heating timer end 2 (Mo-Su)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "226",
    write: true
  },
  HZ_MoSo_Start3: {
    folder: "Settings.07_Tables.Heating.Parameter.Mo-Su",
    name: "Heating timer start 3 (Mo-Su)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "227",
    write: true
  },
  HZ_MoSo_End3: {
    folder: "Settings.07_Tables.Heating.Parameter.Mo-Su",
    name: "Heating timer end 3 (Mo-Su)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "228",
    write: true
  },
  // =========================================================
  // HEATING TIMER: 5+2 (MO-FR & SA-SU)
  // =========================================================
  HZ_MoFr_Start1: {
    folder: "Settings.07_Tables.Heating.Parameter.52_MoFr_SaSu",
    name: "Heating timer start 1 (Mo-Fr)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "229",
    write: true
  },
  HZ_MoFr_Ende1: {
    folder: "Settings.07_Tables.Heating.Parameter.52_MoFr_SaSu",
    name: "Heating timer end 1 (Mo-Fr)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "230",
    write: true
  },
  HZ_MoFr_Start2: {
    folder: "Settings.07_Tables.Heating.Parameter.52_MoFr_SaSu",
    name: "Heating timer start 2 (Mo-Fr)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "231",
    write: true
  },
  HZ_MoFr_Ende2: {
    folder: "Settings.07_Tables.Heating.Parameter.52_MoFr_SaSu",
    name: "Heating timer end 2 (Mo-Fr)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "232",
    write: true
  },
  HZ_MoFr_Start3: {
    folder: "Settings.07_Tables.Heating.Parameter.52_MoFr_SaSu",
    name: "Heating timer start 3 (Mo-Fr)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "233",
    write: true
  },
  HZ_MoFr_Ende3: {
    folder: "Settings.07_Tables.Heating.Parameter.52_MoFr_SaSu",
    name: "Heating timer end 3 (Mo-Fr)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "234",
    write: true
  },
  HZ_SaSo_Start1: {
    folder: "Settings.07_Tables.Heating.Parameter.52_MoFr_SaSu",
    name: "Heating timer start 1 (Sa-Su)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "235",
    write: true
  },
  HZ_SaSo_Ende1: {
    folder: "Settings.07_Tables.Heating.Parameter.52_MoFr_SaSu",
    name: "Heating timer end 1 (Sa-Su)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "236",
    write: true
  },
  HZ_SaSo_Start2: {
    folder: "Settings.07_Tables.Heating.Parameter.52_MoFr_SaSu",
    name: "Heating timer start 2 (Sa-Su)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "237",
    write: true
  },
  HZ_SaSo_Ende2: {
    folder: "Settings.07_Tables.Heating.Parameter.52_MoFr_SaSu",
    name: "Heating timer end 2 (Sa-Su)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "238",
    write: true
  },
  HZ_SaSo_Start3: {
    folder: "Settings.07_Tables.Heating.Parameter.52_MoFr_SaSu",
    name: "Heating timer start 3 (Sa-Su)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "239",
    write: true
  },
  HZ_SaSo_Ende3: {
    folder: "Settings.07_Tables.Heating.Parameter.52_MoFr_SaSu",
    name: "Heating timer end 3 (Sa-Su)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "240",
    write: true
  },
  // =========================================================
  // HEATING TIMER: SINGLE DAYS
  // =========================================================
  HZ_Sonntag_Start1: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Sunday",
    name: "Heating timer start 1 (Su)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "241",
    write: true
  },
  HZ_Sonntag_Ende1: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Sunday",
    name: "Heating timer end 1 (Su)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "242",
    write: true
  },
  HZ_Sonntag_Start2: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Sunday",
    name: "Heating timer start 2 (Su)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "243",
    write: true
  },
  HZ_Sonntag_Ende2: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Sunday",
    name: "Heating timer end 2 (Su)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "244",
    write: true
  },
  HZ_Sonntag_Start3: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Sunday",
    name: "Heating timer start 3 (Su)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "245",
    write: true
  },
  HZ_Sonntag_Ende3: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Sunday",
    name: "Heating timer end 3 (Su)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "246",
    write: true
  },
  HZ_Montag_Start1: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Monday",
    name: "Heating timer start 1 (Mo)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "247",
    write: true
  },
  HZ_Montag_Ende1: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Monday",
    name: "Heating timer end 1 (Mo)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "248",
    write: true
  },
  HZ_Montag_Start2: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Monday",
    name: "Heating timer start 2 (Mo)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "249",
    write: true
  },
  HZ_Montag_Ende2: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Monday",
    name: "Heating timer end 2 (Mo)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "250",
    write: true
  },
  HZ_Montag_Start3: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Monday",
    name: "Heating timer start 3 (Mo)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "251",
    write: true
  },
  HZ_Montag_Ende3: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Monday",
    name: "Heating timer end 3 (Mo)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "252",
    write: true
  },
  HZ_Dienstag_Start1: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Tuesday",
    name: "Heating timer start 1 (Tu)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "253",
    write: true
  },
  HZ_Dienstag_Ende1: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Tuesday",
    name: "Heating timer end 1 (Tu)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "254",
    write: true
  },
  HZ_Dienstag_Start2: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Tuesday",
    name: "Heating timer start 2 (Tu)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "255",
    write: true
  },
  HZ_Dienstag_Ende2: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Tuesday",
    name: "Heating timer end 2 (Tu)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "256",
    write: true
  },
  HZ_Dienstag_Start3: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Tuesday",
    name: "Heating timer start 3 (Tu)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "257",
    write: true
  },
  HZ_Dienstag_Ende3: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Tuesday",
    name: "Heating timer end 3 (Tu)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "258",
    write: true
  },
  HZ_Mittwoch_Start1: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Wednesday",
    name: "Heating timer start 1 (We)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "259",
    write: true
  },
  HZ_Mittwoch_Ende1: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Wednesday",
    name: "Heating timer end 1 (We)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "260",
    write: true
  },
  HZ_Mittwoch_Start2: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Wednesday",
    name: "Heating timer start 2 (We)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "261",
    write: true
  },
  HZ_Mittwoch_Ende2: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Wednesday",
    name: "Heating timer end 2 (We)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "262",
    write: true
  },
  HZ_Mittwoch_Start3: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Wednesday",
    name: "Heating timer start 3 (We)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "263",
    write: true
  },
  HZ_Mittwoch_Ende3: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Wednesday",
    name: "Heating timer end 3 (We)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "264",
    write: true
  },
  HZ_Donnerstag_Start1: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Thursday",
    name: "Heating timer start 1 (Th)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "265",
    write: true
  },
  HZ_Donnerstag_Ende1: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Thursday",
    name: "Heating timer end 1 (Th)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "266",
    write: true
  },
  HZ_Donnerstag_Start2: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Thursday",
    name: "Heating timer start 2 (Th)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "267",
    write: true
  },
  HZ_Donnerstag_Ende2: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Thursday",
    name: "Heating timer end 2 (Th)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "268",
    write: true
  },
  HZ_Donnerstag_Start3: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Thursday",
    name: "Heating timer start 3 (Th)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "269",
    write: true
  },
  HZ_Donnerstag_Ende3: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Thursday",
    name: "Heating timer end 3 (Th)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "270",
    write: true
  },
  HZ_Freitag_Start1: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Friday",
    name: "Heating timer start 1 (Fr)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "271",
    write: true
  },
  HZ_Freitag_Ende1: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Friday",
    name: "Heating timer end 1 (Fr)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "272",
    write: true
  },
  HZ_Freitag_Start2: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Friday",
    name: "Heating timer start 2 (Fr)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "273",
    write: true
  },
  HZ_Freitag_Ende2: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Friday",
    name: "Heating timer end 2 (Fr)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "274",
    write: true
  },
  HZ_Freitag_Start3: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Friday",
    name: "Heating timer start 3 (Fr)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "275",
    write: true
  },
  HZ_Freitag_Ende3: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Friday",
    name: "Heating timer end 3 (Fr)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "276",
    write: true
  },
  HZ_Samstag_Start1: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Saturday",
    name: "Heating timer start 1 (Sa)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "277",
    write: true
  },
  HZ_Samstag_Ende1: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Saturday",
    name: "Heating timer end 1 (Sa)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "278",
    write: true
  },
  HZ_Samstag_Start2: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Saturday",
    name: "Heating timer start 2 (Sa)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "279",
    write: true
  },
  HZ_Samstag_Ende2: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Saturday",
    name: "Heating timer end 2 (Sa)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "280",
    write: true
  },
  HZ_Samstag_Start3: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Saturday",
    name: "Heating timer start 3 (Sa)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "281",
    write: true
  },
  HZ_Samstag_Ende3: {
    folder: "Settings.07_Tables.Heating.Parameter.Days.Saturday",
    name: "Heating timer end 3 (Sa)",
    role: "text",
    type: "string",
    isDurationFormat: true,
    dataSource: "raw_parameter",
    luxWriteId: "282",
    write: true
  },
  // =========================================================
  // HOT WATER & CIRCULATION TIMERS (5 SLOTS: 406..505 & 507..606)
  // =========================================================
  ...buildFiveSlotTimerEntries({
    prefix: "WW",
    domainFolder: "HotWater",
    domainLabelEn: "Hot water",
    firstLuxId: 406,
    requiredMoSo: true
  }),
  ...buildFiveSlotTimerEntries({
    prefix: "Zirkulation",
    domainFolder: "Circulation",
    domainLabelEn: "Circulation",
    firstLuxId: 507,
    requiredMoSo: true,
    visiIndex: 59
  })
};
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  TABLESSETTINGS_MAPPING
});
//# sourceMappingURL=tablesSettings.js.map
