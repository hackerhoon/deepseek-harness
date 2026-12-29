/**
 * Ordinary occupant registered into each ui-workspace directory-flow hole. It
 * knows only the unified Factory name; which provider backs that Factory is
 * decided when this package's browser half registers it.
 * @module @deepseek-ai/dsh-host-directory-picker-auto/client/outlet
 */

import type { ReactNode } from 'react'
import type { DirectoryFlowRouting } from './flow.tsx'
import type { PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'

/** Props of the occupant: one hole's owner conversation plus the framework render seats. */
export type DirectoryFlowOutletProps =
  PropsRuntime<'sidebar.workspaces.directoryFlow'> & PropsRenderFactories

/**
 * Forward the hole owner's conversation to the unified Factory occurrence.
 * @param props - owner conversation and the framework `renderFactorySlot` seat.
 * @returns the unified Factory occurrence, or nothing while no selection is registered.
 */
export function DirectoryFlowOutlet({
  open, busy, onPicked, onCancel, onError, renderFactorySlot,
}: DirectoryFlowOutletProps): ReactNode {
  return renderFactorySlot('directory.browser', { open, busy, onPicked, onCancel, onError }, { fallback: null })
}

/**
 * Pick one existing folder on the connected Host. The composer owns insertion,
 * so this flow has no workspace creation or navigation actions.
 * @param props - selection callbacks, directory source and advertised provider.
 */
export function ComposerDirectoryOutlet({
  surface, title, confirmLabel, listDirectory, onPicked, onCancel, onError, renderFactorySlot,
}: PropsRuntime<'conversation.input.directoryFlow'> & PropsRenderFactories & DirectoryFlowRouting): ReactNode {
  if (surface === 'directory.browser.native') {
    return renderFactorySlot('directory.browser.native',
      { open: true, busy: false, onPicked, onCancel, onError }, { fallback: null })
  }
  return renderFactorySlot('directory.browser.dialog', {
    open: true, busy: false, title, confirmLabel, listDirectory, onOpen: onPicked, onClose: onCancel,
  }, { fallback: null })
}
