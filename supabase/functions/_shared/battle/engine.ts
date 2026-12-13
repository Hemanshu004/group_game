/**
 * Gang Clash deterministic battle engine.
 *
 * Fixed tick rate (TPS), integer maths only, seeded PRNG, no Math.random and no
 * clocks: Battle(setup) + the same inputs always produce the same ticks, events
 * and result. Used by the browser (to play / replay) and later by a Supabase
 * Edge Function (to verify, Phase 3C). Keep it free of DOM / Phaser / Supabase.
 */
import { BATTLE_TICKS, SUB, TPS, dist, distToRect, idiv, isqrt, pct, rng } from "./math.ts";
import { Grid } from "./path.ts";
import { ABILITY_COOLDOWN_S, ABILITY_FIRST_S } from "./heroes.ts";
import type {
  BattleEvent, BattleInput, BattleResult, BattleSetup, BuildingSetup, HeroSetup, HeroTarget, Speed, TroopSetup,
} from "./types.ts";

export const DEPLOY_BAND = 3; // deployable tiles around the build grid
const SPEED: Record<Speed, number> = { slow: 6, medium: 9, fast: 14 }; // sub-tiles per tick
const MELEE = 75; // reaches the 8 tiles round a footprint
const ATTACK_TICKS = TPS; // units hit once a second
const WALL_COST = 70; // A*: walking through a wall costs as much as a 7-tile detour

const DEFENSE: Record<string, { interval: number; proj: Proj; speed: number }> = {
  cannon: { interval: 10, proj: "ball", speed: 70 },
  archer_tower: { interval: 5, proj: "arrow", speed: 120 },
  bomb_tower: { interval: 15, proj: "bomb", speed: 50 },
};
const GOLD_TYPES = new Set(["gold_mine", "gold_vault", "town_hall"]);

export type Proj = "arrow" | "ball" | "bomb" | "magic";

export interface Bld {
  bid: number;
  id: string;
  type: string;
  level: number;
  x: number; // tiles
  y: number;
  size: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  wall: boolean;
  defense: boolean;
  gold: boolean;
  damage: number;
  range: number; // sub-tiles
  splash: number;
  cx: number; // centre, sub-tiles
  cy: number;
  cooldown: number;
  target: number; // uid or -1
  slowUntil: number;
  slowPct: number;
  burnUntil: number;
  burnDps: number;
}

export interface Unit {
  uid: number;
  kind: "troop" | "hero";
  /** att = the raider's army · def = the village's own heroes (Phase 3C). */
  side: "att" | "def";
  type: string;
  x: number; // sub-tiles
  y: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  dps: number;
  heal: number;
  healRange: number;
  range: number;
  splash: number;
  wallX: number;
  speed: number;
  pref: HeroTarget | "walls";
  explodes: boolean;
  target: number; // bid or -1
  path: number[]; // tile indices still to walk
  blocker: number; // wall bid blocking the path, or -1
  cooldown: number;
  repathAt: number;
  follow: number; // healer: uid followed
  // effects
  buffUntil: number;
  buffPct: number;
  untargetableUntil: number;
  tauntUntil: number;
  tauntRadius: number;
  reducePct: number;
  reflectPct: number;
  shield: number;
  shieldUntil: number;
  hotUntil: number;
  hotPerSec: number;
  dashTo: [number, number] | null;
  /** Enemy unit being fought (uid), -1 = none. */
  foe: number;
  /** Defenders: where they wait (sub-tiles). */
  homeX: number;
  homeY: number;
  /** Hero ability: usable from this tick on (cooldown in ticks, deterministic). */
  abilityReadyAt: number;
  /** How many times the ability was used this battle. */
  abilityUses: number;
  /** For renderers: last attack tick and facing (-1 left, 1 right). */
  lastAttack: number;
  face: number;
}

export interface Projectile {
  pid: number;
  kind: Proj;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  t0: number;
  impact: number;
  side: "def" | "att";
  /** Hits a unit (uid) or a building (bid); -1 = ground splash on enemy units. */
  target: number;
  vsUnit: boolean;
  dmg: number;
  splash: number;
  wallX: number;
  /** Defense that fired it (bid), for Iron Wall reflect; -1 = fired by a unit. */
  from: number;
  /** Unit that fired it (uid), -1 = a building. */
  fromUid: number;
}

interface Pending {
  at: number;
  kind: "meteor";
  side: "att" | "def";
  x: number;
  y: number;
  r: number;
  dmg: number;
  burnDps: number;
  burnSecs: number;
}

export class Battle {
  readonly setup: BattleSetup;
  readonly grid: Grid;
  readonly blds: Bld[] = [];
  readonly units: Unit[] = [];
  readonly projectiles: Projectile[] = [];
  /** Tile key → deployable (for the green / red zone). */
  readonly deployable: Uint8Array;
  tick = 0;
  ended = false;
  stars = 0;
  pct = 0;
  thDestroyed = false;
  lootBonusPct = 0;
  events: BattleEvent[] = [];

  private rand: () => number;
  private left: Record<string, number> = {};
  private heroLeft = new Set<string>();
  private heroDefs = new Map<string, HeroSetup>();
  private troopDefs = new Map<string, TroopSetup>();
  private used: Record<string, number> = {};
  private heroesUsed: string[] = [];
  private inputs: BattleInput[] = [];
  private pending: Pending[] = [];
  private nextPid = 1;
  private dead: Unit[] = [];
  private total = 0;
  private destroyed = 0;
  private bldAt: Int32Array; // tile → bid (alive or not), -1 = none
  private endInput = false;
  private defDefs = new Map<string, HeroSetup>();
  private deployedAny = false;
  private defendersDown: string[] = [];

  constructor(setup: BattleSetup) {
    this.setup = setup;
    this.rand = rng(setup.seed);
    const B = DEPLOY_BAND;
    this.grid = new Grid(setup.grid + 2 * B, -B);
    this.bldAt = new Int32Array(this.grid.size).fill(-1);

    const add = (b: BuildingSetup, wall: boolean) => {
      const bid = this.blds.length;
      const d = DEFENSE[b.type];
      this.blds.push({
        bid, id: b.id, type: b.type, level: b.level, x: b.x, y: b.y, size: b.size,
        hp: b.hp, maxHp: b.hp, alive: true, wall, defense: Boolean(d) && b.damage > 0, gold: GOLD_TYPES.has(b.type),
        damage: b.damage, range: b.range10 * 10, splash: b.splash10 * 10,
        cx: b.x * SUB + idiv(b.size * SUB, 2), cy: b.y * SUB + idiv(b.size * SUB, 2),
        cooldown: 0, target: -1, slowUntil: 0, slowPct: 0, burnUntil: 0, burnDps: 0,
      });
      for (let x = b.x; x < b.x + b.size; x++) {
        for (let y = b.y; y < b.y + b.size; y++) {
          const k = this.grid.key(x, y);
          if (k >= 0) this.bldAt[k] = bid;
        }
      }
    };
    for (const b of [...setup.buildings].sort((a, c) => (a.id < c.id ? -1 : a.id > c.id ? 1 : 0))) add(b, false);
    this.total = this.blds.length;
    const tiles = [...setup.walls.tiles].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    if (setup.walls.level > 0) {
      for (const [x, y] of tiles) {
        add({ id: `wall:${x},${y}`, type: "wall", level: setup.walls.level, x, y, size: 1, hp: setup.walls.hp, damage: 0, range10: 0, splash10: 0 }, true);
      }
    }

    for (const t of setup.troops) {
      this.left[t.id] = t.count;
      this.troopDefs.set(t.id, t);
    }
    for (const h of setup.heroes) {
      this.heroLeft.add(h.id);
      this.heroDefs.set(h.id, h);
    }

    // deploy zone: inside the band, never inside the walls' bounding box, never next to a building
    this.deployable = new Uint8Array(this.grid.size);
    let wx0 = Infinity, wy0 = Infinity, wx1 = -Infinity, wy1 = -Infinity;
    for (const [x, y] of tiles) {
      wx0 = Math.min(wx0, x); wy0 = Math.min(wy0, y); wx1 = Math.max(wx1, x); wy1 = Math.max(wy1, y);
    }
    for (let k = 0; k < this.grid.size; k++) {
      const [x, y] = this.grid.xy(k);
      if (x >= wx0 && x <= wx1 && y >= wy0 && y <= wy1) continue;
      let ok = true;
      for (let dx = -1; dx <= 1 && ok; dx++) {
        for (let dy = -1; dy <= 1 && ok; dy++) {
          const n = this.grid.key(x + dx, y + dy);
          if (n >= 0 && this.bldAt[n] >= 0) ok = false;
        }
      }
      if (ok) this.deployable[k] = 1;
    }

    // the village's own heroes wait round the Hero Hall (else the Town Hall)
    const defs = setup.defenders ?? [];
    if (defs.length) {
      const hall = this.blds.find((b) => b.type === "hero_hall") ?? this.blds.find((b) => b.type === "town_hall");
      const spots = this.spotsAround(hall ?? null, defs.length);
      defs.forEach((h, i) => {
        this.defDefs.set(h.id, h);
        const [x, y] = spots[i];
        const u = this.spawn({
          kind: "hero", side: "def", type: h.id, x, y, hp: h.hp, dps: h.dps, heal: h.heal, healRange: h.healRange10 * 10,
          range: h.range10 > 0 ? h.range10 * 10 : MELEE, splash: h.splash10 * 10, wallX: 1,
          speed: pct(SPEED[h.speed], h.speedPct), pref: h.target, explodes: false,
        });
        u.homeX = x;
        u.homeY = y;
        u.abilityReadyAt = abilityFirstTicks(h);
      });
      this.events = []; // the renderer draws the defenders when it loads the battle
    }
  }

  /** Free tile centres round a building, nearest rings first (deterministic order). */
  private spotsAround(b: Bld | null, n: number): [number, number][] {
    const out: [number, number][] = [];
    const x0 = b ? b.x : idiv(this.setup.grid, 2), y0 = b ? b.y : idiv(this.setup.grid, 2), s = b ? b.size : 1;
    for (let r = 1; out.length < n && r < 12; r++) {
      const ring: [number, number][] = [];
      for (let y = y0 - r; y < y0 + s + r; y++) {
        for (let x = x0 - r; x < x0 + s + r; x++) {
          if (x > x0 - r && x < x0 + s + r - 1 && y > y0 - r && y < y0 + s + r - 1) continue; // inside: not this ring
          const k = this.grid.key(x, y);
          if (k < 0 || this.bldAt[k] >= 0) continue;
          ring.push(this.grid.center(k));
        }
      }
      // the side facing the village centre first, then left to right
      const cy = idiv(this.setup.grid * SUB, 2);
      ring.sort((p, q) => Math.abs(p[1] - cy) - Math.abs(q[1] - cy) || p[0] - q[0] || p[1] - q[1]);
      for (const p of ring) if (out.length < n) out.push(p);
    }
    while (out.length < n) out.push([idiv(this.setup.grid * SUB, 2), idiv(this.setup.grid * SUB, 2)]);
    return out;
  }

  // ------------------------------------------------------------------ queries
  remaining(id: string) {
    return this.left[id] ?? 0;
  }
  heroAvailable(id: string) {
    return this.heroLeft.has(id);
  }
  /** The raider's hero (the defender may have a hero with the same id). */
  heroUnit(id: string): Unit | null {
    return this.units.find((u) => u.side === "att" && u.kind === "hero" && u.type === id) ?? null;
  }
  /** The defender's heroes (alive or not). */
  defenderUnits(): Unit[] {
    return this.units.filter((u) => u.side === "def");
  }
  /** Setup of a unit's hero (raider's or defender's). */
  heroDef(u: Unit): HeroSetup | undefined {
    return u.kind !== "hero" ? undefined : u.side === "def" ? this.defDefs.get(u.type) : this.heroDefs.get(u.type);
  }
  canDeployAt(x: number, y: number) {
    const k = this.grid.key(Math.floor(x / SUB), Math.floor(y / SUB));
    return k >= 0 && this.deployable[k] === 1;
  }
  /** Loot-free summary (gold is worked out by the server). */
  result(): BattleResult {
    return {
      stars: this.stars, pct: this.pct, thDestroyed: this.thDestroyed, endTick: this.tick,
      used: { ...this.used }, heroesUsed: [...this.heroesUsed], lootBonusPct: this.lootBonusPct,
      defendersDown: [...this.defendersDown],
    };
  }
  private nothingLeft() {
    return Object.values(this.left).every((n) => n <= 0) && this.heroLeft.size === 0;
  }

  // ------------------------------------------------------------------ inputs
  /** Queue an input; it runs at the start of tick `t` (must not be in the past). */
  input(i: BattleInput) {
    if (i.t < this.tick || this.ended) return false;
    this.inputs.push(i);
    return true;
  }

  private applyInput(i: BattleInput) {
    if (i.a === "end") {
      this.endInput = true;
      return;
    }
    if (i.a === "ability") {
      const u = this.heroUnit(i.id);
      if (u && u.alive && this.abilityReady(u)) this.ability(u);
      return;
    }
    if (!this.canDeployAt(i.x, i.y)) return;
    const x = Math.trunc(i.x), y = Math.trunc(i.y);
    if (i.kind === "troop") {
      const d = this.troopDefs.get(i.id);
      if (!d || (this.left[i.id] ?? 0) <= 0) return;
      this.left[i.id]--;
      this.used[i.id] = (this.used[i.id] ?? 0) + 1;
      this.deployedAny = true;
      this.spawn({
        kind: "troop", side: "att", type: d.id, x, y, hp: d.hp, dps: d.dps, heal: 0, healRange: 0,
        range: d.range10 > 0 ? d.range10 * 10 : MELEE, splash: d.splash10 * 10, wallX: d.wallX,
        speed: SPEED[d.speed], pref: d.target, explodes: d.explodes,
      });
    } else {
      const h = this.heroDefs.get(i.id);
      if (!h || !this.heroLeft.has(i.id)) return;
      this.heroLeft.delete(i.id);
      this.heroesUsed.push(h.id);
      this.deployedAny = true;
      this.spawn({
        kind: "hero", side: "att", type: h.id, x, y, hp: h.hp, dps: h.dps, heal: h.heal, healRange: h.healRange10 * 10,
        range: h.range10 > 0 ? h.range10 * 10 : MELEE, splash: h.splash10 * 10, wallX: 1,
        speed: pct(SPEED[h.speed], h.speedPct), pref: h.target, explodes: false,
      });
      this.units[this.units.length - 1].abilityReadyAt = this.tick + abilityFirstTicks(h);
    }
  }

  private spawn(p: Pick<Unit, "kind" | "side" | "type" | "x" | "y" | "hp" | "dps" | "heal" | "healRange" | "range" | "splash" | "wallX" | "speed" | "pref" | "explodes">) {
    const u: Unit = {
      ...p, uid: this.units.length, maxHp: p.hp, alive: true, target: -1, path: [], blocker: -1,
      cooldown: 0, repathAt: 0, follow: -1, buffUntil: 0, buffPct: 0, untargetableUntil: 0, tauntUntil: 0,
      tauntRadius: 0, reducePct: 0, reflectPct: 0, shield: 0, shieldUntil: 0, hotUntil: 0, hotPerSec: 0,
      dashTo: null, foe: -1, homeX: p.x, homeY: p.y, abilityReadyAt: 0, abilityUses: 0, lastAttack: -100, face: 1,
    };
    this.units.push(u);
    this.events.push({ k: "deploy", uid: u.uid });
    return u;
  }

  // ------------------------------------------------------------------ main loop
  /** Advance one tick. Returns false once the battle is over. */
  step(): boolean {
    if (this.ended) return false;
    this.events = [];
    const now = this.tick;
    const due = this.inputs.filter((i) => i.t === now);
    if (due.length) {
      this.inputs = this.inputs.filter((i) => i.t !== now);
      for (const i of due) this.applyInput(i);
    }

    for (const u of this.units) if (u.alive) this.unitTick(u);
    for (const b of this.blds) if (b.alive) this.buildingTick(b);
    this.projectileTick();
    this.pendingTick();

    this.tick++;
    const anyAlive = this.units.some((u) => u.alive && u.side === "att");
    if (
      this.endInput || this.tick >= BATTLE_TICKS || this.destroyed >= this.total ||
      (this.deployedAny && !anyAlive && this.nothingLeft() && this.pending.length === 0 && this.projectiles.length === 0)
    ) {
      this.ended = true;
      this.events.push({ k: "end" });
    }
    return !this.ended;
  }

  // ------------------------------------------------------------------ units
  private unitTick(u: Unit) {
    const now = this.tick;
    if (u.cooldown > 0) u.cooldown--;
    if (u.shieldUntil && now >= u.shieldUntil) u.shield = 0;
    if (u.hotUntil > now && (now % TPS) === 0) this.healUnit(u, u.hotPerSec);
    // defenders always cast by themselves; raiders only in sims (autoAbility)
    if (u.kind === "hero" && this.abilityReady(u) && (u.side === "def" || this.heroDef(u)?.autoAbility) && this.autoCastWanted(u)) {
      this.ability(u);
    }

    if (u.dashTo) {
      const [tx, ty] = u.dashTo;
      if (this.moveToward(u, tx, ty, 40)) u.dashTo = null;
      return;
    }
    if (u.side === "def") return this.defenderTick(u);
    if (u.pref === "allies") return this.healerTick(u);
    // a defending hero close by (or one using Iron Wall): fight it first
    if (this.fightFoe(u)) return;

    // target
    let t = u.target >= 0 ? this.blds[u.target] : null;
    if (!t || !t.alive) {
      t = this.pickTarget(u);
      u.target = t ? t.bid : -1;
      u.path = [];
      u.blocker = -1;
      if (!t) return;
      this.repath(u, t);
    }

    // a wall in the way?
    if (u.blocker >= 0) {
      const w = this.blds[u.blocker];
      if (!w.alive) {
        u.blocker = -1;
        this.repath(u, t); // the gap may open a shorter way
      } else {
        return this.attack(u, w);
      }
    }

    if (this.inRange(u, t)) return this.attack(u, t);

    if (!u.path.length) {
      if (now >= u.repathAt) {
        this.repath(u, t);
        u.repathAt = now + TPS;
      }
      if (!u.path.length) return;
    }
    const next = u.path[0];
    const nb = this.bldAt[next];
    if (nb >= 0 && this.blds[nb].alive && this.blds[nb].wall && nb !== t.bid) {
      u.blocker = nb;
      return;
    }
    const [tx, ty] = this.grid.center(next);
    if (this.moveToward(u, tx, ty, u.speed)) u.path.shift();
  }

  private healerTick(u: Unit) {
    const now = this.tick;
    // heal the most-hurt ally in range, once a second
    if (u.cooldown === 0) {
      let best: Unit | null = null;
      for (const a of this.units) {
        if (!a.alive || a.side !== u.side || a.uid === u.uid || a.hp >= a.maxHp) continue;
        if (dist(u.x, u.y, a.x, a.y) > u.healRange) continue;
        if (!best || a.maxHp - a.hp > best.maxHp - best.hp || (a.maxHp - a.hp === best.maxHp - best.hp && a.uid < best.uid)) best = a;
      }
      if (best) {
        this.healUnit(best, u.heal);
        u.cooldown = ATTACK_TICKS;
        u.lastAttack = now;
      }
    }
    // follow the nearest ally
    let f = u.follow >= 0 ? this.units[u.follow] : null;
    if (!f || !f.alive || now >= u.repathAt) {
      f = null;
      let bd = Infinity;
      for (const a of this.units) {
        if (!a.alive || a.side !== u.side || a.uid === u.uid || a.pref === "allies") continue;
        const d = dist(u.x, u.y, a.x, a.y);
        if (d < bd) {
          bd = d;
          f = a;
        }
      }
      u.follow = f ? f.uid : -1;
      u.repathAt = now + TPS;
      if (f) u.path = this.grid.route(this.tileOf(u), (k) => this.grid.distTile(k, this.tileOf(f!)) <= 1, (k) => this.passCost(k, -1, u.side)) ?? [];
    }
    if (!f && u.side === "def") return this.walkTo(u, u.homeX, u.homeY);
    if (!f || dist(u.x, u.y, f.x, f.y) <= 150 || !u.path.length) return;
    const next = u.path[0];
    const nb = this.bldAt[next];
    if (nb >= 0 && this.blds[nb].alive) {
      u.path = [];
      return;
    }
    const [tx, ty] = this.grid.center(next);
    if (this.moveToward(u, tx, ty, u.speed)) u.path.shift();
  }

  private tileOf(u: Unit) {
    return this.grid.key(Math.floor(u.x / SUB), Math.floor(u.y / SUB));
  }

  /** Move toward a point; returns true when it got there. */
  private moveToward(u: Unit, tx: number, ty: number, speed: number) {
    const dx = tx - u.x, dy = ty - u.y;
    const d = isqrt(dx * dx + dy * dy);
    if (dx !== 0) u.face = dx < 0 ? -1 : 1;
    if (d <= speed) {
      u.x = tx;
      u.y = ty;
      return true;
    }
    u.x += idiv(dx * speed, d);
    u.y += idiv(dy * speed, d);
    return false;
  }

  private inRange(u: Unit, b: Bld) {
    return distToRect(u.x, u.y, b.x * SUB, b.y * SUB, (b.x + b.size) * SUB, (b.y + b.size) * SUB) <= u.range;
  }

  private distTo(u: Unit, b: Bld) {
    return distToRect(u.x, u.y, b.x * SUB, b.y * SUB, (b.x + b.size) * SUB, (b.y + b.size) * SUB);
  }

  private nearest(u: Unit, ok: (b: Bld) => boolean): Bld | null {
    let best: Bld | null = null;
    let bd = Infinity;
    for (const b of this.blds) {
      if (!b.alive || !ok(b)) continue;
      const d = this.distTo(u, b);
      if (d < bd || (d === bd && best && b.bid < best.bid)) {
          bd = d;
          best = b;
        }
    }
    return best;
  }

  private pickTarget(u: Unit): Bld | null {
    const any = (b: Bld) => !b.wall;
    switch (u.pref) {
      case "walls":
        return this.nearest(u, (b) => b.wall) ?? this.nearest(u, any);
      case "defenses":
        return this.nearest(u, (b) => b.defense) ?? this.nearest(u, any);
      case "gold":
        return this.nearest(u, (b) => b.gold) ?? this.nearest(u, any);
      case "groups": {
        // the building with the most buildings round it (3 tiles), then the nearest
        let best: Bld | null = null;
        let bs = -Infinity;
        for (const b of this.blds) {
          if (!b.alive || b.wall) continue;
          let n = 0;
          for (const o of this.blds) if (o.alive && !o.wall && dist(b.cx, b.cy, o.cx, o.cy) <= 3 * SUB + idiv(o.size * SUB, 2)) n++;
          const score = n * 1000 - idiv(this.distTo(u, b), 10);
          if (score > bs) {
            bs = score;
            best = b;
          }
        }
        return best;
      }
      default:
        return this.nearest(u, any);
    }
  }

  private passCost(k: number, target: number, side: "att" | "def" = "att") {
    const b = this.bldAt[k];
    if (b < 0 || !this.blds[b].alive) return 0;
    if (b === target) return -1;
    if (this.blds[b].wall) return side === "def" ? 0 : WALL_COST; // defenders know the way through their walls
    return -1; // blocked
  }

  // ------------------------------------------------------------------ hero vs unit fights
  /** Enemy units of `u` that can be hit right now. */
  private enemiesOf(u: Unit) {
    const now = this.tick;
    return this.units.filter((o) => o.alive && o.side !== u.side && o.untargetableUntil <= now);
  }

  /** An enemy using Iron Wall with `u` inside its taunt circle (lowest uid wins). */
  private taunter(u: Unit): Unit | null {
    const now = this.tick;
    for (const o of this.units) {
      if (o.alive && o.side !== u.side && o.tauntUntil > now && dist(u.x, u.y, o.x, o.y) <= o.tauntRadius) return o;
    }
    return null;
  }

  /** Nearest enemy to `u` among those within `r` of (cx, cy). */
  private nearestEnemy(u: Unit, cx: number, cy: number, r: number): Unit | null {
    let best: Unit | null = null;
    let bd = Infinity;
    for (const o of this.enemiesOf(u)) {
      if (dist(cx, cy, o.x, o.y) > r) continue;
      const d = dist(u.x, u.y, o.x, o.y);
      if (d < bd) {
        bd = d;
        best = o;
      }
    }
    return best;
  }

  /**
   * Raiders: fight a defending hero that comes close (Giants and Bombers ignore them).
   * Returns true while busy with one.
   */
  private fightFoe(u: Unit): boolean {
    if (this.defDefs.size === 0 || u.explodes || u.pref === "defenses") return false;
    const now = this.tick;
    let f = u.foe >= 0 ? this.units[u.foe] : null;
    if (f && (!f.alive || f.untargetableUntil > now || dist(u.x, u.y, f.x, f.y) > u.range + ENGAGE + SUB)) f = null;
    f = this.taunter(u) ?? f ?? this.nearestEnemy(u, u.x, u.y, u.range + ENGAGE);
    if (!f) {
      if (u.foe >= 0) {
        // back to the buildings: find the way again from here
        u.foe = -1;
        u.path = [];
        u.repathAt = 0;
      }
      return false;
    }
    u.foe = f.uid;
    u.blocker = -1;
    if (dist(u.x, u.y, f.x, f.y) <= u.range + BODY) this.attackUnit(u, f);
    else this.moveToward(u, f.x, f.y, u.speed);
    return true;
  }

  /** Defending heroes: wait at home, fight raiders that come within LEASH of home, then walk back. */
  private defenderTick(u: Unit) {
    if (u.pref === "allies") return this.healerTick(u);
    const now = this.tick;
    let f = u.foe >= 0 ? this.units[u.foe] : null;
    if (f && (!f.alive || f.untargetableUntil > now || dist(u.homeX, u.homeY, f.x, f.y) > LEASH + SUB)) f = null;
    f = this.taunter(u) ?? f ?? this.nearestEnemy(u, u.homeX, u.homeY, LEASH);
    u.foe = f ? f.uid : -1;
    if (!f) return this.walkTo(u, u.homeX, u.homeY);
    if (dist(u.x, u.y, f.x, f.y) <= u.range + BODY) return this.attackUnit(u, f);
    this.walkTo(u, f.x, f.y);
  }

  /** Walk toward a point: straight when close, else round buildings (re-planned every second). */
  private walkTo(u: Unit, tx: number, ty: number) {
    const d = dist(u.x, u.y, tx, ty);
    if (d === 0) return;
    if (d <= 2 * SUB) {
      u.path = [];
      this.moveToward(u, tx, ty, u.speed);
      return;
    }
    if (!u.path.length || this.tick >= u.repathAt) {
      const goal = this.grid.key(Math.floor(tx / SUB), Math.floor(ty / SUB));
      u.path = this.grid.route(this.tileOf(u), (k) => this.grid.distTile(k, goal) <= 1, (k) => this.passCost(k, -1, u.side)) ?? [];
      u.repathAt = this.tick + TPS;
      if (!u.path.length) {
        this.moveToward(u, tx, ty, u.speed);
        return;
      }
    }
    const [cx, cy] = this.grid.center(u.path[0]);
    if (this.moveToward(u, cx, cy, u.speed)) u.path.shift();
  }

  /** One hit on an enemy unit (melee) or a shot at it (ranged; the defender's splash hits the ground). */
  private attackUnit(u: Unit, f: Unit) {
    if (u.cooldown > 0) return;
    u.cooldown = ATTACK_TICKS;
    u.lastAttack = this.tick;
    u.face = f.x < u.x ? -1 : 1;
    const dmg = u.buffUntil > this.tick ? pct(u.dps, u.buffPct) : u.dps;
    if (dmg <= 0) return;
    if (u.range > MELEE) {
      const ground = u.side === "def" && u.splash > 0;
      const d = dist(u.x, u.y, f.x, f.y);
      const p = this.addProjectile(u.splash > 0 ? "magic" : "arrow", u.x, u.y - 30, f.x, f.y, Math.max(1, Math.ceil(d / 110)),
        u.side, ground ? -1 : f.uid, dmg, ground ? u.splash : 0, 1);
      p.vsUnit = true;
      p.fromUid = u.uid;
      this.events.push({ k: "shot", pid: p.pid });
    } else {
      this.damageUnit(f, dmg, -1, u.uid);
    }
  }

  private repath(u: Unit, t: Bld) {
    const x0 = t.x * SUB, y0 = t.y * SUB, x1 = (t.x + t.size) * SUB, y1 = (t.y + t.size) * SUB;
    const goal = (k: number) => {
      const b = this.bldAt[k];
      if (b >= 0 && this.blds[b].alive) return false; // can't stand on a building or wall
      const [cx, cy] = this.grid.center(k);
      return distToRect(cx, cy, x0, y0, x1, y1) <= u.range;
    };
    const start = this.tileOf(u);
    const path = this.grid.route(start, goal, (k) => this.passCost(k, t.bid));
    // already on a good tile but not quite in range: step to its centre
    u.path = path && path.length === 0 && !this.inRange(u, t) ? [start] : path ?? [];
  }

  private attack(u: Unit, b: Bld) {
    if (u.cooldown > 0) return;
    u.cooldown = ATTACK_TICKS;
    u.lastAttack = this.tick;
    u.face = b.cx < u.x ? -1 : 1;
    const now = this.tick;
    let dmg = u.buffUntil > now ? pct(u.dps, u.buffPct) : u.dps;

    if (u.explodes) {
      // blast: big damage to walls (×wallX), normal damage to buildings, and the bomber is gone
      const r = Math.max(u.splash, SUB);
      for (const o of this.blds) {
        if (!o.alive) continue;
        if (distToRect(b.cx, b.cy, o.x * SUB, o.y * SUB, (o.x + o.size) * SUB, (o.y + o.size) * SUB) > r) continue;
        this.damageBld(o, o.wall ? dmg * u.wallX : dmg);
      }
      this.events.push({ k: "boom", x: b.cx, y: b.cy, r, big: true });
      this.killUnit(u);
      return;
    }
    if (b.wall) dmg *= u.wallX;
    if (u.range > MELEE) {
      const kind: Proj = u.splash > 0 ? "magic" : "arrow";
      const d = dist(u.x, u.y, b.cx, b.cy);
      const p = this.addProjectile(kind, u.x, u.y - 30, b.cx, b.cy, Math.max(1, Math.ceil(d / 110)), "att", b.bid, dmg, u.splash, u.wallX);
      this.events.push({ k: "shot", pid: p.pid });
    } else {
      this.events.push({ k: "swing", uid: u.uid, bid: b.bid });
      this.damageBld(b, dmg);
    }
  }

  private addProjectile(kind: Proj, fx: number, fy: number, tx: number, ty: number, ticks: number, side: "def" | "att", target: number, dmg: number, splash: number, wallX: number) {
    const p: Projectile = {
      pid: this.nextPid++, kind, fromX: fx, fromY: fy, toX: tx, toY: ty, t0: this.tick,
      impact: this.tick + ticks, side, target, vsUnit: side === "def", dmg, splash, wallX, from: -1, fromUid: -1,
    };
    this.projectiles.push(p);
    return p;
  }

  // ------------------------------------------------------------------ buildings
  private buildingTick(b: Bld) {
    const now = this.tick;
    if (b.burnUntil > now && now % TPS === 0) this.damageBld(b, b.burnDps);
    if (!b.defense || !b.alive) return;
    if (b.cooldown > 0) {
      b.cooldown--;
      return;
    }
    // Iron Wall taunt beats everything; else keep the target while it is in range; else nearest.
    // Ranges count from the footprint's edge, like the attackers' ranges.
    const reach = (u: Unit) => distToRect(u.x, u.y, b.x * SUB, b.y * SUB, (b.x + b.size) * SUB, (b.y + b.size) * SUB);
    let t: Unit | null = null;
    for (const u of this.units) {
      if (u.alive && u.side === "att" && u.tauntUntil > now && reach(u) <= u.tauntRadius) {
        t = u;
        break;
      }
    }
    if (!t) {
      const cur = b.target >= 0 ? this.units[b.target] : null;
      if (cur && cur.alive && cur.side === "att" && cur.untargetableUntil <= now && reach(cur) <= b.range) t = cur;
    }
    if (!t) {
      let bd = Infinity;
      for (const u of this.units) {
        if (!u.alive || u.side !== "att" || u.untargetableUntil > now) continue;
        const d = reach(u);
        if (d <= b.range && d < bd) {
          bd = d;
          t = u;
        }
      }
    }
    b.target = t ? t.uid : -1;
    if (!t) return;
    const def = DEFENSE[b.type];
    const interval = b.slowUntil > now ? idiv(def.interval * 100, 100 - b.slowPct) : def.interval;
    b.cooldown = interval;
    const dmg = Math.max(1, idiv(b.damage * def.interval, TPS));
    const d = dist(b.cx, b.cy, t.x, t.y);
    const ticks = Math.max(1, Math.ceil(d / def.speed));
    const p = this.addProjectile(def.proj, b.cx, b.cy - 60, t.x, t.y, ticks, "def", def.proj === "bomb" ? -1 : t.uid, dmg, b.splash, 1);
    p.from = b.bid;
    this.events.push({ k: "shot", pid: p.pid });
  }

  private damageBld(b: Bld, dmg: number) {
    if (!b.alive || dmg <= 0) return;
    b.hp -= dmg;
    this.events.push({ k: "hitBld", bid: b.bid, dmg });
    if (b.hp <= 0) {
      b.hp = 0;
      b.alive = false;
      this.events.push({ k: "bldDown", bid: b.bid });
      if (!b.wall) {
        this.destroyed++;
        if (b.type === "town_hall") this.thDestroyed = true;
        const p = idiv(this.destroyed * 100, this.total);
        this.pct = this.destroyed >= this.total ? 100 : Math.min(99, p);
        const s = (this.pct >= 50 ? 1 : 0) + (this.thDestroyed ? 1 : 0) + (this.pct >= 100 ? 1 : 0);
        if (s > this.stars) {
          this.stars = s;
          this.events.push({ k: "star", stars: s });
        }
      } else {
        // a gap: units waiting at walls look for a better way
        for (const u of this.units) if (u.alive && u.blocker >= 0) u.repathAt = 0;
      }
    }
  }

  // ------------------------------------------------------------------ projectiles
  private projectileTick() {
    const now = this.tick;
    for (let i = 0; i < this.projectiles.length; ) {
      const p = this.projectiles[i];
      if (p.impact > now) {
        i++;
        continue;
      }
      this.projectiles.splice(i, 1);
      if (p.vsUnit) {
        if (p.target >= 0) {
          const u = this.units[p.target];
          if (u.alive) this.damageUnit(u, p.dmg, p.from, p.fromUid);
        } else {
          this.events.push({ k: "boom", x: p.toX, y: p.toY, r: p.splash, big: false });
          for (const u of this.units) {
            if (u.alive && u.side !== p.side && dist(p.toX, p.toY, u.x, u.y) <= p.splash) this.damageUnit(u, p.dmg, p.from, p.fromUid);
          }
        }
      } else {
        const b = this.blds[p.target];
        if (p.splash > 0) {
          for (const o of this.blds) {
            if (o.alive && distToRect(p.toX, p.toY, o.x * SUB, o.y * SUB, (o.x + o.size) * SUB, (o.y + o.size) * SUB) <= p.splash) {
              this.damageBld(o, p.dmg);
            }
          }
        } else if (b?.alive) {
          this.damageBld(b, p.dmg);
        }
      }
    }
  }

  private damageUnit(u: Unit, dmg: number, fromBid: number, fromUid = -1) {
    const now = this.tick;
    let d = u.tauntUntil > now ? idiv(dmg * (100 - u.reducePct), 100) : dmg;
    if (u.tauntUntil > now && u.reflectPct > 0) {
      if (fromBid >= 0) this.damageBld(this.blds[fromBid], idiv(dmg * u.reflectPct, 100));
      else if (fromUid >= 0 && this.units[fromUid].alive) this.damageUnit(this.units[fromUid], idiv(dmg * u.reflectPct, 100), -1);
    }
    if (u.shield > 0) {
      const s = Math.min(u.shield, d);
      u.shield -= s;
      d -= s;
    }
    if (d <= 0) return;
    u.hp -= d;
    this.events.push({ k: "hitUnit", uid: u.uid, dmg: d });
    if (u.hp <= 0) this.killUnit(u);
  }

  private killUnit(u: Unit) {
    u.hp = 0;
    u.alive = false;
    u.path = [];
    this.events.push({ k: "unitDie", uid: u.uid });
    if (u.kind === "troop") this.dead.push(u);
    if (u.side === "def") this.defendersDown.push(u.type);
  }

  private healUnit(u: Unit, amt: number) {
    if (!u.alive || amt <= 0 || u.hp >= u.maxHp) return;
    const h = Math.min(amt, u.maxHp - u.hp);
    u.hp += h;
    this.events.push({ k: "heal", uid: u.uid, amt: h });
  }

  // ------------------------------------------------------------------ abilities
  /** Is this hero's ability off cooldown? */
  abilityReady(u: Unit) {
    return u.kind === "hero" && u.alive && this.tick >= u.abilityReadyAt;
  }

  /** Ticks until the ability is ready again (0 = ready). */
  abilityWait(u: Unit) {
    return Math.max(0, u.abilityReadyAt - this.tick);
  }

  /** Auto-cast (defending heroes): only when it would do something. */
  private autoCastWanted(u: Unit) {
    if (u.pref === "allies") {
      const r = (this.heroDef(u)?.ability.radius_tiles ?? 4) * SUB;
      return this.units.some((o) => o.alive && o.side === u.side && o.hp < o.maxHp && dist(u.x, u.y, o.x, o.y) <= r);
    }
    if (u.side === "def") return this.enemiesOf(u).some((o) => dist(u.x, u.y, o.x, o.y) <= DEF_CAST_RANGE);
    return this.blds.some((b) => b.alive && !b.wall && this.distTo(u, b) <= AUTO_CAST_RANGE);
  }

  private ability(u: Unit) {
    const h = this.heroDef(u);
    if (!h) return;
    u.abilityReadyAt = this.tick + abilityCooldownTicks(h);
    u.abilityUses++;
    if (u.side === "def") return this.defAbility(u, h);
    const a = h.ability;
    const pw = (v: number | undefined) => pct(v ?? 0, h.powerPct);
    const now = this.tick;
    const near = (r: number, ok: (b: Bld) => boolean) =>
      this.blds
        .filter((b) => b.alive && ok(b) && this.distTo(u, b) <= r)
        .sort((p, q) => this.distTo(u, p) - this.distTo(u, q) || p.bid - q.bid);

    switch (u.type) {
      case "hemanshu": {
        // Rage Slash: big hit on 1 (3★: 2) targets + rage buff for allies around
        const targets = near(3 * SUB, (b) => !b.wall).slice(0, a.targets ?? 1);
        for (const b of targets) this.damageBld(b, pw(a.damage));
        const r = (a.buff_radius_tiles ?? 3) * SUB;
        for (const o of this.units) {
          if (o.alive && o.side === u.side && dist(u.x, u.y, o.x, o.y) <= r) {
            o.buffUntil = now + (a.buff_seconds ?? 5) * TPS;
            o.buffPct = a.buff_pct ?? 30;
          }
        }
        this.events.push({ k: "ability", uid: u.uid, name: "rage_slash", x: u.x, y: u.y, r, bids: targets.map((b) => b.bid) });
        break;
      }
      case "shailendra": {
        // Iron Wall: defenses round him must shoot him; he takes less damage (5★: reflects some)
        u.tauntUntil = now + (a.seconds ?? 6) * TPS;
        u.tauntRadius = (a.taunt_radius_tiles ?? 6) * SUB;
        u.reducePct = a.damage_reduction_pct ?? 50;
        u.reflectPct = a.reflect_pct ?? 0;
        this.events.push({ k: "ability", uid: u.uid, name: "iron_wall", x: u.x, y: u.y, r: u.tauntRadius, bids: [] });
        break;
      }
      case "aarya": {
        // Arrow Rain: damage up to N buildings in range (5★: slows those defenses)
        const r = (a.radius_tiles ?? 6) * SUB;
        const targets = near(r, (b) => !b.wall).slice(0, a.max_targets ?? 5);
        for (const b of targets) {
          this.damageBld(b, pw(a.damage));
          if (a.slow_pct && b.defense) {
            b.slowUntil = now + (a.slow_seconds ?? 4) * TPS;
            b.slowPct = a.slow_pct;
          }
        }
        this.events.push({ k: "ability", uid: u.uid, name: "arrow_rain", x: u.x, y: u.y, r, bids: targets.map((b) => b.bid) });
        break;
      }
      case "subhash": {
        // Gold Heist: dash to the nearest gold building, untargetable; extra loot
        const golds = this.blds
          .filter((b) => b.alive && b.gold)
          .sort((p, q) => this.distTo(u, p) - this.distTo(u, q) || p.bid - q.bid)
          .slice(0, a.targets ?? 1);
        const first = golds[0];
        if (first) {
          const k = this.grid.route(this.tileOf(u), (t) => {
            const [cx, cy] = this.grid.center(t);
            return distToRect(cx, cy, first.x * SUB, first.y * SUB, (first.x + first.size) * SUB, (first.y + first.size) * SUB) <= MELEE && this.bldAt[t] < 0;
          }, () => 0);
          const end = k && k.length ? this.grid.center(k[k.length - 1]) : ([first.cx, first.cy + idiv(first.size * SUB, 2) + 50] as [number, number]);
          u.dashTo = end;
          u.target = first.bid;
          u.path = [];
          u.blocker = -1;
        }
        u.untargetableUntil = now + (a.untargetable_seconds ?? 3) * TPS;
        // the bonus does not stack across uses: the best heist counts
        this.lootBonusPct = Math.max(this.lootBonusPct, (a.loot_bonus_pct ?? 20) * Math.max(1, golds.length));
        this.events.push({ k: "ability", uid: u.uid, name: "gold_heist", x: u.x, y: u.y, r: 0, bids: golds.map((b) => b.bid) });
        break;
      }
      case "nirmal": {
        // Meteor: warning circle, then splash damage (3★ twice, 5★ burning ground)
        const t = (u.target >= 0 && this.blds[u.target].alive ? this.blds[u.target] : null) ?? near(8 * SUB, (b) => !b.wall)[0];
        const x = t ? t.cx : u.x, y = t ? t.cy : u.y;
        const r = (a.radius_tiles ?? 2) * SUB;
        const delay = (a.delay_seconds ?? 1) * TPS;
        for (let i = 0; i < (a.hits ?? 1); i++) {
          const at = now + delay + i * TPS;
          this.pending.push({ at, kind: "meteor", side: "att", x, y, r, dmg: pw(a.damage), burnDps: i === 0 ? (a.burn_dps ?? 0) : 0, burnSecs: a.burn_seconds ?? 0 });
          this.events.push({ k: "meteorWarn", x, y, r, at });
        }
        this.events.push({ k: "ability", uid: u.uid, name: "meteor", x, y, r, bids: [] });
        break;
      }
      case "kanishka": {
        // Healing Bloom: heal-over-time (3★ + shield, 5★ revives one fallen troop)
        const r = (a.radius_tiles ?? 4) * SUB;
        const secs = a.seconds ?? 5;
        const perSec = idiv(pw(a.heal_total ?? 800), secs);
        if (a.revives) {
          const d = this.dead.pop();
          if (d) {
            d.alive = true;
            d.hp = d.maxHp;
            d.x = u.x;
            d.y = u.y;
            d.target = -1;
            d.path = [];
            d.blocker = -1;
            this.events.push({ k: "revive", uid: d.uid });
          }
        }
        for (const o of this.units) {
          if (!o.alive || o.side !== u.side || dist(u.x, u.y, o.x, o.y) > r) continue;
          o.hotUntil = now + secs * TPS;
          o.hotPerSec = perSec;
          if (a.shield_hp) {
            o.shield = pw(a.shield_hp);
            o.shieldUntil = now + (a.shield_seconds ?? 5) * TPS;
          }
        }
        this.events.push({ k: "ability", uid: u.uid, name: "healing_bloom", x: u.x, y: u.y, r, bids: [] });
        break;
      }
    }
  }

  /**
   * A defending hero's ability: the same six abilities, aimed at the raiders.
   * Rage Slash / Arrow Rain / Meteor hit units, Iron Wall pulls raiders onto Shailendra,
   * Gold Heist is a dash at the nearest raider (no loot), Healing Bloom heals the other defenders.
   */
  private defAbility(u: Unit, h: HeroSetup) {
    const a = h.ability;
    const pw = (v: number | undefined) => pct(v ?? 0, h.powerPct);
    const now = this.tick;
    const foes = (r: number) =>
      this.enemiesOf(u)
        .filter((o) => dist(u.x, u.y, o.x, o.y) <= r)
        .sort((p, q) => dist(u.x, u.y, p.x, p.y) - dist(u.x, u.y, q.x, q.y) || p.uid - q.uid);
    switch (u.type) {
      case "hemanshu": {
        const targets = foes(3 * SUB).slice(0, a.targets ?? 1);
        for (const o of targets) this.damageUnit(o, pw(a.damage), -1, u.uid);
        const r = (a.buff_radius_tiles ?? 3) * SUB;
        for (const o of this.units) {
          if (o.alive && o.side === u.side && dist(u.x, u.y, o.x, o.y) <= r) {
            o.buffUntil = now + (a.buff_seconds ?? 5) * TPS;
            o.buffPct = a.buff_pct ?? 30;
          }
        }
        this.events.push({ k: "ability", uid: u.uid, name: "rage_slash", x: u.x, y: u.y, r, bids: [], uids: targets.map((o) => o.uid) });
        break;
      }
      case "shailendra": {
        u.tauntUntil = now + (a.seconds ?? 6) * TPS;
        u.tauntRadius = (a.taunt_radius_tiles ?? 6) * SUB;
        u.reducePct = a.damage_reduction_pct ?? 50;
        u.reflectPct = a.reflect_pct ?? 0;
        this.events.push({ k: "ability", uid: u.uid, name: "iron_wall", x: u.x, y: u.y, r: u.tauntRadius, bids: [] });
        break;
      }
      case "aarya": {
        const r = (a.radius_tiles ?? 6) * SUB;
        const targets = foes(r).slice(0, a.max_targets ?? 5);
        for (const o of targets) this.damageUnit(o, pw(a.damage), -1, u.uid);
        this.events.push({ k: "ability", uid: u.uid, name: "arrow_rain", x: u.x, y: u.y, r, bids: [], uids: targets.map((o) => o.uid) });
        break;
      }
      case "subhash": {
        const t = foes(LEASH)[0];
        if (t) {
          u.dashTo = [t.x, t.y];
          u.foe = t.uid;
          u.path = [];
        }
        u.untargetableUntil = now + (a.untargetable_seconds ?? 3) * TPS;
        this.events.push({ k: "ability", uid: u.uid, name: "gold_heist", x: u.x, y: u.y, r: 0, bids: [] });
        break;
      }
      case "nirmal": {
        const f = u.foe >= 0 && this.units[u.foe].alive ? this.units[u.foe] : foes(8 * SUB)[0];
        const x = f ? f.x : u.x, y = f ? f.y : u.y;
        const r = (a.radius_tiles ?? 2) * SUB;
        const delay = (a.delay_seconds ?? 1) * TPS;
        for (let i = 0; i < (a.hits ?? 1); i++) {
          const at = now + delay + i * TPS;
          this.pending.push({ at, kind: "meteor", side: "def", x, y, r, dmg: pw(a.damage), burnDps: 0, burnSecs: 0 });
          this.events.push({ k: "meteorWarn", x, y, r, at });
        }
        this.events.push({ k: "ability", uid: u.uid, name: "meteor", x, y, r, bids: [] });
        break;
      }
      case "kanishka": {
        const r = (a.radius_tiles ?? 4) * SUB;
        const secs = a.seconds ?? 5;
        const perSec = idiv(pct(a.heal_total ?? 800, h.powerPct), secs);
        for (const o of this.units) {
          if (!o.alive || o.side !== u.side || dist(u.x, u.y, o.x, o.y) > r) continue;
          o.hotUntil = now + secs * TPS;
          o.hotPerSec = perSec;
          if (a.shield_hp) {
            o.shield = pct(a.shield_hp, h.powerPct);
            o.shieldUntil = now + (a.shield_seconds ?? 5) * TPS;
          }
        }
        this.events.push({ k: "ability", uid: u.uid, name: "healing_bloom", x: u.x, y: u.y, r, bids: [] });
        break;
      }
    }
  }

  private pendingTick() {
    const now = this.tick;
    for (let i = 0; i < this.pending.length; ) {
      const p = this.pending[i];
      if (p.at > now) {
        i++;
        continue;
      }
      this.pending.splice(i, 1);
      this.events.push({ k: "boom", x: p.x, y: p.y, r: p.r, big: true });
      if (p.side === "def") {
        for (const u of this.units) if (u.alive && u.side === "att" && dist(p.x, p.y, u.x, u.y) <= p.r) this.damageUnit(u, p.dmg, -1);
        continue;
      }
      for (const b of this.blds) {
        if (!b.alive || distToRect(p.x, p.y, b.x * SUB, b.y * SUB, (b.x + b.size) * SUB, (b.y + b.size) * SUB) > p.r) continue;
        this.damageBld(b, p.dmg);
        if (p.burnDps > 0) {
          b.burnUntil = now + p.burnSecs * TPS;
          b.burnDps = p.burnDps;
        }
      }
    }
  }

  /** Random integer in [0, n) from the battle's seed (kept for future use, e.g. tie-breaks). */
  roll(n: number) {
    return this.rand() % n;
  }
}

/** Run a whole battle from its inputs (used for verification and replays). */
export function simulate(setup: BattleSetup, inputs: BattleInput[]): BattleResult {
  const b = new Battle(setup);
  for (const i of [...inputs].sort((p, q) => p.t - q.t)) b.input(i);
  while (b.step()) {
    /* run to the end */
  }
  return b.result();
}

/** Auto-cast fires when a building is this close (6 tiles). */
const AUTO_CAST_RANGE = 6 * SUB;
/** Defenders cast when a raider is this close (4 tiles). */
const DEF_CAST_RANGE = 4 * SUB;
/** Defenders chase raiders up to 8 tiles from where they wait. */
const LEASH = 8 * SUB;
/** Raiders turn on a defending hero this far beyond their own range. */
const ENGAGE = 150;
/** Half a body: "in range" of a unit. */
const BODY = 30;

export const abilityCooldownTicks = (h: HeroSetup) => Math.max(1, Math.trunc(h.cooldownTicks ?? ABILITY_COOLDOWN_S * TPS));
export const abilityFirstTicks = (h: HeroSetup) => Math.max(0, Math.trunc(h.firstTicks ?? ABILITY_FIRST_S * TPS));
