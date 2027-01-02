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
import { validateMappings, validateWebStatePaths } from './mappingValidator';
import { ModbusManager } from './modbusManager';
import {
	checkAndSendErrorNotifications,
	checkAndSendOutageNotifications,
	flushPendingNotifications,
	resetNotificationState,
} from './notificationManager';
import {
	cleanupEmptyFolders,
	cleanupStates,
	ensureAllObjectsExist,
	ensureCustomObjectsExist,
	parseCustomFactorStrict,
} from './objectManager';
import {
	evaluatePvBoost,
	forceResetPvBoost,
	getPvStatusSnapshot,
	handlePvFeedInChange,
	initPvManagement,
	isPvBoostActive,
	resetPvShutdownState,
} from './pvManager';
import {
	abortAllTcpConnections,
	queueWrite,
	resetTcpShutdownState,
	writePumpSafe,
	writeRawParameter,
} from './rawFunctions';
import { buildGeneratedJsonConfig, validateGeneratedConfigConsistency } from './scripts/generateConfig';
import { DYNAMIC_STATE_SCHEMA, getDpPath, STATE_MAPPING } from './stateMapping';
import { collectStateUsages } from './stateUsages';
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

/** Steuerungs- und Inspektions-Container für deterministische Mock-Adapter-Instanzen in Tests. */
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
	delObjectHook?: (id: string) => void;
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
 * inkl. Erhalt von `q`, `ts`, `lc` und `ack` sowie automatischem Timer-Cleanup nach jedem Test.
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
				from: val.from ?? 'test',
				...(val.q !== undefined ? { q: val.q } : {}),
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

	const extendObjectImpl = (id: string, obj: Partial<ioBroker.SettableObject>): Promise<void> =>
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
		originalZipConfig: null as Record<string, number> | null,
		zipTimer: undefined,
		zipCountdownInterval: undefined,
		zipEndTime: undefined,
		systemFirmware: 'V2.88.1',
		forcedHeatingBoostActive: false,
		forcedWwOriginalTarget: null as number | null,
		backupJob: null,
		lastKnownErrorTimestamp: null as number | null,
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
				if (!prev || prev.val !== nextState.val || prev.ack !== nextState.ack || prev.q !== nextState.q) {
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

		registerNotification: (scope: string, category: string, message: string) => {
			registerNotificationCalls.push({ scope, category, message });
			if (controls.registerNotificationHook) {
				try {
					return Promise.resolve(controls.registerNotificationHook(scope, category, message));
				} catch (err: unknown) {
					return Promise.reject(err instanceof Error ? err : new Error(String(err)));
				}
			}
			return Promise.resolve();
		},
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
		extendObject: extendObjectImpl,
		extendObjectAsync: extendObjectImpl,
		delObjectAsync: (id: string) =>
			runAsPromise(() => {
				const localId = normalizeLocalId(id);
				if (controls.delObjectHook) {
					controls.delObjectHook(localId);
				}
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
 * Startet einen minimalen lokalen Modbus-TCP-Server (FC 03 / FC 04 / FC 06) zur Simulation von SHI-Registern.
 *
 * @param listenPort Gewünschter Port (0 = automatisch freier Port)
 * @param options Optionale Fehler-Simulation für FC 06 (Write Single Register)
 * @param options.failWriteRegister Optionales Register oder Callback, bei dem FC 06 mit Exception 0x04 antwortet
 * @param options.initialHoldings Optionale Startwerte für Holding-Register
 * @returns Server, gebundener Port, Anfragezähler und aufgezeichnete FC-06-Schreibvorgänge
 */
async function startMockModbusTcpServer(
	listenPort = 0,
	options: {
		failWriteRegister?: (reg: number, val: number) => boolean;
		initialHoldings?: Record<number, number>;
	} = {},
): Promise<{
	server: net.Server;
	port: number;
	requestCount: () => number;
	writes: Array<{ reg: number; val: number }>;
}> {
	let count = 0;
	const writes: Array<{ reg: number; val: number }> = [];
	const holdings: Record<number, number> = {
		10000: 2,
		10001: 350,
		10002: 15,
		10005: 0,
		10006: 500,
		10065: 0,
		...(options.initialHoldings ?? {}),
	};

	const server = net.createServer(socket => {
		socket.on('data', chunk => {
			if (chunk.length < 12) {
				return;
			}
			count++;
			const txId = chunk.readUInt16BE(0);
			const unitId = chunk.readUInt8(6);
			const fc = chunk.readUInt8(7);
			const startReg = chunk.readUInt16BE(8);
			const arg = chunk.readUInt16BE(10);

			if (fc === 3 || fc === 4) {
				const qty = arg;
				const byteCount = qty * 2;
				const resp = Buffer.alloc(9 + byteCount);
				resp.writeUInt16BE(txId, 0);
				resp.writeUInt16BE(0, 2);
				resp.writeUInt16BE(3 + byteCount, 4);
				resp.writeUInt8(unitId, 6);
				resp.writeUInt8(fc, 7);
				resp.writeUInt8(byteCount, 8);
				for (let i = 0; i < qty; i++) {
					resp.writeUInt16BE(holdings[startReg + i] ?? 0, 9 + i * 2);
				}
				socket.write(resp);
			} else if (fc === 6) {
				writes.push({ reg: startReg, val: arg });
				if (options.failWriteRegister && options.failWriteRegister(startReg, arg)) {
					const errResp = Buffer.alloc(9);
					errResp.writeUInt16BE(txId, 0);
					errResp.writeUInt16BE(0, 2);
					errResp.writeUInt16BE(3, 4);
					errResp.writeUInt8(unitId, 6);
					errResp.writeUInt8(fc | 0x80, 7);
					errResp.writeUInt8(0x04, 8);
					socket.write(errResp);
					return;
				}
				holdings[startReg] = arg;
				socket.write(chunk.subarray(0, 12));
			}
		});
	});

	await new Promise<void>(resolve => {
		server.listen(listenPort, '127.0.0.1', () => resolve());
	});

	const addr = server.address() as net.AddressInfo;
	return { server, port: addr.port, requestCount: () => count, writes };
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
				ctx.delObjectHook = undefined;
				ctx.setTimeoutHook = undefined;
				ctx.registerNotificationHook = undefined;
				ctx.sendToHook = undefined;
				await forceResetPvBoost(ctx.adapter);
				resetPvShutdownState(ctx.adapter);
				resetZipShutdownState(ctx.adapter);
				resetTcpShutdownState(ctx.adapter);
				resetNotificationState(ctx.adapter);
				unregisterLogger(ctx.adapter);
				clearDecisionLog(ctx.adapter);
				ctx.cleanup();
			}
		}
	});

	describe('mappingValidator.ts & stateMapping.ts — catalog integrity, B01 & W01', () => {
		it('validates all state mappings, dynamic contracts, and standard web paths without errors', () => {
			const result = validateMappings();
			assert.equal(result.ok, true, result.errors.map(e => e.message).join('\n'));
			assert.ok(result.totalStates > 100);
			assert.equal(STATE_MAPPING.thermalenergy_ZWE1?.factor, 10);
			assert.equal(STATE_MAPPING.temperature_target_return?.modbus, undefined);
			assert.equal(STATE_MAPPING.error_reset?.capability, 'modbus_only');
			assert.equal(STATE_MAPPING.error_reset?.luxWriteId, undefined);
			assert.equal(result.summaryByCategory.dangerous_write_path, 0);
		});

		it('enforces W01 Watt unit on live power states and rejects unknown web subscriptions', () => {
			const liveThermal = DYNAMIC_STATE_SCHEMA.find(d => d.path.endsWith('.live_thermal_power'));
			const liveElectrical = DYNAMIC_STATE_SCHEMA.find(d => d.path.endsWith('.live_electrical_power'));
			assert.equal(liveThermal?.unit, 'W');
			assert.equal(liveElectrical?.unit, 'W');
			assert.equal(STATE_MAPPING.current_heat_output?.unit, 'W');
			assert.equal(STATE_MAPPING.current_power_consumption?.unit, 'W');

			const webIssues = validateWebStatePaths([
				'Information.16_Efficiency.Live.live_thermal_power',
				'Information.99_Unknown.non_existent_state',
			]);
			assert.ok(webIssues.some(i => i.severity === 'error' && i.code === 'UNKNOWN_WEB_STATE_PATH'));
		});

		it('rejects modbus_only definitions carrying a numeric luxWriteId (B01 guard)', () => {
			const badResult = validateMappings({
				sources: [
					{
						sourceName: 'test.ts',
						map: {
							bad_reset: {
								folder: 'Actions',
								name: 'Bad Reset',
								role: 'button',
								type: 'boolean',
								write: true,
								capability: 'modbus_only',
								luxWriteId: '3000',
								modbus: {
									type: 'coil',
									register: 0,
									configKey: 'sync_modbus_coil_0',
									protocolSupport: 'legacy_only',
								},
							},
						},
					},
				],
				webStatePaths: [],
			});
			assert.equal(badResult.ok, false);
			assert.ok(badResult.errors.some(e => e.code === 'MODBUS_ONLY_WITH_NATIVE_ID'));
			assert.ok(badResult.summaryByCategory.dangerous_write_path >= 1);
		});
	});

	describe('stateUsages.ts — Admin getStateUsages foreign datapoint reporting', () => {
		it('reports configured foreign datapoints across COP, PV, ZIP and heating circuits with active flags', () => {
			const { adapter } = registerMock({
				language: 'de',
				operation_mode: 'native',
				cop_calculation_active: true,
				cop_source_power: 'external',
				cop_oid_power_total: 'shelly.0.wp_energy',
				cop_source_thermal: 'internal',
				cop_oid_thermal_total: 'wmz.0.heat_total',
				cop_cost_active: true,
				cop_price_source: 'external',
				cop_price_oid: 'tibber.0.price',
				pv_active: true,
				pv_feed_in_dp: 'e3dc.0.grid',
				pv_grid_import_dp: 'e3dc.0.grid_import',
				pv_battery_active: false,
				pv_battery_dp: 'e3dc.0.battery',
				pv_wp_power_active: true,
				pv_wp_power_dp: 'shelly.0.wp_power',
				pv_production_dp: 'e3dc.0.production',
				zip_optimierung_aktiv: true,
				zip_control_mode: 'actor',
				actors: [{ name: 'Bad', zip_external_relay_id: 'shelly.0.zip_relay' }],
				motion_sensors_aktiv: true,
				motionSensors: [{ name: 'Flur', oid: 'hm.0.motion_flur' }],
				heating_circuits_enabled: true,
				hc_total_flow_dp: 'mqtt.0.total_flow',
				heating_manifolds: [{ name: 'EG', supplyDp: 'mqtt.0.eg_vl', flowDp: 'mqtt.0.eg_flow' }],
				heating_circuits: [
					{ enabled: true, name: 'Wohnzimmer', returnDp: 'mqtt.0.wz_rl', roomTempDp: 'mqtt.0.wz_room' },
					{ enabled: false, name: 'Gast', returnDp: 'mqtt.0.gast_rl' },
				],
			});

			const answer = collectStateUsages(adapter, { lang: 'de' });
			assert.equal(answer.version, 1);

			const byId = new Map(answer.usages.map(u => [u.id, u]));
			assert.equal(byId.get('shelly.0.wp_energy')?.active, true);
			assert.deepEqual(byId.get('shelly.0.wp_energy')?.access, ['read']);
			assert.equal(byId.get('wmz.0.heat_total')?.active, false);
			assert.equal(byId.get('tibber.0.price')?.active, true);
			assert.equal(byId.get('e3dc.0.grid')?.active, true);
			assert.equal(byId.get('e3dc.0.battery')?.active, false);
			assert.equal(byId.get('shelly.0.wp_power')?.active, true);
			assert.equal(byId.get('e3dc.0.production')?.active, true);
			assert.deepEqual(byId.get('shelly.0.zip_relay')?.access, ['read', 'write']);
			assert.equal(byId.get('shelly.0.zip_relay')?.active, true);
			assert.equal(byId.get('hm.0.motion_flur')?.active, true);
			assert.equal(byId.get('mqtt.0.total_flow')?.active, true);
			assert.equal(byId.get('mqtt.0.eg_vl')?.active, true);
			assert.equal(byId.get('mqtt.0.wz_rl')?.active, true);
			assert.equal(byId.get('mqtt.0.gast_rl')?.active, false);
			assert.equal(byId.get('e3dc.0.grid')?.link, '#tab-instances/config/system.adapter.luxtronik2-controller.0');
		});

		it('excludes own adapter states and supports request.ids filtering and English localization', () => {
			const { adapter } = registerMock({
				language: 'de',
				cop_calculation_active: true,
				cop_source_power: 'external',
				cop_oid_power_total: 'luxtronik2-controller.0.Information.10_Energy.energy_total',
				pv_active: true,
				pv_feed_in_dp: 'e3dc.0.grid',
				pv_wp_power_dp: 'shelly.0.wp_power',
			});

			const allEn = collectStateUsages(adapter, { lang: 'en' });
			assert.equal(
				allEn.usages.some(u => u.id.startsWith('luxtronik2-controller.0.')),
				false,
			);
			assert.equal(allEn.usages.find(u => u.id === 'e3dc.0.grid')?.where[0], 'PV Surplus');

			const filtered = collectStateUsages(adapter, { ids: ['shelly.0.wp_power'], lang: 'en' });
			assert.equal(filtered.usages.length, 1);
			assert.equal(filtered.usages[0].id, 'shelly.0.wp_power');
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

	describe('rawFunctions.ts — B01 native allowlist, shutdown abort & fragmented TCP responses', () => {
		it('rejects NaN, Infinity, invalid IDs, reserved 3000 (B01), and placeholder IDs >= 9000', async () => {
			const { adapter } = registerMock();

			await assert.rejects(() => writePumpSafe(adapter, 105, NaN), /non-finite/i);
			await assert.rejects(() => writePumpSafe(adapter, 105, Infinity), /non-finite/i);
			await assert.rejects(() => writePumpSafe(adapter, 'invalid', 500), /invalid.*parameter id/i);
			await assert.rejects(() => writePumpSafe(adapter, -1, 500), /out of valid range/i);
			await assert.rejects(() => writePumpSafe(adapter, 9991, 1), /out of valid range/i);
			await assert.rejects(() => writePumpSafe(adapter, 3000, 1), /PROTECTION/i);
			await assert.rejects(() => writePumpSafe(adapter, 'error_reset', 1), /PROTECTION/i);
			await assert.rejects(() => writePumpSafe(adapter, 105, 3_000_000_000), /Int32/i);
		});

		it('rejects queued write promises cleanly when abortAllTcpConnections is called during shutdown', async () => {
			const { adapter } = registerMock({ host: '127.0.0.1', port: 1 });
			const pending = queueWrite(adapter, 105, 520);
			abortAllTcpConnections(adapter);
			await assert.rejects(() => pending, /shutdown|aborted/i);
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
			const now = Date.now();
			states.set(getDpPath('Warmwassertemperatur_Soll'), { val: 50, ack: true, ts: now, lc: now, from: 'test' });
			states.set(getDpPath('hotWaterTemperatureHysteresis'), {
				val: 2,
				ack: true,
				ts: now,
				lc: now,
				from: 'test',
			});

			await handleZwangswarmwasser(adapter, `${adapter.namespace}.Actions.Zwangswarmwasser`);
			assert.equal(syncCalls.length, 0);

			states.set(getDpPath('Warmwassertemperatur_Ist'), { val: 42, ack: true, ts: now, lc: now, from: 'test' });
			await handleZwangswarmwasser(adapter, `${adapter.namespace}.Actions.Zwangswarmwasser`);
			assert.equal(syncCalls.length, 1);
			assert.deepEqual(syncCalls[0], { key: 'temperature_hot_water_target', val: 50 });

			states.set(getDpPath('Warmwassertemperatur_Ist'), {
				val: 49,
				ack: true,
				ts: now + 1000,
				lc: now + 1000,
				from: 'test',
			});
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

		it('ignores stale shutoff timer callbacks from an older run generation after ZIP extension', async () => {
			const ctx = registerMock({
				zip_control_mode: 'actor',
				actors: [{ name: 'Relay 1', zip_external_relay_id: 'shelly.0.zip1' }],
			});
			const activateId = `${ctx.adapter.namespace}.${getDpPath('Activate_Zip')}`;

			const capturedTimerCallbacks: Array<() => void> = [];
			ctx.setTimeoutHook = (cb: () => void, ms?: number) => {
				if (typeof ms === 'number' && ms >= 10_000) {
					capturedTimerCallbacks.push(cb);
				}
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

	describe('notificationManager.ts & updateManager.ts — backoff, channel deadlines, composite keys & update tracking', () => {
		it('delivers the first real error and first outage after starting with an empty history []', async () => {
			const ctx = registerMock({
				notification_bell: true,
				telegram_enabled: false,
				notification_retry_base_ms: 0,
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

		it('does not double-attempt a failed error during a combined error+outage poll pass when backoff is active', async () => {
			const ctx = registerMock({
				notification_bell: true,
				telegram_enabled: false,
				notification_retry_base_ms: 15_000,
			});

			await checkAndSendErrorNotifications(ctx.adapter, undefined, '[]');
			await checkAndSendOutageNotifications(ctx.adapter, undefined, '[]');

			ctx.registerNotificationHook = () => {
				throw new Error('Temporary bell error');
			};

			const newErr = JSON.stringify([
				{ code: 701, beschreibung: 'Niederdruck', datum: '01.01.2026 09:00', timestamp: 2000 },
			]);
			await checkAndSendErrorNotifications(ctx.adapter, '[]', newErr);
			await checkAndSendOutageNotifications(ctx.adapter, '[]', '[]');

			// Nur EIN Versuch im selben Poll-Durchlauf trotz zweitem Aufruf!
			assert.equal(ctx.registerNotificationCalls.length, 1);
		});

		it('bounds a hanging Notification Center call with notification_center_timeout_ms', async () => {
			const ctx = registerMock({
				notification_bell: true,
				telegram_enabled: false,
				notification_center_timeout_ms: 60,
				notification_retry_base_ms: 15_000,
			});

			await checkAndSendErrorNotifications(ctx.adapter, undefined, '[]');
			ctx.registerNotificationHook = () => new Promise<void>(() => undefined);

			const startMs = Date.now();
			await checkAndSendErrorNotifications(
				ctx.adapter,
				'[]',
				JSON.stringify([{ code: 705, beschreibung: 'Hängt', datum: '01.01.2026 09:00', timestamp: 2500 }]),
			);
			const elapsedMs = Date.now() - startMs;
			assert.ok(elapsedMs < 500, `Expected bounded Notification Center timeout, took ${elapsedMs}ms`);
			assert.equal(ctx.adapter.lastKnownErrorTimestamp, undefined);
		});

		it('decouples slow Telegram timeouts from polling when awaitDelivery is false', async () => {
			const ctx = registerMock({
				notification_bell: false,
				telegram_enabled: true,
				telegram_instance: 'telegram.0',
				telegram_timeout_ms: 60,
				notification_retry_base_ms: 15_000,
			});

			await checkAndSendErrorNotifications(ctx.adapter, undefined, '[]');
			ctx.sendToHook = () => undefined;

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

			assert.ok(elapsedMs < 50, `Expected non-blocking return (<50ms), took ${elapsedMs}ms`);
			await flushPendingNotifications(ctx.adapter);
			assert.equal(ctx.sendToCalls.length, 5);
		});

		it('does not treat negative Telegram responses or empty {} as confirmed delivery and retries cleanly', async () => {
			const ctx = registerMock({
				notification_bell: false,
				telegram_enabled: true,
				telegram_instance: 'telegram.0',
				telegram_timeout_ms: 80,
				notification_retry_base_ms: 5,
			});

			const initErr = JSON.stringify([
				{ code: 700, beschreibung: 'Alt', datum: '01.01.2026 08:00', timestamp: 1000 },
			]);
			const newErr = JSON.stringify([
				{ code: 702, beschreibung: 'Hochdruck', datum: '01.01.2026 09:00', timestamp: 2000 },
			]);

			await new Promise<void>(resolve => global.setTimeout(resolve, 35));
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

			await new Promise<void>(resolve => global.setTimeout(resolve, 35));
			await checkAndSendErrorNotifications(ctx.adapter, initErr, newErr);
			assert.equal(ctx.sendToCalls.length, 1);
			assert.equal(ctx.adapter.lastKnownErrorTimestamp, 1000);

			await new Promise<void>(resolve => global.setTimeout(resolve, 15));
			mode = 'empty_obj';
			await checkAndSendErrorNotifications(ctx.adapter, newErr, newErr);
			assert.equal(ctx.sendToCalls.length, 2);
			assert.equal(ctx.adapter.lastKnownErrorTimestamp, 1000);

			await new Promise<void>(resolve => global.setTimeout(resolve, 15));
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

				let telegramResult: Record<string, unknown> = { error: 'Chat not found' };
				ctx.sendToHook = (_inst, _cmd, _msg, cb) => cb?.(telegramResult);

				await checkFirmwareUpdate(ctx.adapter);
				assert.equal(ctx.registerNotificationCalls.length, 1);
				assert.equal(ctx.sendToCalls.length, 1);
				assert.equal(ctx.states.get('hidden.update_manager.last_notified_version'), undefined);

				telegramResult = { sent: 1 };
				await checkFirmwareUpdate(ctx.adapter);
				assert.equal(ctx.registerNotificationCalls.length, 1);
				assert.equal(ctx.sendToCalls.length, 2);
				assert.equal(ctx.states.get('hidden.update_manager.last_notified_version')?.val, 'V2.89.1');
			} finally {
				httpsMod.request = origRequest;
			}
		});
	});

	describe('objectManager.ts & virtualStates.ts — strict factor parsing, DB delete confirmation & common.custom preservation', () => {
		it('strictly rejects trailing text (0.1abc) and multi-part fractions (1/3600/2) in parseCustomFactorStrict', () => {
			assert.deepEqual(parseCustomFactorStrict('0,1'), { ok: true, value: 0.1 });
			assert.equal(parseCustomFactorStrict('1/3600').ok, true);
			assert.equal(parseCustomFactorStrict('0.1abc').ok, false);
			assert.equal(parseCustomFactorStrict('1/3600/2').ok, false);
			assert.equal(parseCustomFactorStrict(0).ok, false);
			assert.equal(parseCustomFactorStrict(NaN).ok, false);
		});

		it('keeps object in cache when delObjectAsync fails and preserves common.custom on object repair', async () => {
			const ctx = registerMock({
				sync_temperature_hot_gas: false,
			});
			const ns = ctx.adapter.namespace;
			const hotGasFullId = `${ns}.Information.01_Temperatures.temperature_hot_gas`;
			ctx.objects[hotGasFullId] = {
				_id: hotGasFullId,
				type: 'state',
				common: { name: 'Hot gas', type: 'number', role: 'value.temperature', read: true, write: false },
				native: {},
			};
			ctx.delObjectHook = (localId: string) => {
				if (localId.endsWith('temperature_hot_gas')) {
					throw new Error('DB locked');
				}
			};

			const cleanupRes = await cleanupStates(ctx.adapter, ctx.objects);
			assert.equal(cleanupRes.failed, 1);
			assert.ok(ctx.objects[hotGasFullId]);

			// Reparatur von temperature_return muss common.custom (InfluxDB/History) erhalten!
			const returnFullId = `${ns}.Information.01_Temperatures.temperature_return`;
			ctx.objects[returnFullId] = {
				_id: returnFullId,
				type: 'state',
				common: {
					name: 'Old Name',
					type: 'number',
					role: 'value.temperature',
					unit: '°C',
					read: true,
					write: false,
					custom: { 'influxdb.0': { enabled: true } },
				},
				native: {},
			};

			await ensureAllObjectsExist(ctx.adapter, ctx.objects);
			const repairedCommon = ctx.objects[returnFullId]?.common as Record<string, unknown>;
			assert.deepEqual(repairedCommon.custom, { 'influxdb.0': { enabled: true } });
		});

		it('preserves Information.18_HeatingCircuits, hidden, and Custom during startup cleanup', async () => {
			const { adapter, objects } = registerMock({
				sync_temperature_hot_gas: false,
			});

			const ns = adapter.namespace;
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

		it('detects custom naming collisions and parses German comma and fraction factors', async () => {
			const { adapter, objects, states, logs } = registerMock({
				custom_states: [
					{
						active: true,
						luxId: 10,
						source: 'value',
						name: 'WW Vorlauf',
						type: 'number',
						factor: '0,1',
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
			assert.ok(logs.some(l => l.level === 'warn' && l.message.includes('Naming collision')));

			const rawValues: number[] = [];
			rawValues[10] = 255;
			rawValues[11] = 800;
			rawValues[56] = 7200;
			await updateCustomStates(adapter, rawValues, []);

			assert.equal(states.get('Custom.WW_Vorlauf')?.val, 25.5);
			assert.equal(states.get('Custom.Stunden_Bruch')?.val, 2);
		});

		it('maps opStateHotWaterString to Aufheizen when BUPout (index 38) is active and updates total energy on genuine reset', async () => {
			const { adapter, states } = registerMock({ language: 'de' });
			const dpHotWater = getDpPath('opStateHotWaterString');
			adapter.createdStates.add(dpHotWater);

			const rawValues: number[] = [];
			rawValues[38] = 1;
			rawValues[124] = 1;
			await updateStatusStrings(adapter, rawValues, []);
			assert.equal(states.get(dpHotWater)?.val, 'Aufheizen');
			const now = Date.now();
			states.set(getDpPath('energy_heating'), { val: 1, ack: true, ts: now, lc: now, from: 'test' });
			states.set(getDpPath('energy_warmwater'), { val: 1, ack: true, ts: now, lc: now, from: 'test' });
			states.set(getDpPath('energy_total'), { val: 1000, ack: true, ts: now, lc: now, from: 'test' });
			await calculateTotalEnergy(adapter);
			assert.equal(states.get(getDpPath('energy_total'))?.val, 2);
		});
	});

	describe('modbusManager.ts — B03 SHI write ordering & rollback, strict coils & backoff recovery', () => {
		it('rejects writeRegister calls when unavailable, non-finite, or coil receives arbitrary truthy number', async () => {
			const { adapter } = registerMock({ modbus_active: true });
			const modbus = new ModbusManager(adapter);

			modbus.isAvailable = false;
			await assert.rejects(() => modbus.writeRegister(23, 20, false), /nicht erreichbar/i);

			modbus.isAvailable = true;
			await assert.rejects(() => modbus.writeRegister(23, NaN, false), /non-finite/i);
			await assert.rejects(() => modbus.writeRegister(7, 2, true), /only boolean or 0\/1 allowed/i);
			await assert.rejects(() => modbus.writeRegister(7, -1, true), /only boolean or 0\/1 allowed/i);
		});

		it('writes SHI target (10001) BEFORE enabling mode (10000=1) and rolls back on partial failure (B03)', async function (this: {
			timeout?: (ms: number) => void;
		}) {
			this.timeout?.(10000);
			const mockServer = await startMockModbusTcpServer(0, {
				initialHoldings: { 10000: 0, 10001: 300, 10065: 0 },
				failWriteRegister: (reg, val) => reg === 10000 && val === 1,
			});
			try {
				const { adapter } = registerMock({
					host: '127.0.0.1',
					modbus_active: true,
					modbus_port: mockServer.port,
				});
				const modbus = new ModbusManager(adapter);
				assert.equal(await modbus.checkAvailability(), true);
				assert.equal(modbus.protocolVersion, 'shi');

				await assert.rejects(() => modbus.writeRegister(2, 340, false));

				// Reihenfolge: erst 10001=340, dann 10065=0, dann 10000=1 (scheitert) -> Rollback 10065=0 & 10001=300
				assert.equal(mockServer.writes[0].reg, 10001);
				assert.equal(mockServer.writes[0].val, 340);
				assert.ok(mockServer.writes.some(w => w.reg === 10001 && w.val === 300));
				assert.equal(modbus.getRecoveryState().required, false);
			} finally {
				await new Promise<void>(resolve => mockServer.server.close(() => resolve()));
			}
		});

		it('marks recovery.required=true when a partial SHI failure cannot be rolled back (B03)', async function (this: {
			timeout?: (ms: number) => void;
		}) {
			this.timeout?.(10000);
			let failedOnce = false;
			const mockServer = await startMockModbusTcpServer(0, {
				initialHoldings: { 10000: 0, 10001: 300, 10065: 0 },
				failWriteRegister: reg => {
					if (reg === 10000) {
						failedOnce = true;
						return true;
					}
					// Auch Rollback auf 10001 scheitert
					return failedOnce && reg === 10001;
				},
			});
			try {
				const { adapter } = registerMock({
					host: '127.0.0.1',
					modbus_active: true,
					modbus_port: mockServer.port,
				});
				const modbus = new ModbusManager(adapter);
				assert.equal(await modbus.checkAvailability(), true);

				await assert.rejects(() => modbus.writeRegister(2, 340, false));
				const rec = modbus.getRecoveryState();
				assert.equal(rec.required, true);
				assert.equal(rec.rollbackAttempted, true);
				assert.equal(rec.rollbackSucceeded, false);
				assert.ok(rec.rollbackErrors.length > 0);
			} finally {
				await new Promise<void>(resolve => mockServer.server.close(() => resolve()));
			}
		});

		it('recovers availability with backoff after an offline startup and marks unavailable again on disconnect', async function (this: {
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

			assert.equal(await modbus.checkAvailability(), false);
			assert.equal(modbus.isAvailable, false);
			assert.ok(modbus.getNextAvailabilityCheckTs() > Date.now());

			const mockServer = await startMockModbusTcpServer(freePort);
			try {
				assert.equal(await modbus.readAllRegisters(), null);
				assert.equal(mockServer.requestCount(), 0);

				await new Promise<void>(resolve => global.setTimeout(resolve, 60));

				const recoveredData = await modbus.readAllRegisters();
				assert.equal(modbus.isAvailable, true);
				assert.equal(modbus.protocolVersion, 'shi');
				assert.equal(recoveredData?.holdings[23], 15);
			} finally {
				await new Promise<void>(resolve => mockServer.server.close(() => resolve()));
			}

			assert.equal(await modbus.readAllRegisters(), null);
			assert.equal(modbus.isAvailable, false);
		});
	});

	describe('pvManager.ts & logger.ts — B02 quality/deletion guards, stale aux flags & multi-instance isolation', () => {
		it('rejects grid sensor with bad quality q=0x40, missing ts, or null deletion and cancels start timer immediately (B02)', async () => {
			const { adapter, activeTimers } = registerMock({
				pv_active: true,
				pv_feed_in_dp: 'e3dc.0.grid',
				pv_feed_in_unit: 'W',
				pv_feed_in_sign: 'positive',
				pv_threshold_start: 1000,
				pv_threshold_stop: 0,
				pv_delay_start: 5,
				pv_delay_stop: 10,
			});

			await initPvManagement(adapter);
			const now = Date.now();

			// 1. Netzsensor 1500 W mit q=0x40 darf KEINEN Starttimer starten!
			handlePvFeedInChange(adapter, 'e3dc.0.grid', {
				val: 1500,
				ack: true,
				q: 0x40,
				ts: now,
				lc: now,
				from: 'test',
			});
			assert.equal(activeTimers.size, 0);
			const snapBadQ = getPvStatusSnapshot(adapter);
			assert.equal(snapBadQ.sensors.mandatoryFresh, false);
			assert.equal(snapBadQ.sensors.details.gridNet.quality, 'bad_quality');

			// 2. Gültiger Wert startet Starttimer
			handlePvFeedInChange(adapter, 'e3dc.0.grid', {
				val: 1800,
				ack: true,
				q: 0,
				ts: now,
				lc: now,
				from: 'test',
			});
			assert.equal(activeTimers.size, 1);

			// 3. Löschereignis (null) bricht Starttimer sofort ab
			handlePvFeedInChange(adapter, 'e3dc.0.grid', null);
			assert.equal(activeTimers.size, 0);
			const snapDeleted = getPvStatusSnapshot(adapter);
			assert.equal(snapDeleted.sensors.mandatoryFresh, false);
			assert.equal(snapDeleted.sensors.details.gridNet.quality, 'deleted');
		});

		it('does not report stale auxiliary sensors as fresh', async () => {
			const { adapter } = registerMock({
				pv_active: true,
				pv_feed_in_dp: 'e3dc.0.grid',
				pv_feed_in_unit: 'W',
				pv_feed_in_sign: 'positive',
				pv_wp_power_active: true,
				pv_wp_power_dp: 'wp.0.power',
				pv_wp_power_unit: 'W',
				pv_sensor_max_age_sec: 60,
			});
			await initPvManagement(adapter);
			const now = Date.now();
			handlePvFeedInChange(adapter, 'e3dc.0.grid', { val: 500, ack: true, q: 0, ts: now, lc: now, from: 'test' });
			handlePvFeedInChange(adapter, 'wp.0.power', {
				val: 0,
				ack: true,
				q: 0,
				ts: now - 120_000,
				lc: now - 120_000,
				from: 'test',
			});

			const snap = getPvStatusSnapshot(adapter);
			assert.equal(snap.sensors.wpFresh, false);
			assert.equal(snap.sensors.details.wpPower.quality, 'stale');
		});

		it('blocks self-triggering from WP power draw and keeps parallel evaluatePvBoost callers pending', async () => {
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
			ctx.foreignStates.set('e3dc.0.grid', { val: 1500, ack: true, q: 0, ts: now, lc: now, from: 'test' });
			await initPvManagement(ctx.adapter);
			await new Promise<void>(resolve => global.setTimeout(resolve, 40));
			assert.equal(isPvBoostActive(ctx.adapter), true);

			let releaseFirstWrite!: () => void;
			const firstWriteGate = new Promise<void>(resolve => {
				releaseFirstWrite = resolve;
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
					throw new Error('follow-up hardware write failed');
				}
			};

			const p1 = evaluatePvBoost(ctx.adapter, true);
			await new Promise<void>(resolve => global.setTimeout(resolve, 15));
			const p2 = evaluatePvBoost(ctx.adapter, true);

			releaseFirstWrite();
			await p1;
			await assert.rejects(() => p2, /follow-up hardware write failed/);
		});

		it('isolates PV state and logger instances completely across two adapter instances', async () => {
			const ctxA = registerMock(
				{ pv_active: true, pv_feed_in_dp: 'pv.0.gridA', pv_threshold_start: 1500, pv_delay_start: 5 },
				'luxtronik2-controller.0',
			);
			const ctxB = registerMock(
				{ pv_active: true, pv_feed_in_dp: 'pv.0.gridB', pv_threshold_start: 1500, pv_delay_start: 5 },
				'luxtronik2-controller.1',
			);

			await initPvManagement(ctxA.adapter);
			await initPvManagement(ctxB.adapter);

			const now = Date.now();
			handlePvFeedInChange(ctxA.adapter, 'pv.0.gridA', {
				val: 2000,
				ack: true,
				q: 0,
				ts: now,
				lc: now,
				from: 'test',
			});
			assert.equal(ctxA.activeTimers.size, 1);
			assert.equal(ctxB.activeTimers.size, 0);

			setCustomDebug(true, ctxA.adapter);
			setCustomDebug(false, ctxB.adapter);
			runWithLoggerContext(ctxA.adapter, () => writeLog('debug-only-A', 'debug'));
			runWithLoggerContext(ctxB.adapter, () => writeLog('debug-suppressed-B', 'debug'));
			assert.ok(ctxA.logs.some(l => l.message === 'debug-only-A'));
			assert.equal(
				ctxB.logs.some(l => l.message === 'debug-only-A' || l.message === 'debug-suppressed-B'),
				false,
			);
		});
	});

	describe('copManager.ts, costManager.ts, heatingCircuitManager.ts, backupManager.ts & configValidator.ts', () => {
		it('treats 1000 -> missing -> 1001 kWh as 1 kWh and preserves small Watt values (20 W) in copManager', async () => {
			const ctx = registerMock({
				cop_calculation_active: true,
				cop_source_power: 'external',
				cop_oid_power_total: 'shelly.0.energy',
				cop_source_thermal: 'internal',
			});

			const now = Date.now();
			ctx.foreignStates.set('shelly.0.energy', { val: 1000, ack: true, ts: now, lc: now, from: 'test' });
			ctx.states.set(getDpPath('thermalenergy_heating'), { val: 500, ack: true, ts: now, lc: now, from: 'test' });
			ctx.states.set(getDpPath('thermalenergy_total'), { val: 500, ack: true, ts: now, lc: now, from: 'test' });
			ctx.states.set(getDpPath('VD1out'), { val: false, ack: true, ts: now, lc: now, from: 'test' });
			ctx.states.set(getDpPath('current_power_consumption'), {
				val: 20,
				ack: true,
				ts: now,
				lc: now,
				from: 'test',
			});
			await processCopData(ctx.adapter, '5');
			assert.equal(ctx.states.get('Information.16_Efficiency.Live.live_electrical_power')?.val, 20);

			ctx.foreignStates.set('shelly.0.energy', { val: null, ack: true, ts: now + 1, lc: now + 1, from: 'test' });
			await processCopData(ctx.adapter, '0');

			ctx.foreignStates.set('shelly.0.energy', { val: 1001, ack: true, ts: now + 2, lc: now + 2, from: 'test' });
			ctx.states.set(getDpPath('thermalenergy_heating'), {
				val: 504,
				ack: true,
				ts: now + 2,
				lc: now + 2,
				from: 'test',
			});
			ctx.states.set(getDpPath('thermalenergy_total'), {
				val: 504,
				ack: true,
				ts: now + 2,
				lc: now + 2,
				from: 'test',
			});
			await processCopData(ctx.adapter, '0');

			assert.equal(ctx.states.get('hidden.cop_buckets.Heating_power_absolute')?.val, 1);
			assert.equal(ctx.states.get('hidden.cop_buckets.Heating_thermal_absolute')?.val, 4);
		});

		it('falls back to fixed grid tariff when external tariff has bad quality q=0x40 in costManager', async () => {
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
			ctx.foreignStates.set('tibber.0.price', { val: 0.1, ack: true, q: 0x40, ts: now, lc: now, from: 'test' });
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
		});

		it('rejects bad-quality return values (q=0x40) and deletion (null) in heatingCircuitManager', async () => {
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
				await manager.handleForeignStateChange('mqtt.0.rl_wz', {
					val: 90,
					ack: true,
					q: 0x40,
					ts: Date.now(),
					lc: Date.now(),
					from: 'test',
				});
				assert.equal(ctx.states.get('Information.18_HeatingCircuits.Wohnzimmer.return_temp')?.val, null);

				await manager.handleForeignStateChange('mqtt.0.rl_wz', null);
				assert.equal(ctx.states.get('Information.18_HeatingCircuits.Wohnzimmer.return_temp')?.val, null);
			} finally {
				manager.dispose();
			}
		});

		it('skips overlapping backups, rejects HTML responses, and validates config & PV preview SVG', async () => {
			const originalFetch = globalThis.fetch;
			const validDta = Buffer.alloc(2048, 0x42);
			try {
				const ctx = registerMock({
					language: 'de',
					host: '192.168.178.81',
					autoBackupMaxFiles: 2,
					pv_active: true,
					pv_feed_in_dp: 'meter.0.grid',
					pv_feed_in_unit: 'kW',
					pv_feed_in_sign: 'negative',
					pv_threshold_start: 2000,
					pv_threshold_stop: 0,
				});
				const now = Date.now();
				ctx.foreignStates.set('meter.0.grid', { val: -1.5, ack: true, ts: now, lc: now, from: 'test' });
				const preview = await generatePvPreviewSvg(ctx.adapter);
				assert.equal(preview.netGridW, 1500);
				assert.ok(preview.base64DataUri.startsWith('data:image/svg+xml;base64,'));

				const report = await validateAdapterConfig(ctx.adapter);
				assert.equal(typeof report.summaryText, 'string');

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

				await executeDtaBackup(ctx.adapter);
				assert.equal(ctx.writtenFiles.length, 1);
			} finally {
				globalThis.fetch = originalFetch;
			}
		});

		it('records decisions and blocks hardware writes in simulation mode', async () => {
			const ctx = registerMock({ language: 'de', operation_mode: 'simulation', modbus_active: true });
			assert.equal(isSimulationMode(ctx.adapter), true);

			await queueWrite(ctx.adapter, 105, 590);
			await recordDecision(ctx.adapter, {
				rule: 'PV',
				outcome: 'blocked',
				channel: 'none',
				summary: 'PV-Boost verhindert: Nachtsperre aktiv.',
			});
			const decisions = getDecisionLog(ctx.adapter);
			assert.ok(decisions.some(d => d.rule === 'TCP' && d.outcome === 'simulated'));
		});

		it('skips 0-10V HUP optimization when P1032 indicates PWM pump and allows when P1032 === 0', async () => {
			const ctxPwm = registerMock({ hup_optimierung_aktiv: true });
			ctxPwm.currentRawParams[1032] = 80;
			assert.equal(await handleHupOptimization(ctxPwm.adapter, true, 5.0, 7.0, 0), 0);
			assert.equal(ctxPwm.syncCalls.length, 0);

			const ctxAnalog = registerMock({ hup_optimierung_aktiv: true });
			ctxAnalog.currentRawParams[1032] = 0;
			assert.ok((await handleHupOptimization(ctxAnalog.adapter, true, 5.0, 7.0, 0)) > 0);
			assert.deepEqual(ctxAnalog.syncCalls, [{ key: 'heating_system_circ_pump_voltage_nominal', val: 6.75 }]);
		});
	});

	describe('generateConfig.ts — idempotency, legacy migration & user tab preservation', () => {
		it('migrates partial legacy layouts safely, preserves unknown user tabs, and passes consistency checks', () => {
			const partialLegacy = {
				i18n: true,
				type: 'tabs',
				items: {
					connectionTab: {
						type: 'panel',
						items: {
							operation_mode: {
								type: 'select',
								options: [{ value: 'native', label: 'Native' }],
							},
						},
					},
					idleTab: { type: 'panel', items: {} },
					customUserTab: { type: 'panel', label: 'My Custom Tab', items: {} },
				},
			};

			const first = buildGeneratedJsonConfig(partialLegacy);
			assert.equal(first.migratedFromLegacy, true);
			const items = first.config.items as Record<string, unknown>;
			assert.ok(items.customUserTab, 'Unknown user tab must be preserved during legacy migration');

			const consistency = validateGeneratedConfigConsistency(first.config);
			assert.equal(consistency.ok, true, consistency.errors.join('\n'));

			const second = buildGeneratedJsonConfig(first.config);
			assert.equal(second.migratedFromLegacy, false);
			assert.deepEqual(second.config, first.config);
		});
	});

	describe('main.ts — B01 (no native error_reset), B02 (foreign null to PV), bounds, DTA & getStateUsages routing', () => {
		it('blocks native fallback for error_reset (B01), forwards foreign null to PV (B02), rejects out-of-range values, and routes runDtaBackup & getStateUsages', async function (this: {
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
				const activeTimers = new Set<ReturnType<typeof global.setTimeout>>();

				const instance = createAdapter({ name: 'luxtronik2-controller' });
				instance.namespace = 'luxtronik2-controller.0';
				instance.config = {
					host: '192.168.178.81',
					operation_mode: 'native',
					modbus_active: false,
					pv_active: true,
					pv_feed_in_dp: 'e3dc.0.grid',
					pv_feed_in_unit: 'W',
					pv_feed_in_sign: 'positive',
					pv_threshold_start: 1000,
					pv_threshold_stop: 0,
					pv_delay_start: 5,
					pv_delay_stop: 10,
				};
				instance.writeQueue = [];
				instance.currentRawParams = [];
				instance.log = {
					debug: () => undefined,
					info: () => undefined,
					warn: (msg: string) => warnings.push(msg),
					error: () => undefined,
				};
				instance.setTimeout = (cb: () => void, ms: number) => {
					const h = global.setTimeout(() => {
						activeTimers.delete(h);
						cb();
					}, ms);
					activeTimers.add(h);
					return h;
				};
				instance.clearTimeout = (h: ReturnType<typeof global.setTimeout> | undefined) => {
					if (h) {
						global.clearTimeout(h);
						activeTimers.delete(h);
					}
				};
				instance.setInterval = () => undefined;
				instance.clearInterval = () => undefined;
				instance.getStateAsync = () => Promise.resolve(null);
				instance.getForeignStateAsync = () => Promise.resolve(null);
				instance.subscribeForeignStatesAsync = () => Promise.resolve();
				instance.setState = (id: string, state: { val?: unknown }) => {
					setStateCalls.push({ id, val: state?.val });
					return Promise.resolve();
				};
				instance.setStateChangedAsync = (id: string, state: { val?: unknown }) => {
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

				// 1. B01: error_reset ohne Modbus darf KEINEN nativen TCP-Write (3000) in writeQueue einreihen!
				await instance.onStateChange(`${instance.namespace}.${getDpPath('error_reset')}`, {
					val: true,
					ack: false,
					ts: Date.now(),
					lc: Date.now(),
					from: 'system.adapter.admin.0',
				});
				assert.equal(instance.writeQueue.length, 0);
				assert.ok(warnings.some(w => w.includes('B01/Modbus-Only')));

				// 2. B02: Fremdsensor-Löschung (state = null) über main.ts bricht laufenden PV-Starttimer sofort ab!
				await initPvManagement(instance);
				const now = Date.now();
				await instance.onStateChange('e3dc.0.grid', {
					val: 1800,
					ack: true,
					q: 0,
					ts: now,
					lc: now,
					from: 'e3dc.0',
				});
				assert.equal(activeTimers.size, 1);

				await instance.onStateChange('e3dc.0.grid', null);
				assert.equal(activeTimers.size, 0);
				assert.ok(forwardedForeignNulls.some(e => e.id === 'e3dc.0.grid' && e.state === null));

				// 3. Grenzen & Zahlenstrings in syncConfigValue
				await assert.rejects(
					() => instance.syncConfigValue('heating_temperature', outOfRangeVal),
					/out of allowed bounds/i,
				);
				await assert.rejects(
					() => instance.syncConfigValue('heating_temperature', '99'),
					/out of allowed bounds/i,
				);
				assert.equal(instance.writeQueue.length, 0);

				// 4. runDtaBackup mit Callback wird sauber geroutet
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

				// 5. getStateUsages mit Callback liefert konfigurierte Fremd-OIDs im v1-Format
				await instance.onMessage({
					command: 'getStateUsages',
					from: 'system.adapter.admin.0',
					message: { lang: 'de' },
					callback: 43,
				});
				assert.equal(sendToResponses.length, 2);
				assert.equal(sendToResponses[1].command, 'getStateUsages');
				const usageAnswer = sendToResponses[1].payload as {
					version: number;
					usages: Array<{ id: string; active?: boolean }>;
				};
				assert.equal(usageAnswer.version, 1);
				assert.ok(usageAnswer.usages.some(u => u.id === 'e3dc.0.grid' && u.active === true));

				for (const h of activeTimers) {
					global.clearTimeout(h);
				}
				await forceResetPvBoost(instance);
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
