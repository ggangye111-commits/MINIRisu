// Asset Maid (Jeongmin's illustration plugin, repo ggangye111-commits/asset-maid-mini) keeps every chat
// illustration in the bot's additional assets, named "<bot>.__am__.chat.<uuid>" (its own pattern:
// /^(.+)\.__am__\.(chat|outfit)\.(uuid)$/). They are records of her chats, not part of the bot, so a bot
// export or share must not carry them. Outfit images (".__am__.outfit.") stay: they are part of how
// the bot looks and Asset Maid's portable data refers to them.

const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}'
const CHAT_ILLUSTRATION = new RegExp(`^.+\\.__am__\\.chat\\.${UUID}$`, 'u')

export function isAssetMaidChatIllustration(assetName: string): boolean {
    return CHAT_ILLUSTRATION.test(assetName)
}

/** A copy of the character without Asset Maid chat illustrations, for exporting or sharing. */
export function withoutChatIllustrations<T extends { additionalAssets?: [string, string, string][] }>(char: T): T {
    if (!char.additionalAssets?.length) return char
    const kept = char.additionalAssets.filter(asset => !isAssetMaidChatIllustration(asset[0]))
    return kept.length === char.additionalAssets.length ? char : { ...char, additionalAssets: kept }
}
