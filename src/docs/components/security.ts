import type { SecuritySchemeCollection } from "../types";

export const securitySchemes: SecuritySchemeCollection = {
  "bearerAuth": {
    "type": "http",
    "scheme": "bearer",
    "bearerFormat": "JWT"
  },
  // Reader routes: an opaque 64-hex session token from POST /reader/login.
  "readerSession": {
    "type": "http",
    "scheme": "bearer",
    "description": "Reader session token (not a JWT). Admin tokens are rejected."
  }
};

export const bearerAuthSecurity = {
  bearerAuth: [],
};
