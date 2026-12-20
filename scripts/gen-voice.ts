/**
 * Renders the phrase bank with Amazon Polly, once, at build time (SPEC §10).
 *   pnpm --filter scripts voice            (uses the AWS profile in AWS_PROFILE)
 *   pnpm --filter scripts voice --dry-run  (counts characters, calls nothing)
 * Existing files are kept, so running it again costs nothing.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { PollyClient, SynthesizeSpeechCommand } from '@aws-sdk/client-polly';
import { allPhraseKeys, phraseText, type Lang } from '@kk/geo';
import { VOICE_DIR } from './lib/paths';

const jobs = (['en', 'hi'] as Lang[])
  .flatMap((lang) => allPhraseKeys().map((key) => ({ lang, key, file: join(VOICE_DIR, lang, `${key}.mp3`) })))
  .filter((j) => !existsSync(j.file));
const characters = jobs.reduce((n, j) => n + phraseText(j.key, j.lang).length, 0);
console.log(`${jobs.length} clips to render, ${characters} characters`);

if (!process.argv.includes('--dry-run')) {
  const polly = new PollyClient({ region: 'ap-south-1' });
  for (const { lang, key, file } of jobs) {
    const r = await polly.send(
      new SynthesizeSpeechCommand({
        Engine: 'neural',
        VoiceId: 'Kajal', // bilingual: Indian English and Hindi
        LanguageCode: lang === 'hi' ? 'hi-IN' : 'en-IN',
        OutputFormat: 'mp3',
        Text: phraseText(key, lang),
      }),
    );
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, await r.AudioStream!.transformToByteArray());
  }
  if (jobs.length > 0) console.log(`Wrote ${jobs.length} clips to ${VOICE_DIR}`);
}
