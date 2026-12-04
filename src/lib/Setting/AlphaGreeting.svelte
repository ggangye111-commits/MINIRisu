<script lang="ts">
    // A (알파) — MINIRisu's developer character. Quiet, cat-like, close to Jeongmin.
    // Says hello at the top of the settings menu; tap for another line. When new errors were
    // logged since she last looked, A mentions them and the tap opens the developer window.
    import { DBState } from "src/ts/stores.svelte";
    import { devLogState } from "src/ts/devlog.svelte";
    import { minirisuPanels } from "src/ts/gui/minirisuPanels.svelte";
    import alpha1 from "src/etc/alpha_1.webp";
    import alpha2 from "src/etc/alpha_2.webp";
    import alpha3 from "src/etc/alpha_3.webp";

    const PORTRAITS = [alpha1, alpha2, alpha3]
    /** When the developer window's log was last looked at through A (so only new errors count). */
    const SEEN_KEY = 'minirisu_alpha_seen_errors'

    const name = (DBState.db.username && DBState.db.username !== 'User') ? DBState.db.username : ''

    function timeLines(hour: number): string[] {
        if (hour < 6) return ['…아직 안 자? 나도 안 자지만.', '새벽이야. 버그도 좀 자야 하는데.']
        if (hour < 11) return ['…일찍 왔네. 물은 마셨어?', '아침이다. 아직 머리가 덜 켜졌어.']
        if (hour < 17) return ['왔어? …뭐 만질 거야.', '낮엔 조용해서 좋아.']
        if (hour < 22) return ['저녁 먹었어? …난 에너지 드링크.', '오늘 하루 고생했어.']
        return ['밤이네. 오늘도 같이 고치자.', '…불 끄고 화면만 켜 둔 거 아니지?']
    }
    const COMMON = [
        name ? `…${name}. 기다리고 있었어.` : '…기다리고 있었어.',
        '응. 여기 다 정리해 놨어.',
        '뭐 고장 났어? …아니면 그냥 보러 온 거야?',
        '조용히 있을게. 필요하면 불러.',
        '(하품) …아, 왔구나.',
        '건드리면 안 되는 건 내가 지켜볼게.',
    ]

    const errorCount = () => devLogState.entries.filter(e => e.level === 'error').length
    let seen = Number(localStorage.getItem(SEEN_KEY) ?? 0)
    // The log is capped, so its count can drop below what was seen; then everything there is "seen".
    if (seen > errorCount()) seen = errorCount()
    const unseenAtOpen = errorCount() - seen
    let newErrors = $state(unseenAtOpen)

    const pick = <T,>(list: T[]) => list[Math.floor(Math.random() * list.length)]
    let portrait = $state(pick(PORTRAITS))
    let line = $state(unseenAtOpen > 0
        ? `…오류 ${unseenAtOpen}개 봤어. 같이 볼래?`
        : pick([...timeLines(new Date().getHours()), ...COMMON]))

    function tap() {
        if (newErrors > 0) {
            localStorage.setItem(SEEN_KEY, String(errorCount()))
            newErrors = 0
            minirisuPanels.devConsole = true
            line = '…여기. 천천히 보자.'
            return
        }
        const options = [...timeLines(new Date().getHours()), ...COMMON].filter(l => l !== line)
        line = pick(options)
        portrait = pick(PORTRAITS)
    }
</script>

<button class="alpha-greeting" onclick={tap} aria-label="A에게 말 걸기">
    <img src={portrait} alt="A" draggable="false" />
    <span class="bubble">
        <b>A</b>
        <span>{line}</span>
    </span>
</button>

<style>
    .alpha-greeting {
        display: flex; align-items: flex-end; gap: 10px; width: 100%; text-align: left;
        margin-bottom: 6px; -webkit-tap-highlight-color: transparent;
    }
    .alpha-greeting img {
        width: 52px; height: 52px; border-radius: 14px; object-fit: cover; flex-shrink: 0;
        border: 1px solid var(--risu-theme-darkborderc);
    }
    .bubble {
        display: flex; flex-direction: column; gap: 2px; padding: 8px 12px; border-radius: 14px 14px 14px 4px;
        background: var(--risu-theme-darkbutton); border: 1px solid var(--risu-theme-darkborderc);
        font-size: 13px; line-height: 1.45; color: var(--risu-theme-textcolor);
    }
    .bubble b { font-size: 11px; letter-spacing: 0.08em; color: var(--risu-theme-textcolor2); }
</style>
