import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DB } from "@/db/client";
import { closeAllConnections } from "@/db/client";
import { accounts, balanceSnapshots, housing, loans, recurringExpenses } from "@/db/schema";
import { createProfile, openProfileDb } from "@/profiles";
import { addIncome } from "./setup";
import { loadHousing, saveHousing } from "./housing";

let dir: string;
let db: DB;
beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "finance-housing-"));
  process.env.DATA_DIR = dir;
  db = (await openProfileDb((await createProfile({ name: "Housing" })).id)).db;
});
afterAll(async () => {
  await closeAllConnections();
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

const bills = async () => (await db.select().from(recurringExpenses)).map((r) => `${r.name}:${r.amountCents}:${r.frequency}:${r.category}`).sort();

describe("housing service", () => {
  it("rent: creates bills once, updates on re-save, reports % of take-home and lease reminder", async () => {
    await addIncome(db, { name: "Job", payFrequency: "monthly", netPerPaycheckCents: 400_000 });
    const input = { mode: "rent" as const, monthlyRentCents: 120_000, rentersInsuranceMonthlyCents: 1_500, leaseEndsOn: "2027-01-15" };
    await saveHousing(db, input);
    await saveHousing(db, input);
    expect(await db.select().from(housing)).toHaveLength(1);
    expect(await bills()).toEqual(["Rent:120000:monthly:housing", "Renter's insurance:1500:monthly:insurance"]);

    await saveHousing(db, { ...input, monthlyRentCents: 130_000, rentersInsuranceMonthlyCents: null });
    expect(await bills()).toEqual(["Rent:130000:monthly:housing"]);

    const h = (await loadHousing(db, "2026-12-04"))!;
    expect(h.monthlyCostCents).toBe(130_000);
    expect(h.pctOfTakeHome).toBeCloseTo(0.325);
    expect(h.leaseDaysLeft).toBe(42);
  });

  it("own: creates mortgage + home value once, annual tax/insurance only without escrow, drops rent bills", async () => {
    const input = {
      mode: "own" as const,
      newMortgage: { balanceCents: 30_000_000, rate: 0.065, monthlyPaymentCents: 190_000, termMonths: 360 },
      propertyTaxAnnualCents: 480_000,
      homeInsuranceAnnualCents: 120_000,
      hoaMonthlyCents: 5_000,
      homeValueCents: 40_000_000,
    };
    await saveHousing(db, input);
    await saveHousing(db, { ...input, homeValueCents: 41_000_000 });
    expect(await db.select().from(housing)).toHaveLength(1);
    expect(await db.select().from(loans)).toHaveLength(1);
    expect((await db.select().from(loans))[0].loanType).toBe("mortgage");
    expect((await db.select().from(accounts)).filter((a) => a.type === "asset")).toHaveLength(1);
    expect(await db.select().from(balanceSnapshots)).toHaveLength(3); // mortgage + 2 home values
    expect(await bills()).toEqual(["HOA dues:5000:monthly:housing", "Home insurance:120000:annual:insurance", "Property tax:480000:annual:housing"]);

    let h = (await loadHousing(db))!;
    expect(h.monthlyCostCents).toBe(190_000 + 5_000 + 40_000 + 10_000);

    // With escrow, tax/insurance bills go away and escrow is added.
    await saveHousing(db, { ...input, escrowMonthlyCents: 50_000 });
    expect(await bills()).toEqual(["HOA dues:5000:monthly:housing", "Mortgage escrow:50000:monthly:housing"]);
    h = (await loadHousing(db))!;
    expect(h.monthlyCostCents).toBe(190_000 + 50_000 + 5_000);
    expect(await db.select().from(loans)).toHaveLength(1);
  });

  it("a first save keeps bills you added yourself, and a rent paid twice a month stays that way", async () => {
    const fresh = (await openProfileDb((await createProfile({ name: "Housing 2" })).id)).db;
    const { addRecurring } = await import("./setup");
    await addRecurring(fresh, { name: "Rent", kind: "bill", amountCents: 60_000, frequency: "semimonthly", nextChargeOn: "2027-01-01" });
    await addRecurring(fresh, { name: "Renter's insurance", kind: "bill", amountCents: 1_500, frequency: "monthly" });
    await saveHousing(fresh, { mode: "rent", monthlyRentCents: 120_000 });
    const list = async () => (await fresh.select().from(recurringExpenses)).map((r) => `${r.name}:${r.amountCents}:${r.frequency}`).sort();
    expect(await list()).toEqual(["Rent:60000:semimonthly", "Renter's insurance:1500:monthly"]);
    // Once the answers own it, clearing it removes it.
    await saveHousing(fresh, { mode: "rent", monthlyRentCents: 120_000, rentersInsuranceMonthlyCents: 1_500 });
    await saveHousing(fresh, { mode: "rent", monthlyRentCents: 120_000, rentersInsuranceMonthlyCents: null });
    expect(await list()).toEqual(["Rent:60000:semimonthly"]);
  });
});
