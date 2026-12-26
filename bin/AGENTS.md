# bin

- `droid-office.js` is the `package.json` `bin` entry for source checkouts and the Mac app (`asar: false`, Electron Node). It loads `dist/server/server/cli.js` from disk.
- Worker-facing Office MCP tools live in `src/server/office-mcp/` (see [docs/office-mcp.md](../docs/office-mcp.md)).
