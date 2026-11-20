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
    assert.equal(descriptor.scene.nodes.filter(node => node.id.startsWith("WhiteKey_")).length, 29);
    assert.equal(descriptor.scene.nodes.filter(node => node.id.startsWith("BlackKey_")).length, 20);
    assert.deepEqual(descriptor.scene.vendor_extension.keyboard.range, [36, 84]);
    assert.equal(descriptor.scene.vendor_extension.keyboard.reuse, "LivePianoN3D");
    assert.deepEqual(descriptor.scene.vendor_extension.keyboard.root_scale, [1.32, 1, 1.5]);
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
