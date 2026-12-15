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

/** Verfügbare Benachrichtigungskanäle des Adapters */
export type NotificationChannel = 'notification_center' | 'telegram';
/** Zustellstatus eines einzelnen Kanals */
export type ChannelDeliveryStatus = 'confirmed' | 'accepted_unconfirmed' | 'failed';

/** Fehler- oder Ausstandsdetails für einen nicht bestätigten Kanal */
export interface ChannelFailure {
	/** Betroffener Kanal */
	channel: NotificationChannel;
	/** Anzeigename des Kanals */
	label: string;
	/** Klassifizierter Status */
	status: Exclude<ChannelDeliveryStatus, 'confirmed'>;
	/** Fehler- oder Hinweisbeschreibung */
	error: string;
}

/** Strukturiertes Ergebnis eines Benachrichtigungsversands über alle angefragten Kanäle */
export interface NotificationDispatchResult {
	/** Alle angefragten und aktiven Kanäle */
	attempted: NotificationChannel[];
	/** Kanäle mit bestätigter Zustellung */
	confirmed: NotificationChannel[];
	/** Anzeigenamen der bestätigten Kanäle */
	confirmedLabels: string[];
	/** Kanäle mit angenommenem, aber unbestätigtem Versandauftrag (z. B. Timeout / `{}`) */
	unconfirmed: ChannelFailure[];
	/** Kanäle mit explizitem Versandfehler */
	failed: ChannelFailure[];
}

/** Optionen für die Alarmprüfung (z. B. Entkopplung vom Polling-Zyklus) */
export interface NotificationCheckOptions {
	/** Wenn false, kehrt der Aufruf direkt nach dem Einreihen zurück und liefert im Hintergrund aus (Standard: true) */
	awaitDelivery?: boolean;
}

interface PendingAlarmDelivery {
	eventKey: string;
	timestamp: number;
	message: string;
	channelStatus: Partial<Record<NotificationChannel, ChannelDeliveryStatus | 'pending'>>;
	confirmedChannels: NotificationChannel[];
	attempts: number;
	lastAttemptCycle: number;
	isFlowOutage?: boolean;
}

interface AdapterNotificationState {
	errorInitialized: boolean;
	outageInitialized: boolean;
	errorBaselineTimestamp: number;
	outageBaselineTimestamp: number;
	seenErrorKeys: Set<string>;
	seenOutageKeys: Set<string>;
	errorQueue: PendingAlarmDelivery[];
	outageQueue: PendingAlarmDelivery[];
	highestSettledErrorTimestamp: number | null;
	highestSettledOutageTimestamp: number | null;
	deliveryCycle: number;
	activeWorker: Promise<void> | null;
}

const MAX_DELIVERY_RETRIES = 3;
const MAX_PENDING_QUEUE_SIZE = 20;
const MAX_SEEN_EVENT_KEYS = 200;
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
			errorInitialized: false,
			outageInitialized: false,
			errorBaselineTimestamp: 0,
			outageBaselineTimestamp: 0,
			seenErrorKeys: new Set<string>(),
			seenOutageKeys: new Set<string>(),
			errorQueue: [],
			outageQueue: [],
			highestSettledErrorTimestamp: null,
			highestSettledOutageTimestamp: null,
			deliveryCycle: 0,
			activeWorker: null,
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
 * Wartet auf den Abschluss eines eventuell laufenden Hintergrund-Zustellprozesses einer Adapter-Instanz.
 *
 * @param adapter - The extended adapter instance.
 */
export async function flushPendingNotifications(adapter: LuxtronikAdapter): Promise<void> {
	const state = notificationStateByAdapter.get(adapter);
	if (state?.activeWorker) {
		await state.activeWorker;
	}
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
 * Erzeugt eine eindeutige, stabile Ereigniskennung aus Zeitstempel, Code und Beschreibung,
 * damit unterschiedliche Ereignisse in derselben Sekunde nicht zusammengefasst werden.
 *
 * @param entry - Der Historien-Eintrag.
 * @returns Eindeutige Ereigniskennung.
 */
function buildEventKey(entry: ErrorHistoryEntry): string {
	const ts = typeof entry.timestamp === 'number' && Number.isFinite(entry.timestamp) ? entry.timestamp : 0;
	const code = typeof entry.code === 'number' && Number.isFinite(entry.code) ? entry.code : String(entry.code ?? '');
	const desc = typeof entry.beschreibung === 'string' ? entry.beschreibung.trim().toLowerCase() : '';
	return `${ts}:${code}:${desc}`;
}

/**
 * Merkt eine Ereigniskennung in einem begrenzten FIFO-Set, um unbegrenztes Speicherwachstum zu verhindern.
 *
 * @param seenSet - Ziel-Set.
 * @param key - Einzutragende Ereigniskennung.
 */
function rememberSeenKey(seenSet: Set<string>, key: string): void {
	if (seenSet.has(key)) {
		return;
	}
	seenSet.add(key);
	while (seenSet.size > MAX_SEEN_EVENT_KEYS) {
		const oldest = seenSet.values().next().value;
		if (oldest === undefined) {
			break;
		}
		seenSet.delete(oldest);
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
export function getConfiguredNotificationChannels(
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
 * Prüft, ob ein Antwort-Objekt des Telegram-Adapters ein explizites positives Zustellmerkmal enthält.
 *
 * @param obj - Geparstes Antwortobjekt.
 * @returns true nur bei nachweislich positiver Bestätigung (leeres `{}` liefert false).
 */
function hasPositiveTelegramIndicator(obj: Record<string, unknown>): boolean {
	if (obj.ok === true || obj.success === true || obj.result === true) {
		return true;
	}
	if (typeof obj.sent === 'number' && Number.isFinite(obj.sent) && obj.sent > 0) {
		return true;
	}
	if (typeof obj.result === 'number' && Number.isFinite(obj.result) && obj.result > 0) {
		return true;
	}
	if (typeof obj.message_id === 'number' && Number.isFinite(obj.message_id)) {
		return true;
	}
	if (typeof obj.messageId === 'number' && Number.isFinite(obj.messageId)) {
		return true;
	}
	if (Array.isArray(obj.result) && obj.result.length > 0) {
		return true;
	}
	if (obj.result && typeof obj.result === 'object' && !Array.isArray(obj.result)) {
		const nested = obj.result as Record<string, unknown>;
		if (
			nested.ok === true ||
			nested.success === true ||
			(typeof nested.sent === 'number' && Number.isFinite(nested.sent) && nested.sent > 0) ||
			(typeof nested.message_id === 'number' && Number.isFinite(nested.message_id)) ||
			(typeof nested.messageId === 'number' && Number.isFinite(nested.messageId)) ||
			nested.chat !== undefined
		) {
			return true;
		}
	}
	return false;
}

/**
 * Bewertet die Antwort des Telegram-Adapters auf einen `send`-Auftrag und unterscheidet
 * strikt zwischen bestätigter Zustellung, unbestätigter Antwort (z. B. `{}` / `null`) und explizitem Fehler.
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
		if (/^(ok|sent|success|delivered|true)\b/i.test(trimmed)) {
			return { status: 'confirmed' };
		}
		return {
			status: 'accepted_unconfirmed',
			error: `Telegram returned unconfirmed text response: ${trimmed}`,
		};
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
		if (hasPositiveTelegramIndicator(obj)) {
			return { status: 'confirmed' };
		}
		return {
			status: 'accepted_unconfirmed',
			error: 'Telegram response did not contain a positive delivery confirmation',
		};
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
 * Sends a notification message via the requested channels independently and in parallel
 * so that a failure or timeout in one channel never blocks delivery to the other channel.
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
	const configured = getConfiguredNotificationChannels(adapter, options.allowBell, options.allowTelegram);
	const targetChannels = options.channels ? options.channels.filter(ch => configured.includes(ch)) : configured;

	const result: NotificationDispatchResult = {
		attempted: [],
		confirmed: [],
		confirmedLabels: [],
		unconfirmed: [],
		failed: [],
	};

	const tasks: Promise<void>[] = [];

	// 1. ioBroker Notification Center (isoliert & parallel zu Telegram)
	if (targetChannels.includes('notification_center')) {
		result.attempted.push('notification_center');
		tasks.push(
			(async () => {
				if (typeof adapter.registerNotification === 'function') {
					try {
						await adapter.registerNotification('luxtronik2-controller', category, message);
						writeLog('Notification confirmed by ioBroker notification center.', 'info', adapter);
						result.confirmed.push('notification_center');
						result.confirmedLabels.push('Notification Center');
					} catch (err: unknown) {
						const msg = err instanceof Error ? err.message : String(err);
						writeLog(
							`Failed to send notification to ioBroker notification center: ${msg}`,
							'error',
							adapter,
						);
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
			})(),
		);
	}

	// 2. Telegram (isoliert & mit strikter Antwortprüfung + Timeout)
	const telegramInstance = getValidTelegramInstance(config.telegram_instance);
	if (targetChannels.includes('telegram') && telegramInstance) {
		result.attempted.push('telegram');
		tasks.push(
			(async () => {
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
			})(),
		);
	}

	await Promise.all(tasks);
	return result;
}

/**
 * Erstellt einen neuen Warteschlangen-Eintrag mit eindeutiger Ereigniskennung und kanalbezogenem Zustellstatus.
 *
 * @param eventKey - Eindeutige Ereigniskennung (`timestamp:code:desc`).
 * @param timestamp - Unix-Zeitstempel des Alarms.
 * @param message - Nachrichtentext.
 * @param configuredChannels - Aktuell konfigurierte Kanäle.
 * @param isFlowOutage - True bei Durchfluss-Warnungen (unterliegen dem 60-Minuten-Cooldown).
 * @returns Initialisierter Warteschlangen-Eintrag.
 */
function createPendingAlarm(
	eventKey: string,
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
		eventKey,
		timestamp,
		message,
		channelStatus,
		confirmedChannels: [],
		attempts: 0,
		lastAttemptCycle: -1,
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
	if (queue.some(item => item.eventKey === entry.eventKey)) {
		return;
	}
	while (queue.length >= MAX_PENDING_QUEUE_SIZE) {
		const dropped = queue.shift();
		if (dropped) {
			writeLog(
				`[Notification] ${kind} delivery queue reached limit (${MAX_PENDING_QUEUE_SIZE}). Dropping oldest pending alarm (${dropped.eventKey}).`,
				'warn',
				adapter,
			);
			onDroppedOverflow(dropped.timestamp);
		}
	}
	queue.push(entry);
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

/**
 * Verarbeitet alle fälligen Einträge einer Alarm-Warteschlange für den aktuellen Lieferzyklus (`cycleTarget`):
 * - Wiederholt nur noch nicht bestätigte Kanäle.
 * - Merkt bereits bestätigte Kanäle dauerhaft im Auftrag.
 * - Setzt den Durchfluss-Cooldown sofort bei der ersten bestätigten Zustellung.
 *
 * @param adapter - The extended adapter instance.
 * @param kind - Art des Alarms ('error' oder 'outage').
 * @param queue - Aktuelle Warteschlange (wird in-place um abgeschlossene Einträge bereinigt, sodass zwischenzeitlich neu eingereihte Alarme erhalten bleiben).
 * @param cycleTarget - Lieferzyklus-Nummer dieses Durchlaufs.
 * @param hooks - Callbacks für Ersterfolg und Abschluss eines Alarms.
 * @param hooks.onFirstConfirmedDelivery - Wird bei jeder neuen Kanalbestätigung eines Alarms aufgerufen.
 * @param hooks.onSettled - Wird aufgerufen, wenn ein Alarm vollständig zugestellt oder nach MAX_DELIVERY_RETRIES abgeschlossen ist.
 */
async function processAlarmQueuePass(
	adapter: LuxtronikAdapter,
	kind: 'error' | 'outage',
	queue: PendingAlarmDelivery[],
	cycleTarget: number,
	hooks: {
		onFirstConfirmedDelivery?: (item: PendingAlarmDelivery) => void;
		onSettled: (item: PendingAlarmDelivery) => void;
	},
): Promise<void> {
	// Snapshot der aktuell fälligen Einträge; während der asynchronen Zustellung neu eingereihte Alarme bleiben unberührt
	const dueItems = queue.filter(item => item.lastAttemptCycle < cycleTarget);
	const configuredNow = getConfiguredNotificationChannels(adapter);

	const removeFromQueue = (target: PendingAlarmDelivery): void => {
		const idx = queue.indexOf(target);
		if (idx !== -1) {
			queue.splice(idx, 1);
		}
	};

	for (const item of dueItems) {
		if (!queue.includes(item)) {
			continue;
		}
		item.lastAttemptCycle = cycleTarget;

		// Falls ein noch komplett unbestätigter Durchfluss-Alarm inzwischen im 60-Minuten-Cooldown liegt, unterdrücken
		if (
			kind === 'outage' &&
			item.isFlowOutage === true &&
			item.confirmedChannels.length === 0 &&
			adapter.lastFlowNotificationTime &&
			Date.now() - adapter.lastFlowNotificationTime < FLOW_COOLDOWN_MS
		) {
			writeLog(
				`[Notification] Suppressing queued flow outage (${item.eventKey}) due to active 60-minute cooldown.`,
				'info',
				adapter,
			);
			removeFromQueue(item);
			hooks.onSettled(item);
			continue;
		}

		// Nur Kanäle ansteuern, die für diesen Alarm noch nicht bestätigt wurden und aktuell aktiv sind
		const channelsToTry = configuredNow.filter(
			ch => item.channelStatus[ch] !== 'confirmed' && ch in item.channelStatus,
		);

		if (channelsToTry.length === 0) {
			removeFromQueue(item);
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
			removeFromQueue(item);
			hooks.onSettled(item);
			continue;
		}

		item.attempts += 1;
		if (item.attempts >= MAX_DELIVERY_RETRIES) {
			const failedSummary = outstandingIssues.map(f => `${f.label} (${f.status}): ${f.error}`).join('; ');
			writeLog(
				`[Notification] ${kind} alarm (${item.eventKey}) incomplete after ${MAX_DELIVERY_RETRIES} attempt(s) (${failedSummary}). Giving up remaining retries.`,
				'error',
				adapter,
			);
			removeFromQueue(item);
			hooks.onSettled(item);
			continue;
		}

		const failedNames = outstandingIssues.map(f => `${f.label} (${f.status})`).join(', ');
		writeLog(
			`[Notification] ${kind} alarm (${item.eventKey}) incomplete (${failedNames}, attempt ${item.attempts}/${MAX_DELIVERY_RETRIES}). Keeping in queue for retry.`,
			'warn',
			adapter,
		);
	}
}

function triggerDeliveryWorker(adapter: LuxtronikAdapter): Promise<void> {
	const state = getNotificationState(adapter);
	state.deliveryCycle += 1;

	if (state.activeWorker) {
		return state.activeWorker;
	}

	let worker: Promise<void> | null = null;
	worker = (async () => {
		try {
			while (notificationStateByAdapter.get(adapter) === state) {
				const targetCycle = state.deliveryCycle;
				const hasDueErrors = state.errorQueue.some(item => item.lastAttemptCycle < targetCycle);
				const hasDueOutages = state.outageQueue.some(item => item.lastAttemptCycle < targetCycle);

				if (!hasDueErrors && !hasDueOutages) {
					break;
				}

				if (hasDueErrors) {
					await processAlarmQueuePass(adapter, 'error', state.errorQueue, targetCycle, {
						onSettled: item => {
							state.highestSettledErrorTimestamp = Math.max(
								state.highestSettledErrorTimestamp ?? 0,
								item.timestamp,
							);
						},
					});
					adapter.lastKnownErrorTimestamp = computeCommittedWatermark(
						adapter.lastKnownErrorTimestamp,
						state.highestSettledErrorTimestamp,
						state.errorQueue,
					);
				}

				if (hasDueOutages) {
					await processAlarmQueuePass(adapter, 'outage', state.outageQueue, targetCycle, {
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
					adapter.lastKnownOutageTimestamp = computeCommittedWatermark(
						adapter.lastKnownOutageTimestamp,
						state.highestSettledOutageTimestamp,
						state.outageQueue,
					);
				}
			}
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : String(err);
			writeLog(`[Notification] Error in delivery worker: ${msg}`, 'error', adapter);
		}
	})().finally(() => {
		if (state.activeWorker === worker) {
			state.activeWorker = null;
		}
	});

	state.activeWorker = worker;
	return worker;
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
		const configured = getConfiguredNotificationChannels(adapter);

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
 * Checks for changes in the error log, initializes silently even on empty `[]` snapshots,
 * distinguishes multiple errors sharing the same second via composite event keys,
 * and dispatches pending alarms through a per-adapter serialized delivery worker.
 *
 * @param adapter - The extended adapter instance.
 * @param oldFehlerVal - The previous state of the error memory as a JSON string.
 * @param newFehlerVal - The new state of the error memory as a JSON string.
 * @param options - Optional execution settings (e.g. `awaitDelivery: false` to decouple from polling).
 * @returns A promise resolving immediately after queueing (when decoupled) or after the worker pass completes.
 */
export async function checkAndSendErrorNotifications(
	adapter: LuxtronikAdapter,
	oldFehlerVal: string | undefined,
	newFehlerVal: string | undefined,
	options: NotificationCheckOptions = {},
): Promise<void> {
	const state = getNotificationState(adapter);
	const configuredChannels = getConfiguredNotificationChannels(adapter);

	if (newFehlerVal !== undefined) {
		const newList = safeParse<ErrorHistoryEntry[]>(newFehlerVal);
		if (Array.isArray(newList)) {
			// Initialisierung beim ersten gültigen Snapshot — ausdrücklich auch bei leerer Historie `[]`
			if (!state.errorInitialized) {
				state.errorInitialized = true;
				if (adapter.lastKnownErrorTimestamp !== undefined && adapter.lastKnownErrorTimestamp !== null) {
					state.errorBaselineTimestamp = adapter.lastKnownErrorTimestamp;
					state.highestSettledErrorTimestamp = adapter.lastKnownErrorTimestamp;
				} else {
					let maxTs = 0;
					for (const entry of newList) {
						if (
							entry &&
							typeof entry.timestamp === 'number' &&
							Number.isFinite(entry.timestamp) &&
							entry.code !== 0
						) {
							rememberSeenKey(state.seenErrorKeys, buildEventKey(entry));
							if (entry.timestamp > maxTs) {
								maxTs = entry.timestamp;
							}
						}
					}
					state.errorBaselineTimestamp = maxTs;
					if (maxTs > 0) {
						adapter.lastKnownErrorTimestamp = maxTs;
						state.highestSettledErrorTimestamp = maxTs;
					}
					writeLog(
						`Error monitoring initialized (${newList.length === 0 ? 'empty history' : `baseline ${maxTs}`}).`,
						'debug',
						adapter,
					);
					return;
				}
			}

			const shouldScanNew = newFehlerVal !== oldFehlerVal || state.errorQueue.length === 0;
			if (shouldScanNew && newList.length > 0) {
				const baseline = Math.max(adapter.lastKnownErrorTimestamp ?? 0, state.errorBaselineTimestamp);
				const newEntries = newList
					.filter(entry => {
						if (
							!entry ||
							typeof entry.timestamp !== 'number' ||
							!Number.isFinite(entry.timestamp) ||
							entry.code === 0
						) {
							return false;
						}
						if (entry.timestamp < baseline) {
							return false;
						}
						return !state.seenErrorKeys.has(buildEventKey(entry));
					})
					.sort((a, b) => (a.timestamp as number) - (b.timestamp as number));

				for (const entry of newEntries) {
					const ts = entry.timestamp as number;
					const eventKey = buildEventKey(entry);
					rememberSeenKey(state.seenErrorKeys, eventKey);
					state.errorBaselineTimestamp = Math.max(state.errorBaselineTimestamp, ts);

					const msg = `🚨 *Heat Pump Malfunction!*\nAn error was registered on the heat pump:\n\n*Code:* ${entry.code}\n*Error:* ${entry.beschreibung}\n*Date:* ${entry.datum}`;
					const pending = createPendingAlarm(eventKey, ts, msg, configuredChannels, false);
					enqueueAlarmBounded(adapter, 'error', state.errorQueue, pending, droppedTs => {
						state.highestSettledErrorTimestamp = Math.max(
							state.highestSettledErrorTimestamp ?? 0,
							droppedTs,
						);
					});
				}
			}
		}
	}

	if (state.errorQueue.length === 0) {
		return;
	}

	const workerPromise = triggerDeliveryWorker(adapter);
	if (options.awaitDelivery !== false) {
		await workerPromise;
	}
}

/**
 * Überwacht den Abschalt-Speicher gezielt auf kritische Störungen und Durchfluss-Probleme,
 * initialisiert auch bei leerer Historie `[]`, unterscheidet gleichzeitige Ereignisse per Verbundschlüssel
 * und verarbeitet ausstehende Zustellungen über den serialisierten Hintergrund-Worker.
 *
 * @param adapter - Die erweiterte Adapter-Instanz.
 * @param oldOutageVal - Der vorherige State der Abschaltungen (JSON).
 * @param newOutageVal - Der neue State der Abschaltungen (JSON).
 * @param options - Optionale Ausführungssteuerung (z. B. `awaitDelivery: false` für nicht-blockierendes Polling).
 */
export async function checkAndSendOutageNotifications(
	adapter: LuxtronikAdapter,
	oldOutageVal: string | undefined,
	newOutageVal: string | undefined,
	options: NotificationCheckOptions = {},
): Promise<void> {
	const state = getNotificationState(adapter);
	const configuredChannels = getConfiguredNotificationChannels(adapter);

	if (newOutageVal !== undefined) {
		const newList = safeParse<ErrorHistoryEntry[]>(newOutageVal);
		if (Array.isArray(newList)) {
			// Initialisierung beim ersten gültigen Snapshot — ausdrücklich auch bei leerer Historie `[]`
			if (!state.outageInitialized) {
				state.outageInitialized = true;
				if (adapter.lastKnownOutageTimestamp !== undefined && adapter.lastKnownOutageTimestamp !== null) {
					state.outageBaselineTimestamp = adapter.lastKnownOutageTimestamp;
					state.highestSettledOutageTimestamp = adapter.lastKnownOutageTimestamp;
				} else {
					let maxTs = 0;
					for (const entry of newList) {
						if (entry && typeof entry.timestamp === 'number' && Number.isFinite(entry.timestamp)) {
							rememberSeenKey(state.seenOutageKeys, buildEventKey(entry));
							if (entry.timestamp > maxTs) {
								maxTs = entry.timestamp;
							}
						}
					}
					state.outageBaselineTimestamp = maxTs;
					if (maxTs > 0) {
						adapter.lastKnownOutageTimestamp = maxTs;
						state.highestSettledOutageTimestamp = maxTs;
					}
					writeLog(
						`Outage monitoring initialized (${newList.length === 0 ? 'empty history' : `baseline ${maxTs}`}).`,
						'debug',
						adapter,
					);
					return;
				}
			}

			const shouldScanNew = newOutageVal !== oldOutageVal || state.outageQueue.length === 0;
			if (shouldScanNew && newList.length > 0) {
				const baseline = Math.max(adapter.lastKnownOutageTimestamp ?? 0, state.outageBaselineTimestamp);
				const newEntries = newList
					.filter(entry => {
						if (!entry || typeof entry.timestamp !== 'number' || !Number.isFinite(entry.timestamp)) {
							return false;
						}
						if (entry.timestamp < baseline) {
							return false;
						}
						return !state.seenOutageKeys.has(buildEventKey(entry));
					})
					.sort((a, b) => (a.timestamp as number) - (b.timestamp as number));

				for (const entry of newEntries) {
					const ts = entry.timestamp as number;
					const eventKey = buildEventKey(entry);
					rememberSeenKey(state.seenOutageKeys, eventKey);
					state.outageBaselineTimestamp = Math.max(state.outageBaselineTimestamp, ts);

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

					const pending = createPendingAlarm(eventKey, ts, msg, configuredChannels, !isMalfunction);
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
		const workerPromise = triggerDeliveryWorker(adapter);
		if (options.awaitDelivery !== false) {
			await workerPromise;
		}
		return;
	}

	adapter.lastKnownOutageTimestamp = computeCommittedWatermark(
		adapter.lastKnownOutageTimestamp,
		state.highestSettledOutageTimestamp,
		state.outageQueue,
	);
}

/**
 * Sendet eine Benachrichtigung über ein neues Firmware-Update (Glocke und/oder Telegram)
 * mit isolierter Kanalbehandlung und Antwortprüfung und liefert das strukturierte Ergebnis zurück.
 *
 * @param adapter - Die erweiterte Adapter-Instanz.
 * @param message - Der Nachrichtentext.
 * @param channels - Optionale Teilmenge von Kanälen (z. B. nur noch nicht bestätigte Kanäle).
 * @returns Strukturiertes Zustellergebnis pro Kanal.
 */
export async function sendUpdateNotification(
	adapter: LuxtronikAdapter,
	message: string,
	channels?: NotificationChannel[],
): Promise<NotificationDispatchResult> {
	const config = adapter.config as unknown as Record<string, unknown>;
	return dispatchNotification(adapter, message, {
		channels,
		category: 'lwpSystem',
		allowBell: config.update_check_notification === true,
		allowTelegram: config.update_check_telegram === true,
	});
}
