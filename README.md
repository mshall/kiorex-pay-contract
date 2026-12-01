# @kiorex/pay-contract

The shared Kiorly Pay adapter contract. Pure TypeScript, no network, no runtime dependencies. Consumed by `kiorex-platform` (Pay) and the Clinic (`billing-platform/payment-gateways`, `TenantPaymentChannel`, front-desk collections) through a **vendored tarball**, exactly like `@kiorex/contracts` (see `kiorex-platform/Docs/CONTRACTS_DISTRIBUTION.md`). It is never published to a registry.

Principle: Kiorly provides software (orchestration, routing, matching, reporting); licensed payment partners process and settle funds; Kiorly never holds funds. Funds-flow, licensing and fee questions are NEEDS_HUMAN (counsel, CBE rules) and are decided nowhere in this package.

Contents: neutral adapter and event types (`types`), bank / IPN file and webhook adapter (`bank-ipn`), config-only wallet skeleton on gateway wallet methods (`wallet`), invoice matching with confidence and review decisions (`matching`), signed single-use amount-locked links and QR plans (`links`), provider ordering with organisation preference and success rate (`routing`), shadow-mode fraud scorer with safety bounds (`fraud`), rollups with CSV / PDF (`rollup`), one AR/EN label set (`labels`).

Release: `npm run pack:local`, then in each consumer run `scripts/vendor-pay-contract.sh`.


---

## Status and documentation (1 Dec 2026)

Shared Kiorly Pay adapter contract.

| Area | Status |
|---|---|
| Version | 0.2.0 (adds `./psp-vendors` wire formats and signatures); 40 tests |
| Live PSPs | **UNVERIFIED**; adapters are contract-tested against recorded shapes and local mocks |

Run and test: `npm test`.

Labels: **BUILT** (code and tests pushed), **FIXTURE_TESTED** (local mocks or fixtures only), **SIMULATED** (built-in simulator), **OFF** (flag or mode keeps it disabled), **UNVERIFIED** (needs a human, vendor, regulator or counsel). Nothing is deployed from this programme. Diagram atlas (system, eRx, Lab, Radiology, provider config, identity, environments): `kiorex-v2/_docs/handbook/02_Architecture_and_Diagrams.md`. Handoff and remaining work: `kiorex-v2/_docs/LLM_HANDOFF.md` (section 12 and later). Go-live checklist: `kiorex-v2/_docs/LAUNCH_PREPARATION_GUIDE.md`.
