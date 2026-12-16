import { describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { WebSearchProvider } from '@deepseek-ai/dsh-web'
import { followGoogleSearch, readGoogleResult } from '../src/google-search.ts'

const ok = { content: [{ type: 'text', text: [
  '🌐 **GCP Vertex AI 실시간 구글 웹 검색 결과**: test',
  'usage details',
  '### 📋 검색 결과 요약', '검증된 요약',
  '### 🔗 참고 출처 (웹 검색 링크)', '1. **Source One**', '   - https://example.org/',
  '2. **Duplicate**', '   - https://example.org/', '3. **Bad**', '   - bad:link',
].join('\n') }] }

describe('Google Search on the Korean profile', () => {
  it('returns only the summary and distinct HTTP citations', () => {
    expect(readGoogleResult(ok)).toEqual({
      content: '검증된 요약', sources: [{ url: 'https://example.org/', title: 'Source One' }], truncated: false,
    })
  })
  it('fails closed on quota errors, malformed output and ungrounded answers', () => {
    for (const result of [undefined, { ...ok, isError: true }, { content: [{ type: 'text', text: 'HTTP 403' }] },
      { content: [{ type: 'text', text: ok.content[0]!.text.split('### 🔗')[0] }] }]) {
      expect(() => readGoogleResult(result)).toThrow('Google Search')
    }
  })
  it('publishes only a live search tool, follows reconnection, honors abort and disposes', async () => {
    const providers = new Set<WebSearchProvider>()
    const ctx = { inject(_name: string[], apply: (scope: unknown) => void) {
      let mounted: WebSearchProvider
      apply({ web: { registerSearchProvider(p: WebSearchProvider) { mounted = p; providers.add(p) } } })
      return { dispose() { providers.delete(mounted) } }
    } } as unknown as Context
    const sync = followGoogleSearch(ctx)
    const send = vi.fn().mockResolvedValue(ok)
    sync(new Map([['get_search_quota_status', send]]))
    expect(providers.size).toBe(0)
    const live = new Map([['gemini_web_search', send]])
    sync(live)
    sync(live)
    expect(providers.size).toBe(1)
    const [provider] = providers
    const signal = new AbortController().signal
    await provider!.search({ query: '테스트', maxResults: 3 }, signal)
    expect(send).toHaveBeenCalledWith({ query: '테스트', language: 'ko', num_results_hint: 3 }, { signal })
    await expect(provider!.search({ query: 'cancelled' }, AbortSignal.abort())).rejects.toThrow()
    sync(new Map())
    expect(providers.size).toBe(0)
    expect(provider!.available()).toBe(false)
    await expect(provider!.search({ query: 'offline' })).rejects.toThrow()
    expect(send).toHaveBeenCalledTimes(1)
    sync(live)
    expect(providers.size).toBe(1)
    sync(new Map())
  })
})
