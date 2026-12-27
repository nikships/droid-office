# Android app

The Android `app` and iOS `mobile` targets compile the same Compose screens and session code against `core`. See [iOS build and simulation](../ios/README.md) and [Android features and adb tags](README.md).

## Commands

Run from `android/` with JDK 17+ (CI uses 21; SDK from `ANDROID_HOME` or `local.properties`). Before a PR touching Android, run `./gradlew testDebugUnitTest :core:testAndroidHostTest :stage:jvmTest lintDebug :core:lint assembleRelease` (`assembleRelease` exercises R8, which CI runs only on `main`; root `npm test` covers the WebView JS assets):

| Task | Command |
| --- | --- |
| Unit tests (JVM) | `./gradlew testDebugUnitTest :core:testAndroidHostTest :stage:jvmTest` |
| Shared core for iOS (Mac with Xcode and an iOS simulator runtime) | `./gradlew :core:compileKotlinIosArm64 :core:iosSimulatorArm64Test` |
| Android Lint (warnings as errors) | `./gradlew lintDebug :core:lint` |
| Install debug APK on connected device | `./gradlew installDebug` |
| Release APK with R8 | `./gradlew assembleRelease` |

Check UI changes in DroidSim with the [`android-testing`](../.agents/skills/android-testing/SKILL.md) skill, which pairs the debug APK with an isolated office clone without booting an emulator.

## Office contract

- `core/Protocol.kt` mirrors the messages and fields read by the app (`src/shared/protocol.ts`, `src/server/server-runtime/`), with tests in `ProtocolTest`. `ignoreUnknownKeys` tolerates extra fields.
- Pairing (`droidoffice://pair`, `/api/mobile/pair`, `/api/mobile/hello`, device tokens, close code `4401`) follows [docs/guide/android.md](../docs/guide/android.md). `core/Pairing.kt` handles `?t=` join URLs and a LAN-token fallback for servers without `/api/mobile/*`.

## Architecture and code

- **Shared `core/` vs `ui/`**: `core/` is the `:core` Kotlin Multiplatform module the iOS companion shares (parsing, ordering, labels, terminal model in `core/src/commonMain/`). `ui/` handles Compose layout and state. `commonMain` targets both platforms, so Android and JVM APIs are unavailable there. `Platform.kt` bridges platform calls, with the JDK call as the `androidMain` actual and Foundation as the `iosMain` one. Android-only code in the `core` package (APK updates, on-disk receipts) stays in `app/src/main/java/ai/factory/droidoffice/core/`. Put platform-independent contracts in `core/src/commonTest/` so Android and iOS run them both; JVM-only tests and Node-shared golden files belong in `core/src/androidHostTest/`. Kotlin won't smart-cast a `:core` property in `app`, so copy it to a local `val` first. `hold(tag)` and `release(tag)` manage the shared `OfficeConnection`.
- **Thread motion**: `ui/worker/ThreadStage.kt` is the only code that scrolls, sizes or fades Thread rows, once per frame. Never give them `animateItem`, a scroll loop or a scroll distance that isn't finite: a list handed `Float.MAX_VALUE` jumps to its top. `:stage` (`stage/`) draws that file in a real list on the computer and checks every frame's pixels; add a case there for each new way rows move, and keep the file to `core` and Compose foundation so it compiles there.
- **WebViews**:
  - Terminal (`app/src/main/assets/terminal/` ↔ `ui/worker/TerminalPage.kt` via `core/TermPage.kt`): `tests/android-terminal.test.ts` checks DOM-free logic in `input.js`. Regenerate `terminal/vendor/` with `node tools/android-terminal.mjs` (see [tools/AGENTS.md](../tools/AGENTS.md)). Keep the page offline and suppress the renderer's PTY query replies (the office's terminal already answers PTY queries).
  - Whiteboard (`app/src/main/assets/whiteboard/` ↔ `ui/board/CardPage.kt` via `core/WbPage.kt`): frame cards with `CARD_SANDBOX` and `CARD_ALLOW` over `src/shared/whiteboard-bridge.ts`, accepting messages only from the wrapper page's origin. `tests/android-whiteboard.test.ts` covers DOM-free logic in `marks.js`.
  - Rich blocks (`app/src/main/assets/richblock/` ↔ `ui/worker/RichBlock.kt` via `core/RichPage.kt`): draws a reply's Mermaid diagrams (sanitizing the SVG as `src/client/ui/diagram.ts` does) and `$$` equations (KaTeX) offline; `core/TexMath.kt` finds math as `extractMathSegments` in `src/client/ui/thread-markdown.ts` does. `tests/android-richblock.test.ts` checks `logic.js`. Regenerate `richblock/vendor/` with `node tools/android-richblock.mjs`.
- **Security**: Route all tokens exclusively through `TokenVault`, and scrub tokens, pairing links and `t=` / `d=` query params from logs. Attach `net/CleartextGuard.kt` as a network interceptor on every `OkHttpClient` so cleartext `http://` and `ws://` connect only to private IPs.
- **Theme & adb tags**: `ui/theme/` holds the palette, fonts and `OfficeIcons.kt`. Automation locates controls and reads state via `core/Tags.kt` and `Modifier.tagged(...)` (see `README.md`). Wire toggle rows with `toggleable` (`Switch(..., onCheckedChange = null)`) and choices with `selectable` so DroidSim's `dump-views` and `uiautomator dump` report `checked`. Run infinite animations in the draw phase so layout bounds stay still and `uiautomator dump` idles.
- **Dependencies & screenshots**: `gradle/libs.versions.toml` lists dependencies. `gradle/wrapper/gradle-wrapper.properties` pins Gradle and `distributionSha256Sum`. `docs/*.jpg` are 540px-wide phone captures.
