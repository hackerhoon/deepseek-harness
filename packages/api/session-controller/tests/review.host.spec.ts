/** Native review policy and verdicts are independent of browser controls. */
import { describe, expect, it } from 'vitest'
import { reviewRequest, verdict } from '../src/review-runner.ts'

const setting = {
  model: 'test', effort: 'high', instruction: '', role: 'review', automatic: false, permission: 'read',
}
function save(change: object) {
  return reviewRequest.safeParse({
    action: 'save', revision: 2, feedback: false, settings: { antigravity: setting, codex: { ...setting, ...change } },
  }).success
}

describe('collaboration controls', () => {
  it('permits writes only for a manually requested implementation', () => {
    expect(save({ permission: 'workspace' })).toBe(false)
    expect(save({ role: 'implement', permission: 'workspace' })).toBe(true)
    expect(save({ role: 'implement', permission: 'workspace', automatic: true })).toBe(false)
    expect(save({ role: 'plan', automatic: true })).toBe(false)
    expect(save({ automatic: true, model: '' })).toBe(false)
    expect(save({ role: 'final', automatic: true })).toBe(true)
    expect(save({ permission: 'full' })).toBe(false)
    expect(save({ cwd: '/' })).toBe(false)
  })
  it('rejects unsupported tool names and unbounded questions', () => {
    const run = { action: 'start', revision: 3, provider: 'both', question: '' }
    expect(reviewRequest.safeParse(run).success).toBe(true)
    expect(reviewRequest.safeParse({ ...run, provider: 'shell' }).success).toBe(false)
    expect(reviewRequest.safeParse({ ...run, question: 'x'.repeat(6001) }).success).toBe(false)
  })
  it('requires one final verdict and evidence from a reviewer', () => {
    expect(verdict('review', '')).toBe('error')
    for (const text of ['Looking at the files.', 'VERDICT: PASS', 'VERDICT: PASS\nMore', 'x\nVERDICT: CHANGES\nVERDICT: PASS']) {
      expect(verdict('review', text)).toBe('inconclusive')
    }
    expect(verdict('review', 'Verified test output\nVERDICT: PASS')).toBe('pass')
    expect(verdict('final', 'Missing case\nVERDICT: CHANGES')).toBe('changes')
    expect(verdict('plan', 'plan')).toBe('answered')
  })
})
