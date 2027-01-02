/**
 * Host-owned live automatic compaction preferences shared across every agent
 * preset and session. Edits persist in the active profile patch and take
 * effect on the next agent step without restarting.
 *
 * @module @deepseek-ai/dsh-compaction-basic/settings
 */

import type { Context, Volatile } from '@deepseek-ai/cordis'
import { Service } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-settings'
import z from '@deepseek-ai/schemastery'

/** How the automatic compaction threshold is specified. */
export type CompactionTriggerMode = 'ratio' | 'tokens'

/** Default automatic compaction switch state. */
export const DEFAULT_COMPACTION_AUTO = true
/** Default threshold mode. */
export const DEFAULT_COMPACTION_TRIGGER_MODE: CompactionTriggerMode = 'ratio'
/** Default context-window ratio when `triggerMode` is `'ratio'`. */
export const DEFAULT_COMPACTION_THRESHOLD_RATIO = 0.8
/** Default absolute token limit when `triggerMode` is `'tokens'`. */
export const DEFAULT_COMPACTION_THRESHOLD_TOKENS = 128_000
/** Minimum selectable context-window ratio. */
export const MIN_COMPACTION_THRESHOLD_RATIO = 0.1
/** Maximum selectable context-window ratio. */
export const MAX_COMPACTION_THRESHOLD_RATIO = 0.95
/** Minimum selectable absolute token threshold. */
export const MIN_COMPACTION_THRESHOLD_TOKENS = 4096

/** Live Cordis configuration fields owned by the `compaction-settings` host entry. */
export interface CompactionSettingsConfig {
  /** Whether automatic step-boundary pressure and overflow compaction are enabled. */
  auto: Volatile<boolean>
  /** Whether pressure compaction compares against a window ratio or an absolute token count. */
  triggerMode: Volatile<CompactionTriggerMode>
  /** Context-window usage ratio in `[0.1, 0.95]` used when `triggerMode === 'ratio'`. */
  thresholdRatio: Volatile<number>
  /** Absolute token threshold (`>= 4096`) used when `triggerMode === 'tokens'`. */
  thresholdTokens: Volatile<number>
}

/** Detached immutable snapshot of the live automatic compaction preferences. */
export interface ResolvedCompactionSettings {
  readonly auto: boolean
  readonly triggerMode: CompactionTriggerMode
  readonly thresholdRatio: number
  readonly thresholdTokens: number
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Host-owned live automatic compaction preferences. */
    compactionSettings: CompactionSettingsService
  }
}

/**
 * Host settings owner for automatic context compaction. Mounted once on the
 * host plane so every preset-scoped compaction engine samples the latest
 * user-selected toggle and threshold on each step.
 */
export class CompactionSettingsService extends Service {
  static Config = z.object({
    auto: z.boolean().default(DEFAULT_COMPACTION_AUTO).volatile(),
    triggerMode: z.union(['ratio', 'tokens'] as const).default(DEFAULT_COMPACTION_TRIGGER_MODE).volatile(),
    thresholdRatio: z.number()
      .min(MIN_COMPACTION_THRESHOLD_RATIO)
      .max(MAX_COMPACTION_THRESHOLD_RATIO)
      .default(DEFAULT_COMPACTION_THRESHOLD_RATIO)
      .volatile(),
    thresholdTokens: z.number()
      .step(1)
      .min(MIN_COMPACTION_THRESHOLD_TOKENS)
      .max(Number.MAX_SAFE_INTEGER)
      .default(DEFAULT_COMPACTION_THRESHOLD_TOKENS)
      .volatile(),
  })

  constructor(ownerContext: Context, private readonly config: CompactionSettingsConfig) {
    super(ownerContext, 'compactionSettings')
    // Presented inside General settings rather than as an auto-generated Plugins form.
    ownerContext.inject(['settings'], (child) => {
      child.effect(() => child.settings.configure({ auto: false }, ownerContext.fiber))
    })
  }

  /**
   * Read the currently active automatic compaction settings.
   * @returns a detached, validated snapshot sampled from live volatile fields.
   */
  current(): ResolvedCompactionSettings {
    const auto = typeof this.config.auto.get() === 'boolean'
      ? this.config.auto.get()
      : DEFAULT_COMPACTION_AUTO
    const rawMode = this.config.triggerMode.get()
    const triggerMode: CompactionTriggerMode = rawMode === 'tokens' ? 'tokens' : 'ratio'
    const rawRatio = this.config.thresholdRatio.get()
    const thresholdRatio = typeof rawRatio === 'number' && Number.isFinite(rawRatio)
      ? Math.min(MAX_COMPACTION_THRESHOLD_RATIO, Math.max(MIN_COMPACTION_THRESHOLD_RATIO, rawRatio))
      : DEFAULT_COMPACTION_THRESHOLD_RATIO
    const rawTokens = this.config.thresholdTokens.get()
    const thresholdTokens = typeof rawTokens === 'number' && Number.isFinite(rawTokens)
      ? Math.max(MIN_COMPACTION_THRESHOLD_TOKENS, Math.floor(rawTokens))
      : DEFAULT_COMPACTION_THRESHOLD_TOKENS
    return Object.freeze({ auto, triggerMode, thresholdRatio, thresholdTokens })
  }
}

export const name = 'compaction-settings'
export default CompactionSettingsService
