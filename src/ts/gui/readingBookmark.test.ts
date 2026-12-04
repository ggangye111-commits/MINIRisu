import { describe, expect, it } from 'vitest'
import { computeReadingSpotFromRects, isNearReadingSpot } from './readingBookmark'
import { buildImageFileName, extractLocalAssetPath } from '../android/nativeFiles'

describe('readingBookmark', () => {
    it('captures the exact mid-message vertical ratio at the reading line', () => {
        const spot = computeReadingSpotFromRects(0, 800, [
            { index: 10, chatId: 'msg-10', top: -500, bottom: 500, height: 1000 },
            { index: 11, chatId: 'msg-11', top: 520, bottom: 1200, height: 680 },
        ])
        expect(spot).not.toBeNull()
        expect(spot!.messageIndex).toBe(10)
        expect(spot!.chatId).toBe('msg-10')
        // anchorY = 0 + min(48, 800*0.08) = 48; (48 - (-500)) / 1000 = 0.548
        expect(spot!.offsetRatio).toBeCloseTo(0.548, 3)
    })

    it('detects whether current spot is near a saved spot', () => {
        const saved = { chatId: 'm1', messageIndex: 5, offsetRatio: 0.45, updatedAt: 1 }
        expect(isNearReadingSpot({ chatId: 'm1', messageIndex: 5, offsetRatio: 0.49, updatedAt: 2 }, saved)).toBe(true)
        expect(isNearReadingSpot({ chatId: 'm1', messageIndex: 5, offsetRatio: 0.80, updatedAt: 2 }, saved)).toBe(false)
        expect(isNearReadingSpot({ chatId: 'm2', messageIndex: 6, offsetRatio: 0.45, updatedAt: 2 }, saved)).toBe(false)
    })
})

describe('nativeFiles lossless image helpers', () => {
    it('extracts local Android path from Tauri asset.localhost URLs', () => {
        expect(
            extractLocalAssetPath('http://asset.localhost/%2Fdata%2Fuser%2F0%2Fio.github.ggangye111.minirisu%2Ffiles%2Fassets%2Ftest.png')
        ).toBe('/data/user/0/io.github.ggangye111.minirisu/files/assets/test.png')

        expect(
            extractLocalAssetPath('https://asset.localhost/local/%2Fdata%2Fuser%2F0%2Fapp%2Ffiles%2Fassets%2Fa.png')
        ).toBe('/data/user/0/app/files/assets/a.png')

        expect(extractLocalAssetPath('https://example.com/image.png')).toBeNull()
    })

    it('builds safe image filenames preserving extension', () => {
        expect(buildImageFileName('am:scene/1', '/data/assets/abc.png')).toBe('am_scene_1.png')
        expect(buildImageFileName('photo.webp', '/data/assets/abc.webp')).toBe('photo.webp')
    })
})
