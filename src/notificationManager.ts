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
	/** Optional language-independent event key produced by `virtualStates.ts` */
	eventKey?: string;
	/** Optional domain tag (`'error'` or `'outage'`) */
	domain?: 'error' | 'outage';
}

/** Verfügbare Benachrichtigungskanäle des Adapters. */
export type NotificationChannel = 'notification_center' | 'telegram';
/** Zustellstatus eines einzelnen Kanals. */
export type ChannelDeliveryStatus = 'confirmed' | 'accepted_unconfirmed' | 'failed';

/** Fehler- oder Ausstandsdetails für einen nicht bestätigten Kanal. */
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

/** Strukturiertes Ergebnis eines Benachrichtigungsversands über alle angefragten Kanäle. */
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

/** Optionen für die Alarmprüfung (z. B. Entkopplung vom Polling-Zyklus). */
export interface NotificationCheckOptions {
	/** Wenn false, kehrt der Aufruf direkt nach dem Einreihen zurück und liefert im Hintergrund aus (Standard: true) */
	awaitDelivery?: boolean;
}

/** Strukturierter Diagnose-Snapshot des Notification-Managers für UI, Diagnosekarten und Tests. */
export interface NotificationDiagnosticsSnapshot {
	/** Aktuell konfigurierte und aktive Benachrichtigungskanäle */
	configuredChannels: NotificationChannel[];
	/** Anzahl ausstehender Fehler-Alarme in der Queue */
	errorQueueLength: number;
	/** Anzahl ausstehender Abschaltungs-Alarme in der Queue */
	outageQueueLength: number;
	/** Gesamtlänge aller ausstehenden Alarme */
	totalQueueLength: number;
	/** True, solange der Hintergrund-Worker aktuell zustellt */
	workerRunning: boolean;
	/** Frühester Zeitpunkt für den nächsten fälligen Retry in Unix-ms oder null */
	nextRetryAt: number | null;
	/** Gesamtanzahl vollständig oder teilweise bestätigter Kanalzustellungen seit Start */
	confirmedDeliveries: number;
	/** Kanäle mit mindestens einer bestätigten Zustellung in dieser Sitzung */
	confirmedChannels: NotificationChannel[];
	/** Anzahl wegen Queue-Überlauf verworfener Aufträge */
	droppedOverflowCount: number;
	/** Anzahl nach `MAX_DELIVERY_RETRIES` aufgegebener Aufträge */
	givenUpCount: number;
	/** Zeitpunkt der letzten bestätigten Zustellung in Unix-ms oder null */
	lastConfirmedAt: number | null;
	/** Zeitpunkt des letzten Zustellfehlers in Unix-ms oder null */
	lastErrorAt: number | null;
	/** Letzte Fehlermeldung oder null */
	lastError: string | null;
	/** Ob der Manager für den Shutdown gesperrt ist */
	shuttingDown: boolean;
	/** Zeitstempel dieses Snapshots in Unix-ms */
	updatedAt: number;
}

/** State-ID für die strukturierte Diagnose-Publikation des Notification-Managers. */
export const NOTIFICATION_STATUS_STATE_ID = 'Information.12_SystemInfo.notification_status_json';

interface PendingAlarmDelivery {
	eventKey: string;
	timestamp: number;
	message: string;
	channelStatus: Partial<Record<NotificationChannel, ChannelDeliveryStatus | 'pending'>>;
	confirmedChannels: NotificationChannel[];
	attempts: number;
	/** Frühester Zeitpunkt (Unix-ms), zu dem der nächste Zustellversuch für diesen Auftrag erfolgen darf */
	nextAttemptAt: number;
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
	activeWorker: Promise<void> | null;
	retryTimer: ioBroker.Timeout | undefined;
	retryFallbackSignal: AbortSignal | null;
	retryFallbackListener: (() => void) | null;
	abortController: AbortController;
	confirmedDeliveries: number;
	confirmedChannelsSet: Set<NotificationChannel>;
	droppedOverflowCount: number;
	givenUpCount: number;
	lastConfirmedAt: number | null;
	lastErrorAt: number | null;
	lastError: string | null;
	lastPublishedDiagFingerprint: string;
}

/** Typ-Erweiterung für `AbortSignal.timeout()` als Fallback bei minimalen Test-Mocks ohne `adapter.setTimeout`. */
type AbortSignalWithTimeout = typeof AbortSignal & {
	timeout?: (milliseconds: number) => AbortSignal;
};

const MAX_DELIVERY_RETRIES = 3;
const MAX_PENDING_QUEUE_SIZE = 20;
const MAX_SEEN_EVENT_KEYS = 200;
const FLOW_COOLDOWN_MS = 60 * 60 * 1000;
const DEFAULT_TELEGRAM_TIMEOUT_MS = 10_000;
const DEFAULT_NOTIFICATION_CENTER_TIMEOUT_MS = 10_000;
const DEFAULT_RETRY_BASE_BACKOFF_MS = 15_000;
const MAX_RETRY_BACKOFF_MS = 120_000;

/** Ausstehende Alarm-Warteschlangen je Adapter-Instanz (Compact-Mode-isoliert) */
const notificationStateByAdapter = new WeakMap<LuxtronikAdapter, AdapterNotificationState>();
/** Instanzen im Shutdown (blockieren neue Worker-/Retry-Starts) */
const shuttingDownAdapters = new WeakSet<LuxtronikAdapter>();

// =========================================================
// HELPER FUNCTIONS
// =========================================================

/**
 * Löscht einen eventuell geplanten Retry-Timer einer Adapter-Instanz sauber.
 *
 * @param adapter - Die erweiterte Adapter-Instanz.
 * @param state - Interner Benachrichtigungszustand.
 */
function clearRetryTimer(adapter: LuxtronikAdapter, state: AdapterNotificationState): void {
	if (state.retryTimer !== undefined) {
		if (typeof adapter.clearTimeout === 'function') {
			try {
				adapter.clearTimeout(state.retryTimer);
			} catch {
				// Adapter bereits im Shutdown
			}
		}
		state.retryTimer = undefined;
	}
	if (state.retryFallbackSignal !== null && state.retryFallbackListener !== null) {
		state.retryFallbackSignal.removeEventListener('abort', state.retryFallbackListener);
		state.retryFallbackSignal = null;
		state.retryFallbackListener = null;
	}
}

/**
 * Liefert den internen Zustellstatus inklusive Warteschlangen für eine Adapter-Instanz.
 *
 * @param adapter - Die erweiterte Adapter-Instanz.
 * @returns Instanzisolierter Benachrichtigungszustand.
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
			activeWorker: null,
			retryTimer: undefined,
			retryFallbackSignal: null,
			retryFallbackListener: null,
			abortController: new AbortController(),
			confirmedDeliveries: 0,
			confirmedChannelsSet: new Set<NotificationChannel>(),
			droppedOverflowCount: 0,
			givenUpCount: 0,
			lastConfirmedAt: null,
			lastErrorAt: null,
			lastError: null,
			lastPublishedDiagFingerprint: '',
		};
		notificationStateByAdapter.set(adapter, state);
	}
	return state;
}

/**
 * Bricht laufende Alarm-Zustellungen und geplante Retries einer Adapter-Instanz kontrolliert ab
 * und sperrt neue Worker-Starts während `onUnload()`.
 *
 * @param adapter - Die beendete Adapter-Instanz.
 */
export function prepareNotificationShutdown(adapter: LuxtronikAdapter): void {
	shuttingDownAdapters.add(adapter);
	const state = notificationStateByAdapter.get(adapter);
	if (!state) {
		return;
	}
	clearRetryTimer(adapter, state);
	if (!state.abortController.signal.aborted) {
		try {
			state.abortController.abort(new Error('Notification delivery aborted due to adapter shutdown.'));
		} catch {
			// Bereits abgebrochen
		}
	}
}

/**
 * Hebt eine vorherige Shutdown-Sperre beim Adapterstart wieder auf.
 *
 * @param adapter - Die startende Adapter-Instanz.
 */
export function resetNotificationShutdownState(adapter: LuxtronikAdapter): void {
	shuttingDownAdapters.delete(adapter);
}

/**
 * Setzt ausstehende Alarm-Warteschlangen einer Adapter-Instanz sauber zurück und bricht
 * eventuell laufende Zustell-Worker sowie Retry-Timer kontrolliert ab (z. B. für Tests oder Shutdown).
 *
 * @param adapter - Die erweiterte Adapter-Instanz.
 */
export function resetNotificationState(adapter: LuxtronikAdapter): void {
	const existing = notificationStateByAdapter.get(adapter);
	if (existing) {
		clearRetryTimer(adapter, existing);
		if (!existing.abortController.signal.aborted) {
			try {
				existing.abortController.abort(new Error('Notification state reset.'));
			} catch {
				// Bereits abgebrochen
			}
		}
	}
	notificationStateByAdapter.delete(adapter);
	shuttingDownAdapters.delete(adapter);
}

/**
 * Wartet auf den Abschluss eines eventuell laufenden Hintergrund-Zustellprozesses einer Adapter-Instanz.
 *
 * @param adapter - Die erweiterte Adapter-Instanz.
 */
export async function flushPendingNotifications(adapter: LuxtronikAdapter): Promise<void> {
	const state = notificationStateByAdapter.get(adapter);
	if (state?.activeWorker) {
		await state.activeWorker;
	}
}

/**
 * Parst einen JSON-String typsicher und liefert bei Fehlern null.
 *
 * @param value - Zu parsender JSON-String.
 * @returns Geparstes Objekt oder null.
 */
function safeParse<T>(value: string): T | null {
	try {
		return JSON.parse(value) as T;
	} catch {
		return null;
	}
}

/**
 * Erzeugt eine möglichst sprachunabhängige, stabile Ereigniskennung.
 * Verwendet vorrangig `entry.eventKey` (aus `virtualStates.ts`), danach `${kind}:${code}:${ts}`
 * und greift nur ohne gültigen numerischen Code auf die Beschreibung zurück.
 *
 * @param entry - Der Historien-Eintrag.
 * @param kind - Fachliche Domäne (`'error'` oder `'outage'`).
 * @returns Stabile, sprachunabhängige Ereigniskennung.
 */
function buildEventKey(entry: ErrorHistoryEntry, kind: 'error' | 'outage'): string {
	if (typeof entry.eventKey === 'string' && entry.eventKey.trim() !== '') {
		return entry.eventKey.trim();
	}
	const ts =
		typeof entry.timestamp === 'number' && Number.isFinite(entry.timestamp) ? Math.floor(entry.timestamp) : 0;
	const hasNumericCode = typeof entry.code === 'number' && Number.isFinite(entry.code);
	if (hasNumericCode && ts > 0) {
		return `${kind}:${entry.code}:${ts}`;
	}
	const codeStr = hasNumericCode ? String(entry.code) : String(entry.code ?? '');
	const desc = typeof entry.beschreibung === 'string' ? entry.beschreibung.trim().toLowerCase() : '';
	return `${kind}:${codeStr}:${ts}:${desc}`;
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
 * Löst eine konfigurierte Telegram-Instanz auf oder liefert null bei leerem Wert / `'none'`.
 *
 * @param rawInstance - Roher `telegram_instance`-Wert aus der Adapter-Konfiguration.
 * @returns Bereinigte Instanz-ID oder null.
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
 * Ermittelt das Timeout für Telegram-Zustellbestätigungen in Millisekunden.
 *
 * @param adapter - Die erweiterte Adapter-Instanz.
 * @returns Timeout in Millisekunden (Standard: `10 000 ms`).
 */
function getTelegramTimeoutMs(adapter: LuxtronikAdapter): number {
	const raw = adapter.config.telegram_timeout_ms;
	if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 50 && raw <= 60_000) {
		return Math.round(raw);
	}
	return DEFAULT_TELEGRAM_TIMEOUT_MS;
}

/**
 * Ermittelt das Timeout für ioBroker-Notification-Center-Aufrufe in Millisekunden.
 *
 * @param adapter - Die erweiterte Adapter-Instanz.
 * @returns Timeout in Millisekunden (Standard: `10 000 ms`).
 */
function getNotificationCenterTimeoutMs(adapter: LuxtronikAdapter): number {
	const raw = adapter.config.notification_center_timeout_ms;
	if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 50 && raw <= 60_000) {
		return Math.round(raw);
	}
	return DEFAULT_NOTIFICATION_CENTER_TIMEOUT_MS;
}

/**
 * Berechnet die begrenzte exponentielle Retry-Wartezeit je Auftrag (Standard: 15s, 30s, 60s).
 *
 * @param adapter - Die erweiterte Adapter-Instanz.
 * @param attemptNumber - Bisherige Fehlversuchsnummer (`1..MAX_DELIVERY_RETRIES`).
 * @returns Backoff-Wartezeit in Millisekunden.
 */
function computeRetryBackoffMs(adapter: LuxtronikAdapter, attemptNumber: number): number {
	const rawBase = adapter.config.notification_retry_base_ms;
	const baseMs =
		typeof rawBase === 'number' && Number.isFinite(rawBase) && rawBase >= 0 && rawBase <= MAX_RETRY_BACKOFF_MS
			? Math.round(rawBase)
			: DEFAULT_RETRY_BASE_BACKOFF_MS;
	if (baseMs === 0) {
		return 0;
	}
	const exponent = Math.max(0, Math.min(attemptNumber - 1, 4));
	return Math.min(MAX_RETRY_BACKOFF_MS, baseMs * Math.pow(2, exponent));
}

/**
 * Ermittelt die aktuell aktivierten Alarm-Kanäle der Adapter-Konfiguration.
 *
 * @param adapter - Die erweiterte Adapter-Instanz.
 * @param allowBell - Override für Notification Center (Standard: `config.notification_bell === true`).
 * @param allowTelegram - Override für Telegram (Standard: `config.telegram_enabled === true`).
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
 * Ermittelt den frühesten geplanten Retry-Zeitpunkt über beide Warteschlangen hinweg.
 *
 * @param state - Interner Benachrichtigungszustand.
 * @returns Frühester `nextAttemptAt` (> 0) oder null.
 */
function findEarliestNextRetryAt(state: AdapterNotificationState): number | null {
	let earliest: number | null = null;
	for (const item of [...state.errorQueue, ...state.outageQueue]) {
		if (item.nextAttemptAt > 0 && (earliest === null || item.nextAttemptAt < earliest)) {
			earliest = item.nextAttemptAt;
		}
	}
	return earliest;
}

/**
 * Liefert den aktuellen Diagnose-Snapshot über Queue-Länge, bestätigte Kanäle, Fehler und verworfene Aufträge.
 *
 * @param adapter - Die erweiterte Adapter-Instanz.
 * @returns Aktueller `NotificationDiagnosticsSnapshot`.
 */
export function getNotificationDiagnostics(adapter: LuxtronikAdapter): NotificationDiagnosticsSnapshot {
	const state = notificationStateByAdapter.get(adapter);
	const configuredChannels = getConfiguredNotificationChannels(adapter);
	const errorQueueLength = state?.errorQueue.length ?? 0;
	const outageQueueLength = state?.outageQueue.length ?? 0;
	return {
		configuredChannels,
		errorQueueLength,
		outageQueueLength,
		totalQueueLength: errorQueueLength + outageQueueLength,
		workerRunning: Boolean(state?.activeWorker),
		nextRetryAt: state ? findEarliestNextRetryAt(state) : null,
		confirmedDeliveries: state?.confirmedDeliveries ?? 0,
		confirmedChannels: state ? Array.from(state.confirmedChannelsSet) : [],
		droppedOverflowCount: state?.droppedOverflowCount ?? 0,
		givenUpCount: state?.givenUpCount ?? 0,
		lastConfirmedAt: state?.lastConfirmedAt ?? null,
		lastErrorAt: state?.lastErrorAt ?? null,
		lastError: state?.lastError ?? null,
		shuttingDown: shuttingDownAdapters.has(adapter),
		updatedAt: Date.now(),
	};
}

/**
 * Publiziert den aktuellen Diagnose-Snapshot best-effort in `Information.12_SystemInfo.notification_status_json`.
 *
 * @param adapter - Die erweiterte Adapter-Instanz.
 */
async function publishNotificationDiagnostics(adapter: LuxtronikAdapter): Promise<void> {
	if (shuttingDownAdapters.has(adapter) || typeof adapter.setStateChangedAsync !== 'function') {
		return;
	}
	const state = notificationStateByAdapter.get(adapter);
	const snapshot = getNotificationDiagnostics(adapter);
	const { updatedAt: _ignoredTs, ...stablePayload } = snapshot;
	const fingerprint = JSON.stringify(stablePayload);

	if (state && state.lastPublishedDiagFingerprint === fingerprint) {
		return;
	}
	if (state) {
		state.lastPublishedDiagFingerprint = fingerprint;
	}

	try {
		if (typeof adapter.setObjectNotExistsAsync === 'function') {
			await adapter.setObjectNotExistsAsync(NOTIFICATION_STATUS_STATE_ID, {
				type: 'state',
				common: {
					name: { en: 'Notification delivery diagnostics (JSON)', de: 'Alarm-Zustellungsdiagnose (JSON)' },
					type: 'string',
					role: 'json',
					read: true,
					write: false,
				},
				native: {},
			});
		}
		await adapter.setStateChangedAsync(NOTIFICATION_STATUS_STATE_ID, {
			val: JSON.stringify(snapshot),
			ack: true,
		});
	} catch {
		// Diagnose-State ist best-effort und darf Alarmierung nie blockieren
	}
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
 * Sendet eine Nachricht an das ioBroker Notification Center mit eigener Fristabsicherung (`adapter.setTimeout`)
 * und `AbortSignal`, sodass ein dauerhaft hängendes Notification Center den Zustell-Worker niemals blockiert.
 *
 * @param adapter - Die erweiterte Adapter-Instanz.
 * @param category - Benachrichtigungskategorie (`'lwpError'` oder `'lwpSystem'`).
 * @param message - Nachrichtentext.
 * @param signal - Optionales Shutdown-Abbruchsignal.
 * @returns Zustellstatus (`confirmed`, `accepted_unconfirmed` oder `failed`).
 */
async function sendNotificationCenterWithConfirmation(
	adapter: LuxtronikAdapter,
	category: 'lwpError' | 'lwpSystem',
	message: string,
	signal?: AbortSignal,
): Promise<{ status: ChannelDeliveryStatus; error?: string }> {
	if (signal?.aborted) {
		return { status: 'accepted_unconfirmed', error: 'Notification Center delivery aborted due to shutdown' };
	}
	if (typeof adapter.registerNotification !== 'function') {
		return { status: 'failed', error: 'ioBroker notification center unavailable' };
	}

	const timeoutMs = getNotificationCenterTimeoutMs(adapter);
	const abortSignalWithTimeout = AbortSignal as AbortSignalWithTimeout;
	let timeoutHandle: ioBroker.Timeout | undefined;
	let fallbackTimeoutSignal: AbortSignal | null = null;
	let onFallbackTimeout: (() => void) | null = null;
	let onAbort: (() => void) | null = null;

	const cleanup = (): void => {
		if (timeoutHandle !== undefined) {
			if (typeof adapter.clearTimeout === 'function') {
				try {
					adapter.clearTimeout(timeoutHandle);
				} catch {
					// Adapter im Shutdown
				}
			}
			timeoutHandle = undefined;
		}
		if (fallbackTimeoutSignal !== null && onFallbackTimeout !== null) {
			fallbackTimeoutSignal.removeEventListener('abort', onFallbackTimeout);
			fallbackTimeoutSignal = null;
			onFallbackTimeout = null;
		}
		if (signal && onAbort) {
			signal.removeEventListener('abort', onAbort);
			onAbort = null;
		}
	};

	return new Promise<{ status: ChannelDeliveryStatus; error?: string }>(resolve => {
		let settled = false;
		const finish = (outcome: { status: ChannelDeliveryStatus; error?: string }): void => {
			if (settled) {
				return;
			}
			settled = true;
			cleanup();
			resolve(outcome);
		};

		const onTimeout = (): void => {
			finish({
				status: 'accepted_unconfirmed',
				error: `Notification Center call timed out after ${timeoutMs}ms`,
			});
		};

		onAbort = (): void => {
			finish({
				status: 'accepted_unconfirmed',
				error: 'Notification Center delivery aborted due to shutdown',
			});
		};

		if (signal) {
			signal.addEventListener('abort', onAbort, { once: true });
		}

		if (typeof adapter.setTimeout === 'function') {
			timeoutHandle = adapter.setTimeout(onTimeout, timeoutMs);
		}
		if (timeoutHandle === undefined && typeof abortSignalWithTimeout.timeout === 'function') {
			fallbackTimeoutSignal = abortSignalWithTimeout.timeout(timeoutMs);
			onFallbackTimeout = onTimeout;
			fallbackTimeoutSignal.addEventListener('abort', onFallbackTimeout, { once: true });
		}

		try {
			void Promise.resolve(adapter.registerNotification('luxtronik2-controller', category, message)).then(
				() => finish({ status: 'confirmed' }),
				(err: unknown) => {
					const msg = err instanceof Error ? err.message : String(err);
					finish({ status: 'failed', error: msg });
				},
			);
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : String(err);
			finish({ status: 'failed', error: msg });
		}
	});
}

/**
 * Sendet eine Telegram-Nachricht über `sendToAsync` oder `sendTo`-Callback mit ioBroker-Timeout
 * (`adapter.setTimeout`) und `AbortSignal` und prüft die Rückmeldung auf eine tatsächliche Zustellbestätigung.
 *
 * @param adapter - Die erweiterte Adapter-Instanz.
 * @param telegramInstance - Ziel-Instanz (z. B. `telegram.0`).
 * @param sendObj - Telegram-Payload.
 * @param signal - Optionales Shutdown-Abbruchsignal.
 * @returns Zustellstatus (`confirmed`, `accepted_unconfirmed` oder `failed`).
 */
async function sendTelegramWithConfirmation(
	adapter: LuxtronikAdapter,
	telegramInstance: string,
	sendObj: Record<string, unknown>,
	signal?: AbortSignal,
): Promise<{ status: ChannelDeliveryStatus; error?: string }> {
	if (signal?.aborted) {
		return { status: 'accepted_unconfirmed', error: 'Telegram delivery aborted due to shutdown' };
	}

	const timeoutMs = getTelegramTimeoutMs(adapter);
	const abortSignalWithTimeout = AbortSignal as AbortSignalWithTimeout;
	let timeoutHandle: ioBroker.Timeout | undefined;
	let fallbackTimeoutSignal: AbortSignal | null = null;
	let onFallbackTimeout: (() => void) | null = null;
	let onAbort: (() => void) | null = null;

	const cleanup = (): void => {
		if (timeoutHandle !== undefined) {
			if (typeof adapter.clearTimeout === 'function') {
				try {
					adapter.clearTimeout(timeoutHandle);
				} catch {
					// Adapter im Shutdown
				}
			}
			timeoutHandle = undefined;
		}
		if (fallbackTimeoutSignal !== null && onFallbackTimeout !== null) {
			fallbackTimeoutSignal.removeEventListener('abort', onFallbackTimeout);
			fallbackTimeoutSignal = null;
			onFallbackTimeout = null;
		}
		if (signal && onAbort) {
			signal.removeEventListener('abort', onAbort);
			onAbort = null;
		}
	};

	return new Promise<{ status: ChannelDeliveryStatus; error?: string }>(resolve => {
		let settled = false;
		const finish = (outcome: { status: ChannelDeliveryStatus; error?: string }): void => {
			if (settled) {
				return;
			}
			settled = true;
			cleanup();
			resolve(outcome);
		};

		const onTimeout = (): void => {
			finish({
				status: 'accepted_unconfirmed',
				error: `Telegram send request accepted, but no delivery confirmation received within ${timeoutMs}ms`,
			});
		};

		onAbort = (): void => {
			finish({
				status: 'accepted_unconfirmed',
				error: 'Telegram delivery aborted due to shutdown',
			});
		};

		if (signal) {
			signal.addEventListener('abort', onAbort, { once: true });
		}

		if (typeof adapter.setTimeout === 'function') {
			timeoutHandle = adapter.setTimeout(onTimeout, timeoutMs);
			if (timeoutHandle === undefined) {
				finish({
					status: 'accepted_unconfirmed',
					error: 'Adapter timer unavailable; Telegram delivery unconfirmed',
				});
				return;
			}
		} else if (typeof abortSignalWithTimeout.timeout === 'function') {
			fallbackTimeoutSignal = abortSignalWithTimeout.timeout(timeoutMs);
			onFallbackTimeout = onTimeout;
			fallbackTimeoutSignal.addEventListener('abort', onFallbackTimeout, { once: true });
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
 * Sendet eine Nachricht isoliert und parallel über die angeforderten Kanäle mit eigener Frist je Kanal.
 *
 * @param adapter - Die erweiterte Adapter-Instanz.
 * @param message - Nachrichtentext.
 * @param options - Optionale Kanalfilter, Kategorie, Konfig-Overrides und `AbortSignal`.
 * @param options.channels - Explizite Teilmenge von Kanälen.
 * @param options.category - Notification-Center-Kategorie (`'lwpError'` oder `'lwpSystem'`).
 * @param options.allowBell - Override für Notification Center.
 * @param options.allowTelegram - Override für Telegram.
 * @param options.signal - Optionales Shutdown-Abbruchsignal.
 * @returns Strukturiertes Zustellergebnis pro Kanal.
 */
async function dispatchNotification(
	adapter: LuxtronikAdapter,
	message: string,
	options: {
		channels?: NotificationChannel[];
		category?: 'lwpError' | 'lwpSystem';
		allowBell?: boolean;
		allowTelegram?: boolean;
		signal?: AbortSignal;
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

	// 1. ioBroker Notification Center (isoliert, parallel & mit eigener Zeitfrist)
	if (targetChannels.includes('notification_center')) {
		result.attempted.push('notification_center');
		tasks.push(
			(async () => {
				const outcome = await sendNotificationCenterWithConfirmation(
					adapter,
					category,
					message,
					options.signal,
				);
				if (outcome.status === 'confirmed') {
					writeLog('Notification confirmed by ioBroker notification center.', 'info', adapter);
					result.confirmed.push('notification_center');
					result.confirmedLabels.push('Notification Center');
				} else if (outcome.status === 'accepted_unconfirmed') {
					writeLog(
						`ioBroker notification center delivery unconfirmed: ${outcome.error ?? 'timeout'}`,
						'warn',
						adapter,
					);
					result.unconfirmed.push({
						channel: 'notification_center',
						label: 'Notification Center',
						status: 'accepted_unconfirmed',
						error: outcome.error ?? 'unconfirmed',
					});
				} else {
					const errText = outcome.error ?? 'unknown error';
					writeLog(
						`Failed to send notification to ioBroker notification center: ${errText}`,
						typeof adapter.registerNotification === 'function' ? 'error' : 'warn',
						adapter,
					);
					result.failed.push({
						channel: 'notification_center',
						label: 'Notification Center',
						status: 'failed',
						error: errText,
					});
				}
			})(),
		);
	}

	// 2. Telegram (isoliert, mit strikter Antwortprüfung, Timeout & AbortSignal)
	const telegramInstance = getValidTelegramInstance(config.telegram_instance);
	if (targetChannels.includes('telegram') && telegramInstance) {
		result.attempted.push('telegram');
		tasks.push(
			(async () => {
				const sendObj: Record<string, unknown> = { text: message };
				const rawReceiver = config.telegram_receiver;
				const receiver = typeof rawReceiver === 'string' ? rawReceiver.trim() : '';

				if (receiver) {
					if (/^-?\d+$/.test(receiver)) {
						sendObj.chatId = Number(receiver);
					} else {
						sendObj.user = receiver;
					}
				}

				const outcome = await sendTelegramWithConfirmation(adapter, telegramInstance, sendObj, options.signal);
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
 * Erstellt einen neuen Warteschlangen-Eintrag mit stabiler Ereigniskennung und kanalbezogenem Status.
 *
 * @param eventKey - Sprachunabhängige Ereigniskennung.
 * @param timestamp - Unix-Zeitstempel des Alarms.
 * @param message - Nachrichtentext.
 * @param configuredChannels - Aktuell konfigurierte Kanäle.
 * @param isFlowOutage - True bei Durchfluss-Warnungen (60-Minuten-Cooldown).
 * @returns Initialisierter Warteschlangen-Eintrag (sofort fällig: `nextAttemptAt = 0`).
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
		nextAttemptAt: 0,
		isFlowOutage,
	};
}

/**
 * Reiht einen neuen Alarm unter Einhaltung der maximalen Warteschlangengröße ein.
 *
 * @param adapter - Die erweiterte Adapter-Instanz.
 * @param state - Interner Benachrichtigungszustand.
 * @param kind - Art des Alarms (`'error'` oder `'outage'`).
 * @param queue - Ziel-Warteschlange.
 * @param entry - Neuer Alarm-Eintrag.
 * @param onDroppedOverflow - Callback bei Verdrängung des ältesten Eintrags wegen Überlauf.
 */
function enqueueAlarmBounded(
	adapter: LuxtronikAdapter,
	state: AdapterNotificationState,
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
			state.droppedOverflowCount += 1;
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
 * Plant einen einzelnen kompakten Retry-Timer über `adapter.setTimeout()` auf den frühesten `nextAttemptAt`
 * ausstehender Aufträge.
 *
 * @param adapter - Die erweiterte Adapter-Instanz.
 * @param state - Interner Benachrichtigungszustand.
 * @param onDue - Callback beim Erreichen des frühesten Retry-Zeitpunkts.
 */
function scheduleNextRetryTimer(adapter: LuxtronikAdapter, state: AdapterNotificationState, onDue: () => void): void {
	clearRetryTimer(adapter, state);
	if (shuttingDownAdapters.has(adapter) || state.abortController.signal.aborted) {
		return;
	}

	const earliest = findEarliestNextRetryAt(state);
	if (earliest === null) {
		return;
	}

	const delayMs = Math.max(50, earliest - Date.now());
	const fire = (): void => {
		state.retryTimer = undefined;
		if (state.retryFallbackSignal !== null && state.retryFallbackListener !== null) {
			state.retryFallbackSignal.removeEventListener('abort', state.retryFallbackListener);
			state.retryFallbackSignal = null;
			state.retryFallbackListener = null;
		}
		if (
			!shuttingDownAdapters.has(adapter) &&
			!state.abortController.signal.aborted &&
			notificationStateByAdapter.get(adapter) === state
		) {
			onDue();
		}
	};

	if (typeof adapter.setTimeout === 'function') {
		const handle = adapter.setTimeout(fire, delayMs);
		if (handle !== undefined) {
			state.retryTimer = handle;
			return;
		}
	}

	const abortSignalWithTimeout = AbortSignal as AbortSignalWithTimeout;
	if (typeof abortSignalWithTimeout.timeout === 'function') {
		const fallbackSignal = abortSignalWithTimeout.timeout(delayMs);
		state.retryFallbackSignal = fallbackSignal;
		state.retryFallbackListener = fire;
		fallbackSignal.addEventListener('abort', fire, { once: true });
	}
}

/**
 * Verarbeitet alle aktuell fälligen Einträge (`item.nextAttemptAt <= nowMs`) einer Alarm-Warteschlange:
 * - Wiederholt nur noch nicht bestätigte Kanäle.
 * - Setzt bei Teilfehlern `item.nextAttemptAt` mit begrenztem Backoff statt sofortigem Doppelversuch.
 * - Beachtet Shutdown-/Reset-Abbruchsignale zwischen und während Zustellungen.
 *
 * @param adapter - Die erweiterte Adapter-Instanz.
 * @param state - Interner Benachrichtigungszustand.
 * @param kind - Art des Alarms (`'error'` oder `'outage'`).
 * @param queue - Aktuelle Warteschlange.
 * @param nowMs - Aktueller Zeitstempel in Unix-Millisekunden.
 * @param hooks - Callbacks für Ersterfolg und Abschluss eines Alarms.
 * @param hooks.onFirstConfirmedDelivery - Wird bei neuer Kanalbestätigung eines Alarms aufgerufen.
 * @param hooks.onSettled - Wird aufgerufen, wenn ein Alarm vollständig zugestellt oder aufgegeben wurde.
 */
async function processAlarmQueuePass(
	adapter: LuxtronikAdapter,
	state: AdapterNotificationState,
	kind: 'error' | 'outage',
	queue: PendingAlarmDelivery[],
	nowMs: number,
	hooks: {
		onFirstConfirmedDelivery?: (item: PendingAlarmDelivery) => void;
		onSettled: (item: PendingAlarmDelivery) => void;
	},
): Promise<void> {
	const dueItems = queue.filter(item => item.nextAttemptAt <= nowMs);
	const configuredNow = getConfiguredNotificationChannels(adapter);

	const removeFromQueue = (target: PendingAlarmDelivery): void => {
		const idx = queue.indexOf(target);
		if (idx !== -1) {
			queue.splice(idx, 1);
		}
	};

	for (const item of dueItems) {
		if (
			shuttingDownAdapters.has(adapter) ||
			state.abortController.signal.aborted ||
			notificationStateByAdapter.get(adapter) !== state ||
			!queue.includes(item)
		) {
			break;
		}

		// Durchfluss-Cooldown für noch komplett unbestätigte Durchfluss-Alarme prüfen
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

		// Aktive, noch nicht bestätigte Kanäle ansteuern (bei Kanalwechsel neu aktivierte Kanäle sauber mitnehmen)
		const channelsToTry = configuredNow.filter(ch => item.channelStatus[ch] !== 'confirmed');

		if (channelsToTry.length === 0) {
			removeFromQueue(item);
			hooks.onSettled(item);
			continue;
		}

		const dispatchResult = await dispatchNotification(adapter, item.message, {
			channels: channelsToTry,
			category: 'lwpError',
			signal: state.abortController.signal,
		});

		if (
			shuttingDownAdapters.has(adapter) ||
			state.abortController.signal.aborted ||
			notificationStateByAdapter.get(adapter) !== state
		) {
			break;
		}

		for (const ch of dispatchResult.confirmed) {
			item.channelStatus[ch] = 'confirmed';
			if (!item.confirmedChannels.includes(ch)) {
				item.confirmedChannels.push(ch);
			}
			state.confirmedDeliveries += 1;
			state.confirmedChannelsSet.add(ch);
			state.lastConfirmedAt = Date.now();
		}
		for (const issue of [...dispatchResult.unconfirmed, ...dispatchResult.failed]) {
			item.channelStatus[issue.channel] = issue.status;
			state.lastError = `${issue.label} (${issue.status}): ${issue.error}`;
			state.lastErrorAt = Date.now();
		}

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
			state.givenUpCount += 1;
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

		const backoffMs = computeRetryBackoffMs(adapter, item.attempts);
		item.nextAttemptAt = Date.now() + backoffMs;
		const failedNames = outstandingIssues.map(f => `${f.label} (${f.status})`).join(', ');
		writeLog(
			`[Notification] ${kind} alarm (${item.eventKey}) incomplete (${failedNames}, attempt ${item.attempts}/${MAX_DELIVERY_RETRIES}). Next retry in ${Math.round(backoffMs / 1000)}s.`,
			'warn',
			adapter,
		);
	}
}

/**
 * Startet den instanzbezogenen Hintergrund-Worker für alle fälligen Alarme (`nextAttemptAt <= now`)
 * und plant anschließend genau einen Retry-Timer für eventuell im Backoff verbleibende Aufträge.
 *
 * @param adapter - Die erweiterte Adapter-Instanz.
 * @returns Promise auf den laufenden Worker-Durchlauf.
 */
function triggerDeliveryWorker(adapter: LuxtronikAdapter): Promise<void> {
	if (shuttingDownAdapters.has(adapter)) {
		return Promise.resolve();
	}

	const state = getNotificationState(adapter);
	if (state.activeWorker) {
		return state.activeWorker;
	}

	const nowMs = Date.now();
	const hasDueAny =
		state.errorQueue.some(item => item.nextAttemptAt <= nowMs) ||
		state.outageQueue.some(item => item.nextAttemptAt <= nowMs);
	if (!hasDueAny) {
		scheduleNextRetryTimer(adapter, state, () => {
			void triggerDeliveryWorker(adapter);
		});
		return Promise.resolve();
	}

	let worker: Promise<void> | null = null;
	worker = (async () => {
		try {
			while (
				!shuttingDownAdapters.has(adapter) &&
				!state.abortController.signal.aborted &&
				notificationStateByAdapter.get(adapter) === state
			) {
				const passNow = Date.now();
				const hasDueErrors = state.errorQueue.some(item => item.nextAttemptAt <= passNow);
				const hasDueOutages = state.outageQueue.some(item => item.nextAttemptAt <= passNow);

				if (!hasDueErrors && !hasDueOutages) {
					break;
				}

				if (hasDueErrors) {
					await processAlarmQueuePass(adapter, state, 'error', state.errorQueue, passNow, {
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

				if (
					shuttingDownAdapters.has(adapter) ||
					state.abortController.signal.aborted ||
					notificationStateByAdapter.get(adapter) !== state
				) {
					break;
				}

				if (hasDueOutages) {
					await processAlarmQueuePass(adapter, state, 'outage', state.outageQueue, passNow, {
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
			state.lastError = msg;
			state.lastErrorAt = Date.now();
			writeLog(`[Notification] Error in delivery worker: ${msg}`, 'error', adapter);
		}
	})().finally(() => {
		if (state.activeWorker === worker) {
			state.activeWorker = null;
		}
		if (
			!shuttingDownAdapters.has(adapter) &&
			!state.abortController.signal.aborted &&
			notificationStateByAdapter.get(adapter) === state
		) {
			scheduleNextRetryTimer(adapter, state, () => {
				void triggerDeliveryWorker(adapter);
			});
			void publishNotificationDiagnostics(adapter);
		}
	});

	state.activeWorker = worker;
	return worker;
}

// =========================================================
// MAIN EXPORTS
// =========================================================

/**
 * Abwärtskompatibler Wrapper zum sofortigen Versand über alle aktivierten Kanäle.
 *
 * @param adapter - Die erweiterte Adapter-Instanz.
 * @param message - Der Nachrichtentext.
 */
export function sendTelegramNotification(adapter: LuxtronikAdapter, message: string): void {
	const state = notificationStateByAdapter.get(adapter);
	void dispatchNotification(adapter, message, { signal: state?.abortController.signal }).catch((err: unknown) => {
		const msg = err instanceof Error ? err.message : String(err);
		writeLog(`Failed to dispatch notification: ${msg}`, 'error', adapter);
	});
}

/**
 * Verarbeitet den `'testTelegram'`-Aufruf aus der ioBroker-Admin-UI.
 *
 * @param adapter - Die erweiterte Adapter-Instanz.
 * @param obj - Standardisierte ioBroker-Message.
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

		const state = notificationStateByAdapter.get(adapter);
		const dispatchResult = await dispatchNotification(adapter, msg, { signal: state?.abortController.signal });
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
				const issueSummary = issues.map(f => `${f.label} (${f.status}: ${f.error})`).join('; ');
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
 * Prüft Änderungen am Fehlerspeicher, initialisiert auch bei leerer Historie `[]`,
 * identifiziert Ereignisse sprachunabhängig und liefert fällige Alarme mit begrenztem Backoff aus.
 *
 * @param adapter - Die erweiterte Adapter-Instanz.
 * @param oldFehlerVal - Vorheriger JSON-Wert des Fehlerspeichers.
 * @param newFehlerVal - Neuer JSON-Wert des Fehlerspeichers.
 * @param options - Optionale Ausführungssteuerung (`awaitDelivery: false` für nicht-blockierendes Polling).
 */
export async function checkAndSendErrorNotifications(
	adapter: LuxtronikAdapter,
	oldFehlerVal: string | undefined,
	newFehlerVal: string | undefined,
	options: NotificationCheckOptions = {},
): Promise<void> {
	if (shuttingDownAdapters.has(adapter)) {
		return;
	}

	const state = getNotificationState(adapter);
	const configuredChannels = getConfiguredNotificationChannels(adapter);

	if (newFehlerVal !== undefined) {
		const newList = safeParse<ErrorHistoryEntry[]>(newFehlerVal);
		if (Array.isArray(newList)) {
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
							rememberSeenKey(state.seenErrorKeys, buildEventKey(entry, 'error'));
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
						return !state.seenErrorKeys.has(buildEventKey(entry, 'error'));
					})
					.sort((a, b) => (a.timestamp as number) - (b.timestamp as number));

				for (const entry of newEntries) {
					const ts = entry.timestamp as number;
					const eventKey = buildEventKey(entry, 'error');
					rememberSeenKey(state.seenErrorKeys, eventKey);
					state.errorBaselineTimestamp = Math.max(state.errorBaselineTimestamp, ts);

					const msg = `🚨 *Heat Pump Malfunction!*\nAn error was registered on the heat pump:\n\n*Code:* ${entry.code}\n*Error:* ${entry.beschreibung}\n*Date:* ${entry.datum}`;
					const pending = createPendingAlarm(eventKey, ts, msg, configuredChannels, false);
					enqueueAlarmBounded(adapter, state, 'error', state.errorQueue, pending, droppedTs => {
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
 * initialisiert auch bei leerer Historie `[]`, identifiziert Ereignisse sprachunabhängig
 * und verarbeitet ausstehende Zustellungen mit per-Item-Backoff über den Hintergrund-Worker.
 *
 * @param adapter - Die erweiterte Adapter-Instanz.
 * @param oldOutageVal - Der vorherige State der Abschaltungen (JSON).
 * @param newOutageVal - Der neue State der Abschaltungen (JSON).
 * @param options - Optionale Ausführungssteuerung (`awaitDelivery: false` für nicht-blockierendes Polling).
 */
export async function checkAndSendOutageNotifications(
	adapter: LuxtronikAdapter,
	oldOutageVal: string | undefined,
	newOutageVal: string | undefined,
	options: NotificationCheckOptions = {},
): Promise<void> {
	if (shuttingDownAdapters.has(adapter)) {
		return;
	}

	const state = getNotificationState(adapter);
	const configuredChannels = getConfiguredNotificationChannels(adapter);

	if (newOutageVal !== undefined) {
		const newList = safeParse<ErrorHistoryEntry[]>(newOutageVal);
		if (Array.isArray(newList)) {
			if (!state.outageInitialized) {
				state.outageInitialized = true;
				if (adapter.lastKnownOutageTimestamp !== undefined && adapter.lastKnownOutageTimestamp !== null) {
					state.outageBaselineTimestamp = adapter.lastKnownOutageTimestamp;
					state.highestSettledOutageTimestamp = adapter.lastKnownOutageTimestamp;
				} else {
					let maxTs = 0;
					for (const entry of newList) {
						if (entry && typeof entry.timestamp === 'number' && Number.isFinite(entry.timestamp)) {
							rememberSeenKey(state.seenOutageKeys, buildEventKey(entry, 'outage'));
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
						return !state.seenOutageKeys.has(buildEventKey(entry, 'outage'));
					})
					.sort((a, b) => (a.timestamp as number) - (b.timestamp as number));

				for (const entry of newEntries) {
					const ts = entry.timestamp as number;
					const eventKey = buildEventKey(entry, 'outage');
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
					// 60-Minuten-Cooldown NUR für Durchfluss-Warnungen, niemals für echte Störungen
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
					enqueueAlarmBounded(adapter, state, 'outage', state.outageQueue, pending, droppedTs => {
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
 * mit isolierter Kanalbehandlung, Fristabsicherung je Kanal und Antwortprüfung.
 *
 * @param adapter - Die erweiterte Adapter-Instanz.
 * @param message - Der Nachrichtentext.
 * @param channels - Optionale Teilmenge von Kanälen.
 * @returns Strukturiertes Zustellergebnis pro Kanal.
 */
export async function sendUpdateNotification(
	adapter: LuxtronikAdapter,
	message: string,
	channels?: NotificationChannel[],
): Promise<NotificationDispatchResult> {
	const config = adapter.config;
	const state = notificationStateByAdapter.get(adapter);
	return dispatchNotification(adapter, message, {
		channels,
		category: 'lwpSystem',
		allowBell: config.update_check_notification === true,
		allowTelegram: config.update_check_telegram === true,
		signal: state?.abortController.signal,
	});
}
