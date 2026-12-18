import { Matrix, Ray, Vector3 } from "@babylonjs/core";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { WebXRDefaultExperience } from "@babylonjs/core/XR/webXRDefaultExperience";
import { WebXRFeatureName } from "@babylonjs/core/XR/webXRFeaturesManager";
import { WebXRHandJoint } from "@babylonjs/core/XR/features/WebXRHandTracking";
import type { WebXRHand, WebXRHandTracking } from "@babylonjs/core/XR/features/WebXRHandTracking";
import type { WamGui3DPane } from "../editor/WamGui3DPane.ts";
import {
    computeHandKeyboardCollisionOffset,
    DirectKeyPressTracker,
    HandFarKeyDetector,
    type KeyboardCollisionVolume,
} from "./handKeyboardGesture.ts";
import { XRMagneticWandVisual } from "./XRMagneticWandVisual.ts";

interface SmoothedRayState {
    origin: Vector3;
    direction: Vector3;
}

const FINGERTIP_JOINTS: readonly WebXRHandJoint[] = [
    WebXRHandJoint.THUMB_TIP,
    WebXRHandJoint.INDEX_FINGER_TIP,
    WebXRHandJoint.MIDDLE_FINGER_TIP,
    WebXRHandJoint.RING_FINGER_TIP,
    WebXRHandJoint.PINKY_FINGER_TIP,
];

const OTHER_FINGER_JOINTS: ReadonlyArray<{ proximal: WebXRHandJoint; tip: WebXRHandJoint }> = [
    { proximal: WebXRHandJoint.MIDDLE_FINGER_PHALANX_PROXIMAL, tip: WebXRHandJoint.MIDDLE_FINGER_TIP },
    { proximal: WebXRHandJoint.RING_FINGER_PHALANX_PROXIMAL, tip: WebXRHandJoint.RING_FINGER_TIP },
    { proximal: WebXRHandJoint.PINKY_FINGER_PHALANX_PROXIMAL, tip: WebXRHandJoint.PINKY_FINGER_TIP },
];

const COLLISION_JOINTS: readonly WebXRHandJoint[] = [
    WebXRHandJoint.WRIST,
    WebXRHandJoint.MIDDLE_FINGER_METACARPAL,
    WebXRHandJoint.THUMB_TIP,
    WebXRHandJoint.INDEX_FINGER_PHALANX_PROXIMAL,
    WebXRHandJoint.INDEX_FINGER_PHALANX_INTERMEDIATE,
    WebXRHandJoint.INDEX_FINGER_TIP,
    WebXRHandJoint.MIDDLE_FINGER_PHALANX_PROXIMAL,
    WebXRHandJoint.MIDDLE_FINGER_TIP,
    WebXRHandJoint.RING_FINGER_TIP,
    WebXRHandJoint.PINKY_FINGER_TIP,
];

const TIP_SMOOTH_ALPHA = 0.55;
const RAY_SMOOTH_ALPHA = 0.16;
const MAGNETIC_SNAP_RADIUS = 0.028;
const MAGNETIC_STICKY_RADIUS = 0.045;

function segmentDot(a: Vector3, b: Vector3, c: Vector3): number | null {
    const seg1 = b.subtract(a);
    const seg2 = c.subtract(b);
    const lenA = seg1.length();
    const lenB = seg2.length();
    if (lenA < 1e-5 || lenB < 1e-5) return null;
    return Vector3.Dot(seg1, seg2) / (lenA * lenB);
}

function indexFingerCurlDot(
    wrist: Vector3,
    metacarpal: Vector3 | null,
    proximal: Vector3,
    intermediate: Vector3 | null,
    tip: Vector3,
): number | null {
    const knuckleDot = segmentDot(metacarpal ?? wrist, proximal, tip);
    if (knuckleDot === null) return null;
    if (!intermediate) return knuckleDot;
    const pipDot = segmentDot(proximal, intermediate, tip);
    if (pipDot === null) return knuckleDot;
    return (knuckleDot + pipDot) * 0.5;
}

/**
 * Dual-mode hand-tracked piano keyboard interaction using the existing default WebXR hands:
 *  1. Direct Multi-Finger Piano Playing: when fingertips reach the keyboard, all 10 fingertips
 *     can hover and press keys independently with black-key priority and vertical hysteresis
 *     for precise polyphonic playing.
 *  2. Far Magnetic Point & Press-Hold: when out of reach, the smoothed hand ray magnetically
 *     snaps to the closest key (showing the subtle magic-wand filament) and pressing/holding
 *     your index finger down plays and sustains the note until lifted.
 */
export class XRHandKeyboardInteraction {
    private readonly handTracking: WebXRHandTracking | null;
    private readonly hands = new Map<string, WebXRHand>();
    private readonly smoothedTipPositions = new Map<string, Vector3>();
    private readonly directTrackers = new Map<string, DirectKeyPressTracker>();
    private readonly directPressedNotes = new Map<string, number>();
    private readonly handApproachSides = new Map<string, "above" | "below">();
    private readonly handMeshRestPositions = new Map<string, { root: TransformNode; rest: Vector3 }>();
    private readonly activeSources = new Set<string>();

    private readonly rawRays = new Map<string, Ray>();
    private readonly smoothedRays = new Map<string, SmoothedRayState>();
    private readonly farDetectors = new Map<string, HandFarKeyDetector>();
    private readonly farPressedNotes = new Map<string, number>();
    private readonly farSnappedNotes = new Map<string, number>();
    private readonly farFrozen = new Set<string>();
    private readonly wandVisuals = new Map<string, XRMagneticWandVisual>();

    private addedObserver: Observer<WebXRHand> | null = null;
    private removedObserver: Observer<WebXRHand> | null = null;

    constructor(
        private readonly experience: WebXRDefaultExperience,
        private readonly viewer: WamGui3DPane,
        private readonly onKeyPress?: () => void,
    ) {
        const feature = experience.baseExperience.featuresManager.getEnabledFeature(
            WebXRFeatureName.HAND_TRACKING,
        ) as WebXRHandTracking | null;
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
                this.clearHand(controllerId);
            });
        }
    }

    /**
     * Returns the distance to the closest keyboard key candidate for `controllerId` (and whether
     * a key is currently pressed/held) so keys, knobs, sliders, and switches arbitrate fairly.
     */
    getCandidateInfo(controllerId: string): { distance: number; locked: boolean } | null {
        if (!this.handTracking) return null;
        const hand = this.hands.get(controllerId) ?? this.handTracking.getHandByControllerId(controllerId);
        if (!hand) return null;
        this.hands.set(controllerId, hand);

        if (this.isHandPressingDirectKey(controllerId) || this.farDetectors.get(controllerId)?.isHoldingNote() || this.farFrozen.has(controllerId)) {
            return { distance: 0, locked: true };
        }

        // Check direct fingertip proximity first (ignore hands approaching from underneath!)
        if (this.handApproachSides.get(controllerId) !== "below") {
            let minDirectDist = Infinity;
            for (const joint of FINGERTIP_JOINTS) {
                const sourceId = `hand-key:${controllerId}:${joint}`;
                const tip = this.readJointPosition(hand, joint);
                if (!tip) continue;
                const prevNote = this.directPressedNotes.get(sourceId) ?? null;
                const hit = this.viewer.findKeyboardKeyAtPoint(tip, prevNote);
                if (hit && hit.distance < minDirectDist) {
                    minDirectDist = hit.distance;
                }
            }
            if (Number.isFinite(minDirectDist)) {
                return { distance: minDirectDist, locked: false };
            }
        }

        // Otherwise check far magnetic ray
        const ray = this.peekPointerRay(controllerId, hand);
        const currentNote = this.farSnappedNotes.get(controllerId) ?? null;
        const farHit = this.viewer.pickMagneticKeyboardKey(ray, currentNote, MAGNETIC_SNAP_RADIUS, MAGNETIC_STICKY_RADIUS);
        return farHit ? { distance: farHit.distance, locked: false } : null;
    }

    update(excludedControllerIds?: ReadonlySet<string>): void {
        if (!this.handTracking) return;
        for (const controller of this.experience.input.controllers) {
            if (!this.hands.has(controller.uniqueId)) {
                const hand = this.handTracking.getHandByControllerId(controller.uniqueId);
                if (hand) this.hands.set(controller.uniqueId, hand);
            }
        }
        if (this.hands.size === 0) {
            if (this.activeSources.size > 0) this.reset();
            return;
        }

        const now = performance.now();
        const eye = this.experience.baseExperience.camera.position;
        const collisionVolume = this.viewer.getKeyboardCollisionVolume();
        const seenSources = new Set<string>();

        for (const [controllerId, hand] of this.hands) {
            // Always enforce physical keyboard barrier collision on the visual hand mesh
            // (even if the hand is underneath the keyboard or excluded from key activation).
            const approachedFromBelow = collisionVolume
                ? this.updateHandApproachAndCollision(controllerId, hand, collisionVolume)
                : false;

            if (excludedControllerIds?.has(controllerId)) {
                this.clearHand(controllerId, false);
                continue;
            }

            // Mode 1: Direct Multi-Finger Piano Playing (strictly top-down — never from underneath)
            let anyDirectHit = false;
            for (const joint of FINGERTIP_JOINTS) {
                const sourceId = `hand-key:${controllerId}:${joint}`;
                const rawTip = this.readJointPosition(hand, joint);
                if (!rawTip) continue;
                const prevTip = this.smoothedTipPositions.get(sourceId);
                const tipPosition = prevTip
                    ? Vector3.Lerp(prevTip, rawTip, TIP_SMOOTH_ALPHA)
                    : rawTip.clone();
                this.smoothedTipPositions.set(sourceId, tipPosition);

                let tracker = this.directTrackers.get(sourceId);
                if (!tracker) {
                    tracker = new DirectKeyPressTracker();
                    this.directTrackers.set(sourceId, tracker);
                }

                const prevNote = this.directPressedNotes.get(sourceId) ?? null;
                const hit = approachedFromBelow
                    ? null
                    : this.viewer.findKeyboardKeyAtPoint(tipPosition, prevNote);

                const directResult = tracker.update(
                    hit ? { note: hit.note, dy: hit.dy, halfY: hit.halfY, pressed: hit.pressed } : null,
                    approachedFromBelow,
                );

                if (directResult.hoveredNote === null || !hit) {
                    this.releaseDirectSource(sourceId);
                    continue;
                }

                anyDirectHit = true;
                seenSources.add(sourceId);
                this.activeSources.add(sourceId);

                const isPressed = directResult.pressedNote !== null;
                if (directResult.pressedNote !== prevNote) {
                    if (directResult.pressedNote !== null) {
                        this.onKeyPress?.();
                        this.directPressedNotes.set(sourceId, directResult.pressedNote);
                    } else {
                        this.directPressedNotes.delete(sourceId);
                    }
                    this.viewer.setKeyboardNoteFromController(sourceId, directResult.pressedNote);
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
            }

            const farSourceId = `hand-key-far:${controllerId}`;
            if (anyDirectHit || approachedFromBelow) {
                this.clearFarState(controllerId);
                continue;
            }

            // Mode 2: Far Magnetic Point + Index-Finger Press-and-Hold
            const wrist = this.readJointPosition(hand, WebXRHandJoint.WRIST);
            const middleProximal = this.readJointPosition(hand, WebXRHandJoint.MIDDLE_FINGER_PHALANX_PROXIMAL);
            const indexMetacarpal = this.readJointPosition(hand, WebXRHandJoint.INDEX_FINGER_METACARPAL);
            const indexProximal = this.readJointPosition(hand, WebXRHandJoint.INDEX_FINGER_PHALANX_PROXIMAL);
            const indexIntermediate = this.readJointPosition(hand, WebXRHandJoint.INDEX_FINGER_PHALANX_INTERMEDIATE);
            const indexTip = this.readJointPosition(hand, WebXRHandJoint.INDEX_FINGER_TIP);
            if (!wrist || !middleProximal || !indexProximal || !indexTip) {
                this.clearFarState(controllerId);
                continue;
            }

            const indexCurl = indexFingerCurlDot(wrist, indexMetacarpal, indexProximal, indexIntermediate, indexTip);
            if (indexCurl === null) {
                this.clearFarState(controllerId);
                continue;
            }

            let otherSum = 0;
            let otherCount = 0;
            for (const joints of OTHER_FINGER_JOINTS) {
                const prox = this.readJointPosition(hand, joints.proximal);
                const tip = this.readJointPosition(hand, joints.tip);
                if (!prox || !tip) continue;
                const c = segmentDot(wrist, prox, tip);
                if (c !== null) {
                    otherSum += c;
                    otherCount += 1;
                }
            }
            const otherAvgCurl = otherCount > 0 ? otherSum / otherCount : 0;

            const thumbTip = this.readJointPosition(hand, WebXRHandJoint.THUMB_TIP);
            const palmLength = Vector3.Distance(wrist, middleProximal);
            const thumbIndexRatio = thumbTip && palmLength > 0.03
                ? Vector3.Distance(thumbTip, indexTip) / palmLength
                : undefined;

            const smoothedRay = this.getSmoothedPointerRay(controllerId, hand, this.farFrozen.has(controllerId));
            const currentNote = this.farSnappedNotes.get(controllerId) ?? null;
            const farHit = this.viewer.pickMagneticKeyboardKey(
                smoothedRay,
                currentNote,
                MAGNETIC_SNAP_RADIUS,
                MAGNETIC_STICKY_RADIUS,
            );

            let detector = this.farDetectors.get(controllerId);
            if (!detector) {
                detector = new HandFarKeyDetector();
                this.farDetectors.set(controllerId, detector);
            }
            const result = detector.update({
                aimedNote: farHit?.note ?? null,
                indexCurlDot: indexCurl,
                otherFingersAvgCurlDot: otherAvgCurl,
                thumbIndexRatio,
                timestampMs: now,
            });

            if (result.pressInProgress) {
                this.farFrozen.add(controllerId);
            } else {
                this.farFrozen.delete(controllerId);
            }

            const prevFarNote = this.farPressedNotes.get(controllerId) ?? null;
            if (result.pressedNote !== prevFarNote) {
                if (result.pressedNote !== null) {
                    this.onKeyPress?.();
                    this.farPressedNotes.set(controllerId, result.pressedNote);
                } else {
                    this.farPressedNotes.delete(controllerId);
                }
                this.viewer.setKeyboardNoteFromController(farSourceId, result.pressedNote);
            }

            if (result.activeNote !== null) {
                this.farSnappedNotes.set(controllerId, result.activeNote);
                const displayHit = farHit?.note === result.activeNote
                    ? farHit
                    : this.viewer.pickMagneticKeyboardKey(smoothedRay, result.activeNote, MAGNETIC_STICKY_RADIUS, MAGNETIC_STICKY_RADIUS);
                if (displayHit) {
                    const g = displayHit.geometry;
                    this.viewer.setControllerKnobCursor(farSourceId, {
                        position: g.position,
                        normal: g.normal,
                        up: g.up,
                        width: g.width,
                        height: g.height,
                        radius: Math.max(g.width, g.height) / 2,
                        shape: "key",
                        snapped: true,
                        locked: result.pressedNote !== null,
                    });
                    this.activeSources.add(farSourceId);
                    seenSources.add(farSourceId);

                    let wand = this.wandVisuals.get(controllerId);
                    if (!wand) {
                        wand = new XRMagneticWandVisual(this.viewer.scene, `key-${controllerId}`);
                        this.wandVisuals.set(controllerId, wand);
                    }
                    wand.update(
                        smoothedRay.origin,
                        smoothedRay.direction,
                        g.position,
                        g.normal,
                        result.pressedNote !== null,
                        now / 1000,
                    );
                }
            } else {
                this.clearFarState(controllerId);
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
        this.activeSources.clear();
        this.directPressedNotes.clear();
        for (const tracker of this.directTrackers.values()) tracker.reset();
        this.directTrackers.clear();
        this.smoothedTipPositions.clear();
        this.farPressedNotes.clear();
        this.farSnappedNotes.clear();
        this.farFrozen.clear();
        this.smoothedRays.clear();
        this.rawRays.clear();
        this.handApproachSides.clear();
        for (const entry of this.handMeshRestPositions.values()) {
            entry.root.position.copyFrom(entry.rest);
        }
        this.handMeshRestPositions.clear();
        for (const detector of this.farDetectors.values()) detector.reset();
        this.farDetectors.clear();
        for (const wand of this.wandVisuals.values()) wand.hide();
    }

    dispose(): void {
        this.reset();
        for (const wand of this.wandVisuals.values()) wand.dispose();
        this.wandVisuals.clear();
        if (this.handTracking) {
            if (this.addedObserver) this.handTracking.onHandAddedObservable.remove(this.addedObserver);
            if (this.removedObserver) this.handTracking.onHandRemovedObservable.remove(this.removedObserver);
        }
        this.addedObserver = null;
        this.removedObserver = null;
        this.hands.clear();
    }

    private isHandPressingDirectKey(controllerId: string): boolean {
        const prefix = `hand-key:${controllerId}:`;
        for (const sourceId of this.directPressedNotes.keys()) {
            if (sourceId.startsWith(prefix)) return true;
        }
        return false;
    }

    private clearHand(controllerId: string, resetCollision = true): void {
        const prefix = `hand-key:${controllerId}:`;
        for (const sourceId of [...this.activeSources]) {
            if (sourceId.startsWith(prefix)) this.releaseSource(sourceId);
        }
        if (resetCollision) {
            this.handApproachSides.delete(controllerId);
            const restEntry = this.handMeshRestPositions.get(controllerId);
            if (restEntry) {
                restEntry.root.position.copyFrom(restEntry.rest);
                this.handMeshRestPositions.delete(controllerId);
            }
        }
        this.clearFarState(controllerId);
    }

    /**
     * Tracks whether the hand is approaching the keyboard from above or underneath, and offsets
     * the visual hand mesh root so the hand physically stops against the keys (never passes through).
     */
    private updateHandApproachAndCollision(
        controllerId: string,
        hand: WebXRHand,
        volume: KeyboardCollisionVolume,
    ): boolean {
        const joints: Vector3[] = [];
        for (const joint of COLLISION_JOINTS) {
            const pos = this.readJointPosition(hand, joint);
            if (pos) joints.push(pos);
        }
        const palm = this.readJointPosition(hand, WebXRHandJoint.MIDDLE_FINGER_METACARPAL)
            ?? this.readJointPosition(hand, WebXRHandJoint.WRIST);
        if (!palm || joints.length === 0) return false;

        const rx = palm.x - volume.center.x;
        const ry = palm.y - volume.center.y;
        const rz = palm.z - volume.center.z;
        const dx = rx * volume.xAxis.x + ry * volume.xAxis.y + rz * volume.xAxis.z;
        const dy = rx * volume.yAxis.x + ry * volume.yAxis.y + rz * volume.yAxis.z;
        const dz = rx * volume.zAxis.x + ry * volume.zAxis.y + rz * volume.zAxis.z;

        const insideFootprint = Math.abs(dx) <= volume.halfX + 0.04 && Math.abs(dz) <= volume.halfZ + 0.04;
        let side = this.handApproachSides.get(controllerId);
        if (!insideFootprint) {
            side = dy < 0 ? "below" : "above";
            this.handApproachSides.set(controllerId, side);
        } else if (!side) {
            side = dy < 0 ? "below" : "above";
            this.handApproachSides.set(controllerId, side);
        } else if (dy > volume.topY + 0.03) {
            side = "above";
            this.handApproachSides.set(controllerId, side);
        } else if (dy < volume.bottomY - 0.03) {
            side = "below";
            this.handApproachSides.set(controllerId, side);
        }

        const approachedFromBelow = side === "below";
        const push = computeHandKeyboardCollisionOffset(joints, volume, approachedFromBelow);
        this.applyHandVisualCollisionOffset(controllerId, hand, push.x, push.y, push.z);
        return approachedFromBelow;
    }

    private applyHandVisualCollisionOffset(
        controllerId: string,
        hand: WebXRHand,
        worldX: number,
        worldY: number,
        worldZ: number,
    ): void {
        const handMesh = hand.handMesh;
        if (!handMesh) return;
        let root: TransformNode = handMesh;
        // Walk up to the hand mesh's root just below xrCamera.parent
        const cameraParent = this.experience.baseExperience.camera.parent;
        while (root.parent && root.parent !== cameraParent) {
            root = root.parent as TransformNode;
        }

        let entry = this.handMeshRestPositions.get(controllerId);
        if (!entry || entry.root !== root) {
            entry = { root, rest: root.position.clone() };
            this.handMeshRestPositions.set(controllerId, entry);
        }

        if (worldX === 0 && worldY === 0 && worldZ === 0) {
            root.position.copyFrom(entry.rest);
            return;
        }

        const worldPush = new Vector3(worldX, worldY, worldZ);
        let localPush = worldPush;
        if (root.parent) {
            const invParent = Matrix.Invert(root.parent.computeWorldMatrix(true));
            localPush = Vector3.TransformNormal(worldPush, invParent);
        }
        root.position.copyFrom(entry.rest).addInPlace(localPush);
    }

    private clearFarState(controllerId: string): void {
        const farSourceId = `hand-key-far:${controllerId}`;
        this.farPressedNotes.delete(controllerId);
        this.farSnappedNotes.delete(controllerId);
        this.farFrozen.delete(controllerId);
        this.smoothedRays.delete(controllerId);
        this.farDetectors.get(controllerId)?.reset();
        this.wandVisuals.get(controllerId)?.hide();
        this.viewer.setKeyboardNoteFromController(farSourceId, null);
        this.viewer.setControllerKnobCursor(farSourceId, null);
        this.activeSources.delete(farSourceId);
    }

    private releaseDirectSource(sourceId: string): void {
        if (!this.activeSources.has(sourceId) && !this.directPressedNotes.has(sourceId)) return;
        this.directPressedNotes.delete(sourceId);
        this.directTrackers.get(sourceId)?.reset();
        this.activeSources.delete(sourceId);
        this.viewer.setKeyboardNoteFromController(sourceId, null);
        this.viewer.setControllerKnobCursor(sourceId, null);
    }

    private releaseSource(sourceId: string): void {
        this.directPressedNotes.delete(sourceId);
        this.directTrackers.get(sourceId)?.reset();
        this.smoothedTipPositions.delete(sourceId);
        this.activeSources.delete(sourceId);
        this.viewer.setKeyboardNoteFromController(sourceId, null);
        this.viewer.setControllerKnobCursor(sourceId, null);
    }

    private peekPointerRay(controllerId: string, hand: WebXRHand): Ray {
        const existing = this.smoothedRays.get(controllerId);
        if (existing) {
            return new Ray(existing.origin.clone(), existing.direction.clone());
        }
        const ray = new Ray(Vector3.Zero(), new Vector3(0, 0, 1));
        hand.xrController.getWorldPointerRayToRef(ray);
        return ray;
    }

    private getSmoothedPointerRay(controllerId: string, hand: WebXRHand, freeze: boolean): Ray {
        let raw = this.rawRays.get(controllerId);
        if (!raw) {
            raw = new Ray(Vector3.Zero(), new Vector3(0, 0, 1));
            this.rawRays.set(controllerId, raw);
        }
        hand.xrController.getWorldPointerRayToRef(raw);
        const existing = this.smoothedRays.get(controllerId);
        if (!existing) {
            const state: SmoothedRayState = {
                origin: raw.origin.clone(),
                direction: raw.direction.clone().normalize(),
            };
            this.smoothedRays.set(controllerId, state);
            return new Ray(state.origin.clone(), state.direction.clone());
        }
        if (!freeze) {
            Vector3.LerpToRef(existing.origin, raw.origin, RAY_SMOOTH_ALPHA, existing.origin);
            Vector3.LerpToRef(existing.direction, raw.direction, RAY_SMOOTH_ALPHA, existing.direction);
            existing.direction.normalize();
        }
        return new Ray(existing.origin.clone(), existing.direction.clone());
    }

    private readJointPosition(hand: WebXRHand, joint: WebXRHandJoint): Vector3 | null {
        const mesh = hand.getJointMesh(joint);
        if (!mesh || !mesh.isEnabled()) return null;
        mesh.computeWorldMatrix(true);
        const position = mesh.getAbsolutePosition();
        if (position.lengthSquared() < 1e-6) return null;
        return position.clone();
    }
}
