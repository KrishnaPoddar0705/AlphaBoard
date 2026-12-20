/**
 * The desk's sector list.
 *
 * There is no sectors table: the list is simply every sector a covered stock is tagged
 * with. Saving a stock under a new sector is what adds that sector to the list, and a
 * sector nobody uses any more drops out on its own.
 */
export function sectorOptions(board: Array<{ sector: string | null }>): string[] {
  const byKey = new Map<string, string>()
  for (const { sector } of board) {
    const name = sector?.trim().replace(/\s+/g, ' ')
    if (name && !byKey.has(name.toLowerCase())) byKey.set(name.toLowerCase(), name)
  }
  return [...byKey.values()].sort((a, b) => a.localeCompare(b))
}

/**
 * A typed sector, tidied -- and snapped to an existing one when it only differs by case
 * or spacing, so "banks" does not become a second sector next to "Banks".
 */
export function canonicalSector(input: string, existing: string[]): string {
  const name = input.trim().replace(/\s+/g, ' ')
  return existing.find((s) => s.toLowerCase() === name.toLowerCase()) ?? name
}

/**
 * The desk sector for a looked-up company: one the desk already uses when the lookup's
 * sector or industry names it ("Non - Ferrous Metals" -> "Metals", "Banks" -> "Banks"),
 * otherwise the lookup's own sector, tidied. '' when the lookup found nothing.
 */
export function deskSectorFor(found: Array<string | null | undefined>, existing: string[]): string {
  const names = found.map((f) => f?.trim().replace(/\s+/g, ' ') ?? '').filter(Boolean)
  if (!names.length) return ''
  for (const name of names) {
    const exact = existing.find((s) => s.toLowerCase() === name.toLowerCase())
    if (exact) return exact
  }
  const words = (s: string) => s.toLowerCase().split(/[^a-z0-9&]+/).filter((w) => w.length >= 3)
  for (const name of names) {
    const have = new Set(words(name))
    // A desk sector all of whose words appear in the found name ("Auto" in "Auto Components").
    const hit = existing.find((s) => words(s).length > 0 && words(s).every((w) => have.has(w) || have.has(w.replace(/s$/, ''))))
    if (hit) return hit
  }
  return names[0]
}
