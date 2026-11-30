import type { Metadata } from "next";
import "./globals.css";
import { WalletProvider } from "../components/WalletContext";
import { AppShell } from "../components/AppShell";

export const metadata: Metadata = {
  title: "ZekCap — Private ZK Credit Passport & Shared Exposure Protocol",
  description:
    "Zero-knowledge credit underwriting with unified global cross-market exposure limits on Stellar Soroban.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="antialiased">
        <WalletProvider>
          <AppShell>{children}</AppShell>
        </WalletProvider>
      </body>
    </html>
  );
}
