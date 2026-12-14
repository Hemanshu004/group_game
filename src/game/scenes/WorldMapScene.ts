import * as Phaser from "phaser";
import { playVoice } from "@/lib/audio/voice";
import type { VillageTheme } from "@/lib/game/themes";
import { Art, type ArtRef } from "../art/manifest";
import { artProgress, artScale, ensureArt, sceneReady } from "../textures";
import { CameraControls } from "../cameraControls";
import { displayFont } from "../fonts";
import type { Bridge } from "../bridge";
import { mulberry32 } from "../rng";
import { dressHero } from "../heroLook";
import type { HeroLook } from "@/lib/game/progression";

export interface MapPlayer {
  id: string;
  name: string;
  isBot: boolean;
  isMe: boolean;
  th: number;
  trophies: number;
  spot: number;          // 1..6
  /** The player's character (null for a test bot with no free character). */
  characterArt: string | null;
  characterColor: string | null;
  /** Character id (for its voice). */
  characterId: string | null;
  /** Skin (null = default look). */
  look: HeroLook | null;
  /** Village colours (the owner's role). */
  theme: VillageTheme;
  /** Raided a moment ago: nobody may attack until the shield ends. */
  shielded?: boolean;
}

export type MapEvents = {
  players: MapPlayer[];   // React -> scene
  tap: string;            // scene -> React (player id)
};

const RX = 600;           // island radius (x)
const RY = 330;           // island radius (y)
/** Village spot centres, clockwise from the top-left. */
const SPOTS: [number, number][] = [
  [-340, -150], [0, -205], [340, -150],
  [370, 115], [0, 165], [-370, 115],
];

export default class WorldMapScene extends Phaser.Scene {
  private bridge!: Bridge<MapEvents>;
  private controls!: CameraControls;
  private spotLayer: Phaser.GameObjects.GameObject[] = [];
  private alive = true;
  private applying: Promise<void> = Promise.resolve();

  constructor() {
    super("world-map");
  }

  async create() {
    this.bridge = this.registry.get("bridge");
    this.events.once(Phaser.Scenes.Events.DESTROY, () => (this.alive = false));
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => (this.alive = false));

    this.controls = new CameraControls(this, 0.35, 1.6);
    this.fitCamera();
    this.scale.on("resize", () => this.fitCamera());

    this.drawSea();
    this.drawIsland();
    await ensureArt(this, [Art.tree(0), Art.tree(1), Art.tree(2), Art.rock(), Art.bush()], artProgress(this));
    if (!this.alive) return;
    sceneReady(this);
    this.drawDecor();

    const unsub = this.bridge.on("players", (p) => this.queue(p));
    this.events.once(Phaser.Scenes.Events.DESTROY, unsub);
    const last = this.bridge.latest("players");
    if (last) this.queue(last);
  }

  private fitCamera() {
    const cam = this.cameras.main;
    const { width, height } = this.scale;
    const zoom = Phaser.Math.Clamp(Math.min(width / (RX * 2 + 140), height / (RY * 2 + 200)), 0.35, 1.3);
    cam.setZoom(zoom);
    cam.centerOn(0, 0);
  }

  // ---------------------------------------------------------------- terrain
  private blob(rx: number, ry: number, seed: number, wobble = 0.06): Phaser.Math.Vector2[] {
    const rand = mulberry32(seed);
    const phases = [rand() * 6, rand() * 6, rand() * 6];
    const pts: Phaser.Math.Vector2[] = [];
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * Math.PI * 2;
      const k = 1 + wobble * (Math.sin(a * 3 + phases[0]) + 0.6 * Math.sin(a * 5 + phases[1]) + 0.4 * Math.sin(a * 9 + phases[2]));
      pts.push(new Phaser.Math.Vector2(Math.cos(a) * rx * k, Math.sin(a) * ry * k));
    }
    return pts;
  }

  private drawSea() {
    const g = this.add.graphics().setDepth(-3000);
    g.fillStyle(0x3b9ad9, 1).fillRect(-3000, -2000, 6000, 4000);
    const rand = mulberry32(3);
    const waves = this.add.graphics().setDepth(-2900);
    waves.lineStyle(3, 0xffffff, 0.35);
    for (let i = 0; i < 70; i++) {
      const x = -1400 + rand() * 2800;
      const y = -900 + rand() * 1800;
      if ((x / (RX * 1.2)) ** 2 + (y / (RY * 1.25)) ** 2 < 1) continue;
      waves.beginPath();
      waves.arc(x, y, 14, Math.PI * 1.15, Math.PI * 1.85);
      waves.strokePath();
    }
    this.tweens.add({ targets: waves, alpha: { from: 1, to: 0.4 }, duration: 1800, yoyo: true, repeat: -1 });
  }

  private drawIsland() {
    const g = this.add.graphics().setDepth(-2000);
    g.fillStyle(0x7cc8f0, 1).fillPoints(this.blob(RX * 1.13, RY * 1.16, 11), true);
    g.fillStyle(0xf2d49b, 1).fillPoints(this.blob(RX * 1.04, RY * 1.06, 12), true);
    g.fillStyle(0x6fb83a, 1).fillPoints(this.blob(RX, RY, 12), true);
    g.fillStyle(0x7cc243, 1).fillPoints(this.blob(RX * 0.95, RY * 0.93, 12), true);
    // a few lighter meadow patches
    const rand = mulberry32(5);
    for (let i = 0; i < 16; i++) {
      const x = (rand() - 0.5) * RX * 1.4;
      const y = (rand() - 0.5) * RY * 1.3;
      g.fillStyle(0x86cf52, 0.7).fillEllipse(x, y, 60 + rand() * 80, 24 + rand() * 30);
    }
    // dirt roads from the centre to each spot
    g.lineStyle(14, 0xd6b27a, 1);
    for (const [x, y] of SPOTS) g.lineBetween(0, 0, x * 0.82, y * 0.82);
    g.fillStyle(0xd6b27a, 1).fillEllipse(0, 0, 90, 46);
  }

  private drawDecor() {
    const rand = mulberry32(21);
    let placed = 0;
    for (let tries = 0; tries < 400 && placed < 38; tries++) {
      const a = rand() * Math.PI * 2;
      const r = 0.25 + rand() * 0.65;
      const x = Math.cos(a) * RX * r;
      const y = Math.sin(a) * RY * r;
      if (SPOTS.some(([sx, sy]) => Math.hypot((x - sx) / 1.6, y - sy) < 95)) continue;
      if (Math.hypot(x / 2, y) < 60) continue;
      const k = rand();
      const ref: ArtRef = k < 0.7 ? Art.tree(Math.floor(rand() * 3)) : k < 0.85 ? Art.rock() : Art.bush();
      this.add.image(x, y, ref.key).setOrigin(0.5, 0.92).setScale(artScale(ref) * 0.8).setDepth(y);
      placed++;
    }
  }

  // ---------------------------------------------------------------- villages
  private queue(players: MapPlayer[]) {
    this.applying = this.applying.then(() => this.apply(players)).catch((e) => console.error(e));
  }

  private async apply(players: MapPlayer[]) {
    const thRefs = players.map((p) => Art.building("town_hall", p.th, 4, p.theme));
    const charRefs = players.filter((p) => p.characterArt).map((p) => Art.character(p.characterArt!));
    await ensureArt(this, [...thRefs, ...charRefs]);
    if (!this.alive) return;

    this.spotLayer.forEach((o) => {
      this.tweens.killTweensOf(o);
      o.destroy();
    });
    this.spotLayer = [];
    const bySpot = new Map(players.map((p, i) => [p.spot, { p, ref: thRefs[i] }]));

    SPOTS.forEach(([x, y], i) => {
      const entry = bySpot.get(i + 1);
      this.drawPlot(x, y, entry?.p.isMe ?? false);
      if (entry) this.drawVillage(x, y, entry.p, entry.ref);
      else this.track(this.label(x, y + 58, "Open spot", "#ffffffaa", 15));
    });
  }

  private track<T extends Phaser.GameObjects.GameObject>(o: T): T {
    this.spotLayer.push(o);
    return o;
  }

  private label(x: number, y: number, text: string, color = "#ffffff", size = 18) {
    return this.add
      .text(x, y, text, { fontFamily: displayFont(), fontSize: `${size}px`, color, stroke: "#1f2937", strokeThickness: 5 })
      .setOrigin(0.5, 0)
      .setDepth(50000);
  }

  private drawPlot(x: number, y: number, mine: boolean) {
    const g = this.track(this.add.graphics().setDepth(y - 200));
    const w = 170, h = 85;
    const pts = [new Phaser.Math.Vector2(x, y - h / 2), new Phaser.Math.Vector2(x + w / 2, y), new Phaser.Math.Vector2(x, y + h / 2), new Phaser.Math.Vector2(x - w / 2, y)];
    g.fillStyle(0x5ea832, 1).fillPoints(pts, true);
    g.lineStyle(mine ? 4 : 2, mine ? 0xfacc15 : 0x3f7d1e, 1).strokePoints(pts, true);
  }

  private drawVillage(x: number, y: number, p: MapPlayer, ref: ArtRef) {
    const th = this.track(
      this.add.image(x, y + 40, ref.key).setOrigin(0.5, 1).setScale(artScale(ref) * 0.62).setDepth(y + 40),
    );
    th.setInteractive({ pixelPerfect: true, alphaTolerance: 10, useHandCursor: true });
    th.on("pointerup", () => !this.controls.moved && this.bridge.emit("tap", p.id));

    // the player's character stands beside their Town Hall
    const bx = x - 96;
    const by = y + 34;
    let tagY = by - 120;
    if (p.characterArt && this.textures.exists(Art.character(p.characterArt).key)) {
      const ring = Phaser.Display.Color.HexStringToColor(p.characterColor ?? "#94a3b8").color;
      this.track(this.add.ellipse(bx, by, 58, 20, ring, 0.45).setDepth(y + 39));
      const hero = this.track(this.add.image(bx, by, Art.character(p.characterArt).key).setOrigin(0.5, 0.93).setDepth(y + 41));
      hero.setScale(110 / hero.height);
      const badge = dressHero(this, hero, p.look);
      if (badge) this.track(badge.setDepth(60000));
      hero.setInteractive({ pixelPerfect: true, alphaTolerance: 10, useHandCursor: true });
      hero.on("pointerup", () => {
        if (this.controls.moved) return;
        void playVoice(p.characterId);
        this.bridge.emit("tap", p.id);
      });
      this.tweens.add({ targets: badge ? [hero, badge] : hero, y: "-=4", duration: 1000 + p.spot * 90, yoyo: true, repeat: -1, ease: "Sine.InOut" });
      tagY = by - 118;
    } else {
      tagY = by - 40;
    }

    if (p.isMe || p.isBot) {
      const tag = this.track(this.add.container(bx, tagY).setDepth(60001));
      const color = p.isMe ? 0xeab308 : 0xdc2626;
      const text = p.isMe ? "YOU" : "TEST BOT";
      const t = this.add.text(0, 0, text, { fontFamily: displayFont(), fontSize: "13px", color: "#ffffff" }).setOrigin(0.5);
      const bg = this.add.graphics().fillStyle(color, 1).fillRoundedRect(-t.width / 2 - 8, -11, t.width + 16, 22, 11);
      tag.add([bg, t]);
    }

    this.track(this.label(x, y + 46, p.shielded ? `🛡️ ${p.name}` : p.name, p.shielded ? "#bae6fd" : "#ffffff", 20));
    this.track(this.label(x, y + 70, `TH ${p.th}  ·  🏆 ${p.trophies}`, "#fef3c7", 15));
  }
}
