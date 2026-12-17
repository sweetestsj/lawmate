import { formatShareText, type Precedent } from '../core/index.ts';

export type ShareMethod = 'web-share' | 'clipboard' | 'exec-command' | 'cancelled' | 'failed';

export interface ShareResult {
  ok: boolean;
  method: ShareMethod;
  message: string;
}

export interface ShareEnvironment {
  navigator?: {
    share?: (data: ShareData) => Promise<void>;
    clipboard?: {
      writeText?: (text: string) => Promise<void>;
    };
  } | null;
  document?: Document | null;
}

function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const name = (error as { name?: unknown }).name;
  return name === 'AbortError';
}

function resolveDefaultNavigator(): ShareEnvironment['navigator'] {
  try {
    return typeof navigator !== 'undefined' ? navigator : null;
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

function copyWithExecCommand(text: string, doc: Document | null): boolean {
  if (!doc || !doc.body || typeof doc.createElement !== 'function') {
    return false;
  }
  if (typeof doc.execCommand !== 'function') {
    return false;
  }

  let textarea: HTMLTextAreaElement | null = null;
  try {
    textarea = doc.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.setAttribute('aria-hidden', 'true');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.top = '0';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';

    doc.body.appendChild(textarea);
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, text.length);

    return doc.execCommand('copy') === true;
  } catch {
    return false;
  } finally {
    if (textarea && textarea.parentNode) {
      try {
        textarea.parentNode.removeChild(textarea);
      } catch {
        // Ignore cleanup errors
      }
    }
  }
}

/**
 * Shares or copies a precedent's executive summary (`사건번호 + 선고일자 + 핵심 판결요지 + law.go.kr 링크`).
 * Tries `navigator.share` first, falling back to `navigator.clipboard.writeText` and
 * hidden `<textarea>` `document.execCommand('copy')`. Never throws.
 */
export async function sharePrecedent(
  precedent: Precedent,
  env: ShareEnvironment = {},
): Promise<ShareResult> {
  const text = formatShareText(precedent);
  if (!text) {
    return {
      ok: false,
      method: 'failed',
      message: '공유할 판례 내용을 불러올 수 없습니다.',
    };
  }

  const nav = env.navigator === undefined ? resolveDefaultNavigator() : env.navigator;
  const doc = env.document === undefined ? resolveDefaultDocument() : env.document;
  const title =
    precedent && typeof precedent.title === 'string' && precedent.title.trim().length > 0
      ? precedent.title.trim()
      : '오늘의 대법원 판례';

  if (nav && typeof nav.share === 'function') {
    try {
      await nav.share({ title, text });
      return {
        ok: true,
        method: 'web-share',
        message: '판례 요지를 공유했습니다.',
      };
    } catch (error) {
      if (isAbortError(error)) {
        return {
          ok: false,
          method: 'cancelled',
          message: '공유를 취소했습니다.',
        };
      }
      // Fall through to clipboard fallback on non-abort share errors
    }
  }

  if (nav && nav.clipboard && typeof nav.clipboard.writeText === 'function') {
    try {
      await nav.clipboard.writeText(text);
      return {
        ok: true,
        method: 'clipboard',
        message: '판례 요지가 복사되었습니다. 카카오톡 등에 붙여넣으세요.',
      };
    } catch {
      // Fall through to execCommand fallback
    }
  }

  if (copyWithExecCommand(text, doc)) {
    return {
      ok: true,
      method: 'exec-command',
      message: '판례 요지가 복사되었습니다. 카카오톡 등에 붙여넣으세요.',
    };
  }

  return {
    ok: false,
    method: 'failed',
    message: '복사에 실패했습니다. 브라우저 권한을 확인해 주세요.',
  };
}
