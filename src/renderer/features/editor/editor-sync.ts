// Keeps the CodeMirror document and the tab's content in step without feedback loops.
//
// When the tab's content changes from outside the editor (reload from disk, AI result, refactor),
// the editor is updated with a transaction marked as an external sync. Such transactions are not
// reported back as edits, so they never mark the tab dirty or schedule an autosave on their own.

import { Annotation, type EditorState, type TransactionSpec } from '@codemirror/state'
import { EditorView, type ViewUpdate } from '@codemirror/view'
import { toLf } from './line-endings'

const externalContentSync = Annotation.define<boolean>()

/**
 * The transaction that makes the editor show `content`, or null when it already does (line
 * endings don't count: the editor always uses "\n"). Only the changed middle part is replaced, so
 * the cursor and scroll position stay where they were.
 */
export function externalSyncTransaction(
  state: EditorState,
  content: string
): TransactionSpec | null {
  const next = toLf(content)
  const current = state.doc.toString()
  if (next === current) return null
  let start = 0
  const maxStart = Math.min(next.length, current.length)
  while (start < maxStart && next.charCodeAt(start) === current.charCodeAt(start)) start++
  let endCurrent = current.length
  let endNext = next.length
  while (
    endCurrent > start &&
    endNext > start &&
    next.charCodeAt(endNext - 1) === current.charCodeAt(endCurrent - 1)
  ) {
    endCurrent--
    endNext--
  }
  return {
    changes: { from: start, to: endCurrent, insert: next.slice(start, endNext) },
    annotations: externalContentSync.of(true)
  }
}

/** True when the update contains an edit made in the editor (not an external sync). */
export function isUserContentChange(update: Pick<ViewUpdate, 'docChanged' | 'transactions'>): boolean {
  return (
    update.docChanged &&
    update.transactions.some((tr) => tr.docChanged && !tr.annotation(externalContentSync))
  )
}

/**
 * Reports edits made in the editor. `getHandler` is read at the time of each edit, so the
 * handler always sees the component's current props and settings (not those from when the view
 * was created).
 */
export function contentChangeListener(getHandler: () => (text: string) => void) {
  return EditorView.updateListener.of((update) => {
    if (isUserContentChange(update)) getHandler()(update.state.doc.toString())
  })
}
