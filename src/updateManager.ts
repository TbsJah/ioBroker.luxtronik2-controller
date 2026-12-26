import type { IncomingMessage } from 'node:http';
import * as https from 'node:https';
import { writeLog } from './logger';
import {
	getConfiguredNotificationChannels,
	sendUpdateNotification,
	type NotificationChannel,
	type NotificationDispatchResult,
} from './notificationManager';
import { getDpPath } from './stateMapping';
import type { LuxtronikAdapter } from './types';

const DOWNLOAD_PORTAL_URL = 'https://www.heatpump24.com/software/fetchSoftware.php?softwareID=';
const CHANGELOG_URL = 'https://www.heatpump24.com/software/fetchSoftware.php?changeLog=';

const LAST_NOTIFIED_VERSION_ID = 'hidden.update_manager.last_notified_version';
const LAST_NOTIFIED_CHANNELS_ID = 'hidden.update_manager.last_notified_channels';
const MAX_RESPONSE_BODY_BYTES = 512 * 1024; // 512 KB Schutzgrenze für Changelogs
const MIN_TIMEOUT_MS = 5000;
const MAX_TIMEOUT_MS = 300000;
const DEFAULT_CHANNEL_DISPATCH_TIMEOUT_MS = 15_000;

/** State-ID für den strukturierten Firmware-Prüf- und Zustellstatus (JSON) für Diagnosekarten. */
export const UPDATE_STATUS_STATE_ID = 'Information.12_SystemInfo.firmware_check_status_json';

/** Klassifizierter Gesamtausgang einer Firmware-Update-Prüfung. */
export type FirmwareCheckStatus = 'up_to_date' | 'update_available' | 'skipped_disabled' | 'aborted' | 'error';

/** Zustellstatus-Details einer Firmware-Update-Prüfung je Benachrichtigungskanal. */
export interface FirmwareDeliveryStatus {
	/** Aktiv konfigurierte Benachrichtigungskanäle */
	configuredChannels: NotificationChannel[];
	/** Verifiziert bestätigte Kanäle für die gefundene Version */
	confirmedChannels: NotificationChannel[];
	/** Noch ausstehende (unbestätigte oder getimeoutete) Kanäle */
	pendingChannels: NotificationChannel[];
	/** Fehlgeschlagene Kanäle inkl. Fehlermeldung */
	failedChannels: Array<{ channel: NotificationChannel; status: string; error: string }>;
	/** True, wenn alle aktiv konfigurierten Kanäle verifiziert bestätigt sind */
	allConfirmed: boolean;
}

/** Strukturierter Diagnosebericht einer Firmware-Update-Prüfung. */
export interface FirmwareCheckReport {
	/** Abschlusszeitpunkt der Prüfung in Unix-Millisekunden */
	checkedAt: number;
	/** Klassifizierter Prüfstatus */
	status: FirmwareCheckStatus;
	/** Ob die Prüfung manuell angestoßen wurde */
	manualTrigger: boolean;
	/** Installierte Firmware-Version der Wärmepumpe oder null */
	installedVersion: string | null;
	/** Im Portal gefundene verfügbare Version oder null */
	availableVersion: string | null;
	/** Ob eine neuere Firmware verfügbar ist */
	updateAvailable: boolean;
	/** Verwendete Portal-Download-ID oder null */
	downloadId: number | null;
	/** Extrahierter Dateiname aus dem Portal-Header oder null */
	filename: string | null;
	/** Ob das zugehörige Changelog erfolgreich geladen wurde */
	changelogLoaded: boolean;
	/** Kanalbezogener Zustellstatus der Update-Benachrichtigung */
	delivery: FirmwareDeliveryStatus;
	/** Letzte Fehlermeldung oder null */
	lastError: string | null;
}

/** Interner Datensatz zur kanalbezogenen Bestätigung einer Firmware-Version. */
interface NotifiedChannelsRecord {
	/** Firmware-Version, auf die sich die Bestätigungen beziehen */
	version: string;
	/** Liste der verifiziert bestätigten Kanäle */
	channels: NotificationChannel[];
}

/** Ergebnis beim Parsen des gespeicherten Kanaltrackers (trennt leer vs. beschädigt). */
interface ParsedChannelTracker {
	/** Zustand des gespeicherten Tracker-States (`empty`, `valid` oder `corrupted`) */
	status: 'empty' | 'valid' | 'corrupted';
	/** Geparster Datensatz bei `status === 'valid'`, sonst null */
	record: NotifiedChannelsRecord | null;
}

/** Merker je Adapter-Instanz für bereits angelegte interne Update-Tracker-Objekte */
const ensuredUpdateStorage = new WeakSet<LuxtronikAdapter>();
/** Laufender Single-Flight-Promise je Adapter-Instanz (bündelt parallele manuelle/Cron-Prüfungen) */
const activeCheckByAdapter = new WeakMap<LuxtronikAdapter, Promise<FirmwareCheckReport>>();
/** Aktive AbortController laufender HTTP- und Zustellvorgänge je Instanz */
const activeAbortControllers = new WeakMap<LuxtronikAdapter, Set<AbortController>>();
/** Markiert Instanzen im Shutdown (verhindert neue HTTP-Läufe während `onUnload`) */
const shuttingDownAdapters = new WeakSet<LuxtronikAdapter>();
/** Instanzisolierter Cache des zuletzt erzeugten Prüfberichts */
const lastReportByAdapter = new WeakMap<LuxtronikAdapter, FirmwareCheckReport>();

/**
 * Erstellt ein leeres Zustellstatus-Objekt.
 *
 * @returns Initialisierter `FirmwareDeliveryStatus`.
 */
function createEmptyDeliveryStatus(): FirmwareDeliveryStatus {
	return {
		configuredChannels: [],
		confirmedChannels: [],
		pendingChannels: [],
		failedChannels: [],
		allConfirmed: true,
	};
}

/**
 * Registriert einen `AbortController` für eine laufende Update-Prüfung dieser Instanz.
 *
 * @param adapter - Laufende Adapter-Instanz.
 * @param controller - Zu verwaltender `AbortController`.
 * @returns Deregistrierungs-Funktion.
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
 * Bricht alle laufenden Firmware-Update-HTTP-Anfragen und Zustell-Wartephasen einer Instanz sofort ab
 * (wichtig für sauberen Adapter-Shutdown in `onUnload`).
 *
 * @param adapter - Beendete Adapter-Instanz.
 */
export function abortActiveUpdateChecks(adapter: LuxtronikAdapter): void {
	shuttingDownAdapters.add(adapter);
	const controllers = activeAbortControllers.get(adapter);
	if (!controllers || controllers.size === 0) {
		return;
	}
	for (const controller of controllers) {
		try {
			controller.abort(new Error('Firmware update check aborted due to adapter shutdown.'));
		} catch {
			// Controller bereits abgebrochen
		}
	}
	controllers.clear();
	writeLog('[Update] Aborted active firmware update check(s) due to shutdown.', 'debug', adapter);
}

/**
 * Hebt eine vorherige Shutdown-Sperre beim Adapterstart auf.
 *
 * @param adapter - Startende Adapter-Instanz.
 */
export function resetUpdateShutdownState(adapter: LuxtronikAdapter): void {
	shuttingDownAdapters.delete(adapter);
}

/**
 * Liefert eine Kopie des zuletzt aufgezeichneten Firmware-Prüfberichts einer Adapter-Instanz.
 *
 * @param adapter - Laufende Adapter-Instanz.
 * @returns Letzter `FirmwareCheckReport` oder null.
 */
export function getLastFirmwareCheckReport(adapter: LuxtronikAdapter): FirmwareCheckReport | null {
	const report = lastReportByAdapter.get(adapter);
	if (!report) {
		return null;
	}
	return {
		...report,
		delivery: {
			configuredChannels: [...report.delivery.configuredChannels],
			confirmedChannels: [...report.delivery.confirmedChannels],
			pendingChannels: [...report.delivery.pendingChannels],
			failedChannels: report.delivery.failedChannels.map(f => ({ ...f })),
			allConfirmed: report.delivery.allConfirmed,
		},
	};
}

/**
 * Speichert den Prüfbericht im Instanz-Cache und publiziert ihn best-effort für Diagnosekarten.
 *
 * @param adapter - Laufende Adapter-Instanz.
 * @param report - Erzeugter Prüfbericht.
 * @param skipStateWrite - Wenn true (z. B. Shutdown-Abbruch), wird kein DB-Write durchgeführt.
 */
async function publishFirmwareCheckReport(
	adapter: LuxtronikAdapter,
	report: FirmwareCheckReport,
	skipStateWrite = false,
): Promise<void> {
	lastReportByAdapter.set(adapter, report);

	if (skipStateWrite || shuttingDownAdapters.has(adapter) || typeof adapter.setStateAsync !== 'function') {
		return;
	}

	try {
		if (typeof adapter.setObjectNotExistsAsync === 'function') {
			await adapter.setObjectNotExistsAsync(UPDATE_STATUS_STATE_ID, {
				type: 'state',
				common: {
					name: { en: 'Firmware update check status (JSON)', de: 'Firmware-Update-Prüfstatus (JSON)' },
					type: 'string',
					role: 'json',
					read: true,
					write: false,
				},
				native: {},
			});
		}
		await adapter.setStateAsync(UPDATE_STATUS_STATE_ID, {
			val: JSON.stringify(report),
			ack: true,
		});
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`[Update] Could not publish firmware check diagnostics state: ${msg}`, 'debug', adapter);
	}
}

/**
 * Stellt sicher, dass die internen States für zuletzt bestätigte Firmware-Benachrichtigungen existieren.
 *
 * @param adapter - Die aktuelle Instanz des ioBroker-Adapters.
 */
async function ensureNotifiedVersionState(adapter: LuxtronikAdapter): Promise<void> {
	if (ensuredUpdateStorage.has(adapter)) {
		return;
	}
	await adapter.setObjectNotExistsAsync('hidden', {
		type: 'folder',
		common: { name: 'Hidden System Data' },
		native: {},
	});
	await adapter.setObjectNotExistsAsync('hidden.update_manager', {
		type: 'folder',
		common: { name: 'Firmware Update Manager State' },
		native: {},
	});
	await adapter.setObjectNotExistsAsync(LAST_NOTIFIED_VERSION_ID, {
		type: 'state',
		common: {
			name: 'Last fully notified firmware version',
			type: 'string',
			role: 'text',
			read: true,
			write: false,
		},
		native: {},
	});
	await adapter.setObjectNotExistsAsync(LAST_NOTIFIED_CHANNELS_ID, {
		type: 'state',
		common: {
			name: 'Confirmed notification channels per firmware version',
			type: 'string',
			role: 'json',
			read: true,
			write: false,
		},
		native: {},
	});
	ensuredUpdateStorage.add(adapter);
}

/**
 * Parst den gespeicherten kanalbezogenen Bestätigungsstatus sicher aus JSON
 * und unterscheidet ausdrücklich zwischen fehlendem (`empty`), gültigem (`valid`) und beschädigtem (`corrupted`) Tracker.
 *
 * @param rawVal - Der gespeicherte State-Wert.
 * @returns Strukturiertes Parser-Ergebnis.
 */
function parseNotifiedChannelsRecord(rawVal: unknown): ParsedChannelTracker {
	if (rawVal === null || rawVal === undefined) {
		return { status: 'empty', record: null };
	}
	if (typeof rawVal !== 'string') {
		return { status: 'corrupted', record: null };
	}
	const trimmed = rawVal.trim();
	if (trimmed === '') {
		return { status: 'empty', record: null };
	}
	try {
		const parsed: unknown = JSON.parse(trimmed);
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
			return { status: 'corrupted', record: null };
		}
		const rec = parsed as Record<string, unknown>;
		if (typeof rec.version !== 'string' || rec.version.trim() === '' || !Array.isArray(rec.channels)) {
			return { status: 'corrupted', record: null };
		}
		const validChannels = rec.channels.filter(
			(ch): ch is NotificationChannel => ch === 'notification_center' || ch === 'telegram',
		);
		return {
			status: 'valid',
			record: {
				version: rec.version.trim(),
				channels: [...new Set(validChannels)],
			},
		};
	} catch {
		return { status: 'corrupted', record: null };
	}
}

/**
 * Ermittelt die Download-ID für das Portal anhand der aktuellen Firmware.
 *
 * @param installedVersion - Die aktuell auf der Wärmepumpe installierte Firmware-Version (z. B. `"V2.88.1"`).
 * @returns Die ID für das Download-Portal oder null, falls das Format unbekannt ist.
 */
function getFirmwareDownloadId(installedVersion: string): number | null {
	if (!installedVersion) {
		return null;
	}
	if (installedVersion.startsWith('V1.')) {
		return 0;
	}
	if (installedVersion.startsWith('V2.')) {
		return 1;
	}
	if (installedVersion.startsWith('V3.')) {
		return 2;
	}
	if (installedVersion.startsWith('V4.')) {
		return 3;
	}
	if (installedVersion.startsWith('F1.')) {
		return 4;
	}
	if (installedVersion.startsWith('WWB1.')) {
		return 5;
	}
	if (installedVersion.startsWith('smo')) {
		return 6;
	}
	return null;
}

/**
 * Vergleicht zwei Versions-Strings (z. B. `"V2.88.1"` und `"V2.88.2"`).
 *
 * @param availableVersion - Die verfügbare Version aus dem Download-Portal.
 * @param currentVersion - Die aktuell installierte Version der Wärmepumpe.
 * @returns True, wenn `availableVersion` neuer ist als `currentVersion`.
 */
function isVersionNewer(availableVersion: string, currentVersion: string): boolean {
	const parseParts = (v: string): number[] =>
		(v.match(/\d+(?:\.\d+)*/)?.[0] ?? '').split('.').filter(Boolean).map(Number);

	const v1Parts = parseParts(availableVersion);
	const v2Parts = parseParts(currentVersion);

	if (v1Parts.length === 0 || v2Parts.length === 0) {
		return false;
	}

	for (let i = 0; i < Math.max(v1Parts.length, v2Parts.length); i++) {
		const part1 = Number.isFinite(v1Parts[i]) ? v1Parts[i] : 0;
		const part2 = Number.isFinite(v2Parts[i]) ? v2Parts[i] : 0;
		if (part1 > part2) {
			return true;
		}
		if (part1 < part2) {
			return false;
		}
	}
	return false;
}

/**
 * Extrahiert Dateinamen und Firmware-Versionskennung fehlertolerant aus dem `Content-Disposition`-Header
 * (unterstützt sowohl klassisches `filename="..."` als auch RFC-5987 `filename*=UTF-8''...` und ungewöhnliche Dateinamen).
 *
 * @param rawDisposition - Roher `content-disposition`-Header aus der HTTP-Antwort.
 * @returns Extrahierter Dateiname und bereinigte Versionskennung (oder jeweils null).
 */
function extractFilenameAndVersion(rawDisposition: string | string[] | undefined): {
	filename: string | null;
	availableVersion: string | null;
} {
	const header = Array.isArray(rawDisposition) ? rawDisposition.join('; ') : rawDisposition || '';
	if (!header) {
		return { filename: null, availableVersion: null };
	}

	let filename: string | null = null;

	// 1. Bevorzugt RFC 5987 filename*=UTF-8''...
	const extMatch = header.match(/filename\*\s*=\s*(?:UTF-8''|utf-8'')?"?([^";\r\n]+)"?/i);
	if (extMatch && extMatch[1]) {
		const rawExt = extMatch[1].replace(/"/g, '').trim();
		try {
			filename = decodeURIComponent(rawExt);
		} catch {
			filename = rawExt;
		}
	}

	// 2. Fallback auf klassisches filename="..."
	if (!filename) {
		const stdMatch = header.match(/filename\s*=\s*"?([^";\r\n]+)"?/i);
		if (stdMatch && stdMatch[1]) {
			filename = stdMatch[1].replace(/"/g, '').trim();
		}
	}

	if (!filename) {
		return { filename: null, availableVersion: null };
	}

	// Dateinamen-Präfixe/Pfadanteile entfernen
	const baseName = filename.split(/[\\/]/).pop() ?? filename;
	const versionMatch = baseName.match(/(?:[BVF]|WWB|smo)\d+\.\d+(?:\.\d+)?(?:-\d+)?/i);
	const availableVersion = versionMatch ? versionMatch[0].split('-')[0] : null;

	return {
		filename: baseName,
		availableVersion,
	};
}

/**
 * Ruft eine URL per HTTPS GET mit aktiver TLS-Zertifikatsprüfung, HTTP-Statusprüfung,
 * maximaler Body-Größe, Shutdown-Abbruchsignal und sauberer Response-Fehlerbehandlung ab.
 *
 * @param url - Die aufzurufende URL.
 * @param abortAfterHeaders - Ob die Verbindung nach Empfang der Header direkt abgebrochen werden soll.
 * @param timeoutMs - Timeout für die Anfrage in Millisekunden.
 * @param signal - Optionales `AbortSignal` zum sofortigen Abbruch bei Shutdown.
 * @returns Ein Promise mit den Headern und dem Body der Antwort.
 */
function fetchUrl(
	url: string,
	abortAfterHeaders = false,
	timeoutMs = 120000,
	signal?: AbortSignal,
): Promise<{ headers: Record<string, string | string[] | undefined>; data: string }> {
	if (signal?.aborted) {
		return Promise.reject(new Error('HTTP request aborted before start.'));
	}

	return new Promise((resolve, reject) => {
		const safeTimeoutMs = Number.isFinite(timeoutMs)
			? Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.round(timeoutMs)))
			: 120000;

		const options: https.RequestOptions = {
			method: 'GET',
			rejectUnauthorized: true,
			timeout: safeTimeoutMs,
			headers: {
				'User-Agent': 'ioBroker.luxtronik2-controller',
				Accept: '*/*',
			},
		};

		let settled = false;
		let intentionalAbort = false;
		let activeResponse: IncomingMessage | null = null;
		let onSignalAbort: (() => void) | null = null;

		const cleanupSignal = (): void => {
			if (signal && onSignalAbort) {
				signal.removeEventListener('abort', onSignalAbort);
				onSignalAbort = null;
			}
		};

		const finishResolve = (headers: Record<string, string | string[] | undefined>, data: string): void => {
			if (settled) {
				return;
			}
			settled = true;
			cleanupSignal();
			resolve({ headers, data });
		};

		const finishReject = (err: Error): void => {
			if (settled) {
				return;
			}
			settled = true;
			cleanupSignal();
			reject(err);
		};

		const req = https.request(url, options, res => {
			activeResponse = res;
			const statusCode = res.statusCode ?? 0;

			if (statusCode < 200 || statusCode >= 300) {
				res.resume();
				intentionalAbort = true;
				req.destroy();
				finishReject(new Error(`HTTP request failed with status ${statusCode} for ${url}`));
				return;
			}

			if (abortAfterHeaders) {
				intentionalAbort = true;
				finishResolve(res.headers, '');
				res.destroy();
				req.destroy();
				return;
			}

			const chunks: Buffer[] = [];
			let totalBytes = 0;
			let completed = false;

			res.on('data', (chunk: Buffer | string) => {
				if (signal?.aborted) {
					return;
				}
				const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8');
				totalBytes += buf.length;
				if (totalBytes > MAX_RESPONSE_BODY_BYTES) {
					intentionalAbort = true;
					res.destroy();
					req.destroy();
					finishReject(
						new Error(`Response body exceeded maximum limit of ${MAX_RESPONSE_BODY_BYTES} bytes.`),
					);
					return;
				}
				chunks.push(buf);
			});

			res.on('end', () => {
				completed = true;
				const body = Buffer.concat(chunks, totalBytes).toString('utf8');
				finishResolve(res.headers, body);
			});

			res.on('aborted', () => {
				if (!completed && !intentionalAbort) {
					finishReject(new Error('HTTP response was aborted before completion.'));
				}
			});

			res.on('error', err => {
				if (!intentionalAbort) {
					finishReject(err instanceof Error ? err : new Error(String(err)));
				}
			});

			res.on('close', () => {
				if (!completed && !intentionalAbort) {
					finishReject(new Error('HTTP response closed prematurely before end of body.'));
				}
			});
		});

		onSignalAbort = (): void => {
			intentionalAbort = true;
			const abortErr = new Error('HTTP request aborted due to adapter shutdown.');
			if (activeResponse) {
				activeResponse.destroy();
			}
			req.destroy(abortErr);
			finishReject(abortErr);
		};

		if (signal) {
			signal.addEventListener('abort', onSignalAbort, { once: true });
		}

		req.on('error', err => {
			if (!intentionalAbort) {
				finishReject(err instanceof Error ? err : new Error(String(err)));
			}
		});

		req.on('timeout', () => {
			intentionalAbort = true;
			const timeoutErr = new Error(`HTTP request timed out after ${safeTimeoutMs} ms.`);
			req.destroy(timeoutErr);
			finishReject(timeoutErr);
		});

		req.end();
	});
}

/**
 * Sendet eine Firmware-Benachrichtigung auf einem einzelnen Kanal mit eigener Zeitfrist
 * (`adapter.setTimeout` inkl. `AbortSignal.timeout()`-Fallback) und Shutdown-Abbruch,
 * sodass ein dauerhaft hängender Kanal niemals andere Kanäle blockiert oder fälschlich bestätigt wird.
 *
 * @param adapter - Laufende Adapter-Instanz.
 * @param channel - Einzelner Zielkanal (`'notification_center'` oder `'telegram'`).
 * @param message - Zu sendende Nachricht.
 * @param timeoutMs - Maximale Wartezeit für diesen Kanal in Millisekunden.
 * @param signal - Shutdown-Abbruchsignal.
 * @returns Zustellergebnis dieses einzelnen Kanals.
 */
async function dispatchSingleChannelWithDeadline(
	adapter: LuxtronikAdapter,
	channel: NotificationChannel,
	message: string,
	timeoutMs: number,
	signal: AbortSignal,
): Promise<Pick<NotificationDispatchResult, 'confirmed' | 'unconfirmed' | 'failed'>> {
	if (signal.aborted) {
		return {
			confirmed: [],
			unconfirmed: [
				{ channel, label: channel, status: 'accepted_unconfirmed', error: 'Aborted due to shutdown' },
			],
			failed: [],
		};
	}

	const abortSignalWithTimeout = AbortSignal as typeof AbortSignal & {
		timeout?: (milliseconds: number) => AbortSignal;
	};

	return await new Promise<Pick<NotificationDispatchResult, 'confirmed' | 'unconfirmed' | 'failed'>>(resolve => {
		let settled = false;
		let timer: ioBroker.Timeout | undefined;
		let fallbackTimeoutSignal: AbortSignal | null = null;
		let onFallbackTimeout: (() => void) | null = null;
		let onAbort: (() => void) | null = null;

		const finish = (result: Pick<NotificationDispatchResult, 'confirmed' | 'unconfirmed' | 'failed'>): void => {
			if (settled) {
				return;
			}
			settled = true;
			if (timer !== undefined && typeof adapter.clearTimeout === 'function') {
				try {
					adapter.clearTimeout(timer);
				} catch {
					// Adapter im Shutdown
				}
				timer = undefined;
			}
			if (fallbackTimeoutSignal !== null && onFallbackTimeout !== null) {
				fallbackTimeoutSignal.removeEventListener('abort', onFallbackTimeout);
				fallbackTimeoutSignal = null;
				onFallbackTimeout = null;
			}
			if (onAbort !== null) {
				signal.removeEventListener('abort', onAbort);
				onAbort = null;
			}
			resolve(result);
		};

		const onTimeout = (): void => {
			finish({
				confirmed: [],
				unconfirmed: [
					{
						channel,
						label: channel,
						status: 'accepted_unconfirmed',
						error: `Channel dispatch timed out after ${timeoutMs} ms`,
					},
				],
				failed: [],
			});
		};

		onAbort = (): void => {
			finish({
				confirmed: [],
				unconfirmed: [
					{ channel, label: channel, status: 'accepted_unconfirmed', error: 'Aborted due to shutdown' },
				],
				failed: [],
			});
		};

		signal.addEventListener('abort', onAbort, { once: true });

		if (typeof adapter.setTimeout === 'function') {
			timer = adapter.setTimeout(onTimeout, timeoutMs);
		}
		if (timer === undefined && typeof abortSignalWithTimeout.timeout === 'function') {
			fallbackTimeoutSignal = abortSignalWithTimeout.timeout(timeoutMs);
			onFallbackTimeout = onTimeout;
			fallbackTimeoutSignal.addEventListener('abort', onFallbackTimeout, { once: true });
		}

		Promise.resolve(sendUpdateNotification(adapter, message, [channel])).then(
			res => finish(res),
			(err: unknown) => {
				const msg = err instanceof Error ? err.message : String(err);
				finish({
					confirmed: [],
					unconfirmed: [],
					failed: [{ channel, label: channel, status: 'failed', error: msg }],
				});
			},
		);
	});
}

/**
 * Dekodiert einen numerischen Unicode-Codepoint sicher (verhindert `RangeError` bei ungültigen Werten).
 *
 * @param cp - Der numerische Codepoint.
 * @param fallback - Ursprünglicher Match-String bei ungültigem Codepoint.
 * @returns Dekodiertes Zeichen oder Fallback.
 */
function safeFromCodePoint(cp: number, fallback: string): string {
	return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : fallback;
}

/**
 * Wandelt HTML-Formatierungen aus dem Luxtronik-Firmware-Changelog in sauberen Mehrzeilen-Klartext um.
 *
 * @param raw - Roher Changelog-String (ggf. mit HTML-Tags und Entities).
 * @returns Bereinigter Klartext ohne HTML-Tags.
 */
function sanitizeChangelogText(raw: string): string {
	if (!raw) {
		return '';
	}

	const namedEntities: Record<string, string> = {
		'&nbsp;': ' ',
		'&amp;': '&',
		'&lt;': '<',
		'&gt;': '>',
		'&quot;': '"',
		'&#39;': "'",
		'&apos;': "'",
		'&auml;': 'ä',
		'&ouml;': 'ö',
		'&uuml;': 'ü',
		'&Auml;': 'Ä',
		'&Ouml;': 'Ö',
		'&Uuml;': 'Ü',
		'&szlig;': 'ß',
	};

	let text = raw
		.replace(/\r\n?/g, '\n')
		.replace(/<br\s*\/?>/gi, '\n')
		.replace(/<\/(p|div|h[1-6]|tr)>/gi, '\n')
		.replace(/<li[^>]*>/gi, '- ')
		.replace(/<\/li>/gi, '\n');

	let previous: string;
	do {
		previous = text;
		text = text.replace(/<[^>]*>/g, '');
	} while (text !== previous);

	return text
		.replace(/&#(\d+);/g, (match, dec: string) => safeFromCodePoint(Number(dec), match))
		.replace(/&#x([0-9a-f]+);/gi, (match, hex: string) => safeFromCodePoint(parseInt(hex, 16), match))
		.replace(/&[a-z0-9#]+;/gi, match => namedEntities[match] ?? namedEntities[match.toLowerCase()] ?? match)
		.split('\n')
		.map(line => line.trimEnd())
		.join('\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
}

/**
 * Führt einen einzelnen instanzgebundenen Firmware-Update-Prüflauf mit Shutdown-Schutz,
 * kanalbezogener Fristabsicherung und Diagnose-Publikation aus.
 *
 * @param adapter - Die aktuelle Instanz des ioBroker-Adapters.
 * @param manualTrigger - Wenn true, wurde die Prüfung manuell angestoßen.
 * @returns Strukturierter Diagnosebericht des Prüflaufs.
 */
async function executeFirmwareUpdateCheck(
	adapter: LuxtronikAdapter,
	manualTrigger: boolean,
): Promise<FirmwareCheckReport> {
	const config = adapter.config as unknown as Record<string, unknown>;
	const parsedTimeoutSec = config.update_check_timeout ? Number(config.update_check_timeout) : 120;
	const timeoutMs = Number.isFinite(parsedTimeoutSec) ? parsedTimeoutSec * 1000 : 120000;

	const rawDispatchTimeoutSec = config.update_dispatch_timeout_sec ? Number(config.update_dispatch_timeout_sec) : 15;
	const dispatchTimeoutMs =
		Number.isFinite(rawDispatchTimeoutSec) && rawDispatchTimeoutSec > 0
			? Math.min(60_000, Math.max(2_000, Math.round(rawDispatchTimeoutSec * 1000)))
			: DEFAULT_CHANNEL_DISPATCH_TIMEOUT_MS;

	const shutdownController = new AbortController();
	const untrackController = trackAbortController(adapter, shutdownController);

	let installedVersion: string | null = null;
	let availableVersion: string | null = null;
	let downloadId: number | null = null;
	let filename: string | null = null;
	let changelogLoaded = false;
	const delivery = createEmptyDeliveryStatus();

	try {
		if (shuttingDownAdapters.has(adapter)) {
			const abortReport: FirmwareCheckReport = {
				checkedAt: Date.now(),
				status: 'aborted',
				manualTrigger,
				installedVersion,
				availableVersion,
				updateAvailable: false,
				downloadId,
				filename,
				changelogLoaded,
				delivery,
				lastError: 'Aborted due to adapter shutdown.',
			};
			await publishFirmwareCheckReport(adapter, abortReport, true);
			return abortReport;
		}

		const firmwareState = await adapter.getStateAsync(getDpPath('firmware'));
		installedVersion =
			firmwareState && typeof firmwareState.val === 'string' && firmwareState.val.trim() !== ''
				? firmwareState.val.trim()
				: null;

		if (!installedVersion) {
			const msg = 'Aktuelle Firmware-Version ist noch nicht bekannt.';
			writeLog(`Update-Prüfung abgebrochen: ${msg}`, 'debug', adapter);
			const report: FirmwareCheckReport = {
				checkedAt: Date.now(),
				status: 'error',
				manualTrigger,
				installedVersion: null,
				availableVersion: null,
				updateAvailable: false,
				downloadId: null,
				filename: null,
				changelogLoaded: false,
				delivery,
				lastError: msg,
			};
			await publishFirmwareCheckReport(adapter, report);
			return report;
		}

		downloadId = getFirmwareDownloadId(installedVersion);
		if (downloadId === null) {
			const msg = `Unbekannter Firmware-Typ (${installedVersion}).`;
			writeLog(`Update-Prüfung abgebrochen: ${msg}`, 'debug', adapter);
			const report: FirmwareCheckReport = {
				checkedAt: Date.now(),
				status: 'error',
				manualTrigger,
				installedVersion,
				availableVersion: null,
				updateAvailable: false,
				downloadId: null,
				filename: null,
				changelogLoaded: false,
				delivery,
				lastError: msg,
			};
			await publishFirmwareCheckReport(adapter, report);
			return report;
		}

		// 1. Dateinamen aus den Headern der Download-URL abfragen
		const response = await fetchUrl(
			`${DOWNLOAD_PORTAL_URL}${downloadId}`,
			true,
			timeoutMs,
			shutdownController.signal,
		);
		const extracted = extractFilenameAndVersion(response.headers['content-disposition']);
		filename = extracted.filename;
		availableVersion = extracted.availableVersion;

		if (!filename || !availableVersion) {
			const msg = !filename
				? 'Konnte keinen Dateinamen im Download-Portal finden.'
				: `Konnte keine gültige Versionsnummer aus Dateiname '${filename}' extrahieren.`;
			writeLog(`Update-Prüfung: ${msg}`, 'debug', adapter);
			const report: FirmwareCheckReport = {
				checkedAt: Date.now(),
				status: 'error',
				manualTrigger,
				installedVersion,
				availableVersion: null,
				updateAvailable: false,
				downloadId,
				filename,
				changelogLoaded: false,
				delivery,
				lastError: msg,
			};
			await publishFirmwareCheckReport(adapter, report);
			return report;
		}

		if (shuttingDownAdapters.has(adapter) || shutdownController.signal.aborted) {
			const abortReport: FirmwareCheckReport = {
				checkedAt: Date.now(),
				status: 'aborted',
				manualTrigger,
				installedVersion,
				availableVersion,
				updateAvailable: false,
				downloadId,
				filename,
				changelogLoaded,
				delivery,
				lastError: 'Aborted due to adapter shutdown.',
			};
			await publishFirmwareCheckReport(adapter, abortReport, true);
			return abortReport;
		}

		const availableDp = getDpPath('firmware_available');
		const updateStateDp = getDpPath('firmware_update_available');
		const changelogDp = getDpPath('firmware_changelog');

		await ensureNotifiedVersionState(adapter);
		const [oldAvailableState, oldUpdateState, lastNotifiedState, lastChannelsState] = await Promise.all([
			adapter.getStateAsync(availableDp),
			adapter.getStateAsync(updateStateDp),
			adapter.getStateAsync(LAST_NOTIFIED_VERSION_ID),
			adapter.getStateAsync(LAST_NOTIFIED_CHANNELS_ID),
		]);

		const oldAvailableVersion =
			oldAvailableState && typeof oldAvailableState.val === 'string' ? oldAvailableState.val.trim() : '';
		const lastNotifiedVersion =
			lastNotifiedState && typeof lastNotifiedState.val === 'string' ? lastNotifiedState.val.trim() : '';
		const parsedTracker = parseNotifiedChannelsRecord(lastChannelsState?.val);
		if (parsedTracker.status === 'corrupted') {
			writeLog(
				'[Update] Persisted notification channel tracker is corrupted; treating active channels as unconfirmed until verified.',
				'warn',
				adapter,
			);
		}
		const channelRecord = parsedTracker.record;

		await adapter.setStateChangedAsync(availableDp, { val: availableVersion, ack: true });

		const isNewer = isVersionNewer(availableVersion, installedVersion);
		await adapter.setStateChangedAsync(updateStateDp, { val: isNewer, ack: true });

		if (!isNewer) {
			if (changelogDp) {
				await adapter.setStateChangedAsync(changelogDp, { val: '', ack: true });
			}
			writeLog(`Firmware ist auf dem neuesten Stand (${installedVersion}).`, 'debug', adapter);
			const upToDateReport: FirmwareCheckReport = {
				checkedAt: Date.now(),
				status: 'up_to_date',
				manualTrigger,
				installedVersion,
				availableVersion,
				updateAvailable: false,
				downloadId,
				filename,
				changelogLoaded: false,
				delivery,
				lastError: null,
			};
			await publishFirmwareCheckReport(adapter, upToDateReport);
			return upToDateReport;
		}

		// 2. Changelog abfragen (mit HTTP-Status-, Größen- und Shutdown-Schutz)
		let cleanChangelog = 'Kein Changelog verfügbar.';
		try {
			const clResponse = await fetchUrl(
				`${CHANGELOG_URL}${downloadId}`,
				false,
				timeoutMs,
				shutdownController.signal,
			);
			const sanitizedChangelog = sanitizeChangelogText(clResponse.data);
			if (sanitizedChangelog !== '') {
				cleanChangelog = sanitizedChangelog;
				changelogLoaded = true;
				if (changelogDp) {
					await adapter.setStateChangedAsync(changelogDp, {
						val: cleanChangelog,
						ack: true,
					});
				}
			}
		} catch (clErr: unknown) {
			if (shuttingDownAdapters.has(adapter) || shutdownController.signal.aborted) {
				throw clErr;
			}
			const clMsg = clErr instanceof Error ? clErr.message : String(clErr);
			writeLog(`Update-Prüfung: Changelog konnte nicht geladen werden (${clMsg}).`, 'warn', adapter);
		}

		writeLog(
			`Neues Firmware-Update verfügbar: ${availableVersion} (Aktuell: ${installedVersion})`,
			'info',
			adapter,
		);

		const configuredChannels = getConfiguredNotificationChannels(
			adapter,
			config.update_check_notification === true,
			config.update_check_telegram === true,
		);
		delivery.configuredChannels = [...configuredChannels];

		if (configuredChannels.length === 0) {
			writeLog(
				`Keine Benachrichtigungskanäle für Firmware-Updates aktiviert (${availableVersion}).`,
				'debug',
				adapter,
			);
			if (parsedTracker.status !== 'valid' || !channelRecord || channelRecord.version !== availableVersion) {
				await adapter.setState(LAST_NOTIFIED_CHANNELS_ID, {
					val: JSON.stringify({
						version: availableVersion,
						channels: [],
					} satisfies NotifiedChannelsRecord),
					ack: true,
				});
			}
			delivery.confirmedChannels =
				channelRecord && channelRecord.version === availableVersion ? [...channelRecord.channels] : [];
			delivery.allConfirmed = true;
			const noChannelReport: FirmwareCheckReport = {
				checkedAt: Date.now(),
				status: 'update_available',
				manualTrigger,
				installedVersion,
				availableVersion,
				updateAvailable: true,
				downloadId,
				filename,
				changelogLoaded,
				delivery,
				lastError: null,
			};
			await publishFirmwareCheckReport(adapter, noChannelReport);
			return noChannelReport;
		}

		// Kanalbezogen ermitteln, welche aktiven Kanäle diese Version bereits verifiziert erhalten haben.
		// Ein beschädigter Tracker (`corrupted`) fällt konservativ auf leer zurück; neue Kanäle werden nie als bestätigt angenommen.
		const confirmedChannels = new Set<NotificationChannel>();
		const hasCurrentChannelRecord =
			parsedTracker.status === 'valid' && channelRecord !== null && channelRecord.version === availableVersion;

		if (hasCurrentChannelRecord) {
			for (const ch of channelRecord.channels) {
				confirmedChannels.add(ch);
			}
		} else if (
			parsedTracker.status === 'empty' &&
			(lastNotifiedVersion === availableVersion ||
				(lastNotifiedVersion === '' &&
					oldUpdateState?.val === true &&
					oldAvailableVersion === availableVersion))
		) {
			for (const ch of configuredChannels) {
				confirmedChannels.add(ch);
			}
		}

		const pendingChannels = configuredChannels.filter(ch => !confirmedChannels.has(ch));

		if (pendingChannels.length === 0) {
			writeLog(
				`Benachrichtigung übersprungen (Version ${availableVersion} auf allen aktiven Kanälen bereits bestätigt).`,
				'debug',
				adapter,
			);
			delivery.confirmedChannels = [...confirmedChannels];
			delivery.pendingChannels = [];
			delivery.allConfirmed = true;
			const skippedReport: FirmwareCheckReport = {
				checkedAt: Date.now(),
				status: 'update_available',
				manualTrigger,
				installedVersion,
				availableVersion,
				updateAvailable: true,
				downloadId,
				filename,
				changelogLoaded,
				delivery,
				lastError: null,
			};
			await publishFirmwareCheckReport(adapter, skippedReport);
			return skippedReport;
		}

		writeLog(
			`Sende Benachrichtigungen über neues Firmware-Update (${availableVersion}) über: ${pendingChannels.join(', ')}...`,
			'info',
			adapter,
		);

		const messageText = `Achtung: Für die Wärmepumpe steht ein neues Firmware-Update bereit!\n\nAktuell: ${installedVersion}\nNeu: ${availableVersion}\n\nChangelog:\n${cleanChangelog}\n\nBitte das Update manuell über den USB-Stick installieren.`;

		// Jeder Kanal erhält eine eigene Zeitfrist, damit ein hängender Kanal den anderen nicht blockiert
		const channelResults = await Promise.all(
			pendingChannels.map(ch =>
				dispatchSingleChannelWithDeadline(
					adapter,
					ch,
					messageText,
					dispatchTimeoutMs,
					shutdownController.signal,
				),
			),
		);

		const unconfirmedItems: NotificationDispatchResult['unconfirmed'] = [];
		const failedItems: NotificationDispatchResult['failed'] = [];

		for (const res of channelResults) {
			for (const ch of res.confirmed) {
				confirmedChannels.add(ch);
			}
			unconfirmedItems.push(...res.unconfirmed);
			failedItems.push(...res.failed);
		}

		const updatedRecord: NotifiedChannelsRecord = {
			version: availableVersion,
			channels: [...confirmedChannels],
		};
		await adapter.setState(LAST_NOTIFIED_CHANNELS_ID, {
			val: JSON.stringify(updatedRecord),
			ack: true,
		});

		const remainingPending = configuredChannels.filter(ch => !confirmedChannels.has(ch));
		const allConfirmed = remainingPending.length === 0 && failedItems.length === 0 && unconfirmedItems.length === 0;

		if (allConfirmed) {
			await adapter.setState(LAST_NOTIFIED_VERSION_ID, { val: availableVersion, ack: true });
		} else {
			// Falls ein neu konfigurierter Kanal noch aussteht, Legacy-Vollbestätigung nicht stehen lassen
			if (lastNotifiedVersion === availableVersion) {
				await adapter.setState(LAST_NOTIFIED_VERSION_ID, { val: '', ack: true });
			}
			const pendingSummary = [...unconfirmedItems, ...failedItems]
				.map(item => `${item.label} (${item.status}: ${item.error})`)
				.join('; ');
			writeLog(
				`Firmware-Update-Benachrichtigung (${availableVersion}) noch nicht auf allen Kanälen bestätigt (${pendingSummary || 'unbekannt'}). Ausstehende Kanäle werden bei der nächsten Prüfung erneut versucht.`,
				'warn',
				adapter,
			);
		}

		delivery.confirmedChannels = [...confirmedChannels];
		delivery.pendingChannels = remainingPending;
		delivery.failedChannels = [...unconfirmedItems, ...failedItems].map(item => ({
			channel: item.channel,
			status: item.status,
			error: item.error,
		}));
		delivery.allConfirmed = allConfirmed;

		const finalReport: FirmwareCheckReport = {
			checkedAt: Date.now(),
			status: shuttingDownAdapters.has(adapter) ? 'aborted' : 'update_available',
			manualTrigger,
			installedVersion,
			availableVersion,
			updateAvailable: true,
			downloadId,
			filename,
			changelogLoaded,
			delivery,
			lastError:
				delivery.failedChannels.length > 0
					? delivery.failedChannels.map(f => `${f.channel}: ${f.error}`).join('; ')
					: null,
		};
		await publishFirmwareCheckReport(adapter, finalReport, shuttingDownAdapters.has(adapter));
		return finalReport;
	} catch (err: unknown) {
		const isAborted = shuttingDownAdapters.has(adapter) || shutdownController.signal.aborted;
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(
			isAborted
				? `Firmware-Update-Prüfung abgebrochen: ${msg}`
				: `Fehler bei der Firmware-Update-Prüfung: ${msg}`,
			isAborted ? 'debug' : 'error',
			adapter,
		);

		const errorReport: FirmwareCheckReport = {
			checkedAt: Date.now(),
			status: isAborted ? 'aborted' : 'error',
			manualTrigger,
			installedVersion,
			availableVersion,
			updateAvailable: false,
			downloadId,
			filename,
			changelogLoaded,
			delivery,
			lastError: msg,
		};
		await publishFirmwareCheckReport(adapter, errorReport, isAborted);
		return errorReport;
	} finally {
		untrackController();
	}
}

/**
 * Führt die Firmware-Update-Prüfung als instanzbezogenen Single-Flight durch (bündelt parallele
 * manuelle und Cron-Auslöser), speichert den Benachrichtigungsstatus kanalbezogen erst nach
 * verifizierter Zustellung und publiziert einen strukturierten Diagnosebericht.
 *
 * @param adapter - Die aktuelle Instanz des ioBroker-Adapters.
 * @param manualTrigger - Wenn true, wird die Prüfung auch bei deaktivierter automatischer Cron-Prüfung ausgeführt.
 * @returns Ein Promise mit dem strukturierten `FirmwareCheckReport`.
 */
export async function checkFirmwareUpdate(
	adapter: LuxtronikAdapter,
	manualTrigger = false,
): Promise<FirmwareCheckReport> {
	const config = adapter.config as unknown as Record<string, unknown>;

	if (!manualTrigger && config.update_check_active !== true) {
		return {
			checkedAt: Date.now(),
			status: 'skipped_disabled',
			manualTrigger,
			installedVersion: null,
			availableVersion: null,
			updateAvailable: false,
			downloadId: null,
			filename: null,
			changelogLoaded: false,
			delivery: createEmptyDeliveryStatus(),
			lastError: null,
		};
	}

	// Instanzbezogener Single-Flight: parallele manuelle/Cron-Aufrufe teilen sich denselben Lauf
	const existing = activeCheckByAdapter.get(adapter);
	if (existing) {
		writeLog('[Update] Joining already running firmware update check (single-flight).', 'debug', adapter);
		return existing;
	}

	const checkPromise = executeFirmwareUpdateCheck(adapter, manualTrigger).finally(() => {
		if (activeCheckByAdapter.get(adapter) === checkPromise) {
			activeCheckByAdapter.delete(adapter);
		}
	});
	activeCheckByAdapter.set(adapter, checkPromise);
	return checkPromise;
}
