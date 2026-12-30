# Connecting a ChatGPT dot

A [ChatGPT dot](https://learn.chatgpt.com/docs/dots) can hire Droid workers in your office, follow them, answer their questions and bring you the results. It works through your own computer: the dot runs the office's command-line client there. Nothing is exposed to the internet, and there is no tunnel, plugin or MCP server to install in ChatGPT.

## Set it up

You need the ChatGPT desktop app on the computer that runs Droid Office, signed in to the account that has your dot.

1. In the ChatGPT app, open your dot's profile. Under **Computers**, select **Allow** for this computer. See [ChatGPT's instructions](https://learn.chatgpt.com/docs/dots/computers-and-apps#connect-your-computers).
2. In the office, open ⚙️ Settings → **Connections** → **ChatGPT Dots**. Type a name and press **Create prompt**. The dot joins [Mission Control](../mission-control.md) as a bot with that name.
3. Press **Copy prompt** and paste it into your dot's chat.

The dot checks that it can run commands on your computer, calls `office_whoami`, and continues only if the office answers with that bot's name and id. It then reads the [coordinator guide](remote-mcp.md#coordinators-on-the-office-mac), tells you which projects are open and offers to check in on a schedule. It hires nobody until you give it a task.

**Your dots** lists every bot that polls this office, including ones you added in Tailscale MCP. Open one to copy its prompt again. Give each dot its own name, so each has its own team and inbox.

## What the prompt contains

The prompt is written for this office and this bot: your computer's name, the path of the app, the office's folder and the bot's id. It has no key. The command reads the bot's key from the office's private files on your computer, and the prompt tells the dot never to open or print them.

## Is it connected?

Each dot shows **Waiting for its first call** until it reaches the office, then the time of its last call, to the minute. The office sees only calls. It cannot see whether a schedule is saved in ChatGPT, so check that under **Scheduled** in ChatGPT.

## Limits

- **The office cannot wake a dot.** Reports and questions wait in the bot's inbox until the dot checks in, on a schedule or because you ask it to.
- **Your computer must be available.** It has to be awake and online, with the ChatGPT app and Droid Office open. A check that finds it offline does nothing, and the news stays in the inbox.
- **ChatGPT decides how often a schedule may run**, and may ask you to approve commands.
- **A dot has a bot's full access.** It can hire workers that run commands on your computer and direct the ones already there. Permission prompts still need you.

## When it doesn't connect

| What you see | What to do |
| --- | --- |
| The dot can't run commands on your computer | Open the ChatGPT app on it and allow the computer in the dot's profile. |
| `did not answer`, or `No running office` | Open Droid Office. If you moved the app or its folder, copy the prompt again. |
| `External workers are off` | Turn on **Tailscale MCP**. The ChatGPT Dots page has a **Turn on** button. |
| `enable Office MCP` | Turn on **Office MCP** in Settings → Subagents & visits. |
| `No bot is called …` | The bot was removed. Create a new prompt. |
| A different name or id | The dot has another bot's prompt. Copy the right one. |

## Change its key or remove it

**Change key or remove…** opens Settings → Devices & sharing → Phone & web → **Tailscale MCP**, where every bot is managed. **New key** needs no new prompt, because the command always reads the current key. **Remove** cuts the dot off at once and leaves its workers running on their own. Then delete the dot's scheduled task in ChatGPT, and select **Revoke access** in its profile if it no longer needs your computer.
