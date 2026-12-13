import * as Phaser from "phaser";

/**
 * Drag to pan, pinch / mouse-wheel to zoom. `moved` tells tap handlers
 * whether the current gesture was a drag (so we don't select on drag).
 */
export class CameraControls {
  moved = false;
  private start = { x: 0, y: 0 };
  private camStart = { x: 0, y: 0 };
  private pinchDist = 0;
  private pinchZoom = 1;

  constructor(
    private scene: Phaser.Scene,
    private minZoom = 0.4,
    private maxZoom = 2,
  ) {
    const input = scene.input;
    const cam = scene.cameras.main;

    input.on("pointerdown", (p: Phaser.Input.Pointer) => {
      if (this.touching().length === 1) {
        this.moved = false;
        this.start = { x: p.x, y: p.y };
        this.camStart = { x: cam.scrollX, y: cam.scrollY };
      }
    });

    input.on("pointermove", (p: Phaser.Input.Pointer) => {
      const active = this.touching();
      if (active.length >= 2) {
        const [a, b] = active;
        const d = Phaser.Math.Distance.Between(a.x, a.y, b.x, b.y);
        if (!this.pinchDist) {
          this.pinchDist = d;
          this.pinchZoom = cam.zoom;
        } else {
          this.setZoom((this.pinchZoom * d) / this.pinchDist);
        }
        this.moved = true;
        return;
      }
      if (!p.isDown) return;
      const dx = p.x - this.start.x;
      const dy = p.y - this.start.y;
      if (!this.moved && Math.hypot(dx, dy) < 8) return;
      this.moved = true;
      cam.scrollX = this.camStart.x - dx / cam.zoom;
      cam.scrollY = this.camStart.y - dy / cam.zoom;
    });

    input.on("pointerup", () => {
      if (this.touching().length < 2) this.pinchDist = 0;
      if (this.touching().length === 1) {
        // one finger left after a pinch: restart the drag from here
        const p = this.touching()[0];
        this.start = { x: p.x, y: p.y };
        this.camStart = { x: cam.scrollX, y: cam.scrollY };
      }
    });

    input.on("wheel", (_p: unknown, _o: unknown, _dx: number, dy: number) => {
      this.setZoom(cam.zoom * (dy > 0 ? 0.9 : 1.1));
    });
  }

  setLimits(minZoom: number, maxZoom: number) {
    this.minZoom = minZoom;
    this.maxZoom = maxZoom;
    this.setZoom(this.scene.cameras.main.zoom);
  }

  private touching() {
    return this.scene.input.manager.pointers.filter((p) => p.isDown);
  }

  private setZoom(z: number) {
    this.scene.cameras.main.setZoom(Phaser.Math.Clamp(z, this.minZoom, this.maxZoom));
  }
}
