import { describe, it, expect } from 'vitest'
import { Text } from '@codemirror/state'
import { detectTableAtCursor } from '../../renderer/features/editor/table-at-cursor'
import { detectMarkdownTableAtPosition } from '../../shared/markdown/knowledge-features'

describe('detectTableAtCursor', () => {
  const md = [
    '# Doc',
    '',
    'a | b in prose',
    '',
    '| Name | Value |',
    '| --- | --- |',
    '| x | 1 |',
    '| y | 2 |',
    '',
    'tail'
  ].join('\n')
  const doc = Text.of(md.split('\n'))

  it('gives the same result as scanning the whole document, at every position', () => {
    for (let pos = 0; pos <= md.length; pos++) {
      expect(detectTableAtCursor(doc, pos)).toEqual(detectMarkdownTableAtPosition(md, pos))
    }
  })
})
