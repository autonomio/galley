// The analysis runtime. A paper with data is held to the standard of its field:
// the author plans the analyses, a statistician from another family reviews the
// plan, and the analyses run as real code (Python with numpy, scipy, pandas and
// statsmodels) on this machine, in a sandbox with no network that can write only
// to its own folder. Every number the paper states about the data comes from
// what that code printed as its findings (the estimates its plan named), with
// their uncertainty, their n and the checks of its assumptions; whatever else an
// analysis computes, such as the full grid of a sweep, is written whole to its
// tables and kept in the evidence package. An analysis that did not run is never
// described.
import { execFile, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { analysisSeal, seal } from './sandbox.js'

/** The packages every analysis can import. */
export const PACKAGES = ['numpy', 'scipy', 'pandas', 'statsmodels']
/** The most distinct values a column can have and still show as a category, in a dataset's profile and in an analysis's tables. */
export const CATEGORY_LEVELS = 20
const ENV = join(homedir(), '.galley', 'analysis')
const TIMEOUT_MS = 180_000

/** One named result an analysis prints: a number with what it rests on. */
export interface AnalysisResult {
  name: string
  value: number
  /** 'share' for a proportion (0 to 1), else the unit the number is in. */
  unit?: string
  /** The number of observations behind it (the denominator of a share). */
  n?: number
  /** For a share: how many met it. */
  count?: number
  ci_low?: number
  ci_high?: number
  ci_level?: number
  method: string
  /** The planned estimate it reports: its number in the analysis's plan, from 1. */
  estimate?: number
  /** For a finding of an estimate given per group: the group it is for. */
  group?: string
}

/** A table an analysis computed, written whole to its folder: what it holds, never its rows. */
export interface AnalysisTable {
  name: string
  about: string
  /** Where it is, relative to the analysis's folder (tables/<name>.csv). */
  file: string
  rows: number
  columns: string[]
  /** The columns that place a row (the settings or groups), each with its levels: their names, or the range of a number. */
  dims: { name: string; levels: number; values?: string[]; min?: number | string; max?: number | string }[]
  /** For findings galley kept whole as a table: the planned estimates they report, which count as given. */
  estimates?: number[]
}

/** A planned estimate the analysis could not give, or the member of a family it could not (its group), and why. */
export interface MissingEstimate { estimate: number; group?: string; why: string }

/** An assumption the analysis checked, and what the check found. */
export interface AssumptionCheck { assumption: string; method: string; statistic?: number; p?: number; holds: boolean; note: string }

export interface AnalysisRun { ok: boolean; results: AnalysisResult[]; checks: AssumptionCheck[]; tables?: AnalysisTable[]; missing?: MissingEstimate[]; error?: string; stderr?: string; ms: number }

function which(names: string[]): string | null {
  for (const name of names) {
    if (name.startsWith('/')) { if (existsSync(name)) return name; continue }
    try { return execFileSync('which', [name]).toString().trim() || null } catch { /* not on PATH */ }
  }
  return null
}

/** A command that runs without holding up the rest of the paper, however long it takes. */
const exec = (cmd: string, args: string[], timeout: number) => new Promise<string>((resolve, reject) =>
  execFile(cmd, args, { timeout, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => error ? reject(new Error(stderr || error.message)) : resolve(stdout)))

const importsOk = async (python: string) => {
  try { await exec(python, ['-c', `import ${PACKAGES.join(', ')}`], 120_000); return true } catch { return false }
}

/**
 * A Python that has the analysis packages: GALLEY_ANALYSIS_PYTHON, or galley's own environment in ~/.galley/analysis,
 * made on first use with uv (or venv and pip). Null when none can be had; the paper then measures with galley's
 * built-in operations.
 */
export async function ensureAnalysisEnv(log: (line: string) => void = () => {}): Promise<string | null> {
  const given = process.env.GALLEY_ANALYSIS_PYTHON
  if (given) return await importsOk(given) ? given : null
  const python = join(ENV, '.venv', 'bin', 'python')
  if (existsSync(python) && await importsOk(python)) return python
  mkdirSync(ENV, { recursive: true })
  const uv = which(['uv', join(homedir(), '.local', 'bin', 'uv'), join(homedir(), '.cargo', 'bin', 'uv'), '/opt/homebrew/bin/uv'])
  try {
    log(`Making the analysis environment in ${ENV} (${PACKAGES.join(', ')}); this happens once …`)
    if (uv) {
      await exec(uv, ['venv', join(ENV, '.venv'), '--python', '3.12', '--quiet'], 600_000)
      await exec(uv, ['pip', 'install', '--python', python, '--quiet', ...PACKAGES], 900_000)
    } else {
      const system = which(['python3'])
      if (!system) return null
      await exec(system, ['-m', 'venv', join(ENV, '.venv')], 600_000)
      await exec(python, ['-m', 'pip', 'install', '--quiet', ...PACKAGES], 900_000)
    }
  } catch (error) {
    log(`The analysis environment could not be made: ${(error as Error).message.slice(0, 300)}`)
    return null
  }
  return await importsOk(python) ? python : null
}

/** The installed versions, for the reproduction package. */
export async function versions(python: string): Promise<Record<string, string>> {
  try {
    return JSON.parse(await exec(python, ['-c', `import json, platform, ${PACKAGES.join(', ')}; print(json.dumps({"python": platform.python_version(), ${PACKAGES.map((p) => `"${p}": ${p}.__version__`).join(', ')}}))`], 60_000))
  } catch { return {} }
}

/** Whether code can run sealed off here (sandbox.ts). Without a seal, galley runs no model-written code. */
export const canSandbox = () => seal() !== null

/** Python run on a script in dir, sealed off; null when this machine has no seal. */
function sealed(python: string, dir: string, script: string): [string, string[]] | null {
  const kind = seal()
  if (!kind) return null
  const [command, ...args] = analysisSeal(kind, dir)
  return [command, [...args, python, script, 'data.json']]
}
const UNSEALED = 'this machine cannot run code sealed off from the network'

/**
 * The code an analysis is run inside: it loads the datasets it is given and prints what run() returns, as JSON. With a
 * shared preparation, every analysis starts from the same prepared data and the same shared methods: prepare(data) runs
 * first, and run(prepared, data) gets what it returned. For the preparation's own check, it prints prepare()'s report.
 */
export function harness(code: string, prep = '', mode: 'analysis' | 'preparation' = 'analysis'): string {
  const main = mode === 'preparation'
    ? '    prepared = prepare(data)\n    print(json.dumps(_clean(prepared.get("report", {}))))'
    : `    out = ${prep ? 'run(prepare(data), data)' : 'run(data)'}\n    print(json.dumps(_clean(_tables(out))))`
  return `# Written for a galley paper. Run: python analysis.py data.json
import json, math, os, sys
import numpy as np
import pandas as pd

def _clean(value):
    if isinstance(value, dict):
        return {k: _clean(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_clean(v) for v in value]
    if isinstance(value, (np.integer,)):
        return int(value)
    if isinstance(value, (np.floating, float)):
        return None if math.isnan(float(value)) or math.isinf(float(value)) else float(value)
    if isinstance(value, (np.bool_,)):
        return bool(value)
    return value

def _bound(x):
    x = float(x)
    if math.isnan(x):
        return None
    return x if math.isfinite(x) else ("infinity" if x > 0 else "minus infinity")

def _tables(out):
    # Each table the analysis returned is written whole to tables/, and the output describes it instead of holding it.
    if not isinstance(out, dict) or not isinstance(out.get("tables"), list):
        return out
    described = []
    for i, t in enumerate(out["tables"]):
        if not isinstance(t, dict):
            continue
        name = str(t.get("name") or "table%d" % (i + 1))
        safe = "".join(c if c.isalnum() or c in "-_" else "_" for c in name) or "table%d" % (i + 1)
        rows = t.get("rows")
        frame = rows if isinstance(rows, pd.DataFrame) else pd.DataFrame(rows if rows is not None else [])
        os.makedirs("tables", exist_ok=True)
        path, n = os.path.join("tables", safe + ".csv"), 2
        while os.path.exists(path):
            path, n = os.path.join("tables", "%s-%d.csv" % (safe, n)), n + 1
        frame.to_csv(path, index=False)
        dims = []
        for d in t.get("dims") or []:
            if d not in frame.columns:
                continue
            col = frame[d]
            if pd.api.types.is_numeric_dtype(col):
                dims.append({"name": str(d), "levels": int(col.dropna().nunique()), "min": _bound(col.min()), "max": _bound(col.max())})
            else:
                # As in a dataset's profile: a category shows its values that repeat, never one that occurs once, and a
                # column of mostly distinct values (which may identify people) shows none.
                labels = col.dropna().astype(str)
                counts = labels.value_counts()
                category = len(counts) <= ${CATEGORY_LEVELS} and len(counts) <= len(labels) / 2
                dims.append({"name": str(d), "levels": int(len(counts)), "values": [v for v in labels.unique() if counts[v] >= 2] if category else []})
        described.append({"name": name, "about": str(t.get("about") or ""), "file": path, "rows": int(len(frame)), "columns": [str(c) for c in frame.columns], "dims": dims})
    return {**out, "tables": described}

${prep.trim() ? `# ---- the shared preparation and methods, the same for every analysis of this paper ----
${prep.trim()}
# ---- end of the shared preparation ----

` : ''}${mode === 'analysis' ? `# ---- the analysis ----
${code.trim()}
# ---- end of the analysis ----

` : ''}if __name__ == "__main__":
    paths = json.load(open(sys.argv[1]))
    data = {key: pd.read_csv(path) for key, path in paths.items()}
${main}
`
}

/** What the shared preparation reports: each step with the rows it kept, and the definitions every analysis uses. */
export interface PreparationReport { steps: { step: string; rows_before?: number; rows_after?: number; note: string }[]; definitions: string[] }

/** Run the shared preparation alone in the sandbox, to check it before any analysis builds on it. */
export function runPreparation(python: string, dir: string, prep: string, data: Record<string, string>): Promise<{ ok: boolean; report?: PreparationReport; error?: string }> {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'prepare.py'), harness('', prep, 'preparation'))
  writeFileSync(join(dir, 'data.json'), JSON.stringify(data, null, 2))
  const run = sealed(python, dir, 'prepare.py')
  if (!run) return Promise.resolve({ ok: false, error: UNSEALED })
  return new Promise((resolve) => {
    execFile(run[0], run[1], { cwd: dir, timeout: TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, env: { PATH: '/usr/bin:/bin', HOME: dir, MPLCONFIGDIR: dir } }, (error, stdout, stderr) => {
      if (error) return resolve({ ok: false, error: (stderr || error.message).split('\n').slice(-12).join('\n').slice(0, 1500) })
      try {
        const raw = JSON.parse(stdout.trim().split('\n').filter(Boolean).at(-1) ?? '{}')
        // A preparation that reports no steps has not been checked, so nothing builds on it: it is written again.
        if (!Array.isArray(raw?.steps)) return resolve({ ok: false, error: 'prepare() returned no report of its steps: its "report" must list each step with the rows before and after it' })
        const steps = raw.steps.map((s: any) => ({
          step: String(s?.step ?? ''), note: String(s?.note ?? ''),
          ...(num(s?.rows_before) !== undefined ? { rows_before: num(s.rows_before) } : {}), ...(num(s?.rows_after) !== undefined ? { rows_after: num(s.rows_after) } : {}),
        })).filter((s: { step: string }) => s.step)
        resolve({ ok: true, report: { steps, definitions: (Array.isArray(raw?.definitions) ? raw.definitions : []).map(String) } })
      } catch (e) {
        resolve({ ok: false, error: `prepare() must return a dict whose "report" holds its steps and definitions: ${(e as Error).message}` })
      }
    })
  })
}

/**
 * Analyses grouped for writing: those that refer to one another (P5 builds on P1's bounds) are written together, so
 * they use one method; the rest are packed a few to a call. A group too large for one call is split in plan order,
 * and the shared methods keep its parts consistent.
 */
export function dependencyBatches<T extends { id: string; question: string; method: string; uncertainty: string; checks: string[] }>(plan: T[], size = 3, largest = 4): T[][] {
  const ids = new Set(plan.map((p) => p.id))
  const parent = new Map(plan.map((p) => [p.id, p.id]))
  const find = (x: string): string => parent.get(x) === x ? x : find(parent.get(x)!)
  for (const p of plan) {
    const text = [p.question, p.method, p.uncertainty, ...p.checks].join(' ')
    for (const ref of text.match(/\b[AP]\d+\b/g) ?? []) if (ref !== p.id && ids.has(ref)) parent.set(find(ref), find(p.id))
  }
  const components = new Map<string, T[]>()
  for (const p of plan) components.set(find(p.id), [...(components.get(find(p.id)) ?? []), p])
  const batches: T[][] = []
  let open: T[] = []
  for (const group of components.values()) {
    if (group.length > 1) {
      for (let i = 0; i < group.length; i += largest) batches.push(group.slice(i, i + largest))
      continue
    }
    open.push(group[0])
    if (open.length === size) { batches.push(open); open = [] }
  }
  if (open.length) batches.push(open)
  return batches
}

const num = (x: unknown) => typeof x === 'number' && Number.isFinite(x) ? x : undefined
/** A table's bound: a number, or the word for an infinite one. */
const bound = (x: unknown) => num(x) ?? (x === 'infinity' || x === 'minus infinity' ? x : undefined)

/** What an analysis printed, kept only where it is well formed: named finite numbers, and checks that say whether they hold. */
export function readRun(stdout: string): { results: AnalysisResult[]; checks: AssumptionCheck[]; tables: AnalysisTable[]; missing: MissingEstimate[] } {
  const line = stdout.trim().split('\n').filter(Boolean).at(-1) ?? '{}'
  const raw = JSON.parse(line)
  // The findings, each with the planned estimate it reports (an analysis written before estimates printed them as results).
  const listed = Array.isArray(raw?.findings) ? raw.findings : Array.isArray(raw?.results) ? raw.results : []
  const results: AnalysisResult[] = listed.flatMap((r: any) => {
    const value = num(r?.value)
    if (value === undefined || !r?.name) return []
    return [{
      name: String(r.name), value, method: String(r.method ?? ''), ...(r.unit ? { unit: String(r.unit) } : {}),
      ...(num(r.n) !== undefined ? { n: num(r.n) } : {}), ...(num(r.count) !== undefined ? { count: num(r.count) } : {}),
      ...(num(r.ci_low) !== undefined && num(r.ci_high) !== undefined ? { ci_low: num(r.ci_low), ci_high: num(r.ci_high), ci_level: num(r.ci_level) ?? 0.95 } : {}),
      ...(num(r.estimate) !== undefined ? { estimate: num(r.estimate) } : {}), ...(r.group ? { group: String(r.group) } : {}),
    }]
  })
  const checks: AssumptionCheck[] = (Array.isArray(raw?.checks) ? raw.checks : []).flatMap((c: any) => c?.assumption ? [{
    assumption: String(c.assumption), method: String(c.method ?? ''), holds: !!c.holds, note: String(c.note ?? ''),
    ...(num(c.statistic) !== undefined ? { statistic: num(c.statistic) } : {}), ...(num(c.p) !== undefined ? { p: num(c.p) } : {}),
  }] : [])
  // The harness wrote each table whole and printed what it holds.
  const tables: AnalysisTable[] = (Array.isArray(raw?.tables) ? raw.tables : []).flatMap((t: any) => t?.file ? [{
    name: String(t.name ?? ''), about: String(t.about ?? ''), file: String(t.file), rows: num(t.rows) ?? 0,
    columns: (Array.isArray(t.columns) ? t.columns : []).map(String),
    dims: (Array.isArray(t.dims) ? t.dims : []).flatMap((d: any) => d?.name ? [{
      name: String(d.name), levels: num(d.levels) ?? 0, ...(Array.isArray(d.values) ? { values: d.values.map(String) } : {}),
      ...(bound(d.min) !== undefined ? { min: bound(d.min) } : {}), ...(bound(d.max) !== undefined ? { max: bound(d.max) } : {}),
    }] : []),
  }] : [])
  const missing: MissingEstimate[] = (Array.isArray(raw?.missing) ? raw.missing : []).flatMap((m: any) => num(m?.estimate) !== undefined ? [{ estimate: num(m.estimate)!, ...(m.group ? { group: String(m.group) } : {}), why: String(m.why ?? '') }] : [])
  return { results, checks, tables, missing }
}

const cell = (x: unknown) => {
  const text = x === undefined || x === null ? '' : String(x)
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/**
 * A column that places a table's rows, described as the harness describes one: a number by its range, a category by
 * its values that repeat (never one that occurs once, and none for a column of mostly distinct values, which may
 * identify people).
 */
function dimension(name: string, column: (string | number | undefined)[]): AnalysisTable['dims'][number] {
  const present = column.filter((x): x is string | number => x !== undefined && x !== '')
  if (present.every((x) => typeof x === 'number')) {
    const xs = present as number[]
    return { name, levels: new Set(xs).size, ...(xs.length ? { min: xs.reduce((a, b) => Math.min(a, b)), max: xs.reduce((a, b) => Math.max(a, b)) } : {}) }
  }
  const counts = new Map<string, number>()
  for (const x of present) counts.set(String(x), (counts.get(String(x)) ?? 0) + 1)
  const category = counts.size <= CATEGORY_LEVELS && counts.size <= present.length / 2
  return { name, levels: counts.size, values: category ? [...counts].filter(([, k]) => k >= 2).map(([v]) => v) : [] }
}

/**
 * Findings kept whole as a table in an analysis's folder (dir), beside the tables the harness writes: one row each,
 * placed by the estimate it reports and its group.
 */
export function findingsTable(dir: string, name: string, about: string, findings: AnalysisResult[]): AnalysisTable {
  const columns = (['estimate', 'group', 'name', 'value', 'unit', 'n', 'count', 'ci_low', 'ci_high', 'ci_level', 'method'] as const).filter((c) => findings.some((r) => r[c] !== undefined))
  const safe = name.replace(/[^A-Za-z0-9_-]/g, '_') || 'findings'
  mkdirSync(join(dir, 'tables'), { recursive: true })
  let file = join('tables', `${safe}.csv`)
  for (let n = 2; existsSync(join(dir, file)); n++) file = join('tables', `${safe}-${n}.csv`)
  writeFileSync(join(dir, file), [columns.join(','), ...findings.map((r) => columns.map((c) => cell(r[c])).join(','))].join('\n') + '\n')
  return {
    name, about, file, rows: findings.length, columns: [...columns],
    dims: (['estimate', 'group'] as const).filter((c) => columns.includes(c)).map((c) => dimension(c, findings.map((r) => r[c]))),
    estimates: [...new Set(findings.flatMap((r) => r.estimate === undefined ? [] : [r.estimate]))].sort((x, y) => x - y),
  }
}

/** Run one analysis in the sandbox: its own folder, the datasets as CSV paths, no network, a time limit; with the shared preparation first, when there is one. */
export function runAnalysis(python: string, dir: string, code: string, data: Record<string, string>, prep = ''): Promise<AnalysisRun> {
  mkdirSync(dir, { recursive: true })
  // The tables of an earlier attempt are not this run's.
  rmSync(join(dir, 'tables'), { recursive: true, force: true })
  writeFileSync(join(dir, 'analysis.py'), harness(code, prep))
  writeFileSync(join(dir, 'data.json'), JSON.stringify(data, null, 2))
  const started = Date.now()
  const sealedRun = sealed(python, dir, 'analysis.py')
  if (!sealedRun) return Promise.resolve({ ok: false, results: [], checks: [], error: UNSEALED, ms: 0 })
  return new Promise((resolve) => {
    execFile(sealedRun[0], sealedRun[1], { cwd: dir, timeout: TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, env: { PATH: '/usr/bin:/bin', HOME: dir, MPLCONFIGDIR: dir } }, (error, stdout, stderr) => {
      const ms = Date.now() - started
      if (error) return resolve({ ok: false, results: [], checks: [], error: (stderr || error.message).split('\n').slice(-12).join('\n').slice(0, 1500), stderr, ms })
      try {
        const { results, checks, tables, missing } = readRun(stdout)
        // A run that could give none of its estimates still ran: its tables and its reasons are kept.
        if (!results.length && !tables.length && !missing.length) return resolve({ ok: false, results, checks, tables, missing, error: 'run() returned no findings with a name and a finite value, no tables and no missing estimates', stderr, ms })
        resolve({ ok: true, results, checks, tables, missing, stderr, ms })
      } catch (e) {
        resolve({ ok: false, results: [], checks: [], error: `the output was not the JSON run() should return: ${(e as Error).message}`, stderr, ms })
      }
    })
  })
}

/** A number as a reader should see it: four significant figures at most, thousands separated. */
export function formatNumber(x: number): string {
  if (!Number.isFinite(x)) return String(x)
  if (Number.isInteger(x)) return x.toLocaleString('en-US')
  const digits = Math.abs(x) >= 1000 ? 1 : Math.max(0, 3 - Math.floor(Math.log10(Math.abs(x) || 1)))
  // toFixed takes at most 100 decimals: a number too small for them is written with its exponent, to four figures.
  if (digits > 100) return String(Number(x.toPrecision(4)))
  return Number(x.toFixed(digits)).toLocaleString('en-US', { maximumFractionDigits: digits })
}

// A unit prints as a unit: a qualifier the code gave it ("ms (label)": milliseconds, as the column is labelled) goes
// with the method, not after every number.
const printedUnit = (r: AnalysisResult) => r.unit && r.unit !== 'share' ? r.unit.replace(/\s*\(label\)\s*$/, '').trim() : ''

/** What a finding's summary ends with: the method that computed it, with its unit's qualifier where the code gave one. */
export function resultMethod(r: AnalysisResult): string {
  const unit = printedUnit(r)
  return `${r.method}${unit && unit !== r.unit ? `; unit: ${r.unit}` : ''}`
}

/** A result as the paper states it: a share with its count and n, a number with its unit, each with its interval when it has one. */
export function formatResult(r: AnalysisResult): { value: string; ci: string; summary: string } {
  const share = r.unit === 'share'
  const unit = printedUnit(r)
  const show = (x: number) => share ? `${formatNumber(x * 100)}%` : `${formatNumber(x)}${unit ? ` ${unit}` : ''}`
  const value = share && r.count !== undefined && r.n !== undefined ? `${show(r.value)} (${formatNumber(r.count)} of ${formatNumber(r.n)})` : show(r.value)
  const ci = r.ci_low !== undefined && r.ci_high !== undefined ? `${Math.round((r.ci_level ?? 0.95) * 100)}% CI ${show(r.ci_low)} to ${show(r.ci_high)}` : ''
  const summary = `${r.name}: ${value}${ci ? ` (${ci})` : ''}${r.n !== undefined && !share ? `, n = ${formatNumber(r.n)}` : ''}; ${resultMethod(r)}`
  return { value, ci, summary }
}
