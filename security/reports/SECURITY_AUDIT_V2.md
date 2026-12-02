# ZekCap — Внутренний аудит безопасности, стресс-тестирование, SEO/GEO/AEO и проверка швов (`SECURITY_AUDIT_V2`)

**Дата обновления:** 2026-12-02  
**Репозиторий:** `E:\Zakcap` (`contracts/*`, `crates/*`, `circuits/*`, `sdk/*`, `apps/web/*`, `tests/protocol-suite/*`)  
**Стенд:** Soroban SDK `28.0.0`, Stellar Testnet `Protocol 30` (Clean-Room Redeploy, Ledgers `#6035275`–`#6035338` + `verify-artifacts` & E2E smoke)

---

## 1. Сводная таблица проверок (`PASS / NOT_CHECKED`)

| Проверка / Инструмент | Статус | Точный результат | Примечание |
|---|---|---|---|
| `cargo fmt --check` | **PASS** | `exit 0` | Все Rust-крейты отформатированы строго по стандарту |
| `cargo clippy --workspace --all-targets -- -D warnings` | **PASS** | `exit 0` (`0` предупреждений) | Включая `stress_attacks.rs`, Pull-Surplus и `CanonicalAllowance` |
| `cargo test --workspace --locked` | **PASS** | **36 passed, 0 failed** | `credential-registry` (2), `credit-controller` (7), `lending-market` (3), `policy-registry` (2), `zekcap-fixed-point` (3), `zk-verifier` (2), `authorization` (2), `integration` (1), `invariants` (2: `10,000`-step model + `60`-op live env), `stress_attacks` (7, в т.ч. `120`-op multi-market live stress + Pull-Surplus recovery), `ttl_persistence` (1), `golden_vectors` (4) |
| Мутационное самотестирование (temp workspace copy) | **PASS** | **8 / 8 killed (100%)** | `M1_ROUND_FLOOR_INTEREST`, `M2_BORROWER_AUTH_ARGS_REMOVED`, `M3_CANONICAL_FR_CHECK_REMOVED`, `M4_NULLIFIER_REPLAY_CHECK_REMOVED`, `M5_REPAY_BORROWER_MATCH_REMOVED`, `M6_POLICY_SOLVENCY_RULE_REMOVED`, `M7_CANONICAL_ALLOWANCE_CHECK_REMOVED`, `M8_DEFERRED_SURPLUS_DROP` |
| `npx tsc --noEmit` & `apps/web` `typecheck` / `lint` / `build` | **PASS** | `exit 0` (17 Next.js routes) | После всех правок безопасности, Dual-Mode UI (`Demo \| Prod`) и SEO/GEO/AEO |
| `npm run test:js` | **PASS** | **52 passed / 7 files** | Включает `22` теста схемы `CreditAuthorizationV1`, `9` тестов веб-утилит (`validateBrowserCredential` для `LocalBorrowerCredential` и `ephemeral_lab`, slippage quotes), `issuer`, `golden-vectors`, `demo-access` |
| `npx tsx scripts/verify-artifacts.ts` | **PASS** | `exit 0` | SHA-256 WASM/zkey/VK/GLB, zero hardcoded `C...` IDs, `10` public demo passports, on-chain `zkVerifier.vk_metadata()` match (`CALI4THYYDRIXJIPJCW4W23H6HHG6P3SYS524MBQS6JE3JWEHYW4GZOG`) |
| Clean-Room Testnet Redeploy + On-Chain Seeding & Proofs | **PASS** | Все `6` контрактов + Market C `disabled` | `seed.ts`, `demo.ts` (ledgers `6035285`–`6035296`), `demo-rejections.ts` (`6` FAILED tx-отказов в Horizon `6035302`–`6035320`), `demo-access.ts` (`10` паспортов), `demo-market-c.ts` (`CCQP6AOPZPEV2YH7MHISWN2N56LIMQ2JEFUGICLAQJ6I3EQKSGRS5S4N`, ledgers `6035329`–`6035338`), `benchmark.ts` |
| `npm run smoke:web` & `npm run smoke:e2e -- --dry-run` | **PASS** | `exit 0` (`0` ошибок консоли) | Проверены все 13 маршрутов (desktop + mobile `375 px`), импорт `.local/demo-borrower-credential.json`, Web Worker Groth16, подписание `borrow` & `repay` в Testnet |
| `verify-web-csp.ts` (headless Chromium CDP) | **PASS** | `exit 0` (`0` ошибок CSP/консоли) | Проверены `Strict-Transport-Security`, `X-Frame-Options: DENY`, `CSP`, `Demo \| Prod`, Web Worker Groth16 и `375 px` мобильная вёрстка |
| SEO / GEO / AEO аудит (`seo_audit.py` v5.0 + `verify-live-seo.ts`) | **PASS** | Статика **`100 / 100`**, живой прогон **`97 / 100`** на всех 10 маршрутах | Проверены `/robots.txt`, `/sitemap.xml`, `/llms.txt`, `/llms-full.txt`, `/ai.txt`, `/opengraph-image` (PNG 1200×630), HTTP 404 на `/markets/INVALID`, `hreflang="en"` + `"x-default"`, `@graph` (`Organization`, `WebSite`, `SoftwareApplication`, `FAQPage`) |
| `cargo-scout-audit` | **NOT_CHECKED** | Не установлен локально | На Windows отсутствует toolchain `cargo-dylint` / LLVM |

---

## 2. Матрица межконтрактных и клиентских швов (`S1`–`S10`)

| Шов | Участники | Что проверялось | Результат |
|---|---|---|---|
| **S1** Actor-Asset Auth | `LendingMarket` ↔ `CreditController` ↔ `SAC` | Вложенное дерево `MockAuth` (`borrower.require_auth` -> `authorize_and_reserve` (`market.require_auth` + `borrower.require_auth_for_args`) + `SAC.transfer`), откат nullifier и exposure при сбое SAC-перевода | **PASS** (`authorization.rs`, `lending-market/tests.rs`) |
| **S2** ZK Verifier & BN254 | `CreditAuthorizationV1` ↔ `ZkVerifier` ↔ `CreditController` | 11 сигналов `Fr < r`, защита от `n + r`, off-curve G1 `a/c`, zeroed proof, off-curve/malformed G2 `b`, `NonZero` на секрете/рынке/заёмщике/nonce, `Num2Bits(80)` DTI, `ZkVerifier` полностью иммутабелен | **PASS** (`zk-verifier/tests.rs`, `stress_attacks.rs`, `credit_authorization.test.ts`) |
| **S3** Policy & Rounding | `PolicyRegistry` ↔ `LendingMarket` ↔ `fixed-point` | Неизменяемость версий политик, явный нижний порог `collateral_bps >= 10_000`, `collateral >= principal + interest` на `max_principal`, округление UP на долг/залог и DOWN на LP-доли, крайний случай неаддитивности `ceil` | **PASS** (`policy-registry/tests.rs`, `extreme_policy_configs_and_ceil_non_additivity_solvency`) |
| **S4** Exposure & Roots | `CredentialRegistry` ↔ `CreditController` | Кросс-рыночный лимит `exposure[credit_id]`, проверка консистентности `CanonicalAllowance` по `root_version`, ревок/ротация корня, границы `epoch` (`StaleEpoch`), заморозка после дефолта, запрет replay | **PASS** (`credit-controller/tests.rs`, `stress_attacks.rs`) |
| **S5** Non-Interference & Liquidation | Disabled Market / Frozen User ↔ Honest Pool Users + Liquidation | Отключение/пауза Market B и флуд атакующих транзакций не блокируют вывод средств LP и честные займы; при отказе `try_transfer` в `execute_settle_default` излишек уходит в pull-хранилище `ClaimableSurplus` без блокировки ликвидации и вывода LP | **PASS** (`sac_deauthorized_borrower_defers_surplus_and_claims_via_pull_pattern`) |
| **S6** Pool Vault / Last LP | `LendingMarket::pool` ↔ `SAC` Donations | Прямое пожертвование токенов и `ClaimableSurplusTotal` не влияют на `pool_nav` и цену LP-доли; суб-пылевые депозиты отвергаются; полный выход последнего LP сходится к нулю | **PASS** (`last_user_empty_pool_dust_and_donation_resilience`) |
| **S7** Passport Vault & Import | `apps/web` Import / `sessionStorage` -> `prover.worker.ts` | Строгая валидация `validateBrowserCredential` совместима как с `LocalBorrowerCredential` от `apps/issuer`, так и с `LocalBrowserCredential`; отсечение `>= r`, неверного Merkle-пути, переполнений; отсутствие `localStorage` | **PASS** (`web-utils.test.ts`, `smoke:e2e`) |
| **S8** Frontend Slippage & RPC | `apps/web` (`/markets/[id]`, `/borrow`, `/portfolio`) | `quoteDepositMinShares` / `quoteWithdrawMinAmount` (50 bps), точный потолок `quoteLoan` в `/borrow`, параллельный батч-скан займов в `/portfolio` (`CONCURRENCY = 12`) | **PASS** (`web-utils.test.ts`, `next build`) |
| **S9** Web Runtime, Headers & Mobile | `apps/web/next.config.ts`, `AppShell.tsx` -> Chromium CDP | `Strict-Transport-Security`, `X-Frame-Options: DENY`, `nosniff`, `no-referrer`, CSP с `'wasm-unsafe-eval'`, Dual-Mode `Demo \| Prod` без переполнения мобильной шапки (`375 px`) | **PASS** (`verify-web-csp.ts`, `smoke:web`) |
| **S10** Upgrade, Wiring & SEO/GEO | `caatinga.config.ts`, App Router -> Live Server | Идемпотентные `register_market` и `init_domains`, живые контракты соответствуют `manifest.json`, `/robots.txt`, `/sitemap.xml`, `/llms.txt`, `/llms-full.txt`, `@graph` JSON-LD, реальный HTTP 404 для `/markets/INVALID` | **PASS** (`verify-artifacts.ts`, `verify-live-seo.ts`) |

---

## 3. Полный перечень устранённых уязвимостей и замечаний

### Исправлено на уровне смарт-контрактов (и задеплоено в чистый Stellar Testnet)
1. **Pull-паттерн излишков залога при ликвидации (`contracts/lending-market/src/{loans.rs,storage.rs,lib.rs}`):** `execute_settle_default` использует `TokenClient::try_transfer` и при невозможности синхронного перевода зачисляет остаток в изолированное хранилище `ClaimableSurplus(borrower)` (`ClaimableSurplusTotal`), доступное через `claim_surplus(borrower)`, не блокируя ликвидацию и вывод ликвидности LP.
2. **Консистентность и view `CanonicalAllowance` (`contracts/credit-controller/src/{authorization.rs,lib.rs}`):** `verify_borrow_authorization` сверяет `signals.allowance` и монотонность `root_version` с сохранённым `CanonicalAllowance(credit_id)`; добавлен публичный view `get_canonical_allowance`.
3. **Явная граница обеспечения (`contracts/policy-registry/src/validation.rs`):** в дополнение к проверке `max_collateral >= max_debt` явно зафиксировано `terms.collateral_bps >= 10_000`.

### Исправлено в `apps/web`, тестах и SEO/GEO/AEO
1. **Защита LP/заёмщиков и импорт реальных паспортов (`apps/web/lib/{funnel.ts,passport.ts}`, `apps/web/app/{borrow,markets/[id],portfolio}/page.tsx`):** расчёт минимальных долей/суммы (`50 bps`), точный `quoteLoan`, поддержка формата `LocalBorrowerCredential` (`envelope.leafHex` / `envelope.leafIndex`), батчевая загрузка всех займов.
2. **Адаптивный Dual-Mode UI (`Demo | Prod`) и заголовки безопасности (`apps/web/components/AppShell.tsx`, `apps/web/next.config.ts`):** переключатель режимов в мобильном меню устранил переполнение `375 px` (`377.48 px -> <= 375 px`), добавлены `Strict-Transport-Security`, CSP и E2E-селекторы (`smoke-web.ts`, `smoke-wallet-e2e.ts`).
3. **Глобальная оптимизация SEO / GEO / AEO (`apps/web/`):** глобальный таргетинг `Worldwide` (`hreflang="en"` + `"x-default"`), `robots.ts` для поисковиков и AI-краулеров, `sitemap.ts`, `llms.txt`, `llms-full.txt`, `ai.txt`, `opengraph-image.tsx`, `@graph` Schema.org + `FAQPage` + сравнительная HTML-таблица на `/`, исправление SSR-рендеринга `<h1>`/`<h2>` при `useSearchParams` (`/borrow`, `/markets`, `/proof`, `/protocol`, `/portfolio`), реальный HTTP 404 для несуществующих пулов.

### Операционные предпосылки для Mainnet
1. Мультиподпись `admin` (вместо одиночного EOA-ключа Testnet).
2. Внешняя многосторонняя Phase 2 MPC-церемония Groth16 `.zkey`.
3. Подключение прайс-оракулов при расширении протокола с одного стейблкоина (`ZUSD`/`USDC`) на мультивалютные залоги.
