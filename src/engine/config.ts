// Who plays which seat, and the dials a paper can turn. A paper's paper.json
// overrides any of these; nothing else does.
import { LEGACY_MODELS, LEGACY_LIGHT_MODELS, modelSpec, type ModelRouting } from './model-catalog.js'
import type { SoftwareRole } from '../core/software-subject.js'
import type { DatasetUnit, Material } from './materials.js'
import type { ModelSpec } from './models.js'
import type { Family, Seat } from './types.js'
import type { WorldModelConfig } from './worldmodel.js'

/** Each family's legacy default model, as a label. The AI statement names the models the run's calls actually ran on instead. */
export const FAMILY_NAMES: Record<Family, string> = {
  claude: 'Claude Opus 5.5',
  gpt: 'GPT-6.2 Sol',
  gemini: 'Gemini 4 Carbon',
}

export interface RefereeSeat {
  seat: string
  family: Family
  brief: string
}

/** The materials of a review whose availability PRISMA asks for, by Canary's names for them. */
export type ReviewMaterial = 'forms' | 'extracted_data' | 'analysis_data' | 'code' | 'other'

export interface Author {
  name: string
  affiliation?: string
  email?: string
  orcid?: string
}

/** One pipeline, two branches: a paper, or a thesis that can become one later. */
export type Mode = 'paper' | 'thesis'
/** Extend builds on what the field holds, contest goes against it, reframe goes beyond it onto another axis. */
export type Stance = 'extend' | 'contest' | 'reframe'

export interface PaperConfig {
  /** Overrides the title the system chooses. */
  title?: string
  /** Filled into the byline at typesetting only; never sent to a model. */
  authors: Author[]
  venue: string
  words: number
  /** Typst bibliography style name, used for the PDF. */
  citationStyle: string
  /** autonomous: defaults decide; assisted: load-bearing citations and answers to critical findings wait for you; propose: no answer to a referee changes the text without your Accept. */
  dial: 'autonomous' | 'assisted' | 'propose'
  citations: 'auto' | 'choose' | 'mixed'
  rounds: number
  fixAttempts: number
  candidatesPerClaim: number
  seats: Record<Exclude<Seat, 'referee' | 'adjudicator'>, Family>
  referees: RefereeSeat[]
  routing?: ModelRouting
  models: Partial<Record<Family, { model: string; effort: string }>>
  /** The lighter settings that answer, judge and settle single referee findings; defaults to LIGHT_MODELS. */
  lightModels?: Partial<Record<Family, { model: string; effort: string }>>
  /** Behaviors switched off for this paper. */
  off: string[]
  /**
   * Append the claim ledger (every claim, its standing and its sources) to the manuscript. Default false: a claim's
   * standing is the authors' to see beside the text and in the evidence package, not the paper's to print.
   */
  ledgerAppendix?: boolean
  /** Where the manuscript's editor document goes; defaults to the paper's own editor/ folder. */
  editorDir?: string
  /** The editor document the paper is written into, by its exact name: the document the project started from. Defaults to the folder's name. */
  editorDoc?: string
  /** Statements only the authors can make; each one left empty is a sign-off item. */
  declarations?: {
    availability?: string; competing_interests?: string; funding?: string; acknowledgements?: string
    /**
     * A paper that is the review also declares what PRISMA asks of a review (review-declarations.ts): its registration
     * (registry and number, or "not registered"), its protocol (a link, or "not prepared"), the amendments to it, the
     * role of the funders and sponsors, how competing interests were managed, and for each material whether it is
     * public (an HTTPS link), available on request (a contact email or request form) or not available, and its
     * one-line description. Until the authors give one, galley's draft of it is recorded only as galley's proposal.
     */
    registration?: string; protocol?: string; amendments?: string; sponsor_roles?: string; interest_management?: string
    materials?: Partial<Record<ReviewMaterial, string>>
    description?: string
  }
  /**
   * A paper that is the review can have Canary screen every record its searches retrieve, rather than the records that
   * cover most of the question: it takes many times longer, and galley resumes it after a budget stop.
   */
  screenAll?: boolean
  /** The datasets, documents and links the paper draws on, copied into the paper's materials folder when it starts. */
  materials?: Material[]
  /** Datasets as units: each one's files (as materials) under one name, with where the data comes from. */
  datasets?: DatasetUnit[]
  /**
   * Look on the web for the primary document a claim rests on (the issuer's own rules, standards, specifications,
   * datasheets or reports) when the scholarly index has no source for it. On unless set to false.
   */
  webSources?: boolean
  /**
   * A Resolvent world model the paper's sources come from: only its sources (the default), or its sources first and then
   * the literature and the web. See worldmodel.ts.
   */
  worldModel?: WorldModelConfig
  /** What the run makes: a paper (the default), or a thesis, formulated from the seed and the literature and handed back as a brief. */
  mode?: Mode
  /** A thesis's stance toward what the field holds: build on it, contest it, or reframe it. */
  stance?: Stance
  softwareCommit?: string
  softwareRole?: SoftwareRole
  /** Include a literature review, run by Canary: as its own section, or (load-bearing) as the paper's main contribution. */
  literatureReview?: boolean | 'load-bearing'
  /** Include a Monte Carlo simulation the author designs and galley runs on this machine: in support, or (load-bearing) as what the main contribution rests on. */
  simulation?: boolean | 'load-bearing'
  /**
   * The model families this paper may use; all three unless set. A family that is off hands its seats on: the author's
   * seat goes to the first family on (Claude, GPT, Gemini), and every checking seat to a family other than the author's.
   */
  families?: Family[]
}

export const FAMILIES: Family[] = ['claude', 'gpt', 'gemini']

/** The families a paper may use, in the order the author's seat prefers them. */
export const familiesOn = (config: Pick<PaperConfig, 'families'>): Family[] => FAMILIES.filter((f) => (config.families ?? FAMILIES).includes(f))

/**
 * Seats for the families that are on. The author keeps its family if it is on, else the first family on writes; every
 * seat that checks the author's work (checker, challenger, verifier, the referees) keeps its family if that is on and
 * is not the author's, else goes to a family that is, so no family ever checks its own writing. The checker also picks
 * among the challenger's directions, so with a third family on it sits on neither the author's nor the challenger's.
 */
export function applyFamilies<T extends Pick<PaperConfig, 'families' | 'seats' | 'referees'>>(config: T): T {
  const on = familiesOn(config)
  if (on.length < 2) throw new Error('a paper needs at least two model families: one writes, another checks')
  const author = on.includes(config.seats.author) ? config.seats.author : on[0]
  const away = (f: Family, also?: Family) => f !== author && f !== also && on.includes(f) ? f : on.find((x) => x !== author && x !== also) ?? on.find((x) => x !== author)!
  const challenger = away(config.seats.challenger)
  return {
    ...config,
    seats: { author, checker: away(config.seats.checker, challenger), challenger, verifier: away(config.seats.verifier) },
    referees: config.referees.map((r) => ({ ...r, family: away(r.family) })),
  }
}

/** The family that settles a dispute between the author and a referee: one that is neither, among those on; none when only two are on. */
export function adjudicatorFor(config: Pick<PaperConfig, 'families'>, author: Family, raising: Family): Family | null {
  return familiesOn(config).find((f) => f !== author && f !== raising) ?? null
}

export const DEFAULT_REFEREES: RefereeSeat[] = [
  {
    seat: 'methods',
    family: 'gpt',
    brief: 'You are the methods referee. You read the paper\'s numbers and claims against what supports them. Compare every statement the paper '
      + 'makes about its data and analyses with the analysis records given with it (the measurements and their assumption checks): a number, '
      + 'interval, direction or comparison a record contradicts, or a method described other than the records show, breaks the paper unless the '
      + 'paper says why it reads the record differently. So does a conclusion stated as a finding that its evidence does not support.',
  },
  {
    seat: 'field',
    family: 'gemini',
    brief: 'You are a referee from inside the host field. You read the paper as the field would: a finding it states that contradicts the field\'s '
      + 'established results, as the passages it cites or its positioning give them, breaks the paper unless the paper says why it departs from them.',
  },
  {
    seat: 'citations',
    family: 'gpt',
    brief: 'You are the citations referee. Check each citation against the passage it rests on: a sentence that claims more than its cited passage '
      + 'says, or other than it says, or that credits a work with what its passage does not state, breaks the paper.',
  },
  {
    seat: 'editor',
    family: 'gemini',
    brief: 'You are the desk editor and an intelligent outsider. You read for what keeps a reader from using the paper: a core part that is empty '
      + 'or unreadable (a table or a figure, a heading with nothing under it, a result the text refers to that is not there), or a title, abstract '
      + 'or headline that states what the paper does not support.',
  },
]

export function defaultConfig(): PaperConfig {
  return {
    authors: [],
    venue: 'preprint (arXiv)',
    words: 7000,
    citationStyle: 'apa',
    dial: 'autonomous',
    citations: 'auto',
    rounds: 2,
    fixAttempts: 3,
    candidatesPerClaim: 10,
    seats: { author: 'claude', checker: 'gpt', challenger: 'gemini', verifier: 'gemini' },
    referees: DEFAULT_REFEREES,
    models: {},
    off: [],
  }
}

export function specFor(config: PaperConfig, family: Family): ModelSpec {
  const chosen = config.models[family]
  return chosen ? { family, ...chosen } : modelSpec(LEGACY_MODELS[family])
}

export function lightSpecFor(config: PaperConfig, family: Family): ModelSpec {
  const chosen = config.lightModels?.[family]
  return chosen ? { family, ...chosen } : modelSpec(LEGACY_LIGHT_MODELS[family])
}
