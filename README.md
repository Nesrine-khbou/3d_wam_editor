# WAM 3D Editor

A Babylon.js-based editor for creating realistic, interactive 3D
interfaces for **Web Audio Modules (WAMs)**.

The editor allows you to build 3D instruments using scene primitives,
organize objects into assemblies, create PBR materials, import GLB/glTF
assets, and connect interactive controls to live WAM parameters.

## Pro54 3D Demo

The project includes an interactive 3D reconstruction of the Pro54
synthesizer. It uses the Pro54 Web Audio Module as its sound engine,
with 3D controls connected directly to the WAM parameters.

**[Watch the Pro54 3D
demo](https://drive.google.com/file/d/1iylFxQclg1LifJrJ9BDWh8Jdmqlrd1jM/view?usp=sharing)**

## Getting Started

### View only the 3D synth

Run the app locally and open `http://localhost:5172/synth.html` to use the
Pro54 synth without the editor panels. Its 3D controls and keyboard are
connected to the Pro54 audio module. Click or tap the page once to allow
your browser to start audio. Select the headset icon in the bottom-right
corner to enter or exit VR. With a compatible headset and secure origin,
it starts an immersive WebXR session. Without a headset, it opens Babylon's
full-screen desktop VR view with one 3D image. Use `WASD` (or `ZQSD`) to
move (`WASD` is the usual English keyboard layout; `ZQSD` is the French
AZERTY layout), hold `Shift` and drag to look around, click switches and
keys, and click-drag rotary knobs. A reticle labels the control under the
pointer. Press `Esc` or click the headset icon to exit.

GitHub Pages is static hosting for a repository. This project has a workflow
that builds the pages and publishes the synth viewer as the site homepage;
the editor is also published at `/editor.html`. To test the hosted site,
push to `main` after enabling **Settings → Pages → Build and deployment →
GitHub Actions**. The workflow run and resulting site URL appear under the
repository's **Actions** tab.

### Run the editor

Make sure Node.js and npm are installed, then run:

``` bash
npm install
npm run dev
```

Open the local URL printed by Vite (normally `http://localhost:5172`).

### Build and test

``` bash
npm run build
npm test
```

## Load the Pro54 Preset

1.  Open the **Web Audio Module** panel.

2.  Enter the Pro54 WAM URL:

    ``` text
    https://wam-4tt.pages.dev/Pro54/index.js
    ```

3.  Wait for the WAM to load.

4.  Open **Examples** and select **Pro54 3D**.

5.  Open **Scene Hierarchy** to explore the scene.

## Pro54 3D Reconstruction

The Pro54 preset is built from individual 3D scene elements rather than
a single image. It includes:

-   A rounded chassis with a recessed control panel and wood-colored
    strip.
-   Separate assemblies for the synthesizer's main sections:
    oscillators, mixer, filter, delay, LFO, envelopes, performance, and
    master controls.
-   Interactive rotary knobs and toggle switches.
-   Individual 3D text labels.
-   A keyboard with 49 white keys and 35 black keys.
-   A program display.

The scene elements are organized into a hierarchy, making the instrument
easier to inspect and edit.

## Editor Features

### Scene editing

-   Create objects from primitives such as boxes, cylinders, spheres,
    planes, rounded shapes, and lathed shapes.
-   Organize objects into assemblies.
-   Rename, duplicate, group, ungroup, and delete scene objects.
-   Edit position, rotation, scale, and pivot using numeric fields or
    gizmos.
-   Use snapping and Local/World transform modes.

### Materials and assets

-   Create and edit PBR materials.
-   Adjust base color, metallic, roughness, and transparency.
-   Import authorized PNG, JPEG, and WebP textures.
-   Load GLB/glTF assets.

### Interactive WAM controls

Scene objects can be configured as interactive controls and connected to
WAM parameter endpoints.

Supported interaction behaviors include:

-   `rotary`
-   `toggle`
-   `momentary`
-   `slider`
-   `multi_position`
-   `display`

The runtime supports direct pointer interaction and synchronization with
external WAM parameter updates. For example, rotating a 3D knob changes
its associated WAM parameter, while external parameter changes update
the control's visual state.

## Scene Management

The **Load/Save** panel allows you to:

-   View and copy the current scene descriptor.
-   Load a scene from JSON.
-   Save versioned scene descriptors.
-   Check the scene using the Diagnostics panel.

Scene descriptors preserve the scene structure, transforms, materials,
and interaction bindings.

## Tests

Run the following commands to build the project and execute the test
suite:

``` bash
npm run build
npm test
```

The tests cover scene descriptors, validation, primitives, materials,
runtime components, asset handling, and editor interactions.
