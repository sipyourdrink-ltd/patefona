(() => {
  'use strict';

  window.HANUKKAH_COPY = {
    labels: {
      show: ['Show decorations', 'Показать украшения'],
      hide: ['Hide decorations', 'Скрыть украшения'],
      openGallery: ['Open Hanukkah gallery', 'Открыть ханукальную галерею'],
      openGalleryLink: ['Open the Hanukkah gallery', 'Открыть ханукальную галерею'],
      miracleCircuit: ['MIRACLE CIRCUIT', 'ЦЕПЬ ЧУДА'],
      oilReserve: ['OIL RESERVE', 'ЗАПАС МАСЛА'],
      stillFull: ['100% · STILL FULL', '100% · ВСЁ ЕЩЁ ПОЛОН'],
      miracleStamp: ['MIRACLE APPROVED RETROACTIVELY', 'ЧУДО УТВЕРЖДЕНО ЗАДНИМ ЧИСЛОМ'],
      memorandum: ['INTERNAL MEMORANDUM № 08', 'СЛУЖЕБНАЯ ЗАПИСКА № 08'],
      oilNotice: ['The oil was supposed to last one day. Accounting has been notified.',
        'Масла должно было хватить на сутки. Бухгалтерия уведомлена.'],
      spin: ['Spin the dreidel', 'Вращать савивон'],
      poweredBy: ['Powered by an accounting discrepancy.', 'Работает на бухгалтерском расхождении.'],
      lights: ['{n} of 8 lights', '{n} из 8 ламп'],
      sound: [' (sound)', ' (звук)'],
      documentTitle: ['The Last Broadcast · Patefona', 'Последний эфир · Патефона'],
      chooseBroadcast: ['Choose a broadcast', 'Выберите передачу'],
      languageName: ['Русский', 'English'],
    },

    spinMessages: [
      ['No fault found.', 'Carry on broadcasting.', 'Accounting objects.', 'Miracle approved.'],
      ['Сбой не найден.', 'Продолжайте вещание.', 'Бухгалтерия возражает.', 'Чудо утверждено.'],
    ],

    scenes: [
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
    ],

    copy: {
      home: ['← Patefona', '← Патефона'],
      kicker: ['HAIFA · DECEMBER 1926 · AN IMAGINARY STATION', 'ХАЙФА · ДЕКАБРЬ 1926 · ВЫМЫШЛЕННАЯ СТАНЦИЯ'],
      title: ['The Last Broadcast', 'Последний эфир'],
      intro: ['The ministry allotted oil for one night. The station put ten programs on the schedule.',
        'Министерство выделило масло на одну ночь. Станция поставила в сетку десять передач.'],
      night: ['Preview night', 'Посмотреть ночь'],
      back: ['Return to the broadcast', 'Вернуться в эфир'],
      bernstein: ['Miracles with Receipts at Bernstein ↗', 'Ханукальная выставка Bernstein ↗'],
    },
  };
})();
