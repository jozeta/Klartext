import { describe, it, expect, vi, afterEach } from 'vitest'
import { LocalAIOrchestrator } from '../../main/ai/orchestrator'
import type { AIStreamChunkEvent, AppSettings } from '../../shared/types'

function orchestrator() {
  const settings = {
    ai: { provider: 'ollama', endpoint: 'http://127.0.0.1:11434', allowNonLoopback: false, activeModel: 'm' }
  } as unknown as AppSettings
  return new LocalAIOrchestrator(() => settings, {} as never)
}

/** A streaming Response that sends the given NDJSON chunks, then optionally fails. */
function ndjson(chunks: string[], opts: { failAfter?: Error } = {}): Response {
  const encoder = new TextEncoder()
  let i = 0
  return new Response(
    new ReadableStream<Uint8Array>({
      pull(controller) {
        if (i < chunks.length) controller.enqueue(encoder.encode(chunks[i++]))
        else if (opts.failAfter) controller.error(opts.failAfter)
        else controller.close()
      }
    }),
    { status: 200 }
  )
}

const params = { requestId: 'r1', action: 'improve', prompt: 'p', selectedText: 'Some text to improve.' }

async function run(response: Response) {
  vi.stubGlobal('fetch', vi.fn(async () => response))
  const events: AIStreamChunkEvent[] = []
  const result = await orchestrator()
    .streamGeneration(params, (e) => events.push(e))
    .then((text) => ({ text, error: undefined as unknown }))
    .catch((error) => ({ text: undefined, error }))
  return { ...result, events, final: events.find((e) => e.done) }
}

describe('Ollama streaming errors', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('skips a malformed line instead of dropping the whole answer', async () => {
    const { text, final } = await run(
      ndjson(['{"message":{"content":"Hello"}}\n', 'not json\n', '{"message":{"content":" world"}}\n{"done":true}'])
    )
    expect(final?.error).toBeUndefined()
    expect(text).toBe('Hello world')
  })

  it('surfaces an {"error": ...} line as a stream error, without the fallback text', async () => {
    const { error, final, events } = await run(
      ndjson(['{"message":{"content":"Partial"}}\n', '{"error":"model ran out of memory"}\n'])
    )
    expect(error).toBeInstanceOf(Error)
    expect(final?.error).toContain('model ran out of memory')
    expect(final?.cleanedFullText).toBe('Partial')
    expect(events.filter((e) => !e.done).map((e) => e.chunk)).toEqual(['Partial'])
  })

  it('surfaces an error line even before any output', async () => {
    const { error, final } = await run(ndjson(['{"error":"model \\"m\\" not found"}\n']))
    expect(error).toBeInstanceOf(Error)
    expect(final?.error).toContain('not found')
  })

  it('does not replace real output with the fallback when the stream breaks midway', async () => {
    const { error, final, events } = await run(
      ndjson(['{"message":{"content":"Real model output"}}\n'], { failAfter: new Error('socket hang up') })
    )
    expect(error).toBeInstanceOf(Error)
    expect(final?.error).toContain('socket hang up')
    expect(final?.cleanedFullText).toBe('Real model output')
    expect(events.filter((e) => !e.done).map((e) => e.chunk)).toEqual(['Real model output'])
  })
})

describe('pullOllamaModel', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('streams progress so long pulls are not cut off by a headers timeout', async () => {
    const fetchMock = vi.fn(async () =>
      ndjson(['{"status":"pulling manifest"}\n', '{"status":"downloading","completed":5,"total":10}\n', '{"status":"success"}\n'])
    )
    vi.stubGlobal('fetch', fetchMock)
    await expect(orchestrator().pullOllamaModel('m')).resolves.toEqual({ ok: true, status: 'success' })
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1]
    expect(JSON.parse(String(init.body))).toMatchObject({ name: 'm', stream: true })
    expect(init.signal).toBeInstanceOf(AbortSignal)
  })

  it('reports an error line from Ollama', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ndjson(['{"status":"pulling manifest"}\n', '{"error":"pull model manifest: file does not exist"}\n'])))
    await expect(orchestrator().pullOllamaModel('nope')).rejects.toThrow(/file does not exist/)
  })

  it('can be cancelled', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              init.signal?.addEventListener('abort', () =>
                controller.error(Object.assign(new Error('aborted'), { name: 'AbortError' }))
              )
            }
          })
        )
      })
    )
    const ai = orchestrator()
    const pull = ai.pullOllamaModel('big')
    await new Promise((r) => setTimeout(r, 10))
    expect(ai.cancelPull('big')).toBe(true)
    await expect(pull).rejects.toThrow()
  })
})
