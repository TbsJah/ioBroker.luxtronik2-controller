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
    luxWriteId: "3",
    states: {
      en: { 0: "Automatic", 1: "Second heat gen.", 2: "Party", 3: "Holidays", 4: "Off" },
      de: { 0: "Automatik", 1: "Zweiter Erzeuger", 2: "Party", 3: "Urlaub", 4: "Aus" }
    },
    dataSource: "raw_parameter",
    // Hinweis: Im SHI entspricht 10050 (Heating block: 0=free, 1=blocked -> Ba_Hz==4)
    modbus: { type: "holding", register: 7, configKey: "sync_modbus_holding_7" }
  },
  warmwater_operation_mode: {
    folder: "Settings.01_OperatingMode",
    name: "Operating mode hot water",
    role: "level.mode.thermostat",
    type: "number",
    write: true,
    luxWriteId: "4",
    states: {
      en: { 0: "Automatic", 1: "Second heat gen.", 2: "Party", 3: "Holidays", 4: "Off" },
      de: { 0: "Automatik", 1: "Zweiter Erzeuger", 2: "Party", 3: "Urlaub", 4: "Aus" }
    },
    dataSource: "raw_parameter",
    modbus: { type: "holding", register: 8, configKey: "sync_modbus_holding_8" }
  },
  heating_curve_end_point: {
    folder: "Settings.02_Heating",
    name: { en: "Heating curve end point (Return)", de: "Heizen Endpunkt" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "11",
    factor: 10,
    dataSource: "raw_parameter",
    required: true,
    modbus: { type: "holding", register: 15, configKey: "sync_modbus_holding_15" }
  },
  heating_curve_parallel_offset: {
    folder: "Settings.02_Heating",
    name: { en: "Heating curve parallel offset", de: "Heizen Fusspunkt" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "12",
    factor: 10,
    dataSource: "raw_parameter",
    required: true,
    modbus: { type: "holding", register: 16, configKey: "sync_modbus_holding_16" }
  },
  deltaHeatingReduction: {
    folder: "Settings.02_Heating",
    name: { en: "Heating night reduction (Delta)", de: "Heizen Absenkung" },
    role: "level.temperature",
    type: "number",
    unit: "K",
    write: true,
    luxWriteId: "13",
    factor: 10,
    dataSource: "raw_parameter"
  },
  heating_temperature: {
    folder: "Settings.02_Heating",
    name: { en: "Heating target temp offset", de: "Heizen Parallelverschiebung" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "1",
    factor: 10,
    min: -20,
    max: 20,
    dataSource: "raw_parameter",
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
      // Bei Offset 0 K wieder auf Mode 0 (no influence) schalten!
      configKey: "sync_modbus_holding_23"
    }
  },
  returnTemperatureHysteresis: {
    folder: "Settings.02_Heating",
    name: { en: "Return temperature hysteresis", de: "Hysterese Heizen" },
    role: "level.temperature",
    type: "number",
    unit: "K",
    write: true,
    luxWriteId: "88",
    factor: 10,
    dataSource: "raw_parameter",
    required: true
  },
  thresholdHeatingLimit: {
    folder: "Settings.02_Heating",
    name: { en: "Heating limit temperature", de: "Heizgrenze Temperatur" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "700",
    factor: 10,
    dataSource: "raw_parameter"
  },
  heatingLimit: {
    folder: "Settings.02_Heating",
    name: { en: "Heating limit active", de: "Heizgrenze" },
    role: "switch",
    type: "boolean",
    write: true,
    luxWriteId: "699",
    dataSource: "raw_parameter"
  },
  Heizen_nach_Wasser: {
    folder: "Settings.02_Heating",
    name: { en: "Heating by water active", de: "Heizen nach Wasser" },
    role: "sensor.switch",
    type: "boolean",
    isVirtual: true,
    required: true
  },
  heating_control_mode: {
    folder: "Settings.02_Heating",
    name: { en: "Heating control mode", de: "Heizung Regelungsart (Einst. 103)" },
    role: "level",
    type: "number",
    write: true,
    luxWriteId: "103",
    // P0103_HEATING_CONTROL_CIRCUIT_MODE
    states: {
      en: { 0: "Heating curve", 1: "Fixed temperature", 2: "Analog In" },
      de: { 0: "Heizkurve", 1: "Feste Temperatur", 2: "Analog In" }
    },
    dataSource: "raw_parameter"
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
    modbus: {
      type: "holding",
      register: 2,
      shiRegister: 10001,
      // CSV: Heating: return setpoint (UINT16, 0.1 °C, 150..750)
      shiType: "holding",
      shiModeRegister: 1e4,
      // CSV: Heating: SHI mode (1 = setpoint)
      shiModeValue: 1,
      configKey: "sync_modbus_holding_2"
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
    luxWriteId: "33",
    // P0033
    states: {
      en: { 0: "None", 1: "RFV", 2: "RFV-K", 3: "RFV-DK", 4: "RBE", 5: "Smart" },
      de: { 0: "Keines", 1: "RFV", 2: "RFV-K", 3: "RFV-DK", 4: "RBE", 5: "Smart" }
    },
    dataSource: "raw_parameter"
  },
  room_temp_impact_factor: {
    folder: "Settings.02_Heating",
    name: { en: "Room temp impact factor", de: "Raumtemperatur Einflussfaktor" },
    role: "value",
    type: "number",
    write: true,
    luxWriteId: "980",
    dataSource: "raw_parameter"
    // P0980
  },
  heating_target_temp_room_thermostat: {
    folder: "Settings.02_Heating",
    name: { en: "Target temp room thermostat", de: "Zieltemperatur Raumthermostat" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "1148",
    factor: 10,
    dataSource: "raw_parameter",
    // NEU aus CSV: 10060 (RBE_Raumtemperatur_Soll, 0.1 °C, Parameter 1148)
    modbus: {
      type: "holding",
      register: 10060,
      shiRegister: 10060,
      shiType: "holding",
      configKey: "sync_modbus_holding_1"
    }
  },
  heating_max_flow_out_increase: {
    folder: "Settings.02_Heating",
    name: { en: "Max flow out increase", de: "Max. Vorlauf-\xDCberh\xF6hung" },
    role: "level.temperature",
    type: "number",
    unit: "K",
    write: true,
    luxWriteId: "89",
    factor: 10,
    dataSource: "raw_parameter"
    // P0089
  },
  // ==========================================
  // ZUSATZ: Urlaubsprogramme
  // ==========================================
  away_heating_startdate: {
    folder: "Settings.02_Heating.Holiday",
    name: { en: "Away heating start date", de: "Urlaub Heizung Startdatum" },
    role: "date",
    type: "string",
    write: true,
    luxWriteId: "731",
    dataSource: "raw_parameter"
    // P0731
  },
  away_heating_enddate: {
    folder: "Settings.02_Heating.Holiday",
    name: { en: "Away heating end date", de: "Urlaub Heizung Enddatum" },
    role: "date",
    type: "string",
    write: true,
    luxWriteId: "6",
    dataSource: "raw_parameter"
    // P0006
  },
  warmwater_temperature: {
    folder: "Settings.03_HotWater",
    name: "Hot water target (Deckung WP)",
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "2",
    factor: 10,
    dataSource: "raw_parameter",
    required: true,
    modbus: {
      type: "holding",
      register: 5,
      shiRegister: 10006,
      // CSV: DHW: setpoint (UINT16, 0.1 °C, 300..750)
      shiType: "holding",
      shiModeRegister: 10005,
      // CSV: DHW: SHI mode (1 = setpoint)
      shiModeValue: 1,
      configKey: "sync_modbus_holding_5"
    }
  },
  temperature_hot_water_target: {
    folder: "Settings.03_HotWater",
    name: "Hot water target (Wunschwert)",
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "105",
    factor: 10,
    dataSource: "raw_parameter",
    required: true,
    modbus: {
      type: "holding",
      register: 5,
      shiRegister: 10006,
      // CSV: DHW: setpoint (UINT16, 0.1 °C, 300..750)
      shiType: "holding",
      shiModeRegister: 10005,
      // CSV: DHW: SHI mode (1 = setpoint)
      shiModeValue: 1,
      configKey: "sync_modbus_holding_5"
    }
  },
  hotWaterTemperatureHysteresis: {
    folder: "Settings.03_HotWater",
    name: "Hot water hysteresis",
    role: "level.temperature",
    type: "number",
    unit: "K",
    write: true,
    luxWriteId: "74",
    factor: 10,
    dataSource: "raw_parameter",
    required: true
  },
  // ==========================================
  // ZUSATZ: Warmwasser (DHW)
  // ==========================================
  dhw_thermal_desinfection_target: {
    folder: "Settings.03_HotWater",
    name: { en: "Thermal desinfection target", de: "Zieltemperatur Therm. Desinfektion" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "47",
    factor: 10,
    dataSource: "raw_parameter"
    // P0047
  },
  dhw_charging_pump_active: {
    folder: "Settings.03_HotWater",
    name: { en: "DHW charging pump active", de: "Warmwasser-Ladepumpe aktiv" },
    role: "switch",
    type: "boolean",
    write: true,
    luxWriteId: "85",
    dataSource: "raw_parameter"
    // P0085
  },
  dhw_max_temperature: {
    folder: "Settings.03_HotWater",
    name: { en: "Max DHW temperature", de: "Maximale Warmwassertemperatur" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "973",
    factor: 10,
    dataSource: "raw_parameter"
    // P0973
  },
  dhw_frequency_control: {
    folder: "Settings.03_HotWater",
    name: { en: "DHW frequency control", de: "Frequenzregelung Warmwasser" },
    role: "value",
    type: "number",
    unit: "Hz",
    write: true,
    luxWriteId: "1045",
    dataSource: "raw_parameter"
    // P1045
  },
  extra_dhw_target_temperature: {
    folder: "Settings.03_HotWater",
    name: { en: "Extra DHW target temperature", de: "Extra Warmwasser Zieltemperatur" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "1146",
    factor: 10,
    dataSource: "raw_parameter"
    // P1146
  },
  extra_dhw_duration: {
    folder: "Settings.03_HotWater",
    name: { en: "Extra DHW duration", de: "Extra Warmwasser Dauer" },
    role: "level.timer",
    type: "number",
    unit: "min",
    write: true,
    luxWriteId: "1147",
    dataSource: "raw_parameter"
    // P1147
  },
  away_dhw_startdate: {
    folder: "Settings.03_HotWater.Holiday",
    name: { en: "Away DHW start date", de: "Urlaub Warmwasser Startdatum" },
    role: "date",
    type: "string",
    write: true,
    luxWriteId: "732",
    dataSource: "raw_parameter"
    // P0732
  },
  away_dhw_enddate: {
    folder: "Settings.03_HotWater.Holiday",
    name: { en: "Away DHW end date", de: "Urlaub Warmwasser Enddatum" },
    role: "date",
    type: "string",
    write: true,
    luxWriteId: "7",
    dataSource: "raw_parameter"
    // P0007
  },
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
    required: true,
    min: 0,
    max: 10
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
    required: true,
    min: 0,
    max: 10
  },
  heating_max_circ_pump_speed: {
    folder: "Settings.04_HUP",
    name: { en: "Max HUP speed", de: "Max. Drehzahl HUP" },
    role: "level",
    type: "number",
    unit: "%",
    write: true,
    luxWriteId: "1032",
    dataSource: "raw_parameter"
    // P1032
  },
  pump_heat_control: {
    folder: "Settings.04_HUP",
    name: { en: "Pump heat control", de: "Pumpenregelung Heizung" },
    role: "value",
    type: "number",
    write: true,
    luxWriteId: "1033",
    dataSource: "raw_parameter"
    // P1033
  },
  runDeaerate: {
    folder: "Settings.05_ZIP",
    name: "Start deaeration program",
    role: "switch",
    type: "boolean",
    write: true,
    luxWriteId: "158",
    dataSource: "raw_parameter",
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
    required: true
  },
  hotWaterCircPumpOnTime: {
    folder: "Settings.05_ZIP",
    name: "Runtime ZIP active",
    role: "level.timer",
    type: "number",
    unit: "min",
    write: true,
    luxWriteId: "697",
    dataSource: "raw_parameter",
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
    luxWriteId: "698",
    dataSource: "raw_parameter",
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
    isVirtual: true,
    def: 120,
    required: true,
    visiIndex: 59
  },
  Pumpenoptimierung: {
    folder: "Settings.06_SystemSettings",
    name: "Pump optimization",
    role: "switch",
    type: "boolean",
    write: true,
    luxWriteId: "49",
    dataSource: "raw_parameter"
  },
  Pumpen_Nachlauf: {
    folder: "Settings.06_SystemSettings",
    name: "Pump run-on time",
    role: "level.timer",
    type: "number",
    unit: "min",
    write: true,
    luxWriteId: "864",
    dataSource: "raw_parameter"
  },
  temperature_supply_limit: {
    folder: "Settings.06_SystemSettings",
    name: "Supply temperature maximum",
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "149",
    factor: 10,
    dataSource: "raw_parameter",
    required: true
  },
  temperature_return_limit: {
    folder: "Settings.06_SystemSettings",
    name: "Return temp target minimum",
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "87",
    factor: 10,
    dataSource: "raw_parameter",
    required: true
  },
  temperature_outdoor_max: {
    folder: "Settings.06_SystemSettings",
    name: "Outside temperature maximum",
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "91",
    factor: 10,
    dataSource: "raw_parameter",
    required: true
  },
  temperature_outdoor_min: {
    folder: "Settings.06_SystemSettings",
    name: "Outside temperature minimum",
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "92",
    factor: 10,
    dataSource: "raw_parameter",
    required: true
  },
  temperature_ZWE_possible: {
    folder: "Settings.06_SystemSettings",
    name: "Release second heat generator",
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "90",
    factor: 10,
    dataSource: "raw_parameter",
    visiIndex: 61
  },
  temperature_hot_water_limit: {
    folder: "Settings.06_SystemSettings",
    name: "Max. hot water temperature",
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "47",
    factor: 10,
    dataSource: "raw_parameter"
  },
  thresholdTemperatureSetBack: {
    folder: "Settings.06_SystemSettings",
    name: "Reduction until outside temp",
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "111",
    factor: 10,
    dataSource: "raw_parameter"
  },
  returnTemperatureTargetMin: {
    folder: "Settings.06_SystemSettings",
    name: "Min. return target temp",
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "979",
    factor: 10,
    dataSource: "raw_parameter"
  },
  efficiency_pump_active: {
    folder: "Settings.06_SystemSettings",
    name: { en: "Efficiency pump active", de: "Effizienzpumpe aktiv" },
    role: "switch",
    type: "boolean",
    write: true,
    luxWriteId: "869",
    dataSource: "raw_parameter"
  },
  // ==========================================
  // ZUSATZ: System, Entlüftung & Limits
  // ==========================================
  heat_source_input_temp_min: {
    folder: "Settings.06_SystemSettings",
    name: { en: "Min heat source inlet temp", de: "Min. W\xE4rmequellen-Eintrittstemp." },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "93",
    factor: 10,
    dataSource: "raw_parameter"
    // P0093
  },
  flow_in_temp_max_allowed: {
    folder: "Settings.06_SystemSettings",
    name: { en: "Max allowed flow temp", de: "Max. erlaubte Vorlauftemperatur" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "149",
    factor: 10,
    dataSource: "raw_parameter"
    // P0149
  },
  release_time_second_heat_generator: {
    folder: "Settings.06_SystemSettings",
    name: { en: "Release time ZWE", de: "Freigabezeit ZWE" },
    role: "level.timer",
    type: "number",
    unit: "min",
    write: true,
    luxWriteId: "992",
    dataSource: "raw_parameter"
    // P0992
  },
  power_limit_switch: {
    folder: "Settings.06_SystemSettings",
    name: { en: "Electrical power limit switch", de: "Elektr. Leistungsbegrenzung aktiv" },
    role: "switch",
    type: "boolean",
    write: true,
    luxWriteId: "1158",
    dataSource: "raw_parameter"
    // P1158
  },
  power_limit_value: {
    folder: "Settings.06_SystemSettings",
    name: { en: "Electrical power limit value", de: "Elektr. Leistungsbegrenzung" },
    role: "value",
    type: "number",
    unit: "A",
    write: true,
    luxWriteId: "1159",
    dataSource: "raw_parameter"
    // P1159
  },
  thermal_power_limit_switch: {
    folder: "Settings.06_SystemSettings",
    name: { en: "Thermal power limit switch", de: "Therm. Leistungsbegrenzung aktiv" },
    role: "switch",
    type: "boolean",
    write: true,
    luxWriteId: "1175",
    dataSource: "raw_parameter"
    // P1175
  },
  thermal_power_limit_heating: {
    folder: "Settings.06_SystemSettings",
    name: { en: "Thermal power limit heating", de: "Therm. Leistungsbegr. Heizung" },
    role: "value.power",
    type: "number",
    unit: "kW",
    write: true,
    luxWriteId: "1176",
    factor: 10,
    dataSource: "raw_parameter"
    // P1176
  },
  thermal_power_limit_water: {
    folder: "Settings.06_SystemSettings",
    name: { en: "Thermal power limit water", de: "Therm. Leistungsbegr. Warmwasser" },
    role: "value.power",
    type: "number",
    unit: "kW",
    write: true,
    luxWriteId: "1177",
    factor: 10,
    dataSource: "raw_parameter"
    // P1177
  },
  thermal_power_limit_cooling: {
    folder: "Settings.06_SystemSettings",
    name: { en: "Thermal power limit cooling", de: "Therm. Leistungsbegr. K\xFChlung" },
    role: "value.power",
    type: "number",
    unit: "kW",
    write: true,
    luxWriteId: "1179",
    factor: 10,
    dataSource: "raw_parameter",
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
    dataSource: "raw_parameter"
    // P1010
  },
  remote_maintenance: {
    folder: "Settings.06_SystemSettings",
    name: { en: "Remote maintenance active", de: "Fernwartung" },
    role: "switch",
    type: "boolean",
    write: true,
    luxWriteId: "860",
    dataSource: "raw_parameter"
    // P0860
  },
  last_defrost_timestamp: {
    folder: "Information.12_SystemInfo",
    name: { en: "Last defrost timestamp", de: "Zeitstempel letztes Abtauen" },
    role: "date",
    type: "string",
    luxWriteId: "1119",
    dataSource: "raw_parameter"
    // P1119
  },
  // Entlüftung (Venting)
  venting_time_hours: {
    folder: "Settings.06_SystemSettings.Venting",
    name: { en: "Venting time", de: "Entl\xFCftungsdauer" },
    role: "level.timer",
    type: "number",
    unit: "h",
    write: true,
    luxWriteId: "155",
    dataSource: "raw_parameter"
    // P0155
  },
  venting_hup_active: {
    folder: "Settings.06_SystemSettings.Venting",
    name: { en: "Venting HUP active", de: "Entl\xFCftung HUP aktiv" },
    role: "switch",
    type: "boolean",
    write: true,
    luxWriteId: "678",
    dataSource: "raw_parameter"
    // P0678
  },
  venting_zup_active: {
    folder: "Settings.06_SystemSettings.Venting",
    name: { en: "Venting ZUP active", de: "Entl\xFCftung ZUP aktiv" },
    role: "switch",
    type: "boolean",
    write: true,
    luxWriteId: "679",
    dataSource: "raw_parameter"
    // P0679
  },
  // ==========================================
  // NACHTRAG: Photovoltaik Modus (P0119)
  // ==========================================
  pv_mode: {
    folder: "Settings.06_SystemSettings",
    name: { en: "PV operation mode", de: "PV Betriebsart" },
    role: "level",
    type: "number",
    write: true,
    luxWriteId: "119",
    states: {
      en: { 0: "Automatic", 1: "PV_Off", 2: "Pool_Off", 3: "Pool_Party", 4: "Pool_Holidays" },
      de: { 0: "Automatik", 1: "PV Aus", 2: "Schwimmbad Aus", 3: "Schwimmbad Party", 4: "Schwimmbad Urlaub" }
    },
    dataSource: "raw_parameter"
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
    luxWriteId: "14",
    factor: 10,
    dataSource: "raw_parameter",
    visiIndex: 7
  },
  heating_curve_circuit1_parallel_shift_temperature: {
    folder: "Settings.08_MixingCircuits.MK1",
    name: { en: "Heating curve MK1 parallel shift", de: "Heizkurve MK1 Verschiebung" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "15",
    factor: 10,
    dataSource: "raw_parameter",
    visiIndex: 7
  },
  heating_curve_circuit2_end_temperature: {
    folder: "Settings.08_MixingCircuits.MK2",
    name: { en: "Heating curve MK2 end temp", de: "Heizkurve MK2 Endpunkt" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "141",
    factor: 10,
    dataSource: "raw_parameter",
    visiIndex: 8
  },
  heating_curve_circuit2_parallel_shift_temperature: {
    folder: "Settings.08_MixingCircuits.MK2",
    name: { en: "Heating curve MK2 parallel shift", de: "Heizkurve MK2 Verschiebung" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "142",
    factor: 10,
    dataSource: "raw_parameter",
    visiIndex: 8
  },
  heating_curve_circuit3_end_temperature: {
    folder: "Settings.08_MixingCircuits.MK3",
    name: { en: "Heating curve MK3 end temp", de: "Heizkurve MK3 Endpunkt" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "774",
    factor: 10,
    dataSource: "raw_parameter",
    visiIndex: 211
  },
  heating_curve_circuit3_parallel_shift_temperature: {
    folder: "Settings.08_MixingCircuits.MK3",
    name: { en: "Heating curve MK3 parallel shift", de: "Heizkurve MK3 Verschiebung" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "775",
    factor: 10,
    dataSource: "raw_parameter",
    visiIndex: 211
  },
  // ==========================================
  // ZUSATZ: Mischkreis-Typen (Settings)
  // ==========================================
  mixing_circuit1_type: {
    folder: "Settings.08_MixingCircuits.MK1",
    name: { en: "Mixing circuit 1 type", de: "Mischkreis 1 Typ" },
    role: "level",
    type: "number",
    write: true,
    luxWriteId: "42",
    dataSource: "raw_parameter",
    visiIndex: 7
    // P0042
  },
  mode_heating_mk1: {
    folder: "Settings.08_MixingCircuits.MK1",
    name: { en: "Operating mode MK1", de: "Betriebsart Heizung MK1" },
    role: "level",
    type: "number",
    write: true,
    luxWriteId: "695",
    dataSource: "raw_parameter",
    visiIndex: 7
    // P0695
  },
  mixing_circuit2_type: {
    folder: "Settings.08_MixingCircuits.MK2",
    name: { en: "Mixing circuit 2 type", de: "Mischkreis 2 Typ" },
    role: "level",
    type: "number",
    write: true,
    luxWriteId: "130",
    dataSource: "raw_parameter",
    visiIndex: 8
    // P0130
  },
  mode_heating_mk2: {
    folder: "Settings.08_MixingCircuits.MK2",
    name: { en: "Operating mode MK2", de: "Betriebsart Heizung MK2" },
    role: "level",
    type: "number",
    write: true,
    luxWriteId: "696",
    dataSource: "raw_parameter",
    visiIndex: 8
    // P0696
  },
  mixing_circuit3_type: {
    folder: "Settings.08_MixingCircuits.MK3",
    name: { en: "Mixing circuit 3 type", de: "Mischkreis 3 Typ" },
    role: "level",
    type: "number",
    write: true,
    luxWriteId: "780",
    dataSource: "raw_parameter",
    visiIndex: 211
    // P0780
  },
  mode_heating_mk3: {
    folder: "Settings.08_MixingCircuits.MK3",
    name: { en: "Operating mode MK3", de: "Betriebsart Heizung MK3" },
    role: "level",
    type: "number",
    write: true,
    luxWriteId: "779",
    dataSource: "raw_parameter",
    visiIndex: 211
    // P0779
  },
  // ==========================================
  // NACHTRAG: Heizkurven Nachtabsenkung MK1-3
  // ==========================================
  heating_curve_circuit1_night_temperature: {
    folder: "Settings.08_MixingCircuits.MK1",
    name: { en: "Heating curve MK1 night temp", de: "Heizkurve MK1 Nachtabsenkung" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "16",
    factor: 10,
    dataSource: "raw_parameter",
    visiIndex: 7
  },
  heating_curve_circuit2_night_temperature: {
    folder: "Settings.08_MixingCircuits.MK2",
    name: { en: "Heating curve MK2 night temp", de: "Heizkurve MK2 Nachtabsenkung" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "143",
    factor: 10,
    dataSource: "raw_parameter",
    visiIndex: 8
  },
  heating_curve_circuit3_night_temperature: {
    folder: "Settings.08_MixingCircuits.MK3",
    name: { en: "Heating curve MK3 night temp", de: "Heizkurve MK3 Nachtabsenkung" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "776",
    factor: 10,
    dataSource: "raw_parameter",
    visiIndex: 211
  },
  // ==========================================
  // Settings 09_Ventilation, 10_Solar & 11_SmartGrid
  // ==========================================
  ventilation_mode: {
    folder: "Settings.09_Ventilation",
    name: { en: "Ventilation operation mode", de: "L\xFCftung Betriebsart" },
    role: "level",
    type: "number",
    write: true,
    luxWriteId: "894",
    states: {
      en: { 0: "Automatic", 1: "Party", 2: "Holidays", 3: "Off" },
      de: { 0: "Automatik", 1: "Party", 2: "Urlaub", 3: "Aus" }
    },
    dataSource: "raw_parameter"
  },
  // ==========================================
  // NACHTRAG: Lüftungs-Stufen (DIN 1946-6)
  // ==========================================
  ventilation_stage_humidity_protection: {
    folder: "Settings.09_Ventilation",
    name: { en: "Ventilation humidity protection", de: "L\xFCftungsstufe Feuchteschutz" },
    role: "level",
    type: "number",
    write: false,
    luxWriteId: "960",
    dataSource: "raw_parameter"
  },
  ventilation_stage_reduced: {
    folder: "Settings.09_Ventilation",
    name: { en: "Ventilation reduced", de: "L\xFCftungsstufe Reduziert" },
    role: "level",
    type: "number",
    write: false,
    luxWriteId: "961",
    dataSource: "raw_parameter"
  },
  ventilation_stage_nominal: {
    folder: "Settings.09_Ventilation",
    name: { en: "Ventilation nominal", de: "L\xFCftungsstufe Nennl\xFCftung" },
    role: "level",
    type: "number",
    write: false,
    luxWriteId: "962",
    dataSource: "raw_parameter"
  },
  ventilation_stage_intensive: {
    folder: "Settings.09_Ventilation",
    name: { en: "Ventilation intensive", de: "L\xFCftungsstufe Intensiv" },
    role: "level",
    type: "number",
    write: false,
    luxWriteId: "963",
    dataSource: "raw_parameter"
  },
  solar_mode: {
    folder: "Settings.10_Solar",
    name: { en: "Solar operation mode", de: "Solar Betriebsart" },
    role: "level",
    type: "number",
    write: true,
    luxWriteId: "881",
    states: {
      en: { 0: "Automatic", 1: "Off", 2: "Party", 3: "Holidays" },
      de: { 0: "Automatik", 1: "Aus", 2: "Party", 3: "Urlaub" }
    },
    dataSource: "raw_parameter",
    visiIndex: 250
  },
  // ==========================================
  // NACHTRAG: Solar Details (P122, P123, P124, P883)
  // ==========================================
  solar_pump_on_difference_temperature: {
    folder: "Settings.10_Solar",
    name: { en: "Solar pump ON diff", de: "Solarpumpe EIN Differenz" },
    role: "level.temperature",
    type: "number",
    unit: "K",
    write: true,
    luxWriteId: "122",
    factor: 10,
    dataSource: "raw_parameter",
    visiIndex: 250
  },
  solar_pump_off_difference_temperature: {
    folder: "Settings.10_Solar",
    name: { en: "Solar pump OFF diff", de: "Solarpumpe AUS Differenz" },
    role: "level.temperature",
    type: "number",
    unit: "K",
    write: true,
    luxWriteId: "123",
    factor: 10,
    dataSource: "raw_parameter",
    visiIndex: 250
  },
  solar_pump_off_max_difference_temperature_boiler: {
    folder: "Settings.10_Solar",
    name: { en: "Solar max diff boiler", de: "Solar Max. Differenz Speicher" },
    role: "level.temperature",
    type: "number",
    unit: "K",
    write: true,
    luxWriteId: "124",
    factor: 10,
    dataSource: "raw_parameter",
    visiIndex: 250
  },
  solar_pump_max_temperature_collector: {
    folder: "Settings.10_Solar",
    name: { en: "Solar max temp collector", de: "Solar Max. Kollektortemperatur" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "883",
    factor: 10,
    dataSource: "raw_parameter",
    visiIndex: 250
  },
  smart_grid_switch: {
    folder: "Settings.11_SmartGrid",
    name: "Smart Grid Mode",
    role: "level",
    type: "number",
    write: true,
    luxWriteId: "1030",
    states: {
      en: { 0: "Off", 1: "Plus/Minus", 2: "SG 1.0", 3: "SG 1.1" },
      de: { 0: "Aus", 1: "Plus/Minus", 2: "SG 1.0", 3: "SG 1.1" }
    },
    dataSource: "raw_parameter"
  },
  smart_grid_heating_reduction: {
    folder: "Settings.11_SmartGrid",
    name: { en: "Smart Grid Heating Reduction", de: "Smart Grid Heizung Absenkung" },
    role: "level.temperature",
    type: "number",
    unit: "K",
    write: true,
    luxWriteId: "1120",
    factor: 10,
    dataSource: "raw_parameter"
  },
  smart_grid_heating_increase: {
    folder: "Settings.11_SmartGrid",
    name: { en: "Smart Grid Heating Increase", de: "Smart Grid Heizung Anhebung" },
    role: "level.temperature",
    type: "number",
    unit: "K",
    write: true,
    luxWriteId: "1121",
    factor: 10,
    dataSource: "raw_parameter"
  },
  smart_grid_dhw_increase: {
    folder: "Settings.11_SmartGrid",
    name: { en: "Smart Grid DHW Increase", de: "Smart Grid Warmwasser Anhebung" },
    role: "level.temperature",
    type: "number",
    unit: "K",
    write: true,
    luxWriteId: "1122",
    factor: 10,
    dataSource: "raw_parameter"
  },
  // ==========================================
  // NACHTRAG: Kühlung MK Zieltemperaturen
  // ==========================================
  cooling_target_temperature_mk1: {
    folder: "Settings.12_Cooling",
    name: { en: "Cooling target temp MK1", de: "K\xFChlung Solltemperatur MK1" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "132",
    factor: 10,
    dataSource: "raw_parameter",
    visiIndex: 5
  },
  cooling_target_temperature_mk2: {
    folder: "Settings.12_Cooling",
    name: { en: "Cooling target temp MK2", de: "K\xFChlung Solltemperatur MK2" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "133",
    factor: 10,
    dataSource: "raw_parameter",
    visiIndex: 8
  },
  cooling_target_temperature_mk3: {
    folder: "Settings.12_Cooling",
    name: { en: "Cooling target temp MK3", de: "K\xFChlung Solltemperatur MK3" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "966",
    factor: 10,
    dataSource: "raw_parameter",
    visiIndex: 211
  },
  cooling_min_flow_out_temperature: {
    folder: "Settings.12_Cooling",
    name: { en: "Cooling min flow temp", de: "K\xFChlung min. Vorlauftemperatur" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "993",
    factor: 10,
    dataSource: "raw_parameter",
    visiIndex: 5
  },
  cooling_release_temperature: {
    folder: "Settings.12_Cooling",
    name: { en: "Cooling release temperature", de: "K\xFChlung Freigabetemperatur" },
    role: "level.temperature",
    type: "number",
    unit: "\xB0C",
    write: true,
    luxWriteId: "110",
    factor: 10,
    dataSource: "raw_parameter",
    visiIndex: 5
  },
  cooling_start_after_hours: {
    folder: "Settings.12_Cooling",
    name: { en: "Cooling start after hours", de: "K\xFChlung Start nach Stunden" },
    role: "level.timer",
    type: "number",
    unit: "h",
    write: true,
    luxWriteId: "850",
    factor: 10,
    dataSource: "raw_parameter",
    visiIndex: 5
  },
  cooling_stop_after_hours: {
    folder: "Settings.12_Cooling",
    name: { en: "Cooling stop after hours", de: "K\xFChlung Stop nach Stunden" },
    role: "level.timer",
    type: "number",
    unit: "h",
    write: true,
    luxWriteId: "851",
    factor: 10,
    dataSource: "raw_parameter",
    visiIndex: 5
  }
};
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  SETTINGS_MAPPING
});
//# sourceMappingURL=settings.js.map
