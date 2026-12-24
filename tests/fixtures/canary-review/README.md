# A recorded Canary review

The PRISMA 2020 work (#95, #97–#107) is tested against this one finished Canary review, offline. Galley upgrades Canary to the tip of its main before every use (#89), so a test against a live Canary would change whenever Canary does, and a live review takes hours.

## The review

- Run `galley-prisma-fixture-96-202612241342`, submitted on 2026-12-24 through galley's own `submitReview`, with the declaration a paper's review sends and a target of 8 papers. `recording.json` has every detail.
- The question: *In randomized controlled trials of primary total knee arthroplasty, how much does intravenous tranexamic acid reduce total blood loss compared with placebo?* It is narrow and clinical, and its trials report one outcome in one unit, so that Canary has figures to group (#103).
- Canary 0.16.0, commit `4f5e6bf`. All 34 engine sources the bundle records match the installed copy (`canary.engine_sources_matching` in `recording.json`), so the run was made on that copy.
- Canary took 90 minutes and ended the run `partial` and answered, from 9 papers (4 core, 5 supporting). It holds 10 studies with 16 results, 8 of them with an estimate, and 6 syntheses: three summaries of effect estimates without a meta-analysis, two results imported from earlier meta-analyses, and one other. None is a statistical synthesis, and no analysis was imported, so `analyses.json` is empty.
- Canary's checklist has 8 items complete, 17 partial and 29 missing. The title is not reported as a systematic review: its list of unfinished work names three OpenAlex searches that stopped after their first page, because OpenAlex refused keyless paging (HTTP 401), and screening that stopped at the paper target.
- The recorder then added these decisions with `POST /api/runs/{key}/review-decisions`, shaped as Canary's dashboard records them, by "Fixture Author":
  - `disclosure:registration`: unregistered;
  - `disclosure:support`: none;
  - `disclosure:materials:extracted_data`: on request, with no contact given, so that Canary warns about it (#102);
  - `prisma:23a:1`: reported, the authors' answer to an element of checklist item 23a (#101).

## The files

| Route | File | Size | Kept |
|:---|:---|---:|:---|
| `GET /api/runs` | `runs.json` | 72 B | this run's row, with only the fields galley reads |
| `GET /api/runs/{key}` | `run.json` | 115 B | only the fields galley reads |
| `GET /api/runs/{key}/bundle` | `bundle.json` | 357 KB | only the fields galley reads, of 11.8 MB |
| `GET /api/runs/{key}/prisma/checklist` | `prisma/checklist.json` | 117 KB | whole |
| `GET /api/runs/{key}/prisma/methods` | `prisma/methods.json` | 798 KB | whole |
| `GET /api/runs/{key}/prisma/protocol` | `prisma/protocol.json` | 16 KB | whole |
| `GET /api/runs/{key}/prisma/report` | `prisma/report.html` | 96 KB | whole |
| `GET /api/runs/{key}/studies` | `studies.json` | 756 KB | whole |
| `GET /api/runs/{key}/syntheses` | `syntheses.json` | 11 KB | whole |
| `GET /api/runs/{key}/analyses` | `analyses.json` | 73 B | whole |
| `GET /api/runs/{key}/review-decisions` | `review-decisions.json` | 3 KB | whole |

The runs list and the run carry this machine's paths and process IDs, and the bundle is large, so these keep only the fields galley reads, as `reads.ts` lists them. Importing the trimmed bundle gives the same paper as importing the whole one. The PRISMA routes are kept whole, because the tickets that read them are not written yet. Most of their bytes are the study table's editions in `studies.json` and the appendix sections in `prisma/methods.json`. The JSON is compact; read it with `jq`.

## In tests

```ts
import { reviewBundle } from '../../src/engine/literature.js'
import { recorded, replayCanary } from '../fixtures/canary-review/replay.js'

const replay = await replayCanary() // serves the recording on a free port and points CANARY_RUNS_PORT at it
try {
  const bundle = await reviewBundle(replay.key) // galley's own client, answered from the recording
  const checklist = await (await fetch(`http://127.0.0.1:${replay.port}/api/runs/${replay.key}/prisma/checklist`)).json()
  replay.requests // everything galley sent, with the bodies of its POSTs
} finally {
  await replay.close() // also puts CANARY_RUNS_PORT back
}
```

- `recorded(route)` reads one recorded response without a server, for a test of a pure function: `recorded('/api/runs/{key}/studies')`.
- The replay accepts a submitted review, answering with the recorded run's key, and a posted decision. Neither changes what it answers. Any other route answers 404.
- A test that submits a review (`submitReview`, `ensureCanary`) also sets `GALLEY_CANARY_PYTHON`, so that galley leaves the installed Canary as it is, and `HOME`, so that galley's lock stays in the test's folder.
- `tests/unit/canary-replay.test.ts` uses it so.

## The contract test

`tests/unit/canary-contract.test.ts` fetches the recorded routes from a live Canary on galley's port (`CANARY_RUNS_PORT`, else 8789). It fails naming each field in `reads.ts` that the recording holds and Canary no longer returns. It is skipped when no Canary answers, or when that Canary does not hold the recorded run, finished. When galley starts reading another field from Canary, add its path to `reads.ts`, so that the contract test watches it.

## Re-recording

```sh
npm run record:canary
```

This records the run `recording.json` names again, from the Canary on galley's port, and adds any of the decisions it lacks. It takes under a minute.

`npm run record:canary -- --new` starts a fresh review with the same question and target through galley's `submitReview`, waits for it to end and records it. That takes hours and spends OpenAlex credits. Before it submits, galley brings Canary to the tip of its main and, when no review runs on it, restarts the service on the port on the new copy. When that service is someone else's, set `GALLEY_CANARY_PYTHON` to Canary's interpreter (`~/.local/share/uv/tools/canary/bin/python3`), so that galley neither upgrades Canary nor restarts the service; the first recording ran so. A review outlives a terminal session only as a launchd job: the first recording ran as one, logging to `~/Library/Logs/galley-canary-fixture.log`. `record.mjs` lists its other options.
