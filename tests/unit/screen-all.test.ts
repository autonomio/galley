// A paper that is the review can have Canary screen every record its searches retrieve:
// galley declares the mode, resumes the run when Canary pauses it as model use runs out or
// its finalization is interrupted, and says how the review chose its records wherever it
// says how the review was done.
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { awaitReview, declaration, importReview, literatureBlock, reviewAppendix, reviewNaming, SCREEN_ALL, selectionFor } from '../../src/engine/literature.js'
import { Paper } from '../../src/engine/paper.js'
import { writeSignoff } from '../../src/engine/render.js'

let dir = ''
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'galley-test-'))
  vi.stubEnv('CANARY_RUNS_PORT', '18789')
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

// Canary's record of a finished screen-all run, as its bundle gives it: only what the methods and limits are taken from.
const screenedAll = {
  bundle: { created_at: '2026-12-24T00:00:00Z', specification: { resolved: { retrieval: { selection: 'screen_all', target_papers: 50, corpus: 'fresh', access: 'open_full_text' } } } },
  research: {
    run: { started_at: '2026-12-24T00:00:00Z', research_model: 'gpt-6.1-sol', audit_model: 'gpt-6.1-sol', selection_method: 'screen-all', screen_all_incomplete: { unscreened: 40, recorded_at: '2026-12-24T09:00:00Z' } },
    query_net: { concepts: [{ name: 'tranexamic acid' }], eligibility: { core: 'Randomized trials.', supporting: 'Reviews.', exclusion: 'Animal studies.' }, queries: [{ id: 'q1', search: 'tranexamic acid knee arthroplasty blood loss' }] },
    coverage: { selection_method: 'screen-all', target_papers: 50, reviewed_papers: 64, stopping_reason: 'Model use ran out before every retrieved record was screened.' },
    answer: { claims: [], caveats: [] },
  },
}

describe('a review that screens every record', () => {
  it('is declared for a paper that is the review, and resumed after a budget stop rather than started again', async () => {
    const review = Paper.create(join(dir, 'review'), 'seed', { literatureReview: 'load-bearing', screenAll: true })
    const supporting = Paper.create(join(dir, 'supporting'), 'seed', { literatureReview: true, screenAll: true })
    expect([selectionFor(review), selectionFor(supporting)]).toEqual(['screen_all', 'coverage'])
    expect(declaration('q', 50, selectionFor(review))).toContain('retrieval: {selection: screen_all, target_papers: 50, corpus: fresh, access: open_full_text}')

    // Canary paused the run when model use ran out, keeping its position: galley resumes it, and waits for its answer.
    const runs = [
      { status: 'capacity_paused', live: false, can_resume: true, answered: false },
      { status: 'running', live: true, can_resume: false },
      { status: 'complete', live: false, can_resume: false, answered: true },
    ]
    const posts: string[] = []
    vi.useFakeTimers()
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') { posts.push(`${new URL(url).pathname} ${init.body}`); return { ok: true, status: 202, text: async () => '{"key":"k","status":"starting"}' } }
      return { ok: true, status: 200, text: async () => JSON.stringify(runs.shift()) }
    })
    let resumed = 0
    const ended = awaitReview('k', undefined, () => { resumed++ })
    await vi.advanceTimersByTimeAsync(180_000)
    expect(await ended).toEqual({ status: 'complete', answered: true })
    expect(posts).toEqual(['/api/runs/k/resume {}'])
    expect(resumed).toBe(1)
  })

  it('has an interrupted finalization resumed from Canary\'s checkpoint, and waited for, but not a cancelled one', async () => {
    const runs: Record<string, object[]> = {
      // Canary timed out finalizing, and keeps its checkpoint: galley resumes the finalization and waits for its answer.
      k: [
        { status: 'finalization_timed_out', live: false, can_resume: false, can_resume_finalization: true, answered: false },
        { status: 'finalizing', live: true, can_resume_finalization: false },
        { status: 'complete', live: false, answered: true },
      ],
      // A person cancelled this one: Canary could finish packaging what it saved, but the run stays cancelled.
      c: [{ status: 'cancelled', live: false, can_resume_finalization: true, answered: false }],
    }
    const posts: string[] = []
    vi.useFakeTimers()
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname
      if (init?.method === 'POST') { posts.push(`${path} ${init.body}`); return { ok: true, status: 202, text: async () => '{"key":"k","status":"finalizing"}' } }
      return { ok: true, status: 200, text: async () => JSON.stringify(runs[path.split('/')[3]].shift()) }
    })
    const stopped: string[] = []
    const ended = awaitReview('k', undefined, (what) => { stopped.push(what) })
    await vi.advanceTimersByTimeAsync(180_000)
    expect(await ended).toEqual({ status: 'complete', answered: true })
    expect(posts).toEqual(['/api/runs/k/resume-finalization {}'])
    expect(stopped).toEqual(['finalization'])
    expect(await awaitReview('c')).toEqual({ status: 'cancelled', answered: false })
    expect(posts).toHaveLength(1)
  })

  it('is stated where the paper says how the review was done: its method, its limits and the sign-off sheet', () => {
    const paper = Paper.create(join(dir, 'p'), 'seed', { literatureReview: 'load-bearing', screenAll: true })
    paper.state.literature = { question: 'Does tranexamic acid reduce blood loss in knee arthroplasty?', status: 'done', key: 'k' }
    importReview(paper, screenedAll, 'canary/review-bundle.json')
    const lit = paper.state.literature!
    expect(lit.selection).toBe('screen_all')
    const block = literatureBlock(paper)
    expect(block).toContain('every record the searches retrieved (by default 5 pages of 200 records per query in each search round) was screened by title and abstract')
    expect(block).not.toContain('by how much of the question each would cover')
    expect(lit.limits).toContain('It was set to screen every record its searches retrieved, but 40 of them were left unscreened when it ended, so it does not claim complete recall of what its searches found.')
    expect(lit.limits!.join(' ')).not.toContain('covered most of its question')
    // The reading that makes the paper one voice, and the appendix, name the review by how it chose its records.
    const appendix = reviewAppendix(paper, (id) => id, null)
    expect(reviewNaming(paper)).toContain('screened every record its searches retrieved')
    expect(appendix).toContain('it screened every record its searches retrieved')
    expect(`${reviewNaming(paper)} ${appendix}`).not.toContain('covered most of its question')
    mkdirSync(paper.path('out'), { recursive: true })
    writeSignoff(paper)
    expect(readFileSync(paper.path('out', 'signoff.md'), 'utf8')).toContain(`Targeted means that ${SCREEN_ALL}`)
  })
})
