/**
 * Linear-time helpers for picking apart HTML from the web (Web Clipper, URL metadata).
 *
 * The input comes from any page a user pastes a link to, so it is hostile. Regular expressions such
 * as `<script[^>]*>[\s\S]*?<\/script>` or `<[^>]+>` take quadratic time on many unclosed tags and
 * can freeze the main process for minutes. Everything here scans forward with indexOf and never
 * looks at a character more than a fixed number of times.
 */

/** Lowercases A-Z only, so indexes stay aligned with the original string. */
function lowerAscii(s: string): string {
  return s.replace(/[A-Z]+/g, (m) => m.toLowerCase())
}

function isTagNameEnd(ch: string | undefined): boolean {
  return ch === undefined || ch === '>' || ch === '/' || ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f'
}

function isSpace(ch: string | undefined): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f'
}

/** Finds the next `>` at or after `from`, remembering the last answer so repeated calls stay linear. */
class GtFinder {
  private from = -1
  private found = -2
  constructor(private readonly s: string) {}
  next(at: number): number {
    if (this.found !== -2 && at >= this.from && (this.found === -1 || at <= this.found)) {
      return this.found
    }
    this.from = at
    this.found = this.s.indexOf('>', at)
    return this.found
  }
}

export interface OpenTag {
  name: string
  /** Index of `<`. */
  start: number
  /** Index just after the tag's `>`. */
  end: number
  /** Text between the tag name and `>`. */
  attrs: string
}

/** Iterates start tags `<name ...>` for the given (lowercase) names, in document order. */
class TagScanner {
  private readonly lower: string
  private readonly gt: GtFinder
  constructor(
    private readonly html: string,
    private readonly names: string[]
  ) {
    this.lower = lowerAscii(html)
    this.gt = new GtFinder(html)
  }

  /** Next start tag at or after `from` whose name is in `names` (or `only`), or null. */
  nextOpen(from: number, only?: Set<string>): OpenTag | null {
    let i = this.lower.indexOf('<', from)
    while (i !== -1) {
      for (const name of this.names) {
        if (only && !only.has(name)) continue
        if (
          this.lower.startsWith(name, i + 1) &&
          isTagNameEnd(this.lower[i + 1 + name.length])
        ) {
          const close = this.gt.next(i + 1)
          // No `>` anywhere after this point: there can be no further complete tag.
          if (close === -1) return null
          return { name, start: i, end: close + 1, attrs: this.html.slice(i + 1 + name.length, close) }
        }
      }
      i = this.lower.indexOf('<', i + 1)
    }
    return null
  }

  /** Finds `</name>` (spaces allowed before `>`) at or after `from`: [start, end) or null. */
  findClose(name: string, from: number): [number, number] | null {
    const needle = '</' + name
    let j = this.lower.indexOf(needle, from)
    while (j !== -1) {
      let k = j + needle.length
      while (isSpace(this.lower[k])) k++
      if (this.lower[k] === '>') return [j, k + 1]
      j = this.lower.indexOf(needle, j + 1)
    }
    return null
  }
}

/**
 * Replaces each element `<name ...>inner</name>` (the first closing tag of the same name ends it,
 * like a lazy regex) with `replace(...)`. Returning null keeps the element as it is.
 */
export function replaceElements(
  html: string,
  names: string[],
  replace: (name: string, attrs: string, inner: string) => string | null
): string {
  const scanner = new TagScanner(html, names)
  const live = new Set(names)
  let out = ''
  let pos = 0
  let from = 0
  while (live.size > 0) {
    const open = scanner.nextOpen(from, live)
    if (!open) break
    const close = scanner.findClose(open.name, open.end)
    if (!close) {
      // No closing tag after here, so no later start tag of this name can be closed either.
      live.delete(open.name)
      from = open.start
      continue
    }
    const replacement = replace(open.name, open.attrs, html.slice(open.end, close[0]))
    if (replacement !== null) {
      out += html.slice(pos, open.start) + replacement
      pos = close[1]
    }
    from = close[1]
  }
  return out + html.slice(pos)
}

/** The first element of one of `names` that has a closing tag: its inner HTML, or null. */
export function firstElementInner(html: string, name: string): string | null {
  let found: string | null = null
  replaceElements(html, [name], (_n, _a, inner) => {
    if (found === null) found = inner
    return null
  })
  return found
}

/**
 * Replaces start tags `<name ...>` and end tags `</name ...>` of the given names (without their
 * content) with `replace(name, attrs, isEnd)`.
 */
export function replaceTags(
  html: string,
  names: string[],
  replace: (name: string, attrs: string, isEnd: boolean) => string
): string {
  const lower = lowerAscii(html)
  const gt = new GtFinder(html)
  let out = ''
  let pos = 0
  let i = lower.indexOf('<', 0)
  while (i !== -1) {
    const isEnd = lower[i + 1] === '/'
    const nameAt = isEnd ? i + 2 : i + 1
    let matched = false
    for (const name of names) {
      if (lower.startsWith(name, nameAt) && isTagNameEnd(lower[nameAt + name.length])) {
        const close = gt.next(nameAt)
        if (close === -1) return out + html.slice(pos)
        out += html.slice(pos, i) + replace(name, html.slice(nameAt + name.length, close), isEnd)
        pos = close + 1
        i = lower.indexOf('<', pos)
        matched = true
        break
      }
    }
    if (!matched) i = lower.indexOf('<', i + 1)
  }
  return out + html.slice(pos)
}

/** Removes every tag: `<` up to the next `>` (as `/<[^>]+>/g` did, in linear time). */
export function stripTags(html: string): string {
  let out = ''
  let pos = 0
  let i = html.indexOf('<')
  while (i !== -1) {
    const close = html.indexOf('>', i + 1)
    if (close === -1) break
    if (close === i + 1) {
      // `<>` is not a tag
      i = html.indexOf('<', i + 1)
      continue
    }
    out += html.slice(pos, i)
    pos = close + 1
    i = html.indexOf('<', pos)
  }
  return out + html.slice(pos)
}

/** Removes `<!-- ... -->` comments; an unclosed comment is left as text. */
export function stripComments(html: string): string {
  let out = ''
  let pos = 0
  let i = html.indexOf('<!--')
  while (i !== -1) {
    const close = html.indexOf('-->', i + 4)
    if (close === -1) break
    out += html.slice(pos, i)
    pos = close + 3
    i = html.indexOf('<!--', pos)
  }
  return out + html.slice(pos)
}

/** Parses the attribute text of one tag. Names are lowercased; the first occurrence wins. */
export function parseAttributes(attrs: string): Map<string, string> {
  const result = new Map<string, string>()
  const n = attrs.length
  let i = 0
  while (i < n) {
    while (i < n && (isSpace(attrs[i]) || attrs[i] === '/')) i++
    const nameStart = i
    while (i < n && !isSpace(attrs[i]) && attrs[i] !== '=' && attrs[i] !== '/') i++
    const name = lowerAscii(attrs.slice(nameStart, i))
    while (i < n && isSpace(attrs[i])) i++
    let value = ''
    if (attrs[i] === '=') {
      i++
      while (i < n && isSpace(attrs[i])) i++
      const quote = attrs[i]
      if (quote === '"' || quote === "'") {
        const end = attrs.indexOf(quote, i + 1)
        value = attrs.slice(i + 1, end === -1 ? n : end)
        i = end === -1 ? n : end + 1
      } else {
        const valueStart = i
        while (i < n && !isSpace(attrs[i])) i++
        value = attrs.slice(valueStart, i)
      }
    }
    if (name && !result.has(name)) result.set(name, value)
    if (i === nameStart) i++
  }
  return result
}

/** Attributes of every `<meta>` tag, in document order. */
export function metaTags(html: string): Map<string, string>[] {
  const tags: Map<string, string>[] = []
  replaceTags(html, ['meta'], (_name, attrs, isEnd) => {
    if (!isEnd) tags.push(parseAttributes(attrs))
    return ''
  })
  return tags
}

/** Removes trailing spaces and tabs from every line. */
export function trimLineEnds(text: string): string {
  return text
    .split('\n')
    .map((line) => {
      let end = line.length
      while (end > 0 && (line[end - 1] === ' ' || line[end - 1] === '\t')) end--
      return line.slice(0, end)
    })
    .join('\n')
}
