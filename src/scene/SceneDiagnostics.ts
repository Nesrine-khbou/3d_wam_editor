import { normalizeWamGuiScene } from "../descriptor/WamGuiScene.ts";
import type { SceneTextureReference, WamGuiSceneDocument } from "../descriptor/WamGuiScene.ts";
import { validateSceneComponentBinding, type SceneParameterMetadata } from "./SceneComponentRuntime.ts";

export type SceneDiagnosticSeverity = "error" | "warning" | "info";

export interface SceneDiagnostic {
    severity: SceneDiagnosticSeverity;
    code: "unbound-component" | "invalid-mapping" | "unsupported-asset" | "missing-resource" | "invalid-scene" | "unsupported-feature";
    message: string;
    nodeId?: string;
    assetId?: string;
}

export interface SceneDiagnosticsOptions {
    parameters?: ReadonlyMap<string, SceneParameterMetadata> | Readonly<Record<string, SceneParameterMetadata>>;
    supportedFeatures?: readonly string[];
    requiredFeatures?: readonly string[];
}

function diagnostic(
    severity: SceneDiagnosticSeverity,
    code: SceneDiagnostic["code"],
    message: string,
    extra: Pick<SceneDiagnostic, "nodeId" | "assetId"> = {},
): SceneDiagnostic {
    return { severity, code, message, ...extra };
}

export function collectSceneDiagnostics(
    input: unknown,
    options: SceneDiagnosticsOptions = {},
): SceneDiagnostic[] {
    let scene: WamGuiSceneDocument;
    try {
        scene = normalizeWamGuiScene(input);
    } catch (error) {
        return [diagnostic(
            "error",
            "invalid-scene",
            `Scene validation failed: ${error instanceof Error ? error.message : String(error)}`,
        )];
    }

    const diagnostics: SceneDiagnostic[] = [];
    const assets = new Map((scene.assets ?? []).map(asset => [asset.id, asset]));
    const supportedFeatures = new Set(options.supportedFeatures ?? []);
    for (const feature of options.requiredFeatures ?? []) {
        if (!supportedFeatures.has(feature)) {
            diagnostics.push(diagnostic(
                "error",
                "unsupported-feature",
                `Required scene feature "${feature}" is not supported by this editor/runtime.`,
            ));
        }
    }

    for (const node of scene.nodes) {
        if (node.kind === "interactive") {
            const binding = node.interaction.binding;
            if (!binding) {
                diagnostics.push(diagnostic(
                    "warning",
                    "unbound-component",
                    `Interactive component "${node.name}" has no WAM endpoint binding.`,
                    { nodeId: node.id },
                ));
            } else if (binding.endpoint_type === "parameter" && options.parameters) {
                try {
                    validateSceneComponentBinding(binding, options.parameters);
                } catch (error) {
                    diagnostics.push(diagnostic(
                        "error",
                        "invalid-mapping",
                        error instanceof Error ? error.message : String(error),
                        { nodeId: node.id },
                    ));
                }
            }
        }

        const references = [
            ...(node.kind === "imported_mesh" && node.asset ? [node.asset] : []),
            ...(node.kind === "interactive" && node.asset ? [node.asset] : []),
            ...(node.kind === "visual" && node.asset ? [node.asset] : []),
            ...(node.kind === "visual" && node.decal_asset ? [node.decal_asset] : []),
        ];
        for (const material of node.material_refs ?? []) {
            const materialDefinition = scene.materials?.find(candidate => candidate.id === material.material_id);
            for (const texture of Object.values(materialDefinition?.textures ?? {}) as SceneTextureReference[]) {
                if (texture) references.push({ asset_id: texture.asset_id });
            }
        }
        for (const reference of references) {
            const asset = assets.get(reference.asset_id);
            if (!asset) {
                diagnostics.push(diagnostic(
                    "error",
                    "missing-resource",
                    `Node "${node.name}" references missing asset "${reference.asset_id}".`,
                    { nodeId: node.id, assetId: reference.asset_id },
                ));
                continue;
            }
            if (!["model/gltf-binary", "model/gltf+json", "application/octet-stream", "image/png", "image/jpeg", "image/webp"].includes(asset.media_type)) {
                diagnostics.push(diagnostic(
                    "error",
                    "unsupported-asset",
                    `Asset "${asset.uri}" uses unsupported media type "${asset.media_type}".`,
                    { nodeId: node.id, assetId: asset.id },
                ));
            }
        }
    }
    return diagnostics;
}
