// A run's state in progress.json, in Poise's seven states: one pure mapping from what the run's own process knows.
import { describe, expect, it } from 'vitest'
import { runState } from '../../src/engine/paper.js'

describe('runState', () => {
  it('maps a run onto running, waiting until its wait ends, needs_you, idle, done and failed', () => {
    const now = Date.parse('2026-12-24T12:00:00.000Z')
    const limit = { at: '2026-12-24T11:50:00.000Z', event: 'provider_limit', family: 'claude', identity: 'claude-opus-5-5-xhigh', wait_ms: 30 * 60_000 }
    expect(runState({}, [], false, now)).toEqual({ state: 'running', waiting_on: null })
    expect(runState({}, [limit], false, now)).toEqual({ state: 'waiting', waiting_on: 'claude-opus-5-5-xhigh, at a usage limit or out of reach, until 2026-12-24T12:20:00.000Z' })
    // Once its reset time has passed, or a call has gone through since, the run is running again.
    expect(runState({}, [limit], false, Date.parse('2026-12-24T12:21:00.000Z')).state).toBe('running')
    expect(runState({}, [limit, { at: '2026-12-24T11:55:00.000Z', event: 'call' }], false, now).state).toBe('running')
    expect(runState({}, [{ at: '2026-12-24T11:59:00.000Z', event: 'source_wait', wait_ms: 120_000 }], false, now)).toEqual({ state: 'waiting', waiting_on: 'the OpenAlex search index, until 2026-12-24T12:01:00.000Z' })
    const choice = { claimId: 'C1', options: [], asked: '2026-12-24T11:00:00.000Z' }
    expect(runState({ choices: { C1: choice } }, [], true, now).state).toBe('needs_you')
    expect(runState({ choices: { C1: { ...choice, answered: { letters: ['a'], at: '2026-12-24T11:30:00.000Z' } } } }, [], true, now).state).toBe('idle')
    expect(runState({ outcome: 'finished_with_open_defects' }, [], true, now).state).toBe('done')
    expect(runState({ outcome: 'no_contribution' }, [], false, now).state).toBe('failed')
  })
})
