"use client";

import React, { useState } from "react";
import { usePassportStatus } from "@/components/v3/PassportImport";
import { setPassportV3, usePassportV3, validatePassportV3, type PassportV3 } from "@/lib/passport-v3";
import { fmtDate } from "@/lib/v3";
import { Icon, Kv, Notice } from "./ui";

/** Loads a schema 3 passport (file or public demo) in the design's style. Nothing leaves the browser. */
export function PassportLoader({ onLoaded, compact = false }: { onLoaded?: (p: PassportV3) => void; compact?: boolean }) {
  const passport = usePassportV3();
  const status = usePassportStatus();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [persist, setPersist] = useState(false);

  const accept = async (raw: unknown) => {
    setErr(null);
    setBusy(true);
    try {
      const p = await validatePassportV3(raw);
      setPassportV3(p, persist);
      onLoaded?.(p);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const fromFile = async (f: File | undefined) => {
    if (!f) return;
    try {
      await accept(JSON.parse(await f.text()));
    } catch (e) {
      setErr(e instanceof SyntaxError ? "The file is not valid JSON." : String(e));
    }
  };

  const demo = async () => {
    setErr(null);
    const res = await fetch("/deployments/demo-passports-v3.json", { cache: "no-store" });
    if (!res.ok) {
      setErr("Demo passports are not published in this deployment.");
      return;
    }
    const j = (await res.json()) as { passports: unknown[] };
    await accept(j.passports[Math.floor(Math.random() * j.passports.length)]);
  };

  if (passport) {
    return (
      <div className="stack z-passport-status">
        <Kv k="Passport" v={passport.envelope.subjectRef} />
        {status && (
          <>
            <Kv
              k="Issuer root on-chain"
              v={status.rootActive === null ? "Checking…" : status.rootActive ? "Active" : "Not active"}
            />
            <Kv
              k="Expires"
              v={`${fmtDate(Number(passport.envelope.attributes.expiryEpoch) * 86400)}${status.expired ? " (expired)" : ""}`}
            />
            {!compact && <small className={status.ownerOk ? "" : "amber"}>{status.ownerNote}</small>}
          </>
        )}
        <button type="button" className="small block" onClick={() => setPassportV3(null)}>
          Remove from this browser
        </button>
      </div>
    );
  }

  return (
    <div className="stack">
      <button type="button" className="primary block" onClick={demo} disabled={busy}>
        {busy ? "Checking…" : "Use a public demo passport"}
      </button>
      <label className="z-file-btn">
        <Icon name="passport" /> Import passport file
        <input type="file" accept="application/json,.json" className="sr-only" onChange={(e) => fromFile(e.target.files?.[0])} />
      </label>
      {!compact && (
        <label className="z-check">
          <input type="checkbox" checked={persist} onChange={(e) => setPersist(e.target.checked)} />
          <span>Keep it for this tab session. Off: memory only, gone on reload.</span>
        </label>
      )}
      {err && <Notice tone="danger">{err}</Notice>}
    </div>
  );
}
