/**
 * Omni canonical pricing — base devise USD (founder correction 2026-09-13).
 *
 * Sticker prices live in USD (internal minor units = cents):
 *   - Seller Pro: $10 /mois
 *   - Buyer Pro:  $5  /mois
 *
 * The wallet ledger + charges run in the market currency (FedaPay is XOF-only
 * for the Lomé pilot), so every local amount is derived from the canonical USD
 * base at the user's location/billing currency. Display layers show the USD
 * sticker with a local equivalent ("5 $/mois ≈ 2 500 F").
 *
 * Additive + pure: no DB, no I/O. Single source of truth for plan pricing.
 */

export const OMNI_BASE_CURRENCY = 'USD' as const;

/** Canonical monthly plan prices in USD minor units (1 USD = 100 minor). */
export const OMNI_PLAN_PRICES_USD_MINOR = {
  sellerPro: 1000, // $10.00 /mois
  buyerPro: 500,   // $5.00 /mois
} as const;

/**
 * D-J — prix d'un SLOT de facilité additionnel (au-delà du slot gratuit).
 *
 * Verrouillé fondateur 2026-10-07 : « on construit les slot payant en meme temps ».
 * Le prix était une hypothèse (« 1 000 XOF à confirmer », D-J). Il est désormais
 * EXPRIMÉ en USD, comme tout autre prix, et dérivé en devise locale à la charge —
 * jamais un littéral dupliqué au site d'écriture (leçon devise : deux lectures
 * d'une même promesse divergent).
 *
 * 2 USD ≈ 1 000 XOF au taux pilote (1 USD = 500 XOF). Un slot payé n'a pas de
 * mensualité : c'est un achat unique (le slot reste assigné).
 */
export const OMNI_SLOT_PRICE_USD_MINOR = 200; // $2.00 ≈ 1 000 XOF

/**
 * D-H — trust bonus granted to a seller after 3 Omni sales to distinct buyers.
 * Founder decision 2026-09-27: **$20**, one-time, not withdrawable.
 *
 * Expressed ONCE, in USD minor units, like every other price. The wallet ledger
 * runs in the local currency (XOF for the Lomé pilot, 0 decimals), so the amount
 * the ledger receives is `convertUsdMinorToLocal(SELLER_BONUS_USD_MINOR, 'XOF')`
 * = 10 000 XOF — never a literal duplicated at each write site.
 *
 * Before this constant, the value existed twice and disagreed: the server wrote
 * `10000` (XOF francs) while the demo seed wrote `2000` (USD cents) — both "20"
 * in their own unit, two readings of the same promise, 5× apart in the wallet.
 */
export const SELLER_BONUS_USD_MINOR = 2000; // $20.00

/** Local rate receipts, in local minor units per 1 USD minor (1 USD = 100 usd-minor).
 *  Pilot (Lomé/Togo): 1 USD = 500 XOF → 1 usd-minor = 500 XOF-minor. */
const LOCAL_RATE_PER_USD_MINOR: Record<string, number> = {
  XOF: 500, // 1 USD = 500 XOF
};

/** Default billing currency when the user's location is unknown (Lomé pilot). */
export const OMNI_DEFAULT_LOCAL_CURRENCY = 'XOF' as const;

/** Returns the local minor amount for `usdMinor` at the given billing currency.
 *  Returns the USD amount unchanged when the currency is USD or unknown. */
export function convertUsdMinorToLocal(usdMinor: number, currency: string): number {
  const rate = LOCAL_RATE_PER_USD_MINOR[String(currency).toUpperCase()];
  if (!rate || usdMinor <= 0) return usdMinor;
  return Math.round(usdMinor * rate);
}

/** Canonical USD minor price for a plan, or 0 when unknown. */
export function planBaseUsdMinor(plan: 'sellerPro' | 'buyerPro'): number {
  return OMNI_PLAN_PRICES_USD_MINOR[plan] ?? 0;
}

/**
 * Bulk-credit pack catalog (NW-13i). Packs are bought via a FedaPay Wallet
 * recharge (XOF-only for the Lomé pilot), so prices are expressed in the local
 * currency (XOF minor units). The number granted is a volume unit.
 *
 * **HYPOTHESIS (D-J)** — founder has NOT locked pack pricing yet ("packs bulk à
 * fixer", NW-13b spec line 106). Values below are a reversible hypothesis only
 * (volume discount, ~35–50 F per bulk credit); the mechanism is decoupled from
 * the table. Update this constant when the founder fixes D-J; the API + UI read
 * it as the single source of truth.
 */
export const BULK_PACKS = [
  { id: 'starter', credits: 10, priceMinor: 50000, billingCurrency: 'XOF' },   // 500  F  → 10 crédits
  { id: 'growth', credits: 30, priceMinor: 120000, billingCurrency: 'XOF' },   // 1 200 F → 30 crédits
  { id: 'scale', credits: 100, priceMinor: 350000, billingCurrency: 'XOF' },   // 3 500 F → 100 crédits
] as const;

export type BulkPackId = (typeof BULK_PACKS)[number]['id'];

/** Returns the pack for the given id, or undefined when unknown. */
export function bulkPackById(id: string): (typeof BULK_PACKS)[number] | undefined {
  return BULK_PACKS.find((p) => p.id === id);
}

/** Realistic local wallet recharge presets aligned to actual platform products (Lomé XOF). */
export const WALLET_RECHARGE_PRESETS_XOF = [
  { amountMinor: 50000, label: '500 F', hint: '10 Bulk' },
  { amountMinor: 100000, label: '1 000 F', hint: '+1 Place' },
  { amountMinor: 250000, label: '2 500 F', hint: 'Acheteur Pro' },
  { amountMinor: 500000, label: '5 000 F', hint: 'Vendeur Pro' },
] as const;
