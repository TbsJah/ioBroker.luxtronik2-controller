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
type ChannelDeliveryStatus = 'confirmed' | 'accepted_unconfirmed' | 'failed';

interface ChannelFailure {
	channel: NotificationChannel;
	label: string;
	status: Exclude<ChannelDeliveryStatus, 'confirmed'>;
	error: string;
}

interface NotificationDispatchResult {
	attempted: NotificationChannel[];
	confirmed: NotificationChannel[];
	confirmedLabels: string[];
	unconfirmed: ChannelFailure[];
	failed: ChannelFailure[];
}

interface PendingAlarmDelivery {
	timestamp: number;
	message: string;
	channelStatus: Partial<Record<NotificationChannel, ChannelDeliveryStatus | 'pending'>>;
	confirmedChannels: NotificationChannel[];
	attempts: number;
	isFlowOutage?: boolean;
}

interface AdapterNotificationState {
	errorQueue: PendingAlarmDelivery[];
	outageQueue: PendingAlarmDelivery[];
	highestEnqueuedErrorTimestamp: number | null;
	highestSettledErrorTimestamp: number | null;
	highestEnqueuedOutageTimestamp: number | null;
	highestSettledOutageTimestamp: number | null;
}

const MAX_DELIVERY_RETRIES = 3;
const MAX_PENDING_QUEUE_SIZE = 20;
const FLOW_COOLDOWN_MS = 60 * 60 * 1000;
const DEFAULT_TELEGRAM_TIMEOUT_MS = 10_000;

/** Ausstehende Alarm-Warteschlangen je Adapter-Instanz (Compact-Mode-isoliert) */
const notificationStateByAdapter = new WeakMap<LuxtronikAdapter, AdapterNotificationState>();

// =========================================================
// HELPER FUNCTIONS
// =========================================================

/**
 * Liefert den internen Zustellstatus inklusive Warteschlangen für eine Adapter-Instanz.
 *
 * @param adapter - The extended adapter instance.
 * @returns Per-adapter pending notification state.
 */
function getNotificationState(adapter: LuxtronikAdapter): AdapterNotificationState {
	let state = notificationStateByAdapter.get(adapter);
	if (!state) {
		state = {
			errorQueue: [],
			outageQueue: [],
			highestEnqueuedErrorTimestamp: null,
			highestSettledErrorTimestamp: null,
			highestEnqueuedOutageTimestamp: null,
			highestSettledOutageTimestamp: null,
		};
		notificationStateByAdapter.set(adapter, state);
	}
	return state;
}

/**
 * Setzt ausstehende Alarm-Warteschlangen einer Adapter-Instanz zurück (z. B. für Tests oder Shutdown).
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
 * Ermittelt das Timeout für Telegram-Zustellbestätigungen in ms.
 *
 * @param adapter - The extended adapter instance.
 * @returns Timeout in Millisekunden (Standard 10 000 ms).
 */
function getTelegramTimeoutMs(adapter: LuxtronikAdapter): number {
	const raw = (adapter.config as unknown as Record<string, unknown>).telegram_timeout_ms;
	if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 50 && raw <= 60_000) {
		return Math.round(raw);
	}
	return DEFAULT_TELEGRAM_TIMEOUT_MS;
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
 * Bewertet die Antwort des Telegram-Adapters auf einen `send`-Auftrag und unterscheidet
 * zwischen bestätigter Zustellung, fehlender Bestätigung und explizitem Fehler.
 *
 * @param response - Rückgabewert von `sendToAsync` oder `sendTo`-Callback.
 * @returns Klassifizierter Zustellstatus mit optionaler Fehlerbeschreibung.
 */
function evaluateTelegramResponse(response: unknown): { status: ChannelDeliveryStatus; error?: string } {
	if (response === undefined || response === null) {
		return {
			status: 'accepted_unconfirmed',
			error: 'Telegram send request accepted without delivery confirmation',
		};
	}
	if (response instanceof Error) {
		return { status: 'failed', error: response.message || 'Telegram error' };
	}
	if (typeof response === 'boolean') {
		return response ? { status: 'confirmed' } : { status: 'failed', error: 'Telegram rejected delivery (false)' };
	}
	if (typeof response === 'number') {
		return Number.isFinite(response) && response > 0
			? { status: 'confirmed' }
			: { status: 'failed', error: `Telegram reported no delivered messages (${response})` };
	}
	if (typeof response === 'string') {
		const trimmed = response.trim();
		if (trimmed === '' || /^(error|fail|failed)\b/i.test(trimmed)) {
			return { status: 'failed', error: trimmed || 'Telegram returned empty error response' };
		}
		return { status: 'confirmed' };
	}
	if (typeof response === 'object') {
		const obj = response as Record<string, unknown>;
		if (obj.error !== undefined && obj.error !== null && obj.error !== '' && obj.error !== false) {
			return {
				status: 'failed',
				error: typeof obj.error === 'string' ? obj.error : JSON.stringify(obj.error),
			};
		}
		if (obj.ok === false || obj.success === false || obj.result === false) {
			return { status: 'failed', error: 'Telegram reported unsuccessful delivery' };
		}
		if (typeof obj.sent === 'number' && obj.sent <= 0) {
			return { status: 'failed', error: `Telegram reported sent=${obj.sent}` };
		}
		if (typeof obj.result === 'number' && obj.result <= 0) {
			return { status: 'failed', error: `Telegram reported result=${obj.result}` };
		}
		if (obj.result !== undefined && typeof obj.result === 'object' && obj.result !== null) {
			const nested = obj.result as Record<string, unknown>;
			if (nested.error !== undefined && nested.error !== null && nested.error !== '' && nested.error !== false) {
				return {
					status: 'failed',
					error: typeof nested.error === 'string' ? nested.error : JSON.stringify(nested.error),
				};
			}
			if (nested.ok === false || nested.success === false) {
				return { status: 'failed', error: 'Telegram nested result reported failure' };
			}
		}
		return { status: 'confirmed' };
	}
	return {
		status: 'accepted_unconfirmed',
		error: `Unrecognized Telegram response type (${typeof response})`,
	};
}

/**
 * Sendet eine Telegram-Nachricht über `sendToAsync` oder `sendTo`-Callback mit Timeout
 * und prüft die Rückmeldung auf eine tatsächliche Zustellbestätigung.
 *
 * @param adapter - The extended adapter instance.
 * @param telegramInstance - Ziel-Instanz (z. B. `telegram.0`).
 * @param sendObj - Telegram-Payload.
 * @returns Zustellstatus (`confirmed`, `accepted_unconfirmed` oder `failed`).
 */
async function sendTelegramWithConfirmation(
	adapter: LuxtronikAdapter,
	telegramInstance: string,
	sendObj: Record<string, unknown>,
): Promise<{ status: ChannelDeliveryStatus; error?: string }> {
	const timeoutMs = getTelegramTimeoutMs(adapter);
	let timeoutHandle: ioBroker.Timeout | ReturnType<typeof global.setTimeout> | undefined;
	let usedAdapterTimer = false;

	const clearTimer = (): void => {
		if (!timeoutHandle) {
			return;
		}
		if (usedAdapterTimer && typeof adapter.clearTimeout === 'function') {
			adapter.clearTimeout(timeoutHandle as ioBroker.Timeout);
		} else {
			global.clearTimeout(timeoutHandle);
		}
		timeoutHandle = undefined;
	};

	return new Promise<{ status: ChannelDeliveryStatus; error?: string }>(resolve => {
		let settled = false;
		const finish = (outcome: { status: ChannelDeliveryStatus; error?: string }): void => {
			if (settled) {
				return;
			}
			settled = true;
			clearTimer();
			resolve(outcome);
		};

		const onTimeout = (): void => {
			finish({
				status: 'accepted_unconfirmed',
				error: `Telegram send request accepted, but no delivery confirmation received within ${timeoutMs}ms`,
			});
		};

		if (typeof adapter.setTimeout === 'function') {
			usedAdapterTimer = true;
			timeoutHandle = adapter.setTimeout(onTimeout, timeoutMs);
			if (!timeoutHandle) {
				finish({
					status: 'accepted_unconfirmed',
					error: 'Adapter timer unavailable; Telegram delivery unconfirmed',
				});
				return;
			}
		} else {
			timeoutHandle = global.setTimeout(onTimeout, timeoutMs);
		}

		try {
			if (typeof adapter.sendToAsync === 'function') {
				void Promise.resolve(adapter.sendToAsync(telegramInstance, 'send', sendObj)).then(
					response => finish(evaluateTelegramResponse(response)),
					(err: unknown) => {
						const msg = err instanceof Error ? err.message : String(err);
						finish({ status: 'failed', error: msg });
					},
				);
			} else if (typeof adapter.sendTo === 'function') {
				adapter.sendTo(telegramInstance, 'send', sendObj, response => {
					finish(evaluateTelegramResponse(response));
				});
			} else {
				finish({ status: 'failed', error: 'adapter.sendTo is unavailable' });
			}
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : String(err);
			finish({ status: 'failed', error: msg });
		}
	});
}

/**
 * Sends a notification message via the requested channels independently so that a failure
 * in one channel never blocks delivery to the other channel.
 *
 * @param adapter - The extended adapter instance.
 * @param message - The message text to send.
 * @param options - Optional channel filter, category, and config overrides.
 * @param options.channels - Explicit subset of channels to attempt (e.g. only unconfirmed channels).
 * @param options.category - Notification Center category ('lwpError' or 'lwpSystem').
 * @param options.allowBell - Override whether Notification Center is enabled.
 * @param options.allowTelegram - Override whether Telegram is enabled.
 * @returns Structured delivery result separating confirmed, unconfirmed, and failed channels.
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
		confirmed: [],
		confirmedLabels: [],
		unconfirmed: [],
		failed: [],
	};

	// 1. ioBroker Notification Center (isoliert in eigenem try/catch)
	if (targetChannels.includes('notification_center')) {
		result.attempted.push('notification_center');
		if (typeof adapter.registerNotification === 'function') {
			try {
				await adapter.registerNotification('luxtronik2-controller', category, message);
				writeLog('Notification confirmed by ioBroker notification center.', 'info', adapter);
				result.confirmed.push('notification_center');
				result.confirmedLabels.push('Notification Center');
			} catch (err: unknown) {
				const msg = err instanceof Error ? err.message : String(err);
				writeLog(`Failed to send notification to ioBroker notification center: ${msg}`, 'error', adapter);
				result.failed.push({
					channel: 'notification_center',
					label: 'Notification Center',
					status: 'failed',
					error: msg,
				});
			}
		} else {
			const unavailableMsg = 'ioBroker notification center unavailable';
			writeLog(`🚨 ${unavailableMsg}. Message: ${message}`, 'warn', adapter);
			result.failed.push({
				channel: 'notification_center',
				label: 'Notification Center',
				status: 'failed',
				error: unavailableMsg,
			});
		}
	}

	// 2. Telegram (isoliert & mit Antwortprüfung + Timeout)
	const telegramInstance = getValidTelegramInstance(config.telegram_instance);
	if (targetChannels.includes('telegram') && telegramInstance) {
		result.attempted.push('telegram');
		const sendObj: Record<string, unknown> = { text: message };
		const receiver = config.telegram_receiver?.trim();

		if (receiver) {
			if (/^-?\d+$/.test(receiver)) {
				sendObj.chatId = Number(receiver);
			} else {
				sendObj.user = receiver;
			}
		}

		const outcome = await sendTelegramWithConfirmation(adapter, telegramInstance, sendObj);
		if (outcome.status === 'confirmed') {
			writeLog(`Telegram delivery confirmed by ${telegramInstance}.`, 'info', adapter);
			result.confirmed.push('telegram');
			result.confirmedLabels.push('Telegram');
		} else if (outcome.status === 'accepted_unconfirmed') {
			writeLog(
				`Telegram send request accepted by ${telegramInstance}, but delivery unconfirmed: ${outcome.error ?? 'no response'}`,
				'warn',
				adapter,
			);
			result.unconfirmed.push({
				channel: 'telegram',
				label: 'Telegram',
				status: 'accepted_unconfirmed',
				error: outcome.error ?? 'unconfirmed',
			});
		} else {
			writeLog(
				`Telegram delivery failed via ${telegramInstance}: ${outcome.error ?? 'unknown error'}`,
				'error',
				adapter,
			);
			result.failed.push({
				channel: 'telegram',
				label: 'Telegram',
				status: 'failed',
				error: outcome.error ?? 'unknown error',
			});
		}
	}

	return result;
}

/**
 * Erstellt einen neuen Warteschlangen-Eintrag mit kanalbezogenem Zustellstatus.
 *
 * @param timestamp - Unix-Zeitstempel des Alarms.
 * @param message - Nachrichtentext.
 * @param configuredChannels - Aktuell konfigurierte Kanäle.
 * @param isFlowOutage - True bei Durchfluss-Warnungen (unterliegen dem 60-Minuten-Cooldown).
 * @returns Initialisierter Warteschlangen-Eintrag.
 */
function createPendingAlarm(
	timestamp: number,
	message: string,
	configuredChannels: NotificationChannel[],
	isFlowOutage = false,
): PendingAlarmDelivery {
	const channelStatus: Partial<Record<NotificationChannel, ChannelDeliveryStatus | 'pending'>> = {};
	for (const ch of configuredChannels) {
		channelStatus[ch] = 'pending';
	}
	return {
		timestamp,
		message,
		channelStatus,
		confirmedChannels: [],
		attempts: 0,
		isFlowOutage,
	};
}

/**
 * Reiht einen neuen Alarm unter Einhaltung der maximalen Warteschlangengröße ein (ohne bestehende zu verdrängen).
 *
 * @param adapter - The extended adapter instance.
 * @param kind - Art des Alarms ('error' oder 'outage').
 * @param queue - Ziel-Warteschlange.
 * @param entry - Neuer Alarm-Eintrag.
 * @param onDroppedOverflow - Callback, falls bei Überlauf der älteste Eintrag verworfen werden muss.
 */
function enqueueAlarmBounded(
	adapter: LuxtronikAdapter,
	kind: 'error' | 'outage',
	queue: PendingAlarmDelivery[],
	entry: PendingAlarmDelivery,
	onDroppedOverflow: (droppedTimestamp: number) => void,
): void {
	if (queue.some(item => item.timestamp === entry.timestamp)) {
		return;
	}
	while (queue.length >= MAX_PENDING_QUEUE_SIZE) {
		const dropped = queue.shift();
		if (dropped) {
			writeLog(
				`[Notification] ${kind} delivery queue reached limit (${MAX_PENDING_QUEUE_SIZE}). Dropping oldest pending alarm (timestamp ${dropped.timestamp}).`,
				'warn',
				adapter,
			);
			onDroppedOverflow(dropped.timestamp);
		}
	}
	queue.push(entry);
}

/**
 * Verarbeitet alle Einträge einer Alarm-Warteschlange je genau einmal pro Aufruf:
 * - Wiederholt nur noch nicht bestätigte Kanäle.
 * - Merkt bereits bestätigte Kanäle dauerhaft im Auftrag.
 * - Setzt den Durchfluss-Cooldown sofort bei der ersten bestätigten Zustellung.
 *
 * @param adapter - The extended adapter instance.
 * @param kind - Art des Alarms ('error' oder 'outage').
 * @param queue - Zu verarbeitende Warteschlange.
 * @param hooks - Callbacks für Ersterfolg und Abschluss eines Alarms.
 * @param hooks.onFirstConfirmedDelivery - Wird bei jeder neuen Kanalbestätigung eines Alarms aufgerufen.
 * @param hooks.onSettled - Wird aufgerufen, wenn ein Alarm vollständig zugestellt oder nach MAX_DELIVERY_RETRIES abgeschlossen ist.
 * @returns Verbleibende noch offene Warteschlangen-Einträge.
 */
async function processAlarmQueue(
	adapter: LuxtronikAdapter,
	kind: 'error' | 'outage',
	queue: PendingAlarmDelivery[],
	hooks: {
		onFirstConfirmedDelivery?: (item: PendingAlarmDelivery) => void;
		onSettled: (item: PendingAlarmDelivery) => void;
	},
): Promise<PendingAlarmDelivery[]> {
	const remaining: PendingAlarmDelivery[] = [];
	const configuredNow = getConfiguredChannels(adapter);

	for (const item of queue) {
		// Falls ein noch komplett unbestätigter Durchfluss-Alarm inzwischen im 60-Minuten-Cooldown liegt, unterdrücken
		if (
			kind === 'outage' &&
			item.isFlowOutage === true &&
			item.confirmedChannels.length === 0 &&
			adapter.lastFlowNotificationTime &&
			Date.now() - adapter.lastFlowNotificationTime < FLOW_COOLDOWN_MS
		) {
			writeLog(
				`[Notification] Suppressing queued flow outage (timestamp ${item.timestamp}) due to active 60-minute cooldown.`,
				'info',
				adapter,
			);
			hooks.onSettled(item);
			continue;
		}

		// Nur Kanäle ansteuern, die für diesen Alarm noch nicht bestätigt wurden und aktuell aktiv sind
		const channelsToTry = configuredNow.filter(
			ch => item.channelStatus[ch] !== 'confirmed' && ch in item.channelStatus,
		);

		if (channelsToTry.length === 0) {
			hooks.onSettled(item);
			continue;
		}

		const dispatchResult = await dispatchNotification(adapter, item.message, {
			channels: channelsToTry,
			category: 'lwpError',
		});

		for (const ch of dispatchResult.confirmed) {
			item.channelStatus[ch] = 'confirmed';
			if (!item.confirmedChannels.includes(ch)) {
				item.confirmedChannels.push(ch);
			}
		}
		for (const issue of [...dispatchResult.unconfirmed, ...dispatchResult.failed]) {
			item.channelStatus[issue.channel] = issue.status;
		}

		// Cooldown sofort bei der ERSTEN bestätigten Kanalzustellung setzen (nicht erst nach allen Retries!)
		if (dispatchResult.confirmed.length > 0 && hooks.onFirstConfirmedDelivery) {
			hooks.onFirstConfirmedDelivery(item);
		}

		const outstandingIssues = [...dispatchResult.unconfirmed, ...dispatchResult.failed];
		if (outstandingIssues.length === 0) {
			hooks.onSettled(item);
			continue;
		}

		item.attempts += 1;
		if (item.attempts >= MAX_DELIVERY_RETRIES) {
			const failedSummary = outstandingIssues.map(f => `${f.label} (${f.status}): ${f.error}`).join('; ');
			writeLog(
				`[Notification] ${kind} alarm (timestamp ${item.timestamp}) incomplete after ${MAX_DELIVERY_RETRIES} attempt(s) (${failedSummary}). Giving up remaining retries.`,
				'error',
				adapter,
			);
			hooks.onSettled(item);
			continue;
		}

		const failedNames = outstandingIssues.map(f => `${f.label} (${f.status})`).join(', ');
		writeLog(
			`[Notification] ${kind} alarm (timestamp ${item.timestamp}) incomplete (${failedNames}, attempt ${item.attempts}/${MAX_DELIVERY_RETRIES}). Keeping in queue for retry.`,
			'warn',
			adapter,
		);
		remaining.push(item);
	}

	return remaining;
}

/**
 * Aktualisiert den persistenten Zeitstempel erst dann, wenn keine älteren offenen Alarme mehr in der Queue stehen.
 *
 * @param currentCommitted - Bisher bestätigter Zeitstempel auf dem Adapter.
 * @param highestSettled - Höchster abgeschlossener Zeitstempel.
 * @param queue - Verbleibende Warteschlange.
 * @returns Neuer bestätigter Zeitstempel.
 */
function computeCommittedWatermark(
	currentCommitted: number | null | undefined,
	highestSettled: number | null,
	queue: PendingAlarmDelivery[],
): number | undefined {
	if (highestSettled === null) {
		return currentCommitted ?? undefined;
	}
	const base = currentCommitted ?? 0;
	if (queue.length === 0) {
		return Math.max(base, highestSettled);
	}
	const oldestPendingTs = Math.min(...queue.map(q => q.timestamp));
	if (highestSettled < oldestPendingTs) {
		return Math.max(base, highestSettled);
	}
	return currentCommitted ?? undefined;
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
		const issues = [...dispatchResult.unconfirmed, ...dispatchResult.failed];

		if (obj.callback) {
			if (dispatchResult.confirmedLabels.length > 0 && issues.length === 0) {
				adapter.sendTo(
					obj.from,
					obj.command,
					{ result: `Delivery confirmed: ${dispatchResult.confirmedLabels.join(' & ')}` },
					obj.callback,
				);
			} else if (dispatchResult.confirmedLabels.length > 0) {
				const issueSummary = issues.map(f => `${f.label} (${f.status}: ${f.error})`).join(', ');
				adapter.sendTo(
					obj.from,
					obj.command,
					{
						result: `Partially confirmed: ${dispatchResult.confirmedLabels.join(' & ')} — Pending/Failed: ${issueSummary}`,
					},
					obj.callback,
				);
			} else {
				const issueSummary = issues.map(f => `${f.label} (${f.status}): ${f.error}`).join('; ');
				adapter.sendTo(
					obj.from,
					obj.command,
					{ error: `Notification not confirmed: ${issueSummary || 'No active channel confirmed delivery'}` },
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
 * Checks for changes in the error log, queues all new genuine heat pump errors
 * in a bounded FIFO delivery queue (preventing newer alarms from displacing older retries),
 * and verifies actual delivery per channel.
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
	const configuredChannels = getConfiguredChannels(adapter);

	if (newFehlerVal) {
		const newList = safeParse<ErrorHistoryEntry[]>(newFehlerVal);
		if (newList && newList.length > 0) {
			const newestError = newList[0];

			// Initialisierung beim Start (auch bei unverändertem State)
			if (adapter.lastKnownErrorTimestamp === undefined || adapter.lastKnownErrorTimestamp === null) {
				if (newestError.timestamp !== undefined && newestError.code !== 0) {
					adapter.lastKnownErrorTimestamp = newestError.timestamp;
					state.highestEnqueuedErrorTimestamp = newestError.timestamp;
					state.highestSettledErrorTimestamp = newestError.timestamp;
					writeLog(
						'Error monitoring initialized. Last known error timestamp set silently.',
						'debug',
						adapter,
					);
				}
				return;
			}

			const highWatermark = Math.max(adapter.lastKnownErrorTimestamp, state.highestEnqueuedErrorTimestamp ?? 0);
			const shouldScanNew = newFehlerVal !== oldFehlerVal || state.highestEnqueuedErrorTimestamp === null;

			if (shouldScanNew) {
				const newEntries = newList
					.filter(
						entry =>
							Boolean(entry) &&
							typeof entry.timestamp === 'number' &&
							Number.isFinite(entry.timestamp) &&
							entry.timestamp > highWatermark &&
							entry.code !== 0,
					)
					.sort((a, b) => (a.timestamp as number) - (b.timestamp as number));

				for (const entry of newEntries) {
					const ts = entry.timestamp as number;
					const msg = `🚨 *Heat Pump Malfunction!*\nAn error was registered on the heat pump:\n\n*Code:* ${entry.code}\n*Error:* ${entry.beschreibung}\n*Date:* ${entry.datum}`;
					const pending = createPendingAlarm(ts, msg, configuredChannels, false);
					enqueueAlarmBounded(adapter, 'error', state.errorQueue, pending, droppedTs => {
						state.highestSettledErrorTimestamp = Math.max(
							state.highestSettledErrorTimestamp ?? 0,
							droppedTs,
						);
					});
					state.highestEnqueuedErrorTimestamp = Math.max(state.highestEnqueuedErrorTimestamp ?? 0, ts);
				}
			}
		}
	}

	if (state.errorQueue.length === 0) {
		return;
	}

	state.errorQueue = await processAlarmQueue(adapter, 'error', state.errorQueue, {
		onSettled: item => {
			state.highestSettledErrorTimestamp = Math.max(state.highestSettledErrorTimestamp ?? 0, item.timestamp);
		},
	});

	adapter.lastKnownErrorTimestamp = computeCommittedWatermark(
		adapter.lastKnownErrorTimestamp,
		state.highestSettledErrorTimestamp,
		state.errorQueue,
	);
}

/**
 * Überwacht den Abschalt-Speicher gezielt auf kritische Störungen und Durchfluss-Probleme,
 * verwaltet ausstehende Zustellungen in einer begrenzten Warteschlange je Kanal und setzt den
 * Durchfluss-Cooldown unmittelbar bei der ersten bestätigten Kanalzustellung.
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
	const configuredChannels = getConfiguredChannels(adapter);

	if (newOutageVal) {
		const newList = safeParse<ErrorHistoryEntry[]>(newOutageVal);
		if (newList && newList.length > 0) {
			const newestOutage = newList[0];

			// Auch beim Adapter-Start initialisieren, bevor auf Gleichheit geprüft wird
			if (adapter.lastKnownOutageTimestamp === undefined || adapter.lastKnownOutageTimestamp === null) {
				if (newestOutage.timestamp !== undefined && newestOutage.timestamp > 0) {
					adapter.lastKnownOutageTimestamp = newestOutage.timestamp;
					state.highestEnqueuedOutageTimestamp = newestOutage.timestamp;
					state.highestSettledOutageTimestamp = newestOutage.timestamp;
					writeLog(
						'Outage monitoring initialized. Last known outage timestamp set silently.',
						'debug',
						adapter,
					);
				}
				return;
			}

			const highWatermark = Math.max(adapter.lastKnownOutageTimestamp, state.highestEnqueuedOutageTimestamp ?? 0);
			const shouldScanNew = newOutageVal !== oldOutageVal || state.highestEnqueuedOutageTimestamp === null;

			if (shouldScanNew) {
				const newEntries = newList
					.filter(
						entry =>
							Boolean(entry) &&
							typeof entry.timestamp === 'number' &&
							Number.isFinite(entry.timestamp) &&
							entry.timestamp > highWatermark,
					)
					.sort((a, b) => (a.timestamp as number) - (b.timestamp as number));

				for (const entry of newEntries) {
					const ts = entry.timestamp as number;
					state.highestEnqueuedOutageTimestamp = Math.max(state.highestEnqueuedOutageTimestamp ?? 0, ts);

					const descLower = (entry.beschreibung || '').toLowerCase();
					const isFlowIssue =
						entry.code === 11 ||
						entry.code === 18 ||
						descLower.includes('durchfluss') ||
						descLower.includes('flow');
					const isMalfunction =
						entry.code === 0 ||
						entry.code === 1 ||
						descLower.includes('störung') ||
						descLower.includes('stoerung') ||
						descLower.includes('fault');

					if (!isFlowIssue && !isMalfunction) {
						state.highestSettledOutageTimestamp = Math.max(state.highestSettledOutageTimestamp ?? 0, ts);
						continue;
					}

					const now = Date.now();
					// 60-Minuten-Cooldown NUR für Durchfluss-Warnungen anwenden, niemals für echte Störungen
					if (
						!isMalfunction &&
						adapter.lastFlowNotificationTime &&
						now - adapter.lastFlowNotificationTime < FLOW_COOLDOWN_MS
					) {
						state.highestSettledOutageTimestamp = Math.max(state.highestSettledOutageTimestamp ?? 0, ts);
						writeLog(
							'Outage registered, but notification skipped due to 60-minute cooldown spam protection.',
							'info',
							adapter,
						);
						continue;
					}

					const msg = isMalfunction
						? `🚨 *Alarm: Wärmepumpen-Abschaltung (Störung)!*\nDie Wärmepumpe hat sich wegen einer Störung abgeschaltet:\n\n*Grund:* ${entry.beschreibung}\n*Code:* ${entry.code}\n*Datum:* ${entry.datum}\n\n_Hinweis: Bitte Fehlerspeicher und Wärmepumpen-Status prüfen._`
						: `⚠️ *Warnung: Durchfluss-Problem!*\nDie Wärmepumpe hat sich wegen geringem Durchfluss abgeschaltet:\n\n*Grund:* ${entry.beschreibung}\n*Code:* ${entry.code}\n*Datum:* ${entry.datum}\n\n_Hinweis: Die Anlage versucht meist einen Neustart. Bitte Heizkreis-Druck und Stellventile prüfen._`;

					const pending = createPendingAlarm(ts, msg, configuredChannels, !isMalfunction);
					enqueueAlarmBounded(adapter, 'outage', state.outageQueue, pending, droppedTs => {
						state.highestSettledOutageTimestamp = Math.max(
							state.highestSettledOutageTimestamp ?? 0,
							droppedTs,
						);
					});
				}
			}
		}
	}

	if (state.outageQueue.length > 0) {
		state.outageQueue = await processAlarmQueue(adapter, 'outage', state.outageQueue, {
			onFirstConfirmedDelivery: item => {
				if (item.isFlowOutage === true) {
					adapter.lastFlowNotificationTime = Date.now();
				}
			},
			onSettled: item => {
				state.highestSettledOutageTimestamp = Math.max(
					state.highestSettledOutageTimestamp ?? 0,
					item.timestamp,
				);
			},
		});
	}

	adapter.lastKnownOutageTimestamp = computeCommittedWatermark(
		adapter.lastKnownOutageTimestamp,
		state.highestSettledOutageTimestamp,
		state.outageQueue,
	);
}

/**
 * Sendet eine Benachrichtigung über ein neues Firmware-Update (Glocke und/oder Telegram)
 * mit isolierter Kanalbehandlung und Antwortprüfung.
 *
 * @param adapter - Die erweiterte Adapter-Instanz.
 * @param message - Der Nachrichtentext.
 */
export async function sendUpdateNotification(adapter: LuxtronikAdapter, message: string): Promise<void> {
	const config = adapter.config as unknown as Record<string, unknown>;
	await dispatchNotification(adapter, message, {
		category: 'lwpSystem',
		allowBell: config.update_check_notification === true,
		allowTelegram: config.update_check_telegram === true,
	});
}
