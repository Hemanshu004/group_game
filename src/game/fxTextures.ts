import type Phaser from "phaser";

/**
 * Small effect textures made once with a canvas (shared by every scene):
 * - fx-soft:  a soft white dot (smoke, glow, motes; tint it)
 * - fx-ring:  a soft golden glow ring for under a hero's feet
 * - fx-cloud: a soft blob cluster for drifting cloud shadows
 * - fx-chunk: a little broken stone (debris; tint it)
 * - fx-confetti: a white paper strip (tint it)
 */
export const FX = { soft: "fx-soft", ring: "fx-ring", cloud: "fx-cloud", chunk: "fx-chunk", confetti: "fx-confetti" } as const;

export function ensureFxTextures(scene: Phaser.Scene) {
  const tm = scene.textures;
  const make = (key: string, w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) => {
    if (tm.exists(key)) return;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    draw(canvas.getContext("2d")!);
    tm.addCanvas(key, canvas);
  };

  make(FX.soft, 64, 64, (c) => {
    const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.45, "rgba(255,255,255,0.55)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    c.fillStyle = g;
    c.fillRect(0, 0, 64, 64);
  });

  make(FX.ring, 128, 64, (c) => {
    c.setTransform(1, 0, 0, 0.5, 0, 0);
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, "rgba(255,236,140,0.25)");
    g.addColorStop(0.62, "rgba(255,214,80,0.55)");
    g.addColorStop(0.8, "rgba(255,246,190,0.75)");
    g.addColorStop(1, "rgba(255,214,80,0)");
    c.fillStyle = g;
    c.beginPath();
    c.arc(64, 64, 64, 0, Math.PI * 2);
    c.fill();
  });

  make(FX.cloud, 320, 180, (c) => {
    const blobs: [number, number, number][] = [[90, 95, 70], [160, 80, 80], [235, 100, 65], [130, 120, 55], [200, 125, 55]];
    for (const [x, y, r] of blobs) {
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, "rgba(20,40,30,0.55)");
      g.addColorStop(1, "rgba(20,40,30,0)");
      c.fillStyle = g;
      c.fillRect(0, 0, 320, 180);
    }
  });

  make(FX.chunk, 12, 10, (c) => {
    c.fillStyle = "#e7e5e4";
    c.strokeStyle = "rgba(40,30,20,0.55)";
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(1, 6);
    c.lineTo(4, 1);
    c.lineTo(10, 2);
    c.lineTo(11, 7);
    c.lineTo(6, 9);
    c.closePath();
    c.fill();
    c.stroke();
  });

  make(FX.confetti, 8, 14, (c) => {
    c.fillStyle = "#ffffff";
    c.fillRect(0, 0, 8, 14);
  });
}
