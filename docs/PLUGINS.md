# MINIRisu ↔ 정민의 플러그인 · 봇 연결 목록

미니리스 전용 기능(API, 이벤트, 이름 규칙)을 쓰는 자료와, 각 자료가 기대하는 것.
**미니리스 쪽을 바꾸거나, 아래 자료를 고칠 때는 같은 작업에서 이 표와 상대편 README도 함께 고친다.**
(Claude와 Antigravity가 번갈아 작업하므로, 이 표가 서로를 찾는 지도다.)

| 자료 (저장소) | 쓰는 미니리스 기능 | 필요한 미니리스 | 자료 쪽 기록 |
|---|---|---|---|
| 기억 노트 `memory_note.js` v1.11.0+ ([memory_notes](https://github.com/ggangye111-commits/memory_notes)) | `setChatLorebook`, `getChatVars`, `patchChatVar` (카드·변수만 저장, 메시지 안 건드림) · 이벤트 `chatSent`, `replyEnded` (대답 중 표시) · `holdKeepAlive` (자동 기록) · `getAssetUrl` (인물 사진) | 0.3.11+ | README "미니리스 연결" |
| 에셋메이드 `AssetMaid.js` r91+ ([asset-maid-mini](https://github.com/ggangye111-commits/asset-maid-mini)) | 채팅 삽화 에셋 이름 규칙 `<bot>.__am__.chat.<uuid>` → 미니리스가 봇 내보내기·공유에서 뺌 (`src/ts/assetMaidAssets.ts`) · `getCharacterDirectory` (봇·그림 목록, 채팅 메시지 없이) · `holdKeepAlive` (분석·생성 요청 중, 끝나고 20초 뒤 풂) · `getAssetUrl` (그림 미리보기를 복사 없이 주소로, 안 그려지면 예전 방식) · `getCharacterAssetsLite` + `setCharacterAssets` + `getCharacterListLite` (feature `characterAssetsWrite`: 삽화·참조 크롭·의상 그림 저장 때 에셋 목록만 읽고 씀, 봇 통째 복사 없음) | 0.3.14+ (r84~r90은 0.3.12+, 유지 장치만은 0.3.11+) | `MINIRISU-LINKS.md` |
| S2D.TTS `RisuS2D.TTS.js` 4.3.1+ ([tts](https://github.com/ggangye111-commits/tts)) | `getChatMessages` (번역 기다릴 때 답변 하나만 0.7초마다) · `getCharacterListLite` (봇 이름·chaId) · **내장 스파크 TTS 점 약속**: `x-risu-spark-tts` / `x-risu-spark-tts-who-<화자>` (`src/ts/spark/sparkEngine.ts`) | 0.3.12+ | README "미니리스 연결" |
| 프로바이더 매니저 `provider-manager.js` r025+ ([provider-manager-mini](https://github.com/ggangye111-commits/provider-manager-mini)) | `getChatMessages` (멈춘 답장 찾기, 채팅 끝 8개) · `patchMessage` (프리필 빼기) · `insertCharReply` (feature `insertCharReply`: 로그 `채팅에 넣기` 1클릭 즉시 삽입·교체 + 출력문 정규식·트리거·에셋메이드 적용) | 0.3.15+ (r024는 0.3.12+) | `CURRENT_INFO.md` r025 |
| 다이어리로그 `DiaryLog_AFTERTONE.js` r017+ ([diarylog-aftertone](https://github.com/ggangye111-commits/diarylog-aftertone)) | 전용 기능 없음 — 모든 봇 대신 `getCharacterFromIndex`(지금 봇 하나)만 읽도록 고침 | — | `CURRENT_INFO.md` r017 |
| 정리의 신 `OrganizeGod.js` r011+ ([organize-god](https://github.com/ggangye111-commits/organize-god)) | **MINIRisu 본체 내장 완료** (`src/ts/organizeGod/`). 플러그인판과 함께 켜지 않아도 됨. 플러그인판 유지용 API: `getCharacterDirectory`, `setDatabaseLite({ modules })` | 0.3.12+ | `CURRENT_INFO.md` r011 |
| 에셋의 신 `AssetGod.js` r017+ ([assetgod](https://github.com/ggangye111-commits/assetgod)) | **MINIRisu 본체 내장 완료** (`src/ts/assetGod/`). `extensions.assetGod.folders` 및 `_assetgod_manifest.json` ZIP64 형식 100% 호환. | 0.3.14+ | `CURRENT_INFO.md` r017 |
| 스파크 테마 `스파크 개인판.js` r070+ ([spark-theme](https://github.com/ggangye111-commits/spark-theme)) | **MINIRisu 본체 내장 완료** (`src/ts/spark/`). `pluginCustomStorage` 원본 키 5종 직결. 옛 스파크 플러그인·레이아웃 모듈은 내장판과 중복되므로 끄고, 에셋 보관용 `스파크 사진 카드` 모듈은 켜 둔 채 유지. | 0.3.16+ | `docs/SPARK_INTEGRATION.md` |
| 채팅 로어 자동요약 r004+ ([lore-summarizer](https://github.com/ggangye111-commits/lore-summarizer)) | `getCharacterListLite` (봇 이름만) · `setChatLorebook` (채팅 로어북만 저장) | 0.3.12+ | `CURRENT_INFO.md` r004 |

## 바꿀 때 주의
- `setCharacterAssets`는 `additionalAssets`만 바꾼다. 항목은 `[이름, 경로, 확장자?]` 배열이고 이름·경로는 글자여야 한다(뒤 칸은 그대로 보관). 에셋메이드는 저장 뒤 `getCharacterAssetsLite`로 다시 읽어 같은지 확인한다 — 이 모양 검사나 반환값을 바꾸면 에셋메이드 삽화 저장이 실패로 보인다.
- `addCharacter`는 `createBlankChar` 기본값을 채우고 겹치는 chaId를 새로 만든다. 그룹은 null. 에셋의 신은 돌려받은 `index`로 봇 목록 요약을 넣는다.
- `setChatLorebook`은 채팅의 `localLore`만 바꾼다. 기억 노트는 여기에 "기억 노트 (자동)" 폴더와 카드를 둔다.
- `replyEnded`는 답장마다 정확히 한 번 와야 한다 (기억 노트가 이걸로 "대답 중"을 푼다). `src/ts/process/replyProgress.ts`의 `endReply`가 빠지면 기억 노트가 멈춘다.
- 에셋메이드 삽화 이름 규칙을 바꾸면 `src/ts/assetMaidAssets.ts`와 에셋메이드를 함께 고친다.
- `getCharacterDirectory`는 채팅에서 `message`, `hypaV2Data`, `hypaV3Data`, `scriptstate`, `localLore`를 뺀다 (`DIRECTORY_CHAT_OMIT`). 에셋메이드가 채팅 안의 다른 값을 쓰기 시작하면 여기를 확인한다.
- `getChatMessages`는 Array.slice처럼 동작한다 (음수 start = 끝에서부터). TTS와 프로바이더 매니저가 `start`(실제 시작 번호)로 메시지 번호를 계산한다.
- `getAssetUrl`이 주는 주소 모양(`http://asset.localhost/...`)이 바뀌면 플러그인 창 CSP `img-src`(factory.ts)에서도 보이는지 확인한다. 에셋메이드 미리보기가 이 주소를 `<img>`로 바로 쓴다.
