// Every external claim's evidence: a citation a reply leaves without a verdict is asked about again, a passage that
// supports only a narrower claim is that claim's alone, a search two claims share serves both, and a person's choice
// names an option it offers and is never lost to a run that holds the paper.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

// The index finds one work for any search.
vi.mock('../../src/engine/evidence.js', async (original) => ({
  ...(await original<typeof import('../../src/engine/evidence.js')>()),
  openalexKeyed: () => false,
  canarySearch: vi.fn(async (_workspace: string, _question: string, queries: { id: string }[]) => Object.fromEntries(queries.map((q) => [q.id, {
    matched: null, status: null,
    results: [{ id: 'W9', doi: null, title: 'Remote monitoring after discharge', year: 2020, venue: null, type: null, authors: ['Ann Heart'], abstract: 'Remote monitoring reduced readmissions after discharge.', oa: null, url: null }],
  }]))),
}))

import { answerChoice, findEvidence, leaveAnswer, takeAnswers, verify } from '../../src/engine/behaviors/truth.js'
import { Paper } from '../../src/engine/paper.js'
import type { Candidate, Citation, Claim } from '../../src/engine/types.js'

let dir = ''
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

const claim = (id: string, text: string): Claim => ({ id, text, kind: 'background', seedQuote: '', origin: 'seed', need: 'external', loadBearing: false, dependsOn: [], status: 'open', history: [] })
const cite = (id: string, claimId: string, workId: string): Citation => ({ id, claimId, workId, passage: `What ${workId} says.`, role: 'support', status: 'selected', chosenBy: 'auto' })
const candidate = (claimId: string, workId: string): Candidate => ({ claimId, workId, passage: `What ${workId} says.`, fit: 'direct', role: 'support', note: '' })

function paperWith(claims: Claim[], citations: Citation[], candidates: Candidate[] = []): Paper {
  dir = mkdtempSync(join(tmpdir(), 'galley-test-'))
  const paper = Paper.create(join(dir, 'p'), 'seed')
  const s = paper.state
  s.claims = claims
  s.citations = citations
  s.candidates = candidates
  for (const workId of new Set([...citations, ...candidates].map((c) => c.workId))) s.works[workId] = { id: workId, doi: null, title: `Work ${workId}`, authors: ['Ann Heart'], year: 2020, venue: null, abstract: '', citedBy: null, url: null }
  return paper
}

const C1 = 'Remote monitoring reduces readmissions for heart failure patients.'

describe('verifying citations', () => {
  it('asks again about a citation the verdicts left out, and after a second omission takes the next candidate', async () => {
    const paper = paperWith([claim('C1', C1)], [cite('K1', 'C1', 'W1')], [candidate('C1', 'W1'), candidate('C1', 'W2')])
    paper.ask = (async () => ({ items: [] })) as Paper['ask']
    expect(verify.ready(paper).map((t) => t.key)).toEqual(['verify:K1'])
    await verify.ready(paper)[0].run()
    expect([paper.state.citations[0].status, verify.ready(paper).map((t) => t.key)]).toEqual(['selected', ['verify:K1.1']])
    await verify.ready(paper)[0].run()
    expect(paper.state.citations.map((c) => [c.id, c.workId, c.status])).toEqual([['K1', 'W1', 'rejected'], ['K2', 'W2', 'selected']])
  })

  it('keeps a passage that supports only a narrower claim for that claim alone', async () => {
    const paper = paperWith(
      [claim('C1', C1), claim('C2', 'Telemonitoring halves mortality.'), claim('C3', 'Nurse calls reduce readmissions.')],
      [cite('K1', 'C1', 'W1'), cite('K2', 'C1', 'W2'), cite('K3', 'C2', 'W3'), cite('K4', 'C3', 'W4'), cite('K5', 'C3', 'W5')],
    )
    const narrower = (id: string, narrowed: string | null) => ({ id, outcome: 'narrower', reason: 'Only part of it.', narrowed })
    paper.ask = (async () => ({ items: [
      narrower('K1', `${C1.slice(0, -1)} in hospital programmes.`),
      narrower('K2', `${C1.slice(0, -1)} at home.`),
      narrower('K3', null),
      narrower('K4', 'Nurse calls reduce readmissions in one clinic.'),
      { id: 'K5', outcome: 'supported', reason: 'States it.', narrowed: null },
    ] })) as Paper['ask']
    await verify.ready(paper)[0].run()
    const s = paper.state
    expect(s.citations.map((c) => c.status)).toEqual(['verified', 'rejected', 'rejected', 'rejected', 'verified'])
    expect(s.claims.map((c) => [c.status, c.text])).toEqual([
      ['narrowed', `${C1.slice(0, -1)} in hospital programmes.`],
      ['unsupported', 'Telemonitoring halves mortality.'],
      ['supported', 'Nurse calls reduce readmissions.'],
    ])
  })
})

describe('finding evidence', () => {
  it('gives the works a search finds to every claim that asked for it', async () => {
    const paper = paperWith([claim('C1', C1), claim('C2', 'Remote monitoring reduces readmissions after discharge.')], [])
    paper.config.off = ['plan-review']
    paper.state.outline = { sections: [{ id: 'S1', title: 'Results', purpose: '', claimIds: ['C1', 'C2'], words: 300, figureIds: [] }], style: '', glossary: [] }
    let passages = ''
    paper.ask = (async (options: { target: string; prompt: string }) => {
      if (!options.target.endsWith(':passages')) return { queries: [{ claim_id: 'C1', searches: ['remote monitoring readmissions'] }, { claim_id: 'C2', searches: ['remote monitoring readmissions'] }] }
      passages = options.prompt
      return { claims: [] }
    }) as Paper['ask']
    await findEvidence.ready(paper)[0].run()
    expect(passages.match(/WORK W9/g)).toHaveLength(2)
  })
})

describe('citation choices', () => {
  function choosing(): Paper {
    const paper = paperWith([claim('C1', C1)], [], [candidate('C1', 'W1')])
    paper.state.choices = { C1: { claimId: 'C1', options: [{ ...candidate('C1', 'W1'), letter: 'a' }], asked: '' } }
    paper.save()
    return paper
  }

  it('records only a letter the choice offers', () => {
    const paper = choosing()
    expect(answerChoice(paper, 'C1', 'z')).toMatch(/offers a, not z/)
    expect([paper.state.choices!.C1.answered, paper.state.citations]).toEqual([undefined, []])
  })

  it('keeps an answer given while another process runs the paper, for the run to take in', () => {
    const paper = choosing()
    // Another live process holds the paper: nothing else saves over it, and no second run starts.
    writeFileSync(paper.path('run.lock'), String(process.ppid))
    expect([Paper.hold(paper.dir), Paper.holder(paper.dir)]).toEqual([null, process.ppid])
    expect(() => paper.save()).toThrow(/another galley process/)
    expect(leaveAnswer(Paper.open(paper.dir), 'C1', 'a')).toMatch(/recorded/)
    // That process is gone: its hold is taken over, and the run takes the answer in.
    writeFileSync(paper.path('run.lock'), '999999999')
    const release = Paper.hold(paper.dir)!
    const run = Paper.open(paper.dir)
    expect(takeAnswers(run)).toBe(1)
    release()
    expect(Paper.open(paper.dir).state.citations.map((c) => [c.workId, c.status, c.chosenBy])).toEqual([['W1', 'selected', 'human']])
    expect(takeAnswers(run)).toBe(0)
  })
})
