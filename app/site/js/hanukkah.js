(() => {
  'use strict';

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
    return `<div class="hn-tubes" role="img" aria-label="${label(`${n} of 8 lights`, `${n} из 8 ламп`)}">${lightOrder.map((i) =>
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
      `<button type="button">${hidden ? label('Show decorations', 'Показать украшения') : label('Hide decorations', 'Скрыть украшения')}</button>`);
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
    garland?.setAttribute('aria-label', label('Open Hanukkah gallery', 'Открыть ханукальную галерею'));
    insert('#stage', 'hn-bank',
      `<span class="hn-bank-label">${label('MIRACLE CIRCUIT', 'ЦЕПЬ ЧУДА')} · 0${n}/08</span>${tubes(n)}<span class="hn-keepsakes" aria-hidden="true"><i class="hn-doughnut"></i><i class="hn-jug"></i></span>`, { link: true });
    insert('.set__meters', 'hn-oil',
      `<span>${label('OIL RESERVE', 'ЗАПАС МАСЛА')}</span><i aria-hidden="true"></i><small>${label('100% · STILL FULL', '100% · ВСЁ ЕЩЁ ПОЛОН')}</small>`,
      { position: 'beforeend' });
    insert('#onair', 'hn-stamp',
      label('MIRACLE APPROVED RETROACTIVELY', 'ЧУДО УТВЕРЖДЕНО ЗАДНИМ ЧИСЛОМ'), { link: true, position: 'beforeend' });

    const memo = insert('#why', 'hn-memo',
      `<small>${label('INTERNAL MEMORANDUM № 08', 'СЛУЖЕБНАЯ ЗАПИСКА № 08')}</small>
      <p>${label('The oil was supposed to last one day. Accounting has been notified.',
        'Масла должно было хватить на сутки. Бухгалтерия уведомлена.')}</p>
      <button type="button" class="hn-spin" aria-label="${label('Spin the dreidel', 'Вращать савивон')}">פ</button>
      <span aria-live="polite"></span>
      <p><a href="${exhibit}${russian() ? '?lang=ru' : ''}">${label('Open the Hanukkah gallery', 'Открыть ханукальную галерею')}</a></p>`);
    const spin = memo?.querySelector('button');
    spin?.addEventListener('click', () => {
      const face = Math.floor(Math.random() * 4);
      const messages = russian()
        ? ['Сбой не найден.', 'Продолжайте вещание.', 'Бухгалтерия возражает.', 'Чудо утверждено.']
        : ['No fault found.', 'Carry on broadcasting.', 'Accounting objects.', 'Miracle approved.'];
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
        spin.animate([{ transform: 'rotateY(0)' }, { transform: 'translateY(-8px) rotateY(360deg)' },
          { transform: 'rotateY(720deg)' }], { duration: 460, easing: 'ease-out' });
      }
      spin.textContent = ['נ', 'ג', 'ה', 'פ'][face];
      memo.querySelector('[aria-live]').textContent = messages[face];
    });
    insert('#siteFooter', 'hn-footer', label('Powered by an accounting discrepancy.', 'Работает на бухгалтерском расхождении.'),
      { link: true, position: 'beforeend' });
  }

  const scenes = [
    { id: 'receiver', en: ['The last receiver', 'Every station on the dial has gone quiet. At the far end, someone is still taking requests.', 'Tune the dial', 'Haifa calling. Is anyone still listening?', 'The request was for another hour of broadcasting.'], ru: ['Последний приёмник', 'Все станции на шкале замолчали. На самом краю ещё принимают заявки.', 'Повернуть ручку', 'Говорит Хайфа. Кто-нибудь ещё слушает?', 'Поступила заявка на ещё один час эфира.'] },
    { id: 'televisor', en: ['The mechanical televisor', 'The picture is thirty lines high. That is enough for one flame, provided it stands still.', 'Lock the picture', 'Frame locked. The flame declined to stand still.', 'The camera has agreed to call the flicker a special effect.'], ru: ['Механический телевизор', 'В кадре тридцать строк. Для одного пламени хватит, если оно будет стоять смирно.', 'Поймать кадр', 'Кадр пойман. Пламя отказалось стоять смирно.', 'Оператор согласился считать мерцание спецэффектом.'] },
    { id: 'shellac', en: ['The shellac archive', 'The disc has a crack at the third bar. The drummer heard it once and insisted on keeping it.', 'Lower the needle', '78 rpm. The crack is now in the rhythm section.', 'Side B includes the same crack, in a different key.'], ru: ['Шеллаковый архив', 'На третьем такте пластинка треснула. Барабанщик услышал и настоял, чтобы так и оставили.', 'Опустить иглу', '78 оборотов. Трещина теперь в ритм-секции.', 'На стороне Б та же трещина, в другой тональности.'], notes: [196, 233, 294, 262], wave: 'triangle' },
    { id: 'opera', en: ['Opera by telephone', 'The soprano is across town. The operator has promised to keep everyone else off the line.', 'Ring the soprano', 'She picked up on the high note.', 'The operator is charging for the encore.'], ru: ['Опера по телефону', 'Сопрано на другом конце города. Телефонистка обещала никого больше не соединять.', 'Позвонить сопрано', 'Она сняла трубку на верхней ноте.', 'Телефонистка выставила счёт за бис.'], notes: [392, 494, 587, 784], wave: 'sine' },
    { id: 'harpsichord', en: ['Harpsichord bulletin', 'The telegraph key broke. The morning bulletin will be plucked in D minor.', 'Pluck the bulletin', 'News received. The weather is in the left hand.', 'The right hand denies there was ever a cloud.'], ru: ['Сводка для клавесина', 'Телеграфный ключ сломался. Утренние новости исполняются в ре миноре.', 'Сыграть сводку', 'Новости приняты. Погода — в левой руке.', 'Правая рука отрицает сам факт облачности.'], notes: [293.66, 349.23, 440, 587.33], wave: 'triangle' },
    { id: 'organ', en: ['Organ on emergency power', 'The mains failed at vespers. The organist connected eight pipes to the reserve.', 'Open the organ stop', 'Three pipes responding. Nobody tell the power company.', 'The building trembled. The meter reported a modest evening.'], ru: ['Орган на аварийном питании', 'К вечерней службе отключили электричество. Органист подключил восемь труб к резерву.', 'Открыть регистр', 'Три трубы отвечают. Только не говорите электрикам.', 'Здание задрожало. Счётчик доложил, что вечер прошёл спокойно.'], notes: [130.81, 164.81, 196], wave: 'sine' },
    { id: 'wire', en: ['The midnight wire', 'The bulletin travels by Morse. Anything the operator cannot spell is transmitted as a pause.', 'Key the wire', '···  −−−  ···   /   STILL ON AIR', 'Confirmation received. The pause was especially clear.'], ru: ['Полуночный телеграф', 'Сводка идёт азбукой Морзе. Если телеграфист не знает слова, он передаёт паузу.', 'Передать сигнал', '···  −−−  ···   /   ЭФИР ПРОДОЛЖАЕТСЯ', 'Подтверждение получено. Паузу особенно хорошо разобрали.'] },
    { id: 'cinema', en: ['Newsreel of tomorrow', 'Film is scarce. The same tram passes in every shot, including the one about the end of the world.', 'Advance the film', 'Frame 48. The tram is still running.', 'Frame 49. It has stopped to let the apocalypse cross.'], ru: ['Завтрашняя кинохроника', 'Плёнки мало. Во всех кадрах едет один трамвай, включая кадр о конце света.', 'Прокрутить плёнку', 'Кадр 48. Трамвай всё ещё едет.', 'Кадр 49. Трамвай пропускает конец света.'] },
    { id: 'canteen', en: ['The canteen ledger', 'One jar of oil. Eight doughnuts. The station accountant would prefer that nobody write this down.', 'Break open a sufganiyah', 'Strawberry jam. Entered as nonessential transmitter fluid.', 'The second half has been transferred to the night shift.'], ru: ['Книга учёта буфета', 'Один кувшин масла. Восемь пончиков. Бухгалтер просил нигде об этом не писать.', 'Разломить суфганию', 'Клубничное варенье. Записали как вспомогательную жидкость передатчика.', 'Вторую половину списали на ночную смену.'] },
    { id: 'end', en: ['After the end', 'The world ended at 23:59. The midnight program started on time.', 'Leave a message on air', 'To the next shift: the oil is in the cupboard.', 'Message logged. No forwarding address required.'], ru: ['После конца света', 'Мир кончился в 23:59. Полуночная передача началась по расписанию.', 'Оставить сообщение в эфире', 'Следующей смене: масло в шкафу.', 'Сообщение записано. Обратный адрес не требуется.'] },
  ];

  function startExhibit(demo) {
    const copy = {
      home: ['← Patefona', '← Патефона'],
      kicker: ['HAIFA · DECEMBER 1926 · AN IMAGINARY STATION', 'ХАЙФА · ДЕКАБРЬ 1926 · ВЫМЫШЛЕННАЯ СТАНЦИЯ'],
      title: ['The Last Broadcast', 'Последний эфир'],
      intro: ['The ministry allotted oil for one night. The station put ten programs on the schedule.',
        'Министерство выделило масло на одну ночь. Станция поставила в сетку десять передач.'],
      night: ['Preview night', 'Посмотреть ночь'],
      back: ['Return to the broadcast', 'Вернуться в эфир'],
      bernstein: ['Miracles with Receipts at Bernstein ↗', 'Ханукальная выставка Bernstein ↗'],
    };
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
      const audible = scene.notes ? label(' (sound)', ' (звук)') : '';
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
      document.title = label('The Last Broadcast · Patefona', 'Последний эфир · Патефона');
      tuner.setAttribute('aria-label', label('Choose a broadcast', 'Выберите передачу'));
      language.textContent = label('RU', 'EN');
      language.lang = label('ru', 'en');
      language.setAttribute('aria-label', label('Русский', 'English'));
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
