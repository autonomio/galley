import type { EditProposal } from '../types.js'

/**
 * Locate an edit's target in the document as a character range. Null when
 * `old` is not there, is there once but every context given disagrees with
 * it, or is there more than once and the contexts cannot single one out. A
 * pure insertion (`old` empty) is a zero-width range right after
 * `context_before`; it is never placed blind.
 */
export function findEditRange(text: string, edit: EditProposal): { start: number, end: number } | null {
  const before = edit.context_before || ''
  const after = edit.context_after || ''
  if (edit.old === '') {
    if (!before) return null // pure insertion with no anchor is unsafe
    const occurrences = allOccurrences(text, before)
    if (occurrences.length === 0) return null
    if (occurrences.length === 1) {
      const pos = occurrences[0] + before.length
      return { start: pos, end: pos }
    }
    for (const idx of occurrences) {
      const followStart = idx + before.length
      const follow = text.slice(followStart, followStart + after.length)
      if (after && follow === after) return { start: followStart, end: followStart }
    }
    return null
  }
  const occurrences = allOccurrences(text, edit.old)
  if (occurrences.length === 0) return null
  if (occurrences.length === 1) {
    const idx = occurrences[0]
    const left = text.slice(Math.max(0, idx - before.length), idx)
    const right = text.slice(idx + edit.old.length, idx + edit.old.length + after.length)
    // A lone occurrence is the target unless every context given disagrees
    // with it: then the target is gone, and this is other text that happens
    // to say the same.
    if ((before || after) && !(before && left === before) && !(after && right === after)) return null
    return { start: idx, end: idx + edit.old.length }
  }
  // Multiple matches — refuse to guess. At least one context anchor must be
  // supplied and must positively single out an occurrence; otherwise it is
  // a conflict and the agent can be asked for more context.
  if (!before && !after) return null
  for (const idx of occurrences) {
    const left = text.slice(Math.max(0, idx - before.length), idx)
    const right = text.slice(idx + edit.old.length, idx + edit.old.length + after.length)
    if ((!before || left === before) && (!after || right === after)) {
      return { start: idx, end: idx + edit.old.length }
    }
  }
  return null
}

export function allOccurrences(text: string, needle: string): number[] {
  if (!needle) return []
  const out: number[] = []
  for (let idx = text.indexOf(needle); idx >= 0; idx = text.indexOf(needle, idx + 1)) out.push(idx)
  return out
}

/** The edit applied to `text`, or null when it cannot be located. */
export function applyEdit(text: string, edit: EditProposal): { text: string, start: number } | null {
  const range = findEditRange(text, edit)
  if (!range) return null
  return { text: text.slice(0, range.start) + edit.new + text.slice(range.end), start: range.start }
}

/**
 * Take back an edit where it was applied (`applied`, as applyEdit returned
 * it), from `text` as it is now. It is put back by position, not found again:
 * a deletion's inverse is an insertion, which may have nothing before it to
 * anchor on. Typing since is kept when it lies wholly after or wholly before
 * the edit; null when it reached into the edit.
 */
export function withdrawEdit(text: string, applied: { text: string, start: number }, edit: EditProposal): string | null {
  const end = applied.start + edit.new.length
  const at = text.startsWith(applied.text.slice(0, end)) ? applied.start
    : text.endsWith(applied.text.slice(applied.start)) ? text.length - (applied.text.length - applied.start)
      : -1
  if (at < 0) return null
  return text.slice(0, at) + edit.old + text.slice(at + edit.new.length)
}
