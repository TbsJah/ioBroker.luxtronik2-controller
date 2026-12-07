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
  ADAPTER_HELP: () => ADAPTER_HELP,
  getAdapterHelpResponse: () => getAdapterHelpResponse
});
module.exports = __toCommonJS(help_exports);
const ADAPTER_COMMANDS = [
  { command: "help", write: false },
  { command: "testTelegram", write: true },
  { command: "getHeatCurve", write: false },
  { command: "validateConfig", write: false },
  { command: "getPvPreview", write: false }
];
const ADAPTER_HELP = `ioBroker.luxtronik2-controller \u2014 Local control, monitoring & optimization for Luxtronik 2.x/3.x heat pumps (Native TCP 8889 & optional Modbus TCP Hybrid).

sendTo commands:
- help (write: false)
  Params: none
  Returns: { help: string, commands: Array<{ command: string, write: boolean }> }
- validateConfig (write: false)
  Params: optional partial adapter native config object (uses active config if omitted)
  Returns: { result: string } on success or { error: string } on validation issues
- getHeatCurve (write: false)
  Params: { fusspunkt?: number, endpunkt?: number } (base/end point in \xB0C, defaults 21.7 / 23.0)
  Returns: string (data:image/svg+xml;base64,... SVG preview of the heating curve)
- getPvPreview (write: false)
  Params: optional PV config overrides ({ pv_active?, pv_feed_in_dp?, pv_threshold_start?, pv_threshold_stop?, ... })
  Returns: string (data:image/svg+xml;base64,... live PV surplus balance SVG)
- testTelegram (write: true)
  Params: none
  Returns: { result: string } or { error: string } \u2014 dispatches a test alert via configured Telegram and/or ioBroker Notification Center

Key action states (write true with ack=false to trigger):
- Actions.Zwangswarmwasser \u2014 trigger one-time hot water heating
- Actions.Zwangsheizen \u2014 trigger forced heating boost
- Actions.Activate_Zip \u2014 start/stop hot water circulation pump (ZIP)
- Actions.Setze_Vorgabewerte \u2014 reset PV boost and restore idle defaults
- Actions.Dump_Raw_To_Log \u2014 dump RAW 3003/3004/3005 & Modbus diagnostics to log
- Information.12_SystemInfo.check_firmware \u2014 check for Luxtronik firmware updates

Key read-only telemetry folders:
- Information.01_Temperatures (supply, return, target, outside, DHW)
- Information.08_OperatingState (WP_BZ_akt, adapter_override_state, decision_log_json)
- Information.16_Efficiency (COP/EER today/7d/month/year & Costs.cost_summary_json)
- Information.17_PV_Surplus (pv_boost_active, pv_status_json)
- Information.18_HeatingCircuits (circuits_summary_json)`;
function getAdapterHelpResponse() {
  return {
    help: ADAPTER_HELP,
    commands: ADAPTER_COMMANDS.map((entry) => ({ ...entry }))
  };
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  ADAPTER_COMMANDS,
  ADAPTER_HELP,
  getAdapterHelpResponse
});
//# sourceMappingURL=help.js.map
