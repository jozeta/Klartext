import fs from 'fs'
import path from 'path'
import { describe, it, expect } from 'vitest'

// The DOC_DELETE and DOC_CREATE handlers take paths from the renderer. They must stay confined by
// the path guard, DOC_DELETE must never fall back to a permanent recursive delete, and DOC_CREATE
// must never overwrite.

const handlersSource = fs.readFileSync(
  path.resolve(__dirname, '../../main/ipc/handlers/index.ts'),
  'utf-8'
)

function handlerBody(channel: string): string {
  const start = handlersSource.indexOf(`ipcMain.handle(IPC_CHANNELS.${channel},`)
  expect(start, `${channel} handler`).toBeGreaterThan(-1)
  const next = handlersSource.indexOf('ipcMain.handle(', start + 1)
  return handlersSource.slice(start, next === -1 ? undefined : next)
}

describe('DOC_DELETE / DOC_CREATE handlers', () => {
  it('DOC_DELETE resolves through the path guard and moves to the OS trash, never rm', () => {
    const body = handlerBody('DOC_DELETE')
    expect(body).toContain('RootScopedPathSchema.parse')
    expect(body).toContain('resolveScopedEntryPath')
    expect(body).toContain('moveEntryToTrash')
    expect(body).toContain('shell.trashItem')
    expect(body).not.toMatch(/\.rm\(|rmSync|unlink|rmdir/)
  })

  it('DOC_CREATE resolves through the path guard and creates exclusively', () => {
    const body = handlerBody('DOC_CREATE')
    expect(body).toContain('DocWriteRequestSchema.parse')
    expect(body).toContain('resolveScopedEntryPath')
    expect(body).toContain('createFileExclusive')
    expect(body).not.toContain('atomicWriteFile')
  })
})
