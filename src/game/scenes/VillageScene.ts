import * as Phaser from "phaser";
import type { Building, Village, WallRing } from "@/lib/game/types";
import { wallTiles } from "@/lib/game/buildings";
import { fmtDuration, fmtGold } from "@/lib/game/format";
import { mineAvailable } from "@/lib/game/mine";
import { Art, type ArtRef } from "../art/manifest";
import { artScale, ensureArt } from "../textures";
import { CameraControls } from "../cameraControls";
import { displayFont } from "../fonts";
import type { Bridge } from "../bridge";
import { VILLAGE_GRID, footprintBottom, tileToWorld } from "../iso";
import { mulberry32 } from "../rng";
import { dressHero } from "../heroLook";
import { BORDER, planVillage, seedOf, type Spot, type VillagePlan } from "../villagePlan";
import { lookKey, type HeroLook } from "@/lib/game/progression";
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
};

/** A hero standing in the village: one the village's owner owns (starter + unlocked). */
export interface VillageHero {
  artPath: string;
  /** Skin (null = default look). */
  look: HeroLook | null;
}

/** The village owner's character, standing by the Town Hall with a name banner. */
export interface VillageChief {
  artPath: string;
  look: HeroLook | null;
  label: string;
}

interface View {
  b: Building;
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
  /** Scaffolding, builder and dust while an upgrade runs. */
  fx: UpgradeFx | null;
}

interface UpgradeFx {
  scaffold: Phaser.GameObjects.Graphics;
  builder: Phaser.GameObjects.Image;
  hammer: Phaser.GameObjects.Image;
  dust: Phaser.GameObjects.Particles.ParticleEmitter;
}

/** Higher levels are drawn a little bigger (Lv1 84% → Lv9+ 100% of the footprint). */
const levelScale = (b: Building) => (b.type === "walls" || b.level < 1 ? 1 : 0.84 + 0.02 * Math.min(8, b.level));

const CHIEF_H = 104;             // on-screen height of the village chief (world px)
const OTHER_HERO_H = 84;         // owned heroes waiting at the Hero Hall
const TROOP_H = 40;              // trained troops wandering round the army camps
const TROOPS_PER_CAMP = 14;      // figures drawn per camp at most
/** Walking speed in world px/s (visual only). */
const WALK_PX: Record<string, number> = { giant: 15, bomber: 38 };

export default class VillageScene extends Phaser.Scene {
  private bridge!: Bridge<VillageEvents>;
  private controls!: CameraControls;
  private views = new Map<string, View>();
  private selection!: Phaser.GameObjects.Graphics;
  private levelBadge: Phaser.GameObjects.Container | null = null;
  private selectedId: string | null = null;
  private heroSprites: Phaser.GameObjects.GameObject[] = [];
  private heroKey = "";
  private plan: VillagePlan | null = null;
  private ground: Phaser.GameObjects.GameObject[] = [];
  private troopSprites: Phaser.GameObjects.Image[] = [];
  private troopKey = "";
  private readOnly = false;
  private theme: VillageTheme = DEFAULT_THEME;
  private clockOffset = 0;
  private alive = true;
  private applying: Promise<void> = Promise.resolve();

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

    await ensureArt(this, [
      Art.grass(0), Art.grass(1), Art.grass(2), Art.path(), Art.water(0), Art.water(1), Art.shore(),
      Art.tree(0), Art.tree(1), Art.tree(2), Art.rock(), Art.bush(),
      ...[0, 1, 2, 3, 4].map((v) => Art.flowers(v)),
      Art.builder(), Art.hammer(), Art.dust(), Art.sparkle(),
    ]);
    if (!this.alive) return;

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
  /** Paths, a pond, flowers, rocks and trees (the same for every village; redrawn only if the layout changes). */
  private drawGround(village: Village) {
    if (!village.layout) return;
    const key = String(seedOf(JSON.stringify(village.layout)));
    if (this.plan?.key === key) return;
    for (const o of this.ground) o.destroy();
    this.ground = [];
    const plan = (this.plan = planVillage(village.layout));
    const rand = mulberry32(7);
    const add = (o: Phaser.GameObjects.GameObject) => (this.ground.push(o), o);

    for (let y = -BORDER; y < VILLAGE_GRID + BORDER; y++) {
      for (let x = -BORDER; x < VILLAGE_GRID + BORDER; x++) {
        const inside = x >= 0 && y >= 0 && x < VILLAGE_GRID && y < VILLAGE_GRID;
        const id = `${x},${y}`;
        const ref = plan.water.has(id)
          ? Art.water(x + y)
          : plan.paths.has(id)
            ? Art.path()
            : plan.shore.has(id)
              ? Art.shore()
              : Art.grass(Math.floor(rand() * 3));
        const p = tileToWorld(x + 1, y + 1);
        const img = add(this.add.image(p.x, p.y, ref.key).setOrigin(0.5, 1).setScale(artScale(ref)).setDepth(-10000)) as Phaser.GameObjects.Image;
        if (!inside && !plan.water.has(id)) img.setTint(0xe4f0d8);
      }
    }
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
      add(this.add.image(p.x, p.y, ref.key).setOrigin(0.5, 0.92).setScale(artScale(ref)).setDepth(p.y));
    }
    this.heroKey = ""; // spots may have moved
    this.troopKey = "";
  }

  // ---------------------------------------------------------------- data
  private queueApply(d: VillageEvents["village"]) {
    this.applying = this.applying.then(() => this.apply(d)).catch((e) => console.error(e));
  }

  private async apply({ village, clockOffset, heroes, chief, theme }: VillageEvents["village"]) {
    this.clockOffset = clockOffset;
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

    this.placeHeroes(heroes, chief);
    this.placeTroops(village);
    this.setSelected(this.selectedId);
  }

  private destroyView(v: View) {
    this.clearFx(v);
    const objs: Phaser.GameObjects.GameObject[] = [v.bar, v.timer, v.bubble, ...(v.segments.length ? v.segments : [v.sprite])];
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

    return {
      b, artKey: ref.key, sprite, segments, ringKey: rings.map((r) => r.ring).join(","),
      bar, timer, bubble, bubbleText, dueSent: false, baseY, fx: null,
    };
  }

  private placeHeroes(heroes: VillageHero[], chief: VillageChief | null) {
    const key =
      (chief ? `C:${chief.artPath}${chief.look ? lookKey(chief.look) : ""}${chief.label}|` : "") +
      heroes.map((h) => `${h.artPath}${h.look ? lookKey(h.look) : ""}`).join("|");
    if (key === this.heroKey || !this.plan) return;
    this.heroKey = key;
    for (const h of this.heroSprites) {
      this.tweens.killTweensOf(h);
      h.destroy();
    }
    this.heroSprites = [];

    const stand = (artPath: string, look: HeroLook | null, [tx, ty, frontOf]: Spot, height: number, i: number) => {
      const ref = Art.character(artPath);
      if (!this.textures.exists(ref.key)) return null;
      const spot = tileToWorld(tx, ty);
      const depth = Math.max(spot.y, frontOf ? (frontOf * 32) / 2 + 1 : 0);
      const img = this.add.image(spot.x, spot.y, ref.key).setOrigin(0.5, 0.93).setDepth(depth);
      img.setScale(height / img.height);
      const badge = dressHero(this, img, look);
      const bob: Phaser.GameObjects.GameObject[] = badge ? [img, badge] : [img];
      this.heroSprites.push(...bob);
      return { img, bob, i };
    };
    const bobs: { bob: Phaser.GameObjects.GameObject[]; i: number }[] = [];

    // the village chief: the owner's own character, by the Town Hall, with a name banner
    if (chief && this.plan.chief) {
      const c = stand(chief.artPath, chief.look, this.plan.chief, CHIEF_H, 0);
      if (c) {
        const label = this.add
          .text(0, 0, chief.label, { fontFamily: displayFont(), fontSize: "14px", color: "#ffffff" })
          .setOrigin(0.5, 0.5);
        const w = label.width + 18;
        const bg = this.add.graphics();
        bg.fillStyle(0x1f2937, 0.85).fillRoundedRect(-w / 2, -12, w, 24, 12);
        bg.lineStyle(2, 0xfacc15, 1).strokeRoundedRect(-w / 2, -12, w, 24, 12);
        const banner = this.add
          .container(c.img.x, c.img.y - CHIEF_H * 0.93 - 16, [bg, label])
          .setDepth(100003);
        this.heroSprites.push(banner);
        c.bob.push(banner);
        bobs.push(c);
      }
    }

    // heroes the owner owns wait at the Hero Hall
    heroes.slice(0, this.plan.hall.length).forEach((h, i) => {
      const c = stand(h.artPath, h.look, this.plan!.hall[i], OTHER_HERO_H, i + 1);
      if (c) bobs.push(c);
    });

    for (const { bob, i } of bobs) {
      this.tweens.add({ targets: bob, y: "-=3", duration: 850 + i * 70, delay: i * 120, yoyo: true, repeat: -1, ease: "Sine.InOut" });
    }
  }

  /** Your trained troops walk around and idle on the army camps (one figure per troop, up to a cap). */
  private placeTroops(village: Village) {
    const troops = village.army?.troops ?? {};
    const camps = village.buildings.filter((b) => b.type === "army_camp" && b.level > 0);
    const key = JSON.stringify(troops) + camps.map((c) => c.id).join(",") + this.theme.id;
    if (key === this.troopKey || !this.plan) return;
    this.troopKey = key;
    for (const t of this.troopSprites) {
      this.tweens.killTweensOf(t);
      t.destroy();
    }
    this.troopSprites = [];
    if (!camps.length) return;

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
    figures.forEach((id, i) => {
      const ref = Art.troop(id, this.theme);
      if (!this.textures.exists(ref.key)) return;
      const c = camps[i % camps.length];
      // the camp's floor, kept a little in from the edges
      const area = { x0: c.grid_x + 0.35, y0: c.grid_y + 0.35, x1: c.grid_x + c.size - 0.35, y1: c.grid_y + c.size - 0.35 };
      const start = tileToWorld(Phaser.Math.FloatBetween(area.x0, area.x1), Phaser.Math.FloatBetween(area.y0, area.y1));
      const img = this.add.image(start.x, start.y, ref.key).setOrigin(0.5, 0.95).setDepth(start.y);
      img.setScale(((id === "giant" ? 1.3 : 1) * TROOP_H) / img.height);
      this.troopSprites.push(img);
      this.wander(img, area, WALK_PX[id] ?? 26);
    });
  }

  /** Walk to a random spot on the camp, idle a moment, repeat (with a little waddle). */
  private wander(img: Phaser.GameObjects.Image, area: { x0: number; y0: number; x1: number; y1: number }, speed: number) {
    this.tweens.add({ targets: img, angle: { from: -4, to: 4 }, duration: 260 + Math.random() * 120, yoyo: true, repeat: -1, ease: "Sine.InOut" });
    const go = () => {
      if (!img.active) return;
      const p = tileToWorld(Phaser.Math.FloatBetween(area.x0, area.x1), Phaser.Math.FloatBetween(area.y0, area.y1));
      const dist = Phaser.Math.Distance.Between(img.x, img.y, p.x, p.y);
      img.setFlipX(p.x < img.x);
      this.tweens.add({
        targets: img,
        x: p.x,
        y: p.y,
        duration: Math.max(300, (dist / speed) * 1000),
        onUpdate: () => img.setDepth(img.y),
        onComplete: () => {
          if (img.active) this.time.delayedCall(Phaser.Math.Between(500, 2800), go);
        },
      });
    };
    this.time.delayedCall(Phaser.Math.Between(0, 1800), go);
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
  /** Scaffolding round the building, a builder hammering in front, and dust. */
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

    const spot = tileToWorld(x + n + 0.45, y + n - 0.25);
    const bRef = Art.builder(), hRef = Art.hammer();
    const builder = this.add.image(spot.x, spot.y, bRef.key).setOrigin(0.5, 0.95).setScale(artScale(bRef) * 1.4).setDepth(v.baseY + 2);
    const hammer = this.add
      .image(spot.x + 12, spot.y - 22, hRef.key)
      .setOrigin(0.5, 1)
      .setScale(artScale(hRef) * 1.4)
      .setDepth(v.baseY + 3);
    this.tweens.add({ targets: hammer, angle: { from: -55, to: 35 }, duration: 240, yoyo: true, repeat: -1, ease: "Quad.In" });
    this.tweens.add({ targets: builder, y: "-=2", duration: 240, yoyo: true, repeat: -1 });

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
    return { scaffold: g, builder, hammer, dust };
  }

  private clearFx(v: View) {
    if (!v.fx) return;
    for (const o of [v.fx.scaffold, v.fx.builder, v.fx.hammer, v.fx.dust]) {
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
  update() {
    const now = Date.now() + this.clockOffset;
    for (const v of this.views.values()) {
      const { b, sprite, bar, timer, bubble, bubbleText } = v;
      const top = sprite.y - this.visibleHeight(sprite);
      bar.clear();

      if (b.upgrade_ends_at && b.upgrade_started_at) {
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

      const avail = this.readOnly ? 0 : mineAvailable(b, now);
      const show = !this.readOnly && avail >= Math.max(10, (b.current?.mine_cap ?? 0) * 0.05);
      bubble.setVisible(show);
      if (show) {
        bubble.setPosition(sprite.x, top - 22);
        bubbleText.setText(avail >= (b.current?.mine_cap ?? Infinity) ? "FULL" : fmtGold(avail));
      }
    }
  }
}
