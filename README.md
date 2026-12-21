# AtlasPay

A responsive travel-wallet demo, built on localhost before testnet deployment. All balances, accounts and activity are synthetic. The restricted Anthropic integration uses a local backend key. The T3 policy is registered on testnet; private-check and delegation integration remain pending.

## Local startup

Use Node 24 and pnpm 9.12.2. Start Docker Desktop, then run from this directory:

```sh
pnpm install --frozen-lockfile
pnpm db:up
pnpm db:migrate
pnpm demo:seed
pnpm dev
```

Open **http://localhost:3100** and choose **Enter the demo**. The API uses port 3101 and PostgreSQL uses loopback port 54347. `pnpm dev` starts the web, API and durable simulator worker.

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

Stop the development worker before running integration tests: the tests control their own worker processes and share the local database queue. AI tests use explicitly labeled doubles and mocked HTTP; they do not make provider calls.

## Demo workflows

- **Funding sources** (`/#funding`): categorized synthetic balances, pending funds and recovery amounts, kept separate by asset.
- **Scan & pay** (`/#scan`): QR assessment, illustrative routes and explicit simulation review. Only the fictional merchant sample has demo eligibility; personal-transfer and unsupported QR codes are blocked.
- **Local scenarios**: after review, explicitly start a scenario using labeled policy doubles. The worker persists payment progress and preserves converted THB under recovery after merchant failure.
- **Activity** (`/#activity`): saved simulator status, simulated receipts and PayRescue timelines, separate from preview history.
- **Travel assistant** (`/#agent`): three guided workflows, service-grounded reports, continuity findings and owner-reviewed guidance preferences.

No real money moves. Ordinary financial execution and real T3 checks remain unavailable. Readiness, payment assistance, recovery and an owner-applied preference have passed separate live Claude checks. Browser/device acceptance and real T3 remain pending.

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

## Local T3 policy preparation

The [Rust/WASI policy](contracts/t3-policy/README.md) builds locally with fixed synthetic predicates, owner-only mutations and bounded delegated checks. `pnpm test:policy` verifies its native logic; `pnpm build:policy` emits its WASI component. The backend preflight uses pinned official T3 SDK `5.49.0`, required trust verification and a fixed testnet endpoint. Testnet authentication and policy registration/hash verification have passed. Map setup, private-check execution, grants and revocation acceptance remain pending; adding keys or registering a contract alone never marks the application’s T3 checks connected. `pnpm t3:register --confirm` is the explicit operator registration command; `--verify` reads the existing registry without deployment.
