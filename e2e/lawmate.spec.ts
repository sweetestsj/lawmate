import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

async function assertNoHorizontalOverflow(page: Page): Promise<void> {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
}

test.describe('Lawmate real-Chromium E2E verification', () => {
  let pageErrors: Error[] = [];

  test.beforeEach(async ({ page }) => {
    pageErrors = [];
    page.on('pageerror', (error) => {
      pageErrors.push(error);
    });
  });

  test.afterEach(() => {
    expect(pageErrors).toEqual([]);
  });

  test('mobile (390x844): typography scale, light/dark modes, zero horizontal overflow & anti-flash reload persistence', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');

    await expect(page.getByRole('heading', { name: '오늘의 대법원 판례' })).toBeVisible();
    await expect(page.getByText('2023다245678')).toBeVisible();

    const body = page.locator('body');
    const titleEl = page.locator('.lawmate-title-text').first();
    const bodyTextEl = page.locator('.lawmate-body-text').first();

    // Base (14px body / 17px title) + Warm Ivory Light (#FAF7F0 -> rgb(250, 247, 240))
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(page.locator('html')).toHaveAttribute('data-font-size', 'base');
    await expect(body).toHaveCSS('background-color', 'rgb(250, 247, 240)');
    await expect(bodyTextEl).toHaveCSS('font-size', '14px');
    await expect(titleEl).toHaveCSS('font-size', '17px');
    await assertNoHorizontalOverflow(page);

    // Cycle to 크게 (16px body / 19px title)
    await page.getByRole('button', { name: /글자 크기 변경/ }).click();
    await expect(page.locator('html')).toHaveAttribute('data-font-size', 'large');
    await expect(bodyTextEl).toHaveCSS('font-size', '16px');
    await expect(titleEl).toHaveCSS('font-size', '19px');
    await assertNoHorizontalOverflow(page);

    // Cycle to 아주 크게 (18.5px body / 22px title)
    await page.getByRole('button', { name: /글자 크기 변경/ }).click();
    await expect(page.locator('html')).toHaveAttribute('data-font-size', 'xlarge');
    await expect(bodyTextEl).toHaveCSS('font-size', '18.5px');
    await expect(titleEl).toHaveCSS('font-size', '22px');
    await assertNoHorizontalOverflow(page);

    // Toggle Dark mode (#181614 -> rgb(24, 22, 20))
    await page.getByRole('button', { name: /다크 테마로 전환/ }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(body).toHaveCSS('background-color', 'rgb(24, 22, 20)');
    await assertNoHorizontalOverflow(page);

    // Reload and verify anti-flash persistence
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('html')).toHaveAttribute('data-font-size', 'xlarge');
    await expect(body).toHaveCSS('background-color', 'rgb(24, 22, 20)');
    await expect(bodyTextEl).toHaveCSS('font-size', '18.5px');
    await expect(titleEl).toHaveCSS('font-size', '22px');
    await assertNoHorizontalOverflow(page);
  });

  test('desktop (1280x800): category strip, 3-layer drawer & 이전/다음 navigation', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    const tablist = page.getByRole('tablist', { name: '판례 분류 탭' });
    await expect(tablist.getByRole('tab', { name: /전원합의체/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.getByText(/대법원 2025\. 12\. 18\. 선고 2023다245678 전원합의체 판결/)).toBeVisible();

    // Open Layer 3 drawer + full text
    const drawerBtn = page.getByRole('button', { name: /참조조문 및 판결 전문 보기/ });
    await drawerBtn.click();
    await expect(drawerBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('heading', { name: '참조조문' })).toBeVisible();
    await expect(page.getByRole('heading', { name: '참조판례' })).toBeVisible();

    const extLink = page.getByRole('link', { name: /law\.go\.kr\)? 원문 보기/ });
    await expect(extLink).toHaveAttribute('target', '_blank');
    await expect(extLink).toHaveAttribute('rel', 'noopener noreferrer');

    await page.getByRole('button', { name: '판결 전문 보기', exact: true }).click();
    await expect(page.getByText(/원고는 피고 신탁회사가 담보신탁을 원인으로/)).toBeVisible();
    await assertNoHorizontalOverflow(page);

    // Navigate 다음 / 이전
    const prevBtn = page.getByRole('button', { name: '이전 판례' });
    const nextBtn = page.getByRole('button', { name: '다음 판례' });
    await expect(prevBtn).toBeDisabled();
    await nextBtn.click();
    await expect(page.getByText('2 / 4')).toBeVisible();
    await expect(prevBtn).toBeEnabled();
    await prevBtn.click();
    await expect(page.getByText('1 / 4')).toBeVisible();

    // Switch through category tabs
    for (const tabName of ['민사', '형사', '행정', '상사·조세', '가사'] as const) {
      await tablist.getByRole('tab', { name: new RegExp(tabName) }).click();
      await expect(tablist.getByRole('tab', { name: new RegExp(tabName) })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await assertNoHorizontalOverflow(page);
    }
  });

  test('1-tap 요지 복사 · 카톡 공유 copies formatted summary to real clipboard and shows toast', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/');

    await page.getByRole('button', { name: /요지 복사 · 카톡 공유/ }).click();

    await expect(page.getByRole('status')).toContainText('복사되었습니다');

    const clipboardText = await page.evaluate(() => navigator.clipboard.readText());
    expect(clipboardText).toContain('2023다245678');
    expect(clipboardText).toContain('2025. 12. 18.');
    expect(clipboardText).toContain('대항력을 취득한 임차인');
    expect(clipboardText).toContain('https://www.law.go.kr/');
  });

  test('Korean TTS controls render speed options (0.9×/1.0×/1.1×) and toggle cleanly', async ({
    page,
    context,
  }) => {
    // 1. Unmodified browser speechSynthesis check (zero pageerror even when headless Linux lacks voices)
    await page.goto('/');
    const speechSupported = await page.evaluate(
      () =>
        typeof window.speechSynthesis !== 'undefined' &&
        typeof window.SpeechSynthesisUtterance === 'function',
    );
    expect(speechSupported).toBe(true);
    await page.getByRole('button', { name: '음성으로 듣기' }).click();
    const hasOsVoices = await page.evaluate(() => window.speechSynthesis.getVoices().length > 0);
    if (!hasOsVoices) {
      await expect(page.getByRole('status')).toContainText('음성 재생');
    }

    // 2. Full interactive speed control & stop flow
    const activePage = await context.newPage();
    activePage.on('pageerror', (error) => {
      pageErrors.push(error);
    });
    await activePage.addInitScript(() => {
      const synth = window.speechSynthesis;
      if (synth && synth.getVoices().length === 0) {
        let activeUtterance: SpeechSynthesisUtterance | null = null;
        Object.defineProperty(synth, 'speak', {
          configurable: true,
          value: (u: SpeechSynthesisUtterance) => {
            activeUtterance = u;
          },
        });
        Object.defineProperty(synth, 'cancel', {
          configurable: true,
          value: () => {
            activeUtterance = null;
          },
        });
        void activeUtterance;
      }
    });

    await activePage.goto('/');
    await activePage.getByRole('button', { name: '음성으로 듣기' }).click();

    const stopBtn = activePage.getByRole('button', { name: '음성 읽기 정지' });
    await expect(stopBtn).toBeVisible();
    await expect(activePage.getByRole('group', { name: '음성 읽기 속도' })).toBeVisible();
    await activePage.getByRole('button', { name: '0.9×' }).click();
    await expect(activePage.getByRole('button', { name: '0.9×' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await activePage.getByRole('button', { name: '1.1×' }).click();
    await expect(activePage.getByRole('button', { name: '1.1×' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await stopBtn.click();
    await expect(activePage.getByRole('button', { name: '음성으로 듣기' })).toBeVisible();
    await activePage.close();
  });

  test('내 판례함 persists bookmarks, custom folders & notes in real IndexedDB across reload, supports offline search & JSON backup', async ({
    page,
  }) => {
    await page.goto('/');

    // Bookmark 1st and 2nd rulings
    await page.getByRole('button', { name: '내 판례함에 보관' }).click();
    await expect(page.getByRole('button', { name: '내 판례함에서 보관 해제' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.getByRole('button', { name: '다음 판례' }).click();
    await page.getByRole('button', { name: '내 판례함에 보관' }).click();

    // Open 내 판례함
    const tablist = page.getByRole('tablist', { name: '판례 분류 탭' });
    await tablist.getByRole('tab', { name: /내 판례함/ }).click();

    // Edit folder & note on first bookmark
    await page.getByRole('button', { name: '폴더·메모 편집' }).first().click();
    const folderInput = page.getByLabel('폴더 이름');
    await folderInput.fill('실무 연구');
    await page.getByLabel('개인 메모').fill('실제 IndexedDB 영구 저장 확인');
    await page.getByRole('button', { name: '저장' }).click();

    await expect(page.getByText('메모: 실제 IndexedDB 영구 저장 확인')).toBeVisible();

    // Reload page and confirm real IndexedDB persistence
    await page.reload();
    await tablist.getByRole('tab', { name: /내 판례함/ }).click();
    await expect(page.getByText('메모: 실제 IndexedDB 영구 저장 확인')).toBeVisible();
    await expect(page.getByRole('button', { name: '실무 연구' })).toBeVisible();

    // Offline search by caseNumber with spaces & note keyword
    const searchInput = page.getByLabel('내 판례함 검색');
    await searchInput.fill('실제 IndexedDB');
    await expect(page.getByText('2023다245678')).toBeVisible();
    await expect(page.getByText('2023도14821')).not.toBeVisible();

    await searchInput.fill('2023 도 14821');
    await expect(page.getByText('2023도14821')).toBeVisible();
    await expect(page.getByText('2023다245678')).not.toBeVisible();
    await searchInput.fill('');

    // JSON Export download
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'JSON 백업 내보내기' }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^lawmate-backup-\d{4}-\d{2}-\d{2}\.json$/);
    const downloadPath = await download.path();
    expect(downloadPath).toBeTruthy();
    const exported = JSON.parse(readFileSync(downloadPath!, 'utf8')) as {
      version: number;
      bookmarks: Array<{ folder: string; note: string }>;
      readIds: string[];
    };
    expect(exported.version).toBe(1);
    expect(exported.bookmarks.some((b) => b.folder === '실무 연구' && b.note.includes('IndexedDB'))).toBe(
      true,
    );
    expect(exported.readIds.length).toBeGreaterThanOrEqual(2);

    // JSON Import via file input
    const importPayload = JSON.stringify({
      version: 1,
      exportedAt: '2025-12-20T00:00:00Z',
      bookmarks: [
        {
          precedentId: 'prec-imported-e2e',
          folder: '가져오기 테스트',
          note: 'E2E 복원 메모',
          savedAt: '2025-12-20T00:00:00Z',
          snapshot: {
            id: 'prec-imported-e2e',
            caseNumber: '2025다777777',
            court: '대법원',
            decisionDate: '2025-12-20',
            isEnBanc: false,
            category: '민사',
            title: 'E2E 백업 가져오기 검증 판례',
            issues: '판시사항 테스트',
            summary: '판결요지 테스트 본문입니다.',
            referencedStatutes: ['민법 제1조'],
            referencedCases: [],
            fullText: '1. 전문 테스트',
            sourceUrl: 'https://www.law.go.kr/LSW/precSc.do?query=2025%EB%8B%A4777777',
          },
        },
      ],
      readIds: [],
    });

    await page.getByLabel('JSON 백업 파일 선택').setInputFiles({
      name: 'restore.json',
      mimeType: 'application/json',
      buffer: Buffer.from(importPayload, 'utf8'),
    });
    await expect(page.getByRole('status')).toContainText('백업 가져오기 완료');
    await expect(page.getByText('E2E 백업 가져오기 검증 판례')).toBeVisible();
  });

  test('offline mode: Service Worker serves app shell and precached feeds while offline', async ({
    page,
    context,
  }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: '오늘의 대법원 판례' })).toBeVisible();

    // Ensure Service Worker is active and controlling the page before going offline
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, {
      timeout: 10_000,
    });

    await context.setOffline(true);
    try {
      await page.reload();
      await expect(page.getByRole('heading', { name: '오늘의 대법원 판례' })).toBeVisible();
      await expect(page.getByText('2023다245678')).toBeVisible();
      await expect(page.getByText(/오프라인 보관/)).toBeVisible();
    } finally {
      await context.setOffline(false);
    }
  });
});
