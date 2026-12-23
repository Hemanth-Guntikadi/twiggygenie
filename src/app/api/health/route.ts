import { db } from "@/lib/db";

export const dynamic = "force-dynamic";
/** Touches the database, so an uptime monitor on this URL also keeps a free Supabase project awake. */
export async function GET() {
  try {
    return Response.json({ ok: true, dishes: await db.dish.count() });
  } catch (e) {
    console.error("[health]", e);
    return Response.json({ ok: false }, { status: 503 });
  }
}
