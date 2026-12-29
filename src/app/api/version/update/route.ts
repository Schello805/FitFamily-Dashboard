import { latestRelease } from "@/lib/latest-release";
import { getAppRevision } from "@/lib/version";

export const dynamic = "force-dynamic";

// Share the read-only check across displays, including concurrent requests.
let cached: { until: number; release: ReturnType<typeof latestRelease> } | undefined;

export async function GET() {
  if (!cached || cached.until <= Date.now()) {
    cached = { until: Date.now() + 300_000, release: latestRelease() };
  }
  const headers = { "Cache-Control": "no-store" };
  try {
    const { latestCommit, latestVersion } = await cached.release;
    const current = getAppRevision();
    const available = latestCommit !== current.commit || latestVersion !== current.version;
    return Response.json({ update: available ? latestVersion : null }, { headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
