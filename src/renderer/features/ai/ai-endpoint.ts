// The AI endpoint field takes what people type, e.g. "127.0.0.1:11434" or "localhost:1234/v1".
// The settings schema only accepts full URLs, so a missing scheme gets "http://" (local servers
// such as Ollama and LM Studio speak plain HTTP on loopback).

export function normalizeAiEndpoint(input: string): string {
  const trimmed = input.trim()
  if (!trimmed) return trimmed
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return trimmed
  return `http://${trimmed}`
}
