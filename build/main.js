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
var import_convert = require("./convert");
var import_copManager = require("./copManager");
var import_hupManager = require("./hupManager");
var import_logger = require("./logger");
var import_modbusManager = require("./modbusManager");
var import_notificationManager = require("./notificationManager");
var import_objectManager = require("./objectManager");
var import_pvManager = require("./pvManager");
var import_heatingCircuitManager = require("./heatingCircuitManager");
var import_historyConfigurator = require("./historyConfigurator");
var import_rawFunctions = require("./rawFunctions");
var import_stateMapping = require("./stateMapping");
var import_svgGenerator = require("./svgGenerator");
var import_updateManager = require("./updateManager");
var import_virtualStates = require("./virtualStates");
var import_zipManager = require("./zipManager");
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
  //* Known Visibilities */
  currentVisibilities = [];
  // Cache für den globalen Schreibschutz
  currentRawParams = [];
  /** ioBroker interval handle for the main data polling loop */
  pollingInterval;
  /** Cache for the last evaluated heat pump operating state code */
  lastBzVal = "";
  /** Lock flag preventing concurrent execution of the polling updates */
  updateRunning = false;
  /** Timestamp tracking the last dynamic pump voltage optimization execution */
  lastPumpOptimization = 0;
  /** Merkt sich, ob Takt-Optimierung oder Zwangsheizen aktuell einen temporären Heiz-Offset hält */
  forcedHeatingBoostActive = false;
  /** Internal array storing pending serial hardware write tasks */
  writeQueue = [];
  /** Lock flag indicating that the write queue is currently being processed */
  isWriting = false;
  /** Counter tracking sequential communication timeouts/failures */
  errorCount = 0;
  /** Maximum allowed sequential request failures before connection is flagged as interrupted */
  MAX_ERRORS = 3;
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
    this.on("ready", this.onReady.bind(this));
    this.on("stateChange", this.onStateChange.bind(this));
    this.on("unload", this.onUnload.bind(this));
    this.on("message", this.onMessage.bind(this));
  }
  async onMessage(obj) {
    if (obj.command === "testTelegram") {
      await (0, import_notificationManager.handleTestMessage)(this, obj);
    } else if (obj.command === "getHeatCurve") {
      try {
        let fp = 21.7;
        let ep = 23;
        if (obj.message && typeof obj.message === "object") {
          const msg = obj.message;
          if (msg.fusspunkt !== void 0) {
            fp = parseFloat(msg.fusspunkt);
          }
          if (msg.endpunkt !== void 0) {
            ep = parseFloat(msg.endpunkt);
          }
        }
        if (isNaN(fp)) {
          fp = 21.7;
        }
        if (isNaN(ep)) {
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
    }
  }
  /**
   * Callback executed once the ioBroker host framework completely initializes the adapter subsystem.
   * Sets up database objects, applies configurations, subscribes to states, and triggers the polling loop.
   *
   * @returns A promise that resolves when initialization completes.
   */
  async onReady() {
    var _a, _b, _c, _d, _e, _f;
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
      (0, import_logger.writeLog)(`[Migration] Updated zip_control_mode to '${migratedMode}' based on legacy settings.`, "info");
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
      (0, import_logger.writeLog)(`[Migration] Set operation_mode to '${config.operation_mode}' based on legacy settings.`, "info");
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
        (0, import_logger.writeLog)(`[Migration] Failed to save updated config: ${err.message}`, "error");
      }
    }
    const ip = config.host;
    const port = config.port || 8889;
    await this.setState("info.connection", { val: false, ack: true });
    (0, import_logger.writeLog)(`Connecting to heat pump at ${ip}:${port}...`, "info");
    if (config.filter_visibility !== false) {
      try {
        this.currentVisibilities = await (0, import_rawFunctions.readAllRaw)(this, 3005);
        if (this.isDebugLogActive) {
          (0, import_logger.writeLog)(
            `Successfully loaded ${this.currentVisibilities.length} visibility flags from heat pump.`,
            "debug"
          );
        }
        if (this.currentVisibilities.length > 5 && this.currentVisibilities[5] === 0) {
          try {
            await new Promise((resolve) => {
              this.setTimeout(() => resolve(), 200);
            });
            const initValues = await (0, import_rawFunctions.readAllRaw)(this, 3004);
            const hasCoolingHours = ((_a = initValues[66]) != null ? _a : 0) > 0;
            const isCoolingActive = ((_b = initValues[6]) != null ? _b : 0) > 0 || ((_c = initValues[146]) != null ? _c : 0) > 0 || initValues[80] === 7;
            let coolingDetected = hasCoolingHours || isCoolingActive;
            let detectReason = hasCoolingHours ? `cooling hours (${Math.round(initValues[66] / 3600)} h)` : "active cooling state";
            if (!coolingDetected) {
              await new Promise((resolve) => {
                this.setTimeout(() => resolve(), 200);
              });
              const initParams = await (0, import_rawFunctions.readAllRaw)(this, 3003);
              if (initParams.length > 0) {
                this.currentRawParams = initParams;
              }
              const isCoolingModeOn = ((_d = initParams[108]) != null ? _d : 0) > 0;
              const hasCoolingEnergy = ((_e = initParams[1135]) != null ? _e : 0) > 0 || ((_f = initParams[1139]) != null ? _f : 0) > 0;
              if (isCoolingModeOn || hasCoolingEnergy) {
                coolingDetected = true;
                detectReason = isCoolingModeOn ? "cooling mode enabled (P108)" : "cooling energy meter";
              }
            }
            if (coolingDetected) {
              this.currentVisibilities[5] = 1;
              (0, import_logger.writeLog)(
                `[Visibility] Heat pump reported Visi[5]=0, but cooling detected via ${detectReason}. Keeping cooling datapoints visible.`,
                "info"
              );
            }
          } catch (checkErr) {
            (0, import_logger.writeLog)(`[Visibility] Optional cooling detection skipped: ${checkErr.message}`, "debug");
          }
        }
      } catch (err) {
        (0, import_logger.writeLog)(
          `Could not load visibility flags (Command 3005). Assuming all parameters are visible. Error: ${err.message}`,
          "warn"
        );
        this.currentVisibilities = [];
      }
    } else {
      this.currentVisibilities = [];
    }
    await (0, import_objectManager.cleanupStates)(this);
    await (0, import_objectManager.cleanupCustomStates)(this);
    await (0, import_objectManager.cleanupEmptyFolders)(this);
    await (0, import_objectManager.ensureAllObjectsExist)(this);
    await (0, import_objectManager.ensureCustomObjectsExist)(this);
    (0, import_backupManager.initAutoBackup)(this);
    await this.subscribeStatesAsync("Information.12_SystemInfo.check_firmware");
    const isReadOnly = config.operation_mode === "readonly";
    if (isReadOnly) {
      (0, import_logger.writeLog)(
        "\u{1F512} Operating Mode: READ-ONLY. All hardware write operations and optimizations are disabled.",
        "info"
      );
      await this.setState((0, import_stateMapping.getDpPath)("Regelung_Aktiv"), { val: false, ack: true });
    } else if (config.operation_mode === "modbus") {
      (0, import_logger.writeLog)("\u26A1 Operating Mode: READ/WRITE WITH MODBUS TCP (Hybrid).", "info");
      await this.setState((0, import_stateMapping.getDpPath)("Regelung_Aktiv"), { val: config.regelung_aktiv === true, ack: true });
    } else {
      (0, import_logger.writeLog)("\u270D\uFE0F Operating Mode: READ/WRITE WITHOUT MODBUS (Native TCP Port 8889).", "info");
      await this.setState((0, import_stateMapping.getDpPath)("Regelung_Aktiv"), { val: config.regelung_aktiv === true, ack: true });
    }
    const debugState = await this.getStateAsync((0, import_stateMapping.getDpPath)("Schreibe_Debug_Log"));
    this.isDebugLogActive = (debugState == null ? void 0 : debugState.val) === true;
    (0, import_logger.setCustomDebug)(this.isDebugLogActive);
    const cycleTodayState = await this.getStateAsync((0, import_stateMapping.getDpPath)("write_cycles_today"));
    this.writeCyclesToday = cycleTodayState && typeof cycleTodayState.val === "number" ? cycleTodayState.val : 0;
    const cycleTotalState = await this.getStateAsync((0, import_stateMapping.getDpPath)("write_cycles_total"));
    this.writeCyclesTotal = cycleTotalState && typeof cycleTotalState.val === "number" ? cycleTotalState.val : 0;
    this.scheduleMidnightReset();
    this.modbusManager = new import_modbusManager.ModbusManager(this);
    if (!isReadOnly && config.modbus_active) {
      (0, import_logger.writeLog)("Checking Modbus TCP availability for hybrid operations...", "info");
      await this.modbusManager.checkAvailability();
    }
    if (!isReadOnly) {
      (0, import_zipManager.subscribeMotionSensors)(this);
      await (0, import_pvManager.initPvManagement)(this);
    }
    this.subscribeStates("*");
    try {
      await this.updateData();
      if (!isReadOnly) {
        await (0, import_zipManager.disableHardwareZipTimer)(this);
      }
    } catch (error) {
      this.log.error(`Initial data retrieval failed (device offline?): ${error.message}`);
    }
    const dpActivateZip = (0, import_stateMapping.getDpPath)("Activate_Zip");
    if (dpActivateZip) {
      await this.setState(dpActivateZip, { val: false, ack: true });
    }
    const dpVirtualZipStatus = (0, import_stateMapping.getDpPath)("Virtual_ZIP_Status");
    if (dpVirtualZipStatus) {
      await this.setState(dpVirtualZipStatus, { val: false, ack: true });
    }
    const dpVirtualZipRemaining = (0, import_stateMapping.getDpPath)("Virtual_ZIP_Remaining_Time");
    if (dpVirtualZipRemaining) {
      await this.setState(dpVirtualZipRemaining, { val: 0, ack: true });
    }
    let intervalSeconds = this.config.interval ? Number(this.config.interval) : 45;
    if (intervalSeconds < 10) {
      intervalSeconds = 10;
      (0, import_logger.writeLog)(
        "Configured polling interval was too short. Forced to minimum threshold of 10 seconds for protection.",
        "warn"
      );
    }
    if (intervalSeconds > 3600) {
      intervalSeconds = 3600;
      (0, import_logger.writeLog)(
        "Configured polling interval exceeded maximum boundary. Restricted to 3600 seconds to prevent overflow issues.",
        "warn"
      );
    }
    await (0, import_historyConfigurator.syncHistoryLogging)(this);
    this.heatingCircuitManager = new import_heatingCircuitManager.HeatingCircuitManager(this);
    await this.heatingCircuitManager.init();
    if (config.update_check_active === true) {
      this.setTimeout(() => {
        void (0, import_updateManager.checkFirmwareUpdate)(this);
      }, 15e3);
      const cronString = config.update_check_cron || "0 12 * * *";
      try {
        this.updateCronJob = schedule.scheduleJob(cronString, () => {
          this.log.info("F\xFChre geplante Firmware-Update-Pr\xFCfung aus (Cron)...");
          void (0, import_updateManager.checkFirmwareUpdate)(this);
        });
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
   * Synchronizes a single state configuration parameter with the Luxtronik physical controller.
   * Automatically routes via Modbus TCP if hybrid mode is enabled for the target datapoint.
   *
   * @param mappingKey - The unique key identifier within the STATE_MAPPING structure.
   * @param val - The raw or parsed value to apply.
   * @returns A promise that resolves when the synchronization task finishes.
   */
  async syncConfigValue(mappingKey, val) {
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
    const id = (0, import_stateMapping.getDpPath)(mappingKey);
    const state = await this.getStateAsync(id);
    let appliedFactor = definition.factor;
    if (mappingKey === "heating_system_circ_pump_voltage_nominal" || mappingKey === "heating_system_circ_pump_voltage_minimal") {
      appliedFactor = config.hup_voltage_factor !== void 0 ? Number(config.hup_voltage_factor) : 100;
    }
    let valueToWrite = val;
    if (typeof valueToWrite === "boolean") {
      valueToWrite = valueToWrite ? 1 : 0;
    } else if (appliedFactor && typeof val === "number") {
      valueToWrite = val * appliedFactor;
    }
    const isRawWrite = definition.dataSource === "raw_parameter" || definition.dataSource === "raw_value" || !definition.dataSource && /^\d+$/.test(definition.luxWriteId || "");
    if (isRawWrite && definition.unit === "\xB0C" && typeof val === "number" && !appliedFactor) {
      valueToWrite = val * 10;
    }
    const isModbusEnabled = Boolean(
      this.modbusManager && this.modbusManager.isAvailable && config.modbus_active && definition.modbus && config[definition.modbus.configKey] === true
    );
    const writeId = definition.luxWriteId ? parseInt(definition.luxWriteId, 10) : NaN;
    const hardwareOutOfSync = !isModbusEnabled && !definition.isVirtual && !isNaN(writeId) && writeId < 9990 && this.currentRawParams.length > writeId && this.currentRawParams[writeId] !== Math.round(Number(valueToWrite));
    if (!state || state.val !== val || hardwareOutOfSync) {
      await this.setState(id, { val, ack: true });
      if (this.isDebugLogActive) {
        (0, import_logger.writeLog)(`Writing value directly into heat pump controller: ${mappingKey} = ${val}`, "info");
      }
      if ((definition.write === true || isModbusEnabled) && !definition.isVirtual && definition.luxWriteId) {
        try {
          if (isModbusEnabled && definition.modbus) {
            const isCoil = definition.modbus.type === "coil";
            await this.modbusManager.writeRegister(
              definition.modbus.register,
              Number(valueToWrite),
              isCoil
            );
          } else if (!isNaN(writeId) && writeId < 9990) {
            await (0, import_rawFunctions.queueWrite)(this, writeId, valueToWrite);
          }
          await new Promise((r) => global.setTimeout(r, 200));
        } catch (err) {
          (0, import_logger.writeLog)(
            `Failed to transmit ${mappingKey} to the heat pump hardware interface: ${err.message}`,
            "error"
          );
        }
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
          (0, import_logger.writeLog)(`Applying specific update for local state ${id}: ${val}`, "debug");
        }
      }
    } catch (err) {
      (0, import_logger.writeLog)(`Error occurred during setOwnStateIfDifferent operation for state ${id}: ${err.message}`, "error");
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
    var _a, _b, _c, _d, _e, _f, _g, _h, _i;
    try {
      this.forcedWwOriginalTarget = null;
      const config = this.config;
      const isPvControlling = import_pvManager.pvIsBoostActive && !import_pvManager.pvWaitingForCycleEnd;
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
      await this.syncConfigValue("returnTemperatureHysteresis", (_e = config.sync_return_temperature_hysteresis) != null ? _e : 1.5);
      await this.syncConfigValue("zip_aktiv", (_f = config.zip_aktiv) != null ? _f : 0);
      await this.syncConfigValue("Heizen_nach_Wasser", (_g = config.Heating_after_warmwater) != null ? _g : false);
      if (isPvControlling) {
        this.forcedHeatingBoostActive = false;
        this.forcedHeatingReason = "";
        await (0, import_pvManager.evaluatePvBoost)(this, true);
      } else {
        const baseOffset = parseFloat(String((_h = config.sync_heating_temperature) != null ? _h : 0).replace(",", ".")) || 0;
        const baseWw = parseFloat(String((_i = config.sync_warmwater_target_temperature) != null ? _i : 54).replace(",", ".")) || 54;
        await this.resetForcedHeatingBoost(false);
        await this.syncConfigValue("heating_temperature", baseOffset);
        await this.syncConfigValue("temperature_hot_water_target", baseWw);
      }
    } catch (err) {
      (0, import_logger.writeLog)(`Failed to apply the baseline idle configuration defaults: ${err.message}`, "error");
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
   * @param leadMinutes - Vorschau in Minuten (0 = jetzt sofort, z.B. 25 = Vorheiz-Check).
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
   * Aktiviert eine temporäre Heizungsanhebung (Takt-Optimierung, Vorheizen oder Zwangsheizen)
   * über die Parallelverschiebung (`heating_temperature`) mit automatischem, relativem Offset.
   *
   * @param reason - Optionaler Kontext für das Debug-Log.
   * @param deltaK - Relative Anhebung in Kelvin über dem Basis-Offset (z.B. Hysterese + 0.5 K).
   */
  async activateForcedHeatingBoost(reason = "CycleOpt", deltaK = 2) {
    var _a;
    this.forcedHeatingReason = reason;
    const config = this.config;
    const baseOffset = parseFloat(String((_a = config.sync_heating_temperature) != null ? _a : 0).replace(",", ".")) || 0;
    const maxAllowedOffset = this.isShiModbusActive() ? 10 : 5;
    let targetOffset = Math.round((baseOffset + Math.max(0.5, deltaK)) * 10) / 10;
    targetOffset = Math.min(targetOffset, maxAllowedOffset);
    if (import_pvManager.pvIsBoostActive) {
      const currentState = await this.getStateAsync((0, import_stateMapping.getDpPath)("heating_temperature"));
      if (typeof (currentState == null ? void 0 : currentState.val) === "number" && currentState.val > targetOffset) {
        targetOffset = currentState.val;
      }
    }
    const currentHeatingState = await this.getStateAsync((0, import_stateMapping.getDpPath)("heating_temperature"));
    if (this.forcedHeatingBoostActive && (currentHeatingState == null ? void 0 : currentHeatingState.val) === targetOffset) {
      return;
    }
    this.forcedHeatingBoostActive = true;
    await this.syncConfigValue("heating_temperature", targetOffset);
    if (this.isDebugLogActive) {
      (0, import_logger.writeLog)(
        `[${reason}] Setting dynamic heating offset to +${targetOffset} K (base: ${baseOffset} K, delta: +${deltaK} K, SHI: ${this.isShiModbusActive()}).`,
        "info"
      );
    }
  }
  /**
   * Setzt eine aktive temporäre Heizungsanhebung sauber auf den Basis-Offset zurück
   * und stellt einen eventuell aktiven PV-Boost wieder her.
   *
   * @param reapplyPv - Stellt bei aktivem PV-Boost dessen Sollwert im Anschluss sofort wieder her.
   */
  async resetForcedHeatingBoost(reapplyPv = true) {
    var _a;
    if (!this.forcedHeatingBoostActive) {
      return;
    }
    this.forcedHeatingBoostActive = false;
    this.forcedHeatingReason = "";
    if (reapplyPv && import_pvManager.pvIsBoostActive && !import_pvManager.pvWaitingForCycleEnd) {
      await (0, import_pvManager.evaluatePvBoost)(this, true);
      return;
    }
    const config = this.config;
    const baseOffset = parseFloat(String((_a = config.sync_heating_temperature) != null ? _a : 0).replace(",", ".")) || 0;
    await this.syncConfigValue("heating_temperature", baseOffset);
    if (this.isDebugLogActive) {
      (0, import_logger.writeLog)(`[CycleOpt] Resetting temporary heating offset back to ${baseOffset} K.`, "info");
    }
  }
  /**
   * Setzt eine temporäre WW-Anhebung (z.B. durch forceSoll) nach dem WW-Takt zurück,
   * ohne einen aktiven PV-Boost unnötig umzuschalten.
   */
  async restoreForcedWwTarget() {
    var _a, _b;
    const config = this.config;
    const fallbackWw = parseFloat(String((_a = config.sync_warmwater_target_temperature) != null ? _a : 54).replace(",", ".")) || 54;
    const targetWw = (_b = this.forcedWwOriginalTarget) != null ? _b : fallbackWw;
    this.forcedWwOriginalTarget = null;
    if (import_pvManager.pvIsBoostActive && !import_pvManager.pvWaitingForCycleEnd) {
      await (0, import_pvManager.evaluatePvBoost)(this, true);
      return;
    }
    await this.syncConfigValue("temperature_hot_water_target", targetWw);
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
   * Manages dynamic heating curves, anti-cycling protective delays, and voltage scaling algorithms.
   *
   * @param rawValues - Optional raw telemetry values array from command 3004 as fallback.
   * @param rawParams - Optional raw parameters array from command 3003 as fallback.
   * @returns A promise that resolves when the execution cycle finishes.
   */
  async runOptimizationSchedule(rawValues = [], rawParams = []) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _i, _j, _k, _l;
    try {
      const config = this.config;
      if (config.operation_mode === "readonly") {
        return;
      }
      const effectiveParams = rawParams.length > 0 ? rawParams : this.currentRawParams;
      const bzState = await this.getStateAsync((0, import_stateMapping.getDpPath)("WP_BZ_akt"));
      const bzVal = bzState && bzState.val !== null ? String(bzState.val).trim() : rawValues[80] !== void 0 ? String(rawValues[80]) : "";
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
          if (isRegelungAktiv) {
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
      const wwSoll = typeof (wwSollState == null ? void 0 : wwSollState.val) === "number" ? wwSollState.val : typeof (wwTargetParamState == null ? void 0 : wwTargetParamState.val) === "number" ? wwTargetParamState.val : rawValues[18] !== void 0 ? rawValues[18] / 10 : effectiveParams[105] !== void 0 ? effectiveParams[105] / 10 : 54;
      const wwIst = typeof (wwIstState == null ? void 0 : wwIstState.val) === "number" ? wwIstState.val : rawValues[17] !== void 0 ? rawValues[17] / 10 : 0;
      const ruecklauf = typeof (ruecklaufState == null ? void 0 : ruecklaufState.val) === "number" ? ruecklaufState.val : rawValues[11] !== void 0 ? rawValues[11] / 10 : 0;
      const ruecklaufSoll = typeof (ruecklaufSollState == null ? void 0 : ruecklaufSollState.val) === "number" ? ruecklaufSollState.val : rawValues[12] !== void 0 ? rawValues[12] / 10 : 0;
      const spreizung = typeof (spreizungState == null ? void 0 : spreizungState.val) === "number" ? spreizungState.val : rawValues[10] !== void 0 && rawValues[11] !== void 0 ? (rawValues[10] - rawValues[11]) / 10 : 0;
      const vd1 = (vd1State == null ? void 0 : vd1State.val) !== void 0 && (vd1State == null ? void 0 : vd1State.val) !== null ? vd1State.val === 1 || vd1State.val === true || String(vd1State.val).toLowerCase() === "true" : rawValues[44] === 1;
      const wwHysterese = typeof (wwHystereseState == null ? void 0 : wwHystereseState.val) === "number" ? wwHystereseState.val : effectiveParams[74] !== void 0 ? effectiveParams[74] / 10 : 2;
      const currentHupVolt = (_i = currentHupVoltState == null ? void 0 : currentHupVoltState.val) != null ? _i : 7;
      const heizenHysterese = typeof (heizenHystereseState == null ? void 0 : heizenHystereseState.val) === "number" ? heizenHystereseState.val : effectiveParams[88] !== void 0 ? effectiveParams[88] / 10 : 1.5;
      const mitteltemperatur = typeof (mitteltempState == null ? void 0 : mitteltempState.val) === "number" ? mitteltempState.val : rawValues[16] !== void 0 ? rawValues[16] / 10 : 0;
      const thresholdHeatingLimit = typeof (thresholdHeatingLimitState == null ? void 0 : thresholdHeatingLimitState.val) === "number" ? thresholdHeatingLimitState.val : effectiveParams[700] !== void 0 ? effectiveParams[700] / 10 : 15;
      const isHeatingLimitEnabled = (heatingLimitState == null ? void 0 : heatingLimitState.val) !== void 0 && (heatingLimitState == null ? void 0 : heatingLimitState.val) !== null ? heatingLimitState.val === 1 || heatingLimitState.val === true || String(heatingLimitState.val) === "1" || String(heatingLimitState.val).toLowerCase() === "true" : effectiveParams[699] === 1;
      const nachWasser = Boolean(nachWasserState == null ? void 0 : nachWasserState.val);
      const isHeatingAllowedByLimit = !isHeatingLimitEnabled || mitteltemperatur < thresholdHeatingLimit;
      const heatingAllowed = this.isHeatingAllowed(rawValues, effectiveParams, isHeatingAllowedByLimit);
      const wwAllowedNow = this.isHotWaterAllowed(rawValues, effectiveParams, 0);
      const wwAllowedSoon = this.isHotWaterAllowed(rawValues, effectiveParams, 25);
      const dynamicDeltaK = Math.round((heizenHysterese + 0.5) * 10) / 10;
      if (istHeizen) {
        if (aelterAls10 && vd1) {
          await this.resetForcedHeatingBoost();
          this.lastPumpOptimization = await (0, import_hupManager.handleHupOptimization)(
            this,
            istHeizen,
            spreizung,
            currentHupVolt,
            this.lastPumpOptimization
          );
        }
        if (isRegelungAktiv) {
          const rlZielErreicht = ruecklauf >= ruecklaufSoll + heizenHysterese - 0.1;
          if (rlZielErreicht) {
            if (aelterAls3) {
              await this.syncConfigValue("Heizen_nach_Wasser", false);
            }
            if (aelterAls3 && wwAllowedNow && wwSoll - wwIst > 2) {
              if (this.forcedWwOriginalTarget === null) {
                const fallbackWw = parseFloat(
                  String((_j = config.sync_warmwater_target_temperature) != null ? _j : 54).replace(",", ".")
                ) || 54;
                this.forcedWwOriginalTarget = config.idle_defaults_aktiv === true ? fallbackWw : wwSoll;
              }
              let forceSoll = wwIst + wwHysterese + 1.5;
              if (import_pvManager.pvIsBoostActive) {
                const baseWw = parseFloat(
                  String((_k = config.sync_warmwater_target_temperature) != null ? _k : 54).replace(",", ".")
                ) || 54;
                const boostWw = parseFloat(String((_l = config.pv_boost_ww) != null ? _l : 0).replace(",", ".")) || 0;
                const pvTarget = baseWw + boostWw;
                forceSoll = Math.max(forceSoll, pvTarget);
              }
              if (forceSoll > 70) {
                forceSoll = 70;
              }
              forceSoll = Math.round(forceSoll * 10) / 10;
              await this.syncConfigValue("temperature_hot_water_target", forceSoll);
            }
          } else if (!nachWasser && config.Heating_after_warmwater === true) {
            await this.syncConfigValue("Heizen_nach_Wasser", true);
          }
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
          if (wwIst <= wwSoll - wwHysterese || ruecklauf <= ruecklaufSoll - heizenHysterese) {
            await (0, import_zipManager.stopZipAndDeaeration)(this);
          }
        }
        if (isRegelungAktiv) {
          if (wwAllowedSoon && heatingAllowed && wwSoll - wwIst >= wwHysterese - 1.5 && ruecklauf <= ruecklaufSoll) {
            if (this.isDebugLogActive) {
              (0, import_logger.writeLog)(
                `[CycleOpt] Pre-starting heating before WW (WW: ${wwIst}/${wwSoll}\xB0C, Hyst: ${wwHysterese}K, RL: ${ruecklauf}/${ruecklaufSoll}\xB0C, Offset: +${dynamicDeltaK}K).`,
                "info"
              );
            }
            await this.activateForcedHeatingBoost("CycleOpt-PreHeat", dynamicDeltaK);
          } else if (this.forcedHeatingBoostActive && this.forcedHeatingReason === "CycleOpt-PreHeat") {
            await this.resetForcedHeatingBoost();
          }
        }
      }
    } catch (err) {
      (0, import_logger.writeLog)(`Error occurred during runOptimizationSchedule loop execution: ${err.message}`, "error");
    }
  }
  /**
   * Fetches, parses, converts types, and populates live data registries over the configured TCP socket.
   * Dispatches calculation and history logging subroutines accordingly.
   *
   * @returns A promise that resolves when the internal update registers conclude.
   */
  async updateData() {
    var _a;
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
      const delayHelper = (ms) => new Promise((resolve) => this.setTimeout(resolve, ms));
      let rawParams = [];
      let rawValues = [];
      let lastReadError = "";
      try {
        rawParams = await (0, import_rawFunctions.readAllRaw)(this, 3003);
        if (rawParams.length > 0) {
          this.currentRawParams = rawParams;
        }
      } catch (err) {
        lastReadError = err instanceof Error ? err.message : String(err);
        this.log.debug(`Raw parameter acquisition response error (Command 3003): ${lastReadError}`);
      }
      await delayHelper(200);
      try {
        rawValues = await (0, import_rawFunctions.readAllRaw)(this, 3004);
      } catch (err) {
        lastReadError = err instanceof Error ? err.message : String(err);
        this.log.debug(`Raw telemetry value acquisition response error (Command 3004): ${lastReadError}`);
      }
      if (rawParams.length === 0 && rawValues.length === 0) {
        throw new Error(
          `No telemetry or parameter data received from heat pump (${lastReadError || "empty response"}).`
        );
      }
      const config = this.config;
      const modbusData = config.modbus_active && ((_a = this.modbusManager) == null ? void 0 : _a.isAvailable) ? await this.modbusManager.readAllRegisters() : null;
      this.errorCount = 0;
      await this.setState("info.connection", { val: true, ack: true });
      await this.setState("info.lastUpdate", { val: (/* @__PURE__ */ new Date()).toISOString(), ack: true });
      const statePromises = [];
      for (const [key, definition] of Object.entries(import_stateMapping.STATE_MAPPING)) {
        if (definition.isVirtual) {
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
              value = rawParams == null ? void 0 : rawParams[parseInt(luxId, 10)];
              if (value !== void 0) {
                if (appliedFactor) {
                  value /= appliedFactor;
                } else if (definition.unit === "\xB0C") {
                  value /= 10;
                }
              }
              break;
            case "raw_value":
              value = rawValues == null ? void 0 : rawValues[parseInt(luxId, 10)];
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
            value = definition.folder.startsWith("Settings") ? rawParams == null ? void 0 : rawParams[idx] : rawValues == null ? void 0 : rawValues[idx];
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
                const oldState = await this.getStateAsync(stateId);
                if (oldState && typeof oldState.val === "number" && value < oldState.val) {
                  return;
                }
                await this.setState(stateId, { val: value, ack: true });
              })()
            );
          } else {
            statePromises.push(this.setState(stateId, { val: value, ack: true }));
          }
        }
      }
      await Promise.all(statePromises);
      await (0, import_virtualStates.calculateTotalThermalEnergy)(this, rawValues);
      await (0, import_virtualStates.calculateTotalEnergy)(this, rawParams);
      const fehlerDp = (0, import_stateMapping.getDpPath)("Fehlerspeicher");
      const oldFehlerState = fehlerDp ? await this.getStateAsync(fehlerDp) : null;
      const oldFehlerVal = oldFehlerState == null ? void 0 : oldFehlerState.val;
      await (0, import_virtualStates.updateErrorHistory)(this, rawValues);
      const newFehlerState = fehlerDp ? await this.getStateAsync(fehlerDp) : null;
      const newFehlerVal = newFehlerState == null ? void 0 : newFehlerState.val;
      await (0, import_notificationManager.checkAndSendErrorNotifications)(this, oldFehlerVal, newFehlerVal);
      const abschaltungDp = (0, import_stateMapping.getDpPath)("Abschaltungen");
      const oldAbschaltungState = abschaltungDp ? await this.getStateAsync(abschaltungDp) : null;
      const oldAbschaltungVal = oldAbschaltungState == null ? void 0 : oldAbschaltungState.val;
      await (0, import_virtualStates.updateOutageHistory)(this, rawValues);
      const newAbschaltungState = abschaltungDp ? await this.getStateAsync(abschaltungDp) : null;
      const newAbschaltungVal = newAbschaltungState == null ? void 0 : newAbschaltungState.val;
      await (0, import_notificationManager.checkAndSendOutageNotifications)(this, oldAbschaltungVal, newAbschaltungVal);
      await (0, import_virtualStates.calculateTemperatureSpread)(this);
      await (0, import_virtualStates.updateStatusStrings)(this, rawValues, rawParams);
      await (0, import_virtualStates.updateCustomStates)(this, rawValues, rawParams);
      await (0, import_virtualStates.updateTimerTables)(this);
      await (0, import_virtualStates.updateSystemInfos)(this, rawValues);
      const bzState = await this.getStateAsync((0, import_stateMapping.getDpPath)("WP_BZ_akt"));
      const currentBzVal = bzState && bzState.val !== null ? String(bzState.val).trim() : "";
      (0, import_logger.writeLog)(`=> Rufe jetzt den COP Manager auf. BZ ist: ${currentBzVal}`, "debug");
      await (0, import_copManager.processCopData)(this, currentBzVal);
      await this.runOptimizationSchedule(rawValues, rawParams);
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
      (0, import_logger.writeLog)(
        `Communication error encountered (${this.errorCount}/${this.MAX_ERRORS}): ${err.message}`,
        "error"
      );
      if (this.errorCount >= this.MAX_ERRORS) {
        await this.setState("info.connection", { val: false, ack: true });
        (0, import_logger.writeLog)("Heat pump controller unreachable. Flagging connection status as disconnected.", "warn");
        (0, import_notificationManager.sendTelegramNotification)(
          this,
          "Heat pump controller unreachable. Flagging connection status as disconnected."
        );
      }
    } finally {
      this.updateRunning = false;
    }
  }
  /**
   * Callback issued by the ioBroker framework during adapter shutdown sequences.
   *
   * @param callback - Termination completion trigger function.
   */
  onUnload(callback) {
    try {
      if (this.pollingInterval) {
        clearInterval(this.pollingInterval);
      }
      if (this.zipTimer) {
        this.clearTimeout(this.zipTimer);
      }
      if (this.zipCountdownInterval) {
        this.clearInterval(this.zipCountdownInterval);
      }
      if (this.updateCronJob) {
        this.updateCronJob.cancel();
      }
      (0, import_backupManager.stopAutoBackup)(this);
      if (this.midnightTimer) {
        this.clearTimeout(this.midnightTimer);
      }
      void this.setState("info.connection", { val: false, ack: true });
      (0, import_logger.writeLog)(
        "Adapter is shutting down. Cleared all active intervals and terminated open socket configurations cleanly.",
        "info"
      );
      callback();
    } catch {
      callback();
    }
  }
  /**
   * Central observer callback executed whenever a subscribed state receives an update.
   *
   * @param id - The explicit full namespaced state identifier path.
   * @param state - The newly applied state context or null context if dropped.
   * @returns A promise that resolves when operations complete.
   */
  async onStateChange(id, state) {
    if (!state) {
      return;
    }
    const config = this.config;
    const isReadOnly = config.operation_mode === "readonly";
    if (!id.startsWith(`${this.namespace}.`)) {
      if (isReadOnly) {
        return;
      }
      (0, import_pvManager.handlePvFeedInChange)(this, id, state);
    }
    if (!isReadOnly) {
      const isMotionSensor = await (0, import_zipManager.checkAndHandleMotionSensor)(this, id, state);
      if (isMotionSensor) {
        return;
      }
    }
    if (!id.startsWith(`${this.namespace}.`)) {
      return;
    }
    if (state.ack) {
      if (!isReadOnly && id.endsWith("WP_BZ_akt")) {
        await (0, import_pvManager.handlePvCycleCheck)(this, Number(state.val));
      }
      return;
    }
    if (id.endsWith("check_firmware") && state.val === true) {
      this.log.info("Manuelle Firmware-Update-Pr\xFCfung durch Benutzer gestartet...");
      void this.setState(id, false, true);
      void (0, import_updateManager.checkFirmwareUpdate)(this);
      return;
    }
    const mappingKey = id.split(".").pop();
    const relativeId = id.replace(`${this.namespace}.`, "");
    if (mappingKey === "Schreibe_Debug_Log") {
      await this.setState(relativeId, { val: state.val, ack: true });
      this.isDebugLogActive = state.val === true;
      (0, import_logger.setCustomDebug)(this.isDebugLogActive);
      (0, import_logger.writeLog)(
        `Extended debugging telemetry logging mode has been ${this.isDebugLogActive ? "enabled" : "disabled"}.`,
        "info"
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
        "warn"
      );
      return;
    }
    if (id.startsWith(`${this.namespace}.Custom.`)) {
      try {
        const obj = await this.getObjectAsync(id);
        if (obj && obj.native && obj.native.source === "parameter") {
          await this.setState(relativeId, { val: state.val, ack: true });
          let valueToWrite = state.val;
          if (obj.native.customType === "boolean") {
            valueToWrite = state.val ? 1 : 0;
          } else if (obj.native.customType === "number" && typeof state.val === "number") {
            const factor = (0, import_objectManager.parseCustomFactor)(obj.native.factor);
            valueToWrite = Math.round(state.val / factor);
          }
          const targetWriteId = parseInt(obj.native.luxId, 10);
          if (!isNaN(targetWriteId)) {
            if (this.isDebugLogActive) {
              (0, import_logger.writeLog)(
                `Transmitting modified custom configuration parameter ${targetWriteId} to hardware layer with payload value ${valueToWrite}`,
                "info"
              );
            }
            await (0, import_rawFunctions.queueWrite)(this, targetWriteId, valueToWrite);
          }
        }
      } catch (err) {
        (0, import_logger.writeLog)(`Failed to compile custom value parameter adjustment payload write: ${err.message}`, "error");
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
        }
        return;
      }
      if (mappingKey === "Zwangsheizen") {
        if (state.val === true) {
          await (0, import_actionHandlers.handleZwangsheizen)(this, id);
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
        this.modbusManager && this.modbusManager.isAvailable && config.modbus_active && definition.modbus && config[definition.modbus.configKey] === true
      );
      if (!definition.luxWriteId || definition.write !== true && !isModbusEnabled) {
        return;
      }
      await this.setState(relativeId, { val: state.val, ack: true });
      let appliedFactor = definition.factor;
      if (mappingKey === "heating_system_circ_pump_voltage_nominal" || mappingKey === "heating_system_circ_pump_voltage_minimal") {
        appliedFactor = config.hup_voltage_factor !== void 0 ? Number(config.hup_voltage_factor) : 100;
      }
      let valueToWrite = state.val;
      if (typeof valueToWrite === "boolean") {
        valueToWrite = valueToWrite ? 1 : 0;
      } else if (definition.isDurationFormat || definition.role === "value.datetime" || definition.role === "value.time") {
        valueToWrite = (0, import_convert.timeStringToSeconds)(state.val);
      } else if (appliedFactor && typeof state.val === "number") {
        valueToWrite = state.val * appliedFactor;
      }
      if (definition.unit === "\xB0C" && typeof state.val === "number" && !appliedFactor) {
        valueToWrite = state.val * 10;
      }
      if (isModbusEnabled && definition.modbus) {
        const isCoil = definition.modbus.type === "coil";
        const register = definition.modbus.register;
        await this.modbusManager.writeRegister(register, Number(valueToWrite), isCoil);
        return;
      }
      if (this.heatingCircuitManager) {
        await this.heatingCircuitManager.handleForeignStateChange(id, state);
      }
      const targetWriteId = parseInt(definition.luxWriteId, 10);
      if (isNaN(targetWriteId) || targetWriteId >= 9990) {
        return;
      }
      await (0, import_rawFunctions.queueWrite)(this, targetWriteId, valueToWrite);
    } catch (err) {
      (0, import_logger.writeLog)(
        `Failed to finalize downstream state change command event pipeline execution loop: ${err.message}`,
        "error"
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
