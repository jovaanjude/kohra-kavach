/** Builds the site and uploads it to the bucket Terraform created: `pnpm deploy:web`. */
import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { mintGhostToken } from '../backend/src/lib/ghost';
import { REPO_ROOT } from './lib/paths';

/** Days that Fog Theater's Live mode works after a deployment. */
const GHOST_TOKEN_DAYS = 60;

const run = (command: string) => execSync(command, { cwd: REPO_ROOT, stdio: ['ignore', 'pipe', 'inherit'] }).toString();
const out = JSON.parse(run('terraform -chdir=infra output -json')) as Record<string, { value: string }>;
const { websocket_url, bucket_name, distribution_id, site_url, ghost_secret } = out;
const ghost_token = mintGhostToken(ghost_secret!.value, Date.now() / 1000 + GHOST_TOKEN_DAYS * 86_400);

// The address and an expiring token go into the site; the secret does not.
writeFileSync(join(REPO_ROOT, 'web/src/config/aws.json'), JSON.stringify({ websocket_url, ghost_token }, null, 2) + '\n');
run('pnpm --filter web build');
run(`aws s3 sync web/dist s3://${bucket_name!.value} --delete --exclude "*.md"`);
run(`aws cloudfront create-invalidation --distribution-id ${distribution_id!.value} --paths /index.html`);
console.log(`Deployed: ${site_url!.value}`);
