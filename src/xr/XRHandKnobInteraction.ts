import { Ray, Vector3 } from "@babylonjs/core";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { WebXRDefaultExperience } from "@babylonjs/core/XR/webXRDefaultExperience";
import { WebXRFeatureName } from "@babylonjs/core/XR/webXRFeaturesManager";
import { WebXRHandJoint } from "@babylonjs/core/XR/features/WebXRHandTracking";
import type { WebXRHand, WebXRHandTracking } from "@babylonjs/core/XR/features/WebXRHandTracking";
import type { RotaryKnobTarget, WamGui3DPane } from "../editor/WamGui3DPane.ts";
import { areFingersGatheredForKnob, HandKnobRotationTracker } from "./handKnobGesture.ts";
import { XRMagneticWandVisual } from "./XRMagneticWandVisual.ts";
import { XRRotaryFeedbackVisual } from "./XRRotaryFeedbackVisual.ts";

interface SmoothedRayState {
    origin: Vector3;
    direction: Vector3;
}

const RAY_SMOOTH_ALPHA = 0.16;
const ROLL_SMOOTH_ALPHA = 0.55;
const MAGNETIC_MIN_SNAP_RADIUS = 0.032;
const MAGNETIC_MIN_STICKY_RADIUS = 0.055;
const MAGNETIC_RADIUS_SCALE = 1.45;
const MAGNETIC_STICKY_SCALE = 2.2;
const DIRECT_REACH_EXTRA = 0.045;

/**
 * Hand-tracked rotary knob interaction using the existing default WebXR hands:
 *  - Magnetically snaps to the closest rotary knob (both far pointing with the subtle magic wand
 *    filament and direct reach).
 *  - Gather your fingers in a circle (like holding a physical knob) to lock onto the knob, then
 *    twist your hand/wrist clockwise or counter-clockwise to rotate it smoothly.
 *  - Renders a glowing rotary progress arc and spinning directional ticks around the knob.
 */
export class XRHandKnobInteraction {
    private readonly handTracking: WebXRHandTracking | null;
    private readonly hands = new Map<string, WebXRHand>();
    private readonly rawRays = new Map<string, Ray>();
    private readonly smoothedRays = new Map<string, SmoothedRayState>();
    private readonly smoothedRollVectors = new Map<string, Vector3>();
    private readonly trackers = new Map<string, HandKnobRotationTracker>();
    private readonly snappedNodeIds = new Map<string, string>();
    private readonly engagedControllerIds = new Set<string>();
    private readonly activeCursorIds = new Set<string>();
    private readonly wandVisuals = new Map<string, XRMagneticWandVisual>();
    private readonly rotaryVisuals = new Map<string, XRRotaryFeedbackVisual>();
    private addedObserver: Observer<WebXRHand> | null = null;
    private removedObserver: Observer<WebXRHand> | null = null;
    private lastUpdateMs = performance.now();

    constructor(
        private readonly experience: WebXRDefaultExperience,
        private readonly viewer: WamGui3DPane,
        private readonly onRotate?: () => void,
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

    /** Hands currently snapped onto or turning a rotary knob. */
    getEngagedControllerIds(): ReadonlySet<string> {
        return this.engagedControllerIds;
    }

    /**
     * Returns the distance to the closest knob candidate for `controllerId` (and whether a knob
     * is currently locked) so knobs and switches can arbitrate fairly by closest distance.
     */
    getCandidateInfo(controllerId: string): { distance: number; locked: boolean } | null {
        if (!this.handTracking) return null;
        const hand = this.hands.get(controllerId) ?? this.handTracking.getHandByControllerId(controllerId);
        if (!hand) return null;
        this.hands.set(controllerId, hand);

        const tracker = this.trackers.get(controllerId);
        if (tracker?.isLocked()) {
            return { distance: 0, locked: true };
        }

        const indexTip = this.readJointPosition(hand, WebXRHandJoint.INDEX_FINGER_TIP);
        const thumbTip = this.readJointPosition(hand, WebXRHandJoint.THUMB_TIP);
        if (!indexTip || !thumbTip) return null;

        const knobs = this.viewer.getRotaryKnobTargets();
        const currentNodeId = tracker?.getActiveNodeId() ?? this.snappedNodeIds.get(controllerId) ?? null;
        const gripCenter = indexTip.add(thumbTip).scale(0.5);
        const direct = this.findDirectKnobWithDist(knobs, gripCenter, currentNodeId);
        if (direct) return { distance: direct.dist, locked: false };

        const ray = this.peekPointerRay(controllerId, hand);
        const far = this.pickMagneticKnobWithDist(knobs, ray, currentNodeId);
        return far ? { distance: far.dist, locked: false } : null;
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
            if (this.activeCursorIds.size > 0 || this.engagedControllerIds.size > 0) this.reset();
            return;
        }

        const now = performance.now();
        const deltaSeconds = Math.min(0.1, Math.max(0.001, (now - this.lastUpdateMs) / 1000));
        this.lastUpdateMs = now;

        const knobs = this.viewer.getRotaryKnobTargets();
        const seenCursors = new Set<string>();
        this.engagedControllerIds.clear();

        for (const [controllerId, hand] of this.hands) {
            const cursorId = `hand-knob:${controllerId}`;
            if (excludedControllerIds?.has(controllerId)) {
                this.clearHand(controllerId);
                continue;
            }

            const wrist = this.readJointPosition(hand, WebXRHandJoint.WRIST);
            const middleProx = this.readJointPosition(hand, WebXRHandJoint.MIDDLE_FINGER_PHALANX_PROXIMAL);
            const indexTip = this.readJointPosition(hand, WebXRHandJoint.INDEX_FINGER_TIP);
            const middleTip = this.readJointPosition(hand, WebXRHandJoint.MIDDLE_FINGER_TIP);
            const thumbTip = this.readJointPosition(hand, WebXRHandJoint.THUMB_TIP);
            const indexProx = this.readJointPosition(hand, WebXRHandJoint.INDEX_FINGER_PHALANX_PROXIMAL);
            const pinkyProx = this.readJointPosition(hand, WebXRHandJoint.PINKY_FINGER_PHALANX_PROXIMAL);
            if (!wrist || !middleProx || !indexTip || !middleTip || !thumbTip || !indexProx || !pinkyProx) {
                this.clearHand(controllerId);
                continue;
            }

            const palmLength = Vector3.Distance(wrist, middleProx);
            if (palmLength < 0.03) {
                this.clearHand(controllerId);
                continue;
            }

            let tracker = this.trackers.get(controllerId);
            if (!tracker) {
                tracker = new HandKnobRotationTracker();
                this.trackers.set(controllerId, tracker);
            }

            const wasLocked = tracker.isLocked();
            const currentNodeId = tracker.getActiveNodeId() ?? this.snappedNodeIds.get(controllerId) ?? null;

            // Priority 1: direct reach to a knob; Priority 2: smooth magnetic far-ray snap
            const gripCenter = indexTip.add(thumbTip).scale(0.5);
            const directTarget = this.findDirectKnob(knobs, gripCenter, currentNodeId);
            const smoothedRay = this.getSmoothedPointerRay(controllerId, hand, wasLocked);
            const farTarget = directTarget ? null : this.pickMagneticKnob(knobs, smoothedRay, currentNodeId);
            const hoveredTarget = directTarget ?? farTarget;

            const activeTarget = wasLocked && currentNodeId
                ? knobs.find(k => k.nodeId === currentNodeId) ?? hoveredTarget
                : hoveredTarget;

            if (!activeTarget) {
                this.clearHand(controllerId);
                continue;
            }

            // Require thumb, index, and middle tips tightly gathered into a clean circle (not half-open)
            const thumbIndexRatio = Vector3.Distance(thumbTip, indexTip) / palmLength;
            const thumbMiddleRatio = Vector3.Distance(thumbTip, middleTip) / palmLength;
            const indexMiddleRatio = Vector3.Distance(indexTip, middleTip) / palmLength;
            const fingersGathered = areFingersGatheredForKnob(
                { thumbIndexRatio, thumbMiddleRatio, indexMiddleRatio },
                wasLocked,
            );

            // Rock-solid hand/wrist roll vector: knuckle bar (indexProx -> pinkyProx) never collapses
            // when fingertips are gathered together and tracks wrist twisting 1:1.
            const rawRollVec = indexProx.subtract(pinkyProx);
            if (rawRollVec.lengthSquared() < 1e-6) {
                this.clearHand(controllerId);
                continue;
            }
            rawRollVec.normalize();
            let rollVec = this.smoothedRollVectors.get(controllerId);
            if (!rollVec) {
                rollVec = rawRollVec.clone();
                this.smoothedRollVectors.set(controllerId, rollVec);
            } else {
                Vector3.LerpToRef(rollVec, rawRollVec, ROLL_SMOOTH_ALPHA, rollVec);
                if (rollVec.lengthSquared() > 1e-6) rollVec.normalize();
            }

            // Axis pointing from the hand toward the knob (for clockwise = positive roll)
            const rollAxis = directTarget
                ? middleProx.subtract(wrist).normalize()
                : smoothedRay.direction;

            const currentVal = this.viewer.getKnobNormalizedValue(activeTarget.nodeId) ?? 0;
            const result = tracker.update({
                targetNodeId: hoveredTarget?.nodeId ?? null,
                currentValue: currentVal,
                fingersGathered,
                rollVector: rollVec,
                rollAxis,
            });

            if (!result.activeNodeId) {
                this.clearHand(controllerId);
                continue;
            }

            this.snappedNodeIds.set(controllerId, result.activeNodeId);
            this.engagedControllerIds.add(controllerId);

            let displayValue = currentVal;
            if (result.nextValue !== null) {
                this.onRotate?.();
                this.viewer.setKnobNormalizedValue(result.activeNodeId, result.nextValue);
                displayValue = result.nextValue;
            }

            const displayTarget = knobs.find(k => k.nodeId === result.activeNodeId) ?? activeTarget;

            // Standard knob ring cursor (blue when snapped, orange when fingers gathered & locked)
            this.viewer.setControllerKnobCursor(cursorId, {
                position: displayTarget.center,
                normal: displayTarget.normal,
                radius: displayTarget.radius,
                snapped: true,
                locked: result.locked,
            });
            this.activeCursorIds.add(cursorId);
            seenCursors.add(cursorId);

            // Rotary visual feedback (progress arc + directional spinning ticks)
            let rotary = this.rotaryVisuals.get(controllerId);
            if (!rotary) {
                rotary = new XRRotaryFeedbackVisual(this.viewer.scene, controllerId);
                this.rotaryVisuals.set(controllerId, rotary);
            }
            rotary.update(
                displayTarget.center,
                displayTarget.normal,
                displayTarget.radius,
                displayValue,
                result.locked,
                result.deltaAngle,
                deltaSeconds,
            );

            // Subtle magnetic wand visual when pointing from afar
            if (!directTarget) {
                let wand = this.wandVisuals.get(controllerId);
                if (!wand) {
                    wand = new XRMagneticWandVisual(this.viewer.scene, `knob-${controllerId}`);
                    this.wandVisuals.set(controllerId, wand);
                }
                wand.update(
                    smoothedRay.origin,
                    smoothedRay.direction,
                    displayTarget.center,
                    displayTarget.normal,
                    result.locked,
                    now / 1000,
                );
            } else {
                this.wandVisuals.get(controllerId)?.hide();
            }
        }

        for (const cursorId of [...this.activeCursorIds]) {
            if (seenCursors.has(cursorId)) continue;
            this.viewer.setControllerKnobCursor(cursorId, null);
            this.activeCursorIds.delete(cursorId);
        }
    }

    reset(): void {
        for (const cursorId of [...this.activeCursorIds]) {
            this.viewer.setControllerKnobCursor(cursorId, null);
        }
        this.activeCursorIds.clear();
        this.engagedControllerIds.clear();
        this.snappedNodeIds.clear();
        this.smoothedRays.clear();
        this.smoothedRollVectors.clear();
        this.rawRays.clear();
        for (const tracker of this.trackers.values()) tracker.reset();
        this.trackers.clear();
        for (const wand of this.wandVisuals.values()) wand.hide();
        for (const rotary of this.rotaryVisuals.values()) rotary.hide();
    }

    dispose(): void {
        this.reset();
        for (const wand of this.wandVisuals.values()) wand.dispose();
        this.wandVisuals.clear();
        for (const rotary of this.rotaryVisuals.values()) rotary.dispose();
        this.rotaryVisuals.clear();
        if (this.handTracking) {
            if (this.addedObserver) this.handTracking.onHandAddedObservable.remove(this.addedObserver);
            if (this.removedObserver) this.handTracking.onHandRemovedObservable.remove(this.removedObserver);
        }
        this.addedObserver = null;
        this.removedObserver = null;
        this.hands.clear();
    }

    private clearHand(controllerId: string): void {
        const cursorId = `hand-knob:${controllerId}`;
        this.viewer.setControllerKnobCursor(cursorId, null);
        this.activeCursorIds.delete(cursorId);
        this.engagedControllerIds.delete(controllerId);
        this.snappedNodeIds.delete(controllerId);
        this.smoothedRays.delete(controllerId);
        this.smoothedRollVectors.delete(controllerId);
        this.trackers.get(controllerId)?.reset();
        this.wandVisuals.get(controllerId)?.hide();
        this.rotaryVisuals.get(controllerId)?.hide();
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

    private peekPointerRay(controllerId: string, hand: WebXRHand): Ray {
        const existing = this.smoothedRays.get(controllerId);
        if (existing) {
            return new Ray(existing.origin.clone(), existing.direction.clone());
        }
        const ray = new Ray(Vector3.Zero(), new Vector3(0, 0, 1));
        hand.xrController.getWorldPointerRayToRef(ray);
        return ray;
    }

    private findDirectKnob(
        knobs: readonly RotaryKnobTarget[],
        gripPosition: Vector3,
        currentNodeId: string | null,
    ): RotaryKnobTarget | null {
        return this.findDirectKnobWithDist(knobs, gripPosition, currentNodeId)?.target ?? null;
    }

    private findDirectKnobWithDist(
        knobs: readonly RotaryKnobTarget[],
        gripPosition: Vector3,
        currentNodeId: string | null,
    ): { target: RotaryKnobTarget; dist: number } | null {
        let best: { target: RotaryKnobTarget; dist: number } | null = null;
        for (const knob of knobs) {
            const dist = Vector3.Distance(gripPosition, knob.center);
            const maxDist = knob.radius + DIRECT_REACH_EXTRA + (knob.nodeId === currentNodeId ? 0.02 : 0);
            if (dist > maxDist) continue;
            if (!best || dist < best.dist) {
                best = { target: knob, dist };
            }
        }
        return best;
    }

    private pickMagneticKnob(
        knobs: readonly RotaryKnobTarget[],
        ray: Ray,
        currentNodeId: string | null,
    ): RotaryKnobTarget | null {
        return this.pickMagneticKnobWithDist(knobs, ray, currentNodeId)?.target ?? null;
    }

    private pickMagneticKnobWithDist(
        knobs: readonly RotaryKnobTarget[],
        ray: Ray,
        currentNodeId: string | null,
    ): { target: RotaryKnobTarget; dist: number } | null {
        const rayDir = ray.direction.clone().normalize();
        let currentCandidate: { target: RotaryKnobTarget; dist: number } | null = null;
        let bestSnap: { target: RotaryKnobTarget; dist: number } | null = null;

        for (const knob of knobs) {
            const toKnob = knob.center.subtract(ray.origin);
            const t = Vector3.Dot(toKnob, rayDir);
            if (t <= 0.02) continue;
            const closest = ray.origin.add(rayDir.scale(t));
            const dist = Vector3.Distance(knob.center, closest);
            const snapRadius = Math.max(knob.radius * MAGNETIC_RADIUS_SCALE, MAGNETIC_MIN_SNAP_RADIUS);
            const stickyRadius = Math.max(knob.radius * MAGNETIC_STICKY_SCALE, MAGNETIC_MIN_STICKY_RADIUS);

            if (knob.nodeId === currentNodeId && dist <= stickyRadius) {
                currentCandidate = { target: knob, dist };
            }
            if (dist <= snapRadius && (!bestSnap || dist < bestSnap.dist)) {
                bestSnap = { target: knob, dist };
            }
        }

        if (currentCandidate) {
            if (
                bestSnap
                && bestSnap.target.nodeId !== currentCandidate.target.nodeId
                && bestSnap.dist < currentCandidate.dist * 0.72
            ) {
                return bestSnap;
            }
            return currentCandidate;
        }
        return bestSnap;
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
