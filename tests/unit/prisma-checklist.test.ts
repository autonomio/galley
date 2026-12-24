// A paper that is the literature review ships Canary's PRISMA 2020 checklist completed with where paper.pdf states
// each entry, read back from the typeset paper, never above Canary's status; and its abstract is written to PRISMA
// 2020 for Abstracts, every figure a placeholder filled from Canary's answers.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { Paper } from '../../src/engine/paper.js'
import { checklistSignoff, keepQuotes, refreshChecklist, reviewAbstract } from '../../src/engine/prisma.js'
import { fillPlaceholders, productionRecord } from '../../src/engine/record.js'
import { typeset } from '../../src/engine/render.js'
import type { PrismaEntry } from '../../src/engine/types.js'

// Canary's checklist for run r1, shaped as Canary 0.36.5's route answers (canary/prisma.py, prisma_abstract.py): a few of its 54 entries.
const passage = (text: string) => ({ text, evidence: ['/methods'], supplier: 'run' })
const element = (status: string, requirement: string, ...texts: string[]) => ({ requirement, basis: texts.length ? 'saved_run' : 'not_recorded', status, location: texts.length ? '#answer' : null, passages: texts.map(passage) })
const item = (id: string, title: string, heading: string, status: string, ...elements: ReturnType<typeof element>[]) => ({ id, title, heading, reader_question: '', status, elements, missing_elements: [], see_also: [] })
const UNKNOWN = 'Unknown for 11 included reports.\nThe saved methods appendix records no distinct-study count.\n11 papers were reviewed. A paper count is not a study count.'
const checklist = (studies: 'counted' | 'unknown') => ({
  title: { text: null, description: null, systematic: false, unfinished: [] },
  availability: [], selection_summary: ['Canary assessed 90 of the 4,200 records it found.'],
  counts: [{ label: 'Unique candidate records', value: 4200, evidence: '/coverage/discovered_candidates' }, { label: 'Included reports', value: 11, evidence: '/methods/study_count' }, { label: 'Reviewed publications', value: 11, evidence: '/coverage/reviewed_papers' }, { label: 'Included studies', value: studies === 'counted' ? 11 : null, evidence: '/methods/study_count' }, { label: 'Participants', value: null, evidence: null }],
  version: 'PRISMA 2020', citation: 'Page MJ et al. BMJ 2021;372:n71. https://doi.org/10.1136/bmj.n71', license: 'https://creativecommons.org/licenses/by/4.0/',
  sources: ['https://www.prisma-statement.org/prisma-2020-checklist', 'https://www.prisma-statement.org/abstracts'], question: 'How does soil volume affect street-tree survival?', edition: 'initial', links: { edition: 'initial', checked: 0, resolved: 0, unresolved: [], unchecked: [] },
  items: [
    item('2', 'Structured abstract', 'Structured abstract', 'partial', element('partial', 'Report an abstract addressing each item in the PRISMA 2020 for Abstracts checklist.', 'See the twelve abstract items below.')),
    item('4', 'Objectives', 'Objectives', 'partial', element('partial', 'Provide an explicit statement of all objective(s) or question(s) the review addresses.', 'How does soil volume affect street-tree survival?'), element('missing', 'If the purpose is to evaluate the effects of interventions, use the PICO framework.')),
    item('23b', 'Limitations of the evidence', 'Discussion', 'missing', element('missing', 'Discuss any limitations of the evidence included in the review.')),
    item('23c', 'Limitations of the review methods', 'Discussion', 'partial', element('partial', 'Discuss any limitations of the review processes used.', 'Only 90 of 4200 discovered publications were assessed.')),
    item('24c', 'Amendments', 'Registration and protocol', 'complete', element('complete', 'Describe and explain any amendments to information provided at registration or in the protocol.', 'No amendments were made.')),
    item('abstract-2', 'Objectives', 'PRISMA for Abstracts', 'complete', element('complete', 'State the main review question or objective.', 'How does soil volume affect street-tree survival?')),
    item('abstract-4', 'Information sources', 'PRISMA for Abstracts', 'complete', element('complete', 'Name the information sources.', 'Sources searched: OpenAlex.'), element('complete', 'Give the last search date for each source.', 'OpenAlex: last searched 2026-12-23')),
    item('abstract-5', 'Risk of bias', 'PRISMA for Abstracts', 'missing', element('missing', 'Describe how risk of bias was assessed.')),
    item('abstract-7', 'Included studies', 'PRISMA for Abstracts', 'partial',
      studies === 'counted' ? element('complete', 'Give the number of included studies.', '11 studies from 11 included reports.') : element('missing', 'Give the number of included studies.', UNKNOWN),
      element('missing', 'Give the total number of participants.', studies === 'counted' ? 'No participant total: no included study records participants.' : 'Unknown, because the number of included studies is unknown.\n11 papers were reviewed. A paper count is not a study count.'),
      element('partial', 'Summarise relevant study characteristics.', 'Street trees in temperate cities.')),
    item('abstract-9', 'Limitations', 'PRISMA for Abstracts', 'partial', element('partial', 'Describe limitations of the included evidence.', 'Most included studies are from temperate cities.')),
    item('abstract-11', 'Funding', 'PRISMA for Abstracts', 'missing', element('missing', 'Identify the primary funding source for the review.', 'Funding was not disclosed. Record it as disclosure:support.')),
    item('abstract-12', 'Registration', 'PRISMA for Abstracts', 'missing', element('missing', 'Name the register.', 'Registration was not disclosed. Record it as disclosure:registration.'), element('missing', 'Give the registration number.', 'Registration was not disclosed. Record it as disclosure:registration.')),
  ],
})

let served: ReturnType<typeof checklist> | null = null
let dir = ''
/** Nothing of the host's Canary is touched: the test's own home, interpreter and port, and a stub for its service. */
function stubCanary() {
  dir = mkdtempSync(join(tmpdir(), 'galley-prisma-'))
  vi.stubEnv('HOME', dir)
  vi.stubEnv('GALLEY_CANARY_PYTHON', join(dir, 'no-python'))
  vi.stubEnv('CANARY_RUNS_PORT', '1')
  vi.stubGlobal('fetch', async (url: string) => {
    const path = new URL(url).pathname
    const body = path === '/api/runs' ? { runs: [] } : path === '/api/runs/r1/prisma/checklist' && served ? served : null
    return { ok: !!body, status: body ? 200 : 404, text: async () => JSON.stringify(body ?? { error: 'Not found' }) }
  })
}
function unstub() {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
}

const LIMITS = 'The review screened the records that covered most of its question, not every record its searches found.'
const ABSTRACT = 'We asked how soil volume affects street-tree survival. Records were searched in {{prisma.sources}}. The review included {{prisma.studies}} with {{prisma.participants}}. Most included studies are from temperate cities, which limits how far the evidence reaches. Larger soil volumes go with higher survival. Funding: {{prisma.funding}}. Registration: {{prisma.registration}}.'
const passageOf = (sectionId: string, text: string) => ({ sectionId, text, revisions: [], checked: 'faithful' as const })
const sectionOf = (id: string, title: string) => ({ id, title, purpose: '', claimIds: [], words: 300, figureIds: [] })

function reviewPaper(): Paper {
  const p = Paper.create(join(dir, 'p'), 'seed', { literatureReview: 'load-bearing', authors: [{ name: 'Ada Lovelace', affiliation: 'Engines Co' }], editorDir: join(dir, 'docs') })
  const s = p.state
  s.literature = {
    question: 'How does soil volume affect street-tree survival?', status: 'done', key: 'r1', searchedOn: '2026-12-23', models: { research: 'gpt-6.1-sol', audit: 'gpt-6-astra' },
    protocol: { concepts: ['street trees'], eligibility: { core: 'Field studies of street-tree survival.', supporting: 'Reviews of urban soil.', exclusion: 'Greenhouse studies.' }, queries: ['street tree survival soil volume', 'urban tree pit size'] },
    counts: { discovered: 4200, screened: 90, retrieved: 55, reviewed: 11, core: 7, supporting: 4, cited: 0, queries: 2, findings: 2, audited: 2, minutes: 36 },
    stopping: 'The last records screened added no concept the included papers did not cover.',
  }
  s.frame = { title: 'Soil Volume and Street-Tree Survival', abstract: ABSTRACT, keywords: ['street trees'], limitations: '', opens: '' }
  keepQuotes(p, [{ item: 'abstract-9', quote: 'Most included studies are from temperate cities' }])
  s.outline = { sections: [sectionOf('S1', 'Introduction'), sectionOf('S2', 'Discussion'), { ...sectionOf('S3', 'Limitations'), role: 'limitations' }], style: '', glossary: [] }
  // Long enough that the Limitations section is printed past the first page.
  s.passages = { S1: passageOf('S1', Array(32).fill('Street trees in paved cities die young, and the soil their roots can reach is one reason the literature gives for it.').join(' ').replace(/(([^.]*\.){4})/g, '$1\n\n')), S2: passageOf('S2', 'Soil volume matters for survival.'), S3: passageOf('S3', LIMITS) }
  return p
}

const entry = (p: Paper, id: string) => p.state.literature!.prisma!.entries!.find((e) => e.id === id)!
const RANK = { missing: 0, partial: 1, complete: 2, inapplicable: -1 }
/** The text printed on each page of paper.pdf. */
const pages = (p: Paper) => execFileSync('pdftotext', ['-layout', p.path('out', 'paper.pdf'), '-']).toString().split('\f')
const pageOf = (place: string) => Number(place.match(/, p\. (\d+)$/)![1])

describe('the PRISMA 2020 checklist a review paper ships', () => {
  let p: Paper
  beforeAll(async () => {
    stubCanary()
    served = checklist('counted')
    p = reviewPaper()
    await typeset(p)
  // pandoc and Typst take longer than a unit test's usual limit on a busy machine.
  }, 120_000)
  afterAll(unstub)

  it('gives an answered entry the section and page of paper.pdf that state it', () => {
    const printed = pages(p)
    const [limits] = entry(p, '23c').elements[0].places
    expect(limits).toMatch(/^Limitations, p\. \d+$/)
    expect(pageOf(limits)).toBeGreaterThan(1)
    expect(printed[pageOf(limits) - 1]).toContain('Limitations')
    expect(printed[pageOf(limits) - 1]).toContain('every record its searches found')
    const [question] = entry(p, '4').elements[0].places
    expect(question).toMatch(/^Appendix A, p\. \d+$/)
    expect(printed[pageOf(question) - 1]).toContain('Question.')
    expect(entry(p, 'abstract-9').elements[0].places).toEqual(['Abstract, p. 1'])
    // Every entry still answered points to pages paper.pdf has.
    for (const e of p.state.literature!.prisma!.entries!) {
      for (const el of e.elements.filter((x) => x.status === 'complete' || x.status === 'partial')) {
        expect(el.places.length, `${e.id}`).toBeGreaterThan(0)
        for (const place of el.places) expect(pageOf(place)).toBeLessThanOrEqual(printed.filter((t) => t.trim()).length)
      }
    }
  })

  it('never raises a status above Canary\'s', () => {
    // The Limitations section answers 23b, which Canary has not answered: it stays missing.
    expect(entry(p, '23b')).toMatchObject({ canary: 'missing', status: 'missing' })
    expect(entry(p, '4')).toMatchObject({ canary: 'partial', status: 'partial' })
    // Canary answers 24c, which no printed part states: missing, with Canary's status beside it.
    expect(entry(p, '24c')).toMatchObject({ canary: 'complete', status: 'missing' })
    for (const e of p.state.literature!.prisma!.entries! as PrismaEntry[]) {
      expect(RANK[e.status], e.id).toBeLessThanOrEqual(RANK[e.canary])
      e.elements.forEach((el) => expect(RANK[el.status], e.id).toBeLessThanOrEqual(RANK[el.canary]))
    }
  })

  it('ships the completed checklist in out/ and in submission.zip, and its open entries on the sign-off sheet', () => {
    const shipped = readFileSync(p.path('out', 'prisma-checklist.md'), 'utf8')
    expect(shipped).toContain(`| Discussion | 23c | Limitations of the review methods | partial | ${entry(p, '23c').elements[0].places[0]} |`)
    expect(shipped).toContain('| Registration and protocol | 24c | Amendments | missing (Canary: complete) | not found in the paper (Canary: complete) |')
    expect(execFileSync('unzip', ['-Z1', p.path('out', 'submission.zip')]).toString().split('\n')).toContain('prisma-checklist.md')
    expect(readFileSync(p.path('out', 'signoff.md'), 'utf8')).toContain('- 24c Amendments: missing (Canary: complete; not found in the paper)')
  })

  it('turns an entry back to missing once the passage behind it is no longer printed', async () => {
    p.state.passages.S3.text = ''
    p.state.frame!.abstract = ABSTRACT.replace('Most included studies are from temperate cities, which limits how far the evidence reaches. ', '')
    await typeset(p)
    expect(entry(p, '23c')).toMatchObject({ canary: 'partial', status: 'missing' })
    expect(entry(p, '23c').elements[0].places).toEqual([])
    expect(entry(p, 'abstract-9')).toMatchObject({ canary: 'partial', status: 'missing' })
  }, 60_000)
})

describe('the abstract of a review paper', () => {
  beforeEach(stubCanary)
  afterEach(unstub)

  it('states its figures as placeholders, filled from Canary\'s answers to item 2', async () => {
    served = checklist('counted')
    const p = reviewPaper()
    await refreshChecklist(p)
    const review = reviewAbstract(p)!
    for (const placeholder of ['{{prisma.sources}}', '{{prisma.studies}}', '{{prisma.participants}}', 'Funding: {{prisma.funding}}. Registration: {{prisma.registration}}.']) expect(review.rule).toContain(placeholder)
    expect(review.rule).toContain('the limitations of the evidence')
    expect(review.rule).toContain('the risk of bias of the included studies was not assessed')
    // No figure of the record is in the rule: the author writes each as its placeholder.
    expect(review.rule).not.toMatch(/\b11\b|2026-12-23|4,?200/)
    expect(fillPlaceholders(ABSTRACT, productionRecord(p)).text).toBe('We asked how soil volume affects street-tree survival. Records were searched in OpenAlex (last searched 2026-12-23). The review included 11 studies from 11 included reports with an unknown number of participants. Most included studies are from temperate cities, which limits how far the evidence reaches. Larger soil volumes go with higher survival. Funding: not disclosed. Registration: not disclosed.')
    // A figure the author typed instead is not Canary's: the sign-off sheet names it.
    expect(checklistSignoff(p)).not.toContain('in digits')
    p.state.frame!.abstract = ABSTRACT.replace('{{prisma.sources}}', 'OpenAlex on 2026-12-23').replace('{{prisma.studies}}', '11 studies')
    expect(checklistSignoff(p)).toContain('- The abstract states these figures in digits, not from Canary\'s record: 2026-12-23, 11.')
  })

  it('says a study total Canary leaves unknown is unknown, never the count of papers read', async () => {
    served = checklist('unknown')
    const p = reviewPaper()
    await refreshChecklist(p)
    const filled = fillPlaceholders(ABSTRACT, productionRecord(p)).text
    expect(filled).toContain('The review included an unknown number of studies from 11 included reports with an unknown number of participants.')
    expect(filled).not.toMatch(/\b11 (studies|papers)\b/)
    expect(reviewAbstract(p)!.rule).toContain('{{lit.reviewed}} counts publications read in full, never studies')
  })

  it('keeps today\'s abstract rule, and the sign-off says so, when Canary has no checklist to give', async () => {
    served = null
    const p = reviewPaper()
    await refreshChecklist(p)
    expect(reviewAbstract(p)).toBeNull()
    expect(checklistSignoff(p)).toContain('could not be fetched: Not found')
    expect(checklistSignoff(p)).toContain('The paper ships without one.')
  })
})
