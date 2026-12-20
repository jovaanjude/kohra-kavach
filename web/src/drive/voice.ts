/**
 * Speaks phrases: a two-tone chime, then the pre-recorded Polly clips (SPEC §10).
 * If a clip is missing, the phone's own speech engine reads the same text.
 */
import { audioFiles, langsFor, phraseText, type LangPref, type PhraseKey } from '@kk/geo';

export class Voice {
  private ctx = new AudioContext();
  private clips = new Map<string, Promise<AudioBuffer | null>>();
  /** increases with every phrase, so a newer one stops the older */
  private turn = 0;
  private playing: AudioBufferSourceNode | null = null;

  /** Create inside a tap: browsers keep audio locked until then. */
  constructor(private readonly pref: LangPref) {
    void this.ctx.resume();
  }

  private load(file: string): Promise<AudioBuffer | null> {
    let clip = this.clips.get(file);
    if (!clip) {
      clip = fetch(`/voice/${file}`)
        // A missing file comes back as the app's HTML page, so check the type too.
        .then((r) => (r.ok && r.headers.get('content-type')?.startsWith('audio') ? r.arrayBuffer() : null))
        .then((b) => (b ? this.ctx.decodeAudioData(b) : null))
        .catch(() => null);
      this.clips.set(file, clip);
    }
    return clip;
  }

  preload(keys: readonly PhraseKey[]) {
    for (const k of keys) for (const f of audioFiles(k, this.pref)) void this.load(f);
  }

  private chime() {
    const t = this.ctx.currentTime;
    for (const [i, hz] of [880, 1175].entries()) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      const at = t + i * 0.16;
      osc.frequency.value = hz;
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(0.35, at + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, at + 0.3);
      osc.connect(gain).connect(this.ctx.destination);
      osc.start(at);
      osc.stop(at + 0.32);
    }
    return new Promise((r) => setTimeout(r, 420));
  }

  private play(buffer: AudioBuffer) {
    return new Promise<void>((done) => {
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(this.ctx.destination);
      src.onended = () => done();
      src.start();
      this.playing = src;
    });
  }

  private synthesize(text: string, lang: string) {
    return new Promise<void>((done) => {
      if (!('speechSynthesis' in window)) return done();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = lang;
      u.onend = u.onerror = () => done();
      speechSynthesis.speak(u);
    });
  }

  async say(key: PhraseKey) {
    const turn = ++this.turn;
    this.playing?.stop();
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    await this.ctx.resume();
    await this.chime();
    const files = audioFiles(key, this.pref);
    for (const [i, lang] of langsFor(this.pref).entries()) {
      const clip = await this.load(files[i]!);
      if (turn !== this.turn) return;
      if (clip) await this.play(clip);
      else await this.synthesize(phraseText(key, lang), `${lang}-IN`);
      if (turn !== this.turn) return;
    }
  }

  close() {
    this.turn++;
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    void this.ctx.close();
  }
}
