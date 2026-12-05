"use client";

import Link from "next/link";
import { useState, useTransition, type ReactNode } from "react";
import { formatDate } from "@/core/dates";
import { CATEGORIES } from "@/core/categories";
import { slugify } from "@/ai/draft-schema";
import { Button, Card, cx, Disclosure, Input, Select } from "@/components/ui";
import { lookupCardAction, saveDraftAction } from "./actions";
import {
  blankForm,
  blankIntro,
  blankRotating,
  blankRule,
  cardToForm,
  formToCard,
  type DraftForm,
  type IntroForm,
  type RotatingForm,
  type RuleForm,
} from "./draft-form";
import type { LookupActionResult } from "./types";

type Meta = { source: "ai" | "manual"; sources: { url: string; title: string }[]; warnings: string[]; usage?: { inputTokens: number; outputTokens: number; webSearches: number }; model?: string };

const CONFIDENCE_STYLE = {
  verified: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300",
  likely: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  uncertain: "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300",
} as const;

function Field({ label, hint, children, className }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={cx("grid gap-1 text-sm", className)}>
      <span className="font-medium">{label}</span>
      {children}
      {hint && <span className="text-xs text-slate-500 dark:text-slate-400">{hint}</span>}
    </label>
  );
}

export function LookupClient({ hasApiKey }: { hasApiKey: boolean }) {
  const [query, setQuery] = useState("");
  const [form, setForm] = useState<DraftForm | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [error, setError] = useState<{ message: string; issues?: string[] } | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  const [looking, startLookup] = useTransition();
  const [saving, startSave] = useTransition();

  const patch = (p: Partial<DraftForm>) => setForm((f) => (f ? { ...f, ...p } : f));
  const setRule = (i: number, p: Partial<RuleForm>) => setForm((f) => f && { ...f, rules: f.rules.map((r, j) => (j === i ? { ...r, ...p } : r)) });
  const setIntro = (i: number, p: Partial<IntroForm>) => setForm((f) => f && { ...f, introOffers: f.introOffers.map((r, j) => (j === i ? { ...r, ...p } : r)) });
  const setRotating = (p: Partial<RotatingForm>) => setForm((f) => f && f.rotating && { ...f, rotating: { ...f.rotating, ...p } });

  function discard() {
    setForm(null);
    setMeta(null);
    setError(null);
    setConflict(null);
  }

  function runLookup() {
    setError(null);
    setSaved(null);
    setConflict(null);
    startLookup(async () => {
      const r: LookupActionResult = await lookupCardAction(query);
      if (!r.ok) return setError({ message: r.error, issues: r.issues });
      setForm(cardToForm(r.draft));
      setMeta({ source: "ai", sources: r.sources, warnings: r.warnings, usage: r.usage, model: r.model });
    });
  }

  function startManual() {
    setError(null);
    setSaved(null);
    setConflict(null);
    setForm(blankForm());
    setMeta({ source: "manual", sources: [], warnings: [] });
  }

  function save(overwrite = false) {
    if (!form || !meta) return;
    setError(null);
    setConflict(null);
    startSave(async () => {
      const r = await saveDraftAction({ draft: formToCard(form), source: meta.source, overwrite });
      if (r.ok) {
        setSaved(`${r.created ? "Added" : "Updated"} “${r.name}” with ${r.rulesWritten} bonus rule${r.rulesWritten === 1 ? "" : "s"}.`);
        discard();
      } else if (r.conflict) {
        setConflict(r.error);
      } else {
        setError({ message: r.error, issues: r.issues });
      }
    });
  }

  return (
    <div className="grid max-w-5xl gap-6">
      <Card title="Look up a card">
        {!hasApiKey && (
          <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-950">
            Automatic lookup isn&apos;t set up — that&apos;s optional. You can still enter the card&apos;s rewards yourself with “Start a blank draft”.
            <Disclosure summary="Technical details" className="mt-2">
              To turn on automatic lookup, add <code className="font-mono">ANTHROPIC_API_KEY</code> to <code className="font-mono">.env.local</code> and restart the app.
            </Disclosure>
          </div>
        )}
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (hasApiKey && query.trim()) runLookup();
          }}
        >
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="e.g. Chase Freedom Flex"
            className="min-w-64 flex-1"
            maxLength={120}
            aria-label="Card name"
            disabled={looking}
          />
          <Button disabled={!hasApiKey || looking || query.trim().length < 3} title={query.trim().length < 3 ? "Type at least 3 letters" : undefined}>{looking ? "Researching…" : "Look up"}</Button>
          <Button type="button" variant="secondary" onClick={startManual} disabled={looking}>
            Start a blank draft
          </Button>
        </form>
        <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
          {hasApiKey && query.trim().length < 3 && "Type at least 3 letters. "}Each lookup costs a few cents and takes about a minute. Results are a draft and can be wrong, so check them against the card company&apos;s page.
        </p>
        {looking && <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">Searching the card company&apos;s pages and reading the terms. This can take a minute or two.</p>}
        {saved && (
          <p className="mt-3 text-sm text-green-700 dark:text-green-400">
            {saved} You can undo this from <Link href="/history" className="underline">History</Link>.{" "}
            <Link href="/setup?step=cards" className="underline">Now add your own card →</Link>
          </p>
        )}
        {error && !form && <ErrorBox error={error} />}
      </Card>

      {form && meta && (
        <>
          <DraftBanner meta={meta} form={form} />
          <Card title="Draft">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Card name">
                <Input value={form.name} onChange={(e) => patch({ name: e.target.value, ...(form.slugTouched ? {} : { slug: slugify(e.target.value) }) })} />
              </Field>
              <Field label="Bank or company">
                <Input value={form.issuer} onChange={(e) => patch({ issuer: e.target.value })} />
              </Field>
              <Field label="Network">
                <Select value={form.network} onChange={(e) => patch({ network: e.target.value as DraftForm["network"] })}>
                  {["visa", "mastercard", "amex", "discover", "store"].map((n) => (
                    <option key={n}>{n}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Short ID (auto-filled)" hint="Filled in from the card name. Saving with an ID that already exists replaces that card.">
                <Input value={form.slug} onChange={(e) => patch({ slug: e.target.value, slugTouched: true })} className="font-mono" />
              </Field>
              <Field label="Annual fee ($)">
                <Input type="number" min="0" step="1" value={form.annualFeeDollars} onChange={(e) => patch({ annualFeeDollars: e.target.value })} />
              </Field>
              <Field label="Annual fee notes">
                <Input value={form.annualFeeNotes} onChange={(e) => patch({ annualFeeNotes: e.target.value })} placeholder="e.g. $0 first year, then $95" />
              </Field>
              <Field label="Reward currency">
                <Select value={form.rewardCurrency} onChange={(e) => patch({ rewardCurrency: e.target.value as DraftForm["rewardCurrency"] })}>
                  {["cash", "points", "miles"].map((n) => (
                    <option key={n}>{n}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Cents per point" hint="Cash back = 1. For points/miles this is your own redemption estimate.">
                <Input type="number" min="0" step="0.01" value={form.centsPerPoint} onChange={(e) => patch({ centsPerPoint: e.target.value })} />
              </Field>
              <Field label="Rewards on everything else (%)" hint="Earned on anything not covered by a bonus category below. 3x points = 3.">
                <Input type="number" min="0" max="20" step="0.01" value={form.baseRatePct} onChange={(e) => patch({ baseRatePct: e.target.value })} />
              </Field>
              <label className="flex items-center gap-2 self-end pb-2 text-sm">
                <input type="checkbox" checked={form.openToNewApplicants} onChange={(e) => patch({ openToNewApplicants: e.target.checked })} />
                Open to new applicants
              </label>
              <Field label="Source web address" hint="The card company's page that backs these numbers." className="sm:col-span-2">
                <Input type="url" value={form.sourceUrl} onChange={(e) => patch({ sourceUrl: e.target.value })} placeholder="https://" />
              </Field>
              <Field label="How sure are the rewards?" hint={form.confidence === "verified" ? "Verified: the card company's page was read." : undefined}>
                <Select value={form.confidence} onChange={(e) => patch({ confidence: e.target.value as DraftForm["confidence"] })}>
                  {["uncertain", "likely", "verified"].map((n) => (
                    <option key={n}>{n}</option>
                  ))}
                </Select>
              </Field>
            </div>

            <h3 className="mb-2 mt-8 text-sm font-semibold">Bonus categories</h3>
            <datalist id="category-keys">
              {Object.entries(CATEGORIES).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </datalist>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[56rem] text-sm">
                <thead className="text-left text-xs uppercase text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="pb-1 pr-2">Type</th>
                    <th className="pb-1 pr-2">Category</th>
                    <th className="pb-1 pr-2">Rate %</th>
                    <th className="pb-1 pr-2">Bonus limit $</th>
                    <th className="pb-1 pr-2">Per</th>
                    <th className="pb-1 pr-2">Cap group</th>
                    <th className="pb-1 pr-2">Notes</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {form.rules.map((r, i) => (
                    <tr key={i} className="align-top">
                      <td className="py-1 pr-2">
                        <Select value={r.kind} onChange={(e) => setRule(i, { kind: e.target.value as RuleForm["kind"] })} aria-label="Rule type">
                          <option value="fixed">Always</option>
                          <option value="top_category">Top category</option>
                        </Select>
                      </td>
                      <td className="py-1 pr-2">
                        {r.kind === "fixed" ? (
                          <Input list="category-keys" value={r.category} onChange={(e) => setRule(i, { category: e.target.value })} className="w-44 font-mono" aria-label="Category" placeholder="groceries or merchant:name" />
                        ) : (
                          <Input value={r.eligible} onChange={(e) => setRule(i, { eligible: e.target.value })} className="w-44 font-mono" aria-label="Eligible categories" placeholder="dining, gas, groceries" />
                        )}
                      </td>
                      <td className="py-1 pr-2">
                        <Input type="number" min="0" max="20" step="0.01" value={r.ratePct} onChange={(e) => setRule(i, { ratePct: e.target.value })} className="w-20" aria-label="Rate percent" />
                      </td>
                      <td className="py-1 pr-2">
                        <Input type="number" min="0" step="1" value={r.capDollars} onChange={(e) => setRule(i, { capDollars: e.target.value })} className="w-24" aria-label="Cap dollars" placeholder="none" />
                      </td>
                      <td className="py-1 pr-2">
                        <CapPeriodSelect value={r.capPeriod} onChange={(v) => setRule(i, { capPeriod: v })} />
                      </td>
                      <td className="py-1 pr-2">
                        <Input value={r.capGroup} onChange={(e) => setRule(i, { capGroup: e.target.value })} className="w-28" aria-label="Cap group" />
                      </td>
                      <td className="py-1 pr-2">
                        <Input value={r.notes} onChange={(e) => setRule(i, { notes: e.target.value })} className="w-56" aria-label="Rule notes" />
                      </td>
                      <td className="py-1">
                        <Button type="button" variant="ghost" onClick={() => patch({ rules: form.rules.filter((_, j) => j !== i) })} aria-label="Remove rule">
                          Remove
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {form.rules.length === 0 && <p className="py-2 text-sm text-slate-500 dark:text-slate-400">No bonus categories: everything earns the base rate.</p>}
            <Button type="button" variant="secondary" className="mt-2" onClick={() => patch({ rules: [...form.rules, blankRule()] })}>
              Add category
            </Button>

            <h3 className="mb-2 mt-8 text-sm font-semibold">Rotating categories</h3>
            {form.rotating ? (
              <div className="grid gap-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800 sm:grid-cols-3">
                <Field label="Rate %">
                  <Input type="number" min="0" max="20" step="0.01" value={form.rotating.ratePct} onChange={(e) => setRotating({ ratePct: e.target.value })} />
                </Field>
                <Field label="Cap $">
                  <Input type="number" min="0" step="1" value={form.rotating.capDollars} onChange={(e) => setRotating({ capDollars: e.target.value })} placeholder="none" />
                </Field>
                <Field label="Cap period">
                  <CapPeriodSelect value={form.rotating.capPeriod} onChange={(v) => setRotating({ capPeriod: v })} />
                </Field>
                <Field label="Cap group" hint="Shared cap across quarters">
                  <Input value={form.rotating.capGroup} onChange={(e) => setRotating({ capGroup: e.target.value })} />
                </Field>
                <label className="flex items-center gap-2 self-end pb-2 text-sm">
                  <input type="checkbox" checked={form.rotating.requiresActivation} onChange={(e) => setRotating({ requiresActivation: e.target.checked })} />
                  Must turn on the bonus each quarter
                </label>
                <Field label="Notes">
                  <Input value={form.rotating.notes} onChange={(e) => setRotating({ notes: e.target.value })} />
                </Field>
                <div className="sm:col-span-3">
                  <p className="text-xs text-slate-500 dark:text-slate-400">This is the program template only. Each quarter&apos;s categories are added from the card company&apos;s announcement after saving.</p>
                  <Button type="button" variant="ghost" className="mt-1" onClick={() => patch({ rotating: null })}>
                    Remove rotating program
                  </Button>
                </div>
              </div>
            ) : (
              <Button type="button" variant="secondary" onClick={() => patch({ rotating: blankRotating() })}>
                Add rotating program
              </Button>
            )}

            <h3 className="mb-2 mt-8 text-sm font-semibold">Special rates (intro offers)</h3>
            {form.introOffers.map((o, i) => (
              <div key={i} className="mb-2 grid items-end gap-2 sm:grid-cols-[9rem_6rem_6rem_6rem_1fr_auto]">
                <Field label="Type">
                  <Select value={o.kind} onChange={(e) => setIntro(i, { kind: e.target.value as IntroForm["kind"] })}>
                    <option value="intro_apr">0% on purchases</option>
                    <option value="balance_transfer">Balance transfer</option>
                  </Select>
                </Field>
                <Field label="Special interest rate (%)">
                  <Input type="number" min="0" step="0.01" value={o.aprPct} onChange={(e) => setIntro(i, { aprPct: e.target.value })} />
                </Field>
                <Field label="Months">
                  <Input type="number" min="1" step="1" value={o.months} onChange={(e) => setIntro(i, { months: e.target.value })} />
                </Field>
                <Field label="Fee %">
                  <Input type="number" min="0" max="100" step="0.01" value={o.feePct} onChange={(e) => setIntro(i, { feePct: e.target.value })} />
                </Field>
                <Field label="Notes">
                  <Input value={o.notes} onChange={(e) => setIntro(i, { notes: e.target.value })} />
                </Field>
                <Button type="button" variant="ghost" onClick={() => patch({ introOffers: form.introOffers.filter((_, j) => j !== i) })}>
                  Remove
                </Button>
              </div>
            ))}
            <Button type="button" variant="secondary" onClick={() => patch({ introOffers: [...form.introOffers, blankIntro()] })}>
              Add special rate
            </Button>

            <Field label="Notes" className="mt-8" hint="Sign-up bonus, exclusions, anything worth remembering.">
              <textarea
                value={form.notes}
                onChange={(e) => patch({ notes: e.target.value })}
                rows={4}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm outline-none focus:border-slate-500 dark:border-slate-700 dark:bg-slate-950"
              />
            </Field>

            {error && <ErrorBox error={error} />}
            {conflict && (
              <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-950">
                <p>{conflict}</p>
                <div className="mt-2 flex gap-2">
                  <Button type="button" onClick={() => save(true)} disabled={saving}>
                    Replace it
                  </Button>
                  <Button type="button" variant="secondary" onClick={() => setConflict(null)}>
                    Keep editing
                  </Button>
                </div>
              </div>
            )}
            <div className="mt-6 flex gap-2">
              <Button type="button" onClick={() => save(false)} disabled={saving || !form.name.trim()}>
                {saving ? "Saving…" : "Approve & save"}
              </Button>
              <Button type="button" variant="secondary" onClick={discard} disabled={saving}>
                Discard
              </Button>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}

function CapPeriodSelect({ value, onChange }: { value: RuleForm["capPeriod"]; onChange: (v: RuleForm["capPeriod"]) => void }) {
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value as RuleForm["capPeriod"])} aria-label="Cap period">
      <option value="">-</option>
      <option value="month">month</option>
      <option value="quarter">quarter</option>
      <option value="year">year</option>
      <option value="billing_cycle">billing cycle</option>
    </Select>
  );
}

function ErrorBox({ error }: { error: { message: string; issues?: string[] } }) {
  return (
    <div className="mt-4 rounded-lg border border-rose-300 bg-rose-50 p-3 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-200">
      <p>{error.message}</p>
      {error.issues && error.issues.length > 0 && (
        <ul className="mt-1 list-disc pl-5 text-xs">
          {error.issues.map((i) => (
            <li key={i}>{i}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function DraftBanner({ meta, form }: { meta: Meta; form: DraftForm }) {
  if (meta.source === "manual") {
    return (
      <Card>
        <p className="text-sm">
          Manual draft. Fill in what you know from the card company&apos;s page, and add a source URL if you have one. It is saved as a manual product and never overwritten by catalog updates.
        </p>
      </Card>
    );
  }
  return (
    <Card title="What we found">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className={cx("rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide", CONFIDENCE_STYLE[form.confidence])}>{form.confidence}</span>
        {form.verifiedAt && <span className="text-slate-500 dark:text-slate-400">checked {formatDate(form.verifiedAt)}</span>}
      </div>
      {meta.warnings.length > 0 && (
        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-amber-800 dark:text-amber-300">
          {meta.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      <h3 className="mb-1 mt-4 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Sources</h3>
      {meta.sources.length === 0 ? (
        <p className="text-sm text-slate-500 dark:text-slate-400">No pages were retrieved.</p>
      ) : (
        <ul className="grid gap-1 text-sm">
          {meta.sources.map((s) => (
            <li key={s.url} className="truncate">
              <a href={s.url} target="_blank" rel="noreferrer noopener" className="underline">
                {s.title}
              </a>{" "}
              <span className="text-xs text-slate-500 dark:text-slate-400">{new URL(s.url).hostname}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
