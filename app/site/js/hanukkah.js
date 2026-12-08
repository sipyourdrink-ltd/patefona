(() => {
  'use strict';

  const COPY = window.HANUKKAH_COPY;
  const exhibit = '/hanukkah/index.html';
  const preference = 'pf:hn:hidden';
  const preview = new URLSearchParams(location.search);
  const previewing = preview.get('hn') === 'preview';
  const russian = () => document.documentElement.lang === 'ru';
  const label = (en, ru) => russian() ? ru : en;
  const lightOrder = [8, 7, 6, 5, 0, 4, 3, 2, 1];
  // Jerusalem lighting times, UTC+02:00 in December. The display stays up
  // through the final evening, then removes itself.
  const lightingTimes = [
    '04T15:54', '05T17:14', '06T16:54', '07T16:54',
    '08T16:54', '09T16:54', '10T16:54', '11T15:55',
  ].map((time) => Date.parse(`2026-12-${time}:00+02:00`));
  const endsAt = Date.parse('2026-12-12T17:16:00+02:00');
  let hidden = false;
  try { hidden = localStorage.getItem(preference) === '1'; } catch { /* Storage can be disabled. */ }

  function night(now = Date.now()) {
    if (previewing) {
      return Math.max(0, Math.min(8, Math.trunc(Number(preview.get('hn-lights') || 8)) || 0));
    }
    return now >= endsAt ? 0 : lightingTimes.filter((start) => start <= now).length;
  }

  function tubes(n) {
    return `<div class="hn-tubes" role="img" aria-label="${label(...COPY.labels.lights).replace('{n}', n)}">${lightOrder.map((i) =>
      `<span class="hn-tube ${i === 0 ? 'hn-shamash' : ''} ${n > 0 && i <= n ? 'hn-lit' : ''}"><i><b></b></i><small>${i === 0 ? 'S' : '0' + i}</small></span>`).join('')}</div>`;
  }

  function insert(anchor, id, html, options = {}) {
    const target = document.querySelector(anchor);
    if (!target) return null;
    const element = document.createElement(options.link ? 'a' : 'div');
    element.id = element.className = id;
    element.classList.add('hn-decor');
    if (options.link) element.href = exhibit + (russian() ? '?lang=ru' : '');
    element.innerHTML = html;
    target.insertAdjacentElement(options.position || 'afterend', element);
    return element;
  }

  let lastRender;
  function render() {
    const n = night();
    const key = [n, hidden, russian()].join();
    if (key === lastRender) return;
    lastRender = key;
    document.querySelectorAll('.hn-decor').forEach((element) => element.remove());
    if (!previewing && n === 0) return;

    const toggle = insert('#top', 'hn-toggle',
      `<button type="button">${hidden ? label(...COPY.labels.show) : label(...COPY.labels.hide)}</button>`);
    toggle?.querySelector('button').addEventListener('click', () => {
      hidden = !hidden;
      try { localStorage.setItem(preference, hidden ? '1' : '0'); } catch { /* Still works for this page. */ }
      render();
      document.querySelector('#hn-toggle button')?.focus({ preventScroll: true });
    });
    if (hidden) return;

    const bulbs = Array.from({ length: 8 }, (_, i) =>
      `<path d="M${i * 100} 1q50 25 100 0"/><ellipse cx="${i * 100 + 50}" cy="18" rx="3" ry="5"/>`).join('');
    const garland = insert('#top', 'hn-garland', `<svg viewBox="0 0 800 30" aria-hidden="true">${bulbs}</svg>`, { link: true });
    garland?.setAttribute('aria-label', label(...COPY.labels.openGallery));
    insert('#stage', 'hn-bank',
      `<span class="hn-bank-label">${label(...COPY.labels.miracleCircuit)} · 0${n}/08</span>${tubes(n)}<span class="hn-keepsakes" aria-hidden="true"><i class="hn-doughnut"></i><i class="hn-jug"></i></span>`, { link: true });
    insert('.set__meters', 'hn-oil',
      `<span>${label(...COPY.labels.oilReserve)}</span><i aria-hidden="true"></i><small>${label(...COPY.labels.stillFull)}</small>`,
      { position: 'beforeend' });
    insert('#onair', 'hn-stamp',
      label(...COPY.labels.miracleStamp), { link: true, position: 'beforeend' });

    const memo = insert('#why', 'hn-memo',
      `<small>${label(...COPY.labels.memorandum)}</small>
      <p>${label(...COPY.labels.oilNotice)}</p>
      <button type="button" class="hn-spin" aria-label="${label(...COPY.labels.spin)}">פ</button>
      <span aria-live="polite"></span>
      <p><a href="${exhibit}${russian() ? '?lang=ru' : ''}">${label(...COPY.labels.openGalleryLink)}</a></p>`);
    const spin = memo?.querySelector('button');
    spin?.addEventListener('click', () => {
      const face = Math.floor(Math.random() * 4);
      const messages = russian() ? COPY.spinMessages[1] : COPY.spinMessages[0];
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
        spin.animate([{ transform: 'rotateY(0)' }, { transform: 'translateY(-8px) rotateY(360deg)' },
          { transform: 'rotateY(720deg)' }], { duration: 460, easing: 'ease-out' });
      }
      spin.textContent = ['נ', 'ג', 'ה', 'פ'][face];
      memo.querySelector('[aria-live]').textContent = messages[face];
    });
    insert('#siteFooter', 'hn-footer', label(...COPY.labels.poweredBy),
      { link: true, position: 'beforeend' });
  }

  const scenes = COPY.scenes;

  function startExhibit(demo) {
    const copy = COPY.copy;
    const tuner = demo.querySelector('#exhibit-tuner');
    const panel = demo.querySelector('#exhibit-scene');
    const slider = demo.querySelector('#night');
    const result = demo.querySelector('#exhibit-result');
    const action = demo.querySelector('#exhibit-action');
    const language = demo.querySelector('#exhibit-language');
    const knob = demo.querySelector('#exhibit-signal');
    let active = 0;
    let step = 0;
    let audio;
    let oscillators = [];
    document.documentElement.lang = preview.get('lang') === 'ru' ? 'ru' : 'en';

    function stopSound() {
      for (const oscillator of oscillators) oscillator.stop();
      oscillators = [];
    }

    async function playSound(scene) {
      if (!scene.notes || !window.AudioContext) return;
      try {
        audio ??= new AudioContext();
        if (audio.state === 'suspended') await audio.resume();
        if (scene !== scenes[active]) return;
        stopSound();
        for (const [i, frequency] of scene.notes.entries()) {
          const organ = scene.id === 'organ';
          const start = audio.currentTime + (organ ? 0 : i * 0.15);
          const end = start + (organ ? 0.75 : 0.26);
          const tone = audio.createOscillator();
          const volume = audio.createGain();
          tone.type = scene.wave;
          tone.frequency.value = frequency;
          volume.gain.setValueAtTime(0.001, start);
          volume.gain.exponentialRampToValueAtTime(organ ? 0.033 : 0.085, start + 0.025);
          volume.gain.exponentialRampToValueAtTime(0.001, end);
          tone.connect(volume).connect(audio.destination);
          tone.start(start);
          tone.stop(end);
          oscillators.push(tone);
        }
      } catch { /* The visual response also works with sound unavailable. */ }
    }

    const tabs = scenes.map((scene, i) => {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.id = `exhibit-tab-${scene.id}`;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-controls', panel.id);
      tab.textContent = String(i + 1).padStart(2, '0');
      tab.addEventListener('click', () => select(i));
      tuner.append(tab);
      return tab;
    });

    function drawLamps() {
      demo.querySelector('#bank').innerHTML = tubes(Number(slider.value));
      demo.querySelector('#number').value = `${slider.value} / 8`;
    }

    function drawScene() {
      const scene = scenes[active];
      const [title, story, command] = scene[document.documentElement.lang];
      panel.dataset.scene = scene.id;
      panel.dataset.step = String(step);
      panel.setAttribute('aria-labelledby', tabs[active].id);
      demo.querySelector('#exhibit-title').textContent = title;
      demo.querySelector('#exhibit-story').textContent = story;
      const audible = scene.notes ? label(...COPY.labels.sound) : '';
      action.textContent = command + audible;
      result.textContent = step === 0 ? '' : scene[document.documentElement.lang][step === 1 ? 3 : 4];
      for (const [i, tab] of tabs.entries()) {
        tab.setAttribute('aria-label', `${tab.textContent} · ${scenes[i][document.documentElement.lang][0]}`);
        tab.setAttribute('aria-selected', String(i === active));
        tab.tabIndex = i === active ? 0 : -1;
      }
    }

    function select(i, updateHash = true) {
      stopSound();
      active = i;
      step = 0;
      if (updateHash) history.replaceState(null, '', '#' + scenes[i].id);
      drawScene();
    }

    function selectFromHash() {
      const requested = scenes.findIndex((scene) => '#' + scene.id === location.hash);
      select(Math.max(0, requested), false);
    }

    function drawLanguage() {
      for (const element of demo.querySelectorAll('[data-copy]')) {
        element.textContent = label(...copy[element.dataset.copy]);
      }
      document.title = label(...COPY.labels.documentTitle);
      tuner.setAttribute('aria-label', label(...COPY.labels.chooseBroadcast));
      language.textContent = label('RU', 'EN');
      language.lang = label('ru', 'en');
      language.setAttribute('aria-label', label(...COPY.labels.languageName));
      drawLamps();
      drawScene();
    }

    tuner.addEventListener('keydown', (event) => {
      const last = tabs.length - 1;
      const keys = { ArrowLeft: (active + last) % tabs.length, ArrowRight: (active + 1) % tabs.length, Home: 0, End: last };
      if (!Object.hasOwn(keys, event.key)) return;
      event.preventDefault();
      select(keys[event.key]);
      tabs[active].focus();
    });
    action.addEventListener('click', () => {
      step = step === 1 ? 2 : 1;
      drawScene();
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
        knob.animate([{ opacity: 0.3 }, { opacity: 1 }], { duration: 350 });
      }
      void playSound(scenes[active]);
    });
    language.addEventListener('click', () => {
      document.documentElement.lang = label('ru', 'en');
      const url = new URL(location.href);
      url.searchParams.set('lang', document.documentElement.lang);
      history.replaceState(null, '', url);
      drawLanguage();
    });
    slider.addEventListener('input', drawLamps);
    window.addEventListener('hashchange', selectFromHash);
    slider.value = String(night() || (Date.now() >= endsAt ? 8 : 0));
    selectFromHash();
    drawLanguage();
  }

  const demo = document.querySelector('[data-hn-demo]');
  if (demo) {
    startExhibit(demo);
    return;
  }

  render();
  setInterval(render, 30_000);
  window.addEventListener('focus', render);
  new MutationObserver(render).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
})();
