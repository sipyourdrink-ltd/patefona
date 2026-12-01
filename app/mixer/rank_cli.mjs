// node mixer/rank_cli.mjs "query" [limit]      -> JSON lines of top results
// node mixer/rank_cli.mjs --batch queries.txt  -> one JSON object per query (for eval)
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { rank } from "../site/rank.js";

const here = dirname(fileURLToPath(import.meta.url));
const catalog = JSON.parse(readFileSync(join(here, "../site/data/catalog.json"), "utf8"));
const lexicon = JSON.parse(readFileSync(join(here, "../site/data/lexicon.json"), "utf8"));

const args = process.argv.slice(2);
if (args[0] === "--batch") {
  const lines = readFileSync(args[1], "utf8").split("\n").map((l) => l.trim()).filter(Boolean);
  for (const q of lines) {
    const res = rank(q, catalog, lexicon, { limit: Number(args[2] || 3), playableOnly: true });
    process.stdout.write(JSON.stringify({ q, top: res.map((r) => ({ id: r.scene.id, score: r.score, why: r.why })) }) + "\n");
  }
} else {
  const res = rank(args[0] || "", catalog, lexicon, { limit: Number(args[1] || 8) });
  for (const r of res) {
    const s = r.scene;
    process.stdout.write(`${r.score.toString().padStart(5)} #${s.id} ${s.author} ${s.book} | ${s.music.slice(0, 60)} [${r.why.join(",")}]\n`);
  }
}
