/** Our tables live in their own schema, so the app can share a database and stays out of Supabase's public Data API. */
export const DB_SCHEMA = "twiggy_genie";

export function databaseUrl(raw: string): string {
  const u = new URL(raw);
  u.searchParams.set("schema", DB_SCHEMA);
  // Supabase's certificate is signed by its own CA, so this encrypts without verifying the issuer.
  if (/\.supabase\.(co|com)$/.test(u.hostname) && !u.searchParams.has("sslmode")) {
    u.searchParams.set("sslmode", "require");
    u.searchParams.set("uselibpqcompat", "true");
  }
  return u.toString();
}
