import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fixture } from "./gp05-fixture.mjs";

const f = await fixture("candidate-b");
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const media = (s, tag) => s.media.find(m => m.tag === tag);
async function volume(page, value) {
  await page.locator("#volume").focus();
  await page.keyboard.press("Home");
  for (let i = 0; i < value / 20; i++) await page.keyboard.press("PageUp");
}
try {
  const radio = await f.page("radio", "radio");
  const tv = await f.page("tv1948", "tv1948");
  await radio.locator("#tuneBtn").click();
  await tv.locator("#tuneBtn").click();
  await radio.waitForFunction(() => window.__gp05.audio.some(a => !a.paused && a.currentTime > 1));
  await tv.waitForFunction(() => { const v = document.querySelector("video.hls-video"); return v && !v.paused && v.currentTime > 1; });
  let prevRadio, prevTv;
  for (const [label, rLevel, tLevel] of [
    ["both-on", 80, 80], ["only-radio-muted", 0, 80], ["only-tv-muted", 80, 0],
    ["both-muted", 0, 0], ["both-restored", 80, 80],
  ]) {
    await volume(radio, rLevel); await volume(tv, tLevel); await wait(400);
    const r = await f.snapshot(radio, label + "-radio");
    const t = await f.snapshot(tv, label + "-tv");
    const ra = media(r,"AUDIO"), tvv = media(t,"VIDEO");
    assert.equal(ra.muted, rLevel === 0); assert.equal(tvv.muted, tLevel === 0);
    assert.equal(r.volume, rLevel); assert.equal(t.volume, tLevel);
    assert.equal(ra.paused, false); assert.equal(tvv.paused, false);
    assert.ok(r.rms.length && t.rms.length, "measure actual Web Audio outputs");
    assert.ok(rLevel ? r.rms.at(-1) > 0.001 : r.rms.at(-1) < 0.00001, "Radio output matches mute");
    assert.ok(tLevel ? t.rms.at(-1) > 0.001 : t.rms.at(-1) < 0.00001, "TV output matches mute");
    if (prevRadio) { assert.equal(ra.id,prevRadio.id); assert.equal(ra.src,prevRadio.src); assert.ok(ra.time > prevRadio.time); }
    if (prevTv) { assert.equal(tvv.id,prevTv.id); assert.equal(tvv.src,prevTv.src); assert.ok(tvv.time > prevTv.time); }
    prevRadio=ra;prevTv=tvv;
    f.result.checks.push({ check: label, status:"PASS", radio_rms:r.rms.at(-1), tv_rms:t.rms.at(-1) });
  }

  const before = await f.snapshot(tv, "before-fullscreen");
  await tv.locator("#hlsFullscreen").click();
  await tv.waitForFunction(() => document.fullscreenElement === document.querySelector("video.hls-video")?.parentElement);
  const full = await f.snapshot(tv, "native-fullscreen");
  const fv = media(full,"VIDEO");
  assert.equal(full.fullscreen,"DIV"); assert.equal(fv.fit,"contain"); assert.equal(fv.controls,false);
  assert.ok(Math.abs(fv.rect.width-full.viewport.width)<2);
  assert.ok(Math.abs(fv.rect.height-full.viewport.height)<2);
  assert.equal(fv.videoWidth,640);assert.equal(fv.videoHeight,480);
  await wait(1200);
  // Send an actual XTEST/OS Escape: CDP keyboard injection does not dismiss browser fullscreen.
  await tv.bringToFront();
  execFileSync("xdotool", ["key", "--clearmodifiers", "Escape"], { timeout: 5000 });
  await tv.waitForFunction(() => !document.fullscreenElement, null, { timeout: 5000 });
  await wait(600);
  const after = await f.snapshot(tv, "after-native-escape");
  const av = media(after,"VIDEO"), bv = media(before,"VIDEO");
  assert.equal(av.id,bv.id);assert.equal(av.src,bv.src);assert.ok(av.time>bv.time);
  assert.equal(av.paused,false);assert.equal(after.channel,"tv1948");assert.equal(after.hash,before.hash);
  assert.equal(av.controls,false);
  assert.ok(after.events.slice(before.events.length).some(e=>e.type==="fullscreenchange"&&e.element==="DIV"));
  assert.ok(after.events.slice(before.events.length).some(e=>e.type==="fullscreenchange"&&e.element===null));
  assert.equal(after.events.slice(before.events.length).filter(e=>["loadstart","emptied","seeking","pause"].includes(e.type)).length,0);
  f.result.checks.push({check:"native fullscreen / OS Escape preserves HLS element, source, position and channel",status:"PASS",before:bv.time,after:av.time});

  await tv.locator("#hlsFullscreen").click();
  await tv.waitForFunction(() => !!document.fullscreenElement);
  await tv.evaluate(() => document.exitFullscreen());
  await tv.waitForFunction(() => !document.fullscreenElement);
  const second = await f.snapshot(tv,"after-standard-exit-api");
  assert.equal(media(second,"VIDEO").id,bv.id);assert.equal(media(second,"VIDEO").src,bv.src);
  assert.equal(media(second,"VIDEO").paused,false);
  f.result.checks.push({check:"second native fullscreen cycle via standard exit API",status:"PASS"});

  const theatre = await f.page("tv-layout","tv","&channel=tv1948");
  await theatre.waitForFunction(() => {const v=document.querySelector("video.hls-video");return v&&!v.paused&&v.currentTime>1;});
  const tb=await f.snapshot(theatre,"tv-layout-before-exit");
  await theatre.locator('[data-tv="exit"]').click();
  await theatre.waitForFunction(() => !document.documentElement.dataset.device);
  await wait(700);
  const ta=await f.snapshot(theatre,"tv-layout-after-exit");
  assert.equal(ta.channel,"tv1948");assert.equal(media(ta,"VIDEO").id,media(tb,"VIDEO").id);
  assert.equal(media(ta,"VIDEO").src,media(tb,"VIDEO").src);
  assert.ok(media(ta,"VIDEO").time>media(tb,"VIDEO").time);assert.equal(media(ta,"VIDEO").paused,false);
  assert.equal(ta.events.slice(tb.events.length).filter(e=>["loadstart","emptied","seeking","pause"].includes(e.type)).length,0);
  f.result.checks.push({check:"existing TV layout exit also preserves HLS playback",status:"PASS"});

  await volume(radio,60);
  await radio.locator('#channel [data-v="tv1948"]').click();
  await radio.waitForFunction(()=>document.querySelector("#set").dataset.channel==="tv1948");
  await volume(radio,40);
  await radio.locator('#channel [data-v="radio"]').click();
  assert.equal(await radio.locator("#volume").getAttribute("aria-valuenow"),"60");
  await radio.locator('#channel [data-v="tv1948"]').click();
  assert.equal(await radio.locator("#volume").getAttribute("aria-valuenow"),"40");
  await volume(radio,0);
  await radio.locator('#channel [data-v="radio"]').click();
  assert.equal(await radio.locator("#volume").getAttribute("aria-valuenow"),"60");
  await radio.locator('#channel [data-v="tv1948"]').click();
  assert.equal(await radio.locator("#volume").getAttribute("aria-valuenow"),"0");
  await f.snapshot(radio,"per-channel-mute-restored-after-switch");
  f.result.checks.push({check:"same-tab channel switches retain Radio 60 / TV 40, then TV 0",status:"PASS"});
  assert.deepEqual(f.result.errors,[]);
  f.result.status="PASS";
} catch (error) {
  f.result.status="FAIL";f.result.failure=error.stack;process.exitCode=1;console.error(error.stack);
} finally { await f.close();console.log(JSON.stringify({status:f.result.status,checks:f.result.checks,errors:f.result.errors})); }
