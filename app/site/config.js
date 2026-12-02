// Site configuration. The AI mixer runs server-side (mixer/server.py behind the edge at /api/mix); the
// LLM and Resend keys live only on the server and never reach the browser or this tree.
// Set mixerApi to null to ship the site with the local search only.
const local = ["localhost", "127.0.0.1", ""].includes(location.hostname);
export default {
  mixerApi: local ? "http://127.0.0.1:8787/api/mix" : "/api/mix",
  subscribeApi: "/api/mix/subscribe",
  sourceRepo: "https://github.com/sipyourdrink-ltd/patefona",
  version: "1.0.0",
  // Canonical v1 legal package synced from sipyourdrink-ltd/legal@13da0a057f77898eded9b37979405daff68fa3dc.
  legalPublished: true,
  // 24/7 KVN-49 kinescope stream (https://tv.patefona.com/tv/* has CORS: * enabled on VPS2).
  tvHls: {
    m3u8: "https://tv.patefona.com/tv/live.m3u8",
    audioM3u8: "https://tv.patefona.com/tv/audio.m3u8",
    nowUrl: "https://tv.patefona.com/tv/now.json",
  },
  // Used only when data/radio.json is absent. Root-relative URLs are same-origin in production (needed for the meters).
  radio: { clean: "/radio.mp3", warm: "/radio-warm.mp3", status: "/status-json.xsl", nowUrl: "/nowplaying.json" },
  // Channel III · Детская шкатулка / Kids Music Box (0+, -18 LUFS gentle bus, COPPA/GDPR-K zero telemetry).
  radioKids: { clean: "/radio-kids.mp3", warm: "/radio-kids-warm.mp3", status: "/status-json.xsl", nowUrl: "/nowplaying-kids.json", m3u: "https://patefona.com/patefona-kids.m3u" },
  // Era effects over the YouTube picture: off by default (YouTube RMF & Developer Policies III.I.6–7).
  fxOverVideo: false,
};
