# CLAW voiceover booth

A phone-first karaoke teleprompter for narrating CLAW videos.
- Pick an edition, then a chunk (one story or section).
- The lines come up one at a time: read one, then tap **Next** (or tap the prompt). Flub a line? Tap **Again** and read it once more.
- Play the take back, then upload it. Each take goes up as a WAV, plus a small log of your Next and Again taps.

Where things stand and what's next: [`docs/STATUS.md`](docs/STATUS.md). What was done: [`docs/LOG.md`](docs/LOG.md).

The research repo's post-production then:
- cuts the flubbed attempts and tightens long pauses;
- cleans up the audio;
- rewrites the on-screen captions to what you actually said.

- **Static, no third-party code.** One HTML file, `app.js`, `style.css`, and IBM Plex fonts (OFL, `fonts/OFL-IBM-Plex.txt`). A strict CSP lets the page talk only to itself and `api.github.com`.
- **Takes go to your own private repo**, never this one. Each take is committed with a fine-grained GitHub token that you paste once under **Settings**. The token is stored only in that browser's localStorage. It needs one repository and **Contents: Read and write**, nothing more.
- **Editions** are published here by the research repo's `videos/_kit/booth.py publish`, as scripts only (no video):
  - `editions.json`: the list
  - `editions/<id>/edition.json`: the chunks and their lines

  They're removed with `booth.py retire` once the voiced cut is done.

Served by GitHub Pages from `main`.
