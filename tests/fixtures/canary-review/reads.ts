// The fields galley reads from each Canary route the fixture records. The recorder keeps only these of the bundle,
// which is large; the contract test fails naming any of them that a live Canary no longer returns. A path names an
// object's keys with dots and an array's items with []. When galley starts reading another field, add its path here,
// so the contract test watches it.
export const READS: Record<string, string[]> = {
  // canaryService and canaryBusy (evidence.ts).
  '/api/runs': ['runs[].key', 'runs[].live'],
  // reviewRun (literature.ts).
  '/api/runs/{key}': ['key', 'status', 'live', 'answered', 'papers_covered'],
  // importReview (literature.ts), with the limits it states of how the review was done (processLimits) and the
  // fallbacks it reads when a field is absent.
  '/api/runs/{key}/bundle': [
    'key', 'live', 'bundle.created_at',
    'bundle.specification.resolved.retrieval.access', 'bundle.specification.resolved.retrieval.selection',
    'bundle.specification.resolved.retrieval.target_papers',
    'research.run.started_at', 'research.run.seconds', 'research.run.research_model', 'research.run.audit_model',
    'research.run.discovered', 'research.run.available_unique_sources', 'research.run.papers_reviewed', 'research.run.papers_core', 'research.run.papers_supporting',
    'research.run.additional_sources', 'research.run.selection_method', 'research.run.minimum_papers', 'research.run.target_papers',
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
    'research.answer.gaps[].description', 'research.answer.contradictions[].description',
  ],
  // The PRISMA routes are recorded whole. These are the members the PRISMA tickets name; each ticket adds what it reads.
  // #99, #101, #106.
  '/api/runs/{key}/prisma/checklist': ['items[].id', 'items[].status', 'items[].elements[].status', 'items[].elements[].passages', 'title.text', 'title.systematic', 'title.unfinished'],
  // #100, #102, #104.
  '/api/runs/{key}/prisma/methods': ['searches', 'flow.table[].stage', 'flow.table[].label', 'flow.table[].value', 'flow.table[].side', 'flow.template', 'flow.final', 'flow.differences', 'disclosures[].field', 'disclosures[].status'],
  // #102.
  '/api/runs/{key}/prisma/protocol': ['registration', 'versions'],
  // #103.
  '/api/runs/{key}/studies': ['studies', 'results', 'issues'],
  '/api/runs/{key}/syntheses': ['syntheses', 'issues'],
  '/api/runs/{key}/analyses': ['imports', 'issues'],
  // #101, #102.
  '/api/runs/{key}/review-decisions': ['last_entry', 'entries'],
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
  for (const path of paths) {
    const [head, ...rest] = path.split('.')
    const key = head.replace(/\[\]$/, '')
    if (!groups.has(key)) groups.set(key, [])
    if (rest.length) groups.get(key)!.push(rest.join('.'))
  }
  for (const [key, inner] of groups) {
    if (!(key in value)) continue
    const field = (value as Record<string, unknown>)[key]
    kept[key] = inner.length ? only(field, inner) : field
  }
  return kept
}
