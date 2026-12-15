# studio-v2.23.0

**NH Studio shows the elapsed time of a recording in progress. NH Pocket is unchanged (it already did); no APK.**

## Recording timer (NH Studio)

- The "REC" tag on Live cards now carries the elapsed time, ticking every second (`REC 1:23`, `h:mm:ss` from an hour); Device overview's recording state reads "Recording · 1:23".
- Each device recording at the same time is timed on its own. Right after a start the time can take up to about 5 seconds to appear (the recordings list's refresh, as in NH Pocket).
- The device engine shared by NH Studio headless and both apps follows NH Desktop: device entries gain `recording_started_at_ms`, and a recording start returns `started_at_ms` (recording files are unchanged).

Pairs with NH Desktop v1.25.0 (the same timer on Visualization cards).
