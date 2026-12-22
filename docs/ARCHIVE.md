# Archived features

## Fruit slots (removed 2026-12-22, kept for later)

The full version is on the branch `archive/slots` (commit 0ad1030):

- `app/lib/slots/machine_view.dart`: the 5x3 machine (chrome/gold cabinet, marquee, metal panel, SPIN).
- `app/lib/slots/slots_screen.dart`: the screen and the home tile.
- `app/assets/slots/`: symbols rendered in Blender by `app/tool/render_slot_symbols.py`.
- `app/lib/preview/slots_preview.dart`: the browser preview (built by `preview.yml`).
- `server/modules/src/36_slots.ts`: free fun points (never dinars), server-drawn spins, ~97% payback;
  tests `server/modules/test/slots.mjs` and `slots_rtp.mjs`.

To bring it back: `git checkout archive/slots -- <those paths>`, then register `slots_state` and
`slots_spin` in `99_main.ts`, add `assets/slots/` to `pubspec.yaml`, the home tile, and the preview
and test steps in the workflows.
