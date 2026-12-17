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
var tablesInfo_exports = {};
__export(tablesInfo_exports, {
  TABLESINFO_MAPPING: () => TABLESINFO_MAPPING,
  TIMER_TABLE_SCHEMA_VERSION: () => TIMER_TABLE_SCHEMA_VERSION
});
module.exports = __toCommonJS(tablesInfo_exports);
const TIMER_TABLE_SCHEMA_VERSION = 2;
function derivedTimerTable(folder, name, visiIndex) {
  return {
    folder,
    name,
    role: "json",
    type: "json",
    write: false,
    isVirtual: true,
    isDerivedJson: true,
    capability: "virtual",
    writePersistence: "none",
    dataSource: "parameter",
    def: "[]",
    ...visiIndex !== void 0 ? { visiIndex } : {}
  };
}
const TABLESINFO_MAPPING = {
  // 11_Tables – Heating (abgeleitete, schreibgeschützte JSON-Ansichten)
  heatingOperationTimerTable52MonFri: derivedTimerTable(
    "Information.11_Tables.Heating",
    "Heating timer table Mo-Fr (5+2)"
  ),
  heatingOperationTimerTable52SatSun: derivedTimerTable(
    "Information.11_Tables.Heating",
    "Heating timer table Sa-Su (5+2)"
  ),
  heatingOperationTimerTableDayFriday: derivedTimerTable("Information.11_Tables.Heating", "Heating timer table Fr"),
  heatingOperationTimerTableDayMonday: derivedTimerTable("Information.11_Tables.Heating", "Heating timer table Mo"),
  heatingOperationTimerTableDaySaturday: derivedTimerTable("Information.11_Tables.Heating", "Heating timer table Sa"),
  heatingOperationTimerTableDaySunday: derivedTimerTable("Information.11_Tables.Heating", "Heating timer table Su"),
  heatingOperationTimerTableDayThursday: derivedTimerTable("Information.11_Tables.Heating", "Heating timer table Th"),
  heatingOperationTimerTableDayTuesday: derivedTimerTable("Information.11_Tables.Heating", "Heating timer table Tu"),
  heatingOperationTimerTableDayWednesday: derivedTimerTable(
    "Information.11_Tables.Heating",
    "Heating timer table We"
  ),
  heatingOperationTimerTableWeek: derivedTimerTable(
    "Information.11_Tables.Heating",
    "Heating timer table Week (Mo-Su)"
  ),
  // 11_Tables – HotWater
  hotWaterTable52MonFri: derivedTimerTable("Information.11_Tables.HotWater", "Hot water timer table Mo-Fr (5+2)"),
  hotWaterTable52SatSun: derivedTimerTable("Information.11_Tables.HotWater", "Hot water timer table Sa-Su (5+2)"),
  hotWaterTableDayFriday: derivedTimerTable("Information.11_Tables.HotWater", "Hot water timer table Fr"),
  hotWaterTableDayMonday: derivedTimerTable("Information.11_Tables.HotWater", "Hot water timer table Mo"),
  hotWaterTableDaySaturday: derivedTimerTable("Information.11_Tables.HotWater", "Hot water timer table Sa"),
  hotWaterTableDaySunday: derivedTimerTable("Information.11_Tables.HotWater", "Hot water timer table Su"),
  hotWaterTableDayThursday: derivedTimerTable("Information.11_Tables.HotWater", "Hot water timer table Th"),
  hotWaterTableDayTuesday: derivedTimerTable("Information.11_Tables.HotWater", "Hot water timer table Tu"),
  hotWaterTableDayWednesday: derivedTimerTable("Information.11_Tables.HotWater", "Hot water timer table We"),
  hotWaterTableWeek: derivedTimerTable("Information.11_Tables.HotWater", "Hot water timer table Week (Mo-Su)"),
  // 11_Tables – Circulation (an Zirkulations-Visi 59 gebunden)
  hotWaterCircPumpTimerTable52MonFri: derivedTimerTable(
    "Information.11_Tables.Circulation",
    "Circulation timer table Mo-Fr (5+2)",
    59
  ),
  hotWaterCircPumpTimerTable52SatSun: derivedTimerTable(
    "Information.11_Tables.Circulation",
    "Circulation timer table Sa-Su (5+2)",
    59
  ),
  hotWaterCircPumpTimerTableDayFriday: derivedTimerTable(
    "Information.11_Tables.Circulation",
    "Circulation timer table Fr",
    59
  ),
  hotWaterCircPumpTimerTableDayMonday: derivedTimerTable(
    "Information.11_Tables.Circulation",
    "Circulation timer table Mo",
    59
  ),
  hotWaterCircPumpTimerTableDaySaturday: derivedTimerTable(
    "Information.11_Tables.Circulation",
    "Circulation timer table Sa",
    59
  ),
  hotWaterCircPumpTimerTableDaySunday: derivedTimerTable(
    "Information.11_Tables.Circulation",
    "Circulation timer table Su",
    59
  ),
  hotWaterCircPumpTimerTableDayThursday: derivedTimerTable(
    "Information.11_Tables.Circulation",
    "Circulation timer table Th",
    59
  ),
  hotWaterCircPumpTimerTableDayTuesday: derivedTimerTable(
    "Information.11_Tables.Circulation",
    "Circulation timer table Tu",
    59
  ),
  hotWaterCircPumpTimerTableDayWednesday: derivedTimerTable(
    "Information.11_Tables.Circulation",
    "Circulation timer table We",
    59
  ),
  hotWaterCircPumpTimerTableWeek: derivedTimerTable(
    "Information.11_Tables.Circulation",
    "Circulation timer table Week (Mo-Su)",
    59
  )
};
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  TABLESINFO_MAPPING,
  TIMER_TABLE_SCHEMA_VERSION
});
//# sourceMappingURL=tablesInfo.js.map
