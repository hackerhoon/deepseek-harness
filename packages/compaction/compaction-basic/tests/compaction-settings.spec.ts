import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import BasicCompactionEngine from '@deepseek-ai/dsh-compaction-basic'
import type { BasicCompactionConfig } from '@deepseek-ai/dsh-compaction-basic'
import {
  resolveCompactSpecWithSettings,
  resolveConfig,
  resolveTargetPolicy,
} from '@deepseek-ai/dsh-compaction-basic/src/config.ts'
import CompactionSettingsService, {
  DEFAULT_COMPACTION_AUTO,
  DEFAULT_COMPACTION_THRESHOLD_RATIO,
  DEFAULT_COMPACTION_THRESHOLD_TOKENS,
  DEFAULT_COMPACTION_TRIGGER_MODE,
  type ResolvedCompactionSettings,
} from '@deepseek-ai/dsh-compaction-basic/src/settings.ts'
import type { SummarizationInput, SummaryResult } from '@deepseek-ai/dsh-compaction-basic/src/summarizer.ts'
import { agentEvents, type Agent, type RequestErrorAction } from '@deepseek-ai/dsh-agent'
import LlmRuntime, {
  CONTEXT_WINDOW_EXCEEDED_CODE,
  LlmAdapter,
  createMessage,
  createSystemMessage,
  createUserMessage,
  type LlmResolvedModelInfo,
  type StreamChunk,
} from '@deepseek-ai/dsh-llm'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore, { Session } from '@deepseek-ai/dsh-session-store'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'
import TokenMeter from '@deepseek-ai/dsh-token-meter'
import { createDetachedSession } from '@deepseek-ai/dsh-agent-loop-testkit'

const MODEL = 'test-model'
const SIGNAL = new AbortController().signal

class WindowAdapter extends LlmAdapter {
  constructor(private readonly contextWindow: number, private readonly defaultMaxTokens?: number) {
    super()
  }

  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({
      provider,
      id: model,
      name: model,
      context: { contextWindow: this.contextWindow },
      ...this.defaultMaxTokens === undefined ? {} : { defaultMaxTokens: this.defaultMaxTokens },
    })
  }

  override async * stream(): AsyncIterable<StreamChunk> {
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

class StubCompactionEngine extends BasicCompactionEngine {
  summarizeCalls = 0

  constructor(ctx: Context, config: BasicCompactionConfig = {}) {
    super(ctx, config)
  }

  protected override summarize(
    _input: SummarizationInput,
    _agent: Agent,
    _signal?: AbortSignal,
  ): Promise<SummaryResult> {
    this.summarizeCalls += 1
    return Promise.resolve({
      summary: [{ type: 'text', text: `Summary #${this.summarizeCalls}` }],
      provider: MODEL,
      model: MODEL,
    })
  }
}

function makeAgent(session: Session): Agent {
  const stub: Partial<Agent> = {
    session,
    options: { provider: MODEL, model: MODEL },
  }
  return stub as Agent
}

function seedConversation(session: Session, turns: number, charsPerTurn: number): void {
  for (let turn = 1; turn <= turns; turn += 1) {
    session.append('turn/start', { turn })
    if (turn === 1) {
      session.append('system/message', {
        turn,
        step: 1,
        message: createSystemMessage('System prompt'),
      }, { surfaceOp: 'append' })
    }
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: `U${turn}: ${'a'.repeat(charsPerTurn)}` }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    session.append('step/start', { turn, step: 1 })
    if (turn === 1) {
      session.append('request/header', {
        header: { config: { provider: MODEL, model: MODEL } },
        reason: 'initial',
      })
    }
    session.append('assistant/message', {
      stream: [],
      turn,
      step: 1,
      message: createMessage({
        role: 'assistant',
        content: [{ type: 'text', text: `A${turn}: ${'b'.repeat(charsPerTurn)}` }],
        source: { kind: 'model', provider: MODEL, model: MODEL },
      }),
    }, { surfaceOp: 'append' })
    session.append('step/end', { turn, step: 1 })
    session.append('turn/end', { turn, reason: { kind: 'completed' } })
  }
}

describe('resolveCompactSpecWithSettings', () => {
  const defaultPolicy = resolveTargetPolicy(resolveConfig({}), { provider: MODEL, model: MODEL })

  it('scales ratio thresholds cleanly on small, medium, and large context windows without headroom errors', () => {
    const ratio80: ResolvedCompactionSettings = {
      auto: true,
      triggerMode: 'ratio',
      thresholdRatio: 0.8,
      thresholdTokens: 128_000,
    }
    const small = resolveCompactSpecWithSettings(defaultPolicy, 32_768, 4_096, ratio80)
    expect(small.thresholdTokens).toBe(Math.floor(32_768 * 0.8))
    expect(small.retainTokens).toBeLessThan(small.thresholdTokens)
    expect(small.maxTokens).toBeLessThanOrEqual(32_768 - small.thresholdTokens)

    const medium = resolveCompactSpecWithSettings(defaultPolicy, 262_144, 0, {
      ...ratio80,
      thresholdRatio: 0.9,
    })
    expect(medium.thresholdTokens).toBe(Math.floor(262_144 * 0.9))

    const large = resolveCompactSpecWithSettings(defaultPolicy, 1_000_000, 131_072, {
      ...ratio80,
      thresholdRatio: 0.9,
    })
    expect(large.thresholdTokens).toBe(900_000)
  })

  it('applies absolute token thresholds directly on large windows and caps safely at 95% on smaller windows', () => {
    const tokens200k: ResolvedCompactionSettings = {
      auto: true,
      triggerMode: 'tokens',
      thresholdRatio: 0.8,
      thresholdTokens: 200_000,
    }
    const onLarge = resolveCompactSpecWithSettings(defaultPolicy, 1_000_000, 131_072, tokens200k)
    expect(onLarge.thresholdTokens).toBe(200_000)
    expect(onLarge.retainTokens).toBeLessThan(200_000)

    const onSmall = resolveCompactSpecWithSettings(defaultPolicy, 32_768, 0, tokens200k)
    expect(onSmall.thresholdTokens).toBe(Math.floor(32_768 * 0.95))
    expect(onSmall.retainTokens).toBeLessThan(onSmall.thresholdTokens)
  })

  it('clamps retained tail below very low ratio or token thresholds', () => {
    const lowRatio = resolveCompactSpecWithSettings(defaultPolicy, 100_000, 0, {
      auto: true,
      triggerMode: 'ratio',
      thresholdRatio: 0.1,
      thresholdTokens: 128_000,
    })
    expect(lowRatio.thresholdTokens).toBe(10_000)
    expect(lowRatio.retainTokens).toBe(2_000)

    const lowTokens = resolveCompactSpecWithSettings(defaultPolicy, 1_000_000, 0, {
      auto: true,
      triggerMode: 'tokens',
      thresholdRatio: 0.8,
      thresholdTokens: 4_096,
    })
    expect(lowTokens.thresholdTokens).toBe(4_096)
    expect(lowTokens.retainTokens).toBeLessThan(4_096)
  })
})

describe('CompactionSettingsService + BasicCompactionEngine live integration', () => {
  const contexts: Context[] = []

  afterEach(async () => {
    while (contexts.length > 0) {
      await contexts.pop()!.fiber.dispose()
    }
  })

  async function setup(contextWindow: number, initialSettings: Partial<ResolvedCompactionSettings> = {}) {
    const ctx = new Context()
    contexts.push(ctx)
    void new LlmRuntime(ctx)
    new PersistedSessionDataService(ctx)
    new SessionStore(ctx)
    new SessionProjectionRegistry(ctx)
    void new TokenMeter(ctx)
    ctx.llm.registerAdapter([MODEL], new WindowAdapter(contextWindow))

    const settingsFiber = await ctx.plugin(CompactionSettingsService, {
      auto: initialSettings.auto ?? DEFAULT_COMPACTION_AUTO,
      triggerMode: initialSettings.triggerMode ?? DEFAULT_COMPACTION_TRIGGER_MODE,
      thresholdRatio: initialSettings.thresholdRatio ?? DEFAULT_COMPACTION_THRESHOLD_RATIO,
      thresholdTokens: initialSettings.thresholdTokens ?? DEFAULT_COMPACTION_THRESHOLD_TOKENS,
    })
    const engine = new StubCompactionEngine(ctx, { auto: true })
    return { ctx, settingsFiber, engine }
  }

  it('honors live auto toggle on agent/pre-step and agent/request-error', async () => {
    const { ctx, settingsFiber, engine } = await setup(20_000, {
      auto: false,
      triggerMode: 'ratio',
      thresholdRatio: 0.5,
    })
    const session = await createDetachedSession(ctx, { id: brandString<SessionId>('auto-toggle') })
    seedConversation(session, 6, 4_000)
    session.append('turn/start', { turn: 7 })
    const owner = makeAgent(session)
    const dispatch = agentEvents(ctx, owner)

    // With auto=false, pre-step and overflow recovery stay silent.
    await dispatch.waterfall('agent/pre-step', {
      messages: [],
      turn: 7,
      step: 1,
      signal: SIGNAL,
      modelSelection: { provider: MODEL, model: MODEL },
    }, () => Promise.resolve({ kind: 'enter', messages: [] }))
    expect(engine.summarizeCalls).toBe(0)

    const overflowAction = await dispatch.waterfall('agent/request-error', {
      turn: 7,
      step: 1,
      provider: MODEL,
      failure: { code: CONTEXT_WINDOW_EXCEEDED_CODE, message: 'maximum context length exceeded' },
      retryPolicy: undefined,
      signal: SIGNAL,
    }, () => Promise.resolve<RequestErrorAction>(undefined))
    expect(overflowAction).toBeUndefined()
    expect(engine.summarizeCalls).toBe(0)

    // Turning auto back ON live takes effect on the very next step.
    await settingsFiber.update({ auto: true, triggerMode: 'ratio', thresholdRatio: 0.5, thresholdTokens: 128_000 })
    await dispatch.waterfall('agent/pre-step', {
      messages: [],
      turn: 7,
      step: 2,
      signal: SIGNAL,
      modelSelection: { provider: MODEL, model: MODEL },
    }, () => Promise.resolve({ kind: 'enter', messages: [] }))
    expect(engine.summarizeCalls).toBe(1)
  })

  it('switches live between ratio and absolute token thresholds without restarting', async () => {
    const { ctx, settingsFiber, engine } = await setup(100_000, {
      auto: true,
      triggerMode: 'ratio',
      thresholdRatio: 0.9,
    })
    const session = await createDetachedSession(ctx, { id: brandString<SessionId>('ratio-to-tokens') })
    // ~12K tokens total across 6 turns (~2K tokens/turn)
    seedConversation(session, 6, 4_000)
    session.append('turn/start', { turn: 7 })
    const owner = makeAgent(session)
    const dispatch = agentEvents(ctx, owner)

    // 90% of 100K = 90K -> should not compact yet.
    await dispatch.waterfall('agent/pre-step', {
      messages: [],
      turn: 7,
      step: 1,
      signal: SIGNAL,
      modelSelection: { provider: MODEL, model: MODEL },
    }, () => Promise.resolve({ kind: 'enter', messages: [] }))
    expect(engine.summarizeCalls).toBe(0)

    // Switch live to absolute token mode at 8,000 tokens -> compacts immediately on next step.
    await settingsFiber.update({ auto: true, triggerMode: 'tokens', thresholdRatio: 0.9, thresholdTokens: 8_000 })
    await dispatch.waterfall('agent/pre-step', {
      messages: [],
      turn: 7,
      step: 2,
      signal: SIGNAL,
      modelSelection: { provider: MODEL, model: MODEL },
    }, () => Promise.resolve({ kind: 'enter', messages: [] }))
    expect(engine.summarizeCalls).toBe(1)
  })

  it('counts incoming user messages on pre-step so a large new prompt compacts earlier history first', async () => {
    const { ctx, engine } = await setup(20_000, {
      auto: true,
      triggerMode: 'tokens',
      thresholdTokens: 10_000,
    })
    const session = await createDetachedSession(ctx, { id: brandString<SessionId>('incoming-tokens') })
    // ~6K tokens of existing history (below 10K on its own).
    seedConversation(session, 4, 3_000)
    session.append('turn/start', { turn: 5 })
    const owner = makeAgent(session)
    const dispatch = agentEvents(ctx, owner)

    const largeIncoming = createUserMessage({
      content: [{ type: 'text', text: 'x'.repeat(24_000) }],
      source: { kind: 'user' },
    })
    await dispatch.waterfall('agent/pre-step', {
      messages: [largeIncoming],
      turn: 5,
      step: 1,
      signal: SIGNAL,
      modelSelection: { provider: MODEL, model: MODEL },
    }, () => Promise.resolve({ kind: 'enter', messages: [largeIncoming] }))
    expect(engine.summarizeCalls).toBe(1)
  })

  it('publishes updated settings immediately when volatile fields update', async () => {
    const { ctx, settingsFiber } = await setup(32_768)
    const warn = vi.spyOn(ctx.logger, 'warn')
    await settingsFiber.update({ auto: true, triggerMode: 'ratio', thresholdRatio: 0.6, thresholdTokens: 64_000 })
    expect(ctx.compactionSettings.current()).toEqual({
      auto: true,
      triggerMode: 'ratio',
      thresholdRatio: 0.6,
      thresholdTokens: 64_000,
    })
    warn.mockRestore()
  })
})
