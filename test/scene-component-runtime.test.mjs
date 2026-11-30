import assert from "node:assert/strict";
import { test } from "node:test";

globalThis.window ??= {
    addEventListener() {},
    removeEventListener() {},
};
globalThis.document ??= {
    fonts: { add() {} },
    addEventListener() {},
    removeEventListener() {},
};
globalThis.FontFace ??= class {
    async load() { return this; }
};

const {
    SceneComponentRuntime,
    createSceneComponentContract,
    validateSceneComponentBinding,
    normalizeWamGuiScene,
    WAM_GUI_SCENE_COORDINATE_SYSTEM,
    WAM_GUI_SCENE_TRANSFORM_CONVENTION,
} = await import("../dist/index.js");

function binding(overrides = {}) {
    return {
        endpoint_id: "gain",
        endpoint_type: "parameter",
        mapping: { minimum: 0, maximum: 1, step: 0.1, exponent: 1 },
        ...overrides,
    };
}

test("scene interaction contracts normalize poses and input mappings", () => {
    const scene = normalizeWamGuiScene({
        schema_version: 1,
        coordinate_system: WAM_GUI_SCENE_COORDINATE_SYSTEM,
        transform_convention: WAM_GUI_SCENE_TRANSFORM_CONVENTION,
        nodes: [{
            id: "knob",
            name: "Knob",
            kind: "interactive",
            parent: null,
            interaction: {
                behavior: "rotary",
                pivot: [0, 0, 0],
                axis: [0, 1, 0],
                rest_pose: { rotation: [0, 0, 0] },
                min_pose: { rotation: [0, 0, -1] },
                max_pose: { rotation: [0, 0, 1] },
                input_mapping: { mode: "angular", sensitivity: 2 },
                binding: binding(),
            },
        }],
    });
    assert.deepEqual(scene.nodes[0].interaction.input_mapping, { mode: "angular", sensitivity: 2 });
    assert.deepEqual(scene.nodes[0].interaction.max_pose.rotation, [0, 0, 1]);
});

test("scene primitive selection values are retained and range checked", () => {
    const primitive = {
        id: "filter-lamp",
        name: "Filter lamp",
        kind: "primitive",
        parent: null,
        geometry: { type: "cylinder", parameters: { diameter: 0.01, height: 0.004 } },
        interaction_value: 0.5,
    };
    const scene = normalizeWamGuiScene({
        schema_version: 1,
        coordinate_system: WAM_GUI_SCENE_COORDINATE_SYSTEM,
        transform_convention: WAM_GUI_SCENE_TRANSFORM_CONVENTION,
        nodes: [primitive],
    });
    assert.equal(scene.nodes[0].interaction_value, 0.5);

    for (const value of [-0.1, 1.1, "0.5"]) {
        assert.throws(() => normalizeWamGuiScene({
            schema_version: 1,
            coordinate_system: WAM_GUI_SCENE_COORDINATE_SYSTEM,
            transform_convention: WAM_GUI_SCENE_TRANSFORM_CONVENTION,
            nodes: [{ ...primitive, interaction_value: value }],
        }), /interaction_value/);
    }
});

test("metadata validation rejects unavailable or incompatible parameter targets", () => {
    const metadata = new Map([["gain", { id: "gain", minValue: 0, maxValue: 1, discreteStep: 0.1, exponent: 1 }]]);
    assert.deepEqual(validateSceneComponentBinding(binding(), metadata), binding());
    assert.throws(() => validateSceneComponentBinding(binding({ endpoint_id: "missing" }), metadata), /Unavailable WAM parameter/);
    assert.throws(() => validateSceneComponentBinding(binding({ mapping: { minimum: -1, maximum: 1, step: 0.1 } }), metadata), /outside/);
    assert.throws(() => validateSceneComponentBinding(binding({ mapping: { minimum: 0, maximum: 1, step: 0.01 } }), metadata), /step/);
});

test("component runtime supports bidirectional updates without feedback loops and disposes", async () => {
    let value = 0.25;
    let writes = 0;
    let listener;
    const changes = [];
    const adapter = {
        readParameter: () => value,
        writeParameter: (_id, next) => { writes++; value = next; listener?.(next); },
        subscribeParameter: (_id, callback) => { listener = callback; return () => { listener = undefined; }; },
    };
    const runtime = new SceneComponentRuntime({
        behavior: "slider",
        pivot: [0, 0, 0],
        axis: [1, 0, 0],
        minPose: { position: [0, 0, 0] },
        maxPose: { position: [1, 0, 0] },
        binding: binding(),
    }, adapter, { onValueChange: (next, pose) => changes.push({ next, pose }) });
    await runtime.initialize();
    assert.equal(runtime.normalizedValue, 0.25);
    await runtime.setNormalizedValue(0.56);
    assert.equal(writes, 1);
    assert.ok(Math.abs(value - 0.6) < 1e-9);
    assert.equal(runtime.normalizedValue, 0.56);
    assert.deepEqual(changes.at(-1).pose.position, [0.56, 0, 0]);
    listener(0.2);
    assert.equal(runtime.normalizedValue, 0.2);
    runtime.dispose();
    listener?.(0.9);
    assert.equal(runtime.normalizedValue, 0.2);
});

test("descriptor interaction poses reach the runtime's visual pose callback", async () => {
    const poses = [];
    const interaction = {
        behavior: "rotary",
        pivot: [0, 0, 0],
        axis: [0, 0, 1],
        rest_pose: { rotation: [0, 0, 0] },
        min_pose: { rotation: [0, 0, -1] },
        max_pose: { rotation: [0, 0, 1] },
        input_mapping: { mode: "angular", sensitivity: 1 },
        binding: binding(),
    };
    const runtime = new SceneComponentRuntime(
        createSceneComponentContract(interaction),
        { readParameter: () => 0, writeParameter: () => {} },
        { onValueChange: (value, pose) => poses.push({ value, pose }) },
    );

    await runtime.setNormalizedValue(0.75);

    assert.deepEqual(poses, [{ value: 0.75, pose: { position: undefined, rotation: [0, 0, 0.5], scale: undefined } }]);
});

test("momentary and display behaviors handle events and remain safe when targets are absent", async () => {
    const events = [];
    const runtime = new SceneComponentRuntime({
        behavior: "momentary",
        pivot: [0, 0, 0],
        axis: [0, 1, 0],
        binding: { endpoint_id: "hit", endpoint_type: "event" },
    }, { readParameter: () => 0, writeParameter: () => {}, emitEvent: (id, value) => events.push([id, value]) });
    await runtime.trigger();
    assert.deepEqual(events, [["hit", 1], ["hit", 0]]);

    const changes = [];
    const display = new SceneComponentRuntime({
        behavior: "display",
        pivot: [0, 0, 0],
        axis: [0, 1, 0],
        binding: binding(),
    }, { readParameter: () => 0.5 }, { onValueChange: value => changes.push(value) });
    await display.initialize();
    await display.setNormalizedValue(1);
    assert.equal(changes.at(-1), 0.5);
});

test("event-bound controls initialize and follow their externally stored values", async () => {
    let value = 0.75;
    let listener;
    const changes = [];
    const runtime = new SceneComponentRuntime({
        behavior: "rotary",
        pivot: [0, 0, 0],
        axis: [0, 0, 1],
        binding: { endpoint_id: "program-digit", endpoint_type: "event" },
    }, {
        readParameter: () => 0,
        writeParameter: () => {},
        readEventValue: () => value,
        subscribeEventValue: (_id, callback) => {
            listener = callback;
            return () => { listener = undefined; };
        },
        emitEvent: () => {},
    }, { onValueChange: next => changes.push(next) });

    await runtime.initialize();
    assert.equal(runtime.normalizedValue, 0.75);
    value = 0.25;
    listener(value);
    assert.equal(runtime.normalizedValue, 0.25);

    runtime.dispose();
});
