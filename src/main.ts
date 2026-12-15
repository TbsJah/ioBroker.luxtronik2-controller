/*
 * Created with @iobroker/create-adapter v3.1.5
 */
import * as utils from '@iobroker/adapter-core';
import * as schedule from 'node-schedule';
import { handleZwangsheizen, handleZwangswarmwasser } from './actionHandlers';
import { executeDtaBackup, initAutoBackup, stopAutoBackup } from './backupManager';
import { generatePvPreviewSvg, validateAdapterConfig } from './configValidator';
import { dateStringToUnixSeconds, formatTimerSecondsToTime, timeStringToSeconds } from './convert';
import { processCopData } from './copManager';
import { clearDecisionLog, initDecisionLog, isSimulationMode, recordDecision } from './decisionLogger';
import { HeatingCircuitManager } from './heatingCircuitManager';
import { getAdapterHelpResponse } from './help';
import { syncHistoryLogging } from './historyConfigurator';
import { handleHupOptimization } from './hupManager';
import { initLogger, runWithLoggerContext, setCustomDebug, unregisterLogger, writeLog } from './logger';
import { ModbusManager } from './modbusManager';
import {
	checkAndSendErrorNotifications,
	checkAndSendOutageNotifications,
	handleTestMessage,
	resetNotificationState,
	sendTelegramNotification,
} from './notificationManager';
import {
	cleanupCustomStates,
	cleanupEmptyFolders,
	cleanupStates,
	ensureAllObjectsExist,
	ensureCustomObjectsExist,
	getValidatedCustomStates,
	isStateEnabled,
} from './objectManager';
import {
	evaluatePvBoost,
	forceResetPvBoost,
	handlePvCycleCheck,
	handlePvFeedInChange,
	initPvManagement,
	isPvBoostActive,
	isPvWaitingForCycleEnd,
} from './pvManager';
import { abortAllTcpConnections, dumpAllRawToLog, queueWrite, readAllRaw } from './rawFunctions';
import { STATE_MAPPING, getDpPath } from './stateMapping';
import { generateHeatCurveSVG } from './svgGenerator';
import type { LuxtronikAdapter } from './types';
import { checkFirmwareUpdate } from './updateManager';
import { delay } from './utils';
import {
	calculateTemperatureSpread,
	calculateTotalEnergy,
	calculateTotalThermalEnergy,
	updateCustomStates,
	updateErrorHistory,
	updateOutageHistory,
	updateStatusStrings,
	updateSystemInfos,
	updateTimerTables,
} from './virtualStates';
import {
	checkAndHandleMotionSensor,
	disableHardwareZipTimer,
	handleActivateZip,
	prepareZipShutdown,
	recoverZipAfterCrash,
	resetZipShutdownState,
	stopZipAndDeaeration,
	subscribeMotionSensors,
} from './zipManager';

const ENERGY_RESET_CONFIRM_POLLS = 3;
const SHUTDOWN_TIMEOUT_MS = 4000;
/** Abstand vor dem regulären Heiztakt-Ende (RL-Soll + Hysterese), ab dem eine Takt-Verlängerung greift */
const CYCLE_EXTEND_APPROACH_MARGIN_K = 0.5;
/** Vorschau-Zeitfenster für nahende WW-Freigabe (Vorheizen & Takt-Verlängerung) */
const WW_LEAD_PREVIEW_MIN = 25;
/** Maximale Dauer einer laufenden Heiztakt-Verlängerung bis zur WW-Übernahme (Sicherheitslimit) */
const MAX_CYCLE_EXTEND_MS = 35 * 60_000;

/**
 * Main class for the Luxtronik2 Controller ioBroker Adapter.
 */
class Luxtronik2Controller extends utils.Adapter implements LuxtronikAdapter {
	/** Set of all active namespaced state IDs created or managed by the adapter */
	public createdStates: Set<string> = new Set<string>();
	/** ioBroker timeout handle for the hot water circulation pump macro */
	public zipTimer?: ioBroker.Timeout;
	/** Cached copy of the original circulation pump settings before macro activation */
	public originalZipConfig: Record<string, any> | null = null;
	/** Unix timestamp of the last error dispatched to prevent duplicate notification triggers */
	public lastKnownErrorTimestamp: number | null = null;
	/** Determines whether verbose debugging output is enabled */
	public isDebugLogActive: boolean = false;
	/** Known Visibilities */
	public currentVisibilities: number[] = [];
	/** Cache für den globalen Schreibschutz */
	public currentRawParams: number[] = [];
	/** ioBroker interval handle for the main data polling loop */
	private pollingInterval: ioBroker.Interval | undefined;
	/** Cache for the last evaluated heat pump operating state code */
	private lastBzVal: string = '';
	/** Lock flag preventing concurrent execution of the polling updates */
	public updateRunning: boolean = false;
	/** Lock flag specifically covering active TCP raw reads (CMD 3003/3004) */
	public isReadingRaw: boolean = false;
	/** Timestamp tracking the last dynamic pump voltage optimization execution */
	private lastPumpOptimization: number = 0;
	/** Merkt sich, ob Takt-Optimierung oder Zwangsheizen aktuell einen temporären Heiz-Offset hält */
	public forcedHeatingBoostActive: boolean = false;
	/** Internal array storing pending serial hardware write tasks */
	public writeQueue: (() => Promise<void>)[] = [];
	/** Lock flag indicating that the write queue is currently being processed */
	public isWriting: boolean = false;
	/** Counter tracking sequential full communication failures */
	private errorCount: number = 0;
	/** Counter tracking sequential live-telemetry failures (CMD 3004), including partial polls */
	private telemetryErrorCount: number = 0;
	/** Prevents repeated offline notifications on every consecutive failed poll */
	private offlineNotified: boolean = false;
	/** Maximum allowed sequential request failures before connection is flagged as interrupted */
	private readonly MAX_ERRORS: number = 3;
	/** Entprellung für echte Zähler-Resets (verhindert 0-Ausreißer, übernimmt aber konsistente Resets nach 3 Polls) */
	private energyResetStreaks: Map<string, number> = new Map();
	public writeCyclesToday: number = 0;
	public writeCyclesTotal: number = 0;
	private midnightTimer?: ioBroker.Timeout;
	/** Modbus Manager für hybride Schreib- und Lesevorgänge (SmartGrid / Vorlauf / ZIP) */
	public modbusManager!: ModbusManager;
	/** ioBroker interval handle for the ZIP remaining time countdown */
	public zipCountdownInterval?: ioBroker.Interval;
	/** Target timestamp when the current ZIP run finishes */
	public zipEndTime?: number;
	/** Cron-Job Handle für die Firmware-Update-Prüfung */
	public updateCronJob?: schedule.Job;
	/** Merker für Heizgrund */
	private forcedHeatingReason: string = '';
	/** Startzeitpunkt einer aktiven Heiztakt-Verlängerung (CycleOpt-Extend) zur Sicherheitsbegrenzung */
	private forcedHeatingExtendStartTs: number | null = null;
	/** Merkt sich den ursprünglichen WW-Sollwert, falls forceSoll temporär erhöht hat */
	public forcedWwOriginalTarget: number | null = null;
	/** Verwaltet optionale externe Heizkreis-Sensoren für den hydraulisch-thermischen Abgleich */
	private heatingCircuitManager: HeatingCircuitManager | null = null;

	/**
	 * Initializes a new instance of the Luxtronik2Controller class.
	 *
	 * @param options - Optional core configuration overrides passed by the ioBroker host.
	 */
	public constructor(options: Partial<utils.AdapterOptions> = {}) {
		super({
			...options,
			name: 'luxtronik2-controller',
		});
		initLogger(this);

		this.on('ready', () => runWithLoggerContext(this, () => this.onReady()));
		this.on('stateChange', (id, state) => runWithLoggerContext(this, () => this.onStateChange(id, state)));
		this.on('unload', callback => runWithLoggerContext(this, () => this.onUnload(callback)));
		this.on('message', obj => runWithLoggerContext(this, () => this.onMessage(obj)));
	}

	private async onMessage(obj: ioBroker.Message): Promise<void> {
		if (!obj || !obj.command) {
			return;
		}

		if (obj.command === 'help') {
			if (obj.callback) {
				this.sendTo(obj.from, obj.command, getAdapterHelpResponse(), obj.callback);
			}
			return;
		}

		if (obj.command === 'testTelegram') {
			await handleTestMessage(this, obj);
		} else if (obj.command === 'getHeatCurve') {
			try {
				let fp = 21.7;
				let ep = 23.0;

				if (obj.message && typeof obj.message === 'object') {
					const msg = obj.message as Record<string, any>;
					if (msg.fusspunkt !== undefined) {
						fp = parseFloat(String(msg.fusspunkt).replace(',', '.'));
					}
					if (msg.endpunkt !== undefined) {
						ep = parseFloat(String(msg.endpunkt).replace(',', '.'));
					}
				}

				if (!Number.isFinite(fp)) {
					fp = 21.7;
				}
				if (!Number.isFinite(ep)) {
					ep = 23.0;
				}

				const svg = generateHeatCurveSVG(fp, ep);
				const base64 = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;

				if (obj.callback) {
					this.sendTo(obj.from, obj.command, base64, obj.callback);
				}
			} catch (err: any) {
				this.log.error(`Error generating heat curve: ${err.message}`);
			}
		} else if (obj.command === 'validateConfig') {
			try {
				const payload =
					obj.message && typeof obj.message === 'object'
						? (obj.message as Record<string, unknown>)
						: undefined;
				const report = await validateAdapterConfig(this, payload);
				if (obj.callback) {
					this.sendTo(
						obj.from,
						obj.command,
						report.ok ? { result: report.summaryText } : { error: report.summaryText },
						obj.callback,
					);
				}
			} catch (err: unknown) {
				const msg = err instanceof Error ? err.message : String(err);
				this.log.error(`Error validating configuration: ${msg}`);
				if (obj.callback) {
					this.sendTo(obj.from, obj.command, { error: msg }, obj.callback);
				}
			}
		} else if (obj.command === 'getPvPreview') {
			try {
				const payload =
					obj.message && typeof obj.message === 'object' ? (obj.message as Record<string, unknown>) : {};
				const preview = await generatePvPreviewSvg(this, payload);
				if (obj.callback) {
					this.sendTo(obj.from, obj.command, preview.base64DataUri, obj.callback);
				}
			} catch (err: unknown) {
				const msg = err instanceof Error ? err.message : String(err);
				this.log.error(`Error generating PV preview SVG: ${msg}`);
			}
		} else if (obj.command === 'runDtaBackup') {
			try {
				const res = await executeDtaBackup(this);
				if (obj.callback) {
					this.sendTo(
						obj.from,
						obj.command,
						res.ok
							? { result: `DTA gespeichert (${res.endpoint}, ${res.sizeKb} KB): ${res.filePath}` }
							: { error: res.error || 'DTA backup failed.' },
						obj.callback,
					);
				}
			} catch (err: unknown) {
				const msg = err instanceof Error ? err.message : String(err);
				this.log.error(`Error executing manual DTA backup: ${msg}`);
				if (obj.callback) {
					this.sendTo(obj.from, obj.command, { error: msg }, obj.callback);
				}
			}
		} else if (obj.callback) {
			this.sendTo(obj.from, obj.command, { error: `Unknown command: ${obj.command}` }, obj.callback);
		}
	}

	/**
	 * Callback executed once the ioBroker host framework completely initializes the adapter subsystem.
	 * Sets up database objects, applies configurations, subscribes to states, and triggers the polling loop.
	 *
	 * @returns A promise that resolves when initialization completes.
	 */
	private async onReady(): Promise<void> {
		resetZipShutdownState(this);
		const config = this.config as Record<string, any>;

		// =========================================================
		// MIGRATION: ZIP Control Mode & Operation Mode (Bestandsnutzer)
		// =========================================================
		let configUpdated = false;
		if (config.zip_control_mode === undefined) {
			let migratedMode = 'controller';

			const actors = config.actors || [];
			const validActors = actors.filter(
				(a: any) => a.zip_external_relay_id && a.zip_external_relay_id.trim() !== '',
			);

			if (validActors.length > 0) {
				migratedMode = 'actor';
			} else if (config.modbus_active && config.sync_modbus_coil_7) {
				migratedMode = 'modbus';
			}

			config.zip_control_mode = migratedMode;
			configUpdated = true;
			writeLog(
				`[Migration] Updated zip_control_mode to '${migratedMode}' based on legacy settings.`,
				'info',
				this,
			);
		}

		if (config.operation_mode === undefined) {
			if (config.modbus_active === true) {
				config.operation_mode = 'modbus';
			} else if (
				config.idle_defaults_aktiv === true ||
				config.regelung_aktiv === true ||
				config.hup_optimierung_aktiv === true ||
				config.pv_active === true ||
				config.zip_optimierung_aktiv === true
			) {
				config.operation_mode = 'native';
			} else {
				config.operation_mode = 'readonly';
			}
			configUpdated = true;
			writeLog(
				`[Migration] Set operation_mode to '${config.operation_mode}' based on legacy settings.`,
				'info',
				this,
			);
		}

		const shouldModbusBeActive = config.operation_mode === 'modbus';
		if (config.modbus_active !== shouldModbusBeActive) {
			config.modbus_active = shouldModbusBeActive;
			configUpdated = true;
		}

		if (configUpdated) {
			try {
				const obj = await this.getForeignObjectAsync(`system.adapter.${this.namespace}`);
				if (obj && obj.native) {
					obj.native.zip_control_mode = config.zip_control_mode;
					obj.native.operation_mode = config.operation_mode;
					obj.native.modbus_active = config.modbus_active;
					await this.setForeignObject(`system.adapter.${this.namespace}`, obj);
				}
			} catch (err: any) {
				writeLog(`[Migration] Failed to save updated config: ${err.message}`, 'error', this);
			}
		}
		// =========================================================

		const ip = config.host;
		const port = config.port || 8889;

		await this.setState('info.connection', { val: false, ack: true });
		writeLog(`Connecting to heat pump at ${ip}:${port}...`, 'info', this);

		if (config.filter_visibility !== false) {
			try {
				this.currentVisibilities = await readAllRaw(this, 3005);
				if (this.isDebugLogActive) {
					writeLog(
						`Successfully loaded ${this.currentVisibilities.length} visibility flags from heat pump.`,
						'debug',
						this,
					);
				}

				// Sonderfall Kühlung (visiIndex 5):
				// Viele Luxtronik-Firmwares melden Visi[5] = 0, sobald cooling_operation_mode auf Aus (0) steht.
				// Prüfe daher Kühl-Betriebsstunden (C0066), Kühlfreigabe (C0146 === 1), aktiven Kühlstatus (BZ === 7),
				// Kühlmodus (P0108) und Kälteenergie (P1135/P1139) — ausdrücklich OHNE C0006!
				if (this.currentVisibilities.length > 5 && this.currentVisibilities[5] === 0) {
					try {
						await delay(this, 200);
						const initValues = await readAllRaw(this, 3004);

						const hasCoolingHours = (initValues[66] ?? 0) > 0;
						const isCoolingActive = (initValues[146] ?? 0) === 1 || initValues[80] === 7;

						let coolingDetected = hasCoolingHours || isCoolingActive;
						let detectReason = hasCoolingHours
							? `cooling hours (${Math.round(initValues[66] / 3600)} h)`
							: 'active cooling state';

						if (!coolingDetected) {
							await delay(this, 200);
							const initParams = await readAllRaw(this, 3003);
							if (initParams.length > 0) {
								this.currentRawParams = initParams;
							}

							const isCoolingModeOn = (initParams[108] ?? 0) > 0;
							const hasCoolingEnergy = (initParams[1135] ?? 0) > 0 || (initParams[1139] ?? 0) > 0;

							if (isCoolingModeOn || hasCoolingEnergy) {
								coolingDetected = true;
								detectReason = isCoolingModeOn ? 'cooling mode enabled (P108)' : 'cooling energy meter';
							}
						}

						if (coolingDetected) {
							this.currentVisibilities[5] = 1;
							writeLog(
								`[Visibility] Heat pump reported Visi[5]=0, but cooling detected via ${detectReason}. Keeping cooling datapoints visible.`,
								'info',
								this,
							);
						}
					} catch (checkErr: any) {
						writeLog(`[Visibility] Optional cooling detection skipped: ${checkErr.message}`, 'debug', this);
					}
				}
			} catch (err: any) {
				writeLog(
					`Could not load visibility flags (Command 3005). Assuming all parameters are visible. Error: ${err.message}`,
					'warn',
					this,
				);
				this.currentVisibilities = [];
			}
		} else {
			this.currentVisibilities = [];
		}

		// Objektbaum beim Start einmalig laden und über alle Cleanup-/Ensure-Schritte teilen
		const adapterObjects = await this.getAdapterObjectsAsync();
		await cleanupStates(this, adapterObjects);
		await cleanupCustomStates(this, adapterObjects);
		await cleanupEmptyFolders(this, adapterObjects);
		await ensureAllObjectsExist(this, adapterObjects);
		await initDecisionLog(this);
		await ensureCustomObjectsExist(this, adapterObjects);

		initAutoBackup(this);
		await this.subscribeStatesAsync('Information.12_SystemInfo.check_firmware');

		const isReadOnly = config.operation_mode === 'readonly';

		if (isReadOnly) {
			writeLog(
				'🔒 Operating Mode: READ-ONLY. All hardware write operations and optimizations are disabled.',
				'info',
				this,
			);
			await this.setState(getDpPath('Regelung_Aktiv'), { val: false, ack: true });
		} else if (config.operation_mode === 'simulation') {
			writeLog(
				'🧪 Operating Mode: SIMULATION / DRY-RUN. Automation rules run live, all hardware writes are blocked and logged to decision_log_json.',
				'info',
				this,
			);
			await this.setState(getDpPath('Regelung_Aktiv'), { val: config.regelung_aktiv === true, ack: true });
		} else if (config.operation_mode === 'modbus') {
			writeLog('⚡ Operating Mode: READ/WRITE WITH MODBUS TCP (Hybrid).', 'info', this);
			await this.setState(getDpPath('Regelung_Aktiv'), { val: config.regelung_aktiv === true, ack: true });
		} else {
			writeLog('✍️ Operating Mode: READ/WRITE WITHOUT MODBUS (Native TCP Port 8889).', 'info', this);
			await this.setState(getDpPath('Regelung_Aktiv'), { val: config.regelung_aktiv === true, ack: true });
		}

		const debugState = await this.getStateAsync(getDpPath('Schreibe_Debug_Log'));
		this.isDebugLogActive = debugState?.val === true;
		setCustomDebug(this.isDebugLogActive, this);

		const cycleTodayState = await this.getStateAsync(getDpPath('write_cycles_today'));
		this.writeCyclesToday = cycleTodayState && typeof cycleTodayState.val === 'number' ? cycleTodayState.val : 0;

		const cycleTotalState = await this.getStateAsync(getDpPath('write_cycles_total'));
		this.writeCyclesTotal = cycleTotalState && typeof cycleTotalState.val === 'number' ? cycleTotalState.val : 0;

		this.scheduleMidnightReset();

		// --- MODBUS HYBRID INITIALISIERUNG (Vor ZIP-Init, PV-Init und updateData!) ---
		this.modbusManager = new ModbusManager(this);
		if (!isReadOnly && config.modbus_active) {
			writeLog('Checking Modbus TCP availability for hybrid operations...', 'info', this);
			await this.modbusManager.checkAvailability();
		}

		if (!isReadOnly) {
			subscribeMotionSensors(this);
			await initPvManagement(this);
		}

		this.subscribeStates('*');

		try {
			await this.updateData();
			if (!isReadOnly && !isSimulationMode(this)) {
				await recoverZipAfterCrash(this);
				await disableHardwareZipTimer(this);
			}
		} catch (error: any) {
			this.log.error(`Initial data retrieval failed (device offline?): ${error.message}`);
		}

		await this.updateAdapterOverrideStates();

		const dpActivateZip = getDpPath('Activate_Zip');
		if (dpActivateZip) {
			await this.setState(dpActivateZip, { val: false, ack: true });
		}

		// Virtual_ZIP_Status nicht blind auf false zurücksetzen, falls der Start offline war oder
		// recoverZipAfterCrash() einen unbestätigten Stopp bewusst auf true belassen hat.
		const dpVirtualZipStatus = getDpPath('Virtual_ZIP_Status');
		if (dpVirtualZipStatus) {
			if (isReadOnly || isSimulationMode(this)) {
				await this.setState(dpVirtualZipStatus, { val: false, ack: true });
			} else {
				const currentVirtualZip = await this.getStateAsync(dpVirtualZipStatus);
				if (!currentVirtualZip || currentVirtualZip.val === null || currentVirtualZip.val === undefined) {
					await this.setState(dpVirtualZipStatus, { val: false, ack: true });
				}
			}
		}

		const dpVirtualZipRemaining = getDpPath('Virtual_ZIP_Remaining_Time');
		if (dpVirtualZipRemaining) {
			await this.setState(dpVirtualZipRemaining, { val: 0, ack: true });
		}

		const rawInterval = this.config.interval;
		let intervalSeconds =
			rawInterval !== undefined && rawInterval !== null && String(rawInterval).trim() !== ''
				? Number(String(rawInterval).trim().replace(',', '.'))
				: 45;

		if (!Number.isFinite(intervalSeconds)) {
			intervalSeconds = 45;
			writeLog(
				`Configured polling interval ('${String(rawInterval)}') is not a valid number. Falling back to 45 seconds.`,
				'warn',
				this,
			);
		} else if (intervalSeconds < 10) {
			intervalSeconds = 10;
			writeLog(
				'Configured polling interval was too short. Forced to minimum threshold of 10 seconds for protection.',
				'warn',
				this,
			);
		} else if (intervalSeconds > 3600) {
			intervalSeconds = 3600;
			writeLog(
				'Configured polling interval exceeded maximum boundary. Restricted to 3600 seconds to prevent overflow issues.',
				'warn',
				this,
			);
		}

		await syncHistoryLogging(this);
		this.heatingCircuitManager = new HeatingCircuitManager(this);
		await this.heatingCircuitManager.init();

		if (config.update_check_active === true) {
			this.setTimeout(() => {
				void checkFirmwareUpdate(this);
			}, 15000);

			const cronString = String(config.update_check_cron || '0 12 * * *').trim();
			try {
				const job = schedule.scheduleJob(cronString, () => {
					this.log.info('Führe geplante Firmware-Update-Prüfung aus (Cron)...');
					void checkFirmwareUpdate(this);
				});
				if (!job) {
					this.log.error(`Ungültiger Cron-Ausdruck für die Firmware-Update-Prüfung: '${cronString}'.`);
				} else {
					this.updateCronJob = job;
				}
			} catch (err: any) {
				this.log.error(`Fehler beim Einrichten des Firmware-Update-Crons (${cronString}): ${err.message}`);
			}
		}

		this.pollingInterval = this.setInterval(async () => {
			try {
				await this.updateData();
			} catch (error: any) {
				this.log.error(`Error during cyclic data retrieval loop: ${error.message}`);
			}
		}, intervalSeconds * 1000);
	}

	/**
	 * Berechnet die Zeit bis Mitternacht und setzt NUR den heutigen Schreibzähler auf 0 zurück.
	 */
	private scheduleMidnightReset(): void {
		const now = new Date();
		const night = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0);
		const msToMidnight = night.getTime() - now.getTime();

		this.midnightTimer = this.setTimeout(() => {
			this.writeCyclesToday = 0;
			void this.setState(getDpPath('write_cycles_today'), { val: 0, ack: true });
			this.scheduleMidnightReset();
		}, msToMidnight);
	}

	/**
	 * Schreibt den aktuellen Takt-Kopplungs- und Adapter-Eingriffsstatus in die eigenen Status-Datenpunkte
	 * für Grafana-Overlays (`cycle_optimization_active`) und das Web Component `luxtronik-cycle-timeline`
	 * (`adapter_override_state`).
	 */
	private async updateAdapterOverrideStates(): Promise<void> {
		try {
			const isCycleOptActive = this.forcedHeatingBoostActive || this.forcedWwOriginalTarget !== null;

			let overrideText = 'Leerlauf / Standard';
			if (this.forcedHeatingBoostActive) {
				switch (this.forcedHeatingReason) {
					case 'CycleOpt-Extend':
						overrideText = '1. Takt-Kopplung (Verlängerung)';
						break;
					case 'CycleOpt-PreHeat':
						overrideText = '1. Takt-Kopplung (Vorheizen)';
						break;
					case 'CycleOpt-AfterWW':
						overrideText = '1. Takt-Kopplung (Nachheizen)';
						break;
					case 'ForcedHeating':
						overrideText = 'Zwangsheizen aktiv';
						break;
					default:
						overrideText = '1. Takt-Kopplung aktiv';
						break;
				}
			} else if (this.forcedWwOriginalTarget !== null) {
				overrideText = '2. Warmwasser-Kopplung';
			} else if (isPvBoostActive(this)) {
				overrideText = '3. PV-Boost aktiv';
			}

			const dpActive = getDpPath('cycle_optimization_active');
			if (dpActive && this.createdStates.has(dpActive)) {
				await this.setStateChangedAsync(dpActive, { val: isCycleOptActive, ack: true });
			}

			const dpState = getDpPath('adapter_override_state');
			if (dpState && this.createdStates.has(dpState)) {
				await this.setStateChangedAsync(dpState, { val: overrideText, ack: true });
			}
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : String(err);
			writeLog(`Error updating adapter override status states: ${msg}`, 'debug', this);
		}
	}

	/**
	 * Synchronizes a single state configuration parameter with the Luxtronik physical controller.
	 * Normalizes numeric inputs (including numeric strings) before applying bounds checks and scaling,
	 * automatically routes via Modbus TCP if hybrid mode is enabled, and propagates hardware write failures.
	 *
	 * @param mappingKey - The unique key identifier within the STATE_MAPPING structure.
	 * @param val - The raw or parsed value to apply.
	 * @returns A promise that resolves only after confirmed transmission and state update.
	 */
	public async syncConfigValue(mappingKey: keyof typeof STATE_MAPPING, val: any): Promise<void> {
		const config = this.config as Record<string, any>;
		if (config.operation_mode === 'readonly') {
			return;
		}
		if (val === undefined || val === null) {
			return;
		}

		const definition = STATE_MAPPING[mappingKey];
		if (!definition) {
			return;
		}

		let normalizedVal: any = val;
		const isTimeOrDateRole =
			definition.role === 'date' ||
			definition.isDurationFormat === true ||
			definition.role === 'value.time' ||
			definition.role === 'value.datetime';

		if (definition.type === 'number' && !isTimeOrDateRole) {
			const numericVal =
				typeof val === 'number'
					? val
					: typeof val === 'string' && val.trim() !== ''
						? Number(val.trim().replace(',', '.'))
						: NaN;
			if (!Number.isFinite(numericVal)) {
				const msg = `syncConfigValue: Refusing to sync invalid/non-finite numeric value (${String(val)}) for ${String(mappingKey)}.`;
				writeLog(msg, 'warn', this);
				throw new Error(msg);
			}
			normalizedVal = numericVal;
		} else if (typeof normalizedVal === 'number' && !Number.isFinite(normalizedVal)) {
			const msg = `syncConfigValue: Refusing to sync non-finite value (${String(val)}) for ${String(mappingKey)}.`;
			writeLog(msg, 'warn', this);
			throw new Error(msg);
		}

		if (typeof normalizedVal === 'number') {
			if (
				(definition.min !== undefined && normalizedVal < definition.min) ||
				(definition.max !== undefined && normalizedVal > definition.max)
			) {
				const msg = `syncConfigValue: Value ${normalizedVal} for '${String(mappingKey)}' is out of allowed bounds (${definition.min ?? '-∞'}..${definition.max ?? '+∞'}). Aborting write.`;
				writeLog(msg, 'warn', this);
				throw new Error(msg);
			}
		}

		if (isSimulationMode(this)) {
			const isDe = config.language === 'de';
			const keyStr = String(mappingKey);
			const labelMap: Record<string, { de: string; en: string; unit: string }> = {
				temperature_hot_water_target: { de: 'Warmwasser-Sollwert', en: 'Hot water target', unit: ' °C' },
				heating_temperature: { de: 'Heizungs-Offset', en: 'Heating offset', unit: ' K' },
				heating_system_circ_pump_voltage_minimal: {
					de: 'HUP-Minimalspannung',
					en: 'HUP min voltage',
					unit: ' V',
				},
				heating_system_circ_pump_voltage_nominal: {
					de: 'HUP-Nominalspannung',
					en: 'HUP nominal voltage',
					unit: ' V',
				},
				heating_curve_end_point: { de: 'Heizkurven-Endpunkt', en: 'Heating curve endpoint', unit: ' °C' },
				heating_curve_parallel_offset: {
					de: 'Heizkurven-Fußpunkt',
					en: 'Heating curve base point',
					unit: ' °C',
				},
			};
			const meta = labelMap[keyStr];
			const displayTarget = meta ? (isDe ? meta.de : meta.en) : keyStr;
			const unit = meta ? meta.unit : '';
			writeLog(`[SIMULATION] Would set ${keyStr} to ${String(normalizedVal)}${unit} (blocked).`, 'info', this);
			await recordDecision(this, {
				rule: 'System',
				outcome: 'simulated',
				channel: 'simulation',
				target: keyStr,
				requestedValue:
					typeof normalizedVal === 'string' ||
					typeof normalizedVal === 'number' ||
					typeof normalizedVal === 'boolean'
						? normalizedVal
						: String(normalizedVal),
				confirmedValue: null,
				summary: isDe
					? `Würde ${displayTarget} auf ${String(normalizedVal)}${unit} setzen.`
					: `Would set ${displayTarget} to ${String(normalizedVal)}${unit}.`,
			});
			return;
		}

		const id = getDpPath(mappingKey);
		const state = await this.getStateAsync(id);

		let appliedFactor = definition.factor;
		if (
			mappingKey === 'heating_system_circ_pump_voltage_nominal' ||
			mappingKey === 'heating_system_circ_pump_voltage_minimal'
		) {
			appliedFactor = config.hup_voltage_factor !== undefined ? Number(config.hup_voltage_factor) : 100;
		}

		let valueToWrite: any = normalizedVal;
		if (typeof valueToWrite === 'boolean') {
			valueToWrite = valueToWrite ? 1 : 0;
		} else if (appliedFactor && typeof normalizedVal === 'number') {
			valueToWrite = normalizedVal * appliedFactor;
		}

		const isRawWrite =
			definition.dataSource === 'raw_parameter' ||
			definition.dataSource === 'raw_value' ||
			(!definition.dataSource && /^\d+$/.test(definition.luxWriteId || ''));
		if (isRawWrite && definition.unit === '°C' && typeof normalizedVal === 'number' && !appliedFactor) {
			valueToWrite = normalizedVal * 10;
		}

		if (typeof valueToWrite === 'number' && !Number.isFinite(valueToWrite)) {
			const msg = `syncConfigValue: Calculated hardware value for ${String(mappingKey)} is not finite (${String(valueToWrite)}). Aborting write.`;
			writeLog(msg, 'warn', this);
			throw new Error(msg);
		}

		const isModbusEnabled = Boolean(
			this.modbusManager &&
			this.modbusManager.isAvailable &&
			config.modbus_active &&
			definition.modbus &&
			config[definition.modbus.configKey] === true &&
			this.modbusManager.supportsWrite(definition.modbus.register, definition.modbus.type === 'coil'),
		);

		const writeId = definition.luxWriteId ? parseInt(definition.luxWriteId, 10) : NaN;
		// hardwareOutOfSync NUR prüfen, wenn der Wert NICHT über Modbus (flüchtiges RAM) läuft!
		const hardwareOutOfSync =
			!isModbusEnabled &&
			!definition.isVirtual &&
			!isNaN(writeId) &&
			writeId < 9000 &&
			this.currentRawParams.length > writeId &&
			this.currentRawParams[writeId] !== Math.round(Number(valueToWrite));

		if (!state || state.val !== normalizedVal || hardwareOutOfSync) {
			if (this.isDebugLogActive) {
				writeLog(
					`Writing value directly into heat pump controller: ${String(mappingKey)} = ${String(normalizedVal)}`,
					'info',
					this,
				);
			}

			const hasModbusTarget = isModbusEnabled && Boolean(definition.modbus);
			const hasNativeTarget = definition.write === true && !isNaN(writeId) && writeId < 9000;
			const needsHardwareWrite = !definition.isVirtual && (hasModbusTarget || hasNativeTarget);

			if (needsHardwareWrite) {
				try {
					if (hasModbusTarget && definition.modbus) {
						const isCoil = definition.modbus.type === 'coil';
						await this.modbusManager.writeRegister(
							definition.modbus.register,
							Number(valueToWrite),
							isCoil,
						);
					} else if (hasNativeTarget) {
						await queueWrite(this, writeId, valueToWrite);
					}
					await this.setState(id, { val: normalizedVal, ack: true });
					await delay(this, 200);
				} catch (err: unknown) {
					const msg = err instanceof Error ? err.message : String(err);
					writeLog(
						`Failed to transmit ${String(mappingKey)} to the heat pump hardware interface: ${msg}`,
						'error',
						this,
					);
					throw err instanceof Error ? err : new Error(msg);
				}
			} else {
				await this.setState(id, { val: normalizedVal, ack: true });
			}
		}
	}

	/**
	 * Safely updates an internal database state value only if the newly supplied value differs from the existing entry.
	 *
	 * @param id - The relative state path ID.
	 * @param val - The updated value to process.
	 * @param ack - Explicit acknowledgment flag status to set.
	 * @returns A promise that resolves when the verification and write operation completes.
	 */
	public async setOwnStateIfDifferent(id: string, val: any, ack = false): Promise<void> {
		try {
			if (val === undefined) {
				return;
			}
			const state = await this.getStateAsync(id);
			if (!state || state.val !== val) {
				await this.setState(id, { val: val, ack: ack });
				if (this.isDebugLogActive) {
					writeLog(`Applying specific update for local state ${id}: ${val}`, 'debug', this);
				}
			}
		} catch (err: any) {
			writeLog(
				`Error occurred during setOwnStateIfDifferent operation for state ${id}: ${err.message}`,
				'error',
				this,
			);
		}
	}

	/**
	 * Prüft, ob das moderne V3.9x Smart Home Interface (SHI) per Modbus TCP aktiv und erreichbar ist.
	 */
	private isShiModbusActive(): boolean {
		const config = this.config as Record<string, any>;
		return Boolean(
			config.operation_mode !== 'readonly' &&
			config.modbus_active &&
			this.modbusManager &&
			this.modbusManager.isAvailable &&
			this.modbusManager.protocolVersion === 'shi' &&
			config.sync_modbus_holding_23 === true,
		);
	}

	/**
	 * Configures fallback factory parameter baselines for the heat pump when in an idle state.
	 *
	 * @returns A promise that resolves when all default configuration tasks resolve.
	 */
	private async setIdleDefaults(): Promise<void> {
		try {
			const config = this.config as Record<string, any>;
			const isPvControlling = isPvBoostActive(this) && !isPvWaitingForCycleEnd(this);

			// Im SHI-Modus verändert der Adapter Endpunkt & Fußpunkt nicht;
			// beide Parameter haben kein flüchtiges SHI-Register -> unnötige EEPROM-Writes vermeiden.
			if (!this.isShiModbusActive()) {
				await this.syncConfigValue('heating_curve_end_point', config.endpunkt ?? 23);
				await this.syncConfigValue('heating_curve_parallel_offset', config.fusspunkt ?? 21.7);
			}

			if (config.hup_optimierung_aktiv === true) {
				await this.syncConfigValue(
					'heating_system_circ_pump_voltage_minimal',
					config.sync_heating_system_circ_pump_voltage_minimal_heating ?? 3,
				);
				await this.syncConfigValue(
					'heating_system_circ_pump_voltage_nominal',
					config.sync_heating_system_circ_pump_voltage_nominal_heating ?? 7,
				);
			}

			const returnHyst = parseFloat(String(config.sync_return_temperature_hysteresis ?? 1.5).replace(',', '.'));
			if (Number.isFinite(returnHyst)) {
				await this.syncConfigValue('returnTemperatureHysteresis', returnHyst);
			}

			const wwHyst = parseFloat(String(config.sync_hotwater_temperature_hysteresis ?? 2.0).replace(',', '.'));
			if (Number.isFinite(wwHyst)) {
				await this.syncConfigValue('hotWaterTemperatureHysteresis', wwHyst);
			}

			await this.syncConfigValue('zip_aktiv', config.zip_aktiv ?? 0);
			await this.syncConfigValue('Heizen_nach_Wasser', config.Heating_after_warmwater ?? false);

			if (isPvControlling) {
				// Kein Umweg über Basiswert -> evaluatePvBoost setzt direkt PV- bzw. Basiswerte ohne Flip-Flop
				const prevBoostActive = this.forcedHeatingBoostActive;
				const prevReason = this.forcedHeatingReason;
				const prevExtendStartTs = this.forcedHeatingExtendStartTs;
				this.forcedHeatingBoostActive = false;
				this.forcedHeatingReason = '';
				this.forcedHeatingExtendStartTs = null;
				try {
					await evaluatePvBoost(this, true);
					this.forcedWwOriginalTarget = null;
				} catch (pvErr: unknown) {
					this.forcedHeatingBoostActive = prevBoostActive;
					this.forcedHeatingReason = prevReason;
					this.forcedHeatingExtendStartTs = prevExtendStartTs;
					throw pvErr;
				}
			} else {
				const baseOffset = parseFloat(String(config.sync_heating_temperature ?? 0).replace(',', '.')) || 0;
				const baseWw =
					parseFloat(String(config.sync_warmwater_target_temperature ?? 54).replace(',', '.')) || 54;
				await this.resetForcedHeatingBoost(false);
				await this.syncConfigValue('heating_temperature', baseOffset);
				await this.syncConfigValue('temperature_hot_water_target', baseWw);
				this.forcedWwOriginalTarget = null;
			}
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : String(err);
			writeLog(`Failed to apply the baseline idle configuration defaults: ${msg}`, 'error', this);
		} finally {
			await this.updateAdapterOverrideStates();
		}
	}

	/**
	 * Prüft, ob die Heizung aktuell generell heizen darf (nicht Aus/Urlaub, nicht Heizgrenze/Frostschutz).
	 *
	 * @param rawValues - Aktuelle Rohwerte (CMD 3004).
	 * @param rawParams - Aktuelle Rohparameter (CMD 3003).
	 * @param isHeatingAllowedByLimit - Ergebnis der konfigurierten Heizgrenzen-Prüfung.
	 * @returns true, wenn Heizen erlaubt ist.
	 */
	private isHeatingAllowed(rawValues: number[], rawParams: number[], isHeatingAllowedByLimit: boolean): boolean {
		if (!isHeatingAllowedByLimit) {
			return false;
		}
		// P0003: 3 = Urlaub, 4 = Aus
		const heatingOpMode = rawParams[3];
		if (heatingOpMode === 3 || heatingOpMode === 4) {
			return false;
		}
		// C0125 (opStateHeating): 0 = Abgesenkt, 1 = Normal, 2 = Heizgrenze, 3 = Aus, 4 = Frostschutz
		const opStateHeating = rawValues[125];
		if (opStateHeating === 2 || opStateHeating === 3 || opStateHeating === 4) {
			return false;
		}
		return true;
	}

	/**
	 * Prüft anhand der Luxtronik-WW-Zeitschaltuhr (P405..P505 = Sperrzeiten),
	 * ob Warmwasser zum angegebenen Zeitpunkt gesperrt ist (inkl. Mitternachts-Übergang).
	 *
	 * @param rawParams - Aktuelle Rohparameter (CMD 3003).
	 * @param targetDate - Zu prüfender Zeitpunkt.
	 * @returns true, wenn zu diesem Zeitpunkt eine WW-Sperrzeit aktiv ist.
	 */
	private isHotWaterLockedAt(rawParams: number[], targetDate: Date): boolean {
		if (!rawParams || rawParams.length <= 505) {
			return false;
		}

		const tableMode = rawParams[405] ?? 0; // 0 = Woche, 1 = 5+2, 2 = Tage (So..Sa)
		const dayOfWeek = targetDate.getDay(); // 0 = Sonntag .. 6 = Samstag
		const prevDayOfWeek = (dayOfWeek + 6) % 7;
		const secOfDay = targetDate.getHours() * 3600 + targetDate.getMinutes() * 60 + targetDate.getSeconds();

		const getBaseIndex = (day: number): number => {
			if (tableMode === 1) {
				return day >= 1 && day <= 5 ? 416 : 426;
			}
			if (tableMode === 2) {
				return 436 + day * 10;
			}
			return 406;
		};

		// 1. Slots des aktuellen Tages prüfen
		const todayBase = getBaseIndex(dayOfWeek);
		for (let i = 0; i < 5; i++) {
			const start = rawParams[todayBase + i * 2];
			const end = rawParams[todayBase + i * 2 + 1];
			if (start === undefined || end === undefined || start === end) {
				continue;
			}
			if (start < end) {
				if (secOfDay >= start && secOfDay < end) {
					return true;
				}
			} else {
				// Sperrzeit über Mitternacht (z.B. 22:00 - 06:00)
				if (secOfDay >= start) {
					return true;
				}
			}
		}

		// 2. Überhängende Mitternachts-Slots des Vortages prüfen
		const prevBase = getBaseIndex(prevDayOfWeek);
		for (let i = 0; i < 5; i++) {
			const start = rawParams[prevBase + i * 2];
			const end = rawParams[prevBase + i * 2 + 1];
			if (start === undefined || end === undefined || start <= end) {
				continue;
			}
			if (secOfDay < end) {
				return true;
			}
		}

		return false;
	}

	/**
	 * Prüft, ob Warmwasser aktuell (leadMinutes = 0) oder in X Minuten freigegeben ist.
	 *
	 * @param rawValues - Aktuelle Rohwerte (CMD 3004).
	 * @param rawParams - Aktuelle Rohparameter (CMD 3003).
	 * @param leadMinutes - Vorschau in Minuten (0 = jetzt sofort, z.B. 25 = Vorheiz-/Verlängerungs-Check).
	 * @returns true, wenn Warmwasser erlaubt ist.
	 */
	private isHotWaterAllowed(rawValues: number[], rawParams: number[], leadMinutes = 0): boolean {
		// P0004: 2 = Party (ignoriert Sperrzeiten), 3 = Urlaub, 4 = Aus
		const wwOpMode = rawParams[4];
		if (wwOpMode === 3 || wwOpMode === 4) {
			return false;
		}
		if (wwOpMode === 2) {
			return true;
		}

		// Sofort-Prüfung: Live-Reglerstatus aus C0124 nutzen (0 = Sperrzeit, 1 = Frei, 3 = Aus)
		if (leadMinutes <= 0) {
			const opStateWw = rawValues[124];
			if (opStateWw !== undefined) {
				return opStateWw !== 0 && opStateWw !== 3;
			}
		}

		const targetDate = new Date(Date.now() + leadMinutes * 60000);
		return !this.isHotWaterLockedAt(rawParams, targetDate);
	}

	/**
	 * Aktiviert eine temporäre Heizungsanhebung (Takt-Optimierung, Takt-Verlängerung, Vorheizen oder Zwangsheizen)
	 * über die Parallelverschiebung (`heating_temperature`) mit automatischem, relativem Offset.
	 * Setzt `forcedHeatingBoostActive` erst nach bestätigtem Schreiben auf die Hardware (nicht im Simulationsmodus).
	 *
	 * @param reason - Optionaler Kontext für das Debug-Log.
	 * @param deltaK - Relative Anhebung in Kelvin über dem Basis-Offset (z.B. Hysterese + 0.5 K).
	 */
	public async activateForcedHeatingBoost(reason = 'CycleOpt', deltaK = 2.0): Promise<void> {
		const config = this.config as Record<string, any>;
		const baseOffset = parseFloat(String(config.sync_heating_temperature ?? 0).replace(',', '.')) || 0;
		const maxAllowedOffset = this.isShiModbusActive() ? 10.0 : 5.0;

		let targetOffset = Math.round((baseOffset + Math.max(0.5, deltaK)) * 10) / 10;
		targetOffset = Math.min(targetOffset, maxAllowedOffset);

		// Aktiven höheren PV-Boost nicht nach unten überschreiben
		if (isPvBoostActive(this)) {
			const currentState = await this.getStateAsync(getDpPath('heating_temperature'));
			if (typeof currentState?.val === 'number' && currentState.val > targetOffset) {
				targetOffset = currentState.val;
			}
		}

		const currentHeatingState = await this.getStateAsync(getDpPath('heating_temperature'));
		if (this.forcedHeatingBoostActive && currentHeatingState?.val === targetOffset) {
			this.forcedHeatingReason = reason;
			await this.updateAdapterOverrideStates();
			return;
		}

		const isSim = isSimulationMode(this);
		const usesModbusHz = Boolean(
			this.modbusManager?.isAvailable && config.modbus_active && config.sync_modbus_holding_23 === true,
		);

		await this.syncConfigValue('heating_temperature', targetOffset);
		await recordDecision(this, {
			rule: reason === 'ForcedHeating' ? 'Action' : 'CycleOpt',
			outcome: isSim ? 'simulated' : 'applied',
			channel: isSim ? 'simulation' : usesModbusHz ? 'modbus' : 'tcp',
			target: 'heating_temperature',
			requestedValue: targetOffset,
			confirmedValue: isSim ? null : targetOffset,
			summary:
				(this.config as unknown as Record<string, unknown>).language === 'de'
					? `${isSim ? 'Würde Heiztakt anheben' : 'Heiztakt angehoben'} (${reason}): Parallelverschiebung auf +${targetOffset} K.`
					: `${isSim ? 'Would boost heating cycle' : 'Heating cycle boosted'} (${reason}): Offset set to +${targetOffset} K.`,
			metrics: { deltaK: deltaK ?? 0, targetOffset },
		});

		if (!isSim) {
			this.forcedHeatingBoostActive = true;
			this.forcedHeatingReason = reason;
			await this.updateAdapterOverrideStates();
		}

		if (this.isDebugLogActive) {
			writeLog(
				`[${reason}] ${isSim ? '[SIMULATION] Would set' : 'Setting'} dynamic heating offset to +${targetOffset} K (base: ${baseOffset} K, delta: +${deltaK} K, SHI: ${this.isShiModbusActive()}).`,
				'info',
				this,
			);
		}
	}

	/**
	 * Setzt eine aktive temporäre Heizungsanhebung sauber auf den Basis-Offset zurück
	 * und stellt einen eventuell aktiven PV-Boost wieder her.
	 * Löscht `forcedHeatingBoostActive` nur bei bestätigtem Rückschreiben.
	 *
	 * @param reapplyPv - Stellt bei aktivem PV-Boost dessen Sollwert im Anschluss sofort wieder her.
	 */
	public async resetForcedHeatingBoost(reapplyPv = true): Promise<void> {
		if (!this.forcedHeatingBoostActive) {
			this.forcedHeatingExtendStartTs = null;
			return;
		}
		const prevReason = this.forcedHeatingReason;
		const prevExtendStartTs = this.forcedHeatingExtendStartTs;

		if (reapplyPv && isPvBoostActive(this) && !isPvWaitingForCycleEnd(this)) {
			this.forcedHeatingBoostActive = false;
			this.forcedHeatingReason = '';
			this.forcedHeatingExtendStartTs = null;
			try {
				await evaluatePvBoost(this, true);
				await this.updateAdapterOverrideStates();
				return;
			} catch (err: unknown) {
				this.forcedHeatingBoostActive = true;
				this.forcedHeatingReason = prevReason;
				this.forcedHeatingExtendStartTs = prevExtendStartTs;
				await this.updateAdapterOverrideStates();
				throw err;
			}
		}

		const config = this.config as Record<string, any>;
		const baseOffset = parseFloat(String(config.sync_heating_temperature ?? 0).replace(',', '.')) || 0;

		await this.syncConfigValue('heating_temperature', baseOffset);
		this.forcedHeatingBoostActive = false;
		this.forcedHeatingReason = '';
		this.forcedHeatingExtendStartTs = null;
		await this.updateAdapterOverrideStates();

		if (this.isDebugLogActive) {
			writeLog(`[CycleOpt] Resetting temporary heating offset back to ${baseOffset} K.`, 'info', this);
		}
	}

	/**
	 * Stößt die Warmwasserbereitung am Ende eines Heiztakts bzw. einer Takt-Verlängerung
	 * durch temporäre Sollwert-Überhöhung an, damit der Verdichter nahtlos ohne Stopp umschaltet.
	 *
	 * @param config - Aktuelle Adapter-Konfiguration.
	 * @param wwSoll - Aktueller Warmwasser-Sollwert (°C).
	 * @param wwIst - Aktuelle Warmwasser-Isttemperatur (°C).
	 * @param wwHysterese - Aktuelle Warmwasser-Hysterese (K).
	 */
	private async triggerForcedHotWaterCoupling(
		config: Record<string, any>,
		wwSoll: number,
		wwIst: number,
		wwHysterese: number,
	): Promise<void> {
		const fallbackWw = parseFloat(String(config.sync_warmwater_target_temperature ?? 54).replace(',', '.')) || 54;
		const nextOriginalTarget = config.idle_defaults_aktiv === true ? fallbackWw : wwSoll;

		// Niemals unter den aktuellen Sollwert absenken
		let forceSoll = Math.max(wwSoll, wwIst + wwHysterese + 1.5);

		if (isPvBoostActive(this)) {
			const boostWw = parseFloat(String(config.pv_boost_ww ?? 0).replace(',', '.')) || 0;
			const pvTarget = fallbackWw + boostWw;
			forceSoll = Math.max(forceSoll, pvTarget);
		}

		forceSoll = Math.min(70, Math.max(30, Math.round(forceSoll * 10) / 10));

		const isSim = isSimulationMode(this);
		const usesModbusWw = Boolean(
			this.modbusManager?.isAvailable && config.modbus_active && config.sync_modbus_holding_5 === true,
		);

		await this.syncConfigValue('temperature_hot_water_target', forceSoll);
		await recordDecision(this, {
			rule: 'CycleOpt',
			outcome: isSim ? 'simulated' : 'applied',
			channel: isSim ? 'simulation' : usesModbusWw ? 'modbus' : 'tcp',
			target: 'temperature_hot_water_target',
			requestedValue: forceSoll,
			confirmedValue: isSim ? null : forceSoll,
			summary:
				(this.config as unknown as Record<string, unknown>).language === 'de'
					? `${isSim ? 'Würde Warmwasser ankoppeln' : 'Warmwasser angekoppelt'}: Zieltemperatur temporär auf ${forceSoll} °C.`
					: `${isSim ? 'Would couple hot water' : 'Hot water coupled'}: Target temporarily set to ${forceSoll} °C.`,
		});
		if (!isSim && this.forcedWwOriginalTarget === null) {
			this.forcedWwOriginalTarget = nextOriginalTarget;
		}
		await this.updateAdapterOverrideStates();
	}

	/**
	 * Setzt eine temporäre WW-Anhebung (z.B. durch forceSoll) nach dem WW-Takt zurück,
	 * ohne einen aktiven PV-Boost unnötig umzuschalten.
	 * Löscht `forcedWwOriginalTarget` erst nach bestätigtem Schreiben.
	 *
	 * @param reapplyPv - Ob ein aktiver PV-Boost anschließend erneut angewendet werden soll.
	 */
	private async restoreForcedWwTarget(reapplyPv = true): Promise<void> {
		const config = this.config as Record<string, any>;
		const fallbackWw = parseFloat(String(config.sync_warmwater_target_temperature ?? 54).replace(',', '.')) || 54;
		const targetWw = this.forcedWwOriginalTarget ?? fallbackWw;

		if (reapplyPv && isPvBoostActive(this) && !isPvWaitingForCycleEnd(this)) {
			await evaluatePvBoost(this, true);
			this.forcedWwOriginalTarget = null;
			await this.updateAdapterOverrideStates();
			return;
		}

		await this.syncConfigValue('temperature_hot_water_target', targetWw);
		this.forcedWwOriginalTarget = null;
		await this.updateAdapterOverrideStates();
	}

	/**
	 * Prüft, ob der aktuelle Betriebszustand (WP_BZ_akt) mindestens `minutes` Minuten anliegt.
	 *
	 * @param minutes - Mindestdauer in Minuten.
	 * @param rawValues - Optionale Rohwerte (CMD 3004) zur Auswertung der Verweildauer (Index 120).
	 * @returns true, wenn die letzte Änderung mindestens `minutes` Minuten zurückliegt.
	 */
	private async istBetriebszustandAelterAls(minutes: number, rawValues: number[] = []): Promise<boolean> {
		try {
			const controllerSec = rawValues[120];
			if (typeof controllerSec === 'number' && controllerSec > 0 && controllerSec / 60 >= minutes) {
				return true;
			}
			const state = await this.getStateAsync(getDpPath('WP_BZ_akt'));
			const lastChange = state?.lc ?? 0;
			return (Date.now() - lastChange) / 60000 >= minutes;
		} catch {
			return false;
		}
	}

	/**
	 * Primary intelligent engine analyzing live telemetry values to execute continuous performance optimizations.
	 * Manages dynamic heating curves, anti-cycling protective delays, running-cycle extension to DHW windows,
	 * and voltage scaling algorithms.
	 *
	 * @param rawValues - Current live telemetry values array from command 3004.
	 * @param rawParams - Current raw parameters array from command 3003.
	 * @returns A promise that resolves when the execution cycle finishes.
	 */
	private async runOptimizationSchedule(rawValues: number[] = [], rawParams: number[] = []): Promise<void> {
		try {
			const config = this.config as Record<string, any>;
			if (config.operation_mode === 'readonly') {
				return;
			}

			// Regelung benötigt zwingend frische Live-Telemetrie aus CMD 3004
			if (rawValues.length === 0) {
				writeLog('Skipping optimization schedule: No fresh live telemetry (CMD 3004) available.', 'warn', this);
				return;
			}

			const effectiveParams = rawParams.length > 0 ? rawParams : this.currentRawParams;
			const bzState = await this.getStateAsync(getDpPath('WP_BZ_akt'));
			const bzVal =
				rawValues[80] !== undefined
					? String(rawValues[80])
					: bzState && bzState.val !== null
						? String(bzState.val).trim()
						: '';

			const regelungAktivState = await this.getStateAsync(getDpPath('Regelung_Aktiv'));
			const isRegelungAktiv = regelungAktivState?.val === true;

			const istHeizen = bzVal === '0';
			const istWarmwasser = bzVal === '1';
			const istAbtauen = bzVal === '4';
			const istLeerlauf = bzVal === '5';

			if (!istHeizen && !istWarmwasser && !istLeerlauf && !istAbtauen) {
				return;
			}

			if (bzVal !== this.lastBzVal) {
				if (istLeerlauf) {
					if (config.idle_defaults_aktiv === true) {
						await this.setIdleDefaults();
					} else {
						if (this.forcedHeatingBoostActive) {
							await this.resetForcedHeatingBoost();
						}
						if (this.forcedWwOriginalTarget !== null) {
							await this.restoreForcedWwTarget();
						}
					}
				} else if (istHeizen) {
					if (
						this.lastBzVal === '1' &&
						(config.idle_defaults_aktiv === true || this.forcedWwOriginalTarget !== null)
					) {
						await this.restoreForcedWwTarget();
					}

					if (config.zip_optimierung_aktiv === true) {
						await this.syncConfigValue('zip_aktiv', config.zip_aktiv ?? 0);
					}
					if (config.hup_optimierung_aktiv === true) {
						await this.syncConfigValue(
							'heating_system_circ_pump_voltage_minimal',
							config.sync_heating_system_circ_pump_voltage_minimal_heating ?? 3,
						);
						await this.syncConfigValue(
							'heating_system_circ_pump_voltage_nominal',
							config.sync_heating_system_circ_pump_voltage_nominal_heating ?? 7,
						);
					}
					if (isRegelungAktiv && this.forcedHeatingReason !== 'CycleOpt-Extend') {
						await this.syncConfigValue('Heizen_nach_Wasser', config.Heating_after_warmwater ?? false);
					}
				} else if (istWarmwasser) {
					const nachWasserTransition = await this.getStateAsync(getDpPath('Heizen_nach_Wasser'));
					if (!nachWasserTransition?.val && this.forcedHeatingBoostActive) {
						await this.resetForcedHeatingBoost();
					}
					if (config.zip_optimierung_aktiv === true) {
						const mode = config.zip_control_mode || 'controller';
						const actors = config.actors || [];
						const validActors = actors.filter(
							(a: any) => a.zip_external_relay_id && a.zip_external_relay_id.trim() !== '',
						);

						const canRunWearFree =
							(mode === 'actor' && validActors.length > 0) ||
							(mode === 'modbus' && this.modbusManager?.isAvailable);

						if (canRunWearFree) {
							if (this.isDebugLogActive) {
								this.log.debug(
									`[ZIP] Wear-free mode (${mode}) active. Starting circulation synchronous to hot water generation.`,
								);
							}
							await this.syncConfigValue('zip_aktiv', config.zip_aktiv_ww ?? 120);
							await this.setOwnStateIfDifferent(getDpPath('Activate_Zip'), true, false);
						}
					}

					if (config.hup_optimierung_aktiv === true) {
						await this.syncConfigValue(
							'heating_system_circ_pump_voltage_minimal',
							config.sync_heating_system_circ_pump_voltage_minimal_water ?? 3,
						);
						await this.syncConfigValue(
							'heating_system_circ_pump_voltage_nominal',
							config.sync_heating_system_circ_pump_voltage_nominal_water ?? 10,
						);
					}
				}
				this.lastBzVal = bzVal;
			}

			const [
				wwSollState,
				wwTargetParamState,
				wwIstState,
				ruecklaufState,
				spreizungState,
				vd1State,
				wwHystereseState,
				ruecklaufSollState,
				currentHupVoltState,
				heizenHystereseState,
				nachWasserState,
				mitteltempState,
				thresholdHeatingLimitState,
				heatingLimitState,
				aelterAls10,
				aelterAls3,
			] = await Promise.all([
				this.getStateAsync(getDpPath('Wamwassertemperatur_Soll')),
				this.getStateAsync(getDpPath('temperature_hot_water_target')),
				this.getStateAsync(getDpPath('Wamwassertemperatur_Ist')),
				this.getStateAsync(getDpPath('temperature_return')),
				this.getStateAsync(getDpPath('spreizung_vorlauf_ruecklauf')),
				this.getStateAsync(getDpPath('VD1out')),
				this.getStateAsync(getDpPath('hotWaterTemperatureHysteresis')),
				this.getStateAsync(getDpPath('temperature_target_return')),
				this.getStateAsync(getDpPath('heating_system_circ_pump_voltage_nominal')),
				this.getStateAsync(getDpPath('returnTemperatureHysteresis')),
				this.getStateAsync(getDpPath('Heizen_nach_Wasser')),
				this.getStateAsync(getDpPath('Mitteltemperatur')),
				this.getStateAsync(getDpPath('thresholdHeatingLimit')),
				this.getStateAsync(getDpPath('heatingLimit')),
				this.istBetriebszustandAelterAls(10, rawValues),
				this.istBetriebszustandAelterAls(3, rawValues),
			]);

			const wwSoll =
				typeof wwSollState?.val === 'number' && Number.isFinite(wwSollState.val)
					? wwSollState.val
					: typeof wwTargetParamState?.val === 'number' && Number.isFinite(wwTargetParamState.val)
						? wwTargetParamState.val
						: rawValues[18] !== undefined
							? rawValues[18] / 10
							: effectiveParams[105] !== undefined
								? effectiveParams[105] / 10
								: null;
			const wwIst =
				typeof wwIstState?.val === 'number' && Number.isFinite(wwIstState.val)
					? wwIstState.val
					: rawValues[17] !== undefined
						? rawValues[17] / 10
						: null;
			const ruecklauf =
				typeof ruecklaufState?.val === 'number' && Number.isFinite(ruecklaufState.val)
					? ruecklaufState.val
					: rawValues[11] !== undefined
						? rawValues[11] / 10
						: null;
			const ruecklaufSoll =
				typeof ruecklaufSollState?.val === 'number' && Number.isFinite(ruecklaufSollState.val)
					? ruecklaufSollState.val
					: rawValues[12] !== undefined
						? rawValues[12] / 10
						: null;
			const spreizung =
				typeof spreizungState?.val === 'number' && Number.isFinite(spreizungState.val)
					? spreizungState.val
					: rawValues[10] !== undefined && rawValues[11] !== undefined
						? (rawValues[10] - rawValues[11]) / 10
						: null;

			const vd1 =
				vd1State?.val !== undefined && vd1State?.val !== null
					? vd1State.val === 1 || vd1State.val === true || String(vd1State.val).toLowerCase() === 'true'
					: rawValues[44] === 1;

			const wwHysterese =
				typeof wwHystereseState?.val === 'number' && Number.isFinite(wwHystereseState.val)
					? wwHystereseState.val
					: effectiveParams[74] !== undefined
						? effectiveParams[74] / 10
						: 2.0;
			const currentHupVolt =
				typeof currentHupVoltState?.val === 'number' && Number.isFinite(currentHupVoltState.val)
					? currentHupVoltState.val
					: 7.0;
			const heizenHysterese =
				typeof heizenHystereseState?.val === 'number' && Number.isFinite(heizenHystereseState.val)
					? heizenHystereseState.val
					: effectiveParams[88] !== undefined
						? effectiveParams[88] / 10
						: 1.5;
			const mitteltemperatur =
				typeof mitteltempState?.val === 'number' && Number.isFinite(mitteltempState.val)
					? mitteltempState.val
					: rawValues[16] !== undefined
						? rawValues[16] / 10
						: 0;
			const thresholdHeatingLimit =
				typeof thresholdHeatingLimitState?.val === 'number' && Number.isFinite(thresholdHeatingLimitState.val)
					? thresholdHeatingLimitState.val
					: effectiveParams[700] !== undefined
						? effectiveParams[700] / 10
						: 15;

			const isHeatingLimitEnabled =
				heatingLimitState?.val !== undefined && heatingLimitState?.val !== null
					? heatingLimitState.val === 1 ||
						heatingLimitState.val === true ||
						String(heatingLimitState.val) === '1' ||
						String(heatingLimitState.val).toLowerCase() === 'true'
					: effectiveParams[699] === 1;

			const nachWasser = Boolean(nachWasserState?.val);

			const isHeatingAllowedByLimit = !isHeatingLimitEnabled || mitteltemperatur < thresholdHeatingLimit;
			const heatingAllowed = this.isHeatingAllowed(rawValues, effectiveParams, isHeatingAllowedByLimit);
			const wwAllowedNow = this.isHotWaterAllowed(rawValues, effectiveParams, 0);
			const wwAllowedSoon = this.isHotWaterAllowed(rawValues, effectiveParams, WW_LEAD_PREVIEW_MIN);
			const dynamicDeltaK = Math.round((heizenHysterese + 0.5) * 10) / 10;

			if (istHeizen) {
				const isCycleExtendActive =
					this.forcedHeatingBoostActive && this.forcedHeatingReason === 'CycleOpt-Extend';

				if (aelterAls10 && vd1) {
					// Start-Boosts (PreHeat / AfterWW / ForcedHeating) nach 10 Min. zurücksetzen,
					// eine aktiv laufende Takt-Verlängerung bis zur WW-Freigabe aber nicht abbrechen.
					if (!isCycleExtendActive) {
						await this.resetForcedHeatingBoost();
					}
					if (spreizung !== null) {
						this.lastPumpOptimization = await handleHupOptimization(
							this,
							istHeizen,
							spreizung,
							currentHupVolt,
							this.lastPumpOptimization,
						);
					}
				}

				if (isRegelungAktiv && ruecklauf !== null && ruecklaufSoll !== null) {
					const hasValidWwNeed =
						wwSoll !== null && wwIst !== null && wwIst >= 5 && wwIst <= 85 && wwSoll - wwIst > 2;
					const rlZielErreicht = ruecklauf >= ruecklaufSoll + heizenHysterese - 0.1;
					const rlKurzVorEnde = ruecklauf >= ruecklaufSoll + heizenHysterese - CYCLE_EXTEND_APPROACH_MARGIN_K;
					const extendExpired =
						this.forcedHeatingExtendStartTs !== null &&
						Date.now() - this.forcedHeatingExtendStartTs >= MAX_CYCLE_EXTEND_MS;

					if (isCycleExtendActive) {
						// Aktive Takt-Verlängerung: Sobald WW-Sperrzeit endet -> direkt WW anstoßen & Offset zurücksetzen
						if (wwAllowedNow && hasValidWwNeed && wwSoll !== null && wwIst !== null) {
							await this.syncConfigValue('Heizen_nach_Wasser', false);
							await this.triggerForcedHotWaterCoupling(config, wwSoll, wwIst, wwHysterese);
							await this.resetForcedHeatingBoost();
							if (this.isDebugLogActive) {
								writeLog(
									`[CycleOpt-Extend] DHW window opened (WW: ${wwIst}/${wwSoll}°C). Seamless handover to DHW triggered.`,
									'info',
									this,
								);
							}
						} else if (extendExpired || !wwAllowedSoon || !hasValidWwNeed || !heatingAllowed || !vd1) {
							if (this.isDebugLogActive) {
								writeLog(
									`[CycleOpt-Extend] Ending heating cycle extension (expired=${extendExpired}, wwSoon=${wwAllowedSoon}, wwNeed=${hasValidWwNeed}, heatingAllowed=${heatingAllowed}, vd1=${vd1}).`,
									'info',
									this,
								);
							}
							await this.resetForcedHeatingBoost();
						}
					} else {
						if (rlZielErreicht) {
							// Nach 3 Min. (Umschalt-Spike nach WW vorbei): Heizziel erreicht -> nicht nachheizen!
							if (aelterAls3) {
								await this.syncConfigValue('Heizen_nach_Wasser', false);
							}

							if (aelterAls3 && wwAllowedNow && hasValidWwNeed && wwSoll !== null && wwIst !== null) {
								await this.triggerForcedHotWaterCoupling(config, wwSoll, wwIst, wwHysterese);
							}
						}

						// Takt-Verlängerung im laufenden Heizbetrieb:
						// Endet ein laufender Heiztakt kurz vor Ablauf einer WW-Sperrzeit (<= 25 Min.),
						// wird der Rücklauf-Sollwert sanft über die Parallelverschiebung angehoben,
						// bis WW freigegeben ist und nahtlos ohne Verdichter-Stopp übernimmt.
						if (
							aelterAls3 &&
							vd1 &&
							heatingAllowed &&
							rlKurzVorEnde &&
							!wwAllowedNow &&
							wwAllowedSoon &&
							hasValidWwNeed
						) {
							await this.syncConfigValue('Heizen_nach_Wasser', false);
							await this.activateForcedHeatingBoost('CycleOpt-Extend', dynamicDeltaK);
							if (!isSimulationMode(this)) {
								this.forcedHeatingExtendStartTs = Date.now();
							}
							if (this.isDebugLogActive) {
								writeLog(
									`[CycleOpt-Extend] Extending running heating cycle until DHW lock ends (RL: ${ruecklauf}/${ruecklaufSoll}°C, WW: ${wwIst}/${wwSoll}°C, Offset: +${dynamicDeltaK}K).`,
									'info',
									this,
								);
							}
						} else if (!rlZielErreicht && !nachWasser && config.Heating_after_warmwater === true) {
							await this.syncConfigValue('Heizen_nach_Wasser', true);
						}
					}
				} else if (!isRegelungAktiv && isCycleExtendActive) {
					await this.resetForcedHeatingBoost();
				}
			}

			if (istWarmwasser) {
				// Sobald WW mit aktivem Verdichter läuft, ist die Hysterese-Schwelle überwunden ->
				// Start-Impuls sofort auf das echte Ziel zurücksetzen (auch bei 5-Min.-Polling sicher).
				if (vd1 && this.forcedWwOriginalTarget !== null) {
					await this.restoreForcedWwTarget();
				}

				if (nachWasser && isRegelungAktiv && heatingAllowed) {
					await this.activateForcedHeatingBoost('CycleOpt-AfterWW', dynamicDeltaK);
				}
			}

			if (istLeerlauf) {
				if (config.zip_optimierung_aktiv === true) {
					const wwBelowThreshold = wwIst !== null && wwSoll !== null && wwIst <= wwSoll - wwHysterese;
					const rlBelowThreshold =
						ruecklauf !== null && ruecklaufSoll !== null && ruecklauf <= ruecklaufSoll - heizenHysterese;
					if (wwBelowThreshold || rlBelowThreshold) {
						await stopZipAndDeaeration(this);
					}
				}

				if (
					isRegelungAktiv &&
					wwIst !== null &&
					wwSoll !== null &&
					ruecklauf !== null &&
					ruecklaufSoll !== null
				) {
					if (
						wwAllowedSoon &&
						heatingAllowed &&
						wwSoll - wwIst >= wwHysterese - 1.5 &&
						ruecklauf <= ruecklaufSoll
					) {
						if (this.isDebugLogActive) {
							writeLog(
								`[CycleOpt] Pre-starting heating before WW (WW: ${wwIst}/${wwSoll}°C, Hyst: ${wwHysterese}K, RL: ${ruecklauf}/${ruecklaufSoll}°C, Offset: +${dynamicDeltaK}K).`,
								'info',
								this,
							);
						}
						await this.activateForcedHeatingBoost('CycleOpt-PreHeat', dynamicDeltaK);
					} else if (this.forcedHeatingBoostActive && this.forcedHeatingReason === 'CycleOpt-PreHeat') {
						await this.resetForcedHeatingBoost();
					}
				}
			}
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : String(err);
			writeLog(`Error occurred during runOptimizationSchedule loop execution: ${msg}`, 'error', this);
		} finally {
			await this.updateAdapterOverrideStates();
		}
	}

	/**
	 * Fetches, parses, converts types, and populates live data registries over the configured TCP socket.
	 * Dispatches calculation and history logging subroutines accordingly.
	 *
	 * @returns A promise that resolves when the internal update registers conclude.
	 */
	private async updateData(): Promise<void> {
		if (this.updateRunning) {
			return;
		}

		if (this.isWriting) {
			if (this.isDebugLogActive) {
				this.log.debug('Skipping read cycle because a write operation is currently in progress.');
			}
			return;
		}

		this.updateRunning = true;
		try {
			let rawParams: number[] = [];
			let rawValues: number[] = [];
			let paramReadError = '';
			let valueReadError = '';

			this.isReadingRaw = true;
			try {
				try {
					rawParams = await readAllRaw(this, 3003);
					if (rawParams.length > 0) {
						this.currentRawParams = rawParams;
					}
				} catch (err: unknown) {
					paramReadError = err instanceof Error ? err.message : String(err);
					this.log.debug(`Raw parameter acquisition response error (Command 3003): ${paramReadError}`);
				}

				await delay(this, 200);

				try {
					rawValues = await readAllRaw(this, 3004);
				} catch (err: unknown) {
					valueReadError = err instanceof Error ? err.message : String(err);
					this.log.debug(`Raw telemetry value acquisition response error (Command 3004): ${valueReadError}`);
				}
			} finally {
				this.isReadingRaw = false;
			}

			const hasRawParams = rawParams.length > 0;
			const hasRawValues = rawValues.length > 0;

			if (!hasRawParams && !hasRawValues) {
				throw new Error(
					`No telemetry or parameter data received from heat pump (${valueReadError || paramReadError || 'empty response'}).`,
				);
			}

			const config = this.config as Record<string, any>;

			// Optionale ZWE-Heizstab-Energie (P1059, Faktor 0.1 -> kWh) für WebUI-Parität
			const effectiveParamsForZwe = hasRawParams ? rawParams : this.currentRawParams;
			const includeZweInHeating = config.include_zwe_in_heating_energy === true;
			const zweEnergyKwh =
				includeZweInHeating &&
				typeof effectiveParamsForZwe[1059] === 'number' &&
				Number.isFinite(effectiveParamsForZwe[1059]) &&
				effectiveParamsForZwe[1059] > 0
					? Math.round((effectiveParamsForZwe[1059] / 10) * 100) / 100
					: 0;

			// readAllRegisters() prüft bei zuvor offline befindlichem Modbus intern mit Backoff auf Erreichbarkeit
			const modbusData =
				config.modbus_active && this.modbusManager ? await this.modbusManager.readAllRegisters() : null;

			if (hasRawValues) {
				this.errorCount = 0;
				this.telemetryErrorCount = 0;
				this.offlineNotified = false;
				await this.setStateChangedAsync('info.connection', { val: true, ack: true });
				await this.setState('info.lastUpdate', { val: new Date().toLocaleString('de-DE'), ack: true });
			} else {
				this.telemetryErrorCount++;
				this.errorCount++;
				writeLog(
					`Partial poll (${this.telemetryErrorCount}/${this.MAX_ERRORS}): Parameters (CMD 3003) loaded, but live telemetry (CMD 3004) failed (${valueReadError || 'empty response'}). Updating parameter display states only and skipping control/optimization.`,
					'warn',
					this,
				);
				if (this.telemetryErrorCount >= this.MAX_ERRORS) {
					await this.setStateChangedAsync('info.connection', { val: false, ack: true });
					if (!this.offlineNotified) {
						this.offlineNotified = true;
						const msg =
							'Heat pump live telemetry (CMD 3004) repeatedly unavailable. Flagging connection status as disconnected and pausing control.';
						writeLog(msg, 'warn', this);
						sendTelegramNotification(this, msg);
					}
				}
			}

			const statePromises: Promise<any>[] = [];

			for (const [key, definition] of Object.entries(STATE_MAPPING)) {
				if (definition.isVirtual || key === 'thermalenergy_total' || key === 'energy_total') {
					continue;
				}

				if (!isStateEnabled(key, definition, config, this.currentVisibilities)) {
					continue;
				}

				const luxId = definition.luxWriteId || key;
				let value: any = undefined;

				let appliedFactor = definition.factor;
				if (
					key === 'heating_system_circ_pump_voltage_nominal' ||
					key === 'heating_system_circ_pump_voltage_minimal'
				) {
					appliedFactor = config.hup_voltage_factor !== undefined ? Number(config.hup_voltage_factor) : 100;
				}

				if (definition.dataSource) {
					switch (definition.dataSource) {
						case 'raw_parameter':
							value = hasRawParams ? rawParams[parseInt(luxId, 10)] : undefined;
							if (value !== undefined) {
								if (appliedFactor) {
									value /= appliedFactor;
								} else if (definition.unit === '°C') {
									value /= 10;
								}
							}
							break;
						case 'raw_value':
							value = hasRawValues ? rawValues[parseInt(luxId, 10)] : undefined;
							if (value !== undefined) {
								if (appliedFactor) {
									value /= appliedFactor;
								} else if (definition.unit === '°C') {
									value /= 10;
								}
							}
							break;
						case 'parameter':
						case 'value':
						case 'additional':
							value = undefined;
							break;
					}
				} else {
					if (/^\d+$/.test(luxId)) {
						const idx = parseInt(luxId, 10);
						const isParam = definition.folder.startsWith('Settings');
						value = isParam
							? hasRawParams
								? rawParams[idx]
								: undefined
							: hasRawValues
								? rawValues[idx]
								: undefined;
						if (value !== undefined) {
							if (appliedFactor) {
								value /= appliedFactor;
							} else if (definition.unit === '°C') {
								value /= 10;
							}
						}
					} else {
						value = undefined;
					}
				}

				// =========================================================
				// MODBUS LIVE-SYNC (Aktualisiert alle aktivierten Modbus-Werte)
				// =========================================================
				if (
					modbusData &&
					config.modbus_active &&
					definition.modbus &&
					config[definition.modbus.configKey] === true
				) {
					const reg = definition.modbus.register;
					if (definition.modbus.type === 'holding' && modbusData.holdings[reg] !== undefined) {
						value = modbusData.holdings[reg];
						if (appliedFactor) {
							value /= appliedFactor;
						} else if (definition.unit === '°C') {
							value /= 10;
						}
					} else if (definition.modbus.type === 'coil' && modbusData.coils[reg] !== undefined) {
						value = modbusData.coils[reg] ? 1 : 0;
					}
				}
				// =========================================================

				if (value !== undefined && typeof value === 'number' && (appliedFactor || definition.unit === '°C')) {
					value = Math.round(value * 100) / 100;
				}

				// Optionale ZWE-Addition (P1059) für Heizungs-Strom & -Wärmemenge (1:1 Direktstrom)
				if (
					zweEnergyKwh > 0 &&
					typeof value === 'number' &&
					(key === 'energy_heating' || key === 'thermalenergy_heating')
				) {
					value = Math.round((value + zweEnergyKwh) * 100) / 100;
				}

				if (value !== undefined) {
					if (definition.type === 'number' && typeof value === 'string') {
						value =
							value.toLowerCase() === 'ein' ? 1 : value.toLowerCase() === 'aus' ? 0 : parseFloat(value);
					} else if (definition.type === 'boolean') {
						value =
							value === true ||
							value === 1 ||
							String(value).toLowerCase() === 'ein' ||
							String(value).toLowerCase() === 'true';
					} else if (definition.type === 'json' && typeof value === 'object') {
						value = JSON.stringify(value);
					}

					let finalSeconds = Number(value);
					if (definition.isDurationFormat && key === 'Time_WPein_akt' && finalSeconds === 1) {
						finalSeconds = 0;
					}

					if (definition.isDurationFormat) {
						value = formatTimerSecondsToTime(finalSeconds);
					} else if (definition.role && ['value.datetime', 'value.time', 'date'].includes(definition.role)) {
						const totalSeconds = typeof value === 'number' ? value : parseInt(value as string, 10);
						if (!isNaN(totalSeconds) && totalSeconds >= 0) {
							if (totalSeconds < 86400) {
								const h = Math.floor(totalSeconds / 3600)
									.toString()
									.padStart(2, '0');
								const m = Math.floor((totalSeconds % 3600) / 60)
									.toString()
									.padStart(2, '0');
								value = `${h}:${m}`;
							} else {
								value = new Date(totalSeconds * 1000).toISOString().replace('T', ' ').substring(0, 19);
							}
						}
					}

					let targetIoBrokerType = definition.type === 'json' ? 'string' : definition.type;

					if (definition.role && ['value.datetime', 'value.time', 'date'].includes(definition.role)) {
						targetIoBrokerType = 'string';
					}

					if (targetIoBrokerType === 'string' && typeof value !== 'string') {
						value = String(value);
					} else if (targetIoBrokerType === 'number' && typeof value !== 'number') {
						value = Number(value);
					} else if (targetIoBrokerType === 'boolean' && typeof value !== 'boolean') {
						value = Boolean(value);
					}

					const stateId = `${definition.folder}.${key}`;
					const isEnergyCounter =
						typeof value === 'number' &&
						!definition.write &&
						definition.unit === 'kWh' &&
						key.toLowerCase().includes('energy');

					if (isEnergyCounter) {
						statePromises.push(
							(async () => {
								const oldState = await this.getStateAsync(stateId);
								if (oldState && typeof oldState.val === 'number' && value < oldState.val) {
									const nextStreak = (this.energyResetStreaks.get(stateId) ?? 0) + 1;
									if (nextStreak < ENERGY_RESET_CONFIRM_POLLS) {
										this.energyResetStreaks.set(stateId, nextStreak);
										writeLog(
											`Ignored transient energy counter drop for '${stateId}' (${oldState.val} -> ${value} kWh, ${nextStreak}/${ENERGY_RESET_CONFIRM_POLLS}).`,
											'debug',
											this,
										);
										return;
									}
									this.energyResetStreaks.delete(stateId);
									writeLog(
										`Confirmed energy counter reset for '${stateId}' (${oldState.val} -> ${value} kWh). Applying new value.`,
										'info',
										this,
									);
								} else {
									this.energyResetStreaks.delete(stateId);
								}
								await this.setStateChangedAsync(stateId, { val: value, ack: true });
							})(),
						);
					} else {
						statePromises.push(this.setStateChangedAsync(stateId, { val: value, ack: true }));
					}
				}
			}

			await Promise.all(statePromises);

			if (hasRawParams) {
				await calculateTotalEnergy(this, rawParams);
				await updateTimerTables(this, rawParams);
			}

			if (hasRawValues || hasRawParams) {
				await updateCustomStates(this, rawValues, rawParams);
			}

			// Alle Live-Auswertungen, COP-Berechnung und Regelung nur mit gültiger Telemetrie (CMD 3004)
			if (!hasRawValues) {
				return;
			}

			await calculateTotalThermalEnergy(this, rawValues);

			const fehlerDp = getDpPath('Fehlerspeicher');
			const oldFehlerState = fehlerDp ? await this.getStateAsync(fehlerDp) : null;
			const oldFehlerVal = oldFehlerState?.val as string | undefined;

			await updateErrorHistory(this, rawValues);

			const newFehlerState = fehlerDp ? await this.getStateAsync(fehlerDp) : null;
			const newFehlerVal = newFehlerState?.val as string | undefined;

			// Entkoppelt vom Polling: Alarm-Worker liefert im Hintergrund aus, ohne COP/Regelung zu blockieren
			await checkAndSendErrorNotifications(this, oldFehlerVal, newFehlerVal, { awaitDelivery: false });

			const abschaltungDp = getDpPath('Abschaltungen');
			const oldAbschaltungState = abschaltungDp ? await this.getStateAsync(abschaltungDp) : null;
			const oldAbschaltungVal = oldAbschaltungState?.val as string | undefined;

			await updateOutageHistory(this, rawValues);

			const newAbschaltungState = abschaltungDp ? await this.getStateAsync(abschaltungDp) : null;
			const newAbschaltungVal = newAbschaltungState?.val as string | undefined;

			await checkAndSendOutageNotifications(this, oldAbschaltungVal, newAbschaltungVal, { awaitDelivery: false });

			await calculateTemperatureSpread(this);

			// Aktiven Modbus-Offset (Holding 23 / SHI 10002) für opStateHeatingString berücksichtigen:
			// Im Legacy-Modbus-Modus ist Holding 23 Master, im SHI-Modus nur bei aktivem Mode === 2 gesetzt.
			const statusRawParams = hasRawParams ? [...rawParams] : [...this.currentRawParams];
			if (
				modbusData &&
				config.modbus_active &&
				config.sync_modbus_holding_23 === true &&
				modbusData.holdings[23] !== undefined
			) {
				statusRawParams[1] = modbusData.holdings[23];
			}

			await updateStatusStrings(this, rawValues, statusRawParams);
			await updateSystemInfos(this, rawValues);

			const bzState = await this.getStateAsync(getDpPath('WP_BZ_akt'));
			const currentBzVal =
				rawValues[80] !== undefined
					? String(rawValues[80])
					: bzState && bzState.val !== null
						? String(bzState.val).trim()
						: '';

			writeLog(`=> Rufe jetzt den COP Manager auf. BZ ist: ${currentBzVal}`, 'debug', this);
			await processCopData(this, currentBzVal);

			if (hasRawParams || this.currentRawParams.length > 0) {
				await this.runOptimizationSchedule(rawValues, hasRawParams ? rawParams : this.currentRawParams);
			} else {
				writeLog(
					'Skipping optimization schedule: No parameter snapshot (CMD 3003) available yet.',
					'warn',
					this,
				);
			}

			if (this.heatingCircuitManager) {
				const [bzSt, vd1St, vlSt, rlSt] = await Promise.all([
					this.getStateAsync('Information.08_OperatingState.WP_BZ_akt'),
					this.getStateAsync('Information.03_Outputs.VD1out'),
					this.getStateAsync('Information.01_Temperatures.temperature_supply'),
					this.getStateAsync('Information.01_Temperatures.temperature_return'),
				]);
				const bzAkt = typeof bzSt?.val === 'number' ? bzSt.val : null;
				const vd1Active = Boolean(vd1St?.val);
				const supplyTemp = typeof vlSt?.val === 'number' ? vlSt.val : null;
				const returnTemp = typeof rlSt?.val === 'number' ? rlSt.val : null;
				await this.heatingCircuitManager.onHeatpumpPoll(bzAkt, vd1Active, supplyTemp, returnTemp);
			}
		} catch (err: any) {
			this.errorCount++;
			this.telemetryErrorCount++;
			writeLog(
				`Communication error encountered (${this.errorCount}/${this.MAX_ERRORS}): ${err.message}`,
				'error',
				this,
			);

			if (this.errorCount >= this.MAX_ERRORS) {
				await this.setStateChangedAsync('info.connection', { val: false, ack: true });
				if (!this.offlineNotified) {
					this.offlineNotified = true;
					writeLog(
						'Heat pump controller unreachable. Flagging connection status as disconnected.',
						'warn',
						this,
					);
					sendTelegramNotification(
						this,
						'Heat pump controller unreachable. Flagging connection status as disconnected.',
					);
				}
			}
		} finally {
			this.updateRunning = false;
		}
	}

	/**
	 * Callback issued by the ioBroker framework during adapter shutdown sequences.
	 * Prioritizes stopping active circulation pumps (ZIP) before restoring PV/forced target overrides.
	 *
	 * @param callback - Termination completion trigger function.
	 */
	private onUnload(callback: () => void): void {
		let callbackInvoked = false;
		const finishUnload = (): void => {
			if (!callbackInvoked) {
				callbackInvoked = true;
				resetNotificationState(this);
				unregisterLogger(this);
				clearDecisionLog(this);
				callback();
			}
		};

		// Neue ZIP-Aktivierungen sofort sperren und zyklische Timer stoppen
		prepareZipShutdown(this);

		if (this.pollingInterval) {
			this.clearInterval(this.pollingInterval);
			this.pollingInterval = undefined;
		}
		if (this.updateCronJob) {
			this.updateCronJob.cancel();
			this.updateCronJob = undefined;
		}
		stopAutoBackup(this);
		if (this.midnightTimer) {
			this.clearTimeout(this.midnightTimer);
			this.midnightTimer = undefined;
		}
		this.heatingCircuitManager?.dispose();

		// Falls gerade ein längerer TCP-Lesezyklus hängt, sofort abbrechen, damit Shutdown-Writes frei durchlaufen
		if (this.isReadingRaw) {
			abortAllTcpConnections(this);
		}

		const config = this.config as Record<string, any>;
		const isReadOnly = config.operation_mode === 'readonly';

		const shutdownWork = async (): Promise<void> => {
			if (!isReadOnly) {
				// PRIORITÄT 1: Zirkulationspumpe (Relais/Modbus/Regler) sofort stoppen und Originalzeitplan sichern
				try {
					await stopZipAndDeaeration(this, true);
				} catch (err: unknown) {
					const msg = err instanceof Error ? err.message : String(err);
					writeLog(`Error stopping ZIP during shutdown: ${msg}`, 'warn', this);
				}

				// PRIORITÄT 2: Temporäre PV-/Zwangsheiz-/WW-Sollwerte unabhängig voneinander zurücksetzen
				try {
					await forceResetPvBoost(this);
				} catch (err: unknown) {
					const msg = err instanceof Error ? err.message : String(err);
					writeLog(`Error resetting PV boost during shutdown: ${msg}`, 'warn', this);
				}

				if (this.forcedHeatingBoostActive) {
					try {
						await this.resetForcedHeatingBoost(false);
					} catch (err: unknown) {
						const msg = err instanceof Error ? err.message : String(err);
						writeLog(`Error resetting forced heating boost during shutdown: ${msg}`, 'warn', this);
					}
				}

				if (this.forcedWwOriginalTarget !== null) {
					try {
						await this.restoreForcedWwTarget(false);
					} catch (err: unknown) {
						const msg = err instanceof Error ? err.message : String(err);
						writeLog(`Error restoring forced WW target during shutdown: ${msg}`, 'warn', this);
					}
				}
			} else {
				if (this.zipTimer) {
					this.clearTimeout(this.zipTimer);
					this.zipTimer = undefined;
				}
				if (this.zipCountdownInterval) {
					this.clearInterval(this.zipCountdownInterval);
					this.zipCountdownInterval = undefined;
				}
			}

			await this.updateAdapterOverrideStates();

			try {
				await this.setState('info.connection', { val: false, ack: true });
			} catch (err: unknown) {
				const msg = err instanceof Error ? err.message : String(err);
				writeLog(`Error updating connection state during shutdown: ${msg}`, 'warn', this);
			}

			writeLog(
				'Adapter is shutting down. Stopped active ZIP/overrides, cleared intervals, and terminated cleanly.',
				'info',
				this,
			);
		};

		let timeoutHandle: ReturnType<typeof global.setTimeout> | undefined;
		const timeoutPromise = new Promise<void>(resolve => {
			timeoutHandle = global.setTimeout(() => {
				writeLog(
					`Shutdown cleanup reached ${SHUTDOWN_TIMEOUT_MS}ms time limit. Completing unload; persisted state will recover on next start.`,
					'warn',
					this,
				);
				resolve();
			}, SHUTDOWN_TIMEOUT_MS);
		});

		void Promise.race([shutdownWork(), timeoutPromise]).finally(() => {
			if (timeoutHandle) {
				global.clearTimeout(timeoutHandle);
			}
			abortAllTcpConnections(this);
			finishUnload();
		});
	}

	/**
	 * Central observer callback executed whenever a subscribed state receives an update.
	 *
	 * @param id - The explicit full namespaced state identifier path.
	 * @param state - The newly applied state context or null context if dropped.
	 * @returns A promise that resolves when operations complete.
	 */
	private async onStateChange(id: string, state: ioBroker.State | null | undefined): Promise<void> {
		const config = this.config as Record<string, any>;
		const isReadOnly = config.operation_mode === 'readonly';

		if (!id.startsWith(`${this.namespace}.`)) {
			// Externe Heizkreis-Sensoren inkl. Löschereignissen (state === null) auch im Read-Only-Modus verarbeiten
			if (this.heatingCircuitManager) {
				await this.heatingCircuitManager.handleForeignStateChange(id, state);
			}
			if (!state || isReadOnly) {
				return;
			}
			handlePvFeedInChange(this, id, state);
			await checkAndHandleMotionSensor(this, id, state);
			return;
		}

		if (!state) {
			return;
		}

		if (state.ack) {
			if (!isReadOnly && id.endsWith('WP_BZ_akt')) {
				await handlePvCycleCheck(this, Number(state.val));
			}
			return;
		}

		const mappingKey = id.split('.').pop();
		const relativeId = id.replace(`${this.namespace}.`, '');

		if (id.endsWith('check_firmware') && state.val === true) {
			this.log.info('Manuelle Firmware-Update-Prüfung durch Benutzer gestartet...');
			await this.setState(relativeId, { val: false, ack: true });
			await checkFirmwareUpdate(this, true);
			return;
		}

		if (mappingKey === 'Schreibe_Debug_Log') {
			await this.setState(relativeId, { val: state.val, ack: true });

			this.isDebugLogActive = state.val === true;
			setCustomDebug(this.isDebugLogActive, this);
			writeLog(
				`Extended debugging telemetry logging mode has been ${this.isDebugLogActive ? 'enabled' : 'disabled'}.`,
				'info',
				this,
			);
			return;
		}

		if (mappingKey === 'Dump_Raw_To_Log' && state.val === true) {
			await this.setState(relativeId, { val: false, ack: true });
			await dumpAllRawToLog(this);
			return;
		}

		if (isReadOnly) {
			writeLog(
				`[Read-Only] Write attempt to '${id}' blocked! Change Operating Mode in adapter settings to enable hardware writes.`,
				'warn',
				this,
			);
			return;
		}

		if (id.startsWith(`${this.namespace}.Custom.`)) {
			try {
				const validatedCustom = getValidatedCustomStates(config.custom_states).find(
					entry => `${this.namespace}.${entry.stateId}` === id,
				);

				if (!validatedCustom || validatedCustom.config.source !== 'parameter') {
					return;
				}

				let valueToWrite: any = state.val;
				let ackValue: ioBroker.StateValue = state.val;

				if (validatedCustom.config.type === 'boolean') {
					valueToWrite = state.val ? 1 : 0;
				} else if (validatedCustom.config.type === 'datetime') {
					valueToWrite = dateStringToUnixSeconds(state.val);
					if (!Number.isFinite(valueToWrite)) {
						writeLog(
							`Invalid datetime value for custom parameter '${id}': ${String(state.val)}`,
							'warn',
							this,
						);
						return;
					}
				} else if (validatedCustom.config.type === 'number') {
					const numericVal =
						typeof state.val === 'number'
							? state.val
							: typeof state.val === 'string' && state.val.trim() !== ''
								? Number(state.val.trim().replace(',', '.'))
								: NaN;
					if (!Number.isFinite(numericVal)) {
						writeLog(
							`Invalid numeric value for custom parameter '${id}': ${String(state.val)}`,
							'warn',
							this,
						);
						return;
					}
					ackValue = numericVal;
					const factor = validatedCustom.parsedFactor ?? 1;
					valueToWrite = Math.round(numericVal / factor);
				}

				if (Number.isFinite(validatedCustom.luxId)) {
					if (this.isDebugLogActive) {
						writeLog(
							`Transmitting modified custom configuration parameter ${validatedCustom.luxId} to hardware layer with payload value ${valueToWrite}`,
							'info',
							this,
						);
					}
					await queueWrite(this, validatedCustom.luxId, valueToWrite);
					await this.setState(relativeId, { val: ackValue, ack: true });
				}
			} catch (err: any) {
				writeLog(
					`Failed to compile custom value parameter adjustment payload write: ${err.message}`,
					'error',
					this,
				);
			}
			return;
		}

		if (!mappingKey) {
			return;
		}
		const definition = STATE_MAPPING[mappingKey];
		if (!definition) {
			return;
		}

		try {
			if (mappingKey === 'Regelung_Aktiv' || mappingKey === 'zip_aktiv') {
				await this.setState(relativeId, { val: state.val, ack: true });
				return;
			}
			if (mappingKey === 'Setze_Vorgabewerte' && state.val === true) {
				await this.setState(relativeId, { val: false, ack: true });
				await forceResetPvBoost(this);
				await this.setIdleDefaults();
				return;
			}

			if (mappingKey === 'Zwangswarmwasser') {
				if (state.val === true) {
					await handleZwangswarmwasser(this, id);
					await this.updateAdapterOverrideStates();
				}
				return;
			}

			if (mappingKey === 'Zwangsheizen') {
				if (state.val === true) {
					await handleZwangsheizen(this, id);
					await this.updateAdapterOverrideStates();
				}
				return;
			}

			if (mappingKey === 'Activate_Zip') {
				if (state.val === true) {
					const durationState = await this.getStateAsync(getDpPath('zip_aktiv'));
					const durationSeconds =
						durationState && typeof durationState.val === 'number' ? durationState.val : 120;
					await handleActivateZip(this, id, durationSeconds);
				} else {
					await this.setState(relativeId, { val: false, ack: true });
					await stopZipAndDeaeration(this);
				}
				return;
			}

			const isModbusEnabled = Boolean(
				this.modbusManager &&
				this.modbusManager.isAvailable &&
				config.modbus_active &&
				definition.modbus &&
				config[definition.modbus.configKey] === true &&
				this.modbusManager.supportsWrite(definition.modbus.register, definition.modbus.type === 'coil'),
			);

			if (!definition.luxWriteId || (definition.write !== true && !isModbusEnabled)) {
				return;
			}

			let appliedFactor = definition.factor;
			if (
				mappingKey === 'heating_system_circ_pump_voltage_nominal' ||
				mappingKey === 'heating_system_circ_pump_voltage_minimal'
			) {
				appliedFactor = config.hup_voltage_factor !== undefined ? Number(config.hup_voltage_factor) : 100;
			}

			let valueToWrite: any = state.val;
			let ackValue: ioBroker.StateValue = state.val;

			if (typeof valueToWrite === 'boolean') {
				valueToWrite = valueToWrite ? 1 : 0;
			} else if (definition.role === 'date') {
				valueToWrite = dateStringToUnixSeconds(state.val);
			} else if (definition.isDurationFormat) {
				valueToWrite = timeStringToSeconds(state.val, true);
			} else if (definition.role === 'value.time') {
				valueToWrite = timeStringToSeconds(state.val, false);
			} else if (definition.role === 'value.datetime') {
				const parsedTime = timeStringToSeconds(state.val, false);
				valueToWrite = Number.isFinite(parsedTime) ? parsedTime : dateStringToUnixSeconds(state.val);
			} else if (definition.type === 'number') {
				const numericVal =
					typeof state.val === 'number'
						? state.val
						: typeof state.val === 'string' && state.val.trim() !== ''
							? Number(state.val.trim().replace(',', '.'))
							: NaN;
				if (!Number.isFinite(numericVal)) {
					writeLog(
						`Rejected invalid numeric write value for '${mappingKey}': '${String(state.val)}'.`,
						'warn',
						this,
					);
					return;
				}
				if (
					(definition.min !== undefined && numericVal < definition.min) ||
					(definition.max !== undefined && numericVal > definition.max)
				) {
					writeLog(
						`Rejected out-of-range write value for '${mappingKey}': ${numericVal} (allowed: ${definition.min ?? '-∞'}..${definition.max ?? '+∞'}).`,
						'warn',
						this,
					);
					return;
				}
				ackValue = numericVal;
				if (appliedFactor) {
					valueToWrite = numericVal * appliedFactor;
				} else if (definition.unit === '°C') {
					valueToWrite = numericVal * 10;
				} else {
					valueToWrite = numericVal;
				}
			}

			if (typeof valueToWrite === 'number' && !Number.isFinite(valueToWrite)) {
				writeLog(
					`Rejected invalid write value for '${mappingKey}': '${String(state.val)}' could not be converted cleanly.`,
					'warn',
					this,
				);
				return;
			}

			if (isModbusEnabled && definition.modbus) {
				const isCoil = definition.modbus.type === 'coil';
				const register = definition.modbus.register;

				await this.modbusManager.writeRegister(register, Number(valueToWrite), isCoil);
				await this.setState(relativeId, { val: ackValue, ack: true });
				return;
			}

			const targetWriteId = parseInt(definition.luxWriteId, 10);
			if (isNaN(targetWriteId) || targetWriteId >= 9000) {
				return;
			}
			await queueWrite(this, targetWriteId, valueToWrite);
			await this.setState(relativeId, { val: ackValue, ack: true });
		} catch (err: any) {
			writeLog(
				`Failed to finalize downstream state change command event pipeline execution loop: ${err.message}`,
				'error',
				this,
			);
		}
	}
}

if (require.main !== module) {
	module.exports = (options: Partial<utils.AdapterOptions> | undefined) => new Luxtronik2Controller(options);
} else {
	(() => new Luxtronik2Controller())();
}
