import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { transformWithEsbuild } from "vite";

const sourcePath = new URL("../src/xr/handKeyboardGesture.ts", import.meta.url);
const source = await readFile(sourcePath, "utf8");
const { code } = await transformWithEsbuild(source, sourcePath.pathname, { loader: "ts", format: "esm" });
const { AirPianoFingerTracker, computeHandKeyboardCollisionOffset, DirectTopDownKeyTracker } = await import(
    `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`
);

test("AirPianoFingerTracker plays multi-finger chords via vertical finger dip and ignores whole-hand movement", () => {
    const thumb = new AirPianoFingerTracker();
    const middle = new AirPianoFingerTracker();
    const pinky = new AirPianoFingerTracker();

    // Hovering steadily over C-E-G (60, 64, 67) -> no notes triggered
    assert.equal(thumb.update({ aimedNote: 60, tipRelY: 0.010, isFullFist: false, timestampMs: 100 }).pressedNote, null);
    assert.equal(middle.update({ aimedNote: 64, tipRelY: 0.012, isFullFist: false, timestampMs: 100 }).pressedNote, null);
    assert.equal(pinky.update({ aimedNote: 67, tipRelY: 0.010, isFullFist: false, timestampMs: 100 }).pressedNote, null);

    // Dip all 3 fingers downward by 2cm relative to knuckles -> 3-note chord plays simultaneously!
    assert.equal(thumb.update({ aimedNote: 60, tipRelY: -0.010, isFullFist: false, timestampMs: 160 }).pressedNote, 60);
    assert.equal(middle.update({ aimedNote: 64, tipRelY: -0.008, isFullFist: false, timestampMs: 160 }).pressedNote, 64);
    assert.equal(pinky.update({ aimedNote: 67, tipRelY: -0.010, isFullFist: false, timestampMs: 160 }).pressedNote, 67);

    // Lift middle finger -> releases 64 while 60 and 67 stay sustained
    assert.equal(thumb.update({ aimedNote: 60, tipRelY: -0.010, isFullFist: false, timestampMs: 240 }).pressedNote, 60);
    assert.equal(middle.update({ aimedNote: 64, tipRelY: 0.010, isFullFist: false, timestampMs: 240 }).pressedNote, null);
    assert.equal(pinky.update({ aimedNote: 67, tipRelY: -0.010, isFullFist: false, timestampMs: 240 }).pressedNote, 67);
});

test("AirPianoFingerTracker ignores full closed fists and pinches", () => {
    const tracker = new AirPianoFingerTracker();
    tracker.update({ aimedNote: 64, tipRelY: 0.012, isFullFist: false, timestampMs: 100 });

    assert.equal(tracker.update({ aimedNote: 64, tipRelY: -0.015, isFullFist: true, timestampMs: 160 }).pressedNote, null);
    assert.equal(tracker.update({ aimedNote: 64, tipRelY: -0.015, isFullFist: false, isPinching: true, timestampMs: 200 }).pressedNote, null);
});

test("DirectTopDownKeyTracker strictly enforces top-down pressing across front, center, and back of keys", () => {
    const tracker = new DirectTopDownKeyTracker();

    // Start underneath key -> NEVER arms
    let r = tracker.update(null, -0.025, false);
    assert.equal(r.pressedNote, null);

    // Rise upward into underside / middle of key -> moving upward AND not armed -> NEVER triggers
    r = tracker.update({ note: 60, dy: -0.003, halfY: 0.010 }, -0.013, false);
    assert.equal(r.pressedNote, null);
    assert.equal(r.hoveredNote, null);

    r = tracker.update({ note: 60, dy: 0.005, halfY: 0.010 }, -0.005, false);
    assert.equal(r.pressedNote, null);

    // Move clearly above key top -> arms from above & shows blue hover
    r = tracker.update({ note: 60, dy: 0.022, halfY: 0.010 }, 0.012, false);
    assert.equal(r.pressedNote, null);
    assert.equal(r.hoveredNote, 60);

    // Press downward onto key top -> activates immediately on contact
    r = tracker.update({ note: 60, dy: 0.012, halfY: 0.010 }, 0.002, false);
    assert.equal(r.pressedNote, 60);

    // Holds cleanly within release hysteresis
    r = tracker.update({ note: 60, dy: 0.018, halfY: 0.010 }, 0.008, false);
    assert.equal(r.pressedNote, 60);

    // Lift finger clear -> releases immediately
    r = tracker.update({ note: 60, dy: 0.026, halfY: 0.010 }, 0.016, false);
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

    const pushUp = computeHandKeyboardCollisionOffset([{ x: 0, y: 0.785, z: 0 }], volume, false);
    assert.ok(pushUp.y > 0.02, `expected positive Y push-out, got ${pushUp.y}`);

    const pushDown = computeHandKeyboardCollisionOffset([{ x: 0, y: 0.795, z: 0 }], volume, true);
    assert.ok(pushDown.y < -0.01, `expected negative Y push-out, got ${pushDown.y}`);

    const noPush = computeHandKeyboardCollisionOffset([{ x: 0.80, y: 0.79, z: 0 }], volume, false);
    assert.equal(noPush.y, 0);
});
