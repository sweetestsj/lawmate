// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_USER_SETTINGS, type UserSettings } from '../../core/index.ts';
import { createLawmateStore, type LawmateStore } from '../db.ts';
import {
  LEGACY_FONT_SIZE_KEY,
  LEGACY_SETTINGS_KEY,
  LEGACY_THEME_KEY,
  SETTINGS_STORAGE_KEY,
  applySettingsToDocument,
  createSettingsController,
  readInitialSettings,
  readStoredSettingsMirror,
} from '../settings.ts';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createBroadcastHub() {
  const channels = new Map<string, Set<MockBroadcastChannel>>();

  class MockBroadcastChannel {
    readonly name: string;
    onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
    private closed = false;

    constructor(name: string) {
      this.name = name;
      const set = channels.get(name) ?? new Set<MockBroadcastChannel>();
      set.add(this);
      channels.set(name, set);
    }

    postMessage(data: unknown): void {
      if (this.closed) return;
      const peers = channels.get(this.name);
      if (!peers) return;
      for (const peer of peers) {
        if (peer !== this && !peer.closed && peer.onmessage) {
          peer.onmessage({ data } as MessageEvent<unknown>);
        }
      }
    }

    close(): void {
      this.closed = true;
      channels.get(this.name)?.delete(this);
    }
  }

  return MockBroadcastChannel as unknown as typeof BroadcastChannel;
}

describe('storage/settings: anti-flash startup, legacy migration & DOM idempotency', () => {
  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.theme;
    delete document.documentElement.dataset.fontSize;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('executes inline index.html head script synchronously before mount without flashing defaults', () => {
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
    const scriptMatch = /<script>([\s\S]*?)<\/script>/.exec(html);
    expect(scriptMatch?.[1]).toBeTruthy();

    localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ ...DEFAULT_USER_SETTINGS, theme: 'dark', fontSize: 'xlarge' }),
    );
    window.eval(scriptMatch![1]!);
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.dataset.fontSize).toBe('xlarge');

    // Legacy key fallback via inline head script
    localStorage.clear();
    localStorage.setItem(LEGACY_THEME_KEY, 'charcoal');
    localStorage.setItem(LEGACY_FONT_SIZE_KEY, '16px');
    window.eval(scriptMatch![1]!);
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.dataset.fontSize).toBe('large');
  });

  it('regression: inline index.html head script falls back to legacy keys when primary or legacy JSON is corrupt', () => {
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
    const scriptMatch = /<script>([\s\S]*?)<\/script>/.exec(html);
    expect(scriptMatch?.[1]).toBeTruthy();

    localStorage.setItem(SETTINGS_STORAGE_KEY, '{corrupt-primary-json');
    localStorage.setItem(LEGACY_SETTINGS_KEY, '{corrupt-legacy-json');
    localStorage.setItem(LEGACY_THEME_KEY, 'dark');
    localStorage.setItem(LEGACY_FONT_SIZE_KEY, '18.5px');

    window.eval(scriptMatch![1]!);
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.dataset.fontSize).toBe('xlarge');
    expect(readStoredSettingsMirror(localStorage)).toMatchObject({
      theme: 'dark',
      fontSize: 'xlarge',
    });
  });

  it('migrates legacy storage keys into v1 mirror synchronously on startup', () => {
    localStorage.setItem(
      LEGACY_SETTINGS_KEY,
      JSON.stringify({ theme: 'dark', fontSize: 'normal', speechRate: '1.1×', selectedTab: '상사' }),
    );
    localStorage.setItem(LEGACY_FONT_SIZE_KEY, '18.5px');

    const migrated = readStoredSettingsMirror(localStorage);
    expect(migrated).toEqual({
      version: 1,
      theme: 'dark',
      fontSize: 'xlarge',
      speechRate: 1.1,
      selectedTab: '상사·조세',
    });

    const persistedRaw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    expect(persistedRaw).not.toBeNull();
    expect(JSON.parse(persistedRaw!)).toEqual(migrated);
  });

  it('returns DEFAULT_USER_SETTINGS on corrupt localStorage and handles Storage throws safely', () => {
    localStorage.setItem(SETTINGS_STORAGE_KEY, '{not-json');
    expect(readInitialSettings(localStorage)).toEqual(DEFAULT_USER_SETTINGS);

    const throwingStorage = {
      getItem() {
        throw new Error('SecurityError');
      },
      setItem() {
        throw new Error('SecurityError');
      },
    } as unknown as Storage;
    expect(readInitialSettings(throwingStorage)).toEqual(DEFAULT_USER_SETTINGS);
  });

  it('applySettingsToDocument is idempotent and avoids redundant DOM attribute mutations', async () => {
    const mutations: MutationRecord[] = [];
    const observer = new MutationObserver((records) => {
      mutations.push(...records);
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-font-size'],
    });

    const darkLarge: UserSettings = {
      ...DEFAULT_USER_SETTINGS,
      theme: 'dark',
      fontSize: 'large',
    };

    expect(applySettingsToDocument(darkLarge, document)).toBe(true);
    await Promise.resolve();
    expect(mutations.length).toBe(2);

    // Repeating with identical settings must emit 0 DOM mutations
    expect(applySettingsToDocument(darkLarge, document)).toBe(false);
    await Promise.resolve();
    expect(mutations.length).toBe(2);

    observer.disconnect();
  });
});

describe('storage/settings: race-safe hydration & cross-tab live sync', () => {
  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.theme;
    delete document.documentElement.dataset.fontSize;
  });

  it('prevents slow IndexedDB hydrate() from overwriting a newer user update()', async () => {
    const deferredRead = createDeferred<UserSettings | null>();
    const savedValues: UserSettings[] = [];

    const slowStore: LawmateStore = {
      ...createLawmateStore({ indexedDB: null }),
      getSettings: () => deferredRead.promise,
      saveSettings: async (s) => {
        savedValues.push(s);
      },
    };

    const changes: UserSettings[] = [];
    const controller = createSettingsController({
      store: slowStore,
      storage: localStorage,
      document,
      window,
      BroadcastChannelImpl: null,
      onChange: (s) => changes.push(s),
    });

    // Immediate 0 ms baseline before hydration completes
    expect(controller.getSettings()).toEqual(DEFAULT_USER_SETTINGS);

    const hydratePromise = controller.hydrate();

    // User toggles dark mode while initial IndexedDB read is still pending
    await controller.update({ theme: 'dark', fontSize: 'xlarge' });
    expect(controller.getSettings().theme).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.dataset.fontSize).toBe('xlarge');

    // Slow hydrate resolves late with stale 'light' / 'base' settings
    deferredRead.resolve({ ...DEFAULT_USER_SETTINGS, theme: 'light', fontSize: 'base' });
    const hydrateResult = await hydratePromise;

    expect(hydrateResult.theme).toBe('dark');
    expect(controller.getSettings().theme).toBe('dark');
    expect(controller.getSettings().fontSize).toBe('xlarge');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.dataset.fontSize).toBe('xlarge');
    expect(changes).toHaveLength(1);
    expect(savedValues).toHaveLength(1);
    expect(savedValues[0]?.theme).toBe('dark');

    controller.dispose();
  });

  it('prevents out-of-order concurrent update() writes from clobbering newer state in store', async () => {
    const firstWriteGate = createDeferred<void>();
    const persistedHistory: UserSettings[] = [];
    let callCount = 0;

    const racyStore: LawmateStore = {
      ...createLawmateStore({ indexedDB: null }),
      saveSettings: async (s) => {
        callCount += 1;
        if (callCount === 1) {
          await firstWriteGate.promise;
        }
        persistedHistory.push(s);
      },
    };

    const controller = createSettingsController({
      store: racyStore,
      storage: localStorage,
      document,
      window,
      BroadcastChannelImpl: null,
    });

    const p1 = controller.update({ fontSize: 'large' });
    const p2 = controller.update({ fontSize: 'xlarge' });
    firstWriteGate.resolve();
    await Promise.all([p1, p2]);

    // Stale write for 'large' was skipped once superseded by 'xlarge'
    expect(persistedHistory).toHaveLength(1);
    expect(persistedHistory[0]?.fontSize).toBe('xlarge');
    expect(controller.getSettings().fontSize).toBe('xlarge');
    controller.dispose();
  });

  it('hydrates saved IndexedDB settings cleanly when no local changes race it', async () => {
    const idb = new IDBFactory();
    const store = createLawmateStore({ dbName: 'lawmate-hydrate-ok', indexedDB: idb });
    await store.saveSettings({
      ...DEFAULT_USER_SETTINGS,
      theme: 'dark',
      fontSize: 'large',
      speechRate: 0.9,
    });

    const controller = createSettingsController({
      store,
      storage: localStorage,
      document,
      window,
      BroadcastChannelImpl: null,
    });

    const hydrated = await controller.hydrate();
    expect(hydrated).toEqual({
      version: 1,
      theme: 'dark',
      fontSize: 'large',
      speechRate: 0.9,
      selectedTab: '전원합의체',
    });
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.dataset.fontSize).toBe('large');

    controller.dispose();
    await store.close();
  });

  it('syncs across tabs via BroadcastChannel with zero extra IndexedDB writes', async () => {
    const HubBroadcastChannel = createBroadcastHub();
    const storeA = createLawmateStore({ indexedDB: null });
    const storeB = createLawmateStore({ indexedDB: null });
    const saveSpyB = vi.spyOn(storeB, 'saveSettings');

    const docA = document.implementation.createHTMLDocument('tab-a');
    const docB = document.implementation.createHTMLDocument('tab-b');

    const tabBChanges: UserSettings[] = [];
    const ctrlA = createSettingsController({
      store: storeA,
      storage: localStorage,
      document: docA,
      window: null,
      BroadcastChannelImpl: HubBroadcastChannel,
      channelName: 'lawmate-sync-test',
    });
    const ctrlB = createSettingsController({
      store: storeB,
      storage: localStorage,
      document: docB,
      window: null,
      BroadcastChannelImpl: HubBroadcastChannel,
      channelName: 'lawmate-sync-test',
      onChange: (s) => tabBChanges.push(s),
    });

    await ctrlA.update({ theme: 'dark', fontSize: 'xlarge', speechRate: 1.1 });

    expect(ctrlB.getSettings()).toEqual({
      version: 1,
      theme: 'dark',
      fontSize: 'xlarge',
      speechRate: 1.1,
      selectedTab: '전원합의체',
    });
    expect(docB.documentElement.dataset.theme).toBe('dark');
    expect(docB.documentElement.dataset.fontSize).toBe('xlarge');
    expect(tabBChanges).toHaveLength(1);
    expect(saveSpyB).not.toHaveBeenCalled();

    ctrlA.dispose();
    ctrlB.dispose();
  });

  it('syncs across tabs via window storage event fallback with zero extra IndexedDB writes and ignores corrupt values', () => {
    const store = createLawmateStore({ indexedDB: null });
    const saveSpy = vi.spyOn(store, 'saveSettings');
    const changes: UserSettings[] = [];

    const controller = createSettingsController({
      store,
      storage: localStorage,
      document,
      window,
      BroadcastChannelImpl: null,
      onChange: (s) => changes.push(s),
    });

    // Corrupt storage event must be ignored (fail closed)
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: SETTINGS_STORAGE_KEY,
        newValue: '{corrupt-json',
      }),
    );
    expect(changes).toHaveLength(0);
    expect(controller.getSettings()).toEqual(DEFAULT_USER_SETTINGS);

    // Valid cross-tab storage event updates state & DOM without writing to IDB
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: SETTINGS_STORAGE_KEY,
        newValue: JSON.stringify({
          version: 1,
          theme: 'dark',
          fontSize: 'large',
          speechRate: 0.9,
          selectedTab: '가사',
        }),
      }),
    );

    expect(controller.getSettings()).toEqual({
      version: 1,
      theme: 'dark',
      fontSize: 'large',
      speechRate: 0.9,
      selectedTab: '가사',
    });
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.dataset.fontSize).toBe('large');
    expect(changes).toHaveLength(1);
    expect(saveSpy).not.toHaveBeenCalled();

    controller.dispose();

    // After dispose(), further storage events must be ignored
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: SETTINGS_STORAGE_KEY,
        newValue: JSON.stringify({ ...DEFAULT_USER_SETTINGS, theme: 'light' }),
      }),
    );
    expect(changes).toHaveLength(1);
  });

  it('regression: syncs across separate module realms via BroadcastChannel without controllerId collisions', async () => {
    const HubBroadcastChannel = createBroadcastHub();
    const docA = document.implementation.createHTMLDocument('realm-a');
    const docB = document.implementation.createHTMLDocument('realm-b');

    vi.resetModules();
    const modA = await import('../settings.ts');
    vi.resetModules();
    const modB = await import('../settings.ts');

    const storeA = createLawmateStore({ indexedDB: null });
    const storeB = createLawmateStore({ indexedDB: null });

    const ctrlA = modA.createSettingsController({
      store: storeA,
      storage: null,
      document: docA,
      window: null,
      BroadcastChannelImpl: HubBroadcastChannel,
      channelName: 'lawmate-realm-sync',
    });
    const ctrlB = modB.createSettingsController({
      store: storeB,
      storage: null,
      document: docB,
      window: null,
      BroadcastChannelImpl: HubBroadcastChannel,
      channelName: 'lawmate-realm-sync',
    });

    await ctrlA.update({ theme: 'dark', fontSize: 'large' });

    expect(ctrlB.getSettings().theme).toBe('dark');
    expect(ctrlB.getSettings().fontSize).toBe('large');
    expect(docB.documentElement.dataset.theme).toBe('dark');
    expect(docB.documentElement.dataset.fontSize).toBe('large');

    ctrlA.dispose();
    ctrlB.dispose();
  });

  it('regression: hydrate() mirror backfill is serialized through writeQueue and never clobbers concurrent update()', async () => {
    localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ ...DEFAULT_USER_SETTINGS, theme: 'dark' }),
    );

    const backfillStarted = createDeferred<void>();
    const backfillGate = createDeferred<void>();
    let persisted: UserSettings | null = null;
    let saveCallCount = 0;

    const store: LawmateStore = {
      ...createLawmateStore({ indexedDB: null }),
      getSettings: async () => null,
      saveSettings: async (next) => {
        saveCallCount += 1;
        if (saveCallCount === 1) {
          backfillStarted.resolve();
          await backfillGate.promise;
        }
        persisted = next;
      },
    };

    const ctrl = createSettingsController({
      store,
      storage: localStorage,
      document,
      window,
      BroadcastChannelImpl: null,
    });

    const hydratePromise = ctrl.hydrate();
    await backfillStarted.promise;

    const updatePromise = ctrl.update({ theme: 'light' });
    backfillGate.resolve();
    await Promise.all([hydratePromise, updatePromise]);

    expect(ctrl.getSettings().theme).toBe('light');
    expect(persisted).not.toBeNull();
    expect((persisted as unknown as UserSettings).theme).toBe('light');

    ctrl.dispose();
  });
});
