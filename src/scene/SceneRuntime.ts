import {
    AbstractMesh,
    DynamicTexture,
    Mesh,
    MeshBuilder,
    PointerEventTypes,
    type PointerInfo,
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
    createSceneComponentContract,
    validateSceneComponentBinding,
    type SceneComponentAdapter,
    type SceneParameterMetadata,
} from "./SceneComponentRuntime.ts";
import { createSceneMaterial } from "./SceneMaterialRenderer.ts";
import type { SceneMaterialAssets } from "./SceneMaterialRenderer.ts";
import { createScenePrimitiveMesh } from "./ScenePrimitiveRenderer.ts";
import { formatSceneValueDisplay } from "./SceneValueDisplay.ts";
import { drawSceneText, getSceneTextTextureSize } from "./SceneTextRenderer.ts";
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
    private readonly dynamicText = new Map<string, { node: SceneVisualNode; texture: DynamicTexture }>();
    private readonly valueUnsubscribers: Array<() => void> = [];
    private readonly importedAssets: ImportedSceneAsset[] = [];
    private disposed = false;
    private initialized = false;
    private pointerObserver: { remove(): void } | null = null;
    private activePointerComponent: string | null = null;
    private pointerStartX = 0;
    private pointerStartY = 0;
    private pointerStartValue = 0;

    private constructor(document: WamGuiSceneDocument, options: SceneRuntimeOptions) {
        this.sceneDocument = document;
        this.scene = options.scene;
        this.options = options;
        this.root = new TransformNode("wam3d-runtime-root", this.scene);
        this.mount();
        this.setupPointerInteraction();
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
        await this.initializeValueDisplays();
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
        this.pointerObserver?.remove();
        this.pointerObserver = null;
        for (const unsubscribe of this.valueUnsubscribers) unsubscribe();
        this.valueUnsubscribers.length = 0;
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
                mesh.metadata = {
                    ...(mesh.metadata ?? {}),
                    sceneInteractiveNodeId: node.parent && this.sceneDocument.nodes.some(candidate =>
                        candidate.id === node.parent && candidate.kind === "interactive")
                        ? node.parent
                        : null,
                };
                this.meshes.set(node.id, mesh);
            } else if (node.kind === "visual" && node.visual_type === "text") {
                const mesh = this.createTextMesh(node);
                mesh.parent = runtimeNode;
                this.meshes.set(node.id, mesh);
            } else if (node.kind === "interactive") {
                this.mountComponent(node, runtimeNode);
            }
        }
    }

    private setupPointerInteraction(): void {
        this.pointerObserver = this.scene.onPointerObservable.add((pointerInfo: PointerInfo) => {
            if (pointerInfo.type === PointerEventTypes.POINTERDOWN) {
                const picked = pointerInfo.pickInfo?.hit ? pointerInfo.pickInfo.pickedMesh : null;
                const nodeId = typeof picked?.metadata?.sceneInteractiveNodeId === "string"
                    ? picked.metadata.sceneInteractiveNodeId as string
                    : null;
                if (!nodeId) return;
                const component = this.components.get(nodeId);
                if (!component) return;
                const node = this.sceneDocument.nodes.find(candidate => candidate.id === nodeId);
                if (!node || node.kind !== "interactive") return;
                this.activePointerComponent = nodeId;
                this.pointerStartX = this.scene.pointerX;
                this.pointerStartY = this.scene.pointerY;
                this.pointerStartValue = component.normalizedValue;
                if (node.interaction.behavior === "toggle" || node.interaction.behavior === "momentary") {
                    void (node.interaction.behavior === "momentary"
                        ? component.trigger()
                        : component.setNormalizedValue(component.normalizedValue > 0.5 ? 0 : 1));
                }
            } else if (pointerInfo.type === PointerEventTypes.POINTERMOVE && this.activePointerComponent) {
                const component = this.components.get(this.activePointerComponent);
                const node = this.sceneDocument.nodes.find(candidate => candidate.id === this.activePointerComponent);
                if (!component || !node || node.kind !== "interactive") return;
                if (node.interaction.behavior === "toggle" || node.interaction.behavior === "momentary") return;
                const delta = (this.scene.pointerX - this.pointerStartX - (this.scene.pointerY - this.pointerStartY)) / 420;
                void component.setNormalizedValue(this.pointerStartValue + delta);
            } else if (pointerInfo.type === PointerEventTypes.POINTERUP) {
                this.activePointerComponent = null;
            }
        });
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
            createSceneComponentContract(node.interaction),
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
        const texture = new DynamicTexture(`${node.id}:runtime-text`, getSceneTextTextureSize(node), this.scene, true);
        texture.hasAlpha = true;
        this.drawText(texture, node, node.text ?? "");
        if (node.value_binding) this.dynamicText.set(node.id, { node, texture });
        const mesh = MeshBuilder.CreatePlane(node.name, { width: size[0], height: size[1] }, this.scene);
        mesh.rotation.y = Math.PI;
        mesh.isPickable = false;
        const material = new StandardMaterial(`${node.id}:runtime-text-material`, this.scene);
        material.diffuseTexture = texture;
        material.opacityTexture = texture;
        material.emissiveColor.set(1, 1, 1);
        material.backFaceCulling = false;
        mesh.material = material;
        return mesh;
    }

    private async initializeValueDisplays(): Promise<void> {
        for (const { node } of this.dynamicText.values()) {
            const binding = node.value_binding!;
            if (!this.options.wam) {
                throw new Error(`Display "${node.id}" requires a WAM adapter for "${binding.endpoint_id}"`);
            }
            if (binding.source === "parameter") {
                if (!this.options.wam.subscribeParameter) {
                    throw new Error(`Display "${node.id}" requires parameter change subscriptions`);
                }
                const unsubscribe = this.options.wam.subscribeParameter(
                    binding.endpoint_id,
                    value => this.updateValueDisplay(node.id, value),
                );
                this.valueUnsubscribers.push(unsubscribe);
                this.updateValueDisplay(node.id, await this.options.wam.readParameter(binding.endpoint_id));
            } else {
                if (!this.options.wam.subscribeStateValue || !this.options.wam.readStateValue) {
                    throw new Error(`Display "${node.id}" requires WAM stored-state support for "${binding.endpoint_id}"`);
                }
                const unsubscribe = this.options.wam.subscribeStateValue(
                    binding.endpoint_id,
                    value => this.updateValueDisplay(node.id, value),
                );
                this.valueUnsubscribers.push(unsubscribe);
                this.updateValueDisplay(node.id, await this.options.wam.readStateValue(binding.endpoint_id));
            }
        }
    }

    private updateValueDisplay(nodeId: string, value: unknown): void {
        const display = this.dynamicText.get(nodeId);
        if (!display) return;
        const binding = display.node.value_binding!;
        this.drawText(display.texture, display.node, formatSceneValueDisplay(binding, value, nodeId));
    }

    private drawText(texture: DynamicTexture, node: SceneVisualNode, text: string): void {
        const { width, height } = getSceneTextTextureSize(node);
        drawSceneText(texture.getContext() as CanvasRenderingContext2D, width, height, node, text);
        texture.update();
    }

    private assertActive(): void {
        if (this.disposed) throw new Error("Scene runtime is disposed");
    }
}

export type SceneRuntimeDescriptor = WamGUICode;
