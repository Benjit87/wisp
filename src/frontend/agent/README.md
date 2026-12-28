# Wisp chat

Run `npm run build` and `npm run dev`, then visit `/chat`. For the static frontend with a Node backend use `npm run build:static` and `npm run start:static`. The agent requires a backend even when the frontend is served from static assets.

Enter the public HTTPS base URL for an OpenAI-compatible provider, including its API version if applicable. A bare origin defaults to /v1. The provider must support non-streaming chat completions and function tools. Model discovery uses the same base URL. Usage, context limits and per-token USD pricing depend on provider metadata.

The browser stores the provider settings and key in localStorage. Any same-origin Home script can read them. Keep the workspace trusted. Wisp forwards the key per request and sends conversation context, documentation and requested source to the configured provider. A new provider receives the existing conversation on the next turn. Reload to start fresh.

For Cloudflare Workers, build with WISP_SOURCE_PROVIDER=indexeddb and serve dist/static with HTML handling enabled. In the local Wrangler configuration add /__agent and /__agent/models to assets.run_worker_first alongside /__compile-page and /__health. Include global_fetch_strictly_public alongside nodejs_compat in compatibility_flags. Do not bind private networking to the provider fetch path.
