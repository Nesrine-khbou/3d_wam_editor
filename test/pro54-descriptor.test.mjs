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

test("Pro54 3D controls preserve WAM positions with the control-plane vertical scale", () => {
    const controls = new Map(descriptor.scene.nodes
        .filter(node => node.kind === "interactive")
        .map(node => [node.interaction.binding.endpoint_id, node]));
    const controlPlaneY = y => y <= 202 ? 8 + (y - 8) * 1.2 : y;
    const expectedPosition = (x, y, z = 0.306) => [
        (0.5 - x / 762) * 1.6,
        0.74 - controlPlaneY(y) / 358 * 0.74,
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
    assertPosition("MasterTune", 619.5, 175.5);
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
    const programmerLabels = [
        nodes.get("ProgrammerRecord_Label"),
        nodes.get("ProgrammerFile_Label"),
        nodes.get("ProgrammerBank_Label"),
    ];
    assert.deepEqual(programmerLabels.map(label => label.text), ["REC", "FILE", "BANK"]);
    assert.equal(new Set(programmerLabels.map(label => label.font_size)).size, 1);
    assert.equal(new Set(programmerLabels.map(label => label.size[0])).size, 1);
    assert.equal(new Set(programmerLabels.map(label => label.size[1])).size, 1);
    assert.ok(programmerLabels[0].font_size < 0.019, "Programmer button labels should be slightly smaller");
    assert.equal(nodes.get("ProgrammerFile_Label").text, "FILE");
    assert.equal(nodes.get("ProgrammerBank_Label").text, "BANK");
    const programmerCaps = [
        nodes.get("ProgrammerRecord_SwitchCap"),
        nodes.get("ProgrammerFile_SwitchCap"),
        nodes.get("ProgrammerBank_SwitchCap"),
    ];
    const programmerCapSizes = programmerCaps.map(cap =>
        [cap.geometry.parameters.width, cap.geometry.parameters.height]);
    assert.ok(programmerCapSizes.every(([width, height]) =>
        width === programmerCapSizes[0][0] && height === programmerCapSizes[0][1]));
    assert.ok(programmerCapSizes[0][0] < 0.029);
    assert.ok(programmerCapSizes[0][1] < 0.040);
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
    const programNameLabel = nodes.get("ProgramNameLabel");
    assert.equal(programNameLabel.text, "PROGRAM NAME");
    assert.equal(programNameLabel.parent, "Displays");
    const referenceY = worldY => (0.74 - worldY) / 0.74 * 358;
    const screenBottom = referenceY(nodes.get("ProgramNameScreen").transform.position[1])
        + nodes.get("ProgramNameScreen").geometry.parameters.height / 0.74 * 358 / 2;
    const labelTop = referenceY(programNameLabel.transform.position[1])
        - programNameLabel.size[1] / 0.74 * 358 / 2;
    assert.ok(labelTop > screenBottom, "The Program Name caption should sit beneath its display");
    assert.equal(nodes.get("Label_Program").text, "PROGRAMMER");
    assert.equal(nodes.get("ProgramNumberLabel").text, "PROGRAM");
    assert.equal(nodes.get("ProgramSelectLabel").text, "PROGRAM SELECT");
    const numberScreen = nodes.get("ProgramDigitTens_Screen");
    const numberCaption = nodes.get("ProgramNumberLabel");
    const numberScreenBottom = referenceY(
        nodes.get("ProgramDigitTens").transform.position[1] + numberScreen.transform.position[1],
    )
        + numberScreen.geometry.parameters.height / 0.74 * 358 / 2;
    const numberCaptionTop = referenceY(numberCaption.transform.position[1])
        - numberCaption.size[1] / 0.74 * 358 / 2;
    assert.ok(numberCaptionTop > numberScreenBottom, "The PROGRAM caption should sit beneath the number display");
    const programSelectCaption = nodes.get("ProgramSelectLabel");
    const lastProgramButton = nodes.get("ProgramButton8");
    const lastButtonBottom = referenceY(lastProgramButton.transform.position[1])
        + 0.038 / 0.74 * 358 / 2;
    const selectCaptionTop = referenceY(programSelectCaption.transform.position[1])
        - programSelectCaption.size[1] / 0.74 * 358 / 2;
    assert.ok(selectCaptionTop > lastButtonBottom, "The PROGRAM SELECT caption should sit below the eight switches");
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
    const [lampX, lampY] = nativePosition(727.5, 8 + (172.5 - 8) * 1.2);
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

test("Pro54 section panels have horizontal breathing room and padded headings", () => {
    const nodes = new Map(descriptor.scene.nodes.map(node => [node.id, node]));
    const referenceX = worldX => (0.5 - worldX / 1.6) * 762;
    const panelBounds = id => {
        const panel = nodes.get(id);
        const center = referenceX(panel.transform.position[0]);
        const width = panel.geometry.parameters.width / 1.6 * 762;
        return { left: center - width / 2, right: center + width / 2 };
    };
    const horizontalGap = (leftId, rightId) => panelBounds(rightId).left - panelBounds(leftId).right;

    for (const [left, right] of [
        ["Panel_PolyMod", "Panel_OscillatorA"],
        ["Panel_OscillatorA", "Panel_Mixer"],
        ["Panel_Mixer", "Panel_Filter"],
        ["Panel_Filter", "Panel_Delay"],
    ]) {
        assert.ok(horizontalGap(left, right) >= 8 - 1e-6, `${left} and ${right} should be visibly separated`);
    }

    const panelTopY = panel => {
        const center = (0.74 - panel.transform.position[1]) / 0.74 * 358;
        const height = panel.geometry.parameters.height / 0.74 * 358;
        return center - height / 2;
    };
    const labelY = (0.74 - nodes.get("Label_PolyMod").transform.position[1]) / 0.74 * 358;
    assert.ok(Math.abs(labelY - panelTopY(nodes.get("Panel_PolyMod")) - 8) < 1e-9);

    const bottomPanel = nodes.get("Panel_Program");
    const bottomEdge = panelTopY(bottomPanel) + bottomPanel.geometry.parameters.height / 0.74 * 358;
    const programButtonY = (0.74 - nodes.get("ProgrammerRecord").transform.position[1]) / 0.74 * 358;
    const programPanelRight = referenceX(bottomPanel.transform.position[0])
        + bottomPanel.geometry.parameters.width / 1.6 * 762 / 2;
    const programName = nodes.get("ProgramNameScreen");
    const programNameRight = referenceX(programName.transform.position[0])
        + programName.geometry.parameters.width / 1.6 * 762 / 2;
    assert.ok(Math.abs(bottomEdge - 240.8) < 1e-9);
    assert.ok(Math.abs(programPanelRight - 590) < 1e-9);
    assert.ok(programNameRight < programPanelRight, "The Program panel should enclose its name screen");
    assert.ok(programButtonY < bottomEdge, "The lower-row controls should fit inside the compact panel");
});

test("Pro54 box titles clear their controls while using the lower panel space", () => {
    const nodes = new Map(descriptor.scene.nodes.map(node => [node.id, node]));
    const referenceY = worldY => (0.74 - worldY) / 0.74 * 358;
    for (const [headingId, controlId] of [
        ["Label_PolyMod", "PolyModFilterEnv_Control"],
        ["Label_OscillatorA", "OscAFreq_Control"],
        ["Label_Mixer", "MixerOscALevel_Control"],
        ["Label_Filter", "FilterCutoff_Control"],
        ["Label_Delay", "DelayTime_Control"],
        ["Label_LFO", "LfoFrequency_Control"],
        ["Label_OscillatorB", "OscBFreq_Control"],
        ["Label_WheelModulation", "WheelModulationLfoNoise_Control"],
        ["Label_Performance", "Glide_Control"],
        ["Label_FilterEnvelope", "FilterAttack_Control"],
        ["Label_AmplifierEnvelope", "AmplifierAttack_Control"],
        ["Label_FilterVersion", "FilterVersion_Control"],
        ["Label_Program", "ProgrammerRecord"],
        ["Label_Master", "MasterTune_Control"],
    ]) {
        const headingY = referenceY(nodes.get(headingId).transform.position[1]);
        const controlY = referenceY(nodes.get(controlId).transform.position[1]);
        assert.ok(controlY - headingY >= 16.5, `${headingId} should have room above its controls`);
    }

    const mainPanel = nodes.get("Panel_Main");
    const mainPanelBottom = referenceY(mainPanel.transform.position[1])
        + mainPanel.geometry.parameters.height / 0.74 * 358 / 2;
    const bottomPanels = ["Panel_FilterVersion", "Panel_Program", "Panel_Master"];
    for (const id of bottomPanels) {
        const panel = nodes.get(id);
        const panelBottom = referenceY(panel.transform.position[1])
            + panel.geometry.parameters.height / 0.74 * 358 / 2;
        assert.ok(mainPanelBottom - panelBottom >= 3, `${id} should stay clear of the main panel edge`);
    }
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
        ["OscBSubOsc", "LOFRQ"],
        ["OscBKKeyboardTracking", "KBD"],
        ["WheelModulationFreqOscA", "FRQA"],
        ["WheelModulationFreqOscB", "B"],
        ["WheelModulationPWB", "B"],
        ["Velocity", "VEL"],
        ["Repeat", "TRIG"],
        ["Drone", "HOLD"],
        ["TestTone", "A-440"],
        ["OscBShapeSaw", "∿"],
        ["OscBShapeTri", "△"],
        ["OscBShapePulse", "▯"],
    ]) {
        const label = nodes.get(`ControlLabel_${endpoint}`);
        assert.equal(label.text, expectedLabel, `${endpoint} native label`);
        assert.ok(label.font_size >= 0.014, `${endpoint} label should remain readable`);
        if (!endpoint.startsWith("OscBShape")) {
            assert.ok(label.size[1] >= 0.016, `${endpoint} label should have room for the text`);
        }
    }
    assert.equal(nodes.get("Label_OscillatorBShape").text, "SHAPE");
    assert.equal(nodes.get("Label_WheelDestination").text, "DESTINATION");
});

test("Pro54 control labels clear their controls and the Program heading stays above its buttons", () => {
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
        const isAbove = [
            "OscBShapeSaw",
            "OscBShapeTri",
            "OscBShapePulse",
            "WheelModulationFreqOscA",
            "WheelModulationFreqOscB",
            "WheelModulationPWA",
            "WheelModulationPWB",
            "WheelModulationFilter",
        ].includes(endpoint);
        assert.ok(
            isAbove ? controlY - labelY >= 12 : labelY - controlY >= 15,
            `${endpoint} label overlaps its control`,
        );
        if (endpoint !== "PitchBend" && endpoint !== "ModWheel") {
            assert.equal(label.font_size, 0.014, `${endpoint} should use the compact control-label scale`);
        }
    }
    const cutoff = nodes.get("ControlLabel_FilterCutoff");
    const filterHeading = nodes.get("Label_Filter");
    const filterEnvelopeHeading = nodes.get("Label_FilterEnvelope");
    const renderedFontSize = node => Math.min(node.font_size ?? node.size[1] * 0.7, node.size[1] * 0.8);
    assert.ok(renderedFontSize(cutoff) < renderedFontSize(filterHeading));
    assert.ok(renderedFontSize(cutoff) < renderedFontSize(filterEnvelopeHeading));
    const amplifierRelease = nodes.get("ControlLabel_AmplifierRelease");
    const filterPanel = nodes.get("Panel_Filter");
    const referenceHeight = node => node.size[1] / 0.74 * 358;
    const filterBottom = referenceY(filterPanel.transform.position[1])
        + filterPanel.geometry.parameters.height / 0.74 * 358 / 2;
    const amplifierReleaseBottom = referenceY(amplifierRelease.transform.position[1])
        + referenceHeight(amplifierRelease) / 2;
    assert.ok(filterBottom - amplifierReleaseBottom >= 2, "Control labels should clear the panel border");
    assert.deepEqual(
        ["NEW_AA", "NEW", "OLD"].map(label => nodes.get(`FilterVersion_Label_${label}`).text),
        ["NEW AA", "NEW", "OLD"],
    );
    const newAaLabel = nodes.get("FilterVersion_Label_NEW_AA");
    assert.ok(newAaLabel.font_size > 0.012);
    assert.ok(newAaLabel.size[1] > cutoff.size[1], "Filter-version labels should be more readable than compact knob labels");
    const filterVersionLabelY = label => referenceY(label.transform.position[1]);
    const filterVersionLabelGaps = [
        Math.abs(filterVersionLabelY(nodes.get("FilterVersion_Label_NEW_AA"))
            - filterVersionLabelY(nodes.get("FilterVersion_Label_NEW"))),
        Math.abs(filterVersionLabelY(nodes.get("FilterVersion_Label_NEW"))
            - filterVersionLabelY(nodes.get("FilterVersion_Label_OLD"))),
    ];
    assert.ok(filterVersionLabelGaps.every(gap => gap <= 12.1),
        "Filter-version options should read as one compact group");

    const programHeadingY = referenceY(nodes.get("Label_Program").transform.position[1]);
    const programButtonY = referenceY(nodes.get("ProgrammerRecord").transform.position[1]);
    assert.ok(programHeadingY < programButtonY, "The PROGRAM heading should sit above its buttons");
});

test("Pro54 off toggle switches use dedicated high-contrast materials distinct from the panel", () => {
    const materials = new Map(descriptor.scene.materials.map(material => [material.id, material]));
    const panelEdge = materials.get("panel-edge");
    const switchOff = materials.get("switch-off");
    const switchIndicatorOff = materials.get("switch-indicator-off");
    assert.ok(panelEdge && switchOff && switchIndicatorOff);
    assert.ok(
        switchOff.base_color[0] > panelEdge.base_color[0] * 3,
        "Off switch caps should be noticeably brighter than the section panel behind them",
    );
    const nodes = new Map(descriptor.scene.nodes.map(node => [node.id, node]));
    const offToggle = descriptor.scene.nodes.find(node =>
        node.kind === "interactive"
        && node.interaction.behavior === "toggle"
        && node.interaction.binding?.endpoint_type === "parameter"
        && node.interaction.binding.mapping?.default === 0);
    assert.ok(offToggle);
    const endpointId = offToggle.interaction.binding.endpoint_id;
    assert.equal(nodes.get(`${endpointId}_SwitchCap`).material_refs[0].material_id, "switch-off");
    assert.equal(nodes.get(`${endpointId}_SwitchIndicator`).material_refs[0].material_id, "switch-indicator-off");
});
