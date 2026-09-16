import { describe, it, expect } from "vitest";
import { packPanels } from "@/lib/dashboard-layout";

describe("packPanels", () => {
  it("packs panels left to right until a row is full, then wraps", () => {
    const positions = packPanels([
      { w: 6, h: 8 },
      { w: 6, h: 8 },
      { w: 4, h: 6 },
    ]);
    expect(positions).toEqual([
      { x: 0, y: 0, w: 6, h: 8 },
      { x: 6, y: 0, w: 6, h: 8 },
      { x: 0, y: 8, w: 4, h: 6 },
    ]);
  });

  it("never overlaps and y only increases", () => {
    const sizes = [
      { w: 6, h: 8 },
      { w: 8, h: 4 },
      { w: 4, h: 4 },
      { w: 12, h: 6 },
      { w: 3, h: 3 },
    ];
    const positions = packPanels(sizes);
    let lastY = -1;
    for (let i = 0; i < positions.length; i++) {
      const p = positions[i]!;
      expect(p.x + p.w).toBeLessThanOrEqual(12);
      expect(p.y).toBeGreaterThanOrEqual(lastY);
      lastY = p.y;
      for (let j = 0; j < i; j++) {
        const q = positions[j]!;
        const overlapsX = p.x < q.x + q.w && q.x < p.x + p.w;
        const overlapsY = p.y < q.y + q.h && q.y < p.y + p.h;
        expect(overlapsX && overlapsY).toBe(false);
      }
    }
  });

  it("a full-width panel takes its own row", () => {
    const positions = packPanels([
      { w: 12, h: 6 },
      { w: 6, h: 8 },
    ]);
    expect(positions).toEqual([
      { x: 0, y: 0, w: 12, h: 6 },
      { x: 0, y: 6, w: 6, h: 8 },
    ]);
  });
});
