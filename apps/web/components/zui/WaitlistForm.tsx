"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { LP_TIERS, WAITLIST_ROLES, normalizeRoleParam, type WaitlistRole } from "@/lib/waitlist-shared";
import { SmartAppLink } from "./SiteChrome";

export function WaitlistForm() {
  const searchParams = useSearchParams();
  const [role, setRole] = useState<WaitlistRole>(() => normalizeRoleParam(searchParams.get("role")));
  const [email, setEmail] = useState("");
  const [telegram, setTelegram] = useState("");
  const [tier, setTier] = useState("explore");
  const [stellarAddress, setStellarAddress] = useState("");
  const [note, setNote] = useState("");
  const [website, setWebsite] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [submitted, setSubmitted] = useState<{ id: string; role: WaitlistRole } | null>(null);

  useEffect(() => {
    const paramRole = searchParams.get("role");
    if (paramRole) setRole(normalizeRoleParam(paramRole));
  }, [searchParams]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(trimmedEmail)) {
      setError({ message: "Enter a valid email address, like you@example.com.", field: "email" });
      return;
    }
    const cleanAddr = stellarAddress.trim().toUpperCase();
    if (cleanAddr && !/^G[A-Z2-7]{55}$/.test(cleanAddr)) {
      setError({
        message: "Stellar address must start with G and contain 56 base32 characters (or leave blank).",
        field: "stellarAddress",
      });
      return;
    }
    if (!consent) {
      setError({ message: "Please confirm the privacy consent checkbox below.", field: "consent" });
      return;
    }

    setBusy(true);
    try {
      const res = await fetch("/api/waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          role,
          email: trimmedEmail,
          telegram: telegram.trim(),
          tier: role === "lp" ? tier : "",
          stellarAddress: cleanAddr,
          note: note.trim(),
          website,
          consent,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        id?: string;
        role?: WaitlistRole;
        message?: string;
        field?: string;
      };
      if (!res.ok || !json.ok) {
        setError({
          message: json.message || "Could not submit right now. Please try again.",
          field: json.field,
        });
        return;
      }
      setSubmitted({ id: json.id || "WL-RECORDED", role: json.role || role });
    } catch {
      setError({ message: "Network error while sending request. Please try again." });
    } finally {
      setBusy(false);
    }
  };

  if (submitted) {
    const roleLabel = WAITLIST_ROLES.find((r) => r.id === submitted.role)?.label ?? submitted.role;
    return (
      <div className="wl-panel">
        <div className="wl-success" role="status">
          <div className="eyebrow">Request recorded</div>
          <h2>You are on the {roleLabel} list.</h2>
          <div className="wl-ref">Reference: {submitted.id}</div>
          <p>
            We saved your request privately for the {roleLabel.toLowerCase()} cohort. You can try the live Stellar Testnet app
            immediately — no waitlist gate is required to test V3 with synthetic assets.
          </p>
          <div className="v4-cta-actions">
            <SmartAppLink href="/dashboard" className="v11-cta">
              Open Stellar Testnet App →
            </SmartAppLink>
            <Link href="/roadmap" className="v11-secondary">
              View V4 Roadmap
            </Link>
            <button
              type="button"
              className="ghost"
              onClick={() => {
                setSubmitted(null);
                setEmail("");
                setTelegram("");
                setNote("");
                setStellarAddress("");
                setConsent(false);
              }}
            >
              Submit another request
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="wl-panel">
      <form className="wl-form" onSubmit={handleSubmit} noValidate>
        <div className="wl-field">
          <label>How would you like to participate?</label>
          <div className="wl-roles" role="group" aria-label="Participation role">
            {WAITLIST_ROLES.map((item) => (
              <button
                key={item.id}
                type="button"
                className="wl-role"
                aria-pressed={role === item.id}
                onClick={() => {
                  setRole(item.id);
                  if (error?.field === "role") setError(null);
                }}
              >
                <strong>{item.label}</strong>
                <small>{item.hint}</small>
              </button>
            ))}
          </div>
        </div>

        <div className="wl-field">
          <label htmlFor="wlEmail">Email address</label>
          <input
            id="wlEmail"
            name="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            placeholder="you@organization.com"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (error?.field === "email") setError(null);
            }}
            aria-invalid={error?.field === "email" ? "true" : undefined}
            required
          />
        </div>

        <div className="wl-field">
          <label htmlFor="wlTelegram">
            Telegram or X handle <span className="opt">Optional</span>
          </label>
          <input
            id="wlTelegram"
            name="telegram"
            type="text"
            placeholder="@handle"
            value={telegram}
            onChange={(e) => setTelegram(e.target.value)}
            maxLength={64}
          />
        </div>

        {role === "lp" && (
          <div className="wl-field">
            <label htmlFor="wlTier">
              Expected pool / allocation size <span className="opt">Optional</span>
            </label>
            <select id="wlTier" name="tier" value={tier} onChange={(e) => setTier(e.target.value)}>
              {LP_TIERS.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="wl-field">
          <label htmlFor="wlStellar">
            Stellar public address <span className="opt">Optional · G...</span>
          </label>
          <input
            id="wlStellar"
            name="stellarAddress"
            type="text"
            placeholder="G... (leave blank for off-chain updates only)"
            value={stellarAddress}
            onChange={(e) => {
              setStellarAddress(e.target.value);
              if (error?.field === "stellarAddress") setError(null);
            }}
            aria-invalid={error?.field === "stellarAddress" ? "true" : undefined}
            maxLength={60}
          />
        </div>

        <div className="wl-field">
          <label htmlFor="wlNote">
            {role === "partner" ? "Organization & integration scope" : "Organization or context"}{" "}
            <span className="opt">Optional</span>
          </label>
          <textarea
            id="wlNote"
            name="note"
            placeholder={
              role === "partner"
                ? "Issuer system, wallet adapter, security audit firm, or Stellar team context..."
                : "Fund, protocol, or questions about V4..."
            }
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={400}
          />
        </div>

        {/* Honeypot anti-spam trap; kept off-screen and ignored by assistive technologies */}
        <div className="wl-hp" aria-hidden="true">
          <label htmlFor="wlWebsite">Company website</label>
          <input
            id="wlWebsite"
            name="website"
            type="text"
            tabIndex={-1}
            autoComplete="off"
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
          />
        </div>

        <label className="wl-check">
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => {
              setConsent(e.target.checked);
              if (error?.field === "consent") setError(null);
            }}
          />
          <span>
            I agree to receive ZekCap rollout updates or partner follow-ups. Contacts are stored off-chain and never linked to
            local zero-knowledge credit passports.
          </span>
        </label>

        <div className="wl-error" role="alert">
          {error?.message ?? ""}
        </div>

        <button type="submit" className="primary wl-submit" disabled={busy}>
          {busy ? "Recording request…" : "Join waitlist →"}
        </button>

        <p className="wl-privacy-note">
          Privacy notice: ZekCap never asks for your wallet seed phrase or private financial documents on the waitlist. Wallet
          addresses remain strictly optional.
        </p>
      </form>
    </div>
  );
}
