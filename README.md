# Wisp

Wisp runs a React Home page, a browser editor and a [coding agent](src/frontend/agent/README.md).

## Self-hosted Wisp

Use Node.js 24. Install dependencies and build with `npm ci` and `npm run build`.
Before the first `npm start` or `npm run dev`, run `npm run db:init` with the same `WISP_DB` setting as the server. It creates the database and any missing tables, preserving existing data. Repeat this step if startup reports missing tables.

Run `npm start` and open [Wisp](http://localhost:3000/). On an empty database, enter the single-use token printed in the server terminal, choose a username and a password of at least 12 characters, then sign in. Restarting replaces an unused token.

The first account is a superuser. Use **Backoffice → Admin** to create regular users. Superusers still need explicit access to other people's workspaces.

For local development, set `WISP_DEV_USERNAME` and `WISP_DEV_PASSWORD` together in `.env` and run `npm run dev`. This seeds an empty database once. Existing credentials stay unchanged. Set `WISP_DEV_AUTO_LOGIN=true` to sign in automatically on a local visit to `/`. Leave it unset or false to test manual login. Use a separate development database and keep the development server private. Remove all three settings before using `npm start`.

Existing databases retain their accounts as regular users. To grant or recover superuser access, run `npm run user:promote -- alice` with an existing username. To reset a password, use the zsh commands below. Replace `user:reset` with `user:add` to create an account from the shell. Promotion and password resets sign the affected user out.

```zsh
read -rs 'password?Password: '
WISP_PASSWORD="$password" npm run user:reset -- alice
unset password
```

Manual and automatic sign-in open [Backoffice](http://localhost:3000/backoffice). Choose **Open Home** to visit `/`. Hover over or tap the bottom-center Wisp logo to open Backoffice or Editor in another tab, or toggle floating Chat. Backoffice cards open in the same tab. Workspace creation, switching and sharing remain available through the backend only. Sessions expire after 24 hours.

### Appearance and editable page themes

Open **Backoffice → Design System**. The Wisp tab selects Light, Dark or System for application controls in this browser. Sandbox controls always follow the system. The Pages tab lists deployed libraries and shows Home tokens with their source and a live preview.

Create `design/theme.ts` in the Editor for workspace defaults or `home/theme.ts` for Home overrides. Both accept literal default exports only.

```ts
export default {
  mode: 'system',
  colors: { primary: '#177353' },
  radius: { medium: 12 },
} satisfies PageTheme;
```

The runtime merges individual values over the core defaults, then applies them to Ant Design. Use `usePageTheme()` from `@core` inside React components or CSS variables like `var(--wisp-page-colors-primary)`. Dimensions are numeric pixels, durations are milliseconds and colors are hex. Remove a value to inherit it again. Theme files are data and cannot be imported as modules. Changes hot reload without rebuilding the core. Adding libraries still requires installation, registration in `src/shared/library.ts` and a new build.

### Hosting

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
