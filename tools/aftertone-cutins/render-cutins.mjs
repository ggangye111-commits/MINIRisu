// Builds MINIRisu's built-in Spark cut-ins from the real AFTERTONE theme packs.
//
// AFTERTONE (ggangye111-commits/aftertone) draws each theme's cut-in as a React component
// (`CharacterCutin` = entering a character screen, `EntryCutin` = opening a log) styled by the pack's
// `theme.module.css`. This script renders those components to static HTML, keeps only the CSS rules that
// those elements use, renames the module classes so packs never collide, and writes one JSON file per
// Spark skin: src/ts/spark/cutins/<skinId>.json. Images the cut-in CSS points at are copied to
// public/spark-cutins/. Spark plays them in SparkCutinOverlay.svelte.
//
// Usage (from this folder, after `npm install`):
//   node render-cutins.mjs <path to aftertone checkout>
// Re-run it whenever an AFTERTONE cut-in changes or a new theme is added, and commit the output.
import { build } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import postcss from 'postcss'
import selectorParser from 'postcss-selector-parser'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const toolDir = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(toolDir, '../..')
const aftertoneRoot = process.argv[2]
if (!aftertoneRoot) {
    console.error('usage: node render-cutins.mjs <aftertone checkout>')
    process.exit(1)
}
const packsDir = path.join(aftertoneRoot, 'app/themes/packs')
const publicAssetsDir = path.join(aftertoneRoot, 'public')
const outDir = path.join(repoRoot, 'src/ts/spark/cutins')
const outAssetsDir = path.join(repoRoot, 'public/spark-cutins')

// Spark skin ids are AFTERTONE pack ids, except where Spark gave the skin its own name.
// `star` and `flower` are Spark's own skins and have no AFTERTONE pack, so they get no cut-in from here.
const PACK_FOR_SKIN = { 'basic-persona': 'none' }

const skinIds = fs.readdirSync(path.join(repoRoot, 'src/ts/spark/skins'))
    .filter((n) => n.endsWith('.css'))
    .map((n) => n.slice(0, -4))

fs.rmSync(outDir, { recursive: true, force: true })
fs.rmSync(outAssetsDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

const report = []
for (const skinId of skinIds.sort()) {
    const pack = PACK_FOR_SKIN[skinId] ?? skinId
    const packDir = path.join(packsDir, pack)
    if (!fs.existsSync(packDir)) {
        report.push({ skinId, result: 'no AFTERTONE pack' })
        continue
    }
    const file = findCutinFile(packDir)
    if (!file) {
        report.push({ skinId, pack, result: 'pack has no cut-in' })
        continue
    }
    const { mod, cssText } = await bundlePack(file)
    // Spark plays its cut-in when you enter a bot, which matches AFTERTONE's character-screen cut-in.
    // Packs that only have the log cut-in use that one.
    const kind = ['CharacterCutin', 'EntryCutin'].find((k) => findExport(mod, k))
    const Component = findExport(mod, kind)
    const rawHtml = renderToStaticMarkup(React.createElement(Component))
    const { css: rawCss, rootVars } = extractCss(cssText, rawHtml, pack)
    const rename = (s) => s.replace(/\btheme_([A-Za-z0-9_-]+)/g, `spark-ac-${skinId}-$1`)
    const html = rename(rawHtml)
    let css = rename(rawCss)
    css = copyAssets(css, pack)
    const vars = Object.entries(rootVars).map(([k, v]) => `${k}:${v}`).join(';')
    if (vars) css = `[data-spark-cutin="${skinId}"]{${vars}}\n${css}`
    fs.writeFileSync(
        path.join(outDir, `${skinId}.json`),
        JSON.stringify({ skinId, source: `aftertone/app/themes/packs/${pack} · ${kind}`, html, css }, null, 1) + '\n'
    )
    report.push({ skinId, pack, kind, html: html.length, css: css.length })
}
console.table(report)

function findCutinFile(packDir) {
    for (const name of fs.readdirSync(packDir)) {
        if (!/\.tsx$/.test(name)) continue
        const src = fs.readFileSync(path.join(packDir, name), 'utf8')
        if (/export function \w*(Entry|Character)Cutin\s*\(/.test(src)) return path.join(packDir, name)
    }
    return null
}

function findExport(mod, kind) {
    const key = kind && Object.keys(mod).find((k) => k.endsWith(kind) && typeof mod[k] === 'function')
    return key ? mod[key] : null
}

async function bundlePack(file) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'spark-cutin-'))
    await build({
        entryPoints: [file],
        bundle: true,
        format: 'esm',
        platform: 'node',
        outdir: tmp,
        jsx: 'automatic',
        loader: { '.module.css': 'local-css', '.css': 'css' },
        // react comes from this tool's node_modules; /theme-assets/ images are copied separately
        external: ['react', 'react/jsx-runtime', 'react-dom', 'next', 'next/*', '/theme-assets/*'],
        logLevel: 'silent',
    })
    fs.symlinkSync(path.join(toolDir, 'node_modules'), path.join(tmp, 'node_modules'))
    const jsFile = fs.readdirSync(tmp).find((n) => n.endsWith('.js'))
    const cssFile = fs.readdirSync(tmp).find((n) => n.endsWith('.css'))
    const mod = await import(pathToFileURL(path.join(tmp, jsFile)).href)
    const cssText = cssFile ? fs.readFileSync(path.join(tmp, cssFile), 'utf8') : ''
    return { mod, cssText }
}

// Keeps a rule only when every module class in its selector is one the rendered cut-in actually uses
// (esbuild names theme.module.css classes `theme_<name>`), plus the @keyframes those rules animate with.
// Theme-wide custom properties the kept rules read (e.g. --av-gold set on the pack's root) are returned
// so they can be set on the cut-in itself.
function extractCss(cssText, html, pack) {
    const present = new Set()
    for (const m of html.matchAll(/class="([^"]*)"/g)) for (const c of m[1].split(/\s+/)) if (c) present.add(c)
    const inlineVars = new Set([...html.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]))
    const full = postcss.parse(cssText)
    const firstDecl = new Map()
    full.walkDecls(/^--/, (d) => { if (!firstDecl.has(d.prop)) firstDecl.set(d.prop, d.value) })

    const root = full.clone()
    const usedAnimations = new Set()
    root.walkRules((rule) => {
        if (rule.parent?.type === 'atrule' && /keyframes$/i.test(rule.parent.name)) return
        const keep = rule.selectors.filter((sel) => {
            let ok = true
            let local = false
            selectorParser((s) => {
                s.walkClasses((c) => {
                    if (c.value.startsWith('theme_')) {
                        local = true
                        if (!present.has(c.value)) ok = false
                    }
                })
            }).processSync(sel)
            return ok && local
        })
        if (keep.length === 0) {
            rule.remove()
            return
        }
        rule.selectors = keep
        rule.walkDecls(/^animation(-name)?$/, (d) => {
            for (const tok of d.value.split(/[\s,]+/)) usedAnimations.add(tok)
        })
    })
    root.walkAtRules((at) => {
        if (/keyframes$/i.test(at.name) && !usedAnimations.has(at.params.trim())) at.remove()
    })
    let removed = true
    while (removed) {
        removed = false
        root.walkAtRules((at) => {
            if (at.nodes && at.nodes.length === 0) {
                at.remove()
                removed = true
            }
        })
    }
    root.walkComments((c) => c.remove())
    const css = root.toString().replace(/\n{2,}/g, '\n').trim()

    // resolve theme-wide variables repeatedly (a variable's value may itself use another variable)
    const rootVars = {}
    const defined = () => new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]))
    let pending = [...css.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1])
    while (pending.length) {
        const name = pending.shift()
        if (rootVars[name] !== undefined || inlineVars.has(name) || defined().has(name)) continue
        const value = firstDecl.get(name)
        if (value === undefined) continue
        rootVars[name] = value
        pending.push(...[...value.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]))
    }
    return { css, rootVars }
}

function copyAssets(css, pack) {
    return css.replace(/url\((['"]?)\/theme-assets\/([^'")]+)\1\)/g, (_, q, rel) => {
        const src = path.join(publicAssetsDir, 'theme-assets', rel)
        const dest = path.join(outAssetsDir, rel)
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        fs.copyFileSync(src, dest)
        return `url(${q}/spark-cutins/${rel}${q})`
    })
}
