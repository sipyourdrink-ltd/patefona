import React, { lazy, Suspense, useEffect } from "react";
import { Routes, Route, Navigate, useLocation, useNavigate } from "react-router-dom";
import { TopBar } from "./components/TopBar";
import { AirView } from "./views/AirView";
import { HanukkahProvider, HanukkahDecor } from "./components/HanukkahDecor";
import { SiteFooter } from "./components/SiteFooter";
import { usePreferences } from "./lib/usePreferences";
import { I18N } from "./lib/i18n-full";
import { UI_STATES } from "./lib/i18n";

const ShelfView = lazy(() => import("./views/ShelfView").then((module) => ({ default: module.ShelfView })));
const FindView = lazy(() => import("./views/FindView").then((module) => ({ default: module.FindView })));
const AboutView = lazy(() => import("./views/AboutView").then((module) => ({ default: module.AboutView })));
const StudioView = lazy(() => import("./views/StudioView").then((module) => ({ default: module.StudioView })));
const ShowcaseView = lazy(() => import("./views/ShowcaseView").then((module) => ({ default: module.ShowcaseView })));
const HanukkahView = lazy(() => import("./views/HanukkahView").then((module) => ({ default: module.HanukkahView })));

export function App() {
  const prefs = usePreferences();
  const location = useLocation();
  const navigate = useNavigate();
  const airActive = location.pathname === "/air" || location.pathname === "/";
  const copy = I18N[prefs.lang];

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
  }, [prefs.variant, prefs.skin, prefs.channel, prefs.lang, copy]);

  useEffect(() => {
    // Preserve published links from the hash-router without consuming in-page anchors.
    const hash = location.hash.slice(1);
    const route = hash.split(/[/?]/, 1)[0];
    if (["air", "shelf", "find", "about", "studio", "showcase", "hanukkah", "credits", "privacy", "terms", "pricing", "streams", "mcp"].includes(route)) {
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
    <HanukkahProvider active={airActive && new URLSearchParams(location.search).get("layout") !== "tv"} search={location.search} lang={prefs.lang}>
      <a className="skip" href="#main">{copy.skip}</a>
      <TopBar prefs={prefs} />
      <HanukkahDecor part="header" />
      <main id="main" className="pf-main" tabIndex={-1}>
        <div hidden={!airActive} style={airActive ? undefined : { display: "none" }}>
          <AirView prefs={prefs} active={airActive} />
        </div>
        <Suspense fallback={<div className="page skeleton" role="status" aria-busy="true">{UI_STATES[prefs.lang].loading}</div>}>
        <Routes>
          <Route path="/" element={<Navigate to={`/air${location.search}${location.hash}`} replace />} />
          <Route path="/air" element={null} />
          <Route path="/shelf" element={<ShelfView prefs={prefs} />} />
          <Route path="/shelf/:id" element={<ShelfView prefs={prefs} />} />
          <Route path="/find" element={<FindView prefs={prefs} />} />
          {["about", "credits", "privacy", "terms", "pricing", "streams", "mcp"].map((tab) => (
            <Route key={tab} path={`/${tab}`} element={<AboutView key={tab} prefs={prefs} initialTab={tab} />} />
          ))}
          <Route path="/studio" element={prefs.channel === "kids" || document.documentElement.dataset.device === "tv" ? <Navigate to="/air" replace /> : <StudioView prefs={prefs} />} />
          <Route path="/showcase" element={prefs.channel === "kids" ? <Navigate to="/air" replace /> : <ShowcaseView prefs={prefs} />} />
          <Route path="/hanukkah" element={<HanukkahView prefs={prefs} />} />
          <Route path="*" element={<Navigate to="/air" replace />} />
        </Routes>
        </Suspense>
      </main>
      <SiteFooter prefs={prefs} />
    </HanukkahProvider>
  );
}
