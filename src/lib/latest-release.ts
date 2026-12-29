import { execFile } from "node:child_process";

const REPOSITORY = "https://github.com/Schello805/FitFamily-Dashboard.git";

export async function latestRelease() {
  const remote = await new Promise<string>((resolve, reject) => {
    execFile("git", ["ls-remote", "--heads", REPOSITORY, "main"], { timeout: 30000, encoding: "utf8" }, (error, output) => error ? reject(error) : resolve(output));
  });
  const latestFullCommit = remote.trim().split(/\s+/)[0];
  const latestCommit = latestFullCommit?.slice(0, 7);
  if (!/^[a-f0-9]{40}$/.test(latestFullCommit) || !latestCommit || !/^[a-f0-9]{7}$/.test(latestCommit)) throw new Error("GitHub lieferte keine gültige Revision.");
  const response = await fetch(`https://raw.githubusercontent.com/Schello805/FitFamily-Dashboard/${latestFullCommit}/package.json`, { cache: "no-store", signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error("Versionsabfrage fehlgeschlagen.");
  const packageInfo = await response.json() as { version?: unknown };
  if (typeof packageInfo.version !== "string") throw new Error("GitHub lieferte keine Versionsnummer.");
  const latestVersion = packageInfo.version;
  return { latestCommit, latestVersion };
}
