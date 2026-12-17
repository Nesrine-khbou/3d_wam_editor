import { Ray, Vector3 } from "@babylonjs/core";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { WebXRDefaultExperience } from "@babylonjs/core/XR/webXRDefaultExperience";
import { WebXRFeatureName } from "@babylonjs/core/XR/webXRFeaturesManager";
import { WebXRHandJoint } from "@babylonjs/core/XR/features/WebXRHandTracking";
import type { WebXRHand, WebXRHandTracking } from "@babylonjs/core/XR/features/WebXRHandTracking";
import type { WamGui3DPane } from "../editor/WamGui3DPane.ts";
import { HandFarTouchDetector } from "./handSwitchGesture.ts";
import { XRMagneticWandVisual } from "./XRMagneticWandVisual.ts";

export interface SwitchCursorGeometry {
    position: Vector3;
    normal: Vector3;
    up: Vector3;
    width: number;
    height: number;
}

export interface ExtraSwitchTarget {
    key: string;
    shape: "switch" | "lamp";
    getDistanceToPoint: (point: Vector3) => number | null;
    getCursorGeometry: () => SwitchCursorGeometry | null;
    matchesRayPick: (metadata: Record<string, unknown> | undefined) => boolean;
    activate: () => void;
}

interface ResolvedSwitchTarget {
    key: string;
    shape: "switch" | "lamp";
    geometry: SwitchCursorGeometry;
    activate: () => void;
}

interface SmoothedRayState {
    origin: Vector3;
    direction: Vector3;
}

const DIRECT_TOUCH_DEBOUNCE_MS = 260;
const DIRECT_TOUCH_ENGAGE_DIST = 0.020;
const DIRECT_TOUCH_HOLD_DIST = 0.034;
const DIRECT_TOUCH_HOVER_DIST = 0.060;
const DIRECT_TOUCH_CONFIRM_FRAMES = 2;
const DIRECT_TOUCH_MIN_INDEX_CURL = 0.25;
const RAY_SMOOTH_ALPHA = 0.16;
const MAGNETIC_SNAP_RADIUS = 0.035;
const MAGNETIC_STICKY_RADIUS = 0.058;

const OTHER_FINGER_JOINTS: ReadonlyArray<{ proximal: WebXRHandJoint; tip: WebXRHandJoint }> = [
    { proximal: WebXRHandJoint.MIDDLE_FINGER_PHALANX_PROXIMAL, tip: WebXRHandJoint.MIDDLE_FINGER_TIP },
    { proximal: WebXRHandJoint.RING_FINGER_PHALANX_PROXIMAL, tip: WebXRHandJoint.RING_FINGER_TIP },
    { proximal: WebXRHandJoint.PINKY_FINGER_PHALANX_PROXIMAL, tip: WebXRHandJoint.PINKY_FINGER_TIP },
];

function segmentDot(a: Vector3, b: Vector3, c: Vector3): number | null {
    const seg1 = b.subtract(a);
    const seg2 = c.subtract(b);
    const lenA = seg1.length();
    const lenB = seg2.length();
    if (lenA < 1e-5 || lenB < 1e-5) return null;
    return Vector3.Dot(seg1, seg2) / (lenA * lenB);
}

/**
 * Measures index finger straightness using the index metacarpal -> proximal -> intermediate -> tip
 * chain so slight left/right hand tilt does not skew straightness, while bending either at the
 * knuckle or middle joint cleanly registers an air-tap.
 */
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
 * Hand-tracked switch clicking using the existing default WebXR hands (without modifying them):
 *  1. Direct Reach & Touch: when the extended index fingertip physically touches a switch,
 *     it highlights on hover and clicks automatically on contact.
 *  2. Far Point & Perfect Index-Finger Air-Tap: smoothly filters the hand pointer ray, highlights
 *     the aimed switch, and clicks ONLY on a clean, deliberate index-finger air-tap (never pinch,
 *     never accidental hand motion, never fist-closing).
 */
export class XRHandSwitchInteraction {
    private readonly handTracking: WebXRHandTracking | null;
    private readonly hands = new Map<string, WebXRHand>();
    private readonly rawRays = new Map<string, Ray>();
    private readonly smoothedRays = new Map<string, SmoothedRayState>();
    private readonly tapFrozen = new Set<string>();
    private readonly farDetectors = new Map<string, HandFarTouchDetector>();
    private readonly directTouchedKeys = new Map<string, string>();
    private readonly directPendingTouch = new Map<string, { key: string; frames: number }>();
    private readonly directCooldownUntil = new Map<string, number>();
    private readonly latchedTargets = new Map<string, ResolvedSwitchTarget>();
    private readonly wandVisuals = new Map<string, XRMagneticWandVisual>();
    private readonly activeCursorIds = new Set<string>();
    private addedObserver: Observer<WebXRHand> | null = null;
    private removedObserver: Observer<WebXRHand> | null = null;

    constructor(
        private readonly experience: WebXRDefaultExperience,
        private readonly viewer: WamGui3DPane,
        private readonly toggleControlIds: ReadonlySet<string>,
        private readonly extraTargets: readonly ExtraSwitchTarget[] = [],
        private readonly onActivate?: () => void,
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
     * Returns the distance to the closest switch/lamp candidate for `controllerId` (and whether a
     * tap or direct touch is currently active) so switches and knobs arbitrate fairly by distance.
     */
    getCandidateInfo(controllerId: string): { distance: number; locked: boolean } | null {
        if (!this.handTracking) return null;
        const hand = this.hands.get(controllerId) ?? this.handTracking.getHandByControllerId(controllerId);
        if (!hand) return null;
        this.hands.set(controllerId, hand);

        if (this.tapFrozen.has(controllerId) || this.directTouchedKeys.has(controllerId)) {
            return { distance: 0, locked: true };
        }

        const wrist = this.readJointPosition(hand, WebXRHandJoint.WRIST);
        const indexMetacarpal = this.readJointPosition(hand, WebXRHandJoint.INDEX_FINGER_METACARPAL);
        const indexProximal = this.readJointPosition(hand, WebXRHandJoint.INDEX_FINGER_PHALANX_PROXIMAL);
        const indexIntermediate = this.readJointPosition(hand, WebXRHandJoint.INDEX_FINGER_PHALANX_INTERMEDIATE);
        const indexTip = this.readJointPosition(hand, WebXRHandJoint.INDEX_FINGER_TIP);
        if (!wrist || !indexProximal || !indexTip) return null;

        const eye = this.experience.baseExperience.camera.position;
        const indexCurl = indexFingerCurlDot(wrist, indexMetacarpal, indexProximal, indexIntermediate, indexTip);
        if (indexCurl !== null && indexCurl >= DIRECT_TOUCH_MIN_INDEX_CURL) {
            const directHit = this.findDirectSwitchHit(indexTip, eye, this.directTouchedKeys.get(controllerId) ?? null);
            if (directHit) return { distance: directHit.distance, locked: directHit.touched };
        }

        const ray = this.peekPointerRay(controllerId, hand);
        const currentKey = this.latchedTargets.get(controllerId)?.key ?? null;
        const farHit = this.pickFarSwitchTargetWithDist(ray, currentKey);
        return farHit ? { distance: farHit.distance, locked: false } : null;
    }

    update(grabbingControllerIds?: ReadonlySet<string>): void {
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
        const eye = this.experience.baseExperience.camera.position;
        const seenCursorIds = new Set<string>();

        for (const [controllerId, hand] of this.hands) {
            const cursorId = `hand-switch:${controllerId}`;
            if (grabbingControllerIds?.has(controllerId)) {
                this.clearHand(controllerId);
                continue;
            }

            const wrist = this.readJointPosition(hand, WebXRHandJoint.WRIST);
            const middleProximal = this.readJointPosition(hand, WebXRHandJoint.MIDDLE_FINGER_PHALANX_PROXIMAL);
            const indexMetacarpal = this.readJointPosition(hand, WebXRHandJoint.INDEX_FINGER_METACARPAL);
            const indexProximal = this.readJointPosition(hand, WebXRHandJoint.INDEX_FINGER_PHALANX_PROXIMAL);
            const indexIntermediate = this.readJointPosition(hand, WebXRHandJoint.INDEX_FINGER_PHALANX_INTERMEDIATE);
            const indexTip = this.readJointPosition(hand, WebXRHandJoint.INDEX_FINGER_TIP);
            if (!wrist || !middleProximal || !indexProximal || !indexTip) {
                this.clearHand(controllerId);
                continue;
            }

            const indexCurl = indexFingerCurlDot(wrist, indexMetacarpal, indexProximal, indexIntermediate, indexTip);
            if (indexCurl === null) {
                this.clearHand(controllerId);
                continue;
            }

            // Mode 1: Direct Reach & Touch (only when index finger is extended so relaxed hands don't brush-click)
            const prevDirectKey = this.directTouchedKeys.get(controllerId) ?? null;
            const directHit = indexCurl >= DIRECT_TOUCH_MIN_INDEX_CURL
                ? this.findDirectSwitchHit(indexTip, eye, prevDirectKey)
                : null;
            if (directHit) {
                this.farDetectors.get(controllerId)?.reset();
                this.smoothedRays.delete(controllerId);
                this.tapFrozen.delete(controllerId);
                this.latchedTargets.delete(controllerId);
                this.wandVisuals.get(controllerId)?.hide();

                let isTouched = false;
                if (directHit.touched) {
                    if (prevDirectKey === directHit.target.key) {
                        isTouched = true;
                        this.directPendingTouch.delete(controllerId);
                    } else {
                        const pending = this.directPendingTouch.get(controllerId);
                        const frames = pending?.key === directHit.target.key ? pending.frames + 1 : 1;
                        if (frames >= DIRECT_TOUCH_CONFIRM_FRAMES) {
                            isTouched = true;
                            this.directPendingTouch.delete(controllerId);
                            const cooldownUntil = this.directCooldownUntil.get(controllerId) ?? 0;
                            if (now >= cooldownUntil) {
                                this.onActivate?.();
                                directHit.target.activate();
                                this.directCooldownUntil.set(controllerId, now + DIRECT_TOUCH_DEBOUNCE_MS);
                            }
                            this.directTouchedKeys.set(controllerId, directHit.target.key);
                        } else {
                            this.directPendingTouch.set(controllerId, { key: directHit.target.key, frames });
                        }
                    }
                } else {
                    this.directPendingTouch.delete(controllerId);
                    this.directTouchedKeys.delete(controllerId);
                }

                this.showCursor(cursorId, directHit.target, isTouched);
                seenCursorIds.add(cursorId);
                continue;
            }
            this.directPendingTouch.delete(controllerId);
            this.directTouchedKeys.delete(controllerId);

            // Mode 2: Smooth Far Point + Perfect Index-Finger Air-Tap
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

            const smoothedRay = this.getSmoothedPointerRay(controllerId, hand, this.tapFrozen.has(controllerId));
            const currentKey = this.latchedTargets.get(controllerId)?.key ?? null;
            const aimedTarget = this.pickFarSwitchTarget(smoothedRay, currentKey);
            if (aimedTarget && !this.tapFrozen.has(controllerId)) {
                this.latchedTargets.set(controllerId, aimedTarget);
            }

            let detector = this.farDetectors.get(controllerId);
            if (!detector) {
                detector = new HandFarTouchDetector();
                this.farDetectors.set(controllerId, detector);
            }
            const result = detector.update({
                aimedTargetKey: aimedTarget?.key ?? null,
                indexCurlDot: indexCurl,
                otherFingersAvgCurlDot: otherAvgCurl,
                thumbIndexRatio,
                timestampMs: now,
            });

            if (result.tapInProgress) {
                this.tapFrozen.add(controllerId);
            } else {
                this.tapFrozen.delete(controllerId);
            }

            if (result.clickedTargetKey) {
                const target = aimedTarget?.key === result.clickedTargetKey
                    ? aimedTarget
                    : this.latchedTargets.get(controllerId);
                if (target && target.key === result.clickedTargetKey) {
                    this.onActivate?.();
                    target.activate();
                }
            }

            const displayTarget = this.tapFrozen.has(controllerId) && this.latchedTargets.has(controllerId)
                ? this.latchedTargets.get(controllerId) ?? null
                : aimedTarget
                    ?? (result.activeTargetKey && this.latchedTargets.get(controllerId)?.key === result.activeTargetKey
                        ? this.latchedTargets.get(controllerId) ?? null
                        : null);

            if (displayTarget) {
                this.showCursor(cursorId, displayTarget, result.flashActive);
                let wand = this.wandVisuals.get(controllerId);
                if (!wand) {
                    wand = new XRMagneticWandVisual(this.viewer.scene, controllerId);
                    this.wandVisuals.set(controllerId, wand);
                }
                wand.update(
                    smoothedRay.origin,
                    smoothedRay.direction,
                    displayTarget.geometry.position,
                    displayTarget.geometry.normal,
                    result.flashActive,
                    now / 1000,
                );
                seenCursorIds.add(cursorId);
            } else {
                this.latchedTargets.delete(controllerId);
                this.wandVisuals.get(controllerId)?.hide();
                this.viewer.setControllerKnobCursor(cursorId, null);
            }
        }

        for (const cursorId of [...this.activeCursorIds]) {
            if (seenCursorIds.has(cursorId)) continue;
            this.viewer.setControllerKnobCursor(cursorId, null);
            this.activeCursorIds.delete(cursorId);
        }
    }

    reset(): void {
        for (const cursorId of [...this.activeCursorIds]) {
            this.viewer.setControllerKnobCursor(cursorId, null);
        }
        this.activeCursorIds.clear();
        this.directTouchedKeys.clear();
        this.directPendingTouch.clear();
        this.directCooldownUntil.clear();
        this.latchedTargets.clear();
        this.smoothedRays.clear();
        this.tapFrozen.clear();
        for (const detector of this.farDetectors.values()) detector.reset();
        this.farDetectors.clear();
        for (const wand of this.wandVisuals.values()) wand.hide();
        this.rawRays.clear();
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
        const cursorId = `hand-switch:${controllerId}`;
        this.viewer.setControllerKnobCursor(cursorId, null);
        this.activeCursorIds.delete(cursorId);
        this.directTouchedKeys.delete(controllerId);
        this.directPendingTouch.delete(controllerId);
        this.latchedTargets.delete(controllerId);
        this.smoothedRays.delete(controllerId);
        this.tapFrozen.delete(controllerId);
        this.wandVisuals.get(controllerId)?.hide();
        this.farDetectors.get(controllerId)?.reset();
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

    private showCursor(cursorId: string, target: ResolvedSwitchTarget, locked: boolean): void {
        const g = target.geometry;
        this.viewer.setControllerKnobCursor(cursorId, {
            position: g.position,
            normal: g.normal,
            up: g.up,
            width: g.width,
            height: g.height,
            radius: Math.max(g.width, g.height) / 2,
            shape: target.shape,
            snapped: true,
            locked,
        });
        this.activeCursorIds.add(cursorId);
    }

    private findDirectSwitchHit(
        tipPosition: Vector3,
        eye: Vector3,
        prevDirectKey: string | null,
    ): { target: ResolvedSwitchTarget; touched: boolean; distance: number } | null {
        let best: { target: ResolvedSwitchTarget; touched: boolean; distance: number } | null = null;

        const paneHit = this.viewer.findSwitchAtPoint(tipPosition, eye, this.toggleControlIds, prevDirectKey);
        if (paneHit) {
            best = {
                target: {
                    key: paneHit.key,
                    shape: paneHit.shape,
                    geometry: paneHit.geometry,
                    activate: () => this.viewer.activateControllerControl(paneHit.nodeId, paneHit.value),
                },
                touched: paneHit.touched,
                distance: paneHit.distance,
            };
        }

        for (const extra of this.extraTargets) {
            const dist = extra.getDistanceToPoint(tipPosition);
            if (dist === null || dist > DIRECT_TOUCH_HOVER_DIST) continue;
            const geometry = extra.getCursorGeometry();
            if (!geometry) continue;
            const touched = dist <= (prevDirectKey === extra.key ? DIRECT_TOUCH_HOLD_DIST : DIRECT_TOUCH_ENGAGE_DIST);
            if (
                !best
                || (touched !== best.touched && touched)
                || (touched === best.touched && dist < best.distance)
            ) {
                best = {
                    target: {
                        key: extra.key,
                        shape: extra.shape,
                        geometry,
                        activate: extra.activate,
                    },
                    touched,
                    distance: dist,
                };
            }
        }
        return best;
    }

    private pickFarSwitchTarget(ray: Ray, currentKey: string | null): ResolvedSwitchTarget | null {
        return this.pickFarSwitchTargetWithDist(ray, currentKey)?.target ?? null;
    }

    private pickFarSwitchTargetWithDist(
        ray: Ray,
        currentKey: string | null,
    ): { target: ResolvedSwitchTarget; distance: number } | null {
        const rayDir = ray.direction.clone().normalize();
        const distanceToRay = (targetPos: Vector3): number | null => {
            const toTarget = targetPos.subtract(ray.origin);
            const t = Vector3.Dot(toTarget, rayDir);
            if (t <= 0.02) return null;
            const closest = ray.origin.add(rayDir.scale(t));
            return Vector3.Distance(targetPos, closest);
        };

        let best: { target: ResolvedSwitchTarget; distance: number } | null = null;
        const paneHit = this.viewer.pickMagneticSwitchTarget(
            ray,
            this.toggleControlIds,
            currentKey,
            MAGNETIC_SNAP_RADIUS,
            MAGNETIC_STICKY_RADIUS,
        );
        if (paneHit) {
            best = {
                target: {
                    key: paneHit.key,
                    shape: paneHit.shape,
                    geometry: paneHit.geometry,
                    activate: () => this.viewer.activateControllerControl(paneHit.nodeId, paneHit.value),
                },
                distance: paneHit.distance,
            };
        }

        for (const extra of this.extraTargets) {
            const geometry = extra.getCursorGeometry();
            if (!geometry) continue;
            const dist = distanceToRay(geometry.position);
            if (dist === null) continue;
            const isCurrent = currentKey === extra.key;
            const maxRadius = isCurrent
                ? Math.max(MAGNETIC_STICKY_RADIUS, Math.max(geometry.width, geometry.height) * 0.75)
                : Math.max(MAGNETIC_SNAP_RADIUS, Math.max(geometry.width, geometry.height) * 0.6);
            if (dist > maxRadius) continue;
            if (!best || (isCurrent && dist <= maxRadius && best.distance >= dist * 0.65) || (!best && dist <= maxRadius) || (best && dist < best.distance * (best.target.key === currentKey ? 0.65 : 1))) {
                best = {
                    target: {
                        key: extra.key,
                        shape: extra.shape,
                        geometry,
                        activate: extra.activate,
                    },
                    distance: dist,
                };
            }
        }

        return best;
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
