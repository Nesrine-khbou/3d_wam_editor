import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { transformWithEsbuild } from "vite";

const sourcePath = new URL("../src/xr/handSliderGesture.ts", import.meta.url);
const source = await readFile(sourcePath, "utf8");
const { code } = await transformWithEsbuild(source, sourcePath.pathname, { loader: "ts", format: "esm" });
const { HandSliderTracker, isPinchingForSlider } = await import(
    `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`
);

test("isPinchingForSlider requires tight index-thumb pinch and holds with hysteresis", () => {
    assert.equal(isPinchingForSlider(0.75, false), false);
    assert.equal(isPinchingForSlider(0.35, false), false);
    assert.equal(isPinchingForSlider(0.24, false), true);
    assert.equal(isPinchingForSlider(0.40, true), true);
    assert.equal(isPinchingForSlider(0.50, true), false);
});

test("HandSliderTracker locks on 3-frame pinch, moves slider up/down with hand, and unlocks on release", () => {
    class GetterVec3 {
        constructor(x, y, z) { this._x = x; this._y = y; this._z = z; }
        get x() { return this._x; }
        get y() { return this._y; }
        get z() { return this._z; }
    }
    const tracker = new HandSliderTracker();
    const travel = new GetterVec3(0, 0.10, 0);

    // 2 frames not yet locked; 3rd frame locks
    for (let i = 0; i < 2; i++) {
        const r = tracker.update({
            targetNodeId: "Pitch_Slider",
            currentValue: 0.5,
            pinching: true,
            handPosition: new GetterVec3(0, 1.0, 0),
            travelVector: travel,
        });
        assert.equal(r.locked, false);
    }
    let r = tracker.update({
        targetNodeId: "Pitch_Slider",
        currentValue: 0.5,
        pinching: true,
        handPosition: new GetterVec3(0, 1.0, 0),
        travelVector: travel,
    });
    assert.equal(r.locked, true);
    assert.equal(r.activeNodeId, "Pitch_Slider");

    // Move hand up by 2cm even if ray drifts off target -> slider increases
    r = tracker.update({
        targetNodeId: null,
        currentValue: 0.5,
        pinching: true,
        handPosition: new GetterVec3(0, 1.02, 0),
        travelVector: travel,
    });
    assert.equal(r.locked, true);
    assert.ok(r.nextValue !== null && Math.abs(r.nextValue - 0.8) < 1e-5, `expected ~0.8, got ${r.nextValue}`);

    // Move hand down by 4cm -> slider decreases
    r = tracker.update({
        targetNodeId: null,
        currentValue: r.nextValue,
        pinching: true,
        handPosition: new GetterVec3(0, 0.98, 0),
        travelVector: travel,
    });
    assert.equal(r.locked, true);
    assert.ok(r.nextValue !== null && Math.abs(r.nextValue - 0.2) < 1e-5, `expected ~0.2, got ${r.nextValue}`);

    // Release pinch -> immediately unlocks
    r = tracker.update({
        targetNodeId: "Pitch_Slider",
        currentValue: r.nextValue,
        pinching: false,
        handPosition: new GetterVec3(0, 0.98, 0),
        travelVector: travel,
    });
    assert.equal(r.locked, false);
});

test("HandSliderTracker adjusts Voices display screen with both left/right and up/down hand movement", () => {
    const tracker = new HandSliderTracker();
    const right = { x: 1, y: 0, z: 0 };
    const up = { x: 0, y: 1, z: 0 };

    for (let i = 0; i < 3; i++) {
        tracker.update({
            targetNodeId: "Voices_Display",
            currentValue: 0.5,
            pinching: true,
            handPosition: { x: 0, y: 1.0, z: 0 },
            rightVector: right,
            upVector: up,
        });
    }

    // Move hand right by 5cm -> value increases by 0.20 (5 / 25)
    let r = tracker.update({
        targetNodeId: null,
        currentValue: 0.5,
        pinching: true,
        handPosition: { x: 0.05, y: 1.0, z: 0 },
        rightVector: right,
        upVector: up,
    });
    assert.equal(r.locked, true);
    assert.ok(r.nextValue !== null && Math.abs(r.nextValue - 0.7) < 1e-5, `expected ~0.7, got ${r.nextValue}`);

    // Move hand down by 10cm -> value decreases by 0.40 (10 / 25)
    r = tracker.update({
        targetNodeId: null,
        currentValue: r.nextValue,
        pinching: true,
        handPosition: { x: 0.05, y: 0.90, z: 0 },
        rightVector: right,
        upVector: up,
    });
    assert.equal(r.locked, true);
    assert.ok(r.nextValue !== null && Math.abs(r.nextValue - 0.3) < 1e-5, `expected ~0.3, got ${r.nextValue}`);
});
