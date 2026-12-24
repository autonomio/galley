// The comments column's cards: level with their passages, never over one another, never above the page,
// and never markup taken from a shared note.
import { describe, expect, it } from 'vitest'
import { stack } from '../../src/editor/margin.js'
import { faceHtml, labelsHtml } from '../../src/editor/notes.js'
import type { AnnotationAuthor, AnnotationLabel } from '../../src/types.js'

describe('a note\'s metadata', () => {
  it('goes into a card or a thread as text, whatever tone a shared note gives', () => {
    const tone = '"><img src=x onerror=alert(1)>'
    const face = faceHtml({ name: 'Referee', kind: 'agent', tone: tone as AnnotationAuthor['tone'] }, 'You')
    const labels = labelsHtml([{ text: 'material', tone: tone as AnnotationLabel['tone'] }])
    for (const html of [face, labels]) {
      expect(html).not.toContain('<img')
      expect(html).toContain('data-tone="&quot;&gt;&lt;img')
    }
  })
})

describe('stack', () => {
  it('puts each card level with its passage, or just below the card before it', () => {
    expect(stack([{ top: 10, height: 50 }, { top: 30, height: 20 }, { top: 200, height: 10 }])).toEqual([10, 68, 200])
  })

  it('keeps the open card level with its passage, the cards before it moving up, but never above the page', () => {
    expect(stack([{ top: 100, height: 40 }, { top: 110, height: 40 }], 1)).toEqual([62, 110])
    expect(stack([{ top: 10, height: 40 }, { top: 20, height: 40 }], 1)).toEqual([0, 48])
  })
})
