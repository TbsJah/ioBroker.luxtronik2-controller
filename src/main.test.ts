import * as assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type * as https from 'node:https';
import * as net from 'node:net';
import { handleZwangsheizen, handleZwangswarmwasser } from './actionHandlers';
import { executeDtaBackup } from './backupManager';
import { generatePvPreviewSvg, validateAdapterConfig } from './configValidator';
import { dateStringToUnixSeconds, timeStringToSeconds } from './convert';
import { processCopData } from './copManager';
import { processCostData } from './costManager';
import { clearDecisionLog, getDecisionLog, isSimulationMode, recordDecision } from './decisionLogger';
import { HeatingCircuitManager } from './heatingCircuitManager';
import { handleHupOptimization } from './hupManager';
import { initLogger, runWithLoggerContext, setCustomDebug, unregisterLogger, writeLog } from './logger';
import { validateMappings } from './mappingValidator';
import { ModbusManager } from './modbusManager';
import {
	checkAndSendErrorNotifications,
	checkAndSendOutageNotifications,
	flushPendingNotifications,
	resetNotificationState,
} from './notificationManager';
import { cleanupEmptyFolders, cleanupStates, ensureCustomObjectsExist } from './objectManager';
import {
	evaluatePvBoost,
	forceResetPvBoost,
	handlePvFeedInChange,
	initPvManagement,
	isPvBoostActive,
} from './pvManager';
import { queueWrite, writePumpSafe, writeRawParameter } from './rawFunctions';
import { getDpPath, STATE_MAPPING } from './stateMapping';
import type { LuxtronikAdapter } from './types';
import { checkFirmwareUpdate } from './updateManager';
import { calculateTotalEnergy, updateCustomStates, updateStatusStrings } from './virtualStates';
import {
	checkAndHandleMotionSensor,
	handleActivateZip,
	prepareZipShutdown,
	resetZipShutdownState,
	stopZipAndDeaeration,
} from './zipManager';

interface MockAdapterControls {
	adapter: LuxtronikAdapter;
	states: Map<string, ioBroker.State>;
	foreignStates: Map<string, ioBroker.State>;
	foreignObjects: Map<string, ioBroker.Object>;
	objects: Record<string, ioBroker.Object>;
	currentRawParams: number[];
	logs: Array<{ level: string; message: string }>;
	syncCalls: Array<{ key: string; val: unknown }>;
	forcedHeatingCalls: Array<{ reason?: string; deltaK?: number }>;
	extendObjectCalls: string[];
	writtenFiles: Array<{ target: string; fileName: string; size: number }>;
	deletedFiles: Array<{ target: string; fileName: string }>;
	dirEntries: Array<{ file: string; isDir: boolean }>;
	registerNotificationCalls: Array<{ scope: string; category: string; message: string }>;
	sendToCalls: Array<{ instance: string; command: string; message: unknown }>;
	scheduledTimeoutsMs: number[];
	activeTimers: Set<ReturnType<typeof global.setTimeout>>;
	activeIntervals: Set<ReturnType<typeof global.setInterval>>;
	setStateHook?: (id: string, state: ioBroker.State) => void;
	getForeignStateHook?: (id: string) => void;
	setForeignStateHook?: (id: string, state: ioBroker.State) => void;
	syncConfigValueHook?: (key: string, val: unknown) => Promise<void> | void;
	setTimeoutHook?: (cb: () => void, ms: number) => ReturnType<typeof global.setTimeout> | undefined | false;
	registerNotificationHook?: (scope: string, category: string, message: string) => Promise<void> | void;
	sendToHook?: (instance: string, command: string, message: unknown, callback?: (res: unknown) => void) => void;
	cleanup: () => void;
}

/**
 * Führt eine synchrone Mock-Implementierung als Promise aus (vermeidet async ohne await).
 *
 * @param fn Auszuführende Funktion
 * @returns Aufgelöstes oder abgelehntes Promise
 */
function runAsPromise<T>(fn: () => T): Promise<T> {
	try {
		return Promise.resolve(fn());
	} catch (err: unknown) {
		return Promise.reject(err instanceof Error ? err : new Error(String(err)));
	}
}

/**
 * Erzeugt eine leichtgewichtige, deterministische Mock-Instanz des Luxtronik-Adapters
 * inkl. automatischem Timer-Cleanup nach jedem Test.
 *
 * @param configOverrides Optionale Konfigurations-Overrides
 * @param namespace Optionaler Adapter-Namespace (z. B. für Zwei-Instanzen-Tests im Compact-Modus)
 * @returns Mock-Adapter und direkte Inspektions-/Steuerungshilfen
 */
function createMockAdapter(
	configOverrides: Record<string, unknown> = {},
	namespace = 'luxtronik2-controller.0',
): MockAdapterControls {
	const states = new Map<string, ioBroker.State>();
	const foreignStates = new Map<string, ioBroker.State>();
	const foreignObjects = new Map<string, ioBroker.Object>();
	const objects: Record<string, ioBroker.Object> = {};
	const currentRawParams: number[] = [];
	const logs: Array<{ level: string; message: string }> = [];
	const syncCalls: Array<{ key: string; val: unknown }> = [];
	const forcedHeatingCalls: Array<{ reason?: string; deltaK?: number }> = [];
	const extendObjectCalls: string[] = [];
	const writtenFiles: Array<{ target: string; fileName: string; size: number }> = [];
	const deletedFiles: Array<{ target: string; fileName: string }> = [];
	const dirEntries: Array<{ file: string; isDir: boolean }> = [];
	const registerNotificationCalls: Array<{ scope: string; category: string; message: string }> = [];
	const sendToCalls: Array<{ instance: string; command: string; message: unknown }> = [];
	const scheduledTimeoutsMs: number[] = [];
	const activeTimers = new Set<ReturnType<typeof global.setTimeout>>();
	const activeIntervals = new Set<ReturnType<typeof global.setInterval>>();

	const normalizeLocalId = (id: string): string =>
		id.startsWith(`${namespace}.`) ? id.slice(namespace.length + 1) : id;

	const makeState = (val: ioBroker.StateValue | ioBroker.SettableState, ackDefault = true): ioBroker.State => {
		const now = Date.now();
		if (val !== null && typeof val === 'object' && 'val' in val) {
			return {
				val: val.val as ioBroker.StateValue,
				ack: val.ack ?? ackDefault,
				ts: val.ts ?? now,
				lc: val.lc ?? now,
				from: 'test',
			};
		}
		return {
			val: val as ioBroker.StateValue,
			ack: ackDefault,
			ts: now,
			lc: now,
			from: 'test',
		};
	};

	const controls: MockAdapterControls = {
		adapter: undefined as unknown as LuxtronikAdapter,
		states,
		foreignStates,
		foreignObjects,
		objects,
		currentRawParams,
		logs,
		syncCalls,
		forcedHeatingCalls,
		extendObjectCalls,
		writtenFiles,
		deletedFiles,
		dirEntries,
		registerNotificationCalls,
		sendToCalls,
		scheduledTimeoutsMs,
		activeTimers,
		activeIntervals,
		cleanup: () => {
			for (const t of activeTimers) {
				global.clearTimeout(t);
			}
			activeTimers.clear();
			for (const iv of activeIntervals) {
				global.clearInterval(iv);
			}
			activeIntervals.clear();
		},
	};

	const setStateImpl = (
		id: string,
		stateVal: ioBroker.StateValue | ioBroker.SettableState,
		ack = true,
	): Promise<void> =>
		runAsPromise(() => {
			const localId = normalizeLocalId(id);
			const nextState = makeState(stateVal, ack);
			if (controls.setStateHook) {
				controls.setStateHook(localId, nextState);
			}
			states.set(localId, nextState);
		});

	const mockObj: Record<string, unknown> = {
		namespace,
		config: {
			host: '127.0.0.1',
			port: 8889,
			operation_mode: 'native',
			filter_visibility: false,
			...configOverrides,
		},
		log: {
			debug: (message: string) => logs.push({ level: 'debug', message }),
			info: (message: string) => logs.push({ level: 'info', message }),
			warn: (message: string) => logs.push({ level: 'warn', message }),
			error: (message: string) => logs.push({ level: 'error', message }),
			silly: (message: string) => logs.push({ level: 'silly', message }),
		},
		createdStates: new Set<string>(),
		currentRawParams,
		currentVisibilities: [] as number[],
		writeQueue: [] as (() => Promise<void>)[],
		isWriting: false,
		isDebugLogActive: false,
		updateRunning: false,
		isReadingRaw: false,
		writeCyclesToday: 0,
		writeCyclesTotal: 0,
		originalZipConfig: null as Record<string, unknown> | null,
		zipTimer: undefined,
		zipCountdownInterval: undefined,
		zipEndTime: undefined,
		systemFirmware: 'V2.88.1',
		forcedHeatingBoostActive: false,
		forcedWwOriginalTarget: null as number | null,
		backupJob: null,

		setTimeout: (cb: () => void, ms: number) => {
			scheduledTimeoutsMs.push(ms);
			if (controls.setTimeoutHook) {
				const hookRes = controls.setTimeoutHook(cb, ms);
				if (hookRes !== false) {
					return hookRes;
				}
			}
			const handle = global.setTimeout(() => {
				activeTimers.delete(handle);
				cb();
			}, ms);
			activeTimers.add(handle);
			return handle;
		},
		clearTimeout: (handle: ReturnType<typeof global.setTimeout> | undefined) => {
			if (handle) {
				global.clearTimeout(handle);
				activeTimers.delete(handle);
			}
		},
		setInterval: (cb: () => void, ms: number) => {
			const handle = global.setInterval(cb, ms);
			activeIntervals.add(handle);
			return handle;
		},
		clearInterval: (handle: ReturnType<typeof global.setInterval> | undefined) => {
			if (handle) {
				global.clearInterval(handle);
				activeIntervals.delete(handle);
			}
		},

		getStateAsync: (id: string) => Promise.resolve(states.get(normalizeLocalId(id)) ?? null),
		setState: setStateImpl,
		setStateAsync: setStateImpl,
		setStateChangedAsync: (id: string, stateVal: ioBroker.StateValue | ioBroker.SettableState, ack = true) =>
			runAsPromise(() => {
				const localId = normalizeLocalId(id);
				const nextState = makeState(stateVal, ack);
				const prev = states.get(localId);
				if (!prev || prev.val !== nextState.val || prev.ack !== nextState.ack) {
					if (controls.setStateHook) {
						controls.setStateHook(localId, nextState);
					}
					states.set(localId, nextState);
					return { id: `${namespace}.${localId}`, notChanged: false };
				}
				return { id: `${namespace}.${localId}`, notChanged: true };
			}),
		delStateAsync: (id: string) =>
			runAsPromise(() => {
				states.delete(normalizeLocalId(id));
			}),

		getForeignStateAsync: (id: string) =>
			runAsPromise(() => {
				if (controls.getForeignStateHook) {
					controls.getForeignStateHook(id);
				}
				return foreignStates.get(id) ?? null;
			}),
		setForeignStateAsync: (id: string, stateVal: ioBroker.StateValue | ioBroker.SettableState, ack = false) =>
			runAsPromise(() => {
				const nextState = makeState(stateVal, ack);
				if (controls.setForeignStateHook) {
					controls.setForeignStateHook(id, nextState);
				}
				foreignStates.set(id, nextState);
			}),
		setForeignStateChangedAsync: (id: string, stateVal: ioBroker.StateValue | ioBroker.SettableState, ack = true) =>
			runAsPromise(() => {
				const nextState = makeState(stateVal, ack);
				const prev = foreignStates.get(id);
				if (!prev || prev.val !== nextState.val) {
					foreignStates.set(id, nextState);
				}
			}),
		getForeignObjectAsync: (id: string) => Promise.resolve(foreignObjects.get(id) ?? null),
		subscribeForeignStates: () => undefined,
		subscribeForeignStatesAsync: () => Promise.resolve(),
		subscribeStates: () => undefined,
		subscribeStatesAsync: () => Promise.resolve(),

		registerNotification: (scope: string, category: string, message: string) =>
			runAsPromise(() => {
				registerNotificationCalls.push({ scope, category, message });
				if (controls.registerNotificationHook) {
					return controls.registerNotificationHook(scope, category, message);
				}
			}),
		sendTo: (instance: string, command: string, message: unknown, callback?: (res: unknown) => void) => {
			sendToCalls.push({ instance, command, message });
			if (controls.sendToHook) {
				controls.sendToHook(instance, command, message, callback);
				return;
			}
			if (typeof callback === 'function') {
				callback({ sent: 1 });
			}
		},

		getAdapterObjectsAsync: () => Promise.resolve(objects),
		setObjectNotExistsAsync: (id: string, obj: ioBroker.SettableObject) =>
			runAsPromise(() => {
				const localId = normalizeLocalId(id);
				const fullId = `${namespace}.${localId}`;
				if (!objects[fullId]) {
					objects[fullId] = { ...obj, _id: fullId } as ioBroker.Object;
				}
			}),
		extendObject: (id: string, obj: Partial<ioBroker.SettableObject>) =>
			runAsPromise(() => {
				const localId = normalizeLocalId(id);
				const fullId = `${namespace}.${localId}`;
				extendObjectCalls.push(localId);
				const existing =
					objects[fullId] ||
					({
						_id: fullId,
						type: 'state',
						common: {},
						native: {},
					} as ioBroker.Object);
				objects[fullId] = {
					...existing,
					...obj,
					common: { ...(existing.common || {}), ...(obj.common || {}) },
					native: { ...(existing.native || {}), ...(obj.native || {}) },
				} as ioBroker.Object;
			}),
		delObjectAsync: (id: string) =>
			runAsPromise(() => {
				const localId = normalizeLocalId(id);
				delete objects[`${namespace}.${localId}`];
			}),

		setOwnStateIfDifferent: (id: string, val: ioBroker.StateValue, ack = false) => {
			const localId = normalizeLocalId(id);
			const prev = states.get(localId);
			if (!prev || prev.val !== val) {
				return setStateImpl(localId, { val, ack }, ack);
			}
			return Promise.resolve();
		},
		syncConfigValue: (key: string, val: unknown) => {
			syncCalls.push({ key, val });
			if (controls.syncConfigValueHook) {
				try {
					return Promise.resolve(controls.syncConfigValueHook(key, val));
				} catch (err: unknown) {
					return Promise.reject(err instanceof Error ? err : new Error(String(err)));
				}
			}
			return Promise.resolve();
		},
		activateForcedHeatingBoost: (reason?: string, deltaK?: number) =>
			runAsPromise(() => {
				forcedHeatingCalls.push({ reason, deltaK });
			}),
		resetForcedHeatingBoost: () => Promise.resolve(),

		writeFileAsync: (target: string, fileName: string, data: Buffer) =>
			runAsPromise(() => {
				writtenFiles.push({ target, fileName, size: data.byteLength });
			}),
		readDirAsync: () => Promise.resolve([...dirEntries]),
		delFileAsync: (target: string, fileName: string) =>
			runAsPromise(() => {
				deletedFiles.push({ target, fileName });
			}),
	};

	const adapter = mockObj as unknown as LuxtronikAdapter;
	controls.adapter = adapter;
	initLogger(adapter);
	return controls;
}

/**
 * Startet einen lokalen Ephemeral-TCP-Server zur Simulation von Luxtronik-CMD-3002-Schreibantworten.
 *
 * @param options Optionale Steuerung für Fragmentierung und simulierte Schreibfehler
 * @param options.fragmentResponse Sendet die 4-Byte-Antwort fragmentiert in 2+2 Bytes
 * @param options.shouldFailWrite Callback zur Simulation eines Socket-Abbruchs bei bestimmten Schreibbefehlen
 * @returns Server, zugewiesener Port und Liste empfangener Schreibbefehle
 */
async function startMockLuxtronikTcpServer(
	options: {
		fragmentResponse?: boolean;
		shouldFailWrite?: (paramId: number, value: number) => boolean;
	} = {},
): Promise<{
	server: net.Server;
	port: number;
	receivedWrites: Array<{ cmd: number; paramId: number; value: number }>;
}> {
	const receivedWrites: Array<{ cmd: number; paramId: number; value: number }> = [];
	const server = net.createServer(socket => {
		const chunks: Buffer[] = [];
		let totalLen = 0;

		socket.on('data', chunk => {
			chunks.push(chunk);
			totalLen += chunk.length;
			if (totalLen >= 12) {
				const buf = Buffer.concat(chunks, totalLen);
				const cmd = buf.readInt32BE(0);
				const paramId = buf.readInt32BE(4);
				const value = buf.readInt32BE(8);
				receivedWrites.push({ cmd, paramId, value });

				if (options.shouldFailWrite && options.shouldFailWrite(paramId, value)) {
					socket.destroy();
					return;
				}

				const ack = Buffer.alloc(4);
				ack.writeInt32BE(3002, 0);

				if (options.fragmentResponse) {
					socket.write(ack.subarray(0, 2));
					global.setTimeout(() => {
						if (!socket.destroyed) {
							socket.write(ack.subarray(2, 4));
						}
					}, 20);
				} else {
					socket.write(ack);
				}
			}
		});
	});

	await new Promise<void>(resolve => {
		server.listen(0, '127.0.0.1', () => resolve());
	});

	const addr = server.address() as net.AddressInfo;
	return { server, port: addr.port, receivedWrites };
}

/**
 * Startet einen minimalen lokalen Modbus-TCP-Server (FC 03 / FC 04) zur Simulation von SHI-Registern.
 *
 * @param listenPort Gewünschter Port (0 = automatisch freier Port)
 * @returns Server, gebundener Port und Zähler für eingegangene Modbus-Anfragen
 */
async function startMockModbusTcpServer(listenPort = 0): Promise<{
	server: net.Server;
	port: number;
	requestCount: () => number;
}> {
	let count = 0;
	const server = net.createServer(socket => {
		socket.on('data', chunk => {
			if (chunk.length < 12) {
				return;
			}
			count++;
			const txId = chunk.readUInt16BE(0);
			const unitId = chunk.readUInt8(6);
			const fc = chunk.readUInt8(7);
			const qty = chunk.readUInt16BE(10);

			if (fc === 3 || fc === 4) {
				const byteCount = qty * 2;
				const resp = Buffer.alloc(9 + byteCount);
				resp.writeUInt16BE(txId, 0);
				resp.writeUInt16BE(0, 2);
				resp.writeUInt16BE(3 + byteCount, 4);
				resp.writeUInt8(unitId, 6);
				resp.writeUInt8(fc, 7);
				resp.writeUInt8(byteCount, 8);
				if (qty === 3) {
					// SHI Heizungs-Block (10000=Mode 2, 10001=350, 10002=15) bzw. FW-Info
					resp.writeUInt16BE(2, 9);
					resp.writeUInt16BE(350, 11);
					resp.writeUInt16BE(15, 13);
				}
				socket.write(resp);
			}
		});
	});

	await new Promise<void>(resolve => {
		server.listen(listenPort, '127.0.0.1', () => resolve());
	});

	const addr = server.address() as net.AddressInfo;
	return { server, port: addr.port, requestCount: () => count };
}

/**
 * Reserviert kurzzeitig einen freien lokalen Port und gibt ihn sofort wieder frei (Offline-Port-Test).
 *
 * @returns Freier lokaler TCP-Port
 */
async function getClosedLocalPort(): Promise<number> {
	const tmp = net.createServer();
	await new Promise<void>(resolve => tmp.listen(0, '127.0.0.1', () => resolve()));
	const port = (tmp.address() as net.AddressInfo).port;
	await new Promise<void>(resolve => tmp.close(() => resolve()));
	return port;
}

describe('ioBroker.luxtronik2-controller regression suite', () => {
	const activeControls: MockAdapterControls[] = [];

	const registerMock = (
		configOverrides: Record<string, unknown> = {},
		namespace = 'luxtronik2-controller.0',
	): MockAdapterControls => {
		const ctx = createMockAdapter(configOverrides, namespace);
		activeControls.push(ctx);
		return ctx;
	};

	afterEach(async () => {
		while (activeControls.length > 0) {
			const ctx = activeControls.pop();
			if (ctx) {
				ctx.syncConfigValueHook = undefined;
				ctx.setStateHook = undefined;
				ctx.getForeignStateHook = undefined;
				ctx.setForeignStateHook = undefined;
				ctx.setTimeoutHook = undefined;
				ctx.registerNotificationHook = undefined;
				ctx.sendToHook = undefined;
				await forceResetPvBoost(ctx.adapter);
				resetZipShutdownState(ctx.adapter);
				resetNotificationState(ctx.adapter);
				unregisterLogger(ctx.adapter);
				clearDecisionLog(ctx.adapter);
				ctx.cleanup();
			}
		}
	});

	describe('mappingValidator.ts & stateMapping.ts — catalog integrity', () => {
		it('validates all state mappings without errors and preserves verified scaling/modbus rules', () => {
			const result = validateMappings();
			assert.equal(result.ok, true, result.errors.map(e => e.message).join('\n'));
			assert.ok(result.totalStates > 100);
			assert.equal(STATE_MAPPING.thermalenergy_ZWE1?.factor, 10);
			assert.equal(STATE_MAPPING.temperature_target_return?.modbus, undefined);
		});
	});

	describe('convert.ts — strict time & date parsing', () => {
		it('rejects invalid timer strings and trailing text while supporting durations when enabled', () => {
			assert.equal(Number.isNaN(timeStringToSeconds('99:99')), true);
			assert.equal(Number.isNaN(timeStringToSeconds('12:30 extra')), true);
			assert.equal(Number.isNaN(timeStringToSeconds('24:01')), true);
			assert.equal(Number.isNaN(timeStringToSeconds('100:05:10', false)), true);
			assert.equal(Number.isNaN(timeStringToSeconds(null)), true);

			assert.equal(timeStringToSeconds('06:30'), 6 * 3600 + 30 * 60);
			assert.equal(timeStringToSeconds('24:00'), 86400);
			assert.equal(timeStringToSeconds('100:05:10', true), 100 * 3600 + 5 * 60 + 10);
		});

		it('converts valid vacation/date strings to Unix timestamps and rejects impossible calendar dates', () => {
			assert.equal(dateStringToUnixSeconds('2026-07-15'), Date.UTC(2026, 6, 15, 0, 0, 0) / 1000);
			assert.equal(dateStringToUnixSeconds('15.07.2026 12:30:00'), Date.UTC(2026, 6, 15, 12, 30, 0) / 1000);
			assert.equal(dateStringToUnixSeconds('0'), 0);
			assert.equal(dateStringToUnixSeconds(0), 0);

			assert.equal(Number.isNaN(dateStringToUnixSeconds('2026-02-31')), true);
			assert.equal(Number.isNaN(dateStringToUnixSeconds('not-a-date')), true);
			assert.equal(Number.isNaN(dateStringToUnixSeconds(-10)), true);
		});
	});

	describe('rawFunctions.ts — hardware write safety & fragmented TCP responses', () => {
		it('rejects NaN, Infinity, invalid parameter IDs, and placeholder IDs >= 9000 instead of serializing 0 to hardware', async () => {
			const { adapter } = registerMock();

			await assert.rejects(() => writePumpSafe(adapter, 105, NaN), /non-finite/i);
			await assert.rejects(() => writePumpSafe(adapter, 105, Infinity), /non-finite/i);
			await assert.rejects(() => writePumpSafe(adapter, 'invalid', 500), /invalid.*parameter id/i);
			await assert.rejects(() => writePumpSafe(adapter, -1, 500), /out of valid range/i);
			await assert.rejects(() => writePumpSafe(adapter, 9991, 1), /out of valid range/i);
			await assert.rejects(() => writePumpSafe(adapter, 105, 3_000_000_000), /Int32/i);
		});

		it('rejects blocked writes on firmware V2.90.0/V1.90.0 while allowing bugfix firmware V2.90.1', async () => {
			const { server, port, receivedWrites } = await startMockLuxtronikTcpServer();
			try {
				const { adapter } = registerMock({ host: '127.0.0.1', port });
				adapter.systemFirmware = 'V2.90.0';

				await assert.rejects(() => queueWrite(adapter, 105, 520), /PROTECTION/);
				assert.equal(receivedWrites.length, 0);

				adapter.systemFirmware = 'V2.90.1';
				await queueWrite(adapter, 105, 520);
				assert.equal(receivedWrites.length, 1);
				assert.deepEqual(receivedWrites[0], { cmd: 3002, paramId: 105, value: 520 });
			} finally {
				await new Promise<void>(resolve => server.close(() => resolve()));
			}
		});

		it('reassembles fragmented 2+2 byte TCP write acknowledgments cleanly', async () => {
			const { server, port, receivedWrites } = await startMockLuxtronikTcpServer({
				fragmentResponse: true,
			});
			try {
				const { adapter } = registerMock({ host: '127.0.0.1', port });
				await writeRawParameter(adapter, 105, 520);

				assert.equal(receivedWrites.length, 1);
				assert.deepEqual(receivedWrites[0], { cmd: 3002, paramId: 105, value: 520 });
			} finally {
				await new Promise<void>(resolve => server.close(() => resolve()));
			}
		});
	});

	describe('actionHandlers.ts — missing sensor guards', () => {
		it('aborts forced hot water when actual temperature is missing instead of writing 3.5 °C', async () => {
			const { adapter, states, syncCalls } = registerMock();
			states.set(getDpPath('Wamwassertemperatur_Soll'), { val: 50, ack: true, ts: 1, lc: 1, from: 'test' });
			states.set(getDpPath('hotWaterTemperatureHysteresis'), {
				val: 2,
				ack: true,
				ts: 1,
				lc: 1,
				from: 'test',
			});

			await handleZwangswarmwasser(adapter, `${adapter.namespace}.Actions.Zwangswarmwasser`);
			assert.equal(syncCalls.length, 0);

			states.set(getDpPath('Wamwassertemperatur_Ist'), { val: 42, ack: true, ts: 1, lc: 1, from: 'test' });
			await handleZwangswarmwasser(adapter, `${adapter.namespace}.Actions.Zwangswarmwasser`);
			assert.equal(syncCalls.length, 1);
			assert.deepEqual(syncCalls[0], { key: 'temperature_hot_water_target', val: 50 });

			states.set(getDpPath('Wamwassertemperatur_Ist'), { val: 49, ack: true, ts: 2, lc: 2, from: 'test' });
			await handleZwangswarmwasser(adapter, `${adapter.namespace}.Actions.Zwangswarmwasser`);
			assert.equal(syncCalls.length, 2);
			assert.deepEqual(syncCalls[1], { key: 'temperature_hot_water_target', val: 52.5 });
		});

		it('aborts forced heating when return sensor is missing', async () => {
			const { adapter, states, forcedHeatingCalls } = registerMock();
			states.set(getDpPath('WP_BZ_akt'), { val: 5, ack: true, ts: 1, lc: 1, from: 'test' });
			states.set(getDpPath('temperature_target_return'), { val: 30, ack: true, ts: 1, lc: 1, from: 'test' });

			await handleZwangsheizen(adapter, `${adapter.namespace}.Actions.Zwangsheizen`);
			assert.equal(forcedHeatingCalls.length, 0);
		});
	});

	describe('zipManager.ts — serialization, persistence guard, relay isolation, shutoff safety & rollback', () => {
		it('serializes concurrent ZIP starts without corrupting originalZipConfig', async function (this: {
			timeout?: (ms: number) => void;
		}) {
			this.timeout?.(10000);
			const { server, port, receivedWrites } = await startMockLuxtronikTcpServer();
			try {
				const { adapter, states, currentRawParams } = registerMock({
					host: '127.0.0.1',
					port,
					zip_control_mode: 'controller',
				});
				states.set(getDpPath('WP_BZ_akt'), { val: 0, ack: true, ts: 1, lc: 1, from: 'test' });
				currentRawParams[506] = 0;
				currentRawParams[507] = 18000;
				currentRawParams[508] = 21600;
				currentRawParams[509] = 0;
				currentRawParams[510] = 0;
				currentRawParams[697] = 5;
				currentRawParams[698] = 60;

				const activateId = `${adapter.namespace}.${getDpPath('Activate_Zip')}`;
				await Promise.all([
					handleActivateZip(adapter, activateId, 120),
					handleActivateZip(adapter, activateId, 180),
				]);

				assert.equal(adapter.originalZipConfig?.Zirkulation_MoSo_End1, 21600);
				assert.ok(receivedWrites.some(w => w.paramId === 508 && w.value === 86340));

				await stopZipAndDeaeration(adapter, true);
				assert.equal(adapter.originalZipConfig, null);
				assert.ok(receivedWrites.some(w => w.paramId === 508 && w.value === 21600));
				assert.equal(states.get(getDpPath('Zirkulation_MoSo_End1'))?.val, '06:00:00');
			} finally {
				await new Promise<void>(resolve => server.close(() => resolve()));
			}
		});

		it('refuses hardware modifications if persisting originalZipConfig fails', async () => {
			const { server, port, receivedWrites } = await startMockLuxtronikTcpServer();
			try {
				const ctx = registerMock({ host: '127.0.0.1', port, zip_control_mode: 'controller' });
				ctx.states.set(getDpPath('WP_BZ_akt'), { val: 0, ack: true, ts: 1, lc: 1, from: 'test' });
				ctx.currentRawParams[506] = 0;
				ctx.currentRawParams[507] = 18000;
				ctx.currentRawParams[508] = 21600;
				ctx.currentRawParams[509] = 0;
				ctx.currentRawParams[510] = 0;
				ctx.currentRawParams[697] = 5;
				ctx.currentRawParams[698] = 60;
				ctx.setStateHook = (id: string) => {
					if (id === 'hidden.zip_original_config') {
						throw new Error('DB persistence error');
					}
				};

				const activateId = `${ctx.adapter.namespace}.${getDpPath('Activate_Zip')}`;
				await handleActivateZip(ctx.adapter, activateId, 120);

				assert.equal(receivedWrites.length, 0);
				assert.equal(ctx.adapter.originalZipConfig, null);
				assert.equal(ctx.states.get(getDpPath('Activate_Zip'))?.val, false);
			} finally {
				await new Promise<void>(resolve => server.close(() => resolve()));
			}
		});

		it('refuses controller ZIP modifications when required original backup registers are missing', async () => {
			const { server, port, receivedWrites } = await startMockLuxtronikTcpServer();
			try {
				const ctx = registerMock({ host: '127.0.0.1', port, zip_control_mode: 'controller' });
				ctx.states.set(getDpPath('WP_BZ_akt'), { val: 0, ack: true, ts: 1, lc: 1, from: 'test' });
				ctx.currentRawParams[508] = 21600;

				const activateId = `${ctx.adapter.namespace}.${getDpPath('Activate_Zip')}`;
				await handleActivateZip(ctx.adapter, activateId, 120);

				assert.equal(receivedWrites.length, 0);
				assert.equal(ctx.adapter.originalZipConfig, null);
				assert.equal(ctx.states.get('hidden.zip_original_config'), undefined);
				assert.equal(ctx.states.get(getDpPath('Activate_Zip'))?.val, false);
			} finally {
				await new Promise<void>(resolve => server.close(() => resolve()));
			}
		});

		it('keeps originalZipConfig, marks Virtual_ZIP_Status=true, and schedules retry when controller rollback fails', async function (this: {
			timeout?: (ms: number) => void;
		}) {
			this.timeout?.(10000);
			const { server, port, receivedWrites } = await startMockLuxtronikTcpServer({
				shouldFailWrite: (paramId, value) =>
					(paramId === 508 && value === 86340) || (paramId === 507 && value === 18000),
			});
			try {
				const ctx = registerMock({ host: '127.0.0.1', port, zip_control_mode: 'controller' });
				ctx.states.set(getDpPath('WP_BZ_akt'), { val: 0, ack: true, ts: 1, lc: 1, from: 'test' });
				ctx.currentRawParams[506] = 0;
				ctx.currentRawParams[507] = 18000;
				ctx.currentRawParams[508] = 21600;
				ctx.currentRawParams[509] = 0;
				ctx.currentRawParams[510] = 0;
				ctx.currentRawParams[697] = 5;
				ctx.currentRawParams[698] = 60;

				const activateId = `${ctx.adapter.namespace}.${getDpPath('Activate_Zip')}`;
				await handleActivateZip(ctx.adapter, activateId, 120);

				assert.ok(receivedWrites.some(w => w.paramId === 507 && w.value === 0));
				assert.ok(receivedWrites.some(w => w.paramId === 507 && w.value === 18000));
				assert.notEqual(ctx.adapter.originalZipConfig, null);
				assert.equal(ctx.states.get(getDpPath('Activate_Zip'))?.val, false);
				assert.equal(ctx.states.get(getDpPath('Virtual_ZIP_Status'))?.val, true);
				assert.equal(ctx.activeTimers.size, 1);
			} finally {
				await new Promise<void>(resolve => server.close(() => resolve()));
			}
		});

		it('prefers hardware raw parameters over unconfirmed (ack:false) user state values and restores formatted HH:MM:SS display strings', async function (this: {
			timeout?: (ms: number) => void;
		}) {
			this.timeout?.(10000);
			const { server, port, receivedWrites } = await startMockLuxtronikTcpServer();
			try {
				const ctx = registerMock({ host: '127.0.0.1', port, zip_control_mode: 'controller' });
				ctx.states.set(getDpPath('WP_BZ_akt'), { val: 0, ack: true, ts: 1, lc: 1, from: 'test' });
				ctx.currentRawParams[506] = 0;
				ctx.currentRawParams[507] = 18000;
				ctx.currentRawParams[508] = 21600;
				ctx.currentRawParams[509] = 0;
				ctx.currentRawParams[510] = 0;
				ctx.currentRawParams[697] = 5;
				ctx.currentRawParams[698] = 60;

				// Unbestätigter Benutzer-Sollwert (ack: false) darf das Hardware-Original (21600) nicht überschreiben
				ctx.states.set(getDpPath('Zirkulation_MoSo_End1'), {
					val: 43200,
					ack: false,
					ts: 2,
					lc: 2,
					from: 'admin.0',
				});

				const activateId = `${ctx.adapter.namespace}.${getDpPath('Activate_Zip')}`;
				await handleActivateZip(ctx.adapter, activateId, 120);

				assert.equal(ctx.adapter.originalZipConfig?.Zirkulation_MoSo_End1, 21600);
				await stopZipAndDeaeration(ctx.adapter, true);
				assert.ok(receivedWrites.some(w => w.paramId === 508 && w.value === 21600));
				assert.equal(
					receivedWrites.some(w => w.paramId === 508 && w.value === 43200),
					false,
				);
				// Zeitstring-State muss als "06:00:00" statt roher Sekunden 21600 wiederhergestellt werden
				assert.equal(ctx.states.get(getDpPath('Zirkulation_MoSo_End1'))?.val, '06:00:00');
				assert.equal(ctx.states.get(getDpPath('Zirkulation_MoSo_Start1'))?.val, '05:00:00');

				// Fehlen Rohparameter UND State ist ack: false -> Aktivierung muss abbrechen
				ctx.currentRawParams.length = 0;
				ctx.states.set(getDpPath('Zirkulation_MoSo_End1'), {
					val: 43200,
					ack: false,
					ts: 3,
					lc: 3,
					from: 'admin.0',
				});
				receivedWrites.length = 0;
				await handleActivateZip(ctx.adapter, activateId, 120);
				assert.equal(receivedWrites.length, 0);
				assert.equal(ctx.adapter.originalZipConfig, null);
			} finally {
				await new Promise<void>(resolve => server.close(() => resolve()));
			}
		});

		it('ignores stale shutoff timer callbacks from an older run generation after ZIP extension', async () => {
			const ctx = registerMock({
				zip_control_mode: 'actor',
				actors: [{ name: 'Relay 1', zip_external_relay_id: 'shelly.0.zip1' }],
			});
			const activateId = `${ctx.adapter.namespace}.${getDpPath('Activate_Zip')}`;

			const capturedTimerCallbacks: Array<() => void> = [];
			ctx.setTimeoutHook = (cb: () => void) => {
				capturedTimerCallbacks.push(cb);
				return false;
			};

			await handleActivateZip(ctx.adapter, activateId, 60);
			assert.equal(capturedTimerCallbacks.length, 1);
			const staleTimerCb = capturedTimerCallbacks[0];

			await handleActivateZip(ctx.adapter, activateId, 120);
			assert.equal(capturedTimerCallbacks.length, 2);

			staleTimerCb();
			await new Promise<void>(resolve => global.setTimeout(resolve, 25));

			assert.equal(ctx.foreignStates.get('shelly.0.zip1')?.val, true);
			assert.equal(ctx.states.get(getDpPath('Virtual_ZIP_Status'))?.val, true);
			assert.equal(ctx.states.get(getDpPath('Virtual_ZIP_Remaining_Time'))?.val, 120);
			assert.ok(ctx.adapter.zipTimer);
		});

		it('clamps excessive ZIP durations to MAX_DURATION_SECONDS to avoid Node 32-bit timer overflow', async () => {
			const ctx = registerMock({
				zip_control_mode: 'actor',
				actors: [{ name: 'Relay 1', zip_external_relay_id: 'shelly.0.zip1' }],
			});
			const activateId = `${ctx.adapter.namespace}.${getDpPath('Activate_Zip')}`;

			await handleActivateZip(ctx.adapter, activateId, 3_000_000);

			assert.equal(ctx.foreignStates.get('shelly.0.zip1')?.val, true);
			assert.ok(ctx.scheduledTimeoutsMs.length > 0);
			assert.equal(ctx.scheduledTimeoutsMs[0], 14_400_000);
			assert.equal(ctx.states.get(getDpPath('Virtual_ZIP_Remaining_Time'))?.val, 14_400);
		});

		it('keeps the existing shutoff timer intact when replacement timer creation returns undefined', async () => {
			const ctx = registerMock({
				zip_control_mode: 'actor',
				actors: [{ name: 'Relay 1', zip_external_relay_id: 'shelly.0.zip1' }],
			});
			const activateId = `${ctx.adapter.namespace}.${getDpPath('Activate_Zip')}`;

			await handleActivateZip(ctx.adapter, activateId, 120);
			const originalTimer = ctx.adapter.zipTimer;
			assert.ok(originalTimer);

			ctx.setTimeoutHook = () => undefined;
			await handleActivateZip(ctx.adapter, activateId, 180);

			assert.equal(ctx.adapter.zipTimer, originalTimer);
			assert.equal(ctx.activeTimers.has(originalTimer as unknown as ReturnType<typeof global.setTimeout>), true);
		});

		it('re-sends relay ON command on reactivation after an unconfirmed stop instead of only extending timer', async () => {
			const ctx = registerMock({
				zip_control_mode: 'actor',
				actors: [{ name: 'Relay 1', zip_external_relay_id: 'shelly.0.zip1' }],
			});
			const activateId = `${ctx.adapter.namespace}.${getDpPath('Activate_Zip')}`;

			await handleActivateZip(ctx.adapter, activateId, 120);

			ctx.setForeignStateHook = (id: string, st: ioBroker.State) => {
				if (id === 'shelly.0.zip1' && st.val === false) {
					throw new Error('Relay stop unconfirmed');
				}
			};
			await stopZipAndDeaeration(ctx.adapter, false);
			assert.equal(ctx.states.get(getDpPath('Virtual_ZIP_Status'))?.val, true);

			ctx.setForeignStateHook = undefined;
			ctx.foreignStates.set('shelly.0.zip1', { val: false, ack: true, ts: 2, lc: 2, from: 'test' });

			let onCommandsSent = 0;
			ctx.setForeignStateHook = (id: string, st: ioBroker.State) => {
				if (id === 'shelly.0.zip1' && st.val === true) {
					onCommandsSent++;
				}
			};

			await handleActivateZip(ctx.adapter, activateId, 120);
			assert.equal(onCommandsSent, 1);
			assert.equal(ctx.foreignStates.get('shelly.0.zip1')?.val, true);
		});

		it('continues stopping remaining relays if one relay fails and keeps Virtual_ZIP_Status=true', async () => {
			const ctx = registerMock({
				zip_control_mode: 'actor',
				actors: [
					{ name: 'Relay 1', zip_external_relay_id: 'shelly.0.zip1' },
					{ name: 'Relay 2', zip_external_relay_id: 'shelly.0.zip2' },
				],
			});
			const activateId = `${ctx.adapter.namespace}.${getDpPath('Activate_Zip')}`;

			await handleActivateZip(ctx.adapter, activateId, 120);
			assert.equal(ctx.foreignStates.get('shelly.0.zip1')?.val, true);
			assert.equal(ctx.foreignStates.get('shelly.0.zip2')?.val, true);

			ctx.setForeignStateHook = (id: string, st: ioBroker.State) => {
				if (id === 'shelly.0.zip1' && st.val === false) {
					throw new Error('Relay 1 unreachable');
				}
			};

			prepareZipShutdown(ctx.adapter);
			await stopZipAndDeaeration(ctx.adapter, true);

			assert.equal(ctx.foreignStates.get('shelly.0.zip2')?.val, false);
			assert.equal(ctx.states.get(getDpPath('Virtual_ZIP_Status'))?.val, true);

			ctx.setForeignStateHook = undefined;
			await handleActivateZip(ctx.adapter, activateId, 120);
			assert.equal(ctx.foreignStates.get('shelly.0.zip2')?.val, false);
		});

		it('ignores leftover actor entries during stop when zip_control_mode is controller', async () => {
			const ctx = registerMock({
				zip_control_mode: 'controller',
				actors: [{ name: 'Stale Relay', zip_external_relay_id: 'shelly.0.stale_relay' }],
			});

			let touchedStaleRelay = false;
			ctx.setForeignStateHook = (id: string) => {
				if (id === 'shelly.0.stale_relay') {
					touchedStaleRelay = true;
					throw new Error('Stale relay no longer exists');
				}
			};

			await stopZipAndDeaeration(ctx.adapter, false);

			assert.equal(touchedStaleRelay, false);
			assert.equal(ctx.states.get(getDpPath('Virtual_ZIP_Status'))?.val, false);
			assert.equal(ctx.activeTimers.size, 0);
		});

		it('prevents feedback loops on failed stop by acknowledging Activate_Zip and scheduling a bounded retry', async () => {
			const ctx = registerMock({
				zip_control_mode: 'actor',
				actors: [{ name: 'Relay 1', zip_external_relay_id: 'shelly.0.zip1' }],
			});
			const dpActivate = getDpPath('Activate_Zip');
			const activateId = `${ctx.adapter.namespace}.${dpActivate}`;

			await handleActivateZip(ctx.adapter, activateId, 120);
			assert.equal(ctx.foreignStates.get('shelly.0.zip1')?.val, true);

			const activateWrites: Array<{ val: ioBroker.StateValue; ack: boolean }> = [];
			ctx.setStateHook = (id: string, st: ioBroker.State) => {
				if (id === dpActivate) {
					activateWrites.push({ val: st.val, ack: st.ack });
				}
			};
			ctx.setForeignStateHook = (id: string, st: ioBroker.State) => {
				if (id === 'shelly.0.zip1' && st.val === false) {
					throw new Error('Temporary relay failure');
				}
			};

			await stopZipAndDeaeration(ctx.adapter, false);

			assert.ok(activateWrites.length > 0);
			assert.equal(
				activateWrites.every(w => w.ack === true),
				true,
			);
			assert.equal(ctx.states.get(dpActivate)?.val, false);
			assert.equal(ctx.states.get(dpActivate)?.ack, true);
			assert.equal(ctx.states.get(getDpPath('Virtual_ZIP_Status'))?.val, true);
			assert.equal(ctx.activeTimers.size, 1);
		});

		it('guarantees automatic shutoff timer even when Virtual_ZIP_Remaining_Time DB writes fail', async function (this: {
			timeout?: (ms: number) => void;
		}) {
			this.timeout?.(5000);
			const ctx = registerMock({
				zip_control_mode: 'actor',
				actors: [{ name: 'Relay 1', zip_external_relay_id: 'shelly.0.zip1' }],
			});
			const dpRemaining = getDpPath('Virtual_ZIP_Remaining_Time');
			const activateId = `${ctx.adapter.namespace}.${getDpPath('Activate_Zip')}`;

			ctx.setStateHook = (id: string) => {
				if (id === dpRemaining) {
					throw new Error('Simulated DB error on remaining time');
				}
			};

			await handleActivateZip(ctx.adapter, activateId, 60);
			assert.equal(ctx.foreignStates.get('shelly.0.zip1')?.val, true);
			const firstTimer = ctx.adapter.zipTimer;
			assert.ok(firstTimer);

			await handleActivateZip(ctx.adapter, activateId, 1);
			assert.ok(ctx.adapter.zipTimer);
			assert.notEqual(ctx.adapter.zipTimer, firstTimer);

			await new Promise<void>(resolve => global.setTimeout(resolve, 1150));
			assert.equal(ctx.foreignStates.get('shelly.0.zip1')?.val, false);
		});

		it('rolls back runDeaerate when the second deaeration write fails', async () => {
			const { server, port, receivedWrites } = await startMockLuxtronikTcpServer({
				shouldFailWrite: (paramId, value) => paramId === 684 && value === 1,
			});
			try {
				const { adapter, states, currentRawParams } = registerMock({
					host: '127.0.0.1',
					port,
					zip_control_mode: 'controller',
				});
				states.set(getDpPath('WP_BZ_akt'), { val: 5, ack: true, ts: 1, lc: 1, from: 'test' });
				states.set(getDpPath('Wamwassertemperatur_Ist'), { val: 50, ack: true, ts: 1, lc: 1, from: 'test' });
				states.set(getDpPath('Wamwassertemperatur_Soll'), { val: 50, ack: true, ts: 1, lc: 1, from: 'test' });
				states.set(getDpPath('hotWaterTemperatureHysteresis'), {
					val: 2,
					ack: true,
					ts: 1,
					lc: 1,
					from: 'test',
				});
				states.set(getDpPath('temperature_return'), { val: 30, ack: true, ts: 1, lc: 1, from: 'test' });
				states.set(getDpPath('temperature_target_return'), { val: 30, ack: true, ts: 1, lc: 1, from: 'test' });
				states.set(getDpPath('returnTemperatureHysteresis'), {
					val: 1.5,
					ack: true,
					ts: 1,
					lc: 1,
					from: 'test',
				});
				currentRawParams[158] = 0;
				currentRawParams[684] = 0;

				const activateId = `${adapter.namespace}.${getDpPath('Activate_Zip')}`;
				await handleActivateZip(adapter, activateId, 120);

				assert.ok(receivedWrites.some(w => w.paramId === 158 && w.value === 1));
				assert.ok(receivedWrites.some(w => w.paramId === 684 && w.value === 1));
				assert.ok(receivedWrites.some(w => w.paramId === 158 && w.value === 0));
				assert.equal(currentRawParams[158], 0);
				assert.equal(states.get(getDpPath('Activate_Zip'))?.val, false);
			} finally {
				await new Promise<void>(resolve => server.close(() => resolve()));
			}
		});

		it('allows overnight ZIP schedule windows (22:00-06:00) at 23:00 and 02:00', async () => {
			const { adapter, states } = registerMock({
				zip_control_mode: 'controller',
				zip_lWP_aktiv: false,
				motion_sensors_aktiv: true,
				motionSensors: [{ name: 'Bad', oid: 'hm.0.motion' }],
				zip_last_run_min: 600,
			});
			states.set(getDpPath('hotWaterCircPumpTimerTableSelected'), {
				val: 0,
				ack: true,
				ts: 1,
				lc: 1,
				from: 'test',
			});
			states.set(getDpPath('Zirkulation_MoSo_Start1'), {
				val: '22:00',
				ack: true,
				ts: 1,
				lc: 1,
				from: 'test',
			});
			states.set(getDpPath('Zirkulation_MoSo_End1'), { val: '06:00', ack: true, ts: 1, lc: 1, from: 'test' });

			const RealDate = globalThis.Date;
			let fakeNowMs = new RealDate(2026, 5, 15, 23, 0, 0).getTime();

			class MockDate extends RealDate {
				public constructor(...args: unknown[]) {
					if (args.length === 0) {
						super(fakeNowMs);
					} else {
						super(...(args as [number]));
					}
				}
				public static override now(): number {
					return fakeNowMs;
				}
			}

			globalThis.Date = MockDate as unknown as DateConstructor;
			try {
				await checkAndHandleMotionSensor(adapter, 'hm.0.motion', {
					val: true,
					ack: true,
					ts: fakeNowMs,
					lc: fakeNowMs,
					from: 'test',
				});
				assert.equal(states.get(getDpPath('Activate_Zip'))?.val, true);

				states.set(getDpPath('Activate_Zip'), { val: false, ack: true, ts: 0, lc: 0, from: 'test' });
				fakeNowMs = new RealDate(2026, 5, 16, 2, 0, 0).getTime();
				await checkAndHandleMotionSensor(adapter, 'hm.0.motion', {
					val: true,
					ack: true,
					ts: fakeNowMs,
					lc: fakeNowMs,
					from: 'test',
				});
				assert.equal(states.get(getDpPath('Activate_Zip'))?.val, true);

				states.set(getDpPath('Activate_Zip'), { val: false, ack: true, ts: 0, lc: 0, from: 'test' });
				fakeNowMs = new RealDate(2026, 5, 16, 12, 0, 0).getTime();
				await checkAndHandleMotionSensor(adapter, 'hm.0.motion', {
					val: true,
					ack: true,
					ts: fakeNowMs,
					lc: fakeNowMs,
					from: 'test',
				});
				assert.equal(states.get(getDpPath('Activate_Zip'))?.val, false);
			} finally {
				globalThis.Date = RealDate;
			}
		});
	});

	describe('notificationManager.ts & updateManager.ts — empty init, decoupled worker, composite keys, strict Telegram ack & update tracking', () => {
		it('delivers the first real error and first outage after starting with an empty history []', async () => {
			const ctx = registerMock({
				notification_bell: true,
				telegram_enabled: false,
			});

			await checkAndSendErrorNotifications(ctx.adapter, undefined, '[]');
			assert.equal(ctx.registerNotificationCalls.length, 0);

			const firstError = JSON.stringify([
				{ code: 701, beschreibung: 'Erster Fehler', datum: '01.01.2026 09:00', timestamp: 2000 },
			]);
			await checkAndSendErrorNotifications(ctx.adapter, '[]', firstError);
			assert.equal(ctx.registerNotificationCalls.length, 1);
			assert.match(ctx.registerNotificationCalls[0].message, /Erster Fehler/);
			assert.equal(ctx.adapter.lastKnownErrorTimestamp, 2000);

			await checkAndSendOutageNotifications(ctx.adapter, undefined, '[]');
			const firstOutage = JSON.stringify([
				{ code: 0, beschreibung: 'Störung Eins', datum: '01.01.2026 09:05', timestamp: 2100 },
			]);
			await checkAndSendOutageNotifications(ctx.adapter, '[]', firstOutage);
			assert.equal(ctx.registerNotificationCalls.length, 2);
			assert.match(ctx.registerNotificationCalls[1].message, /Störung Eins/);
			assert.equal(ctx.adapter.lastKnownOutageTimestamp, 2100);
		});

		it('decouples slow Telegram timeouts from polling when awaitDelivery is false and finishes serially in background', async () => {
			const ctx = registerMock({
				notification_bell: false,
				telegram_enabled: true,
				telegram_instance: 'telegram.0',
				telegram_timeout_ms: 60,
			});

			await checkAndSendErrorNotifications(ctx.adapter, undefined, '[]');

			ctx.sendToHook = () => {
				// Antwort bleibt bewusst aus -> läuft pro Nachricht in 60ms Timeout
			};

			const fiveErrors = JSON.stringify([
				{ code: 705, beschreibung: 'E5', datum: '01.01.2026 09:04', timestamp: 2005 },
				{ code: 704, beschreibung: 'E4', datum: '01.01.2026 09:03', timestamp: 2004 },
				{ code: 703, beschreibung: 'E3', datum: '01.01.2026 09:02', timestamp: 2003 },
				{ code: 702, beschreibung: 'E2', datum: '01.01.2026 09:01', timestamp: 2002 },
				{ code: 701, beschreibung: 'E1', datum: '01.01.2026 09:00', timestamp: 2001 },
			]);

			const startMs = Date.now();
			await checkAndSendErrorNotifications(ctx.adapter, '[]', fiveErrors, { awaitDelivery: false });
			const elapsedMs = Date.now() - startMs;

			// Rückkehr vor dem ersten 60ms Timeout (Polling wird nicht blockiert)
			assert.ok(elapsedMs < 50, `Expected non-blocking return (<50ms), took ${elapsedMs}ms`);

			await flushPendingNotifications(ctx.adapter);
			assert.equal(ctx.sendToCalls.length, 5);
		});

		it('sends separate notifications for distinct errors sharing the exact same timestamp (same poll and next poll)', async () => {
			const ctx = registerMock({
				notification_bell: true,
				telegram_enabled: false,
			});

			await checkAndSendErrorNotifications(ctx.adapter, undefined, '[]');

			const firstPoll = JSON.stringify([
				{ code: 701, beschreibung: 'Niederdruck', datum: '01.01.2026 09:00', timestamp: 2000 },
			]);
			await checkAndSendErrorNotifications(ctx.adapter, '[]', firstPoll);
			assert.equal(ctx.registerNotificationCalls.length, 1);

			// Zweiter Fehler mit exakt demselben Zeitstempel trifft im nächsten Poll ein
			const secondPoll = JSON.stringify([
				{ code: 702, beschreibung: 'Hochdruck', datum: '01.01.2026 09:00', timestamp: 2000 },
				{ code: 701, beschreibung: 'Niederdruck', datum: '01.01.2026 09:00', timestamp: 2000 },
			]);
			await checkAndSendErrorNotifications(ctx.adapter, firstPoll, secondPoll);
			assert.equal(ctx.registerNotificationCalls.length, 2);
			assert.match(ctx.registerNotificationCalls[0].message, /701/);
			assert.match(ctx.registerNotificationCalls[1].message, /702/);
		});

		it('delivers Telegram even when Notification Center fails and retries only the failed channel on unchanged history', async () => {
			const ctx = registerMock({
				notification_bell: true,
				telegram_enabled: true,
				telegram_instance: 'telegram.0',
				telegram_receiver: '123456',
			});

			const initialHistory = JSON.stringify([
				{ code: 700, beschreibung: 'Alt', datum: '01.01.2026 08:00', timestamp: 1000 },
			]);
			const newHistory = JSON.stringify([
				{ code: 701, beschreibung: 'Niederdruck', datum: '01.01.2026 09:00', timestamp: 2000 },
			]);

			await checkAndSendErrorNotifications(ctx.adapter, undefined, initialHistory);
			assert.equal(ctx.adapter.lastKnownErrorTimestamp, 1000);

			let failBell = true;
			ctx.registerNotificationHook = () => {
				if (failBell) {
					throw new Error('Notification Center offline');
				}
			};

			await checkAndSendErrorNotifications(ctx.adapter, initialHistory, newHistory);

			assert.equal(ctx.registerNotificationCalls.length, 1);
			assert.equal(ctx.sendToCalls.length, 1);
			assert.equal(ctx.sendToCalls[0].instance, 'telegram.0');
			assert.equal(ctx.adapter.lastKnownErrorTimestamp, 1000);

			failBell = false;
			await checkAndSendErrorNotifications(ctx.adapter, newHistory, newHistory);

			assert.equal(ctx.registerNotificationCalls.length, 2);
			assert.equal(ctx.sendToCalls.length, 1);
			assert.equal(ctx.adapter.lastKnownErrorTimestamp, 2000);
		});

		it('does not treat negative Telegram responses, empty {}, or timeouts as confirmed delivery and retries cleanly', async () => {
			const ctx = registerMock({
				notification_bell: false,
				telegram_enabled: true,
				telegram_instance: 'telegram.0',
				telegram_timeout_ms: 80,
			});

			const initErr = JSON.stringify([
				{ code: 700, beschreibung: 'Alt', datum: '01.01.2026 08:00', timestamp: 1000 },
			]);
			const newErr = JSON.stringify([
				{ code: 702, beschreibung: 'Hochdruck', datum: '01.01.2026 09:00', timestamp: 2000 },
			]);

			await checkAndSendErrorNotifications(ctx.adapter, undefined, initErr);

			let mode: 'error' | 'empty_obj' | 'ok' = 'error';
			ctx.sendToHook = (_inst, _cmd, _msg, cb) => {
				if (mode === 'error') {
					cb?.({ error: 'Chat not found' });
				} else if (mode === 'empty_obj') {
					cb?.({});
				} else {
					cb?.({ sent: 1 });
				}
			};

			await checkAndSendErrorNotifications(ctx.adapter, initErr, newErr);
			assert.equal(ctx.sendToCalls.length, 1);
			assert.equal(ctx.adapter.lastKnownErrorTimestamp, 1000);

			// Leeres Antwortobjekt {} ohne positives Merkmal gilt als unbestätigt
			mode = 'empty_obj';
			await checkAndSendErrorNotifications(ctx.adapter, newErr, newErr);
			assert.equal(ctx.sendToCalls.length, 2);
			assert.equal(ctx.adapter.lastKnownErrorTimestamp, 1000);

			// Erst bei positiver Bestätigung ({ sent: 1 }) wird lastKnownErrorTimestamp fortgeschrieben
			mode = 'ok';
			await checkAndSendErrorNotifications(ctx.adapter, newErr, newErr);
			assert.equal(ctx.sendToCalls.length, 3);
			assert.equal(ctx.adapter.lastKnownErrorTimestamp, 2000);
		});

		it('does not mark firmware update version as notified when Telegram fails and retries only unconfirmed channels', async () => {
			// eslint-disable-next-line @typescript-eslint/no-require-imports
			const httpsMod = require('node:https') as { request: typeof https.request };
			const origRequest = httpsMod.request;

			httpsMod.request = ((
				url: string,
				_opts: unknown,
				cb?: (
					res: EventEmitter & {
						statusCode?: number;
						headers: Record<string, string>;
						resume: () => void;
						destroy: () => void;
					},
				) => void,
			) => {
				const req = new EventEmitter() as EventEmitter & {
					end: () => void;
					destroy: () => void;
				};
				req.destroy = () => undefined;
				req.end = () => {
					const res = new EventEmitter() as EventEmitter & {
						statusCode?: number;
						headers: Record<string, string>;
						resume: () => void;
						destroy: () => void;
					};
					res.statusCode = 200;
					res.headers = String(url).includes('softwareID=')
						? { 'content-disposition': 'attachment; filename="V2.89.1.zip"' }
						: {};
					res.resume = () => undefined;
					res.destroy = () => undefined;
					cb?.(res);
					if (String(url).includes('changeLog=')) {
						res.emit('data', Buffer.from('Bugfix V2.89.1', 'utf8'));
						res.emit('end');
					}
				};
				return req as unknown as ReturnType<typeof https.request>;
			}) as unknown as typeof https.request;

			try {
				const ctx = registerMock({
					update_check_active: true,
					update_check_notification: true,
					update_check_telegram: true,
					telegram_instance: 'telegram.0',
				});
				ctx.states.set(getDpPath('firmware'), {
					val: 'V2.88.1',
					ack: true,
					ts: Date.now(),
					lc: Date.now(),
					from: 'test',
				});

				// 1. Lauf: Glocke bestätigt, Telegram meldet Chat not found -> Version darf NICHT als komplett gemeldet gelten
				let telegramResult: Record<string, unknown> = { error: 'Chat not found' };
				ctx.sendToHook = (_inst, _cmd, _msg, cb) => cb?.(telegramResult);

				await checkFirmwareUpdate(ctx.adapter);
				assert.equal(ctx.registerNotificationCalls.length, 1);
				assert.equal(ctx.sendToCalls.length, 1);
				assert.equal(ctx.states.get('hidden.update_manager.last_notified_version'), undefined);

				// 2. Lauf: Telegram liefert leeres {} -> immer noch unbestätigt, Glocke wird NICHT doppelt gesendet
				telegramResult = {};
				await checkFirmwareUpdate(ctx.adapter);
				assert.equal(ctx.registerNotificationCalls.length, 1);
				assert.equal(ctx.sendToCalls.length, 2);
				assert.equal(ctx.states.get('hidden.update_manager.last_notified_version'), undefined);

				// 3. Lauf: Telegram bestätigt { sent: 1 } -> Version wird jetzt als vollständig gemeldet gespeichert
				telegramResult = { sent: 1 };
				await checkFirmwareUpdate(ctx.adapter);
				assert.equal(ctx.registerNotificationCalls.length, 1);
				assert.equal(ctx.sendToCalls.length, 3);
				assert.equal(ctx.states.get('hidden.update_manager.last_notified_version')?.val, 'V2.89.1');

				// 4. Lauf: Alle Kanäle bestätigt -> kein weiterer Versand
				await checkFirmwareUpdate(ctx.adapter);
				assert.equal(ctx.registerNotificationCalls.length, 1);
				assert.equal(ctx.sendToCalls.length, 3);
			} finally {
				httpsMod.request = origRequest;
			}
		});

		it('keeps an older pending alarm in the FIFO queue when a newer error arrives instead of displacing it', async () => {
			const ctx = registerMock({
				notification_bell: true,
				telegram_enabled: false,
			});

			const initErr = JSON.stringify([
				{ code: 700, beschreibung: 'Alt', datum: '01.01.2026 08:00', timestamp: 1000 },
			]);
			const err1 = JSON.stringify([
				{ code: 701, beschreibung: 'Fehler Eins', datum: '01.01.2026 09:00', timestamp: 2000 },
			]);
			const err2 = JSON.stringify([
				{ code: 702, beschreibung: 'Fehler Zwei', datum: '01.01.2026 09:05', timestamp: 3000 },
				{ code: 701, beschreibung: 'Fehler Eins', datum: '01.01.2026 09:00', timestamp: 2000 },
			]);

			await checkAndSendErrorNotifications(ctx.adapter, undefined, initErr);

			let failBell = true;
			ctx.registerNotificationHook = () => {
				if (failBell) {
					throw new Error('Temporary bell error');
				}
			};

			await checkAndSendErrorNotifications(ctx.adapter, initErr, err1);
			assert.equal(ctx.registerNotificationCalls.length, 1);
			assert.equal(ctx.adapter.lastKnownErrorTimestamp, 1000);

			failBell = false;
			await checkAndSendErrorNotifications(ctx.adapter, err1, err2);

			assert.equal(ctx.registerNotificationCalls.length, 3);
			assert.match(ctx.registerNotificationCalls[1].message, /Fehler Eins/);
			assert.match(ctx.registerNotificationCalls[2].message, /Fehler Zwei/);
			assert.equal(ctx.adapter.lastKnownErrorTimestamp, 3000);
		});

		it('persists flow cooldown on first partial Telegram confirmation even when Bell fails all retries', async () => {
			const ctx = registerMock({
				notification_bell: true,
				telegram_enabled: true,
				telegram_instance: 'telegram.0',
			});

			const initOutage = JSON.stringify([
				{ code: 11, beschreibung: 'Durchfluss alt', datum: '01.01.2026 08:00', timestamp: 1000 },
			]);
			const flow1 = JSON.stringify([
				{ code: 11, beschreibung: 'Durchfluss eins', datum: '01.01.2026 09:00', timestamp: 2000 },
			]);
			const flow2 = JSON.stringify([
				{ code: 11, beschreibung: 'Durchfluss zwei', datum: '01.01.2026 09:10', timestamp: 3000 },
				{ code: 11, beschreibung: 'Durchfluss eins', datum: '01.01.2026 09:00', timestamp: 2000 },
			]);

			await checkAndSendOutageNotifications(ctx.adapter, undefined, initOutage);
			ctx.registerNotificationHook = () => {
				throw new Error('Bell permanently unavailable');
			};

			await checkAndSendOutageNotifications(ctx.adapter, initOutage, flow1);
			assert.equal(ctx.sendToCalls.length, 1);
			assert.ok(ctx.adapter.lastFlowNotificationTime && ctx.adapter.lastFlowNotificationTime > 0);

			await checkAndSendOutageNotifications(ctx.adapter, flow1, flow1);
			await checkAndSendOutageNotifications(ctx.adapter, flow1, flow1);
			assert.equal(ctx.registerNotificationCalls.length, 3);
			assert.equal(ctx.sendToCalls.length, 1);
			assert.equal(ctx.adapter.lastKnownOutageTimestamp, 2000);

			await checkAndSendOutageNotifications(ctx.adapter, flow1, flow2);
			assert.equal(ctx.sendToCalls.length, 1);
			assert.equal(ctx.adapter.lastKnownOutageTimestamp, 3000);
		});

		it('gives up after 3 failed outage delivery attempts and advances timestamp', async () => {
			const ctx = registerMock({
				notification_bell: true,
				telegram_enabled: false,
			});

			const initOutage = JSON.stringify([
				{ code: 0, beschreibung: 'Störung alt', datum: '01.01.2026 08:00', timestamp: 1000 },
			]);
			const newOutage = JSON.stringify([
				{ code: 0, beschreibung: 'Störung neu', datum: '01.01.2026 09:00', timestamp: 2000 },
			]);

			await checkAndSendOutageNotifications(ctx.adapter, undefined, initOutage);
			ctx.registerNotificationHook = () => {
				throw new Error('Permanent failure');
			};

			await checkAndSendOutageNotifications(ctx.adapter, initOutage, newOutage);
			assert.equal(ctx.adapter.lastKnownOutageTimestamp, 1000);

			await checkAndSendOutageNotifications(ctx.adapter, newOutage, newOutage);
			assert.equal(ctx.adapter.lastKnownOutageTimestamp, 1000);

			await checkAndSendOutageNotifications(ctx.adapter, newOutage, newOutage);
			assert.equal(ctx.registerNotificationCalls.length, 3);
			assert.equal(ctx.adapter.lastKnownOutageTimestamp, 2000);

			await checkAndSendOutageNotifications(ctx.adapter, newOutage, newOutage);
			assert.equal(ctx.registerNotificationCalls.length, 3);
		});
	});

	describe('objectManager.ts & virtualStates.ts — dynamic tree protection, custom factors & status strings', () => {
		it('preserves Information.18_HeatingCircuits, hidden, and Custom during startup cleanup', async () => {
			const { adapter, objects } = registerMock({
				sync_temperature_hot_gas: false,
			});

			const ns = adapter.namespace;
			objects[`${ns}.Information.18_HeatingCircuits`] = {
				_id: `${ns}.Information.18_HeatingCircuits`,
				type: 'channel',
				common: { name: 'Heating Circuits' },
				native: {},
			};
			objects[`${ns}.Information.18_HeatingCircuits.Wohnzimmer.return_temp`] = {
				_id: `${ns}.Information.18_HeatingCircuits.Wohnzimmer.return_temp`,
				type: 'state',
				common: { name: 'RL', type: 'number', role: 'value.temperature', read: true, write: false },
				native: {},
			};
			objects[`${ns}.hidden.cop_buckets.last_raw_power`] = {
				_id: `${ns}.hidden.cop_buckets.last_raw_power`,
				type: 'state',
				common: { name: 'Power', type: 'number', role: 'value', read: true, write: false },
				native: {},
			};
			objects[`${ns}.Information.01_Temperatures.temperature_hot_gas`] = {
				_id: `${ns}.Information.01_Temperatures.temperature_hot_gas`,
				type: 'state',
				common: { name: 'Hot gas', type: 'number', role: 'value.temperature', read: true, write: false },
				native: {},
			};

			await cleanupStates(adapter, objects);
			await cleanupEmptyFolders(adapter, objects);

			assert.ok(objects[`${ns}.Information.18_HeatingCircuits.Wohnzimmer.return_temp`]);
			assert.ok(objects[`${ns}.hidden.cop_buckets.last_raw_power`]);
			assert.equal(objects[`${ns}.Information.01_Temperatures.temperature_hot_gas`], undefined);
		});

		it('detects custom naming collisions on creation and prevents duplicate overwrite during polling', async () => {
			const { adapter, objects, states, logs, extendObjectCalls } = registerMock({
				custom_states: [
					{
						active: true,
						luxId: 10,
						source: 'value',
						name: 'WW Vorlauf',
						type: 'number',
						factor: 0.1,
						unit: '°C',
					},
					{
						active: true,
						luxId: 11,
						source: 'value',
						name: 'WW_Vorlauf',
						type: 'number',
						factor: 0.1,
						unit: '°C',
					},
				],
			});

			await ensureCustomObjectsExist(adapter, objects);
			assert.ok(logs.some(l => l.level === 'warn' && l.message.includes('Naming collision')));
			assert.equal(
				(objects[`${adapter.namespace}.Custom.WW_Vorlauf`]?.native as Record<string, unknown>)?.luxId,
				10,
			);
			assert.equal(extendObjectCalls.length, 0);

			await ensureCustomObjectsExist(adapter, objects);
			assert.equal(extendObjectCalls.length, 0);

			const rawValues: number[] = [];
			rawValues[10] = 250;
			rawValues[11] = 800;
			await updateCustomStates(adapter, rawValues, []);

			assert.equal(states.get('Custom.WW_Vorlauf')?.val, 25);
		});

		it('parses German comma and fraction custom factors into finite native.factor values', async () => {
			const { adapter, objects, states } = registerMock({
				custom_states: [
					{
						active: true,
						luxId: 10,
						source: 'value',
						name: 'Temp Komma',
						type: 'number',
						factor: '0,1',
						unit: '°C',
					},
					{
						active: true,
						luxId: 56,
						source: 'value',
						name: 'Stunden Bruch',
						type: 'number',
						factor: '1/3600',
						unit: 'h',
					},
				],
			});

			await ensureCustomObjectsExist(adapter, objects);
			const commaFactor = (objects[`${adapter.namespace}.Custom.Temp_Komma`]?.native as Record<string, unknown>)
				?.factor;
			const fracFactor = (objects[`${adapter.namespace}.Custom.Stunden_Bruch`]?.native as Record<string, unknown>)
				?.factor;

			assert.equal(commaFactor, 0.1);
			assert.equal(typeof fracFactor, 'number');
			assert.ok(Number.isFinite(fracFactor));
			assert.ok(Math.abs(Number(fracFactor) - 1 / 3600) < 1e-12);

			const rawValues: number[] = [];
			rawValues[10] = 255;
			rawValues[56] = 7200;
			await updateCustomStates(adapter, rawValues, []);

			assert.equal(states.get('Custom.Temp_Komma')?.val, 25.5);
			assert.equal(states.get('Custom.Stunden_Bruch')?.val, 2);
		});

		it('maps opStateHotWaterString to Aufheizen when BUPout (index 38) is active and Temp. OK when idle', async () => {
			const { adapter, states } = registerMock({ language: 'de' });
			const dpHotWater = getDpPath('opStateHotWaterString');
			adapter.createdStates.add(dpHotWater);

			const rawValues: number[] = [];
			rawValues[38] = 1;
			rawValues[124] = 1;
			await updateStatusStrings(adapter, rawValues, []);
			assert.equal(states.get(dpHotWater)?.val, 'Aufheizen');

			rawValues[38] = 0;
			await updateStatusStrings(adapter, rawValues, []);
			assert.equal(states.get(dpHotWater)?.val, 'Temp. OK');
		});
	});

	describe('copManager.ts — outage safety, live power accuracy, quality/freshness checks & cycle resets', () => {
		it('treats 1000 -> missing -> 1001 kWh as 1 kWh instead of 1001 kWh', async () => {
			const { adapter, states, foreignStates } = registerMock({
				cop_calculation_active: true,
				cop_source_power: 'external',
				cop_oid_power_total: 'shelly.0.energy',
				cop_source_thermal: 'internal',
			});

			foreignStates.set('shelly.0.energy', { val: 1000, ack: true, ts: 1, lc: 1, from: 'test' });
			states.set(getDpPath('thermalenergy_heating'), { val: 500, ack: true, ts: 1, lc: 1, from: 'test' });
			states.set(getDpPath('thermalenergy_total'), { val: 500, ack: true, ts: 1, lc: 1, from: 'test' });

			await processCopData(adapter, '0');

			foreignStates.set('shelly.0.energy', { val: null, ack: true, ts: 2, lc: 2, from: 'test' });
			await processCopData(adapter, '0');

			foreignStates.set('shelly.0.energy', { val: 1001, ack: true, ts: 3, lc: 3, from: 'test' });
			states.set(getDpPath('thermalenergy_heating'), { val: 504, ack: true, ts: 3, lc: 3, from: 'test' });
			states.set(getDpPath('thermalenergy_total'), { val: 504, ack: true, ts: 3, lc: 3, from: 'test' });
			await processCopData(adapter, '0');

			assert.equal(states.get('hidden.cop_buckets.Heating_power_absolute')?.val, 1);
			assert.equal(states.get('hidden.cop_buckets.Heating_thermal_absolute')?.val, 4);
		});

		it('repairs malformed JSON objects/null in history_7d and still advances last_date', async () => {
			const { adapter, states } = registerMock({
				cop_calculation_active: true,
				cop_source_power: 'internal',
				cop_source_thermal: 'internal',
			});

			states.set(getDpPath('energy_total'), { val: 100, ack: true, ts: 1, lc: 1, from: 'test' });
			states.set(getDpPath('thermalenergy_total'), { val: 400, ack: true, ts: 1, lc: 1, from: 'test' });
			await processCopData(adapter, '0');

			states.set('hidden.cop_buckets.last_date', {
				val: '2020-01-01',
				ack: true,
				ts: 1,
				lc: 1,
				from: 'test',
			});
			states.set('hidden.cop_buckets.Total_history_7d', { val: '{}', ack: true, ts: 1, lc: 1, from: 'test' });
			states.set('hidden.cop_buckets.Heating_history_7d', {
				val: 'null',
				ack: true,
				ts: 1,
				lc: 1,
				from: 'test',
			});

			await processCopData(adapter, '0');

			const lastDate = states.get('hidden.cop_buckets.last_date')?.val;
			assert.notEqual(lastDate, '2020-01-01');
			const parsedTotal: unknown = JSON.parse(String(states.get('hidden.cop_buckets.Total_history_7d')?.val));
			const parsedHeating: unknown = JSON.parse(String(states.get('hidden.cop_buckets.Heating_history_7d')?.val));
			assert.equal(Array.isArray(parsedTotal), true);
			assert.equal(Array.isArray(parsedHeating), true);
		});

		it('rolls back both buckets and earlier references when a later reference commit fails', async () => {
			const ctx = registerMock({
				cop_calculation_active: true,
				cop_source_power: 'external',
				cop_oid_power_total: 'shelly.0.energy',
				cop_source_thermal: 'internal',
			});

			ctx.foreignStates.set('shelly.0.energy', { val: 1000, ack: true, ts: 1, lc: 1, from: 'test' });
			ctx.states.set(getDpPath('thermalenergy_heating'), { val: 500, ack: true, ts: 1, lc: 1, from: 'test' });
			ctx.states.set(getDpPath('thermalenergy_total'), { val: 500, ack: true, ts: 1, lc: 1, from: 'test' });
			await processCopData(ctx.adapter, '0');

			ctx.foreignStates.set('shelly.0.energy', { val: 1001, ack: true, ts: 2, lc: 2, from: 'test' });
			ctx.states.set(getDpPath('thermalenergy_heating'), { val: 504, ack: true, ts: 2, lc: 2, from: 'test' });
			ctx.states.set(getDpPath('thermalenergy_total'), { val: 504, ack: true, ts: 2, lc: 2, from: 'test' });

			let failOnce = true;
			ctx.setStateHook = (id: string) => {
				if (failOnce && id === 'hidden.cop_buckets.last_raw_thermal') {
					failOnce = false;
					throw new Error('Simulated DB error on later reference');
				}
			};

			await processCopData(ctx.adapter, '0');

			assert.equal(ctx.states.get('hidden.cop_buckets.Heating_power_absolute')?.val, 0);
			assert.equal(ctx.states.get('hidden.cop_buckets.Total_power_absolute')?.val, 0);
			assert.equal(ctx.states.get('hidden.cop_buckets.last_raw_power')?.val, 1000);
			assert.equal(ctx.states.get('hidden.cop_buckets.last_raw_thermal')?.val, 500);

			await processCopData(ctx.adapter, '0');
			assert.equal(ctx.states.get('hidden.cop_buckets.Heating_power_absolute')?.val, 1);
			assert.equal(ctx.states.get('hidden.cop_buckets.Total_power_absolute')?.val, 1);
			assert.equal(ctx.states.get('hidden.cop_buckets.Heating_thermal_absolute')?.val, 4);
			assert.equal(ctx.states.get('hidden.cop_buckets.last_raw_power')?.val, 1001);
			assert.equal(ctx.states.get('hidden.cop_buckets.last_raw_thermal')?.val, 504);
		});

		it('preserves small Watt values (20 W) without kW heuristic, ignores bad-quality external power, and decouples optional sensor errors from cost processing', async () => {
			const ctx = registerMock({
				cop_calculation_active: true,
				cop_cost_active: true,
				cop_price_source: 'fixed',
				cop_price_fixed_eur: 0.3,
				cop_source_power: 'internal',
				cop_source_thermal: 'internal',
				pv_wp_power_dp: 'shelly.0.wp_power',
				pv_wp_power_unit: 'W',
			});

			const now = Date.now();
			const energyTotalDp = getDpPath('energy_total');
			const thermalTotalDp = getDpPath('thermalenergy_total');
			const costTodayDp = getDpPath('cost_total_today');
			if (costTodayDp) {
				ctx.adapter.createdStates.add(costTodayDp);
			}

			ctx.states.set(getDpPath('VD1out'), { val: false, ack: true, ts: now, lc: now, from: 'test' });
			ctx.states.set(getDpPath('current_power_consumption'), {
				val: 20,
				ack: true,
				ts: now,
				lc: now,
				from: 'test',
			});
			ctx.states.set(energyTotalDp, { val: 100, ack: true, ts: now, lc: now, from: 'test' });
			ctx.states.set(thermalTotalDp, { val: 400, ack: true, ts: now, lc: now, from: 'test' });
			ctx.states.set('hidden.cop_buckets.Total_power_absolute', {
				val: 100,
				ack: true,
				ts: now,
				lc: now,
				from: 'test',
			});
			ctx.states.set('hidden.cop_buckets.Total_thermal_absolute', {
				val: 400,
				ack: true,
				ts: now,
				lc: now,
				from: 'test',
			});
			ctx.foreignStates.set('shelly.0.wp_power', {
				val: 2000,
				ack: true,
				q: 0x40,
				ts: now,
				lc: now,
				from: 'test',
			});

			await processCopData(ctx.adapter, '5');
			assert.equal(ctx.states.get('Information.16_Efficiency.Live.live_electrical_power')?.val, 20);
			assert.equal(ctx.states.get(costTodayDp)?.val, 0);

			ctx.getForeignStateHook = (id: string) => {
				if (id === 'shelly.0.wp_power') {
					throw new Error('Optional sensor read timeout');
				}
			};
			ctx.states.set(getDpPath('VD1out'), { val: true, ack: true, ts: now, lc: now, from: 'test' });
			ctx.states.set(getDpPath('current_power_consumption'), {
				val: 1000,
				ack: true,
				ts: now,
				lc: now,
				from: 'test',
			});
			ctx.states.set(energyTotalDp, { val: 102, ack: true, ts: now, lc: now, from: 'test' });
			ctx.states.set(thermalTotalDp, { val: 408, ack: true, ts: now, lc: now, from: 'test' });

			await processCopData(ctx.adapter, '0');
			assert.equal(ctx.states.get('Information.16_Efficiency.Live.live_electrical_power')?.val, 1000);
			assert.equal(ctx.states.get(costTodayDp)?.val, 0.6);
		});

		it('ignores stale internal power reading (3720s old) in favor of fresh meter-derived power', async () => {
			const ctx = registerMock({
				cop_calculation_active: true,
				cop_source_power: 'internal',
				cop_source_thermal: 'internal',
			});

			const RealDateNow = Date.now;
			let fakeNow = 1_700_000_000_000;
			Date.now = () => fakeNow;

			try {
				ctx.states.set(getDpPath('VD1out'), { val: true, ack: true, ts: fakeNow, lc: fakeNow, from: 'test' });
				// 3720 Sekunden alter interner Leistungswert -> muss verworfen werden
				ctx.states.set(getDpPath('current_power_consumption'), {
					val: 1000,
					ack: true,
					ts: fakeNow - 3_720_000,
					lc: fakeNow - 3_720_000,
					from: 'test',
				});
				ctx.states.set(getDpPath('current_heat_output'), {
					val: 1000,
					ack: true,
					ts: fakeNow - 3_720_000,
					lc: fakeNow - 3_720_000,
					from: 'test',
				});
				ctx.states.set(getDpPath('energy_total'), {
					val: 100.0,
					ack: true,
					ts: fakeNow,
					lc: fakeNow,
					from: 'test',
				});
				ctx.states.set(getDpPath('thermalenergy_total'), {
					val: 400.0,
					ack: true,
					ts: fakeNow,
					lc: fakeNow,
					from: 'test',
				});

				await processCopData(ctx.adapter, '0');

				fakeNow += 120_000;
				ctx.states.set(getDpPath('energy_total'), {
					val: 100.1,
					ack: true,
					ts: fakeNow,
					lc: fakeNow,
					from: 'test',
				});
				ctx.states.set(getDpPath('thermalenergy_total'), {
					val: 400.1,
					ack: true,
					ts: fakeNow,
					lc: fakeNow,
					from: 'test',
				});
				await processCopData(ctx.adapter, '0');

				assert.equal(ctx.states.get('Information.16_Efficiency.Live.live_electrical_power')?.val, 3000);
				assert.equal(ctx.states.get('Information.16_Efficiency.Live.live_thermal_power')?.val, 3000);
				const quality = JSON.parse(
					String(ctx.states.get('Information.16_Efficiency.Live.live_quality_json')?.val),
				) as { electrical: { method: string }; thermal: { method: string } };
				assert.equal(quality.electrical.method, 'estimated_meter');
				assert.equal(quality.thermal.method, 'estimated_meter');
			} finally {
				Date.now = RealDateNow;
			}
		});

		it('averages coarse meter impulses over real impulse window (3000 W instead of 12000 W), handles 0 W fallback while running, and resets cache on cycle change', async () => {
			const ctx = registerMock({
				cop_calculation_active: true,
				cop_source_power: 'internal',
				cop_source_thermal: 'internal',
			});

			const RealDateNow = Date.now;
			let fakeNow = 1_700_000_000_000;
			Date.now = () => fakeNow;

			try {
				ctx.states.set(getDpPath('VD1out'), { val: true, ack: true, ts: fakeNow, lc: fakeNow, from: 'test' });
				ctx.states.set(getDpPath('current_power_consumption'), {
					val: 0,
					ack: true,
					ts: fakeNow,
					lc: fakeNow,
					from: 'test',
				});
				ctx.states.set(getDpPath('current_heat_output'), {
					val: 0,
					ack: true,
					ts: fakeNow,
					lc: fakeNow,
					from: 'test',
				});
				ctx.states.set(getDpPath('energy_total'), {
					val: 100.0,
					ack: true,
					ts: fakeNow,
					lc: fakeNow,
					from: 'test',
				});
				ctx.states.set(getDpPath('thermalenergy_total'), {
					val: 400.0,
					ack: true,
					ts: fakeNow,
					lc: fakeNow,
					from: 'test',
				});

				await processCopData(ctx.adapter, '0');

				for (const step of [30_000, 30_000, 30_000]) {
					fakeNow += step;
					await processCopData(ctx.adapter, '0');
				}

				fakeNow += 30_000;
				ctx.states.set(getDpPath('energy_total'), {
					val: 100.04,
					ack: true,
					ts: fakeNow,
					lc: fakeNow,
					from: 'test',
				});
				ctx.states.set(getDpPath('thermalenergy_total'), {
					val: 400.1,
					ack: true,
					ts: fakeNow,
					lc: fakeNow,
					from: 'test',
				});
				await processCopData(ctx.adapter, '0');

				assert.equal(ctx.states.get('Information.16_Efficiency.Live.live_electrical_power')?.val, 1200);
				assert.equal(ctx.states.get('Information.16_Efficiency.Live.live_thermal_power')?.val, 3000);
				assert.equal(ctx.states.get('Information.16_Efficiency.Live.live_cop')?.val, 2.5);

				const quality = JSON.parse(
					String(ctx.states.get('Information.16_Efficiency.Live.live_quality_json')?.val),
				) as {
					electrical: { method: string; windowSec: number };
					thermal: { method: string; windowSec: number };
				};
				assert.equal(quality.electrical.method, 'estimated_meter');
				assert.equal(quality.thermal.method, 'estimated_meter');
				assert.equal(quality.thermal.windowSec, 120);

				fakeNow += 30_000;
				ctx.states.set(getDpPath('VD1out'), { val: false, ack: true, ts: fakeNow, lc: fakeNow, from: 'test' });
				await processCopData(ctx.adapter, '5');
				assert.equal(ctx.states.get('Information.16_Efficiency.Live.live_thermal_power')?.val, 0);

				fakeNow += 30_000;
				ctx.states.set(getDpPath('VD1out'), { val: true, ack: true, ts: fakeNow, lc: fakeNow, from: 'test' });
				await processCopData(ctx.adapter, '0');
				assert.equal(ctx.states.get('Information.16_Efficiency.Live.live_thermal_power')?.val, null);
				assert.equal(ctx.states.get('Information.16_Efficiency.Live.live_electrical_power')?.val, null);
			} finally {
				Date.now = RealDateNow;
			}
		});
	});

	describe('virtualStates.ts — energy sum reset handling', () => {
		it('updates total energy after a genuine meter reset and debounces transient 0 drops', async () => {
			const { adapter, states } = registerMock();
			states.set(getDpPath('energy_heating'), { val: 1, ack: true, ts: 1, lc: 1, from: 'test' });
			states.set(getDpPath('energy_warmwater'), { val: 1, ack: true, ts: 1, lc: 1, from: 'test' });
			states.set(getDpPath('energy_total'), { val: 1000, ack: true, ts: 1, lc: 1, from: 'test' });

			await calculateTotalEnergy(adapter);
			assert.equal(states.get(getDpPath('energy_total'))?.val, 2);

			states.set(getDpPath('energy_heating'), { val: 0, ack: true, ts: 2, lc: 2, from: 'test' });
			states.set(getDpPath('energy_warmwater'), { val: 0, ack: true, ts: 2, lc: 2, from: 'test' });

			await calculateTotalEnergy(adapter);
			assert.equal(states.get(getDpPath('energy_total'))?.val, 2);
			await calculateTotalEnergy(adapter);
			assert.equal(states.get(getDpPath('energy_total'))?.val, 2);
			await calculateTotalEnergy(adapter);
			assert.equal(states.get(getDpPath('energy_total'))?.val, 0);
		});
	});

	describe('heatingCircuitManager.ts — stable heating state, debouncing, quality/deletion & reserved global IDs', () => {
		it('keeps is_stable_heating true and coalesces rapid foreign sensor updates into one publish', async function (this: {
			timeout?: (ms: number) => void;
		}) {
			this.timeout?.(5000);
			const ctx = registerMock({
				heating_circuits_enabled: true,
				hc_stabilize_minutes: 5,
				hc_target_spread: 5,
				hc_pipe_inner_diameter_mm: 12,
				heating_circuits: [
					{
						enabled: true,
						name: 'Wohnzimmer',
						returnDp: 'mqtt.0.rl_wz',
						lengthM: 60,
						currentFlowLpm: 2,
					},
				],
			});

			const initNow = Date.now();
			ctx.foreignStates.set('mqtt.0.rl_wz', { val: 28, ack: true, ts: initNow, lc: initNow, from: 'test' });
			const manager = new HeatingCircuitManager(ctx.adapter);
			try {
				await manager.init();

				await manager.onHeatpumpPoll(0, true, 34, 29);
				(manager as unknown as { heatingStartTs: number }).heatingStartTs = Date.now() - 25 * 60_000;
				await manager.onHeatpumpPoll(0, true, 34, 29);
				assert.equal(ctx.states.get('Information.18_HeatingCircuits.is_stable_heating')?.val, true);

				let summaryWrites = 0;
				ctx.setStateHook = (id: string) => {
					if (id === 'Information.18_HeatingCircuits.circuits_summary_json') {
						summaryWrites++;
					}
				};

				const now = Date.now();
				await Promise.all([
					manager.handleForeignStateChange('mqtt.0.rl_wz', {
						val: 28.1,
						ack: true,
						ts: now,
						lc: now,
						from: 'test',
					}),
					manager.handleForeignStateChange('mqtt.0.rl_wz', {
						val: 28.2,
						ack: true,
						ts: now,
						lc: now,
						from: 'test',
					}),
					manager.handleForeignStateChange('mqtt.0.rl_wz', {
						val: 28.3,
						ack: true,
						ts: now,
						lc: now,
						from: 'test',
					}),
					manager.handleForeignStateChange('mqtt.0.rl_wz', {
						val: 28.4,
						ack: true,
						ts: now,
						lc: now,
						from: 'test',
					}),
					manager.handleForeignStateChange('mqtt.0.rl_wz', {
						val: 28.5,
						ack: true,
						ts: now,
						lc: now,
						from: 'test',
					}),
				]);

				assert.equal(summaryWrites, 1);
				assert.equal(ctx.states.get('Information.18_HeatingCircuits.is_stable_heating')?.val, true);
				assert.equal(ctx.states.get('Information.18_HeatingCircuits.Wohnzimmer.return_temp')?.val, 28.5);
			} finally {
				manager.dispose();
			}
		});

		it('rejects bad-quality return values (q=0x40) and invalidates live values on deletion (state=null) while preserving stable snapshots', async function (this: {
			timeout?: (ms: number) => void;
		}) {
			this.timeout?.(5000);
			const ctx = registerMock({
				heating_circuits_enabled: true,
				hc_stabilize_minutes: 5,
				heating_circuits: [{ enabled: true, name: 'Wohnzimmer', returnDp: 'mqtt.0.rl_wz', lengthM: 60 }],
			});

			const now = Date.now();
			ctx.foreignStates.set('mqtt.0.rl_wz', { val: 27, ack: true, ts: now, lc: now, from: 'test' });
			const manager = new HeatingCircuitManager(ctx.adapter);
			try {
				await manager.init();
				await manager.onHeatpumpPoll(0, true, 32, 27);
				(manager as unknown as { heatingStartTs: number }).heatingStartTs = now - 20 * 60_000;
				await manager.onHeatpumpPoll(0, true, 32, 27);

				assert.equal(ctx.states.get('Information.18_HeatingCircuits.Wohnzimmer.return_temp')?.val, 27);
				assert.equal(ctx.states.get('Information.18_HeatingCircuits.Wohnzimmer.stable_return_temp')?.val, 27);

				// Fehlerqualität q=0x40 (90 °C) darf weder 90 °C noch Spreizung -58 K erzeugen
				await manager.handleForeignStateChange('mqtt.0.rl_wz', {
					val: 90,
					ack: true,
					q: 0x40,
					ts: Date.now(),
					lc: Date.now(),
					from: 'test',
				});
				assert.equal(ctx.states.get('Information.18_HeatingCircuits.Wohnzimmer.return_temp')?.val, null);
				assert.equal(ctx.states.get('Information.18_HeatingCircuits.Wohnzimmer.spread')?.val, null);
				assert.equal(ctx.states.get('Information.18_HeatingCircuits.Wohnzimmer.stable_return_temp')?.val, 27);

				// Wieder gültiger Wert, danach Löschereignis (state = null)
				await manager.handleForeignStateChange('mqtt.0.rl_wz', {
					val: 27.5,
					ack: true,
					ts: Date.now(),
					lc: Date.now(),
					from: 'test',
				});
				assert.equal(ctx.states.get('Information.18_HeatingCircuits.Wohnzimmer.return_temp')?.val, 27.5);

				await manager.handleForeignStateChange('mqtt.0.rl_wz', null);
				assert.equal(ctx.states.get('Information.18_HeatingCircuits.Wohnzimmer.return_temp')?.val, null);
				assert.equal(ctx.states.get('Information.18_HeatingCircuits.Wohnzimmer.spread')?.val, null);
				// Stabiler Snapshot bleibt trotz Live-Ausfall erhalten
				assert.equal(ctx.states.get('Information.18_HeatingCircuits.Wohnzimmer.stable_return_temp')?.val, 27.5);
			} finally {
				manager.dispose();
			}
		});

		it('generates guaranteed unique circuit IDs and reserves all global HeatingCircuits state names', async () => {
			const ctx = registerMock({
				heating_circuits_enabled: true,
				heating_circuits: [
					{ enabled: true, name: 'Bad_3', returnDp: 'mqtt.0.rl_1' },
					{ enabled: true, name: 'Bad', returnDp: 'mqtt.0.rl_2' },
					{ enabled: true, name: 'Bad', returnDp: 'mqtt.0.rl_3' },
					{ enabled: true, name: 'is_stable_heating', returnDp: 'mqtt.0.rl_4' },
					{ enabled: true, name: 'circuits_summary_json', returnDp: 'mqtt.0.rl_5' },
				],
			});

			const manager = new HeatingCircuitManager(ctx.adapter);
			try {
				await manager.init();
				const summary = JSON.parse(
					String(ctx.states.get('Information.18_HeatingCircuits.circuits_summary_json')?.val),
				) as { circuits: Array<{ id: string }> };

				const ids = summary.circuits.map(c => c.id);
				assert.equal(new Set(ids).size, 5);
				assert.deepEqual(ids, ['Bad_3', 'Bad', 'Bad_2', 'is_stable_heating_2', 'circuits_summary_json_2']);
				assert.equal(
					ctx.objects[`${ctx.adapter.namespace}.Information.18_HeatingCircuits.is_stable_heating`]?.type,
					'state',
				);
			} finally {
				manager.dispose();
			}
		});

		it('invalidates restored snapshots when snapshot is too old or circuit offset/length changed', async () => {
			const ctx = registerMock({
				heating_circuits_enabled: true,
				hc_pipe_inner_diameter_mm: 12,
				heating_circuits: [
					{ enabled: true, name: 'Wohnzimmer', returnDp: 'mqtt.0.rl_wz', offset: 1.5, lengthM: 80 },
				],
			});

			const recentTs = Date.now() - 3_600_000;
			ctx.states.set('Information.18_HeatingCircuits.last_stable_snapshot', {
				val: recentTs,
				ack: true,
				ts: recentTs,
				lc: recentTs,
				from: 'test',
			});
			ctx.states.set('Information.18_HeatingCircuits.Wohnzimmer.stable_return_temp', {
				val: 29.0,
				ack: true,
				ts: recentTs,
				lc: recentTs,
				from: 'test',
			});
			ctx.states.set('Information.18_HeatingCircuits.circuits_summary_json', {
				val: JSON.stringify({
					lastStableSnapshotTs: recentTs,
					circuits: [
						{
							id: 'Wohnzimmer',
							configSignature: 'mqtt.0.rl_wz|0|80|||12',
							stableReturnTemp: 29.0,
							stableSpread: 5.0,
							stableRoomTemp: 21.5,
						},
					],
				}),
				ack: true,
				ts: recentTs,
				lc: recentTs,
				from: 'test',
			});

			const manager = new HeatingCircuitManager(ctx.adapter);
			try {
				await manager.init();
				const summary = JSON.parse(
					String(ctx.states.get('Information.18_HeatingCircuits.circuits_summary_json')?.val),
				) as { hasSnapshot: boolean; circuits: Array<{ stableReturnTemp: number | null }> };

				assert.equal(summary.hasSnapshot, false);
				assert.equal(summary.circuits[0].stableReturnTemp, null);
			} finally {
				manager.dispose();
			}
		});
	});

	describe('modbusManager.ts — write error propagation, backoff recovery & disconnect tracking', () => {
		it('rejects writeRegister calls when Modbus is unavailable or value is non-finite', async () => {
			const { adapter } = registerMock({ modbus_active: true });
			const modbus = new ModbusManager(adapter);

			modbus.isAvailable = false;
			await assert.rejects(() => modbus.writeRegister(23, 20, false), /nicht erreichbar/i);

			modbus.isAvailable = true;
			await assert.rejects(() => modbus.writeRegister(23, NaN, false), /non-finite/i);
		});

		it('recovers availability with backoff after an offline startup and marks unavailable again on later read failure', async function (this: {
			timeout?: (ms: number) => void;
		}) {
			this.timeout?.(10000);
			const freePort = await getClosedLocalPort();
			const { adapter } = registerMock({
				host: '127.0.0.1',
				modbus_active: true,
				modbus_port: freePort,
				sync_modbus_holding_23: true,
				modbus_recheck_backoff_ms: 40,
				modbus_max_recheck_backoff_ms: 160,
			});
			const modbus = new ModbusManager(adapter);

			// 1. Starttest schlägt fehl (Port offline)
			const initialOk = await modbus.checkAvailability();
			assert.equal(initialOk, false);
			assert.equal(modbus.isAvailable, false);
			assert.ok(modbus.getNextAvailabilityCheckTs() > Date.now());

			// 2. Schnittstelle kommt online -> vor Backoff-Ablauf keine unnötige Verbindung, danach automatische Erholung
			const mockServer = await startMockModbusTcpServer(freePort);
			try {
				const beforeBackoff = await modbus.readAllRegisters();
				assert.equal(beforeBackoff, null);
				assert.equal(mockServer.requestCount(), 0);

				await new Promise<void>(resolve => global.setTimeout(resolve, 60));

				const recoveredData = await modbus.readAllRegisters();
				assert.equal(modbus.isAvailable, true);
				assert.equal(modbus.protocolVersion, 'shi');
				assert.equal(recoveredData?.holdings[23], 15);
				assert.ok(mockServer.requestCount() > 0);
			} finally {
				await new Promise<void>(resolve => mockServer.server.close(() => resolve()));
			}

			// 3. Späterer Verbindungsabbruch beim Lesen setzt isAvailable konsistent auf false zurück
			const afterDisconnect = await modbus.readAllRegisters();
			assert.equal(afterDisconnect, null);
			assert.equal(modbus.isAvailable, false);
			assert.ok(modbus.getNextAvailabilityCheckTs() > Date.now());
		});
	});

	describe('pvManager.ts & logger.ts — start guard, parallel evaluation promises & multi-instance isolation', () => {
		it('blocks self-triggering from WP power draw and cancels start timer when grid sensor turns invalid', async () => {
			const { adapter, foreignStates, activeTimers } = registerMock({
				pv_active: true,
				pv_feed_in_dp: 'e3dc.0.grid',
				pv_feed_in_unit: 'W',
				pv_feed_in_sign: 'positive',
				pv_wp_power_active: true,
				pv_wp_power_dp: 'wp.0.power',
				pv_wp_power_unit: 'W',
				pv_threshold_start: 1500,
				pv_threshold_stop: 0,
				pv_delay_start: 5,
				pv_delay_stop: 10,
			});

			const now = Date.now();
			foreignStates.set('e3dc.0.grid', { val: 30, ack: true, ts: now, lc: now, from: 'test' });
			foreignStates.set('wp.0.power', { val: 2200, ack: true, ts: now, lc: now, from: 'test' });

			await initPvManagement(adapter);
			assert.equal(activeTimers.size, 0);

			handlePvFeedInChange(adapter, 'e3dc.0.grid', { val: 1800, ack: true, ts: now, lc: now, from: 'test' });
			assert.equal(activeTimers.size, 1);

			handlePvFeedInChange(adapter, 'e3dc.0.grid', { val: null, ack: true, ts: now, lc: now, from: 'test' });
			assert.equal(activeTimers.size, 0);
		});

		it('keeps parallel evaluatePvBoost callers pending until the follow-up write finishes and propagates errors', async () => {
			const ctx = registerMock({
				pv_active: true,
				pv_feed_in_dp: 'e3dc.0.grid',
				pv_feed_in_unit: 'W',
				pv_feed_in_sign: 'positive',
				pv_threshold_start: 1000,
				pv_threshold_stop: 0,
				pv_delay_start: 0,
				pv_delay_stop: 10,
				pv_boost_ww: 5,
				pv_boost_hz: 0,
				pv_priority: 'both',
				sync_warmwater_target_temperature: 50,
				sync_heating_temperature: 0,
			});

			const now = Date.now();
			ctx.foreignStates.set('e3dc.0.grid', { val: 1500, ack: true, ts: now, lc: now, from: 'test' });
			await initPvManagement(ctx.adapter);
			await new Promise<void>(resolve => global.setTimeout(resolve, 40));
			assert.equal(isPvBoostActive(ctx.adapter), true);

			let releaseFirstWrite!: () => void;
			let releaseSecondWrite!: () => void;
			const firstWriteGate = new Promise<void>(resolve => {
				releaseFirstWrite = resolve;
			});
			const secondWriteGate = new Promise<void>(resolve => {
				releaseSecondWrite = resolve;
			});

			let callCount = 0;
			ctx.syncConfigValueHook = async (key: string) => {
				if (key !== 'temperature_hot_water_target') {
					return;
				}
				callCount++;
				if (callCount === 1) {
					await firstWriteGate;
				} else if (callCount === 2) {
					await secondWriteGate;
					throw new Error('follow-up hardware write failed');
				}
			};

			const p1 = evaluatePvBoost(ctx.adapter, true);
			await new Promise<void>(resolve => global.setTimeout(resolve, 15));

			let p2Settled = false;
			let p2ErrorMessage = '';
			const p2 = evaluatePvBoost(ctx.adapter, true).then(
				() => {
					p2Settled = true;
				},
				(err: unknown) => {
					p2Settled = true;
					p2ErrorMessage = err instanceof Error ? err.message : String(err);
				},
			);

			await new Promise<void>(resolve => global.setTimeout(resolve, 20));
			assert.equal(p2Settled, false);

			releaseFirstWrite();
			await new Promise<void>(resolve => global.setTimeout(resolve, 20));
			assert.equal(p2Settled, false);

			releaseSecondWrite();
			await Promise.all([p1, p2]);

			assert.equal(p2Settled, true);
			assert.match(p2ErrorMessage, /follow-up hardware write failed/);
		});

		it('isolates PV state and logger instances completely across two adapter instances (compact mode)', async () => {
			const ctxA = registerMock(
				{
					pv_active: true,
					pv_feed_in_dp: 'pv.0.gridA',
					pv_feed_in_unit: 'W',
					pv_feed_in_sign: 'positive',
					pv_threshold_start: 1500,
					pv_threshold_stop: 0,
					pv_delay_start: 5,
					pv_delay_stop: 10,
				},
				'luxtronik2-controller.0',
			);
			const ctxB = registerMock(
				{
					pv_active: true,
					pv_feed_in_dp: 'pv.0.gridB',
					pv_feed_in_unit: 'W',
					pv_feed_in_sign: 'positive',
					pv_threshold_start: 1500,
					pv_threshold_stop: 0,
					pv_delay_start: 5,
					pv_delay_stop: 10,
				},
				'luxtronik2-controller.1',
			);

			await initPvManagement(ctxA.adapter);
			await initPvManagement(ctxB.adapter);

			const now = Date.now();
			handlePvFeedInChange(ctxA.adapter, 'pv.0.gridA', { val: 2000, ack: true, ts: now, lc: now, from: 'test' });
			assert.equal(ctxA.activeTimers.size, 1);
			assert.equal(ctxB.activeTimers.size, 0);

			handlePvFeedInChange(ctxB.adapter, 'pv.0.gridB', { val: 500, ack: true, ts: now, lc: now, from: 'test' });
			assert.equal(ctxA.activeTimers.size, 1);
			assert.equal(ctxB.activeTimers.size, 0);

			setCustomDebug(true, ctxA.adapter);
			setCustomDebug(false, ctxB.adapter);

			runWithLoggerContext(ctxA.adapter, () => writeLog('debug-only-A', 'debug'));
			runWithLoggerContext(ctxB.adapter, () => writeLog('debug-suppressed-B', 'debug'));
			writeLog('warn-only-B', 'warn', ctxB.adapter);

			assert.ok(ctxA.logs.some(l => l.message === 'debug-only-A'));
			assert.equal(
				ctxA.logs.some(l => l.message === 'debug-suppressed-B' || l.message === 'warn-only-B'),
				false,
			);
			assert.ok(ctxB.logs.some(l => l.message === 'warn-only-B'));
			assert.equal(
				ctxB.logs.some(l => l.message === 'debug-only-A' || l.message === 'debug-suppressed-B'),
				false,
			);
		});
	});

	describe('backupManager.ts — concurrency lock, payload validation & timestamp retention', () => {
		it('skips overlapping backups, rejects HTML responses, and deletes oldest files by timestamp', async () => {
			const originalFetch = globalThis.fetch;
			const validDta = Buffer.alloc(2048, 0x42);

			try {
				const ctx = registerMock({
					host: '192.168.178.81',
					autoBackupMaxFiles: 2,
				});
				ctx.dirEntries.push(
					{ file: 'dta_live_2025-01-01T02-00-00.dta', isDir: false },
					{ file: 'dta_history_2026-06-01T02-00-00.dta', isDir: false },
					{ file: 'dta_live_2026-07-01T02-00-00.dta', isDir: false },
				);

				globalThis.fetch = async () => {
					await new Promise<void>(resolve => global.setTimeout(resolve, 40));
					return {
						ok: true,
						headers: new Headers({ 'content-type': 'application/octet-stream' }),
						body: null,
						arrayBuffer: () =>
							Promise.resolve(
								validDta.buffer.slice(validDta.byteOffset, validDta.byteOffset + validDta.byteLength),
							),
					} as unknown as Response;
				};

				await Promise.all([executeDtaBackup(ctx.adapter), executeDtaBackup(ctx.adapter)]);
				assert.equal(ctx.writtenFiles.length, 1);
				assert.ok(
					ctx.deletedFiles.some(f => f.fileName === 'luxtronik_backups/dta_live_2025-01-01T02-00-00.dta'),
				);
				assert.equal(
					ctx.deletedFiles.some(f => f.fileName === 'luxtronik_backups/dta_history_2026-06-01T02-00-00.dta'),
					false,
				);

				const htmlPayload = Buffer.from(`<!DOCTYPE html><html><body>${'x'.repeat(1500)}</body></html>`, 'utf8');
				globalThis.fetch = () =>
					Promise.resolve({
						ok: true,
						headers: new Headers({}),
						body: null,
						arrayBuffer: () =>
							Promise.resolve(
								htmlPayload.buffer.slice(
									htmlPayload.byteOffset,
									htmlPayload.byteOffset + htmlPayload.byteLength,
								),
							),
					} as unknown as Response);

				await executeDtaBackup(ctx.adapter);
				assert.equal(ctx.writtenFiles.length, 1);
			} finally {
				globalThis.fetch = originalFetch;
			}
		});
	});

	describe('configValidator.ts & pv_status_json — cockpit status, config check & PV live preview', () => {
		it('publishes structured pv_status_json with clear explanation text', async () => {
			const ctx = registerMock({
				language: 'de',
				pv_active: true,
				pv_feed_in_dp: 'pv.0.grid',
				pv_feed_in_unit: 'W',
				pv_feed_in_sign: 'positive',
				pv_threshold_start: 2000,
				pv_threshold_stop: 0,
				pv_delay_start: 5,
				pv_delay_stop: 10,
				pv_boost_ww: 4,
				sync_warmwater_target_temperature: 50,
			});

			const now = Date.now();
			ctx.foreignStates.set('pv.0.grid', { val: 1850, ack: true, ts: now, lc: now, from: 'test' });
			await initPvManagement(ctx.adapter);

			const rawJson = ctx.states.get(getDpPath('pv_status_json'))?.val;
			assert.equal(typeof rawJson, 'string');
			const parsed = JSON.parse(String(rawJson)) as {
				phase: string;
				explanation: string;
				surplus: { totalSurplusW: number };
			};
			assert.equal(parsed.phase, 'idle');
			assert.equal(parsed.surplus.totalSurplusW, 1850);
			assert.match(parsed.explanation, /1\.850 W/);
			assert.match(parsed.explanation, /2\.000 W/);
		});

		it('detects invalid thresholds, inverted HUP voltages, missing sensors, and native EEPROM usage', async () => {
			const ctx = registerMock({
				language: 'de',
				host: '192.168.178.81',
				operation_mode: 'native',
				pv_active: true,
				pv_feed_in_dp: 'missing.0.grid',
				pv_threshold_start: 500,
				pv_threshold_stop: 1000,
				pv_boost_ww: 5,
				hup_optimierung_aktiv: true,
				sync_heating_system_circ_pump_voltage_minimal_heating: 8,
				sync_heating_system_circ_pump_voltage_nominal_heating: 6,
			});

			const report = await validateAdapterConfig(ctx.adapter);
			assert.equal(report.ok, false);
			assert.ok(report.errors >= 3);
			assert.ok(report.eepromItems.length >= 2);
			assert.match(report.summaryText, /EEPROM/);
		});

		it('reports an error when an expected boolean sensor currently holds arbitrary text and warns on bad quality flag', async () => {
			const ctx = registerMock({
				language: 'de',
				host: '192.168.178.81',
				operation_mode: 'native',
				zip_optimierung_aktiv: true,
				zip_control_mode: 'controller',
				motion_sensors_aktiv: true,
				motionSensors: [{ name: 'Bad', oid: 'hm.0.motion_bad' }],
			});

			ctx.foreignObjects.set('hm.0.motion_bad', {
				_id: 'hm.0.motion_bad',
				type: 'state',
				common: { name: 'Motion', type: 'boolean', role: 'sensor.motion', read: true, write: false },
				native: {},
			});
			ctx.foreignStates.set('hm.0.motion_bad', {
				val: 'arbitrary_text',
				ack: true,
				q: 0x40,
				ts: Date.now(),
				lc: Date.now(),
				from: 'test',
			});

			const report = await validateAdapterConfig(ctx.adapter);
			assert.equal(report.ok, false);
			assert.ok(report.findings.some(f => f.severity === 'error' && /Boolean/i.test(f.message)));
			assert.ok(report.findings.some(f => f.severity === 'warn' && /Qualitätskennzeichen/i.test(f.message)));
		});

		it('calculates signed PV balance and renders a valid base64 SVG preview', async () => {
			const ctx = registerMock({
				language: 'de',
				pv_active: true,
				pv_feed_in_dp: 'meter.0.grid',
				pv_feed_in_unit: 'kW',
				pv_feed_in_sign: 'negative',
				pv_battery_active: true,
				pv_battery_dp: 'bat.0.power',
				pv_battery_unit: 'W',
				pv_battery_sign: 'positive',
				pv_wp_power_active: true,
				pv_wp_power_dp: 'wp.0.power',
				pv_wp_power_unit: 'W',
				pv_threshold_start: 2000,
				pv_threshold_stop: 0,
			});

			const now = Date.now();
			ctx.foreignStates.set('meter.0.grid', { val: -1.5, ack: true, ts: now, lc: now, from: 'test' });
			ctx.foreignStates.set('bat.0.power', { val: 400, ack: true, ts: now, lc: now, from: 'test' });
			ctx.foreignStates.set('wp.0.power', { val: 500, ack: true, ts: now, lc: now, from: 'test' });

			const preview = await generatePvPreviewSvg(ctx.adapter);
			assert.equal(preview.netGridW, 1500);
			assert.equal(preview.netBatteryW, 400);
			assert.equal(preview.wpPowerW, 500);
			assert.equal(preview.totalSurplusW, 2400);
			assert.ok(preview.base64DataUri.startsWith('data:image/svg+xml;base64,'));
			assert.match(preview.svg, /\+2400 W/);
		});
	});

	describe('decisionLogger.ts & Simulation Mode — decision log & central hardware write barrier', () => {
		it('records structured decisions, deduplicates repetitive blocks, and isolates instances', async () => {
			const ctxA = registerMock({ language: 'de' }, 'luxtronik2-controller.0');
			const ctxB = registerMock({ language: 'de' }, 'luxtronik2-controller.1');

			await recordDecision(ctxA.adapter, {
				rule: 'CycleOpt',
				outcome: 'applied',
				channel: 'modbus',
				target: 'heating_temperature',
				requestedValue: 2.5,
				confirmedValue: 2.5,
				summary: 'Heiztakt verlängert: WW-Freigabe in 12 Minuten, Warmwasserbedarf vorhanden.',
				metrics: { minutesToWw: 12 },
			});
			await recordDecision(ctxA.adapter, {
				rule: 'PV',
				outcome: 'blocked',
				channel: 'none',
				summary: 'PV-Boost verhindert: Nachtsperre aktiv.',
			});
			await recordDecision(ctxA.adapter, {
				rule: 'PV',
				outcome: 'blocked',
				channel: 'none',
				summary: 'PV-Boost verhindert: Nachtsperre aktiv.',
			});

			const logA = getDecisionLog(ctxA.adapter);
			const logB = getDecisionLog(ctxB.adapter);
			assert.equal(logA.length, 2);
			assert.equal(logB.length, 0);

			const persisted = JSON.parse(String(ctxA.states.get(getDpPath('decision_log_json'))?.val)) as Array<{
				rule: string;
				summary: string;
			}>;
			assert.equal(persisted.length, 2);
			assert.equal(persisted[0].rule, 'PV');
			assert.equal(persisted[1].rule, 'CycleOpt');
		});

		it('blocks TCP, Modbus, and external relay writes centrally in simulation mode while logging decisions', async () => {
			const { server, port, receivedWrites } = await startMockLuxtronikTcpServer();
			try {
				const ctx = registerMock({
					language: 'de',
					host: '127.0.0.1',
					port,
					operation_mode: 'simulation',
					modbus_active: true,
					zip_control_mode: 'actor',
					actors: [{ name: 'Bad-Relais', zip_external_relay_id: 'shelly.0.zip_sim' }],
				});

				assert.equal(isSimulationMode(ctx.adapter), true);

				await queueWrite(ctx.adapter, 105, 590);
				await writeRawParameter(ctx.adapter, 105, 590);
				assert.equal(receivedWrites.length, 0);
				assert.equal(ctx.adapter.writeCyclesToday, 0);

				const modbus = new ModbusManager(ctx.adapter);
				modbus.isAvailable = true;
				await modbus.writeRegister(23, 30, false);

				const activateId = `${ctx.adapter.namespace}.${getDpPath('Activate_Zip')}`;
				await handleActivateZip(ctx.adapter, activateId, 120);
				assert.equal(ctx.foreignStates.get('shelly.0.zip_sim'), undefined);

				const decisions = getDecisionLog(ctx.adapter);
				assert.ok(decisions.some(d => d.rule === 'TCP' && d.outcome === 'simulated'));
				assert.ok(decisions.some(d => d.rule === 'Modbus' && d.outcome === 'simulated'));
				assert.ok(decisions.some(d => d.rule === 'ZIP' && d.outcome === 'simulated'));
			} finally {
				await new Promise<void>(resolve => server.close(() => resolve()));
			}
		});
	});

	describe('costManager.ts — time-weighted tariffs, quality fallback, PV feed-in valuation, rollback & 7d window', () => {
		it('falls back to fixed grid tariff when external tariff has bad quality q=0x40', async () => {
			const ctx = registerMock({
				language: 'de',
				cop_calculation_active: true,
				cop_cost_active: true,
				cop_price_source: 'external',
				cop_price_oid: 'tibber.0.price',
				cop_price_unit: 'eur',
				cop_price_fixed_eur: 0.35,
				cop_pv_use_feed_in_tariff: false,
			});

			const now = Date.now();
			ctx.foreignStates.set('tibber.0.price', {
				val: 0.1,
				ack: true,
				q: 0x40,
				ts: now,
				lc: now,
				from: 'test',
			});

			ctx.states.set('hidden.cop_buckets.Total_power_absolute', {
				val: 100,
				ack: true,
				ts: now,
				lc: now,
				from: 'test',
			});
			ctx.states.set('hidden.cop_buckets.Total_thermal_absolute', {
				val: 400,
				ack: true,
				ts: now,
				lc: now,
				from: 'test',
			});
			await processCostData(ctx.adapter);

			ctx.states.set('hidden.cop_buckets.Total_power_absolute', {
				val: 102,
				ack: true,
				ts: now,
				lc: now,
				from: 'test',
			});
			ctx.states.set('hidden.cop_buckets.Total_thermal_absolute', {
				val: 408,
				ack: true,
				ts: now,
				lc: now,
				from: 'test',
			});
			await processCostData(ctx.adapter);

			assert.equal(ctx.states.get(getDpPath('cost_total_today'))?.val, 0.7);
			const summary = JSON.parse(String(ctx.states.get(getDpPath('cost_summary_json'))?.val)) as {
				pricing: { usedFallbackPrice: boolean; gridPriceEurPerKwh: number };
			};
			assert.equal(summary.pricing.usedFallbackPrice, true);
			assert.equal(summary.pricing.gridPriceEurPerKwh, 0.35);
		});

		it('calculates time-weighted electricity & heat costs across changing dynamic tariffs and PV feed-in', async () => {
			const ctx = registerMock({
				language: 'de',
				cop_calculation_active: true,
				cop_cost_active: true,
				cop_price_source: 'external',
				cop_price_oid: 'tibber.0.price',
				cop_price_unit: 'eur',
				cop_price_fixed_eur: 0.35,
				cop_pv_use_feed_in_tariff: true,
				cop_pv_feed_in_tariff_eur: 0.08,
				pv_active: true,
				pv_feed_in_dp: 'pv.0.grid',
				pv_feed_in_unit: 'W',
				pv_feed_in_sign: 'positive',
			});

			const now = Date.now();
			ctx.foreignStates.set('tibber.0.price', { val: 0.2, ack: true, ts: now, lc: now, from: 'test' });
			ctx.foreignStates.set('pv.0.grid', { val: -1500, ack: true, ts: now, lc: now, from: 'test' });
			await initPvManagement(ctx.adapter);

			ctx.states.set('hidden.cop_buckets.Total_power_absolute', {
				val: 100,
				ack: true,
				ts: now,
				lc: now,
				from: 'test',
			});
			ctx.states.set('hidden.cop_buckets.Total_thermal_absolute', {
				val: 400,
				ack: true,
				ts: now,
				lc: now,
				from: 'test',
			});
			ctx.states.set('hidden.cop_buckets.Heating_power_absolute', {
				val: 80,
				ack: true,
				ts: now,
				lc: now,
				from: 'test',
			});
			ctx.states.set('hidden.cop_buckets.Heating_thermal_absolute', {
				val: 340,
				ack: true,
				ts: now,
				lc: now,
				from: 'test',
			});
			ctx.states.set('hidden.cop_buckets.HotWater_power_absolute', {
				val: 20,
				ack: true,
				ts: now,
				lc: now,
				from: 'test',
			});
			ctx.states.set('hidden.cop_buckets.HotWater_thermal_absolute', {
				val: 60,
				ack: true,
				ts: now,
				lc: now,
				from: 'test',
			});

			await processCostData(ctx.adapter);
			assert.equal(ctx.states.get(getDpPath('cost_total_today'))?.val, 0);

			ctx.states.set('hidden.cop_buckets.Total_power_absolute', {
				val: 102,
				ack: true,
				ts: now,
				lc: now,
				from: 'test',
			});
			ctx.states.set('hidden.cop_buckets.Total_thermal_absolute', {
				val: 408,
				ack: true,
				ts: now,
				lc: now,
				from: 'test',
			});
			ctx.states.set('hidden.cop_buckets.Heating_power_absolute', {
				val: 82,
				ack: true,
				ts: now,
				lc: now,
				from: 'test',
			});
			ctx.states.set('hidden.cop_buckets.Heating_thermal_absolute', {
				val: 348,
				ack: true,
				ts: now,
				lc: now,
				from: 'test',
			});
			await processCostData(ctx.adapter);

			ctx.foreignStates.set('tibber.0.price', { val: 0.4, ack: true, ts: now, lc: now, from: 'test' });
			ctx.states.set('hidden.cop_buckets.Total_power_absolute', {
				val: 104,
				ack: true,
				ts: now,
				lc: now,
				from: 'test',
			});
			ctx.states.set('hidden.cop_buckets.Total_thermal_absolute', {
				val: 416,
				ack: true,
				ts: now,
				lc: now,
				from: 'test',
			});
			ctx.states.set('hidden.cop_buckets.Heating_power_absolute', {
				val: 84,
				ack: true,
				ts: now,
				lc: now,
				from: 'test',
			});
			ctx.states.set('hidden.cop_buckets.Heating_thermal_absolute', {
				val: 356,
				ack: true,
				ts: now,
				lc: now,
				from: 'test',
			});
			await processCostData(ctx.adapter);

			assert.equal(ctx.states.get(getDpPath('cost_total_today'))?.val, 1.2);
			assert.equal(ctx.states.get(getDpPath('heat_cost_per_kwh_today'))?.val, 7.5);

			handlePvFeedInChange(ctx.adapter, 'pv.0.grid', { val: 1500, ack: true, ts: now, lc: now, from: 'test' });
			ctx.states.set('hidden.cop_buckets.Total_power_absolute', {
				val: 105,
				ack: true,
				ts: now,
				lc: now,
				from: 'test',
			});
			ctx.states.set('hidden.cop_buckets.Total_thermal_absolute', {
				val: 419,
				ack: true,
				ts: now,
				lc: now,
				from: 'test',
			});
			ctx.states.set('hidden.cop_buckets.HotWater_power_absolute', {
				val: 21,
				ack: true,
				ts: now,
				lc: now,
				from: 'test',
			});
			ctx.states.set('hidden.cop_buckets.HotWater_thermal_absolute', {
				val: 63,
				ack: true,
				ts: now,
				lc: now,
				from: 'test',
			});
			await processCostData(ctx.adapter);

			assert.equal(ctx.states.get(getDpPath('cost_total_today'))?.val, 1.28);
			const summary = JSON.parse(String(ctx.states.get(getDpPath('cost_summary_json'))?.val)) as {
				categories: {
					Heating: { today: { costEur: number } };
					HotWater: { today: { costEur: number; heatCostCtPerKwh: number } };
				};
			};
			assert.equal(summary.categories.Heating.today.costEur, 1.2);
			assert.equal(summary.categories.HotWater.today.costEur, 0.08);
			assert.equal(summary.categories.HotWater.today.heatCostCtPerKwh, 2.67);
		});

		it('preserves meter references on null readings, rolls back failed commits, and prunes 7d entries older than 7 calendar days', async () => {
			const ctx = registerMock({
				language: 'de',
				cop_calculation_active: true,
				cop_cost_active: true,
				cop_price_source: 'fixed',
				cop_price_fixed_eur: 0.3,
				cop_pv_use_feed_in_tariff: false,
			});

			const now = Date.now();
			const seedAllCategories = (totalPower: number | null, totalThermal: number): void => {
				ctx.states.set('hidden.cop_buckets.Total_power_absolute', {
					val: totalPower,
					ack: true,
					ts: now,
					lc: now,
					from: 'test',
				});
				ctx.states.set('hidden.cop_buckets.Total_thermal_absolute', {
					val: totalThermal,
					ack: true,
					ts: now,
					lc: now,
					from: 'test',
				});
				for (const cat of ['Heating', 'HotWater', 'Cooling']) {
					ctx.states.set(`hidden.cop_buckets.${cat}_power_absolute`, {
						val: 0,
						ack: true,
						ts: now,
						lc: now,
						from: 'test',
					});
					ctx.states.set(`hidden.cop_buckets.${cat}_thermal_absolute`, {
						val: 0,
						ack: true,
						ts: now,
						lc: now,
						from: 'test',
					});
				}
			};

			seedAllCategories(1000, 4000);
			await processCostData(ctx.adapter);
			assert.equal(ctx.states.get(getDpPath('cost_total_today'))?.val, 0);

			seedAllCategories(null, 4000);
			await processCostData(ctx.adapter);
			assert.equal(ctx.states.get('hidden.cop_buckets.Total_cost_last_power')?.val, 1000);

			seedAllCategories(1001, 4004);
			await processCostData(ctx.adapter);
			assert.equal(ctx.states.get(getDpPath('cost_total_today'))?.val, 0.3);

			seedAllCategories(1003, 4012);
			let failOnce = true;
			ctx.setStateHook = (id: string) => {
				if (failOnce && id === 'hidden.cop_buckets.Total_cost_last_power') {
					failOnce = false;
					throw new Error('Simulated DB error on cost reference write');
				}
			};
			await processCostData(ctx.adapter);
			assert.equal(ctx.states.get('hidden.cop_buckets.Total_cost_absolute')?.val, 0.3);
			assert.equal(ctx.states.get(getDpPath('cost_total_today'))?.val, 0.3);
			assert.equal(ctx.states.get('hidden.cop_buckets.Total_cost_last_power')?.val, 1001);

			await processCostData(ctx.adapter);
			assert.equal(ctx.states.get(getDpPath('cost_total_today'))?.val, 0.9);

			ctx.states.set('hidden.cop_buckets.cost_last_date', {
				val: '2020-01-01',
				ack: true,
				ts: now,
				lc: now,
				from: 'test',
			});
			ctx.states.set('hidden.cop_buckets.Total_cost_history_7d', {
				val: JSON.stringify([{ date: '2020-01-01', cost: 0, power: 1000, thermal: 4000 }]),
				ack: true,
				ts: now,
				lc: now,
				from: 'test',
			});

			await processCostData(ctx.adapter);

			const historyAfter = JSON.parse(
				String(ctx.states.get('hidden.cop_buckets.Total_cost_history_7d')?.val),
			) as Array<{ date: string }>;
			assert.equal(
				historyAfter.some(e => e.date === '2020-01-01'),
				false,
			);
			assert.equal(historyAfter.length, 1);

			const summaryAfter = JSON.parse(String(ctx.states.get(getDpPath('cost_summary_json'))?.val)) as {
				categories: { Total: { '7d': { costEur: number } } };
			};
			assert.equal(summaryAfter.categories.Total['7d'].costEur, 0);
		});
	});

	describe('Regression: Parameter bounds, numeric strings, DTA routing, foreign null forwarding & HUP PWM fallback', () => {
		function createHupMockAdapter(options: { pwmStateVal?: ioBroker.StateValue; rawParams?: number[] }): {
			adapter: LuxtronikAdapter;
			syncCalls: Array<{ key: string; val: unknown }>;
		} {
			const syncCalls: Array<{ key: string; val: unknown }> = [];
			const pwmDp = getDpPath('heating_max_circ_pump_speed');

			const adapter = {
				namespace: 'luxtronik2-controller.0',
				config: {
					operation_mode: 'native',
					language: 'de',
					hup_optimierung_aktiv: true,
					hup_interval_min: 10,
					hup_spreizung_min: 6.5,
					hup_spreizung_max: 7.5,
					hup_voltage_step: 0.25,
					hup_voltage_limit_min: 3.0,
					hup_voltage_limit_max: 10.0,
				},
				isDebugLogActive: false,
				currentRawParams: options.rawParams ?? [],
				createdStates: new Set<string>(),
				log: {
					debug: () => undefined,
					info: () => undefined,
					warn: () => undefined,
					error: () => undefined,
				},
				getStateAsync: (id: string) => {
					if (id === pwmDp && options.pwmStateVal !== undefined) {
						return Promise.resolve({
							val: options.pwmStateVal,
							ack: true,
							ts: Date.now(),
							lc: Date.now(),
							from: 'test',
						});
					}
					return Promise.resolve(null);
				},
				setState: () => Promise.resolve(undefined),
				setStateChangedAsync: () => Promise.resolve(undefined),
				syncConfigValue: (key: string, val: unknown) => {
					syncCalls.push({ key, val });
					return Promise.resolve();
				},
			} as unknown as LuxtronikAdapter;

			return { adapter, syncCalls };
		}

		it('skips 0-10V HUP optimization when speed state is missing but raw P1032 indicates PWM pump', async () => {
			const rawParams: number[] = [];
			rawParams[1032] = 80;
			const { adapter, syncCalls } = createHupMockAdapter({ rawParams });

			const nextTs = await handleHupOptimization(adapter, true, 5.0, 7.0, 0);

			assert.equal(nextTs, 0);
			assert.equal(syncCalls.length, 0);
		});

		it('skips 0-10V HUP optimization when pump type cannot be determined (no state and no P1032)', async () => {
			const { adapter, syncCalls } = createHupMockAdapter({ rawParams: [] });

			const nextTs = await handleHupOptimization(adapter, true, 5.0, 7.0, 0);

			assert.equal(nextTs, 0);
			assert.equal(syncCalls.length, 0);
		});

		it('allows 0-10V HUP optimization when speed state is missing and raw P1032 confirms 0 (non-PWM)', async () => {
			const rawParams: number[] = [];
			rawParams[1032] = 0;
			const { adapter, syncCalls } = createHupMockAdapter({ rawParams });

			const nextTs = await handleHupMockAdapterRun(adapter);

			assert.ok(nextTs > 0);
			assert.deepEqual(syncCalls, [{ key: 'heating_system_circ_pump_voltage_nominal', val: 6.75 }]);
		});

		async function handleHupMockAdapterRun(adapter: LuxtronikAdapter): Promise<number> {
			return handleHupOptimization(adapter, true, 5.0, 7.0, 0);
		}

		it('rejects out-of-range numbers & numeric strings in syncConfigValue, routes runDtaBackup with callback, and forwards foreign state=null deletions', async function (this: {
			timeout?: (ms: number) => void;
		}) {
			this.timeout?.(10000);
			const def = STATE_MAPPING.heating_temperature;
			assert.ok(def && typeof def.max === 'number', 'heating_temperature must define max bound');
			const outOfRangeVal = def.max + 79;

			const corePath = require.resolve('@iobroker/adapter-core');
			const mainPath = require.resolve('./main');
			const origCoreCache = require.cache[corePath];
			const origMainCache = require.cache[mainPath];
			const origFetch = globalThis.fetch;

			class FakeAdapter {
				public namespace = 'luxtronik2-controller.0';
				public config: Record<string, unknown> = {
					host: '192.168.178.81',
					operation_mode: 'native',
					modbus_active: false,
				};
				public log = {
					debug: () => undefined,
					info: () => undefined,
					warn: () => undefined,
					error: () => undefined,
				};
				public on(): this {
					return this;
				}
			}

			try {
				require.cache[corePath] = {
					id: corePath,
					filename: corePath,
					loaded: true,
					exports: { Adapter: FakeAdapter },
				} as unknown as NodeModule;
				delete require.cache[mainPath];

				// eslint-disable-next-line @typescript-eslint/no-require-imports
				const createAdapter = require('./main');
				const warnings: string[] = [];
				const setStateCalls: Array<{ id: string; val: unknown }> = [];
				const sendToResponses: Array<{ command: string; payload: unknown }> = [];
				const forwardedForeignNulls: Array<{ id: string; state: unknown }> = [];

				const instance = createAdapter({ name: 'luxtronik2-controller' });
				instance.namespace = 'luxtronik2-controller.0';
				instance.config = {
					host: '192.168.178.81',
					operation_mode: 'native',
					modbus_active: false,
				};
				instance.writeQueue = [];
				instance.currentRawParams = [];
				instance.log = {
					debug: () => undefined,
					info: () => undefined,
					warn: (msg: string) => warnings.push(msg),
					error: () => undefined,
				};
				instance.getStateAsync = () => Promise.resolve(null);
				instance.setState = (id: string, state: { val?: unknown }) => {
					setStateCalls.push({ id, val: state?.val });
					return Promise.resolve();
				};
				instance.sendTo = (_from: string, command: string, payload: unknown) => {
					sendToResponses.push({ command, payload });
				};
				instance.writeFileAsync = () => Promise.resolve();
				instance.readDirAsync = () => Promise.resolve([]);
				instance.delFileAsync = () => Promise.resolve();
				instance.heatingCircuitManager = {
					handleForeignStateChange: (id: string, state: unknown) => {
						forwardedForeignNulls.push({ id, state });
						return Promise.resolve(true);
					},
				};

				// 1. Zahl außerhalb Grenzen -> abgewiesen
				await assert.rejects(
					() => instance.syncConfigValue('heating_temperature', outOfRangeVal),
					/out of allowed bounds/i,
				);
				// 2. Zahlenstring außerhalb Grenzen ('99') -> normalisiert und abgewiesen (kein Umgehen der Prüfung!)
				await assert.rejects(
					() => instance.syncConfigValue('heating_temperature', '99'),
					/out of allowed bounds/i,
				);
				// 3. Ungültiger Text-String -> abgewiesen
				await assert.rejects(
					() => instance.syncConfigValue('heating_temperature', 'abc'),
					/non-finite|invalid/i,
				);
				assert.equal(instance.writeQueue.length, 0);
				assert.equal(setStateCalls.length, 0);

				// 4. Manueller Schreibpfad außerhalb Grenzen -> abgewiesen
				const dpPath = getDpPath('heating_temperature');
				await instance.onStateChange(`${instance.namespace}.${dpPath}`, {
					val: outOfRangeVal,
					ack: false,
					ts: Date.now(),
					lc: Date.now(),
					from: 'system.adapter.admin.0',
				});
				assert.equal(instance.writeQueue.length, 0);
				assert.equal(setStateCalls.length, 0);
				assert.ok(
					warnings.some(w => w.includes('out-of-range') && w.includes('heating_temperature')),
					'Expected warning log for rejected out-of-range manual write',
				);

				// 5. Externes Löschereignis (state = null) wird an HeatingCircuitManager weitergereicht
				await instance.onStateChange('mqtt.0.rl_wz', null);
				assert.deepEqual(forwardedForeignNulls, [{ id: 'mqtt.0.rl_wz', state: null }]);

				// 6. runDtaBackup mit Callback wird ausgeführt statt als "Unknown command" abgewiesen
				const validDta = Buffer.alloc(2048, 0x42);
				globalThis.fetch = () =>
					Promise.resolve({
						ok: true,
						headers: new Headers({ 'content-type': 'application/octet-stream' }),
						body: null,
						arrayBuffer: () =>
							Promise.resolve(
								validDta.buffer.slice(validDta.byteOffset, validDta.byteOffset + validDta.byteLength),
							),
					} as unknown as Response);

				await instance.onMessage({
					command: 'runDtaBackup',
					from: 'system.adapter.admin.0',
					message: {},
					callback: 42,
				});
				assert.equal(sendToResponses.length, 1);
				assert.equal(sendToResponses[0].command, 'runDtaBackup');
				assert.match(String((sendToResponses[0].payload as Record<string, unknown>).result), /DTA gespeichert/);

				unregisterLogger(instance);
			} finally {
				globalThis.fetch = origFetch;
				if (origCoreCache) {
					require.cache[corePath] = origCoreCache;
				} else {
					delete require.cache[corePath];
				}
				if (origMainCache) {
					require.cache[mainPath] = origMainCache;
				} else {
					delete require.cache[mainPath];
				}
			}
		});
	});
});
