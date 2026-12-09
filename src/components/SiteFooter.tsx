import React from "react";
import type { Prefs } from "../lib/usePreferences";
import { t } from "../lib/i18n";

export function SiteFooter({ prefs }: { prefs: Prefs }) {
  const s = t(prefs.lang);
  return (
    <footer className="site-footer">
      <div className="site-footer__note">
        Made by one person ·{" "}
        <a href="https://alexchernysh.com" target="_blank" rel="noreferrer">
          alexchernysh.com
        </a>
      </div>
      <nav className="site-footer__nav" aria-label="Footer">
        <a href="/about">About</a>
        <a href="/credits">{s.credits}</a>
        <a href="/privacy">Privacy</a>
        <a href="/terms">Terms</a>
        <a href="/pricing">Pricing</a>
      </nav>
      <div className="site-footer__disclosure">
        Non-commercial literary broadcasting. Public-domain 78 rpm records and CC-BY/CC0 recordings.
      </div>
    </footer>
  );
}
