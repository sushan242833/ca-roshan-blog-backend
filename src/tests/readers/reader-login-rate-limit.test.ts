import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { env } from "@config/env";
import { READER_LOGIN_FAILURES_PER_WINDOW } from "@middleware/rate-limit";
import {
  createTestRequest,
  setupIntegrationTest,
  teardownIntegrationTests,
} from "../setup/test-app";
import {
  installTestGoogleVerifier,
  signGoogleIdToken,
} from "../setup/google-test-tokens";

// Its own file (and so its own process): the limiter's in-memory budget is
// per process, and other login tests would otherwise spend it.

function login(credential: string) {
  return createTestRequest()
    .post("/api/v1/reader/login")
    .set("Origin", env.FRONTEND_URL)
    .send({ credential });
}

describe("reader login rate limit", () => {
  before(() => {
    installTestGoogleVerifier();
  });

  beforeEach(async () => {
    await setupIntegrationTest();
  });

  after(async () => {
    await teardownIntegrationTests();
  });

  it("counts only failed sign-ins, then blocks with 429", async () => {
    // Successful logins spend nothing, so readers sharing a mobile network
    // address never lock each other out.
    for (let i = 0; i < READER_LOGIN_FAILURES_PER_WINDOW + 5; i += 1) {
      await login(signGoogleIdToken()).expect(200);
    }

    for (let i = 0; i < READER_LOGIN_FAILURES_PER_WINDOW; i += 1) {
      await login(signGoogleIdToken({ aud: "wrong-client" })).expect(401);
    }

    const blocked = await login(signGoogleIdToken()).expect(429);
    assert.equal(blocked.body.error.code, "RATE_LIMITED");
  });
});
