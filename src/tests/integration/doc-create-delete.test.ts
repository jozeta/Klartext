import fs from 'fs'
import os from 'os'
import path from 'path'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createFileExclusive, moveEntryToTrash } from '../../main/workspace/entry-ops'

// DOC_CREATE must never overwrite an existing file, and DOC_DELETE moves items to the OS trash
// instead of deleting them for good.

describe('createFileExclusive (DOC_CREATE)', () => {
  let dir: string
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'klartext-create-'))
  })
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

  it('creates a new file with the given content, including missing parent folders', async () => {
    const target = path.join(dir, 'sub', 'note-copy.md')
    await createFileExclusive(target, '# Hello\n')
    expect(fs.readFileSync(target, 'utf-8')).toBe('# Hello\n')
  })

  it('refuses to overwrite an existing file and leaves it untouched', async () => {
    const target = path.join(dir, 'note-copy.md')
    fs.writeFileSync(target, 'precious edits')
    await expect(createFileExclusive(target, 'pasted copy')).rejects.toThrow(
      '"note-copy.md" already exists'
    )
    expect(fs.readFileSync(target, 'utf-8')).toBe('precious edits')
  })

  it('refuses when a folder has that name', async () => {
    fs.mkdirSync(path.join(dir, 'Notes.md'))
    await expect(createFileExclusive(path.join(dir, 'Notes.md'), 'x')).rejects.toThrow(
      /already exists/
    )
  })
})

describe('moveEntryToTrash (DOC_DELETE)', () => {
  let dir: string
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'klartext-trash-'))
  })
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

  it('hands the path to the OS trash', async () => {
    const target = path.join(dir, 'a.md')
    fs.writeFileSync(target, 'x')
    const trashItem = vi.fn(async () => {})
    await moveEntryToTrash(target, trashItem)
    expect(trashItem).toHaveBeenCalledWith(target)
  })

  it('reports an error and deletes nothing when the trash fails (no fallback to rm)', async () => {
    const folder = path.join(dir, 'Folder')
    fs.mkdirSync(folder)
    fs.writeFileSync(path.join(folder, 'inside.md'), 'keep me')
    const trashItem = vi.fn(async () => {
      throw new Error('Trash is not available on this volume')
    })
    await expect(moveEntryToTrash(folder, trashItem)).rejects.toThrow(
      /Could not move "Folder" to the trash: Trash is not available on this volume\. Nothing was deleted\./
    )
    expect(fs.readFileSync(path.join(folder, 'inside.md'), 'utf-8')).toBe('keep me')
  })

  it('does nothing when the item is already gone', async () => {
    const trashItem = vi.fn(async () => {})
    await moveEntryToTrash(path.join(dir, 'missing.md'), trashItem)
    expect(trashItem).not.toHaveBeenCalled()
  })
})
