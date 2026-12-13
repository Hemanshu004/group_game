import type Phaser from "phaser";
import { VILLAGE_GRID } from "./iso";
import { mulberry32 } from "./rng";
import { BORDER, type VillagePlan } from "./villagePlan";

/**
 * The soft, painted ground, baked once into ONE canvas texture (one draw call):
 * grass with gentle colour noise, a barely visible checker, grass tufts, soft
 * dirt paths, a pond with a sandy shore, and a brighter grass patch with soft
 * ambient-occlusion shading under every building slot.
 *
 * Soft edges come from drawing those layers on a quarter-size canvas and
 * scaling it up (cheap, and needs no canvas blur filter).
 */

const SPAN = VILLAGE_GRID + 2 * BORDER;
const W = SPAN * 64;
const H = SPAN * 32;
/** World position of the canvas' top-left corner. */
const ORIGIN = { x: -SPAN * 32, y: -BORDER * 32 }; // = tileToWorld(-B, G+B).x, tileToWorld(-B, -B).y

type Slot = { x: number; y: number; size: number; type?: string };

/** Map tile space onto a canvas of the given scale (1 = full size). */
function iso(ctx: CanvasRenderingContext2D, s: number) {
  // canvas X = 32(x - y) + W/2, Y = 16(x + y) + BORDER*32 (world position minus ORIGIN)
  ctx.setTransform(32 * s, 16 * s, -32 * s, 16 * s, (W / 2) * s, BORDER * 32 * s);
}

function fillTiles(ctx: CanvasRenderingContext2D, tiles: Iterable<string>, grow: number) {
  ctx.beginPath();
  for (const id of tiles) {
    const [x, y] = id.split(",").map(Number);
    ctx.rect(x - grow, y - grow, 1 + 2 * grow, 1 + 2 * grow);
  }
  ctx.fill();
}

export function bakeGround(scene: Phaser.Scene, plan: VillagePlan, slots: Slot[]): { key: string; x: number; y: number } {
  const key = `ground-${plan.key}`;
  const at = { key, x: ORIGIN.x, y: ORIGIN.y };
  if (scene.textures.exists(key)) return at;
  const rand = mulberry32(424242);
  const G = VILLAGE_GRID;

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;

  // ---- clip to the island diamond
  iso(ctx, 1);
  ctx.beginPath();
  ctx.rect(-BORDER, -BORDER, SPAN, SPAN);
  ctx.clip();
  ctx.fillStyle = "#7cc35a";
  ctx.fillRect(-BORDER, -BORDER, SPAN, SPAN);

  // ---- soft layers on a quarter-size canvas
  const q = 0.25;
  const soft = document.createElement("canvas");
  soft.width = W * q;
  soft.height = H * q;
  const sc = soft.getContext("2d")!;
  // colour noise: big gentle light / dark blotches
  sc.setTransform(1, 0, 0, 1, 0, 0);
  for (let i = 0; i < 260; i++) {
    const x = rand() * soft.width, y = rand() * soft.height, r = 4 + rand() * 14;
    sc.fillStyle = rand() < 0.5 ? "rgba(150,214,104,0.35)" : "rgba(92,166,70,0.30)";
    sc.beginPath();
    sc.ellipse(x, y, r, r * 0.55, 0, 0, Math.PI * 2);
    sc.fill();
  }
  iso(sc, q);
  // a brighter patch + soft shading under every building slot
  const footprint = new Set<string>();
  for (const s of slots) {
    if (s.type === "walls") continue;
    for (let x = s.x; x < s.x + s.size; x++) for (let y = s.y; y < s.y + s.size; y++) footprint.add(`${x},${y}`);
    sc.fillStyle = "rgba(178,232,120,0.55)";
    sc.fillRect(s.x - 0.45, s.y - 0.45, s.size + 0.9, s.size + 0.9);
  }
  for (const s of slots) {
    if (s.type === "walls") continue;
    sc.fillStyle = "rgba(28,70,18,0.30)";
    sc.fillRect(s.x + 0.12, s.y + 0.12, s.size + 0.05, s.size + 0.05);
  }
  // sandy shore, water, dirt paths (dark rim first, then the path)
  sc.fillStyle = "#e8d7a0";
  fillTiles(sc, plan.shore, 0.15);
  fillTiles(sc, plan.water, 0.25);
  sc.fillStyle = "#3fa7e0";
  fillTiles(sc, plan.water, 0.05);
  sc.fillStyle = "rgba(150,112,62,0.55)";
  fillTiles(sc, plan.paths, 0.16);
  sc.fillStyle = "#dcbc80";
  fillTiles(sc, plan.paths, 0.02);
  // darker grass at the island's edge
  sc.setTransform(1, 0, 0, 1, 0, 0);
  const vg = sc.createRadialGradient(soft.width / 2, soft.height / 2, soft.height * 0.3, soft.width / 2, soft.height / 2, soft.width * 0.55);
  vg.addColorStop(0, "rgba(30,70,20,0)");
  vg.addColorStop(1, "rgba(30,70,20,0.22)");
  sc.fillStyle = vg;
  sc.fillRect(0, 0, soft.width, soft.height);

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(soft, 0, 0, W, H);
  ctx.restore();

  // ---- crisp details at full size
  iso(ctx, 1);
  // barely visible checker inside the build area
  ctx.fillStyle = "rgba(255,255,255,0.035)";
  ctx.beginPath();
  for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) if ((x + y) % 2 === 0) ctx.rect(x, y, 1, 1);
  ctx.fill();

  const busy = (x: number, y: number) => {
    const id = `${Math.floor(x)},${Math.floor(y)}`;
    return plan.paths.has(id) || plan.water.has(id) || plan.shore.has(id) || footprint.has(id);
  };
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const toCanvas = (x: number, y: number) => ({ x: 32 * (x - y) + W / 2, y: 16 * (x + y) + BORDER * 32 });

  // grass tufts
  ctx.lineCap = "round";
  for (let i = 0; i < 900; i++) {
    const tx = -BORDER + rand() * SPAN, ty = -BORDER + rand() * SPAN;
    if (busy(tx, ty)) continue;
    const p = toCanvas(tx, ty);
    const dark = rand() < 0.7;
    ctx.strokeStyle = dark ? "rgba(52,122,44,0.55)" : "rgba(196,240,150,0.6)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (const dx of [-2.5, 0, 2.5]) {
      ctx.moveTo(p.x + dx * 0.6, p.y);
      ctx.lineTo(p.x + dx, p.y - 3.5 - rand() * 3);
    }
    ctx.stroke();
  }
  // pebbles on the paths
  for (const id of plan.paths) {
    const [x, y] = id.split(",").map(Number);
    for (let j = 0; j < 2; j++) {
      if (rand() < 0.4) continue;
      const p = toCanvas(x + 0.15 + rand() * 0.7, y + 0.15 + rand() * 0.7);
      ctx.fillStyle = rand() < 0.5 ? "rgba(140,104,60,0.55)" : "rgba(255,240,200,0.6)";
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, 1.6 + rand() * 1.6, 1 + rand(), 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // little wave highlights on the water
  ctx.strokeStyle = "rgba(255,255,255,0.55)";
  ctx.lineWidth = 1.5;
  for (const id of plan.water) {
    if (rand() < 0.35) continue;
    const [x, y] = id.split(",").map(Number);
    const p = toCanvas(x + 0.3 + rand() * 0.4, y + 0.3 + rand() * 0.4);
    ctx.beginPath();
    ctx.moveTo(p.x - 7, p.y);
    ctx.quadraticCurveTo(p.x - 3.5, p.y - 3, p.x, p.y);
    ctx.quadraticCurveTo(p.x + 3.5, p.y - 3, p.x + 7, p.y);
    ctx.stroke();
  }

  scene.textures.addCanvas(key, canvas);
  return at;
}

/** Add the baked ground image to a scene (depth below everything). */
export function addGround(scene: Phaser.Scene, plan: VillagePlan, slots: Slot[]): Phaser.GameObjects.Image {
  const g = bakeGround(scene, plan, slots);
  return scene.add.image(g.x, g.y, g.key).setOrigin(0, 0).setDepth(-10000);
}
