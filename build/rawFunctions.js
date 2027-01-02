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
var rawFunctions_exports = {};
__export(rawFunctions_exports, {
  abortAllTcpConnections: () => abortAllTcpConnections,
  dumpAllRawToLog: () => dumpAllRawToLog,
  getAllowedNativeWriteIds: () => getAllowedNativeWriteIds,
  getRawParamsCacheMeta: () => getRawParamsCacheMeta,
  invalidateRawParamsCache: () => invalidateRawParamsCache,
  isAllowedNativeWriteParameter: () => isAllowedNativeWriteParameter,
  isModbusOnlyNoEepromMode: () => isModbusOnlyNoEepromMode,
  markRawParamsSnapshot: () => markRawParamsSnapshot,
  queueWrite: () => queueWrite,
  readAllRaw: () => readAllRaw,
  resetTcpShutdownState: () => resetTcpShutdownState,
  writePumpSafe: () => writePumpSafe,
  writeRawParameter: () => writeRawParameter
});
module.exports = __toCommonJS(rawFunctions_exports);
var net = __toESM(require("node:net"));
var import_decisionLogger = require("./decisionLogger");
var import_logger = require("./logger");
var import_objectManager = require("./objectManager");
var import_stateMapping = require("./stateMapping");
var import_utils = require("./utils");
const CONSTANTS = {
  CMD_WRITE: 3002,
  CMD_READ_PARAM: 3003,
  CMD_READ_VALUE: 3004,
  CMD_READ_VISIBILITY: 3005,
  PORT_TCP: 8889,
  TIMEOUT_READ: 8e3,
  TIMEOUT_WRITE: 5e3,
  DELAY_RECONNECT: 1e3,
  INT32_MIN: -2147483648,
  INT32_MAX: 2147483647,
  /** Blockt Platzhalter-IDs >= 9000 (z. B. 9991..9999) vor nativen TCP-Schreibzugriffen */
  MAX_PARAM_ID: 8999,
  /** Standard-Höchstalter für Read-Before-Write aus dem Rohparameter-Cache (5 Minuten) */
  DEFAULT_RAW_CACHE_MAX_AGE_MS: 5 * 60 * 1e3
};
const FORBIDDEN_NATIVE_PARAM_IDS = /* @__PURE__ */ new Set([3e3, 3001, 3002, 3003, 3004, 3005]);
const ALLOWED_STATIC_NATIVE_WRITE_IDS = (() => {
  const allowed = /* @__PURE__ */ new Set();
  for (const key of Object.keys(import_stateMapping.STATE_MAPPING)) {
    const contract = (0, import_stateMapping.resolveWriteChannelContract)(key);
    if (contract.kind === "native_only" || contract.kind === "native_and_modbus") {
      if (Number.isInteger(contract.luxWriteId) && contract.luxWriteId >= 0 && contract.luxWriteId <= CONSTANTS.MAX_PARAM_ID && !FORBIDDEN_NATIVE_PARAM_IDS.has(contract.luxWriteId)) {
        allowed.add(contract.luxWriteId);
      }
    }
  }
  return allowed;
})();
const tcpOperationQueues = /* @__PURE__ */ new WeakMap();
const activeTcpSockets = /* @__PURE__ */ new WeakMap();
const pendingWriteRejectors = /* @__PURE__ */ new WeakMap();
const shuttingDownAdapters = /* @__PURE__ */ new WeakSet();
const rawParamCacheMetaByAdapter = /* @__PURE__ */ new WeakMap();
const unknownFirmwareWarnedAdapters = /* @__PURE__ */ new WeakSet();
function trackTcpSocket(adapter, socket) {
  let set = activeTcpSockets.get(adapter);
  if (!set) {
    set = /* @__PURE__ */ new Set();
    activeTcpSockets.set(adapter, set);
  }
  set.add(socket);
  return () => {
    set?.delete(socket);
  };
}
function trackPendingWrite(adapter, rejectFn) {
  let set = pendingWriteRejectors.get(adapter);
  if (!set) {
    set = /* @__PURE__ */ new Set();
    pendingWriteRejectors.set(adapter, set);
  }
  set.add(rejectFn);
  return () => {
    set?.delete(rejectFn);
  };
}
function armSocketDeadline(adapter, socket, timeoutMs, onTimeout) {
  const abortSignalWithTimeout = AbortSignal;
  let adapterTimer;
  let fallbackTimeoutSignal = null;
  let onFallbackTimeout = null;
  const onSocketTimeout = () => {
    onTimeout();
  };
  socket.setTimeout(timeoutMs, onSocketTimeout);
  try {
    if (typeof adapter.setTimeout === "function") {
      adapterTimer = adapter.setTimeout(onTimeout, timeoutMs);
    }
  } catch {
    adapterTimer = void 0;
  }
  if (adapterTimer === void 0 && typeof abortSignalWithTimeout.timeout === "function") {
    fallbackTimeoutSignal = abortSignalWithTimeout.timeout(timeoutMs);
    onFallbackTimeout = onTimeout;
    fallbackTimeoutSignal.addEventListener("abort", onFallbackTimeout, { once: true });
  }
  return () => {
    socket.removeListener("timeout", onSocketTimeout);
    socket.setTimeout(0);
    if (adapterTimer !== void 0) {
      try {
        adapter.clearTimeout(adapterTimer);
      } catch {
      }
      adapterTimer = void 0;
    }
    if (fallbackTimeoutSignal !== null && onFallbackTimeout !== null) {
      fallbackTimeoutSignal.removeEventListener("abort", onFallbackTimeout);
      fallbackTimeoutSignal = null;
      onFallbackTimeout = null;
    }
  };
}
function abortAllTcpConnections(adapter) {
  shuttingDownAdapters.add(adapter);
  const sockets = activeTcpSockets.get(adapter);
  if (sockets) {
    for (const socket of sockets) {
      try {
        socket.destroy(new Error("TCP connection aborted due to adapter shutdown."));
      } catch {
      }
    }
    sockets.clear();
  }
  if (Array.isArray(adapter.writeQueue)) {
    adapter.writeQueue.length = 0;
  }
  const rejectors = pendingWriteRejectors.get(adapter);
  if (rejectors && rejectors.size > 0) {
    const abortErr = new Error("TCP write aborted due to adapter shutdown.");
    const snapshot = Array.from(rejectors);
    rejectors.clear();
    for (const rejectFn of snapshot) {
      try {
        rejectFn(abortErr);
      } catch {
      }
    }
  }
}
function resetTcpShutdownState(adapter) {
  shuttingDownAdapters.delete(adapter);
  unknownFirmwareWarnedAdapters.delete(adapter);
}
function resolveTcpEndpoint(adapter) {
  const rawHost = typeof adapter.config.host === "string" ? adapter.config.host.trim() : "";
  const host = rawHost || "127.0.0.1";
  const parsedPort = Number(adapter.config.port);
  const port = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : CONSTANTS.PORT_TCP;
  return { host, port };
}
function enqueueTcpOperation(adapter, task) {
  if (shuttingDownAdapters.has(adapter)) {
    return Promise.reject(new Error("TCP operation aborted: adapter is shutting down."));
  }
  const previous = tcpOperationQueues.get(adapter) ?? Promise.resolve();
  const guardedTask = () => {
    if (shuttingDownAdapters.has(adapter)) {
      return Promise.reject(new Error("TCP operation aborted: adapter is shutting down."));
    }
    return task();
  };
  const next = previous.then(guardedTask, guardedTask);
  tcpOperationQueues.set(
    adapter,
    next.then(
      () => void 0,
      () => void 0
    )
  );
  return next;
}
function getRawCacheMaxAgeMs(adapter) {
  const rawSec = Number(adapter.config.raw_cache_max_age_sec);
  if (Number.isFinite(rawSec) && rawSec >= 10 && rawSec <= 3600) {
    return Math.round(rawSec * 1e3);
  }
  return CONSTANTS.DEFAULT_RAW_CACHE_MAX_AGE_MS;
}
function markRawParamsSnapshot(adapter, params, source = "tcp", capturedAt = Date.now()) {
  adapter.currentRawParams = params;
  rawParamCacheMetaByAdapter.set(adapter, {
    capturedAt,
    source,
    length: params.length
  });
}
function getRawParamsCacheMeta(adapter, nowMs = Date.now()) {
  const meta = rawParamCacheMetaByAdapter.get(adapter);
  if (!meta || !adapter.currentRawParams) {
    return null;
  }
  const ageMs = Math.max(0, nowMs - meta.capturedAt);
  const maxAgeMs = getRawCacheMaxAgeMs(adapter);
  return {
    capturedAt: meta.capturedAt,
    ageMs,
    fresh: ageMs <= maxAgeMs,
    source: meta.source,
    length: adapter.currentRawParams.length
  };
}
function invalidateRawParamsCache(adapter) {
  rawParamCacheMetaByAdapter.delete(adapter);
}
function isModbusOnlyNoEepromMode(adapter) {
  const cfg = adapter.config;
  if (cfg.modbus_no_eeprom_writes !== true) {
    return false;
  }
  if (cfg.operation_mode === "modbus") {
    return cfg.modbus_active !== false;
  }
  return cfg.operation_mode === void 0 && cfg.modbus_active === true;
}
async function assertNativeEepromWriteAllowed(adapter, paramId, value) {
  if (!isModbusOnlyNoEepromMode(adapter)) {
    return;
  }
  const isDe = adapter.config.language === "de";
  const msg = `[MODBUS-ONLY] Native TCP/EEPROM write to P${paramId} (value=${value}) blocked: option 'modbus_no_eeprom_writes' is enabled (no EEPROM writes allowed).`;
  (0, import_logger.writeLog)(msg, "warn", adapter);
  await (0, import_decisionLogger.recordDecision)(adapter, {
    rule: "TCP",
    outcome: "blocked",
    channel: "none",
    target: `P${paramId}`,
    requestedValue: value,
    confirmedValue: null,
    summary: isDe ? `Nativer TCP-/EEPROM-Schreibbefehl auf P${paramId} (${value}) blockiert: Option \u201ENur Modbus (ohne EEPROM-Eingriff)\u201C ist aktiv.` : `Native TCP/EEPROM write to P${paramId} (${value}) blocked: option 'modbus_no_eeprom_writes' is enabled.`
  });
  throw new Error(msg);
}
function getAllowedNativeWriteIds() {
  return ALLOWED_STATIC_NATIVE_WRITE_IDS;
}
function isAllowedNativeWriteParameter(adapter, paramId) {
  if (!Number.isInteger(paramId) || paramId < 0 || paramId > CONSTANTS.MAX_PARAM_ID || FORBIDDEN_NATIVE_PARAM_IDS.has(paramId)) {
    return false;
  }
  if (ALLOWED_STATIC_NATIVE_WRITE_IDS.has(paramId)) {
    return true;
  }
  const customStates = (0, import_objectManager.getValidatedCustomStates)(adapter.config.custom_states);
  return customStates.some((entry) => entry.config.source === "parameter" && entry.luxId === paramId);
}
function isBlockedFirmware(fw) {
  const match = fw.match(/(?:^|[^\d])([12])\.90(?:\.(\d+))?(?:[^\d]|$)/);
  if (!match) {
    return false;
  }
  const patch = match[2] !== void 0 ? parseInt(match[2], 10) : 0;
  return patch === 0;
}
async function assertWriteAllowedByFirmware(adapter, paramId) {
  let fw = typeof adapter.systemFirmware === "string" ? adapter.systemFirmware.trim() : "";
  if ((!fw || fw.toLowerCase() === "unknown") && typeof adapter.getStateAsync === "function") {
    const fwState = await adapter.getStateAsync("Information.12_SystemInfo.firmware");
    fw = typeof fwState?.val === "string" ? fwState.val.trim() : "";
  }
  if (!fw || fw.toLowerCase() === "unknown") {
    if (adapter.config.strict_firmware_check === true) {
      const unknownMsg = `[PROTECTION] Native TCP write to P${paramId} blocked: firmware version is unknown and strict_firmware_check is enabled.`;
      (0, import_logger.writeLog)(unknownMsg, "warn", adapter);
      throw new Error(unknownMsg);
    }
    if (!unknownFirmwareWarnedAdapters.has(adapter)) {
      unknownFirmwareWarnedAdapters.add(adapter);
      (0, import_logger.writeLog)(
        `[PROTECTION] Firmware version is currently unknown while writing native parameter P${paramId}; cannot verify absence of V1.90.0/V2.90.0 controller bug.`,
        "warn",
        adapter
      );
    }
    return;
  }
  if (isBlockedFirmware(fw)) {
    const protectionMsg = `[PROTECTION] Write command to register ${paramId} blocked! Firmware ${fw} has a known manufacturer bug causing hardware crashes. Please update to >= V X.90.1 or downgrade to <= V X.89. | Schreibbefehl blockiert! Firmware ${fw} verursacht Systemabst\xFCrze. Bitte auf >= V X.90.1 updaten oder auf <= V X.89 downgraden.`;
    adapter.log.warn(protectionMsg);
    throw new Error(protectionMsg);
  }
}
function validateWriteArgs(adapter, cmd, val) {
  let paramId;
  if (typeof cmd === "number") {
    paramId = cmd;
  } else if (typeof cmd === "string") {
    const trimmedCmd = cmd.trim();
    if (/^\d+$/.test(trimmedCmd)) {
      paramId = Number(trimmedCmd);
    } else if ((0, import_stateMapping.isKnownStateKey)(trimmedCmd)) {
      const contract = (0, import_stateMapping.resolveWriteChannelContract)(trimmedCmd);
      if (contract.kind === "native_only" || contract.kind === "native_and_modbus") {
        paramId = contract.luxWriteId;
      } else {
        throw new Error(
          `[PROTECTION] Refusing native TCP write for state '${trimmedCmd}' (write contract: ${contract.kind}).`
        );
      }
    } else {
      throw new Error(`Invalid Luxtronik parameter ID: ${String(cmd)}`);
    }
  } else {
    throw new Error(`Invalid Luxtronik parameter ID: ${String(cmd)}`);
  }
  if (!Number.isInteger(paramId) || paramId < 0 || paramId > CONSTANTS.MAX_PARAM_ID) {
    throw new Error(`Parameter ID out of valid range (0..${CONSTANTS.MAX_PARAM_ID}): ${paramId}`);
  }
  if (!isAllowedNativeWriteParameter(adapter, paramId)) {
    throw new Error(
      `[PROTECTION] Native TCP write to parameter ${paramId} rejected: ID is not an explicitly permitted writable native parameter (or is Modbus-only/reserved).`
    );
  }
  let numericValue;
  if (typeof val === "boolean") {
    numericValue = val ? 1 : 0;
  } else if (typeof val === "number") {
    if (!Number.isFinite(val)) {
      throw new Error(`Refusing to write non-finite numeric value (${String(val)}) to parameter ${paramId}`);
    }
    numericValue = Math.round(val);
  } else if (typeof val === "string") {
    const trimmed = val.trim();
    if (trimmed === "") {
      throw new Error(`Refusing to write empty string to parameter ${paramId}`);
    }
    if (!/^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(trimmed)) {
      throw new Error(`Refusing to write non-numeric string ("${val}") to parameter ${paramId}`);
    }
    const parsed = Number(trimmed.replace(",", "."));
    if (!Number.isFinite(parsed)) {
      throw new Error(`Refusing to write non-numeric string ("${val}") to parameter ${paramId}`);
    }
    numericValue = Math.round(parsed);
  } else {
    throw new Error(`Refusing to write unsupported value type (${typeof val}) to parameter ${paramId}`);
  }
  if (!Number.isInteger(numericValue) || numericValue < CONSTANTS.INT32_MIN || numericValue > CONSTANTS.INT32_MAX) {
    throw new Error(`Value ${numericValue} for parameter ${paramId} exceeds Int32 bounds`);
  }
  return { paramId, value: numericValue };
}
async function writePumpSafe(adapter, cmd, val) {
  if (shuttingDownAdapters.has(adapter)) {
    throw new Error("TCP write aborted: adapter is shutting down.");
  }
  const { paramId, value } = validateWriteArgs(adapter, cmd, val);
  if ((0, import_decisionLogger.isSimulationMode)(adapter)) {
    const isDe = adapter.config.language === "de";
    (0, import_logger.writeLog)(`[SIMULATION] Native TCP write blocked: Parameter P${paramId} -> ${value}`, "info", adapter);
    await (0, import_decisionLogger.recordDecision)(adapter, {
      rule: "TCP",
      outcome: "simulated",
      channel: "simulation",
      target: `P${paramId}`,
      requestedValue: value,
      confirmedValue: null,
      summary: isDe ? `W\xFCrde Luxtronik-Parameter P${paramId} auf ${value} setzen (Simulation).` : `Would write Luxtronik parameter P${paramId} to ${value} (simulation).`
    });
    return;
  }
  await assertNativeEepromWriteAllowed(adapter, paramId, value);
  const cacheMeta = getRawParamsCacheMeta(adapter);
  if (adapter.currentRawParams && adapter.currentRawParams[paramId] === value) {
    if (cacheMeta && cacheMeta.fresh) {
      if (adapter.isDebugLogActive) {
        (0, import_logger.writeLog)(
          `[Global SafeWrite] Parameter P${paramId} matches fresh cache (${value}, age ${Math.round(cacheMeta.ageMs / 1e3)}s, source=${cacheMeta.source}). Native TCP write skipped.`,
          "debug",
          adapter
        );
      }
      return;
    }
    if (adapter.isDebugLogActive) {
      const ageInfo = cacheMeta ? `${Math.round(cacheMeta.ageMs / 1e3)}s old` : "unverified/missing timestamp";
      (0, import_logger.writeLog)(
        `[Global SafeWrite] Cached value for P${paramId} equals ${value}, but cache is stale (${ageInfo}). Proceeding with native TCP write.`,
        "debug",
        adapter
      );
    }
  }
  if (adapter.isDebugLogActive) {
    (0, import_logger.writeLog)(`writePumpSafe: Sending native TCP write -> Parameter P${paramId}, value: ${value}`, "debug", adapter);
  }
  await writeRawParameter(adapter, paramId, value);
  if (adapter.currentRawParams) {
    adapter.currentRawParams[paramId] = value;
    if (!rawParamCacheMetaByAdapter.has(adapter)) {
      rawParamCacheMetaByAdapter.set(adapter, {
        capturedAt: Date.now(),
        source: "write_echo",
        length: adapter.currentRawParams.length
      });
    }
  }
  if (typeof adapter.writeCyclesToday === "number") {
    adapter.writeCyclesToday++;
    adapter.writeCyclesTotal++;
    const dpToday = (0, import_stateMapping.getDpPath)("write_cycles_today");
    const dpTotal = (0, import_stateMapping.getDpPath)("write_cycles_total");
    if (dpToday) {
      void Promise.resolve(adapter.setState(dpToday, { val: adapter.writeCyclesToday, ack: true })).catch(
        () => void 0
      );
    }
    if (dpTotal) {
      void Promise.resolve(adapter.setState(dpTotal, { val: adapter.writeCyclesTotal, ack: true })).catch(
        () => void 0
      );
    }
  }
}
function createCommandBuffer(...values) {
  const buffer = Buffer.alloc(values.length * 4);
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (!Number.isInteger(v) || v < CONSTANTS.INT32_MIN || v > CONSTANTS.INT32_MAX) {
      throw new Error(`Cannot serialize invalid Int32 command value at index ${i}: ${String(v)}`);
    }
    buffer.writeInt32BE(v, i * 4);
  }
  return buffer;
}
function parseRawResponse(responseData, command) {
  const headerSize = command === CONSTANTS.CMD_READ_VALUE ? 12 : 8;
  const lengthOffset = command === CONSTANTS.CMD_READ_VALUE ? 8 : 4;
  if (responseData.length < headerSize) {
    return null;
  }
  const responseCommand = responseData.readInt32BE(0);
  if (responseCommand !== command) {
    throw new Error(`Unexpected response. Expected: ${command}, received: ${responseCommand}`);
  }
  const totalItems = responseData.readInt32BE(lengthOffset);
  if (totalItems < 0 || totalItems > 1e4) {
    throw new Error(`Invalid element count (${totalItems}) in response ${command}`);
  }
  const isVisibility = command === CONSTANTS.CMD_READ_VISIBILITY;
  const bytesPerItem = isVisibility ? 1 : 4;
  const totalRequiredLength = headerSize + totalItems * bytesPerItem;
  if (responseData.length < totalRequiredLength) {
    return null;
  }
  const allValues = new Array(totalItems);
  for (let i = 0; i < totalItems; i++) {
    if (isVisibility) {
      allValues[i] = responseData.readInt8(headerSize + i);
    } else {
      allValues[i] = responseData.readInt32BE(headerSize + i * 4);
    }
  }
  return allValues;
}
function readAllRaw(adapter, command) {
  return enqueueTcpOperation(
    adapter,
    () => new Promise((resolve, reject) => {
      const { host, port } = resolveTcpEndpoint(adapter);
      const client = new net.Socket();
      const untrackSocket = trackTcpSocket(adapter, client);
      let finished = false;
      let disarmDeadline = null;
      const finish = (err, data) => {
        if (finished) {
          return;
        }
        finished = true;
        if (disarmDeadline) {
          disarmDeadline();
          disarmDeadline = null;
        }
        untrackSocket();
        client.destroy();
        if (err) {
          reject(err);
        } else {
          const result = data;
          if (command === CONSTANTS.CMD_READ_PARAM) {
            markRawParamsSnapshot(adapter, result, "tcp", Date.now());
          }
          resolve(result);
        }
      };
      disarmDeadline = armSocketDeadline(adapter, client, CONSTANTS.TIMEOUT_READ, () => {
        finish(new Error(`Timeout reading TCP list ${command}.`));
      });
      const chunks = [];
      let totalLength = 0;
      client.connect(port, host, () => {
        try {
          client.write(createCommandBuffer(command, 0));
        } catch (err) {
          finish(err instanceof Error ? err : new Error(String(err)));
        }
      });
      client.on("data", (chunk) => {
        chunks.push(chunk);
        totalLength += chunk.length;
        try {
          const values = parseRawResponse(Buffer.concat(chunks, totalLength), command);
          if (values !== null) {
            finish(void 0, values);
          }
        } catch (err) {
          finish(err instanceof Error ? err : new Error(String(err)));
        }
      });
      client.on("error", (err) => finish(err));
      client.on(
        "close",
        () => finish(new Error("TCP connection closed unexpectedly before response completed."))
      );
    })
  );
}
async function writeRawParameter(adapter, paramId, value) {
  if (shuttingDownAdapters.has(adapter)) {
    throw new Error("TCP write aborted: adapter is shutting down.");
  }
  const validated = validateWriteArgs(adapter, paramId, value);
  if ((0, import_decisionLogger.isSimulationMode)(adapter)) {
    const isDe = adapter.config.language === "de";
    (0, import_logger.writeLog)(
      `[SIMULATION] Raw native TCP write blocked: Parameter P${validated.paramId} -> ${validated.value}`,
      "info",
      adapter
    );
    await (0, import_decisionLogger.recordDecision)(adapter, {
      rule: "TCP",
      outcome: "simulated",
      channel: "simulation",
      target: `P${validated.paramId}`,
      requestedValue: validated.value,
      confirmedValue: null,
      summary: isDe ? `W\xFCrde Luxtronik-Rohparameter P${validated.paramId} auf ${validated.value} setzen (Simulation).` : `Would write raw TCP parameter P${validated.paramId} to ${validated.value} (simulation).`
    });
    return;
  }
  await assertNativeEepromWriteAllowed(adapter, validated.paramId, validated.value);
  await assertWriteAllowedByFirmware(adapter, validated.paramId);
  return enqueueTcpOperation(
    adapter,
    () => new Promise((resolve, reject) => {
      const { host, port } = resolveTcpEndpoint(adapter);
      const client = new net.Socket();
      const untrackSocket = trackTcpSocket(adapter, client);
      let finished = false;
      let disarmDeadline = null;
      const finish = (err) => {
        if (finished) {
          return;
        }
        finished = true;
        if (disarmDeadline) {
          disarmDeadline();
          disarmDeadline = null;
        }
        untrackSocket();
        client.destroy();
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      };
      disarmDeadline = armSocketDeadline(adapter, client, CONSTANTS.TIMEOUT_WRITE, () => {
        finish(new Error(`Timeout writing TCP parameter ${validated.paramId}.`));
      });
      const chunks = [];
      let totalLength = 0;
      client.connect(port, host, () => {
        try {
          client.write(createCommandBuffer(CONSTANTS.CMD_WRITE, validated.paramId, validated.value));
        } catch (err) {
          finish(err instanceof Error ? err : new Error(String(err)));
        }
      });
      client.on("data", (chunk) => {
        chunks.push(chunk);
        totalLength += chunk.length;
        if (totalLength >= 4) {
          const response = Buffer.concat(chunks, totalLength);
          const responseCommand = response.readInt32BE(0);
          if (responseCommand === CONSTANTS.CMD_WRITE) {
            finish();
          } else {
            finish(
              new Error(
                `Unexpected TCP write response for parameter ${validated.paramId}. Expected: ${CONSTANTS.CMD_WRITE}, received: ${responseCommand}`
              )
            );
          }
        }
      });
      client.on("error", (err) => finish(err));
      client.on(
        "close",
        () => finish(new Error("TCP connection closed unexpectedly before response completed."))
      );
    })
  );
}
async function dumpAllRawToLog(adapter) {
  try {
    const dumpList = async (command, title) => {
      if (shuttingDownAdapters.has(adapter)) {
        return;
      }
      const pauseResult = await (0, import_utils.delayWithStatus)(adapter, CONSTANTS.DELAY_RECONNECT);
      if (!pauseResult.completed || shuttingDownAdapters.has(adapter)) {
        return;
      }
      (0, import_logger.writeLog)("=======================================================", "info", adapter);
      (0, import_logger.writeLog)(`START COMPACT RAW DUMP: LIST ${command} (${title}) via TCP`, "info", adapter);
      (0, import_logger.writeLog)("=======================================================", "info", adapter);
      try {
        const data = await readAllRaw(adapter, command);
        for (let i = 0; i < data.length; i++) {
          (0, import_logger.writeLog)(`[RAW ${command}] Index ${i.toString().padStart(3, " ")} = ${data[i]}`, "info", adapter);
        }
        (0, import_logger.writeLog)(`--- END OF LIST ${command} (Total ${data.length} indices logged) ---`, "info", adapter);
      } catch (listErr) {
        const msg = listErr instanceof Error ? listErr.message : String(listErr);
        (0, import_logger.writeLog)(`--- LIST ${command} FAILED: ${msg} ---`, "warn", adapter);
      }
      (0, import_logger.writeLog)("=======================================================", "info", adapter);
    };
    const initialPause = await (0, import_utils.delayWithStatus)(adapter, CONSTANTS.DELAY_RECONNECT);
    if (!initialPause.completed || shuttingDownAdapters.has(adapter)) {
      return;
    }
    await dumpList(CONSTANTS.CMD_READ_PARAM, "PARAMETERS");
    await dumpList(CONSTANTS.CMD_READ_VALUE, "VALUES");
    await dumpList(CONSTANTS.CMD_READ_VISIBILITY, "VISIBILITIES");
    if (adapter.modbusManager && !shuttingDownAdapters.has(adapter)) {
      const modbusPause = await (0, import_utils.delayWithStatus)(adapter, CONSTANTS.DELAY_RECONNECT);
      if (!modbusPause.completed || shuttingDownAdapters.has(adapter)) {
        return;
      }
      (0, import_logger.writeLog)("=======================================================", "info", adapter);
      (0, import_logger.writeLog)("START MODBUS TCP DIAGNOSTIC DUMP (PORT 502)", "info", adapter);
      (0, import_logger.writeLog)("=======================================================", "info", adapter);
      const modbusLines = await adapter.modbusManager.runDiagnosticDump();
      for (const line of modbusLines) {
        (0, import_logger.writeLog)(line, "info", adapter);
      }
      (0, import_logger.writeLog)("--- END OF MODBUS DIAGNOSTIC DUMP ---", "info", adapter);
      (0, import_logger.writeLog)("=======================================================", "info", adapter);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (0, import_logger.writeLog)(`Error executing raw dump: ${msg}`, "error", adapter);
  }
}
async function queueWrite(adapter, cmd, val) {
  if (shuttingDownAdapters.has(adapter)) {
    throw new Error("TCP write aborted: adapter is shutting down.");
  }
  const { paramId, value } = validateWriteArgs(adapter, cmd, val);
  if ((0, import_decisionLogger.isSimulationMode)(adapter)) {
    const isDe = adapter.config.language === "de";
    (0, import_logger.writeLog)(`[SIMULATION] Queued native TCP write blocked: Parameter P${paramId} -> ${value}`, "info", adapter);
    await (0, import_decisionLogger.recordDecision)(adapter, {
      rule: "TCP",
      outcome: "simulated",
      channel: "simulation",
      target: `P${paramId}`,
      requestedValue: value,
      confirmedValue: null,
      summary: isDe ? `W\xFCrde Luxtronik-Parameter P${paramId} auf ${value} schreiben (Simulation).` : `Would write Luxtronik parameter P${paramId} to ${value} (simulation).`
    });
    return;
  }
  await assertNativeEepromWriteAllowed(adapter, paramId, value);
  await assertWriteAllowedByFirmware(adapter, paramId);
  return new Promise((resolve, reject) => {
    if (shuttingDownAdapters.has(adapter)) {
      reject(new Error("TCP write aborted: adapter is shutting down."));
      return;
    }
    let settled = false;
    let untrackPending = null;
    const safeResolve = () => {
      if (settled) {
        return;
      }
      settled = true;
      untrackPending?.();
      resolve();
    };
    const safeReject = (err) => {
      if (settled) {
        return;
      }
      settled = true;
      untrackPending?.();
      reject(err);
    };
    untrackPending = trackPendingWrite(adapter, safeReject);
    adapter.writeQueue.push(async () => {
      if (shuttingDownAdapters.has(adapter)) {
        safeReject(new Error("TCP write aborted due to adapter shutdown."));
        return;
      }
      try {
        await writePumpSafe(adapter, paramId, value);
        safeResolve();
      } catch (err) {
        safeReject(err instanceof Error ? err : new Error(String(err)));
      }
    });
    void processQueue(adapter);
  });
}
async function processQueue(adapter) {
  if (adapter.isWriting || adapter.writeQueue.length === 0 || shuttingDownAdapters.has(adapter)) {
    return;
  }
  adapter.isWriting = true;
  const isOldFirmware = adapter.systemFirmware && (adapter.systemFirmware.startsWith("1.") || adapter.systemFirmware.startsWith("V1."));
  const delayBetweenWrites = isOldFirmware ? 500 : 100;
  try {
    while (adapter.writeQueue.length > 0 && !shuttingDownAdapters.has(adapter)) {
      const task = adapter.writeQueue.shift();
      if (task) {
        try {
          await task();
          if (adapter.writeQueue.length > 0 && !shuttingDownAdapters.has(adapter)) {
            await (0, import_utils.delayWithStatus)(adapter, delayBetweenWrites);
          }
        } catch (taskError) {
          const msg = taskError instanceof Error ? taskError.message : String(taskError);
          (0, import_logger.writeLog)(`Error processing specific serial write task sequence in queue: ${msg}`, "error", adapter);
        }
      }
    }
  } finally {
    adapter.isWriting = false;
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  abortAllTcpConnections,
  dumpAllRawToLog,
  getAllowedNativeWriteIds,
  getRawParamsCacheMeta,
  invalidateRawParamsCache,
  isAllowedNativeWriteParameter,
  isModbusOnlyNoEepromMode,
  markRawParamsSnapshot,
  queueWrite,
  readAllRaw,
  resetTcpShutdownState,
  writePumpSafe,
  writeRawParameter
});
//# sourceMappingURL=rawFunctions.js.map
