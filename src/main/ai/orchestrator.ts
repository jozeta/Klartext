import type {
  AIStreamChunkEvent,
  AppSettings,
  HardwareTierAdvice,
  LocalAIModelInfo
} from '../../shared/types'
import { MultiRootPathGuard } from '../security/path-guard'
import { calculateHardwareTierAdvice } from './hardware-advisor'
import { buildSystemPromptForAction, sanitizeAndCleanAIOutput } from './prompts'
import {
  generateBuiltInBilingualFallback,
  isLikelySwedishText
} from './bilingual-fallback'
import { MultiRootSearchService } from '../search/search-service'

const RAG_STOP_WORDS = new Set([
  'vad',
  'hur',
  'var',
  'när',
  'vem',
  'vilka',
  'vilket',
  'vilken',
  'finns',
  'står',
  'det',
  'som',
  'att',
  'och',
  'eller',
  'för',
  'med',
  'från',
  'till',
  'inom',
  'under',
  'över',
  'hos',
  'kan',
  'ska',
  'har',
  'inte',
  'detta',
  'denna',
  'dessa',
  'alla',
  'what',
  'how',
  'where',
  'when',
  'who',
  'which',
  'the',
  'and',
  'for',
  'are',
  'with',
  'about',
  'from',
  'this',
  'that',
  'does',
  'have',
  'into',
  'from'
])

/** An error reported by the model server inside its response stream (Ollama's `{"error": ...}`). */
export class ModelStreamError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ModelStreamError'
  }
}

/**
 * Reads an NDJSON body (Ollama's streaming format) and calls `onObject` for each JSON line. Lines
 * that aren't valid JSON are skipped; a line with an `error` field throws a ModelStreamError.
 */
async function readNdjson(
  body: ReadableStream<Uint8Array>,
  onObject: (obj: Record<string, unknown>) => void
): Promise<void> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const handleLine = (line: string) => {
    const trimmed = line.trim()
    if (!trimmed) return
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      return
    }
    if (!parsed || typeof parsed !== 'object') return
    const obj = parsed as Record<string, unknown>
    if (obj.error !== undefined && obj.error !== null && obj.error !== '') {
      throw new ModelStreamError(String(obj.error))
    }
    onObject(obj)
  }
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() || ''
      for (const line of lines) handleLine(line)
    }
    handleLine(buffer + decoder.decode())
  } finally {
    reader.releaseLock()
  }
}

export class LocalAIOrchestrator {
  private activeControllers = new Map<string, AbortController>()

  constructor(
    private getSettings: () => AppSettings,
    private searchService: MultiRootSearchService
  ) {}

  getHardwareAdvice(overrideRamBytes?: number): HardwareTierAdvice {
    return calculateHardwareTierAdvice(overrideRamBytes)
  }

  private getValidatedBaseUrl(): URL {
    const aiSettings = this.getSettings().ai
    return MultiRootPathGuard.validateLoopbackUrl(
      aiSettings.endpoint,
      aiSettings.allowNonLoopback
    )
  }

  async testConnection(): Promise<{
    ok: boolean
    latencyMs: number
    provider: string
    models: LocalAIModelInfo[]
    error?: string
  }> {
    const start = Date.now()
    try {
      const models = await this.listModels()
      return {
        ok: true,
        latencyMs: Date.now() - start,
        provider: this.getSettings().ai.provider,
        models
      }
    } catch (err: any) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        provider: this.getSettings().ai.provider,
        models: [],
        error: err?.message || String(err)
      }
    }
  }

  async listModels(): Promise<LocalAIModelInfo[]> {
    const baseUrl = this.getValidatedBaseUrl()
    const provider = this.getSettings().ai.provider
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 5000)

    try {
      if (provider === 'ollama') {
        const url = new URL('/api/tags', baseUrl)
        const res = await fetch(url.toString(), { signal: controller.signal })
        if (!res.ok) throw new Error(`Ollama returned HTTP ${res.status}`)
        const data = (await res.json()) as {
          models?: Array<{
            name: string
            size?: number
            details?: { family?: string; parameter_size?: string; quantization_level?: string }
          }>
        }
        return (data.models || []).map((m) => ({
          name: m.name,
          sizeBytes: m.size,
          family: m.details?.family,
          parameterSize: m.details?.parameter_size,
          quantizationLevel: m.details?.quantization_level
        }))
      } else {
        const url = new URL('/v1/models', baseUrl)
        const res = await fetch(url.toString(), { signal: controller.signal })
        if (!res.ok) throw new Error(`OpenAI-compatible server returned HTTP ${res.status}`)
        const data = (await res.json()) as { data?: Array<{ id: string }> }
        return (data.data || []).map((m) => ({ name: m.id }))
      }
    } finally {
      clearTimeout(timeout)
    }
  }

  /**
   * Pulls a model with Ollama's streaming progress, so a pull that takes many minutes is not cut off
   * by fetch's headers timeout. `cancelPull(modelTag)` aborts it.
   */
  async pullOllamaModel(modelTag: string): Promise<{ ok: boolean; status: string }> {
    const baseUrl = this.getValidatedBaseUrl()
    const url = new URL('/api/pull', baseUrl)
    const key = `pull:${modelTag}`
    const controller = new AbortController()
    this.activeControllers.get(key)?.abort()
    this.activeControllers.set(key, controller)
    try {
      const res = await fetch(url.toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({ name: modelTag, stream: true })
      })
      if (!res.ok || !res.body) {
        throw new Error(`Failed to pull model "${modelTag}": HTTP ${res.status}`)
      }
      let status = ''
      await readNdjson(res.body, (obj) => {
        if (typeof obj.status === 'string') status = obj.status
      })
      return { ok: true, status: status || 'success' }
    } finally {
      if (this.activeControllers.get(key) === controller) this.activeControllers.delete(key)
    }
  }

  /** Aborts a running `pullOllamaModel(modelTag)`. */
  cancelPull(modelTag: string): boolean {
    return this.cancelStream(`pull:${modelTag}`)
  }

  cancelStream(requestId: string): boolean {
    const controller = this.activeControllers.get(requestId)
    if (controller) {
      controller.abort()
      this.activeControllers.delete(requestId)
      return true
    }
    return false
  }

  async streamGeneration(
    params: {
      requestId: string
      action: string
      prompt: string
      selectedText: string
      tone?: string
      modelOverride?: string
      disableBuiltInFallback?: boolean
    },
    onChunk: (event: AIStreamChunkEvent) => void
  ): Promise<string> {
    const aiSettings = this.getSettings().ai
    const baseUrl = this.getValidatedBaseUrl()
    let model = params.modelOverride || aiSettings.activeModel || 'gemma4:12b'
    const systemPrompt = buildSystemPromptForAction(params.action, params.tone)
    const userMessage = [
      params.prompt ? `Instruction: ${params.prompt}` : '',
      params.selectedText ? `Input Markdown:\n${params.selectedText}` : ''
    ]
      .filter(Boolean)
      .join('\n\n')

    const controller = new AbortController()
    this.activeControllers.set(params.requestId, controller)
    let accumulated = ''

    try {
      if (aiSettings.provider === 'ollama') {
        const url = new URL('/api/chat', baseUrl)
        let res = await fetch(url.toString(), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            model,
            stream: true,
            keep_alive: aiSettings.keepAlive || '5m',
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userMessage }
            ]
          })
        })

        // If configured model is not pulled in Ollama (404), auto-detect first installed model
        if (res.status === 404) {
          const installed = await this.listModels().catch(() => [])
          if (installed.length > 0 && installed[0].name !== model) {
            model = installed[0].name
            res = await fetch(url.toString(), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              signal: controller.signal,
              body: JSON.stringify({
                model,
                stream: true,
                keep_alive: aiSettings.keepAlive || '5m',
                messages: [
                  { role: 'system', content: systemPrompt },
                  { role: 'user', content: userMessage }
                ]
              })
            })
          }
        }

        if (!res.ok || !res.body) {
          throw new Error(`Local AI request failed with status ${res.status}`)
        }

        await readNdjson(res.body, (obj) => {
          const message = obj.message as { content?: unknown } | undefined
          const token = typeof message?.content === 'string' ? message.content : ''
          if (token) {
            accumulated += token
            onChunk({
              requestId: params.requestId,
              chunk: token,
              done: false
            })
          }
        })
      } else {
        // OpenAI-compatible SSE (/v1/chat/completions)
        const url = new URL('/v1/chat/completions', baseUrl)
        const res = await fetch(url.toString(), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            model,
            stream: true,
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userMessage }
            ]
          })
        })

        if (!res.ok || !res.body) {
          throw new Error(`OpenAI-compatible request failed with status ${res.status}`)
        }

        const reader = res.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        let reading = true

        while (reading) {
          const { done, value } = await reader.read()
          if (done) {
            reading = false
            break
          }
          buffer += decoder.decode(value, { stream: true })
          const lines = buffer.split('\n')
          buffer = lines.pop() || ''

          for (const line of lines) {
            const trimmed = line.trim()
            if (!trimmed.startsWith('data:')) continue
            const dataStr = trimmed.slice(5).trim()
            if (dataStr === '[DONE]') continue
            try {
              const parsed = JSON.parse(dataStr)
              const token = parsed.choices?.[0]?.delta?.content || ''
              if (token) {
                accumulated += token
                onChunk({
                  requestId: params.requestId,
                  chunk: token,
                  done: false
                })
              }
            } catch {
              // Ignore partial SSE comment
            }
          }
        }
      }

      let cleanedFullText = sanitizeAndCleanAIOutput(accumulated, {
        preserveMermaidFence: params.action === 'mermaid'
      })

      if (!cleanedFullText && !params.disableBuiltInFallback) {
        cleanedFullText = generateBuiltInBilingualFallback(params)
      }

      onChunk({
        requestId: params.requestId,
        chunk: '',
        done: true,
        cleanedFullText
      })
      return cleanedFullText
    } catch (err: any) {
      const isAbort = err?.name === 'AbortError'
      // The rule-based fallback only stands in when the model server couldn't be used at all. Once
      // the model has produced output, or the server reported an error itself, the user sees the
      // error and keeps the partial output instead of having it silently replaced.
      const canFallBack =
        !isAbort && !params.disableBuiltInFallback && !accumulated && !(err instanceof ModelStreamError)
      if (canFallBack) {
        const fallbackText = generateBuiltInBilingualFallback(params)
        onChunk({
          requestId: params.requestId,
          chunk: fallbackText,
          done: false
        })
        onChunk({
          requestId: params.requestId,
          chunk: '',
          done: true,
          cleanedFullText: fallbackText
        })
        return fallbackText
      }
      const errorMessage = isAbort ? 'Generation cancelled by user' : err?.message || String(err)
      onChunk({
        requestId: params.requestId,
        chunk: '',
        done: true,
        cleanedFullText: sanitizeAndCleanAIOutput(accumulated),
        error: errorMessage
      })
      throw err
    } finally {
      this.activeControllers.delete(params.requestId)
    }
  }

  /**
   * Local Multi-Root Workspace Q&A (RAG) grounded in mounted root folders with explicit citations.
   */
  async answerWorkspaceQuestion(params: {
    question: string
    rootIds?: string[]
    modelOverride?: string
  }): Promise<{
    answer: string
    citations: Array<{ rootId: string; rootName: string; relativePath: string; excerpt: string }>
  }> {
    const rawWords = params.question
      .replace(/[^\p{L}\p{N}\s_-]/gu, ' ')
      .split(/\s+/)
      .map((w) => w.trim())
      .filter((w) => w.length >= 2)

    const filteredTerms = rawWords
      .filter((w) => !RAG_STOP_WORDS.has(w.toLowerCase()))
      .slice(0, 6)

    const terms = filteredTerms.length > 0 ? filteredTerms : rawWords.slice(0, 5)
    const escapedTerms = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    const pattern = escapedTerms.length > 0 ? escapedTerms.join('|') : params.question.trim()

    let searchHits = await this.searchService.searchAcrossRoots({
      query: pattern,
      rootIds: params.rootIds,
      isRegex: escapedTerms.length > 1,
      caseSensitive: false
    })

    if (searchHits.length === 0) {
      searchHits = await this.searchService.getDocumentOverviewExcerpts(params.rootIds, 6)
    }

    const topHits = searchHits.slice(0, 6)
    const citations = topHits.map((hit) => ({
      rootId: hit.rootId,
      rootName: hit.rootName,
      relativePath: hit.relativePath,
      excerpt: hit.matches
        .slice(0, 3)
        .map((m) => `L${m.lineNumber}: ${m.lineText}`)
        .join(' | ')
    }))

    const contextText = citations
      .map(
        (c, i) =>
          `[Source ${i + 1}: ${c.rootName} / ${c.relativePath}]\n${c.excerpt}`
      )
      .join('\n\n')

    const requestId = `rag-${Date.now()}`
    const prompt = `Answer the question based strictly on the workspace sources below. Cite sources as [Root Name / File Path].\n\nQuestion: ${params.question}\n\nWorkspace Context:\n${contextText || 'No matching documents found.'}`

    let finalAnswer = ''
    try {
      await this.streamGeneration(
        {
          requestId,
          action: 'custom',
          prompt,
          selectedText: '',
          modelOverride: params.modelOverride,
          disableBuiltInFallback: true
        },
        (ev) => {
          if (ev.done && ev.cleanedFullText) {
            finalAnswer = ev.cleanedFullText
          }
        }
      )
    } catch {
      // Fallback to local grounded RAG synthesis when external Ollama/LM Studio server is offline
    }

    if (!finalAnswer.trim()) {
      const isSv = isLikelySwedishText(params.question)
      if (citations.length === 0) {
        finalAnswer = isSv
          ? 'Inga matchande dokument hittades i dina monterade arbetsytor för denna fråga.'
          : 'No matching documents were found across your mounted workspace roots for this question.'
      } else {
        const header = isSv
          ? `Baserat på ${citations.length} dokument i dina monterade arbetsytor:`
          : `Based on ${citations.length} document${citations.length === 1 ? '' : 's'} across your mounted workspace roots:`
        const bullets = citations
          .map(
            (c) =>
              `- **[${c.rootName} / ${c.relativePath}]**: ${c.excerpt.replace(/L\d+:\s*/g, '')}`
          )
          .join('\n')
        finalAnswer = `${header}\n\n${bullets}`
      }
    }

    return {
      answer: finalAnswer,
      citations
    }
  }
}
