import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

globalThis.window ??= {};
globalThis.document ??= { fonts: { add() {} } };
globalThis.FontFace ??= class {
    async load() { return this; }
};
const { normalizeWamGuiScene } = await import("../dist/index.js");
const descriptor = JSON.parse(await readFile(new URL("./fixtures/pro54-realistic-3d-descriptor.json", import.meta.url), "utf8"));

test("Pro54 scene geometry passes runtime descriptor validation", () => {
    assert.doesNotThrow(() => normalizeWamGuiScene(descriptor.scene));
});

test("Pro54 scene binds every exposed control once and includes the complete 49-note keyboard", () => {
    const interactive = descriptor.scene.nodes.filter(node => node.kind === "interactive");
    const parameterControls = interactive.filter(node => node.interaction.binding?.endpoint_type === "parameter");
    const endpointIds = parameterControls.map(node => node.interaction.binding.endpoint_id);
    assert.equal(parameterControls.length, 73);
    assert.equal(interactive.length, 87);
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
    const body = descriptor.scene.nodes.find(node => node.id === "Chassis_Main");
    const panel = descriptor.scene.nodes.find(node => node.id === "Panel_Main");
    const keyboardLip = descriptor.scene.nodes.find(node => node.id === "Keyboard_FrontLip");
    const keyboardBed = descriptor.scene.nodes.find(node => node.id === "Keyboard_Bed");
    const wheelMount = descriptor.scene.nodes.find(node => node.id === "WheelControls_Mount");
    const bodyLeftEdge = body.transform.position[0] - body.geometry.parameters.width / 2;
    const bodyRightEdge = body.transform.position[0] + body.geometry.parameters.width / 2;
    const bodyBottomEdge = body.transform.position[1] - body.geometry.parameters.height / 2;
    const bodyTopEdge = body.transform.position[1] + body.geometry.parameters.height / 2;
    const panelLeftEdge = panel.transform.position[0] - panel.geometry.parameters.width / 2;
    const panelRightEdge = panel.transform.position[0] + panel.geometry.parameters.width / 2;
    const panelBottomEdge = panel.transform.position[1] - panel.geometry.parameters.height / 2;
    const panelTopEdge = panel.transform.position[1] + panel.geometry.parameters.height / 2;
    assert.ok(panelLeftEdge > bodyLeftEdge && panelRightEdge < bodyRightEdge);
    assert.ok(panelBottomEdge > bodyBottomEdge && panelTopEdge < bodyTopEdge);
    assert.equal(keyboardBed.transform.position[0], keyboardLip.transform.position[0]);
    assert.equal(descriptor.scene.vendor_extension.keyboard.position[0], keyboardLip.transform.position[0]);
    const keyboardLeftEdge = keyboardLip.transform.position[0] - keyboardLip.geometry.parameters.width / 2;
    const keyboardRightEdge = keyboardLip.transform.position[0] + keyboardLip.geometry.parameters.width / 2;
    const wheelMountLeftEdge = wheelMount.transform.position[0] - wheelMount.geometry.parameters.width / 2;
    assert.ok(keyboardLeftEdge >= bodyLeftEdge, "The keyboard should stay inside the body");
    assert.ok(
        Math.abs(keyboardRightEdge - wheelMountLeftEdge) < 1e-9,
        "The keyboard should sit flush against the pitch/mod wheel housing",
    );
    assert.ok(
        wheelMount.transform.position[0] + wheelMount.geometry.parameters.width / 2 < bodyRightEdge,
        "The pitch/mod wheel housing should fit within the widened body",
    );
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
    const assertPosition = (id, x, y, z, offsetX = 0) => {
        const actual = controls.get(id).transform.position;
        const expected = expectedPosition(x, y, z);
        expected[0] += offsetX;
        for (let axis = 0; axis < 3; axis++) {
            assert.ok(Math.abs(actual[axis] - expected[axis]) < 1e-9, `${id} axis ${axis}`);
        }
    };

    assertPosition("PolyModFilterEnv", 35.5, 31.5);
    assertPosition("OscAFreq", 180.5, 31.5);
    assertPosition("FilterCutoff", 444.5, 31.5);
    assertPosition("DelayTime", 619.5, 31.5);
    assertPosition("FilterAttack", 444.5, 81.5);
    assertPosition("AmplifierAttack", 444.5, 131.5);
    assertPosition("ActiveVoices", 263, 131);
    assertPosition("MasterTune", 619.5, 173.5);
    assertPosition("PitchBend", 32, 293.5, 0.358, 0.015);
    assertPosition("ModWheel", 60, 293.5, 0.358, 0.015);
    assert.equal(controls.get("PitchBend").interaction.behavior, "slider");
    assert.equal(controls.get("ModWheel").interaction.behavior, "slider");
});

test("Pro54 program screens and controls bind to stored program state", () => {
    const nodes = new Map(descriptor.scene.nodes.map(node => [node.id, node]));
    const controls = new Map(descriptor.scene.nodes
        .filter(node => node.kind === "interactive")
        .map(node => [node.id, node]));

    const voices = controls.get("ActiveVoices_Control");
    assert.equal(voices.interaction.behavior, "rotary");
    assert.deepEqual(voices.interaction.binding.mapping, {
        minimum: 1,
        maximum: 32,
        step: 1,
        default: 5,
        clamp: "clamp",
    });
    assert.deepEqual(nodes.get("ActiveVoices_Readout").value_binding, {
        source: "parameter",
        endpoint_id: "ActiveVoices",
        format: "integer_2digit",
    });
    assert.equal(nodes.get("ActiveVoices_Readout").text_style, "seven_segment");
    assert.equal(nodes.get("ActiveVoices_Readout").text_color, "#ff1717");
    assert.ok(nodes.get("ActiveVoices_Screen").geometry.parameters.width > 0.043 * 0.78);

    for (const [id, digit] of [
        ["ProgramDigitHundreds", "hundreds"],
        ["ProgramDigitTens", "tens"],
        ["ProgramDigitOnes", "ones"],
    ]) {
        assert.equal(controls.get(id).interaction.behavior, "rotary");
        assert.equal(controls.get(id).interaction.binding.endpoint_type, "event");
        assert.equal(controls.get(id).interaction.binding.endpoint_id, `pro54:program-digit-${digit}`);
        assert.deepEqual(nodes.get(`${id}_Readout`).value_binding, {
            source: "state",
            endpoint_id: "currentProgram",
            format: `program_digit_${digit}`,
        });
        assert.equal(nodes.get(`${id}_Readout`).text_style, "seven_segment");
        assert.equal(nodes.get(`${id}_Readout`).text_color, "#ff1717");
        assert.ok(nodes.get(`${id}_Screen`).geometry.parameters.width >= 0.022);
        assert.ok(nodes.get(`${id}_Readout`).font_size >= 0.018);
    }
    const filterVersion = controls.get("FilterVersion_Control");
    assert.equal(filterVersion.interaction.behavior, "multi_position");
    assert.equal(filterVersion.interaction.input_mapping.mode, "button");
    for (const [index, label] of ["NEW AA", "NEW", "OLD"].entries()) {
        const lamp = nodes.get(`FilterVersion_Lamp_${index}`);
        assert.equal(lamp.interaction_value, 1 - index / 2);
        const labelId = label.replace(" ", "_");
        assert.equal(nodes.get(`FilterVersion_Label_${labelId}`).text, label);
        assert.equal(
            lamp.material_refs[0].material_id,
            ["filter-lamp-new-aa-off", "filter-lamp-new-off", "filter-lamp-old-off"][index],
        );
    }

    assert.equal(controls.get("ProgrammerRecord").interaction.behavior, "toggle");
    assert.equal(controls.get("ProgrammerFile").interaction.behavior, "toggle");
    assert.equal(controls.get("ProgrammerBank").interaction.behavior, "toggle");
    assert.equal(nodes.get("ProgrammerRecord_Label").text, "REC");
    assert.equal(nodes.get("ProgrammerFile_Label").text, "FILE");
    assert.equal(nodes.get("ProgrammerBank_Label").text, "BANK");
    assert.ok(descriptor.scene.materials.some(material => material.id === "record-button-on"));
    for (let program = 1; program <= 8; program++) {
        const control = controls.get(`ProgramButton${program}`);
        assert.equal(control.interaction.behavior, "toggle");
        assert.equal(control.interaction.binding.endpoint_id, `pro54:program-select-${program}`);
    }
    assert.deepEqual(nodes.get("ProgramName").value_binding, {
        source: "state",
        endpoint_id: "patchName",
        format: "text",
    });
    assert.equal(nodes.get("ProgramName").font_family, "monospace");
    assert.equal(nodes.get("ProgramName").text_color, "#ff1717");
    assert.ok(nodes.get("ProgramNameScreen").geometry.parameters.width >= 0.280);
    assert.ok(nodes.get("ProgramName").font_size >= 0.018);
});

test("Pro54 MIDI activity lamp matches its native placement and has active/off states", () => {
    const nodes = new Map(descriptor.scene.nodes.map(node => [node.id, node]));
    const volume = nodes.get("Volume_Control");
    const lampHousing = nodes.get("MidiBlink_Housing");
    const lampLens = nodes.get("MidiBlink_Lens");
    const label = nodes.get("MidiBlink_Label");
    const nativePosition = (x, y) => [
        (0.5 - x / 762) * 1.6,
        0.74 - y / 358 * 0.74,
    ];
    const [lampX, lampY] = nativePosition(727.5, 172.5);
    assert.ok(lampHousing && lampLens && label);
    assert.ok(lampHousing.transform.position[0] < volume.transform.position[0]);
    assert.ok(Math.abs(lampLens.transform.position[0] - lampX) < 1e-9);
    assert.ok(Math.abs(lampLens.transform.position[1] - lampY) < 1e-9);
    assert.equal(lampLens.material_refs[0].material_id, "midi-lamp-off");
    assert.equal(label.text, "MIDI");
    assert.ok(descriptor.scene.materials.some(material => material.id === "midi-lamp-on"
        && material.emissive_color[0] > 0.9));
});

test("Pro54 panel labels, section outlines, and wheel housing are present", () => {
    const nodes = new Map(descriptor.scene.nodes.map(node => [node.id, node]));
    const labels = descriptor.scene.nodes.filter(node => node.id.startsWith("ControlLabel_"));
    assert.equal(labels.length, 72);
    for (const id of [
        "FilterCutoff",
        "OscASaw",
        "DelayTime",
        "AmplifierAttack",
        "MasterTune",
        "PitchBend",
        "ModWheel",
    ]) {
        assert.ok(nodes.has(`ControlLabel_${id}`), `Missing readable label for ${id}`);
    }

    const groupLines = descriptor.scene.nodes.filter(node => node.material_refs?.some(
        reference => reference.material_id === "group-line",
    ));
    assert.ok(groupLines.length >= 40);
    assert.ok(groupLines.some(node => node.id === "GroupLine_WheelControls_Top"));
    assert.ok(nodes.has("WheelControls_Mount"));
    assert.ok(nodes.has("WheelControls_Plate"));
});

test("Pro54 control labels use the native GUI names for their endpoint roles", () => {
    const nodes = new Map(descriptor.scene.nodes.map(node => [node.id, node]));
    for (const [endpoint, expectedLabel] of [
        ["PolyModFreqA", "FREQ"],
        ["PolyModPWA", "PWA"],
        ["PolyModFilt", "FILT"],
        ["FilterKeyboardTracking", "KBD"],
        ["FilterInvertEnv", "INV"],
        ["DelayHiCut", "LO CUT"],
        ["DelayLoCut", "HI CUT"],
        ["OscBSubOsc", "LOW FREQ"],
        ["OscBKKeyboardTracking", "KBD"],
        ["WheelModulationFreqOscA", "FREQ A"],
        ["WheelModulationFreqOscB", "FREQ B"],
        ["Velocity", "VEL"],
        ["Repeat", "TRIG"],
        ["Drone", "HOLD"],
        ["TestTone", "A-440"],
    ]) {
        const label = nodes.get(`ControlLabel_${endpoint}`);
        assert.equal(label.text, expectedLabel, `${endpoint} native label`);
        assert.ok(label.font_size >= 0.014, `${endpoint} label should be enlarged`);
        assert.ok(label.size[1] >= 0.018, `${endpoint} label should have room for the larger text`);
    }
});

test("Pro54 control labels sit below the controls and the Program heading stays above its buttons", () => {
    const nodes = new Map(descriptor.scene.nodes.map(node => [node.id, node]));
    const controls = descriptor.scene.nodes.filter(node =>
        node.kind === "interactive" && node.interaction.binding?.endpoint_type === "parameter");
    const referenceY = worldY => (0.74 - worldY) / 0.74 * 358;

    for (const control of controls) {
        const endpoint = control.interaction.binding.endpoint_id;
        if (endpoint === "FilterVersion") continue;
        const label = nodes.get(`ControlLabel_${endpoint}`);
        assert.ok(label, `Missing readable label for ${endpoint}`);
        const labelY = referenceY(label.transform.position[1]);
        const controlY = referenceY(control.transform.position[1]);
        assert.ok(labelY - controlY >= 15, `${endpoint} label overlaps its control`);
    }
    assert.deepEqual(
        ["NEW_AA", "NEW", "OLD"].map(label => nodes.get(`FilterVersion_Label_${label}`).text),
        ["NEW AA", "NEW", "OLD"],
    );

    const programHeadingY = referenceY(nodes.get("Label_Program").transform.position[1]);
    const programButtonY = referenceY(nodes.get("ProgrammerRecord").transform.position[1]);
    assert.ok(programHeadingY < programButtonY, "The PROGRAM heading should sit above its buttons");
});
