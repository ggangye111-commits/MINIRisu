import type { IpariRoomId } from './ipariTownTypes'

export interface IpariPoint {
    /** Percentage 0..100 of stage width */
    x: number
    /** Percentage 0..100 of stage height */
    y: number
}

export interface IpariForegroundLayer {
    id: string
    imageUrl: string
    /**
     * Depth threshold (0..100 in stage Y%).
     * Any chibi with `footY < occlusionY` renders BEHIND this foreground prop
     * (so their lower body is occluded by the bar counter, kotatsu, front rocks, or bridge rail).
     * Any chibi with `footY >= occlusionY` renders IN FRONT of this prop.
     */
    occlusionY: number
}

export interface IpariSubmergeZone {
    id: string
    polygon: IpariPoint[]
    /** Ratio of sprite height (0..1 from top) kept visible above water surface */
    visibleTopRatio: number
    waterTint: string
    steamParticles?: boolean
}

export interface IpariWalkBox {
    id: string
    xMin: number
    xMax: number
    yMin: number
    yMax: number
}

export interface IpariHotspot {
    id: string
    label: string
    x: number
    y: number
    kind: 'kotatsu' | 'bartender' | 'stool' | 'booth' | 'onsen' | 'deck' | 'bench' | 'bridge' | 'floor'
}

export interface IpariRoomSpec {
    id: IpariRoomId
    name: string
    badge: string
    ambience: string
    bgUrl: string
    /** Base chibi height as % of stage height */
    baseChibiHeightPct: number
    foregroundLayers: IpariForegroundLayer[]
    walkBoxes: IpariWalkBox[]
    submergeZones: IpariSubmergeZone[]
    hotspots: IpariHotspot[]
    defaultPersonaSpawn: IpariPoint
}

export const IPARI_ROOMS: IpariRoomSpec[] = [
    {
        id: 'kotatsu_lounge',
        name: '코타츠 거실',
        badge: '🍊 다다미방',
        ambience: '비 내리는 저녁, 귤 바구니와 따뜻한 차가 놓인 다다미 코타츠 거실',
        bgUrl: '/ipari-town/rooms/kotatsu_lounge_bg.webp',
        baseChibiHeightPct: 26,
        foregroundLayers: [
            {
                id: 'lamp',
                imageUrl: '/ipari-town/rooms/kotatsu_lounge_fg_lamp.webp',
                occlusionY: 75.8,
            },
            {
                id: 'kotatsu',
                imageUrl: '/ipari-town/rooms/kotatsu_lounge_fg_kotatsu.webp',
                occlusionY: 78.5,
            },
        ],
        walkBoxes: [
            { id: 'tatami_main', xMin: 16, xMax: 49, yMin: 52, yMax: 94 },
            { id: 'tatami_front', xMin: 14, xMax: 88, yMin: 81, yMax: 95 },
            { id: 'tatami_back', xMin: 36, xMax: 84, yMin: 49, yMax: 63 },
            { id: 'tatami_right', xMin: 79, xMax: 89, yMin: 54, yMax: 92 },
            { id: 'kotatsu_sides', xMin: 51, xMax: 80, yMin: 57, yMax: 74 },
        ],
        submergeZones: [],
        hotspots: [
            { id: 'kotatsu_top', label: '코타츠 안쪽 방석', x: 66.5, y: 63.5, kind: 'kotatsu' },
            { id: 'kotatsu_left', label: '코타츠 왼쪽 이불 속', x: 53.5, y: 71.0, kind: 'kotatsu' },
            { id: 'kotatsu_right', label: '코타츠 오른쪽 이불 속', x: 78.0, y: 71.0, kind: 'kotatsu' },
            { id: 'tv_rug', label: '브라운관 TV 앞', x: 29.0, y: 72.0, kind: 'floor' },
            { id: 'veranda_view', label: '비 오는 툇마루 창가', x: 47.0, y: 54.5, kind: 'floor' },
        ],
        defaultPersonaSpawn: { x: 35, y: 84 },
    },
    {
        id: 'midnight_cafe',
        name: '심야 카페·바',
        badge: '🍸 재즈 바',
        ambience: '네온 불빛과 빗소리가 번지는 심야 마호가니 재즈 카페 & 바',
        bgUrl: '/ipari-town/rooms/midnight_cafe_bg.webp',
        baseChibiHeightPct: 26,
        foregroundLayers: [
            {
                id: 'bar_counter',
                imageUrl: '/ipari-town/rooms/midnight_cafe_fg_bar_counter.webp',
                occlusionY: 60.0,
            },
            {
                id: 'booth_front',
                imageUrl: '/ipari-town/rooms/midnight_cafe_fg_booth_front.webp',
                occlusionY: 81.0,
            },
        ],
        walkBoxes: [
            // Bartender aisle behind the mahogany counter (lower body occluded by bar_counter!)
            { id: 'behind_bar', xMin: 19, xMax: 53, yMin: 53.5, yMax: 57.5 },
            // Right-side passage connecting behind_bar to main hall
            { id: 'bar_passage', xMin: 53, xMax: 74, yMin: 52.5, yMax: 84 },
            // Front hall in front of bar stools
            { id: 'front_hall', xMin: 10, xMax: 77, yMin: 81.5, yMax: 95 },
            // Window booth seat behind booth table
            { id: 'window_booth', xMin: 83, xMax: 91, yMin: 74.5, yMax: 78.5 },
        ],
        submergeZones: [],
        hotspots: [
            { id: 'bartender_center', label: '바 카운터 안쪽 (바텐더)', x: 35.5, y: 56.5, kind: 'bartender' },
            { id: 'bartender_coffee', label: '드립 포트 앞 (바 안쪽)', x: 24.5, y: 56.2, kind: 'bartender' },
            { id: 'booth_seat', label: '비 오는 창가 부스석', x: 87.0, y: 76.5, kind: 'booth' },
            { id: 'bar_front_1', label: '바 스툴 앞', x: 28.0, y: 85.0, kind: 'stool' },
            { id: 'bar_front_2', label: '홀 중앙', x: 66.0, y: 82.0, kind: 'floor' },
        ],
        defaultPersonaSpawn: { x: 65, y: 86 },
    },
    {
        id: 'starry_onsen',
        name: '별빛 노천 온천',
        badge: '♨️ 노천탕',
        ambience: '별이 쏟아지는 밤하늘 아래 김이 모락모락 피어오르는 히노키 노천 온천',
        bgUrl: '/ipari-town/rooms/starry_onsen_bg.webp',
        baseChibiHeightPct: 26,
        foregroundLayers: [
            {
                id: 'front_rocks',
                imageUrl: '/ipari-town/rooms/starry_onsen_fg_front_rocks.webp',
                occlusionY: 85.0,
            },
        ],
        walkBoxes: [
            // Wooden hinoki deck on the left
            { id: 'wooden_deck', xMin: 9, xMax: 34, yMin: 56, yMax: 92 },
            // Hot spring water pool (entering here automatically submerges lower body!)
            { id: 'onsen_pool', xMin: 47, xMax: 81, yMin: 64, yMax: 80.5 },
            // Stepping path between deck & upper stones
            { id: 'upper_path', xMin: 26, xMax: 52, yMin: 51, yMax: 64 },
        ],
        submergeZones: [
            {
                id: 'rotenburo_water',
                polygon: [
                    { x: 43, y: 60 },
                    { x: 65, y: 55 },
                    { x: 80, y: 58 },
                    { x: 89, y: 67 },
                    { x: 87, y: 81 },
                    { x: 74, y: 84 },
                    { x: 49, y: 84 },
                    { x: 40, y: 73 },
                ],
                visibleTopRatio: 0.58,
                waterTint: 'rgba(116, 232, 236, 0.45)',
                steamParticles: true,
            },
        ],
        hotspots: [
            { id: 'onsen_center', label: '노천탕 한가운데', x: 63.0, y: 74.0, kind: 'onsen' },
            { id: 'onsen_spout', label: '대나무 온천수 폭포 옆', x: 74.5, y: 72.5, kind: 'onsen' },
            { id: 'onsen_steps', label: '노천탕 돌계단 자리', x: 51.5, y: 72.0, kind: 'onsen' },
            { id: 'hinoki_deck', label: '히노키 마루 등불 옆', x: 20.5, y: 78.0, kind: 'deck' },
        ],
        defaultPersonaSpawn: { x: 22, y: 82 },
    },
    {
        id: 'sakura_garden',
        name: '벚꽃 정원 테라스',
        badge: '🌸 벚꽃 정원',
        ambience: '노을빛 연못 위로 벚꽃잎이 흩날리는 고즈넉한 목조 다리와 정원 테라스',
        bgUrl: '/ipari-town/rooms/sakura_garden_bg.webp',
        baseChibiHeightPct: 25,
        foregroundLayers: [
            {
                id: 'bridge_rail',
                imageUrl: '/ipari-town/rooms/sakura_garden_fg_bridge_rail.webp',
                occlusionY: 63.5,
            },
            {
                id: 'tea_bench',
                imageUrl: '/ipari-town/rooms/sakura_garden_fg_tea_bench.webp',
                occlusionY: 71.5,
            },
        ],
        walkBoxes: [
            { id: 'stone_plaza', xMin: 12, xMax: 84, yMin: 73, yMax: 94 },
            { id: 'sand_court', xMin: 38, xMax: 65, yMin: 50, yMax: 75 },
            { id: 'behind_bench', xMin: 22, xMax: 39, yMin: 58, yMax: 67 },
            // Crossing the wooden arch bridge behind the front railing!
            { id: 'wooden_bridge', xMin: 68, xMax: 85, yMin: 52, yMax: 60 },
        ],
        submergeZones: [],
        hotspots: [
            { id: 'arch_bridge', label: '나무다리 위', x: 77.5, y: 57.5, kind: 'bridge' },
            { id: 'tea_bench_back', label: '붉은 찻집 평상', x: 30.5, y: 64.5, kind: 'bench' },
            { id: 'pond_edge', label: '노을 연못 앞', x: 50.0, y: 53.0, kind: 'floor' },
            { id: 'sakura_path', label: '벚꽃 돌길', x: 52.0, y: 83.0, kind: 'floor' },
        ],
        defaultPersonaSpawn: { x: 46, y: 85 },
    },
]

export function getIpariRoom(roomId: IpariRoomId): IpariRoomSpec {
    return IPARI_ROOMS.find((r) => r.id === roomId) ?? IPARI_ROOMS[0]
}

export function isPointInPolygon(pt: IpariPoint, polygon: IpariPoint[]): boolean {
    let inside = false
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const xi = polygon[i].x
        const yi = polygon[i].y
        const xj = polygon[j].x
        const yj = polygon[j].y
        const intersect =
            yi > pt.y !== yj > pt.y &&
            pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi || 1e-9) + xi
        if (intersect) inside = !inside
    }
    return inside
}

export function getSubmergeZoneAt(room: IpariRoomSpec, pt: IpariPoint): IpariSubmergeZone | null {
    for (const zone of room.submergeZones) {
        if (isPointInPolygon(pt, zone.polygon)) {
            return zone
        }
    }
    return null
}

export function clampPointToRoomWalkable(room: IpariRoomSpec, pt: IpariPoint): IpariPoint {
    // If already inside at least one walkBox, return as-is
    for (const box of room.walkBoxes) {
        if (pt.x >= box.xMin && pt.x <= box.xMax && pt.y >= box.yMin && pt.y <= box.yMax) {
            return pt
        }
    }
    // Otherwise snap to nearest point across all walkBoxes
    let bestPt: IpariPoint = { ...room.defaultPersonaSpawn }
    let bestDistSq = Infinity
    for (const box of room.walkBoxes) {
        const cx = Math.max(box.xMin, Math.min(box.xMax, pt.x))
        const cy = Math.max(box.yMin, Math.min(box.yMax, pt.y))
        const dSq = (cx - pt.x) ** 2 + (cy - pt.y) ** 2
        if (dSq < bestDistSq) {
            bestDistSq = dSq
            bestPt = { x: cx, y: cy }
        }
    }
    return bestPt
}
