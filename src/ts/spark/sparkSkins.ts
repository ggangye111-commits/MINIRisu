// MINIRisu Built-in Spark Skin Registry & Lazy DOM Style Injector
// - Injects the exact 56KB Spark r057 base layout CSS + TTS/GigaTrans/TIP/Inlay/Chrome rules once.
// - Lazy-loads ONLY the active bot's compiled 3-way-color skin CSS chunk (never all 38 at once).
// - Applies RisuAI's `.x-risu-` class selector prefixing so every rule matches ParseMarkdown DOM 100%.
// - Applies granular World Chrome CSS variables gated independently by `topBar`, `inputBar`,
//   `inlayFrame`, `tipBox`, and `botSettings`.

import { SPARK_MODULE_BASE_CSS } from './sparkModuleAssets'
import { quotePairClass, SPARK_QUOTE_PAIRS } from './sparkEngine'
import { updateGlobalLayoutOptions, sparkStore, defaultLayoutOptions, type SparkPartId } from './sparkSettings.svelte'
import { getSparkWorldPack } from './sparkWorldPacks'

export interface SparkSkinMeta {
    id: string
    label: string
    description: string
    builtin?: boolean
}

export const SPARK_SKINS: readonly SparkSkinMeta[] = [
    { id: 'star', label: '✦ 별', description: '스파크 기본 테마. 하늘빛 유리와 별.', builtin: true },
    { id: 'flower', label: '✿ 꽃', description: '하얀 유리에 분홍 꽃가지와 꽃잎.', builtin: true },
    { id: 'basic-persona', label: '기본 · 페르소나', description: '애프터톤 기본 테마. 회백색 바탕, 먹색 기운 판, 코발트 사선 조각.' },
    { id: 'kazuki-collection', label: '카즈키 · 쿠로사와 수집함', description: '검은 방, 미색 명조, 벚꽃 분홍 하나, 직각 표본 액자.' },
    { id: 'gojo-eclipse', label: '고죠 · 최강의 일식', description: '깊은 밤하늘, 얼음빛 고리 하나, 동그란 일식 안의 사진.' },
    { id: 'douma-crimson-altar', label: '도우마 · 붉은 금의 제단', description: '진홍 옻칠과 금박, 무지갯빛 눈동자, 얼음빛 속마음.' },
    { id: 'amberwood-velvet', label: '조엘 · 벨벳', description: '깊은 버건디 벨벳, 금색 가는 선, 얇은 금 고리.' },
    { id: 'ishikawa-iori-bento', label: '이오리 · 도시락', description: '어둡고 축축한 찬합 속, 김 서린 사진, 호박색·복숭아색.' },
    { id: 'jewon-twin-wall', label: '제원 · 벽 하나 사이', description: '하얀 분필색 바탕, 남색 글씨, 마주 보는 두 창문.' },
    { id: 'flins-moonwatch', label: '플린스 · 달빛 관측 기록', description: '노드크라이의 밤, 초승달과 푸른 등불, 뾰족한 아치 창.' },
    { id: 'teyvat-adventure', label: '원신 · 테이바트 모험', description: '밝은 탐험 일지 바탕, 금빛 테, 청록 웨이포인트.' },
    { id: 'hogwarts-great-hall', label: '호그와트 · 대연회장', description: '별이 뜬 천장, 떠다니는 촛불, 금빛 방패 문장.' },
    { id: 'hogwarts-pensieve', label: '호그와트 · 펜시브 은빛 기억', description: '은빛 수면과 짙은 남색 유리, 기억이 든 유리병.' },
    { id: 'jjk-jade-summer', label: '주술회전 · 옥절의 여름', description: '한여름 하늘, 사선 자막 띠와 이름표, 흔들리는 풍경.' },
    { id: 'chainsaw-devil', label: '체인소 맨 · 공안 데블 헌터', description: '칠흑 잉크, 블러드 오렌지와 네온 애시드 그린 하프톤, 톱날 컷과 공안 블라인드.' },
    { id: 'zenin-afterdark', label: '젠인 · 밤의 남자', description: '검정과 상아색, 담뱃불 주황 불씨, 영화 레터박스.' },
    { id: 'uchiha-crow-ink', label: '우치하 · 까마귀와 먹', description: '비 그친 밤의 먹빛, 붉은 달, 까마귀와 사륜안.' },
    { id: 'shigaraki-decay-bar', label: '시가라키 · 영업 끝난 바', description: '낡은 바, 천장 등 호박색, 먼지 낀 회청색.' },
    { id: 'yoshida-octo-ink', label: '요시다 · 심해의 문어', description: '짙은 바다, 붉은 빨판 다리, 해파리와 거품.' },
    { id: 'gintoki-silver-soul', label: '긴토키 · 万事屋 사무소', description: '흰 바탕에 먹선, 万事屋 간판 이름표, 기모노 물결.' },
    { id: 'pokemon-n-harmonia', label: 'N · 숲속의 관람차', description: '어두운 숲의 따뜻한 밤, 이끼 초록과 관람차.' },
    { id: 'pokemon-route', label: '포켓몬 · 모험의 길', description: '밝은 여행길, 하늘 파랑과 빨강·노랑, 길 안내 표지판.' },
    { id: 'pokemon-pokedex', label: '포켓몬 · 도감', description: '빨간 도감 기계 안의 흰 화면, 게임 메시지 창.' },
    { id: 'komaeda-class-trial', label: '코마에다 · 학급 재판', description: '검정 재판 화면에 핫핑크·노랑·초록, 비스듬한 언탄 띠.' },
    { id: 'sasin-eightfold', label: '사신흉 · 여덟 신수', description: '차가운 달빛 기록 면, 수묵 안개, 옻칠·응혈색, 부적.' },
    { id: 'olympus-marble', label: '올림포스 · 흰 대리석', description: '한낮의 따뜻한 흰 대리석, 가는 금선, 월계관.' },
    { id: 'aran-silk-log', label: '아란 · 비단 거미줄', description: '끝까지 검은 밤, 붉은 포인트, 은빛 거미줄과 물방울.' },
    { id: 'kwon-dohyeok-red-room', label: '권도혁 · 붉은 방', description: '검붉은 어둠, 붉은 문등, 진한 빨강 대사 띠.' },
    { id: 'mesu-therapy-salon', label: '메스 테라피 M · 살롱', description: '차콜과 금, 프라이빗 살롱 화보, 가는 밑선.' },
    { id: 'themis-personnel', label: '테미스 · 인사 파일', description: '남색에 가까운 검정, 하늘색 줄, MISSION 번호.' },
    { id: 'baekhwi-joseon', label: '백휘 · 산군의 신당 일지', description: '수묵화 위 신당 일지, 인주 낙관, 쪽빛, 금색 테.' },
    { id: 'cheongmyeong-academy', label: '청명 · 헌터 기숙학원', description: '흰 바탕, 짙은 남색 명조, 민트 줄, 성좌 알림창.' },
    { id: 'damien-libretto', label: '데미안 · 리브레토', description: '숯빛 무대 오페라 대본, 붉은 휘장과 금 조명.' },
    { id: 'diabolik-lovers', label: '디아볼릭 러버즈 · 장미 저택', description: '와인빛 저택, 장밋빛 두 겹 테, 말라붙은 피 대사 띠.' },
    { id: 'erencha-online', label: '에렌샤 온라인', description: '두 달의 밝은 하늘, 시안 유리 이름표, 게임 창.' },
    { id: 'moroa-fullmoon', label: '모로아 · 보름달 도시', description: '달빛 크림 바탕, 자두빛 글씨, 금빛 고리 달.' },
    { id: 'murim-ink', label: '무림 · 먹과 검', description: '흰 화선지, 짙은 먹, 자두빛 인장, 칼날 시점 표시.' },
    { id: 'obeyme-lamentation', label: '오베이미 · 마왕성', description: '마계의 밤빛 보라, 금 장식선, 바이올렛 그라데이션.' },
    { id: 'styx-ledger', label: '스틱스 · 저승 장부', description: '어두운 저승 사무실, 금빛 장부선, № 기록 이관.' },
]

// Vite lazy raw-CSS loaders: ONLY the active bot's skin file is ever fetched into memory.
const skinCssModules = import.meta.glob('./skins/*.css', {
    query: '?raw',
    import: 'default',
}) as Record<string, () => Promise<string>>

const loadedSkinCssCache = new Map<string, string>()

/**
 * Prefixes `.spark-`, `.ssp-`, `.ip-scene` selectors with `.x-risu-` so they match
 * the exact class names produced by RisuAI's ParseMarkdown / DOMPurify pipeline!
 */
export function risuClassSelectors(css: string): string {
    return css.replace(/\.(spark-|ssp-|ip-scene)/gu, '.x-risu-$1')
}

export async function loadSparkSkinCss(skinId: string): Promise<string> {
    if (!skinId || skinId === 'star' || skinId === 'flower') return ''
    const cached = loadedSkinCssCache.get(skinId)
    if (cached !== undefined) return cached
    const loader = skinCssModules[`./skins/${skinId}.css`]
    if (!loader) return ''
    try {
        const raw = await loader()
        const prefixed = risuClassSelectors(raw)
        loadedSkinCssCache.set(skinId, prefixed)
        return prefixed
    } catch {
        return ''
    }
}

function stripRawCbsBlocks(css: string): string {
    // SPARK_MODULE_BASE_CSS contains raw Risu CBS `{{#if ...}}...{{/if}}` blocks meant for backgroundEmbedding.
    // Leaving raw `{{#if` inside a DOM <style> tag breaks adjacent CSS rules in the browser CSS parser!
    return css.replace(/\{\{#if[\s\S]*?\{\{\/if\}\}/gu, '')
}

function buildQuotePairStyleRules(): string {
    const rules: string[] = []
    const seen = new Set<string>()
    const cssEscape = (val: string) =>
        Array.from(val, (ch) => `\\${ch.codePointAt(0)!.toString(16)} `).join('')
    for (const reg of SPARK_QUOTE_PAIRS) {
        for (const close of [reg.close, ...reg.alternates]) {
            const cls = quotePairClass({ open: reg.open, close })
            if (seen.has(cls)) continue
            seen.add(cls)
            rules.push(`.spark-inline-quote.${cls}::before{content:"${cssEscape(reg.open)}"}`)
            rules.push(`.spark-inline-quote.${cls}::after{content:"${cssEscape(close)}"}`)
        }
    }
    return risuClassSelectors(rules.join('\n'))
}

const SPARK_BILINGUAL_CONTRAST_CSS = risuClassSelectors(`
/* Bilingual original & translation MUST inherit the active dialogue box color (--ssp-skin-cue-text / currentColor)
   instead of narration-gated --ssp-skin-strong / --ssp-skin-translation, so bright dialogue boxes on dark backgrounds
   (e.g. Pokedex with bg+ncolor OFF) and dark dialogue boxes (e.g. Persona with bg OFF) ALWAYS keep crisp contrast! */
.spark-edit-cue-dialogue .spark-bilingual-original,
.spark-edit-orphan .spark-bilingual-original{
    color:inherit!important;
    -webkit-text-fill-color:currentColor!important;
}
.spark-edit-cue-dialogue .spark-bilingual-translation,
.spark-edit-orphan .spark-bilingual-translation{
    color:color-mix(in srgb,currentColor 78%,transparent)!important;
    -webkit-text-fill-color:color-mix(in srgb,currentColor 78%,transparent)!important;
    border-top-color:color-mix(in srgb,currentColor 26%,transparent)!important;
}
`)

const SPARK_WORLD_EXTRA_CSS = risuClassSelectors(`
/* Independent Background (ssp-off-bg) vs. Border & Ambient Decoration (ssp-off-decor) separation */
.ssp-message.ssp-off-bg{
    background:transparent!important;
    background-image:none!important;
    backdrop-filter:none!important;
    -webkit-backdrop-filter:none!important;
}
.ssp-message.ssp-off-decor::before,
.ssp-message.ssp-off-decor::after,
.ssp-message.ssp-off-decor .ssp-ambient,
.ssp-message.ssp-off-decor .ssp-message-head::before,
.ssp-message.ssp-off-decor .ssp-message-head::after{
    display:none!important;
}
.ssp-message.ssp-off-decor .ssp-message-head{
    background:transparent!important;
    clip-path:none!important;
    box-shadow:none!important;
    border:0!important;
    padding-left:0!important;
    padding-right:0!important;
}

/* Built-in Spark Module Custom Toggles & PC Vertical Image Rail (replaces 스파크 테마 모듈 개인판.risum toggles + SSP_VIEW_RAIL) */
.ssp-message.ssp-message-char.ssp-hide-char-avatar .ssp-image-shell,
.ssp-message.ssp-message-user.ssp-hide-user-avatar .ssp-image-shell{
    display:none!important;
}
.ssp-message.ssp-focus-center .ssp-avatar{
    object-position:center center!important;
}
.ssp-message.ssp-focus-top .ssp-avatar{
    object-position:center top!important;
}
@media (min-width:769px){
    .ssp-message.ssp-rail-on .ssp-layout{
        display:grid;
        grid-template-columns:minmax(13.5rem,29%) minmax(0,1fr);
        gap:1.45rem;
        align-items:start;
    }
    .ssp-message.ssp-rail-on .ssp-image-shell{
        position:sticky;
        top:1rem;
        width:100%;
        max-width:none;
        margin:.08rem 0 .55rem;
    }
    .ssp-message.ssp-rail-on .ssp-avatar{
        width:100%;
        height:clamp(25rem,62vh,44rem);
        aspect-ratio:auto;
        object-fit:cover;
        -webkit-mask-image:linear-gradient(to bottom,#000 0%,#000 95%,transparent 100%);
        mask-image:linear-gradient(to bottom,#000 0%,#000 95%,transparent 100%);
    }
    .ssp-message.ssp-rail-on .ssp-copy{
        padding-top:.04rem;
    }
    .ssp-message.ssp-rail-on .ssp-view-toggle{
        color:rgba(var(--ssp-accent),.96)!important;
        filter:drop-shadow(0 0 7px rgba(var(--ssp-accent),.46));
    }
    .ssp-message.ssp-rail-on .ssp-view-toggle::before{
        background:rgba(var(--ssp-accent),.22);
        transform:rotate(45deg);
    }
}
/* DOMPurify strips x-risu-cue-spark attributes (r047 note), so style thought cue-spark via :has(+.spark-edit-thought) */
.spark-edit-cue-label:has(+.spark-edit-thought) .spark-cue-spark{
    opacity:.52;
    transform:scale(.82) rotate(45deg);
}
.ssp-message.ssp-skin-flower .spark-edit-cue-label:has(+.spark-edit-thought) .spark-cue-spark{
    background-image:var(--ssp-bud)!important;
    transform:none;
    opacity:.92;
}

/* Original Spark BASE_STYLE_RULES: prevent RisuAI's <mark risu-mark="quote1/2"> from overriding dialogue box text color! */
.spark-edit-cue-dialogue mark[risu-mark="quote1"],
.spark-edit-cue-dialogue mark[risu-mark="quote2"],
[x-risu-cue-dialogue="1"] mark[risu-mark="quote1"],
[x-risu-cue-dialogue="1"] mark[risu-mark="quote2"]{
    color:inherit!important;-webkit-text-fill-color:currentColor!important;
    background:transparent!important;background-color:transparent!important;
    border:0!important;padding:0!important;margin:0!important;
    display:inline!important;box-shadow:none!important;text-shadow:inherit!important;
}
.spark-quote-shell{display:inline}
.spark-quote-shell::before,.spark-quote-shell::after{
    color:var(--spark-quote-color,currentColor)!important;
    -webkit-text-fill-color:var(--spark-quote-color,currentColor)!important;
    font-weight:700;font-size:1.06em;font-style:normal;
    opacity:var(--spark-quote-opacity,.9);
}
.spark-inline-quote mark[risu-mark="quote1"],
.spark-inline-quote mark[risu-mark="quote2"]{
    color:inherit!important;-webkit-text-fill-color:currentColor!important;
    background:transparent!important;background-color:transparent!important;
    border:0!important;padding:0!important;margin:0!important;
}
.spark-quote-nested,
.spark-edit-cue-dialogue .spark-quote-nested,
.spark-edit-orphan .spark-quote-nested,
.spark-edit-cue-dialogue .spark-bilingual-translation .spark-quote-nested,
.spark-edit-orphan .spark-bilingual-translation .spark-quote-nested,
.spark-quote-nested mark[risu-mark="quote1"],
.spark-quote-nested mark[risu-mark="quote2"]{
    color:var(--spark-nested-color,currentColor)!important;
    -webkit-text-fill-color:var(--spark-nested-color,currentColor)!important;
}
.spark-quote-nested{
    background:color-mix(in srgb,var(--spark-nested-color,currentColor) 11%,transparent)!important;
    border-bottom:1px dashed color-mix(in srgb,var(--spark-nested-color,currentColor) 52%,transparent)!important;
    padding:0 .16em!important;
    border-radius:.18em!important;
    font-style:normal;
}

/* Mobile horizontal overflow guard (from original Spark r070) */
@media (max-width:768px){
    .default-chat-screen{
        overflow-x:hidden!important;
        overflow-x:clip!important;
        overscroll-behavior-x:none!important;
    }
}

/* GigaTrans original-text toggle (from original Spark r070) */
.spark-gt-original{display:inline;cursor:pointer}
.spark-gt-check{display:none}
.spark-gt-toggle{font-size:.55em;line-height:1;opacity:.45;color:var(--spark-quote-color,var(--spark-accent,currentColor));padding:10px;margin:-10px;vertical-align:baseline}
.spark-gt-check:checked~.spark-gt-toggle{opacity:.8}
.spark-gt-original-text{display:none;margin:.35em 0 .2em .15em;padding:.15em 0 .15em .65em;border-left:1px solid var(--spark-quote-color,var(--spark-accent,currentColor));font-size:.86em;line-height:1.5;color:var(--spark-quote-color,currentColor);opacity:.78;white-space:pre-wrap}
.spark-gt-check:checked~.spark-gt-original-text{display:block}
.ssp-message:not(.ssp-message-current) .spark-gt-original{display:none}

/* TTS Dot (S2D.TTS compatible) */
.spark-tts{display:none;flex:0 0 auto;width:1.3em;height:1.3em;margin:-.35em -.4em -.35em -.15em;border-radius:50%;background:radial-gradient(circle,var(--spark-accent,#b8cff2) 0 .17em,transparent .2em) center/100% 100% no-repeat;opacity:.45;vertical-align:middle;cursor:pointer;transition:opacity .25s ease}
.spark-tts[x-risu-tts-state="loading"]{animation:spark-tts-wait 1.1s ease-in-out infinite}
.spark-tts[x-risu-tts-state="playing"]{opacity:1;animation:spark-tts-glint 1.3s ease-in-out infinite}
@keyframes spark-tts-wait{0%,100%{opacity:.3}50%{opacity:.75}}
@keyframes spark-tts-glint{0%,100%{opacity:.75}50%{opacity:1;filter:drop-shadow(0 0 5px var(--spark-accent,#b8cff2))}}

/* Theme-specific TIP Box (gated by data-spark-tip="1") */
html[data-spark-tip="1"] .spark-tip-box{
    position:relative;margin:.85em 0;padding:.7em 1em;
    border:1px solid var(--spark-ui-border,rgba(184,207,242,.35));
    border-left:3px solid var(--spark-ui-accent,#9cc4f8);
    border-radius:var(--spark-ui-radius,6px);
    background:color-mix(in srgb,var(--spark-ui-surface-alt,#162138) 82%,transparent);
    color:var(--spark-ui-text,inherit);font-size:.92em;line-height:1.65;
}
html[data-spark-tip="1"] .spark-tip-box::before{
    content:var(--spark-tip-label,"✦ TIP");display:inline-block;margin-right:.55em;
    padding:.08em .45em;border-radius:2px;font-size:.74em;font-weight:700;letter-spacing:.08em;
    background:var(--spark-ui-accent,#9cc4f8);color:var(--spark-ui-accent-text,#0b1220);
}

/* In-body Illustration Frame (AssetMaid / Inlay images inside .ssp-copy, gated by data-spark-inlay="1") */
html[data-spark-inlay="1"] .ssp-copy img:not(.ssp-avatar){
    border:1px solid var(--spark-ui-border,rgba(184,207,242,.35));
    border-radius:var(--spark-ui-radius,4px);
    box-shadow:0 8px 24px rgba(0,0,0,.32),0 0 0 1px color-mix(in srgb,var(--spark-ui-accent,#9cc4f8) 28%,transparent);
    margin:.65rem auto;display:block;max-width:100%;
}

/* Granular World Chrome: Chat Top Bar (gated by data-spark-topbar="1") */
html[data-spark-topbar="1"] .risu-mobile-header,
html[data-spark-topbar="1"] header.risu-chat-header{
    background:var(--spark-ui-surface) !important;
    border-bottom:1px solid var(--spark-ui-border) !important;
    color:var(--spark-ui-text) !important;
}
html[data-spark-topbar="1"] .risu-mobile-header::after{
    content:"";position:absolute;left:0;right:0;bottom:0;height:2px;
    background:linear-gradient(90deg,var(--spark-ui-accent),transparent 75%);pointer-events:none;
}

/* Granular World Chrome: Chat Bottom Input Bar (gated by data-spark-inputbar="1") */
html[data-spark-inputbar="1"] .default-chat-input-wrap,
html[data-spark-inputbar="1"] .risu-chat-input-box{
    background:var(--spark-ui-surface-alt) !important;
    border-color:var(--spark-ui-border) !important;
    border-radius:var(--spark-ui-radius) !important;
}
html[data-spark-inputbar="1"] .risu-send-btn{
    background:var(--spark-ui-accent) !important;
    color:var(--spark-ui-accent-text) !important;
}

/* Granular World Chrome: Bot Settings Screen (gated by data-spark-botsettings="1") */
html[data-spark-botsettings="1"] .risu-charconfig-title{
    color:var(--spark-ui-accent);
    border-bottom:1px solid var(--spark-ui-border);
    padding-bottom:6px;
}
html[data-spark-botsettings="1"] .risu-panel{
    border-color:var(--spark-ui-border);
    border-radius:var(--spark-ui-radius);
    background:color-mix(in srgb,var(--spark-ui-surface) 45%,var(--risu-theme-darkbg));
}
`)

const BASE_STYLE_EL_ID = 'minirisu-spark-base-style'
const SKIN_STYLE_EL_ID = 'minirisu-spark-skin-style'
const PREVIEW_STYLE_EL_ID = 'minirisu-spark-preview-style'

let baseStyleInstalled = false
let railClickListenerInstalled = false

function ensureBaseStyleInstalled(): void {
    if (baseStyleInstalled || typeof document === 'undefined') return
    ensureStyleEl(BASE_STYLE_EL_ID).textContent =
        risuClassSelectors(stripRawCbsBlocks(SPARK_MODULE_BASE_CSS)) +
        '\n' +
        buildQuotePairStyleRules() +
        '\n' +
        SPARK_BILINGUAL_CONTRAST_CSS +
        '\n' +
        SPARK_WORLD_EXTRA_CSS
    baseStyleInstalled = true
    if (!railClickListenerInstalled) {
        railClickListenerInstalled = true
        document.addEventListener('click', (e) => {
            const target = e.target as HTMLElement | null
            const btn = target?.closest?.('.x-risu-ssp-view-toggle, .ssp-view-toggle')
            if (!btn) return
            e.preventDefault()
            e.stopPropagation()
            const cur = (sparkStore.runtime.layoutOptions ?? defaultLayoutOptions()).pcViewRail
            updateGlobalLayoutOptions({ pcViewRail: !cur })
        })
    }
}

export async function ensurePreviewSkinLoaded(skinId: string): Promise<void> {
    if (typeof document === 'undefined') return
    ensureBaseStyleInstalled()
    const css = await loadSparkSkinCss(skinId)
    ensureStyleEl(PREVIEW_STYLE_EL_ID).textContent = css
}

function ensureStyleEl(id: string): HTMLStyleElement {
    let el = document.getElementById(id) as HTMLStyleElement | null
    if (!el) {
        el = document.createElement('style')
        el.id = id
        document.head.appendChild(el)
    }
    return el
}

/**
 * Filters a compiled 3-way-color skin CSS string so ONLY rules belonging to `allowedParts`
 * (plus `@import`, `@keyframes`, and root `--var` declarations) are kept, rewritten to match
 * `targetSkinClass`. Used when Jeongmin mixes Global Theme + Bot Theme per part!
 */
export function filterSkinCssForParts(
    prefixedCss: string,
    sourceSkinId: string,
    targetSkinClass: string,
    allowedParts: ReadonlySet<SparkPartId>,
): string {
    if (!prefixedCss) return ''
    const srcClass = `.x-risu-ssp-skin-${sourceSkinId}`
    const dstClass = `.x-risu-ssp-skin-${targetSkinClass}`
    const partTokenRe = /:not\(\.x-risu-ssp-off-([a-z]+)\)/g
    const out: string[] = []
    for (const rawLine of prefixedCss.split('\n')) {
        const line = rawLine.trim()
        if (!line || line.startsWith('/*')) continue
        if (line.startsWith('@import') || line.startsWith('@keyframes') || line.startsWith('@media')) {
            out.push(line.replaceAll(srcClass, dstClass))
            continue
        }
        const braceIdx = line.indexOf('{')
        if (braceIdx < 0) continue
        const selector = line.slice(0, braceIdx)
        const partsInRule: SparkPartId[] = []
        for (const m of selector.matchAll(partTokenRe)) {
            partsInRule.push(m[1] as SparkPartId)
        }
        if (partsInRule.length === 0) {
            // Root CSS variables / skin-level definitions: always keep (rewritten to targetSkinClass)
            out.push(line.replaceAll(srcClass, dstClass))
            continue
        }
        // Keep rule if EVERY part gate in the rule is assigned to this skin (or any primary part matches)
        const matches = partsInRule.some((p) => allowedParts.has(p))
        if (matches) {
            out.push(line.replaceAll(srcClass, dstClass))
        }
    }
    return out.join('\n')
}

export async function syncSparkStylesToDom(options: {
    enabled: boolean
    skinId: string
    globalSkinId?: string
    botSkinId?: string | null
    parts: Record<SparkPartId, boolean>
    partSkinMap?: Record<SparkPartId, string | null>
    usesMixedSkins?: boolean
}): Promise<void> {
    if (typeof document === 'undefined') return
    const root = document.documentElement

    if (!options.enabled) {
        delete root.dataset.sparkSkin
        delete root.dataset.sparkTopbar
        delete root.dataset.sparkInputbar
        delete root.dataset.sparkInlay
        delete root.dataset.sparkTip
        delete root.dataset.sparkBotsettings
        document.getElementById(SKIN_STYLE_EL_ID)?.remove()
        return
    }

    const skinFor = (partId: SparkPartId) => options.partSkinMap?.[partId] || options.skinId
    const primaryPack = getSparkWorldPack(skinFor('topBar'))
    const tipPack = getSparkWorldPack(skinFor('tipBox'))

    root.dataset.sparkSkin = options.skinId
    root.dataset.sparkTopbar = options.parts.topBar ? '1' : '0'
    root.dataset.sparkInputbar = options.parts.inputBar ? '1' : '0'
    root.dataset.sparkInlay = options.parts.inlayFrame ? '1' : '0'
    root.dataset.sparkTip = options.parts.tipBox ? '1' : '0'
    root.dataset.sparkBotsettings = options.parts.botSettings ? '1' : '0'

    root.style.setProperty('--spark-ui-surface', primaryPack.surface)
    root.style.setProperty('--spark-ui-surface-alt', primaryPack.surfaceAlt)
    root.style.setProperty('--spark-ui-border', primaryPack.border)
    root.style.setProperty('--spark-ui-accent', primaryPack.accent)
    root.style.setProperty('--spark-ui-accent-text', primaryPack.accentText)
    root.style.setProperty('--spark-ui-text', primaryPack.text)
    root.style.setProperty('--spark-ui-muted', primaryPack.muted)
    root.style.setProperty('--spark-ui-radius', primaryPack.radius)
    root.style.setProperty('--spark-tip-label', JSON.stringify(tipPack.tipLabel))

    ensureBaseStyleInstalled()

    if (options.usesMixedSkins && options.globalSkinId && options.botSkinId && options.partSkinMap) {
        const globalParts = new Set<SparkPartId>()
        const botParts = new Set<SparkPartId>()
        for (const [partId, assigned] of Object.entries(options.partSkinMap)) {
            if (assigned === options.globalSkinId) globalParts.add(partId as SparkPartId)
            else if (assigned === options.botSkinId) botParts.add(partId as SparkPartId)
        }
        const [globalCss, botCss] = await Promise.all([
            loadSparkSkinCss(options.globalSkinId),
            loadSparkSkinCss(options.botSkinId),
        ])
        const merged = [
            filterSkinCssForParts(globalCss, options.globalSkinId, options.skinId, globalParts),
            filterSkinCssForParts(botCss, options.botSkinId, options.skinId, botParts),
        ].filter(Boolean).join('\n')
        ensureStyleEl(SKIN_STYLE_EL_ID).textContent = merged
        return
    }

    const skinCss = await loadSparkSkinCss(options.skinId)
    ensureStyleEl(SKIN_STYLE_EL_ID).textContent = skinCss
}
