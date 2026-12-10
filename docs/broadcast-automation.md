# Broadcast automation: keep the clock, test an input

**Decision proposal · 2026-12-10 · [#45](https://github.com/sipyourdrink-ltd/patefona/issues/45)**

Keep Patefona's scheduler and playout for unattended operation. Build one read-only operator screen first. Consider a live-input adapter only when a presenter or a regular relay needs it. A new playout system must preserve programme eligibility, cue points, transitions and time marks without needing a second person to reconcile two schedules.

## Diagnose a real incident

At 00:00 UTC the plan advances to the next programme, but a recording can run long. An operator needs to distinguish an expected overrun from an old title, an offline encoder and a silent output. Compare four independently timestamped observations for the **same channel, territory and signal path**:

1. **Plan:** scheduled start/end, programme and schedule revision from the [rotator](../app/rotator/rotator.py). Resolve overlaps in rule order; never derive radio programmes from the TV index.
2. **Playout:** last declared item and event time. [Playout](../app/radio/playout.py) can announce a slot before decoding; this does not prove it reached the listener.
3. **Distribution:** current mount, source availability and ICY title. A stale title is not proof of silence.
4. **Return:** independent audio observation, last successful observation time, silence intervals and, where recorded, a cue into the [aircheck](../app/radio/aircheck.py). The implementation monitors EU, World and Kids, each clean and warm. Only warm has an archive tag by default. Never attach a warm recording as evidence for clean.

Use UTC instants and explicit ages. On missing, stale or mismatched inputs, show which signal is unknown. A stale observation must not masquerade as a healthy live signal. Test normal playback, an overrun, silence with valid metadata, missing observation and a wrong-channel sample. The first view needs no commands, catalogue export or production write access. A later control plane would require separately authorized operations, preview, history and rollback.

Keep public Studio educational: distinguish the receiver's local signal after volume/effects from the actual return and from a labelled demonstration. A level meter cannot establish gain reduction; that value needs a measurement from the relevant processor. Do not expose private recordings or internal diagnostics in public views.

## Where each function belongs

| User workflow | Reuse or build first | Reason to add an integration |
| --- | --- | --- |
| Media database | Show source, version, credits and allowed territory from the [catalogue workflow](../app/radio/README.md). | Multiple editors need shared ingest, approval and duplicate resolution. |
| Editing | Non-destructive cue in/out, waveform preview and comparison to [analysis](../app/radio/analyze.py); preserve masters. | Multitrack production belongs in a dedicated editor. |
| Scheduling | Show proposed vs current day, duration, overrun and exact rule conflicts before publishing. | Multi-editor calendars become the main bottleneck. |
| Playout | Preserve the continuous encoder, channel separation, transitions and :00/:30 marks. | A parallel trial proves better recovery or lower operating cost. |
| Relay | Define start, stop, fallback and return to the current slot. | A recurring remote programme needs an external input. |
| Music rotation | Simulate a week; count repeat exposure by daypart, performer and alternate transfer. Explain rejected choices. | Complex format rules require an external scheduler with reliable interchange. |
| News | Timestamp and expire bulletins; preview duration and fallback instead of replaying stale news. | A real newsroom needs collaborative editing and sign-off. |
| Advertising | If ever needed, join planned breaks with return recordings and exceptions. | Booked campaigns require traffic import and reconciliation. No ad system is proposed today. |
| Internet radio | Retain stable MP3 aliases and ICY. Test playlist import, reconnect, lock-screen metadata and intentional pause on real clients. | Add new encodings only for measured device or network gaps. |
| Distributed media database (RBD) | No new replication service for one installation. | Separate sites need versioned media, schedule and log exchange. |
| RDS | Keep internet metadata distinct from transmitter data. | An actual broadcast partner supplies an encoder interface and a test receiver. |
| Logging | Link plan, playout, distribution and return by time and channel; display gaps. | Longer retention or extra recorded outputs require a storage and access decision. |
| Visual radio | Start with a labelled signal path and a local practice bench. | Cameras and a live show justify scene switching by microphone activity. |

Functional references: [Digispot II module index](https://redmine.digispot.ru/projects/digispot/wiki/Справочная_система_по_модулям_Digispot_II), [distributed database](https://redmine.digispot.ru/projects/digispot/wiki/РБД_Распределенная_База_Данных), [logger](https://redmine.digispot.ru/projects/digispot/wiki/Логгер), [visual radio](https://redmine.digispot.ru/projects/digispot/wiki/Визуализация_радио), [Powergold rotation analysis](https://powergold.com/features/) and [RCS Selector goals](https://help.selector.rcsworks.com/Product_Overview.htm). These are public documentation references, not a claim of reviewing a particular offline edition or copying a product.

## Integration shortlist

Repository links pin the default branch tip observed on 2026-12-10 (last commit date in UTC). A recent commit is evidence of activity, not a service guarantee or a deployment pin. Cost below is incremental operating and migration complexity for this station, not vendor pricing.

| Option | Appropriate role | Trade-off |
| --- | --- | --- |
| [Liquidsoap](https://www.liquidsoap.info/) · GPLv2 family · Linux service | External scheduler input, live takeover, fallback, streaming to Icecast. | Medium: one isolated adapter with measurements. Test fallback without giving it editorial authority. |
| [Mixxx](https://mixxx.org/features/) · GPLv2 family · Windows/macOS/Linux workstation | Presenter decks, cue, MIDI/HID, microphone and live stream. | Low for a live desk. Do not require an attended desktop to keep normal radio running. |
| [RadioDJ](https://www.radiodj.ro/license) · freeware · [Windows, .NET, MariaDB/MySQL](https://www.radiodj.ro/radiodj-features) | A presenter already using it can test [hourly M3U import](https://www.radiodj.ro/tutorials/how-to-add-hourly-playlists-in-radiodj-when-using-external-music-schedulers.html). | Additional workstation and database; no open-source fork assumed. Verify current import behaviour before use. |
| [LibreTime](https://libretime.org/docs/user-manual/) · AGPLv3 · server and browser | Show calendar, smart blocks, users, live inputs and history. | High: migrate editorial workflows and establish exactly one schedule authority. |
| [AzuraCast](https://www.azuracast.com/docs/) · AGPLv3 · self-hosted web stack | Media, AutoDJ, WebDJ, roles, relay and REST control across multiple stations. | High: reconcile scheduling, media ownership, streaming and operating procedures. |
| [Rivendell](https://opsguide.rivendellaudio.org/html/chapter.overview.html) · GPLv2 · GNU/Linux | Physical studio, live assist, carts, voice tracking and music/traffic logs. | High: best revisited when there is a staffed studio or commercial traffic workflow. |

- [savonet/liquidsoap · e27811304d4f](https://github.com/savonet/liquidsoap/commit/e27811304d4f4d1704d2f665cc7784a83555f4ab) · 2026-12-07
- [mixxxdj/mixxx · 3eb7d1e32e80](https://github.com/mixxxdj/mixxx/commit/3eb7d1e32e804aff12ffb67824946289efe3ca87) · 2026-12-07
- [libretime/libretime · f9fa2a8edc7f](https://github.com/libretime/libretime/commit/f9fa2a8edc7f2868c887c2b3a748384ab8fde391) · 2026-12-08
- [AzuraCast/AzuraCast · 535d28108511](https://github.com/AzuraCast/AzuraCast/commit/535d28108511e54032e2cd3a57495d3d0475f566) · 2026-12-08
- [ElvishArtisan/rivendell · d81f7ea3f075](https://github.com/ElvishArtisan/rivendell/commit/d81f7ea3f0755ddfc4af4119eb3bdf637028f060) · 2026-08-26

## One reversible experiment, only if live input is needed

Use an isolated loopback Icecast output, synthetic regional fixtures and a pinned [Liquidsoap release](https://github.com/savonet/liquidsoap/releases/tag/v2.4.7). First record a reference sequence from the existing path. Over 65 minutes spanning :00 and :30, introduce a live source, interrupt it and reconnect. Record the decoded output and metadata independently. Compare both paths after calibrating the fixed codec delay.

Proposed acceptance thresholds, **not measured results**: all expected IDs in order, no cross-territory substitution, only explicitly marked fallback items, both time marks within 0.3 s, no unplanned gap over 2 s, an uninterrupted client connection across switching and a return to the current slot. Include a deliberate failure so the monitor has to detect it. Track CPU, peak memory and operator interventions alongside the current path.

Stop if any required property fails, a second schedule must be maintained or the new component requires more intervention without a demonstrated benefit. Rollback is to stop only the test setup. No production cutover, procurement or active command interface is part of this proposal.
