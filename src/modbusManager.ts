import ModbusRTU from 'modbus-serial';
import { isSimulationMode, recordDecision } from './decisionLogger';
import { writeLog } from './logger';
import type { LuxtronikAdapter } from './types';

const INT16_MIN = -32768;
const INT16_MAX = 32767;

/**
 * Ergebnisstruktur eines vollständigen Modbus-Lesezyklus.
 */
export interface ModbusReadResult {
	/** Ausgelesene Holding-/Input-Werte gemappt auf den alten Index (0..23), damit main.ts unverändert bleibt! */
	holdings: number[];
	/** Ausgelesene Coils/Status-Bits gemappt auf den alten Index (0..13) */
	coils: boolean[];
}

/**
 * Manager class to handle volatile Modbus TCP read and write operations.
 */
export class ModbusManager {
	/** Indicates whether the Modbus interface on the heat pump is reachable */
	public isAvailable: boolean = false;
	/** Erkannte Modbus-Generation ('legacy' = 0..23, 'shi' = 10000+ ab V3.90) */
	public protocolVersion: 'legacy' | 'shi' = 'legacy';
	private adapter: LuxtronikAdapter;
	private host: string;
	private port: number;
	/** Promise-Queue zur Vermeidung gleichzeitiger Socket-Zugriffe auf Port 502 */
	private operationQueue: Promise<void> = Promise.resolve();

	/**
	 * Initializes the Modbus manager with the adapter configuration.
	 *
	 * @param adapter - The ioBroker adapter instance.
	 */
	constructor(adapter: LuxtronikAdapter) {
		this.adapter = adapter;
		const rawHost = typeof adapter.config.host === 'string' ? adapter.config.host.trim() : '';
		this.host = rawHost || '192.168.178.81';

		const parsedPort = Number(adapter.config.modbus_port);
		this.port = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : 502;
	}

	/**
	 * Reiht eine Modbus-Operation in die serielle Warteschlange ein, um Socket-Kollisionen zu verhindern.
	 *
	 * @param task - Die auszuführende asynchrone Funktion.
	 * @returns Das Ergebnis der ausgeführten Funktion.
	 */
	private enqueue<T>(task: () => Promise<T>): Promise<T> {
		const next = this.operationQueue.then(task, task);
		this.operationQueue = next.then(
			() => undefined,
			() => undefined,
		);
		return next;
	}

	/**
	 * Schließt den Modbus-Client sicher und wartet kurz, damit die Hardware den Port freigibt.
	 *
	 * @param client - Die geöffnete ModbusRTU-Instanz.
	 */
	private async safeClose(client: ModbusRTU): Promise<void> {
		const wasOpen = client.isOpen;
		try {
			client.close(() => {
				/* ignore callback */
			});
		} catch {
			/* ignore close errors */
		}
		if (wasOpen) {
			await new Promise<void>(resolve => {
				this.adapter.setTimeout(resolve, 50);
			});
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
	private validateWriteInput(
		register: number,
		value: number,
		isCoil: boolean,
	): { rounded: number; wireValue: number; coilVal: boolean } {
		if (!Number.isInteger(register) || register < 0 || register > 65535) {
			throw new Error(`[Modbus] Invalid register address: ${String(register)}`);
		}

		if (isCoil) {
			if (typeof value === 'number' && !Number.isFinite(value)) {
				throw new Error(
					`[Modbus] Refusing to write non-finite coil value (${String(value)}) to coil ${register}`,
				);
			}
			const coilVal = value === 1 || Boolean(value);
			return { rounded: coilVal ? 1 : 0, wireValue: coilVal ? 1 : 0, coilVal };
		}

		if (typeof value !== 'number' || !Number.isFinite(value)) {
			throw new Error(`[Modbus] Refusing to write non-finite value (${String(value)}) to register ${register}`);
		}

		const rounded = Math.round(value);
		if (rounded < INT16_MIN || rounded > INT16_MAX) {
			throw new Error(
				`[Modbus] Value ${rounded} for register ${register} exceeds Int16 bounds (${INT16_MIN}..${INT16_MAX})`,
			);
		}

		const wireValue = rounded < 0 ? 65536 + rounded : rounded;
		return { rounded, wireValue, coilVal: rounded !== 0 };
	}

	/**
	 * Prüft beim Start automatisch, ob das neue V3.9x SHI (10000+) oder das klassische Modbus (0..23) aktiv ist.
	 */
	public async checkAvailability(): Promise<boolean> {
		if (!this.adapter.config.modbus_active) {
			return false;
		}

		return this.enqueue(async () => {
			const client = new ModbusRTU();
			try {
				client.setTimeout(2000);
				await client.connectTCP(this.host, { port: this.port });
				client.setID(1);

				// 1. Test auf V3.9x SHI-Protokoll (Holding 10000 = Heating SHI mode / Input 10400 = Firmware Major)
				try {
					await client.readHoldingRegisters(10000, 1);
					this.isAvailable = true;
					this.protocolVersion = 'shi';

					let fwInfo = '';
					try {
						const fwRes = await client.readInputRegisters(10400, 3);
						fwInfo = ` (SHI Firmware V${fwRes.data[0]}.${fwRes.data[1]}.${fwRes.data[2]})`;
					} catch {
						/* ignore optional fw read */
					}

					writeLog(
						`[Modbus] Pre-Check erfolgreich auf Port ${this.port}! Modernes V3.9x Smart Home Interface (Register 10000+) erkannt${fwInfo}.`,
						'info',
						this.adapter,
					);
					return true;
				} catch {
					// Kein SHI auf 10000 -> prüfe klassisches Mapping (0..23)
				}

				// 2. Test auf klassische Register (0..23)
				const legacyProbes = [1, 0, 2, 5, 7, 8, 15, 16, 23];
				for (const reg of legacyProbes) {
					try {
						await client.readHoldingRegisters(reg, 1);
						this.isAvailable = true;
						this.protocolVersion = 'legacy';
						writeLog(
							`[Modbus] Pre-Check erfolgreich auf Port ${this.port}! Klassisches Register-Mapping (0..23) erkannt.`,
							'info',
							this.adapter,
						);
						return true;
					} catch {
						// Nächstes Register testen
					}
				}

				this.isAvailable = false;
				writeLog(
					`[Modbus] Port ${this.port} ist erreichbar, aber weder SHI (10000+) noch klassische Register (0..23) antworten. Bitte 'Dump_Raw_To_Log' ausführen!`,
					'warn',
					this.adapter,
				);
				return false;
			} catch (err: unknown) {
				const msg = err instanceof Error ? err.message : String(err);
				writeLog(
					`[Modbus] Pre-Check fehlgeschlagen (${msg}). Hybrid-Schreibfunktionen werden deaktiviert.`,
					'warn',
					this.adapter,
				);
				this.isAvailable = false;
				return false;
			} finally {
				await this.safeClose(client);
			}
		});
	}

	/**
	 * Liest die aktivierten Register passend zur Protokoll-Version ('legacy' oder 'shi') aus
	 * und legt sie auf die erwarteten Array-Indizes (holdings[reg] / coils[reg]), damit main.ts nahtlos weiterläuft.
	 */
	public async readAllRegisters(): Promise<ModbusReadResult | null> {
		if (!this.isAvailable || !this.adapter.config.modbus_active) {
			return null;
		}

		return this.enqueue(async () => {
			const client = new ModbusRTU();
			try {
				client.setTimeout(2500);
				await client.connectTCP(this.host, { port: this.port });
				client.setID(1);

				const config = this.adapter.config as Record<string, any>;
				const holdings: number[] = new Array(24).fill(undefined as any);
				const coils: boolean[] = new Array(14).fill(undefined as any);

				if (this.protocolVersion === 'shi') {
					// 1. Außentemperatur (Input 10108)
					if (config.sync_modbus_holding_0 === true) {
						try {
							const res = await client.readInputRegisters(10108, 1);
							const raw = res.data[0];
							if (raw !== 0x7fff) {
								holdings[0] = raw > 32767 ? raw - 65536 : raw;
							}
						} catch (regErr: unknown) {
							if (this.adapter.isDebugLogActive) {
								const msg = regErr instanceof Error ? regErr.message : String(regErr);
								writeLog(`[Modbus SHI] Register 10108 nicht lesbar: ${msg}`, 'debug', this.adapter);
							}
						}
					}

					// 2. Heizungs-Block (10000 = Mode, 10001 = Rücklauf-Soll, 10002 = Parallelverschiebung)
					// Ein einziger Block-Read statt zweier getrennter Transaktionen, wenn beide aktiv sind!
					const wantReturnSetpoint = config.sync_modbus_holding_2 === true;
					const wantHeatingOffset = config.sync_modbus_holding_23 === true;
					if (wantReturnSetpoint || wantHeatingOffset) {
						try {
							const count = wantHeatingOffset ? 3 : 2;
							const res = await client.readHoldingRegisters(10000, count);
							const mode = res.data[0];

							// Nur wenn Mode === 1 (Festwert-Soll), gilt 10001 -> sonst steht dort der Default 35,0 °C!
							if (wantReturnSetpoint && mode === 1) {
								const rawSetpoint = res.data[1];
								if (rawSetpoint !== 0x7fff) {
									holdings[2] = rawSetpoint > 32767 ? rawSetpoint - 65536 : rawSetpoint;
								}
							}

							// Nur wenn Mode === 2 (Offset aktiv), gilt 10002 -> sonst hat das Display (rawParams[1]) Vorrang!
							if (wantHeatingOffset && mode === 2) {
								const rawOffset = res.data[2];
								if (rawOffset !== 0x7fff) {
									holdings[23] = rawOffset > 32767 ? rawOffset - 65536 : rawOffset;
								}
							}
						} catch (regErr: unknown) {
							if (this.adapter.isDebugLogActive) {
								const msg = regErr instanceof Error ? regErr.message : String(regErr);
								writeLog(
									`[Modbus SHI] Heizungs-Block (10000..10002) nicht lesbar: ${msg}`,
									'debug',
									this.adapter,
								);
							}
						}
					}

					// 3. Warmwasser-Soll (10005 = Mode, 10006 = Setpoint)
					// Ist Mode === 0, hat das Display Vorrang -> rawParams[105] nicht überschreiben!
					if (config.sync_modbus_holding_5 === true) {
						try {
							const res = await client.readHoldingRegisters(10005, 2);
							const mode = res.data[0];
							const raw = res.data[1];
							if (mode !== 0 && raw !== 0x7fff) {
								holdings[5] = raw > 32767 ? raw - 65536 : raw;
							}
						} catch (regErr: unknown) {
							if (this.adapter.isDebugLogActive) {
								const msg = regErr instanceof Error ? regErr.message : String(regErr);
								writeLog(`[Modbus SHI] Register 10006 nicht lesbar: ${msg}`, 'debug', this.adapter);
							}
						}
					}

					// 4. Coils im SHI (Ausgänge über Input 10350..10356, ZIP-Steuerung über Holding 10070)
					const shiCoilMap: {
						legacyCoil: number;
						shiReg: number;
						fc: 'holding' | 'input';
					}[] = [
						{ legacyCoil: 2, shiReg: 10354, fc: 'input' }, // HUPout
						{ legacyCoil: 5, shiReg: 10355, fc: 'input' }, // BUPout
						{ legacyCoil: 6, shiReg: 10350, fc: 'input' }, // VBOout / BOSUP
						{ legacyCoil: 7, shiReg: 10070, fc: 'holding' }, // ZIP (schreibbar über 10070!)
						{ legacyCoil: 8, shiReg: 10351, fc: 'input' }, // FP1out
						{ legacyCoil: 9, shiReg: 10353, fc: 'input' }, // FP3out
					];

					for (const item of shiCoilMap) {
						if (config[`sync_modbus_coil_${item.legacyCoil}`] === true) {
							try {
								const res =
									item.fc === 'input'
										? await client.readInputRegisters(item.shiReg, 1)
										: await client.readHoldingRegisters(item.shiReg, 1);
								const raw = res.data[0];
								if (raw !== 0x7fff) {
									coils[item.legacyCoil] = raw === 1;
								}
							} catch {
								/* ignore unsupported */
							}
						}
					}

					return { holdings, coils };
				}

				// KLASSISCHES LEGACY MODBUS (0..23)
				const holdingRegs = [0, 1, 2, 5, 7, 8, 15, 16, 23];
				for (const reg of holdingRegs) {
					if (config[`sync_modbus_holding_${reg}`] === true) {
						try {
							const res = await client.readHoldingRegisters(reg, 1);
							const val = res.data[0];
							holdings[reg] = val > 32767 ? val - 65536 : val;
						} catch (regErr: unknown) {
							if (this.adapter.isDebugLogActive) {
								const msg = regErr instanceof Error ? regErr.message : String(regErr);
								writeLog(
									`[Modbus] Holding ${reg} konnte nicht gelesen werden: ${msg}`,
									'debug',
									this.adapter,
								);
							}
						}
					}
				}

				const coilRegs = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
				for (const reg of coilRegs) {
					if (config[`sync_modbus_coil_${reg}`] === true) {
						try {
							const res = await client.readCoils(reg, 1);
							coils[reg] = Boolean(res.data[0]);
						} catch (coilErr: unknown) {
							if (this.adapter.isDebugLogActive) {
								const msg = coilErr instanceof Error ? coilErr.message : String(coilErr);
								writeLog(
									`[Modbus] Coil ${reg} konnte nicht gelesen werden: ${msg}`,
									'debug',
									this.adapter,
								);
							}
						}
					}
				}

				return { holdings, coils };
			} catch (err: unknown) {
				const msg = err instanceof Error ? err.message : String(err);
				if (this.adapter.isDebugLogActive) {
					writeLog(`[Modbus] Lese-Zyklus fehlgeschlagen: ${msg}`, 'debug', this.adapter);
				}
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
	public supportsWrite(register: number, isCoil: boolean = false): boolean {
		if (!this.isAvailable) {
			return false;
		}
		if (this.protocolVersion === 'legacy') {
			return true;
		}
		if (isCoil) {
			return register === 7;
		}
		return register === 2 || register === 5 || register === 23 || register >= 10000;
	}

	/**
	 * Schreibt einen flüchtigen Wert per Modbus TCP.
	 * Übersetzt im SHI-Modus (V3.9x) automatisch die klassischen Register-Nummern auf 10000+
	 * und setzt das erforderliche SHI-Mode-Register (10000 / 10005).
	 * Wirft Fehler explizit weiter, damit Aufrufer fehlgeschlagene Schreibvorgänge nicht als bestätigt markieren.
	 *
	 * @param register - Die klassische Modbus-Register- oder Coil-Adresse (z.B. 2, 5, 23 oder Coil 7).
	 * @param value - Der zu schreibende Rohwert (inkl. passendem Skalierungsfaktor, z.B. 235 für 23,5 °C).
	 * @param isCoil - Gibt an, ob es sich um einen booleschen Coil (true) oder ein Holding-Register (false) handelt.
	 * @returns Ein Promise, das aufgelöst wird, sobald der Schreibvorgang erfolgreich abgeschlossen ist.
	 */
	public async writeRegister(register: number, value: number, isCoil: boolean = false): Promise<void> {
		if (!this.isAvailable) {
			const errMsg = `[Modbus] Abbruch: Modbus nicht erreichbar. Kann Register ${register} nicht schreiben.`;
			writeLog(errMsg, 'warn', this.adapter);
			throw new Error(errMsg);
		}

		const { rounded, wireValue, coilVal } = this.validateWriteInput(register, value, isCoil);

		if (isSimulationMode(this.adapter)) {
			const isDe = (this.adapter.config as unknown as Record<string, unknown>).language === 'de';
			const targetLabel = `${isCoil ? 'Coil' : 'Holding'} ${register}`;
			const requestedVal = isCoil ? coilVal : rounded;
			writeLog(
				`[SIMULATION] Modbus write blocked: ${targetLabel} -> ${String(requestedVal)}`,
				'info',
				this.adapter,
			);
			await recordDecision(this.adapter, {
				rule: 'Modbus',
				outcome: 'simulated',
				channel: 'simulation',
				target: targetLabel,
				requestedValue: requestedVal,
				confirmedValue: null,
				summary: isDe
					? `Würde Modbus ${targetLabel} auf ${String(requestedVal)} setzen.`
					: `Would write Modbus ${targetLabel} to ${String(requestedVal)}.`,
			});
			return;
		}

		return this.enqueue(async () => {
			const client = new ModbusRTU();
			try {
				client.setTimeout(3000);
				await client.connectTCP(this.host, { port: this.port });
				client.setID(1);

				// =========================================================
				// 1. MODERNES V3.9x SHI-PROTOKOLL (Register 10000+)
				// =========================================================
				if (this.protocolVersion === 'shi') {
					if (isCoil) {
						// Im SHI ist nur die Zirkulationspumpe (Legacy Coil 7 -> SHI Holding 10070) schreibbar
						if (register === 7) {
							const zipVal = coilVal ? 1 : 0;
							await client.writeRegister(10070, zipVal);
							if (this.adapter.isDebugLogActive) {
								writeLog(
									`[Modbus SHI] ZIP (Holding 10070) erfolgreich auf ${zipVal} gesetzt.`,
									'debug',
									this.adapter,
								);
							}
							return;
						}
						const unsupportedCoilMsg = `[Modbus SHI] Coil ${register} wird im V3.9x SHI-Protokoll nicht schreibend unterstützt.`;
						writeLog(unsupportedCoilMsg, 'warn', this.adapter);
						throw new Error(unsupportedCoilMsg);
					}

					if (register === 2) {
						// Rücklauf-Soll -> SHI Holding 10001 (Mode 10000 = 1, Overall 10065 = 0)
						await client.writeRegister(10065, 0);
						await client.writeRegister(10000, 1);
						await client.writeRegister(10001, wireValue);
						if (this.adapter.isDebugLogActive) {
							writeLog(
								`[Modbus SHI] Rücklauf-Soll (10001) auf ${rounded} gesetzt (Mode 10000=1).`,
								'debug',
								this.adapter,
							);
						}
					} else if (register === 23) {
						// Parallelverschiebung -> SHI Holding 10002 (Mode 10000 = 2, oder 0 wenn Offset == 0!)
						await client.writeRegister(10065, 0);
						if (rounded === 0) {
							await client.writeRegister(10002, 0);
							await client.writeRegister(10000, 0); // Heizkurve wieder komplett freigeben
						} else {
							await client.writeRegister(10000, 2);
							await client.writeRegister(10002, wireValue);
						}
						if (this.adapter.isDebugLogActive) {
							writeLog(
								`[Modbus SHI] Parallelverschiebung (10002) auf ${rounded} gesetzt (Mode 10000=${rounded === 0 ? 0 : 2}).`,
								'debug',
								this.adapter,
							);
						}
					} else if (register === 5) {
						// Warmwasser-Soll -> SHI Holding 10006 (Mode 10005 = 1, oder 0 beim Rückfall auf Basiswert)
						const config = this.adapter.config as Record<string, any>;
						const parsedBaseWw = parseFloat(
							String(config.sync_warmwater_target_temperature ?? 54).replace(',', '.'),
						);
						const baseWwRaw = Number.isFinite(parsedBaseWw) ? Math.round(parsedBaseWw * 10) : NaN;

						if (Number.isFinite(baseWwRaw) && rounded === baseWwRaw) {
							await client.writeRegister(10006, wireValue);
							await client.writeRegister(10005, 0); // Display-/Regler-Sollwert wieder freigeben
							if (this.adapter.isDebugLogActive) {
								writeLog(
									`[Modbus SHI] WW-Soll (10006) auf Basiswert ${rounded} zurückgesetzt und SHI-Override beendet (Mode 10005=0).`,
									'debug',
									this.adapter,
								);
							}
						} else {
							await client.writeRegister(10005, 1);
							await client.writeRegister(10006, wireValue);
							if (this.adapter.isDebugLogActive) {
								writeLog(
									`[Modbus SHI] WW-Soll (10006) auf ${rounded} gesetzt (Mode 10005=1).`,
									'debug',
									this.adapter,
								);
							}
						}
					} else if (register >= 10000) {
						await client.writeRegister(register, wireValue);
					} else {
						const unsupportedRegMsg = `[Modbus SHI] Klassisches Holding-Register ${register} hat kein direktes Gegenstück im V3.9x SHI-Protokoll.`;
						writeLog(unsupportedRegMsg, 'warn', this.adapter);
						throw new Error(unsupportedRegMsg);
					}
					return;
				}

				// =========================================================
				// 2. KLASSISCHES LEGACY-PROTOKOLL (Register 0..23)
				// =========================================================
				if (isCoil) {
					await client.writeCoil(register, coilVal);
					if (this.adapter.isDebugLogActive) {
						writeLog(
							`[Modbus] Coil ${register} erfolgreich auf ${coilVal} gesetzt.`,
							'debug',
							this.adapter,
						);
					}
				} else {
					await client.writeRegister(register, wireValue);
					if (this.adapter.isDebugLogActive) {
						writeLog(
							`[Modbus] Holding-Register ${register} erfolgreich auf ${rounded} gesetzt.`,
							'debug',
							this.adapter,
						);
					}
				}
			} catch (err: unknown) {
				const msg = err instanceof Error ? err.message : String(err);
				writeLog(`[Modbus] Schreibfehler auf Register ${register}: ${msg}`, 'error', this.adapter);
				throw err instanceof Error ? err : new Error(msg);
			} finally {
				await this.safeClose(client);
			}
		});
	}

	/**
	 * Führt einen vollständigen Register-Scan für 'Dump_Raw_To_Log' durch (Legacy + V3.92.3 SHI).
	 */
	public async runDiagnosticDump(): Promise<string[]> {
		const lines: string[] = [];
		const config = this.adapter.config as Record<string, any>;

		lines.push(
			`Modbus Config Status     : modbus_active=${Boolean(config.modbus_active)} | operation_mode=${config.operation_mode || 'unknown'}`,
		);
		lines.push(`Modbus Target Endpoint   : ${this.host}:${this.port}`);
		lines.push(`Modbus Runtime Available : ${this.isAvailable} (Protocol: ${this.protocolVersion})`);

		return this.enqueue(async () => {
			const client = new ModbusRTU();
			try {
				client.setTimeout(1500);
				await client.connectTCP(this.host, { port: this.port });
				client.setID(1);
				lines.push(`TCP Socket Connection    : SUCCESS (Port ${this.port} reachable)`);

				// 1. Klassische Holdings (0..23) + V3.92.3 SHI Holdings (10000..10071)
				const holdingCandidates = [
					0, 1, 2, 5, 7, 8, 15, 16, 23, 10000, 10001, 10002, 10003, 10005, 10006, 10007, 10008, 10010, 10011,
					10012, 10020, 10021, 10022, 10040, 10041, 10050, 10051, 10052, 10053, 10060, 10065, 10066, 10067,
					10070, 10071,
				];
				for (const reg of holdingCandidates) {
					try {
						const res = await client.readHoldingRegisters(reg, 1);
						const raw = res.data[0];
						const signed = raw > 32767 ? raw - 65536 : raw;
						lines.push(`[MODBUS HOLDING ${reg.toString().padStart(5, ' ')}] = ${signed} (raw: ${raw})`);
					} catch (e: unknown) {
						const msg = e instanceof Error ? e.message : String(e);
						lines.push(`[MODBUS HOLDING ${reg.toString().padStart(5, ' ')}] = UNSUPPORTED (${msg})`);
					}
				}

				// 2. V3.92.3 SHI Input-Register (10000..10502)
				const inputCandidates = [
					10000, 10002, 10003, 10004, 10006, 10100, 10101, 10102, 10103, 10104, 10105, 10106, 10107, 10108,
					10109, 10110, 10111, 10120, 10121, 10123, 10124, 10140, 10141, 10201, 10300, 10301, 10350, 10354,
					10355, 10356, 10360, 10361, 10400, 10401, 10402, 10500, 10501, 10502,
				];
				for (const reg of inputCandidates) {
					try {
						const res = await client.readInputRegisters(reg, 1);
						const raw = res.data[0];
						const signed = raw > 32767 ? raw - 65536 : raw;
						lines.push(`[MODBUS INPUT   ${reg.toString().padStart(5, ' ')}] = ${signed} (raw: ${raw})`);
					} catch (e: unknown) {
						const msg = e instanceof Error ? e.message : String(e);
						lines.push(`[MODBUS INPUT   ${reg.toString().padStart(5, ' ')}] = UNSUPPORTED (${msg})`);
					}
				}
			} catch (err: unknown) {
				const msg = err instanceof Error ? err.message : String(err);
				lines.push(`TCP Socket Connection    : FAILED (${msg})`);
			} finally {
				await this.safeClose(client);
			}
			return lines;
		});
	}
}
