import { HanukkahDecor } from "../components/HanukkahDecor";
import { Link } from "react-router-dom";
import type { Prefs } from "../lib/usePreferences";
import { I18N } from "../lib/i18n-full.ts";
import { MCP_GUIDE_PATH } from "../lib/spaRoutes";

export function SiteFooter({ prefs, studioAvailable }: { prefs: Prefs; studioAvailable: boolean }) {
  const t = I18N[prefs.lang];
  const kids = prefs.channel === "kids";
  return <footer className="site-footer">
    <p className="site-footer__note">{t.footerBefore}<a href="https://alexchernysh.com" rel="noopener">{t.footerSite}</a>{" "}<span className="age-mark" title={kids ? t.ageNoteKids : t.ageNote}>{kids ? t.ageBadgeKids : t.ageBadge}</span></p>
    <nav className="site-footer__nav" aria-label={t.footerNavAria}>
      <Link to="/about">{t.navAbout}</Link>
      {studioAvailable && <Link to="/studio">{t.navStudio}</Link>}
      {!kids && <Link to="/showcase">{t.navShowcase}</Link>}
      <Link to="/streams">{t.navStreams}</Link><Link to={MCP_GUIDE_PATH}>{t.navMcp}</Link>
      <Link to="/pricing">{t.navPricing}</Link><Link to="/credits">{t.navCredits}</Link>
      <Link to="/terms">{t.navTerms}</Link><Link to="/privacy">{t.navPrivacy}</Link>
    </nav>
    {!kids && <p className="site-footer__repo"><a className="repo-plaque" href="https://github.com/sipyourdrink-ltd/patefona" target="_blank" rel="noopener noreferrer"><span>sipyourdrink-ltd/patefona</span><span aria-hidden="true"> · </span><span>Apache-2.0</span></a></p>}
    <HanukkahDecor part="footer" />
  </footer>;
}
