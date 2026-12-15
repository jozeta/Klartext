// Finds the Markdown table around the cursor by looking only at the lines next to it.
//
// The editor used to pass the whole document (as a string, split into lines) to
// detectMarkdownTableAtPosition on every keystroke and cursor move, which is slow in large
// documents. Only the run of `|` lines around the cursor matters, so that is all that is read.

import type { Text } from '@codemirror/state'
import {
  detectMarkdownTableAtPosition,
  type DetectedMarkdownTable
} from '../../../shared/markdown/knowledge-features'

export function detectTableAtCursor(doc: Text, pos: number): DetectedMarkdownTable | null {
  const cursorLine = doc.lineAt(pos)
  if (!cursorLine.text.includes('|')) return null
  let first = cursorLine.number
  while (first > 1 && doc.line(first - 1).text.includes('|')) first--
  let last = cursorLine.number
  while (last < doc.lines && doc.line(last + 1).text.includes('|')) last++
  const from = doc.line(first).from
  const block = doc.sliceString(from, doc.line(last).to)
  const found = detectMarkdownTableAtPosition(block, pos - from)
  if (!found) return null
  const lineOffset = first - 1
  return {
    ...found,
    startLine0: found.startLine0 + lineOffset,
    endLine0: found.endLine0 + lineOffset
  }
}
