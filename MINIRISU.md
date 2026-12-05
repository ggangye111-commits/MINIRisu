# MINIRisu work guide

MINIRisu is Jeongmin's personal Android build of RisuAI (fork: ggangye111-commits/MINIRisu).
Read this before changing anything; the general RisuAI layout is in AGENTS.md.

> **미니리스 전용 기능을 쓰는 정민의 플러그인·봇 목록**: [`docs/PLUGINS.md`](./docs/PLUGINS.md) — 미니리스 API를 바꾸기 전에 여기서 누가 쓰는지 확인하고, 같은 작업에서 함께 고치세요.
>
> **플러그인 · 모듈 · 봇 제작자 필독 가이드**: [`docs/MINIRISU_DEV_GUIDE.md`](./docs/MINIRISU_DEV_GUIDE.md) — 웹리스와 달라진 점, MINIRisu 전용 고속·안전 API v3 목록, SVG/최신 CSS 그리기 규칙, 새 API 추가 절차가 한곳에 정리되어 있습니다.

## Why this fork exists
- Back button must never close the app by accident (back stack, exit confirm).
- Trusted plugins should be able to draw freely outside the iframe sandbox (planned, stage 2).
- Storage should not OOM: save characters/chats separately, write only what changed,
  stream backups, keep the `getDatabase` API shape (planned, stage 3).

## Rules
- No hard-coding, no patching over symptoms: find the root cause and fix it.
- RisuAI plugins: never use APIs that save or replace the whole DB at once (wipes all plugins).
- Never commit `*.jks`, `*.keystore`, `key.properties`, `.env` or other secrets.
- Commit and push every change with a message that says what changed and why.
  A stable version goes to the `stable` branch (`git push origin HEAD:stable`), not a tag.
- Jeongmin works on this repo with both Claude and Antigravity, switching back and forth. Pull before you start.
  Every change updates this file (and `docs/MINIRISU_DEV_GUIDE.md` when plugin/bot authors are affected) in the
  same commit, and adds a line under "Waiting for the next build" below, so the other tool can pick up exactly
  where you stopped.

## Releasing a new APK
Jeongmin prefers several fixes per build (a build takes ~8 min): commit and push freely, but only bump the
version (which triggers the release build) when she asks for a build.

1. Bump `version` in `src-tauri/tauri.android.conf.json` (versionCode is derived from it).
2. Write the user-facing notes (Korean) in `src-tauri/android-release-notes.md`.
3. Commit and push to `main`. `.github/workflows/android-release.yml` builds, signs and publishes
   release `android-v<version>` with `MINIRisu_v<version>_arm64.apk`.
   Signing uses repo secrets `MINIRISU_KEYSTORE_BASE64`, `MINIRISU_KEY_PASSWORD`, `MINIRISU_KEY_ALIAS`.
4. The app checks those releases itself (Settings → app update; `src/ts/update/androidUpdate.ts`).
5. Download the release APK, check the signer SHA-256 is
   `d99cfcc1fa1fa857408759cbc70b597adf93cfa15ce938363b9f521e5c55c6b5`, and send it to Jeongmin.

Local build (optional, CI is enough): Android SDK + NDK 27.2.12479018, Rust target
`aarch64-linux-android`, then
`CI=true pnpm tauri android build --apk --target aarch64`.
Maven Central sometimes answers 429; just retry.

## Waiting for the next build
Changes pushed to `main` but not yet in a released APK. Whoever bumps the version moves these into
`src-tauri/android-release-notes.md` and empties this list.
- **에셋의 신 본체 편입 (`AssetGodPanel.svelte`, `src/ts/assetGod/assetGodCore.ts`)**: 봇 편집 화면의 에셋 탭(`CharConfig.svelte`)과 모듈 편집 화면의 에셋 탭(`ModuleMenu.svelte`)을 모바일 친화적 에셋의 신 UI로 완전 교체하고, `설정 → MINIRisu → 도구`에 전체·모듈 변환용 `에셋 관리 (에셋의 신)` 창 추가 (폴더 정리, 일괄 이름 바꾸기·미리보기, 중복 정리, 봇↔모듈 복사/붙여넣기, ZIP 내보내기/가져오기, 봇↔모듈 변환, 썸네일 지연 로드 및 0-RAM 확대·저장 뷰어 연동).
- **정리의 신 본체 편입 + 모듈 기능 대폭 강화 (`OrganizeGodPanel.svelte`, `src/ts/organizeGod/organizeGodCore.ts`)**: 봇·채팅 로어북 탭(`LoreBookSetting.svelte`)과 모듈 로어북·정규식 탭(`ModuleMenu.svelte`)을 모바일 친화적 정리의 신 UI로 완전 교체하고 `설정 → MINIRisu → 도구`에 통합 창 추가 (폴더·상태 필터, 일괄 활성/순서/폴더 이동, 중복 정리, 봇↔모듈 로어·정규식 복사/붙여넣기, 전체 봇·모듈 통합 검색, 모듈 정규식 종류별 필터·실행 순서 이동·실시간 단계별 추적 테스트 샌드박스).
- **스파크 테마 본체 편입 (`src/ts/spark/*`, `SparkSettingsPanel.svelte`, `SparkCutinOverlay.svelte`, `SparkTouchEffects.svelte`, `SparkTapEditModal.svelte`)**: 38개 스킨 CSS 앱 내장(현재 봇 1개만 지연 로드), 기존 스파크 플러그인·모듈 설정 자동 1회 이사 + 구 플러그인·모듈 1클릭 끄기, **봇별 세부 토글 + 채팅 배경색 / 나레이션 글씨색 / 대사창 글씨색 3분리**, 봇 설정 화면 테마 적용, 애프터톤 캐릭터 컷인(봇마다 하루 1번), 터치·드래그 효과, 원문 글자 번호(`data-src-start`/`data-src-end`) 기반 정확한 터치 수정/삭제 지원.

## Android-specific pieces
- `src-tauri/gen/android/` is committed (MainActivity.kt: back button bridge `__minirisuBack`,
  updater JS interface `MINIRisuUpdater`; build.gradle.kts signing and `UPDATE_REPO`).
- `src/ts/platform.ts`: `isTauriMobile` / `isTauriDesktop`. Desktop-only features
  (updater, deep links, single instance, fullscreen, relaunch) must stay behind them.
- Back stack: `src/ts/gui/backNavigation.ts`, `BackLayer.svelte`, `src/ts/gui/androidBack.ts`.
- Downloads: the WebView drops `<a download>` and blob: URLs. `MainActivity.Files` (JS `window.MINIRisuFiles`)
  writes into the public Download folder via MediaStore in base64 pieces; `src/ts/android/nativeFiles.ts`
  streams files to it, `downloadFile` uses it, and `installDownloadInterceptor` catches `<a download>` in the
  main window and (stringified) in plugin frames, which post the Blob up as `MINIRISU_DOWNLOAD` (apiV3/factory.ts).
- System bars: `src/ts/android/systemBars.ts` reads the color at the page's top/bottom edge and sends it to
  `MainActivity.SystemBars` (`window.MINIRisuSystemBars`).
- Big text editor: `src/ts/gui/bigEditor.svelte.ts` + `src/lib/Others/BigTextEditor.svelte`; any focused textarea
  or contenteditable textbox gets an expand button (phones only); edits go back via input/change events.
- Plugin backup: `src/ts/plugins/pluginBackup.ts` (Settings → Plugins: download one, back up all, restore).
- App data files (save, chats/remotes, assets, coldstorage): `src/ts/storage/appDataFs.ts`. On Android Tauri's IPC
  sends bytes as a JSON number list (no request body on Android), which froze every save; writes go through
  `MainActivity.AppFiles` (`window.MINIRisuAppFiles`, base64 pieces, temp file + rename, background backup copy)
  and reads use the asset protocol. Use `writeAppData`/`readAppData`, not plugin-fs, for AppData files.
- MINIRisu settings page (`src/lib/Setting/Pages/MINIRisuSettings.svelte`) opens full-screen windows from
  `src/ts/gui/minirisuPanels.svelte.ts`: bot manager (`src/ts/botManager.svelte.ts`, reuses CharacterManager's
  `cmv5_*` pluginStorage keys), plugin storage viewer (`StorageViewer.svelte`), developer window (`DevConsole.svelte`,
  log in `src/ts/devlog.svelte.ts`, exit reasons from `MainActivity.Diagnostics`).
- Alerts render in `.minirisu-alert-layer` (z 10000) so confirms show above these windows (z 9990) and the big editor.
- Chat list: `Chats.svelte` keeps one Chat per message (props updated, not remounted) + `src/ts/gui/scrollAnchor.ts`;
  navigation dots in `ChatNavigator.svelte`.
  - A bubble (`ChatBody.svelte`) swaps its HTML once, only when the new HTML is ready: asset-name images resolved and
    every image loaded (cap `IMAGE_READY_WAIT_MS`) before the swap. The old `{#await}` block drew each change twice
    with images at zero height, so a Spark edit or an Asset Maid illustration made the bubble shrink and grow back.
  - The keeper corrects inside the ResizeObserver callback (before paint, no one-frame jump), decides "at the newest
    message" from before the change, and keeps its target until you scroll yourself, so a shrink that clamps the list
    to the bottom is undone when the bubble grows back.
  - Leaving the chat screen (Settings, mobile chat list, bot settings) removes it. `src/ts/gui/chatReturnSpot.ts`
    remembers each room's reading spot in memory while you scroll and `DefaultChatScreen` restores it once when the
    screen is built again (renders enough messages, aligns until settled, stops on any touch). At the newest message
    nothing is remembered, so you come back to the bottom as before.
- Asset Maid link: `src/ts/assetMaidAssets.ts` knows Asset Maid's chat-illustration names
  (`<bot>.__am__.chat.<uuid>`, repo ggangye111-commits/asset-maid-mini). `exportCharacterCard` leaves them out of
  exports and shares unless `keepChatIllustrations` (bot manager backups, which also carry the chats).
  If Asset Maid changes that naming, change this file too.
- Several chats at once & sequential send queue: `src/ts/process/chatTarget.ts`, `src/ts/process/chatQueue.svelte.ts`.
  A reply claims its chat room with a re-entrant lock; while held, `getCurrentCharacter/getCurrentChat`,
  `getCurrentCharacterIndex/getCurrentChatIndex` (v3 plugin API), chat variables and `workingCharIndex()`
  mean the reply's chat. Network waits (including custom plugin providers in `request.ts`, globalFetch/fetchNative,
  stream reads, hypa/supa memory) release the lock so screen rendering (`ParseMarkdown`) and other chats stay
  responsive. Sending in bot B while bot A is replying places the message in bot B's chat and queues the model
  call; it starts automatically right after bot A finishes cleanly (after output hooks), and holds back on error/abort.
- Background keep-alive: `KeepAliveService.kt` + `MainActivity.KeepAlive` (`window.MINIRisuKeepAlive`) +
  `src/ts/android/keepAlive.ts`. Runs a `dataSync` foreground service with partial WakeLock only while a
  reply or asset sync is active, plus TCP keep-alive & connect-error retry in `src-tauri/src/lib.rs`, so Android
  does not cut DNS/sockets on brief background switches. Its notification has a moving (indeterminate) bar and is
  rewritten every second via `KeepAlive.update` ("카즈키 답장 받는 중 · 1,234자 받음 · 0:42"; asset sync shows
  done/total). A reply's final length is unknown, so do not fake a filling bar. When a reply ends while the app is
  not on screen (`MainActivity.onPause`/`onResume`), `KeepAlive.notifyReply` posts "<bot> 답장 도착" (or
  "답장이 오지 않았어요") on its own audible channel `minirisu_reply_done`; opening the app clears them.
- Reply progress record: `src/ts/process/replyProgress.ts` is the one place that knows a reply's start, text
  received and end (`done`/`failed`/`aborted`). `sendChat` (`process/index.svelte.ts`) calls `beginReply`/`endReply`
  for top-level replies (not prompt previews) and `tickReply` on every streamed piece. Consumers subscribe with
  `onReplyProgress`: the Android notification (`android/keepAlive.ts`) and plugin events
  (`ensureMinirisuReplyEvents` in `plugins/apiV3/minirisuPluginBridge.svelte.ts`: `chatSent`, `streamingTick`,
  `messageUpdated`). Anything new that needs to know how a reply is going should listen here, not poll the DB.
- Plugin keep-alive holds: `risuai.holdKeepAlive/updateKeepAlive/releaseKeepAlive` (feature `keepAliveHold`) →
  `holdKeepAliveForPlugin` etc. in `src/ts/android/keepAlive.ts`; each hold is its own reason `plugin:<name>#<n>` in
  `MainActivity.KeepAlive`, with a time limit (default 10 min, max 30) and release on plugin unload. Android 12+ refuses
  to start the service from the background, so the chat hold lingers `REPLY_HANDOFF_MS` (10 s) after a reply and
  `MainActivity.KeepAlive` only rewrites the notification (never restarts the service) while it runs; the notification
  shows the most recently changed reason.
- Plugin reloads keep other plugins running: `loadPlugins()` (install, update, enable, disable, remove) used to stop and
  restart every V3 plugin, cutting replies streaming through a provider plugin (Provider Manager). `loadV3Plugins` now
  stops only plugins that are gone, disabled or whose code changed (`apiV3/pluginReloadPlan.ts`, signature = version +
  script + declared arguments + allowedIPC; argument *values* are excluded because plugins change them with setArg).
  For that, everything a V3 plugin registers is taken back by its own unload: DOM listeners carry an `owner`
  (SafeElement/SafeDocument/SafeMutationObserver pass the plugin name down), and `addProvider` / `addRisuScriptHandler`
  add unload callbacks. V3 shares the pluginV2 registries with V2 plugins, so `loadV2Plugin` removes only what V2
  plugins registered (`getTrackedV2PluginAPIs`) instead of `clear()`ing providers and handlers.
- Direct web-account asset fill: `MainActivity.AssetSync` (`window.MINIRisuAssetSync`) +
  `src/ts/android/accountAssetSync.svelte.ts` (Settings → MINIRisu → 빠진 에셋 채우기). Scans DB-referenced
  `assets/*` against local `AppData/assets`, downloads missing files in 8 native parallel threads straight to disk
  (`/rs/...` with `/api/account/read/...` auth fallback, `.part` temp + rename, resumable).
- Memory & lag diet: `src/ts/android/memoryTrim.ts` (`MainActivity.onTrimMemory` → `window.__minirisuTrimMemory`) +
  `src/ts/storage/lazyChats.svelte.ts`. Android splits characters into `remotes/<chaId>.local.bin` by default
  (`risuSave.ts`, skipping duplicate IndexedDB cache on Tauri), releases plugin RPC callbacks via `FinalizationRegistry`
  (`factory.ts`), and offloads inactive chats (`>= 4` messages, untouched 5 min or on `onTrimMemory`) to
  `AppData/lazychats/<key>.json` after write+read verification, transparently hydrating on open, backup, or plugin API reads.
- Asset-only and add-one plugin writes (0.3.14): `setCharacterAssets(charIndex, assets, expectedChaId)` (feature
  `characterAssetsWrite`, `replaceCharacterAssets`) replaces only a bot's `additionalAssets`; `addCharacter(character)`
  (feature `addCharacter`, `prepareCharacterForAdd` + `createBlankChar`) appends one bot with a free chaId. Both in
  `plugins/apiV3/minirisuPluginBridge.svelte.ts` / `v3.svelte.ts`, tests in `minirisuPluginBridge.test.ts`. Users: Asset
  Maid r91 (illustration save), AssetGod r016 (module → character); see `docs/PLUGINS.md`.
- Loading diagnostics: after 10 s on the loading screen a "진단 복사" button appears
  (`src/ts/gui/loadingDiagnostics.ts`). Do not wrap `__TAURI_INTERNALS__.invoke` (it is locked).
  `vite.config.ts` keeps `console.warn`/`console.error` in production builds so `devlog.svelte.ts` captures them.

## Patched Tauri (important)
`src-tauri/vendor/tauri` is Tauri 2.13.0 with a deadlock fix (Android launch freeze, upstream
issue tauri-apps/tauri#14694). Rust and npm Tauri versions must match. Before upgrading Tauri,
read `src-tauri/vendor/MINIRISU-PATCHES.md`.

## Debugging on the phone
Jeongmin's phone can be connected to her Windows PC by USB; adb lives in
`C:\Users\alice\OneDrive\바탕 화면\platform-tools-latest-windows\platform-tools`.
For freezes, `adb bugreport` and read `FS/data/anr/` thread dumps; `adb logcat` for crashes.
If adb says "unauthorized": close chrome://inspect, `adb kill-server`, revoke USB debugging
authorizations on the phone, toggle USB debugging, replug.

## Later — only when Jeongmin asks
- Build plugins into MINIRisu as app features: Spark theme (스파크 개인판), 정리의 신 (OrganizeGod), 에셋의 신 (AssetGod).
  She will say when; Claude usage is limited, so do not start these on your own.
- Memory traps found 2026-12-05 in the plugins were fixed in the plugins themselves the same day (Jeongmin asked):
  정리의 신 reads `getCharacterDirectory` for "다른 캐릭터의 로어 가져오기" and saves modules with `setDatabaseLite`;
  에셋의 신 builds its bot list from `getCharacterListLite` + `getCharacterAssetsLite` and adds characters with
  `addCharacter`; Asset Maid writes assets with `setCharacterAssets`. When building these plugins in, keep the same rule.
  - 스파크 테마 (spark-theme): only reads the current bot (`getCharacter`) — no trap found. Everything else for the Spark
    build-in (the tap-to-edit bug on broken/odd text, AFTERTONE cut-ins, theming the bot's settings screens, gesture
    conflicts, per-bot theme storage) is in [`docs/SPARK_INTEGRATION.md`](./docs/SPARK_INTEGRATION.md). Read it first.
  - Rule: built-in features must not call `hydrateAllLazyChats` or snapshot whole characters to read assets, names or lore.
- Asset Maid illustrations in their own storage instead of the bot's additional assets. Today they stay in
  `additionalAssets` (Asset Maid reads and verifies that list in many places) and MINIRisu only separates them in
  the UI and in exports (`src/ts/assetMaidAssets.ts`). A real move needs Asset Maid changes in step with MINIRisu.
