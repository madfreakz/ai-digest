import { NextResponse } from "next/server";
import { requireCronAuth } from "@/lib/auth";
import { runHarvest } from "@/lib/harvest";
import { sendOpsAlert } from "@/lib/alerts";

// Daily harvest into the rolling pool (Digest v2, 2g). Runs at 07:30 UTC,
// before the beat crons. HARVEST=off is the kill switch. ?backfill=1 forces a
// 7-day Exa window (the first run does this on its own).
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const authError = requireCronAuth(req);
  if (authError) return authError;

  if ((process.env.HARVEST ?? "").toLowerCase() === "off") {
    return NextResponse.json({ skipped: true, reason: "HARVEST=off" });
  }

  const { searchParams } = new URL(req.url);
  try {
    const summary = await runHarvest({ forceBackfill: searchParams.get("backfill") === "1" });
    return NextResponse.json({ success: true, ...summary });
  } catch (err) {
    console.error("[harvest] run failed:", err);
    await sendOpsAlert("harvest-failed", "Harvest run failed", [
      `Error: ${err instanceof Error ? err.message : String(err)}`,
      "The pool keeps the previous days; the legacy beat crons are unaffected.",
    ]);
    return NextResponse.json({ error: "Harvest failed" }, { status: 500 });
  }
}
