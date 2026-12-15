import { describe, it, expect } from 'vitest'
import { describeSettingsError, rollbackSettings } from '../../renderer/app/settings-update'
import { normalizeAiEndpoint } from '../../renderer/features/ai/ai-endpoint'
import type { AppSettings } from '../../shared/types'

describe('rejected settings updates', () => {
  it('puts only the rejected keys back to their previous values', () => {
    const previous = { fontSize: 15, theme: 'dark' } as unknown as AppSettings
    const optimistic = { fontSize: 400, theme: 'light' } as unknown as AppSettings
    const rolledBack = rollbackSettings(optimistic, previous, { fontSize: 400 } as Partial<AppSettings>)
    expect(rolledBack).toEqual({ fontSize: 15, theme: 'light' })
  })

  it('describes the error without Electron’s IPC prefix', () => {
    expect(
      describeSettingsError(
        new Error("Error invoking remote method 'settings:update': Error: Invalid URL")
      )
    ).toBe('Invalid URL')
    expect(describeSettingsError('')).toBe('The settings could not be saved.')
  })
})

describe('normalizeAiEndpoint', () => {
  it('adds http:// when the scheme is missing and leaves full URLs alone', () => {
    expect(normalizeAiEndpoint('127.0.0.1:11434')).toBe('http://127.0.0.1:11434')
    expect(normalizeAiEndpoint(' localhost:1234/v1 ')).toBe('http://localhost:1234/v1')
    expect(normalizeAiEndpoint('https://x.example/api')).toBe('https://x.example/api')
    expect(normalizeAiEndpoint('')).toBe('')
  })
})
