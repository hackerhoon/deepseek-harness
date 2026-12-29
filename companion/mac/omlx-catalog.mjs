/** Discover local chat targets once at launch without starting inference or following redirects. */
export async function chatModels(env, request = fetch) {
  const base = env.DSH_OMLX_MODEL || 'local-model'
  const primary = { id: base, name: env.DSH_OMLX_LABEL || 'oMLX', contextWindow: 262144 }
  const choices = new Map()
  try {
    const response = await request('http://127.0.0.1:8000/v1/models', {
      headers: { Authorization: 'Bearer ' + (env.DSH_OMLX_API_KEY || 'local') },
      redirect: 'error', signal: AbortSignal.timeout(1800),
    })
    if (!response.ok) throw Error('Model catalog unavailable')
    const { data } = await response.json()
    if (!Array.isArray(data)) throw Error('Invalid model catalog')
    for (const item of data) {
      const id = item?.id
      if (typeof id !== 'string' || !id.trim() || id.length > 240 || /[\x00-\x1f]/u.test(id)) continue
      if (item.is_helper || !['llm', 'vlm'].includes(item.model_type)) continue
      if (/(?:^|[-_. /])(?:dflash\d*|draft(?:er)?|embedding|reranker)(?:$|[-_. /])/i.test(id)) continue
      const contextWindow = Number.isSafeInteger(item.max_model_len) && item.max_model_len > 0
        ? item.max_model_len : 32768
      const name = id === base ? primary.name : id
      choices.set(id, { id, name, contextWindow })
    }
  } catch {
    console.warn('oMLX catalog unavailable. Using the configured local model.')
  }
  const models = choices.size ? [...choices.values()] : [primary]
  return models.map(model => ({
    ...model,
    ...(model.id === base || /(?:^|[/_.-])(?:qwen3[.]8-flash-next|nemochonk-nano)(?:$|[-_.])/i.test(model.id)
      ? { reasoningEfforts: { off: null, low: 'low', medium: 'medium', high: 'high' } }
      : {}),
  }))
}
