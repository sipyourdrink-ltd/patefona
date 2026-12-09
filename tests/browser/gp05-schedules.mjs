import assert from "node:assert/strict";
import { fixture } from "./gp05-fixture.mjs";
const f=await fixture("candidate-a");
function radioOnly(s) {
  assert.equal(s.channel,"radio");
  assert.equal(s.nextHidden,true);assert.equal(s.next.trim(),"");
  for(const text of [s.heading,s.eyebrow,s.dial,s.screenCard||"",s.railProgram||"",s.railNext||""])
    assert.doesNotMatch(text,/Jazz on Bones|NEP Gramophone/);
}
try {
  const page=await f.page("channel-isolation","air","&channel=tv");
  await page.waitForFunction(()=>document.querySelector("#next")?.textContent.includes("Coming up"));
  const tv=await f.snapshot(page,"tv-current-and-next");
  assert.equal(tv.heading,"Jazz on Bones");assert.equal(tv.nextHidden,false);
  await page.locator('#channel [data-v="radio"]').click();
  await page.waitForFunction(()=>document.querySelector("#h-onair")?.textContent==="Songs Under Surveillance");
  const radio=await f.snapshot(page,"radio-after-tv");
  radioOnly(radio);assert.equal(radio.heading,"Songs Under Surveillance");
  assert.match(radio.dial,/Songs Under Surveillance/);
  assert.match(radio.screenCard,/Songs Under Surveillance/);
  await page.locator('#channel [data-v="tv1948"]').click();
  const hls=await f.snapshot(page,"tv1948-has-own-source");
  assert.equal(hls.heading,"EMPTY-V: 1948");assert.equal(hls.nextHidden,true);
  assert.doesNotMatch(hls.dial,/Jazz on Bones|NEP Gramophone/);
  await page.locator('#channel [data-v="kids"]').click();
  const kids=await f.snapshot(page,"kids-has-own-dayparts");
  assert.doesNotMatch(kids.next,/Jazz on Bones|NEP Gramophone/);
  await page.locator('#channel [data-v="tv"]').click();
  await page.waitForFunction(()=>document.querySelector("#next")?.textContent.includes("Coming up"));
  const restored=await f.snapshot(page,"tv-restored");
  assert.equal(restored.heading,"Jazz on Bones");assert.equal(restored.nextHidden,false);
  await page.locator('#channel [data-v="radio"]').click();
  await f.snapshot(page,"radio-restored").then(radioOnly);
  if (!await page.evaluate(() => window.__gp05.audio.some(a => !a.paused && a.currentTime > 0)))
    await page.locator("#tuneBtn").click();
  await page.waitForFunction(() => window.__gp05.audio.some(a => !a.paused && a.currentTime > 0));
  f.control.radioProgram = "road";
  await page.waitForFunction(() => document.querySelector("#h-onair")?.textContent === "End of the Line", null, { timeout: 20000 });
  const changed = await f.snapshot(page, "radio-programme-updated-without-reload");
  radioOnly(changed); assert.match(changed.dial, /End of the Line/);
  assert.doesNotMatch(changed.dial, /Songs Under Surveillance/);
  f.result.checks.push({check:"Radio metadata poll updates its dial without reload or channel switch",status:"PASS"});
  f.control.radioProgram = "watched";
  f.result.checks.push({check:"TV -> Radio -> TV1948 -> Kids -> TV -> Radio: no inherited programme grid",status:"PASS"});

  const rail=await f.page("radio-tv-layout","tv","&channel=radio");
  await rail.waitForFunction(()=>document.querySelector(".tv-rail__program")?.textContent==="Songs Under Surveillance");
  const rs=await f.snapshot(rail,"radio-rail-authoritative");
  radioOnly(rs);assert.equal(rs.railProgram,"Songs Under Surveillance");assert.equal(rs.railNext,"");
  f.result.checks.push({check:"TV layout uses Radio nowplaying and has no TV future blocks",status:"PASS"});

  for(const [label,status,program] of [["missing-program",200,null],["unavailable-nowplaying",503,null]]) {
    f.control.radioStatus=status;f.control.radioProgram=program;
    const missing=await f.page(label,"radio");
    await missing.waitForFunction(()=>document.querySelector("#h-onair")?.textContent==="Radio");
    const ms=await f.snapshot(missing,label);
    radioOnly(ms);assert.equal(ms.heading,"Radio");
    f.result.checks.push({check:label+" never falls back to TV schedule",status:"PASS"});
  }
  assert.deepEqual(f.result.errors,[]);
  f.result.status="PASS";
} catch(error){f.result.status="FAIL";f.result.failure=error.stack;process.exitCode=1;console.error(error.stack);}
finally {await f.close();console.log(JSON.stringify({status:f.result.status,checks:f.result.checks,errors:f.result.errors}));}
