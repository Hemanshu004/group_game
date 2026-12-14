import * as Phaser from "phaser";
import {
  Battle, DEPLOY_BAND, SUB, TPS, abilityCooldownTicks, abilityFirstTicks,
  type BattleEvent, type BattleInput, type BattleResult, type BattleSetup, type Bld, type Unit,
} from "@shared/battle/index.ts";
import type { BuildingType, VillageLayout } from "@/lib/game/types";
import type { HeroLook } from "@/lib/game/progression";
import { DEFAULT_THEME, type VillageTheme } from "@/lib/game/themes";
import { Art, type ArtRef } from "../art/manifest";
import { buildingFlag } from "../art/buildings";
import { artProgress, artScale, ensureArt, sceneReady } from "../textures";
import { CameraControls } from "../cameraControls";
import { displayFont } from "../fonts";
import type { Bridge } from "../bridge";
import { VILLAGE_GRID, footprintBottom, footprintCenter, tileToWorld } from "../iso";
import { dressHero } from "../heroLook";
import { planVillage } from "../villagePlan";
import { addGround } from "../ground";
import { FX, ensureFxTextures } from "../fxTextures";
import { onSpeaking, playChime, playVoice, preloadVoices } from "@/lib/audio/voice";

export interface BattleHero {
  id: string;
  artPath: string;
  look: HeroLook | null;
}

export interface HudHero {
  deployed: boolean;
  alive: boolean;
  hp: number;
  maxHp: number;
  /** Ticks until the ability can be used again (0 = ready) and the length of this wait. */
  abilityWait: number;
  abilitySpan: number;
}

/** A hero guarding the village (Phase 3C). */
export interface HudDefender {
  id: string;
  alive: boolean;
  hp: number;
  maxHp: number;
}

export interface BattleHud {
  tick: number;
  pct: number;
  stars: number;
  left: Record<string, number>;
  heroes: Record<string, HudHero>;
  defenders: HudDefender[];
  ended: boolean;
}

export type Selection = { kind: "troop" | "hero"; id: string } | null;

export type BattleEvents = {
  /** React -> scene */
  load: {
    key: string;
    /** scout: look only · battle: you deploy · replay: plays recorded inputs */
    mode: "scout" | "battle" | "replay";
    /** Replay: the recorded inputs. */
    inputs?: BattleInput[];
    setup: BattleSetup;
    layout: VillageLayout | null;
    defTheme: VillageTheme;
    attTheme: VillageTheme;
    heroes: BattleHero[];
    /** The defender's heroes (drawn at the Hero Hall). */
    defHeroes?: BattleHero[];
  };
  select: Selection;
  ability: string;
  end: number;
  /** Replay playback speed (1, 2, 4). */
  speed: number;
  /** scene -> React */
  hud: BattleHud;
  /** Every input so far (sent to the server while the battle runs). */
  inputs: BattleInput[];
  deployFail: number;
  done: { result: BattleResult; inputs: BattleInput[] };
};

const TICK_MS = 1000 / TPS;
const UNIT_H: Record<string, number> = { brawler: 46, archer: 46, bomber: 43, giant: 72 };
const HERO_H = 92;
/** A hero says something every so often while alive (skipped if another voice is playing). */
const CHATTER_MS = 15000;
const levelScale = (level: number) => 0.84 + 0.02 * Math.min(8, level);

/** Engine sub-tiles → world pixels. */
const W = (x: number, y: number) => tileToWorld(x / SUB, y / SUB);

interface BldView {
  img: Phaser.GameObjects.Image;
  smoke: Phaser.GameObjects.Particles.ParticleEmitter | null;
  fire: Phaser.GameObjects.Particles.ParticleEmitter | null;
  top: number; // world y of the sprite's top (bars, numbers)
  down: boolean;
  hits: number;
  baseX: number;
  shakeUntil: number;
  flag: Phaser.GameObjects.Image | null;
  flagAt: { fx: number; fy: number } | null;
}

interface UnitView {
  img: Phaser.GameObjects.Image;
  badge: Phaser.GameObjects.Text | null;
  h: number;
  px: number;
  py: number;
  baseTint: number | null;
  flashUntil: number;
  ghostAt: number;
  /** base scale, attack lunge (0..1, tweened), knockback px, last footstep puff */
  s: number;
  lunge: { v: number };
  knock: number;
  stepAt: number;
  ring: Phaser.GameObjects.Image | null;
  /** heroes: character id + when it last spoke */
  heroId: string | null;
  voiceAt: number;
  side: "att" | "def";
}

export default class BattleScene extends Phaser.Scene {
  private bridge!: Bridge<BattleEvents>;
  private controls!: CameraControls;
  private alive = true;
  private applying: Promise<void> = Promise.resolve();

  private battle: Battle | null = null;
  private mode: "scout" | "battle" | "replay" = "scout";
  private key = "";
  private defTheme: VillageTheme = DEFAULT_THEME;
  private attTheme: VillageTheme = DEFAULT_THEME;
  private heroArt = new Map<string, BattleHero>();
  /** Someone has been dropped (defending heroes start talking). */
  private raidStarted = false;
  private selection: Selection = null;
  private inputs: BattleInput[] = [];
  private acc = 0;
  private doneSent = false;
  private hudAt = -1;
  private now = 0;

  private world: Phaser.GameObjects.GameObject[] = [];
  private blds = new Map<number, BldView>();
  private units = new Map<number, UnitView>();
  /** Heroes whose ability is ready (to chime once when it comes back). */
  private abilityReady = new Set<string>();
  private projs = new Map<number, Phaser.GameObjects.Image>();
  private prev = new Map<number, [number, number]>();
  private bars!: Phaser.GameObjects.Graphics;
  private fx!: Phaser.GameObjects.Graphics;
  private zoneGreen!: Phaser.GameObjects.Graphics;
  private zoneRed!: Phaser.GameObjects.Graphics;
  private numbers = 0;
  private holdTimer: Phaser.Time.TimerEvent | null = null;
  private holdPointer: Phaser.Input.Pointer | null = null;
  private steps!: Phaser.GameObjects.Particles.ParticleEmitter;
  private debris!: Phaser.GameObjects.Particles.ParticleEmitter;
  private speech: { bubble: Phaser.GameObjects.Container; uid: number } | null = null;
  /** slow motion on the final building: game speed (1 = normal) */
  private speed = 1;
  /** Replay speed (×1 / ×2 / ×4). */
  private playback = 1;
  private finalDown = false;
  private baseZoom = 1;

  constructor() {
    super("battle");
  }

  async create() {
    this.bridge = this.registry.get("bridge");
    this.events.once(Phaser.Scenes.Events.DESTROY, () => (this.alive = false));
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => (this.alive = false));

    this.controls = new CameraControls(this, 0.3, 1.8);
    this.fitCamera();
    this.scale.on("resize", () => this.fitCamera());

    this.bars = this.add.graphics().setDepth(200000);
    this.fx = this.add.graphics().setDepth(150000);
    this.zoneGreen = this.add.graphics().setDepth(-5000).setVisible(false);
    this.zoneRed = this.add.graphics().setDepth(-4999).setAlpha(0);
    this.tweens.add({ targets: this.zoneGreen, alpha: { from: 1, to: 0.55 }, duration: 900, yoyo: true, repeat: -1, ease: "Sine.InOut" });

    ensureFxTextures(this);
    await ensureArt(this, [
      Art.tree(0), Art.tree(1), Art.tree(2), Art.rock(), Art.bush(),
      ...[0, 1, 2, 3, 4].map((v) => Art.flowers(v)),
      Art.dust(), Art.sparkle(), Art.rubble(1), Art.rubble(3), Art.rubble(4), Art.tombstone(),
      Art.arrow(), Art.ball(), Art.bomb(), Art.orb(), Art.meteor(), Art.coin(), Art.flame(), Art.smoke(),
    ], artProgress(this));
    if (!this.alive) return;
    sceneReady(this);

    // shared emitters (one draw batch each): footstep dust, building debris
    this.steps = this.add.particles(0, 0, Art.dust().key, {
      lifespan: 420, speedY: { min: -14, max: -4 }, speedX: { min: -10, max: 10 }, scale: { start: 0.35, end: 0.7 },
      alpha: { start: 0.5, end: 0 }, emitting: false, maxAliveParticles: 70,
    }).setDepth(-3000);
    this.debris = this.add.particles(0, 0, FX.chunk, {
      lifespan: 700, speed: { min: 70, max: 170 }, angle: { min: 200, max: 340 }, gravityY: 520, rotate: { min: 0, max: 360 },
      scale: { min: 0.6, max: 1.2 }, alpha: { start: 1, end: 0.2 }, tint: [0xd6d3d1, 0xa8a29e, 0x92400e, 0x78716c],
      emitting: false, maxAliveParticles: 90,
    }).setDepth(158000);
    const offSpeak = onSpeaking((id) => this.showSpeech(id));
    this.events.once(Phaser.Scenes.Events.DESTROY, offSpeak);

    const unsubs = [
      this.bridge.on("load", (d) => this.queueLoad(d)),
      this.bridge.on("select", (s) => this.setSelection(s)),
      this.bridge.on("ability", (id) => this.queueInput({ t: 0, a: "ability", id })),
      this.bridge.on("end", () => this.queueInput({ t: 0, a: "end" })),
      this.bridge.on("speed", (n) => {
        this.playback = Math.max(1, Math.min(4, n));
      }),
    ];
    this.events.once(Phaser.Scenes.Events.DESTROY, () => unsubs.forEach((u) => u()));
    const last = this.bridge.latest("load");
    if (last) this.queueLoad(last);
    const sel = this.bridge.latest("select");
    if (sel !== undefined) this.setSelection(sel);

    this.input.on("pointerdown", (p: Phaser.Input.Pointer) => this.onDown(p));
    this.input.on("pointerup", () => this.stopHold());
  }

  private fitCamera() {
    const cam = this.cameras.main;
    const { width, height } = this.scale;
    const span = VILLAGE_GRID + 2 * DEPLOY_BAND;
    const zoom = Phaser.Math.Clamp(Math.min(width / (span * 64), (height - 120) / (span * 32 + 80)), 0.3, 1.2);
    cam.setZoom(zoom);
    this.baseZoom = zoom;
    const c = tileToWorld(VILLAGE_GRID / 2, VILLAGE_GRID / 2);
    cam.centerOn(c.x, c.y + 10);
  }

  // ------------------------------------------------------------------ setup
  private queueLoad(d: BattleEvents["load"]) {
    this.applying = this.applying.then(() => this.setupBattle(d)).catch((e) => console.error(e));
  }

  private async setupBattle(d: BattleEvents["load"]) {
    if (d.key === this.key && d.mode === this.mode) return;
    this.raidStarted = false;
    this.defTheme = d.defTheme ?? DEFAULT_THEME;
    this.attTheme = d.attTheme ?? DEFAULT_THEME;
    this.heroArt = new Map([
      ...d.heroes.map((h) => [`att:${h.id}`, h] as const),
      ...(d.defHeroes ?? []).map((h) => [`def:${h.id}`, h] as const),
    ]);
    if (d.mode !== "scout") void preloadVoices([...new Set([...d.heroes, ...(d.defHeroes ?? [])].map((h) => h.id))]); // the rest load when first used
    const s = d.setup;
    await ensureArt(this, [
      ...s.buildings.map((b) => Art.building(b.type as BuildingType, b.level, b.size, this.defTheme)),
      ...(s.walls.level > 0 ? [Art.wall(s.walls.level, this.defTheme)] : []),
      Art.pennant(this.defTheme.flag),
      ...s.troops.map((t) => Art.troop(t.id, this.attTheme)),
      ...[...d.heroes, ...(d.defHeroes ?? [])].map((h) => Art.character(h.look?.art ?? h.artPath)),
    ]);
    if (!this.alive) return;

    this.reset();
    this.key = d.key;
    this.mode = d.mode;
    this.battle = new Battle(s);
    for (const i of d.inputs ?? []) if (this.battle.input(i)) this.inputs.push(i);
    this.drawGround(d.layout);
    this.drawZone();
    for (const b of this.battle.blds) this.makeBld(b);
    for (const u of this.battle.units) this.makeUnit(u, true); // the defending heroes at the Hero Hall
    this.setSelection(this.selection); // the zone shows once the battle is ready
    this.emitHud(true);
  }

  private reset() {
    this.abilityReady.clear();
    for (const o of this.world) o.destroy();
    this.world = [];
    for (const v of this.blds.values()) {
      v.img.destroy();
      v.flag?.destroy();
      v.smoke?.destroy();
      v.fire?.destroy();
    }
    this.blds.clear();
    for (const v of this.units.values()) this.destroyUnit(v);
    this.units.clear();
    for (const p of this.projs.values()) p.destroy();
    this.projs.clear();
    this.prev.clear();
    this.inputs = [];
    this.acc = 0;
    this.doneSent = false;
    this.hudAt = -1;
    this.speed = 1;
    this.playback = 1;
    this.finalDown = false;
    this.tweens.timeScale = 1;
    this.time.timeScale = 1;
    this.showSpeech(null);
    this.stopHold();
  }

  private drawGround(layout: VillageLayout | null) {
    const plan = layout ? planVillage(layout) : null;
    const add = <T extends Phaser.GameObjects.GameObject>(o: T) => (this.world.push(o), o);
    if (!plan || !layout) return;
    add(addGround(this, plan, layout.slots));
    for (const [x, y, v] of plan.flowers) {
      const ref = Art.flowers(v);
      const p = tileToWorld(x + 1, y + 1);
      add(this.add.image(p.x, p.y, ref.key).setOrigin(0.5, 1).setScale(artScale(ref)).setDepth(-9000));
    }
    for (const [x, y] of plan.rocks) {
      const ref = Art.rock();
      const p = tileToWorld(x, y);
      add(this.add.image(p.x, p.y, ref.key).setOrigin(0.5, 0.85).setScale(artScale(ref)).setDepth(p.y));
    }
    for (const [x, y, kind, v] of plan.trees) {
      const ref: ArtRef = kind === "tree" ? Art.tree(v) : Art.bush();
      const p = tileToWorld(x, y);
      add(this.add.image(p.x, p.y, ref.key).setOrigin(0.5, 0.92).setScale(artScale(ref)).setDepth(p.y));
    }
  }

  /** Green = you may drop troops here; red = too close to the village (flashes on a bad tap). */
  private drawZone() {
    const bt = this.battle!;
    const g = this.zoneGreen.clear();
    const r = this.zoneRed.clear();
    const diamond = (gr: Phaser.GameObjects.Graphics, x: number, y: number) => {
      const a = tileToWorld(x, y), b = tileToWorld(x + 1, y), c = tileToWorld(x + 1, y + 1), d = tileToWorld(x, y + 1);
      gr.fillPoints([a, b, c, d].map((p) => new Phaser.Math.Vector2(p.x, p.y)), true);
    };
    g.fillStyle(0x22c55e, 0.42);
    r.fillStyle(0xef4444, 0.4);
    for (let k = 0; k < bt.grid.size; k++) {
      const [x, y] = bt.grid.xy(k);
      if (bt.deployable[k]) diamond(g, x, y);
      else diamond(r, x, y);
    }
  }

  private makeBld(b: Bld) {
    const ref = b.wall ? Art.wall(b.level, this.defTheme) : Art.building(b.type as BuildingType, b.level, b.size, this.defTheme);
    const q = footprintBottom(b.x, b.y, b.size);
    const s = b.wall ? 1 : levelScale(b.level);
    const img = this.add
      .image(q.x, q.y - (1 - s) * b.size * 16, ref.key)
      .setOrigin(0.5, 1)
      .setScale(artScale(ref) * s)
      .setDepth(q.y);
    const flagAt = b.wall ? null : buildingFlag(b.type as BuildingType, b.level, b.size);
    const pRef = Art.pennant(this.defTheme.flag);
    const flag = flagAt && this.textures.exists(pRef.key)
      ? this.add.image(img.x + (flagAt.fx - 0.5) * img.displayWidth, img.y - (1 - flagAt.fy) * img.displayHeight, pRef.key)
          .setOrigin(0.04, 0.5).setScale(artScale(pRef) * s).setDepth(q.y + 0.5)
      : null;
    this.blds.set(b.bid, {
      img, smoke: null, fire: null, top: img.y - img.displayHeight, down: false, hits: 0, baseX: img.x, shakeUntil: 0, flag, flagAt,
    });
  }

  // ------------------------------------------------------------------ input
  setSelection(s: Selection) {
    this.selection = s;
    this.zoneGreen.setVisible(this.mode === "battle" && Boolean(s) && !this.battle?.ended);
  }

  private queueInput(i: BattleInput) {
    const bt = this.battle;
    if (!bt || this.mode !== "battle" || bt.ended) return false;
    const inp = { ...i, t: bt.tick } as BattleInput;
    if (!bt.input(inp)) return false;
    this.inputs.push(inp);
    this.bridge.emit("inputs", [...this.inputs]);
    return true;
  }

  private pointerSub(p: Phaser.Input.Pointer): [number, number] {
    const w = this.cameras.main.getWorldPoint(p.x, p.y);
    // inverse of tileToWorld: x = (wx/32 + wy/16)/2, y = (wy/16 - wx/32)/2
    const tx = (w.x / 32 + w.y / 16) / 2;
    const ty = (w.y / 16 - w.x / 32) / 2;
    return [Math.round(tx * SUB), Math.round(ty * SUB)];
  }

  private onDown(p: Phaser.Input.Pointer) {
    const bt = this.battle;
    if (!bt || this.mode !== "battle" || bt.ended || !this.selection) return;
    if (this.input.manager.pointers.filter((q) => q.isDown).length > 1) return this.stopHold();
    if (!this.deployAt(p)) return;
    if (this.selection.kind === "troop") {
      this.holdPointer = p;
      this.holdTimer?.remove();
      this.holdTimer = this.time.addEvent({
        delay: 140,
        loop: true,
        callback: () => {
          if (!this.holdPointer?.isDown || this.controls.moved) return this.stopHold();
          if (!this.deployAt(this.holdPointer, true)) this.stopHold();
        },
      });
    }
  }

  private stopHold() {
    this.holdTimer?.remove();
    this.holdTimer = null;
    this.holdPointer = null;
  }

  /** Drop the selected troop / hero under the pointer. */
  private deployAt(p: Phaser.Input.Pointer, quiet = false) {
    const bt = this.battle!;
    const sel = this.selection!;
    const [x, y] = this.pointerSub(p);
    if (!bt.canDeployAt(x, y)) {
      if (!quiet) this.flashRed();
      return false;
    }
    if (sel.kind === "troop" ? bt.remaining(sel.id) <= 0 : !bt.heroAvailable(sel.id)) return false;
    // a little spread so a held finger makes a crowd, not a stack (deterministic: from the input count)
    const n = this.inputs.length;
    const jx = ((n * 37) % 41) - 20, jy = ((n * 53) % 41) - 20;
    const ok = bt.canDeployAt(x + jx, y + jy);
    return this.queueInput({ t: 0, a: "deploy", kind: sel.kind, id: sel.id, x: ok ? x + jx : x, y: ok ? y + jy : y });
  }

  private flashRed() {
    this.tweens.killTweensOf(this.zoneRed);
    this.zoneRed.setAlpha(0);
    this.tweens.add({ targets: this.zoneRed, alpha: { from: 0.9, to: 0 }, duration: 650, ease: "Quad.Out" });
    this.bridge.emit("deployFail", Date.now());
  }

  // ------------------------------------------------------------------ loop
  update(_t: number, realDelta: number) {
    const delta = realDelta * this.speed * (this.mode === "replay" ? this.playback : 1);
    this.now += delta;
    const bt = this.battle;
    if (!bt) return;
    if (this.mode !== "scout" && !bt.ended) {
      this.acc += Math.min(delta, 250);
      let steps = 0;
      while (this.acc >= TICK_MS && steps < 4 && !bt.ended) {
        this.acc -= TICK_MS;
        steps++;
        for (const u of bt.units) this.prev.set(u.uid, [u.x, u.y]);
        bt.step();
        this.handle(bt.events);
      }
      if (bt.ended) {
        this.acc = 0;
        this.finish();
      }
      if (bt.tick - this.hudAt >= 2 || bt.ended) this.emitHud();
    }
    this.chatter();
    this.render(bt.ended ? 1 : this.acc / TICK_MS);
  }

  /** The end: slow motion if the last building just fell, confetti on 3 stars. */
  private finish() {
    const bt = this.battle!;
    if (this.finalDown && this.speed === 1) {
      this.speed = 0.3;
      this.tweens.timeScale = 0.3;
      this.time.timeScale = 0.3;
      window.setTimeout(() => {
        if (!this.alive) return;
        this.speed = 1;
        this.tweens.timeScale = 1;
        this.time.timeScale = 1;
      }, 1000);
    }
    if (bt.stars === 3 && this.mode !== "scout") this.time.delayedCall(this.finalDown ? 300 : 0, () => this.confetti());
  }

  /** Heroes alive in battle speak every 15 s (never over another voice). */
  private chatter() {
    if (this.mode === "scout" || this.battle?.ended) return;
    for (const v of this.units.values()) {
      // every hero talks: raiders from their drop, defenders once the raid has started
      if (!v.heroId || (v.side === "def" && !this.raidStarted) || this.now - v.voiceAt < CHATTER_MS) continue;
      v.voiceAt = this.now;
      void playVoice(v.heroId, "battle");
    }
  }

  private showSpeech(id: string | null) {
    this.speech?.bubble.destroy();
    this.speech = null;
    if (!id) return;
    const entry = [...this.units.entries()].find(([, v]) => v.heroId === id);
    if (!entry) return;
    const bg = this.add.graphics();
    bg.fillStyle(0xffffff, 1).fillRoundedRect(-17, -15, 34, 26, 12);
    bg.fillTriangle(-4, 10, 4, 10, 0, 17);
    const t = this.add.text(0, -2, "🔊", { fontSize: "16px" }).setOrigin(0.5);
    const bubble = this.add.container(0, 0, [bg, t]).setDepth(215000).setScale(0.3);
    this.tweens.add({ targets: bubble, scale: 1, duration: 200, ease: "Back.Out" });
    this.speech = { bubble, uid: entry[0] };
  }

  private confetti() {
    const view = this.cameras.main.worldView;
    const em = this.add.particles(0, 0, FX.confetti, {
      x: { min: view.x, max: view.x + view.width }, y: view.y - 20,
      speedY: { min: 120, max: 260 }, speedX: { min: -60, max: 60 }, gravityY: 60, rotate: { min: 0, max: 360 },
      lifespan: 3200, scale: { min: 0.6, max: 1.1 / Math.max(0.5, this.cameras.main.zoom) },
      tint: [0xef4444, 0xf59e0b, 0x22c55e, 0x3b82f6, 0xa855f7, 0xec4899, 0xfde047],
      emitting: false,
    }).setDepth(300000);
    em.explode(140);
    this.time.delayedCall(900, () => em.explode(80));
    this.time.delayedCall(4500, () => em.destroy());
  }

  /** A quick zoom-in and back on abilities. */
  private zoomPulse(amount = 0.08) {
    const cam = this.cameras.main;
    const z = cam.zoom;
    this.tweens.add({ targets: cam, zoom: z * (1 + amount), duration: 140, yoyo: true, ease: "Quad.Out", onComplete: () => cam.setZoom(z) });
  }

  private emitHud(force = false) {
    const bt = this.battle!;
    this.hudAt = bt.tick;
    const left: Record<string, number> = {};
    for (const t of bt.setup.troops) left[t.id] = bt.remaining(t.id);
    const heroes: Record<string, HudHero> = {};
    for (const h of bt.setup.heroes) {
      const u = bt.heroUnit(h.id);
      const wait = u && u.alive ? bt.abilityWait(u) : 0;
      heroes[h.id] = {
        deployed: Boolean(u), alive: u ? u.alive : true, hp: u ? u.hp : h.hp, maxHp: u ? u.maxHp : h.hp,
        abilityWait: wait,
        abilitySpan: u && u.abilityUses > 0 ? abilityCooldownTicks(h) : abilityFirstTicks(h),
      };
      // the ability just came back: a short chime and a little shine over the hero
      const ready = Boolean(u && u.alive && wait === 0);
      if (ready && !this.abilityReady.has(h.id) && this.mode === "battle" && !bt.ended && u) {
        this.sparkles(u.x, u.y, 6);
        playChime();
      }
      if (ready) this.abilityReady.add(h.id);
      else this.abilityReady.delete(h.id);
    }
    const defenders = bt.defenderUnits().map((u) => ({ id: u.type, alive: u.alive, hp: u.hp, maxHp: u.maxHp }));
    this.bridge.emit("hud", { tick: bt.tick, pct: bt.pct, stars: bt.stars, left, heroes, defenders, ended: bt.ended });
    if (bt.ended && !this.doneSent && this.mode !== "scout" && !force) {
      this.doneSent = true;
      this.zoneGreen.setVisible(false);
      const out = { result: bt.result(), inputs: [...this.inputs] };
      // let the last collapse (and its slow motion) play before the result screen
      window.setTimeout(() => this.alive && this.bridge.emit("done", out), this.finalDown ? 1500 : 600);
    }
  }

  // ------------------------------------------------------------------ events
  private handle(events: BattleEvent[]) {
    const bt = this.battle!;
    for (const e of events) {
      switch (e.k) {
        case "deploy": {
          const u = bt.units[e.uid];
          if (!this.raidStarted) {
            // the guards answer a few seconds after the first drop, one after another
            this.raidStarted = true;
            let i = 0;
            for (const v of this.units.values()) if (v.side === "def" && v.heroId) v.voiceAt = this.now - CHATTER_MS + 4000 + 3500 * i++;
          }
          this.makeUnit(u);
          this.puff(u.x, u.y, 0xe7d3b0, u.kind === "hero" ? 14 : 7, u.kind === "hero" ? 1.5 : 1);
          if (u.kind === "hero") {
            const p = W(u.x, u.y);
            this.ring(p.x, p.y, 50, 0xfde68a, 450, 4);
            this.cameras.main.shake(120, 0.004);
            void playVoice(u.type, "drop");
          }
          break;
        }
        case "revive": {
          const u = bt.units[e.uid];
          this.makeUnit(u);
          this.sparkles(u.x, u.y, 8);
          break;
        }
        case "shot": {
          const p = bt.projectiles.find((q) => q.pid === e.pid);
          if (!p) break;
          const ref = p.kind === "arrow" ? Art.arrow() : p.kind === "ball" ? Art.ball() : p.kind === "bomb" ? Art.bomb() : Art.orb();
          const img = this.add.image(0, 0, ref.key).setScale(artScale(ref)).setDepth(160000);
          this.projs.set(p.pid, img);
          if (p.side === "def" && p.from >= 0) {
            const v = this.blds.get(p.from);
            if (v) this.tweens.add({ targets: v.img, scaleY: { from: v.img.scaleY * 0.94, to: v.img.scaleY }, duration: 160 });
          }
          break;
        }
        case "hitUnit": {
          const v = this.units.get(e.uid);
          const u = bt.units[e.uid];
          if (v) {
            v.flashUntil = this.now + 90;
            v.knock = Math.min(8, 3 + e.dmg / 40);
          }
          if (u.kind === "hero" && e.dmg >= 40) this.number(u.x, u.y, `-${e.dmg}`, "#fecaca", (v?.h ?? 40) + 6);
          break;
        }
        case "hitBld": {
          const b = bt.blds[e.bid];
          const v = this.blds.get(e.bid);
          if (!v) break;
          v.hits++;
          v.shakeUntil = this.now + 140;
          if (!b.wall || v.hits % 2 === 0) {
            const c = footprintCenter(b.x, b.y, b.size);
            this.debris.emitParticleAt(c.x + Phaser.Math.Between(-12, 12) * b.size, v.top + (v.img.y - v.top) * 0.45, e.dmg >= 150 ? 3 : 1);
          }
          if (e.dmg >= 150) this.number(b.cx, b.cy, String(e.dmg), "#fde68a", 0, v.top);
          if (b.gold && !b.wall && v.hits % 3 === 0) this.coins(b, 1);
          v.img.setTintFill(0xffffff);
          this.time.delayedCall(60, () => v.img.active && !v.down && this.tintBld(b, v));
          this.fireAndSmoke(b, v);
          break;
        }
        case "heal": {
          const u = bt.units[e.uid];
          if (u.kind === "hero" && e.amt >= 30) this.number(u.x, u.y, `+${e.amt}`, "#bbf7d0", (this.units.get(u.uid)?.h ?? 40) + 6);
          break;
        }
        case "unitDie": {
          const u = bt.units[e.uid];
          const v = this.units.get(e.uid);
          if (v) {
            this.destroyUnit(v);
            this.units.delete(e.uid);
          }
          if (u.kind === "hero") void playVoice(u.type, "defeat");
          if (!u.explodes) {
            this.puff(u.x, u.y, 0xd1d5db, 8);
            const p = W(u.x, u.y);
            const tomb = this.add.image(p.x, p.y, Art.tombstone().key).setOrigin(0.5, 0.9).setScale(0.5).setDepth(p.y - 1);
            this.tweens.add({ targets: tomb, scale: { from: 0.1, to: 0.5 }, duration: 220, ease: "Back.Out" });
            this.tweens.add({ targets: tomb, alpha: 0, delay: 2600, duration: 900, onComplete: () => tomb.destroy() });
          }
          break;
        }
        case "bldDown":
          this.collapse(bt.blds[e.bid]);
          if (!bt.blds[e.bid].wall) this.finalDown = bt.ended;
          break;
        case "boom":
          this.boom(e.x, e.y, e.r, e.big);
          break;
        case "ability":
          this.abilityFx(e);
          void playVoice(bt.units[e.uid].type, "ability");
          break;
        case "meteorWarn":
          this.meteorFx(e.x, e.y, e.r, e.at);
          break;
        default:
          break;
      }
    }
    // attackers that hit this tick swing / shoot
    for (const u of bt.units) {
      if (!u.alive || u.lastAttack !== bt.tick - 1) continue;
      const v = this.units.get(u.uid);
      if (!v) continue;
      this.tweens.add({ targets: v.img, angle: { from: -18 * u.face, to: 12 * u.face }, duration: 110, yoyo: true, ease: "Quad.Out" });
      this.tweens.add({ targets: v.lunge, v: { from: 0, to: 1 }, duration: 90, yoyo: true, ease: "Quad.Out" });
    }
  }

  private tintBld(b: Bld, v: BldView) {
    const bt = this.battle!;
    if (b.slowUntil > bt.tick) v.img.setTint(0x93c5fd);
    else if (b.burnUntil > bt.tick) v.img.setTint(0xfdba74);
    else v.img.clearTint();
  }

  private fireAndSmoke(b: Bld, v: BldView) {
    if (b.wall || v.down) return;
    const p = footprintCenter(b.x, b.y, b.size);
    const y = v.top + (v.img.y - v.top) * 0.35;
    if (!v.smoke && b.hp * 2 < b.maxHp) {
      v.smoke = this.add.particles(p.x, y, Art.smoke().key, {
        lifespan: 1400, speedY: { min: -40, max: -24 }, speedX: { min: -8, max: 8 }, scale: { start: 0.35, end: 1.1 },
        alpha: { start: 0.55, end: 0 }, frequency: 220, quantity: 1,
      }).setDepth(v.img.depth + 2);
    }
    if (!v.fire && b.hp * 4 < b.maxHp) {
      v.fire = this.add.particles(p.x, y + 10, Art.flame().key, {
        lifespan: 520, speedY: { min: -50, max: -26 }, speedX: { min: -14, max: 14 }, scale: { start: 0.7, end: 0.1 },
        alpha: { start: 1, end: 0 }, frequency: 70, quantity: 1, x: { min: -14, max: 14 },
      }).setDepth(v.img.depth + 3);
    }
  }

  private collapse(b: Bld) {
    const v = this.blds.get(b.bid);
    if (!v) return;
    v.down = true;
    v.flag?.destroy();
    v.flag = null;
    v.smoke?.stop();
    v.fire?.stop();
    this.time.delayedCall(1500, () => {
      v.smoke?.destroy();
      v.fire?.destroy();
      v.smoke = v.fire = null;
    });
    const ref = Art.rubble(b.wall ? 1 : b.size >= 4 ? 4 : 3);
    const q = footprintBottom(b.x, b.y, b.size);
    this.tweens.killTweensOf(v.img);
    // sink, then rubble
    this.tweens.add({
      targets: v.img, scaleY: v.img.scaleY * 0.2, alpha: 0.4, duration: b.wall ? 120 : 260, ease: "Quad.In",
      onComplete: () => {
        v.img.clearTint().setTexture(ref.key).setScale(artScale(ref)).setAlpha(1).setPosition(q.x, q.y).setDepth(q.y - (b.size * 16));
      },
    });
    const c = footprintCenter(b.x, b.y, b.size);
    if (!b.wall) {
      this.puff(b.cx, b.cy, 0xa8a29e, 14, 1.6);
      this.dustCloud(c.x, q.y - b.size * 16, b.size);
      this.debris.emitParticleAt(c.x, v.top + (v.img.y - v.top) * 0.5, 8 + b.size * 3);
      this.cameras.main.shake(160, b.type === "town_hall" ? 0.012 : 0.005);
      if (b.gold) this.coins(b, 8);
      this.ring(c.x, c.y, 60, 0xfde68a, 380);
    } else {
      this.puff(b.cx, b.cy, 0xa8a29e, 5, 0.8);
    }
  }

  /** A big soft dust cloud rolling out from a collapsed building. */
  private dustCloud(x: number, y: number, size: number) {
    const em = this.add.particles(x, y, FX.soft, {
      lifespan: 1300, speed: { min: 20, max: 60 + size * 12 }, angle: { min: 150, max: 390 },
      scale: { start: 0.6 + size * 0.15, end: 1.4 + size * 0.3 }, alpha: { start: 0.6, end: 0 }, tint: [0xd6d3d1, 0xc4b5a0, 0xa8a29e],
      emitting: false,
    }).setDepth(y + 40);
    em.explode(10 + size * 3);
    this.time.delayedCall(1500, () => em.destroy());
  }

  // ------------------------------------------------------------------ units
  private makeUnit(u: Unit, standing = false) {
    const old = this.units.get(u.uid);
    if (old) this.destroyUnit(old);
    const hero = u.kind === "hero" ? this.heroArt.get(`${u.side}:${u.type}`) : null;
    const ref = hero ? Art.character(hero.look?.art ?? hero.artPath) : Art.troop(u.type, this.attTheme);
    if (!this.textures.exists(ref.key)) {
      // picture not loaded yet (slow / dropped download): load it, then draw the unit if it's still alive
      void ensureArt(this, [ref]).then(() => {
        const bt = this.battle;
        if (this.alive && this.textures.exists(ref.key) && bt?.units[u.uid] === u && u.hp > 0 && !this.units.has(u.uid)) this.makeUnit(u, true);
      });
      return;
    }
    const h = hero ? HERO_H : (UNIT_H[u.type] ?? 38);
    const p = W(u.x, u.y);
    const img = this.add.image(p.x, p.y, ref.key).setOrigin(0.5, 0.93).setDepth(p.y);
    img.setScale(h / img.height);
    const badge = hero ? dressHero(this, img, hero.look) : null;
    const baseTint = hero?.look?.tint ?? null;
    const ring = hero ? this.add.image(p.x, p.y, FX.ring).setDisplaySize(h * 0.8, h * 0.26).setAlpha(0.9) : null;
    // defenders: a red ring so you can tell them from your own heroes
    if (ring && u.side === "def") ring.setTint(0xf87171);
    // landing: drop in from above with a squash (defenders are already standing there)
    const s = img.scale;
    if (!standing) {
      img.setScale(s * 1.25, s * 0.55);
      this.tweens.add({ targets: img, scaleX: s, scaleY: s, duration: 260, ease: "Back.Out" });
    }
    this.units.set(u.uid, {
      img, badge, h, px: p.x, py: p.y, baseTint, flashUntil: 0, ghostAt: 0,
      s, lunge: { v: 0 }, knock: 0, stepAt: 0, ring, heroId: hero ? u.type : null, voiceAt: this.now, side: u.side,
    });
  }

  private destroyUnit(v: UnitView) {
    this.tweens.killTweensOf([v.img, v.lunge]);
    v.img.destroy();
    v.badge?.destroy();
    v.ring?.destroy();
  }

  // ------------------------------------------------------------------ render
  private render(alpha: number) {
    const bt = this.battle!;
    const tick = bt.tick;
    const bars = this.bars.clear();
    const fx = this.fx.clear();

    for (const u of bt.units) {
      const v = this.units.get(u.uid);
      if (!v || !u.alive) continue;
      const [px, py] = this.prev.get(u.uid) ?? [u.x, u.y];
      const x = px + (u.x - px) * alpha, y = py + (u.y - py) * alpha;
      const p = W(x, y);
      const moving = Math.abs(u.x - px) + Math.abs(u.y - py) > 0;
      const phase = Math.sin(this.now / 90 + u.uid);
      const bob = moving ? Math.abs(phase) * 4 : 0;
      // attack lunge toward the target, knockback when hit
      const dx = (v.lunge.v * 9 - v.knock) * u.face;
      v.knock = Math.max(0, v.knock - 0.8);
      v.img.setPosition(p.x + dx, p.y - bob - v.lunge.v * 2).setDepth(p.y);
      // squash & stretch: tall in the air, squashed on landing
      if (!this.tweens.isTweening(v.img)) {
        const st = moving ? 1 + 0.09 * (Math.abs(phase) - 0.5) : 1 + 0.025 * Math.sin(this.now / 300 + u.uid);
        v.img.setScale(v.s * (2 - st), v.s * st);
        if (moving) v.img.setAngle(phase * 7);
        else v.img.setAngle(0);
      }
      if (u.kind === "troop") v.img.setFlipX(u.face < 0);
      v.badge?.setPosition(v.img.x + v.img.displayWidth * 0.26, p.y - bob - v.h * 0.93 + 8).setDepth(p.y + 1);
      v.ring?.setPosition(p.x, p.y).setDepth(p.y - 0.5);
      if (moving && this.now - v.stepAt > (u.kind === "hero" || u.type === "giant" ? 220 : 320) && Math.abs(phase) < 0.3) {
        v.stepAt = this.now;
        this.steps.emitParticleAt(p.x, p.y, 1);
      }
      if (this.speech?.uid === u.uid) this.speech.bubble.setPosition(v.img.x + v.img.displayWidth * 0.3, v.img.y - v.h - 14);
      // tint: hit flash > rage > normal; untargetable = see-through
      if (v.flashUntil > this.now) v.img.setTintFill(0xffffff);
      else if (u.buffUntil > tick) v.img.setTint(0xff9a9a);
      else if (v.baseTint !== null) v.img.setTint(v.baseTint);
      else v.img.clearTint();
      v.img.setAlpha(u.untargetableUntil > tick ? 0.55 : 1);
      // Gold Heist dash: after-images
      if (u.dashTo && this.now - v.ghostAt > 45) {
        v.ghostAt = this.now;
        const g = this.add.image(v.img.x, v.img.y, v.img.texture.key).setOrigin(0.5, 0.93).setScale(v.img.scaleX, v.img.scaleY)
          .setTint(0xfacc15).setAlpha(0.5).setDepth(v.img.depth - 1);
        this.tweens.add({ targets: g, alpha: 0, duration: 300, onComplete: () => g.destroy() });
      }
      // Iron Wall bubble / shield
      if (u.tauntUntil > tick) {
        fx.lineStyle(3, 0x60a5fa, 0.9).fillStyle(0x93c5fd, 0.25);
        fx.fillEllipse(p.x, p.y - v.h * 0.45, v.h * 1.25, v.h * 1.35).strokeEllipse(p.x, p.y - v.h * 0.45, v.h * 1.25, v.h * 1.35);
      }
      if (u.shield > 0) {
        fx.lineStyle(2, 0x22d3ee, 0.9).strokeEllipse(p.x, p.y - v.h * 0.45, v.h * 1.05, v.h * 1.15);
      }
      if (u.hotUntil > tick && (tick + u.uid) % 4 === 0) {
        fx.fillStyle(0x4ade80, 0.6).fillCircle(p.x + Math.sin(this.now / 120 + u.uid) * 10, p.y - v.h * 0.5, 3);
      }
      // HP bar once hurt (heroes always)
      if (u.hp < u.maxHp || u.kind === "hero") {
        const w = u.kind === "hero" ? 40 : 22;
        const top = p.y - bob - v.h - 6;
        bars.fillStyle(0x111827, 0.75).fillRect(p.x - w / 2 - 1, top - 1, w + 2, 6);
        const col = u.side === "def" ? 0xf87171 : u.kind === "hero" ? 0xfacc15 : 0x22c55e;
        bars.fillStyle(col, 1).fillRect(p.x - w / 2, top, (w * u.hp) / u.maxHp, 4);
      }
    }

    for (const v of this.blds.values()) {
      if (v.down) continue;
      v.img.x = v.shakeUntil > this.now ? v.baseX + Math.sin(this.now * 0.9) * 2.5 : v.baseX;
      if (v.flag) {
        const k = this.now / 1000 + v.baseX * 0.01;
        v.flag.setAngle(4 * Math.sin(k * 3.1)).setScale(v.flag.scaleY * (0.9 + 0.1 * Math.sin(k * 6)), v.flag.scaleY);
      }
    }
    if (this.speech && !this.units.has(this.speech.uid)) this.showSpeech(null);

    for (const b of bt.blds) {
      if (!b.alive || b.hp >= b.maxHp || b.wall) continue;
      const v = this.blds.get(b.bid);
      if (!v) continue;
      const c = footprintCenter(b.x, b.y, b.size);
      const w = 18 * b.size;
      const top = v.top - 6;
      bars.fillStyle(0x111827, 0.75).fillRect(c.x - w / 2 - 1, top - 1, w + 2, 7);
      bars.fillStyle(b.hp * 4 < b.maxHp ? 0xef4444 : b.hp * 2 < b.maxHp ? 0xf59e0b : 0x84cc16, 1)
        .fillRect(c.x - w / 2, top, (w * b.hp) / b.maxHp, 5);
      if (b.slowUntil > tick || b.burnUntil > tick) this.tintBld(b, v);
    }

    // projectiles: straight for arrows / orbs, arcs for balls and bombs
    const rt = tick - 1 + alpha;
    const live = new Set<number>();
    for (const p of bt.projectiles) {
      live.add(p.pid);
      const img = this.projs.get(p.pid);
      if (!img) continue;
      const f = Phaser.Math.Clamp((rt - p.t0) / Math.max(1, p.impact - p.t0), 0, 1);
      const a = W(p.fromX, p.fromY), b = W(p.toX, p.toY);
      const lift = p.fromUid < 0 && p.side === "def" ? 46 : 18; // shots leave the tower top / the archer's bow
      const arc = p.kind === "bomb" ? 80 : p.kind === "ball" ? 36 : p.kind === "arrow" ? 14 : 6;
      const x = a.x + (b.x - a.x) * f;
      const y = a.y - lift * (1 - f) + (b.y - 14 - a.y) * f - arc * 4 * f * (1 - f);
      if (p.kind === "arrow") {
        const f2 = Math.min(1, f + 0.05);
        const x2 = a.x + (b.x - a.x) * f2;
        const y2 = a.y - lift * (1 - f2) + (b.y - 14 - a.y) * f2 - arc * 4 * f2 * (1 - f2);
        img.setRotation(Math.atan2(y2 - y, x2 - x));
      } else if (p.kind === "bomb") img.setAngle(f * 540);
      img.setPosition(x, y);
    }
    for (const [pid, img] of this.projs) {
      if (live.has(pid)) continue;
      img.destroy();
      this.projs.delete(pid);
    }
  }

  // ------------------------------------------------------------------ effects
  private puff(x: number, y: number, tint: number, n: number, size = 1) {
    const p = W(x, y);
    const em = this.add.particles(p.x, p.y - 10, Art.dust().key, {
      lifespan: 520, speed: { min: 30, max: 90 * size }, scale: { start: 0.6 * size, end: 0 }, alpha: { start: 0.9, end: 0 },
      tint, emitting: false,
    }).setDepth(p.y + 5);
    em.explode(n);
    this.time.delayedCall(700, () => em.destroy());
  }

  private sparkles(x: number, y: number, n: number) {
    const p = W(x, y);
    const em = this.add.particles(p.x, p.y - 30, Art.sparkle().key, {
      lifespan: 700, speed: { min: 40, max: 120 }, scale: { start: 0.8, end: 0 }, emitting: false,
    }).setDepth(p.y + 10);
    em.explode(n);
    this.time.delayedCall(900, () => em.destroy());
  }

  private coins(b: Bld, n: number) {
    const c = footprintCenter(b.x, b.y, b.size);
    const v = this.blds.get(b.bid);
    const top = v ? v.top + (v.img.y - v.top) * 0.4 : c.y - 30;
    for (let i = 0; i < n; i++) {
      const coin = this.add.image(c.x, top, Art.coin().key).setScale(0.6).setDepth(160001);
      const dx = (Math.random() - 0.5) * 70; // cosmetic only (not the engine)
      this.tweens.add({ targets: coin, x: c.x + dx, duration: 620, ease: "Linear" });
      this.tweens.add({
        targets: coin, y: { from: top, to: top - 40 - Math.random() * 30 }, duration: 260, ease: "Quad.Out", yoyo: true,
        onComplete: () => this.tweens.add({ targets: coin, alpha: 0, y: coin.y - 10, duration: 260, onComplete: () => coin.destroy() }),
      });
      this.tweens.add({ targets: coin, scaleX: { from: 0.6, to: 0.1 }, duration: 120, yoyo: true, repeat: 2 });
    }
  }

  private ring(x: number, y: number, r: number, color: number, ms: number, width = 4) {
    const g = this.add.graphics().setDepth(155000).setPosition(x, y);
    const o = { t: 0 };
    this.tweens.add({
      targets: o, t: 1, duration: ms, ease: "Quad.Out",
      onUpdate: () => {
        g.clear().lineStyle(width, color, 1 - o.t).strokeEllipse(0, 0, r * 2 * o.t, r * o.t);
      },
      onComplete: () => g.destroy(),
    });
  }

  private boom(x: number, y: number, r: number, big: boolean) {
    const p = W(x, y);
    const px = Math.max(24, (r / SUB) * 64);
    const g = this.add.graphics().setDepth(155000).setPosition(p.x, p.y);
    g.fillStyle(big ? 0xfb923c : 0xfde047, 0.7).fillEllipse(0, 0, px * 1.1, px * 0.55);
    this.tweens.add({ targets: g, alpha: 0, scale: 1.4, duration: big ? 420 : 300, onComplete: () => g.destroy() });
    this.ring(p.x, p.y, px * 0.6, 0xffffff, 360, 3);
    this.puff(x, y, big ? 0x57534e : 0x9ca3af, big ? 12 : 5, big ? 1.4 : 0.8);
    if (big) this.cameras.main.shake(200, 0.007);
  }

  private number(x: number, y: number, text: string, color: string, lift = 0, topY?: number) {
    if (this.numbers > 24) return;
    this.numbers++;
    const p = W(x, y);
    const t = this.add
      .text(p.x + (Math.random() - 0.5) * 16, (topY ?? p.y - lift) - 4, text, {
        fontFamily: displayFont(), fontSize: "18px", color, stroke: "#1f2937", strokeThickness: 4,
      })
      .setOrigin(0.5, 1)
      .setDepth(210000);
    this.tweens.add({
      targets: t, y: t.y - 34, alpha: { from: 1, to: 0 }, duration: 800, ease: "Quad.Out",
      onComplete: () => {
        t.destroy();
        this.numbers--;
      },
    });
  }

  private abilityFx(e: Extract<BattleEvent, { k: "ability" }>) {
    const bt = this.battle!;
    const u = bt.units[e.uid];
    const p = W(u.x, u.y);
    const rpx = (e.r / SUB) * 64;
    this.zoomPulse();
    // a bright flash at the hero
    const flash = this.add.image(p.x, p.y - HERO_H * 0.5, FX.soft).setScale(3).setBlendMode(Phaser.BlendModes.ADD).setDepth(156500);
    this.tweens.add({ targets: flash, scale: 7, alpha: { from: 1, to: 0 }, duration: 450, ease: "Quad.Out", onComplete: () => flash.destroy() });
    const banner = (txt: string, color: string) => {
      const t = this.add.text(p.x, p.y - HERO_H - 24, txt, {
        fontFamily: displayFont(), fontSize: "30px", color, stroke: "#1f2937", strokeThickness: 6,
      }).setOrigin(0.5).setDepth(220000);
      this.tweens.add({ targets: t, y: t.y - 40, alpha: { from: 1, to: 0 }, scale: { from: 0.5, to: 1.2 }, duration: 1300, ease: "Back.Out", onComplete: () => t.destroy() });
    };
    switch (e.name) {
      case "rage_slash": {
        banner("Rage Slash!", "#fca5a5");
        const spots = e.uids?.length
          ? e.uids.map((uid) => W(bt.units[uid].x, bt.units[uid].y))
          : (e.bids.length ? e.bids : [-1]).map((bid) => (bid >= 0 ? footprintCenter(bt.blds[bid].x, bt.blds[bid].y, bt.blds[bid].size) : p));
        for (const tgt of spots) {
          const g = this.add.graphics().setDepth(156000).setPosition(tgt.x, tgt.y - 30);
          g.lineStyle(14, 0xf97316, 1).beginPath().arc(0, 0, 66, Phaser.Math.DegToRad(200), Phaser.Math.DegToRad(340)).strokePath();
          g.lineStyle(5, 0xfef3c7, 1).beginPath().arc(0, 0, 58, Phaser.Math.DegToRad(210), Phaser.Math.DegToRad(330)).strokePath();
          this.tweens.add({ targets: g, angle: 80, alpha: 0, scale: 1.7, duration: 480, ease: "Quad.Out", onComplete: () => g.destroy() });
          this.debris.emitParticleAt(tgt.x, tgt.y - 30, 8);
        }
        this.ring(p.x, p.y, rpx, 0xef4444, 650, 8);
        this.ring(p.x, p.y, rpx * 0.6, 0xfde68a, 500, 5);
        this.cameras.main.shake(220, 0.012);
        break;
      }
      case "iron_wall":
        banner("Iron Wall!", "#bfdbfe");
        this.ring(p.x, p.y, rpx, 0x60a5fa, 800, 8);
        this.ring(p.x, p.y, rpx * 0.5, 0xdbeafe, 600, 5);
        this.cameras.main.shake(160, 0.006);
        break;
      case "arrow_rain": {
        banner("Arrow Rain!", "#fbcfe8");
        const spots = e.uids?.length
          ? e.uids.map((uid) => W(bt.units[uid].x, bt.units[uid].y))
          : e.bids.map((bid) => footprintCenter(bt.blds[bid].x, bt.blds[bid].y, bt.blds[bid].size));
        spots.forEach((c, i) => {
          for (let k = 0; k < 9; k++) {
            const a = this.add.image(c.x + (k - 4) * 9, c.y - 300, Art.arrow().key).setScale(0.85).setAngle(90).setTint(0xfbcfe8).setDepth(160000);
            this.tweens.add({
              targets: a, y: c.y - 12 + ((k * 7) % 12), duration: 260, delay: i * 60 + k * 40, ease: "Quad.In",
              onComplete: () => this.tweens.add({ targets: a, alpha: 0, duration: 400, delay: 200, onComplete: () => a.destroy() }),
            });
          }
        });
        break;
      }
      case "gold_heist":
        banner("Gold Heist!", "#fde68a");
        for (const bid of e.bids) this.coins(bt.blds[bid], 10);
        this.puff(u.x, u.y, 0xfacc15, 14, 1.4);
        this.ring(p.x, p.y, 70, 0xfacc15, 500, 6);
        break;
      case "meteor":
        banner("Meteor!", "#fdba74");
        break;
      case "healing_bloom": {
        banner("Healing Bloom!", "#bbf7d0");
        for (let i = 0; i < 4; i++) this.time.delayedCall(i * 200, () => this.ring(p.x, p.y, rpx, 0x4ade80, 850, 9));
        const glow = this.add.image(p.x, p.y, FX.soft).setTint(0x4ade80).setBlendMode(Phaser.BlendModes.ADD).setScale(rpx / 16, rpx / 32).setAlpha(0.7).setDepth(-2000);
        this.tweens.add({ targets: glow, alpha: 0, duration: 1600, onComplete: () => glow.destroy() });
        const em = this.add.particles(p.x, p.y - 20, Art.sparkle().key, {
          lifespan: 900, speed: { min: 20, max: 80 }, scale: { start: 0.6, end: 0 }, tint: 0x86efac, emitting: false,
        }).setDepth(p.y + 10);
        em.explode(28);
        this.time.delayedCall(1100, () => em.destroy());
        break;
      }
    }
  }

  private meteorFx(x: number, y: number, r: number, at: number) {
    const bt = this.battle!;
    const p = W(x, y);
    const rpx = (r / SUB) * 64;
    const ms = Math.max(200, (at - bt.tick) * TICK_MS);
    const warn = this.add.graphics().setDepth(-4000).setPosition(p.x, p.y);
    warn.lineStyle(3, 0xef4444, 1).fillStyle(0xef4444, 0.22).fillEllipse(0, 0, rpx * 2, rpx).strokeEllipse(0, 0, rpx * 2, rpx);
    this.tweens.add({ targets: warn, alpha: { from: 1, to: 0.35 }, duration: 160, yoyo: true, repeat: -1 });
    this.time.delayedCall(ms + 150, () => {
      this.tweens.killTweensOf(warn);
      warn.destroy();
    });
    const m = this.add.image(p.x + 160, p.y - 480, Art.meteor().key).setScale(1.3).setAngle(-20).setDepth(170000);
    this.tweens.add({
      targets: m, x: p.x, y: p.y - 10, duration: ms, ease: "Quad.In",
      onComplete: () => {
        m.destroy();
        if (!this.alive) return;
        const f = this.add.image(p.x, p.y - 10, FX.soft).setTint(0xfb923c).setBlendMode(Phaser.BlendModes.ADD).setScale(rpx / 10).setDepth(156500);
        this.tweens.add({ targets: f, alpha: { from: 1, to: 0 }, scale: rpx / 5, duration: 420, onComplete: () => f.destroy() });
        this.ring(p.x, p.y, rpx * 1.2, 0xfde68a, 500, 8);
        this.zoomPulse(0.05);
        this.cameras.main.shake(220, 0.012);
      },
    });
  }
}
