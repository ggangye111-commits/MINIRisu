import { describe, expect, it } from 'vitest'
import { isNewerVersion, parseVersion, versionFromTag } from './androidUpdate'

describe('androidUpdate versions', () => {
    it('compares each part as a number, not as text', () => {
        expect(isNewerVersion('0.10.0', '0.9.0')).toBe(true)
        expect(isNewerVersion('0.3.1', '0.3.0')).toBe(true)
        expect(isNewerVersion('1.0.0', '0.99.99')).toBe(true)
        expect(isNewerVersion('0.3.0', '0.3.0')).toBe(false)
        expect(isNewerVersion('0.2.9', '0.3.0')).toBe(false)
    })

    it('never treats a malformed version as an update', () => {
        expect(parseVersion('0.3')).toBeNull()
        expect(isNewerVersion('banana', '0.1.0')).toBe(false)
        expect(isNewerVersion('9.9.9', '1.0')).toBe(false)
    })

    it('reads the version only from android release tags', () => {
        expect(versionFromTag('android-v0.3.0')).toBe('0.3.0')
        expect(versionFromTag('v0.3.0')).toBeNull()
        expect(versionFromTag('android-vlatest')).toBeNull()
    })
})
