import * as schedule from 'node-schedule';
import { writeLog } from './logger';
import type { LuxtronikAdapter } from './types';

const BACKUP_TIMEOUT_MS = 30000;
const MIN_BACKUP_SIZE_BYTES = 1000;
const MAX_BACKUP_SIZE_BYTES = 20 * 1024 * 1024; // 20 MB Schutzgrenze gegen unbegrenzte Downloads
const BACKUP_TARGET_ID = '0_userdata.0';
const BACKUP_FOLDER = 'luxtronik_backups';
const DTA_FILENAME_REGEX = /^dta_(?:live|history)_(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})\.dta$/;

/** Reihenfolge der getesteten DTA-Endpunkte (Case-Sensitive auf Luxtronik-Webservern!) */
const DTA_ENDPOINTS: ReadonlyArray<{ path: string; isLive: boolean }> = [
	{ path: '/NewProc', isLive: true },
	{ path: '/procdta', isLive: false },
	{ path: '/proclog', isLive: false },
];

/** Schutz vor parallelen Backup-Läufen je Adapter-Instanz */
const runningBackups = new WeakSet<LuxtronikAdapter>();

interface FetchDtaResult {
	buffer: Buffer | null;
	status?: number;
	networkError?: string;
}

/**
 * Ergebnis eines DTA-Backup-Laufs für Logging oder Admin-Rückmeldungen.
 */
export interface DtaBackupResult {
	/** Gibt an, ob das DTA-Backup erfolgreich geladen und gespeichert wurde */
	ok: boolean;
	/** Genutzter HTTP-Endpunkt auf der Wärmepumpe (z. B. `/NewProc`) */
	endpoint?: string;
	/** Vollständiger Zielpfad der gespeicherten Backup-Datei */
	filePath?: string;
	/** Dateigröße des Backups in Kilobyte */
	sizeKb?: number;
	/** Fehlermeldung bei abgebrochenem oder fehlgeschlagenem Backup */
	error?: string;
}

/**
 * Lädt eine DTA-Antwort mit harter Größenbegrenzung und Plausibilitätsprüfung (keine HTML-Fehlerseite).
 * Unterscheidet zwischen Netzwerk-/Timeout-Fehlern und fehlenden/ungültigen Endpunkten.
 *
 * @param url Die abzurufende HTTP-URL auf dem Luxtronik-Webserver
 * @returns Ergebnisobjekt mit gültigem Buffer, optionalem HTTP-Status oder Netzwerk-Fehlermeldung
 */
async function fetchDtaWithLimit(url: string): Promise<FetchDtaResult> {
	let response: Response;
	try {
		response = await fetch(url, {
			signal: AbortSignal.timeout(BACKUP_TIMEOUT_MS),
		});
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		return { buffer: null, networkError: msg };
	}

	if (!response.ok) {
		await response.body?.cancel().catch(() => undefined);
		return { buffer: null, status: response.status };
	}

	const contentType = (response.headers?.get('content-type') || '').toLowerCase();
	if (contentType.includes('text/html')) {
		await response.body?.cancel().catch(() => undefined);
		return { buffer: null, status: response.status };
	}

	const contentLengthHeader = response.headers?.get('content-length');
	if (contentLengthHeader) {
		const declaredLength = Number(contentLengthHeader);
		if (Number.isFinite(declaredLength) && declaredLength > MAX_BACKUP_SIZE_BYTES) {
			await response.body?.cancel().catch(() => undefined);
			throw new Error(
				`DTA download from ${url} aborted: Content-Length (${declaredLength} bytes) exceeds limit of ${MAX_BACKUP_SIZE_BYTES} bytes.`,
			);
		}
	}

	let buffer: Buffer;
	if (response.body && typeof response.body.getReader === 'function') {
		const reader = response.body.getReader();
		const chunks: Buffer[] = [];
		let totalBytes = 0;

		try {
			while (true) {
				const { done, value } = await reader.read();
				if (done) {
					break;
				}
				if (value) {
					totalBytes += value.byteLength;
					if (totalBytes > MAX_BACKUP_SIZE_BYTES) {
						await reader.cancel().catch(() => undefined);
						throw new Error(
							`DTA download from ${url} aborted: Stream exceeded maximum size limit of ${MAX_BACKUP_SIZE_BYTES} bytes.`,
						);
					}
					chunks.push(Buffer.from(value));
				}
			}
		} finally {
			reader.releaseLock();
		}

		buffer = Buffer.concat(chunks, totalBytes);
	} else {
		const arrayBuffer = await response.arrayBuffer();
		if (arrayBuffer.byteLength > MAX_BACKUP_SIZE_BYTES) {
			throw new Error(
				`DTA download from ${url} aborted: Payload (${arrayBuffer.byteLength} bytes) exceeds limit of ${MAX_BACKUP_SIZE_BYTES} bytes.`,
			);
		}
		buffer = Buffer.from(arrayBuffer);
	}

	if (buffer.byteLength < MIN_BACKUP_SIZE_BYTES) {
		return { buffer: null, status: response.status };
	}

	// Zusätzlicher Schutz gegen HTML-Fehlerseiten mit Status 200 und fehlendem Content-Type
	const headerPreview = buffer.subarray(0, 64).toString('utf8').trimStart().toLowerCase();
	if (headerPreview.startsWith('<!doctype html') || headerPreview.startsWith('<html')) {
		return { buffer: null, status: response.status };
	}

	return { buffer, status: response.status };
}

/**
 * Parst den lokalen Zeitstempel aus einem vom Adapter erzeugten DTA-Backup-Dateinamen.
 *
 * @param fileName Dateiname ohne Ordnerpräfix
 * @returns Unix-Timestamp in Millisekunden oder null
 */
function parseBackupTimestamp(fileName: string): number | null {
	const match = fileName.match(DTA_FILENAME_REGEX);
	if (!match) {
		return null;
	}
	const ts = new Date(
		Number(match[1]),
		Number(match[2]) - 1,
		Number(match[3]),
		Number(match[4]),
		Number(match[5]),
		Number(match[6]),
	).getTime();
	return Number.isFinite(ts) ? ts : null;
}

/**
 * Wendet optionale Aufbewahrungsregeln (`autoBackupMaxFiles` und/oder `autoBackupRetentionDays`)
 * auf die im Backup-Ordner abgelegten DTA-Dateien an.
 * Sortiert strikt nach extrahiertem Zeitstempel (unabhängig vom Präfix dta_live vs. dta_history).
 *
 * @param adapter Die ioBroker Adapter-Instanz
 * @param keepFileName Dateiname des soeben erfolgreich gespeicherten Backups (wird nie gelöscht)
 */
async function applyBackupRetention(adapter: LuxtronikAdapter, keepFileName: string): Promise<void> {
	const config = adapter.config as Record<string, any>;
	const rawMaxFiles = Number(config.autoBackupMaxFiles);
	const rawRetentionDays = Number(config.autoBackupRetentionDays);

	const maxFiles = Number.isFinite(rawMaxFiles) && rawMaxFiles > 0 ? Math.floor(rawMaxFiles) : 0;
	const retentionDays = Number.isFinite(rawRetentionDays) && rawRetentionDays > 0 ? rawRetentionDays : 0;

	if (maxFiles === 0 && retentionDays === 0) {
		return;
	}

	if (typeof adapter.readDirAsync !== 'function' || typeof adapter.delFileAsync !== 'function') {
		return;
	}

	try {
		const entries = await adapter.readDirAsync(BACKUP_TARGET_ID, BACKUP_FOLDER);
		const dtaFiles = entries
			.filter(e => !e.isDir && DTA_FILENAME_REGEX.test(e.file))
			.map(e => ({
				file: e.file,
				ts: parseBackupTimestamp(e.file) ?? 0,
			}))
			// Neueste zuerst anhand des echten Zeitstempels (nicht alphabetisch nach dta_live/dta_history!)
			.sort((a, b) => b.ts - a.ts || b.file.localeCompare(a.file));

		const cutoffTs = retentionDays > 0 ? Date.now() - retentionDays * 86_400_000 : 0;
		let deletedCount = 0;

		for (let i = 0; i < dtaFiles.length; i++) {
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
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`[Backup] Retention check skipped due to directory read error: ${msg}`, 'warn', adapter);
	}
}

/**
 * Initialisiert den automatischen Backup-Zeitplan basierend auf der ioBroker-Konfiguration.
 *
 * @param adapter Die ioBroker Adapter-Instanz
 */
export function initAutoBackup(adapter: LuxtronikAdapter): void {
	const config = adapter.config;
	stopAutoBackup(adapter);

	if (config.autoBackupActive && config.autoBackupCron) {
		const cronExpr = String(config.autoBackupCron).trim();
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
 * Führt den DTA-Download von der Luxtronik-Wärmepumpe aus (Fallback-Kette: /NewProc -> /procdta -> /proclog)
 * und speichert die Datei sicher im globalen ioBroker-Dateisystem (0_userdata.0).
 * Geschützt gegen parallele Läufe, übergroße Downloads und HTML-Fehlerseiten.
 *
 * @param adapter Die ioBroker Adapter-Instanz (für Konfiguration, Logs und Dateisystemzugriff)
 * @returns Ergebnisobjekt mit Status, Dateipfad und Größe für Logging oder Admin-sendTo-Rückmeldungen
 */
export async function executeDtaBackup(adapter: LuxtronikAdapter): Promise<DtaBackupResult> {
	if (runningBackups.has(adapter)) {
		const msg = 'Backup skipped: Another DTA backup is already in progress.';
		writeLog(msg, 'warn', adapter);
		return { ok: false, error: msg };
	}

	const config = adapter.config;
	const rawHost = typeof config.host === 'string' ? config.host.trim() : '';
	const cleanHost = rawHost.replace(/^https?:\/\//i, '').replace(/\/+$/, '');

	if (!cleanHost) {
		const msg = 'Backup aborted: No IP address configured.';
		writeLog(msg, 'warn', adapter);
		return { ok: false, error: msg };
	}

	runningBackups.add(adapter);
	try {
		let buffer: Buffer | null = null;
		let isLive = true;
		let usedEndpoint = '';
		const triedSummary: string[] = [];

		for (const ep of DTA_ENDPOINTS) {
			writeLog(`Fetching DTA file (${ep.path})...`, 'debug', adapter);
			const res = await fetchDtaWithLimit(`http://${cleanHost}${ep.path}`);
			if (res.networkError) {
				throw new Error(`Network error reaching heat pump webserver (${cleanHost}): ${res.networkError}`);
			}
			if (res.buffer) {
				buffer = res.buffer;
				isLive = ep.isLive;
				usedEndpoint = ep.path;
				break;
			}
			const statusInfo = res.status !== undefined ? `HTTP ${res.status}` : 'invalid/empty';
			triedSummary.push(`${ep.path} (${statusInfo})`);
			writeLog(
				`${ep.path} did not return a valid DTA file (${statusInfo}). Trying next endpoint...`,
				'debug',
				adapter,
			);
		}

		if (!buffer) {
			throw new Error(
				`HTTP Error - No valid DTA file found on heat pump webserver (tried: ${triedSummary.join(', ')}).`,
			);
		}

		const now = new Date();
		const y = now.getFullYear();
		const m = String(now.getMonth() + 1).padStart(2, '0');
		const d = String(now.getDate()).padStart(2, '0');
		const h = String(now.getHours()).padStart(2, '0');
		const min = String(now.getMinutes()).padStart(2, '0');
		const s = String(now.getSeconds()).padStart(2, '0');
		const timestamp = `${y}-${m}-${d}T${h}-${min}-${s}`;
		const filePrefix = isLive ? 'dta_live' : 'dta_history';

		const shortFileName = `${filePrefix}_${timestamp}.dta`;
		const filePath = `${BACKUP_FOLDER}/${shortFileName}`;
		const sizeKb = Math.round(buffer.byteLength / 1024);

		await adapter.writeFileAsync(BACKUP_TARGET_ID, filePath, buffer);

		adapter.log.info(
			`DTA Backup successfully saved from ${usedEndpoint} as ${filePath} in folder ${BACKUP_TARGET_ID} (${sizeKb} KB).`,
		);

		await applyBackupRetention(adapter, shortFileName);

		return {
			ok: true,
			endpoint: usedEndpoint,
			filePath: `${BACKUP_TARGET_ID}/${filePath}`,
			sizeKb,
		};
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`Failed to execute automated DTA backup: ${msg}`, 'error', adapter);
		return { ok: false, error: msg };
	} finally {
		runningBackups.delete(adapter);
	}
}

/**
 * Stoppt den laufenden Cronjob (wichtig für den Adapter-Neustart).
 *
 * @param adapter Die ioBroker Adapter-Instanz
 */
export function stopAutoBackup(adapter: LuxtronikAdapter): void {
	if (adapter.backupJob) {
		adapter.backupJob.cancel();
		adapter.backupJob = null;
		writeLog('Automated DTA backup schedule stopped.', 'debug', adapter);
	}
}
