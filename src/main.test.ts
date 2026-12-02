import * as assert from 'node:assert/strict';
import * as net from 'node:net';
import { handleZwangsheizen, handleZwangswarmwasser } from './actionHandlers';
import { executeDtaBackup } from './backupManager';
import { dateStringToUnixSeconds, timeStringToSeconds } from './convert';
import { processCopData } from './copManager';
import { HeatingCircuitManager } from './heatingCircuitManager';
import { initLogger } from './logger';
import { ModbusManager } from './modbusManager';
import { cleanupEmptyFolders, cleanupStates, ensureCustomObjectsExist } from './objectManager';
import { forceResetPvBoost, handlePvFeedInChange, initPvManagement } from './pvManager';
import { queueWrite, writePumpSafe, writeRawParameter } from './rawFunctions';
import { getDpPath } from './stateMapping';
import type { LuxtronikAdapter } from './types';
import { calculateTotalEnergy } from './virtualStates';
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
	objects: Record<string, ioBroker.Object>;
	logs: Array<{ level: string; message: string }>;
	syncCalls: Array<{ key: string; val: unknown }>;
	forcedHeatingCalls: Array<{ reason?: string; deltaK?: number }>;
	extendObjectCalls: string[];
	writtenFiles: Array<{ target: string; fileName: string; size: number }>;
	activeTimers: Set<ReturnType<typeof global.setTimeout>>;
	activeIntervals: Set<ReturnType<typeof global.setInterval>>;
	setStateHook?: (id: string, state: ioBroker.State) => void;
	cleanup: () => void;
}

/**
 * Erzeugt eine leichtgewichtige, deterministische Mock-Instanz des Luxtronik-Adapters
 * inkl. automatischem Timer-Cleanup nach jedem Test.
 *
 * @param configOverrides Optionale Konfigurations-Overrides
 * @returns Mock-Adapter und direkte Inspektions-/Steuerungshilfen
 */
function createMockAdapter(configOverrides: Record<string, unknown> = {}): MockAdapterControls {
	const namespace = 'luxtronik2-controller.0';
	const states = new Map<string, ioBroker.State>();
	const foreignStates = new Map<string, ioBroker.State>();
	const objects: Record<string, ioBroker.Object> = {};
	const logs: Array<{ level: string; message: string }> = [];
	const syncCalls: Array<{ key: string; val: unknown }> = [];
	const forcedHeatingCalls: Array<{ reason?: string; deltaK?: number }> = [];
	const extendObjectCalls: string[] = [];
	const writtenFiles: Array<{ target: string; fileName: string; size: number }> = [];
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
		objects,
		logs,
		syncCalls,
		forcedHeatingCalls,
		extendObjectCalls,
		writtenFiles,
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
		currentRawParams: [] as number[],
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

		getStateAsync: async (id: string) => states.get(normalizeLocalId(id)) ?? null,
		setState: async (id: string, stateVal: ioBroker.StateValue | ioBroker.SettableState, ack = true) => {
			const localId = normalizeLocalId(id);
			const nextState = makeState(stateVal, ack);
			if (controls.setStateHook) {
				controls.setStateHook(localId, nextState);
			}
			states.set(localId, nextState);
		},
		setStateAsync: async (id: string, stateVal: ioBroker.StateValue | ioBroker.SettableState, ack = true) => {
			await (mockObj.setState as (i: string, v: unknown, a?: boolean) => Promise<void>)(id, stateVal, ack);
		},
		setStateChangedAsync: async (
			id: string,
			stateVal: ioBroker.StateValue | ioBroker.SettableState,
			ack = true,
		) => {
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
		},
		delStateAsync: async (id: string) => {
			states.delete(normalizeLocalId(id));
		},

		getForeignStateAsync: async (id: string) => foreignStates.get(id) ?? null,
		setForeignStateAsync: async (
			id: string,
			stateVal: ioBroker.StateValue | ioBroker.SettableState,
			ack = false,
		) => {
			foreignStates.set(id, makeState(stateVal, ack));
		},
		setForeignStateChangedAsync: async (
			id: string,
			stateVal: ioBroker.StateValue | ioBroker.SettableState,
			ack = true,
		) => {
			const nextState = makeState(stateVal, ack);
			const prev = foreignStates.get(id);
			if (!prev || prev.val !== nextState.val) {
				foreignStates.set(id, nextState);
			}
		},
		getForeignObjectAsync: async () => null,
		subscribeForeignStates: () => undefined,
		subscribeForeignStatesAsync: async () => undefined,
		subscribeStates: () => undefined,
		subscribeStatesAsync: async () => undefined,

		getAdapterObjectsAsync: async () => objects,
		setObjectNotExistsAsync: async (id: string, obj: ioBroker.SettableObject) => {
			const localId = normalizeLocalId(id);
			const fullId = `${namespace}.${localId}`;
			if (!objects[fullId]) {
				objects[fullId] = { ...obj, _id: fullId } as ioBroker.Object;
			}
		},
		extendObject: async (id: string, obj: Partial<ioBroker.SettableObject>) => {
			const localId = normalizeLocalId(id);
			const fullId = `${namespace}.${localId}`;
			extendObjectCalls.push(localId);
			const existing = objects[fullId] || ({ _id: fullId, type: 'state', common: {}, native: {} } as ioBroker.Object);
			objects[fullId] = {
				...existing,
				...obj,
				common: { ...(existing.common || {}), ...(obj.common || {}) },
				native: { ...(existing.native || {}), ...(obj.native || {}) },
			} as ioBroker.Object;
		},
		delObjectAsync: async (id: string) => {
			const localId = normalizeLocalId(id);
			delete objects[`${namespace}.${localId}`];
		},

		setOwnStateIfDifferent: async (id: string, val: ioBroker.StateValue, ack = false) => {
			const localId = normalizeLocalId(id);
			const prev = states.get(localId);
			if (!prev || prev.val !== val) {
				await (mockObj.setState as (i: string, v: unknown, a?: boolean) => Promise<void>)(
					localId,
					{ val, ack },
					ack,
				);
			}
		},
		syncConfigValue: async (key: string, val: unknown) => {
			syncCalls.push({ key, val });
		},
		activateForcedHeatingBoost: async (reason?: string, deltaK?: number) => {
			forcedHeatingCalls.push({ reason, deltaK });
		},
		resetForcedHeatingBoost: async () => undefined,

		writeFileAsync: async (target: string, fileName: string, data: Buffer) => {
			writtenFiles.push({ target, fileName, size: data.byteLength });
		},
		readDirAsync: async () => [],
		delFileAsync: async () => undefined,
	};

	const adapter = mockObj as unknown as LuxtronikAdapter;
	controls.adapter = adapter;
	initLogger(adapter);
	return controls;
}

/**
 * Startet einen lokalen Ephemeral-TCP-Server zur Simulation von Luxtronik-CMD-3002-Schreibantworten.
 *
 * @param fragmentResponse Sendet die 4-Byte-Antwort in zwei 2-Byte-Chunks (2+2)
 * @returns Server, zugewiesener Port und Liste empfangener Schreibbefehle
 */
async function startMockLuxtronikTcpServer(fragmentResponse = false): Promise<{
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
				receivedWrites.push({
					cmd: buf.readInt32BE(0),
					paramId: buf.readInt32BE(4),
					value: buf.readInt32BE(8),
				});

				const ack = Buffer.alloc(4);
				ack.writeInt32BE(3002, 0);

				if (fragmentResponse) {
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

describe('ioBroker.luxtronik2-controller regression suite', () => {
	const activeControls: MockAdapterControls[] = [];

	const registerMock = (configOverrides: Record<string, unknown> = {}): MockAdapterControls => {
		const ctx = createMockAdapter(configOverrides);
		activeControls.push(ctx);
		return ctx;
	};

	afterEach(async () => {
		while (activeControls.length > 0) {
			const ctx = activeControls.pop();
			if (ctx) {
				await forceResetPvBoost(ctx.adapter);
				resetZipShutdownState(ctx.adapter);
				ctx.cleanup();
			}
		}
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
		it('rejects NaN, Infinity, and invalid parameter IDs instead of serializing 0 to hardware', async () => {
			const { adapter } = registerMock();

			await assert.rejects(() => writePumpSafe(adapter, 105, NaN), /non-finite/i);
			await assert.rejects(() => writePumpSafe(adapter, 105, Infinity), /non-finite/i);
			await assert.rejects(() => writePumpSafe(adapter, 'invalid', 500), /invalid.*parameter id/i);
			await assert.rejects(() => writePumpSafe(adapter, -1, 500), /out of valid range/i);
			await assert.rejects(() => writePumpSafe(adapter, 105, 3_000_000_000), /Int32/i);
		});

		it('rejects blocked writes on firmware V2.90/V1.90 with an explicit error', async () => {
			const { adapter } = registerMock();
			adapter.systemFirmware = 'V2.90.0';

			await assert.rejects(() => queueWrite(adapter, 105, 520), /PROTECTION/);
		});

		it('reassembles fragmented 2+2 byte TCP write acknowledgments cleanly', async () => {
			const { server, port, receivedWrites } = await startMockLuxtronikTcpServer(true);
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
			states.set(getDpPath('hotWaterTemperatureHysteresis'), { val: 2, ack: true, ts: 1, lc: 1, from: 'test' });

			await handleZwangswarmwasser(adapter, `${adapter.namespace}.Actions.Zwangswarmwasser`);
			assert.equal(syncCalls.length, 0);

			// Gültiger Sensorwert muss hingegen sauber ausgelöst werden
			states.set(getDpPath('Wamwassertemperatur_Ist'), { val: 42, ack: true, ts: 1, lc: 1, from: 'test' });
			await handleZwangswarmwasser(adapter, `${adapter.namespace}.Actions.Zwangswarmwasser`);
			assert.equal(syncCalls.length, 1);
			assert.deepEqual(syncCalls[0], { key: 'temperature_hot_water_target', val: 45.5 });
		});

		it('aborts forced heating when return sensor is missing', async () => {
			const { adapter, states, forcedHeatingCalls } = registerMock();
			states.set(getDpPath('WP_BZ_akt'), { val: 5, ack: true, ts: 1, lc: 1, from: 'test' });
			states.set(getDpPath('temperature_target_return'), { val: 30, ack: true, ts: 1, lc: 1, from: 'test' });

			await handleZwangsheizen(adapter, `${adapter.namespace}.Actions.Zwangsheizen`);
			assert.equal(forcedHeatingCalls.length, 0);
		});
	});

	describe('zipManager.ts — serialization, persistence guard, shutdown & overnight schedules', () => {
		it('serializes concurrent ZIP starts without corrupting originalZipConfig', async function () {
			this.timeout(10000);
			const { server, port, receivedWrites } = await startMockLuxtronikTcpServer(false);
			try {
				const { adapter, states } = registerMock({
					host: '127.0.0.1',
					port,
					zip_control_mode: 'controller',
				});
				states.set(getDpPath('WP_BZ_akt'), { val: 0, ack: true, ts: 1, lc: 1, from: 'test' });
				// Rohparameter-Fallback (06:00 = 21600s) ohne State im Baum -> entlarvt Race Conditions sofort
				adapter.currentRawParams[506] = 0;
				adapter.currentRawParams[507] = 18000;
				adapter.currentRawParams[508] = 21600;
				adapter.currentRawParams[697] = 5;
				adapter.currentRawParams[698] = 60;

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
			} finally {
				await new Promise<void>(resolve => server.close(() => resolve()));
			}
		});

		it('refuses hardware modifications if persisting originalZipConfig fails', async () => {
			const { server, port, receivedWrites } = await startMockLuxtronikTcpServer(false);
			try {
				const ctx = registerMock({ host: '127.0.0.1', port, zip_control_mode: 'controller' });
				ctx.states.set(getDpPath('WP_BZ_akt'), { val: 0, ack: true, ts: 1, lc: 1, from: 'test' });
				ctx.adapter.currentRawParams[508] = 21600;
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

		it('switches off external relays on shutdown and blocks new activations', async () => {
			const { adapter, foreignStates } = registerMock({
				zip_control_mode: 'actor',
				actors: [{ name: 'Shelly ZIP', zip_external_relay_id: 'shelly.0.zip' }],
			});
			const activateId = `${adapter.namespace}.${getDpPath('Activate_Zip')}`;

			await handleActivateZip(adapter, activateId, 120);
			assert.equal(foreignStates.get('shelly.0.zip')?.val, true);

			prepareZipShutdown(adapter);
			await stopZipAndDeaeration(adapter, true);
			assert.equal(foreignStates.get('shelly.0.zip')?.val, false);

			// Ausstehende Aktivierung während Shutdown muss geblockt werden
			await handleActivateZip(adapter, activateId, 120);
			assert.equal(foreignStates.get('shelly.0.zip')?.val, false);
		});

		it('allows overnight ZIP schedule windows (22:00-06:00) at 23:00 and 02:00', async () => {
			const { adapter, states } = registerMock({
				zip_control_mode: 'controller',
				zip_lWP_aktiv: false,
				motion_sensors_aktiv: true,
				motionSensors: [{ name: 'Bad', oid: 'hm.0.motion' }],
				zip_last_run_min: 600,
			});
			states.set(getDpPath('hotWaterCircPumpTimerTableSelected'), { val: 0, ack: true, ts: 1, lc: 1, from: 'test' });
			states.set(getDpPath('Zirkulation_MoSo_Start1'), { val: '22:00', ack: true, ts: 1, lc: 1, from: 'test' });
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
				// 23:00 -> innerhalb 22:00-06:00
				await checkAndHandleMotionSensor(adapter, 'hm.0.motion', {
					val: true,
					ack: true,
					ts: fakeNowMs,
					lc: fakeNowMs,
					from: 'test',
				});
				assert.equal(states.get(getDpPath('Activate_Zip'))?.val, true);

				// 02:00 -> Vortages-Überhang von 22:00-06:00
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

				// 12:00 -> außerhalb 22:00-06:00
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

	describe('objectManager.ts — dynamic tree protection & custom naming collisions', () => {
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
			} as ioBroker.Object;
			objects[`${ns}.Information.18_HeatingCircuits.Wohnzimmer.return_temp`] = {
				_id: `${ns}.Information.18_HeatingCircuits.Wohnzimmer.return_temp`,
				type: 'state',
				common: { name: 'RL', type: 'number', role: 'value.temperature', read: true, write: false },
				native: {},
			} as ioBroker.Object;
			objects[`${ns}.hidden.cop_buckets.last_raw_power`] = {
				_id: `${ns}.hidden.cop_buckets.last_raw_power`,
				type: 'state',
				common: { name: 'Power', type: 'number', role: 'value', read: true, write: false },
				native: {},
			} as ioBroker.Object;
			objects[`${ns}.Information.01_Temperatures.temperature_hot_gas`] = {
				_id: `${ns}.Information.01_Temperatures.temperature_hot_gas`,
				type: 'state',
				common: { name: 'Hot gas', type: 'number', role: 'value.temperature', read: true, write: false },
				native: {},
			} as ioBroker.Object;

			await cleanupStates(adapter, objects);
			await cleanupEmptyFolders(adapter, objects);

			assert.ok(objects[`${ns}.Information.18_HeatingCircuits.Wohnzimmer.return_temp`]);
			assert.ok(objects[`${ns}.hidden.cop_buckets.last_raw_power`]);
			assert.equal(objects[`${ns}.Information.01_Temperatures.temperature_hot_gas`], undefined);
		});

		it('detects custom datapoint naming collisions and skips redundant extendObject calls', async () => {
			const { adapter, objects, logs, extendObjectCalls } = registerMock({
				custom_states: [
					{ active: true, luxId: 10, source: 'value', name: 'WW Vorlauf', type: 'number', factor: 0.1, unit: '°C' },
					{ active: true, luxId: 11, source: 'value', name: 'WW_Vorlauf', type: 'number', factor: 0.1, unit: '°C' },
				],
			});

			await ensureCustomObjectsExist(adapter, objects);
			assert.ok(logs.some(l => l.level === 'warn' && l.message.includes('Naming collision')));
			assert.equal(
				(objects[`${adapter.namespace}.Custom.WW_Vorlauf`]?.native as Record<string, unknown>)?.luxId,
				10,
			);
			assert.equal(extendObjectCalls.length, 0);

			// Zweiter Lauf ohne Änderungen darf kein extendObject auslösen
			await ensureCustomObjectsExist(adapter, objects);
			assert.equal(extendObjectCalls.length, 0);
		});
	});

	describe('copManager.ts — outage safety, corrupted history & atomic bookings', () => {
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

			// Initialisierung
			await processCopData(adapter, '0');

			// Zählerausfall (null)
			foreignStates.set('shelly.0.energy', { val: null, ack: true, ts: 2, lc: 2, from: 'test' });
			await processCopData(adapter, '0');

			// Zähler kehrt mit 1001 kWh zurück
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

			states.set('hidden.cop_buckets.last_date', { val: '2020-01-01', ack: true, ts: 1, lc: 1, from: 'test' });
			states.set('hidden.cop_buckets.Total_history_7d', { val: '{}', ack: true, ts: 1, lc: 1, from: 'test' });
			states.set('hidden.cop_buckets.Heating_history_7d', { val: 'null', ack: true, ts: 1, lc: 1, from: 'test' });

			await processCopData(adapter, '0');

			const lastDate = states.get('hidden.cop_buckets.last_date')?.val;
			assert.notEqual(lastDate, '2020-01-01');
			const parsedTotal: unknown = JSON.parse(String(states.get('hidden.cop_buckets.Total_history_7d')?.val));
			const parsedHeating: unknown = JSON.parse(String(states.get('hidden.cop_buckets.Heating_history_7d')?.val));
			assert.equal(Array.isArray(parsedTotal), true);
			assert.equal(Array.isArray(parsedHeating), true);
		});

		it('rolls back partial bucket writes on DB failure so energy is booked on next poll without loss', async () => {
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

			// 1 kWh Strom / 4 kWh Wärme zuwachsen lassen und DB-Fehler beim zweiten Bucket provozieren
			ctx.foreignStates.set('shelly.0.energy', { val: 1001, ack: true, ts: 2, lc: 2, from: 'test' });
			ctx.states.set(getDpPath('thermalenergy_heating'), { val: 504, ack: true, ts: 2, lc: 2, from: 'test' });
			ctx.states.set(getDpPath('thermalenergy_total'), { val: 504, ack: true, ts: 2, lc: 2, from: 'test' });

			let failOnce = true;
			ctx.setStateHook = (id: string) => {
				if (failOnce && id === 'hidden.cop_buckets.Total_power_absolute') {
					failOnce = false;
					throw new Error('Simulated DB error');
				}
			};

			await processCopData(ctx.adapter, '0');

			// Nach Rollback müssen Heiz-Bucket und Referenzzähler unverändert sein
			assert.equal(ctx.states.get('hidden.cop_buckets.Heating_power_absolute')?.val, 0);
			assert.equal(ctx.states.get('hidden.cop_buckets.last_raw_power')?.val, 1000);

			// Nächster Poll ohne Fehler holt die 1 kWh verlustfrei nach
			await processCopData(ctx.adapter, '0');
			assert.equal(ctx.states.get('hidden.cop_buckets.Heating_power_absolute')?.val, 1);
			assert.equal(ctx.states.get('hidden.cop_buckets.Total_power_absolute')?.val, 1);
			assert.equal(ctx.states.get('hidden.cop_buckets.last_raw_power')?.val, 1001);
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

			// Kurzzeitiger 0-Ausreißer wird 2 Polls lang entprellt und erst beim 3. Poll übernommen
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

	describe('heatingCircuitManager.ts — stable heating state preserved on sensor updates', () => {
		it('keeps is_stable_heating true when foreign return sensor updates arrive mid-cycle', async () => {
			const { adapter, states, foreignStates } = registerMock({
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

			foreignStates.set('mqtt.0.rl_wz', { val: 28, ack: true, ts: 1, lc: 1, from: 'test' });
			const manager = new HeatingCircuitManager(adapter);
			await manager.init();

			await manager.onHeatpumpPoll(0, true, 34, 29);
			// Einschwingzeit als abgelaufen simulieren
			(manager as unknown as { heatingStartTs: number }).heatingStartTs = Date.now() - 25 * 60_000;
			await manager.onHeatpumpPoll(0, true, 34, 29);
			assert.equal(states.get('Information.18_HeatingCircuits.is_stable_heating')?.val, true);

			// Eingehendes Fremd-Sensor-Event darf Heizstabilität nicht zurücksetzen
			await manager.handleForeignStateChange('mqtt.0.rl_wz', {
				val: 28.5,
				ack: true,
				ts: Date.now(),
				lc: Date.now(),
				from: 'test',
			});
			assert.equal(states.get('Information.18_HeatingCircuits.is_stable_heating')?.val, true);
			assert.equal(states.get('Information.18_HeatingCircuits.Wohnzimmer.return_temp')?.val, 28.5);
		});
	});

	describe('modbusManager.ts — explicit write error propagation', () => {
		it('rejects writeRegister calls when Modbus is unavailable or value is non-finite', async () => {
			const { adapter } = registerMock({ modbus_active: true });
			const modbus = new ModbusManager(adapter);

			modbus.isAvailable = false;
			await assert.rejects(() => modbus.writeRegister(23, 20, false), /nicht erreichbar/i);

			modbus.isAvailable = true;
			await assert.rejects(() => modbus.writeRegister(23, NaN, false), /non-finite/i);
		});
	});

	describe('pvManager.ts — 100 W real surplus start guard & sensor validity', () => {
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
			// 30 W realer Überschuss + 2200 W WP-Leistung darf KEINEN neuen Boost starten
			assert.equal(activeTimers.size, 0);

			// Echter Überschuss (1800 W) startet den Verzögerungs-Timer
			handlePvFeedInChange(adapter, 'e3dc.0.grid', { val: 1800, ack: true, ts: now, lc: now, from: 'test' });
			assert.equal(activeTimers.size, 1);

			// Ungültiger/fehlender Netzzähler muss den laufenden Start-Timer sofort abbrechen
			handlePvFeedInChange(adapter, 'e3dc.0.grid', { val: null, ack: true, ts: now, lc: now, from: 'test' });
			assert.equal(activeTimers.size, 0);
		});
	});

	describe('backupManager.ts — concurrency lock & payload validation', () => {
		it('skips overlapping backups and rejects HTML error responses', async () => {
			const originalFetch = globalThis.fetch;
			const validDta = Buffer.alloc(2048, 0x42);

			try {
				const { adapter, writtenFiles } = registerMock({ host: '192.168.178.81' });

				globalThis.fetch = (async () => {
					await new Promise<void>(resolve => global.setTimeout(resolve, 40));
					return {
						ok: true,
						headers: new Headers({ 'content-type': 'application/octet-stream' }),
						body: null,
						arrayBuffer: async () => validDta.buffer.slice(validDta.byteOffset, validDta.byteOffset + validDta.byteLength),
					} as unknown as Response;
				}) as typeof fetch;

				await Promise.all([executeDtaBackup(adapter), executeDtaBackup(adapter)]);
				assert.equal(writtenFiles.length, 1);

				// HTML-Fehlerseite mit HTTP 200 muss abgelehnt werden
				const htmlPayload = Buffer.from(`<!DOCTYPE html><html><body>${'x'.repeat(1500)}</body></html>`, 'utf8');
				globalThis.fetch = (async () =>
					({
						ok: true,
						headers: new Headers({}),
						body: null,
						arrayBuffer: async () =>
							htmlPayload.buffer.slice(
								htmlPayload.byteOffset,
								htmlPayload.byteOffset + htmlPayload.byteLength,
							),
					}) as unknown as Response) as typeof fetch;

				await executeDtaBackup(adapter);
				assert.equal(writtenFiles.length, 1);
			} finally {
				globalThis.fetch = originalFetch;
			}
		});
	});
});
