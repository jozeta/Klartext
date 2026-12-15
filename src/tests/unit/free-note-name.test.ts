import { describe, it, expect } from 'vitest'
import { createNoteWithFreeName } from '../../renderer/features/workspace/free-note-name'

function fakeRoot(existing: string[]) {
  const files = new Set(existing.map((f) => f.toLowerCase()))
  const create = async (relPath: string) => {
    if (files.has(relPath.toLowerCase())) throw new Error(`"${relPath}" already exists`)
    files.add(relPath.toLowerCase())
  }
  return { files, create }
}

describe('createNoteWithFreeName', () => {
  it('uses the plain name when it is free', async () => {
    const root = fakeRoot([])
    expect(await createNoteWithFreeName('Clip', root.create)).toBe('Clip.md')
  })

  it('never overwrites: picks -2, -3, … when the name is taken', async () => {
    const root = fakeRoot(['Clip.md', 'clip-2.md'])
    expect(await createNoteWithFreeName('Clip', root.create)).toBe('Clip-3.md')
    expect(root.files.has('clip.md')).toBe(true)
  })

  it('passes other errors through instead of retrying', async () => {
    const create = async () => {
      throw new Error('Security rejection')
    }
    await expect(createNoteWithFreeName('Clip', create)).rejects.toThrow('Security rejection')
  })
})
