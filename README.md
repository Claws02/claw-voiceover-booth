# CLAW voiceover booth

A phone-first page for narrating CLAW videos. Pick an edition, pick a section. Its clip plays muted, with the current script line shown big underneath. Talk along, play the take back against the picture, then upload it.

- **Static, no third-party code.** One HTML file, `app.js`, `style.css`, and IBM Plex fonts (OFL, `fonts/OFL-IBM-Plex.txt`). A strict CSP lets the page talk only to itself and `api.github.com`.
- **Takes go to your own private repo**, never this one. Each take is committed with a fine-grained GitHub token that you paste once under **Settings**. The token is stored only in that browser's localStorage. It needs one repository and **Contents: Read and write**, nothing more.
- **Editions** are published here by the research repo's `videos/_kit/booth.py publish`:
  - `editions.json`: the list
  - `editions/<id>/edition.json`: sections with start, duration and timed script lines
  - `editions/<id>/video.mp4`: 720p and silent

  They're removed with `booth.py retire` once the voiced cut is done.

Served by GitHub Pages from `main`.
