# Patefona TV — playout (YouTube Live 24/7 | own HLS)

TL;DR: TV-сервер (`ssh "${TV_SSH_HOST:?}"`) крутит 24/7 канал из заранее отрендеренных сегментов. Один сервис `patefona-tv.service` пушит два независимых выхода: HLS (свой, `https://tv.patefona.com/tv/live.m3u8`, nginx, без CDN) и RTMP → YouTube (только если есть ключ). Переключение: `app/tv/tvswitch.sh hls|yt|both|off`. Сайт читает `tv.json`.

## Архитектура

```
playlist.json ──► tv-render.py (timer 15 min, nice 19, ionice idle, 1 render at a time, MemAvailable ≥ 500 MB)
 (film+track)        └─ render_segment.sh fx: 1948-chain (render_yt.sh + lift теней) + stream encode
                          ▼
                 /srv/patefona-tv/segments/<id>.mp4 (+ .json meta, -sheet.png)
                          ▼
patefona-tv.service = tv-playout.py (supervisor, reads /etc/patefona-tv/state.json every 1 s)
 ├─ ffmpeg #1 -re concat -c copy ─► HLS  /srv/patefona-tv/www/tv/live.m3u8 ─► nginx https://tv.patefona.com/tv/
 └─ ffmpeg #2 -re concat -c copy ─► RTMP rtmp://a.rtmp.youtube.com/live2/<key>  (only if yt.env)
```

| Решение | Почему |
|---|---|
| Эффекты пекутся offline | fx-рендер медленнее realtime на 2 vCPU (×0.8–0.9) и съедает оба ядра → live невозможен |
| Playout = `-c copy` | <1% одного ядра; рендер (nice 19) не может «уронить» эфир |
| 2 ffmpeg вместо tee | падение/реконнект YouTube не трогает HLS и наоборот; у каждого backoff 2→60 s и watchdog (30 s без прогресса → kill) |
| concat-лист на ~6 h | потом пересборка; новые сегменты подхватываются на ближайшей границе клипа (клипы fade to black → разрыв ~1 s на чёрном) |
| Позиция в `run/<out>.resume.json` | рестарт сервиса продолжает с текущего клипа, а не с t1 |
| Look versioning (`LOOK` в tv-render.py) | смена look → сегменты перерендериваются и атомарно заменяются, эфир не прерывается |
| HLS `append_list+discont_start+temp_file` | после рестарта нумерация продолжается + `#EXT-X-DISCONTINUITY`; полузаписанный .ts не отдаётся |
| HLS не через Cloudflare | ToS CDN + прямой origin без CDN; DNS-only запись, отдаёт nginx TV-сервера |

Формат сегмента (у всех одинаковый, иначе concat copy ломается): H.264 High@4.0 960×720 25 fps CFR, ~2.3 Mbps (maxrate 2.5M, bufsize 5M), закрытый GOP 50 (keyframe каждые 2 s, без scenecut), без B-frames, AAC-LC 128k 48 kHz stereo, mp4 faststart. HLS: 4 s MPEG-TS, list size 6.

## Look

1948-цепочка = `render_yt.sh` 1:1 + деликатная подсветка глубоких теней: после `eq` добавлено `curves=all='0/0.045 0.2/0.25 0.5/0.53 1/1'` (только тени/нижняя середина; белые без изменений; виньетка/рамка поверх → углы остаются чёрными). Тёмная сцена train1903 @520 s: YAVG 34→39, p90 62→68, max 191→191. Вариант `eq=contrast=1.12:brightness=0.03:gamma=1.18` поднимал и середину (YAVG 41), поэтому не используется.
A/B: `bin/tune-look.sh <film> <t> <dir>`; разовый override: `LOOK_EQ=… LOOK_CURVES=… SCAN_DARK=… render_segment.sh frame|fx …`. Сменил look по умолчанию → поднять `LOOK` в `tv-render.py` → deploy → таймер перерендерит всё.

## Файлы

| Repo (`app/tv/`) | VPS2 / назначение |
|---|---|
| `vps2/bin/render_segment.sh` | `/srv/patefona-tv/bin/` — look + encode (`fx` / `copy` / `frame`) |
| `vps2/bin/tv-render.py` | очередь рендера (`patefona-tv-render.service` + `.timer`) |
| `vps2/bin/tv-playout.py` | supervisor (`patefona-tv.service`) |
| `vps2/bin/tvctl.py` | state + `tv.json` |
| `vps2/bin/rtmp-selftest.sh`, `recovery-test.sh`, `cpu-sample.sh` | проверки (yt-путь против локального sink, kill-тесты, CPU) |
| `vps2/bin/tune-look.sh`, `find_offset.py` | A/B look; восстановление `-ss` уже отрендеренного видео |
| `vps2/playlist.json` | `/srv/patefona-tv/playlist.json` (deploy перезаписывает только с `--playlist`) |
| `vps2/nginx/patefona-tv.conf` + `patefona-tv-locations.conf` | `sites-available` (+symlink) и `snippets/`; при провале `nginx -t` install откатывает |
| `vps2/systemd/*` | `/etc/systemd/system/` |
| `tvswitch.sh`, `deploy.sh`, `tv.json` | Mac |
| — | `/etc/patefona-tv/state.json` (режим), `yt.env` (ключ RTMP, 0600 на сервере) |
| `vps2/render_yt.sh`, `fetch_films.sh` | скрипты базового 1948-фильтра и загрузки PD-фильмов |

Deploy: `app/tv/deploy.sh` (идемпотентно; рестартует playout на ~1 s; `--playlist` — заменить live playlist). Новый клип: item в `playlist.json` → `deploy.sh --playlist` → таймер отрендерит → playout подхватит на границе клипа. Упавший рендер: `segments/<id>.failed` (хвост лога); удалить → повтор.

## Переключение

```sh
app/tv/tvswitch.sh hls                      # только HLS, сайт играет HLS
app/tv/tvswitch.sh both --yt-id VIDEO_ID    # оба выхода, сайт = YouTube, fallback HLS
app/tv/tvswitch.sh yt   --yt-id VIDEO_ID    # только YouTube (отказ rc=3, если нет ключа/ID; --force)
app/tv/tvswitch.sh off                      # эфир выключен, HLS-файлы удаляются
app/tv/tvswitch.sh status                   # сервис, выходы, now playing, yt armed?
```

| Режим | VPS2 пушит | `tv.json.mode` | fallback |
|---|---|---|---|
| `hls` | HLS | `hls` | — |
| `yt` | RTMP | `yt` | — |
| `both` | HLS + RTMP | `yt` (если ключ и ID есть, иначе `hls`) | `hls` |
| `off` | — | `off` | — |

Supervisor перечитывает state каждую секунду: переключение не рестартует сервис и не рвёт другой выход. Скрипт печатает JSON и пишет его в `app/tv/tv.json`; тот же JSON живой на `https://tv.patefona.com/tv/tv.json` (сайт может читать его напрямую — тогда переключение без редеплоя сайта).

Rollback: `tvswitch.sh hls` (уйти с YouTube) · `tvswitch.sh off` или `systemctl disable --now patefona-tv.service patefona-tv-render.timer` (полностью) · снять nginx: удалить symlink `/etc/nginx/sites-enabled/patefona-tv.conf`, `nginx -t && systemctl reload nginx`. Другие виртуальные хосты nginx не затрагиваются.

## Контракт для сайта (`tv.json`)

```json
{"mode": "hls", "hls": "https://tv.patefona.com/tv/live.m3u8", "yt_video_id": null,
 "yt_channel_id": null, "fallback": null, "outputs": ["hls"], "updated": "2026-11-29T22:26:54Z"}
```

| Поле | Значение |
|---|---|
| `mode` | `hls` · `yt` · `off` — что показывать |
| `hls` | URL плейлиста или `null`, если HLS не пушится |
| `yt_video_id` | ID live-видео → `https://www.youtube-nocookie.com/embed/<id>?autoplay=1&mute=1` |
| `yt_channel_id` | альтернатива: `https://www.youtube.com/embed/live_stream?channel=<UC…>` (не меняется между эфирами) |
| `fallback` | `hls` или `null`: куда уйти, если YT-плеер дал ошибку/offline |
| `outputs` | что реально пушит VPS2 |

Плеер: Safari/iOS — нативный `<video src=m3u8>`; остальные — hls.js (`liveSyncDurationCount: 3`; дефолтные ретраи переживают `EXT-X-DISCONTINUITY` и рестарт ~1 s). YouTube — только чистый iframe, без оверлеев поверх плеера (policy); эффекты уже в видео. `/tv/now.json` = текущий клип (`id`, `title`, `duration`; опережает картинку на ~15–25 s HLS-задержки). CORS: `Access-Control-Allow-Origin: https://patefona.com` (m3u8/json `no-cache`, ts `max-age=60`, OPTIONS → 204). Для `www.patefona.com` или preview-доменов origin нужно добавить в `patefona-tv-locations.conf`.

## HTTPS / DNS (сделано 2026-11-29)

`tv.patefona.com` A → `<TV_ORIGIN_IP>`, Cloudflare DNS-only; LE-сертификат `/etc/letsencrypt/live/tv.patefona.com/` (certbot.timer + deploy hook reload nginx; webroot `/var/www/acme` через `/.well-known/acme-challenge/`). nginx: `:443 ssl http2` для `tv.patefona.com`; `http://tv.patefona.com` → 301 https; `http://<TV_ORIGIN_IP>/tv/` — plain HTTP для отладки.

## YouTube (опциональный выход)

1. YouTube Studio → Go live → Stream: постоянный stream key; для 24/7 выключить auto-stop.
2. На TV-сервере вручную (ключ не в командную строку рядом с ssh): `install -m 600 -o root -g root /dev/null /etc/patefona-tv/yt.env`, вписать редактором `YT_STREAM_KEY=…` (опц. `YT_RTMP_URL=rtmps://a.rtmps.youtube.com/live2`). Файл не 0600/не root → yt-выход отказывается стартовать (fail closed).
3. `app/tv/tvswitch.sh both --yt-id <id live-трансляции>` (или `--yt-channel UC…`). После смены ключа: `ssh "${TV_SSH_HOST:?}" /srv/patefona-tv/bin/tvctl.py reload-yt` (рестарт только yt).
Ключ в журналах заменяется на `<key>`; в `ps` виден только root. YouTube примет 960×720 (4:3 → pillarbox); 2.5 Mbps в рекомендованном диапазоне для 720p.

## Bandwidth / лимиты (измерено)

| Что | Значение |
|---|---|
| HLS на зрителя | 2.52 Mbit/s по факту (окно 6 сегментов) ≈ 1.13 GB/час ≈ 27 GB/сутки |
| RTMP → YouTube | постоянно ≈2.5 Mbit/s ≈ 27 GB/сутки ≈ 0.8 TB/мес, от числа зрителей YT не зависит |
| Ёмкость порта | 100 Mbit → ~35 HLS-зрителей; 1 Gbit → ~350; зависит от лимитов тарифа провайдера |
| CPU playout | 0.87% одного ядра (HLS, под полной нагрузкой рендера), speed 1.01x, 0 drop |
| Render | fx: ×0.82–0.91 realtime (t2 271 s за 297 s, t3 171 s за 208 s) → 1 час эфира ≈ 1.1–1.2 h; старый render_yt.sh (CRF20, preset medium) был ~1.6× |
| Диск | ≈1.1 GB на час эфира в `segments/`; HLS-окно ~24 s, чистится само |
| RAM | рендер ~250 MB, playout ~55 MB (cgroup) |

Лимиты: один узел = одна точка отказа; при росте зрителей — второй origin/свой кэш, не Cloudflare; плейлист по умолчанию из 9 клипов ≈ 35 мин в петле.
