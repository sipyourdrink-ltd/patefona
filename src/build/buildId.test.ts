import { describe, expect, it } from "vitest";
import { resolveBuildId, versionJson } from "./buildId";

const NOW = new Date("2026-12-19T10:20:30.456Z");
const SHA = "15a6185" + "0".repeat(33);
const clean = (...args: string[]) => (args[0] === "rev-parse" ? SHA : "");
const dirty = (...args: string[]) => (args[0] === "rev-parse" ? SHA : " M src/App.tsx");

describe("build id", () => {
  it("prefers PATEFONA_BUILD_SHA, then GITHUB_SHA", () => {
    expect(resolveBuildId({ PATEFONA_BUILD_SHA: "abc", GITHUB_SHA: "def" }, "1.2.3", NOW, clean).sha).toBe("abc");
    expect(resolveBuildId({ GITHUB_SHA: "def" }, "1.2.3", NOW, clean).sha).toBe("def");
  });

  it("falls back to git and flags a dirty tree", () => {
    expect(resolveBuildId({}, "1", NOW, clean).sha).toBe(SHA);
    expect(resolveBuildId({}, "1", NOW, dirty).sha).toBe(`${SHA}-dirty`);
  });

  it("reports unknown when git is unavailable", () => {
    const broken = () => { throw new Error("no git"); };
    expect(resolveBuildId({}, "1", NOW, broken).sha).toBe("unknown");
  });

  it("emits UTC ISO time, honouring SOURCE_DATE_EPOCH", () => {
    expect(resolveBuildId({}, "1", NOW, clean).builtAt).toBe("2026-12-19T10:20:30.456Z");
    expect(resolveBuildId({ SOURCE_DATE_EPOCH: "1766139630" }, "1", NOW, clean).builtAt).toBe("2025-12-19T10:20:30.000Z");
  });

  it("serialises exactly sha, builtAt and version as one JSON line", () => {
    const text = versionJson(resolveBuildId({ PATEFONA_BUILD_SHA: SHA }, "0.1.0", NOW, clean));
    expect(text.endsWith("\n")).toBe(true);
    expect(JSON.parse(text)).toEqual({ sha: SHA, builtAt: "2026-12-19T10:20:30.456Z", version: "0.1.0" });
  });
});
