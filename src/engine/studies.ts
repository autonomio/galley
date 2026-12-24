// What Canary recorded of the studies a literature review included and of the syntheses it made of them, with the
// review's judgements of both: the risk of bias in each study, bias from missing results in each synthesis and the
// certainty of the evidence for each outcome (PRISMA 2020 items 17 to 22). A paper that is the review prints them in
// an appendix of their own, in Canary's words. Every number in them is a placeholder filled at typesetting, so no
// model types one, and a judgement software proposed is printed as a proposal until a person decides it in Canary.
import { writeFileSync } from 'node:fs'
import { canaryPort } from './evidence.js'
import type { Paper } from './paper.js'
import { prismaPart } from './prisma.js'
import { PARTLY } from './prisma-marks.js'

/** Canary's read-only routes for a run's study records, read in this order. */
const ROUTES = ['studies', 'syntheses', 'analyses', 'assessments', 'missing-results', 'certainty'] as const
type Route = (typeof ROUTES)[number]
type Answer = { data: any } | { reason: string }

/** One judgement as the paper prints it, in Canary's words. */
export interface Judgement {
  /** Canary counts an entry as the review's assessment only once a person decided it; anything else is a proposal. */
  assessment: boolean
  /** How far it has got, as Canary words it: "proposed, not checked", "decided by …, not checked by a second person". */
  standing: string
  /** The software that proposed it, as Canary names it, when software did. */
  proposer: string | null
  /** The judgement with its reasons and Canary's notes beside it. */
  text: string
}

/** The judgements of one study or synthesis, with Canary's notices about them, or Canary's words when none was recorded. */
export interface Judged {
  notes: string[]
  entries: Judgement[]
  none: string | null
}

export interface StudyRecord {
  id: string
  citation: string
  design: string | null
  setting: string | null
  population: string | null
  /** Its sample size and each group's, as the placeholders they print as. */
  size: string | null
  followUp: string | null
  funding: string | null
  /** Each report: the work it is, its kind, how surely it matches the study, and whether Canary holds its text. */
  reports: { work: string; text: string }[]
  /** Canary's note where nothing shows it read a text of the study. */
  reading: string | null
  bias: Judged
}

export interface ResultRecord {
  id: string
  study: string
  outcome: string
  /** The result in words, or its values as placeholders. */
  result: string
  timePoint: string
  measure: string
  availability: string
  /** Whether it has a value the text may cite by its placeholder. */
  numbered: boolean
  /** The reports it was taken from, each with its kind, as Canary's PRISMA record gives them (item 19:4). */
  sources?: { work: string; kind: string }[]
  /** Whether it was taken from another publication than the study's own reports. */
  taken?: boolean
  /** What Canary recorded of the publication a result was taken from, when it names no report. */
  note?: string | null
}

export interface SynthesisRecord {
  id: string
  outcome: string | null
  comparison: string
  studies: string[]
  grouping: string
  method: string
  measure: string
  timePoints: string
  /** Its treatment of missing values, its explanation, its statistics and imported analyses, in Canary's words. */
  details: string[]
  /** What changed in its inputs after it was made: the flag it carries in the appendix and on the sign-off sheet. */
  changed: string[]
  /** Canary's ids of the findings it states, so the ledger claims that came from them can be found. */
  findings: string[]
  missing: Judged
  certainty: Judged
  /** Its certainty as it reads beside each of its findings: the value of its lit.certainty placeholder. */
  statement: string | null
}

/** What a paper that is the review prints from Canary's study records, kept on its literature record. */
export interface ReviewRecords {
  readAt: string
  /** What this Canary gave no answer for, by route, in its own words. The paper prints the rest. */
  unavailable: { route: string; reason: string }[]
  /** Every number printed from the records, and each certainty statement, by placeholder key. */
  numbers: Record<string, string>
  studies: StudyRecord[]
  results: ResultRecord[]
  syntheses: SynthesisRecord[]
  /** Canary's statements that the claims' uncertainty grades are judgements separate from its bias and certainty records. */
  separate: { bias: string | null; certainty: string | null }
  /** What Canary asks to be looked at again, in its words. */
  lookAgain: string[]
}

const PROPOSED = 'proposed, not checked'
const tidy = (text: unknown) => (text === null || text === undefined ? '' : String(text)).replace(/\s+/g, ' ').trim()
/** A recorded field's words: Canary keeps a value as {value, paragraph_ids}, or as plain text. */
const value = (field: any): string | null => {
  const found = field !== null && typeof field === 'object' ? field.value ?? field.text : field
  return typeof found === 'string' || typeof found === 'number' ? tidy(found) || null : null
}
/** Canary's words for why a field holds no value (study_table.STATE_WORDS). */
const STATE_WORDS: Record<string, string> = { not_measured: 'not measured', measured_not_reported: 'measured but not reported', unclear: 'unclear' }
const state = (field: any): string | null => field !== null && typeof field === 'object' ? STATE_WORDS[field.state] ?? null : null
/** A field's words, or Canary's words for the state it records instead, such as measured but not reported. */
const stated = (field: any): string | null => value(field) ?? state(field)
/** Whether a precision is typed by its kind, as Canary records it since 0.24.0; an older one is a single value. */
const typed = (precision: any) => precision !== null && typeof precision === 'object' && 'kind' in precision
/** A precision in Canary's words, such as 95% CI 1.2 to 3.4 (study_table.describe_precision). */
function precisionWords(precision: any): string | null {
  if (!typed(precision)) return value(precision)
  const part = (name: string) => value(precision[name])
  const bounds = `${part('low') ?? 'not recorded'} to ${part('high') ?? 'not recorded'}`
  const level = `${part('level') ? `${part('level')}% ` : ''}CI${state(precision.level) ? ` (level ${state(precision.level)})` : ''}`
  const words: Record<string, string> = {
    confidence_interval: `${level} ${bounds}`, not_reported: `± ${part('number') ?? 'not recorded'} (kind not reported)`,
    interquartile_range: `IQR ${bounds}`, range: `range ${bounds}`, standard_deviation: `SD ${part('number') ?? 'not recorded'}`,
    standard_error: `SE ${part('number') ?? 'not recorded'}`,
  }
  if (precision.kind === 'other' || !words[precision.kind]) return part('text')
  return ['level', 'low', 'high', 'number', 'text'].some(part) ? words[precision.kind] : null
}
const spaced = (text: string | null) => ` ${(text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `
/** The kind of effect measure a result names, as Canary reads it (effect_sizes.measure, continuous and counted). */
function measureKind(text: string | null): string | null {
  const words = spaced(text)
  if (['ratio', 'relative risk', 'odds', 'hazard'].some((t) => words.includes(` ${t} `) || words.includes(` ${t}s `))) return 'ratio'
  if (words.includes(' hedges g ') || words.includes(' hedge s g ')) return 'hedges_g'
  if (words.includes(' cohens d ') || words.includes(' cohen s d ')) return 'cohens_d'
  if (['standardised mean difference', 'standardized mean difference', 'smd'].some((t) => words.includes(` ${t} `))) return 'smd'
  return ['mean difference', 'difference in means', 'difference between means', 'difference of means', 'md', 'wmd'].some((t) => words.includes(` ${t} `)) ? 'md' : null
}
const COUNTED = ['risk', 'rate', 'rates', 'proportion', 'proportions', 'percentage', 'percent', 'events', 'count', 'counts', 'incidence', 'prevalence']
const counts = (text: string | null) => measureKind(text) === 'ratio' || COUNTED.some((w) => spaced(text).includes(` ${w} `))
const means = (text: string | null) => ['md', 'hedges_g', 'cohens_d', 'smd'].includes(measureKind(text) ?? '') || (measureKind(text) === null && [' mean ', ' means '].some((w) => spaced(text).includes(w)))
const label = (code: unknown) => tidy(code).replace(/_/g, ' ')
/** A report's kind in Canary's words (prisma_records.REPORT_KINDS); any other is a report. */
const REPORT_KINDS: Record<string, string> = { registration: 'registration', protocol: 'protocol', interim: 'interim report', primary: 'primary report', follow_up: 'follow-up report', secondary_analysis: 'secondary analysis', other: 'other report' }
const rows = (list: unknown): any[] => Array.isArray(list) ? list.filter((x) => x !== null && x !== undefined) : []
const sentence = (text: string) => !text ? '' : /[.!?]$/.test(text) ? text : `${text}.`
/** Recorded text as one clause among others: its closing full stop goes, so the clauses join cleanly. */
const clause = (text: string) => text.replace(/\.$/, '')
const capital = (text: string) => text.replace(/^\w/, (c) => c.toUpperCase())
const listed = (items: string[]) => items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items[0] ?? ''
/** Recorded text as Markdown prints it: what would read as markup is escaped, a table's cell rule (|) included. */
const md = (text: string) => tidy(text).replace(/([\\`*_$<~^[\]|])/g, '\\$1')
/** The placeholders the records print through, apart from the review's counts. */
const KEY = /^lit\.(?:study|result|synthesis|import|certainty)\d/
export const recordsKey = (key: string) => KEY.test(key)

/** One route's answer, or Canary's own words for why it gave none: an older Canary lacks a route, a run may record nothing. */
async function read(key: string, route: Route): Promise<Answer> {
  try {
    // Canary works these answers out when asked: on a loaded machine one took minutes, so a slow answer is waited for.
    const response = await fetch(`http://127.0.0.1:${canaryPort()}/api/runs/${encodeURIComponent(key)}/${route}`, { signal: AbortSignal.timeout(600_000) })
    const text = await response.text()
    let data: any = null
    try { data = JSON.parse(text) } catch { /* not JSON */ }
    if (response.ok && data && typeof data === 'object') return { data }
    return { reason: data?.error ? `${tidy(data.error)}${data.code ? ` (${tidy(data.code)})` : ''}` : `HTTP ${response.status}` }
  } catch (error) {
    return { reason: tidy((error as Error)?.message ?? error) || 'no answer' }
  }
}

/**
 * Reads Canary's study records of a paper that is the review, keeps what the paper prints on its literature record and
 * saves the answers whole beside the bundle. It never fails the paper: what Canary gave no answer for is listed on the
 * sign-off sheet, and the paper prints the rest.
 */
export async function readStudies(paper: Paper): Promise<void> {
  const lit = paper.state.literature
  if (paper.config.literatureReview !== 'load-bearing' || lit?.status !== 'done' || !lit.key) return
  try {
    // The routes are asked at once: under load each took minutes, and none depends on another.
    const key = lit.key
    const answers = Object.fromEntries(await Promise.all(ROUTES.map(async (route) => [route, await read(key, route)] as const))) as Record<Route, Answer>
    try { writeFileSync(paper.path('canary', 'review-records.json'), JSON.stringify(answers)) } catch { /* the paper keeps what it prints */ }
    lit.records = recordsFrom(answers)
  } catch (error) {
    lit.records = { ...recordsFrom({} as Record<Route, Answer>), unavailable: ROUTES.map((route) => ({ route, reason: tidy((error as Error)?.message ?? error) })) }
  }
}

/** Where Canary looked for a report it holds no text of, in its words. */
function looked(report: any): string {
  const places = rows(report.looked).map((x) => `${tidy(x.where) || 'an unrecorded source'} on ${tidy(x.when) || 'an unrecorded date'}: ${tidy(x.found) || 'no finding recorded'}`)
  if (places.length) return ` Canary looked at ${places.join('; ')}.`
  if (report.attempted_at) return ` Canary tried to retrieve it on ${tidy(report.attempted_at)}; where it looked was not recorded.`
  return ' Where and when Canary looked was not recorded.'
}

/** A report of a study: its kind and how surely it matches, and whether Canary holds its text, as Canary gives it. */
function reportText(report: any, held: any): string {
  const what = [label(report.kind) || 'report', report.status ? `match ${label(report.status)}` : ''].filter(Boolean).join(', ')
  if (held?.held === true) return `${what}; text held by Canary (${label(held.retained) || 'kept'}), read by ${tidy(held.read_by) || 'Canary'}`
  if (held?.held === false) return `${what}; ${tidy(held.status) || 'No text held by Canary'}: ${sentence(tidy(held.reason) || 'no reason recorded')}${looked(held)} Read by ${tidy(held.read_by) || 'people not named in the record'}, not by Canary.`
  return what
}

const method = (m: any) => [tidy(m?.name), tidy(m?.version)].filter(Boolean).join(' ') || 'method not recorded'

/** A part of a judgement with its reasons as Canary gives them, or Canary's note that none was given. */
function reasoned(part: any): string {
  const reasons = rows(part?.reasons).map((r) => {
    const where = [tidy(r.location), r.source ? `from the ${tidy(r.source)}` : ''].filter(Boolean).join('; ')
    return `${tidy(r.text)}${where ? ` (${where})` : ''}`
  }).filter(Boolean)
  return reasons.length ? `Reasons: ${reasons.map(sentence).join(' ')}` : sentence(tidy(part?.reason_text))
}

/** A risk-of-bias entry, with the algorithm's judgement beside a recorded one it differs from. */
function biasEntry(e: any): string {
  const r = e.result
  const about = r ? [tidy(r.outcome), r.study_result_id ? `result ${tidy(r.study_result_id)}` : '', tidy(r.description)].filter(Boolean).join(' · ') : 'whole study'
  const differs = (part: any) => part?.algorithm?.differs ? `RoB 2 algorithm from the recorded answers: ${tidy(part.algorithm.judgement?.text)}. The recorded judgement stands.` : ''
  const parts = [`${method(e.method)}, ${about || 'whole study'}.`]
  if (e.overall) {
    const rule = e.overall.rule
    parts.push(`Overall${rule?.name ? ` (${tidy(rule.name)}${rule.version ? `, version ${tidy(rule.version)}` : ''})` : ''}: ${sentence(tidy(e.overall.judgement?.text) || 'not recorded')}`, differs(e.overall), reasoned(e.overall))
  }
  for (const d of rows(e.domains)) parts.push(`${[tidy(d.id), tidy(d.name)].filter(Boolean).join(' ')}: ${sentence(tidy(d.judgement?.text) || 'not recorded')}`, differs(d), reasoned(d))
  if (rows(e.outcomes).length) parts.push(`Affects ${rows(e.outcomes).map(tidy).join(', ')}${e.effect ? `; effect of ${tidy(e.effect)}` : ''}.`)
  return parts.filter(Boolean).join(' ')
}

/** A missing-results entry, as Canary records the gap: by study, with the search, access limits and other explanations. */
function missingEntry(e: any): string {
  const parts = [`${method(e.method)}${e.formal_assessment === false ? ' (no formal tool)' : ''}: ${sentence(tidy(e.judgement?.text) || 'no judgement recorded')}`, reasoned(e.judgement)]
  for (const s of rows(e.studies)) parts.push(`${tidy(s.study_id)}: ${sentence(tidy(s.description))}${s.explanation ? ` ${sentence(tidy(s.explanation))}` : ''}`)
  if (e.search?.description) parts.push(`Searched: ${tidy(e.search.description)}${rows(e.search.sources).length ? ` (${rows(e.search.sources).map(tidy).join(', ')})` : ''}.`)
  for (const a of rows(e.access_limits)) parts.push(`Access limit: ${tidy(a.record)}: ${sentence(tidy(a.limit))}`)
  for (const a of rows(e.alternatives)) parts.push(`Other explanation: ${sentence(tidy(a))}`)
  if (e.impact) parts.push(`Effect on the synthesis: ${sentence(tidy(e.impact))}`)
  return parts.filter(Boolean).join(' ')
}

/** A certainty entry: its level, each domain's effect on it, its rule, and the count the recorded steps give where it differs. */
function certaintyEntry(e: any): string {
  const parts = [`${method(e.method)}: ${sentence(tidy(e.rating?.level?.text) || 'no level recorded')}`]
  if (e.starting_level) parts.push(`Starting level: ${sentence(tidy(e.starting_level.level?.text))}`, reasoned(e.starting_level))
  for (const d of rows(e.domains)) {
    const moved = !d.direction || d.direction === 'none' ? 'none' : `${tidy(d.direction)} ${d.steps ?? 'by an unrecorded number of'} level(s)`
    parts.push(`${tidy(d.name)}: ${tidy(d.judgement?.text) || 'not recorded'}; effect on the rating: ${moved}.`, reasoned(d))
  }
  const rule = e.rating?.rule
  if (rule?.name) parts.push(`Rated by ${tidy(rule.name)}${rule.version ? ` (version ${tidy(rule.version)})` : ''}.`)
  if (e.rating?.algorithm?.differs) parts.push(`GRADE count from the recorded steps: ${tidy(e.rating.algorithm.level?.text)}. The recorded rating stands.`)
  parts.push(reasoned(e.rating))
  if (rows(e.study_ids).length) parts.push(`Supporting studies: ${rows(e.study_ids).map(tidy).join(', ')}.`)
  return parts.filter(Boolean).join(' ')
}

/** Canary's notices about one subject's judgements: a dispute, what to look at again, studies left or added since. */
function notices(view: any, again: (dependents: string) => string): string[] {
  const dependents = rows(view.dependents_to_recheck).map((d) => `${label(d.kind)} ${tidy(d.id)}`)
  return [view.dispute, ...rows(view.look_again).map((note) => `Look again: ${tidy(note)}`), ...rows(view.binding).map((b) => b?.text),
    ...rows(view.bias_changes), ...rows(view.missing_changes), dependents.length ? again(dependents.join(', ')) : ''].map(tidy).filter(Boolean)
}

/** The standing judgements and open proposals of one subject, each as a proposal unless Canary counts it as the review's. */
function judged(views: any[], none: string, entry: (e: any) => string, again: (dependents: string) => string): Judged {
  const entries = views.flatMap((v) => [...rows(v.current), ...rows(v.proposals)]).map((e): Judgement => ({
    assessment: e.counts_as_review_assessment === true, standing: tidy(e.standing) || (e.counts_as_review_assessment === true ? 'decided' : PROPOSED), proposer: tidy(e.proposer) || null, text: entry(e),
  }))
  return { notes: views.flatMap((v) => notices(v, again)), entries, none: entries.length ? null : none }
}
/** What a route Canary gave no answer for leaves of a subject's judgements: nothing to print. */
const nothing = (): Judged => ({ notes: [], entries: [], none: null })

/**
 * An outcome's certainty in one line, as it appears beside each of its findings: Canary's statement of the rating a
 * person decided, the dispute where the current ratings disagree, or Canary's words when none was recorded. A rating
 * software proposed says so, and is never stated as the review's.
 */
function statement(row: any, outcome: string): string {
  const c = row?.certainty
  const none = `Certainty of the evidence for ${outcome}: no certainty rating was recorded for this outcome`
  if (!c) return none
  if (c.disputed) return `Certainty of the evidence for ${outcome}: ${tidy(c.dispute || 'The current certainty ratings disagree. No resolution was recorded.').replace(/^\w/, (x) => x.toLowerCase()).replace(/\.$/, '')}`
  const line = (e: any) => `Certainty of the evidence for ${tidy(e.outcome) || outcome} (${tidy(e.method?.name) || 'method not recorded'}): ${tidy(e.rating?.level?.text) || 'no level recorded'}`
  const decided = rows(c.current).filter((e) => e.counts_as_review_assessment === true)
  if (decided.length) return line(decided.at(-1))
  const proposed = [...rows(c.current), ...rows(c.proposals)].at(-1)
  return proposed ? `${line(proposed)} (${tidy(proposed.standing) || PROPOSED})` : none
}

/** Canary's answers, reduced to what the paper prints, every number put behind its placeholder. */
function recordsFrom(answers: Partial<Record<Route, Answer>>): ReviewRecords {
  const got = (route: Route) => { const a = answers[route]; return a && 'data' in a ? a.data : null }
  const numbers: Record<string, string> = {}
  // A value Canary recorded for a number prints through its placeholder; the record keeps it as Markdown prints it.
  const put = (key: string, text: string | null) => { if (!text) return null; numbers[key] = md(clause(text)); return `{{${key}}}` }
  const studies = got('studies'), syntheses = got('syntheses'), analyses = got('analyses')
  const bias = got('assessments'), missing = got('missing-results'), certainty = got('certainty')

  const reading = new Map<string, any>(rows(bias?.studies).map((row) => [tidy(row.study_id), row]))
  const groupNames = new Map<string, string>()
  const studyRecords = rows(studies?.studies).map((st, i): StudyRecord => {
    const n = i + 1
    const id = tidy(st.id)
    const c = st.characteristics ?? {}
    const groups = rows(st.groups).map((g, j) => {
      const name = clause(stated(g.description) ?? tidy(g.id))
      groupNames.set(`${id}:${tidy(g.id)}`, name)
      const size = put(`lit.study${n}.group${j + 1}.n`, value(g.sample_size)) ?? state(g.sample_size)
      return `${name}${size ? `: ${size}` : ''}`
    })
    const row = reading.get(id)
    const held = new Map<string, any>(rows(row?.reports).map((r) => [tidy(r.reference_id), r]))
    return {
      id, citation: tidy(st.citation) || id, design: stated(c.design), setting: stated(c.setting), population: stated(c.population),
      size: [put(`lit.study${n}.n`, value(c.sample_size)) ?? state(c.sample_size), groups.length ? `groups: ${groups.join('; ')}` : ''].filter(Boolean).join('; ') || null,
      followUp: stated(c.follow_up), funding: stated(c.funding),
      reports: rows(st.reports).map((r) => ({ work: tidy(r.reference_id), text: reportText(r, held.get(tidy(r.reference_id))) })),
      reading: tidy(row?.canary_reading_note) || null,
      bias: bias ? judged(rows(row?.assessments), 'No assessment was recorded for this study.', biasEntry, (d) => `Look again at ${d}: they were written before this assessment changed or while it is disputed.`) : nothing(),
    }
  })

  const units = new Map<string, string>(rows(studies?.protocol_outcomes).map((o) => [tidy(o.id), tidy(o.unit)]))
  const kinds = new Map<string, string>(rows(studies?.studies).flatMap((st) => rows(st.reports).map((rep) => [`${tidy(st.id)}:${tidy(rep.reference_id)}`, tidy(rep.kind).toLowerCase()] as const)))
  const resultRecords = rows(studies?.results).map((r, i): ResultRecord => {
    const n = i + 1
    const o = r.outcome_result && typeof r.outcome_result === 'object' ? r.outcome_result : null
    const f = r.fields ?? {}
    // A value Canary computed says how, in its words (prisma_records, item 19:5); one the study reported needs no note.
    const computed = (field: any) => field?.origin !== 'calculated' ? ''
      : value(field.calculation?.formula) ? ` (computed as ${clause(value(field.calculation.formula)!)})` : ' (computed by a method not recorded)'
    // A number prints through its placeholder; a field that records why it holds none prints Canary's words for that.
    const figure = (key: string, field: any) => { const shown = put(key, value(field)); return shown ? `${shown}${computed(field)}` : state(field) }
    const measure = stated(o?.effect_measure)
    // Each group's statistics as Canary's PRISMA record gives them (prisma_records._group_statistics): a continuous
    // outcome's mean, SD and n, a counted one's events and n, and what the outcome needs that was not recorded.
    const recorded = rows(o?.groups)
    const continuous = o?.outcome_kind === 'continuous' || (o?.outcome_kind !== 'binary' && (means(measure) || (!counts(measure) && recorded.some((g) => value(g.standard_deviation)))))
    const counted = !continuous && (o?.outcome_kind === 'binary' || recorded.some((g) => value(g.events) || state(g.events)))
    const needed = continuous ? ['value', 'standard_deviation', 'denominator'] : counted ? ['events', 'denominator'] : ['value', 'denominator']
    const keys = counted ? ['events', 'value', 'standard_deviation', 'denominator'] : ['value', 'standard_deviation', 'denominator']
    const named: Record<string, string> = { value: continuous ? 'mean' : counted ? 'proportion' : 'value', events: 'events', standard_deviation: 'SD', denominator: 'n' }
    const slot: Record<string, string> = { value: 'value', events: 'events', standard_deviation: 'sd', denominator: 'denominator' }
    const groups = recorded.map((g, j) => {
      const said = keys.flatMap((k) => { const v = figure(`lit.result${n}.group${j + 1}.${slot[k]}`, g[k]); return v ? [[k, v] as const] : [] })
      const missing = needed.filter((k) => !said.some(([s]) => s === k)).map((k) => named[k])
      const name = groupNames.get(`${tidy(r.study_id)}:${tidy(g.group_id)}`) ?? (tidy(g.group_id) || 'unnamed group')
      return `${name}: ${[...said.map(([k, v]) => `${named[k]} ${v}`), ...(missing.length ? [`${listed(missing)} not recorded`] : [])].join(', ')}`
    })
    const estimate = figure(`lit.result${n}.estimate`, o?.estimate)
    const precision = state(o?.precision) ? `precision ${state(o.precision)}`
      : (() => { const p = put(`lit.result${n}.precision`, precisionWords(o?.precision)); return p ? `precision ${p}${typed(o.precision) ? '' : computed(o.precision)}` : null })()
    // A time point Canary typed but did not word is given by its value, unit and start.
    const t = o?.timing && typeof o.timing === 'object' ? o.timing : null
    const amount = t ? put(`lit.result${n}.timing`, value(t.value)) : null
    const timing = amount ? `${amount}${t.unit ? ` ${label(t.unit)}${value(t.value) === '1' ? '' : 's'}` : ''}${t.from === 'other' ? ` from ${tidy(t.from_other) || 'a start not named'}` : t.from === 'not_reported' ? ', its start not reported' : t.from ? ` from ${label(t.from)}` : ''}` : null
    const status = tidy(o?.availability?.status)
    // A result outside the planned outcomes has no outcome result, and a reported one may be kept only as extracted:
    // its value is then the one Canary extracted.
    const words = value(o?.qualitative) ?? (!o || status === 'reported' ? value(f.value) : null)
    const unit = value(f.units) ?? (units.get(tidy(r.outcome?.id)) || null)
    // Canary gives the evidence that tells an outcome not measured from one measured and not reported.
    const basis = /^(not_measured|measured_not_reported)$/.test(status) && value(o.availability.basis) ? `: ${value(o.availability.basis)}` : ''
    const outside = value(f.outcome)
    const result = [words && clause(words), ...groups, estimate ? `estimate ${estimate}` : null, precision].filter(Boolean).join('; ') || 'none recorded'
    // Where the result was taken from, as Canary's PRISMA record says it (prisma_records, item 19:4): each report it
    // names, or the one it came from, with its kind; for a result taken from another publication naming no report,
    // what Canary recorded of that publication.
    const references: string[] = Array.isArray(r.reference_ids) ? r.reference_ids.map(tidy).filter(Boolean) : []
    const from: string[] = references.length ? references : tidy(r.source_id) ? [tidy(r.source_id)] : []
    const taken = r.result_type === 'secondary_report'
    return {
      sources: from.map((work) => ({ work, kind: REPORT_KINDS[kinds.get(`${tidy(r.study_id)}:${work}`) ?? ''] ?? 'report' })),
      taken, note: taken && !from.length ? value(r.version_or_cohort_note) : null,
      id: tidy(r.id), study: tidy(r.study_id),
      outcome: tidy(r.outcome?.name) || `${outside ? `${clause(outside)} ` : ''}(outside the planned outcomes)`,
      result, timePoint: clause(stated(o?.time_point) ?? timing ?? 'not recorded'),
      measure: [measure, unit ? `unit: ${unit}` : null].filter(Boolean).join('; ') || 'not recorded',
      availability: status ? `${label(status)}${basis}` : 'not recorded',
      numbered: result.includes('{{'),
    }
  })

  // A synthesis whose inputs changed after it was made carries the change; Canary finds it from the study table's editions.
  const changed = new Map<string, string[]>()
  const flag = (id: string, text: string) => changed.set(id, [...(changed.get(id) ?? []), text])
  const fields = (x: any) => rows(x.fields).length ? ` (${rows(x.fields).map(label).join(', ')})` : ''
  for (const issue of rows(syntheses?.issues)) if (issue.kind === 'synthesis_uses_changed_value') flag(tidy(issue.synthesis_id), `result ${tidy(issue.study_result_id)} changed in edition ${tidy(issue.edition)} of the study table${fields(issue)}`)
  const imports = rows(analyses?.imports)
  for (const imp of imports) for (const st of rows(imp.stale)) flag(tidy(imp.synthesis_id), `the imported analysis ${tidy(imp.id)} used result ${tidy(st.study_result_id)} from edition ${tidy(st.imported_edition)} of the study table, and edition ${tidy(st.current_edition)} changed it${fields(st)}`)
  const gaps = new Map<string, any>(rows(missing?.syntheses).map((row) => [tidy(row.synthesis_id), row]))
  const rated = new Map<string, any>(rows(certainty?.syntheses).map((row) => [tidy(row.synthesis_id), row]))
  const figures = (prefix: string, a: any) => {
    const at = (name: string) => a[name] === null || a[name] === undefined ? null : put(`${prefix}.${name}`, tidy(a[name]))
    const [estimate, lower, upper] = [at('estimate'), at('lower'), at('upper')]
    const spread = [['Q', at('q')], ['I²', at('i2')], ['τ²', at('tau2')]].filter(([, v]) => v).map(([k, v]) => `${k} ${v}`)
    return `${label(a.model) || 'model not recorded'}${a.primary === true ? ' (primary)' : ''}: estimate ${estimate ?? 'not recorded'}${lower || upper ? `, interval ${lower ?? 'not recorded'} to ${upper ?? 'not recorded'}` : ''}${spread.length ? `, ${spread.join(', ')}` : ''}`
  }
  const synthesisRecords = rows(syntheses?.syntheses).map((x, i): SynthesisRecord => {
    const n = i + 1
    const id = tidy(x.id)
    const g = x.grouping ?? {}
    const apart = rows(g.kept_apart_from).map(tidy).filter(Boolean)
    const details: string[] = []
    if (value(x.missing_values)) details.push(`Missing values: ${sentence(value(x.missing_values)!)}`)
    const e = x.explanation ?? {}
    for (const [name, part] of [['Direction', e.direction], ['Size', e.size], ['Differences between studies', e.differences], ['Design and bias', e.design_and_bias]]) if (value(part)) details.push(`${name}: ${sentence(value(part)!)}`)
    if (x.swim && typeof x.swim === 'object') details.push(`SWiM: ${sentence(Object.entries(x.swim).filter(([, v]) => value(v)).map(([k, v]) => `${label(k)}: ${clause(value(v)!)}`).join('; '))}`)
    const s = x.statistics
    if (s && typeof s === 'object') {
      details.push(`Statistical synthesis${s.software ? ` in ${tidy(s.software)}${s.software_version ? ` ${tidy(s.software_version)}` : ''}` : ''}: ${rows(s.analyses).map((a, j) => figures(`lit.synthesis${n}.analysis${j + 1}`, a)).join('; ') || 'no analysis recorded'}.`)
      if (value(s.rationale)) details.push(`Rationale: ${sentence(value(s.rationale)!)}`)
      if (value(s.direction)) details.push(`Direction: ${sentence(value(s.direction)!)}`)
      for (const v of rows(s.investigations)) details.push(`${capital(label(v.kind) || 'investigation')}: ${sentence(tidy(v.description))}${v.result ? ` Result: ${sentence(tidy(v.result))}` : ''}`)
    }
    if (rows(x.reproduction).length) details.push(`Canary's recomputation: ${rows(x.reproduction).map((r) => `${label(r.model)} ${label(r.status)}`).join('; ')}.`)
    for (const [j, imp] of imports.entries()) {
      if (tidy(imp.synthesis_id) !== id) continue
      details.push(`Imported analysis ${tidy(imp.id)} (${tidy(imp.file_name) || 'file not named'}${imp.software ? `, ${tidy(imp.software)}${imp.software_version ? ` ${tidy(imp.software_version)}` : ''}` : ''}): ${rows(imp.analyses).map((a, k) => figures(`lit.import${j + 1}.analysis${k + 1}`, a)).join('; ') || 'no analysis recorded'}; its inputs ${label(imp.inputs_match?.status) || 'not checked'} against the study table; ${rows(imp.reproduction).length ? `reproduction: ${rows(imp.reproduction).map((r) => `${label(r.model)} ${label(r.status)}`).join('; ')}` : 'not reproduced'}.`)
    }
    if (value(x.display)) details.push(`Display: ${sentence(value(x.display)!)}`)
    const outcome = tidy(x.outcome) || null
    const named = (outcome ?? (tidy(x.comparison) || `synthesis ${n}`)).replace(/\.$/, '')
    const stated = certainty ? statement(rated.get(id), named) : null
    if (stated) put(`lit.certainty${n}`, stated)
    return {
      id, outcome, comparison: tidy(x.comparison), studies: rows(x.study_ids).map(tidy),
      grouping: `${label(g.decision) || 'not recorded'}${apart.length ? ` (kept apart from ${apart.join(', ')})` : ''}: ${sentence(tidy(g.reason) || 'no reason recorded')}`,
      method: `${label(x.method?.kind) || 'not recorded'}${value(x.method?.description) ? `: ${value(x.method.description)}` : ''}`,
      measure: tidy(x.effect_measure) || 'not recorded', timePoints: tidy(x.time_points) || 'not recorded',
      details, changed: changed.get(id) ?? [], findings: rows(x.claim_ids).map(tidy),
      missing: missing ? judged(gaps.get(id)?.missing_results ? [gaps.get(id).missing_results] : [], 'No assessment of bias from missing results was recorded for this synthesis.', missingEntry, (d) => `Look again at ${d}.`) : nothing(),
      certainty: certainty ? judged(rated.get(id)?.certainty ? [rated.get(id).certainty] : [], 'No certainty rating was recorded for this outcome.', certaintyEntry, (d) => `Look again at ${d}.`) : nothing(),
      statement: stated,
    }
  })

  const lookAgain = [...new Set([bias, missing, certainty].flatMap((a) => rows(a?.flags)).map((f) => `${label(f.target?.kind)} ${tidy(f.target?.id)}: ${tidy(f.reason)}`))]
  return {
    readAt: new Date().toISOString(),
    unavailable: ROUTES.filter((route) => answers[route] && !('data' in answers[route]!)).map((route) => ({ route, reason: (answers[route] as { reason: string }).reason })),
    numbers, studies: studyRecords, results: resultRecords, syntheses: synthesisRecords,
    separate: { bias: tidy(bias?.separate_from) || null, certainty: tidy(certainty?.separate_from) || null }, lookAgain,
  }
}

/** Whether Canary gave anything to print about a subject's judgements: none is printed for a route it gave no answer for. */
const said = (j: Judged) => !!(j.none || j.entries.length || j.notes.length)

/** The records a paper that is the review prints, once Canary has given any. */
function printable(paper: Paper): ReviewRecords | null {
  const lit = paper.state.literature
  const r = paper.config.literatureReview === 'load-bearing' && lit?.status === 'done' ? lit.records : undefined
  return r && (r.studies.length || r.syntheses.length) ? r : null
}

/** What Canary recorded the same for every synthesis, such as how missing values were treated, said once for all of them. */
const shared = (r: ReviewRecords) => r.syntheses.length > 1 ? r.syntheses[0].details.filter((d) => r.syntheses.every((x) => x.details.includes(d))) : []

/** How a judgement is introduced: the review's assessment only where Canary counts it so, else what it is. */
const standing = (e: Judgement) => e.assessment
  ? `The review's assessment, ${e.standing}`
  : e.standing === PROPOSED ? `${capital(PROPOSED)}${e.proposer ? ` (proposed by ${e.proposer})` : ''}; not the review's assessment` : `${capital(e.standing)}; not counted as the review's assessment`

/** One subject's judgements as a list item: Canary's words when none was recorded, its notices, then each entry. */
const judgedItem = (head: string, j: Judged) => [
  `- ${head}${j.none ? ` ${md(j.none)}` : ''}${j.notes.length ? ` ${j.notes.map((note) => md(sentence(note))).join(' ')}` : ''}`,
  ...j.entries.map((e) => `  - ${md(standing(e))}: ${md(e.text)}`),
].join('\n')

/**
 * The PRISMA 2020 elements each part of the appendix states, checked against what Canary 0.36.5's checklist answers
 * them from (prisma.py, prisma_records.py, assessments.py, missing_results.py, certainty.py): a part is marked with an
 * element only where it prints the record Canary answers it from, and with PARTLY where it prints only some of it.
 * Not marked, so read as missing wherever Canary answers them: 13d:4 (the
 * pooling method, which Canary infers from the model the paper names), 11:4 and 15:5 (changes to the tool), 15:9 and
 * 15:10 (how certainty is reported, and its standard phrases), and 13e, 13f, 20c, 20d and 21:3 to 21:5, which Canary
 * answers from its record of investigations (GET .../investigations), a route this appendix does not read: the
 * investigations a synthesis lists in its own record are printed, but they are not the ones Canary answers from.
 */
const ANSWERS = {
  // The table gives each study's characteristics, which Canary also counts for the variables sought (10b:1, with the
  // protocol's other variables, printed in the methods appendix), but not the setup Canary records with each of its
  // results, from which it answers 17:2.
  studies: ['17:1', `17:2${PARTLY}`, `10b:1${PARTLY}`],
  results: ['19:1', '19:2', '19:3', '19:4', '19:5', '12:1', '20b:7'],
  syntheses: ['20a:2', '13a:1', '13d:11', '12:1'],
  bias: ['11:1', '11:2', '11:3', '11:6', '11:8', '18:1', '18:2'],
  // The tool's items and its answers to them are not printed, only its judgement and the reasons for it.
  missing: ['14:1', `14:2${PARTLY}`, '14:5', '14:7', '21:1', `21:2${PARTLY}`],
  // The rule of the rating is printed, but not the definition of each level.
  certainty: ['15:1', '15:2', `15:3${PARTLY}`, '15:6', '15:8', '22:1', '22:2', '22:3'],
}
/** The elements a synthesis's details state, by the field of Canary's record each prints (see recordsFrom). */
const DETAILS: [RegExp, string[]][] = [
  [/^Missing values: /, ['13b:1']],
  [/^Direction: /, ['20b:6', '20b:4']],
  [/^Size: /, ['20b:4']],
  [/^(?:Differences between studies|Design and bias): /, ['20a:1']],
  [/^SWiM: /, ['13d:2']],
  [/^Statistical synthesis in /, ['13d:1']],
  [/^Statistical synthesis\b/, ['13d:3', '13d:5', '13d:6', '20b:1', '20b:2', '20b:3']],
  [/^Rationale: /, ['13d:3', '13d:11']],
  [/^Display: /, ['13c:1', '13c:2']],
]
const detailAnswers = (details: string[]) => [...new Set(details.flatMap((d) => DETAILS.filter(([pattern]) => pattern.test(d)).flatMap(([, items]) => items)))]

/**
 * The appendix of a paper that is the review that gives what Canary recorded of its studies and syntheses: the study
 * table, each study's results, each synthesis, and the review's judgements of bias, missing results and certainty.
 * Its tables are numbered from `table`, after every table printed before it.
 */
export function studiesAppendix(paper: Paper, cite: (workId: string) => string, table = 1): string {
  const r = printable(paper)
  if (!r) return ''
  const numbers: Partial<Record<'studies' | 'results' | 'syntheses', number>> = {}
  if (r.studies.length) numbers.studies = table++
  if (r.results.length) numbers.results = table++
  if (r.syntheses.length) numbers.syntheses = table++
  const judgements = r.studies.some((s) => said(s.bias)) || r.syntheses.some((x) => said(x.missing) || !!x.statement)
  const contents = [
    numbers.studies ? `the characteristics of each included study and the status of its reports (Table ${numbers.studies})` : '',
    numbers.results ? `each study's results by outcome (Table ${numbers.results})` : '',
    numbers.syntheses ? `each synthesis of the studies (Table ${numbers.syntheses})` : '',
    judgements ? 'the review\'s judgements of the risk of bias in each study, of bias from missing results in each synthesis and of the certainty of the evidence for each outcome, each with who made it and whether a person checked it' : '',
  ].filter(Boolean)
  const parts = [`This appendix gives, as Canary recorded them, ${listed(contents)}.${judgements ? ' A judgement software proposed is given as a proposal: it is not the review\'s assessment until a person decides it.' : ''}`]
  const citeOf = (s: StudyRecord) => s.reports.map((rep) => cite(rep.work)).filter(Boolean).join(' ') || md(s.citation)
  if (numbers.studies) {
    const rowsOf = r.studies.map((s) => {
      const where = [...new Set([s.setting, s.population].filter((x): x is string => !!x).map(clause))].join('; ') || 'not recorded'
      const reports = [...s.reports.map((rep) => `${s.reports.length > 1 ? `${cite(rep.work) || md(rep.work)}: ` : ''}${md(capital(rep.text))}`), s.reading ? md(s.reading) : ''].filter(Boolean).join(' ')
      return `| ${md(s.id)} ${citeOf(s)} | ${md(s.design ?? 'not recorded')} | ${md(where)} | ${md(s.size ?? 'not recorded')} | ${md(s.followUp ?? 'not recorded')} | ${md(s.funding ?? 'not recorded')} | ${reports || 'not recorded'} |`
    })
    parts.push(`**Study characteristics.** Table ${numbers.studies} cites each study the review included, with its characteristics, each of its reports and whether Canary holds the report's text.`,
      prismaPart(paper, ANSWERS.studies, `| Study | Design | Setting and population | Sample size | Follow-up | Funding | Reports |\n|:---|:---|:---|:---|:---|:---|:---|\n${rowsOf.join('\n')}\n\n: Characteristics of the included studies.`))
  }
  if (numbers.results) {
    // Where a result was taken from: its reports with their kinds, as Canary records them.
    const sourceOf = (x: ResultRecord) => x.sources?.length
      ? `${x.taken ? 'taken from another publication: ' : 'from '}${x.sources.map((s) => `${cite(s.work) || md(s.work)} (${s.kind})`).join(', ')}`
      : x.note ? `taken from another publication: ${md(x.note)}` : 'no source recorded'
    parts.push(`**Results of the included studies.** Table ${numbers.results} gives each study's result for each outcome, with the report it was taken from, its time point, its effect measure and unit, each group's statistics (a mean, its SD and n, or events and n) and the effect estimate with its precision, where they were recorded. A value is as the study reported it unless it says how it was computed.`,
      prismaPart(paper, ANSWERS.results, `| Study | Outcome | Result | Source | Time point | Effect measure and unit | Availability |\n|:---|:---|:---|:---|:---|:---|:---|\n${r.results.map((x) => `| ${md(x.study)} | ${md(x.outcome)} | ${md(x.result)} | ${sourceOf(x)} | ${md(x.timePoint)} | ${md(x.measure)} | ${md(x.availability)} |`).join('\n')}\n\n: Results of the included studies by outcome.`))
  }
  if (numbers.syntheses) {
    const flagged = r.syntheses.filter((x) => x.changed.length).length
    parts.push(`**Syntheses.** Canary's research model grouped the studies into syntheses and recorded why each group was combined or kept apart; that the research model decides the grouping is an interim default in Canary. Table ${numbers.syntheses} gives each synthesis with its studies, the reason for its grouping, its method and its effect measure${flagged ? ', and marks each one whose inputs changed after it was made' : ''}.`,
      prismaPart(paper, ANSWERS.syntheses, `| Synthesis | Outcome and comparison | Studies | Grouping | Method | Effect measure and time points |\n|:---|:---|:---|:---|:---|:---|\n${r.syntheses.map((x, i) => `| ${i + 1} (${md(x.id)})${x.changed.length ? ', inputs changed after it was made' : ''} | ${md([x.outcome ?? 'outside the planned outcomes', x.comparison].filter(Boolean).join('; '))} | ${md(x.studies.join(', ') || 'not recorded')} | ${md(x.grouping)} | ${md(x.method)} | ${md(`${sentence(x.measure)} Time points: ${x.timePoints}`)} |`).join('\n')}\n\n: The syntheses of the included studies.`))
    const common = shared(r)
    const notes = r.syntheses.map((x, i) => {
      const own = x.details.filter((d) => !common.includes(d))
      return own.length || x.changed.length
        ? `- **Synthesis ${i + 1}** (${md(x.id)}).${own.length ? ` ${own.map(md).join(' ')}` : ''}${x.changed.length ? ` **Inputs changed after it was made:** ${md(sentence(x.changed.join('; ')))} Canary flags it, and it has not been made again since.` : ''}`
        : ''
    }).filter(Boolean)
    if (common.length) parts.push(prismaPart(paper, detailAnswers(common), `**Every synthesis.** ${common.map(md).join(' ')}`))
    if (notes.length) parts.push(prismaPart(paper, detailAnswers(r.syntheses.flatMap((x) => x.details.filter((d) => !common.includes(d)))), notes.join('\n')))
  }
  if (r.studies.some((s) => said(s.bias))) parts.push(prismaPart(paper, ANSWERS.bias, `**Risk of bias in the included studies.**${r.separate.bias ? ` ${md(r.separate.bias)}` : ''}`), r.studies.map((s) => judgedItem(`${md(s.id)}:`, s.bias)).join('\n'))
  const named = (x: SynthesisRecord, i: number) => `Synthesis ${i + 1} (${md(x.id)}), ${md(x.outcome ?? 'outside the planned outcomes')}:`
  if (r.syntheses.some((x) => said(x.missing))) parts.push(prismaPart(paper, ANSWERS.missing, '**Bias from missing results in each synthesis.**'), r.syntheses.map((x, i) => judgedItem(named(x, i), x.missing)).join('\n'))
  // Each outcome's certainty prints through the placeholder its findings use in the text, so it reads the same in both.
  if (r.syntheses.some((x) => x.statement)) {
    parts.push(prismaPart(paper, ANSWERS.certainty, `**Certainty of the evidence for each outcome.**${r.separate.certainty ? ` ${md(r.separate.certainty)}` : ''}`),
      r.syntheses.map((x, i) => x.statement ? judgedItem(`Synthesis ${i + 1} (${md(x.id)}): {{lit.certainty${i + 1}}}.`, { ...x.certainty, none: null }) : '').filter(Boolean).join('\n'))
  }
  return parts.join('\n\n')
}

/** The ledger claims that came from Canary's findings, by the finding's id, as the review's import recorded them. */
function findingClaims(paper: Paper): Map<string, string> {
  const key = paper.state.literature?.key
  const found = new Map<string, string>()
  for (const c of paper.state.claims) {
    if (c.origin !== 'review' || c.status === 'dropped') continue
    const m = /^finding (\S+) of Canary run (\S+); audit:/.exec(c.history?.[0]?.reason ?? '')
    if (m && m[2] === key) found.set(m[1], c.id)
  }
  return found
}

/**
 * What every seat reads of the review's studies and syntheses: each number and each outcome's certainty as the
 * placeholder the text writes, so the certainty reads the same in the results, the abstract and the conclusions.
 */
export function studiesBlock(paper: Paper): string {
  const r = printable(paper)
  if (!r) return ''
  const claims = findingClaims(paper)
  // Each placeholder is shown with what it reads, as the simulated numbers are, so the sentence around it reads right.
  const shown = (text: string) => text.replace(/\{\{(lit\.[A-Za-z0-9.]+)\}\}/g, (whole, key: string) => key in r.numbers ? `${whole} = "${r.numbers[key].replace(/\\([\\`*_$<~^[\]|])/g, '$1')}"` : whole)
  const studies = r.studies.map((s) => shown(`- ${s.id}: ${sentence(s.citation)} Design: ${sentence(s.design ?? 'not recorded')}${s.size ? ` Sample size: ${s.size}.` : ''}${s.reading ? ` ${s.reading}` : ''}`))
  const results = r.results.filter((x) => x.numbered).map((x) => shown(`- ${x.id} (study ${x.study}; ${x.outcome}; time point: ${x.timePoint}; ${x.measure}): ${x.result}`))
  const assessed = (j: Judged) => j.entries.map((e) => `${e.assessment ? `the review's assessment (${e.standing})` : `${PROPOSED}, not the review's assessment`}: ${e.text}`).join(' | ')
  // What Canary recorded the same for every synthesis is said once, and each synthesis then gives only its own.
  const facts = (x: SynthesisRecord) => [`Comparison: ${sentence(x.comparison || 'not recorded')}`, `Studies: ${x.studies.join(', ') || 'not recorded'}.`, `Grouping: ${x.grouping}`,
    `Method: ${sentence(x.method)}`, `Effect measure: ${sentence(x.measure)}`, `Time points: ${sentence(x.timePoints)}`, ...x.details]
  const common = r.syntheses.length > 1 ? facts(r.syntheses[0]).filter((f) => r.syntheses.every((x) => facts(x).includes(f))) : []
  const syntheses = r.syntheses.map((x, i) => {
    const ledger = x.findings.map((id) => claims.get(id)).filter(Boolean)
    const own = facts(x).filter((f) => !common.includes(f))
    return [shown(`- Synthesis ${i + 1} (${x.id}), outcome: ${x.outcome ?? 'outside the planned outcomes'}. ${own.join(' ')}${x.changed.length ? ` Its inputs changed after it was made: ${sentence(x.changed.join('; '))}` : ''}`),
      `  Its findings in the claim ledger: ${ledger.join(', ') || 'none'}.`,
      ...(x.missing.entries.length || x.missing.notes.length ? [`  Bias from missing results: ${[...x.missing.notes, assessed(x.missing)].filter(Boolean).join(' ')}`] : []),
      ...(x.statement ? [`  Certainty of the evidence, written only as {{lit.certainty${i + 1}}}, which reads: "${x.statement}".`] : []),
    ].join('\n')
  })
  const gaps = r.syntheses.flatMap((x, i) => x.missing.none ? [String(i + 1)] : [])
  const bias = r.studies.filter((s) => s.bias.entries.length || s.bias.notes.length).map((s) => `- ${s.id}: ${[...s.bias.notes, assessed(s.bias)].filter(Boolean).join(' ')}`)
  const unbiased = r.studies.filter((s) => s.bias.none).map((s) => s.id)
  return `

THE REVIEW'S STUDIES AND SYNTHESES, as Canary recorded them. An appendix prints them in full from Canary's records, so the text reports them from here and never restates the tables. Every number of a study, a result or a synthesis is written only as its placeholder below, filled in when the paper is typeset: never type one as a figure. Each placeholder is shown with what it reads, so the sentence around it reads right once it is filled. Canary's research model grouped the studies into syntheses, an interim default in Canary, and the methods say so.
Studies:
${studies.join('\n') || '(none recorded)'}${results.length ? `\nResults with values, each written only as its placeholder:\n${results.join('\n')}` : ''}
Syntheses:${common.length ? `\nEvery synthesis: ${shown(common.join(' '))}` : ''}
${syntheses.join('\n') || '(none recorded)'}${gaps.length ? `\nNo assessment of bias from missing results was recorded for ${gaps.length > 1 ? 'syntheses' : 'synthesis'} ${listed(gaps)}.` : ''}${bias.length || unbiased.length ? `\nRisk of bias in the studies:\n${[...bias, ...(unbiased.length ? [`- No assessment was recorded for ${listed(unbiased)}.`] : [])].join('\n')}` : ''}
${r.syntheses.some((x) => x.statement) ? 'Wherever the paper states a finding of a synthesis (in the results, the abstract and the conclusions), it states that synthesis\'s certainty beside it as its placeholder, a sentence of its own exactly as given: never in other words, never stronger or weaker. The certainty is the review\'s own rating of the evidence, not a hedge or a caveat on the paper\'s claims, so the rule against hedges and caveats never removes it. ' : ''}The uncertainty grade a finding carries in the claim ledger is the audit's grade of that one claim, not the certainty of the evidence for an outcome: never write it as certainty, and never take a certainty from it or from the number of studies. A judgement "${PROPOSED}" is a proposal software made that no person has decided: never state it as the review's assessment; where the paper reports one, it says it was proposed and not checked. Every judgement is stated as given here, with who made it.`
}

/** The sign-off items of a paper that is the review: the syntheses whose inputs changed, proposals, and what Canary lacked. */
export function studiesSignoff(paper: Paper): string {
  const lit = paper.state.literature
  const r = paper.config.literatureReview === 'load-bearing' && lit?.status === 'done' ? lit.records : undefined
  if (!r) return ''
  const list = (items: string[]) => items.map((x) => `- ${x}`).join('\n')
  const changed = r.syntheses.flatMap((x, i) => x.changed.length ? [`Synthesis ${i + 1} (${x.id}): ${x.changed.join('; ')}`] : [])
  const proposal = (e: Judgement) => `${e.standing}${e.proposer ? `, proposed by ${e.proposer}` : ''}`
  const proposals = [
    ...r.studies.flatMap((s) => s.bias.entries.filter((e) => !e.assessment).map((e) => `Risk of bias in ${s.id}: ${proposal(e)}`)),
    ...r.syntheses.flatMap((x, i) => [
      ...x.missing.entries.filter((e) => !e.assessment).map((e) => `Bias from missing results in synthesis ${i + 1} (${x.id}): ${proposal(e)}`),
      ...x.certainty.entries.filter((e) => !e.assessment).map((e) => `Certainty of the evidence in synthesis ${i + 1} (${x.id}): ${proposal(e)}`),
    ]),
  ]
  // The judgements the appendix gives, of those Canary answered for: a route it gave no answer for prints none.
  const answered = (route: string) => !r.unavailable.some((u) => u.route === route)
  const judged = [answered('assessments') && 'the risk of bias', answered('missing-results') && 'bias from missing results', answered('certainty') && 'the certainty of the evidence'].filter((x): x is string => !!x)
  // Each part is a paragraph of its own: one written straight after a list would read as part of its last item.
  return `\n${[
    '## The review\'s studies and syntheses: check what Canary recorded',
    r.studies.length || r.syntheses.length ? `The appendix prints ${r.studies.length} studies, ${r.results.length} results and ${r.syntheses.length} syntheses from Canary's records of run ${lit!.key} (read ${r.readAt.slice(0, 10)}; saved in canary/review-records.json)${judged.length ? `, with the review's judgements of ${listed(judged)}` : ''}. Canary's research model grouped the studies into syntheses, an interim default in Canary: check that each grouping is one you stand behind.` : 'Canary gave none of the review\'s studies or syntheses, so the paper prints none.',
    changed.length ? `Syntheses whose inputs changed after they were made (${changed.length}), each marked so in the appendix. Make each again in Canary, or check that it still stands:\n${list(changed)}` : r.syntheses.length ? 'No synthesis uses an input that changed after it was made.' : '',
    proposals.length ? `Judgements proposed and not checked (${proposals.length}). The paper prints each as a proposal, never as the review's assessment, until a person decides it in Canary:\n${list(proposals)}` : '',
    r.lookAgain.length ? `What Canary asks you to look at again (${r.lookAgain.length}):\n${list(r.lookAgain)}` : '',
    r.unavailable.length ? `What Canary gave no answer for, in its words (an older Canary lacks a route, and a run may record none), so the paper prints the rest without it:\n${list(r.unavailable.map((u) => `${u.route}: ${u.reason}`))}` : '',
  ].filter(Boolean).join('\n\n')}\n`
}
