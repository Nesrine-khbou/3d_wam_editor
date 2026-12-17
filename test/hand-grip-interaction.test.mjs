import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { transformWithEsbuild } from "vite";

const sourcePath = new URL("../src/xr/handGripGesture.ts", import.meta.url);
const source = await readFile(sourcePath, "utf8");
const { code } = await transformWithEsbuild(source, sourcePath.pathname, { loader: "ts", format: "esm" });
const { classifyGripOpening, evaluateHandGrip, isHandGripping } = await import(
    `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`
);

function makeHand(fingerStates, scale = 1) {
    const s = v => ({ x: v.x * scale, y: v.y * scale, z: v.z * scale });
    const wrist = s({ x: 0, y: 0, z: 0 });
    const palm = s({ x: 0, y: 0, z: 0.045 });
    const middleProximal = s({ x: 0, y: 0, z: 0.09 });
    const xOffsets = [-0.03, 0, 0.025, 0.048];
    const fingers = fingerStates.map((state, index) => {
        const x = xOffsets[index];
        const proximal = s({ x, y: 0, z: 0.088 });
        if (state === "open") {
            return { proximal, tip: s({ x, y: 0, z: 0.165 }) };
        }
        if (state === "curled") {
            return { proximal, tip: s({ x, y: -0.028, z: 0.055 }) };
        }
        if (state === "slightly-opening") {
            return { proximal, tip: s({ x, y: -0.03, z: 0.095 }) };
        }
        throw new Error(`Unknown finger state: ${state}`);
    });
    return { wrist, palm, middleProximal, fingers };
}

test("open hand does not trigger grip", () => {
    const open = makeHand(["open", "open", "open", "open"]);
    assert.equal(isHandGripping(open, false), false);
    assert.equal(isHandGripping(open, true), false);
});

test("pinch gesture (index curled, other fingers open) does not trigger grip", () => {
    const pinch = makeHand(["curled", "open", "open", "open"]);
    assert.equal(isHandGripping(pinch, false), false);
    assert.equal(isHandGripping(pinch, true), false);
});

test("pointing gesture (index open, other fingers curled) does not engage grip", () => {
    const pointing = makeHand(["open", "curled", "curled", "curled"]);
    assert.equal(isHandGripping(pointing, false), false);
});

test("perfect closed fist (all four fingers curled) engages grip across different hand sizes", () => {
    assert.equal(isHandGripping(makeHand(["curled", "curled", "curled", "curled"], 0.8), false), true);
    assert.equal(isHandGripping(makeHand(["curled", "curled", "curled", "curled"], 1.0), false), true);
    assert.equal(isHandGripping(makeHand(["curled", "curled", "curled", "curled"], 1.25), false), true);
});

test("non-perfect grip (even a single finger starting to open) immediately drops grip", () => {
    const oneFingerOpening = makeHand(["curled", "curled", "curled", "slightly-opening"]);
    assert.equal(isHandGripping(oneFingerOpening, true), false);
    assert.equal(isHandGripping(oneFingerOpening, false), false);
});

test("classifyGripOpening freezes on tiny loosening and releases immediately on fast or gradual opening", () => {
    const tight = evaluateHandGrip(makeHand(["curled", "curled", "curled", "curled"]), true);
    assert.equal(
        classifyGripOpening(
            tight.avgCurlDot,
            tight.avgTipToPalmRatio,
            tight.avgCurlDot + 0.005,
            tight.avgTipToPalmRatio + 0.002,
            tight.avgCurlDot,
            tight.avgTipToPalmRatio,
        ),
        "steady",
    );
    assert.equal(
        classifyGripOpening(
            tight.avgCurlDot,
            tight.avgTipToPalmRatio,
            tight.avgCurlDot + 0.02,
            tight.avgTipToPalmRatio + 0.006,
            tight.avgCurlDot,
            tight.avgTipToPalmRatio,
        ),
        "freeze",
    );
    assert.equal(
        classifyGripOpening(
            tight.avgCurlDot,
            tight.avgTipToPalmRatio,
            tight.avgCurlDot + 0.04,
            tight.avgTipToPalmRatio + 0.015,
            tight.avgCurlDot,
            tight.avgTipToPalmRatio,
        ),
        "release",
    );
    // Gradual slow opening from tightest baseline
    assert.equal(
        classifyGripOpening(
            tight.avgCurlDot + 0.032,
            tight.avgTipToPalmRatio + 0.014,
            tight.avgCurlDot + 0.038,
            tight.avgTipToPalmRatio + 0.017,
            tight.avgCurlDot,
            tight.avgTipToPalmRatio,
        ),
        "freeze",
    );
    assert.equal(
        classifyGripOpening(
            tight.avgCurlDot + 0.075,
            tight.avgTipToPalmRatio + 0.033,
            tight.avgCurlDot + 0.085,
            tight.avgTipToPalmRatio + 0.038,
            tight.avgCurlDot,
            tight.avgTipToPalmRatio,
        ),
        "release",
    );
});
