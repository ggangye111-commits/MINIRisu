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
- 백그라운드 단계 전환 멈춤 근본 해결: KeepAlive 활성 중에만 안드로이드 WebView 타이머·플러그인 `iframe`을 깨워 유지(`MainActivity.kt` + `keepAlive.ts` + `factory.ts` 백그라운드 `requestAnimationFrame` 우회)하고, `index.svelte.ts` 백그라운드 스트리밍 마감이 화면 프레임을 기다리지 않게 수정해 하이파→본 모델→에셋메이드 분석→삽화 생성이 화면 꺼진 상태에서도 이어지도록 개선.
- 저장 안전장치 및 다이어트 (`src/ts/storage/saveTracker.ts`, `globalApi.svelte.ts`, `v3.svelte.ts`, `index.svelte.ts`): 다른 캐릭터 방을 보는 동안 백그라운드 답장·플러그인 수정(`patchMessage`, `setCharacterAssets`, `setChatLorebook` 등)이 저장 목록에서 누락되지 않도록 명시적 dirty 추적 추가, 앱 `onPause`/`visibilitychange` 즉시 저장(Flush) 연결, 스트리밍 중 채팅 전체 스냅샷 감시 제거.
- 개발자 창(`DevConsole.svelte`)에 `작업 흐름` 필터(파이프라인·백그라운드 유지·저장·생명주기) 및 현재 KeepAlive 활성 작업·마지막 저장 통계 표시 추가.
- `MINIRisu` 설정 맨 위에 **백업 · 저장** 섹션 통합(지금 바로 저장, 빠른 전체 백업, 완전 백업, 백업 불러오기, 플러그인 백업/복원).
- 꽃 책갈피(`readingBookmark.ts`)와 자동 복귀(`chatReturnSpot.ts`)를 공통 스크롤 코어(`src/ts/gui/chatScrollSpot.ts`)로 통합해 수동 점프 시 자동 복귀 루프가 즉시 취소되도록 정리.
- 재생성 실수 방지 및 되돌리기 (`src/ts/process/rerollHistory.ts`, `DefaultChatScreen.svelte`): 방별 리롤 히스토리를 `localStorage`까지 안전하게 유지해 설정·봇 이동 후에도 `←`/`→`로 이전 답장을 복구할 수 있고, 실수로 재생성을 눌렀다가 정지·오류가 나면 원래 답장을 자동으로 되돌림.
- `insertCharReply` 정식 플러그인 API v3 (`src/ts/process/insertCharReply.ts`, `v3.svelte.ts`, `capabilities: 'insertCharReply'`): 로그에서 채팅에 넣기 등 외부 응답을 리스 출력문 수정 정규식(`editoutput`)·출력 트리거·에셋메이드 이벤트까지 통과시켜 1클릭으로 추가/교체 (`provider-manager-mini` r025 연동).
- 플러그인 · 모듈 작동 순서 통합 관리 메뉴 (`ExecutionOrderManager.svelte`, `Settings → MINIRisu → 도구`): 플러그인(`db.plugins`) 및 모듈(`db.modules`)의 실제 실행 순서를 한눈에 보고 위/아래/최상단 이동 및 켜기/끄기 지원.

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
