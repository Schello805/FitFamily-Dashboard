import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { isSameOriginRequest } from "@/lib/security";

const helper = "/usr/local/libexec/fitfamily-gymondo-request";

export async function POST(request: Request) {
  if (!request.headers.get("origin") || !isSameOriginRequest(request)) {
    return Response.json({ error: "Fernsehen nur aus FitFamily starten." }, { status: 403 });
  }
  try {
    if (!(await readFile(helper, "utf8")).includes("--unit=fitfamily-tv")) throw new Error();
  } catch {
    return Response.json({ error: "Desktop-Helfer auf dem Lenovo aktualisieren." }, { status: 503 });
  }
  try {
    await new Promise<void>((resolve, reject) => {
      const child = execFile("sudo", ["-n", helper], { timeout: 8000 }, error => error ? reject(error) : resolve());
      child.stdin?.on("error", reject);
      child.stdin?.end("tv\n");
    });
    return Response.json({ ok: true }, { status: 202 });
  } catch {
    return Response.json({ error: "VLC bereits geöffnet? Sonst VLC und Desktop-Anmeldung prüfen." }, { status: 503 });
  }
}
