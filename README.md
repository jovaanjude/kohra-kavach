# Kohra Kavach

**Your phone warns you when traffic ahead brakes in fog, before you can see it.**

Live demo: **https://d2acij9q99dzex.cloudfront.net** ([Fog Theater](https://d2acij9q99dzex.cloudfront.net/theater), [Driver Mode](https://d2acij9q99dzex.cloudfront.net/drive))

*Kohra Kavach* means "fog shield". It is for people who drive on Indian expressways in winter.

## The problem

On 16 December 2025, at about 4:30 am, cars collided in dense fog on the Yamuna Expressway near Mathura and buses drove into them. [Thirteen people died](https://thefederal.com/category/news/severe-fog-sparks-deadly-chain-collision-on-yamuna-expressway-several-feared-dead-220906).

At 75 km/h a driver needs about 62 m to stop. With 30 m of visibility there are 1.4 seconds between seeing a stopped vehicle and reaching it. A warning from 800 m away gives about 38 seconds.

## How it works

1. A phone in the car notices hard braking from its motion sensor and GPS.
2. It sends one report to AWS, with its position as a distance along one side of the road (its *carriageway*).
3. The backend checks the report and finds the cars up to 2 km **behind it on the same carriageway**. Cars ahead, and cars on the other side, are not warned.
4. Those phones speak a warning in Hindi or English and show an overhead-sign style message. Nobody has to touch a screen.

Drivers who reach the stretch later are warned too, for as long as the hazard is active.

## Architecture

```mermaid
flowchart LR
  A[Car that brakes] -- brake --> G[API Gateway<br/>WebSocket]
  G --> L[Lambda<br/>connect, disconnect, position, brake, observe]
  L <--> D[(DynamoDB<br/>connections, hazards, reports)]
  L -- hazard --> G
  G -- warning --> B[Cars behind,<br/>same carriageway]
  C[CloudFront + S3] -- app, road maps, voice --> A
  C --> B
  P[Amazon Polly] -. voice clips, made once .-> C
```

### Where AWS is used

| Service | What it does | Where in the code |
|---|---|---|
| API Gateway (WebSocket) | Keeps a connection to every phone and delivers warnings | `infra/websocket.tf`, `backend/src/lib/poster.ts` (`PostToConnectionCommand`) |
| Lambda (Node.js 22, arm64) | Checks reports, confirms hazards, finds the cars behind | `infra/lambda.tf`, `backend/src/handlers/*.ts` |
| DynamoDB (on demand, TTL) | Which 500 m of road each car is on; active hazards | `infra/dynamodb.tf`, `backend/src/lib/connections.ts`, `hazards.ts`, `stats.ts` |
| Amazon Polly (neural, Kajal) | 34 Hindi and English clips, made at build time only | `scripts/gen-voice.ts` (`SynthesizeSpeechCommand`) |
| S3 + CloudFront | Host the app from a private bucket | `infra/frontend.tf`, `scripts/deploy-web.ts` |
| CloudWatch Logs, Budgets | Logs kept for 3 days; alerts on a $5 monthly budget | `infra/lambda.tf`, `infra/budget.tf` |

Everything is created with Terraform. Each Lambda has its own role with only the table actions it uses.

## Results

**On AWS, Mumbai region** (`scripts/sim-devices.ts`, 20 December 2026). Simulated phones over real WebSocket connections: 12 rounds, each with 5 phones behind the braking car and others ahead of it and on the opposite carriageway.

| | |
|---|---|
| Phones behind that were warned | 60 of 60 |
| Phones ahead or on the other side that were warned | 0 |
| Brake sent to warning received, median of all 60 | 68 ms |
| While the `brake` function is awake (10 rounds) | 53 to 141 ms |
| First warning after a quiet spell (cold start, 2 rounds) | 606 to 669 ms |

Fog Theater's Live mode, which starts 12 connections and is often the first call after a quiet spell, has shown between 147 and 1,043 ms.

**In simulation** (Fog Theater: 30 m visibility, 75 km/h, 120 s, seed 2612). Both sides have the same cars and the same breakdown.

| | Without | With |
|---|---|---|
| Collisions | 18 | 0 |

This is a traffic model in which every driver has the app and slows down when warned. It shows how the idea works and is not a prediction for a real road.

## Limitations

- It has not been tested on a live expressway.
- It knows which side of the expressway a car is on, not which lane: phone GPS is not accurate enough. Every lane behind the hazard is warned.
- It helps only where enough drivers use it, and it needs a mobile signal.
- It covers two expressways: Yamuna, and a short stretch of the Eastern Peripheral.
- The browser must stay open on the screen. Web apps cannot detect braking in the background.
- The AWS account used for the demo runs at most 10 Lambdas at once, so a burst of connections can be refused. Phones reconnect by themselves.
- It is an extra warning, not a replacement for slowing down.

## Run it locally

You need Node.js 22 or newer. No AWS account is required.

```bash
corepack enable
pnpm install
pnpm --filter backend dev   # terminal 1: local WebSocket backend
pnpm dev                    # terminal 2: the web app
```

Open `/theater` for the simulation, or `/drive` and choose "Not in a car?" for a simulated drive.

## Tests

```bash
pnpm test        # unit and backend integration tests
pnpm typecheck
pnpm --filter web exec playwright install chromium
pnpm --filter web exec playwright test
cd infra && terraform init && terraform test   # mocked provider, creates nothing
```

## Deploy to your own AWS account

You need Terraform and the AWS CLI, signed in with a profile for `ap-south-1`.

```bash
pnpm install
pnpm --filter backend build
cd infra
cp terraform.tfvars.example terraform.tfvars   # set your alert email
terraform init
terraform plan -out=tfplan
terraform apply tfplan
cd ..
AWS_PROFILE=your-profile pnpm deploy:web
```

The voice clips are already in the repo. `terraform destroy` removes everything.

### Cost

Nothing runs while nobody is using it, and there are no servers, NAT gateways or provisioned capacity. At demo traffic the stack is expected to stay within a few cents a month. The budget alert is set to $5.

## Repository

| Path | What |
|---|---|
| `packages/geo` | Road matching, brake detection, hazard rules and traffic simulation, shared by web and Lambda |
| `backend` | Lambda handlers and a local imitation of the gateway |
| `web` | Landing page, Driver Mode and Fog Theater |
| `scripts` | Road data, voice clips, deployment and the AWS test |
| `infra` | Terraform |

## Credits

Road geometry © OpenStreetMap contributors, [ODbL](https://opendatacommons.org/licenses/odbl/). Code: Apache-2.0, see [LICENSE](LICENSE).
