"use client";

import { useEffect, useRef, useState } from "react";
import { formatMoney } from "@/core/money";
import type { HousingSuggestion } from "./housing-suggestion";

/** Says why "Rent or own?" is already picked, and that nothing is saved yet. */
export function HousingGuessNote({ guess, save }: { guess: HousingSuggestion; /** The button that saves it. */ save: string }) {
  const b = guess.because;
  return (
    <p className="text-sm text-slate-600 dark:text-slate-400">
      {b.kind === "bill"
        ? `We picked “I rent” from your ${b.name} bill${b.amountCents != null ? ` (${formatMoney(b.amountCents)} a month${b.paidWith ? `, paid with ${b.paidWith}` : ""})` : ""}.`
        : `We picked “I own” from your ${b.name} loan.`}{" "}
      Change it if that&apos;s wrong. Nothing is saved until you press {save}.
    </p>
  );
}

/** Extra values that go with the suggested answer: sent only while that answer is the one picked in the form. */
export function WhenMode({ mode, values }: { mode: string; values: Record<string, string> }) {
  const ref = useRef<HTMLFieldSetElement>(null);
  const [on, setOn] = useState(true);
  useEffect(() => {
    const form = ref.current?.form;
    if (!form) return;
    const check = () => setOn(new FormData(form).get("mode") === mode);
    form.addEventListener("change", check);
    return () => form.removeEventListener("change", check);
  }, [mode]);
  return (
    <fieldset ref={ref} disabled={!on} className="contents">
      {Object.entries(values).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
    </fieldset>
  );
}
