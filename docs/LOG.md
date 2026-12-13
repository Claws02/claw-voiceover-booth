# Work log: claw-voiceover-booth

Newest first. One entry per piece of work, written in the same PR as the work:
what was done, how it was checked, and what's left. Plans live in [`STATUS.md`](STATUS.md).

## 2026-12-13 · Test script for the daily CLAW video

- **Did:** Added the test edition `2026-12-12_tech-48h-roundup-test` (6 chunks, 37 lines, 445 words) and its `editions.json` entry, in the same format `booth.py publish` writes.
- **Verified:** The script that wrote it regenerated the existing Dec 8 `edition.json` byte for byte, so the format matches. Not opened on a phone.
- **Left:** Retire the test edition after Caleb's practice read.

## 2026-12-12 · Adopt the CLAW repo standard

- **Did:** Added `docs/STATUS.md` (this repo's hand-off), `docs/LOG.md`, the session protocol in `CLAUDE.md` and the `.claude/hooks/docs-check.sh` Stop hook, which stops a session once if it changed files but not these two docs. Added a `CLAUDE.md`.
- **Verified:** The hook was run against a scratch repo: clean tree passes, a code change without docs is stopped with the message, the second stop is let through, work plus docs passes. Links in moved files were checked with grep.
- **Left:** None.

## Before this log

Built Dec 7 to 8, 2026: recording as WAV through Web Audio, iPhone playback fixes, the karaoke flow, and the Dec 8 edition.
