# MINIRisu 플러그인 · 모듈 · 봇 제작 가이드 (`MINIRISU_DEV_GUIDE.md`)

> **대상**: 정민의 전용 안드로이드 RisuAI 포크 **MINIRisu**(`ggangye111-commits/MINIRisu`, 기준 `v0.3.10+`)용 플러그인, 모듈(`.risum`), 테마, 채팅봇(`.charx`)을 제작·수정하는 AI 에이전트 및 개발자.
>
> 이 문서를 먼저 읽으면 **"웹리스와 무엇이 다른지"**, **"어떤 전용 API와 화면 그리기 기능을 바로 쓸 수 있는지"**, **"없는 기능은 억지 우회 대신 어떻게 MINIRisu에 추가 제안하면 되는지"** 한눈에 파악할 수 있습니다.

---

## 1. 작업 철학 — 웹리스 우회 금지, MINIRisu에 직접 확장

1. **기준 환경은 웹리스가 아니라 MINIRisu다.**
   - 웹리스의 샌드박스·DOMPurify·저장소 제약을 피하려고 지저분한 우회(숨은 주석 밀반입, 0.5초 폴링, `readImage`로 수 MB 복사 등)를 만들지 않는다.
2. **필요한 API·기능이 없으면 자유롭게 제안하고 MINIRisu에 추가한다.**
   - 플러그인·모듈·봇을 만들다가 *"MINIRisu 쪽에 이런 API나 파서 기능이 하나만 있으면 훨씬 깔끔하고 예쁘겠다!"* 싶으면, **억지로 우회하지 말고 먼저 정민에게 아이디어를 쉽게 설명해 허락을 받은 뒤** `src/ts/plugins/apiV3/v3.svelte.ts` · `minirisuPluginBridge.svelte.ts` · `parser.svelte.ts`에 정식 기능으로 추가한다.
   - MINIRisu에 새 API를 추가했으면 **이 문서(`docs/MINIRISU_DEV_GUIDE.md`)도 같은 커밋에서 함께 갱신**한다.
3. **치명 안전 수칙 (DB·플러그인 보호)**
   - 전체 DB를 통째로 덮어쓰는 `setDatabase` / `setDatabaseLite`는 되도록 쓰지 않는다. (MINIRisu가 `plugins` 키 삭제를 막는 안전장치를 두고 있지만, 데이터 경합 방지를 위해 아래 **핀셋 수정 API**를 우선 사용한다.)
   - 비밀 키·토큰·`.env`·서명 키(`*.jks`, `*.keystore`)는 절대 커밋하거나 노출하지 않는다.

---

## 2. 웹리스(공식 RisuAI) vs MINIRisu 핵심 차이 한눈에 보기

| 영역 | 공식 웹리스 (RisuAI Web) | MINIRisu (`v0.3.10+`, Android) | 제작 시 얻는 이점 |
| :--- | :--- | :--- | :--- |
| **플러그인 권한 팝업** | 3일마다·해시 바뀔 때마다 `alertConfirm` 반복 | **설치된 모든 플러그인 자동 승인** (팝업 0회) | 초기화 시 권한 팝업 충돌로 DOM/CSS 주입이 깨지지 않음 |
| **플러그인 화면 그리기 & 호스트 DOM** | `iframe` 격리(`null` origin), `DOMPurify` 강제 삭제, `x-` 속성만 허용, `<svg>` 자식 탐색 불가 | **전면 제한 해제**: `allow-same-origin` + **`risuai.getHostDocument()` 0ms 직접 접근** + `SafeElement` 무검열 HTML/속성/SVG/Canvas 허용 | `<canvas>` 셰이더·스크래치, 고급 SVG 필터(`feTurbulence` 등), 60fps 3D 틸트·인터랙티브 연출 자유 제작 |
| **플러그인 터치·제스처·IPC** | `touchmove`·`wheel` 차단, 키보드 지연, `event.target` 삭제, `//@allowed-ipc` 필수 | **모든 DOM 이벤트 즉시 전달**(터치 좌표·타겟 포함) + **네이티브 이벤트 직접 바인딩** + **무제한 플러그인 IPC** | 모바일 스와이프·문지르기·드래그 위젯 및 플러그인 간 연동 즉시 구현 |
| **플러그인 창 모드** | `fullscreen` 단일 모드, 뒤로가기 미연동 | **`fullscreen` / `sheet`(바텀시트) / `popup` 지원** + **안드로이드 뒤로가기 자동 닫기** | 작은 설정·요약 창을 반창/팝업으로 쾌적하게 띄움 |
| **DB 읽기·수정** | `getDatabase` 전체 복사(느림·OOM), `setCharacter` 통째 덮어쓰기 | **`getCharacterListLite` + 핀셋 수정(`patchMessage`, `patchChatVar`, `upsertLorebookEntry`)** | 지연 로딩된 채팅을 깨우지 않고 0.01초 만에 안전하게 1칸만 수정 |
| **에셋 이미지 표시** | `readImage`로 바이트 복사 후 Blob 생성 (메모리 폭탄) | **`getAssetUrl(path)` / `getCharacterAssetsLite(idx)`** (`asset.localhost` 직통 URL) | **추가 RAM 0바이트**로 수천 장 에셋·삽화 즉시 렌더링 |
| **실시간 이벤트** | 없음 (0.5초마다 DOM/DB 폴링) | **`addMinirisuEventListener('roomChanged' \| 'messageUpdated' ...)`** | 방 이동·메시지 변경 시 즉시 반응, 배터리·RAM 절약 |
| **프로바이더 모델 호출** | `pluginmodel:::` 메인/보조 모델 호출 차단 | **`runLLMModel` / `sendChat`에서 프로바이더 플러그인 모델 기본 허용** | 에셋메이드·기억 노트·TTS가 프로바이더 매니저 프록시를 바로 사용 |
| **채팅 HTML/SVG** | SVG·`data-*` 대부분 제거 | **인라인 `<svg>` 도형·그라데이션·필터 + `data-*` 속성 허용** | 봇·모듈·상태창·테마에서 선명한 벡터 아이콘·장식 자유 제작 |
| **채팅 CSS (`<style>`)** | `@adobe/css-tools`가 구글 폰트 `;` 자름, `@property`·중첩 CSS 시 `<style>` 통째 삭제, `* { font-family }` 강제 | **구글 폰트 `;` 자동 보호, `@property` 유지, 최신 CSS 폴백 보존, `font-family` 정상 상속** | 최신 CSS 애니메이션·커스텀 폰트가 깨지지 않고 자연스럽게 적용 |
| **채팅 이미지 저장/줌** | WebView 기본 꾹 누르기 메뉴 없음 | **사진 꾹 누르기 → 0초 초경량 줌인 + 네이티브 무손실 원본 복사 (`Download`)** | NAI PNG 메타데이터 100% 보존. 플러그인은 짧은 탭(클릭)만 쓰면 충돌 없음 |
| **동시 채팅 안전** | 백그라운드 응답 중 다른 방 가면 방 번호 꼬임 | **`workingCharIndex` / `workingChatIndex` + 순차 전송 대기열** | `getCurrentCharacterIndex()` 등이 응답 중인 실제 방을 정확히 가리킴 |
| **초기 채팅 표시 수** | 30개 한꺼번에 렌더링 | **모바일 기본 6개 렌더링** (위로 스크롤 시 6개씩 자동 로드) | DOM이 가벼움. 단, 플러그인은 화면에 최근 6개만 마운트돼 있을 수 있음을 전제할 것 |

---

## 3. MINIRisu 전용 플러그인 API v3 레퍼런스

모든 메서드는 `risuai.*`에서 비동기(`await`)로 호출합니다. 먼저 기능 지원 여부를 확인해 두면 웹리스 호환 코드도 깔끔하게 분기할 수 있습니다.

### 3.1 기능 감지 (`getMinirisuCapabilities`)
```js
const caps = typeof risuai.getMinirisuCapabilities === 'function'
  ? await risuai.getMinirisuCapabilities()
  : null;
const isMinirisu = caps?.app === 'MINIRisu';
```
반환값 예시:
```json
{
  "app": "MINIRisu",
  "apiExtensionVersion": 1,
  "features": [
    "autoPermissions",
    "containerSheetPopup",
    "containerBackKey",
    "characterListLite",
    "characterAssetsLite",
    "assetUrl",
    "surgicalPatch",
    "realtimeEvents",
    "providerModelAllowed",
    "keepAliveHold",
    "chatLorebookReplace",
    "replyEndedEvent",
    "characterDirectory",
    "chatMessageSlice",
    "characterAssetsWrite",
    "addCharacter",
    "insertCharReply",
    "illustrationBatchSettled",
    "unrestrictedPluginDom",
    "directHostAccess",
    "unrestrictedPluginIpc"
  ]
}
```

### 3.2 창 표시 모드 (`showContainer` + 뒤로가기 자동 연동)
```js
await risuai.showContainer('sheet');      // 모바일 바텀시트 (하단 74vh, 배경 탭·뒤로가기 닫기)
await risuai.showContainer('popup');      // 중앙 둥근 팝업 (배경 탭·뒤로가기 닫기)
await risuai.showContainer('fullscreen'); // 전체 화면 (뒤로가기 닫기 지원)
await risuai.hideContainer();
```

### 3.3 초경량 목록·에셋 읽기 (`0ms` / 지연 채팅 깨우지 않음)
```js
// 전체 캐릭터 요약 목록 (채팅 본문을 메모리에 올리지 않음)
const chars = await risuai.getCharacterListLite();
// [{ index, chaId, name, type, image, trashTime, chatCount, chatPage, lastInteraction }, ...]

// 모든 캐릭터 정보 (로어북·에셋·설정 포함) — 단, 채팅은 메시지·하이파·변수·채팅 로어북 없이
// getDatabase(['characters'])는 모든 채팅 메시지를 복사하고 내려 둔 채팅까지 다시 불러와서 무겁다. 메시지가 필요 없으면 이걸 쓴다.
const directory = await risuai.getCharacterDirectory();

// 특정 캐릭터의 에셋 목록만 읽기
const assets = await risuai.getCharacterAssetsLite(charIndex);
// { chaId, name, type, image, additionalAssets, emotionImages }

// AppData 에셋 경로를 즉시 렌더링 가능한 URL로 변환 (readImage 복사 불필요!)
const imgUrl = await risuai.getAssetUrl(assets.additionalAssets[0][1]);
```

### 3.4 핀셋 수정 API (통째 덮어쓰기 금지!)
```js
// 1) 특정 메시지 1개만 안전하게 수정 (허용 필드: data, disabled, role, saying, time, name, generationInfo, isComment)
await risuai.patchMessage(charIndex, chatIndex, msgIndex, { data: newText });

// 1-1) 메시지 몇 개만 읽기 (Array.slice와 같음, 음수면 끝에서부터). getChatFromIndex는 채팅 전체를 복사하므로
//      메시지 하나를 반복해서 확인할 때(번역 기다리기 등)는 이걸 쓴다.
const { chatId, length, start, messages } = await risuai.getChatMessages(charIndex, chatIndex, -5);

// 2) 채팅 변수(scriptstate) 읽기 & 1개만 수정 (접두사 '$' 자동 처리, null/undefined면 삭제)
const vars = await risuai.getChatVars(charIndex, chatIndex);
await risuai.patchChatVar(charIndex, chatIndex, 'mood', 'happy');

// 2-1) 채팅 로어북만 통째로 바꾸기 (메시지는 안 건드림). 채팅 id가 다르면 false
//      예: 기억 노트처럼 자기 카드 폴더를 채팅 로어북에 두는 플러그인. setChatToIndex 대신 쓴다.
await risuai.setChatLorebook(charIndex, chatIndex, newLocalLore, expectedChatId);

// 2-2) 봇의 추가 에셋 목록(additionalAssets)만 바꾸기 (feature "characterAssetsWrite").
//      채팅은 읽지도 복사하지도 않는다. 항목은 [이름, 경로, 확장자] (이름·경로는 글자). chaId가 다르거나 모양이 틀리면 false.
//      getCharacter/setCharacter로 봇을 통째로 읽고 쓰면 모든 채팅(내려 둔 채팅까지)이 복사되어 폰이 꺼질 수 있다.
const ok = await risuai.setCharacterAssets(charIndex, [['그림이름', 'assets/abc.png', 'png']], expectedChaId);

// 2-3) 새 봇 하나 추가 (feature "addCharacter"). 앱 기본값으로 빈 칸을 채우고, 겹치는 chaId는 새로 만든다.
//      getDatabase(['characters'])를 받아 push한 뒤 characters 칸을 통째로 쓰지 말 것. 그룹은 안 된다(null).
const { index, chaId } = await risuai.addCharacter({ name: '새 봇', globalLore: [] });

// 3) 로어북 1칸 추가 또는 갱신 (comment 우선 일치, 없으면 key 일치로 덮어쓰기; 없으면 새 항목 추가)
await risuai.upsertLorebookEntry(
  'chat', // 'chat' | 'character'
  { characterIndex: charIndex, chatIndex },
  { comment: '현재 상황 메모', key: 'status_memo', content: '...', alwaysActive: true }
);
```

### 3.5 실시간 이벤트 구독 (폴링 대체)
```js
const subId = await risuai.addMinirisuEventListener('roomChanged', (ev) => {
  // ev = { characterIndex, chatIndex, chaId, chatId }
  console.log('방 이동:', ev);
});

// 해제 (플러그인 언로드 시 자동 정리됨)
await risuai.removeMinirisuEventListener(subId);
```

| 이벤트 | 언제 울리나 | 받는 값 |
| :--- | :--- | :--- |
| `roomChanged` | 화면의 봇·채팅방이 바뀔 때 | `{ characterIndex, chatIndex, chaId, chatId }` |
| `chatSent` | 봇 답장 요청이 시작될 때 (프롬프트 미리보기는 제외) | `{ characterIndex, chatIndex }` |
| `streamingTick` | 스트리밍으로 답장 글자가 들어오는 동안 (한 방당 최대 0.2초에 1번, 끝나기 직전 마지막 1번은 꼭 옴) | `{ characterIndex, chatIndex, messageIndex, length }` |
| `messageUpdated` | ① 봇 답장이 **완성됐을 때** `source: 'reply'` ② 플러그인이 `patchMessage`로 고쳤을 때 `source: 'plugin'` | `{ characterIndex, chatIndex, messageIndex, source }` |
| `replyEnded` | 답장 하나가 **끝날 때마다 한 번** (도착·실패·멈춤 모두) | `{ characterIndex, chatIndex, messageIndex, outcome: 'done' \| 'failed' \| 'aborted' }` |

- 답장이 실패하거나 중단되면 `messageUpdated`(`source: 'reply'`)는 오지 않습니다. "답장 중" 표시를 풀 때는 `replyEnded`를 쓰세요 (웹리스처럼 실패 때 영원히 기다리지 않음).
- 동시 채팅 중엔 화면에 없는 방의 이벤트도 옵니다. 항상 `characterIndex`/`chatIndex`로 어느 방인지 확인하세요.
- 이 이벤트들은 `src/ts/process/replyProgress.ts` 한 곳의 기록에서 나옵니다. 답장 진행에 반응하는 새 기능이 필요하면 거기에 연결하세요.

### 3.4-1 다른 플러그인을 넣어도 내 플러그인은 계속 돈다
- 웹리스는 플러그인 하나를 넣거나, 켜거나, 끄거나, 지우면 **모든 플러그인을 껐다 다시 켠다.** 그래서 답장을 받는 중이면 프로바이더 플러그인이 끊긴다.
- 미니리스는 **바뀐 플러그인만** 다시 켠다. 내 플러그인은 코드(`script`)·선언한 인자(`//@arg`)·API 버전·`allowedIPC`가 바뀔 때만 다시 시작한다.
  인자 **값**(`setArg`/설정 화면)이 바뀌어도 다시 시작하지 않으니, 인자는 쓸 때마다 `getArg`로 읽는다.
- 그래서 "다시 시작하면 초기화되겠지"에 기대지 말 것. 등록한 것(프로바이더, 화면 바꾸기 함수, 리플레이서, 채팅 리스너, 화면 이벤트)은
  플러그인이 꺼질 때 미니리스가 그 플러그인 것만 치운다. 직접 만든 화면 요소·타이머는 `onUnload`에서 치운다.

### 3.5-1 백그라운드 작업 유지 (`holdKeepAlive`)
리스를 닫아 둔 사이에 플러그인이 일을 하면(삽화·TTS·요약), 안드로이드가 네트워크를 끊을 수 있습니다. 일하는 동안 유지 장치를 잡아 두세요.
```js
const id = await risuai.holdKeepAlive('삽화 그리는 중…', 5 * 60_000); // 알림 글자, 시간 제한(ms, 기본 10분, 최대 30분)
try {
  await risuai.updateKeepAlive(id, '삽화 2/3 그리는 중…');           // 글자 바꾸기 (세 번째 인자로 시간 제한 연장)
  // ... 작업 ...
} finally {
  await risuai.releaseKeepAlive(id);                                   // 꼭 풀기 (안 풀어도 시간 제한·플러그인 종료 때 자동으로 풀림)
}
```
- ⚠️ **안드로이드 12+는 앱이 꺼져 있을 때 유지 장치를 *새로* 켜는 걸 막습니다.** 그래서 이미 켜져 있을 때 잡아야 합니다:
  - 가장 확실: `chatSent` 때 잡고, 일이 끝나면 풀기.
  - 또는 `messageUpdated`(`source: 'reply'`)를 받자마자 잡기 — 답장이 끝나도 유지 장치가 **10초** 더 켜져 있어서(`REPLY_HANDOFF_MS`) 그 사이에 이어받을 수 있습니다.
- 알림에는 가장 최근에 바뀐 작업의 글자가 보입니다. 웹리스·데스크톱에서는 `''`를 돌려주고 아무 일도 하지 않습니다.
- 코드: `src/ts/android/keepAlive.ts`, `MainActivity.KeepAlive`.

### 3.6 프로바이더 매니저 모델 호출
- `risuai.runLLMModel({ mode: 'otherAx', messages })`는 MINIRisu에서 기본적으로 `allowPlugins: true`로 동작해 프로바이더 매니저 모델을 바로 호출할 수 있습니다. (명시적으로 막고 싶을 때만 `allowPlugins: false` 전달)
- `risuai.sendChat(message)`도 메인 모델이 `pluginmodel:::`이어도 차단되지 않습니다.

### 3.7 무제한 화면 그리기 & 0ms 호스트 직접 접근 (`directHostAccess` / `unrestrictedPluginDom`)

MINIRisu는 정민의 전용 앱이므로 설치된 **모든 플러그인에 웹리스의 샌드박스·DOM·CSP·이벤트·IPC 제한이 완전히 해제**되어 있습니다.

#### ① 0ms 동기식 본체 DOM 직접 그리기 (`risuai.getHostDocument()` / `window.parent.document`)
플러그인 `iframe`에 `allow-same-origin`과 개방형 CSP(`blob:`, `data:`, Worker, WebGL, `asset.localhost` 이미지 픽셀 읽기 허용)가 적용되어 있어, `postMessage` 비동기 왕복 없이 본체 화면에 `<canvas>`, 고급 `<svg>` 필터(`feTurbulence`, `feDisplacementMap` 등), Web Animations API, 모바일 `touchmove` / `pointermove` 60fps 인터랙션(3D 홀로그램 카드 틸트, 스크래치/김 서림 닦기, 파티클 등)을 직접 그릴 수 있습니다.

- 본체 `document`에 직접 스타일이나 오버레이 루트를 붙일 때는 **`data-minirisu-plugin="<플러그인 //@name>"`** 속성을 달아 두세요. 플러그인이 업데이트되거나 꺼질 때 MINIRisu가 자동으로 깨끗하게 제거해 줍니다.

```js
const hostDoc = typeof risuai.getHostDocument === 'function'
  ? risuai.getHostDocument()
  : window.parent?.document;

if (hostDoc) {
  // 1) 전역 스타일 주입 (언로드 시 자동 정리됨)
  const style = hostDoc.createElement('style');
  style.setAttribute('data-minirisu-plugin', 'AssetMaid');
  style.textContent = `.am-kv-holo { will-change: transform; }`;
  hostDoc.head.appendChild(style);

  // 2) 네이티브 Touch / Pointer / Canvas 60fps 연출 직접 연결
  const onPointerMove = (e) => {
    const card = e.target?.closest?.('.am-kv-holo');
    if (!card) return;
    const rect = card.getBoundingClientRect();
    const rx = ((e.clientY - rect.top) / rect.height - 0.5) * -16;
    const ry = ((e.clientX - rect.left) / rect.width - 0.5) * 16;
    card.style.setProperty('--tilt-x', `${rx.toFixed(2)}deg`);
    card.style.setProperty('--tilt-y', `${ry.toFixed(2)}deg`);
  };
  hostDoc.addEventListener('pointermove', onPointerMove, { passive: true });
  await risuai.onUnload(() => hostDoc.removeEventListener('pointermove', onPointerMove));
}
```

#### ② 기존 `getRootDocument()` (`SafeElement`) 및 IPC 제한도 전면 해제
기존 API v3 방식으로 작성된 플러그인도 코드를 고치지 않고 즉시 제한 해제 혜택을 받습니다:
- **`DOMPurify` 검열 제거**: `element.setInnerHTML(...)`, `setOuterHTML(...)`, `risuai.setChatPanel(...)`에서 고급 `<svg>` 필터·마스크·`<canvas>`·`<audio>`·커스텀 태그·속성이 잘리지 않고 원형 그대로 들어갑니다.
- **모든 속성 허용**: `setAttribute` / `getAttribute` / `removeAttribute` / `hasAttribute`에서 `x-` 접두사 강제가 사라져 `data-*`, `aria-*`, `viewBox`, `d`, `role` 등 모든 속성을 바로 읽고 쓸 수 있으며, CSS 변수(`setStyle('--my-var', '1')`)도 지원합니다.
- **SVG 자식 탐색 및 생성 지원**: `querySelector` / `querySelectorAll` / `getChildren`이 `HTMLElement`뿐 아니라 `SVGElement`도 정상 반환하며, `doc.createElementNS('http://www.w3.org/2000/svg', 'svg')` 및 커스텀 태그·`blob:` 링크 생성을 모두 허용합니다.
- **모든 DOM 이벤트 무지연 허용**: 차단되던 `touchstart`, `touchmove`, `touchend`, `wheel`, `animationend`, `transitionend` 등이 모두 열렸고, 키보드 랜덤 지연이 제거되었으며, 이벤트 객체에 터치 좌표(`touches`, `changedTouches`)와 타겟 식별 정보(`targetTag`, `targetId`, `targetClass`, `targetDataset`)가 함께 전달됩니다.
- **무제한 플러그인 간 IPC (`unrestrictedPluginIpc`)**: 양쪽 스크립트에 `//@allowed-ipc` 헤더를 선언하지 않아도 설치된 모든 플러그인끼리 `postPluginChannelMessage` / `addPluginChannelListener`로 바로 통신할 수 있습니다.
- ⚠️ **유지되는 유일한 안전장치 (DB·플러그인 보호)**: 실수로 모든 플러그인이 날아가는 사고를 막기 위해 `setDatabase` / `setDatabaseLite` 호출 시 `plugins` 목록 삭제 방지 및 `_coldpluginIndex` 보존 안전벨트는 그대로 유지됩니다.

---

## 4. 봇 · 모듈 · 테마 화면 그리기(HTML / CSS / SVG) 가이드

1. **인라인 `<svg>` 적극 활용 가능**
   - `svg`, `path`, `circle`, `ellipse`, `rect`, `line`, `polyline`, `polygon`, `g`, `defs`, `linearGradient`, `radialGradient`, `stop`, `clipPath`, `mask`, `use`, `symbol`, `text`, `tspan`, `filter`, `feGaussianBlur`, `feDropShadow` 및 주요 SVG 속성이 모두 허용됩니다.
   - `data-*` 속성도 `ALLOW_DATA_ATTR: true`로 보존됩니다.
2. **모던 CSS & 웹폰트 안전 지원**
   - `@import url('https://fonts.googleapis.com/css2?family=...:wght@400;500;600&display=swap');`의 `;`가 자동으로 `%3B` 보호되어 글꼴 주소가 잘리지 않습니다.
   - `@property --var { ... }` 블록이 파서에서 지워지지 않고 유지됩니다.
   - `styles.css`의 전체 글꼴 강제(`* { font-family }`)가 제거되어 `html, body` 상속 방식으로 동작하므로, 테마/상태창 컨테이너에 `font-family`를 지정하면 내부 문단·버튼에 자연스럽게 상속됩니다.
3. **여전히 주의할 점**
   - 채팅 본문 클래스는 RisuAI 기본 규칙상 `x-risu-` 접두사가 붙고, `<style>` 선택자는 `.chattext ` 아래로 스코핑됩니다. (스파크 테마처럼 앱 기본 기능으로 편입되는 기능은 이 제약을 전혀 받지 않습니다.)
   - 모바일 기본 초기 렌더링 대화 수는 **6개**입니다. DOM에 없는 옛날 메시지는 `getChatFromIndex` 또는 `patchMessage`로 데이터 레벨에서 다루세요.
   - 봇의 **배경 HTML에도 화면 정규식(editdisplay)이 그대로 돕니다**(`ParseMarkdown(..., 'back')`). 줄 모양을 잡는 정규식(`▷ …`, `● …`처럼 기호로 시작하는 줄)은 `^…$` + `gm` 플래그로 줄 맨 앞에 묶어 두고, 배경 `<style>` 주석에 그 기호를 쓰지 마세요. 정규식이 주석 안을 바꿔 `*/`가 사라지면 `CSS ERROR: Unexpected '/'`가 납니다(2026-12-11 RFA 봇).
4. **움직이는 이모티콘(GIF·APNG)**
   - 봇·모듈을 내보낼 때 "이미지 압축"이 켜져 있으면 그림을 WEBP로 다시 그리는데, 움직이는 GIF·APNG는 이제 압축하지 않고 그대로 넣습니다(다음 빌드부터, `isAnimatedImage`). 그 전 빌드에서 압축을 켜고 내보낸 파일은 GIF가 첫 장면만 남은 WEBP라서, 원본 봇에서 다시 내보내야 움직입니다.

---

## 5. MINIRisu 내장 UI와의 공존 규칙 (화면 겹침 방지)

새 플러그인 UI·플로팅 버튼을 배치할 때 아래 MINIRisu 기본 요소와 겹치지 않게 피하세요:
- **오른쪽 상단 (`top: 12px~85px, right: 12px`)**: 프로바이더 매니저 상태 팝업 자리.
- **오른쪽 벽 상단 아래 (`top: 108px, right: 2px`)**: MINIRisu **읽던 자리 꽃 책갈피** 아이콘 (`24×24px`, 패딩 없음).
- **오른쪽 벽 중앙**: MINIRisu **네비의 신 점 4개** (`ChatNavigator.svelte`).
- **채팅 이미지 터치 규칙**:
  - **짧은 탭(클릭)**: 플러그인 자유 사용 (예: Asset Maid 재생성 버튼).
  - **길게 누르기(0.42초)**: MINIRisu 초경량 줌인 & 무손실 원본 저장(`ImageQuickZoom.svelte`)이 사용.
- **에셋메이드 삽화 네이밍 규칙**: `<bot>.__am__.chat.<uuid>` 패턴의 에셋은 MINIRisu가 봇 내보내기·공유에서 자동 제외합니다(`src/ts/assetMaidAssets.ts`).

---

## 6. MINIRisu에 새 API를 추가하고 싶을 때 체크리스트

자료(플러그인·모듈·봇) 제작 중 새 API가 필요해지면:
1. 정민에게 *"이 기능은 MINIRisu에 `risuai.xxx()` 하나만 열어 두면 훨씬 깔끔하고 빠르게 만들 수 있어! 추가해도 될까?"* 하고 쉽게 설명해 허락을 받는다.
2. `src/ts/plugins/apiV3/minirisuPluginBridge.svelte.ts`와 `src/ts/plugins/apiV3/v3.svelte.ts`에 추가하고 `getMinirisuCapabilities().features`에 기능명을 등록한다.
3. 단위 테스트(`src/ts/plugins/apiV3/minirisuPluginBridge.test.ts`)를 추가해 `vitest` + `tauribuild`를 검증한다.
4. **이 문서(`docs/MINIRISU_DEV_GUIDE.md`)의 2·3장을 같은 커밋에서 함께 갱신**한다.
