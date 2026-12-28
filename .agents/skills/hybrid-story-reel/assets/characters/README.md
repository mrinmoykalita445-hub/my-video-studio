# Character Sprites (`assets/characters/`)

Drop transparent PNG character sprites here for 2.5D hybrid rendering:

- **Format:** PNG with alpha transparency (`RGBA`), sRGB color space.
- **Recommended size:** `768 × 1024` or `1024 × 1365` (3:4 portrait aspect).
- **Art direction:** Flat fills, bold dark ink outlines (`#1a1614`, ~6–10 px at 1024 px height), expressive face, facing forward/slightly 3/4.
- **Naming convention:** `<character_id>_<pose>.png` (e.g., `hero_happy.png`, `hero_surprised.png`, `hero_talking.png`).
- **Fallback:** If a sprite path is omitted in `script.json` or the file does not exist, `template/scene.js` automatically draws a clean procedural Canvas2D stick-figure placeholder with bold ink outlines, expressive eyes/brows, blinking, and talking mouth pulse.
