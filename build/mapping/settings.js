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
var settings_exports = {};
__export(settings_exports, {
  SETTINGS_MAPPING: () => SETTINGS_MAPPING
});
module.exports = __toCommonJS(settings_exports);
const SETTINGS_MAPPING = {
  // ==========================================
  // Settings 01 - 06 (Standard)
  // ==========================================
  heating_operation_mode: {
    folder: "Settings.01_OperatingMode",
    name: "Operating mode heating",
    role: "level.mode.thermostat",
    type: "number",
    write: true,
    min: 0,
    max: 4,
    luxWriteId: "3",
    states: {
      en: { 0: "Automatic", 1: "Second heat gen.", 2: "Party", 3: "Holidays", 4: "Off" },
      de: { 0: "Automatik", 1: "Zweiter Erzeuger", 2: "Party", 3: "Urlaub", 4: "Aus" }
    },
    dataSource: "raw_parameter",
    capability: "native_and_modbus",
    writePersistence: "permanent_setting",
    availabilityNote: "Permanent controller mode (enum 0..4). Legacy Modbus Holding 7 only; SHI 10050 is a binary heating block and is exposed separately under Modbus_SHI.shi_block_heating.",
    modbus: {
      type: "holding",
      register: 7,
      configKey: "sync_modbus_holding_7",
      protocolSupport: "legacy_only"
    }
  },
  warmwater_operation_mode: {
    folder: "Settings.01_OperatingMode",
    name: "Operating mode hot water",
    role: "level.mode.thermostat",
    type: "number",
    write: true,
    min: 0,
    max: 4,
    luxWriteId: "4",
    states: {
      en: { 0: "Automatic", 1: "Second heat gen.", 2: "Party", 3: "Holidays", 4: "Off" },
      de: { 0: "Automatik", 1: "Zweiter Erzeuger", 2: "Party", 3: "Urlaub", 4: "Aus" }
    },
    dataSource: "raw_parameter",
    capability: "native_and_modbus",
    writePersistence: "permanent_setting",
    availabilityNote: "Permanent controller mode (enum 0..4). Legacy Modbus Holding 8 only (no direct SHI enum equivalent).",
    modbus: {
      type: "holding",
      register: 8,
      configKey: "sync_modbus_holding_8",
      protocolSupport: "legacy_only"
    }
  },
  heating_curve_end_point: {
    folder: "Settings.02_Heating",
    name: { en: "Heating curve end point (Return)", de: "Heizen Endpunkt" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: 5,
    max: 90,
    luxWriteId: "11",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_and_modbus",
    writePersistence: "permanent_setting",
    required: true,
    availabilityNote: "Permanent heating curve anchor at -20 \xB0C outside temperature (separate from temporary offsets or schedules). Legacy Modbus Holding 15 only.",
    modbus: {
      type: "holding",
      register: 15,
      configKey: "sync_modbus_holding_15",
      protocolSupport: "legacy_only"
    }
  },
  heating_curve_parallel_offset: {
    folder: "Settings.02_Heating",
    name: { en: "Heating curve parallel offset", de: "Heizen Fusspunkt" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: 5,
    max: 90,
    luxWriteId: "12",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_and_modbus",
    writePersistence: "permanent_setting",
    required: true,
    availabilityNote: "Permanent heating curve base point at +20 \xB0C outside temperature (separate from temporary offsets or schedules). Legacy Modbus Holding 16 only.",
    modbus: {
      type: "holding",
      register: 16,
      configKey: "sync_modbus_holding_16",
      protocolSupport: "legacy_only"
    }
  },
  deltaHeatingReduction: {
    folder: "Settings.02_Heating",
    name: { en: "Heating night reduction (Delta)", de: "Heizen Absenkung" },
    role: "level.temperature",
    type: "number",
    unit: "K",
    write: true,
    min: -20,
    max: 20,
    luxWriteId: "13",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  heating_temperature: {
    folder: "Settings.02_Heating",
    name: { en: "Heating target temp offset", de: "Heizen Parallelverschiebung" },
    role: "level.temperature",
    type: "number",
    unit: "K",
    write: true,
    luxWriteId: "1",
    factor: 10,
    min: -20,
    max: 20,
    dataSource: "raw_parameter",
    capability: "native_and_modbus",
    writePersistence: "temporary_override",
    availabilityNote: "Relative offset (K, scaled by 10 -> 0.1 K). Used by PV/forced-heating boosts as a volatile override via Legacy Holding 23 or SHI 10002 (mode 10000 = 2, resets to 0 on 0 K). Permanent idle baseline is configured in adapter settings.",
    modbus: {
      type: "holding",
      register: 23,
      shiRegister: 10002,
      // CSV: Heating: return offset (INT16, 0.1 K, -200..200)
      shiType: "holding",
      shiModeRegister: 1e4,
      // CSV: Heating: SHI mode (2 = offset)
      shiModeValue: 2,
      shiResetModeOnZero: true,
      configKey: "sync_modbus_holding_23",
      protocolSupport: "legacy_and_shi"
    }
  },
  returnTemperatureHysteresis: {
    folder: "Settings.02_Heating",
    name: { en: "Return temperature hysteresis", de: "Hysterese Heizen" },
    role: "level.temperature",
    type: "number",
    unit: "K",
    write: true,
    min: 0.5,
    max: 10,
    luxWriteId: "88",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    required: true
  },
  thresholdHeatingLimit: {
    folder: "Settings.02_Heating",
    name: { en: "Heating limit temperature", de: "Heizgrenze Temperatur" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: -10,
    max: 35,
    luxWriteId: "700",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  heatingLimit: {
    folder: "Settings.02_Heating",
    name: { en: "Heating limit active", de: "Heizgrenze" },
    role: "switch",
    type: "boolean",
    write: true,
    luxWriteId: "699",
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  Heizen_nach_Wasser: {
    folder: "Settings.02_Heating",
    name: { en: "Heating by water active", de: "Heizen nach Wasser" },
    role: "sensor.switch",
    type: "boolean",
    isVirtual: true,
    capability: "virtual",
    write: false,
    writePersistence: "none",
    required: true
  },
  heating_control_mode: {
    folder: "Settings.02_Heating",
    name: { en: "Heating control mode", de: "Heizung Regelungsart (Einst. 103)" },
    role: "level",
    type: "number",
    write: true,
    min: 0,
    max: 2,
    luxWriteId: "103",
    // P0103_HEATING_CONTROL_CIRCUIT_MODE
    states: {
      en: { 0: "Heating curve", 1: "Fixed temperature", 2: "Analog In" },
      de: { 0: "Heizkurve", 1: "Feste Temperatur", 2: "Analog In" }
    },
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  heating_flow_out_temperature_target: {
    folder: "Settings.02_Heating",
    name: { en: "Fixed return temperature target", de: "Feste R\xFCcklaufsolltemperatur (Einst. 17)" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "17",
    factor: 10,
    min: 15,
    max: 60,
    dataSource: "raw_parameter",
    capability: "native_and_modbus",
    writePersistence: "permanent_setting",
    availabilityNote: "Supports Legacy Holding 2 and SHI 10001 (mode 10000 = 1). Adapter enforces 15..60 \xB0C conservatively (SHI spec allows up to 75 \xB0C).",
    modbus: {
      type: "holding",
      register: 2,
      shiRegister: 10001,
      // CSV: Heating: return setpoint (UINT16, 0.1 °C, 150..750)
      shiType: "holding",
      shiModeRegister: 1e4,
      // CSV: Heating: SHI mode (1 = setpoint)
      shiModeValue: 1,
      configKey: "sync_modbus_holding_2",
      protocolSupport: "legacy_and_shi"
    }
  },
  // ==========================================
  // ZUSATZ: Heizung & Thermostate
  // ==========================================
  room_thermostat_type: {
    folder: "Settings.02_Heating",
    name: { en: "Room thermostat type", de: "Raumthermostat Typ" },
    role: "level",
    type: "number",
    write: true,
    min: 0,
    max: 5,
    luxWriteId: "33",
    // P0033
    states: {
      en: { 0: "None", 1: "RFV", 2: "RFV-K", 3: "RFV-DK", 4: "RBE", 5: "Smart" },
      de: { 0: "Keines", 1: "RFV", 2: "RFV-K", 3: "RFV-DK", 4: "RBE", 5: "Smart" }
    },
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  room_temp_impact_factor: {
    folder: "Settings.02_Heating",
    name: { en: "Room temp impact factor", de: "Raumtemperatur Einflussfaktor" },
    role: "value",
    type: "number",
    write: true,
    min: 0,
    luxWriteId: "980",
    dataSource: "raw_parameter",
    // P0980
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  heating_target_temp_room_thermostat: {
    folder: "Settings.02_Heating",
    name: { en: "Target temp room thermostat", de: "Zieltemperatur Raumthermostat" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: 0,
    max: 40,
    luxWriteId: "1148",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_and_modbus",
    writePersistence: "permanent_setting",
    availabilityNote: "0 indicates unused / no room thermostat active. Modbus uses SHI Holding 10060 only (no Legacy 0..23 register equivalent).",
    modbus: {
      type: "holding",
      register: 10060,
      shiRegister: 10060,
      shiType: "holding",
      configKey: "sync_modbus_holding_1",
      protocolSupport: "shi_only"
    }
  },
  heating_max_flow_out_increase: {
    folder: "Settings.02_Heating",
    name: { en: "Max flow out increase", de: "Max. Vorlauf-\xDCberh\xF6hung" },
    role: "level.temperature",
    type: "number",
    unit: "K",
    write: true,
    min: 0,
    max: 30,
    luxWriteId: "89",
    factor: 10,
    dataSource: "raw_parameter",
    // P0089
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  // ==========================================
  // ZUSATZ: Urlaubsprogramme
  // ==========================================
  away_heating_startdate: {
    folder: "Settings.02_Heating.Holiday",
    name: { en: "Away heating start date", de: "Urlaub Heizung Startdatum" },
    role: "date",
    type: "string",
    timeSemantics: "unix_timestamp",
    write: true,
    luxWriteId: "731",
    dataSource: "raw_parameter",
    // P0731
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  away_heating_enddate: {
    folder: "Settings.02_Heating.Holiday",
    name: { en: "Away heating end date", de: "Urlaub Heizung Enddatum" },
    role: "date",
    type: "string",
    timeSemantics: "unix_timestamp",
    write: true,
    luxWriteId: "6",
    dataSource: "raw_parameter",
    // P0006
    capability: "native_only",
    writePersistence: "permanent_setting",
    availabilityNote: "CMD 3003 parameter 6 (distinct from Info value cooling_status on CMD 3004 index 6)."
  },
  // ==========================================
  // Settings 03_HotWater
  // ==========================================
  warmwater_temperature: {
    folder: "Settings.03_HotWater",
    name: "Hot water target (Deckung WP)",
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: 10,
    max: 75,
    luxWriteId: "2",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    required: true
  },
  temperature_hot_water_target: {
    folder: "Settings.03_HotWater",
    name: "Hot water target (Wunschwert)",
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: 10,
    max: 75,
    luxWriteId: "105",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_and_modbus",
    writePersistence: "permanent_setting",
    required: true,
    availabilityNote: "Permanent DHW target (or volatile override during PV/forced-DHW boost via Legacy Holding 5 or SHI 10006 with mode 10005 = 1). Note SHI spec range is 30..75 \xB0C.",
    modbus: {
      type: "holding",
      register: 5,
      shiRegister: 10006,
      // CSV: DHW: setpoint (UINT16, 0.1 °C, 300..750)
      shiType: "holding",
      shiModeRegister: 10005,
      // CSV: DHW: SHI mode (1 = setpoint)
      shiModeValue: 1,
      configKey: "sync_modbus_holding_5",
      protocolSupport: "legacy_and_shi"
    }
  },
  hotWaterTemperatureHysteresis: {
    folder: "Settings.03_HotWater",
    name: "Hot water hysteresis",
    role: "level.temperature",
    type: "number",
    unit: "K",
    write: true,
    min: 0.5,
    max: 20,
    luxWriteId: "74",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    required: true
  },
  dhw_thermal_desinfection_target: {
    folder: "Settings.03_HotWater",
    name: { en: "Thermal desinfection target", de: "Zieltemperatur Therm. Desinfektion" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: 30,
    max: 85,
    luxWriteId: "47",
    factor: 10,
    dataSource: "raw_parameter",
    // P0047
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  dhw_charging_pump_active: {
    folder: "Settings.03_HotWater",
    name: { en: "DHW charging pump active", de: "Warmwasser-Ladepumpe aktiv" },
    role: "switch",
    type: "boolean",
    write: true,
    luxWriteId: "85",
    dataSource: "raw_parameter",
    // P0085
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  dhw_max_temperature: {
    folder: "Settings.03_HotWater",
    name: { en: "Max DHW temperature", de: "Maximale Warmwassertemperatur" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: 30,
    max: 85,
    luxWriteId: "973",
    factor: 10,
    dataSource: "raw_parameter",
    // P0973
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  dhw_frequency_control: {
    folder: "Settings.03_HotWater",
    name: { en: "DHW frequency control", de: "Frequenzregelung Warmwasser" },
    role: "value",
    type: "number",
    unit: "Hz",
    write: true,
    min: 0,
    max: 150,
    luxWriteId: "1045",
    dataSource: "raw_parameter",
    // P1045
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  extra_dhw_target_temperature: {
    folder: "Settings.03_HotWater",
    name: { en: "Extra DHW target temperature", de: "Extra Warmwasser Zieltemperatur" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: 10,
    max: 75,
    luxWriteId: "1146",
    factor: 10,
    dataSource: "raw_parameter",
    // P1146
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  extra_dhw_duration: {
    folder: "Settings.03_HotWater",
    name: { en: "Extra DHW duration", de: "Extra Warmwasser Dauer" },
    role: "level.timer",
    type: "number",
    unit: "min",
    write: true,
    min: 0,
    max: 1440,
    luxWriteId: "1147",
    factor: 60,
    dataSource: "raw_parameter",
    // P1147 (stored in seconds by controller)
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  away_dhw_startdate: {
    folder: "Settings.03_HotWater.Holiday",
    name: { en: "Away DHW start date", de: "Urlaub Warmwasser Startdatum" },
    role: "date",
    type: "string",
    timeSemantics: "unix_timestamp",
    write: true,
    luxWriteId: "732",
    dataSource: "raw_parameter",
    // P0732
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  away_dhw_enddate: {
    folder: "Settings.03_HotWater.Holiday",
    name: { en: "Away DHW end date", de: "Urlaub Warmwasser Enddatum" },
    role: "date",
    type: "string",
    timeSemantics: "unix_timestamp",
    write: true,
    luxWriteId: "7",
    dataSource: "raw_parameter",
    // P0007
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  // ==========================================
  // Settings 04_HUP (P0867 = nominal, P0868 = minimal, factor 100 -> 0.01 V)
  // ==========================================
  heating_system_circ_pump_voltage_nominal: {
    folder: "Settings.04_HUP",
    name: "HUP nominal voltage",
    role: "level.voltage",
    type: "number",
    unit: "V",
    write: true,
    luxWriteId: "867",
    factor: 100,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    required: true,
    min: 0,
    max: 10,
    availabilityNote: "Native TCP parameter P0867 (raw centivolts 0..1000 = 0.00..10.00 V, factor 100). Ignored on PWM pumps (P1032 > 0)."
  },
  heating_system_circ_pump_voltage_minimal: {
    folder: "Settings.04_HUP",
    name: "HUP minimal voltage",
    role: "level.voltage",
    type: "number",
    unit: "V",
    write: true,
    luxWriteId: "868",
    factor: 100,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    required: true,
    min: 0,
    max: 10,
    availabilityNote: "Native TCP parameter P0868 (raw centivolts 0..1000 = 0.00..10.00 V, factor 100). Ignored on PWM pumps (P1032 > 0)."
  },
  heating_max_circ_pump_speed: {
    folder: "Settings.04_HUP",
    name: { en: "Max HUP speed", de: "Max. Drehzahl HUP" },
    role: "level",
    type: "number",
    unit: "%",
    write: true,
    min: 0,
    max: 100,
    luxWriteId: "1032",
    dataSource: "raw_parameter",
    // P1032
    capability: "native_only",
    writePersistence: "permanent_setting",
    availabilityNote: "Values > 0 indicate a PWM-controlled circulation pump (used by hupManager.ts)."
  },
  pump_heat_control: {
    folder: "Settings.04_HUP",
    name: { en: "Pump heat control", de: "Pumpenregelung Heizung" },
    role: "value",
    type: "number",
    write: true,
    min: 0,
    luxWriteId: "1033",
    dataSource: "raw_parameter",
    // P1033
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  // ==========================================
  // Settings 05_ZIP
  // ==========================================
  runDeaerate: {
    folder: "Settings.05_ZIP",
    name: "Start deaeration program",
    role: "switch",
    type: "boolean",
    write: true,
    luxWriteId: "158",
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "temporary_override",
    required: true
  },
  hotWaterCircPumpDeaerate: {
    folder: "Settings.05_ZIP",
    name: "Deaerate circulation pump",
    role: "switch",
    type: "boolean",
    write: true,
    luxWriteId: "684",
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "temporary_override",
    required: true
  },
  hotWaterCircPumpOnTime: {
    folder: "Settings.05_ZIP",
    name: "Runtime ZIP active",
    role: "level.timer",
    type: "number",
    unit: "min",
    write: true,
    min: 0,
    max: 1440,
    luxWriteId: "697",
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    required: true,
    visiIndex: 59
  },
  hotWaterCircPumpOffTime: {
    folder: "Settings.05_ZIP",
    name: "Runtime ZIP inactive",
    role: "level.timer",
    type: "number",
    unit: "min",
    write: true,
    min: 0,
    max: 1440,
    luxWriteId: "698",
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    required: true,
    visiIndex: 59
  },
  zip_aktiv: {
    folder: "Settings.05_ZIP",
    name: "ZIP duration (Normal)",
    role: "level.timer",
    type: "number",
    unit: "s",
    write: true,
    min: 1,
    max: 14400,
    timeSemantics: "duration",
    isVirtual: true,
    capability: "virtual",
    writePersistence: "permanent_setting",
    def: 120,
    required: true,
    visiIndex: 59
  },
  // ==========================================
  // Settings 06_SystemSettings
  // ==========================================
  Pumpenoptimierung: {
    folder: "Settings.06_SystemSettings",
    name: "Pump optimization",
    role: "switch",
    type: "boolean",
    write: true,
    luxWriteId: "49",
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  Pumpen_Nachlauf: {
    folder: "Settings.06_SystemSettings",
    name: "Pump run-on time",
    role: "level.timer",
    type: "number",
    unit: "min",
    write: true,
    min: 0,
    max: 1440,
    luxWriteId: "864",
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  temperature_supply_limit: {
    folder: "Settings.06_SystemSettings",
    name: "Supply temperature maximum",
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: 15,
    max: 90,
    luxWriteId: "149",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    required: true
  },
  temperature_return_limit: {
    folder: "Settings.06_SystemSettings",
    name: "Return temp target minimum",
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: 5,
    max: 70,
    luxWriteId: "87",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    required: true
  },
  temperature_outdoor_max: {
    folder: "Settings.06_SystemSettings",
    name: "Outside temperature maximum",
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: 0,
    max: 60,
    luxWriteId: "91",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    required: true
  },
  temperature_outdoor_min: {
    folder: "Settings.06_SystemSettings",
    name: "Outside temperature minimum",
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: -50,
    max: 20,
    luxWriteId: "92",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    required: true
  },
  temperature_ZWE_possible: {
    folder: "Settings.06_SystemSettings",
    name: "Release second heat generator",
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: -40,
    max: 40,
    luxWriteId: "90",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    visiIndex: 61
  },
  thresholdTemperatureSetBack: {
    folder: "Settings.06_SystemSettings",
    name: "Reduction until outside temp",
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: -40,
    max: 40,
    luxWriteId: "111",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  returnTemperatureTargetMin: {
    folder: "Settings.06_SystemSettings",
    name: "Min. return target temp",
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: 5,
    max: 50,
    luxWriteId: "979",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  efficiency_pump_active: {
    folder: "Settings.06_SystemSettings",
    name: { en: "Efficiency pump active", de: "Effizienzpumpe aktiv" },
    role: "switch",
    type: "boolean",
    write: true,
    luxWriteId: "869",
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  heat_source_input_temp_min: {
    folder: "Settings.06_SystemSettings",
    name: { en: "Min heat source inlet temp", de: "Min. W\xE4rmequellen-Eintrittstemp." },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: -40,
    max: 30,
    luxWriteId: "93",
    factor: 10,
    dataSource: "raw_parameter",
    // P0093
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  release_time_second_heat_generator: {
    folder: "Settings.06_SystemSettings",
    name: { en: "Release time ZWE", de: "Freigabezeit ZWE" },
    role: "level.timer",
    type: "number",
    unit: "min",
    write: true,
    min: 0,
    max: 1440,
    luxWriteId: "992",
    dataSource: "raw_parameter",
    // P0992
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  power_limit_switch: {
    folder: "Settings.06_SystemSettings",
    name: { en: "Electrical power limit switch", de: "Elektr. Leistungsbegrenzung aktiv" },
    role: "switch",
    type: "boolean",
    write: true,
    luxWriteId: "1158",
    dataSource: "raw_parameter",
    // P1158
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  power_limit_value: {
    folder: "Settings.06_SystemSettings",
    name: { en: "Electrical power limit value", de: "Elektr. Leistungsbegrenzung" },
    role: "value",
    type: "number",
    unit: "A",
    write: true,
    min: 0,
    factor: 1,
    luxWriteId: "1159",
    dataSource: "raw_parameter",
    // P1159
    capability: "native_only",
    writePersistence: "permanent_setting",
    availabilityNote: "Verify scaling against raw dump (factor 1 vs 10 on firmwares delivering 0.1 A)."
  },
  thermal_power_limit_switch: {
    folder: "Settings.06_SystemSettings",
    name: { en: "Thermal power limit switch", de: "Therm. Leistungsbegrenzung aktiv" },
    role: "switch",
    type: "boolean",
    write: true,
    luxWriteId: "1175",
    dataSource: "raw_parameter",
    // P1175
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  thermal_power_limit_heating: {
    folder: "Settings.06_SystemSettings",
    name: { en: "Thermal power limit heating", de: "Therm. Leistungsbegr. Heizung" },
    role: "value.power",
    type: "number",
    unit: "kW",
    write: true,
    min: 0,
    max: 200,
    luxWriteId: "1176",
    factor: 10,
    dataSource: "raw_parameter",
    // P1176
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  thermal_power_limit_water: {
    folder: "Settings.06_SystemSettings",
    name: { en: "Thermal power limit water", de: "Therm. Leistungsbegr. Warmwasser" },
    role: "value.power",
    type: "number",
    unit: "kW",
    write: true,
    min: 0,
    max: 200,
    luxWriteId: "1177",
    factor: 10,
    dataSource: "raw_parameter",
    // P1177
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  thermal_power_limit_cooling: {
    folder: "Settings.06_SystemSettings",
    name: { en: "Thermal power limit cooling", de: "Therm. Leistungsbegr. K\xFChlung" },
    role: "value.power",
    type: "number",
    unit: "kW",
    write: true,
    min: 0,
    max: 200,
    luxWriteId: "1179",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    visiIndex: 5
    // P1179
  },
  is_twin: {
    folder: "Settings.06_SystemSettings",
    name: { en: "Is Twin system", de: "Twin-Anlage (Master/Slave)" },
    role: "switch",
    type: "boolean",
    write: true,
    luxWriteId: "1010",
    dataSource: "raw_parameter",
    // P1010
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  remote_maintenance: {
    folder: "Settings.06_SystemSettings",
    name: { en: "Remote maintenance active", de: "Fernwartung" },
    role: "switch",
    type: "boolean",
    write: true,
    luxWriteId: "860",
    dataSource: "raw_parameter",
    // P0860
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  last_defrost_timestamp: {
    folder: "Information.12_SystemInfo",
    name: { en: "Last defrost timestamp", de: "Zeitstempel letztes Abtauen" },
    role: "date",
    type: "string",
    timeSemantics: "unix_timestamp",
    luxWriteId: "1119",
    dataSource: "raw_parameter",
    // P1119
    capability: "native_only",
    write: false,
    writePersistence: "none",
    availabilityNote: "Formatted from controller Unix timestamp (UTC reference)."
  },
  venting_time_hours: {
    folder: "Settings.06_SystemSettings.Venting",
    name: { en: "Venting time", de: "Entl\xFCftungsdauer" },
    role: "level.timer",
    type: "number",
    unit: "h",
    write: true,
    min: 0,
    max: 240,
    luxWriteId: "155",
    dataSource: "raw_parameter",
    // P0155
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  venting_hup_active: {
    folder: "Settings.06_SystemSettings.Venting",
    name: { en: "Venting HUP active", de: "Entl\xFCftung HUP aktiv" },
    role: "switch",
    type: "boolean",
    write: true,
    luxWriteId: "678",
    dataSource: "raw_parameter",
    // P0678
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  venting_zup_active: {
    folder: "Settings.06_SystemSettings.Venting",
    name: { en: "Venting ZUP active", de: "Entl\xFCftung ZUP aktiv" },
    role: "switch",
    type: "boolean",
    write: true,
    luxWriteId: "679",
    dataSource: "raw_parameter",
    // P0679
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  pv_mode: {
    folder: "Settings.06_SystemSettings",
    name: { en: "PV operation mode", de: "PV Betriebsart" },
    role: "level",
    type: "number",
    write: true,
    min: 0,
    max: 4,
    luxWriteId: "119",
    states: {
      en: { 0: "Automatic", 1: "PV_Off", 2: "Pool_Off", 3: "Pool_Party", 4: "Pool_Holidays" },
      de: { 0: "Automatik", 1: "PV Aus", 2: "Schwimmbad Aus", 3: "Schwimmbad Party", 4: "Schwimmbad Urlaub" }
    },
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  // ==========================================
  // Settings 08_MixingCircuits
  // ==========================================
  heating_curve_circuit1_end_temperature: {
    folder: "Settings.08_MixingCircuits.MK1",
    name: { en: "Heating curve MK1 end temp", de: "Heizkurve MK1 Endpunkt" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: 5,
    max: 90,
    luxWriteId: "14",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    visiIndex: 7
  },
  heating_curve_circuit1_parallel_shift_temperature: {
    folder: "Settings.08_MixingCircuits.MK1",
    name: { en: "Heating curve MK1 parallel shift", de: "Heizkurve MK1 Verschiebung" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: -20,
    max: 20,
    luxWriteId: "15",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    visiIndex: 7
  },
  heating_curve_circuit2_end_temperature: {
    folder: "Settings.08_MixingCircuits.MK2",
    name: { en: "Heating curve MK2 end temp", de: "Heizkurve MK2 Endpunkt" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: 5,
    max: 90,
    luxWriteId: "141",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    visiIndex: 8
  },
  heating_curve_circuit2_parallel_shift_temperature: {
    folder: "Settings.08_MixingCircuits.MK2",
    name: { en: "Heating curve MK2 parallel shift", de: "Heizkurve MK2 Verschiebung" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: -20,
    max: 20,
    luxWriteId: "142",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    visiIndex: 8
  },
  heating_curve_circuit3_end_temperature: {
    folder: "Settings.08_MixingCircuits.MK3",
    name: { en: "Heating curve MK3 end temp", de: "Heizkurve MK3 Endpunkt" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: 5,
    max: 90,
    luxWriteId: "774",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    visiIndex: 211
  },
  heating_curve_circuit3_parallel_shift_temperature: {
    folder: "Settings.08_MixingCircuits.MK3",
    name: { en: "Heating curve MK3 parallel shift", de: "Heizkurve MK3 Verschiebung" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: -20,
    max: 20,
    luxWriteId: "775",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    visiIndex: 211
  },
  mixing_circuit1_type: {
    folder: "Settings.08_MixingCircuits.MK1",
    name: { en: "Mixing circuit 1 type", de: "Mischkreis 1 Typ" },
    role: "level",
    type: "number",
    write: true,
    min: 0,
    luxWriteId: "42",
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    visiIndex: 7
    // P0042
  },
  mode_heating_mk1: {
    folder: "Settings.08_MixingCircuits.MK1",
    name: { en: "Operating mode MK1", de: "Betriebsart Heizung MK1" },
    role: "level",
    type: "number",
    write: true,
    min: 0,
    luxWriteId: "695",
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    visiIndex: 7
    // P0695
  },
  mixing_circuit2_type: {
    folder: "Settings.08_MixingCircuits.MK2",
    name: { en: "Mixing circuit 2 type", de: "Mischkreis 2 Typ" },
    role: "level",
    type: "number",
    write: true,
    min: 0,
    luxWriteId: "130",
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    visiIndex: 8
    // P0130
  },
  mode_heating_mk2: {
    folder: "Settings.08_MixingCircuits.MK2",
    name: { en: "Operating mode MK2", de: "Betriebsart Heizung MK2" },
    role: "level",
    type: "number",
    write: true,
    min: 0,
    luxWriteId: "696",
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    visiIndex: 8
    // P0696
  },
  mixing_circuit3_type: {
    folder: "Settings.08_MixingCircuits.MK3",
    name: { en: "Mixing circuit 3 type", de: "Mischkreis 3 Typ" },
    role: "level",
    type: "number",
    write: true,
    min: 0,
    luxWriteId: "780",
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    visiIndex: 211
    // P0780
  },
  mode_heating_mk3: {
    folder: "Settings.08_MixingCircuits.MK3",
    name: { en: "Operating mode MK3", de: "Betriebsart Heizung MK3" },
    role: "level",
    type: "number",
    write: true,
    min: 0,
    luxWriteId: "779",
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    visiIndex: 211
    // P0779
  },
  heating_curve_circuit1_night_temperature: {
    folder: "Settings.08_MixingCircuits.MK1",
    name: { en: "Heating curve MK1 night temp", de: "Heizkurve MK1 Nachtabsenkung" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: -20,
    max: 20,
    luxWriteId: "16",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    visiIndex: 7
  },
  heating_curve_circuit2_night_temperature: {
    folder: "Settings.08_MixingCircuits.MK2",
    name: { en: "Heating curve MK2 night temp", de: "Heizkurve MK2 Nachtabsenkung" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: -20,
    max: 20,
    luxWriteId: "143",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    visiIndex: 8
  },
  heating_curve_circuit3_night_temperature: {
    folder: "Settings.08_MixingCircuits.MK3",
    name: { en: "Heating curve MK3 night temp", de: "Heizkurve MK3 Nachtabsenkung" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: -20,
    max: 20,
    luxWriteId: "776",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    visiIndex: 211
  },
  // ==========================================
  // Settings 09_Ventilation, 10_Solar, 11_SmartGrid & 12_Cooling
  // ==========================================
  ventilation_mode: {
    folder: "Settings.09_Ventilation",
    name: { en: "Ventilation operation mode", de: "L\xFCftung Betriebsart" },
    role: "level",
    type: "number",
    write: true,
    min: 0,
    max: 3,
    luxWriteId: "894",
    states: {
      en: { 0: "Automatic", 1: "Party", 2: "Holidays", 3: "Off" },
      de: { 0: "Automatik", 1: "Party", 2: "Urlaub", 3: "Aus" }
    },
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  ventilation_stage_humidity_protection: {
    folder: "Settings.09_Ventilation",
    name: { en: "Ventilation humidity protection", de: "L\xFCftungsstufe Feuchteschutz" },
    role: "value",
    type: "number",
    write: false,
    luxWriteId: "960",
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "none"
  },
  ventilation_stage_reduced: {
    folder: "Settings.09_Ventilation",
    name: { en: "Ventilation reduced", de: "L\xFCftungsstufe Reduziert" },
    role: "value",
    type: "number",
    write: false,
    luxWriteId: "961",
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "none"
  },
  ventilation_stage_nominal: {
    folder: "Settings.09_Ventilation",
    name: { en: "Ventilation nominal", de: "L\xFCftungsstufe Nennl\xFCftung" },
    role: "value",
    type: "number",
    write: false,
    luxWriteId: "962",
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "none"
  },
  ventilation_stage_intensive: {
    folder: "Settings.09_Ventilation",
    name: { en: "Ventilation intensive", de: "L\xFCftungsstufe Intensiv" },
    role: "value",
    type: "number",
    write: false,
    luxWriteId: "963",
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "none"
  },
  solar_mode: {
    folder: "Settings.10_Solar",
    name: { en: "Solar operation mode", de: "Solar Betriebsart" },
    role: "level",
    type: "number",
    write: true,
    min: 0,
    max: 3,
    luxWriteId: "881",
    states: {
      en: { 0: "Automatic", 1: "Off", 2: "Party", 3: "Holidays" },
      de: { 0: "Automatik", 1: "Aus", 2: "Party", 3: "Urlaub" }
    },
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    visiIndex: 250
  },
  solar_pump_on_difference_temperature: {
    folder: "Settings.10_Solar",
    name: { en: "Solar pump ON diff", de: "Solarpumpe EIN Differenz" },
    role: "level.temperature",
    type: "number",
    unit: "K",
    write: true,
    min: 0,
    max: 40,
    luxWriteId: "122",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    visiIndex: 250
  },
  solar_pump_off_difference_temperature: {
    folder: "Settings.10_Solar",
    name: { en: "Solar pump OFF diff", de: "Solarpumpe AUS Differenz" },
    role: "level.temperature",
    type: "number",
    unit: "K",
    write: true,
    min: 0,
    max: 40,
    luxWriteId: "123",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    visiIndex: 250
  },
  solar_pump_off_max_difference_temperature_boiler: {
    folder: "Settings.10_Solar",
    name: { en: "Solar max diff boiler", de: "Solar Max. Differenz Speicher" },
    role: "level.temperature",
    type: "number",
    unit: "K",
    write: true,
    min: 0,
    max: 60,
    luxWriteId: "124",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    visiIndex: 250
  },
  solar_pump_max_temperature_collector: {
    folder: "Settings.10_Solar",
    name: { en: "Solar max temp collector", de: "Solar Max. Kollektortemperatur" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: 20,
    max: 250,
    luxWriteId: "883",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    visiIndex: 250
  },
  smart_grid_switch: {
    folder: "Settings.11_SmartGrid",
    name: "Smart Grid Mode",
    role: "level",
    type: "number",
    write: true,
    min: 0,
    max: 3,
    luxWriteId: "1030",
    states: {
      en: { 0: "Off", 1: "Plus/Minus", 2: "SG 1.0", 3: "SG 1.1" },
      de: { 0: "Aus", 1: "Plus/Minus", 2: "SG 1.0", 3: "SG 1.1" }
    },
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  smart_grid_heating_reduction: {
    folder: "Settings.11_SmartGrid",
    name: { en: "Smart Grid Heating Reduction", de: "Smart Grid Heizung Absenkung" },
    role: "level.temperature",
    type: "number",
    unit: "K",
    write: true,
    min: -20,
    max: 20,
    luxWriteId: "1120",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  smart_grid_heating_increase: {
    folder: "Settings.11_SmartGrid",
    name: { en: "Smart Grid Heating Increase", de: "Smart Grid Heizung Anhebung" },
    role: "level.temperature",
    type: "number",
    unit: "K",
    write: true,
    min: 0,
    max: 20,
    luxWriteId: "1121",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  smart_grid_dhw_increase: {
    folder: "Settings.11_SmartGrid",
    name: { en: "Smart Grid DHW Increase", de: "Smart Grid Warmwasser Anhebung" },
    role: "level.temperature",
    type: "number",
    unit: "K",
    write: true,
    min: 0,
    max: 30,
    luxWriteId: "1122",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting"
  },
  cooling_target_temperature_mk1: {
    folder: "Settings.12_Cooling",
    name: { en: "Cooling target temp MK1", de: "K\xFChlung Solltemperatur MK1" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: 5,
    max: 35,
    luxWriteId: "132",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    visiIndex: 5
  },
  cooling_target_temperature_mk2: {
    folder: "Settings.12_Cooling",
    name: { en: "Cooling target temp MK2", de: "K\xFChlung Solltemperatur MK2" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: 5,
    max: 35,
    luxWriteId: "133",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    visiIndex: 8
  },
  cooling_target_temperature_mk3: {
    folder: "Settings.12_Cooling",
    name: { en: "Cooling target temp MK3", de: "K\xFChlung Solltemperatur MK3" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: 5,
    max: 35,
    luxWriteId: "966",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    visiIndex: 211
  },
  cooling_min_flow_out_temperature: {
    folder: "Settings.12_Cooling",
    name: { en: "Cooling min flow temp", de: "K\xFChlung min. Vorlauftemperatur" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: 5,
    max: 35,
    luxWriteId: "993",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    visiIndex: 5
  },
  cooling_release_temperature: {
    folder: "Settings.12_Cooling",
    name: { en: "Cooling release temperature", de: "K\xFChlung Freigabetemperatur" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: 5,
    max: 45,
    luxWriteId: "110",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    visiIndex: 5
  },
  cooling_start_after_hours: {
    folder: "Settings.12_Cooling",
    name: { en: "Cooling start after hours", de: "K\xFChlung Start nach Stunden" },
    role: "level.timer",
    type: "number",
    unit: "h",
    write: true,
    min: 0,
    max: 240,
    luxWriteId: "850",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    visiIndex: 5,
    availabilityNote: "Candidate raw index P0850 (factor 10); verify against a full RAW 3003 dump if unexpected values appear."
  },
  cooling_stop_after_hours: {
    folder: "Settings.12_Cooling",
    name: { en: "Cooling stop after hours", de: "K\xFChlung Stop nach Stunden" },
    role: "level.timer",
    type: "number",
    unit: "h",
    write: true,
    min: 0,
    max: 240,
    luxWriteId: "851",
    factor: 10,
    dataSource: "raw_parameter",
    capability: "native_only",
    writePersistence: "permanent_setting",
    visiIndex: 5,
    availabilityNote: "Candidate raw index P0851 (factor 10); verify against a full RAW 3003 dump if unexpected values appear."
  },
  // ==========================================
  // Modbus_SHI (Direkte flüchtige V3.9x SHI-Register 10000+ im RAM — Holding R/W)
  // ==========================================
  shi_heating_mode: {
    folder: "Modbus_SHI",
    name: { en: "SHI Heating mode (10000)", de: "SHI Heizungs-Modus (10000)" },
    role: "level",
    type: "number",
    write: true,
    min: 0,
    max: 3,
    states: {
      en: { 0: "Off (No SHI)", 1: "Setpoint (10001)", 2: "Offset (10002)" },
      de: { 0: "Aus (Kein SHI)", 1: "Sollwert (10001)", 2: "Offset (10002)" }
    },
    capability: "modbus_only",
    writePersistence: "temporary_override",
    availabilityNote: "Direct volatile V3.9x SHI register 10000 (RAM). Written 1:1 without hidden side writes for full transparency and external EMS (e.g. evcc).",
    modbus: {
      type: "holding",
      register: 1e4,
      shiRegister: 1e4,
      shiType: "holding",
      isUnsigned: true,
      configKey: "sync_modbus_shi_10000",
      protocolSupport: "shi_only"
    }
  },
  shi_heating_setpoint: {
    folder: "Modbus_SHI",
    name: { en: "SHI Heating return setpoint (10001)", de: "SHI Heizung R\xFCcklauf-Sollwert (10001)" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: 15,
    max: 75,
    factor: 10,
    capability: "modbus_only",
    writePersistence: "temporary_override",
    availabilityNote: "Direct volatile V3.9x SHI register 10001 (UINT16, 0.1 \xB0C, 15.0..75.0 \xB0C). Requires SHI Heating mode (10000) = 1. Strictly Modbus-only without native TCP/EEPROM fallback.",
    modbus: {
      type: "holding",
      register: 10001,
      shiRegister: 10001,
      shiType: "holding",
      isUnsigned: true,
      configKey: "sync_modbus_shi_10001",
      protocolSupport: "shi_only"
    }
  },
  shi_heating_offset: {
    folder: "Modbus_SHI",
    name: { en: "SHI Heating offset (10002)", de: "SHI Heizungs-Offset (10002)" },
    role: "level.temperature",
    type: "number",
    unit: "K",
    write: true,
    min: -20,
    max: 20,
    factor: 10,
    capability: "modbus_only",
    writePersistence: "temporary_override",
    availabilityNote: "Direct volatile V3.9x SHI register 10002 (INT16, 0.1 K, -20.0..+20.0 K). Requires SHI Heating mode (10000) = 2. Strictly Modbus-only without native TCP/EEPROM fallback and separate from permanent Settings.02_Heating.heating_temperature.",
    modbus: {
      type: "holding",
      register: 10002,
      shiRegister: 10002,
      shiType: "holding",
      configKey: "sync_modbus_shi_10002",
      protocolSupport: "shi_only"
    }
  },
  shi_dhw_mode: {
    folder: "Modbus_SHI",
    name: { en: "SHI DHW mode (10005)", de: "SHI Warmwasser-Modus (10005)" },
    role: "level",
    type: "number",
    write: true,
    min: 0,
    max: 3,
    states: {
      en: { 0: "Off (No SHI)", 1: "Setpoint (10006)", 2: "Offset (10007)" },
      de: { 0: "Aus (Kein SHI)", 1: "Sollwert (10006)", 2: "Offset (10007)" }
    },
    capability: "modbus_only",
    writePersistence: "temporary_override",
    availabilityNote: "Direct volatile V3.9x SHI register 10005 (RAM). Written 1:1 without hidden side writes; set to 1 for setpoint (10006) or 2 for offset (10007).",
    modbus: {
      type: "holding",
      register: 10005,
      shiRegister: 10005,
      shiType: "holding",
      isUnsigned: true,
      configKey: "sync_modbus_shi_10005",
      protocolSupport: "shi_only"
    }
  },
  shi_dhw_setpoint: {
    folder: "Modbus_SHI",
    name: { en: "SHI DHW setpoint (10006)", de: "SHI Warmwasser-Sollwert (10006)" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: 30,
    max: 75,
    factor: 10,
    capability: "modbus_only",
    writePersistence: "temporary_override",
    availabilityNote: "Direct volatile V3.9x SHI register 10006 (UINT16, 0.1 \xB0C, 30.0..75.0 \xB0C). Requires SHI DHW mode (10005) = 1. Strictly Modbus-only without native TCP/EEPROM fallback.",
    modbus: {
      type: "holding",
      register: 10006,
      shiRegister: 10006,
      shiType: "holding",
      isUnsigned: true,
      configKey: "sync_modbus_shi_10006",
      protocolSupport: "shi_only"
    }
  },
  shi_dhw_offset: {
    folder: "Modbus_SHI",
    name: { en: "SHI DHW offset (10007)", de: "SHI Warmwasser-Offset (10007)" },
    role: "level.temperature",
    type: "number",
    unit: "K",
    write: true,
    min: -20,
    max: 20,
    factor: 10,
    capability: "modbus_only",
    writePersistence: "temporary_override",
    availabilityNote: "Direct volatile V3.9x SHI register 10007 (INT16, 0.1 K). Requires SHI DHW mode (10005) = 2 to take effect on the controller.",
    modbus: {
      type: "holding",
      register: 10007,
      shiRegister: 10007,
      shiType: "holding",
      configKey: "sync_modbus_shi_10007",
      protocolSupport: "shi_only"
    }
  },
  shi_cooling_mk1_mode: {
    folder: "Modbus_SHI",
    name: { en: "SHI Cooling mode MK1 (10015)", de: "SHI Modus K\xFChlen MK1 (10015)" },
    role: "level",
    type: "number",
    write: true,
    min: 0,
    max: 3,
    states: {
      en: { 0: "Off (No influence)", 1: "Setpoint (10016)", 2: "Offset (10017)", 3: "Level" },
      de: { 0: "Aus (Kein Einfluss)", 1: "Sollwert (10016)", 2: "Offset (10017)", 3: "Level" }
    },
    capability: "modbus_only",
    writePersistence: "temporary_override",
    availabilityNote: "Direct volatile V3.9x SHI register 10015 (UINT16, RAM). Written 1:1 without hidden side writes or native TCP/EEPROM fallback.",
    modbus: {
      type: "holding",
      register: 10015,
      shiRegister: 10015,
      shiType: "holding",
      isUnsigned: true,
      configKey: "sync_modbus_shi_10015",
      protocolSupport: "shi_only"
    }
  },
  shi_cooling_mk1_setpoint: {
    folder: "Modbus_SHI",
    name: { en: "SHI Cooling flow setpoint MK1 (10016)", de: "SHI Vorlauf-Sollwert K\xFChlen MK1 (10016)" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    min: 5,
    max: 25,
    factor: 10,
    capability: "modbus_only",
    writePersistence: "temporary_override",
    availabilityNote: "Direct volatile V3.9x SHI register 10016 (UINT16, 0.1 \xB0C, 5.0..25.0 \xB0C). Requires SHI Cooling mode MK1 (10015) = 1. Strictly Modbus-only (RAM) without TCP/EEPROM fallback.",
    modbus: {
      type: "holding",
      register: 10016,
      shiRegister: 10016,
      shiType: "holding",
      isUnsigned: true,
      configKey: "sync_modbus_shi_10016",
      protocolSupport: "shi_only"
    }
  },
  shi_cooling_mk1_offset: {
    folder: "Modbus_SHI",
    name: { en: "SHI Cooling flow offset MK1 (10017)", de: "SHI Vorlauf-Offset K\xFChlen MK1 (10017)" },
    role: "level.temperature",
    type: "number",
    unit: "K",
    write: true,
    min: -5,
    max: 5,
    factor: 10,
    capability: "modbus_only",
    writePersistence: "temporary_override",
    availabilityNote: "Direct volatile V3.9x SHI register 10017 (INT16, 0.1 K, -5.0..+5.0 K). Requires SHI Cooling mode MK1 (10015) = 2. Strictly Modbus-only (RAM) without TCP/EEPROM fallback.",
    modbus: {
      type: "holding",
      register: 10017,
      shiRegister: 10017,
      shiType: "holding",
      configKey: "sync_modbus_shi_10017",
      protocolSupport: "shi_only"
    }
  },
  shi_power_limit_mode: {
    folder: "Modbus_SHI",
    name: { en: "SHI Power limit mode (10040)", de: "SHI Leistungsbegrenzung Modus (10040)" },
    role: "level",
    type: "number",
    write: true,
    min: 0,
    max: 2,
    states: {
      en: { 0: "Off", 1: "Soft limit (10041)", 2: "Hard limit (10041)" },
      de: { 0: "Aus", 1: "Soft-Limit (10041)", 2: "Hard-Limit (10041)" }
    },
    capability: "modbus_only",
    writePersistence: "temporary_override",
    availabilityNote: "Direct volatile V3.9x SHI register 10040 (RAM, wear-free alternative to EEPROM P1158 for dynamic control and \xA7 14a EnWG). 0 = Off, 1 = Soft limit, 2 = Hard limit.",
    modbus: {
      type: "holding",
      register: 10040,
      shiRegister: 10040,
      shiType: "holding",
      isUnsigned: true,
      configKey: "sync_modbus_shi_10040",
      protocolSupport: "shi_only"
    }
  },
  shi_power_limit_value: {
    folder: "Modbus_SHI",
    name: { en: "SHI Power limit value (10041)", de: "SHI Leistungsbegrenzung Wert (10041)" },
    role: "value.power",
    type: "number",
    unit: "kW",
    write: true,
    min: 0,
    max: 30,
    factor: 10,
    capability: "modbus_only",
    writePersistence: "temporary_override",
    availabilityNote: "Direct volatile V3.9x SHI register 10041 (UINT16, 0.1 kW, raw 0..300 -> 0.0..30.0 kW; e.g. 1.5 kW = raw 15). Wear-free RAM alternative to EEPROM P1159 for \xA7 14a EnWG / EMS.",
    modbus: {
      type: "holding",
      register: 10041,
      shiRegister: 10041,
      shiType: "holding",
      isUnsigned: true,
      configKey: "sync_modbus_shi_10041",
      protocolSupport: "shi_only"
    }
  },
  shi_block_heating: {
    folder: "Modbus_SHI",
    name: { en: "SHI Block heating (10050)", de: "SHI Sperre Heizen (10050)" },
    role: "switch",
    type: "boolean",
    write: true,
    capability: "modbus_only",
    writePersistence: "temporary_override",
    availabilityNote: "Direct volatile V3.9x SHI register 10050 (0 = released, 1 = blocked).",
    modbus: {
      type: "holding",
      register: 10050,
      shiRegister: 10050,
      shiType: "holding",
      isUnsigned: true,
      configKey: "sync_modbus_shi_10050",
      protocolSupport: "shi_only"
    }
  },
  shi_block_dhw: {
    folder: "Modbus_SHI",
    name: { en: "SHI Block hot water (10051)", de: "SHI Sperre Warmwasser (10051)" },
    role: "switch",
    type: "boolean",
    write: true,
    capability: "modbus_only",
    writePersistence: "temporary_override",
    availabilityNote: "Direct volatile V3.9x SHI register 10051 (0 = released, 1 = blocked).",
    modbus: {
      type: "holding",
      register: 10051,
      shiRegister: 10051,
      shiType: "holding",
      isUnsigned: true,
      configKey: "sync_modbus_shi_10051",
      protocolSupport: "shi_only"
    }
  },
  shi_block_cooling: {
    folder: "Modbus_SHI",
    name: { en: "SHI Block cooling (10052)", de: "SHI Sperre K\xFChlen (10052)" },
    role: "switch",
    type: "boolean",
    write: true,
    capability: "modbus_only",
    writePersistence: "temporary_override",
    availabilityNote: "Direct volatile V3.9x SHI register 10052 (0 = released, 1 = blocked).",
    modbus: {
      type: "holding",
      register: 10052,
      shiRegister: 10052,
      shiType: "holding",
      isUnsigned: true,
      configKey: "sync_modbus_shi_10052",
      protocolSupport: "shi_only"
    }
  },
  shi_block_pool: {
    folder: "Modbus_SHI",
    name: { en: "SHI Block swimming pool (10053)", de: "SHI Sperre Schwimmbad (10053)" },
    role: "switch",
    type: "boolean",
    write: true,
    capability: "modbus_only",
    writePersistence: "temporary_override",
    availabilityNote: "Direct volatile V3.9x SHI register 10053 (0 = released, 1 = blocked).",
    modbus: {
      type: "holding",
      register: 10053,
      shiRegister: 10053,
      shiType: "holding",
      isUnsigned: true,
      configKey: "sync_modbus_shi_10053",
      protocolSupport: "shi_only"
    }
  },
  shi_heating_block: {
    folder: "Modbus_SHI",
    name: { en: "SHI Heating block / lock (10065)", de: "SHI Heizungssperre (10065)" },
    role: "switch",
    type: "boolean",
    write: true,
    capability: "modbus_only",
    writePersistence: "temporary_override",
    availabilityNote: "Direct volatile V3.9x SHI register 10065. Exposed transparently instead of being cleared silently during heating setpoint writes.",
    modbus: {
      type: "holding",
      register: 10065,
      shiRegister: 10065,
      shiType: "holding",
      isUnsigned: true,
      configKey: "sync_modbus_shi_10065",
      protocolSupport: "shi_only"
    }
  },
  shi_zip_request: {
    folder: "Modbus_SHI",
    name: { en: "SHI ZIP request (10070)", de: "SHI Zirkulationspumpe Anforderung (10070)" },
    role: "switch",
    type: "boolean",
    write: true,
    capability: "modbus_only",
    writePersistence: "temporary_override",
    availabilityNote: "Volatile V3.9x SHI ZIP request register 10070 (kept strictly separate from physical output Information.03_Outputs.ZIPout). Note: controller may reset 10070 to 0 after ~3 s during active ZIP pause times.",
    modbus: {
      type: "holding",
      register: 10070,
      shiRegister: 10070,
      shiType: "holding",
      isUnsigned: true,
      configKey: "sync_modbus_shi_10070",
      protocolSupport: "shi_only"
    }
  },
  shi_extra_dhw: {
    folder: "Modbus_SHI",
    name: { en: "SHI Extra hot water (10071)", de: "SHI Extra-Warmwasser (10071)" },
    role: "switch",
    type: "boolean",
    write: true,
    capability: "modbus_only",
    writePersistence: "temporary_override",
    availabilityNote: "Direct volatile V3.9x SHI register 10071 (trigger/request extra DHW in RAM).",
    modbus: {
      type: "holding",
      register: 10071,
      shiRegister: 10071,
      shiType: "holding",
      isUnsigned: true,
      configKey: "sync_modbus_shi_10071",
      protocolSupport: "shi_only"
    }
  },
  // ==========================================
  // Modbus_SHI (V3.9x SHI Input-Register FC04, nur lesen — Allgemein & Kühlung)
  // ==========================================
  shi_min_power_el: {
    folder: "Modbus_SHI",
    name: {
      en: "SHI Minimum electrical power (Input 10302)",
      de: "SHI Minimale elektrische Leistung (Input 10302)"
    },
    role: "value.power",
    type: "number",
    unit: "kW",
    factor: 10,
    write: false,
    capability: "modbus_only",
    writePersistence: "none",
    availabilityNote: "Read-only V3.9x SHI Input register 10302 (UINT16, 0.1 kW). Useful for PV surplus thresholds and minimum meaningful limit in Holding 10041.",
    modbus: {
      type: "holding",
      register: 10302,
      shiRegister: 10302,
      shiType: "input",
      isUnsigned: true,
      configKey: "sync_modbus_shi_input_10302",
      protocolSupport: "shi_only"
    }
  },
  shi_status_bits: {
    folder: "Modbus_SHI",
    name: {
      en: "SHI Status bits VD1/VD2/ZWE1-3 (Input 10000)",
      de: "SHI Status-Bits VD1/VD2/ZWE1-3 (Input 10000)"
    },
    role: "value",
    type: "number",
    write: false,
    capability: "modbus_only",
    writePersistence: "none",
    availabilityNote: "Read-only V3.9x SHI Input register 10000 bitmask (1=VD1, 2=VD2, 4=ZWE1, 8=ZWE2, 16=ZWE3). Sentinel 0x7FFF/0xFFFF is filtered before decoding.",
    modbus: {
      type: "holding",
      register: 1e4,
      shiRegister: 1e4,
      shiType: "input",
      isUnsigned: true,
      configKey: "sync_modbus_shi_input_10000",
      protocolSupport: "shi_only"
    }
  },
  shi_status_vd1: {
    folder: "Modbus_SHI",
    name: {
      en: "SHI Status: Compressor 1 active (Input 10000 Bit 0)",
      de: "SHI Status: Verdichter 1 aktiv (Input 10000 Bit 0)"
    },
    role: "indicator.working",
    type: "boolean",
    write: false,
    capability: "modbus_only",
    writePersistence: "none",
    availabilityNote: "Derived from V3.9x SHI Input register 10000 bit 0 (mask 1 = VD1).",
    modbus: {
      type: "holding",
      register: 1e4,
      shiRegister: 1e4,
      shiType: "input",
      shiBitMask: 1,
      isUnsigned: true,
      configKey: "sync_modbus_shi_input_10000",
      protocolSupport: "shi_only"
    }
  },
  shi_status_vd2: {
    folder: "Modbus_SHI",
    name: {
      en: "SHI Status: Compressor 2 active (Input 10000 Bit 1)",
      de: "SHI Status: Verdichter 2 aktiv (Input 10000 Bit 1)"
    },
    role: "indicator.working",
    type: "boolean",
    write: false,
    capability: "modbus_only",
    writePersistence: "none",
    availabilityNote: "Derived from V3.9x SHI Input register 10000 bit 1 (mask 2 = VD2).",
    modbus: {
      type: "holding",
      register: 1e4,
      shiRegister: 1e4,
      shiType: "input",
      shiBitMask: 2,
      isUnsigned: true,
      configKey: "sync_modbus_shi_input_10000",
      protocolSupport: "shi_only"
    }
  },
  shi_status_zwe1: {
    folder: "Modbus_SHI",
    name: {
      en: "SHI Status: Backup heater ZWE1 active (Input 10000 Bit 2)",
      de: "SHI Status: Heizstab ZWE1 aktiv (Input 10000 Bit 2)"
    },
    role: "indicator.working",
    type: "boolean",
    write: false,
    capability: "modbus_only",
    writePersistence: "none",
    availabilityNote: "Derived from V3.9x SHI Input register 10000 bit 2 (mask 4 = ZWE1).",
    modbus: {
      type: "holding",
      register: 1e4,
      shiRegister: 1e4,
      shiType: "input",
      shiBitMask: 4,
      isUnsigned: true,
      configKey: "sync_modbus_shi_input_10000",
      protocolSupport: "shi_only"
    }
  },
  shi_status_zwe2: {
    folder: "Modbus_SHI",
    name: {
      en: "SHI Status: Backup heater ZWE2 active (Input 10000 Bit 3)",
      de: "SHI Status: Heizstab ZWE2 aktiv (Input 10000 Bit 3)"
    },
    role: "indicator.working",
    type: "boolean",
    write: false,
    capability: "modbus_only",
    writePersistence: "none",
    availabilityNote: "Derived from V3.9x SHI Input register 10000 bit 3 (mask 8 = ZWE2).",
    modbus: {
      type: "holding",
      register: 1e4,
      shiRegister: 1e4,
      shiType: "input",
      shiBitMask: 8,
      isUnsigned: true,
      configKey: "sync_modbus_shi_input_10000",
      protocolSupport: "shi_only"
    }
  },
  shi_status_zwe3: {
    folder: "Modbus_SHI",
    name: {
      en: "SHI Status: Backup heater ZWE3 active (Input 10000 Bit 4)",
      de: "SHI Status: Heizstab ZWE3 aktiv (Input 10000 Bit 4)"
    },
    role: "indicator.working",
    type: "boolean",
    write: false,
    capability: "modbus_only",
    writePersistence: "none",
    availabilityNote: "Derived from V3.9x SHI Input register 10000 bit 4 (mask 16 = ZWE3).",
    modbus: {
      type: "holding",
      register: 1e4,
      shiRegister: 1e4,
      shiType: "input",
      shiBitMask: 16,
      isUnsigned: true,
      configKey: "sync_modbus_shi_input_10000",
      protocolSupport: "shi_only"
    }
  },
  shi_cooling_status: {
    folder: "Modbus_SHI",
    name: { en: "SHI Cooling status (Input 10006)", de: "SHI Status K\xFChlung (Input 10006)" },
    role: "value",
    type: "number",
    write: false,
    states: {
      en: { 0: "Off", 1: "No demand", 2: "Demand", 3: "Active" },
      de: { 0: "Aus", 1: "Kein Bedarf", 2: "Bedarf", 3: "Aktiv" }
    },
    capability: "modbus_only",
    writePersistence: "none",
    availabilityNote: "Read-only V3.9x SHI Input register 10006 (UINT16). Returns 32767 (filtered) when cooling is not configured.",
    modbus: {
      type: "holding",
      register: 10006,
      shiRegister: 10006,
      shiType: "input",
      isUnsigned: true,
      configKey: "sync_modbus_shi_input_10006",
      protocolSupport: "shi_only"
    }
  },
  shi_cooling_configured: {
    folder: "Modbus_SHI",
    name: { en: "SHI Cooling configured (Input 10205)", de: "SHI K\xFChlung konfiguriert (Input 10205)" },
    role: "indicator",
    type: "boolean",
    write: false,
    capability: "modbus_only",
    writePersistence: "none",
    availabilityNote: "Read-only V3.9x SHI Input register 10205 (0/1).",
    modbus: {
      type: "holding",
      register: 10205,
      shiRegister: 10205,
      shiType: "input",
      isUnsigned: true,
      configKey: "sync_modbus_shi_input_10205",
      protocolSupport: "shi_only"
    }
  },
  shi_cooling_release: {
    folder: "Modbus_SHI",
    name: { en: "SHI Cooling release met (Input 10207)", de: "SHI K\xFChlfreigabe erf\xFCllt (Input 10207)" },
    role: "indicator",
    type: "boolean",
    write: false,
    capability: "modbus_only",
    writePersistence: "none",
    availabilityNote: "Read-only V3.9x SHI Input register 10207 (0/1). Returns 32767 (filtered) when cooling is not configured.",
    modbus: {
      type: "holding",
      register: 10207,
      shiRegister: 10207,
      shiType: "input",
      isUnsigned: true,
      configKey: "sync_modbus_shi_input_10207",
      protocolSupport: "shi_only"
    }
  },
  shi_cooling_mk1_flow_actual: {
    folder: "Modbus_SHI",
    name: {
      en: "SHI Cooling MK1 flow actual (Input 10140)",
      de: "SHI K\xFChlen MK1 Vorlauf Ist (Input 10140)"
    },
    role: "value.temperature",
    type: "number",
    unit: "\xB0C",
    factor: 10,
    write: false,
    capability: "modbus_only",
    writePersistence: "none",
    availabilityNote: "Read-only V3.9x SHI Input register 10140 (INT16, 0.1 \xB0C).",
    modbus: {
      type: "holding",
      register: 10140,
      shiRegister: 10140,
      shiType: "input",
      configKey: "sync_modbus_shi_input_10140",
      protocolSupport: "shi_only"
    }
  },
  shi_cooling_mk1_flow_target: {
    folder: "Modbus_SHI",
    name: {
      en: "SHI Cooling MK1 flow target (Input 10141)",
      de: "SHI K\xFChlen MK1 Vorlauf Soll (Input 10141)"
    },
    role: "value.temperature",
    type: "number",
    unit: "\xB0C",
    factor: 10,
    write: false,
    capability: "modbus_only",
    writePersistence: "none",
    availabilityNote: "Read-only V3.9x SHI Input register 10141 (INT16, 0.1 \xB0C).",
    modbus: {
      type: "holding",
      register: 10141,
      shiRegister: 10141,
      shiType: "input",
      configKey: "sync_modbus_shi_input_10141",
      protocolSupport: "shi_only"
    }
  },
  shi_cooling_mk1_flow_min: {
    folder: "Modbus_SHI",
    name: {
      en: "SHI Cooling MK1 flow minimum (Input 10142)",
      de: "SHI K\xFChlen MK1 Vorlauf Minimum (Input 10142)"
    },
    role: "value.temperature",
    type: "number",
    unit: "\xB0C",
    factor: 10,
    write: false,
    capability: "modbus_only",
    writePersistence: "none",
    availabilityNote: "Read-only V3.9x SHI Input register 10142 (INT16, 0.1 \xB0C).",
    modbus: {
      type: "holding",
      register: 10142,
      shiRegister: 10142,
      shiType: "input",
      configKey: "sync_modbus_shi_input_10142",
      protocolSupport: "shi_only"
    }
  },
  shi_cooling_mk1_flow_max: {
    folder: "Modbus_SHI",
    name: {
      en: "SHI Cooling MK1 flow maximum (Input 10143)",
      de: "SHI K\xFChlen MK1 Vorlauf Maximum (Input 10143)"
    },
    role: "value.temperature",
    type: "number",
    unit: "\xB0C",
    factor: 10,
    write: false,
    capability: "modbus_only",
    writePersistence: "none",
    availabilityNote: "Read-only V3.9x SHI Input register 10143 (INT16, 0.1 \xB0C).",
    modbus: {
      type: "holding",
      register: 10143,
      shiRegister: 10143,
      shiType: "input",
      configKey: "sync_modbus_shi_input_10143",
      protocolSupport: "shi_only"
    }
  },
  shi_cooling_energy_el: {
    folder: "Modbus_SHI",
    name: {
      en: "SHI Cooling electrical energy (Input 10316, INT32)",
      de: "SHI Elektrische Energie K\xFChlen (Input 10316, INT32)"
    },
    role: "value.energy.consumed",
    type: "number",
    unit: "kWh",
    factor: 10,
    write: false,
    capability: "modbus_only",
    writePersistence: "none",
    availabilityNote: "Read-only V3.9x SHI Input registers 10316..10317 (INT32 Big-Endian, 0.1 kWh). Sentinel 0x7FFFFFFF is filtered.",
    modbus: {
      type: "holding",
      register: 10316,
      shiRegister: 10316,
      shiType: "input",
      is32Bit: true,
      configKey: "sync_modbus_shi_input_10316",
      protocolSupport: "shi_only"
    }
  },
  shi_cooling_energy_thermal: {
    folder: "Modbus_SHI",
    name: {
      en: "SHI Cooling thermal energy (Input 10326, INT32)",
      de: "SHI Thermische Energie K\xFChlen (Input 10326, INT32)"
    },
    role: "value.energy",
    type: "number",
    unit: "kWh",
    factor: 10,
    write: false,
    capability: "modbus_only",
    writePersistence: "none",
    availabilityNote: "Read-only V3.9x SHI Input registers 10326..10327 (INT32 Big-Endian, 0.1 kWh). Sentinel 0x7FFFFFFF is filtered.",
    modbus: {
      type: "holding",
      register: 10326,
      shiRegister: 10326,
      shiType: "input",
      is32Bit: true,
      configKey: "sync_modbus_shi_input_10326",
      protocolSupport: "shi_only"
    }
  }
};
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  SETTINGS_MAPPING
});
//# sourceMappingURL=settings.js.map
