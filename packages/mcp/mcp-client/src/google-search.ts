/** The Korean profile reuses the supervised Google MCP connection for the built-in web_search tool. */
import type { Context } from '@deepseek-ai/cordis'
import type { WebSearchResult, WebSearchSource } from '@deepseek-ai/dsh-web'
import type { McpToolSend } from './tools.ts'

const tool = 'gemini_web_search'

/**
 * Convert a successful plugin response and reject plain-text quota and HTTP errors.
 * @param value - the MCP response envelope.
 * @returns a result with at least one HTTP source.
 */
export function readGoogleResult(value: unknown): WebSearchResult {
  const result = value as { isError?: boolean; content?: Array<{ type: string; text?: string }> } | null
  const text = Array.isArray(result?.content)
    ? result.content.filter(item => item.type === 'text' && typeof item.text === 'string').map(item => item.text).join('\n')
    : ''
  if (result?.isError || !text.startsWith('🌐 **GCP Vertex AI 실시간 구글 웹 검색 결과**')) {
    throw new Error('Google Search에 실패했습니다. 검색 연결과 사용 한도를 확인하세요.')
  }
  const [body = '', citations = ''] = text.split('### 🔗 참고 출처 (웹 검색 링크)')
  const content = body.split('### 📋 검색 결과 요약').at(1)?.trim()
  const sources: WebSearchSource[] = []
  const seen = new Set<string>()
  for (const match of citations.matchAll(/^\d+\. \*\*(.*?)\*\*\r?\n\s*- (https?:\/\/\S+)/gm)) {
    const url = match[2] ?? ''
    if (!URL.canParse(url) || seen.has(url)) continue
    seen.add(url)
    sources.push({ url, title: match[1] ?? url })
  }
  if (sources.length === 0) throw new Error('Google Search에서 확인 가능한 출처를 반환하지 않았습니다.')
  return { ...content ? { content } : {}, sources, truncated: false }
}

/**
 * Withdraw the picker entry whenever this connection loses its search tool.
 * @param ctx - the context of the connection.
 * @returns a callback that tracks the current tool bindings.
 */
export function followGoogleSearch(ctx: Context): (tools: ReadonlyMap<string, McpToolSend>) => void {
  let send: McpToolSend | undefined
  let detach: (() => void) | undefined
  return (tools: ReadonlyMap<string, McpToolSend>) => {
    send = tools.get(tool)
    if (!send) {
      detach?.()
      detach = undefined
      return
    }
    if (detach) return
    const binding = ctx.inject(['web'], (scope) => {
      scope.web.registerSearchProvider({
        id: 'google-search', title: 'Google Search · Gemini',
        description: {
          en: 'Google Search through Gemini. Queries are sent to Google and count toward the configured quota.',
          ko: 'Gemini로 Google을 검색하고 출처 링크를 제공합니다. 검색어가 Google에 전송되며 기존 검색 한도와 요금이 적용됩니다.',
        },
        available: () => send !== undefined,
        ready: async () => send !== undefined,
        async search(request, signal = new AbortController().signal) {
          signal.throwIfAborted()
          if (!send) throw new Error('Google Search 연결이 끊겼습니다.')
          const result = await send({
            query: request.query, num_results_hint: Math.min(10, Math.max(1, request.maxResults ?? 5)), language: 'ko',
          }, { signal })
          signal.throwIfAborted()
          return readGoogleResult(result)
        },
      })
    })
    detach = () => { void binding.dispose() }
  }
}
