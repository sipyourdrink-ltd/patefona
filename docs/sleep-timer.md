# Sleep timer audio transition

The radio and kids receivers keep the existing 15, 30 and 60 minute session
deadlines. Selecting a timer does not start playback. The same timer follows the
receiver into the listening bar, and expiration pauses that receiver.

## Browser processing

Where the receiver already uses Web Audio, a separate sleep layer sits after the
chosen tone and background processing and before the user's volume gain. It is
neutral while the timer is off.

- During the final five minutes, the layer gradually applies the existing
  `BG_PRESETS.room` distance-EQ values: a 3 kHz presence dip reaching −1.6 dB and a
  7 kHz high shelf reaching −1.8 dB. It does not switch the selected room preset,
  add its reverb, or introduce hiss, crackle or other sounds.
- During the final minute, a separate gain fades exponentially from unity to
  0.001 (−60 dB). The last 250 ms linearly reach exact zero. The existing timer
  then pauses playback at its absolute deadline.
- Cancelling or selecting a longer duration holds the current audio values and
  restores this layer to neutral over two seconds. The listener's current
  volume, mute, tone and background choices remain independent and are never
  overwritten or persisted as sleep settings.

The full transition is scheduled on the audio clock, so it does not rely on
JavaScript animation or one-second timer ticks. Focus, page visibility and audio
context resumption reconcile the remaining audio schedule with the unchanged
wall-clock deadline. Browser or operating-system suspension can delay a pause
callback; the receiver checks the deadline again when execution resumes.

## Native playback

On native media paths with writable element volume, the final-minute fade uses
the same absolute-time gain envelope, multiplied by the user's level. It leaves
tone and background alone. Cancelling or extending restores the multiplier over
two seconds. This fallback uses 100 ms updates only during the fade or
restoration; background-tab throttling can make it less smooth than Web Audio.

On hardware-volume devices and wireless playback targets, the timer remains a
timed pause. The UI states this limitation instead of promising a fade the
browser cannot control. All supported UI languages describe the active path.

This is a listening convenience. It makes no claims about sleep quality or
health. Processing is local to this receiver; shared broadcast streams and
other listeners are unaffected.

## Verification

`src/test/sleepTransition.test.ts` checks audio scheduling, bounded gain,
cancellation, extension, suspended-clock catch-up and late playback.
`src/test/sleepPlayback.test.tsx` checks the actual radio controller with the
timer, including native attenuation, independent user controls, hardware-volume
restrictions, final pause and cleanup. `e2e/sleep-transition.spec.ts` uses the
receiver's actual Chromium Web Audio graph and decoded PCM fixture to measure
output attenuation and restoration, followed by deadline expiry. These tests
do not substitute for listening checks on physical speakers or phones.
