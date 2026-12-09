import React, { useEffect, useState } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import type { Prefs } from "../lib/usePreferences";
import { t } from "../lib/i18n";

export function AboutView({ prefs, initialTab = "about" }: { prefs: Prefs; initialTab?: string }) {
  const s = t(prefs.lang);

  return (
    <div className="page">
      <Tabs.Root defaultValue={initialTab}>
        <Tabs.List className="seg" aria-label="About sections">
          <Tabs.Trigger value="about" className="seg__trigger">About</Tabs.Trigger>
          <Tabs.Trigger value="credits" className="seg__trigger">Credits</Tabs.Trigger>
          <Tabs.Trigger value="privacy" className="seg__trigger">Privacy</Tabs.Trigger>
          <Tabs.Trigger value="terms" className="seg__trigger">Terms</Tabs.Trigger>
          <Tabs.Trigger value="pricing" className="seg__trigger">Pricing</Tabs.Trigger>
        </Tabs.List>

        <Tabs.Content value="about" className="prose">
          <h1 className="prose__h1">Patefona — literary broadcasting</h1>
          <p className="prose__lead">
            A 24-hour non-commercial radio station of public-domain 78 rpm records mixed with music tied to scenes in novels.
          </p>
          <div className="prose__sec">
            <h2 className="prose__h2">What you hear</h2>
            <p className="prose__p">
              720 book scenes across 31 curated shelves, late-1940s KVN-49 television, and a Kids 0+ channel.
              Zero ads, zero DRM, zero API keys.
            </p>
          </div>
          <div className="prose__stats">
            <div className="stat-cell"><b>720</b><span>Book scenes</span></div>
            <div className="stat-cell"><b>31</b><span>Shelves</span></div>
            <div className="stat-cell"><b>24/7</b><span>Broadcast</span></div>
            <div className="stat-cell"><b>3</b><span>Channels</span></div>
          </div>
        </Tabs.Content>

        <Tabs.Content value="credits" className="prose">
          <h1 className="prose__h1">{s.credits}</h1>
          <CreditsList />
        </Tabs.Content>

        <Tabs.Content value="privacy" className="prose">
          <h1 className="prose__h1">Privacy</h1>
          <p className="prose__p">No tracking by default. Analytics only after explicit opt-in.</p>
        </Tabs.Content>

        <Tabs.Content value="terms" className="prose">
          <h1 className="prose__h1">Terms</h1>
          <p className="prose__p">Non-commercial literary broadcasting. Public-domain and openly licensed recordings.</p>
        </Tabs.Content>

        <Tabs.Content value="pricing" className="prose">
          <h1 className="prose__h1">Pricing</h1>
          <p className="prose__p">Free for listeners. Café/venue licences available.</p>
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}

function CreditsList() {
  const [credits, setCredits] = useState<any[]>([]);

  useEffect(() => {
    fetch("/data/radio-credits.json")
      .then((r) => r.json())
      .then((data) => setCredits(data.credits || data.entries || []))
      .catch(() => {});
  }, []);

  return (
    <div className="credits">
      {credits.map((c, i) => (
        <div key={i} className="credit">
          <div>
            <div className="credit__what">{c.title || c.name}</div>
            <div className="credit__where">{c.artist || c.composer}</div>
          </div>
          <dl className="facts">
            {c.licence && <div><dt>Licence</dt><dd>{c.licence}</dd></div>}
            {c.source && <div><dt>Source</dt><dd>{c.source}</dd></div>}
          </dl>
        </div>
      ))}
    </div>
  );
}
