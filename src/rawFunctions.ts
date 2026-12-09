import * as net from 'node:net';
import { isSimulationMode, recordDecision } from './decisionLogger';
import { writeLog } from './logger';
import { getDpPath } from './stateMapping';
import type { LuxtronikAdapter } from './types';
import { delay } from './utils';

// =========================================================
// KONSTANTEN
// =========================================================

const CONSTANTS = {
	CMD_WRITE: 3002,
	CMD_READ_PARAM: 3003,
	CMD_READ_VALUE: 3004,
	CMD_READ_VISIBILITY: 3005,
	PORT_TCP: 8889,
	TIMEOUT_READ: 8000,
	TIMEOUT_WRITE: 5000,
	DELAY_RECONNECT: 1000,
	INT32_MIN: -2147483648,
	INT32_MAX: 2147483647,
	/** Blockt Platzhalter-IDs >= 9000 (z. B. 9991..9999) vor nativen TCP-Schreibzugriffen */
	MAX_PARAM_ID: 8999,
};

/** Gemeinsame TCP-Warteschlange je Adapter-Instanz: verhindert parallele Reads und Writes auf Port 8889 */
const tcpOperationQueues = new WeakMap<LuxtronikAdapter, Promise<void>>();

/** Aktive TCP-Sockets je Adapter-Instanz für sofortigen Abbruch bei onUnload() */
const activeTcpSockets = new WeakMap<LuxtronikAdapter, Set<net.Socket>>();

function trackTcpSocket(adapter: LuxtronikAdapter, socket: net.Socket): () => void {
	let set = activeTcpSockets.get(adapter);
	if (!set) {
		set = new Set<net.Socket>();
		activeTcpSockets.set(adapter, set);
	}
	set.add(socket);
	return () => {
		set?.delete(socket);
	};
}

/**
 * Bricht alle aktuell laufenden TCP-Verbindungen (Port 8889) einer Adapter-Instanz sofort ab (z. B. bei onUnload).
 *
 * @param adapter Die ioBroker Adapter-Instanz
 */
export function abortAllTcpConnections(adapter: LuxtronikAdapter): void {
	const set = activeTcpSockets.get(adapter);
	if (!set) {
		return;
	}
	for (const socket of set) {
		try {
			socket.destroy(new Error('TCP connection aborted due to adapter shutdown.'));
		} catch {
			// Socket bereits geschlossen
		}
	}
	set.clear();
}

/**
 * Liefert Host und validierten TCP-Port aus der Adapter-Konfiguration.
 *
 * @param adapter Die ioBroker Adapter-Instanz
 * @returns Bereinigter Hostname und gültiger Port (1..65535)
 */
function resolveTcpEndpoint(adapter: LuxtronikAdapter): { host: string; port: number } {
	const rawHost = typeof adapter.config.host === 'string' ? adapter.config.host.trim() : '';
	const host = rawHost || '127.0.0.1';
	const parsedPort = Number(adapter.config.port);
	const port =
		Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : CONSTANTS.PORT_TCP;
	return { host, port };
}

/**
 * Serialisiert alle TCP-Netzwerkzugriffe auf Port 8889 pro Adapter-Instanz.
 *
 * @param adapter Die ioBroker Adapter-Instanz
 * @param task Die auszuführende TCP-Operation
 * @returns Das Ergebnis der TCP-Operation
 */
function enqueueTcpOperation<T>(adapter: LuxtronikAdapter, task: () => Promise<T>): Promise<T> {
	const previous = tcpOperationQueues.get(adapter) ?? Promise.resolve();
	const next = previous.then(task, task);
	tcpOperationQueues.set(
		adapter,
		next.then(
			() => undefined,
			() => undefined,
		),
	);
	return next;
}

// =========================================================
// ZENTRALE SCHREIB-VALIDIERUNG & FIRMWARE-SCHUTZ
// =========================================================

/**
 * Prüft, ob die Firmware exakt 1.90.0 oder 2.90.0 (bzw. 1.90 / 2.90 ohne Patch > 0) entspricht.
 * Bugfix-Versionen wie V1.90.1 oder V2.90.1 bleiben zum Schreiben freigegeben.
 *
 * @param fw Der Firmware-String der Wärmepumpe (z. B. "V2.90.0", "V2.90.1", "V1.90.0-1234").
 * @returns true, wenn Schreibbefehle für diese Version blockiert werden müssen.
 */
function isBlockedFirmware(fw: string): boolean {
	const match = fw.match(/(?:^|[^\d])([12])\.90(?:\.(\d+))?(?:[^\d]|$)/);
	if (!match) {
		return false;
	}
	const patch = match[2] !== undefined ? parseInt(match[2], 10) : 0;
	return patch === 0;
}

/**
 * Prüft vor einem Hardware-Schreibbefehl auf gesperrte Firmware-Versionen (V1.90.0 / V2.90.0).
 *
 * @param adapter Die ioBroker Adapter-Instanz
 * @param paramId Ziel-Register für die Fehlermeldung
 */
async function assertWriteAllowedByFirmware(adapter: LuxtronikAdapter, paramId: number): Promise<void> {
	let fw = adapter.systemFirmware || '';
	if (!fw && typeof adapter.getStateAsync === 'function') {
		const fwState = await adapter.getStateAsync('Information.12_SystemInfo.firmware');
		fw = typeof fwState?.val === 'string' ? fwState.val : '';
	}
	if (isBlockedFirmware(fw)) {
		const protectionMsg = `[PROTECTION] Write command to register ${paramId} blocked! Firmware ${fw} has a known manufacturer bug causing hardware crashes. Please update to >= V X.90.1 or downgrade to <= V X.89. | Schreibbefehl blockiert! Firmware ${fw} verursacht Systemabstürze. Bitte auf >= V X.90.1 updaten oder auf <= V X.89 downgraden.`;
		adapter.log.warn(protectionMsg);
		throw new Error(protectionMsg);
	}
}

/**
 * Validiert Parameter-ID und Schreibwert strikt vor jeder Hardware-Operation.
 * Verhindert, dass NaN, Infinity oder ungültige IDs still als 0 serialisiert werden.
 *
 * @param cmd Die Parameter-ID (Register) als Zahl oder Ganzzahl-String
 * @param val Der zu schreibende Wert
 * @returns Validierte ganzzahlige Parameter-ID und gerundeter Int32-Wert
 */
function validateWriteArgs(cmd: string | number, val: unknown): { paramId: number; value: number } {
	let paramId: number;
	if (typeof cmd === 'number') {
		paramId = cmd;
	} else if (typeof cmd === 'string' && /^\d+$/.test(cmd.trim())) {
		paramId = Number(cmd.trim());
	} else {
		throw new Error(`Invalid Luxtronik parameter ID: ${String(cmd)}`);
	}

	if (!Number.isInteger(paramId) || paramId < 0 || paramId > CONSTANTS.MAX_PARAM_ID) {
		throw new Error(`Parameter ID out of valid range (0..${CONSTANTS.MAX_PARAM_ID}): ${paramId}`);
	}

	let numericValue: number;
	if (typeof val === 'boolean') {
		numericValue = val ? 1 : 0;
	} else if (typeof val === 'number') {
		if (!Number.isFinite(val)) {
			throw new Error(`Refusing to write non-finite numeric value (${String(val)}) to parameter ${paramId}`);
		}
		// Zwingendes Runden: Luxtronik V1.x stürzt bei Fließkommazahlen ab.
		numericValue = Math.round(val);
	} else if (typeof val === 'string') {
		const trimmed = val.trim();
		if (trimmed === '') {
			throw new Error(`Refusing to write empty string to parameter ${paramId}`);
		}
		const parsed = Number(trimmed.replace(',', '.'));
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

// =========================================================
// INTELLIGENTE SCHREIB-FUNKTION (READ-BEFORE-WRITE)
// =========================================================

/**
 * Schreibt einen Wert nur dann über das Netzwerk, wenn er vom Ist-Zustand abweicht (Read-before-Write).
 * Erhöht außerdem die internen Schreibzähler.
 *
 * @param adapter Die ioBroker Adapter-Instanz
 * @param cmd Die Parameter-ID (Register)
 * @param val Der zu schreibende Wert (wird validiert und bei Bedarf gerundet)
 * @returns Ein Promise, das nach Abschluss des Schreibvorgangs aufgelöst wird
 */
export async function writePumpSafe(adapter: LuxtronikAdapter, cmd: string | number, val: unknown): Promise<void> {
	const { paramId, value } = validateWriteArgs(cmd, val);
	if (isSimulationMode(adapter)) {
		const isDe = (adapter.config as Record<string, unknown>).language === 'de';
		writeLog(`[SIMULATION] TCP/EEPROM write blocked: Register ${paramId} -> ${value}`, 'info', adapter);
		await recordDecision(adapter, {
			rule: 'TCP',
			outcome: 'simulated',
			channel: 'simulation',
			target: `P${paramId}`,
			requestedValue: value,
			confirmedValue: null,
			summary: isDe
				? `Würde Luxtronik-Parameter P${paramId} auf ${value} setzen (Simulation).`
				: `Would write Luxtronik parameter P${paramId} to ${value} (simulation).`,
		});
		return;
	}
	if (adapter.currentRawParams && adapter.currentRawParams[paramId] === value) {
		if (adapter.isDebugLogActive) {
			writeLog(
				`[Global SafeWrite] Register ${paramId} steht bereits auf ${value}. Netzwerk-Schreibbefehl blockiert!`,
				'debug',
				adapter,
			);
		}
		return;
	}

	if (adapter.isDebugLogActive) {
		writeLog(`writePumpSafe: Sende an Luxtronik -> Register ${paramId}, Wert: ${value}`, 'debug', adapter);
	}

	await writeRawParameter(adapter, paramId, value);

	if (adapter.currentRawParams) {
		adapter.currentRawParams[paramId] = value;
	}

	if (typeof adapter.writeCyclesToday === 'number') {
		adapter.writeCyclesToday++;
		adapter.writeCyclesTotal++;

		const dpToday = getDpPath('write_cycles_today');
		const dpTotal = getDpPath('write_cycles_total');

		if (dpToday) {
			void Promise.resolve(adapter.setState(dpToday, { val: adapter.writeCyclesToday, ack: true })).catch(
				() => undefined,
			);
		}
		if (dpTotal) {
			void Promise.resolve(adapter.setState(dpTotal, { val: adapter.writeCyclesTotal, ack: true })).catch(
				() => undefined,
			);
		}
	}
}

function createCommandBuffer(...values: number[]): Buffer {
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

function parseRawResponse(responseData: Buffer, command: number): number[] | null {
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
	if (totalItems < 0 || totalItems > 10000) {
		throw new Error(`Invalid element count (${totalItems}) in response ${command}`);
	}

	const isVisibility = command === CONSTANTS.CMD_READ_VISIBILITY;
	const bytesPerItem = isVisibility ? 1 : 4;
	const totalRequiredLength = headerSize + totalItems * bytesPerItem;

	if (responseData.length < totalRequiredLength) {
		return null;
	}

	const allValues = new Array<number>(totalItems);
	for (let i = 0; i < totalItems; i++) {
		if (isVisibility) {
			allValues[i] = responseData.readInt8(headerSize + i);
		} else {
			allValues[i] = responseData.readInt32BE(headerSize + i * 4);
		}
	}

	return allValues;
}

// =========================================================
// LESE- & SCHREIB-FUNKTIONEN (REIN TCP, SERIALISIERT)
// =========================================================

/**
 * Reads all raw data for the given command via TCP using the shared per-adapter TCP queue.
 *
 * @param adapter The adapter instance
 * @param command The command number (e.g., 3003, 3004)
 * @returns Promise with the raw data as number array
 */
export function readAllRaw(adapter: LuxtronikAdapter, command: number): Promise<number[]> {
	return enqueueTcpOperation(
		adapter,
		() =>
			new Promise<number[]>((resolve, reject) => {
				const { host, port } = resolveTcpEndpoint(adapter);
				const client = new net.Socket();
				const untrackSocket = trackTcpSocket(adapter, client);

				let finished = false;
				let timeout: ioBroker.Timeout | undefined;

				const finish = (err?: Error, data?: number[]): void => {
					if (finished) {
						return;
					}
					finished = true;
					if (timeout) {
						adapter.clearTimeout(timeout);
						timeout = undefined;
					}
					untrackSocket();
					client.setTimeout(0);
					client.destroy();
					if (err) {
						reject(err);
					} else {
						resolve(data as number[]);
					}
				};

				timeout = adapter.setTimeout(() => {
					finish(new Error(`Timeout reading TCP list ${command}.`));
				}, CONSTANTS.TIMEOUT_READ);

				const chunks: Buffer[] = [];
				let totalLength = 0;

				client.connect(port, host, () => {
					try {
						client.write(createCommandBuffer(command, 0));
					} catch (err: unknown) {
						finish(err instanceof Error ? err : new Error(String(err)));
					}
				});

				client.on('data', (chunk: Buffer) => {
					chunks.push(chunk);
					totalLength += chunk.length;

					try {
						const values = parseRawResponse(Buffer.concat(chunks, totalLength), command);
						if (values !== null) {
							finish(undefined, values);
						}
					} catch (err: unknown) {
						finish(err instanceof Error ? err : new Error(String(err)));
					}
				});
				client.on('error', (err: Error) => finish(err));
				client.on('close', () =>
					finish(new Error('TCP connection closed unexpectedly before response completed.')),
				);
			}),
	);
}

/**
 * Write a raw parameter to the Luxtronik device via TCP using the shared per-adapter TCP queue.
 *
 * @param adapter The adapter instance
 * @param paramId Parameter ID to write
 * @param value Value to write
 * @returns Promise that resolves when write completes
 */
export async function writeRawParameter(adapter: LuxtronikAdapter, paramId: number, value: number): Promise<void> {
	const validated = validateWriteArgs(paramId, value);
	if (isSimulationMode(adapter)) {
		const isDe = (adapter.config as Record<string, unknown>).language === 'de';
		writeLog(
			`[SIMULATION] Raw TCP write blocked: Register ${validated.paramId} -> ${validated.value}`,
			'info',
			adapter,
		);
		await recordDecision(adapter, {
			rule: 'TCP',
			outcome: 'simulated',
			channel: 'simulation',
			target: `P${validated.paramId}`,
			requestedValue: validated.value,
			confirmedValue: null,
			summary: isDe
				? `Würde Luxtronik-Rohparameter P${validated.paramId} auf ${validated.value} setzen (Simulation).`
				: `Would write raw TCP parameter P${validated.paramId} to ${validated.value} (simulation).`,
		});
		return;
	}

	await assertWriteAllowedByFirmware(adapter, validated.paramId);

	return enqueueTcpOperation(
		adapter,
		() =>
			new Promise<void>((resolve, reject) => {
				const { host, port } = resolveTcpEndpoint(adapter);
				const client = new net.Socket();
				const untrackSocket = trackTcpSocket(adapter, client);

				let finished = false;
				let timeout: ioBroker.Timeout | undefined;

				const finish = (err?: Error): void => {
					if (finished) {
						return;
					}
					finished = true;
					if (timeout) {
						adapter.clearTimeout(timeout);
						timeout = undefined;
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

				const chunks: Buffer[] = [];
				let totalLength = 0;

				client.connect(port, host, () => {
					try {
						client.write(createCommandBuffer(CONSTANTS.CMD_WRITE, validated.paramId, validated.value));
					} catch (err: unknown) {
						finish(err instanceof Error ? err : new Error(String(err)));
					}
				});

				client.on('data', (chunk: Buffer) => {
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
									`Unexpected TCP write response for parameter ${validated.paramId}. Expected: ${CONSTANTS.CMD_WRITE}, received: ${responseCommand}`,
								),
							);
						}
					}
				});

				client.on('error', (err: Error) => finish(err));
				client.on('close', () =>
					finish(new Error('TCP connection closed unexpectedly before response completed.')),
				);
			}),
	);
}

// =========================================================
// LOGGING-FUNKTION (DUMP)
// =========================================================

/**
 * Dump all raw parameters, values, visibilities, and Modbus diagnostic results to the adapter log.
 *
 * @param adapter The ioBroker adapter instance used for logging and timing.
 */
export async function dumpAllRawToLog(adapter: LuxtronikAdapter): Promise<void> {
	try {
		const dumpList = async (command: number, title: string): Promise<void> => {
			await delay(adapter, CONSTANTS.DELAY_RECONNECT);

			writeLog('=======================================================', 'info', adapter);
			writeLog(`START COMPACT RAW DUMP: LIST ${command} (${title}) via TCP`, 'info', adapter);
			writeLog('=======================================================', 'info', adapter);

			try {
				const data = await readAllRaw(adapter, command);
				for (let i = 0; i < data.length; i++) {
					writeLog(`[RAW ${command}] Index ${i.toString().padStart(3, ' ')} = ${data[i]}`, 'info', adapter);
				}
				writeLog(`--- END OF LIST ${command} (Total ${data.length} indices logged) ---`, 'info', adapter);
			} catch (listErr: unknown) {
				const msg = listErr instanceof Error ? listErr.message : String(listErr);
				writeLog(`--- LIST ${command} FAILED: ${msg} ---`, 'warn', adapter);
			}
			writeLog('=======================================================', 'info', adapter);
		};

		await delay(adapter, CONSTANTS.DELAY_RECONNECT);
		await dumpList(CONSTANTS.CMD_READ_PARAM, 'PARAMETERS');
		await dumpList(CONSTANTS.CMD_READ_VALUE, 'VALUES');
		await dumpList(CONSTANTS.CMD_READ_VISIBILITY, 'VISIBILITIES');

		if (adapter.modbusManager) {
			await delay(adapter, CONSTANTS.DELAY_RECONNECT);
			writeLog('=======================================================', 'info', adapter);
			writeLog('START MODBUS TCP DIAGNOSTIC DUMP (PORT 502)', 'info', adapter);
			writeLog('=======================================================', 'info', adapter);
			const modbusLines = await adapter.modbusManager.runDiagnosticDump();
			for (const line of modbusLines) {
				writeLog(line, 'info', adapter);
			}
			writeLog('--- END OF MODBUS DIAGNOSTIC DUMP ---', 'info', adapter);
			writeLog('=======================================================', 'info', adapter);
		}
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`Error executing raw dump: ${msg}`, 'error', adapter);
	}
}

/**
 * Pushes a hardware write task into a single-threaded execution queue to guarantee transmission safety.
 * Rejects explicitly if firmware write protection blocks the command so callers never acknowledge unwritten values.
 *
 * @param adapter The adapter instance.
 * @param cmd Target parameter register ID.
 * @param val The value payload to map.
 * @returns A promise that completes once the queue executes this task.
 */
export async function queueWrite(adapter: LuxtronikAdapter, cmd: string | number, val: unknown): Promise<void> {
	// Frühe Validierung vor dem Einreihen, damit ungültige Befehle gar nicht erst die Queue belasten
	const { paramId, value } = validateWriteArgs(cmd, val);
	if (isSimulationMode(adapter)) {
		const isDe = (adapter.config as Record<string, unknown>).language === 'de';
		writeLog(`[SIMULATION] Queued TCP write blocked: Register ${paramId} -> ${value}`, 'info', adapter);
		await recordDecision(adapter, {
			rule: 'TCP',
			outcome: 'simulated',
			channel: 'simulation',
			target: `P${paramId}`,
			requestedValue: value,
			confirmedValue: null,
			summary: isDe
				? `Würde Luxtronik-Parameter P${paramId} auf ${value} schreiben (Simulation).`
				: `Would write Luxtronik parameter P${paramId} to ${value} (simulation).`,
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

async function processQueue(adapter: LuxtronikAdapter): Promise<void> {
	if (adapter.isWriting || adapter.writeQueue.length === 0) {
		return;
	}

	adapter.isWriting = true;

	const isOldFirmware =
		adapter.systemFirmware && (adapter.systemFirmware.startsWith('1.') || adapter.systemFirmware.startsWith('V1.'));

	const delayBetweenWrites = isOldFirmware ? 500 : 100;

	try {
		while (adapter.writeQueue.length > 0) {
			const task = adapter.writeQueue.shift();

			if (task) {
				try {
					await task();
					await delay(adapter, delayBetweenWrites);
				} catch (taskError: unknown) {
					const msg = taskError instanceof Error ? taskError.message : String(taskError);
					writeLog(`Error processing specific serial write task sequence in queue: ${msg}`, 'error', adapter);
				}
			}
		}
	} finally {
		adapter.isWriting = false;
	}
}
