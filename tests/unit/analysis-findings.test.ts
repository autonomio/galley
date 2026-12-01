// An analysis reports the estimates its plan named, as findings; whatever else
// it computes is written whole as a table. Every seat sees the findings and what
// each table holds, never the table's rows, so what a seat knows of an analysis
// does not depend on how large it is.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { canSandbox, formatResult, readRun } from '../../src/engine/analysis.js'
import { analyzeData } from '../../src/engine/behaviors/data.js'
import { addDatasets, measurementsBlock } from '../../src/engine/materials.js'
import { Paper } from '../../src/engine/paper.js'
import type { PlannedAnalysis } from '../../src/engine/types.js'

let dir = ''
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

const P1: PlannedAnalysis = {
  id: 'P1', claims: [], question: 'How long are the delays of each series?', method: 'sample median', uncertainty: 'none',
  estimates: ['the median delay of each series', 'the 99.9th percentile of each series'], assumptions: [], checks: [], datasets: ['M1'],
}

describe('findings and tables', () => {
  it('shows every seat the findings in full and what each table holds, never its rows', () => {
    dir = mkdtempSync(join(tmpdir(), 'galley-test-'))
    const paper = Paper.create(join(dir, 'p'), 'seed')
    const printed = readRun(JSON.stringify({
      findings: [{ estimate: 1, name: 'median a', value: 124.5, unit: 'ms', n: 200, method: 'sample median' }],
      tables: [{ name: 'within threshold', about: "The share of each series' delays at or under each threshold.", file: 'tables/within_threshold.csv', rows: 6000, columns: ['series', 'threshold_ms', 'share_within'], dims: [{ name: 'series', levels: 3, values: ['a', 'b', 'c'] }, { name: 'threshold_ms', levels: 2000, min: 1, max: 2000 }] }],
      missing: [{ estimate: 2, why: 'too few delays for the 99.9th percentile' }],
      checks: [],
    }))
    expect(printed.results[0].estimate).toBe(1)
    paper.state.analysis = { field: '', conventions: [], preparation: [], mode: 'code', plan: [P1], runs: { P1: { ok: true, code: '', results: printed.results, checks: [], tables: printed.tables.map((t) => ({ ...t, file: `analysis/P1/${t.file}` })), missing: printed.missing, attempts: 1, ms: 1 } } }
    paper.state.measurements = { A1: { id: 'A1', analysis: 'P1', name: 'median a', estimate: 1, ...formatResult(printed.results[0]), n: 200 } }

    const block = measurementsBlock(paper)
    expect(block).toContain('A1: median a: 124.5 ms')
    expect(block).toContain('it reports (1) the median delay of each series (2) the 99.9th percentile of each series')
    expect(block).toContain("analysis/P1/tables/within_threshold.csv: The share of each series' delays at or under each threshold. (6,000 rows, by series (3 levels: a, b, c); threshold_ms (2,000 values from 1 to 2,000); columns: series, threshold_ms, share_within)")
    expect(block).toContain('ESTIMATES PLANNED BUT NOT COMPUTED, which the paper never reports as results: P1 (2) the 99.9th percentile of each series: too few delays for the 99.9th percentile.')
  })
})

// The Python the analyses run in, when this machine has it.
const python = [process.env.GALLEY_ANALYSIS_PYTHON, join(homedir(), '.galley', 'analysis', '.venv', 'bin', 'python')].find((p) => p && existsSync(p))

const STRAY = `
def run(data):
    d = data["M1"]
    return {"findings": [{"name": "median " + k, "value": float(g["delay"].median()), "unit": "ms", "n": int(g["delay"].size), "method": "sample median"} for k, g in d.groupby("series")], "checks": []}`

const FIXED = `
import pandas as pd
def run(data):
    d = data["M1"]
    findings = [{"estimate": 1, "name": "median " + k, "value": float(g["delay"].median()), "unit": "ms", "n": int(g["delay"].size), "method": "sample median"} for k, g in d.groupby("series")]
    grid = pd.DataFrame([{"series": k, "threshold_ms": t, "share_within": float((g["delay"] <= t).mean())} for k, g in d.groupby("series") for t in range(1, 2001)])
    return {"findings": findings, "tables": [{"name": "within threshold", "about": "The share of each series' delays at or under each threshold.", "dims": ["series", "threshold_ms"], "rows": grid}],
            "missing": [{"estimate": 2, "why": "too few delays for the 99.9th percentile"}], "checks": []}`

describe.skipIf(!python || !canSandbox())('measuring the data', () => {
  it('writes again an analysis whose findings report no planned estimate, and keeps its table whole in a file', async () => {
    dir = mkdtempSync(join(tmpdir(), 'galley-test-'))
    const file = join(dir, 'delays.csv')
    writeFileSync(file, `series,delay\n${['a', 'b', 'c'].flatMap((k) => Array.from({ length: 200 }, (_, i) => `${k},${100 + (i % 50)}`)).join('\n')}\n`)
    const { materials, datasets } = await addDatasets(join(dir, 'p'), [{ name: 'Delays', files: [file], producedBy: 'authors' }])
    const paper = Paper.create(join(dir, 'p'), 'seed', { materials, datasets })
    paper.state.analysis = { field: 'telecommunications', conventions: [], preparation: [], mode: 'code', reviewed: { family: 'gemini', notes: [] }, plan: [P1] }
    const asked: { target: string; prompt: string }[] = []
    paper.ask = (async (o: { target: string; prompt: string }) => {
      asked.push(o)
      if (o.target === 'preparation') return { code: '' }
      return { analyses: [{ id: 'P1', code: asked.filter((x) => x.target === 'P1').length > 1 ? FIXED : STRAY }] }
    }) as Paper['ask']
    const before = process.env.GALLEY_ANALYSIS_PYTHON
    process.env.GALLEY_ANALYSIS_PYTHON = python
    try { await analyzeData.ready(paper)[0].run() } finally { if (before === undefined) delete process.env.GALLEY_ANALYSIS_PYTHON; else process.env.GALLEY_ANALYSIS_PYTHON = before }

    const written = asked.filter((x) => x.target === 'P1')
    expect(written).toHaveLength(2)
    expect(written[1].prompt).toContain('report none of its planned estimates')
    expect(Object.values(paper.state.measurements!).map((m) => [m.name, m.estimate, m.value])).toEqual([['median a', 1, '124.5 ms'], ['median b', 1, '124.5 ms'], ['median c', 1, '124.5 ms']])
    const run = paper.state.analysis.runs!.P1
    expect(run.tables).toEqual([expect.objectContaining({ file: 'analysis/P1/tables/within_threshold.csv', rows: 6000, dims: [{ name: 'series', levels: 3, values: ['a', 'b', 'c'] }, { name: 'threshold_ms', levels: 2000, min: 1, max: 2000 }] })])
    expect(readFileSync(paper.path('analysis/P1/tables/within_threshold.csv'), 'utf8').trim().split('\n')).toHaveLength(6001)
    expect(run.missing).toEqual([{ estimate: 2, why: 'too few delays for the 99.9th percentile' }])
    expect(measurementsBlock(paper).length).toBeLessThan(5000)
  })
})
