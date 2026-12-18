import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { transformWithEsbuild } from "vite";

const sourcePath = new URL("../src/xr/handKeyboardGesture.ts", import.meta.url);
const source = await readFile(sourcePath, "utf8");
const { code } = await transformWithEsbuild(source, sourcePath.pathname, { loader: "ts", format: "esm" });
const { computeHandKeyboardCollisionOffset, DirectKeyPressTracker, HandFarKeyDetector } = await import(
    `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`
);

test("HandFarKeyDetector sustains note while index finger is pressed down and releases on lift", () => {
    const detector = new HandFarKeyDetector();

    // Point steadily at middle C (note 60)
    let r = detector.update({
        aimedNote: 60,
        indexCurlDot: 0.85,
        otherFingersAvgCurlDot: -0.1,
        thumbIndexRatio: 0.80,
        timestampMs: 100,
    });
    assert.equal(r.pressedNote, null);

    r = detector.update({
        aimedNote: 60,
        indexCurlDot: 0.85,
        otherFingersAvgCurlDot: -0.1,
        thumbIndexRatio: 0.80,
        timestampMs: 160,
    });
    assert.equal(r.pressedNote, null);

    // Press index finger down -> note 60 plays
    r = detector.update({
        aimedNote: 60,
        indexCurlDot: 0.40,
        otherFingersAvgCurlDot: -0.15,
        thumbIndexRatio: 0.72,
        timestampMs: 220,
    });
    assert.equal(r.pressedNote, 60);
    assert.equal(r.pressInProgress, true);

    // Even if ray drifts off note 60 while holding finger down -> note 60 stays sustained
    r = detector.update({
        aimedNote: 62,
        indexCurlDot: 0.35,
        otherFingersAvgCurlDot: -0.15,
        thumbIndexRatio: 0.72,
        timestampMs: 500,
    });
    assert.equal(r.pressedNote, 60);

    // Lift index finger back up -> note releases immediately
    r = detector.update({
        aimedNote: 62,
        indexCurlDot: 0.72,
        otherFingersAvgCurlDot: -0.1,
        thumbIndexRatio: 0.80,
        timestampMs: 560,
    });
    assert.equal(r.pressedNote, null);
});

test("HandFarKeyDetector ignores pinching and fist-closing", () => {
    const detector = new HandFarKeyDetector();
    detector.update({ aimedNote: 64, indexCurlDot: 0.85, otherFingersAvgCurlDot: 0.8, thumbIndexRatio: 0.85, timestampMs: 100 });
    detector.update({ aimedNote: 64, indexCurlDot: 0.85, otherFingersAvgCurlDot: 0.8, thumbIndexRatio: 0.85, timestampMs: 180 });

    // Pinch does not press key
    let r = detector.update({ aimedNote: 64, indexCurlDot: 0.35, otherFingersAvgCurlDot: 0.8, thumbIndexRatio: 0.18, timestampMs: 240 });
    assert.equal(r.pressedNote, null);

    // Re-arm and slam all fingers into fist -> does not press key
    detector.update({ aimedNote: 64, indexCurlDot: 0.85, otherFingersAvgCurlDot: 0.8, thumbIndexRatio: 0.85, timestampMs: 300 });
    detector.update({ aimedNote: 64, indexCurlDot: 0.85, otherFingersAvgCurlDot: 0.8, thumbIndexRatio: 0.85, timestampMs: 380 });
    r = detector.update({ aimedNote: 64, indexCurlDot: 0.15, otherFingersAvgCurlDot: 0.10, thumbIndexRatio: 0.60, timestampMs: 440 });
    assert.equal(r.pressedNote, null);
});

test("DirectKeyPressTracker triggers only when pressing from above, never from underneath", () => {
    const tracker = new DirectKeyPressTracker();

    // Hover above middle C (dy > halfY) -> arms from above
    let r = tracker.update({ note: 60, dy: 0.020, halfY: 0.010, pressed: false }, false);
    assert.equal(r.pressedNote, null);
    assert.equal(r.hoveredNote, 60);

    // Descend onto key top for 2 confirm frames -> activates key 60
    r = tracker.update({ note: 60, dy: 0.008, halfY: 0.010, pressed: true }, false);
    assert.equal(r.pressedNote, null);
    r = tracker.update({ note: 60, dy: 0.006, halfY: 0.010, pressed: true }, false);
    assert.equal(r.pressedNote, 60);

    // Lift finger above key -> releases cleanly
    r = tracker.update({ note: 60, dy: 0.022, halfY: 0.010, pressed: false }, false);
    assert.equal(r.pressedNote, null);

    // Approach from underneath -> NEVER activates or hovers even if rising into the key zone
    r = tracker.update({ note: 60, dy: 0.005, halfY: 0.010, pressed: true }, true);
    assert.equal(r.pressedNote, null);
    assert.equal(r.hoveredNote, null);
    // Even on the next frame if handSide flips before lifting above the key, armedAbove is false -> still does NOT trigger
    r = tracker.update({ note: 60, dy: 0.005, halfY: 0.010, pressed: true }, false);
    assert.equal(r.pressedNote, null);
    r = tracker.update({ note: 60, dy: 0.005, halfY: 0.010, pressed: true }, false);
    assert.equal(r.pressedNote, null);
});

test("computeHandKeyboardCollisionOffset blocks hands from passing through keys from above or underneath", () => {
    const volume = {
        center: { x: 0, y: 0.80, z: 0 },
        xAxis: { x: 1, y: 0, z: 0 },
        yAxis: { x: 0, y: 1, z: 0 },
        zAxis: { x: 0, y: 0, z: 1 },
        halfX: 0.35,
        topY: 0.008,
        bottomY: -0.012,
        halfZ: 0.08,
    };

    // Hand above keyboard pushing down below pressed-key surface -> pushed UP (+Y)
    const pushUp = computeHandKeyboardCollisionOffset(
        [{ x: 0, y: 0.785, z: 0 }],
        volume,
        false,
    );
    assert.ok(pushUp.y > 0.02, `expected positive Y push-out, got ${pushUp.y}`);

    // Hand underneath keyboard pushing up against bottom -> pushed DOWN (-Y)
    const pushDown = computeHandKeyboardCollisionOffset(
        [{ x: 0, y: 0.795, z: 0 }],
        volume,
        true,
    );
    assert.ok(pushDown.y < -0.01, `expected negative Y push-out, got ${pushDown.y}`);

    // Hand outside keyboard footprint -> no collision push
    const noPush = computeHandKeyboardCollisionOffset(
        [{ x: 0.80, y: 0.79, z: 0 }],
        volume,
        false,
    );
    assert.equal(noPush.y, 0);
});
