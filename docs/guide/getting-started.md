# Getting started

## Requirements

For the production Mac app:

- **macOS 14 (Sonoma) or later, on a Mac with any Apple M-series chip** (M1 and later; no Intel Macs). The app is arm64-only. It checks the macOS version and Apple silicon at launch and quits with a message on anything else (see [The Mac app](#the-mac-app)). The app includes its own Node.js runtime; no separate Node.js install is needed.
- The **[Droid CLI](https://docs.factory.ai/cli/getting-started/quickstart)** (`droid`), Factory's coding agent, signed in to a Factory account as the user that runs the office. Every worker is a Droid session. You don't need it beforehand: when it's missing or signed out, the office opens [the welcome](#the-welcome), which installs it and runs its sign-in, where you sign in to Factory or create an account.
- **Optional: a Claude or ChatGPT subscription.** On a Mac, workers can run on the Claude or ChatGPT plan you already pay for (and a few others) through [DroidProxy](https://github.com/nikships/droidproxy), a small menu-bar app the office installs and drives for you (see [Subscriptions](models-and-prompts.md#subscriptions)).
- **git**, plus the **GitHub CLI** (`gh`) logged in (`gh auth login`) for GitHub projects' issue and PR boards, and the **GitLab CLI** (`glab`) logged in (`glab auth login`) for GitLab projects. A GitLab floor's PR board shows its merge requests, and its workers open merge requests with `glab`. Self-managed GitLab instances work once `glab auth login --hostname <host>` has signed in to them.
- **Chromium**, for the Whiteboard's renderer: about 100 MB to download and 200 MB on disk, downloaded for you (see [Chromium for the Whiteboard](#chromium-for-the-whiteboard)). The office runs without it.
- `curl` is optional. The status hooks use it when it's there and fall back to Node when it isn't.

Developer checkouts also need **Node.js 20+** and npm. On macOS, `npm run build` also compiles the small native window module (`native/occlusion`, with node-gyp) and Droid Quick Send, which need Xcode or its command line tools; elsewhere that step is skipped. The source can run on macOS, Linux and Windows, but those checkouts are not supported production installations.

## Install & run

**The Mac app release is the only supported production install.** Download `Droid-Office-<version>-arm64.dmg` from the [latest release](https://github.com/nikships/droid-office/releases/latest), open it, and drag **Droid Office** into Applications. Launch the app to start your office. It keeps itself up to date; see [The Mac app](#the-mac-app) for first launch, logs and updates.

Command-line installers and standalone server release tarballs are no longer provided or supported. Developers can clone the repository and run or modify it themselves; see [Development](development.md).

### Running a developer checkout

To run the built source without Vite:

```bash
git clone https://github.com/nikships/droid-office.git
cd droid-office
npm ci              # builds the client, server and desktop app
npm run start       # runs the built office from this checkout
```

The command examples below use `droid-office` as shorthand for `node bin/droid-office.js` from the checkout. They are developer tools, not a production installation method.

The first time the checkout starts in a terminal, it walks you through setting up before it opens:

1. **Which folder your projects are in.** It suggests a code folder you already have (`~/Workspace`, `~/code`, `~/repos`…), else your home folder. The office looks for git projects in it and its subfolders, and never clones or copies anything.
2. **Your first project.** It lists the git projects it found, most recently active first. Pick one by number, type its full path, or type a word to search. It becomes the first floor, and you can add more the same way.

Press Enter to skip any step: **Add floor** in the office opens your first project too. Run `droid-office setup` to go through it again while the office is stopped, or `droid-office setup --projects ~/Workspace --project ~/Workspace/my-project` to do the same without questions, from a script.

It prints the URL for this machine's browser, which needs no login, and sets up private Tailscale HTTPS for other devices (see [Access](#access) below).

The office keeps its data in `~/droid-office` (`--home` or `DROID_OFFICE_HOME` to move it) and opens your existing checkouts as floors where they are. To make it look for them in another folder, like `~/Workspace`, pick the **Workspace folder** in Settings → **Office & floors**, or with **Change folder** in the **Add floor** window (or start with `--projects` or `DROID_OFFICE_PROJECTS`). The folder has to exist. Floors you already have stay where they are when it moves. The list of floors is `~/droid-office/.droid-office/floors.json`. Each floor keeps its workers and worktrees in its own checkout's `.droid-office/`.

Every setting the office reads from the environment is listed, with its default, in [`.env.example`](../../.env.example). The office doesn't load `.env` files: export the settings in the shell that starts it, or set them as `Environment=` lines in a developer checkout's systemd unit. A command-line flag wins over its environment variable.

You can also start the office in a project, `droid-office ~/code/my-project`: that project becomes a floor, and the office keeps its data in `~/code/my-project/.droid-office` as it did before there were floors. An office that already ran in a project carries on in it when you start `droid-office` there again. You can take that project off the building in **Reorder floors** like any other floor.

### Chromium for the Whiteboard

The Whiteboard draws its cards with a headless Chromium, driven by `playwright-core` and pinned to the revision that release expects. Its sandbox is always on: the office never starts it with `--no-sandbox`. Two things have to be in place, and neither stops the office from starting. If one is missing, the board says renders are unavailable and why.

- **The browser** (about 100 MB to download, 200 MB on disk) goes into one folder every install and launch shares: `~/Library/Caches/droid-office/browsers` on macOS, `$XDG_CACHE_HOME/droid-office/browsers` (default `~/.cache/droid-office/browsers`) on Linux, and `%LOCALAPPDATA%\droid-office\browsers` on Windows. `DROID_OFFICE_BROWSERS_PATH` moves it. It needs no admin rights. The Mac app downloads it in the background at launch and again after an update that pins a new revision (`~/Library/Logs/Droid Office/browser.log`). Developer checkouts can run `droid-office browser install` to download it by hand and `droid-office browser status` to check whether it's there. The office also downloads it on first use; a failed download leaves the office running and reports why renders are unavailable.
- **On Linux developer checkouts, its system libraries** need admin rights. As an admin, run `sudo node <checkout>/node_modules/playwright-core/cli.js install-deps chromium` (the error the board shows names the exact command for your checkout). `deploy/provision.sh` does this on the AWS box. Playwright has library lists for Ubuntu 22.04 and 24.04 and Debian 12 and 13, on x64 and arm64. macOS (Intel and Apple Silicon) and Windows 10 and 11 on x64 need nothing more. These source platforms are not production install targets.
- **On Ubuntu 23.10 and later**, AppArmor stops unprivileged programs from using the user namespaces Chromium's sandbox needs, and it fails with *No usable sandbox*. With admin rights, `droid-office browser apparmor-profile | sudo tee /etc/apparmor.d/droid-office-chromium` followed by `sudo apparmor_parser -r /etc/apparmor.d/droid-office-chromium` installs a profile for that browser alone. `deploy/provision.sh` installs it on the AWS box.

### The Mac app

**Send from the Dock.** Choose **Quick Send to Orchestrator…** in the **Office** menu or the Droid Office menu bar icon. To keep the shortcut, right-click the new **Droid Quick Send** icon (a white Rotor above orange dots) in the Dock and choose **Options → Keep in Dock**. Click it anytime: the Rotor flies up from the Dock and opens a message box at the top of the screen. Type a message, paste images with **⌘V**, or both. Click **×** on a thumbnail to remove it. Press **Return** or click the arrow. A green check and **Sent** appear briefly, then the box closes. **Escape** cancels a draft. Check Mission Control for the reply.

On a Mac with any Apple M-series chip running macOS 14 or later, **Droid Office.app** does all of this for you: it starts the office, opens it in its own window, and updates itself. Download `Droid-Office-<version>-arm64.dmg` from the [latest release](https://github.com/nikships/droid-office/releases/latest), open it and drag **Droid Office** into Applications. It's signed with a Developer ID and notarized by Apple, so it opens without a warning. It needs no Node.js of its own (the office runs on the app's built-in Node), but it does need `git` and, for the GitHub boards, `gh` signed in (`gh auth login`). It installs and signs in `droid` itself, in [the welcome](#the-welcome).

- **Requirements, checked at every launch.** macOS 14 or later (the build's `LSMinimumSystemVersion` is 14.0, so Finder refuses an older Mac, and the app checks again itself), and Apple silicon, so any M-series chip from M1 on (the release is arm64 only; `src/desktop/requirements.ts`). On an Intel Mac it shows a message and quits. Nothing falls back to a lesser mode. The same goes if the app's native module fails to load: an error dialog, a line in `~/Library/Logs/Droid Office/startup.log`, then quit. The updater won't offer a release to a Mac older than macOS 14 (`minimumSystemVersion: 23.0.0`, the Darwin version, in `latest-mac.yml`). `Droid Office --startup-check --user-data-dir=<folder>` runs these checks without a window and exits 0 or 1, which is how CI tests the packaged app.
- **The first launch** asks where your office lives: `~/droid-office` (what `droid-office` opens with no folder), or a folder you pick. Pick a folder an office already ran in to carry on with its floors and workers. **Office → Change Office Folder…** switches later. The app remembers the choice in `~/Library/Application Support/com.nikships.droid-office/settings.json`, which can also set `"port"` (default 4600).
- **Starting.** The app starts the office with `droid-office --home <folder>`, or `droid-office <folder>` for a checkout an office was started in as a project, on port 4600, and shows it once it answers. If an office already answers on that port (a `droid-office` in a terminal, say), the app opens that one instead of starting a second. If something else holds the port, it takes the next free one. The office and its workers get your login shell's environment, as they would from a terminal, rather than the bare one macOS gives apps: its `PATH`, and everything else your shell profile exports (`JAVA_HOME`, API keys, `LANG`…). Without a locale from anywhere, they get `LANG=en_US.UTF-8`.
- **Opened from the disk image or Downloads**, the app offers to move itself into Applications. macOS runs it from a read-only copy there, so it can't update itself, and workers' terminals stop working once the disk image is ejected.
- **The window.** The app has one resizable window. It remembers its size and position, and whether it was maximized or full screen (**Ctrl+Cmd+F** or **View → Toggle Full Screen**). Links to issues, pull requests and docs open in your browser. If the page crashes it is reloaded, and a second crash within a minute asks whether to reload or quit. The page is not trusted: it runs with `sandbox: true` and `contextIsolation: true`, and nothing of Electron or the native module is exposed to it.
- **The menu bar icon.** While the app runs, the Droid Office glyph sits in the menu bar: orange while the office is running, dimmed while it is stopped or starting. **Cmd+Q** (**Droid Office → Close to Menu Bar**) and the close button close the window. **Cmd+W** closes the focused pane and shrinks the layout, leaving one empty pane when the last closes. Workers keep running. **Cmd+Shift+W** opens the focused worker’s send-home confirmation. **Window → Close Window** closes the app window without a keyboard shortcut. The Dock icon hides once no window remains: the office keeps running, workers keep working, and paired phones and browsers stay connected. The first Cmd+Q says so once. The icon's menu says how many workers are working or need input and how many phones and browsers are connected, and has a **Notify When Workers Wait on You** toggle: while the window is closed or unfocused, a worker that starts to wait gets a macOS notification that opens it. The icon shows the count of waiting workers beside it, and the Dock icon badges it. The menu also has **Open Droid Office** (with the window already open it focuses it), **Quick Send to Orchestrator…**, **Restart Office** (**Start Office** once it has stopped), **Check for Updates…**, **Quit Droid Office** and **Quit and Stop Workers…**.
- **Quitting** (**Quit Droid Office** in the icon's menu, **Droid Office → Quit Droid Office** or Option+Cmd+Q in the window, the Dock's **Quit**, logging out, shutting down or installing an update) works like restarting the office: workers keep running in their terminal host, and opening the app again within 30 minutes picks them back up. **Quit and Stop Workers…** asks first, then ends the workers' terminals with the office. When the app opens and finds an office it started earlier still running on its port (left behind by a crash, for example), it restarts that office, so new workers start on the installed version while running workers carry on. An office the app didn't start (such as a checkout run by hand) keeps running when the app quits. The office's output goes to `~/Library/Logs/Droid Office/office.log` (**Office → Show Office Log**). Once the window is up, the app writes what Electron says it draws with (`app.getGPUInfo('complete')` and `app.getGPUFeatureStatus()`: the GPU, ANGLE's backend such as Metal, Skia's backend, and each GPU feature's status) to `gpu.log` beside it; **Office → Show GPU Report** writes it again and shows it.
- **Running a second copy.** `--user-data-dir=<folder>` runs the app with its own `userData` and logs in that folder, apart from the installed app. A run like that shows only an office that is already running on the `port` in `<folder>/settings.json` (never 4600): it starts no office, asks nothing about moving into Applications and does not check for updates. Use it to run a packaged app beside the installed one against a clone of the office. Without the switch nothing changes.
- **Updates.** Every release on `main` comes with the app (see [Releases](development.md#releases)). The app checks for a newer one at launch and every 30 minutes. When there is one, a single **Software Update** sheet opens on the office window: **Install and Restart** downloads it with a progress bar right there (**Cancel** or Esc stops the download), then the app restarts into it. Restarting keeps your workers running. **Later** closes the sheet without downloading anything, and the background checks don't offer that version again until the next launch. **Droid Office → Check for Updates…** checks now and opens the same sheet, which says so when you're up to date or the check failed (with **Try Again**). It reads the public releases of `nikships/droid-office`, so it needs no GitHub login. What it did is in `~/Library/Logs/Droid Office/updates.log`.

### The welcome

An office whose Droid isn't installed or signed in opens the welcome by itself, in the Mac app and in a browser alike. To open it again, go to Settings → **Connections** → **Droid** → **Set up Droid…**. It has four steps down its side, each ticked once done, and every step also ticks when you finish it somewhere else (in another tab, in a terminal, or in DroidProxy's own window):

1. **Droid.** **Install** downloads the newest Droid from `downloads.factory.ai`, checks its SHA-256 and, on macOS, that it is signed by Factory, and puts it in `~/.local/bin/droid`, where Factory's own installer puts it. Where the office can't install it (Windows, another `--agent` command), the step shows the command to run instead and **Check again**.
2. **Factory account.** **Sign in** runs Droid's own sign-in and shows its code. **Open sign-in page** opens Factory's page with the code filled in, where you sign in or create an account. The step reads *Signed in as …* when Droid has the account.
3. **Subscriptions** (Macs only). **Connect** Claude or ChatGPT, or another provider under **More**. The office installs DroidProxy if it has to, starts it in the background, and opens the provider's sign-in in your browser (or shows a device code). Once an account is connected, its models go into Droid and the step shows how much of each usage window is left. **Skip** leaves workers on Factory's own models; Settings → **Connections** connects one later.
4. **Ready.** Pick the model new workers start on (the best one that can run is already picked) and **Start**. It becomes the office's Default worker (Settings → **Models**).

You can close it at any point: steps that are done stay ticked when you open it again. Settings → **Connections** → **Droid** also shows the version, updates it, and signs it in again.

### Open the running office in a browser app window

In Chrome or Edge, open an already-running office and choose **Install** in the address bar, or **⋮ → Cast, save and share → Install page as app**. This only creates a browser window shortcut, not a Droid Office installation. The Mac app (or a developer checkout) still needs to be running. The shortcut has no offline mode and needs HTTPS with a certificate your browser trusts, or `localhost` (including an SSH tunnel).

### Access

There are no office passwords, accounts, sessions or login pages. Localhost HTTP serves the Mac app and local browsers. It never listens on a network interface, including with old `--host` flags. Every remote device, including Android, connects through **Tailscale HTTPS only**, even on the same Wi-Fi.

Sign the host and other devices in to Tailscale. The office uses **Tailscale Serve**, never public Funnel, to create a trusted HTTPS address automatically (Funnel is used only for [share links](#share-links-for-people-outside-your-tailnet), while you have external sharing on). If HTTPS needs administrator approval, **Settings → Phone & web → Web companion** shows the Tailscale approval link. Copy the HTTPS pairing link for a browser, or scan **Pair a phone** for Android. Pair again if you previously used an HTTP or LAN address. Chrome can install the HTTPS companion as **Droid Office Companion**.

Each start mints a random pairing token (historically called the LAN token), kept in memory and never written to disk. Initial remote pairing needs it as `?t=<token>`; local requests need no token. Paired browsers and phones keep a device token instead. The terminal prints the HTTPS companion link and Android pairing QR code once HTTPS is ready. No Tailscale means local-only operation, not an HTTP fallback. Turn off **Tailscale HTTPS** in the Web companion window, or start with `DROID_OFFICE_TAILNET_HTTPS=off`, to disable remote access. Remote MCP has its own independent setting.

A paired phone (see [Droid Office for Android](android.md)) carries a **device token** instead. It opens the office the way the LAN token does, for every page, API and the WebSocket, but it keeps working across restarts until you forget the phone. The phone sends it as `Authorization: Bearer <token>` (or `?d=<token>`). The office keeps only its SHA-256, in its own `.droid-office/devices.json`. A device token that was forgotten is refused everywhere, even on loopback, so the phone knows to pair again.

#### Share links for people outside your tailnet

To invite someone from the web companion on the office computer, open **Floor chat → Invites**. Turn on sharing, enter their name, choose **Create share link**, and copy the link to send them. The default lets them view and chat on this floor for 24 hours. Choose **Link access** to change it, **Invite another person** for a separate link, or **Manage office links** to revoke access.

**Settings → Sharing & chat → Share links** makes a secret link that opens the web companion for someone who is not on your tailnet, with one of five presets: view the whole office, one floor or one worker, work on one floor, or work across the whole office (Mission Control included). Settings, pairing and sharing itself always stay yours. Guests see each worker's Thread, never its raw terminal, and never see shell workers. A link can expire after 1 hour, 24 hours or 7 days, or last until you revoke it. Its URL is shown once, when you create it. The Share list shows how many people have each link open, and an audit log of every change guests make.

External sharing is off until you turn it on. While it is on, the office publishes a separate guest-only address through **Tailscale Funnel** (public internet), which needs Funnel enabled for this machine in the tailnet policy; the Share list shows the admin link when it is not. Turning sharing off disconnects every guest at once and removes the public address; if Tailscale is not answering, the Share window says so and the office keeps trying until the address is gone. Your own tailnet access is unaffected either way. A paired phone or browser can see the links, revoke them and turn sharing off, but only the office on its own computer can create links or turn sharing on. Start the office with `DROID_OFFICE_GUEST_SHARING=off` to lock sharing off entirely. See [guest-sharing.md](../guest-sharing.md) for the details.

```
droid-office [dir] [options]

      --home <dir>        Where the office keeps its data without a [dir] (default ~/droid-office)
      --projects <dir>    Where the office looks for existing git checkouts to add as floors (default a
                          code folder in your home folder, else the home folder; also settable from Settings → Office & floors)
  -p, --port <n>          Port (default 4600, env PORT)
  -H, --host <addr>       Legacy option; the local listener always binds 127.0.0.1
      --agent <cmd>       The Droid command (default "droid", env DROID_OFFICE_AGENT)
      --agent-args <str>  Extra args for Droid, e.g. "--disable-builtin-skills"
      --tls-cert <file>   Serve HTTPS with this cert…
      --tls-key <file>    …and key
      --self-signed       Serve HTTPS with a generated self-signed cert
      --trust-proxy       Trust X-Forwarded-* on the local listener
      --max-workers <n>   Run at most n workers at once, across every floor (env DROID_OFFICE_MAX_WORKERS)
      --tailscale-bin <file>  Run only this tailscale executable, never an installed one; for testing
                          with a stub (env DROID_OFFICE_TAILSCALE_BIN)

droid-office setup [--projects <dir>] [--project <dir>]... [--home <dir>]

  The first-start walkthrough again: the workspace folder, and which of the
  git checkouts in it are floors. With --projects / --project it asks nothing.
  Run it while the office is stopped.

droid-office prune [dir] [-n|--dry-run] [-f|--force]

  Removes leftover worker worktrees under .droid-office/worktrees/ and their
  office/* branches, in one floor's checkout (dir). Anything with uncommitted changes or unpushed commits is
  kept unless --force is given. Only workers recorded by the office are protected; outside processes are not
  checked. A worker across several projects has worktrees of them in its
  own floor's workspace: prune each project to clear those out.
```
