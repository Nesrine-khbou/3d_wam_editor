import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { transformWithEsbuild } from "vite";

const sourcePath = new URL("../src/xr/handSwitchGesture.ts", import.meta.url);
const source = await readFile(sourcePath, "utf8");
const { code } = await transformWithEsbuild(source, sourcePath.pathname, { loader: "ts", format: "esm" });
const { HandFarTouchDetector } = await import(
    `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`
);

test("perfect index-finger air-tap clicks aimed switch once and requires re-straightening to click again", () => {
    const detector = new HandFarTouchDetector();

    // Hold straight pointing pose for >= 120ms to arm
    let r = detector.update({
        aimedTargetKey: "switch-1",
        indexCurlDot: 0.90,
        otherFingersAvgCurlDot: -0.2,
        thumbIndexRatio: 0.85,
        timestampMs: 100,
    });
    assert.equal(r.clickedTargetKey, null);

    r = detector.update({
        aimedTargetKey: "switch-1",
        indexCurlDot: 0.90,
        otherFingersAvgCurlDot: -0.2,
        thumbIndexRatio: 0.85,
        timestampMs: 240,
    });
    assert.equal(r.clickedTargetKey, null);

    // Begin downward tap (ray freezes)
    r = detector.update({
        aimedTargetKey: "switch-1",
        indexCurlDot: 0.65,
        otherFingersAvgCurlDot: -0.22,
        thumbIndexRatio: 0.80,
        timestampMs: 300,
    });
    assert.equal(r.clickedTargetKey, null);
    assert.equal(r.tapInProgress, true);

    // Complete natural downward tap (<= 0.42 curl, drop >= 0.30, ray momentarily slips off target)
    r = detector.update({
        aimedTargetKey: null,
        indexCurlDot: 0.36,
        otherFingersAvgCurlDot: -0.25,
        thumbIndexRatio: 0.72,
        timestampMs: 380,
    });
    assert.equal(r.clickedTargetKey, "switch-1");
    assert.equal(r.flashActive, true);

    // Staying curled after cooldown does not re-trigger
    r = detector.update({
        aimedTargetKey: "switch-1",
        indexCurlDot: 0.10,
        otherFingersAvgCurlDot: -0.22,
        thumbIndexRatio: 0.72,
        timestampMs: 900,
    });
    assert.equal(r.clickedTargetKey, null);
});

test("slight index-finger relaxation or slow drift does NOT click switch", () => {
    const detector = new HandFarTouchDetector();

    detector.update({
        aimedTargetKey: "switch-2",
        indexCurlDot: 0.88,
        otherFingersAvgCurlDot: -0.1,
        thumbIndexRatio: 0.85,
        timestampMs: 100,
    });
    detector.update({
        aimedTargetKey: "switch-2",
        indexCurlDot: 0.88,
        otherFingersAvgCurlDot: -0.1,
        thumbIndexRatio: 0.85,
        timestampMs: 250,
    });

    // Tiny relaxation (0.88 -> 0.74) is NOT an air-tap
    let r = detector.update({
        aimedTargetKey: "switch-2",
        indexCurlDot: 0.74,
        otherFingersAvgCurlDot: -0.1,
        thumbIndexRatio: 0.80,
        timestampMs: 350,
    });
    assert.equal(r.clickedTargetKey, null);

    // Slowly dropping past 600ms tap window does NOT click
    r = detector.update({
        aimedTargetKey: "switch-2",
        indexCurlDot: 0.10,
        otherFingersAvgCurlDot: -0.1,
        thumbIndexRatio: 0.80,
        timestampMs: 1050,
    });
    assert.equal(r.clickedTargetKey, null);
});

test("pinching never triggers a far switch click", () => {
    const detector = new HandFarTouchDetector();

    detector.update({
        aimedTargetKey: "switch-3",
        indexCurlDot: 0.88,
        otherFingersAvgCurlDot: 0.7,
        thumbIndexRatio: 0.85,
        timestampMs: 100,
    });
    detector.update({
        aimedTargetKey: "switch-3",
        indexCurlDot: 0.88,
        otherFingersAvgCurlDot: 0.7,
        thumbIndexRatio: 0.85,
        timestampMs: 250,
    });

    // Thumb and index pinch together (thumbIndexRatio < 0.40)
    const r = detector.update({
        aimedTargetKey: "switch-3",
        indexCurlDot: 0.10,
        otherFingersAvgCurlDot: 0.7,
        thumbIndexRatio: 0.18,
        timestampMs: 340,
    });
    assert.equal(r.clickedTargetKey, null);
});

test("closing all fingers into a fist does not trigger an air-tap switch click", () => {
    const detector = new HandFarTouchDetector();

    detector.update({
        aimedTargetKey: "switch-4",
        indexCurlDot: 0.88,
        otherFingersAvgCurlDot: 0.80,
        thumbIndexRatio: 0.90,
        timestampMs: 100,
    });
    detector.update({
        aimedTargetKey: "switch-4",
        indexCurlDot: 0.88,
        otherFingersAvgCurlDot: 0.80,
        thumbIndexRatio: 0.90,
        timestampMs: 250,
    });

    // Other fingers curl simultaneously (forming a fist)
    const r = detector.update({
        aimedTargetKey: "switch-4",
        indexCurlDot: 0.10,
        otherFingersAvgCurlDot: 0.20,
        thumbIndexRatio: 0.65,
        timestampMs: 340,
    });
    assert.equal(r.clickedTargetKey, null);
});

test("slightly bent hand still clicks on air-tap, while overly bent hand does not arm", () => {
    const detector = new HandFarTouchDetector();

    // Slightly angled hand (indexCurlDot ~0.64) arms after 90ms and clicks on tap
    detector.update({
        aimedTargetKey: "switch-5",
        indexCurlDot: 0.64,
        otherFingersAvgCurlDot: -0.15,
        thumbIndexRatio: 0.80,
        timestampMs: 100,
    });
    detector.update({
        aimedTargetKey: "switch-5",
        indexCurlDot: 0.64,
        otherFingersAvgCurlDot: -0.15,
        thumbIndexRatio: 0.80,
        timestampMs: 210,
    });
    const clicked = detector.update({
        aimedTargetKey: "switch-5",
        indexCurlDot: 0.34,
        otherFingersAvgCurlDot: -0.20,
        thumbIndexRatio: 0.75,
        timestampMs: 310,
    });
    assert.equal(clicked.clickedTargetKey, "switch-5");

    // Overly bent hand (indexCurlDot ~0.38) never arms
    detector.reset();
    detector.update({
        aimedTargetKey: "switch-6",
        indexCurlDot: 0.38,
        otherFingersAvgCurlDot: -0.15,
        thumbIndexRatio: 0.80,
        timestampMs: 100,
    });
    detector.update({
        aimedTargetKey: "switch-6",
        indexCurlDot: 0.38,
        otherFingersAvgCurlDot: -0.15,
        thumbIndexRatio: 0.80,
        timestampMs: 250,
    });
    const notClicked = detector.update({
        aimedTargetKey: "switch-6",
        indexCurlDot: 0.15,
        otherFingersAvgCurlDot: -0.18,
        thumbIndexRatio: 0.75,
        timestampMs: 350,
    });
    assert.equal(notClicked.clickedTargetKey, null);
});
