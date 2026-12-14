import * as Phaser from "phaser";
import type { Building, Village, WallRing } from "@/lib/game/types";
import { wallTiles } from "@/lib/game/buildings";
import { fmtDuration, fmtGold } from "@/lib/game/format";
import { mineAvailable } from "@/lib/game/mine";
import { Art, type ArtRef } from "../art/manifest";
import { artProgress, artScale, ensureArt, sceneReady } from "../textures";
import { CameraControls } from "../cameraControls";
import { displayFont } from "../fonts";
import type { Bridge } from "../bridge";
import { VILLAGE_GRID, footprintBottom, tileToWorld } from "../iso";
import { dressHero } from "../heroLook";
import { planVillage, seedOf, type Spot, type VillagePlan } from "../villagePlan";
import { lookKey, type HeroLook } from "@/lib/game/progression";
import type { ObstacleKind, VillageObstacle } from "@/lib/game/types";
import { buildingAnchors } from "../art/buildings";
import { addGround } from "../ground";
import { FX, ensureFxTextures } from "../fxTextures";
import { onSpeaking, playVoice } from "@/lib/audio/voice";
import { DEFAULT_THEME, type VillageTheme } from "@/lib/game/themes";

export type VillageEvents = {
  /** React -> scene */
  village: {
    village: Village;
    clockOffset: number;
    /** Heroes the owner OWNS (stand at the Hero Hall), minus the chief. */
    heroes: VillageHero[];
    /** The owner's own character: identity, always by the Town Hall. */
    chief: VillageChief | null;
    theme: VillageTheme;
  };
  select: string | null;
  /** scene -> React */
  tap: string | null;
  collect: string;
  due: string;
  /** Tapped an obstacle to clear it (its id). */
  clear: number;
};

/** A hero standing in the village: one the village's owner owns (starter + unlocked). */
export interface VillageHero {
  /** Character id (for its voice). */
  id: string;
  artPath: string;
  /** Skin (null = default look). */
  look: HeroLook | null;
}

/** The village owner's character, standing by the Town Hall with a name banner. */
export interface VillageChief {
  id: string;
  artPath: string;
  look: HeroLook | null;
  label: string;
}

interface View {
  b: Building;
  /** The upgrade timer bar has something drawn (cleared when the upgrade ends). */
  barDrawn?: boolean;
  artKey: string;
  /** The building sprite (for walls: the front-most segment, used as the anchor). */
  sprite: Phaser.GameObjects.Image;
  /** Walls only: every segment image, and the rings they were built for. */
  segments: Phaser.GameObjects.Image[];
  ringKey: string;
  bar: Phaser.GameObjects.Graphics;
  timer: Phaser.GameObjects.Text;
  bubble: Phaser.GameObjects.Container;
  bubbleText: Phaser.GameObjects.Text;
  dueSent: boolean;
  /** Footprint bottom corner (depth anchor) for non-wall buildings. */
  baseY: number;
  /** Scaffolding and dust while an upgrade runs (a builder walks over from a hut). */
  fx: UpgradeFx | null;
  /** Waving flag cloth (buildings with a flag pole). */
  flag: Phaser.GameObjects.Image | null;
  flagAt: { fx: number; fy: number } | null;
  chimney: { fx: number; fy: number } | null;
  phase: number;
}

interface UpgradeFx {
  scaffold: Phaser.GameObjects.Graphics;
  dust: Phaser.GameObjects.Particles.ParticleEmitter;
}

/** A builder: lives by a hut, walks to whatever is being upgraded and hammers there. */
interface Worker {
  img: Phaser.GameObjects.Image;
  hammer: Phaser.GameObjects.Image;
  home: { x: number; y: number };
  job: string | null;
  walking: boolean;
  working: boolean;
  phase: number;
}

/** Something that walks about: a villager, a hero by the Hero Hall. */
interface Walker {
  img: Phaser.GameObjects.Image;
  /** where it stands (tweened); the sprite adds bobbing on top */
  x: number;
  y: number;
  baseScale: number;
  walking: boolean;
  phase: number;
  /** extra things that follow it (skin badge, glow ring) with their offsets */
  follow: { o: Phaser.GameObjects.Components.Transform & Phaser.GameObjects.Components.Depth; dx: number; dy: number; dd: number }[];
  id?: string;
  /** standing still: draw in front of this depth too */
  minDepth: number;
  lift: number;
}

/** A trained troop sitting or standing round a campfire. */
interface Camper {
  img: Phaser.GameObjects.Image;
  bx: number;
  by: number;
  s: number;
  sit: boolean;
  phase: number;
  lift: number;
  stretch: number;
}

interface Obstacle {
  o: VillageObstacle;
  img: Phaser.GameObjects.Image;
  shown: boolean;
  sway: number;
}

const OBSTACLE_ART = (o: VillageObstacle): ArtRef => {
  const k: ObstacleKind = o.kind;
  if (k === "rock") return Art.rock();
  if (k === "tree") return Art.tree(o.id);
  if (k === "bush") return Art.bush();
  if (k === "mushroom") return Art.mushroom();
  if (k === "dead_tree") return Art.deadTree();
  return Art.flowers(o.id);
};

/** Higher levels are drawn a little bigger (Lv1 84% → Lv9+ 100% of the footprint). */
const levelScale = (b: Building) => (b.type === "walls" || b.level < 1 ? 1 : 0.84 + 0.02 * Math.min(8, b.level));

const CHIEF_H = 135;             // on-screen height of the village chief (world px)
const OTHER_HERO_H = 110;        // owned heroes strolling by the Hero Hall
const VILLAGERS = 5;             // villagers walking the paths
const MAX_WORKERS = 5;
const TROOP_H = 40;              // trained troops wandering round the army camps
const TROOPS_PER_CAMP = 10;      // figures drawn per camp at most

export default class VillageScene extends Phaser.Scene {
  private bridge!: Bridge<VillageEvents>;
  private controls!: CameraControls;
  private views = new Map<string, View>();
  private selection!: Phaser.GameObjects.Graphics;
  private levelBadge: Phaser.GameObjects.Container | null = null;
  private selectedId: string | null = null;
  private heroSprites: Phaser.GameObjects.GameObject[] = [];
  private heroKey = "";
  private heroRetries = 0;
  private plan: VillagePlan | null = null;
  private ground: Phaser.GameObjects.GameObject[] = [];
  private troopSprites: Phaser.GameObjects.Image[] = [];
  private troopKey = "";
  private readOnly = false;
  private theme: VillageTheme = DEFAULT_THEME;
  private clockOffset = 0;
  private alive = true;
  private applying: Promise<void> = Promise.resolve();
  private village: Village | null = null;
  // life
  private swayers: { img: Phaser.GameObjects.Image; phase: number; amp: number }[] = [];
  private obstacles = new Map<number, Obstacle>();
  private pendingClear = new Map<number, number>();
  private workers: Worker[] = [];
  private hutKey = "";
  private huts: { img: Phaser.GameObjects.Image; chimney: { x: number; y: number } }[] = [];
  private villagers: Walker[] = [];
  private heroWalkers: Walker[] = [];
  private chiefWalker: Walker | null = null;
  private campers: Camper[] = [];
  private fires: { flame: Phaser.GameObjects.Image; glow: Phaser.GameObjects.Image; s: number; phase: number }[] = [];
  private clouds: Phaser.GameObjects.Image[] = [];
  private smoke!: Phaser.GameObjects.Particles.ParticleEmitter;
  private glints!: Phaser.GameObjects.Particles.ParticleEmitter;
  private speech: { bubble: Phaser.GameObjects.Container; who: Walker }[] = [];
  private slowTick = 0;
  private smokeTick = 0;

  constructor() {
    super("village");
  }

  async create() {
    this.bridge = this.registry.get("bridge");
    this.events.once(Phaser.Scenes.Events.DESTROY, () => (this.alive = false));
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => (this.alive = false));

    this.controls = new CameraControls(this, 0.35, 1.8);
    this.selection = this.add.graphics();
    this.fitCamera();
    this.scale.on("resize", () => this.fitCamera());

    ensureFxTextures(this);
    await ensureArt(this, [
      Art.tree(0), Art.tree(1), Art.tree(2), Art.rock(), Art.bush(), Art.deadTree(), Art.mushroom(),
      ...[0, 1, 2, 3, 4].map((v) => Art.flowers(v)),
      ...[0, 1, 2, 3, 4].map((v) => Art.villager(v)),
      Art.builder(), Art.hammer(), Art.dust(), Art.sparkle(), Art.coin(), Art.flame(), Art.snow(),
    ], artProgress(this));
    if (!this.alive) return;
    sceneReady(this);
    this.makeAmbient();
    const offSpeak = onSpeaking((id) => this.showSpeech(id));
    this.events.once(Phaser.Scenes.Events.DESTROY, offSpeak);

    const unsubs = [
      this.bridge.on("village", (d) => this.queueApply(d)),
      this.bridge.on("select", (id) => this.setSelected(id)),
    ];
    this.events.once(Phaser.Scenes.Events.DESTROY, () => unsubs.forEach((u) => u()));

    const last = this.bridge.latest("village");
    if (last) this.queueApply(last);

    // tap on empty ground clears the selection
    this.input.on("pointerup", (_p: Phaser.Input.Pointer, over: Phaser.GameObjects.GameObject[]) => {
      if (!this.controls.moved && over.length === 0) this.bridge.emit("tap", null);
    });
  }

  private fitCamera() {
    const cam = this.cameras.main;
    const { width, height } = this.scale;
    const worldW = (VILLAGE_GRID + 2) * 64;
    const worldH = (VILLAGE_GRID + 2) * 32 + 160;
    const zoom = Phaser.Math.Clamp(Math.min(width / worldW, height / worldH), 0.35, 1.2);
    cam.setZoom(zoom);
    const c = tileToWorld(VILLAGE_GRID / 2, VILLAGE_GRID / 2);
    cam.centerOn(c.x, c.y - 40);
  }

  // ---------------------------------------------------------------- ground
  /** Soft painted ground, flowers, rocks, trees, obstacles and villagers (redrawn only if the layout changes). */
  private drawGround(village: Village) {
    if (!village.layout) return;
    const key = String(seedOf(JSON.stringify(village.layout)));
    if (this.plan?.key === key) return;
    for (const o of this.ground) {
      this.tweens.killTweensOf(o);
      o.destroy();
    }
    this.ground = [];
    this.swayers = [];
    this.obstacles.clear();
    this.tweens.killTweensOf(this.villagers);
    this.villagers = [];
    this.hutKey = "";
    const plan = (this.plan = planVillage(village.layout));
    const add = <T extends Phaser.GameObjects.GameObject>(o: T) => (this.ground.push(o), o);

    add(addGround(this, plan, village.layout.slots));
    for (const [x, y, v] of plan.flowers) {
      const ref = Art.flowers(v);
      const p = tileToWorld(x + 1, y + 1);
      add(this.add.image(p.x, p.y, ref.key).setOrigin(0.5, 1).setScale(artScale(ref)).setDepth(-9000));
    }
    for (const [x, y] of plan.rocks) {
      const ref = Art.rock();
      const p = tileToWorld(x, y);
      add(this.add.image(p.x, p.y, ref.key).setOrigin(0.5, 0.85).setScale(artScale(ref) * (0.8 + ((x * 7 + y) % 5) * 0.08)).setDepth(p.y));
    }
    for (const [x, y, kind, v] of plan.trees) {
      const ref: ArtRef = kind === "tree" ? Art.tree(v) : Art.bush();
      const p = tileToWorld(x, y);
      const img = add(this.add.image(p.x, p.y, ref.key).setOrigin(0.5, 0.92).setScale(artScale(ref)).setDepth(p.y));
      this.swayers.push({ img, phase: x * 1.7 + y * 0.9, amp: kind === "tree" ? 1.6 : 1.1 });
    }

    // obstacles: tap to clear for a little gold; they grow back later
    for (const o of village.layout.obstacles ?? []) {
      const ref = OBSTACLE_ART(o);
      const p = tileToWorld(o.x + 0.5, o.y + 0.5);
      const flat = o.kind === "flowers" || o.kind === "mushroom";
      const img = add(
        this.add
          .image(p.x, p.y + (flat ? 8 : 0), ref.key)
          .setOrigin(0.5, flat ? 1 : 0.9)
          .setScale(artScale(ref) * (o.kind === "tree" || o.kind === "dead_tree" ? 1.05 : 1.15))
          .setDepth(p.y)
          .setInteractive({ pixelPerfect: true, alphaTolerance: 10, useHandCursor: true }),
      );
      const ob: Obstacle = { o, img, shown: true, sway: o.kind === "tree" || o.kind === "bush" || o.kind === "dead_tree" ? 1.3 : 0 };
      img.on("pointerup", () => {
        if (this.controls.moved || !ob.shown) return;
        if (this.readOnly) {
          this.tweens.add({ targets: img, angle: { from: -6, to: 6 }, duration: 70, yoyo: true, repeat: 2, onComplete: () => img.setAngle(0) });
          return;
        }
        this.clearObstacle(ob);
      });
      this.obstacles.set(o.id, ob);
      if (ob.sway) this.swayers.push({ img, phase: o.x + o.y * 1.3, amp: ob.sway });
    }

    // villagers stroll along the paths
    const tiles = [...plan.paths].map((id) => id.split(",").map(Number) as [number, number]);
    for (let i = 0; i < VILLAGERS && tiles.length; i++) {
      const [x, y] = tiles[Math.floor(Math.random() * tiles.length)];
      const ref = Art.villager(i);
      const p = tileToWorld(x + 0.5, y + 0.5);
      const img = add(this.add.image(p.x, p.y, ref.key).setOrigin(0.5, 0.95).setScale(artScale(ref) * 0.95).setDepth(p.y));
      const w: Walker = { img, x: p.x, y: p.y, baseScale: img.scale, walking: false, phase: i * 1.9, follow: [], minDepth: 0, lift: 0 };
      this.villagers.push(w);
      this.walkPaths(w, x, y, null);
    }
    this.heroKey = ""; // spots may have moved
    this.troopKey = "";
  }

  /** One step to a neighbouring path tile, then the next (rarely turning back; pausing now and then). */
  private walkPaths(w: Walker, x: number, y: number, from: string | null) {
    if (!w.img.active || !this.plan) return;
    const paths = this.plan.paths;
    const next = [[1, 0], [-1, 0], [0, 1], [0, -1]]
      .map(([dx, dy]) => [x + dx, y + dy] as [number, number])
      .filter(([nx, ny]) => paths.has(`${nx},${ny}`));
    const fwd = next.filter(([nx, ny]) => `${nx},${ny}` !== from);
    const pick = (fwd.length && Math.random() > 0.05 ? fwd : next)[Math.floor(Math.random() * (fwd.length || next.length))];
    if (!pick) return;
    const [nx, ny] = pick;
    const p = tileToWorld(nx + 0.3 + Math.random() * 0.4, ny + 0.3 + Math.random() * 0.4);
    w.img.setFlipX(p.x < w.x);
    w.walking = true;
    this.tweens.add({
      targets: w,
      x: p.x,
      y: p.y,
      duration: (Phaser.Math.Distance.Between(w.x, w.y, p.x, p.y) / 24) * 1000,
      onComplete: () => {
        w.walking = false;
        const rest = Math.random() < 0.15 ? Phaser.Math.Between(1200, 3500) : 0;
        this.time.delayedCall(rest, () => this.walkPaths(w, nx, ny, `${x},${y}`));
      },
    });
  }

  /** Poof, coins and "+N", then ask the server (it pays and records when it grows back). */
  private clearObstacle(ob: Obstacle) {
    const { img, o } = ob;
    this.pendingClear.set(o.id, Date.now() + 6000);
    ob.shown = false;
    this.tweens.killTweensOf(img);
    this.tweens.add({ targets: img, scaleY: img.scaleY * 0.2, scaleX: img.scaleX * 1.3, alpha: 0, duration: 220, ease: "Quad.In", onComplete: () => img.setVisible(false) });
    const cy = img.y - img.displayHeight * 0.4;
    const dust = this.add
      .particles(img.x, cy, Art.dust().key, {
        speed: { min: 30, max: 90 }, lifespan: 700, scale: { start: 0.9, end: 1.8 }, alpha: { start: 0.8, end: 0 }, emitting: false,
      })
      .setDepth(img.depth + 1);
    dust.explode(12);
    this.time.delayedCall(900, () => dust.destroy());
    this.coinPop(img.x, cy, 5);
    const gold = this.village?.obstacle_rewards?.[o.kind];
    if (gold) this.floatText(img.x, cy - 20, `+${gold}`, "#fde047");
    this.bridge.emit("clear", o.id);
  }

  /** Show / hide obstacles (cleared ones grow back with a pop). */
  private syncObstacles(now: number) {
    const cleared = this.village?.cleared_obstacles ?? {};
    for (const ob of this.obstacles.values()) {
      const until = cleared[String(ob.o.id)];
      const pend = this.pendingClear.get(ob.o.id);
      if (pend && (until || pend < Date.now())) this.pendingClear.delete(ob.o.id);
      const hidden = (until && Date.parse(until) > now) || this.pendingClear.has(ob.o.id);
      if (hidden && ob.shown) {
        ob.shown = false;
        ob.img.setVisible(false);
      } else if (!hidden && !ob.shown) {
        ob.shown = true;
        const sc = artScale(OBSTACLE_ART(ob.o)) * (ob.o.kind === "tree" || ob.o.kind === "dead_tree" ? 1.05 : 1.15);
        ob.img.setVisible(true).setAlpha(1).setScale(0);
        this.tweens.add({ targets: ob.img, scale: sc, duration: 450, ease: "Back.Out" });
      }
    }
  }

  private coinPop(x: number, y: number, n: number) {
    const ref = Art.coin();
    for (let i = 0; i < n; i++) {
      const c = this.add.image(x, y, ref.key).setScale(artScale(ref) * 1.2).setDepth(100010);
      const dx = Phaser.Math.Between(-36, 36);
      this.tweens.add({ targets: c, x: x + dx, duration: 650, ease: "Linear" });
      this.tweens.add({
        targets: c, y: y - Phaser.Math.Between(30, 55), duration: 320, ease: "Quad.Out", yoyo: true,
        onComplete: () => this.tweens.add({ targets: c, alpha: 0, duration: 200, onComplete: () => c.destroy() }),
      });
    }
  }

  private floatText(x: number, y: number, text: string, color: string) {
    const t = this.add
      .text(x, y, text, { fontFamily: displayFont(), fontSize: "22px", color, stroke: "#713f12", strokeThickness: 5 })
      .setOrigin(0.5)
      .setDepth(100011);
    this.tweens.add({ targets: t, y: y - 46, alpha: { from: 1, to: 0 }, duration: 1100, ease: "Quad.Out", onComplete: () => t.destroy() });
  }

  // ---------------------------------------------------------------- ambience
  /** Chimney smoke, glints, floating motes, snow in Dec/Jan and drifting cloud shadows. */
  private makeAmbient() {
    this.smoke = this.add
      .particles(0, 0, FX.soft, {
        speedY: { min: -30, max: -18 }, speedX: { min: 4, max: 12 }, lifespan: 2600,
        scale: { start: 0.22, end: 0.75 }, alpha: { start: 0.5, end: 0 }, tint: 0xd6d3d1,
        emitting: false, maxAliveParticles: 70,
      })
      .setDepth(60000);
    this.glints = this.add
      .particles(0, 0, Art.sparkle().key, {
        speed: { min: 8, max: 30 }, lifespan: 800, scale: { start: 0.6, end: 0 }, rotate: { min: 0, max: 90 },
        emitting: false, maxAliveParticles: 30,
      })
      .setDepth(60001);
    const area = new Phaser.Geom.Rectangle(-1000, -150, 2000, 1000);
    // light motes floating up
    this.add
      .particles(0, 0, FX.soft, {
        emitZone: { type: "random", source: area, quantity: 1 } as Phaser.Types.GameObjects.Particles.EmitZoneData,
        speedY: { min: -14, max: -5 }, speedX: { min: -4, max: 4 }, lifespan: 3200,
        scale: { start: 0.14, end: 0.05 }, alpha: { start: 0.7, end: 0 }, tint: 0xfff3b0,
        blendMode: Phaser.BlendModes.ADD, frequency: 260, maxAliveParticles: 24,
      })
      .setDepth(60002);
    const month = new Date().getMonth();
    if (month === 11 || month === 0) {
      this.add
        .particles(0, 0, Art.snow().key, {
          emitZone: { type: "random", source: new Phaser.Geom.Rectangle(-1100, -500, 2200, 1300), quantity: 1 } as Phaser.Types.GameObjects.Particles.EmitZoneData,
          speedY: { min: 16, max: 32 }, speedX: { min: -10, max: 6 }, lifespan: 7000,
          scale: { min: 0.35, max: 0.8 }, alpha: { start: 0.9, end: 0 }, frequency: 70, maxAliveParticles: 110,
        })
        .setDepth(60003);
    }
    for (let i = 0; i < 3; i++) {
      this.clouds.push(
        this.add
          .image(-900 + i * 750, -100 + i * 260, FX.cloud)
          .setScale(2.4 + i * 0.5)
          .setAlpha(0.2)
          .setDepth(59000),
      );
    }
  }

  /** Builder huts (one per builder) in the owner's colour, each with its builder. */
  private placeHuts(village: Village) {
    if (!this.plan) return;
    const n = Math.min(MAX_WORKERS, village.builders ?? 2, this.plan.huts.length);
    const key = `${this.plan.key}|${n}|${this.theme.id}`;
    if (key === this.hutKey) return;
    this.hutKey = key;
    for (const h of this.huts) h.img.destroy();
    for (const w of this.workers) {
      this.tweens.killTweensOf([w.img, w.hammer]);
      w.img.destroy();
      w.hammer.destroy();
    }
    this.huts = [];
    this.workers = [];
    const hutRef = Art.builderHut(this.theme), bRef = Art.builder(), hRef = Art.hammer();
    for (const [hx, hy] of this.plan.huts.slice(0, n)) {
      const p = tileToWorld(hx + 1.25, hy + 1.25);
      const img = this.add.image(p.x, p.y + 14, hutRef.key).setOrigin(0.5, 0.9).setScale(artScale(hutRef) * 1.35).setDepth(p.y + 14);
      const chimney = { x: img.x + (51 / 72 - 0.5) * img.displayWidth, y: img.y - (0.9 - 10 / 70) * img.displayHeight };
      this.huts.push({ img, chimney });
      const home = tileToWorld(hx + 2.3, hy + 1.1);
      const b = this.add.image(home.x, home.y, bRef.key).setOrigin(0.5, 0.95).setScale(artScale(bRef) * 1.4).setDepth(home.y);
      const hammer = this.add.image(home.x + 12, home.y - 22, hRef.key).setOrigin(0.5, 1).setScale(artScale(hRef) * 1.4).setVisible(false);
      this.workers.push({ img: b, hammer, home, job: null, walking: false, working: false, phase: Math.random() * 6 });
    }
  }

  /** Where a builder stands for a job: in front of the building (or the Hero Hall for hero upgrades). */
  private jobSpot(job: string): { x: number; y: number } | null {
    if (job.startsWith("hero:")) {
      const hh = [...this.views.values()].find((v) => v.b.type === "hero_hall");
      if (!hh) return null;
      const i = Number(job.slice(5));
      const { grid_x: x, grid_y: y, size: n } = hh.b;
      return tileToWorld(x + n + 0.45, y + n - 0.4 - i * 0.7);
    }
    const v = this.views.get(job);
    if (!v) return null;
    if (v.segments.length) return { x: v.sprite.x + 18, y: v.sprite.y + 6 };
    const { grid_x: x, grid_y: y, size: n } = v.b;
    return tileToWorld(x + n + 0.45, y + n - 0.25);
  }

  /** Send free builders to new jobs and finished ones home. */
  private syncBuilders() {
    const jobs: string[] = [];
    for (const v of this.views.values()) if (v.b.upgrade_ends_at) jobs.push(v.b.id);
    for (let i = 0; i < (this.village?.hero_upgrades ?? 0); i++) jobs.push(`hero:${i}`);
    for (const w of this.workers) {
      if (w.job && !jobs.includes(w.job)) {
        w.job = null;
        this.walkWorker(w, w.home);
      }
    }
    for (const job of jobs) {
      if (this.workers.some((w) => w.job === job)) continue;
      const w = this.workers.find((x) => !x.job);
      const spot = this.jobSpot(job);
      if (!w || !spot) continue;
      w.job = job;
      this.walkWorker(w, spot);
    }
  }

  private walkWorker(w: Worker, to: { x: number; y: number }) {
    this.tweens.killTweensOf(w.img);
    w.working = false;
    w.walking = true;
    w.hammer.setVisible(false);
    w.img.setFlipX(to.x < w.img.x);
    this.tweens.add({
      targets: w.img,
      x: to.x,
      y: to.y,
      duration: Math.max(200, (Phaser.Math.Distance.Between(w.img.x, w.img.y, to.x, to.y) / 55) * 1000),
      onComplete: () => {
        w.walking = false;
        w.img.setAngle(0);
        if (w.job) {
          w.working = true;
          w.img.setFlipX(true); // face the building
          w.hammer.setVisible(true);
        } else w.img.setFlipX(false);
      },
    });
  }

  /** A little speech bubble over whoever is speaking. */
  private showSpeech(id: string | null) {
    for (const s of this.speech) s.bubble.destroy();
    this.speech = [];
    if (!id) return;
    const who = [...(this.chiefWalker ? [this.chiefWalker] : []), ...this.heroWalkers].filter((w) => w.id === id);
    for (const w of who) {
      const bg = this.add.graphics();
      bg.fillStyle(0xffffff, 1).fillRoundedRect(-17, -15, 34, 26, 12);
      bg.fillTriangle(-4, 10, 4, 10, 0, 17);
      bg.lineStyle(2, 0x1f2937, 0.25).strokeRoundedRect(-17, -15, 34, 26, 12);
      const t = this.add.text(0, -2, "🔊", { fontSize: "16px" }).setOrigin(0.5);
      const bubble = this.add.container(0, 0, [bg, t]).setDepth(100020).setScale(0.3);
      this.tweens.add({ targets: bubble, scale: 1, duration: 220, ease: "Back.Out" });
      this.speech.push({ bubble, who: w });
    }
  }

  // ---------------------------------------------------------------- data
  private queueApply(d: VillageEvents["village"]) {
    this.applying = this.applying.then(() => this.apply(d)).catch((e) => console.error(e));
  }

  private async apply({ village, clockOffset, heroes, chief, theme }: VillageEvents["village"]) {
    this.clockOffset = clockOffset;
    this.village = village;
    this.theme = theme ?? DEFAULT_THEME;
    this.readOnly = Boolean(village.visit);
    const refs = village.buildings.map((b) =>
      b.type === "walls" ? Art.wall(b.level, theme ?? DEFAULT_THEME) : Art.building(b.type, b.level, b.size, theme ?? DEFAULT_THEME),
    );
    const troopIds = Object.keys(village.army?.troops ?? {});
    await ensureArt(this, [
      ...refs,
      ...heroes.map((h) => Art.character(h.artPath)),
      ...(chief ? [Art.character(chief.artPath)] : []),
      ...troopIds.map((id) => Art.troop(id, theme ?? DEFAULT_THEME)),
      Art.builderHut(theme ?? DEFAULT_THEME),
      Art.pennant((theme ?? DEFAULT_THEME).flag),
    ]);
    if (!this.alive) return;

    // a changed layout (admin moved slots) moves buildings: start the views again
    const layoutKey = village.layout ? String(seedOf(JSON.stringify(village.layout))) : "";
    if (this.plan && this.plan.key !== layoutKey) {
      for (const v of this.views.values()) this.destroyView(v);
      this.views.clear();
    }
    this.drawGround(village);

    const rings = village.wall_rings ?? [];
    const seen = new Set<string>();
    village.buildings.forEach((b, i) => {
      seen.add(b.id);
      const ref = refs[i];
      let v = this.views.get(b.id);
      if (b.type === "walls") {
        const ringKey = rings.map((r) => r.ring).join(",");
        if (v && v.ringKey !== ringKey) {
          this.destroyView(v);
          this.views.delete(b.id);
          v = undefined;
        }
        if (!rings.length) {
          seen.delete(b.id); // nothing to draw until a ring unlocks
          return;
        }
      }
      if (!v) this.views.set(b.id, this.makeView(b, ref, rings));
      else {
        const levelledUp = b.level > v.b.level;
        if (v.artKey !== ref.key || levelledUp) {
          const imgs = v.segments.length ? v.segments : [v.sprite];
          const sc = artScale(ref) * levelScale(b);
          for (const img of imgs) img.setTexture(ref.key).setScale(sc);
          if (!v.segments.length) v.sprite.setY(v.baseY - (1 - levelScale(b)) * b.size * 16);
          v.artKey = ref.key;
          this.refreshFlag(v);
          this.tweens.add({ targets: imgs, scaleY: { from: sc * 0.85, to: sc }, duration: 350, ease: "Back.Out" });
        }
        v.b = b;
        v.dueSent = false;
        if (levelledUp && !this.readOnly) this.celebrate(v);
      }
    });
    for (const [id, v] of this.views) {
      if (!seen.has(id)) {
        this.destroyView(v);
        this.views.delete(id);
      }
    }

    this.placeHuts(village);
    this.placeHeroes(heroes, chief);
    this.placeTroops(village);
    this.syncObstacles(Date.now() + this.clockOffset);
    this.syncBuilders();
    this.setSelected(this.selectedId);
  }

  private destroyView(v: View) {
    this.clearFx(v);
    const objs: Phaser.GameObjects.GameObject[] = [v.bar, v.timer, v.bubble, ...(v.flag ? [v.flag] : []), ...(v.segments.length ? v.segments : [v.sprite])];
    for (const o of objs) {
      this.tweens.killTweensOf(o);
      o.destroy();
    }
  }

  private makeSprite(b: Building, ref: ArtRef, x: number, y: number) {
    const s = levelScale(b);
    // scaled around the footprint's centre, drawn at the footprint's depth
    const img = this.add
      .image(x, y - (1 - s) * (b.type === "walls" ? 1 : b.size) * 16, ref.key)
      .setOrigin(0.5, 1)
      .setScale(artScale(ref) * s)
      .setDepth(y)
      .setInteractive({ pixelPerfect: true, alphaTolerance: 10, useHandCursor: true });
    img.on("pointerup", () => {
      if (!this.controls.moved) this.bridge.emit("tap", b.id);
    });
    return img;
  }

  private makeView(b: Building, ref: ArtRef, rings: WallRing[]): View {
    let sprite: Phaser.GameObjects.Image;
    const segments: Phaser.GameObjects.Image[] = [];
    if (b.type === "walls") {
      // one image per wall tile, on every unlocked ring; the front-most one is the anchor
      const tiles = new Map<string, [number, number]>();
      for (const r of rings) for (const t of wallTiles(r)) tiles.set(`${t[0]},${t[1]}`, t);
      for (const [x, y] of tiles.values()) {
        const q = footprintBottom(x, y, 1);
        segments.push(this.makeSprite(b, ref, q.x, q.y));
      }
      sprite = segments.reduce((a, c) => (c.y > a.y ? c : a));
    } else {
      const q = footprintBottom(b.grid_x, b.grid_y, b.size);
      sprite = this.makeSprite(b, ref, q.x, q.y);
    }
    const baseY = b.type === "walls" ? sprite.y : footprintBottom(b.grid_x, b.grid_y, b.size).y;
    const p = { x: sprite.x, y: sprite.y };

    const bar = this.add.graphics().setDepth(100000);
    const timer = this.add
      .text(0, 0, "", { fontFamily: displayFont(), fontSize: "16px", color: "#ffffff", stroke: "#1f2937", strokeThickness: 4 })
      .setOrigin(0.5, 1)
      .setDepth(100001);

    const bubbleText = this.add
      .text(0, 2, "", { fontFamily: displayFont(), fontSize: "13px", color: "#713f12" })
      .setOrigin(0.5, 0.5);
    const bubbleBg = this.add.graphics();
    bubbleBg.fillStyle(0xffffff, 1).fillRoundedRect(-34, -16, 68, 32, 16);
    bubbleBg.lineStyle(3, 0xeab308, 1).strokeRoundedRect(-34, -16, 68, 32, 16);
    bubbleBg.fillStyle(0xfacc15, 1).fillCircle(-20, 0, 9).lineStyle(2, 0xa16207, 1).strokeCircle(-20, 0, 9);
    bubbleText.setX(8);
    const bubble = this.add.container(p.x, p.y, [bubbleBg, bubbleText]).setDepth(100002).setVisible(false);
    bubble.setSize(68, 32).setInteractive({ useHandCursor: true });
    bubble.on("pointerup", () => {
      if (!this.controls.moved) this.bridge.emit("collect", b.id);
    });
    this.tweens.add({ targets: bubble, scale: { from: 1, to: 1.08 }, duration: 700, yoyo: true, repeat: -1, ease: "Sine.InOut" });

    const v: View = {
      b, artKey: ref.key, sprite, segments, ringKey: rings.map((r) => r.ring).join(","),
      bar, timer, bubble, bubbleText, dueSent: false, baseY, fx: null,
      flag: null, flagAt: null, chimney: null, phase: Math.random() * 6,
    };
    this.refreshFlag(v);
    return v;
  }

  /** The waving flag cloth and chimney spot follow the building's art (they change with level). */
  private refreshFlag(v: View) {
    const { b } = v;
    const at = b.type === "walls" || b.level < 1 ? { flag: null, chimney: null } : buildingAnchors(b.type, b.level, b.size);
    v.flagAt = at.flag;
    v.chimney = at.chimney;
    if (!at.flag) {
      v.flag?.destroy();
      v.flag = null;
      return;
    }
    const ref = Art.pennant(this.theme.flag);
    if (!v.flag) v.flag = this.add.image(0, 0, ref.key).setOrigin(0.04, 0.5);
    v.flag.setTexture(ref.key).setScale(artScale(ref) * levelScale(b));
  }

  /** Where on screen a fraction of a building's art sits. */
  private artPoint(v: View, f: { fx: number; fy: number }) {
    const s = v.sprite;
    return { x: s.x + (f.fx - 0.5) * s.displayWidth, y: s.y - (1 - f.fy) * s.displayHeight };
  }

  private placeHeroes(heroes: VillageHero[], chief: VillageChief | null) {
    const key =
      (chief ? `C:${chief.id}${chief.artPath}${chief.look ? lookKey(chief.look) : ""}${chief.label}|` : "") +
      heroes.map((h) => `${h.id}${h.artPath}${h.look ? lookKey(h.look) : ""}`).join("|");
    if (key === this.heroKey || !this.plan) return;
    // a hero whose picture isn't loaded yet: load it and place everyone again (never left out for good)
    const refs = [...heroes.map((h) => Art.character(h.artPath)), ...(chief ? [Art.character(chief.artPath)] : [])];
    const missing = refs.filter((r) => !this.textures.exists(r.key));
    if (missing.length) {
      this.heroKey = "";
      if (this.heroRetries++ < 5) {
        void ensureArt(this, missing).then(() => {
          if (this.alive && this.heroKey === "") this.placeHeroes(heroes, chief);
        });
      }
    } else {
      this.heroKey = key;
      this.heroRetries = 0;
    }
    for (const h of this.heroSprites) {
      this.tweens.killTweensOf(h);
      h.destroy();
    }
    this.heroSprites = [];
    this.tweens.killTweensOf(this.heroWalkers);
    this.heroWalkers = [];
    this.chiefWalker = null;
    this.showSpeech(null);

    const frontDepth = (frontOf: number) => (frontOf ? (frontOf * 32) / 2 + 1 : 0);
    const stand = (id: string, artPath: string, look: HeroLook | null, [tx, ty, frontOf]: Spot, height: number): Walker | null => {
      const ref = Art.character(artPath);
      if (!this.textures.exists(ref.key)) return null;
      const spot = tileToWorld(tx, ty);
      const ring = this.add.image(spot.x, spot.y, FX.ring).setDisplaySize(height * 0.62, height * 0.2).setAlpha(0.85);
      const img = this.add.image(spot.x, spot.y, ref.key).setOrigin(0.5, 0.93);
      img.setScale(height / img.height);
      img.setInteractive({ pixelPerfect: true, alphaTolerance: 20, useHandCursor: true });
      img.on("pointerup", () => {
        if (this.controls.moved) return;
        void playVoice(id);
        this.tweens.add({ targets: img, scaleY: { from: img.scaleY * 0.9, to: img.scaleY }, duration: 260, ease: "Back.Out" });
      });
      const badge = dressHero(this, img, look);
      this.heroSprites.push(ring, img, ...(badge ? [badge] : []));
      const w: Walker = {
        img, x: spot.x, y: spot.y, baseScale: img.scale, walking: false, phase: Math.random() * 6, id,
        follow: [{ o: ring, dx: 0, dy: 0, dd: -0.5 }], minDepth: frontDepth(frontOf), lift: 0,
      };
      if (badge) w.follow.push({ o: badge, dx: badge.x - img.x, dy: badge.y - img.y, dd: 1 });
      return w;
    };

    // the village chief: the owner's own character, by the Town Hall, with a name banner
    if (chief && this.plan.chief) {
      const c = stand(chief.id, chief.artPath, chief.look, this.plan.chief, CHIEF_H);
      if (c) {
        const label = this.add
          .text(0, 0, chief.label, { fontFamily: displayFont(), fontSize: "14px", color: "#ffffff" })
          .setOrigin(0.5, 0.5);
        const w = label.width + 18;
        const bg = this.add.graphics();
        bg.fillStyle(0x1f2937, 0.85).fillRoundedRect(-w / 2, -12, w, 24, 12);
        bg.lineStyle(2, 0xfacc15, 1).strokeRoundedRect(-w / 2, -12, w, 24, 12);
        const banner = this.add.container(c.img.x, c.img.y - CHIEF_H * 0.93 - 16, [bg, label]);
        this.heroSprites.push(banner);
        c.follow.push({ o: banner, dx: 0, dy: -CHIEF_H * 0.93 - 16, dd: 100003 });
        this.chiefWalker = c;
      }
    }

    // heroes the owner owns stroll round the Hero Hall
    const hall = this.plan.hall;
    const at = new Map<Walker, number>();
    heroes.slice(0, hall.length).forEach((h, i) => {
      const w = stand(h.id, h.artPath, h.look, hall[i], OTHER_HERO_H);
      if (!w) return;
      this.heroWalkers.push(w);
      at.set(w, i);
    });
    const stroll = (w: Walker) => {
      if (!w.img.active) return;
      const busy = new Set(at.values());
      const free = hall.map((_, j) => j).filter((j) => !busy.has(j));
      if (free.length) {
        const from = at.get(w)!;
        const j = free[Math.floor(Math.random() * free.length)];
        at.set(w, j);
        const [tx, ty, frontOf] = hall[j];
        const p = tileToWorld(tx, ty);
        w.minDepth = Math.max(frontDepth(hall[from][2]), frontDepth(frontOf));
        w.walking = true;
        w.img.setFlipX(p.x < w.x);
        this.tweens.add({
          targets: w, x: p.x, y: p.y,
          duration: Math.max(400, (Phaser.Math.Distance.Between(w.x, w.y, p.x, p.y) / 30) * 1000),
          onComplete: () => {
            w.walking = false;
            w.minDepth = frontDepth(frontOf);
          },
        });
      }
      this.time.delayedCall(Phaser.Math.Between(3500, 8000), () => stroll(w));
    };
    for (const w of this.heroWalkers) this.time.delayedCall(Phaser.Math.Between(1500, 5000), () => stroll(w));
  }

  /** Your trained troops sit and stand round a campfire on each army camp (one figure per troop, up to a cap). */
  private placeTroops(village: Village) {
    const troops = village.army?.troops ?? {};
    const camps = village.buildings.filter((b) => b.type === "army_camp" && b.level > 0);
    const key = JSON.stringify(troops) + camps.map((c) => `${c.id}${c.level}`).join(",") + this.theme.id;
    if (key === this.troopKey || !this.plan) return;
    this.troopKey = key;
    for (const t of this.troopSprites) {
      this.tweens.killTweensOf(t);
      t.destroy();
    }
    for (const f of this.fires) {
      f.flame.destroy();
      f.glow.destroy();
    }
    this.troopSprites = [];
    this.campers = [];
    this.fires = [];
    if (!camps.length) return;

    // a flickering fire on every camp
    const fireAt = camps.map((c) => {
      const v = this.views.get(c.id);
      const centre = tileToWorld(c.grid_x + c.size / 2, c.grid_y + c.size / 2);
      const depth = (v?.baseY ?? footprintBottom(c.grid_x, c.grid_y, c.size).y) + 1;
      const fire = { x: centre.x, y: centre.y + 14 * levelScale(c) - (1 - levelScale(c)) * c.size * 16, depth };
      const flame = this.add.image(fire.x, fire.y + 2, Art.flame().key).setOrigin(0.5, 0.95).setDepth(depth);
      const s = artScale(Art.flame()) * 1.5;
      flame.setScale(s);
      const glow = this.add
        .image(fire.x, fire.y - 4, FX.soft)
        .setScale(1.3, 0.8)
        .setTint(0xff9a3c)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setAlpha(0.5)
        .setDepth(depth - 0.01);
      this.fires.push({ flame, glow, s, phase: Math.random() * 6 });
      return fire;
    });

    // one figure per troop, mixed, spread over the camps
    const figures: string[] = [];
    const left = Object.fromEntries(Object.entries(troops).map(([id, n]) => [id, Math.min(n, TROOPS_PER_CAMP)]));
    while (figures.length < TROOPS_PER_CAMP * camps.length && Object.values(left).some((n) => n > 0)) {
      for (const id of Object.keys(left)) {
        if (left[id] > 0) {
          left[id]--;
          figures.push(id);
        }
      }
    }
    const perCamp = camps.map((_, ci) => figures.filter((_, i) => i % camps.length === ci));
    perCamp.forEach((ids, ci) => {
      const fire = fireAt[ci];
      const inner = Math.min(ids.length, 7);
      ids.forEach((id, k) => {
        const ref = Art.troop(id, this.theme);
        if (!this.textures.exists(ref.key)) return;
        const ringIdx = k < inner ? 0 : 1;
        const count = ringIdx === 0 ? inner : ids.length - inner;
        const kk = ringIdx === 0 ? k : k - inner;
        const ang = (kk / count) * Math.PI * 2 + ringIdx * 0.4 + 0.3;
        const r = ringIdx === 0 ? 0.75 : 1.2;
        const dx = Math.cos(ang) * r, dy = Math.sin(ang) * r;
        const x = fire.x + (dx - dy) * 32, y = fire.y + (dx + dy) * 16;
        const img = this.add.image(x, y, ref.key).setOrigin(0.5, 0.95);
        const s = ((id === "giant" ? 1.3 : 1) * TROOP_H) / img.height;
        img.setScale(s).setFlipX(x > fire.x).setDepth(fire.depth + (y - fire.y) * 0.01);
        this.troopSprites.push(img);
        this.campers.push({ img, bx: x, by: y, s, sit: k % 2 === 0, phase: Math.random() * 6, lift: 0, stretch: 0 });
      });
    });
  }

  /** Every few seconds a camper gets up and stretches. */
  private stretchSomeone() {
    const c = this.campers[Math.floor(Math.random() * this.campers.length)];
    if (!c || c.stretch) return;
    this.tweens.add({
      targets: c, lift: { from: 0, to: 5 }, stretch: { from: 0, to: 1 }, duration: 380, ease: "Quad.Out", yoyo: true, hold: 700,
      onComplete: () => {
        c.lift = 0;
        c.stretch = 0;
      },
    });
  }

  // ---------------------------------------------------------------- selection
  private setSelected(id: string | null) {
    for (const w of this.views.values()) for (const seg of w.segments) seg.clearTint();
    this.selectedId = id;
    this.selection.clear();
    this.levelBadge?.destroy();
    this.levelBadge = null;
    const v = id ? this.views.get(id) : null;
    if (!v) return;
    this.levelBadge = this.makeLevelBadge(v);
    if (v.segments.length) {
      for (const seg of v.segments) seg.setTint(0xffd84d); // the whole wall glows gold
      return;
    }
    const { grid_x: x, grid_y: y, size: n } = v.b;
    const pts = [tileToWorld(x, y), tileToWorld(x + n, y), tileToWorld(x + n, y + n), tileToWorld(x, y + n)];
    this.selection.setDepth(v.sprite.depth - 1);
    this.selection.fillStyle(0xffffff, 0.25).lineStyle(3, 0xffffff, 0.95);
    this.selection.beginPath();
    this.selection.moveTo(pts[0].x, pts[0].y);
    pts.slice(1).forEach((q) => this.selection.lineTo(q.x, q.y));
    this.selection.closePath().fillPath().strokePath();
    this.tweens.add({ targets: v.sprite, scale: { from: v.sprite.scale * 1.04, to: v.sprite.scale }, duration: 220, ease: "Quad.Out" });
  }

  /** A small "Lv 3" badge over the tapped building. */
  private makeLevelBadge(v: View) {
    const label = this.add
      .text(0, 0, v.b.level < 1 ? "New" : `Lv ${v.b.level}`, { fontFamily: displayFont(), fontSize: "15px", color: "#ffffff" })
      .setOrigin(0.5);
    const w = label.width + 16;
    const bg = this.add.graphics();
    bg.fillStyle(0x0ea5e9, 1).fillRoundedRect(-w / 2, -12, w, 24, 12);
    bg.lineStyle(2, 0xffffff, 1).strokeRoundedRect(-w / 2, -12, w, 24, 12);
    const top = v.sprite.y - this.visibleHeight(v.sprite);
    const c = this.add.container(v.sprite.x, top - (v.b.upgrade_ends_at ? 46 : 16), [bg, label]).setDepth(100004);
    this.tweens.add({ targets: c, scale: { from: 0.4, to: 1 }, duration: 260, ease: "Back.Out" });
    return c;
  }

  // ---------------------------------------------------------------- upgrade effects
  /** Scaffolding round the building and dust (the builder walks over from a hut). */
  private makeFx(v: View): UpgradeFx | null {
    if (v.segments.length) return null; // walls: just the timer
    const { grid_x: x, grid_y: y, size: n } = v.b;
    const i = 0.12; // inset
    const L = tileToWorld(x + i, y + n - i), Bt = tileToWorld(x + n - i, y + n - i), R = tileToWorld(x + n - i, y + i);
    const H = Math.max(40, this.visibleHeight(v.sprite) * 0.7);
    const g = this.add.graphics().setDepth(v.baseY + 1);
    g.lineStyle(3, 0x92400e, 0.95);
    for (const c of [L, Bt, R]) g.lineBetween(c.x, c.y, c.x, c.y - H);
    g.lineStyle(4, 0xb45309, 0.95);
    for (const f of [0.35, 0.7, 1]) {
      g.lineBetween(L.x, L.y - H * f, Bt.x, Bt.y - H * f);
      g.lineBetween(Bt.x, Bt.y - H * f, R.x, R.y - H * f);
    }
    g.lineStyle(2, 0x78350f, 0.8);
    g.lineBetween(L.x, L.y, Bt.x, Bt.y - H * 0.35);
    g.lineBetween(Bt.x, Bt.y, R.x, R.y - H * 0.35);

    const base = footprintBottom(x, y, n);
    const dust = this.add
      .particles(base.x, base.y - n * 8, Art.dust().key, {
        x: { min: -n * 22, max: n * 22 },
        y: { min: -6, max: 6 },
        speedY: { min: -28, max: -10 },
        speedX: { min: -14, max: 14 },
        lifespan: 900,
        scale: { start: 0.5, end: 1.1 },
        alpha: { start: 0.55, end: 0 },
        frequency: 220,
        quantity: 1,
      })
      .setDepth(v.baseY + 4);
    return { scaffold: g, dust };
  }

  private clearFx(v: View) {
    if (!v.fx) return;
    for (const o of [v.fx.scaffold, v.fx.dust]) {
      this.tweens.killTweensOf(o);
      o.destroy();
    }
    v.fx = null;
  }

  /** Sparkle burst + a "Level up!" pop. */
  private celebrate(v: View) {
    const top = v.sprite.y - this.visibleHeight(v.sprite);
    const cy = (top + v.sprite.y) / 2;
    const burst = this.add
      .particles(v.sprite.x, cy, Art.sparkle().key, {
        speed: { min: 60, max: 180 },
        lifespan: 900,
        scale: { start: 0.9, end: 0 },
        rotate: { min: 0, max: 360 },
        gravityY: 120,
        emitting: false,
      })
      .setDepth(100005);
    burst.explode(28);
    const text = this.add
      .text(v.sprite.x, top - 10, "Level up!", {
        fontFamily: displayFont(), fontSize: "26px", color: "#fde047", stroke: "#7c2d12", strokeThickness: 6,
      })
      .setOrigin(0.5)
      .setDepth(100006)
      .setScale(0.3);
    this.tweens.add({ targets: text, scale: 1, duration: 320, ease: "Back.Out" });
    this.tweens.add({ targets: text, y: top - 60, alpha: 0, delay: 900, duration: 700, onComplete: () => text.destroy() });
    this.time.delayedCall(1400, () => burst.destroy());
  }

  /** Height of the drawn (non-transparent) part of a sprite, so timers sit right above it. */
  private tops = new Map<string, number>();
  private visibleHeight(img: Phaser.GameObjects.Image) {
    const key = img.texture.key;
    let frac = this.tops.get(key);
    if (frac === undefined) {
      frac = 1;
      const src = img.texture.getSourceImage();
      if (src instanceof HTMLCanvasElement) {
        const ctx = src.getContext("2d");
        if (ctx) {
          const { data } = ctx.getImageData(0, 0, src.width, src.height);
          let row = 0;
          search: for (; row < src.height; row++) {
            for (let x = 0; x < src.width; x++) if (data[(row * src.width + x) * 4 + 3] > 10) break search;
          }
          frac = 1 - row / src.height;
        }
      }
      this.tops.set(key, frac);
    }
    return img.displayHeight * frac;
  }

  // ---------------------------------------------------------------- per frame
  /** Swaying trees, waddling walkers, bobbing heroes, campfires, builders, clouds. */
  private animateLife(t: number, delta: number) {
    for (const s of this.swayers) s.img.setAngle(s.amp * Math.sin(t * 1.3 + s.phase));
    const stepWalker = (w: Walker, bob: number) => {
      const { img } = w;
      if (!img.active) return;
      const wob = w.walking ? Math.sin(t * 11 + w.phase) : 0;
      img.setAngle(w.walking ? 5 * wob : 0);
      const sq = w.walking ? 1 + 0.05 * Math.abs(wob) : 1 + 0.02 * Math.sin(t * 2.2 + w.phase);
      img.setScale(w.baseScale * (2 - sq), w.baseScale * sq);
      const yb = w.walking ? -Math.abs(wob) * 3 : -bob * (0.5 + 0.5 * Math.sin(t * 2 + w.phase));
      img.setPosition(w.x, w.y + yb);
      img.setDepth(Math.max(w.y, w.minDepth));
      for (const f of w.follow) {
        f.o.setPosition(w.x + f.dx, w.y + f.dy + (f.dd > 0 && f.dd < 100000 ? yb : 0));
        f.o.setDepth(f.dd >= 100000 ? f.dd : img.depth + f.dd);
      }
    };
    for (const w of this.villagers) stepWalker(w, 0);
    for (const w of this.heroWalkers) stepWalker(w, 3);
    if (this.chiefWalker) stepWalker(this.chiefWalker, 3);
    for (const s of this.speech) {
      const im = s.who.img;
      s.bubble.setPosition(im.x + im.displayWidth * 0.3, im.y - im.displayHeight * 0.95 - 6);
    }

    for (const f of this.fires) {
      const k = 1 + 0.14 * Math.sin(t * 13 + f.phase) + 0.07 * Math.sin(t * 7.3 + f.phase * 2);
      f.flame.setScale(f.s * (1 + 0.05 * Math.sin(t * 9 + f.phase)), f.s * k);
      f.glow.setAlpha(0.38 + 0.14 * k);
    }
    for (const c of this.campers) {
      const sitSq = c.sit && !c.stretch ? 0.86 : 1;
      const breathe = 1 + 0.03 * Math.sin(t * 2.4 + c.phase);
      c.img.setScale(c.s * (1 - 0.06 * c.stretch), c.s * sitSq * breathe * (1 + 0.14 * c.stretch));
      c.img.setY(c.by - c.lift - (c.sit ? 0 : Math.abs(Math.sin(t * 1.8 + c.phase)) * 1.5));
    }

    for (const w of this.workers) {
      const { img, hammer } = w;
      img.setDepth(img.y + 1);
      if (w.walking) img.setAngle(6 * Math.sin(t * 12 + w.phase));
      else img.setAngle(0);
      const dir = img.flipX ? -1 : 1;
      hammer.setFlipX(img.flipX).setPosition(img.x + 12 * dir, img.y - 22).setDepth(img.depth + 0.5);
      if (w.working) hammer.setAngle(dir * (-10 + 45 * Math.sin(t * 13 + w.phase)));
    }

    for (const c of this.clouds) {
      c.x += delta * 0.012;
      c.y += delta * 0.004;
      if (c.x > 1500) {
        c.x = -1500;
        c.y = -300 + Math.random() * 900;
      }
    }
  }

  update(time: number, delta: number) {
    const now = Date.now() + this.clockOffset;
    const t = time / 1000;
    this.animateLife(t, delta);
    this.slowTick -= delta;
    if (this.slowTick <= 0) {
      this.slowTick = 500;
      this.syncObstacles(now);
      this.syncBuilders();
      if (this.campers.length && Math.random() < 0.3) this.stretchSomeone();
    }
    this.smokeTick -= delta;
    const puff = this.smokeTick <= 0;
    if (puff) {
      this.smokeTick = 420;
      for (const h of this.huts) this.smoke.emitParticleAt(h.chimney.x + Math.random() * 3, h.chimney.y, 1);
    }
    for (const v of this.views.values()) {
      const { b, sprite, bar, timer, bubble, bubbleText } = v;
      const top = sprite.y - this.visibleHeight(sprite);
      // only redraw the timer bar while something is being built (no work for idle buildings)
      if (v.barDrawn) {
        bar.clear();
        v.barDrawn = false;
      }

      if (b.upgrade_ends_at && b.upgrade_started_at) {
        v.barDrawn = true;
        if (!v.fx) v.fx = this.makeFx(v);
        const start = Date.parse(b.upgrade_started_at);
        const end = Date.parse(b.upgrade_ends_at);
        const t = Phaser.Math.Clamp((now - start) / Math.max(1, end - start), 0, 1);
        const w = 90;
        const by = top - 12;
        bar.fillStyle(0x1f2937, 0.85).fillRoundedRect(sprite.x - w / 2 - 3, by - 3, w + 6, 16, 8);
        bar.fillStyle(0x22c55e, 1).fillRoundedRect(sprite.x - w / 2, by, Math.max(10, w * t), 10, 5);
        timer.setVisible(true).setPosition(sprite.x, by - 6).setText(`🔨 ${fmtDuration((end - now) / 1000)}`);
        if (now >= end && !v.dueSent) {
          v.dueSent = true;
          this.bridge.emit("due", b.id);
        }
      } else {
        timer.setVisible(false);
        if (v.fx) this.clearFx(v);
      }

      // waving flag, chimney smoke
      if (v.flag && v.flagAt) {
        const p = this.artPoint(v, v.flagAt);
        const base = artScale(Art.pennant(this.theme.flag)) * levelScale(b);
        v.flag
          .setPosition(p.x, p.y)
          .setDepth(sprite.depth + 0.5)
          .setScale(base * (0.9 + 0.1 * Math.sin(t * 6 + v.phase)), base * (1 + 0.07 * Math.sin(t * 6 + v.phase + 1.2)))
          .setAngle(4 * Math.sin(t * 3.1 + v.phase));
      }
      if (puff && v.chimney) {
        const p = this.artPoint(v, v.chimney);
        this.smoke.emitParticleAt(p.x + Math.random() * 3, p.y, 1);
      }

      const avail = this.readOnly ? 0 : mineAvailable(b, now);
      const show = !this.readOnly && avail >= Math.max(10, (b.current?.mine_cap ?? 0) * 0.05);
      bubble.setVisible(show);
      if (show) {
        bubble.setPosition(sprite.x, top - 22);
        bubbleText.setText(avail >= (b.current?.mine_cap ?? Infinity) ? "FULL" : fmtGold(avail));
        // gold is ready: glints, and now and then a coin pops out
        if (Math.random() < delta / 450) {
          this.glints.emitParticleAt(sprite.x + Phaser.Math.Between(-30, 30), sprite.y - Phaser.Math.Between(10, this.visibleHeight(sprite) * 0.8), 1);
        }
        if (Math.random() < delta / 2600) this.coinPop(sprite.x, top + 10, 1);
      }
    }
  }
}
