// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { SEED_PRECEDENTS, type Precedent } from '../../core/index.ts';
import { sharePrecedent } from '../share.ts';

describe('services/share: sharePrecedent', () => {
  const sample = SEED_PRECEDENTS[0]!;

  it('uses Web Share API when available and succeeds', async () => {
    const shareSpy = vi.fn(async (_data: ShareData) => {});
    const clipboardSpy = vi.fn(async (_text: string) => {});

    const res = await sharePrecedent(sample, {
      navigator: { share: shareSpy, clipboard: { writeText: clipboardSpy } },
      document,
    });

    expect(res.ok).toBe(true);
    expect(res.method).toBe('web-share');
    expect(shareSpy).toHaveBeenCalledTimes(1);
    expect(shareSpy.mock.calls[0]?.[0]).toMatchObject({
      title: sample.title,
    });
    expect(shareSpy.mock.calls[0]?.[0]?.text).toContain(sample.caseNumber);
    expect(clipboardSpy).not.toHaveBeenCalled();
  });

  it('respects Web Share AbortError cancellation without falling back to clipboard', async () => {
    const abortError = Object.assign(new Error('Share aborted'), { name: 'AbortError' });
    const shareSpy = vi.fn(async (_data: ShareData) => {
      throw abortError;
    });
    const clipboardSpy = vi.fn(async (_text: string) => {});

    const res = await sharePrecedent(sample, {
      navigator: { share: shareSpy, clipboard: { writeText: clipboardSpy } },
      document,
    });

    expect(res).toEqual({
      ok: false,
      method: 'cancelled',
      message: '공유를 취소했습니다.',
    });
    expect(clipboardSpy).not.toHaveBeenCalled();
  });

  it('falls back to navigator.clipboard.writeText on non-abort share error or missing share API', async () => {
    const shareSpy = vi.fn(async (_data: ShareData) => {
      throw new Error('NotAllowedError');
    });
    const writeTextSpy = vi.fn(async (_text: string) => {});

    const res = await sharePrecedent(sample, {
      navigator: { share: shareSpy, clipboard: { writeText: writeTextSpy } },
      document,
    });

    expect(res.ok).toBe(true);
    expect(res.method).toBe('clipboard');
    expect(writeTextSpy).toHaveBeenCalledTimes(1);
    expect(writeTextSpy.mock.calls[0]?.[0]).toContain(sample.summary);
  });

  it('falls back to hidden textarea execCommand copy and cleans up DOM node', async () => {
    const writeTextSpy = vi.fn(async () => {
      throw new Error('Clipboard blocked');
    });
    const execSpy = vi.fn(() => true);
    const origExec = document.execCommand;
    document.execCommand = execSpy;

    try {
      const beforeCount = document.body.querySelectorAll('textarea').length;
      const res = await sharePrecedent(sample, {
        navigator: { clipboard: { writeText: writeTextSpy } },
        document,
      });
      const afterCount = document.body.querySelectorAll('textarea').length;

      expect(res.ok).toBe(true);
      expect(res.method).toBe('exec-command');
      expect(execSpy).toHaveBeenCalledWith('copy');
      expect(afterCount).toBe(beforeCount);
    } finally {
      document.execCommand = origExec;
    }
  });

  it('fails closed without throwing when all copy methods fail or precedent is malformed', async () => {
    const origExec = document.execCommand;
    document.execCommand = vi.fn(() => false);
    try {
      const failRes = await sharePrecedent(sample, {
        navigator: null,
        document,
      });
      expect(failRes.ok).toBe(false);
      expect(failRes.method).toBe('failed');

      const badPrecRes = await sharePrecedent(null as unknown as Precedent, {
        navigator: null,
        document,
      });
      expect(badPrecRes.ok).toBe(false);
      expect(badPrecRes.method).toBe('failed');
    } finally {
      document.execCommand = origExec;
    }
  });
});
