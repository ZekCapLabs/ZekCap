"use client";

import { useEffect, useRef } from "react";
import { useAppContext } from "../WalletContext";

export interface TourStep {
  id: string;
  section: string;
  title: string;
  description: string;
  route: string;
  selector: string;
  /** Shown when the step's condition is met, before the guide moves on. */
  doneLabel?: string;
}

/**
 * Onboarding guide. It walks a new user through setup and ends on the borrow button: the guide
 * closes itself when the first loan is opened.
 */
export const TOUR_STEPS: TourStep[] = [
  {
    id: "wallet",
    section: "Getting started",
    title: "Connect your wallet",
    description: "Connect a Stellar wallet on Testnet: Varial, LOBSTR, xBull, Albedo, Hana or a phone wallet over WalletConnect. ZekCap never asks for a seed phrase; every transaction is signed in the wallet.",
    route: "/onboarding",
    selector: '[data-tour="ob-wallet"]',
    doneLabel: "Wallet connected",
  },
  {
    id: "faucet",
    section: "Getting started",
    title: "Get test XLM",
    description: "Friendbot funds a new Testnet account with free test XLM. You lock XLM as collateral when you borrow.",
    route: "/onboarding",
    selector: '[data-tour="ob-faucet"]',
    doneLabel: "Account funded",
  },
  {
    id: "passport",
    section: "Getting started",
    title: "Load a credit passport",
    description: "Import your passport file or use a public demo one. It is checked in this browser; your secret never leaves it.",
    route: "/onboarding",
    selector: '[data-tour="ob-passport"]',
    doneLabel: "Passport loaded",
  },
  {
    id: "credit",
    section: "Overview",
    title: "Your shared credit",
    description: "One USD allowance from your passport covers all four markets. Every loan uses part of it until it is repaid.",
    route: "/dashboard",
    selector: '[data-tour="dash-credit"]',
  },
  {
    id: "borrow-asset",
    section: "Borrow",
    title: "Pick an asset and amount",
    description: "Choose tUSDC, tEURC, tUSDT0 or tETH and how much to borrow. The quote on the right updates from the market contract.",
    route: "/dashboard/borrow",
    selector: '[data-tour="borrow-asset"]',
  },
  {
    id: "borrow-tier",
    section: "Borrow",
    title: "Choose a term and tier",
    description: "Quartz needs 150% collateral. On-time repayments unlock lower tiers, down to Diamond at 70%.",
    route: "/dashboard/borrow",
    selector: '[data-tour="borrow-tier"]',
  },
  {
    id: "borrow-action",
    section: "Borrow",
    title: "Prove and take the loan",
    description: "Press Borrow. The proof is made in this browser, then you sign once in your wallet. The guide ends when your loan is open.",
    route: "/dashboard/borrow",
    selector: '[data-tour="borrow-action"]',
  },
];

export const tourIndex = (id: string) => TOUR_STEPS.findIndex((s) => s.id === id);

/**
 * Moves the open guide past `stepId` once `done` turns from false to true while viewing that step.
 * Pre-completed steps (e.g. an already connected wallet or funded account) stay readable instead of auto-skipping.
 */
export function useTourAdvance(stepId: string, done: boolean, ready = true) {
  const { tourOpen, tourStep, setTourStep } = useAppContext();
  const armed = useRef(false);
  const wasDone = useRef(false);

  useEffect(() => {
    const i = tourIndex(stepId);
    if (!tourOpen || i < 0 || tourStep !== i) {
      armed.current = false;
      return;
    }
    if (!ready) return;
    if (!armed.current) {
      armed.current = true;
      wasDone.current = done;
      return;
    }
    const completedNow = !wasDone.current && done;
    wasDone.current = done;
    if (!completedNow) return;
    const t = setTimeout(() => setTourStep(i + 1), 900);
    return () => clearTimeout(t);
  }, [tourOpen, tourStep, setTourStep, stepId, done, ready]);
}
