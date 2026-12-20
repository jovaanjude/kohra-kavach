import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
import { describe, expect, it } from 'vitest';
import type { ProfileName } from '../src/config';
import type { BrakeKind, GpsSample, MotionSample } from '../src/detect';
import { detectAll } from './helpers/scenario';

interface Trace {
  description: string;
  profile: ProfileName;
  gps: GpsSample[];
  motion: MotionSample[];
  expected: BrakeKind[];
}

const dir = resolve(here, 'traces');
const files = readdirSync(dir).filter((f) => f.endsWith('.json'));

describe('replay of recorded traces (SPEC §16)', () => {
  if (files.length === 0) {
    it.skip('no recorded traces yet: add them from the step 6 lot tests', () => {});
    return;
  }
  it.each(files)('%s', (file) => {
    const trace = JSON.parse(readFileSync(resolve(dir, file), 'utf8')) as Trace;
    expect(detectAll(trace, trace.profile).map((e) => e.kind)).toEqual(trace.expected);
  });
});
