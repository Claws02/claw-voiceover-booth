# CLAW voiceover booth: context for Claude

A static page (GitHub Pages): `index.html`, `app.js`, `style.css`. Editions are text in `editions/` listed in `editions.json`. Takes upload to GitHub from the phone.

## Run / verify

```
npx --yes http-server -p 8000 -c-1 .    # then open http://localhost:8000
```

Recording needs a real phone (HTTPS on Pages). After a change, load an edition, tap Next and Again, play a take back.

## Rules

- A new edition: add its folder under `editions/` and an entry in `editions.json`.
- Never put a token in the repo; Settings keeps it on the device.

## Session protocol (CLAW repo standard v1)

- **Start:** read `docs/STATUS.md` before anything else. It's the hand-off: state, what's in flight, next up.
- **Finish:** in the same branch/PR as the work, add a dated entry at the top of `docs/LOG.md`
  (did / verified / left) and refresh `docs/STATUS.md` (In flight, Next up, Waiting on Caleb).
  `.claude/hooks/docs-check.sh` stops the session once if code changed and these didn't.
- Long-range plans stay in their own docs (`docs/ROADMAP.md` etc.); STATUS links to them, it doesn't copy them.
- Dated one-off reports (audits, reviews) go in `docs/archive/` once they're acted on.
