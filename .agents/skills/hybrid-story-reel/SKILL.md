---
name: hybrid-story-reel
description: Build reusable 1080×1920 vertical (9:16) stylized 3D cel-shaded explainer Reels at 30 fps (max 60 s) with zero burned-in captions, articulated rounded 3D characters, beveled props with subtle glowing accent arrows, crisp toon gradient maps, black ink outlines, warm studio lighting with soft contact shadows, shallow depth-of-field blur, shot-director camera choreography, and an FFmpeg audio pipeline (voiceover + -18 dB ducked BGM + whoosh/pop SFX).
---

# Hybrid Story Reel (Stylized 3D Cel-Shaded Explainer Template)

Reusable vertical storytelling pipeline pairing **`threejs-skills`** (`threejs-fundamentals`, `threejs-materials`, `threejs-lighting`, `threejs-postprocessing`) with **`shot-director`** camera choreography to produce clean, **caption-free** **1080×1920 (9:16), 30 fps, ≤60 s** `output.mp4` Reels ready for manual captions in post.

## Visual Identity & Technical Specs

| Property | Spec |
|---|---|
| Resolution & Aspect | `1080 × 1920` (9:16 vertical) |
| Frame Rate | `30 fps` deterministic capture |
| Max Duration | `60.0 s` (hard-enforced by `scripts/render_reel.py`) |
| Captions | **None.** Zero burned-in text or captions so you can style/add captions manually later. Optional `speakingRanges[]` animate mouth/gestures; `sfxCues[]` trigger subtle `pop` accents. |
| 3D Cel-Shaded Style | `MeshToonMaterial` with a crisp **4-step nearest-neighbor `DataTexture` `gradientMap`** (linear scalar space), **subtle black ink outlines (`#1b1614`)** via inverted-hull `BackSide` shells on smooth organic meshes + `EdgesGeometry` linework on beveled architectural props. |
| Character & Props | **Smooth articulated 3D rounded character** (`CapsuleGeometry` torso/limbs, beveled rounded sneakers with `#FFD43B` sole stripes, sculpted hair cap/swoosh, glossy 3D pill eyes with glint beads, blinking, articulated elbows/hands, living breath & speech gestures — zero stick figures). Clean **`RoundedBoxGeometry` / `LatheGeometry` / beveled `ExtrudeGeometry`** props and subtle glowing `#FFD43B` / emerald accent arrows. |
| Lighting & Shadows | Bright warm directional studio lighting (`PCFSoftShadowMap` `2048×2048`, hemisphere fill, cool-lavender rim light) + **soft Gaussian radial contact shadows** grounded under character and floor props. |
| Depth of Field | `EffectComposer` → `RenderPass` → `BokehPass` (auto-focused on hero focal plane) → `OutputPass` for a clean shallow DoF background feel. |
| Camera (`shot-director`) | Dynamic cuts every **2–4 seconds**, timed to voiceover beats. Smooth **cubic ease-in-out** (`inOut`) camera `orbit`, `push_in`, `pull_out`, `cutaway` (orbit + dolly), `truck`, `pedestal`, `zoom`, and `dolly_zoom`. **Frame 0 is the poster** — always open on a composed, lit frame. |
| Audio (FFmpeg) | User-provided `voiceover.mp3` or `voiceover.wav`. Auto-trim optional (`--no-trim-silence` preserves exact timing), background music **ducked to `-18 dB`** under speech with smooth end fade-out (`2.0 s`), and subtle procedural `whoosh` (cut) / `pop` (beat) SFX cues. |

## Folder Structure

```text
.agents/skills/hybrid-story-reel/
├── SKILL.md
├── assets/
│   ├── characters/     # Optional custom assets
│   ├── bgm/            # Background music track (e.g., warm_bed.mp3)
│   └── sfx/            # Optional whoosh.wav and pop.wav (auto-synthesized if absent)
├── scripts/
│   └── render_reel.py  # Playwright deterministic capture + FFmpeg audio/video mux
└── template/
    ├── index.html      # Clean 1080×1920 WebGL viewport (NO captions/text)
    ├── scene.js        # 3D cel-shaded explainer engine, articulated character, props, camera rig
    ├── script.example.json
    └── package.json
```

## Available Stylized 3D Environments

- `casino_lobby` — warm cream/terracotta lobby, crimson runner, fluted brass pillars, empty recessed dashed clock ring (no hands/numbers/windows), pulsing `#FFD43B` beveled accent arrow.
- `velvet_hall` — coral/brass cutaway stage, glowing floor ring, warm circular backdrop disc, floating beveled 3D poker chips with edge pips.
- `casino_floor` — aisle of beveled `RoundedBoxGeometry` slot machines with 3D cylindrical reel drums (abstract icon gems), curved pull levers, glowing floor chevron arrow.
- `blackout_window` — sealed arched brass window frame, plush rounded velvet drapes, 3D sun & crescent moon behind a coral barrier bar, pulsing accent arrow.
- `casino_lounge` — beveled brass cocktail table, smooth `LatheGeometry` martini glass with amber liquid/cherry/straw, backlit rounded `LatheGeometry` bar bottles with cork caps.
- `casino_maze` — angled slot-machine cutaway labyrinth with winding glowing yellow floor arrows toward a glowing emerald exit portal archway.
- `warm_studio` — clean neutral editorial explainer stage with rounded color-block pillars and glowing accent arrow.

## Usage & Google Colab T4 GPU Rendering

```bash
# Quick still previews (1080x1920 PNG) without rendering the full video
python3 .agents/skills/hybrid-story-reel/scripts/render_reel.py \
  --script .agents/skills/hybrid-story-reel/template/script.example.json \
  --preview-times 1.4,19.4,26.8 \
  --preview-dir ./previews

# Full video render (recommended on Google Colab T4 GPU with --gpu)
python3 .agents/skills/hybrid-story-reel/scripts/render_reel.py \
  --voiceover alex_puck_line_preview_48khz.wav \
  --script .agents/skills/hybrid-story-reel/template/script.example.json \
  --bgm warm_bed.wav \
  --no-trim-silence \
  --bgm-duck-db -18 \
  --fade-out 2.0 \
  --gpu \
  --output output.mp4
```

### Dependencies
- **Python 3.10+**, `playwright` (`pip install playwright && playwright install chromium`)
- **FFmpeg & FFprobe** on `PATH`
- **Three.js r175** loaded via CDN import map inside `template/index.html`

## Review Checklist
- Zero burned-in text, captions, or UI chrome anywhere in the `1080×1920` frame.
- Crisp 4-step cel-shading bands and subtle `#1b1614` ink outlines on every hero mesh and beveled prop.
- Smooth articulated 3D rounded character grounded with a soft Gaussian radial contact shadow.
- Smooth cubic ease-in-out camera `orbit`, `push_in`, and `cutaway` moves timed every `2–4 s` to the voiceover beats.
- FFmpeg mix keeps voiceover crisp above BGM (`-18 dB`, smooth `2.0 s` fade-out) with subtle `whoosh`/`pop` SFX.
