import type { Vec3Like } from "./handGripGesture.ts";

export interface SliderMoveFrame {
    targetNodeId: string | null;
    currentValue: number;
    pinching: boolean;
    handPosition: Vec3Like;
    travelVector?: Vec3Like;
    rightVector?: Vec3Like;
    upVector?: Vec3Like;
}

export interface SliderMoveResult {
    activeNodeId: string | null;
    locked: boolean;
    nextValue: number | null;
}

export const SLIDER_PINCH_ENGAGE_RATIO = 0.30;
export const SLIDER_PINCH_HOLD_RATIO = 0.44;

const PINCH_CONFIRM_FRAMES = 3;
const MOVE_DEADZONE_METERS = 0.0004;
const SLIDER_HAND_GAIN = 1.5;
const DISPLAY_SWEEP_METERS = 0.25;

function cloneVec3(v: Vec3Like): Vec3Like {
    return { x: v.x, y: v.y, z: v.z };
}

/**
 * Evaluates whether index and thumb fingertips are pinched together to hold a slider or
 * value display (e.g. Voices screen), with hysteresis so slight finger movement doesn't drop hold.
 */
export function isPinchingForSlider(thumbIndexRatio: number, wasPinching: boolean): boolean {
    if (!Number.isFinite(thumbIndexRatio) || thumbIndexRatio < 0) return false;
    return thumbIndexRatio <= (wasPinching ? SLIDER_PINCH_HOLD_RATIO : SLIDER_PINCH_ENGAGE_RATIO);
}

/**
 * Pure state machine for holding a magnetically snapped slider (up/down) or value display
 * (up/down or left/right) by pinching index + thumb and moving your hand.
 */
export class HandSliderTracker {
    private activeNodeId: string | null = null;
    private locked = false;
    private lockedValue = 0;
    private pinchFrames = 0;
    private lockedTravel: Vec3Like | null = null;
    private lockedRight: Vec3Like | null = null;
    private lockedUp: Vec3Like | null = null;
    private prevHandPosition: Vec3Like | null = null;

    update(frame: SliderMoveFrame): SliderMoveResult {
        const {
            targetNodeId,
            currentValue,
            pinching,
            handPosition,
            travelVector,
            rightVector,
            upVector,
        } = frame;

        if (!this.locked) {
            if (targetNodeId === null) {
                this.reset();
                return { activeNodeId: null, locked: false, nextValue: null };
            }
            if (targetNodeId !== this.activeNodeId) {
                this.activeNodeId = targetNodeId;
                this.pinchFrames = 0;
                this.prevHandPosition = cloneVec3(handPosition);
            }
            if (pinching) {
                this.pinchFrames += 1;
                if (this.pinchFrames >= PINCH_CONFIRM_FRAMES) {
                    this.locked = true;
                    this.lockedValue = currentValue;
                    this.lockedTravel = travelVector ? cloneVec3(travelVector) : null;
                    this.lockedRight = rightVector ? cloneVec3(rightVector) : null;
                    this.lockedUp = upVector ? cloneVec3(upVector) : null;
                    this.prevHandPosition = cloneVec3(handPosition);
                    return { activeNodeId: this.activeNodeId, locked: true, nextValue: null };
                }
            } else {
                this.pinchFrames = 0;
            }
            this.prevHandPosition = cloneVec3(handPosition);
            return { activeNodeId: this.activeNodeId, locked: false, nextValue: null };
        }

        // Release immediately when pinch opens
        if (!pinching) {
            this.locked = false;
            this.pinchFrames = 0;
            this.lockedTravel = null;
            this.lockedRight = null;
            this.lockedUp = null;
            this.prevHandPosition = cloneVec3(handPosition);
            if (targetNodeId === null) {
                this.reset();
                return { activeNodeId: null, locked: false, nextValue: null };
            }
            this.activeNodeId = targetNodeId;
            return { activeNodeId: this.activeNodeId, locked: false, nextValue: null };
        }

        if (!this.prevHandPosition) {
            this.prevHandPosition = cloneVec3(handPosition);
            return { activeNodeId: this.activeNodeId, locked: true, nextValue: null };
        }

        const dx = handPosition.x - this.prevHandPosition.x;
        const dy = handPosition.y - this.prevHandPosition.y;
        const dz = handPosition.z - this.prevHandPosition.z;
        this.prevHandPosition = cloneVec3(handPosition);

        // Mode A: 2D value display (left/right or up/down)
        const right = this.lockedRight ?? rightVector ?? null;
        const up = this.lockedUp ?? upVector ?? null;
        if (right && up) {
            const movedX = dx * right.x + dy * right.y + dz * right.z;
            const movedY = dx * up.x + dy * up.y + dz * up.z;
            const moved = Math.abs(movedX) >= Math.abs(movedY) ? movedX : movedY;
            if (Math.abs(moved) > MOVE_DEADZONE_METERS) {
                this.lockedValue = Math.max(0, Math.min(1, this.lockedValue + moved / DISPLAY_SWEEP_METERS));
                return {
                    activeNodeId: this.activeNodeId,
                    locked: true,
                    nextValue: this.lockedValue,
                };
            }
            return { activeNodeId: this.activeNodeId, locked: true, nextValue: null };
        }

        // Mode B: 1D slider (up/down along travel axis)
        const travel = this.lockedTravel ?? travelVector ?? null;
        if (travel) {
            const travelLen = Math.hypot(travel.x, travel.y, travel.z);
            if (travelLen > 1e-5) {
                const moved = (dx * travel.x + dy * travel.y + dz * travel.z) / travelLen;
                if (Math.abs(moved) > MOVE_DEADZONE_METERS) {
                    this.lockedValue = Math.max(0, Math.min(1, this.lockedValue + (moved / travelLen) * SLIDER_HAND_GAIN));
                    return {
                        activeNodeId: this.activeNodeId,
                        locked: true,
                        nextValue: this.lockedValue,
                    };
                }
            }
        }

        return {
            activeNodeId: this.activeNodeId,
            locked: true,
            nextValue: null,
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
        this.pinchFrames = 0;
        this.lockedTravel = null;
        this.lockedRight = null;
        this.lockedUp = null;
        this.prevHandPosition = null;
    }
}
