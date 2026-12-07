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
- 원클릭 GitHub 플러그인 업데이터(`DEFAULT_KNOWN_PLUGIN_SOURCES`)에 `DiaryLog`, `RisuS2D.TTS`, `snsgod_postman`, `SNSGod` 기본 연결 추가.
- **설정 전역 검색 크래시 수정** (`settingSearchIndex.ts`): `seedSetting` 단건 객체를 배열 전개해 검색어 입력 시 `is not iterable` 오류가 나던 버그 수정.
- **프롬프트 토글 기본 접힘 & 270px 컴팩트 재설계** (`SideChatList.svelte`, `Toggles.svelte`): 채팅방 사이드바에서 토글이 기본 접힘(1줄 요약바 + `⤢` 넓은 시트 버튼)으로 시작해 위쪽 채팅방 목록이 밀려 사라지지 않도록 하고, 펼쳤을 때도 `max-height: 32vh` 및 1줄 헤더·그룹 기본 접힘(>12개)·중복 캡션 숨김으로 정돈.
- **봇 설정 상단 탭·페르소나 바 슬림화** (`CharConfig.svelte`, `PersonaBindBar.svelte`): 상단 7개 아이콘 서브탭을 1줄 그리드로 압축하고, 페르소나·스파크 바를 `기본` 탭 전용 1줄 컴팩트 바(높이 절반 이하, 줄바꿈 방지)로 슬림화. 에셋 탭 하위 3버튼 줄바꿈도 함께 정리.
- **에셋의 신 선택 취소·전체선택 및 270px 하단 바 정렬** (`AssetGodPanel.svelte`): 선택 모드 진입 시 상단바가 `전체 선택/전체 해제 · 비우기 · N개 · 취소`로 전환되고, 하단 독을 균등 4칸 `nowrap` 그리드(`이름/폴더/복사/삭제`)로 고쳐 글자 세로 깨짐 제거 + 일반 모드 `⤢` 전체화면 버튼 추가.
- **정리의 신 로어북 폴더 묶음·키워드 숨김·행 겹침 수정** (`OrganizeGodPanel.svelte`): `.og-list` flex 수축으로 글자가 반토막 잘리던 CSS 버그 수정, 전체 보기에서 로어북을 접이식 폴더 블록(`📁 폴더명 · 개수`)으로 실제 그룹화, 목록 행에서 활성화 키 칩 나열을 숨겨 제목 1줄만 깔끔하게 표시(편집 열 때만 활성 키 노출), 선택 모드 `전체 선택/해제 · 취소` 추가.
- **플러그인 목록 정렬 복구 & 최신 버전 시 업데이트 버튼 숨김** (`pluginUpdater.ts`, `PluginSettings.svelte`): `checkPluginUpdateAvailable`로 원격 코드와 비교해 **실제 업데이트가 있는 플러그인에만** 소형 `업데이트` 알약을 띄우고 이미 최신이거나 업데이트를 마치면 `최신`으로 바꾸고 버튼을 숨김. 메인 줄에는 이름 + (업데이트 알약) + 전원 아이콘만 두어 이름이 5줄로 쪼개지거나 버튼이 세로로 늘어나던 현상 해결(탭하여 펼치면 변경 로그·주소·백업·삭제 표시).

## Not done yet (Jeongmin decides when)
Status as of 0.3.19 (2026-12-06). Do these only when Jeongmin asks; she asked for small fixes only for now.
- The daily cut-in is still a generic text ribbon and `dailyCutin` defaults to off (`resolveSparkConfigForBot`).
  The real fix is porting AFTERTONE's own cut-ins: `tools/aftertone-cutins/render-cutins.mjs` already renders every
  AFTERTONE pack's CharacterCutin/EntryCutin to HTML + only the CSS it uses (`src/ts/spark/cutins/<skinId>.json`,
  images to `public/spark-cutins/`; star/flower have no AFTERTONE pack). Still to do: play those files in
  `SparkCutinOverlay.svelte` (wait for `getAnimations({subtree:true})` to finish), a per-theme preview button in Spark
  settings that does not record the date, and `dailyCutin` back to on by default.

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
  Find-as-you-type never moves the focus out of the find box (`revealRange(range, false)`): doing so broke Korean
  IME composition mid-word. Only ▲▼ (stepMatch) and replace select the match in the text.
- Plugin backup & one-click GitHub updater: `src/ts/plugins/pluginBackup.ts` (Settings → Plugins: download one, back up all, restore) and `src/ts/plugins/pluginUpdater.ts` (one-click GitHub/URL update, batch update, install from URL via Tauri native HTTP + cache-busted GitHub Contents API, device-only `localStorage` PAT, strict `@name`/`@api 3.0` validation, preserving `enabled` and `realArg` in-place).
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
- Built-in AssetGod (`src/ts/assetGod/assetGodCore.ts`, `assetGodZip.ts`, `AssetGodPanel.svelte`):
  - Stores folders directly on character/module `extensions.assetGod.folders` (100% compatible with AssetGod plugin r017 and backups).
  - Central-Directory + ZIP64 single-entry streaming import/export with `_assetgod_manifest.json`, SHA-256 content-hash duplicate detection, AssetMaid 2-step deletion guard, inline rename + reference updater, unused finder, emotion slimming, and metadata cleaner.
- Built-in OrganizeGod (`src/ts/organizeGod/organizeGodCore.ts`, `OrganizeGodPanel.svelte`):
  - Hydrates single lazy chats via `hydrateChat` before editing chat lore (never `hydrateAllLazyChats`), exposes full Risu `loreBook` fields with instant dirty tracking, Risu `{ type: 'regex', data }` import/export, visible-list-aware ↑/↓ movement, folder-key-remapping copy/paste, real `processScriptFull` step-trace hook (`onStepTrace`), module conflict inspector, and `[정리의 신 뷰 | 리스 기본 뷰]` toggle in `CharConfig` scripts tab.
- Built-in Spark Theme (`src/ts/spark/sparkSettings.svelte.ts`, `sparkEngine.ts`, `sparkModuleAssets.ts`, `sparkSkins.ts`, `sparkWorldPacks.ts`, `SparkSettingsPanel.svelte`, `SparkCutinOverlay.svelte`, `SparkTouchEffects.svelte`, `SparkTapEditModal.svelte`):
  - Runs inside `processScriptFull(..., 'editdisplay')` inside `ParseMarkdown` (preserving Ipari_Status, 간단 메시지, GigaTrans, S2D.TTS `x-risu-spark-tts`, and Markdown) with exact Spark r057 base CSS + 4 layout regexes.
  - Reads/writes the original Spark plugin keys (`public_soft_spark_skins_v1`, `palette_settings_v1`, `auto_colors_v2`,
    `room_speakers_v1`, `avatar_cards_v1`) plus its own `minirisu_spark_runtime_v1` **through `pluginStorage`
    (`process/coldstorage.svelte.ts`), never `DBState.db.pluginCustomStorage[key]` directly**: plugin storage lives in
    cold storage and the DB keeps only the `_coldpluginIndex` pointer. A value written inline into
    `pluginCustomStorage` is treated as legacy, moved into the index on the next load and deleted from the DB — that
    is why the on/off toggle reset on every restart and the old plugin settings showed as 0 before 0.3.19.
    `ensureSparkLoaded()` is async; nothing draws Spark until it finishes (`runtime.enabled` starts false).
  - Supports `스파크 사진 카드` module assets without disabling photo-card modules.
  - While Spark is on, `moduleUpdate()` folds `sparkStore.runtime.enabled` into `HideIconStore`, so Risu's own icon +
    name row is hidden (Spark draws its own head and photo card). App.svelte re-runs it only when on/off changes.
  - Daily cut-in: see "Not done yet" — the current `SparkCutinOverlay.svelte` is a temporary text ribbon, not AFTERTONE's.
  - 38 lazy-loaded compiled skins with 3-way color split (`bg` / `ncolor` / `dcolor`), 18 granular global+per-bot part toggles, raw-slice-verified tap-to-edit (`msg.data`), and 38 theme-specific world packs (topBar, inputBar, inlayFrame, tipBox, botSettings, dailyCutin recorded after mount, touchEffects).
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
- Asset Maid illustrations in their own storage instead of the bot's additional assets. Today they stay in
  `additionalAssets` (Asset Maid reads and verifies that list in many places) and MINIRisu only separates them in
  the UI and in exports (`src/ts/assetMaidAssets.ts`). A real move needs Asset Maid changes in step with MINIRisu.
