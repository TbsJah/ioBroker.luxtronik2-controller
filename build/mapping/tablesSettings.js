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
  TABLESSETTINGS_MAPPING: () => TABLESSETTINGS_MAPPING,
  TIMER_SLOT_GROUPS: () => TIMER_SLOT_GROUPS,
  getTimerSlotKey: () => getTimerSlotKey
});
module.exports = __toCommonJS(tablesSettings_exports);
const TIMER_SLOT_GROUPS = [
  { groupKey: "MoSo", folder: "Mo-Su", shortLabel: "Mo-Su", groupIndex: 0, endKeyPart: "End" },
  { groupKey: "MoFr", folder: "52_MoFr_SaSu", shortLabel: "Mo-Fr", groupIndex: 1, endKeyPart: "Ende" },
  { groupKey: "SaSo", folder: "52_MoFr_SaSu", shortLabel: "Sa-Su", groupIndex: 2, endKeyPart: "Ende" },
  { groupKey: "Sonntag", folder: "Days.Sunday", shortLabel: "Su", groupIndex: 3, endKeyPart: "Ende" },
  { groupKey: "Montag", folder: "Days.Monday", shortLabel: "Mo", groupIndex: 4, endKeyPart: "Ende" },
  { groupKey: "Dienstag", folder: "Days.Tuesday", shortLabel: "Tu", groupIndex: 5, endKeyPart: "Ende" },
  { groupKey: "Mittwoch", folder: "Days.Wednesday", shortLabel: "We", groupIndex: 6, endKeyPart: "Ende" },
  { groupKey: "Donnerstag", folder: "Days.Thursday", shortLabel: "Th", groupIndex: 7, endKeyPart: "Ende" },
  { groupKey: "Freitag", folder: "Days.Friday", shortLabel: "Fr", groupIndex: 8, endKeyPart: "Ende" },
  { groupKey: "Samstag", folder: "Days.Saturday", shortLabel: "Sa", groupIndex: 9, endKeyPart: "Ende" }
];
function getTimerSlotKey(domain, groupKey, slot, boundary) {
  var _a;
  const group = TIMER_SLOT_GROUPS.find((g) => g.groupKey === groupKey);
  const suffix = boundary === "start" ? "Start" : (_a = group == null ? void 0 : group.endKeyPart) != null ? _a : groupKey === "MoSo" ? "End" : "Ende";
  return `${domain}_${groupKey}_${suffix}${slot}`;
}
function buildSlotTimerEntries(options) {
  const entries = {};
  for (const group of TIMER_SLOT_GROUPS) {
    const isMoSo = group.groupKey === "MoSo";
    const folder = `Settings.07_Tables.${options.domainFolder}.Parameter.${group.folder}`;
    const groupBaseOffset = group.groupIndex * options.slotCount * 2;
    for (let slot = 1; slot <= options.slotCount; slot++) {
      const startLuxId = options.firstLuxId + groupBaseOffset + (slot - 1) * 2;
      const endLuxId = startLuxId + 1;
      const baseDef = {
        folder,
        role: "text",
        type: "string",
        isDurationFormat: true,
        timeSemantics: "clock_time",
        min: 0,
        max: 86400,
        dataSource: "raw_parameter",
        capability: "native_only",
        writePersistence: "schedule_slot",
        write: true,
        ...options.requiredMoSo && isMoSo ? { required: true } : {},
        ...options.visiIndex !== void 0 ? { visiIndex: options.visiIndex } : {}
      };
      entries[getTimerSlotKey(options.prefix, group.groupKey, slot, "start")] = {
        ...baseDef,
        name: `${options.domainLabelEn} timer start ${slot} (${group.shortLabel})`,
        luxWriteId: String(startLuxId)
      };
      entries[getTimerSlotKey(options.prefix, group.groupKey, slot, "end")] = {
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
    min: 0,
    max: 2,
    luxWriteId: "222",
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "schedule_slot",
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
    min: 0,
    max: 2,
    luxWriteId: "506",
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "schedule_slot",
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
    min: 0,
    max: 2,
    luxWriteId: "405",
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "schedule_slot",
    states: {
      en: { 0: "Week (Mo-Su)", 1: "5+2 (Mo-Fr, Sa-Su)", 2: "Days (Mo, Tu, ...)" },
      de: { 0: "Woche (Mo-So)", 1: "5+2 (Mo-Fr, Sa-So)", 2: "Tage (Mo, Di, ...)" }
    },
    required: true
  },
  // =========================================================
  // HEATING TIMERS (3 SLOTS: 223..282)
  // =========================================================
  ...buildSlotTimerEntries({
    prefix: "HZ",
    domainFolder: "Heating",
    domainLabelEn: "Heating",
    firstLuxId: 223,
    slotCount: 3
  }),
  // =========================================================
  // HOT WATER & CIRCULATION TIMERS (5 SLOTS: 406..505 & 507..606)
  // =========================================================
  ...buildSlotTimerEntries({
    prefix: "WW",
    domainFolder: "HotWater",
    domainLabelEn: "Hot water",
    firstLuxId: 406,
    slotCount: 5,
    requiredMoSo: true
  }),
  ...buildSlotTimerEntries({
    prefix: "Zirkulation",
    domainFolder: "Circulation",
    domainLabelEn: "Circulation",
    firstLuxId: 507,
    slotCount: 5,
    requiredMoSo: true,
    visiIndex: 59
  })
};
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  TABLESSETTINGS_MAPPING,
  TIMER_SLOT_GROUPS,
  getTimerSlotKey
});
//# sourceMappingURL=tablesSettings.js.map
