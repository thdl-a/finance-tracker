import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CATEGORIES } from "../core/categories";
import { loadCatalog } from "./schema";

const raw: unknown = JSON.parse(readFileSync(join(process.cwd(), "data/catalog/cards.json"), "utf8"));
const catalog = loadCatalog(raw);
const isCat = (k: string) => k in CATEGORIES || /^merchant:[a-z0-9]+(_[a-z0-9]+)*$/.test(k);

describe("card catalog", () => {
  it("validates", () => {
    expect(catalog.cards.length).toBeGreaterThanOrEqual(12);
  });
  it("has unique slugs", () => {
    const slugs = catalog.cards.map((c) => c.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });
  it("uses known categories", () => {
    for (const c of catalog.cards)
      for (const r of c.rules) {
        if (r.kind === "fixed") expect(isCat(r.category), `${c.slug}:${r.category}`).toBe(true);
        else r.eligibleCategories.forEach((k) => expect(isCat(k), `${c.slug}:${k}`).toBe(true));
      }
  });
  it("keeps rates within 0-0.2 and caps positive", () => {
    for (const c of catalog.cards) {
      const rates = [c.baseRate, ...c.rules.map((r) => r.rate), ...(c.rotating ? [c.rotating.rate] : [])];
      rates.forEach((r) => expect(r >= 0 && r <= 0.2).toBe(true));
      [...c.rules, ...(c.rotating ? [c.rotating] : [])].forEach((r) => {
        if (r.capCents != null) expect(r.capCents).toBeGreaterThan(0);
      });
    }
  });
  it("top_category rules have eligibleCategories", () => {
    for (const c of catalog.cards)
      for (const r of c.rules)
        if (r.kind === "top_category") expect(r.eligibleCategories.length).toBeGreaterThan(0);
  });
  it("has null or ISO verifiedAt, and verified cards have a date", () => {
    for (const c of catalog.cards) {
      if (c.verifiedAt !== null) expect(c.verifiedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      if (c.confidence === "verified") expect(c.verifiedAt).not.toBeNull();
    }
  });
  it("rejects unknown category keys", () => {
    const bad = structuredClone(raw) as { cards: { rules: { category: string }[] }[] };
    bad.cards[0].rules[0].category = "not_a_category";
    expect(() => loadCatalog(bad)).toThrow();
  });
});
