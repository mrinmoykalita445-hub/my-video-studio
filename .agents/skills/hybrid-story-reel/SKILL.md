---
name: hybrid-story-reel
description: Build reusable 1080×1920 vertical (9:16) 2.5D hybrid story Reels at 30 fps (max 60 s) combining bold-outlined 2D cartoon characters (transparent PNG sprites or expressive procedural canvas stick-figures) inside cel-shaded Three.js 3D worlds with warm lighting, shallow depth-of-field blur, black ink outlines, shot-director camera moves, yellow-highlighted word-synced captions, and an FFmpeg audio pipeline (voiceover + -18 dB ducked BGM + whoosh/pop SFX).
---

# Hybrid Story Reel (2.5D Vertical Reel Template)

Reusable vertical storytelling pipeline pairing **`threejs-skills`** (`threejs-fundamentals`, `threejs-materials`, `threejs-lighting`, `threejs-postprocessing`) with **`shot-director`** camera choreography to produce polished **1080×1920 (9:16), 30 fps, ≤60 s** `output.mp4` Reels.

## Visual Identity & Technical Specs

| Property | Spec |
|---|---|
| Resolution & Aspect | `1080 × 1920` (9:16 vertical) |
| Frame Rate | `30 fps` deterministic capture |
| Max Duration | `60.0 s` (hard-enforced by `scripts/render_reel.py`) |
| 3D World Style | Stylized cel-shaded Three.js (`MeshToonMaterial` + 3-step nearest-neighbor `DataTexture` `gradientMap`), warm key/rim/hemisphere lighting, subtle black ink inverted-hull outlines (`#1a1614`), shallow depth-of-field background blur (`BokehPass` focused on the active character plane) |
| 2D Characters | **Preferred:** transparent PNG sprites loaded from `assets/characters/` (bold dark outlines, sRGB, `alphaTest: 0.1`, subtle breathing/talking bob). **Fallback:** procedural Canvas2D stick-figure characters with bold ink outlines, expressive eyes/eyebrows (`neutral`, `happy`, `surprised`, `worried`, `focused`, `talking`), blinking, and speech-pulse mouth animation. |
| Camera (`shot-director`) | Dynamic cuts every **2–4 seconds**, timed to voiceover beats. One sealed move per shot (explicit start, end, speed, easing, and holds). Vertical-first framing: prioritize `tilt`, `pedestal`, `push_in`, `pull_out`, and depth parallax; use `truck`/`pan`/`orbit` sparingly. **Frame 0 is the poster** — always open on a composed, lit frame, never black. |
| Captions | Bold white sans-serif with crisp dark stroke and drop shadow, centered in the **lower-middle safe zone** (`bottom: 24%`, keeping Reels/Shorts/TikTok UI chrome clear). Show **1–3 words at a time**, synced to voiceover timestamps, with the active word highlighted in **warm yellow (`#FFD43B`)**. |
| Audio (FFmpeg) | User-provided `voiceover.mp3` or `voiceover.wav` (~60 s). Auto-trim leading/trailing dead air (`silenceremove`), layer optional BGM **ducked to -18 dB under speech** with smooth end fade-out, and insert light SFX (`whoosh` on scene cuts, `pop` on emphasis words). |

## Folder Structure

Place this skill under `.agents/skills/hybrid-story-reel/`. Your project workspace mirrors the `assets/` folders when supplying custom media:

```text
.agents/skills/hybrid-story-reel/
├── SKILL.md
├── assets/
│   ├── characters/     # Transparent PNG character sprites (e.g., hero_happy.png)
│   ├── bgm/            # Background music track (e.g., warm_bed.mp3)
│   └── sfx/            # Optional whoosh.wav and pop.wav (auto-synthesized if absent)
├── scripts/
│   └── render_reel.py  # End-to-end build pipeline: Playwright frame capture + FFmpeg audio/video mux
└── template/
    ├── index.html      # 1080×1920 WebGL viewport + safe-zone yellow-highlight caption overlay
    ├── scene.js        # Cel-shaded 3D stage, ink outlines, DoF, 2D sprites/placeholders, shot-director camera rig
    ├── script.example.json
    └── package.json
```

## Workflow

1. **Plan the beats with `shot-director`.**
   - Break the ~60 s voiceover into beats spaced **2–4 seconds** apart.
   - Check `shot-director/references/cheat-sheets.md` to pick each move by *feeling* or *scene task* — never stack more than one main move per shot without a trigger.
   - Verify **look-alike pairs** (`shot-director/references/moves.md`): use `push_in` (dolly) for intimacy and parallax, `zoom` (FOV) only for optical emphasis/comedy punch, `tilt` to reveal height, `pedestal` to rise vertically with a level lens.
   - Keep characters framed in the upper-middle third so the lower-middle caption safe zone (`bottom: 24%`) stays unobstructed.

2. **Author `script.json`.**
   - Define `meta` (`width`, `height`, `fps`, `maxDuration`, `bgm`, `bgmDuckDb`).
   - List `scenes[]` with `start`, `end`, `environment` preset (`warm_studio`, `cozy_desk`, `sunset_street`), `character` (`id`, `sprite` path optional, `expression`, `accentColor`, `position`), `camera` (sealed `move`, `from`, `to`, `fovFrom`, `fovTo`, `ease`), and `sfx` (auto-adds `whoosh` on cuts unless disabled).
   - List `captions[]` word-level entries (`word`, `start`, `end`, optional `emphasis: true` to trigger a `pop` SFX).

3. **Add optional assets.**
   - Drop transparent PNG sprites into `assets/characters/` (bold outline, transparent alpha, facing camera). Leave `sprite` omitted to use procedural expressive cartoon stick-figures automatically.
   - Drop a royalty-free music bed into `assets/bgm/` (`.mp3` or `.wav`).
   - Drop `whoosh.wav` and `pop.wav` into `assets/sfx/`, or let `render_reel.py` synthesize clean procedural WAVs automatically.

4. **Render `output.mp4`.**
   ```bash
   python3 .agents/skills/hybrid-story-reel/scripts/render_reel.py \
     --voiceover path/to/voiceover.mp3 \
     --script path/to/script.json \
     --bgm assets/bgm/warm_bed.mp3 \
     --output output.mp4
   ```

   Useful flags:
   - `--no-trim-silence`: keep original leading/trailing silence in `voiceover`.
   - `--bgm-duck-db -18`: background music volume under speech (default `-18`).
   - `--fade-out 2.0`: smooth BGM fade-out duration at the end (seconds).
   - `--no-sfx`: disable automatic `whoosh` / `pop` cues.
   - `--assets-dir path/to/assets`: override default `assets/` directory.

## Three.js Implementation Rules (from `threejs-skills`)

- **`threejs-materials`**: Use `MeshToonMaterial` with a 3-step nearest-neighbor `DataTexture` `gradientMap` (keep default linear color space on the scalar gradient map; set `THREE.SRGBColorSpace` on all color textures, PNG sprites, and Canvas2D character textures).
- **`threejs-lighting`**: Warm hemisphere fill + golden directional key light + rim light; pair with a subtle matching `Fog` to separate foreground character from stylized background silhouettes.
- **`threejs-postprocessing`**: Chain `RenderPass` → `BokehPass` (shallow DoF focused on the active character depth plane) → `OutputPass` inside `EffectComposer`. When disabling DoF or running without post-processing, render directly through `renderer.render(scene, camera)`.
- **Black ink outlines**: Attach a cloned geometry with `MeshBasicMaterial({ color: 0x1a1614, side: THREE.BackSide })` scaled ~`1.03–1.04×` to every cel-shaded 3D mesh for clean comic ink edges.
- **Deterministic rendering**: Do not drive animation with `Date.now()` or `requestAnimationFrame` deltas during capture. Expose `window.__setFrame(timeSec)` so headless Playwright renders exact `30 fps` frames with zero dropped frames or jitter.

## Supported `shot-director` Camera Presets

| `move` | Physical behavior | Best for (9:16) |
|---|---|---|
| `static` | Locked position, rotation, and FOV | Key punchline, deadpan reaction, clean hero poster |
| `push_in` | Real dolly toward subject (parallax) | Rising realization, intimacy, emphasis |
| `pull_out` | Real dolly away from subject | Revealing setting/scale, ending beat |
| `truck` | Lateral camera slide (strong parallax) | Passing foreground props, transition energy |
| `pan` | Horizontal rotation in place | Connecting two props/characters |
| `tilt` | Vertical rotation in place | Revealing height in 9:16 vertical space |
| `pedestal` | Vertical lift/descend, level lens | Clearing desk/foreground smoothly in 9:16 |
| `orbit` | Partial arc around subject | Dramatic beat shift, hero intro |
| `zoom` | Optical FOV change (no camera travel) | Sudden reaction punch, detail lock |
| `dolly_zoom` | Opposite dolly + FOV compensation | Shock, vertigo, comedic panic |

## Dependencies

- **Python 3.10+**, `playwright` (`pip install playwright && playwright install chromium`)
- **FFmpeg & FFprobe** on `PATH`
- **Three.js** loaded via CDN import map inside `template/index.html` (or local `node_modules/three` if installed in `template/`)

## Review Checklist (before publishing)

- First frame (`t = 0.0 s`) is a crisp, composed poster frame with visible character and readable warm lighting.
- Cuts land every **2–4 s** with zero drifting unsealed camera moves.
- Captions show **1–3 words**, active word is **`#FFD43B`**, dark stroke keeps text legible over bright props, and text sits inside the lower-middle safe zone.
- Voiceover sits clearly above BGM (ducked `-18 dB`), BGM fades smoothly at the end, and `whoosh`/`pop` SFX feel light rather than distracting.
- Output metadata confirms `1080×1920`, `30 fps`, H.264 (`yuv420p`), AAC audio, duration `≤ 60 s`.
