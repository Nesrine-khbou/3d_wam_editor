import type { Vec3Like } from "./handGripGesture.ts";

export interface KnobGatherSample {
    thumbIndexRatio: number;
    thumbMiddleRatio: number;
    indexMiddleRatio: number;
}

export interface KnobRotationFrame {
    targetNodeId: string | null;
    currentValue: number;
    fingersGathered: boolean;
    rollVector: Vec3Like;
    rollAxis: Vec3Like;
}

export interface KnobRotationResult {
    activeNodeId: string | null;
    locked: boolean;
    nextValue: number | null;
    deltaAngle: number;
}

// Strict "perfect finger circle" thresholds (thumb + index + middle tips tightly gathered)
export const KNOB_GATHER_ENGAGE_THUMB_INDEX = 0.34;
export const KNOB_GATHER_HOLD_THUMB_INDEX = 0.42;
export const KNOB_GATHER_ENGAGE_THUMB_MIDDLE = 0.42;
export const KNOB_GATHER_HOLD_THUMB_MIDDLE = 0.52;
export const KNOB_GATHER_ENGAGE_INDEX_MIDDLE = 0.38;
export const KNOB_GATHER_HOLD_INDEX_MIDDLE = 0.48;

const GATHER_CONFIRM_FRAMES = 4;
const STEP_DEADZONE_RAD = 0.003;
const FULL_SWEEP_RADIANS = Math.PI * 0.70; // ~126° wrist twist = full 0..1 knob sweep

function cloneVec3(v: Vec3Like): Vec3Like {
    return { x: v.x, y: v.y, z: v.z };
}

function projectOntoPlane(v: Vec3Like, unitAxis: Vec3Like): Vec3Like | null {
    const d = v.x * unitAxis.x + v.y * unitAxis.y + v.z * unitAxis.z;
    const px = v.x - unitAxis.x * d;
    const py = v.y - unitAxis.y * d;
    const pz = v.z - unitAxis.z * d;
    const len = Math.hypot(px, py, pz);
    if (len < 1e-4) return null;
    return { x: px / len, y: py / len, z: pz / len };
}

/**
 * Signed rotation angle (radians) from `prevVec` to `nextVec` around `axis` in Babylon's
 * left-handed coordinate system: positive = clockwise when looking along `axis` (toward the knob).
 */
export function computeSignedRollAngle(prevVec: Vec3Like, nextVec: Vec3Like, axis: Vec3Like): number {
    const axisLen = Math.hypot(axis.x, axis.y, axis.z);
    if (axisLen < 1e-5) return 0;
    const unitAxis: Vec3Like = { x: axis.x / axisLen, y: axis.y / axisLen, z: axis.z / axisLen };
    const a = projectOntoPlane(prevVec, unitAxis);
    const b = projectOntoPlane(nextVec, unitAxis);
    if (!a || !b) return 0;

    const dot = Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y + a.z * b.z));
    const cx = a.y * b.z - a.z * b.y;
    const cy = a.z * b.x - a.x * b.z;
    const cz = a.x * b.y - a.y * b.x;
    const sin = cx * unitAxis.x + cy * unitAxis.y + cz * unitAxis.z;
    // Left-handed (Babylon): negate so clockwise looking along +axis is positive.
    return -Math.atan2(sin, dot);
}

/**
 * Evaluates whether thumb, index, and middle fingertips are tightly gathered into a clean circle
 * (like actually gripping a physical rotary knob) rather than half-open or relaxed.
 */
export function areFingersGatheredForKnob(sample: KnobGatherSample, wasGathered: boolean): boolean {
    const { thumbIndexRatio, thumbMiddleRatio, indexMiddleRatio } = sample;
    if (
        !Number.isFinite(thumbIndexRatio) || thumbIndexRatio < 0
        || !Number.isFinite(thumbMiddleRatio) || thumbMiddleRatio < 0
        || !Number.isFinite(indexMiddleRatio) || indexMiddleRatio < 0
    ) {
        return false;
    }
    const maxThumbIndex = wasGathered ? KNOB_GATHER_HOLD_THUMB_INDEX : KNOB_GATHER_ENGAGE_THUMB_INDEX;
    const maxThumbMiddle = wasGathered ? KNOB_GATHER_HOLD_THUMB_MIDDLE : KNOB_GATHER_ENGAGE_THUMB_MIDDLE;
    const maxIndexMiddle = wasGathered ? KNOB_GATHER_HOLD_INDEX_MIDDLE : KNOB_GATHER_ENGAGE_INDEX_MIDDLE;
    return (
        thumbIndexRatio <= maxThumbIndex
        && thumbMiddleRatio <= maxThumbMiddle
        && indexMiddleRatio <= maxIndexMiddle
    );
}

/**
 * State machine for turning a magnetically snapped rotary knob by gathering your fingers in a
 * tight circle (like holding a real knob) and twisting your hand/wrist clockwise or counter-clockwise.
 */
export class HandKnobRotationTracker {
    private activeNodeId: string | null = null;
    private locked = false;
    private lockedValue = 0;
    private gatherFrames = 0;
    private lockedAxis: Vec3Like | null = null;
    private prevRollVector: Vec3Like | null = null;

    update(frame: KnobRotationFrame): KnobRotationResult {
        const { targetNodeId, currentValue, fingersGathered, rollVector, rollAxis } = frame;

        if (!this.locked) {
            if (targetNodeId === null) {
                this.reset();
                return { activeNodeId: null, locked: false, nextValue: null, deltaAngle: 0 };
            }
            if (targetNodeId !== this.activeNodeId) {
                this.activeNodeId = targetNodeId;
                this.gatherFrames = 0;
                this.prevRollVector = cloneVec3(rollVector);
            }
            if (fingersGathered) {
                this.gatherFrames += 1;
                if (this.gatherFrames >= GATHER_CONFIRM_FRAMES) {
                    this.locked = true;
                    this.lockedValue = currentValue;
                    this.lockedAxis = cloneVec3(rollAxis);
                    this.prevRollVector = cloneVec3(rollVector);
                    return { activeNodeId: this.activeNodeId, locked: true, nextValue: null, deltaAngle: 0 };
                }
            } else {
                this.gatherFrames = 0;
            }
            this.prevRollVector = cloneVec3(rollVector);
            return { activeNodeId: this.activeNodeId, locked: false, nextValue: null, deltaAngle: 0 };
        }

        // Currently locked onto the knob: release immediately when fingers open out of the circle
        if (!fingersGathered) {
            this.locked = false;
            this.gatherFrames = 0;
            this.lockedAxis = null;
            this.prevRollVector = cloneVec3(rollVector);
            if (targetNodeId === null) {
                this.reset();
                return { activeNodeId: null, locked: false, nextValue: null, deltaAngle: 0 };
            }
            this.activeNodeId = targetNodeId;
            return { activeNodeId: this.activeNodeId, locked: false, nextValue: null, deltaAngle: 0 };
        }

        // Locked & twisting: measure wrist/hand roll around the frozen lock axis
        const axis = this.lockedAxis ?? rollAxis;
        const deltaAngle = this.prevRollVector
            ? computeSignedRollAngle(this.prevRollVector, rollVector, axis)
            : 0;
        this.prevRollVector = cloneVec3(rollVector);

        if (Math.abs(deltaAngle) > STEP_DEADZONE_RAD) {
            this.lockedValue = Math.max(0, Math.min(1, this.lockedValue + deltaAngle / FULL_SWEEP_RADIANS));
            return {
                activeNodeId: this.activeNodeId,
                locked: true,
                nextValue: this.lockedValue,
                deltaAngle,
            };
        }

        return {
            activeNodeId: this.activeNodeId,
            locked: true,
            nextValue: null,
            deltaAngle: 0,
        };
    }

    isLocked(): boolean {
        return this.locked;
    }

    getActiveNodeId(): string | null {
        return this.activeNodeId;
    }

    reset(): void {
        this.activeNodeId = null;
        this.locked = false;
        this.lockedValue = 0;
        this.gatherFrames = 0;
        this.lockedAxis = null;
        this.prevRollVector = null;
    }
}
