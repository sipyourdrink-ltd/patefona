import React, { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import * as Dialog from "@radix-ui/react-dialog";
import type { Prefs } from "../lib/usePreferences";
import { t } from "../lib/i18n";

export function FindView({ prefs }: { prefs: Prefs }) {
  const s = t(prefs.lang);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<any[]>([]);
  const [searching, setSearching] = useState(false);

  async function runSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!q.trim()) return;
    setSearching(true);
    try {
      const res = await fetch(`/data/catalog.json`);
      const data = await res.json();
      const lower = q.toLowerCase();
      const hits = (data.scenes || data.entries || []).filter((row: any) =>
        JSON.stringify(row).toLowerCase().includes(lower)
      );
      setResults(hits.slice(0, 30));
    } finally {
      setSearching(false);
    }
  }

  return (
    <div className="page">
      <div className="page__head">
        <h1 className="page__title">{s.nav.find}</h1>
      </div>
      <form className="search" onSubmit={runSearch}>
        <label htmlFor="q">{s.search}</label>
        <div className="search__field">
          <input
            id="q"
            type="search"
            placeholder={s.searchPlaceholder}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <button type="submit" className="btn btn--primary" disabled={searching}>
            {searching ? "…" : s.find}
          </button>
        </div>
      </form>

      <AnimatePresence>
        {results.length > 0 && (
          <motion.div
            className="archive-hits"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
          >
            <h2 className="section-title">{results.length} results</h2>
            <div className="archive-list">
              {results.map((r, i) => (
                <div key={i} className="archive-item">
                  <div className="archive-item__meta">
                    <b>{r.title || r.book || r.name || "—"}</b>
                    <span className="muted">{r.author || r.artist || ""}</span>
                  </div>
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
