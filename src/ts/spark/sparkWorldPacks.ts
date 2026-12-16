// 38-Theme World Pack Definitions for MINIRisu Built-in Spark Theme
// Gives each of the 38 Spark skins its own distinct:
// - Top Bar & Input Bar Chrome CSS variables + signature motif
// - Daily 1x Entry Cut-in silhouette (non-blocking 650-850ms, zero blackout!)
// - Touch / Drag micro-particle style (sakura petals, ice rings, gold flakes, bubbles, embers, etc.)
// - In-body Illustration (AssetMaid/Inlay) frame & theme-specific TIP box
// - Bot Settings Screen CSS variables

export type CutinKind =
    | 'star' | 'flower' | 'slash' | 'specimen' | 'eclipse' | 'fan' | 'velvet' | 'bento'
    | 'window' | 'moon' | 'compass' | 'candles' | 'ripple' | 'windchime' | 'ember'
    | 'crow' | 'crack' | 'bubbles' | 'shoji' | 'ferris' | 'signpost' | 'pokedex'
    | 'trial' | 'talisman' | 'marble' | 'spider' | 'redlight' | 'salon' | 'radar'
    | 'seal' | 'constellation' | 'curtain' | 'rose' | 'hologram' | 'fullmoon' | 'blade'
    | 'magic' | 'ledger' | 'chainsaw'

export type ParticleKind =
    | 'sparkle' | 'petal' | 'slash' | 'ring' | 'flake' | 'drop' | 'ember'
    | 'bubble' | 'firefly' | 'ink' | 'diamond' | 'pixel' | 'feather' | 'chainsaw'

export interface SparkWorldPack {
    id: string
    surface: string
    surfaceAlt: string
    border: string
    accent: string
    accentText: string
    text: string
    muted: string
    cutinKind: CutinKind
    cutinSubtitle: string
    particleKind: ParticleKind
    particleColor: string
    particleSecondary: string
    tipLabel: string
    radius: string
}

export const SPARK_WORLD_PACKS: Record<string, SparkWorldPack> = {
    'star': {
        id: 'star', surface: '#101829', surfaceAlt: '#162138', border: 'rgba(184,207,242,0.32)',
        accent: '#9cc4f8', accentText: '#0b1220', text: '#e8effa', muted: '#9fb0cc',
        cutinKind: 'star', cutinSubtitle: 'STARLIGHT', particleKind: 'sparkle', particleColor: '#b8cff2', particleSecondary: '#ffffff',
        tipLabel: '✦ TIP', radius: '10px',
    },
    'flower': {
        id: 'flower', surface: '#241820', surfaceAlt: '#2e1f29', border: 'rgba(244,182,204,0.34)',
        accent: '#f4a9c4', accentText: '#24131b', text: '#f8edf1', muted: '#cba8b6',
        cutinKind: 'flower', cutinSubtitle: 'BLOSSOM', particleKind: 'petal', particleColor: '#f7b8cf', particleSecondary: '#ffe4ee',
        tipLabel: '✿ TIP', radius: '12px',
    },
    'basic-persona': {
        id: 'basic-persona', surface: '#161618', surfaceAlt: '#222429', border: 'rgba(31,122,224,0.55)',
        accent: '#1f7ae0', accentText: '#ffffff', text: '#f3f4f6', muted: '#aeb3bb',
        cutinKind: 'slash', cutinSubtitle: 'AFTERTONE', particleKind: 'slash', particleColor: '#64acff', particleSecondary: '#ee86a8',
        tipLabel: 'NOTE', radius: '2px',
    },
    'kazuki-collection': {
        id: 'kazuki-collection', surface: '#0b0b0c', surfaceAlt: '#141416', border: 'rgba(236,236,230,0.32)',
        accent: '#e6b3c2', accentText: '#141416', text: '#f1f0ec', muted: '#a1a4ab',
        cutinKind: 'specimen', cutinSubtitle: 'No. ✿', particleKind: 'petal', particleColor: '#e6b3c2', particleSecondary: '#f1f0ec',
        tipLabel: 'No. 기록', radius: '0px',
    },
    'gojo-eclipse': {
        id: 'gojo-eclipse', surface: '#040814', surfaceAlt: '#0a1226', border: 'rgba(111,212,255,0.42)',
        accent: '#6fd4ff', accentText: '#02040a', text: '#f3f8ff', muted: '#8d9bb4',
        cutinKind: 'eclipse', cutinSubtitle: '領域展開', particleKind: 'ring', particleColor: '#6fd4ff', particleSecondary: '#c9f2ff',
        tipLabel: '∞ NOTE', radius: '4px',
    },
    'douma-crimson-altar': {
        id: 'douma-crimson-altar', surface: '#22070c', surfaceAlt: '#330c14', border: 'rgba(226,185,100,0.5)',
        accent: '#e2b964', accentText: '#22070c', text: '#fbf3e3', muted: '#c4a891',
        cutinKind: 'fan', cutinSubtitle: '万世極楽', particleKind: 'flake', particleColor: '#bfe6ff', particleSecondary: '#e2b964',
        tipLabel: '❖ 傳言', radius: '2px',
    },
    'amberwood-velvet': {
        id: 'amberwood-velvet', surface: '#1a070d', surfaceAlt: '#2c0810', border: 'rgba(216,185,120,0.48)',
        accent: '#d8b978', accentText: '#1a070d', text: '#fbf3e6', muted: '#b39d93',
        cutinKind: 'velvet', cutinSubtitle: 'AMBERWOOD', particleKind: 'sparkle', particleColor: '#d8b978', particleSecondary: '#e9a9b9',
        tipLabel: '○ NOTE', radius: '2px',
    },
    'ishikawa-iori-bento': {
        id: 'ishikawa-iori-bento', surface: '#110f0b', surfaceAlt: '#1c1711', border: 'rgba(158,31,28,0.55)',
        accent: '#d9a441', accentText: '#110f0b', text: '#efe4cf', muted: '#a99d84',
        cutinKind: 'bento', cutinSubtitle: 'おべんとう', particleKind: 'drop', particleColor: '#efe4cf', particleSecondary: '#d9a441',
        tipLabel: '메모', radius: '2px',
    },
    'jewon-twin-wall': {
        id: 'jewon-twin-wall', surface: '#141b2e', surfaceAlt: '#1c2640', border: 'rgba(200,162,74,0.45)',
        accent: '#c8a24a', accentText: '#141b2e', text: '#f4f3ef', muted: '#a2acc2',
        cutinKind: 'window', cutinSubtitle: 'WALL BETWEEN', particleKind: 'pixel', particleColor: '#ffe9a8', particleSecondary: '#e8679a',
        tipLabel: '쪽지', radius: '3px',
    },
    'flins-moonwatch': {
        id: 'flins-moonwatch', surface: '#060817', surfaceAlt: '#0e1430', border: 'rgba(190,198,240,0.38)',
        accent: '#7fb0ff', accentText: '#060817', text: '#e8eaf8', muted: '#8a91b4',
        cutinKind: 'moon', cutinSubtitle: '관측 기록', particleKind: 'ember', particleColor: '#7fb0ff', particleSecondary: '#dfe5ff',
        tipLabel: '☽ 관측 메모', radius: '4px',
    },
    'teyvat-adventure': {
        id: 'teyvat-adventure', surface: '#1e2b3c', surfaceAlt: '#26364c', border: 'rgba(201,149,47,0.55)',
        accent: '#c9952f', accentText: '#1e2b3c', text: '#fbf7ec', muted: '#b8c4cf',
        cutinKind: 'compass', cutinSubtitle: 'TEYVAT', particleKind: 'sparkle', particleColor: '#f3c568', particleSecondary: '#69c7dc',
        tipLabel: '✦ 모험 힌트', radius: '4px',
    },
    'hogwarts-great-hall': {
        id: 'hogwarts-great-hall', surface: '#0a0d1b', surfaceAlt: '#131936', border: 'rgba(220,185,108,0.48)',
        accent: '#dcb96c', accentText: '#0a0d1b', text: '#f3ead6', muted: '#a59d88',
        cutinKind: 'candles', cutinSubtitle: 'GREAT HALL', particleKind: 'ember', particleColor: '#ffd27d', particleSecondary: '#dcb96c',
        tipLabel: '✦ NOTE', radius: '3px',
    },
    'hogwarts-pensieve': {
        id: 'hogwarts-pensieve', surface: '#070d1c', surfaceAlt: '#0d1730', border: 'rgba(160,193,226,0.45)',
        accent: '#b1d3ed', accentText: '#070d1c', text: '#e2eaf4', muted: '#a0afc3',
        cutinKind: 'ripple', cutinSubtitle: 'PENSIEVE', particleKind: 'ring', particleColor: '#b1d3ed', particleSecondary: '#c6b7e8',
        tipLabel: '○ 기억 조각', radius: '8px',
    },
    'jjk-jade-summer': {
        id: 'jjk-jade-summer', surface: '#12305a', surfaceAlt: '#1a4278', border: 'rgba(99,207,230,0.55)',
        accent: '#59c9e6', accentText: '#0f2848', text: '#f7fbff', muted: '#b2d4ec',
        cutinKind: 'windchime', cutinSubtitle: '玉折의 여름', particleKind: 'drop', particleColor: '#9be7ff', particleSecondary: '#ffffff',
        tipLabel: '▶ TIP', radius: '2px',
    },
    'chainsaw-devil': {
        id: 'chainsaw-devil', surface: '#0a0a09', surfaceAlt: '#151614', border: 'rgba(255,59,29,0.62)',
        accent: '#ff3b1d', accentText: '#0a0a09', text: '#f4f3ee', muted: '#989c94',
        cutinKind: 'chainsaw', cutinSubtitle: '公安対魔特異4課', particleKind: 'chainsaw', particleColor: '#39ff5a', particleSecondary: '#ff3b1d',
        tipLabel: '⚡ 公安4課', radius: '0px',
    },
    'zenin-afterdark': {
        id: 'zenin-afterdark', surface: '#080707', surfaceAlt: '#141110', border: 'rgba(239,231,218,0.28)',
        accent: '#e8593a', accentText: '#ffffff', text: '#efe7da', muted: '#8f877d',
        cutinKind: 'ember', cutinSubtitle: 'SC.', particleKind: 'ember', particleColor: '#e8593a', particleSecondary: '#efe7da',
        tipLabel: 'SC. NOTE', radius: '0px',
    },
    'uchiha-crow-ink': {
        id: 'uchiha-crow-ink', surface: '#0b0a0c', surfaceAlt: '#161317', border: 'rgba(200,20,28,0.48)',
        accent: '#c8141c', accentText: '#ffffff', text: '#efe9de', muted: '#9d968b',
        cutinKind: 'crow', cutinSubtitle: '写輪眼', particleKind: 'feather', particleColor: '#c8141c', particleSecondary: '#d9d3c8',
        tipLabel: '▪ 密書', radius: '1px',
    },
    'shigaraki-decay-bar': {
        id: 'shigaraki-decay-bar', surface: '#0d0e0f', surfaceAlt: '#17191b', border: 'rgba(208,145,63,0.4)',
        accent: '#d0913f', accentText: '#0d0e0f', text: '#dcd8d1', muted: '#8a8e90',
        cutinKind: 'crack', cutinSubtitle: 'AFTER HOURS', particleKind: 'flake', particleColor: '#c9c1b4', particleSecondary: '#d0913f',
        tipLabel: '○ 코스터 메모', radius: '1px',
    },
    'yoshida-octo-ink': {
        id: 'yoshida-octo-ink', surface: '#06141f', surfaceAlt: '#0d2a3a', border: 'rgba(95,224,255,0.36)',
        accent: '#6fe0d0', accentText: '#04121b', text: '#d4e3ea', muted: '#86a0ad',
        cutinKind: 'bubbles', cutinSubtitle: '展示', particleKind: 'bubble', particleColor: '#9ff3ff', particleSecondary: '#6fe0d0',
        tipLabel: '展示 안내', radius: '4px',
    },
    'gintoki-silver-soul': {
        id: 'gintoki-silver-soul', surface: '#1f2326', surfaceAlt: '#2a3035', border: 'rgba(159,192,218,0.55)',
        accent: '#9fc0da', accentText: '#14171a', text: '#f4f1ea', muted: '#a8b3bc',
        cutinKind: 'shoji', cutinSubtitle: '万事屋', particleKind: 'ink', particleColor: '#9fc0da', particleSecondary: '#b8343a',
        tipLabel: '万事屋 메모', radius: '0px',
    },
    'pokemon-n-harmonia': {
        id: 'pokemon-n-harmonia', surface: '#0f1510', surfaceAlt: '#162015', border: 'rgba(155,185,124,0.38)',
        accent: '#9bb97c', accentText: '#0f1510', text: '#f4f4f2', muted: '#9aa58c',
        cutinKind: 'ferris', cutinSubtitle: 'HARMONIA', particleKind: 'firefly', particleColor: '#bfe6f7', particleSecondary: '#9bb97c',
        tipLabel: '✦ 숲의 기록', radius: '6px',
    },
    'pokemon-route': {
        id: 'pokemon-route', surface: '#173f65', surfaceAlt: '#20517e', border: 'rgba(244,207,81,0.65)',
        accent: '#f4cf51', accentText: '#173f65', text: '#fff8e8', muted: '#bad4ea',
        cutinKind: 'signpost', cutinSubtitle: 'ROUTE', particleKind: 'sparkle', particleColor: '#f4cf51', particleSecondary: '#7fd0ff',
        tipLabel: '▶ 길 안내', radius: '6px',
    },
    'pokemon-pokedex': {
        id: 'pokemon-pokedex', surface: '#b8291f', surfaceAlt: '#dc3b2f', border: '#243049',
        accent: '#7fd0ff', accentText: '#17233a', text: '#ffffff', muted: '#ffd8d4',
        cutinKind: 'pokedex', cutinSubtitle: 'POKÉDEX', particleKind: 'pixel', particleColor: '#7fd0ff', particleSecondary: '#ffd23f',
        tipLabel: 'DATA ▼', radius: '4px',
    },
    'komaeda-class-trial': {
        id: 'komaeda-class-trial', surface: '#09080d', surfaceAlt: '#181622', border: '#ff2a7f',
        accent: '#ffe14a', accentText: '#111111', text: '#f3f1f7', muted: '#a9a5b8',
        cutinKind: 'trial', cutinSubtitle: 'NONSTOP DEBATE', particleKind: 'slash', particleColor: '#ff2a7f', particleSecondary: '#b7f23a',
        tipLabel: '언탄 TIP', radius: '0px',
    },
    'sasin-eightfold': {
        id: 'sasin-eightfold', surface: '#1b141a', surfaceAlt: '#241016', border: 'rgba(138,48,57,0.6)',
        accent: '#d8b46a', accentText: '#17151a', text: '#f0ece4', muted: '#b2a8b0',
        cutinKind: 'talisman', cutinSubtitle: '勅', particleKind: 'ink', particleColor: '#8997aa', particleSecondary: '#8a3039',
        tipLabel: '勅 부적', radius: '1px',
    },
    'olympus-marble': {
        id: 'olympus-marble', surface: '#2a2520', surfaceAlt: '#38312a', border: 'rgba(176,138,58,0.55)',
        accent: '#e2c47a', accentText: '#2c2721', text: '#f7f3ec', muted: '#c2b8a8',
        cutinKind: 'marble', cutinSubtitle: 'OLYMPUS', particleKind: 'flake', particleColor: '#e2c47a', particleSecondary: '#ffffff',
        tipLabel: 'ORACLE', radius: '3px',
    },
    'aran-silk-log': {
        id: 'aran-silk-log', surface: '#09090a', surfaceAlt: '#151416', border: 'rgba(209,17,46,0.55)',
        accent: '#d1112e', accentText: '#ffffff', text: '#f1ede7', muted: '#9a958e',
        cutinKind: 'spider', cutinSubtitle: 'SILK', particleKind: 'drop', particleColor: '#ece8e1', particleSecondary: '#d1112e',
        tipLabel: '● SILK NOTE', radius: '0px',
    },
    'kwon-dohyeok-red-room': {
        id: 'kwon-dohyeok-red-room', surface: '#090506', surfaceAlt: '#18090c', border: 'rgba(224,40,63,0.58)',
        accent: '#ff3a52', accentText: '#ffffff', text: '#f3ece6', muted: '#b8a59e',
        cutinKind: 'redlight', cutinSubtitle: '입실', particleKind: 'ember', particleColor: '#ff3a52', particleSecondary: '#f2a9bf',
        tipLabel: '입실 안내', radius: '2px',
    },
    'mesu-therapy-salon': {
        id: 'mesu-therapy-salon', surface: '#1b1a1c', surfaceAlt: '#232124', border: 'rgba(185,151,91,0.55)',
        accent: '#e2c58c', accentText: '#1b1a1c', text: '#f6f3ec', muted: '#b8b2a5',
        cutinKind: 'salon', cutinSubtitle: 'IN SESSION', particleKind: 'sparkle', particleColor: '#e2c58c', particleSecondary: '#e89aa8',
        tipLabel: 'M · NOTE', radius: '1px',
    },
    'themis-personnel': {
        id: 'themis-personnel', surface: '#05070c', surfaceAlt: '#0d1424', border: 'rgba(63,212,232,0.55)',
        accent: '#3fd4e8', accentText: '#05070c', text: '#e8edf3', muted: '#8fa0b4',
        cutinKind: 'radar', cutinSubtitle: 'DEPLOY', particleKind: 'diamond', particleColor: '#3fd4e8', particleSecondary: '#2f4dff',
        tipLabel: 'BRIEFING', radius: '2px',
    },
    'baekhwi-joseon': {
        id: 'baekhwi-joseon', surface: '#241f1b', surfaceAlt: '#312a24', border: 'rgba(176,138,58,0.58)',
        accent: '#b5302a', accentText: '#fff4ea', text: '#efe6d6', muted: '#b8aa9c',
        cutinKind: 'seal', cutinSubtitle: '山君日誌', particleKind: 'ink', particleColor: '#b5302a', particleSecondary: '#d8b46a',
        tipLabel: '▪ 附記', radius: '2px',
    },
    'cheongmyeong-academy': {
        id: 'cheongmyeong-academy', surface: '#1b2e3c', surfaceAlt: '#243c4e', border: 'rgba(127,224,200,0.55)',
        accent: '#7fe0c8', accentText: '#1b2e3c', text: '#f7f7f4', muted: '#adc2d0',
        cutinKind: 'constellation', cutinSubtitle: '성좌 알림', particleKind: 'sparkle', particleColor: '#7fe0c8', particleSecondary: '#f3d58a',
        tipLabel: '[성좌 알림]', radius: '3px',
    },
    'damien-libretto': {
        id: 'damien-libretto', surface: '#151416', surfaceAlt: '#211c20', border: 'rgba(210,187,134,0.45)',
        accent: '#d2bb86', accentText: '#151416', text: '#e7e1d7', muted: '#9b948b',
        cutinKind: 'curtain', cutinSubtitle: 'LIBRETTO', particleKind: 'flake', particleColor: '#fff3d0', particleSecondary: '#b5404b',
        tipLabel: 'Libretto', radius: '2px',
    },
    'diabolik-lovers': {
        id: 'diabolik-lovers', surface: '#2a0a10', surfaceAlt: '#3b0f18', border: 'rgba(227,169,178,0.48)',
        accent: '#e3a9b2', accentText: '#2a0a10', text: '#fbf3f0', muted: '#c8aeb0',
        cutinKind: 'rose', cutinSubtitle: 'ROSE MANOR', particleKind: 'petal', particleColor: '#c4182b', particleSecondary: '#e3a9b2',
        tipLabel: '♦ NOTE', radius: '2px',
    },
    'erencha-online': {
        id: 'erencha-online', surface: '#14254a', surfaceAlt: '#1b3161', border: 'rgba(34,184,216,0.6)',
        accent: '#22b8d8', accentText: '#08182e', text: '#f3f6fc', muted: '#a4bedb',
        cutinKind: 'hologram', cutinSubtitle: 'LINK START', particleKind: 'diamond', particleColor: '#22b8d8', particleSecondary: '#9b86e6',
        tipLabel: '[SYSTEM TIP]', radius: '2px',
    },
    'moroa-fullmoon': {
        id: 'moroa-fullmoon', surface: '#2c1e36', surfaceAlt: '#3a2845', border: 'rgba(201,138,43,0.55)',
        accent: '#f0c674', accentText: '#24192c', text: '#fdfaf4', muted: '#c2b2ce',
        cutinKind: 'fullmoon', cutinSubtitle: 'FULL MOON', particleKind: 'sparkle', particleColor: '#fff6e2', particleSecondary: '#c98a2b',
        tipLabel: '☽ 달빛 쪽지', radius: '6px',
    },
    'murim-ink': {
        id: 'murim-ink', surface: '#231f21', surfaceAlt: '#2e292b', border: 'rgba(176,70,110,0.5)',
        accent: '#b0466e', accentText: '#f5f4f2', text: '#f5f4f2', muted: '#b2a9ad',
        cutinKind: 'blade', cutinSubtitle: '墨與劍', particleKind: 'petal', particleColor: '#b0466e', particleSecondary: '#d8d2d4',
        tipLabel: '▪ 秘笈', radius: '1px',
    },
    'obeyme-lamentation': {
        id: 'obeyme-lamentation', surface: '#0c0814', surfaceAlt: '#140c22', border: 'rgba(216,180,106,0.48)',
        accent: '#d8b46a', accentText: '#0c0814', text: '#ece6f4', muted: '#a79cba',
        cutinKind: 'magic', cutinSubtitle: 'LAMENTATION', particleKind: 'diamond', particleColor: '#9b5cff', particleSecondary: '#d8b46a',
        tipLabel: '◆ D.D.D.', radius: '4px',
    },
    'styx-ledger': {
        id: 'styx-ledger', surface: '#131211', surfaceAlt: '#1d1b18', border: 'rgba(217,164,65,0.48)',
        accent: '#d9a441', accentText: '#131211', text: '#ebe5da', muted: '#9c9489',
        cutinKind: 'ledger', cutinSubtitle: '№ 기록 열람', particleKind: 'flake', particleColor: '#d9a441', particleSecondary: '#f08bb2',
        tipLabel: '№ 부전', radius: '1px',
    },
}

export function getSparkWorldPack(skinId: string): SparkWorldPack {
    return SPARK_WORLD_PACKS[skinId] ?? SPARK_WORLD_PACKS['star']
}
