# V3: что сделано, что нет, что переделать в видео и PDF

> **Обновление 2026-12-03, вечер.** Отчёт ниже описывает состояние до полной миграции. После него сделан весь V3 по ADR 0005: 7 новых кодовых баз (asset-registry, oracle-router, tier-policy-registry, zk-verifier-v3, credit-controller-v3, lending-vault, lending-market-v3), 21 инстанс в Testnet, схема паспорта 3, `CreditAuthorizationV3` (12,058 ограничений, 18 сигналов), 4 актива, 5 тиров, транши, ликвидация с окном 30 минут, keeper, новые страницы веба, Security Lab V3. Тесты: Rust 92/92, vitest 65/65, clippy чистый. PDF пересобраны по разделу 4 и лежат в `docs/grant/` (исходники HTML в `docs/grant/src/`). Сценарий нового видео: `docs/DEMO.md`. Не сделано: запись видео (нужен кошелёк Varial), пауза V1-рынков `seed-v3.ts --pause-legacy` (делается при деплое веба).

Сверка спецификации напарника (`docs/specs/V3-MIGRATION.md`, оригинал `Downloads/AGENTS-Migration.md`) с кодом и живым Testnet на 2026-12-03, коммит `93a3ead`.

## 1. Что из V3 уже работает (срез по ADR 0004)

| Пункт спецификации | Состояние |
|---|---|
| XLM как единственный залог, хранение через нативный XLM SAC | Готово, контракт `xlm-market` |
| Долг в другом активе | Готово только для tUSDC (синтетический, помечен как не Circle USDC) |
| Тиры Quartz 150% и Onyx 130%, APR 8% и 9%, maintenance 120% и 104% (как в 6.2 и 9.1) | Готово, два инстанса `xlmMarketQ` и `xlmMarketO` |
| Оракул SEP-40 Reflector, цена читается в контракте, отказ при устаревшей цене (900 с), будущей цене и рассинхроне пары (300 с) | Готово, ошибки 30/31 |
| Котировка `quote`, лимиты слиппеджа при займе | Частично: есть `max_collateral_xlm` и `max_interest`; нет `min_net`, срока жизни котировки и версии политики |
| Погашение без оракула, возврат того же XLM | Готово |
| Довнесение залога `add_collateral`, `health` | Готово |
| Ликвидация: без разрешений, при просрочке или health ниже maintenance, скидка 5%, покупатель платит долговым токеном, сначала пул, излишек заемщику в долговом токене | Готово атомарно, ошибка 32 NotLiquidatable |
| Обязательный ZK-паспорт на каждый займ, общий CreditController и общий лимит | Готово, тот же V1-контур и привязка к кошельку (ADR 0003) |
| Caatinga: новые инстансы через `ctg deploy`, регистрация через `ctg wire` | Готово, в манифесте 8 инстансов |
| Веб: `/borrow/xlm`, лендинг с котировкой, лестницей тиров (верхние три заблокированы с точным правилом), проверкой платежеспособности | Готово и выложено |

Живые доказательства: `deployments/testnet/xlm-evidence.json` (займ 500 tUSDC под 5 529 XLM, tx `74ab7cc8...`, отказ ликвидации здоровой позиции #32, погашение tx `241067ea...`, экспозиция вернулась в 0).

## 2. Что из V3 не сделано

Крупное (каждое по отдельности занимает дни, в срок до ~7 декабря целиком не помещается):

1. **Тиры Sapphire 100%, Emerald 90%, Diamond 70% и журнал репутации (разделы 2 и 3).** В контроллере нет счетчиков `qualified_principal_usd`, `qualifying_on_time_count`, late/default/liquidation, нет антифарминга (7 дней, $100), нет блокировки новых займов при просрочке. Сейчас эти тиры на сайте только показаны как закрытые.
2. **Хранилище с двумя траншами (раздел 8).** Senior и junior (first-loss) с резервом 10% и 30%, премия 12% и 18%, водопад с выплатой junior. Сейчас один пул LP внутри рынка, без траншей.
3. **Четыре долговых актива.** Есть только tUSDC. Нет tETH, tUSDT0, tEURC и проверки их фидов в Reflector.
4. **Отдельные `asset-registry` и `oracle-router`, нормализация в USD micros (5.1 и 5.2).** Оракул вызывается прямо из рынка; tUSDC оценивается по фиду USDC (заявлено как базисный риск).
5. **Схема V3 `CreditAuthorizationV3` (раздел 6).** Тир, актив, срок, срок котировки, версия истории, risk flags, возраст отношений, чистые активы. Сейчас V1, 12 сигналов.
6. **Экспозиция в USD по всем активам и лимит 8 активных займов на заемщика (раздел 7).** Сейчас ZUSD и tUSDC складываются как одинаковые 7-знаковые единицы USD.
7. **Состояние `Liquidating`, 30 минут на исправление, отмена ликвидации (9.1).** У нас одна атомарная `liquidate`.
8. **Маршруты dashboard-first (раздел 11):** `/onboarding`, `/dashboard`, `/dashboard/borrow`, `/dashboard/loans/[id]`, `/dashboard/history`, `/profile`, `/vaults`, `/vaults/[asset]` и редиректы со старых адресов. Нет.
9. **Старые ZUSD-рынки по спецификации должны стать только для погашения (раздел 13).** Сейчас по ним можно занимать. Нет `docs/MIGRATION.md`.
10. **Keeper для ликвидаций и TTL (раздел 12).** Нет.

Мелкое, можно закрыть за часы:

- В `docs/BENCHMARKS.md` нет замеров CPU и памяти для займа и погашения в `xlm-market`.
- Кнопок `link_wallet` / `unlink_wallet` в интерфейсе нет. Контракт это умеет, а фраза в треке на главной ("The owner can link a second wallet") описывает только контракт.
- Версионированная схема событий из раздела 10 есть лишь частично.

## 3. Видео

Сейчас: `out/zekcap-demo-en.mp4` (1:59), он же в релизе `demo-v1.0` и в README. Сценарий в `docs/DEMO.md`. В нем:

- старая главная, без новой анимации;
- только ZUSD-рынки A и B, "six contracts";
- нет займа под XLM, оракула Reflector, health, отказа ликвидации и погашения с возвратом XLM;
- в `docs/DEMO.md` до сих пор написано `localhost:3000`, "six contracts", 6 инстансов в `ctg status`.

Переснять нужно. Предлагаемый сценарий до 3:00 (оба трека сохраняются):

| Время | Экран | Что показать |
|---|---|---|
| 0:00-0:20 | `/` | Проблема и решение. Кольцо котировки фиксируется на живой цене Reflector. |
| 0:20-0:45 | терминал + `/protocol` | `ctg status`: 8 инстансов, зависимости, `ctg wire` регистрирует оба XLM-рынка без копирования ID. |
| 0:45-1:10 | `/passport`, `/proof` | Паспорт, доказательство в Web Worker за ~2 с, 12 сигналов, секрет не уходит из браузера. |
| 1:10-1:50 | `/borrow/xlm` | Тир Onyx 130%, котировка, займ tUSDC под XLM, health, отказ ликвидации здоровой позиции (#32), погашение и возврат XLM. |
| 1:50-2:20 | `/borrow`, `/portfolio` | Общий лимит на все рынки: 3 000 + 2 500 принято, 5 000 отклонено (#11). |
| 2:20-2:45 | `/security-lab` | Неверное доказательство отклонено on-chain (`verify == false`), повтор, украденный паспорт (#23), `n + r`. |
| 2:45-3:00 | трек на `/` | Что работает, что дальше (тиры, junior, 4 актива), честные ограничения. |

Перед записью: обновить `docs/DEMO.md` (новые ID и tx), ссылку в README и описание релиза.

## 4. PDF (пакет гранта, `.gemini/antigravity/brain/.../grant_pdfs/`)

Исходников HTML нет, есть только PDF и `ZekCap_Grant_Application_Pack.md`, так что PDF нужно собрать заново.

### `ZekCap_Whitepaper.pdf` (v1.2 -> v1.3)

- Стр. 1, подзаголовок и Summary: добавить займы tUSDC под XLM с ценой от Reflector.
- Стр. 2, "Current Boundaries": фраза "ZUSD SAC collateral" устарела. Теперь два режима: ZUSD под ZUSD (старый) и tUSDC под XLM через оракул.
- Новый раздел "5. Borrowing against XLM": формулы `collateral_xlm = ceil(P * p_debt * bps / (10000 * p_xlm))`, `health_bps`, цена выкупа со скидкой 5%, водопад, проверки свежести 900 с и рассинхрона 300 с, ошибки 30/31/32, тиры Quartz и Onyx с maintenance 120% и 104%.
- Раздел 4, метрики: добавить займ и погашение XLM (tx `74ab7cc8...` и `241067ea...`, ledger 6051210-6051211) и замеры CPU после того, как они появятся в BENCHMARKS.
- Новые ограничения: tUSDC синтетический и оценивается по фиду USDC; для ликвидации нужен покупатель; один транш; верхние три тира пока закрыты.

### `ZekCap_Architecture_Diagram.pdf`

- Плашка "6 Contracts" -> "6 codebases, 8 instances".
- На схему добавить: `XlmMarket Q (150%)` и `XlmMarket O (130%)`, внешний Reflector Oracle, XLM SAC, tUSDC SAC; стрелки XlmMarket -> CreditController и XlmMarket -> Reflector.
- Таблица на стр. 2, новые строки:
  - `xlmMarketQ` `CBUOA5ABXHDTWGGZPR5EH5DVZI5WDHVEOIJHIJAYZ77RRHP3FKOSXPV7` (150%, 8% APR, maint 120%);
  - `xlmMarketO` `CDVYYFEFGWT74W3F2UBDD5TZKPPSFAVQRAJFXRDGQHPDDYWTM55JAHSZ` (130%, 9% APR, maint 104%);
  - `tUSDC SAC` `CBSYP5KJCWTHBG2CC2DFJUTMGEWULUPFNX5AC4ZMEASDF4URFDZCTJVI` (synthetic);
  - Reflector `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63` (внешний);
  - XLM SAC (нативный, адрес взять из манифеста).
- Раздел 3, поток: добавить займ под XLM, погашение и ликвидацию.

### `ZekCap_30_Day_Project_Plan.pdf` и `ZekCap_Grant_Application_Pack.md`

- "Out of Scope: volatile multi-collateral price oracles (v1 stays single-asset collateralized)" теперь противоречит сайту: залог XLM с оракулом уже работает. Убрать.
- "Pools settle in synthetic ZUSD instead of canonical Stellar USDC" устарело. tUSDC под XLM уже есть, хотя это все еще синтетика.
- Deliverable 3 "USDC staging pools" переписать под следующие шаги V3: тиры 100/90/70 и журнал репутации, хранилище senior/junior, tEURC/tUSDT0/tETH с проверкой фидов, keeper для ликвидаций и TTL.
- "6-contract" в тексте формы -> "6 codebases, 8 instances".
- Бюджетные доли пересчитать под новые deliverables.
