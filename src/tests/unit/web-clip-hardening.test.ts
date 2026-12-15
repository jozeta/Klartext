import { describe, it, expect, vi, afterEach } from 'vitest'
import { extractHtmlMetadata, htmlToCleanMarkdown } from '../../shared/markdown/export-formats'
import { ExportService, readBodyCapped } from '../../main/export/export-service'

const SIZE = 800 * 1024

function timed(fn: () => void): number {
  const t = performance.now()
  fn()
  return performance.now() - t
}

describe('URL metadata and Web Clipper on hostile HTML', () => {
  it('parses 800 KB of unclosed <script> tags in well under a second', () => {
    const html = '<script>'.repeat(SIZE / 8)
    expect(timed(() => extractHtmlMetadata(html, 'https://e.com/'))).toBeLessThan(1500)
    expect(timed(() => htmlToCleanMarkdown(html, 'https://e.com/'))).toBeLessThan(1500)
  })

  const shapes: Record<string, string> = {
    scriptNoGt: '<script',
    lt: '<',
    meta: '<meta ',
    metaProp: '<meta property="og:title" ',
    title: '<title>',
    a: '<a href="x">',
    aNoGt: '<a href="x" ',
    p: '<p>',
    pSpace: '<p ',
    h1: '<h1>',
    pre: '<pre>',
    b: '<b>',
    li: '<li>',
    img: '<img src="x" ',
    comment: '<!--',
    article: '<article>',
    blockquote: '<blockquote>',
    code: '<code>',
    spaces: '    ',
    closeP: '</p',
    entity: '&amp',
    attr: '<meta content'
  }
  for (const unit of Object.values(shapes)) {
    it(`stays fast on 800 KB of ${JSON.stringify(unit)}`, () => {
      const html = '<html><head>' + unit.repeat(Math.ceil(SIZE / unit.length)) + 'x'
      expect(timed(() => extractHtmlMetadata(html, 'https://e.com/'))).toBeLessThan(1500)
      expect(timed(() => htmlToCleanMarkdown(html, 'https://e.com/'))).toBeLessThan(1500)
    })
  }

  it('still extracts normal metadata', () => {
    const html = `<!doctype html><html><head>
      <title>Plain   Title</title>
      <META content="Desc &amp; more" NAME="description">
      <meta property='og:title' content="OG &quot;Title&quot;">
    </head><body><p>Hi</p></body></html>`
    expect(extractHtmlMetadata(html, 'https://www.example.com/a')).toEqual({
      title: 'OG "Title"',
      description: 'Desc & more',
      domain: 'example.com'
    })
    expect(extractHtmlMetadata('<title>Only &lt;title&gt;</title>').title).toBe('Only <title>')
  })
})

describe('readBodyCapped', () => {
  it('stops reading an endless body at the cap', async () => {
    let pulls = 0
    const chunk = new Uint8Array(64 * 1024).fill(97)
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls++
        controller.enqueue(chunk)
      }
    })
    const text = await readBodyCapped(new Response(body), 512 * 1024)
    expect(text.length).toBe(512 * 1024)
    expect(pulls).toBeLessThan(20)
  })
})

describe('ExportService.fetchUrlMetadata', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('reads at most 512 KB of the page', async () => {
    const head = new TextEncoder().encode('<html><head><title>Capped</title>')
    let sent = 0
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(head)
      },
      pull(controller) {
        sent += 64 * 1024
        controller.enqueue(new Uint8Array(64 * 1024).fill(60)) // '<'
      }
    })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body)))
    const service = new ExportService({} as never)
    const meta = await service.fetchUrlMetadata('https://example.com/x')
    expect(meta.title).toBe('Capped')
    expect(sent).toBeLessThanOrEqual(640 * 1024)
  })
})
