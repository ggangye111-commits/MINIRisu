# MINIRisu ↔ 정민의 플러그인 · 봇 연결 목록

미니리스 전용 기능(API, 이벤트, 이름 규칙)을 쓰는 자료와, 각 자료가 기대하는 것.
**미니리스 쪽을 바꾸거나, 아래 자료를 고칠 때는 같은 작업에서 이 표와 상대편 README도 함께 고친다.**
(Claude와 Antigravity가 번갈아 작업하므로, 이 표가 서로를 찾는 지도다.)

| 자료 (저장소) | 쓰는 미니리스 기능 | 필요한 미니리스 | 자료 쪽 기록 |
|---|---|---|---|
| 기억 노트 `memory_note.js` v1.11.0+ ([memory_notes](https://github.com/ggangye111-commits/memory_notes)) | `setChatLorebook`, `getChatVars`, `patchChatVar` (카드·변수만 저장, 메시지 안 건드림) · 이벤트 `chatSent`, `replyEnded` (대답 중 표시) · `holdKeepAlive` (자동 기록) · `getAssetUrl` (인물 사진) | 0.3.11+ | README "미니리스 연결" |
| 에셋메이드 `AssetMaid.js` ([asset-maid-mini](https://github.com/ggangye111-commits/asset-maid-mini)) | 채팅 삽화 에셋 이름 규칙 `<bot>.__am__.chat.<uuid>` → 미니리스가 봇 내보내기·공유에서 뺌 (`src/ts/assetMaidAssets.ts`) | 0.3.6+ | `MINIRISU-LINKS.md` |

## 바꿀 때 주의
- `setChatLorebook`은 채팅의 `localLore`만 바꾼다. 기억 노트는 여기에 "기억 노트 (자동)" 폴더와 카드를 둔다.
- `replyEnded`는 답장마다 정확히 한 번 와야 한다 (기억 노트가 이걸로 "대답 중"을 푼다). `src/ts/process/replyProgress.ts`의 `endReply`가 빠지면 기억 노트가 멈춘다.
- 에셋메이드 삽화 이름 규칙을 바꾸면 `src/ts/assetMaidAssets.ts`와 에셋메이드를 함께 고친다.
