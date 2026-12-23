# AtlasPay

A responsive travel-wallet demo with a Next.js frontend, a Fastify API and a durable PostgreSQL-backed simulator worker. All balances, accounts and payment activity are synthetic. The Claude assistant uses a backend-only Anthropic key. A T3 testnet policy, private map and separate check-only agent are provisioned; full live acceptance remains pending, so hosted private checks remain disabled.

[Explore AtlasPay](https://atlaspay-0xhazs-projects.vercel.app/) or [enter the public demo](https://atlaspay-0xhazs-projects.vercel.app/app). No access code is required. Each explicit entry creates an isolated, temporary demo session.

## Architecture

The frontend runs on Vercel. Railway hosts the API, independent worker and persistent PostgreSQL database. Browser API requests pass through a same-origin Next.js gateway that adds a server-only proxy credential. The API owns authorization, canonical financial records, provider calls and usage budgets.

```mermaid
flowchart TB
    Browser["Traveler's browser"]

    subgraph Vercel["Vercel"]
        Web["Next.js 16 / React 19<br/>Landing page and responsive demo"]
        Gateway["Next.js API gateway<br/>/api/* route handlers"]
    end

    subgraph Railway["Railway project / private network"]
        API["Fastify 5 API<br/>Sessions, reviews and bounded assistant"]
        DB[("PostgreSQL 18<br/>Journal, scoped state and durable events")]
        Worker["Independent simulator worker<br/>Fixture events only"]
    end

    Claude["Anthropic Messages API<br/>Claude assistant"]
    T3["T3 testnet<br/>Private readiness checks disabled"]

    Browser -->|HTTPS pages| Web
    Browser -->|Same-origin API requests| Gateway
    Gateway -->|HTTPS with server-only proxy credential| API
    API <-->|Private database connection| DB
    Worker <-->|Poll and atomically apply due events| DB
    API <-->|Explicit bounded model workflows| Claude
    API -.->|Disabled until live acceptance passes| T3
```

The dashed T3 connection is an implemented integration that is currently disabled in the hosted app. The worker updates synthetic records without calling payment providers. Health endpoints are public; application API requests require the gateway credential.

| Component                         | Source                                                 | Responsibility                                                                                    |
| --------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| Web frontend                      | [`apps/web`](apps/web)                                 | Landing, wallet, funding, trip, QR review, Activity, Privacy Passport and assistant UI            |
| API gateway                       | [`api-gateway.ts`](apps/web/lib/server/api-gateway.ts) | Fixed backend target, exact-origin checks, bounded JSON bodies and allowlisted headers/cookies    |
| Application API                   | [`apps/api`](apps/api)                                 | Session ownership, CSRF, review approvals, journal reads, provider adapters and persistent limits |
| Simulator worker                  | [`apps/worker`](apps/worker)                           | Durable fixture-event processing, version checks, atomic financial effects and recovery timelines |
| Shared contracts and domain logic | [`packages`](packages)                                 | Zod wire contracts, exact money arithmetic, QR assessment and versioned fixtures                  |
| Database and deployment           | [`db`](db), [`infra`](infra)                           | Migrations, journal/state persistence, local PostgreSQL and hosted container settings             |

Hosted cookies are Secure, HttpOnly and SameSite=Strict. Mutations require the configured origin and the session's CSRF token where applicable. Financial records are scoped by session and generation. Daily model budgets and minute/day entry limits persist in PostgreSQL; restarting a service does not replenish them. Provider keys remain on the API, and the worker needs only database/runtime configuration.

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

### Review and simulator flow

QR assessment, review approval and simulator execution are separate explicit actions. Review approval binds the selected quote and intent without reserving funds. A simulation start revalidates ownership, generation, approval and freshness before persisting its scenario-dependent effects.

```mermaid
sequenceDiagram
    actor Traveler
    participant Web as Browser and Next.js gateway
    participant API as Fastify API
    participant DB as PostgreSQL
    participant Worker as Simulator worker

    Traveler->>Web: Choose a sample and assess QR
    Web->>API: POST /v1/reviews
    API->>DB: Save owned assessment and illustrative quotes
    alt Personal or unsupported QR
        API-->>Web: Blocked assessment with no routes
    else Eligible fictional merchant sample
        API-->>Web: Assessment and fee-inclusive route choices
        Traveler->>Web: Review and confirm selected route
        Web->>API: POST /v1/reviews/confirm
        API->>DB: Persist bound simulation approval
        Note over API,DB: Review confirmation does not reserve funds
        Traveler->>Web: Select scenario and explicitly start
        Web->>API: POST /v1/simulations/scenarios
        API->>API: Validate scope, approval, freshness and replay key
        API->>DB: Atomically persist run and required financial/event effects
        DB-->>API: Commit
        API-->>Web: Owned simulation record
        loop Due events for a running scenario
            Worker->>DB: Read due event and lock the owned scope
            Worker->>DB: Atomically update journal, timeline, status and event acknowledgement
        end
        Web->>API: Read saved simulation status
        API->>DB: Read original run, balances and recovery evidence
        API-->>Web: Persisted outcome, simulated receipt or PayRescue case
    end
```

The worker processes persisted events independently of the browser. Idempotency keys, scoped locks and event/version checks prevent duplicate financial effects when requests replay or workers resume. Amounts use exact integral units with asset-specific precision; each asset's journal remains balanced. No bank, card, FX or merchant-settlement adapter is connected.

| Scenario | Synthetic outcome                        | Financial behavior                                                           |
| -------- | ---------------------------------------- | ---------------------------------------------------------------------------- |
| S01      | Simulated paid                           | Conversion and merchant steps complete; a simulated receipt is saved         |
| S02      | Personal QR blocked                      | No debit                                                                     |
| S03      | Policy test double denies readiness      | No debit                                                                     |
| S04      | Review expiry fixture                    | No debit; a new review is required                                           |
| S05      | Funding outcome unknown                  | Source funds remain reserved; payment is not reported as paid                |
| S06      | Conversion succeeds, merchant step fails | Converted THB remains held under recovery in PayRescue; no refund is assumed |

Obtaining a live T3 readiness observation requires enabling and accepting the private-check integration. Attaching a saved observation to a simulation requires its scope and freshness to pass validation. It does not turn simulator settlement into a live payment or grant spending authority.

## Optional AI setup

Copy `.env.example` to ignored `.env` if needed, set `ANTHROPIC_API_KEY` locally (`CLAUDE_API_KEY` is also supported), and restart `pnpm dev`. Defaults are `claude-sonnet-5-5`, 20 workflow starts per session per day and 100 globally per day. The assistant cannot execute payments, change grants or apply preferences on the model's behalf. The backend uses the official Anthropic SDK and [Messages API with structured output](https://platform.claude.com/docs/en/build-with-claude/structured-outputs); keys are never sent to the frontend.

Run `pnpm demo:ai:smoke` for explicit readiness verification, or `pnpm demo:ai:workflows` for payment assistance, recovery and owner-approved preference acceptance. The latter makes three bounded model workflows and applies a guidance preference only within a temporary smoke-owned persona. This command can consume provider credits; normal `demo:smoke` only reads assistant state. Sanitized live-check receipts are saved in ignored `.local/`.

### Assistant and human approval

The three workflows are trip preparation, payment assistance and recovery assistance. The API builds an owned evidence snapshot and exposes a closed tool catalog. Claude selects service-backed findings; the application validates the result and supplies canonical amounts, statuses and next actions. A saved private-readiness tool reads an existing result and does not invoke T3.

```mermaid
sequenceDiagram
    actor Traveler
    participant Web as Browser and Next.js gateway
    participant API as Assistant service
    participant DB as PostgreSQL
    participant Claude as Anthropic Messages API

    Traveler->>Web: Select workflow and optional guidance preference
    Web->>API: Explicit POST /v1/assistant/runs
    API->>DB: Claim persistent budget and idempotent run
    API->>DB: Load owned trip, balances and selected review or payment
    loop At most four model rounds and eight tool calls
        API->>Claude: Bounded conversation with strict tool schemas
        Claude-->>API: Tool request or structured finding selection
        API->>API: Validate arguments and allowed references
        opt Allowed service tool requested
            API->>API: Resolve sanitized snapshot facts or prepare guidance proposal
        end
    end
    API->>API: Validate grounding, completeness and evidence freshness
    API->>DB: Save accepted report, receipt and any prepared proposal
    API-->>Web: Saved result with provenance and expiry
    opt Traveler separately reviews and confirms a proposal
        Traveler->>Web: Approve displayed before and after
        Web->>API: Apply reviewed preferences with expected version
        API->>DB: Validate proposal and update guidance preferences
        API-->>Web: New preference version
    end
```

Workflows have a 45-second deadline. Navigation, refresh and reconnect read saved state without starting another model run. Raw private profiles, operator keys and unrestricted data selectors are excluded from model context. The model can prepare a guidance proposal; applying it requires a separate owner action and version check. Guidance preferences do not change balances, grants or payment authority.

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

Vercel and the API share an exact HTTPS `WEB_ORIGIN` and a random 32-byte hex `API_PROXY_SECRET`. Vercel also needs the API's HTTPS `API_ORIGIN`. Store these as platform secrets; never use `NEXT_PUBLIC_*`, commit a value or copy production secrets into preview environments. The API accepts application requests only through the authenticated gateway; health endpoints remain public. The landing page and demo entry are public; each explicit entry creates an isolated synthetic session. Sessions use secure, HTTP-only cookies, exact-origin checks and persistent entry/AI limits.

After deployment, verify the public landing, code-free entry and all six simulator outcomes through the gateway. The rehearsal requires an explicit hosted opt-in:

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

### Private-readiness boundary

This diagram shows the adapter's gated execution path. **The hosted app currently follows the disabled branch.** The enabled branch requires the acceptance checks described above; provisioning the testnet resources alone does not enable it.

```mermaid
flowchart TB
    Request["Traveler explicitly requests a readiness check"]
    Gate{"Private checks enabled<br/>after live acceptance?"}
    Unavailable["Save unavailable status<br/>No T3 verdict is invented"]
    Agent["Backend check-only agent<br/>Fixed subject, policy, version and function"]

    subgraph T3["T3 testnet private boundary"]
        Policy["Registered Rust/WASI policy<br/>Four fixed synthetic predicates"]
        Profile[("Private synthetic profile")]
        Policy -->|Read inside the private boundary| Profile
        Profile -->|Predicate inputs| Policy
    end

    Validate["Validate closed boolean output<br/>and observation freshness"]
    Saved[("Scoped saved result<br/>Verdict, provenance and expiry")]
    Browser["Browser shows saved status"]
    Assistant["Assistant reads saved facts<br/>No new T3 request"]

    Request --> Gate
    Gate -->|No - current hosted state| Unavailable
    Gate -->|Yes - only after acceptance| Agent
    Agent -->|Official attested transport and scoped check| Policy
    Policy -->|Limited predicate result| Validate
    Validate --> Saved
    Unavailable --> Saved
    Saved --> Browser
    Saved --> Assistant
```

Transport verification, agent identity, delegation and verdict validation are required for an accepted result. Unavailable transport, access denial, credit exhaustion and a semantic policy denial retain distinct statuses. Raw profile data stays outside the browser and model; a successful boolean observation remains limited to this synthetic readiness policy and its evidence window.
