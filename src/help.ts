/**
 * Metadaten für einen unterstützten `sendTo`-Befehl (ioBroker MCP / KI-Agenten-Standard).
 */
export interface AdapterCommandInfo {
	/** Name des `sendTo`-Befehls */
	command: string;
	/** Gibt an, ob der Befehl schreibende/auslösende Seiteneffekte hat */
	write: boolean;
}

/**
 * Antwortformat für `sendTo('<instance>', 'help', {})`.
 */
export interface AdapterHelpResponse {
	/** Menschen- und LLM-lesbare Beschreibung des Adapters, seiner Befehle und wichtigsten States */
	help: string;
	/** Maschinenlesbare Liste aller unterstützten `sendTo`-Befehle */
	commands: AdapterCommandInfo[];
}

/**
 * Liste aller unterstützten `sendTo`-Befehle des Adapters.
 */
export const ADAPTER_COMMANDS: ReadonlyArray<AdapterCommandInfo> = [
	{ command: 'help', write: false },
	{ command: 'testTelegram', write: true },
	{ command: 'getHeatCurve', write: false },
	{ command: 'validateConfig', write: false },
	{ command: 'getPvPreview', write: false },
];

/**
 * Strukturierter Hilfetext für ioBroker MCP-Server und KI-Agenten.
 */
export const ADAPTER_HELP = `ioBroker.luxtronik2-controller — Local control, monitoring & optimization for Luxtronik 2.x/3.x heat pumps (Native TCP 8889 & optional Modbus TCP Hybrid).

sendTo commands:
- help (write: false)
  Params: none
  Returns: { help: string, commands: Array<{ command: string, write: boolean }> }
- validateConfig (write: false)
  Params: optional partial adapter native config object (uses active config if omitted)
  Returns: { result: string } on success or { error: string } on validation issues
- getHeatCurve (write: false)
  Params: { fusspunkt?: number, endpunkt?: number } (base/end point in °C, defaults 21.7 / 23.0)
  Returns: string (data:image/svg+xml;base64,... SVG preview of the heating curve)
- getPvPreview (write: false)
  Params: optional PV config overrides ({ pv_active?, pv_feed_in_dp?, pv_threshold_start?, pv_threshold_stop?, ... })
  Returns: string (data:image/svg+xml;base64,... live PV surplus balance SVG)
- testTelegram (write: true)
  Params: none
  Returns: { result: string } or { error: string } — dispatches a test alert via configured Telegram and/or ioBroker Notification Center

Key action states (write true with ack=false to trigger):
- Actions.Zwangswarmwasser — trigger one-time hot water heating
- Actions.Zwangsheizen — trigger forced heating boost
- Actions.Activate_Zip — start/stop hot water circulation pump (ZIP)
- Actions.Setze_Vorgabewerte — reset PV boost and restore idle defaults
- Actions.Dump_Raw_To_Log — dump RAW 3003/3004/3005 & Modbus diagnostics to log
- Information.12_SystemInfo.check_firmware — check for Luxtronik firmware updates

Key read-only telemetry folders:
- Information.01_Temperatures (supply, return, target, outside, DHW)
- Information.08_OperatingState (WP_BZ_akt, adapter_override_state, decision_log_json)
- Information.16_Efficiency (COP/EER today/7d/month/year & Costs.cost_summary_json)
- Information.17_PV_Surplus (pv_boost_active, pv_status_json)
- Information.18_HeatingCircuits (circuits_summary_json)`;

/**
 * Erstellt die vollständige Antwort-Payload für den `sendTo`-Befehl `help`.
 *
 * @returns Objekt im ioBroker-MCP-Standardformat `{ help, commands }`.
 */
export function getAdapterHelpResponse(): AdapterHelpResponse {
	return {
		help: ADAPTER_HELP,
		commands: ADAPTER_COMMANDS.map(entry => ({ ...entry })),
	};
}
