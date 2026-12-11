import { DBState } from '../../stores.svelte'
import { getImageType, isAnimatedImage } from '../imageType'
import { doLossyCompression } from './lossyCompression'

export async function compressImage(data: Uint8Array) {
    if (!DBState.db.imageCompression) {
        return data
    }

    const type = getImageType(data)
    // Lossy compression redraws the image on a canvas, which keeps only the first frame:
    // an animated GIF or APNG stays as it is.
    if (type !== 'Unknown' && type !== 'WEBP' && type !== 'AVIF' && !isAnimatedImage(data)) {
        return await doLossyCompression(data)
    }

    return data
}
