"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var utils = __toESM(require("@iobroker/adapter-core"));
var schedule = __toESM(require("node-schedule"));
var import_actionHandlers = require("./actionHandlers");
var import_backupManager = require("./backupManager");
var import_configValidator = require("./configValidator");
var import_convert = require("./convert");
var import_copManager = require("./copManager");
var import_decisionLogger = require("./decisionLogger");
var import_heatingCircuitManager = require("./heatingCircuitManager");
var import_help = require("./help");
var import_historyConfigurator = require("./historyConfigurator");
var import_hupManager = require("./hupManager");
var import_logger = require("./logger");
var import_modbusManager = require("./modbusManager");
var import_notificationManager = require("./notificationManager");
var import_objectManager = require("./objectManager");
var import_pvManager = require("./pvManager");
var import_rawFunctions = require("./rawFunctions");
var import_stateMapping = require("./stateMapping");
var import_svgGenerator = require("./svgGenerator");
var import_updateManager = require("./updateManager");
var import_utils = require("./utils");
var import_virtualStates = require("./virtualStates");
var import_zipManager = require("./zipManager");
const ENERGY_RESET_CONFIRM_POLLS = 3;
const SHUTDOWN_TIMEOUT_MS = 4e3;
const CYCLE_EXTEND_APPROACH_MARGIN_K = 0.5;
const WW_LEAD_PREVIEW_MIN = 25;
const MAX_CYCLE_EXTEND_MS = 35 * 6e4;
class Luxtronik2Controller extends utils.Adapter {
  /** Set of all active namespaced state IDs created or managed by the adapter */
  createdStates = /* @__PURE__ */ new Set();
  /** ioBroker timeout handle for the hot water circulation pump macro */
  zipTimer;
  /** Cached copy of the original circulation pump settings before macro activation */
  originalZipConfig = null;
  /** Unix timestamp of the last error dispatched to prevent duplicate notification triggers */
  lastKnownErrorTimestamp = null;
  /** Determines whether verbose debugging output is enabled */
  isDebugLogActive = false;
  /** Known Visibilities */
  currentVisibilities = [];
  /** Cache für den globalen Schreibschutz */
  currentRawParams = [];
  /** ioBroker interval handle for the main data polling loop */
  pollingInterval;
  /** Cache for the last evaluated heat pump operating state code */
  lastBzVal = "";
  /** Lock flag preventing concurrent execution of the polling updates */
  updateRunning = false;
  /** Lock flag specifically covering active TCP raw reads (CMD 3003/3004) */
  isReadingRaw = false;
  /** Timestamp tracking the last dynamic pump voltage optimization execution */
  lastPumpOptimization = 0;
  /** Merkt sich, ob Takt-Optimierung oder Zwangsheizen aktuell einen temporären Heiz-Offset hält */
  forcedHeatingBoostActive = false;
  /** Internal array storing pending serial hardware write tasks */
  writeQueue = [];
  /** Lock flag indicating that the write queue is currently being processed */
  isWriting = false;
  /** Counter tracking sequential full communication failures */
  errorCount = 0;
  /** Counter tracking sequential live-telemetry failures (CMD 3004), including partial polls */
  telemetryErrorCount = 0;
  /** Prevents repeated offline notifications on every consecutive failed poll */
  offlineNotified = false;
  /** Maximum allowed sequential request failures before connection is flagged as interrupted */
  MAX_ERRORS = 3;
  /** Entprellung für echte Zähler-Resets (verhindert 0-Ausreißer, übernimmt aber konsistente Resets nach 3 Polls) */
  energyResetStreaks = /* @__PURE__ */ new Map();
  writeCyclesToday = 0;
  writeCyclesTotal = 0;
  midnightTimer;
  /** Modbus Manager für hybride Schreib- und Lesevorgänge (SmartGrid / Vorlauf / ZIP) */
  modbusManager;
  /** ioBroker interval handle for the ZIP remaining time countdown */
  zipCountdownInterval;
  /** Target timestamp when the current ZIP run finishes */
  zipEndTime;
  /** Cron-Job Handle für die Firmware-Update-Prüfung */
  updateCronJob;
  /** Merker für Heizgrund */
  forcedHeatingReason = "";
  /** Startzeitpunkt einer aktiven Heiztakt-Verlängerung (CycleOpt-Extend) zur Sicherheitsbegrenzung */
  forcedHeatingExtendStartTs = null;
  /** Merkt sich den ursprünglichen WW-Sollwert, falls forceSoll temporär erhöht hat */
  forcedWwOriginalTarget = null;
  /** Verwaltet optionale externe Heizkreis-Sensoren für den hydraulisch-thermischen Abgleich */
  heatingCircuitManager = null;
  /**
   * Initializes a new instance of the Luxtronik2Controller class.
   *
   * @param options - Optional core configuration overrides passed by the ioBroker host.
   */
  constructor(options = {}) {
    super({
      ...options,
      name: "luxtronik2-controller"
    });
    (0, import_logger.initLogger)(this);
    this.on("ready", () => (0, import_logger.runWithLoggerContext)(this, () => this.onReady()));
    this.on("stateChange", (id, state) => (0, import_logger.runWithLoggerContext)(this, () => this.onStateChange(id, state)));
    this.on("unload", (callback) => (0, import_logger.runWithLoggerContext)(this, () => this.onUnload(callback)));
    this.on("message", (obj) => (0, import_logger.runWithLoggerContext)(this, () => this.onMessage(obj)));
  }
  async onMessage(obj) {
    if (!obj || !obj.command) {
      return;
    }
    if (obj.command === "help") {
      if (obj.callback) {
        this.sendTo(obj.from, obj.command, (0, import_help.getAdapterHelpResponse)(), obj.callback);
      }
      return;
    }
    if (obj.command === "testTelegram") {
      await (0, import_notificationManager.handleTestMessage)(this, obj);
    } else if (obj.command === "getHeatCurve") {
      try {
        let fp = 21.7;
        let ep = 23;
        if (obj.message && typeof obj.message === "object") {
          const msg = obj.message;
          if (msg.fusspunkt !== void 0) {
            fp = parseFloat(String(msg.fusspunkt).replace(",", "."));
          }
          if (msg.endpunkt !== void 0) {
            ep = parseFloat(String(msg.endpunkt).replace(",", "."));
          }
        }
        if (!Number.isFinite(fp)) {
          fp = 21.7;
        }
        if (!Number.isFinite(ep)) {
          ep = 23;
        }
        const svg = (0, import_svgGenerator.generateHeatCurveSVG)(fp, ep);
        const base64 = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
        if (obj.callback) {
          this.sendTo(obj.from, obj.command, base64, obj.callback);
        }
      } catch (err) {
        this.log.error(`Error generating heat curve: ${err.message}`);
      }
    } else if (obj.command === "validateConfig") {
      try {
        const payload = obj.message && typeof obj.message === "object" ? obj.message : void 0;
        const report = await (0, import_configValidator.validateAdapterConfig)(this, payload);
        if (obj.callback) {
          this.sendTo(
            obj.from,
            obj.command,
            report.ok ? { result: report.summaryText } : { error: report.summaryText },
            obj.callback
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.log.error(`Error validating configuration: ${msg}`);
        if (obj.callback) {
          this.sendTo(obj.from, obj.command, { error: msg }, obj.callback);
        }
      }
    } else if (obj.command === "getPvPreview") {
      try {
        const payload = obj.message && typeof obj.message === "object" ? obj.message : {};
        const preview = await (0, import_configValidator.generatePvPreviewSvg)(this, payload);
        if (obj.callback) {
          this.sendTo(obj.from, obj.command, preview.base64DataUri, obj.callback);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.log.error(`Error generating PV preview SVG: ${msg}`);
      }
    } else if (obj.command === "runDtaBackup") {
      try {
        const res = await (0, import_backupManager.executeDtaBackup)(this);
        if (obj.callback) {
          this.sendTo(
            obj.from,
            obj.command,
            res.ok ? { result: `DTA gespeichert (${res.endpoint}, ${res.sizeKb} KB): ${res.filePath}` } : { error: res.error || "DTA backup failed." },
            obj.callback
          );
        }
      } catch (err) {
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
  async onReady() {
    var _a, _b, _c, _d, _e;
    (0, import_zipManager.resetZipShutdownState)(this);
    const config = this.config;
    let configUpdated = false;
    if (config.zip_control_mode === void 0) {
      let migratedMode = "controller";
      const actors = config.actors || [];
      const validActors = actors.filter(
        (a) => a.zip_external_relay_id && a.zip_external_relay_id.trim() !== ""
      );
      if (validActors.length > 0) {
        migratedMode = "actor";
      } else if (config.modbus_active && config.sync_modbus_coil_7) {
        migratedMode = "modbus";
      }
      config.zip_control_mode = migratedMode;
      configUpdated = true;
      (0, import_logger.writeLog)(
        `[Migration] Updated zip_control_mode to '${migratedMode}' based on legacy settings.`,
        "info",
        this
      );
    }
    if (config.operation_mode === void 0) {
      if (config.modbus_active === true) {
        config.operation_mode = "modbus";
      } else if (config.idle_defaults_aktiv === true || config.regelung_aktiv === true || config.hup_optimierung_aktiv === true || config.pv_active === true || config.zip_optimierung_aktiv === true) {
        config.operation_mode = "native";
      } else {
        config.operation_mode = "readonly";
      }
      configUpdated = true;
      (0, import_logger.writeLog)(
        `[Migration] Set operation_mode to '${config.operation_mode}' based on legacy settings.`,
        "info",
        this
      );
    }
    const shouldModbusBeActive = config.operation_mode === "modbus";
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
      } catch (err) {
        (0, import_logger.writeLog)(`[Migration] Failed to save updated config: ${err.message}`, "error", this);
      }
    }
    const ip = config.host;
    const port = config.port || 8889;
    await this.setState("info.connection", { val: false, ack: true });
    (0, import_logger.writeLog)(`Connecting to heat pump at ${ip}:${port}...`, "info", this);
    if (config.filter_visibility !== false) {
      try {
        this.currentVisibilities = await (0, import_rawFunctions.readAllRaw)(this, 3005);
        if (this.isDebugLogActive) {
          (0, import_logger.writeLog)(
            `Successfully loaded ${this.currentVisibilities.length} visibility flags from heat pump.`,
            "debug",
            this
          );
        }
        if (this.currentVisibilities.length > 5 && this.currentVisibilities[5] === 0) {
          try {
            await (0, import_utils.delay)(this, 200);
            const initValues = await (0, import_rawFunctions.readAllRaw)(this, 3004);
            const hasCoolingHours = ((_a = initValues[66]) != null ? _a : 0) > 0;
            const isCoolingActive = ((_b = initValues[146]) != null ? _b : 0) === 1 || initValues[80] === 7;
            let coolingDetected = hasCoolingHours || isCoolingActive;
            let detectReason = hasCoolingHours ? `cooling hours (${Math.round(initValues[66] / 3600)} h)` : "active cooling state";
            if (!coolingDetected) {
              await (0, import_utils.delay)(this, 200);
              const initParams = await (0, import_rawFunctions.readAllRaw)(this, 3003);
              if (initParams.length > 0) {
                this.currentRawParams = initParams;
              }
              const isCoolingModeOn = ((_c = initParams[108]) != null ? _c : 0) > 0;
              const hasCoolingEnergy = ((_d = initParams[1135]) != null ? _d : 0) > 0 || ((_e = initParams[1139]) != null ? _e : 0) > 0;
              if (isCoolingModeOn || hasCoolingEnergy) {
                coolingDetected = true;
                detectReason = isCoolingModeOn ? "cooling mode enabled (P108)" : "cooling energy meter";
              }
            }
            if (coolingDetected) {
              this.currentVisibilities[5] = 1;
              (0, import_logger.writeLog)(
                `[Visibility] Heat pump reported Visi[5]=0, but cooling detected via ${detectReason}. Keeping cooling datapoints visible.`,
                "info",
                this
              );
            }
          } catch (checkErr) {
            (0, import_logger.writeLog)(`[Visibility] Optional cooling detection skipped: ${checkErr.message}`, "debug", this);
          }
        }
      } catch (err) {
        (0, import_logger.writeLog)(
          `Could not load visibility flags (Command 3005). Assuming all parameters are visible. Error: ${err.message}`,
          "warn",
          this
        );
        this.currentVisibilities = [];
      }
    } else {
      this.currentVisibilities = [];
    }
    const adapterObjects = await this.getAdapterObjectsAsync();
    await (0, import_objectManager.cleanupStates)(this, adapterObjects);
    await (0, import_objectManager.cleanupCustomStates)(this, adapterObjects);
    await (0, import_objectManager.cleanupEmptyFolders)(this, adapterObjects);
    await (0, import_objectManager.ensureAllObjectsExist)(this, adapterObjects);
    await (0, import_decisionLogger.initDecisionLog)(this);
    await (0, import_objectManager.ensureCustomObjectsExist)(this, adapterObjects);
    (0, import_backupManager.initAutoBackup)(this);
    await this.subscribeStatesAsync("Information.12_SystemInfo.check_firmware");
    const isReadOnly = config.operation_mode === "readonly";
    if (isReadOnly) {
      (0, import_logger.writeLog)(
        "\u{1F512} Operating Mode: READ-ONLY. All hardware write operations and optimizations are disabled.",
        "info",
        this
      );
      await this.setState((0, import_stateMapping.getDpPath)("Regelung_Aktiv"), { val: false, ack: true });
    } else if (config.operation_mode === "simulation") {
      (0, import_logger.writeLog)(
        "\u{1F9EA} Operating Mode: SIMULATION / DRY-RUN. Automation rules run live, all hardware writes are blocked and logged to decision_log_json.",
        "info",
        this
      );
      await this.setState((0, import_stateMapping.getDpPath)("Regelung_Aktiv"), { val: config.regelung_aktiv === true, ack: true });
    } else if (config.operation_mode === "modbus") {
      (0, import_logger.writeLog)("\u26A1 Operating Mode: READ/WRITE WITH MODBUS TCP (Hybrid).", "info", this);
      await this.setState((0, import_stateMapping.getDpPath)("Regelung_Aktiv"), { val: config.regelung_aktiv === true, ack: true });
    } else {
      (0, import_logger.writeLog)("\u270D\uFE0F Operating Mode: READ/WRITE WITHOUT MODBUS (Native TCP Port 8889).", "info", this);
      await this.setState((0, import_stateMapping.getDpPath)("Regelung_Aktiv"), { val: config.regelung_aktiv === true, ack: true });
    }
    const debugState = await this.getStateAsync((0, import_stateMapping.getDpPath)("Schreibe_Debug_Log"));
    this.isDebugLogActive = (debugState == null ? void 0 : debugState.val) === true;
    (0, import_logger.setCustomDebug)(this.isDebugLogActive, this);
    const cycleTodayState = await this.getStateAsync((0, import_stateMapping.getDpPath)("write_cycles_today"));
    this.writeCyclesToday = cycleTodayState && typeof cycleTodayState.val === "number" ? cycleTodayState.val : 0;
    const cycleTotalState = await this.getStateAsync((0, import_stateMapping.getDpPath)("write_cycles_total"));
    this.writeCyclesTotal = cycleTotalState && typeof cycleTotalState.val === "number" ? cycleTotalState.val : 0;
    this.scheduleMidnightReset();
    this.modbusManager = new import_modbusManager.ModbusManager(this);
    if (!isReadOnly && config.modbus_active) {
      (0, import_logger.writeLog)("Checking Modbus TCP availability for hybrid operations...", "info", this);
      await this.modbusManager.checkAvailability();
    }
    if (!isReadOnly) {
      (0, import_zipManager.subscribeMotionSensors)(this);
      await (0, import_pvManager.initPvManagement)(this);
    }
    this.subscribeStates("*");
    try {
      await this.updateData();
      if (!isReadOnly && !(0, import_decisionLogger.isSimulationMode)(this)) {
        await (0, import_zipManager.recoverZipAfterCrash)(this);
        await (0, import_zipManager.disableHardwareZipTimer)(this);
      }
    } catch (error) {
      this.log.error(`Initial data retrieval failed (device offline?): ${error.message}`);
    }
    await this.updateAdapterOverrideStates();
    const dpActivateZip = (0, import_stateMapping.getDpPath)("Activate_Zip");
    if (dpActivateZip) {
      await this.setState(dpActivateZip, { val: false, ack: true });
    }
    const dpVirtualZipStatus = (0, import_stateMapping.getDpPath)("Virtual_ZIP_Status");
    if (dpVirtualZipStatus) {
      if (isReadOnly || (0, import_decisionLogger.isSimulationMode)(this)) {
        await this.setState(dpVirtualZipStatus, { val: false, ack: true });
      } else {
        const currentVirtualZip = await this.getStateAsync(dpVirtualZipStatus);
        if (!currentVirtualZip || currentVirtualZip.val === null || currentVirtualZip.val === void 0) {
          await this.setState(dpVirtualZipStatus, { val: false, ack: true });
        }
      }
    }
    const dpVirtualZipRemaining = (0, import_stateMapping.getDpPath)("Virtual_ZIP_Remaining_Time");
    if (dpVirtualZipRemaining) {
      await this.setState(dpVirtualZipRemaining, { val: 0, ack: true });
    }
    const rawInterval = this.config.interval;
    let intervalSeconds = rawInterval !== void 0 && rawInterval !== null && String(rawInterval).trim() !== "" ? Number(String(rawInterval).trim().replace(",", ".")) : 45;
    if (!Number.isFinite(intervalSeconds)) {
      intervalSeconds = 45;
      (0, import_logger.writeLog)(
        `Configured polling interval ('${String(rawInterval)}') is not a valid number. Falling back to 45 seconds.`,
        "warn",
        this
      );
    } else if (intervalSeconds < 10) {
      intervalSeconds = 10;
      (0, import_logger.writeLog)(
        "Configured polling interval was too short. Forced to minimum threshold of 10 seconds for protection.",
        "warn",
        this
      );
    } else if (intervalSeconds > 3600) {
      intervalSeconds = 3600;
      (0, import_logger.writeLog)(
        "Configured polling interval exceeded maximum boundary. Restricted to 3600 seconds to prevent overflow issues.",
        "warn",
        this
      );
    }
    await (0, import_historyConfigurator.syncHistoryLogging)(this);
    this.heatingCircuitManager = new import_heatingCircuitManager.HeatingCircuitManager(this);
    await this.heatingCircuitManager.init();
    if (config.update_check_active === true) {
      this.setTimeout(() => {
        void (0, import_updateManager.checkFirmwareUpdate)(this);
      }, 15e3);
      const cronString = String(config.update_check_cron || "0 12 * * *").trim();
      try {
        const job = schedule.scheduleJob(cronString, () => {
          this.log.info("F\xFChre geplante Firmware-Update-Pr\xFCfung aus (Cron)...");
          void (0, import_updateManager.checkFirmwareUpdate)(this);
        });
        if (!job) {
          this.log.error(`Ung\xFCltiger Cron-Ausdruck f\xFCr die Firmware-Update-Pr\xFCfung: '${cronString}'.`);
        } else {
          this.updateCronJob = job;
        }
      } catch (err) {
        this.log.error(`Fehler beim Einrichten des Firmware-Update-Crons (${cronString}): ${err.message}`);
      }
    }
    this.pollingInterval = this.setInterval(async () => {
      try {
        await this.updateData();
      } catch (error) {
        this.log.error(`Error during cyclic data retrieval loop: ${error.message}`);
      }
    }, intervalSeconds * 1e3);
  }
  /**
   * Berechnet die Zeit bis Mitternacht und setzt NUR den heutigen Schreibzähler auf 0 zurück.
   */
  scheduleMidnightReset() {
    const now = /* @__PURE__ */ new Date();
    const night = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0);
    const msToMidnight = night.getTime() - now.getTime();
    this.midnightTimer = this.setTimeout(() => {
      this.writeCyclesToday = 0;
      void this.setState((0, import_stateMapping.getDpPath)("write_cycles_today"), { val: 0, ack: true });
      this.scheduleMidnightReset();
    }, msToMidnight);
  }
  /**
   * Schreibt den aktuellen Takt-Kopplungs- und Adapter-Eingriffsstatus in die eigenen Status-Datenpunkte
   * für Grafana-Overlays (`cycle_optimization_active`) und das Web Component `luxtronik-cycle-timeline`
   * (`adapter_override_state`).
   */
  async updateAdapterOverrideStates() {
    try {
      const isCycleOptActive = this.forcedHeatingBoostActive || this.forcedWwOriginalTarget !== null;
      let overrideText = "Leerlauf / Standard";
      if (this.forcedHeatingBoostActive) {
        switch (this.forcedHeatingReason) {
          case "CycleOpt-Extend":
            overrideText = "1. Takt-Kopplung (Verl\xE4ngerung)";
            break;
          case "CycleOpt-PreHeat":
            overrideText = "1. Takt-Kopplung (Vorheizen)";
            break;
          case "CycleOpt-AfterWW":
            overrideText = "1. Takt-Kopplung (Nachheizen)";
            break;
          case "ForcedHeating":
            overrideText = "Zwangsheizen aktiv";
            break;
          default:
            overrideText = "1. Takt-Kopplung aktiv";
            break;
        }
      } else if (this.forcedWwOriginalTarget !== null) {
        overrideText = "2. Warmwasser-Kopplung";
      } else if ((0, import_pvManager.isPvBoostActive)(this)) {
        overrideText = "3. PV-Boost aktiv";
      }
      const dpActive = (0, import_stateMapping.getDpPath)("cycle_optimization_active");
      if (dpActive && this.createdStates.has(dpActive)) {
        await this.setStateChangedAsync(dpActive, { val: isCycleOptActive, ack: true });
      }
      const dpState = (0, import_stateMapping.getDpPath)("adapter_override_state");
      if (dpState && this.createdStates.has(dpState)) {
        await this.setStateChangedAsync(dpState, { val: overrideText, ack: true });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      (0, import_logger.writeLog)(`Error updating adapter override status states: ${msg}`, "debug", this);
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
  async syncConfigValue(mappingKey, val) {
    var _a, _b;
    const config = this.config;
    if (config.operation_mode === "readonly") {
      return;
    }
    if (val === void 0 || val === null) {
      return;
    }
    const definition = import_stateMapping.STATE_MAPPING[mappingKey];
    if (!definition) {
      return;
    }
    let normalizedVal = val;
    const isTimeOrDateRole = definition.role === "date" || definition.isDurationFormat === true || definition.role === "value.time" || definition.role === "value.datetime";
    if (definition.type === "number" && !isTimeOrDateRole) {
      const numericVal = typeof val === "number" ? val : typeof val === "string" && val.trim() !== "" ? Number(val.trim().replace(",", ".")) : NaN;
      if (!Number.isFinite(numericVal)) {
        const msg = `syncConfigValue: Refusing to sync invalid/non-finite numeric value (${String(val)}) for ${String(mappingKey)}.`;
        (0, import_logger.writeLog)(msg, "warn", this);
        throw new Error(msg);
      }
      normalizedVal = numericVal;
    } else if (typeof normalizedVal === "number" && !Number.isFinite(normalizedVal)) {
      const msg = `syncConfigValue: Refusing to sync non-finite value (${String(val)}) for ${String(mappingKey)}.`;
      (0, import_logger.writeLog)(msg, "warn", this);
      throw new Error(msg);
    }
    if (typeof normalizedVal === "number") {
      if (definition.min !== void 0 && normalizedVal < definition.min || definition.max !== void 0 && normalizedVal > definition.max) {
        const msg = `syncConfigValue: Value ${normalizedVal} for '${String(mappingKey)}' is out of allowed bounds (${(_a = definition.min) != null ? _a : "-\u221E"}..${(_b = definition.max) != null ? _b : "+\u221E"}). Aborting write.`;
        (0, import_logger.writeLog)(msg, "warn", this);
        throw new Error(msg);
      }
    }
    if ((0, import_decisionLogger.isSimulationMode)(this)) {
      const isDe = config.language === "de";
      const keyStr = String(mappingKey);
      const labelMap = {
        temperature_hot_water_target: { de: "Warmwasser-Sollwert", en: "Hot water target", unit: " \xB0C" },
        heating_temperature: { de: "Heizungs-Offset", en: "Heating offset", unit: " K" },
        heating_system_circ_pump_voltage_minimal: {
          de: "HUP-Minimalspannung",
          en: "HUP min voltage",
          unit: " V"
        },
        heating_system_circ_pump_voltage_nominal: {
          de: "HUP-Nominalspannung",
          en: "HUP nominal voltage",
          unit: " V"
        },
        heating_curve_end_point: { de: "Heizkurven-Endpunkt", en: "Heating curve endpoint", unit: " \xB0C" },
        heating_curve_parallel_offset: {
          de: "Heizkurven-Fu\xDFpunkt",
          en: "Heating curve base point",
          unit: " \xB0C"
        }
      };
      const meta = labelMap[keyStr];
      const displayTarget = meta ? isDe ? meta.de : meta.en : keyStr;
      const unit = meta ? meta.unit : "";
      (0, import_logger.writeLog)(`[SIMULATION] Would set ${keyStr} to ${String(normalizedVal)}${unit} (blocked).`, "info", this);
      await (0, import_decisionLogger.recordDecision)(this, {
        rule: "System",
        outcome: "simulated",
        channel: "simulation",
        target: keyStr,
        requestedValue: typeof normalizedVal === "string" || typeof normalizedVal === "number" || typeof normalizedVal === "boolean" ? normalizedVal : String(normalizedVal),
        confirmedValue: null,
        summary: isDe ? `W\xFCrde ${displayTarget} auf ${String(normalizedVal)}${unit} setzen.` : `Would set ${displayTarget} to ${String(normalizedVal)}${unit}.`
      });
      return;
    }
    const id = (0, import_stateMapping.getDpPath)(mappingKey);
    const state = await this.getStateAsync(id);
    let appliedFactor = definition.factor;
    if (mappingKey === "heating_system_circ_pump_voltage_nominal" || mappingKey === "heating_system_circ_pump_voltage_minimal") {
      appliedFactor = config.hup_voltage_factor !== void 0 ? Number(config.hup_voltage_factor) : 100;
    }
    let valueToWrite = normalizedVal;
    if (typeof valueToWrite === "boolean") {
      valueToWrite = valueToWrite ? 1 : 0;
    } else if (appliedFactor && typeof normalizedVal === "number") {
      valueToWrite = normalizedVal * appliedFactor;
    }
    const isRawWrite = definition.dataSource === "raw_parameter" || definition.dataSource === "raw_value" || !definition.dataSource && /^\d+$/.test(definition.luxWriteId || "");
    if (isRawWrite && definition.unit === "\xB0C" && typeof normalizedVal === "number" && !appliedFactor) {
      valueToWrite = normalizedVal * 10;
    }
    if (typeof valueToWrite === "number" && !Number.isFinite(valueToWrite)) {
      const msg = `syncConfigValue: Calculated hardware value for ${String(mappingKey)} is not finite (${String(valueToWrite)}). Aborting write.`;
      (0, import_logger.writeLog)(msg, "warn", this);
      throw new Error(msg);
    }
    const isModbusEnabled = Boolean(
      this.modbusManager && this.modbusManager.isAvailable && config.modbus_active && definition.modbus && config[definition.modbus.configKey] === true && this.modbusManager.supportsWrite(definition.modbus.register, definition.modbus.type === "coil")
    );
    const writeId = definition.luxWriteId ? parseInt(definition.luxWriteId, 10) : NaN;
    const hardwareOutOfSync = !isModbusEnabled && !definition.isVirtual && !isNaN(writeId) && writeId < 9e3 && this.currentRawParams.length > writeId && this.currentRawParams[writeId] !== Math.round(Number(valueToWrite));
    if (!state || state.val !== normalizedVal || hardwareOutOfSync) {
      if (this.isDebugLogActive) {
        (0, import_logger.writeLog)(
          `Writing value directly into heat pump controller: ${String(mappingKey)} = ${String(normalizedVal)}`,
          "info",
          this
        );
      }
      const hasModbusTarget = isModbusEnabled && Boolean(definition.modbus);
      const hasNativeTarget = definition.write === true && !isNaN(writeId) && writeId < 9e3;
      const needsHardwareWrite = !definition.isVirtual && (hasModbusTarget || hasNativeTarget);
      if (needsHardwareWrite) {
        try {
          if (hasModbusTarget && definition.modbus) {
            const isCoil = definition.modbus.type === "coil";
            await this.modbusManager.writeRegister(
              definition.modbus.register,
              Number(valueToWrite),
              isCoil
            );
          } else if (hasNativeTarget) {
            await (0, import_rawFunctions.queueWrite)(this, writeId, valueToWrite);
          }
          await this.setState(id, { val: normalizedVal, ack: true });
          await (0, import_utils.delay)(this, 200);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          (0, import_logger.writeLog)(
            `Failed to transmit ${String(mappingKey)} to the heat pump hardware interface: ${msg}`,
            "error",
            this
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
  async setOwnStateIfDifferent(id, val, ack = false) {
    try {
      if (val === void 0) {
        return;
      }
      const state = await this.getStateAsync(id);
      if (!state || state.val !== val) {
        await this.setState(id, { val, ack });
        if (this.isDebugLogActive) {
          (0, import_logger.writeLog)(`Applying specific update for local state ${id}: ${val}`, "debug", this);
        }
      }
    } catch (err) {
      (0, import_logger.writeLog)(
        `Error occurred during setOwnStateIfDifferent operation for state ${id}: ${err.message}`,
        "error",
        this
      );
    }
  }
  /**
   * Prüft, ob das moderne V3.9x Smart Home Interface (SHI) per Modbus TCP aktiv und erreichbar ist.
   */
  isShiModbusActive() {
    const config = this.config;
    return Boolean(
      config.operation_mode !== "readonly" && config.modbus_active && this.modbusManager && this.modbusManager.isAvailable && this.modbusManager.protocolVersion === "shi" && config.sync_modbus_holding_23 === true
    );
  }
  /**
   * Configures fallback factory parameter baselines for the heat pump when in an idle state.
   *
   * @returns A promise that resolves when all default configuration tasks resolve.
   */
  async setIdleDefaults() {
    var _a, _b, _c, _d, _e, _f, _g, _h, _i, _j;
    try {
      const config = this.config;
      const isPvControlling = (0, import_pvManager.isPvBoostActive)(this) && !(0, import_pvManager.isPvWaitingForCycleEnd)(this);
      if (!this.isShiModbusActive()) {
        await this.syncConfigValue("heating_curve_end_point", (_a = config.endpunkt) != null ? _a : 23);
        await this.syncConfigValue("heating_curve_parallel_offset", (_b = config.fusspunkt) != null ? _b : 21.7);
      }
      if (config.hup_optimierung_aktiv === true) {
        await this.syncConfigValue(
          "heating_system_circ_pump_voltage_minimal",
          (_c = config.sync_heating_system_circ_pump_voltage_minimal_heating) != null ? _c : 3
        );
        await this.syncConfigValue(
          "heating_system_circ_pump_voltage_nominal",
          (_d = config.sync_heating_system_circ_pump_voltage_nominal_heating) != null ? _d : 7
        );
      }
      const returnHyst = parseFloat(String((_e = config.sync_return_temperature_hysteresis) != null ? _e : 1.5).replace(",", "."));
      if (Number.isFinite(returnHyst)) {
        await this.syncConfigValue("returnTemperatureHysteresis", returnHyst);
      }
      const wwHyst = parseFloat(String((_f = config.sync_hotwater_temperature_hysteresis) != null ? _f : 2).replace(",", "."));
      if (Number.isFinite(wwHyst)) {
        await this.syncConfigValue("hotWaterTemperatureHysteresis", wwHyst);
      }
      await this.syncConfigValue("zip_aktiv", (_g = config.zip_aktiv) != null ? _g : 0);
      await this.syncConfigValue("Heizen_nach_Wasser", (_h = config.Heating_after_warmwater) != null ? _h : false);
      if (isPvControlling) {
        const prevBoostActive = this.forcedHeatingBoostActive;
        const prevReason = this.forcedHeatingReason;
        const prevExtendStartTs = this.forcedHeatingExtendStartTs;
        this.forcedHeatingBoostActive = false;
        this.forcedHeatingReason = "";
        this.forcedHeatingExtendStartTs = null;
        try {
          await (0, import_pvManager.evaluatePvBoost)(this, true);
          this.forcedWwOriginalTarget = null;
        } catch (pvErr) {
          this.forcedHeatingBoostActive = prevBoostActive;
          this.forcedHeatingReason = prevReason;
          this.forcedHeatingExtendStartTs = prevExtendStartTs;
          throw pvErr;
        }
      } else {
        const baseOffset = parseFloat(String((_i = config.sync_heating_temperature) != null ? _i : 0).replace(",", ".")) || 0;
        const baseWw = parseFloat(String((_j = config.sync_warmwater_target_temperature) != null ? _j : 54).replace(",", ".")) || 54;
        await this.resetForcedHeatingBoost(false);
        await this.syncConfigValue("heating_temperature", baseOffset);
        await this.syncConfigValue("temperature_hot_water_target", baseWw);
        this.forcedWwOriginalTarget = null;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      (0, import_logger.writeLog)(`Failed to apply the baseline idle configuration defaults: ${msg}`, "error", this);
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
  isHeatingAllowed(rawValues, rawParams, isHeatingAllowedByLimit) {
    if (!isHeatingAllowedByLimit) {
      return false;
    }
    const heatingOpMode = rawParams[3];
    if (heatingOpMode === 3 || heatingOpMode === 4) {
      return false;
    }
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
  isHotWaterLockedAt(rawParams, targetDate) {
    var _a;
    if (!rawParams || rawParams.length <= 505) {
      return false;
    }
    const tableMode = (_a = rawParams[405]) != null ? _a : 0;
    const dayOfWeek = targetDate.getDay();
    const prevDayOfWeek = (dayOfWeek + 6) % 7;
    const secOfDay = targetDate.getHours() * 3600 + targetDate.getMinutes() * 60 + targetDate.getSeconds();
    const getBaseIndex = (day) => {
      if (tableMode === 1) {
        return day >= 1 && day <= 5 ? 416 : 426;
      }
      if (tableMode === 2) {
        return 436 + day * 10;
      }
      return 406;
    };
    const todayBase = getBaseIndex(dayOfWeek);
    for (let i = 0; i < 5; i++) {
      const start = rawParams[todayBase + i * 2];
      const end = rawParams[todayBase + i * 2 + 1];
      if (start === void 0 || end === void 0 || start === end) {
        continue;
      }
      if (start < end) {
        if (secOfDay >= start && secOfDay < end) {
          return true;
        }
      } else {
        if (secOfDay >= start) {
          return true;
        }
      }
    }
    const prevBase = getBaseIndex(prevDayOfWeek);
    for (let i = 0; i < 5; i++) {
      const start = rawParams[prevBase + i * 2];
      const end = rawParams[prevBase + i * 2 + 1];
      if (start === void 0 || end === void 0 || start <= end) {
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
  isHotWaterAllowed(rawValues, rawParams, leadMinutes = 0) {
    const wwOpMode = rawParams[4];
    if (wwOpMode === 3 || wwOpMode === 4) {
      return false;
    }
    if (wwOpMode === 2) {
      return true;
    }
    if (leadMinutes <= 0) {
      const opStateWw = rawValues[124];
      if (opStateWw !== void 0) {
        return opStateWw !== 0 && opStateWw !== 3;
      }
    }
    const targetDate = new Date(Date.now() + leadMinutes * 6e4);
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
  async activateForcedHeatingBoost(reason = "CycleOpt", deltaK = 2) {
    var _a, _b;
    const config = this.config;
    const baseOffset = parseFloat(String((_a = config.sync_heating_temperature) != null ? _a : 0).replace(",", ".")) || 0;
    const maxAllowedOffset = this.isShiModbusActive() ? 10 : 5;
    let targetOffset = Math.round((baseOffset + Math.max(0.5, deltaK)) * 10) / 10;
    targetOffset = Math.min(targetOffset, maxAllowedOffset);
    if ((0, import_pvManager.isPvBoostActive)(this)) {
      const currentState = await this.getStateAsync((0, import_stateMapping.getDpPath)("heating_temperature"));
      if (typeof (currentState == null ? void 0 : currentState.val) === "number" && currentState.val > targetOffset) {
        targetOffset = currentState.val;
      }
    }
    const currentHeatingState = await this.getStateAsync((0, import_stateMapping.getDpPath)("heating_temperature"));
    if (this.forcedHeatingBoostActive && (currentHeatingState == null ? void 0 : currentHeatingState.val) === targetOffset) {
      this.forcedHeatingReason = reason;
      await this.updateAdapterOverrideStates();
      return;
    }
    const isSim = (0, import_decisionLogger.isSimulationMode)(this);
    const usesModbusHz = Boolean(
      ((_b = this.modbusManager) == null ? void 0 : _b.isAvailable) && config.modbus_active && config.sync_modbus_holding_23 === true
    );
    await this.syncConfigValue("heating_temperature", targetOffset);
    await (0, import_decisionLogger.recordDecision)(this, {
      rule: reason === "ForcedHeating" ? "Action" : "CycleOpt",
      outcome: isSim ? "simulated" : "applied",
      channel: isSim ? "simulation" : usesModbusHz ? "modbus" : "tcp",
      target: "heating_temperature",
      requestedValue: targetOffset,
      confirmedValue: isSim ? null : targetOffset,
      summary: this.config.language === "de" ? `${isSim ? "W\xFCrde Heiztakt anheben" : "Heiztakt angehoben"} (${reason}): Parallelverschiebung auf +${targetOffset} K.` : `${isSim ? "Would boost heating cycle" : "Heating cycle boosted"} (${reason}): Offset set to +${targetOffset} K.`,
      metrics: { deltaK: deltaK != null ? deltaK : 0, targetOffset }
    });
    if (!isSim) {
      this.forcedHeatingBoostActive = true;
      this.forcedHeatingReason = reason;
      await this.updateAdapterOverrideStates();
    }
    if (this.isDebugLogActive) {
      (0, import_logger.writeLog)(
        `[${reason}] ${isSim ? "[SIMULATION] Would set" : "Setting"} dynamic heating offset to +${targetOffset} K (base: ${baseOffset} K, delta: +${deltaK} K, SHI: ${this.isShiModbusActive()}).`,
        "info",
        this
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
  async resetForcedHeatingBoost(reapplyPv = true) {
    var _a;
    if (!this.forcedHeatingBoostActive) {
      this.forcedHeatingExtendStartTs = null;
      return;
    }
    const prevReason = this.forcedHeatingReason;
    const prevExtendStartTs = this.forcedHeatingExtendStartTs;
    if (reapplyPv && (0, import_pvManager.isPvBoostActive)(this) && !(0, import_pvManager.isPvWaitingForCycleEnd)(this)) {
      this.forcedHeatingBoostActive = false;
      this.forcedHeatingReason = "";
      this.forcedHeatingExtendStartTs = null;
      try {
        await (0, import_pvManager.evaluatePvBoost)(this, true);
        await this.updateAdapterOverrideStates();
        return;
      } catch (err) {
        this.forcedHeatingBoostActive = true;
        this.forcedHeatingReason = prevReason;
        this.forcedHeatingExtendStartTs = prevExtendStartTs;
        await this.updateAdapterOverrideStates();
        throw err;
      }
    }
    const config = this.config;
    const baseOffset = parseFloat(String((_a = config.sync_heating_temperature) != null ? _a : 0).replace(",", ".")) || 0;
    await this.syncConfigValue("heating_temperature", baseOffset);
    this.forcedHeatingBoostActive = false;
    this.forcedHeatingReason = "";
    this.forcedHeatingExtendStartTs = null;
    await this.updateAdapterOverrideStates();
    if (this.isDebugLogActive) {
      (0, import_logger.writeLog)(`[CycleOpt] Resetting temporary heating offset back to ${baseOffset} K.`, "info", this);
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
  async triggerForcedHotWaterCoupling(config, wwSoll, wwIst, wwHysterese) {
    var _a, _b, _c;
    const fallbackWw = parseFloat(String((_a = config.sync_warmwater_target_temperature) != null ? _a : 54).replace(",", ".")) || 54;
    const nextOriginalTarget = config.idle_defaults_aktiv === true ? fallbackWw : wwSoll;
    let forceSoll = Math.max(wwSoll, wwIst + wwHysterese + 1.5);
    if ((0, import_pvManager.isPvBoostActive)(this)) {
      const boostWw = parseFloat(String((_b = config.pv_boost_ww) != null ? _b : 0).replace(",", ".")) || 0;
      const pvTarget = fallbackWw + boostWw;
      forceSoll = Math.max(forceSoll, pvTarget);
    }
    forceSoll = Math.min(70, Math.max(30, Math.round(forceSoll * 10) / 10));
    const isSim = (0, import_decisionLogger.isSimulationMode)(this);
    const usesModbusWw = Boolean(
      ((_c = this.modbusManager) == null ? void 0 : _c.isAvailable) && config.modbus_active && config.sync_modbus_holding_5 === true
    );
    await this.syncConfigValue("temperature_hot_water_target", forceSoll);
    await (0, import_decisionLogger.recordDecision)(this, {
      rule: "CycleOpt",
      outcome: isSim ? "simulated" : "applied",
      channel: isSim ? "simulation" : usesModbusWw ? "modbus" : "tcp",
      target: "temperature_hot_water_target",
      requestedValue: forceSoll,
      confirmedValue: isSim ? null : forceSoll,
      summary: this.config.language === "de" ? `${isSim ? "W\xFCrde Warmwasser ankoppeln" : "Warmwasser angekoppelt"}: Zieltemperatur tempor\xE4r auf ${forceSoll} \xB0C.` : `${isSim ? "Would couple hot water" : "Hot water coupled"}: Target temporarily set to ${forceSoll} \xB0C.`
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
  async restoreForcedWwTarget(reapplyPv = true) {
    var _a, _b;
    const config = this.config;
    const fallbackWw = parseFloat(String((_a = config.sync_warmwater_target_temperature) != null ? _a : 54).replace(",", ".")) || 54;
    const targetWw = (_b = this.forcedWwOriginalTarget) != null ? _b : fallbackWw;
    if (reapplyPv && (0, import_pvManager.isPvBoostActive)(this) && !(0, import_pvManager.isPvWaitingForCycleEnd)(this)) {
      await (0, import_pvManager.evaluatePvBoost)(this, true);
      this.forcedWwOriginalTarget = null;
      await this.updateAdapterOverrideStates();
      return;
    }
    await this.syncConfigValue("temperature_hot_water_target", targetWw);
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
  async istBetriebszustandAelterAls(minutes, rawValues = []) {
    var _a;
    try {
      const controllerSec = rawValues[120];
      if (typeof controllerSec === "number" && controllerSec > 0 && controllerSec / 60 >= minutes) {
        return true;
      }
      const state = await this.getStateAsync((0, import_stateMapping.getDpPath)("WP_BZ_akt"));
      const lastChange = (_a = state == null ? void 0 : state.lc) != null ? _a : 0;
      return (Date.now() - lastChange) / 6e4 >= minutes;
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
  async runOptimizationSchedule(rawValues = [], rawParams = []) {
    var _a, _b, _c, _d, _e, _f, _g, _h;
    try {
      const config = this.config;
      if (config.operation_mode === "readonly") {
        return;
      }
      if (rawValues.length === 0) {
        (0, import_logger.writeLog)("Skipping optimization schedule: No fresh live telemetry (CMD 3004) available.", "warn", this);
        return;
      }
      const effectiveParams = rawParams.length > 0 ? rawParams : this.currentRawParams;
      const bzState = await this.getStateAsync((0, import_stateMapping.getDpPath)("WP_BZ_akt"));
      const bzVal = rawValues[80] !== void 0 ? String(rawValues[80]) : bzState && bzState.val !== null ? String(bzState.val).trim() : "";
      const regelungAktivState = await this.getStateAsync((0, import_stateMapping.getDpPath)("Regelung_Aktiv"));
      const isRegelungAktiv = (regelungAktivState == null ? void 0 : regelungAktivState.val) === true;
      const istHeizen = bzVal === "0";
      const istWarmwasser = bzVal === "1";
      const istAbtauen = bzVal === "4";
      const istLeerlauf = bzVal === "5";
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
          if (this.lastBzVal === "1" && (config.idle_defaults_aktiv === true || this.forcedWwOriginalTarget !== null)) {
            await this.restoreForcedWwTarget();
          }
          if (config.zip_optimierung_aktiv === true) {
            await this.syncConfigValue("zip_aktiv", (_a = config.zip_aktiv) != null ? _a : 0);
          }
          if (config.hup_optimierung_aktiv === true) {
            await this.syncConfigValue(
              "heating_system_circ_pump_voltage_minimal",
              (_b = config.sync_heating_system_circ_pump_voltage_minimal_heating) != null ? _b : 3
            );
            await this.syncConfigValue(
              "heating_system_circ_pump_voltage_nominal",
              (_c = config.sync_heating_system_circ_pump_voltage_nominal_heating) != null ? _c : 7
            );
          }
          if (isRegelungAktiv && this.forcedHeatingReason !== "CycleOpt-Extend") {
            await this.syncConfigValue("Heizen_nach_Wasser", (_d = config.Heating_after_warmwater) != null ? _d : false);
          }
        } else if (istWarmwasser) {
          const nachWasserTransition = await this.getStateAsync((0, import_stateMapping.getDpPath)("Heizen_nach_Wasser"));
          if (!(nachWasserTransition == null ? void 0 : nachWasserTransition.val) && this.forcedHeatingBoostActive) {
            await this.resetForcedHeatingBoost();
          }
          if (config.zip_optimierung_aktiv === true) {
            const mode = config.zip_control_mode || "controller";
            const actors = config.actors || [];
            const validActors = actors.filter(
              (a) => a.zip_external_relay_id && a.zip_external_relay_id.trim() !== ""
            );
            const canRunWearFree = mode === "actor" && validActors.length > 0 || mode === "modbus" && ((_e = this.modbusManager) == null ? void 0 : _e.isAvailable);
            if (canRunWearFree) {
              if (this.isDebugLogActive) {
                this.log.debug(
                  `[ZIP] Wear-free mode (${mode}) active. Starting circulation synchronous to hot water generation.`
                );
              }
              await this.syncConfigValue("zip_aktiv", (_f = config.zip_aktiv_ww) != null ? _f : 120);
              await this.setOwnStateIfDifferent((0, import_stateMapping.getDpPath)("Activate_Zip"), true, false);
            }
          }
          if (config.hup_optimierung_aktiv === true) {
            await this.syncConfigValue(
              "heating_system_circ_pump_voltage_minimal",
              (_g = config.sync_heating_system_circ_pump_voltage_minimal_water) != null ? _g : 3
            );
            await this.syncConfigValue(
              "heating_system_circ_pump_voltage_nominal",
              (_h = config.sync_heating_system_circ_pump_voltage_nominal_water) != null ? _h : 10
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
        aelterAls3
      ] = await Promise.all([
        this.getStateAsync((0, import_stateMapping.getDpPath)("Wamwassertemperatur_Soll")),
        this.getStateAsync((0, import_stateMapping.getDpPath)("temperature_hot_water_target")),
        this.getStateAsync((0, import_stateMapping.getDpPath)("Wamwassertemperatur_Ist")),
        this.getStateAsync((0, import_stateMapping.getDpPath)("temperature_return")),
        this.getStateAsync((0, import_stateMapping.getDpPath)("spreizung_vorlauf_ruecklauf")),
        this.getStateAsync((0, import_stateMapping.getDpPath)("VD1out")),
        this.getStateAsync((0, import_stateMapping.getDpPath)("hotWaterTemperatureHysteresis")),
        this.getStateAsync((0, import_stateMapping.getDpPath)("temperature_target_return")),
        this.getStateAsync((0, import_stateMapping.getDpPath)("heating_system_circ_pump_voltage_nominal")),
        this.getStateAsync((0, import_stateMapping.getDpPath)("returnTemperatureHysteresis")),
        this.getStateAsync((0, import_stateMapping.getDpPath)("Heizen_nach_Wasser")),
        this.getStateAsync((0, import_stateMapping.getDpPath)("Mitteltemperatur")),
        this.getStateAsync((0, import_stateMapping.getDpPath)("thresholdHeatingLimit")),
        this.getStateAsync((0, import_stateMapping.getDpPath)("heatingLimit")),
        this.istBetriebszustandAelterAls(10, rawValues),
        this.istBetriebszustandAelterAls(3, rawValues)
      ]);
      const wwSoll = typeof (wwSollState == null ? void 0 : wwSollState.val) === "number" && Number.isFinite(wwSollState.val) ? wwSollState.val : typeof (wwTargetParamState == null ? void 0 : wwTargetParamState.val) === "number" && Number.isFinite(wwTargetParamState.val) ? wwTargetParamState.val : rawValues[18] !== void 0 ? rawValues[18] / 10 : effectiveParams[105] !== void 0 ? effectiveParams[105] / 10 : null;
      const wwIst = typeof (wwIstState == null ? void 0 : wwIstState.val) === "number" && Number.isFinite(wwIstState.val) ? wwIstState.val : rawValues[17] !== void 0 ? rawValues[17] / 10 : null;
      const ruecklauf = typeof (ruecklaufState == null ? void 0 : ruecklaufState.val) === "number" && Number.isFinite(ruecklaufState.val) ? ruecklaufState.val : rawValues[11] !== void 0 ? rawValues[11] / 10 : null;
      const ruecklaufSoll = typeof (ruecklaufSollState == null ? void 0 : ruecklaufSollState.val) === "number" && Number.isFinite(ruecklaufSollState.val) ? ruecklaufSollState.val : rawValues[12] !== void 0 ? rawValues[12] / 10 : null;
      const spreizung = typeof (spreizungState == null ? void 0 : spreizungState.val) === "number" && Number.isFinite(spreizungState.val) ? spreizungState.val : rawValues[10] !== void 0 && rawValues[11] !== void 0 ? (rawValues[10] - rawValues[11]) / 10 : null;
      const vd1 = (vd1State == null ? void 0 : vd1State.val) !== void 0 && (vd1State == null ? void 0 : vd1State.val) !== null ? vd1State.val === 1 || vd1State.val === true || String(vd1State.val).toLowerCase() === "true" : rawValues[44] === 1;
      const wwHysterese = typeof (wwHystereseState == null ? void 0 : wwHystereseState.val) === "number" && Number.isFinite(wwHystereseState.val) ? wwHystereseState.val : effectiveParams[74] !== void 0 ? effectiveParams[74] / 10 : 2;
      const currentHupVolt = typeof (currentHupVoltState == null ? void 0 : currentHupVoltState.val) === "number" && Number.isFinite(currentHupVoltState.val) ? currentHupVoltState.val : 7;
      const heizenHysterese = typeof (heizenHystereseState == null ? void 0 : heizenHystereseState.val) === "number" && Number.isFinite(heizenHystereseState.val) ? heizenHystereseState.val : effectiveParams[88] !== void 0 ? effectiveParams[88] / 10 : 1.5;
      const mitteltemperatur = typeof (mitteltempState == null ? void 0 : mitteltempState.val) === "number" && Number.isFinite(mitteltempState.val) ? mitteltempState.val : rawValues[16] !== void 0 ? rawValues[16] / 10 : 0;
      const thresholdHeatingLimit = typeof (thresholdHeatingLimitState == null ? void 0 : thresholdHeatingLimitState.val) === "number" && Number.isFinite(thresholdHeatingLimitState.val) ? thresholdHeatingLimitState.val : effectiveParams[700] !== void 0 ? effectiveParams[700] / 10 : 15;
      const isHeatingLimitEnabled = (heatingLimitState == null ? void 0 : heatingLimitState.val) !== void 0 && (heatingLimitState == null ? void 0 : heatingLimitState.val) !== null ? heatingLimitState.val === 1 || heatingLimitState.val === true || String(heatingLimitState.val) === "1" || String(heatingLimitState.val).toLowerCase() === "true" : effectiveParams[699] === 1;
      const nachWasser = Boolean(nachWasserState == null ? void 0 : nachWasserState.val);
      const isHeatingAllowedByLimit = !isHeatingLimitEnabled || mitteltemperatur < thresholdHeatingLimit;
      const heatingAllowed = this.isHeatingAllowed(rawValues, effectiveParams, isHeatingAllowedByLimit);
      const wwAllowedNow = this.isHotWaterAllowed(rawValues, effectiveParams, 0);
      const wwAllowedSoon = this.isHotWaterAllowed(rawValues, effectiveParams, WW_LEAD_PREVIEW_MIN);
      const dynamicDeltaK = Math.round((heizenHysterese + 0.5) * 10) / 10;
      if (istHeizen) {
        const isCycleExtendActive = this.forcedHeatingBoostActive && this.forcedHeatingReason === "CycleOpt-Extend";
        if (aelterAls10 && vd1) {
          if (!isCycleExtendActive) {
            await this.resetForcedHeatingBoost();
          }
          if (spreizung !== null) {
            this.lastPumpOptimization = await (0, import_hupManager.handleHupOptimization)(
              this,
              istHeizen,
              spreizung,
              currentHupVolt,
              this.lastPumpOptimization
            );
          }
        }
        if (isRegelungAktiv && ruecklauf !== null && ruecklaufSoll !== null) {
          const hasValidWwNeed = wwSoll !== null && wwIst !== null && wwIst >= 5 && wwIst <= 85 && wwSoll - wwIst > 2;
          const rlZielErreicht = ruecklauf >= ruecklaufSoll + heizenHysterese - 0.1;
          const rlKurzVorEnde = ruecklauf >= ruecklaufSoll + heizenHysterese - CYCLE_EXTEND_APPROACH_MARGIN_K;
          const extendExpired = this.forcedHeatingExtendStartTs !== null && Date.now() - this.forcedHeatingExtendStartTs >= MAX_CYCLE_EXTEND_MS;
          if (isCycleExtendActive) {
            if (wwAllowedNow && hasValidWwNeed && wwSoll !== null && wwIst !== null) {
              await this.syncConfigValue("Heizen_nach_Wasser", false);
              await this.triggerForcedHotWaterCoupling(config, wwSoll, wwIst, wwHysterese);
              await this.resetForcedHeatingBoost();
              if (this.isDebugLogActive) {
                (0, import_logger.writeLog)(
                  `[CycleOpt-Extend] DHW window opened (WW: ${wwIst}/${wwSoll}\xB0C). Seamless handover to DHW triggered.`,
                  "info",
                  this
                );
              }
            } else if (extendExpired || !wwAllowedSoon || !hasValidWwNeed || !heatingAllowed || !vd1) {
              if (this.isDebugLogActive) {
                (0, import_logger.writeLog)(
                  `[CycleOpt-Extend] Ending heating cycle extension (expired=${extendExpired}, wwSoon=${wwAllowedSoon}, wwNeed=${hasValidWwNeed}, heatingAllowed=${heatingAllowed}, vd1=${vd1}).`,
                  "info",
                  this
                );
              }
              await this.resetForcedHeatingBoost();
            }
          } else {
            if (rlZielErreicht) {
              if (aelterAls3) {
                await this.syncConfigValue("Heizen_nach_Wasser", false);
              }
              if (aelterAls3 && wwAllowedNow && hasValidWwNeed && wwSoll !== null && wwIst !== null) {
                await this.triggerForcedHotWaterCoupling(config, wwSoll, wwIst, wwHysterese);
              }
            }
            if (aelterAls3 && vd1 && heatingAllowed && rlKurzVorEnde && !wwAllowedNow && wwAllowedSoon && hasValidWwNeed) {
              await this.syncConfigValue("Heizen_nach_Wasser", false);
              await this.activateForcedHeatingBoost("CycleOpt-Extend", dynamicDeltaK);
              if (!(0, import_decisionLogger.isSimulationMode)(this)) {
                this.forcedHeatingExtendStartTs = Date.now();
              }
              if (this.isDebugLogActive) {
                (0, import_logger.writeLog)(
                  `[CycleOpt-Extend] Extending running heating cycle until DHW lock ends (RL: ${ruecklauf}/${ruecklaufSoll}\xB0C, WW: ${wwIst}/${wwSoll}\xB0C, Offset: +${dynamicDeltaK}K).`,
                  "info",
                  this
                );
              }
            } else if (!rlZielErreicht && !nachWasser && config.Heating_after_warmwater === true) {
              await this.syncConfigValue("Heizen_nach_Wasser", true);
            }
          }
        } else if (!isRegelungAktiv && isCycleExtendActive) {
          await this.resetForcedHeatingBoost();
        }
      }
      if (istWarmwasser) {
        if (vd1 && this.forcedWwOriginalTarget !== null) {
          await this.restoreForcedWwTarget();
        }
        if (nachWasser && isRegelungAktiv && heatingAllowed) {
          await this.activateForcedHeatingBoost("CycleOpt-AfterWW", dynamicDeltaK);
        }
      }
      if (istLeerlauf) {
        if (config.zip_optimierung_aktiv === true) {
          const wwBelowThreshold = wwIst !== null && wwSoll !== null && wwIst <= wwSoll - wwHysterese;
          const rlBelowThreshold = ruecklauf !== null && ruecklaufSoll !== null && ruecklauf <= ruecklaufSoll - heizenHysterese;
          if (wwBelowThreshold || rlBelowThreshold) {
            await (0, import_zipManager.stopZipAndDeaeration)(this);
          }
        }
        if (isRegelungAktiv && wwIst !== null && wwSoll !== null && ruecklauf !== null && ruecklaufSoll !== null) {
          if (wwAllowedSoon && heatingAllowed && wwSoll - wwIst >= wwHysterese - 1.5 && ruecklauf <= ruecklaufSoll) {
            if (this.isDebugLogActive) {
              (0, import_logger.writeLog)(
                `[CycleOpt] Pre-starting heating before WW (WW: ${wwIst}/${wwSoll}\xB0C, Hyst: ${wwHysterese}K, RL: ${ruecklauf}/${ruecklaufSoll}\xB0C, Offset: +${dynamicDeltaK}K).`,
                "info",
                this
              );
            }
            await this.activateForcedHeatingBoost("CycleOpt-PreHeat", dynamicDeltaK);
          } else if (this.forcedHeatingBoostActive && this.forcedHeatingReason === "CycleOpt-PreHeat") {
            await this.resetForcedHeatingBoost();
          }
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      (0, import_logger.writeLog)(`Error occurred during runOptimizationSchedule loop execution: ${msg}`, "error", this);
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
  async updateData() {
    if (this.updateRunning) {
      return;
    }
    if (this.isWriting) {
      if (this.isDebugLogActive) {
        this.log.debug("Skipping read cycle because a write operation is currently in progress.");
      }
      return;
    }
    this.updateRunning = true;
    try {
      let rawParams = [];
      let rawValues = [];
      let paramReadError = "";
      let valueReadError = "";
      this.isReadingRaw = true;
      try {
        try {
          rawParams = await (0, import_rawFunctions.readAllRaw)(this, 3003);
          if (rawParams.length > 0) {
            this.currentRawParams = rawParams;
          }
        } catch (err) {
          paramReadError = err instanceof Error ? err.message : String(err);
          this.log.debug(`Raw parameter acquisition response error (Command 3003): ${paramReadError}`);
        }
        await (0, import_utils.delay)(this, 200);
        try {
          rawValues = await (0, import_rawFunctions.readAllRaw)(this, 3004);
        } catch (err) {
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
          `No telemetry or parameter data received from heat pump (${valueReadError || paramReadError || "empty response"}).`
        );
      }
      const config = this.config;
      const effectiveParamsForZwe = hasRawParams ? rawParams : this.currentRawParams;
      const includeZweInHeating = config.include_zwe_in_heating_energy === true;
      const zweEnergyKwh = includeZweInHeating && typeof effectiveParamsForZwe[1059] === "number" && Number.isFinite(effectiveParamsForZwe[1059]) && effectiveParamsForZwe[1059] > 0 ? Math.round(effectiveParamsForZwe[1059] / 10 * 100) / 100 : 0;
      const modbusData = config.modbus_active && this.modbusManager ? await this.modbusManager.readAllRegisters() : null;
      if (hasRawValues) {
        this.errorCount = 0;
        this.telemetryErrorCount = 0;
        this.offlineNotified = false;
        await this.setStateChangedAsync("info.connection", { val: true, ack: true });
        await this.setState("info.lastUpdate", { val: (/* @__PURE__ */ new Date()).toLocaleString("de-DE"), ack: true });
      } else {
        this.telemetryErrorCount++;
        this.errorCount++;
        (0, import_logger.writeLog)(
          `Partial poll (${this.telemetryErrorCount}/${this.MAX_ERRORS}): Parameters (CMD 3003) loaded, but live telemetry (CMD 3004) failed (${valueReadError || "empty response"}). Updating parameter display states only and skipping control/optimization.`,
          "warn",
          this
        );
        if (this.telemetryErrorCount >= this.MAX_ERRORS) {
          await this.setStateChangedAsync("info.connection", { val: false, ack: true });
          if (!this.offlineNotified) {
            this.offlineNotified = true;
            const msg = "Heat pump live telemetry (CMD 3004) repeatedly unavailable. Flagging connection status as disconnected and pausing control.";
            (0, import_logger.writeLog)(msg, "warn", this);
            (0, import_notificationManager.sendTelegramNotification)(this, msg);
          }
        }
      }
      const statePromises = [];
      for (const [key, definition] of Object.entries(import_stateMapping.STATE_MAPPING)) {
        if (definition.isVirtual || key === "thermalenergy_total" || key === "energy_total") {
          continue;
        }
        if (!(0, import_objectManager.isStateEnabled)(key, definition, config, this.currentVisibilities)) {
          continue;
        }
        const luxId = definition.luxWriteId || key;
        let value = void 0;
        let appliedFactor = definition.factor;
        if (key === "heating_system_circ_pump_voltage_nominal" || key === "heating_system_circ_pump_voltage_minimal") {
          appliedFactor = config.hup_voltage_factor !== void 0 ? Number(config.hup_voltage_factor) : 100;
        }
        if (definition.dataSource) {
          switch (definition.dataSource) {
            case "raw_parameter":
              value = hasRawParams ? rawParams[parseInt(luxId, 10)] : void 0;
              if (value !== void 0) {
                if (appliedFactor) {
                  value /= appliedFactor;
                } else if (definition.unit === "\xB0C") {
                  value /= 10;
                }
              }
              break;
            case "raw_value":
              value = hasRawValues ? rawValues[parseInt(luxId, 10)] : void 0;
              if (value !== void 0) {
                if (appliedFactor) {
                  value /= appliedFactor;
                } else if (definition.unit === "\xB0C") {
                  value /= 10;
                }
              }
              break;
            case "parameter":
            case "value":
            case "additional":
              value = void 0;
              break;
          }
        } else {
          if (/^\d+$/.test(luxId)) {
            const idx = parseInt(luxId, 10);
            const isParam = definition.folder.startsWith("Settings");
            value = isParam ? hasRawParams ? rawParams[idx] : void 0 : hasRawValues ? rawValues[idx] : void 0;
            if (value !== void 0) {
              if (appliedFactor) {
                value /= appliedFactor;
              } else if (definition.unit === "\xB0C") {
                value /= 10;
              }
            }
          } else {
            value = void 0;
          }
        }
        if (modbusData && config.modbus_active && definition.modbus && config[definition.modbus.configKey] === true) {
          const reg = definition.modbus.register;
          if (definition.modbus.type === "holding" && modbusData.holdings[reg] !== void 0) {
            value = modbusData.holdings[reg];
            if (appliedFactor) {
              value /= appliedFactor;
            } else if (definition.unit === "\xB0C") {
              value /= 10;
            }
          } else if (definition.modbus.type === "coil" && modbusData.coils[reg] !== void 0) {
            value = modbusData.coils[reg] ? 1 : 0;
          }
        }
        if (value !== void 0 && typeof value === "number" && (appliedFactor || definition.unit === "\xB0C")) {
          value = Math.round(value * 100) / 100;
        }
        if (zweEnergyKwh > 0 && typeof value === "number" && (key === "energy_heating" || key === "thermalenergy_heating")) {
          value = Math.round((value + zweEnergyKwh) * 100) / 100;
        }
        if (value !== void 0) {
          if (definition.type === "number" && typeof value === "string") {
            value = value.toLowerCase() === "ein" ? 1 : value.toLowerCase() === "aus" ? 0 : parseFloat(value);
          } else if (definition.type === "boolean") {
            value = value === true || value === 1 || String(value).toLowerCase() === "ein" || String(value).toLowerCase() === "true";
          } else if (definition.type === "json" && typeof value === "object") {
            value = JSON.stringify(value);
          }
          let finalSeconds = Number(value);
          if (definition.isDurationFormat && key === "Time_WPein_akt" && finalSeconds === 1) {
            finalSeconds = 0;
          }
          if (definition.isDurationFormat) {
            value = (0, import_convert.formatTimerSecondsToTime)(finalSeconds);
          } else if (definition.role && ["value.datetime", "value.time", "date"].includes(definition.role)) {
            const totalSeconds = typeof value === "number" ? value : parseInt(value, 10);
            if (!isNaN(totalSeconds) && totalSeconds >= 0) {
              if (totalSeconds < 86400) {
                const h = Math.floor(totalSeconds / 3600).toString().padStart(2, "0");
                const m = Math.floor(totalSeconds % 3600 / 60).toString().padStart(2, "0");
                value = `${h}:${m}`;
              } else {
                value = new Date(totalSeconds * 1e3).toISOString().replace("T", " ").substring(0, 19);
              }
            }
          }
          let targetIoBrokerType = definition.type === "json" ? "string" : definition.type;
          if (definition.role && ["value.datetime", "value.time", "date"].includes(definition.role)) {
            targetIoBrokerType = "string";
          }
          if (targetIoBrokerType === "string" && typeof value !== "string") {
            value = String(value);
          } else if (targetIoBrokerType === "number" && typeof value !== "number") {
            value = Number(value);
          } else if (targetIoBrokerType === "boolean" && typeof value !== "boolean") {
            value = Boolean(value);
          }
          const stateId = `${definition.folder}.${key}`;
          const isEnergyCounter = typeof value === "number" && !definition.write && definition.unit === "kWh" && key.toLowerCase().includes("energy");
          if (isEnergyCounter) {
            statePromises.push(
              (async () => {
                var _a;
                const oldState = await this.getStateAsync(stateId);
                if (oldState && typeof oldState.val === "number" && value < oldState.val) {
                  const nextStreak = ((_a = this.energyResetStreaks.get(stateId)) != null ? _a : 0) + 1;
                  if (nextStreak < ENERGY_RESET_CONFIRM_POLLS) {
                    this.energyResetStreaks.set(stateId, nextStreak);
                    (0, import_logger.writeLog)(
                      `Ignored transient energy counter drop for '${stateId}' (${oldState.val} -> ${value} kWh, ${nextStreak}/${ENERGY_RESET_CONFIRM_POLLS}).`,
                      "debug",
                      this
                    );
                    return;
                  }
                  this.energyResetStreaks.delete(stateId);
                  (0, import_logger.writeLog)(
                    `Confirmed energy counter reset for '${stateId}' (${oldState.val} -> ${value} kWh). Applying new value.`,
                    "info",
                    this
                  );
                } else {
                  this.energyResetStreaks.delete(stateId);
                }
                await this.setStateChangedAsync(stateId, { val: value, ack: true });
              })()
            );
          } else {
            statePromises.push(this.setStateChangedAsync(stateId, { val: value, ack: true }));
          }
        }
      }
      await Promise.all(statePromises);
      if (hasRawParams) {
        await (0, import_virtualStates.calculateTotalEnergy)(this, rawParams);
        await (0, import_virtualStates.updateTimerTables)(this, rawParams);
      }
      if (hasRawValues || hasRawParams) {
        await (0, import_virtualStates.updateCustomStates)(this, rawValues, rawParams);
      }
      if (!hasRawValues) {
        return;
      }
      await (0, import_virtualStates.calculateTotalThermalEnergy)(this, rawValues);
      const fehlerDp = (0, import_stateMapping.getDpPath)("Fehlerspeicher");
      const oldFehlerState = fehlerDp ? await this.getStateAsync(fehlerDp) : null;
      const oldFehlerVal = oldFehlerState == null ? void 0 : oldFehlerState.val;
      await (0, import_virtualStates.updateErrorHistory)(this, rawValues);
      const newFehlerState = fehlerDp ? await this.getStateAsync(fehlerDp) : null;
      const newFehlerVal = newFehlerState == null ? void 0 : newFehlerState.val;
      await (0, import_notificationManager.checkAndSendErrorNotifications)(this, oldFehlerVal, newFehlerVal, { awaitDelivery: false });
      const abschaltungDp = (0, import_stateMapping.getDpPath)("Abschaltungen");
      const oldAbschaltungState = abschaltungDp ? await this.getStateAsync(abschaltungDp) : null;
      const oldAbschaltungVal = oldAbschaltungState == null ? void 0 : oldAbschaltungState.val;
      await (0, import_virtualStates.updateOutageHistory)(this, rawValues);
      const newAbschaltungState = abschaltungDp ? await this.getStateAsync(abschaltungDp) : null;
      const newAbschaltungVal = newAbschaltungState == null ? void 0 : newAbschaltungState.val;
      await (0, import_notificationManager.checkAndSendOutageNotifications)(this, oldAbschaltungVal, newAbschaltungVal, { awaitDelivery: false });
      await (0, import_virtualStates.calculateTemperatureSpread)(this);
      const statusRawParams = hasRawParams ? [...rawParams] : [...this.currentRawParams];
      if (modbusData && config.modbus_active && config.sync_modbus_holding_23 === true && modbusData.holdings[23] !== void 0) {
        statusRawParams[1] = modbusData.holdings[23];
      }
      await (0, import_virtualStates.updateStatusStrings)(this, rawValues, statusRawParams);
      await (0, import_virtualStates.updateSystemInfos)(this, rawValues);
      const bzState = await this.getStateAsync((0, import_stateMapping.getDpPath)("WP_BZ_akt"));
      const currentBzVal = rawValues[80] !== void 0 ? String(rawValues[80]) : bzState && bzState.val !== null ? String(bzState.val).trim() : "";
      (0, import_logger.writeLog)(`=> Rufe jetzt den COP Manager auf. BZ ist: ${currentBzVal}`, "debug", this);
      await (0, import_copManager.processCopData)(this, currentBzVal);
      if (hasRawParams || this.currentRawParams.length > 0) {
        await this.runOptimizationSchedule(rawValues, hasRawParams ? rawParams : this.currentRawParams);
      } else {
        (0, import_logger.writeLog)(
          "Skipping optimization schedule: No parameter snapshot (CMD 3003) available yet.",
          "warn",
          this
        );
      }
      if (this.heatingCircuitManager) {
        const [bzSt, vd1St, vlSt, rlSt] = await Promise.all([
          this.getStateAsync("Information.08_OperatingState.WP_BZ_akt"),
          this.getStateAsync("Information.03_Outputs.VD1out"),
          this.getStateAsync("Information.01_Temperatures.temperature_supply"),
          this.getStateAsync("Information.01_Temperatures.temperature_return")
        ]);
        const bzAkt = typeof (bzSt == null ? void 0 : bzSt.val) === "number" ? bzSt.val : null;
        const vd1Active = Boolean(vd1St == null ? void 0 : vd1St.val);
        const supplyTemp = typeof (vlSt == null ? void 0 : vlSt.val) === "number" ? vlSt.val : null;
        const returnTemp = typeof (rlSt == null ? void 0 : rlSt.val) === "number" ? rlSt.val : null;
        await this.heatingCircuitManager.onHeatpumpPoll(bzAkt, vd1Active, supplyTemp, returnTemp);
      }
    } catch (err) {
      this.errorCount++;
      this.telemetryErrorCount++;
      (0, import_logger.writeLog)(
        `Communication error encountered (${this.errorCount}/${this.MAX_ERRORS}): ${err.message}`,
        "error",
        this
      );
      if (this.errorCount >= this.MAX_ERRORS) {
        await this.setStateChangedAsync("info.connection", { val: false, ack: true });
        if (!this.offlineNotified) {
          this.offlineNotified = true;
          (0, import_logger.writeLog)(
            "Heat pump controller unreachable. Flagging connection status as disconnected.",
            "warn",
            this
          );
          (0, import_notificationManager.sendTelegramNotification)(
            this,
            "Heat pump controller unreachable. Flagging connection status as disconnected."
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
  onUnload(callback) {
    var _a;
    let callbackInvoked = false;
    const finishUnload = () => {
      if (!callbackInvoked) {
        callbackInvoked = true;
        (0, import_notificationManager.resetNotificationState)(this);
        (0, import_logger.unregisterLogger)(this);
        (0, import_decisionLogger.clearDecisionLog)(this);
        callback();
      }
    };
    (0, import_zipManager.prepareZipShutdown)(this);
    if (this.pollingInterval) {
      this.clearInterval(this.pollingInterval);
      this.pollingInterval = void 0;
    }
    if (this.updateCronJob) {
      this.updateCronJob.cancel();
      this.updateCronJob = void 0;
    }
    (0, import_backupManager.stopAutoBackup)(this);
    if (this.midnightTimer) {
      this.clearTimeout(this.midnightTimer);
      this.midnightTimer = void 0;
    }
    (_a = this.heatingCircuitManager) == null ? void 0 : _a.dispose();
    if (this.isReadingRaw) {
      (0, import_rawFunctions.abortAllTcpConnections)(this);
    }
    const config = this.config;
    const isReadOnly = config.operation_mode === "readonly";
    const shutdownWork = async () => {
      if (!isReadOnly) {
        try {
          await (0, import_zipManager.stopZipAndDeaeration)(this, true);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          (0, import_logger.writeLog)(`Error stopping ZIP during shutdown: ${msg}`, "warn", this);
        }
        try {
          await (0, import_pvManager.forceResetPvBoost)(this);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          (0, import_logger.writeLog)(`Error resetting PV boost during shutdown: ${msg}`, "warn", this);
        }
        if (this.forcedHeatingBoostActive) {
          try {
            await this.resetForcedHeatingBoost(false);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            (0, import_logger.writeLog)(`Error resetting forced heating boost during shutdown: ${msg}`, "warn", this);
          }
        }
        if (this.forcedWwOriginalTarget !== null) {
          try {
            await this.restoreForcedWwTarget(false);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            (0, import_logger.writeLog)(`Error restoring forced WW target during shutdown: ${msg}`, "warn", this);
          }
        }
      } else {
        if (this.zipTimer) {
          this.clearTimeout(this.zipTimer);
          this.zipTimer = void 0;
        }
        if (this.zipCountdownInterval) {
          this.clearInterval(this.zipCountdownInterval);
          this.zipCountdownInterval = void 0;
        }
      }
      await this.updateAdapterOverrideStates();
      try {
        await this.setState("info.connection", { val: false, ack: true });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        (0, import_logger.writeLog)(`Error updating connection state during shutdown: ${msg}`, "warn", this);
      }
      (0, import_logger.writeLog)(
        "Adapter is shutting down. Stopped active ZIP/overrides, cleared intervals, and terminated cleanly.",
        "info",
        this
      );
    };
    let timeoutHandle;
    const timeoutPromise = new Promise((resolve) => {
      timeoutHandle = global.setTimeout(() => {
        (0, import_logger.writeLog)(
          `Shutdown cleanup reached ${SHUTDOWN_TIMEOUT_MS}ms time limit. Completing unload; persisted state will recover on next start.`,
          "warn",
          this
        );
        resolve();
      }, SHUTDOWN_TIMEOUT_MS);
    });
    void Promise.race([shutdownWork(), timeoutPromise]).finally(() => {
      if (timeoutHandle) {
        global.clearTimeout(timeoutHandle);
      }
      (0, import_rawFunctions.abortAllTcpConnections)(this);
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
  async onStateChange(id, state) {
    var _a, _b, _c;
    const config = this.config;
    const isReadOnly = config.operation_mode === "readonly";
    if (!id.startsWith(`${this.namespace}.`)) {
      if (this.heatingCircuitManager) {
        await this.heatingCircuitManager.handleForeignStateChange(id, state);
      }
      if (!state || isReadOnly) {
        return;
      }
      (0, import_pvManager.handlePvFeedInChange)(this, id, state);
      await (0, import_zipManager.checkAndHandleMotionSensor)(this, id, state);
      return;
    }
    if (!state) {
      return;
    }
    if (state.ack) {
      if (!isReadOnly && id.endsWith("WP_BZ_akt")) {
        await (0, import_pvManager.handlePvCycleCheck)(this, Number(state.val));
      }
      return;
    }
    const mappingKey = id.split(".").pop();
    const relativeId = id.replace(`${this.namespace}.`, "");
    if (id.endsWith("check_firmware") && state.val === true) {
      this.log.info("Manuelle Firmware-Update-Pr\xFCfung durch Benutzer gestartet...");
      await this.setState(relativeId, { val: false, ack: true });
      await (0, import_updateManager.checkFirmwareUpdate)(this, true);
      return;
    }
    if (mappingKey === "Schreibe_Debug_Log") {
      await this.setState(relativeId, { val: state.val, ack: true });
      this.isDebugLogActive = state.val === true;
      (0, import_logger.setCustomDebug)(this.isDebugLogActive, this);
      (0, import_logger.writeLog)(
        `Extended debugging telemetry logging mode has been ${this.isDebugLogActive ? "enabled" : "disabled"}.`,
        "info",
        this
      );
      return;
    }
    if (mappingKey === "Dump_Raw_To_Log" && state.val === true) {
      await this.setState(relativeId, { val: false, ack: true });
      await (0, import_rawFunctions.dumpAllRawToLog)(this);
      return;
    }
    if (isReadOnly) {
      (0, import_logger.writeLog)(
        `[Read-Only] Write attempt to '${id}' blocked! Change Operating Mode in adapter settings to enable hardware writes.`,
        "warn",
        this
      );
      return;
    }
    if (id.startsWith(`${this.namespace}.Custom.`)) {
      try {
        const validatedCustom = (0, import_objectManager.getValidatedCustomStates)(config.custom_states).find(
          (entry) => `${this.namespace}.${entry.stateId}` === id
        );
        if (!validatedCustom || validatedCustom.config.source !== "parameter") {
          return;
        }
        let valueToWrite = state.val;
        let ackValue = state.val;
        if (validatedCustom.config.type === "boolean") {
          valueToWrite = state.val ? 1 : 0;
        } else if (validatedCustom.config.type === "datetime") {
          valueToWrite = (0, import_convert.dateStringToUnixSeconds)(state.val);
          if (!Number.isFinite(valueToWrite)) {
            (0, import_logger.writeLog)(
              `Invalid datetime value for custom parameter '${id}': ${String(state.val)}`,
              "warn",
              this
            );
            return;
          }
        } else if (validatedCustom.config.type === "number") {
          const numericVal = typeof state.val === "number" ? state.val : typeof state.val === "string" && state.val.trim() !== "" ? Number(state.val.trim().replace(",", ".")) : NaN;
          if (!Number.isFinite(numericVal)) {
            (0, import_logger.writeLog)(
              `Invalid numeric value for custom parameter '${id}': ${String(state.val)}`,
              "warn",
              this
            );
            return;
          }
          ackValue = numericVal;
          const factor = (_a = validatedCustom.parsedFactor) != null ? _a : 1;
          valueToWrite = Math.round(numericVal / factor);
        }
        if (Number.isFinite(validatedCustom.luxId)) {
          if (this.isDebugLogActive) {
            (0, import_logger.writeLog)(
              `Transmitting modified custom configuration parameter ${validatedCustom.luxId} to hardware layer with payload value ${valueToWrite}`,
              "info",
              this
            );
          }
          await (0, import_rawFunctions.queueWrite)(this, validatedCustom.luxId, valueToWrite);
          await this.setState(relativeId, { val: ackValue, ack: true });
        }
      } catch (err) {
        (0, import_logger.writeLog)(
          `Failed to compile custom value parameter adjustment payload write: ${err.message}`,
          "error",
          this
        );
      }
      return;
    }
    if (!mappingKey) {
      return;
    }
    const definition = import_stateMapping.STATE_MAPPING[mappingKey];
    if (!definition) {
      return;
    }
    try {
      if (mappingKey === "Regelung_Aktiv" || mappingKey === "zip_aktiv") {
        await this.setState(relativeId, { val: state.val, ack: true });
        return;
      }
      if (mappingKey === "Setze_Vorgabewerte" && state.val === true) {
        await this.setState(relativeId, { val: false, ack: true });
        await (0, import_pvManager.forceResetPvBoost)(this);
        await this.setIdleDefaults();
        return;
      }
      if (mappingKey === "Zwangswarmwasser") {
        if (state.val === true) {
          await (0, import_actionHandlers.handleZwangswarmwasser)(this, id);
          await this.updateAdapterOverrideStates();
        }
        return;
      }
      if (mappingKey === "Zwangsheizen") {
        if (state.val === true) {
          await (0, import_actionHandlers.handleZwangsheizen)(this, id);
          await this.updateAdapterOverrideStates();
        }
        return;
      }
      if (mappingKey === "Activate_Zip") {
        if (state.val === true) {
          const durationState = await this.getStateAsync((0, import_stateMapping.getDpPath)("zip_aktiv"));
          const durationSeconds = durationState && typeof durationState.val === "number" ? durationState.val : 120;
          await (0, import_zipManager.handleActivateZip)(this, id, durationSeconds);
        } else {
          await this.setState(relativeId, { val: false, ack: true });
          await (0, import_zipManager.stopZipAndDeaeration)(this);
        }
        return;
      }
      const isModbusEnabled = Boolean(
        this.modbusManager && this.modbusManager.isAvailable && config.modbus_active && definition.modbus && config[definition.modbus.configKey] === true && this.modbusManager.supportsWrite(definition.modbus.register, definition.modbus.type === "coil")
      );
      if (!definition.luxWriteId || definition.write !== true && !isModbusEnabled) {
        return;
      }
      let appliedFactor = definition.factor;
      if (mappingKey === "heating_system_circ_pump_voltage_nominal" || mappingKey === "heating_system_circ_pump_voltage_minimal") {
        appliedFactor = config.hup_voltage_factor !== void 0 ? Number(config.hup_voltage_factor) : 100;
      }
      let valueToWrite = state.val;
      let ackValue = state.val;
      if (typeof valueToWrite === "boolean") {
        valueToWrite = valueToWrite ? 1 : 0;
      } else if (definition.role === "date") {
        valueToWrite = (0, import_convert.dateStringToUnixSeconds)(state.val);
      } else if (definition.isDurationFormat) {
        valueToWrite = (0, import_convert.timeStringToSeconds)(state.val, true);
      } else if (definition.role === "value.time") {
        valueToWrite = (0, import_convert.timeStringToSeconds)(state.val, false);
      } else if (definition.role === "value.datetime") {
        const parsedTime = (0, import_convert.timeStringToSeconds)(state.val, false);
        valueToWrite = Number.isFinite(parsedTime) ? parsedTime : (0, import_convert.dateStringToUnixSeconds)(state.val);
      } else if (definition.type === "number") {
        const numericVal = typeof state.val === "number" ? state.val : typeof state.val === "string" && state.val.trim() !== "" ? Number(state.val.trim().replace(",", ".")) : NaN;
        if (!Number.isFinite(numericVal)) {
          (0, import_logger.writeLog)(
            `Rejected invalid numeric write value for '${mappingKey}': '${String(state.val)}'.`,
            "warn",
            this
          );
          return;
        }
        if (definition.min !== void 0 && numericVal < definition.min || definition.max !== void 0 && numericVal > definition.max) {
          (0, import_logger.writeLog)(
            `Rejected out-of-range write value for '${mappingKey}': ${numericVal} (allowed: ${(_b = definition.min) != null ? _b : "-\u221E"}..${(_c = definition.max) != null ? _c : "+\u221E"}).`,
            "warn",
            this
          );
          return;
        }
        ackValue = numericVal;
        if (appliedFactor) {
          valueToWrite = numericVal * appliedFactor;
        } else if (definition.unit === "\xB0C") {
          valueToWrite = numericVal * 10;
        } else {
          valueToWrite = numericVal;
        }
      }
      if (typeof valueToWrite === "number" && !Number.isFinite(valueToWrite)) {
        (0, import_logger.writeLog)(
          `Rejected invalid write value for '${mappingKey}': '${String(state.val)}' could not be converted cleanly.`,
          "warn",
          this
        );
        return;
      }
      if (isModbusEnabled && definition.modbus) {
        const isCoil = definition.modbus.type === "coil";
        const register = definition.modbus.register;
        await this.modbusManager.writeRegister(register, Number(valueToWrite), isCoil);
        await this.setState(relativeId, { val: ackValue, ack: true });
        return;
      }
      const targetWriteId = parseInt(definition.luxWriteId, 10);
      if (isNaN(targetWriteId) || targetWriteId >= 9e3) {
        return;
      }
      await (0, import_rawFunctions.queueWrite)(this, targetWriteId, valueToWrite);
      await this.setState(relativeId, { val: ackValue, ack: true });
    } catch (err) {
      (0, import_logger.writeLog)(
        `Failed to finalize downstream state change command event pipeline execution loop: ${err.message}`,
        "error",
        this
      );
    }
  }
}
if (require.main !== module) {
  module.exports = (options) => new Luxtronik2Controller(options);
} else {
  (() => new Luxtronik2Controller())();
}
//# sourceMappingURL=main.js.map
