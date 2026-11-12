import assert from "node:assert/strict";
import { test } from "node:test";
import { NullEngine, Scene } from "@babylonjs/core";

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
    SceneRuntime,
    WAM_GUI_FEATURES,
    WAM_GUI_SCENE_COORDINATE_SYSTEM,
    WAM_GUI_SCENE_FEATURE,
    WAM_GUI_SCENE_TRANSFORM_CONVENTION,
} = await import("../dist/index.js");

function descriptor(nodes, requiredFeatures = [WAM_GUI_FEATURES.sceneGraph], assets = []) {
    return {
        schema_version: 2,
        required_features: requiredFeatures,
        controls: [],
        aspect_ratio: 1,
        size: 1,
        top_color: "#fff",
        bottom_color: "#000",
        scene: {
            schema_version: 1,
            coordinate_system: WAM_GUI_SCENE_COORDINATE_SYSTEM,
            transform_convention: WAM_GUI_SCENE_TRANSFORM_CONVENTION,
            assets,
            nodes,
        },
    };
}

function primitive() {
    return {
        id: "box",
        name: "Box",
        kind: "primitive",
        parent: null,
        transform: { position: [1, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
        pivot: [0, 0, 0],
        geometry: { type: "box", parameters: { width: 1, height: 1, depth: 1 } },
    };
}

test("runtime preflights features and renders scene geometry", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const runtime = SceneRuntime.create(descriptor([primitive()]), { scene });
    assert.equal(runtime.rootNode.name, "wam3d-runtime-root");
    assert.equal(scene.meshes.some(mesh => mesh.name === "Box"), true);
    assert.throws(
        () => SceneRuntime.create(descriptor([primitive()], [WAM_GUI_FEATURES.sceneGraph, "wam3dgenerator.unknown.v1"]), { scene }),
        /Unsupported required WAM GUI feature/,
    );
    runtime.dispose();
    assert.throws(() => runtime.getState(), /disposed/);
    scene.dispose();
    engine.dispose();
});

test("runtime routes component values, external updates, state, and disposal", async () => {
    let parameter = 0.25;
    let listener;
    const writes = [];
    const adapter = {
        readParameter: () => parameter,
        writeParameter: (_id, value) => {
            writes.push(value);
            parameter = value;
            listener?.(value);
        },
        subscribeParameter: (_id, callback) => {
            listener = callback;
            return () => { listener = undefined; };
        },
    };
    const interactive = {
        id: "slider",
        name: "Slider",
        kind: "interactive",
        parent: null,
        transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
        pivot: [0, 0, 0],
        interaction: {
            behavior: "slider",
            pivot: [0, 0, 0],
            axis: [1, 0, 0],
            min_pose: { position: [0, 0, 0] },
            max_pose: { position: [1, 0, 0] },
            binding: {
                endpoint_id: "gain",
                endpoint_type: "parameter",
                mapping: { minimum: 0, maximum: 1, step: 0.1 },
            },
        },
    };
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const runtime = SceneRuntime.create(descriptor([interactive]), {
        scene,
        wam: adapter,
        parameters: new Map([["gain", { id: "gain", minValue: 0, maxValue: 1, discreteStep: 0.1 }]]),
    });
    await runtime.initialize();
    assert.equal(runtime.getState().components.slider, 0.25);
    await runtime.setComponentValue("slider", 0.56);
    assert.equal(writes.length, 1);
    assert.ok(Math.abs(writes[0] - 0.6) < 1e-9);
    listener(0.2);
    assert.equal(runtime.getState().components.slider, 0.2);
    await runtime.setState({ components: { slider: 0.8 } });
    assert.equal(runtime.getState().components.slider, 0.8);
    runtime.dispose();
    listener?.(0.1);
    assert.throws(() => runtime.getState(), /disposed/);
    scene.dispose();
    engine.dispose();
});

test("runtime rejects imported geometry without an authorized loader source", async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const imported = {
        id: "model",
        name: "Model",
        kind: "imported_mesh",
        parent: null,
        transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
        pivot: [0, 0, 0],
        asset: { asset_id: "model-asset" },
    };
    const runtime = SceneRuntime.create(descriptor([imported], [WAM_GUI_FEATURES.sceneGraph], [{
        id: "model-asset",
        uri: "assets/model.glb",
        media_type: "model/gltf-binary",
    }]), { scene });
    await assert.rejects(() => runtime.initialize(), /authorized asset files/);
    runtime.dispose();
    scene.dispose();
    engine.dispose();
});
