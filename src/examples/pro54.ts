import type {
    SceneInteractionBehavior,
    SceneMaterial,
    SceneNode,
    SceneVisualNode,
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
    { id: "switch-off", name: "Switch Off", base_color: [0.42, 0.38, 0.33, 1], metallic: 0.10, roughness: 0.34, emissive_color: [0.045, 0.04, 0.034], alpha_mode: "opaque" as const },
    { id: "switch-indicator-off", name: "Switch Indicator Off", base_color: [0.28, 0.05, 0.035, 1], metallic: 0, roughness: 0.30, emissive_color: [0.04, 0.006, 0.004], alpha_mode: "opaque" as const },
    { id: "led-red", name: "Red LED", base_color: [0.72, 0.015, 0.015, 1], metallic: 0, roughness: 0.28, emissive_color: [0.55, 0.008, 0.008], alpha_mode: "opaque" as const },
    { id: "program-button-off", name: "Program Button Off", base_color: [0.26, 0.25, 0.22, 1], metallic: 0.18, roughness: 0.34, emissive_color: [0.02, 0.019, 0.016], alpha_mode: "opaque" as const },
    { id: "program-button-on", name: "Program Button On", base_color: [0.82, 0.80, 0.73, 1], metallic: 0.16, roughness: 0.28, emissive_color: [0.13, 0.12, 0.08], alpha_mode: "opaque" as const },
    { id: "record-button-off", name: "Record Button Off", base_color: [0.32, 0.10, 0.04, 1], metallic: 0.08, roughness: 0.36, emissive_color: [0.03, 0.008, 0.003], alpha_mode: "opaque" as const },
    { id: "record-button-on", name: "Record Button On", base_color: [0.96, 0.31, 0.055, 1], metallic: 0.05, roughness: 0.26, emissive_color: [0.48, 0.09, 0.012], alpha_mode: "opaque" as const },
    { id: "group-line", name: "Control Group Line", base_color: [0.24, 0.21, 0.17, 1], metallic: 0.12, roughness: 0.52, alpha_mode: "opaque" as const },
    { id: "key-white", name: "Warm White Key", base_color: [0.82, 0.78, 0.68, 1], metallic: 0, roughness: 0.44, alpha_mode: "opaque" as const },
    { id: "key-black", name: "Black Key", base_color: [0.018, 0.018, 0.017, 1], metallic: 0.05, roughness: 0.50, alpha_mode: "opaque" as const },
    { id: "display-dark", name: "Display Dark Red", base_color: [0.055, 0.008, 0.006, 1], metallic: 0, roughness: 0.38, emissive_color: [0.12, 0.008, 0.004], alpha_mode: "opaque" as const },
    { id: "midi-lamp-housing", name: "MIDI Lamp Housing", base_color: [0.025, 0.023, 0.021, 1], metallic: 0.16, roughness: 0.48, alpha_mode: "opaque" as const },
    { id: "midi-lamp-off", name: "MIDI Lamp Off", base_color: [0.19, 0.012, 0.009, 1], metallic: 0, roughness: 0.30, emissive_color: [0.045, 0.002, 0.001], alpha_mode: "opaque" as const },
    { id: "midi-lamp-on", name: "MIDI Lamp On", base_color: [1, 0.025, 0.012, 1], metallic: 0, roughness: 0.24, emissive_color: [1, 0.012, 0.004], alpha_mode: "opaque" as const },
    { id: "filter-lamp-new-aa-off", name: "NEW AA Lamp Off", base_color: [0.025, 0.045, 0.18, 1], metallic: 0, roughness: 0.30, emissive_color: [0.004, 0.008, 0.035], alpha_mode: "opaque" as const },
    { id: "filter-lamp-new-off", name: "NEW Lamp Off", base_color: [0.18, 0.015, 0.008, 1], metallic: 0, roughness: 0.30, emissive_color: [0.035, 0.002, 0.001], alpha_mode: "opaque" as const },
    { id: "filter-lamp-old-off", name: "OLD Lamp Off", base_color: [0.22, 0.018, 0.008, 1], metallic: 0, roughness: 0.30, emissive_color: [0.04, 0.002, 0.001], alpha_mode: "opaque" as const },
    { id: "filter-lamp-new-aa-on", name: "NEW AA Lamp On", base_color: [0.25, 0.72, 0.88, 1], metallic: 0, roughness: 0.24, emissive_color: [0.08, 0.34, 0.52], alpha_mode: "opaque" as const },
    { id: "filter-lamp-new-on", name: "NEW Lamp On", base_color: [0.90, 0.12, 0.045, 1], metallic: 0, roughness: 0.24, emissive_color: [0.55, 0.035, 0.008], alpha_mode: "opaque" as const },
    { id: "filter-lamp-old-on", name: "OLD Lamp On", base_color: [1, 0.20, 0.035, 1], metallic: 0, roughness: 0.24, emissive_color: [0.68, 0.07, 0.008], alpha_mode: "opaque" as const },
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
    interactionValue?: number,
): void {
    nodes.push({
        id, name, kind: "primitive", parent,
        transform: transform(position, rotation),
        pivot: [0, 0, 0], visible: true, locked: false,
        geometry: { type, parameters },
        ...(interactionValue === undefined ? {} : { interaction_value: interactionValue }),
        material_refs: [{ material_id: material }],
    });
}

function text(
    id: string,
    name: string,
    parent: string,
    value: string,
    position: [number, number, number],
    size: [number, number],
    value_binding?: SceneVisualNode["value_binding"],
    fontSize = 0.18,
    style: Pick<SceneVisualNode, "font_family" | "text_color" | "text_style"> = {},
): void {
    nodes.push({
        id, name, kind: "visual", visual_type: "text", parent,
        transform: transform(position),
        pivot: [0, 0, 0], visible: true, locked: false,
        text: value, font_family: "Arial", font_size: fontSize, size,
        ...(value_binding ? { value_binding } : {}),
        ...style,
        material_refs: [{ material_id: "pointer" }],
    });
}

const referenceWidth = 762;
const referenceHeight = 358;
const instrumentWidth = 1.60;
const instrumentHeight = 0.74;
const keyboardLipWidth = 1.42;
const performanceWheelOffsetX = 0.015;
const controlPlaneTop = 8;
const controlPlaneBottom = 202;
const controlPlaneVerticalScale = 1.2;

function controlPlaneY(y: number): number {
    return y <= controlPlaneBottom
        ? controlPlaneTop + (y - controlPlaneTop) * controlPlaneVerticalScale
        : y;
}

function referencePosition(x: number, y: number): [number, number] {
    return [
        (0.5 - x / referenceWidth) * instrumentWidth,
        instrumentHeight - y / referenceHeight * instrumentHeight,
    ];
}

function referenceSize(width: number, height: number): [number, number] {
    return [
        width / referenceWidth * instrumentWidth,
        height / referenceHeight * instrumentHeight,
    ];
}

const keyboardOffsetX = referencePosition(84, 0)[0]
    + performanceWheelOffsetX
    - keyboardLipWidth / 2;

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
            { width: 0.026, height: 0.038, depth: 0.012, radius: 0.004, segments: 3 },
            [0, 0, -0.009], "switch-dark");
        primitive(`${spec.id}_SwitchCap`, `${spec.label} switch cap`, `${spec.id}_Control`, "rounded",
            { width: 0.018, height: 0.026, depth: 0.016, radius: 0.003, segments: 3 },
            [0, 0.004, 0.003], spec.default === 1 ? "led-red" : "switch-off");
        primitive(`${spec.id}_SwitchIndicator`, `${spec.label} indicator`, `${spec.id}_Control`, "box",
            { width: 0.006, height: 0.003, depth: 0.002 },
            [0, -0.011, 0.015], spec.default === 1 ? "led-red" : "switch-indicator-off");
    } else {
        primitive(`${spec.id}_Washer`, `${spec.label} washer`, `${spec.id}_Control`, "cylinder",
            { diameter: radius * 2.45, height: 0.003, tessellation: 32 }, [0, 0, -0.012], "panel-edge", [Math.PI / 2, 0, 0]);
        primitive(`${spec.id}_Body`, `${spec.label} knob`, `${spec.id}_Control`, "cylinder",
            { diameter: radius * 2, height: 0.022, tessellation: 32 }, [0, 0, 0], "knob", [Math.PI / 2, 0, 0]);
        primitive(`${spec.id}_Pointer`, `${spec.label} pointer`, `${spec.id}_Control`, "box",
            { width: 0.0025, height: radius * 0.85, depth: 0.003 }, [0, radius * 0.38, radius * 0.72 + 0.006], "pointer");
    }
}

function interactiveSlider(spec: ControlSpec, parent: string, position: [number, number, number]): void {
    const minimum = spec.minimum ?? 0;
    const maximum = spec.maximum ?? 100;
    const defaultValue = spec.default ?? (maximum - minimum) / 2;
    primitive(`${spec.id}_Track`, `${spec.label} track`, parent, "rounded",
        { width: 0.026, height: 0.148, depth: 0.014, radius: 0.004, segments: 3 },
        [position[0], position[1], position[2] - 0.018], "switch-dark");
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
            behavior: "slider",
            pivot: [0, 0, 0],
            axis: [0, 1, 0],
            rest_pose: { position: [0, 0, 0], rotation: [0, 0, 0] },
            min_pose: { position: [0, -0.052, 0], rotation: [0, 0, 0] },
            max_pose: { position: [0, 0.052, 0], rotation: [0, 0, 0] },
            input_mapping: { mode: "axis", sensitivity: 1 },
            binding: {
                endpoint_id: spec.id,
                endpoint_type: "parameter",
                label: spec.label,
                mapping: {
                    minimum,
                    maximum,
                    step: spec.step ?? 0,
                    default: defaultValue,
                    clamp: "clamp",
                },
            },
        },
    });
    primitive(`${spec.id}_Handle`, `${spec.label} handle`, `${spec.id}_Control`, "rounded",
        { width: 0.024, height: 0.028, depth: 0.018, radius: 0.004, segments: 3 },
        [0, 0, 0], "panel-edge");
}

function interactiveEvent(
    id: string,
    name: string,
    endpointId: string,
    parent: string,
    position: [number, number, number],
    behavior: SceneInteractionBehavior,
): void {
    nodes.push({
        id,
        name,
        kind: "interactive",
        parent,
        transform: transform(position),
        pivot: [0, 0, 0],
        visible: true,
        locked: false,
        interaction: {
            behavior,
            pivot: [0, 0, 0],
            axis: [0, 0, 1],
            input_mapping: { mode: behavior === "rotary" ? "angular" : "button", sensitivity: 1 },
            binding: { endpoint_id: endpointId, endpoint_type: "event", label: name },
        },
    });
}

function interactiveValueDisplay(
    spec: ControlSpec,
    parent: string,
    position: [number, number, number],
    size: [number, number],
): void {
    const minimum = spec.minimum ?? 0;
    const maximum = spec.maximum ?? 100;
    const defaultValue = spec.default ?? (maximum - minimum) / 2;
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
            behavior: "rotary",
            pivot: [0, 0, 0],
            axis: [0, 0, 1],
            input_mapping: { mode: "angular", sensitivity: 1 },
            binding: {
                endpoint_id: spec.id,
                endpoint_type: "parameter",
                label: spec.label,
                mapping: {
                    minimum,
                    maximum,
                    step: spec.step ?? 0,
                    default: defaultValue,
                    clamp: "clamp",
                },
            },
        },
    });
    primitive(`${spec.id}_ScreenFrame`, `${spec.label} screen frame`, `${spec.id}_Control`, "rounded",
        { width: size[0], height: size[1], depth: 0.008, radius: 0.003, segments: 3 },
        [0, 0, 0.002], "frame-black");
    primitive(`${spec.id}_Screen`, `${spec.label} screen`, `${spec.id}_Control`, "rounded",
        { width: size[0] * 0.86, height: size[1] * 0.82, depth: 0.003, radius: 0.001, segments: 3 },
        [0, 0, 0.008], "display-dark");
    text(`${spec.id}_Readout`, `${spec.label} readout`, `${spec.id}_Control`, "05",
        [0, 0, 0.011], [size[0] * 0.84, size[1] * 0.74],
        { source: "parameter", endpoint_id: spec.id, format: "integer_2digit" }, 0.013,
        { text_style: "seven_segment", text_color: "#ff1717" });
}

function interactiveFilterSelector(
    spec: ControlSpec,
    parent: string,
    position: [number, number, number],
): void {
    const minimum = spec.minimum ?? 0;
    const maximum = spec.maximum ?? 1;
    const [centerX, centerY] = referencePosition(49, controlPlaneY(176));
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
            behavior: "multi_position",
            pivot: [0, 0, 0],
            axis: [0, 0, 1],
            rest_pose: { rotation: [0, 0, 0] },
            min_pose: { rotation: [0, 0, 0] },
            max_pose: { rotation: [0, 0, 0] },
            input_mapping: { mode: "button", sensitivity: 1 },
            binding: {
                endpoint_id: spec.id,
                endpoint_type: "parameter",
                label: spec.label,
                mapping: {
                    minimum,
                    maximum,
                    step: spec.step ?? (maximum - minimum) / ((spec.positions ?? 2) - 1),
                    default: spec.default ?? minimum,
                    clamp: "clamp",
                },
            },
        },
    });

    for (const [index, [label, y, inactiveMaterial]] of ([
        ["NEW AA", 172, "filter-lamp-new-aa-off"],
        ["NEW", 182, "filter-lamp-new-off"],
        ["OLD", 192, "filter-lamp-old-off"],
    ] as const).entries()) {
        const [lampX, lampY] = referencePosition(25, controlPlaneY(y));
        const [labelX, labelY] = referencePosition(54, controlPlaneY(y));
        primitive(
            `FilterVersion_Lamp_${index}`,
            `${label} filter-version lamp`,
            `${spec.id}_Control`,
            "cylinder",
            { diameter: 0.009, height: 0.004, tessellation: 24 },
            [lampX - centerX, lampY - centerY, 0.006],
            inactiveMaterial,
            [Math.PI / 2, 0, 0],
            1 - index / 2,
        );
        text(
            `FilterVersion_Label_${label.replace(" ", "_")}`,
            `${label} filter-version label`,
            `${spec.id}_Control`,
            label,
            [labelX - centerX, labelY - centerY, 0.005],
            referenceSize(45, 10),
            undefined,
            0.014,
        );
    }
}

function programDigitControl(
    id: string,
    digit: "hundreds" | "tens" | "ones",
    x: number,
): void {
    const digitX = x + (x < 261 ? -5 : x > 261 ? 5 : 0);
    const [positionX, positionY] = referencePosition(digitX, controlPlaneY(176));
    interactiveEvent(id, `Program ${digit} digit`, `pro54:program-digit-${digit}`, "Displays",
        [positionX, positionY, 0.306], "rotary");
    primitive(`${id}_Frame`, `Program ${digit} display frame`, id, "rounded",
        { width: 0.028, height: 0.036, depth: 0.008, radius: 0.003, segments: 3 },
        [0, 0, 0.002], "frame-black");
    primitive(`${id}_Screen`, `Program ${digit} screen`, id, "rounded",
        { width: 0.022, height: 0.029, depth: 0.003, radius: 0.001, segments: 3 },
        [0, 0, 0.008], "display-dark");
    const format = digit === "hundreds"
        ? "program_digit_hundreds"
        : digit === "tens" ? "program_digit_tens" : "program_digit_ones";
    text(`${id}_Readout`, `Program ${digit} readout`, id, "1",
        [0, 0, 0.011], [0.020, 0.025],
        { source: "state", endpoint_id: "currentProgram", format }, 0.018,
        { text_style: "seven_segment", text_color: "#ff1717" });
}

function programButton(id: string, label: string, endpointId: string, x: number, behavior: SceneInteractionBehavior): void {
    const [positionX, positionY] = referencePosition(x, controlPlaneY(176));
    interactiveEvent(id, label, endpointId, "Displays", [positionX, positionY, 0.306], behavior);
    const isSelect = /^ProgramButton[1-8]$/.test(id);
    const isProgrammerButton = id === "ProgrammerRecord" || id === "ProgrammerFile" || id === "ProgrammerBank";
    const width = isSelect ? 0.030 : isProgrammerButton ? 0.027 : 0.029;
    const height = isSelect ? 0.038 : isProgrammerButton ? 0.037 : 0.040;
    primitive(`${id}_SwitchBase`, `${label} button bezel`, id, "rounded",
        { width: width * 1.18, height: height * 1.12, depth: 0.013, radius: 0.004, segments: 4 },
        [0, 0, 0.001], "frame-black");
    primitive(`${id}_SwitchCap`, `${label} cap`, id, "rounded",
        { width, height, depth: 0.016, radius: 0.004, segments: 4 },
        [0, 0, 0.009], id === "ProgrammerRecord" ? "record-button-off" : "program-button-off");
    if (isSelect) {
        text(`${id}_Label`, `${label} label`, id, label.slice(-1),
            [0, 0, 0.019], [width * 0.82, height * 0.78], undefined, 0.022);
    } else {
        const labelWidth = 0.038;
        const labelText = id === "ProgrammerRecord" ? "REC" : label.toUpperCase();
        text(`${id}_Label`, `${label} label`, id, labelText,
            [0, -0.043, 0.019], [labelWidth, 0.020], undefined, 0.016);
    }
}

group("Pro54", "Pro54");
group("Chassis", "Chassis", "Pro54");
primitive("Chassis_Main", "Main chassis", "Chassis", "rounded",
    { width: 1.64, height: 0.76, depth: 0.52, radius: 0.025, segments: 8 },
    [0, 0.38, 0], "frame-black");
primitive("Panel_Main", "Main control panel", "Chassis", "rounded",
    { width: 1.56, height: 0.51, depth: 0.025, radius: 0.012, segments: 6 },
    [0, 0.49, 0.272], "panel-dark");
primitive("WoodStrip", "Wood strip", "Chassis", "rounded",
    { width: 1.56, height: 0.075, depth: 0.032, radius: 0.008, segments: 5 },
    [0, 0.194, 0.285], "wood");
primitive("Keyboard_Bed", "Keyboard bed", "Chassis", "rounded",
    { width: keyboardLipWidth, height: 0.21, depth: 0.035, radius: 0.008, segments: 5 },
    [keyboardOffsetX, 0.105, 0.300], "frame-black");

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

const referenceControlCenters: Record<string, [number, number]> = {
    PolyModFilterEnv: [35.5, 35.5],
    PolyModOscB: [73.5, 35.5],
    PolyModFreqA: [101.5, 35.5],
    PolyModPWA: [121.5, 35.5],
    PolyModFilt: [141.5, 35.5],
    OscAFreq: [180.5, 35.5],
    OscASaw: [208.5, 35.5],
    OscAPulse: [228.5, 35.5],
    OscAPW: [256.5, 35.5],
    OscASync: [287.5, 35.5],
    MixerOscALevel: [325.5, 35.5],
    MixerOscBLevel: [361.5, 35.5],
    MixerNoiseLevel: [397.5, 35.5],
    ExternalInputLevel: [397.5, 81.5],
    FilterCutoff: [444.5, 35.5],
    FilterResonance: [480.5, 35.5],
    FilterEnvAmt: [516.5, 35.5],
    FilterKeyboardTracking: [552.5, 35.5],
    FilterAttack: [444.5, 81.5],
    FilterDecay: [480.5, 81.5],
    FilterSustain: [516.5, 81.5],
    FilterRelease: [552.5, 81.5],
    FilterHPF: [580.5, 35.5],
    FilterInvertEnv: [580.5, 81.5],
    DelayTime: [619.5, 35.5],
    DelaySpread: [655.5, 35.5],
    DelayDepth: [691.5, 35.5],
    DelayRate: [727.5, 35.5],
    DelayFeedback: [619.5, 81.5],
    DelayHiCut: [655.5, 81.5],
    DelayLoCut: [691.5, 81.5],
    DelayINV: [727.5, 81.5],
    DelayON: [619.5, 127.5],
    DelayWet: [655.5, 127.5],
    DelaySync: [691.5, 127.5],
    DelayMidi: [727.5, 127.5],
    LfoMidiSync: [47.5, 81.5],
    LfoFrequency: [73.5, 81.5],
    LfoShapeSaw: [101.5, 81.5],
    LfoShapeTri: [121.5, 81.5],
    LfoShapePulse: [141.5, 81.5],
    OscBFreq: [180.5, 81.5],
    OscBFreqFine: [218.5, 81.5],
    OscBShapeSaw: [246.5, 81.5],
    OscBShapeTri: [266.5, 81.5],
    OscBShapePulse: [286.5, 81.5],
    OscBPWAmount: [314.5, 81.5],
    OscBSubOsc: [342.5, 81.5],
    OscBKKeyboardTracking: [362.5, 81.5],
    WheelModulationLfoNoise: [35.5, 127.5],
    WheelModulationFreqOscA: [61.5, 127.5],
    WheelModulationFreqOscB: [81.5, 127.5],
    WheelModulationPWA: [101.5, 127.5],
    WheelModulationPWB: [121.5, 127.5],
    WheelModulationFilter: [141.5, 127.5],
    Glide: [180.5, 127.5],
    Unison: [218.5, 127.5],
    Velocity: [352.5, 127.5],
    Release: [392.5, 127.5],
    Repeat: [27.5, 81.5],
    Drone: [580.5, 127.5],
    AmplifierAttack: [444.5, 127.5],
    AmplifierDecay: [479.5, 127.5],
    AmplifierSustain: [516.5, 127.5],
    AmplifierRelease: [552.5, 127.5],
    Analog: [314.5, 127.5],
    MasterTune: [619.5, 173.5],
    Volume: [691.5, 173.5],
    ModWheel: [60, 293.5],
    PitchBend: [32, 293.5],
    FilterVersion: [49, 176],
    ActiveVoices: [263, 127],
    TestTone: [655.5, 173.5],
};

const controlGroups: Array<{ section: string; specs: ControlSpec[] }> = [
    { section: "PolyMod", specs: polyMod },
    { section: "OscillatorA", specs: oscA },
    { section: "Mixer", specs: mixer },
    { section: "Filter", specs: filter },
    { section: "FilterEnvelope", specs: filterEnvelope },
    { section: "Delay", specs: delay },
    { section: "LFO", specs: lfo },
    { section: "OscillatorB", specs: oscB },
    { section: "WheelModulation", specs: wheel },
    { section: "Performance", specs: performance },
    { section: "AmplifierEnvelope", specs: ampEnvelope },
    { section: "Master", specs: master },
];

const controlPanelLabels: Record<string, string> = {
    PolyModFilterEnv: "FILT ENV",
    PolyModOscB: "OSC B",
    PolyModFreqA: "FREQ",
    PolyModPWA: "PWA",
    PolyModFilt: "FILT",
    OscAFreq: "FREQ",
    OscASaw: "SAW",
    OscAPulse: "PULSE",
    OscAPW: "PW",
    OscASync: "SYNC",
    MixerOscALevel: "OSC A",
    MixerOscBLevel: "OSC B",
    MixerNoiseLevel: "NOISE",
    ExternalInputLevel: "EXT IN",
    FilterCutoff: "CUTOFF",
    FilterResonance: "RESO",
    FilterEnvAmt: "ENV AMT",
    FilterKeyboardTracking: "KBD",
    FilterHPF: "HPF",
    FilterInvertEnv: "INV",
    FilterAttack: "ATTACK",
    FilterDecay: "DECAY",
    FilterSustain: "SUSTAIN",
    FilterRelease: "RELEASE",
    DelayTime: "TIME",
    DelaySpread: "SPREAD",
    DelayDepth: "DEPTH",
    DelayRate: "RATE",
    DelayFeedback: "FBACK",
    DelayHiCut: "LO CUT",
    DelayLoCut: "HI CUT",
    DelayINV: "INV",
    DelayON: "ON",
    DelayWet: "WET",
    DelaySync: "SYNC",
    DelayMidi: "MIDI",
    LfoMidiSync: "MIDI",
    LfoFrequency: "FREQ",
    LfoShapeSaw: "SAW",
    LfoShapeTri: "TRI",
    LfoShapePulse: "PULSE",
    OscBFreq: "FREQ",
    OscBFreqFine: "FINE",
    OscBShapeSaw: "∿",
    OscBShapeTri: "△",
    OscBShapePulse: "▯",
    OscBPWAmount: "PW",
    OscBSubOsc: "LOFRQ",
    OscBKKeyboardTracking: "KBD",
    WheelModulationLfoNoise: "LFO NOISE",
    WheelModulationFreqOscA: "FRQA",
    WheelModulationFreqOscB: "B",
    WheelModulationPWA: "PWA",
    WheelModulationPWB: "B",
    WheelModulationFilter: "FILT",
    Glide: "GLIDE",
    Unison: "UNISON",
    Release: "RELEASE",
    Velocity: "VEL",
    Repeat: "TRIG",
    Drone: "HOLD",
    AmplifierAttack: "ATTACK",
    AmplifierDecay: "DECAY",
    AmplifierSustain: "SUSTAIN",
    AmplifierRelease: "RELEASE",
    Analog: "ANALOG",
    MasterTune: "TUNE",
    Volume: "VOLUME",
    ModWheel: "MOD",
    PitchBend: "PITCH",
    FilterVersion: "FILTER",
    ActiveVoices: "VOICES",
    TestTone: "A-440",
};

const referencePanels = [
    { id: "PolyMod", label: "POLY-MOD", left: 10, top: 8, width: 146, height: 48 },
    { id: "OscillatorA", label: "OSCILLATOR A", left: 156, top: 8, width: 146, height: 48 },
    { id: "Mixer", label: "MIXER", left: 302, top: 8, width: 124, height: 48 },
    { id: "LFO", label: "LFO", left: 10, top: 59, width: 146, height: 47 },
    { id: "OscillatorB", label: "OSCILLATOR B", left: 156, top: 59, width: 221, height: 47 },
    { id: "MixerInput", label: "EXT IN", left: 380, top: 59, width: 46, height: 47 },
    { id: "WheelModulation", label: "WHEEL MOD", left: 10, top: 106, width: 146, height: 47 },
    { id: "Performance", label: "PERFORMANCE", left: 156, top: 106, width: 270, height: 47 },
    { id: "Filter", label: "FILTER", left: 427, top: 8, width: 169, height: 145 },
    { id: "Delay", label: "DELAY EFFECT", left: 596, top: 8, width: 158, height: 145 },
    { id: "FilterVersion", label: "FILTER", left: 10, top: 154, width: 75, height: 48 },
    { id: "Program", label: "PROGRAMMER", left: 166, top: 154, width: 424, height: 48 },
    { id: "Master", label: "MASTER", left: 596, top: 154, width: 158, height: 48 },
].map(panel => {
    const top = controlPlaneY(panel.top);
    const bottom = controlPlaneY(panel.top + panel.height);
    return { ...panel, top, height: bottom - top };
});

const drawnPanelLines = new Set<string>();
const panelHorizontalGap = 8;
const hasAdjacentPanel = (panel: typeof referencePanels[number], edge: "left" | "right"): boolean =>
    referencePanels.some(other => {
        if (other === panel) return false;
        const verticalOverlap = Math.min(panel.top + panel.height, other.top + other.height)
            > Math.max(panel.top, other.top);
        const adjacent = edge === "left"
            ? Math.abs(other.left + other.width - panel.left) <= 1
            : Math.abs(panel.left + panel.width - other.left) <= 1;
        return verticalOverlap && adjacent;
    });

function addPanelOutline(
    panel: { id: string; label: string; left: number; top: number; width: number; height: number },
    z = 0.301,
    worldOffsetX = 0,
): void {
    const right = panel.left + panel.width;
    const bottom = panel.top + panel.height;
    const edges = [
        ["Top", panel.left, panel.top, right, panel.top],
        ["Bottom", panel.left, bottom, right, bottom],
        ["Left", panel.left, panel.top, panel.left, bottom],
        ["Right", right, panel.top, right, bottom],
    ] as const;
    for (const [edge, x1, y1, x2, y2] of edges) {
        const key = `${Math.min(x1, x2)},${Math.min(y1, y2)},${Math.max(x1, x2)},${Math.max(y1, y2)}`;
        if (drawnPanelLines.has(key)) continue;
        drawnPanelLines.add(key);
        const horizontal = y1 === y2;
        const [x, y] = referencePosition((x1 + x2) / 2, (y1 + y2) / 2);
        const [width, height] = horizontal
            ? referenceSize(x2 - x1, 1.8)
            : referenceSize(1.8, y2 - y1);
        primitive(
            `GroupLine_${panel.id}_${edge}`,
            `${panel.label} grouping line`,
            "Controls",
            "box",
            { width, height, depth: 0.003 },
            [x + worldOffsetX, y, z],
            "group-line",
        );
    }
}

for (const panel of referencePanels) {
    const leftInset = hasAdjacentPanel(panel, "left") ? panelHorizontalGap / 2 : 0;
    const rightInset = hasAdjacentPanel(panel, "right") ? panelHorizontalGap / 2 : 0;
    const spacedPanel = {
        ...panel,
        left: panel.left + leftInset,
        width: panel.width - leftInset - rightInset,
    };
    const [x, y] = referencePosition(spacedPanel.left + spacedPanel.width / 2, spacedPanel.top + spacedPanel.height / 2);
    const [width, height] = referenceSize(spacedPanel.width, spacedPanel.height);
    primitive(`Panel_${panel.id}`, `${panel.label} panel`, "Controls", "rounded",
        { width, height, depth: 0.008, radius: 0.003, segments: 3 },
        [x, y, 0.294], "panel-edge");
    addPanelOutline(spacedPanel);
    if (spacedPanel.label) {
        const labelYpx = spacedPanel.top + 8;
        const [labelX, labelY] = referencePosition(spacedPanel.left + spacedPanel.width / 2, labelYpx);
        text(`Label_${panel.id}`, `${panel.label} label`, "Controls", panel.label,
            [labelX, labelY, 0.301], [Math.min(0.24, width * 0.78), 0.020]);
    }
}

for (const [id, label, y] of [
    ["FilterEnvelope", "FILTER ENVELOPE", 63],
    ["AmplifierEnvelope", "AMPLIFIER ENVELOPE", 110],
] as const) {
    const [x, labelY] = referencePosition(511, controlPlaneY(y));
    text(`Label_${id}`, `${label} label`, "Controls", label,
        [x, labelY, 0.301], [0.23, 0.020]);
}

const oscillatorBShapeCenter = controlCenter("OscBShapeTri");
const wheelDestinationCenter = controlCenter("WheelModulationFreqOscB");
for (const [id, label, centerX, centerY, width] of [
    ["OscillatorBShape", "SHAPE", 266.5, oscillatorBShapeCenter[1] + 15, 52],
    ["WheelDestination", "DESTINATION", 101.5, wheelDestinationCenter[1] + 15, 72],
] as const) {
    const [x, y] = referencePosition(centerX, centerY);
    text(`Label_${id}`, `${label} label`, "Controls", label,
        [x, y, 0.301], referenceSize(width, 9), undefined, 0.014);
}

const wheelMountBounds = { id: "WheelControls", label: "Pitch and mod wheels", left: 8, top: 256, width: 76, height: 94 };
const [wheelMountX, wheelMountY] = referencePosition(
    wheelMountBounds.left + wheelMountBounds.width / 2,
    wheelMountBounds.top + wheelMountBounds.height / 2,
);
const [wheelMountWidth, wheelMountHeight] = referenceSize(wheelMountBounds.width, wheelMountBounds.height);
primitive("WheelControls_Mount", "Pitch and mod wheel housing", "Chassis", "rounded",
    { width: wheelMountWidth, height: wheelMountHeight, depth: 0.040, radius: 0.010, segments: 5 },
    [wheelMountX + performanceWheelOffsetX, wheelMountY, 0.310], "frame-black");
primitive("WheelControls_Plate", "Pitch and mod wheel plate", "Chassis", "rounded",
    { width: wheelMountWidth - 0.012, height: wheelMountHeight - 0.014, depth: 0.008, radius: 0.003, segments: 4 },
    [wheelMountX + performanceWheelOffsetX, wheelMountY, 0.332], "panel-dark");
addPanelOutline(wheelMountBounds, 0.337, performanceWheelOffsetX);
for (const [id, label, x] of [
    ["PitchBend", "PITCH", 32],
    ["ModWheel", "MOD", 60],
] as const) {
    const [labelX, labelY] = referencePosition(x, 344);
    text(`ControlLabel_${id}`, `${label} wheel label`, "Controls", label,
        [labelX + performanceWheelOffsetX, labelY, 0.341], [0.048, 0.020], undefined, 0.016);
}

const [midiLampX, midiLampY] = referencePosition(727.5, controlPlaneY(172.5));
primitive("MidiBlink_Housing", "MIDI activity lamp housing", "Controls", "cylinder",
    { diameter: 0.017, height: 0.004, tessellation: 24 },
    [midiLampX, midiLampY, 0.306], "midi-lamp-housing", [Math.PI / 2, 0, 0]);
primitive("MidiBlink_Lens", "MIDI activity lamp", "Controls", "cylinder",
    { diameter: 0.008, height: 0.004, tessellation: 24 },
    [midiLampX, midiLampY, 0.310], "midi-lamp-off", [Math.PI / 2, 0, 0]);
const [midiLabelX, midiLabelY] = referencePosition(727.5, controlPlaneY(185));
text("MidiBlink_Label", "MIDI activity label", "Controls", "MIDI",
    [midiLabelX, midiLabelY, 0.301], referenceSize(23, 7), undefined, 0.0115);

const allPanelControlSpecs = controlGroups.flatMap(layout => layout.specs);
const panelControlRadii = new Map<string, number>();
if (Object.keys(controlPanelLabels).length !== allPanelControlSpecs.length
    || allPanelControlSpecs.some(spec => !controlPanelLabels[spec.id])) {
    throw new Error("Every Pro54 parameter control must have a concise panel label");
}

function controlCenter(id: string): [number, number] {
    const [x, y] = referenceControlCenters[id];
    const adjustedY = y
        + (y === 35.5 ? -4 : y === 127 || y === 127.5 ? 4 : y === 173.5 ? 2 : 0);
    return [x, controlPlaneY(adjustedY)];
}

const controlLabelsAbove = new Set([
    "OscBShapeSaw",
    "OscBShapeTri",
    "OscBShapePulse",
    "WheelModulationFreqOscA",
    "WheelModulationFreqOscB",
    "WheelModulationPWA",
    "WheelModulationPWB",
    "WheelModulationFilter",
]);

for (const spec of allPanelControlSpecs) {
    if (spec.id === "PitchBend" || spec.id === "ModWheel" || spec.id === "FilterVersion") continue;
    const [centerX, centerY] = controlCenter(spec.id);
    const sameRow = allPanelControlSpecs
        .filter(candidate => candidate.id !== spec.id && controlCenter(candidate.id)[1] === centerY)
        .map(candidate => Math.abs(controlCenter(candidate.id)[0] - centerX));
    const nearestGap = sameRow.length ? Math.min(...sameRow) : Number.POSITIVE_INFINITY;
    const radius = Number.isFinite(nearestGap)
            ? Math.min(0.020, referenceSize(Math.max(8, (nearestGap - 4) / 2), 0)[0])
            : 0.020;
    panelControlRadii.set(spec.id, radius);
    const containingPanel = referencePanels
        .filter(panel => centerX >= panel.left && centerX <= panel.left + panel.width
            && centerY >= panel.top && centerY <= panel.top + panel.height)
        .sort((a, b) => a.width * a.height - b.width * b.height)[0];
    const panelInset = containingPanel
        ? Math.min(centerX - containingPanel.left, containingPanel.left + containingPanel.width - centerX)
        : 24;
    const availableWidth = Math.max(12, Math.min(
        42,
        Number.isFinite(nearestGap) ? nearestGap - 4 : 42,
        panelInset * 2 - 14,
    ));
    const isOscillatorBShape = spec.id.startsWith("OscBShape");
    const labelY = controlLabelsAbove.has(spec.id)
        ? centerY - (isOscillatorBShape ? 12 : 14)
        : centerY + 15;
    const [labelX, labelWorldY] = referencePosition(centerX, labelY);
    const [labelWidth, labelHeight] = referenceSize(
        isOscillatorBShape ? Math.min(10, availableWidth) : availableWidth,
        isOscillatorBShape ? 6 : controlLabelsAbove.has(spec.id) ? 8 : 9,
    );
    text(
        `ControlLabel_${spec.id}`,
        `${spec.label} label`,
        "Controls",
        controlPanelLabels[spec.id],
        [labelX, labelWorldY, 0.301],
        [labelWidth, labelHeight],
        undefined,
        0.014,
    );
}

for (const layout of controlGroups) {
    for (const spec of layout.specs) {
        const center = controlCenter(spec.id);
        if (!center) throw new Error(`Missing Pro54 reference position for "${spec.id}"`);
        const [x, y] = referencePosition(...center);
        const position: [number, number, number] = [
            x + (spec.id === "PitchBend" || spec.id === "ModWheel" ? performanceWheelOffsetX : 0),
            y,
            spec.id === "PitchBend" || spec.id === "ModWheel" ? 0.358 : 0.306,
        ];
        if (spec.id === "ActiveVoices") {
            interactiveValueDisplay(spec, `Section_${layout.section}`, position, [0.052, 0.037]);
        } else if (spec.id === "FilterVersion") {
            interactiveFilterSelector(spec, `Section_${layout.section}`, position);
        } else if (spec.id === "PitchBend" || spec.id === "ModWheel") {
            interactiveSlider(spec, `Section_${layout.section}`, position);
        } else {
            interactiveKnob(
                spec,
                `Section_${layout.section}`,
                position,
                spec.boolean ? 0.018 : panelControlRadii.get(spec.id) ?? 0.020,
            );
        }
    }
}

group("Keyboard", "Keyboard", "Pro54");
primitive("Keyboard_FrontLip", "Keyboard front lip", "Keyboard", "rounded",
    { width: keyboardLipWidth, height: 0.020, depth: 0.035, radius: 0.004, segments: 3 },
    [keyboardOffsetX, 0.012, 0.350], "frame-black");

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
    const x = keyboardOffsetX + 0.66 - whiteKeyWidth / 2 - index * whiteKeyWidth;
    primitive(`WhiteKey_${whiteNotes[index]}`, `White key MIDI ${whiteNotes[index]}`, "Keyboard", "box",
        { width: whiteKeyWidth * 0.88, height: 0.018, depth: 0.205 },
        [x, 0.105, 0.350], "key-white");
}

for (let note = firstMidiNote; note <= lastMidiNote; note++) {
    if (!blackPitchClasses.has(note % 12)) continue;
    const whiteKeysBefore = whiteNotes.filter(whiteNote => whiteNote < note).length;
    const x = keyboardOffsetX + 0.66 - whiteKeyWidth * whiteKeysBefore;
    primitive(`BlackKey_${note}`, `Black key MIDI ${note}`, "Keyboard", "box",
        { width: whiteKeyWidth * 0.58, height: 0.024, depth: 0.128 },
        [x, 0.125, 0.385], "key-black");
}

group("Displays", "Displays", "Pro54");
programDigitControl("ProgramDigitHundreds", "hundreds", 251);
programDigitControl("ProgramDigitTens", "tens", 261);
programDigitControl("ProgramDigitOnes", "ones", 271);
programButton("ProgrammerRecord", "Record", "pro54:record", 180.5, "toggle");
programButton("ProgrammerFile", "File", "pro54:file-mode", 208.5, "toggle");
programButton("ProgrammerBank", "Bank", "pro54:bank-mode", 228.5, "toggle");
for (let program = 1; program <= 8; program++) {
    programButton(
        `ProgramButton${program}`,
        `Program ${program}`,
        `pro54:program-select-${program}`,
        272.5 + program * 20,
        "toggle",
    );
}
for (const [id, label, x, width] of [
    ["ProgramNumberLabel", "PROGRAM", 261, 42],
    ["ProgramSelectLabel", "PROGRAM SELECT", 362.5, 100],
] as const) {
    const [labelX, labelY] = referencePosition(x, controlPlaneY(194));
    text(id, `${label} label`, "Displays", label,
        [labelX, labelY, 0.301], referenceSize(width, 8), undefined, 0.014);
}
const [patchNameX, patchNameY] = referencePosition(517, controlPlaneY(175.5));
primitive("ProgramNameFrame", "Program name screen frame", "Displays", "rounded",
    { width: 0.300, height: 0.050, depth: 0.008, radius: 0.003, segments: 3 },
    [patchNameX, patchNameY, 0.305], "frame-black");
primitive("ProgramNameScreen", "Program name screen", "Displays", "rounded",
    { width: 0.280, height: 0.034, depth: 0.003, radius: 0.001, segments: 3 },
    [patchNameX, patchNameY, 0.311], "display-dark");
text("ProgramName", "Program name", "Displays", "PATCH",
    [patchNameX, patchNameY, 0.315], [0.268, 0.028],
    { source: "state", endpoint_id: "patchName", format: "text" }, 0.018,
    { font_family: "monospace", text_color: "#ff1717" });
const [programNameLabelX, programNameLabelY] = referencePosition(517, controlPlaneY(194));
text(
    "ProgramNameLabel",
    "Program name label",
    "Displays",
    "PROGRAM NAME",
    [programNameLabelX, programNameLabelY, 0.301],
    referenceSize(75, 8),
    undefined,
    0.014,
);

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
            position: [keyboardOffsetX, 0.105, 0.350],
            root_scale: [-1.32, 1, 1.5],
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
