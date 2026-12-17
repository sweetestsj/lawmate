// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { StrictMode } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App.tsx';
import {
  DEFAULT_USER_SETTINGS,
  SCHEMA_VERSION,
  SEED_PRECEDENTS,
  type Precedent,
} from '../core/index.ts';
import { createFeedLoader } from '../services/feedLoader.ts';
import { createSpeechController } from '../services/speech.ts';
import { createLawmateStore } from '../storage/db.ts';

class MockUtterance {
  text: string;
  lang = '';
  rate = 1;
  voice: SpeechSynthesisVoice | null = null;
  onend: ((ev: Event) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;

  constructor(text: string) {
    this.text = text;
  }
}

function createIsolatedDeps(dbName: string) {
  const idb = new IDBFactory();
  const store = createLawmateStore({ dbName, indexedDB: idb });

  const spokenUtterances: MockUtterance[] = [];
  const cancelSpy = vi.fn();
  const speakSpy = vi.fn((u: SpeechSynthesisUtterance) => {
    spokenUtterances.push(u as unknown as MockUtterance);
  });
  const synthesis = {
    speak: speakSpy,
    cancel: cancelSpy,
    getVoices: () => [{ lang: 'ko-KR', name: 'Korean' }] as unknown as SpeechSynthesisVoice[],
  } as unknown as SpeechSynthesis;

  const speechController = createSpeechController({
    synthesis,
    UtteranceCtor: MockUtterance as unknown as typeof SpeechSynthesisUtterance,
  });

  return {
    idb,
    store,
    spokenUtterances,
    cancelSpy,
    speakSpy,
    speechController,
  };
}

describe('App: Classic Legal Journal UI integration', () => {
  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.theme;
    delete document.documentElement.dataset.fontSize;
  });

  afterEach(async () => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders instant 0ms seed baseline with 전원합의체 first, supports 1-tap font-size & theme toggles inside React StrictMode', async () => {
    const user = userEvent.setup();
    const { store, speechController } = createIsolatedDeps('app-ui-toggles');

    const { unmount } = render(
      <StrictMode>
        <App
          store={store}
          settingsStorage={localStorage}
          speechController={speechController}
        />
      </StrictMode>,
    );

    // Instant deterministic baseline
    expect(screen.getByRole('heading', { name: '오늘의 대법원 판례' })).toBeInTheDocument();
    expect(screen.getByText(SEED_PRECEDENTS[0]!.title)).toBeInTheDocument();
    expect(screen.getByText(/대법원 2025\. 12\. 18\. 선고 2023다245678 전원합의체 판결/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '판시사항' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '판결요지' })).toBeInTheDocument();

    expect(document.documentElement.dataset.fontSize).toBe('base');
    expect(document.documentElement.dataset.theme).toBe('light');

    // Cycle 3-step font size: 기본 -> 크게 -> 아주 크게 -> 기본
    await user.click(screen.getByRole('button', { name: /글자 크기 변경/ }));
    expect(document.documentElement.dataset.fontSize).toBe('large');
    expect(screen.getByRole('button', { name: /글자 크기 변경/ })).toHaveTextContent('크게');

    await user.click(screen.getByRole('button', { name: /글자 크기 변경/ }));
    expect(document.documentElement.dataset.fontSize).toBe('xlarge');
    expect(screen.getByRole('button', { name: /글자 크기 변경/ })).toHaveTextContent('아주 크게');

    // Toggle theme Light -> Dark
    await user.click(screen.getByRole('button', { name: /다크 테마로 전환/ }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(screen.getByRole('button', { name: /라이트 테마로 전환/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    unmount();
    await store.close();
  });

  it('switches category tabs, expands 3-layer drawer, and omits unsafe source links', async () => {
    const user = userEvent.setup();
    const { store, speechController } = createIsolatedDeps('app-ui-tabs-drawer');

    const unsafeUrlPrecedent: Precedent = {
      ...SEED_PRECEDENTS[0]!,
      id: 'unsafe-url-prec',
      sourceUrl: 'javascript:alert(1)',
    };

    render(
      <App
        store={store}
        settingsStorage={localStorage}
        speechController={speechController}
        initialPrecedents={[unsafeUrlPrecedent, ...SEED_PRECEDENTS.slice(1)]}
      />,
    );

    // Layer 3 drawer starts collapsed
    const drawerBtn = screen.getByRole('button', { name: /참조조문 및 판결 전문 보기/ });
    expect(drawerBtn).toHaveAttribute('aria-expanded', 'false');
    await user.click(drawerBtn);
    expect(drawerBtn).toHaveAttribute('aria-expanded', 'true');

    expect(screen.getByRole('heading', { name: '참조조문' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '참조판례' })).toBeInTheDocument();
    // Unsafe URL must NOT render an <a> link
    expect(screen.queryByRole('link', { name: /원문 보기/ })).not.toBeInTheDocument();

    // Expand full text inside drawer
    const fullTextBtn = screen.getByRole('button', { name: '판결 전문 보기' });
    await user.click(fullTextBtn);
    expect(fullTextBtn).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/원고는 피고 신탁회사가 담보신탁을 원인으로/)).toBeInTheDocument();

    // Switch to 민사 tab (should show 3 civil cases & valid law.go.kr link on second civil case)
    const tablist = screen.getByRole('tablist', { name: '판례 분류 탭' });
    await user.click(within(tablist).getByRole('tab', { name: /민사/ }));
    expect(within(tablist).getByRole('tab', { name: /민사/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('1 / 3')).toBeInTheDocument();

    // Navigate to next civil case with valid law.go.kr URL
    await user.click(screen.getByRole('button', { name: '다음 판례' }));
    expect(screen.getByText('2 / 3')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /참조조문 및 판결 전문 보기/ }));
    const link = screen.getByRole('link', { name: /law\.go\.kr\)? 원문 보기/ });
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(link).toHaveAttribute('target', '_blank');

    // Switch to 형사 tab
    await user.click(within(tablist).getByRole('tab', { name: /형사/ }));
    expect(screen.getByText('1 / 3')).toBeInTheDocument();

    await store.close();
  });

  it('supports 이전/다음 navigation, boundary disabled states, ArrowLeft/ArrowRight keyboard shortcuts, and 1-tap share toast', async () => {
    const user = userEvent.setup();
    const { store, speechController } = createIsolatedDeps('app-ui-nav-share');
    const shareSpy = vi.fn(async () => ({
      ok: true as const,
      method: 'clipboard' as const,
      message: '판례 요지가 복사되었습니다. 카카오톡 등에 붙여넣으세요.',
    }));

    render(
      <App
        store={store}
        settingsStorage={localStorage}
        speechController={speechController}
        sharePrecedentFn={shareSpy}
      />,
    );

    const prevBtn = screen.getByRole('button', { name: '이전 판례' });
    const nextBtn = screen.getByRole('button', { name: '다음 판례' });

    expect(prevBtn).toBeDisabled();
    expect(nextBtn).toBeEnabled();
    expect(screen.getByText('1 / 4')).toBeInTheDocument();

    await user.click(nextBtn);
    expect(screen.getByText('2 / 4')).toBeInTheDocument();
    expect(prevBtn).toBeEnabled();
    expect(screen.getByText(SEED_PRECEDENTS[1]!.title)).toBeInTheDocument();

    // Keyboard navigation
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByText('3 / 4')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(screen.getByText('2 / 4')).toBeInTheDocument();

    // 1-tap share triggers sharePrecedentFn and displays status toast
    await user.click(screen.getByRole('button', { name: /요지 복사 · 카톡 공유/ }));
    expect(shareSpy).toHaveBeenCalledTimes(1);
    expect(shareSpy).toHaveBeenCalledWith(SEED_PRECEDENTS[1]!);
    expect(screen.getByRole('status')).toHaveTextContent('판례 요지가 복사되었습니다');

    await store.close();
  });

  it('controls Korean TTS playback, speed selection, and cancels cleanly on precedent switch without stale callbacks overriding state', async () => {
    const user = userEvent.setup();
    const { store, speechController, spokenUtterances, cancelSpy } =
      createIsolatedDeps('app-ui-tts');

    render(
      <App
        store={store}
        settingsStorage={localStorage}
        speechController={speechController}
      />,
    );

    // Start speech
    await user.click(screen.getByRole('button', { name: '음성으로 듣기' }));
    expect(screen.getByRole('button', { name: '음성 읽기 정지' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByText('한국어 음성 낭독 중')).toBeInTheDocument();
    expect(spokenUtterances).toHaveLength(1);
    expect(spokenUtterances[0]?.rate).toBe(1.0);

    // Change speed to 1.1× while speaking
    await user.click(screen.getByRole('button', { name: '1.1×' }));
    expect(spokenUtterances).toHaveLength(2);
    expect(spokenUtterances[1]?.rate).toBe(1.1);

    // Switch precedent -> speech stops cleanly
    const priorUtterance = spokenUtterances[1]!;
    await user.click(screen.getByRole('button', { name: '다음 판례' }));
    expect(cancelSpy).toHaveBeenCalled();
    expect(screen.queryByText('한국어 음성 낭독 중')).not.toBeInTheDocument();

    // Stale callback from prior utterance must not disrupt new state
    priorUtterance.onerror?.(new Event('error'));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    await store.close();
  });

  it('supports 내 판례함 bookmarking, folder & note IndexedDB persistence, offline search, and JSON backup export/import', async () => {
    const user = userEvent.setup();
    const { idb, store, speechController } = createIsolatedDeps('app-ui-library');

    render(
      <App
        store={store}
        settingsStorage={localStorage}
        speechController={speechController}
      />,
    );

    // Bookmark first and second rulings
    await user.click(screen.getByRole('button', { name: '내 판례함에 보관' }));
    expect(screen.getByRole('button', { name: '내 판례함에서 보관 해제' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await user.click(screen.getByRole('button', { name: '다음 판례' }));
    await user.click(screen.getByRole('button', { name: '내 판례함에 보관' }));

    // Open 내 판례함 tab
    const tablist = screen.getByRole('tablist', { name: '판례 분류 탭' });
    await user.click(within(tablist).getByRole('tab', { name: /내 판례함/ }));

    expect(screen.getByText(SEED_PRECEDENTS[0]!.title)).toBeInTheDocument();
    expect(screen.getByText(SEED_PRECEDENTS[1]!.title)).toBeInTheDocument();

    // Edit folder & personal note on first card
    const editButtons = screen.getAllByRole('button', { name: '폴더·메모 편집' });
    await user.click(editButtons[0]!);
    const folderInput = screen.getByLabelText('폴더 이름');
    const noteInput = screen.getByLabelText('개인 메모');

    await user.clear(folderInput);
    await user.type(folderInput, '핵심 연구');
    await user.type(noteInput, '다음 세미나 참고 판례');
    await user.click(screen.getByRole('button', { name: '저장' }));

    expect(screen.getByText('메모: 다음 세미나 참고 판례')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '핵심 연구' })).toBeInTheDocument();

    // Offline search by caseNumber with spaces
    const searchInput = screen.getByLabelText('내 판례함 검색');
    await user.type(searchInput, '2023 다 245678');
    expect(screen.getByText(SEED_PRECEDENTS[0]!.title)).toBeInTheDocument();
    expect(screen.queryByText(SEED_PRECEDENTS[1]!.title)).not.toBeInTheDocument();

    // Clear search & verify folder filter chip works
    await user.clear(searchInput);
    await user.click(screen.getByRole('button', { name: '핵심 연구' }));
    expect(screen.getByText(SEED_PRECEDENTS[0]!.title)).toBeInTheDocument();
    expect(screen.queryByText(SEED_PRECEDENTS[1]!.title)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '전체' }));

    // Open saved precedent inside library reader and return
    const readButtons = screen.getAllByRole('button', { name: '판례 읽기' });
    await user.click(readButtons[0]!);
    expect(screen.getByRole('button', { name: '← 내 판례함 목록으로' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '← 내 판례함 목록으로' }));

    // Verify IndexedDB reload persistence by opening a second store instance
    const reloadedStore = createLawmateStore({ dbName: 'app-ui-library', indexedDB: idb });
    const persisted = await reloadedStore.getBookmarks();
    expect(persisted).toHaveLength(2);
    expect(persisted.some((b) => b.folder === '핵심 연구' && b.note === '다음 세미나 참고 판례')).toBe(
      true,
    );

    // JSON export toast
    await user.click(screen.getByRole('button', { name: 'JSON 백업 내보내기' }));
    expect(screen.getByRole('status')).toHaveTextContent('백업');

    // Malformed backup file import shows fail-closed error toast
    const fileInput = screen.getByLabelText('JSON 백업 파일 선택');
    const badFile = new File(['{corrupt-json'], 'broken.json', { type: 'application/json' });
    fireEvent.change(fileInput, { target: { files: [badFile] } });
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('JSON 파싱에 실패했습니다');
    });

    // Valid backup file import adds archived snapshot precedent
    const validBackupJson = JSON.stringify({
      version: 1,
      exportedAt: '2025-12-20T00:00:00Z',
      bookmarks: [
        {
          precedentId: SEED_PRECEDENTS[5]!.id,
          folder: '가져온 판례',
          note: '백업에서 복원',
          savedAt: '2025-12-20T00:00:00Z',
          snapshot: SEED_PRECEDENTS[5]!,
        },
      ],
      readIds: [],
    });
    const goodFile = new File([validBackupJson], 'backup.json', { type: 'application/json' });
    fireEvent.change(fileInput, { target: { files: [goodFile] } });
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('백업 가져오기 완료');
    });
    expect(screen.getByText(SEED_PRECEDENTS[5]!.title)).toBeInTheDocument();

    // Remove a bookmark
    const removeButtons = screen.getAllByRole('button', { name: '보관 해제' });
    await user.click(removeButtons[0]!);
    expect(screen.getByRole('status')).toHaveTextContent('보관을 해제했습니다');

    await reloadedStore.close();
    await store.close();
  });

  it('regression: preserves pre-existing IndexedDB readIds alongside active mount markRead in UI & backup export', async () => {
    const user = userEvent.setup();
    const { store, speechController } = createIsolatedDeps('app-readids-hydrate');

    // Pre-populate historical read state prior to mount
    await store.markRead(SEED_PRECEDENTS[1]!.id, '2025-12-18T08:00:00Z');
    await store.markRead(SEED_PRECEDENTS[2]!.id, '2025-12-18T09:00:00Z');

    const OrigBlob = globalThis.Blob;
    let exportedJsonText = '';
    globalThis.Blob = function SpyBlob(parts?: BlobPart[], options?: BlobPropertyBag) {
      if (Array.isArray(parts) && typeof parts[0] === 'string') {
        exportedJsonText = parts[0];
      }
      return new OrigBlob(parts, options);
    } as unknown as typeof Blob;

    try {
      render(
        <App
          store={store}
          settingsStorage={localStorage}
          speechController={speechController}
        />,
      );

      // Wait for async readIds hydration + mount markRead for SEED_PRECEDENTS[0]
      await waitFor(async () => {
        const persisted = await store.getReadIds();
        expect(persisted).toContain(SEED_PRECEDENTS[0]!.id);
      });

      const tablist = screen.getByRole('tablist', { name: '판례 분류 탭' });
      await user.click(within(tablist).getByRole('tab', { name: /내 판례함/ }));
      await user.click(screen.getByRole('button', { name: 'JSON 백업 내보내기' }));

      const parsedBackup = JSON.parse(exportedJsonText) as { readIds: string[] };
      expect(parsedBackup.readIds).toContain(SEED_PRECEDENTS[0]!.id);
      expect(parsedBackup.readIds).toContain(SEED_PRECEDENTS[1]!.id);
      expect(parsedBackup.readIds).toContain(SEED_PRECEDENTS[2]!.id);
    } finally {
      globalThis.Blob = OrigBlob;
      await store.close();
    }
  });

  it('regression: falls back selected custom folder to 전체 when its last bookmark is deleted or moved', async () => {
    const user = userEvent.setup();
    const { store, speechController } = createIsolatedDeps('app-vanished-folder');

    await store.putBookmark({
      precedentId: SEED_PRECEDENTS[0]!.id,
      folder: '커스텀폴더',
      note: '임시',
      savedAt: '2025-12-18T10:00:00Z',
      snapshot: SEED_PRECEDENTS[0]!,
    });
    await store.putBookmark({
      precedentId: SEED_PRECEDENTS[1]!.id,
      folder: '형사',
      note: '',
      savedAt: '2025-12-18T09:00:00Z',
      snapshot: SEED_PRECEDENTS[1]!,
    });

    render(
      <App
        store={store}
        settingsStorage={localStorage}
        speechController={speechController}
      />,
    );

    const tablist = screen.getByRole('tablist', { name: '판례 분류 탭' });
    await user.click(within(tablist).getByRole('tab', { name: /내 판례함/ }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '커스텀폴더' })).toBeInTheDocument();
    });

    // Select custom folder filter
    await user.click(screen.getByRole('button', { name: '커스텀폴더' }));
    expect(screen.getByRole('button', { name: '커스텀폴더' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByText(SEED_PRECEDENTS[0]!.title)).toBeInTheDocument();
    expect(screen.queryByText(SEED_PRECEDENTS[1]!.title)).not.toBeInTheDocument();

    // Delete the only bookmark in '커스텀폴더'
    await user.click(screen.getByRole('button', { name: '보관 해제' }));

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: '커스텀폴더' })).not.toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: '전체' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(SEED_PRECEDENTS[1]!.title)).toBeInTheDocument();

    await store.close();
  });

  it('regression: syncs asynchronously hydrated speechRate to speech controller', async () => {
    const user = userEvent.setup();
    const { store, speechController, spokenUtterances } = createIsolatedDeps('app-speechrate-sync');

    await store.saveSettings({
      ...DEFAULT_USER_SETTINGS,
      speechRate: 0.9,
    });

    render(
      <App
        store={store}
        settingsStorage={localStorage}
        speechController={speechController}
      />,
    );

    // Wait for IndexedDB settings hydration to apply speechRate: 0.9
    await waitFor(() => {
      expect(speechController.getState().rate).toBe(0.9);
    });

    await user.click(screen.getByRole('button', { name: '음성으로 듣기' }));
    expect(spokenUtterances).toHaveLength(1);
    expect(spokenUtterances[0]?.rate).toBe(0.9);
    expect(screen.getByRole('button', { name: '0.9×' })).toHaveAttribute('aria-pressed', 'true');

    await store.close();
  });

  it('upgrades App seamlessly from 0ms seed baseline to live feedLoader payload and shows 최신 반영 status', async () => {
    const { store, speechController } = createIsolatedDeps('app-feed-upgrade');
    const liveRuling: Precedent = {
      ...SEED_PRECEDENTS[0]!,
      id: 'prec-live-999999',
      caseNumber: '2026다999999',
      decisionDate: '2026-12-17',
      title: '실시간 동기화된 전원합의체 최신 판례',
    };

    const feedLoader = createFeedLoader({
      store,
      fetchImpl: vi.fn(async () => ({
        ok: true,
        json: async () => ({
          version: SCHEMA_VERSION,
          generatedAt: '2026-12-17T07:00:00Z',
          source: 'law.go.kr',
          precedents: [liveRuling, ...SEED_PRECEDENTS],
        }),
      })) as unknown as typeof fetch,
    });

    render(
      <App
        store={store}
        settingsStorage={localStorage}
        speechController={speechController}
        feedLoader={feedLoader}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('실시간 동기화된 전원합의체 최신 판례')).toBeInTheDocument();
    });
    expect(screen.getByText(/최신 반영/)).toBeInTheDocument();

    feedLoader.dispose();
    await store.close();
  });
});
