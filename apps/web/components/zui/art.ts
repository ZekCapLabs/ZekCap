/**
 * Static SVG artwork of the final UI design (zekcap-final-ui.html), kept as inner markup strings.
 * Every string here is a constant written in this file, never user or chain data, so rendering
 * it with dangerouslySetInnerHTML is safe.
 */

export const ICONS = {
  home: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  borrow: '<path d="M7 17 17 7M7 7h10v10"/>',
  vault: '<rect x="3" y="5" width="18" height="15" rx="2"/><circle cx="12" cy="12" r="3"/><path d="M12 9v6M9 12h6"/>',
  loans: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
  history: '<path d="M3 12a9 9 0 1 1 3 6.7M3 12V5m0 7h7m2-5v5l4 2"/>',
  passport: '<rect x="4" y="3" width="16" height="18" rx="2"/><circle cx="12" cy="10" r="3"/><path d="M8 16h8"/>',
  shield: '<path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z"/><path d="m9 12 2 2 4-4"/>',
  code: '<path d="m8 6-6 6 6 6m8-12 6 6-6 6m-2-15-4 18"/>',
  proof: '<circle cx="12" cy="12" r="8"/><path d="m8 12 3 3 5-6"/>',
  wallet: '<rect x="3" y="5" width="18" height="15" rx="2"/><path d="M21 10h-6a3 3 0 0 0 0 6h6M15 13h.01"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
  arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
  external: '<path d="M7 17 17 7M8 7h9v9"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',
  spark: '<path d="m12 2 2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5Z"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v4m0 12v4M2 12h4m12 0h4M5 5l3 3m8 8 3 3M19 5l-3 3m-8 8-3 3"/>',
  logout: '<path d="M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 17l-5-5 5-5M5 12h11"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.6-4.5L4 8m0-5v5h5M4 13a8 8 0 0 0 14.6 4.5L20 16m0 5v-5h-5"/>',
} as const;

export type IconName = keyof typeof ICONS;

export const LOGO_SVG =
  '<path d="M3 20A17 17 0 0 1 20 3V20Z" fill="var(--violet-art)"/><path d="M20 20H37A17 17 0 0 1 20 37Z" fill="var(--vermilion)"/><path d="M20 3H37V20H20Z" fill="currentColor"/><path d="M3 20H20V37H3Z" fill="currentColor"/>';

const GEM_COLORS = ["#b9bacb", "#a699cc", "#92aaff", "#79d4b1", "#c6b5ff"];
export const gemSvg = (i: number) =>
  `<g fill="none" stroke="${GEM_COLORS[i] ?? GEM_COLORS[0]}" stroke-width="1.1" stroke-linejoin="round"><path d="M40 3 65 15 75 34 40 61 5 34 15 15Z M15 15 40 24 65 15 M5 34 40 24 75 34 M40 3V24L40 61 M5 34 40 44 75 34 M15 15 40 44 65 15"/><path d="M40 24 65 15 75 34 40 44Z" fill="currentColor" fill-opacity=".07"/></g>`;

const range = (n: number) => Array.from({ length: n }, (_, i) => i);

export const ILLUSTRATIONS: Record<string, string> = {
  passport: `<rect x="54" y="18" width="132" height="142" rx="9"/><path d="M66 18v142M80 39h86M80 125h86M80 135h52"/><circle cx="123" cy="86" r="30"/>${range(8)
    .map((i) => `<ellipse cx="123" cy="86" rx="12" ry="30" transform="rotate(${i * 22.5} 123 86)"/>`)
    .join("")}<rect x="162" y="145" width="45" height="24" rx="5" fill="#17132b"/><path d="m174 157 5 5 12-12"/>`,
  vault:
    '<path d="M30 68 120 22 210 68 120 114Z M30 68v50l90 46 90-46V68 M120 114v50 M30 93l90 46 90-46"/><path d="M70 67 120 42 170 67 120 93Z"/><path d="M102 67h36m-18-18v36"/>',
  privacy:
    '<path d="M120 12 175 35v51c0 39-55 72-55 72S65 125 65 86V35Z"/><rect x="100" y="65" width="40" height="34" rx="5"/><path d="M109 65V53a11 11 0 0 1 22 0v12M120 79v9"/><path d="M12 84h35m146 0h35M24 76l-8 8 8 8m192-16 8 8-8 8"/><circle cx="120" cy="84" r="68" stroke-dasharray="3 7"/>',
  proof:
    '<rect x="14" y="55" width="58" height="70" rx="6"/><path d="M26 71h33M26 84h23M26 97h29M72 90h34m28 0h34"/><circle cx="120" cy="90" r="22"/><path d="m111 90 6 6 12-12"/><rect x="168" y="55" width="58" height="70" rx="6"/><path d="M180 74h32M180 88h20M180 102h32"/>',
  wallet:
    '<rect x="37" y="43" width="166" height="100" rx="12"/><path d="M37 65h166M163 80h40v40h-40a20 20 0 0 1 0-40Z"/><circle cx="169" cy="100" r="4"/><path d="m70 43 83-25 10 25"/>',
};
export const illustrationSvg = (kind: string) =>
  `<path d="M15 15h15m-15 0v15m210-15h-15m15 0v15M15 165h15m-15 0v-15m210 15h-15m15 0v-15" opacity=".35"/>${ILLUSTRATIONS[kind] ?? ""}`;

export const MARKS: Record<string, string> = {
  identity:
    '<path d="M10 70A60 60 0 0 1 70 10V70Z" fill="var(--violet-art)"/><path d="M70 70H130A60 60 0 0 1 70 130Z" fill="var(--vermilion)"/><circle cx="70" cy="70" r="37" fill="var(--paper)" stroke="var(--ink)"/><circle cx="70" cy="70" r="26" fill="none" stroke="var(--ink)"/><ellipse cx="70" cy="70" rx="13" ry="26" fill="none" stroke="var(--ink)"/><path d="M44 70H96M49 55H91M49 85H91" stroke="var(--ink)"/>',
  vault:
    '<path d="M10 70 70 35 130 70 70 105Z" fill="var(--violet-art)"/><path d="M10 70V92L70 127V105Z" fill="var(--ink)"/><path d="M70 105 130 70V92L70 127Z" fill="var(--vermilion)"/><path d="M10 45 70 10 130 45 70 80Z" fill="var(--paper)" stroke="var(--ink)"/><path d="M40 45 70 27 100 45 70 63Z" fill="var(--violet-art)"/>',
  cover:
    '<path d="M10 70A60 60 0 0 1 70 10V70Z" fill="var(--vermilion)"/><path d="M70 70H130A60 60 0 0 1 70 130Z" fill="var(--violet-art)"/><path d="M70 30 108 47V78C108 103 70 119 70 119S32 103 32 78V47Z" fill="var(--paper)" stroke="var(--ink)" stroke-width="1.5"/><path d="m54 72 11 11 22-25" fill="none" stroke="var(--accent)" stroke-width="4"/>',
  wallet:
    '<circle cx="70" cy="70" r="60" fill="var(--violet-art)"/><path d="M10 70H70V130H10Z" fill="var(--paper)"/><rect x="23" y="40" width="95" height="64" rx="5" fill="var(--paper)" stroke="var(--ink)"/><path d="M23 54H118M88 64H118V86H88A11 11 0 0 1 88 64Z" fill="none" stroke="var(--ink)"/><circle cx="91" cy="75" r="3" fill="var(--accent)"/>',
  proof:
    '<circle cx="70" cy="70" r="57" fill="none" stroke="var(--line)"/><path d="M13 70A57 57 0 0 1 70 13V70Z" fill="var(--violet-art)"/><path d="M70 70H127A57 57 0 0 1 70 127Z" fill="var(--vermilion)"/><circle cx="70" cy="70" r="29" fill="var(--paper)" stroke="var(--ink)"/><path d="M45 70H18M95 70H122M58 70 67 79 84 58" fill="none" stroke="var(--ink)" stroke-width="2"/>',
};

const A = "var(--violet-art)";
const R = "var(--vermilion)";
const Y = "var(--pop)";
const K = "var(--ink)";
const P = "var(--paper)";
const q = (f: string) => `<path d="M0 100V0A100 100 0 0 1 100 100Z" fill="${f}"/>`;
const c = (f: string, r = 44) => `<circle cx="50" cy="50" r="${r}" fill="${f}"/>`;
const s = (f: string) => `<rect width="100" height="100" fill="${f}"/>`;
const h = (f: string) => `<path d="M0 100A50 50 0 0 1 100 100Z" fill="${f}"/>`;
const t = (f: string) => `<path d="M0 100 50 8 100 100Z" fill="${f}"/>`;
const l = (f: string) => [0, 28, 56, 84].map((x) => `<rect x="${x}" width="14" height="100" fill="${f}"/>`).join("");

const GEO_SETS: Record<string, string[]> = {
  dashboard: [q(A), c(R), t(Y), s(K) + c(P, 24)],
  borrow: [t(R), q(Y), s(A) + h(P), c(K)],
  vaults: [s(Y) + c(K, 26), h(A) + c(R, 18), q(R), l(A)],
  loans: [l(R), c(A), q(K), t(Y)],
  passport: [c(K), s(R) + q(P), c(Y) + c(A, 22), h(R)],
  history: [h(Y), l(K), c(R), q(A)],
  protocol: [s(A), c(Y), l(R), q(K)],
  security: [q(R), s(K) + t(P), h(A), c(Y)],
  proof: [c(A) + c(P, 22), q(Y), t(K), s(R)],
  onboarding: [t(A), h(R), c(Y), q(K)],
};
export const geoSvg = (page: string) =>
  (GEO_SETS[page] ?? GEO_SETS.dashboard)
    .map((g, i) => `<g transform="translate(${i * 100} 0)"><g class="ph-tile">${g}</g></g>`)
    .join("");

export const BLOCK_ART =
  '<circle class="float" data-depth="26" cx="330" cy="60" r="96" fill="currentColor" opacity=".16"/><path class="float" data-depth="-18" d="M400 300H230A170 170 0 0 1 400 130Z" fill="currentColor" opacity=".13"/><rect class="float" data-depth="42" x="352" y="128" width="34" height="34" fill="var(--pop)"/><circle class="float" data-depth="-34" cx="378" cy="262" r="24" fill="var(--vermilion)"/>';

export const PASSPORT_SEAL = `<g stroke="#dbc9ff" stroke-width=".65"><circle cx="80" cy="71" r="52" stroke-dasharray="1 4"/><circle cx="80" cy="71" r="44"/>${range(14)
  .map((i) => `<ellipse cx="80" cy="71" rx="15" ry="42" transform="rotate(${(i * 180) / 14} 80 71)" opacity=".63"/>`)
  .join("")}<path d="M68 60h24L68 82h24" stroke-width="2.2" stroke-linecap="round"/><path d="M80 7v8M80 127v8M16 71h8M136 71h8"/></g>`;

export const PASSPORT_CHIP =
  '<rect x="2" y="2" width="36" height="26" rx="5"/><path d="M14 2v26M26 2v26M2 10h12m12 0h12M2 20h12m12 0h12M14 15h12"/>';

export const CHECK_SMALL =
  '<path d="m4 8 2.6 2.6L12 5.2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>';
export const CHEVRON_UP =
  '<path d="m4 10 4-4 4 4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>';
export const CHEVRON_DOWN =
  '<path d="m4 6 4 4 4-4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>';
export const SIDEBAR_TOGGLE =
  '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/><path class="z-sidebar-chevron" d="m15 9-3 3 3 3"/>';
export const SUN = '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l2 2m10 10 2 2M19 5l-2 2M7 17l-2 2"/>';
export const MOON = '<path d="M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z"/>';

/** Coin glyph and color per V3 asset, as in the design. */
export const COINS: Record<string, { symbol: string; color: string }> = {
  tUSDC: { symbol: "$", color: "#377cc3" },
  tEURC: { symbol: "€", color: "#526dc8" },
  tUSDT0: { symbol: "₮", color: "#23836e" },
  tETH: { symbol: "♦", color: "#6765a5" },
  XLM: { symbol: "*", color: "#5b5f6e" },
};
