import type { DiscoveryCard } from './types'

/** Identifies a card in a list that mixes sources, whose ids are only unique within each source. */
export function cardKey(card: DiscoveryCard): string {
  return `${card.source}:${card.id || `${card.imageUrl || card.avatarUrl}:${card.name}`}`
}

/**
 * Appends a page of results without the cards already listed. Sources repeat cards within a page and
 * across pages, and a repeated key makes the keyed `{#each}` that renders them throw.
 */
export function appendUniqueCards(
  existing: DiscoveryCard[],
  incoming: DiscoveryCard[],
): DiscoveryCard[] {
  const cards = new Map<string, DiscoveryCard>()
  for (const card of [...existing, ...incoming]) {
    const key = cardKey(card)
    if (!cards.has(key)) cards.set(key, card)
  }
  return Array.from(cards.values())
}
