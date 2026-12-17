import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BottomActionBar,
  CategoryStrip,
  Header,
  LibraryView,
  PrecedentCard,
  Toast,
} from './components/index.ts';
import {
  CATEGORY_TABS,
  SEED_PRECEDENTS,
  createGenerationGuard,
  filterByTab,
  sortPrecedents,
  type BookmarkEntry,
  type CategoryTab,
  type FontSize,
  type Precedent,
  type SpeechRate,
  type UserSettings,
} from './core/index.ts';
import {
  createFeedLoader,
  createSpeechController,
  sharePrecedent,
  type FeedLoader,
  type FeedStatus,
  type SpeechController,
  type SpeechControllerOptions,
  type SpeechState,
} from './services/index.ts';
import {
  applySettingsToDocument,
  createSettingsController,
  exportLibraryBackup,
  importLibraryBackup,
  lawmateStore,
  readInitialSettings,
  type LawmateStore,
  type SettingsController,
} from './storage/index.ts';

export interface AppProps {
  store?: LawmateStore;
  settingsController?: SettingsController;
  settingsStorage?: Storage | null;
  speechController?: SpeechController;
  speechOptions?: SpeechControllerOptions;
  feedLoader?: FeedLoader;
  sharePrecedentFn?: typeof sharePrecedent;
  initialPrecedents?: readonly Precedent[];
}

function nextFontSize(current: FontSize): FontSize {
  switch (current) {
    case 'base':
      return 'large';
    case 'large':
      return 'xlarge';
    case 'xlarge':
      return 'base';
  }
}

function readFileTextSafely(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text();
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error ?? new Error('파일을 읽을 수 없습니다.'));
    reader.readAsText(file);
  });
}

function triggerJsonDownload(jsonContent: string, filename: string): boolean {
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    return false;
  }
  if (typeof URL.createObjectURL !== 'function') {
    return false;
  }
  let objectUrl: string | null = null;
  let anchor: HTMLAnchorElement | null = null;
  try {
    const blob = new Blob([jsonContent], { type: 'application/json;charset=utf-8' });
    objectUrl = URL.createObjectURL(blob);
    anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    return true;
  } catch {
    return false;
  } finally {
    if (anchor && anchor.parentNode) {
      anchor.parentNode.removeChild(anchor);
    }
    if (objectUrl && typeof URL.revokeObjectURL === 'function') {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // Ignore revoke errors
      }
    }
  }
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!target || !(target instanceof Element)) {
    return false;
  }
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  return target instanceof HTMLElement && target.isContentEditable;
}

export function App({
  store = lawmateStore,
  settingsController: externalSettingsController,
  settingsStorage,
  speechController: externalSpeechController,
  speechOptions,
  feedLoader: externalFeedLoader,
  sharePrecedentFn = sharePrecedent,
  initialPrecedents,
}: AppProps) {
  const hasCustomInitialPrecedents = initialPrecedents !== undefined;
  const [settings, setSettings] = useState<UserSettings>(() => {
    const initial = externalSettingsController
      ? externalSettingsController.getSettings()
      : readInitialSettings(settingsStorage);
    applySettingsToDocument(initial);
    return initial;
  });

  const [precedents, setPrecedents] = useState<Precedent[]>(() =>
    sortPrecedents(initialPrecedents ?? SEED_PRECEDENTS),
  );
  const [feedStatus, setFeedStatus] = useState<FeedStatus>('seed');
  const [bookmarks, setBookmarks] = useState<BookmarkEntry[]>([]);
  const [readIds, setReadIds] = useState<Set<string>>(() => new Set());
  const [currentIndex, setCurrentIndex] = useState(0);
  const [libraryReaderId, setLibraryReaderId] = useState<string | null>(null);
  const [isSharing, setIsSharing] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [speechState, setSpeechState] = useState<SpeechState>(() =>
    externalSpeechController
      ? externalSpeechController.getState()
      : {
          status: 'idle',
          precedentId: null,
          rate: settings.speechRate,
          supported:
            typeof window !== 'undefined' &&
            'speechSynthesis' in window &&
            typeof window.SpeechSynthesisUtterance === 'function',
          error: null,
        },
  );

  const activeSettingsCtrlRef = useRef<SettingsController | null>(
    externalSettingsController ?? null,
  );
  const activeSpeechCtrlRef = useRef<SpeechController | null>(
    externalSpeechController ?? null,
  );
  const speechOptionsRef = useRef(speechOptions);
  speechOptionsRef.current = speechOptions;

  const bookmarkGuardRef = useRef(createGenerationGuard());
  const bookmarkWriteQueueRef = useRef<Promise<void>>(Promise.resolve());
  const readGuardRef = useRef(createGenerationGuard());
  const readIdsRef = useRef(readIds);
  readIdsRef.current = readIds;
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current !== null) {
      clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 3200);
  }, []);

  // StrictMode-safe settings controller & IndexedDB hydration
  useEffect(() => {
    const owned = !externalSettingsController;
    const ctrl =
      externalSettingsController ??
      createSettingsController({
        store,
        ...(settingsStorage !== undefined ? { storage: settingsStorage } : {}),
      });
    activeSettingsCtrlRef.current = ctrl;
    setSettings(ctrl.getSettings());

    const unsubscribe = ctrl.subscribe((next) => {
      setSettings(next);
    });

    void ctrl.hydrate().then((hydrated) => {
      if (activeSettingsCtrlRef.current === ctrl) {
        setSettings(hydrated);
      }
    });

    const bGen = bookmarkGuardRef.current.next();
    void store.getBookmarks().then((loadedBookmarks) => {
      if (bookmarkGuardRef.current.isCurrent(bGen)) {
        setBookmarks(loadedBookmarks);
      }
    });

    const rGen = readGuardRef.current.next();
    void store.getReadIds().then((loadedReadIds) => {
      if (readGuardRef.current.isCurrent(rGen)) {
        setReadIds((prev) => new Set([...prev, ...loadedReadIds]));
      }
    });

    const loaderOwned = !externalFeedLoader;
    let loaderActive = true;
    const loader =
      externalFeedLoader ??
      createFeedLoader({
        store,
        onUpdate: (snapshot) => {
          if (!loaderActive) {
            return;
          }
          setFeedStatus(snapshot.status);
          if (
            snapshot.status === 'live' ||
            snapshot.status === 'cached' ||
            (!hasCustomInitialPrecedents && snapshot.feed.precedents.length > 0)
          ) {
            setPrecedents(sortPrecedents(snapshot.feed.precedents));
          }
        },
      });

    void loader.load().then((finalSnapshot) => {
      if (!loaderActive) {
        return;
      }
      setFeedStatus(finalSnapshot.status);
      if (
        finalSnapshot.status === 'live' ||
        finalSnapshot.status === 'cached' ||
        (!hasCustomInitialPrecedents && finalSnapshot.feed.precedents.length > 0)
      ) {
        setPrecedents(sortPrecedents(finalSnapshot.feed.precedents));
      }
    });

    return () => {
      loaderActive = false;
      unsubscribe();
      bookmarkGuardRef.current.invalidate();
      readGuardRef.current.invalidate();
      if (loaderOwned) {
        loader.dispose();
      }
      if (owned) {
        ctrl.dispose();
      }
      if (activeSettingsCtrlRef.current === ctrl) {
        activeSettingsCtrlRef.current = null;
      }
    };
  }, [externalFeedLoader, externalSettingsController, hasCustomInitialPrecedents, settingsStorage, store]);

  // StrictMode-safe Korean TTS controller
  useEffect(() => {
    const owned = !externalSpeechController;
    const userOnStateChange = speechOptionsRef.current?.onStateChange;
    const ctrl =
      externalSpeechController ??
      createSpeechController({
        initialRate: activeSettingsCtrlRef.current?.getSettings().speechRate ?? 1.0,
        ...speechOptionsRef.current,
        onStateChange: (nextState) => {
          setSpeechState(nextState);
          userOnStateChange?.(nextState);
        },
      });
    activeSpeechCtrlRef.current = ctrl;
    setSpeechState(ctrl.getState());

    return () => {
      if (toastTimerRef.current !== null) {
        clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      if (owned) {
        ctrl.dispose();
      } else {
        ctrl.stop();
      }
      if (activeSpeechCtrlRef.current === ctrl) {
        activeSpeechCtrlRef.current = null;
      }
    };
  }, [externalSpeechController]);

  // Sync speech rate when settings change asynchronously (hydration, backup import, cross-tab sync)
  useEffect(() => {
    const ctrl = activeSpeechCtrlRef.current;
    if (!ctrl) {
      return;
    }
    if (Math.abs(ctrl.getState().rate - settings.speechRate) > 1e-6) {
      ctrl.setRate(settings.speechRate);
      setSpeechState(ctrl.getState());
    }
  }, [settings.speechRate]);

  const updateSettings = useCallback((patch: Partial<UserSettings>) => {
    const ctrl = activeSettingsCtrlRef.current;
    if (ctrl) {
      return ctrl.update(patch);
    }
    return Promise.resolve(settings);
  }, [settings]);

  const bookmarkedIds = useMemo(
    () => new Set(bookmarks.map((b) => b.precedentId)),
    [bookmarks],
  );

  const catalogById = useMemo(() => {
    const map = new Map<string, Precedent>();
    for (const entry of bookmarks) {
      if (entry.snapshot) {
        map.set(entry.precedentId, entry.snapshot);
      }
    }
    for (const item of precedents) {
      map.set(item.id, item);
    }
    return map;
  }, [bookmarks, precedents]);

  const allLibraryPrecedents = useMemo(() => Array.from(catalogById.values()), [catalogById]);

  const tabCounts = useMemo(() => {
    const counts = {} as Record<CategoryTab, number>;
    for (const tab of CATEGORY_TABS) {
      if (tab === '내 판례함') {
        counts[tab] = filterByTab(allLibraryPrecedents, tab, bookmarkedIds).length;
      } else {
        counts[tab] = filterByTab(precedents, tab).length;
      }
    }
    return counts;
  }, [allLibraryPrecedents, bookmarkedIds, precedents]);

  const activeList = useMemo(() => {
    if (settings.selectedTab === '내 판례함') {
      return filterByTab(allLibraryPrecedents, '내 판례함', bookmarkedIds);
    }
    return filterByTab(precedents, settings.selectedTab);
  }, [allLibraryPrecedents, bookmarkedIds, precedents, settings.selectedTab]);

  const activeIndex = useMemo(() => {
    if (settings.selectedTab === '내 판례함') {
      if (!libraryReaderId) {
        return -1;
      }
      return activeList.findIndex((p) => p.id === libraryReaderId);
    }
    if (activeList.length === 0) {
      return 0;
    }
    return Math.max(0, Math.min(currentIndex, activeList.length - 1));
  }, [activeList, currentIndex, libraryReaderId, settings.selectedTab]);

  const activePrecedent = useMemo(() => {
    if (activeIndex < 0 || activeIndex >= activeList.length) {
      return null;
    }
    return activeList[activeIndex] ?? null;
  }, [activeIndex, activeList]);

  const isLibraryListMode = settings.selectedTab === '내 판례함' && activePrecedent === null;

  // Cancel active TTS when active precedent changes
  const activePrecedentId = activePrecedent?.id ?? null;
  useEffect(() => {
    const ctrl = activeSpeechCtrlRef.current;
    if (!ctrl) {
      return;
    }
    const currentSpeech = ctrl.getState();
    if (
      currentSpeech.status === 'speaking' &&
      currentSpeech.precedentId !== activePrecedentId
    ) {
      ctrl.stop();
      setSpeechState(ctrl.getState());
    }
  }, [activePrecedentId]);

  // Mark active precedent as read in IndexedDB without invalidating initial readIds hydration
  useEffect(() => {
    if (!activePrecedentId || readIdsRef.current.has(activePrecedentId)) {
      return;
    }
    setReadIds((prev) => {
      if (prev.has(activePrecedentId)) {
        return prev;
      }
      const next = new Set(prev);
      next.add(activePrecedentId);
      return next;
    });
    void store.markRead(activePrecedentId);
  }, [activePrecedentId, store]);

  const handleSelectTab = useCallback(
    (tab: CategoryTab) => {
      const ctrl = activeSpeechCtrlRef.current;
      if (ctrl) {
        ctrl.stop();
        setSpeechState(ctrl.getState());
      }
      setLibraryReaderId(null);
      setCurrentIndex(0);
      void updateSettings({ selectedTab: tab });
    },
    [updateSettings],
  );

  const handlePrev = useCallback(() => {
    if (activeIndex <= 0) {
      return;
    }
    if (settings.selectedTab === '내 판례함') {
      const target = activeList[activeIndex - 1];
      if (target) {
        setLibraryReaderId(target.id);
      }
      return;
    }
    setCurrentIndex(activeIndex - 1);
  }, [activeIndex, activeList, settings.selectedTab]);

  const handleNext = useCallback(() => {
    if (activeIndex < 0 || activeIndex >= activeList.length - 1) {
      return;
    }
    if (settings.selectedTab === '내 판례함') {
      const target = activeList[activeIndex + 1];
      if (target) {
        setLibraryReaderId(target.id);
      }
      return;
    }
    setCurrentIndex(activeIndex + 1);
  }, [activeIndex, activeList, settings.selectedTab]);

  // Keyboard navigation (ArrowLeft / ArrowRight)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey
      ) {
        return;
      }
      if (!activePrecedent || isEditableElement(event.target)) {
        return;
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        handlePrev();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        handleNext();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [activePrecedent, handleNext, handlePrev]);

  const handleToggleSpeak = useCallback(() => {
    const ctrl = activeSpeechCtrlRef.current;
    if (!activePrecedent || !ctrl) {
      return;
    }
    const currentSpeech = ctrl.getState();
    if (currentSpeech.status === 'speaking') {
      ctrl.stop();
      setSpeechState(ctrl.getState());
      return;
    }
    const started = ctrl.speak(activePrecedent, settings.speechRate);
    const nextState = ctrl.getState();
    setSpeechState(nextState);
    if (!started && nextState.error) {
      showToast(nextState.error);
    }
  }, [activePrecedent, settings.speechRate, showToast]);

  const handleChangeSpeechRate = useCallback(
    (rate: SpeechRate) => {
      const ctrl = activeSpeechCtrlRef.current;
      if (ctrl) {
        ctrl.setRate(rate);
        setSpeechState(ctrl.getState());
      }
      void updateSettings({ speechRate: rate });
    },
    [updateSettings],
  );

  const handleToggleBookmark = useCallback(async () => {
    if (!activePrecedent) {
      return;
    }
    const gen = bookmarkGuardRef.current.next();
    const targetId = activePrecedent.id;
    const currentlyBookmarked = bookmarkedIds.has(targetId);

    if (currentlyBookmarked) {
      setBookmarks((prev) => prev.filter((b) => b.precedentId !== targetId));
      if (libraryReaderId === targetId) {
        setLibraryReaderId(null);
      }
      showToast('내 판례함에서 보관을 해제했습니다.');
      bookmarkWriteQueueRef.current = bookmarkWriteQueueRef.current
        .then(async () => {
          await store.deleteBookmark(targetId);
        })
        .catch(() => {});
      await bookmarkWriteQueueRef.current;
      return;
    }

    const entry: BookmarkEntry = {
      precedentId: targetId,
      folder: activePrecedent.isEnBanc ? '전원합의체' : activePrecedent.category,
      note: '',
      savedAt: new Date().toISOString(),
      snapshot: activePrecedent,
    };
    setBookmarks((prev) => [entry, ...prev.filter((b) => b.precedentId !== entry.precedentId)]);
    showToast('내 판례함에 보관했습니다.');
    bookmarkWriteQueueRef.current = bookmarkWriteQueueRef.current
      .then(async () => {
        const saved = await store.putBookmark(entry);
        if (saved && bookmarkGuardRef.current.isCurrent(gen)) {
          setBookmarks((prev) => [
            saved,
            ...prev.filter((b) => b.precedentId !== saved.precedentId),
          ]);
        }
      })
      .catch(() => {});
    await bookmarkWriteQueueRef.current;
  }, [activePrecedent, bookmarkedIds, libraryReaderId, showToast, store]);

  const handleUpdateBookmark = useCallback(
    async (precedentId: string, folder: string, note: string) => {
      const gen = bookmarkGuardRef.current.next();
      const existing = bookmarks.find((b) => b.precedentId === precedentId);
      const snapshot = existing?.snapshot ?? catalogById.get(precedentId);
      const updatedEntry: BookmarkEntry = {
        precedentId,
        folder: folder.trim() || '기본 보관함',
        note,
        savedAt: new Date().toISOString(),
        ...(snapshot ? { snapshot } : {}),
      };
      setBookmarks((prev) => [
        updatedEntry,
        ...prev.filter((b) => b.precedentId !== updatedEntry.precedentId),
      ]);
      showToast('폴더와 메모를 저장했습니다.');
      bookmarkWriteQueueRef.current = bookmarkWriteQueueRef.current
        .then(async () => {
          const saved = await store.putBookmark(updatedEntry);
          if (saved && bookmarkGuardRef.current.isCurrent(gen)) {
            setBookmarks((prev) => [
              saved,
              ...prev.filter((b) => b.precedentId !== saved.precedentId),
            ]);
          }
        })
        .catch(() => {});
      await bookmarkWriteQueueRef.current;
    },
    [bookmarks, catalogById, showToast, store],
  );

  const handleRemoveBookmark = useCallback(
    async (precedentId: string) => {
      bookmarkGuardRef.current.next();
      setBookmarks((prev) => prev.filter((b) => b.precedentId !== precedentId));
      if (libraryReaderId === precedentId) {
        setLibraryReaderId(null);
      }
      showToast('내 판례함에서 보관을 해제했습니다.');
      bookmarkWriteQueueRef.current = bookmarkWriteQueueRef.current
        .then(async () => {
          await store.deleteBookmark(precedentId);
        })
        .catch(() => {});
      await bookmarkWriteQueueRef.current;
    },
    [libraryReaderId, showToast, store],
  );

  const handleShare = useCallback(async () => {
    if (!activePrecedent || isSharing) {
      return;
    }
    setIsSharing(true);
    try {
      const result = await sharePrecedentFn(activePrecedent);
      showToast(result.message);
    } finally {
      setIsSharing(false);
    }
  }, [activePrecedent, isSharing, sharePrecedentFn, showToast]);

  const handleExportBackup = useCallback(() => {
    const json = exportLibraryBackup({
      settings,
      bookmarks,
      readIds: Array.from(readIds),
    });
    const dateSlug = new Date().toISOString().slice(0, 10);
    const downloaded = triggerJsonDownload(json, `lawmate-backup-${dateSlug}.json`);
    showToast(
      downloaded
        ? `판례함 백업을 내보냈습니다 (${bookmarks.length}건).`
        : '백업 JSON을 생성했습니다.',
    );
  }, [bookmarks, readIds, settings, showToast]);

  const handleImportBackupFile = useCallback(
    async (file: File) => {
      try {
        const rawText = await readFileTextSafely(file);
        const result = await importLibraryBackup(rawText, store, 'merge');
        if (!result.ok) {
          showToast(result.error);
          return;
        }

        const bGen = bookmarkGuardRef.current.next();
        const rGen = readGuardRef.current.next();
        const [reloadedBookmarks, reloadedReadIds] = await Promise.all([
          store.getBookmarks(),
          store.getReadIds(),
        ]);
        if (bookmarkGuardRef.current.isCurrent(bGen)) {
          setBookmarks(reloadedBookmarks);
        }
        if (readGuardRef.current.isCurrent(rGen)) {
          setReadIds((prev) => new Set([...prev, ...reloadedReadIds]));
        }
        if (result.settings) {
          await updateSettings(result.settings);
        }

        showToast(`백업 가져오기 완료 (보관 판례 ${result.importedBookmarks}건).`);
      } catch {
        showToast('백업 파일을 읽는 중 오류가 발생했습니다.');
      }
    },
    [showToast, store, updateSettings],
  );

  const latestDecisionDate = useMemo(() => {
    let maxDate = '';
    for (const item of precedents) {
      if (item.decisionDate > maxDate) {
        maxDate = item.decisionDate;
      }
    }
    return maxDate;
  }, [precedents]);
  const enBancCount = tabCounts['전원합의체'];
  const isSpeaking = speechState.status === 'speaking';

  return (
    <div
      className="flex min-h-screen flex-col"
      style={{
        backgroundColor: 'var(--lawmate-bg)',
        color: 'var(--lawmate-ink)',
      }}
    >
      <div className="mx-auto w-full max-w-3xl flex-1 px-4 pb-8 sm:px-6">
        <Header
          latestDecisionDate={latestDecisionDate}
          totalCount={precedents.length}
          enBancCount={enBancCount}
          feedStatus={feedStatus}
          theme={settings.theme}
          fontSize={settings.fontSize}
          speechRate={speechState.rate}
          isSpeaking={isSpeaking}
          canSpeak={activePrecedent !== null}
          isBookmarked={activePrecedent !== null && bookmarkedIds.has(activePrecedent.id)}
          canBookmark={activePrecedent !== null}
          onToggleSpeak={handleToggleSpeak}
          onChangeSpeechRate={handleChangeSpeechRate}
          onToggleBookmark={handleToggleBookmark}
          onCycleFontSize={() =>
            void updateSettings({ fontSize: nextFontSize(settings.fontSize) })
          }
          onToggleTheme={() =>
            void updateSettings({
              theme: settings.theme === 'dark' ? 'light' : 'dark',
            })
          }
        />

        <CategoryStrip
          selectedTab={settings.selectedTab}
          counts={tabCounts}
          onSelectTab={handleSelectTab}
        />

        <main className="mt-5">
          {isLibraryListMode ? (
            <LibraryView
              bookmarks={bookmarks}
              catalogById={catalogById}
              onOpenPrecedent={(precedent) => setLibraryReaderId(precedent.id)}
              onUpdateBookmark={handleUpdateBookmark}
              onRemoveBookmark={handleRemoveBookmark}
              onExportBackup={handleExportBackup}
              onImportBackupFile={handleImportBackupFile}
            />
          ) : activePrecedent ? (
            <div className="space-y-4">
              {settings.selectedTab === '내 판례함' ? (
                <div>
                  <button
                    type="button"
                    onClick={() => {
                      const ctrl = activeSpeechCtrlRef.current;
                      if (ctrl) {
                        ctrl.stop();
                        setSpeechState(ctrl.getState());
                      }
                      setLibraryReaderId(null);
                    }}
                    className="min-h-[44px] cursor-pointer rounded-lg border px-3.5 py-2 text-sm font-medium"
                    style={{
                      backgroundColor: 'var(--lawmate-panel)',
                      color: 'var(--lawmate-ink)',
                      borderColor: 'var(--lawmate-border)',
                    }}
                  >
                    ← 내 판례함 목록으로
                  </button>
                </div>
              ) : null}

              <PrecedentCard
                key={activePrecedent.id}
                precedent={activePrecedent}
                isRead={readIds.has(activePrecedent.id)}
              />
            </div>
          ) : (
            <div
              className="rounded-xl border p-8 text-center"
              style={{
                backgroundColor: 'var(--lawmate-card)',
                borderColor: 'var(--lawmate-border)',
              }}
            >
              <p className="lawmate-body-text font-medium">
                선택하신 분류에 해당하는 판례가 아직 없습니다.
              </p>
            </div>
          )}
        </main>
      </div>

      {!isLibraryListMode ? (
        <BottomActionBar
          currentIndex={activeIndex}
          totalCount={activeList.length}
          canShare={activePrecedent !== null}
          isSharing={isSharing}
          onShare={handleShare}
          onPrev={handlePrev}
          onNext={handleNext}
        />
      ) : null}

      <Toast message={toastMessage} />
    </div>
  );
}

export default App;
