import * as https from 'node:https';
import { writeLog } from './logger';
import { sendUpdateNotification } from './notificationManager';
import { getDpPath } from './stateMapping';
import type { LuxtronikAdapter } from './types';

const DOWNLOAD_PORTAL_URL = 'https://www.heatpump24.com/software/fetchSoftware.php?softwareID=';
const CHANGELOG_URL = 'https://www.heatpump24.com/software/fetchSoftware.php?changeLog=';

const LAST_NOTIFIED_VERSION_ID = 'hidden.update_manager.last_notified_version';
const MAX_RESPONSE_BODY_BYTES = 512 * 1024; // 512 KB Schutzgrenze für Changelogs
const MIN_TIMEOUT_MS = 5000;
const MAX_TIMEOUT_MS = 300000;

/** Merker je Adapter-Instanz für bereits angelegte interne Update-Tracker-Objekte */
const ensuredUpdateStorage = new WeakSet<LuxtronikAdapter>();

/**
 * Stellt sicher, dass der interne State für die zuletzt benachrichtigte Firmware-Version existiert.
 *
 * @param adapter Die aktuelle Instanz des ioBroker Adapters.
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
			name: 'Last notified firmware version',
			type: 'string',
			role: 'text',
			read: true,
			write: false,
		},
		native: {},
	});
	ensuredUpdateStorage.add(adapter);
}

/**
 * Ermittelt die Download-ID für das Portal anhand der aktuellen Firmware.
 *
 * @param installedVersion Die aktuell auf der Wärmepumpe installierte Firmware-Version (z. B. "V2.88.1").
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
 * Vergleicht zwei Versions-Strings (z. B. "V2.88.1" und "V2.88.2").
 *
 * @param availableVersion Die verfügbare Version aus dem Download-Portal.
 * @param currentVersion Die aktuell installierte Version der Wärmepumpe.
 * @returns True, wenn die availableVersion neuer ist als die currentVersion.
 */
function isVersionNewer(availableVersion: string, currentVersion: string): boolean {
	const parseParts = (v: string): number[] =>
		(v.match(/\d+(?:\.\d+)*/)?.[0] ?? '').split('.').filter(Boolean).map(Number);

	const v1Parts = parseParts(availableVersion);
	const v2Parts = parseParts(currentVersion);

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
 * Ruft eine URL per HTTPS GET mit aktiver TLS-Zertifikatsprüfung, HTTP-Statusprüfung,
 * maximaler Body-Größe und sauberer Response-Fehlerbehandlung ab.
 *
 * @param url Die aufzurufende URL.
 * @param abortAfterHeaders Ob die Verbindung nach Empfang der Header direkt abgebrochen werden soll.
 * @param timeoutMs Timeout für die Anfrage in Millisekunden.
 * @returns Ein Promise mit den Headern und dem Body der Antwort.
 */
function fetchUrl(
	url: string,
	abortAfterHeaders = false,
	timeoutMs = 120000,
): Promise<{ headers: Record<string, string | string[] | undefined>; data: string }> {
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

		const finishResolve = (headers: Record<string, string | string[] | undefined>, data: string): void => {
			if (settled) {
				return;
			}
			settled = true;
			resolve({ headers, data });
		};

		const finishReject = (err: Error): void => {
			if (settled) {
				return;
			}
			settled = true;
			reject(err);
		};

		const req = https.request(url, options, res => {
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
 * Dekodiert einen numerischen Unicode-Codepoint sicher (verhindert RangeError bei ungültigen Werten).
 *
 * @param cp Der numerische Codepoint.
 * @param fallback Ursprünglicher Match-String bei ungültigem Codepoint.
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

	return raw
		.replace(/\r\n?/g, '\n')
		.replace(/<br\s*\/?>/gi, '\n')
		.replace(/<\/(p|div|h[1-6]|tr)>/gi, '\n')
		.replace(/<li[^>]*>/gi, '- ')
		.replace(/<\/li>/gi, '\n')
		.replace(/<[^>]*>/g, '')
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
 * Führt die Firmware-Update-Prüfung durch.
 *
 * @param adapter Die aktuelle Instanz des ioBroker Adapters.
 * @param manualTrigger Wenn true, wird die Prüfung auch bei deaktivierter automatischer Cron-Prüfung ausgeführt.
 * @returns Ein Promise, das nach Abschluss der Prüfung aufgelöst wird.
 */
export async function checkFirmwareUpdate(adapter: LuxtronikAdapter, manualTrigger = false): Promise<void> {
	const config = adapter.config as Record<string, any>;

	if (!manualTrigger && config.update_check_active !== true) {
		return;
	}

	// Timeout aus der Konfig lesen (Standard 120 Sekunden)
	const parsedTimeoutSec = config.update_check_timeout ? Number(config.update_check_timeout) : 120;
	const timeoutMs = Number.isFinite(parsedTimeoutSec) ? parsedTimeoutSec * 1000 : 120000;

	try {
		const firmwareState = await adapter.getStateAsync(getDpPath('firmware'));
		const currentFirmware =
			firmwareState && typeof firmwareState.val === 'string' ? firmwareState.val.trim() : null;

		if (!currentFirmware) {
			writeLog('Update-Prüfung abgebrochen: Aktuelle Firmware-Version ist noch nicht bekannt.', 'debug', adapter);
			return;
		}

		const downloadId = getFirmwareDownloadId(currentFirmware);
		if (downloadId === null) {
			writeLog(`Update-Prüfung abgebrochen: Unbekannter Firmware-Typ (${currentFirmware}).`, 'debug', adapter);
			return;
		}

		// 1. Dateinamen aus den Headern der Download-URL abfragen
		const response = await fetchUrl(`${DOWNLOAD_PORTAL_URL}${downloadId}`, true, timeoutMs);
		const rawDisposition = response.headers['content-disposition'];
		const contentDisposition = Array.isArray(rawDisposition) ? rawDisposition.join('; ') : rawDisposition || '';

		const filenameMatch = contentDisposition.match(/filename\*?=(?:UTF-8'')?"?([^";\r\n]+)"?/i);
		if (!filenameMatch) {
			writeLog('Update-Prüfung: Konnte keinen Dateinamen im Download-Portal finden.', 'debug', adapter);
			return;
		}

		const filename = filenameMatch[1].replace(/"/g, '').trim();
		const versionMatch = filename.match(/(?:[BVF]|WWB|smo)\d+\.\d+(?:\.\d+)?(?:-\d+)?/i);
		const availableVersion = versionMatch ? versionMatch[0].split('-')[0] : null;

		if (!availableVersion) {
			return;
		}

		const availableDp = getDpPath('firmware_available');
		const updateStateDp = getDpPath('firmware_update_available');
		const changelogDp = getDpPath('firmware_changelog');

		await ensureNotifiedVersionState(adapter);
		const [oldAvailableState, oldUpdateState, lastNotifiedState] = await Promise.all([
			adapter.getStateAsync(availableDp),
			adapter.getStateAsync(updateStateDp),
			adapter.getStateAsync(LAST_NOTIFIED_VERSION_ID),
		]);

		const oldAvailableVersion =
			oldAvailableState && typeof oldAvailableState.val === 'string' ? oldAvailableState.val.trim() : '';
		const lastNotifiedVersion =
			lastNotifiedState && typeof lastNotifiedState.val === 'string' ? lastNotifiedState.val.trim() : '';

		await adapter.setStateChangedAsync(availableDp, { val: availableVersion, ack: true });

		const isNewer = isVersionNewer(availableVersion, currentFirmware);
		await adapter.setStateChangedAsync(updateStateDp, { val: isNewer, ack: true });

		if (isNewer) {
			// 2. Changelog abfragen (mit HTTP-Status- und Größenprüfung)
			let cleanChangelog = 'Kein Changelog verfügbar.';
			try {
				const clResponse = await fetchUrl(`${CHANGELOG_URL}${downloadId}`, false, timeoutMs);
				const sanitizedChangelog = sanitizeChangelogText(clResponse.data);
				if (sanitizedChangelog !== '') {
					cleanChangelog = sanitizedChangelog;
					if (changelogDp) {
						await adapter.setStateChangedAsync(changelogDp, {
							val: cleanChangelog,
							ack: true,
						});
					}
				}
			} catch (clErr: unknown) {
				const clMsg = clErr instanceof Error ? clErr.message : String(clErr);
				writeLog(`Update-Prüfung: Changelog konnte nicht geladen werden (${clMsg}).`, 'warn', adapter);
			}

			writeLog(
				`Neues Firmware-Update verfügbar: ${availableVersion} (Aktuell: ${currentFirmware})`,
				'info',
				adapter,
			);

			// Versionsbasierter Vergleich: neues Release (z. B. V2.90 nach V2.89) löst immer eine neue Meldung aus.
			// Migrations-Fallback verhindert doppelte Meldung beim ersten Lauf nach Update, wenn exakt dieselbe Version schon gemeldet war.
			const alreadyNotified =
				lastNotifiedVersion === availableVersion ||
				(lastNotifiedVersion === '' &&
					oldUpdateState?.val === true &&
					oldAvailableVersion === availableVersion);

			if (!alreadyNotified) {
				writeLog(
					`Sende Benachrichtigungen über neues Firmware-Update (${availableVersion})...`,
					'info',
					adapter,
				);

				await sendUpdateNotification(
					adapter,
					`Achtung: Für die Wärmepumpe steht ein neues Firmware-Update bereit!\n\nAktuell: ${currentFirmware}\nNeu: ${availableVersion}\n\nChangelog:\n${cleanChangelog}\n\nBitte das Update manuell über den USB-Stick installieren.`,
				);

				// Erst nach erfolgreichem Versand als gemeldet markieren
				await adapter.setState(LAST_NOTIFIED_VERSION_ID, { val: availableVersion, ack: true });
			} else {
				writeLog(
					`Benachrichtigung übersprungen (Version ${availableVersion} bereits gemeldet).`,
					'debug',
					adapter,
				);
			}
		} else {
			if (changelogDp) {
				await adapter.setStateChangedAsync(changelogDp, { val: '', ack: true });
			}
			writeLog(`Firmware ist auf dem neuesten Stand (${currentFirmware}).`, 'debug', adapter);
		}
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`Fehler bei der Firmware-Update-Prüfung: ${msg}`, 'error', adapter);
	}
}
