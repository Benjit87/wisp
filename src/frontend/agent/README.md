# Wisp chat

Run `npm run build` and `npm run dev`, then visit `/chat`. Sign in with a local account. The anonymous demo (`npm run dev:sandbox`) always includes the Home overlay and `/chat`. Both use the visitor’s provider connection and keep separate conversations. The agent requires a backend even when the frontend is served from static assets.

Enter the public HTTPS base URL for an OpenAI-compatible provider, including its API version if applicable. A bare origin defaults to /v1. The provider must support non-streaming chat completions and function tools. Model discovery uses the same base URL. Usage, context limits and per-token USD pricing depend on provider metadata.

Enter the key and select **Connect**. Select or enter a model, then save the connection. Only the endpoint and model are saved in localStorage. Opening chat removes old saved keys without uploading them. Reconnect once if prompted.

The browser sends an encrypted HttpOnly session cookie to the agent routes. It expires after at most 24 hours. One provider connection is shared across tabs. Disconnect clears the browser cookie but cannot revoke a copied cookie. Rotate the key at the provider if compromised. Home scripts can still initiate authenticated requests. Keep the workspace trusted. A new provider receives the existing conversation on the next turn. Reload to start fresh.

For Node behind an HTTPS reverse proxy set `WISP_PUBLIC_ORIGIN` to the public origin, such as `https://wisp.example`. Only loopback development allows HTTP. Preserve the browser Origin header and forward the cookie and Set-Cookie headers.

For Cloudflare Workers, build with `npm run build:sandbox` and serve dist/sandbox/static with HTML handling enabled. In the local Wrangler configuration include /__agent, /__agent/credentials and /__agent/models to assets.run_worker_first alongside /__compile-page and /__health. Include global_fetch_strictly_public alongside nodejs_compat in compatibility_flags. Do not bind private networking to the provider fetch path.

## Stateless agent

The backend selects tools, builds context, summarizes history, tracks usage and requests compilation checks and repairs. The browser executes validated actions and returns their results with the signed state. It retains the last completed turn in memory for recovery. Stopping a run leaves saved edits in place.

Set `WISP_AGENT_SECRET` to the same random server-only secret on every instance serving a deployment. Use a Worker secret binding on Cloudflare and an environment variable on Node. Workers require the binding for chat. A single Node process defaults to a random key that changes on restart. Separate signing and credential encryption keys are derived from this secret. Reload and reconnect after a key change.

Signing detects modification. State contains readable conversation and workspace data, so keep it out of logs. Stateless verification cannot detect replay of a previously valid state.
