# Droid Office guide

Droid Office is a workspace for a team of Droid workers, and it is yours alone. Hire a worker with a task, watch its conversation or its live terminal in a pane, and type to it whenever you like. Issues, pull requests, pipelines and a shared Whiteboard open beside your workers. There are no passwords or accounts: your browser on the office's own machine opens straight in, and another browser on your network joins using the link or QR code the office prints when it starts (see [Install & run](getting-started.md#install--run)).

Every project is **a floor of the building**. Pick one of the git projects you already have on the office's machine, and the office opens a floor for it. It works in your checkout right where it is. Every worker, terminal and board on a floor works in that project's checkout.

Install the [Mac app release](getting-started.md#the-mac-app) for production use. Developers can [clone and run the source](development.md).

## Chapters

- **[Getting started](getting-started.md)**: Requirements, installation, running the Mac app or a developer checkout, and network access.
- **[Features](features.md)**: The complete tour of what's inside—floors, workers, boards, shells, terminals, the Whiteboard, and more.
- **[Keyboard shortcuts](controls.md)**: Quick reference for the workspace, Thread, terminals and the Whiteboard.
- **[Droid Office for Android](android.md)**: Companion phone app for viewing terminals, prompting workers, and checking the Whiteboard.
- **[Models and prompts](models-and-prompts.md)**: Choosing models, Droid CLI configuration, and customizing prompts.
- **[Deployment](deployment.md)**: Hosting developer checkouts remotely with one command on AWS EC2 or on a VPS.
- **[How it works](how-it-works.md)**: Subsystem architecture, status hooks, worktrees, PTYs, and state files.
- **[External workers over Tailscale](remote-workers.md)**: Letting an outside bot join the office as a worker, and the [remote MCP reference](remote-mcp.md) its author needs: endpoint, keys, response formats and every tool.
- **[Security notes](security.md)**: Authentication model, LAN tokens, device tokens, and proxy considerations.
- **[Development](development.md)**: Developing from source, source hot reload, and releases.

## License

[MIT](../../LICENSE)
