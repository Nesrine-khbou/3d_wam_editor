import type { Vec3Like } from "./handGripGesture.ts";

export interface DirectKeyHitSample {
    note: number;
    dy: number;
    halfY: number;
    pressed: boolean;
}

export interface DirectKeyResult {
    pressedNote: number | null;
    hoveredNote: number | null;
}

export interface KeyboardCollisionVolume {
    center: Vec3Like;
    xAxis: Vec3Like;
    yAxis: Vec3Like;
    zAxis: Vec3Like;
    halfX: number;
    topY: number;
    bottomY: number;
    halfZ: number;
}

const DIRECT_PRESS_CONFIRM_FRAMES = 2;
const COLLISION_LATERAL_PAD = 0.015;
const COLLISION_TOP_FINGER_RADIUS = 0.006;
const COLLISION_BOTTOM_FINGER_RADIUS = 0.008;
const COLLISION_MAX_PUSH = 0.16;

/**
 * Enforces strict one-way top-down piano key pressing for a single fingertip:
 *  - A key can ONLY activate if the fingertip approached from ABOVE the key's top surface
 *    (`armedAbove === true`) and pressed downward onto it.
 *  - Approaching or touching from underneath sets `armedAbove = false` and NEVER activates
 *    or hovers a key until the fingertip moves back above the keyboard.
 */
export class DirectKeyPressTracker {
    private armedAbove = true;
    private pressedNote: number | null = null;
    private pendingNote: number | null = null;
    private pendingFrames = 0;

    update(hit: DirectKeyHitSample | null, handApproachedFromBelow: boolean): DirectKeyResult {
        if (handApproachedFromBelow) {
            this.armedAbove = false;
            this.pressedNote = null;
            this.pendingNote = null;
            this.pendingFrames = 0;
            return { pressedNote: null, hoveredNote: null };
        }

        if (!hit) {
            this.pressedNote = null;
            this.pendingNote = null;
            this.pendingFrames = 0;
            this.armedAbove = true;
            return { pressedNote: null, hoveredNote: null };
        }

        // Currently holding this key: sustain until lifted above hysteresis threshold
        if (this.pressedNote === hit.note) {
            if (hit.pressed) {
                return { pressedNote: hit.note, hoveredNote: hit.note };
            }
            this.pressedNote = null;
            this.pendingNote = null;
            this.pendingFrames = 0;
            this.armedAbove = true;
            return { pressedNote: null, hoveredNote: hit.note };
        }

        // Above the key top surface -> arm top-down press and show hover
        if (!hit.pressed && hit.dy > hit.halfY) {
            this.armedAbove = true;
            this.pressedNote = null;
            this.pendingNote = null;
            this.pendingFrames = 0;
            return { pressedNote: null, hoveredNote: hit.note };
        }

        // Inside the press zone: ONLY allow activation if fingertip entered from ABOVE
        if (hit.pressed && this.armedAbove) {
            if (this.pendingNote === hit.note) {
                this.pendingFrames += 1;
            } else {
                this.pendingNote = hit.note;
                this.pendingFrames = 1;
            }
            if (this.pendingFrames >= DIRECT_PRESS_CONFIRM_FRAMES) {
                this.pressedNote = hit.note;
                this.pendingNote = null;
                this.pendingFrames = 0;
                return { pressedNote: hit.note, hoveredNote: hit.note };
            }
            return { pressedNote: null, hoveredNote: hit.note };
        }

        // Entered press zone without approaching from above -> never trigger
        this.pressedNote = null;
        this.pendingNote = null;
        this.pendingFrames = 0;
        return { pressedNote: null, hoveredNote: null };
    }

    getPressedNote(): number | null {
        return this.pressedNote;
    }

    reset(): void {
        this.armedAbove = true;
        this.pressedNote = null;
        this.pendingNote = null;
        this.pendingFrames = 0;
    }
}

/**
 * Computes the world-space collision push-out vector that prevents a tracked hand from passing
 * through the keyboard keys from either above (stops on top of pressed keys) or underneath
 * (stops against the keyboard underside).
 */
export function computeHandKeyboardCollisionOffset(
    jointPositions: readonly Vec3Like[],
    volume: KeyboardCollisionVolume,
    approachedFromBelow: boolean,
): Vec3Like {
    let maxPush = 0;
    const maxX = volume.halfX + COLLISION_LATERAL_PAD;
    const maxZ = volume.halfZ + COLLISION_LATERAL_PAD;

    for (const pos of jointPositions) {
        const rx = pos.x - volume.center.x;
        const ry = pos.y - volume.center.y;
        const rz = pos.z - volume.center.z;
        const dx = rx * volume.xAxis.x + ry * volume.xAxis.y + rz * volume.xAxis.z;
        const dz = rx * volume.zAxis.x + ry * volume.zAxis.y + rz * volume.zAxis.z;
        if (Math.abs(dx) > maxX || Math.abs(dz) > maxZ) continue;

        const dy = rx * volume.yAxis.x + ry * volume.yAxis.y + rz * volume.yAxis.z;
        if (!approachedFromBelow) {
            // Approaching from above: push hand UP so joints cannot sink below pressed-key surface
            const topBarrier = volume.topY + COLLISION_TOP_FINGER_RADIUS;
            if (dy < topBarrier && dy > volume.bottomY - 0.12) {
                const pen = topBarrier - dy;
                if (pen > maxPush) maxPush = pen;
            }
        } else {
            // Approaching from underneath: push hand DOWN so joints cannot poke through underside
            const bottomBarrier = volume.bottomY - COLLISION_BOTTOM_FINGER_RADIUS;
            if (dy > bottomBarrier && dy < volume.topY + 0.12) {
                const pen = dy - bottomBarrier;
                if (pen > maxPush) maxPush = pen;
            }
        }
    }

    if (maxPush <= 1e-4) return { x: 0, y: 0, z: 0 };
    const signedPush = Math.min(maxPush, COLLISION_MAX_PUSH) * (approachedFromBelow ? -1 : 1);
    return {
        x: volume.yAxis.x * signedPush,
        y: volume.yAxis.y * signedPush,
        z: volume.yAxis.z * signedPush,
    };
}

export interface FarKeyFrame {
    aimedNote: number | null;
    indexCurlDot: number;
    otherFingersAvgCurlDot: number;
    thumbIndexRatio?: number;
    timestampMs: number;
}

export interface FarKeyResult {
    pressedNote: number | null;
    activeNote: number | null;
    pressInProgress: boolean;
}

const POINT_STRAIGHT_MIN_CURL = 0.50;
const POINT_STABLE_MS = 40;
const PRESS_START_DROP = 0.08;
const PRESS_DOWN_MAX_CURL = 0.48;
const PRESS_MIN_TOTAL_DROP = 0.18;
const RELEASE_UP_MIN_CURL = 0.54;
const MAX_OTHER_FINGER_DROP = 0.34;
const PINCH_EXCLUSION_RATIO = 0.28;
const TARGET_LATCH_MS = 260;

/**
 * Pure state machine for playing and sustaining a magnetically snapped keyboard key from afar
 * using a natural index-finger press-and-hold (not pinch, not fist):
 *  1. Point at a key with index finger extended (>= 0.50) to arm.
 *  2. Press index finger down (<= 0.48, drop >= 0.18) -> note plays and sustains while held.
 *  3. Lift index finger back up (>= 0.54) -> note releases immediately.
 */
export class HandFarKeyDetector {
    private straightSinceMs: number | null = null;
    private armed = false;
    private armedPeakCurl = -1;
    private armedOtherFingers = 0;
    private pressedNote: number | null = null;
    private latchedNote: number | null = null;
    private latchedUntilMs = 0;

    update(frame: FarKeyFrame): FarKeyResult {
        const {
            aimedNote,
            indexCurlDot,
            otherFingersAvgCurlDot,
            thumbIndexRatio,
            timestampMs,
        } = frame;

        const isPinching = typeof thumbIndexRatio === "number" && thumbIndexRatio < PINCH_EXCLUSION_RATIO;

        // While sustaining a pressed note, hold until the user lifts their index finger or closes into a fist/pinch
        if (this.pressedNote !== null) {
            const otherDrop = this.armedOtherFingers - otherFingersAvgCurlDot;
            if (indexCurlDot >= RELEASE_UP_MIN_CURL || isPinching || otherDrop > MAX_OTHER_FINGER_DROP + 0.15) {
                this.pressedNote = null;
                this.armed = false;
                this.straightSinceMs = indexCurlDot >= POINT_STRAIGHT_MIN_CURL ? timestampMs : null;
            } else {
                return {
                    pressedNote: this.pressedNote,
                    activeNote: this.pressedNote,
                    pressInProgress: true,
                };
            }
        }

        if (aimedNote !== null) {
            if (aimedNote !== this.latchedNote) {
                this.straightSinceMs = null;
                this.armed = false;
            }
            this.latchedNote = aimedNote;
            this.latchedUntilMs = timestampMs + TARGET_LATCH_MS;
        } else if (timestampMs > this.latchedUntilMs) {
            this.latchedNote = null;
            this.straightSinceMs = null;
            this.armed = false;
        }

        const activeNote = aimedNote ?? this.latchedNote;
        let pressInProgress = false;

        if (activeNote !== null && !isPinching) {
            const dropFromPeak = this.armed ? this.armedPeakCurl - indexCurlDot : 0;
            if (indexCurlDot >= POINT_STRAIGHT_MIN_CURL && dropFromPeak < PRESS_START_DROP) {
                if (this.straightSinceMs === null) {
                    this.straightSinceMs = timestampMs;
                }
                if (timestampMs - this.straightSinceMs >= POINT_STABLE_MS) {
                    this.armed = true;
                    this.armedPeakCurl = Math.max(this.armedPeakCurl, indexCurlDot);
                    this.armedOtherFingers = otherFingersAvgCurlDot;
                }
            } else if (this.armed) {
                const otherDrop = this.armedOtherFingers - otherFingersAvgCurlDot;
                if (otherDrop > MAX_OTHER_FINGER_DROP) {
                    this.armed = false;
                    this.straightSinceMs = null;
                } else {
                    if (dropFromPeak >= PRESS_START_DROP) {
                        pressInProgress = true;
                    }
                    if (indexCurlDot <= PRESS_DOWN_MAX_CURL && dropFromPeak >= PRESS_MIN_TOTAL_DROP) {
                        this.pressedNote = activeNote;
                        return {
                            pressedNote: this.pressedNote,
                            activeNote: this.pressedNote,
                            pressInProgress: true,
                        };
                    }
                }
            } else {
                this.straightSinceMs = null;
            }
        } else if (isPinching) {
            this.armed = false;
            this.straightSinceMs = null;
        }

        return {
            pressedNote: null,
            activeNote,
            pressInProgress,
        };
    }

    isHoldingNote(): boolean {
        return this.pressedNote !== null;
    }

    getActiveNote(): number | null {
        return this.pressedNote ?? this.latchedNote;
    }

    reset(): void {
        this.straightSinceMs = null;
        this.armed = false;
        this.armedPeakCurl = -1;
        this.armedOtherFingers = 0;
        this.pressedNote = null;
        this.latchedNote = null;
        this.latchedUntilMs = 0;
    }
}
