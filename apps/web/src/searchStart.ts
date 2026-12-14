/**
 * Where a search for an unknown listing starts: its title without the bracketed
 * and dashed qualifiers ("(Alternate Art)", " - Sleeved Booster Pack") that
 * most often keep it from matching a name exactly. Left whole when stripping
 * would leave too little to search on.
 */
export function searchStart(title: string): string {
  const stripped = title
    .replace(/\s*[([][^)\]]*[)\]]/g, '')
    .split(' - ')[0]!
    .trim();
  return stripped.length >= 3 ? stripped : title;
}
