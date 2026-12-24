// The fields galley reads from each Canary route the fixture records, and the names it finds its way through Canary's
// methods appendix by. The recorder keeps only these fields of the runs list, the run and the bundle; the contract test
// fails naming any of them the recording holds that a live Canary no longer returns. A path names an object's keys with
// dots and an array's items with []. When galley starts reading another field, add its path here, so the contract test
// watches it. The fixture also holds Canary's protocol and report, which galley does not read.
import { CANARY_RECORD } from '../../../src/engine/literature.js'

/** A field Canary gives in its words ({value}), or with why it has none ({state}), as studies.ts reads it (value, state). */
const worded = (...paths: string[]) => paths.flatMap((path) => [path, `${path}.value`, `${path}.state`])
/** A number, which galley prints with how Canary computed it (studies.ts computed). */
const figure = (...paths: string[]) => paths.flatMap((path) => [...worded(path), `${path}.origin`, `${path}.calculation.formula`])
/** A judgement's reasons, or Canary's note that none was given (studies.ts reasoned). */
const reasoned = (...paths: string[]) => paths.flatMap((path) => ['text', 'location', 'source'].map((field) => `${path}.reasons[].${field}`).concat(`${path}.reason_text`))
/** One subject's judgements: Canary's notices on them, and each standing entry and open proposal with `entry` (studies.ts judged, notices). */
const judgements = (path: string, entry: string[]) => [
  ...['dispute', 'look_again', 'binding[].text', 'bias_changes', 'missing_changes', 'dependents_to_recheck[].kind', 'dependents_to_recheck[].id'].map((field) => `${path}.${field}`),
  ...['current[]', 'proposals[]'].flatMap((list) => ['counts_as_review_assessment', 'standing', 'proposer', 'method.name', 'method.version', ...entry].map((field) => `${path}.${list}.${field}`)),
]
/** What Canary asks to be looked at again (studies.ts recordsFrom). */
const FLAGS = ['flags', 'flags[].target.kind', 'flags[].target.id', 'flags[].reason']
/** A statistical analysis, with its estimate, interval and heterogeneity (studies.ts figures). */
const ANALYSIS = ['model', 'primary', 'estimate', 'lower', 'upper', 'q', 'i2', 'tau2']

export const READS: Record<string, string[]> = {
  // canaryService and canaryBusy (evidence.ts), and serve (literature.ts): whether a review is running.
  '/api/runs': ['runs[].live'],
  // reviewRun (literature.ts), by which awaitReview and editionOf (review-declarations.ts) wait for a run and resume it.
  '/api/runs/{key}': ['status', 'live', 'answered', 'papers_covered', 'can_resume', 'can_resume_finalization'],
  // importReview (literature.ts), with the limits it states of how the review was done (processLimits, selectionOf) and
  // the fallbacks it reads when a field is absent.
  '/api/runs/{key}/bundle': [
    'bundle.created_at',
    'bundle.specification.resolved.retrieval.access', 'bundle.specification.resolved.retrieval.selection',
    'bundle.specification.resolved.retrieval.target_papers',
    'research.run.started_at', 'research.run.seconds', 'research.run.research_model', 'research.run.audit_model',
    'research.run.discovered', 'research.run.available_unique_sources', 'research.run.papers_reviewed', 'research.run.papers_core', 'research.run.papers_supporting',
    'research.run.additional_sources', 'research.run.selection_method', 'research.run.minimum_papers', 'research.run.target_papers',
    'research.run.screen_all_incomplete.unscreened',
    'research.query_net.concepts[].name', 'research.query_net.concepts[].synonyms',
    'research.query_net.eligibility.core', 'research.query_net.eligibility.supporting', 'research.query_net.eligibility.exclusion',
    'research.query_net.queries[].search', 'research.query_net.queries[].source',
    'research.access.excluded',
    'research.coverage.stopping_reason', 'research.coverage.discovered_candidates', 'research.coverage.assessed_candidates',
    'research.coverage.retrieved_sources', 'research.coverage.reviewed_papers', 'research.coverage.core_papers', 'research.coverage.supporting_papers',
    'research.coverage.selection_method', 'research.coverage.target_papers', 'research.coverage.scarcity_statement',
    'research.coverage.search_progress.queries',
    'research.answer.caveats',
    'research.answer.claims[].id', 'research.answer.claims[].text', 'research.answer.claims[].evidence_ids',
    'research.answer.claims[].uncertainty.class', 'research.answer.claims[].uncertainty_class',
    'research.answer.evidence[].id', 'research.answer.evidence[].paragraph_id', 'research.answer.evidence[].quote',
    'research.answer.evidence[].relation', 'research.answer.evidence[].interpretation',
    'research.answer.passages[].id', 'research.answer.passages[].reference_id', 'research.answer.passages[].page',
    'research.answer.references[].id', 'research.answer.references[].role', 'research.answer.references[].review.eligibility',
    'research.answer.references[].review.reason',
    'research.answer.references[].paper.doi', 'research.answer.references[].paper.title', 'research.answer.references[].paper.authors',
    'research.answer.references[].paper.year', 'research.answer.references[].paper.venue', 'research.answer.references[].paper.abstract',
    'research.answer.references[].paper.url',
    'research.answer.source_checks[].claim_id', 'research.answer.source_checks[].assessment',
    'research.answer.gaps[].description', 'research.answer.contradictions[].description', 'research.answer.next_questions[].question',
  ],
  // reviewRecords (literature.ts), for the draft title; and the checklist prisma.ts completes from the typeset paper and
  // takes the abstract's figures from (readChecklist, figures, completed, checklistText).
  '/api/runs/{key}/prisma/checklist': [
    'title.text', 'title.systematic', 'title.unfinished', 'question', 'citation', 'license', 'counts[].label', 'counts[].value',
    'items[].id', 'items[].title', 'items[].heading', 'items[].status',
    'items[].elements[].requirement', 'items[].elements[].status', 'items[].elements[].passages[].text',
  ],
  // reviewRecords and importReview (literature.ts): the methods appendix and its record flow (methodsOf, recordFlow); and
  // Canary's flags on the review's declarations (canaryFlags in review-declarations.ts).
  '/api/runs/{key}/prisma/methods': [
    'sections[].title', 'sections[].entries[].label', 'sections[].entries[].text', 'sections[].entries[].url', 'protocol_versions',
    'flow.template', 'flow.table[].stage', 'flow.table[].label', 'flow.table[].value', 'flow.table[].side', 'flow.update', 'flow.final', 'flow.differences',
    'disclosures[].statements[].entry', 'disclosures[].statements[].warning',
  ],
  // readStudies (studies.ts), here and in the five routes after it: each study, and each result with what it was taken from.
  '/api/runs/{key}/studies': [
    'studies[].id', 'studies[].citation',
    ...worded(...['design', 'setting', 'population', 'sample_size', 'follow_up', 'funding'].map((field) => `studies[].characteristics.${field}`)),
    'studies[].groups[].id', ...worded('studies[].groups[].description', 'studies[].groups[].sample_size'),
    'studies[].reports[].reference_id', 'studies[].reports[].kind', 'studies[].reports[].status',
    'protocol_outcomes[].id', 'protocol_outcomes[].unit',
    'results[].id', 'results[].study_id', 'results[].outcome.id', 'results[].outcome.name',
    'results[].reference_ids', 'results[].source_id', 'results[].result_type', 'results[].version_or_cohort_note',
    ...worded('results[].fields.value', 'results[].fields.units', 'results[].fields.outcome'),
    ...worded(...['effect_measure', 'time_point', 'qualitative'].map((field) => `results[].outcome_result.${field}`)),
    'results[].outcome_result.outcome_kind', 'results[].outcome_result.availability.status', 'results[].outcome_result.availability.basis',
    'results[].outcome_result.groups[].group_id',
    ...figure(...['value', 'events', 'standard_deviation', 'denominator'].map((field) => `results[].outcome_result.groups[].${field}`)),
    ...figure('results[].outcome_result.estimate', 'results[].outcome_result.precision'),
    'results[].outcome_result.precision.kind', ...worded(...['level', 'low', 'high', 'number', 'text'].map((part) => `results[].outcome_result.precision.${part}`)),
    ...worded('results[].outcome_result.timing.value'),
    'results[].outcome_result.timing.unit', 'results[].outcome_result.timing.from', 'results[].outcome_result.timing.from_other',
  ],
  '/api/runs/{key}/syntheses': [
    'syntheses[].id', 'syntheses[].outcome', 'syntheses[].comparison', 'syntheses[].study_ids', 'syntheses[].claim_ids',
    'syntheses[].grouping.decision', 'syntheses[].grouping.reason', 'syntheses[].grouping.kept_apart_from',
    'syntheses[].method.kind', 'syntheses[].method.description', 'syntheses[].effect_measure', 'syntheses[].time_points',
    'syntheses[].missing_values', 'syntheses[].display', 'syntheses[].swim',
    ...['direction', 'size', 'differences', 'design_and_bias'].map((part) => `syntheses[].explanation.${part}`),
    ...['software', 'software_version', 'rationale', 'direction'].map((field) => `syntheses[].statistics.${field}`),
    ...ANALYSIS.map((field) => `syntheses[].statistics.analyses[].${field}`),
    ...['kind', 'description', 'result'].map((field) => `syntheses[].statistics.investigations[].${field}`),
    'syntheses[].reproduction[].model', 'syntheses[].reproduction[].status',
    'issues[].kind', 'issues[].synthesis_id', 'issues[].study_result_id', 'issues[].edition', 'issues[].fields',
  ],
  '/api/runs/{key}/analyses': [
    'imports', ...['id', 'synthesis_id', 'file_name', 'software', 'software_version', 'inputs_match.status'].map((field) => `imports[].${field}`),
    ...ANALYSIS.map((field) => `imports[].analyses[].${field}`), 'imports[].reproduction[].model', 'imports[].reproduction[].status',
    ...['study_result_id', 'imported_edition', 'current_edition', 'fields'].map((field) => `imports[].stale[].${field}`),
  ],
  // The risk of bias in each study, and how Canary holds each of its reports.
  '/api/runs/{key}/assessments': [
    'separate_from', ...FLAGS, 'studies[].study_id', 'studies[].canary_reading_note',
    ...['reference_id', 'held', 'retained', 'read_by', 'status', 'reason', 'attempted_at', 'looked[].where', 'looked[].when', 'looked[].found'].map((field) => `studies[].reports[].${field}`),
    'studies[].assessments',
    ...judgements('studies[].assessments[]', [
      'result.outcome', 'result.study_result_id', 'result.description', 'outcomes', 'effect',
      'overall.rule.name', 'overall.rule.version', 'overall.judgement.text', 'overall.algorithm.differs', 'overall.algorithm.judgement.text', ...reasoned('overall'),
      'domains[].id', 'domains[].name', 'domains[].judgement.text', 'domains[].algorithm.differs', 'domains[].algorithm.judgement.text', ...reasoned('domains[]'),
    ]),
  ],
  // Bias from missing results in each synthesis.
  '/api/runs/{key}/missing-results': [
    ...FLAGS, 'syntheses[].synthesis_id', 'syntheses[].missing_results',
    ...judgements('syntheses[].missing_results', [
      'formal_assessment', 'judgement.text', ...reasoned('judgement'), 'studies[].study_id', 'studies[].description', 'studies[].explanation',
      'search.description', 'search.sources', 'access_limits[].record', 'access_limits[].limit', 'alternatives', 'impact',
    ]),
  ],
  // The certainty of the evidence for each synthesis's outcome, and the line that states it beside its findings (statement).
  '/api/runs/{key}/certainty': [
    'separate_from', ...FLAGS, 'syntheses[].synthesis_id', 'syntheses[].certainty', 'syntheses[].certainty.disputed',
    ...judgements('syntheses[].certainty', [
      'outcome', 'study_ids', 'rating.level.text', 'rating.rule.name', 'rating.rule.version', 'rating.algorithm.differs', 'rating.algorithm.level.text', ...reasoned('rating'),
      'starting_level.level.text', ...reasoned('starting_level'),
      'domains[].name', 'domains[].judgement.text', 'domains[].direction', 'domains[].steps', ...reasoned('domains[]'),
    ]),
  ],
  // editionOf, standing and same (review-declarations.ts): the decisions galley records the review's declarations among.
  '/api/runs/{key}/review-decisions': [
    'last_entry', 'entries[].id', 'entries[].request_id', 'entries[].replaces', 'entries[].subject_id',
    ...['status', 'judgement', 'reason', 'evidence', 'decided_by.name'].map((field) => `entries[].decision.${field}`),
  ],
}

/**
 * The names galley finds its way through Canary's methods appendix by (CANARY_RECORD in literature.ts), each one this
 * record holds: the title of a part, a label or line in its entries, and the stage and label of a row of its record flow.
 */
export function labels(methods: any): string[] {
  const R = CANARY_RECORD
  const sections: any[] = Array.isArray(methods?.sections) ? methods.sections : []
  // A part galley names by the start of its title, as each amendment's, is found by that.
  const parts = (title: string) => sections.filter((s) => s?.title === title || String(s?.title ?? '').startsWith(`${title} `))
  const entries = (title: string): any[] => parts(title).flatMap((s) => Array.isArray(s.entries) ? s.entries : [])
  const label = (e: any) => String(e?.label ?? '')
  const lines = (e: any) => String(e?.text ?? '').split('\n').map((line) => line.trim())
  const rows: any[] = Array.isArray(methods?.flow?.table) ? methods.flow.table : []
  return [
    ...[...Object.values(R.parts), ...R.elsewhere].filter((title) => parts(title).length).map((title) => `part "${title}"`),
    ...Object.values(R.flowEntries).filter((name) => entries(R.parts.flow).some((e) => label(e).startsWith(name))).map((name) => `entry "${name}" in "${R.parts.flow}"`),
    ...Object.values(R.search).filter((name) => entries(R.parts.searches).some((e) => label(e).includes(name) || lines(e).some((line) => line.startsWith(name))))
      .map((name) => `"${name}" in "${R.parts.searches}"`),
    ...[...Object.values(R.flowCounts), R.notRetrieved].filter(([stage, name]) => rows.some((r) => r?.stage === stage && r?.label === name)).map(([stage, name]) => `flow row "${name}" (${stage})`),
  ]
}

/** Every path that names something in `value`: an array's items count when any of them has it. */
export function present(value: unknown, path: string): boolean {
  const [head, ...rest] = path.split('.')
  const items = head.endsWith('[]')
  const key = items ? head.slice(0, -2) : head
  if (value === null || typeof value !== 'object' || !(key in value)) return false
  const inner = (value as Record<string, unknown>)[key]
  if (!rest.length) return !items || Array.isArray(inner)
  if (!items) return present(inner, rest.join('.'))
  return Array.isArray(inner) && inner.some((item) => present(item, rest.join('.')))
}

/** `value` with only the paths given: what the fixture keeps of a response too large to keep whole. */
export function only(value: unknown, paths: string[]): unknown {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map((item) => only(item, paths))
  const kept: Record<string, unknown> = {}
  const groups = new Map<string, string[]>()
  // A path that ends at a field keeps the whole of it, whatever else is asked of it.
  const whole = new Set<string>()
  for (const path of paths) {
    const [head, ...rest] = path.split('.')
    const key = head.replace(/\[\]$/, '')
    if (!groups.has(key)) groups.set(key, [])
    if (rest.length) groups.get(key)!.push(rest.join('.'))
    else whole.add(key)
  }
  for (const [key, inner] of groups) {
    if (!(key in value)) continue
    const field = (value as Record<string, unknown>)[key]
    kept[key] = inner.length && !whole.has(key) ? only(field, inner) : field
  }
  return kept
}
