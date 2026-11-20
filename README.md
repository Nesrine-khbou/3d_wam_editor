# WAM 3D Editor

This project is a Babylon.js editor for creating realistic, interactive 3D
interfaces for Web Audio Modules. It can create instrument geometry from scene
primitives, load authorized GLB/glTF assets, create PBR materials, organize
named scene assemblies, and bind scene controls to live WAM parameters.

The live Pro54 reconstruction is available as the **Pro54 3D** preset.

## Start the editor

```powershell
cd C:\Users\LENOVO\Desktop\neeeees\M1\ds4h\3d_wam_editor
npm install
npm run dev
```

Open the URL printed by Vite, normally:

```text
http://localhost:5172
```

Build and test the project with:

```powershell
npm run build
npm test
```

## Load the Pro54 WAM

1. Open the **Web Audio Module** panel.
2. Enter:

   ```text
   https://wam-4tt.pages.dev/Pro54/index.js
   ```

3. Wait until the WAM reports that it is loaded.
4. Open **Examples**.
5. Select **Pro54 3D**.
6. Wait for the scene to replace the legacy face.
7. Open **Scene Hierarchy** if it is not already visible.

The preset loads the real Pro54 WAM and adds the complete 3D scene beside its
parameter metadata. It does not download or use the thumbnail as the chassis
texture.

## Pro54 3D reconstruction

The Pro54 preset uses a real 3D scene document with:

- a rounded dark chassis;
- a recessed upper control panel;
- a separate wood-colored strip;
- separate oscillator, filter, delay, LFO, envelope, performance and master
  assemblies;
- physical knob bodies, washers and pointer pieces;
- toggle-style controls with two poses;
- labels created as scene text, not as a single front-face image;
- 49 white keyboard keys;
- 35 black keyboard keys;
- a program display bezel;
- real interactive scene nodes bound to the WAM parameter endpoints.

The scene is generated from the existing Babylon.js primitive system. It does
not use the thumbnail as a body texture or as a substitute for geometry.

## Coordinate system

The scene uses:

```text
coordinate system: wam3d-editor-lh-y-up-meter-v1
handedness: left-handed
+X: right
+Y: up
+Z: forward
unit: 1 scene unit = 1 meter
rotation: XYZ Euler values in radians
transform convention: wam3dgenerator.trs-rz-ry-rx-radians.v1
```

The preset starts with:

```text
body width: 1.60
body height: 0.74
body depth: 0.52
control-panel height: approximately 0.55
wood-strip height: 0.075
keyboard-bed height: 0.21
```

These values are controlled reconstruction measurements for this authoring
scene. They are not claims about the original product's protected physical
blueprints. Replace them with authorized measurements if exact manufacturing
dimensions become available.

## Scene hierarchy

The preset hierarchy is organized as:

```text
Pro54
├── Chassis
│   ├── Chassis_Main
│   ├── Panel_Main
│   ├── WoodStrip
│   └── Keyboard_Bed
├── Controls
│   ├── Section_PolyMod
│   ├── Section_OscillatorA
│   ├── Section_Mixer
│   ├── Section_Filter
│   ├── Section_FilterEnvelope
│   ├── Section_Delay
│   ├── Section_LFO
│   ├── Section_OscillatorB
│   ├── Section_WheelModulation
│   ├── Section_Performance
│   ├── Section_AmplifierEnvelope
│   └── Section_Master
├── Keyboard
├── Displays
└── Labels
```

Every visual control assembly uses descriptive endpoint names. A rotary assembly
contains a physical washer, knob body and pointer. A toggle assembly uses the
same interactive pose system with an on/off endpoint mapping.

## Parameter bindings

All declared WAM parameter controls use their exact Cmajor endpoint ID. The
preset includes these parameter families:

### Poly modulation

- `PolyModFilterEnv`
- `PolyModOscB`
- `PolyModFreqA`
- `PolyModPWA`
- `PolyModFilt`

### Oscillator A

- `OscAFreq`
- `OscASaw`
- `OscAPulse`
- `OscAPW`
- `OscASync`

### Mixer

- `MixerOscALevel`
- `MixerOscBLevel`
- `MixerNoiseLevel`
- `ExternalInputLevel`

### Filter

- `FilterCutoff`
- `FilterResonance`
- `FilterEnvAmt`
- `FilterKeyboardTracking`
- `FilterHPF`
- `FilterInvertEnv`

### Filter envelope

- `FilterAttack`
- `FilterDecay`
- `FilterSustain`
- `FilterRelease`

### Delay

- `DelayTime`
- `DelaySpread`
- `DelayDepth`
- `DelayRate`
- `DelayFeedback`
- `DelayHiCut`
- `DelayLoCut`
- `DelayINV`
- `DelayON`
- `DelayWet`
- `DelaySync`
- `DelayMidi`

### LFO

- `LfoMidiSync`
- `LfoFrequency`
- `LfoShapeSaw`
- `LfoShapeTri`
- `LfoShapePulse`

### Oscillator B

- `OscBFreq`
- `OscBFreqFine`
- `OscBShapeSaw`
- `OscBShapeTri`
- `OscBShapePulse`
- `OscBPWAmount`
- `OscBSubOsc`
- `OscBKKeyboardTracking`

### Wheel modulation

- `WheelModulationLfoNoise`
- `WheelModulationFreqOscA`
- `WheelModulationFreqOscB`
- `WheelModulationPWA`
- `WheelModulationPWB`
- `WheelModulationFilter`

### Performance and amplifier

- `Glide`
- `Unison`
- `Release`
- `Velocity`
- `Repeat`
- `Drone`
- `AmplifierAttack`
- `AmplifierDecay`
- `AmplifierSustain`
- `AmplifierRelease`

### Master

- `Analog`
- `MasterTune`
- `Volume`
- `ModWheel`
- `PitchBend`
- `FilterVersion`
- `ActiveVoices`
- `TestTone`

Boolean parameters use a `0` to `1` mapping and toggle behavior. Continuous
parameters use a `0` to `100` mapping unless the WAM reports a different range.
`ActiveVoices` explicitly maps from `1` to `32`. `FilterVersion` is retained as
a continuous/multi-position-compatible endpoint; its exact position semantics
should be verified against the native control.

No endpoint is bound by visible text. Every binding is keyed by
`interaction.binding.endpoint_id` and validated against the WAM parameter
metadata before runtime initialization.

## Editing the scene

In **Scene Hierarchy**:

1. Choose **Create scene** if no scene is loaded.
2. Select `Primitive` and choose `box`, `cylinder`, `sphere`, `plane`,
   `rounded`, or `lathed`.
3. Click **Add primitive**.
4. Rename the node in the inspector.
5. Set Position, Rotation, Scale and Pivot with the numeric fields or gizmos.
6. Enable position/rotation/scale snapping when needed.
7. Select a node and click **Create Assembly** to group it.
8. Select the assembly and lock it after its proportions are approved.
9. Use **Focus selected** and **Fit scene** to inspect the model.

Use the **Gizmo** selector to switch between Position, Rotation and Scale.
Use the **Space** selector to choose Local or World transforms.

## Creating materials

For a selected primitive:

1. Click **Create material**.
2. Set the material name.
3. Choose Base color.
4. Set Metallic from `0` to `1`.
5. Set Roughness from `0` to `1`.
6. Set an alpha mode if transparency is needed.
7. Import authorized PNG, JPEG or WebP image assets.
8. Assign base-color, normal, metallic/roughness, occlusion, emissive or alpha
   texture maps.

Recommended starting values:

| Surface | Metallic | Roughness |
|---|---:|---:|
| Painted chassis | 0.10 | 0.65 |
| Dark control panel | 0.05 | 0.55 |
| Panel edge | 0.12 | 0.48 |
| Plastic knob | 0.04 | 0.74 |
| Pointer | 0.10 | 0.52 |
| Wood strip | 0.00 | 0.56 |
| Red LED | 0.00 | 0.28 |
| White key | 0.00 | 0.44 |
| Black key | 0.05 | 0.50 |

Keep labels as text or decal nodes. Do not bake the complete instrument,
controls and labels into one image.

## Adding or rebinding a control

The Scene Hierarchy toolbar provides:

- **Add rotary**
- **Add toggle**
- **Add text**
- **Create Assembly**
- **Duplicate**
- **Ungroup**
- **Delete**

The selected interactive node inspector exposes:

- interaction behavior;
- exact WAM parameter endpoint ID;
- scene binding status.

When rebinding a control:

1. Select the interactive node.
2. Enter the exact Cmajor endpoint ID.
3. Set the behavior to `rotary`, `toggle`, `momentary`, `slider`,
   `multi_position`, or `display`.
4. Verify the mapping against WAM parameter metadata.
5. Read the Diagnostics panel.
6. Save the descriptor.

Example rotary binding:

```json
{
  "behavior": "rotary",
  "pivot": [0, 0, 0],
  "axis": [0, 0, 1],
  "rest_pose": {
    "rotation": [0, 0, 0]
  },
  "min_pose": {
    "rotation": [0, 0, -2.356194]
  },
  "max_pose": {
    "rotation": [0, 0, 2.356194]
  },
  "input_mapping": {
    "mode": "angular",
    "sensitivity": 1
  },
  "binding": {
    "endpoint_id": "FilterCutoff",
    "endpoint_type": "parameter",
    "label": "Filter Cutoff",
    "mapping": {
      "minimum": 0,
      "maximum": 100,
      "step": 0,
      "clamp": "clamp"
    }
  }
}
```

Example toggle binding:

```json
{
  "behavior": "toggle",
  "pivot": [0, 0, 0],
  "axis": [1, 0, 0],
  "rest_pose": {
    "rotation": [-0.18, 0, 0]
  },
  "max_pose": {
    "rotation": [0.18, 0, 0]
  },
  "input_mapping": {
    "mode": "button"
  },
  "binding": {
    "endpoint_id": "OscASaw",
    "endpoint_type": "parameter",
    "label": "Oscillator A Saw",
    "mapping": {
      "minimum": 0,
      "maximum": 1,
      "step": 1,
      "clamp": "clamp"
    }
  }
}
```

## Pointer interaction

The scene runtime supports direct pointer interaction:

- drag a rotary control horizontally or vertically to change its normalized
  parameter value;
- click a toggle to switch between `0` and `1`;
- trigger a momentary control through the scene component API;
- receive external WAM parameter automation updates and update the visual pose;
- prevent stale automation writes from immediately feeding back into the WAM.

These bindings are mounted by `SceneRuntime` and use the WAM parameter
subscription adapter. The legacy 2D controls and 3D scene controls remain
separate V2/V3 layers.

## Keyboard reuse in WAM Jam Party

WAM Jam Party already contains `LivePianoN3D` and `LivePianoN3DGUI` at:

```text
src/node3d/subs/note_generator/LivePianoN3D.ts
```

That object owns:

- MIDI output;
- 49-key-style note meshes;
- white and black key geometry;
- pointer and hand press behavior;
- per-note MIDI On/Off scheduling.

The Pro54 scene should reuse that pattern rather than replacing the keyboard
with a flat screenshot. Integrate it at the WAM Jam Party node boundary:

1. In `Wam3DGeneratorN3DGui`, detect a scene with a keyboard reuse declaration.
2. Import `LivePianoN3DGUI` from the LivePiano subsystem.
3. Create it with the same `Node3DGUIContext`.
4. Parent its root under the WAM 3D generator root.
5. Read `node_id`, `position`, and `root_scale` from the reuse declaration and
   align the object to the Pro54 keyboard assembly.
6. Hide the referenced primitive keyboard subtree in the runtime copy of the
   scene so the reused keyboard appears once.
7. In `Wam3DGeneratorN3D.init`, construct `LivePianoN3D` with the same
   `Node3DContext`.
8. Keep its MIDI output connectable to other host nodes.
9. Also route note events directly to the Pro54 `WamNode` so the embedded
   keyboard plays its own instrument without a manual cable.
10. Dispose both GUI and behavior objects in `dispose`.

The scene descriptor may declare the reuse contract as vendor metadata:

```json
{
  "keyboard": {
    "reuse": "LivePianoN3D",
    "range": [36, 84],
    "node_id": "Keyboard",
    "root_scale": [1.32, 1, 1.5],
    "position": [0, 0.105, 0.35]
  }
}
```

This metadata is descriptive and must not be mistaken for a parameter binding.
MIDI routing remains a host connection; it is not one of the Pro54 parameter
controls.

## Save, reload and package

Open **Load/Save**:

1. Click **Show current descriptor**.
2. Copy the JSON into a versioned backup file.
3. Reload it in a fresh editor session with **Load JSON**.
4. Confirm hierarchy, materials, text, transforms and bindings survive.
5. Read the Diagnostics panel.
6. Fix missing assets, unbound interactive nodes and invalid mappings.
7. Export or copy the descriptor for the target runtime.

Recommended milestone files:

```text
backups/01_blockout.json
backups/02_sections.json
backups/03_controls.json
backups/04_labels.json
backups/05_materials.json
backups/06_keyboard.json
backups/07_bindings.json
backups/08_final.json
```

## Visual verification

Test the model from:

- front;
- three-quarter front;
- left side;
- right side;
- top;
- close-up control distance;
- intended Jam Party scale.

Verify:

- outer chassis proportions;
- control-panel bands;
- wood-strip height;
- keyboard width;
- left/right margins;
- knob density and spacing;
- switch placement;
- red indicator placement;
- text alignment;
- pointer and washer depth;
- key gaps and shadows;
- absence of floating or intersecting parts;
- absence of Z-fighting.

## Interaction verification

For every continuous control:

1. Move it to minimum.
2. Move it to midpoint.
3. Move it to maximum.
4. Verify the WAM parameter value changes.
5. Change it externally.
6. Verify the 3D pose updates.

For every toggle:

1. Set it off.
2. Set it on.
3. Verify a value of `0` or `1` reaches the WAM.
4. Verify the visual pose follows external automation.

For the full synth:

1. Send MIDI NoteOn.
2. Confirm audio starts.
3. Send MIDI NoteOff.
4. Confirm release behavior.
5. Test pitch bend and modulation data.
6. Change oscillator, mixer, filter and envelope controls.
7. Enable and disable delay.
8. Recreate/destroy the WAM and confirm no stale subscriptions remain.

## Tests

Run:

```powershell
npm run build
npm test
```

The test suite covers descriptor compatibility, scene validation, primitives,
materials, runtime components, asset pipeline behavior and editor interactions.

## Fidelity limits

The thumbnail is useful for silhouette and layout only. It is not a complete
physical model, not an exact measurement source and not a suitable chassis
texture. Exact visual parity requires authorized dimensions, reference
photographs and approved assets.

This preset is an original clean 3D reconstruction built from scene primitives.
It avoids copying the thumbnail as the body and keeps controls, labels,
materials and parameter bindings separate and testable.
