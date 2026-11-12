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
    collectSceneDiagnostics,
    WAM_GUI_SCENE_COORDINATE_SYSTEM,
    WAM_GUI_SCENE_TRANSFORM_CONVENTION,
} = await import("../dist/index.js");

function scene(nodes) {
    return {
        schema_version: 1,
        coordinate_system: WAM_GUI_SCENE_COORDINATE_SYSTEM,
        transform_convention: WAM_GUI_SCENE_TRANSFORM_CONVENTION,
        nodes,
    };
}

test("scene diagnostics report unbound components, invalid mappings, and missing assets", () => {
    const diagnostics = collectSceneDiagnostics(scene([
        {
            id: "unbound",
            name: "Unbound",
            kind: "interactive",
            parent: null,
            interaction: { behavior: "toggle", pivot: [0, 0, 0], axis: [0, 1, 0] },
        },
        {
            id: "bound",
            name: "Bound",
            kind: "interactive",
            parent: null,
            interaction: {
                behavior: "slider",
                pivot: [0, 0, 0],
                axis: [1, 0, 0],
                binding: {
                    endpoint_id: "gain",
                    endpoint_type: "parameter",
                    mapping: { minimum: -1, maximum: 1, step: 0.1 },
                },
            },
        },
    ]), {
        parameters: new Map([["gain", { id: "gain", minValue: 0, maxValue: 1, discreteStep: 0.1 }]]),
    });
    assert.deepEqual(new Set(diagnostics.map(item => item.code)), new Set([
        "unbound-component",
        "invalid-mapping",
    ]));
});

test("scene diagnostics report invalid documents and unsupported required features", () => {
    assert.equal(collectSceneDiagnostics({}).at(0).code, "invalid-scene");
    const diagnostics = collectSceneDiagnostics(scene([]), {
        requiredFeatures: ["wam3dgenerator.scene-graph.v1"],
        supportedFeatures: [],
    });
    assert.equal(diagnostics[0].code, "unsupported-feature");
});
