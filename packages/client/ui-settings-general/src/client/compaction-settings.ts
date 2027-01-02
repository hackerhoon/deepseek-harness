/**
 * Client-side types, presets, and input parsers for the `compaction-settings`
 * Host namespace edited from General settings.
 */

/** Settings namespace registered by the Host `compaction-settings` plugin. */
export const COMPACTION_SETTINGS_NS = 'compaction-settings'

/** Threshold mode mirrored from `@deepseek-ai/dsh-compaction-basic/settings`. */
export type CompactionTriggerMode = 'ratio' | 'tokens'

/** Live settings fields synced over `ctx.configForms.get('compaction-settings')`. */
export interface CompactionSettingsValue {
  auto?: boolean
  triggerMode?: CompactionTriggerMode
  thresholdRatio?: number
  thresholdTokens?: number
}

/** Default automatic compaction switch state. */
export const DEFAULT_AUTO_COMPACTION = true
/** Default threshold mode. */
export const DEFAULT_TRIGGER_MODE: CompactionTriggerMode = 'ratio'
/** Default ratio threshold (80%). */
export const DEFAULT_THRESHOLD_RATIO = 0.8
/** Default absolute token threshold (128K). */
export const DEFAULT_THRESHOLD_TOKENS = 128_000

/** Minimum selectable ratio percentage. */
export const MIN_RATIO_PERCENT = 10
/** Maximum selectable ratio percentage. */
export const MAX_RATIO_PERCENT = 95
/** Minimum selectable absolute token threshold. */
export const MIN_THRESHOLD_TOKENS = 4096

/** Quick-select percentage ratios in `[0.1, 0.95]`. */
export const RATIO_PRESETS = [0.5, 0.6, 0.7, 0.8, 0.9] as const
/** Quick-select absolute token thresholds. */
export const TOKEN_PRESETS = [32_000, 64_000, 128_000, 200_000, 400_000] as const

/**
 * Format a ratio in `[0.1, 0.95]` as a clean percentage string without `%`.
 * @param ratio - context-window usage fraction.
 * @returns formatted percentage text such as `"80"` or `"72.5"`.
 */
export function formatRatioPercent(ratio: number): string {
  const percent = Math.round(ratio * 1000) / 10
  return Number.isInteger(percent) ? String(percent) : percent.toFixed(1)
}

/**
 * Parse a user-entered percentage string (with optional `%`) into a ratio.
 * @param raw - raw input text from the custom percentage field.
 * @returns a ratio in `[0.1, 0.95]`, or `undefined` when invalid or out of range.
 */
export function parseRatioPercentInput(raw: string): number | undefined {
  const cleaned = raw.trim().replace(/%$/u, '').trim()
  if (!/^\d+(?:\.\d+)?$/u.test(cleaned)) return undefined
  const percent = Number(cleaned)
  if (!Number.isFinite(percent) || percent < MIN_RATIO_PERCENT || percent > MAX_RATIO_PERCENT) {
    return undefined
  }
  return Math.round(percent * 10) / 1000
}

/**
 * Format an absolute token count in compact lossless notation (`K`/`M` when exact).
 * @param tokens - positive token count.
 * @returns compact string such as `"128K"`, `"1M"`, or `"4096"`.
 */
export function formatTokenThreshold(tokens: number): string {
  if (tokens >= 1_000_000 && tokens % 100_000 === 0) {
    const millions = tokens / 1_000_000
    return Number.isInteger(millions) ? `${millions}M` : `${millions.toFixed(1)}M`
  }
  if (tokens >= 1_000 && tokens % 100 === 0) {
    const thousands = tokens / 1_000
    return Number.isInteger(thousands) ? `${thousands}K` : `${thousands.toFixed(1)}K`
  }
  return String(tokens)
}

/**
 * Parse a user-entered token count (`64K`, `1.5M`, `128000`, `200,000`) into an integer.
 * @param raw - raw input text from the custom token-count field.
 * @returns integer token count (`>= 4096`), or `undefined` when invalid or out of range.
 */
export function parseTokenThresholdInput(raw: string): number | undefined {
  const cleaned = raw.trim().replace(/[,\s_]+/gu, '')
  const match = /^(\d+(?:\.\d+)?)([kKmM])?$/u.exec(cleaned)
  if (match === null) return undefined
  const value = Number(match[1])
  if (!Number.isFinite(value)) return undefined
  const unit = match[2]?.toLowerCase()
  let multiplier = 1
  if (unit === 'm') multiplier = 1_000_000
  else if (unit === 'k') multiplier = 1_000
  const tokens = Math.round(value * multiplier)
  if (!Number.isSafeInteger(tokens) || tokens < MIN_THRESHOLD_TOKENS) return undefined
  return tokens
}
