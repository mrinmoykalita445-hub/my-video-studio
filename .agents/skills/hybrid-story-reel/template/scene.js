import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { BokehPass } from "three/addons/postprocessing/BokehPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

const WIDTH = 1080;
const HEIGHT = 1920;
const INK_COLOR = 0x1b1614;

/**
 * Crisp 4-step nearest-neighbor gradientMap for clean editorial cel shading.
 * Scalar lookup map: keep default linear color space (never SRGBColorSpace).
 */
function createToonGradientMap() {
  const data = new Uint8Array([
    108, 108, 108, 255, // clean warm shadow band
    166, 166, 166, 255, // mid-shadow transition
    218, 218, 218, 255, // main lit surface
    255, 255, 255, 255, // crisp rim/key band
  ]);
  const tex = new THREE.DataTexture(data, 4, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Soft radial Gaussian contact shadow texture so props & character feel grounded.
 */
function createContactShadowTexture() {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  const grad = ctx.createRadialGradient(size / 2, size / 2, size * 0.05, size / 2, size / 2, size * 0.48);
  grad.addColorStop(0.0, "rgba(38, 24, 16, 0.44)");
  grad.addColorStop(0.42, "rgba(38, 24, 16, 0.24)");
  grad.addColorStop(0.75, "rgba(38, 24, 16, 0.07)");
  grad.addColorStop(1.0, "rgba(38, 24, 16, 0.0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function addContactShadow(parent, shadowTex, x, z, radiusX, radiusZ = radiusX, opacity = 0.85, y = 0.015) {
  const geo = new THREE.PlaneGeometry(radiusX * 2, radiusZ * 2);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    opacity,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, y, z);
  mesh.renderOrder = 1;
  parent.add(mesh);
  return mesh;
}

/**
 * Shared cel-shaded mesh helper with subtle black ink outline:
 * - inverted-hull BackSide shell for smooth rounded silhouettes
 * - optional crisp EdgesGeometry linework for beveled/architectural props
 */
function createCelMesh(geometry, colorHex, gradientMap, opts = {}) {
  const {
    outlineScale = 1.032,
    outlineColor = INK_COLOR,
    outline = true,
    edges = false,
    edgeThreshold = 26,
    edgeOpacity = 0.45,
    castShadow = true,
    receiveShadow = true,
  } = typeof opts === "number" ? { outlineScale: opts } : opts;

  const group = new THREE.Group();
  const mat = new THREE.MeshToonMaterial({
    color: colorHex,
    gradientMap,
  });
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  group.add(mesh);

  if (outline && outlineScale > 1.0) {
    const hullMat = new THREE.MeshBasicMaterial({
      color: outlineColor,
      side: THREE.BackSide,
    });
    const hull = new THREE.Mesh(geometry, hullMat);
    hull.scale.setScalar(outlineScale);
    group.add(hull);
  }

  if (edges) {
    const edgeGeo = new THREE.EdgesGeometry(geometry, edgeThreshold);
    const lineMat = new THREE.LineBasicMaterial({
      color: outlineColor,
      transparent: edgeOpacity < 1,
      opacity: edgeOpacity,
    });
    group.add(new THREE.LineSegments(edgeGeo, lineMat));
  }

  group.userData.primaryMesh = mesh;
  return group;
}

/**
 * Subtle glowing beveled 3D accent arrow (ExtrudeGeometry) — zero text, pure explainer visual.
 */
function createGlowArrow(colorHex = 0xffd43b, size = 0.65) {
  const g = new THREE.Group();
  const s = size;
  const shape = new THREE.Shape();
  shape.moveTo(0, s * 0.68);
  shape.lineTo(s * 0.48, s * 0.12);
  shape.lineTo(s * 0.19, s * 0.12);
  shape.lineTo(s * 0.19, -s * 0.56);
  shape.lineTo(-s * 0.19, -s * 0.56);
  shape.lineTo(-s * 0.19, s * 0.12);
  shape.lineTo(-s * 0.48, s * 0.12);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: s * 0.16,
    bevelEnabled: true,
    bevelThickness: s * 0.045,
    bevelSize: s * 0.035,
    bevelSegments: 3,
  });
  geo.center();

  const coreMat = new THREE.MeshBasicMaterial({ color: colorHex });
  const core = new THREE.Mesh(geo, coreMat);
  g.add(core);

  // Subtle ink contour
  const hull = new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({ color: INK_COLOR, side: THREE.BackSide })
  );
  hull.scale.set(1.07, 1.07, 1.15);
  g.add(hull);

  // Soft translucent outer glow aura
  const aura = new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    })
  );
  aura.scale.set(1.28, 1.24, 1.45);
  g.add(aura);

  g.userData.isAnimatedArrow = true;
  return g;
}

/**
 * Stylized beveled 3D poker chip with edge stripes (zero text).
 */
function createPokerChip(gradientMap, mainColor, stripeColor, radius = 0.36) {
  const g = new THREE.Group();
  const disc = createCelMesh(
    new THREE.CylinderGeometry(radius, radius, radius * 0.2, 28),
    mainColor,
    gradientMap,
    { outlineScale: 1.045, edges: true, edgeThreshold: 38, edgeOpacity: 0.35 }
  );
  g.add(disc);

  // Cream inlay ring
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(radius * 0.68, radius * 0.055, 8, 28),
    new THREE.MeshToonMaterial({ color: 0xfff5e6, gradientMap })
  );
  ring.rotation.x = Math.PI / 2;
  ring.position.y = radius * 0.1;
  g.add(ring);

  const ringBot = ring.clone();
  ringBot.position.y = -radius * 0.1;
  g.add(ringBot);

  // Center jewel dot
  const dot = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.28, radius * 0.28, radius * 0.22, 18),
    new THREE.MeshToonMaterial({ color: stripeColor, gradientMap })
  );
  g.add(dot);

  // 6 crisp rim pips around the edge
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const pip = new THREE.Mesh(
      new THREE.BoxGeometry(radius * 0.14, radius * 0.22, radius * 0.12),
      new THREE.MeshToonMaterial({ color: 0xfff5e6, gradientMap })
    );
    pip.position.set(Math.cos(a) * radius * 0.96, 0, Math.sin(a) * radius * 0.96);
    pip.rotation.y = -a;
    g.add(pip);
  }
  return g;
}

/**
 * Clean beveled 3D slot machine with rounded corners, abstract glowing reel drums,
 * rounded lever knob, and soft contact shadow (zero text!).
 */
function createSlotMachine(gradientMap, shadowTex, bodyColor, accentColor, x, z, rotY = 0) {
  const g = new THREE.Group();

  // Base pedestal (beveled RoundedBoxGeometry)
  const base = createCelMesh(
    new RoundedBoxGeometry(1.06, 0.92, 0.86, 4, 0.08),
    0x3f2e2b,
    gradientMap,
    { outlineScale: 1.03, edges: true, edgeThreshold: 32, edgeOpacity: 0.35 }
  );
  base.position.set(0, 0.46, 0);
  g.add(base);

  // Brass foot trim
  const trim = createCelMesh(
    new RoundedBoxGeometry(1.1, 0.1, 0.9, 3, 0.03),
    0xe5b24d,
    gradientMap,
    { outlineScale: 1.03 }
  );
  trim.position.set(0, 0.92, 0);
  g.add(trim);

  // Main rounded cabinet body
  const body = createCelMesh(
    new RoundedBoxGeometry(0.98, 1.32, 0.78, 5, 0.12),
    bodyColor,
    gradientMap,
    { outlineScale: 1.032, edges: true, edgeThreshold: 34, edgeOpacity: 0.32 }
  );
  body.position.set(0, 1.56, 0);
  g.add(body);

  // Recessed cream reel screen frame
  const bezel = createCelMesh(
    new RoundedBoxGeometry(0.82, 0.52, 0.12, 4, 0.04),
    0x271e1b,
    gradientMap,
    { outlineScale: 1.02 }
  );
  bezel.position.set(0, 1.66, 0.37);
  g.add(bezel);

  // 3 glowing rounded reel drums with abstract iconic color tiles (no text!)
  const tileCols = [0xffd43b, 0xff6b57, 0x45b883];
  for (let r = 0; r < 3; r++) {
    const drum = createCelMesh(
      new THREE.CylinderGeometry(0.18, 0.18, 0.2, 18),
      0xfff8ec,
      gradientMap,
      { outlineScale: 1.04 }
    );
    drum.rotation.z = Math.PI / 2;
    drum.position.set(-0.23 + r * 0.23, 1.66, 0.38);
    g.add(drum);

    // Glossy geometric symbol gem on each reel face
    const gem = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.068, 0),
      new THREE.MeshBasicMaterial({ color: tileCols[(r + Math.round(Math.abs(x * 3))) % 3] })
    );
    gem.position.set(-0.23 + r * 0.23, 1.66, 0.56);
    gem.scale.set(0.95, 1.25, 0.45);
    g.add(gem);
  }

  // Beveled button tray
  const tray = createCelMesh(
    new RoundedBoxGeometry(0.88, 0.14, 0.28, 3, 0.04),
    0x2d2320,
    gradientMap,
    { outlineScale: 1.03 }
  );
  tray.position.set(0, 1.2, 0.42);
  g.add(tray);

  for (let b = 0; b < 3; b++) {
    const btn = new THREE.Mesh(
      new THREE.CylinderGeometry(0.052, 0.058, 0.06, 14),
      new THREE.MeshBasicMaterial({ color: b === 1 ? 0xffd43b : 0xff6b57 })
    );
    btn.position.set(-0.22 + b * 0.22, 1.29, 0.46);
    g.add(btn);
  }

  // Rounded glowing marquee cap
  const top = createCelMesh(
    new RoundedBoxGeometry(0.96, 0.34, 0.64, 4, 0.1),
    accentColor,
    gradientMap,
    { outlineScale: 1.035 }
  );
  top.position.set(0, 2.34, -0.02);
  g.add(top);

  const dome = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.095, 0.06, 8, 14),
    new THREE.MeshBasicMaterial({ color: 0xffe48f })
  );
  dome.position.set(0, 2.6, -0.02);
  g.add(dome);

  // Curved lever arm + glossy coral ball knob
  const leverCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.49, 1.48, 0.04),
    new THREE.Vector3(0.64, 1.54, 0.06),
    new THREE.Vector3(0.66, 1.98, 0.08),
  ]);
  const lever = createCelMesh(
    new THREE.TubeGeometry(leverCurve, 14, 0.036, 10, false),
    0xe2d5c4,
    gradientMap,
    { outlineScale: 1.07, castShadow: false }
  );
  g.add(lever);

  const knob = createCelMesh(
    new THREE.SphereGeometry(0.11, 16, 14),
    0xff6b57,
    gradientMap,
    { outlineScale: 1.08 }
  );
  knob.position.set(0.66, 2.02, 0.08);
  g.add(knob);

  if (shadowTex) {
    addContactShadow(g, shadowTex, 0, 0, 0.85, 0.72, 0.75, 0.012);
  }

  g.position.set(x, 0, z);
  g.rotation.y = rotY;
  return g;
}

/**
 * Smooth LatheGeometry bottle with cork cap for bar/lounge scenes.
 */
function createRoundedBottle(gradientMap, colorHex, heightScale = 1.0) {
  const pts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.17, 0.0),
    new THREE.Vector2(0.2, 0.06),
    new THREE.Vector2(0.2, 0.62 * heightScale),
    new THREE.Vector2(0.16, 0.78 * heightScale),
    new THREE.Vector2(0.075, 0.9 * heightScale),
    new THREE.Vector2(0.075, 1.18 * heightScale),
    new THREE.Vector2(0.092, 1.2 * heightScale),
    new THREE.Vector2(0.082, 1.24 * heightScale),
    new THREE.Vector2(0.0, 1.24 * heightScale),
  ];
  const g = new THREE.Group();
  g.add(createCelMesh(new THREE.LatheGeometry(pts, 20), colorHex, gradientMap, { outlineScale: 1.055 }));
  // Cream minimalist paper label band (no text!)
  const label = new THREE.Mesh(
    new THREE.CylinderGeometry(0.205, 0.205, 0.24 * heightScale, 20, 1, true),
    new THREE.MeshToonMaterial({ color: 0xfff5e6, gradientMap })
  );
  label.position.y = 0.36 * heightScale;
  g.add(label);
  // Cork stopper
  const cork = createCelMesh(
    new THREE.CylinderGeometry(0.068, 0.062, 0.14, 14),
    0xc89a64,
    gradientMap,
    { outlineScale: 1.08 }
  );
  cork.position.y = 1.28 * heightScale;
  g.add(cork);
  return g;
}

/**
 * Smooth, articulated 3D rounded cel-shaded explainer character.
 * Zero stick-figure primitives: capsules, rounded sneakers, beveled collar,
 * sculpted hair swoosh, 3D pill eyes with sparkles, articulated elbows & hands.
 */
class ExplainerCharacter {
  constructor(gradientMap) {
    this.gradientMap = gradientMap;
    this.root = new THREE.Group();
    this.bodyPivot = new THREE.Group();
    this.root.add(this.bodyPivot);

    // Materials cached so shirt/accent colors swap cleanly per scene
    this.shirtMat = new THREE.MeshToonMaterial({ color: 0x3b7b99, gradientMap });
    this.accentMat = new THREE.MeshToonMaterial({ color: 0xffd43b, gradientMap });
    this.pantsMat = new THREE.MeshToonMaterial({ color: 0x2f2826, gradientMap });
    this.skinMat = new THREE.MeshToonMaterial({ color: 0xfbe7d0, gradientMap });
    this.hairMat = new THREE.MeshToonMaterial({ color: 0x33241f, gradientMap });
    this.shoeMat = new THREE.MeshToonMaterial({ color: 0xfff6e8, gradientMap });

    const addPart = (parent, geo, mat, outlineScale = 1.042, receiveShadow = false) => {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = true;
      m.receiveShadow = receiveShadow;
      parent.add(m);
      const hull = new THREE.Mesh(
        geo,
        new THREE.MeshBasicMaterial({ color: INK_COLOR, side: THREE.BackSide })
      );
      hull.scale.setScalar(outlineScale);
      parent.add(hull);
      return m;
    };

    // --- Pelvis / Torso (smooth rounded capsule form) ---
    this.torsoGroup = new THREE.Group();
    this.torsoGroup.position.set(0, 1.18, 0);
    this.bodyPivot.add(this.torsoGroup);

    const torsoGeo = new THREE.CapsuleGeometry(0.32, 0.44, 12, 24);
    addPart(this.torsoGroup, torsoGeo, this.shirtMat, 1.038, false);

    // Stylized rounded collar ring
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.058, 12, 28), this.accentMat);
    collar.rotation.x = Math.PI / 2;
    collar.position.set(0, 0.41, 0);
    this.torsoGroup.add(collar);

    // Clean lower waist / pants pelvis cap enclosing lower capsule seam seamlessly
    const pelvis = new THREE.Mesh(
      new THREE.SphereGeometry(0.338, 24, 16, 0, Math.PI * 2, Math.PI * 0.46, Math.PI * 0.54),
      this.pantsMat
    );
    pelvis.position.set(0, -0.22, 0);
    pelvis.castShadow = true;
    this.torsoGroup.add(pelvis);

    const hem = new THREE.Mesh(new THREE.TorusGeometry(0.326, 0.048, 12, 28), this.pantsMat);
    hem.rotation.x = Math.PI / 2;
    hem.position.set(0, -0.21, 0);
    this.torsoGroup.add(hem);

    // --- Neck & Oversized Expressive Rounded Head ---
    this.headGroup = new THREE.Group();
    this.headGroup.position.set(0, 0.86, 0.02);
    this.torsoGroup.add(this.headGroup);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.22, 16), this.skinMat);
    neck.position.set(0, -0.32, 0);
    this.headGroup.add(neck);

    const headGeo = new THREE.SphereGeometry(0.41, 32, 24);
    const headMesh = addPart(this.headGroup, headGeo, this.skinMat, 1.036, false);
    headMesh.scale.set(1.04, 0.98, 0.98);
    this.headGroup.children[1].scale.set(1.078, 1.018, 1.018);

    // Rounded ears
    [-0.4, 0.4].forEach((ex) => {
      const ear = new THREE.Group();
      ear.position.set(ex, -0.02, -0.02);
      addPart(ear, new THREE.SphereGeometry(0.095, 16, 14), this.skinMat, 1.075, false);
      this.headGroup.add(ear);
    });

    // Sculpted rounded hair cap + front swoosh
    const hairCap = new THREE.Group();
    hairCap.position.set(0, 0.1, -0.05);
    addPart(
      hairCap,
      new THREE.SphereGeometry(0.425, 28, 20, 0, Math.PI * 2, 0, Math.PI * 0.54),
      this.hairMat,
      1.032,
      false
    );
    const swoosh = new THREE.Group();
    swoosh.position.set(-0.1, 0.29, 0.26);
    swoosh.rotation.set(0.35, 0.18, -0.55);
    addPart(swoosh, new THREE.CapsuleGeometry(0.105, 0.22, 10, 16), this.hairMat, 1.05, false);
    hairCap.add(swoosh);
    this.headGroup.add(hairCap);

    // Cheek warmth (soft matte spheres slightly embedded)
    const cheekMat = new THREE.MeshBasicMaterial({ color: 0xffa694, transparent: true, opacity: 0.42 });
    [-0.22, 0.22].forEach((cx) => {
      const cheek = new THREE.Mesh(new THREE.SphereGeometry(0.072, 12, 10), cheekMat);
      cheek.position.set(cx, -0.08, 0.34);
      cheek.scale.set(1.15, 0.65, 0.35);
      this.headGroup.add(cheek);
    });

    // Expressive 3D pill eyes + glossy white sparkle beads
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x1a1614 });
    const glintMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.eyes = [];
    [-0.135, 0.135].forEach((ex) => {
      const eyePivot = new THREE.Group();
      eyePivot.position.set(ex, 0.03, 0.368);
      const pill = new THREE.Mesh(new THREE.CapsuleGeometry(0.044, 0.055, 6, 12), eyeMat);
      eyePivot.add(pill);
      const glint = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 8), glintMat);
      glint.position.set(0.014, 0.025, 0.042);
      eyePivot.add(glint);
      this.headGroup.add(eyePivot);
      this.eyes.push(eyePivot);
    });

    // Articulated rounded 3D eyebrows
    this.brows = [];
    [-0.145, 0.145].forEach((bx) => {
      const brow = new THREE.Mesh(new THREE.CapsuleGeometry(0.022, 0.105, 6, 10), this.hairMat);
      brow.rotation.z = Math.PI / 2;
      brow.position.set(bx, 0.17, 0.355);
      this.headGroup.add(brow);
      this.brows.push(brow);
    });

    // Clean smooth oval 3D mouth (no pinched capsule ends)
    this.mouthGroup = new THREE.Group();
    this.mouthGroup.position.set(0, -0.14, 0.368);
    this.mouthMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.058, 18, 14),
      new THREE.MeshBasicMaterial({ color: 0xc24943 })
    );
    this.mouthGroup.add(this.mouthMesh);
    this.headGroup.add(this.mouthGroup);

    // --- Articulated Arms (rounded shoulder cap -> upper arm -> elbow -> forearm -> hand) ---
    const buildArm = (side) => {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.35, 0.25, 0);
      this.torsoGroup.add(shoulder);

      // Seamless rounded shoulder ball tucked cleanly into torso
      addPart(shoulder, new THREE.SphereGeometry(0.098, 14, 12), this.shirtMat, 1.06, false);

      const upper = new THREE.Group();
      upper.position.set(0, -0.15, 0);
      addPart(upper, new THREE.CapsuleGeometry(0.092, 0.2, 8, 14), this.shirtMat, 1.065, false);
      shoulder.add(upper);

      const elbow = new THREE.Group();
      elbow.position.set(0, -0.31, 0);
      shoulder.add(elbow);

      const fore = new THREE.Group();
      fore.position.set(0, -0.15, 0);
      addPart(fore, new THREE.CapsuleGeometry(0.082, 0.19, 8, 14), this.skinMat, 1.065, false);
      elbow.add(fore);

      const hand = new THREE.Group();
      hand.position.set(0, -0.32, 0.02);
      addPart(hand, new THREE.SphereGeometry(0.105, 16, 14), this.skinMat, 1.065, false);
      const thumb = new THREE.Group();
      thumb.position.set(-side * 0.075, 0.03, 0.06);
      addPart(thumb, new THREE.SphereGeometry(0.045, 10, 10), this.skinMat, 1.08, false);
      hand.add(thumb);
      elbow.add(hand);

      return { shoulder, elbow };
    };
    this.armL = buildArm(-1);
    this.armR = buildArm(1);

    // --- Articulated Legs & Rounded Sneakers ---
    const buildLeg = (side) => {
      const hip = new THREE.Group();
      hip.position.set(side * 0.155, 0.78, 0);
      this.bodyPivot.add(hip);

      const leg = new THREE.Group();
      leg.position.set(0, -0.32, 0);
      addPart(leg, new THREE.CapsuleGeometry(0.11, 0.42, 8, 16), this.pantsMat, 1.05, false);
      hip.add(leg);

      const shoe = new THREE.Group();
      shoe.position.set(0, -0.68, 0.08);
      addPart(shoe, new RoundedBoxGeometry(0.24, 0.17, 0.4, 4, 0.07), this.shoeMat, 1.05, false);
      const sole = new THREE.Mesh(
        new RoundedBoxGeometry(0.255, 0.065, 0.42, 3, 0.025),
        this.accentMat
      );
      sole.position.set(0, -0.062, 0);
      shoe.add(sole);
      hip.add(shoe);

      return hip;
    };
    this.legL = buildLeg(-1);
    this.legR = buildLeg(1);
  }

  update({ expression = "curious", shirtColor = "#3B7B99", accentColor = "#FFD43B", talking = false, time = 0, facingAngle = 0 }) {
    this.shirtMat.color.set(shirtColor);
    this.accentMat.color.set(accentColor);

    const breath = Math.sin(time * 2.4) * 0.028;
    const sway = Math.sin(time * 1.35) * 0.032;
    this.bodyPivot.position.y = breath * 0.55;
    this.torsoGroup.position.y = 1.18 + breath;
    this.torsoGroup.rotation.z = sway * 0.6;
    this.torsoGroup.rotation.y = facingAngle + Math.sin(time * 0.9) * 0.08;
    this.headGroup.rotation.z = -sway * 0.9;
    this.headGroup.rotation.x = Math.sin(time * 1.9) * 0.045;

    const blinkPhase = time % 3.4;
    const eyeScaleY = blinkPhase > 3.24 ? Math.max(0.12, 1 - Math.sin(((blinkPhase - 3.24) / 0.16) * Math.PI)) : 1.0;
    const eyeBoost = expression === "surprised" ? 1.18 : 1.0;
    for (const e of this.eyes) {
      e.scale.set(eyeBoost, eyeScaleY * eyeBoost, 1.0);
    }

    // Crisp smooth oval mouth scales (z=0.38 so it sits cleanly on cheek surface)
    const [bL, bR] = this.brows;
    if (expression === "surprised" || expression === "curious") {
      bL.position.y = 0.21; bR.position.y = 0.21;
      bL.rotation.z = Math.PI / 2 + 0.14; bR.rotation.z = Math.PI / 2 - 0.14;
      const openY = talking ? 0.92 + Math.abs(Math.sin(time * 13)) * 0.42 : 1.05;
      this.mouthMesh.scale.set(1.02, openY, 0.38);
    } else if (expression === "focused") {
      bL.position.y = 0.155; bR.position.y = 0.155;
      bL.rotation.z = Math.PI / 2 - 0.24; bR.rotation.z = Math.PI / 2 + 0.24;
      const openY = talking ? 0.55 + Math.abs(Math.sin(time * 13)) * 0.35 : 0.42;
      this.mouthMesh.scale.set(1.18, openY, 0.38);
    } else if (expression === "worried") {
      bL.position.y = 0.185; bR.position.y = 0.185;
      bL.rotation.z = Math.PI / 2 + 0.28; bR.rotation.z = Math.PI / 2 - 0.28;
      const openY = talking ? 0.65 + Math.abs(Math.sin(time * 13)) * 0.38 : 0.52;
      this.mouthMesh.scale.set(0.92, openY, 0.38);
    } else if (expression === "happy") {
      bL.position.y = 0.2; bR.position.y = 0.2;
      bL.rotation.z = Math.PI / 2 + 0.08; bR.rotation.z = Math.PI / 2 - 0.08;
      const openY = talking ? 0.8 + Math.abs(Math.sin(time * 13)) * 0.35 : 0.72;
      this.mouthMesh.scale.set(1.38, openY, 0.38);
    } else {
      bL.position.y = 0.175; bR.position.y = 0.175;
      bL.rotation.z = Math.PI / 2; bR.rotation.z = Math.PI / 2;
      const openY = talking ? 0.55 + Math.abs(Math.sin(time * 12)) * 0.32 : 0.38;
      this.mouthMesh.scale.set(1.08, openY, 0.38);
    }

    // Expressive articulated arm poses per expression + speech gestures
    const talkWave = talking ? Math.sin(time * 5.2) * 0.18 : Math.sin(time * 1.8) * 0.05;
    if (expression === "surprised" || expression === "curious") {
      this.armL.shoulder.rotation.set(-0.45, 0, -0.45 - talkWave * 0.5);
      this.armL.elbow.rotation.set(-0.95, 0, 0);
      this.armR.shoulder.rotation.set(-0.95 + talkWave, 0, 0.62);
      this.armR.elbow.rotation.set(-1.15, 0, 0);
    } else if (expression === "happy") {
      this.armL.shoulder.rotation.set(-0.35 + talkWave * 0.4, 0, -0.35);
      this.armL.elbow.rotation.set(-0.75, 0, 0);
      this.armR.shoulder.rotation.set(-1.25 - talkWave, 0, 0.55);
      this.armR.elbow.rotation.set(-0.85, 0, 0);
    } else if (expression === "focused") {
      this.armL.shoulder.rotation.set(-0.5, 0, -0.22);
      this.armL.elbow.rotation.set(-1.15, 0, 0);
      this.armR.shoulder.rotation.set(-0.65 + talkWave, 0, 0.28);
      this.armR.elbow.rotation.set(-1.1, 0, 0);
    } else if (expression === "worried") {
      this.armL.shoulder.rotation.set(-0.72 + talkWave * 0.4, 0, -0.18);
      this.armL.elbow.rotation.set(-1.22, 0, 0);
      this.armR.shoulder.rotation.set(-0.75 - talkWave * 0.4, 0, 0.18);
      this.armR.elbow.rotation.set(-1.22, 0, 0);
    } else {
      this.armL.shoulder.rotation.set(-0.12 + talkWave * 0.3, 0, -0.18);
      this.armL.elbow.rotation.set(-0.35, 0, 0);
      this.armR.shoulder.rotation.set(-0.3 + talkWave * 0.6, 0, 0.24);
      this.armR.elbow.rotation.set(-0.55, 0, 0);
    }

    // Subtle grounded stance sway
    this.legL.rotation.x = Math.sin(time * 1.4) * 0.025;
    this.legR.rotation.x = -Math.sin(time * 1.4) * 0.025;
  }
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

function easeValue(t, name = "inOut") {
  const c = Math.max(0, Math.min(1, t));
  if (name === "linear") return c;
  if (name === "out") return easeOutCubic(c);
  return easeInOutCubic(c);
}

function lerpVec3(a, b, t) {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

/**
 * Build stylized warm cel-shaded 3D explainer dioramas (zero text anywhere).
 */
function buildEnvironment(name, gradientMap, shadowTex) {
  const group = new THREE.Group();
  const animated = [];
  let bgHex = 0xf4e5d2;
  let fogHex = 0xefdcc6;

  if (name === "casino_lobby") {
    bgHex = 0xf1dfd0;
    fogHex = 0xecd5c3;

    // Warm cream studio floor & plush coral-crimson carpet runner with brass bevels
    const floor = createCelMesh(
      new RoundedBoxGeometry(24, 0.4, 24, 2, 0.06),
      0xe7cdb2,
      gradientMap,
      { outline: false, castShadow: false, receiveShadow: true }
    );
    floor.position.set(0, -0.2, -3);
    group.add(floor);

    const carpet = createCelMesh(
      new RoundedBoxGeometry(2.85, 0.08, 18, 3, 0.03),
      0xcf5446,
      gradientMap,
      { outlineScale: 1.015, edges: true, edgeThreshold: 35, edgeOpacity: 0.3 }
    );
    carpet.position.set(0, 0.04, -2.5);
    group.add(carpet);

    [-1.44, 1.44].forEach((x) => {
      const trim = createCelMesh(
        new RoundedBoxGeometry(0.16, 0.09, 18, 2, 0.02),
        0xeab84d,
        gradientMap,
        { outlineScale: 1.02 }
      );
      trim.position.set(x, 0.045, -2.5);
      group.add(trim);
    });

    // Warm terracotta & cream architectural back wall (zero windows!)
    const backWall = createCelMesh(
      new RoundedBoxGeometry(22, 12, 0.6, 2, 0.08),
      0xebd0b5,
      gradientMap,
      { outline: false, receiveShadow: true, castShadow: false }
    );
    backWall.position.set(0, 5.8, -6.9);
    group.add(backWall);

    const wainscot = createCelMesh(
      new RoundedBoxGeometry(22, 1.55, 0.72, 3, 0.05),
      0xc98b66,
      gradientMap,
      { outlineScale: 1.008, edges: true, edgeThreshold: 35, edgeOpacity: 0.28 }
    );
    wainscot.position.set(0, 0.78, -6.82);
    group.add(wainscot);

    // Rounded fluted pillars with warm brass plinths & capitals
    [-3.1, -1.75, 1.75, 3.1].forEach((x, idx) => {
      const z = idx === 0 || idx === 3 ? -4.7 : -6.1;
      const col = createCelMesh(
        new THREE.CylinderGeometry(0.26, 0.3, 6.8, 20),
        0xfff2e0,
        gradientMap,
        { outlineScale: 1.035 }
      );
      col.position.set(x, 3.4, z);
      group.add(col);
      const cap = createCelMesh(
        new RoundedBoxGeometry(0.72, 0.26, 0.72, 3, 0.06),
        0xe5b24d,
        gradientMap,
        { outlineScale: 1.04 }
      );
      cap.position.set(x, 0.14, z);
      group.add(cap);
      const topCap = cap.clone();
      topCap.position.y = 6.75;
      group.add(topCap);
      addContactShadow(group, shadowTex, x, z, 0.58, 0.58, 0.7);
    });

    // Iconic EMPTY recessed clock niche: segmented brass ring, NO hands, NO numbers, NO text!
    const nicheFrame = createCelMesh(
      new THREE.TorusGeometry(1.06, 0.11, 14, 42),
      0xe5b24d,
      gradientMap,
      { outlineScale: 1.045 }
    );
    nicheFrame.position.set(0, 3.95, -6.45);
    group.add(nicheFrame);

    const blankFace = createCelMesh(
      new THREE.CylinderGeometry(1.0, 1.0, 0.12, 36),
      0x5a3c34,
      gradientMap,
      { outlineScale: 1.015 }
    );
    blankFace.rotation.x = Math.PI / 2;
    blankFace.position.set(0, 3.95, -6.54);
    group.add(blankFace);

    // Subtle 12 dashed brass tick notches around rim (missing interior!)
    for (let i = 0; i < 12; i++) {
      const ang = (i / 12) * Math.PI * 2;
      const tick = new THREE.Mesh(
        new RoundedBoxGeometry(0.08, 0.2, 0.06, 2, 0.02),
        new THREE.MeshBasicMaterial({ color: 0xffd43b, transparent: true, opacity: i % 3 === 0 ? 0.95 : 0.48 })
      );
      tick.position.set(Math.sin(ang) * 0.78, 3.95 + Math.cos(ang) * 0.78, -6.42);
      tick.rotation.z = -ang;
      group.add(tick);
    }

    // Center hub dot only (no clock hands!)
    const hub = createCelMesh(new THREE.SphereGeometry(0.095, 16, 12), 0xffd43b, gradientMap, { outlineScale: 1.12 });
    hub.position.set(0, 3.95, -6.4);
    group.add(hub);

    // Subtle glowing accent arrow pointing up toward the missing clock!
    const clockArrow = createGlowArrow(0xffd43b, 0.56);
    clockArrow.position.set(1.22, 3.35, -5.2);
    clockArrow.rotation.z = 0.65;
    group.add(clockArrow);
    animated.push({ obj: clockArrow, baseY: 3.35, baseRotZ: 0.65, kind: "bobArrow", phase: 0 });

    // Hanging warm brass globe chandeliers
    [[-1.35, 5.15, -3.2], [1.35, 5.15, -3.2]].forEach(([x, y, z]) => {
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 2.4, 8), new THREE.MeshBasicMaterial({ color: 0x2b201b }));
      rod.position.set(x, y + 1.2, z);
      group.add(rod);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.3, 18, 14), new THREE.MeshBasicMaterial({ color: 0xffe8a6 }));
      bulb.position.set(x, y, z);
      group.add(bulb);
    });

    // Foreground rounded velvet stanchion posts for warm depth parallax
    [-1.75, 1.75].forEach((x) => {
      const post = createCelMesh(new THREE.CylinderGeometry(0.055, 0.075, 1.05, 14), 0xe5b24d, gradientMap, { outlineScale: 1.08 });
      post.position.set(x, 0.53, 1.35);
      group.add(post);
      const ball = createCelMesh(new THREE.SphereGeometry(0.11, 14, 12), 0xe5b24d, gradientMap, { outlineScale: 1.08 });
      ball.position.set(x, 1.12, 1.35);
      group.add(ball);
      addContactShadow(group, shadowTex, x, 1.35, 0.28, 0.28, 0.65);
    });
  } else if (name === "velvet_hall") {
    bgHex = 0xf2ddd1;
    fogHex = 0xebcfc2;

    const floor = createCelMesh(
      new RoundedBoxGeometry(24, 0.4, 24, 2, 0.06),
      0xd9b39d,
      gradientMap,
      { outline: false, receiveShadow: true, castShadow: false }
    );
    floor.position.set(0, -0.2, -3);
    group.add(floor);

    const wall = createCelMesh(
      new RoundedBoxGeometry(22, 12, 0.6, 2, 0.08),
      0xdf8e79,
      gradientMap,
      { outline: false, receiveShadow: true, castShadow: false }
    );
    wall.position.set(0, 5.8, -7.2);
    group.add(wall);

    // Sleek glowing floor stage disc beneath the character
    const stageDisc = createCelMesh(
      new THREE.CylinderGeometry(1.45, 1.55, 0.14, 36),
      0xfff0dc,
      gradientMap,
      { outlineScale: 1.022, edges: true, edgeThreshold: 40, edgeOpacity: 0.35 }
    );
    stageDisc.position.set(0, 0.07, 0);
    group.add(stageDisc);

    const glowRing = new THREE.Mesh(
      new THREE.TorusGeometry(1.48, 0.045, 10, 48),
      new THREE.MeshBasicMaterial({ color: 0xffd43b })
    );
    glowRing.rotation.x = Math.PI / 2;
    glowRing.position.set(0, 0.14, 0);
    group.add(glowRing);

    // Warm circular editorial backdrop halo
    const backDisc = createCelMesh(
      new THREE.CylinderGeometry(2.15, 2.15, 0.14, 48),
      0xf6b96c,
      gradientMap,
      { outlineScale: 1.018 }
    );
    backDisc.rotation.x = Math.PI / 2;
    backDisc.position.set(0, 2.85, -5.2);
    group.add(backDisc);

    // Flanking rounded cutaway arches
    [-2.6, 2.6].forEach((x) => {
      const arch = createCelMesh(
        new RoundedBoxGeometry(0.75, 7.6, 0.75, 4, 0.14),
        0xc85d4b,
        gradientMap,
        { outlineScale: 1.028, edges: true, edgeThreshold: 32, edgeOpacity: 0.28 }
      );
      arch.position.set(x, 3.8, -5.9);
      group.add(arch);
    });

    // Beveled 3D poker chips orbiting gently around background
    [
      [-1.35, 3.65, -3.7, 0xd95648, 0xffd43b, 0.38, 0.0],
      [1.45, 2.95, -4.1, 0x3b7ca5, 0xffd43b, 0.34, 1.4],
      [-1.05, 4.45, -4.6, 0xe5b24d, 0xd95648, 0.32, 2.7],
      [1.15, 4.25, -3.4, 0xd95648, 0xfff5e6, 0.4, 4.1],
    ].forEach(([x, y, z, col, stripe, rad, ph]) => {
      const chip = createPokerChip(gradientMap, col, stripe, rad);
      chip.position.set(x, y, z);
      chip.rotation.set(0.95, ph, 0.4);
      group.add(chip);
      animated.push({ obj: chip, baseY: y, phase: ph, kind: "floatSpin" });
    });
  } else if (name === "casino_floor") {
    bgHex = 0xf2dfcb;
    fogHex = 0xebd2bc;

    const floor = createCelMesh(
      new RoundedBoxGeometry(24, 0.4, 26, 2, 0.06),
      0xd87c65,
      gradientMap,
      { outline: false, receiveShadow: true, castShadow: false }
    );
    floor.position.set(0, -0.2, -4);
    group.add(floor);

    const runner = createCelMesh(
      new RoundedBoxGeometry(2.4, 0.06, 22, 2, 0.02),
      0xfff0dc,
      gradientMap,
      { outlineScale: 1.01 }
    );
    runner.position.set(0, 0.03, -4);
    group.add(runner);

    const backWall = createCelMesh(
      new RoundedBoxGeometry(24, 12, 0.6, 2, 0.08),
      0xecd1b6,
      gradientMap,
      { outline: false, receiveShadow: true, castShadow: false }
    );
    backWall.position.set(0, 5.8, -9.2);
    group.add(backWall);

    // Curved rows of beveled 3D slot machines with soft contact shadows
    const bodies = [0xd95c4f, 0xe69f3e, 0x3b7b99, 0xc7566c];
    const accents = [0xffd43b, 0xfff0cc, 0xf2a16d, 0xffd43b];
    for (let i = 0; i < 4; i++) {
      const z = -2.2 - i * 1.7;
      group.add(createSlotMachine(gradientMap, shadowTex, bodies[i % 4], accents[i % 4], -1.95 - i * 0.24, z, 0.58));
      group.add(createSlotMachine(gradientMap, shadowTex, bodies[(i + 2) % 4], accents[(i + 1) % 4], 1.95 + i * 0.24, z, -0.58));
    }

    // Subtle glowing guiding arrow on floor pointing deeper down the aisle
    const floorArrow = createGlowArrow(0xffd43b, 0.55);
    floorArrow.rotation.x = -Math.PI / 2;
    floorArrow.position.set(0, 0.16, -2.5);
    group.add(floorArrow);
    animated.push({ obj: floorArrow, baseY: 0.16, baseRotZ: 0, kind: "pulseFloor", phase: 0.6 });
  } else if (name === "blackout_window") {
    bgHex = 0xeee0d1;
    fogHex = 0xe7d3c2;

    const floor = createCelMesh(
      new RoundedBoxGeometry(22, 0.4, 22, 2, 0.06),
      0xd6b092,
      gradientMap,
      { outline: false, receiveShadow: true, castShadow: false }
    );
    floor.position.set(0, -0.2, -3);
    group.add(floor);

    const wall = createCelMesh(
      new RoundedBoxGeometry(22, 12, 0.6, 2, 0.08),
      0xebd5be,
      gradientMap,
      { outline: false, receiveShadow: true, castShadow: false }
    );
    wall.position.set(0, 5.8, -6.5);
    group.add(wall);

    // Tall beveled brass window frame sealing out the sky
    const frame = createCelMesh(
      new RoundedBoxGeometry(3.9, 5.4, 0.34, 4, 0.1),
      0xe5b24d,
      gradientMap,
      { outlineScale: 1.022, edges: true, edgeThreshold: 30, edgeOpacity: 0.3 }
    );
    frame.position.set(0, 3.65, -6.12);
    group.add(frame);

    const darkGlass = new THREE.Mesh(
      new RoundedBoxGeometry(3.35, 4.85, 0.16, 3, 0.06),
      new THREE.MeshBasicMaterial({ color: 0x2c2233 })
    );
    darkGlass.position.set(0, 3.65, -6.02);
    group.add(darkGlass);

    // 3D sculptural Sun & Crescent Moon tucked behind blackout curtains with rounded coral barrier bar
    const sun = createCelMesh(new THREE.SphereGeometry(0.42, 22, 18), 0xffd43b, gradientMap, { outlineScale: 1.05 });
    sun.position.set(-0.46, 4.25, -5.84);
    group.add(sun);

    const moon = createCelMesh(new THREE.SphereGeometry(0.36, 22, 18), 0x8bb0d1, gradientMap, { outlineScale: 1.05 });
    moon.position.set(0.48, 4.25, -5.84);
    group.add(moon);
    const moonCut = new THREE.Mesh(new THREE.SphereGeometry(0.31, 18, 14), new THREE.MeshBasicMaterial({ color: 0x2c2233 }));
    moonCut.position.set(0.62, 4.35, -5.72);
    group.add(moonCut);

    const slash = createCelMesh(
      new THREE.CapsuleGeometry(0.085, 1.55, 8, 16),
      0xff6b57,
      gradientMap,
      { outlineScale: 1.06 }
    );
    slash.rotation.z = -0.92;
    slash.position.set(0.02, 4.25, -5.56);
    group.add(slash);

    // Plush rounded velvet drapes with brass tieback rings
    [-1.7, -1.22, 1.22, 1.7].forEach((x, idx) => {
      const drape = createCelMesh(
        new THREE.CapsuleGeometry(0.31, 5.2, 10, 18),
        idx % 2 === 0 ? 0xc24949 : 0x9f383b,
        gradientMap,
        { outlineScale: 1.028 }
      );
      drape.position.set(x, 3.25, -5.65);
      group.add(drape);
    });

    // Brass curtain rod with rounded finials
    const rod = createCelMesh(new THREE.CylinderGeometry(0.075, 0.075, 4.7, 16), 0xe5b24d, gradientMap, { outlineScale: 1.05 });
    rod.rotation.z = Math.PI / 2;
    rod.position.set(0, 6.22, -5.5);
    group.add(rod);
    [-2.42, 2.42].forEach((x) => {
      const fin = createCelMesh(new THREE.SphereGeometry(0.15, 16, 14), 0xe5b24d, gradientMap, { outlineScale: 1.07 });
      fin.position.set(x, 6.22, -5.5);
      group.add(fin);
    });

    // Glowing accent arrow pointing cleanly toward the sealed window
    const winArrow = createGlowArrow(0xffd43b, 0.52);
    winArrow.position.set(-1.3, 3.0, -4.4);
    winArrow.rotation.z = -0.58;
    group.add(winArrow);
    animated.push({ obj: winArrow, baseY: 3.0, baseRotZ: -0.58, kind: "bobArrow", phase: 1.2 });
  } else if (name === "casino_lounge") {
    bgHex = 0xf2e1cf;
    fogHex = 0xebd4bf;

    const floor = createCelMesh(
      new RoundedBoxGeometry(22, 0.4, 22, 2, 0.06),
      0xd2a988,
      gradientMap,
      { outline: false, receiveShadow: true, castShadow: false }
    );
    floor.position.set(0, -0.2, -3);
    group.add(floor);

    const wall = createCelMesh(
      new RoundedBoxGeometry(22, 12, 0.6, 2, 0.08),
      0xe8cfb6,
      gradientMap,
      { outline: false, receiveShadow: true, castShadow: false }
    );
    wall.position.set(0, 5.8, -6.6);
    group.add(wall);

    // Sleek beveled brass cocktail table (midground-right)
    const tableTop = createCelMesh(
      new THREE.CylinderGeometry(1.02, 0.98, 0.14, 32),
      0x5e3b2e,
      gradientMap,
      { outlineScale: 1.03, edges: true, edgeThreshold: 36, edgeOpacity: 0.3 }
    );
    tableTop.position.set(1.22, 1.38, -1.25);
    group.add(tableTop);
    const tableLeg = createCelMesh(
      new THREE.CylinderGeometry(0.08, 0.12, 1.32, 18),
      0xe5b24d,
      gradientMap,
      { outlineScale: 1.05 }
    );
    tableLeg.position.set(1.22, 0.69, -1.25);
    group.add(tableLeg);
    const tableFoot = createCelMesh(
      new THREE.CylinderGeometry(0.54, 0.58, 0.09, 28),
      0xe5b24d,
      gradientMap,
      { outlineScale: 1.04 }
    );
    tableFoot.position.set(1.22, 0.045, -1.25);
    group.add(tableFoot);
    addContactShadow(group, shadowTex, 1.22, -1.25, 0.85, 0.85, 0.72);

    // Smooth LatheGeometry cocktail glass stem/base + translucent bowl so amber liquid shines through!
    const stemPts = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.22, 0.0),
      new THREE.Vector2(0.045, 0.06),
      new THREE.Vector2(0.042, 0.46),
      new THREE.Vector2(0.0, 0.46),
    ];
    const stem = createCelMesh(
      new THREE.LatheGeometry(stemPts, 24),
      0xfff6ea,
      gradientMap,
      { outlineScale: 1.05 }
    );
    stem.position.set(1.06, 1.45, -1.12);
    group.add(stem);

    const liquid = new THREE.Mesh(
      new THREE.ConeGeometry(0.29, 0.28, 24),
      new THREE.MeshBasicMaterial({ color: 0xffa62b })
    );
    liquid.rotation.x = Math.PI;
    liquid.position.set(1.06, 2.09, -1.12);
    group.add(liquid);

    const bowl = new THREE.Mesh(
      new THREE.ConeGeometry(0.34, 0.38, 28, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.22,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    bowl.rotation.x = Math.PI;
    bowl.position.set(1.06, 2.07, -1.12);
    group.add(bowl);

    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(0.34, 0.018, 10, 32),
      new THREE.MeshBasicMaterial({ color: 0x1b1614 })
    );
    rim.rotation.x = Math.PI / 2;
    rim.position.set(1.06, 2.26, -1.12);
    group.add(rim);

    const cherry = createCelMesh(new THREE.SphereGeometry(0.078, 16, 14), 0xff5a4f, gradientMap, { outlineScale: 1.09 });
    cherry.position.set(1.13, 2.18, -1.12);
    group.add(cherry);

    const straw = createCelMesh(new THREE.CylinderGeometry(0.022, 0.022, 0.46, 10), 0x45b883, gradientMap, { outlineScale: 1.15 });
    straw.position.set(0.95, 2.28, -1.12);
    straw.rotation.z = 0.34;
    group.add(straw);

    // Subtle glowing arrow positioned cleanly clear of the green straw
    const drinkArrow = createGlowArrow(0xffd43b, 0.44);
    drinkArrow.position.set(0.36, 2.76, -0.95);
    drinkArrow.rotation.z = -2.28;
    group.add(drinkArrow);
    animated.push({ obj: drinkArrow, baseY: 2.76, baseRotZ: -2.28, kind: "bobArrow", phase: 2.1 });

    // Beveled glowing bar shelf with smooth LatheGeometry bottles & cork stoppers
    const shelf = createCelMesh(
      new RoundedBoxGeometry(5.6, 0.22, 0.9, 3, 0.05),
      0x6b4232,
      gradientMap,
      { outlineScale: 1.022, edges: true, edgeThreshold: 32, edgeOpacity: 0.3 }
    );
    shelf.position.set(0, 2.8, -5.65);
    group.add(shelf);

    const bottleCols = [0xd95c4f, 0x459c72, 0xf2b94e, 0x3b7b99, 0xe07a5f];
    for (let i = 0; i < 5; i++) {
      const b = createRoundedBottle(gradientMap, bottleCols[i], 0.92 + (i % 2) * 0.22);
      b.position.set(-1.75 + i * 0.88, 2.91, -5.62);
      group.add(b);
    }

    const barHalo = new THREE.Mesh(
      new RoundedBoxGeometry(5.8, 2.0, 0.08, 3, 0.04),
      new THREE.MeshBasicMaterial({ color: 0xffe29e, transparent: true, opacity: 0.42 })
    );
    barHalo.position.set(0, 3.85, -6.18);
    group.add(barHalo);
  } else if (name === "casino_maze") {
    bgHex = 0xebdccb;
    fogHex = 0xe3cfb8;

    const floor = createCelMesh(
      new RoundedBoxGeometry(26, 0.4, 28, 2, 0.06),
      0xd99b82,
      gradientMap,
      { outline: false, receiveShadow: true, castShadow: false }
    );
    floor.position.set(0, -0.2, -5);
    group.add(floor);

    const wall = createCelMesh(
      new RoundedBoxGeometry(26, 12, 0.6, 2, 0.08),
      0xd6b097,
      gradientMap,
      { outline: false, receiveShadow: true, castShadow: false }
    );
    wall.position.set(0, 5.8, -11.2);
    group.add(wall);

    // Cutaway zigzagging slot-machine maze corridor
    group.add(createSlotMachine(gradientMap, shadowTex, 0xd95c4f, 0xffd43b, -1.85, -2.5, 0.36));
    group.add(createSlotMachine(gradientMap, shadowTex, 0x3b7b99, 0xffd43b, 1.9, -3.4, -0.45));
    group.add(createSlotMachine(gradientMap, shadowTex, 0xe69f3e, 0xfff0cc, -1.4, -5.4, 0.68));
    group.add(createSlotMachine(gradientMap, shadowTex, 0xc7566c, 0xffd43b, 1.5, -6.5, -0.66));
    group.add(createSlotMachine(gradientMap, shadowTex, 0xd95c4f, 0xfff0cc, -2.2, -8.3, 0.2));
    group.add(createSlotMachine(gradientMap, shadowTex, 0x3b7b99, 0xffd43b, 2.1, -8.7, -0.24));

    // Iconic glowing emerald exit archway beacon (pure geometry — ZERO text!)
    const exitFrame = createCelMesh(
      new RoundedBoxGeometry(2.35, 3.6, 0.45, 4, 0.12),
      0x45b883,
      gradientMap,
      { outlineScale: 1.03, edges: true, edgeThreshold: 30, edgeOpacity: 0.35 }
    );
    exitFrame.position.set(0, 1.8, -9.9);
    group.add(exitFrame);

    const exitGlow = new THREE.Mesh(
      new RoundedBoxGeometry(1.72, 3.05, 0.14, 3, 0.08),
      new THREE.MeshBasicMaterial({ color: 0xb7f7d4 })
    );
    exitGlow.position.set(0, 1.65, -9.62);
    group.add(exitGlow);

    // Subtle floating accent arrow hovering over the exit doorway
    const exitBeacon = createGlowArrow(0x45b883, 0.68);
    exitBeacon.position.set(0, 4.35, -9.55);
    exitBeacon.rotation.z = Math.PI; // points cleanly down into exit doorway
    group.add(exitBeacon);
    animated.push({ obj: exitBeacon, baseY: 4.35, baseRotZ: Math.PI, kind: "bobArrow", phase: 0.4 });

    // Zigzagging glowing yellow path arrows guiding through the slot maze on the floor
    [
      [0.45, -1.8, -0.5],
      [-0.4, -3.9, 0.52],
      [0.35, -6.1, -0.42],
    ].forEach(([ax, az, rot], i) => {
      const a = createGlowArrow(0xffd43b, 0.48);
      a.rotation.x = -Math.PI / 2;
      a.rotation.z = rot;
      a.position.set(ax, 0.16, az);
      group.add(a);
      animated.push({ obj: a, baseY: 0.16, baseRotZ: rot, kind: "pulseFloor", phase: i * 1.1 });
    });
  } else {
    // Clean default "warm_studio" explainer stage (also used by sunset_street/cozy_desk fallback polish)
    bgHex = 0xf4e3cf;
    fogHex = 0xecd7be;

    const floor = createCelMesh(
      new THREE.CylinderGeometry(11, 11, 0.4, 48),
      0xe7cdb0,
      gradientMap,
      { outline: false, receiveShadow: true, castShadow: false }
    );
    floor.position.set(0, -0.2, -1);
    group.add(floor);

    const wall = createCelMesh(
      new RoundedBoxGeometry(20, 12, 0.6, 2, 0.08),
      0xf7ebdc,
      gradientMap,
      { outline: false, receiveShadow: true, castShadow: false }
    );
    wall.position.set(0, 5.8, -7.8);
    group.add(wall);

    const cols = [0xe89962, 0xd96852, 0xf2bd6b];
    [
      [-3.1, 2.5, -5.8, 1.5, 5.0, 1.1, cols[0]],
      [3.0, 2.2, -5.2, 1.6, 4.4, 1.1, cols[1]],
      [0.1, 3.0, -6.8, 2.9, 6.0, 0.85, cols[2]],
    ].forEach(([x, y, z, w, h, d, col]) => {
      const m = createCelMesh(
        new RoundedBoxGeometry(w, h, d, 4, 0.16),
        col,
        gradientMap,
        { outlineScale: 1.028, edges: true, edgeThreshold: 32, edgeOpacity: 0.25 }
      );
      m.position.set(x, y, z);
      group.add(m);
    });

    const arrow = createGlowArrow(0xffd43b, 0.56);
    arrow.position.set(1.65, 3.35, -3.5);
    arrow.rotation.z = -0.35;
    group.add(arrow);
    animated.push({ obj: arrow, baseY: 3.35, baseRotZ: -0.35, kind: "bobArrow", phase: 0.3 });
  }

  return { group, animated, bgHex, fogHex };
}

class ReelRuntime {
  constructor() {
    this.stageEl = document.getElementById("stage");

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      preserveDrawingBuffer: true,
      powerPreference: "high-performance",
    });
    this.renderer.setSize(WIDTH, HEIGHT);
    this.renderer.setPixelRatio(1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.stageEl.prepend(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, WIDTH / HEIGHT, 0.1, 80);
    this.gradientMap = createToonGradientMap();
    this.shadowTex = createContactShadowTexture();

    // Warm directional studio lighting rig (bright editorial explainer feel)
    this.hemiLight = new THREE.HemisphereLight(0xfff7ea, 0xc79573, 1.18);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xffe7c2, 1.65);
    this.keyLight.position.set(5.2, 8.8, 6.2);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.camera.near = 1;
    this.keyLight.shadow.camera.far = 26;
    const d = 7.5;
    this.keyLight.shadow.camera.left = -d;
    this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d;
    this.keyLight.shadow.camera.bottom = -d;
    this.keyLight.shadow.bias = -0.0008;
    this.keyLight.shadow.radius = 4;
    this.scene.add(this.keyLight);

    // Subtle cool-lavender rim light for crisp figure/ground separation
    this.rimLight = new THREE.DirectionalLight(0xd9e3ff, 0.72);
    this.rimLight.position.set(-5.0, 4.5, -5.5);
    this.scene.add(this.rimLight);

    // Post-processing: RenderPass -> shallow BokehPass (DoF) -> OutputPass
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bokehPass = new BokehPass(this.scene, this.camera, {
      focus: 6.2,
      aperture: 0.00024,
      maxblur: 0.0072,
    });
    this.composer.addPass(this.bokehPass);
    this.composer.addPass(new OutputPass());

    // Articulated 3D cel-shaded explainer character + soft grounding contact shadow
    this.character = new ExplainerCharacter(this.gradientMap);
    this.scene.add(this.character.root);
    this.contactShadow = addContactShadow(this.scene, this.shadowTex, 0, 0, 0.78, 0.62, 0.88, 0.018);

    this.environments = new Map();
    this.currentEnvName = null;
    this.config = null;
    this.useDof = true;
  }

  ensureEnvironment(name) {
    if (this.currentEnvName === name) return;
    if (this.currentEnvName && this.environments.has(this.currentEnvName)) {
      this.environments.get(this.currentEnvName).group.visible = false;
    }
    if (!this.environments.has(name)) {
      const env = buildEnvironment(name, this.gradientMap, this.shadowTex);
      this.environments.set(name, env);
      this.scene.add(env.group);
    }
    const active = this.environments.get(name);
    active.group.visible = true;
    this.scene.background = new THREE.Color(active.bgHex);
    this.scene.fog = new THREE.Fog(active.fogHex, 7.5, 22.0);
    this.currentEnvName = name;
  }

  async init(config) {
    this.config = config;
    this.useDof = config.meta?.dof !== false;
    this.bokehPass.enabled = this.useDof;
    this.setFrame(0);
    window.__reelReady = true;
  }

  getActiveScene(timeSec) {
    const scenes = this.config?.scenes || [];
    if (scenes.length === 0) {
      return {
        start: 0,
        end: 60,
        environment: "casino_lobby",
        character: { expression: "curious", position: [0, 0, 0] },
        camera: { move: "push_in", ease: "inOut", from: [0, 1.9, 6.8], to: [0, 1.85, 5.4], target: [0, 1.45, 0] },
      };
    }
    for (const s of scenes) {
      if (timeSec >= s.start && timeSec < s.end) return s;
    }
    return scenes[scenes.length - 1];
  }

  /**
   * Read optional speech activity timestamps purely to animate mouth/gestures.
   * ZERO text/captions are ever displayed on screen.
   */
  isSpeaking(timeSec) {
    const ranges = this.config?.speakingRanges || this.config?.captions || [];
    for (const w of ranges) {
      if (timeSec >= w.start && timeSec <= w.end) return true;
    }
    return false;
  }

  applyCamera(sceneSpec, localT, charPos) {
    const cam = sceneSpec.camera || {};
    const move = cam.move || "push_in";
    // Smooth cubic ease-in-out by default per shot-director spec
    const t = easeValue(localT, cam.ease || "inOut");

    const from = cam.from || [0, 1.95, 6.6];
    const to = cam.to || from;
    const lookFrom = cam.targetFrom || cam.target || [charPos[0], charPos[1] + 1.5, charPos[2]];
    const lookTo = cam.targetTo || lookFrom;

    let pos = lerpVec3(from, to, t);
    let look = lerpVec3(lookFrom, lookTo, t);
    let fov = cam.fovFrom ?? 40;
    const fovTo = cam.fovTo ?? fov;

    if (move === "orbit" || move === "cutaway") {
      const r0 = cam.radiusFrom ?? cam.radius ?? 6.2;
      const r1 = cam.radiusTo ?? cam.radius ?? (move === "cutaway" ? r0 - 0.85 : r0);
      const radius = r0 + (r1 - r0) * t;
      const a0 = ((cam.angleFromDeg ?? -16) * Math.PI) / 180;
      const a1 = ((cam.angleToDeg ?? 16) * Math.PI) / 180;
      const ang = a0 + (a1 - a0) * t;
      const h0 = cam.heightFrom ?? cam.height ?? 1.95;
      const h1 = cam.heightTo ?? cam.height ?? h0;
      const h = h0 + (h1 - h0) * t;
      pos = [look[0] + Math.sin(ang) * radius, h, look[2] + Math.cos(ang) * radius];
    } else if (move === "zoom") {
      pos = from;
      fov = fov + (fovTo - fov) * t;
    } else if (move === "dolly_zoom") {
      fov = (cam.fovFrom ?? 36) + ((cam.fovTo ?? 50) - (cam.fovFrom ?? 36)) * t;
      const d0 = from[2] - look[2];
      const scale = Math.tan(((cam.fovFrom ?? 36) * Math.PI) / 360) / Math.tan((fov * Math.PI) / 360);
      pos = [from[0], from[1], look[2] + d0 * scale];
    } else {
      fov = fov + (fovTo - fov) * t;
    }

    this.camera.position.set(pos[0], pos[1], pos[2]);
    this.camera.fov = fov;
    this.camera.lookAt(look[0], look[1], look[2]);
    this.camera.updateProjectionMatrix();

    // Auto-focus shallow DoF crisply onto the hero character plane
    const heroFocal = new THREE.Vector3(charPos[0], charPos[1] + 1.55, charPos[2]);
    const dist = this.camera.position.distanceTo(heroFocal);
    if (this.bokehPass.uniforms?.focus) {
      this.bokehPass.uniforms.focus.value = dist;
    }
  }

  animateEnvProps(timeSec) {
    const env = this.environments.get(this.currentEnvName);
    if (!env) return;
    for (const item of env.animated) {
      if (item.kind === "bobArrow") {
        item.obj.position.y = item.baseY + Math.sin(timeSec * 3.1 + item.phase) * 0.1;
        item.obj.rotation.z = item.baseRotZ + Math.sin(timeSec * 2.2 + item.phase) * 0.04;
      } else if (item.kind === "pulseFloor") {
        const s = 0.94 + Math.sin(timeSec * 3.6 + item.phase) * 0.08;
        item.obj.scale.setScalar(s);
        item.obj.position.y = item.baseY + Math.sin(timeSec * 3.6 + item.phase) * 0.03;
      } else if (item.kind === "floatSpin") {
        item.obj.position.y = item.baseY + Math.sin(timeSec * 1.9 + item.phase) * 0.16;
        item.obj.rotation.y = item.phase + timeSec * 0.65;
      }
    }
  }

  setFrame(timeSec) {
    const s = this.getActiveScene(timeSec);
    const dur = Math.max(0.001, (s.end ?? 1) - (s.start ?? 0));
    const localT = Math.max(0, Math.min(1, (timeSec - (s.start ?? 0)) / dur));

    this.ensureEnvironment(s.environment || "casino_lobby");
    this.animateEnvProps(timeSec);

    const charCfg = s.character || {};
    const charPos = charCfg.position || [0, 0, 0];
    const talking = this.isSpeaking(timeSec);

    this.character.root.position.set(charPos[0], charPos[1], charPos[2]);
    this.contactShadow.position.set(charPos[0], charPos[1] + 0.018, charPos[2]);

    this.applyCamera(s, localT, charPos);
    // Gentle turn toward camera so the articulated 3D character reads naturally on orbits
    const dx = this.camera.position.x - charPos[0];
    const dz = this.camera.position.z - charPos[2];
    const facing = Math.atan2(dx, dz) * 0.45;

    this.character.update({
      expression: charCfg.expression || "curious",
      shirtColor: charCfg.shirtColor || "#3B7B99",
      accentColor: charCfg.accentColor || "#FFD43B",
      talking,
      time: timeSec,
      facingAngle: facing,
    });

    if (this.useDof) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }
}

const runtime = new ReelRuntime();
window.__reelReady = false;
window.__initReel = async (config) => runtime.init(config);
window.__setFrame = (timeSec) => runtime.setFrame(timeSec);

if (!window.__MANUAL_INIT__) {
  fetch("./script.example.json")
    .then((r) => (r.ok ? r.json() : null))
    .then((cfg) => {
      if (cfg) runtime.init(cfg);
    })
    .catch(() => {});
}
