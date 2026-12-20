import { signText, type HazardLevel, type LangPref } from '@kk/geo';
import '../design/sign.css';

/** The green overhead sign: message, distance, instruction. */
export function Sign({ level, distanceM, pref }: { level: HazardLevel; distanceM: number; pref: LangPref }) {
  const t = signText(level, pref);
  const digits = [...String(distanceM)];
  return (
    <div className="kk-sign">
      <div className="kk-sign-message" lang={t.messageLang}>
        {t.message}
      </div>
      <div className="kk-sign-distance">
        {digits.map((d, i) => (
          // Keyed from the right, so only digits that change roll.
          <span key={`${digits.length - i}-${d}`} className="kk-digit">
            {d}
          </span>
        ))}
        <small> m</small>
      </div>
      <div className="kk-sign-instruction" lang={t.instructionLang}>
        {t.instruction}
      </div>
    </div>
  );
}
