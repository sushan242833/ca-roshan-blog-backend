import { after, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import {
  createTestRequest,
  setupIntegrationTest,
  teardownIntegrationTests,
} from "../setup/test-app";
import sequelize from "@config/config";

interface HealthResponseBody {
  success: boolean;
  message: string;
}

describe("health", () => {
  beforeEach(async () => {
    await setupIntegrationTest();
  });

  after(async () => {
    await teardownIntegrationTests();
  });

  it("returns a healthy response", async () => {
    const response = await createTestRequest().get("/api/v1/health").expect(200);
    const body = response.body as HealthResponseBody;

    assert.equal(body.success, true);
    assert.equal(body.message, "Server is running");
  });

  it("readiness queries the database at most once an hour, and never caches a failure", async () => {
    const authenticate = mock.method(sequelize, "authenticate", async () => {
      throw new Error("database down");
    });
    try {
      await createTestRequest().get("/api/v1/health/ready").expect(503);
      assert.equal(authenticate.mock.callCount(), 1);

      // A failure is not cached: the next request checks again.
      authenticate.mock.mockImplementation(async () => {});
      await createTestRequest().get("/api/v1/health/ready").expect(200);
      assert.equal(authenticate.mock.callCount(), 2);

      // A success is reused: polling does not query the database again.
      await createTestRequest().get("/api/v1/health/ready").expect(200);
      await createTestRequest().get("/health/ready").expect(200);
      assert.equal(authenticate.mock.callCount(), 2);
    } finally {
      authenticate.mock.restore();
    }
  });

  it("liveness never queries the database", async () => {
    const authenticate = mock.method(sequelize, "authenticate");
    try {
      await createTestRequest().get("/health").expect(200);
      await createTestRequest().get("/api/v1/health").expect(200);
      assert.equal(authenticate.mock.callCount(), 0);
    } finally {
      authenticate.mock.restore();
    }
  });
});
