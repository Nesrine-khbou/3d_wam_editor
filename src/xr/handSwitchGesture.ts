export interface FarTouchFrame {
    aimedTargetKey: string | null;
    indexCurlDot: number;
    otherFingersAvgCurlDot: number;
    thumbIndexRatio?: number;
    timestampMs: number;
}

export interface FarTouchResult {
    clickedTargetKey: string | null;
    activeTargetKey: string | null;
    flashActive: boolean;
    tapInProgress: boolean;
}

const CLICK_COOLDOWN_MS = 360;
const FLASH_DURATION_MS = 180;
const TARGET_LATCH_MS = 320;

// Balanced index-finger air-tap parameters: natural downward tap clicks reliably,
// while accidental hand motion, slight relaxation, pinch, and fist-closing do not.
const POINT_STRAIGHT_MIN_CURL = 0.68;
const POINT_STABLE_MS = 90;
const TAP_START_DROP = 0.10;
const TAP_DOWN_MAX_CURL = 0.42;
const TAP_MIN_TOTAL_DROP = 0.30;
const TAP_MAX_DURATION_MS = 480;
const TAP_REARM_INDEX_CURL = 0.62;
const TAP_MAX_OTHER_FINGER_DROP = 0.22;
const PINCH_EXCLUSION_RATIO = 0.32;

/**
 * Pure state machine for far-pointing switch clicks requiring a clean index-finger air-tap
 * (never pinch, never accidental hand movement, never fist-closing):
 *  1. Point steadily at a switch with a straight index finger (>= 0.68 curl dot) for >= 90ms.
 *  2. Tap the index finger down (<= 0.42 curl dot, drop >= 0.30) within 480ms while other
 *     fingers stay steady and thumb is not pinching the index finger.
 *  3. Lift the index finger back straight (>= 0.62) before another tap can fire.
 */
export class HandFarTouchDetector {
    private straightSinceMs: number | null = null;
    private armed = false;
    private armedPeakCurl = -1;
    private armedOtherFingers = 0;
    private tapStartedMs: number | null = null;
    private needsRearm = false;

    private latchedTargetKey: string | null = null;
    private latchedUntilMs = 0;
    private cooldownUntilMs = 0;
    private flashUntilMs = 0;

    update(frame: FarTouchFrame): FarTouchResult {
        const {
            aimedTargetKey,
            indexCurlDot,
            otherFingersAvgCurlDot,
            thumbIndexRatio,
            timestampMs,
        } = frame;

        if (aimedTargetKey !== null) {
            if (aimedTargetKey !== this.latchedTargetKey) {
                // Switching targets requires fresh steady pointing on the new switch.
                this.straightSinceMs = null;
                this.armed = false;
                this.tapStartedMs = null;
            }
            this.latchedTargetKey = aimedTargetKey;
            this.latchedUntilMs = timestampMs + TARGET_LATCH_MS;
        } else if (timestampMs > this.latchedUntilMs) {
            this.latchedTargetKey = null;
            this.straightSinceMs = null;
            this.armed = false;
            this.tapStartedMs = null;
        }

        const activeTargetKey = aimedTargetKey ?? this.latchedTargetKey;
        const isPinching = typeof thumbIndexRatio === "number" && thumbIndexRatio < PINCH_EXCLUSION_RATIO;

        if (this.needsRearm && indexCurlDot >= TAP_REARM_INDEX_CURL) {
            this.needsRearm = false;
            this.straightSinceMs = timestampMs;
        }

        let clickedTargetKey: string | null = null;
        let tapInProgress = false;

        if (activeTargetKey !== null && !this.needsRearm && !isPinching) {
            if (indexCurlDot >= POINT_STRAIGHT_MIN_CURL) {
                if (this.straightSinceMs === null) {
                    this.straightSinceMs = timestampMs;
                }
                if (timestampMs - this.straightSinceMs >= POINT_STABLE_MS) {
                    this.armed = true;
                    this.armedPeakCurl = Math.max(this.armedPeakCurl, indexCurlDot);
                    this.armedOtherFingers = otherFingersAvgCurlDot;
                    this.tapStartedMs = null;
                }
            } else if (this.armed) {
                const curlDrop = this.armedPeakCurl - indexCurlDot;
                const otherFingerDrop = this.armedOtherFingers - otherFingersAvgCurlDot;

                if (otherFingerDrop > TAP_MAX_OTHER_FINGER_DROP) {
                    // Other fingers are curling too (e.g. forming a fist) -> cancel tap immediately.
                    this.armed = false;
                    this.straightSinceMs = null;
                    this.tapStartedMs = null;
                } else {
                    if (this.tapStartedMs === null && curlDrop >= TAP_START_DROP) {
                        this.tapStartedMs = timestampMs;
                    }
                    if (this.tapStartedMs !== null) {
                        const tapElapsed = timestampMs - this.tapStartedMs;
                        if (tapElapsed > TAP_MAX_DURATION_MS) {
                            // Too slow -> hand relaxation, not a deliberate tap.
                            this.armed = false;
                            this.straightSinceMs = null;
                            this.tapStartedMs = null;
                        } else {
                            tapInProgress = true;
                            if (
                                timestampMs >= this.cooldownUntilMs
                                && indexCurlDot <= TAP_DOWN_MAX_CURL
                                && curlDrop >= TAP_MIN_TOTAL_DROP
                            ) {
                                clickedTargetKey = activeTargetKey;
                                this.cooldownUntilMs = timestampMs + CLICK_COOLDOWN_MS;
                                this.flashUntilMs = timestampMs + FLASH_DURATION_MS;
                                this.armed = false;
                                this.armedPeakCurl = -1;
                                this.straightSinceMs = null;
                                this.tapStartedMs = null;
                                this.needsRearm = true;
                                tapInProgress = false;
                            }
                        }
                    }
                }
            } else {
                this.straightSinceMs = null;
            }
        } else if (isPinching) {
            this.armed = false;
            this.straightSinceMs = null;
            this.tapStartedMs = null;
        }

        return {
            clickedTargetKey,
            activeTargetKey,
            flashActive: timestampMs <= this.flashUntilMs,
            tapInProgress,
        };
    }

    reset(): void {
        this.straightSinceMs = null;
        this.armed = false;
        this.armedPeakCurl = -1;
        this.armedOtherFingers = 0;
        this.tapStartedMs = null;
        this.needsRearm = false;
        this.latchedTargetKey = null;
        this.latchedUntilMs = 0;
        this.cooldownUntilMs = 0;
        this.flashUntilMs = 0;
    }
}
