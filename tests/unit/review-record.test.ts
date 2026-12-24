// The review as Canary recorded it: the appendix prints Canary's methods appendix
// (each search as run, each automated step, the evaluation that covers it) and
// says what an older record lacks (#100); the figure, the table and the text give
// the record flow's rows as Canary gives them, as the recorded review
// (tests/fixtures/canary-review) shows, and a draft flow is marked and flagged
// (#104); and the paper calls its review systematic only when Canary's draft
// title does (#106).
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { importReview, literatureBlock, reviewAppendix, reviewFlowTypst, reviewRecords, type ReviewRecords } from '../../src/engine/literature.js'
import { Paper } from '../../src/engine/paper.js'
import { productionRecord } from '../../src/engine/record.js'
import { exportEvidence, writeSignoff } from '../../src/engine/render.js'
import { reviewedPaper } from '../fixtures/canary-review/paper.js'
import { recorded, replayCanary } from '../fixtures/canary-review/replay.js'

let dir = ''
afterEach(() => { vi.unstubAllGlobals(); if (dir) rmSync(dir, { recursive: true, force: true }) })

const work = (id: string, title: string) => ({ ref: id, title, doi: `https://doi.org/10.1/${id}`, authors: ['A. Author'], year: 2024, url: `https://openalex.org/${id}` })
const bundle = {
  bundle: { created_at: '2026-11-19T00:00:00Z', specification: { resolved: { retrieval: { selection: 'coverage', target_papers: 2, corpus: 'fresh', access: 'open_full_text' } } } },
  research: {
    query_net: { concepts: [{ name: 'telecom batteries' }], eligibility: { core: 'Measured timings.', supporting: 'Methods.', exclusion: 'Unrelated.' }, queries: [{ search: 'telecom battery frequency reserve' }] },
    answer: {
      claims: [{ id: 'c1', text: 'Measured activation times are rarely reported for telecom backup batteries.', evidence_ids: ['e1'], uncertainty_class: 'moderate' }],
      evidence: [{ id: 'e1', paragraph_id: 'W1-p1', quote: 'Few studies report measured activation times for these batteries in operation.', relation: 'supports' }],
      passages: [{ id: 'W1-p1', reference_id: 'W1' }],
      references: [
        { id: 'W1', role: 'core', paper: work('W1', 'Measured latency of telecom batteries'), review: { reason: 'Reports measured activation times.' } },
        { id: 'W2', role: 'supporting', paper: work('W2', 'Aggregator control for distributed storage'), review: { reason: 'Describes the dispatch path.' } },
      ],
      source_checks: [{ claim_id: 'c1', assessment: 'supported' }],
      // Canary's coverage totals, which the record flow's rows replace.
      coverage: { discovered_candidates: 900, assessed_candidates: 40, retrieved_sources: 12, reviewed_papers: 2, core_papers: 1, supporting_papers: 1, stopping_reason: 'A coverage stopping decision.' },
    },
    run: { started_at: '2026-11-19T00:00:00Z', research_model: 'gpt-6.1-sol', audit_model: 'gpt-6-astra' },
  },
}

const row = (stage: string, label: string, value: string, side = false) => ({ stage, label, value, side })
const flow = {
  template: 'PRISMA 2020 flow diagram for new reviews which included searches of databases and registers only',
  table: [
    row('Identification', 'Matches reported by the sources', '4,120'), row('Identification', 'Records fetched', '1,200'),
    row('Identification', 'Matches never fetched', 'at least 2,920', true), row('Identification', 'Duplicates removed', '8', true), row('Identification', 'Unique records', 'at least 1,192'),
    row('Screening', 'Records screened', '1,040'), row('Screening', 'Excluded at screening', '1,013 (1,013 by the research session)', true), row('Screening', 'Awaiting screening', '152 (3 deferred)', true),
    row('Retrieval', 'Reports sought', '27'), row('Retrieval', 'Not retrieved', '2', true),
    row('Eligibility', 'Reports assessed', '25'), row('Eligibility', 'Excluded after full-text review', '23', true),
    row('Included', 'Reports included', '2'), row('Included', 'Distinct studies', 'not known'),
  ],
  update: null, final: false, differences: ['Screening reports 1040 records screened, but its decisions cover 1041.'],
  method: { requested: 'coverage-guided', recorded: 'coverage', ended_by: 'target', stopping_reason: 'Two papers answered the question.' },
}
// Canary's methods appendix, with the record flow, as GET /api/runs/{key}/prisma/methods gives it.
const methods = {
  question: 'What activation times have been measured?', protocol_versions: [{ version: 1 }], flow,
  sections: [
    { title: 'Original protocol', entries: [{ label: 'Question', text: 'What activation times have been measured?' }] },
    { title: 'Searches', entries: [
      { label: 'Q1 · openalex · Round 1', text: 'telecom battery frequency reserve\nProposed in the original protocol, recorded 2026-11-19T00:00:00+00:00.\nSubmitted as: https://api.openalex.org/works?search=telecom+battery+frequency+reserve&per_page=200&cursor=%2A\nFilters: none in the request\nPage limit for this round: 1\nMatches reported by the source: 4120\nRecords retrieved: 200\nFirst search: 2026-11-19T00:01:00+00:00\nLast search: 2026-11-19T00:01:00+00:00\nMore results remained when fetching stopped.' },
      { label: 'Q1 · openalex · Round 2', text: 'telecom battery frequency reserve\nProposed in the original protocol, recorded 2026-11-19T00:00:00+00:00.\nSubmitted as: https://api.openalex.org/works?search=telecom+battery+frequency+reserve&per_page=200&cursor=IlsxMDBd\nFilters: none in the request\nPage limit for this round: 1\nMatches reported by the source: not recorded\nRecords retrieved: 0\nFirst search: 2026-11-19T00:05:00+00:00\nLast search: 2026-11-19T00:05:00+00:00\nRequest failed (HTTP 429).\nContinues this search from round 1.' },
      { label: 'Q2 · openalex · Round 1', text: 'Search terms were not recorded.\nSubmitted as: https://api.openalex.org/works?filter=title.search:frequency+reserve\nFilters: filter = title.search:frequency reserve\nPage limit for this round: 1\nMatches reported by the source: 12\nRecords retrieved: 12\nFirst search: 2026-11-19T00:02:00+00:00\nLast search: 2026-11-19T00:03:00+00:00\nThe source returned its final page.' },
      { label: 'Recorded limitation', text: 'One search stopped before its last page.' },
    ] },
    { title: 'Screening and access', entries: [{ label: 'W9 · exclude', text: 'Not about batteries.' }] },
    { title: 'Full-text outcomes', entries: [{ label: 'Reports excluded after full-text review', text: '8' }, { label: 'Reports sought but not retrieved', text: '2' }] },
    { title: 'Reviewer roles', entries: [{ label: 'Screening', text: 'Screened by the research session (gpt-6.1-sol, reasoning effort xhigh): 40 records.' }, { label: 'Independence', text: "Independence unknown: the record does not say whether these reviewers saw each other's decisions." }] },
    { title: 'Automation and checks', entries: [{ label: 'Screening, extraction and grouping of studies into syntheses', text: 'Tool: Codex CLI\nModel: gpt-6.1-sol\nReasoning effort: xhigh\nPrompt SHA-256: 02f4b182fc2e5bcb\nThis configuration has not been evaluated. EV-dcd68a5b48ba tested a different version.' }] },
    { title: 'Record flow', entries: [
      { label: 'Flow template', text: flow.template },
      { label: 'Screening', text: 'Records screened: 1,040' },
      { label: 'Selection method', text: 'Requested: coverage-guided selection\nRecorded by the research session: coverage-guided selection' },
      { label: 'What ended the work', text: 'Work ended when the paper target was reached.\nTwo papers answered the question.' },
    ] },
  ],
}

function reviewed(records: ReviewRecords = {}, config = {}): Paper {
  dir ||= mkdtempSync(join(tmpdir(), 'galley-test-'))
  const paper = Paper.create(join(dir, `p${Math.random().toString(36).slice(2)}`), 'seed', config)
  paper.state.literature = { question: 'What activation times have been measured?', status: 'running', key: 'k1' }
  if (records.methods) {
    mkdirSync(paper.path('canary'), { recursive: true })
    writeFileSync(paper.path('canary', 'methods-appendix.json'), JSON.stringify(records.methods))
  }
  importReview(paper, bundle, 'canary/review-bundle.json', records.methods ? { ...records, methodsFile: 'canary/methods-appendix.json' } : records)
  return paper
}
const sheet = (paper: Paper) => { mkdirSync(paper.path('out'), { recursive: true }); writeSignoff(paper); return readFileSync(paper.path('out', 'signoff.md'), 'utf8') }

describe('the review as Canary recorded it', () => {
  it('prints the searches, automated steps and evaluation of Canary\'s methods appendix, and says what an older record lacks', () => {
    const paper = reviewed({ methods })
    const appendix = reviewAppendix(paper, (id) => `[@${id}]`, 'figures/review-flow.png')
    for (const text of [
      // Each search once, under the query as run, with each round's date, matches, records fetched and ending.
      '- **Q1 · openalex.** telecom battery frequency reserve\\\n  Proposed in the original protocol, recorded 2026-11-19T00:00:00+00:00.\\\n  Filters: none in the request\n'
        + '  - Round 1: Page limit for this round: 1; Matches reported by the source: 4120; Records retrieved: 200; First and last search: 2026-11-19T00:01:00+00:00; More results remained when fetching stopped.\n'
        + '  - Round 2: Page limit for this round: 1; Matches reported by the source: not recorded; Records retrieved: 0; First and last search: 2026-11-19T00:05:00+00:00; Request failed (HTTP 429); Continues this search from round 1.',
      // A search with no query recorded is given by its request as submitted.
      '- **Q2 · openalex.** Search terms were not recorded.\\\n  Submitted as:\\\n  <https://api.openalex.org/works?filter=title.search:frequency+reserve>',
      '  - Round 1: Page limit for this round: 1; Matches reported by the source: 12; Records retrieved: 12; First search: 2026-11-19T00:02:00+00:00; Last search: 2026-11-19T00:03:00+00:00; The source returned its final page.',
      '- **Recorded limitation.** One search stopped before its last page.',
      'is in the evidence package as canary/methods-appendix.json.',
      '**Screening, extraction and grouping of studies into syntheses.** Tool: Codex CLI', 'Reasoning effort: xhigh', 'Prompt SHA-256: 02f4b182fc2e5bcb', 'This configuration has not been evaluated.',
      'Independence unknown', '**What ended the work.** Work ended when the paper target was reached.', '[@W1] | core',
    ]) expect(appendix).toContain(text)
    // The requests of a search with its query recorded stay in Canary's record, which goes whole into the evidence package.
    expect(appendix).not.toContain('cursor=')
    exportEvidence(paper, productionRecord(paper))
    expect(JSON.parse(readFileSync(paper.path('out', 'evidence', 'canary', 'methods-appendix.json'), 'utf8'))).toEqual(methods)
    // Each screening decision stays with the bundle, and nothing is missing from this record.
    expect(appendix).not.toContain('W9 · exclude')
    expect(appendix).not.toContain('Not in the review\'s record')

    // A record saved before Canary kept its automated steps says so, rather than leaving them out silently.
    const older = { ...methods, protocol_versions: [], sections: methods.sections.filter((s) => s.title !== 'Automation and checks') }
    const lacking = reviewAppendix(reviewed({ methods: older }), (id) => `[@${id}]`, null)
    expect(lacking).toContain('**Not in the review\'s record.** Canary\'s record of this review does not include the dated protocol and its amendments; or the software, model, reasoning effort and prompt of each automated step, and the evaluation that covers it')
    // And a Canary with no methods appendix at all: the appendix is written from the bundle, and says what it leaves out.
    expect(reviewAppendix(reviewed(), (id) => `[@${id}]`, null)).toContain('Canary\'s methods appendix is not part of this review\'s record')
  })

  it('gives every count of the figure, the table and the text as its record flow row', async () => {
    dir ||= mkdtempSync(join(tmpdir(), 'galley-test-'))
    const replay = await replayCanary()
    const paper = await reviewedPaper(join(dir, 'recorded')).finally(() => replay.close())
    const lit = paper.state.literature!
    const figure = reviewFlowTypst(lit)!
    const appendix = reviewAppendix(paper, (id) => `[@${id}]`, 'figures/review-flow.png')
    for (const r of recorded('/api/runs/{key}/prisma/methods').flow.table) {
      expect(figure).toContain(`${r.label}: *${r.value}*`)
      expect(appendix).toContain(`| ${r.side ? `*${r.label}*` : r.label} | ${r.value} |`)
    }
    // The text's numbers are the same rows as the figure prints them: none is the bundle's coverage total (21
    // candidates assessed) or what the totals leave.
    expect(lit.counts).toMatchObject({ discovered: '1,000', screened: 18, excludedScreening: 2, retrieved: 11, excludedFullText: 2, reviewed: 8 })
    expect(productionRecord(paper)).toMatchObject({ 'lit.discovered': '1,000', 'lit.screened': 18, 'lit.excludedScreening': 2, 'lit.excludedFullText': 2 })
    expect(lit.limits!.join(' ')).toContain('of the publications it sought in full, 5 could not be read')
    expect(figure).not.toContain('Draft')
  })

  it('gives a partial count as its lower bound, and marks a draft flow', () => {
    // The recorded review's flow is final and its counts exact, so these are Canary's rows stubbed.
    const paper = reviewed({ methods }, { literatureReview: 'load-bearing' })
    const lit = paper.state.literature!
    const figure = reviewFlowTypst(lit)!
    const appendix = reviewAppendix(paper, (id) => `[@${id}]`, 'figures/review-flow.png')
    expect(figure).toContain('Unique records: *at least 1,192*')
    expect(lit.counts).toMatchObject({ discovered: 'at least 1,192', screened: '1,040', excludedScreening: '1,013', retrieved: 25, excludedFullText: 23, reviewed: 2 })
    expect(productionRecord(paper)).toMatchObject({ 'lit.discovered': 'at least 1,192', 'lit.screened': '1,040' })
    // The stages disagree: the figure and its caption say it is a draft, and the sign-off sheet lists how.
    expect(figure).toContain('Draft: the stages of this record flow disagree, so it is not final.')
    expect(appendix).toContain('(a draft: its stages disagree)')
    expect(sheet(paper)).toContain('- The record flow is a draft: its stages disagree, and its figure and table are marked so. Check each difference:\n  - Screening reports 1040 records screened, but its decisions cover 1041.')
  })

  it('calls the review systematic only when Canary\'s draft title does', async () => {
    const asked: string[] = []
    const run = async (systematic: boolean) => {
      vi.stubGlobal('fetch', async (url: string) => {
        asked.push(url.replace(/^http:\/\/127\.0\.0\.1:\d+/, ''))
        return url.endsWith('/prisma/checklist')
          ? { ok: true, status: 200, text: async () => JSON.stringify({ title: { text: 'Telecom battery activation: a systematic review', description: 'Telecom battery activation', systematic, unfinished: ['Screening is unfinished: 125 retrieved records await a decision (3 deferred).'] }, items: [] }) }
          : { ok: false, status: 409, text: async () => JSON.stringify({ error: 'This run has no finished bundle.', code: 'methods_unavailable' }) }
      })
      const records = await reviewRecords('k1')
      expect(records.unavailable).toEqual(['Canary\'s methods appendix: Canary /api/runs/k1/prisma/methods: This run has no finished bundle.'])
      const paper = reviewed(records, { literatureReview: 'load-bearing' })
      return { appendix: reviewAppendix(paper, (id) => `[@${id}]`, null), block: literatureBlock(paper), sheet: sheet(paper) }
    }
    const systematic = await run(true)
    const targeted = await run(false)
    expect(asked).toEqual(['/api/runs/k1/prisma/methods', '/api/runs/k1/prisma/checklist', '/api/runs/k1/prisma/methods', '/api/runs/k1/prisma/checklist'])

    expect(systematic.appendix).toContain('It is a systematic review: Canary\'s record shows every planned search finished')
    expect(systematic.block).toContain('Call it a systematic review.')
    expect(systematic.sheet).toContain('## The systematic review')
    expect(targeted.appendix).toContain('It is a targeted review, not a systematic review in the formal sense')
    expect(targeted.appendix).toContain('and stopped by the rule given below')
    expect(targeted.appendix).toContain('Canary\'s record of the review shows this work unfinished:\n\n- Screening is unfinished: 125 retrieved records await a decision (3 deferred).')
    expect(targeted.block).toContain('Call it a literature review throughout, and never a systematic review')
    expect(targeted.sheet).toContain('## The literature review (targeted)\nTargeted means that')
  })
})
