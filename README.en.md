# CC Gateway Lite

CC Gateway Lite is a local-first AI provider manager and compatibility API gateway for individual developers, local development, and small teams. The Next.js dashboard manages providers, models, budgets, routing, logs, and diagnostics, while the gateway forwards Anthropic Messages API and OpenAI-compatible API requests to configured upstream providers.

Application state is stored locally in `data/`. Provider API keys are encrypted before persistence. A Tauri desktop shell is included, and Windows installers are built by GitHub Actions.

中文文档：[README.md](README.md)

## Scope

- Intended for personal use, local development, controlled intranets, and small teams.
- Upstream provider types: Anthropic API and OpenAI-compatible APIs.
- Gateway entry points: Anthropic `/v1/messages`, OpenAI-compatible `/v1/chat/completions`, and transparent `/v1/*` proxying.
- It is not a public multi-node gateway, full IAM platform, billing system, or replacement for an upstream model service.
- The desktop installer adds a window and tray shell; the dashboard and gateway still require a Node.js runtime.

## Features

### Provider management

- Create, inspect, update, delete, enable, and disable providers.
- Supports `anthropic` and `openai-compatible` provider types.
- Configure provider name, Base URL, API key, default model, and model prefix.
- Set a default provider for each provider type.
- Built-in form templates for Anthropic official, OpenAI official, local OpenAI-compatible, and custom proxy providers.
- Provider API keys are AES-256-GCM encrypted at rest; standard exports and normal API responses never return plaintext keys.
- Inject Anthropic or OpenAI-compatible providers at startup with environment variables; runtime-injected providers are not persisted to local state.
- Run a per-provider `/models` check or lightweight inference check.
- Run batch provider health checks.
- Cache upstream `/models` results and show count, last update time, and expiration state.
- Manually refresh model caches, clear an individual cache, and refresh caches in the background on a configurable interval.

### Models, capabilities, and routing

- Map caller model names to upstream model names with model aliases.
- Bind aliases to a provider or let the gateway select an appropriate provider.
- Match model prefixes; when multiple prefixes match, the longest prefix wins.
- Infer protocol from the request path: Anthropic Messages requests prefer Anthropic providers, and OpenAI-compatible requests prefer OpenAI-compatible providers.
- For dual-protocol paths such as `/models`, `/files*`, and `/batches*`, use the `anthropic-version` request header to help determine the protocol.
- Provider selection supports `priority` and `round-robin` strategies.
- Force an enabled provider with `x-gateway-provider-id`; this internal header is never forwarded upstream.
- Infer vision, tools, embeddings, audio, images, and related capability tags from cached `/models` responses.
- For recognizable embeddings, audio, and images paths, pre-filter candidates by capability when cache evidence is available.
- Use the routing simulator to inspect protocol, aliases, candidates, filters, warnings, and the final provider for an endpoint, model, override, `anthropic-version`, and requested capabilities.
- Routing simulation makes no inference request and does not advance the round-robin cursor.
- By default, fallback is attempted only for network errors and upstream 5xx responses; 429 may optionally participate in fallback.

### API compatibility and proxying

- Forward `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, and `OPTIONS` requests.
- Preserve request paths and query strings; keep bodies as transparent as possible to reduce disruption to Claude Code, Anthropic SDKs, OpenAI SDKs, and compatible clients.
- When an alias matches, rewrite only the JSON request body's `model` field.
- For OpenAI-compatible streaming requests, automatically set `stream_options.include_usage = true` to improve end-of-stream usage collection.
- Parse usage from normal JSON and SSE streaming responses.
- Anthropic usage adds prompt cache read/create tokens to input tokens; OpenAI-compatible usage reads `prompt_tokens`, `completion_tokens`, and `total_tokens`.
- Configurable upstream request timeout, defaulting to 10 minutes; override with `GATEWAY_PROXY_TIMEOUT_MS`.
- Remove local authorization, cookies, provider overrides, client IDs, and other sensitive/internal request headers before proxying upstream.
- Anthropic upstreams use `x-api-key` and a default `anthropic-version`; OpenAI-compatible upstreams use `Authorization: Bearer`.
- Proxy responses include CORS headers and expose global/client quota state through response headers.

### Access control and security

- Separate proxy and admin tokens: proxy entry points use `LOCAL_GATEWAY_PROXY_TOKEN`; management APIs use `LOCAL_GATEWAY_ADMIN_TOKEN`.
- Keep `LOCAL_GATEWAY_TOKEN` as a legacy compatibility fallback.
- Proxy routes accept `x-api-key` or `Authorization: Bearer`; management routes accept only `x-admin-token`.
- Create independent proxy tokens for clients. Plaintext is shown only once; later views expose only a preview and existence state.
- Use `x-gateway-client-id`; logs and statistics store a stable short hash instead of the raw client identifier.
- Use `x-gateway-tenant-id` for lightweight tenant selection.
- Redact tokens, API keys, authorization values, cookies, secret parameters, and similar sensitive fragments from upstream errors and logs.
- Export and restore recoverable encrypted backups using scrypt-derived keys and AES-256-GCM.

### Quotas, cost, and alerts

- Global daily token hard cap; proxy requests are rejected with 429 after the cap is reached.
- Configurable daily token soft-alert ratio.
- Global monthly cost soft budget, which alerts without blocking.
- Global monthly cost hard budget, which blocks proxy requests after it is reached.
- Per-model input/output cost per million tokens and monthly hard budgets.
- Per-client daily token caps that override the global default client limit.
- Per-tenant daily token caps.
- Aggregate request counts, input/output/total tokens, and estimated cost by provider, model, and client.
- Configure generic webhooks, DingTalk bots, email-webhooks, and SMTP notification channels.
- Enable alerts independently for soft budgets, hard budgets, and high error rates.
- Configure error-rate thresholds, alert cooldowns, and quiet periods that may cross midnight.
- Test alert delivery with an API endpoint.

### Logs, metrics, and diagnostics

- Record request path, method, provider, requested model, upstream model, status, latency, tokens, estimated cost, client, tenant, and redacted error summaries.
- Filter recent logs by count, status, provider, model, path, client, tenant, and time range.
- Paginate logs, load more results, and export the active filtered result set.
- Configure local state log retention from 100 to 2,000 records.
- Optionally mirror request logs into `data/gateway-logs.sqlite` and query a longer archive window.
- Endpoint latency metrics include request count, average latency, maximum latency, error count, and error rate.
- Dashboard charts show latency trends and average latency by provider.
- One-click diagnostics validate gateway reachability, admin token, provider `/models`, capability tags, aliases, and recent errors.
- `GET /api/health` exposes gateway health status.

### Configuration, backups, and tenants

- Standard configuration exports omit plaintext provider API keys and contain only a `hasApiKey` summary.
- Import providers, aliases, model costs, and settings; providers in a standard import must supply a plaintext `apiKey`.
- Export/import encrypted backups for key-preserving migration.
- Drizzle/libsql is the primary configuration store; `data/gateway-state.json` is a compatibility fallback and short-term state carrier.
- Configuration snapshots are synchronized to `data/gateway-config.snapshot.json`.
- Create, edit, disable, and delete tenants, with operational audit events.
- Providers and client credentials can be assigned to tenants; routing prefers same-tenant providers and then falls back to global providers.

### Dashboard and desktop shell

- The dashboard covers providers, aliases, costs, clients, tenants, usage, logs, settings, import/export, diagnostics, and routing simulation.
- Generate `cmd`, PowerShell, bash, and dotenv environment-variable snippets for Claude Code and OpenAI-compatible clients.
- Tauri desktop shell includes a primary window, system tray icon, open-dashboard action, and quit action.
- GitHub Actions builds Windows NSIS `.exe` and MSI `.msi` installers.
- An optional Windows code-signing certificate may be used; unsigned installers may trigger Windows SmartScreen warnings.

## Prerequisites

- Node.js 20 or later.
- npm 10, or an npm version compatible with the lockfile.
- Rust is not needed for local web development.
- Building or running Tauri locally requires Rust, WebView2, and Tauri CLI.

## Quick start

```bash
npm install
copy .env.example .env.local
npm run dev
```

Open `http://localhost:13500`. On first launch:

1. Update `.env.local` with real proxy/admin tokens and an encryption secret.
2. Enter the admin token in the dashboard and refresh the session.
3. Add at least one provider, then run a model or inference check.
4. Copy Claude Code or OpenAI SDK environment variables from the client configuration area.
5. Send a request and confirm routing, model, usage, and status in recent request logs.

Verify the project:

```bash
npm run verify
```

Production mode:

```bash
npm run build
npm run start
```

## Environment variables

| Variable | Required | Description |
|---|---:|---|
| `LOCAL_GATEWAY_PROXY_TOKEN` | Recommended | Token protecting `/v1/*` proxy entry points. |
| `LOCAL_GATEWAY_ADMIN_TOKEN` | Recommended | Token protecting `/api/*` management entry points. |
| `LOCAL_GATEWAY_TOKEN` | No | Legacy compatibility token; fallback when the two tokens above are not configured. |
| `GATEWAY_KEY_ENCRYPTION_SECRET` | Strongly recommended | Stable, long random secret used to encrypt local provider API keys. After changing it, old keys cannot be decrypted. |
| `NEXT_PUBLIC_GATEWAY_URL` | No | Gateway URL displayed in the browser and used in generated client configuration. |
| `GATEWAY_UPSTREAM_ANTHROPIC_API_KEY` | No | API key for a startup-injected Anthropic provider. |
| `GATEWAY_UPSTREAM_ANTHROPIC_BASE_URL` | No | Anthropic upstream Base URL; default `https://api.anthropic.com`. |
| `GATEWAY_UPSTREAM_ANTHROPIC_MODEL` | No | Default model for the injected Anthropic provider. |
| `GATEWAY_UPSTREAM_OPENAI_API_KEY` | No | API key for a startup-injected OpenAI-compatible provider. |
| `GATEWAY_UPSTREAM_OPENAI_BASE_URL` | No | OpenAI-compatible upstream Base URL; default `https://api.openai.com`. |
| `GATEWAY_UPSTREAM_OPENAI_MODEL` | No | Default model for the injected OpenAI-compatible provider. |
| `GATEWAY_PROXY_TIMEOUT_MS` | No | Upstream proxy timeout in milliseconds; defaults to 600000. |

Do not commit `.env.local`, real API keys, tokens, PFX certificates, or backup passwords.

## Client configuration

### Claude Code / Anthropic clients

Windows cmd:

```bat
set ANTHROPIC_BASE_URL=http://localhost:13500
set ANTHROPIC_API_KEY=<LOCAL_GATEWAY_PROXY_TOKEN>
```

PowerShell:

```powershell
$env:ANTHROPIC_BASE_URL = 'http://localhost:13500'
$env:ANTHROPIC_API_KEY = '<LOCAL_GATEWAY_PROXY_TOKEN>'
```

### OpenAI SDK / OpenAI-compatible clients

Windows cmd:

```bat
set OPENAI_BASE_URL=http://localhost:13500/v1
set OPENAI_API_KEY=<LOCAL_GATEWAY_PROXY_TOKEN>
```

PowerShell:

```powershell
$env:OPENAI_BASE_URL = 'http://localhost:13500/v1'
$env:OPENAI_API_KEY = '<LOCAL_GATEWAY_PROXY_TOKEN>'
```

`ANTHROPIC_API_KEY` and `OPENAI_API_KEY` here are proxy tokens for this local gateway, not real upstream API keys. Save upstream keys in Dashboard provider configuration or inject them through `GATEWAY_UPSTREAM_*` variables.

## Main API surface

All management APIs require `x-admin-token: <LOCAL_GATEWAY_ADMIN_TOKEN>`. Proxy APIs require `x-api-key` or `Authorization: Bearer <LOCAL_GATEWAY_PROXY_TOKEN>`.

| Group | Endpoint | Description |
|---|---|---|
| Proxy | `/v1/messages` | Anthropic Messages API compatible proxy. |
| Proxy | `/v1/chat/completions` | OpenAI-compatible Chat Completions proxy. |
| Proxy | `/v1/*` | Generic transparent proxy entry point. |
| Health | `GET /api/health` | Gateway health status. |
| Provider | `GET/POST /api/providers` | List or create providers. |
| Provider | `PATCH/DELETE /api/providers/:id` | Update or delete a provider. |
| Provider | `POST /api/providers/:id/health` | Check an individual provider. |
| Provider | `POST /api/providers/:id/default` | Make the provider default for its type. |
| Provider | `DELETE /api/providers/:id/models` | Clear a provider model cache. |
| Models | `GET/POST /api/aliases` | Manage model aliases. |
| Models | `GET/POST /api/costs` | Manage model costs and budgets. |
| Models | `POST /api/models/refresh` | Refresh model caches; accepts `?force=1`. |
| Clients | `GET/POST /api/clients` | List or create independent client credentials. |
| Tenants | `GET/POST /api/tenants` | List or create tenants. |
| Settings | `GET/PATCH /api/settings` | Get or update gateway settings. |
| Data | `GET /api/usage` | Token, cost, and aggregated usage. |
| Data | `GET /api/logs` | Filtered, paginated recent logs. |
| Data | `GET /api/logs/archive` | SQLite log archive query. |
| Metrics | `GET /api/metrics/latency` | Aggregated endpoint latency metrics. |
| Routing | `POST /api/routing/simulate` | Routing simulation without inference. |
| Config | `GET/POST /api/config` | Redacted export, standard import, encrypted backup import/export. |
| Audit | `GET /api/audit` | Operational audit event query. |
| Alerts | `POST /api/alerts/test` | Send a test alert. |

## Icon assets

See [docs/icons.md](docs/icons.md) for icon requirements and locations. The current Tauri configuration points to placeholder icons in `src-tauri/icons/`; replace them with final branding before release.

In short:

- Required Windows installer icon: `icon.ico`.
- Required desktop/system-tray icon: `icon.png`, recommended as a 256×256 PNG.
- The Tauri bundle manifest uses: `32x32.png`, `128x128.png`, `icon.png`, and `icon.icns`.

## Desktop and Windows release

For web-only development:

```bash
npm run dev
```

After installing Rust, WebView2, and Tauri CLI locally, you may run:

```bash
npm run tauri:dev
npm run tauri:build
```

The recommended Windows release route is GitHub Actions: push a `v*` tag, then the workflow builds NSIS and MSI installers on `windows-latest` and creates a GitHub Release. See:

- [docs/release.md](docs/release.md)
- [certificates/README.md](certificates/README.md)
- [docs/tauri.md](docs/tauri.md)

Create a version tag locally:

```bash
bash scripts/release.sh 0.1.0 --notes "Release notes"
```

The script does not push by default. Review first, then manually run `git push` and `git push origin v0.1.0`.

## Data files and backups

Runtime data defaults to `data/`:

| File | Purpose |
|---|---|
| `data/gateway.db` | Drizzle/libsql primary configuration store. |
| `data/gateway-state.json` | Compatibility fallback state and short-term logs. |
| `data/gateway-config.snapshot.json` | Configuration snapshot. |
| `data/gateway-logs.sqlite` | Optional request-log archive. |

Prefer encrypted backup exports from the dashboard. Standard configuration exports omit plaintext provider keys and are suitable for sharing configuration structure. Encrypted backups can restore keys; protect both their files and passwords.

## Security recommendations

1. Replace all example tokens and `GATEWAY_KEY_ENCRYPTION_SECRET` in production or shared environments.
2. Use long random values and keep proxy and admin tokens distinct.
3. Do not expose the management port to an uncontrolled public network. If external service is unavoidable, add reverse-proxy, network ACL, TLS, and authentication controls.
4. Never disclose real upstream API keys in logs, issues, screenshots, config exports, or Git history.
5. Before changing the encryption secret, export and validate a recoverable backup; after changing it, resave provider keys.
6. Set monthly budgets and client/tenant quotas that match your actual risk tolerance.
7. Restrict webhook URLs and alert recipients so operational data is not sent to untrusted endpoints.

## Development commands

| Command | Description |
|---|---|
| `npm run dev` | Start Next.js development server on port 13500. |
| `npm run build` | Create the production build. |
| `npm run start` | Start the production server on port 13500. |
| `npm run typecheck` | Run TypeScript type checking. |
| `npm run verify` | Run type checking and then the production build. |
| `npm run tauri:dev` | Start Tauri development mode; local prerequisites required. |
| `npm run tauri:build` | Build Tauri bundles; local prerequisites required. |
| `npm run release:tag -- 0.1.0` | Synchronize versions and create a local annotated tag. |

## License and contributions

This project is licensed under the [MIT License](LICENSE). Issues and pull requests are welcome; never include real tokens, upstream API keys, certificates, or other credentials in commits, logs, screenshots, or issues.
