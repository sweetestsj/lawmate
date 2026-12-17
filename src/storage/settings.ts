import {
  DEFAULT_USER_SETTINGS,
  createGenerationGuard,
  parsePartialUserSettings,
  parseUserSettings,
  type UserSettings,
} from '../core/index.ts';
import { lawmateStore, type LawmateStore } from './db.ts';

export const SETTINGS_STORAGE_KEY = 'lawmate:settings:v1';
export const LEGACY_SETTINGS_KEY = 'lawmate_settings';
export const LEGACY_THEME_KEY = 'lawmate_theme';
export const LEGACY_FONT_SIZE_KEY = 'lawmate_font_size';
export const SETTINGS_CHANNEL_NAME = 'lawmate:settings-sync:v1';

interface SettingsBroadcastMessage {
  type: 'lawmate:settings';
  senderId: string;
  settings: UserSettings;
}

export interface SettingsControllerOptions {
  store?: LawmateStore;
  storage?: Storage | null;
  document?: Document | null;
  window?: Window | null;
  channelName?: string;
  BroadcastChannelImpl?: typeof BroadcastChannel | null;
  onChange?: (settings: UserSettings) => void;
}

export interface SettingsController {
  getSettings(): UserSettings;
  hydrate(): Promise<UserSettings>;
  update(patch: Partial<UserSettings>): Promise<UserSettings>;
  subscribe(listener: (settings: UserSettings) => void): () => void;
  dispose(): void;
}

let controllerCounter = 0;

function createControllerId(): string {
  controllerCounter += 1;
  try {
    if (typeof globalThis !== 'undefined' && typeof globalThis.crypto?.randomUUID === 'function') {
      return `lawmate-ctrl-${globalThis.crypto.randomUUID()}`;
    }
  } catch {
    // Fall through to timestamp + random + counter fallback
  }
  return `lawmate-ctrl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${controllerCounter}`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function resolveDefaultStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
      return globalThis.localStorage ?? null;
    }
    return null;
  } catch {
    return null;
  }
}

function resolveDefaultDocument(): Document | null {
  try {
    return typeof document !== 'undefined' ? document : null;
  } catch {
    return null;
  }
}

function resolveDefaultWindow(): Window | null {
  try {
    return typeof window !== 'undefined' ? window : null;
  } catch {
    return null;
  }
}

function resolveDefaultBroadcastChannel(): typeof BroadcastChannel | null {
  try {
    if (typeof BroadcastChannel === 'function') {
      return BroadcastChannel;
    }
    return null;
  } catch {
    return null;
  }
}

function safeGetItem(storage: Storage | null, key: string): string | null {
  if (!storage) {
    return null;
  }
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetItem(storage: Storage | null, key: string, value: string): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(key, value);
  } catch {
    // Ignore QuotaExceededError / SecurityError in private mode
  }
}

function safeParseJson(raw: string | null): unknown {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return null;
  }
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function areSettingsEqual(a: UserSettings, b: UserSettings): boolean {
  return (
    a.version === b.version &&
    a.theme === b.theme &&
    a.fontSize === b.fontSize &&
    a.speechRate === b.speechRate &&
    a.selectedTab === b.selectedTab
  );
}

/**
 * Synchronously reads validated settings from `localStorage` (`lawmate:settings:v1`),
 * automatically migrating legacy `lawmate_settings`, `lawmate_theme`, and
 * `lawmate_font_size` keys when present. Returns `null` if no persisted mirror exists.
 */
export function readStoredSettingsMirror(storage?: Storage | null): UserSettings | null {
  const targetStorage = storage === undefined ? resolveDefaultStorage() : storage;
  if (!targetStorage) {
    return null;
  }

  const rawCurrent = safeGetItem(targetStorage, SETTINGS_STORAGE_KEY);
  const parsedCurrent = safeParseJson(rawCurrent);
  if (isPlainObject(parsedCurrent)) {
    return parseUserSettings(parsedCurrent);
  }

  // Legacy migration fallback
  const rawLegacySettings = safeGetItem(targetStorage, LEGACY_SETTINGS_KEY);
  const parsedLegacySettings = safeParseJson(rawLegacySettings);
  const legacyTheme = safeGetItem(targetStorage, LEGACY_THEME_KEY);
  const legacyFontSize = safeGetItem(targetStorage, LEGACY_FONT_SIZE_KEY);

  const hasLegacy =
    isPlainObject(parsedLegacySettings) || legacyTheme !== null || legacyFontSize !== null;
  if (!hasLegacy) {
    return null;
  }

  const mergedCandidate: Record<string, unknown> = isPlainObject(parsedLegacySettings)
    ? { ...parsedLegacySettings }
    : {};

  if (legacyTheme !== null) {
    mergedCandidate.theme = legacyTheme;
  }
  if (legacyFontSize !== null) {
    mergedCandidate.fontSize = legacyFontSize;
  }

  const migrated = parseUserSettings(mergedCandidate);
  safeSetItem(targetStorage, SETTINGS_STORAGE_KEY, JSON.stringify(migrated));
  return migrated;
}

/**
 * Writes validated settings synchronously to the `localStorage` mirror. Never throws.
 */
export function writeSettingsMirror(
  storage: Storage | null | undefined,
  settings: UserSettings,
): void {
  const targetStorage = storage === undefined ? resolveDefaultStorage() : storage;
  const normalized = parseUserSettings(settings);
  safeSetItem(targetStorage, SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
}

/**
 * Returns the immediate `0 ms` startup settings baseline from the synchronous mirror
 * or `DEFAULT_USER_SETTINGS`.
 */
export function readInitialSettings(storage?: Storage | null): UserSettings {
  return readStoredSettingsMirror(storage) ?? { ...DEFAULT_USER_SETTINGS };
}

/**
 * Idempotently applies `dataset.theme` and `dataset.fontSize` to `document.documentElement`,
 * checking current values first to prevent redundant DOM mutations and observer loops.
 */
export function applySettingsToDocument(
  settings: UserSettings,
  doc?: Document | null,
): boolean {
  const targetDoc = doc === undefined ? resolveDefaultDocument() : doc;
  if (!targetDoc || !targetDoc.documentElement) {
    return false;
  }

  const normalized = parseUserSettings(settings);
  const { dataset } = targetDoc.documentElement;
  let mutated = false;

  if (dataset.theme !== normalized.theme) {
    dataset.theme = normalized.theme;
    mutated = true;
  }
  if (dataset.fontSize !== normalized.fontSize) {
    dataset.fontSize = normalized.fontSize;
    mutated = true;
  }

  return mutated;
}

/**
 * Creates a race-safe settings controller with:
 * - Immediate 0 ms baseline from synchronous `localStorage` mirror
 * - Generation-guarded async IndexedDB hydration and updates (`gen++`)
 * - Zero-compute cross-tab live sync via `BroadcastChannel` and `storage` events
 */
export function createSettingsController(
  options: SettingsControllerOptions = {},
): SettingsController {
  const store = options.store ?? lawmateStore;
  const storage = options.storage === undefined ? resolveDefaultStorage() : options.storage;
  const doc = options.document === undefined ? resolveDefaultDocument() : options.document;
  const win = options.window === undefined ? resolveDefaultWindow() : options.window;
  const channelName = options.channelName ?? SETTINGS_CHANNEL_NAME;
  const BroadcastChannelCtor =
    options.BroadcastChannelImpl === undefined
      ? resolveDefaultBroadcastChannel()
      : options.BroadcastChannelImpl;

  const controllerId = createControllerId();
  const guard = createGenerationGuard();
  const listeners = new Set<(settings: UserSettings) => void>();
  if (typeof options.onChange === 'function') {
    listeners.add(options.onChange);
  }

  const mirrored = readStoredSettingsMirror(storage);
  let current: UserSettings = mirrored ?? { ...DEFAULT_USER_SETTINGS };
  let disposed = false;
  let writeQueue: Promise<void> = Promise.resolve();

  applySettingsToDocument(current, doc);

  function emit(next: UserSettings): void {
    const snapshot = { ...next };
    for (const listener of listeners) {
      try {
        listener(snapshot);
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  function applyCrossTabSettings(incoming: UserSettings): void {
    if (disposed) {
      return;
    }
    guard.next();
    if (areSettingsEqual(current, incoming)) {
      return;
    }
    current = incoming;
    applySettingsToDocument(current, doc);
    emit(current);
  }

  let channel: BroadcastChannel | null = null;
  if (BroadcastChannelCtor && channelName) {
    try {
      channel = new BroadcastChannelCtor(channelName);
      channel.onmessage = (event: MessageEvent<unknown>) => {
        if (disposed) {
          return;
        }
        const payload = event.data;
        if (!isPlainObject(payload)) {
          return;
        }
        if (payload.type !== 'lawmate:settings') {
          return;
        }
        if (typeof payload.senderId === 'string' && payload.senderId === controllerId) {
          return;
        }
        if (!isPlainObject(payload.settings)) {
          return;
        }
        const parsed = parseUserSettings(payload.settings);
        applyCrossTabSettings(parsed);
      };
    } catch {
      channel = null;
    }
  }

  const onStorageEvent = (event: StorageEvent): void => {
    if (disposed) {
      return;
    }
    if (storage && event.storageArea && event.storageArea !== storage) {
      return;
    }

    if (event.key === SETTINGS_STORAGE_KEY) {
      const parsedJson = safeParseJson(event.newValue);
      if (!isPlainObject(parsedJson)) {
        return;
      }
      applyCrossTabSettings(parseUserSettings(parsedJson));
      return;
    }

    if (
      event.key === LEGACY_SETTINGS_KEY ||
      event.key === LEGACY_THEME_KEY ||
      event.key === LEGACY_FONT_SIZE_KEY
    ) {
      if (event.key === LEGACY_SETTINGS_KEY) {
        const parsedJson = safeParseJson(event.newValue);
        if (isPlainObject(parsedJson)) {
          applyCrossTabSettings(parseUserSettings(parsedJson));
        }
        return;
      }
      if (event.key === LEGACY_THEME_KEY && typeof event.newValue === 'string') {
        const partial = parsePartialUserSettings({ theme: event.newValue });
        if (partial && partial.theme) {
          applyCrossTabSettings(parseUserSettings({ ...current, theme: partial.theme }));
        }
        return;
      }
      if (event.key === LEGACY_FONT_SIZE_KEY && typeof event.newValue === 'string') {
        const partial = parsePartialUserSettings({ fontSize: event.newValue });
        if (partial && partial.fontSize) {
          applyCrossTabSettings(parseUserSettings({ ...current, fontSize: partial.fontSize }));
        }
      }
    }
  };

  if (win && typeof win.addEventListener === 'function') {
    win.addEventListener('storage', onStorageEvent);
  }

  function postBroadcast(next: UserSettings): void {
    if (!channel || disposed) {
      return;
    }
    try {
      const msg: SettingsBroadcastMessage = {
        type: 'lawmate:settings',
        senderId: controllerId,
        settings: next,
      };
      channel.postMessage(msg);
    } catch {
      // Ignore closed/unsupported channel errors
    }
  }

  return {
    getSettings(): UserSettings {
      return { ...current };
    },

    subscribe(listener: (settings: UserSettings) => void): () => void {
      if (disposed || typeof listener !== 'function') {
        return () => {};
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    async hydrate(): Promise<UserSettings> {
      if (disposed) {
        return { ...current };
      }
      const gen = guard.next();
      let fromDb: UserSettings | null = null;
      try {
        fromDb = await store.getSettings();
      } catch {
        return { ...current };
      }

      if (disposed || !guard.isCurrent(gen)) {
        return { ...current };
      }

      if (fromDb !== null) {
        const normalized = parseUserSettings(fromDb);
        writeSettingsMirror(storage, normalized);
        if (!areSettingsEqual(current, normalized)) {
          current = normalized;
          applySettingsToDocument(current, doc);
          emit(current);
        }
      } else if (mirrored !== null) {
        const snapshotToBackfill = { ...current };
        writeQueue = writeQueue
          .then(async () => {
            if (disposed || !guard.isCurrent(gen)) {
              return;
            }
            await store.saveSettings(snapshotToBackfill);
          })
          .catch(() => {});
        await writeQueue;
      }

      return { ...current };
    },

    async update(patch: Partial<UserSettings>): Promise<UserSettings> {
      if (disposed) {
        return { ...current };
      }
      const gen = guard.next();
      const candidate = isPlainObject(patch) ? { ...current, ...patch } : current;
      const next = parseUserSettings(candidate);
      const changed = !areSettingsEqual(current, next);

      current = next;
      applySettingsToDocument(current, doc);
      writeSettingsMirror(storage, current);

      if (changed) {
        postBroadcast(current);
        emit(current);
      }

      const snapshotToSave = { ...current };
      writeQueue = writeQueue
        .then(async () => {
          if (disposed || !guard.isCurrent(gen)) {
            return;
          }
          await store.saveSettings(snapshotToSave);
        })
        .catch(() => {});

      await writeQueue;
      return { ...current };
    },

    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      guard.invalidate();
      listeners.clear();
      if (win && typeof win.removeEventListener === 'function') {
        win.removeEventListener('storage', onStorageEvent);
      }
      if (channel) {
        try {
          channel.close();
        } catch {
          // Ignore close errors
        }
        channel = null;
      }
    },
  };
}
