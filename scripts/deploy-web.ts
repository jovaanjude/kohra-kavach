/** Builds the site and uploads it to the bucket Terraform created: `pnpm deploy:web`. */
import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from './lib/paths';

const run = (command: string) => execSync(command, { cwd: REPO_ROOT, stdio: ['ignore', 'pipe', 'inherit'] }).toString();
const out = JSON.parse(run('terraform -chdir=infra output -json')) as Record<string, { value: string }>;
const { websocket_url, bucket_name, distribution_id, site_url } = out;

// Only the public address goes into the site.
writeFileSync(join(REPO_ROOT, 'web/src/config/aws.json'), JSON.stringify({ websocket_url }, null, 2) + '\n');
run('pnpm --filter web build');
run(`aws s3 sync web/dist s3://${bucket_name!.value} --delete --exclude "*.md"`);
run(`aws cloudfront create-invalidation --distribution-id ${distribution_id!.value} --paths /index.html`);
console.log(`Deployed: ${site_url!.value}`);
