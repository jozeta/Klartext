/**
 * Shared helpers that tell code apart from prose in Markdown, so that tools which rewrite a
 * document (formatting, link refactoring, table editing) never touch code blocks or code spans.
 * Every helper here runs in linear time: they are used on whole documents and on very long lines.
 */

export type FenceLineKind = 'open' | 'close' | 'inside' | 'outside'

export interface FenceTracker {
  readonly inFence: boolean
  /** Feeds the next line and says whether it opens, closes, sits inside or outside a fence. */
  update(line: string): FenceLineKind
}

const FENCE_OPEN = /^\s*(`{3,}|~{3,})/
const FENCE_CLOSE = /^\s*(`{3,}|~{3,})\s*$/

/**
 * Tracks fenced code blocks line by line: backtick and tilde fences, closed only by a fence of the
 * same character that is at least as long as the opener (CommonMark). A backtick line whose info
 * string contains a backtick is an inline code span, not a fence.
 */
export function createFenceTracker(): FenceTracker {
  let fenceChar = ''
  let fenceLength = 0
  return {
    get inFence() {
      return fenceLength > 0
    },
    update(line: string): FenceLineKind {
      if (fenceLength === 0) {
        const open = FENCE_OPEN.exec(line)
        if (!open) return 'outside'
        const marker = open[1]
        if (marker[0] === '`' && line.slice(open[0].length).includes('`')) return 'outside'
        fenceChar = marker[0]
        fenceLength = marker.length
        return 'open'
      }
      const close = FENCE_CLOSE.exec(line)
      if (close && close[1][0] === fenceChar && close[1].length >= fenceLength) {
        fenceChar = ''
        fenceLength = 0
        return 'close'
      }
      return 'inside'
    }
  }
}

export type MarkdownLineKind = 'fence-delimiter' | 'fence' | 'indented-code' | 'text'

const LIST_ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])(?:\s|$)/
/** `***`, `- - -`, `___` (CommonMark thematic break). */
export const THEMATIC_BREAK = /^ {0,3}([-*_])[ \t]*(?:\1[ \t]*){2,}$/

function leadingColumns(line: string): number {
  let cols = 0
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === ' ') cols++
    else if (ch === '\t') cols += 4 - (cols % 4)
    else break
  }
  return cols
}

function isBlank(line: string): boolean {
  return line.trim().length === 0
}

/**
 * Classifies every line as a fence delimiter, a line inside a fenced code block, part of an
 * indented code block, or ordinary text. Indented lines that continue a list item or a paragraph are text.
 */
export function classifyMarkdownLines(lines: string[]): MarkdownLineKind[] {
  const kinds: MarkdownLineKind[] = new Array(lines.length)
  const fence = createFenceTracker()
  let inListContext = false
  let previousBlank = true
  let previousIndentedCode = false

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (fence.inFence) {
      kinds[i] = fence.update(line) === 'close' ? 'fence-delimiter' : 'fence'
      previousBlank = false
      previousIndentedCode = false
      continue
    }
    const blank = isBlank(line)
    if (blank) {
      kinds[i] = 'text'
      previousBlank = true
      continue
    }
    const indent = leadingColumns(line)
    if (indent >= 4 && (previousIndentedCode || (previousBlank && !inListContext))) {
      kinds[i] = 'indented-code'
      previousBlank = false
      previousIndentedCode = true
      continue
    }
    previousIndentedCode = false
    previousBlank = false
    if (fence.update(line) === 'open') {
      kinds[i] = 'fence-delimiter'
      continue
    }
    kinds[i] = 'text'
    if (THEMATIC_BREAK.test(line)) inListContext = false
    else if (LIST_ITEM.test(line)) inListContext = true
    else if (indent === 0) inListContext = false
  }
  return kinds
}

/** Start (inclusive) and end (exclusive) offsets of every inline code span on one line. */
export function findInlineCodeRanges(line: string): Array<[number, number]> {
  const runs: Array<{ start: number; length: number }> = []
  for (let i = 0; i < line.length; ) {
    if (line[i] !== '`') {
      i++
      continue
    }
    let j = i
    while (j < line.length && line[j] === '`') j++
    runs.push({ start: i, length: j - i })
    i = j
  }
  // For each run, the index of the next run with the same length (closing candidate).
  const nextSameLength = new Array<number>(runs.length).fill(-1)
  const lastSeen = new Map<number, number>()
  for (let r = runs.length - 1; r >= 0; r--) {
    nextSameLength[r] = lastSeen.get(runs[r].length) ?? -1
    lastSeen.set(runs[r].length, r)
  }
  const ranges: Array<[number, number]> = []
  for (let r = 0; r < runs.length; ) {
    const closer = nextSameLength[r]
    if (closer === -1) {
      r++
      continue
    }
    ranges.push([runs[r].start, runs[closer].start + runs[closer].length])
    r = closer + 1
  }
  return ranges
}

/** Replaces each character of the given ranges with a space, keeping every offset unchanged. */
export function maskRanges(line: string, ranges: Array<[number, number]>): string {
  if (ranges.length === 0) return line
  let out = ''
  let pos = 0
  for (const [start, end] of ranges) {
    if (start < pos) continue
    out += line.slice(pos, start) + ' '.repeat(end - start)
    pos = end
  }
  return out + line.slice(pos)
}

/**
 * Offsets of the pipes that separate cells in a GFM table row. Escaped pipes (`\|`) and pipes
 * inside code spans belong to the cell text.
 */
export function tableCellSeparatorOffsets(line: string): number[] {
  const codeRanges = findInlineCodeRanges(line)
  const offsets: number[] = []
  let rangeIdx = 0
  for (let i = 0; i < line.length; i++) {
    while (rangeIdx < codeRanges.length && codeRanges[rangeIdx][1] <= i) rangeIdx++
    if (rangeIdx < codeRanges.length && codeRanges[rangeIdx][0] <= i) {
      i = codeRanges[rangeIdx][1] - 1
      continue
    }
    const ch = line[i]
    if (ch === '\\') {
      i++
      continue
    }
    if (ch === '|') offsets.push(i)
  }
  return offsets
}

/** Splits a GFM table row into trimmed cells, keeping `\|` and code spans inside their cell. */
export function splitTableRow(line: string): string[] {
  const row = line.trim()
  const offsets = tableCellSeparatorOffsets(row)
  const bounds = [-1, ...offsets, row.length]
  let first = 0
  let last = bounds.length - 1
  if (offsets.length > 0 && offsets[0] === 0) first = 1
  if (offsets.length > 0 && offsets[offsets.length - 1] === row.length - 1 && last - 1 > first) last--
  const cells: string[] = []
  for (let b = first; b < last; b++) {
    cells.push(row.slice(bounds[b] + 1, bounds[b + 1]).trim())
  }
  return cells
}

/**
 * Parses an ATX heading line (`## Title`) without backtracking regexes. Returns the depth and the
 * text after the hashes (trimmed), or null when the line isn't a heading.
 */
export function parseAtxHeadingLine(line: string): { depth: number; content: string } | null {
  let depth = 0
  while (depth < line.length && line[depth] === '#') depth++
  if (depth === 0 || depth > 6) return null
  if (line.length < depth + 2 || !/\s/.test(line[depth])) return null
  return { depth, content: line.slice(depth).trim() }
}

/** Length of `line` without trailing spaces and tabs (linear, unlike `/[ \t]+$/`). */
export function trimmedEndLength(line: string): number {
  let end = line.length
  while (end > 0 && (line[end - 1] === ' ' || line[end - 1] === '\t')) end--
  return end
}
