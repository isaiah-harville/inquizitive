# Using Inquizitive from an AI assistant (MCP)

An Inquizitive server has a [Model Context Protocol](https://modelcontextprotocol.io)
endpoint. Point an AI assistant such as Claude Code or Claude Desktop at it and it can
make study sets, add and edit cards, and search your library, as you.

The endpoint is on self-hosted servers only. The desktop app on its own has no MCP
endpoint; sync it with a server and use the server's.

## Connect an assistant

1. On the server, sign in and open **Settings → Devices and AI assistants**. Name the
   token (for example `Claude`) and choose **Create token**. Copy it; it's shown only once.
2. Add the server to your assistant. The address is your server's address followed by
   `/api/mcp/`, and the token goes in an `Authorization: Bearer` header.

Claude Code:

```bash
claude mcp add --transport http inquizitive https://study.example.edu/api/mcp/ --header "Authorization: Bearer iqz_..."
```

Other clients take the same two values. In a JSON config file it usually looks like this:

```json
{
  "mcpServers": {
    "inquizitive": {
      "type": "http",
      "url": "https://study.example.edu/api/mcp/",
      "headers": { "Authorization": "Bearer iqz_..." }
    }
  }
}
```

Each person uses their own token, so the assistant sees and changes only what that
person can in the web app. Revoke the token under **Settings → Devices and AI
assistants** to cut it off.

## Tools

| Tool | What it does |
|---|---|
| `whoami` | The account the token belongs to |
| `list_sets` | Your sets, sets shared with you, or sets you studied; filter by folder or tag |
| `get_set` | A set and its cards |
| `search` | Search sets and cards |
| `create_set` | Make a set, optionally with its cards |
| `update_set` | Change a set's title, description, folder, visibility or tags |
| `add_cards` | Add cards to the end of a set |
| `update_card` | Change a card's front, back, explanation or accepted answers |
| `delete_cards` | Delete cards |
| `trash_set` | Move a set to Trash (restore it from Trash in the app) |
| `list_folders` | Your folders |
| `create_folder` | Make a folder |

Card text supports Markdown, LaTeX and code, the same as the editor. The assistant
can't empty the Trash, record study progress, or use admin functions.

## For administrators

The endpoint is `/api/mcp/`. It speaks stateless Streamable HTTP, for clients on
the 2025 protocol revisions and on 2026-07-28. It accepts only bearer tokens from
`api_tokens`, the same tokens desktop sync uses, and doesn't offer OAuth sign-in, so
set the token as a fixed header in the client. Every tool goes through the same
authorization as the web app. Serve it over HTTPS: the token is a password.
The design is described in [ADR 0007](adr/0007-mcp-endpoint.md).
