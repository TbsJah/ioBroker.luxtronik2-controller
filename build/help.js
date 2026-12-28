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
var help_exports = {};
__export(help_exports, {
  ADAPTER_COMMANDS: () => ADAPTER_COMMANDS,
  ADAPTER_COMMAND_SPECS: () => ADAPTER_COMMAND_SPECS,
  ADAPTER_HELP: () => ADAPTER_HELP,
  getAdapterCommandSpecs: () => getAdapterCommandSpecs,
  getAdapterHelpResponse: () => getAdapterHelpResponse
});
module.exports = __toCommonJS(help_exports);
const ADAPTER_COMMAND_SPECS = [
  {
    command: "help",
    write: false,
    params: "none",
    returns: "{ help: string, commands: Array<{ command: string, write: boolean }> }",
    sideEffects: "None (purely read-only metadata response).",
    modeConstraints: "Available in all operating modes (readonly, simulation, native, modbus)."
  },
  {
    command: "getStateUsages",
    write: false,
    params: "optional StateUsagesRequest object ({ ids?: string[], lang?: string })",
    returns: "StateUsagesAnswer ({ version: 1, usages: StateUsage[], error?: string }) listing user-configured foreign datapoints",
    sideEffects: "None (purely read-only introspection of adapter configuration).",
    modeConstraints: "Available in all operating modes (readonly, simulation, native, modbus)."
  },
  {
    command: "validateConfig",
    write: false,
    params: "optional partial adapter native config object (uses active config if omitted)",
    returns: "{ result: string } on ok or { error: string } with summary of errors, warnings, findings, channel capabilities, and routing estimate (also cached as structured report in config_validation_json)",
    sideEffects: "Read-only against heat pump hardware; optionally updates diagnostic state config_validation_json.",
    modeConstraints: "Available in all operating modes; evaluates effective channel routing for the selected mode."
  },
  {
    command: "getHeatCurve",
    write: false,
    params: "{ fusspunkt?: number, endpunkt?: number } (base/end point in \xB0C, defaults 21.7 / 23.0; comma decimals supported)",
    returns: "string (data:image/svg+xml;base64,... SVG preview of the heating curve)",
    sideEffects: "None (purely read-only SVG calculation).",
    modeConstraints: "Available in all operating modes."
  },
  {
    command: "getPvPreview",
    write: false,
    params: "optional PV config overrides ({ pv_active?, pv_feed_in_dp?, pv_threshold_start?, pv_threshold_stop?, ... })",
    returns: "string (data:image/svg+xml;base64,... live PV surplus balance SVG with sensor quality/freshness status)",
    sideEffects: "None (purely read-only sensor preview; never writes to heat pump).",
    modeConstraints: "Available in all operating modes."
  },
  {
    command: "testTelegram",
    write: true,
    params: "none",
    returns: "{ result: string } or { error: string } with per-channel delivery status (ok / error)",
    sideEffects: "Dispatches an external test message via configured Telegram instance and/or ioBroker Notification Center.",
    modeConstraints: "Available in all operating modes; requires configured Telegram instance or Notification Center."
  },
  {
    command: "runDtaBackup",
    write: true,
    params: "none",
    returns: "{ result: string } or { error: string } (backup status also published to dta_backup_status_json)",
    sideEffects: "Downloads DTA file from heat pump HTTP webserver (/NewProc -> /procdta -> /proclog), writes it to 0_userdata.0/luxtronik_backups, and applies configured retention deletions.",
    modeConstraints: "Available in all operating modes (HTTP read from heat pump + local ioBroker file write)."
  },
  {
    command: "getHistoryInstancesWithBuckets",
    write: false,
    params: "none",
    returns: "Array<{ label: string, value: string }> listing installed History/InfluxDB/SQL instances including bucket names",
    sideEffects: "None (purely read-only introspection of installed history adapter instances).",
    modeConstraints: "Available in all operating modes (readonly, simulation, native, modbus)."
  },
  {
    command: "configureWidgetHistory",
    write: true,
    params: "ConfigureWidgetHistoryPayload ({ widgetGroup?, targetInstance?, mode?, includeSolarSensors?, includeReturnExt?, keepForeignExisting? })",
    returns: "{ result: string, details: object } on ok or { error: string, details?: object }",
    sideEffects: "Modifies common.custom history/InfluxDB/SQL logging configuration on widget-related ioBroker datapoint objects.",
    modeConstraints: "Available in all operating modes (updates ioBroker object metadata only; never writes to heat pump hardware)."
  }
];
function formatCommandSpecsForHelp(specs) {
  return specs.map((spec) => {
    const modeLabel = spec.write ? "write" : "read-only";
    return [
      `- ${spec.command} (${modeLabel})`,
      `  Params: ${spec.params}`,
      `  Returns: ${spec.returns}`,
      `  Side effects: ${spec.sideEffects}`,
      `  Operating mode: ${spec.modeConstraints}`
    ].join("\n");
  }).join("\n");
}
const ADAPTER_COMMANDS = ADAPTER_COMMAND_SPECS.map(({ command, write }) => ({
  command,
  write
}));
const ADAPTER_HELP = `ioBroker.luxtronik2-controller \u2014 Local control, monitoring & optimization for Luxtronik 2.x/3.x heat pumps (Native TCP 8889 & optional Modbus TCP Hybrid).

sendTo commands:
${formatCommandSpecsForHelp(ADAPTER_COMMAND_SPECS)}

Hardware-affecting action states (write true with ack=false; blocked in readonly, logged only in simulation):
- Actions.Zwangswarmwasser \u2014 trigger one-time hot water heating (requires valid, fresh DHW actual sensor)
- Actions.Zwangsheizen \u2014 trigger forced heating boost (requires valid operating state and return sensors)
- Actions.Activate_Zip \u2014 start/stop hot water circulation pump (ZIP via relay, Modbus Coil 7, or controller)
- Actions.Setze_Vorgabewerte \u2014 reset PV boost and restore configured idle defaults
- Actions.error_reset \u2014 reset heat pump fault (STRICTLY Modbus-only via supported Coil 6; never uses native TCP fallback)

Read-only / diagnostic action states (no heat pump setpoint or relay changes):
- Actions.Dump_Raw_To_Log \u2014 dump RAW 3003/3004/3005 & Modbus diagnostics to ioBroker log
- Information.12_SystemInfo.check_firmware \u2014 check online for Luxtronik firmware updates (no installation)

Key read-only telemetry, quality & diagnostic states:
- Information.01_Temperatures (supply, return, target, outside, DHW)
- Information.08_OperatingState (WP_BZ_akt, adapter_override_state, decision_log_json)
- Information.12_SystemInfo (dta_backup_status_json, config_validation_json)
- Information.16_Efficiency (COP/EER today/7d/month/year; Live.live_quality_json, Live.lifetime_jaz, Live.lifetime_jaz_since, Live.lifetime_cooling_eer; Costs.cost_summary_json)
- Information.17_PV_Surplus (pv_boost_active, pv_status_json)
- Information.18_HeatingCircuits (circuits_summary_json \u2014 includes sensor quality, heuristic methodology & snapshot coverage)`;
function getAdapterCommandSpecs() {
  return ADAPTER_COMMAND_SPECS.map((entry) => ({ ...entry }));
}
function getAdapterHelpResponse() {
  return {
    help: ADAPTER_HELP,
    commands: ADAPTER_COMMANDS.map((entry) => ({ ...entry }))
  };
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  ADAPTER_COMMANDS,
  ADAPTER_COMMAND_SPECS,
  ADAPTER_HELP,
  getAdapterCommandSpecs,
  getAdapterHelpResponse
});
//# sourceMappingURL=help.js.map
