# 0007. MCP endpoint for AI assistants

- Status: Accepted
- Date: 2026-12-06

## Context

People want AI assistants to build and edit study sets for them: turn lecture notes into a set, add cards, fix typos across a set. The JSON-RPC route `/api/rpc` can already do all of this, but an assistant needs a tool list with descriptions and argument schemas to use it well. The Model Context Protocol (MCP) is the standard way assistants discover and call such tools.

## Decision

The self-hosted server serves an MCP endpoint at `/api/mcp/` (`app/api/mcp/route.server.ts`).

- **Auth:** only `Authorization: Bearer` with a device token from `api_tokens` (ADR 0006). Each token belongs to one user, so each user gets their own view of the server. Cookie sessions are not accepted: MCP clients aren't browsers, and refusing ambient credentials means cross-site requests can't use the endpoint.
- **Tools:** a fixed table in `server/mcp.ts`. Each tool calls `createCoreApi` for the signed-in user, so authorization stays in one place (invariant 4). Tool input schemas reuse the zod pieces in `server/rpc.ts`.
- **Scope:** reading, searching and editing sets, cards and folders, plus moving a set to Trash. No purging, no emptying Trash, no study progress and no admin methods. Those are irreversible or would corrupt spaced-repetition schedules if an assistant got them wrong.
- **Transport:** stateless Streamable HTTP from `@modelcontextprotocol/server` (the v2 SDK). It depends only on zod, unlike the v1 `@modelcontextprotocol/sdk`, which brings Express and Hono.

## Alternatives considered

- **A local stdio server (`bunx inquizitive-mcp`) that calls `/api/rpc`:** works with every client, but each person installs and updates a program, and it would also need the token. An HTTP endpoint needs only a URL and the token.
- **Expose every RPC method as a tool:** dozens of tools, most of them study-session internals an assistant shouldn't call. A short, described list is easier for an assistant to use correctly.
- **OAuth sign-in for MCP clients:** nicer to set up, but a lot of machinery (authorization server metadata, client registration) next to OIDC and proxy auth. Device tokens already exist and can be revoked.
- **An MCP endpoint in the desktop app:** would need a local HTTP listener in the Tauri shell, which grows `src-tauri/` beyond SQL and media. Desktop users can sync to a server instead.

## Consequences

- A device token now unlocks both sync and the MCP tools. Both already had full access to the user's library.
- Settings → Desktop sync is renamed **Devices and AI assistants**, and the device list shows "last used" instead of "last synced".
- Adding a tool means adding a row to the table in `server/mcp.ts` and a case to `tests/integration/mcp.test.ts`.
