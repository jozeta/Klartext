import fs from 'fs'
import os from 'os'
import path from 'path'
import { describe, it, expect, afterEach } from 'vitest'
import { atomicWriteFile, atomicWriteFileSync } from '../../main/workspace/multi-root-registry'

describe('atomicWriteFile: concurrent writes to one path', () => {
  let tmp: string
  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }))

  it('resolves all 50 concurrent writes and leaves exactly one of the inputs', async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'klartext-atomic-conc-'))
    const target = path.join(tmp, 'doc.md')
    const inputs = Array.from({ length: 50 }, (_, i) => `write ${i} `.repeat(200 + i))
    const results = await Promise.allSettled(inputs.map((c) => atomicWriteFile(target, c)))
    expect(results.filter((r) => r.status === 'rejected')).toEqual([])
    const final = fs.readFileSync(target, 'utf-8')
    expect(inputs).toContain(final)
    // Writes to one path run in order, so the last one wins.
    expect(final).toBe(inputs[inputs.length - 1])
    expect(fs.readdirSync(tmp)).toEqual(['doc.md'])
  })

  it('a failed write does not block later writes to the same path', async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'klartext-atomic-conc-'))
    const target = path.join(tmp, 'occupied')
    fs.mkdirSync(target)
    fs.writeFileSync(path.join(target, 'child.md'), 'x')
    const first = atomicWriteFile(target, 'a')
    const ok = path.join(tmp, 'ok.md')
    await expect(first).rejects.toThrow()
    fs.rmSync(target, { recursive: true })
    await atomicWriteFile(target, 'b')
    await atomicWriteFile(ok, 'c')
    expect(fs.readFileSync(target, 'utf-8')).toBe('b')
  })

  it('the sync variant uses a unique temp name (no fixed pid-timestamp name)', () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'klartext-atomic-conc-'))
    const target = path.join(tmp, 'state.json')
    const now = Date.now
    Date.now = () => 1234
    try {
      // A stale temp file from an earlier crashed write with the old fixed name must not be reused.
      const oldName = `${target}.klartext-${process.pid}-1234.tmp`
      fs.mkdirSync(oldName)
      atomicWriteFileSync(target, '{}')
      expect(fs.readFileSync(target, 'utf-8')).toBe('{}')
    } finally {
      Date.now = now
    }
  })
})
