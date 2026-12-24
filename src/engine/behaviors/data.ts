// Measure, then argue, to the standard of the field. When the authors bring a
// dataset, the author plans its analysis (the field's conventions, the data
// preparation, and each analysis with its method, its uncertainty and the checks
// of its assumptions); a statistician from another family reviews the plan; the
// analyses run as real code on this machine, sealed off from the network; and the
// statistician reads what they gave against the plan, for what would break the
// paper, while the code can still be written again.
// Every number the paper states about the data is filled in from what that code
// printed, with its interval and its n; an analysis that did not run is never
// described. Without a Python and a sandbox, galley's built-in operations measure
// instead.
import { createHash } from 'node:crypto'
import { existsSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { connectionsPath, query, readConnections } from '../databases.js'
import { canSandbox, dependencyBatches, ensureAnalysisEnv, findingsTable, formatResult, runAnalysis, runPreparation, versions, type AnalysisResult, type AnalysisRun, type MissingEstimate } from '../analysis.js'
import { breakingRubric, confirmBreaking, REPORT_BREAKING } from '../findings.js'
import { analyze, datasetRows, dimsText, estimateText, preparedText, pValue, saveMaterials, type AnalysisSpec, type Material, type Measurement } from '../materials.js'
import { RateLimited } from '../models.js'
import { HOUSE } from '../prompts.js'
import type { Behavior } from '../scheduler.js'
import { arr, enm, nobj, nstr, obj, str } from '../schema.js'
import type { Category, PlannedAnalysis } from '../types.js'
import { briefBlock, live, seatFamily } from './common.js'

const OPS = ['count', 'mean', 'median', 'sd', 'min', 'max', 'quantile', 'share', 'proportion', 'group_count', 'group_mean', 'correlation', 'mean_difference'] as const
/** Analyses whose code one call writes: at full effort an elaborate analysis takes several minutes to write. */
const CODE_BATCH = 2

const datasetsOf = (paper: Parameters<Behavior['ready']>[0]) => (paper.config.materials ?? []).filter((m) => m.kind === 'dataset')
/** The databases a paper draws on: their extracts become its datasets. */
const databasesOf = (paper: Parameters<Behavior['ready']>[0]) => (paper.config.datasets ?? []).filter((u) => u.connection)
/** What a planned analysis may name as its data: a dataset, or a database it takes extracts from. */
const sourceIds = (paper: Parameters<Behavior['ready']>[0]) => [...datasetsOf(paper).map((d) => d.id), ...databasesOf(paper).map((u) => u.id)]

const PLAN_FIELDS = {
  field: str(), conventions: arr(str()), preparation: arr(str()),
  analyses: arr(obj({ id: str(), claims: arr(str()), question: str(), method: str(), uncertainty: str(), estimates: arr(obj({ what: str(), per: str() })), assumptions: arr(str()), checks: arr(str()), datasets: arr(str()) })),
}
const PLAN_SCHEMA = obj(PLAN_FIELDS)

export const planText = (plan: PlannedAnalysis[]) => plan.map((a) => `${a.id} (for ${a.claims.join(', ') || 'the paper'}, on ${a.datasets.join(', ')}): ${a.question}\n  method: ${a.method}\n  uncertainty: ${a.uncertainty}\n  estimates: ${(a.estimates ?? []).map((e, i) => `(${i + 1}) ${estimateText(e)}`).join('; ') || 'none named'}\n  assumptions: ${a.assumptions.join('; ') || 'none named'}\n  checks: ${a.checks.join('; ') || 'none named'}`).join('\n')

export function toPlan(reply: any, datasetIds: string[]): PlannedAnalysis[] {
  const listed = (reply.analyses ?? []).slice(0, 12)
  // An analysis without a valid id is numbered after the ids the reply gives, so it never takes one a later analysis has.
  const taken = new Set(listed.map((a: any) => a?.id).filter((id: unknown) => typeof id === 'string' && /^P\d+$/.test(id)))
  let next = 0
  const fresh = () => { do next++; while (taken.has(`P${next}`)); return `P${next}` }
  return listed.map((a: any) => ({
    id: /^P\d+$/.test(a.id) ? a.id : fresh(), claims: (a.claims ?? []).map(String), question: String(a.question ?? ''), method: String(a.method ?? ''),
    uncertainty: String(a.uncertainty ?? ''), estimates: (a.estimates ?? []).flatMap((e: any) => typeof e === 'string' ? (e ? [{ what: e, per: '' }] : []) : e?.what ? [{ what: String(e.what), per: String(e.per ?? '') }] : []), assumptions: (a.assumptions ?? []).map(String), checks: (a.checks ?? []).map(String),
    datasets: (a.datasets ?? []).map(String).filter((d: string) => datasetIds.includes(d)),
  })).filter((a: PlannedAnalysis) => a.question).filter((a: PlannedAnalysis, i: number, all: PlannedAnalysis[]) => all.findIndex((b) => b.id === a.id) === i)
}

/** A finding reports one of its analysis's planned estimates; what else an analysis computes belongs in a table. */
/** Analyses planned with estimates: their findings are held to them (a plan saved before estimates is not). */
const numbered = (items: PlannedAnalysis[]) => items.every((i) => i.estimates)

/**
 * What is wrong with a run's findings against its plan, if anything: each finding reports one of the planned estimates,
 * and an estimate of one number has one finding. Whatever else an analysis computes belongs in a table.
 */
export function findingsProblem(item: PlannedAnalysis, run: AnalysisRun): string {
  if (!run.ok || !item.estimates) return ''
  const k = item.estimates.length
  const stray = run.results.filter((r) => !Number.isInteger(r.estimate) || r.estimate! < 1 || r.estimate! > k)
  if (stray.length) return k
    ? `${stray.length} of its findings report none of its planned estimates, 1 to ${k} (for example ${stray.slice(0, 3).map((r) => r.name).join(', ')}): give each finding the number of the estimate it reports, and return what else the analysis computes as a table`
    : 'its plan names no estimates, so it reports no findings: return what it computes as tables'
  const crowded = item.estimates.flatMap((e, i) => !e.per && run.results.filter((r) => r.estimate === i + 1).length > 1 ? [i + 1] : [])
  return crowded.length ? `estimate ${crowded.join(', ')} ${crowded.length > 1 ? 'are each one number' : 'is one number'}, but several findings report ${crowded.length > 1 ? 'them' : 'it'}: return one finding for ${crowded.length > 1 ? 'each' : 'it'}, and what else the analysis computes as a table` : ''
}

/**
 * A family the plan gives for more groups than this is kept whole as a table. A finished paper has printed a table of
 * its own from a family over 80 groups, so a family of that size is still stated finding by finding.
 */
export const MAX_GROUPS = 100
/**
 * The most findings an analysis reports; what it prints past them is kept whole as a table. The furthest finding a
 * finished paper has cited stood 379th among its analysis's findings.
 */
export const MAX_FINDINGS = 400

/**
 * A run as the paper may cite it: a family planned for more than MAX_GROUPS groups, and the findings an analysis
 * prints past its first MAX_FINDINGS, are kept whole as tables in its folder (dir). Every seat sees what such a table
 * holds, never its rows, as with any table, and the estimates it holds count as given.
 */
export function asTables(item: PlannedAnalysis, run: AnalysisRun, dir: string): AnalysisRun {
  if (!run.ok) return run
  const groups = (k: number) => new Set(run.results.flatMap((r) => r.estimate === k && r.group ? [r.group] : [])).size
  const families = (item.estimates ?? []).flatMap((e, i) => e.per && groups(i + 1) > MAX_GROUPS ? [i + 1] : [])
  const tables = [...(run.tables ?? [])]
  let results = run.results
  for (const k of families) {
    tables.push(findingsTable(dir, `estimate ${k} by group`, `The findings of planned estimate (${k}) for each of its ${groups(k)} groups, kept whole as a table: a family over more than ${MAX_GROUPS} groups is not stated finding by finding.`, results.filter((r) => r.estimate === k)))
    results = results.filter((r) => r.estimate !== k)
  }
  if (results.length > MAX_FINDINGS) {
    // The cap falls on the families: the one finding of an estimate of one number is kept wherever the code printed it.
    const single = (r: AnalysisResult) => !!r.estimate && item.estimates?.[r.estimate - 1]?.per === ''
    let room = MAX_FINDINGS - results.filter(single).length
    const kept = new Set(results.filter((r) => single(r) || room-- > 0))
    tables.push(findingsTable(dir, `findings past ${MAX_FINDINGS}`, `The findings this analysis printed past its first ${MAX_FINDINGS}, kept whole as a table: an analysis states at most ${MAX_FINDINGS} findings.`, results.filter((r) => !kept.has(r))))
    results = results.filter((r) => kept.has(r))
  }
  return results === run.results ? run : { ...run, results, tables }
}

/** The planned estimates, or groups of one, a run did not give: the code's reason where it gave one. */
export function missingEstimates(item: PlannedAnalysis, run: AnalysisRun): MissingEstimate[] {
  const estimates = item.estimates ?? []
  const given = new Set([...run.results.map((r) => r.estimate), ...(run.tables ?? []).flatMap((t) => t.estimates ?? [])])
  // What the code said it could not give: an estimate of one number it gave has nothing missing, while a family can
  // miss some of its groups beside the ones it gave.
  const said = (run.missing ?? []).filter((m) => Number.isInteger(m.estimate) && m.estimate >= 1 && m.estimate <= estimates.length && (estimates[m.estimate - 1].per || !given.has(m.estimate)))
  const silent = estimates.flatMap((_, i) => given.has(i + 1) || said.some((m) => m.estimate === i + 1) ? [] : [{ estimate: i + 1, why: 'the code returned no finding for it' }])
  return [...said, ...silent].sort((x, y) => x.estimate - y.estimate)
}

/**
 * A run on a private dataset as the models and the paper may see it. A finding that rests on one observation is that
 * observation, which the dataset's profile never shows either: it is left out, and recorded as missing by its estimate,
 * never by its name or its group.
 */
export function withoutSingleObservations(run: AnalysisRun): AnalysisRun {
  const single = run.results.filter((r) => r.n === 1)
  if (!single.length) return run
  const counts = new Map<number, number>()
  for (const r of single) if (Number.isInteger(r.estimate)) counts.set(r.estimate!, (counts.get(r.estimate!) ?? 0) + 1)
  const why = (k: number) => `${k > 1 ? `${k} of its findings rest on one observation each` : 'a finding of it rests on one observation'} of a private dataset, which never leaves this machine`
  return { ...run, results: run.results.filter((r) => r.n !== 1), missing: [...(run.missing ?? []), ...[...counts].map(([estimate, k]) => ({ estimate, why: why(k) }))] }
}

/** What an analysis that ran gave, as a statistician reads it: its findings as the paper would state them, its checks, what it could not give and its tables. */
export function resultsText(item: PlannedAnalysis, run: AnalysisRun): string {
  const missing = missingEstimates(item, run)
  return [
    `Findings:\n${run.results.map((r) => `- ${r.estimate ? `(${r.estimate}) ` : ''}${formatResult(r).summary}`).join('\n') || '- none'}`,
    `Checks:\n${run.checks.map((c) => `- ${c.assumption}: ${c.holds ? 'holds' : 'does not hold'} (${c.method}${c.statistic !== undefined ? `, statistic ${Number(c.statistic.toPrecision(4))}` : ''}${c.p !== undefined ? `, p = ${pValue(c.p)}` : ''}). ${c.note}`).join('\n') || '- none'}`,
    missing.length ? `Planned estimates it did not give:\n${missing.map((m) => `- (${m.estimate}) ${item.estimates?.[m.estimate - 1]?.what ?? ''}${m.group ? `, ${m.group}` : ''}: ${m.why}`).join('\n')}` : '',
    // A table's levels show the statistician a setting a sweep left out, which its rows and columns alone would not.
    run.tables?.length ? `Tables, kept whole and never cited row by row:\n${run.tables.map((t) => `- ${t.name}: ${t.about} (${t.rows} rows${t.dims.length ? `, by ${dimsText(t.dims)}` : ''}; columns: ${t.columns.join(', ')})`).join('\n')}` : '',
  ].filter(Boolean).join('\n')
}

/**
 * What a statistician found reading an analysis's results: what another model confirmed would break the paper, how
 * many defects the statistician reported before that, and the plan's description where it is wrong about what ran.
 */
export interface Reading { defects: string[]; reported: number; described: Pick<PlannedAnalysis, 'method' | 'uncertainty' | 'assumptions' | 'checks'> | null }

/** What the results reading asks would break. */
const REPORTED = 'the paper that will report these results'

/**
 * A statistician from another family reads the analyses that ran against their plan, while their code can still be
 * written again: what in their results would break the paper, each confirmed by another model before anything is
 * written again for it, and where the plan describes something other than what ran.
 */
async function readResults(paper: Parameters<Behavior['ready']>[0], items: PlannedAnalysis[], runs: Record<string, AnalysisRun>, context: string): Promise<Record<string, Reading>> {
  const ran = items.filter((i) => runs[i.id]?.ok)
  if (!ran.length) return {}
  const target = `results:${ran.map((i) => i.id).join(',')}`
  const finder = { seat: 'checker', family: seatFamily(paper, 'checker') }
  const reply = await paper.ask<any>({
    behavior: 'analyze', target, seat: finder.seat, family: finder.family,
    prompt: `${HOUSE}

You are a statistician. The analyses below were planned, reviewed and have now run as code on the authors' data, and the paper is about to be planned on what they gave. Read each one's results against its plan now, while its code can still be written again, and ask of each thing you would raise one question: is it breaking?
${breakingRubric(REPORTED)}
Of the four, the results are read for two:
- 1, a number the paper would report from them that is false: an interval of the wrong kind, level or width, or one its method does not give (such as 0% to 100% put in place of one it could not compute); an interval on a number that is not estimated (an exact count, or a single observed instance); an n that is not the number of observations behind its number; a number its method cannot give; an assumption check whose verdict contradicts its own statistic, p or note; a reason for a missing estimate that the data contradicts;
- 2, a conclusion the paper would draw from them that they do not support: a result that departs from a sound plan, or rests on a check that does not hold, in a way that changes what it shows.
${REPORT_BREAKING}
For each analysis give its id and:
- defects: each breaking defect, with category (1 or 2), quote (the finding, check or table below that it concerns, copied exactly as it is printed), evidence (the words that show it is wrong, copied exactly: the line of the plan, or the code's own output) and problem (what is wrong and what would be right, in one sentence). An empty list is the expected answer for a sound analysis.
- described: null when the plan describes what ran. Where the code did right but the plan's description is wrong about what ran (its method, its uncertainty, its assumptions or its checks, or a guess about the data that the results settle otherwise), give the method, uncertainty, assumptions and checks as they should stand, so that the paper's methods say what ran.

${context}

${ran.map((i) => `${planText([i])}\nWhat it gave:\n${resultsText(i, runs[i.id])}`).join('\n\n')}

${briefBlock(paper)}`,
    schema: obj({ analyses: arr(obj({ id: str(), defects: arr(obj({ category: enm(['1', '2']), quote: str(), evidence: str(), problem: str() })), described: nobj({ method: str(), uncertainty: str(), assumptions: arr(str()), checks: arr(str()) }) })) }),
  })
  const read: any[] = (reply.analyses ?? []).filter((x: any) => ran.some((i) => i.id === x.id))
  // Each defect names its analysis, so the notes of what was confirmed or dropped say which analysis it is in.
  const found = read.flatMap((x) => (x.defects ?? []).filter((d: any) => d?.problem).map((d: any) => ({
    id: String(x.id), category: Number(d.category) as Category, quote: String(d.quote ?? ''), evidence: String(d.evidence ?? ''), said: String(d.problem), problem: `${x.id}: ${d.problem}`,
  })))
  // Nothing is written again for what the statistician found until a model other than theirs and the author's
  // confirms it. A confirmation that cannot be had confirms nothing, so nothing is changed, and the authors are told.
  let confirmed: typeof found = []
  try { confirmed = await confirmBreaking(paper, { behavior: 'analyze', target: `${target}:confirm`, finder, paper: REPORTED }, found) } catch (error) {
    // A provider's limit outlasting every wait ends the run as anywhere else; only a failed confirmation is noted here.
    if (error instanceof RateLimited) throw error
    paper.note('analyze', `No model could confirm what a statistician found in what ${[...new Set(found.map((d) => d.id))].join(', ')} gave (${(error as Error).message.slice(0, 300)}), so nothing was changed for it: ${found.map((d) => d.problem).join(' ')}`, true)
  }
  return Object.fromEntries(read.map((x) => [x.id, {
    defects: confirmed.filter((d) => d.id === x.id).map((d) => `${d.said} (on "${d.quote}"; evidence: "${d.evidence}")`),
    reported: found.filter((d) => d.id === x.id).length,
    described: x.described?.method ? { method: String(x.described.method), uncertainty: String(x.described.uncertainty ?? ''), assumptions: (x.described.assumptions ?? []).map(String), checks: (x.described.checks ?? []).map(String) } : null,
  }]))
}

/** The analyses the claims need, planned by the author to the standard of the data's field. */
export const planAnalysis: Behavior = {
  id: 'analysis-plan', stage: 'truth', improver: true, title: 'Plan the analysis',
  ready: (paper) => {
    const s = paper.state
    const datasets = datasetsOf(paper)
    if (!live(paper) || !s.brief?.hasSubject || (!datasets.length && !databasesOf(paper).length) || s.plan || s.measurements || s.analysis) return []
    // The analyses serve the chosen direction, so they wait for it.
    if (s.directions.length && !s.selectedDirection && !paper.config.off.includes('select-direction')) return []
    if (!paper.isSettled('review-idea:seed') && !paper.config.off.includes('review-idea')) return []
    return [{
      key: 'analysis-plan:data', label: `the analysis of ${datasets.map((d) => d.name).join(', ')}`,
      run: async () => {
        const reply = await paper.ask<any>({
          behavior: 'analysis-plan', target: 'data', seat: 'author', family: seatFamily(paper, 'author'),
          prompt: `${HOUSE}

You are the author. Before the argument is planned, plan the analysis of the authors' data to the standard of its field. Nothing has been computed yet; plan, do not report.
- field: the research field the analysis belongs to; conventions: that field's own requirements for preparing, analysing and reporting data like this (the standards, guidelines or established practices it follows), each as one sentence.
- preparation: the steps that make the data analysable as the field requires (units, which observations are valid, how groups are formed), each with its reason.
- analyses, at most 12, with ids P1, P2 …: what the claims need, including what could contradict them. Start with the descriptive statistics of each dataset and each group the claims compare: n, missing values, centre, spread and the quantiles the claims use. For each analysis give claims (the ids of the seed claims it serves), question, method (the estimator or test), uncertainty (how its confidence interval or test is computed, by a method valid for this data: for example a distribution-free interval for a quantile, or a block bootstrap when successive observations may be dependent), estimates (what it reports, each with what: a number a sentence of the paper states with its n and interval, and per: empty when it is one number, or the groups it is given for when it is a family, such as "each series" or "each of the deadlines 0.5, 1, 2 and 5 s"; a sweep over settings, or a curve, reports what answers its question about them, such as where the outcome crosses a target or how far each setting moves it, and keeps the full grid or curve whole as a table, which the evidence package holds and the paper never cites row by row), assumptions (what the method assumes), checks (how each assumption is checked on this data) and datasets (their ids).
Plan only what the datasets can answer.${databasesOf(paper).length ? ` A DATABASE among the materials gives its data as extracts: name it (its id) among an analysis's datasets, and plan what can be computed from tables aggregated in the database (counts, sums, quantiles, bars by time), since its largest tables hold far more rows than an analysis can take in. The extracts are written next, from this plan.` : ''}

${briefBlock(paper, { fullSchema: true })}

Claims in the seed:
${s.claims.map((c) => `- ${c.id} [${c.kind}] ${c.text}`).join('\n')}`,
          schema: PLAN_SCHEMA,
        })
        s.analysis = { field: String(reply.field ?? ''), conventions: (reply.conventions ?? []).map(String), preparation: (reply.preparation ?? []).map(String), plan: toPlan(reply, sourceIds(paper)), mode: 'code' }
        paper.save()
      },
      skip: () => { paper.state.analysis = { field: '', conventions: [], preparation: [], plan: [], mode: 'operations' } },
    }]
  },
}

/** A statistician from another family holds the plan to the field's standard before anything runs. */
export const reviewAnalysisPlan: Behavior = {
  id: 'analysis-review', stage: 'truth', improver: true, title: 'Review the analysis plan',
  ready: (paper) => {
    const a = paper.state.analysis
    if (!live(paper) || !a || a.reviewed || paper.state.measurements || !a.plan.length) return []
    return [{
      key: 'analysis-review:data', label: 'the analysis plan, by a statistician',
      run: async () => {
        const family = seatFamily(paper, 'checker')
        const reply = await paper.ask<any>({
          behavior: 'analysis-review', target: 'data', seat: 'checker', family,
          prompt: `${HOUSE}

You are a statistician reviewing the analysis plan below before any analysis runs, for a paper in ${a.field || 'its field'}. Hold it to the standard of that field and of sound statistical practice:
- add the field's own requirements for preparing, analysing and reporting such data that the plan misses;
- every estimate the paper will state needs its n and its uncertainty, computed by a method valid for this data (dependence between successive observations, small samples, heavy tails, several comparisons at once);
- each analysis's estimates are what the paper will report from it: they must answer its question, each one number (per empty) or a family given for named groups (per names them), as a sentence states them; the cells of a sweep and the points of a curve are not estimates, since the analysis keeps them whole as a table;
- every method's assumptions need a check on this data, and the plan must say what follows if a check fails;
- reshape or remove anything the datasets cannot answer, and anything that would let the paper claim more than the data supports.
Return the plan as it should run (every analysis, revised, with the same fields), the conventions and preparation as they should stand, and notes: what you changed and why, one sentence each.

The field's conventions, as the author named them:
${a.conventions.map((c) => `- ${c}`).join('\n') || '- none named'}
Preparation:
${a.preparation.map((p) => `- ${p}`).join('\n') || '- none named'}
The plan:
${planText(a.plan)}

${briefBlock(paper, { fullSchema: true })}`,
          schema: obj({ ...PLAN_FIELDS, notes: arr(str()) }),
        })
        const revised = toPlan(reply, sourceIds(paper))
        if (revised.length) a.plan = revised
        if (reply.conventions?.length) a.conventions = reply.conventions.map(String)
        if (reply.preparation?.length) a.preparation = reply.preparation.map(String)
        if (reply.field) a.field = String(reply.field)
        a.reviewed = { family, notes: (reply.notes ?? []).map(String) }
        paper.note('analysis-review', `The analysis plan was reviewed by a statistician (${family}): ${a.reviewed.notes.join(' ') || 'no changes'}`, true)
        paper.save()
      },
      // An unreviewed plan still runs; the sign-off sheet says it was not reviewed.
      skip: () => { if (paper.state.analysis) paper.state.analysis.reviewed = { family: seatFamily(paper, 'checker'), notes: ['the review could not run'] } },
    }]
  },
}

/** Extracts per call to the database's author, and how many may be taken. */
const MAX_EXTRACTS = 12

/** SQL an extract may run: one statement that reads; the limits it runs under are galley's, never the query's own. */
function extractProblem(sql: string): string | null {
  const text = sql.trim().replace(/;\s*$/, '')
  if (!/^(SELECT|WITH)\b/i.test(text)) return 'an extract is one SELECT (or WITH … SELECT) statement'
  if (/;/.test(text)) return 'an extract is one statement'
  if (/\bSETTINGS\b/i.test(text)) return 'an extract may not set its own settings; galley sets the limits'
  if (/\bFORMAT\b\s+\w+\s*$/i.test(text)) return 'an extract does not name a format; galley reads it as CSV'
  return null
}

/**
 * The extracts the reviewed plan needs from a database: the author writes each as a read-only ClickHouse query that
 * aggregates in the database, galley runs it under its limits, and each table it returns becomes a private dataset
 * the shared preparation and the analyses start from. The queries go into the evidence package, so anyone with access
 * to the database can extract them again.
 */
export const extractData: Behavior = {
  id: 'extract-data', stage: 'truth', improver: true, title: 'Extract from the database',
  ready: (paper) => {
    const s = paper.state
    const databases = databasesOf(paper)
    if (!live(paper) || !databases.length || s.plan || s.measurements) return []
    if (!s.analysis || (s.analysis.plan.length && !s.analysis.reviewed) || s.analysis.extracts) return []
    return [{
      key: 'extract-data:data', label: `extracts from ${databases.map((d) => d.name).join(', ')}`,
      run: async () => {
        const a = s.analysis!
        const write = async (errors: Record<string, string> = {}, done: string[] = []) => (await paper.ask<any>({
          behavior: 'extract-data', target: Object.keys(errors).join(',') || 'data', seat: 'author', family: seatFamily(paper, 'author'),
          prompt: `${HOUSE}

Write the extracts the planned analyses below need from the database, each as one read-only ClickHouse query: one SELECT (or WITH … SELECT) statement, no SETTINGS, no FORMAT. Aggregate in the database (counts, sums, quantiles, bars by time, samples drawn by a stated rule) and never pull the raw rows of a large table: an extract returns at most 1,000,000 rows and runs under a time limit. Give each an id (E1, E2 …), the database it reads (its id), purpose (what the analyses use it for, and which ones) and sql. Use only the tables and columns the schema gives. At most ${MAX_EXTRACTS}.
${Object.keys(errors).length ? `\nThese extracts failed; give each again, fixed, with the same id:\n${Object.entries(errors).map(([id, e]) => `${id}: ${e}`).join('\n')}\n${done.length ? `These already ran and stay as they are: ${done.join(', ')}.\n` : ''}` : ''}
The field and its conventions: ${a.field}. ${a.conventions.join(' ')}
The planned analyses:
${planText(a.plan)}

${briefBlock(paper, { fullSchema: true })}`,
          schema: obj({ extracts: arr(obj({ id: str(), database: str(), purpose: str(), sql: str() })) }),
        })).extracts ?? []
        const extracts: NonNullable<typeof a.extracts> = []
        const runOne = async (e: any) => {
          // A database the paper does not have is never read in its stead: with several, the extract is written again
          // naming one of them; with only one, there is no other it can mean.
          const all = databasesOf(paper)
          const unit = all.find((u) => u.id === e.database) ?? (all.length === 1 ? all[0] : undefined)
          const id = /^E\d+$/.test(e.id) ? e.id : `E${extracts.length + 1}`
          const record = { id, database: unit?.id ?? String(e.database ?? ''), purpose: String(e.purpose ?? ''), sql: String(e.sql ?? '').trim(), ok: false } as NonNullable<typeof a.extracts>[number]
          if (!unit) return { ...record, error: `it names the database "${record.database}", which this paper does not have; name one of ${all.map((u) => u.id).join(', ')}` }
          const problem = extractProblem(record.sql)
          if (problem) return { ...record, error: problem }
          const connection = readConnections().find((c) => c.name === unit.connection)
          if (!connection) return { ...record, error: `the connection "${unit.connection}" is not in ${connectionsPath()} on this machine` }
          const started = Date.now()
          try {
            const csv = await query(connection, unit.database!, record.sql)
            const rows = Math.max(0, csv.trim().split('\n').length - 1)
            if (!rows) return { ...record, error: 'it returned no rows', ms: Date.now() - started }
            const materialId = `M${(paper.config.materials ?? []).length + 1}`
            const file = join('materials', `${materialId}-${unit.id}-${id}.csv`)
            writeFileSync(paper.path(file), csv)
            const material: Material = { id: materialId, kind: 'dataset', name: `${unit.name} › ${id}: ${record.purpose.slice(0, 80)}`, file, private: unit.private, dataset: unit.id }
            paper.config.materials = [...(paper.config.materials ?? []), material]
            unit.materials.push(materialId)
            return { ...record, ok: true, rows, material: materialId, sha256: createHash('sha256').update(csv).digest('hex'), ms: Date.now() - started }
          } catch (error) {
            return { ...record, error: (error as Error).message.slice(0, 600), ms: Date.now() - started }
          }
        }
        for (const e of (await write()).slice(0, MAX_EXTRACTS)) extracts.push(await runOne(e))
        // What failed is written again once, with its error.
        const failed = extracts.filter((e) => !e.ok)
        if (failed.length) {
          const again = await write(Object.fromEntries(failed.map((e) => [e.id, e.error ?? 'it did not run'])), extracts.filter((e) => e.ok).map((e) => e.id))
          for (const e of again) {
            const at = extracts.findIndex((x) => x.id === e.id && !x.ok)
            if (at >= 0) extracts[at] = await runOne(e)
          }
        }
        a.extracts = extracts
        saveMaterials(paper)
        const missing = extracts.filter((e) => !e.ok)
        if (missing.length) paper.note('extract-data', `Extracts that could not be taken from the database, so no analysis rests on them: ${missing.map((e) => `${e.id} (${e.purpose}): ${e.error}`).join('; ')}`, true)
        paper.journal({ event: 'extracted', extracts: extracts.length, rows: extracts.reduce((n, e) => n + (e.rows ?? 0), 0), failed: missing.map((e) => e.id) })
        paper.save()
      },
      // Without extracts the analyses have nothing from the database; they run on the rest of the data, if any.
      skip: () => { if (paper.state.analysis) paper.state.analysis.extracts = [] },
    }]
  },
}

export const analyzeData: Behavior = {
  id: 'analyze', stage: 'truth', improver: true, title: 'Measure the data',
  ready: (paper) => {
    const s = paper.state
    const datasets = datasetsOf(paper)
    if (!live(paper) || (!datasets.length && !databasesOf(paper).length) || s.plan || s.measurements) return []
    if (!s.analysis || (s.analysis.plan.length && !s.analysis.reviewed)) return []
    // A database's extracts come first: they are the data the analyses run on.
    if (databasesOf(paper).length && !s.analysis.extracts) return []
    return [{
      key: 'analyze:data', label: `analyses of ${datasets.map((d) => d.name).join(', ')}`,
      run: async () => {
        const a = s.analysis!
        // A database none of whose extracts could be taken leaves nothing to measure: every planned analysis is recorded
        // as not computed, so none is described, and the plan goes on from the rest of the paper.
        if (!datasets.length) {
          a.notComputed = a.plan.map((p) => ({ id: p.id, question: p.question, why: 'there was no data to run it on: no extract could be taken from the database' }))
          s.measurements = {}
          if (a.plan.length) paper.note('analyze', `No extract could be taken from the database, so none of the planned analyses was computed: ${a.plan.map((p) => p.id).join(', ')}`, true)
          paper.save()
          return
        }
        const python = a.plan.length && canSandbox() ? await ensureAnalysisEnv((line) => paper.say(`… analyze: ${line}`)) : null
        if (!python) {
          a.mode = 'operations'
          if (a.plan.length) paper.note('analyze', canSandbox() ? 'No Python with numpy, scipy, pandas and statsmodels could be had, so the data was measured with galley\'s built-in operations.' : 'This machine cannot run code sealed off from the network, so the data was measured with galley\'s built-in operations.', true)
          s.measurements = await measureWithOperations(paper)
          paper.save()
          return
        }
        a.mode = 'code'
        a.environment = await versions(python)
        const data = Object.fromEntries(datasets.map((d) => [d.id, paper.path(d.file!)]))
        const hidden = datasets.some((d) => d.private)
        const ids = datasets.map((d) => d.id).join(', ')
        const context = `The field and its conventions: ${a.field}. ${a.conventions.join(' ')}\nPreparation:\n${a.preparation.map((p) => `- ${p}`).join('\n') || '- none'}`

        // The shared preparation, written once and checked before any analysis builds on it: every analysis then starts
        // from the same prepared data and uses the same methods for what several of them share.
        const writePrep = async (error = '') => String((await paper.ask<any>({
          behavior: 'analyze', target: 'preparation', seat: 'author', family: seatFamily(paper, 'author'),
          prompt: `${HOUSE}

Write the shared preparation for the analyses of the authors' data, in Python: the code every planned analysis below will start from, so they all use the same data and the same methods.
- def prepare(data): data maps dataset ids (${ids}) to pandas DataFrames with the columns the profiles give. Apply the preparation steps as the plan states them, and return a dict: the prepared tables and series the analyses need, under clear names, and "report": {"steps": [{"step", "rows_before", "rows_after", "note"}], "definitions": [one sentence each: the definitions and choices every analysis shares, such as how a trial counts as on time, or how the error rate is split across a family of estimates]}. Report every exclusion with its count.
- Define, beside prepare, the methods several analyses share (for example an interval for a quantile, a block bootstrap, the error-rate split), so each analysis calls them instead of writing its own.
Import only numpy, scipy, pandas and statsmodels; read no files, use no network, draw nothing. Never write a number from the profiles into the code. Where the data cannot establish a preparation step (a column it lacks), skip that step and say so in its note.

${context}

The planned analyses it serves:
${planText(a.plan)}
${error ? `\nThe last version failed when it ran; fix it:\n${error}` : ''}

${briefBlock(paper)}`,
          schema: obj({ code: str() }),
        })).code ?? '')
        let prep = ''
        let prepared: Awaited<ReturnType<typeof runPreparation>> = { ok: false, error: 'not written' }
        for (let i = 0; i < 2 && !prepared.ok; i++) {
          try { prep = await writePrep(i ? prepared.error : '') } catch (error) { if (error instanceof RateLimited) throw error; prepared = { ok: false, error: (error as Error).message.slice(0, 300) }; continue }
          prepared = prep ? await runPreparation(python, paper.path('analysis', 'preparation'), prep, data) : { ok: false, error: 'no code was written' }
          // A preparation that reports none of the steps the plan names has not been checked, so no analysis builds on it.
          if (prepared.ok && a.preparation.length && !prepared.report?.steps.length) prepared = { ok: false, error: `prepare() reported none of the ${a.preparation.length} preparation steps the plan names: report each step it applied, with the rows before and after it` }
        }
        a.prepare = { ok: prepared.ok, code: prep, ...(prepared.report ? { report: prepared.report } : {}), ...(prepared.error ? { error: prepared.error } : {}) }
        if (!prepared.ok) { prep = ''; paper.note('analyze', `The shared preparation did not run (${(prepared.error ?? '').split('\n').at(-1)}), so each analysis prepares its own data.`, true) }

        const write = async (items: PlannedAnalysis[], errors: Record<string, string> = {}) => (await paper.ask<any>({
          behavior: 'analyze', target: items.map((i) => i.id).join(','), seat: 'author', family: seatFamily(paper, 'author'),
          prompt: `${HOUSE}

Write the Python for each planned analysis below, exactly as the plan says. ${prep ? `Each is a function def run(prepared, data): prepared is what the shared preparation below returned, and data maps dataset ids (${ids}) to the raw DataFrames. Start from prepared and call the shared methods; never redefine them, and never prepare the data again.` : `Each is a function def run(data): where data maps dataset ids (${ids}) to pandas DataFrames with the columns the profiles give. Apply the preparation steps first.`} Import only numpy, scipy, pandas and statsmodels; read no files, use no network, draw nothing. Return {"findings": [...], "tables": [...],${numbered(items) ? ' "missing": [...],' : ''} "checks": [...]}:
- findings: ${numbered(items) ? `what the analysis's planned estimates call for, and nothing else: one finding for an estimate of one number, and one for each group of an estimate given per group. Each finding: estimate (the number of the planned estimate it reports), group (for an estimate given per group: the group it is for), name` : 'each number the analysis computes that the paper may state. Each finding: name'} (short, unique within the analysis), value (a number computed from the data), unit ("share" for a proportion between 0 and 1, otherwise the unit), n (the observations behind it), count (for a share: how many met it), ci_low, ci_high, ci_level (the interval the plan asks for, computed by the method it names) and method (one plain sentence);
- tables: everything else the analysis computes that a reader may want whole, such as the full grid of a sweep or a curve at every point. Each table: name, about (one sentence: what it holds), dims (the columns that place a row: the settings or groups) and rows (a pandas DataFrame, or a list of dicts). Tables are kept whole in the evidence package; the paper cites only the findings;
${numbered(items) ? '- missing: each planned estimate, or group of one, the data cannot give: estimate (its number), group (for a group of an estimate given per group) and why;\n' : ''}- each check: assumption, method, statistic, p, holds (true or false) and note (what follows for the analysis).
Never write a number from the profiles into the code, and never return a finding or a table the code did not compute from the data.

${context}
${prep ? `\nTHE SHARED PREPARATION AND METHODS (already written, run before each analysis):\n\`\`\`python\n${prep}\n\`\`\`\nIts report: ${JSON.stringify(a.prepare?.report ?? {})}\n` : ''}
${planText(items)}
${Object.keys(errors).some((id) => errors[id]) ? `\nThese analyses failed when they ran, or what they gave was found wrong; fix each:\n${Object.entries(errors).filter(([, e]) => e).map(([id, e]) => `${id}: ${e}`).join('\n')}` : ''}

${briefBlock(paper)}`,
          schema: obj({ analyses: arr(obj({ id: str(), code: str() })) }),
        })).analyses ?? []
        type Ran = AnalysisRun & { code: string; attempts: number; defects?: string[] }
        const runs: Record<string, Ran> = {}
        // What a statistician sent back, as it first ran, with its folder kept aside from the code written again: it
        // stands, with what was found, if that code does not run or what it gives cannot be read. It is never run again,
        // since a fresh run of the same code may give results other than the ones that were read.
        const sentBack: Record<string, Ran> = {}
        const aside = (id: string) => paper.path('analysis', `${id}.first`)
        // The analyses a statistician read again once their code was written again.
        const reread = new Set<string>()
        const reading = `${context}${preparedText(a.prepare) ? `\nThe shared preparation every analysis started from, as it ran:\n${preparedText(a.prepare)}` : ''}`
        // A statistician reads what ran against its plan while the code can still be written again: what another model
        // confirms would break the paper goes back through the one rewrite every analysis has, and what it confirms in
        // the last reading stays on the record. A statistician who cannot be reached, past every wait for a provider's
        // limits, or whose reply leaves an analysis out, leaves it unread, and the authors are told: what already ran is
        // never thrown away for want of a reading.
        const read = async (group: PlannedAnalysis[], last: boolean) => {
          let readings: Record<string, Reading> = {}
          let why = 'the reply left it out'
          try { readings = await readResults(paper, group, runs, reading) } catch (error) { why = (error as Error).message.slice(0, 300) }
          const unread: string[] = []
          for (const item of group) {
            const run = runs[item.id]
            const found = readings[item.id]
            if (!run?.ok) continue
            if (!found) { unread.push(item.id); continue }
            if (last) reread.add(item.id)
            // The methods are written from the plan, so the plan says what ran.
            if (found.described) Object.assign(item, found.described)
            if (!found.defects.length) continue
            if (last) { run.defects = found.defects; continue }
            sentBack[item.id] = { ...run, defects: found.defects }
            rmSync(aside(item.id), { recursive: true, force: true })
            if (existsSync(paper.path('analysis', item.id))) renameSync(paper.path('analysis', item.id), aside(item.id))
            runs[item.id] = { ...run, ok: false, error: `it ran, but a statistician reading what it gave against its plan found it wrong: ${found.defects.map((d, i) => `(${i + 1}) ${d}`).join(' ')}` }
          }
          if (unread.length) paper.note('analyze', `No statistician could read what ${unread.join(', ')} gave${last ? ' when written again' : ''}: ${why}`, true)
          const counts = (n: (r: Reading) => number) => Object.fromEntries(Object.entries(readings).filter(([, r]) => n(r)).map(([id, r]) => [id, n(r)]))
          if (Object.keys(readings).length) paper.journal({ event: 'results-read', analyses: Object.keys(readings), reported: counts((r) => r.reported), defects: counts((r) => r.defects.length), described: Object.keys(readings).filter((id) => readings[id].described), last })
        }
        // Analyses that build on one another are written together; the rest a few to a call, side by side.
        const attempt = async (items: PlannedAnalysis[], errors?: Record<string, string>) => {
          await Promise.all(dependencyBatches(items, CODE_BATCH, CODE_BATCH + 1).map(async (group) => {
            let codes: any[] = []
            let why = 'no code was written for it'
            try { codes = await write(group, errors ? Object.fromEntries(group.map((g) => [g.id, errors[g.id] ?? ''])) : {}) } catch (error) {
              // A provider limit is waited out by the scheduler; any other failure of the call is this group's, and its analyses try again.
              if (error instanceof RateLimited) throw error
              why = `the code could not be written: ${(error as Error).message.slice(0, 300)}`
            }
            for (const item of group) {
              const code = String(codes.find((c: any) => c.id === item.id)?.code ?? '')
              const executed: AnalysisRun = code ? await runAnalysis(python, paper.path('analysis', item.id), code, data, prep) : { ok: false, results: [], checks: [], error: why, ms: 0 }
              // Every analysis is given every dataset, so a private one among them keeps its single observations from
              // every seat, the checker's included.
              const ran = hidden ? withoutSingleObservations(executed) : executed
              // Findings are held to the plan; a run whose findings are not is written again, with what is wrong. What no
              // paper states finding by finding is then kept whole as a table, before any seat reads the run.
              const problem = findingsProblem(item, ran)
              const run = problem ? { ...ran, ok: false, error: problem } : asTables(item, ran, paper.path('analysis', item.id))
              runs[item.id] = { ...run, code, attempts: (runs[item.id]?.attempts ?? 0) + 1 }
            }
            await read(group, !!errors)
          }))
        }
        await attempt(a.plan)
        // What failed, or was found wrong, is written again once, with what was wrong.
        const failed = a.plan.filter((p) => !runs[p.id]?.ok)
        if (failed.length) await attempt(failed, Object.fromEntries(failed.map((p) => [p.id, runs[p.id]?.error ?? 'it did not run'])))
        // A run sent back whose code, written again, did not run, or gave what no statistician could read, stands as it
        // first ran, with what was found wrong in it: its own results, and its script and tables back in its folder.
        for (const [id, first] of Object.entries(sentBack)) {
          if (runs[id]?.ok && reread.has(id)) { rmSync(aside(id), { recursive: true, force: true }); continue }
          rmSync(paper.path('analysis', id), { recursive: true, force: true })
          if (existsSync(aside(id))) renameSync(aside(id), paper.path('analysis', id))
          runs[id] = { ...first, attempts: runs[id]?.attempts ?? first.attempts }
        }
        // A planned estimate with no finding is recorded as missing, with the code's reason where it gave one.
        for (const p of a.plan) if (runs[p.id]?.ok) runs[p.id].missing = missingEstimates(p, runs[p.id])
        a.runs = Object.fromEntries(Object.entries(runs).map(([id, r]) => [id, {
          // A run that did not hold is not computed: nothing it returned is a result.
          ok: r.ok, code: r.code, results: r.ok ? r.results : [], checks: r.ok ? r.checks : [],
          tables: r.ok ? (r.tables ?? []).map((t) => ({ ...t, file: `analysis/${id}/${t.file}` })) : [], missing: r.ok ? r.missing ?? [] : [],
          ...(r.ok && r.defects?.length ? { defects: r.defects } : {}),
          error: r.error, attempts: r.attempts, ms: r.ms,
        }]))
        a.notComputed = a.plan.filter((p) => !runs[p.id]?.ok).map((p) => ({ id: p.id, question: p.question, why: runs[p.id]?.error ?? 'it did not run' }))
        // Every finding becomes a measurement the text can cite by its placeholder; the tables stay whole in their files.
        const measurements: Record<string, Measurement> = {}
        let k = 0
        for (const p of a.plan) {
          for (const r of runs[p.id]?.ok ? runs[p.id].results : []) {
            const id = `A${++k}`
            const shown = formatResult(r)
            measurements[id] = { id, analysis: p.id, name: r.name, ...(r.estimate ? { estimate: r.estimate } : {}), value: shown.value, ...(shown.ci ? { ci: shown.ci } : {}), summary: `${p.id} ${shown.summary}`, n: r.n ?? 0 }
          }
        }
        s.measurements = measurements
        const missed = a.plan.flatMap((p) => (a.runs?.[p.id]?.missing ?? []).map((m) => `${p.id} (${m.estimate}) ${p.estimates?.[m.estimate - 1]?.what ?? ''}${m.group ? `, ${m.group}` : ''}: ${m.why}`))
        if (missed.length) paper.note('analyze', `Estimates planned but not computed, so never reported as results: ${missed.join('; ')}`, true)
        if (a.notComputed.length) paper.note('analyze', `Planned but not computed, so never described in the paper: ${a.notComputed.map((n) => `${n.id} (${n.question}): ${n.why.split('\n').at(-1)}`).join('; ')}`, true)
        const wrong = a.plan.filter((p) => a.runs?.[p.id]?.defects?.length)
        if (wrong.length) paper.note('analyze', `What a statistician found wrong in the results that the code, written again, did not put right, so the paper rests nothing on it: ${wrong.map((p) => `${p.id}: ${a.runs![p.id].defects!.join(' ')}`).join('; ')}`, true)
        paper.journal({ event: 'measured', behavior: 'analyze', mode: 'code', analyses: a.plan.length, results: k, tables: Object.values(a.runs).reduce((n, r) => n + (r.tables?.length ?? 0), 0), failed: a.notComputed.map((n) => n.id) })
        paper.save()
      },
      // Without measurements the plan rests on the profiles alone.
      skip: () => { paper.state.measurements = {} },
    }]
  },
}

/** galley's built-in operations, for a machine that cannot run analysis code sealed off. */
async function measureWithOperations(paper: Parameters<Behavior['ready']>[0]): Promise<Record<string, Measurement>> {
  const s = paper.state
  const datasets = datasetsOf(paper)
  const reply = await paper.ask<any>({
    behavior: 'analyze', target: 'data', seat: 'author', family: seatFamily(paper, 'author'),
    prompt: `${HOUSE}

You are the author. Before the argument is planned, name the analyses of the authors' datasets that the paper needs: the measurements its claims will rest on. Galley computes each one on the authors' machine, and the plan is made from the results. Ask for what tests the seed's claims in the chosen direction, including what could contradict them. Use only these operations:
- count: rows.
- mean, median, sd, min, max: of a numeric column.
- quantile: the value of a numeric column at a probability given in value (0.95 for the 95th percentile, 0.99, 0.999).
- share: the share of a numeric column's values that meet the threshold in value (<700, <=1300, >2000).
- proportion: share of rows where column equals value.
- group_count: rows per value of by.
- group_mean: mean of column per value of by.
- correlation: Pearson r between column and column2, with n and p.
- mean_difference: mean of column in group A minus group B, where by splits the rows and value is "A|B"; Welch's t, df and p.
where, when given, keeps only the rows where column compares to value (op eq, ne, gt, lt, or in with values joined by |). Use column names exactly as the profile gives them. At most 12 analyses, with ids A1, A2 …; say in why which claim each one serves.
${s.analysis?.plan.length ? `\nThe analysis plan, which these operations should follow as far as they can:\n${planText(s.analysis.plan)}\n` : ''}
${briefBlock(paper)}

Claims in the seed:
${s.claims.map((c) => `- ${c.id} [${c.kind}] ${c.text}`).join('\n')}`,
    schema: obj({ analyses: arr(obj({
      id: str(), dataset: str(), op: enm(OPS), column: nstr(), column2: nstr(), by: nstr(), value: nstr(),
      where: nobj({ column: str(), op: enm(['eq', 'ne', 'gt', 'lt', 'in']), value: str() }), why: str(),
    })) }),
  })
  const measurements: Record<string, Measurement> = {}
  for (const [i, a] of (reply.analyses ?? []).slice(0, 12).entries()) {
    const id = /^A\d+$/.test(a.id) && !measurements[a.id] ? a.id : `A${i + 1}`
    const dataset = datasets.find((d) => d.id === a.dataset || d.name === a.dataset) ?? datasets[0]
    const spec: AnalysisSpec = { id, dataset: dataset.id, op: a.op, column: a.column, column2: a.column2, by: a.by, value: a.value, where: a.where }
    measurements[id] = analyze(datasetRows(paper, dataset), spec, dataset.private)
  }
  paper.journal({ event: 'measured', behavior: 'analyze', mode: 'operations', count: Object.keys(measurements).length, failed: Object.values(measurements).filter((m) => m.error).map((m) => m.id) })
  return measurements
}
