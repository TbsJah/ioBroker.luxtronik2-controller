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
var import_stateUsages = require("./stateUsages");
var import_svgGenerator = require("./svgGenerator");
var import_updateManager = require("./updateManager");
var import_utils = require("./utils");
var import_virtualStates = require("./virtualStates");
var import_widgetHistoryManager = require("./widgetHistoryManager");
var import_zipManager = require("./zipManager");
const ENERGY_RESET_CONFIRM_POLLS = 3;
const SHUTDOWN_TIMEOUT_MS = 4e3;
const CYCLE_EXTEND_APPROACH_MARGIN_K = 0.5;
const WW_LEAD_PREVIEW_MIN = 25;
const MAX_CYCLE_EXTEND_MS = 35 * 6e4;
function getConfigString(val, fallback = "") {
  if (typeof val === "string") {
    const trimmed = val.trim();
    return trimmed !== "" ? trimmed : fallback;
  }
  return fallback;
}
function getConfigNumber(val, fallback) {
  if (typeof val === "number" && Number.isFinite(val)) {
    return val;
  }
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (/^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(trimmed)) {
      const parsed = Number(trimmed.replace(",", "."));
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }
  return fallback;
}
function getHupVoltageFactor(config) {
  const raw = getConfigNumber(config.hup_voltage_factor, 100);
  return Number.isFinite(raw) && raw > 0 ? raw : 100;
}
function parseStrictCoilInput(val) {
  if (typeof val === "boolean") {
    return val;
  }
  if (typeof val === "number") {
    if (val === 1) {
      return true;
    }
    if (val === 0) {
      return false;
    }
    return null;
  }
  if (typeof val === "string") {
    const normalized = val.trim().toLowerCase();
    if (normalized === "true" || normalized === "1") {
      return true;
    }
    if (normalized === "false" || normalized === "0") {
      return false;
    }
  }
  return null;
}
function isUnsignedHoldingDefinition(definition) {
  if (definition.modbus?.isUnsigned === true) {
    return true;
  }
  return definition.max !== void 0 && definition.max > 32767 && (definition.min === void 0 || definition.min >= 0);
}
function readConfirmedNumberState(state, maxAgeSec) {
  if (!state || state.ack !== true) {
    return null;
  }
  if (state.q !== void 0 && state.q !== 0) {
    return null;
  }
  if (maxAgeSec !== void 0 && maxAgeSec > 0) {
    const ts = typeof state.ts === "number" && Number.isFinite(state.ts) ? state.ts : 0;
    if (ts <= 0 || Date.now() - ts > maxAgeSec * 1e3) {
      return null;
    }
  }
  if (typeof state.val === "number" && Number.isFinite(state.val)) {
    return state.val;
  }
  return null;
}
function readConfirmedBooleanState(state) {
  if (!state || state.ack !== true) {
    return null;
  }
  if (state.q !== void 0 && state.q !== 0) {
    return null;
  }
  if (state.val === true || state.val === 1) {
    return true;
  }
  if (state.val === false || state.val === 0) {
    return false;
  }
  if (typeof state.val === "string") {
    const lower = state.val.trim().toLowerCase();
    if (lower === "true" || lower === "1" || lower === "ein") {
      return true;
    }
    if (lower === "false" || lower === "0" || lower === "aus") {
      return false;
    }
  }
  return null;
}
function formatErrorMessage(err) {
  if (err instanceof Error) {
    return err.message;
  }
  if (typeof err === "string") {
    return err;
  }
  return "Unknown error";
}
class Luxtronik2Controller extends utils.Adapter {
  /** Set of all active namespaced state IDs created or managed by the adapter */
  createdStates = /* @__PURE__ */ new Set();
  /** ioBroker timeout handle for the hot water circulation pump macro */
  zipTimer;
  /** Cached copy of the original circulation pump settings before macro activation */
  originalZipConfig = null;
  /** Unix timestamp of the last error dispatched to prevent duplicate notification triggers */
  lastKnownErrorTimestamp = null;
  /** Unix timestamp of the last outage dispatched */
  lastKnownOutageTimestamp;
  /** Timestamp of the last low-flow outage notification */
  lastFlowNotificationTime;
  /** Determines whether verbose debugging output is enabled */
  isDebugLogActive = false;
  /** Known Visibilities (CMD 3005) */
  currentVisibilities = [];
  /** Cache für Rohparameter (CMD 3003) */
  currentRawParams = [];
  /** Erkannte Firmware-Version der Wärmepumpe */
  systemFirmware;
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
  /** Entprellung für echte Zähler-Resets (verhindert 0-Ausreißer, übernimmt konsistente Resets nach 3 Polls) */
  energyResetStreaks = /* @__PURE__ */ new Map();
  /** Tageszähler für native TCP-Schreibzugriffe */
  writeCyclesToday = 0;
  /** Gesamtzähler für native TCP-Schreibzugriffe */
  writeCyclesTotal = 0;
  /** Timer für den täglichen Mitternachts-Reset von `writeCyclesToday` */
  midnightTimer;
  /** Verzögerter Start-Timer für die initiale Firmware-Update-Prüfung */
  initialUpdateCheckTimer;
  /** Modbus Manager für hybride Schreib- und Lesevorgänge (SmartGrid / Vorlauf / ZIP / SHI) */
  modbusManager;
  /** ioBroker interval handle for the ZIP remaining time countdown */
  zipCountdownInterval;
  /** Target timestamp when the current ZIP run finishes */
  zipEndTime;
  /** Cron-Job Handle für die Firmware-Update-Prüfung */
  updateCronJob;
  /** Cron-Job Handle für das automatische DTA-Backup */
  backupJob;
  /** Merker für Heizgrund */
  forcedHeatingReason = "";
  /** Startzeitpunkt einer aktiven Heiztakt-Verlängerung (CycleOpt-Extend) zur Sicherheitsbegrenzung */
  forcedHeatingExtendStartTs = null;
  /** Merkt sich den ursprünglichen WW-Sollwert, falls forceSoll temporär erhöht hat */
  forcedWwOriginalTarget = null;
  /** Verwaltet optionale externe Heizkreis-Sensoren für den hydraulisch-thermischen Abgleich */
  heatingCircuitManager = null;
  /** Sperrflag während `onUnload()` — verhindert neue Aktivierungen, Timer und Polls nach Shutdown-Beginn */
  isShuttingDown = false;
  /** Zentrales Abbruchsignal für laufende Hintergrundarbeiten bei Shutdown */
  shutdownAbortController = new AbortController();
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
  /**
   * Publiziert das strukturierte Ergebnis einer ausgeführten oder blockierten Aktion nach `Actions.action_last_result_json`.
   *
   * @param payload - Strukturiertes Aktionsergebnis.
   */
  async publishActionResult(payload) {
    try {
      const dp = (0, import_stateMapping.getDpPath)("action_last_result_json");
      if (!dp || typeof this.setState !== "function") {
        return;
      }
      const full = {
        ...payload,
        timestamp: Date.now()
      };
      await this.setState(dp, { val: JSON.stringify(full), ack: true });
    } catch (err) {
      (0, import_logger.writeLog)(
        `Non-critical error publishing action_last_result_json: ${formatErrorMessage(err)}`,
        "debug",
        this
      );
    }
  }
  /**
   * Führt einen nachgelagerten DB-/Manager-/Berechnungsschritt isoliert aus,
   * sodass interne Fehler niemals als Hardware-Kommunikationsausfall gewertet werden.
   *
   * @param stepName - Bezeichnung des Schritts für strukturierte Logmeldungen.
   * @param fn - Auszuführende asynchrone Funktion.
   */
  async runDownstreamStep(stepName, fn) {
    if (this.isShuttingDown) {
      return;
    }
    try {
      await fn();
    } catch (err) {
      (0, import_logger.writeLog)(
        `[Manager/DB] Step '${stepName}' failed (hardware connection unaffected): ${formatErrorMessage(err)}`,
        "error",
        this
      );
    }
  }
  /**
   * Verarbeitet eingehende `sendTo`-Nachrichten von Admin, Skripten, MCP-Clients und anderen Adaptern.
   *
   * @param obj - Eingehende ioBroker-Message inkl. `command`, `message` und optionalem `callback`.
   */
  async onMessage(obj) {
    if (!obj || !obj.command || this.isShuttingDown) {
      return;
    }
    if (obj.command === "help") {
      if (obj.callback) {
        this.sendTo(obj.from, obj.command, (0, import_help.getAdapterHelpResponse)(), obj.callback);
      }
      return;
    }
    if (obj.command === "getStateUsages") {
      try {
        const req = obj.message && typeof obj.message === "object" ? obj.message : {};
        const answer = (0, import_stateUsages.collectStateUsages)(this, req);
        if (obj.callback) {
          this.sendTo(obj.from, obj.command, answer, obj.callback);
        }
      } catch (err) {
        const msg = formatErrorMessage(err);
        this.log.error(`Error handling getStateUsages: ${msg}`);
        if (obj.callback) {
          this.sendTo(obj.from, obj.command, { version: 1, usages: [], error: msg }, obj.callback);
        }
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
          fp = getConfigNumber(msg.fusspunkt, 21.7);
          ep = getConfigNumber(msg.endpunkt, 23);
        }
        const svg = (0, import_svgGenerator.generateHeatCurveSVG)(fp, ep);
        const base64 = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
        if (obj.callback) {
          this.sendTo(obj.from, obj.command, base64, obj.callback);
        }
      } catch (err) {
        this.log.error(`Error generating heat curve: ${formatErrorMessage(err)}`);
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
        const msg = formatErrorMessage(err);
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
        this.log.error(`Error generating PV preview SVG: ${formatErrorMessage(err)}`);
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
        const msg = formatErrorMessage(err);
        this.log.error(`Error executing manual DTA backup: ${msg}`);
        if (obj.callback) {
          this.sendTo(obj.from, obj.command, { error: msg }, obj.callback);
        }
      }
    } else if (obj.command === "getHistoryInstancesWithBuckets") {
      try {
        const list = await (0, import_widgetHistoryManager.listHistoryInstancesWithBuckets)(this);
        if (obj.callback) {
          this.sendTo(obj.from, obj.command, list, obj.callback);
        }
      } catch (err) {
        const msg = formatErrorMessage(err);
        this.log.error(`Error listing history instances: ${msg}`);
        if (obj.callback) {
          this.sendTo(obj.from, obj.command, [], obj.callback);
        }
      }
    } else if (obj.command === "configureWidgetHistory") {
      try {
        const payload = obj.message && typeof obj.message === "object" ? obj.message : {};
        const res = await (0, import_widgetHistoryManager.configureWidgetHistory)(this, payload);
        if (obj.callback) {
          this.sendTo(
            obj.from,
            obj.command,
            res.ok ? { result: res.message, details: res } : { error: res.message, details: res },
            obj.callback
          );
        }
      } catch (err) {
        const msg = formatErrorMessage(err);
        this.log.error(`Error configuring widget history: ${msg}`);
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
    this.isShuttingDown = false;
    this.shutdownAbortController = new AbortController();
    (0, import_zipManager.resetZipShutdownState)(this);
    (0, import_rawFunctions.resetTcpShutdownState)(this);
    (0, import_pvManager.resetPvShutdownState)(this);
    (0, import_notificationManager.resetNotificationShutdownState)(this);
    const config = this.config;
    let configUpdated = false;
    if (config.zip_control_mode === void 0) {
      let migratedMode = "controller";
      const actors = Array.isArray(config.actors) ? config.actors : [];
      const validActors = actors.filter(
        (entry) => typeof entry?.zip_external_relay_id === "string" && entry.zip_external_relay_id.trim() !== ""
      );
      if (validActors.length > 0) {
        migratedMode = "actor";
      } else if (config.modbus_active === true && config.sync_modbus_coil_7 === true) {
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
        `[Migration] Set operation_mode to '${getConfigString(config.operation_mode, "readonly")}' based on legacy settings.`,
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
        (0, import_logger.writeLog)(`[Migration] Failed to save updated config: ${formatErrorMessage(err)}`, "error", this);
      }
    }
    const ip = getConfigString(config.host, "127.0.0.1");
    const port = getConfigNumber(config.port, 8889);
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
        if (this.currentVisibilities.length > 5 && this.currentVisibilities[5] === 0 && !this.isShuttingDown) {
          try {
            await (0, import_utils.delayWithStatus)(this, 200);
            const initValues = await (0, import_rawFunctions.readAllRaw)(this, 3004);
            const hasCoolingHours = (initValues[66] ?? 0) > 0;
            const isCoolingActive = (initValues[146] ?? 0) === 1 || initValues[80] === 7;
            let coolingDetected = hasCoolingHours || isCoolingActive;
            let detectReason = hasCoolingHours ? `cooling hours (${Math.round(initValues[66] / 3600)} h)` : "active cooling state";
            if (!coolingDetected && !this.isShuttingDown) {
              await (0, import_utils.delayWithStatus)(this, 200);
              const initParams = await (0, import_rawFunctions.readAllRaw)(this, 3003);
              if (initParams.length > 0) {
                this.currentRawParams = initParams;
              }
              const isCoolingModeOn = (initParams[108] ?? 0) > 0;
              const hasCoolingEnergy = (initParams[1135] ?? 0) > 0 || (initParams[1139] ?? 0) > 0;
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
            (0, import_logger.writeLog)(
              `[Visibility] Optional cooling detection skipped: ${formatErrorMessage(checkErr)}`,
              "debug",
              this
            );
          }
        }
      } catch (err) {
        (0, import_logger.writeLog)(
          `Could not load visibility flags (Command 3005). Assuming all parameters are visible. Error: ${formatErrorMessage(err)}`,
          "warn",
          this
        );
        this.currentVisibilities = [];
      }
    } else {
      this.currentVisibilities = [];
    }
    if (this.isShuttingDown) {
      return;
    }
    const adapterObjects = await this.getAdapterObjectsAsync();
    await (0, import_objectManager.cleanupStates)(this, adapterObjects);
    await (0, import_objectManager.cleanupCustomStates)(this, adapterObjects);
    await (0, import_objectManager.migrateObsoleteManagerObjects)(this, adapterObjects);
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
      if ((0, import_rawFunctions.isModbusOnlyNoEepromMode)(this)) {
        (0, import_logger.writeLog)(
          "\u26A1 Operating Mode: MODBUS TCP (NO EEPROM WRITES). Native Port 8889 remains read-only; all native TCP/EEPROM writes (CMD 3002) are strictly blocked.",
          "info",
          this
        );
      } else {
        (0, import_logger.writeLog)("\u26A1 Operating Mode: READ/WRITE WITH MODBUS TCP (Hybrid).", "info", this);
      }
      await this.setState((0, import_stateMapping.getDpPath)("Regelung_Aktiv"), { val: config.regelung_aktiv === true, ack: true });
    } else {
      (0, import_logger.writeLog)("\u270D\uFE0F Operating Mode: READ/WRITE WITHOUT MODBUS (Native TCP Port 8889).", "info", this);
      await this.setState((0, import_stateMapping.getDpPath)("Regelung_Aktiv"), { val: config.regelung_aktiv === true, ack: true });
    }
    const debugState = await this.getStateAsync((0, import_stateMapping.getDpPath)("Schreibe_Debug_Log"));
    this.isDebugLogActive = debugState?.val === true;
    (0, import_logger.setCustomDebug)(this.isDebugLogActive, this);
    const cycleTodayState = await this.getStateAsync((0, import_stateMapping.getDpPath)("write_cycles_today"));
    this.writeCyclesToday = cycleTodayState && typeof cycleTodayState.val === "number" ? cycleTodayState.val : 0;
    const cycleTotalState = await this.getStateAsync((0, import_stateMapping.getDpPath)("write_cycles_total"));
    this.writeCyclesTotal = cycleTotalState && typeof cycleTotalState.val === "number" ? cycleTotalState.val : 0;
    this.scheduleMidnightReset();
    this.modbusManager = new import_modbusManager.ModbusManager(this);
    this.modbusManager.resetShutdownState();
    if (!isReadOnly && config.modbus_active === true) {
      (0, import_logger.writeLog)("Checking Modbus TCP availability for hybrid operations...", "info", this);
      await this.modbusManager.checkAvailability();
    }
    if (!isReadOnly && !this.isShuttingDown) {
      (0, import_zipManager.subscribeMotionSensors)(this);
      await (0, import_pvManager.initPvManagement)(this);
    }
    this.subscribeStates("*");
    if (this.isShuttingDown) {
      return;
    }
    try {
      await this.updateData();
      if (!isReadOnly && !(0, import_decisionLogger.isSimulationMode)(this) && !this.isShuttingDown) {
        await (0, import_zipManager.recoverZipAfterCrash)(this);
        if (!(0, import_rawFunctions.isModbusOnlyNoEepromMode)(this)) {
          await (0, import_zipManager.disableHardwareZipTimer)(this);
        } else if (this.isDebugLogActive) {
          (0, import_logger.writeLog)(
            "[Modbus-Only] Skipping disableHardwareZipTimer: option modbus_no_eeprom_writes blocks native TCP/EEPROM writes.",
            "debug",
            this
          );
        }
      }
    } catch (error) {
      this.log.error(`Initial data retrieval failed (device offline?): ${formatErrorMessage(error)}`);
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
    let intervalSeconds = getConfigNumber(rawInterval, NaN);
    if (rawInterval === void 0 || rawInterval === null || rawInterval === "") {
      intervalSeconds = 45;
    } else if (!Number.isFinite(intervalSeconds)) {
      intervalSeconds = 45;
      (0, import_logger.writeLog)(
        `Configured polling interval ('${typeof rawInterval === "string" || typeof rawInterval === "number" ? String(rawInterval) : "invalid"}') is not a valid number. Falling back to 45 seconds.`,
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
    if (config.update_check_active === true && !this.isShuttingDown) {
      this.initialUpdateCheckTimer = this.setTimeout(() => {
        this.initialUpdateCheckTimer = void 0;
        if (!this.isShuttingDown) {
          void (0, import_updateManager.checkFirmwareUpdate)(this);
        }
      }, 15e3);
      const cronString = getConfigString(config.update_check_cron, "0 12 * * *");
      try {
        const job = schedule.scheduleJob(cronString, () => {
          if (this.isShuttingDown) {
            return;
          }
          this.log.info("F\xFChre geplante Firmware-Update-Pr\xFCfung aus (Cron)...");
          void (0, import_updateManager.checkFirmwareUpdate)(this);
        });
        if (!job) {
          this.log.error(`Ung\xFCltiger Cron-Ausdruck f\xFCr die Firmware-Update-Pr\xFCfung: '${cronString}'.`);
        } else {
          this.updateCronJob = job;
        }
      } catch (err) {
        this.log.error(
          `Fehler beim Einrichten des Firmware-Update-Crons (${cronString}): ${formatErrorMessage(err)}`
        );
      }
    }
    if (!this.isShuttingDown) {
      this.pollingInterval = this.setInterval(() => {
        if (this.isShuttingDown) {
          return;
        }
        void this.updateData().catch((error) => {
          this.log.error(`Error during cyclic data retrieval loop: ${formatErrorMessage(error)}`);
        });
      }, intervalSeconds * 1e3);
    }
  }
  /**
   * Berechnet die Zeit bis Mitternacht und setzt NUR den heutigen Schreibzähler auf 0 zurück.
   */
  scheduleMidnightReset() {
    if (this.isShuttingDown) {
      return;
    }
    const now = /* @__PURE__ */ new Date();
    const night = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0);
    const msToMidnight = night.getTime() - now.getTime();
    this.midnightTimer = this.setTimeout(() => {
      if (this.isShuttingDown) {
        return;
      }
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
      (0, import_logger.writeLog)(`Error updating adapter override status states: ${formatErrorMessage(err)}`, "debug", this);
    }
  }
  /**
   * Prüft, ob ein gegebener Modbus-Vertrag auf dem aktuellen Controller aktiv, konfiguriert und schreibbar ist.
   *
   * @param definition - `StateDefinition` mit optionalem `modbus`-Block.
   * @returns true, wenn ein Modbus-Schreibvorgang zulässig ist.
   */
  canWriteViaModbus(definition) {
    if (!definition.modbus || this.config.modbus_active !== true) {
      return false;
    }
    if (!this.modbusManager || !this.modbusManager.isAvailable) {
      return false;
    }
    if (definition.modbus.shiType === "input" && (definition.modbus.register >= 1e4 || this.modbusManager.protocolVersion === "shi")) {
      return false;
    }
    if (this.config[definition.modbus.configKey] !== true) {
      return false;
    }
    return this.modbusManager.supportsWrite(definition.modbus.register, definition.modbus.type === "coil");
  }
  /**
   * Synchronizes a single state configuration parameter with the Luxtronik physical controller.
   * Uses `resolveWriteChannelContract()` so `modbus_only` targets never fall back to native TCP (B01),
   * honors `modbus_no_eeprom_writes` without silent EEPROM fallback, normalizes numeric inputs before
   * applying bounds checks and scaling, and propagates write failures.
   *
   * @param mappingKey - The unique key identifier within the `STATE_MAPPING` structure.
   * @param val - The raw or parsed value to apply.
   * @returns A promise that resolves only after confirmed transmission and state update.
   */
  async syncConfigValue(mappingKey, val) {
    const config = this.config;
    if (config.operation_mode === "readonly") {
      return;
    }
    if (val === void 0 || val === null) {
      return;
    }
    const keyStr = String(mappingKey);
    if (!(0, import_stateMapping.isKnownStateKey)(keyStr)) {
      return;
    }
    const definition = import_stateMapping.STATE_MAPPING[keyStr];
    let normalizedVal;
    const isTimeOrDateRole = definition.role === "date" || definition.isDurationFormat === true || definition.role === "value.time" || definition.role === "value.datetime";
    if (definition.type === "number" && !isTimeOrDateRole) {
      const numericVal = getConfigNumber(val, NaN);
      if (!Number.isFinite(numericVal)) {
        const msg = `syncConfigValue: Refusing to sync invalid/non-finite numeric value (${typeof val === "string" || typeof val === "number" ? String(val) : typeof val}) for ${keyStr}.`;
        (0, import_logger.writeLog)(msg, "warn", this);
        throw new Error(msg);
      }
      normalizedVal = numericVal;
    } else if (typeof val === "number") {
      if (!Number.isFinite(val)) {
        const msg = `syncConfigValue: Refusing to sync non-finite value (${String(val)}) for ${keyStr}.`;
        (0, import_logger.writeLog)(msg, "warn", this);
        throw new Error(msg);
      }
      normalizedVal = val;
    } else if (typeof val === "boolean" || typeof val === "string") {
      normalizedVal = val;
    } else {
      const msg = `syncConfigValue: Refusing unsupported value type (${typeof val}) for ${keyStr}.`;
      (0, import_logger.writeLog)(msg, "warn", this);
      throw new Error(msg);
    }
    if (typeof normalizedVal === "number") {
      if (definition.min !== void 0 && normalizedVal < definition.min || definition.max !== void 0 && normalizedVal > definition.max) {
        const msg = `syncConfigValue: Value ${normalizedVal} for '${keyStr}' is out of allowed bounds (${definition.min ?? "-\u221E"}..${definition.max ?? "+\u221E"}). Aborting write.`;
        (0, import_logger.writeLog)(msg, "warn", this);
        throw new Error(msg);
      }
    }
    if ((0, import_decisionLogger.isSimulationMode)(this)) {
      const isDe = config.language === "de";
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
        requestedValue: normalizedVal,
        confirmedValue: null,
        summary: isDe ? `W\xFCrde ${displayTarget} auf ${String(normalizedVal)}${unit} setzen.` : `Would set ${displayTarget} to ${String(normalizedVal)}${unit}.`
      });
      return;
    }
    const id = (0, import_stateMapping.getDpPath)(keyStr);
    if (definition.isVirtual === true) {
      const current = await this.getStateAsync(id);
      if (!current || current.val !== normalizedVal || current.ack !== true) {
        await this.setState(id, { val: normalizedVal, ack: true });
      }
      return;
    }
    const contract = (0, import_stateMapping.resolveWriteChannelContract)(keyStr);
    if (contract.kind === "read_only" || contract.kind === "virtual_action") {
      const msg = `syncConfigValue: Refusing hardware write for '${keyStr}' (contract: ${contract.kind}).`;
      (0, import_logger.writeLog)(msg, "warn", this);
      throw new Error(msg);
    }
    const state = await this.getStateAsync(id);
    let appliedFactor = definition.factor;
    if (keyStr === "heating_system_circ_pump_voltage_nominal" || keyStr === "heating_system_circ_pump_voltage_minimal") {
      appliedFactor = getHupVoltageFactor(config);
    }
    let numericWireValue;
    let coilValue = null;
    const isModbusCoil = (contract.kind === "modbus_only" || contract.kind === "native_and_modbus") && contract.modbus.type === "coil";
    if (isModbusCoil) {
      coilValue = parseStrictCoilInput(normalizedVal);
      if (coilValue === null) {
        const msg = `syncConfigValue: Invalid coil value (${String(normalizedVal)}) for '${keyStr}' (expected boolean or 0/1).`;
        (0, import_logger.writeLog)(msg, "warn", this);
        throw new Error(msg);
      }
      numericWireValue = coilValue ? 1 : 0;
    } else if (typeof normalizedVal === "boolean") {
      numericWireValue = normalizedVal ? 1 : 0;
    } else if (typeof normalizedVal === "number") {
      if (appliedFactor) {
        numericWireValue = normalizedVal * appliedFactor;
      } else if (definition.unit === "\xB0C") {
        numericWireValue = normalizedVal * 10;
      } else {
        numericWireValue = normalizedVal;
      }
    } else if (definition.timeSemantics === "clock_time") {
      numericWireValue = (0, import_convert.timeStringToSeconds)(normalizedVal, false);
    } else if (definition.isDurationFormat) {
      numericWireValue = (0, import_convert.timeStringToSeconds)(normalizedVal, true);
    } else if (definition.role === "date") {
      numericWireValue = (0, import_convert.dateStringToUnixSeconds)(normalizedVal);
    } else {
      numericWireValue = getConfigNumber(normalizedVal, NaN);
    }
    if (!Number.isFinite(numericWireValue)) {
      const msg = `syncConfigValue: Calculated hardware value for ${keyStr} is not finite (${String(numericWireValue)}). Aborting write.`;
      (0, import_logger.writeLog)(msg, "warn", this);
      throw new Error(msg);
    }
    const isModbusEnabled = this.canWriteViaModbus(definition);
    if (contract.kind === "modbus_only") {
      if (!isModbusEnabled || !this.modbusManager) {
        const msg = `syncConfigValue: Refusing native fallback for Modbus-only state '${keyStr}' (Modbus unavailable/unsupported).`;
        (0, import_logger.writeLog)(msg, "warn", this);
        throw new Error(msg);
      }
      if (!state || state.val !== normalizedVal || state.ack !== true) {
        const isUnsigned = contract.modbus.type !== "coil" && isUnsignedHoldingDefinition(definition);
        await this.modbusManager.writeRegister(
          contract.modbus.register,
          contract.modbus.type === "coil" ? coilValue : numericWireValue,
          contract.modbus.type === "coil",
          isUnsigned
        );
        await this.setState(id, { val: normalizedVal, ack: true });
        await (0, import_utils.delayWithStatus)(this, 200);
      }
      return;
    }
    const nativeWriteId = contract.luxWriteId;
    const hardwareOutOfSync = !isModbusEnabled && this.currentRawParams.length > nativeWriteId && this.currentRawParams[nativeWriteId] !== Math.round(numericWireValue);
    if (!state || state.val !== normalizedVal || state.ack !== true || hardwareOutOfSync) {
      if (this.isDebugLogActive) {
        (0, import_logger.writeLog)(
          `Writing value directly into heat pump controller: ${keyStr} = ${String(normalizedVal)}`,
          "info",
          this
        );
      }
      try {
        if (contract.kind === "native_and_modbus" && isModbusEnabled && this.modbusManager) {
          const isCoil = contract.modbus.type === "coil";
          const isUnsigned = !isCoil && isUnsignedHoldingDefinition(definition);
          await this.modbusManager.writeRegister(
            contract.modbus.register,
            isCoil ? coilValue : numericWireValue,
            isCoil,
            isUnsigned
          );
        } else {
          if ((0, import_rawFunctions.isModbusOnlyNoEepromMode)(this)) {
            const isDe = config.language === "de";
            const blockMsg = `[Modbus-Only] Native TCP/EEPROM fallback for '${keyStr}' (P${nativeWriteId}) blocked: option 'modbus_no_eeprom_writes' is enabled and no active Modbus write channel is available.`;
            (0, import_logger.writeLog)(blockMsg, "warn", this);
            await (0, import_decisionLogger.recordDecision)(this, {
              rule: "System",
              outcome: "blocked",
              channel: "none",
              target: keyStr,
              requestedValue: normalizedVal,
              confirmedValue: null,
              summary: isDe ? `Schreibzugriff auf '${keyStr}' blockiert: Kein aktiver Modbus-Schreibkanal und EEPROM-Schreibsperre (modbus_no_eeprom_writes) aktiv.` : `Write to '${keyStr}' blocked: no active Modbus write channel and modbus_no_eeprom_writes is enabled.`
            });
            throw new Error(blockMsg);
          }
          await (0, import_rawFunctions.queueWrite)(this, nativeWriteId, numericWireValue);
        }
        await this.setState(id, { val: normalizedVal, ack: true });
        await (0, import_utils.delayWithStatus)(this, 200);
      } catch (err) {
        const msg = formatErrorMessage(err);
        (0, import_logger.writeLog)(`Failed to transmit ${keyStr} to the heat pump hardware interface: ${msg}`, "error", this);
        throw err instanceof Error ? err : new Error(msg);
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
          (0, import_logger.writeLog)(`Applying specific update for local state ${id}: ${String(val)}`, "debug", this);
        }
      }
    } catch (err) {
      (0, import_logger.writeLog)(
        `Error occurred during setOwnStateIfDifferent operation for state ${id}: ${formatErrorMessage(err)}`,
        "error",
        this
      );
    }
  }
  /**
   * Prüft, ob das moderne V3.9x Smart Home Interface (SHI) per Modbus TCP aktiv und erreichbar ist.
   *
   * @returns true, wenn SHI-Modbus aktiv und für den Heizungs-Offset verfügbar ist.
   */
  isShiModbusActive() {
    const config = this.config;
    return Boolean(
      config.operation_mode !== "readonly" && config.modbus_active === true && this.modbusManager && this.modbusManager.isAvailable && this.modbusManager.protocolVersion === "shi" && config.sync_modbus_holding_23 === true
    );
  }
  /**
   * Configures fallback factory parameter baselines for the heat pump when in an idle state.
   * Skips native-only EEPROM writes cleanly when `modbus_no_eeprom_writes` is enabled.
   *
   * @returns A promise that resolves when all default configuration tasks resolve.
   */
  async setIdleDefaults() {
    try {
      const config = this.config;
      const noEepromWrites = (0, import_rawFunctions.isModbusOnlyNoEepromMode)(this);
      const isPvControlling = (0, import_pvManager.isPvBoostActive)(this) && !(0, import_pvManager.isPvWaitingForCycleEnd)(this);
      if (!this.isShiModbusActive()) {
        if (!noEepromWrites || this.canWriteViaModbus(import_stateMapping.STATE_MAPPING.heating_curve_end_point)) {
          await this.syncConfigValue("heating_curve_end_point", getConfigNumber(config.endpunkt, 23));
        }
        if (!noEepromWrites || this.canWriteViaModbus(import_stateMapping.STATE_MAPPING.heating_curve_parallel_offset)) {
          await this.syncConfigValue(
            "heating_curve_parallel_offset",
            getConfigNumber(config.fusspunkt, 21.7)
          );
        }
      }
      if (config.hup_optimierung_aktiv === true && !noEepromWrites) {
        await this.syncConfigValue(
          "heating_system_circ_pump_voltage_minimal",
          getConfigNumber(config.sync_heating_system_circ_pump_voltage_minimal_heating, 3)
        );
        await this.syncConfigValue(
          "heating_system_circ_pump_voltage_nominal",
          getConfigNumber(config.sync_heating_system_circ_pump_voltage_nominal_heating, 7)
        );
      }
      const returnHyst = getConfigNumber(config.sync_return_temperature_hysteresis, NaN);
      if (!noEepromWrites && Number.isFinite(returnHyst)) {
        await this.syncConfigValue("returnTemperatureHysteresis", returnHyst);
      }
      const wwHyst = getConfigNumber(config.sync_hotwater_temperature_hysteresis, NaN);
      if (!noEepromWrites && Number.isFinite(wwHyst)) {
        await this.syncConfigValue("hotWaterTemperatureHysteresis", wwHyst);
      }
      await this.syncConfigValue("zip_aktiv", getConfigNumber(config.zip_aktiv, 120));
      await this.syncConfigValue("Heizen_nach_Wasser", config.Heating_after_warmwater === true);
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
        const baseOffset = getConfigNumber(config.sync_heating_temperature, 0);
        const baseWw = getConfigNumber(config.sync_warmwater_target_temperature, 54);
        await this.resetForcedHeatingBoost(false);
        if (!noEepromWrites || this.canWriteViaModbus(import_stateMapping.STATE_MAPPING.heating_temperature)) {
          await this.syncConfigValue("heating_temperature", baseOffset);
        }
        if (!noEepromWrites || this.canWriteViaModbus(import_stateMapping.STATE_MAPPING.temperature_hot_water_target)) {
          await this.syncConfigValue("temperature_hot_water_target", baseWw);
        }
        this.forcedWwOriginalTarget = null;
      }
    } catch (err) {
      (0, import_logger.writeLog)(
        `Failed to apply the baseline idle configuration defaults: ${formatErrorMessage(err)}`,
        "error",
        this
      );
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
    if (!rawParams || rawParams.length <= 505) {
      return false;
    }
    const tableMode = rawParams[405] ?? 0;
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
      } else if (secOfDay >= start) {
        return true;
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
   * Prüft, ob Warmwasser aktuell (`leadMinutes = 0`) oder in X Minuten freigegeben ist.
   *
   * @param rawValues - Aktuelle Rohwerte (CMD 3004).
   * @param rawParams - Aktuelle Rohparameter (CMD 3003).
   * @param leadMinutes - Vorschau in Minuten (`0` = sofort, z. B. `25` = Vorheiz-/Verlängerungs-Check).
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
   * @param deltaK - Relative Anhebung in Kelvin über dem Basis-Offset.
   */
  async activateForcedHeatingBoost(reason = "CycleOpt", deltaK = 2) {
    if (this.isShuttingDown) {
      return;
    }
    const config = this.config;
    const baseOffset = getConfigNumber(config.sync_heating_temperature, 0);
    const maxAllowedOffset = this.isShiModbusActive() ? 10 : 5;
    let targetOffset = Math.round((baseOffset + Math.max(0.5, deltaK)) * 10) / 10;
    targetOffset = Math.min(targetOffset, maxAllowedOffset);
    if ((0, import_pvManager.isPvBoostActive)(this)) {
      const currentState = await this.getStateAsync((0, import_stateMapping.getDpPath)("heating_temperature"));
      const confirmedVal = readConfirmedNumberState(currentState);
      if (confirmedVal !== null && confirmedVal > targetOffset) {
        targetOffset = confirmedVal;
      }
    }
    const currentHeatingState = await this.getStateAsync((0, import_stateMapping.getDpPath)("heating_temperature"));
    const confirmedHeating = readConfirmedNumberState(currentHeatingState);
    if (this.forcedHeatingBoostActive && confirmedHeating === targetOffset) {
      this.forcedHeatingReason = reason;
      await this.updateAdapterOverrideStates();
      return;
    }
    const isSim = (0, import_decisionLogger.isSimulationMode)(this);
    const usesModbusHz = Boolean(
      this.modbusManager?.isAvailable && config.modbus_active === true && config.sync_modbus_holding_23 === true
    );
    await this.syncConfigValue("heating_temperature", targetOffset);
    await (0, import_decisionLogger.recordDecision)(this, {
      rule: reason === "ForcedHeating" ? "Action" : "CycleOpt",
      outcome: isSim ? "simulated" : "applied",
      channel: isSim ? "simulation" : usesModbusHz ? "modbus" : "tcp",
      target: "heating_temperature",
      requestedValue: targetOffset,
      confirmedValue: isSim ? null : targetOffset,
      summary: config.language === "de" ? `${isSim ? "W\xFCrde Heiztakt anheben" : "Heiztakt angehoben"} (${reason}): Parallelverschiebung auf +${targetOffset} K.` : `${isSim ? "Would boost heating cycle" : "Heating cycle boosted"} (${reason}): Offset set to +${targetOffset} K.`,
      metrics: { deltaK, targetOffset }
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
    const baseOffset = getConfigNumber(this.config.sync_heating_temperature, 0);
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
    const fallbackWw = getConfigNumber(config.sync_warmwater_target_temperature, 54);
    const nextOriginalTarget = config.idle_defaults_aktiv === true ? fallbackWw : wwSoll;
    let forceSoll = Math.max(wwSoll, wwIst + wwHysterese + 1.5);
    if ((0, import_pvManager.isPvBoostActive)(this)) {
      const boostWw = getConfigNumber(config.pv_boost_ww, 0);
      const pvTarget = fallbackWw + boostWw;
      forceSoll = Math.max(forceSoll, pvTarget);
    }
    forceSoll = Math.min(70, Math.max(30, Math.round(forceSoll * 10) / 10));
    const isSim = (0, import_decisionLogger.isSimulationMode)(this);
    const usesModbusWw = Boolean(
      this.modbusManager?.isAvailable && config.modbus_active === true && config.sync_modbus_holding_5 === true
    );
    await this.syncConfigValue("temperature_hot_water_target", forceSoll);
    await (0, import_decisionLogger.recordDecision)(this, {
      rule: "CycleOpt",
      outcome: isSim ? "simulated" : "applied",
      channel: isSim ? "simulation" : usesModbusWw ? "modbus" : "tcp",
      target: "temperature_hot_water_target",
      requestedValue: forceSoll,
      confirmedValue: isSim ? null : forceSoll,
      summary: config.language === "de" ? `${isSim ? "W\xFCrde Warmwasser ankoppeln" : "Warmwasser angekoppelt"}: Zieltemperatur tempor\xE4r auf ${forceSoll} \xB0C.` : `${isSim ? "Would couple hot water" : "Hot water coupled"}: Target temporarily set to ${forceSoll} \xB0C.`
    });
    if (!isSim && this.forcedWwOriginalTarget === null) {
      this.forcedWwOriginalTarget = nextOriginalTarget;
    }
    await this.updateAdapterOverrideStates();
  }
  /**
   * Setzt eine temporäre WW-Anhebung (z. B. durch `forceSoll`) nach dem WW-Takt zurück,
   * ohne einen aktiven PV-Boost unnötig umzuschalten.
   * Löscht `forcedWwOriginalTarget` erst nach bestätigtem Schreiben.
   *
   * @param reapplyPv - Ob ein aktiver PV-Boost anschließend erneut angewendet werden soll.
   */
  async restoreForcedWwTarget(reapplyPv = true) {
    const fallbackWw = getConfigNumber(this.config.sync_warmwater_target_temperature, 54);
    const targetWw = this.forcedWwOriginalTarget ?? fallbackWw;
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
   * Prüft, ob der aktuelle Betriebszustand (`WP_BZ_akt`) mindestens `minutes` Minuten anliegt.
   *
   * @param minutes - Mindestdauer in Minuten.
   * @param rawValues - Optionale Rohwerte (CMD 3004) zur Auswertung der Verweildauer (Index 120).
   * @returns true, wenn die letzte Änderung mindestens `minutes` Minuten zurückliegt.
   */
  async istBetriebszustandAelterAls(minutes, rawValues = []) {
    try {
      const controllerSec = rawValues[120];
      if (typeof controllerSec === "number" && controllerSec > 0 && controllerSec / 60 >= minutes) {
        return true;
      }
      const state = await this.getStateAsync((0, import_stateMapping.getDpPath)("WP_BZ_akt"));
      const lastChange = state?.lc ?? 0;
      return (Date.now() - lastChange) / 6e4 >= minutes;
    } catch {
      return false;
    }
  }
  /**
   * Primary intelligent engine analyzing fresh live telemetry values to execute continuous performance optimizations.
   * Uses fresh raw telemetry directly and enforces confirmed/quality-checked fallback states (`ack === true`, `q === 0`).
   *
   * @param rawValues - Current live telemetry values array from command 3004.
   * @param rawParams - Current raw parameters array from command 3003.
   */
  async runOptimizationSchedule(rawValues = [], rawParams = []) {
    if (this.isShuttingDown) {
      return;
    }
    try {
      const config = this.config;
      if (config.operation_mode === "readonly") {
        return;
      }
      const noEepromWrites = (0, import_rawFunctions.isModbusOnlyNoEepromMode)(this);
      if (rawValues.length === 0) {
        (0, import_logger.writeLog)("Skipping optimization schedule: No fresh live telemetry (CMD 3004) available.", "warn", this);
        return;
      }
      const effectiveParams = rawParams.length > 0 ? rawParams : this.currentRawParams;
      const bzState = await this.getStateAsync((0, import_stateMapping.getDpPath)("WP_BZ_akt"));
      const confirmedBz = readConfirmedNumberState(bzState, 300);
      const bzVal = rawValues[80] !== void 0 ? String(rawValues[80]) : confirmedBz !== null ? String(confirmedBz) : "";
      const regelungAktivState = await this.getStateAsync((0, import_stateMapping.getDpPath)("Regelung_Aktiv"));
      const isRegelungAktiv = regelungAktivState?.val === true;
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
            if (!noEepromWrites || this.canWriteViaModbus(import_stateMapping.STATE_MAPPING.temperature_hot_water_target)) {
              await this.restoreForcedWwTarget();
            }
          }
          if (config.zip_optimierung_aktiv === true) {
            await this.syncConfigValue("zip_aktiv", getConfigNumber(config.zip_aktiv, 120));
          }
          if (config.hup_optimierung_aktiv === true && !noEepromWrites) {
            await this.syncConfigValue(
              "heating_system_circ_pump_voltage_minimal",
              getConfigNumber(config.sync_heating_system_circ_pump_voltage_minimal_heating, 3)
            );
            await this.syncConfigValue(
              "heating_system_circ_pump_voltage_nominal",
              getConfigNumber(config.sync_heating_system_circ_pump_voltage_nominal_heating, 7)
            );
          }
          if (isRegelungAktiv && this.forcedHeatingReason !== "CycleOpt-Extend") {
            await this.syncConfigValue("Heizen_nach_Wasser", config.Heating_after_warmwater === true);
          }
        } else if (istWarmwasser) {
          const nachWasserTransition = await this.getStateAsync((0, import_stateMapping.getDpPath)("Heizen_nach_Wasser"));
          if (!nachWasserTransition?.val && this.forcedHeatingBoostActive) {
            await this.resetForcedHeatingBoost();
          }
          if (config.zip_optimierung_aktiv === true) {
            const mode = getConfigString(config.zip_control_mode, "controller");
            const actors = Array.isArray(config.actors) ? config.actors : [];
            const validActors = actors.filter(
              (entry) => typeof entry?.zip_external_relay_id === "string" && entry.zip_external_relay_id.trim() !== ""
            );
            const canRunWearFree = mode === "actor" && validActors.length > 0 || mode === "modbus" && Boolean(this.modbusManager?.isAvailable);
            if (canRunWearFree) {
              if (this.isDebugLogActive) {
                this.log.debug(
                  `[ZIP] Wear-free mode (${mode}) active. Starting circulation synchronous to hot water generation.`
                );
              }
              await this.syncConfigValue("zip_aktiv", getConfigNumber(config.zip_aktiv_ww, 120));
              await this.setOwnStateIfDifferent((0, import_stateMapping.getDpPath)("Activate_Zip"), true, false);
            }
          }
          if (config.hup_optimierung_aktiv === true && !noEepromWrites) {
            await this.syncConfigValue(
              "heating_system_circ_pump_voltage_minimal",
              getConfigNumber(config.sync_heating_system_circ_pump_voltage_minimal_water, 3)
            );
            await this.syncConfigValue(
              "heating_system_circ_pump_voltage_nominal",
              getConfigNumber(config.sync_heating_system_circ_pump_voltage_nominal_water, 10)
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
        this.getStateAsync((0, import_stateMapping.getDpPath)("Warmwassertemperatur_Soll")),
        this.getStateAsync((0, import_stateMapping.getDpPath)("temperature_hot_water_target")),
        this.getStateAsync((0, import_stateMapping.getDpPath)("Warmwassertemperatur_Ist")),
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
      const wwSoll = (rawValues[18] !== void 0 ? rawValues[18] / 10 : null) ?? readConfirmedNumberState(wwSollState, 300) ?? readConfirmedNumberState(wwTargetParamState) ?? (effectiveParams[105] !== void 0 ? effectiveParams[105] / 10 : null);
      const wwIst = (rawValues[17] !== void 0 ? rawValues[17] / 10 : null) ?? readConfirmedNumberState(wwIstState, 300);
      const ruecklauf = (rawValues[11] !== void 0 ? rawValues[11] / 10 : null) ?? readConfirmedNumberState(ruecklaufState, 300);
      const ruecklaufSoll = (rawValues[12] !== void 0 ? rawValues[12] / 10 : null) ?? readConfirmedNumberState(ruecklaufSollState, 300);
      const spreizung = (rawValues[10] !== void 0 && rawValues[11] !== void 0 ? (rawValues[10] - rawValues[11]) / 10 : null) ?? readConfirmedNumberState(spreizungState, 300);
      const vd1Confirmed = readConfirmedBooleanState(vd1State);
      const vd1 = rawValues[44] !== void 0 ? rawValues[44] === 1 : Boolean(vd1Confirmed);
      const wwHysterese = (effectiveParams[74] !== void 0 ? effectiveParams[74] / 10 : null) ?? readConfirmedNumberState(wwHystereseState) ?? 2;
      const hupFactor = getHupVoltageFactor(config);
      const currentHupVolt = (effectiveParams[867] !== void 0 ? effectiveParams[867] / hupFactor : null) ?? readConfirmedNumberState(currentHupVoltState) ?? 7;
      const heizenHysterese = (effectiveParams[88] !== void 0 ? effectiveParams[88] / 10 : null) ?? readConfirmedNumberState(heizenHystereseState) ?? 1.5;
      const mitteltemperatur = (rawValues[16] !== void 0 ? rawValues[16] / 10 : null) ?? readConfirmedNumberState(mitteltempState, 600) ?? 0;
      const thresholdHeatingLimit = (effectiveParams[700] !== void 0 ? effectiveParams[700] / 10 : null) ?? readConfirmedNumberState(thresholdHeatingLimitState) ?? 15;
      const heatingLimitConfirmed = readConfirmedBooleanState(heatingLimitState);
      const isHeatingLimitEnabled = effectiveParams[699] !== void 0 ? effectiveParams[699] === 1 : Boolean(heatingLimitConfirmed);
      const nachWasser = Boolean(nachWasserState?.val);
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
          if (spreizung !== null && !noEepromWrites) {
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
      (0, import_logger.writeLog)(
        `Error occurred during runOptimizationSchedule loop execution: ${formatErrorMessage(err)}`,
        "error",
        this
      );
    } finally {
      await this.updateAdapterOverrideStates();
    }
  }
  /**
   * Fetches live data over TCP/Modbus and updates downstream states/managers.
   * Strictly separates hardware communication errors (which govern `info.connection` and offline alerts)
   * from DB, calculation, and manager errors.
   */
  async updateData() {
    if (this.updateRunning || this.isShuttingDown) {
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
          paramReadError = formatErrorMessage(err);
          this.log.debug(`Raw parameter acquisition response error (Command 3003): ${paramReadError}`);
        }
        if (this.isShuttingDown) {
          return;
        }
        const pause = await (0, import_utils.delayWithStatus)(this, 200);
        if (!pause.completed || this.isShuttingDown) {
          return;
        }
        try {
          rawValues = await (0, import_rawFunctions.readAllRaw)(this, 3004);
        } catch (err) {
          valueReadError = formatErrorMessage(err);
          this.log.debug(`Raw telemetry value acquisition response error (Command 3004): ${valueReadError}`);
        }
      } finally {
        this.isReadingRaw = false;
      }
      if (this.isShuttingDown) {
        return;
      }
      const hasRawParams = rawParams.length > 0;
      const hasRawValues = rawValues.length > 0;
      if (!hasRawParams && !hasRawValues) {
        const commErrMsg = `No telemetry or parameter data received from heat pump (${valueReadError || paramReadError || "empty response"}).`;
        this.errorCount++;
        this.telemetryErrorCount++;
        (0, import_logger.writeLog)(
          `Communication error encountered (${this.errorCount}/${this.MAX_ERRORS}): ${commErrMsg}`,
          "error",
          this
        );
        if (this.errorCount >= this.MAX_ERRORS) {
          await this.runDownstreamStep("connection_offline_flag", async () => {
            await this.setStateChangedAsync("info.connection", { val: false, ack: true });
          });
          if (!this.offlineNotified) {
            this.offlineNotified = true;
            const offlineMsg = "Heat pump controller unreachable. Flagging connection status as disconnected.";
            (0, import_logger.writeLog)(offlineMsg, "warn", this);
            (0, import_notificationManager.sendTelegramNotification)(this, offlineMsg);
          }
        }
        return;
      }
      const config = this.config;
      let modbusData = null;
      if (config.modbus_active === true && this.modbusManager) {
        try {
          modbusData = await this.modbusManager.readAllRegisters();
        } catch (modbusErr) {
          (0, import_logger.writeLog)(`[Modbus] Non-fatal poll read error: ${formatErrorMessage(modbusErr)}`, "debug", this);
        }
      }
      if (hasRawValues) {
        this.errorCount = 0;
        this.telemetryErrorCount = 0;
        this.offlineNotified = false;
        await this.runDownstreamStep("connection_online_states", async () => {
          await this.setStateChangedAsync("info.connection", { val: true, ack: true });
          await this.setState("info.lastUpdate", { val: Date.now(), ack: true });
        });
      } else {
        this.telemetryErrorCount++;
        this.errorCount++;
        (0, import_logger.writeLog)(
          `Partial poll (${this.telemetryErrorCount}/${this.MAX_ERRORS}): Parameters (CMD 3003) loaded, but live telemetry (CMD 3004) failed (${valueReadError || "empty response"}). Updating parameter display states only and skipping control/optimization.`,
          "warn",
          this
        );
        if (this.telemetryErrorCount >= this.MAX_ERRORS) {
          await this.runDownstreamStep("connection_partial_offline_flag", async () => {
            await this.setStateChangedAsync("info.connection", { val: false, ack: true });
          });
          if (!this.offlineNotified) {
            this.offlineNotified = true;
            const msg = "Heat pump live telemetry (CMD 3004) repeatedly unavailable. Flagging connection status as disconnected and pausing control.";
            (0, import_logger.writeLog)(msg, "warn", this);
            (0, import_notificationManager.sendTelegramNotification)(this, msg);
          }
        }
      }
      const effectiveParamsForZwe = hasRawParams ? rawParams : this.currentRawParams;
      const includeZweInHeating = config.include_zwe_in_heating_energy === true;
      const zweEnergyKwh = includeZweInHeating && typeof effectiveParamsForZwe[1059] === "number" && Number.isFinite(effectiveParamsForZwe[1059]) && effectiveParamsForZwe[1059] > 0 ? Math.round(effectiveParamsForZwe[1059] / 10 * 100) / 100 : 0;
      await this.runDownstreamStep("mapped_state_updates", async () => {
        const statePromises = [];
        const hupFactor = getHupVoltageFactor(config);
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
            appliedFactor = hupFactor;
          }
          if (definition.capability !== "modbus_only") {
            if (definition.dataSource) {
              switch (definition.dataSource) {
                case "raw_parameter":
                  value = hasRawParams ? rawParams[parseInt(luxId, 10)] : void 0;
                  if (typeof value === "number") {
                    if (appliedFactor) {
                      value /= appliedFactor;
                    } else if (definition.unit === "\xB0C") {
                      value /= 10;
                    }
                  }
                  break;
                case "raw_value":
                  value = hasRawValues ? rawValues[parseInt(luxId, 10)] : void 0;
                  if (typeof value === "number") {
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
            } else if (/^\d+$/.test(luxId)) {
              const idx = parseInt(luxId, 10);
              const isParam = definition.folder.startsWith("Settings");
              value = isParam ? hasRawParams ? rawParams[idx] : void 0 : hasRawValues ? rawValues[idx] : void 0;
              if (typeof value === "number") {
                if (appliedFactor) {
                  value /= appliedFactor;
                } else if (definition.unit === "\xB0C") {
                  value /= 10;
                }
              }
            }
          }
          if (modbusData && config.modbus_active === true && definition.modbus && config[definition.modbus.configKey] === true) {
            const reg = definition.modbus.register;
            if (definition.modbus.type === "holding") {
              const isDirectShiInput = reg >= 1e4 && definition.modbus.shiType === "input";
              const rawModbusVal = isDirectShiInput ? modbusData.shiInputs?.[reg] : reg >= 1e4 ? modbusData.shiHoldings?.[reg] : modbusData.holdings[reg];
              if (rawModbusVal !== void 0) {
                if (definition.modbus.shiBitMask !== void 0) {
                  value = (rawModbusVal & definition.modbus.shiBitMask) !== 0;
                } else {
                  let modbusVal = rawModbusVal;
                  if (appliedFactor) {
                    modbusVal /= appliedFactor;
                  } else if (definition.unit === "\xB0C") {
                    modbusVal /= 10;
                  }
                  value = modbusVal;
                }
              }
            } else if (definition.modbus.type === "coil" && modbusData.coils[reg] !== void 0) {
              value = modbusData.coils[reg] ? 1 : 0;
            }
          }
          if (key === "pump_frequency" && typeof value === "number" && value > 200) {
            value = Math.round(value / 60 * 10) / 10;
          }
          if (typeof value === "number" && (appliedFactor || definition.unit === "\xB0C")) {
            value = Math.round(value * 100) / 100;
          }
          if (zweEnergyKwh > 0 && typeof value === "number" && (key === "energy_heating" || key === "thermalenergy_heating")) {
            value = Math.round((value + zweEnergyKwh) * 100) / 100;
          }
          if (value !== void 0) {
            let coercedVal = typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? value : JSON.stringify(value);
            if (definition.type === "number" && typeof coercedVal === "string") {
              const lower = coercedVal.toLowerCase();
              coercedVal = lower === "ein" ? 1 : lower === "aus" ? 0 : parseFloat(coercedVal);
            } else if (definition.type === "boolean") {
              const strVal = String(coercedVal).toLowerCase();
              coercedVal = coercedVal === true || coercedVal === 1 || strVal === "ein" || strVal === "true";
            }
            let finalSeconds = Number(coercedVal);
            if (definition.isDurationFormat && key === "Time_WPein_akt" && finalSeconds === 1) {
              finalSeconds = 0;
            }
            if (definition.isDurationFormat) {
              coercedVal = (0, import_convert.formatTimerSecondsToTime)(finalSeconds);
            } else if (definition.type === "string" && definition.role && ["value.datetime", "value.time", "date"].includes(definition.role)) {
              const totalSeconds = typeof coercedVal === "number" ? coercedVal : parseInt(String(coercedVal), 10);
              if (!isNaN(totalSeconds) && totalSeconds >= 0) {
                if (totalSeconds < 86400) {
                  const h = Math.floor(totalSeconds / 3600).toString().padStart(2, "0");
                  const m = Math.floor(totalSeconds % 3600 / 60).toString().padStart(2, "0");
                  coercedVal = `${h}:${m}`;
                } else {
                  coercedVal = new Date(totalSeconds * 1e3).toISOString().replace("T", " ").substring(0, 19);
                }
              }
            }
            const targetIoBrokerType = definition.type === "json" ? "string" : definition.type;
            if (targetIoBrokerType === "string" && typeof coercedVal !== "string") {
              coercedVal = String(coercedVal);
            } else if (targetIoBrokerType === "number" && typeof coercedVal !== "number") {
              coercedVal = Number(coercedVal);
            } else if (targetIoBrokerType === "boolean" && typeof coercedVal !== "boolean") {
              coercedVal = Boolean(coercedVal);
            }
            const stateId = `${definition.folder}.${key}`;
            const isEnergyCounter = typeof coercedVal === "number" && !definition.write && definition.unit === "kWh" && key.toLowerCase().includes("energy");
            if (isEnergyCounter && typeof coercedVal === "number") {
              const numericEnergy = coercedVal;
              statePromises.push(
                (async () => {
                  const oldState = await this.getStateAsync(stateId);
                  if (oldState && typeof oldState.val === "number" && numericEnergy < oldState.val) {
                    const nextStreak = (this.energyResetStreaks.get(stateId) ?? 0) + 1;
                    if (nextStreak < ENERGY_RESET_CONFIRM_POLLS) {
                      this.energyResetStreaks.set(stateId, nextStreak);
                      (0, import_logger.writeLog)(
                        `Ignored transient energy counter drop for '${stateId}' (${oldState.val} -> ${numericEnergy} kWh, ${nextStreak}/${ENERGY_RESET_CONFIRM_POLLS}).`,
                        "debug",
                        this
                      );
                      return;
                    }
                    this.energyResetStreaks.delete(stateId);
                    (0, import_logger.writeLog)(
                      `Confirmed energy counter reset for '${stateId}' (${oldState.val} -> ${numericEnergy} kWh). Applying new value.`,
                      "info",
                      this
                    );
                  } else {
                    this.energyResetStreaks.delete(stateId);
                  }
                  await this.setStateChangedAsync(stateId, { val: numericEnergy, ack: true });
                })()
              );
            } else {
              statePromises.push(this.setStateChangedAsync(stateId, { val: coercedVal, ack: true }));
            }
          }
        }
        await Promise.all(statePromises);
      });
      if (hasRawParams) {
        await this.runDownstreamStep("calculateTotalEnergy", () => (0, import_virtualStates.calculateTotalEnergy)(this, rawParams));
        await this.runDownstreamStep("updateTimerTables", () => (0, import_virtualStates.updateTimerTables)(this, rawParams));
      }
      if (hasRawValues || hasRawParams) {
        await this.runDownstreamStep(
          "updateCustomStates",
          () => (0, import_virtualStates.updateCustomStates)(this, rawValues, rawParams)
        );
      }
      if (!hasRawValues || this.isShuttingDown) {
        return;
      }
      await this.runDownstreamStep(
        "calculateTotalThermalEnergy",
        () => (0, import_virtualStates.calculateTotalThermalEnergy)(this, rawValues)
      );
      await this.runDownstreamStep("errorHistoryAndNotifications", async () => {
        const fehlerDp = (0, import_stateMapping.getDpPath)("Fehlerspeicher");
        const oldFehlerState = fehlerDp ? await this.getStateAsync(fehlerDp) : null;
        const oldFehlerVal = typeof oldFehlerState?.val === "string" ? oldFehlerState.val : void 0;
        await (0, import_virtualStates.updateErrorHistory)(this, rawValues);
        const newFehlerState = fehlerDp ? await this.getStateAsync(fehlerDp) : null;
        const newFehlerVal = typeof newFehlerState?.val === "string" ? newFehlerState.val : void 0;
        await (0, import_notificationManager.checkAndSendErrorNotifications)(this, oldFehlerVal, newFehlerVal, { awaitDelivery: false });
      });
      await this.runDownstreamStep("outageHistoryAndNotifications", async () => {
        const abschaltungDp = (0, import_stateMapping.getDpPath)("Abschaltungen");
        const oldAbschaltungState = abschaltungDp ? await this.getStateAsync(abschaltungDp) : null;
        const oldAbschaltungVal = typeof oldAbschaltungState?.val === "string" ? oldAbschaltungState.val : void 0;
        await (0, import_virtualStates.updateOutageHistory)(this, rawValues);
        const newAbschaltungState = abschaltungDp ? await this.getStateAsync(abschaltungDp) : null;
        const newAbschaltungVal = typeof newAbschaltungState?.val === "string" ? newAbschaltungState.val : void 0;
        await (0, import_notificationManager.checkAndSendOutageNotifications)(this, oldAbschaltungVal, newAbschaltungVal, {
          awaitDelivery: false
        });
      });
      await this.runDownstreamStep("calculateTemperatureSpread", () => (0, import_virtualStates.calculateTemperatureSpread)(this));
      const statusRawParams = hasRawParams ? [...rawParams] : [...this.currentRawParams];
      if (modbusData && config.modbus_active === true && config.sync_modbus_holding_23 === true && modbusData.holdings[23] !== void 0) {
        statusRawParams[1] = modbusData.holdings[23];
      }
      await this.runDownstreamStep(
        "updateStatusStrings",
        () => (0, import_virtualStates.updateStatusStrings)(this, rawValues, statusRawParams)
      );
      await this.runDownstreamStep("updateSystemInfos", () => (0, import_virtualStates.updateSystemInfos)(this, rawValues));
      const bzState = await this.getStateAsync((0, import_stateMapping.getDpPath)("WP_BZ_akt"));
      const confirmedBz = readConfirmedNumberState(bzState, 300);
      const currentBzVal = rawValues[80] !== void 0 ? String(rawValues[80]) : confirmedBz !== null ? String(confirmedBz) : "";
      await this.runDownstreamStep("processCopData", async () => {
        (0, import_logger.writeLog)(`=> Rufe jetzt den COP Manager auf. BZ ist: ${currentBzVal}`, "debug", this);
        await (0, import_copManager.processCopData)(this, currentBzVal);
      });
      if (hasRawParams || this.currentRawParams.length > 0) {
        await this.runDownstreamStep(
          "runOptimizationSchedule",
          () => this.runOptimizationSchedule(rawValues, hasRawParams ? rawParams : this.currentRawParams)
        );
      } else {
        (0, import_logger.writeLog)(
          "Skipping optimization schedule: No parameter snapshot (CMD 3003) available yet.",
          "warn",
          this
        );
      }
      if (this.heatingCircuitManager) {
        const hcManager = this.heatingCircuitManager;
        await this.runDownstreamStep("heatingCircuitManager", async () => {
          const [bzSt, vd1St, vlSt, rlSt] = await Promise.all([
            this.getStateAsync("Information.08_OperatingState.WP_BZ_akt"),
            this.getStateAsync("Information.03_Outputs.VD1out"),
            this.getStateAsync("Information.01_Temperatures.temperature_supply"),
            this.getStateAsync("Information.01_Temperatures.temperature_return")
          ]);
          const bzAkt = rawValues[80] !== void 0 ? rawValues[80] : readConfirmedNumberState(bzSt, 300);
          const vd1Active = rawValues[44] !== void 0 ? rawValues[44] === 1 : Boolean(readConfirmedBooleanState(vd1St));
          const supplyTemp = rawValues[10] !== void 0 ? rawValues[10] / 10 : readConfirmedNumberState(vlSt, 300);
          const returnTemp = rawValues[11] !== void 0 ? rawValues[11] / 10 : readConfirmedNumberState(rlSt, 300);
          await hcManager.onHeatpumpPoll(bzAkt, vd1Active, supplyTemp, returnTemp);
        });
      }
    } finally {
      this.updateRunning = false;
    }
  }
  /**
   * Callback issued by the ioBroker framework during adapter shutdown sequences.
   * Immediately locks all subsystems against new activations, cancels timers/workers,
   * runs bounded cleanup writes within `SHUTDOWN_TIMEOUT_MS`, and aborts remaining I/O on deadline.
   *
   * @param callback - Termination completion trigger function.
   */
  onUnload(callback) {
    this.isShuttingDown = true;
    let shutdownTimedOut = false;
    if (!this.shutdownAbortController.signal.aborted) {
      try {
        this.shutdownAbortController.abort(new Error("Adapter shutting down."));
      } catch {
      }
    }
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
    (0, import_pvManager.preparePvShutdown)(this);
    (0, import_notificationManager.prepareNotificationShutdown)(this);
    if (this.pollingInterval) {
      this.clearInterval(this.pollingInterval);
      this.pollingInterval = void 0;
    }
    if (this.initialUpdateCheckTimer) {
      this.clearTimeout(this.initialUpdateCheckTimer);
      this.initialUpdateCheckTimer = void 0;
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
    this.heatingCircuitManager?.dispose();
    const config = this.config;
    const isReadOnly = config.operation_mode === "readonly";
    if (this.isReadingRaw) {
      (0, import_rawFunctions.abortAllTcpConnections)(this);
      if (!isReadOnly) {
        (0, import_rawFunctions.resetTcpShutdownState)(this);
      }
    }
    const shutdownWork = async () => {
      if (!isReadOnly) {
        if (!shutdownTimedOut) {
          try {
            await (0, import_zipManager.stopZipAndDeaeration)(this, true);
          } catch (err) {
            (0, import_logger.writeLog)(`Error stopping ZIP during shutdown: ${formatErrorMessage(err)}`, "warn", this);
          }
        }
        if (!shutdownTimedOut) {
          try {
            await (0, import_pvManager.forceResetPvBoost)(this, { shutdown: true });
          } catch (err) {
            (0, import_logger.writeLog)(`Error resetting PV boost during shutdown: ${formatErrorMessage(err)}`, "warn", this);
          }
        }
        if (!shutdownTimedOut && this.forcedHeatingBoostActive) {
          try {
            await this.resetForcedHeatingBoost(false);
          } catch (err) {
            (0, import_logger.writeLog)(
              `Error resetting forced heating boost during shutdown: ${formatErrorMessage(err)}`,
              "warn",
              this
            );
          }
        }
        if (!shutdownTimedOut && this.forcedWwOriginalTarget !== null) {
          try {
            await this.restoreForcedWwTarget(false);
          } catch (err) {
            (0, import_logger.writeLog)(
              `Error restoring forced WW target during shutdown: ${formatErrorMessage(err)}`,
              "warn",
              this
            );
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
      if (!shutdownTimedOut) {
        await this.updateAdapterOverrideStates();
        try {
          await this.setState("info.connection", { val: false, ack: true });
        } catch (err) {
          (0, import_logger.writeLog)(
            `Error updating connection state during shutdown: ${formatErrorMessage(err)}`,
            "warn",
            this
          );
        }
      }
      (0, import_logger.writeLog)(
        "Adapter is shutting down. Stopped active ZIP/overrides, cleared intervals, and terminated cleanly.",
        "info",
        this
      );
    };
    const abortSignalWithTimeout = AbortSignal;
    let timeoutHandle;
    let fallbackTimeoutSignal = null;
    let onFallbackTimeout = null;
    const timeoutPromise = new Promise((resolve) => {
      const triggerShutdownTimeout = () => {
        shutdownTimedOut = true;
        (0, import_logger.writeLog)(
          `Shutdown cleanup reached ${SHUTDOWN_TIMEOUT_MS}ms time limit. Aborting pending I/O; persisted state will recover on next start.`,
          "warn",
          this
        );
        (0, import_rawFunctions.abortAllTcpConnections)(this);
        this.modbusManager?.abortPendingOperations();
        resolve();
      };
      if (typeof this.setTimeout === "function") {
        timeoutHandle = this.setTimeout(triggerShutdownTimeout, SHUTDOWN_TIMEOUT_MS);
      }
      if (timeoutHandle === void 0 && typeof abortSignalWithTimeout.timeout === "function") {
        fallbackTimeoutSignal = abortSignalWithTimeout.timeout(SHUTDOWN_TIMEOUT_MS);
        onFallbackTimeout = triggerShutdownTimeout;
        fallbackTimeoutSignal.addEventListener("abort", onFallbackTimeout, { once: true });
      }
    });
    void Promise.race([shutdownWork(), timeoutPromise]).finally(() => {
      if (timeoutHandle !== void 0 && typeof this.clearTimeout === "function") {
        this.clearTimeout(timeoutHandle);
      }
      if (fallbackTimeoutSignal !== null && onFallbackTimeout !== null) {
        fallbackTimeoutSignal.removeEventListener("abort", onFallbackTimeout);
      }
      shutdownTimedOut = true;
      (0, import_rawFunctions.abortAllTcpConnections)(this);
      this.modbusManager?.abortPendingOperations();
      finishUnload();
    });
  }
  /**
   * Central observer callback executed whenever a subscribed state receives an update or deletion (`null`).
   * Enforces B01 (strict channel contracts without native fallback for Modbus-only actions),
   * `modbus_no_eeprom_writes` (blocking all native TCP/EEPROM CMD 3002 fallbacks), and B02
   * (forwarding foreign `null` deletions to PV before returning).
   *
   * @param id - The explicit full namespaced state identifier path.
   * @param state - The newly applied state context or `null`/`undefined` if deleted.
   */
  async onStateChange(id, state) {
    if (this.isShuttingDown) {
      return;
    }
    const config = this.config;
    const isReadOnly = config.operation_mode === "readonly";
    if (!id.startsWith(`${this.namespace}.`)) {
      if (this.heatingCircuitManager) {
        await this.heatingCircuitManager.handleForeignStateChange(id, state);
      }
      if (isReadOnly) {
        return;
      }
      (0, import_pvManager.handlePvFeedInChange)(this, id, state);
      if (!state) {
        return;
      }
      await (0, import_zipManager.checkAndHandleMotionSensor)(this, id, state);
      return;
    }
    if (!state) {
      return;
    }
    if (state.ack) {
      if (!isReadOnly && id.endsWith("WP_BZ_akt")) {
        const bzNum = readConfirmedNumberState(state);
        if (bzNum !== null) {
          await (0, import_pvManager.handlePvCycleCheck)(this, bzNum);
        }
      }
      return;
    }
    const mappingKey = id.split(".").pop();
    const relativeId = id.replace(`${this.namespace}.`, "");
    if (id.endsWith("check_firmware") && state.val === true) {
      this.log.info("Manuelle Firmware-Update-Pr\xFCfung durch Benutzer gestartet...");
      await this.setState(relativeId, { val: false, ack: true });
      await (0, import_updateManager.checkFirmwareUpdate)(this, true);
      await this.publishActionResult({
        action: "check_firmware",
        outcome: "applied",
        channel: "virtual",
        message: "Manual firmware update check executed."
      });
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
      await this.publishActionResult({
        action: "Dump_Raw_To_Log",
        outcome: "applied",
        channel: "virtual",
        message: "Raw data diagnostic dump completed."
      });
      return;
    }
    if (isReadOnly) {
      (0, import_logger.writeLog)(
        `[Read-Only] Write attempt to '${id}' blocked! Change Operating Mode in adapter settings to enable hardware writes.`,
        "warn",
        this
      );
      if (mappingKey && (0, import_stateMapping.isKnownStateKey)(mappingKey) && import_stateMapping.STATE_MAPPING[mappingKey].folder === "Actions") {
        if (import_stateMapping.STATE_MAPPING[mappingKey].role === "button") {
          await this.setState(relativeId, { val: false, ack: true });
        }
        await this.publishActionResult({
          action: mappingKey,
          outcome: "blocked",
          channel: "none",
          message: "Blocked because adapter is in read-only mode."
        });
      }
      return;
    }
    if (id.startsWith(`${this.namespace}.Custom.`)) {
      try {
        const validatedCustom = (0, import_objectManager.getValidatedCustomStates)(config.custom_states).find(
          (entry) => `${this.namespace}.${entry.stateId}` === id
        );
        if (!validatedCustom || !validatedCustom.isWritable) {
          (0, import_logger.writeLog)(
            `[Custom] Write attempt to read-only or invalid custom state '${id}' rejected.`,
            "warn",
            this
          );
          return;
        }
        if ((0, import_rawFunctions.isModbusOnlyNoEepromMode)(this)) {
          (0, import_logger.writeLog)(
            `[Modbus-Only] Write attempt to native custom parameter '${id}' (P${validatedCustom.luxId}) blocked: option 'modbus_no_eeprom_writes' is enabled.`,
            "warn",
            this
          );
          return;
        }
        let valueToWrite;
        let ackValue = state.val;
        if (validatedCustom.config.type === "boolean") {
          const parsedBool = parseStrictCoilInput(state.val);
          if (parsedBool === null) {
            (0, import_logger.writeLog)(
              `Invalid boolean value for custom parameter '${id}': ${String(state.val)}`,
              "warn",
              this
            );
            return;
          }
          valueToWrite = parsedBool ? 1 : 0;
          ackValue = parsedBool;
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
          const numericVal = getConfigNumber(state.val, NaN);
          if (!Number.isFinite(numericVal)) {
            (0, import_logger.writeLog)(
              `Invalid numeric value for custom parameter '${id}': ${String(state.val)}`,
              "warn",
              this
            );
            return;
          }
          ackValue = numericVal;
          const factor = validatedCustom.parsedFactor ?? 1;
          valueToWrite = Math.round(numericVal / factor);
        } else {
          (0, import_logger.writeLog)(
            `[Custom] String custom parameter '${id}' cannot be written as raw Int32 register.`,
            "warn",
            this
          );
          return;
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
          `Failed to compile custom value parameter adjustment payload write: ${formatErrorMessage(err)}`,
          "error",
          this
        );
      }
      return;
    }
    if (!mappingKey || !(0, import_stateMapping.isKnownStateKey)(mappingKey)) {
      return;
    }
    const definition = import_stateMapping.STATE_MAPPING[mappingKey];
    const contract = (0, import_stateMapping.resolveWriteChannelContract)(mappingKey);
    try {
      if (contract.kind === "virtual_action") {
        if (mappingKey === "Regelung_Aktiv" || mappingKey === "zip_aktiv") {
          if (mappingKey === "zip_aktiv") {
            const numDur = getConfigNumber(state.val, NaN);
            if (!Number.isFinite(numDur) || definition.min !== void 0 && numDur < definition.min || definition.max !== void 0 && numDur > definition.max) {
              (0, import_logger.writeLog)(
                `Rejected out-of-range write value for 'zip_aktiv': ${String(state.val)} (allowed: ${definition.min ?? "-\u221E"}..${definition.max ?? "+\u221E"}).`,
                "warn",
                this
              );
              return;
            }
            await this.setState(relativeId, { val: numDur, ack: true });
          } else {
            await this.setState(relativeId, { val: Boolean(state.val), ack: true });
          }
          return;
        }
        if (mappingKey === "Setze_Vorgabewerte") {
          if (state.val === true) {
            await this.setState(relativeId, { val: false, ack: true });
            await (0, import_pvManager.forceResetPvBoost)(this);
            await this.setIdleDefaults();
            await this.publishActionResult({
              action: mappingKey,
              outcome: (0, import_decisionLogger.isSimulationMode)(this) ? "simulated" : "applied",
              channel: (0, import_decisionLogger.isSimulationMode)(this) ? "simulation" : "virtual",
              message: "Idle defaults executed."
            });
          }
          return;
        }
        if (mappingKey === "Zwangswarmwasser") {
          if (state.val === true) {
            await (0, import_actionHandlers.handleZwangswarmwasser)(this, id);
            await this.updateAdapterOverrideStates();
            await this.publishActionResult({
              action: mappingKey,
              outcome: (0, import_decisionLogger.isSimulationMode)(this) ? "simulated" : "applied",
              channel: (0, import_decisionLogger.isSimulationMode)(this) ? "simulation" : "virtual",
              message: "Forced hot water action processed."
            });
          }
          return;
        }
        if (mappingKey === "Zwangsheizen") {
          if (state.val === true) {
            await (0, import_actionHandlers.handleZwangsheizen)(this, id);
            await this.updateAdapterOverrideStates();
            await this.publishActionResult({
              action: mappingKey,
              outcome: (0, import_decisionLogger.isSimulationMode)(this) ? "simulated" : "applied",
              channel: (0, import_decisionLogger.isSimulationMode)(this) ? "simulation" : "virtual",
              message: "Forced heating action processed."
            });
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
          await this.publishActionResult({
            action: mappingKey,
            outcome: (0, import_decisionLogger.isSimulationMode)(this) ? "simulated" : "applied",
            channel: (0, import_decisionLogger.isSimulationMode)(this) ? "simulation" : "virtual",
            message: state.val === true ? "ZIP activation triggered." : "ZIP stop triggered."
          });
          return;
        }
        (0, import_logger.writeLog)(`Unhandled virtual action '${mappingKey}'. Ignoring write.`, "warn", this);
        return;
      }
      if (contract.kind === "read_only") {
        (0, import_logger.writeLog)(`Rejected write to read-only state '${mappingKey}'.`, "warn", this);
        return;
      }
      if (contract.kind === "modbus_only") {
        const isButton = definition.role === "button";
        if (isButton && state.val !== true) {
          await this.setState(relativeId, { val: false, ack: true });
          return;
        }
        const isCoil = contract.modbus.type === "coil";
        const isSim = (0, import_decisionLogger.isSimulationMode)(this);
        const modbusSupported = this.canWriteViaModbus(definition);
        let writePayload;
        let ackVal;
        let isUnsigned = false;
        if (isCoil) {
          const coilVal = parseStrictCoilInput(state.val);
          if (coilVal === null) {
            (0, import_logger.writeLog)(
              `Rejected invalid coil value for Modbus-only state '${mappingKey}': '${String(state.val)}' (expected boolean or 0/1).`,
              "warn",
              this
            );
            if (isButton) {
              await this.setState(relativeId, { val: false, ack: true });
            }
            return;
          }
          writePayload = coilVal;
          ackVal = isButton ? false : coilVal;
        } else if (definition.type === "boolean") {
          const boolVal = parseStrictCoilInput(state.val);
          if (boolVal === null) {
            (0, import_logger.writeLog)(
              `Rejected invalid boolean value for Modbus-only state '${mappingKey}': '${String(state.val)}' (expected boolean or 0/1).`,
              "warn",
              this
            );
            if (isButton) {
              await this.setState(relativeId, { val: false, ack: true });
            }
            return;
          }
          writePayload = boolVal ? 1 : 0;
          ackVal = isButton ? false : boolVal;
        } else {
          const numericVal = getConfigNumber(state.val, NaN);
          if (!Number.isFinite(numericVal)) {
            (0, import_logger.writeLog)(`Rejected invalid numeric value for Modbus-only state '${mappingKey}'.`, "warn", this);
            return;
          }
          if (definition.min !== void 0 && numericVal < definition.min || definition.max !== void 0 && numericVal > definition.max) {
            (0, import_logger.writeLog)(
              `Rejected out-of-range write value for Modbus-only state '${mappingKey}': ${numericVal} (allowed: ${definition.min ?? "-\u221E"}..${definition.max ?? "+\u221E"}).`,
              "warn",
              this
            );
            return;
          }
          if (definition.factor) {
            writePayload = numericVal * definition.factor;
          } else if (definition.unit === "\xB0C") {
            writePayload = numericVal * 10;
          } else {
            writePayload = numericVal;
          }
          ackVal = numericVal;
          isUnsigned = isUnsignedHoldingDefinition(definition);
        }
        if (!modbusSupported || !this.modbusManager) {
          const reasonMsg = config.modbus_active !== true ? `Modbus-only state '${mappingKey}' cannot be written because Modbus TCP is disabled (native TCP fallback strictly forbidden).` : !this.modbusManager?.isAvailable ? `Modbus-only state '${mappingKey}' cannot be written because Modbus TCP is currently unavailable.` : config[contract.modbus.configKey] !== true ? `Modbus-only state '${mappingKey}' is disabled in config (${contract.modbus.configKey}=false).` : `Modbus-only state '${mappingKey}' (${isCoil ? "Coil" : "Holding"} ${contract.modbus.register}) is not supported by active protocol '${this.modbusManager.protocolVersion}'.`;
          (0, import_logger.writeLog)(`[B01/Modbus-Only] ${reasonMsg}`, "warn", this);
          if (isButton) {
            await this.setState(relativeId, { val: false, ack: true });
          }
          if (definition.folder === "Actions") {
            await this.publishActionResult({
              action: mappingKey,
              outcome: "blocked",
              channel: "none",
              message: reasonMsg
            });
          }
          return;
        }
        await this.modbusManager.writeRegister(contract.modbus.register, writePayload, isCoil, isUnsigned);
        await this.setState(relativeId, { val: ackVal, ack: true });
        if (definition.folder === "Actions") {
          await this.publishActionResult({
            action: mappingKey,
            outcome: isSim ? "simulated" : "applied",
            channel: isSim ? "simulation" : "modbus",
            message: isSim ? `Simulated Modbus ${isCoil ? "Coil" : "Holding"} ${contract.modbus.register} write.` : `Executed Modbus ${isCoil ? "Coil" : "Holding"} ${contract.modbus.register} write.`
          });
        }
        return;
      }
      const isModbusEnabled = contract.kind === "native_and_modbus" && this.canWriteViaModbus(definition);
      let appliedFactor = definition.factor;
      if (mappingKey === "heating_system_circ_pump_voltage_nominal" || mappingKey === "heating_system_circ_pump_voltage_minimal") {
        appliedFactor = getHupVoltageFactor(config);
      }
      let valueToWrite;
      let ackValue = state.val;
      let parsedCoilBool = null;
      if (definition.type === "boolean") {
        parsedCoilBool = parseStrictCoilInput(state.val);
        if (parsedCoilBool === null) {
          (0, import_logger.writeLog)(
            `Rejected invalid boolean write value for '${mappingKey}': '${String(state.val)}'.`,
            "warn",
            this
          );
          return;
        }
        valueToWrite = parsedCoilBool ? 1 : 0;
        ackValue = parsedCoilBool;
      } else if (definition.role === "date") {
        valueToWrite = (0, import_convert.dateStringToUnixSeconds)(state.val);
      } else if (definition.timeSemantics === "clock_time") {
        valueToWrite = (0, import_convert.timeStringToSeconds)(state.val, false);
      } else if (definition.isDurationFormat) {
        valueToWrite = (0, import_convert.timeStringToSeconds)(state.val, true);
      } else if (definition.role === "value.time") {
        valueToWrite = (0, import_convert.timeStringToSeconds)(state.val, false);
      } else if (definition.role === "value.datetime") {
        const parsedTime = (0, import_convert.timeStringToSeconds)(state.val, false);
        valueToWrite = Number.isFinite(parsedTime) ? parsedTime : (0, import_convert.dateStringToUnixSeconds)(state.val);
      } else if (definition.type === "number") {
        const numericVal = getConfigNumber(state.val, NaN);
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
            `Rejected out-of-range write value for '${mappingKey}': ${numericVal} (allowed: ${definition.min ?? "-\u221E"}..${definition.max ?? "+\u221E"}).`,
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
      } else {
        (0, import_logger.writeLog)(`Unsupported writable state type '${definition.type}' for '${mappingKey}'.`, "warn", this);
        return;
      }
      if (!Number.isFinite(valueToWrite)) {
        (0, import_logger.writeLog)(
          `Rejected invalid write value for '${mappingKey}': '${String(state.val)}' could not be converted cleanly.`,
          "warn",
          this
        );
        return;
      }
      if (contract.kind === "native_and_modbus" && isModbusEnabled && this.modbusManager) {
        const isCoil = contract.modbus.type === "coil";
        const modbusPayload = isCoil ? Boolean(parsedCoilBool ?? valueToWrite === 1) : valueToWrite;
        const isUnsigned = !isCoil && isUnsignedHoldingDefinition(definition);
        await this.modbusManager.writeRegister(contract.modbus.register, modbusPayload, isCoil, isUnsigned);
        await this.setState(relativeId, { val: ackValue, ack: true });
        return;
      }
      if ((0, import_rawFunctions.isModbusOnlyNoEepromMode)(this)) {
        const isDe = config.language === "de";
        (0, import_logger.writeLog)(
          `[Modbus-Only] Write to '${mappingKey}' (P${contract.luxWriteId}) blocked: option 'modbus_no_eeprom_writes' is enabled and no active Modbus write channel is available.`,
          "warn",
          this
        );
        await (0, import_decisionLogger.recordDecision)(this, {
          rule: "TCP",
          outcome: "blocked",
          channel: "none",
          target: mappingKey,
          requestedValue: ackValue,
          confirmedValue: null,
          summary: isDe ? `Schreibzugriff auf '${mappingKey}' blockiert: Option \u201ENur Modbus (ohne EEPROM-Eingriff)\u201C aktiv und kein aktiver Modbus-Schreibkanal verf\xFCgbar.` : `Write to '${mappingKey}' blocked: option 'modbus_no_eeprom_writes' is enabled and no active Modbus write channel is available.`
        });
        return;
      }
      await (0, import_rawFunctions.queueWrite)(this, contract.luxWriteId, valueToWrite);
      await this.setState(relativeId, { val: ackValue, ack: true });
    } catch (err) {
      const errMsg = formatErrorMessage(err);
      (0, import_logger.writeLog)(
        `Failed to finalize downstream state change command event pipeline execution loop: ${errMsg}`,
        "error",
        this
      );
      if (definition.folder === "Actions") {
        if (definition.role === "button") {
          await this.setState(relativeId, { val: false, ack: true }).catch(() => void 0);
        }
        await this.publishActionResult({
          action: mappingKey,
          outcome: "failed",
          channel: "none",
          message: errMsg
        });
      }
    }
  }
}
if (require.main !== module) {
  module.exports = (options) => new Luxtronik2Controller(options);
} else {
  (() => new Luxtronik2Controller())();
}
//# sourceMappingURL=main.js.map
