/**
 * What Driver Mode says and shows (SPEC §10, UI.md Screen 1).
 * The phrase bank is pre-rendered with Polly by scripts/gen-voice.ts from the text here.
 */
import { CLIENT, FANOUT } from './config';
import type { HazardLevel } from './cluster';

export type Lang = 'en' | 'hi';
/** Driver's language choice: both (Hindi first), English only, Hindi only. */
export type LangPref = 'hi+en' | 'en' | 'hi';

export type DistanceBucket = (typeof CLIENT.voiceBucketsM)[number];
export type PhraseKey = `brake_${DistanceBucket}` | `stopped_${DistanceBucket}` | 'passed' | 'online' | 'offroad';

export function langsFor(pref: LangPref): Lang[] {
  return pref === 'hi+en' ? ['hi', 'en'] : [pref];
}

/**
 * Largest bucket ≤ the actual distance, so the driver never hears a distance longer than
 * the real one. Below the smallest bucket (200 m) the smallest bucket is used.
 */
export function distanceBucket(distanceM: number): DistanceBucket {
  const buckets = CLIENT.voiceBucketsM;
  let out: DistanceBucket = buckets[0];
  for (const b of buckets) if (b <= distanceM) out = b;
  return out;
}

export function hazardPhrase(level: HazardLevel, distanceM: number): PhraseKey {
  return `${level === 'DANGER' ? 'stopped' : 'brake'}_${distanceBucket(distanceM)}`;
}

export function audioFiles(key: PhraseKey, pref: LangPref): string[] {
  return langsFor(pref).map((l) => `${l}/${key}.mp3`);
}

export function allPhraseKeys(): PhraseKey[] {
  const keys: PhraseKey[] = [];
  for (const d of CLIENT.voiceBucketsM) keys.push(`brake_${d}`, `stopped_${d}`);
  keys.push('passed', 'online', 'offroad');
  return keys;
}

/** Spoken text for each phrase (SPEC §10). */
export function phraseText(key: PhraseKey, lang: Lang): string {
  const m = /^(brake|stopped)_(\d+)$/.exec(key);
  if (m) {
    const d = m[2]!;
    if (m[1] === 'brake') {
      return lang === 'en'
        ? `Braking ahead. ${d} metres. Slow down.`
        : `आगे गाड़ियाँ ब्रेक लगा रही हैं। ${d} मीटर। धीरे चलें।`;
    }
    return lang === 'en'
      ? `Vehicles stopped ahead. ${d} metres. Slow down now.`
      : `आगे गाड़ियाँ रुकी हुई हैं। ${d} मीटर। अभी धीमे हो जाएँ।`;
  }
  const fixed: Record<'passed' | 'online' | 'offroad', Record<Lang, string>> = {
    passed: { en: 'Hazard passed.', hi: 'खतरा पीछे छूट गया।' },
    online: { en: 'Kohra Kavach is on.', hi: 'कोहरा कवच चालू है।' },
    offroad: { en: 'Not on a covered expressway.', hi: 'यह सड़क अभी कवर नहीं है।' },
  };
  return fixed[key as keyof typeof fixed][lang];
}

/** Lines on the green sign: message, distance (rendered separately), instruction. */
export interface SignText {
  message: string;
  messageLang: Lang;
  instruction: string;
  instructionLang: Lang;
}

const SIGN: Record<HazardLevel, Record<Lang, { message: string; instruction: string }>> = {
  CAUTION: {
    en: { message: 'Braking ahead', instruction: 'Slow down' },
    hi: { message: 'आगे गाड़ियाँ ब्रेक लगा रही हैं', instruction: 'धीरे चलें' },
  },
  DANGER: {
    en: { message: 'Vehicles stopped', instruction: 'Slow down now' },
    hi: { message: 'आगे गाड़ियाँ रुकी हुई हैं', instruction: 'अभी धीमे हो जाएँ' },
  },
};

/** Line 1 in the first language, line 3 in the second (or the same, for a single language). */
export function signText(level: HazardLevel, pref: LangPref): SignText {
  const [first, second] = pref === 'hi+en' ? (['en', 'hi'] as const) : ([pref, pref] as const);
  return {
    message: SIGN[level][first].message,
    messageLang: first,
    instruction: SIGN[level][second].instruction,
    instructionLang: second,
  };
}

/** Distance as shown on the sign: rounded to 10 m (tabular digits roll on change). */
export function signDistanceM(distanceM: number): number {
  return Math.max(0, Math.round(distanceM / 10) * 10);
}

// ---------------------------------------------------------------- speaking rules

export interface SpeechHazard {
  hazardId: string;
  level: HazardLevel;
  /** metres ahead along the road (negative once passed) */
  distanceM: number;
}

interface Heard {
  spokenLevel: HazardLevel | null;
  lastDistance: number;
  repeatDue: boolean;
  repeated: boolean;
  passedDue: boolean;
  passedSaid: boolean;
}

export interface SpeechState {
  heard: Record<string, Heard>;
  lastSpokeAt: number;
}

export function createSpeechState(): SpeechState {
  return { heard: {}, lastSpokeAt: -Infinity };
}

const inRange = (d: number) => d > 0 && d <= FANOUT.warnRangeM;

/**
 * Decide what to say now (SPEC §10):
 *  - speak on first receipt (once the hazard is within 2 km ahead),
 *  - repeat once when the distance crosses 500 m,
 *  - upgrade CAUTION → DANGER as soon as allowed,
 *  - "Hazard passed" after driving past a hazard that was announced,
 *  - never more than one phrase every 6 s; anything due waits and is re-checked next tick,
 *    with upgrades first, then new hazards, repeats, and "passed" last (nearest first).
 * Mutates and returns `state`.
 */
export function nextPhrase(
  state: SpeechState,
  hazards: readonly SpeechHazard[],
  nowMs: number,
): { key: PhraseKey; hazardId: string } | null {
  const present = new Set(hazards.map((h) => h.hazardId));
  for (const id of Object.keys(state.heard)) if (!present.has(id)) delete state.heard[id];

  for (const h of hazards) {
    const s = (state.heard[h.hazardId] ??= {
      spokenLevel: null,
      lastDistance: h.distanceM,
      repeatDue: false,
      repeated: false,
      passedDue: false,
      passedSaid: false,
    });
    if (s.spokenLevel && !s.repeated && s.lastDistance > CLIENT.repeatAtM && h.distanceM <= CLIENT.repeatAtM && h.distanceM > 0) {
      s.repeatDue = true;
    }
    if (s.spokenLevel && h.distanceM <= 0 && !s.passedSaid) {
      s.passedDue = true;
      s.repeatDue = false;
    }
    s.lastDistance = h.distanceM;
  }

  if (nowMs - state.lastSpokeAt < CLIENT.minPhraseGapS * 1000) return null;

  const byDistance = [...hazards].sort((a, b) => a.distanceM - b.distanceM);
  const pick = (pred: (h: SpeechHazard, s: Heard) => boolean) =>
    byDistance.find((h) => pred(h, state.heard[h.hazardId]!));

  const upgrade = pick((h, s) => s.spokenLevel === 'CAUTION' && h.level === 'DANGER' && inRange(h.distanceM));
  const fresh = upgrade ?? pick((h, s) => s.spokenLevel === null && inRange(h.distanceM));
  const repeat = fresh ? undefined : pick((h, s) => s.repeatDue && inRange(h.distanceM));
  const target = fresh ?? repeat;

  if (target) {
    const s = state.heard[target.hazardId]!;
    if (target.distanceM <= CLIENT.repeatAtM) s.repeated = true; // already close: no separate repeat
    if (repeat) s.repeated = true;
    s.repeatDue = false;
    s.spokenLevel = target.level;
    state.lastSpokeAt = nowMs;
    return { key: hazardPhrase(target.level, target.distanceM), hazardId: target.hazardId };
  }

  const passed = byDistance.reverse().find((h) => state.heard[h.hazardId]!.passedDue);
  if (passed) {
    const s = state.heard[passed.hazardId]!;
    s.passedDue = false;
    s.passedSaid = true;
    state.lastSpokeAt = nowMs;
    return { key: 'passed', hazardId: passed.hazardId };
  }
  return null;
}
