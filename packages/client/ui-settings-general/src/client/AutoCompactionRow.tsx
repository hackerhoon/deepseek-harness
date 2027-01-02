/** General Settings control for automatic context compaction and its threshold. */

import { useCallback, useEffect, useId, useState, type KeyboardEvent } from 'react'
import clsx from 'clsx'
import { Button, Input, SegmentedControl, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  DEFAULT_AUTO_COMPACTION,
  DEFAULT_THRESHOLD_RATIO,
  DEFAULT_THRESHOLD_TOKENS,
  DEFAULT_TRIGGER_MODE,
  RATIO_PRESETS,
  TOKEN_PRESETS,
  formatRatioPercent,
  formatTokenThreshold,
  parseRatioPercentInput,
  parseTokenThresholdInput,
  type CompactionSettingsValue,
  type CompactionTriggerMode,
} from './compaction-settings.ts'
import css from './AutoCompactionRow.module.css'

/** Accepted compaction preferences and ordered writers supplied by General settings. */
export interface AutoCompactionRowInjected {
  hooks: {
    compaction: ObservableSnapshot<ConfigFormSnapshot<CompactionSettingsValue>>
  }
  setAuto(enabled: boolean): Promise<boolean>
  setTriggerMode(mode: CompactionTriggerMode): Promise<boolean>
  setThresholdRatio(ratio: number): Promise<boolean>
  setThresholdTokens(tokens: number): Promise<boolean>
}

/** Full General Settings row props for automatic context compaction. */
export type AutoCompactionRowProps =
  PropsRuntime<'settings.general.group.display.item'>
  & PropsLocale<'settings'>
  & InjectFace<AutoCompactionRowInjected>

/**
 * Render the automatic context compaction toggle and threshold selector
 * (percentage ratio or absolute token count, with quick presets and custom input).
 * @param props - live compaction settings snapshot, writers, and localized copy.
 * @returns the General Settings row.
 */
export function AutoCompactionRow({
  useCompaction,
  setAuto,
  setTriggerMode,
  setThresholdRatio,
  setThresholdTokens,
  t,
}: AutoCompactionRowProps) {
  const snapshot = useCompaction(value => value)
  const auto = snapshot.value?.auto ?? DEFAULT_AUTO_COMPACTION
  const triggerMode: CompactionTriggerMode = snapshot.value?.triggerMode === 'tokens'
    ? 'tokens'
    : DEFAULT_TRIGGER_MODE
  const thresholdRatio = snapshot.value?.thresholdRatio ?? DEFAULT_THRESHOLD_RATIO
  const thresholdTokens = snapshot.value?.thresholdTokens ?? DEFAULT_THRESHOLD_TOKENS
  const editable = snapshot.status === 'ready' && snapshot.writable

  const formattedCurrent = triggerMode === 'tokens'
    ? formatTokenThreshold(thresholdTokens)
    : formatRatioPercent(thresholdRatio)

  const [draft, setDraft] = useState(formattedCurrent)
  const [busy, setBusy] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const [inputInvalid, setInputInvalid] = useState(false)
  const modeControlId = useId()

  useEffect(() => {
    setDraft(formattedCurrent)
    setInputInvalid(false)
  }, [formattedCurrent, triggerMode])

  const runWrite = useCallback((write: () => Promise<boolean>): void => {
    setSaveFailed(false)
    setBusy(true)
    void write()
      .then((accepted) => { if (!accepted) setSaveFailed(true) })
      .catch(() => { setSaveFailed(true) })
      .finally(() => { setBusy(false) })
  }, [])

  const onToggleAuto = useCallback((next: boolean): void => {
    runWrite(() => setAuto(next))
  }, [runWrite, setAuto])

  const onSelectMode = useCallback((next: CompactionTriggerMode): void => {
    setInputInvalid(false)
    runWrite(() => setTriggerMode(next))
  }, [runWrite, setTriggerMode])

  const onSelectRatioPreset = useCallback((ratio: number): void => {
    setInputInvalid(false)
    setDraft(formatRatioPercent(ratio))
    if (Math.abs(ratio - thresholdRatio) < 0.0005) return
    runWrite(() => setThresholdRatio(ratio))
  }, [runWrite, setThresholdRatio, thresholdRatio])

  const onSelectTokenPreset = useCallback((tokens: number): void => {
    setInputInvalid(false)
    setDraft(formatTokenThreshold(tokens))
    if (tokens === thresholdTokens) return
    runWrite(() => setThresholdTokens(tokens))
  }, [runWrite, setThresholdTokens, thresholdTokens])

  const commitCustomInput = useCallback((): void => {
    if (!editable || busy) return
    if (triggerMode === 'ratio') {
      const parsed = parseRatioPercentInput(draft)
      if (parsed === undefined) {
        setInputInvalid(true)
        return
      }
      setInputInvalid(false)
      setDraft(formatRatioPercent(parsed))
      if (Math.abs(parsed - thresholdRatio) < 0.0005) return
      runWrite(() => setThresholdRatio(parsed))
      return
    }
    const parsed = parseTokenThresholdInput(draft)
    if (parsed === undefined) {
      setInputInvalid(true)
      return
    }
    setInputInvalid(false)
    setDraft(formatTokenThreshold(parsed))
    if (parsed === thresholdTokens) return
    runWrite(() => setThresholdTokens(parsed))
  }, [busy, draft, editable, runWrite, setThresholdRatio, setThresholdTokens, thresholdRatio, thresholdTokens, triggerMode])

  const onInputKeyDown = useCallback((event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') {
      event.preventDefault()
      commitCustomInput()
    } else if (event.key === 'Escape') {
      setDraft(formattedCurrent)
      setInputInvalid(false)
    }
  }, [commitCustomInput, formattedCurrent])

  const draftDirty = draft.trim() !== formattedCurrent
  const parsedDraft = triggerMode === 'ratio'
    ? parseRatioPercentInput(draft)
    : parseTokenThresholdInput(draft)
  const invalidMessage = triggerMode === 'ratio'
    ? t('autoCompaction.ratioInvalid')
    : t('autoCompaction.tokensInvalid')
  const hintMessage = triggerMode === 'ratio'
    ? t('autoCompaction.ratioHint', { percent: formatRatioPercent(thresholdRatio) })
    : t('autoCompaction.tokensHint', { tokens: formatTokenThreshold(thresholdTokens) })

  return (
    <div className={css.row} role="group" aria-label={t('autoCompaction.title')}>
      <div className={css.header}>
        <div className={css.headerText}>
          <div className={css.title}>{t('autoCompaction.title')}</div>
          <div className={css.description}>{t('autoCompaction.description')}</div>
        </div>
        <Switch
          checked={auto}
          disabled={!editable || busy}
          label={t('autoCompaction.title')}
          onChange={onToggleAuto}
        />
      </div>

      {auto && (
        <div className={css.controls}>
          <div className={css.modeRow}>
            <span className={css.controlLabel}>{t('autoCompaction.mode')}</span>
            <SegmentedControl
              id={modeControlId}
              label={t('autoCompaction.mode')}
              value={triggerMode}
              disabled={!editable || busy}
              options={[
                { value: 'ratio', label: t('autoCompaction.mode.ratio') },
                { value: 'tokens', label: t('autoCompaction.mode.tokens') },
              ]}
              onChange={onSelectMode}
            />
          </div>

          <div
            id={`${modeControlId}-${triggerMode}-panel`}
            role="tabpanel"
            aria-labelledby={`${modeControlId}-${triggerMode}`}
            className={css.panel}
          >
            <div className={css.presetsRow}>
              <div className={css.presetGroup} role="group" aria-label={t('autoCompaction.presets')}>
                {triggerMode === 'ratio'
                  ? RATIO_PRESETS.map((ratio) => {
                    const active = Math.abs(thresholdRatio - ratio) < 0.0005
                    const label = `${formatRatioPercent(ratio)}%`
                    return (
                      <button
                        key={ratio}
                        type="button"
                        className={clsx(css.presetButton, active && css.presetActive)}
                        aria-pressed={active}
                        disabled={!editable || busy}
                        onClick={() => { onSelectRatioPreset(ratio) }}
                      >
                        {label}
                      </button>
                    )
                  })
                  : TOKEN_PRESETS.map((tokens) => {
                    const active = thresholdTokens === tokens
                    const label = formatTokenThreshold(tokens)
                    return (
                      <button
                        key={tokens}
                        type="button"
                        className={clsx(css.presetButton, active && css.presetActive)}
                        aria-pressed={active}
                        disabled={!editable || busy}
                        onClick={() => { onSelectTokenPreset(tokens) }}
                      >
                        {label}
                      </button>
                    )
                  })}
              </div>

              <div className={css.customGroup}>
                <Input
                  className={css.customInput ?? ''}
                  value={draft}
                  disabled={!editable || busy}
                  inputMode={triggerMode === 'ratio' ? 'decimal' : 'text'}
                  placeholder={triggerMode === 'ratio'
                    ? formatRatioPercent(DEFAULT_THRESHOLD_RATIO)
                    : formatTokenThreshold(DEFAULT_THRESHOLD_TOKENS)}
                  aria-label={triggerMode === 'ratio'
                    ? t('autoCompaction.customRatio')
                    : t('autoCompaction.customTokens')}
                  aria-invalid={inputInvalid}
                  onChange={(event) => {
                    setDraft(event.target.value)
                    setInputInvalid(false)
                    setSaveFailed(false)
                  }}
                  onKeyDown={onInputKeyDown}
                  onBlur={() => {
                    if (draftDirty) commitCustomInput()
                  }}
                />
                {triggerMode === 'ratio' && <span className={css.unit} aria-hidden="true">%</span>}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!editable || busy || !draftDirty || parsedDraft === undefined}
                  onClick={commitCustomInput}
                >
                  {t('autoCompaction.apply')}
                </Button>
              </div>
            </div>

            {inputInvalid
              ? <div className={css.error} role="alert">{invalidMessage}</div>
              : <div className={css.hint}>{hintMessage}</div>}
          </div>
        </div>
      )}

      {saveFailed && <div className={css.error} role="alert">{t('autoCompaction.saveError')}</div>}
    </div>
  )
}
