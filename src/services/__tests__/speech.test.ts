// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { SEED_PRECEDENTS } from '../../core/index.ts';
import { createSpeechController, type SpeechState } from '../speech.ts';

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

function createMockSynthesis(voices: Array<{ lang: string; name: string }> = []) {
  const spoken: MockUtterance[] = [];
  const cancelSpy = vi.fn();
  const speakSpy = vi.fn((u: SpeechSynthesisUtterance) => {
    spoken.push(u as unknown as MockUtterance);
  });

  const synthesis = {
    speak: speakSpy,
    cancel: cancelSpy,
    getVoices: () => voices as unknown as SpeechSynthesisVoice[],
  } as unknown as SpeechSynthesis;

  return { synthesis, spoken, cancelSpy, speakSpy };
}

describe('services/speech: createSpeechController', () => {
  const precA = SEED_PRECEDENTS[0]!;
  const precB = SEED_PRECEDENTS[1]!;

  it('degrades gracefully when speechSynthesis is unavailable', () => {
    const states: SpeechState[] = [];
    const ctrl = createSpeechController({
      synthesis: null,
      UtteranceCtor: null,
      onStateChange: (s) => states.push(s),
    });

    expect(ctrl.isSupported()).toBe(false);
    expect(ctrl.speak(precA)).toBe(false);
    expect(ctrl.getState().status).toBe('idle');
    expect(ctrl.getState().error).toBeTruthy();
    expect(states.length).toBe(1);
    ctrl.dispose();
  });

  it('selects ko-KR voice, applies rate, and updates playback rate cleanly', () => {
    const { synthesis, spoken, cancelSpy, speakSpy } = createMockSynthesis([
      { lang: 'en-US', name: 'English' },
      { lang: 'ko-KR', name: 'Korean' },
    ]);

    const ctrl = createSpeechController({
      synthesis,
      UtteranceCtor: MockUtterance as unknown as typeof SpeechSynthesisUtterance,
      initialRate: 1.0,
    });

    expect(ctrl.isSupported()).toBe(true);
    expect(ctrl.speak(precA)).toBe(true);
    expect(speakSpy).toHaveBeenCalledTimes(1);
    expect(spoken[0]?.lang).toBe('ko-KR');
    expect(spoken[0]?.rate).toBe(1.0);
    expect(spoken[0]?.voice?.lang).toBe('ko-KR');
    expect(ctrl.getState().status).toBe('speaking');
    expect(ctrl.getState().precedentId).toBe(precA.id);

    // Changing rate while speaking restarts cleanly at new rate
    ctrl.setRate(1.1);
    expect(cancelSpy).toHaveBeenCalledTimes(2);
    expect(speakSpy).toHaveBeenCalledTimes(2);
    expect(spoken[1]?.rate).toBe(1.1);
    expect(ctrl.getState().rate).toBe(1.1);
    expect(ctrl.getState().status).toBe('speaking');

    ctrl.dispose();
  });

  it('guards onend/onerror with monotonic gen++ so stale utterance callbacks never overwrite newer playback', () => {
    const { synthesis, spoken } = createMockSynthesis([{ lang: 'ko-KR', name: 'Korean' }]);
    const states: SpeechState[] = [];

    const ctrl = createSpeechController({
      synthesis,
      UtteranceCtor: MockUtterance as unknown as typeof SpeechSynthesisUtterance,
      onStateChange: (s) => states.push(s),
    });

    // Start utterance A
    ctrl.speak(precA, 0.9);
    const utteranceA = spoken[0]!;
    expect(ctrl.getState().precedentId).toBe(precA.id);

    // Switch immediately to utterance B
    ctrl.speak(precB, 1.0);
    const utteranceB = spoken[1]!;
    expect(ctrl.getState().status).toBe('speaking');
    expect(ctrl.getState().precedentId).toBe(precB.id);

    // Late/canceled callbacks from utterance A must be ignored completely
    utteranceA.onerror?.(new Event('error'));
    utteranceA.onend?.(new Event('end'));
    expect(ctrl.getState().status).toBe('speaking');
    expect(ctrl.getState().precedentId).toBe(precB.id);
    expect(ctrl.getState().error).toBeNull();

    // Stop utterance B -> delayed B callbacks must also be ignored
    ctrl.stop();
    expect(ctrl.getState().status).toBe('idle');
    utteranceB.onerror?.(new Event('error'));
    expect(ctrl.getState().error).toBeNull();

    ctrl.dispose();
  });
});
