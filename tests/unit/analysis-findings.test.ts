// An analysis reports the estimates its plan named, as findings; whatever else
// it computes is written whole as a table. Every seat sees the findings and what
// each table holds, never the table's rows, so what a seat knows of an analysis
// does not depend on how large it is.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { canSandbox, formatResult, readRun, type AnalysisRun } from '../../src/engine/analysis.js'
import { analyzeData, asTables, findingsProblem, MAX_FINDINGS, MAX_GROUPS, missingEstimates, resultsText, toPlan, withoutSingleObservations } from '../../src/engine/behaviors/data.js'
import { chartCatalog, panelRows } from '../../src/engine/charts.js'
import { addDatasets, measurementsBlock } from '../../src/engine/materials.js'
import { RateLimited } from '../../src/engine/models.js'
import { Paper } from '../../src/engine/paper.js'
import { writeAnalysisPackage } from '../../src/engine/render.js'
import type { PlannedAnalysis } from '../../src/engine/types.js'

let dir = ''
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

const P1: PlannedAnalysis = {
  id: 'P1', claims: [], question: 'How long are the delays of each series?', method: 'sample quantiles', uncertainty: 'none',
  estimates: [{ what: 'the median delay', per: 'each series' }, { what: 'the 99.9th percentile of the delays', per: 'each series' }], assumptions: [], checks: [], datasets: ['M1'],
}
const finding = (name: string, estimate?: number) => ({ name, value: 124.5, unit: 'ms', n: 200, method: 'sample quantile', ...(estimate ? { estimate } : {}) })
const ran = (results: AnalysisRun['results'], missing: AnalysisRun['missing'] = []): AnalysisRun => ({ ok: true, results, checks: [], tables: [], missing, ms: 1 })

describe('findings and tables', () => {
  it('shows every seat the findings in full and what each table holds, never its rows', () => {
    dir = mkdtempSync(join(tmpdir(), 'galley-test-'))
    const paper = Paper.create(join(dir, 'p'), 'seed')
    const printed = readRun(JSON.stringify({
      findings: [finding('median a', 1)],
      tables: [{ name: 'within threshold', about: "The share of each series' delays at or under each threshold.", file: 'tables/within_threshold.csv', rows: 6000, columns: ['series', 'threshold_ms', 'share_within', 'trial'], dims: [{ name: 'series', levels: 3, values: ['a', 'b', 'c'] }, { name: 'threshold_ms', levels: 2000, min: 1, max: 'infinity' }, { name: 'trial', levels: 6000, values: [] }] }],
      missing: [{ estimate: 2, group: 'series c', why: 'too few delays' }],
      checks: [],
    }))
    paper.state.analysis = { field: '', conventions: [], preparation: [], mode: 'code', plan: [P1], runs: { P1: { ok: true, code: '', results: printed.results, checks: [], tables: printed.tables.map((t) => ({ ...t, file: `analysis/P1/${t.file}` })), missing: printed.missing, attempts: 1, ms: 1 } } }
    paper.state.measurements = { A1: { id: 'A1', analysis: 'P1', name: 'median a', estimate: 1, ...formatResult(printed.results[0]), n: 200 } }

    const block = measurementsBlock(paper)
    expect(block).toContain('A1: median a: 124.5 ms')
    expect(block).toContain('it reports (1) the median delay, for each series (2) the 99.9th percentile of the delays, for each series')
    expect(block).toContain("analysis/P1/tables/within_threshold.csv: The share of each series' delays at or under each threshold. (6,000 rows, by series (3 levels: a, b, c); threshold_ms (2,000 values from 1 to infinity); trial (6,000 levels); columns: series, threshold_ms, share_within, trial)")
    expect(block).toContain('ESTIMATES PLANNED BUT NOT COMPUTED, which the paper never reports as results:\n- P1 (2) the 99.9th percentile of the delays, series c: too few delays')
  })

  it('prints a method that many findings share once, and each finding still names the method it came from', () => {
    dir = mkdtempSync(join(tmpdir(), 'galley-test-'))
    const paper = Paper.create(join(dir, 'p'), 'seed')
    const shared = 'The 99.9th percentile of the delays, by the order statistic of the sorted sample.'
    const results = [{ ...finding('median a', 1), method: 'The sample median.' }, ...['a', 'b', 'c'].map((s) => ({ ...finding(`p99.9 ${s}`, 2), method: shared }))]
    paper.state.analysis = { field: '', conventions: [], preparation: [], mode: 'code', plan: [P1], runs: { P1: { ok: true, code: '', results, checks: [], tables: [], missing: [], attempts: 1, ms: 1 } } }
    paper.state.measurements = Object.fromEntries(results.map((r, i) => [`A${i + 1}`, { id: `A${i + 1}`, analysis: 'P1', name: r.name, ...formatResult(r), summary: `P1 ${formatResult(r).summary}`, n: 200 }]))
    const block = measurementsBlock(paper)
    expect(block.split(shared)).toHaveLength(2)
    expect(block).toContain(`P1 method 1: ${shared}\nA1: P1 median a: 124.5 ms, n = 200; The sample median.\nA2: P1 p99.9 a: 124.5 ms, n = 200; P1 method 1\n`)
    // Putting the method back in place of its name gives every finding's line as it stood.
    const expanded = block.replace(/; P1 method 1\n/g, () => `; ${shared}\n`)
    for (const [i, r] of results.entries()) expect(expanded).toContain(`A${i + 1}: P1 ${formatResult(r).summary}\n`)
  })

  it('prints checks that share their method and what follows under them once, and an estimate missing several groups once', () => {
    dir = mkdtempSync(join(tmpdir(), 'galley-test-'))
    const paper = Paper.create(join(dir, 'p'), 'seed')
    const check = (assumption: string, holds: boolean, p?: number) => ({ assumption, method: 'Ljung–Box on the delays in order', holds, ...(p !== undefined ? { p } : {}), note: 'The intervals assume independent delays.' })
    const checks = [check('series a is independent', true, 0.41), check('series b is independent', false, 0.003), { ...check('series c is independent', true), note: 'Too few delays to tell.' }]
    const missing = ['b', 'c', 'd'].map((s) => ({ estimate: 2, group: `series ${s}`, why: s === 'd' ? 'no delays' : 'too few delays' }))
    paper.state.analysis = { field: '', conventions: [], preparation: [], mode: 'code', plan: [P1], runs: { P1: { ok: true, code: '', results: [], checks, tables: [], missing, attempts: 1, ms: 1 } } }
    const block = measurementsBlock(paper)
    expect(block).toContain('P1, each by (Ljung–Box on the delays in order), with what follows: The intervals assume independent delays.\n- series a is independent: holds (p = 0.41)\n- series b is independent: does not hold (p = 0.003)\nP1: series c is independent: holds (Ljung–Box on the delays in order). Too few delays to tell.')
    expect(block).toContain('- P1 (2) the 99.9th percentile of the delays, for each group below:\n  - series b; series c: too few delays\n  - series d: no delays')
  })

  it('holds findings to the plan: one number takes one finding, and every finding reports a planned estimate', () => {
    const single: PlannedAnalysis = { ...P1, estimates: [{ what: 'the median delay of all series', per: '' }] }
    expect(findingsProblem(single, ran([finding('median a', 1), finding('median b', 1)]))).toContain('is one number, but several findings report it')
    expect(findingsProblem(P1, ran([finding('median a', 1), finding('cell 17')]))).toContain('1 of its findings report none of its planned estimates, 1 to 2')
    expect(findingsProblem({ ...P1, estimates: [] }, ran([finding('median a')]))).toContain('its plan names no estimates')
    expect(findingsProblem({ ...P1, estimates: undefined }, ran([finding('median a')]))).toBe('')
    expect(findingsProblem(P1, ran([finding('median a', 1), finding('median b', 1)]))).toBe('')

    // A family keeps the groups it could not give beside those it gave; an estimate it said nothing of is missing too.
    expect(missingEstimates(P1, ran([finding('median a', 1), finding('p99.9 a', 2)], [{ estimate: 2, group: 'series c', why: 'too few delays' }])))
      .toEqual([{ estimate: 2, group: 'series c', why: 'too few delays' }])
    expect(missingEstimates(P1, ran([finding('median a', 1)]))).toEqual([{ estimate: 2, why: 'the code returned no finding for it' }])
    expect(missingEstimates(single, ran([finding('median', 1)], [{ estimate: 1, why: 'noise' }]))).toEqual([])
  })

  it('keeps a family planned over more groups than any paper states one by one whole as a table, and counts it as given', () => {
    dir = mkdtempSync(join(tmpdir(), 'galley-test-'))
    const traces = Array.from({ length: MAX_GROUPS + 1 }, (_, i) => ({ ...finding(`median trace ${i}`, 1), group: `trace ${i}` }))
    const run = asTables(P1, ran([...traces, { ...finding('p99.9 a', 2), group: 'series a' }]), dir)
    expect(run.results.map((r) => r.name)).toEqual(['p99.9 a'])
    expect(run.tables).toEqual([expect.objectContaining({ file: 'tables/estimate_1_by_group.csv', rows: MAX_GROUPS + 1, estimates: [1], dims: [{ name: 'estimate', levels: 1, min: 1, max: 1 }, { name: 'group', levels: MAX_GROUPS + 1, values: [] }] })])
    expect(readFileSync(join(dir, 'tables/estimate_1_by_group.csv'), 'utf8').trim().split('\n')).toHaveLength(MAX_GROUPS + 2)
    expect(missingEstimates(P1, run)).toEqual([])
  })

  it('caps the findings of an analysis and keeps the rest whole as a table', () => {
    dir = mkdtempSync(join(tmpdir(), 'galley-test-'))
    const many = Array.from({ length: MAX_FINDINGS + 5 }, (_, i) => ({ ...finding(`p99.9 ${i}`, 2), group: `series ${i % 50}` }))
    const run = asTables(P1, ran(many), dir)
    expect(run.results).toEqual(many.slice(0, MAX_FINDINGS))
    expect(run.tables).toEqual([expect.objectContaining({ file: `tables/findings_past_${MAX_FINDINGS}.csv`, rows: 5, estimates: [2] })])
  })

  it('puts into the package the scripts as they ran and the tables as plain files, never a link the analysis left', () => {
    dir = mkdtempSync(join(tmpdir(), 'galley-test-'))
    const paper = Paper.create(join(dir, 'p'), 'seed')
    writeFileSync(join(dir, 'secret.txt'), 'private key')
    mkdirSync(join(dir, 'elsewhere'))
    writeFileSync(join(dir, 'elsewhere', 'x.csv'), 'private,rows\n')
    mkdirSync(paper.path('analysis', 'P1', 'tables'), { recursive: true })
    mkdirSync(paper.path('analysis', 'P2'), { recursive: true })
    writeFileSync(paper.path('analysis', 'P1', 'tables', 'grid.csv'), 'series,share\na,0.5\n')
    symlinkSync(join(dir, 'secret.txt'), paper.path('analysis', 'P1', 'tables', 'leak.csv'))
    symlinkSync(join(dir, 'secret.txt'), paper.path('analysis', 'P1', 'analysis.py'))
    symlinkSync(join(dir, 'elsewhere'), paper.path('analysis', 'P2', 'tables'))
    const ok = { ok: true, checks: [], results: [], attempts: 1, ms: 1 }
    paper.state.analysis = { field: '', conventions: [], preparation: [], mode: 'code', plan: [], runs: { P1: { ...ok, code: 'def run(data):\n    return {}' }, P2: { ...ok, code: 'def run(data):\n    return {}' } } }

    const out = join(dir, 'out')
    writeAnalysisPackage(paper, out)
    expect(readFileSync(join(out, 'P1', 'analysis.py'), 'utf8')).toContain('def run(data):')
    expect(readFileSync(join(out, 'P1', 'tables', 'grid.csv'), 'utf8')).toBe('series,share\na,0.5\n')
    expect(existsSync(join(out, 'P1', 'tables', 'leak.csv'))).toBe(false)
    expect(existsSync(join(out, 'P2', 'tables'))).toBe(false)
  })

  it('numbers an analysis without a valid id after the ids the plan gives, so no planned analysis is dropped', () => {
    const planned = (id: string, question: string) => ({ id, question, claims: [], method: 'm', uncertainty: 'u', estimates: [], assumptions: [], checks: [], datasets: [] })
    expect(toPlan({ analyses: [planned('first', 'q1'), planned('P1', 'q2'), planned('P1', 'q3')] }, []).map((p) => [p.id, p.question])).toEqual([['P2', 'q1'], ['P1', 'q2']])
  })

  it('records every planned analysis as not computed when the database gave no extract to run on', async () => {
    dir = mkdtempSync(join(tmpdir(), 'galley-test-'))
    const paper = Paper.create(join(dir, 'p'), 'seed', { datasets: [{ id: 'D1', name: 'origo', materials: [], producedBy: 'others', private: true, connection: 'origo', database: 'origo' }] })
    paper.state.analysis = { field: '', conventions: [], preparation: [], mode: 'operations', plan: [P1], reviewed: { family: 'gpt', notes: [] }, extracts: [] }
    await analyzeData.ready(paper)[0].run()
    expect(paper.state.measurements).toEqual({})
    expect(paper.state.analysis.notComputed!.map((n) => n.id)).toEqual(['P1'])
  })

  it('keeps a finding that rests on one observation of a private dataset from every seat, naming only its estimate', () => {
    const run = withoutSingleObservations(ran([finding('median a', 1), { ...finding('median ann', 2), n: 1 }, { ...finding('median bob', 2), n: 1 }]))
    expect(run.results.map((r) => r.name)).toEqual(['median a'])
    expect(run.missing).toEqual([{ estimate: 2, why: '2 of its findings rest on one observation each of a private dataset, which never leaves this machine' }])
  })

  it('shows the statistician each p to four figures and the levels of each table', () => {
    const check = (p: number) => ({ assumption: 'normal residuals', method: 'Shapiro-Wilk', p, holds: p >= 0.05, note: '' })
    const grid = { name: 'grid', about: 'The sweep.', file: 'tables/grid.csv', rows: 6, columns: ['deadline', 'share'], dims: [{ name: 'deadline', levels: 3, min: 0.5, max: 5 }] }
    const text = resultsText(P1, { ...ran([finding('median a', 1)]), checks: [check(0.0499), check(0.0501)], tables: [grid] })
    expect(text).toContain('p = 0.0499')
    expect(text).toContain('p = 0.0501')
    expect(text).toContain('grid: The sweep. (6 rows, by deadline (3 values from 0.5 to 5); columns: deadline, share)')
  })

  it('draws no chart from results a statistician found wrong, and every seat still reads what was found', () => {
    dir = mkdtempSync(join(tmpdir(), 'galley-test-'))
    const paper = Paper.create(join(dir, 'p'), 'seed')
    const median = { name: 'median', value: 124.5, unit: 'ms', n: 100, ci_low: 0, ci_high: 1000, ci_level: 0.95, method: 'sample median' }
    const wrong = { ok: true, code: '', results: [median], checks: [], attempts: 2, ms: 1, defects: ['The interval of 0 ms to 1,000 ms says nothing.'] }
    paper.state.analysis = { field: '', conventions: [], preparation: [], mode: 'code', plan: [P1], runs: { P1: wrong } }
    paper.state.measurements = { A1: { id: 'A1', analysis: 'P1', name: 'median', ...formatResult(median), n: 100 } }
    expect(chartCatalog(paper)).toEqual([])
    expect(panelRows(paper, { kind: 'interval', data: ['data:A1', 'data:A1'], labels: ['a', 'b'], x: '', y: '', unit: 'ms', marks: [] })).toHaveProperty('problem')
    // A run with nothing left to cite still shows what was found wrong in it.
    paper.state.analysis.runs!.P1 = { ...wrong, results: [] }
    paper.state.measurements = {}
    expect(measurementsBlock(paper)).toContain('RESULTS A STATISTICIAN FOUND WRONG, which the code, written again, did not put right; the paper rests nothing on what they touch: P1: The interval of 0 ms to 1,000 ms says nothing.')
  })
})

// The Python the analyses run in, when this machine has it.
const python = [process.env.GALLEY_ANALYSIS_PYTHON, join(homedir(), '.galley', 'analysis', '.venv', 'bin', 'python')].find((p) => p && existsSync(p))

// The first version reports the median of each series as the one median the plan asks for.
const CROWDED = `
def run(data):
    d = data["M1"]
    return {"findings": [{"estimate": 1, "name": "median " + k, "value": float(g["delay"].median()), "unit": "ms", "n": int(g["delay"].size), "method": "sample median"} for k, g in d.groupby("series")], "checks": []}`

const FIXED = `
import pandas as pd
def run(data):
    d = data["M1"]
    findings = [{"estimate": 1, "name": "median", "value": float(d["delay"].median()), "unit": "ms", "n": int(d["delay"].size), "method": "sample median"}]
    findings += [{"estimate": 2, "name": "p99.9 " + k, "value": float(g["delay"].quantile(0.999)), "unit": "ms", "n": int(g["delay"].size), "method": "sample quantile"} for k, g in d.groupby("series") if k != "c"]
    grid = pd.DataFrame([{"series": k, "threshold_ms": t, "cell": k + str(t), "share_within": float((g["delay"] <= t).mean())} for k, g in d.groupby("series") for t in range(1, 2001)])
    return {"findings": findings, "tables": [{"name": "within threshold", "about": "The share of each series' delays at or under each threshold.", "dims": ["series", "threshold_ms", "cell"], "rows": grid}],
            "missing": [{"estimate": 2, "group": "series c", "why": "too few delays for the 99.9th percentile"}], "checks": []}`

describe.skipIf(!python || !canSandbox())('measuring the data', () => {
  it('writes again an analysis whose findings crowd one estimate, and keeps its table whole in a file', async () => {
    dir = mkdtempSync(join(tmpdir(), 'galley-test-'))
    const file = join(dir, 'delays.csv')
    writeFileSync(file, `series,delay\n${['a', 'b', 'c'].flatMap((k) => Array.from({ length: 200 }, (_, i) => `${k},${100 + (i % 50)}`)).join('\n')}\n`)
    const { materials, datasets } = await addDatasets(join(dir, 'p'), [{ name: 'Delays', files: [file], producedBy: 'authors' }])
    const paper = Paper.create(join(dir, 'p'), 'seed', { materials, datasets })
    paper.state.analysis = { field: 'telecommunications', conventions: [], preparation: [], mode: 'code', reviewed: { family: 'gemini', notes: [] }, plan: [{ ...P1, estimates: [{ what: 'the median delay of all series', per: '' }, P1.estimates![1]] }] }
    const asked: { target: string; prompt: string }[] = []
    paper.ask = (async (o: { target: string; prompt: string }) => {
      asked.push(o)
      if (o.target === 'preparation') return { code: '' }
      return { analyses: [{ id: 'P1', code: asked.filter((x) => x.target === 'P1').length > 1 ? FIXED : CROWDED }] }
    }) as Paper['ask']
    const before = process.env.GALLEY_ANALYSIS_PYTHON
    process.env.GALLEY_ANALYSIS_PYTHON = python
    try { await analyzeData.ready(paper)[0].run() } finally { if (before === undefined) delete process.env.GALLEY_ANALYSIS_PYTHON; else process.env.GALLEY_ANALYSIS_PYTHON = before }

    const written = asked.filter((x) => x.target === 'P1')
    expect(written).toHaveLength(2)
    expect(written[1].prompt).toContain('is one number, but several findings report it')
    expect(Object.values(paper.state.measurements!).map((m) => [m.name, m.estimate])).toEqual([['median', 1], ['p99.9 a', 2], ['p99.9 b', 2]])
    const run = paper.state.analysis.runs!.P1
    expect(run.tables).toEqual([expect.objectContaining({ file: 'analysis/P1/tables/within_threshold.csv', rows: 6000, dims: [{ name: 'series', levels: 3, values: ['a', 'b', 'c'] }, { name: 'threshold_ms', levels: 2000, min: 1, max: 2000 }, { name: 'cell', levels: 6000, values: [] }] })])
    expect(readFileSync(paper.path('analysis/P1/tables/within_threshold.csv'), 'utf8').trim().split('\n')).toHaveLength(6001)
    expect(run.missing).toEqual([{ estimate: 2, group: 'series c', why: 'too few delays for the 99.9th percentile' }])
    expect(measurementsBlock(paper).length).toBeLessThan(5000)
  })

  // The first version gives the median an interval that says nothing. Each run leaves a mark in its folder, so a run
  // made again would show.
  const VACUOUS = `
def run(data):
    open("ran.txt", "a").write("1")
    d = data["M1"]["delay"]
    return {"findings": [{"estimate": 1, "name": "median", "value": float(d.median()), "unit": "ms", "n": int(d.size), "ci_low": 0.0, "ci_high": 1000.0, "ci_level": 0.95, "method": "sample median"}], "checks": []}`
  const PLAIN = VACUOUS.replace(', "ci_low": 0.0, "ci_high": 1000.0, "ci_level": 0.95', '')
  const FOUND = 'The 95% CI of 0 ms to 1,000 ms says nothing about the median; report it without an interval, as the plan asks.'
  const QUOTE = 'median: 124.5 ms (95% CI 0 ms to 1,000 ms), n = 100; sample median'
  const DEFECT = { category: '1', quote: QUOTE, evidence: 'uncertainty: none', problem: FOUND }
  /** What was found, as the record keeps it once another model confirmed it. */
  const KEPT = `${FOUND} (on "${QUOTE}"; evidence: "uncertainty: none")`
  /** A statistician who finds the interval wrong in every reading that shows it, and nothing else. */
  const statistician = (prompt: string) => prompt.includes('95% CI 0 ms to 1,000 ms')
    ? { analyses: [{ id: 'P1', defects: [DEFECT], described: { method: 'the sample median of all delays', uncertainty: 'none', assumptions: [], checks: [] } }] }
    : { analyses: [{ id: 'P1', defects: [], described: null }] }
  /** Another model, which confirms what it is shown. */
  const confirms = () => ({ verdicts: [{ n: 1, holds: true, reason: 'The plan asks for no interval.' }] })

  /** Measures one median, with the rewrite given, while a statistician reads what each version gave. */
  async function measured(rewrite: string, checker: (prompt: string, reading: number) => unknown = statistician, preparation: { steps: string[]; code: string } = { steps: [], code: '' }, confirmer: () => unknown = confirms) {
    dir = mkdtempSync(join(tmpdir(), 'galley-test-'))
    const file = join(dir, 'delays.csv')
    writeFileSync(file, `series,delay\n${['a', 'b'].flatMap((k) => Array.from({ length: 50 }, (_, i) => `${k},${100 + i}`)).join('\n')}\n`)
    const { materials, datasets } = await addDatasets(join(dir, 'p'), [{ name: 'Delays', files: [file], producedBy: 'authors' }])
    const paper = Paper.create(join(dir, 'p'), 'seed', { materials, datasets })
    paper.state.analysis = { field: 'telecommunications', conventions: [], preparation: preparation.steps, mode: 'code', reviewed: { family: 'gemini', notes: [] }, plan: [{ ...P1, estimates: [{ what: 'the median delay of all series', per: '' }] }] }
    const asked: { target: string; prompt: string }[] = []
    paper.ask = (async (o: { target: string; prompt: string }) => {
      asked.push(o)
      if (o.target === 'preparation') return { code: preparation.code }
      if (o.target === 'results:P1') return checker(o.prompt, asked.filter((x) => x.target === o.target).length)
      if (o.target === 'results:P1:confirm') return confirmer()
      return { analyses: [{ id: 'P1', code: asked.filter((x) => x.target === 'P1').length > 1 ? rewrite : VACUOUS }] }
    }) as Paper['ask']
    const before = process.env.GALLEY_ANALYSIS_PYTHON
    process.env.GALLEY_ANALYSIS_PYTHON = python
    try { await analyzeData.ready(paper)[0].run() } finally { if (before === undefined) delete process.env.GALLEY_ANALYSIS_PYTHON; else process.env.GALLEY_ANALYSIS_PYTHON = before }
    return { paper, asked }
  }

  it('has a statistician read what ran against its plan: what is wrong is written again, and the plan says what ran', async () => {
    const { paper, asked } = await measured(PLAIN)
    const [read, again] = [asked.find((x) => x.target === 'results:P1')!, asked.filter((x) => x.target === 'P1')[1]]
    expect(read.prompt).toContain('(1) median: 124.5 ms (95% CI 0 ms to 1,000 ms), n = 100; sample median')
    expect(again.prompt).toContain(`found it wrong: (1) ${FOUND}`)
    expect(again.prompt).toContain('method: the sample median of all delays')
    expect(asked.filter((x) => x.target === 'results:P1')).toHaveLength(2)
    expect(paper.state.analysis!.runs!.P1).toMatchObject({ ok: true, attempts: 2 })
    expect(paper.state.analysis!.runs!.P1.defects).toBeUndefined()
    expect(paper.state.measurements!.A1.ci).toBeUndefined()
    // The paper's methods are written from the plan, which now says what ran.
    expect(paper.state.analysis!.plan[0].method).toBe('the sample median of all delays')
    expect(measurementsBlock(paper)).toContain('(method: the sample median of all delays;')
    expect(existsSync(paper.path('analysis/P1.first'))).toBe(false)
  })

  it('writes again only what another model confirms would break the paper, and drops the rest with a note', async () => {
    const wording = { category: '2', quote: QUOTE, evidence: 'method: sample quantiles', problem: 'The method could be named more fully.' }
    const { paper, asked } = await measured(PLAIN, (prompt) => prompt.includes('95% CI 0 ms to 1,000 ms') ? { analyses: [{ id: 'P1', defects: [DEFECT, wording], described: null }] } : statistician(prompt), undefined,
      () => ({ verdicts: [{ n: 1, holds: true, reason: 'The plan asks for no interval.' }, { n: 2, holds: false, reason: 'A matter of wording.' }] }))
    const again = asked.filter((x) => x.target === 'P1')[1]
    expect(again.prompt).toContain(`found it wrong: (1) ${KEPT}`)
    expect(again.prompt).not.toContain('named more fully')
    expect(paper.state.notes.map((n) => n.text)).toContainEqual(expect.stringContaining('P1: The method could be named more fully. (A matter of wording.)'))
  })

  it('keeps what first ran, with what was found wrong in it, when the code written again does not run', async () => {
    const { paper } = await measured('def run(data):\n    raise ValueError("no median")')
    const run = paper.state.analysis!.runs!.P1
    expect(run).toMatchObject({ ok: true, defects: [KEPT], missing: [] })
    expect(run.results).toEqual([expect.objectContaining({ name: 'median', value: 124.5, ci_low: 0, ci_high: 1000 })])
    expect(paper.state.measurements!.A1).toMatchObject({ value: '124.5 ms', ci: '95% CI 0 ms to 1,000 ms' })
    // Its own script and files are back, and nothing ran again.
    expect(readFileSync(paper.path('analysis/P1/analysis.py'), 'utf8')).toContain('"ci_high": 1000.0')
    expect(readFileSync(paper.path('analysis/P1/ran.txt'), 'utf8')).toBe('1')
    expect(measurementsBlock(paper)).toContain(`RESULTS A STATISTICIAN FOUND WRONG, which the code, written again, did not put right; the paper rests nothing on what they touch: P1: ${FOUND}`)
  })

  it('keeps what first ran, with what was found wrong in it, when no statistician can read what the code written again gave', async () => {
    const { paper } = await measured(PLAIN, (prompt, reading) => { if (reading > 1) throw new Error('the checker is out of reach'); return statistician(prompt) })
    expect(paper.state.analysis!.runs!.P1).toMatchObject({ ok: true, defects: [KEPT] })
    expect(paper.state.measurements!.A1.ci).toBe('95% CI 0 ms to 1,000 ms')
    expect(readFileSync(paper.path('analysis/P1/analysis.py'), 'utf8')).toContain('"ci_high": 1000.0')
    expect(paper.state.notes.map((n) => n.text)).toContain('No statistician could read what P1 gave when written again: the checker is out of reach')
  })

  it.each([
    ['is out of reach past every wait', () => { throw new RateLimited('usage limit reached') }],
    ['leaves an analysis out of its reply', () => ({ analyses: [] })],
  ])('keeps what ran, unread, and tells the authors, when the statistician %s', async (_how, checker) => {
    const { paper } = await measured(PLAIN, checker)
    expect(paper.state.analysis!.runs!.P1).toMatchObject({ ok: true, attempts: 1 })
    expect(paper.state.measurements!.A1).toMatchObject({ value: '124.5 ms' })
    expect(paper.state.notes.find((n) => n.text.startsWith('No statistician could read what P1 gave'))).toMatchObject({ forHuman: true })
  })

  it('builds nothing on a preparation that reports none of the steps the plan names', async () => {
    const { paper, asked } = await measured(PLAIN, statistician, { steps: ['keep the delays of finished trials'], code: 'def prepare(data):\n    return {"report": {"steps": [], "definitions": []}}' })
    const written = asked.filter((x) => x.target === 'preparation')
    expect(written).toHaveLength(2)
    expect(written[1].prompt).toContain('prepare() reported none of the 1 preparation steps the plan names')
    expect(paper.state.analysis!.prepare).toMatchObject({ ok: false })
  })
})
