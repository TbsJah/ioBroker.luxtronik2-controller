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

type NotificationChannel = 'notification_center' | 'telegram';

interface ChannelFailure {
	channel: NotificationChannel;
	label: string;
	error: string;
}

interface NotificationDispatchResult {
	attempted: NotificationChannel[];
	succeeded: NotificationChannel[];
	succeededLabels: string[];
	failed: ChannelFailure[];
}

interface PendingAlarmDelivery {
	timestamp: number;
	message: string;
	pendingChannels: NotificationChannel[];
	attempts: number;
	isFlowOutage?: boolean;
}

interface AdapterNotificationState {
	pendingError: PendingAlarmDelivery | null;
	pendingOutage: PendingAlarmDelivery | null;
}

const MAX_DELIVERY_RETRIES = 3;

/** Ausstehende Alarm-Zustellungen je Adapter-Instanz (Compact-Mode-isoliert) */
const notificationStateByAdapter = new WeakMap<LuxtronikAdapter, AdapterNotificationState>();

// =========================================================
// HELPER FUNCTIONS
// =========================================================

/**
 * Liefert den internen Zustellstatus für eine Adapter-Instanz.
 *
 * @param adapter - The extended adapter instance.
 * @returns Per-adapter pending notification state.
 */
function getNotificationState(adapter: LuxtronikAdapter): AdapterNotificationState {
	let state = notificationStateByAdapter.get(adapter);
	if (!state) {
		state = { pendingError: null, pendingOutage: null };
		notificationStateByAdapter.set(adapter, state);
	}
	return state;
}

/**
 * Setzt ausstehende Alarm-Wiederholungen einer Adapter-Instanz zurück (z. B. für Tests oder Shutdown).
 *
 * @param adapter - The extended adapter instance.
 */
export function resetNotificationState(adapter: LuxtronikAdapter): void {
	notificationStateByAdapter.delete(adapter);
}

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
 * Ermittelt die aktuell aktivierten Alarm-Kanäle der Adapter-Konfiguration.
 *
 * @param adapter - The extended adapter instance.
 * @param allowBell - Override für Notification Center (Standard: config.notification_bell === true).
 * @param allowTelegram - Override für Telegram (Standard: config.telegram_enabled === true).
 * @returns Liste der aktiven Kanäle.
 */
function getConfiguredChannels(
	adapter: LuxtronikAdapter,
	allowBell?: boolean,
	allowTelegram?: boolean,
): NotificationChannel[] {
	const config = adapter.config;
	const channels: NotificationChannel[] = [];
	const bellEnabled = allowBell ?? config.notification_bell === true;
	const telegramInstance = getValidTelegramInstance(config.telegram_instance);
	const telegramEnabled = (allowTelegram ?? config.telegram_enabled === true) && Boolean(telegramInstance);

	if (bellEnabled) {
		channels.push('notification_center');
	}
	if (telegramEnabled) {
		channels.push('telegram');
	}
	return channels;
}

/**
 * Sends a notification message via the requested channels independently so that a failure
 * in one channel never blocks delivery to the other channel.
 *
 * @param adapter - The extended adapter instance.
 * @param message - The message text to send.
 * @param options - Optional channel filter, category, and config overrides.
 * @param options.channels - Explicit subset of channels to attempt (e.g. only previously failed channels).
 * @param options.category - Notification Center category ('lwpError' or 'lwpSystem').
 * @param options.allowBell - Override whether Notification Center is enabled.
 * @param options.allowTelegram - Override whether Telegram is enabled.
 * @returns Structured delivery result containing attempted, succeeded, and failed channels.
 */
async function dispatchNotification(
	adapter: LuxtronikAdapter,
	message: string,
	options: {
		channels?: NotificationChannel[];
		category?: 'lwpError' | 'lwpSystem';
		allowBell?: boolean;
		allowTelegram?: boolean;
	} = {},
): Promise<NotificationDispatchResult> {
	const config = adapter.config;
	const category = options.category ?? 'lwpError';
	const configured = getConfiguredChannels(adapter, options.allowBell, options.allowTelegram);
	const targetChannels = options.channels ? options.channels.filter(ch => configured.includes(ch)) : configured;

	const result: NotificationDispatchResult = {
		attempted: [],
		succeeded: [],
		succeededLabels: [],
		failed: [],
	};

	// 1. ioBroker Notification Center (isoliert in eigenem try/catch)
	if (targetChannels.includes('notification_center')) {
		result.attempted.push('notification_center');
		if (typeof adapter.registerNotification === 'function') {
			try {
				await adapter.registerNotification('luxtronik2-controller', category, message);
				writeLog('Notification sent to ioBroker notification center.', 'info', adapter);
				result.succeeded.push('notification_center');
				result.succeededLabels.push('Notification Center');
			} catch (err: unknown) {
				const msg = err instanceof Error ? err.message : String(err);
				writeLog(`Failed to send notification to ioBroker notification center: ${msg}`, 'error', adapter);
				result.failed.push({
					channel: 'notification_center',
					label: 'Notification Center',
					error: msg,
				});
			}
		} else {
			const unavailableMsg = 'ioBroker notification center unavailable';
			writeLog(`🚨 ${unavailableMsg}. Message: ${message}`, 'warn', adapter);
			result.failed.push({
				channel: 'notification_center',
				label: 'Notification Center',
				error: unavailableMsg,
			});
		}
	}

	// 2. Telegram (isoliert in eigenem try/catch — wird auch bei Notification-Center-Fehler erreicht)
	const telegramInstance = getValidTelegramInstance(config.telegram_instance);
	if (targetChannels.includes('telegram') && telegramInstance) {
		result.attempted.push('telegram');
		try {
			const sendObj: Record<string, unknown> = { text: message };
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
			result.succeeded.push('telegram');
			result.succeededLabels.push('Telegram');
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : String(err);
			writeLog(`Failed to send Telegram message to ${telegramInstance}: ${msg}`, 'error', adapter);
			result.failed.push({
				channel: 'telegram',
				label: 'Telegram',
				error: msg,
			});
		}
	}

	return result;
}

/**
 * Verarbeitet eine ausstehende Alarm-Zustellung mit begrenzten Wiederholungen.
 * Schreibt den Zeitstempel erst nach vollständiger Zustellung (oder Erreichen der Retry-Grenze) fort.
 *
 * @param adapter - The extended adapter instance.
 * @param kind - Art des Alarms ('error' oder 'outage').
 * @param pending - Die ausstehende Zustellung.
 * @param onCommit - Callback zur Fortschreibung des bestätigten Zeitstempels.
 * @returns Die verbleibende Zustellung (oder null bei Abschluss/Abbruch).
 */
async function processPendingDelivery(
	adapter: LuxtronikAdapter,
	kind: 'error' | 'outage',
	pending: PendingAlarmDelivery,
	onCommit: (timestamp: number, deliveredAny: boolean) => void,
): Promise<PendingAlarmDelivery | null> {
	if (pending.pendingChannels.length === 0) {
		onCommit(pending.timestamp, false);
		return null;
	}

	const dispatchResult = await dispatchNotification(adapter, pending.message, {
		channels: pending.pendingChannels,
		category: 'lwpError',
	});

	// Falls zwischenzeitlich alle Kanäle deaktiviert wurden, nicht endlos offen lassen
	if (dispatchResult.attempted.length === 0) {
		onCommit(pending.timestamp, false);
		return null;
	}

	const nextAttempts = pending.attempts + 1;
	const remainingFailedChannels = dispatchResult.failed.map(f => f.channel);

	if (remainingFailedChannels.length === 0) {
		onCommit(pending.timestamp, dispatchResult.succeeded.length > 0);
		return null;
	}

	if (nextAttempts >= MAX_DELIVERY_RETRIES) {
		const failedNames = dispatchResult.failed.map(f => `${f.label}: ${f.error}`).join('; ');
		writeLog(
			`[Notification] ${kind} alarm delivery failed after ${MAX_DELIVERY_RETRIES} attempt(s) (${failedNames}). Giving up retries for timestamp ${pending.timestamp}.`,
			'error',
			adapter,
		);
		onCommit(pending.timestamp, dispatchResult.succeeded.length > 0);
		return null;
	}

	const failedNames = dispatchResult.failed.map(f => f.label).join(', ');
	writeLog(
		`[Notification] ${kind} alarm delivery incomplete (${failedNames} failed, attempt ${nextAttempts}/${MAX_DELIVERY_RETRIES}). Will retry failed channel(s) on next check.`,
		'warn',
		adapter,
	);

	return {
		...pending,
		pendingChannels: remainingFailedChannels,
		attempts: nextAttempts,
	};
}

// =========================================================
// MAIN EXPORTS
// =========================================================

/**
 * Backwards-compatible wrapper to send notifications via configured channels.
 *
 * @param adapter - The extended adapter instance.
 * @param message - The message text to send.
 */
export function sendTelegramNotification(adapter: LuxtronikAdapter, message: string): void {
	void dispatchNotification(adapter, message).catch((err: unknown) => {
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
		const configured = getConfiguredChannels(adapter);

		if (configured.length === 0) {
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

		const dispatchResult = await dispatchNotification(adapter, msg);

		if (obj.callback) {
			if (dispatchResult.succeededLabels.length > 0 && dispatchResult.failed.length === 0) {
				adapter.sendTo(
					obj.from,
					obj.command,
					{ result: `Successfully triggered: ${dispatchResult.succeededLabels.join(' & ')}` },
					obj.callback,
				);
			} else if (dispatchResult.succeededLabels.length > 0) {
				const failedSummary = dispatchResult.failed.map(f => `${f.label} (${f.error})`).join(', ');
				adapter.sendTo(
					obj.from,
					obj.command,
					{
						result: `Partially triggered: ${dispatchResult.succeededLabels.join(' & ')} — Failed: ${failedSummary}`,
					},
					obj.callback,
				);
			} else {
				const failedSummary = dispatchResult.failed.map(f => `${f.label}: ${f.error}`).join('; ');
				adapter.sendTo(
					obj.from,
					obj.command,
					{ error: `Failed to trigger notification: ${failedSummary || 'No active channel succeeded'}` },
					obj.callback,
				);
			}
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
 * triggers an alarm for new genuine heat pump errors, and retries failed deliveries
 * up to MAX_DELIVERY_RETRIES times without losing events.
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
	const state = getNotificationState(adapter);

	if (newFehlerVal) {
		const newList = safeParse<ErrorHistoryEntry[]>(newFehlerVal);
		if (newList && newList.length > 0) {
			const newestError = newList[0];
			const currentErrorTimestamp = newestError.timestamp;
			const currentErrorCode = newestError.code;

			if (currentErrorTimestamp !== undefined && currentErrorCode !== 0) {
				// Initialisierung beim Start (auch bei unverändertem State)
				if (adapter.lastKnownErrorTimestamp === undefined || adapter.lastKnownErrorTimestamp === null) {
					adapter.lastKnownErrorTimestamp = currentErrorTimestamp;
					writeLog(
						'Error monitoring initialized. Last known error timestamp set silently.',
						'debug',
						adapter,
					);
					return;
				}

				const isNewerThanKnown = currentErrorTimestamp > adapter.lastKnownErrorTimestamp;
				const isNewerThanPending = !state.pendingError || currentErrorTimestamp > state.pendingError.timestamp;

				if (isNewerThanKnown && isNewerThanPending && (newFehlerVal !== oldFehlerVal || !state.pendingError)) {
					const msg = `🚨 *Heat Pump Malfunction!*\nAn error was registered on the heat pump:\n\n*Code:* ${currentErrorCode}\n*Error:* ${newestError.beschreibung}\n*Date:* ${newestError.datum}`;
					state.pendingError = {
						timestamp: currentErrorTimestamp,
						message: msg,
						pendingChannels: getConfiguredChannels(adapter),
						attempts: 0,
					};
				}
			}
		}
	}

	if (!state.pendingError) {
		return;
	}

	state.pendingError = await processPendingDelivery(adapter, 'error', state.pendingError, ts => {
		adapter.lastKnownErrorTimestamp = Math.max(adapter.lastKnownErrorTimestamp ?? 0, ts);
	});
}

/**
 * Überwacht den Abschalt-Speicher gezielt auf kritische Störungen und Durchfluss-Probleme,
 * die von der Wärmepumpe registriert wurden, und holt fehlgeschlagene Zustellungen begrenzt nach.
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
	const state = getNotificationState(adapter);

	if (newOutageVal) {
		const newList = safeParse<ErrorHistoryEntry[]>(newOutageVal);
		if (newList && newList.length > 0) {
			const newestOutage = newList[0];
			const currentOutageTimestamp = newestOutage.timestamp;
			const currentOutageCode = newestOutage.code;

			if (currentOutageTimestamp !== undefined && currentOutageTimestamp > 0) {
				// Auch beim Adapter-Start initialisieren, bevor auf Gleichheit geprüft wird
				if (adapter.lastKnownOutageTimestamp === undefined || adapter.lastKnownOutageTimestamp === null) {
					adapter.lastKnownOutageTimestamp = currentOutageTimestamp;
					writeLog(
						'Outage monitoring initialized. Last known outage timestamp set silently.',
						'debug',
						adapter,
					);
					return;
				}

				const isNewerThanKnown = currentOutageTimestamp > adapter.lastKnownOutageTimestamp;
				const isNewerThanPending =
					!state.pendingOutage || currentOutageTimestamp > state.pendingOutage.timestamp;

				if (isNewerThanKnown && isNewerThanPending && (newOutageVal !== oldOutageVal || !state.pendingOutage)) {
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

					if (isFlowIssue || isMalfunction) {
						const now = Date.now();
						// 60-Minuten-Cooldown NUR für Durchfluss-Warnungen anwenden, niemals für echte Störungen
						if (
							!isMalfunction &&
							adapter.lastFlowNotificationTime &&
							now - adapter.lastFlowNotificationTime < 60 * 60 * 1000
						) {
							adapter.lastKnownOutageTimestamp = currentOutageTimestamp;
							writeLog(
								'Outage registered, but notification skipped due to 60-minute cooldown spam protection.',
								'info',
								adapter,
							);
						} else {
							const msg = isMalfunction
								? `🚨 *Alarm: Wärmepumpen-Abschaltung (Störung)!*\nDie Wärmepumpe hat sich wegen einer Störung abgeschaltet:\n\n*Grund:* ${newestOutage.beschreibung}\n*Code:* ${currentOutageCode}\n*Datum:* ${newestOutage.datum}\n\n_Hinweis: Bitte Fehlerspeicher und Wärmepumpen-Status prüfen._`
								: `⚠️ *Warnung: Durchfluss-Problem!*\nDie Wärmepumpe hat sich wegen geringem Durchfluss abgeschaltet:\n\n*Grund:* ${newestOutage.beschreibung}\n*Code:* ${currentOutageCode}\n*Datum:* ${newestOutage.datum}\n\n_Hinweis: Die Anlage versucht meist einen Neustart. Bitte Heizkreis-Druck und Stellventile prüfen._`;

							state.pendingOutage = {
								timestamp: currentOutageTimestamp,
								message: msg,
								pendingChannels: getConfiguredChannels(adapter),
								attempts: 0,
								isFlowOutage: !isMalfunction,
							};
						}
					}
				}
			}
		}
	}

	if (!state.pendingOutage) {
		return;
	}

	const isFlow = state.pendingOutage.isFlowOutage === true;
	state.pendingOutage = await processPendingDelivery(adapter, 'outage', state.pendingOutage, (ts, deliveredAny) => {
		adapter.lastKnownOutageTimestamp = Math.max(adapter.lastKnownOutageTimestamp ?? 0, ts);
		if (isFlow && deliveredAny) {
			adapter.lastFlowNotificationTime = Date.now();
		}
	});
}

/**
 * Sendet eine Benachrichtigung über ein neues Firmware-Update (Glocke und/oder Telegram)
 * mit isolierter Kanalbehandlung.
 *
 * @param adapter - Die erweiterte Adapter-Instanz.
 * @param message - Der Nachrichtentext.
 */
export async function sendUpdateNotification(adapter: LuxtronikAdapter, message: string): Promise<void> {
	const config = adapter.config as Record<string, unknown>;
	await dispatchNotification(adapter, message, {
		category: 'lwpSystem',
		allowBell: config.update_check_notification === true,
		allowTelegram: config.update_check_telegram === true,
	});
}
