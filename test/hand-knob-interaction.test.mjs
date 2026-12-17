import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { transformWithEsbuild } from "vite";

const sourcePath = new URL("../src/xr/handKnobGesture.ts", import.meta.url);
const source = await readFile(sourcePath, "utf8");
const { code } = await transformWithEsbuild(source, sourcePath.pathname, { loader: "ts", format: "esm" });
const { areFingersGatheredForKnob, computeSignedRollAngle, HandKnobRotationTracker } = await import(
    `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`
);

function rollVecAt(angle) {
    // Clockwise looking along Babylon +Z axis: 12 o'clock (0, 1, 0) -> 3 o'clock (1, 0, 0)
    return { x: Math.sin(angle), y: Math.cos(angle), z: 0 };
}

test("computeSignedRollAngle matches Babylon left-handed clockwise positive convention", () => {
    const axis = { x: 0, y: 0, z: 1 };
    const cw = computeSignedRollAngle(rollVecAt(0), rollVecAt(0.5), axis);
    const ccw = computeSignedRollAngle(rollVecAt(0), rollVecAt(-0.5), axis);
    assert.ok(Math.abs(cw - 0.5) < 1e-5, `expected ~0.5, got ${cw}`);
    assert.ok(Math.abs(ccw + 0.5) < 1e-5, `expected ~-0.5, got ${ccw}`);
});

test("areFingersGatheredForKnob requires a tight finger circle and rejects half-open hands", () => {
    // Open hand -> false
    assert.equal(
        areFingersGatheredForKnob({ thumbIndexRatio: 0.90, thumbMiddleRatio: 1.0, indexMiddleRatio: 0.45 }, false),
        false,
    );
    // Half-open hand -> false
    assert.equal(
        areFingersGatheredForKnob({ thumbIndexRatio: 0.48, thumbMiddleRatio: 0.55, indexMiddleRatio: 0.40 }, false),
        false,
    );
    // Thumb+index close but middle finger splayed open -> false
    assert.equal(
        areFingersGatheredForKnob({ thumbIndexRatio: 0.25, thumbMiddleRatio: 0.70, indexMiddleRatio: 0.65 }, false),
        false,
    );
    // Tight finger circle (thumb + index + middle gathered) -> true
    assert.equal(
        areFingersGatheredForKnob({ thumbIndexRatio: 0.22, thumbMiddleRatio: 0.30, indexMiddleRatio: 0.25 }, false),
        true,
    );
    // Holds within tight hysteresis, drops as soon as fingers open past hold limit
    assert.equal(
        areFingersGatheredForKnob({ thumbIndexRatio: 0.38, thumbMiddleRatio: 0.46, indexMiddleRatio: 0.40 }, true),
        true,
    );
    assert.equal(
        areFingersGatheredForKnob({ thumbIndexRatio: 0.50, thumbMiddleRatio: 0.55, indexMiddleRatio: 0.45 }, true),
        false,
    );
});

test("HandKnobRotationTracker requires 4 confirm frames, rotates on wrist twist, and unlocks on release", () => {
    const tracker = new HandKnobRotationTracker();
    const axis = { x: 0, y: 0, z: 1 };

    // Hovering with open fingers does not lock or rotate
    let r = tracker.update({
        targetNodeId: "knob-1",
        currentValue: 0.5,
        fingersGathered: false,
        rollVector: rollVecAt(0),
        rollAxis: axis,
    });
    assert.equal(r.locked, false);

    // 3 frames is not yet locked; 4th frame locks onto knob-1
    for (let i = 0; i < 3; i++) {
        r = tracker.update({
            targetNodeId: "knob-1",
            currentValue: 0.5,
            fingersGathered: true,
            rollVector: rollVecAt(0),
            rollAxis: axis,
        });
        assert.equal(r.locked, false);
    }
    r = tracker.update({
        targetNodeId: "knob-1",
        currentValue: 0.5,
        fingersGathered: true,
        rollVector: rollVecAt(0),
        rollAxis: axis,
    });
    assert.equal(r.locked, true);
    assert.equal(r.activeNodeId, "knob-1");

    // Twist wrist clockwise even while ray drifts off target -> increases knob value
    r = tracker.update({
        targetNodeId: null,
        currentValue: 0.5,
        fingersGathered: true,
        rollVector: rollVecAt(0.55),
        rollAxis: axis,
    });
    assert.equal(r.locked, true);
    assert.ok(r.nextValue !== null && r.nextValue > 0.7);
    const afterCw = r.nextValue;

    // Twist wrist counter-clockwise -> decreases knob value
    r = tracker.update({
        targetNodeId: null,
        currentValue: afterCw,
        fingersGathered: true,
        rollVector: rollVecAt(-0.15),
        rollAxis: axis,
    });
    assert.equal(r.locked, true);
    assert.ok(r.nextValue !== null && r.nextValue < afterCw);

    // Open fingers -> immediately unlocks
    r = tracker.update({
        targetNodeId: "knob-1",
        currentValue: r.nextValue,
        fingersGathered: false,
        rollVector: rollVecAt(-0.15),
        rollAxis: axis,
    });
    assert.equal(r.locked, false);
});

test("HandKnobRotationTracker works with prototype-getter Vector3-like objects", () => {
    class GetterVec3 {
        constructor(x, y, z) { this._x = x; this._y = y; this._z = z; }
        get x() { return this._x; }
        get y() { return this._y; }
        get z() { return this._z; }
    }
    const tracker = new HandKnobRotationTracker();
    const axis = new GetterVec3(0, 0, 1);

    for (let i = 0; i < 4; i++) {
        tracker.update({ targetNodeId: "k1", currentValue: 0.5, fingersGathered: true, rollVector: new GetterVec3(0, 1, 0), rollAxis: axis });
    }
    const r = tracker.update({
        targetNodeId: "k1",
        currentValue: 0.5,
        fingersGathered: true,
        rollVector: new GetterVec3(Math.sin(0.5), Math.cos(0.5), 0),
        rollAxis: axis,
    });
    assert.equal(r.locked, true);
    assert.ok(r.deltaAngle > 0.45, `expected deltaAngle > 0.45, got ${r.deltaAngle}`);
    assert.ok(r.nextValue !== null && r.nextValue > 0.7);
});
