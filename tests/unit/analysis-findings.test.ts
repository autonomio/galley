// An analysis reports the estimates its plan named, as findings; whatever else
// it computes is written whole as a table. Every seat sees the findings and what
// each table holds, never the table's rows, so what a seat knows of an analysis
// does not depend on how large it is.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { canSandbox, formatResult, readRun, type AnalysisRun } from '../../src/engine/analysis.js'
import { analyzeData, findingsProblem, missingEstimates } from '../../src/engine/behaviors/data.js'
import { addDatasets, measurementsBlock } from '../../src/engine/materials.js'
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
    expect(block).toContain('ESTIMATES PLANNED BUT NOT COMPUTED, which the paper never reports as results: P1 (2) the 99.9th percentile of the delays, series c: too few delays.')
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

  // The first version gives the median an interval that says nothing.
  const VACUOUS = `
def run(data):
    d = data["M1"]["delay"]
    return {"findings": [{"estimate": 1, "name": "median", "value": float(d.median()), "unit": "ms", "n": int(d.size), "ci_low": 0.0, "ci_high": 1000.0, "ci_level": 0.95, "method": "sample median"}], "checks": []}`
  const PLAIN = VACUOUS.replace(', "ci_low": 0.0, "ci_high": 1000.0, "ci_level": 0.95', '')
  const FOUND = 'The 95% CI of 0 ms to 1,000 ms says nothing about the median; report it without an interval, as the plan asks.'

  /** Measures one median, with the rewrite given, while a statistician finds the first version's interval wrong. */
  async function measured(rewrite: string) {
    dir = mkdtempSync(join(tmpdir(), 'galley-test-'))
    const file = join(dir, 'delays.csv')
    writeFileSync(file, `series,delay\n${['a', 'b'].flatMap((k) => Array.from({ length: 50 }, (_, i) => `${k},${100 + i}`)).join('\n')}\n`)
    const { materials, datasets } = await addDatasets(join(dir, 'p'), [{ name: 'Delays', files: [file], producedBy: 'authors' }])
    const paper = Paper.create(join(dir, 'p'), 'seed', { materials, datasets })
    paper.state.analysis = { field: 'telecommunications', conventions: [], preparation: [], mode: 'code', reviewed: { family: 'gemini', notes: [] }, plan: [{ ...P1, estimates: [{ what: 'the median delay of all series', per: '' }] }] }
    const asked: { target: string; prompt: string }[] = []
    paper.ask = (async (o: { target: string; prompt: string }) => {
      asked.push(o)
      if (o.target === 'preparation') return { code: '' }
      if (o.target === 'results:P1') return asked.filter((x) => x.target === o.target).length > 1
        ? { analyses: [{ id: 'P1', defects: [], described: null }] }
        : { analyses: [{ id: 'P1', defects: [FOUND], described: { method: 'the sample median of all delays', uncertainty: 'none', assumptions: [], checks: [] } }] }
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
  })

  it('keeps what first ran, with what was found wrong in it, when the code written again does not run', async () => {
    const { paper } = await measured('def run(data):\n    raise ValueError("no median")')
    expect(paper.state.analysis!.runs!.P1).toMatchObject({ ok: true, defects: [FOUND] })
    expect(readFileSync(paper.path('analysis/P1/analysis.py'), 'utf8')).toContain('"ci_high": 1000.0')
    expect(measurementsBlock(paper)).toContain(`RESULTS A STATISTICIAN FOUND WRONG, which the code, written again, did not put right; the paper rests nothing on what they touch: P1: ${FOUND}`)
  })
})
