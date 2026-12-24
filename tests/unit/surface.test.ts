// The writing surface's rules that need no page: what one character is, and
// where a place in a line goes when the line is changed elsewhere.
import { describe, expect, it } from 'vitest'
import { firstGraphemeLength, shiftOffset } from '../../src/surface/surface.js'

describe('firstGraphemeLength', () => {
  it('takes one character as the reader sees it: an emoji or an accented letter whole', () => {
    expect(firstGraphemeLength('😀abc')).toBe(2)
    expect(firstGraphemeLength('e\u0301x')).toBe(2)
    expect(firstGraphemeLength('abc')).toBe(1)
    expect(firstGraphemeLength('')).toBe(0)
  })
})

describe('shiftOffset', () => {
  it('keeps a place before the change, moves one after it with the text, and puts one inside it where it starts', () => {
    expect(shiftOffset('gamma delta', 'gamma delta more', 5)).toBe(5)
    expect(shiftOffset('alpha beta', 'new alpha beta', 6)).toBe(10)
    expect(shiftOffset('one two three', 'one 2 three', 6)).toBe(4)
  })
})
