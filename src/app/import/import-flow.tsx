"use client";

import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { commitImportAction, previewImportAction, type ImportInput, type PreviewActionResult } from "@/app/actions/import";
import { Button, Card, Select } from "@/components/ui";
import type { ColumnMapping } from "@/importers";
import type { ImportOutcome } from "@/services/import";
import { MappingForm } from "./mapping-form";
import { PreviewTable } from "./preview-table";

type Mode = ImportInput["mode"];
type FormatChoice = "auto" | "manual" | `preset:${string}`;

interface AccountOption {
  id: number;
  name: string;
  institution: string | null;
  type: string;
}

interface Loaded {
  name: string;
  text: string;
  /** Changes with every new file so the mapping form re-initialises. */
  key: number;
}

const ok = (r: PreviewActionResult | null): r is Extract<PreviewActionResult, { ok: true }> => r?.ok === true;

export function ImportFlow({ accounts, maxBytes, initialAccountId }: { accounts: AccountOption[]; maxBytes: number; initialAccountId?: number }) {
  const [accountId, setAccountId] = useState(initialAccountId ?? accounts[0].id);
  const [file, setFile] = useState<Loaded | null>(null);
  const [pasted, setPasted] = useState("");
  const [choice, setChoice] = useState<FormatChoice>("auto");
  const [result, setResult] = useState<PreviewActionResult | null>(null);
  const [mode, setMode] = useState<Mode>({ kind: "auto" });
  const [error, setError] = useState<string>();
  const [outcome, setOutcome] = useState<ImportOutcome | null>(null);
  const [pending, startTransition] = useTransition();
  const seq = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);

  function preview(next: { file?: Loaded | null; accountId?: number; mode?: Mode }) {
    const f = next.file === undefined ? file : next.file;
    const acct = next.accountId ?? accountId;
    const m = next.mode ?? mode;
    if (!f) return;
    const id = ++seq.current;
    setError(undefined);
    startTransition(async () => {
      const res = await previewImportAction({ text: f.text, fileName: f.name, accountId: acct, mode: m });
      if (id !== seq.current) return; // a newer request superseded this one
      if (res.ok) {
        setResult(res);
        setMode(m);
      } else {
        setResult(null);
        setError(res.error);
      }
    });
  }

  function load(name: string, text: string) {
    const loaded: Loaded = { name, text, key: (file?.key ?? 0) + 1 };
    setFile(loaded);
    setChoice("auto");
    setMode({ kind: "auto" });
    setResult(null);
    preview({ file: loaded, mode: { kind: "auto" } });
  }

  async function onFile(f: File | undefined) {
    if (!f) return;
    if (f.size > maxBytes) {
      setError(`That file is larger than ${maxBytes / 1024 / 1024} MB. Split it into smaller date ranges.`);
      return;
    }
    load(f.name, await f.text());
  }

  function onChoice(value: FormatChoice) {
    setChoice(value);
    if (value === "auto") preview({ mode: { kind: "auto" } });
    else if (value.startsWith("preset:")) preview({ mode: { kind: "preset", presetId: value.slice(7) } });
    // "manual" waits for the user to submit the mapping form.
  }

  function onCommit() {
    if (!file) return;
    startTransition(async () => {
      const res = await commitImportAction({ text: file.text, fileName: file.name, accountId, mode });
      if (res.ok) setOutcome(res.outcome);
      else setError(res.error);
    });
  }

  function reset() {
    seq.current++;
    setFile(null);
    setPasted("");
    setResult(null);
    setOutcome(null);
    setError(undefined);
    setChoice("auto");
    setMode({ kind: "auto" });
    if (fileInput.current) fileInput.current.value = "";
  }

  // ---------------------------------------------------------------- done

  if (outcome) {
    return (
      <Card title="Import complete">
        <p className="text-lg font-medium">{outcome.inserted === 0 ? "Nothing new to import." : outcome.label}</p>
        <ul className="mt-2 grid gap-1 text-sm text-slate-600 dark:text-slate-300">
          <li>{outcome.inserted} spending row{outcome.inserted === 1 ? "" : "s"} added</li>
          <li>{outcome.duplicatesSkipped} already imported (skipped)</li>
          {outcome.errors > 0 && <li>{outcome.errors} unreadable row{outcome.errors === 1 ? "" : "s"} skipped</li>}
        </ul>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {outcome.batchId && (
            <Link href="/history" className="text-sm font-medium underline">
              View in History (you can undo this import there)
            </Link>
          )}
          <Button variant="secondary" onClick={reset}>
            Import another file
          </Button>
        </div>
      </Card>
    );
  }

  // ---------------------------------------------------------------- flow

  const loaded = ok(result) ? result : null;
  const preview_ = loaded?.preview;
  const detection = loaded?.inspection.detection;
  const needsMapping = loaded && (choice === "manual" || (choice === "auto" && !detection?.presetId));
  const account = accounts.find((a) => a.id === accountId);

  return (
    <div className="grid gap-6">
      <Card title="1. Account">
        <label className="grid max-w-md grid-cols-1 gap-1 text-sm">
          <span className="font-medium">Which account is this file from?</span>
          <Select
            className="min-w-0"
            value={accountId}
            onChange={(e) => {
              const id = Number(e.target.value);
              setAccountId(id);
              preview({ accountId: id });
            }}
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
                {a.institution ? ` (${a.institution})` : ""}
              </option>
            ))}
          </Select>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Used to spot spending you already imported for this account, so re-importing an overlapping file is safe.
          </span>
        </label>
      </Card>

      <Card title="2. File">
        <div className="grid gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <label className="grid gap-1 text-sm">
              <span className="font-medium">Bank file (.csv or .txt)</span>
              <input
                ref={fileInput}
                type="file"
                accept=".csv,.txt,text/csv,text/plain"
                onChange={(e) => onFile(e.target.files?.[0])}
                className="text-sm pointer-coarse:min-h-11 file:mr-3 file:rounded-lg file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-sm pointer-coarse:file:min-h-11 dark:file:border-slate-700 dark:file:bg-slate-900"
              />
            </label>
            {file && (
              <span className="text-sm text-slate-500 dark:text-slate-400">
                {file.name}
              </span>
            )}
          </div>
          <details className="text-sm">
            <summary className="cursor-pointer text-slate-600 pointer-coarse:py-3 dark:text-slate-300">Or paste the file contents</summary>
            <div className="mt-2 grid gap-2">
              <textarea
                aria-label="Pasted file contents"
                value={pasted}
                onChange={(e) => setPasted(e.target.value)}
                rows={6}
                placeholder={"Date,Description,Amount\n01/05/2026,COFFEE SHOP,-4.50"}
                className="w-full rounded-lg border border-slate-300 bg-white p-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
              />
              <div>
                <Button variant="secondary" disabled={pending || !pasted.trim()} onClick={() => load("pasted CSV", pasted)}>
                  Use pasted text
                </Button>
              </div>
            </div>
          </details>
          {error && <p className="text-sm text-rose-600">{error}</p>}
          {pending && !loaded && <p className="text-sm text-slate-500 dark:text-slate-400">Reading file…</p>}
        </div>
      </Card>

      {loaded && (
        <Card title="3. Format">
          <div className="grid gap-4">
            <div className="flex flex-wrap items-center gap-3 text-sm">
              {choice === "auto" && detection?.presetId ? (
                <p>
                  Looks like <span className="font-medium">{detection.presetLabel}</span>.
                  {detection.ambiguous && <span className="ml-2 text-amber-700 dark:text-amber-400">Another layout looks similar, so check the preview.</span>}
                </p>
              ) : choice === "auto" ? (
                <p className="text-amber-700 dark:text-amber-400">
                  We didn&apos;t recognise this file&apos;s layout. Tell us which columns to use below.
                </p>
              ) : null}
              <label className="flex items-center gap-2">
                <span className="text-slate-500 dark:text-slate-400">Format</span>
                <Select value={choice} aria-label="File format" onChange={(e) => onChoice(e.target.value as FormatChoice)}>
                  <option value="auto">Auto-detect</option>
                  {loaded.presets.map((p) => (
                    <option key={p.id} value={`preset:${p.id}`}>
                      {p.label}
                    </option>
                  ))}
                  <option value="manual">Let me pick the columns</option>
                </Select>
              </label>
            </div>

            {loaded.problem && !needsMapping && <p className="text-sm text-rose-600">{loaded.problem} Pick another format or choose the columns yourself.</p>}

            {needsMapping && (
              <div className="grid gap-4">
                <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-left dark:bg-slate-900">
                      <tr>
                        {loaded.inspection.headers.map((h, i) => (
                          <th key={i} className="whitespace-nowrap px-2 py-1.5 font-medium">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {loaded.inspection.sampleRows.map((r, i) => (
                        <tr key={i}>
                          {r.map((c, j) => (
                            <td key={j} className="max-w-48 truncate whitespace-nowrap px-2 py-1">
                              {c}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <MappingForm
                  key={file?.key}
                  inspection={loaded.inspection}
                  busy={pending}
                  problem={loaded.problem}
                  onApply={(mapping: ColumnMapping) => {
                    setChoice("manual");
                    preview({ mode: { kind: "manual", mapping } });
                  }}
                />
              </div>
            )}
          </div>
        </Card>
      )}

      {preview_ && (
        <Card title="4. Review and import">
          <div className="grid gap-4">
            <p className="text-sm">
              <span className="font-medium">{preview_.counts.new}</span> new
              {preview_.counts.duplicates > 0 && (
                <>
                  , <span className="font-medium">{preview_.counts.duplicates}</span> already imported
                </>
              )}
              {preview_.counts.transfers > 0 && (
                <>
                  , <span className="font-medium">{preview_.counts.transfers}</span> transfer{preview_.counts.transfers === 1 ? "" : "s"} (kept, but not counted as spending)
                </>
              )}
              {preview_.counts.errors > 0 && (
                <>
                  , <span className="font-medium text-rose-600">{preview_.counts.errors}</span> unreadable
                </>
              )}
              . Into <span className="font-medium">{account?.name}</span>. Money out is shown plain, money in in green.
            </p>
            <PreviewTable preview={preview_} />
            <div className="flex flex-wrap items-center gap-3">
              <Button onClick={onCommit} disabled={pending || preview_.counts.new === 0}>
                {pending ? "Working…" : preview_.counts.new === 0 ? "Nothing new to import" : `Import ${preview_.counts.new} row${preview_.counts.new === 1 ? "" : "s"}`}
              </Button>
              <Button variant="ghost" onClick={reset} disabled={pending}>
                Cancel
              </Button>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}
