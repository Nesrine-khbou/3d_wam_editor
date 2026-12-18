import "@babylonjs/loaders/glTF";
import { initializeWamHost } from "@webaudiomodules/sdk";
import { WamParameterInfoMap, WebAudioModule } from "@webaudiomodules/api";
import {
    AbstractMesh,
    Color3,
    DynamicTexture,
    FreeCamera,
    Node,
    Quaternion,
    Ray,
    MeshBuilder,
    PointerEventTypes,
    StandardMaterial,
    TransformNode,
    Vector3,
} from "@babylonjs/core";
import { WebXRState } from "@babylonjs/core/XR/webXRTypes";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { Scene } from "@babylonjs/core/scene";
import type { WebXRInputSource } from "@babylonjs/core/XR/webXRInputSource";
import { createWamSceneAdapter, readWamParameterMetadata } from "./scene/WamSceneAdapter.ts";
import type { WamSceneAdapter } from "./scene/WamSceneAdapter.ts";
import { Pro54Example } from "./examples/pro54.ts";
import { WamGui3DPane } from "./editor/WamGui3DPane.ts";
import { XRRotaryKnobInteraction } from "./xr/XRRotaryKnobInteraction.ts";
import { XRHandGripInteraction } from "./xr/XRHandGripInteraction.ts";
import { XRHandKnobInteraction } from "./xr/XRHandKnobInteraction.ts";
import { XRHandSliderInteraction } from "./xr/XRHandSliderInteraction.ts";
import { XRHandSwitchInteraction } from "./xr/XRHandSwitchInteraction.ts";
import { XRHandKeyboardInteraction } from "./xr/XRHandKeyboardInteraction.ts";
import { SynthTestPlayer } from "./xr/SynthTestPlayer.ts";
import type { WamGuiSceneDocument } from "./descriptor/WamGuiScene.ts";
import type { WebXRDefaultExperience } from "@babylonjs/core/XR/webXRDefaultExperience";
import type { WebXRCamera } from "@babylonjs/core/XR/webXRCamera";

function getViewerElements(): {
    sceneHost: HTMLDivElement;
    aim: HTMLDivElement;
    aimLabel: HTMLSpanElement;
    status: HTMLParagraphElement;
    hint: HTMLParagraphElement;
    vrButton: HTMLButtonElement;
    vrStatus: HTMLSpanElement;
    testSoundButton?: HTMLButtonElement;
    placementUI?: HTMLDivElement;
    placementControls?: HTMLDivElement;
    placementToggle?: HTMLButtonElement;
} {
    const sceneHost = document.getElementById("synth-scene");
    const aim = document.getElementById("vr-aim");
    const aimLabel = document.getElementById("vr-aim-label");
    const status = document.getElementById("synth-status");
    const hint = document.getElementById("synth-hint");
    const vrButton = document.getElementById("vr-button");
    const vrStatus = document.getElementById("vr-status");
    const testSoundButton = document.getElementById("test-sound-button");
    const placementUI = document.getElementById("placement-ui");
    const placementControls = document.getElementById("placement-controls");
    const placementToggle = document.getElementById("placement-toggle");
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
    return {
        sceneHost,
        aim,
        aimLabel,
        status,
        hint,
        vrButton,
        vrStatus,
        testSoundButton: testSoundButton instanceof HTMLButtonElement ? testSoundButton : undefined,
        placementUI: placementUI instanceof HTMLDivElement ? placementUI : undefined,
        placementControls: placementControls instanceof HTMLDivElement ? placementControls : undefined,
        placementToggle: placementToggle instanceof HTMLButtonElement ? placementToggle : undefined,
    };
}

function getSceneDocument(): WamGuiSceneDocument {
    const sceneDocument = Pro54Example.scene;
    if (!sceneDocument) throw new Error("The Pro54 example does not contain a scene");
    return sceneDocument;
}

const {
    sceneHost,
    aim,
    aimLabel,
    status,
    hint,
    vrButton,
    vrStatus,
    testSoundButton,
    placementUI,
    placementControls,
    placementToggle,
} = getViewerElements();
const sceneDocument = getSceneDocument();
const toggleControlIds = new Set(sceneDocument.nodes
    .filter(node => node.kind === "interactive" && node.interaction.behavior === "toggle")
    .map(node => node.id));
const placementActions = [
    "closer", "up", "further", "left", "recenter", "right", "reset", "down",
] as const;
type PlacementAction = typeof placementActions[number];

let audioContext: AudioContext | undefined;
let wamInstance: WebAudioModule | undefined;
let sceneAdapter: WamSceneAdapter | undefined;
let hiddenWamGui: HTMLElement | undefined;
let hiddenWamGuiHost: HTMLDivElement | undefined;
let disposeGuiParameterBridge: (() => void) | undefined;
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
let placementPosition = Vector3.Zero();
let placementCenter = Vector3.Zero();
let placementScale = 1;
let placementRotation = Quaternion.Identity();
let placementAnchorForward = new Vector3(0, 0, -1);
let placementAnchorYaw = 0;
let placementPanelOpen = true;
let placementPanel: TransformNode | undefined;
let removePlacementPanelObserver: (() => void) | undefined;
let testSoundPlayer: SynthTestPlayer | undefined;
let testSoundButtonRoot: TransformNode | undefined;
let testSoundButtonTexture: DynamicTexture | undefined;
let removeTestSoundButtonObserver: (() => void) | undefined;
let grabObserver: Observer<Scene> | undefined;
let controlObserver: Observer<Scene> | undefined;
let xrInitialPoseObserver: Observer<WebXRCamera> | undefined;
let knobInteraction: XRRotaryKnobInteraction | undefined;
let handGripInteraction: XRHandGripInteraction | undefined;
let handKnobInteraction: XRHandKnobInteraction | undefined;
let handSliderInteraction: XRHandSliderInteraction | undefined;
let handSwitchInteraction: XRHandSwitchInteraction | undefined;
let handKeyboardInteraction: XRHandKeyboardInteraction | undefined;

const INITIAL_VR_SYNTH_DISTANCE = 1.15;
const INITIAL_VR_SYNTH_HEIGHT_OFFSET = -0.22;
const INITIAL_DESKTOP_CAMERA_RADIUS = 1.35;
const TEST_SOUND_BUTTON_WIDTH = 0.20;
const TEST_SOUND_BUTTON_HEIGHT = 0.13;
const TEST_SOUND_BUTTON_DEPTH = 0.024;
const TEST_SOUND_BUTTON_OFFSET = new Vector3(-0.98, 0.44, 0.28);
const MIN_SYNTH_DISTANCE = 0.55;
const MAX_SYNTH_DISTANCE = 2.2;
const MAX_SYNTH_SIDE_ANGLE = Math.PI / 3; // ±60° arc in front of the user (never 360°)
const MAX_SYNTH_SIDE_OFFSET = 1.2;
const MAX_SYNTH_YAW_OFFSET = Math.PI / 3; // ±60° rotation limit
const MIN_SYNTH_HEIGHT_OFFSET = -0.85;
const MAX_SYNTH_HEIGHT_OFFSET = 0.55;
const controllerRays = new Map<string, Ray>();
const controllerTriggerStates = new Map<string, boolean>();
interface ControllerGrab {
    controllerId: string;
    startHandYaw: number;
    handToHit: Vector3;
    rootToHit: Vector3;
    startRotation: Quaternion;
    startScale: number;
}
interface TwoHandGrab {
    controllerIds: [string, string];
    startMidpoint: Vector3;
    startDistance: number;
    startLineYaw: number;
    startCenterOffset: Vector3;
    startRotation: Quaternion;
    startScale: number;
}
interface PlacementTarget {
    position: Vector3;
    rotation: Quaternion;
    scale: number;
}
const activeGrabs = new Map<string, ControllerGrab>();
let twoHandGrab: TwoHandGrab | undefined;
let grabTarget: PlacementTarget | undefined;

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
    testSoundButton?.removeEventListener("click", toggleTestSound);
    placementControls?.removeEventListener("click", onPlacementControlsClick);
    placementToggle?.removeEventListener("click", onPlacementToggleClick);
    disableXRGrab();
    hidePlacementPanel();
    hideTestSoundButton();
    testSoundPlayer?.dispose();
    testSoundPlayer = undefined;
    if (desktopVRActive) setDesktopVR(false);
    if (xrExperience && xrInitialPoseObserver) {
        xrExperience.baseExperience.onInitialXRPoseSetObservable.remove(xrInitialPoseObserver);
        xrInitialPoseObserver = undefined;
    }
    handGripInteraction?.dispose();
    handGripInteraction = undefined;
    handKnobInteraction?.dispose();
    handKnobInteraction = undefined;
    handSliderInteraction?.dispose();
    handSliderInteraction = undefined;
    handSwitchInteraction?.dispose();
    handSwitchInteraction = undefined;
    handKeyboardInteraction?.dispose();
    handKeyboardInteraction = undefined;
    xrExperience?.dispose();
    xrExperience = undefined;
    if (sceneView) {
        sceneView.dispose();
        sceneView.scene.dispose();
        sceneView.engine.dispose();
        sceneView = undefined;
    }
    disposeGuiParameterBridge?.();
    disposeGuiParameterBridge = undefined;
    sceneAdapter?.connectProgramControlGui(null);
    sceneAdapter = undefined;
    if (wamInstance) {
        if (hiddenWamGui) {
            wamInstance.destroyGui(hiddenWamGui);
            hiddenWamGui = undefined;
        }
        wamInstance.audioNode.destroy();
        wamInstance = undefined;
    }
    hiddenWamGuiHost?.remove();
    hiddenWamGuiHost = undefined;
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

function isPlacementAction(value: unknown): value is PlacementAction {
    return typeof value === "string" && (placementActions as readonly string[]).includes(value);
}

function getPlacementCamera(): NonNullable<NonNullable<WamGui3DPane["scene"]>["activeCamera"]> | undefined {
    return sceneView?.scene.activeCamera ?? sceneView?.camera;
}

function getPlacementCenter(): Vector3 {
    const offset = Vector3.Zero();
    placementCenter.scale(placementScale).rotateByQuaternionToRef(placementRotation, offset);
    return placementPosition.add(offset);
}

function applyPlacementTransform(): void {
    sceneView?.setSceneRootTransform(placementPosition, placementScale, placementRotation);
}

function getHorizontalForward(camera: NonNullable<NonNullable<WamGui3DPane["scene"]>["activeCamera"]>): Vector3 {
    const forward = camera.getDirection(new Vector3(0, 0, 1));
    forward.y = 0;
    if (forward.lengthSquared() < 1e-6) forward.set(0, 0, -1);
    return forward.normalize();
}

function capturePlacementAnchor(camera: NonNullable<NonNullable<WamGui3DPane["scene"]>["activeCamera"]>): void {
    const forward = getHorizontalForward(camera);
    placementAnchorForward = forward;
    placementAnchorYaw = Math.atan2(-forward.x, -forward.z);
}

function centerSynthInFrontOfCamera(
    camera: NonNullable<NonNullable<WamGui3DPane["scene"]>["activeCamera"]>,
    distance = INITIAL_VR_SYNTH_DISTANCE,
): void {
    const forward = getHorizontalForward(camera);
    placementAnchorForward = forward;
    placementAnchorYaw = Math.atan2(-forward.x, -forward.z);
    placementScale = 1;
    placementRotation = Quaternion.RotationYawPitchRoll(placementAnchorYaw, 0, 0);
    const targetCenter = camera.position
        .add(forward.scale(distance))
        .add(new Vector3(0, INITIAL_VR_SYNTH_HEIGHT_OFFSET, 0));
    const rotatedCenter = placementCenter.scale(placementScale)
        .rotateByQuaternionToRef(placementRotation, Vector3.Zero());
    placementPosition = targetCenter.subtract(rotatedCenter);
    applyPlacementTransform();
}

function clampPlacementTarget(target: PlacementTarget): PlacementTarget {
    const camera = getPlacementCamera();
    if (!camera) return target;

    const targetYaw = target.rotation.toEulerAngles().y;
    const relativeYaw = normalizedAngle(targetYaw - placementAnchorYaw);
    const clampedYaw = placementAnchorYaw + Math.max(-MAX_SYNTH_YAW_OFFSET, Math.min(MAX_SYNTH_YAW_OFFSET, relativeYaw));
    const clampedRotation = Quaternion.RotationYawPitchRoll(clampedYaw, 0, 0);

    const rotatedCenter = placementCenter.scale(target.scale)
        .rotateByQuaternionToRef(target.rotation, Vector3.Zero());
    const targetCenter = target.position.add(rotatedCenter);

    const anchorForward = placementAnchorForward;
    const anchorRight = new Vector3(-anchorForward.z, 0, anchorForward.x);
    const dx = targetCenter.x - camera.position.x;
    const dz = targetCenter.z - camera.position.z;
    const forwardComp = dx * anchorForward.x + dz * anchorForward.z;
    const sideComp = dx * anchorRight.x + dz * anchorRight.z;
    const dist = Math.hypot(forwardComp, sideComp);
    const clampedDist = Math.max(MIN_SYNTH_DISTANCE, Math.min(MAX_SYNTH_DISTANCE, dist));
    const azimuth = dist > 1e-5 ? Math.atan2(sideComp, forwardComp) : 0;
    const clampedAzimuth = Math.max(-MAX_SYNTH_SIDE_ANGLE, Math.min(MAX_SYNTH_SIDE_ANGLE, azimuth));
    const clampedForward = Math.cos(clampedAzimuth) * clampedDist;
    const clampedSide = Math.max(-MAX_SYNTH_SIDE_OFFSET, Math.min(MAX_SYNTH_SIDE_OFFSET, Math.sin(clampedAzimuth) * clampedDist));
    const clampedY = camera.position.y + Math.max(
        MIN_SYNTH_HEIGHT_OFFSET,
        Math.min(MAX_SYNTH_HEIGHT_OFFSET, targetCenter.y - camera.position.y),
    );
    const clampedCenter = new Vector3(
        camera.position.x + anchorForward.x * clampedForward + anchorRight.x * clampedSide,
        clampedY,
        camera.position.z + anchorForward.z * clampedForward + anchorRight.z * clampedSide,
    );
    const clampedRotatedCenter = placementCenter.scale(target.scale)
        .rotateByQuaternionToRef(clampedRotation, Vector3.Zero());
    return {
        position: clampedCenter.subtract(clampedRotatedCenter),
        rotation: clampedRotation,
        scale: target.scale,
    };
}

function applyPlacementAction(action: PlacementAction): void {
    const viewer = sceneView;
    const camera = getPlacementCamera();
    if (!viewer || !camera) return;

    const forward = getHorizontalForward(camera);
    const right = camera.getDirection(new Vector3(1, 0, 0));
    right.y = 0;
    if (right.lengthSquared() === 0) right.set(1, 0, 0);
    right.normalize();

    const move = (offset: Vector3): void => {
        const clamped = clampPlacementTarget({
            position: placementPosition.add(offset),
            rotation: placementRotation,
            scale: placementScale,
        });
        placementPosition = clamped.position;
        placementRotation = clamped.rotation;
        applyPlacementTransform();
    };

    switch (action) {
        case "closer":
            move(forward.scale(-0.1));
            break;
        case "further":
            move(forward.scale(0.1));
            break;
        case "left":
            move(right.scale(-0.1));
            break;
        case "right":
            move(right.scale(0.1));
            break;
        case "up":
            move(new Vector3(0, 0.1, 0));
            break;
        case "down":
            move(new Vector3(0, -0.1, 0));
            break;
        case "recenter":
            centerSynthInFrontOfCamera(camera);
            break;
        case "reset":
            placementPosition = Vector3.Zero();
            placementScale = 1;
            placementRotation = Quaternion.Identity();
            capturePlacementAnchor(camera);
            applyPlacementTransform();
            break;
    }
}

function isSynthFrameMesh(mesh: AbstractMesh): boolean {
    const viewer = sceneView;
    const metadata = mesh.metadata;
    if (
        !viewer
        || !metadata
        || metadata.sceneInteractiveNodeId !== null
        || typeof metadata.sceneKeyboardNote === "number"
        || typeof metadata.synthPlacementAction === "string"
        || metadata.synthTestSoundButton === true
    ) return false;

    let node: Node | null = mesh;
    while (node && node !== viewer.container) node = node.parent;
    return node === viewer.container;
}

function normalizedAngle(angle: number): number {
    return Math.atan2(Math.sin(angle), Math.cos(angle));
}

interface GrabPose {
    controllerId: string;
    position: Vector3;
    yaw: number;
    isHand: boolean;
}

function getGrabPose(controller: WebXRInputSource): GrabPose | undefined {
    const isHand = Boolean(
        handGripInteraction?.isHandController(controller.uniqueId)
        || controller.inputSource.hand,
    );
    if (isHand) {
        const grip = handGripInteraction?.getHandGripPose(controller.uniqueId);
        if (!grip) return undefined;
        return {
            controllerId: controller.uniqueId,
            position: grip.position,
            yaw: grip.yaw,
            isHand: true,
        };
    }
    if (!controller.grip || !controller.motionController?.getComponent("xr-standard-squeeze")?.pressed) {
        return undefined;
    }
    return {
        controllerId: controller.uniqueId,
        position: controller.grip.getAbsolutePosition(),
        yaw: controller.grip.absoluteRotationQuaternion.toEulerAngles().y,
        isHand: false,
    };
}

function getSynthNearPoint(point: Vector3, maxMargin = 0.3): Vector3 | undefined {
    const viewer = sceneView;
    if (!viewer) return undefined;
    let bestPoint: Vector3 | undefined;
    let bestDistSq = maxMargin * maxMargin;
    for (const mesh of viewer.container.getChildMeshes(false)) {
        if (!mesh.isEnabled()) continue;
        const metadata = mesh.metadata;
        if (typeof metadata?.synthPlacementAction === "string" || metadata?.synthTestSoundButton === true) {
            continue;
        }
        mesh.computeWorldMatrix(true);
        const box = mesh.getBoundingInfo().boundingBox;
        const clampedX = Math.max(box.minimumWorld.x, Math.min(box.maximumWorld.x, point.x));
        const clampedY = Math.max(box.minimumWorld.y, Math.min(box.maximumWorld.y, point.y));
        const clampedZ = Math.max(box.minimumWorld.z, Math.min(box.maximumWorld.z, point.z));
        const dx = point.x - clampedX;
        const dy = point.y - clampedY;
        const dz = point.z - clampedZ;
        const distSq = dx * dx + dy * dy + dz * dz;
        if (distSq <= bestDistSq) {
            bestDistSq = distSq;
            bestPoint = new Vector3(clampedX, clampedY, clampedZ);
        }
    }
    return bestPoint;
}

function updateXRGrab(): void {
    const experience = xrExperience;
    const viewer = sceneView;
    if (!experience || !viewer || experience.baseExperience.state !== WebXRState.IN_XR) {
        activeGrabs.clear();
        twoHandGrab = undefined;
        grabTarget = undefined;
        handGripInteraction?.reset();
        return;
    }

    const controllers = experience.input.controllers;
    const posesById = new Map<string, GrabPose>();
    for (const controller of controllers) {
        const pose = getGrabPose(controller);
        if (pose) posesById.set(controller.uniqueId, pose);
    }
    for (const controllerId of [...activeGrabs.keys()]) {
        if (!posesById.has(controllerId)) activeGrabs.delete(controllerId);
    }
    for (const controller of controllers) {
        const pose = posesById.get(controller.uniqueId);
        if (!pose || activeGrabs.has(controller.uniqueId)) continue;
        const hitPoint = pose.isHand
            ? getSynthNearPoint(pose.position, 0.3)
                ?? getFrameHitPoint(controller)
                ?? getPlacementCenter()
            : getFrameHitPoint(controller);
        if (hitPoint) activeGrabs.set(controller.uniqueId, createControllerGrab(pose, hitPoint));
    }

    const activeControllerIds = [...activeGrabs.keys()].slice(0, 2);
    if (activeControllerIds.length === 2) {
        const first = posesById.get(activeControllerIds[0]);
        const second = posesById.get(activeControllerIds[1]);
        if (!first || !second) return;
        if (
            !twoHandGrab
            || twoHandGrab.controllerIds[0] !== first.controllerId
            || twoHandGrab.controllerIds[1] !== second.controllerId
        ) {
            twoHandGrab = createTwoHandGrab(first, second);
        }
        grabTarget = calculateTwoHandTarget(first, second, twoHandGrab);
    } else {
        twoHandGrab = undefined;
        grabTarget = undefined;
    }

    if (grabTarget) smoothPlacementToward(clampPlacementTarget(grabTarget), viewer.engine.getDeltaTime() / 1000);
}

function updateXRControls(): void {
    const experience = xrExperience;
    const viewer = sceneView;
    if (!experience || !viewer || experience.baseExperience.state !== WebXRState.IN_XR) {
        viewer?.releaseControllerKeyboardNotes();
        viewer?.releaseControllerKnobClips();
        knobInteraction?.reset();
        handGripInteraction?.reset();
        handKnobInteraction?.reset();
        handSliderInteraction?.reset();
        handSwitchInteraction?.reset();
        handKeyboardInteraction?.reset();
        controllerRays.clear();
        controllerTriggerStates.clear();
        return;
    }

    const grabbingHandIds = twoHandGrab ? new Set(twoHandGrab.controllerIds) : undefined;
    const knobExcludedIds = new Set<string>(grabbingHandIds ?? []);
    const sliderExcludedIds = new Set<string>(grabbingHandIds ?? []);
    const switchExcludedIds = new Set<string>(grabbingHandIds ?? []);
    const keyboardExcludedIds = new Set<string>(grabbingHandIds ?? []);
    for (const controller of experience.input.controllers) {
        const id = controller.uniqueId;
        if (grabbingHandIds?.has(id)) continue;
        const candidates: Array<{ kind: "knob" | "slider" | "switch" | "keyboard"; distance: number; locked: boolean }> = [];
        const knobInfo = handKnobInteraction?.getCandidateInfo(id) ?? null;
        if (knobInfo) candidates.push({ kind: "knob", ...knobInfo });
        const sliderInfo = handSliderInteraction?.getCandidateInfo(id) ?? null;
        if (sliderInfo) candidates.push({ kind: "slider", ...sliderInfo });
        const switchInfo = handSwitchInteraction?.getCandidateInfo(id) ?? null;
        if (switchInfo) candidates.push({ kind: "switch", ...switchInfo });
        const keyboardInfo = handKeyboardInteraction?.getCandidateInfo(id) ?? null;
        if (keyboardInfo) candidates.push({ kind: "keyboard", ...keyboardInfo });
        if (candidates.length === 0) continue;

        const lockedWinner = candidates.find(c => c.locked);
        const winner = lockedWinner ?? candidates.reduce((best, curr) =>
            curr.distance < best.distance ? curr : best,
        );
        if (winner.kind !== "knob") knobExcludedIds.add(id);
        if (winner.kind !== "slider") sliderExcludedIds.add(id);
        if (winner.kind !== "switch") switchExcludedIds.add(id);
        if (winner.kind !== "keyboard") keyboardExcludedIds.add(id);
    }
    handKnobInteraction?.update(knobExcludedIds.size > 0 ? knobExcludedIds : undefined);
    handSliderInteraction?.update(sliderExcludedIds.size > 0 ? sliderExcludedIds : undefined);
    handSwitchInteraction?.update(switchExcludedIds.size > 0 ? switchExcludedIds : undefined);
    handKeyboardInteraction?.update(keyboardExcludedIds.size > 0 ? keyboardExcludedIds : undefined);
    const wandControllers = experience.input.controllers.filter(controller =>
        !handGripInteraction?.isHandController(controller.uniqueId)
        && !controller.inputSource.hand,
    );
    knobInteraction ??= new XRRotaryKnobInteraction(viewer);
    const knobInteraction_ = knobInteraction;
    knobInteraction_.update(wandControllers, viewer.engine.getDeltaTime() / 1000);
    const activeControllerIds = new Set<string>();
    const activatedNodeIds = new Set<string>();
    for (const controller of wandControllers) {
        const controllerId = controller.uniqueId;
        activeControllerIds.add(controllerId);
        let ray = controllerRays.get(controllerId);
        if (!ray) {
            ray = new Ray(Vector3.Zero(), new Vector3(0, 0, 1));
            controllerRays.set(controllerId, ray);
        }
        controller.getWorldPointerRayToRef(ray);
        const pick = viewer.scene.pickWithRay(ray, mesh =>
            typeof mesh.metadata?.sceneInteractiveNodeId === "string"
            || typeof mesh.metadata?.sceneKeyboardNote === "number"
            || mesh.metadata?.synthTestSoundButton === true,
        );
        const pickedMesh = pick?.pickedMesh;
        const pickedId = typeof pick?.pickedMesh?.metadata?.sceneInteractiveNodeId === "string"
            ? pick.pickedMesh.metadata.sceneInteractiveNodeId as string
            : null;
        const keyboardNote = typeof pickedMesh?.metadata?.sceneKeyboardNote === "number"
            ? pickedMesh.metadata.sceneKeyboardNote
            : null;
        const isTestSoundHit = pickedMesh?.metadata?.synthTestSoundButton === true;
        const triggerPressed = Boolean(controller.motionController?.getComponent("xr-standard-trigger")?.pressed);
        const triggerWasPressed = controllerTriggerStates.get(controllerId) ?? false;
        const knobEngaged = knobInteraction_.isEngaged(controllerId);
        const targetMesh = pick?.hit ? pickedMesh : null;
        const lampHit = !knobEngaged ? viewer.pickLampTarget(ray) : null;
        if (!knobEngaged) {
            // Filter lamps (enlarged hit zone), keyboard keys, and toggle switches/buttons get shaped cursors.
            if (lampHit) {
                viewer.setControllerKnobCursor(controllerId, {
                    position: lampHit.geometry.position,
                    normal: lampHit.geometry.normal,
                    up: lampHit.geometry.up,
                    width: lampHit.geometry.width,
                    height: lampHit.geometry.height,
                    radius: Math.max(lampHit.geometry.width, lampHit.geometry.height) / 2,
                    shape: "lamp",
                    snapped: true,
                    locked: triggerPressed,
                });
            } else if (targetMesh && keyboardNote !== null) {
                const geometry = viewer.getKeyCursorGeometry(targetMesh, ray.origin);
                if (geometry) {
                    viewer.setControllerKnobCursor(controllerId, {
                        position: geometry.position,
                        normal: geometry.normal,
                        up: geometry.up,
                        width: geometry.width,
                        height: geometry.height,
                        radius: Math.max(geometry.width, geometry.height) / 2,
                        shape: "key",
                        snapped: true,
                        locked: triggerPressed,
                    });
                } else {
                    viewer.setControllerKnobCursor(controllerId, null);
                }
            } else if (targetMesh && isTestSoundHit) {
                const geometry = getTestSoundButtonCursorGeometry();
                if (geometry) {
                    viewer.setControllerKnobCursor(controllerId, {
                        position: geometry.position,
                        normal: geometry.normal,
                        up: geometry.up,
                        width: geometry.width,
                        height: geometry.height,
                        radius: Math.max(geometry.width, geometry.height) / 2,
                        shape: "switch",
                        snapped: true,
                        locked: triggerPressed,
                    });
                } else {
                    viewer.setControllerKnobCursor(controllerId, null);
                }
            } else if (targetMesh && pickedId && toggleControlIds.has(pickedId)) {
                const geometry = viewer.getNodeCursorGeometry(pickedId, ray.origin);
                if (geometry) {
                    viewer.setControllerKnobCursor(controllerId, {
                        position: geometry.position,
                        normal: geometry.normal,
                        up: geometry.up,
                        width: geometry.width,
                        height: geometry.height,
                        radius: Math.max(geometry.width, geometry.height) / 2,
                        shape: "switch",
                        snapped: true,
                        locked: triggerPressed,
                    });
                } else {
                    viewer.setControllerKnobCursor(controllerId, null);
                }
            } else {
                viewer.setControllerKnobCursor(controllerId, null);
            }
        }
        if (triggerPressed && !triggerWasPressed && keyboardNote !== null && !knobEngaged && !lampHit) resumeAudio();
        viewer.setKeyboardNoteFromController(controllerId, knobEngaged || lampHit ? null : triggerPressed ? keyboardNote : null);
        if (
            triggerPressed
            && !triggerWasPressed
            && !knobEngaged
        ) {
            if (lampHit && !activatedNodeIds.has(lampHit.nodeId)) {
                viewer.activateControllerControl(lampHit.nodeId, lampHit.value);
                activatedNodeIds.add(lampHit.nodeId);
            } else if (isTestSoundHit && !activatedNodeIds.has("synth-test-sound")) {
                toggleTestSound();
                activatedNodeIds.add("synth-test-sound");
            } else if (pickedId && toggleControlIds.has(pickedId) && !activatedNodeIds.has(pickedId)) {
                viewer.activateControllerControl(pickedId);
                activatedNodeIds.add(pickedId);
            }
        }
        controllerTriggerStates.set(controllerId, triggerPressed);
    }

    for (const controllerId of controllerRays.keys()) {
        if (activeControllerIds.has(controllerId)) continue;
        viewer.setKeyboardNoteFromController(controllerId, null);
        viewer.setControllerKnobCursor(controllerId, null);
        viewer.setControllerKnobClip(controllerId, null);
        controllerRays.delete(controllerId);
        controllerTriggerStates.delete(controllerId);
    }
}

function getFrameHitPoint(controller: WebXRInputSource): Vector3 | undefined {
    const viewer = sceneView;
    if (!viewer) return undefined;
    const pointerRay = new Ray(Vector3.Zero(), new Vector3(0, 0, 1));
    controller.getWorldPointerRayToRef(pointerRay);
    const pick = viewer.scene.pickWithRay(pointerRay);
    if (!pick?.hit || !pick.pickedMesh || !pick.pickedPoint || !isSynthFrameMesh(pick.pickedMesh)) {
        return undefined;
    }
    return pick.pickedPoint.clone();
}

function createControllerGrab(pose: GrabPose, hitPoint: Vector3): ControllerGrab {
    return {
        controllerId: pose.controllerId,
        startHandYaw: pose.yaw,
        handToHit: hitPoint.subtract(pose.position),
        rootToHit: hitPoint.subtract(placementPosition),
        startRotation: placementRotation.clone(),
        startScale: placementScale,
    };
}

function getHandLineYaw(first: Vector3, second: Vector3): number {
    const direction = second.subtract(first);
    return Math.atan2(direction.x, direction.z);
}

function createTwoHandGrab(first: GrabPose, second: GrabPose): TwoHandGrab {
    const firstPosition = first.position;
    const secondPosition = second.position;
    const midpoint = firstPosition.add(secondPosition).scale(0.5);
    return {
        controllerIds: [first.controllerId, second.controllerId],
        startMidpoint: midpoint,
        startDistance: Math.max(Vector3.Distance(firstPosition, secondPosition), 0.15),
        startLineYaw: getHandLineYaw(firstPosition, secondPosition),
        startCenterOffset: getPlacementCenter().subtract(midpoint),
        startRotation: placementRotation.clone(),
        startScale: placementScale,
    };
}

function calculateTwoHandTarget(
    first: GrabPose,
    second: GrabPose,
    grab: TwoHandGrab,
): PlacementTarget {
    const firstPosition = first.position;
    const secondPosition = second.position;
    const midpoint = firstPosition.add(secondPosition).scale(0.5);
    const distance = Vector3.Distance(firstPosition, secondPosition);
    const scale = Math.max(0.5, Math.min(2.5, grab.startScale * distance / grab.startDistance));
    const scaleRatio = scale / grab.startScale;
    const rotationDelta = Quaternion.RotationYawPitchRoll(
        normalizedAngle(getHandLineYaw(firstPosition, secondPosition) - grab.startLineYaw),
        0,
        0,
    );
    const rotation = rotationDelta.multiply(grab.startRotation);
    const centerOffset = grab.startCenterOffset.scale(scaleRatio)
        .rotateByQuaternionToRef(rotationDelta, Vector3.Zero());
    const center = midpoint.add(centerOffset);
    const scaledSceneCenter = placementCenter.scale(scale)
        .rotateByQuaternionToRef(rotation, Vector3.Zero());
    return {
        position: center.subtract(scaledSceneCenter),
        rotation,
        scale,
    };
}

function smoothPlacementToward(target: PlacementTarget, deltaSeconds: number): void {
    if (deltaSeconds <= 0) return;
    const positionAlpha = 1 - Math.exp(-deltaSeconds * 16);
    const rotationAlpha = 1 - Math.exp(-deltaSeconds * 14);
    const scaleAlpha = 1 - Math.exp(-deltaSeconds * 12);
    placementPosition = Vector3.Lerp(placementPosition, target.position, positionAlpha);
    placementRotation = Quaternion.Slerp(placementRotation, target.rotation, rotationAlpha);
    placementScale += (target.scale - placementScale) * scaleAlpha;
    applyPlacementTransform();
}

function enableXRGrab(): void {
    if (!sceneView || grabObserver) return;
    grabObserver = sceneView.scene.onBeforeRenderObservable.add(updateXRGrab);
    controlObserver = sceneView.scene.onBeforeRenderObservable.add(updateXRControls);
}

function disableXRGrab(): void {
    activeGrabs.clear();
    twoHandGrab = undefined;
    grabTarget = undefined;
    if (sceneView && grabObserver) sceneView.scene.onBeforeRenderObservable.remove(grabObserver);
    if (sceneView && controlObserver) sceneView.scene.onBeforeRenderObservable.remove(controlObserver);
    grabObserver = undefined;
    controlObserver = undefined;
    sceneView?.releaseControllerKeyboardNotes();
    sceneView?.releaseControllerKnobClips();
    knobInteraction?.reset();
    knobInteraction = undefined;
    handGripInteraction?.reset();
    handKnobInteraction?.reset();
    handSliderInteraction?.reset();
    handSwitchInteraction?.reset();
    handKeyboardInteraction?.reset();
    controllerRays.clear();
    controllerTriggerStates.clear();
}

function onPlacementControlsClick(event: MouseEvent): void {
    if (!placementControls) return;
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest<HTMLButtonElement>("button[data-placement-action]");
    if (!button || !placementControls.contains(button)) return;
    const action = button.dataset.placementAction;
    if (isPlacementAction(action)) applyPlacementAction(action);
}

function updatePlacementToggle(): void {
    if (!placementUI || !placementToggle) return;
    placementUI.classList.toggle("is-collapsed", !placementPanelOpen);
    placementToggle.setAttribute("aria-expanded", String(placementPanelOpen));
    const label = placementPanelOpen ? "Hide position controls" : "Show position controls";
    placementToggle.setAttribute("aria-label", label);
    placementToggle.title = label;
}

function setPlacementPanelOpen(open: boolean): void {
    if (placementPanelOpen === open) return;
    placementPanelOpen = open;
    updatePlacementToggle();
    if (xrExperience?.baseExperience.state === WebXRState.IN_XR) {
        hidePlacementPanel();
        // Temporarily disabled; uncomment to restore the in-VR placement panel.
        // createPlacementPanel();
    }
}

function onPlacementToggleClick(): void {
    setPlacementPanelOpen(!placementPanelOpen);
}

function createPanelButton(
    parent: TransformNode,
    action: string,
    label: string,
    x: number,
    y: number,
    width: number,
    height: number,
    fontSize: number,
): void {
    const viewer = sceneView;
    if (!viewer) return;
    const button = MeshBuilder.CreatePlane(`synth-placement-${action}`, { width, height }, viewer.scene);
    button.parent = parent;
    button.position.set(x, y, 0);
    button.metadata = { synthPlacementAction: action };

    const texture = new DynamicTexture(
        `synth-placement-${action}-texture`,
        { width: 384, height: 192 },
        viewer.scene,
        true,
    );
    texture.drawText(label, null, null, `bold ${fontSize}px Arial`, "#eee9df", "#302d29", true);
    const material = new StandardMaterial(`synth-placement-${action}-material`, viewer.scene);
    material.disableLighting = true;
    material.emissiveColor = Color3.White();
    material.diffuseTexture = texture;
    material.backFaceCulling = false;
    button.material = material;
}

function createPanelInstruction(parent: TransformNode): void {
    const viewer = sceneView;
    if (!viewer) return;
    const instruction = MeshBuilder.CreatePlane("synth-placement-panel-instruction", {
        width: 0.29,
        height: 0.024,
    }, viewer.scene);
    instruction.parent = parent;
    instruction.position.set(-0.02, 0.14, 0);
    instruction.isPickable = false;

    const texture = new DynamicTexture(
        "synth-placement-panel-instruction-texture",
        { width: 512, height: 64 },
        viewer.scene,
        true,
    );
    texture.drawText("AIM AT FRAME + HOLD GRIP", null, null, "bold 26px Arial", "#eee9df", "#302d29", true);
    const material = new StandardMaterial("synth-placement-panel-instruction-material", viewer.scene);
    material.disableLighting = true;
    material.emissiveColor = Color3.White();
    material.diffuseTexture = texture;
    material.backFaceCulling = false;
    instruction.material = material;

    const gestureHint = MeshBuilder.CreatePlane("synth-placement-panel-gesture-hint", {
        width: 0.29,
        height: 0.02,
    }, viewer.scene);
    gestureHint.parent = parent;
    gestureHint.position.set(-0.02, 0.11, 0);
    gestureHint.isPickable = false;
    const gestureTexture = new DynamicTexture(
        "synth-placement-panel-gesture-hint-texture",
        { width: 512, height: 64 },
        viewer.scene,
        true,
    );
    gestureTexture.drawText(
        "1 HAND: MOVE/TURN   2 HANDS: MOVE/TURN/SCALE",
        null,
        null,
        "bold 18px Arial",
        "#c9c1b4",
        "#302d29",
        true,
    );
    const gestureMaterial = new StandardMaterial("synth-placement-panel-gesture-hint-material", viewer.scene);
    gestureMaterial.disableLighting = true;
    gestureMaterial.emissiveColor = Color3.White();
    gestureMaterial.diffuseTexture = gestureTexture;
    gestureMaterial.backFaceCulling = false;
    gestureHint.material = gestureMaterial;
}

function createPlacementPanel(): void {
    const viewer = sceneView;
    const camera = getPlacementCamera();
    if (!viewer || !camera || placementPanel) return;

    const root = new TransformNode("synth-placement-panel", viewer.scene);
    root.parent = camera;
    root.position.set(placementPanelOpen ? 0.36 : 0.45, placementPanelOpen ? -0.29 : -0.32, 0.72);
    placementPanel = root;

    const background = MeshBuilder.CreatePlane("synth-placement-panel-background", {
        width: placementPanelOpen ? 0.36 : 0.075,
        height: placementPanelOpen ? 0.32 : 0.075,
    }, viewer.scene);
    background.parent = root;
    background.position.z = 0.012;
    background.isPickable = false;
    const backgroundMaterial = new StandardMaterial("synth-placement-panel-background-material", viewer.scene);
    backgroundMaterial.disableLighting = true;
    backgroundMaterial.emissiveColor = new Color3(0.055, 0.05, 0.045);
    backgroundMaterial.alpha = 0.94;
    backgroundMaterial.backFaceCulling = false;
    background.material = backgroundMaterial;

    if (placementPanelOpen) {
        createPanelInstruction(root);
        const buttons: Array<{ action: PlacementAction; label: string; x: number; y: number }> = [
            { action: "closer", label: "Closer", x: -0.115, y: 0.04 },
            { action: "up", label: "Up", x: 0, y: 0.04 },
            { action: "further", label: "Further", x: 0.115, y: 0.04 },
            { action: "left", label: "Left", x: -0.115, y: -0.03 },
            { action: "recenter", label: "Center", x: 0, y: -0.03 },
            { action: "right", label: "Right", x: 0.115, y: -0.03 },
            { action: "reset", label: "Reset", x: -0.115, y: -0.10 },
            { action: "down", label: "Down", x: 0, y: -0.10 },
        ];
        for (const { action, label, x, y } of buttons) {
            createPanelButton(root, action, label, x, y, 0.105, 0.058, 58);
        }
        createPanelButton(root, "close-placement-panel", "X", 0.155, 0.14, 0.032, 0.032, 48);
    } else {
        createPanelButton(root, "open-placement-panel", "≡", 0, 0, 0.06, 0.06, 90);
    }

    const observer = viewer.scene.onPointerObservable.add(pointerInfo => {
        if (pointerInfo.type !== PointerEventTypes.POINTERDOWN) return;
        const action = pointerInfo.pickInfo?.pickedMesh?.metadata?.synthPlacementAction;
        if (action === "close-placement-panel" || action === "open-placement-panel") {
            setPlacementPanelOpen(action === "open-placement-panel");
            pointerInfo.event?.preventDefault();
            return;
        }
        if (!isPlacementAction(action)) return;
        applyPlacementAction(action);
        pointerInfo.event?.preventDefault();
    });
    removePlacementPanelObserver = () => viewer.scene.onPointerObservable.remove(observer);
}

function hidePlacementPanel(): void {
    removePlacementPanelObserver?.();
    removePlacementPanelObserver = undefined;
    if (!placementPanel) return;
    for (const mesh of placementPanel.getChildMeshes()) mesh.material?.dispose(false, true);
    placementPanel.dispose();
    placementPanel = undefined;
}

function ensureTestSoundPlayer(): SynthTestPlayer {
    if (!testSoundPlayer) {
        testSoundPlayer = new SynthTestPlayer(
            (voiceId, note) => {
                sceneView?.setKeyboardNoteFromController(voiceId, note);
            },
            {
                onStateChange: () => updateTestSoundUI(),
            },
        );
    }
    return testSoundPlayer;
}

function toggleTestSound(): void {
    resumeAudio();
    ensureTestSoundPlayer().toggle();
}

function updateTestSoundUI(): void {
    const playing = testSoundPlayer?.isPlaying ?? false;
    if (testSoundButton) {
        testSoundButton.setAttribute("aria-pressed", String(playing));
        const label = playing ? "Stop test sound loop" : "Play test sound loop";
        testSoundButton.setAttribute("aria-label", label);
        testSoundButton.title = label;
    }
    updateTestSoundButtonTexture();
}

function updateTestSoundButtonTexture(): void {
    const texture = testSoundButtonTexture;
    if (!texture) return;
    const playing = testSoundPlayer?.isPlaying ?? false;
    const context = texture.getContext() as CanvasRenderingContext2D;
    const width = 512;
    const height = 320;
    context.clearRect(0, 0, width, height);

    context.fillStyle = playing ? "#2d1814" : "#25221e";
    context.fillRect(0, 0, width, height);

    context.strokeStyle = playing ? "#ff4d2e" : "#b8ab96";
    context.lineWidth = 14;
    context.strokeRect(14, 14, width - 28, height - 28);

    context.beginPath();
    context.arc(54, 54, 14, 0, Math.PI * 2);
    context.fillStyle = playing ? "#ff3b22" : "#6f685e";
    context.fill();

    context.fillStyle = playing ? "#ffd8cc" : "#f1ebe0";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.font = "bold 52px Arial";
    context.fillText(playing ? "■  STOP SOUND" : "▶  TEST SOUND", width / 2, height * 0.48);

    context.fillStyle = playing ? "#ff8a70" : "#b8ab96";
    context.font = "bold 28px Arial";
    context.fillText(playing ? "PLAYING KEYBOARD LOOP" : "CLICK TO PLAY LOOP", width / 2, height * 0.74);

    texture.update();
}

function getTestSoundButtonDistance(point: Vector3): number | null {
    const root = testSoundButtonRoot;
    if (!root || !root.isEnabled()) return null;
    let minDist = Infinity;
    for (const mesh of root.getChildMeshes(false)) {
        if (!mesh.isEnabled()) continue;
        mesh.computeWorldMatrix(true);
        const box = mesh.getBoundingInfo().boundingBox;
        const clampedX = Math.max(box.minimumWorld.x, Math.min(box.maximumWorld.x, point.x));
        const clampedY = Math.max(box.minimumWorld.y, Math.min(box.maximumWorld.y, point.y));
        const clampedZ = Math.max(box.minimumWorld.z, Math.min(box.maximumWorld.z, point.z));
        const dist = Math.hypot(point.x - clampedX, point.y - clampedY, point.z - clampedZ);
        if (dist < minDist) minDist = dist;
    }
    return Number.isFinite(minDist) ? minDist : null;
}

function getTestSoundButtonCursorGeometry(): {
    position: Vector3;
    normal: Vector3;
    up: Vector3;
    width: number;
    height: number;
} | null {
    const root = testSoundButtonRoot;
    if (!root) return null;
    const world = root.computeWorldMatrix(true);
    const normal = Vector3.TransformNormal(new Vector3(0, 0, 1), world).normalize();
    const up = Vector3.TransformNormal(new Vector3(0, 1, 0), world).normalize();
    const localFaceCenter = new Vector3(0, 0, TEST_SOUND_BUTTON_DEPTH / 2 + 0.005);
    const position = Vector3.TransformCoordinates(localFaceCenter, world);
    return {
        position,
        normal,
        up,
        width: (TEST_SOUND_BUTTON_WIDTH + 0.015) * placementScale,
        height: (TEST_SOUND_BUTTON_HEIGHT + 0.015) * placementScale,
    };
}

function createTestSoundButton(): void {
    const viewer = sceneView;
    if (!viewer || testSoundButtonRoot) return;

    const root = new TransformNode("synth-test-sound-button-root", viewer.scene);
    root.parent = viewer.container;
    root.position.copyFrom(TEST_SOUND_BUTTON_OFFSET);
    testSoundButtonRoot = root;

    const housing = MeshBuilder.CreateBox("synth-test-sound-button-housing", {
        width: TEST_SOUND_BUTTON_WIDTH,
        height: TEST_SOUND_BUTTON_HEIGHT,
        depth: TEST_SOUND_BUTTON_DEPTH,
    }, viewer.scene);
    housing.parent = root;
    housing.metadata = { synthTestSoundButton: true };
    const housingMaterial = new StandardMaterial("synth-test-sound-button-housing-material", viewer.scene);
    housingMaterial.diffuseColor = new Color3(0.08, 0.075, 0.07);
    housingMaterial.emissiveColor = new Color3(0.03, 0.028, 0.025);
    housingMaterial.specularColor = new Color3(0.15, 0.14, 0.12);
    housing.material = housingMaterial;

    const face = MeshBuilder.CreatePlane("synth-test-sound-button-face", {
        width: TEST_SOUND_BUTTON_WIDTH - 0.014,
        height: TEST_SOUND_BUTTON_HEIGHT - 0.014,
    }, viewer.scene);
    face.parent = root;
    face.position.set(0, 0, TEST_SOUND_BUTTON_DEPTH / 2 + 0.001);
    face.rotation.y = Math.PI;
    face.metadata = { synthTestSoundButton: true };

    const texture = new DynamicTexture(
        "synth-test-sound-button-texture",
        { width: 512, height: 320 },
        viewer.scene,
        true,
    );
    testSoundButtonTexture = texture;
    updateTestSoundButtonTexture();

    const faceMaterial = new StandardMaterial("synth-test-sound-button-face-material", viewer.scene);
    faceMaterial.disableLighting = true;
    faceMaterial.emissiveColor = Color3.White();
    faceMaterial.diffuseTexture = texture;
    faceMaterial.backFaceCulling = false;
    face.material = faceMaterial;

    const observer = viewer.scene.onPointerObservable.add(pointerInfo => {
        if (pointerInfo.type !== PointerEventTypes.POINTERDOWN) return;
        if (pointerInfo.pickInfo?.pickedMesh?.metadata?.synthTestSoundButton !== true) return;
        const isXRPointer = Boolean(
            pointerInfo.event
            && "pointerType" in pointerInfo.event
            && pointerInfo.event.pointerType === "xr",
        );
        if (isXRPointer && xrExperience?.baseExperience.state === WebXRState.IN_XR) return;
        toggleTestSound();
        pointerInfo.event?.preventDefault();
    });
    removeTestSoundButtonObserver = () => viewer.scene.onPointerObservable.remove(observer);
}

function hideTestSoundButton(): void {
    testSoundPlayer?.stop();
    removeTestSoundButtonObserver?.();
    removeTestSoundButtonObserver = undefined;
    if (testSoundButtonRoot) {
        for (const mesh of testSoundButtonRoot.getChildMeshes()) mesh.material?.dispose(false, true);
        testSoundButtonRoot.dispose();
        testSoundButtonRoot = undefined;
    }
    testSoundButtonTexture = undefined;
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
    const isTestSoundButton = mesh?.metadata?.synthTestSoundButton === true;
    const nodeId = typeof mesh?.metadata?.sceneInteractiveNodeId === "string"
        ? mesh.metadata.sceneInteractiveNodeId
        : null;
    const node = nodeId
        ? sceneDocument.nodes.find(candidate => candidate.id === nodeId)
        : undefined;
    const behavior = node?.kind === "interactive" ? node.interaction.behavior : undefined;
    const target = isTestSoundButton || typeof keyboardNote === "number" || node?.kind === "interactive";
    aim.classList.toggle("is-target", target);
    aimLabel.textContent = isTestSoundButton
        ? (testSoundPlayer?.isPlaying ? "Test Sound · click to stop" : "Test Sound · click to play")
        : typeof keyboardNote === "number"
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
        createTestSoundButton();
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
            pointerSelectionOptions: {
                enablePointerSelectionOnAllControllers: true,
            },
        });
        xrExperience = experience;
        handGripInteraction = new XRHandGripInteraction(experience);
        handKnobInteraction = new XRHandKnobInteraction(experience, viewer, resumeAudio);
        handSliderInteraction = new XRHandSliderInteraction(experience, viewer, resumeAudio);
        handKeyboardInteraction = new XRHandKeyboardInteraction(experience, viewer, resumeAudio);
        handSwitchInteraction = new XRHandSwitchInteraction(
            experience,
            viewer,
            toggleControlIds,
            [{
                key: "synth-test-sound",
                shape: "switch",
                getDistanceToPoint: getTestSoundButtonDistance,
                getCursorGeometry: getTestSoundButtonCursorGeometry,
                matchesRayPick: metadata => metadata?.synthTestSoundButton === true,
                activate: toggleTestSound,
            }],
            resumeAudio,
        );
        experience.baseExperience.onStateChangedObservable.add(state => {
            updateVRButton(state);
            if (state === WebXRState.IN_XR) {
                resumeAudio();
                const centerForXR = (): void => {
                    centerSynthInFrontOfCamera(experience.baseExperience.camera);
                };
                centerForXR();
                if (xrInitialPoseObserver) {
                    experience.baseExperience.onInitialXRPoseSetObservable.remove(xrInitialPoseObserver);
                    xrInitialPoseObserver = undefined;
                }
                xrInitialPoseObserver = experience.baseExperience.onInitialXRPoseSetObservable.addOnce(() => {
                    xrInitialPoseObserver = undefined;
                    centerForXR();
                });
                // Temporarily disabled; uncomment to restore the in-VR placement panel.
                // createPlacementPanel();
                createTestSoundButton();
                enableXRGrab();
                hint.textContent = "Point at a knob until the ring snaps on, hold trigger to lock it, then use the thumbstick to turn it · hold trigger on keys to play · trigger to toggle switches · grip frame to move/turn · two grips also resize";
            } else {
                if (xrInitialPoseObserver) {
                    experience.baseExperience.onInitialXRPoseSetObservable.remove(xrInitialPoseObserver);
                    xrInitialPoseObserver = undefined;
                }
                disableXRGrab();
                hidePlacementPanel();
                testSoundButtonRoot?.setEnabled(false);
                placementPosition = Vector3.Zero();
                placementScale = 1;
                placementRotation = Quaternion.Identity();
                applyPlacementTransform();
                viewer.fitScene();
                testSoundButtonRoot?.setEnabled(true);
                viewer.camera.alpha = Math.PI / 2;
                viewer.camera.beta = Math.PI / 2.35;
                viewer.camera.radius = INITIAL_DESKTOP_CAMERA_RADIUS;
                capturePlacementAnchor(viewer.camera);
                hint.textContent = "Drag to orbit · Scroll to zoom";
            }
        });
        xrSupported = await experience.baseExperience.sessionManager.isSessionSupportedAsync("immersive-vr");
        if (!xrSupported) {
            handGripInteraction?.dispose();
            handGripInteraction = undefined;
            handSwitchInteraction?.dispose();
            handSwitchInteraction = undefined;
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
        if (xrExperience && xrInitialPoseObserver) {
            xrExperience.baseExperience.onInitialXRPoseSetObservable.remove(xrInitialPoseObserver);
            xrInitialPoseObserver = undefined;
        }
        handGripInteraction?.dispose();
        handGripInteraction = undefined;
        handSwitchInteraction?.dispose();
        handSwitchInteraction = undefined;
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
testSoundButton?.addEventListener("click", toggleTestSound);
placementControls?.addEventListener("click", onPlacementControlsClick);
placementToggle?.addEventListener("click", onPlacementToggleClick);
updatePlacementToggle();

function bridgeGuiParameterChanges(
    gui: HTMLElement,
    wam: WebAudioModule,
    parametersInfo: WamParameterInfoMap,
): () => void {
    interface GuiPatchConnection {
        sendMessageToServer: (...args: unknown[]) => unknown;
    }
    interface GuiParameterUpdate {
        type: "send_value";
        id: string;
        value: number;
        normalized?: boolean;
    }
    const isGuiPatchConnection = (value: unknown): value is GuiPatchConnection =>
        typeof value === "object" && value !== null
        && "sendMessageToServer" in value
        && typeof (value as GuiPatchConnection).sendMessageToServer === "function";
    const isGuiParameterUpdate = (value: unknown): value is GuiParameterUpdate =>
        typeof value === "object" && value !== null
        && "type" in value && (value as GuiParameterUpdate).type === "send_value"
        && "id" in value && typeof (value as GuiParameterUpdate).id === "string"
        && "value" in value && typeof (value as GuiParameterUpdate).value === "number"
        && Number.isFinite((value as GuiParameterUpdate).value);

    const connections = new Map<GuiPatchConnection, {
        original: GuiPatchConnection["sendMessageToServer"];
        wrapped: GuiPatchConnection["sendMessageToServer"];
    }>();
    const visit = (element: Element): void => {
        const candidate = (element as Element & { patchConnection?: unknown }).patchConnection;
        if (isGuiPatchConnection(candidate) && !connections.has(candidate)) {
            const original = candidate.sendMessageToServer;
            const wrapped = (...args: unknown[]): unknown => {
                const result = original.apply(candidate, args);
                const message = args[0];
                if (isGuiParameterUpdate(message)) {
                    const info = parametersInfo[message.id];
                    if (info) {
                        const value = message.normalized ? info.denormalize(message.value) : message.value;
                        if (value >= info.minValue && value <= info.maxValue) {
                            void wam.audioNode.setParameterValues({
                                [message.id]: { id: message.id, value, normalized: false },
                            }).catch(error => {
                                console.error(`Unable to synchronize WAM GUI parameter "${message.id}"`, error);
                            });
                        }
                    }
                }
                return result;
            };
            candidate.sendMessageToServer = wrapped;
            connections.set(candidate, { original, wrapped });
        }
        for (const child of element.children) visit(child);
        const shadowRoot = (element as HTMLElement).shadowRoot;
        if (shadowRoot) {
            for (const child of shadowRoot.children) visit(child);
        }
    };
    visit(gui);
    return () => {
        for (const [connection, { original, wrapped }] of connections) {
            if (connection.sendMessageToServer !== wrapped) continue;
            connection.sendMessageToServer = original;
        }
    };
}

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
        viewer.camera.alpha = Math.PI / 2;
        viewer.camera.beta = Math.PI / 2.35;
        viewer.camera.radius = INITIAL_DESKTOP_CAMERA_RADIUS;
        placementCenter = viewer.camera.target.clone();
        capturePlacementAnchor(viewer.camera);
        applyPlacementTransform();
        createTestSoundButton();
        updateTestSoundUI();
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
        sceneAdapter = adapter;
        const parameterInfo = await instance.audioNode.getParameterInfo();
        try {
            const gui = await instance.createGui() as HTMLElement;
            if (gui) {
                const host = document.createElement("div");
                host.setAttribute("aria-hidden", "true");
                Object.assign(host.style, {
                    position: "fixed",
                    left: "-9999px",
                    top: "-9999px",
                    width: "0",
                    height: "0",
                    overflow: "hidden",
                    opacity: "0",
                    pointerEvents: "none",
                });
                host.appendChild(gui);
                document.body.appendChild(host);
                hiddenWamGuiHost = host;
                hiddenWamGui = gui;
                disposeGuiParameterBridge = bridgeGuiParameterChanges(gui, instance, parameterInfo);
                adapter.connectProgramControlGui(gui);
            }
        } catch (error) {
            console.warn("Unable to initialize Pro54 program bank bridge", error);
        }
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
