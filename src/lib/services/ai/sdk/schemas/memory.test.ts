import { describe, expect, it } from 'vitest'
import { memoryRecords } from './memory'

describe('memoryRecords', () => {
  it('keeps readable records, trimmed, with repeated names merged', () => {
    expect(
      memoryRecords([
        { kind: 'Promise ', text: ' Mira swore to return. ', names: ['Mira', 'mira', ' ', 3] },
      ]),
    ).toEqual([{ kind: 'promise', text: 'Mira swore to return.', names: ['Mira'] }])
  })

  it('reads an unknown kind as an event instead of dropping the record', () => {
    expect(memoryRecords([{ kind: 'vibe', text: 'It rained.', names: [] }])).toEqual([
      { kind: 'event', text: 'It rained.', names: [] },
    ])
  })

  it('drops records with no text, and anything that is not a list', () => {
    expect(memoryRecords([{ kind: 'fact', text: '  ' }, null, 'x'])).toEqual([])
    expect(memoryRecords({ records: [] })).toEqual([])
  })
})
