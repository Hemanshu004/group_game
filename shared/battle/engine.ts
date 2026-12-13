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
  target: number; // uid (def) or bid (att), -1 = ground splash
  dmg: number;
  splash: number;
  wallX: number;
  /** Defense that fired it (def side), for Iron Wall reflect. */
  from: number;
}

interface Pending {
  at: number;
  kind: "meteor";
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
  }

  // ------------------------------------------------------------------ queries
  remaining(id: string) {
    return this.left[id] ?? 0;
  }
  heroAvailable(id: string) {
    return this.heroLeft.has(id);
  }
  heroUnit(id: string): Unit | null {
    return this.units.find((u) => u.kind === "hero" && u.type === id) ?? null;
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
      this.spawn({
        kind: "troop", type: d.id, x, y, hp: d.hp, dps: d.dps, heal: 0, healRange: 0,
        range: d.range10 > 0 ? d.range10 * 10 : MELEE, splash: d.splash10 * 10, wallX: d.wallX,
        speed: SPEED[d.speed], pref: d.target, explodes: d.explodes,
      });
    } else {
      const h = this.heroDefs.get(i.id);
      if (!h || !this.heroLeft.has(i.id)) return;
      this.heroLeft.delete(i.id);
      this.heroesUsed.push(h.id);
      this.spawn({
        kind: "hero", type: h.id, x, y, hp: h.hp, dps: h.dps, heal: h.heal, healRange: h.healRange10 * 10,
        range: h.range10 > 0 ? h.range10 * 10 : MELEE, splash: h.splash10 * 10, wallX: 1,
        speed: pct(SPEED[h.speed], h.speedPct), pref: h.target, explodes: false,
      });
      this.units[this.units.length - 1].abilityReadyAt = this.tick + abilityFirstTicks(h);
    }
  }

  private spawn(p: Pick<Unit, "kind" | "type" | "x" | "y" | "hp" | "dps" | "heal" | "healRange" | "range" | "splash" | "wallX" | "speed" | "pref" | "explodes">) {
    const u: Unit = {
      ...p, uid: this.units.length, maxHp: p.hp, alive: true, target: -1, path: [], blocker: -1,
      cooldown: 0, repathAt: 0, follow: -1, buffUntil: 0, buffPct: 0, untargetableUntil: 0, tauntUntil: 0,
      tauntRadius: 0, reducePct: 0, reflectPct: 0, shield: 0, shieldUntil: 0, hotUntil: 0, hotPerSec: 0,
      dashTo: null, abilityReadyAt: 0, abilityUses: 0, lastAttack: -100, face: 1,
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
    const anyAlive = this.units.some((u) => u.alive);
    if (
      this.endInput || this.tick >= BATTLE_TICKS || this.destroyed >= this.total ||
      (this.units.length > 0 && !anyAlive && this.nothingLeft() && this.pending.length === 0 && this.projectiles.length === 0)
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
    if (u.kind === "hero" && this.abilityReady(u) && this.heroDefs.get(u.type)?.autoAbility && this.autoCastWanted(u)) {
      this.ability(u);
    }

    if (u.dashTo) {
      const [tx, ty] = u.dashTo;
      if (this.moveToward(u, tx, ty, 40)) u.dashTo = null;
      return;
    }
    if (u.pref === "allies") return this.healerTick(u);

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
        if (!a.alive || a.uid === u.uid || a.hp >= a.maxHp) continue;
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
        if (!a.alive || a.uid === u.uid || a.pref === "allies") continue;
        const d = dist(u.x, u.y, a.x, a.y);
        if (d < bd) {
          bd = d;
          f = a;
        }
      }
      u.follow = f ? f.uid : -1;
      u.repathAt = now + TPS;
      if (f) u.path = this.grid.route(this.tileOf(u), (k) => this.grid.distTile(k, this.tileOf(f!)) <= 1, (k) => this.passCost(k, -1)) ?? [];
    }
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

  private passCost(k: number, target: number) {
    const b = this.bldAt[k];
    if (b < 0 || !this.blds[b].alive) return 0;
    if (b === target) return -1;
    return this.blds[b].wall ? WALL_COST : -1; // -1 = blocked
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
      impact: this.tick + ticks, side, target, dmg, splash, wallX, from: -1,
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
      if (u.alive && u.tauntUntil > now && reach(u) <= u.tauntRadius) {
        t = u;
        break;
      }
    }
    if (!t) {
      const cur = b.target >= 0 ? this.units[b.target] : null;
      if (cur && cur.alive && cur.untargetableUntil <= now && reach(cur) <= b.range) t = cur;
    }
    if (!t) {
      let bd = Infinity;
      for (const u of this.units) {
        if (!u.alive || u.untargetableUntil > now) continue;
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
      if (p.side === "def") {
        if (p.target >= 0) {
          const u = this.units[p.target];
          if (u.alive) this.damageUnit(u, p.dmg, p.from);
        } else {
          this.events.push({ k: "boom", x: p.toX, y: p.toY, r: p.splash, big: false });
          for (const u of this.units) if (u.alive && dist(p.toX, p.toY, u.x, u.y) <= p.splash) this.damageUnit(u, p.dmg, p.from);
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

  private damageUnit(u: Unit, dmg: number, fromBid: number) {
    const now = this.tick;
    let d = u.tauntUntil > now ? idiv(dmg * (100 - u.reducePct), 100) : dmg;
    if (u.tauntUntil > now && u.reflectPct > 0 && fromBid >= 0) this.damageBld(this.blds[fromBid], idiv(dmg * u.reflectPct, 100));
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
      const r = (this.heroDefs.get(u.type)?.ability.radius_tiles ?? 4) * SUB;
      return this.units.some((o) => o.alive && o.hp < o.maxHp && dist(u.x, u.y, o.x, o.y) <= r);
    }
    return this.blds.some((b) => b.alive && !b.wall && this.distTo(u, b) <= AUTO_CAST_RANGE);
  }

  private ability(u: Unit) {
    const h = this.heroDefs.get(u.type);
    if (!h) return;
    u.abilityReadyAt = this.tick + abilityCooldownTicks(h);
    u.abilityUses++;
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
          if (o.alive && dist(u.x, u.y, o.x, o.y) <= r) {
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
          this.pending.push({ at, kind: "meteor", x, y, r, dmg: pw(a.damage), burnDps: i === 0 ? (a.burn_dps ?? 0) : 0, burnSecs: a.burn_seconds ?? 0 });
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
          if (!o.alive || dist(u.x, u.y, o.x, o.y) > r) continue;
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

/** Default ability timing (character_defs.ability_cooldown_seconds / ability_first_seconds). */
export const ABILITY_COOLDOWN_S = 40;
export const ABILITY_FIRST_S = 5;
/** Auto-cast fires when a building is this close (6 tiles). */
const AUTO_CAST_RANGE = 6 * SUB;

export const abilityCooldownTicks = (h: HeroSetup) => Math.max(1, Math.trunc(h.cooldownTicks ?? ABILITY_COOLDOWN_S * TPS));
export const abilityFirstTicks = (h: HeroSetup) => Math.max(0, Math.trunc(h.firstTicks ?? ABILITY_FIRST_S * TPS));
