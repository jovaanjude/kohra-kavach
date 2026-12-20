import { describe, expect, it } from 'vitest';
import {
  allPhraseKeys,
  audioFiles,
  createSpeechState,
  distanceBucket,
  hazardPhrase,
  nextPhrase,
  phraseText,
  signDistanceM,
  signText,
  type SpeechHazard,
} from '../src/phrase';

describe('distance buckets (largest ≤ actual)', () => {
  it.each([
    [2400, 2000],
    [2000, 2000],
    [1999, 1500],
    [820, 800],
    [799, 500],
    [420, 300],
    [250, 200],
    [120, 200],
  ])('%d m → %d m', (d, want) => expect(distanceBucket(d)).toBe(want));

  it('level picks the phrase family', () => {
    expect(hazardPhrase('CAUTION', 820)).toBe('brake_800');
    expect(hazardPhrase('DANGER', 420)).toBe('stopped_300');
  });
});

describe('phrase bank', () => {
  it('has 7 distances × 2 kinds + 3 fixed phrases', () => {
    expect(allPhraseKeys()).toHaveLength(17);
  });
  it('text matches SPEC §10', () => {
    expect(phraseText('brake_800', 'en')).toBe('Braking ahead. 800 metres. Slow down.');
    expect(phraseText('stopped_300', 'hi')).toBe('आगे गाड़ियाँ रुकी हुई हैं। 300 मीटर। अभी धीमे हो जाएँ।');
    expect(phraseText('online', 'hi')).toBe('कोहरा कवच चालू है।');
  });
  it('Hindi + English plays Hindi first', () => {
    expect(audioFiles('brake_800', 'hi+en')).toEqual(['hi/brake_800.mp3', 'en/brake_800.mp3']);
    expect(audioFiles('passed', 'en')).toEqual(['en/passed.mp3']);
  });
  it('sign: English message, Hindi instruction for bilingual drivers', () => {
    expect(signText('CAUTION', 'hi+en')).toEqual({
      message: 'Braking ahead',
      messageLang: 'en',
      instruction: 'धीरे चलें',
      instructionLang: 'hi',
    });
    expect(signText('DANGER', 'en').instruction).toBe('Slow down now');
    expect(signText('DANGER', 'hi').messageLang).toBe('hi');
    expect(signDistanceM(847)).toBe(850);
  });
});

describe('speaking rules (SPEC §10)', () => {
  /** Drive towards hazards; returns [time s, phrase] for everything spoken. */
  function drive(
    timeline: (t: number) => SpeechHazard[],
    seconds: number,
    stepS = 0.5,
  ): [number, string][] {
    const st = createSpeechState();
    const out: [number, string][] = [];
    for (let t = 0; t <= seconds; t += stepS) {
      const r = nextPhrase(st, timeline(t), t * 1000);
      if (r) out.push([t, r.key]);
    }
    return out;
  }
  const v = 20.8; // 75 km/h in m/s

  it('speaks on receipt, repeats once at 500 m, says passed', () => {
    const said = drive((t) => [{ hazardId: 'h', level: 'CAUTION', distanceM: 1800 - v * t }], 100);
    expect(said.map((s) => s[1])).toEqual(['brake_1500', 'brake_500', 'passed']);
    // repeat happens right after crossing 500 m (t ≈ 62.5 s)
    expect(said[1]![0]).toBeGreaterThanOrEqual(62.5);
    expect(said[1]![0]).toBeLessThan(63.5);
  });

  it('stays quiet while the hazard is more than 2 km ahead', () => {
    const said = drive((t) => [{ hazardId: 'h', level: 'CAUTION', distanceM: 2600 - v * t }], 40);
    // 2000 m is reached at 600 / 20.8 ≈ 28.8 s; nothing before that.
    expect(said[0]![0]).toBeGreaterThanOrEqual(28.8);
    expect(said[0]![0]).toBeLessThan(29.5);
    expect(said[0]![1]).toBe('brake_1500');
  });

  it('upgrades to DANGER, but not within 6 s of the last phrase', () => {
    const said = drive(
      (t) => [{ hazardId: 'h', level: t < 3 ? 'CAUTION' : 'DANGER', distanceM: 1500 - v * t }],
      10,
    );
    expect(said).toEqual([
      [0, 'brake_1500'],
      [6, 'stopped_1000'],
    ]);
  });

  it('a hazard first heard inside 500 m is not repeated', () => {
    const said = drive((t) => [{ hazardId: 'h', level: 'DANGER', distanceM: 450 - v * t }], 30);
    expect(said.map((s) => s[1])).toEqual(['stopped_300', 'passed']);
  });

  it('never more than one phrase every 6 s with two hazards', () => {
    const said = drive(
      (t) => [
        { hazardId: 'a', level: 'CAUTION', distanceM: 900 - v * t },
        { hazardId: 'b', level: 'DANGER', distanceM: 1900 - v * t },
      ],
      20,
    );
    for (let i = 1; i < said.length; i++) expect(said[i]![0] - said[i - 1]![0]).toBeGreaterThanOrEqual(6);
    expect(said[0]![1]).toBe('brake_800'); // nearest first
    expect(said[1]![1]).toBe('stopped_1500');
  });

  it('hazards on the other carriageway are never passed in (distance null upstream), and removed hazards are forgotten', () => {
    const st = createSpeechState();
    expect(nextPhrase(st, [{ hazardId: 'h', level: 'CAUTION', distanceM: 800 }], 0)?.key).toBe('brake_800');
    expect(nextPhrase(st, [], 10_000)).toBeNull();
    expect(Object.keys(st.heard)).toHaveLength(0);
  });
});
