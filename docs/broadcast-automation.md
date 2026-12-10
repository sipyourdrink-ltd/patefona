# Broadcast automation for Patefona

**Hybrid recommendation · 2026-12-10 · [#45](https://github.com/sipyourdrink-ltd/patefona/issues/45)**

Keep one schedule authority. The [rotator](../app/rotator/rotator.py) orders eligible items and [playout](../app/radio/playout.py) preserves cue points, transitions and clock marks through a continuous encoder. Build the operator's read-only view around those facts. A second scheduler would require reconciling identifiers, territories and timings on every change. Defer integration until a presenter or a recurring relay needs live takeover. Then test a single Liquidsoap input on loopback.

## Diagnose a change of programme

At midnight UTC the grid can change while the declared item still belongs to the previous programme. To distinguish an overrun, stale metadata and actual silence, compare observations for the same channel, territory and signal path.

| Observation | What the public [Studio panel](../src/components/StudioSignalPath.tsx) can establish | Limit |
| --- | --- | --- |
| Plan | The [station clock](../src/lib/stationClock.ts) resolves the current UTC interval using the last matching radio or Kids rule. | A schedule revision from the running station is unavailable. |
| Playout | The selected channel's declaration gives its slot, title and, when present, a programme mismatch or short item hash. | The producer can declare a slot before decoding. |
| Distribution | Icecast lists an exact clean or warm mount, sometimes with an ICY title. | A title does not establish audio. Duplicate matches are ambiguous. |
| Return | The public row explicitly reports the missing independent measurement. | The [aircheck configuration](../app/radio/aircheck.py) covers six paths but assigns archive tags only to warm. Never attribute a warm recording to clean. |

[PR #56](https://github.com/sipyourdrink-ltd/patefona/pull/56) added this read-only comparison. [Browser tests](../e2e/studio-signal-path.spec.ts) exercise channel changes during playback, timeout, duplicate sources and stale snapshots. [Snapshot logic](../src/lib/studioSignalPath.ts) marks observations stale at 90 seconds. The [practice bench](../src/components/StudioTestBench.tsx) measures a local test signal. A compressor reading would require telemetry from the actual processor.

For live acceptance, check Europe, World and Kids with both clean and warm on the deployed version. Compare the UTC grid, declaration and matching mount, wait for the freshness warning, then refresh. A missing measurement must stay unknown even when metadata looks healthy. Keep recordings, internal paths and diagnostics private. A future control surface needs separate authentication, authorization for each operation, change preview, history and rollback.

## Capability and gap matrix

The links in the first column document external workflows. The other columns are independent proposals for this station. Public references were checked on 2026-12-10.

| Workflow and public reference | Patefona now or next | When an integration earns its cost |
| --- | --- | --- |
| [Media database](https://redmine.digispot.ru/projects/digispot/wiki/МБД) | Preserve source, version, credits and territory in the [catalogue workflow](../app/radio/README.md). | Several editors need shared ingest, approval and duplicate resolution. |
| [Audio editing](https://redmine.digispot.ru/projects/digispot/wiki/ТРЕК_2_3_3_Работа_над_проектом) | Preview cue points against [track analysis](../app/radio/analyze.py) without modifying masters. | A dedicated editor is needed for multitrack production. |
| [Scheduling](https://redmine.digispot.ru/projects/digispot/wiki/Планирование_эфира_Создание_расписания) | Add a proposed-day comparison with durations, overruns and conflicting rules. | Multiple editors need a shared calendar. |
| [Playout](https://opsguide.rivendellaudio.org/html/sect.rdairplay.layout.html) | Preserve the encoder connection, channel isolation and :00/:30 marks. | Parallel output proves better recovery or lower cost. |
| [Retransmission](https://redmine.digispot.ru/projects/digispot/wiki/Канал_ретрансляции) | Define start, end, fallback and return to the current slot. | A regular remote programme requires a live feed. |
| [Rotation goals](https://help.selector.rcsworks.com/Product_Overview.htm) | Simulate a week and explain repeats by daypart, performer and alternate transfer. | Complex rules justify a scheduler with reliable interchange. |
| [News](https://redmine.digispot.ru/projects/digispot/wiki/RNews) | Expire bulletins and preview duration and fallback. | A newsroom needs shared editing and sign-off. |
| [Advertising](https://redmine.digispot.ru/projects/digispot/wiki/MediaPlanner) | Keep the station ad-free. | Only a change in station policy would justify traffic reconciliation. |
| [Internet streaming](https://redmine.digispot.ru/projects/digispot/wiki/Интернет_вещание) | Keep MP3 aliases and ICY. Use [receiver probes](../ops/streams/README.md) and test real clients separately. | A measured compatibility gap requires another encoding. |
| [Distributed database, RBD](https://redmine.digispot.ru/projects/digispot/wiki/РБД_Распределенная_База_Данных) | Avoid new replication for one installation. | Separate sites need versioned media, log and schedule exchange. |
| [RDS control](https://redmine.digispot.ru/projects/digispot/wiki/Главное_меню) | Keep ICY metadata separate from transmitter data. | A terrestrial partner supplies an encoder interface and test receiver. |
| [Logging](https://redmine.digispot.ru/projects/digispot/wiki/Логгер) | Join the four observations by channel and time. Show gaps. | Additional recorded outputs require storage and access decisions. |
| [Visual radio](https://redmine.digispot.ru/projects/digispot/wiki/Визуализация_радио) | Teach signal flow with the Studio panel and practice bench. | Cameras and a live show justify microphone-driven scene changes. |

## Vendor and workstation options

Public documentation gives no right to redistribute these products. Confirm commercial terms and interface entitlements before any trial. The listed transfer methods are documented capabilities. None has been exercised against Patefona.

| Option | Platform, licensing and maintenance evidence | Interchange and operating fit | Migration and exit |
| --- | --- | --- | --- |
| Digispot II Professional | Commercial [system licence with a Windows service](https://redmine.digispot.ru/projects/digispot/wiki/Настройка_Сервиса_и_Менеджера_лицензий_2_17_2). The [version table](https://redmine.digispot.ru/projects/digispot/wiki/Версии_ПО_Digispot) lists supported build 2.17.2.388 dated 8 Dec 2026. | [Text schedule import](https://redmine.digispot.ru/projects/digispot/wiki/Импорт_из_текстового_файла) may need preprocessing. [Daily XML save/load](https://redmine.digispot.ru/projects/digispot/wiki/Сохранение_расписания_в_XML) includes blocks and items. [Automatic advance](https://redmine.digispot.ru/projects/digispot/wiki/Блочный_плеер) leaves headless restart unverified. | High. Validate one copied day and identifier mapping before contemplating a media or playout move. Discard the copy to exit. |
| Powergold NXT | Commercial [renewable dataset licence](https://powergold.com/nxt-knowledge-base-2/licensing-powergold/) on [Windows or Windows Server](https://powergold.com/nxt-knowledge-base-2/system-requirements/). [Release notes](https://powergold.com/powergold-release-notes/) list 29.01.000 on 15 Oct 2026. | Music scheduler. The 27.03.002 notes describe two-way CoNX schedule reconciliation. Keep playout separate. Unattended export rights and exact field mappings need confirmation. | High if replacing rotation rules. Compare one exported day offline and retain the existing clock. |
| RCS Selector family | Commercial [SelectorCloud browser service](https://help.selector.rcsworks.com/Product_Overview.htm) with automatic updates and licensed features. [Help](https://help.selector.rcsworks.com/Welcome.htm) compiled 5 Dec 2026. | [Station import](https://help.selector.rcsworks.com/Admin_Tools.htm) accepts GSelector JSON. [Publish Schedule](https://help.selector.rcsworks.com/Schedules/Schedules.htm) targets supported playout such as ZettaCloud. Generic unattended Patefona export remains unverified. | High. Avoid coupling catalogue and schedule to a new playout system. The [older Digispot exchange](https://redmine.digispot.ru/projects/digispot/wiki/Обмен_информацией_между_БД_RCS_Selector_и_МБД) was tested on DOS Selector 12.x and cannot validate current cloud compatibility. |
| RadioDJ | [Freeware](https://www.radiodj.ro/license) for [Windows 10/11 and MariaDB or MySQL](https://www.radiodj.ro/radiodj-features). The [download page](https://www.radiodj.ro/download) lists 3.0.0.6. Its support horizon is unclear. | Auto DJ supports continuous rotation. A presenter can test [hourly M3U events](https://www.radiodj.ro/tutorials/how-to-add-hourly-playlists-in-radiodj-when-using-external-music-schedulers.html). Verify date masks and unattended restart on the installed version. | Medium for an extra Windows desk and database. Stop the isolated events to exit. |

## Open-source alternatives

| Option and project licence | Integration boundary | Operating and rollback cost |
| --- | --- | --- |
| Liquidsoap · [GPLv2](https://github.com/savonet/liquidsoap/blob/main/COPYING) | [Linux service](https://www.liquidsoap.info/doc-2.4.6/in_production) with [Harbor input](https://www.liquidsoap.info/doc-2.4.6/harbor), [fallback and Icecast output](https://www.liquidsoap.info/doc-2.4.6/quick_start). | Medium. Run headless alongside the encoder. Stop the isolated adapter to exit. |
| Mixxx · [GPLv2 or later, Windows/macOS/Linux](https://mixxx.org/download/) | [Presenter decks, controller support and Icecast streaming](https://mixxx.org/features/). Use for attended mixing. | Low for an existing desk. Disconnect the presenter feed and return to scheduled playback. |
| LibreTime · [AGPLv3](https://github.com/LibreTime/libretime) | [Server and browser](https://libretime.org/docs/admin-manual/install/) with a [calendar](https://libretime.org/docs/user-manual/) and [CSV history](https://libretime.org/docs/user-manual/playout-history/). The [legacy API](https://libretime.org/docs/developer-manual/legacy-api/) is under revision. | High. Moving automated shows requires mapping permissions and calendars. Keep a replayable original schedule for rollback. |
| AzuraCast · [AGPLv3](https://github.com/AzuraCast/AzuraCast) | [Linux host](https://www.azuracast.com/docs/getting-started/requirements/), [AutoDJ and scheduled relays](https://www.azuracast.com/docs/user-guide/playlists/), [now-playing and management APIs](https://www.azuracast.com/docs/developers/apis/). | High. Restore the previous streaming stack and mount routing if a full station move fails. |
| Rivendell · [GPLv2, GNU/Linux](https://www.rivendellaudio.org/) | [RDLogManager](https://opsguide.rivendellaudio.org/html/chapter.rdlogmanager.html) imports music and traffic schedules. [RDAirPlay](https://opsguide.rivendellaudio.org/html/sect.rdairplay.layout.html) provides automatic and live-assist modes. Headless operation needs separate verification. | High. Preserve original logs and audio routing before any staffed studio trial. |

Repository activity sampled on 2026-12-10 (UTC). A commit can be a dependency update. None of these dates establishes a support guarantee or proves 24/7 recovery.

- [savonet/liquidsoap · e27811304d4f](https://github.com/savonet/liquidsoap/commit/e27811304d4f4d1704d2f665cc7784a83555f4ab) · 2026-12-07
- [mixxxdj/mixxx · 3eb7d1e32e80](https://github.com/mixxxdj/mixxx/commit/3eb7d1e32e804aff12ffb67824946289efe3ca87) · 2026-12-07
- [libretime/libretime · f9fa2a8edc7f](https://github.com/libretime/libretime/commit/f9fa2a8edc7f2868c887c2b3a748384ab8fde391) · 2026-12-08
- [AzuraCast/AzuraCast · 535d28108511](https://github.com/AzuraCast/AzuraCast/commit/535d28108511e54032e2cd3a57495d3d0475f566) · 2026-12-08
- [ElvishArtisan/rivendell · d81f7ea3f075](https://github.com/ElvishArtisan/rivendell/commit/d81f7ea3f0755ddfc4af4119eb3bdf637028f060) · 2026-08-26

## One reversible experiment, only if live input is needed

Budget **one engineer-day** for a first decision on an existing Linux test host. Allow three hours for fixtures and setup, two 65-minute runs and the remainder for comparison and teardown. Two stereo 48 kHz 16-bit PCM captures need about 1.5 GB before logs and fixtures. No new recurring service is planned. Confirm available space, codec support and the [Liquidsoap 2.4.7 release](https://github.com/savonet/liquidsoap/releases/tag/v2.4.7) against the 2.4.6 examples above before starting.

Use an isolated loopback Icecast output and synthetic regional fixtures. Record the current path first. On the second run introduce, interrupt and reconnect a live source across :00 and :30. Independently capture decoded output and metadata. Calibrate fixed codec delay before comparing the runs.

Require the expected IDs in order, no cross-territory substitution, only marked fallback items, both time marks within 0.3 s, no unplanned gap over 2 s, uninterrupted client connectivity and return to the current slot. Include a deliberately broken control sample that the monitor must detect. Compare CPU, peak memory and interventions.

Stop if any check fails, the budget runs out, an extra schedule is required or added intervention brings no measurable benefit. Stop only the test setup. The trial remains a proposal. Production routing stays unchanged.
