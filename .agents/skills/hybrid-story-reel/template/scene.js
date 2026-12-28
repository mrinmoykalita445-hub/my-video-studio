import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { BokehPass } from "three/addons/postprocessing/BokehPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

const WIDTH = 1080;
const HEIGHT = 1920;
const INK_COLOR = 0x1a1614;

/**
 * 3-step nearest-neighbor gradientMap for stylized cel shading.
 * Scalar map: keep default linear color space (do NOT set SRGBColorSpace).
 */
function createToonGradientMap() {
  const data = new Uint8Array([
    92, 92, 92, 255,
    178, 178, 178, 255,
    255, 255, 255, 255,
  ]);
  const tex = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Create a cel-shaded mesh paired with an inverted-hull black ink outline.
 */
function createCelMesh(geometry, colorHex, gradientMap, outlineScale = 1.035) {
  const group = new THREE.Group();
  const mat = new THREE.MeshToonMaterial({
    color: colorHex,
    gradientMap,
  });
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);

  const outlineMat = new THREE.MeshBasicMaterial({
    color: INK_COLOR,
    side: THREE.BackSide,
  });
  const outline = new THREE.Mesh(geometry, outlineMat);
  outline.scale.setScalar(outlineScale);
  group.add(outline);

  return group;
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

function createSignMesh(width, height, drawFn) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = Math.max(128, Math.round((512 * height) / width));
  const ctx = canvas.getContext("2d");
  drawFn(ctx, canvas.width, canvas.height);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return new THREE.Mesh(
    new THREE.PlaneGeometry(width, height),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true })
  );
}

function createSlotMachine(gradientMap, bodyColor, accentColor, x, z, rotY = 0) {
  const g = new THREE.Group();
  // Base pedestal
  const base = createCelMesh(new THREE.BoxGeometry(0.95, 0.9, 0.78), 0x3b2c2a, gradientMap, 1.04);
  base.position.set(0, 0.45, 0);
  g.add(base);
  // Cabinet body
  const body = createCelMesh(new THREE.BoxGeometry(0.9, 1.35, 0.72), bodyColor, gradientMap, 1.04);
  body.position.set(0, 1.5, 0);
  g.add(body);
  // Glowing marquee topper
  const top = createCelMesh(new THREE.BoxGeometry(0.92, 0.36, 0.6), accentColor, gradientMap, 1.05);
  top.position.set(0, 2.3, 0);
  g.add(top);
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(0.14, 12, 10),
    new THREE.MeshBasicMaterial({ color: 0xffd43b })
  );
  dome.position.set(0, 2.58, 0);
  g.add(dome);
  // Reel window with crisp 7-7-7 artwork
  const screen = createSignMesh(0.72, 0.46, (ctx, w, h) => {
    ctx.fillStyle = "#fff8e8";
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = "#1a1614";
    ctx.lineWidth = 14;
    ctx.strokeRect(7, 7, w - 14, h - 14);
    ctx.strokeStyle = "#d9c2a3";
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(w / 3, 12); ctx.lineTo(w / 3, h - 12);
    ctx.moveTo((2 * w) / 3, 12); ctx.lineTo((2 * w) / 3, h - 12);
    ctx.stroke();
    ctx.fillStyle = "#d64545";
    ctx.font = "900 128px Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("7", w / 6, h / 2 + 6);
    ctx.fillStyle = "#e6a11c";
    ctx.fillText("7", w / 2, h / 2 + 6);
    ctx.fillStyle = "#d64545";
    ctx.fillText("7", (5 * w) / 6, h / 2 + 6);
  });
  screen.position.set(0, 1.62, 0.38);
  g.add(screen);
  // Lever arm
  const lever = createCelMesh(new THREE.CylinderGeometry(0.035, 0.035, 0.65, 8), 0xd8c3a5, gradientMap, 1.15);
  lever.position.set(0.55, 1.65, 0.05);
  lever.rotation.z = -0.22;
  g.add(lever);
  const knob = createCelMesh(new THREE.SphereGeometry(0.095, 10, 10), 0xd64545, gradientMap, 1.1);
  knob.position.set(0.64, 1.98, 0.05);
  g.add(knob);

  g.position.set(x, 0, z);
  g.rotation.y = rotY;
  return g;
}

/**
 * Build stylized cel-shaded 3D environments with warm lighting and depth layers.
 */
function buildEnvironment(name, gradientMap) {
  const group = new THREE.Group();
  let bgHex = 0xf4d8b8;
  let fogHex = 0xefd0ae;

  if (name === "casino_lobby") {
    bgHex = 0x3b211e;
    fogHex = 0x452621;

    // Warm wood & plush crimson carpet runner
    const floor = createCelMesh(new THREE.BoxGeometry(22, 0.4, 24), 0x5c362c, gradientMap, 1.005);
    floor.position.set(0, -0.2, -3);
    group.add(floor);
    const carpet = createCelMesh(new THREE.BoxGeometry(3.2, 0.06, 20), 0xb83834, gradientMap, 1.01);
    carpet.position.set(0, 0.03, -3);
    group.add(carpet);
    const trimL = createCelMesh(new THREE.BoxGeometry(0.18, 0.07, 20), 0xf2c14e, gradientMap, 1.02);
    trimL.position.set(-1.55, 0.035, -3);
    group.add(trimL);
    const trimR = trimL.clone();
    trimR.position.x = 1.55;
    group.add(trimR);

    // Rich warm back wall with NO windows
    const wall = createCelMesh(new THREE.BoxGeometry(22, 12, 0.5), 0x6e3a30, gradientMap, 1.005);
    wall.position.set(0, 5.8, -7.8);
    group.add(wall);
    const wainscot = createCelMesh(new THREE.BoxGeometry(22, 1.8, 0.65), 0x472520, gradientMap, 1.005);
    wainscot.position.set(0, 0.9, -7.7);
    group.add(wainscot);

    // Golden arched columns
    [-3.4, -1.75, 1.75, 3.4].forEach((x, idx) => {
      const col = createCelMesh(new THREE.CylinderGeometry(0.32, 0.36, 7.6, 12), 0xd9a152, gradientMap, 1.04);
      col.position.set(x, 3.8, idx % 3 === 0 ? -5.6 : -6.9);
      group.add(col);
    });

    // Iconic empty dashed clock circle on back wall (NO hands, NO numbers!)
    const noClock = createSignMesh(2.2, 2.2, (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = "#4d2722";
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, w * 0.42, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#ffd43b";
      ctx.lineWidth = 18;
      ctx.setLineDash([28, 22]);
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, w * 0.42, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = "#ffd43b";
      ctx.font = "900 180px Arial, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("?", w / 2, h / 2 + 12);
    });
    noClock.position.set(0, 4.55, -7.45);
    group.add(noClock);

    // Hanging warm chandelier glow spheres
    [[-1.6, 5.2, -3.5], [1.6, 5.0, -3.5], [0, 5.5, -5.2]].forEach(([x, y, z]) => {
      const lamp = new THREE.Mesh(
        new THREE.SphereGeometry(0.36, 14, 12),
        new THREE.MeshBasicMaterial({ color: 0xffe49e })
      );
      lamp.position.set(x, y, z);
      group.add(lamp);
    });

    // Foreground velvet stanchion posts for parallax
    [-1.85, 1.85].forEach((x) => {
      const post = createCelMesh(new THREE.CylinderGeometry(0.06, 0.08, 1.25, 10), 0xe6b54a, gradientMap, 1.09);
      post.position.set(x, 0.62, 1.5);
      group.add(post);
      const ball = createCelMesh(new THREE.SphereGeometry(0.11, 10, 10), 0xe6b54a, gradientMap, 1.08);
      ball.position.set(x, 1.3, 1.5);
      group.add(ball);
    });
  } else if (name === "velvet_hall") {
    bgHex = 0x2d171c;
    fogHex = 0x3b1c22;

    const floor = createCelMesh(new THREE.BoxGeometry(22, 0.4, 24), 0x452024, gradientMap, 1.005);
    floor.position.set(0, -0.2, -3);
    group.add(floor);
    const backWall = createCelMesh(new THREE.BoxGeometry(22, 12, 0.5), 0x5c2329, gradientMap, 1.005);
    backWall.position.set(0, 5.8, -8.2);
    group.add(backWall);

    // Tall warm amber light pillars framing center hero
    [-3.1, -1.65, 1.65, 3.1].forEach((x, idx) => {
      const p = createCelMesh(
        new THREE.BoxGeometry(0.62, 8.4, 0.62),
        idx % 2 === 0 ? 0x853235 : 0xb0543a,
        gradientMap,
        1.035
      );
      p.position.set(x, 4.2, -6.4 + (idx % 2) * 0.9);
      group.add(p);
    });

    // Warm halo disc cleanly centered above floor behind character
    const halo = new THREE.Mesh(
      new THREE.CircleGeometry(1.75, 32),
      new THREE.MeshBasicMaterial({ color: 0xf4a65a, transparent: true, opacity: 0.28 })
    );
    halo.position.set(0, 2.95, -5.0);
    group.add(halo);

    // Stylized floating poker chips in background (soft under DoF)
    const chipSpecs = [
      [-1.35, 3.85, -4.0, 0xd94e45, 0.42],
      [1.45, 3.15, -4.3, 0xffd43b, 0.36],
      [-0.95, 4.55, -4.8, 0x3b7ca5, 0.32],
      [1.1, 4.35, -3.7, 0xd94e45, 0.44],
    ];
    chipSpecs.forEach(([x, y, z, col, rad], i) => {
      const chip = createCelMesh(new THREE.CylinderGeometry(rad, rad, 0.12, 20), col, gradientMap, 1.05);
      chip.rotation.x = Math.PI * 0.42;
      chip.rotation.z = i * 0.65 - 0.5;
      chip.position.set(x, y, z);
      group.add(chip);
    });
  } else if (name === "casino_floor") {
    bgHex = 0x3a241f;
    fogHex = 0x472922;

    const floor = createCelMesh(new THREE.BoxGeometry(24, 0.4, 26), 0x8a3430, gradientMap, 1.005);
    floor.position.set(0, -0.2, -4);
    group.add(floor);
    const backWall = createCelMesh(new THREE.BoxGeometry(24, 12, 0.5), 0x4f2c27, gradientMap, 1.005);
    backWall.position.set(0, 5.8, -9.2);
    group.add(backWall);

    // Two diagonal rows of cel-shaded slot machines framing depth
    const bodies = [0xd65a4f, 0xe89c3c, 0x3f7a8c, 0xc44b62];
    const accents = [0xffd43b, 0xffe49e, 0xf29f6d, 0xffd43b];
    for (let i = 0; i < 4; i++) {
      const z = -2.4 - i * 1.65;
      group.add(createSlotMachine(gradientMap, bodies[i % 4], accents[i % 4], -2.05 - i * 0.25, z, 0.55));
      group.add(createSlotMachine(gradientMap, bodies[(i + 2) % 4], accents[(i + 1) % 4], 2.05 + i * 0.25, z, -0.55));
    }

    // Warm overhead globe lights
    for (let i = 0; i < 3; i++) {
      const bulb = new THREE.Mesh(
        new THREE.SphereGeometry(0.32, 12, 10),
        new THREE.MeshBasicMaterial({ color: 0xffe296 })
      );
      bulb.position.set(0, 5.1, -2.5 - i * 2.4);
      group.add(bulb);
    }
  } else if (name === "blackout_window") {
    bgHex = 0x362426;
    fogHex = 0x422b2e;

    const floor = createCelMesh(new THREE.BoxGeometry(20, 0.4, 20), 0x5c3c2e, gradientMap, 1.005);
    floor.position.set(0, -0.2, -3);
    group.add(floor);
    const wall = createCelMesh(new THREE.BoxGeometry(20, 12, 0.5), 0x6b453c, gradientMap, 1.005);
    wall.position.set(0, 5.8, -6.8);
    group.add(wall);

    // Tall sealed "window" completely covered by heavy dark velvet curtains
    const frame = createCelMesh(new THREE.BoxGeometry(4.2, 5.8, 0.25), 0xd9a152, gradientMap, 1.03);
    frame.position.set(0, 3.6, -6.5);
    group.add(frame);
    const darkGlass = new THREE.Mesh(
      new THREE.PlaneGeometry(3.7, 5.3),
      new THREE.MeshBasicMaterial({ color: 0x24191e })
    );
    darkGlass.position.set(0, 3.6, -6.34);
    group.add(darkGlass);

    // Split day/night glyph crossed out clearly between the parted blackout drapes
    const dayNight = createSignMesh(1.9, 1.25, (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = "#ffd43b";
      ctx.beginPath();
      ctx.arc(w * 0.32, h * 0.5, 92, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#8da9c4";
      ctx.beginPath();
      ctx.arc(w * 0.68, h * 0.5, 86, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#24191e";
      ctx.beginPath();
      ctx.arc(w * 0.75, h * 0.44, 72, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#e05248";
      ctx.lineWidth = 22;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(w * 0.14, h * 0.86);
      ctx.lineTo(w * 0.86, h * 0.14);
      ctx.stroke();
    });
    dayNight.position.set(0, 4.35, -6.28);
    group.add(dayNight);

    // Heavy pleated blackout curtains (slightly wider center gap so glyph reads clearly)
    [-1.75, -1.18, 1.18, 1.75].forEach((x, idx) => {
      const drape = createCelMesh(
        new THREE.CylinderGeometry(0.38, 0.46, 6.8, 10),
        idx % 2 === 0 ? 0x8f2d32 : 0x732127,
        gradientMap,
        1.03
      );
      drape.position.set(x, 3.4, -5.9);
      group.add(drape);
    });

    // Curtain rod
    const rod = createCelMesh(new THREE.CylinderGeometry(0.08, 0.08, 5.2, 10), 0xe6b54a, gradientMap, 1.06);
    rod.rotation.z = Math.PI / 2;
    rod.position.set(0, 6.8, -5.75);
    group.add(rod);

    // Warm wall sconces on either side
    [-2.8, 2.8].forEach((x) => {
      const sconce = new THREE.Mesh(
        new THREE.SphereGeometry(0.28, 12, 10),
        new THREE.MeshBasicMaterial({ color: 0xffe49e })
      );
      sconce.position.set(x, 3.6, -6.2);
      group.add(sconce);
    });
  } else if (name === "casino_lounge") {
    bgHex = 0x422a22;
    fogHex = 0x4f3228;

    const floor = createCelMesh(new THREE.BoxGeometry(20, 0.4, 20), 0x6b3e30, gradientMap, 1.005);
    floor.position.set(0, -0.2, -3);
    group.add(floor);
    const wall = createCelMesh(new THREE.BoxGeometry(20, 12, 0.5), 0x7a4839, gradientMap, 1.005);
    wall.position.set(0, 5.8, -6.8);
    group.add(wall);

    // Warm round lounge bar table in midground-right
    const tableTop = createCelMesh(new THREE.CylinderGeometry(1.1, 1.1, 0.16, 20), 0x47251e, gradientMap, 1.04);
    tableTop.position.set(1.35, 1.45, -1.6);
    group.add(tableTop);
    const tableLeg = createCelMesh(new THREE.CylinderGeometry(0.11, 0.18, 1.45, 12), 0xd9a152, gradientMap, 1.06);
    tableLeg.position.set(1.35, 0.72, -1.6);
    group.add(tableLeg);

    // Stylized cel-shaded cocktail glass ("FREE DRINKS")
    const glassStem = createCelMesh(new THREE.CylinderGeometry(0.035, 0.045, 0.42, 10), 0xf5efe6, gradientMap, 1.08);
    glassStem.position.set(1.15, 1.74, -1.45);
    group.add(glassStem);
    const glassBowl = createCelMesh(new THREE.ConeGeometry(0.28, 0.34, 16), 0xffb347, gradientMap, 1.06);
    glassBowl.rotation.x = Math.PI;
    glassBowl.position.set(1.15, 2.02, -1.45);
    group.add(glassBowl);
    const cherry = createCelMesh(new THREE.SphereGeometry(0.075, 10, 10), 0xe0423f, gradientMap, 1.1);
    cherry.position.set(1.22, 2.2, -1.42);
    group.add(cherry);

    // Soft blurred warm bottles with necks & caps on glowing bar shelf
    const shelf = createCelMesh(new THREE.BoxGeometry(5.6, 0.2, 0.9), 0x4a2920, gradientMap, 1.025);
    shelf.position.set(0, 2.8, -5.8);
    group.add(shelf);
    const bottleCols = [0xd65a4f, 0x5c9e76, 0xf2b94e, 0x4d82a8, 0xe07a5f];
    for (let i = 0; i < 5; i++) {
      const bx = -1.75 + i * 0.88;
      const bh = 0.82 + (i % 2) * 0.22;
      const body = createCelMesh(
        new THREE.CylinderGeometry(0.19, 0.21, bh, 12),
        bottleCols[i],
        gradientMap,
        1.05
      );
      body.position.set(bx, 2.9 + bh / 2, -5.7);
      group.add(body);
      const neck = createCelMesh(
        new THREE.CylinderGeometry(0.075, 0.1, 0.38, 10),
        bottleCols[i],
        gradientMap,
        1.06
      );
      neck.position.set(bx, 2.9 + bh + 0.18, -5.7);
      group.add(neck);
      const cap = createCelMesh(
        new THREE.CylinderGeometry(0.085, 0.085, 0.09, 10),
        0x261d1a,
        gradientMap,
        1.08
      );
      cap.position.set(bx, 2.9 + bh + 0.4, -5.7);
      group.add(cap);
    }
    const barGlow = new THREE.Mesh(
      new THREE.PlaneGeometry(6.2, 2.4),
      new THREE.MeshBasicMaterial({ color: 0xffd27d, transparent: true, opacity: 0.26 })
    );
    barGlow.position.set(0, 3.8, -6.45);
    group.add(barGlow);
  } else if (name === "casino_maze") {
    bgHex = 0x2c1b1d;
    fogHex = 0x3b2223;

    const floor = createCelMesh(new THREE.BoxGeometry(26, 0.4, 28), 0x7d2c28, gradientMap, 1.005);
    floor.position.set(0, -0.2, -5);
    group.add(floor);
    const wall = createCelMesh(new THREE.BoxGeometry(26, 12, 0.5), 0x3d2224, gradientMap, 1.005);
    wall.position.set(0, 5.8, -11.5);
    group.add(wall);

    // Narrow zigzagging slot-machine maze corridor!
    group.add(createSlotMachine(gradientMap, 0xd65a4f, 0xffd43b, -1.9, -2.5, 0.35));
    group.add(createSlotMachine(gradientMap, 0x3f7a8c, 0xffd43b, 2.0, -3.4, -0.45));
    group.add(createSlotMachine(gradientMap, 0xe89c3c, 0xffe49e, -1.45, -5.4, 0.72));
    group.add(createSlotMachine(gradientMap, 0xc44b62, 0xffd43b, 1.55, -6.6, -0.68));
    group.add(createSlotMachine(gradientMap, 0xd65a4f, 0xffe49e, -2.3, -8.3, 0.2));
    group.add(createSlotMachine(gradientMap, 0x3f7a8c, 0xffd43b, 2.2, -8.7, -0.25));

    // Distant glowing red EXIT sign centered deep in the maze
    const exitSign = createSignMesh(1.9, 0.82, (ctx, w, h) => {
      ctx.fillStyle = "#b82424";
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "#1a1614";
      ctx.lineWidth = 16;
      ctx.strokeRect(8, 8, w - 16, h - 16);
      ctx.fillStyle = "#fff5e6";
      ctx.font = "900 132px Arial, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("EXIT", w / 2, h / 2 + 8);
    });
    exitSign.position.set(0, 4.45, -9.8);
    group.add(exitSign);
    const exitHalo = new THREE.Mesh(
      new THREE.CircleGeometry(1.3, 24),
      new THREE.MeshBasicMaterial({ color: 0xff5e4d, transparent: true, opacity: 0.26 })
    );
    exitHalo.position.set(0, 4.45, -9.9);
    group.add(exitHalo);
  } else if (name === "sunset_street") {
    bgHex = 0xf2a679;
    fogHex = 0xe99870;

    // Road & curb
    const road = createCelMesh(new THREE.BoxGeometry(24, 0.4, 30), 0x4b4244, gradientMap, 1.005);
    road.position.set(0, -0.2, -4);
    group.add(road);

    const sidewalk = createCelMesh(new THREE.BoxGeometry(24, 0.3, 6), 0xd8c3a5, gradientMap, 1.01);
    sidewalk.position.set(0, 0.05, -2.5);
    group.add(sidewalk);

    // Stylized background buildings (silhouettes blur nicely under DoF)
    const buildingColors = [0xd46a52, 0xe89c60, 0x8c5b62, 0xc97b63, 0x6f5b6e];
    for (let i = -3; i <= 3; i++) {
      const h = 4.2 + Math.abs((i * 17) % 5) * 1.1;
      const w = 2.4 + (Math.abs(i) % 2) * 0.6;
      const bldg = createCelMesh(
        new THREE.BoxGeometry(w, h, 2.2),
        buildingColors[(i + 6) % buildingColors.length],
        gradientMap,
        1.03
      );
      bldg.position.set(i * 2.9, h / 2, -9.5 - (Math.abs(i) % 2) * 1.4);
      group.add(bldg);

      // Warm lit window panes
      const win = new THREE.Mesh(
        new THREE.PlaneGeometry(0.55, 0.8),
        new THREE.MeshBasicMaterial({ color: 0xffe49e })
      );
      win.position.set(i * 2.9, h * 0.58, -8.36 - (Math.abs(i) % 2) * 1.4);
      group.add(win);
    }

    // Foreground lamp post for parallax depth
    const pole = createCelMesh(new THREE.CylinderGeometry(0.06, 0.09, 5.2, 10), 0x2d2424, gradientMap, 1.08);
    pole.position.set(-2.3, 2.6, 1.6);
    group.add(pole);
    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.22, 14, 12),
      new THREE.MeshBasicMaterial({ color: 0xffe799 })
    );
    bulb.position.set(-2.3, 5.2, 1.6);
    group.add(bulb);
  } else if (name === "cozy_desk") {
    bgHex = 0xe8d0b3;
    fogHex = 0xdec2a2;

    const floor = createCelMesh(new THREE.BoxGeometry(20, 0.4, 20), 0x8b6246, gradientMap, 1.005);
    floor.position.set(0, -0.2, -3);
    group.add(floor);

    const wall = createCelMesh(new THREE.BoxGeometry(20, 12, 0.5), 0xf3e1cb, gradientMap, 1.005);
    wall.position.set(0, 5.8, -6.5);
    group.add(wall);

    // Desk in midground
    const deskTop = createCelMesh(new THREE.BoxGeometry(4.8, 0.22, 1.8), 0xa86e44, gradientMap, 1.03);
    deskTop.position.set(0, 1.15, -1.8);
    group.add(deskTop);

    const legGeo = new THREE.BoxGeometry(0.18, 1.15, 0.18);
    [[-2.1, -1.1], [2.1, -1.1], [-2.1, -2.5], [2.1, -2.5]].forEach(([x, z]) => {
      const leg = createCelMesh(legGeo, 0x5c3c28, gradientMap, 1.06);
      leg.position.set(x, 0.575, z);
      group.add(leg);
    });

    // Warm desk lamp
    const lampShade = createCelMesh(new THREE.ConeGeometry(0.42, 0.45, 16), 0xe6a13c, gradientMap, 1.05);
    lampShade.position.set(1.5, 2.05, -1.8);
    group.add(lampShade);

    // Bookshelf in soft blurred background
    const shelf = createCelMesh(new THREE.BoxGeometry(2.6, 4.6, 0.7), 0x744b36, gradientMap, 1.025);
    shelf.position.set(-2.2, 2.3, -5.8);
    group.add(shelf);
    const bookColors = [0xd65a4f, 0x4f7f9e, 0xe8b24c, 0x5d8c68];
    for (let r = 0; r < 3; r++) {
      for (let b = 0; b < 4; b++) {
        const book = createCelMesh(
          new THREE.BoxGeometry(0.32, 0.75, 0.45),
          bookColors[(r + b) % bookColors.length],
          gradientMap,
          1.05
        );
        book.position.set(-2.85 + b * 0.42, 1.2 + r * 1.15, -5.5);
        group.add(book);
      }
    }

    // Framed poster
    const frame = createCelMesh(new THREE.BoxGeometry(2.0, 2.5, 0.14), 0x3b2c26, gradientMap, 1.04);
    frame.position.set(1.8, 3.6, -6.18);
    group.add(frame);
    const art = new THREE.Mesh(
      new THREE.PlaneGeometry(1.65, 2.15),
      new THREE.MeshBasicMaterial({ color: 0xf4b266 })
    );
    art.position.set(1.8, 3.6, -6.09);
    group.add(art);
  } else {
    // Default: "warm_studio"
    bgHex = 0xf2d2b0;
    fogHex = 0xebcaa6;

    const floor = createCelMesh(new THREE.CylinderGeometry(12, 12, 0.4, 36), 0xd8a87e, gradientMap, 1.01);
    floor.position.set(0, -0.2, -1);
    group.add(floor);

    // Stylized geometric backdrop arches & pillars for depth parallax
    const backWall = createCelMesh(new THREE.BoxGeometry(18, 12, 0.6), 0xf7e5ce, gradientMap, 1.005);
    backWall.position.set(0, 5.8, -8.5);
    group.add(backWall);

    const archColors = [0xe89962, 0xd96b52, 0xf2bd6b];
    [
      [-3.4, 2.6, -6.4, 1.6, 5.2, 1.2, archColors[0]],
      [3.3, 2.2, -5.8, 1.8, 4.4, 1.2, archColors[1]],
      [0.2, 3.1, -7.2, 3.2, 6.2, 0.8, archColors[2]],
    ].forEach(([x, y, z, w, h, d, col]) => {
      const colMesh = createCelMesh(new THREE.BoxGeometry(w, h, d), col, gradientMap, 1.03);
      colMesh.position.set(x, y, z);
      group.add(colMesh);
    });

    // Potted plant silhouette in foreground-left for parallax
    const pot = createCelMesh(new THREE.CylinderGeometry(0.42, 0.28, 0.72, 14), 0xc86446, gradientMap, 1.05);
    pot.position.set(-1.95, 0.36, 1.2);
    group.add(pot);
    const leaf = createCelMesh(new THREE.DodecahedronGeometry(0.55, 0), 0x4f8a65, gradientMap, 1.05);
    leaf.position.set(-1.95, 1.1, 1.2);
    group.add(leaf);

    // Soft floating accent spheres in background
    const orb = createCelMesh(new THREE.SphereGeometry(0.48, 20, 16), 0xffd43b, gradientMap, 1.05);
    orb.position.set(2.1, 3.9, -4.4);
    group.add(orb);
  }

  return { group, bgHex, fogHex };
}

/**
 * Draw clean procedural 2D cartoon stick-figure placeholder onto a CanvasTexture
 * with bold ink outlines, expressive eyes/brows, blinking, and talking mouth pulse.
 */
function drawStickFigure(ctx, opts) {
  const {
    expression = "neutral",
    accentColor = "#FFD43B",
    shirtColor = "#2E6F95",
    talking = false,
    time = 0,
  } = opts;

  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  ctx.clearRect(0, 0, w, h);

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const cx = w / 2;
  const ink = "#1a1614";
  const breath = Math.sin(time * 2.6) * 6;
  const gesture = Math.sin(time * 4.2) * (talking ? 18 : 4);

  // Legs
  ctx.strokeStyle = ink;
  ctx.lineWidth = 22;
  ctx.beginPath();
  ctx.moveTo(cx - 48, 620 + breath * 0.4);
  ctx.lineTo(cx - 72, 910);
  ctx.moveTo(cx + 48, 620 + breath * 0.4);
  ctx.lineTo(cx + 72, 910);
  ctx.stroke();

  // Shoes
  ctx.fillStyle = accentColor;
  ctx.lineWidth = 12;
  [cx - 88, cx + 88].forEach((sx, idx) => {
    ctx.beginPath();
    ctx.ellipse(sx, 922, 46, 22, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // Tie highlight
    if (idx === 0) {
      ctx.beginPath();
      ctx.arc(sx - 8, 915, 4, 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      ctx.fillStyle = accentColor;
    }
  });

  // Torso (bold cartoon jacket/torso shape)
  ctx.fillStyle = shirtColor;
  ctx.strokeStyle = ink;
  ctx.lineWidth = 16;
  ctx.beginPath();
  ctx.roundRect(cx - 92, 395 + breath, 184, 240, 54);
  ctx.fill();
  ctx.stroke();

  // Arms
  ctx.strokeStyle = ink;
  ctx.lineWidth = 20;
  ctx.beginPath();
  ctx.moveTo(cx - 90, 445 + breath);
  ctx.quadraticCurveTo(cx - 165, 520 + breath, cx - 150, 595 - gesture);
  ctx.moveTo(cx + 90, 445 + breath);
  ctx.quadraticCurveTo(cx + 165, 510 + breath, cx + 175, 455 + gesture * 1.4);
  ctx.stroke();

  // Hands
  ctx.fillStyle = "#fff5e6";
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(cx - 150, 595 - gesture, 22, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx + 175, 455 + gesture * 1.4, 22, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Head
  const headY = 262 + breath;
  ctx.fillStyle = "#fff5e6";
  ctx.strokeStyle = ink;
  ctx.lineWidth = 16;
  ctx.beginPath();
  ctx.arc(cx, headY, 122, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Cheek warmth
  ctx.fillStyle = "rgba(255, 138, 101, 0.36)";
  ctx.beginPath();
  ctx.ellipse(cx - 64, headY + 26, 22, 12, 0, 0, Math.PI * 2);
  ctx.ellipse(cx + 64, headY + 26, 22, 12, 0, 0, Math.PI * 2);
  ctx.fill();

  // Blink cycle every ~3.4s
  const blink = (time % 3.4) > 3.26;
  const eyeY = headY - 8;
  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;
  ctx.lineWidth = 10;

  if (blink) {
    ctx.beginPath();
    ctx.moveTo(cx - 62, eyeY);
    ctx.lineTo(cx - 26, eyeY);
    ctx.moveTo(cx + 26, eyeY);
    ctx.lineTo(cx + 62, eyeY);
    ctx.stroke();
  } else {
    const r = expression === "surprised" ? 16 : 13;
    ctx.beginPath();
    ctx.arc(cx - 44, eyeY, r, 0, Math.PI * 2);
    ctx.arc(cx + 44, eyeY, r, 0, Math.PI * 2);
    ctx.fill();
    // Crisp eye sparkle
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(cx - 40, eyeY - 4, 4, 0, Math.PI * 2);
    ctx.arc(cx + 48, eyeY - 4, 4, 0, Math.PI * 2);
    ctx.fill();
  }

  // Expressive eyebrows
  ctx.strokeStyle = ink;
  ctx.lineWidth = 11;
  ctx.beginPath();
  if (expression === "surprised") {
    ctx.moveTo(cx - 68, headY - 56);
    ctx.lineTo(cx - 24, headY - 62);
    ctx.moveTo(cx + 24, headY - 62);
    ctx.lineTo(cx + 68, headY - 56);
  } else if (expression === "worried") {
    ctx.moveTo(cx - 68, headY - 36);
    ctx.lineTo(cx - 24, headY - 52);
    ctx.moveTo(cx + 24, headY - 52);
    ctx.lineTo(cx + 68, headY - 36);
  } else if (expression === "focused") {
    ctx.moveTo(cx - 68, headY - 48);
    ctx.lineTo(cx - 24, headY - 36);
    ctx.moveTo(cx + 24, headY - 36);
    ctx.lineTo(cx + 68, headY - 48);
  } else {
    ctx.moveTo(cx - 66, headY - 44);
    ctx.lineTo(cx - 24, headY - 48);
    ctx.moveTo(cx + 24, headY - 48);
    ctx.lineTo(cx + 66, headY - 44);
  }
  ctx.stroke();

  // Mouth (animated when talking)
  const mouthY = headY + 46;
  const openAmt = talking ? 10 + Math.abs(Math.sin(time * 18)) * 16 : 0;
  ctx.strokeStyle = ink;
  ctx.fillStyle = "#c84b4b";
  ctx.lineWidth = 10;

  if (expression === "surprised") {
    ctx.beginPath();
    ctx.ellipse(cx, mouthY + 4, 22, 26, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (talking) {
    ctx.beginPath();
    ctx.ellipse(cx, mouthY + 4, 28, openAmt, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (expression === "happy") {
    ctx.beginPath();
    ctx.arc(cx, mouthY - 8, 34, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();
  } else if (expression === "worried") {
    ctx.beginPath();
    ctx.arc(cx, mouthY + 26, 26, 1.15 * Math.PI, 1.85 * Math.PI);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.moveTo(cx - 28, mouthY);
    ctx.lineTo(cx + 28, mouthY);
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * Group word-level captions into chunks of 1-3 words for clean mobile readability.
 */
function buildCaptionChunks(captions) {
  if (!Array.isArray(captions) || captions.length === 0) return [];
  const chunks = [];
  let buf = [];

  for (let i = 0; i < captions.length; i++) {
    const item = captions[i];
    buf.push(item);
    const endsPunct = /[.!?,;:—]$/.test(String(item.word || ""));
    if (buf.length >= 3 || endsPunct || i === captions.length - 1) {
      chunks.push({
        words: buf,
        start: buf[0].start,
        end: buf[buf.length - 1].end,
      });
      buf = [];
    }
  }
  return chunks;
}

class ReelRuntime {
  constructor() {
    this.stageEl = document.getElementById("stage");
    this.captionEl = document.getElementById("caption-line");

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      preserveDrawingBuffer: true,
      powerPreference: "high-performance",
    });
    this.renderer.setSize(WIDTH, HEIGHT);
    this.renderer.setPixelRatio(1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.stageEl.prepend(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(42, WIDTH / HEIGHT, 0.1, 80);
    this.gradientMap = createToonGradientMap();

    // Warm three-point toon lighting
    this.hemiLight = new THREE.HemisphereLight(0xfff4df, 0x8b6b52, 1.05);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xffe1ad, 1.8);
    this.keyLight.position.set(4.5, 7.5, 6);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(0xffb380, 0.75);
    this.rimLight.position.set(-4, 4, -5);
    this.scene.add(this.rimLight);

    // Post-processing: RenderPass -> shallow BokehPass (DoF) -> OutputPass
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bokehPass = new BokehPass(this.scene, this.camera, {
      focus: 6.0,
      aperture: 0.00034,
      maxblur: 0.011,
    });
    this.composer.addPass(this.bokehPass);
    this.composer.addPass(new OutputPass());

    // Procedural character canvas plane
    this.charCanvas = document.createElement("canvas");
    this.charCanvas.width = 768;
    this.charCanvas.height = 1024;
    this.charCtx = this.charCanvas.getContext("2d");
    this.charCanvasTex = new THREE.CanvasTexture(this.charCanvas);
    this.charCanvasTex.colorSpace = THREE.SRGBColorSpace;

    this.charMat = new THREE.MeshBasicMaterial({
      map: this.charCanvasTex,
      transparent: true,
      alphaTest: 0.08,
      side: THREE.DoubleSide,
    });
    this.charPlane = new THREE.Mesh(new THREE.PlaneGeometry(2.25, 3.0), this.charMat);
    this.charPlane.position.set(0, 1.5, 0);
    this.scene.add(this.charPlane);

    // Soft grounding contact shadow under the 2D character
    const shadowGeo = new THREE.CircleGeometry(0.72, 24);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x22160f,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    this.contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
    this.contactShadow.position.set(0, 0.02, 0);
    this.scene.add(this.contactShadow);

    this.environments = new Map();
    this.spriteTextures = new Map();
    this.currentEnvName = null;
    this.config = null;
    this.chunks = [];
    this.useDof = true;
  }

  async loadSprites(scenes) {
    const loader = new THREE.TextureLoader();
    const paths = new Set();
    for (const s of scenes) {
      if (s.character && s.character.sprite) {
        paths.add(s.character.sprite);
      }
    }
    for (const p of paths) {
      try {
        const tex = await loader.loadAsync(p);
        tex.colorSpace = THREE.SRGBColorSpace;
        this.spriteTextures.set(p, tex);
      } catch (_err) {
        console.warn(`[hybrid-story-reel] Sprite not found, using procedural placeholder: ${p}`);
      }
    }
  }

  ensureEnvironment(name) {
    if (this.currentEnvName === name) return;
    if (this.currentEnvName && this.environments.has(this.currentEnvName)) {
      this.environments.get(this.currentEnvName).group.visible = false;
    }
    if (!this.environments.has(name)) {
      const env = buildEnvironment(name, this.gradientMap);
      this.environments.set(name, env);
      this.scene.add(env.group);
    }
    const active = this.environments.get(name);
    active.group.visible = true;
    this.scene.background = new THREE.Color(active.bgHex);
    this.scene.fog = new THREE.Fog(active.fogHex, 6.5, 21.0);
    this.currentEnvName = name;
  }

  async init(config) {
    this.config = config;
    this.useDof = config.meta?.dof !== false;
    this.bokehPass.enabled = this.useDof;
    this.chunks = buildCaptionChunks(config.captions || []);
    await this.loadSprites(config.scenes || []);
    this.setFrame(0);
    window.__reelReady = true;
  }

  getActiveScene(timeSec) {
    const scenes = this.config?.scenes || [];
    if (scenes.length === 0) {
      return {
        start: 0,
        end: 60,
        environment: "warm_studio",
        character: { expression: "happy", position: [0, 0, 0] },
        camera: { move: "static", from: [0, 1.8, 6.2], to: [0, 1.8, 6.2], target: [0, 1.5, 0] },
      };
    }
    for (const s of scenes) {
      if (timeSec >= s.start && timeSec < s.end) return s;
    }
    return scenes[scenes.length - 1];
  }

  getActiveWord(timeSec) {
    for (const w of this.config?.captions || []) {
      if (timeSec >= w.start && timeSec <= w.end) return w;
    }
    return null;
  }

  applyCamera(sceneSpec, localT, targetPos) {
    const cam = sceneSpec.camera || {};
    const move = cam.move || "static";
    const t = easeValue(localT, cam.ease || "inOut");

    const from = cam.from || [0, 1.85, 6.3];
    const to = cam.to || from;
    const lookFrom = cam.targetFrom || cam.target || [targetPos[0], targetPos[1] + 1.45, targetPos[2]];
    const lookTo = cam.targetTo || lookFrom;

    let pos = lerpVec3(from, to, t);
    let look = lerpVec3(lookFrom, lookTo, t);
    let fov = cam.fovFrom ?? 42;
    const fovTo = cam.fovTo ?? fov;

    if (move === "orbit") {
      const radius = cam.radius ?? 6.2;
      const angleFrom = ((cam.angleFromDeg ?? -18) * Math.PI) / 180;
      const angleTo = ((cam.angleToDeg ?? 18) * Math.PI) / 180;
      const ang = angleFrom + (angleTo - angleFrom) * t;
      const h = cam.height ?? 1.85;
      pos = [look[0] + Math.sin(ang) * radius, h, look[2] + Math.cos(ang) * radius];
    } else if (move === "zoom") {
      pos = from;
      fov = fov + (fovTo - fov) * t;
    } else if (move === "dolly_zoom") {
      fov = (cam.fovFrom ?? 38) + ((cam.fovTo ?? 58) - (cam.fovFrom ?? 38)) * t;
      const d0 = from[2] - look[2];
      const scale = Math.tan(((cam.fovFrom ?? 38) * Math.PI) / 360) / Math.tan((fov * Math.PI) / 360);
      pos = [from[0], from[1], look[2] + d0 * scale];
    } else {
      fov = fov + (fovTo - fov) * t;
    }

    this.camera.position.set(pos[0], pos[1], pos[2]);
    this.camera.fov = fov;
    this.camera.lookAt(look[0], look[1], look[2]);
    this.camera.updateProjectionMatrix();

    // Focus shallow DoF cleanly on the active character plane
    const dist = this.camera.position.distanceTo(this.charPlane.position);
    if (this.bokehPass.uniforms?.focus) {
      this.bokehPass.uniforms.focus.value = dist;
    }
  }

  updateCaptions(timeSec) {
    let activeChunk = null;
    for (const chunk of this.chunks) {
      if (timeSec >= chunk.start - 0.08 && timeSec <= chunk.end + 0.16) {
        activeChunk = chunk;
        break;
      }
    }
    if (!activeChunk) {
      this.captionEl.innerHTML = "";
      return;
    }

    const html = activeChunk.words
      .map((w) => {
        let cls = "cap-word";
        if (timeSec >= w.start && timeSec <= w.end + 0.04) {
          cls += " active";
        } else if (timeSec > w.end + 0.04) {
          cls += " past";
        }
        const safe = String(w.word)
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;");
        return `<span class="${cls}">${safe}</span>`;
      })
      .join(" ");
    this.captionEl.innerHTML = html;
  }

  setFrame(timeSec) {
    const s = this.getActiveScene(timeSec);
    const dur = Math.max(0.001, (s.end ?? 1) - (s.start ?? 0));
    const localT = Math.max(0, Math.min(1, (timeSec - (s.start ?? 0)) / dur));

    this.ensureEnvironment(s.environment || "warm_studio");

    const charCfg = s.character || {};
    const charPos = charCfg.position || [0, 0, 0];
    const activeWord = this.getActiveWord(timeSec);
    const talking = Boolean(activeWord);

    this.charPlane.position.set(charPos[0], charPos[1] + 1.5, charPos[2]);
    this.contactShadow.position.set(charPos[0], charPos[1] + 0.02, charPos[2]);

    const spriteTex = charCfg.sprite ? this.spriteTextures.get(charCfg.sprite) : null;
    if (spriteTex) {
      if (this.charMat.map !== spriteTex) {
        this.charMat.map = spriteTex;
        this.charMat.needsUpdate = true;
      }
      // Subtle breathing bob for static PNG sprites
      this.charPlane.position.y += Math.sin(timeSec * 3.0) * 0.03;
    } else {
      if (this.charMat.map !== this.charCanvasTex) {
        this.charMat.map = this.charCanvasTex;
        this.charMat.needsUpdate = true;
      }
      drawStickFigure(this.charCtx, {
        expression: charCfg.expression || (talking ? "talking" : "happy"),
        accentColor: charCfg.accentColor || "#FFD43B",
        shirtColor: charCfg.shirtColor || "#2E6F95",
        talking,
        time: timeSec,
      });
      this.charCanvasTex.needsUpdate = true;
    }

    this.applyCamera(s, localT, charPos);
    // Keep 2D billboard facing the camera horizontally (2.5D paper-cutout feel)
    this.charPlane.lookAt(this.camera.position.x, this.charPlane.position.y, this.camera.position.z);

    this.updateCaptions(timeSec);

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

// Auto-load script.example.json when opened directly in a browser for preview
if (!window.__MANUAL_INIT__) {
  fetch("./script.example.json")
    .then((r) => (r.ok ? r.json() : null))
    .then((cfg) => {
      if (cfg) runtime.init(cfg);
    })
    .catch(() => {});
}
