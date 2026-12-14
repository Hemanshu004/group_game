import { connection } from "next/server";

/** The version (build) the server runs now: open tabs compare it with their own and reload when it changed. */
export async function GET() {
  await connection(); // always answered fresh, never cached
  return Response.json(
    { id: process.env.NEXT_PUBLIC_BUILD_ID ?? "dev" },
    { headers: { "Cache-Control": "no-store, max-age=0" } },
  );
}
