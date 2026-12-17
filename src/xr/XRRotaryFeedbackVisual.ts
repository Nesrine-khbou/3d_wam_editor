import {
    Color3,
    Constants,
    Mesh,
    MeshBuilder,
    StandardMaterial,
    Vector3,
} from "@babylonjs/core";
import type { Scene } from "@babylonjs/core/scene";

const ARC_SEGMENTS = 24;
const ORBIT_TICK_COUNT = 3;
const MIN_ARC_ANGLE = -Math.PI * 0.75; // -135° (7:30 on a clock face)
const ARC_SWEEP_SPAN = Math.PI * 1.5;  // 270° sweep

const HOVER_COLOR = new Color3(0.32, 0.84, 1.0);
const ROTATE_COLOR = new Color3(1.0, 0.62, 0.16);
const ROTATE_SPARK_COLOR = new Color3(1.0, 0.88, 0.52);

/**
 * Rotary visual feedback around a magnetically snapped knob:
 *  - A glowing circular value-progress arc wrapping around the knob from min to current value.
 *  - Orbiting luminous ticks spinning in the active rotation direction for crisp rotary feedback.
 */
export class XRRotaryFeedbackVisual {
    private readonly arcPath: Vector3[];
    private readonly arcMesh: Mesh;
    private readonly arcMaterial: StandardMaterial;
    private readonly ticks: Mesh[];
    private readonly tickMaterial: StandardMaterial;
    private spinPhase = 0;
    private visible = false;

    constructor(scene: Scene, id: string) {
        this.arcPath = Array.from({ length: ARC_SEGMENTS }, (_, i) => new Vector3(i * 0.002, 0, 0));

        this.arcMaterial = new StandardMaterial(`rotary-feedback-arc-mat-${id}`, scene);
        this.arcMaterial.disableLighting = true;
        this.arcMaterial.emissiveColor = HOVER_COLOR.clone();
        this.arcMaterial.alpha = 0.72;
        this.arcMaterial.alphaMode = Constants.ALPHA_ADD;
        this.arcMaterial.backFaceCulling = false;

        this.arcMesh = MeshBuilder.CreateTube(
            `rotary-feedback-arc-${id}`,
            {
                path: this.arcPath,
                radius: 0.0014,
                tessellation: 6,
                updatable: true,
            },
            scene,
        );
        this.arcMesh.material = this.arcMaterial;
        this.arcMesh.isPickable = false;
        this.arcMesh.renderingGroupId = 1;

        this.tickMaterial = new StandardMaterial(`rotary-feedback-tick-mat-${id}`, scene);
        this.tickMaterial.disableLighting = true;
        this.tickMaterial.emissiveColor = HOVER_COLOR.clone();
        this.tickMaterial.alpha = 0.82;
        this.tickMaterial.alphaMode = Constants.ALPHA_ADD;

        this.ticks = Array.from({ length: ORBIT_TICK_COUNT }, (_, i) => {
            const tick = MeshBuilder.CreateSphere(
                `rotary-feedback-tick-${id}-${i}`,
                { diameter: 0.0042, segments: 6 },
                scene,
            );
            tick.material = this.tickMaterial;
            tick.isPickable = false;
            tick.renderingGroupId = 1;
            return tick;
        });

        this.setVisible(false);
    }

    update(
        center: Vector3,
        normal: Vector3,
        radius: number,
        normalizedValue: number,
        rotating: boolean,
        deltaAngle: number,
        deltaSeconds: number,
    ): void {
        const n = normal.clone().normalize();
        const refUp = Math.abs(n.y) < 0.92 ? new Vector3(0, 1, 0) : new Vector3(0, 0, 1);
        const right = Vector3.Cross(refUp, n).normalize();
        const up = Vector3.Cross(n, right).normalize();

        const ringRadius = Math.max(radius * 1.28, 0.018);
        const faceOffset = n.scale(0.004);
        const clampedVal = Math.max(0.03, Math.min(1, normalizedValue));
        const endAngle = MIN_ARC_ANGLE + clampedVal * ARC_SWEEP_SPAN;

        // Build progress arc in knob plane (clockwise from -135° to current value)
        for (let i = 0; i < ARC_SEGMENTS; i++) {
            const t = i / (ARC_SEGMENTS - 1);
            const angle = MIN_ARC_ANGLE + t * (endAngle - MIN_ARC_ANGLE);
            const sinA = Math.sin(angle);
            const cosA = Math.cos(angle);
            const p = this.arcPath[i];
            p.x = center.x + faceOffset.x + (right.x * sinA + up.x * cosA) * ringRadius;
            p.y = center.y + faceOffset.y + (right.y * sinA + up.y * cosA) * ringRadius;
            p.z = center.z + faceOffset.z + (right.z * sinA + up.z * cosA) * ringRadius;
        }

        MeshBuilder.CreateTube(
            this.arcMesh.name,
            {
                path: this.arcPath,
                radius: rotating ? 0.0018 : 0.0012,
                tessellation: 6,
                instance: this.arcMesh,
            },
            this.arcMesh.getScene(),
        );

        // Spin orbiting rotary ticks in the direction of rotation (or gently idle when hovered)
        if (rotating) {
            this.spinPhase += deltaAngle * 2.2 + Math.sign(deltaAngle || 1) * deltaSeconds * 0.9;
        } else {
            this.spinPhase += deltaSeconds * 0.85;
        }

        const orbitRadius = ringRadius * 1.12;
        for (let i = 0; i < ORBIT_TICK_COUNT; i++) {
            const angle = this.spinPhase + (i * Math.PI * 2) / ORBIT_TICK_COUNT;
            const sinA = Math.sin(angle);
            const cosA = Math.cos(angle);
            const tick = this.ticks[i];
            tick.position.set(
                center.x + faceOffset.x + (right.x * sinA + up.x * cosA) * orbitRadius,
                center.y + faceOffset.y + (right.y * sinA + up.y * cosA) * orbitRadius,
                center.z + faceOffset.z + (right.z * sinA + up.z * cosA) * orbitRadius,
            );
            tick.scaling.setAll(rotating ? 1.25 : 0.85);
        }

        this.arcMaterial.emissiveColor.copyFrom(rotating ? ROTATE_COLOR : HOVER_COLOR);
        this.arcMaterial.alpha = rotating ? 0.88 : 0.58;
        this.tickMaterial.emissiveColor.copyFrom(rotating ? ROTATE_SPARK_COLOR : HOVER_COLOR);
        this.tickMaterial.alpha = rotating ? 0.92 : 0.55;

        this.setVisible(true);
    }

    hide(): void {
        this.setVisible(false);
    }

    dispose(): void {
        this.arcMesh.dispose();
        for (const tick of this.ticks) tick.dispose();
        this.arcMaterial.dispose();
        this.tickMaterial.dispose();
    }

    private setVisible(visible: boolean): void {
        if (this.visible === visible) return;
        this.visible = visible;
        this.arcMesh.setEnabled(visible);
        for (const tick of this.ticks) tick.setEnabled(visible);
    }
}
