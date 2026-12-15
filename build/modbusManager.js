"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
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
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
var modbusManager_exports = {};
__export(modbusManager_exports, {
  ModbusManager: () => ModbusManager
});
module.exports = __toCommonJS(modbusManager_exports);
var import_modbus_serial = __toESM(require("modbus-serial"));
var import_decisionLogger = require("./decisionLogger");
var import_logger = require("./logger");
var import_utils = require("./utils");
const INT16_MIN = -32768;
const INT16_MAX = 32767;
const DEFAULT_RECHECK_BACKOFF_MS = 3e4;
const DEFAULT_MAX_RECHECK_BACKOFF_MS = 3e5;
function isModbusConnectionError(err) {
  if (!err) {
    return false;
  }
  const record = err;
  const code = typeof record.code === "string" ? record.code.toUpperCase() : "";
  if (code === "ECONNREFUSED" || code === "ECONNRESET" || code === "EHOSTUNREACH" || code === "ENETUNREACH" || code === "ETIMEDOUT" || code === "EPIPE" || code === "ECONNABORTED") {
    return true;
  }
  const msg = err instanceof Error ? err.message : typeof record.message === "string" ? record.message : typeof err === "string" ? err : "";
  return /timed out|timeout|port not open|client not open|econnrefused|econnreset|ehostunreach|enetunreach|epipe|socket.*closed|connection.*lost|connect/i.test(
    msg
  );
}
class ModbusManager {
  /** Indicates whether the Modbus interface on the heat pump is reachable */
  isAvailable = false;
  /** Erkannte Modbus-Generation ('legacy' = 0..23, 'shi' = 10000+ ab V3.90) */
  protocolVersion = "legacy";
  adapter;
  host;
  port;
  baseRecheckBackoffMs;
  maxRecheckBackoffMs;
  consecutiveCheckFailures = 0;
  nextAvailabilityCheckTs = 0;
  /** Promise-Queue zur Vermeidung gleichzeitiger Socket-Zugriffe auf Port 502 */
  operationQueue = Promise.resolve();
  /**
   * Initializes the Modbus manager with the adapter configuration.
   *
   * @param adapter - The ioBroker adapter instance.
   */
  constructor(adapter) {
    this.adapter = adapter;
    const cfg = adapter.config;
    const rawHost = typeof adapter.config.host === "string" ? adapter.config.host.trim() : "";
    this.host = rawHost || "127.0.0.1";
    const parsedPort = Number(adapter.config.modbus_port);
    this.port = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : 502;
    const rawBaseBackoff = Number(cfg.modbus_recheck_backoff_ms);
    this.baseRecheckBackoffMs = Number.isFinite(rawBaseBackoff) && rawBaseBackoff >= 10 && rawBaseBackoff <= DEFAULT_MAX_RECHECK_BACKOFF_MS ? Math.round(rawBaseBackoff) : DEFAULT_RECHECK_BACKOFF_MS;
    const rawMaxBackoff = Number(cfg.modbus_max_recheck_backoff_ms);
    this.maxRecheckBackoffMs = Number.isFinite(rawMaxBackoff) && rawMaxBackoff >= this.baseRecheckBackoffMs ? Math.round(rawMaxBackoff) : Math.max(this.baseRecheckBackoffMs, DEFAULT_MAX_RECHECK_BACKOFF_MS);
  }
  /**
   * Liefert den frühesten Zeitstempel (Unix-ms) für den nächsten automatischen Verfügbarkeitstest.
   *
   * @returns Zeitstempel in ms (0 = sofort prüfbar).
   */
  getNextAvailabilityCheckTs() {
    return this.nextAvailabilityCheckTs;
  }
  /**
   * Markiert die Modbus-Schnittstelle konsistent als nicht erreichbar und plant den nächsten
   * Verfügbarkeitstest mit begrenztem exponentiellem Backoff ein.
   *
   * @param reason - Fehlerbeschreibung für die Protokollierung.
   * @param logAsWarn - Protokolliert den Übergang auf warn-Level (Standard: true bei Zustandswechsel).
   */
  markUnavailable(reason, logAsWarn) {
    const wasAvailable = this.isAvailable;
    this.isAvailable = false;
    this.consecutiveCheckFailures += 1;
    const exponent = Math.min(this.consecutiveCheckFailures - 1, 5);
    const backoffMs = Math.min(this.maxRecheckBackoffMs, this.baseRecheckBackoffMs * Math.pow(2, exponent));
    this.nextAvailabilityCheckTs = Date.now() + backoffMs;
    const shouldWarn = logAsWarn != null ? logAsWarn : wasAvailable;
    (0, import_logger.writeLog)(
      `[Modbus] Schnittstelle nicht erreichbar (${reason}). N\xE4chster Verf\xFCgbarkeitstest in ${Math.round(backoffMs / 1e3)}s.`,
      shouldWarn ? "warn" : "debug",
      this.adapter
    );
  }
  /**
   * Markiert die Modbus-Schnittstelle nach erfolgreicher Kommunikation wieder als verfügbar
   * und setzt den Backoff-Zähler zurück.
   */
  markAvailable() {
    this.isAvailable = true;
    this.consecutiveCheckFailures = 0;
    this.nextAvailabilityCheckTs = 0;
  }
  /**
   * Reiht eine Modbus-Operation in die serielle Warteschlange ein, um Socket-Kollisionen zu verhindern.
   *
   * @param task - Die auszuführende asynchrone Funktion.
   * @returns Das Ergebnis der ausgeführten Funktion.
   */
  enqueue(task) {
    const next = this.operationQueue.then(task, task);
    this.operationQueue = next.then(
      () => void 0,
      () => void 0
    );
    return next;
  }
  /**
   * Schließt den Modbus-Client sicher und wartet kurz, damit die Hardware den Port freigibt.
   *
   * @param client - Die geöffnete ModbusRTU-Instanz.
   */
  async safeClose(client) {
    const wasOpen = client.isOpen;
    try {
      client.close(() => {
      });
    } catch {
    }
    if (wasOpen) {
      await (0, import_utils.delay)(this.adapter, 50);
    }
  }
  /**
   * Validiert Registeradresse und Schreibwert vor einem Modbus-Schreibvorgang.
   *
   * @param register - Die Ziel-Registeradresse.
   * @param value - Der zu schreibende Wert.
   * @param isCoil - Ob ein Coil (Boolean) oder ein Holding-Register (Int16) geschrieben wird.
   * @returns Validierte Daten für den Transfer.
   */
  validateWriteInput(register, value, isCoil) {
    if (!Number.isInteger(register) || register < 0 || register > 65535) {
      throw new Error(`[Modbus] Invalid register address: ${String(register)}`);
    }
    if (isCoil) {
      if (typeof value === "number" && !Number.isFinite(value)) {
        throw new Error(
          `[Modbus] Refusing to write non-finite coil value (${String(value)}) to coil ${register}`
        );
      }
      const coilVal = value === 1 || Boolean(value);
      return { rounded: coilVal ? 1 : 0, wireValue: coilVal ? 1 : 0, coilVal };
    }
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new Error(`[Modbus] Refusing to write non-finite value (${String(value)}) to register ${register}`);
    }
    const rounded = Math.round(value);
    if (rounded < INT16_MIN || rounded > INT16_MAX) {
      throw new Error(
        `[Modbus] Value ${rounded} for register ${register} exceeds Int16 bounds (${INT16_MIN}..${INT16_MAX})`
      );
    }
    const wireValue = rounded < 0 ? 65536 + rounded : rounded;
    return { rounded, wireValue, coilVal: rounded !== 0 };
  }
  /**
   * Stellt bei aktiviertem Modbus mit begrenztem Backoff sicher, ob die Schnittstelle wieder erreichbar ist.
   *
   * @returns true, wenn Modbus aktuell oder nach erneutem Check verfügbar ist.
   */
  async ensureAvailability() {
    if (!this.adapter.config.modbus_active) {
      return false;
    }
    if (this.isAvailable) {
      return true;
    }
    if (Date.now() < this.nextAvailabilityCheckTs) {
      return false;
    }
    return this.checkAvailability();
  }
  /**
   * Prüft direkt (unabhängig vom Backoff), ob das neue V3.9x SHI (10000+) oder das klassische Modbus (0..23) aktiv ist.
   */
  async checkAvailability() {
    if (!this.adapter.config.modbus_active) {
      return false;
    }
    return this.enqueue(async () => {
      const client = new import_modbus_serial.default();
      try {
        client.setTimeout(2e3);
        await client.connectTCP(this.host, { port: this.port });
        client.setID(1);
        try {
          await client.readHoldingRegisters(1e4, 1);
          const recovered = this.consecutiveCheckFailures > 0;
          this.protocolVersion = "shi";
          this.markAvailable();
          let fwInfo = "";
          try {
            const fwRes = await client.readInputRegisters(10400, 3);
            fwInfo = ` (SHI Firmware V${fwRes.data[0]}.${fwRes.data[1]}.${fwRes.data[2]})`;
          } catch {
          }
          (0, import_logger.writeLog)(
            `[Modbus] ${recovered ? "Verbindung wiederhergestellt" : "Pre-Check erfolgreich"} auf Port ${this.port}! Modernes V3.9x Smart Home Interface (Register 10000+) erkannt${fwInfo}.`,
            "info",
            this.adapter
          );
          return true;
        } catch {
        }
        const legacyProbes = [1, 0, 2, 5, 7, 8, 15, 16, 23];
        for (const reg of legacyProbes) {
          try {
            await client.readHoldingRegisters(reg, 1);
            const recovered = this.consecutiveCheckFailures > 0;
            this.protocolVersion = "legacy";
            this.markAvailable();
            (0, import_logger.writeLog)(
              `[Modbus] ${recovered ? "Verbindung wiederhergestellt" : "Pre-Check erfolgreich"} auf Port ${this.port}! Klassisches Register-Mapping (0..23) erkannt.`,
              "info",
              this.adapter
            );
            return true;
          } catch {
          }
        }
        this.markUnavailable(
          `Port ${this.port} erreichbar, aber weder SHI (10000+) noch klassische Register (0..23) antworten`,
          this.consecutiveCheckFailures === 0
        );
        return false;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.markUnavailable(msg, this.consecutiveCheckFailures === 0);
        return false;
      } finally {
        await this.safeClose(client);
      }
    });
  }
  /**
   * Liest die aktivierten Register passend zur Protokoll-Version ('legacy' oder 'shi') aus
   * und legt sie auf die erwarteten Array-Indizes (holdings[reg] / coils[reg]), damit main.ts nahtlos weiterläuft.
   * Führt bei zuvor ausgefallener Schnittstelle automatisch Backoff-gesteuerte Re-Checks durch und
   * aktualisiert `isAvailable` konsistent bei Verbindungsfehlern.
   */
  async readAllRegisters() {
    if (!this.adapter.config.modbus_active) {
      return null;
    }
    if (!this.isAvailable) {
      const recovered = await this.ensureAvailability();
      if (!recovered) {
        return null;
      }
    }
    return this.enqueue(async () => {
      if (!this.isAvailable) {
        return null;
      }
      const client = new import_modbus_serial.default();
      try {
        client.setTimeout(2500);
        await client.connectTCP(this.host, { port: this.port });
        client.setID(1);
        const config = this.adapter.config;
        const holdings = new Array(24).fill(void 0);
        const coils = new Array(14).fill(void 0);
        let attemptedReads = 0;
        let successfulReads = 0;
        let lastConnectionErr = "";
        const recordReadError = (err) => {
          if (isModbusConnectionError(err)) {
            lastConnectionErr = err instanceof Error ? err.message : String(err);
          }
        };
        if (this.protocolVersion === "shi") {
          if (config.sync_modbus_holding_0 === true) {
            attemptedReads++;
            try {
              const res = await client.readInputRegisters(10108, 1);
              successfulReads++;
              const raw = res.data[0];
              if (raw !== 32767) {
                holdings[0] = raw > 32767 ? raw - 65536 : raw;
              }
            } catch (regErr) {
              recordReadError(regErr);
              if (this.adapter.isDebugLogActive) {
                const msg = regErr instanceof Error ? regErr.message : String(regErr);
                (0, import_logger.writeLog)(`[Modbus SHI] Register 10108 nicht lesbar: ${msg}`, "debug", this.adapter);
              }
            }
          }
          const wantReturnSetpoint = config.sync_modbus_holding_2 === true;
          const wantHeatingOffset = config.sync_modbus_holding_23 === true;
          if (wantReturnSetpoint || wantHeatingOffset) {
            attemptedReads++;
            try {
              const count = wantHeatingOffset ? 3 : 2;
              const res = await client.readHoldingRegisters(1e4, count);
              successfulReads++;
              const mode = res.data[0];
              if (wantReturnSetpoint && mode === 1) {
                const rawSetpoint = res.data[1];
                if (rawSetpoint !== 32767) {
                  holdings[2] = rawSetpoint > 32767 ? rawSetpoint - 65536 : rawSetpoint;
                }
              }
              if (wantHeatingOffset && mode === 2) {
                const rawOffset = res.data[2];
                if (rawOffset !== 32767) {
                  holdings[23] = rawOffset > 32767 ? rawOffset - 65536 : rawOffset;
                }
              }
            } catch (regErr) {
              recordReadError(regErr);
              if (this.adapter.isDebugLogActive) {
                const msg = regErr instanceof Error ? regErr.message : String(regErr);
                (0, import_logger.writeLog)(
                  `[Modbus SHI] Heizungs-Block (10000..10002) nicht lesbar: ${msg}`,
                  "debug",
                  this.adapter
                );
              }
            }
          }
          if (config.sync_modbus_holding_5 === true) {
            attemptedReads++;
            try {
              const res = await client.readHoldingRegisters(10005, 2);
              successfulReads++;
              const mode = res.data[0];
              const raw = res.data[1];
              if (mode !== 0 && raw !== 32767) {
                holdings[5] = raw > 32767 ? raw - 65536 : raw;
              }
            } catch (regErr) {
              recordReadError(regErr);
              if (this.adapter.isDebugLogActive) {
                const msg = regErr instanceof Error ? regErr.message : String(regErr);
                (0, import_logger.writeLog)(`[Modbus SHI] Register 10006 nicht lesbar: ${msg}`, "debug", this.adapter);
              }
            }
          }
          const shiCoilMap = [
            { legacyCoil: 2, shiReg: 10354, fc: "input" },
            // HUPout
            { legacyCoil: 5, shiReg: 10355, fc: "input" },
            // BUPout
            { legacyCoil: 6, shiReg: 10350, fc: "input" },
            // VBOout / BOSUP
            { legacyCoil: 7, shiReg: 10070, fc: "holding" },
            // ZIP (schreibbar über 10070!)
            { legacyCoil: 8, shiReg: 10351, fc: "input" },
            // FP1out
            { legacyCoil: 9, shiReg: 10353, fc: "input" }
            // FP3out
          ];
          for (const item of shiCoilMap) {
            if (config[`sync_modbus_coil_${item.legacyCoil}`] === true) {
              attemptedReads++;
              try {
                const res = item.fc === "input" ? await client.readInputRegisters(item.shiReg, 1) : await client.readHoldingRegisters(item.shiReg, 1);
                successfulReads++;
                const raw = res.data[0];
                if (raw !== 32767) {
                  coils[item.legacyCoil] = raw === 1;
                }
              } catch (coilErr) {
                recordReadError(coilErr);
              }
            }
          }
          if (attemptedReads > 0 && successfulReads === 0 && lastConnectionErr !== "") {
            this.markUnavailable(lastConnectionErr);
            return null;
          }
          this.markAvailable();
          return { holdings, coils };
        }
        const holdingRegs = [0, 1, 2, 5, 7, 8, 15, 16, 23];
        for (const reg of holdingRegs) {
          if (config[`sync_modbus_holding_${reg}`] === true) {
            attemptedReads++;
            try {
              const res = await client.readHoldingRegisters(reg, 1);
              successfulReads++;
              const val = res.data[0];
              holdings[reg] = val > 32767 ? val - 65536 : val;
            } catch (regErr) {
              recordReadError(regErr);
              if (this.adapter.isDebugLogActive) {
                const msg = regErr instanceof Error ? regErr.message : String(regErr);
                (0, import_logger.writeLog)(
                  `[Modbus] Holding ${reg} konnte nicht gelesen werden: ${msg}`,
                  "debug",
                  this.adapter
                );
              }
            }
          }
        }
        const coilRegs = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
        for (const reg of coilRegs) {
          if (config[`sync_modbus_coil_${reg}`] === true) {
            attemptedReads++;
            try {
              const res = await client.readCoils(reg, 1);
              successfulReads++;
              coils[reg] = Boolean(res.data[0]);
            } catch (coilErr) {
              recordReadError(coilErr);
              if (this.adapter.isDebugLogActive) {
                const msg = coilErr instanceof Error ? coilErr.message : String(coilErr);
                (0, import_logger.writeLog)(
                  `[Modbus] Coil ${reg} konnte nicht gelesen werden: ${msg}`,
                  "debug",
                  this.adapter
                );
              }
            }
          }
        }
        if (attemptedReads > 0 && successfulReads === 0 && lastConnectionErr !== "") {
          this.markUnavailable(lastConnectionErr);
          return null;
        }
        this.markAvailable();
        return { holdings, coils };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.markUnavailable(msg);
        return null;
      } finally {
        await this.safeClose(client);
      }
    });
  }
  /**
   * Prüft, ob das angegebene klassische Register im aktuell erkannten Modbus-Protokoll schreibend unterstützt wird.
   *
   * @param register - Die zu prüfende Register- oder Coil-Adresse.
   * @param isCoil - Gibt an, ob es sich um einen Coil (true) oder ein Holding-Register (false) handelt.
   * @returns true, falls das Register im aktuellen Protokoll schreibbar ist.
   */
  supportsWrite(register, isCoil = false) {
    if (!this.isAvailable) {
      return false;
    }
    if (this.protocolVersion === "legacy") {
      return true;
    }
    if (isCoil) {
      return register === 7;
    }
    return register === 2 || register === 5 || register === 23 || register >= 1e4;
  }
  /**
   * Schreibt einen flüchtigen Wert per Modbus TCP.
   * Übersetzt im SHI-Modus (V3.9x) automatisch die klassischen Register-Nummern auf 10000+
   * und setzt das erforderliche SHI-Mode-Register (10000 / 10005).
   * Wirft Fehler explizit weiter und aktualisiert `isAvailable` bei Verbindungsfehlern.
   *
   * @param register - Die klassische Modbus-Register- oder Coil-Adresse (z.B. 2, 5, 23 oder Coil 7).
   * @param value - Der zu schreibende Rohwert (inkl. passendem Skalierungsfaktor, z.B. 235 für 23,5 °C).
   * @param isCoil - Gibt an, ob es sich um einen booleschen Coil (true) oder ein Holding-Register (false) handelt.
   * @returns Ein Promise, das aufgelöst wird, sobald der Schreibvorgang erfolgreich abgeschlossen ist.
   */
  async writeRegister(register, value, isCoil = false) {
    if (!this.isAvailable) {
      const errMsg = `[Modbus] Abbruch: Modbus nicht erreichbar. Kann Register ${register} nicht schreiben.`;
      (0, import_logger.writeLog)(errMsg, "warn", this.adapter);
      throw new Error(errMsg);
    }
    const { rounded, wireValue, coilVal } = this.validateWriteInput(register, value, isCoil);
    if ((0, import_decisionLogger.isSimulationMode)(this.adapter)) {
      const isDe = this.adapter.config.language === "de";
      const targetLabel = `${isCoil ? "Coil" : "Holding"} ${register}`;
      const requestedVal = isCoil ? coilVal : rounded;
      (0, import_logger.writeLog)(
        `[SIMULATION] Modbus write blocked: ${targetLabel} -> ${String(requestedVal)}`,
        "info",
        this.adapter
      );
      await (0, import_decisionLogger.recordDecision)(this.adapter, {
        rule: "Modbus",
        outcome: "simulated",
        channel: "simulation",
        target: targetLabel,
        requestedValue: requestedVal,
        confirmedValue: null,
        summary: isDe ? `W\xFCrde Modbus ${targetLabel} auf ${String(requestedVal)} setzen.` : `Would write Modbus ${targetLabel} to ${String(requestedVal)}.`
      });
      return;
    }
    return this.enqueue(async () => {
      var _a;
      const client = new import_modbus_serial.default();
      try {
        client.setTimeout(3e3);
        await client.connectTCP(this.host, { port: this.port });
        client.setID(1);
        if (this.protocolVersion === "shi") {
          if (isCoil) {
            if (register === 7) {
              const zipVal = coilVal ? 1 : 0;
              await client.writeRegister(10070, zipVal);
              this.markAvailable();
              if (this.adapter.isDebugLogActive) {
                (0, import_logger.writeLog)(
                  `[Modbus SHI] ZIP (Holding 10070) erfolgreich auf ${zipVal} gesetzt.`,
                  "debug",
                  this.adapter
                );
              }
              return;
            }
            const unsupportedCoilMsg = `[Modbus SHI] Coil ${register} wird im V3.9x SHI-Protokoll nicht schreibend unterst\xFCtzt.`;
            (0, import_logger.writeLog)(unsupportedCoilMsg, "warn", this.adapter);
            throw new Error(unsupportedCoilMsg);
          }
          if (register === 2) {
            await client.writeRegister(10065, 0);
            await client.writeRegister(1e4, 1);
            await client.writeRegister(10001, wireValue);
            if (this.adapter.isDebugLogActive) {
              (0, import_logger.writeLog)(
                `[Modbus SHI] R\xFCcklauf-Soll (10001) auf ${rounded} gesetzt (Mode 10000=1).`,
                "debug",
                this.adapter
              );
            }
          } else if (register === 23) {
            await client.writeRegister(10065, 0);
            if (rounded === 0) {
              await client.writeRegister(10002, 0);
              await client.writeRegister(1e4, 0);
            } else {
              await client.writeRegister(1e4, 2);
              await client.writeRegister(10002, wireValue);
            }
            if (this.adapter.isDebugLogActive) {
              (0, import_logger.writeLog)(
                `[Modbus SHI] Parallelverschiebung (10002) auf ${rounded} gesetzt (Mode 10000=${rounded === 0 ? 0 : 2}).`,
                "debug",
                this.adapter
              );
            }
          } else if (register === 5) {
            const config = this.adapter.config;
            const parsedBaseWw = parseFloat(
              String((_a = config.sync_warmwater_target_temperature) != null ? _a : 54).replace(",", ".")
            );
            const baseWwRaw = Number.isFinite(parsedBaseWw) ? Math.round(parsedBaseWw * 10) : NaN;
            if (Number.isFinite(baseWwRaw) && rounded === baseWwRaw) {
              await client.writeRegister(10006, wireValue);
              await client.writeRegister(10005, 0);
              if (this.adapter.isDebugLogActive) {
                (0, import_logger.writeLog)(
                  `[Modbus SHI] WW-Soll (10006) auf Basiswert ${rounded} zur\xFCckgesetzt und SHI-Override beendet (Mode 10005=0).`,
                  "debug",
                  this.adapter
                );
              }
            } else {
              await client.writeRegister(10005, 1);
              await client.writeRegister(10006, wireValue);
              if (this.adapter.isDebugLogActive) {
                (0, import_logger.writeLog)(
                  `[Modbus SHI] WW-Soll (10006) auf ${rounded} gesetzt (Mode 10005=1).`,
                  "debug",
                  this.adapter
                );
              }
            }
          } else if (register >= 1e4) {
            await client.writeRegister(register, wireValue);
          } else {
            const unsupportedRegMsg = `[Modbus SHI] Klassisches Holding-Register ${register} hat kein direktes Gegenst\xFCck im V3.9x SHI-Protokoll.`;
            (0, import_logger.writeLog)(unsupportedRegMsg, "warn", this.adapter);
            throw new Error(unsupportedRegMsg);
          }
          this.markAvailable();
          return;
        }
        if (isCoil) {
          await client.writeCoil(register, coilVal);
          if (this.adapter.isDebugLogActive) {
            (0, import_logger.writeLog)(
              `[Modbus] Coil ${register} erfolgreich auf ${coilVal} gesetzt.`,
              "debug",
              this.adapter
            );
          }
        } else {
          await client.writeRegister(register, wireValue);
          if (this.adapter.isDebugLogActive) {
            (0, import_logger.writeLog)(
              `[Modbus] Holding-Register ${register} erfolgreich auf ${rounded} gesetzt.`,
              "debug",
              this.adapter
            );
          }
        }
        this.markAvailable();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (isModbusConnectionError(err)) {
          this.markUnavailable(msg);
        }
        (0, import_logger.writeLog)(`[Modbus] Schreibfehler auf Register ${register}: ${msg}`, "error", this.adapter);
        throw err instanceof Error ? err : new Error(msg);
      } finally {
        await this.safeClose(client);
      }
    });
  }
  /**
   * Führt einen vollständigen Register-Scan für 'Dump_Raw_To_Log' durch (Legacy + V3.92.3 SHI).
   */
  async runDiagnosticDump() {
    const lines = [];
    const config = this.adapter.config;
    lines.push(
      `Modbus Config Status     : modbus_active=${Boolean(config.modbus_active)} | operation_mode=${config.operation_mode || "unknown"}`
    );
    lines.push(`Modbus Target Endpoint   : ${this.host}:${this.port}`);
    lines.push(`Modbus Runtime Available : ${this.isAvailable} (Protocol: ${this.protocolVersion})`);
    return this.enqueue(async () => {
      const client = new import_modbus_serial.default();
      try {
        client.setTimeout(1500);
        await client.connectTCP(this.host, { port: this.port });
        client.setID(1);
        lines.push(`TCP Socket Connection    : SUCCESS (Port ${this.port} reachable)`);
        const holdingCandidates = [
          0,
          1,
          2,
          5,
          7,
          8,
          15,
          16,
          23,
          1e4,
          10001,
          10002,
          10003,
          10005,
          10006,
          10007,
          10008,
          10010,
          10011,
          10012,
          10020,
          10021,
          10022,
          10040,
          10041,
          10050,
          10051,
          10052,
          10053,
          10060,
          10065,
          10066,
          10067,
          10070,
          10071
        ];
        for (const reg of holdingCandidates) {
          try {
            const res = await client.readHoldingRegisters(reg, 1);
            const raw = res.data[0];
            const signed = raw > 32767 ? raw - 65536 : raw;
            lines.push(`[MODBUS HOLDING ${reg.toString().padStart(5, " ")}] = ${signed} (raw: ${raw})`);
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            lines.push(`[MODBUS HOLDING ${reg.toString().padStart(5, " ")}] = UNSUPPORTED (${msg})`);
          }
        }
        const inputCandidates = [
          1e4,
          10002,
          10003,
          10004,
          10006,
          10100,
          10101,
          10102,
          10103,
          10104,
          10105,
          10106,
          10107,
          10108,
          10109,
          10110,
          10111,
          10120,
          10121,
          10123,
          10124,
          10140,
          10141,
          10201,
          10300,
          10301,
          10350,
          10354,
          10355,
          10356,
          10360,
          10361,
          10400,
          10401,
          10402,
          10500,
          10501,
          10502
        ];
        for (const reg of inputCandidates) {
          try {
            const res = await client.readInputRegisters(reg, 1);
            const raw = res.data[0];
            const signed = raw > 32767 ? raw - 65536 : raw;
            lines.push(`[MODBUS INPUT   ${reg.toString().padStart(5, " ")}] = ${signed} (raw: ${raw})`);
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            lines.push(`[MODBUS INPUT   ${reg.toString().padStart(5, " ")}] = UNSUPPORTED (${msg})`);
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        lines.push(`TCP Socket Connection    : FAILED (${msg})`);
      } finally {
        await this.safeClose(client);
      }
      return lines;
    });
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  ModbusManager
});
//# sourceMappingURL=modbusManager.js.map
