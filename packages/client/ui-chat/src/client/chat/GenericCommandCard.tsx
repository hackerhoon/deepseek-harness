import { memo } from 'react'
import type { ChatViewSlotProps, CommandRowOwnerProps } from '../contract/slots.ts'
import { CommandStatusRow } from './CommandStatusRow.tsx'
import css from './CommandStatusRow.module.css'

/** Card props: the owner payload plus the render site's locale seat (plain prop). */
export interface GenericCommandCardProps extends CommandRowOwnerProps {
  t: ChatViewSlotProps['t']
  /** Command-specific running copy; absent uses the generic command label. */
  runningSummary?: string | undefined
}

/**
 * Render a command summary and its lazily mounted multiline output.
 * @param props - command, locale, and optional running label.
 * @returns the command disclosure.
 */
export const GenericCommandCard = memo(function GenericCommandCard({ node, t, runningSummary }: GenericCommandCardProps) {
  const text = node.outcome?.text
  const summary = node.outcome === null
    ? runningSummary ?? t('command.running')
    : text ?? (node.outcome.kind === 'error' ? t('command.failed') : t('command.done'))
  // The summary already carries the settlement text, so the title is the bare
  // command name.
  const title = node.name ?? t('command.title')
  const state = node.outcome === null ? 'running' : node.outcome.kind === 'error' ? 'error' : 'ok'
  // Automatic previews are the user's actual conversation, including when
  // the entire answer is a single long line. Render both halves as inert text.
  if (node.name === 'draft' && node.args?.startsWith(' auto ')) {
    return (
      <div className={css.preview}>
        <div className={css.previewRequest}>{node.args.slice(' auto '.length)}</div>
        <div className={css.previewText} data-error={state === 'error' || undefined}>{summary}</div>
      </div>
    )
  }
  const body = text !== undefined && text.includes('\n') ? text : null
  return <CommandStatusRow title={title} state={state} summary={summary} body={body} t={t} />
})
