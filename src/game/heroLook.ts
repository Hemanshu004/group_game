import type Phaser from "phaser";
import type { HeroLook } from "@/lib/game/progression";

/**
 * Apply a skin to a hero sprite: colour tint, glow (WebGL only) and an emoji badge.
 * Call after the sprite is scaled. Returns the badge (move/tween/destroy it with the sprite).
 */
export function dressHero(
  scene: Phaser.Scene,
  img: Phaser.GameObjects.Image,
  look: HeroLook | null | undefined,
  originY = 0.93,
): Phaser.GameObjects.Text | null {
  if (!look) return null;
  if (look.tint !== null) img.setTint(look.tint);
  if (look.glow !== null) img.preFX?.addGlow(look.glow, 3, 0, false, 0.1, 10);
  if (!look.badge) return null;
  const h = img.displayHeight;
  const size = Math.max(14, Math.round(h * 0.2));
  return scene.add
    .text(img.x + img.displayWidth * 0.26, img.y - h * originY + size * 0.45, look.badge, { fontSize: `${size}px` })
    .setOrigin(0.5)
    .setDepth(img.depth + 1);
}
