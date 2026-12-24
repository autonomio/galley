// The analysis of the authors' data: what the code prints is all the paper may
// state, each number with its n and interval, and the code runs sealed off.
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { canSandbox, dependencyBatches, formatNumber, formatResult, readRun, runAnalysis, runPreparation } from '../../src/engine/analysis.js'
import { analysisSeal } from '../../src/engine/sandbox.js'

let dir = ''
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

describe('analysis results', () => {
  it('keeps only named, finite numbers and checks that say whether they hold', () => {
    const { results, checks } = readRun('{"results": [{"name": "p99", "value": 422.2, "unit": "ms", "n": 147, "ci_low": 400.1, "ci_high": 437, "method": "order statistic"}, {"name": "broken", "value": null}], "checks": [{"assumption": "independent trials", "method": "Ljung-Box, lag 10", "p": 0.001, "holds": false, "note": "intervals use a block bootstrap"}]}')
    expect(results).toEqual([{ name: 'p99', value: 422.2, unit: 'ms', n: 147, ci_low: 400.1, ci_high: 437, ci_level: 0.95, method: 'order statistic' }])
    expect(checks).toEqual([{ assumption: 'independent trials', method: 'Ljung-Box, lag 10', p: 0.001, holds: false, note: 'intervals use a block bootstrap' }])
  })

  it('states a share with its count and n, and a number with its unit and interval', () => {
    expect(formatResult({ name: 'on time', value: 75 / 121, unit: 'share', n: 121, count: 75, ci_low: 0.53, ci_high: 0.71, method: 'Wilson' }).value).toBe('61.98% (75 of 121)')
    expect(formatResult({ name: 'p99', value: 10634.4, unit: 'ms', n: 217, ci_low: 10102.5, ci_high: 10699, method: 'order statistic' })).toMatchObject({ value: '10,634.4 ms', ci: '95% CI 10,102.5 ms to 10,699 ms' })
  })

  it('preserves parentheses in units and strips only the label annotation', () => {
    const result = { name: 'viscosity', value: 2, ci_low: 1, ci_high: 3, method: 'bootstrap' }
    for (const unit of ['kg/(m s)', 'kg / (m s)']) {
      expect(formatResult({ ...result, unit })).toMatchObject({ value: `2 ${unit}`, ci: `95% CI 1 ${unit} to 3 ${unit}` })
    }
    expect(formatResult({ ...result, unit: 'ms (label)' })).toMatchObject({ value: '2 ms', ci: '95% CI 1 ms to 3 ms', summary: expect.stringContaining('; unit: ms (label)') })
  })

  it('writes a number too small for its decimals with its exponent', () => {
    expect([formatNumber(1e-100), formatNumber(-1.23456e-120), formatNumber(0.0499)]).toEqual(['1e-100', '-1.235e-120', '0.0499'])
  })
})

describe('writing the analyses', () => {
  it('keeps analyses that build on one another in one call, and packs the rest a few to a call', () => {
    const p = (id: string, uses = '') => ({ id, question: `question ${id}`, method: uses ? `as in ${uses}` : 'a method', uncertainty: '', checks: [] })
    const batches = dependencyBatches([p('P1'), p('P2'), p('P3', 'P1'), p('P4'), p('P5', 'P3'), p('P6'), p('P7')], 3)
    expect(batches.map((b) => b.map((x) => x.id))).toEqual([['P1', 'P3', 'P5'], ['P2', 'P4', 'P6'], ['P7']])
  })
})

describe('sealing an analysis off', () => {
  it('lets it write only to its own folder and reach no network, on macOS and on Linux alike', () => {
    const [mac, flag, policy] = analysisSeal('sandbox-exec', '/w/A1')
    expect([mac, flag]).toEqual(['/usr/bin/sandbox-exec', '-p'])
    expect(policy).toContain('(deny network*)(deny file-write*)(allow file-write* (subpath "/w/A1")')
    const linux = analysisSeal('bwrap', '/w/A1')
    expect(linux[0]).toBe('/usr/bin/bwrap')
    expect(linux).toContain('--unshare-all')
    // Everything read-only first, the folder bound back writable after it, then the command.
    const line = linux.join(' ')
    expect(line.indexOf('--ro-bind / /')).toBeGreaterThan(-1)
    expect(line.indexOf('--bind /w/A1 /w/A1')).toBeGreaterThan(line.indexOf('--ro-bind / /'))
    // Nothing is hidden from it: its data may be anywhere, /tmp included.
    expect(linux).not.toContain('--tmpfs')
    expect(linux.at(-1)).toBe('--')
  })
})

// A Python with numpy and pandas, when this machine has one to test with.
const python = [process.env.GALLEY_ANALYSIS_PYTHON, join(homedir(), '.galley', 'analysis', '.venv', 'bin', 'python'), join(homedir(), '.local', 'share', 'uv', 'tools', 'canary', 'bin', 'python3')].find((p) => p && existsSync(p))

describe.skipIf(!python || !canSandbox())('the sandbox', () => {
  it('runs an analysis on the data it is given, with no network', async () => {
    dir = mkdtempSync(join(tmpdir(), 'galley-test-'))
    writeFileSync(join(dir, 'm1.csv'), `delay\n${Array.from({ length: 200 }, (_, i) => 100 + (i % 50)).join('\n')}\n`)
    const code = `
import socket
def run(data):
    d = data["M1"]["delay"]
    try:
        socket.create_connection(("example.org", 80), timeout=3)
        network = True
    except Exception:
        network = False
    return {"results": [{"name": "median", "value": float(d.median()), "unit": "ms", "n": int(d.size), "method": "sample median"}],
            "checks": [{"assumption": "no network", "method": "a connection attempt", "holds": not network, "note": ""}]}`
    const run = await runAnalysis(python!, join(dir, 'A1'), code, { M1: join(dir, 'm1.csv') })
    expect(run.ok).toBe(true)
    expect(run.results).toEqual([{ name: 'median', value: 124.5, unit: 'ms', n: 200, method: 'sample median' }])
    expect(run.checks[0].holds).toBe(true)
  })

  it('checks the shared preparation once, and starts every analysis from what it prepared', async () => {
    dir = mkdtempSync(join(tmpdir(), 'galley-test-'))
    writeFileSync(join(dir, 'm1.csv'), `delay\n${Array.from({ length: 200 }, (_, i) => 100 + (i % 50)).join('\n')}\n\n`)
    const prep = `
def prepare(data):
    raw = data["M1"]["delay"]
    delays = raw.dropna()
    return {"delays": delays, "report": {"steps": [{"step": "keep recorded delays", "rows_before": int(raw.size), "rows_after": int(delays.size), "note": "blank rows dropped"}], "definitions": ["delays are in ms"]}}

def p95(x):
    return float(x.quantile(0.95))`
    const checked = await runPreparation(python!, join(dir, 'preparation'), prep, { M1: join(dir, 'm1.csv') })
    expect(checked).toEqual({ ok: true, report: { steps: [{ step: 'keep recorded delays', rows_before: 200, rows_after: 200, note: 'blank rows dropped' }], definitions: ['delays are in ms'] } })
    const run = await runAnalysis(python!, join(dir, 'P1'), 'def run(prepared, data):\n    d = prepared["delays"]\n    return {"results": [{"name": "p95", "value": p95(d), "unit": "ms", "n": int(d.size), "method": "sample quantile"}], "checks": []}', { M1: join(dir, 'm1.csv') }, prep)
    expect(run.results).toEqual([{ name: 'p95', value: 147, unit: 'ms', n: 200, method: 'sample quantile' }])
  })

  it('does not pass a preparation that reports none of its steps', async () => {
    dir = mkdtempSync(join(tmpdir(), 'galley-test-'))
    writeFileSync(join(dir, 'm1.csv'), 'delay\n1\n2\n')
    const checked = await runPreparation(python!, join(dir, 'preparation'), 'def prepare(data):\n    return {"delays": data["M1"]["delay"]}', { M1: join(dir, 'm1.csv') })
    expect(checked).toMatchObject({ ok: false, error: expect.stringContaining('no report of its steps') })
  })
})
