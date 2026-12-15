// Where an accepted AI result goes in the document.
//
// Accepting a result used to fall back to replacing the whole document whenever the text the
// request was made for could no longer be found verbatim (the user edited it while the model was
// running, or edited the "Selected text" box). The whole document is now replaced only when the
// request was for the whole document; otherwise the caller tells the user and offers to insert
// the result at the cursor instead.

import { toLf } from '../editor/line-endings'

export const AI_RESULT_NOT_PLACED_MESSAGE =
  "The selected text changed, so the result can't be placed. Copy it or insert it at the cursor."

/**
 * The document's new text (with "\n" line endings), or null when the target can't be found.
 * `mode` 'replace' puts the result in place of the target; 'insert-below' adds it after it.
 */
export function placeAIResult(params: {
  documentText: string
  targetText: string
  proposedText: string
  wholeDocument: boolean
  mode: 'replace' | 'insert-below'
}): string | null {
  const doc = toLf(params.documentText)
  const target = toLf(params.targetText)
  const proposed = toLf(params.proposedText)
  if (params.wholeDocument) {
    return params.mode === 'replace' ? proposed : `${doc}\n\n${proposed}`
  }
  if (!target.trim()) return null
  const index = doc.indexOf(target)
  if (index < 0) return null
  const end = index + target.length
  const insert = params.mode === 'replace' ? proposed : `${target}\n\n${proposed}`
  return doc.slice(0, index) + insert + doc.slice(end)
}

/** Enter in an instruction field submits only what the Run button would. */
export function canSubmitAIInstruction(instruction: string, isStreaming: boolean | undefined): boolean {
  return instruction.trim().length > 0 && !isStreaming
}

/**
 * The text an AI request works on: the first candidate (explicit snippet, editor selection, DOM
 * selection) that occurs in the document, so its result can be put back in place. With none, or
 * when the selection is the whole document, the request is for the whole document.
 */
export function chooseAITarget(
  documentText: string,
  candidates: ReadonlyArray<string | undefined | null>
): { text: string; wholeDocument: boolean } {
  const doc = toLf(documentText)
  for (const candidate of candidates) {
    const text = toLf(candidate ?? '').trim()
    if (!text || !doc.includes(text)) continue
    if (text === doc.trim()) break
    return { text, wholeDocument: false }
  }
  return { text: documentText, wholeDocument: true }
}
