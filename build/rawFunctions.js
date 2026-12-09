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
  queueWrite: () => queueWrite,
  readAllRaw: () => readAllRaw,
  writePumpSafe: () => writePumpSafe,
  writeRawParameter: () => writeRawParameter
});
module.exports = __toCommonJS(rawFunctions_exports);
var net = __toESM(require("node:net"));
var import_decisionLogger = require("./decisionLogger");
var import_logger = require("./logger");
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
  MAX_PARAM_ID: 8999
};
const tcpOperationQueues = /* @__PURE__ */ new WeakMap();
const activeTcpSockets = /* @__PURE__ */ new WeakMap();
function trackTcpSocket(adapter, socket) {
  let set = activeTcpSockets.get(adapter);
  if (!set) {
    set = /* @__PURE__ */ new Set();
    activeTcpSockets.set(adapter, set);
  }
  set.add(socket);
  return () => {
    set == null ? void 0 : set.delete(socket);
  };
}
function abortAllTcpConnections(adapter) {
  const set = activeTcpSockets.get(adapter);
  if (!set) {
    return;
  }
  for (const socket of set) {
    try {
      socket.destroy(new Error("TCP connection aborted due to adapter shutdown."));
    } catch {
    }
  }
  set.clear();
}
function resolveTcpEndpoint(adapter) {
  const rawHost = typeof adapter.config.host === "string" ? adapter.config.host.trim() : "";
  const host = rawHost || "127.0.0.1";
  const parsedPort = Number(adapter.config.port);
  const port = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : CONSTANTS.PORT_TCP;
  return { host, port };
}
function enqueueTcpOperation(adapter, task) {
  var _a;
  const previous = (_a = tcpOperationQueues.get(adapter)) != null ? _a : Promise.resolve();
  const next = previous.then(task, task);
  tcpOperationQueues.set(
    adapter,
    next.then(
      () => void 0,
      () => void 0
    )
  );
  return next;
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
  let fw = adapter.systemFirmware || "";
  if (!fw && typeof adapter.getStateAsync === "function") {
    const fwState = await adapter.getStateAsync("Information.12_SystemInfo.firmware");
    fw = typeof (fwState == null ? void 0 : fwState.val) === "string" ? fwState.val : "";
  }
  if (isBlockedFirmware(fw)) {
    const protectionMsg = `[PROTECTION] Write command to register ${paramId} blocked! Firmware ${fw} has a known manufacturer bug causing hardware crashes. Please update to >= V X.90.1 or downgrade to <= V X.89. | Schreibbefehl blockiert! Firmware ${fw} verursacht Systemabst\xFCrze. Bitte auf >= V X.90.1 updaten oder auf <= V X.89 downgraden.`;
    adapter.log.warn(protectionMsg);
    throw new Error(protectionMsg);
  }
}
function validateWriteArgs(cmd, val) {
  let paramId;
  if (typeof cmd === "number") {
    paramId = cmd;
  } else if (typeof cmd === "string" && /^\d+$/.test(cmd.trim())) {
    paramId = Number(cmd.trim());
  } else {
    throw new Error(`Invalid Luxtronik parameter ID: ${String(cmd)}`);
  }
  if (!Number.isInteger(paramId) || paramId < 0 || paramId > CONSTANTS.MAX_PARAM_ID) {
    throw new Error(`Parameter ID out of valid range (0..${CONSTANTS.MAX_PARAM_ID}): ${paramId}`);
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
  const { paramId, value } = validateWriteArgs(cmd, val);
  if ((0, import_decisionLogger.isSimulationMode)(adapter)) {
    const isDe = adapter.config.language === "de";
    (0, import_logger.writeLog)(`[SIMULATION] TCP/EEPROM write blocked: Register ${paramId} -> ${value}`, "info", adapter);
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
  if (adapter.currentRawParams && adapter.currentRawParams[paramId] === value) {
    if (adapter.isDebugLogActive) {
      (0, import_logger.writeLog)(
        `[Global SafeWrite] Register ${paramId} steht bereits auf ${value}. Netzwerk-Schreibbefehl blockiert!`,
        "debug",
        adapter
      );
    }
    return;
  }
  if (adapter.isDebugLogActive) {
    (0, import_logger.writeLog)(`writePumpSafe: Sende an Luxtronik -> Register ${paramId}, Wert: ${value}`, "debug", adapter);
  }
  await writeRawParameter(adapter, paramId, value);
  if (adapter.currentRawParams) {
    adapter.currentRawParams[paramId] = value;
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
      let timeout;
      const finish = (err, data) => {
        if (finished) {
          return;
        }
        finished = true;
        if (timeout) {
          adapter.clearTimeout(timeout);
          timeout = void 0;
        }
        untrackSocket();
        client.setTimeout(0);
        client.destroy();
        if (err) {
          reject(err);
        } else {
          resolve(data);
        }
      };
      timeout = adapter.setTimeout(() => {
        finish(new Error(`Timeout reading TCP list ${command}.`));
      }, CONSTANTS.TIMEOUT_READ);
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
  const validated = validateWriteArgs(paramId, value);
  if ((0, import_decisionLogger.isSimulationMode)(adapter)) {
    const isDe = adapter.config.language === "de";
    (0, import_logger.writeLog)(
      `[SIMULATION] Raw TCP write blocked: Register ${validated.paramId} -> ${validated.value}`,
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
  await assertWriteAllowedByFirmware(adapter, validated.paramId);
  return enqueueTcpOperation(
    adapter,
    () => new Promise((resolve, reject) => {
      const { host, port } = resolveTcpEndpoint(adapter);
      const client = new net.Socket();
      const untrackSocket = trackTcpSocket(adapter, client);
      let finished = false;
      let timeout;
      const finish = (err) => {
        if (finished) {
          return;
        }
        finished = true;
        if (timeout) {
          adapter.clearTimeout(timeout);
          timeout = void 0;
        }
        untrackSocket();
        client.setTimeout(0);
        client.destroy();
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      };
      timeout = adapter.setTimeout(() => {
        finish(new Error(`Timeout writing TCP parameter ${validated.paramId}.`));
      }, CONSTANTS.TIMEOUT_WRITE);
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
      await (0, import_utils.delay)(adapter, CONSTANTS.DELAY_RECONNECT);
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
    await (0, import_utils.delay)(adapter, CONSTANTS.DELAY_RECONNECT);
    await dumpList(CONSTANTS.CMD_READ_PARAM, "PARAMETERS");
    await dumpList(CONSTANTS.CMD_READ_VALUE, "VALUES");
    await dumpList(CONSTANTS.CMD_READ_VISIBILITY, "VISIBILITIES");
    if (adapter.modbusManager) {
      await (0, import_utils.delay)(adapter, CONSTANTS.DELAY_RECONNECT);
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
  const { paramId, value } = validateWriteArgs(cmd, val);
  if ((0, import_decisionLogger.isSimulationMode)(adapter)) {
    const isDe = adapter.config.language === "de";
    (0, import_logger.writeLog)(`[SIMULATION] Queued TCP write blocked: Register ${paramId} -> ${value}`, "info", adapter);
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
  await assertWriteAllowedByFirmware(adapter, paramId);
  return new Promise((resolve, reject) => {
    adapter.writeQueue.push(async () => {
      try {
        await writePumpSafe(adapter, paramId, value);
        resolve();
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
    void processQueue(adapter);
  });
}
async function processQueue(adapter) {
  if (adapter.isWriting || adapter.writeQueue.length === 0) {
    return;
  }
  adapter.isWriting = true;
  const isOldFirmware = adapter.systemFirmware && (adapter.systemFirmware.startsWith("1.") || adapter.systemFirmware.startsWith("V1."));
  const delayBetweenWrites = isOldFirmware ? 500 : 100;
  try {
    while (adapter.writeQueue.length > 0) {
      const task = adapter.writeQueue.shift();
      if (task) {
        try {
          await task();
          await (0, import_utils.delay)(adapter, delayBetweenWrites);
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
  queueWrite,
  readAllRaw,
  writePumpSafe,
  writeRawParameter
});
//# sourceMappingURL=rawFunctions.js.map
