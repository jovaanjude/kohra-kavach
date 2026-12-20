import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Absolute paths used by the build scripts, independent of the current directory. */
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const ROADS_DIR = resolve(REPO_ROOT, 'web', 'public', 'roads');
export const VOICE_DIR = resolve(REPO_ROOT, 'web', 'public', 'voice');
export const TILES_DIR = resolve(REPO_ROOT, 'web', 'public', 'tiles');
