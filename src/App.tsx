import React from "react";
import { Routes, Route, Navigate } from "react-router-dom";
import { TopBar } from "./components/TopBar";
import { AirView } from "./views/AirView";
import { ShelfView } from "./views/ShelfView";
import { FindView } from "./views/FindView";
import { AboutView } from "./views/AboutView";
import { StudioView } from "./views/StudioView";
import { ShowcaseView } from "./views/ShowcaseView";
import { HanukkahView } from "./views/HanukkahView";
import { SiteFooter } from "./components/SiteFooter";
import { usePreferences } from "./lib/usePreferences";
import { useEffect } from "react";

export function App() {
  const prefs = usePreferences();

  useEffect(() => {
    document.documentElement.dataset.theme = prefs.theme;
    document.documentElement.dataset.variant = prefs.variant;
    document.documentElement.dataset.skin = prefs.skin;
    document.documentElement.lang = prefs.lang;
  }, [prefs.theme, prefs.variant, prefs.skin, prefs.lang]);

  return (
    <>
      <TopBar prefs={prefs} />
      <main id="main" className="pf-main">
        <Routes>
          <Route path="/" element={<Navigate to="/air" replace />} />
          <Route path="/air" element={<AirView prefs={prefs} />} />
          <Route path="/shelf" element={<ShelfView prefs={prefs} />} />
          <Route path="/shelf/:id" element={<ShelfView prefs={prefs} />} />
          <Route path="/find" element={<FindView prefs={prefs} />} />
          <Route path="/about" element={<AboutView prefs={prefs} />} />
          <Route path="/credits" element={<AboutView prefs={prefs} initialTab="credits" />} />
          <Route path="/studio" element={<StudioView prefs={prefs} />} />
          <Route path="/showcase" element={<ShowcaseView prefs={prefs} />} />
          <Route path="/hanukkah" element={<HanukkahView prefs={prefs} />} />
          <Route path="*" element={<AirView prefs={prefs} />} />
        </Routes>
      </main>
      <SiteFooter prefs={prefs} />
    </>
  );
}
