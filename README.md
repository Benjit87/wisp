# Wisp

Wisp runs a React Home page, a browser editor and a [coding agent](src/frontend/agent/README.md).

## Run locally

Use Node.js 24 and run `npm ci`, `npm run build`, then `npm run dev`.
Open [Home](http://localhost:3000/), [Editor](http://localhost:3000/editor) or [Chat](http://localhost:3000/chat).
Rebuild after changing browser entry points or the library registry.

## Where to edit

| Area | Start here |
| --- | --- |
| Home page content | [src/pages/home/index.tsx](src/pages/home/index.tsx) |
| Browser shell and routing | [src/frontend/main.tsx](src/frontend/main.tsx) and [router.tsx](src/frontend/router.tsx) |
| Source editing and browser tool execution | [src/frontend/editor/](src/frontend/editor/) |
| Browser storage, hot reload and module loading | [src/frontend/runtime/](src/frontend/runtime/) |
| Chat UI and session state | [src/frontend/agent/](src/frontend/agent/) |
| Local HTTP and WebSocket server | [src/backend/server.ts](src/backend/server.ts) |
| Cloudflare Worker | [src/backend/worker.ts](src/backend/worker.ts) |
| HTTP endpoints | [src/backend/api/](src/backend/api/) |
| AI provider calls | [src/backend/agent/](src/backend/agent/) |
| Page compilation and source providers | [src/backend/compiler/](src/backend/compiler/) and [storage/](src/backend/storage/) |
| Contracts and logic used on both sides | [src/shared/](src/shared/) |

For example, to add an editor tool, define its schema in [tool-definitions.ts](src/shared/agent/tool-definitions.ts)
and bind its browser action in [editor-tools.ts](src/frontend/editor/editor-tools.ts).
The backend uses the schema to describe the tool to the AI provider.

## Verification

- `npm run build:static` builds the browser bundles and static site. Run this before checking a fresh checkout because the backend imports the generated library manifest.
- `npm run check` checks TypeScript and the [source boundaries](spec/core/architecture.human).
- `npm test` runs the compiler and agent tests in [tests/](tests/).
