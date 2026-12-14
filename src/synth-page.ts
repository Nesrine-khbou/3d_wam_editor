import { initializeWamHost } from "@webaudiomodules/sdk";
import { WebAudioModule } from "@webaudiomodules/api";
import { FreeCamera, Vector3 } from "@babylonjs/core";
import { WebXRState } from "@babylonjs/core/XR/webXRTypes";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { Scene } from "@babylonjs/core/scene";
import { createWamSceneAdapter, readWamParameterMetadata } from "./scene/WamSceneAdapter.ts";
import { Pro54Example } from "./examples/pro54.ts";
import { WamGui3DPane } from "./editor/WamGui3DPane.ts";
import type { WamGuiSceneDocument } from "./descriptor/WamGuiScene.ts";
import type { WebXRDefaultExperience } from "@babylonjs/core/XR/webXRDefaultExperience";

function getViewerElements(): {
    sceneHost: HTMLDivElement;
    aim: HTMLDivElement;
    aimLabel: HTMLSpanElement;
    status: HTMLParagraphElement;
    hint: HTMLParagraphElement;
    vrButton: HTMLButtonElement;
    vrStatus: HTMLSpanElement;
} {
    const sceneHost = document.getElementById("synth-scene");
    const aim = document.getElementById("vr-aim");
    const aimLabel = document.getElementById("vr-aim-label");
    const status = document.getElementById("synth-status");
    const hint = document.getElementById("synth-hint");
    const vrButton = document.getElementById("vr-button");
    const vrStatus = document.getElementById("vr-status");
    if (
        !(sceneHost instanceof HTMLDivElement)
        || !(aim instanceof HTMLDivElement)
        || !(aimLabel instanceof HTMLSpanElement)
        || !(status instanceof HTMLParagraphElement)
        || !(hint instanceof HTMLParagraphElement)
        || !(vrButton instanceof HTMLButtonElement)
        || !(vrStatus instanceof HTMLSpanElement)
    ) {
        throw new Error("The synth viewer page is missing a required viewer element");
    }
    return { sceneHost, aim, aimLabel, status, hint, vrButton, vrStatus };
}

function getSceneDocument(): WamGuiSceneDocument {
    const sceneDocument = Pro54Example.scene;
    if (!sceneDocument) throw new Error("The Pro54 example does not contain a scene");
    return sceneDocument;
}

const { sceneHost, aim, aimLabel, status, hint, vrButton, vrStatus } = getViewerElements();
const sceneDocument = getSceneDocument();

let audioContext: AudioContext | undefined;
let wamInstance: WebAudioModule | undefined;
let sceneView: WamGui3DPane | undefined;
let xrExperience: WebXRDefaultExperience | undefined;
let desktopVRCamera: FreeCamera | undefined;
let desktopVRCanvas: HTMLCanvasElement | undefined;
let movementObserver: Observer<Scene> | undefined;
let xrSupported = false;
let desktopVRActive = false;
const movementKeys = new Set<string>();
let lookPointerId: number | undefined;
let lastLookX = 0;
let lastLookY = 0;

const movementKeyCodes = new Set([
    "KeyW", "KeyA", "KeyS", "KeyD",
    "KeyZ", "KeyQ",
]);

const resumeAudio = (): void => {
    if (!audioContext || audioContext.state !== "suspended") return;
    void audioContext.resume().catch(error => {
        console.error("Unable to start synth audio after user interaction", error);
        status.hidden = false;
        status.dataset.state = "error";
        status.textContent = "Audio could not start. Check your browser audio permissions and try again.";
    });
};

const disposeViewer = (): void => {
    document.removeEventListener("pointerdown", resumeAudio, true);
    document.removeEventListener("keydown", resumeAudio, true);
    document.removeEventListener("fullscreenchange", handleFullscreenChange);
    vrButton.removeEventListener("click", toggleVR);
    if (desktopVRActive) setDesktopVR(false);
    xrExperience?.dispose();
    xrExperience = undefined;
    if (sceneView) {
        sceneView.dispose();
        sceneView.scene.dispose();
        sceneView.engine.dispose();
        sceneView = undefined;
    }
    if (wamInstance) {
        wamInstance.audioNode.destroy();
        wamInstance = undefined;
    }
    if (audioContext && audioContext.state !== "closed") {
        const context = audioContext;
        audioContext = undefined;
        void context.close().catch(error => console.error("Unable to close synth audio", error));
    }
};

window.addEventListener("pagehide", disposeViewer, { once: true });

function updateVRButton(state: WebXRState): void {
    const active = state === WebXRState.IN_XR || desktopVRActive;
    vrButton.setAttribute("aria-pressed", String(active));
    vrButton.setAttribute("aria-label", active ? "Exit VR mode" : "Enter VR mode");
    vrButton.title = desktopVRActive
        ? "Exit desktop VR mode"
        : xrSupported
            ? active ? "Exit VR mode" : "Enter VR mode"
            : "Enter desktop VR mode (no headset required)";
    vrButton.classList.toggle("is-active", active);
    vrButton.disabled = state === WebXRState.ENTERING_XR
        || state === WebXRState.EXITING_XR;
}

function moveDesktopCamera(): void {
    const camera = desktopVRCamera;
    const viewer = sceneView;
    if (!camera || !viewer || movementKeys.size === 0) return;

    const forward = camera.getDirection(new Vector3(0, 0, 1));
    const right = camera.getDirection(new Vector3(1, 0, 0));
    forward.y = 0;
    right.y = 0;
    forward.normalize();
    right.normalize();

    const movement = Vector3.Zero();
    if (movementKeys.has("KeyW") || movementKeys.has("KeyZ")) movement.addInPlace(forward);
    if (movementKeys.has("KeyS")) movement.subtractInPlace(forward);
    if (movementKeys.has("KeyD")) movement.addInPlace(right);
    if (movementKeys.has("KeyA") || movementKeys.has("KeyQ")) movement.subtractInPlace(right);
    if (movement.lengthSquared() > 0) {
        movement.normalize().scaleInPlace(viewer.engine.getDeltaTime() * 0.00065);
        const nextPosition = camera.position.add(movement);
        const distanceFromSynth = Vector3.Distance(nextPosition, viewer.camera.target);
        if (distanceFromSynth >= 0.9 && distanceFromSynth <= 6) {
            camera.position.copyFrom(nextPosition);
        }
    }
}

function onDesktopVRKeyDown(event: KeyboardEvent): void {
    if (desktopVRActive && event.key === "Escape") {
        event.preventDefault();
        toggleVR();
        return;
    }
    if (!desktopVRActive || !movementKeyCodes.has(event.code)) return;
    movementKeys.add(event.code);
    event.preventDefault();
}

function onDesktopVRKeyUp(event: KeyboardEvent): void {
    movementKeys.delete(event.code);
}

function onDesktopVRBlur(): void {
    movementKeys.clear();
}

function updateAimTarget(clientX: number, clientY: number): void {
    const viewer = sceneView;
    const canvas = desktopVRCanvas;
    if (!viewer || !canvas) return;
    const bounds = canvas.getBoundingClientRect();
    const pick = viewer.scene.pick(
        (clientX - bounds.left) * canvas.width / bounds.width,
        (clientY - bounds.top) * canvas.height / bounds.height,
    );
    const mesh = pick?.hit ? pick.pickedMesh : null;
    const keyboardNote = mesh?.metadata?.sceneKeyboardNote;
    const nodeId = typeof mesh?.metadata?.sceneInteractiveNodeId === "string"
        ? mesh.metadata.sceneInteractiveNodeId
        : null;
    const node = nodeId
        ? sceneDocument.nodes.find(candidate => candidate.id === nodeId)
        : undefined;
    const behavior = node?.kind === "interactive" ? node.interaction.behavior : undefined;
    const target = typeof keyboardNote === "number" || node?.kind === "interactive";
    aim.classList.toggle("is-target", target);
    aimLabel.textContent = typeof keyboardNote === "number"
        ? `Key ${keyboardNote} · click and hold`
        : node?.kind === "interactive"
            ? `${node.name} · ${behavior === "rotary" || behavior === "slider" ? "click and drag" : "click"}`
            : "";
}

function onDesktopVRPointerDown(event: PointerEvent): void {
    updateAimTarget(event.clientX, event.clientY);
    if (!desktopVRActive || !event.shiftKey || !desktopVRCanvas || !desktopVRCamera) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    lookPointerId = event.pointerId;
    lastLookX = event.clientX;
    lastLookY = event.clientY;
    desktopVRCanvas.setPointerCapture(event.pointerId);
}

function onDesktopVRPointerMove(event: PointerEvent): void {
    aim.style.left = `${event.clientX}px`;
    aim.style.top = `${event.clientY}px`;
    updateAimTarget(event.clientX, event.clientY);
    if (lookPointerId !== event.pointerId || !desktopVRCamera) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    desktopVRCamera.rotation.y += (event.clientX - lastLookX) * 0.003;
    desktopVRCamera.rotation.x = Math.max(
        -Math.PI / 2 + 0.05,
        Math.min(Math.PI / 2 - 0.05, desktopVRCamera.rotation.x + (event.clientY - lastLookY) * 0.003),
    );
    lastLookX = event.clientX;
    lastLookY = event.clientY;
}

function onDesktopVRPointerEnd(event: PointerEvent): void {
    if (lookPointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (desktopVRCanvas?.hasPointerCapture(event.pointerId)) {
        desktopVRCanvas.releasePointerCapture(event.pointerId);
    }
    lookPointerId = undefined;
}

function resizeViewerCanvas(viewer: WamGui3DPane): void {
    const canvas = viewer.element.querySelector("canvas");
    if (!canvas) return;
    const bounds = canvas.getBoundingClientRect();
    viewer.engine.setSize(Math.round(bounds.width), Math.round(bounds.height), true);
}

function setDesktopVR(enabled: boolean): void {
    const viewer = sceneView;
    if (!viewer || desktopVRActive === enabled) return;

    if (enabled) {
        resizeViewerCanvas(viewer);
        const camera = new FreeCamera("desktop-vr-camera", viewer.camera.position.clone(), viewer.scene);
        camera.minZ = viewer.camera.minZ;
        camera.fov = viewer.camera.fov;
        camera.setTarget(viewer.camera.target.clone());
        viewer.camera.detachControl();
        viewer.scene.activeCamera = camera;
        desktopVRCamera = camera;
        desktopVRCanvas = viewer.element.querySelector("canvas") ?? undefined;
        desktopVRActive = true;
        if (desktopVRCanvas) desktopVRCanvas.style.cursor = "none";
        aim.hidden = false;
        aim.style.left = `${window.innerWidth / 2}px`;
        aim.style.top = `${window.innerHeight / 2}px`;
        movementObserver = viewer.scene.onBeforeRenderObservable.add(moveDesktopCamera);
        document.addEventListener("keydown", onDesktopVRKeyDown);
        document.addEventListener("keyup", onDesktopVRKeyUp);
        window.addEventListener("blur", onDesktopVRBlur);
        desktopVRCanvas?.addEventListener("pointerdown", onDesktopVRPointerDown, true);
        desktopVRCanvas?.addEventListener("pointermove", onDesktopVRPointerMove, true);
        desktopVRCanvas?.addEventListener("pointerup", onDesktopVRPointerEnd, true);
        desktopVRCanvas?.addEventListener("pointercancel", onDesktopVRPointerEnd, true);
        hint.textContent = "Move: WASD (ZQSD on AZERTY) · look: Shift + drag · click keys/switches, drag knobs";
    } else {
        desktopVRActive = false;
        movementKeys.clear();
        lookPointerId = undefined;
        aim.hidden = true;
        aim.classList.remove("is-target");
        aimLabel.textContent = "";
        document.removeEventListener("keydown", onDesktopVRKeyDown);
        document.removeEventListener("keyup", onDesktopVRKeyUp);
        window.removeEventListener("blur", onDesktopVRBlur);
        desktopVRCanvas?.removeEventListener("pointerdown", onDesktopVRPointerDown, true);
        desktopVRCanvas?.removeEventListener("pointermove", onDesktopVRPointerMove, true);
        desktopVRCanvas?.removeEventListener("pointerup", onDesktopVRPointerEnd, true);
        desktopVRCanvas?.removeEventListener("pointercancel", onDesktopVRPointerEnd, true);
        if (desktopVRCanvas) desktopVRCanvas.style.cursor = "";
        if (movementObserver) viewer.scene.onBeforeRenderObservable.remove(movementObserver);
        movementObserver = undefined;
        desktopVRCamera?.dispose();
        desktopVRCamera = undefined;
        desktopVRCanvas = undefined;
        viewer.scene.activeCamera = viewer.camera;
        viewer.camera.attachControl(false, false, 2);
        resizeViewerCanvas(viewer);
        hint.textContent = "Drag to orbit · Scroll to zoom";
    }
    updateVRButton(xrExperience?.baseExperience.state ?? WebXRState.NOT_IN_XR);
}

function handleFullscreenChange(): void {
    const viewer = sceneView;
    if (viewer) requestAnimationFrame(() => requestAnimationFrame(() => resizeViewerCanvas(viewer)));
    if (desktopVRActive && !document.fullscreenElement) setDesktopVR(false);
}

async function enterDesktopVR(): Promise<void> {
    try {
        await document.documentElement.requestFullscreen();
        setDesktopVR(true);
        status.hidden = true;
    } catch (error) {
        console.warn("Unable to enter full-screen desktop VR mode", error);
        status.hidden = false;
        status.dataset.state = "error";
        status.textContent = "The browser could not enter full screen. Allow full-screen access and try again.";
    }
}

async function prepareVR(viewer: WamGui3DPane): Promise<void> {
    try {
        document.addEventListener("fullscreenchange", handleFullscreenChange);
        vrStatus.textContent = "No headset detected. The button opens a full-screen desktop VR view.";
        updateVRButton(WebXRState.NOT_IN_XR);

        const experience = await viewer.scene.createDefaultXRExperienceAsync({
            disableDefaultUI: true,
            disableTeleportation: true,
        });
        xrExperience = experience;
        experience.baseExperience.onStateChangedObservable.add(updateVRButton);
        xrSupported = await experience.baseExperience.sessionManager.isSessionSupportedAsync("immersive-vr");
        if (!xrSupported) {
            experience.dispose();
            xrExperience = undefined;
            vrButton.disabled = false;
            hint.textContent = "Drag to orbit · Scroll to zoom · click the headset icon for desktop VR";
            updateVRButton(WebXRState.NOT_IN_XR);
            return;
        }
        updateVRButton(experience.baseExperience.state);
    } catch (error) {
        console.warn("Immersive WebXR is unavailable; desktop VR mode remains available", error);
        xrSupported = false;
        xrExperience?.dispose();
        xrExperience = undefined;
        vrButton.disabled = false;
        vrStatus.textContent = "Immersive VR is unavailable. The button opens a full-screen desktop VR view.";
        hint.textContent = "Drag to orbit · Scroll to zoom · click the headset icon for desktop VR";
        updateVRButton(WebXRState.NOT_IN_XR);
    }
}

function toggleVR(): void {
    const experience = xrExperience;
    if (desktopVRActive) {
        setDesktopVR(false);
        if (document.fullscreenElement) {
            void document.exitFullscreen().catch(error => {
                console.error("Unable to exit full-screen desktop VR mode", error);
            });
        }
        return;
    }
    if (!experience || !xrSupported) {
        void enterDesktopVR();
        return;
    }

    const operation = experience.baseExperience.state === WebXRState.IN_XR
        ? experience.baseExperience.exitXRAsync()
        : experience.baseExperience.enterXRAsync(
            "immersive-vr",
            "local-floor",
            experience.renderTarget,
        );
    void operation.catch(error => {
        console.warn("Unable to start an immersive headset session; entering desktop VR mode", error);
        void enterDesktopVR();
        updateVRButton(experience.baseExperience.state);
    });
}

vrButton.addEventListener("click", toggleVR);

async function showSynth(): Promise<void> {
    try {
        const viewer = new WamGui3DPane();
        sceneView = viewer;
        viewer.element.style.width = "100%";
        viewer.element.style.height = "100%";
        viewer.element.setAttribute("aria-label", "Interactive 3D Pro54 synthesizer");
        const canvas = viewer.element.querySelector("canvas");
        canvas?.setAttribute("aria-label", "3D Pro54 synth; drag to orbit, scroll to zoom, click keys and controls");
        sceneHost.replaceChildren(viewer.element);
        viewer.scene.clearColor.set(0.055, 0.05, 0.045, 1);
        viewer.setSceneDocument(sceneDocument, null, () => {}, () => {});
        viewer.engine.resize();
        viewer.fitScene();
        viewer.camera.radius = 1.8;
        viewer.startRenderLoop();
        const vrReady = prepareVR(viewer);

        status.textContent = "Loading Pro54 audio engine…";
        const context = new AudioContext();
        audioContext = context;
        document.addEventListener("pointerdown", resumeAudio, true);
        document.addEventListener("keydown", resumeAudio, true);

        const [groupId] = await initializeWamHost(context);
        const module = (await import(/* @vite-ignore */ Pro54Example.wam_url)).default as typeof WebAudioModule;
        const instance = await module.createInstance(groupId, context);
        wamInstance = instance;
        instance.audioNode.connect(context.destination);

        const adapter = createWamSceneAdapter(instance.audioNode);
        const parameters = await readWamParameterMetadata(instance.audioNode);
        viewer.setSceneComponentAdapter(adapter, parameters);
        await vrReady;
        status.hidden = true;
    } catch (error) {
        console.error("Unable to load the Pro54 synth", error);
        disposeViewer();
        status.dataset.state = "error";
        status.textContent = error instanceof Error
            ? `Unable to load Pro54 audio: ${error.message}`
            : "Unable to load Pro54 audio.";
    }
}

void showSynth();
