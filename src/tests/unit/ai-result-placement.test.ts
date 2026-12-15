import { describe, it, expect } from 'vitest'
import {
  canSubmitAIInstruction,
  chooseAITarget,
  placeAIResult
} from '../../renderer/features/ai/ai-result-placement'

describe('placeAIResult', () => {
  const doc = '# Title\n\nFirst paragraph.\n\nSecond paragraph.\n'

  it('replaces only the selected text', () => {
    expect(
      placeAIResult({
        documentText: doc,
        targetText: 'First paragraph.',
        proposedText: 'Better $& paragraph.',
        wholeDocument: false,
        mode: 'replace'
      })
    ).toBe('# Title\n\nBetter $& paragraph.\n\nSecond paragraph.\n')
  })

  it('does not replace the whole document when the selection is no longer found', () => {
    expect(
      placeAIResult({
        documentText: doc,
        targetText: 'Text that was edited away',
        proposedText: 'AI result',
        wholeDocument: false,
        mode: 'replace'
      })
    ).toBeNull()
    expect(
      placeAIResult({
        documentText: doc,
        targetText: 'gone',
        proposedText: 'AI result',
        wholeDocument: false,
        mode: 'insert-below'
      })
    ).toBeNull()
  })

  it('replaces the whole document only when the request was for the whole document', () => {
    expect(
      placeAIResult({
        documentText: doc + 'edited meanwhile',
        targetText: doc,
        proposedText: 'New doc',
        wholeDocument: true,
        mode: 'replace'
      })
    ).toBe('New doc')
  })

  it('inserts below the selection and matches CRLF documents', () => {
    expect(
      placeAIResult({
        documentText: 'a\r\nb\r\n',
        targetText: 'a\nb',
        proposedText: 'c',
        wholeDocument: false,
        mode: 'insert-below'
      })
    ).toBe('a\nb\n\nc\n')
  })
})

describe('canSubmitAIInstruction', () => {
  it('does not submit while a result is streaming', () => {
    expect(canSubmitAIInstruction('Summarise', true)).toBe(false)
    expect(canSubmitAIInstruction('  ', false)).toBe(false)
    expect(canSubmitAIInstruction('Summarise', false)).toBe(true)
  })
})

describe('chooseAITarget', () => {
  const doc = '# T\n\nAlpha beta.\n\nGamma.\n'

  it('uses the first selection that occurs in the document', () => {
    expect(chooseAITarget(doc, ['', 'not in doc', ' Alpha beta. '])).toEqual({
      text: 'Alpha beta.',
      wholeDocument: false
    })
  })

  it('treats no usable selection, or a select-all, as a whole-document request', () => {
    expect(chooseAITarget(doc, [undefined, 'rendered widget text'])).toEqual({
      text: doc,
      wholeDocument: true
    })
    expect(chooseAITarget(doc, [doc.trim()])).toEqual({ text: doc, wholeDocument: true })
  })
})
