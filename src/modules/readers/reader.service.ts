import { randomBytes } from "crypto";
import { env } from "@config/env";
import type {
  ChapterDetailResponse,
  PostDetailResponse,
} from "@dto/post-response.dto";
import postService, { PostService } from "@services/post.service";
import chapterService from "@services/chapter.service";
import newsletterService, {
  NewsletterService,
} from "@services/newsletter.service";
import { hashToken } from "@utils/token-hash";
import {
  GoogleAuthLibraryVerifier,
  type GoogleTokenVerifier,
} from "./google-token-verifier";
import readerRepository, { ReaderRepository } from "./reader.repository";
import { Reader } from "./reader.model";

// 256 bits, hex-encoded. Opaque on purpose: not a JWT (nothing to forge or
// confuse with an admin token) and not a cookie (the frontend and API may be
// on different sites, where Safari drops third-party cookies). Only its
// SHA-256 digest is stored.
const SESSION_TOKEN_BYTES = 32;
export const READER_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface ReaderProfileResponse {
  name: string;
  email: string;
}

export interface ReaderLoginResponse {
  token: string;
  expiresAt: string;
  reader: ReaderProfileResponse;
}

function toProfile(reader: Reader): ReaderProfileResponse {
  return { name: reader.name, email: reader.email };
}

export class ReaderService {
  private verifier: GoogleTokenVerifier | null = null;

  constructor(
    private readonly repository: ReaderRepository = readerRepository,
    private readonly posts: PostService = postService,
    private readonly newsletters: NewsletterService = newsletterService,
  ) {}

  // Built on first use, because GOOGLE_CLIENT_ID only exists while the flag
  // is on. Tests replace it with a verifier that trusts their own keys.
  private getVerifier(): GoogleTokenVerifier {
    if (!this.verifier) {
      this.verifier = new GoogleAuthLibraryVerifier(env.GOOGLE_CLIENT_ID ?? "");
    }
    return this.verifier;
  }

  setVerifier(verifier: GoogleTokenVerifier): void {
    this.verifier = verifier;
  }

  async login(
    idToken: string,
    subscribeToNewsletter: boolean,
  ): Promise<ReaderLoginResponse> {
    const identity = await this.getVerifier().verify(idToken);

    const token = randomBytes(SESSION_TOKEN_BYTES).toString("hex");
    const expiresAt = new Date(Date.now() + READER_SESSION_TTL_MS);

    const reader = await this.repository.transaction(async (transaction) => {
      const upserted = await this.repository.upsertFromGoogle(identity, transaction);
      // Housekeeping at the one moment a reader is known to be active, so
      // reader_sessions does not keep every session ever issued.
      await this.repository.deleteExpiredSessions(upserted.id, transaction);
      await this.repository.createSession(
        upserted.id,
        hashToken(token),
        expiresAt,
        transaction,
      );
      return upserted;
    });

    // Only when the reader ticked the box, and only ever with the address
    // Google verified: nothing the browser sends can choose the email.
    if (subscribeToNewsletter) {
      try {
        await this.newsletters.subscribe({ email: identity.email });
      } catch (error: unknown) {
        // The reader is signed in either way; a failed signup must not undo it.
        console.error("Reader newsletter signup failed", error);
      }
    }

    return {
      token,
      expiresAt: expiresAt.toISOString(),
      reader: toProfile(reader),
    };
  }

  /** The reader for a session token, or null when it is unknown or expired. */
  async authenticate(token: string): Promise<Reader | null> {
    return this.repository.findReaderBySessionHash(hashToken(token));
  }

  getProfile(reader: Reader): ReaderProfileResponse {
    return toProfile(reader);
  }

  async logout(token: string): Promise<void> {
    await this.repository.deleteSession(hashToken(token));
  }

  /**
   * Deletes the reader with every session and their reading history. A
   * newsletter subscription is kept: it was a separate opt-in and has its own
   * unsubscribe link.
   */
  async deleteAccount(reader: Reader): Promise<void> {
    await this.repository.deleteReader(reader.id);
  }

  async getPost(reader: Reader, slug: string): Promise<PostDetailResponse> {
    const { post, response } = await this.posts.getPublishedForReader(slug);
    if (post.requiresLogin) {
      await this.repository.recordRead(reader.id, post.id);
    }
    return response;
  }

  async getChapter(
    reader: Reader,
    slug: string,
    chapterId: string,
  ): Promise<ChapterDetailResponse> {
    const { post, chapter } = await chapterService.getChapterForReader(
      slug,
      chapterId,
    );
    if (post.requiresLogin) {
      await this.repository.recordRead(reader.id, post.id);
    }
    return chapter;
  }
}

const readerService = new ReaderService();
export default readerService;
