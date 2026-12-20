/**
 * The backend's address: VITE_WS_URL, or aws.json written by `pnpm deploy:web`,
 * or the local backend (`pnpm --filter backend dev`).
 */
interface Deployed {
  websocket_url?: { value: string };
  ghost_token?: string;
}
const deployed = import.meta.glob<Deployed>('./aws.json', { eager: true, import: 'default' })['./aws.json'];
const env = import.meta.env as { VITE_WS_URL?: string; VITE_GHOST_TOKEN?: string };

const LOCAL = 'ws://127.0.0.1:8787/prod';

export const wsUrl: string = env.VITE_WS_URL ?? deployed?.websocket_url?.value ?? LOCAL;

/** Expiring token that lets Fog Theater open its ghost connections; undefined turns Live mode off. */
export const ghostToken: string | undefined = env.VITE_GHOST_TOKEN ?? deployed?.ghost_token;

/** Shown wherever a screen names the backend, so local runs are never presented as AWS. */
export const backendName = wsUrl.includes('.amazonaws.com') ? 'AWS, ap-south-1' : 'a local backend';
