/**
 * A card's names. Its account name is the nickname when one was typed, otherwise the card's official
 * name (from the catalog). With a nickname, the official name is shown under it.
 */
export function officialNameUnder(c: { account: { name: string }; product?: { name: string } | null }): string | undefined {
  return c.product && c.product.name !== c.account.name ? c.product.name : undefined;
}

/** A catalog card in a dropdown: its official name, with the issuer in front only when the name doesn't say it. */
export function productLabel(p: { issuer: string; name: string }): string {
  return p.name.includes(p.issuer) || p.name.startsWith(p.issuer.split(" ")[0]) ? p.name : `${p.issuer} — ${p.name}`;
}
