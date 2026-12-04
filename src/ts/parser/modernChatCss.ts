/**
 * Protects semicolons inside `@import url(...)` / `@import "..."` (e.g. Google Fonts `wght@400;500;600`)
 * so `@adobe/css-tools` does not truncate the URL at the first `;`, and extracts `@property` blocks
 * that the older CSS parser rejects.
 */
export function preprocessModernChatCss(rawCss: string): { cssForParser: string; preservedAtRules: string[] } {
    const preservedAtRules: string[] = []
    let out = rawCss.replace(
        /@import\s+(?:url\(\s*)?(['"])([^'"]+)\1(\s*\))?/gi,
        (full, quote: string, urlText: string) => {
            if (!urlText.includes(';')) return full
            return full.replace(urlText, urlText.replaceAll(';', '%3B'))
        }
    )
    out = out.replace(/@property\s+--[a-zA-Z0-9_-]+\s*\{[^{}]*\}/g, (block) => {
        preservedAtRules.push(block)
        return ''
    })
    return { cssForParser: out, preservedAtRules }
}
