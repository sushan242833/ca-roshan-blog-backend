// Unit tests for the load-time guards in config/env.ts. None of them opens a
// database connection: the child process below only loads env.js, which
// throws before anything else in the app is required.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "child_process";
import path from "path";
import {
  assertDistinctJwtSecrets,
  assertNoDatabaseUrlUnderTest,
  resolveGoogleClientId,
} from "@config/env";

const ENV_MODULE = path.resolve(__dirname, "../../config/env.js");
const DUMMY_URL = "postgres://user:pass@db.invalid:5432/not_a_real_db";

describe("env guards", () => {
  it("rejects DATABASE_URL under NODE_ENV=test", () => {
    assert.throws(
      () => assertNoDatabaseUrlUnderTest("test", DUMMY_URL),
      /DATABASE_URL must not be set when NODE_ENV=test/,
    );
  });

  it("allows DATABASE_URL outside NODE_ENV=test, and no URL under test", () => {
    assert.doesNotThrow(() => assertNoDatabaseUrlUnderTest("production", DUMMY_URL));
    assert.doesNotThrow(() => assertNoDatabaseUrlUnderTest("development", DUMMY_URL));
    assert.doesNotThrow(() => assertNoDatabaseUrlUnderTest("test", undefined));
  });

  it("fails loading env.js when NODE_ENV=test and DATABASE_URL is set", () => {
    const result = spawnSync(process.execPath, ["-e", `require(${JSON.stringify(ENV_MODULE)})`], {
      env: { ...process.env, NODE_ENV: "test", DATABASE_URL: DUMMY_URL },
      encoding: "utf8",
    });

    assert.notEqual(result.status, 0, "env.js loaded despite DATABASE_URL");
    assert.match(result.stderr, /DATABASE_URL must not be set when NODE_ENV=test/);
  });

  it("rejects identical access and refresh secrets", () => {
    const secret = "x".repeat(48);
    assert.throws(
      () => assertDistinctJwtSecrets(secret, secret),
      /JWT_SECRET and JWT_REFRESH_SECRET must differ/,
    );
    assert.doesNotThrow(() => assertDistinctJwtSecrets(secret, `${secret}y`));
  });

  it("requires GOOGLE_CLIENT_ID when reader login is on, outside tests", () => {
    for (const nodeEnv of ["production", "staging", "development"] as const) {
      assert.throws(
        () => resolveGoogleClientId(true, undefined, nodeEnv),
        /GOOGLE_CLIENT_ID is required when FEATURE_FLAG_READER_LOGIN is on/,
      );
    }
    assert.equal(resolveGoogleClientId(true, "abc.apps.googleusercontent.com", "production"), "abc.apps.googleusercontent.com");
    assert.equal(resolveGoogleClientId(false, undefined, "production"), undefined);
    assert.equal(resolveGoogleClientId(true, undefined, "test"), "test-google-client-id");
  });

  it("fails loading env.js when the flag is on and GOOGLE_CLIENT_ID is missing", () => {
    const result = spawnSync(process.execPath, ["-e", `require(${JSON.stringify(ENV_MODULE)})`], {
      env: {
        ...process.env,
        NODE_ENV: "development",
        DATABASE_URL: "",
        DB_NAME: "unused_by_this_check",
        JWT_SECRET: "x".repeat(48),
        JWT_REFRESH_SECRET: "y".repeat(48),
        FEATURE_FLAG_READER_LOGIN: "1",
        GOOGLE_CLIENT_ID: "",
      },
      encoding: "utf8",
    });

    assert.notEqual(result.status, 0, "env.js loaded without GOOGLE_CLIENT_ID");
    assert.match(result.stderr, /GOOGLE_CLIENT_ID is required/);
  });
});
