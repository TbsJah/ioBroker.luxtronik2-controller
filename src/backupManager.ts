import * as schedule from 'node-schedule';
import { writeLog } from './logger';
import type { LuxtronikAdapter } from './types';

const BACKUP_TIMEOUT_MS = 30000;
const MIN_BACKUP_SIZE_BYTES = 1000;
const MAX_BACKUP_SIZE_BYTES = 20 * 1024 * 1024; // 20 MB Schutzgrenze gegen unbegrenzte Downloads
const BACKUP_TARGET_ID = '0_userdata.0';
const BACKUP_FOLDER = 'luxtronik_backups';

/**
 * Rückwärtskompatibler Regex für alte (`YYYY-MM-DDTHH-mm-ss.dta`) und neue
 * kollisionsfreie Dateinamen (`YYYY-MM-DDTHH-mm-ss-SSS[_n].dta`).
 */
const DTA_FILENAME_REGEX =
	/^dta_(?:live|history)_(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})(?:[-.](\d{1,3}))?(?:_(\d+))?\.dta$/;

/** Bekannte Luxtronik-DTA-Versionskennungen im 4-Byte-Binärheader */
const KNOWN_DTA_VERSIONS = new Set<number>([8208, 8209, 9000, 9001, 9003]);

/** State-ID für den zuletzt publizierten DTA-Backup-Diagnosestatus */
export const BACKUP_STATUS_STATE_ID = 'Information.12_SystemInfo.dta_backup_status_json';

/** Reihenfolge der getesteten DTA-Endpunkte (Case-Sensitive auf Luxtronik-Webservern!) */
const DTA_ENDPOINTS: ReadonlyArray<{ path: string; isLive: boolean }> = [
	{ path: '/NewProc', isLive: true },
	{ path: '/procdta', isLive: false },
	{ path: '/proclog', isLive: false },
];

/** Schutz vor parallelen Backup-Läufen je Adapter-Instanz */
const runningBackups = new WeakSet<LuxtronikAdapter>();

/** Aktive AbortController laufender DTA-Downloads je Adapter-Instanz (für Shutdown-Abbruch) */
const activeAbortControllers = new WeakMap<LuxtronikAdapter, Set<AbortController>>();

/** Letzter verwendeter Zeitstempel-Schlüssel je Instanz zur Kollisionsvermeidung innerhalb derselben Millisekunde */
const lastFilenameStateByAdapter = new WeakMap<LuxtronikAdapter, { baseKey: string; seq: number }>();

/** Letztes Backup-Ergebnis je Adapter-Instanz für Diagnose-Abfragen */
const lastBackupResultByAdapter = new WeakMap<LuxtronikAdapter, DtaBackupResult>();

/** Klassifizierter Ausgang eines DTA-Backup-Laufs. */
export type DtaBackupStatus =
	| 'success'
	| 'skipped'
	| 'aborted'
	| 'config_error'
	| 'network_error'
	| 'endpoint_error'
	| 'invalid_file'
	| 'storage_error';

/** Herkunftstyp einer heruntergeladenen DTA-Datei. */
export type DtaBackupSource = 'live' | 'history';

/** Ergebnis eines DTA-Backup-Laufs für Logging, Diagnosekarten und Admin-Rückmeldungen. */
export interface DtaBackupResult {
	/** Gibt an, ob das DTA-Backup erfolgreich geladen und gespeichert wurde */
	ok: boolean;
	/** Klassifizierter Status zur Unterscheidung von Netzwerk-, Endpunkt-, Datei- und Speicherfehlern */
	status: DtaBackupStatus;
	/** Abschlusszeitpunkt des Backup-Laufs in Unix-Millisekunden */
	timestamp: number;
	/** Genutzter HTTP-Endpunkt auf der Wärmepumpe (z. B. `/NewProc`) */
	endpoint?: string;
	/** Art der abgerufenen DTA-Quelle (`live` für `/NewProc`, `history` für Fallbacks) */
	source?: DtaBackupSource;
	/** Vollständiger Zielpfad der gespeicherten Backup-Datei */
	filePath?: string;
	/** Dateigröße des Backups in Kilobyte */
	sizeKb?: number;
	/** Optionaler HTTP-Statuscode des zuletzt getesteten Endpunkts */
	httpStatus?: number;
	/** Gibt an, ob ein bekannter Luxtronik-DTA-Binärheader bzw. Binärdaten erkannt wurden */
	formatVerified?: boolean;
	/** Anzahl der im Rahmen der Aufbewahrungsregel gelöschten Altdateien */
	deletedByRetention?: number;
	/** Fehlermeldung bei abgebrochenem oder fehlgeschlagenem Backup */
	error?: string;
}

/** Internes Ergebnis eines einzelnen HTTP-DTA-Abrufversuchs. */
interface FetchDtaResult {
	/** Heruntergeladener DTA-Buffer bei gültiger Datei, sonst null */
	buffer: Buffer | null;
	/** Fehlerklassifikation bei fehlgeschlagenem Abruf */
	errorKind?: 'aborted' | 'network_error' | 'endpoint_error' | 'invalid_file';
	/** HTTP-Statuscode der Antwort, sofern vorhanden */
	status?: number;
	/** Ob das Größenlimit überschritten wurde (bricht weitere Endpunkt-Versuche ab) */
	sizeLimitExceeded?: boolean;
	/** Ob der DTA-Header als bekanntes Binärformat erkannt wurde */
	formatVerified?: boolean;
	/** Technische Detailmeldung für Protokoll und Rückgabe */
	detail?: string;
}

/** Geparste Zeitstempel- und Sequenzdaten aus einem DTA-Backup-Dateinamen. */
interface ParsedBackupFilename {
	/** Lokaler Unix-Zeitstempel in Millisekunden */
	ts: number;
	/** Optionaler Kollisionszähler (0 ohne Suffix) */
	seq: number;
}

/** Ergebnis der Inhalts- und Header-Plausibilitätsprüfung eines DTA-Buffers. */
interface DtaPayloadValidation {
	/** Ob die Datei als plausible DTA-Datei akzeptiert wird */
	valid: boolean;
	/** Ob bekannte Luxtronik-Versionskennungen oder Binärdaten im Header gefunden wurden */
	formatVerified: boolean;
	/** Ablehnungsgrund bei ungültigem Inhalt */
	reason?: string;
}

/**
 * Registriert einen AbortController für laufende DTA-Downloads einer Adapter-Instanz.
 *
 * @param adapter - Die ioBroker Adapter-Instanz.
 * @param controller - Der zu verwaltende AbortController.
 * @returns Cleanup-Funktion zum Deregistrieren des Controllers.
 */
function trackAbortController(adapter: LuxtronikAdapter, controller: AbortController): () => void {
	let set = activeAbortControllers.get(adapter);
	if (!set) {
		set = new Set<AbortController>();
		activeAbortControllers.set(adapter, set);
	}
	set.add(controller);
	return () => {
		set?.delete(controller);
	};
}

/**
 * Prüft einen heruntergeladenen Buffer auf Mindestgröße, HTML-/XML-/JSON-/Fehlertext-Antworten
 * sowie bekannte Luxtronik-DTA-Headerkennungen.
 *
 * @param buffer - Die vollständig heruntergeladenen Bytes.
 * @returns Plausibilitätsergebnis inkl. `formatVerified`-Kennzeichnung.
 */
function validateDtaPayload(buffer: Buffer): DtaPayloadValidation {
	if (buffer.byteLength < MIN_BACKUP_SIZE_BYTES) {
		return {
			valid: false,
			formatVerified: false,
			reason: `payload too small (${buffer.byteLength} bytes < ${MIN_BACKUP_SIZE_BYTES} bytes)`,
		};
	}

	const previewBytes = buffer.subarray(0, Math.min(512, buffer.byteLength));
	const previewText = previewBytes.toString('utf8');
	const trimmedLower = previewText.trimStart().toLowerCase();

	if (trimmedLower.length === 0) {
		return {
			valid: false,
			formatVerified: false,
			reason: 'payload header contains only whitespace',
		};
	}

	const invalidPrefixes = [
		'<!doctype html',
		'<!doctype',
		'<html',
		'<head',
		'<body',
		'<title',
		'<script',
		'<?xml',
		'404 not found',
		'403 forbidden',
		'500 internal server error',
		'not found',
		'forbidden',
		'internal server error',
		'bad gateway',
		'service unavailable',
	];
	for (const prefix of invalidPrefixes) {
		if (trimmedLower.startsWith(prefix)) {
			return {
				valid: false,
				formatVerified: false,
				reason: `unexpected text/markup response starting with '${prefix}'`,
			};
		}
	}

	if (trimmedLower.startsWith('{"') || trimmedLower.startsWith('[{"')) {
		return {
			valid: false,
			formatVerified: false,
			reason: 'unexpected JSON response instead of binary DTA file',
		};
	}

	let formatVerified = false;
	if (buffer.byteLength >= 4) {
		const verLE = buffer.readUInt32LE(0);
		const verBE = buffer.readUInt32BE(0);
		if (KNOWN_DTA_VERSIONS.has(verLE) || KNOWN_DTA_VERSIONS.has(verBE)) {
			formatVerified = true;
		}
	}
	if (!formatVerified && previewBytes.includes(0)) {
		formatVerified = true;
	}

	return { valid: true, formatVerified };
}

/**
 * Lädt eine DTA-Antwort mit harter Größenbegrenzung, ioBroker-Timer (`adapter.setTimeout`),
 * Shutdown-Abbruchsignal und Plausibilitätsprüfung.
 * Unterscheidet zwischen Shutdown-Abbruch, Netzwerk-/Timeout-Fehlern, fehlenden Endpunkten und ungültigen Dateien.
 *
 * @param adapter - Die ioBroker Adapter-Instanz (für ioBroker-Timerverwaltung).
 * @param url - Die abzurufende HTTP-URL auf dem Luxtronik-Webserver.
 * @param shutdownSignal - Signal zum sofortigen Abbruch bei Adapter-Shutdown oder externem Abbruch.
 * @returns Strukturiertes Ergebnisobjekt mit gültigem Buffer oder klassifiziertem Fehler.
 */
async function fetchDtaWithLimit(
	adapter: LuxtronikAdapter,
	url: string,
	shutdownSignal: AbortSignal,
): Promise<FetchDtaResult> {
	if (shutdownSignal.aborted) {
		return { buffer: null, errorKind: 'aborted', detail: 'DTA backup aborted before request start.' };
	}

	const requestController = new AbortController();
	let timedOut = false;

	const onShutdownAbort = (): void => {
		requestController.abort(shutdownSignal.reason ?? new Error('DTA backup aborted.'));
	};
	shutdownSignal.addEventListener('abort', onShutdownAbort, { once: true });

	const abortSignalWithTimeout = AbortSignal as typeof AbortSignal & {
		timeout?: (milliseconds: number) => AbortSignal;
	};
	let timeoutHandle: ioBroker.Timeout | undefined;
	let fallbackTimeoutSignal: AbortSignal | null = null;
	let onFallbackTimeout: (() => void) | null = null;

	const triggerTimeout = (): void => {
		timedOut = true;
		requestController.abort(new Error(`Request timed out after ${BACKUP_TIMEOUT_MS} ms`));
	};

	if (typeof adapter.setTimeout === 'function') {
		timeoutHandle = adapter.setTimeout(triggerTimeout, BACKUP_TIMEOUT_MS);
	} else if (typeof abortSignalWithTimeout.timeout === 'function') {
		fallbackTimeoutSignal = abortSignalWithTimeout.timeout(BACKUP_TIMEOUT_MS);
		onFallbackTimeout = triggerTimeout;
		fallbackTimeoutSignal.addEventListener('abort', onFallbackTimeout, { once: true });
	}

	try {
		let response: Response;
		try {
			response = await fetch(url, {
				signal: requestController.signal,
			});
		} catch (err: unknown) {
			if (shutdownSignal.aborted) {
				return { buffer: null, errorKind: 'aborted', detail: 'DTA download aborted during shutdown.' };
			}
			const msg = err instanceof Error ? err.message : String(err);
			return {
				buffer: null,
				errorKind: 'network_error',
				detail: timedOut ? `Timeout after ${BACKUP_TIMEOUT_MS} ms (${msg})` : msg,
			};
		}

		if (!response.ok) {
			await response.body?.cancel().catch(() => undefined);
			return {
				buffer: null,
				errorKind: 'endpoint_error',
				status: response.status,
				detail: `HTTP ${response.status}`,
			};
		}

		const contentType = (response.headers?.get('content-type') || '').toLowerCase();
		if (
			contentType.includes('text/html') ||
			contentType.includes('application/xhtml') ||
			contentType.includes('application/json') ||
			contentType.includes('application/xml') ||
			contentType.includes('text/xml')
		) {
			await response.body?.cancel().catch(() => undefined);
			return {
				buffer: null,
				errorKind: 'invalid_file',
				status: response.status,
				detail: `unexpected Content-Type '${contentType}'`,
			};
		}

		const contentLengthHeader = response.headers?.get('content-length');
		if (contentLengthHeader) {
			const declaredLength = Number(contentLengthHeader);
			if (Number.isFinite(declaredLength) && declaredLength > MAX_BACKUP_SIZE_BYTES) {
				await response.body?.cancel().catch(() => undefined);
				return {
					buffer: null,
					errorKind: 'invalid_file',
					status: response.status,
					sizeLimitExceeded: true,
					detail: `DTA download from ${url} aborted: Content-Length (${declaredLength} bytes) exceeds limit of ${MAX_BACKUP_SIZE_BYTES} bytes.`,
				};
			}
		}

		let buffer: Buffer;
		if (response.body && typeof response.body.getReader === 'function') {
			const reader = response.body.getReader();
			const chunks: Buffer[] = [];
			let totalBytes = 0;

			try {
				while (true) {
					if (shutdownSignal.aborted) {
						await reader.cancel().catch(() => undefined);
						return { buffer: null, errorKind: 'aborted', detail: 'DTA stream aborted during shutdown.' };
					}
					const { done, value } = await reader.read();
					if (done) {
						break;
					}
					if (value) {
						totalBytes += value.byteLength;
						if (totalBytes > MAX_BACKUP_SIZE_BYTES) {
							await reader.cancel().catch(() => undefined);
							return {
								buffer: null,
								errorKind: 'invalid_file',
								status: response.status,
								sizeLimitExceeded: true,
								detail: `DTA download from ${url} aborted: Stream exceeded maximum size limit of ${MAX_BACKUP_SIZE_BYTES} bytes.`,
							};
						}
						chunks.push(Buffer.from(value));
					}
				}
			} catch (streamErr: unknown) {
				if (shutdownSignal.aborted) {
					return { buffer: null, errorKind: 'aborted', detail: 'DTA stream aborted during shutdown.' };
				}
				const msg = streamErr instanceof Error ? streamErr.message : String(streamErr);
				return {
					buffer: null,
					errorKind: 'network_error',
					status: response.status,
					detail: timedOut ? `Stream timeout after ${BACKUP_TIMEOUT_MS} ms (${msg})` : msg,
				};
			} finally {
				reader.releaseLock();
			}

			buffer = Buffer.concat(chunks, totalBytes);
		} else {
			let arrayBuffer: ArrayBuffer;
			try {
				arrayBuffer = await response.arrayBuffer();
			} catch (bodyErr: unknown) {
				if (shutdownSignal.aborted) {
					return { buffer: null, errorKind: 'aborted', detail: 'DTA download aborted during shutdown.' };
				}
				const msg = bodyErr instanceof Error ? bodyErr.message : String(bodyErr);
				return {
					buffer: null,
					errorKind: 'network_error',
					status: response.status,
					detail: timedOut ? `Body timeout after ${BACKUP_TIMEOUT_MS} ms (${msg})` : msg,
				};
			}

			if (arrayBuffer.byteLength > MAX_BACKUP_SIZE_BYTES) {
				return {
					buffer: null,
					errorKind: 'invalid_file',
					status: response.status,
					sizeLimitExceeded: true,
					detail: `DTA download from ${url} aborted: Payload (${arrayBuffer.byteLength} bytes) exceeds limit of ${MAX_BACKUP_SIZE_BYTES} bytes.`,
				};
			}
			buffer = Buffer.from(arrayBuffer);
		}

		const payloadCheck = validateDtaPayload(buffer);
		if (!payloadCheck.valid) {
			return {
				buffer: null,
				errorKind: 'invalid_file',
				status: response.status,
				detail: payloadCheck.reason,
			};
		}

		return {
			buffer,
			status: response.status,
			formatVerified: payloadCheck.formatVerified,
		};
	} finally {
		if (timeoutHandle !== undefined && typeof adapter.clearTimeout === 'function') {
			adapter.clearTimeout(timeoutHandle);
		}
		if (fallbackTimeoutSignal !== null && onFallbackTimeout !== null) {
			fallbackTimeoutSignal.removeEventListener('abort', onFallbackTimeout);
		}
		shutdownSignal.removeEventListener('abort', onShutdownAbort);
	}
}

/**
 * Parst und validiert den lokalen Zeitstempel sowie einen optionalen Kollisionszähler
 * aus einem vom Adapter erzeugten DTA-Backup-Dateinamen (unterstützt altes und neues Format).
 * Ungültige Kalenderdaten (z. B. `2026-02-31`) werden strikt verworfen.
 *
 * @param fileName - Dateiname ohne Ordnerpräfix.
 * @returns Geparster Zeitstempel mit Sequenznummer oder null bei ungültigem Namen/Datum.
 */
function parseBackupFilenameInfo(fileName: string): ParsedBackupFilename | null {
	const match = fileName.match(DTA_FILENAME_REGEX);
	if (!match) {
		return null;
	}

	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	const hour = Number(match[4]);
	const minute = Number(match[5]);
	const second = Number(match[6]);
	const ms = match[7] ? Number(match[7].padEnd(3, '0')) : 0;
	const seq = match[8] ? Number(match[8]) : 0;

	if (
		month < 1 ||
		month > 12 ||
		day < 1 ||
		day > 31 ||
		hour < 0 ||
		hour > 23 ||
		minute < 0 ||
		minute > 59 ||
		second < 0 ||
		second > 59 ||
		!Number.isFinite(ms) ||
		!Number.isFinite(seq)
	) {
		return null;
	}

	const dt = new Date(year, month - 1, day, hour, minute, second, ms);
	const ts = dt.getTime();
	if (
		!Number.isFinite(ts) ||
		dt.getFullYear() !== year ||
		dt.getMonth() !== month - 1 ||
		dt.getDate() !== day ||
		dt.getHours() !== hour ||
		dt.getMinutes() !== minute ||
		dt.getSeconds() !== second
	) {
		return null;
	}

	return { ts, seq };
}

/**
 * Erzeugt einen kollisionsfreien lokalen Dateinamen für ein DTA-Backup mit Millisekunden
 * und automatischem Sequenzsuffix bei mehrfacher Ausführung innerhalb derselben Millisekunde.
 *
 * @param adapter - Die ioBroker Adapter-Instanz.
 * @param isLive - Ob es sich um ein Live-Backup (`/NewProc`) handelt.
 * @param now - Referenzzeitpunkt für den Dateinamen.
 * @returns Eindeutiger Dateiname ohne Ordnerpräfix.
 */
function buildUniqueBackupFileName(adapter: LuxtronikAdapter, isLive: boolean, now: Date): string {
	const y = now.getFullYear();
	const m = String(now.getMonth() + 1).padStart(2, '0');
	const d = String(now.getDate()).padStart(2, '0');
	const h = String(now.getHours()).padStart(2, '0');
	const min = String(now.getMinutes()).padStart(2, '0');
	const s = String(now.getSeconds()).padStart(2, '0');
	const ms = String(now.getMilliseconds()).padStart(3, '0');
	const filePrefix = isLive ? 'dta_live' : 'dta_history';
	const baseKey = `${filePrefix}_${y}-${m}-${d}T${h}-${min}-${s}-${ms}`;

	const prev = lastFilenameStateByAdapter.get(adapter);
	const seq = prev && prev.baseKey === baseKey ? prev.seq + 1 : 0;
	lastFilenameStateByAdapter.set(adapter, { baseKey, seq });

	return seq > 0 ? `${baseKey}_${seq}.dta` : `${baseKey}.dta`;
}

/**
 * Speichert das letzte Backup-Ergebnis im Speicher der Instanz und publiziert es best-effort
 * als JSON-State für Diagnose-Webkomponenten (überspringt DB-Writes während eines Shutdown-Abbruchs).
 *
 * @param adapter - Die ioBroker Adapter-Instanz.
 * @param result - Das zu speichernde Backup-Ergebnis.
 * @param skipStateWrite - Wenn true, wird kein asynchroner ioBroker-State geschrieben.
 */
async function recordBackupResult(
	adapter: LuxtronikAdapter,
	result: DtaBackupResult,
	skipStateWrite = false,
): Promise<void> {
	lastBackupResultByAdapter.set(adapter, result);

	if (skipStateWrite || typeof adapter.setStateAsync !== 'function') {
		return;
	}

	try {
		if (typeof adapter.setObjectNotExistsAsync === 'function') {
			await adapter.setObjectNotExistsAsync(BACKUP_STATUS_STATE_ID, {
				type: 'state',
				common: {
					name: { en: 'Last DTA backup status (JSON)', de: 'Letzter DTA-Backup-Status (JSON)' },
					type: 'string',
					role: 'json',
					read: true,
					write: false,
				},
				native: {},
			});
		}
		await adapter.setStateAsync(BACKUP_STATUS_STATE_ID, {
			val: JSON.stringify(result),
			ack: true,
		});
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`[Backup] Could not publish backup diagnostics state: ${msg}`, 'debug', adapter);
	}
}

/**
 * Liefert das zuletzt aufgezeichnete DTA-Backup-Ergebnis einer Adapter-Instanz.
 *
 * @param adapter - Die ioBroker Adapter-Instanz.
 * @returns Letztes `DtaBackupResult` oder null, falls noch kein Lauf stattfand.
 */
export function getLastDtaBackupResult(adapter: LuxtronikAdapter): DtaBackupResult | null {
	return lastBackupResultByAdapter.get(adapter) ?? null;
}

/**
 * Wendet optionale Aufbewahrungsregeln (`autoBackupMaxFiles` und/oder `autoBackupRetentionDays`)
 * auf die im Backup-Ordner abgelegten gültigen DTA-Dateien an.
 * Fremddateien und Dateien mit ungültigem Datumsformat werden vollständig ignoriert.
 *
 * @param adapter - Die ioBroker Adapter-Instanz.
 * @param keepFileName - Dateiname des soeben erfolgreich gespeicherten Backups (wird nie gelöscht).
 * @param shutdownSignal - Optionales Abbruchsignal bei Adapter-Shutdown.
 * @returns Anzahl der erfolgreich gelöschten Altdateien.
 */
async function applyBackupRetention(
	adapter: LuxtronikAdapter,
	keepFileName: string,
	shutdownSignal: AbortSignal,
): Promise<number> {
	if (shutdownSignal.aborted) {
		return 0;
	}

	const config = adapter.config as unknown as Record<string, unknown>;
	const rawMaxFiles = Number(config.autoBackupMaxFiles);
	const rawRetentionDays = Number(config.autoBackupRetentionDays);

	const maxFiles = Number.isFinite(rawMaxFiles) && rawMaxFiles > 0 ? Math.floor(rawMaxFiles) : 0;
	const retentionDays = Number.isFinite(rawRetentionDays) && rawRetentionDays > 0 ? rawRetentionDays : 0;

	if (maxFiles === 0 && retentionDays === 0) {
		return 0;
	}

	if (typeof adapter.readDirAsync !== 'function' || typeof adapter.delFileAsync !== 'function') {
		return 0;
	}

	try {
		const entries = await adapter.readDirAsync(BACKUP_TARGET_ID, BACKUP_FOLDER);
		const dtaFiles: Array<{ file: string; ts: number; seq: number }> = [];

		for (const entry of entries) {
			if (entry.isDir) {
				continue;
			}
			const parsed = parseBackupFilenameInfo(entry.file);
			if (!parsed) {
				continue;
			}
			dtaFiles.push({
				file: entry.file,
				ts: parsed.ts,
				seq: parsed.seq,
			});
		}

		// Neueste zuerst anhand des echten Zeitstempels + Sequenznummer (unabhängig von dta_live/dta_history)
		dtaFiles.sort((a, b) => b.ts - a.ts || b.seq - a.seq || b.file.localeCompare(a.file));

		const cutoffTs = retentionDays > 0 ? Date.now() - retentionDays * 86_400_000 : 0;
		let deletedCount = 0;

		for (let i = 0; i < dtaFiles.length; i++) {
			if (shutdownSignal.aborted) {
				break;
			}

			const entry = dtaFiles[i];
			if (entry.file === keepFileName) {
				continue;
			}

			const exceedsCount = maxFiles > 0 && i >= maxFiles;
			const exceedsAge = retentionDays > 0 && entry.ts > 0 && entry.ts < cutoffTs;

			if (exceedsCount || exceedsAge) {
				try {
					await adapter.delFileAsync(BACKUP_TARGET_ID, `${BACKUP_FOLDER}/${entry.file}`);
					deletedCount++;
				} catch (delErr: unknown) {
					const delMsg = delErr instanceof Error ? delErr.message : String(delErr);
					writeLog(
						`[Backup] Could not delete expired DTA backup '${entry.file}': ${delMsg}`,
						'warn',
						adapter,
					);
				}
			}
		}

		if (deletedCount > 0) {
			writeLog(`[Backup] Retention policy removed ${deletedCount} old DTA backup file(s).`, 'info', adapter);
		}
		return deletedCount;
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`[Backup] Retention check skipped due to directory read error: ${msg}`, 'warn', adapter);
		return 0;
	}
}

/**
 * Initialisiert den automatischen Backup-Zeitplan basierend auf der ioBroker-Konfiguration.
 *
 * @param adapter - Die ioBroker Adapter-Instanz.
 */
export function initAutoBackup(adapter: LuxtronikAdapter): void {
	const config = adapter.config;
	stopAutoBackup(adapter);

	if (config.autoBackupActive === true && typeof config.autoBackupCron === 'string') {
		const cronExpr = config.autoBackupCron.trim();
		if (!cronExpr) {
			return;
		}
		try {
			const job = schedule.scheduleJob(cronExpr, async () => {
				await executeDtaBackup(adapter);
			});
			if (!job) {
				writeLog(
					`Failed to initialize automated DTA backup: Invalid cron expression '${cronExpr}'.`,
					'error',
					adapter,
				);
				return;
			}
			adapter.backupJob = job;
			writeLog(`Initializing automated DTA backup with cron schedule: ${cronExpr}`, 'info', adapter);
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : String(err);
			writeLog(`Failed to initialize DTA backup cron (${cronExpr}): ${msg}`, 'error', adapter);
		}
	}
}

/**
 * Bricht alle aktuell laufenden DTA-Downloads einer Adapter-Instanz sofort ab (z. B. beim Shutdown).
 *
 * @param adapter - Die ioBroker Adapter-Instanz.
 */
export function abortActiveDtaBackups(adapter: LuxtronikAdapter): void {
	const controllers = activeAbortControllers.get(adapter);
	if (!controllers || controllers.size === 0) {
		return;
	}
	for (const controller of controllers) {
		try {
			controller.abort(new Error('DTA backup aborted due to adapter shutdown.'));
		} catch {
			// Controller bereits abgebrochen
		}
	}
	controllers.clear();
	writeLog('Aborted active DTA backup download(s).', 'debug', adapter);
}

/**
 * Führt den DTA-Download von der Luxtronik-Wärmepumpe aus (Fallback-Kette: `/NewProc` -> `/procdta` -> `/proclog`)
 * und speichert die Datei kollisionsfrei im globalen ioBroker-Dateisystem (`0_userdata.0`).
 * Geschützt gegen parallele Läufe, übergroße Downloads, Fehlerseiten und laufende Shutdowns.
 *
 * @param adapter - Die ioBroker Adapter-Instanz (für Konfiguration, Logs und Dateisystemzugriff).
 * @param externalSignal - Optionales externes AbortSignal zum vorzeitigen Abbruch des Downloads.
 * @returns Strukturiertes Ergebnisobjekt mit Status, Zeitstempel, Quelle, Pfad und Größe.
 */
export async function executeDtaBackup(
	adapter: LuxtronikAdapter,
	externalSignal?: AbortSignal,
): Promise<DtaBackupResult> {
	if (runningBackups.has(adapter)) {
		const msg = 'Backup skipped: Another DTA backup is already in progress.';
		writeLog(msg, 'warn', adapter);
		return {
			ok: false,
			status: 'skipped',
			timestamp: Date.now(),
			error: msg,
		};
	}

	const config = adapter.config;
	const rawHost = typeof config.host === 'string' ? config.host.trim() : '';
	const cleanHost = rawHost.replace(/^https?:\/\//i, '').replace(/\/+$/, '');

	if (!cleanHost) {
		const msg = 'Backup aborted: No IP address configured.';
		writeLog(msg, 'warn', adapter);
		const result: DtaBackupResult = {
			ok: false,
			status: 'config_error',
			timestamp: Date.now(),
			error: msg,
		};
		await recordBackupResult(adapter, result);
		return result;
	}

	const shutdownController = new AbortController();
	const untrackController = trackAbortController(adapter, shutdownController);
	const onExternalAbort = (): void => {
		shutdownController.abort(externalSignal?.reason ?? new Error('DTA backup aborted externally.'));
	};
	if (externalSignal) {
		if (externalSignal.aborted) {
			onExternalAbort();
		} else {
			externalSignal.addEventListener('abort', onExternalAbort, { once: true });
		}
	}

	runningBackups.add(adapter);
	try {
		let buffer: Buffer | null = null;
		let isLive = true;
		let usedEndpoint = '';
		let usedHttpStatus: number | undefined;
		let formatVerified = false;
		let sawInvalidFile = false;
		let lastHttpStatus: number | undefined;
		const triedSummary: string[] = [];

		for (const ep of DTA_ENDPOINTS) {
			if (shutdownController.signal.aborted) {
				const abortResult: DtaBackupResult = {
					ok: false,
					status: 'aborted',
					timestamp: Date.now(),
					endpoint: ep.path,
					source: ep.isLive ? 'live' : 'history',
					error: 'DTA backup aborted due to shutdown.',
				};
				await recordBackupResult(adapter, abortResult, true);
				writeLog('DTA backup aborted due to adapter shutdown.', 'debug', adapter);
				return abortResult;
			}

			writeLog(`Fetching DTA file (${ep.path})...`, 'debug', adapter);
			const res = await fetchDtaWithLimit(adapter, `http://${cleanHost}${ep.path}`, shutdownController.signal);
			if (res.status !== undefined) {
				lastHttpStatus = res.status;
			}

			if (res.errorKind === 'aborted') {
				const abortResult: DtaBackupResult = {
					ok: false,
					status: 'aborted',
					timestamp: Date.now(),
					endpoint: ep.path,
					source: ep.isLive ? 'live' : 'history',
					error: res.detail ?? 'DTA backup aborted.',
				};
				await recordBackupResult(adapter, abortResult, true);
				writeLog(`DTA backup aborted while fetching ${ep.path}.`, 'debug', adapter);
				return abortResult;
			}

			if (res.errorKind === 'network_error') {
				const msg = `Network error reaching heat pump webserver (${cleanHost}): ${res.detail ?? 'unknown network error'}`;
				writeLog(`Failed to execute automated DTA backup: ${msg}`, 'error', adapter);
				const netResult: DtaBackupResult = {
					ok: false,
					status: 'network_error',
					timestamp: Date.now(),
					endpoint: ep.path,
					source: ep.isLive ? 'live' : 'history',
					httpStatus: res.status,
					error: msg,
				};
				await recordBackupResult(adapter, netResult);
				return netResult;
			}

			if (res.sizeLimitExceeded) {
				const msg = res.detail ?? `DTA download from ${ep.path} exceeded maximum size limit.`;
				writeLog(`Failed to execute automated DTA backup: ${msg}`, 'error', adapter);
				const limitResult: DtaBackupResult = {
					ok: false,
					status: 'invalid_file',
					timestamp: Date.now(),
					endpoint: ep.path,
					source: ep.isLive ? 'live' : 'history',
					httpStatus: res.status,
					error: msg,
				};
				await recordBackupResult(adapter, limitResult);
				return limitResult;
			}

			if (res.buffer) {
				buffer = res.buffer;
				isLive = ep.isLive;
				usedEndpoint = ep.path;
				usedHttpStatus = res.status;
				formatVerified = res.formatVerified === true;
				break;
			}

			if (res.errorKind === 'invalid_file') {
				sawInvalidFile = true;
			}

			const statusInfo = res.detail
				? res.status !== undefined && !res.detail.includes(`HTTP ${res.status}`)
					? `HTTP ${res.status}, ${res.detail}`
					: res.detail
				: res.status !== undefined
					? `HTTP ${res.status}`
					: 'invalid/empty';
			triedSummary.push(`${ep.path} (${statusInfo})`);
			writeLog(
				`${ep.path} did not return a valid DTA file (${statusInfo}). Trying next endpoint...`,
				'debug',
				adapter,
			);
		}

		if (!buffer) {
			const status: DtaBackupStatus = sawInvalidFile ? 'invalid_file' : 'endpoint_error';
			const msg = sawInvalidFile
				? `Invalid DTA response from heat pump webserver (tried: ${triedSummary.join(', ')}).`
				: `HTTP Error - No valid DTA endpoint found on heat pump webserver (tried: ${triedSummary.join(', ')}).`;
			writeLog(`Failed to execute automated DTA backup: ${msg}`, 'error', adapter);
			const failResult: DtaBackupResult = {
				ok: false,
				status,
				timestamp: Date.now(),
				httpStatus: lastHttpStatus,
				error: msg,
			};
			await recordBackupResult(adapter, failResult);
			return failResult;
		}

		if (shutdownController.signal.aborted) {
			const abortResult: DtaBackupResult = {
				ok: false,
				status: 'aborted',
				timestamp: Date.now(),
				endpoint: usedEndpoint,
				source: isLive ? 'live' : 'history',
				error: 'DTA backup aborted before writing file.',
			};
			await recordBackupResult(adapter, abortResult, true);
			return abortResult;
		}

		const source: DtaBackupSource = isLive ? 'live' : 'history';
		const shortFileName = buildUniqueBackupFileName(adapter, isLive, new Date());
		const filePath = `${BACKUP_FOLDER}/${shortFileName}`;
		const sizeKb = Math.round(buffer.byteLength / 1024);

		try {
			await adapter.writeFileAsync(BACKUP_TARGET_ID, filePath, buffer);
		} catch (writeErr: unknown) {
			const writeMsg = writeErr instanceof Error ? writeErr.message : String(writeErr);
			const msg = `Storage write error saving '${BACKUP_TARGET_ID}/${filePath}': ${writeMsg}`;
			writeLog(`Failed to execute automated DTA backup: ${msg}`, 'error', adapter);
			const storageResult: DtaBackupResult = {
				ok: false,
				status: 'storage_error',
				timestamp: Date.now(),
				endpoint: usedEndpoint,
				source,
				filePath: `${BACKUP_TARGET_ID}/${filePath}`,
				sizeKb,
				httpStatus: usedHttpStatus,
				formatVerified,
				error: msg,
			};
			await recordBackupResult(adapter, storageResult);
			return storageResult;
		}

		if (!formatVerified) {
			writeLog(
				`[Backup] Saved DTA file '${shortFileName}' from ${usedEndpoint}, but binary header did not match known Luxtronik DTA versions.`,
				'debug',
				adapter,
			);
		}

		adapter.log.info(
			`DTA Backup successfully saved from ${usedEndpoint} as ${filePath} in folder ${BACKUP_TARGET_ID} (${sizeKb} KB).`,
		);

		const deletedByRetention = await applyBackupRetention(adapter, shortFileName, shutdownController.signal);

		const successResult: DtaBackupResult = {
			ok: true,
			status: 'success',
			timestamp: Date.now(),
			endpoint: usedEndpoint,
			source,
			filePath: `${BACKUP_TARGET_ID}/${filePath}`,
			sizeKb,
			httpStatus: usedHttpStatus,
			formatVerified,
			deletedByRetention,
		};
		await recordBackupResult(adapter, successResult, shutdownController.signal.aborted);
		return successResult;
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`Failed to execute automated DTA backup: ${msg}`, 'error', adapter);
		const errorResult: DtaBackupResult = {
			ok: false,
			status: shutdownController.signal.aborted ? 'aborted' : 'network_error',
			timestamp: Date.now(),
			error: msg,
		};
		await recordBackupResult(adapter, errorResult, shutdownController.signal.aborted);
		return errorResult;
	} finally {
		if (externalSignal) {
			externalSignal.removeEventListener('abort', onExternalAbort);
		}
		untrackController();
		runningBackups.delete(adapter);
	}
}

/**
 * Stoppt den laufenden Cronjob und bricht alle noch aktiven DTA-Downloads sofort ab
 * (wichtig für sauberen Adapter-Shutdown und Neustart).
 *
 * @param adapter - Die ioBroker Adapter-Instanz.
 */
export function stopAutoBackup(adapter: LuxtronikAdapter): void {
	if (adapter.backupJob) {
		adapter.backupJob.cancel();
		adapter.backupJob = null;
		writeLog('Automated DTA backup schedule stopped.', 'debug', adapter);
	}
	abortActiveDtaBackups(adapter);
}
