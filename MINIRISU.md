# MINIRisu work guide

MINIRisu is Jeongmin's personal Android build of RisuAI (fork: ggangye111-commits/MINIRisu).
Read this before changing anything; the general RisuAI layout is in AGENTS.md.

> **미니리스 전용 기능을 쓰는 정민의 플러그인·봇 목록**: [`docs/PLUGINS.md`](./docs/PLUGINS.md) — 미니리스 API를 바꾸기 전에 여기서 누가 쓰는지 확인하고, 같은 작업에서 함께 고치세요.
>
> **플러그인 · 모듈 · 봇 제작자 필독 가이드**: [`docs/MINIRISU_DEV_GUIDE.md`](./docs/MINIRISU_DEV_GUIDE.md) — 웹리스와 달라진 점, MINIRisu 전용 고속·안전 API v3 목록, SVG/최신 CSS 그리기 규칙, 새 API 추가 절차가 한곳에 정리되어 있습니다.

## Why this fork exists
- Back button must never close the app by accident (back stack, exit confirm).
- All installed plugins can draw freely without iframe/DOMPurify/event restrictions (done: unrestricted plugin sandbox & direct host DOM access).
- Storage should not OOM: save characters/chats separately, write only what changed,
  stream backups, keep the `getDatabase` API shape (done: AppFiles, remotes split, lazyChats, surgical patch APIs).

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
   Version rule: increment single-digit steps (`0.4.0 → 0.5.0 → … → 0.9.0 → 1.0.0`, `1.9.0 → 2.0.0`; never `0.10.0`, `1.10.0`, or two-digit patch numbers like `0.3.28`).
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
- (none)

## Not done yet (Jeongmin decides when)
- (none)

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
  Risu's streamed writer `LocalWriter` (bot export, backups, module export) also writes there on Android through
  `NativeDownloadWriter` (gathers small writes into pieces); the Tauri save dialog got no name on Android and saved
  files as "invalid", "invalid_2". `LocalWriter.init(label, ext, fileName)`: pass the real name (bot name,
  `MINIRisu_backup_<date>`); `abort()` removes a half-written file.
- Mobile data: `NetUsage.kt` (`window.MINIRisuNetUsage`, needs `ACCESS_NETWORK_STATE`) + `src/ts/android/netUsage.ts`.
  `isMetered()` = Android's "metered" (mobile data, hotspot). Monthly usage: the app uid's TrafficStats bytes are read on
  every network change, on pause and when asked, and the bytes since the last reading go to the network kind in use
  until then (`SharedPreferences` `minirisu_net_usage`, keys `mobile:YYYY-MM` / `wifi:YYYY-MM`). Download-manager
  downloads (APK updates) are Android's, not counted. `confirmBigDownloadOnMobileData(what)` asks before big downloads
  on mobile data (asset fill, app update); add it to any new big download. Shown in Settings → MINIRisu → 시스템 · 진단.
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
- Unsent input per room (`src/ts/gui/chatDrafts.ts`, tests `chatDrafts.test.ts`, 2026-12-13): the input box text
  (and the translate box) used to live only inside DefaultChatScreen, so leaving the screen threw it away and every
  room shared one box. Each room (`chatRoomKey`, same key as chatReturnSpot) now has its own draft: the screen starts
  with it, every keystroke updates it, opening another room swaps the boxes, and a send clears only the sent room's
  draft (`clearSentInput`, safe if you switch rooms while input scripts run). Kept in memory and in device-only
  localStorage `minirisu_chat_drafts_v1` (not the save file); a keystroke only touches memory, storage is written once
  typing pauses for `PERSIST_IDLE_MS` (1.5 s, pushed back by each key) and right away on unmount / app hidden;
  up to `MAX_DRAFT_ROOMS` rooms, drafts older than `DRAFT_MAX_AGE_MS` dropped on load.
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
  (SafeElement/SafeDocument/SafeMutationObserver pass the plugin name down), direct host nodes tagged with
  `data-minirisu-plugin="<plugin.name>"` are removed automatically (`removePluginDirectHostElements`), and
  `addProvider` / `addRisuScriptHandler` add unload callbacks. V3 shares the pluginV2 registries with V2 plugins, so
  `loadV2Plugin` removes only what V2 plugins registered (`getTrackedV2PluginAPIs`) instead of `clear()`ing providers and handlers.
- Unrestricted plugins (`src/ts/plugins/apiV3/factory.ts`, `v3.svelte.ts`, `pluginSafeClass.ts`, tests
  `unrestrictedPluginDom.test.ts`, 2026-12-15): Jeongmin uses only her own plugins, so every installed plugin runs
  without web-Risu sandbox restrictions (capabilities `unrestrictedPluginDom`, `directHostAccess`, `unrestrictedPluginIpc`):
  - Plugin `<iframe>`s include `allow-same-origin` (+ `allow-forms`, `allow-popups`, `autoplay`) and `UNRESTRICTED_PLUGIN_CSP`
    (`connect-src`, `worker-src`, `script-src` open for `blob:`, `data:`, WebGL/Workers, `asset.localhost` canvas pixel reads).
  - Synchronous 0 ms direct host access via `risuai.getHostDocument()` (`window.parent.document`) and `risuai.getHostWindow()`
    (`window.parent`) for 60 fps `<canvas>`, advanced `<svg>` filters/masks, Web Animations, and native `touchmove`/`pointermove` gestures.
    Tag directly mounted host elements (`<style>`, overlay roots) with `data-minirisu-plugin="<plugin.name>"` so `unloadV3Plugin` removes them cleanly.
  - Existing `SafeDocument` / `SafeElement` (`getRootDocument()`) and `setChatPanel` also run unrestricted: no `DOMPurify` stripping,
    no `x-` attribute prefix requirement (`setAttribute`/`getAttribute`/`removeAttribute`/`hasAttribute`), full `Element`
    wrapping (including `SVGElement` children and `createElementNS`), unrestricted tag/anchor creation, and all DOM event types
    (`touchstart`/`touchmove`/`touchend`/`wheel`/`animationend`, zero-delay `keydown`, serialized touch coordinates & target metadata).
  - All permissions auto-grant (`getPluginPermission` returns `true`), `postPluginChannelMessage` works between any installed plugins
    without requiring `//@allowed-ipc`, and `nativeFetch`/`risuFetch` have no domain blacklist. Database safety guards (never wiping
    `db.plugins` on `setDatabase`/`setDatabaseLite` and preserving `_coldpluginIndex`) remain strictly enforced.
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
- Chat room names (`src/ts/chatNames.ts`, 2026-12-12, Jeongmin's rule): parts of the same story are linked with an
  arrow — "도쿄 생활", "도쿄 생활 ▸ 2", "도쿄 생활 ▸ 3". `nextPartName` gives the next free part; Risu's chat copy
  (`createChatCopyName(…, 'Copy')`) uses it instead of "(Copy)"/"(Copy 2)" ("(Branch)" is left as it was). Old tails
  "(이어서)", "(이어서 n)", "(copy)", "(복사본)", "📋" are what `planChatNameTidy` turns into the arrow form (only tailed
  names change; existing parts keep their numbers). The memory_note plugin's `movedName` follows the same rule in its own
  code (repo ggangye111-commits/memory_notes): change both together.
- Built-in OrganizeGod chat room tab: check chats → 복사 (clipboard = bot chaId + chat id in localStorage
  `minirisu_og_chat_clipboard_v1`, `src/ts/organizeGod/chatClipboard.ts`; the chat is read at paste time and a lazy
  chat is hydrated first), 붙여넣기 in another bot (independent copies: new id, no folder, same name or the next part if
  taken), 이름 꼬리표 정리 (preview, then `planChatNameTidy`).
- Built-in OrganizeGod (`src/ts/organizeGod/organizeGodCore.ts`, `OrganizeGodPanel.svelte`):
  - Hydrates single lazy chats via `hydrateChat` before editing chat lore (never `hydrateAllLazyChats`), exposes full Risu `loreBook` fields with instant dirty tracking, Risu `{ type: 'regex', data }` import/export, visible-list-aware ↑/↓ movement, folder-key-remapping copy/paste, real `processScriptFull` step-trace hook (`onStepTrace`), module conflict inspector, and `[정리의 신 뷰 | 리스 기본 뷰]` toggle in `CharConfig` scripts tab.
  - Regex on/off goes through `setRegexScriptEnabled` (organizeGodCore): disabling stores the original type in
    `customscript.disabledFrom` (saved with the character), so re-enabling after a restart restores
    `editinput`/`editoutput`/`editprocess` instead of guessing `editdisplay`. Use it everywhere (A uses it too).
- Developer persona A (`src/ts/alpha/alphaAssistant.ts`, `AlphaAssistantModal.svelte`): hydrates only the open chat
  (`hydrateChat`) before reading/editing; heavy context (regex details, bot sheet/lore bodies, Spark skin/part id
  catalog) is included only when the question (+ last 2 user turns) is about it (`detectAlphaQueryIntent`) or its
  keywords hit; `maxTokens` 4096–8192 for reasoning models; `[[ACTION:{...}]]` parsed with a brace-depth scanner.
  - What A says on her own lives in `src/ts/alpha/alphaLines.ts` (tests `alphaLines.test.ts`): the speech-bubble
    lines grouped by situation (time of day, weekday, season, solar special dates, coming back after 1/3/7+ days,
    bots replying right now via `onReplyProgress`, cat habits, dev mutterings, tips, closeness, tap streaks) and the
    chat window's first message (`buildAlphaIntroText`). `AlphaGreeting.svelte` and `alphaChatStore` only pass the
    facts in. Add new lines to their group there, not in the UI. Last visit: localStorage
    `minirisu_alpha_last_visit_v1` (visits within 30 min count as one, since home and settings both show the card).
  - Easter eggs in `src/ts/alpha/alphaEasterEggs.ts` (tests `alphaEasterEggs.test.ts`): the last tap-streak line
    makes her hide in her portrait frame (`mood` hiding → peeking → back by herself, or found by a tap), a long press
    pets her (purr wobble; too many pets in one press and she has had enough; the click after a long press is not a
    poke), secret words in the quick-ask bar get her reply instead of a model question (`matchAlphaSecretWord`, exact
    short words only), special clock minutes (00:00, 04:04, 11:11, 12:34, 13:37, 22:22) and 1% rare lines.
    Animations are CSS classes on `.alpha-frame` in `AlphaGreeting.svelte` (both layouts clip the portrait).
  - Checking in on her own: backup reminder after `BACKUP_REMIND_DAYS` (14) days without a local backup
    (`src/ts/drive/backupRecord.ts`, recorded by `SaveLocalBackup`/`SavePartialLocalBackup`; with no record yet it
    counts from the first look, so an update does not say "never backed up"). New errors already show on her card.
    No automatic backups: Jeongmin decided against them (phone storage).
  - Her answer tone (per situation: errors, success, how-to, unknown, tired user, chit-chat; cat habits and dev
    mutterings only now and then) is in `buildAlphaSystemPrompt`.
- Spark tap-to-edit and broken HTML (`sparkEngine.ts`, 2026-12-12): narration lines and dialogue bodies are drawn with
  `dropStrayClosingTags` so a stray `</span>`/`</b>` in the bot's text no longer closes Spark's tappable span early
  (the rest of the line used to fall outside and could not be tapped). `resolveRawTapEditBlock` allows a range when
  `isSafeEditRange` holds: every tag inside that pairs with something in the whole message pairs inside the range;
  tags that pair with nothing (broken fragments) may be edited or deleted. It replaced the old "range alone must be
  balanced" check, which refused every broken fragment.
- Spark bracket rules (`sparkEngine.ts`): identifier-style paired blocks (`[SKIP_RECORD]`, `[skip_record]`,
  `**[TAG]**`) with a `[/TAG]` ahead are left untouched; human-readable headers (`[인상 깊은 장면]`) only skip
  their marker lines so the inside still gets Spark styling; bracketed sentences ending in punctuation
  (`[조용한 정적이 흘렀다.]`) are narration.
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
  - Entry cut-in (part `dailyCutin`, on by default since 2026-12-11): `SparkCutinOverlay.svelte` plays AFTERTONE's own
    cut-in for the bot's cut-in skin (`partSkinMap.dailyCutin ?? skinId`): `src/ts/spark/sparkCutins.svelte.ts` lazy-loads
    `src/ts/spark/cutins/<skinId>.json` (HTML + only the CSS it uses, images in `public/spark-cutins/`) into a fixed,
    click-through stage (z 9995) and closes when its finite animations finish (`waitForCutinAnimations`, cap 4.5 s;
    infinite loops ignored). It starts only when the page is quiet (`waitForQuietMoment`, requestIdleCallback ≤ 2.5 s) after the
    bot screen is built, because SVG stroke animations run on the main thread and froze half-way while the chat was
    being built (Shigaraki's cracks stayed as an afterimage, 2026-12-12). The Google Fonts `@import`s are split off
    (`splitCssImports`) and loaded once as head <link>s (`ensureCutinFonts`, ≤ 1.5 s) before it plays; a cut-in that
    stays > 4 s logs `[Spark cut-in] … stayed …ms`. Spark's own skins without an AFTERTONE pack (star, flower) show the text ribbon. The day is
    recorded only after the first painted frame. Spark settings → 미니리스 화면 · 연출 has "▶ 진입 컷인 미리 보기"
    (`previewSparkCutin`, App.svelte plays it with `preview: true`, nothing recorded).
    The JSON files are generated: re-run `tools/aftertone-cutins` (`npm install`, `node render-cutins.mjs <aftertone
    checkout>`) when an AFTERTONE cut-in changes or a theme is added, and commit the output. Last run 2026-12-11 from
    aftertone `cb4740e`: 36 skins (longest 3.5 s).
  - 38 lazy-loaded compiled skins with 3-way color split (`bg` / `ncolor` / `dcolor`), 18 granular global+per-bot part toggles, raw-slice-verified tap-to-edit (`msg.data`), and 38 theme-specific world packs (topBar, inputBar, inlayFrame, tipBox, botSettings, dailyCutin recorded after mount, touchEffects).
- Built-in Visual Novel Engine v2 (`src/ts/vn/*`, `VisualNovelReaderModal.svelte`, `VnControlDrawer.svelte`, `docs/VN_BOT_GUIDE.md`, 2.5.0):
  - Full-bleed 4-layer stage: crossfading scenery background + 1–3 transparent standing actors (`left`/`center`/`right`, speaker highlight & listener dimming, tucked behind lower dialogue dock) + fullscreen Event CG mode (clears standings when AssetMaid/bot illustrations appear) + Spark-themed dialogue dock with inline `[Choices]` buttons and chat send/continue/reroll bridge (`registerVnChatSender`).
  - Reuses AssetMaid's NovelAI config & `__ASSET_MAID_DATA__` actor appearance tags (`ipariAssetMaidBridge.ts`) for live scenery background generation and chroma-key + despill transparent standing generation; all generated/imported VN assets use the `vn_stage_` prefix protected in `bootstrap.ts` `cleanChunks()`.
  - Dual-deck crossfading BGM engine (`vnAudioEngine.ts`) prioritizing bot `vn_bgm_*` assets with fallback to user-imported shared mood BGM library, plus automatic volume ducking during S2D.TTS playback.
- Chat CSS errors stay visible on purpose: with `returnCSSError` on, one unreadable selector (`// comment` in a bot's
  <style>, `/` in a class) shows "CSS ERROR: …" in place of that <style>. Jeongmin wants it that way (she makes bots and
  finds mistakes by it); a browser-like "drop only that rule" change was tried and reverted on 2026-12-11.
  The error text says where (`src/ts/parser/cssErrorReport.ts`): line inside the <style> and its text, the rule's
  selector (`decodeStyleRule` rethrows selector-parser errors as `CssSelectorError`) and a hint for `//` comments, `/`
  in a class and missing braces; shown as a pre-wrap text <div> (never markup). Tests `parser/tests/cssErrorReport.test.ts`.
- Image compression on export (`src/ts/media/compressImage`): with `imageCompression` on, `compressImage` redraws
  JPEG/PNG/GIF/BMP on a canvas as WEBP, which keeps only one frame, so `isAnimatedImage` (`src/ts/media/imageType.ts`)
  lets animated GIF and APNG through unchanged. WEBP/AVIF were never touched. Bots exported before this fix carry
  frozen emoticons and must be exported again from the original.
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
