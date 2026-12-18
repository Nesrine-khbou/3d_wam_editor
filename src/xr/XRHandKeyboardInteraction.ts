import { Matrix, Ray, Vector3 } from "@babylonjs/core";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { WebXRDefaultExperience } from "@babylonjs/core/XR/webXRDefaultExperience";
import { WebXRFeatureName } from "@babylonjs/core/XR/webXRFeaturesManager";
import { WebXRHandJoint } from "@babylonjs/core/XR/features/WebXRHandTracking";
import type { WebXRHand, WebXRHandTracking } from "@babylonjs/core/XR/features/WebXRHandTracking";
import type { WamGui3DPane } from "../editor/WamGui3DPane.ts";
import {
    AirPianoFingerTracker,
    computeHandKeyboardCollisionOffset,
    DirectTopDownKeyTracker,
    type KeyboardCollisionVolume,
} from "./handKeyboardGesture.ts";
import { XRMagneticWandVisual } from "./XRMagneticWandVisual.ts";

interface SmoothedRayState {
    origin: Vector3;
    direction: Vector3;
}

interface FingerBoneChain {
    name: string;
    proximal: WebXRHandJoint;
    tip: WebXRHandJoint;
}

const FINGER_CHAINS: readonly FingerBoneChain[] = [
    { name: "thumb", proximal: WebXRHandJoint.THUMB_PHALANX_PROXIMAL, tip: WebXRHandJoint.THUMB_TIP },
    { name: "index", proximal: WebXRHandJoint.INDEX_FINGER_PHALANX_PROXIMAL, tip: WebXRHandJoint.INDEX_FINGER_TIP },
    { name: "middle", proximal: WebXRHandJoint.MIDDLE_FINGER_PHALANX_PROXIMAL, tip: WebXRHandJoint.MIDDLE_FINGER_TIP },
    { name: "ring", proximal: WebXRHandJoint.RING_FINGER_PHALANX_PROXIMAL, tip: WebXRHandJoint.RING_FINGER_TIP },
    { name: "pinky", proximal: WebXRHandJoint.PINKY_FINGER_PHALANX_PROXIMAL, tip: WebXRHandJoint.PINKY_FINGER_TIP },
];

const FINGERTIP_JOINTS: readonly WebXRHandJoint[] = FINGER_CHAINS.map(f => f.tip);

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

const TIP_SMOOTH_ALPHA = 0.60;
const RAY_SMOOTH_ALPHA = 0.16;
const MAGNETIC_SNAP_RADIUS = 0.032;
const MAGNETIC_STICKY_RADIUS = 0.050;
const FAR_FINGER_SPAN_SCALE = 1.25;
const PINCH_EXCLUSION_RATIO = 0.26;

function fingerCurlDot(wrist: Vector3, proximal: Vector3, tip: Vector3): number | null {
    const base = proximal.subtract(wrist);
    const seg = tip.subtract(proximal);
    const lenA = base.length();
    const lenB = seg.length();
    if (lenA < 1e-5 || lenB < 1e-5) return null;
    return Vector3.Dot(base, seg) / (lenA * lenB);
}

/**
 * Dual-mode hand-tracked piano keyboard interaction using the existing default WebXR hands:
 *  1. Proximity (Direct 10-Finger Piano):
 *     - Every fingertip tracks continuous top-face crossing (`DirectTopDownKeyTracker`), so
 *       keys activate ONLY when pressed downward from above (front, center, and back) and
 *       NEVER from underneath.
 *     - Physical hand-collision barrier stops hands from passing through keys from above or below.
 *     - Exact closest-key selection with black-key priority and zero dead gaps between keys.
 *  2. Distance (10-Finger Magnetic Air-Piano):
 *     - Smooth magnetic ray snaps to the keyboard anchor key (with subtle magic-wand filament)
 *       and projects all 5 fingertips per hand laterally onto their closest aligned keys.
 *     - Dipping any finger(s) downward relative to their knuckles plays & sustains single notes
 *       or full polyphonic chords effortlessly while whole-hand aiming movement causes zero false notes.
 */
export class XRHandKeyboardInteraction {
    private readonly handTracking: WebXRHandTracking | null;
    private readonly hands = new Map<string, WebXRHand>();
    private readonly smoothedTipPositions = new Map<string, Vector3>();
    private readonly directTrackers = new Map<string, DirectTopDownKeyTracker>();
    private readonly directPressedNotes = new Map<string, number>();
    private readonly handApproachSides = new Map<string, "above" | "below">();
    private readonly handMeshRestPositions = new Map<string, { root: TransformNode; rest: Vector3 }>();
    private readonly activeSources = new Set<string>();

    private readonly rawRays = new Map<string, Ray>();
    private readonly smoothedRays = new Map<string, SmoothedRayState>();
    private readonly farTrackers = new Map<string, AirPianoFingerTracker>();
    private readonly farPressedNotes = new Map<string, number>();
    private readonly farSnappedNotes = new Map<string, number>();
    private readonly farAnchorNotes = new Map<string, number>();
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
     * any finger is currently pressing/holding a key) for fair closest-control arbitration.
     */
    getCandidateInfo(controllerId: string): { distance: number; locked: boolean } | null {
        if (!this.handTracking) return null;
        const hand = this.hands.get(controllerId) ?? this.handTracking.getHandByControllerId(controllerId);
        if (!hand) return null;
        this.hands.set(controllerId, hand);

        if (this.isHandPressingDirectKey(controllerId) || this.isHandHoldingFarKey(controllerId) || this.farFrozen.has(controllerId)) {
            return { distance: 0, locked: true };
        }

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

        const ray = this.peekPointerRay(controllerId, hand);
        const anchorNote = this.farAnchorNotes.get(controllerId) ?? null;
        const farHit = this.viewer.pickMagneticKeyboardKey(ray, anchorNote, MAGNETIC_SNAP_RADIUS, MAGNETIC_STICKY_RADIUS);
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
            const approachedFromBelow = collisionVolume
                ? this.updateHandApproachAndCollision(controllerId, hand, collisionVolume)
                : false;

            if (excludedControllerIds?.has(controllerId)) {
                this.clearHand(controllerId, false);
                continue;
            }

            // Mode 1: Direct Multi-Finger Piano Playing (strict top-face crossing across full key)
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
                    tracker = new DirectTopDownKeyTracker();
                    this.directTrackers.set(sourceId, tracker);
                }

                const tipHeightAboveKeyTop = collisionVolume
                    ? Vector3.Dot(tipPosition.subtract(collisionVolume.center), collisionVolume.yAxis) - collisionVolume.topY
                    : 0.02;

                const prevNote = this.directPressedNotes.get(sourceId) ?? null;
                const hit = approachedFromBelow
                    ? null
                    : this.viewer.findKeyboardKeyAtPoint(tipPosition, prevNote);

                const directResult = tracker.update(
                    hit ? { note: hit.note, dy: hit.dy, halfY: hit.halfY } : null,
                    tipHeightAboveKeyTop,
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

            if (anyDirectHit || approachedFromBelow) {
                this.clearFarState(controllerId);
                continue;
            }

            // Mode 2: Distance 10-Finger Air-Piano (vertical fingertip dip relative to knuckles)
            const wrist = this.readJointPosition(hand, WebXRHandJoint.WRIST);
            const middleProximal = this.readJointPosition(hand, WebXRHandJoint.MIDDLE_FINGER_PHALANX_PROXIMAL);
            const indexTip = this.readJointPosition(hand, WebXRHandJoint.INDEX_FINGER_TIP);
            const middleTip = this.readJointPosition(hand, WebXRHandJoint.MIDDLE_FINGER_TIP);
            const thumbTip = this.readJointPosition(hand, WebXRHandJoint.THUMB_TIP);
            if (!wrist || !middleProximal || !indexTip || !middleTip || !collisionVolume) {
                this.clearFarState(controllerId);
                continue;
            }

            const smoothedRay = this.getSmoothedPointerRay(controllerId, hand, this.farFrozen.has(controllerId));
            const anchorNote = this.farAnchorNotes.get(controllerId) ?? null;
            const anchorHit = this.viewer.pickMagneticKeyboardKey(
                smoothedRay,
                anchorNote,
                MAGNETIC_SNAP_RADIUS,
                MAGNETIC_STICKY_RADIUS,
            );

            if (!anchorHit && !this.isHandHoldingFarKey(controllerId)) {
                this.clearFarState(controllerId);
                continue;
            }
            if (anchorHit) {
                this.farAnchorNotes.set(controllerId, anchorHit.note);
            }

            // Check full fist & pinch exclusion
            let tightlyCurledFour = 0;
            const fingerPositions: Array<{ chain: FingerBoneChain; proximal: Vector3; tip: Vector3; curl: number }> = [];
            for (const chain of FINGER_CHAINS) {
                const proximal = this.readJointPosition(hand, chain.proximal);
                const tip = this.readJointPosition(hand, chain.tip);
                if (!proximal || !tip) continue;
                const curl = fingerCurlDot(wrist, proximal, tip) ?? 0.5;
                fingerPositions.push({ chain, proximal, tip, curl });
                if (chain.name !== "thumb" && curl <= 0.05) {
                    tightlyCurledFour += 1;
                }
            }
            const isFullFist = tightlyCurledFour >= 4;
            const palmLength = Vector3.Distance(wrist, middleProximal);
            const isPinching = Boolean(
                thumbTip
                && palmLength > 0.03
                && Vector3.Distance(thumbTip, indexTip) / palmLength < PINCH_EXCLUSION_RATIO,
            );

            // Anchor the 5-finger projection on the middle finger (or index if pointing solo)
            const nonIndexExtended = fingerPositions.some(f => f.chain.name !== "index" && f.curl >= 0.40);
            const anchorTip = nonIndexExtended ? middleTip : indexTip;
            const anchorPos = anchorHit?.geometry.position ?? null;
            let anyDipInProgress = false;
            let anyFingerPressed = false;

            for (const { chain, proximal, tip, curl } of fingerPositions) {
                const farSourceId = `hand-key-far:${controllerId}:${chain.name}`;
                let tracker = this.farTrackers.get(farSourceId);
                if (!tracker) {
                    tracker = new AirPianoFingerTracker();
                    this.farTrackers.set(farSourceId, tracker);
                }

                // Only activate fingers that are open/extended (or solo index, or already holding a note)
                const fingerReady = chain.name === "index"
                    || curl >= 0.35
                    || tracker.isHoldingNote();

                let fingerKeyHit = anchorHit;
                if (anchorPos && fingerReady && (nonIndexExtended || chain.name !== "index")) {
                    const relTip = tip.subtract(anchorTip);
                    const lateralX = Vector3.Dot(relTip, collisionVolume.xAxis) * FAR_FINGER_SPAN_SCALE;
                    const depthZ = Vector3.Dot(relTip, collisionVolume.zAxis) * 0.55;
                    const projectedPoint = anchorPos
                        .add(collisionVolume.xAxis.scale(lateralX))
                        .add(collisionVolume.zAxis.scale(depthZ));
                    const prevFingerNote = this.farSnappedNotes.get(farSourceId) ?? null;
                    fingerKeyHit = this.viewer.pickMagneticKeyboardKeyAtPoint(
                        projectedPoint,
                        smoothedRay.origin,
                        prevFingerNote,
                        0.026,
                        0.038,
                    );
                }

                // Vertical fingertip height relative to its own knuckle along keyboard +Y
                const tipRelY = Vector3.Dot(tip.subtract(proximal), collisionVolume.yAxis);

                const result = tracker.update({
                    aimedNote: fingerReady ? (fingerKeyHit?.note ?? null) : null,
                    tipRelY,
                    isFullFist,
                    isPinching,
                    timestampMs: now,
                });

                if (result.dipInProgress) anyDipInProgress = true;
                if (result.pressedNote !== null) anyFingerPressed = true;

                const prevFarNote = this.farPressedNotes.get(farSourceId) ?? null;
                if (result.pressedNote !== prevFarNote) {
                    if (result.pressedNote !== null) {
                        this.onKeyPress?.();
                        this.farPressedNotes.set(farSourceId, result.pressedNote);
                    } else {
                        this.farPressedNotes.delete(farSourceId);
                    }
                    this.viewer.setKeyboardNoteFromController(farSourceId, result.pressedNote);
                }

                if (result.activeNote !== null && fingerKeyHit) {
                    this.farSnappedNotes.set(farSourceId, result.activeNote);
                    const g = fingerKeyHit.geometry;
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
                } else {
                    this.farSnappedNotes.delete(farSourceId);
                    this.viewer.setControllerKnobCursor(farSourceId, null);
                }
            }

            if (anyDipInProgress) {
                this.farFrozen.add(controllerId);
            } else {
                this.farFrozen.delete(controllerId);
            }

            if (anchorHit) {
                let wand = this.wandVisuals.get(controllerId);
                if (!wand) {
                    wand = new XRMagneticWandVisual(this.viewer.scene, `key-${controllerId}`);
                    this.wandVisuals.set(controllerId, wand);
                }
                wand.update(
                    smoothedRay.origin,
                    smoothedRay.direction,
                    anchorHit.geometry.position,
                    anchorHit.geometry.normal,
                    anyFingerPressed,
                    now / 1000,
                );
            } else {
                this.wandVisuals.get(controllerId)?.hide();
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
        this.farAnchorNotes.clear();
        this.farFrozen.clear();
        this.smoothedRays.clear();
        this.rawRays.clear();
        this.handApproachSides.clear();
        for (const entry of this.handMeshRestPositions.values()) {
            entry.root.position.copyFrom(entry.rest);
        }
        this.handMeshRestPositions.clear();
        for (const tracker of this.farTrackers.values()) tracker.reset();
        this.farTrackers.clear();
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

    private isHandHoldingFarKey(controllerId: string): boolean {
        const prefix = `hand-key-far:${controllerId}:`;
        for (const sourceId of this.farPressedNotes.keys()) {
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
        const tips: Vector3[] = [];
        for (const joint of FINGERTIP_JOINTS) {
            const pos = this.readJointPosition(hand, joint);
            if (pos) tips.push(pos);
        }
        if (joints.length === 0 || tips.length === 0) return false;

        let anyInsideFootprint = false;
        let tipSumDy = 0;
        let minTipDy = Infinity;
        let maxTipDy = -Infinity;

        for (const pos of tips) {
            const rx = pos.x - volume.center.x;
            const ry = pos.y - volume.center.y;
            const rz = pos.z - volume.center.z;
            const dx = rx * volume.xAxis.x + ry * volume.xAxis.y + rz * volume.xAxis.z;
            const dy = rx * volume.yAxis.x + ry * volume.yAxis.y + rz * volume.yAxis.z;
            const dz = rx * volume.zAxis.x + ry * volume.zAxis.y + rz * volume.zAxis.z;
            if (Math.abs(dx) <= volume.halfX + 0.04 && Math.abs(dz) <= volume.halfZ + 0.04) {
                anyInsideFootprint = true;
            }
            tipSumDy += dy;
            if (dy < minTipDy) minTipDy = dy;
            if (dy > maxTipDy) maxTipDy = dy;
        }
        const avgTipDy = tipSumDy / tips.length;

        let side = this.handApproachSides.get(controllerId);
        if (!anyInsideFootprint) {
            side = avgTipDy < 0 ? "below" : "above";
            this.handApproachSides.set(controllerId, side);
        } else if (!side) {
            side = avgTipDy < 0 ? "below" : "above";
            this.handApproachSides.set(controllerId, side);
        } else if (minTipDy > volume.topY + 0.015) {
            side = "above";
            this.handApproachSides.set(controllerId, side);
        } else if (maxTipDy < volume.bottomY - 0.008) {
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
        const prefix = `hand-key-far:${controllerId}:`;
        for (const sourceId of [...this.activeSources]) {
            if (!sourceId.startsWith(prefix)) continue;
            this.farPressedNotes.delete(sourceId);
            this.farSnappedNotes.delete(sourceId);
            this.farTrackers.get(sourceId)?.reset();
            this.viewer.setKeyboardNoteFromController(sourceId, null);
            this.viewer.setControllerKnobCursor(sourceId, null);
            this.activeSources.delete(sourceId);
        }
        this.farAnchorNotes.delete(controllerId);
        this.farFrozen.delete(controllerId);
        this.smoothedRays.delete(controllerId);
        this.wandVisuals.get(controllerId)?.hide();
    }

    private releaseDirectSource(sourceId: string): void {
        if (!this.activeSources.has(sourceId) && !this.directPressedNotes.has(sourceId)) return;
        this.directPressedNotes.delete(sourceId);
        this.activeSources.delete(sourceId);
        this.viewer.setKeyboardNoteFromController(sourceId, null);
        this.viewer.setControllerKnobCursor(sourceId, null);
    }

    private releaseSource(sourceId: string): void {
        this.directPressedNotes.delete(sourceId);
        this.farPressedNotes.delete(sourceId);
        this.farSnappedNotes.delete(sourceId);
        this.directTrackers.get(sourceId)?.reset();
        this.farTrackers.get(sourceId)?.reset();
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
