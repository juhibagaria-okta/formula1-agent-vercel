# formula1-agent

A small web agent for the **Okta Agent Gateway**. You sign in with Okta, and the agent answers Formula 1 questions (Ferrari vs McLaren) using **only the tools the gateway exposes**, acting on behalf of the signed-in user. It is an unaffiliated demo: all data comes from the fictional [`formula1-mcp`](https://github.com/juhibagaria-okta/formula1-mcp) server.

## How it works

1. `/login` starts authorization code + PKCE against the **gateway's custom authorization server**. The agent is a confidential client and authenticates with its **client ID and client secret**.
2. The user's access token is kept server-side in the session and sent as `Authorization: Bearer ...` to the gateway (`GATEWAY_URL`).
3. The agent lists tools from the gateway, so the tool panel shows only what the gateway exposes. A tool hidden in the gateway cannot be seen or called.
4. A message is turned into one tool call by a **brain**:
   - **Rules brain (default):** keyword and command matching. No model, no key.
   - **LLM brain (optional):** set `ANTHROPIC_API_KEY` (and `ANTHROPIC_BASE_URL` for a company proxy) and Claude Haiku 4.5 (`claude-haiku-4-5-20251001`, override with `LLM_MODEL`) classifies the message, like the reference repo. On any model error it falls back to the rules brain. The model sees only the message and tool names, never tokens.
5. Write tools (descriptions starting with `WRITE:`) always need a **Confirm** click.

Try: `standings`, `teams`, `drivers ferrari`, `results r3`, `laps r1 fer-1`, `parts ferrari`, `order ferrari ferrari-p2 2`, `strategy mclaren r2 2 stops soft medium hard`, `whoami`, `help`.

## Configuration (environment variables)

| Variable | Required | Purpose |
|---|---|---|
| `GATEWAY_URL` | yes | Agent Gateway MCP endpoint, e.g. `https://<subdomain>.gateway.okta.com/mcp/<path>` |
| `OKTA_ISSUER` | yes | Issuer URL of the gateway's custom authorization server |
| `AGENT_CLIENT_ID` | yes | The registered agent's client ID |
| `AGENT_CLIENT_SECRET` | yes | The registered agent's client secret (never commit) |
| `AGENT_REDIRECT_URI` | yes | This app's `/callback` URL, registered in Okta |
| `SESSION_SECRET` | production | Random string used to sign the session cookie |
| `AUTH_SCOPES` | no | Scopes to request, default `openid profile` |
| `ANTHROPIC_API_KEY` | no | Enables the LLM brain |
| `ANTHROPIC_BASE_URL` | no | Proxy URL for the model, e.g. a LiteLLM gateway |
| `LLM_MODEL` | no | Defaults to `claude-haiku-4-5-20251001` |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | on Vercel | Redis for sessions and traces (`UPSTASH_REDIS_REST_URL` / `_TOKEN` also work) |
| `PORT` | no | Defaults to 3000 |
| `DEV_NO_AUTH` | no | `true` skips Okta login and sends no token. **Local development only; refused on Vercel, on Render and in production.** |

Set values in your shell or the Vercel project settings. Never commit them.

## Run locally

Without Okta, against a local `formula1-mcp` (started with `AUTH_DISABLED=true`):

```bash
npm install
DEV_NO_AUTH=true GATEWAY_URL=http://localhost:3100/mcp PORT=3200 npm run dev
```

Open http://localhost:3200/chat.

With Okta, set the required variables above and register `http://localhost:3000/callback` as a redirect URI for the agent.

## Test

```bash
npm run smoke
```

The smoke test builds the app and runs it against a **fake Okta** (OIDC with PKCE and client authentication) and a **fake gateway**. It checks login, CSRF, token passing, the tool panel, hidden tools, write confirmation, gateway 401 handling, logout, dev-mode guards, the model-fallback path, and the command planner. It needs no tenant.

## Deploy on Vercel

1. Import this repo in Vercel (**Add New > Project**). Keep Framework Preset **Other** and Root Directory `./`; `vercel.json` sets the rest.
2. Add Redis: project **Storage** tab > **Upstash for Redis** > connect. This creates `KV_REST_API_URL` and `KV_REST_API_TOKEN`. The app will not start on Vercel without it.
3. Set the environment variables (see `env.example`): `GATEWAY_URL`, `OKTA_ISSUER`, `AGENT_CLIENT_ID`, `AGENT_CLIENT_SECRET`, `AGENT_REDIRECT_URI`, `SESSION_SECRET`.
4. Register `https://<your-project>.vercel.app/callback` as a redirect URI for the agent in Okta, and use that exact value for `AGENT_REDIRECT_URI`.
5. Redeploy, then check `/health` and open `/login`.

Sign in on the production domain. Preview deployments have different URLs, so Okta rejects their callback.

## Security notes

- Tokens stay on the server; the browser only holds an HttpOnly session cookie.
- State, nonce, and PKCE are verified on login, and the session id is regenerated after login.
- All `POST` routes require a per-session CSRF token.
- Logout clears the local session only; it does not end the Okta session.
- With Redis configured, sessions and inspector traces are stored there, encrypted with a key derived from `SESSION_SECRET`, and expire after an hour. Without it they stay in memory, for local use.
