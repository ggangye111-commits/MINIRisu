export type ImageType = 'JPEG' | 'PNG' | 'GIF' | 'BMP' | 'AVIF' | 'WEBP' | 'Unknown'

export function getImageType(arr: Uint8Array): ImageType {
    switch (true) {
        case arr[0] === 0xff && arr[1] === 0xd8 && arr[arr.length - 2] === 0xff && arr[arr.length - 1] === 0xd9:
            return 'JPEG'
        case arr[0] === 0x89 &&
            arr[1] === 0x50 &&
            arr[2] === 0x4e &&
            arr[3] === 0x47 &&
            arr[4] === 0x0d &&
            arr[5] === 0x0a &&
            arr[6] === 0x1a &&
            arr[7] === 0x0a:
            return 'PNG'
        case arr[0] === 0x47 &&
            arr[1] === 0x49 &&
            arr[2] === 0x46 &&
            arr[3] === 0x38 &&
            (arr[4] === 0x37 || arr[4] === 0x39) &&
            arr[5] === 0x61:
            return 'GIF'
        case arr[0] === 0x42 && arr[1] === 0x4d:
            return 'BMP'
        case arr[4] === 0x66 &&
            arr[5] === 0x74 &&
            arr[6] === 0x79 &&
            arr[7] === 0x70 &&
            arr[8] === 0x61 &&
            arr[9] === 0x76 &&
            arr[10] === 0x69 &&
            arr[11] === 0x66:
            return 'AVIF'
        case arr[0] === 0x52 &&
            arr[1] === 0x49 &&
            arr[2] === 0x46 &&
            arr[3] === 0x46 &&
            arr[8] === 0x57 &&
            arr[9] === 0x45 &&
            arr[10] === 0x42 &&
            arr[11] === 0x50:
            return 'WEBP'
    }

    return 'Unknown'
}

/**
 * Whether the image has more than one frame (animated GIF, or APNG).
 *
 * Lossy compression draws the image once on a canvas, which keeps only the first frame, so an animated image
 * must not go through it (exporting a bot used to freeze every GIF emoticon into a still picture).
 * WEBP and AVIF never reach that path, so only GIF and PNG are read here.
 */
export function isAnimatedImage(arr: Uint8Array): boolean {
    const type = getImageType(arr)
    if (type === 'GIF') {
        return countGifFrames(arr, 2) > 1
    }
    if (type === 'PNG') {
        return hasApngControlChunk(arr)
    }
    return false
}

/** Counts image descriptors in a GIF, stopping once `stopAt` is reached. A malformed file counts what was read. */
function countGifFrames(arr: Uint8Array, stopAt: number): number {
    let pos = 13 // header (6) + logical screen descriptor (7)
    if (arr.length < pos) {
        return 0
    }
    const screenFlags = arr[10]
    if (screenFlags & 0x80) {
        pos += 3 * (1 << ((screenFlags & 0x07) + 1)) // global color table
    }
    const skipSubBlocks = () => {
        while (pos < arr.length) {
            const size = arr[pos]
            pos += 1
            if (size === 0) {
                return
            }
            pos += size
        }
    }
    let frames = 0
    while (pos < arr.length) {
        const marker = arr[pos]
        if (marker === 0x3b) {
            break // trailer
        }
        if (marker === 0x21) {
            pos += 2 // extension introducer + label
            skipSubBlocks()
            continue
        }
        if (marker === 0x2c) {
            frames += 1
            if (frames >= stopAt) {
                return frames
            }
            if (pos + 10 > arr.length) {
                break
            }
            const imageFlags = arr[pos + 9]
            pos += 10 // image descriptor
            if (imageFlags & 0x80) {
                pos += 3 * (1 << ((imageFlags & 0x07) + 1)) // local color table
            }
            pos += 1 // LZW minimum code size
            skipSubBlocks()
            continue
        }
        break // unknown block: stop reading
    }
    return frames
}

/** APNG marks itself with an `acTL` chunk before the first `IDAT`. */
function hasApngControlChunk(arr: Uint8Array): boolean {
    let pos = 8 // PNG signature
    while (pos + 8 <= arr.length) {
        const length = ((arr[pos] << 24) | (arr[pos + 1] << 16) | (arr[pos + 2] << 8) | arr[pos + 3]) >>> 0
        const chunkType = String.fromCharCode(arr[pos + 4], arr[pos + 5], arr[pos + 6], arr[pos + 7])
        if (chunkType === 'acTL') {
            return true
        }
        if (chunkType === 'IDAT' || chunkType === 'IEND') {
            return false
        }
        pos += 12 + length // length + type + data + crc
    }
    return false
}
