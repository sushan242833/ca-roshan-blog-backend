// Imported first by reader-login-flag-off.test.ts, before anything loads
// config/env.ts. Each test file runs in its own process, and dotenv never
// overrides a variable that is already set, so this turns reader login off
// for that file alone.
process.env.FEATURE_FLAG_READER_LOGIN = "0";
