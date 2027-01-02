# MINIRisu 미연시 엔진 v2 — 봇 제작 연동 가이드 (`VN Protocol v1`)

MINIRisu의 풀 플레이 미연시 모드와 100% 연동되는 `.charx` 채팅봇을 제작할 때 참고하는 표준 규격서입니다.
기존 일반 봇(태그·전용 에셋이 없는 봇)도 `[Scene|...]` · 스파크 화자 · 에셋메이드 삽화 · NAI 즉석 생성을 통해 자동 호환되며, 아래 규격을 적용하면 **전용 투명 스탠딩 · 전용 배경 · 이벤트 CG · 전용 브금 · 화면 FX**까지 정확하게 연출됩니다.

---

## 1. 봇 에셋 네이밍 규칙 (`additionalAssets` / `AssetGod`)

봇 카드의 추가 에셋(또는 `AssetGod` 폴더)에 아래 접두사 또는 폴더 경로로 넣으면 미니리스가 자동으로 분류합니다. (안드로이드 호환을 위해 파일명은 영문 소문자·숫자·`_` 권장)

| 종류 | 접두사 규칙 | 폴더 규칙 | 예시 |
| :--- | :--- | :--- | :--- |
| **투명 스탠딩** | `vn_char_<캐릭터>_<표정>.png`<br>`vn_char_<캐릭터>_<의상>_<표정>.png` | `vn/standing/<캐릭터>/<표정>.png`<br>`vn/standing/<캐릭터>/<의상>/<표정>.png` | `vn_char_kazuki_smile.png`<br>`vn_char_kazuki_suit_angry.png` |
| **배경 (BG)** | `vn_bg_<장소>.png`<br>`vn_bg_<장소>_<시간대>.png` | `vn/bg/<장소>_<시간대>.png` | `vn_bg_rooftop_sunset.png`<br>`vn_bg_bedroom_night.png` |
| **이벤트 CG** | `vn_cg_<장면ID>.png` | `vn/cg/<장면ID>.png` | `vn_cg_confession_rain.png` |
| **전용 BGM** | `vn_bgm_<트랙ID>.mp3` (`.ogg`, `.m4a`, `.wav`) | `vn/bgm/<트랙ID>.mp3` | `vn_bgm_daily.mp3`<br>`vn_bgm_romantic.ogg` |

- 시간대 접미사: `morning`, `day`, `sunset`, `night`, `rain`
- 클래식 RisuAI `emotionImages`에 등록된 감정 이미지도 자동으로 메인 캐릭터 스탠딩으로 호환됩니다.

---

## 2. 표준 표정 10종 프리셋 (`nai-studio` / NAI 스탠딩 제작용)

새 봇의 투명 스탠딩 세트를 `nai-studio`로 뽑을 때 아래 10종 키로 맞추면 연출 태그와 자동 표정 추론이 1:1로 맞아떨어집니다.

| 키 | 한글 뜻 | 권장 NAI 표정 태그 |
| :--- | :--- | :--- |
| `neutral` | 기본 | `neutral expression, calm, composed gaze` |
| `smile` | 미소 | `gentle smile, soft warm expression, affectionate eyes` |
| `happy` | 활짝 | `bright happy smile, cheerful, sparkling eyes` |
| `shy` | 부끄럼 | `blushing, shy expression, averted eyes` |
| `sad` | 슬픔 | `sad expression, downcast eyes, melancholic` |
| `angry` | 화남 | `angry expression, sharp glare, furrowed brow` |
| `surprised` | 놀람 | `surprised expression, wide eyes, startled` |
| `smirk` | 능글 | `confident smirk, playful half-smile, teasing gaze` |
| `serious` | 진지 | `serious expression, focused intense gaze, stern` |
| `flustered` | 당황 | `flustered, blushing heavily, nervous sweatdrop` |

> **스탠딩 이미지 팁**: 가로:세로 `2:3` (예: `832×1216`) 투명 PNG, `cowboy shot / upper body`, 하단이 깔끔하게 마감된 구도로 뽑으면 무대 하단에 자연스럽게 밀착됩니다.

---

## 3. 연출 지시 태그 (`<!--VN: ... -->`)

봇의 시스템 프롬프트나 출력 가이드에 아래 형식의 **HTML 주석 태그**를 넣으면, **일반 채팅 화면에서는 보이지 않고 미연시 모드에서만 무대 연출로 작동**합니다.

```markdown
<!--VN: bg=rooftop_sunset | char=kazuki:smile@center | bgm=sunset_piano | fx=fade -->
```

### 지원 파라미터
- `bg=<장소ID>` : 배경 전환. 봇 내장 `vn_bg_*` → 캐시 → 실시간 NAI 배경 생성 순으로 탐색
- `time=<morning|day|sunset|night|rain>` : 시간대 색조 필터 및 NAI 배경 시간대 지정
- `char=<이름>:<표정>@<left|center|right>!<모션>` : 최대 3명까지 쉼표(`,`)로 동시 지정
  - 의상 지정: `char=kazuki:suit/serious@left`
  - 퇴장: `char=ren:exit`
  - 모션: `!enter`, `!hop`, `!shake`, `!nod`
- `cg=<장면ID>` / `cg=clear` : 전용 이벤트 CG 풀스크린 전환 (스탠딩 자동 숨김) / 해제
- `bgm=<트랙ID 또는 분위기>` / `bgm=stop` : 브금 크로스페이드 전환 / 정지
  - 표준 분위기 키 8종: `daily`, `romantic`, `tension`, `melancholy`, `night`, `upbeat`, `battle`, `mystery`
- `fx=<shake|flash|fade|heartbeat>` : 화면 연출 효과

### 선택지 블록 (`[Choices]` / `<choices>`)
봇 응답 끝에 아래처럼 선택지를 출력하면, 미연시 모드 마지막 스텝에서 화면 중앙에 **인터랙티브 미연시 선택지 버튼**이 떠오릅니다.

```markdown
[Choices]
1. 손을 잡고 조금 더 있겠다고 말한다.
2. 미소 지으며 내일 다시 만나자고 한다.
3. 아무 말 없이 어깨에 기대어 본다.
```

---

## 4. 기존 봇 무설정 호환 (Zero-Config)

VN 태그나 전용 에셋이 전혀 없는 기존 봇에서도 미니리스 미연시 엔진 v2는 아래 규칙으로 자동 작동합니다.

1. **배경**: `[Scene|날짜|시간|장소]` 헤더에서 장소·시간대를 자동 추출 → 캐시 재사용 또는 NAI로 인물 없는 풍경 실시간 생성.
2. **스탠딩**: 스파크 화자 이름 + 대사 감정 추론 → 에셋메이드 `__ASSET_MAID_DATA__` 외형 태그로 NAI 즉석 투명 스탠딩 생성·캐시 (미생성 시 스파크 초상화 폴백).
3. **에셋메이드 삽화**: 채팅 본문의 에셋메이드/봇 삽화가 나오면 스탠딩을 잠시 물리고 풀스크린 이벤트 CG로 전환 후, 다음 장면에서 다시 배경+스탠딩으로 복귀.
4. **BGM**: 대사·장면 분위기에 맞춰 미니리스 공용 BGM 라이브러리에서 자동 크로스페이드 재생 (S2D.TTS 보이스 출력 시 자동 덕킹).
5. **캐시 보호**: 미연시 엔진이 생성·등록한 배경·스탠딩·BGM 에셋은 모두 `vn_stage_` 접두사로 저장되며 `bootstrap.ts`의 `cleanChunks()`에서 영구 보호됩니다.
