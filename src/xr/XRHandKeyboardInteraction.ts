import { Vector3 } from "@babylonjs/core";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { WebXRDefaultExperience } from "@babylonjs/core/XR/webXRDefaultExperience";
import { WebXRFeatureName } from "@babylonjs/core/XR/webXRFeaturesManager";
import { WebXRHandJoint } from "@babylonjs/core/XR/features/WebXRHandTracking";
import type { WebXRHand, WebXRHandTracking } from "@babylonjs/core/XR/features/WebXRHandTracking";
import type { WamGui3DPane } from "../editor/WamGui3DPane.ts";

const FINGERTIP_JOINTS: readonly WebXRHandJoint[] = [
    WebXRHandJoint.THUMB_TIP,
    WebXRHandJoint.INDEX_FINGER_TIP,
    WebXRHandJoint.MIDDLE_FINGER_TIP,
    WebXRHandJoint.RING_FINGER_TIP,
    WebXRHandJoint.PINKY_FINGER_TIP,
];

export interface HandPinchPose {
    position: Vector3;
    yaw: number;
}

const PINCH_START_DISTANCE = 0.015;
const PINCH_RELEASE_DISTANCE = 0.020;
const PINCH_OPENING_DELTA = 0.0008;
const PINCH_CONFIRM_FRAMES = 3;
const PINCH_SMOOTH_ALPHA = 0.45;
const TIP_SMOOTH_ALPHA = 0.55;
const KEY_PRESS_CONFIRM_FRAMES = 2;

/**
 * Direct finger-touch keyboard playing + pinch tracking for WebXR tracked hands:
 *  - Hovering a fingertip just above a key highlights it with the blue key cursor.
 *  - Pressing a fingertip down onto a key depresses it, turns the cursor orange, and plays the note.
 *  - Supports all 10 fingertips simultaneously for polyphonic chords.
 *  - Exposes thumb+index pinch poses with tight thresholds, position smoothing, and a hold-steady
 *    loosening deadband so starting to release never drifts the synth.
 */
export class XRHandKeyboardInteraction {
    private readonly handTracking: WebXRHandTracking | null;
    private readonly hands = new Map<string, WebXRHand>();
    private readonly pressedNotes = new Map<string, number>();
    private readonly pendingKeyPresses = new Map<string, { note: number; frames: number }>();
    private readonly smoothedTipPositions = new Map<string, Vector3>();
    private readonly activeSources = new Set<string>();
    private readonly pinchingHands = new Set<string>();
    private readonly pinchConfirmCounts = new Map<string, number>();
    private readonly prevPinchDistances = new Map<string, number>();
    private readonly smoothedPinchPoses = new Map<string, HandPinchPose>();
    private addedObserver: Observer<WebXRHand> | null = null;
    private removedObserver: Observer<WebXRHand> | null = null;

    constructor(
        private readonly experience: WebXRDefaultExperience,
        private readonly viewer: WamGui3DPane,
        private readonly onKeyPress?: () => void,
    ) {
        let feature: WebXRHandTracking | null = null;
        try {
            // Re-enable with visible local joint meshes (no external .glb / NME shader fetch needed).
            feature = experience.baseExperience.featuresManager.enableFeature(
                WebXRFeatureName.HAND_TRACKING,
                "latest",
                {
                    xrInput: experience.input,
                    jointMeshes: { invisible: false },
                    handMeshes: { disableDefaultMeshes: true },
                },
            ) as WebXRHandTracking;
        } catch (error) {
            console.warn("WebXR hand tracking is unavailable", error);
            feature = experience.baseExperience.featuresManager.getEnabledFeature(
                WebXRFeatureName.HAND_TRACKING,
            ) as WebXRHandTracking | null;
        }
        this.handTracking = feature;
        if (feature) {
            for (const controller of experience.input.controllers) {
                const hand = feature.getHandByControllerId(controller.uniqueId);
                if (hand) this.hands.set(controller.uniqueId, hand);
            }
            this.addedObserver = feature.onHandAddedObservable.add(hand => {
                this.hands.set(hand.xrController.uniqueId, hand);
            });
            this.removedObserver = feature.onHandRemovedObservable.add(hand => {
                const controllerId = hand.xrController.uniqueId;
                this.hands.delete(controllerId);
                this.clearPinchState(controllerId);
                this.releaseHand(controllerId);
            });
        }
    }

    /** True when the given XR controller ID is a tracked hand (not a physical wand controller). */
    isHandController(controllerId: string): boolean {
        return this.hands.has(controllerId);
    }

    /** True if any fingertip on this hand is currently pressing a keyboard key. */
    isHandPressingKey(controllerId: string): boolean {
        const prefix = `hand:${controllerId}:`;
        for (const sourceId of this.pressedNotes.keys()) {
            if (sourceId.startsWith(prefix)) return true;
        }
        return false;
    }

    /**
     * Returns the pinch midpoint and hand yaw when thumb tip + index tip are firmly pinched together.
     * Requires 2 consecutive frames to engage (prevents false starts) and releases immediately as soon
     * as the fingers exceed the tight release threshold or start opening, preventing release drift.
     */
    getHandPinchPose(controllerId: string): HandPinchPose | null {
        const hand = this.hands.get(controllerId);
        if (!hand) {
            this.clearPinchState(controllerId);
            return null;
        }
        const thumbMesh = hand.getJointMesh(WebXRHandJoint.THUMB_TIP);
        const indexMesh = hand.getJointMesh(WebXRHandJoint.INDEX_FINGER_TIP);
        if (!thumbMesh || !indexMesh || !thumbMesh.isEnabled() || !indexMesh.isEnabled()) {
            this.clearPinchState(controllerId);
            return null;
        }
        const thumbPos = thumbMesh.getAbsolutePosition();
        const indexPos = indexMesh.getAbsolutePosition();
        if (thumbPos.lengthSquared() < 1e-6 || indexPos.lengthSquared() < 1e-6) {
            this.clearPinchState(controllerId);
            return null;
        }
        const distance = Vector3.Distance(thumbPos, indexPos);
        const prevDistance = this.prevPinchDistances.get(controllerId) ?? distance;
        this.prevPinchDistances.set(controllerId, distance);

        const wasPinching = this.pinchingHands.has(controllerId);
        if (wasPinching) {
            const isOpening = distance > PINCH_START_DISTANCE && distance - prevDistance > PINCH_OPENING_DELTA;
            if (distance > PINCH_RELEASE_DISTANCE || isOpening) {
                this.pinchingHands.delete(controllerId);
                this.pinchConfirmCounts.delete(controllerId);
                this.smoothedPinchPoses.delete(controllerId);
                return null;
            }
        } else {
            if (distance <= PINCH_START_DISTANCE) {
                const count = (this.pinchConfirmCounts.get(controllerId) ?? 0) + 1;
                this.pinchConfirmCounts.set(controllerId, count);
                if (count < PINCH_CONFIRM_FRAMES) return null;
                this.pinchingHands.add(controllerId);
            } else {
                this.pinchConfirmCounts.delete(controllerId);
                return null;
            }
        }

        const prevPose = this.smoothedPinchPoses.get(controllerId);
        // While fingers are loosening (between start and release distance), freeze the pose so the synth doesn't drift.
        if (wasPinching && prevPose && distance > PINCH_START_DISTANCE) {
            return { position: prevPose.position.clone(), yaw: prevPose.yaw };
        }

        const rawPosition = thumbPos.add(indexPos).scale(0.5);
        const wristMesh = hand.getJointMesh(WebXRHandJoint.WRIST);
        const knuckleMesh = hand.getJointMesh(WebXRHandJoint.MIDDLE_FINGER_METACARPAL);
        let rawYaw = prevPose?.yaw ?? 0;
        if (wristMesh && knuckleMesh && wristMesh.isEnabled() && knuckleMesh.isEnabled()) {
            const dir = knuckleMesh.getAbsolutePosition().subtract(wristMesh.getAbsolutePosition());
            if (dir.x * dir.x + dir.z * dir.z > 1e-6) {
                rawYaw = Math.atan2(dir.x, dir.z);
            }
        }

        let pose: HandPinchPose;
        if (prevPose) {
            const position = Vector3.Lerp(prevPose.position, rawPosition, PINCH_SMOOTH_ALPHA);
            const yawDiff = Math.atan2(Math.sin(rawYaw - prevPose.yaw), Math.cos(rawYaw - prevPose.yaw));
            pose = { position, yaw: prevPose.yaw + yawDiff * PINCH_SMOOTH_ALPHA };
        } else {
            pose = { position: rawPosition, yaw: rawYaw };
        }
        this.smoothedPinchPoses.set(controllerId, pose);
        return { position: pose.position.clone(), yaw: pose.yaw };
    }

    /** Call once per frame while in XR to update finger hover/press states on the keyboard. */
    update(grabbingControllerIds?: ReadonlySet<string>): void {
        if (!this.handTracking || this.hands.size === 0) {
            if (this.activeSources.size > 0) this.reset();
            return;
        }
        const eye = this.experience.baseExperience.camera.position;
        const seenSources = new Set<string>();

        for (const [controllerId, hand] of this.hands) {
            if (grabbingControllerIds?.has(controllerId)) {
                this.releaseHand(controllerId);
                continue;
            }
            for (const joint of FINGERTIP_JOINTS) {
                const sourceId = `hand:${controllerId}:${joint}`;
                const jointMesh = hand.getJointMesh(joint);
                if (!jointMesh || !jointMesh.isEnabled()) continue;
                const rawTip = jointMesh.getAbsolutePosition();
                if (rawTip.lengthSquared() < 1e-6) continue;
                const prevTip = this.smoothedTipPositions.get(sourceId);
                const tipPosition = prevTip
                    ? Vector3.Lerp(prevTip, rawTip, TIP_SMOOTH_ALPHA)
                    : rawTip.clone();
                this.smoothedTipPositions.set(sourceId, tipPosition);

                seenSources.add(sourceId);
                this.activeSources.add(sourceId);
                const prevNote = this.pressedNotes.get(sourceId) ?? null;
                const hit = this.viewer.findKeyboardKeyAtPoint(tipPosition, prevNote);
                if (hit) {
                    let isPressed = false;
                    if (hit.pressed) {
                        if (prevNote === hit.note) {
                            isPressed = true;
                            this.pendingKeyPresses.delete(sourceId);
                        } else {
                            const pending = this.pendingKeyPresses.get(sourceId);
                            const frames = pending?.note === hit.note ? pending.frames + 1 : 1;
                            if (frames >= KEY_PRESS_CONFIRM_FRAMES) {
                                isPressed = true;
                                this.pendingKeyPresses.delete(sourceId);
                                this.onKeyPress?.();
                                this.pressedNotes.set(sourceId, hit.note);
                                this.viewer.setKeyboardNoteFromController(sourceId, hit.note);
                            } else {
                                this.pendingKeyPresses.set(sourceId, { note: hit.note, frames });
                                if (prevNote !== null) {
                                    this.pressedNotes.delete(sourceId);
                                    this.viewer.setKeyboardNoteFromController(sourceId, null);
                                }
                            }
                        }
                    } else {
                        this.pendingKeyPresses.delete(sourceId);
                        this.pressedNotes.delete(sourceId);
                        this.viewer.setKeyboardNoteFromController(sourceId, null);
                    }
                    const geometry = this.viewer.getKeyCursorGeometry(hit.mesh, eye);
                    if (geometry) {
                        this.viewer.setControllerKnobCursor(sourceId, {
                            position: geometry.position,
                            normal: geometry.normal,
                            up: geometry.up,
                            width: geometry.width,
                            height: geometry.height,
                            radius: Math.max(geometry.width, geometry.height) / 2,
                            shape: "key",
                            snapped: true,
                            locked: isPressed,
                        });
                    } else {
                        this.viewer.setControllerKnobCursor(sourceId, null);
                    }
                } else {
                    this.pendingKeyPresses.delete(sourceId);
                    this.pressedNotes.delete(sourceId);
                    this.viewer.setKeyboardNoteFromController(sourceId, null);
                    this.viewer.setControllerKnobCursor(sourceId, null);
                }
            }
        }

        for (const sourceId of [...this.activeSources]) {
            if (seenSources.has(sourceId)) continue;
            this.releaseSource(sourceId);
        }
    }

    reset(): void {
        for (const sourceId of [...this.activeSources]) {
            this.releaseSource(sourceId);
        }
        this.pressedNotes.clear();
        this.pendingKeyPresses.clear();
        this.smoothedTipPositions.clear();
        this.activeSources.clear();
        this.pinchingHands.clear();
        this.pinchConfirmCounts.clear();
        this.prevPinchDistances.clear();
        this.smoothedPinchPoses.clear();
    }

    private clearPinchState(controllerId: string): void {
        this.pinchingHands.delete(controllerId);
        this.pinchConfirmCounts.delete(controllerId);
        this.prevPinchDistances.delete(controllerId);
        this.smoothedPinchPoses.delete(controllerId);
    }

    dispose(): void {
        this.reset();
        if (this.handTracking) {
            if (this.addedObserver) this.handTracking.onHandAddedObservable.remove(this.addedObserver);
            if (this.removedObserver) this.handTracking.onHandRemovedObservable.remove(this.removedObserver);
        }
        this.addedObserver = null;
        this.removedObserver = null;
        this.hands.clear();
    }

    private releaseHand(controllerId: string): void {
        const prefix = `hand:${controllerId}:`;
        for (const sourceId of [...this.activeSources]) {
            if (sourceId.startsWith(prefix)) this.releaseSource(sourceId);
        }
    }

    private releaseSource(sourceId: string): void {
        this.pressedNotes.delete(sourceId);
        this.pendingKeyPresses.delete(sourceId);
        this.smoothedTipPositions.delete(sourceId);
        this.activeSources.delete(sourceId);
        this.viewer.setKeyboardNoteFromController(sourceId, null);
        this.viewer.setControllerKnobCursor(sourceId, null);
    }
}
