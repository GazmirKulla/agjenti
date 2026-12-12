#!/usr/bin/env node
// Creates the client secret "Sign in with Apple" needs on the auth server (APPLE_SECRET of the Supabase service in Coolify; it fills GOTRUE_EXTERNAL_APPLE_SECRET).
// Apple accepts it for at most 6 months, so it has to be created again before it expires.
//   node scripts/auth/apple-client-secret.mjs ~/Downloads/AuthKey_FW459CAD66.p8
// The secret is copied to the clipboard (macOS) and never printed. Apple answers an invented code the same way for a right
// and a wrong secret, so only a real sign-in proves it.
import { createPrivateKey, sign } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename } from "node:path";

const TEAM = "B89X3H5AG4";
const CLIENT = "app.agjenti.web";
const DAYS = 180;

const file = process.argv[2];
const keyId = file && /^AuthKey_([A-Z0-9]{10})\.p8$/.exec(basename(file))?.[1];
if (!keyId) {
  console.error("Jep skedarin e çelësit të Apple, me emrin AuthKey_XXXXXXXXXX.p8.");
  process.exit(1);
}
const key = createPrivateKey(readFileSync(file, "utf8"));
if (key.asymmetricKeyDetails?.namedCurve !== "prime256v1") {
  console.error("Ky skedar nuk është çelës i Apple.");
  process.exit(1);
}
const now = Math.floor(Date.now() / 1000);
const exp = now + DAYS * 86400;
const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const head = `${part({ alg: "ES256", kid: keyId })}.${part({ iss: TEAM, iat: now, exp, aud: "https://appleid.apple.com", sub: CLIENT })}`;
const secret = `${head}.${sign("sha256", Buffer.from(head), { key, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;

const copied = spawnSync("pbcopy", { input: secret });
if (copied.error || copied.status) {
  console.error("Kopjimi dështoi.");
  process.exit(1);
}
console.log(`Çelësi sekret u krijua dhe u kopjua: ngjite te APPLE_SECRET në Coolify (shërbimi Supabase) dhe rinise shërbimin. Vlen deri më ${new Date(exp * 1000).toISOString().slice(0, 10)}.`);
