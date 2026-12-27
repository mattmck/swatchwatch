import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  centerRegionOn,
  DEFAULT_REGION,
  describeRegion,
  dragCorner,
  isTap,
  MIN_REGION_FRACTION,
  moveRegion,
  regionForKey,
  regionFromDrag,
  regionGripAt,
  regionStyle,
  regionToPixels,
  scaleRegion,
} from "./image-region";

describe("image-region", () => {
  it("normalizes a drag in any direction to image fractions", () => {
    assert.deepEqual(regionFromDrag({ x: 300, y: 150 }, { x: 100, y: 50 }, 400, 200), {
      x: 0.25,
      y: 0.25,
      width: 0.5,
      height: 0.5,
    });
  });

  it("clamps drags that leave the image", () => {
    assert.deepEqual(regionFromDrag({ x: -50, y: -10 }, { x: 500, y: 100 }, 400, 200), {
      x: 0,
      y: 0,
      width: 1,
      height: 0.5,
    });
  });

  it("treats tiny boxes (a click) and zero-size elements as no selection", () => {
    assert.equal(regionFromDrag({ x: 10, y: 10 }, { x: 12, y: 80 }, 400, 200), null);
    assert.equal(MIN_REGION_FRACTION > 0, true);
    assert.equal(regionFromDrag({ x: 0, y: 0 }, { x: 10, y: 10 }, 0, 200), null);
  });

  it("maps a region to an in-bounds pixel rectangle", () => {
    assert.deepEqual(regionToPixels({ x: 0.25, y: 0.5, width: 0.5, height: 0.5 }, 640, 480), {
      sx: 160,
      sy: 240,
      sw: 320,
      sh: 240,
    });
    const edge = regionToPixels({ x: 0.999, y: 0.999, width: 0.5, height: 0.5 }, 100, 100);
    assert.ok(edge.sx + edge.sw <= 100 && edge.sy + edge.sh <= 100 && edge.sw >= 1 && edge.sh >= 1);
  });

  it("formats CSS percentages", () => {
    assert.deepEqual(regionStyle({ x: 0.1, y: 0.2, width: 0.3, height: 0.4 }), {
      left: "10.00%",
      top: "20.00%",
      width: "30.00%",
      height: "40.00%",
    });
  });
});

describe("picking an area (#989)", () => {
  const box = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };

  it("moves with the arrow keys and stays inside the photo", () => {
    assert.deepEqual(regionForKey(box, "ArrowRight", false), { ...box, x: 0.3 });
    assert.deepEqual(regionForKey(box, "ArrowUp", false), { ...box, y: 0.2 });
    let region = DEFAULT_REGION;
    for (let i = 0; i < 40; i++) region = regionForKey(region, "ArrowLeft", false)!;
    assert.deepEqual(region, { ...box, x: 0 });
    assert.equal(regionForKey(box, "Tab", false), null);
  });

  it("resizes with Shift, never below the minimum nor past the edge", () => {
    assert.deepEqual(regionForKey(box, "ArrowRight", true), { ...box, width: 0.55 });
    let region = DEFAULT_REGION;
    for (let i = 0; i < 40; i++) region = regionForKey(region, "ArrowUp", true)!;
    assert.deepEqual(region, { ...box, height: MIN_REGION_FRACTION });
    for (let i = 0; i < 40; i++) region = regionForKey(region, "ArrowDown", true)!;
    assert.deepEqual(region, { ...box, height: 0.75 });
  });

  it("grabs a corner near it, the box inside it and nothing elsewhere", () => {
    const at = (x: number, y: number) => regionGripAt({ x, y }, box, 400, 400);
    assert.equal(at(100, 100), "nw");
    assert.equal(at(310, 90), "ne");
    assert.equal(at(95, 305), "sw");
    assert.equal(at(300, 300), "se");
    assert.equal(at(200, 200), "move");
    assert.equal(at(20, 20), null);
    // A small box can still be moved by its middle.
    assert.equal(regionGripAt({ x: 20, y: 20 }, { x: 0, y: 0, width: 0.1, height: 0.1 }, 400, 400), "move");
  });

  it("drags a corner while the opposite one stays", () => {
    assert.deepEqual(dragCorner(box, "nw", -0.1, 0.1), { x: 0.15, y: 0.35, width: 0.6, height: 0.4 });
    assert.deepEqual(dragCorner(box, "se", 0.9, 0.9), { x: 0.25, y: 0.25, width: 0.75, height: 0.75 });
    assert.deepEqual(dragCorner(box, "ne", -0.9, 0), { ...box, width: MIN_REGION_FRACTION });
  });

  it("moves, scales and centers without leaving the photo", () => {
    assert.deepEqual(moveRegion(box, 0.9, -0.9), { ...box, x: 0.5, y: 0 });
    assert.deepEqual(scaleRegion(box, 0.5), { x: 0.375, y: 0.375, width: 0.25, height: 0.25 });
    assert.deepEqual(scaleRegion(box, 10), { x: 0, y: 0, width: 1, height: 1 });
    assert.deepEqual(centerRegionOn(box, { x: 0.05, y: 0.6 }), { ...box, x: 0, y: 0.35 });
  });

  it("tells a tap from a drag", () => {
    assert.equal(isTap({ x: 10, y: 10 }, { x: 14, y: 13 }), true);
    assert.equal(isTap({ x: 10, y: 10 }, { x: 10, y: 20 }), false);
  });

  it("says where the box is", () => {
    assert.equal(describeRegion(box), "Middle of the photo, 50% wide and 50% tall");
    assert.equal(describeRegion({ x: 0, y: 0, width: 0.2, height: 0.4 }), "Top left of the photo, 20% wide and 40% tall");
  });
});
