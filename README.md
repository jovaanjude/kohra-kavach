# Kohra Kavach

Earlier warning for drivers on Indian expressways when traffic ahead brakes hard or stops in dense fog, long before they can see it.

> Work in progress. The full README (problem, how it works, architecture, cost, setup, results, limitations) is written once the build is finished.

## Repository layout

| Path | What |
|---|---|
| `packages/geo` | Road snapping, chainage, brake detection, hazard rules, traffic simulation (shared by web and Lambda) |
| `backend` | AWS Lambda handlers for the WebSocket API |
| `web` | Vite + React app: Landing, Driver Mode, Fog Theater, Control Room |
| `scripts` | Road data, voice bank and end-to-end test scripts |
| `infra` | Terraform for every AWS resource |

## Develop

```bash
corepack enable
pnpm install
pnpm test
pnpm dev
```

## License

Apache-2.0, see [LICENSE](LICENSE).
