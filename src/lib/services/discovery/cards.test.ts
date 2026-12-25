import { describe, expect, it } from 'vitest'
import { appendUniqueCards, cardKey } from './cards'
import type { DiscoveryCard } from './types'

function card(overrides: Partial<DiscoveryCard>): DiscoveryCard {
  return {
    id: 'goblin',
    name: 'Goblin',
    creator: 'someone',
    description: '',
    avatarUrl: '',
    tags: [],
    source: 'chub',
    type: 'character',
    nsfw: false,
    ...overrides,
  }
}

describe('appendUniqueCards', () => {
  it('drops a card repeated within a page, keeping the first one in place', () => {
    const first = card({ id: 'a', name: 'First' })
    const other = card({ id: 'b' })
    const repeat = card({ id: 'a', name: 'Repeat' })

    expect(appendUniqueCards([], [first, other, repeat])).toEqual([first, other])
  })

  it('drops a card an earlier page already listed', () => {
    const listed = [card({ id: 'a' }), card({ id: 'b' })]
    const next = card({ id: 'c' })

    expect(appendUniqueCards(listed, [card({ id: 'b' }), next])).toEqual([...listed, next])
  })

  it('keeps cards from different sources that share an id', () => {
    const cards = [card({ source: 'chub' }), card({ source: 'wyvern' })]

    expect(appendUniqueCards([], cards)).toEqual(cards)
  })

  it('keeps different cards that have no id, under different keys', () => {
    const cards = [
      card({ id: undefined, name: 'One' }),
      card({ id: undefined, name: 'Two' }),
      card({ id: '', name: 'Two', avatarUrl: 'https://example.com/two.png' }),
    ]

    const result = appendUniqueCards([], cards)

    expect(result).toEqual(cards)
    expect(new Set(result.map(cardKey)).size).toBe(3)
  })
})
