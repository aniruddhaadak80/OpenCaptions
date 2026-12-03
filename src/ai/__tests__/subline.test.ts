import { describe, expect, it } from 'vitest'
import { wrapLines } from '../subline'

const measure = (s: string) => Array.from(s).length * 10

describe('wrapLines', () => {
  it('keeps short text on one line', () => {
    expect(wrapLines('Hola mundo', 200, measure)).toEqual(['Hola mundo'])
  })
  it('wraps greedily and caps lines with an ellipsis', () => {
    const lines = wrapLines('uno dos tres cuatro cinco seis siete ocho nueve diez', 120, measure)
    expect(lines.length).toBe(2)
    expect(lines.every((l) => measure(l.replace('…', '')) <= 120)).toBe(true)
    expect(lines[1].endsWith('…')).toBe(true)
  })
  it('wraps unspaced scripts by character', () => {
    const lines = wrapLines('这是一个很长的中文句子需要换行', 60, measure, 3)
    expect(lines[0]).toBe('这是一个很长')
    expect(lines.length).toBe(3)
  })
})
