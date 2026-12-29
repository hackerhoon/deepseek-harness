/**
 * The session-log record of which preset a session actually runs.
 *
 * The header records the initial preset. Later choices are recorded in order
 * so a resumed Session or a fork recovers the preset at its own event boundary.
 * A running turn owns its composition until it ends.
 * @module @deepseek-ai/dsh-agent-preset-registry/session
 */

import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { z } from 'zod'

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /**
     * A preset was selected between turns or recorded on the first use of
     * a Session without a preset. Log-only: it records the composition
     * later turns ran under, so a resumed or forked session rebuilds the same
     * one instead of the header's creation-time value. Subagent restoration
     * reads this saved selection independently of its creator (`dsh-subagent`
     * README, "Restoring child composition").
     */
    'agent-preset/selected': { agentPreset: string }
  }
}

const agentPresetSchema = z.union([z.string(), z.null()])

/** Current Session preset, initialized from its header and advanced by selection events. */
export const agentPresetProjectionDefinition = {
  key: 'agentPreset',
  stateSchema: agentPresetSchema,
  init: header => header.agentPreset ?? null,
  apply: (state, event) => event.type === 'agent-preset/selected'
    ? event.data.agentPreset
    : state,
  wire: { viewSchema: agentPresetSchema, view: state => state },
  stateVersion: 1,
} satisfies ProjectionDefinition<'agentPreset', string | null>

/** Old checkpoints treated the first turn as a permanent lock. Replay both boundaries instead. */
export const agentPresetSelectableProjectionDefinition = {
  key: 'agentPresetSelectable',
  stateSchema: z.boolean(),
  init: () => true,
  apply: (idle: boolean, event) => {
    if (event.type === 'turn/start') return false
    if (event.type === 'turn/end') return true
    return idle
  },
  wire: { viewSchema: z.boolean(), view: (idle: boolean) => idle },
  stateVersion: 2,
} satisfies ProjectionDefinition<'agentPresetSelectable', boolean>
