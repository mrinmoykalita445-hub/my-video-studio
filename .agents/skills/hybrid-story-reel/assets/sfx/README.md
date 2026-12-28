# Sound Effects (`assets/sfx/`)

Optional custom SFX files used by `scripts/render_reel.py`:

- `whoosh.wav` — light transition sweep played on scene cuts (every 2–4 s).
- `pop.wav` — crisp pop/click accent played on caption words marked `"emphasis": true`.

If either file is missing, `scripts/render_reel.py` automatically synthesizes clean procedural WAVs (filtered noise sweep for `whoosh`, short pitch-swept sine pop for `pop`) into a temporary build folder with zero external dependencies.
