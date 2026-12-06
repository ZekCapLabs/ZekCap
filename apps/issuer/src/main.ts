import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { dirname, resolve } from "path";
import {
  createBorrowerCommitmentPayload,
  issueOrRenewCredential,
  recombineEnvelopeWithSecret,
  revokeMemberAndRebuildRoot,
  type IssuerCredentialEnvelope,
} from "./roster.js";

function getFlag(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1 || idx + 1 >= args.length) return undefined;
  return args[idx + 1];
}

function writeOut(outPath: string, data: unknown) {
  const abs = resolve(outPath);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, JSON.stringify(data, null, 2), { encoding: "utf8", mode: 0o600 });
}

async function main() {
  const [, , cmd, ...rest] = process.argv;

  if (cmd === "borrower-init") {
    const subject = getFlag(rest, "--subject") ?? "demo-borrower-1";
    const secretOut = getFlag(rest, "--secret-out");
    const requestOut = getFlag(rest, "--request-out");
    const payload = await createBorrowerCommitmentPayload(subject);
    if (secretOut) writeOut(secretOut, payload.localSecret);
    if (requestOut) writeOut(requestOut, payload.issuerRequest);
    console.log(
      JSON.stringify(
        {
          ok: true,
          subjectRef: subject,
          secretCommitmentHex: payload.issuerRequest.secretCommitmentHex,
          secretOut: secretOut ?? "(stdout suppressed)",
          requestOut: requestOut ?? "(inline)",
        },
        null,
        2
      )
    );
    return;
  }

  if (cmd === "issue") {
    const roster = getFlag(rest, "--roster") ?? ".local/roster.local.json";
    const issuer = getFlag(rest, "--issuer");
    const subject = getFlag(rest, "--subject");
    const commitment = getFlag(rest, "--commitment");
    const income = getFlag(rest, "--income");
    const debt = getFlag(rest, "--debt");
    const assets = getFlag(rest, "--assets");
    const allowance = getFlag(rest, "--allowance");
    const expiry = getFlag(rest, "--expiry");
    const out = getFlag(rest, "--out");
    const owner = getFlag(rest, "--owner");
    const unbound = rest.includes("--unbound");
    // Schema 3 (ADR 0005): USD micros and day epochs; --assets is then liquid assets.
    const schema3 = getFlag(rest, "--schema") === "3";
    const v3 = schema3
      ? {
          totalAssets: getFlag(rest, "--total-assets") ?? "",
          liabilities: getFlag(rest, "--liabilities") ?? "",
          relationshipStartEpoch: getFlag(rest, "--relationship-start") ?? "",
          issuanceEpoch: getFlag(rest, "--issuance") ?? "",
          riskFlags: getFlag(rest, "--risk-flags") ?? "",
        }
      : undefined;
    if (v3 && Object.values(v3).some((x) => x === "")) {
      throw new Error(
        "--schema 3 needs --total-assets --liabilities --relationship-start --issuance --risk-flags"
      );
    }
    if (!issuer || !subject || !commitment || !income || !debt || !assets || !allowance || !expiry) {
      throw new Error(
        "Missing required flags for issue: --issuer --subject --commitment --income --debt --assets --allowance --expiry"
      );
    }
    // A passport without an owner can be used by anyone who holds the file (ADR 0003).
    if (!owner && !unbound) {
      throw new Error("Pass --owner <main wallet address>, or --unbound for a public demo passport");
    }
    const { state, envelope } = await issueOrRenewCredential(roster, issuer, {
      subjectRef: subject,
      secretCommitmentHex: commitment,
      income,
      monthlyDebt: debt,
      assets,
      allowance,
      expiryEpoch: expiry,
      ownerAddress: unbound ? null : owner,
      allowUnbound: unbound,
      v3,
    });
    if (out) writeOut(out, envelope);
    console.log(
      JSON.stringify(
        {
          ok: true,
          rootVersion: state.rootVersion,
          currentRootHex: state.currentRootHex,
          leafIndex: envelope.leafIndex,
          out: out ?? "(inline)",
        },
        null,
        2
      )
    );
    return;
  }

  if (cmd === "revoke") {
    const roster = getFlag(rest, "--roster") ?? ".local/roster.local.json";
    const issuer = getFlag(rest, "--issuer");
    const subject = getFlag(rest, "--subject");
    if (!issuer || !subject) {
      throw new Error("Missing --issuer or --subject for revoke");
    }
    const res = await revokeMemberAndRebuildRoot(roster, issuer, subject);
    console.log(JSON.stringify({ ok: true, ...res, state: undefined, rootVersion: res.state.rootVersion }, null, 2));
    return;
  }

  if (cmd === "combine") {
    const envelopePath = getFlag(rest, "--envelope");
    const secretPath = getFlag(rest, "--secret");
    const outPath = getFlag(rest, "--out");
    if (!envelopePath || !secretPath || !outPath) {
      throw new Error("Missing --envelope, --secret, or --out for combine");
    }
    const envelope = JSON.parse(readFileSync(resolve(envelopePath), "utf8")) as IssuerCredentialEnvelope;
    const secretObj = JSON.parse(readFileSync(resolve(secretPath), "utf8")) as {
      subjectSecretHex: string;
    };
    const combined = await recombineEnvelopeWithSecret(envelope, secretObj.subjectSecretHex);
    writeOut(outPath, combined);
    console.log(
      JSON.stringify(
        {
          ok: true,
          out: outPath,
          rootHex: envelope.rootHex,
          rootVersion: envelope.rootVersion,
          warning: combined.sensitiveWarning,
        },
        null,
        2
      )
    );
    return;
  }

  console.error("Commands: borrower-init | issue | revoke | combine");
  process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
