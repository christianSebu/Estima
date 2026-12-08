import { timingSafeEqual } from "node:crypto";

// Authentification par jeton Bearer (variable d'environnement API_TOKEN).
export function isAuthorized(request: Request): boolean {
  const expected = process.env.API_TOKEN;
  if (!expected) return false;

  const header = request.headers.get("authorization");
  if (!header?.startsWith("Bearer ")) return false;

  const provided = Buffer.from(header.slice("Bearer ".length), "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (provided.length !== expectedBuf.length) return false;

  return timingSafeEqual(provided, expectedBuf);
}
