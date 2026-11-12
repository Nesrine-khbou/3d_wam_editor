import {
    AbstractMesh,
    DynamicTexture,
    Mesh,
    MeshBuilder,
    Quaternion,
    Scene,
    StandardMaterial,
    TransformNode,
    Vector3,
} from "@babylonjs/core";
import {
    normalizeWamGuiDescriptorCompatibility,
    WAM_GUI_FEATURES,
} from "../descriptor/WamGuiDescriptor.ts";
import type { WamGUICode } from "../WamGUIGenerator.ts";
import type {
    SceneComponentPose,
    SceneInteractiveNode,
    SceneMaterial,
    SceneNode,
    SceneVisualNode,
    WamGuiSceneDocument,
} from "../descriptor/WamGuiScene.ts";
import {
    SceneComponentRuntime,
    validateSceneComponentBinding,
    type SceneComponentAdapter,
    type SceneComponentContract,
    type SceneParameterMetadata,
} from "./SceneComponentRuntime.ts";
import { createSceneMaterial } from "./SceneMaterialRenderer.ts";
import type { SceneMaterialAssets } from "./SceneMaterialRenderer.ts";
import { createScenePrimitiveMesh } from "./ScenePrimitiveRenderer.ts";
import { importGltfAsset } from "./SceneAssetPipeline.ts";
import type { ImportedSceneAsset, SceneAssetFile } from "./SceneAssetPipeline.ts";

export interface SceneRuntimeOptions {
    scene: Scene;
    supportedFeatures?: readonly string[];
    wam?: SceneComponentAdapter;
    parameters?: ReadonlyMap<string, SceneParameterMetadata> | Readonly<Record<string, SceneParameterMetadata>>;
    assets?: SceneMaterialAssets;
    assetFiles?: readonly SceneAssetFile[];
    onDiagnostic?: (error: Error) => void;
}

export interface SceneRuntimeState {
    components: Record<string, number>;
}

export class SceneRuntime {
    readonly sceneDocument: WamGuiSceneDocument;
    private readonly scene: Scene;
    private readonly root: TransformNode;
    private readonly options: SceneRuntimeOptions;
    private readonly nodes = new Map<string, TransformNode>();
    private readonly meshes = new Map<string, AbstractMesh>();
    private readonly components = new Map<string, SceneComponentRuntime>();
    private readonly importedAssets: ImportedSceneAsset[] = [];
    private disposed = false;
    private initialized = false;

    private constructor(document: WamGuiSceneDocument, options: SceneRuntimeOptions) {
        this.sceneDocument = document;
        this.scene = options.scene;
        this.options = options;
        this.root = new TransformNode("wam3d-runtime-root", this.scene);
        this.mount();
    }

    static create(descriptor: unknown, options: SceneRuntimeOptions): SceneRuntime {
        const supportedFeatures = new Set(options.supportedFeatures ?? [
            WAM_GUI_FEATURES.sceneGraph,
        ]);
        const compatibility = normalizeWamGuiDescriptorCompatibility(descriptor, {
            supportedRuntimeFeatures: [...supportedFeatures],
        });
        if (!compatibility.scene) throw new TypeError("The descriptor does not contain a runtime scene");
        return new SceneRuntime(compatibility.scene, options);
    }

    get rootNode(): TransformNode {
        return this.root;
    }

    async initialize(): Promise<void> {
        this.assertActive();
        if (this.initialized) return;
        await this.loadImportedNodes();
        await Promise.all([...this.components.values()].map(component => component.initialize()));
        this.initialized = true;
    }

    async setComponentValue(nodeId: string, value: number): Promise<void> {
        this.assertActive();
        const component = this.components.get(nodeId);
        if (!component) throw new RangeError(`Unknown interactive scene node "${nodeId}"`);
        await component.setNormalizedValue(value);
    }

    async triggerComponent(nodeId: string): Promise<void> {
        this.assertActive();
        const component = this.components.get(nodeId);
        if (!component) throw new RangeError(`Unknown interactive scene node "${nodeId}"`);
        await component.trigger();
    }

    getState(): SceneRuntimeState {
        this.assertActive();
        return {
            components: Object.fromEntries([...this.components].map(([id, component]) => [id, component.normalizedValue])),
        };
    }

    async setState(state: SceneRuntimeState): Promise<void> {
        this.assertActive();
        for (const [nodeId, value] of Object.entries(state.components ?? {})) {
            await this.setComponentValue(nodeId, value);
        }
    }

    dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        for (const component of this.components.values()) component.dispose();
        this.components.clear();
        for (const asset of this.importedAssets) asset.dispose();
        this.importedAssets.length = 0;
        for (const mesh of this.meshes.values()) {
            mesh.material?.dispose();
            mesh.dispose();
        }
        this.meshes.clear();
        for (const node of this.nodes.values()) node.dispose();
        this.nodes.clear();
        this.root.dispose();
    }

    private mount(): void {
        for (const node of this.sceneDocument.nodes) {
            const runtimeNode = new TransformNode(`wam3d-runtime:${node.id}`, this.scene);
            runtimeNode.parent = node.parent === null ? this.root : this.nodes.get(node.parent) ?? this.root;
            runtimeNode.position.set(...node.transform.position);
            runtimeNode.rotationQuaternion = Quaternion.RotationYawPitchRoll(
                node.transform.rotation[1],
                node.transform.rotation[0],
                node.transform.rotation[2],
            );
            runtimeNode.scaling.set(...node.transform.scale);
            runtimeNode.setPivotPoint(new Vector3(...node.pivot));
            runtimeNode.setEnabled(node.visible);
            this.nodes.set(node.id, runtimeNode);
        }

        for (const node of this.sceneDocument.nodes) {
            const runtimeNode = this.nodes.get(node.id)!;
            if (node.kind === "primitive") {
                const mesh = createScenePrimitiveMesh(this.scene, node);
                mesh.parent = runtimeNode;
                this.applyMaterial(mesh, node.material_refs);
                this.meshes.set(node.id, mesh);
            } else if (node.kind === "visual" && node.visual_type === "text") {
                const mesh = this.createTextMesh(node);
                mesh.parent = runtimeNode;
                this.applyMaterial(mesh, node.material_refs);
                this.meshes.set(node.id, mesh);
            } else if (node.kind === "interactive") {
                this.mountComponent(node, runtimeNode);
            }
        }
    }

    private async loadImportedNodes(): Promise<void> {
        const importedNodes = this.sceneDocument.nodes.filter(node => node.kind === "imported_mesh");
        if (importedNodes.length === 0) return;
        if (!this.options.assetFiles || this.options.assetFiles.length === 0) {
            throw new Error("Runtime imported geometry requires caller-supplied authorized asset files");
        }
        for (const node of importedNodes) {
            const asset = this.sceneDocument.assets?.find(candidate => candidate.id === node.asset.asset_id);
            if (!asset) throw new Error(`Imported node "${node.id}" references missing asset "${node.asset.asset_id}"`);
            const primaryPath = typeof asset.source_path === "string"
                ? asset.source_path
                : this.options.assetFiles.find(file => file.path.endsWith(asset.uri.split("/").at(-1) ?? ""))?.path;
            if (!primaryPath) throw new Error(`No authorized source file was supplied for imported asset "${asset.id}"`);
            const imported = await importGltfAsset(this.scene, this.options.assetFiles, primaryPath);
            this.importedAssets.push(imported);
            const runtimeNode = this.nodes.get(node.id)!;
            for (const root of imported.assetContainer.rootNodes) root.parent = runtimeNode;
        }
    }

    private mountComponent(node: SceneInteractiveNode, runtimeNode: TransformNode): void {
        if (!this.options.wam && node.interaction.binding) {
            throw new Error(`Interactive node "${node.id}" requires a WAM adapter for endpoint "${node.interaction.binding.endpoint_id}"`);
        }
        if (node.interaction.binding?.endpoint_type === "parameter" && this.options.parameters) {
            validateSceneComponentBinding(node.interaction.binding, this.options.parameters);
        }
        const component = new SceneComponentRuntime(
            {
                behavior: node.interaction.behavior,
                pivot: node.interaction.pivot,
                axis: node.interaction.axis,
                restPose: node.interaction.rest_pose,
                minPose: node.interaction.min_pose,
                maxPose: node.interaction.max_pose,
                inputMapping: node.interaction.input_mapping,
                binding: node.interaction.binding,
            } satisfies SceneComponentContract,
            this.options.wam ?? {
                readParameter: () => 0,
                writeParameter: () => {},
            },
            {
                onValueChange: (_value, pose) => this.applyPose(runtimeNode, pose),
                onUnavailable: error => this.options.onDiagnostic?.(error),
            },
        );
        this.components.set(node.id, component);
    }

    private applyPose(node: TransformNode, pose: SceneComponentPose | undefined): void {
        if (!pose) return;
        if (pose.position) node.position.set(...pose.position);
        if (pose.rotation) {
            node.rotationQuaternion = Quaternion.RotationYawPitchRoll(
                pose.rotation[1],
                pose.rotation[0],
                pose.rotation[2],
            );
        }
        if (pose.scale) node.scaling.set(...pose.scale);
    }

    private applyMaterial(mesh: Mesh, references: SceneNode["material_refs"]): void {
        const materialId = references?.[0]?.material_id;
        const material = this.sceneDocument.materials?.find(candidate => candidate.id === materialId);
        if (!material) return;
        mesh.material?.dispose();
        mesh.material = createSceneMaterial(this.scene, material, this.options.assets ?? new Map());
    }

    private createTextMesh(node: SceneVisualNode): Mesh {
        const size = node.size ?? [1, 0.3];
        const texture = new DynamicTexture(`${node.id}:runtime-text`, { width: 1024, height: 256 }, this.scene, true);
        texture.hasAlpha = true;
        const context = texture.getContext() as CanvasRenderingContext2D;
        context.clearRect(0, 0, 1024, 256);
        context.fillStyle = "white";
        context.font = `${Math.max(12, Math.round((node.font_size ?? 48) * 2))}px ${node.font_family ?? "Arial"}`;
        context.textAlign = "center";
        context.textBaseline = "middle";
        context.fillText(node.text ?? "", 512, 128);
        texture.update();
        const mesh = MeshBuilder.CreatePlane(node.name, { width: size[0], height: size[1] }, this.scene);
        const material = new StandardMaterial(`${node.id}:runtime-text-material`, this.scene);
        material.diffuseTexture = texture;
        material.opacityTexture = texture;
        material.emissiveColor.set(1, 1, 1);
        material.backFaceCulling = false;
        mesh.material = material;
        return mesh;
    }

    private assertActive(): void {
        if (this.disposed) throw new Error("Scene runtime is disposed");
    }
}

export type SceneRuntimeDescriptor = WamGUICode;
