import { Vector3 } from "@babylonjs/core";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { WebXRDefaultExperience } from "@babylonjs/core/XR/webXRDefaultExperience";
import { WebXRFeatureName } from "@babylonjs/core/XR/webXRFeaturesManager";
import { WebXRHandJoint } from "@babylonjs/core/XR/features/WebXRHandTracking";
import type { WebXRHand, WebXRHandTracking } from "@babylonjs/core/XR/features/WebXRHandTracking";
import {
    classifyGripOpening,
    evaluateHandGrip,
    type FingerJointPositions,
} from "./handGripGesture.ts";

export {
    classifyGripOpening,
    evaluateHandGrip,
    isHandGripping,
    type FingerJointPositions,
    type HandGripEvaluation,
    type HandGripSample,
    type Vec3Like,
} from "./handGripGesture.ts";

export interface HandGripPose {
    position: Vector3;
    yaw: number;
}

const GRIP_FINGER_JOINTS: ReadonlyArray<{ proximal: WebXRHandJoint; tip: WebXRHandJoint }> = [
    { proximal: WebXRHandJoint.INDEX_FINGER_PHALANX_PROXIMAL, tip: WebXRHandJoint.INDEX_FINGER_TIP },
    { proximal: WebXRHandJoint.MIDDLE_FINGER_PHALANX_PROXIMAL, tip: WebXRHandJoint.MIDDLE_FINGER_TIP },
    { proximal: WebXRHandJoint.RING_FINGER_PHALANX_PROXIMAL, tip: WebXRHandJoint.RING_FINGER_TIP },
    { proximal: WebXRHandJoint.PINKY_FINGER_PHALANX_PROXIMAL, tip: WebXRHandJoint.PINKY_FINGER_TIP },
];

const GRIP_CONFIRM_FRAMES = 4;
const GRIP_SMOOTH_ALPHA = 0.5;

interface PreviousGripMetrics {
    avgCurlDot: number;
    avgTipToPalmRatio: number;
    baselineCurlDot: number;
    baselineTipToPalmRatio: number;
}

/**
 * Detects closed-hand grip (fist) poses from the existing default WebXR hand tracking feature
 * without modifying or replacing Babylon's default hand meshes.
 */
export class XRHandGripInteraction {
    private readonly handTracking: WebXRHandTracking | null;
    private readonly hands = new Map<string, WebXRHand>();
    private readonly grippingHands = new Set<string>();
    private readonly gripConfirmCounts = new Map<string, number>();
    private readonly prevMetrics = new Map<string, PreviousGripMetrics>();
    private readonly smoothedPoses = new Map<string, HandGripPose>();
    private addedObserver: Observer<WebXRHand> | null = null;
    private removedObserver: Observer<WebXRHand> | null = null;

    constructor(experience: WebXRDefaultExperience) {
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
                this.clearHandState(controllerId);
            });
        }
    }

    /** True when the given XR controller ID is a tracked hand. */
    isHandController(controllerId: string): boolean {
        if (this.hands.has(controllerId)) return true;
        const hand = this.handTracking?.getHandByControllerId(controllerId);
        if (hand) {
            this.hands.set(controllerId, hand);
            return true;
        }
        return false;
    }

    /**
     * Returns the smoothed palm position and yaw while the hand is holding a tight closed grip
     * (fist), freezes the pose on the first sign of loosening, and releases immediately as soon
     * as the fingers begin opening.
     */
    getHandGripPose(controllerId: string): HandGripPose | null {
        const hand = this.hands.get(controllerId) ?? this.handTracking?.getHandByControllerId(controllerId) ?? null;
        if (!hand) {
            this.clearHandState(controllerId);
            return null;
        }
        this.hands.set(controllerId, hand);

        const wrist = this.readJointPosition(hand, WebXRHandJoint.WRIST);
        const palm = this.readJointPosition(hand, WebXRHandJoint.MIDDLE_FINGER_METACARPAL);
        const middleProximal = this.readJointPosition(hand, WebXRHandJoint.MIDDLE_FINGER_PHALANX_PROXIMAL);
        if (!wrist || !palm || !middleProximal) {
            this.clearHandState(controllerId);
            return null;
        }

        const fingers: FingerJointPositions[] = [];
        for (const joints of GRIP_FINGER_JOINTS) {
            const proximal = this.readJointPosition(hand, joints.proximal);
            const tip = this.readJointPosition(hand, joints.tip);
            if (!proximal || !tip) {
                this.clearHandState(controllerId);
                return null;
            }
            fingers.push({ proximal, tip });
        }

        const wasGripping = this.grippingHands.has(controllerId);
        const evaluation = evaluateHandGrip({ wrist, palm, middleProximal, fingers }, wasGripping);
        if (!evaluation.gripping) {
            this.clearHandState(controllerId);
            return null;
        }

        const prevMetrics = this.prevMetrics.get(controllerId);
        const prevPose = this.smoothedPoses.get(controllerId);

        if (wasGripping && prevMetrics) {
            const baselineCurlDot = Math.min(prevMetrics.baselineCurlDot, evaluation.avgCurlDot);
            const baselineTipToPalmRatio = Math.min(prevMetrics.baselineTipToPalmRatio, evaluation.avgTipToPalmRatio);
            const openingState = classifyGripOpening(
                prevMetrics.avgCurlDot,
                prevMetrics.avgTipToPalmRatio,
                evaluation.avgCurlDot,
                evaluation.avgTipToPalmRatio,
                baselineCurlDot,
                baselineTipToPalmRatio,
            );
            if (openingState === "release") {
                this.clearHandState(controllerId);
                return null;
            }
            this.prevMetrics.set(controllerId, {
                avgCurlDot: evaluation.avgCurlDot,
                avgTipToPalmRatio: evaluation.avgTipToPalmRatio,
                baselineCurlDot,
                baselineTipToPalmRatio,
            });
            if (openingState === "freeze" && prevPose) {
                return { position: prevPose.position.clone(), yaw: prevPose.yaw };
            }
        } else {
            this.prevMetrics.set(controllerId, {
                avgCurlDot: evaluation.avgCurlDot,
                avgTipToPalmRatio: evaluation.avgTipToPalmRatio,
                baselineCurlDot: evaluation.avgCurlDot,
                baselineTipToPalmRatio: evaluation.avgTipToPalmRatio,
            });
            if (!wasGripping) {
                const count = (this.gripConfirmCounts.get(controllerId) ?? 0) + 1;
                this.gripConfirmCounts.set(controllerId, count);
                if (count < GRIP_CONFIRM_FRAMES) return null;
                this.grippingHands.add(controllerId);
            }
        }

        const dirX = middleProximal.x - wrist.x;
        const dirZ = middleProximal.z - wrist.z;
        const rawYaw = dirX * dirX + dirZ * dirZ > 1e-6
            ? Math.atan2(dirX, dirZ)
            : (prevPose?.yaw ?? 0);

        let pose: HandGripPose;
        if (prevPose) {
            const position = Vector3.Lerp(prevPose.position, palm, GRIP_SMOOTH_ALPHA);
            const yawDiff = Math.atan2(Math.sin(rawYaw - prevPose.yaw), Math.cos(rawYaw - prevPose.yaw));
            pose = { position, yaw: prevPose.yaw + yawDiff * GRIP_SMOOTH_ALPHA };
        } else {
            pose = { position: palm.clone(), yaw: rawYaw };
        }
        this.smoothedPoses.set(controllerId, pose);
        return { position: pose.position.clone(), yaw: pose.yaw };
    }

    reset(): void {
        this.grippingHands.clear();
        this.gripConfirmCounts.clear();
        this.prevMetrics.clear();
        this.smoothedPoses.clear();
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

    private clearHandState(controllerId: string): void {
        this.grippingHands.delete(controllerId);
        this.gripConfirmCounts.delete(controllerId);
        this.prevMetrics.delete(controllerId);
        this.smoothedPoses.delete(controllerId);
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
