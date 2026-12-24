// A paper that is the literature review prints what Canary recorded of its studies and syntheses (PRISMA 2020 items
// 17 to 22), in Canary's words: every number a placeholder, a synthesis whose inputs changed flagged, a proposal never
// printed as the review's assessment, and the claims' uncertainty grades never printed as certainty.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { describeClaim, ledgerAppendix } from '../../src/engine/behaviors/common.js'
import { Paper } from '../../src/engine/paper.js'
import { fillPlaceholders, productionRecord } from '../../src/engine/record.js'
import { signoff } from '../../src/engine/render.js'
import { readStudies, studiesAppendix, studiesBlock } from '../../src/engine/studies.js'

const dirs: string[] = []
afterEach(() => { vi.unstubAllGlobals(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

// Stubs of Canary's answers, shaped as its routes give them in Canary 0.36.5 (dashboard.py, study_table.py, assessments.py,
// missing_results.py, certainty.py).
const value = (text: string) => ({ value: text, paragraph_ids: [] })
const STUDIES = {
  key: 'k', summary: null, editions: [], issues: [],
  protocol_outcomes: [{ id: 'o1', name: 'Total blood loss', unit: 'mL', time_point: null, effect_measure: null }],
  studies: [
    {
      id: 'S-1', citation: 'Alvarez (2019), Tranexamic acid in knee arthroplasty.', subject: 'participants', subject_count: null, planned_variables: [], shared_with: [], document_versions: [],
      reports: [{ reference_id: 'W1', kind: 'primary', status: 'confirmed', basis: 'Title and authors match.', passage_ids: [] }],
      characteristics: { design: value('Randomized controlled trial'), setting: value('Two hospitals in Spain'), population: value('Adults having a primary total knee arthroplasty'), sample_size: value('120'), follow_up: value('6 weeks'), funding: null },
      groups: [{ id: 'G1', description: value('Tranexamic acid'), sample_size: value('60') }, { id: 'G2', description: value('Placebo'), sample_size: value('60') }],
    },
    {
      id: 'S-2', citation: 'Brook (2021), Topical tranexamic acid.', subject: 'participants', subject_count: null, planned_variables: [], shared_with: [], document_versions: [], groups: [],
      reports: [{ reference_id: 'W2', kind: 'primary', status: 'confirmed', basis: 'Registry entry matches.', passage_ids: [] }],
      characteristics: { design: value('Randomized controlled trial'), setting: null, population: null, sample_size: null, follow_up: null, funding: null },
    },
  ],
  results: [{
    id: 'R-1', reference_ids: ['W1'], result_type: 'quantitative', study_id: 'S-1', source_ids: ['W1'], document_versions: [],
    fields: { units: value('mL') }, outcome: { id: 'o1', protocol_version: 'v1', name: 'Total blood loss' },
    outcome_result: {
      availability: { status: 'reported', basis: 'Table 2 gives it.', passage_ids: [], paragraph_ids: [] },
      protocol_agreement: { time_point: 'matches', effect_measure: 'matches', explanation: '' },
      qualitative: null, time_point: value('48 hours after surgery'), effect_measure: value('mean difference'),
      outcome_kind: 'continuous', groups: [{ group_id: 'G1', role: 'intervention', value: value('640'), standard_deviation: value('210'), denominator: value('58') }, { group_id: 'G2', role: 'comparator', value: value('910'), standard_deviation: value('250'), denominator: value('57') }],
      estimate: { ...value('-270'), origin: 'calculated', calculation: { formula: 'mean of G1 minus mean of G2', inputs: [] }, calculation_check: { status: 'reproduced', computed: -270, reason: null } },
      precision: { kind: 'confidence_interval', level: value('95'), low: value('-350'), high: value('-190'), number: null, text: null }, larger_value_favours: null,
    },
  }],
}
const SYNTHESES = {
  key: 'k',
  syntheses: [{
    id: 'SYN-BL', outcome: 'Total blood loss', comparison: 'Tranexamic acid against placebo', study_result_ids: ['R-1'], study_ids: ['S-1', 'S-2'], claim_ids: ['C01'],
    grouping: { decision: 'combined', reason: 'Both trials measured total blood loss at 48 hours in comparable adults.', kept_apart_from: [] },
    time_points: '48 hours', effect_measure: 'mean difference in mL', missing_values: 'None imputed.',
    method: { kind: 'statistical', description: 'Inverse-variance meta-analysis' }, explanation: null, swim: null, display: 'Forest plot',
    statistics: { rationale: 'Two comparable trials.', software: 'R metafor', software_version: '4.6', code: '', inputs: [], direction: 'Less blood loss with tranexamic acid.', investigations: [],
      analyses: [{ model: 'inverse_variance_fixed', primary: true, estimate: -265.2, lower: -320.1, upper: -210.3, q: 0.4, i2: 0, tau2: null }] },
  }],
  issues: [{ kind: 'synthesis_uses_changed_value', synthesis_id: 'SYN-BL', study_result_id: 'R-1', edition: 2, fields: ['denominator'], section: 'syntheses' }],
}
const software = { kind: 'software', name: 'Canary', model_version: 'gpt-6.1-sol', prompt_reference: 'rob2-v1' }
const PROPOSAL = {
  entry_id: 'e1', subject_id: 'bias:S-1', recorded_at: '2026-12-21T10:00:00Z', replaces: null, status: 'proposed', standing: 'proposed, not checked', second_person_check: false,
  counts_as_review_assessment: false, proposed_by: software, proposer: 'software Canary (gpt-6.1-sol, prompt rob2-v1)', decided_by: null, checked_by: null, reason: 'Drafted from the methods.', decision_evidence: [],
  method: { name: 'RoB 2', version: '2019', reference: 'Sterne 2019' }, level: 'result', study_id: 'S-1', result: { study_result_id: 'R-1', outcome: 'Total blood loss', description: '' }, outcomes: ['Total blood loss'], effect: 'assignment',
  domains: [{ id: 'D1', name: 'Randomization process', judgement: { text: 'Low risk', value: 'low' }, reasons: [{ source: 'report', text: 'Computer-generated allocation', location: 'W1-p0004' }], reason_given: true, reason_text: null, questions: [], evidence: [],
    algorithm: { judgement: { text: 'Some concerns', value: 'some concerns' }, differs: true } }],
  overall: { judgement: { text: 'Low risk', value: 'low' }, rule: { name: 'RoB 2 overall', version: '2019' }, reasons: [], reason_given: false, reason_text: 'No reason given by the assessor', algorithm: null },
  method_changes: [], evidence: [], resolution: null, basis: {},
}
const view = (subject: string, current: object[], proposals: object[]) => ({ subject_id: subject, current, proposals, earlier: [], disputed: false, dispute: null, resolutions: [], look_again: [], binding: [], dependents_to_recheck: [], changed: false })
const ASSESSMENTS = {
  key: 'k', last_entry: 'e1', unattached: [], unreadable: [], flags: [], counts: {},
  separate_from: 'The auditor\'s uncertainty grade for each claim is a separate judgement, kept in the claim and never read from or written to these assessments.',
  studies: [
    { study_id: 'S-1', citation: '', reports: [{ reference_id: 'W1', held: true, read_by: 'Canary', retained: 'full_text' }], status_replaces: [], canary_reading: 'available', canary_reading_note: null, assessments: [view('bias:S-1', [], [PROPOSAL])], assessed: false },
    { study_id: 'S-2', citation: '', status_replaces: [], canary_reading: 'unavailable', assessments: [], assessed: false,
      reports: [{ reference_id: 'W2', held: false, status: 'No text held by Canary', reason: 'The only copy is behind the publisher\'s paywall', looked: [], attempted_at: '2026-12-20', read_by: 'M. Reviewer' }],
      canary_reading_note: 'Canary holds no text of this study, so its own extraction and passages are unavailable for it.' },
  ],
}
const RATING = {
  ...PROPOSAL, entry_id: 'e2', subject_id: 'certainty:SYN-BL', status: 'accepted', counts_as_review_assessment: true, proposer: 'software Canary (gpt-6.1-sol, prompt grade-v1)',
  standing: 'decided by M. Reviewer, review author (self-declared) after a proposal by software Canary (gpt-6.1-sol, prompt grade-v1), not checked by a second person',
  synthesis_id: 'SYN-BL', outcome: 'Total blood loss', method: { name: 'GRADE', version: '2013' }, study_ids: ['S-1', 'S-2'],
  starting_level: { level: { text: 'High', value: 'high' }, reasons: [], reason_given: false, reason_text: 'No reason given by the review authors' },
  domains: [{ id: 'imprecision', name: 'Imprecision', judgement: { text: 'Serious', value: 'serious' }, direction: 'down', steps: 1, reasons: [{ source: 'review authors', text: 'Fewer than 400 participants', location: 'Table 2' }], reason_given: true, reason_text: null }],
  rating: { level: { text: 'Moderate', value: 'moderate' }, rule: { name: 'GRADE', version: '2013' }, reasons: [], reason_given: false, reason_text: 'No reason given by the review authors', algorithm: null },
  levels: [], phrases: [], summary: null,
}
const certainty = (current: object[], proposals: object[]) => ({
  key: 'k', last_entry: 'e2', unattached: [], unreadable: [], flags: [], counts: {}, discussion: {},
  separate_from: 'The auditor\'s uncertainty grade for each claim is a separate judgement about one claim. Certainty here is the assessors\' rating of the body of evidence for an outcome; no rating is derived from claim grades or from the number of papers.',
  syntheses: [{ synthesis_id: 'SYN-BL', outcome: 'Total blood loss', study_ids: ['S-1', 'S-2'], rated: current.length > 0, claim_ids: ['C01'], summary_paragraphs: [],
    certainty: current.length || proposals.length ? { ...view('certainty:SYN-BL', current, proposals), bias_changes: [], missing_results: null, missing_changes: [], claim_ids: ['C01'] } : null }],
})
const MISSING = { key: 'k', last_entry: 'e2', unattached: [], unreadable: [], flags: [], counts: {}, syntheses: [{ synthesis_id: 'SYN-BL', outcome: 'Total blood loss', study_ids: ['S-1', 'S-2'], missing_results: null, assessed: false }] }

/** A paper that is the review, its records read from a Canary that answers each route with its stub; a route left out answers as an older Canary does. */
async function reviewed(routes: Record<string, unknown>): Promise<Paper> {
  const dir = mkdtempSync(join(tmpdir(), 'galley-test-'))
  dirs.push(dir)
  const paper = Paper.create(join(dir, 'p'), 'seed', { literatureReview: 'load-bearing' })
  paper.state.literature = { question: 'Does tranexamic acid reduce blood loss in knee arthroplasty?', status: 'done', key: 'k' }
  vi.stubGlobal('fetch', async (url: string) => {
    const body = routes[String(url).split('/').at(-1)!]
    return new Response(JSON.stringify(body ?? { error: 'Not found' }), { status: body ? 200 : 404 })
  })
  await readStudies(paper)
  return paper
}
const cite = (workId: string) => workId === 'W1' ? '[@alvarez2019]' : ''
const ALL = { studies: STUDIES, syntheses: SYNTHESES, analyses: { key: 'k', imports: [], issues: [] }, assessments: ASSESSMENTS, 'missing-results': MISSING, certainty: certainty([RATING], []) }

describe('the studies and syntheses of a paper that is the literature review', () => {
  it('prints the study table and each result with its unit, time point and denominators, every number a placeholder', async () => {
    const paper = await reviewed(ALL)
    const appendix = studiesAppendix(paper, cite, 3)
    expect(appendix).toContain('| S-1 [@alvarez2019] | Randomized controlled trial | Two hospitals in Spain; Adults having a primary total knee arthroplasty | {{lit.study1.n}}; groups: Tranexamic acid: {{lit.study1.group1.n}}; Placebo: {{lit.study1.group2.n}} | 6 weeks | not recorded |')
    expect(appendix).toContain('| S-1 | Total blood loss | Tranexamic acid: mean {{lit.result1.group1.value}}, SD {{lit.result1.group1.sd}}, n {{lit.result1.group1.denominator}}; Placebo: mean {{lit.result1.group2.value}}, SD {{lit.result1.group2.sd}}, n {{lit.result1.group2.denominator}}; estimate {{lit.result1.estimate}} (computed as mean of G1 minus mean of G2); precision {{lit.result1.precision}} | from [@alvarez2019] (primary report) | 48 hours after surgery | mean difference; unit: mL | reported |')
    expect(appendix).toContain('the status of its reports (Table 3)')
    const printed = fillPlaceholders(appendix, productionRecord(paper))
    expect(printed.unknown).toEqual([])
    expect(printed.text).toContain('Tranexamic acid: mean 640, SD 210, n 58; Placebo: mean 910, SD 250, n 57; estimate -270 (computed as mean of G1 minus mean of G2); precision 95% CI -350 to -190')
  })

  it('prints Canary\'s status and reason for a report whose text Canary does not hold', async () => {
    const appendix = studiesAppendix(await reviewed(ALL), cite)
    expect(appendix).toContain('| S-2 Brook (2021), Topical tranexamic acid. |')
    expect(appendix).toContain('Primary, match confirmed; No text held by Canary: The only copy is behind the publisher\'s paywall. Canary tried to retrieve it on 2026-12-20; where it looked was not recorded. Read by M. Reviewer, not by Canary. Canary holds no text of this study, so its own extraction and passages are unavailable for it. |')
    expect(appendix).toContain('Primary, match confirmed; text held by Canary (full text), read by Canary |')
  })

  it('prints each synthesis with its studies, the reason for its grouping, its method and its effect measure', async () => {
    const appendix = studiesAppendix(await reviewed(ALL), cite)
    expect(appendix).toContain('Canary\'s research model grouped the studies into syntheses and recorded why each group was combined or kept apart; that the research model decides the grouping is an interim default in Canary.')
    expect(appendix).toContain('| Total blood loss; Tranexamic acid against placebo | S-1, S-2 | combined: Both trials measured total blood loss at 48 hours in comparable adults. | statistical: Inverse-variance meta-analysis | mean difference in mL. Time points: 48 hours |')
    expect(appendix).toContain('Statistical synthesis in R metafor 4.6: inverse variance fixed (primary): estimate {{lit.synthesis1.analysis1.estimate}}, interval {{lit.synthesis1.analysis1.lower}} to {{lit.synthesis1.analysis1.upper}}, Q {{lit.synthesis1.analysis1.q}}, I² {{lit.synthesis1.analysis1.i2}}.')
  })

  it('flags a synthesis whose inputs changed after it was made, beside it and on the sign-off sheet, and lists what Canary lacked', async () => {
    const paper = await reviewed({ ...ALL, analyses: undefined })
    expect(studiesAppendix(paper, cite)).toContain('| 1 (SYN-BL), inputs changed after it was made |')
    const sheet = signoff(paper, productionRecord(paper))
    expect(sheet).toContain('Syntheses whose inputs changed after they were made (1), each marked so in the appendix. Make each again in Canary, or check that it still stands:\n- Synthesis 1 (SYN-BL): result R-1 changed in edition 2 of the study table (denominator)')
    expect(sheet).toContain('- analyses: Not found')
    // The study numbers print in the appendix, not among the production record's.
    expect(sheet).not.toContain('lit.result1')
  })

  it('prints a judgement software proposed as a proposal, never as the review\'s assessment', async () => {
    const paper = await reviewed({ ...ALL, certainty: certainty([], [{ ...RATING, status: 'proposed', standing: 'proposed, not checked', counts_as_review_assessment: false }]) })
    const appendix = studiesAppendix(paper, cite)
    expect(appendix).toContain('  - Proposed, not checked (proposed by software Canary (gpt-6.1-sol, prompt rob2-v1)); not the review\'s assessment: RoB 2 2019, Total blood loss · result R-1. Overall (RoB 2 overall, version 2019): Low risk. No reason given by the assessor. D1 Randomization process: Low risk. RoB 2 algorithm from the recorded answers: Some concerns. The recorded judgement stands. Reasons: Computer-generated allocation (W1-p0004; from the report).')
    expect(appendix).not.toContain('The review\'s assessment')
    expect(productionRecord(paper)['lit.certainty1']).toBe('Certainty of the evidence for Total blood loss (GRADE): Moderate (proposed, not checked)')
    expect(signoff(paper, productionRecord(paper))).toContain('- Risk of bias in S-1: proposed, not checked, proposed by software Canary (gpt-6.1-sol, prompt rob2-v1)')
  })

  it('never labels a claim\'s uncertainty grade as certainty, which only the review\'s assessors rate', async () => {
    const paper = await reviewed({ ...ALL, certainty: certainty([], []) })
    paper.state.claims.push({ id: 'C1', text: 'Tranexamic acid reduces blood loss.', kind: 'background', seedQuote: '', origin: 'review', need: 'external', loadBearing: false, dependsOn: [], status: 'supported', uncertainty: 'low',
      history: [{ at: '', behavior: 'literature-review', from: '', to: '', reason: 'finding C01 of Canary run k; audit: supported' }] })
    for (const line of [describeClaim(paper, paper.state.claims[0]), ledgerAppendix(paper)]) {
      expect(line).toContain('the audit\'s uncertainty grade for this claim')
      expect(line).not.toMatch(/\bcertainty\b/i)
    }
    // A claim graded low gives its outcome no rating: certainty comes only from Canary's record of it.
    expect(productionRecord(paper)['lit.certainty1']).toBe('Certainty of the evidence for Total blood loss: no certainty rating was recorded for this outcome')
    const rated = await reviewed(ALL)
    rated.state.claims.push({ ...paper.state.claims[0] })
    expect(productionRecord(rated)['lit.certainty1']).toBe('Certainty of the evidence for Total blood loss (GRADE): Moderate')
    const block = studiesBlock(rated)
    expect(block).toContain('Its findings in the claim ledger: C1.')
    expect(block).toContain('Certainty of the evidence, written only as {{lit.certainty1}}, which reads: "Certainty of the evidence for Total blood loss (GRADE): Moderate".')
    expect(block).toContain('not a hedge or a caveat on the paper\'s claims')
  })
})
