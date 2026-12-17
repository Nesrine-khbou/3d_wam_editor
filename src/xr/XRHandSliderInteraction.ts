import { Ray, Vector3 } from "@babylonjs/core";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { WebXRDefaultExperience } from "@babylonjs/core/XR/webXRDefaultExperience";
import { WebXRFeatureName } from "@babylonjs/core/XR/webXRFeaturesManager";
import { WebXRHandJoint } from "@babylonjs/core/XR/features/WebXRHandTracking";
import type { WebXRHand, WebXRHandTracking } from "@babylonjs/core/XR/features/WebXRHandTracking";
import type { RotaryKnobTarget, WamGui3DPane } from "../editor/WamGui3DPane.ts";
import { HandSliderTracker, isPinchingForSlider } from "./handSliderGesture.ts";
import { XRMagneticWandVisual } from "./XRMagneticWandVisual.ts";

interface SmoothedRayState {
    origin: Vector3;
    direction: Vector3;
}

const RAY_SMOOTH_ALPHA = 0.16;
const POSITION_SMOOTH_ALPHA = 0.55;
const MAGNETIC_SNAP_RADIUS = 0.038;
const MAGNETIC_STICKY_RADIUS = 0.065;
const DIRECT_REACH_RADIUS = 0.050;

function distancePointToSegment(point: Vector3, segStart: Vector3, segEnd: Vector3): number {
    const seg = segEnd.subtract(segStart);
    const lenSq = seg.lengthSquared();
    if (lenSq < 1e-8) return Vector3.Distance(point, segStart);
    const s = Math.max(0, Math.min(1, Vector3.Dot(point.subtract(segStart), seg) / lenSq));
    return Vector3.Distance(point, segStart.add(seg.scale(s)));
}

function distancePointToTarget(point: Vector3, target: RotaryKnobTarget): number {
    if (target.kind === "display" && target.right && target.up && target.width && target.height) {
        const rel = point.subtract(target.center);
        const dx = Math.max(0, Math.abs(Vector3.Dot(rel, target.right)) - target.width / 2);
        const dy = Math.max(0, Math.abs(Vector3.Dot(rel, target.up)) - target.height / 2);
        const dz = Math.abs(Vector3.Dot(rel, target.normal));
        return Math.hypot(dx, dy, dz);
    }
    if (target.trackStart && target.trackEnd) {
        return distancePointToSegment(point, target.trackStart, target.trackEnd);
    }
    return Vector3.Distance(point, target.center);
}

/**
 * Hand-tracked slider interaction (Pitch, Mod, etc.) using the existing default WebXR hands:
 *  - Magnetically snaps to the closest slider track (both direct reach and smooth far pointing
 *    with the subtle magic wand filament).
 *  - Pinch index + thumb to hold the slider, then move your hand up/down to adjust it smoothly.
 */
export class XRHandSliderInteraction {
    private readonly handTracking: WebXRHandTracking | null;
    private readonly hands = new Map<string, WebXRHand>();
    private readonly rawRays = new Map<string, Ray>();
    private readonly smoothedRays = new Map<string, SmoothedRayState>();
    private readonly smoothedHandPositions = new Map<string, Vector3>();
    private readonly trackers = new Map<string, HandSliderTracker>();
    private readonly snappedNodeIds = new Map<string, string>();
    private readonly activeCursorIds = new Set<string>();
    private readonly wandVisuals = new Map<string, XRMagneticWandVisual>();
    private addedObserver: Observer<WebXRHand> | null = null;
    private removedObserver: Observer<WebXRHand> | null = null;

    constructor(
        private readonly experience: WebXRDefaultExperience,
        private readonly viewer: WamGui3DPane,
        private readonly onSlide?: () => void,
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
     * Returns the distance to the closest slider candidate for `controllerId` (and whether a slider
     * is currently pinched/locked) so sliders, knobs, and switches arbitrate fairly by distance.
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

        const sliders = [
            ...this.viewer.getSliderTargets(),
            ...this.viewer.getValueDisplayTargets(),
        ];
        if (sliders.length === 0) return null;

        const currentNodeId = tracker?.getActiveNodeId() ?? this.snappedNodeIds.get(controllerId) ?? null;
        const pinchCenter = indexTip.add(thumbTip).scale(0.5);
        const direct = this.findDirectSliderWithDist(sliders, pinchCenter, currentNodeId);
        if (direct) return { distance: direct.dist, locked: false };

        const ray = this.peekPointerRay(controllerId, hand);
        const far = this.pickMagneticSliderWithDist(sliders, ray, currentNodeId);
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
            if (this.activeCursorIds.size > 0) this.reset();
            return;
        }

        const now = performance.now();
        const sliders = [
            ...this.viewer.getSliderTargets(),
            ...this.viewer.getValueDisplayTargets(),
        ];
        const seenCursors = new Set<string>();

        for (const [controllerId, hand] of this.hands) {
            const cursorId = `hand-slider:${controllerId}`;
            if (excludedControllerIds?.has(controllerId) || sliders.length === 0) {
                this.clearHand(controllerId);
                continue;
            }

            const wrist = this.readJointPosition(hand, WebXRHandJoint.WRIST);
            const middleProx = this.readJointPosition(hand, WebXRHandJoint.MIDDLE_FINGER_PHALANX_PROXIMAL);
            const indexTip = this.readJointPosition(hand, WebXRHandJoint.INDEX_FINGER_TIP);
            const thumbTip = this.readJointPosition(hand, WebXRHandJoint.THUMB_TIP);
            if (!wrist || !middleProx || !indexTip || !thumbTip) {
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
                tracker = new HandSliderTracker();
                this.trackers.set(controllerId, tracker);
            }

            const wasLocked = tracker.isLocked();
            const currentNodeId = tracker.getActiveNodeId() ?? this.snappedNodeIds.get(controllerId) ?? null;

            const rawPinchCenter = indexTip.add(thumbTip).scale(0.5);
            let pinchCenter = this.smoothedHandPositions.get(controllerId);
            if (!pinchCenter) {
                pinchCenter = rawPinchCenter.clone();
                this.smoothedHandPositions.set(controllerId, pinchCenter);
            } else {
                Vector3.LerpToRef(pinchCenter, rawPinchCenter, POSITION_SMOOTH_ALPHA, pinchCenter);
            }

            const directHit = this.findDirectSliderWithDist(sliders, pinchCenter, currentNodeId);
            const smoothedRay = this.getSmoothedPointerRay(controllerId, hand, wasLocked);
            const farHit = directHit ? null : this.pickMagneticSliderWithDist(sliders, smoothedRay, currentNodeId);
            const hoveredTarget = (directHit ?? farHit)?.target ?? null;

            const activeTarget = wasLocked && currentNodeId
                ? sliders.find(s => s.nodeId === currentNodeId) ?? hoveredTarget
                : hoveredTarget;

            const isDisplay = activeTarget?.kind === "display" && Boolean(activeTarget.right && activeTarget.up);
            if (!activeTarget || (!isDisplay && !activeTarget.travel)) {
                this.clearHand(controllerId);
                continue;
            }

            const thumbIndexRatio = Vector3.Distance(thumbTip, indexTip) / palmLength;
            const pinching = isPinchingForSlider(thumbIndexRatio, wasLocked);
            const currentVal = this.viewer.getKnobNormalizedValue(activeTarget.nodeId) ?? 0;

            const result = tracker.update({
                targetNodeId: hoveredTarget?.nodeId ?? null,
                currentValue: currentVal,
                pinching,
                handPosition: pinchCenter,
                travelVector: isDisplay ? undefined : activeTarget.travel,
                rightVector: isDisplay ? activeTarget.right : undefined,
                upVector: isDisplay ? activeTarget.up : undefined,
            });

            if (!result.activeNodeId) {
                this.clearHand(controllerId);
                continue;
            }

            this.snappedNodeIds.set(controllerId, result.activeNodeId);

            if (result.nextValue !== null) {
                this.onSlide?.();
                this.viewer.setKnobNormalizedValue(result.activeNodeId, result.nextValue);
            }

            const displayTarget = sliders.find(s => s.nodeId === result.activeNodeId) ?? activeTarget;
            const eye = directHit ? pinchCenter : smoothedRay.origin;
            const geometry = this.viewer.getNodeCursorGeometry(displayTarget.nodeId, eye);
            if (geometry) {
                this.viewer.setControllerKnobCursor(cursorId, {
                    position: geometry.position,
                    normal: geometry.normal,
                    up: geometry.up,
                    width: geometry.width,
                    height: geometry.height,
                    radius: displayTarget.radius,
                    shape: displayTarget.kind === "display" ? "display" : "slider",
                    snapped: true,
                    locked: result.locked,
                });
                this.activeCursorIds.add(cursorId);
                seenCursors.add(cursorId);
            }

            if (!directHit) {
                let wand = this.wandVisuals.get(controllerId);
                if (!wand) {
                    wand = new XRMagneticWandVisual(this.viewer.scene, `slider-${controllerId}`);
                    this.wandVisuals.set(controllerId, wand);
                }
                const targetPos = geometry?.position ?? displayTarget.center;
                const targetNormal = geometry?.normal ?? displayTarget.normal;
                wand.update(
                    smoothedRay.origin,
                    smoothedRay.direction,
                    targetPos,
                    targetNormal,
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
        this.snappedNodeIds.clear();
        this.smoothedRays.clear();
        this.smoothedHandPositions.clear();
        this.rawRays.clear();
        for (const tracker of this.trackers.values()) tracker.reset();
        this.trackers.clear();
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

    private clearHand(controllerId: string): void {
        const cursorId = `hand-slider:${controllerId}`;
        this.viewer.setControllerKnobCursor(cursorId, null);
        this.activeCursorIds.delete(cursorId);
        this.snappedNodeIds.delete(controllerId);
        this.smoothedRays.delete(controllerId);
        this.smoothedHandPositions.delete(controllerId);
        this.trackers.get(controllerId)?.reset();
        this.wandVisuals.get(controllerId)?.hide();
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

    private findDirectSliderWithDist(
        sliders: readonly RotaryKnobTarget[],
        point: Vector3,
        currentNodeId: string | null,
    ): { target: RotaryKnobTarget; dist: number } | null {
        let best: { target: RotaryKnobTarget; dist: number } | null = null;
        for (const slider of sliders) {
            const dist = distancePointToTarget(point, slider);
            const maxDist = DIRECT_REACH_RADIUS + (slider.nodeId === currentNodeId ? 0.02 : 0);
            if (dist > maxDist) continue;
            if (!best || dist < best.dist) {
                best = { target: slider, dist };
            }
        }
        return best;
    }

    private pickMagneticSliderWithDist(
        sliders: readonly RotaryKnobTarget[],
        ray: Ray,
        currentNodeId: string | null,
    ): { target: RotaryKnobTarget; dist: number } | null {
        const rayDir = ray.direction.clone().normalize();
        let currentCandidate: { target: RotaryKnobTarget; dist: number } | null = null;
        let bestSnap: { target: RotaryKnobTarget; dist: number } | null = null;

        for (const slider of sliders) {
            const denom = Vector3.Dot(rayDir, slider.normal);
            if (Math.abs(denom) < 1e-4) continue;
            const t = Vector3.Dot(slider.center.subtract(ray.origin), slider.normal) / denom;
            if (t <= 0.02) continue;
            const hitPoint = ray.origin.add(rayDir.scale(t));
            const dist = distancePointToTarget(hitPoint, slider);

            if (slider.nodeId === currentNodeId && dist <= MAGNETIC_STICKY_RADIUS) {
                currentCandidate = { target: slider, dist };
            }
            if (dist <= MAGNETIC_SNAP_RADIUS && (!bestSnap || dist < bestSnap.dist)) {
                bestSnap = { target: slider, dist };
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
