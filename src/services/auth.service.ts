import { Admin } from "@models/index";
import {
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
} from "@utils/jwt";
import { isIssuedBeforeCutoff } from "@middleware/auth.middleware";
import { hashValue, compareHash } from "@utils/bcrypt";
import { hashToken, verifyTokenHash } from "@utils/token-hash";
import {
  ConflictError,
  UnauthorizedError,
  ValidationError,
} from "@errors/http-error";

const MIN_PASSWORD_LENGTH = 12;
// bcrypt ignores every byte after the 72nd, so a longer password would be
// accepted with its tail silently dropped. Measured in UTF-8 bytes, not
// characters, because that is what bcrypt sees.
export const MAX_PASSWORD_BYTES = 72;

function passwordLengthIssue(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  if (Buffer.byteLength(password, "utf8") > MAX_PASSWORD_BYTES) {
    return `Password must be at most ${MAX_PASSWORD_BYTES} bytes (UTF-8); bcrypt ignores anything longer.`;
  }
  return null;
}

const dummyHashPromise = hashValue("timing-equalizer-dummy-password");

interface Tokens {
  accessToken: string;
  refreshToken: string;
}

interface AuthenticatedAdminResponse {
  id: string;
  name: string;
  email: string;
  title: string | null;
  bio: string | null;
  avatarUrl: string | null;
}

interface LoginResponse {
  admin: AuthenticatedAdminResponse;
  tokens: Tokens;
}

export type AdminProfileResponse = AuthenticatedAdminResponse;

const PROFILE_ATTRIBUTES = [
  "id",
  "email",
  "name",
  "title",
  "bio",
  "avatarUrl",
] as const;

export class AuthService {
  /**
   * Creates the one and only admin account.
   * Throws ConflictError if an admin already exists.
   * This method must be the sole entry point for admin
   * creation across the entire application.
   */
  public async createAdmin(data: {
    name: string;
    email: string;
    password: string;
  }): Promise<void> {
    const existing = await Admin.findOne();
    if (existing) {
      throw new ConflictError(
        "An admin account already exists. " +
          "This platform supports only one admin.",
      );
    }

    const passwordIssue = passwordLengthIssue(data.password);
    if (passwordIssue) {
      throw new ValidationError([{ field: "password", message: passwordIssue }]);
    }

    const passwordHash = await hashValue(data.password);
    await Admin.create({
      name: data.name,
      email: data.email,
      passwordHash,
      isActive: true,
    });
  }

  public async changePassword(
    adminId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    const admin = await Admin.findByPk(adminId);
    if (!admin) throw new UnauthorizedError();

    if (!(await compareHash(currentPassword, admin.passwordHash))) {
      throw new UnauthorizedError("Current password is incorrect.");
    }

    const passwordIssue = passwordLengthIssue(newPassword);
    if (passwordIssue) {
      throw new ValidationError([
        { field: "newPassword", message: passwordIssue },
      ]);
    }

    admin.passwordHash = await hashValue(newPassword);
    admin.refreshTokenHash = null;
    admin.sessionsInvalidatedAt = new Date();
    await admin.save();
  }

  public async login(
    email: string,
    password: string,
  ): Promise<LoginResponse | null> {
    const admin = await Admin.findOne({ where: { email } });
    if (!admin) {
      await compareHash(password, await dummyHashPromise);
      return null;
    }

    const ok = await compareHash(password, admin.passwordHash);
    // A deactivated admin gets the same generic failure as a wrong password.
    if (!ok || !admin.isActive) return null;

    const payload = { sub: admin.id };
    const accessToken = signAccessToken(payload);
    const refreshToken = signRefreshToken(payload);

    admin.refreshTokenHash = hashToken(refreshToken);
    await admin.save();

    const safeAdmin: AuthenticatedAdminResponse = {
      id: admin.id,
      name: admin.name,
      email: admin.email,
      title: admin.title ?? null,
      bio: admin.bio ?? null,
      avatarUrl: admin.avatarUrl ?? null,
    };
    return { admin: safeAdmin, tokens: { accessToken, refreshToken } };
  }

  public async logout(adminId: string): Promise<void> {
    const admin = await Admin.findByPk(adminId);
    if (!admin) return;
    await this.revokeSessions(admin);
  }

  /**
   * Ends the session identified by a refresh token, or failing that by an
   * access token. Returns the id of the admin whose session was revoked, or
   * null when neither token identifies a live session. Never throws for a bad
   * token: logout must succeed (and clear the cookie) whatever the client sent.
   */
  public async logoutWithTokens(tokens: {
    refreshToken?: string;
    accessToken?: string;
  }): Promise<string | null> {
    if (tokens.refreshToken) {
      const admin = await this.adminForRefreshToken(tokens.refreshToken);
      if (admin) {
        await this.revokeSessions(admin);
        return admin.id;
      }
    }

    if (tokens.accessToken) {
      const admin = await this.adminForAccessToken(tokens.accessToken);
      if (admin) {
        await this.revokeSessions(admin);
        return admin.id;
      }
    }

    return null;
  }

  private async revokeSessions(admin: Admin): Promise<void> {
    admin.refreshTokenHash = null;
    admin.sessionsInvalidatedAt = new Date();
    await admin.save();
  }

  // The admin owning this refresh token, only if it verifies, is a refresh
  // token, and is the current one stored for an active admin.
  private async adminForRefreshToken(token: string): Promise<Admin | null> {
    try {
      const payload = verifyRefreshToken(token);
      if (payload.type !== "refresh") return null;
      const admin = await Admin.findByPk(payload.sub);
      if (!admin || !admin.isActive || !admin.refreshTokenHash) return null;
      if (!verifyTokenHash(token, admin.refreshTokenHash)) return null;
      return admin;
    } catch (_error: unknown) {
      return null;
    }
  }

  // Same checks authMiddleware applies to a bearer token.
  private async adminForAccessToken(token: string): Promise<Admin | null> {
    try {
      const payload = verifyAccessToken(token);
      if (payload.type !== "access") return null;
      const admin = await Admin.findByPk(payload.sub);
      if (!admin || !admin.isActive) return null;
      if (isIssuedBeforeCutoff(payload, admin.sessionsInvalidatedAt)) {
        return null;
      }
      return admin;
    } catch (_error: unknown) {
      return null;
    }
  }

  public async refresh(token: string): Promise<Tokens | null> {
    try {
      // Any refresh token that is not the current one is rejected, so a stolen
      // token stops working the moment the real client rotates. Inactive
      // admins are rejected here too, not only by authMiddleware.
      const admin = await this.adminForRefreshToken(token);
      if (!admin) return null;

      const newAccess = signAccessToken({ sub: admin.id });
      const newRefresh = signRefreshToken({ sub: admin.id });
      admin.refreshTokenHash = hashToken(newRefresh);
      await admin.save();
      return { accessToken: newAccess, refreshToken: newRefresh };
    } catch (_error: unknown) {
      return null;
    }
  }

  public async getMe(adminId: string): Promise<AdminProfileResponse | null> {
    const admin = await Admin.findByPk(adminId, {
      attributes: [...PROFILE_ATTRIBUTES],
    });
    if (!admin) return null;
    return {
      id: admin.id,
      name: admin.name,
      email: admin.email,
      title: admin.title ?? null,
      bio: admin.bio ?? null,
      avatarUrl: admin.avatarUrl ?? null,
    };
  }
}

export default new AuthService();
