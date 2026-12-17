# MINIRisu ↔ 정민의 플러그인 · 봇 연결 목록

미니리스 전용 기능(API, 이벤트, 이름 규칙)을 쓰는 자료와, 각 자료가 기대하는 것.
**미니리스 쪽을 바꾸거나, 아래 자료를 고칠 때는 같은 작업에서 이 표와 상대편 README도 함께 고친다.**
(Claude와 Antigravity가 번갈아 작업하므로, 이 표가 서로를 찾는 지도다.)

| 자료 (저장소) | 쓰는 미니리스 기능 | 필요한 미니리스 | 자료 쪽 기록 |
|---|---|---|---|
| 기억 노트 `memory_note.js` v2.3+ ([memory_notes](https://github.com/ggangye111-commits/memory_notes)) | `setChatLorebook`, `getChatVars`, `patchChatVar` (카드·변수만 저장, 메시지 안 건드림) · 이벤트 `chatSent`, `replyEnded` (대답 중 표시) · `holdKeepAlive` (자동 기록) · `getAssetUrl` (인물 사진) · `runLLMModel` 스트리밍(`ReadableStream`) 응답 호환 · `insertCharReply` 후 `chatOutput` 리스너 연동 · 로어북 `@@unrecursive` / `@@no_recursive_search` 데코레이터 및 `secondkey`(`selective`) 기반 옛 사건 단서 대기·핀 고정(`v2.2+`), 한·일 혼용 인물명 음차 복구 및 사건 본문 참여 인물 키 보강(`v2.3+`) | 0.3.11+ (`insertCharReply` 연동은 1.8.0+) | README "미니리스 연결" / "v2.2·v2.3 개선 내역" |
| 에셋메이드 `AssetMaid.js` r102+ ([asset-maid-mini](https://github.com/ggangye111-commits/asset-maid-mini)) | 채팅 삽화 에셋 이름 규칙 `<bot>.__am__.chat.<uuid>` → 미니리스가 봇 내보내기·공유에서 뺌 (`src/ts/assetMaidAssets.ts`) · `getCharacterDirectory` (봇·그림 목록, 채팅 메시지 없이) · `holdKeepAlive` (분석·생성 요청 중, 끝나고 20초 뒤 풂) · `getAssetUrl` (그림 미리보기를 복사 없이 주소로, 안 그려지면 예전 방식) · `getCharacterAssetsLite` + `setCharacterAssets` + `getCharacterListLite` (feature `characterAssetsWrite`: 삽화·참조 크롭·의상 그림 저장 때 에셋 목록만 읽고 씀, 봇 통째 복사 없음) · `notifyIllustrationBatchSettled` (feature `illustrationBatchSettled`, `0.3.24+`: 전체 삽화 묶음 생성·커밋 완료 시 자동 책갈피 & 새 응답 첫머리 이동 신호; 구버전 에셋메이드도 DOM `0→1+` 감지로 폴백 동작) · 페르소나 고정 읽기 (r96+): `chat.bindedPersona`(챗) → `character.extentions.minirisuDefaultPersonaId`(봇) → 전체 선택, `src/ts/personaBind.ts` `resolveEffectivePersona`와 같은 순서 · 키 비주얼 48종 SVG 장식 & 60fps 인터랙티브 연출 (r102+): `risuai.getHostDocument()` (`directHostAccess` / `unrestrictedPluginDom`, `1.5.0+`, 구 APK에서는 정적 CSS/SVG로 안전 폴백) | 0.3.14+ (배치 신호 0.3.24+, 키 비주얼 인터랙티브 1.5.0+) | `MINIRISU-LINKS.md` |
| S2D.TTS `RisuS2D.TTS.js` 4.3.1+ ([tts](https://github.com/ggangye111-commits/tts)) | `getChatMessages` (번역 기다릴 때 답변 하나만 0.7초마다) · `getCharacterListLite` (봇 이름·chaId) · **내장 스파크 TTS 점 약속**: `x-risu-spark-tts` / `x-risu-spark-tts-who-<FNV1a해시>` / `x-risu-spark-tts-line-<FNV1a해시>` / `x-risu-spark-tts-rows-<줄수>` (`src/ts/spark/sparkEngine.ts`, 원본 `스파크 개인판.js` r070과 동일 지문) | 0.3.22+ | README "미니리스 연결" |
| 프로바이더 매니저 `provider-manager.js` r029+ ([provider-manager-mini](https://github.com/ggangye111-commits/provider-manager-mini)) | `getChatMessages` (멈춘 답장 찾기, 채팅 끝 8개) · `patchMessage` (프리필 빼기) · `insertCharReply` (feature `insertCharReply`: 로그 `채팅에 넣기` 1클릭 즉시 삽입·교체 + 출력문 정규식·트리거·에셋메이드 적용) · `usage-events.v1` IPC 채널로 `anchan_cache_guard`에 `cachedTokens`·`cacheWriteTokens`·`thinkingTokens` 실시간 전달 · 완료 플로팅 알약 상단 중앙 배치(`z-index: 24`) 및 미니리스 패널(`.ag-root`, `.og-root`, `.sp-pastel-root`, `.rs-setting-cont`, `.risu-sidebar-overlay.fixed`, `.am-backdrop`)·서재 모드(`html.minirisu-ebook-mode`) 열림 시 자동 숨김 + 방금 응답 가격(`$`) 표시 & 알약 1탭 `요청 로그` 열기 | 0.3.15+ (r024는 0.3.12+) | `CURRENT_INFO.md` r029 |
| 다이어리로그 `DiaryLog_AFTERTONE.js` r018+ ([diarylog-aftertone](https://github.com/ggangye111-commits/diarylog-aftertone)) | 전용 기능 없음 — 모든 봇 대신 `getCharacterFromIndex`(지금 봇 하나)만 읽도록 고침 · `DEFAULT_KNOWN_PLUGIN_SOURCES`에 원클릭 업데이트 기본 연결 | — | `CURRENT_INFO.md` r018 |
| 정리의 신 `OrganizeGod.js` r011+ ([organize-god](https://github.com/ggangye111-commits/organize-god)) | **MINIRisu 본체 내장 완료** (`src/ts/organizeGod/`). 플러그인판과 함께 켜지 않아도 됨. 플러그인판 유지용 API: `getCharacterDirectory`, `setDatabaseLite({ modules })` | 0.3.12+ | `CURRENT_INFO.md` r011 |
| 에셋의 신 `AssetGod.js` r017+ ([assetgod](https://github.com/ggangye111-commits/assetgod)) | **MINIRisu 본체 내장 완료** (`src/ts/assetGod/`). `extensions.assetGod.folders` 및 `_assetgod_manifest.json` ZIP64 형식 100% 호환. | 0.3.14+ | `CURRENT_INFO.md` r017 |
| 스파크 테마 (내장 `src/ts/spark/`, 구 [spark-theme](https://github.com/ggangye111-commits/spark-theme) 보관 전환) | **MINIRisu 본체 내장 단독 사용** (`스파크 개인판.js` 플러그인 및 `스파크 테마 모듈 개인판.risum`은 사용 중단·보관 전환 완료). `pluginCustomStorage` 원본 키 5종 직결, 에셋 보관용 `스파크 사진 카드` 모듈만 에셋 컨테이너로 유지. | 0.3.16+ | `docs/SPARK_INTEGRATION.md`, `spark-theme` README |
| 이파리 상태창 `v2.4+` ([Ipari_status](https://github.com/ggangye111-commits/Ipari_status)) | 내장 스파크 `computeForeignDisplayClaims` (`src/ts/spark/sparkEngine.ts`)가 상태창 `editdisplay` 속마음 줄(`[… | Speaker: … | …]`)을 보호해 속마음 속 따옴표 분리(`splitInlineDialogue`)와 충돌하지 않게 연동 · `.imh2` / `.imh2-p` `container-type: inline-size` + `overflow-wrap: anywhere`로 긴 일본어 속마음 펼침 시 채팅 폭 팽창 방지 | 0.3.22+ (선행 `\n*` 포함 정규식 코어 클레임 보강은 차기 빌드) | README `v2.4` |
| 채팅 로어 자동요약 r004+ ([lore-summarizer](https://github.com/ggangye111-commits/lore-summarizer)) | `getCharacterListLite` (봇 이름만) · `setChatLorebook` (채팅 로어북만 저장) | 0.3.12+ | `CURRENT_INFO.md` r004 |
| 캐시 감시관 안쨩 (정민판) `anchan-cache-guard.js` v1.3+ ([an-chan-mini](https://github.com/ggangye111-commits/an-chan-mini)) | `getCharacterDirectory` (현재 방 식별 시 캐릭터·에셋 통째 복사 방지) · `getFetchLogs` (비표준 플러그인 URL 안전 파싱 + Tauri·프록시 전 경로 객체 참조 `pipeFetchLog` & `status` 기록) · 플러그인 `iframe` 클립보드 허용(`allow="clipboard-read; clipboard-write"`) · `provider-manager` `usage-events.v1` IPC 구독 실측 캐시 적중률 복구 · `DEFAULT_KNOWN_PLUGIN_SOURCES` 원클릭 업데이트 기본 연결 (`anchan_cache_guard`) | 1.1.0+ (프록시 `pipeFetchLog`·클립보드 `allow`는 1.5.0+) | README "미니리스(`MINIRisu`) 연동 요구 사항" |

## 바꿀 때 주의
- `setCharacterAssets`는 `additionalAssets`만 바꾼다. 항목은 `[이름, 경로, 확장자?]` 배열이고 이름·경로는 글자여야 한다(뒤 칸은 그대로 보관). 에셋메이드는 저장 뒤 `getCharacterAssetsLite`로 다시 읽어 같은지 확인한다 — 이 모양 검사나 반환값을 바꾸면 에셋메이드 삽화 저장이 실패로 보인다.
- `addCharacter`는 `createBlankChar` 기본값을 채우고 겹치는 chaId를 새로 만든다. 그룹은 null. 에셋의 신은 돌려받은 `index`로 봇 목록 요약을 넣는다.
- 기억 노트 2.1의 새 채팅 이름(`movedName`, "이야기 ▸ n")은 미니리스 `src/ts/chatNames.ts`의 `nextPartName`과 같은 규칙이다. 한쪽을 바꾸면 다른 쪽도 같이 바꾼다.
- `setChatLorebook`은 채팅의 `localLore`만 바꾼다. 기억 노트는 여기에 "기억 노트 (자동)" 폴더와 카드를 둔다.
- `replyEnded`는 답장마다 정확히 한 번 와야 한다 (기억 노트가 이걸로 "대답 중"을 푼다). `src/ts/process/replyProgress.ts`의 `endReply`가 빠지면 기억 노트가 멈춘다.
- 에셋메이드 삽화 이름 규칙을 바꾸면 `src/ts/assetMaidAssets.ts`와 에셋메이드를 함께 고친다.
- `getCharacterDirectory`는 채팅에서 `message`, `hypaV2Data`, `hypaV3Data`, `scriptstate`, `localLore`를 뺀다 (`DIRECTORY_CHAT_OMIT`). 에셋메이드가 채팅 안의 다른 값을 쓰기 시작하면 여기를 확인한다.
- `getChatMessages`는 Array.slice처럼 동작한다 (음수 start = 끝에서부터). TTS와 프로바이더 매니저가 `start`(실제 시작 번호)로 메시지 번호를 계산한다.
- 페르소나 고정 저장 위치(`chat.bindedPersona`, `extentions.minirisuDefaultPersonaId`)나 고르는 순서(`resolveEffectivePersona`)를 바꾸면 에셋메이드 `L$e`(삽화에 쓸 페르소나 고르기)도 같이 고친다. 모르면 에셋메이드가 위에서 고른 페르소나로 그림을 그린다.
- `getAssetUrl`이 주는 주소 모양(`http://asset.localhost/...`)이 바뀌면 플러그인 창 CSP `img-src`(factory.ts)에서도 보이는지 확인한다. 에셋메이드 미리보기가 이 주소를 `<img>`로 바로 쓴다.

## 원클릭 GitHub 플러그인 업데이트 (`0.3.22+`, `src/ts/plugins/pluginUpdater.ts`)
- `설정 → 플러그인` 목록의 **[업데이트]** 버튼(및 하단 **[전체 업데이트]** / **[URL로 설치]**)으로 GitHub 최신 `.js`를 내려받아 단건 교체한다.
- 전체 DB 교체 API(`setDatabase`)는 절대 쓰지 않으며, `//@name` 일치 및 `//@api 3.0` 검증 통과 시에만 해당 슬롯(`DBState.db.plugins[i]`)만 교체하고 기존 `enabled` 상태와 `realArg` 사용자 설정값을 그대로 보존한다.
- GitHub 웹 URL(`blob`), `raw.githubusercontent.com` URL, `소유자/저장소:경로.js`(`@브랜치` 생략 시 `main`) 표기를 모두 지원하며, Tauri 네이티브 HTTP + GitHub Contents API(`no-cache`)로 방금 푸시한 커밋을 CDN 지연 없이 받아온다.
- 비공개 저장소용 읽기 토큰(PAT)은 기기 로컬 `localStorage`(`minirisu_github_pat_v1`)에만 저장되어 백업 파일·로그·커밋에 노출되지 않는다.
- 기본 자동 연결 저장소(`DEFAULT_KNOWN_PLUGIN_SOURCES`): `AssetMaid`(`asset-maid-mini`), `memory_note`(`memory_notes`), `provider-manager`(`provider-manager-mini`), `AssetGod v3`(`assetgod`), `godoforganization_v3`(`organize-god`), `DiaryLog`(`diarylog-aftertone`), `RisuS2D.TTS`(`tts`), `snsgod_postman` / `SNSGod`(`snsgod`), `risu_usage_tracker` / `Waifu & Husbando Tracker`(`husband_tracker`), `anchan_cache_guard`(`an-chan-mini`). (`spark-theme` 개인판 플러그인은 내장 스파크 전환으로 사용 중단되어 기본 목록에서 제외.) 펼침 메뉴의 **[주소 변경]**에서 언제든 다른 URL로 바꿀 수 있다.
- 플러그인 탭 진입 시 연결된 저장소의 최신 코드와 설치된 스크립트를 비교(`checkPluginUpdateAvailable`)해 **실제 변경이 있을 때만 `[업데이트]` 버튼이 표시**되며, 이미 최신이거나 업데이트를 마치면 버튼이 사라지고 `최신`으로 바뀐다.
- **업데이트 로그(변경 내역) 보기 (`0.3.24+`)**: 각 플러그인 줄의 **[로그]** 버튼으로 GitHub Commits API(`per_page=8`, `no-cache`, 비공개 저장소는 저장된 PAT 사용)에서 최근 커밋 기록과 미적용 변경을 바로 확인할 수 있으며, 일반 URL은 파일 상단 주석 변경 로그로 자동 폴백한다 (`minirisu_plugin_update_meta_v1`에 마지막 적용 SHA 기록).

## 원클릭 GitHub 모듈·프리셋 업데이트 (`src/ts/contentUpdater.ts`)
- `설정 → 모듈` (`ModuleSettings.svelte`) 및 프리셋 목록 (`botpreset.svelte`) 진입 시 연결된 GitHub 폴더·파일의 최신 버전을 자동 확인해 새 버전이 있을 때만 **[업데이트 vX.Y]** 버튼을 표시한다 (플러그인 업데이터의 기기 로컬 PAT `minirisu_github_pat_v1` 공용 사용).
- **모듈 (`.risum`)**: `readModule`로 바이너리·에셋을 풀고 기존 슬롯의 `id`를 유지한 채 단건 제자리 교체하므로 전역·봇·채팅방 활성화 상태와 채팅 변수(`imh_*` 등)가 그대로 보존된다. 기본 연결: `🌿 이파리 상태창` (`ipari_status` → `ggangye111-commits/Ipari_Status/tree/main/dist`, 접두사 `이파리_상태창_`).
- **프리셋 (`.risup` / `.risupreset` / `.json`)**: 기본 안전 업데이트 모드는 프롬프트·정규식·토글 정의 등 콘텐츠 필드만 새 버전으로 갈아 끼우고 정민의 API 키·모델·온도·토큰 파라미터 설정을 보존한다 (현재 사용 중인 프리셋이면 `setPreset`으로 즉시 반영). 기본 연결: `🌿콜라맛 이파리` (`ggangye111-commits/ipari-prompt/tree/main/managem/build`).
- 어느 모듈·프리셋이든 링크 아이콘(`Link2`)으로 GitHub 폴더/파일 또는 HTTPS 주소를 자유롭게 연결·변경·해제할 수 있다.
