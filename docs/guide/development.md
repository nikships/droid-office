# Development

Developers can clone, run and modify the source on their own machines. Source checkouts and custom deployments are not supported production installs; the production distribution is the [Mac app release](getting-started.md#the-mac-app).

```bash
git clone https://github.com/nikships/droid-office.git
cd droid-office
npm ci               # also builds, and installs the pre-commit hook
npm run dev          # Vite on :5173, server on :4600
npm run build        # Vite dashboard, shared server, Rust helpers and Mac app
npm run lint         # Oxlint + Biome policy and formatting checks, fails on any warning
npm run format       # Biome: rewrite the files in the house format
npm run typecheck    # npm-locked Bun: server, client and website
npm test             # shared engine and browser tests
npm run test:desktop # Rust tests, including a built server and dashboard smoke test
npm run test:coverage  # parallel Node test suite with coverage floors (runs in CI; needs Node 22.8+)
node bin/droid-office.js /path/to/project
npm run desktop      # builds, then runs the Mac app from the checkout (it doesn't update itself)
npm run package:mac  # Developer ID signed Mac app, DMG and update ZIP
```

Install stable Rust via rustup. The server loads the native office engine on startup. Run `npm run build:desktop` after editing `src/desktop/engine`, `src/desktop/bindings` or `src/shared/guest-rules.json`, then restart the office. On an Apple silicon Mac use Xcode Command Line Tools and the self-contained arm64 distribution of Node.js. Run `npm run package:mac -- --check` for an ad hoc signed test app at `release/mac-arm64/Droid Office.app`. Release packaging requires the project’s Developer ID. With `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID`, the packager also notarizes the app. See [Mac runtime and validation](../mac-runtime.md).


A worktree the office cuts of this repository sets itself up from [`.droid-office.json`](../../.droid-office.json): it copies `android/local.properties` from the checkout when there is one and runs `npm ci`.

**Amp orbs.** [`.agents/setup`](../../.agents/setup) uses the orb's Node.js, npm and stable Rust, installs the locked dependencies for the office and website, builds the office, and caches the pinned Chromium used by the Whiteboard renderer. Amp can reuse an exact snapshot without running setup. When updating an older snapshot, setup reuses its npm dependencies if the lockfile, package manifests, Node.js and npm are unchanged, but rebuilds the current checkout. Waking a paused orb does not reinstall anything. Android SDK and Gradle setup is separate (see [Android development](../../android/AGENTS.md)); Mac packaging still needs macOS.

**Lint and format.** [Oxlint](https://oxc.rs/docs/guide/usage/linter.html) runs the correctness rules in [`.oxlintrc.json`](../../.oxlintrc.json). Its categories do not map one-to-one to Biome's recommended preset, so [Biome](https://biomejs.dev) deliberately remains a compatibility check for the existing recommended lint policy, including suspicious, complexity and style rules. This is not yet an Oxlint-only lint gate. Both CI and pre-commit run both linters; CI also checks formatting. [`biome.jsonc`](../../biome.jsonc) keeps two-space indents, single quotes, semicolons, trailing commas and 240-column lines. `npm run format` fixes the formatting.

**Typechecking.** [`bun check`](https://bun.com/docs/runtime/check) reads the same tsconfigs and reports TypeScript 7 diagnostics without emitting files. Bun embeds TypeScript 7.0.2, matching the locked `typescript` package. Builds still use `tsc` to emit JavaScript. npm supplies Bun from `package-lock.json` on developer machines and all CI runners; a global Bun installation is not required. A scripts-disabled install leaves Bun's executable as a stub, so run `npm rebuild bun` after `npm ci --ignore-scripts` before typechecking, as website-only CI does.

**Pre-commit hook.** `npm ci` or `npm install` in a clone points git at [`.husky/`](../../.husky) (through the `prepare` script), and every commit then runs [lint-staged](https://github.com/lint-staged/lint-staged) and `npm run typecheck`. lint-staged runs `oxlint --deny-warnings` and `biome check --write --error-on-warnings` on the staged files, so formatting is fixed and added to the commit, and a lint finding stops it. The hook is a convenience; CI runs the same `npm run lint` and `npm run typecheck`. `git commit --no-verify` skips it, and `HUSKY=0` skips installing it. It isn't installed in CI (`CI=true`) or where dev dependencies aren't.

**Test suite and coverage.** `npm test` runs all files in `tests/*.test.ts` in parallel, and `npm run test:coverage` enforces the line and function coverage thresholds in `package.json`. GitHub Actions runs `npm run test:coverage` on PRs, `main` pushes, and manual releases, alongside checkout startup, sandboxed Chromium rendering, and signed-app startup checks. For interactive UI or live workflow changes, also verify against a running clone (`office-clone` / `verify-droid-office`).

**An intermittent failure.** Keep the failing assertion, commit, and environment. Repeat just that file in fresh processes on the same revision and record every outcome; a green rerun doesn't erase the first failure. Verify the fix also rejects a deliberately broken outcome. If you can't reproduce the failure, say so rather than labelling it a flake.

`npm run dev` runs Vite with hot reload on :5173 and proxies to the server on :4600. Server edits restart the server, not the workers.

### Source hot reload with the normal local launch

For a local checkout started with **`npm run build && npm run start`**, open **⚙️ Settings → Office & floors → Source hot reload** and enable it. The choice is saved in the office’s `.droid-office/hot-reload.json`. Enabling it builds once immediately; after that, saving client source, shared code, styles, HTML, public assets or the Vite/TypeScript build configuration triggers another build. It watches the checkout the office itself runs from, not whichever project floor is open. No separate dev server is needed.

The office checks for changes every second and waits briefly for saves to settle. It typechecks and builds the client in child processes into a private staging folder, then switches to the complete bundle and refreshes the browser. It does **not** replace individual live modules: a full page refresh avoids stale event listeners and incompatible module state after arbitrary changes. The server, workers and PTYs keep running. Your saved browser settings, floor and pane layout return, but open windows and unsent drafts may need reopening.

A failed typecheck or build leaves the last successfully built office running and shows the error. Fixing the source retries automatically; **Build & reload** retries manually. A small recovery script is served independently of the client bundle and kept unchanged for the server’s lifetime, so even a client startup error can show **Retry build** and **Disable hot reload** and recover on the next successful build without a reload loop. Earlier hashed chunks stay available for tabs still running an older build. Temporary builds are removed on graceful shutdown; a force-killed server may leave its own `hot-reload-*` staging folder behind.

**Boundary:** this reloads browser logic, visuals and UI, not running server modules or terminal lifecycles. Server changes, shared/server-side logic, protocol changes and dependency changes show a **server restart required** warning; run the normal build/start workflow to apply those consistently. A compilable client change can still contain a runtime bug or be incompatible with the old server—reload cannot guarantee arbitrary code is correct. Newly added dependencies must be installed normally. Source hot reload is unavailable in packaged installs without source or development dependencies. Vite’s :5173 dev page continues using Vite’s own reload instead.

Rules for changing the code are in [`AGENTS.md`](../../AGENTS.md). A directory with its own rules has an `AGENTS.md` beside the code; the root file lists them.

## Releases

Every change to the app that lands on `main` is published as a GitHub release by [`.github/workflows/release.yml`](../../.github/workflows/release.yml). The Mac app is the only supported production installation; there is no standalone server tarball or npm publication, and `package.json` marks the package private.

The checked-in workflow runs the Node job (`release`) on the owner's Mac Mini for pull requests from branches in this repository, except those opened by Dependabot. Fork and Dependabot pull requests run that job on GitHub-hosted `macos-26`. All pull requests use GitHub-hosted `macos-26` for native Mac module and shared-core iOS checks and `ubuntu-latest` for change detection, website and Android checks. Pushes to `main` and manual runs use the Mac Mini. See [CI on the Mac Mini](#ci-on-the-mac-mini) for its toolchain and repair instructions.

Same-repository PRs from any author except Dependabot, including other GitHub Apps and bots, run their install scripts and checks under the login that signs releases when the workflow runs. The checkout startup check uses a temporary home directory so bundled skills do not land in the signing login's home. The publishing steps stay off, but the processes are not isolated from that login or from `main` jobs on the Mini's three shared runner instances.

On each instance, checkout removes untracked and ignored files and resets tracked files. It can reuse the repository's `.git` directory, including its config and hooks. A PR can therefore leave a hook that runs during a later `main` job's checkout on that instance. The `publish` job does not check out the repository or run workspace code.

A fork can change the workflow, including its runner labels. The repository's fork pull-request approval setting (**Settings → Actions → General**) controls which runs need approval. Review workflow changes before approving a run: an approved or exempt run can target the Mac Mini.

Pull requests run only the checks affected by their paths: the office build, lint, typecheck and checkout startup smoke test; the website build and checks; Rust formatting, Clippy, tests and a packaged WebKit smoke test; Android app and core JVM tests and lint; and the shared Kotlin library build for iPhone with its common tests on an iOS simulator. The iOS check needs Xcode and an installed iOS simulator runtime (`xcodebuild -downloadPlatform iOS` on the Mac Mini). Pull requests use an ad hoc signature for isolated Mac checks and never set release versions, build a release APK or upload artifacts. Website lint and typecheck run only once when the repository-wide Node checks also run. Only the change-detection job fetches git history to compare the complete change and count commits for release versions. New pushes to a PR cancel its older run.

The Node job caches the pinned Chromium headless shell with GitHub Actions on hosted runners. Mac Mini PRs install it in the runner's temporary folder so different PR revisions cannot replace or prune the browser used by another job. Main and manual runs reuse the Mini's persistent browser folder. On both types of runner, the job launches Chromium with the sandbox enabled and renders a page. A failed render or a smoke check that exceeds one minute fails the job.

On `main`, the affected platforms also build release artifacts. The Mac job signs the app with the Developer ID from the repository's secrets (`MAC_CERTS`, `CERT_PASSWORD`), notarizes the app and its disk image with Apple (`APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`), starts a copy outside the checkout, checks the Rust host and helpers, verifies the developer signatures and runs the isolated WebKit startup check. The release's `latest-mac.yml` carries `minimumSystemVersion: 23.0.0`, so Macs on macOS 13 or earlier are not offered it. The Android job builds the signed companion APK.

Only once all affected checks and builds pass does the release go up, marked Latest, with the dmg, zip, update metadata and companion APK. Unchanged platforms retain their existing signed assets and versions, so both installed apps can keep reading Latest. Test/docs-only changes publish nothing. A manual workflow run checks every platform, but builds and publishes release artifacts only when run on `main`. A release is named after `package.json`'s major.minor and the number of commits on `main` (`v0.1.68`), so every release is a new version the app updates to; bump `package.json` to start a new minor version.

### CI on the Mac Mini

The runner is the repository's own, registered in **Settings → Actions → Runners** as `mac-mini-droid-office`, `mac-mini-droid-office-2` and `mac-mini-droid-office-3`, all with the labels `self-hosted, macOS, ARM64, droid-office`, and started by launchd agents at login (`~/Library/LaunchAgents/actions.runner.nikships-droid-office.*.plist`). Their files are in `~/actions-runner-droid-office`, `-2` and `-3` on the internal disk. Three instances mean three jobs at a time, where one meant the Mac build, the Node checks, Android and the website ran one after another.

Three rather than two because GitHub decides which idle runner a queued job lands on. `release`, `website`, `mac` and `android` all become ready together, so four jobs can want three runners, and the third makes the 6-minute Mac build wait far less often than it did with two. It doesn't guarantee it never waits: a fourth runner would. All three share the machine's 10 cores and 16 GB, and the Mac build finishing sooner is usually worth more than running a fourth heavy job.

Because the jobs share one machine, the workflow is written so they can run side by side:

- An office the workflow starts listens on a free port picked at run time (`.github/scripts/free-port.mjs`), not on 4700.
- Gradle's build cache in `~/.gradle` carries over between runs. Its daemon doesn't: the runner kills what it spawned when a job ends.
- The `publish` job runs from the runner's temp folder. The built app and APK go from the platform jobs to `publish` through `~/ci-artifacts/run-<run id>` on the machine's disk, instead of being uploaded to and downloaded from GitHub's artifact service. The last published set is kept in `~/ci-artifacts/latest-release`, so a release that rebuilt only one platform reuses the other's assets instead of downloading 400 MB. `publish` clears the run's folder in a final `always()` step, and the `changes` job sweeps folders older than two days.

The machine, not the workflow, provides the toolchain. A job that needs another tool adds it here rather than to the workflow:

| Tool | Where |
| --- | --- |
| Node 22 or later | `/opt/homebrew/bin/node`, on the runner's `PATH` (26 today; a newer major passes the check, an older one fails it) |
| Xcode and the macOS SDK | `/Volumes/NVMe/Xcode.app`, through `DEVELOPER_DIR` in the launch agent. The Node job compiles the native modules during `npm ci`; the Mac job also uses Xcode to build the app. |
| JDK 21 | `/opt/homebrew/opt/openjdk@21`, through `JAVA_HOME` |
| Android SDK | `~/Library/Android/sdk`, through `ANDROID_HOME` and `ANDROID_SDK_ROOT` |
| GitHub CLI | `/opt/homebrew/bin/gh`, which `publish` makes the release with |
| Chromium for the Whiteboard tests | `~/Library/Caches/droid-office/ci-browsers`, downloaded by `droid-office browser install` |

Jobs that check out code run `.github/scripts/runner-toolchain.sh` to check only the tools they use (for example, `runner-toolchain.sh node java android`). `publish` checks `gh --version` directly. A missing tool fails the job that needs it.

Because the jobs run as the owner, in their session, on their Mac:

- The signing keychain is temporary. The Mac job imports the Developer ID into a keychain under the runner's temp folder, and a final step marked `always()` puts the previous default keychain and search list back and deletes it, even when the run failed or was cancelled. A run killed outright can leave that temp keychain as the default, so the next Mac job puts the login keychain back before it builds.
- The runner empties its temp folder between jobs. Builds keep reusable artifacts outside both that folder and the checkout, like the persistent Chromium folder above.
- Signing, notarizing and the app's startup check run against the real Mac, so they run exactly as they do for the owner.

The machine is reachable only over the owner's tailnet, and the runner makes an outbound connection to GitHub, so nothing is exposed to the internet.
