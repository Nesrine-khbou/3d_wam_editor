# Pro54: complete 3D modeling guide for the WAM 3D Editor

This guide explains how to build a realistic, interactive 3D front panel for the
Pro54 WAM at:

`https://wam-4tt.pages.dev/Pro54/index.js`

## Capability statement

Following this guide will give you a detailed, realistic 3D reconstruction
workflow, but it does **not** automatically produce a same-as-Pro54 model. The
Cmajor reference describes its GUI as an HTML/JavaScript recreation made mostly
from salvaged low-resolution bitmaps; it does not provide a ready-to-import 3D
body, control meshes, measurements, or PBR texture set.

With the editor as it exists now, you can create a high-quality custom 3D
approximation by modeling the chassis, panels, controls, materials, labels, and
depth yourself. To make it closely match the reference, you still need
authorized reference material and manual modeling work. Exact visual parity also
requires a complete point-and-click workflow for interactive scene nodes and
verification in the final companion runtime; those are not fully exposed in the
current visible editor UI.

It assumes no previous experience with the editor. Follow the sections in order.
Do not begin with details: realism comes from correct proportions, depth, pivots,
materials, lighting, and control behavior more than from adding many small meshes.

## 1. What you are building

The target is a 3D instrument interface with:

- a dark, slightly angled synthesizer chassis;
- a separate front panel with recessed and raised sections;
- two oscillator areas, a mixer, filter/envelope area, LFO/modulation area,
  amplifier envelope, master controls, and delay controls;
- cylindrical knobs with pointer marks;
- toggle switches and buttons;
- labels and value displays;
- a keyboard/playing surface if required by the host;
- controls whose visual pose follows the Pro54 parameters.

The Pro54 module identifies itself as an instrument and exposes audio output,
audio input, MIDI input, and 73 parameter endpoints. Its parameter metadata is
available after loading the WAM; never bind a control by guessing from a screen
position or by using a display label as the identifier.

### Important asset and copyright rule

Use your own geometry, textures, measurements, photographs, fonts, or assets for
which you have permission. The editor must not download, extract, or package the
original Pro-53/third-party product artwork or model. A reference image can help
you measure layout, but it is not the 3D model.

## 2. Know the editor before starting

The editor has two different kinds of workspaces:

1. **2D WAM-control editor**: the existing legacy widget workflow.
2. **3D scene workspace**: the scene hierarchy, primitives, materials, text, and
   Babylon.js preview.

For this project, use the 3D scene workspace for the instrument body and visual
controls. Do not use a screenshot as the body surface.

The current editor UI directly supports:

- creating a 3D scene;
- box, cylinder, sphere, plane, rounded-box, and lathed primitives;
- grouping, ungrouping, duplication, deletion, visibility, and locking;
- local/world position, rotation, and scale gizmos;
- numeric transforms, pivots, snapping, focus, and fit;
- PBR base color, metallic, roughness, alpha mode, and texture maps;
- PNG/JPEG/WebP texture import;
- text visual nodes;
- descriptor save/load and scene diagnostics.

The editor library also supports GLB/glTF import, portable project packages, and
runtime interactive components. In this checkout, a complete point-and-click
authoring form for creating and binding every interactive scene node is not yet
present in the visible Scene Hierarchy panel. The visual scene can therefore be
built entirely in the UI, while the final binding pass uses the saved descriptor
and the runtime API. The guide marks that pass explicitly.

## 3. Start the editor

### Option A: use the hosted editor

Open the editor's deployed application, or the development URL supplied by your
project owner.

### Option B: run this checkout locally

Open a terminal in the `3d_wam_editor` directory and run:

```powershell
npm run dev
```

Open the URL printed by Vite, normally `http://localhost:5172`.

If you change the editor source, use:

```powershell
npm run build
npm test
```

The tests are useful after saving a descriptor or changing the editor, but they
are not required for ordinary modeling.

## 4. Load Pro54 first

1. Find the **Web Audio Module** panel.
2. In **WAM URL**, enter exactly:

   ```text
   https://wam-4tt.pages.dev/Pro54/index.js
   ```

3. Wait for **WAM loaded** and then **GUI loaded**.
4. Confirm that the native Pro54 GUI appears. Keep it open as a reference for
   parameter names and functional grouping.
5. If loading fails, check the browser console and verify that the URL is
   reachable. Do not continue binding controls until the WAM metadata is loaded.

### 4.1 Load and test the bundled Pro54 scene

This checkout includes a pre-authored **Pro54 3D** example. Load the Pro54 WAM
first, then open **Examples** and choose **Pro54 3D**. The example contains all
73 Pro54 parameter bindings in the scene and a corresponding set of 2D parameter
widgets. The 3D controls connect to the active WAM, and 2D widgets show the
parameter label and endpoint ID when hovered. The Scene Hierarchy inspector
shows the selected control's binding and range.

In the 3D view, drag a rotary vertically and click a toggle. In the 2D view,
click a toggle or hold Alt while dragging a rotary; ordinary dragging continues
to move 2D widgets in the editor. Change the same parameter in the native Pro54
GUI to confirm the 2D widget and 3D pose follow the WAM state. The model source
is `src/examples/pro54.ts`; regenerate its loadable descriptor with
`npm run export:pro54`.

The 3D control centers follow the native Pro54 GUI's 762 × 358 layout, scaled
onto the synth body. This keeps the Poly Mod, Oscillator A, Mixer, Filter, and
Delay controls in the same left-to-right order as the reference, with LFO,
Oscillator B, Wheel Mod, Performance, and envelope controls in their matching
rows. Pitch Bend and Mod Wheel sit beside the keyboard.
The first and last control rows are spaced farther apart vertically, using the
unused lower panel area for larger labels. The Filter Version selector is shown
as three individually labeled lamps (NEW AA, NEW, and OLD); selecting a lamp sets
the corresponding WAM parameter value and the active lamp follows changes from
the WAM.
The chassis is slightly wider and taller than the control-panel backing, leaving
the panel contained by the body. The keyboard bed, keys, and front lip move
together toward one side, while the wheel housing, controls, labels, and outline
move together toward the other; the keyboard lip meets the wheel housing with no
horizontal gap.
The horizontal positions are mirrored for the front-facing 3D view, including
keyboard note order; the reused keyboard applies the same reflection.
The keyboard geometry and its `LivePianoN3D` declaration share a small horizontal
offset so the keyboard clears the Pitch/Mod wheel housing. Control captions use
the native panel's short names rather than blindly repeating endpoint IDs; for
example, `DelayHiCut` is labeled `LO CUT` and the A-440 switch is not labeled
“Test Tone.”
Active Voices is a draggable numeric screen, and the program area has three
draggable digit readouts, Record/File/Bank controls, eight program buttons, and
a program-name screen. The enlarged numeric readouts use red seven-segment styling, the
patch name uses red monospaced text, and the MIDI activity lamp flashes briefly
when the WAM receives MIDI input. Program number and name displays subscribe to the
Pro54 WAM's stored state so changes in either view are reflected in 3D.
Record/File/Bank controls are bridged to the native program-bank GUI so the 3D
buttons invoke the same actions, and native GUI clicks update their 3D state.
The Record button uses the WAM's orange active color; program buttons use a
contrasting raised cap and readable labels.

The editor obtains parameter information from the WAM instance. This is better
than copying names from a screenshot because the endpoint IDs are the stable
binding keys.

## 5. Create the project and establish scale

1. Open **Scene Hierarchy**. If it is not visible, open it from the editor's
   **View** menu.
2. Click **Create scene**.
3. Use the scene's default coordinate contract:
   - left-handed;
   - +Y is up;
   - +X is right;
   - +Z is forward;
   - one scene unit represents one meter;
   - transforms use position, XYZ Euler rotation in radians, and scale.
4. Decide the overall instrument size before modeling. A useful starting size is:
   - width: `1.40` to `1.80`;
   - depth: `0.45` to `0.65`;
   - body height: `0.10` to `0.18`;
   - panel thickness: `0.015` to `0.035`.

These are authoring estimates, not measurements of a protected product. Replace
them with measurements from authorized reference material whenever possible.

Use the **Position snap** increment around `0.005` or `0.01` for blockout work.
Use **Rotation snap** around `0.087266` radians (5 degrees), then disable it for
final alignment. Keep **Scale snap** enabled only while making repeated parts.

## 5.1 Use the exact thumbnail as a measurement reference

The supplied reference is:

`https://wam-4tt.pages.dev/Pro54/thumbnail.png`

It is a 680 × 315 pixel image. It is a visual measurement reference only. Do
not assign the complete thumbnail as the body texture: that would create a flat
image, prevent real control interaction, and make the sides and depth incorrect.

Keep the reference open beside the editor. If your screen is large enough, place
the native Pro54 GUI and the thumbnail on one side and the 3D workspace on the
other. Use the thumbnail for the overall silhouette and the native GUI for
parameter names and small control details.

### Reference bands

Measure the image in pixels first. The following bands are the starting guides
for the supplied thumbnail:

| Image band | Approximate pixel bounds | What to model |
|---|---:|---|
| Outer body | x 5–675, y 3–312 | dark frame, bevel, side thickness |
| Control panel | x 13–667, y 6–189 | dark brown/black panel and modules |
| Wood strip | x 14–666, y 190–222 | orange-brown wood cheek/front strip |
| Keyboard | x 15–665, y 224–311 | white keys, black keys, key bed |
| Pitch/mod wheels | x 16–63, y 228–307 | two vertical performance wheels |
| Brand/title | x 30–649, y 192–221 | Cmajor mark and “pro 54” label |

The image is slightly perspective-rendered. Treat these boundaries as layout
guides, not as physical measurements. A useful first physical scale is:

- body width: `1.60` scene units;
- total front height: `0.74` scene units;
- control panel band: `0.43` high;
- wood strip: `0.075` high;
- keyboard surface: `0.23` high;
- body depth: begin at `0.52` and adjust after inspecting the side view.

Use the conversion `scene_units = image_pixels × 1.60 / 680` only for the
front-facing layout. For example, 10 pixels is approximately `0.0235` scene
units. Do not use this conversion to infer depth.

### Reference-to-scene coordinate method

For every control, write down its pixel center `(x, y)` and width/height before
creating it. Convert the horizontal location with:

```text
scene_x = (x - 340) × 1.60 / 680
```

Use the top surface's chosen origin for `scene_y` and `scene_z`; do not mix the
image's downward Y direction with the editor's upward Y direction. Build one
front-facing control first, verify its position, then duplicate it.

Do not try to place all details by eye. The packed layout is the main reason a
generic approximation will not look like this reference.

## 5.2 Reconstruct the reference silhouette before details

Create these objects in this order and do not add knobs yet:

1. `Body_OuterFrame`: rounded box, width `1.60`, height `0.74`, depth `0.52`.
2. `Body_ControlPanel`: thin rounded box covering the upper `0.43` of the face.
3. `Body_WoodStrip`: thin box or rounded box covering the band below the panel.
4. `Body_KeyboardBed`: dark thin box behind the keys.
5. `Body_LeftWheelBay`: recessed dark box at the lower-left.
6. `Body_KeyboardEndCaps`: two narrow side pieces around the keyboard.

For the first pass, use only three materials:

- near-black for the frame and keyboard bed;
- very dark brown/black for the control panel;
- orange-brown for the wood strip.

Orbit the viewport before continuing. You should see a real top lip, side walls,
the wood strip projecting slightly, and a keyboard bed recessed behind the
front edge. If the scene looks like a flat rectangle, fix the body now.

## 5.3 Reconstruct the control-panel grid

The reference control panel is not one undifferentiated surface. It contains
small bordered modules separated by narrow dark gaps. Create a thin rounded box
for each module, lower it a few millimetres into the panel, and add a smaller
inner box if a deeper recess is needed.

Use this approximate layout, from left to right:

```text
Top:       POLY-MOD | OSCILLATOR A | MIXER | FILTER | DELAY EFFECT
Middle:    FILTER ENV | OSCILLATOR B | GLIDE/UNISON/VOICES |
           AMPLIFIER ENVELOPE | DELAY controls
Lower:     LFO / FILTER | WHEEL MODULATION | PROGRAM / GLOBAL controls
```

Create and lock the module groups in this order:

1. `Panel_PolyMod`
2. `Panel_OscillatorA`
3. `Panel_Mixer`
4. `Panel_Filter`
5. `Panel_DelayEffect`
6. `Panel_FilterEnvelope`
7. `Panel_OscillatorB`
8. `Panel_AmplifierEnvelope`
9. `Panel_LFO`
10. `Panel_WheelModulation`
11. `Panel_ProgramAndGlobal`

Keep a consistent gap between modules. The thumbnail's realism comes partly from
the thin borders, dark recesses, and repeated spacing, not just from the knobs.

## 5.4 Model the repeated knob accurately

Make one master knob and duplicate it. Do not independently improvise every
knob.

### Master knob assembly

1. Add a cylinder and rename it `Knob_Master_Body`.
2. Rotate it so the circular face points toward the player.
3. Set a shallow depth, approximately `0.018–0.028` scene units.
4. Set a radius of approximately `0.018–0.026` for small controls.
5. Use 24–32 tessellation during blockout and 48–64 for the final copy.
6. Add a thin lower washer, approximately `0.002–0.004` thick.
7. Add a narrow raised pointer line on the top face.
8. Add a small center cap only if it exists in the reference.
9. Group the parts as `Knob_Master`.
10. Set the pivot to the center of the circular face and the rotation axis to
    the local axis pointing out of the panel.

The thumbnail shows many small dark knobs with pale pointer marks. Use a dark
charcoal or almost-black body, a slightly lighter pointer, and a low-contrast
washer. Do not make all knobs metallic: most should look like moulded plastic.

### Duplicate by role

Duplicate the master and rename every copy using its function:

```text
OscA_Frequency_Knob
OscA_PulseWidth_Knob
Mixer_OscA_Knob
Mixer_OscB_Knob
Filter_Cutoff_Knob
Filter_Resonance_Knob
Filter_EnvelopeAmount_Knob
FilterEnv_Attack_Knob
FilterEnv_Decay_Knob
FilterEnv_Sustain_Knob
FilterEnv_Release_Knob
LFO_Frequency_Knob
AmpEnv_Attack_Knob
AmpEnv_Decay_Knob
AmpEnv_Sustain_Knob
AmpEnv_Release_Knob
Delay_Time_Knob
Delay_Spread_Knob
Delay_Depth_Knob
Delay_Rate_Knob
Master_Tune_Knob
Master_Volume_Knob
```

Use a larger radius only for the visibly larger controls such as filter cutoff,
filter resonance, delay time, and the large envelope controls. Keep the smaller
controls in the oscillator and modulation sections compact.

## 5.5 Model the switches and indicators

The reference uses small square switches with red illuminated indicators and
small dark rectangular buttons.

### Square illuminated switch

Create and group:

1. a recessed dark square base;
2. a small red rectangular indicator;
3. a dark or grey switch cap;
4. an optional tiny raised border.

Name the assembly according to its endpoint, for example
`OscA_Saw_Switch` or `Delay_On_Switch`. Use a red emissive material only for the
indicator, not for the whole switch.

### Toggle/lever switch

For controls that visibly have a lever:

1. add a small base;
2. add a shaft;
3. add a narrow lever;
4. move the pivot to the lever base;
5. create a rest pose and an active pose with only a small angular difference.

### Numeric display

The thumbnail contains a red two-digit display near the program/global area.
Build it from:

1. a black recessed rectangle;
2. two red text visual nodes or a segmented-font mesh;
3. a subtle red emissive material;
4. a thin inner bezel.

Keep the display geometry separate from the panel so its brightness and value
can change independently.

## 5.6 Recreate the labels from the reference

Create text nodes only after the module geometry is locked. Use one label node
per visible label so spacing can be corrected independently.

### Section headings

Create these headings in uppercase, aligned to the top of each module:

```text
POLY-MOD
OSCILLATOR A
MIXER
FILTER
DELAY EFFECT
FILTER ENV
OSCILLATOR B
AMPLIFIER
LFO
WHEEL MOD
PROGRAM
```

### Control labels

Use the reference image and native GUI together for the small labels:

```text
FREQ  SHAPE  PW  SYNC
OSC A  OSC B  NOISE
CUTOFF  RESO  ENV AMT  KBD  HPF
TIME  SPREAD  DEPTH  RATE  FEEDBACK
ATTACK  DECAY  SUSTAIN  RELEASE
SAW  TRI  PULSE  FREQ  FINE
GLIDE  UNISON  VOICES
TUNE  A-WAVE  VOLUME  MIDI
```

The exact microtext in the low-resolution thumbnail is not always legible.
Where the native GUI exposes a clearer label, use the native label while
preserving the thumbnail's short, compact style.

Use a narrow, condensed, cream or warm-grey font. Keep the font size small
enough to match the dense reference, but test readability at the intended
viewing distance. Never bake labels into the whole body texture.

## 5.7 Recreate the wood strip

The wood strip is one of the most important visual cues in the thumbnail.

1. Select `Body_WoodStrip`.
2. Create a separate material named `Wood_Orange_Brown`.
3. Use a warm orange-brown base color, not a saturated orange.
4. Set metallic to `0`.
5. Set roughness around `0.45–0.65`.
6. Add an authorized wood base-color texture with horizontal grain.
7. Add a subtle linear normal map for grain relief.
8. Set the wood texture to repeat along the horizontal axis.
9. Use `srgb` for the base-color map and `linear` for the normal map.
10. Add a small bevel or rounded edge so the strip catches a highlight.

Add separate text nodes for the brand at the left and `PRO 54` at the right.
The lettering should appear dark and slightly embedded or printed, not bright
white. If you do not have permission to reproduce a logo, use a neutral
project-owned label while preserving the placement and scale.

## 5.8 Recreate the keyboard

The keyboard occupies roughly the bottom third of the reference.

1. Create a dark `Keyboard_Bed`.
2. Create one white key as a narrow box with a small bevel.
3. Create one black key as a narrower, taller box.
4. Group them into `WhiteKey_Master` and `BlackKey_Master`.
5. Duplicate the keys across the width using consistent spacing.
6. Place the black keys according to the visible repeating pattern; do not place
   one over every white-key gap.
7. Add a slight gap between white keys.
8. Add a shallow front lip and side cheeks.
9. Add a dark recessed `PerformanceWheelBay` at the left.
10. Create two vertical wheels with a ridged or grooved surface and separate
    pivots if they will be interactive.

The keyboard should be physically deeper than a single plane. The front edges,
key gaps, black-key shadows, and side cheeks are essential for realism.

## 5.9 Build the custom Pro54 material library

Create these materials once, then reuse them:

| Material ID | Base color character | Metallic | Roughness | Use |
|---|---|---:|---:|---|
| `Panel_BlackBrown` | very dark warm brown/black | 0.05 | 0.55 | control panel |
| `Frame_Black` | near-black | 0.1 | 0.65 | outer frame |
| `Panel_Edge` | slightly lighter black | 0.15 | 0.45 | borders/bevels |
| `Plastic_Knob` | charcoal | 0.05 | 0.72 | most knobs |
| `Knob_Pointer` | warm grey | 0.15 | 0.48 | pointer marks |
| `Switch_Dark` | black | 0.1 | 0.6 | switch caps |
| `LED_Red` | dark red | 0.0 | 0.3 | red indicators |
| `Display_Red` | red | 0.0 | 0.25 | numeric display |
| `Wood_Orange_Brown` | warm orange/brown | 0.0 | 0.55 | wood strip |
| `Key_White` | warm off-white | 0.0 | 0.42 | white keys |
| `Key_Black` | black | 0.05 | 0.5 | black keys |
| `Label_Cream` | cream/warm grey | 0.0 | 0.6 | printed labels |

For the control panel, use a subtle base-color variation or noise texture, a
low-strength normal map, and restrained roughness variation. Do not use a
high-contrast camouflage texture: the reference is worn and vintage, but still
mostly a dark, coherent surface.

For the wood, use separate base-color, roughness, and normal assets. For the
panel, use a subtle roughness map to prevent every area from reflecting light
identically. For labels, prefer actual text geometry or decals over a single
front-face screenshot.

## 5.10 Final reference-matching pass

After all geometry is present:

1. Set the camera to a similar three-quarter front view as the thumbnail.
2. Fit the scene and compare the outer silhouette first.
3. Compare the height of the control panel, wood strip, and keyboard.
4. Compare the left/right margins and keyboard width.
5. Compare module boundaries before individual controls.
6. Compare the density and size of knobs.
7. Compare red indicator placement.
8. Compare label alignment and font weight.
9. Compare the wood color and grain direction.
10. Compare the shadow depth under knobs, switches, keys, and panel borders.
11. Only then adjust individual controls.

Save a descriptor after each milestone: silhouette, modules, controls, labels,
materials, and final detail. If a change makes the result worse, reload the
previous descriptor instead of trying to repair many transforms manually.

## 6. Build a clean scene hierarchy

Create and name groups before adding details. Select several nodes with
Ctrl/Cmd-click, then choose **Create Assembly**.

Use this hierarchy:

```text
Pro54
├── Chassis
├── FrontPanel
│   ├── OscillatorA
│   ├── OscillatorB
│   ├── Mixer
│   ├── Filter
│   ├── FilterEnvelope
│   ├── LFO
│   ├── PolyMod
│   ├── WheelMod
│   ├── AmplifierEnvelope
│   ├── Master
│   └── Delay
├── Labels
├── Displays
└── Keyboard
```

Rename every node immediately. Names such as `FilterCutoff_Knob` and
`OscA_Saw_Toggle` are much safer than `Cylinder 12` when binding and diagnosing
the finished descriptor.

Lock `Chassis` and finished panel groups as soon as their proportions are
approved. Hide groups temporarily when working on parts underneath them.

## 7. Block out the chassis

### 7.1 Main body

1. Choose **Primitive: rounded**.
2. Click **Add primitive**.
3. Rename it `Chassis`.
4. Set its width, height, and depth to the chosen overall dimensions.
5. Use a small radius, generally between `0.01` and `0.04` scene units.
6. Use enough tessellation to make the silhouette smooth, but do not use
   unnecessarily high values during blockout.
7. Set a dark charcoal base color.
8. Set metallic near `0.1` to `0.3` and roughness near `0.55` to `0.75`.

The body should have visible side walls. A flat plane with a texture is not an
acceptable substitute for the chassis.

### 7.2 Front panel

1. Add a thin **rounded** or **box** primitive.
2. Rename it `FrontPanel`.
3. Place it slightly above the chassis, leaving a small visible lip.
4. Rotate it only after the control layout is correct.
5. Give it a different material from the chassis: dark blue/black or another
   authorized design color, with a slightly lower roughness.

Do not scale a panel from a screenshot until its proportions look correct from
three-quarter view. Use **Fit scene**, then orbit the camera and inspect the
front, sides, and top.

### 7.3 Recesses and raised sections

For each functional area, create a thin rounded box:

- place it just above or just below the panel;
- use a subtle material contrast;
- keep the edge radius small;
- group it with that section's controls.

A recess can be made from a dark rounded box plus a slightly smaller inner box.
Avoid coplanar surfaces: leave a small depth difference to prevent flickering.

## 8. Lay out the synthesizer sections

Work from large areas to small areas. The exact coordinates are less important
than consistent spacing and a readable control hierarchy.

Suggested front-to-back arrangement:

1. **Upper band**: oscillator A and oscillator B.
2. **Middle band**: mixer, filter, filter envelope, LFO/modulation.
3. **Lower or right band**: amplifier envelope, master, and delay.
4. **Bottom edge**: keyboard, wheels, or performance controls if your host needs
   them.

For each section:

1. Create its background panel.
2. Add the knobs and switches.
3. Add labels.
4. Group the finished section.
5. Lock the group.
6. Use **Focus selected** to inspect it at close range.

Leave enough space around every control for a pointer, a label, and a hand or
mouse interaction target. A realistic model that cannot be operated is not a
successful instrument interface.

## 9. Model reusable controls

### 9.1 Knob assembly

Create one knob as an assembly and duplicate it.

1. Add a **cylinder** for the knob body.
2. Rotate it so its circular face points toward the user.
3. Set a realistic radius and shallow depth.
4. Use a medium-to-high tessellation for the final copy.
5. Add a smaller cylinder or rounded primitive for the cap or center.
6. Add a very thin box as the pointer mark.
7. Group the pieces and name the group, for example
   `FilterCutoff_Knob_Assembly`.
8. Set the pivot at the knob's rotational center.

Use separate materials for the knob body, cap, pointer, and panel. The pointer
should be high contrast but not emissive unless it is an illuminated control.

For a more realistic result:

- use a rougher material on rubber/plastic knobs;
- use a slightly metallic, lower-roughness material for metal caps;
- make the pointer physically raised or recessed rather than only painting it;
- add a thin washer or shadow ring under the knob;
- vary knob size only when the design requires it.

### 9.2 Toggle switch

Build a toggle from:

1. a small base box or cylinder;
2. a narrow shaft;
3. a thin rounded lever;
4. optional end caps.

Set the lever's pivot at its base, not at its geometric center. The rest pose and
two-state pose should be visibly different but physically plausible.

### 9.3 Buttons

Use a rounded box for the button cap and a smaller dark box beneath it. Add a
label or indicator surface. Keep the button's travel small; excessive movement
looks like a slider.

### 9.4 Sliders

Use a recessed rectangular track, a guide, and a movable cap. The cap should
translate along one local axis. Keep the track and cap in one group, but keep the
cap as the separately animated component.

### 9.5 Displays and LEDs

Use a dark plane or thin box behind a text visual. Add a small emissive material
only to the glyphs or LED surface. Avoid making the entire panel emissive.

## 10. Add labels and typography

1. Click **Add text**.
2. Select the text node.
3. Edit its **Text** value in the inspector.
4. Set a readable font family and size.
5. Rename the node to describe its purpose, for example `Label_Filter_Cutoff`.
6. Group labels with their functional section.

Use short labels for the main control face. Put longer descriptions in a
secondary legend or host UI. Align labels consistently and keep their baseline
orientation the same.

The editor preview can render text, but exported runtime font parity depends on
the consumer having the same authorized font asset. Package the font or choose a
runtime-available font rather than relying on a local machine font.

## 11. Create materials and texture maps

### 11.1 Numeric PBR setup

Select a node and choose **Create material**. Start with:

| Surface | Metallic | Roughness | Notes |
|---|---:|---:|---|
| Painted chassis | 0.1–0.3 | 0.55–0.75 | broad soft highlights |
| Painted panel | 0.1–0.25 | 0.45–0.65 | slightly cleaner than chassis |
| Brushed metal | 0.7–1.0 | 0.25–0.5 | do not use on every part |
| Rubber knob | 0.0–0.1 | 0.7–0.9 | broad, dull response |
| Plastic knob | 0.0–0.2 | 0.45–0.7 | vary color and roughness |
| Screen/LED | 0.0–0.1 | 0.2–0.45 | use restrained emissive color |

These ranges are starting points. Adjust while inspecting the model under
different camera angles.

### 11.2 Import texture maps

1. Ensure a 3D scene exists.
2. Click **Import images**.
3. Select authorized PNG, JPEG, or WebP files.
4. Select a node and create or choose its material.
5. Assign maps in the material inspector:
   - **Base color map** for albedo/color;
   - **Metallic/roughness map** for packed PBR values;
   - **Normal map** for fine surface relief;
   - **Occlusion map** for crevices;
   - **Emissive map** for lights/screens;
   - **Alpha map** only when transparency is intentional.
6. Check the texture color space:
   - base color, emissive, and alpha are normally `srgb`;
   - normal, metallic/roughness, and occlusion are normally `linear`.

Do not bake the entire instrument into one image. Keep geometry, labels, and
surface detail separate so controls remain selectable and movable.

## 12. Recommended Pro54 control inventory

Use the native GUI beside the editor and build the following visual groups.
The endpoint ID in the second column is the binding key for the final pass.

| Section | Visual controls and endpoint IDs |
|---|---|
| Poly Mod | `PolyModFilterEnv`, `PolyModOscB`, `PolyModFreqA`, `PolyModPWA`, `PolyModFilt` |
| Oscillator A | `OscAFreq`, `OscASaw`, `OscAPulse`, `OscAPW`, `OscASync` |
| Mixer | `MixerOscALevel`, `MixerOscBLevel`, `MixerNoiseLevel`, `ExternalInputLevel` |
| Filter | `FilterCutoff`, `FilterResonance`, `FilterEnvAmt`, `FilterKeyboardTracking`, `FilterHPF`, `FilterInvertEnv` |
| Filter envelope | `FilterAttack`, `FilterDecay`, `FilterSustain`, `FilterRelease` |
| Delay | `DelayTime`, `DelaySpread`, `DelayDepth`, `DelayRate`, `DelayFeedback`, `DelayHiCut`, `DelayLoCut`, `DelayINV`, `DelayON`, `DelayWet`, `DelaySync`, `DelayMidi` |
| LFO | `LfoMidiSync`, `LfoFrequency`, `LfoShapeSaw`, `LfoShapeTri`, `LfoShapePulse` |
| Oscillator B | `OscBFreq`, `OscBFreqFine`, `OscBShapeSaw`, `OscBShapeTri`, `OscBShapePulse`, `OscBPWAmount`, `OscBSubOsc`, `OscBKKeyboardTracking` |
| Wheel modulation | `WheelModulationLfoNoise`, `WheelModulationFreqOscA`, `WheelModulationFreqOscB`, `WheelModulationPWA`, `WheelModulationPWB`, `WheelModulationFilter` |
| Performance | `Glide`, `Unison`, `Release`, `Velocity`, `Repeat`, `Drone` |
| Amplifier envelope | `AmplifierAttack`, `AmplifierDecay`, `AmplifierSustain`, `AmplifierRelease` |
| Master | `Analog`, `MasterTune`, `Volume`, `ModWheel`, `PitchBend`, `FilterVersion`, `ActiveVoices`, `TestTone` |

Boolean endpoints use a range of `0` to `1` and should normally be represented by
toggle or button behavior. Continuous endpoints in this module generally expose
`0` to `100`; use the exact metadata returned by the loaded WAM, not assumptions
from the table.

The module also exposes:

- `eventIn` for NoteOn, NoteOff, PitchBend, and Control events;
- `midiIn` for MIDI input;
- `externalIn` for audio input;
- `out` for stereo audio output.

These are endpoints, not ordinary rotary controls. MIDI and audio routing belongs
to the host/runtime integration.

## 13. Bind controls to Pro54 parameters

### 13.1 What a binding must contain

A parameter binding needs:

- the exact `endpoint_id`;
- `endpoint_type: "parameter"`;
- a mapping with minimum, maximum, and step;
- the component behavior;
- a pivot, axis, and rest/min/max pose.

For a rotary control, use `behavior: "rotary"` and `input_mapping.mode: "angular"`.
For a slider, use `behavior: "slider"` and `input_mapping.mode: "axis"`.
For a boolean, use `behavior: "toggle"`.

### 13.2 Example rotary binding

The following is the shape to use when adding a binding to a saved scene
descriptor. Replace the node and endpoint IDs with the actual control:

```json
{
  "id": "filter-cutoff-control",
  "name": "Filter Cutoff",
  "kind": "interactive",
  "parent": "Filter",
  "transform": {
    "position": [0.0, 0.0, 0.0],
    "rotation": [0.0, 0.0, 0.0],
    "scale": [1.0, 1.0, 1.0]
  },
  "pivot": [0.0, 0.0, 0.0],
  "visible": true,
  "locked": false,
  "interaction": {
    "behavior": "rotary",
    "pivot": [0.0, 0.0, 0.0],
    "axis": [0.0, 1.0, 0.0],
    "rest_pose": { "rotation": [0.0, 0.0, 0.0] },
    "min_pose": { "rotation": [0.0, -2.356194, 0.0] },
    "max_pose": { "rotation": [0.0, 2.356194, 0.0] },
    "input_mapping": { "mode": "angular", "sensitivity": 1.0 },
    "binding": {
      "endpoint_id": "FilterCutoff",
      "endpoint_type": "parameter",
      "label": "Filter Cutoff",
      "mapping": {
        "minimum": 0.0,
        "maximum": 100.0,
        "step": 0.0,
        "default": 29.9213,
        "clamp": "clamp"
      }
    }
  }
}
```

The exact visual mesh assembly and the interactive behavior are separate
concepts. Keep the knob mesh and pointer as the visual assembly, and make the
interactive component's transform/pivot match that assembly. Do not use a
Babylon runtime object or a DOM element as the saved binding identity.

### 13.3 Example boolean binding

```json
{
  "behavior": "toggle",
  "pivot": [0.0, 0.0, 0.0],
  "axis": [1.0, 0.0, 0.0],
  "rest_pose": { "rotation": [-0.25, 0.0, 0.0] },
  "min_pose": { "rotation": [-0.25, 0.0, 0.0] },
  "max_pose": { "rotation": [0.25, 0.0, 0.0] },
  "input_mapping": { "mode": "button" },
  "binding": {
    "endpoint_id": "OscASaw",
    "endpoint_type": "parameter",
    "mapping": {
      "minimum": 0.0,
      "maximum": 1.0,
      "step": 1.0,
      "default": 1.0,
      "clamp": "clamp"
    }
  }
}
```

Do not bind a label such as “Saw” if the endpoint ID is unknown. If the WAM
reports a missing or incompatible endpoint, fix the binding rather than
silently leaving a decorative control that appears functional.

## 14. Make the model feel physical

Use these checks for every section:

1. **Contact**: every knob, switch, and panel should appear attached to a surface.
2. **Clearance**: moving controls must not intersect nearby geometry.
3. **Shadow**: add physical depth so ambient occlusion and shadows reveal gaps.
4. **Scale**: knob diameter, label height, and panel thickness should agree.
5. **Variation**: use small roughness/color differences instead of random colors.
6. **Edges**: bevel-like rounded primitives are preferable to infinitely sharp boxes.
7. **Orientation**: labels face the user and controls rotate around meaningful pivots.
8. **Readability**: inspect from the intended playing distance, not only zoomed in.

Orbit the camera repeatedly. A model that looks correct from the front but has
paper-thin sides, floating labels, or intersecting controls is not finished.

## 15. Save, validate, and recover safely

1. Open **Load/Save**.
2. Click **Show current descriptor**.
3. Copy the JSON to a versioned project file.
4. Reload that JSON in a fresh editor session.
5. Confirm the scene hierarchy, materials, transforms, and text survive.
6. Read the **Diagnostics** panel.
7. Fix every error before export:
   - missing assets;
   - unsupported features;
   - invalid transforms;
   - unbound interactive components;
   - missing or incompatible WAM endpoints.

The scene loader validates before replacing the current project. If a load fails,
keep the current descriptor and correct the failing JSON rather than deleting the
working scene.

When assets are available through the project package API, export a portable
package rather than relying on absolute paths, temporary URLs, or a local
development server. The package must contain every referenced model, texture,
decal, and font asset with relative paths and integrity data.

## 16. Test the final instrument

### Visual test

- Fit the complete scene.
- Inspect front, rear, left, right, and top angles.
- Toggle visibility for each section.
- Confirm no control is floating or hidden inside the panel.
- Confirm text remains readable at the intended distance.

### Interaction test

- Turn each rotary control through its minimum, center, and maximum.
- Move each slider to both ends.
- Toggle every boolean control twice.
- Confirm the visual pose follows the parameter.
- Change a parameter externally and confirm the visual pose follows it.
- Confirm a control write does not create an update loop.
- Reset to defaults and confirm the scene returns to its declared rest pose.

### WAM test

- Send MIDI notes and verify audio output.
- Test NoteOn and NoteOff behavior.
- Test pitch bend and modulation wheel if the host exposes them.
- Test audio input only if the host supplies `externalIn`.
- Confirm the module can be destroyed and recreated without stale subscriptions.

### Packaging test

- Export the portable project.
- Move it to another directory or host.
- Load it without the original local files or network paths.
- Verify all models, textures, labels, and bindings.

## 17. Recommended working order

Use these milestones and do not move on until each one is correct:

1. **Milestone 1 — blockout**: chassis and front panel proportions.
2. **Milestone 2 — sections**: all functional area panels and hierarchy.
3. **Milestone 3 — controls**: one realistic knob, switch, slider, and button
   assembly duplicated consistently.
4. **Milestone 4 — labels**: readable section and control names.
5. **Milestone 5 — materials**: PBR values and authorized maps.
6. **Milestone 6 — detail**: recesses, washers, pointers, displays, LEDs, and
   keyboard/performance surfaces.
7. **Milestone 7 — bindings**: exact endpoint IDs and validated mappings.
8. **Milestone 8 — runtime**: bidirectional parameter updates, MIDI/audio, and
   disposal.
9. **Milestone 9 — package**: portable export, reload, and consumer verification.

The highest-quality result is usually a medium-complexity scene with correct
depth, pivots, materials, and interaction rather than a very dense scene with
incorrect scale or unbound controls.

## 18. Current limitations to keep in mind

- A 2D reference cannot automatically become a complete 3D Pro54 model.
- The current visible hierarchy panel does not expose a full interactive-node
  mesh-authoring workflow for every control shape. The Pro54 example is
  pre-authored, while generic scene bindings can be entered in the inspector and
  must use the endpoint ID and range reported by the loaded WAM.
- The editor preview retains its own 49-note keyboard geometry. The descriptor
  declares the `LivePianoN3D` reuse contract, but WAM Jam Party must consume that
  declaration and connect the reused keyboard's MIDI output before runtime reuse
  is available.
- GLB/glTF and portable package support exists at the library/API level, but the
  user-facing file workflow and external companion-runtime integration still need
  verification.
- Editor preview success alone does not prove that every consumer runtime
  reproduces the same materials, fonts, animations, audio, MIDI, and disposal.
- Exact visual similarity depends on authorized source assets, measurements,
  lighting, texture quality, and the final runtime renderer.

Treat these limitations as validation gates, not as reasons to fake a screenshot
surface or silently drop a control.
