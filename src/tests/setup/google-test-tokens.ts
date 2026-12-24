import { generateKeyPairSync, randomUUID } from "crypto";
import jwt from "jsonwebtoken";
import { env } from "@config/env";
import {
  GOOGLE_ISSUERS,
  GoogleAuthLibraryVerifier,
} from "@modules/readers/google-token-verifier";
import readerService from "@modules/readers/reader.service";

// Reader login tests sign Google-style ID tokens with a key generated here and
// give the real verifier (google-auth-library) this key instead of Google's
// published certificates. Signature, audience, issuer and expiry are then
// checked by the library exactly as in production; only the key source is
// fake, so the suite never calls Google.

const KEY_ID = "test-key-1";
const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});

// A second key Google never published: tokens signed with it must fail.
const { privateKey: strangerKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});

export function installTestGoogleVerifier(): void {
  readerService.setVerifier(
    new GoogleAuthLibraryVerifier(env.GOOGLE_CLIENT_ID as string, async () => ({
      [KEY_ID]: publicKey,
    })),
  );
}

export interface TestGoogleClaims {
  sub?: string;
  email?: string;
  name?: string;
  email_verified?: boolean;
  aud?: string;
  iss?: string;
  /** Seconds from now; negative for a token that has already expired. */
  expiresInSeconds?: number;
}

export function signGoogleIdToken(
  claims: TestGoogleClaims = {},
  options: { signWithUnknownKey?: boolean } = {},
): string {
  const now = Math.floor(Date.now() / 1000);
  const exp = now + (claims.expiresInSeconds ?? 3600);
  return jwt.sign(
    {
      sub: claims.sub ?? `google-${randomUUID()}`,
      email: claims.email ?? `reader-${randomUUID()}@example.com`,
      name: claims.name ?? "Test Reader",
      email_verified: claims.email_verified ?? true,
      aud: claims.aud ?? env.GOOGLE_CLIENT_ID,
      iss: claims.iss ?? GOOGLE_ISSUERS[1],
      // Issued an hour before it expires, as Google's tokens are.
      iat: exp - 3600,
      exp,
    },
    options.signWithUnknownKey ? strangerKey : privateKey,
    { algorithm: "RS256", keyid: KEY_ID },
  );
}
