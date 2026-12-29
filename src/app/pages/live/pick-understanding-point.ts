// P804: Picks the #understanding-tagged point with the highest v<N> tag.
// Pre-P800: parses v<N> from systemTags to identify the latest version.
// Post-P800: selectedStoryData.points contains only HEAD versions; same code picks it.
export function pickLatestUnderstandingPoint(
  points: Array<{ id: string; systemTags?: string[] | null }>
): { id: string } | undefined {
  const candidates = points.filter(p => p.systemTags?.includes('understanding'));
  if (candidates.length === 0) return undefined;
  return candidates.reduce((best, p) => {
    const vOf = (pt: typeof p) => {
      const tag = pt.systemTags?.find(t => /^v\d+$/.test(t));
      return tag ? parseInt(tag.slice(1), 10) : 0;
    };
    return vOf(p) > vOf(best) ? p : best;
  });
}
