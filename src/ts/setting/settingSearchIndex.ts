// MINIRisu: Unified Global Setting & Feature Search Index
// Lets Jeongmin find any MINIRisu tool OR any stock RisuAI setting across all tabs in 1 second,
// showing which tab it lives in and jumping straight there on tap.

import { language } from 'src/lang'
import { accessibilitySettingsItems } from './accessibilitySettingsData'
import { advancedSettingsItems } from './advancedSettingsData'
import {
    basicParameterItems,
    modelSpecificParameterItems,
    penaltyParameterItems,
    samplingParameterItems,
    seedSetting,
} from './botSettingsParamsData'
import { chatFormatSettingsItems } from './chatFormatSettingsData'
import { displaySettingsItems } from './displaySettingsData.svelte'
import type { SettingItem } from './types'
import { getLabel } from './utils'

export type MinirisuDirectAction =
    | 'panel:sparkTheme'
    | 'panel:assetGod'
    | 'panel:organizeGod'
    | 'panel:botManager'
    | 'panel:storageViewer'
    | 'panel:executionOrder'
    | 'panel:devConsole'
    | 'panel:alphaChat'

export interface SettingSearchEntry {
    id: string
    title: string
    subtitle?: string
    categoryLabel: string
    categoryColor: string
    tabIndex: number
    directAction?: MinirisuDirectAction
    keywords: string[]
}

const STATIC_ENTRIES: SettingSearchEntry[] = [
    // MINIRisu Studio & Tools (Direct jump into panels or MINIRisu tab 90)
    { id: 'mr.alpha', title: 'A (미니리스 전담 개발자 챗봇)', subtitle: '오류 원인 · 설정 위치 · 정규식 · 봇 로어북/시트 질문 및 즉시 실행', categoryLabel: 'MINIRisu', categoryColor: '#9bb8ff', tabIndex: 90, directAction: 'panel:alphaChat', keywords: ['a', '알파', 'alpha', '질문', '도움말', '챗봇', '어디', '오류', '진단'] },
    { id: 'mr.spark', title: '스파크 테마 (내장)', subtitle: '38개 스킨 · 배경/나레이션/대사 색 · 사진 카드', categoryLabel: 'MINIRisu', categoryColor: '#f4a8b8', tabIndex: 90, directAction: 'panel:sparkTheme', keywords: ['스파크', '테마', '스킨', '대사창', '원문병기', '사진카드', 'spark', 'theme'] },
    { id: 'mr.assetgod', title: '에셋의 신 (에셋 관리)', subtitle: '봇·모듈 에셋 폴더 · 일괄 이름 · ZIP · 변환', categoryLabel: 'MINIRisu', categoryColor: '#a78bfa', tabIndex: 90, directAction: 'panel:assetGod', keywords: ['에셋', '에셋의신', '그림', '삽화', 'zip', '이름정리', '중복', 'assetgod'] },
    { id: 'mr.organizegod', title: '정리의 신 (로어 · 정규식)', subtitle: '봇·채팅·모듈 로어북 · 정규식 추적기 · 요약', categoryLabel: 'MINIRisu', categoryColor: '#6ee7b7', tabIndex: 90, directAction: 'panel:organizeGod', keywords: ['정리의신', '로어', '로어북', '정규식', '추적', '충돌', '요약', 'hypa', 'organize'] },
    { id: 'mr.botmgr', title: '봇 관리 · 휴지통', subtitle: '캐릭터 개별 백업 · 메모 · 삭제 복구', categoryLabel: 'MINIRisu', categoryColor: '#fcd34d', tabIndex: 90, directAction: 'panel:botManager', keywords: ['봇관리', '휴지통', '복구', '캐릭터', '메모'] },
    { id: 'mr.backup', title: '빠른 전체 백업 · 완전 백업 · 복원', subtitle: '로컬 백업(.bin) 저장 및 불러오기 · 즉시 저장', categoryLabel: 'MINIRisu', categoryColor: '#6ee7b7', tabIndex: 90, keywords: ['백업', '저장', '복원', '불러오기', 'bin', 'backup', '에셋채우기', '웹리스'] },
    { id: 'mr.nav', title: '채팅 이동 점 (네비의 신)', subtitle: '점 보이기 · 크기 · 간격 · 색깔 · 위치 이동', categoryLabel: 'MINIRisu', categoryColor: '#9bb8ff', tabIndex: 90, keywords: ['네비', '점', '이동점', '스크롤', 'dot', 'navigator'] },
    { id: 'mr.bubble', title: '말풍선 위 버튼 · 아이콘 정리', subtitle: '수정·복사·북마크 바깥/메뉴/숨김 배치', categoryLabel: 'MINIRisu', categoryColor: '#9bb8ff', tabIndex: 90, keywords: ['말풍선', '아이콘', '버튼', '메뉴', 'bubble'] },
    { id: 'mr.bigeditor', title: '큰 글쓰기 창 (입력창 크게 열기)', subtitle: '폰에서 긴 문장 편하게 쓰기', categoryLabel: 'MINIRisu', categoryColor: '#9bb8ff', tabIndex: 90, keywords: ['글쓰기', '입력창', '크게열기', '에디터'] },
    { id: 'mr.order', title: '플러그인 · 모듈 실행 순서 관리', subtitle: '작동 순서를 한곳에서 보고 조정', categoryLabel: 'MINIRisu', categoryColor: '#93c5fd', tabIndex: 90, directAction: 'panel:executionOrder', keywords: ['순서', '실행순서', '플러그인순서', '모듈순서'] },
    { id: 'mr.storage', title: '플러그인 저장소 뷰어', subtitle: '플러그인이 저장한 값 보기·수정·옮기기', categoryLabel: 'MINIRisu', categoryColor: '#93c5fd', tabIndex: 90, directAction: 'panel:storageViewer', keywords: ['저장소', '스토리지', '플러그인데이터', 'storage'] },
    { id: 'mr.devlog', title: '개발자 진단 창 (오류 · 멈춤 기록)', subtitle: '앱이 꺼진 이유와 오류 로그 확인', categoryLabel: 'MINIRisu', categoryColor: '#fda4af', tabIndex: 90, directAction: 'panel:devConsole', keywords: ['개발자', '오류', '로그', '에러', '멈춤', '진단', 'error'] },
    { id: 'mr.update', title: '앱 업데이트 확인', subtitle: '새 MINIRisu APK 버전 확인 및 설치', categoryLabel: 'MINIRisu', categoryColor: '#9bb8ff', tabIndex: 90, keywords: ['업데이트', 'apk', '버전', 'update'] },

    // Main RisuAI Tabs (Quick tab jump!)
    { id: 'tab.bot', title: language.chatBot || '채팅 봇', subtitle: 'AI 모델 · API 키 · 프롬프트 템플릿 · 프리셋', categoryLabel: '캐릭터 · 대화', categoryColor: '#93c5fd', tabIndex: 1, keywords: ['모델', 'api', '키', '프리셋', '프롬프트', '온도', '토큰', 'openrouter', 'vertex', 'claude', 'gemini'] },
    { id: 'tab.persona', title: language.persona || '페르소나', subtitle: '내 프로필 · 이름 · 사진 · 페르소나 프롬프트', categoryLabel: '캐릭터 · 대화', categoryColor: '#f4a8b8', tabIndex: 12, keywords: ['페르소나', '프로필', '유저', '내사진', '이름', 'persona'] },
    { id: 'tab.otherbot', title: language.otherBots || '보조 모델', subtitle: 'HypaMemory · 요약 모델 · 번역 · 이미지 생성', categoryLabel: '캐릭터 · 대화', categoryColor: '#93c5fd', tabIndex: 2, keywords: ['보조모델', '하이파', 'hypa', '메모리', '요약', '이미지생성', 'nai', 'novelai'] },
    { id: 'tab.display', title: language.display || '디스플레이', subtitle: '테마 · 글꼴 · 폰트 크기 · 배경 · UI 크기', categoryLabel: '화면 · 편의', categoryColor: '#c4b5fd', tabIndex: 3, keywords: ['디스플레이', '화면', '폰트', '글꼴', '글자크기', '테마', '다크모드', '배경', 'display', 'font'] },
    { id: 'tab.lang', title: language.language || '언어', subtitle: '앱 언어 · 자동 번역기 설정', categoryLabel: '화면 · 편의', categoryColor: '#c4b5fd', tabIndex: 10, keywords: ['언어', '번역', '자동번역', '한국어', '일본어', 'translator'] },
    { id: 'tab.acc', title: language.accessibility || '접근성', subtitle: '새 메시지 자동 스크롤 · 전송 동작 · 입력 편의', categoryLabel: '화면 · 편의', categoryColor: '#c4b5fd', tabIndex: 11, keywords: ['접근성', '스크롤', '자동스크롤', '전송', '엔터', 'scroll'] },
    { id: 'tab.modules', title: language.modules || '모듈', subtitle: '모듈 켜기/끄기 · 로어북 · 정규식 · 트리거 모듈', categoryLabel: '확장 · 데이터', categoryColor: '#6ee7b7', tabIndex: 14, keywords: ['모듈', '상태창', '이파리', '사진카드', 'module'] },
    { id: 'tab.plugins', title: language.plugin || '플러그인', subtitle: '플러그인 설치 · 원클릭 GitHub 업데이트 · 변경 로그 · 토큰', categoryLabel: '확장 · 데이터', categoryColor: '#6ee7b7', tabIndex: 4, keywords: ['플러그인', '업데이트', '토큰', 'github', '에셋메이드', '프로바이더', '기억노트', 'tts', 'plugin'] },
    { id: 'tab.account', title: `${language.account || '계정'} & ${language.files || '파일'}`, subtitle: '계정 동기화 · 데이터 백업 · 파일 관리', categoryLabel: '확장 · 데이터', categoryColor: '#6ee7b7', tabIndex: 0, keywords: ['계정', '파일', '동기화', '로그인', '구글', '드라이브', 'account'] },
    { id: 'tab.adv', title: language.advancedSettings || '고급 설정', subtitle: '요청 재시도 · 커스텀 모델 · 네트워크 · 실험 기능', categoryLabel: '확장 · 데이터', categoryColor: '#fcd34d', tabIndex: 6, keywords: ['고급', '커스텀모델', '프록시', 'cors', '실험', 'advanced'] },
]

function indexSettingItems(
    items: SettingItem[],
    tabIndex: number,
    categoryLabel: string,
    categoryColor: string
): SettingSearchEntry[] {
    if (!Array.isArray(items)) return []
    const out: SettingSearchEntry[] = []
    for (const item of items) {
        if (!item || item.type === 'header') continue
        const label = getLabel(item).trim()
        if (!label) continue
        out.push({
            id: `item:${tabIndex}:${item.id}`,
            title: label,
            categoryLabel,
            categoryColor,
            tabIndex,
            keywords: [label, ...(item.keywords ?? []), item.id],
        })
    }
    return out
}

let cachedDynamicEntries: SettingSearchEntry[] | null = null

function getAllSearchEntries(): SettingSearchEntry[] {
    if (!cachedDynamicEntries) {
        cachedDynamicEntries = [
            ...STATIC_ENTRIES,
            ...indexSettingItems(displaySettingsItems, 3, '디스플레이', '#c4b5fd'),
            ...indexSettingItems(chatFormatSettingsItems, 3, '디스플레이', '#c4b5fd'),
            ...indexSettingItems(accessibilitySettingsItems, 11, '접근성', '#c4b5fd'),
            ...indexSettingItems(advancedSettingsItems, 6, '고급 설정', '#fcd34d'),
            ...indexSettingItems(
                [...basicParameterItems, seedSetting, ...samplingParameterItems, ...penaltyParameterItems, ...modelSpecificParameterItems],
                1,
                '채팅 봇',
                '#93c5fd'
            ),
        ]
    }
    return cachedDynamicEntries
}

export function searchAllSettings(query: string, limit = 18): SettingSearchEntry[] {
    const clean = query.trim().toLowerCase()
    if (!clean) return []
    const tokens = clean.split(/\s+/).filter(Boolean)
    const entries = getAllSearchEntries()

    const scored: Array<{ entry: SettingSearchEntry; score: number }> = []
    for (const entry of entries) {
        const titleLow = entry.title.toLowerCase()
        const subLow = (entry.subtitle ?? '').toLowerCase()
        const catLow = entry.categoryLabel.toLowerCase()
        const kwStr = entry.keywords.join(' ').toLowerCase()
        const hay = `${titleLow} ${subLow} ${catLow} ${kwStr}`

        if (!tokens.every((t) => hay.includes(t))) continue

        let score = 0
        if (titleLow.startsWith(clean)) score += 100
        else if (titleLow.includes(clean)) score += 60
        if (entry.directAction) score += 25
        if (entry.id.startsWith('mr.') || entry.id.startsWith('tab.')) score += 15
        if (kwStr.includes(clean)) score += 10
        scored.push({ entry, score })
    }

    scored.sort((a, b) => b.score - a.score)
    return scored.slice(0, limit).map((s) => s.entry)
}
