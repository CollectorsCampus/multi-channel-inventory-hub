/**
 * A small symbol saying which platform a channel is, for places too tight for
 * its name. Our own drawings, not the platforms' logos: this repository is
 * public, and their marks are theirs.
 *
 * A connector with no drawing gets its initial, so a new one is still told
 * apart from the others without anybody remembering to come here.
 */
const PLATFORMS: Record<string, string> = {
  shopify: 'Shopify',
  tcgplayer: 'TCGPlayer',
};

export function ChannelMark({
  connectorKey,
  displayName,
}: {
  connectorKey: string;
  displayName: string;
}) {
  // Both, because one operator may name every channel after their own shop.
  const label = `${PLATFORMS[connectorKey] ?? connectorKey}: ${displayName}`;

  return (
    <svg className="channel-mark" viewBox="0 0 16 16" role="img" aria-label={label}>
      <title>{label}</title>
      {connectorKey === 'shopify' ? (
        // A shopping bag.
        <>
          <path d="M5.2 5V4a2.8 2.8 0 0 1 5.6 0v1" fill="none" stroke="#5e9c3b" strokeWidth="1.4" />
          <path d="M2.6 4.6h10.8l.9 10.6H1.7z" fill="#5e9c3b" />
          <text x="8" y="12.9">
            S
          </text>
        </>
      ) : connectorKey === 'tcgplayer' ? (
        // A trading card.
        <>
          <rect x="2.5" y="0.8" width="11" height="14.4" rx="1.8" fill="#2a6fd6" />
          <text x="8" y="11">
            T
          </text>
        </>
      ) : (
        <>
          <rect x="1" y="1" width="14" height="14" rx="3" fill="#6b7280" />
          <text x="8" y="11">
            {connectorKey.slice(0, 1).toUpperCase()}
          </text>
        </>
      )}
    </svg>
  );
}
