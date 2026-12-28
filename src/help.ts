/**
 * Maschinenlesbare Basis-Metadaten für einen unterstützten `sendTo`-Befehl (ioBroker MCP / KI-Agenten-Standard).
 */
export interface AdapterCommandInfo {
	/** Name des `sendTo`-Befehls */
	command: string;
	/** Gibt an, ob der Befehl schreibende/auslösende Seiteneffekte hat */
	write: boolean;
}

/**
 * Vollständige strukturierte Befehls-Spezifikation als gemeinsame Quelle für `ADAPTER_COMMANDS`,
 * `ADAPTER_HELP` und automatisierte Vertragstests.
 */
export interface AdapterCommandSpec extends AdapterCommandInfo {
	/** Beschreibung der akzeptierten Eingabeparameter */
	params: string;
	/** Beschreibung des Rückgabeformats */
	returns: string;
	/** Beschreibung tatsächlicher Nebenwirkungen (Dateien, Nachrichten, Hardware oder keine) */
	sideEffects: string;
	/** Hinweise zu Betriebsmodus-Beschränkungen (`readonly`, `simulation`, `native`, `modbus`) */
	modeConstraints: string;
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
 * Zentrale, unveränderliche Spezifikation aller unterstützten `sendTo`-Befehle des Adapters.
 */
export const ADAPTER_COMMAND_SPECS: ReadonlyArray<AdapterCommandSpec> = [
	{
		command: 'help',
		write: false,
		params: 'none',
		returns: '{ help: string, commands: Array<{ command: string, write: boolean }> }',
		sideEffects: 'None (purely read-only metadata response).',
		modeConstraints: 'Available in all operating modes (readonly, simulation, native, modbus).',
	},
	{
		command: 'getStateUsages',
		write: false,
		params: 'optional StateUsagesRequest object ({ ids?: string[], lang?: string })',
		returns:
			'StateUsagesAnswer ({ version: 1, usages: StateUsage[], error?: string }) listing user-configured foreign datapoints',
		sideEffects: 'None (purely read-only introspection of adapter configuration).',
		modeConstraints: 'Available in all operating modes (readonly, simulation, native, modbus).',
	},
	{
		command: 'validateConfig',
		write: false,
		params: 'optional partial adapter native config object (uses active config if omitted)',
		returns:
			'{ result: string } on ok or { error: string } with summary of errors, warnings, findings, channel capabilities, and routing estimate (also cached as structured report in config_validation_json)',
		sideEffects:
			'Read-only against heat pump hardware; optionally updates diagnostic state config_validation_json.',
		modeConstraints: 'Available in all operating modes; evaluates effective channel routing for the selected mode.',
	},
	{
		command: 'getHeatCurve',
		write: false,
		params: '{ fusspunkt?: number, endpunkt?: number } (base/end point in °C, defaults 21.7 / 23.0; comma decimals supported)',
		returns: 'string (data:image/svg+xml;base64,... SVG preview of the heating curve)',
		sideEffects: 'None (purely read-only SVG calculation).',
		modeConstraints: 'Available in all operating modes.',
	},
	{
		command: 'getPvPreview',
		write: false,
		params: 'optional PV config overrides ({ pv_active?, pv_feed_in_dp?, pv_threshold_start?, pv_threshold_stop?, ... })',
		returns:
			'string (data:image/svg+xml;base64,... live PV surplus balance SVG with sensor quality/freshness status)',
		sideEffects: 'None (purely read-only sensor preview; never writes to heat pump).',
		modeConstraints: 'Available in all operating modes.',
	},
	{
		command: 'testTelegram',
		write: true,
		params: 'none',
		returns: '{ result: string } or { error: string } with per-channel delivery status (ok / error)',
		sideEffects:
			'Dispatches an external test message via configured Telegram instance and/or ioBroker Notification Center.',
		modeConstraints:
			'Available in all operating modes; requires configured Telegram instance or Notification Center.',
	},
	{
		command: 'runDtaBackup',
		write: true,
		params: 'none',
		returns: '{ result: string } or { error: string } (backup status also published to dta_backup_status_json)',
		sideEffects:
			'Downloads DTA file from heat pump HTTP webserver (/NewProc -> /procdta -> /proclog), writes it to 0_userdata.0/luxtronik_backups, and applies configured retention deletions.',
		modeConstraints: 'Available in all operating modes (HTTP read from heat pump + local ioBroker file write).',
	},
	{
		command: 'getHistoryInstancesWithBuckets',
		write: false,
		params: 'none',
		returns:
			'Array<{ label: string, value: string }> listing installed History/InfluxDB/SQL instances including bucket names',
		sideEffects: 'None (purely read-only introspection of installed history adapter instances).',
		modeConstraints: 'Available in all operating modes (readonly, simulation, native, modbus).',
	},
	{
		command: 'configureWidgetHistory',
		write: true,
		params: 'ConfigureWidgetHistoryPayload ({ widgetGroup?, targetInstance?, mode?, includeSolarSensors?, includeReturnExt?, keepForeignExisting? })',
		returns: '{ result: string, details: object } on ok or { error: string, details?: object }',
		sideEffects:
			'Modifies common.custom history/InfluxDB/SQL logging configuration on widget-related ioBroker datapoint objects.',
		modeConstraints:
			'Available in all operating modes (updates ioBroker object metadata only; never writes to heat pump hardware).',
	},
];

/**
 * Formatiert den `sendTo`-Befehlsabschnitt deterministisch aus `ADAPTER_COMMAND_SPECS`.
 *
 * @param specs - Liste der strukturierten Befehls-Spezifikationen.
 * @returns Formatierter Hilfetext-Block für alle `sendTo`-Befehle.
 */
function formatCommandSpecsForHelp(specs: ReadonlyArray<AdapterCommandSpec>): string {
	return specs
		.map(spec => {
			const modeLabel = spec.write ? 'write' : 'read-only';
			return [
				`- ${spec.command} (${modeLabel})`,
				`  Params: ${spec.params}`,
				`  Returns: ${spec.returns}`,
				`  Side effects: ${spec.sideEffects}`,
				`  Operating mode: ${spec.modeConstraints}`,
			].join('\n');
		})
		.join('\n');
}

/**
 * Liste aller unterstützten `sendTo`-Befehle des Adapters (abgeleitet aus `ADAPTER_COMMAND_SPECS`).
 */
export const ADAPTER_COMMANDS: ReadonlyArray<AdapterCommandInfo> = ADAPTER_COMMAND_SPECS.map(({ command, write }) => ({
	command,
	write,
}));

/**
 * Strukturierter Hilfetext für ioBroker MCP-Server und KI-Agenten.
 */
export const ADAPTER_HELP = `ioBroker.luxtronik2-controller — Local control, monitoring & optimization for Luxtronik 2.x/3.x heat pumps (Native TCP 8889 & optional Modbus TCP Hybrid).

sendTo commands:
${formatCommandSpecsForHelp(ADAPTER_COMMAND_SPECS)}

Hardware-affecting action states (write true with ack=false; blocked in readonly, logged only in simulation):
- Actions.Zwangswarmwasser — trigger one-time hot water heating (requires valid, fresh DHW actual sensor)
- Actions.Zwangsheizen — trigger forced heating boost (requires valid operating state and return sensors)
- Actions.Activate_Zip — start/stop hot water circulation pump (ZIP via relay, Modbus Coil 7, or controller)
- Actions.Setze_Vorgabewerte — reset PV boost and restore configured idle defaults
- Actions.error_reset — reset heat pump fault (STRICTLY Modbus-only via supported Coil 6; never uses native TCP fallback)

Read-only / diagnostic action states (no heat pump setpoint or relay changes):
- Actions.Dump_Raw_To_Log — dump RAW 3003/3004/3005 & Modbus diagnostics to ioBroker log
- Information.12_SystemInfo.check_firmware — check online for Luxtronik firmware updates (no installation)

Key read-only telemetry, quality & diagnostic states:
- Information.01_Temperatures (supply, return, target, outside, DHW)
- Information.08_OperatingState (WP_BZ_akt, adapter_override_state, decision_log_json)
- Information.12_SystemInfo (dta_backup_status_json, config_validation_json)
- Information.16_Efficiency (COP/EER today/7d/month/year; Live.live_quality_json, Live.lifetime_jaz, Live.lifetime_jaz_since, Live.lifetime_cooling_eer; Costs.cost_summary_json)
- Information.17_PV_Surplus (pv_boost_active, pv_status_json)
- Information.18_HeatingCircuits (circuits_summary_json — includes sensor quality, heuristic methodology & snapshot coverage)`;

/**
 * Liefert tiefe Kopien aller strukturierten Befehls-Spezifikationen (unveränderlich für Aufrufer).
 *
 * @returns Frisch kopiertes Array aller `AdapterCommandSpec`-Einträge.
 */
export function getAdapterCommandSpecs(): AdapterCommandSpec[] {
	return ADAPTER_COMMAND_SPECS.map(entry => ({ ...entry }));
}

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
