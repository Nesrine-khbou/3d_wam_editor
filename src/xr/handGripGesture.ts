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
// Perfect closed fist thresholds: all 4 fingers folded past 90° and tucked tightly into the palm.
const ENGAGE_MAX_CURL_DOT = -0.05;
const ENGAGE_MAX_TIP_TO_PALM_RATIO = 0.72;
const HOLD_MAX_CURL_DOT = 0.0;
const HOLD_MAX_TIP_TO_PALM_RATIO = 0.75;
const HOLD_MAX_AVG_CURL_DOT = -0.05;
const HOLD_MAX_AVG_TIP_TO_PALM_RATIO = 0.72;

// Ultra-tight frame-to-frame opening velocity thresholds
export const OPENING_RELEASE_RATIO_DELTA = 0.012;
export const OPENING_RELEASE_CURL_DELTA = 0.035;
export const OPENING_FREEZE_RATIO_DELTA = 0.004;
export const OPENING_FREEZE_CURL_DELTA = 0.015;

// Ultra-tight cumulative opening thresholds relative to the tightest grip baseline
export const BASELINE_RELEASE_RATIO_DELTA = 0.035;
export const BASELINE_RELEASE_CURL_DELTA = 0.08;
export const BASELINE_FREEZE_RATIO_DELTA = 0.015;
export const BASELINE_FREEZE_CURL_DELTA = 0.035;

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
 * Evaluates whether a tracked hand is in a perfect closed fist grip.
 * Requires ALL 4 fingers (index, middle, ring, pinky) to stay tightly curled into the palm
 * both to engage and to hold—if any finger starts opening, grip immediately stops.
 */
export function evaluateHandGrip(sample: HandGripSample, wasGripping: boolean): HandGripEvaluation {
    const palmLength = vecLength(sample.middleProximal, sample.wrist);
    if (palmLength < MIN_PALM_LENGTH || sample.fingers.length < 4) {
        return { gripping: false, avgCurlDot: 1, avgTipToPalmRatio: 2 };
    }

    const maxCurlDot = wasGripping ? HOLD_MAX_CURL_DOT : ENGAGE_MAX_CURL_DOT;
    const maxTipToPalmRatio = wasGripping ? HOLD_MAX_TIP_TO_PALM_RATIO : ENGAGE_MAX_TIP_TO_PALM_RATIO;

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
        gripping: curledFingers === 4 && avgWithinHold,
        avgCurlDot,
        avgTipToPalmRatio,
    };
}

export function isHandGripping(sample: HandGripSample, wasGripping: boolean): boolean {
    return evaluateHandGrip(sample, wasGripping).gripping;
}

/**
 * Classifies whether an already-gripping hand is starting to open (either quickly frame-to-frame
 * or gradually relative to its tightest grip baseline) so the synth freezes on the first sign
 * of loosening and releases immediately.
 */
export function classifyGripOpening(
    prevAvgCurlDot: number,
    prevAvgTipToPalmRatio: number,
    nextAvgCurlDot: number,
    nextAvgTipToPalmRatio: number,
    baselineAvgCurlDot = prevAvgCurlDot,
    baselineAvgTipToPalmRatio = prevAvgTipToPalmRatio,
): "steady" | "freeze" | "release" {
    const curlDelta = nextAvgCurlDot - prevAvgCurlDot;
    const ratioDelta = nextAvgTipToPalmRatio - prevAvgTipToPalmRatio;
    const curlFromBaseline = nextAvgCurlDot - baselineAvgCurlDot;
    const ratioFromBaseline = nextAvgTipToPalmRatio - baselineAvgTipToPalmRatio;

    if (
        ratioDelta > OPENING_RELEASE_RATIO_DELTA
        || curlDelta > OPENING_RELEASE_CURL_DELTA
        || ratioFromBaseline > BASELINE_RELEASE_RATIO_DELTA
        || curlFromBaseline > BASELINE_RELEASE_CURL_DELTA
    ) {
        return "release";
    }
    if (
        ratioDelta > OPENING_FREEZE_RATIO_DELTA
        || curlDelta > OPENING_FREEZE_CURL_DELTA
        || ratioFromBaseline > BASELINE_FREEZE_RATIO_DELTA
        || curlFromBaseline > BASELINE_FREEZE_CURL_DELTA
    ) {
        return "freeze";
    }
    return "steady";
}
