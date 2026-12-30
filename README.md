# Wisp

Wisp runs a React Home page, a browser editor and a [coding agent](src/frontend/agent/README.md).

## Self-hosted Wisp

Use Node.js 24. Install dependencies and build with `npm ci` and `npm run build`.
Run `npm start` and open [Wisp](http://localhost:3000/). On an empty database, enter the single-use token printed in the server terminal, choose a username and a password of at least 12 characters, then sign in. Restarting replaces an unused token.

The first account is a superuser. Use **Workspace → Manage accounts** to create regular users or generate single-use invitation links valid for 24 hours. Superusers still need explicit access to other people's workspaces.

For local development, set `WISP_DEV_USERNAME` and `WISP_DEV_PASSWORD` together in `.env` and run `npm run dev`. This seeds an empty database once. Existing credentials stay unchanged. Set `WISP_DEV_AUTO_LOGIN=true` to sign in automatically on a local visit to `/`. Leave it unset or false to test manual login. Use a separate development database and keep the development server private. Remove all three settings before using `npm start`.

Existing databases retain their accounts as regular users. To grant or recover superuser access, run `npm run user:promote -- alice` with an existing username. To reset a password, use the zsh commands below. Replace `user:reset` with `user:add` to create an account from the shell. Promotion and password resets sign the affected user out.

```zsh
read -rs 'password?Password: '
WISP_PASSWORD="$password" npm run user:reset -- alice
unset password
```

[Sign in](http://localhost:3000/login) to open your personal workspace. The **Workspace** menu on Home creates and switches workspaces, grants existing accounts read or write access, removes access, and signs out. Selection applies across tabs in that browser session. Save work before switching. Sessions expire after 24 hours.

Wisp uses a single Node process and SQLite (`WISP_DB`, default `wisp.sqlite`). Keep the database outside public assets. Use an HTTPS reverse proxy with `WISP_PUBLIC_ORIGIN` set to the public origin and disable proxy buffering for `/__events`. Only share workspaces with trusted collaborators. Editable page code runs in the signed-in browser on the application origin and can make requests as the viewer.

Use `npm run dev` for development. Rebuild after changing browser entry points or the library registry.
`WISP_SOURCE_PROVIDER=filesystem npm run dev` explicitly enables unauthenticated checkout editing for local development.

## Sandbox demo

Run `npm run dev:sandbox` or run `npm run build:sandbox` followed by `npm run start:sandbox`.
The demo uses IndexedDB and a separate build in `dist/sandbox/static/`. A legacy `WISP_SOURCE_PROVIDER=indexeddb` setting no longer selects the demo. Existing browser workspaces stay local.
The starter page can load without the compiler. Previewing new edits needs the compilation endpoint.
The Home overlay and [Chat](http://localhost:3000/chat) are always available. Choose **Connect model** to supply your own OpenAI-compatible endpoint, API key and model. The demo never pays for provider requests. If the backend is unavailable, retry from chat without resetting the workspace. Use a separate origin for the demo.

## Where to edit

| Area | Start here |
| --- | --- |
| Home page content | [src/pages/home/index.tsx](src/pages/home/index.tsx) |
| Browser shell and routing | [src/frontend/main.tsx](src/frontend/main.tsx) and [router.tsx](src/frontend/router/router.tsx) |
| Source editing and browser tool execution | [src/frontend/editor/](src/frontend/editor/) |
| Hot reload and module loading | [src/frontend/runtime/](src/frontend/runtime/) |
| Demo storage and service worker | [src/sandbox/](src/sandbox/) |
| Chat UI and session state | [src/frontend/agent/](src/frontend/agent/) |
| Local HTTP and WebSocket server | [src/backend/server.ts](src/backend/server.ts) |
| Cloudflare Worker | [src/sandbox/worker.ts](src/sandbox/worker.ts) |
| HTTP endpoints | [src/backend/api/](src/backend/api/) |
| AI provider calls | [src/backend/agent/](src/backend/agent/) |
| Page compilation and source providers | [src/backend/compiler/](src/backend/compiler/) and [storage/](src/backend/storage/) |
| Contracts and logic used on both sides | [src/shared/](src/shared/) |

For example, to add an editor tool, define its schema in [tool-definitions.ts](src/shared/agent/tool-definitions.ts)
and bind its browser action in [editor-tools.ts](src/frontend/editor/editor-tools.ts).
The backend uses the schema to describe the tool to the AI provider.

## Verification

- `npm run build` builds the default browser bundles and assets. Run this before checking a fresh checkout because the backend imports the generated library manifest.
- `npm run check` checks TypeScript and the [source boundaries](spec/architecture/structure.human).
- `npm test` runs the compiler, agent and hosted tests in [tests/](tests/). After building the demo, use `TEST_SANDBOX=1 npm test` to exercise its server too.
