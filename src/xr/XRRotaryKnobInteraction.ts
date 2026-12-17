import { Ray, Vector3 } from "@babylonjs/core";
import type { WebXRInputSource } from "@babylonjs/core/XR/webXRInputSource";
import type { RotaryKnobTarget, WamGui3DPane } from "../editor/WamGui3DPane.ts";
import { XRRotaryFeedbackVisual } from "./XRRotaryFeedbackVisual.ts";

export interface XRRotaryKnobInteractionOptions {
    /** Snap radius around a knob center, relative to the knob radius. */
    magnetRadiusScale?: number;
    /** Extra slack (relative) before a snapped knob is released. */
    hysteresis?: number;
    /** Thumbstick dead zone (0..1). */
    deadZone?: number;
    /** Seconds to sweep the whole min..max range with the stick fully deflected. */
    fullSweepSeconds?: number;
    /** Controller roll angle (radians) to sweep the whole min..max range. */
    fullSweepRollRadians?: number;
}

interface ControllerState {
    triggerWasPressed: boolean;
    hoverNodeId: string | null;
    lockedNodeId: string | null;
    lockedValue: number;
    prevUp: Vector3 | null;
    prevPosition: Vector3 | null;
}

/**
 * Distance-based "point, lock and dial" interaction for rotary knobs:
 *  1. Aim the controller ray near a knob: a ring cursor appears and snaps to the knob center.
 *  2. Pull and hold the trigger to lock the ring onto the knob (aim may drift without losing it).
 *  3. While locked, the thumbstick turns the knob between its limits; releasing the trigger unlocks.
 */
export class XRRotaryKnobInteraction {
    private readonly states = new Map<string, ControllerState>();
    private readonly rotaryVisuals = new Map<string, XRRotaryFeedbackVisual>();
    private readonly sliderHandGain = 1.5;
    private lastTime = performance.now();
    private readonly ray = new Ray(Vector3.Zero(), new Vector3(0, 0, 1));
    private readonly magnetRadiusScale: number;
    private readonly hysteresis: number;
    private readonly deadZone: number;
    private readonly fullSweepSeconds: number;
    private readonly fullSweepRollRadians: number;

    constructor(private readonly viewer: WamGui3DPane, options: XRRotaryKnobInteractionOptions = {}) {
        this.magnetRadiusScale = options.magnetRadiusScale ?? 1.8;
        this.hysteresis = options.hysteresis ?? 1.3;
        this.deadZone = options.deadZone ?? 0.12;
        this.fullSweepSeconds = options.fullSweepSeconds ?? 1.4;
        this.fullSweepRollRadians = options.fullSweepRollRadians ?? Math.PI * 0.85;
    }

    /** True when the controller is hovering or holding a knob (other ray actions should yield). */
    isEngaged(controllerId: string): boolean {
        const state = this.states.get(controllerId);
        return Boolean(state && (state.hoverNodeId || state.lockedNodeId));
    }

    /** Call once per frame with all current controllers. */
    update(controllers: readonly WebXRInputSource[], _engineDeltaSeconds?: number): void {
        const now = performance.now();
        const deltaSeconds = Math.min(0.1, Math.max(0, (now - this.lastTime) / 1000));
        this.lastTime = now;
        const targets = [
            ...this.viewer.getRotaryKnobTargets(),
            ...this.viewer.getSliderTargets(),
            ...this.viewer.getValueDisplayTargets(),
        ];
        const seen = new Set<string>();
        for (const controller of controllers) {
            seen.add(controller.uniqueId);
            this.updateController(controller, targets, deltaSeconds);
        }
        for (const controllerId of [...this.states.keys()]) {
            if (seen.has(controllerId)) continue;
            this.viewer.setControllerKnobCursor(controllerId, null);
            this.rotaryVisuals.get(controllerId)?.dispose();
            this.rotaryVisuals.delete(controllerId);
            this.states.delete(controllerId);
        }
    }

    reset(): void {
        for (const controllerId of this.states.keys()) this.viewer.setControllerKnobCursor(controllerId, null);
        for (const visual of this.rotaryVisuals.values()) visual.dispose();
        this.rotaryVisuals.clear();
        this.states.clear();
    }

    private updateController(
        controller: WebXRInputSource,
        targets: readonly RotaryKnobTarget[],
        deltaSeconds: number,
    ): void {
        const controllerId = controller.uniqueId;
        let state = this.states.get(controllerId);
        if (!state) {
            state = { triggerWasPressed: false, hoverNodeId: null, lockedNodeId: null, lockedValue: 0, prevUp: null, prevPosition: null };
            this.states.set(controllerId, state);
        }
        controller.getWorldPointerRayToRef(this.ray);
        const triggerPressed = Boolean(controller.motionController?.getComponent("xr-standard-trigger")?.pressed);

        // 1. Point: find the knob the ray is aiming near (magnetic, sticky once snapped).
        const hover = this.findHover(targets, state.hoverNodeId);
        state.hoverNodeId = hover?.target.nodeId ?? null;

        // 2. Lock: trigger pulled while hovering. Release: trigger released.
        if (triggerPressed && !state.triggerWasPressed && hover) {
            state.lockedNodeId = hover.target.nodeId;
            state.lockedValue = this.viewer.getKnobNormalizedValue(hover.target.nodeId) ?? 0;
            state.prevUp = this.controllerUp(controller);
            state.prevPosition = this.ray.origin.clone();
        } else if (!triggerPressed) {
            state.lockedNodeId = null;
            state.prevUp = null;
            state.prevPosition = null;
        }
        state.triggerWasPressed = triggerPressed;

        // 3. Dial: controller roll or thumbstick turns the locked knob.
        const locked = state.lockedNodeId
            ? targets.find(target => target.nodeId === state.lockedNodeId)
            : undefined;
        if (state.lockedNodeId && !locked) state.lockedNodeId = null;
        let rotationDeltaAngle = 0;
        if (locked) {
            const up = this.controllerUp(controller);
            if (locked.kind === "slider" && locked.travel) {
                // Move the controller up/down along the slider axis.
                const length = locked.travel.length();
                if (state.prevPosition) {
                    const axis = locked.travel.scale(1 / length);
                    const moved = Vector3.Dot(this.ray.origin.subtract(state.prevPosition), axis);
                    if (Math.abs(moved) > 0.0002) {
                        state.lockedValue = Math.max(0, Math.min(1, state.lockedValue + moved / length * this.sliderHandGain));
                        this.viewer.setKnobNormalizedValue(locked.nodeId, state.lockedValue);
                    }
                }
                state.prevPosition = this.ray.origin.clone();
            } else if (locked.kind === "display" && locked.right && locked.up) {
                // Value displays (e.g., Voices): move the controller left/right or up/down.
                if (state.prevPosition) {
                    const delta = this.ray.origin.subtract(state.prevPosition);
                    const dx = Vector3.Dot(delta, locked.right);
                    const dy = Vector3.Dot(delta, locked.up);
                    const moved = Math.abs(dx) >= Math.abs(dy) ? dx : dy;
                    if (Math.abs(moved) > 0.0002) {
                        state.lockedValue = Math.max(0, Math.min(1, state.lockedValue + moved / 0.25));
                        this.viewer.setKnobNormalizedValue(locked.nodeId, state.lockedValue);
                    }
                }
                state.prevPosition = this.ray.origin.clone();
            } else if (state.prevUp) {
                const angle = this.rollAngle(state.prevUp, up, this.ray.direction);
                if (Math.abs(angle) > 0.002) {
                    rotationDeltaAngle += angle;
                    state.lockedValue = Math.max(0, Math.min(1, state.lockedValue + angle / this.fullSweepRollRadians));
                    this.viewer.setKnobNormalizedValue(locked.nodeId, state.lockedValue);
                }
            }
            state.prevUp = up;
        }
        if (locked && deltaSeconds > 0) {
            const stick = this.readStick(controller, locked.kind === "slider");
            this.debug(controller, locked.nodeId, stick, state.lockedValue, deltaSeconds);
            if (stick !== 0) {
                const step = stick * deltaSeconds / this.fullSweepSeconds;
                rotationDeltaAngle += step * Math.PI * 1.5;
                state.lockedValue = Math.max(0, Math.min(1, state.lockedValue + step));
                this.viewer.setKnobNormalizedValue(locked.nodeId, state.lockedValue);
            }
        }

        // Cursor: a ring for knobs, a capsule with arrows for sliders, a 4-way frame for value displays.
        const cursorTarget = locked ?? hover?.target;
        if (cursorTarget) {
            const isLocked = Boolean(locked);
            const snapped = isLocked || Boolean(hover?.snapped);
            const geometry = cursorTarget.kind === "slider" || cursorTarget.kind === "display"
                ? this.viewer.getNodeCursorGeometry(cursorTarget.nodeId, this.ray.origin)
                : null;
            if (geometry) {
                this.rotaryVisuals.get(controllerId)?.hide();
                this.viewer.setControllerKnobCursor(controllerId, {
                    position: geometry.position,
                    normal: geometry.normal,
                    up: geometry.up,
                    width: geometry.width,
                    height: geometry.height,
                    radius: cursorTarget.radius,
                    shape: cursorTarget.kind === "display" ? "display" : "slider",
                    snapped: true,
                    locked: isLocked,
                });
            } else {
                this.viewer.setControllerKnobCursor(controllerId, {
                    position: snapped ? cursorTarget.center : hover!.point,
                    normal: cursorTarget.normal,
                    radius: cursorTarget.radius,
                    snapped,
                    locked: isLocked,
                });
                let rotary = this.rotaryVisuals.get(controllerId);
                if (!rotary) {
                    rotary = new XRRotaryFeedbackVisual(this.viewer.scene, `ctrl-${controllerId}`);
                    this.rotaryVisuals.set(controllerId, rotary);
                }
                const displayValue = isLocked
                    ? state.lockedValue
                    : (this.viewer.getKnobNormalizedValue(cursorTarget.nodeId) ?? 0);
                rotary.update(
                    cursorTarget.center,
                    cursorTarget.normal,
                    cursorTarget.radius,
                    displayValue,
                    isLocked,
                    rotationDeltaAngle,
                    Math.max(deltaSeconds, 0.001),
                );
            }
        } else {
            this.rotaryVisuals.get(controllerId)?.hide();
        }
    }

    private findHover(
        targets: readonly RotaryKnobTarget[],
        currentNodeId: string | null,
    ): { target: RotaryKnobTarget; point: Vector3; snapped: boolean } | null {
        let best: { target: RotaryKnobTarget; point: Vector3; snapped: boolean; score: number } | null = null;
        for (const target of targets) {
            const denominator = Vector3.Dot(this.ray.direction, target.normal);
            if (Math.abs(denominator) < 1e-4) continue;
            const t = Vector3.Dot(target.center.subtract(this.ray.origin), target.normal) / denominator;
            if (t <= 0) continue;
            const point = this.ray.origin.add(this.ray.direction.scale(t));
            const sticky = target.nodeId === currentNodeId ? this.hysteresis : 1;
            if (target.kind === "display" && target.right && target.up && target.width && target.height) {
                const rel = point.subtract(target.center);
                const dx = Math.abs(Vector3.Dot(rel, target.right));
                const dy = Math.abs(Vector3.Dot(rel, target.up));
                const halfW = target.width / 2 * 1.2 * sticky;
                const halfH = target.height / 2 * 1.2 * sticky;
                if (dx > halfW || dy > halfH) continue;
                const score = Math.hypot(dx / (target.width / 2), dy / (target.height / 2));
                if (!best || score < best.score) {
                    best = { target, point, snapped: true, score };
                }
                continue;
            }
            let offset = Vector3.Distance(point, target.center);
            if (target.trackStart && target.trackEnd) {
                const segment = target.trackEnd.subtract(target.trackStart);
                const lengthSquared = segment.lengthSquared();
                const s = lengthSquared > 0
                    ? Math.max(0, Math.min(1, Vector3.Dot(point.subtract(target.trackStart), segment) / lengthSquared))
                    : 0;
                offset = Vector3.Distance(point, target.trackStart.add(segment.scale(s)));
            }
            const snapRadius = target.radius * this.magnetRadiusScale * sticky;
            if (offset > snapRadius) continue;
            const score = offset / target.radius;
            if (!best || score < best.score) {
                best = { target, point, snapped: offset <= snapRadius, score };
            }
        }
        return best;
    }

    private controllerUp(controller: WebXRInputSource): Vector3 {
        const q = (controller.pointer ?? controller.grip)?.absoluteRotationQuaternion;
        return q ? new Vector3(0, 1, 0).applyRotationQuaternion(q) : new Vector3(0, 1, 0);
    }

    /** Signed angle (radians) from `a` to `b` around `axis`; positive = clockwise seen from the controller. */
    private rollAngle(a: Vector3, b: Vector3, axis: Vector3): number {
        const pa = a.subtract(axis.scale(Vector3.Dot(a, axis)));
        const pb = b.subtract(axis.scale(Vector3.Dot(b, axis)));
        if (pa.lengthSquared() < 1e-6 || pb.lengthSquared() < 1e-6) return 0;
        pa.normalize();
        pb.normalize();
        // Left-handed (Babylon): positive Y-cross-axis sign flips, so negate to make clockwise positive.
        return -Math.atan2(Vector3.Dot(Vector3.Cross(pa, pb), axis), Vector3.Dot(pa, pb));
    }

    private lastLog = 0;
    private debug(controller: WebXRInputSource, nodeId: string, stick: number, value: number, dt: number): void {
        const now = performance.now();
        if (now - this.lastLog < 500) return;
        this.lastLog = now;
        const mc = controller.motionController;
        console.log("[knob-debug]", {
            nodeId, stick, value, dt,
            profile: mc?.profileId,
            components: mc ? Object.keys(mc.components) : null,
            thumbstickAxes: mc?.getComponent("xr-standard-thumbstick")?.axes,
            gamepadAxes: controller.inputSource.gamepad ? Array.from(controller.inputSource.gamepad.axes) : null,
        });
    }

    private readStick(controller: WebXRInputSource, preferVertical = false): number {
        // Collect every candidate source and use the one with the largest deflection.
        const candidates: Array<[number, number]> = [];
        const component = controller.motionController?.getComponent("xr-standard-thumbstick")
            ?? controller.motionController?.getComponentOfType("thumbstick");
        if (component?.axes) candidates.push([component.axes.x, component.axes.y]);
        const gamepadAxes = controller.inputSource.gamepad?.axes;
        if (gamepadAxes) {
            if (gamepadAxes.length >= 4) candidates.push([gamepadAxes[2], gamepadAxes[3]]);
            if (gamepadAxes.length >= 2) candidates.push([gamepadAxes[0], gamepadAxes[1]]);
        }
        let x = 0;
        let y = 0;
        for (const [cx, cy] of candidates) {
            if (Math.hypot(cx, cy) > Math.hypot(x, y)) {
                x = cx;
                y = cy;
            }
        }
        // Right or up increases; use the dominant axis.
        const value = preferVertical ? -y : Math.abs(x) >= Math.abs(y) ? x : -y;
        const magnitude = Math.abs(value);
        if (!Number.isFinite(magnitude) || magnitude < this.deadZone) return 0;
        return Math.sign(value) * (magnitude - this.deadZone) / (1 - this.deadZone);
    }
}