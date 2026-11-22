import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const descriptor = JSON.parse(await readFile(new URL("./fixtures/pro54-realistic-3d-descriptor.json", import.meta.url), "utf8"));

test("Pro54 scene binds every exposed control once and includes the complete 49-note keyboard", () => {
    const interactive = descriptor.scene.nodes.filter(node => node.kind === "interactive");
    const endpointIds = interactive.map(node => node.interaction.binding?.endpoint_id);
    assert.equal(interactive.length, 73);
    assert.equal(new Set(endpointIds).size, 73);
    assert.ok(endpointIds.every(id => typeof id === "string" && id.length > 0));
    const keyboardKeys = descriptor.scene.nodes.filter(node =>
        node.id.startsWith("WhiteKey_") || node.id.startsWith("BlackKey_"));
    assert.deepEqual(
        keyboardKeys.map(node => Number(node.id.slice(node.id.indexOf("_") + 1))).sort((a, b) => a - b),
        Array.from({ length: 49 }, (_, index) => index + 36),
    );
    assert.equal(keyboardKeys.filter(node => node.id.startsWith("WhiteKey_")).length, 29);
    assert.equal(keyboardKeys.filter(node => node.id.startsWith("BlackKey_")).length, 20);
    const keyByMidi = new Map(keyboardKeys.map(node => [Number(node.id.slice(node.id.indexOf("_") + 1)), node]));
    assert.ok(keyByMidi.get(36).transform.position[0] > keyByMidi.get(38).transform.position[0]);
    assert.ok(keyByMidi.get(36).transform.position[0] > keyByMidi.get(37).transform.position[0]);
    assert.ok(keyByMidi.get(37).transform.position[0] > keyByMidi.get(38).transform.position[0]);
    assert.deepEqual(descriptor.scene.vendor_extension.keyboard.range, [36, 84]);
    assert.equal(descriptor.scene.vendor_extension.keyboard.reuse, "LivePianoN3D");
    assert.deepEqual(descriptor.scene.vendor_extension.keyboard.root_scale, [-1.32, 1, 1.5]);
    assert.equal(descriptor.scene.vendor_extension.keyboard.node_id, "Keyboard");
});

test("Pro54 rotary and switch bindings use the correct endpoint ranges and behavior", () => {
    const byEndpoint = new Map(descriptor.scene.nodes
        .filter(node => node.kind === "interactive")
        .map(node => [node.interaction.binding.endpoint_id, node]));
    const cutoff = byEndpoint.get("FilterCutoff");
    assert.equal(cutoff.interaction.behavior, "rotary");
    assert.deepEqual(
        [cutoff.interaction.binding.mapping.minimum, cutoff.interaction.binding.mapping.maximum],
        [0, 100],
    );
    assert.equal(byEndpoint.get("OscASaw").interaction.behavior, "toggle");
    assert.equal(byEndpoint.get("ActiveVoices").interaction.binding.mapping.step, 1);
    assert.equal(byEndpoint.get("FilterVersion").interaction.behavior, "multi_position");
    assert.equal(byEndpoint.get("FilterVersion").interaction.binding.mapping.step, 0.5);
});

test("Pro54 3D controls mirror the native GUI positions for the front-facing model", () => {
    const controls = new Map(descriptor.scene.nodes
        .filter(node => node.kind === "interactive")
        .map(node => [node.interaction.binding.endpoint_id, node]));
    const expectedPosition = (x, y, z = 0.306) => [
        (0.5 - x / 762) * 1.6,
        0.74 - y / 358 * 0.74,
        z,
    ];
    const assertPosition = (id, x, y, z) => {
        const actual = controls.get(id).transform.position;
        const expected = expectedPosition(x, y, z);
        for (let axis = 0; axis < 3; axis++) {
            assert.ok(Math.abs(actual[axis] - expected[axis]) < 1e-9, `${id} axis ${axis}`);
        }
    };

    assertPosition("PolyModFilterEnv", 35.5, 35.5);
    assertPosition("OscAFreq", 180.5, 35.5);
    assertPosition("FilterCutoff", 444.5, 35.5);
    assertPosition("DelayTime", 619.5, 35.5);
    assertPosition("FilterAttack", 444.5, 81.5);
    assertPosition("AmplifierAttack", 444.5, 127.5);
    assertPosition("MasterTune", 619.5, 173.5);
    assertPosition("PitchBend", 32, 293.5, 0.358);
    assertPosition("ModWheel", 60, 293.5, 0.358);
    assert.equal(controls.get("PitchBend").interaction.behavior, "slider");
    assert.equal(controls.get("ModWheel").interaction.behavior, "slider");
});
