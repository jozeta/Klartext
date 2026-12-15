import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'

/**
 * The print page only shows the exported HTML: no scripts, no local files (images are already
 * inlined as data: URLs; remote images keep working as they did before), no forms or frames.
 */
export const PRINT_PAGE_CSP =
  "default-src 'none'; img-src data: https: http:; style-src 'unsafe-inline'; font-src data:"

/** Hidden window used to print the export HTML to PDF. */
export const PRINT_WINDOW_OPTIONS = {
  show: false,
  webPreferences: {
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    webSecurity: true,
    javascript: false
  }
} as const

/** The parts of a BrowserWindow used for printing (kept small so it can be faked in tests). */
export interface PrintWindow {
  loadFile(filePath: string): Promise<void>
  webContents: { printToPDF(options: { printBackground: boolean; pageSize: 'A4' }): Promise<Buffer> }
  destroy(): void
}

/** Adds the print-page CSP as the first element of <head> (or of the document if it has none). */
export function withPrintCsp(html: string): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${PRINT_PAGE_CSP}" />`
  const head = /<head(\s[^>]*)?>/i.exec(html)
  if (!head) return meta + html
  const at = head.index + head[0].length
  return html.slice(0, at) + meta + html.slice(at)
}

/**
 * Renders export HTML to a PDF. The HTML is written to a file in a new private folder under the
 * temp directory and loaded from there (a data: URL is capped at 2 MB by Chromium, which documents
 * with inlined images easily exceed). The folder is removed afterwards, whatever happens. Errors
 * never include the HTML or its URL, because the document's content must not end up in a message.
 */
export async function renderHtmlToPdf(
  html: string,
  options: { createWindow: () => PrintWindow; tmpRoot?: string }
): Promise<Buffer> {
  const tmpDir = await fs.promises.mkdtemp(path.join(options.tmpRoot ?? os.tmpdir(), 'klartext-pdf-'))
  try {
    const htmlPath = path.join(tmpDir, `${crypto.randomBytes(8).toString('hex')}.html`)
    await fs.promises.writeFile(htmlPath, withPrintCsp(html), { flag: 'wx', mode: 0o600 })
    const win = options.createWindow()
    try {
      try {
        await win.loadFile(htmlPath)
      } catch (err) {
        const code = (err as { code?: unknown }).code
        throw new Error(
          `Could not load the document for PDF export${typeof code === 'string' ? ` (${code})` : ''}`
        )
      }
      return await win.webContents.printToPDF({ printBackground: true, pageSize: 'A4' })
    } finally {
      win.destroy()
    }
  } finally {
    await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined)
  }
}
