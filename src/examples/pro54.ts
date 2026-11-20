import type {
    SceneInteractionBehavior,
    SceneMaterial,
    SceneNode,
    WamGuiSceneDocument,
} from "../descriptor/WamGuiScene.ts";
import type { WAMGuiInitCode } from "../WamGUIGenerator.ts";
import type { CSettingsValues } from "../control/controls/settings/settings.ts";

type ControlSpec = {
    id: string;
    label: string;
    boolean?: boolean;
    minimum?: number;
    maximum?: number;
    step?: number;
    positions?: number;
    default?: number;
};

const nodes: SceneNode[] = [];
const materials: SceneMaterial[] = [
    { id: "frame-black", name: "Frame Black", base_color: [0.018, 0.018, 0.016, 1], metallic: 0.12, roughness: 0.68, alpha_mode: "opaque" as const },
    { id: "panel-dark", name: "Panel Dark Brown", base_color: [0.055, 0.045, 0.040, 1], metallic: 0.05, roughness: 0.58, alpha_mode: "opaque" as const },
    { id: "panel-edge", name: "Panel Edge", base_color: [0.11, 0.095, 0.075, 1], metallic: 0.12, roughness: 0.48, alpha_mode: "opaque" as const },
    { id: "wood", name: "Wood Strip", base_color: [0.34, 0.135, 0.055, 1], metallic: 0, roughness: 0.56, alpha_mode: "opaque" as const },
    { id: "knob", name: "Plastic Knob", base_color: [0.028, 0.028, 0.026, 1], metallic: 0.04, roughness: 0.74, alpha_mode: "opaque" as const },
    { id: "pointer", name: "Cream Pointer", base_color: [0.72, 0.68, 0.57, 1], metallic: 0.10, roughness: 0.52, alpha_mode: "opaque" as const },
    { id: "switch-dark", name: "Switch Dark", base_color: [0.035, 0.035, 0.033, 1], metallic: 0.10, roughness: 0.60, alpha_mode: "opaque" as const },
    { id: "led-red", name: "Red LED", base_color: [0.72, 0.015, 0.015, 1], metallic: 0, roughness: 0.28, emissive_color: [0.55, 0.008, 0.008], alpha_mode: "opaque" as const },
    { id: "key-white", name: "Warm White Key", base_color: [0.82, 0.78, 0.68, 1], metallic: 0, roughness: 0.44, alpha_mode: "opaque" as const },
    { id: "key-black", name: "Black Key", base_color: [0.018, 0.018, 0.017, 1], metallic: 0.05, roughness: 0.50, alpha_mode: "opaque" as const },
];

function transform(position: [number, number, number] = [0, 0, 0], rotation: [number, number, number] = [0, 0, 0]): {
    position: [number, number, number];
    rotation: [number, number, number];
    scale: [number, number, number];
} {
    return { position, rotation, scale: [1, 1, 1] };
}

function group(id: string, name: string, parent: string | null = null, position: [number, number, number] = [0, 0, 0]): void {
    nodes.push({
        id, name, kind: "group", parent,
        transform: transform(position),
        pivot: [0, 0, 0], visible: true, locked: false,
    });
}

function primitive(
    id: string,
    name: string,
    parent: string,
    type: "box" | "cylinder" | "rounded",
    parameters: Record<string, number>,
    position: [number, number, number],
    material: string,
    rotation: [number, number, number] = [0, 0, 0],
): void {
    nodes.push({
        id, name, kind: "primitive", parent,
        transform: transform(position, rotation),
        pivot: [0, 0, 0], visible: true, locked: false,
        geometry: { type, parameters },
        material_refs: [{ material_id: material }],
    });
}

function text(id: string, name: string, parent: string, value: string, position: [number, number, number], size: [number, number]): void {
    nodes.push({
        id, name, kind: "visual", visual_type: "text", parent,
        transform: transform(position),
        pivot: [0, 0, 0], visible: true, locked: false,
        text: value, font_family: "Arial", font_size: 0.18, size,
        material_refs: [{ material_id: "pointer" }],
    });
}

function interactiveKnob(spec: ControlSpec, parent: string, position: [number, number, number], radius = 0.022): void {
    const boolean = spec.boolean === true;
    const maximum = spec.maximum ?? (boolean ? 1 : 100);
    const minimum = spec.minimum ?? (boolean ? 0 : 0);
    const defaultValue = spec.default ?? (boolean ? 0 : (maximum - minimum) / 2);
    const behavior: SceneInteractionBehavior = boolean ? "toggle" : spec.positions ? "multi_position" : "rotary";
    nodes.push({
        id: `${spec.id}_Control`,
        name: spec.label,
        kind: "interactive",
        parent,
        transform: transform(position),
        pivot: [0, 0, 0],
        visible: true,
        locked: false,
        interaction: {
            behavior,
            pivot: [0, 0, 0],
            axis: boolean ? [1, 0, 0] : [0, 0, 1],
            rest_pose: { position: [0, 0, 0], rotation: boolean ? [-0.18, 0, 0] : [0, 0, 0] },
            min_pose: { rotation: boolean ? [-0.18, 0, 0] : [0, 0, -2.356194] },
            max_pose: { rotation: boolean ? [0.18, 0, 0] : [0, 0, 2.356194] },
            input_mapping: { mode: boolean ? "button" : "angular", sensitivity: 1 },
            binding: {
                endpoint_id: spec.id,
                endpoint_type: "parameter",
                label: spec.label,
                mapping: {
                    minimum,
                    maximum,
                    step: boolean ? 1 : spec.step ?? (spec.positions ? (maximum - minimum) / (spec.positions - 1) : 0),
                    default: defaultValue,
                    clamp: "clamp",
                },
            },
        },
    });
    if (boolean) {
        primitive(`${spec.id}_SwitchHousing`, `${spec.label} switch housing`, `${spec.id}_Control`, "rounded",
            { width: 0.032, height: 0.026, depth: 0.012, radius: 0.004, segments: 3 },
            [0, 0, -0.012], "switch-dark");
        primitive(`${spec.id}_SwitchCap`, `${spec.label} switch cap`, `${spec.id}_Control`, "rounded",
            { width: 0.018, height: 0.012, depth: 0.016, radius: 0.003, segments: 3 },
            [0, 0.004, 0.003], spec.default === 1 ? "led-red" : "panel-edge");
        primitive(`${spec.id}_SwitchIndicator`, `${spec.label} indicator`, `${spec.id}_Control`, "box",
            { width: 0.006, height: 0.003, depth: 0.002 },
            [0, -0.011, 0.015], spec.default === 1 ? "led-red" : "panel-edge");
    } else {
        primitive(`${spec.id}_Washer`, `${spec.label} washer`, `${spec.id}_Control`, "cylinder",
            { diameter: radius * 2.45, height: 0.003, tessellation: 32 }, [0, 0, -0.012], "panel-edge", [Math.PI / 2, 0, 0]);
        primitive(`${spec.id}_Body`, `${spec.label} knob`, `${spec.id}_Control`, "cylinder",
            { diameter: radius * 2, height: 0.022, tessellation: 32 }, [0, 0, 0], "knob", [Math.PI / 2, 0, 0]);
        primitive(`${spec.id}_Pointer`, `${spec.label} pointer`, `${spec.id}_Control`, "box",
            { width: 0.0025, height: radius * 0.85, depth: 0.003 }, [0, radius * 0.38, radius * 0.72 + 0.006], "pointer");
    }
}

group("Pro54", "Pro54");
group("Chassis", "Chassis", "Pro54");
primitive("Chassis_Main", "Main chassis", "Chassis", "rounded",
    { width: 1.60, height: 0.74, depth: 0.52, radius: 0.025, segments: 8 },
    [0, 0.37, 0], "frame-black");
primitive("Panel_Main", "Main control panel", "Chassis", "rounded",
    { width: 1.48, height: 0.51, depth: 0.025, radius: 0.012, segments: 6 },
    [0, 0.49, 0.272], "panel-dark");
primitive("WoodStrip", "Wood strip", "Chassis", "rounded",
    { width: 1.48, height: 0.075, depth: 0.032, radius: 0.008, segments: 5 },
    [0, 0.194, 0.285], "wood");
primitive("Keyboard_Bed", "Keyboard bed", "Chassis", "rounded",
    { width: 1.42, height: 0.21, depth: 0.035, radius: 0.008, segments: 5 },
    [0, 0.105, 0.300], "frame-black");

group("Controls", "Controls", "Pro54");

const sections = [
    "PolyMod", "OscillatorA", "Mixer", "Filter", "FilterEnvelope",
    "Delay", "LFO", "OscillatorB", "WheelModulation", "Performance",
    "AmplifierEnvelope", "Master",
] as const;

for (const section of sections) {
    group(`Section_${section}`, section, "Controls");
}

const polyMod: ControlSpec[] = [
    { id: "PolyModFilterEnv", label: "Poly Mod Filt Env", default: 37.7953 },
    { id: "PolyModOscB", label: "Poly Mod Osc B", default: 50.3937 },
    { id: "PolyModFreqA", label: "Poly Mod Freq A", boolean: true, maximum: 1, default: 1 },
    { id: "PolyModPWA", label: "Poly Mod PW A", boolean: true, maximum: 1, default: 0 },
    { id: "PolyModFilt", label: "Poly Mod Filter", boolean: true, maximum: 1, default: 0 },
];
const oscA: ControlSpec[] = [
    { id: "OscAFreq", label: "Oscillator A Frequency", default: 63.7795 },
    { id: "OscASaw", label: "Oscillator A Saw", boolean: true, maximum: 1, default: 1 },
    { id: "OscAPulse", label: "Oscillator A Pulse", boolean: true, maximum: 1, default: 0 },
    { id: "OscAPW", label: "Oscillator A Pulse Width", default: 19.685 },
    { id: "OscASync", label: "Oscillator A Sync", boolean: true, maximum: 1, default: 1 },
];
const mixer: ControlSpec[] = [
    { id: "MixerOscALevel", label: "Mixer Oscillator A", default: 61.4173 },
    { id: "MixerOscBLevel", label: "Mixer Oscillator B", default: 100 },
    { id: "MixerNoiseLevel", label: "Mixer Noise", default: 0 },
    { id: "ExternalInputLevel", label: "Mixer External Input", default: 0 },
];
const filter: ControlSpec[] = [
    { id: "FilterCutoff", label: "Filter Cutoff", default: 29.9213 },
    { id: "FilterResonance", label: "Filter Resonance", default: 29.1339 },
    { id: "FilterEnvAmt", label: "Filter Envelope Amount", default: 37.0079 },
    { id: "FilterKeyboardTracking", label: "Filter Keyboard Follow", default: 100 },
    { id: "FilterHPF", label: "Filter High Pass", boolean: true, maximum: 1, default: 0 },
    { id: "FilterInvertEnv", label: "Invert Filter Envelope", boolean: true, maximum: 1, default: 0 },
];
const filterEnvelope: ControlSpec[] = [
    { id: "FilterAttack", label: "Filter Attack", default: 0 },
    { id: "FilterDecay", label: "Filter Decay", default: 68.5039 },
    { id: "FilterSustain", label: "Filter Sustain", default: 0 },
    { id: "FilterRelease", label: "Filter Release", default: 65.3543 },
];
const delay: ControlSpec[] = [
    { id: "DelayTime", label: "Delay Time", default: 68.5039 },
    { id: "DelaySpread", label: "Delay Spread", default: 41.7323 },
    { id: "DelayDepth", label: "Delay Depth", default: 0 },
    { id: "DelayRate", label: "Delay Rate", default: 0 },
    { id: "DelayFeedback", label: "Delay Feedback", default: 26.7717 },
    { id: "DelayHiCut", label: "Delay High Cut", default: 30.7087 },
    { id: "DelayLoCut", label: "Delay Low Cut", default: 70.0787 },
    { id: "DelayINV", label: "Invert Delay", boolean: true, maximum: 1, default: 0 },
    { id: "DelayON", label: "Delay On", boolean: true, maximum: 1, default: 1 },
    { id: "DelayWet", label: "Delay Wet", default: 20.4724 },
    { id: "DelaySync", label: "Delay Sync", boolean: true, maximum: 1, default: 0 },
    { id: "DelayMidi", label: "Delay MIDI Sync", boolean: true, maximum: 1, default: 0 },
];
const lfo: ControlSpec[] = [
    { id: "LfoMidiSync", label: "LFO MIDI Sync", boolean: true, maximum: 1, default: 0 },
    { id: "LfoFrequency", label: "LFO Frequency", default: 73.2283 },
    { id: "LfoShapeSaw", label: "LFO Saw", boolean: true, maximum: 1, default: 0 },
    { id: "LfoShapeTri", label: "LFO Triangle", boolean: true, maximum: 1, default: 0 },
    { id: "LfoShapePulse", label: "LFO Pulse", boolean: true, maximum: 1, default: 1 },
];
const oscB: ControlSpec[] = [
    { id: "OscBFreq", label: "Oscillator B Frequency", default: 25.1968 },
    { id: "OscBFreqFine", label: "Oscillator B Fine", default: 0 },
    { id: "OscBShapeSaw", label: "Oscillator B Saw", boolean: true, maximum: 1, default: 0 },
    { id: "OscBShapeTri", label: "Oscillator B Triangle", boolean: true, maximum: 1, default: 1 },
    { id: "OscBShapePulse", label: "Oscillator B Pulse", boolean: true, maximum: 1, default: 0 },
    { id: "OscBPWAmount", label: "Oscillator B Pulse Width", default: 11.0236 },
    { id: "OscBSubOsc", label: "Oscillator B Sub Osc", boolean: true, maximum: 1, default: 0 },
    { id: "OscBKKeyboardTracking", label: "Oscillator B Key Follow", boolean: true, maximum: 1, default: 1 },
];
const wheel: ControlSpec[] = [
    { id: "WheelModulationLfoNoise", label: "Wheel LFO/Noise", default: 0 },
    { id: "WheelModulationFreqOscA", label: "Wheel Frequency A", boolean: true, maximum: 1, default: 1 },
    { id: "WheelModulationFreqOscB", label: "Wheel Frequency B", boolean: true, maximum: 1, default: 0 },
    { id: "WheelModulationPWA", label: "Wheel Pulse Width A", boolean: true, maximum: 1, default: 0 },
    { id: "WheelModulationPWB", label: "Wheel Pulse Width B", boolean: true, maximum: 1, default: 0 },
    { id: "WheelModulationFilter", label: "Wheel Filter", boolean: true, maximum: 1, default: 0 },
];
const performance: ControlSpec[] = [
    { id: "Glide", label: "Glide", default: 0 },
    { id: "Unison", label: "Unison", boolean: true, maximum: 1, default: 0 },
    { id: "Release", label: "Release", boolean: true, maximum: 1, default: 1 },
    { id: "Velocity", label: "Velocity", boolean: true, maximum: 1, default: 1 },
    { id: "Repeat", label: "Repeat", boolean: true, maximum: 1, default: 0 },
    { id: "Drone", label: "Drone", boolean: true, maximum: 1, default: 0 },
];
const ampEnvelope: ControlSpec[] = [
    { id: "AmplifierAttack", label: "Amplifier Attack", default: 0 },
    { id: "AmplifierDecay", label: "Amplifier Decay", default: 61.4173 },
    { id: "AmplifierSustain", label: "Amplifier Sustain", default: 71.6535 },
    { id: "AmplifierRelease", label: "Amplifier Release", default: 37.7953 },
];
const master: ControlSpec[] = [
    { id: "Analog", label: "Analog", default: 33.0709 },
    { id: "MasterTune", label: "Master Tune", default: 50 },
    { id: "Volume", label: "Master Volume", default: 100 },
    { id: "ModWheel", label: "Modulation Wheel", default: 0 },
    { id: "PitchBend", label: "Pitch Bend", default: 50 },
    { id: "FilterVersion", label: "Filter Version", minimum: 0, maximum: 1, positions: 3, default: 0 },
    { id: "ActiveVoices", label: "Active Voices", minimum: 1, maximum: 32, step: 1, default: 5 },
    { id: "TestTone", label: "Test Tone", boolean: true, maximum: 1, default: 0 },
];

const layouts: Array<{ section: string; specs: ControlSpec[]; xStart: number; yStart: number; columns: number }> = [
    { section: "PolyMod", specs: polyMod, xStart: -0.70, yStart: 0.67, columns: 3 },
    { section: "OscillatorA", specs: oscA, xStart: -0.48, yStart: 0.67, columns: 3 },
    { section: "Mixer", specs: mixer, xStart: -0.25, yStart: 0.67, columns: 2 },
    { section: "Filter", specs: filter, xStart: 0.00, yStart: 0.67, columns: 3 },
    { section: "Delay", specs: delay, xStart: 0.30, yStart: 0.67, columns: 4 },
    { section: "FilterEnvelope", specs: filterEnvelope, xStart: -0.70, yStart: 0.48, columns: 2 },
    { section: "OscillatorB", specs: oscB, xStart: -0.48, yStart: 0.48, columns: 4 },
    { section: "LFO", specs: lfo, xStart: -0.15, yStart: 0.48, columns: 3 },
    { section: "WheelModulation", specs: wheel, xStart: 0.09, yStart: 0.48, columns: 3 },
    { section: "AmplifierEnvelope", specs: ampEnvelope, xStart: 0.34, yStart: 0.48, columns: 2 },
    { section: "Performance", specs: performance, xStart: -0.70, yStart: 0.33, columns: 3 },
    { section: "Master", specs: master, xStart: 0.02, yStart: 0.33, columns: 4 },
];

for (const layout of layouts) {
    const rowCount = Math.ceil(layout.specs.length / layout.columns);
    const panelHeight = rowCount * 0.068 + 0.050;
    const panelCenterX = layout.xStart + (layout.columns - 1) * 0.036;
    const panelWidth = Math.max(0.12, layout.columns * 0.072 + 0.030);
    primitive(`Panel_${layout.section}`, `${layout.section} panel`, `Section_${layout.section}`, "rounded",
        { width: panelWidth, height: panelHeight, depth: 0.008, radius: 0.003, segments: 3 },
        [panelCenterX, layout.yStart - (rowCount - 1) * 0.034, 0.294],
        "panel-edge");
    text(`Label_${layout.section}`, `${layout.section} label`, `Section_${layout.section}`, layout.section.toUpperCase().replaceAll("OSCILLATOR", "OSC"), [
        panelCenterX,
        layout.yStart + 0.052,
        0.301,
    ], [Math.min(0.22, panelWidth - 0.02), 0.026]);
    layout.specs.forEach((spec, index) => {
        const column = index % layout.columns;
        const row = Math.floor(index / layout.columns);
        const spacing = 0.072;
        const x = layout.xStart + column * spacing;
        const y = layout.yStart - row * 0.068;
        interactiveKnob(spec, `Section_${layout.section}`, [x, y, 0.306], spec.boolean ? 0.018 : 0.022);
    });
}

group("Keyboard", "Keyboard", "Pro54");
primitive("Keyboard_FrontLip", "Keyboard front lip", "Keyboard", "rounded",
    { width: 1.42, height: 0.020, depth: 0.035, radius: 0.004, segments: 3 },
    [0, 0.012, 0.350], "frame-black");

// The reused LivePianoN3D keyboard covers MIDI 36–84: 49 chromatic keys,
// comprising 29 white keys and 20 black keys.
const firstMidiNote = 36;
const lastMidiNote = 84;
const blackPitchClasses = new Set([1, 3, 6, 8, 10]);
const whiteNotes = Array.from({ length: lastMidiNote - firstMidiNote + 1 }, (_, index) => firstMidiNote + index)
    .filter(note => !blackPitchClasses.has(note % 12));
const whiteKeyCount = whiteNotes.length;
const whiteKeyWidth = 1.32 / whiteKeyCount;
for (let index = 0; index < whiteNotes.length; index++) {
    const x = -0.66 + whiteKeyWidth / 2 + index * whiteKeyWidth;
    primitive(`WhiteKey_${whiteNotes[index]}`, `White key MIDI ${whiteNotes[index]}`, "Keyboard", "box",
        { width: whiteKeyWidth * 0.88, height: 0.018, depth: 0.205 },
        [x, 0.105, 0.350], "key-white");
}

for (let note = firstMidiNote; note <= lastMidiNote; note++) {
    if (!blackPitchClasses.has(note % 12)) continue;
    const whiteKeysBefore = whiteNotes.filter(whiteNote => whiteNote < note).length;
    const x = -0.66 + whiteKeyWidth * whiteKeysBefore;
    primitive(`BlackKey_${note}`, `Black key MIDI ${note}`, "Keyboard", "box",
        { width: whiteKeyWidth * 0.58, height: 0.024, depth: 0.128 },
        [x, 0.125, 0.385], "key-black");
}

group("Displays", "Displays", "Pro54");
primitive("ProgramDisplayBezel", "Program display bezel", "Displays", "rounded",
    { width: 0.105, height: 0.060, depth: 0.008, radius: 0.004, segments: 4 },
    [0.57, 0.58, 0.305], "frame-black");
text("ProgramDisplay", "Program display", "Displays", "05",
    [0.57, 0.58, 0.311], [0.090, 0.040]);

const allParameterSpecs = [
    ...polyMod,
    ...oscA,
    ...mixer,
    ...filter,
    ...filterEnvelope,
    ...delay,
    ...lfo,
    ...oscB,
    ...wheel,
    ...performance,
    ...ampEnvelope,
    ...master,
];

const previewColumns = 6;
const previewControls: {
    control: string;
    values: CSettingsValues;
    x: number;
    y: number;
    width: number;
    height: number;
}[] = allParameterSpecs.map((spec, index) => {
    const column = index % previewColumns;
    const row = Math.floor(index / previewColumns);
    return {
        control: spec.boolean ? "toggle_switch" : "rotary_knob",
        values: (spec.boolean
            ? {
                "On Color": "#b52d2d",
                "Off Color": "#303238",
                Target: spec.id,
            }
            : {
                "Base Color": "#222222",
                "Cursor Color": "#bdb6a2",
                Target: spec.id,
            }) as CSettingsValues,
        x: 0.008 + column * 0.162,
        y: 0.025 + row * 0.075,
        width: 0.145,
        height: 0.058,
    };
});

const displayRow = Math.ceil(allParameterSpecs.length / previewColumns);
previewControls.push(
    {
        control: "numeric_display",
        values: {
            "Target 1": "Volume",
            "Target 2": "FilterCutoff",
            "Display Format": "parameter",
            "Decimal Places": 2,
            Units: "",
        },
        x: 0.008,
        y: 0.025 + displayRow * 0.075,
        width: 0.194,
        height: 0.078,
    },
    {
        control: "midi_input_control",
        values: {},
        x: 0.720,
        y: 0.025 + displayRow * 0.075,
        width: 0.100,
        height: 0.078,
    },
    {
        control: "input_control",
        values: {},
        x: 0.830,
        y: 0.025 + displayRow * 0.075,
        width: 0.100,
        height: 0.078,
    },
    {
        control: "output_control",
        values: {},
        x: 0.940,
        y: 0.025 + displayRow * 0.075,
        width: 0.050,
        height: 0.078,
    },
);

const scene: WamGuiSceneDocument = {
    schema_version: 1,
    coordinate_system: "wam3d-editor-lh-y-up-meter-v1",
    transform_convention: "wam3dgenerator.trs-rz-ry-rx-radians.v1",
    materials,
    nodes,
    vendor_extension: {
        keyboard: {
            reuse: "LivePianoN3D",
            range: [36, 84],
            node_id: "Keyboard",
            position: [0, 0.105, 0.350],
            root_scale: [1.32, 1, 1.5],
        },
    },
};

export const Pro54Example: WAMGuiInitCode = {
    wam_url: "https://wam-4tt.pages.dev/Pro54/index.js",
    schema_version: 2,
    required_features: [
        "wam3dgenerator.scene-graph.v1",
        "wam3dgenerator.world-width.v1",
        "wam3dgenerator.widget.rotary_knob.v1",
        "wam3dgenerator.widget.toggle_switch.v1",
        "wam3dgenerator.widget.numeric_display.v1",
    ],
    editor_features: [],
    world_width: 1.60,
    aspect_ratio: 2.162,
    size: 1,
    top_color: "#17140f",
    bottom_color: "#080808",
    face_color: "#111111",
    shape: "rectangle",
    outline_width: 0.002,
    outline_color: "#000000",
    controls: previewControls,
    scene,
};
