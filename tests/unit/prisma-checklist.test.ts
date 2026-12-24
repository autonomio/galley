// A paper that is the literature review ships Canary's PRISMA 2020 checklist completed with where paper.pdf states
// each entry, read back from the typeset paper, never above Canary's status; and its abstract is written to PRISMA
// 2020 for Abstracts, every figure a placeholder filled from Canary's answers, each finding with its certainty, which
// the story step leaves in place.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { finalFrame } from '../../src/engine/behaviors/close.js'
import { respond } from '../../src/engine/behaviors/review.js'
import { STORY_STEPS, storyRead } from '../../src/engine/behaviors/story.js'
import { Paper } from '../../src/engine/paper.js'
import { checklistSignoff, keepQuotes, refreshChecklist, reviewAbstract, titleAnswers } from '../../src/engine/prisma.js'
import { fillPlaceholders, productionRecord } from '../../src/engine/record.js'
import { contentHash, typeset } from '../../src/engine/render.js'
import type { Judged } from '../../src/engine/studies.js'
import type { PrismaEntry } from '../../src/engine/types.js'

// Canary's checklist for run r1, shaped as Canary 0.36.5's route answers (canary/prisma.py, prisma_abstract.py): a few of its 54 entries.
const passage = (text: string) => ({ text, evidence: ['/methods'], supplier: 'run' })
const element = (status: string, requirement: string, ...texts: string[]) => ({ requirement, basis: texts.length ? 'saved_run' : 'not_recorded', status, location: texts.length ? '#answer' : null, passages: texts.map(passage) })
const item = (id: string, title: string, heading: string, status: string, ...elements: ReturnType<typeof element>[]) => ({ id, title, heading, reader_question: '', status, elements, missing_elements: [], see_also: [] })
const UNKNOWN = 'Unknown for 11 included reports.\nThe saved methods appendix records no distinct-study count.\n11 papers were reviewed. A paper count is not a study count.'
/** Canary's words for a declaration the authors recorded with it (disclosures.statement_lines). */
const said = (heading: string, text: string) => `${heading}: ${text}`
const checklist = (studies: 'counted' | 'unknown', declared = false) => ({
  title: { text: null, description: null, systematic: false, unfinished: [] },
  availability: [], selection_summary: ['Canary assessed 90 of the 4,200 records it found.'],
  counts: [{ label: 'Unique candidate records', value: 4200, evidence: '/coverage/discovered_candidates' }, { label: 'Included reports', value: 11, evidence: '/methods/study_count' }, { label: 'Reviewed publications', value: 11, evidence: '/coverage/reviewed_papers' }, { label: 'Included studies', value: studies === 'counted' ? 11 : null, evidence: '/methods/study_count' }, { label: 'Participants', value: null, evidence: null }],
  version: 'PRISMA 2020', citation: 'Page MJ et al. BMJ 2021;372:n71. https://doi.org/10.1136/bmj.n71', license: 'https://creativecommons.org/licenses/by/4.0/',
  sources: ['https://www.prisma-statement.org/prisma-2020-checklist', 'https://www.prisma-statement.org/abstracts'], question: 'How does soil volume affect street-tree survival?', edition: 'initial', links: { edition: 'initial', checked: 0, resolved: 0, unresolved: [], unchecked: [] },
  items: [
    item('2', 'Structured abstract', 'Structured abstract', 'partial', element('partial', 'Report an abstract addressing each item in the PRISMA 2020 for Abstracts checklist.', 'See the twelve abstract items below.')),
    item('4', 'Objectives', 'Objectives', 'partial', element('partial', 'Provide an explicit statement of all objective(s) or question(s) the review addresses.', 'How does soil volume affect street-tree survival?'), element('missing', 'If the purpose is to evaluate the effects of interventions, use the PICO framework.')),
    item('6', 'Information sources', 'Methods', 'complete', element('complete', 'Specify the date when each source was last searched or consulted.', 'OpenAlex: last searched 2026-12-23 (2 recorded searches).')),
    item('16a', 'Study selection', 'Results', 'partial', element('complete', 'Report the number of records identified, screened and included, ideally using a flow diagram.', 'Identification · Unique records: 4,200'),
      element('missing', 'If the review is an update, report the results of the search and selection process for the current review.'),
      element('complete', 'Indicate how many records were excluded by a human and how many by automation tools.', 'Excluded at screening: 0 by people, 35 by the research session.')),
    item('19', 'Results of individual studies', 'Results', 'partial', element('missing', 'Present for each study summary statistics for each group.'), element('missing', 'Present for each study an effect estimate and its precision.'), element('missing', 'Present a tabular display of the results.'),
      element('complete', 'If results were obtained from multiple data sources, indicate the source of each result.', 'R-1 · S-1 · Survival: from W1 (primary report).')),
    item('21', 'Reporting biases', 'Results', 'complete', element('complete', 'Present assessments of risk of bias due to missing results for each synthesis assessed.', 'Survival (SYN-1): Low risk.'),
      element('complete', 'If a tool was used, present responses to questions in the tool and judgements about risk of bias.', 'Survival · ROB-ME (version 1): 1.1 Were results missing? No.')),
    item('22', 'Certainty of evidence', 'Results', 'complete', element('complete', 'Report the overall level of certainty in the body of evidence for each important outcome.', 'Survival: moderate.'),
      element('complete', 'Provide an explanation of reasons for rating down or rating up the certainty of evidence.', 'Survival, imprecision (serious, rated down 1 level): few events.'),
      element('complete', 'Communicate certainty in the evidence wherever results are reported.', 'Survival: shown in the synthesis, the evidence summary table and the abstract.')),
    item('23b', 'Limitations of the evidence', 'Discussion', 'missing', element('missing', 'Discuss any limitations of the evidence included in the review.')),
    item('23c', 'Limitations of the review methods', 'Discussion', 'partial', element('partial', 'Discuss any limitations of the review processes used.', 'Only 90 of 4200 discovered publications were assessed.')),
    ...(declared ? [
      item('24a', 'Registration', 'Registration and protocol', 'complete', element('complete', 'Provide registration information for the review.', `Registration · ${said('Registered', 'PROSPERO CRD42026000001')}`)),
      item('25', 'Support', 'Other information', 'complete', element('complete', 'Describe sources of financial or non-financial support for the review.', `Financial and other support · ${said('Stated', 'The review received no funding.')}`)),
      item('26', 'Competing interests', 'Other information', 'complete', element('complete', 'Declare any competing interests of review authors.', `Competing interests · ${said('None declared', 'none')}`)),
      item('27', 'Availability of data, code and other materials', 'Other information', 'complete', element('complete', 'Report which materials are publicly available and where they can be found.', `Data extracted from included studies · ${said('Publicly available', 'https://osf.io/abcde')}`)),
    ] : []),
    item('23d', 'Implications', 'Discussion', 'partial', element('missing', 'Discuss implications of the results for practice and policy.'), element('partial', 'Make explicit recommendations for future research.', 'Does soil volume matter as much for street trees in dry cities?')),
    item('24c', 'Amendments', 'Registration and protocol', 'complete', element('complete', 'Describe and explain any amendments to information provided at registration or in the protocol.', 'No amendments were made.')),
    item('abstract-2', 'Objectives', 'PRISMA for Abstracts', 'complete', element('complete', 'State the main review question or objective.', 'How does soil volume affect street-tree survival?')),
    item('abstract-4', 'Information sources', 'PRISMA for Abstracts', 'complete', element('complete', 'Name the information sources.', 'Sources searched: OpenAlex.'), element('complete', 'Give the last search date for each source.', 'OpenAlex: last searched 2026-12-23')),
    item('abstract-5', 'Risk of bias', 'PRISMA for Abstracts', 'missing', element('missing', 'Describe how risk of bias was assessed.')),
    item('abstract-7', 'Included studies', 'PRISMA for Abstracts', 'partial',
      studies === 'counted' ? element('complete', 'Give the number of included studies.', '11 studies from 11 included reports.') : element('missing', 'Give the number of included studies.', UNKNOWN),
      element('missing', 'Give the total number of participants.', studies === 'counted' ? 'No participant total: no included study records participants.' : 'Unknown, because the number of included studies is unknown.\n11 papers were reviewed. A paper count is not a study count.'),
      element('partial', 'Summarise relevant study characteristics.', 'Street trees in temperate cities.')),
    item('abstract-9', 'Limitations', 'PRISMA for Abstracts', 'partial', element('partial', 'Describe limitations of the included evidence.', 'Most included studies are from temperate cities.')),
    ...(declared ? [
      item('abstract-11', 'Funding', 'PRISMA for Abstracts', 'complete', element('complete', 'Identify the primary funding source for the review.', said('Stated', 'The review received no funding.'))),
      item('abstract-12', 'Registration', 'PRISMA for Abstracts', 'complete', element('complete', 'Name the register.', said('Registered', 'PROSPERO CRD42026000001')), element('complete', 'Give the registration number.', said('Registered', 'PROSPERO CRD42026000001'))),
    ] : [
      item('abstract-11', 'Funding', 'PRISMA for Abstracts', 'missing', element('missing', 'Identify the primary funding source for the review.', 'Funding was not disclosed. Record it as disclosure:support.')),
      item('abstract-12', 'Registration', 'PRISMA for Abstracts', 'missing', element('missing', 'Name the register.', 'Registration was not disclosed. Record it as disclosure:registration.'), element('missing', 'Give the registration number.', 'Registration was not disclosed. Record it as disclosure:registration.')),
    ]),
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
const LIMITED = 'Most included studies are from temperate cities, which limits how far the evidence reaches.'
const BIAS = 'The risk of bias of each study was assessed with ROBINS-I.'
const ABSTRACT = 'We asked how soil volume affects street-tree survival. Records were searched in {{prisma.sources}}. The review included {{prisma.studies}} with {{prisma.participants}}. Most included studies are from temperate cities, which limits how far the evidence reaches. Larger soil volumes go with higher survival. Funding: {{prisma.funding}}. Registration: {{prisma.registration}}.'
/** The abstract of a review whose outcome is rated: the finding stated with its certainty. */
const RATED = ABSTRACT.replace('Larger soil volumes go with higher survival.', `${BIAS} Larger soil volumes go with higher survival ({{lit.certainty1}}).`)
const judged = (text: string): Judged => ({ notes: [], none: null, entries: [{ assessment: true, standing: 'decided by A. Reviewer, checked by B. Reviewer', proposer: null, text }] })
const passageOf = (sectionId: string, text: string) => ({ sectionId, text, revisions: [], checked: 'faithful' as const })
const sectionOf = (id: string, title: string) => ({ id, title, purpose: '', claimIds: [], words: 300, figureIds: [] })

function reviewPaper(): Paper {
  const p = Paper.create(join(dir, 'p'), 'seed', { literatureReview: 'load-bearing', authors: [{ name: 'Ada Lovelace', affiliation: 'Engines Co' }], editorDir: join(dir, 'docs'),
    declarations: { funding: 'The review received no funding.', competing_interests: 'none', registration: 'PROSPERO CRD42026000001', availability: 'The data extracted from the included studies are at https://osf.io/abcde.' } })
  const s = p.state
  s.literature = {
    question: 'How does soil volume affect street-tree survival?', status: 'done', key: 'r1', searchedOn: '2026-12-23', models: { research: 'gpt-6.1-sol', audit: 'gpt-6-astra' },
    nextQuestions: ['Does soil volume matter as much for street trees in dry cities?'],
    protocol: { concepts: ['street trees'], eligibility: { core: 'Field studies of street-tree survival.', supporting: 'Reviews of urban soil.', exclusion: 'Greenhouse studies.' }, queries: ['street tree survival soil volume', 'urban tree pit size'] },
    counts: { discovered: 4200, screened: 90, retrieved: 55, reviewed: 11, core: 7, supporting: 4, cited: 0, queries: 2, findings: 2, audited: 2, minutes: 36 },
    stopping: 'The last records screened added no concept the included papers did not cover.',
    // Canary's methods appendix and record flow (GET .../prisma/methods), and its records of the studies.
    methods: { missing: [], sections: [
      { title: 'Searches', entries: [{ label: 'Q1 · openalex · Round 1', text: 'street tree survival soil volume\nRecords retrieved: 200\nFirst search: 2026-12-23T00:01:00+00:00\nLast search: 2026-12-23T00:01:00+00:00' },
        { label: 'Recorded limitation', text: 'Only 90 of 4200 discovered publications were assessed.' }] },
      { title: 'Record flow', entries: [{ label: 'Selection method', text: 'Requested: coverage-guided selection' }] },
    ] },
    flow: { template: '', update: null, final: true, differences: [], table: [
      { stage: 'Identification', label: 'Unique records', value: '4,200', side: false }, { stage: 'Screening', label: 'Records screened', value: '90', side: false },
      { stage: 'Screening', label: 'Excluded at screening', value: '35 (35 by the research session)', side: true }, { stage: 'Included', label: 'Reports included', value: '11', side: false },
    ] },
    records: {
      readAt: '2026-12-24T00:00:00Z', unavailable: [], lookAgain: [], separate: { bias: null, certainty: null },
      numbers: { 'lit.certainty1': 'Certainty of the evidence for survival (GRADE): moderate' },
      studies: [{ id: 'S-1', citation: 'Alvarez (2019), Soil volume and street-tree survival.', design: 'Cohort', setting: 'Paris', population: 'Street trees', size: null, followUp: '5 years', funding: null, reports: [], reading: null, bias: judged('ROBINS-I 2, whole study. Overall: Moderate.') }],
      results: [{ id: 'R-1', study: 'S-1', outcome: 'Survival', result: 'survived 82% versus 64%', timePoint: '5 years', measure: 'risk ratio', availability: 'reported', numbered: false, sources: [{ work: 'W1', kind: 'primary report' }], taken: false, note: null }],
      syntheses: [{ id: 'SYN-1', outcome: 'Survival', comparison: 'Large versus small tree pits', studies: ['S-1'], grouping: 'One outcome, one comparison.', method: 'narrative: vote counting', measure: 'Risk ratio', timePoints: '5 years',
        details: ['Direction: Larger pits favoured.'], changed: [], findings: [], missing: judged('ROB-ME 1: Low risk.'), certainty: judged('GRADE: Moderate.'), statement: 'Certainty of the evidence for survival (GRADE): moderate' }],
    },
  }
  s.frame = { title: 'Soil Volume and Street-Tree Survival', abstract: ABSTRACT, keywords: ['street trees'], limitations: '', opens: '' }
  keepQuotes(p, [{ item: 'abstract-9', quote: 'Most included studies are from temperate cities' }])
  s.outline = { sections: [sectionOf('S1', 'Introduction'), sectionOf('S2', 'Discussion'), { ...sectionOf('S3', 'Limitations'), role: 'limitations' }], style: '', glossary: [] }
  // Long enough that the Limitations section is printed past the first page.
  s.passages = { S1: passageOf('S1', Array(32).fill('Street trees in paved cities die young, and the soil their roots can reach is one reason the literature gives for it.').join(' ').replace(/(([^.]*\.){4})/g, '$1\n\n')), S2: passageOf('S2', 'Soil volume matters for survival ({{lit.certainty1}}).'), S3: passageOf('S3', LIMITS) }
  return p
}

const entry = (p: Paper, id: string) => p.state.literature!.prisma!.entries!.find((e) => e.id === id)!
const RANK = { missing: 0, partial: 1, complete: 2, inapplicable: -1 }
/** The text printed on each page of paper.pdf. */
const pages = (p: Paper) => execFileSync('pdftotext', ['-layout', p.path('out', 'paper.pdf'), '-']).toString().split('\f')
const pageOf = (place: string) => Number(place.match(/, p\. (\d+)(?: \(in part\))?$/)![1])

describe('the PRISMA 2020 checklist a review paper ships', () => {
  let p: Paper
  beforeAll(async () => {
    stubCanary()
    served = checklist('counted', true)
    p = reviewPaper()
    p.state.frame!.abstract = RATED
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

  it('places what the methods and studies appendices state, and an entry printed only in part as partial', () => {
    // Canary answers 6:1 from its searches, which the methods appendix prints, and 23c:1 from the limitations of the
    // selection the run recorded, which it prints with them as well as in the Limitations section.
    expect(entry(p, '6').elements[0].places).toEqual([expect.stringMatching(/^Appendix A, p\. \d+$/)])
    expect(entry(p, '23c').elements[0].places).toEqual([expect.stringMatching(/^Limitations, p\. \d+$/), expect.stringMatching(/^Appendix A, p\. \d+$/)])
    // Who excluded the records is in the record flow's figure and count table.
    expect(entry(p, '16a').elements[2]).toMatchObject({ status: 'complete', places: [expect.stringMatching(/^Appendix A, p\. \d+$/)] })
    // The missing-results tool's answers to its questions are not printed: at most partial, and its place says so.
    expect(entry(p, '21').elements[0]).toMatchObject({ status: 'complete', places: [expect.stringMatching(/^Appendix B, p\. \d+$/)] })
    expect(entry(p, '21').elements[1]).toMatchObject({ canary: 'complete', status: 'partial', places: [expect.stringMatching(/^Appendix B, p\. \d+ \(in part\)$/)] })
    expect(entry(p, '21')).toMatchObject({ canary: 'complete', status: 'partial' })
    // The certainty is communicated wherever results are reported: the abstract, the section that states the finding
    // and the evidence summary.
    // Each result's source report is in the results table, and the questions the review leaves open in its appendix.
    expect(entry(p, '19').elements[3]).toMatchObject({ status: 'complete', places: [expect.stringMatching(/^Appendix B, p\. \d+$/)] })
    expect(entry(p, '23d').elements[1]).toMatchObject({ status: 'partial', places: [expect.stringMatching(/^Appendix A, p\. \d+$/)] })
    expect(entry(p, '22').elements[2].places).toEqual(['Abstract, p. 1', expect.stringMatching(/^Section 2 Discussion, p\. \d+$/), expect.stringMatching(/^Appendix B, p\. \d+$/)])
  })

  it('places each declaration the paper prints, and fills the abstract\'s funding and registration from those recorded with Canary', () => {
    expect(entry(p, '24a').elements[0].places).toEqual([expect.stringMatching(/^Registration and protocol, p\. \d+$/)])
    expect(entry(p, '25').elements[0].places).toEqual([expect.stringMatching(/^Funding, p\. \d+$/)])
    expect(entry(p, '26').elements[0].places).toEqual([expect.stringMatching(/^Competing interests, p\. \d+$/)])
    expect(entry(p, '27').elements[0].places).toEqual([expect.stringMatching(/^Data and code availability, p\. \d+$/)])
    expect(entry(p, 'abstract-12')).toMatchObject({ canary: 'complete', status: 'complete' })
    expect(fillPlaceholders('Funding: {{prisma.funding}}. Registration: {{prisma.registration}}.', productionRecord(p)).text).toBe('Funding: The review received no funding. Registration: PROSPERO CRD42026000001.')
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
    expect(shipped).toContain(`| Discussion | 23c | Limitations of the review methods | partial | ${entry(p, '23c').elements[0].places.join(' and ')} |`)
    expect(shipped).toContain('| Registration and protocol | 24c | Amendments | missing (Canary: complete) | not found in the paper (Canary: complete) |')
    expect(execFileSync('unzip', ['-Z1', p.path('out', 'submission.zip')]).toString().split('\n')).toContain('prisma-checklist.md')
    expect(readFileSync(p.path('out', 'signoff.md'), 'utf8')).toContain('- 24c Amendments: missing (Canary: complete; not found in the paper)')
  })

  it('turns an entry back to missing once the passage behind it is no longer printed', async () => {
    p.state.passages.S3.text = ''
    const searches = p.state.literature!.methods!.sections[0]
    searches.entries = searches.entries.filter((e) => e.label !== 'Recorded limitation')
    p.state.frame!.abstract = ABSTRACT.replace(`${LIMITED} `, '')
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
    expect(fillPlaceholders(ABSTRACT, productionRecord(p)).text).toBe('We asked how soil volume affects street-tree survival. Records were searched in OpenAlex (last searched 2026-12-23). The review included 11 studies from 11 included reports with an unknown number of participants. Most included studies are from temperate cities, which limits how far the evidence reaches. Larger soil volumes go with higher survival. Funding: The review received no funding. Registration: PROSPERO CRD42026000001.')
    // What the authors declared reads as they declared it while Canary holds no record of it, as the paper prints it;
    // only what is declared nowhere is not disclosed.
    p.config.declarations = {}
    await refreshChecklist(p)
    expect(fillPlaceholders('Funding: {{prisma.funding}}. Registration: {{prisma.registration}}.', productionRecord(p)).text).toBe('Funding: not disclosed. Registration: not disclosed.')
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

  it('has each finding carry its certainty as the review\'s rating, not a hedge, and names the review as Canary\'s draft title does', async () => {
    served = checklist('counted')
    const p = reviewPaper()
    await refreshChecklist(p)
    const rule = reviewAbstract(p)!.rule
    expect(rule).toContain('each finding of a synthesis with the certainty of its evidence written exactly as that synthesis\'s {{lit.certaintyN}} placeholder')
    expect(rule).toContain('here, and only here, the rules above that the text carries no hedges, limitations or caveats and that its limits are printed only in the Limitations section give way')
    expect(rule).toContain('not a hedge or a caveat on the paper\'s claims: no rule against hedges or caveats removes it')
    expect(rule).toContain('It calls the work a literature review (targeted), never a systematic review, and names no model or tool.')
    expect(reviewAbstract(p)!.title).toBe('')
    const title = 'Soil volume and street-tree survival: a systematic review'
    expect(titleAnswers(p, title)).toEqual(['1:2'])
    p.state.literature!.title = { text: title, systematic: true, unfinished: [] }
    expect(reviewAbstract(p)!.rule).toContain('It calls the work a systematic review, and names no model or tool.')
    expect(reviewAbstract(p)!.title).toContain('the title names it one, as PRISMA 2020 item 1 asks')
    expect(titleAnswers(p, title)).toEqual(['1:2', '1:1', 'abstract-1'])
    expect(titleAnswers(p, 'Soil volume and street-tree survival')).toEqual(['1:2'])

    // The final frame is shown each certainty as its placeholder, as the first frame is through the brief.
    const s = p.state
    s.round = p.config.rounds
    p.config.off = ['reconcile']
    p.settle('named:works', 'done')
    for (const step of STORY_STEPS) p.settle(step.key, 'done')
    const asked: string[] = []
    p.ask = (async (options: { prompt: string }) => { asked.push(options.prompt); return { title, abstract: RATED, keywords: ['street trees'], items: [] } }) as Paper['ask']
    const [final] = finalFrame(p)
    await final.run()
    expect(asked[0]).toContain('At most 15 words. This paper is a systematic review')
    expect(asked[0]).toContain('Certainty of the evidence, written only as {{lit.certainty1}}, which reads: "Certainty of the evidence for survival (GRADE): moderate".')
  })

  it('keeps, through the story\'s reading, the abstract\'s limitations of the evidence, how bias was assessed and each finding\'s certainty', async () => {
    served = checklist('counted')
    const p = reviewPaper()
    await refreshChecklist(p)
    p.state.frame!.abstract = RATED
    keepQuotes(p, [{ item: 'abstract-9', quote: LIMITED }, { item: 'abstract-5', quote: BIAS }])
    p.state.round = p.config.rounds
    p.settle('named:works', 'done')
    p.settle('frame:final', 'done')
    p.settle(`typeset:${contentHash(p)}`, 'done')
    const prompts: string[] = []
    p.ask = (async (options: { seat: string; target: string; prompt: string }) => {
      prompts.push(options.prompt)
      if (options.target.startsWith('read-')) return { problems: [{ where: '[abstract]', quote: LIMITED, problem: 'A caveat outside the Limitations section.', fix: 'Leave it to the Limitations section.' }] }
      if (options.seat === 'checker' || options.seat === 'challenger') return { parts: [{ id: 'abstract', verdict: 'kept', what: '' }] }
      // The author cuts the limitation, how bias was assessed and the certainty, each said again elsewhere in the paper.
      return { edits: [{ in: 'abstract', old: ` ${LIMITED}`, new: '' }, { in: 'abstract', old: `${BIAS} `, new: '' }, { in: 'abstract', old: ' ({{lit.certainty1}})', new: '' }] }
    }) as Paper['ask']
    const [read] = storyRead.ready(p)
    await read.run()
    expect(prompts[0]).toContain('its sentences on the limitations of the evidence and on how the risk of bias was assessed, and the certainty of the evidence stated beside each finding, are required there, are not caveats outside the Limitations section')
    expect(p.state.frame!.abstract).toBe(RATED)
  })

  it('keeps the abstract\'s certainty through a referee finding\'s answer that would cut it, with a note', async () => {
    served = checklist('counted')
    const p = reviewPaper()
    await refreshChecklist(p)
    p.state.frame!.abstract = RATED
    p.state.findings = [{ id: 'F1', round: 1, seat: 'methods', family: 'gpt', model: 'gpt-6.2-sol', severity: 'material', sectionId: 'S2', quote: 'higher survival', question: 'Is it supported?', alternatives: '', evidence: '', decision: 'narrow it', edit: null, status: 'open', assignee: 'agents', origin: 'agent', dispositions: [] }]
    p.ask = (async () => ({ answers: [{ finding_id: 'F1', kind: 'fixed', reply: 'Cut the rating.', edits: [{ old: 'go with higher survival ({{lit.certainty1}}).', new: 'go with higher survival.' }], evidence_claim: null }] })) as Paper['ask']
    const [answer] = respond.ready(p)
    await answer.run()
    expect(p.state.frame!.abstract).toBe(RATED)
    expect(p.state.notes.map((n) => n.text).join(' ')).toContain('An edit to the abstract was not applied (answer to F1): it removes {{lit.certainty1}}')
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
