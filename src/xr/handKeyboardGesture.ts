import type { Vec3Like } from "./handGripGesture.ts";

export interface DirectKeySample {
    note: number;
    /** Signed height of fingertip relative to the key's vertical center along key +Y (up). */
    dy: number;
    /** Unpressed half-height of the key. */
    halfY: number;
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

const PRESS_TOP_MARGIN = 0.004;    // Easy, responsive contact right at the key top face
const RELEASE_TOP_MARGIN = 0.012;  // Clean upward lift hysteresis
const ARM_ABOVE_MARGIN = 0.002;    // Must be clearly above the key top plane to arm
const COLLISION_LATERAL_PAD = 0.015;
const COLLISION_TOP_FINGER_RADIUS = 0.006;
const COLLISION_BOTTOM_FINGER_RADIUS = 0.008;
const COLLISION_MAX_PUSH = 0.16;

/**
 * Strict one-way top-down piano key tracker using continuous top-face crossing:
 *  - Tracks whether the fingertip was physically ABOVE the keyboard top surface (`armedAbove`)
 *    and its previous height (`prevDy`) across the entire key (front, center, and back).
 *  - A key ONLY activates when `armedAbove` is true, the fingertip is descending (not moving up),
 *    and crosses onto the upper face (`dy <= halfY + 4mm` and `dy >= 0`).
 *  - Approaching or rising from underneath at ANY point along the key can never hover or trigger.
 */
export class DirectTopDownKeyTracker {
    private armedAbove = false;
    private prevTipHeightAboveTop: number | null = null;
    private pressedNote: number | null = null;

    update(
        hit: DirectKeySample | null,
        tipHeightAboveKeyTop: number,
        handBelowKeyboard: boolean,
    ): DirectKeyResult {
        const prevHeight = this.prevTipHeightAboveTop;
        const movingUpward = prevHeight !== null && (tipHeightAboveKeyTop - prevHeight) > 0.0025;
        this.prevTipHeightAboveTop = tipHeightAboveKeyTop;

        if (handBelowKeyboard) {
            this.armedAbove = false;
            this.pressedNote = null;
            return { pressedNote: null, hoveredNote: null };
        }

        if (!hit) {
            this.pressedNote = null;
            if (tipHeightAboveKeyTop > ARM_ABOVE_MARGIN) {
                this.armedAbove = true;
            } else if (tipHeightAboveKeyTop < -ARM_ABOVE_MARGIN) {
                this.armedAbove = false;
            }
            return { pressedNote: null, hoveredNote: null };
        }

        // Currently sustaining a pressed key: hold until lifted above release margin
        if (this.pressedNote === hit.note) {
            if (hit.dy <= hit.halfY + RELEASE_TOP_MARGIN && hit.dy >= -hit.halfY * 0.6) {
                return { pressedNote: hit.note, hoveredNote: hit.note };
            }
            this.pressedNote = null;
            this.armedAbove = hit.dy > hit.halfY + ARM_ABOVE_MARGIN;
            return {
                pressedNote: null,
                hoveredNote: this.armedAbove ? hit.note : null,
            };
        }

        // Clearly above the key top surface -> arm from above and show blue hover
        if (hit.dy > hit.halfY + PRESS_TOP_MARGIN) {
            this.armedAbove = true;
            this.pressedNote = null;
            return { pressedNote: null, hoveredNote: hit.note };
        }

        // Inside the top press zone: ONLY activate if armed from above, on upper half (dy >= 0),
        // and not moving upward from underneath.
        if (this.armedAbove && hit.dy >= 0 && !movingUpward) {
            this.pressedNote = hit.note;
            return { pressedNote: hit.note, hoveredNote: hit.note };
        }

        // Below midline or approached from underneath -> disarm and never hover/trigger
        if (hit.dy < 0) {
            this.armedAbove = false;
        }
        this.pressedNote = null;
        return { pressedNote: null, hoveredNote: null };
    }

    getPressedNote(): number | null {
        return this.pressedNote;
    }

    reset(): void {
        this.armedAbove = false;
        this.prevTipHeightAboveTop = null;
        this.pressedNote = null;
    }
}

/**
 * Computes the world-space collision push-out vector that prevents a tracked hand from passing
 * through the keyboard keys from either above (stops on top of depressed keys) or underneath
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
            const topBarrier = volume.topY + COLLISION_TOP_FINGER_RADIUS;
            if (dy < topBarrier && dy > volume.bottomY - 0.12) {
                const pen = topBarrier - dy;
                if (pen > maxPush) maxPush = pen;
            }
        } else {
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

export interface AirPianoFingerFrame {
    aimedNote: number | null;
    /** Height of this fingertip relative to its own knuckle along keyboard +Y (meters). */
    tipRelY: number;
    isFullFist: boolean;
    isPinching?: boolean;
    timestampMs: number;
}

export interface AirPianoFingerResult {
    pressedNote: number | null;
    activeNote: number | null;
    dipInProgress: boolean;
}

const DIP_START_METERS = 0.007;
const DIP_PRESS_METERS = 0.015;
const DIP_RELEASE_METERS = 0.007;
const REST_HEIGHT_EMA = 0.10;
const TARGET_LATCH_MS = 240;

/**
 * Natural air-piano keystroke detector for a single finger at a distance:
 *  - Tracks fingertip vertical height relative to its own knuckle (`tipRelY`), so moving your
 *    whole hand up/down/left/right to aim never triggers false notes.
 *  - Dipping a finger downward by >= 1.5 cm plays & sustains its magnetically snapped key;
 *    lifting the finger back up releases the note immediately.
 *  - Works independently on all 10 fingers for effortless polyphonic chords from a distance.
 */
export class AirPianoFingerTracker {
    private restRelY: number | null = null;
    private pressedNote: number | null = null;
    private latchedNote: number | null = null;
    private latchedUntilMs = 0;

    update(frame: AirPianoFingerFrame): AirPianoFingerResult {
        const {
            aimedNote,
            tipRelY,
            isFullFist,
            isPinching = false,
            timestampMs,
        } = frame;

        if (this.restRelY === null) {
            this.restRelY = tipRelY;
        }

        const dip = this.restRelY - tipRelY;

        // Sustain held note until the finger lifts back up (or fist/pinch cancels)
        if (this.pressedNote !== null) {
            if (dip <= DIP_RELEASE_METERS || isFullFist || isPinching) {
                this.pressedNote = null;
                if (tipRelY > this.restRelY) this.restRelY = tipRelY;
            } else {
                return {
                    pressedNote: this.pressedNote,
                    activeNote: this.pressedNote,
                    dipInProgress: true,
                };
            }
        }

        if (aimedNote !== null) {
            if (aimedNote !== this.latchedNote) {
                this.latchedNote = aimedNote;
            }
            this.latchedUntilMs = timestampMs + TARGET_LATCH_MS;
        } else if (timestampMs > this.latchedUntilMs) {
            this.latchedNote = null;
        }

        const activeNote = aimedNote ?? this.latchedNote;

        // Gently adapt resting height when finger is raised or hovering steadily
        if (tipRelY > this.restRelY) {
            this.restRelY += (tipRelY - this.restRelY) * 0.35;
        } else if (dip < DIP_START_METERS) {
            this.restRelY += (tipRelY - this.restRelY) * REST_HEIGHT_EMA;
        }

        if (activeNote !== null && !isFullFist && !isPinching) {
            const updatedDip = this.restRelY - tipRelY;
            if (updatedDip >= DIP_PRESS_METERS) {
                this.pressedNote = activeNote;
                return {
                    pressedNote: this.pressedNote,
                    activeNote: this.pressedNote,
                    dipInProgress: true,
                };
            }
            return {
                pressedNote: null,
                activeNote,
                dipInProgress: updatedDip >= DIP_START_METERS,
            };
        }

        return {
            pressedNote: null,
            activeNote,
            dipInProgress: false,
        };
    }

    isHoldingNote(): boolean {
        return this.pressedNote !== null;
    }

    reset(): void {
        this.restRelY = null;
        this.pressedNote = null;
        this.latchedNote = null;
        this.latchedUntilMs = 0;
    }
}
