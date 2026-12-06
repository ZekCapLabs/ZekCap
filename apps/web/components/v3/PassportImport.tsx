"use client";

import React, { useEffect, useState } from "react";
import { CheckCircle2, FileUp, ShieldAlert } from "lucide-react";
import { useAppContext } from "@/components/WalletContext";
import { createProtocolClients } from "@/lib/rpc";
import { hexToBytes } from "@/lib/proof-codec";
import { setPassportV3, usePassportV3, validatePassportV3, type PassportV3 } from "@/lib/passport-v3";
import { controllerClient, fmtDate, hasV3 } from "@/lib/v3";

export interface PassportStatus {
  rootActive: boolean | null;
  expired: boolean;
  ownerOk: boolean;
  ownerNote: string;
}

/** On-chain and local status of the loaded passport. Wallet connection alone is not verification. */
export function usePassportStatus(): PassportStatus | null {
  const { manifest, wallet, ledgerEpoch } = useAppContext();
  const passport = usePassportV3();
  const [rootActive, setRootActive] = useState<boolean | null>(null);
  const [linked, setLinked] = useState<boolean | null>(null);

  useEffect(() => {
    setRootActive(null);
    if (!manifest || !passport) return;
    let active = true;
    createProtocolClients(manifest)
      .credentialRegistry.is_active({ root: hexToBytes(passport.envelope.rootHex), epoch: ledgerEpoch })
      .then((r) => {
        if (active) setRootActive(Boolean(r.result));
      })
      .catch(() => {
        if (active) setRootActive(null);
      });
    return () => {
      active = false;
    };
  }, [manifest, passport, ledgerEpoch]);

  const owner = passport?.envelope.owner;
  const bound = owner && BigInt("0x" + owner.bindingHex) !== 0n;
  useEffect(() => {
    setLinked(null);
    if (!hasV3(manifest) || !wallet || !owner?.address || owner.address === wallet.address || !bound) return;
    let active = true;
    controllerClient(manifest)
      .is_wallet_linked({ owner: owner.address, wallet: wallet.address })
      .then((r) => {
        if (active) setLinked(Boolean(r.result));
      })
      .catch(() => {
        if (active) setLinked(null);
      });
    return () => {
      active = false;
    };
  }, [manifest, wallet, owner?.address, bound]);

  if (!passport) return null;
  const expired = ledgerEpoch > BigInt(passport.envelope.attributes.expiryEpoch);
  let ownerOk = true;
  let ownerNote = "Unbound demo passport: any wallet can use it.";
  if (bound) {
    if (!wallet) {
      ownerOk = false;
      ownerNote = `Bound to ${owner!.address}. Connect that wallet or a linked one.`;
    } else if (owner!.address === wallet.address) {
      ownerNote = "Bound to this wallet.";
    } else if (linked) {
      ownerNote = `Bound to ${owner!.address}; this wallet is linked on-chain.`;
    } else {
      ownerOk = false;
      ownerNote = `Bound to ${owner!.address}. This wallet is not linked to it, so the controller would refuse a loan (#76).`;
    }
  }
  return { rootActive, expired, ownerOk, ownerNote };
}

export function PassportImport({ onLoaded }: { onLoaded?: (p: PassportV3) => void }) {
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
    const pick = j.passports[Math.floor(Math.random() * j.passports.length)];
    await accept(pick);
  };

  return (
    <div className="space-y-4">
      {passport ? (
        <div className="rounded-xl border border-brand/35 bg-brand/10 p-4 text-sm">
          <div className="flex items-center gap-2 text-ink">
            <CheckCircle2 aria-hidden="true" className="h-4 w-4 text-brand" />
            Passport {passport.envelope.subjectRef} loaded. Leaf and Merkle path checked in this browser.
          </div>
          {status && (
            <ul className="mt-2 space-y-1 text-xs text-ink-2">
              <li>Issuer root on-chain: {status.rootActive === null ? "checking..." : status.rootActive ? "active" : "not active, ask the issuer for a refreshed path"}</li>
              <li>Expiry: day {passport.envelope.attributes.expiryEpoch} ({fmtDate(Number(passport.envelope.attributes.expiryEpoch) * 86400)}){status.expired ? ", expired" : ""}</li>
              <li className={status.ownerOk ? "" : "text-warn"}>{status.ownerNote}</li>
            </ul>
          )}
          <button onClick={() => setPassportV3(null)} className="mt-3 text-xs text-muted underline underline-offset-4">
            Remove from this browser
          </button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-3">
            <label className="cursor-pointer rounded-lg bg-brand px-4 py-2.5 text-sm font-semibold text-brand-ink inline-flex items-center gap-2">
              <FileUp aria-hidden="true" className="h-4 w-4" /> {busy ? "Checking..." : "Import passport file"}
              <input type="file" accept="application/json,.json" className="sr-only" onChange={(e) => fromFile(e.target.files?.[0])} />
            </label>
            <button onClick={demo} disabled={busy} className="rounded-lg border border-brand/60 px-4 py-2.5 text-sm text-brand">
              Use a public demo passport
            </button>
          </div>
          <label className="flex items-center gap-2 text-xs text-muted">
            <input type="checkbox" checked={persist} onChange={(e) => setPersist(e.target.checked)} />
            Keep it for this browser tab session (sessionStorage). Off: memory only, gone on reload.
          </label>
          <p className="flex gap-2 text-xs text-muted">
            <ShieldAlert aria-hidden="true" className="h-4 w-4 shrink-0" />
            The file holds your secret. It stays in this browser; nothing is uploaded. Demo passports are public synthetic
            data that belong to nobody.
          </p>
        </>
      )}
      {err && <p role="alert" className="text-sm text-danger">{err}</p>}
    </div>
  );
}
