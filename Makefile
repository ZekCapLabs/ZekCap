.PHONY: bootstrap build build-circuit test test-circuit test-security deploy-testnet wire seed demo benchmark frontend smoke-web verify-artifacts ci

bootstrap:
	npx tsx scripts/bootstrap.ts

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

test-circuit:
	npx vitest run circuits/tests/credit_authorization.test.ts

test-security:
	cargo test -p zekcap-protocol-suite
	cargo test -p zk-verifier
	cargo test -p credit-controller
	cargo test -p credential-registry
	cargo test -p policy-registry

deploy-testnet:
	npx tsx scripts/deploy.ts

wire:
	ctg wire --network testnet --source zekcap-admin

seed:
	npx tsx scripts/seed.ts

demo:
	npx tsx scripts/demo.ts
	npx tsx scripts/demo-rejections.ts

benchmark:
	npx tsx scripts/benchmark.ts

frontend:
	npm --prefix apps/web run dev

smoke-web:
	npx tsx scripts/smoke-web.ts

verify-artifacts:
	npx tsx scripts/verify-artifacts.ts

ci: test build verify-artifacts smoke-web
