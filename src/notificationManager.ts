import { writeLog } from './logger';
import { getDpPath } from './stateMapping';
import type { LuxtronikAdapter } from './types';

// =========================================================
// TYPES & INTERFACES
// =========================================================

/**
 * Structure of an entry in the error or outage history.
 */
export interface ErrorHistoryEntry {
	/** The code of the registered error or outage */
	code: number;
	/** The clear text description of the code */
	beschreibung: string;
	/** The formatted date of occurrence */
	datum: string;
	/** The raw Unix timestamp */
	timestamp?: number;
}

// =========================================================
// HELPER FUNCTIONS
// =========================================================

/**
 * Parses a JSON string in a type-safe manner and silently handles parsing errors.
 *
 * @param value - The JSON string to parse.
 * @returns The parsed object of type T, or null if parsing fails.
 */
function safeParse<T>(value: string): T | null {
	try {
		return JSON.parse(value) as T;
	} catch {
		return null;
	}
}

/**
 * Resolves a configured Telegram instance name or returns null if empty / 'none'.
 *
 * @param rawInstance - The raw telegram_instance value from adapter config.
 * @returns Trimmed instance ID or null.
 */
function getValidTelegramInstance(rawInstance: unknown): string | null {
	if (typeof rawInstance !== 'string') {
		return null;
	}
	const trimmed = rawInstance.trim();
	if (trimmed === '' || trimmed.toLowerCase() === 'none') {
		return null;
	}
	return trimmed;
}

/**
 * Sends a notification message via the configured channels (ioBroker Notification Center & Telegram).
 *
 * @param adapter - The extended adapter instance.
 * @param message - The message text to send.
 * @returns A promise resolving to an array of successful delivery channel names.
 */
async function sendNotification(adapter: LuxtronikAdapter, message: string): Promise<string[]> {
	const config = adapter.config;
	const successMessages: string[] = [];

	if (config.notification_bell === true) {
		if (typeof adapter.registerNotification === 'function') {
			await adapter.registerNotification('luxtronik2-controller', 'lwpError', message);
			writeLog('Notification sent to ioBroker notification center.', 'info', adapter);
			successMessages.push('Notification Center');
		} else {
			writeLog(`🚨 ioBroker notification center unavailable. Message: ${message}`, 'warn', adapter);
		}
	}

	const telegramInstance = getValidTelegramInstance(config.telegram_instance);
	if (config.telegram_enabled === true && telegramInstance) {
		const sendObj: Record<string, any> = { text: message };
		const receiver = config.telegram_receiver?.trim();

		if (receiver) {
			if (/^-?\d+$/.test(receiver)) {
				sendObj.chatId = Number(receiver);
			} else {
				sendObj.user = receiver;
			}
		}

		adapter.sendTo(telegramInstance, 'send', sendObj);
		writeLog(`Telegram message sent to ${telegramInstance}`, 'info', adapter);
		successMessages.push('Telegram');
	}

	return successMessages;
}

// =========================================================
// MAIN EXPORTS
// =========================================================

/**
 * Backwards-compatible wrapper to send Telegram notifications explicitly.
 * Forwards the request to the universal notification function.
 *
 * @param adapter - The extended adapter instance.
 * @param message - The message text to send.
 */
export function sendTelegramNotification(adapter: LuxtronikAdapter, message: string): void {
	void sendNotification(adapter, message).catch((err: unknown) => {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`Failed to dispatch notification: ${msg}`, 'error', adapter);
	});
}

/**
 * Handles the 'testTelegram' message from the ioBroker Admin UI.
 *
 * @param adapter - The extended adapter instance.
 * @param obj - The standardized ioBroker message structure.
 * @returns A promise resolving when the test message has been processed.
 */
export async function handleTestMessage(adapter: LuxtronikAdapter, obj: ioBroker.Message): Promise<void> {
	try {
		writeLog('Test button triggered!', 'info', adapter);
		const config = adapter.config;

		const telegramInstance = getValidTelegramInstance(config.telegram_instance);
		const isTelegramActive = config.telegram_enabled === true && Boolean(telegramInstance);
		const isIoBrokerNotifyActive = config.notification_bell === true;

		if (!isTelegramActive && !isIoBrokerNotifyActive) {
			if (obj.callback) {
				adapter.sendTo(
					obj.from,
					obj.command,
					{
						error: 'Error: Neither Telegram nor Notification Center are active! Please save settings first.',
					},
					obj.callback,
				);
			}
			return;
		}

		const errorPath = getDpPath('Fehlerspeicher');
		const lastErrorState = errorPath ? await adapter.getStateAsync(errorPath) : null;
		let msg = '';

		if (lastErrorState && typeof lastErrorState.val === 'string') {
			const errorList = safeParse<ErrorHistoryEntry[]>(lastErrorState.val);

			if (errorList && errorList.length > 0) {
				const newestError = errorList[0];
				msg = `🚨 *Test Alarm: Error Log*\n\nMost recent error:\nCode: ${newestError.code}\nError: ${newestError.beschreibung}\nDate: ${newestError.datum}\n\n`;

				if (errorList.length > 1) {
					const history = errorList
						.slice(1)
						.map(e => `Date: ${e.datum}\nCode: ${e.code}\nError: ${e.beschreibung}`)
						.join('\n\n');
					msg += `History:\n${history}`;
				}
			}
		}

		if (msg === '') {
			msg =
				'✅ *Successful Test*\n\nThis is a generated test message. Communication via Telegram and ioBroker works perfectly! (There are currently no real heat pump errors).';
		}

		const successMessages = await sendNotification(adapter, msg);

		if (obj.callback) {
			adapter.sendTo(
				obj.from,
				obj.command,
				{ result: `Successfully triggered: ${successMessages.join(' & ')}` },
				obj.callback,
			);
		}
	} catch (err: unknown) {
		const errorMessage = err instanceof Error ? err.message : String(err);
		writeLog(`Error processing test button: ${errorMessage}`, 'error', adapter);
		if (obj.callback) {
			adapter.sendTo(obj.from, obj.command, { error: `Script error: ${errorMessage}` }, obj.callback);
		}
	}
}

/**
 * Checks for changes in the error log, filters out known errors,
 * and triggers an alarm for new, genuine heat pump errors.
 *
 * @param adapter - The extended adapter instance.
 * @param oldFehlerVal - The previous state of the error memory as a JSON string.
 * @param newFehlerVal - The new state of the error memory as a JSON string.
 * @returns A promise resolving when the check finishes.
 */
export async function checkAndSendErrorNotifications(
	adapter: LuxtronikAdapter,
	oldFehlerVal: string | undefined,
	newFehlerVal: string | undefined,
): Promise<void> {
	if (!newFehlerVal) {
		return;
	}

	const newList = safeParse<ErrorHistoryEntry[]>(newFehlerVal);
	if (!newList || newList.length === 0) {
		return;
	}

	const newestError = newList[0];
	const currentErrorTimestamp = newestError.timestamp;
	const currentErrorCode = newestError.code;

	if (currentErrorTimestamp === undefined || currentErrorCode === 0) {
		return;
	}

	// FIX: Initialisierung MUSS auch dann greifen, wenn sich der State beim Start nicht geändert hat!
	if (adapter.lastKnownErrorTimestamp === undefined || adapter.lastKnownErrorTimestamp === null) {
		adapter.lastKnownErrorTimestamp = currentErrorTimestamp;
		writeLog('Error monitoring initialized. Last known error timestamp set silently.', 'debug', adapter);
		return;
	}

	if (newFehlerVal === oldFehlerVal || currentErrorTimestamp <= adapter.lastKnownErrorTimestamp) {
		return;
	}

	adapter.lastKnownErrorTimestamp = currentErrorTimestamp;

	const msg = `🚨 *Heat Pump Malfunction!*\nAn error was registered on the heat pump:\n\n*Code:* ${currentErrorCode}\n*Error:* ${newestError.beschreibung}\n*Date:* ${newestError.datum}`;

	await sendNotification(adapter, msg);
}

/**
 * Überwacht den Abschalt-Speicher gezielt auf kritische Störungen und Durchfluss-Probleme,
 * die von der Wärmepumpe registriert wurden.
 *
 * @param adapter - Die erweiterte Adapter-Instanz.
 * @param oldOutageVal - Der vorherige State der Abschaltungen (JSON).
 * @param newOutageVal - Der neue State der Abschaltungen (JSON).
 */
export async function checkAndSendOutageNotifications(
	adapter: LuxtronikAdapter,
	oldOutageVal: string | undefined,
	newOutageVal: string | undefined,
): Promise<void> {
	if (!newOutageVal) {
		return;
	}

	const newList = safeParse<ErrorHistoryEntry[]>(newOutageVal);
	if (!newList || newList.length === 0) {
		return;
	}

	const newestOutage = newList[0];
	const currentOutageTimestamp = newestOutage.timestamp;
	const currentOutageCode = newestOutage.code;

	if (currentOutageTimestamp === undefined || currentOutageTimestamp <= 0) {
		return;
	}

	// FIX: Auch beim Adapter-Start initialisieren, bevor auf Gleichheit geprüft wird
	if (adapter.lastKnownOutageTimestamp === undefined || adapter.lastKnownOutageTimestamp === null) {
		adapter.lastKnownOutageTimestamp = currentOutageTimestamp;
		writeLog('Outage monitoring initialized. Last known outage timestamp set silently.', 'debug', adapter);
		return;
	}

	if (newOutageVal === oldOutageVal || currentOutageTimestamp <= adapter.lastKnownOutageTimestamp) {
		return;
	}

	// Sprachunabhängige Code-Prüfung + Text-Fallback
	const descLower = newestOutage.beschreibung.toLowerCase();
	const isFlowIssue =
		currentOutageCode === 11 ||
		currentOutageCode === 18 ||
		descLower.includes('durchfluss') ||
		descLower.includes('flow');
	const isMalfunction =
		currentOutageCode === 0 ||
		currentOutageCode === 1 ||
		descLower.includes('störung') ||
		descLower.includes('stoerung') ||
		descLower.includes('fault');

	if (!isFlowIssue && !isMalfunction) {
		return;
	}

	// FIX: 60-Minuten-Cooldown NUR für Durchfluss-Warnungen anwenden, niemals für echte Störungen!
	const now = Date.now();
	if (!isMalfunction && adapter.lastFlowNotificationTime && now - adapter.lastFlowNotificationTime < 60 * 60 * 1000) {
		adapter.lastKnownOutageTimestamp = currentOutageTimestamp;
		writeLog(
			'Outage registered, but notification skipped due to 60-minute cooldown spam protection.',
			'info',
			adapter,
		);
		return;
	}

	adapter.lastKnownOutageTimestamp = currentOutageTimestamp;
	if (!isMalfunction) {
		adapter.lastFlowNotificationTime = now;
	}

	let msg = '';
	if (isMalfunction) {
		msg = `🚨 *Alarm: Wärmepumpen-Abschaltung (Störung)!*\nDie Wärmepumpe hat sich wegen einer Störung abgeschaltet:\n\n*Grund:* ${newestOutage.beschreibung}\n*Code:* ${currentOutageCode}\n*Datum:* ${newestOutage.datum}\n\n_Hinweis: Bitte Fehlerspeicher und Wärmepumpen-Status prüfen._`;
	} else {
		msg = `⚠️ *Warnung: Durchfluss-Problem!*\nDie Wärmepumpe hat sich wegen geringem Durchfluss abgeschaltet:\n\n*Grund:* ${newestOutage.beschreibung}\n*Code:* ${currentOutageCode}\n*Datum:* ${newestOutage.datum}\n\n_Hinweis: Die Anlage versucht meist einen Neustart. Bitte Heizkreis-Druck und Stellventile prüfen._`;
	}

	await sendNotification(adapter, msg);
}

/**
 * Sendet eine Benachrichtigung über ein neues Firmware-Update (Glocke und/oder Telegram).
 *
 * @param adapter - Die erweiterte Adapter-Instanz.
 * @param message - Der Nachrichtentext.
 */
export async function sendUpdateNotification(adapter: LuxtronikAdapter, message: string): Promise<void> {
	const config = adapter.config as Record<string, any>;

	// 1. ioBroker Notification Center (Glocke)
	if (config.update_check_notification === true) {
		if (typeof adapter.registerNotification === 'function') {
			// Neue Kategorie 'lwpSystem' statt 'lwpError' nutzen
			await adapter.registerNotification('luxtronik2-controller', 'lwpSystem', message);
			writeLog('ioBroker-Benachrichtigung (Glocke) über neues Firmware-Update erstellt.', 'info', adapter);
		} else {
			writeLog('🚨 ioBroker Notification Center (Glocke) nicht verfügbar.', 'warn', adapter);
		}
	}

	// 2. Telegram
	const telegramInstance = getValidTelegramInstance(config.telegram_instance);
	if (config.update_check_telegram === true && telegramInstance) {
		const sendObj: Record<string, any> = { text: message };
		const receiver = config.telegram_receiver?.trim();

		if (receiver) {
			if (/^-?\d+$/.test(receiver)) {
				sendObj.chatId = Number(receiver);
			} else {
				sendObj.user = receiver;
			}
		}

		adapter.sendTo(telegramInstance, 'send', sendObj);
		writeLog(`Telegram-Benachrichtigung für Update an ${telegramInstance} gesendet.`, 'info', adapter);
	}
}
