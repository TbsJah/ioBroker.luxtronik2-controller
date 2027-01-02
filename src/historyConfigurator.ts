import type { LuxtronikAdapter } from './types';

/** State-ID für den strukturierten History-Konfigurationsstatus (JSON) für Diagnosekarten. */
export const HISTORY_STATUS_STATE_ID = 'Information.12_SystemInfo.history_config_status_json';

/**
 * Liste der Custom-Flags, die der Adapter bei aktiver History-Autokonfiguration verwaltet.
 * Alle übrigen Nutzereinstellungen (z. B. `retention`, `debounce`, `changesRelogInterval`,
 * `changesMinDelta`, `aliasId`, `storageType`) werden niemals überschrieben.
 */
export const MANAGED_HISTORY_CUSTOM_FLAGS: ReadonlyArray<string> = ['enabled', 'changesOnly (initial default only)'];

/** Mindest-Aufbewahrungsdauer (7 Tage in Sekunden), unterhalb derer auf eine mögliche Retention-Lücke hingewiesen wird. */
const MIN_RECOMMENDED_RETENTION_SEC = 7 * 86_400;

/**
 * Gemeinsame Konvention für History-/DTA-Auswertungen im Frontend und Backend.
 * `changesOnly: true` bedeutet lediglich unveränderten Zustand und darf nicht als Datenlücke gewertet werden;
 * Analyse-Abfragen müssen stets einen Stützpunkt vor Fensterbeginn (`preWindowAnchor`) berücksichtigen.
 */
export interface HistoryAnalysisPolicy {
	/** Ob Analyse-Karten einen Stützpunkt vor dem gewählten Zeitfenster abfragen müssen */
	requirePreWindowAnchor: true;
	/** Kennzeichnet, dass `changesOnly` keine fehlende Messung impliziert */
	changesOnlyIsNotMissingData: true;
	/** Empfohlene maximale Rückblickspanne für den Vorfenster-Stützpunkt in Sekunden */
	recommendedPreWindowLookbackSec: number;
}

/** Verbindliche Analyse-Policy für History-, Timeline- und DTA-Webkomponenten. */
export const HISTORY_ANALYSIS_POLICY: Readonly<HistoryAnalysisPolicy> = {
	requirePreWindowAnchor: true,
	changesOnlyIsNotMissingData: true,
	recommendedPreWindowLookbackSec: 86_400,
};

/** Regeldefinition zur automatischen History-Konfiguration einer Datenpunktgruppe. */
export interface HistoryRule {
	/** Zugehöriger Konfigurationsschlüssel in `adapter.config` */
	configKey: string;
	/** Relative State-IDs innerhalb des Adapter-Namespaces */
	states: ReadonlyArray<string>;
	/** Standardwert für `changesOnly`, der nur gesetzt wird, wenn der Nutzer noch keinen Wert definiert hat */
	changesOnly: boolean;
}

/** Prüfstatus der konfigurierten History-Zielinstanz (z. B. `influxdb.0`, `sql.0`, `history.0`). */
export type HistoryInstanceStatus =
	'disabled_by_config' | 'missing_config' | 'ok' | 'disabled' | 'missing' | 'verification_failed' | 'unverified';

/** Strukturierter Status eines einzelnen vom History-Konfigurator verwalteten Datenpunkts. */
export interface HistoryStateStatus {
	/** Relative State-ID innerhalb des Adapter-Namespaces */
	id: string;
	/** Zugehörige Regel aus `adapter.config` */
	configKey: string;
	/** Konfigurierte History-Zielinstanz */
	targetInstance: string;
	/** Soll-Zustand gemäß aktueller Adapter-Konfiguration */
	desiredEnabled: boolean;
	/** Tatsächlich aktives Logging laut Objekt-Custom-Block */
	loggingActive: boolean;
	/** Ob das Zielobjekt im ioBroker-Objektbaum existiert */
	objectExists: boolean;
	/** Aktives `changesOnly`-Flag im Custom-Block oder null, falls nicht gesetzt */
	changesOnly: boolean | null;
	/** Konfiguriertes `changesRelogInterval` in Sekunden oder null */
	changesRelogIntervalSec: number | null;
	/** Konfigurierte Retention in Sekunden (`0` = unbegrenzt) oder null, falls Backend-Standard gilt */
	retentionSec: number | null;
	/** Hinweis auf mögliche Retention- oder Stützpunkt-Lücke (z. B. sehr kurze Retention oder deaktivierte Instanz) */
	retentionGapRisk: boolean;
	/** Erläuterung eines möglichen Retention- oder Lückenrisikos */
	retentionNote?: string;
	/** Ob bei diesem Lauf tatsächlich eine Objektänderung geschrieben wurde */
	updated: boolean;
	/** Letzte Fehlermeldung für diesen State oder null */
	lastError: string | null;
}

/** Gesamtergebnis eines `syncHistoryLogging()`-Laufs für Diagnosekarten und Tests. */
export interface HistorySyncReport {
	/** Zeitstempel des Laufs in Unix-Millisekunden */
	timestamp: number;
	/** Ob die History-Autokonfiguration in der Adapter-Config aktiviert ist */
	autoConfigEnabled: boolean;
	/** Konfigurierte History-Zielinstanz (leer, falls nicht gewählt) */
	targetInstance: string;
	/** Prüfstatus der Zielinstanz */
	instanceStatus: HistoryInstanceStatus;
	/** Ob die Zielinstanz laut `system.adapter.<instance>` aktiviert ist (null, falls nicht ermittelbar) */
	instanceEnabled: boolean | null;
	/** Anzahl neu aktivierter Datenpunkte */
	enabledCount: number;
	/** Anzahl neu deaktivierter Datenpunkte */
	disabledCount: number;
	/** Anzahl fehlgeschlagener State-Aktualisierungen */
	errorCount: number;
	/** Letzter globaler Fehler (z. B. fehlgeschlagene Instanzprüfung) oder null */
	lastError: string | null;
	/** Vom Adapter verwaltete Custom-Flags (Dokumentation zum Schutz von Nutzereinstellungen) */
	managedFlags: ReadonlyArray<string>;
	/** Verbindliche Analyse-Policy für History-/DTA-Karten */
	analysisPolicy: HistoryAnalysisPolicy;
	/** Strukturierter Einzelstatus je verwaltetem Datenpunkt */
	states: HistoryStateStatus[];
}

/**
 * Zentrale Datenpunktliste für die automatische History-Konfiguration,
 * synchronisiert mit `<luxtronik-history-chart>`, `<luxtronik-cycle-timeline>` und `<luxtronik-dta-analytics>`.
 */
export const HISTORY_RULES: ReadonlyArray<HistoryRule> = [
	{
		configKey: 'hist_log_mode',
		states: ['Information.08_OperatingState.WP_BZ_akt'],
		changesOnly: true,
	},
	{
		configKey: 'hist_log_compressor',
		states: ['Information.03_Outputs.VD1out'],
		changesOnly: true,
	},
	{
		configKey: 'hist_log_pv_boost',
		states: [
			'Information.17_PV_Surplus.pv_boost_active',
			'Information.08_OperatingState.cycle_optimization_active',
			'Information.08_OperatingState.adapter_override_state',
		],
		changesOnly: true,
	},
	{
		configKey: 'hist_log_temps',
		states: [
			'Information.01_Temperatures.temperature_supply',
			'Information.01_Temperatures.temperature_return',
			'Information.01_Temperatures.temperature_target_return',
			'Information.01_Temperatures.Warmwassertemperatur_Ist',
			'Information.01_Temperatures.temperature_outside',
		],
		changesOnly: false,
	},
	{
		configKey: 'hist_log_source',
		states: [
			'Information.01_Temperatures.temperature_heat_source_in',
			'Information.01_Temperatures.temperature_heat_source_out',
		],
		changesOnly: false,
	},
	{
		configKey: 'hist_log_zip',
		states: ['Information.03_Outputs.Virtual_ZIP_Status'],
		changesOnly: true,
	},
	{
		configKey: 'hist_log_outputs',
		states: [
			'Information.03_Outputs.HUPout',
			'Information.03_Outputs.BUPout',
			'Information.03_Outputs.AVout',
			'Information.03_Outputs.ZW1out',
			'Settings.04_HUP.heating_system_circ_pump_voltage_nominal',
		],
		changesOnly: true,
	},
	{
		configKey: 'hist_log_power',
		states: [
			'Information.12_SystemInfo.current_power_consumption',
			'Information.12_SystemInfo.current_heat_output',
			'Information.16_Efficiency.Live.live_electrical_power',
			'Information.16_Efficiency.Live.live_thermal_power',
		],
		changesOnly: false,
	},
	{
		configKey: 'hist_log_inverter',
		states: ['Information.12_SystemInfo.pump_frequency'],
		changesOnly: true,
	},
	{
		configKey: 'hist_log_cop',
		states: [
			'Information.16_Efficiency.Live.live_cop',
			'Information.16_Efficiency.Total.cop_total_today',
			'Information.16_Efficiency.Heating.cop_heating_today',
			'Information.16_Efficiency.HotWater.cop_water_today',
			'Information.16_Efficiency.Cooling.cop_cooling_today',
			'Information.16_Efficiency.Total.cop_total_year',
			'Information.16_Efficiency.Costs.cost_total_today',
		],
		changesOnly: true,
	},
	{
		configKey: 'hist_log_energy',
		states: [
			'Information.09_ThermalEnergy.thermalenergy_total',
			'Information.10_Energy.energy_total',
			'Information.13_Cooling.thermalenergy_cooling',
			'Information.13_Cooling.energy_cooling',
		],
		changesOnly: true,
	},
	{
		configKey: 'hist_log_counters',
		states: ['Information.05_OperatingHours.hours_compressor1', 'Information.05_OperatingHours.starts_compressor1'],
		changesOnly: true,
	},
];

/** Serialisierung laufender `syncHistoryLogging()`-Aufrufe pro Adapter-Instanz */
const activeSyncByAdapter = new WeakMap<LuxtronikAdapter, Promise<HistorySyncReport>>();

/** Instanzisolierter Cache des zuletzt erzeugten History-Statusberichts */
const lastReportByAdapter = new WeakMap<LuxtronikAdapter, HistorySyncReport>();

/**
 * Parst eine optionale numerische Custom-Option (`retention`, `changesRelogInterval`) sicher.
 *
 * @param val - Roher Wert aus `common.custom[instance]`.
 * @returns Endliche nicht-negative Zahl oder null.
 */
function parseOptionalNonNegativeNumber(val: unknown): number | null {
	if (typeof val === 'number') {
		return Number.isFinite(val) && val >= 0 ? val : null;
	}
	if (typeof val === 'string' && val.trim() !== '') {
		const num = Number(val.trim().replace(',', '.'));
		return Number.isFinite(num) && num >= 0 ? num : null;
	}
	return null;
}

/**
 * Prüft Retention- und `changesOnly`-Einstellungen eines Custom-Blocks auf mögliche Lückenrisiken.
 *
 * @param customCfg - Effektive Custom-Konfiguration für die Zielinstanz.
 * @param instanceStatus - Aktueller Status der History-Zielinstanz.
 * @returns Bewertung von `retentionGapRisk` samt optionaler Erläuterung.
 */
function assessRetentionAndCoverage(
	customCfg: Record<string, unknown>,
	instanceStatus: HistoryInstanceStatus,
): {
	retentionSec: number | null;
	changesRelogIntervalSec: number | null;
	retentionGapRisk: boolean;
	retentionNote?: string;
} {
	const retentionSec = parseOptionalNonNegativeNumber(customCfg.retention);
	const changesRelogIntervalSec = parseOptionalNonNegativeNumber(customCfg.changesRelogInterval);
	const notes: string[] = [];
	let retentionGapRisk = false;

	if (instanceStatus === 'disabled') {
		retentionGapRisk = true;
		notes.push('Target history instance is currently disabled; no new samples are recorded.');
	}

	if (retentionSec !== null && retentionSec > 0 && retentionSec < MIN_RECOMMENDED_RETENTION_SEC) {
		retentionGapRisk = true;
		notes.push(`Retention (${retentionSec}s) is shorter than 7 days.`);
	}

	if (customCfg.changesOnly === true && (changesRelogIntervalSec === null || changesRelogIntervalSec === 0)) {
		notes.push('changesOnly active without relog interval; analytics require a pre-window anchor.');
	}

	return {
		retentionSec,
		changesRelogIntervalSec,
		retentionGapRisk,
		...(notes.length > 0 ? { retentionNote: notes.join(' ') } : {}),
	};
}

/**
 * Speichert den strukturierten History-Statusbericht im Instanz-Cache und publiziert ihn best-effort
 * als JSON-State für Diagnosekarten.
 *
 * @param adapter - Laufende Adapter-Instanz.
 * @param report - Erzeugter History-Statusbericht.
 */
async function publishHistorySyncReport(adapter: LuxtronikAdapter, report: HistorySyncReport): Promise<void> {
	lastReportByAdapter.set(adapter, report);

	if (typeof adapter.setStateAsync !== 'function') {
		return;
	}

	try {
		if (typeof adapter.setObjectNotExistsAsync === 'function') {
			await adapter.setObjectNotExistsAsync(HISTORY_STATUS_STATE_ID, {
				type: 'state',
				common: {
					name: {
						en: 'History auto-configuration status (JSON)',
						de: 'History-Autokonfiguration Status (JSON)',
					},
					type: 'string',
					role: 'json',
					read: true,
					write: false,
				},
				native: {},
			});
		}
		await adapter.setStateAsync(HISTORY_STATUS_STATE_ID, {
			val: JSON.stringify(report),
			ack: true,
		});
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		adapter.log.debug(`[History] Could not publish history status diagnostics state: ${msg}`);
	}
}

/**
 * Liefert den zuletzt erzeugten strukturierten History-Konfigurationsbericht einer Adapter-Instanz.
 *
 * @param adapter - Laufende Adapter-Instanz.
 * @returns Letzter `HistorySyncReport` oder null.
 */
export function getLastHistorySyncReport(adapter: LuxtronikAdapter): HistorySyncReport | null {
	return lastReportByAdapter.get(adapter) ?? null;
}

/**
 * Führt einen einzelnen serialisierten Durchlauf der History-Autokonfiguration aus.
 *
 * @param adapter - Laufende Adapter-Instanz.
 * @returns Strukturierter Statusbericht über Zielinstanz und alle verwalteten Datenpunkte.
 */
async function runSyncHistoryLogging(adapter: LuxtronikAdapter): Promise<HistorySyncReport> {
	const cfg = adapter.config as unknown as Record<string, unknown>;
	const now = Date.now();

	if (cfg.history_auto_config !== true) {
		const report: HistorySyncReport = {
			timestamp: now,
			autoConfigEnabled: false,
			targetInstance: '',
			instanceStatus: 'disabled_by_config',
			instanceEnabled: null,
			enabledCount: 0,
			disabledCount: 0,
			errorCount: 0,
			lastError: null,
			managedFlags: MANAGED_HISTORY_CUSTOM_FLAGS,
			analysisPolicy: HISTORY_ANALYSIS_POLICY,
			states: [],
		};
		lastReportByAdapter.set(adapter, report);
		return report;
	}

	const historyInstance = typeof cfg.history_instance === 'string' ? cfg.history_instance.trim() : '';
	if (!historyInstance) {
		const msg = 'Auto-configuration is enabled, but no target instance (influxdb/sql/history) is selected.';
		adapter.log.warn(`[History] ${msg}`);
		const report: HistorySyncReport = {
			timestamp: now,
			autoConfigEnabled: true,
			targetInstance: '',
			instanceStatus: 'missing_config',
			instanceEnabled: null,
			enabledCount: 0,
			disabledCount: 0,
			errorCount: 1,
			lastError: msg,
			managedFlags: MANAGED_HISTORY_CUSTOM_FLAGS,
			analysisPolicy: HISTORY_ANALYSIS_POLICY,
			states: [],
		};
		await publishHistorySyncReport(adapter, report);
		return report;
	}

	// Existenz und Aktivierungszustand der konfigurierten History-Instanz strikt prüfen
	let instanceStatus: HistoryInstanceStatus = 'unverified';
	let instanceEnabled: boolean | null = null;

	if (typeof adapter.getForeignObjectAsync === 'function') {
		try {
			const instObj = await adapter.getForeignObjectAsync(`system.adapter.${historyInstance}`);
			if (!instObj || String(instObj.type) !== 'instance') {
				const msg = `Configured target instance '${historyInstance}' does not exist (system.adapter.${historyInstance} not found). Skipping auto-configuration.`;
				adapter.log.warn(`[History] ${msg}`);
				const report: HistorySyncReport = {
					timestamp: now,
					autoConfigEnabled: true,
					targetInstance: historyInstance,
					instanceStatus: 'missing',
					instanceEnabled: false,
					enabledCount: 0,
					disabledCount: 0,
					errorCount: 1,
					lastError: msg,
					managedFlags: MANAGED_HISTORY_CUSTOM_FLAGS,
					analysisPolicy: HISTORY_ANALYSIS_POLICY,
					states: [],
				};
				await publishHistorySyncReport(adapter, report);
				return report;
			}

			const instCommon = (instObj.common || {}) as unknown as Record<string, unknown>;
			instanceEnabled = instCommon.enabled !== false;
			instanceStatus = instanceEnabled ? 'ok' : 'disabled';
			if (!instanceEnabled) {
				adapter.log.warn(
					`[History] Target instance '${historyInstance}' exists but is currently disabled. Updating custom flags anyway; no samples will be recorded until '${historyInstance}' is enabled.`,
				);
			}
		} catch (err: unknown) {
			const errMsg = err instanceof Error ? err.message : String(err);
			const msg = `Could not verify target instance '${historyInstance}' (${errMsg}). Aborting auto-configuration instead of assuming existence.`;
			adapter.log.warn(`[History] ${msg}`);
			const report: HistorySyncReport = {
				timestamp: now,
				autoConfigEnabled: true,
				targetInstance: historyInstance,
				instanceStatus: 'verification_failed',
				instanceEnabled: null,
				enabledCount: 0,
				disabledCount: 0,
				errorCount: 1,
				lastError: msg,
				managedFlags: MANAGED_HISTORY_CUSTOM_FLAGS,
				analysisPolicy: HISTORY_ANALYSIS_POLICY,
				states: [],
			};
			await publishHistorySyncReport(adapter, report);
			return report;
		}
	}

	const logAllTelemetry = cfg.hist_log_all_telemetry === true;
	let enabledCount = 0;
	let disabledCount = 0;
	let errorCount = 0;
	const stateStatuses: HistoryStateStatus[] = [];

	const tasks: Promise<void>[] = [];

	for (const rule of HISTORY_RULES) {
		const shouldEnable = logAllTelemetry || cfg[rule.configKey] === true;

		for (const relId of rule.states) {
			tasks.push(
				(async () => {
					try {
						const obj = await adapter.getObjectAsync(relId);
						if (!obj || obj.type !== 'state') {
							stateStatuses.push({
								id: relId,
								configKey: rule.configKey,
								targetInstance: historyInstance,
								desiredEnabled: shouldEnable,
								loggingActive: false,
								objectExists: false,
								changesOnly: null,
								changesRelogIntervalSec: null,
								retentionSec: null,
								retentionGapRisk: shouldEnable,
								...(shouldEnable ? { retentionNote: 'Target state object does not exist.' } : {}),
								updated: false,
								lastError: null,
							});
							return;
						}

						const customMap = (obj.common?.custom || {}) as Record<string, unknown>;
						const currentCustom =
							customMap[historyInstance] && typeof customMap[historyInstance] === 'object'
								? { ...(customMap[historyInstance] as Record<string, unknown>) }
								: {};
						const currentlyEnabled = currentCustom.enabled === true;

						let effectiveCustom: Record<string, unknown> = currentCustom;
						let updated = false;

						if (currentlyEnabled !== shouldEnable) {
							// Bestehende Nutzereinstellungen vollständig erhalten; Adapter verwaltet nur `enabled`
							// sowie `changesOnly` ausschließlich dann, wenn der Nutzer noch keinen Wert gesetzt hat.
							const nextCustom: Record<string, unknown> = {
								...currentCustom,
								enabled: shouldEnable,
							};

							if (shouldEnable && currentCustom.changesOnly === undefined) {
								nextCustom.changesOnly = rule.changesOnly;
							}

							await adapter.extendObjectAsync(relId, {
								common: {
									custom: {
										[historyInstance]: nextCustom,
									},
								},
							});

							effectiveCustom = nextCustom;
							updated = true;
							if (shouldEnable) {
								enabledCount++;
							} else {
								disabledCount++;
							}
						}

						const loggingActive = effectiveCustom.enabled === true;
						const retentionEval = assessRetentionAndCoverage(effectiveCustom, instanceStatus);

						stateStatuses.push({
							id: relId,
							configKey: rule.configKey,
							targetInstance: historyInstance,
							desiredEnabled: shouldEnable,
							loggingActive,
							objectExists: true,
							changesOnly:
								typeof effectiveCustom.changesOnly === 'boolean' ? effectiveCustom.changesOnly : null,
							changesRelogIntervalSec: retentionEval.changesRelogIntervalSec,
							retentionSec: retentionEval.retentionSec,
							retentionGapRisk: loggingActive && retentionEval.retentionGapRisk,
							...(loggingActive && retentionEval.retentionNote
								? { retentionNote: retentionEval.retentionNote }
								: {}),
							updated,
							lastError: null,
						});
					} catch (err: unknown) {
						const msg = err instanceof Error ? err.message : String(err);
						errorCount++;
						adapter.log.warn(`[History] Could not update custom config for ${relId}: ${msg}`);
						stateStatuses.push({
							id: relId,
							configKey: rule.configKey,
							targetInstance: historyInstance,
							desiredEnabled: shouldEnable,
							loggingActive: false,
							objectExists: true,
							changesOnly: null,
							changesRelogIntervalSec: null,
							retentionSec: null,
							retentionGapRisk: shouldEnable,
							updated: false,
							lastError: msg,
						});
					}
				})(),
			);
		}
	}

	await Promise.all(tasks);

	stateStatuses.sort((a, b) => a.id.localeCompare(b.id));

	if (enabledCount > 0 || disabledCount > 0) {
		adapter.log.info(
			`[History] Updated ${historyInstance} logging settings (${enabledCount} enabled, ${disabledCount} disabled).`,
		);
	}

	const report: HistorySyncReport = {
		timestamp: Date.now(),
		autoConfigEnabled: true,
		targetInstance: historyInstance,
		instanceStatus,
		instanceEnabled,
		enabledCount,
		disabledCount,
		errorCount,
		lastError: errorCount > 0 ? `${errorCount} state update(s) failed` : null,
		managedFlags: MANAGED_HISTORY_CUSTOM_FLAGS,
		analysisPolicy: HISTORY_ANALYSIS_POLICY,
		states: stateStatuses,
	};

	await publishHistorySyncReport(adapter, report);
	return report;
}

/**
 * Aktiviert oder deaktiviert die History-Aufzeichnung (InfluxDB, SQL, History)
 * auf den konfigurierten Datenpunkten, ohne bestehende Nutzer-Detaileinstellungen zu überschreiben.
 * Serialisiert parallele Aufrufe je Adapter-Instanz und publiziert einen strukturierten Statusbericht.
 *
 * @param adapter - Laufende Adapter-Instanz.
 * @returns Strukturierter Statusbericht über Zielinstanz und alle verwalteten Datenpunkte.
 */
export async function syncHistoryLogging(adapter: LuxtronikAdapter): Promise<HistorySyncReport> {
	const previous = activeSyncByAdapter.get(adapter);
	const nextRun = (previous ? previous.catch(() => undefined) : Promise.resolve()).then(() =>
		runSyncHistoryLogging(adapter),
	);
	activeSyncByAdapter.set(adapter, nextRun);
	try {
		return await nextRun;
	} finally {
		if (activeSyncByAdapter.get(adapter) === nextRun) {
			activeSyncByAdapter.delete(adapter);
		}
	}
}
