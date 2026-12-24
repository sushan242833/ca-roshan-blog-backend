import { OAuth2Client, type Certificates } from "google-auth-library";
import { UnauthorizedError } from "@errors/http-error";

// What reader login needs from a Google ID token, once it has been verified.
export interface GoogleIdentity {
  /** Google's stable account id: the only thing a reader is identified by. */
  sub: string;
  email: string;
  name: string;
}

// The seam between reader login and Google. The service depends on this
// interface only, so tests can swap in a verifier with their own keys.
export interface GoogleTokenVerifier {
  /** Resolves the verified identity, or rejects with UnauthorizedError. */
  verify(idToken: string): Promise<GoogleIdentity>;
}

// The two issuer spellings Google uses in ID tokens.
export const GOOGLE_ISSUERS = ["accounts.google.com", "https://accounts.google.com"];

type CertificateSource = () => Promise<Certificates>;

const INVALID_TOKEN_MESSAGE = "Google sign-in could not be verified.";

/**
 * Verifies Google ID tokens with google-auth-library: the RS256 signature
 * against Google's published keys, the audience (our OAuth client ID), the
 * issuer and the expiry. On top of that the account's email must be verified
 * by Google, since the email is what the newsletter would use.
 *
 * Certificates come from Google by default (cached by the library); tests pass
 * their own source so they can sign tokens locally.
 */
export class GoogleAuthLibraryVerifier implements GoogleTokenVerifier {
  private readonly client = new OAuth2Client();
  private readonly certificates: CertificateSource;

  constructor(
    private readonly clientId: string,
    certificates?: CertificateSource,
  ) {
    this.certificates =
      certificates ??
      (async () => (await this.client.getFederatedSignonCertsAsync()).certs);
  }

  async verify(idToken: string): Promise<GoogleIdentity> {
    let payload;
    try {
      const ticket = await this.client.verifySignedJwtWithCertsAsync(
        idToken,
        await this.certificates(),
        this.clientId,
        GOOGLE_ISSUERS,
      );
      payload = ticket.getPayload();
    } catch {
      throw new UnauthorizedError(INVALID_TOKEN_MESSAGE);
    }

    if (!payload?.sub || !payload.email) {
      throw new UnauthorizedError(INVALID_TOKEN_MESSAGE);
    }
    if (payload.email_verified !== true) {
      throw new UnauthorizedError(
        "Your Google account's email address is not verified.",
      );
    }

    return {
      sub: payload.sub,
      email: payload.email,
      name: payload.name?.trim() || payload.email,
    };
  }
}
