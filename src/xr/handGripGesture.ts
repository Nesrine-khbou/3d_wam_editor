export interface Vec3Like {
    x: number;
    y: number;
    z: number;
}

export interface FingerJointPositions {
    proximal: Vec3Like;
    tip: Vec3Like;
}

export interface HandGripSample {
    wrist: Vec3Like;
    palm: Vec3Like;
    middleProximal: Vec3Like;
    fingers: readonly FingerJointPositions[];
}

export interface HandGripEvaluation {
    gripping: boolean;
    avgCurlDot: number;
    avgTipToPalmRatio: number;
}

const MIN_PALM_LENGTH = 0.03;
const ENGAGE_MAX_CURL_DOT = 0.15;
const ENGAGE_MAX_TIP_TO_PALM_RATIO = 0.85;
const HOLD_MAX_CURL_DOT = 0.25;
const HOLD_MAX_TIP_TO_PALM_RATIO = 0.92;
const HOLD_MAX_AVG_CURL_DOT = 0.20;
const HOLD_MAX_AVG_TIP_TO_PALM_RATIO = 0.88;

export const OPENING_RELEASE_RATIO_DELTA = 0.04;
export const OPENING_RELEASE_CURL_DELTA = 0.12;
export const OPENING_FREEZE_RATIO_DELTA = 0.015;
export const OPENING_FREEZE_CURL_DELTA = 0.04;

function vecLength(a: Vec3Like, b: Vec3Like): number {
    return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function normalizedDot(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number | null {
    const lenA = Math.hypot(ax, ay, az);
    const lenB = Math.hypot(bx, by, bz);
    if (lenA < 1e-5 || lenB < 1e-5) return null;
    return (ax * bx + ay * by + az * bz) / (lenA * lenB);
}

/**
 * Evaluates whether a tracked hand is making a tight closed grip (fist) gesture rather than an
 * open hand, releasing hand, pointing gesture, or thumb-index pinch.
 */
export function evaluateHandGrip(sample: HandGripSample, wasGripping: boolean): HandGripEvaluation {
    const palmLength = vecLength(sample.middleProximal, sample.wrist);
    if (palmLength < MIN_PALM_LENGTH || sample.fingers.length < 4) {
        return { gripping: false, avgCurlDot: 1, avgTipToPalmRatio: 2 };
    }

    const maxCurlDot = wasGripping ? HOLD_MAX_CURL_DOT : ENGAGE_MAX_CURL_DOT;
    const maxTipToPalmRatio = wasGripping ? HOLD_MAX_TIP_TO_PALM_RATIO : ENGAGE_MAX_TIP_TO_PALM_RATIO;
    const minCurledFingers = wasGripping ? 3 : 4;

    let curledFingers = 0;
    let validFingers = 0;
    let totalCurlDot = 0;
    let totalTipToPalmRatio = 0;
    for (const finger of sample.fingers) {
        const curlDot = normalizedDot(
            finger.proximal.x - sample.wrist.x,
            finger.proximal.y - sample.wrist.y,
            finger.proximal.z - sample.wrist.z,
            finger.tip.x - finger.proximal.x,
            finger.tip.y - finger.proximal.y,
            finger.tip.z - finger.proximal.z,
        );
        if (curlDot === null) continue;
        const tipToPalmRatio = vecLength(finger.tip, sample.palm) / palmLength;
        validFingers += 1;
        totalCurlDot += curlDot;
        totalTipToPalmRatio += tipToPalmRatio;
        if (curlDot <= maxCurlDot && tipToPalmRatio <= maxTipToPalmRatio) {
            curledFingers += 1;
        }
    }

    if (validFingers < 4) {
        return { gripping: false, avgCurlDot: 1, avgTipToPalmRatio: 2 };
    }

    const avgCurlDot = totalCurlDot / validFingers;
    const avgTipToPalmRatio = totalTipToPalmRatio / validFingers;
    const avgWithinHold = !wasGripping
        || (avgCurlDot <= HOLD_MAX_AVG_CURL_DOT && avgTipToPalmRatio <= HOLD_MAX_AVG_TIP_TO_PALM_RATIO);

    return {
        gripping: curledFingers >= minCurledFingers && avgWithinHold,
        avgCurlDot,
        avgTipToPalmRatio,
    };
}

export function isHandGripping(sample: HandGripSample, wasGripping: boolean): boolean {
    return evaluateHandGrip(sample, wasGripping).gripping;
}

/**
 * Classifies whether an already-gripping hand is actively opening so the interaction can
 * freeze the pose on the first sign of loosening and release immediately as fingers open.
 */
export function classifyGripOpening(
    prevAvgCurlDot: number,
    prevAvgTipToPalmRatio: number,
    nextAvgCurlDot: number,
    nextAvgTipToPalmRatio: number,
): "steady" | "freeze" | "release" {
    const curlDelta = nextAvgCurlDot - prevAvgCurlDot;
    const ratioDelta = nextAvgTipToPalmRatio - prevAvgTipToPalmRatio;
    if (ratioDelta > OPENING_RELEASE_RATIO_DELTA || curlDelta > OPENING_RELEASE_CURL_DELTA) {
        return "release";
    }
    if (ratioDelta > OPENING_FREEZE_RATIO_DELTA || curlDelta > OPENING_FREEZE_CURL_DELTA) {
        return "freeze";
    }
    return "steady";
}
