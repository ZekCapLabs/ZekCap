.PHONY: bootstrap bootstrap-v3 build build-circuit build-circuit-v3 seed-v3 demo-v3 test test-circuit test-security deploy-testnet wire seed demo benchmark benchmark-v3 keeper-v3 frontend smoke-web verify-artifacts ci

bootstrap:
	npx tsx scripts/bootstrap.ts

# Synthetic tEURC, tUSDT0 and tETH next to tUSDC (V3 spec 5.1). Run before deploy-testnet.
bootstrap-v3:
	npx tsx scripts/bootstrap-tusdc.ts
	npx tsx scripts/bootstrap-v3-assets.ts

build:
	ctg build
	npm --prefix apps/web run build

build-circuit:
	node circuits/scripts/build-circuit.mjs
	node scripts/gen-vk.mjs
	ctg build

test:
	cargo fmt --check
	cargo clippy --workspace --all-targets -- -D warnings
	cargo test --workspace
	npx vitest run
	npx tsc --noEmit
	npm --prefix apps/web run typecheck
	npm --prefix apps/web run lint

build-circuit-v3:
	node circuits/scripts/build-circuit-v3.mjs
	node scripts/gen-vk.mjs circuits/artifacts-v3/verification_key.json contracts/zk-verifier-v3/src/vk.rs circuits/build-v3/credit_authorization_v3.r1cs
	npx tsx scripts/gen-rust-v3-vectors.ts
	ctg build zkVerifierV3

test-circuit:
	npx vitest run circuits/tests/credit_authorization.test.ts circuits/tests/credit_authorization_v3.test.ts

test-security:
	cargo test -p zekcap-protocol-suite
	cargo test -p zk-verifier
	cargo test -p credit-controller
	cargo test -p credential-registry
	cargo test -p policy-registry
	cargo test -p zk-verifier-v3
	cargo test -p credit-controller-v3
	cargo test -p lending-market-v3
	cargo test -p lending-vault

deploy-testnet:
	npx tsx scripts/deploy.ts

wire:
	ctg wire --network testnet --source zekcap-admin

seed:
	npx tsx scripts/seed.ts

# Asset allowlist, 4 x 5 tier policies and vault liquidity. deploy-testnet runs it before wire.
seed-v3:
	npx tsx scripts/seed-v3.ts

demo-v3:
	npx tsx scripts/demo-access.ts
	npx tsx scripts/demo-v3.ts

demo:
	npx tsx scripts/demo.ts
	npx tsx scripts/demo-rejections.ts

keeper-v3:
	npx tsx scripts/keeper-v3.ts

benchmark-v3:
	npx tsx scripts/benchmark-v3.ts

benchmark:
	npx tsx scripts/benchmark.ts

frontend:
	npm --prefix apps/web run dev

smoke-web:
	npx tsx scripts/smoke-web.ts

verify-artifacts:
	npx tsx scripts/verify-artifacts.ts

ci: test build verify-artifacts smoke-web
