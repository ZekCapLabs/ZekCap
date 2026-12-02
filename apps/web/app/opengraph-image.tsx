import { ImageResponse } from "next/og";

export const runtime = "edge";
export const alt = "ZekCap — Private Zero-Knowledge Credit Protocol on Stellar Soroban";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          background: "linear-gradient(135deg, #0b0809 0%, #4D1212 52%, #0b0809 100%)",
          color: "#DCD8B1",
          padding: "64px 72px",
          fontFamily: "sans-serif",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            fontSize: 22,
            color: "#86E8B7",
            letterSpacing: "0.08em",
            textTransform: "uppercase",
          }}
        >
          <span>ZekCap Protocol</span>
          <span>Stellar Soroban · Protocol 30</span>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div style={{ fontSize: 60, fontWeight: 700, lineHeight: 1.06, color: "#DCD8B1" }}>
            Private Zero-Knowledge Credit Across Global DeFi Pools
          </div>
          <div style={{ fontSize: 26, color: "#DCD8B1", opacity: 0.8, lineHeight: 1.4 }}>
            Browser Groth16 proving in ~1.9s · Unified cross-market credit limits · Overcollateralized SAC escrow
          </div>
        </div>

        <div
          style={{
            display: "flex",
            gap: 32,
            fontSize: 20,
            color: "#86E8B7",
            borderTop: "1px solid rgba(220, 216, 177, 0.25)",
            paddingTop: 24,
          }}
        >
          <span>9,351 R1CS Constraints</span>
          <span>·</span>
          <span>BN254 Groth16 Verifier</span>
          <span>·</span>
          <span>6 Composable Contracts</span>
        </div>
      </div>
    ),
    size
  );
}
