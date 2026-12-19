import React, { lazy, Suspense, useEffect } from "react";
import { Routes, Route, Navigate, useLocation, useNavigate } from "react-router-dom";
import { HomeLanguages } from "./components/HomeLanguages";
import { TopBar } from "./components/TopBar";
import { AirView } from "./views/AirView";
import { SiteFooter } from "./components/SiteFooter";
import { HOME_LOCALES, HOME_ALTERNATES, homeLanguageTarget, isHomePath, nativeHomeLanguage } from "./lib/home-locales";
import { usePreferences, type Lang } from "./lib/usePreferences";
import { I18N } from "./lib/i18n-full";
import { UI_STATES } from "./lib/i18n";
import { maybeLoadUmami } from "./lib/umami";
import { ViewErrorBoundary } from "./components/ViewErrorBoundary";

const ShelfView = lazy(() => import("./views/ShelfView").then((module) => ({ default: module.ShelfView })));
const FindView = lazy(() => import("./views/FindView").then((module) => ({ default: module.FindView })));
const AboutView = lazy(() => import("./views/AboutView").then((module) => ({ default: module.AboutView })));
const StudioView = lazy(() => import("./views/StudioView").then((module) => ({ default: module.StudioView })));
const ShowcaseView = lazy(() => import("./views/ShowcaseView").then((module) => ({ default: module.ShowcaseView })));
const HanukkahView = lazy(() => import("./views/HanukkahView").then((module) => ({ default: module.HanukkahView })));

// AirView toggles the device marker when entering or leaving TV layout.
// A saved TV channel on a phone or computer is still a regular browser.
function subscribeToDevice(notify: () => void) {
  const observer = new MutationObserver(notify);
  observer.observe(document.documentElement, { attributeFilter: ["data-device"] });
  return () => observer.disconnect();
}

function isTvDevice() {
  return document.documentElement.dataset.device === "tv";
}

// Match television platforms and receiver models. Android, Silk and Tizen
// alone also appear on phones, tablets or watches.
const tvBrowser = /\b(?:Smart[ -]?TV|Android TV|Google ?TV|BRAVIA|SHIELD TV|Mi[ -]?Box(?:\d+)?|MiTV|AFT[A-Z0-9]+|Web0S|webOS\.TV|VIDAA|NetCast|HbbTV|CrKey|Chromecast|TV Bro)\b/i;

const publicDiscoveryPages = new Set(["/", "/air", "/about", "/streams", "/credits", "/terms", "/privacy"]);

export function App() {
  const location = useLocation();
  const navigate = useNavigate();
  const path = location.pathname.replace(/\/$/, "") || "/";
  const airActive = isHomePath(path);
  // Leaving the temporary layout clears data-device. Preserve a TV marker
  // supplied by the host before AirView mounted.
  const [hostTv] = React.useState(isTvDevice);
  const dedicatedTv = tvBrowser.test(navigator.userAgent);
  const tvDevice = React.useSyncExternalStore(subscribeToDevice, isTvDevice);
  const query = new URLSearchParams(location.search);
  const guideTabSelected = query.get("tab") === "mcp";
  const preferences = usePreferences(nativeHomeLanguage(path) || query.get("lang"), airActive ? query.get("skin") : null);
  // Keep explicit receiver links in sync without adding history entries.
  function replaceReceiverQuery(key: "skin" | "channel", value: string) {
    if (!airActive || query.get(key) === value) return;
    const next = new URLSearchParams(location.search);
    next.set(key, value);
    navigate({ search: next.toString(), hash: location.hash }, { replace: true, state: { receiverFrom: location.key } });
  }
  const prefs = {
    ...preferences,
    setSkin(skin: typeof preferences.skin) {
      preferences.setSkin(skin);
      if (skin === "classic" || query.has("skin")) replaceReceiverQuery("skin", skin);
    },
    setChannel(channel: typeof preferences.channel) {
      preferences.setChannel(channel);
      if (query.has("channel")) replaceReceiverQuery("channel", channel);
    },
    setLang(lang: Lang) {
      preferences.setLang(lang);
      if (airActive) {
        navigate(homeLanguageTarget(lang, location.search, location.hash), { replace: true });
        return;
      }
      // A manual language switch must survive reloading an explicit locale URL.
      const next = new URLSearchParams(location.search);
      next.set("lang", lang);
      // A just-selected exhibit can update history before the router renders.
      navigate({ search: next.toString(), hash: window.location.hash }, { replace: true });
    },
  };
  // The legacy setup URL uses the presence of ?tv; its value is optional.
  const tvRequested = query.has("tv") || query.get("layout") === "tv";
  const tvLayout = airActive && (dedicatedTv || tvRequested);
  const studioAvailable = prefs.channel !== "kids" && !hostTv && !dedicatedTv && !tvDevice && !tvRequested;
  const copy = I18N[prefs.lang];
  const secondaryLang: "ru" | "en" = prefs.lang === "ru" ? "ru" : "en";
  const viewPrefs = { ...prefs, lang: secondaryLang };

  useEffect(() => {
    // Native static documents ship the same metadata before the app starts.
    document.querySelectorAll('[data-home-seo]').forEach(link => link.remove());
    if ((!airActive && !publicDiscoveryPages.has(path)) || (path === "/about" && guideTabSelected)) return;

    const base = new URL(airActive ? "/" : path, "https://patefona.com").href;
    // Bare paths honor saved preferences. Both language-specific links must
    // select their advertised language even when the other one is saved.
    const urls: Record<string, string> = airActive ? HOME_ALTERNATES : { ru: base + "?lang=ru", en: base + "?lang=en", "x-default": base };
    const canonical = document.createElement("link");
    canonical.rel = "canonical";
    canonical.href = urls[airActive ? prefs.lang : secondaryLang];
    const alternates = Object.entries(urls).map(([lang, href]) => {
      const link = document.createElement("link");
      link.rel = "alternate";
      link.hreflang = lang;
      link.href = href;
      return link;
    });
    document.head.append(canonical, ...alternates);
    return () => {
      canonical.remove();
      alternates.forEach(link => link.remove());
    };
  }, [path, airActive, guideTabSelected, prefs.lang, secondaryLang]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      document.documentElement.dataset.theme = prefs.theme === "system" ? (media.matches ? "dark" : "light") : prefs.theme;
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [prefs.theme]);

  useEffect(() => {
    document.documentElement.dataset.variant = prefs.variant;
    document.documentElement.dataset.skin = prefs.skin;
    document.documentElement.dataset.channel = prefs.channel;
    document.documentElement.lang = prefs.lang;
    document.title = copy.docTitle;
    document.querySelector('meta[name="description"]')?.setAttribute("content", copy.docDesc);
    if (airActive) {
      const locale = HOME_LOCALES[prefs.lang];
      for (const property of ["og:title", "twitter:title"]) document.querySelector(`meta[property="${property}"],meta[name="${property}"]`)?.setAttribute("content", copy.docTitle);
      for (const property of ["og:description", "twitter:description"]) document.querySelector(`meta[property="${property}"],meta[name="${property}"]`)?.setAttribute("content", copy.docDesc);
      document.querySelector('meta[property="og:url"]')?.setAttribute("content", HOME_ALTERNATES[prefs.lang]);
      document.querySelector('meta[property="og:locale"]')?.setAttribute("content", locale.ogLocale);
      document.querySelector('meta[property="og:image:alt"]')?.setAttribute("content", locale.iconAlt);
    }
    // Consent-gated and never on Kids; leaving Kids with consent on loads it, entering Kids blocks every send.
    maybeLoadUmami();
  }, [prefs.variant, prefs.skin, prefs.channel, prefs.lang, copy, airActive]);

  useEffect(() => {
    // Preserve published links from the hash-router without consuming in-page anchors.
    const hash = location.hash.slice(1);
    const route = hash.split(/[/?]/, 1)[0];
    if (route === "mcp") {
      const separator = hash.indexOf("?");
      const search = new URLSearchParams(separator === -1 ? location.search : hash.slice(separator + 1));
      search.set("tab", "mcp");
      navigate(`/about?${search}`, { replace: true });
    } else if (["air", "shelf", "find", "about", "studio", "showcase", "hanukkah", "credits", "privacy", "terms", "pricing", "streams"].includes(route)) {
      navigate(`/${hash}${hash.includes("?") ? "" : location.search}`, { replace: true });
    } else if (["radio", "kids", "tv1948", "tv"].includes(route)) {
      const query = new URLSearchParams(location.search);
      if (!["radio", "kids", "tv1948", "tv"].includes(query.get("channel") || "")) query.set("channel", route);
      if (route === "tv" && hash.includes("/")) {
        query.set("video", hash.split("/")[1].split("?")[0]);
        const fragmentTime = new URLSearchParams(hash.split("?")[1]).get("t");
        if (fragmentTime && /^\d+(?:\.\d+)?$/.test(fragmentTime)) query.set("t", fragmentTime);
      } else if (route === "tv") query.set("layout", "tv");
      navigate(`/air?${query}`, { replace: true });
    }
  }, [location.hash, location.search, navigate]);

  return (
    <>
      <a className="skip" href="#main">{copy.skip}</a>
      {!tvLayout && (tvDevice
        ? <div className="tv-language"><HomeLanguages prefs={prefs} /></div>
        : <TopBar prefs={prefs} studioAvailable={studioAvailable} />)}
      {airActive && <div className="home-languages"><p>{HOME_LOCALES[prefs.lang].boundary}</p></div>}
      <main id="main" className="pf-main" tabIndex={-1}>
        <AirView prefs={prefs} active={airActive} tvLayout={tvLayout} dedicatedTv={dedicatedTv} />
        {!airActive && prefs.lang !== "ru" && prefs.lang !== "en" && <p className="home-language-boundary">{HOME_LOCALES[prefs.lang].boundary}</p>}
        <div className="pf-route-content" lang={secondaryLang}>
        <ViewErrorBoundary lang={prefs.lang} resetKey={location.pathname}>
        <Suspense fallback={<div className="page skeleton" role="status" aria-busy="true">{UI_STATES[prefs.lang].loading}</div>}>
        <Routes>
          <Route path="/" element={<Navigate to={`/air${location.search}${location.hash}`} replace />} />
          <Route path="/air" element={null} />
          <Route path="/zh-hans" element={null} />
          <Route path="/hi" element={null} />
          <Route path="/shelf" element={<ShelfView prefs={viewPrefs} />} />
          <Route path="/shelf/:id" element={<ShelfView prefs={viewPrefs} />} />
          <Route path="/find" element={<FindView prefs={viewPrefs} />} />
          <Route path="/about" element={<AboutView prefs={viewPrefs} initialTab={query.get("tab") === "mcp" ? "mcp" : "about"} />} />
          {["credits", "privacy", "terms", "pricing", "streams"].map((tab) => (
            <Route key={tab} path={`/${tab}`} element={<AboutView key={tab} prefs={viewPrefs} initialTab={tab} />} />
          ))}
          <Route path="/studio" element={studioAvailable ? <StudioView prefs={viewPrefs} /> : <Navigate to={tvRequested ? `/air${location.search}` : "/air"} replace />} />
          <Route path="/showcase" element={prefs.channel === "kids" ? <Navigate to="/air" replace /> : <ShowcaseView prefs={viewPrefs} />} />
          <Route path="/hanukkah" element={<HanukkahView prefs={viewPrefs} />} />
          <Route path="*" element={<Navigate to="/air" replace />} />
        </Routes>
        </Suspense>
        </ViewErrorBoundary>
        </div>
      </main>
      <SiteFooter prefs={prefs} studioAvailable={studioAvailable} />
    </>
  );
}
