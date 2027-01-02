/**
 * P1991: tags as text, whatever YAML made of them. `tags: [409]` is a number and `[2026-01-01]` a date, and a card
 * that got one stopped the whole board from drawing. Anything without a plain text form is left out.
 */
export function tagList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw
    .map((t) => {
      if (t instanceof Date) return Number.isNaN(t.getTime()) ? '' : t.toISOString().slice(0, 10)
      return ['string', 'number', 'boolean'].includes(typeof t) ? String(t) : ''
    })
    .filter((t) => t.trim() !== '')
}
