// A paper that is the literature review ships Canary's PRISMA 2020 checklist completed with where paper.pdf states
// each entry, read back from the typeset paper, never above Canary's status; and its abstract is written to PRISMA
// 2020 for Abstracts, every figure a placeholder filled from Canary's answers, each finding with its certainty, which
// the story step leaves in place. The paper is the recorded review's (tests/fixtures/canary-review) wherever the
// recording holds what a test needs.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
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
import { reviewedPaper } from '../fixtures/canary-review/paper.js'
import { type Replay, recorded, recording, replayCanary } from '../fixtures/canary-review/replay.js'

// Canary's checklist for run r1, shaped as Canary 0.36.5's route answers (canary/prisma.py, prisma_abstract.py): a few of its 54 entries,
// for what the recorded review lacks: judgements of bias from missing results and of certainty, competing interests
// recorded with Canary, and the abstract's other cases.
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
/** Nothing of the host's Canary is touched: the test's own home and interpreter. */
function stubHome() {
  dir = mkdtempSync(join(tmpdir(), 'galley-prisma-'))
  vi.stubEnv('HOME', dir)
  vi.stubEnv('GALLEY_CANARY_PYTHON', join(dir, 'no-python'))
}
/** The test's own home, interpreter and port, and a stub for Canary's service. */
function stubCanary() {
  stubHome()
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
  s.passages = { S1: passageOf('S1', 'Street trees in paved cities die young, and the soil their roots can reach is one reason the literature gives for it.'), S2: passageOf('S2', 'Soil volume matters for survival ({{lit.certainty1}}).'), S3: passageOf('S3', LIMITS) }
  return p
}

const OPEN_TEXTS = 'The review read only open-access full texts, so trials without an open copy are not included.'
const FEW_TRIALS = 'The evidence is limited by the few trials whose full texts could be read.'
/** The recorded review's abstract, written to PRISMA 2020 for Abstracts: each figure its placeholder, and the words quoted for each item it states in words. */
const RECORDED_ABSTRACT = `We asked how much intravenous tranexamic acid reduces total blood loss in primary total knee arthroplasty. We included randomized controlled trials of primary total knee arthroplasty that compared intravenous tranexamic acid with placebo. Records were searched in {{prisma.sources}}. Each trial's estimate was summarised without meta-analysis. The review included {{prisma.studies}} with {{prisma.participants}}, all of primary unilateral knee arthroplasty for osteoarthritis. For total blood loss ({{prisma.outcome.1}}), every trial favoured tranexamic acid over placebo. ${FEW_TRIALS} Funding: {{prisma.funding}}. Registration: {{prisma.registration}}.`
const QUOTED = [
  { item: 'abstract-2', quote: 'how much intravenous tranexamic acid reduces total blood loss' },
  { item: 'abstract-3', quote: 'randomized controlled trials of primary total knee arthroplasty that compared intravenous tranexamic acid with placebo' },
  { item: 'abstract-6', quote: 'summarised without meta-analysis' },
  { item: 'abstract-7:3', quote: 'primary unilateral knee arthroplasty for osteoarthritis' },
  { item: 'abstract-8:1', quote: 'For total blood loss' },
  { item: 'abstract-8:4', quote: 'every trial favoured tranexamic acid over placebo' },
  { item: 'abstract-9', quote: FEW_TRIALS },
]

/** The recorded review's paper as its authors would write it, with the declarations they recorded with Canary and their competing interests, which they did not. */
async function recordedPaper(): Promise<Paper> {
  const p = await reviewedPaper(join(dir, 'p'), { authors: [{ name: 'Fixture Author', affiliation: 'Fixture Hospital' }], editorDir: join(dir, 'docs'),
    declarations: { funding: 'The review received no specific funding.', registration: 'The review was not registered.', competing_interests: 'none', availability: 'The extracted data are available from the authors on request.' } })
  const s = p.state
  s.frame = { title: 'Intravenous Tranexamic Acid and Total Blood Loss in Primary Total Knee Arthroplasty', abstract: RECORDED_ABSTRACT, keywords: ['tranexamic acid'], limitations: '', opens: '' }
  keepQuotes(p, QUOTED)
  s.outline = { sections: [sectionOf('S1', 'Introduction'), sectionOf('S2', 'Discussion'), { ...sectionOf('S3', 'Limitations'), role: 'limitations' }], style: '', glossary: [] }
  s.passages = { S1: passageOf('S1', 'Tranexamic acid is given to reduce bleeding in knee arthroplasty.'), S2: passageOf('S2', 'The trials agree that tranexamic acid reduces total blood loss.'), S3: passageOf('S3', OPEN_TEXTS) }
  return p
}

const entry = (p: Paper, id: string) => p.state.literature!.prisma!.entries!.find((e) => e.id === id)!
const RANK = { missing: 0, partial: 1, complete: 2, inapplicable: -1 }
/** The text printed on each page of paper.pdf. */
const pages = (p: Paper) => execFileSync('pdftotext', ['-layout', p.path('out', 'paper.pdf'), '-']).toString().split('\f')
/** A page's text as one run of words, the soft hyphens Typst breaks words at taken out. */
const plain = (text: string) => text.replace(/\u00ad\s*/g, '').replace(/\s+/g, ' ')
const pageOf = (place: string) => Number(place.match(/, p\. (\d+)(?: \(in part\))?$/)![1])

describe('the PRISMA 2020 checklist the recorded review ships', () => {
  let p: Paper
  let made: string[]
  let replay: Replay
  beforeAll(async () => {
    stubHome()
    replay = await replayCanary()
    p = await recordedPaper()
    made = await typeset(p)
  // pandoc and Typst take longer than a unit test's usual limit on a busy machine.
  }, 120_000)
  afterAll(async () => {
    await replay?.close()
    unstub()
  })

  it('is typeset with the checklist it ships, every entry Canary answers on a page and in a section of paper.pdf, and Canary\'s numbers (#95)', () => {
    expect(made).toContain('prisma-checklist.md')
    expect(existsSync(p.path('out', 'prisma-checklist.md'))).toBe(true)
    expect(execFileSync('unzip', ['-Z1', p.path('out', 'submission.zip')]).toString().split('\n')).toEqual(expect.arrayContaining(['prisma-checklist.md', 'figures/review-flow.png']))
    // Each place is a page paper.pdf has, in a section whose heading it prints on that page or before it.
    const printed = pages(p).filter((page) => page.trim())
    const lines = printed.map((page) => page.split('\n').map((line) => line.trim()))
    const unplaced: string[] = []
    for (const e of p.state.literature!.prisma!.entries!) {
      e.elements.forEach((el, i) => {
        if (el.canary !== 'complete' && el.canary !== 'partial') return
        if (!el.places.length) unplaced.push(`${e.id}:${i + 1}`)
        for (const place of el.places) {
          const [, section, page] = place.match(/^(.+), p\. (\d+)(?: \(in part\))?$/)!
          // A numbered section's heading is its number and title.
          const heading = section.replace(/^Section /, '')
          expect(Number(page), place).toBeLessThanOrEqual(printed.length)
          expect(lines.slice(0, Number(page)).flat().some((line) => line.startsWith(heading)), `${e.id}:${i + 1} at ${place}`).toBe(true)
        }
      })
    }
    expect(unplaced).toEqual([])
    // The authors' word to Canary that the Discussion interprets the results is placed at the Discussion, and Canary's
    // answer from its protocol history where the paper states the protocol was not amended.
    expect(entry(p, '23a').elements[0].places).toEqual([expect.stringMatching(/^Section 2 Discussion, p\. \d+$/)])
    expect(entry(p, '24c').elements[0].places).toEqual([expect.stringMatching(/, p\. \d+$/)])
    // Each result's source report and the questions the review leaves open are placed where the run answers them.
    expect(entry(p, '19').elements[3].places).toEqual([expect.stringMatching(/^Appendix B, p\. \d+$/)])
    expect(entry(p, '23d').elements[1].places).toEqual([expect.stringMatching(/^Appendix A, p\. \d+$/)])
    // The abstract gives Canary's figures, and the flow figure and the appendix's count table each row of its record flow.
    const abstract = plain(printed[0])
    for (const figure of ['Records were searched in OpenAlex (last searched 2026-12-24).', 'The review included 8 studies from 8 included reports', 'For total blood loss (3 studies, participant total unknown)']) expect(abstract).toContain(figure)
    const drawn = readFileSync(p.path('build', 'figures', 'review-flow.typ'), 'utf8')
    const table = plain(entry(p, '16a').elements[0].places.map((place) => printed[pageOf(place) - 1]).join('\n'))
    for (const r of recorded('/api/runs/{key}/prisma/methods').flow.table) {
      expect(drawn).toContain(`${r.label}: *${r.value}*`)
      expect(table).toContain(`${r.label} ${r.value}`)
    }
  })

  it('gives an answered entry the section and page of paper.pdf that state it', () => {
    const printed = pages(p).map(plain)
    const [limits, selection] = entry(p, '23c').elements[0].places
    expect(limits).toMatch(/^Limitations, p\. \d+$/)
    expect(printed[pageOf(limits) - 1]).toContain(OPEN_TEXTS)
    expect(printed[pageOf(selection) - 1]).toContain('Recorded limitation.')
    const [question] = entry(p, '4').elements[0].places
    expect(question).toMatch(/^Appendix A, p\. \d+$/)
    expect(printed[pageOf(question) - 1]).toContain(`Question. ${recording().question}`)
    const [sources] = entry(p, '19').elements[3].places
    expect(pageOf(sources)).toBeGreaterThan(1)
    expect(printed[pageOf(sources) - 1]).toContain('Results of the included studies.')
    expect(printed[pageOf(entry(p, '23d').elements[1].places[0]) - 1]).toContain('Questions the review leaves open.')
    expect(entry(p, 'abstract-9').elements[0].places).toEqual(['Abstract, p. 1'])
  })

  it('places what the methods and studies appendices state, and an element Canary answers in part where it is printed in part', () => {
    // Canary answers 6:1 from its searches, which the methods appendix prints, and 23c:1 from the limitations of the
    // selection the run recorded, which it prints with them as well as in the Limitations section.
    expect(entry(p, '6').elements[0].places).toEqual([expect.stringMatching(/^Appendix A, p\. \d+$/)])
    expect(entry(p, '6').elements[1]).toMatchObject({ canary: 'partial', status: 'partial', places: [expect.stringMatching(/^Appendix A, p\. \d+ \(in part\)$/)] })
    expect(entry(p, '23c').elements[0].places).toEqual([expect.stringMatching(/^Limitations, p\. \d+$/), expect.stringMatching(/^Appendix A, p\. \d+$/)])
    // Who excluded the records is in the record flow's figure and count table, and with the full-text outcomes.
    expect(entry(p, '16a').elements[2]).toMatchObject({ status: 'complete', places: expect.arrayContaining([expect.stringMatching(/^Appendix A, p\. \d+$/)]) })
    // The included publications are listed with the methods, and the studies they report in the studies appendix.
    expect(entry(p, '17').elements[0].places).toEqual([expect.stringMatching(/^Appendix A, p\. \d+$/), expect.stringMatching(/^Appendix B, p\. \d+$/)])
  })

  it('places each declaration the paper prints, and fills the abstract\'s funding and registration from those recorded with Canary', () => {
    // The registration is stated with the protocol in the methods appendix and among the declarations.
    expect(entry(p, '24a').elements[0].places).toEqual([expect.stringMatching(/^Appendix A, p\. \d+$/), expect.stringMatching(/^Registration and protocol, p\. \d+$/)])
    expect(entry(p, '25').elements[0].places).toEqual([expect.stringMatching(/^Funding, p\. \d+$/)])
    expect(entry(p, '27').elements[0].places).toEqual([expect.stringMatching(/^Data and code availability, p\. \d+$/)])
    expect(entry(p, 'abstract-12')).toMatchObject({ canary: 'complete', status: 'complete' })
    expect(fillPlaceholders('Funding: {{prisma.funding}}. Registration: {{prisma.registration}}.', productionRecord(p)).text).toBe('Funding: None declared. The review received no specific funding. Registration: Not registered. The review was not registered.')
  })

  it('never raises a status above Canary\'s', () => {
    // The Limitations section answers 23b, which Canary has not answered: it stays missing.
    expect(entry(p, '23b')).toMatchObject({ canary: 'missing', status: 'missing' })
    expect(entry(p, '4')).toMatchObject({ canary: 'partial', status: 'partial' })
    // Canary answers 24c from its protocol history, which the paper states: complete, and never above Canary's.
    expect(entry(p, '24c')).toMatchObject({ canary: 'complete', status: 'complete' })
    for (const e of p.state.literature!.prisma!.entries! as PrismaEntry[]) {
      expect(RANK[e.status], e.id).toBeLessThanOrEqual(RANK[e.canary])
      e.elements.forEach((el) => expect(RANK[el.status], e.id).toBeLessThanOrEqual(RANK[el.canary]))
    }
  })

  it('ships the completed checklist with where each entry is, and its open entries on the sign-off sheet', () => {
    const shipped = readFileSync(p.path('out', 'prisma-checklist.md'), 'utf8')
    expect(shipped).toContain(`| Discussion | 23c | Limitations of the review methods | partial | ${entry(p, '23c').elements[0].places.join(' and ')} |`)
    expect(shipped).toContain(`| Registration and protocol | 24c | Amendments | complete | ${entry(p, '24c').elements[0].places.join(' and ')} |`)
    // An entry still partial is on the sign-off sheet, one complete is not.
    const signoff = readFileSync(p.path('out', 'signoff.md'), 'utf8')
    expect(signoff).toContain('- 23c Limitations of the review methods: partial')
    expect(signoff).not.toContain('- 24c Amendments:')
  })

  it('turns an entry back to missing once the passage behind it is no longer printed', async () => {
    p.state.passages.S3.text = ''
    const searches = p.state.literature!.methods!.sections.find((s) => s.title === 'Searches')!
    searches.entries = searches.entries.filter((e) => e.label !== 'Recorded limitation')
    p.state.frame!.abstract = RECORDED_ABSTRACT.replace(` ${FEW_TRIALS}`, '')
    await typeset(p)
    expect(entry(p, '23c')).toMatchObject({ canary: 'partial', status: 'missing' })
    expect(entry(p, '23c').elements[0].places).toEqual([])
    expect(entry(p, 'abstract-9')).toMatchObject({ canary: 'partial', status: 'missing' })
  }, 60_000)
})

describe('the PRISMA 2020 checklist of a review whose judgements and competing interests Canary holds', () => {
  // The recorded review holds no judgement of bias from missing results or of certainty, and its authors recorded no
  // competing interests with Canary: these are Canary's answers stubbed.
  let p: Paper
  beforeAll(async () => {
    stubCanary()
    served = checklist('counted', true)
    p = reviewPaper()
    p.state.frame!.abstract = RATED
    await typeset(p)
  }, 120_000)
  afterAll(unstub)

  it('places a judgement printed only in part as partial, each certainty where results are reported, and the competing interests', () => {
    // The missing-results tool's answers to its questions are not printed: at most partial, and its place says so.
    expect(entry(p, '21').elements[0]).toMatchObject({ status: 'complete', places: [expect.stringMatching(/^Appendix B, p\. \d+$/)] })
    expect(entry(p, '21').elements[1]).toMatchObject({ canary: 'complete', status: 'partial', places: [expect.stringMatching(/^Appendix B, p\. \d+ \(in part\)$/)] })
    expect(entry(p, '21')).toMatchObject({ canary: 'complete', status: 'partial' })
    // The certainty is communicated wherever results are reported: the abstract, the section that states the finding
    // and the evidence summary.
    expect(entry(p, '22').elements[2].places).toEqual(['Abstract, p. 1', expect.stringMatching(/^Section 2 Discussion, p\. \d+$/), expect.stringMatching(/^Appendix B, p\. \d+$/)])
    expect(entry(p, '26').elements[0].places).toEqual([expect.stringMatching(/^Competing interests, p\. \d+$/)])
  })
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
