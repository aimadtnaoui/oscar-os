import { expect, it } from "vitest";
import { layout } from "../client/src/vault/albumLayout";
import { styles } from "../shared/album";

for (const style of styles) {
  it(
    style + " fits phone, tablet and desktop for homogeneous and mixed albums",
    () => {
      for (const width of [240, 328, 690, 1150, 1800]) {
        for (const count of [0, 1, 2, 3, 5, 10, 20, 50, 100, 200, 500]) {
          for (const ratios of [[0.55], [1], [1.7], [0.25, 1, 1.77, 0.6, 4]]) {
            const photos = Array.from({ length: count }, (_, i) => ({
              width: ratios[i % ratios.length]!,
              height: 1,
            }));
            const { boxes, height } = layout(style, width, photos);
            expect(boxes).toHaveLength(count);
            if (!count) expect(height).toBe(0);
            for (const [i, b] of boxes.entries()) {
              if (!(
                b.right >= 0 &&
                b.top >= 0 &&
                b.width > 0 &&
                b.height > 0 &&
                b.top + b.height <= height + 0.001 &&
                b.right + b.width <= width + 0.001
              ))
                throw Error(
                  JSON.stringify({ b, width, height, count, ratios }),
                );
              for (let j = 0; j < i; j++) {
                const a = boxes[j]!;
                if (
                  a.right < b.right + b.width &&
                  b.right < a.right + a.width &&
                  a.top < b.top + b.height &&
                  b.top < a.top + a.height
                )
                  throw Error(JSON.stringify({ a, b, count, ratios }));
              }
            }
          }
        }
      }
    },
  );
}
it("uses source proportions without changing the source or order", () => {
  const photos = [
    { width: 200, height: 400 },
    { width: 400, height: 200 },
    { width: 300, height: 300 },
  ];
  const { boxes } = layout("smart", 630, photos);
  expect(boxes[0]!.width).toBeLessThan(boxes[1]!.width);
  expect(photos.map((p) => p.width)).toEqual([200, 400, 300]);
});
