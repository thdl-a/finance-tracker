/**
 * Demo data for screenshots and showing the app off:  npm run seed:demo
 *
 * Creates (or refreshes) ONE profile named "Demo – Alex Rivera" under DATA_DIR. Every other profile is left
 * alone. All writes go through the same services the UI uses (src/services/setup.ts and rewards.ts), so the
 * History page and undo work on demo data exactly as on real data. Everything is relative to today's date
 * so the demo never looks stale. All people, banks and merchants are fictional.
 */
import { loadEnvForScripts } from "@/db/env";

export const DEMO_PROFILE_NAME = "Demo – Alex Rivera";

type Cents = number;
const usd = (dollars: number): Cents => Math.round(dollars * 100);

/** Small deterministic PRNG so every run produces the same transactions. */
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type CardKey = "flex" | "custom" | "sapphire" | "double";

interface SpendTemplate {
  card: CardKey;
  category: string;
  merchants: string[];
  minDollars: number;
  maxDollars: number;
  perWeek: number;
}

const TEMPLATES: SpendTemplate[] = [
  { card: "flex", category: "groceries", merchants: ["Greenleaf Market", "Harvest Basket", "Fieldstone Grocers"], minDollars: 38, maxDollars: 142, perWeek: 1.2 },
  { card: "flex", category: "home_improvement", merchants: ["Hammer & Nail Supply", "Oakridge Hardware"], minDollars: 22, maxDollars: 160, perWeek: 0.2 },
  { card: "flex", category: "drugstore", merchants: ["CareMart Pharmacy"], minDollars: 9, maxDollars: 48, perWeek: 0.4 },
  { card: "flex", category: "gas", merchants: ["Northside Fuel", "QuickFill Station"], minDollars: 34, maxDollars: 58, perWeek: 0.7 },
  { card: "custom", category: "dining", merchants: ["Corner Bistro", "Saffron Kitchen", "Tidewater Grill", "Noodle Lane", "Daybreak Cafe"], minDollars: 11, maxDollars: 74, perWeek: 3.2 },
  { card: "custom", category: "transit", merchants: ["RideLoop", "Metro Fare Card"], minDollars: 7, maxDollars: 28, perWeek: 0.8 },
  { card: "sapphire", category: "travel", merchants: ["SkyBridge Airlines", "Wayfarer Hotels", "Tripline Rentals"], minDollars: 180, maxDollars: 640, perWeek: 0.35 },
  { card: "sapphire", category: "dining", merchants: ["The Copper Table", "Bellini Trattoria"], minDollars: 45, maxDollars: 130, perWeek: 0.8 },
  { card: "sapphire", category: "entertainment", merchants: ["Lumen Theatre", "Stagelight Tickets"], minDollars: 30, maxDollars: 110, perWeek: 0.3 },
  { card: "double", category: "online_shopping", merchants: ["Parcelly", "Bright Cart", "Homespun Goods"], minDollars: 15, maxDollars: 120, perWeek: 1.1 },
  { card: "double", category: "other", merchants: ["Petal & Stem Florist", "Paperplane Books", "Bike Barn"], minDollars: 12, maxDollars: 95, perWeek: 0.7 },
];

/** Fixed monthly charges that land on a card (subscriptions). */
const MONTHLY_ON_CARD: { card: CardKey; merchant: string; category: string; dollars: number; day: number }[] = [
  { card: "double", merchant: "StreamBox", category: "streaming", dollars: 15.99, day: 6 },
  { card: "double", merchant: "Tunewave Music", category: "streaming", dollars: 10.99, day: 11 },
  { card: "double", merchant: "Pulse Fitness", category: "health", dollars: 39, day: 3 },
  { card: "double", merchant: "NimbusDrive Storage", category: "online_shopping", dollars: 2.99, day: 19 },
  { card: "double", merchant: "Rivermark Mobile", category: "phone", dollars: 55, day: 15 },
];

interface TxnDraft {
  date: string;
  merchant: string;
  category: string;
  cents: Cents;
}

export async function seedDemo(): Promise<{ profileId: string; dataDir: string }> {
  loadEnvForScripts();
  const { dataDir } = await import("@/db/env");
  const profiles = await import("@/profiles");
  const { closeAllConnections } = await import("@/db/client");
  const { addDays, addMonths, quarterOf, today: todayFn } = await import("@/core/dates");
  const { recordChanges } = await import("@/db/history");
  const schema = await import("@/db/schema");
  const setup = await import("@/services/setup");
  const rewards = await import("@/services/rewards");

  // Refresh: only ever remove the demo profile itself (and purge it from trash so trash doesn't pile up).
  const existing = profiles.listProfiles().find((p) => p.name === DEMO_PROFILE_NAME);
  if (existing) {
    const deleted = await profiles.deleteProfile(existing.id);
    profiles.purgeDeletedProfile(deleted.trashId);
  }
  const profile = await profiles.createProfile({ name: DEMO_PROFILE_NAME, color: "teal", birthYear: 1994, demo: true });
  const { db } = await profiles.openProfileDb(profile.id);

  const today = todayFn();
  const ago = (days: number) => addDays(today, -days);
  const ahead = (days: number) => addDays(today, days);

  // ---------------------------------------------------------------- synthetic transactions, generated first
  // so the sign-up bonus progress below matches what is actually on the card.
  const rand = mulberry32(20261204);
  const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
  const HISTORY_DAYS = 92;
  const sapphireOpened = ago(62);
  const drafts: Record<CardKey, TxnDraft[]> = { flex: [], custom: [], sapphire: [], double: [] };
  for (let back = HISTORY_DAYS; back >= 1; back--) {
    const date = ago(back);
    for (const t of TEMPLATES) {
      if (t.card === "sapphire" && date < sapphireOpened) continue;
      if (rand() < t.perWeek / 7) {
        const dollars = t.minDollars + rand() * (t.maxDollars - t.minDollars);
        drafts[t.card].push({ date, merchant: pick(t.merchants), category: t.category, cents: Math.round(dollars * 100) });
      }
    }
  }
  for (const m of MONTHLY_ON_CARD) {
    for (let k = 0; k < 4; k++) {
      const d = addDays(addMonths(today, -k).slice(0, 8) + "01", m.day - 1);
      if (d >= ago(HISTORY_DAYS) && d < today) drafts[m.card].push({ date: d, merchant: m.merchant, category: m.category, cents: usd(m.dollars) });
    }
  }
  // One return, so the negative-amount path is visible.
  drafts.double.push({ date: ago(20), merchant: "Parcelly (return)", category: "online_shopping", cents: -usd(34.5) });
  const sapphireSpend = drafts.sapphire.reduce((s, t) => s + t.cents, 0);

  // ---------------------------------------------------------------- bank accounts & goal
  const checking = (
    await setup.addAccount(db, { name: "Everyday Checking", type: "checking", institution: "Harbor Credit Union", balanceCents: usd(4_863.27) })
  ).result;
  const hysa = (
    await setup.addAccount(db, { name: "Rainy Day Savings", type: "hysa", institution: "Summit Online Bank", balanceCents: usd(12_410), annualRate: 0.041 })
  ).result;
  await setup.addSavingsGoal(db, {
    name: "Emergency fund (6 months)",
    targetCents: usd(20_000),
    targetDate: addMonths(today, 14),
    linkedAccountId: hysa.id,
    monthlyContributionCents: usd(600),
  });

  // ---------------------------------------------------------------- income (biweekly, ~$92k gross)
  await setup.addIncome(db, {
    name: "Brightwell Software",
    kind: "salary",
    grossAnnualCents: usd(105_000),
    payFrequency: "biweekly",
    nextPayday: ahead(5),
    // $4,038.46 gross a paycheck, less 3% to the 401(k), health and taxes.
    netPerPaycheckCents: usd(2_931.85),
    pretax401kCents: usd(121.15),
    healthCents: usd(85),
    taxesCents: usd(900.46),
    depositAccountId: checking.id,
    // 10% of each paycheck goes straight to savings; checking gets the rest.
    deposit2AccountId: hysa.id,
    deposit2Pct: 0.1,
  });

  // ---------------------------------------------------------------- cards (from the bundled catalog)
  const products = await db.select().from(schema.cardProducts);
  const productId = (slug: string) => {
    const p = products.find((x) => x.slug === slug);
    if (!p) throw new Error(`Catalog card "${slug}" not found`);
    return p.id;
  };

  const flex = (
    await setup.addCreditCard(db, {
      cardProductId: productId("chase-freedom-flex"),
      last4: "4821",
      balanceCents: usd(1_240.18),
      statementBalanceCents: usd(986.4),
      creditLimitCents: usd(12_000),
      apr: 0.2199,
      statementDay: 14,
      minPaymentCents: usd(35),
      dueDay: 8,
      autopay: true,
      openedOn: "2023-05-09",
    })
  ).result;
  const custom = (
    await setup.addCreditCard(db, {
      cardProductId: productId("citi-custom-cash"),
      last4: "7305",
      balanceCents: usd(2_150),
      statementBalanceCents: usd(1_804.62),
      creditLimitCents: usd(8_000),
      apr: 0.2099,
      statementDay: 22,
      minPaymentCents: usd(62),
      dueDay: 17,
      autopay: false,
      openedOn: ago(330),
      promotions: [
        { kind: "intro_apr", promoApr: 0, endsOn: ahead(45), description: "0% intro APR on purchases and balance transfers" },
      ],
    })
  ).result;
  const sapphire = (
    await setup.addCreditCard(db, {
      cardProductId: productId("chase-sapphire-preferred"),
      last4: "9027",
      balanceCents: usd(1_615.9),
      statementBalanceCents: usd(1_120),
      creditLimitCents: usd(10_000),
      apr: 0.2174,
      statementDay: 5,
      minPaymentCents: usd(40),
      dueDay: 1,
      autopay: true,
      openedOn: sapphireOpened,
      promotions: [
        {
          kind: "signup_bonus",
          endsOn: addDays(sapphireOpened, 90),
          spendTargetCents: usd(4_000),
          spendProgressCents: Math.min(sapphireSpend, usd(3_990)),
          bonusValueCents: usd(750),
          description: "60,000 points after $4,000 in 3 months",
        },
      ],
    })
  ).result;
  const double = (
    await setup.addCreditCard(db, {
      cardProductId: productId("citi-double-cash"),
      last4: "2246",
      balanceCents: usd(412.55),
      statementBalanceCents: usd(389.1),
      creditLimitCents: usd(9_500),
      // Left for later, as setup allows: shows the estimated-rate note and a "Still to add" reminder.
      apr: null,
      statementDay: 28,
      minPaymentCents: usd(25),
      dueDay: 23,
      autopay: true,
      openedOn: "2022-01-18",
    })
  ).result;

  // Rotating quarter for the Freedom Flex: the bundled calendar usually covers this quarter; if it
  // doesn't (e.g. a demo run far in the future), enter categories by hand. Then activate.
  const q = quarterOf(today);
  const overview = await rewards.loadRewards(db, today);
  const flexView = overview.views.find((v) => v.card.id === flex.id)!;
  if (!flexView.rules.some((r) => r.kind === "rotating" && r.startsOn === q.start)) {
    await rewards.addRotatingQuarter(db, {
      cardProductId: productId("chase-freedom-flex"),
      year: q.year,
      quarter: q.quarter,
      categories: ["groceries", "home_improvement"],
    });
  }
  // Turned on a few days into the quarter, well before the deadline.
  const turnedOn = addDays(q.start, 3);
  await rewards.setQuarterActivated(db, flex.id, q.start, true, turnedOn < today ? turnedOn : today);

  // ---------------------------------------------------------------- loans
  const fed = (
    await setup.addLoan(db, {
      name: "Federal Direct Loans",
      institution: "Pinecrest Loan Servicing",
      loanType: "student",
      balanceCents: usd(14_820),
      rate: 0.055,
      monthlyPaymentCents: usd(165),
      dueDay: 12,
      originalPrincipalCents: usd(19_500),
      termMonths: 120,
      startDate: "2021-01-01",
    })
  ).result;
  const priv = (
    await setup.addLoan(db, {
      name: "Private Student Loan",
      institution: "Northwind Student Lending",
      loanType: "student",
      balanceCents: usd(9_240),
      rate: 0.072,
      monthlyPaymentCents: usd(140),
      extraPaymentCents: usd(25),
      dueDay: 20,
      originalPrincipalCents: usd(12_000),
      termMonths: 120,
      startDate: "2021-06-01",
    })
  ).result;
  const auto = (
    await setup.addLoan(db, {
      name: "Auto Loan",
      institution: "Lakeshore Credit Union",
      loanType: "auto",
      balanceCents: usd(11_380),
      rate: 0.064,
      monthlyPaymentCents: usd(340),
      dueDay: 5,
      originalPrincipalCents: usd(19_500),
      termMonths: 60,
      startDate: "2024-03-01",
    })
  ).result;

  // ---------------------------------------------------------------- retirement
  const k401 = (
    await setup.addRetirementAccount(db, {
      kind: "401k",
      name: "Brightwell 401(k)",
      institution: "Ridgeline Retirement",
      balanceCents: usd(38_540),
      traditionalPct: 0.03, // contributes 3% while the employer matches up to 5%: a 2% match gap
      rothPct: 0,
      matchRate: 1,
      matchUpToPct: 0.05,
      vestedPct: 0.75,
      expectedReturn: 0.07,
    })
  ).result;
  const roth = (
    await setup.addRetirementAccount(db, {
      kind: "roth_ira",
      name: "Roth IRA",
      institution: "Ridgeline Retirement",
      balanceCents: usd(14_230),
      annualContributionCents: usd(4_000),
      contributedThisYearCents: usd(3_500),
      goalCents: usd(100_000),
      goalDate: "2036-01-01",
      expectedReturn: 0.07,
    })
  ).result;

  // ---------------------------------------------------------------- subscriptions & bills
  const bills: Parameters<typeof setup.addRecurring>[1][] = [
    { name: "Rent", kind: "bill", amountCents: usd(1_650), frequency: "monthly", nextChargeOn: ahead(26), paidWithAccountId: checking.id, category: "housing" },
    { name: "Electric & gas", kind: "bill", amountCents: usd(92), frequency: "monthly", nextChargeOn: ahead(11), paidWithAccountId: checking.id, category: "utilities" },
    { name: "Home internet", kind: "bill", amountCents: usd(65), frequency: "monthly", nextChargeOn: ahead(17), paidWithAccountId: checking.id, category: "phone" },
    { name: "Auto insurance", kind: "bill", amountCents: usd(128), frequency: "monthly", nextChargeOn: ahead(9), paidWithAccountId: checking.id, category: "insurance" },
    { name: "StreamBox", kind: "subscription", amountCents: usd(15.99), frequency: "monthly", nextChargeOn: ahead(2), paidWithAccountId: double.accountId, category: "streaming" },
    { name: "Tunewave Music", kind: "subscription", amountCents: usd(10.99), frequency: "monthly", nextChargeOn: ahead(7), paidWithAccountId: double.accountId, category: "streaming" },
    { name: "Pulse Fitness", kind: "subscription", amountCents: usd(39), frequency: "monthly", nextChargeOn: ahead(30), paidWithAccountId: double.accountId, category: "health" },
    { name: "NimbusDrive Storage", kind: "subscription", amountCents: usd(2.99), frequency: "monthly", nextChargeOn: ahead(15), paidWithAccountId: double.accountId, category: "other" },
    // Amount left for later: kept out of Must pay, with a reminder to add it.
    { name: "Water & trash", kind: "bill", amountCents: null, frequency: "monthly", nextChargeOn: ahead(20), paidWithAccountId: checking.id, category: "utilities" },
    { name: "Metro Press Digital", kind: "subscription", amountCents: usd(144), frequency: "annual", nextChargeOn: ahead(88), paidWithAccountId: double.accountId, category: "entertainment" },
  ];
  for (const b of bills) await setup.addRecurring(db, b);

  // ---------------------------------------------------------------- transactions (source "manual")
  const cardAccount: Record<CardKey, number> = {
    flex: flex.accountId,
    custom: custom.accountId,
    sapphire: sapphire.accountId,
    double: double.accountId,
  };
  await recordChanges(db, "Added demo transactions", async (rec) => {
    for (const key of Object.keys(drafts) as CardKey[]) {
      for (const t of drafts[key]) {
        await rec.insert(schema.transactions, {
          date: t.date,
          amountCents: t.cents,
          currency: "USD",
          amountUsdCents: t.cents,
          merchant: t.merchant,
          description: t.merchant.toUpperCase(),
          category: t.category,
          isTransfer: false,
          accountId: cardAccount[key],
          source: "manual",
        });
      }
    }
  });

  // ---------------------------------------------------------------- debit spending (an imported checking file)
  // Four full months plus a few days of this one, so the Debit spending tab shows steady, rising and
  // swinging categories and a one-off to decide on.
  const { commitImport } = await import("@/services/import");
  const { debitCsv } = await import("@/importers/__fixtures__/debit-csv");
  const fullMonths = [4, 3, 2, 1].map((k) => addMonths(today, -k).slice(0, 7));
  await commitImport(db, debitCsv(fullMonths, Number(today.slice(8, 10)) > 2 ? today.slice(0, 7) : undefined, 0.4), { accountId: checking.id, fileName: "everyday-checking.csv" });

  // ---------------------------------------------------------------- balance history (4 months of snapshots)
  // Appended as older, dated snapshots; the values entered above stay the "current" ones.
  const trend: { id: number; current: Cents; perMonth: Cents; wobble: Cents }[] = [
    { id: checking.id, current: usd(4_863.27), perMonth: usd(180), wobble: usd(420) },
    { id: hysa.id, current: usd(12_410), perMonth: usd(640), wobble: usd(20) },
    { id: flex.accountId, current: usd(1_240.18), perMonth: 0, wobble: usd(380) },
    { id: custom.accountId, current: usd(2_150), perMonth: usd(-90), wobble: usd(300) },
    { id: sapphire.accountId, current: usd(1_615.9), perMonth: usd(450), wobble: usd(250) },
    { id: double.accountId, current: usd(412.55), perMonth: 0, wobble: usd(140) },
    { id: fed.accountId, current: usd(14_820), perMonth: usd(-82), wobble: 0 },
    { id: priv.accountId, current: usd(9_240), perMonth: usd(-95), wobble: 0 },
    { id: auto.accountId, current: usd(11_380), perMonth: usd(-285), wobble: 0 },
    { id: k401.accountId, current: usd(38_540), perMonth: usd(900), wobble: usd(700) },
    { id: roth.accountId, current: usd(14_230), perMonth: usd(380), wobble: usd(350) },
  ];
  for (let k = 4; k >= 1; k--) {
    const asOf = ago(k * 30);
    await setup.updateBalances(
      db,
      trend.map((t) => ({
        accountId: t.id,
        asOf,
        balanceCents: Math.max(0, t.current - t.perMonth * k + Math.round((rand() - 0.5) * 2 * t.wobble)),
      })),
    );
  }

  await closeAllConnections();
  return { profileId: profile.id, dataDir: dataDir() };
}

if (process.argv[1]?.endsWith("seed-demo.ts")) {
  seedDemo()
    .then(({ profileId, dataDir }) => console.log(`Seeded "${DEMO_PROFILE_NAME}" (${profileId}) in ${dataDir}`))
    .catch((err) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
