import fs from 'fs'
import os from 'os'
import path from 'path'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  PRINT_WINDOW_OPTIONS,
  renderHtmlToPdf,
  withPrintCsp,
  type PrintWindow
} from '../../main/export/pdf-render'

function fakeWindow(opts: { failLoad?: Error } = {}) {
  const seen: { filePath?: string; fileContent?: string; dirExistedDuringLoad?: boolean } = {}
  const win = {
    loadFile: vi.fn(async (filePath: string) => {
      seen.filePath = filePath
      seen.fileContent = fs.readFileSync(filePath, 'utf-8')
      seen.dirExistedDuringLoad = fs.existsSync(path.dirname(filePath))
      if (opts.failLoad) throw opts.failLoad
    }),
    webContents: { printToPDF: vi.fn(async () => Buffer.from('%PDF-1.7 fake')) },
    destroy: vi.fn()
  } satisfies PrintWindow
  return { win, seen }
}

describe('PDF export rendering through a temp file', () => {
  let tmpRoot: string
  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'klartext-pdf-test-'))
  })
  afterEach(() => fs.rmSync(tmpRoot, { recursive: true, force: true }))

  it('renders a document larger than the 2 MB data: URL limit from a private temp folder', async () => {
    const big = `<!DOCTYPE html><html><head><title>t</title></head><body><img src="data:image/png;base64,${'A'.repeat(3 * 1024 * 1024)}"></body></html>`
    const { win, seen } = fakeWindow()
    const pdf = await renderHtmlToPdf(big, { createWindow: () => win, tmpRoot })
    expect(pdf.toString()).toContain('%PDF')
    expect(seen.filePath).toBeDefined()
    // Loaded from a fresh folder inside the temp root, under a random name
    expect(path.dirname(path.dirname(seen.filePath!))).toBe(tmpRoot)
    expect(seen.fileContent!.length).toBeGreaterThan(3 * 1024 * 1024)
    expect(seen.fileContent).toContain('Content-Security-Policy')
    // Cleaned up afterwards, window destroyed
    expect(fs.readdirSync(tmpRoot)).toEqual([])
    expect(win.destroy).toHaveBeenCalled()
  })

  it('cleans up and does not put document content in the error when loading fails', async () => {
    const secret = 'TOP-SECRET-DOCUMENT-TEXT'
    const html = `<html><head></head><body>${secret}</body></html>`
    const failure = Object.assign(
      new Error(`ERR_FAILED (-2) loading 'data:text/html,${secret}'`),
      { code: 'ERR_FAILED' }
    )
    const { win } = fakeWindow({ failLoad: failure })
    const err = await renderHtmlToPdf(html, { createWindow: () => win, tmpRoot }).catch((e) => e)
    expect(err).toBeInstanceOf(Error)
    expect(String(err.message)).not.toContain(secret)
    expect(String(err.message)).toContain('ERR_FAILED')
    expect(fs.readdirSync(tmpRoot)).toEqual([])
    expect(win.destroy).toHaveBeenCalled()
  })

  it('blocks scripts and local file loads in the print page', () => {
    const out = withPrintCsp('<!DOCTYPE html><html><HEAD><title>x</title></HEAD><body></body></html>')
    const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(out)?.[1] ?? ''
    expect(out.indexOf('Content-Security-Policy')).toBeLessThan(out.indexOf('<title>'))
    expect(csp).toContain("default-src 'none'")
    expect(csp).not.toMatch(/file:|\*/)
    expect(PRINT_WINDOW_OPTIONS.webPreferences).toMatchObject({
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      javascript: false
    })
  })
})
