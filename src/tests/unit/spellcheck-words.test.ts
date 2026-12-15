import { describe, it, expect } from 'vitest'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { history, undoDepth } from '@codemirror/commands'
import {
  createSpellcheckExtension,
  setSpellcheckWords
} from '../../renderer/features/editor/spellcheck-extension'

function misspelled(state: EditorState): string[] {
  const words: string[] = []
  for (const set of state.facet(EditorView.decorations)) {
    if (typeof set === 'function') continue
    set.between(0, state.doc.length, (from, to) => void words.push(state.sliceDoc(from, to)))
  }
  return words
}

describe('spellcheck words without recreating the editor', () => {
  const make = () =>
    EditorState.create({
      doc: 'The qwzxv word and the qwzxv again.',
      extensions: [
        history(),
        createSpellcheckExtension({ enabled: true, languages: ['en-US'], customWords: [] })
      ]
    })

  it('"Ignore" hides every occurrence of the word, also after edits move it', () => {
    let state = make()
    expect(misspelled(state)).toEqual(['qwzxv', 'qwzxv'])
    state = state.update({ effects: setSpellcheckWords.of({ customWords: [], ignoredWords: ['qwzxv'] }) }).state
    expect(misspelled(state)).toEqual([])
    state = state.update({ changes: { from: 0, insert: 'Moved: ' } }).state
    expect(misspelled(state)).toEqual([])
  })

  it('keeps the undo history when the dictionary changes', () => {
    let state = make()
    state = state.update({ changes: { from: 0, insert: 'Edit. ' } }).state
    expect(undoDepth(state)).toBe(1)
    state = state.update({ effects: setSpellcheckWords.of({ customWords: ['qwzxv'], ignoredWords: [] }) }).state
    expect(misspelled(state)).toEqual([])
    expect(undoDepth(state)).toBe(1)
  })
})
