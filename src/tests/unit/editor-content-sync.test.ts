// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import {
  contentChangeListener,
  externalSyncTransaction
} from '../../renderer/features/editor/editor-sync'
import {
  detectLineEnding,
  editorTextToFileText,
  toLf,
  withLineEnding
} from '../../renderer/features/editor/line-endings'

function makeView(content: string, onChange: { current: (text: string) => void }) {
  const parent = document.createElement('div')
  document.body.appendChild(parent)
  return new EditorView({
    state: EditorState.create({
      doc: toLf(content),
      extensions: [contentChangeListener(() => onChange.current)]
    }),
    parent
  })
}

describe('line endings', () => {
  it('detects CRLF files and converts editor text back to the file’s ending', () => {
    expect(detectLineEnding('a\r\nb')).toBe('crlf')
    expect(detectLineEnding('a\nb')).toBe('lf')
    expect(toLf('a\r\nb\rc')).toBe('a\nb\nc')
    expect(withLineEnding('a\nb\n', 'crlf')).toBe('a\r\nb\r\n')
    expect(withLineEnding('a\r\nb', 'lf')).toBe('a\nb')
    expect(editorTextToFileText('x\ny', 'old\r\nfile')).toBe('x\r\ny')
    expect(editorTextToFileText('x\ny', 'old\nfile')).toBe('x\ny')
  })
})

describe('editor ⇄ tab content sync', () => {
  it('a CRLF file opened and left untouched is not reported as an edit (no save)', () => {
    const file = '# Title\r\n\r\nLine\r\n'
    const emitted: string[] = []
    const view = makeView(file, { current: (t) => emitted.push(t) })
    // The [content] sync effect runs with the tab's (CRLF) content.
    expect(externalSyncTransaction(view.state, file)).toBeNull()
    expect(emitted).toEqual([])
    view.destroy()
  })

  it('an edit to a CRLF file is saved with CRLF', () => {
    const file = '# Title\r\n\r\nLine\r\n'
    const emitted: string[] = []
    const view = makeView(file, { current: (t) => emitted.push(t) })
    view.dispatch({ changes: { from: view.state.doc.length, insert: 'More\n' } })
    expect(emitted).toHaveLength(1)
    const toSave = editorTextToFileText(emitted[0], file)
    expect(toSave).toBe('# Title\r\n\r\nLine\r\nMore\r\n')
    view.destroy()
  })

  it('external content changes update the editor without being reported as edits', () => {
    const emitted: string[] = []
    const view = makeView('one\ntwo\nthree', { current: (t) => emitted.push(t) })
    view.dispatch({ selection: { anchor: 12 } })
    const spec = externalSyncTransaction(view.state, 'one\nTWO\nthree')
    expect(spec).not.toBeNull()
    view.dispatch(spec!)
    expect(view.state.doc.toString()).toBe('one\nTWO\nthree')
    expect(view.state.selection.main.head).toBe(12) // only the changed part was replaced
    expect(emitted).toEqual([])
    view.destroy()
  })

  it('edits reach the current handler, not the one from when the view was created', () => {
    const calls: string[] = []
    const handler = { current: (_t: string) => calls.push('old') }
    const view = makeView('a', handler)
    handler.current = () => calls.push('new')
    view.dispatch({ changes: { from: 1, insert: 'b' } })
    expect(calls).toEqual(['new'])
    view.destroy()
  })
})
