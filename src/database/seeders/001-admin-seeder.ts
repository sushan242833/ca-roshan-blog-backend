import authService from "@services/auth.service";
import { ConflictError } from "@errors/http-error";
import { env } from "@config/env";

// Both values ship in .env.example, so they are known to anyone who has seen
// the repository. Rejected in every environment, development included.
const EXAMPLE_ADMIN_EMAIL = "admin@caroshan.com";
const EXAMPLE_ADMIN_PASSWORD = "ChangeThisPassword123!";

// The name is a byline, not a credential, so it keeps its fallback.
const DEFAULT_ADMIN_NAME = "CA Roshan";

interface AdminCredentials {
  email: string;
  password: string;
  name: string;
}

function resolveCredentials(): AdminCredentials {
  const email = env.ADMIN_EMAIL;
  const password = env.ADMIN_PASSWORD;
  const name = env.ADMIN_NAME ?? DEFAULT_ADMIN_NAME;
  const problems: string[] = [];

  // DATABASE_URL is how production is reached. Seeding through it from a shell
  // that has not explicitly declared NODE_ENV=production is almost certainly a
  // local shell pointed at the live database by accident. process.env is read
  // directly because env.NODE_ENV defaults to "development" when unset.
  if (env.DATABASE_URL && process.env.NODE_ENV !== "production") {
    problems.push(
      "DATABASE_URL is set but NODE_ENV is not explicitly \"production\"",
    );
  }

  if (!email) {
    problems.push("ADMIN_EMAIL is not set");
  } else if (email.toLowerCase() === EXAMPLE_ADMIN_EMAIL) {
    problems.push("ADMIN_EMAIL is still the .env.example placeholder");
  }

  if (!password) {
    problems.push("ADMIN_PASSWORD is not set");
  } else if (password === EXAMPLE_ADMIN_PASSWORD) {
    problems.push("ADMIN_PASSWORD is still the .env.example placeholder");
  }

  if (problems.length > 0) {
    throw new Error(
      `Refusing to seed: ${problems.join("; ")}. Set ADMIN_EMAIL and ` +
        "ADMIN_PASSWORD to real values in every environment — the " +
        ".env.example defaults are public.",
    );
  }

  return { email: email as string, password: password as string, name };
}

export async function seed(): Promise<void> {
  const { email, password, name } = resolveCredentials();

  try {
    await authService.createAdmin({ name, email, password });
    console.log(`Admin account created: ${email}`);
  } catch (err) {
    if (err instanceof ConflictError) {
      console.log("Admin account already exists — skipping seed.");
      return;
    }
    throw err;
  }
}
