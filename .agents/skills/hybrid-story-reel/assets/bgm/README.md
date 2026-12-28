# Background Music (`assets/bgm/`)

Drop an optional background music track here (`.mp3` or `.wav`, royalty-free).

- `scripts/render_reel.py` loops or trims the track to match the voiceover duration.
- Speech ducking defaults to **`-18 dB`** beneath the voiceover with a smooth **2.0 s fade-out** at the end.
- Pass `--bgm path/to/track.mp3` (or set `meta.bgm` in `script.json`) to select a specific file.
