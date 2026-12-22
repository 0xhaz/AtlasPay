# AtlasPay

A responsive travel-wallet demo, developed on localhost and prepared for Vercel and Railway hosting. All balances, accounts and activity are synthetic. The restricted Anthropic integration uses a backend-only key. A T3 testnet policy, private map and separate check-only agent are provisioned; full live acceptance remains pending, so application private checks are disabled by default.

## Local startup

Use Node 24 and pnpm 9.12.2. Start Docker Desktop, then run from this directory:

```sh
pnpm install --frozen-lockfile
pnpm db:up
pnpm db:migrate
pnpm demo:seed
pnpm dev
```

Open **http://localhost:3100** for the animated landing page and interactive explanations. Choose **Explore the demo**, then **Enter the demo** at `/app`. The API uses port 3101 and PostgreSQL uses loopback port 54347. `pnpm dev` starts the web, API and durable simulator worker.

The default database password is a local development value with no external privileges. Configuration overrides belong in an ignored `.env` file; see `.env.example`. Never add a provider key to a public browser environment variable.

## Checks

```sh
pnpm run doctor
pnpm typecheck
pnpm check:contracts
pnpm lint
pnpm test
pnpm test:integration
pnpm build
# While pnpm dev is running:
pnpm demo:smoke
pnpm demo:rehearse
```

Use an isolated local database for integration tests, or stop the development worker first: the tests control their own worker processes and queue. AI and private-policy tests use explicitly labeled doubles and mocked HTTP; they do not make provider calls.

## Demo workflows

- **Funding sources** (`/app#funding`): categorized synthetic balances, pending funds and recovery amounts, kept separate by asset.
- **Scan & pay** (`/app#scan`): QR assessment, illustrative routes and explicit simulation review. Only the fictional merchant sample has demo eligibility; personal-transfer and unsupported QR codes are blocked.
- **Privacy Passport** (`/app#permissions`): explicitly request a synthetic readiness check when enabled by the operator. Reads are passive; provider errors remain unavailable, and saved results expire after one minute.
- **Local scenarios**: after review, explicitly start a scenario using labeled policy doubles, or attach a fresh saved private readiness result. The worker persists payment progress and preserves converted THB under recovery after merchant failure. A readiness observation never grants payment authority.
- **Activity** (`/app#activity`): saved simulator status, simulated receipts and PayRescue timelines, separate from preview history.
- **Travel assistant** (`/app#agent`): three guided workflows, service-grounded reports, continuity findings and owner-reviewed guidance preferences.

No real money moves. Readiness, payment assistance, recovery and an owner-applied preference have passed separate live Claude checks. Browser/device acceptance and final T3 live acceptance remain pending. Provider doubles never count as live evidence.

## Optional AI setup

Copy `.env.example` to ignored `.env` if needed, set `ANTHROPIC_API_KEY` locally (`CLAUDE_API_KEY` is also supported), and restart `pnpm dev`. Defaults are `claude-sonnet-5-5`, 20 workflow starts per session per day and 100 globally per day. The assistant cannot execute payments, change grants or apply preferences on the model's behalf. The backend uses the official Anthropic SDK and [Messages API with structured output](https://platform.claude.com/docs/en/build-with-claude/structured-outputs); keys are never sent to the frontend.

Run `pnpm demo:ai:smoke` for explicit readiness verification, or `pnpm demo:ai:workflows` for payment assistance, recovery and owner-approved preference acceptance. The latter makes three bounded model workflows and applies a guidance preference only within a temporary smoke-owned persona. This command can consume provider credits; normal `demo:smoke` only reads assistant state. Sanitized live-check receipts are saved in ignored `.local/`.

## Session reset

An operator can reset one demo session using its ID and current generation from `GET /api/v1/demo/session`:

```sh
pnpm demo:reset --session=<session-uuid> --generation=<current-generation> --confirm
```

Reset creates a new generation and rotates CSRF; refresh afterward. Signing out removes the owned temporary session. `pnpm db:down` stops the dedicated database container while preserving its volume.

Public implementation references: [contracts](packages/contracts/README.md), [worker](apps/worker/README.md), [test support](packages/test-support/README.md), and [third-party notices](THIRD_PARTY_NOTICES.md).

## Hosted demo

Deploy `apps/web` to Vercel with Node 24, the repository root lockfile and access to workspace packages. The settings in `apps/web/vercel.json` select the build commands. Deploy separate API and worker services from the repository root to Railway using `infra/Dockerfile`, with a persistent PostgreSQL service on the same private network. Apply the versioned service settings using:

```sh
node scripts/configure-railway.mjs --project=<id> --environment=<id> --api=<service-id> --worker=<service-id>
```

Set `APP_DEPLOYMENT=hosted` on all three application services. The API and worker need a private `DATABASE_URL`; only the API needs `ANTHROPIC_API_KEY` and the AI caps from `.env.example`. Keep `T3_PRIVATE_CHECKS_ENABLED=false`. API deployment runs migrations and the idempotent synthetic seed before startup. The worker runs continuously without an HTTP health check.

Vercel and the API share an exact HTTPS `WEB_ORIGIN` and a random 32-byte hex `API_PROXY_SECRET`. Vercel also needs the API's HTTPS `API_ORIGIN`. The API needs `DEMO_ACCESS_CODE_HASH`, the SHA-256 hex digest of a separately generated high-entropy invitation code. Store these as platform secrets; never use `NEXT_PUBLIC_*`, commit a value or copy production secrets into preview environments. The API accepts application requests only through the authenticated gateway; health endpoints remain public. The landing page is public, and demo entry requires the invitation code. Sessions use secure, HTTP-only cookies, exact-origin checks and persistent entry/AI limits.

After deployment, verify the public landing, protected entry and all six simulator outcomes through the gateway. The rehearsal requires an explicit hosted opt-in; provide the invitation through a private environment rather than a command argument:

```sh
WEB_ORIGIN=https://<frontend-host> pnpm demo:rehearse --hosted
```

Keep PostgreSQL off the public TCP network. Configure database backups where supported by the hosting plan; Railway scheduled backups require a Pro workspace. Local reset and clock tools remain restricted to the localhost demo database. Hosting does not complete T3 live acceptance or physical-device/browser QA.

## Local T3 policy preparation

The [Rust/WASI policy](contracts/t3-policy/README.md) builds locally with fixed synthetic predicates, owner-only mutations and bounded delegated checks. `pnpm test:policy` verifies its native logic; `pnpm build:policy` emits its WASI component. Operator setup uses official SDK `5.49.0` with verified trust and a fixed testnet endpoint. `pnpm t3:register --confirm` registers the policy; `--verify` reads the existing registry without deployment.

Owner storage, one separate-agent ALLOW, a semantic DENY and a revoked-access denial have been observed on testnet. Agent test credits are currently insufficient to finish restored-access and transport acceptance. Keep `T3_PRIVATE_CHECKS_ENABLED=false` until those checks pass. The backend app adapter requires the official SDK's attested TLS transport, fails closed without verification, and never sends the operator's owner key.

The latest read-only agent preflight returns `attestation_unavailable`, and the temporary delegation has expired. Verified transport must be restored before renewing the grant, allocating further test credits or resuming live acceptance. The app reports unverified transport separately from permission denial and credit exhaustion.

After operator acceptance, set the backend-only `T3_OWNER_DID`, `T3_AGENT_DID`, `T3_AGENT_API_KEY`, canonical `T3_CONTRACT_ID` and version, then enable `T3_PRIVATE_CHECKS_ENABLED=true`. The separate agent must have only `check` delegation for the fixed policy, subject and version. Preserve existing owner grants during setup. The browser cannot select a subject, endpoint, function or grant. Each explicit start consumes a persistent budget: 5 per session/day, 12 shared per UTC day, and at least 61 seconds between shared starts. Failed and cancelled starts count; reset does not replenish a session budget. There are no automatic paid retries.

The assistant reads only saved boolean results. Revocation prevents new dependent checks; a saved result remains a dated synthetic observation. Simulator settlement, timeline and recovery evidence remain fixtures even when a saved T3 result is attached. This self-attested policy is not verified KYC, identity, merchant acceptance or spending authority.
