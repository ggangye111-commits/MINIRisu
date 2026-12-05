// MINIRisu Built-in Spark Theme — 38 Skin Catalog & Lazy CSS Loader
// Only the single active skin CSS for the currently viewed bot is ever loaded into memory.

export interface SparkSkinMeta {
    id: string
    label: string
    description: string
    order: number
}

export const SPARK_SKINS: readonly SparkSkinMeta[] = [
    { id: 'star', label: '✦ 별', description: '스파크 기본 테마. 하늘빛 유리와 별.', order: 0 },
    { id: 'flower', label: '✿ 꽃', description: '하얀 유리에 분홍 꽃가지와 꽃잎.', order: 1 },
    { id: 'basic-persona', label: '기본 · 페르소나', description: '애프터톤 기본 테마. 회백색 바탕, 비스듬한 사진·대사창, 코발트 사선.', order: 2 },
    { id: 'kazuki-collection', label: '카즈키 · 쿠로사와 수집함', description: '검은 방, 미색 명조, 벚꽃 분홍 하나, 직각 액자.', order: 10 },
    { id: 'gojo-eclipse', label: '고죠 · 최강의 일식', description: '깊은 밤하늘, 얼음빛 고리 하나, 동그란 일식 안의 사진.', order: 20 },
    { id: 'douma-crimson-altar', label: '도우마 · 붉은 금의 제단', description: '진홍 옻칠과 금박, 무지갯빛 눈동자, 얼음빛 속마음.', order: 30 },
    { id: 'amberwood-velvet', label: '조엘 · 벨벳', description: '깊은 버건디 벨벳, 금색 가는 선, 얇은 금 고리.', order: 40 },
    { id: 'ishikawa-iori-bento', label: '이오리 · 도시락', description: '어둡고 축축한 바탕, 김 서린 사진, 호박색·복숭아색.', order: 50 },
    { id: 'jewon-twin-wall', label: '제원 · 벽 하나 사이', description: '하얀 분필색 바탕에 남색 글씨, 마주 보는 두 창문.', order: 60 },
    { id: 'flins-moonwatch', label: '플린스 · 달빛 관측 기록', description: '노드크라이의 밤, 초승달과 푸른 등불, 뾰족한 아치 창.', order: 100 },
    { id: 'teyvat-adventure', label: '원신 · 테이바트 모험', description: '밝은 탐험 일지 바탕에 금빛 테, 청록 웨이포인트.', order: 110 },
    { id: 'hogwarts-great-hall', label: '호그와트 · 대연회장', description: '별이 뜬 천장, 떠다니는 촛불, 금빛 방패 문장.', order: 120 },
    { id: 'hogwarts-pensieve', label: '호그와트 · 펜시브 은빛 기억', description: '은빛 수면과 짙은 남색 유리, 기억이 든 유리병.', order: 130 },
    { id: 'jjk-jade-summer', label: '주술회전 · 옥절의 여름', description: '한여름 하늘, 사선으로 잘린 자막 띠와 이름표.', order: 140 },
    { id: 'zenin-afterdark', label: '젠인 · 밤의 남자', description: '검정과 상아색, 담뱃불 같은 주황 불씨 하나.', order: 150 },
    { id: 'uchiha-crow-ink', label: '우치하 · 까마귀와 먹', description: '비 그친 밤의 먹빛, 붉은 달, 지나가는 까마귀.', order: 160 },
    { id: 'shigaraki-decay-bar', label: '시가라키 · 영업 끝난 바', description: '낡은 바, 천장 등 하나의 호박색, 먼지 낀 회청색.', order: 170 },
    { id: 'yoshida-octo-ink', label: '요시다 · 심해의 문어', description: '짙은 바다, 붉은 빨판 다리, 발광 플랑크톤.', order: 180 },
    { id: 'gintoki-silver-soul', label: '긴토키 · 万事屋 사무소', description: '흰 바탕에 먹선, 万事屋 간판 이름표, 붉은 표식.', order: 190 },
    { id: 'pokemon-n-harmonia', label: 'N · 숲속의 관람차', description: '어두운 숲의 따뜻한 밤, 이끼 초록과 얼음빛, 관람차.', order: 200 },
    { id: 'pokemon-route', label: '포켓몬 · 모험의 길', description: '밝은 여행길, 하늘 파랑과 빨강·노랑, 길 안내 표지판.', order: 210 },
    { id: 'pokemon-pokedex', label: '포켓몬 · 도감', description: '빨간 도감 기계 안의 흰 화면, 게임 메시지 창 대사.', order: 220 },
    { id: 'komaeda-class-trial', label: '코마에다 · 학급 재판', description: '검정 재판 화면에 핫핑크·노랑·초록, 비스듬한 언탄 띠.', order: 230 },
    { id: 'sasin-eightfold', label: '사신흉 · 여덟 신수', description: '차가운 달빛 기록 면, 수묵 안개, 옻칠·응혈색, 부적.', order: 240 },
    { id: 'olympus-marble', label: '올림포스 · 흰 대리석', description: '한낮의 따뜻한 흰 대리석, 가는 금선, 월계관.', order: 250 },
    { id: 'aran-silk-log', label: '아란 · 비단 거미줄', description: '끝까지 검은 밤, 붉은 포인트, 은빛 거미줄과 물방울.', order: 260 },
    { id: 'kwon-dohyeok-red-room', label: '권도혁 · 붉은 방', description: '검붉은 어둠, 붉은 문등, 진한 빨강 대사 띠.', order: 270 },
    { id: 'mesu-therapy-salon', label: '메스 테라피 M · 살롱', description: '차콜과 금, 프라이빗 살롱 안내 화보.', order: 280 },
    { id: 'themis-personnel', label: '테미스 · 인사 파일', description: '남색에 가까운 검정, 하늘색 줄, MISSION 번호.', order: 290 },
    { id: 'baekhwi-joseon', label: '백휘 · 산군의 신당 일지', description: '수묵화 위에 먹으로 적은 신당 일지, 인주 낙관, 쪽빛.', order: 300 },
    { id: 'cheongmyeong-academy', label: '청명 · 헌터 기숙학원', description: '흰 바탕, 짙은 남색 명조, 민트 줄, 성좌 알림창.', order: 310 },
    { id: 'damien-libretto', label: '데미안 · 리브레토', description: '숯빛 무대에서 오페라 대본을 넘기듯, 붉은 포인트와 금 조명.', order: 320 },
    { id: 'diabolik-lovers', label: '디아볼릭 러버즈 · 장미 저택', description: '와인빛 저택, 장밋빛 두 겹 테, 말라붙은 피 같은 대사 띠.', order: 330 },
    { id: 'erencha-online', label: '에렌샤 온라인', description: '떠 있는 섬과 두 달의 밝은 하늘, 시안 유리 이름표.', order: 340 },
    { id: 'moroa-fullmoon', label: '모로아 · 보름달 도시', description: '달빛 크림 바탕, 자두빛 글씨, 금빛 고리 달.', order: 350 },
    { id: 'murim-ink', label: '무림 · 먹과 검', description: '흰 화선지, 짙은 먹, 자두빛 인장, 칼날 시점 표시.', order: 360 },
    { id: 'obeyme-lamentation', label: '오베이미 · 마왕성', description: '마계의 밤빛 보라, 금 장식선, 점선 속마음.', order: 370 },
    { id: 'styx-ledger', label: '스틱스 · 저승 장부', description: '어두운 저승 사무실, 금빛 장부선, 기록 이관 시점 표시.', order: 380 },
]

// Vite lazy glob: each skin CSS is split into its own tiny chunk and fetched ONLY when selected.
const skinLoaders = import.meta.glob('./skins/*.css', { query: '?raw', import: 'default' }) as Record<string, () => Promise<string>>
const loadedSkinCache = new Map<string, string>()

export async function loadSparkSkinCss(skinId: string): Promise<string> {
    if (!skinId || skinId === 'none') return ''
    const cached = loadedSkinCache.get(skinId)
    if (cached !== undefined) return cached
    const loader = skinLoaders[`./skins/${skinId}.css`]
    if (!loader) return ''
    try {
        const css = await loader()
        loadedSkinCache.set(skinId, css)
        return css
    } catch {
        return ''
    }
}

/**
 * Base structural CSS for built-in Spark messages, scene stamps, POV markers, TIP boxes,
 * 3-way color separation overrides (chatBg / narrationColor / dialogueColor),
 * and bot-settings screen theming via CSS variables.
 */
export const SPARK_BASE_CSS = `
.ssp-message {
    position: relative;
    padding: 0.75rem 0.9rem;
    border-radius: 14px;
    border: 1px solid rgba(255, 255, 255, 0.08);
    transition: background-color 0.2s ease, color 0.2s ease;
}
.ssp-copy {
    line-height: 1.76;
    word-break: keep-all;
    overflow-wrap: anywhere;
}
.ssp-copy .spark-narration-block {
    margin: 0.45em 0;
}
.spark-edit-cue-label {
    display: flex;
    align-items: center;
    gap: 0.45em;
    margin: 0.65em 0 0.2em;
    font-weight: 700;
    font-size: 0.84em;
    color: var(--ssp-speaker-color, var(--ssp-skin-label, currentColor));
}
.spark-cue-spark {
    display: inline-block;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--ssp-speaker-color, var(--ssp-skin-label, currentColor));
}
.spark-edit-cue-dialogue,
.spark-edit-orphan {
    position: relative;
    margin: 0.2em 0 0.6em;
    padding: 0.55em 0.85em var(--ssp-skin-cue-pad-bottom, 0.55em);
    border-radius: 10px;
    background: var(--ssp-skin-cue-sheen, none), var(--ssp-skin-cue, rgba(255, 255, 255, 0.06));
    color: var(--ssp-skin-cue-text, inherit);
    line-height: 1.66;
}
.spark-edit-thought {
    margin: 0.35em 0;
    padding: 0.25em 0.6em;
    color: var(--ssp-skin-cue-text, rgba(200, 210, 235, 0.85));
    font-style: italic;
}
.spark-scene-break {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.75em;
    margin: 1.2em 0;
    opacity: 0.8;
}
.spark-scene-break::before,
.spark-scene-break::after {
    content: "";
    flex: 1;
    height: 1px;
    background: linear-gradient(90deg, transparent, rgba(255,255,255,0.28), transparent);
}
.spark-scene-break-mark {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--ssp-skin-scene-mark-ink, currentColor);
}
.spark-pov-marker {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.35em;
    margin: 1.25em 0;
}
.spark-pov-marker-name {
    font-weight: 600;
    font-size: 0.88em;
    letter-spacing: 0.08em;
    color: var(--ssp-skin-pov-name, currentColor);
}
.ip-scene {
    text-align: center;
    font-size: 0.78em;
    margin: 0.75em 0;
    opacity: 0.82;
    letter-spacing: 0.04em;
}
.ip-scene-place {
    display: block;
    margin-top: 0.15em;
    font-weight: 600;
}
.spark-tip-box {
    margin: 0.8em 0;
    padding: 0.6em 0.85em;
    border-left: 3px solid rgb(var(--ssp-accent, 111, 212, 255));
    border-radius: 0 8px 8px 0;
    background: rgba(var(--ssp-accent, 111, 212, 255), 0.08);
    font-size: 0.88em;
    line-height: 1.55;
}
.spark-tip-label {
    display: inline-block;
    font-weight: 700;
    font-size: 0.78em;
    letter-spacing: 0.12em;
    margin-right: 0.5em;
    color: rgb(var(--ssp-accent, 111, 212, 255));
}
.x-risu-spark-tts {
    display: inline-block;
    width: 6px;
    height: 6px;
    margin-left: 6px;
    border-radius: 50%;
    background: currentColor;
    opacity: 0.45;
    vertical-align: middle;
}
[data-src-start] {
    cursor: pointer;
}
/* 3-way Color Separation Overrides (chatBg / narrationColor / dialogueColor) */
html[data-spark-no-bg="1"] .ssp-message {
    background: transparent !important;
    border-color: transparent !important;
    box-shadow: none !important;
}
html[data-spark-no-bg="1"] .ssp-message::before,
html[data-spark-no-bg="1"] .ssp-message::after {
    display: none !important;
}
html[data-spark-no-narration-color="1"] .ssp-copy,
html[data-spark-no-narration-color="1"] .ssp-copy .spark-narration-block {
    color: var(--risu-theme-textcolor) !important;
}
html[data-spark-no-dialogue-color="1"] .spark-edit-cue-dialogue,
html[data-spark-no-dialogue-color="1"] .spark-edit-orphan {
    --ssp-skin-cue-text: var(--risu-theme-textcolor) !important;
    color: var(--risu-theme-textcolor) !important;
}
/* Bot settings screen subtle skin theming (readable inputs preserved) */
html[data-spark-theme-settings="1"][data-spark-skin] .risu-charconfig-title {
    color: rgb(var(--ssp-accent, 147, 197, 253));
    letter-spacing: 0.04em;
}
html[data-spark-theme-settings="1"][data-spark-skin] .risu-panel {
    border-color: rgba(var(--ssp-accent, 147, 197, 253), 0.35);
}
`

let appliedSkinId = ''

export async function syncSparkStylesToDom(options: {
    enabled: boolean
    skinId: string
    chatBg: boolean
    narrationColor: boolean
    dialogueColor: boolean
    themeBotSettings: boolean
}): Promise<void> {
    if (typeof document === 'undefined') return
    const root = document.documentElement

    if (!options.enabled || !options.skinId || options.skinId === 'none') {
        root.removeAttribute('data-spark-skin')
        root.removeAttribute('data-spark-no-bg')
        root.removeAttribute('data-spark-no-narration-color')
        root.removeAttribute('data-spark-no-dialogue-color')
        root.removeAttribute('data-spark-theme-settings')
        document.getElementById('minirisu-spark-skin')?.remove()
        appliedSkinId = ''
        return
    }

    let baseEl = document.getElementById('minirisu-spark-base') as HTMLStyleElement | null
    if (!baseEl) {
        baseEl = document.createElement('style')
        baseEl.id = 'minirisu-spark-base'
        baseEl.textContent = SPARK_BASE_CSS
        document.head.appendChild(baseEl)
    }

    if (appliedSkinId !== options.skinId) {
        const css = await loadSparkSkinCss(options.skinId)
        let skinEl = document.getElementById('minirisu-spark-skin') as HTMLStyleElement | null
        if (!skinEl) {
            skinEl = document.createElement('style')
            skinEl.id = 'minirisu-spark-skin'
            document.head.appendChild(skinEl)
        }
        skinEl.textContent = css
        appliedSkinId = options.skinId
    }

    root.setAttribute('data-spark-skin', options.skinId)
    if (!options.chatBg) root.setAttribute('data-spark-no-bg', '1')
    else root.removeAttribute('data-spark-no-bg')

    if (!options.narrationColor) root.setAttribute('data-spark-no-narration-color', '1')
    else root.removeAttribute('data-spark-no-narration-color')

    if (!options.dialogueColor) root.setAttribute('data-spark-no-dialogue-color', '1')
    else root.removeAttribute('data-spark-no-dialogue-color')

    if (options.themeBotSettings) root.setAttribute('data-spark-theme-settings', '1')
    else root.removeAttribute('data-spark-theme-settings')
}
