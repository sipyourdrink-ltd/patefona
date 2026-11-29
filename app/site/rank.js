// Closed-world ranker over the curated scenes. Pure function, no network.
// Used by the site (import) and by mixer/eval (node).

const PUNCT = /[«»"“”„'’`.,;:!?()[\]{}…—–/\\|]+/g;

export function norm(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(PUNCT, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// crude stem: enough for Russian case endings and English plurals
function stem(tok) {
  if (/^\d+$/.test(tok)) return tok;
  if (tok.length <= 4) return tok;
  return tok.slice(0, Math.max(4, tok.length - 2));
}

const STOP = new Set(["и", "в", "во", "на", "с", "со", "по", "о", "об", "у", "к", "из", "за", "от", "до", "не", "что", "как",
  "the", "a", "an", "of", "and", "in", "on", "for", "to", "by", "with", "about", "music", "музыка", "песни", "песня",
  "книга", "книги", "book", "books", "song", "songs", "something", "что-то", "хочу", "want", "like", "про"]);

const GRADE_BONUS = { named: 0.6, quoted: 0.5, adaptation: 0.3, cameo: 0.2, likely: 0.1, association: 0 };
const FIELDS = [["author", 5], ["book", 5], ["music", 3], ["scene", 2]];

function containsPhrase(hay, phrase) {
  return (" " + hay + " ").includes(" " + phrase + " ") || (phrase.length >= 5 && hay.includes(phrase));
}

export function decadeOf(q) {
  let m = q.match(/\b(1[5-9]\d)0\s*(?:s|-?е|х|годы?)?\b/);
  if (m) return Number(m[1]) * 10;
  m = q.match(/\b(1[5-9]\d\d)\b/);
  if (m) return Math.floor(Number(m[1]) / 10) * 10;
  m = q.match(/\b([2-9]0)\s*-?(?:е|х|s)\b/);
  if (m) return 1900 + Number(m[1]);
  return null;
}

let prepared = null;
function prepare(catalog, lexicon) {
  if (prepared && prepared.catalog === catalog) return prepared;
  const vidToPlaylists = {};
  for (const p of catalog.playlists) for (const v of p.ids) (vidToPlaylists[v] ||= new Set()).add(p.key);
  const scenes = catalog.scenes.map((s) => ({
    s,
    f: Object.fromEntries(FIELDS.map(([k]) => [k, norm(s[k])])),
    en: s.en ? norm([s.en.book, s.en.scene, s.en.music].join(" ")) : "",
    pls: s.vid ? vidToPlaylists[s.vid] || new Set() : new Set(),
  }));
  const aliases = Object.entries(lexicon.aliases || {}).map(([k, v]) => [norm(k), norm(v)]);
  const themes = (lexicon.themes || []).map((t) => ({ words: t.words.map(norm), playlists: new Set(t.playlists) }));
  const plNames = catalog.playlists.map((p) => ({ key: p.key, text: norm([p.name, p.about, p.authors].join(" ")) }));
  prepared = { catalog, scenes, aliases, themes, plNames };
  return prepared;
}

export function rank(query, catalog, lexicon, { limit = 12, playableOnly = false } = {}) {
  const P = prepare(catalog, lexicon);
  const q = norm(query);
  if (!q) return [];
  const toks = q.split(" ").filter((t) => t.length >= 3 && !STOP.has(t) || /^\d{2,4}$/.test(t));
  const stems = [...new Set(toks.map(stem))];
  const aliasTerms = P.aliases.filter(([k]) => containsPhrase(q, k)).map(([, v]) => v);
  const themeHits = P.themes.filter((t) => t.words.some((w) => containsPhrase(q, w) || toks.some((x) => x.length >= 5 && stem(x) === stem(w))));
  const boost = new Map();
  for (const t of themeHits) for (const k of t.playlists) boost.set(k, t.words[0]);
  for (const p of P.plNames) if (stems.some((st) => st.length >= 4 && p.text.includes(st))) boost.set(p.key, boost.get(p.key) || p.key);
  const decade = decadeOf(q);

  const best = new Map();
  for (const it of P.scenes) {
    const { s, f } = it;
    if (playableOnly && !s.vid) continue;
    let score = 0;
    const why = new Set();
    for (const [k, w] of FIELDS) {
      for (const st of stems) if (st.length >= 3 && f[k].includes(st)) { score += w; why.add(k); }
      for (const a of aliasTerms) if (f[k].includes(a)) { score += w + 3; why.add(k); }
    }
    for (const st of stems) if (st.length >= 4 && it.en.includes(st)) { score += 2; why.add("scene"); }
    for (const k of it.pls) if (boost.has(k)) { score += 3; why.add("theme:" + boost.get(k)); break; }
    if (decade) {
      // a recording from that decade counts double a book written in it
      if (s.rec && s.rec >= decade && s.rec < decade + 10) { score += 3; why.add("decade"); }
      else if (s.year && s.year >= decade && s.year < decade + 10) { score += 1.5; why.add("decade"); }
    }
    if (score <= 0) continue;
    score += (GRADE_BONUS[s.grade] || 0) + (s.vid ? 0.2 : 0);
    const key = s.vid || "lost:" + s.id;
    const prev = best.get(key);
    if (!prev || prev.score < score) best.set(key, { scene: s, score: Math.round(score * 10) / 10, why: [...why] });
  }
  return [...best.values()]
    .sort((a, b) => b.score - a.score || a.scene.id - b.scene.id)
    .slice(0, limit);
}
