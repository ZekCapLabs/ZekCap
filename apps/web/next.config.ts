import type { NextConfig } from "next";

// The dev server needs eval for React Refresh; production builds do not get it.
const DEV_EVAL = process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : "";

// WalletConnect (Reown) relay, verify iframe, wallet registry images and fonts; wallet icons from the kit CDN.
const WC_CONNECT =
  " wss://relay.walletconnect.org wss://relay.walletconnect.com https://rpc.walletconnect.org https://pulse.walletconnect.org https://api.web3modal.org https://verify.walletconnect.org https://verify.walletconnect.com https://secure.walletconnect.org";
const WALLET_IMG =
  " https://stellar.creit.tech https://scopuly.com https://api.web3modal.org https://explorer-api.walletconnect.com https://registry.walletconnect.com https://cdn.walletconnect.com";

const SECURITY_HEADERS = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), usb=()" },
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'${DEV_EVAL}`,
      "worker-src 'self' blob:",
      "style-src 'self' 'unsafe-inline'",
      `img-src 'self' data: blob:${WALLET_IMG}`,
      "font-src 'self' data: https://fonts.reown.com",
      `connect-src 'self' https://soroban-testnet.stellar.org https://horizon-testnet.stellar.org https://friendbot.stellar.org${WC_CONNECT}`,
      "frame-src 'self' https://verify.walletconnect.org https://verify.walletconnect.com https://secure.walletconnect.org",
      "object-src 'none'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; "),
  },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // V3 routes replace the V1 flow. Old deep links keep working; /portfolio stays for V1 repayments.
  async redirects() {
    return [
      { source: "/passport", destination: "/profile", permanent: false },
      { source: "/proof", destination: "/profile#proof", permanent: false },
      { source: "/loans", destination: "/dashboard", permanent: false },
      { source: "/loans/:path*", destination: "/dashboard", permanent: false },
      { source: "/borrow", destination: "/dashboard/borrow", permanent: false },
      { source: "/markets", destination: "/vaults", permanent: false },
      { source: "/markets/:id", destination: "/vaults", permanent: false },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: SECURITY_HEADERS,
      },
    ];
  },
  webpack: (config, { isServer }) => {
    config.resolve.extensionAlias = {
      ...(config.resolve.extensionAlias ?? {}),
      ".js": [".ts", ".tsx", ".js", ".jsx"],
    };
    if (!isServer) {
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        path: false,
        os: false,
        crypto: false,
        stream: false,
        readline: false,
      };
    }
    return config;
  },
};

export default nextConfig;
