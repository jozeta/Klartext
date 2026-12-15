import fs from 'fs'
import os from 'os'
import path from 'path'
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { MultiRootRegistry } from '../../main/workspace/multi-root-registry'
import { ExportService } from '../../main/export/export-service'

describe('HTML/PDF export inlines only images from the document’s own root', () => {
  let tmp: string
  let service: ExportService

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'klartext-export-inline-'))
    const alpha = path.join(tmp, 'alpha')
    const beta = path.join(tmp, 'beta')
    fs.mkdirSync(path.join(alpha, 'assets'), { recursive: true })
    fs.mkdirSync(beta, { recursive: true })
    fs.writeFileSync(path.join(alpha, '.env'), 'API_TOKEN=supersecret-value') // secret-scan:allow
    fs.writeFileSync(path.join(alpha, 'notes.txt'), 'private notes')
    fs.writeFileSync(path.join(alpha, 'assets', 'pic.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    fs.writeFileSync(path.join(alpha, 'assets', 'Logo.SVG'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
    fs.writeFileSync(path.join(beta, 'other.png'), Buffer.from([1, 2, 3]))
    const registry = new MultiRootRegistry(path.join(tmp, 'user-data'))
    registry.addRoot({ id: 'root-alpha', name: 'Alpha', path: alpha, assetDir: 'assets' })
    registry.addRoot({ id: 'root-beta', name: 'Beta', path: beta, assetDir: 'assets' })
    service = new ExportService(registry)
  })
  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }))

  const exportDoc = (markdown: string) =>
    service.generateStandaloneHtml({ rootId: 'root-alpha', relativePath: 'doc.md', markdown })

  it('inlines image files from the same root', async () => {
    const html = await exportDoc('![a](assets/pic.png)\n\n![b](assets/Logo.SVG)')
    expect(html).toContain('src="data:image/png;base64,iVBORw=="')
    expect(html).toContain('src="data:image/svg+xml;base64,')
    expect(html).not.toContain('klartext-asset://')
  })

  it('does not inline non-image files such as .env', async () => {
    const html = await exportDoc('![x](.env)\n\n![y](notes.txt)')
    const secret = Buffer.from('API_TOKEN=supersecret-value').toString('base64')
    expect(html).not.toContain(secret)
    expect(html).not.toContain(Buffer.from('private notes').toString('base64'))
    expect(html).not.toContain('data:image')
  })

  it('does not inline images from another root', async () => {
    const html = await exportDoc('![o](klartext-asset://root-beta/other.png)')
    expect(html).not.toContain(Buffer.from([1, 2, 3]).toString('base64'))
    expect(html).toContain('klartext-asset://root-beta/other.png')
  })

  // Creating symlinks on Windows needs extra privileges.
  it.skipIf(process.platform === 'win32')(
    'does not inline a non-image file reached through an image-named symlink',
    async () => {
      const alpha = path.join(tmp, 'alpha')
      fs.symlinkSync(path.join(alpha, '.env'), path.join(alpha, 'assets', 'logo.png'))
      fs.symlinkSync(path.join(alpha, 'notes.txt'), path.join(alpha, 'assets', 'chart.svg'))
      const html = await exportDoc('![l](assets/logo.png)\n\n![c](assets/chart.svg)')
      expect(html).not.toContain(Buffer.from('API_TOKEN=supersecret-value').toString('base64'))
      expect(html).not.toContain(Buffer.from('private notes').toString('base64'))
      expect(html).not.toContain('data:image')
    }
  )

  it.skipIf(process.platform === 'win32')(
    'still inlines an image reached through a symlink inside the root',
    async () => {
      const alpha = path.join(tmp, 'alpha')
      fs.symlinkSync(path.join(alpha, 'assets', 'pic.png'), path.join(alpha, 'alias.png'))
      const html = await exportDoc('![a](alias.png)')
      expect(html).toContain('src="data:image/png;base64,iVBORw=="')
    }
  )
})
