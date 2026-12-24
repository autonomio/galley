// The recorded Canary review answers galley in place of Canary's service, offline, and holds what the PRISMA work
// reads: the authors' decisions, study results with figures, and syntheses.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { importReview, reviewBundle, reviewRun } from '../../src/engine/literature.js'
import { Paper } from '../../src/engine/paper.js'
import { recorded, recording, replayCanary } from '../fixtures/canary-review/replay.js'

let dir = ''
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

describe('the recorded Canary review', () => {
  it('answers galley as Canary would, and keeps what galley sent', async () => {
    dir = mkdtempSync(join(tmpdir(), 'galley-replay-'))
    // As an older Canary, without the certainty route.
    const replay = await replayCanary(undefined, { without: ['/api/runs/{key}/certainty'] })
    try {
      expect(await reviewRun(replay.key)).toMatchObject({ ended: true, answered: true })
      const paper = Paper.create(join(dir, 'p'), 'seed', { literatureReview: 'load-bearing' })
      paper.state.literature = { question: recording().question, status: 'running', key: replay.key }
      importReview(paper, await reviewBundle(replay.key), 'canary/review-bundle.json')
      expect(paper.state.literature.counts?.reviewed).toBe(recorded('/api/runs/{key}/bundle').research.coverage.reviewed_papers)
      expect(paper.state.claims.length).toBeGreaterThan(0)

      const url = `http://127.0.0.1:${replay.port}/api/runs/${replay.key}`
      expect(await (await fetch(`${url}/prisma/checklist`)).json()).toEqual(recorded('/api/runs/{key}/prisma/checklist'))
      const sent = { request_id: 'r1', expected_last_entry: 'initial', decision: { subject_id: 'disclosure:support' } }
      expect((await fetch(`${url}/review-decisions`, { method: 'POST', body: JSON.stringify(sent) })).ok).toBe(true)
      expect((await fetch(`${url}/certainty`)).status).toBe(404)
      expect(replay.requests.map((r) => `${r.method} ${r.path.replace(replay.key, '{key}')}`)).toEqual([
        'GET /api/runs/{key}', 'GET /api/runs/{key}/bundle', 'GET /api/runs/{key}/prisma/checklist',
        'POST /api/runs/{key}/review-decisions', 'GET /api/runs/{key}/certainty',
      ])
      expect(replay.requests[3].body).toEqual(sent)
    } finally {
      await replay.close()
    }
  })

  it('holds the authors\' decisions, study results with figures, and syntheses', () => {
    const subjects = recorded('/api/runs/{key}/review-decisions').entries.map((e: any) => e.subject_id)
    expect(subjects).toEqual(expect.arrayContaining(['disclosure:registration', 'prisma:23a:1']))
    // The authors' answer reaches Canary's checklist (#101), and their disclosures its methods appendix (#102).
    const interpretation = recorded('/api/runs/{key}/prisma/checklist').items.find((i: any) => i.id === '23a').elements[0]
    expect(interpretation.basis).toBe('reported')
    const registration = recorded('/api/runs/{key}/prisma/methods').disclosures.find((d: any) => d.field === 'registration')
    expect(registration.status).toBe('answered')
    // A study result with a figure, for the study table and the syntheses (#103).
    expect(recorded('/api/runs/{key}/studies').results.some((r: any) => r.outcome_result?.estimate?.value)).toBe(true)
    expect(recorded('/api/runs/{key}/syntheses').syntheses.length).toBeGreaterThan(0)
  })
})
