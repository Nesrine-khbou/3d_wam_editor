import {
    Color3,
    Constants,
    Mesh,
    MeshBuilder,
    StandardMaterial,
    Vector3,
} from "@babylonjs/core";
import type { Scene } from "@babylonjs/core/scene";

const ARC_POINT_COUNT = 12;
const SPARKLE_COUNT = 4;
const SNAP_FILAMENT_COLOR = new Color3(0.45, 0.86, 1.0);
const SNAP_SPARK_COLOR = new Color3(0.78, 0.96, 1.0);
const CLICK_FILAMENT_COLOR = new Color3(1.0, 0.68, 0.25);
const CLICK_SPARK_COLOR = new Color3(1.0, 0.90, 0.58);

/**
 * Subtle "magic wand" magnetic snap effect starting right at the end of the pointer ray:
 *  - A whisper-thin glowing magic filament arcing from the end of the pointer into the snapped control.
 *  - Tiny magic sparkles drifting along the short arc from the pointer tip into the control.
 *  - Flashes warm gold on air-tap click.
 */
export class XRMagneticWandVisual {
    private readonly path: Vector3[];
    private readonly beam: Mesh;
    private readonly beamMaterial: StandardMaterial;
    private readonly sparkles: Mesh[];
    private readonly sparkleMaterial: StandardMaterial;
    private visible = false;

    constructor(scene: Scene, id: string) {
        this.path = Array.from({ length: ARC_POINT_COUNT }, (_, i) => new Vector3(0, 0, i * 0.005));

        this.beamMaterial = new StandardMaterial(`magnetic-wand-beam-mat-${id}`, scene);
        this.beamMaterial.disableLighting = true;
        this.beamMaterial.emissiveColor = SNAP_FILAMENT_COLOR.clone();
        this.beamMaterial.alpha = 0.46;
        this.beamMaterial.alphaMode = Constants.ALPHA_ADD;
        this.beamMaterial.backFaceCulling = false;

        this.beam = MeshBuilder.CreateTube(
            `magnetic-wand-beam-${id}`,
            {
                path: this.path,
                tessellation: 6,
                updatable: true,
                radiusFunction: index => {
                    const t = index / (ARC_POINT_COUNT - 1);
                    return 0.00045 + 0.00055 * Math.sin(t * Math.PI);
                },
            },
            scene,
        );
        this.beam.material = this.beamMaterial;
        this.beam.isPickable = false;
        this.beam.renderingGroupId = 1;

        this.sparkleMaterial = new StandardMaterial(`magnetic-wand-sparkle-mat-${id}`, scene);
        this.sparkleMaterial.disableLighting = true;
        this.sparkleMaterial.emissiveColor = SNAP_SPARK_COLOR.clone();
        this.sparkleMaterial.alpha = 0.68;
        this.sparkleMaterial.alphaMode = Constants.ALPHA_ADD;

        this.sparkles = Array.from({ length: SPARKLE_COUNT }, (_, i) => {
            const mote = MeshBuilder.CreateSphere(
                `magnetic-wand-sparkle-${id}-${i}`,
                { diameter: 0.0032, segments: 6 },
                scene,
            );
            mote.material = this.sparkleMaterial;
            mote.isPickable = false;
            mote.renderingGroupId = 1;
            return mote;
        });

        this.setVisible(false);
    }

    update(
        rayOrigin: Vector3,
        rayDirection: Vector3,
        targetPosition: Vector3,
        targetNormal: Vector3,
        clicked: boolean,
        timeSeconds: number,
    ): void {
        const dir = rayDirection.clone().normalize();
        const normal = targetNormal.clone().normalize();
        const toTarget = targetPosition.subtract(rayOrigin);
        const depth = Math.max(Vector3.Dot(toTarget, dir), 0.05);

        // Start right at the end of the pointer ray (just slightly in front of the panel surface).
        const pointerEnd = rayOrigin.add(dir.scale(Math.max(depth - 0.022, 0.02)));
        const tipTarget = targetPosition.add(normal.scale(0.003));
        const span = Vector3.Distance(pointerEnd, tipTarget);

        // Gently lift the midpoint outward along the control normal so the short magic tether arcs gracefully.
        const mid = Vector3.Lerp(pointerEnd, tipTarget, 0.5);
        const arcLift = Math.min(0.022, Math.max(0.008, span * 0.35));
        const controlPoint = mid.add(normal.scale(arcLift));

        for (let i = 0; i < ARC_POINT_COUNT; i++) {
            const t = i / (ARC_POINT_COUNT - 1);
            const inv = 1 - t;
            const p = this.path[i];
            p.x = inv * inv * pointerEnd.x + 2 * inv * t * controlPoint.x + t * t * tipTarget.x;
            p.y = inv * inv * pointerEnd.y + 2 * inv * t * controlPoint.y + t * t * tipTarget.y;
            p.z = inv * inv * pointerEnd.z + 2 * inv * t * controlPoint.z + t * t * tipTarget.z;
        }

        MeshBuilder.CreateTube(
            this.beam.name,
            {
                path: this.path,
                tessellation: 6,
                instance: this.beam,
                radiusFunction: index => {
                    const t = index / (ARC_POINT_COUNT - 1);
                    const pulse = clicked ? 1.55 : 1 + 0.15 * Math.sin(timeSeconds * 8 - t * 5);
                    return (0.00045 + 0.00055 * Math.sin(t * Math.PI)) * pulse;
                },
            },
            this.beam.getScene(),
        );

        // Delicate traveling magic sparkles drifting from the pointer end into the snapped control.
        for (let i = 0; i < SPARKLE_COUNT; i++) {
            const t = (timeSeconds * (clicked ? 2.4 : 1.35) + i / SPARKLE_COUNT) % 1;
            const inv = 1 - t;
            const swirlAngle = timeSeconds * 6 + i * 1.9;
            const swirlRadius = 0.0028 * Math.sin(t * Math.PI);
            const mote = this.sparkles[i];
            mote.position.set(
                inv * inv * pointerEnd.x + 2 * inv * t * controlPoint.x + t * t * tipTarget.x + Math.cos(swirlAngle) * swirlRadius,
                inv * inv * pointerEnd.y + 2 * inv * t * controlPoint.y + t * t * tipTarget.y + Math.sin(swirlAngle) * swirlRadius,
                inv * inv * pointerEnd.z + 2 * inv * t * controlPoint.z + t * t * tipTarget.z,
            );
            const scale = (0.45 + 0.85 * Math.sin(t * Math.PI)) * (clicked ? 1.45 : 1);
            mote.scaling.setAll(scale);
        }

        this.beamMaterial.emissiveColor.copyFrom(clicked ? CLICK_FILAMENT_COLOR : SNAP_FILAMENT_COLOR);
        this.beamMaterial.alpha = clicked ? 0.72 : 0.46;
        this.sparkleMaterial.emissiveColor.copyFrom(clicked ? CLICK_SPARK_COLOR : SNAP_SPARK_COLOR);

        this.setVisible(true);
    }

    hide(): void {
        this.setVisible(false);
    }

    dispose(): void {
        this.beam.dispose();
        for (const mote of this.sparkles) mote.dispose();
        this.beamMaterial.dispose();
        this.sparkleMaterial.dispose();
    }

    private setVisible(visible: boolean): void {
        if (this.visible === visible) return;
        this.visible = visible;
        this.beam.setEnabled(visible);
        for (const mote of this.sparkles) mote.setEnabled(visible);
    }
}
