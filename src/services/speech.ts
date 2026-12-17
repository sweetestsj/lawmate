import {
  SPEECH_RATES,
  buildSpeechScript,
  createGenerationGuard,
  type Precedent,
  type SpeechRate,
} from '../core/index.ts';

export type SpeechStatus = 'idle' | 'speaking';

export interface SpeechState {
  status: SpeechStatus;
  precedentId: string | null;
  rate: SpeechRate;
  supported: boolean;
  error: string | null;
}

export interface SpeechControllerOptions {
  synthesis?: SpeechSynthesis | null;
  UtteranceCtor?: typeof SpeechSynthesisUtterance | null;
  initialRate?: SpeechRate;
  onStateChange?: (state: SpeechState) => void;
}

export interface SpeechController {
  getState(): SpeechState;
  isSupported(): boolean;
  speak(precedent: Precedent, rate?: SpeechRate): boolean;
  stop(): void;
  setRate(rate: SpeechRate): void;
  dispose(): void;
}

function normalizeRate(rate: unknown): SpeechRate {
  if (typeof rate === 'number' && Number.isFinite(rate)) {
    for (const allowed of SPEECH_RATES) {
      if (Math.abs(rate - allowed) < 1e-6) {
        return allowed;
      }
    }
  }
  return 1.0;
}

function resolveDefaultSynthesis(): SpeechSynthesis | null {
  try {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      return window.speechSynthesis ?? null;
    }
    return null;
  } catch {
    return null;
  }
}

function resolveDefaultUtteranceCtor(): typeof SpeechSynthesisUtterance | null {
  try {
    if (typeof window !== 'undefined' && typeof window.SpeechSynthesisUtterance === 'function') {
      return window.SpeechSynthesisUtterance;
    }
    if (typeof globalThis !== 'undefined' && typeof globalThis.SpeechSynthesisUtterance === 'function') {
      return globalThis.SpeechSynthesisUtterance;
    }
    return null;
  } catch {
    return null;
  }
}

function selectKoreanVoice(synth: SpeechSynthesis): SpeechSynthesisVoice | null {
  try {
    if (typeof synth.getVoices !== 'function') {
      return null;
    }
    const voices = synth.getVoices();
    if (!Array.isArray(voices) || voices.length === 0) {
      return null;
    }
    const exactMatch = voices.find((v) => {
      const lang = (v?.lang ?? '').toLowerCase();
      return lang === 'ko-kr' || lang === 'ko_kr';
    });
    if (exactMatch) {
      return exactMatch;
    }
    return voices.find((v) => (v?.lang ?? '').toLowerCase().startsWith('ko')) ?? null;
  } catch {
    return null;
  }
}

/**
 * Creates a race-safe Korean Web Speech API (`ko-KR`) controller guarded by a monotonic
 * `gen++` counter so stopping or switching precedents cleanly discards stale callbacks.
 */
export function createSpeechController(
  options: SpeechControllerOptions = {},
): SpeechController {
  const synth =
    options.synthesis === undefined ? resolveDefaultSynthesis() : options.synthesis;
  const UtteranceCtor =
    options.UtteranceCtor === undefined
      ? resolveDefaultUtteranceCtor()
      : options.UtteranceCtor;

  const supported = Boolean(
    synth &&
      typeof synth.speak === 'function' &&
      typeof synth.cancel === 'function' &&
      typeof UtteranceCtor === 'function',
  );

  const guard = createGenerationGuard();
  let disposed = false;
  let activePrecedent: Precedent | null = null;
  let state: SpeechState = {
    status: 'idle',
    precedentId: null,
    rate: normalizeRate(options.initialRate),
    supported,
    error: null,
  };

  function emit(): void {
    if (disposed || typeof options.onStateChange !== 'function') {
      return;
    }
    try {
      options.onStateChange({ ...state });
    } catch {
      // Isolate listener errors
    }
  }

  function cancelSynthSafely(): void {
    if (!synth || typeof synth.cancel !== 'function') {
      return;
    }
    try {
      synth.cancel();
    } catch {
      // Ignore synthesis cancel errors
    }
  }

  function speakInternal(precedent: Precedent, rate?: SpeechRate): boolean {
    if (disposed) {
      return false;
    }
    const nextRate = rate !== undefined ? normalizeRate(rate) : state.rate;

    if (!supported || !synth || !UtteranceCtor) {
      state = {
        status: 'idle',
        precedentId: null,
        rate: nextRate,
        supported: false,
        error: '이 브라우저에서는 음성 읽기를 지원하지 않습니다.',
      };
      emit();
      return false;
    }

    const script = buildSpeechScript(precedent);
    if (!script || !precedent || typeof precedent.id !== 'string') {
      guard.invalidate();
      cancelSynthSafely();
      activePrecedent = null;
      state = {
        status: 'idle',
        precedentId: null,
        rate: nextRate,
        supported,
        error: '읽을 수 있는 판례 본문이 없습니다.',
      };
      emit();
      return false;
    }

    const gen = guard.next();
    cancelSynthSafely();

    try {
      const utterance = new UtteranceCtor(script);
      utterance.lang = 'ko-KR';
      utterance.rate = nextRate;

      const koVoice = selectKoreanVoice(synth);
      if (koVoice) {
        utterance.voice = koVoice;
      }

      utterance.onend = () => {
        if (disposed || !guard.isCurrent(gen)) {
          return;
        }
        activePrecedent = null;
        state = {
          ...state,
          status: 'idle',
          precedentId: null,
          error: null,
        };
        emit();
      };

      utterance.onerror = () => {
        if (disposed || !guard.isCurrent(gen)) {
          return;
        }
        activePrecedent = null;
        state = {
          ...state,
          status: 'idle',
          precedentId: null,
          error: '음성 재생 중 오류가 발생했습니다.',
        };
        emit();
      };

      activePrecedent = precedent;
      state = {
        status: 'speaking',
        precedentId: precedent.id,
        rate: nextRate,
        supported,
        error: null,
      };
      emit();

      synth.speak(utterance);
      return true;
    } catch {
      if (!disposed && guard.isCurrent(gen)) {
        activePrecedent = null;
        state = {
          status: 'idle',
          precedentId: null,
          rate: nextRate,
          supported,
          error: '음성 재생을 시작할 수 없습니다.',
        };
        emit();
      }
      return false;
    }
  }

  return {
    getState(): SpeechState {
      return { ...state };
    },

    isSupported(): boolean {
      return supported;
    },

    speak(precedent: Precedent, rate?: SpeechRate): boolean {
      return speakInternal(precedent, rate);
    },

    stop(): void {
      if (disposed) {
        return;
      }
      guard.invalidate();
      cancelSynthSafely();
      activePrecedent = null;
      if (state.status !== 'idle' || state.precedentId !== null || state.error !== null) {
        state = {
          ...state,
          status: 'idle',
          precedentId: null,
          error: null,
        };
        emit();
      }
    },

    setRate(rate: SpeechRate): void {
      if (disposed) {
        return;
      }
      const nextRate = normalizeRate(rate);
      if (nextRate === state.rate) {
        return;
      }
      state = {
        ...state,
        rate: nextRate,
      };
      if (state.status === 'speaking' && activePrecedent) {
        speakInternal(activePrecedent, nextRate);
        return;
      }
      emit();
    },

    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      guard.invalidate();
      activePrecedent = null;
      cancelSynthSafely();
    },
  };
}
