/**
 * The backend's address: VITE_WS_URL, or aws.json written by `terraform output -json`
 * after a deployment, or the local backend (`pnpm --filter backend dev`).
 */
const deployed = import.meta.glob<{ websocket_url?: { value: string } }>('./aws.json', {
  eager: true,
  import: 'default',
})['./aws.json'];

const LOCAL = 'ws://127.0.0.1:8787/prod';

export const wsUrl: string =
  (import.meta.env.VITE_WS_URL as string | undefined) ?? deployed?.websocket_url?.value ?? LOCAL;

/** Shown wherever a screen names the backend, so local runs are never presented as AWS. */
export const backendName = wsUrl.includes('.amazonaws.com') ? 'AWS ap-south-1' : 'local backend';
