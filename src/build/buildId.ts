import { execFileSync } from "node:child_process";

export interface BuildId {
  /** Full git SHA, `-dirty` appended when the tree had uncommitted changes, or `unknown`. */
  sha: string;
  /** UTC ISO 8601 with a trailing Z. */
  builtAt: string;
  version: string;
}

type Git = (...args: string[]) => string;

const gitInDir: Git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

/**
 * Build identity for /version.json and <meta name="build">.
 * SHA: PATEFONA_BUILD_SHA (CI / release builds), else GITHUB_SHA, else `git rev-parse HEAD`, else "unknown".
 * Time: SOURCE_DATE_EPOCH when set (reproducible builds), else the current time.
 */
export function resolveBuildId(env: Record<string, string | undefined>, version: string, now: Date = new Date(), git: Git = gitInDir): BuildId {
  let sha = (env.PATEFONA_BUILD_SHA || env.GITHUB_SHA || "").trim();
  if (!sha) {
    try {
      sha = git("rev-parse", "HEAD");
      if (git("status", "--porcelain")) sha += "-dirty";
    } catch {
      sha = "unknown";
    }
  }
  const epoch = Number(env.SOURCE_DATE_EPOCH);
  const at = env.SOURCE_DATE_EPOCH && Number.isFinite(epoch) ? new Date(epoch * 1000) : now;
  return { sha, builtAt: at.toISOString(), version };
}

export function versionJson(id: BuildId): string {
  return JSON.stringify({ sha: id.sha, builtAt: id.builtAt, version: id.version }) + "\n";
}
