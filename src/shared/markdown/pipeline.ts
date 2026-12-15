import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkFrontmatter from 'remark-frontmatter'
import remarkMath from 'remark-math'
import remarkRehype from 'remark-rehype'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import rehypeKatex from 'rehype-katex'
import rehypeStringify from 'rehype-stringify'
import yaml from 'yaml'
import { highlightCodeToHtml } from './syntax-highlight'
import { renderUntitledIconToSvgHtml } from '../icons/untitled-icon-svg'
import { decodeCharacterReferences } from './character-references'
import {
  classifyMarkdownLines,
  createFenceTracker,
  parseAtxHeadingLine,
  splitTableRow,
  THEMATIC_BREAK,
  trimmedEndLength
} from './code-regions'

export { decodeCharacterReferences }

export interface HeadingItem {
  depth: number
  text: string
  line: number
  id: string
}

export interface WikiLinkOccurrence {
  target: string
  alias?: string
  line: number
  isCrossRootExplicit: boolean
  explicitRootName?: string
}

export interface LocalAssetReference {
  rawUrl: string
  normalizedPath: string
  isExcalidrawSvg: boolean
}

export interface RenderedMarkdownResult {
  html: string
  frontmatter: Record<string, unknown> | null
  frontmatterRaw: string | null
  headings: HeadingItem[]
  wikiLinks: WikiLinkOccurrence[]
  assetReferences: LocalAssetReference[]
  mermaidBlocks: Array<{ index: number; code: string; startLine: number }>
  wordCount: number
  charCount: number
  readingTimeMinutes: number
}

const DANGEROUS_SCHEMES = /^\s*(?:javascript:|vbscript:|file:|data:(?!image\/(?:png|jpeg|gif|webp|svg\+xml);base64,))/i

export function isSafeUrl(url: string): boolean {
  const trimmed = url.trim()
  if (!trimmed) return true
  if (DANGEROUS_SCHEMES.test(trimmed)) return false
  return true
}

const FRONTMATTER_BLOCK = /^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/

function firstLine(text: string): string {
  return text.split('\n')[0].trim()
}

export function extractFrontmatter(markdown: string): {
  frontmatter: Record<string, unknown> | null
  frontmatterRaw: string | null
  /** Set when a frontmatter block exists but isn't a valid YAML mapping. */
  frontmatterError?: string
  body: string
} {
  const match = markdown.match(FRONTMATTER_BLOCK)
  if (!match) {
    return { frontmatter: null, frontmatterRaw: null, body: markdown }
  }
  const raw = match[1]
  const body = markdown.slice(match[0].length)
  const doc = yaml.parseDocument(raw)
  if (doc.errors.length > 0) {
    return { frontmatter: null, frontmatterRaw: raw, frontmatterError: firstLine(doc.errors[0].message), body }
  }
  let parsed: unknown
  try {
    parsed = doc.toJS()
  } catch (err) {
    return { frontmatter: null, frontmatterRaw: raw, frontmatterError: firstLine(String(err)), body }
  }
  if (parsed === null || parsed === undefined) {
    return { frontmatter: {}, frontmatterRaw: raw, body }
  }
  if (typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      frontmatter: {},
      frontmatterRaw: raw,
      frontmatterError: 'it is not a list of "key: value" properties',
      body
    }
  }
  return { frontmatter: parsed as Record<string, unknown>, frontmatterRaw: raw, body }
}

function valuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime()
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return Number.isNaN(a) && Number.isNaN(b)
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const aKeys = Object.keys(a as Record<string, unknown>)
  const bKeys = Object.keys(b as Record<string, unknown>)
  if (aKeys.length !== bKeys.length) return false
  return aKeys.every((k) =>
    valuesEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])
  )
}

function serializeFrontmatterPair(key: string, value: unknown, eol: string): string {
  return yaml
    .stringify({ [key]: value }, { lineWidth: 0 })
    .replace(/\n+$/, '')
    .split('\n')
    .join(eol)
}

/**
 * Applies the changed, added and removed keys to the raw YAML text and leaves every other byte
 * (comments, quoting, number formats, line endings) as it was. Returns null when the block can't
 * be edited that way (not a block mapping, or the result wouldn't parse back to `updatedFields`).
 */
function spliceFrontmatterFields(
  raw: string,
  current: Record<string, unknown>,
  updatedFields: Record<string, unknown>,
  eol: string
): string | null {
  const doc = yaml.parseDocument(raw)
  const contents = doc.contents
  const edits: Array<{ start: number; end: number; text: string }> = []
  const additions: string[] = []

  const pairRanges = new Map<string, { start: number; end: number; lineEnd: number }>()
  if (contents !== null) {
    if (!yaml.isMap(contents) || contents.flow) return null
    for (const pair of contents.items) {
      if (!yaml.isScalar(pair.key) || !pair.key.range) return null
      const key = String(pair.key.value)
      const start = pair.key.range[0]
      const lineStart = raw.lastIndexOf('\n', start - 1) + 1
      if (raw.slice(lineStart, start).trim() !== '') return null
      let end = pair.key.range[1]
      const valueRange = (pair.value as { range?: [number, number, number] } | null)?.range
      if (valueRange) end = Math.max(end, valueRange[1])
      while (end > start && (raw[end - 1] === '\n' || raw[end - 1] === '\r')) end--
      let lineEnd = raw.indexOf('\n', end)
      if (lineEnd === -1) lineEnd = raw.length
      if (lineEnd > end && raw[lineEnd - 1] === '\r') lineEnd--
      pairRanges.set(key, { start: lineStart, end, lineEnd })
    }
  }

  for (const [key, value] of Object.entries(updatedFields)) {
    if (value === undefined) continue
    const range = pairRanges.get(key)
    if (!range) {
      additions.push(serializeFrontmatterPair(key, value, eol))
      continue
    }
    if (Object.prototype.hasOwnProperty.call(current, key) && valuesEqual(current[key], value)) {
      continue
    }
    const text = serializeFrontmatterPair(key, value, eol)
    const trailing = raw.slice(range.end, range.lineEnd)
    const keepComment = !text.includes('\n') && /^\s+#/.test(trailing)
    edits.push({ start: range.start, end: range.lineEnd, text: keepComment ? text + trailing : text })
  }
  for (const [key, range] of pairRanges) {
    if (Object.prototype.hasOwnProperty.call(updatedFields, key) && updatedFields[key] !== undefined) {
      continue
    }
    // Remove the whole line(s) of the pair, including the line break after it.
    let start = range.start
    let end = range.lineEnd
    if (raw[end] === '\r') end++
    if (raw[end] === '\n') end++
    if (end >= raw.length) {
      // Last line of the block: drop the line break before it instead (the block's closing
      // `---` supplies its own)
      if (raw[start - 1] === '\n') start--
      if (raw[start - 1] === '\r') start--
    }
    edits.push({ start, end, text: '' })
  }

  let next = raw
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    next = next.slice(0, edit.start) + edit.text + next.slice(edit.end)
  }
  if (additions.length > 0) {
    const separator = next.length === 0 || next.endsWith('\n') ? '' : eol
    next = `${next}${separator}${additions.join(eol)}`
  }

  const check = yaml.parseDocument(next)
  if (check.errors.length > 0) return null
  const expected = Object.fromEntries(
    Object.entries(updatedFields).filter(([, value]) => value !== undefined)
  )
  const actual = (check.toJS() ?? {}) as Record<string, unknown>
  const normalizedExpected = yaml.parse(yaml.stringify(expected)) ?? {}
  return valuesEqual(actual, normalizedExpected) ? next : null
}

/**
 * Writes `updatedFields` (the complete new set of properties) into the document's frontmatter.
 * Only the keys that changed, were added or were removed are rewritten; everything else stays
 * byte for byte. A frontmatter block that isn't valid YAML is never touched: the document is
 * returned unchanged (the properties panel tells the user to fix it in the source).
 */
export function updateFrontmatterInMarkdown(
  markdown: string,
  updatedFields: Record<string, unknown>
): string {
  const eol = markdown.includes('\r\n') ? '\r\n' : '\n'
  const match = markdown.match(FRONTMATTER_BLOCK)
  if (!match) {
    const serializedYaml = yaml.stringify(updatedFields, { lineWidth: 0 }).trimEnd().split('\n').join(eol)
    const body = markdown.startsWith('\n') ? markdown.slice(1) : markdown
    return `---${eol}${serializedYaml}${eol}---${eol}${body}`
  }
  const { frontmatter, frontmatterError } = extractFrontmatter(markdown)
  if (!frontmatter || frontmatterError) return markdown

  const raw = match[1]
  const rawStart = markdown.indexOf('\n') + 1
  let nextRaw = spliceFrontmatterFields(raw, frontmatter, updatedFields, eol)
  if (nextRaw === null) {
    // Fallback for unusual layouts: still keep comments and formatting where the library can.
    const doc = yaml.parseDocument(raw)
    for (const key of Object.keys(frontmatter)) {
      if (updatedFields[key] === undefined) doc.delete(key)
    }
    for (const [key, value] of Object.entries(updatedFields)) {
      if (value !== undefined && !valuesEqual(frontmatter[key], value)) doc.set(key, value)
    }
    nextRaw = doc.toString({ lineWidth: 0 }).replace(/\n+$/, '').split(/\r?\n/).join(eol)
  }
  return markdown.slice(0, rawStart) + nextRaw + markdown.slice(rawStart + raw.length)
}

/** Number of lines taken by a leading frontmatter block (0 when there is none). */
function frontmatterLineCount(markdown: string, totalLines: number): number {
  const match = markdown.match(FRONTMATTER_BLOCK)
  if (!match) return 0
  if (!match[2]) return totalLines
  let count = 0
  for (let i = 0; i < match[0].length; i++) if (match[0][i] === '\n') count++
  return count
}

export function extractHeadings(markdown: string): HeadingItem[] {
  const lines = markdown.split(/\r?\n/)
  const headings: HeadingItem[] = []
  const fence = createFenceTracker()

  for (let i = frontmatterLineCount(markdown, lines.length); i < lines.length; i++) {
    const line = lines[i]
    if (fence.update(line) !== 'outside') continue

    const m = parseAtxHeadingLine(line)
    if (m) {
      const depth = m.depth
      const text = m.content.replace(/[#*`~[\]]/g, '').trim()
      const id = text
        .toLowerCase()
        .replace(/[^\w\s-]/g, '')
        .replace(/\s+/g, '-')
      headings.push({
        depth,
        text,
        line: i + 1,
        id: `${id}-${i + 1}`
      })
    }
  }
  return headings
}

export function extractWikiLinks(markdown: string): WikiLinkOccurrence[] {
  const lines = markdown.split(/\r?\n/)
  const results: WikiLinkOccurrence[] = []
  const fence = createFenceTracker()

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (fence.update(line) !== 'outside') continue

    const regex = /\[\[([^[\]|]+)(?:\|([^[\]]+))?\]\]/g
    let match: RegExpExecArray | null
    while ((match = regex.exec(line)) !== null) {
      const rawTarget = match[1].trim()
      const alias = match[2]?.trim()
      const colonIdx = rawTarget.indexOf(':')
      const isCrossRootExplicit = colonIdx > 0
      results.push({
        target: isCrossRootExplicit ? rawTarget.slice(colonIdx + 1).trim() : rawTarget,
        alias,
        line: i + 1,
        isCrossRootExplicit,
        explicitRootName: isCrossRootExplicit ? rawTarget.slice(0, colonIdx).trim() : undefined
      })
    }
  }
  return results
}

export function extractLocalAssetReferences(markdown: string): LocalAssetReference[] {
  const results: LocalAssetReference[] = []
  const seen = new Set<string>()
  // `[^\][]` / `[^)\s[\]]` keep each match attempt from rescanning the rest of a long line.
  const mdImageOrLink = /!?\[[^\][]*\]\(([^)\s[\]]+)(?:\s+"[^"]*")?\)/g
  let m: RegExpExecArray | null
  while ((m = mdImageOrLink.exec(markdown)) !== null) {
    const rawUrl = m[1].trim()
    if (
      !rawUrl ||
      rawUrl.startsWith('http://') ||
      rawUrl.startsWith('https://') ||
      rawUrl.startsWith('mailto:') ||
      rawUrl.startsWith('#') ||
      rawUrl.startsWith('data:') ||
      rawUrl.startsWith('klartext-asset://')
    ) {
      continue
    }
    const decoded = decodeURIComponent(rawUrl).replace(/^\.\//, '')
    if (!seen.has(decoded)) {
      seen.add(decoded)
      results.push({
        rawUrl,
        normalizedPath: decoded,
        isExcalidrawSvg: decoded.endsWith('.excalidraw.svg') || decoded.endsWith('.excalidraw')
      })
    }
  }
  return results
}

export function rewriteAssetLinksInMarkdown(
  markdown: string,
  replacements: Record<string, string>
): string {
  return markdown.replace(/(!?\[[^\]]*\]\()([^)\s]+)((?:\s+"[^"]*")?\))/g, (full, prefix, url, suffix) => {
    const clean = decodeURIComponent(url.trim()).replace(/^\.\//, '')
    if (replacements[url]) {
      return `${prefix}${replacements[url]}${suffix}`
    }
    if (replacements[clean]) {
      return `${prefix}${replacements[clean]}${suffix}`
    }
    return full
  })
}

function transformInlineExtendedSyntax(line: string): string {
  // Split by inline code spans (`...`) so we never mutate inside inline code
  const segments = line.split(/(`+[^`]*`+)/g)
  return segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg
      // ==highlight==
      let out = seg.replace(/==([^=\n]+)==/g, '<mark class="klartext-highlight">$1</mark>')
      // >!spoiler!< (Reddit / GitLab style inline spoiler)
      out = out.replace(
        />!([^!\n]+)!<\s*/g,
        '<span class="klartext-spoiler" title="Hover or click to reveal">$1</span>'
      )
      // :icon[IconName]: (Untitled UI inline icon)
      out = out.replace(/:icon\[([a-zA-Z0-9_-]+)\]:/g, (full, iconName: string) => {
        const svg = renderUntitledIconToSvgHtml(iconName, 16)
        if (!svg) return full
        return `<span class="klartext-inline-icon-wrap" data-icon="${iconName}">${svg}</span>`
      })
      return out
    })
    .join('')
}

export interface ImageAltMetadata {
  caption: string
  width?: number
  align?: 'left' | 'center' | 'right'
}

export function parseImageAltMetadata(rawAlt: string): ImageAltMetadata {
  const parts = rawAlt.split('|').map((s) => s.trim())
  const captionParts: string[] = []
  let width: number | undefined
  let align: 'left' | 'center' | 'right' | undefined

  for (const part of parts) {
    const wMatch =
      part.match(/^(?:width|w)\s*=\s*(\d+)(?:px)?$/i) ||
      part.match(/^(\d{2,4})(?:x\d{2,4})?(?:px)?$/i)
    if (wMatch) {
      const n = Number(wMatch[1])
      if (n >= 40 && n <= 2400) {
        width = n
        continue
      }
    }
    const aMatch = part.match(/^(?:align|a)\s*=\s*(left|center|right)$/i) || part.match(/^(left|center|right)$/i)
    if (aMatch) {
      align = aMatch[1].toLowerCase() as 'left' | 'center' | 'right'
      continue
    }
    captionParts.push(part)
  }

  return {
    caption: captionParts.join(' | ').trim(),
    width,
    align
  }
}

export function formatImageAltMetadata(meta: ImageAltMetadata): string {
  const parts: string[] = []
  if (meta.caption.trim()) {
    parts.push(meta.caption.trim())
  }
  if (meta.width && meta.width >= 40) {
    parts.push(`width=${Math.round(meta.width)}`)
  }
  if (meta.align && meta.align !== 'left') {
    parts.push(`align=${meta.align}`)
  }
  return parts.join('|')
}

function preprocessExtensions(
  markdown: string,
  rootId: string,
  headingsForToc: HeadingItem[] = []
): {
  processed: string
  mermaidBlocks: Array<{ index: number; code: string; startLine: number }>
} {
  const mermaidBlocks: Array<{ index: number; code: string; startLine: number }> = []
  const lines = markdown.split(/\r?\n/)
  const outLines: string[] = []

  let i = 0
  // Backtick and tilde fences, closed only by a matching fence, so nothing inside is transformed
  const fence = createFenceTracker()
  while (i < lines.length) {
    const line = lines[i]

    // Detect Mermaid code fence (only when not inside another fence)
    if (!fence.inFence && /^\s*```mermaid\s*$/i.test(line)) {
      const startLine = i + 1
      fence.update(line)
      i++
      const codeLines: string[] = []
      while (i < lines.length && fence.update(lines[i]) !== 'close') {
        codeLines.push(lines[i])
        i++
      }
      i++ // skip closing fence
      const idx = mermaidBlocks.length
      const code = codeLines.join('\n')
      mermaidBlocks.push({ index: idx, code, startLine })
      outLines.push(
        `<div class="klartext-mermaid-placeholder" data-mermaid-index="${idx}" data-start-line="${startLine}"></div>`
      )
      continue
    }

    // Detect Notion-style Bookmark Card block: :::bookmark [url] ... :::
    const bookmarkHeaderMatch =
      !fence.inFence
        ? line.match(/^\s*:::bookmark(?:\s+(https?:\/\/\S+))?\s*$/i)
        : null
    if (bookmarkHeaderMatch) {
      i++
      const props: Record<string, string> = {}
      if (bookmarkHeaderMatch[1]) {
        props.url = bookmarkHeaderMatch[1].trim()
      }
      while (i < lines.length && !/^\s*:::\s*$/.test(lines[i])) {
        const kv = lines[i].match(/^([a-zA-Z0-9_-]+):\s*(.*)$/)
        if (kv) {
          props[kv[1].trim().toLowerCase()] = kv[2].trim()
        }
        i++
      }
      i++ // skip closing :::
      const rawUrl = props.url && isSafeUrl(props.url) ? props.url : '#'
      let domain = props.domain || ''
      if (!domain && rawUrl.startsWith('http')) {
        try {
          domain = new URL(rawUrl).hostname.replace(/^www\./, '')
        } catch {
          domain = ''
        }
      }
      const title = (props.title || domain || rawUrl).replace(/[<>&"]/g, '')
      const desc = (props.description || '').replace(/[<>&"]/g, '')
      const safeDomain = domain.replace(/[<>&"]/g, '')
      outLines.push(
        `<div class="klartext-bookmark-card"><div class="klartext-bookmark-title"><a href="${rawUrl}" target="_blank" rel="noopener noreferrer">${title}</a></div>${desc ? `<div class="klartext-bookmark-desc">${desc}</div>` : ''}<div class="klartext-bookmark-domain">${safeDomain || rawUrl}</div></div>`
      )
      continue
    }

    // Fence delimiters and everything inside a fence stay exactly as written
    if (fence.update(line) !== 'outside') {
      outLines.push(line)
      i++
      continue
    }

    // Detect [[_TOC_]] or [TOC] on its own line (GitLab / Extended Markdown Table of Contents)
    if (/^\s*(?:\[\[_TOC_\]\]|\[TOC\])\s*$/i.test(line)) {
      if (headingsForToc.length > 0) {
        const items = headingsForToc
          .map((h) => {
            const indent = Math.max(0, (h.depth - 1) * 14)
            return `<li style="margin-left:${indent}px"><a href="#${h.id}">${h.text}</a></li>`
          })
          .join('')
        outLines.push(
          `<nav class="klartext-toc"><div class="klartext-toc-title">Table of Contents</div><ul>${items}</ul></nav>`
        )
      } else {
        outLines.push(
          `<nav class="klartext-toc"><div class="klartext-toc-title">Table of Contents</div></nav>`
        )
      }
      i++
      continue
    }

    // Detect Callout blocks: > [!NOTE] Title or > [!faq]- Title
    const calloutMatch = line.match(/^>\s*\[!([a-zA-Z0-9_-]+)\]([+-])?\s*(.*)$/i)
    if (calloutMatch) {
      const kind = calloutMatch[1].toUpperCase()
      const title = calloutMatch[3].trim() || kind
      const bodyLines: string[] = []
      i++
      while (i < lines.length && /^>\s?(.*)$/.test(lines[i])) {
        bodyLines.push(lines[i].replace(/^>\s?/, ''))
        i++
      }
      outLines.push(
        `<div class="klartext-callout klartext-callout-${kind.toLowerCase()}" data-callout="${kind}"><div class="klartext-callout-title">${title}</div><div class="klartext-callout-body">\n\n${bodyLines.join('\n')}\n\n</div></div>`
      )
      continue
    }

    // Detect Definition List: Term line followed by one or more `: Definition` lines
    if (
      line.trim().length > 0 &&
      !line.startsWith('#') &&
      !line.startsWith('>') &&
      !line.startsWith('-') &&
      !line.startsWith('*') &&
      !line.startsWith('|') &&
      i + 1 < lines.length &&
      /^:\s+(.+)$/.test(lines[i + 1])
    ) {
      const term = transformInlineExtendedSyntax(line.trim())
      i++
      const defs: string[] = []
      while (i < lines.length && /^:\s+(.+)$/.test(lines[i])) {
        defs.push(transformInlineExtendedSyntax(lines[i].replace(/^:\s+/, '').trim()))
        i++
      }
      outLines.push(
        `<dl class="klartext-deflist"><dt>${term}</dt>${defs.map((d) => `<dd>${d}</dd>`).join('')}</dl>`
      )
      continue
    }

    // Transform [[WikiLink|Alias]] inline outside code spans
    const wikiReplaced = line
      .split(/(`+[^`]*`+)/g)
      .map((seg, segIdx) => {
        if (segIdx % 2 === 1) return seg
        return seg.replace(/(?<!!)\[\[([^[\]|]+)(?:\|([^[\]]+))?\]\]/g, (_m, target, alias) => {
          const cleanTarget = String(target).trim()
          const label = alias ? String(alias).trim() : cleanTarget
          const isCrossRoot = cleanTarget.includes(':')
          return `<a href="#wikilink:${encodeURIComponent(cleanTarget)}" class="klartext-wikilink ${isCrossRoot ? 'klartext-wikilink-crossroot' : ''}" data-wikilink="${encodeURIComponent(cleanTarget)}">${label}</a>`
        })
      })
      .join('')

    // Rewrite relative image paths to klartext-asset://<rootId>/<path>
    const assetReplaced = wikiReplaced.replace(
      /!\[([^\]]*)\]\(([^)\s]+)((?:\s+"[^"]*")?)\)/g,
      (full, alt, rawSrc, titlePart) => {
        if (!isSafeUrl(rawSrc)) {
          return `![${alt}]()`
        }
        if (
          rawSrc.startsWith('http://') ||
          rawSrc.startsWith('https://') ||
          rawSrc.startsWith('data:image/') ||
          rawSrc.startsWith('klartext-asset://')
        ) {
          return full
        }
        const cleanRel = rawSrc.replace(/^\.\//, '')
        if (cleanRel.includes('..')) {
          return `![${alt}]()`
        }
        return `![${alt}](klartext-asset://${encodeURIComponent(rootId)}/${cleanRel}${titlePart})`
      }
    )

    outLines.push(transformInlineExtendedSyntax(assetReplaced))
    i++
  }

  return {
    processed: outLines.join('\n'),
    mermaidBlocks
  }
}

// A start tag in serialized HTML, with its attributes (quoted values may contain `>`).
const START_TAG = /<([a-zA-Z][a-zA-Z0-9:-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)(\s*\/?)>/g
const TAG_ATTRIBUTE = /(\s+)([^\s"'>/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'=<>`]+))?/g
const UNSAFE_URL = /^["']?\s*(?:javascript|vbscript|data:text\/html|file):/i

/**
 * Removes `on*` event attributes and neutralizes `href`/`src` with a dangerous scheme, only inside
 * start tags. Text content (code blocks, inline code, paragraphs) is never touched, so code that
 * shows `<img onerror=…>` displays as written.
 */
export function stripUnsafeAttributes(html: string): string {
  return html.replace(START_TAG, (_tag, name: string, attributes: string, end: string) => {
    const kept = attributes.replace(
      TAG_ATTRIBUTE,
      (attribute: string, space: string, attrName: string, value: string | undefined) => {
        if (/^on/i.test(attrName)) return ''
        if (/^(?:href|src)$/i.test(attrName) && value !== undefined && UNSAFE_URL.test(value)) {
          return `${space}${attrName}="#"`
        }
        return attribute
      }
    )
    return `<${name}${kept}${end}>`
  })
}

export const markdownSanitizeSchema = {
  ...defaultSchema,
  protocols: {
    ...defaultSchema.protocols,
    src: ['http', 'https', 'klartext-asset', 'data'],
    href: ['http', 'https', 'mailto', 'klartext-asset']
  },
  tagNames: [
    ...(defaultSchema.tagNames || []),
    'div',
    'span',
    'nav',
    'mark',
    'kbd',
    'u',
    'sup',
    'sub',
    'details',
    'summary',
    'dl',
    'dt',
    'dd',
    'math',
    'semantics',
    'mrow',
    'mi',
    'mo',
    'mn',
    'msup',
    'msub',
    'mfrac',
    'msqrt',
    'mtext',
    'annotation',
    'input',
    'svg',
    'path'
  ],
  // rehype-sanitize matches hast property names, not HTML attribute names: `className` (not `class`),
  // `ariaHidden`, `strokeWidth`, `strokeLineCap`, `dataMermaidIndex` (not `aria-hidden`,
  // `stroke-width`, `data-mermaid-index`). A hyphenated entry never matches and the attribute is
  // dropped. Look names up with `property-information` (`find(html | svg, 'aria-hidden').property`).
  // A unit test checks that every entry here is a real hast property name.
  attributes: {
    ...defaultSchema.attributes,
    '*': ['className', 'id', 'ariaLabel', 'title'],
    div: [
      'className',
      'dataMermaidIndex', // slides splice the Mermaid SVG in by this index
      'dataStartLine',
      'dataCallout'
    ],
    details: ['open', 'className'],
    li: ['style', 'className'],
    a: ['href', 'className', 'dataWikilink', 'target', 'rel'], // dataWikilink: preview click + hover preview
    img: ['src', 'alt', 'title', 'width', 'height', 'className'],
    input: [['type', 'checkbox'], 'checked', 'disabled', 'className'],
    code: ['className'],
    span: ['className', 'style', 'ariaHidden', 'title', 'dataIcon'],
    // inline :icon[…]: SVGs (svg/path are parsed in the SVG space: strokeLineCap, capital C)
    svg: [
      'viewBox',
      'width',
      'height',
      'stroke',
      'strokeWidth',
      'fill',
      'strokeLineCap',
      'strokeLineJoin',
      'ariaHidden',
      'className'
    ],
    path: ['d', 'stroke', 'strokeWidth', 'fill', 'strokeLineCap', 'strokeLineJoin']
  }
}

export async function renderMarkdownDocument(
  markdown: string,
  options: { rootId?: string; allowRawHtml?: boolean } = {}
): Promise<RenderedMarkdownResult> {
  const rootId = options.rootId || 'default-root'
  const { frontmatter, frontmatterRaw, body } = extractFrontmatter(markdown)
  const headings = extractHeadings(markdown)
  const wikiLinks = extractWikiLinks(markdown)
  const assetReferences = extractLocalAssetReferences(markdown)
  const { processed, mermaidBlocks } = preprocessExtensions(body, rootId, headings)

  const processor = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkFrontmatter, ['yaml'])
    .use(remarkMath)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeRaw)
    .use(rehypeSanitize, markdownSanitizeSchema as any)
    .use(rehypeKatex)
    .use(rehypeStringify)

  // Dangerous link schemes (javascript:, vbscript:, data:text/html, file:) are dropped by
  // rehype-sanitize's protocol allowlist, which only sees real links, so code shows them as typed.
  const file = await processor.process(processed)
  let html = String(file)

  // Extra defense-in-depth strip for any residual dangerous tags, event handler attributes or URL
  // schemes. rehype-sanitize already removes all of these; this pass matters for the HTML export,
  // which uses this string in the main process without DOMPurify. Text in rehype-stringify output
  // has `<` escaped, so the tag patterns can't match text; attributes are only edited inside tags.
  html = stripUnsafeAttributes(
    html
      .replace(/<(script|iframe|object|embed|applet|meta|link)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
      .replace(/<(script|iframe|object|embed|applet|meta|link)\b[^>]*\/?>/gi, '')
  )

  // Apply color-coded syntax highlighting to fenced <pre><code> blocks
  html = html.replace(
    /<pre><code(?:\s+class="language-([^"]*)")?>([\s\S]*?)<\/code><\/pre>/g,
    (_m, lang, encodedCode) => {
      // Back to plain text; highlightCodeToHtml escapes it again before it becomes HTML.
      const decoded = decodeCharacterReferences(String(encodedCode))
      const highlighted = highlightCodeToHtml(decoded, lang || '')
      return `<pre class="klartext-codeblock"><code class="language-${lang || 'text'}">${highlighted}</code></pre>`
    }
  )

  // Apply image resize/alignment/caption metadata (e.g. ![Caption|width=420|align=center](url)) in rendered HTML
  html = html.replace(/<img\s+([^>]*?)>/gi, (fullImg, attrs: string) => {
    const altMatch = attrs.match(/\balt="([^"]*)"/i)
    if (!altMatch) return fullImg
    const rawAlt = altMatch[1]
    if (!rawAlt.includes('|')) return fullImg
    const meta = parseImageAltMetadata(rawAlt)
    if (!meta.width && !meta.align) return fullImg
    const updatedAttrs = attrs.replace(
      /\balt="[^"]*"/i,
      `alt="${meta.caption.replace(/"/g, '&quot;')}"`
    )
    const widthAttr = meta.width ? ` width="${meta.width}"` : ''
    const alignClass = meta.align ? ` klartext-img-align-${meta.align}` : ''
    return `<img ${updatedAttrs}${widthAttr} class="klartext-preview-img${alignClass}">`
  })


  const plainWords = body
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#*`~>_[\]()!-]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)

  const wordCount = plainWords.length
  const charCount = markdown.length
  const readingTimeMinutes = Math.max(1, Math.ceil(wordCount / 200))

  return {
    html,
    frontmatter,
    frontmatterRaw,
    headings,
    wikiLinks,
    assetReferences,
    mermaidBlocks,
    wordCount,
    charCount,
    readingTimeMinutes
  }
}

export function formatMarkdownTable(rawTable: string): string {
  const lines = rawTable
    .trim()
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  if (lines.length < 2) return rawTable

  // Escaped pipes (`\|`) and pipes inside code spans stay in their cell
  const rows = lines.map((line) => splitTableRow(line))

  const colCount = Math.max(...rows.map((r) => r.length))
  const colWidths = new Array(colCount).fill(3)

  rows.forEach((row, rIdx) => {
    if (rIdx === 1 && row.every((c) => /^:?-{2,}:?$/.test(c))) return
    for (let c = 0; c < colCount; c++) {
      const val = row[c] || ''
      colWidths[c] = Math.max(colWidths[c], val.length)
    }
  })

  return rows
    .map((row, rIdx) => {
      const isSeparator = rIdx === 1 && row.every((c) => /^:?-{1,}:?$/.test(c))
      const cells: string[] = []
      for (let c = 0; c < colCount; c++) {
        const val = row[c] || ''
        if (isSeparator) {
          const leftColon = val.startsWith(':')
          const rightColon = val.endsWith(':')
          const dashLen = Math.max(3, colWidths[c])
          if (leftColon && rightColon) {
            cells.push(`:${'-'.repeat(dashLen - 2)}:`)
          } else if (rightColon) {
            cells.push(`${'-'.repeat(dashLen - 1)}:`)
          } else if (leftColon) {
            cells.push(`:${'-'.repeat(dashLen - 1)}`)
          } else {
            cells.push('-'.repeat(dashLen))
          }
        } else {
          cells.push(val.padEnd(colWidths[c], ' '))
        }
      }
      return `| ${cells.join(' | ')} |`
    })
    .join('\n')
}

function lineEndingOf(markdown: string): string {
  return markdown.includes('\r\n') ? '\r\n' : '\n'
}

export function formatAllTablesInMarkdown(markdown: string): string {
  const eol = lineEndingOf(markdown)
  const lines = markdown.split(/\r?\n/)
  const kinds = classifyMarkdownLines(lines)
  const out: string[] = []
  const isRow = (idx: number) =>
    kinds[idx] === 'text' && lines[idx].trim().startsWith('|') && lines[idx].trim().endsWith('|')
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    if (isRow(i) && i + 1 < lines.length && kinds[i + 1] === 'text' && lines[i + 1].trim().startsWith('|')) {
      const tableLines: string[] = []
      while (i < lines.length && isRow(i)) {
        tableLines.push(lines[i])
        i++
      }
      out.push(formatMarkdownTable(tableLines.join('\n')))
      continue
    }
    out.push(line)
    i++
  }

  return out.join(eol)
}


/** `#   Heading  ##` -> `# Heading`, without regexes that backtrack on long lines. */
function normalizeAtxHeading(line: string): string {
  const heading = parseAtxHeadingLine(line)
  if (!heading) return line
  let text = heading.content
  let end = text.length
  while (end > 0 && text[end - 1] === '#') end--
  if (end < text.length && end > 0 && /\s/.test(text[end - 1])) {
    text = text.slice(0, end).trimEnd()
  }
  return `${'#'.repeat(heading.depth)} ${text}`
}

export function formatMarkdownDocument(markdown: string): string {
  const eol = lineEndingOf(markdown)
  // Preserve YAML frontmatter untouched
  const fmMatch = markdown.match(/^(---\r?\n[\s\S]*?\r?\n---\r?\n?)/)
  const fmPrefix = fmMatch ? fmMatch[1] : ''
  const rawBody = fmMatch ? markdown.slice(fmMatch[1].length) : markdown

  // First align all GFM tables
  const tableFormatted = formatAllTablesInMarkdown(rawBody)
  const lines = tableFormatted.split(/\r?\n/)
  const kinds = classifyMarkdownLines(lines)
  const out: string[] = []
  let blankCount = 0

  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]
    if (kinds[i] !== 'text') {
      // Code is never edited; only trailing whitespace on a fence delimiter line is dropped.
      out.push(kinds[i] === 'fence-delimiter' ? line.slice(0, trimmedEndLength(line)) : line)
      blankCount = 0
      continue
    }

    // Trim trailing whitespace, but keep a two-space hard line break followed by more text
    const end = trimmedEndLength(line)
    const nextIsText = i + 1 < lines.length && kinds[i + 1] === 'text' && lines[i + 1].trim() !== ''
    const isHardBreak = end > 0 && line.endsWith('  ') && nextIsText && !line.slice(end).includes('\t')
    if (!isHardBreak) line = line.slice(0, end)

    if (line.length === 0) {
      blankCount++
      if (blankCount <= 2) {
        out.push('')
      }
      continue
    }
    blankCount = 0

    if (THEMATIC_BREAK.test(line)) {
      out.push(line)
      continue
    }

    // Normalize ATX heading spacing: `#   Heading` -> `# Heading`
    line = normalizeAtxHeading(line)

    // Standardize unordered list markers (`* item` or `+ item` -> `- item`)
    const listMatch = line.match(/^(\s*)[*+]\s+(.+)$/)
    if (listMatch) {
      line = `${listMatch[1]}- ${listMatch[2]}`
    }

    // Normalize task list checkbox `[X]` -> `[x]`
    line = line.replace(/^(\s*-\s+)\[X\](\s+)/, '$1[x]$2')

    out.push(line)
  }

  let first = 0
  while (first < out.length && out[first] === '') first++
  const kept = out.slice(first)
  // Leading spaces of an opening paragraph are insignificant; code keeps its indentation.
  const firstContentLine = lines.findIndex((l) => l.trim() !== '')
  if (kept.length > 0 && firstContentLine !== -1 && kinds[firstContentLine] === 'text') {
    kept[0] = kept[0].trimStart()
  }
  while (kept.length > 0 && kept[kept.length - 1] === '') kept.pop()
  const cleanedBody = kept.join(eol)
  if (!cleanedBody && !fmPrefix) return ''
  return `${fmPrefix}${cleanedBody}${eol}`
}

/**
 * `<img src="…" alt="…">` -> `![alt](src)` (alt kept only when it comes after src, as before).
 * Scans with indexOf instead of a backtracking regex, so a long run of unclosed tags stays linear.
 */
function convertImgTagsToMarkdown(html: string): string {
  const lower = html.toLowerCase()
  let out = ''
  let pos = 0
  for (;;) {
    let start = lower.indexOf('<img', pos)
    while (start !== -1 && /[a-z0-9_]/i.test(lower[start + 4] ?? '')) {
      start = lower.indexOf('<img', start + 4)
    }
    if (start === -1) break
    const end = html.indexOf('>', start)
    if (end === -1) break
    const tag = html.slice(start, end + 1)
    const srcMatches = Array.from(tag.matchAll(/src=["']([^"']+)["']/gi))
    if (srcMatches.length === 0) {
      out += html.slice(pos, end + 1)
      pos = end + 1
      continue
    }
    let replacement = ''
    for (let k = srcMatches.length - 1; k >= 0 && !replacement; k--) {
      const src = srcMatches[k]
      const after = tag.slice((src.index ?? 0) + src[0].length)
      const altMatches = Array.from(after.matchAll(/alt=["']([^"']*)["']/gi))
      if (altMatches.length > 0) {
        replacement = `![${altMatches[altMatches.length - 1][1]}](${src[1]})`
      }
    }
    if (!replacement) replacement = `![](${srcMatches[srcMatches.length - 1][1]})`
    out += html.slice(pos, start) + replacement
    pos = end + 1
  }
  return out + html.slice(pos)
}

export function convertHtmlToMarkdown(html: string): string {
  if (!html || !html.trim()) return ''
  let md = html
    .replace(/<head[\s\S]*?<\/head>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')

  // Convert HTML tables into formatted GFM tables
  md = md.replace(/<table\b[^>]*>([\s\S]*?)<\/table>/gi, (_m, tableInner) => {
    const rowMatches = String(tableInner).match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)
    if (!rowMatches || rowMatches.length === 0) return ''
    const rows: string[][] = []
    for (const rowHtml of rowMatches) {
      const cellMatches = rowHtml.match(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi) || []
      const cells = cellMatches.map((c) =>
        c
          .replace(/<[^>]+>/g, '')
          .replace(/&nbsp;|\u00a0/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
      )
      if (cells.length > 0) rows.push(cells)
    }
    if (rows.length === 0) return ''
    const cols = Math.max(...rows.map((r) => r.length))
    const header = rows[0]
    const sep = new Array(cols).fill('---')
    const body = rows.slice(1)
    const rawTable = [
      `| ${header.join(' | ')} |`,
      `| ${sep.join(' | ')} |`,
      ...body.map((r) => `| ${r.join(' | ')} |`)
    ].join('\n')
    return `\n\n${formatMarkdownTable(rawTable)}\n\n`
  })

  // Headings
  for (let level = 1; level <= 6; level++) {
    const hashes = '#'.repeat(level)
    const re = new RegExp(`<h${level}\\b[^>]*>([\\s\\S]*?)<\\/h${level}>`, 'gi')
    md = md.replace(re, (_m, inner) => `\n\n${hashes} ${String(inner).replace(/<[^>]+>/g, '').trim()}\n\n`)
  }

  // Code blocks
  md = md.replace(/<pre\b[^>]*>\s*<code(?:\s+class="[^"]*language-([a-z0-9_-]+)[^"]*")?[^>]*>([\s\S]*?)<\/code>\s*<\/pre>/gi, (_m, lang, code) => {
    // Character references stay as they are until the single decode at the end (decoding here too
    // would turn `&amp;lt;` into `<`). Klartext's own line-number gutter is not part of the code.
    const cleanCode = String(code)
      .replace(/<span class="klartext-code-linenum"[^>]*>[^<]*<\/span>/g, '')
      .replace(/<[^>]+>/g, '')
    return `\n\n\`\`\`${lang || ''}\n${cleanCode.trim()}\n\`\`\`\n\n`
  })

  // Inline formatting
  md = md
    .replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**')
    .replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*')
    .replace(/<(del|s|strike)\b[^>]*>([\s\S]*?)<\/\1>/gi, '~~$2~~')
    .replace(/<mark\b[^>]*>([\s\S]*?)<\/mark>/gi, '==$1==')
    .replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
    .replace(/<kbd\b[^>]*>([\s\S]*?)<\/kbd>/gi, '<kbd>$1</kbd>')
    .replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, '[$2]($1)')
  md = convertImgTagsToMarkdown(md)
  md = md
    .replace(/<hr\b[^>]*\/?>/gi, '\n\n---\n\n')
    .replace(/<br\b[^>]*\/?>/gi, '\n')
    .replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, (_m, inner) => {
      const clean = String(inner).replace(/<[^>]+>/g, '').trim()
      return `\n\n> ${clean.split(/\r?\n/).join('\n> ')}\n\n`
    })
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_m, inner) => `- ${String(inner).replace(/<[^>]+>/g, '').trim()}\n`)
    .replace(/<\/?(ul|ol|p|div)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')

  // Decode once, after every tag is gone, so decoded `<` text can't be mistaken for a tag.
  md = decodeCharacterReferences(md)
    .replace(/\u00a0/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  return md
}

export function convertDelimitedTextToTable(text: string): string {
  const lines = text
    .trim()
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0)
  if (lines.length === 0) return text
  const delimiter = lines[0].includes('\t') ? '\t' : ','
  const parsed = lines.map((l) => l.split(delimiter).map((c) => c.trim()))
  const cols = Math.max(...parsed.map((r) => r.length))
  const header = parsed[0]
  const sep = new Array(cols).fill('---')
  const body = parsed.slice(1)
  const raw = [
    `| ${header.join(' | ')} |`,
    `| ${sep.join(' | ')} |`,
    ...body.map((r) => `| ${r.join(' | ')} |`)
  ].join('\n')
  return formatMarkdownTable(raw)
}
