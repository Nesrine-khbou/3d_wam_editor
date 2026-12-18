import { GroupPanelPartInitParameters, IContentRenderer } from "dockview-core";
import { html } from "../utils/doc.ts";
import {
    AbstractMesh,
    ArcRotateCamera,
    Color3,
    Color4,
    DynamicTexture,
    Engine,
    GizmoManager,
    Matrix,
    Mesh,
    MeshBuilder,
    PointerEventTypes,
    Quaternion,
    Ray,
    Scene,
    StandardMaterial,
    TransformNode,
    Vector3,
} from "@babylonjs/core";
import type { SceneTransform, WamGuiSceneDocument } from "../descriptor/WamGuiScene.ts";
import type { SceneInteractiveNode } from "../descriptor/WamGuiScene.ts";
import type { SceneSnapSettings, SceneTransformSpace } from "../scene/SceneDocumentEditor.ts";
import { createScenePrimitiveMesh } from "../scene/ScenePrimitiveRenderer.ts";
import { createSceneMaterial } from "../scene/SceneMaterialRenderer.ts";
import type { SceneMaterialAssets } from "../scene/SceneMaterialRenderer.ts";
import type { SceneMaterial, SceneVisualNode } from "../descriptor/WamGuiScene.ts";
import {
    SceneComponentRuntime,
    createSceneComponentContract,
    validateSceneComponentBinding,
    type SceneComponentAdapter,
    type SceneParameterMetadata,
} from "../scene/SceneComponentRuntime.ts";
import { formatSceneValueDisplay } from "../scene/SceneValueDisplay.ts";
import { drawSceneText, getSceneTextTextureSize } from "../scene/SceneTextRenderer.ts";


export interface RotaryKnobTarget {
    nodeId: string
    /** World-space center of the knob's front face. */
    center: Vector3
    /** Unit world-space normal of the front face. */
    normal: Vector3
    /** World-space radius. */
    radius: number
    kind?: "rotary" | "slider" | "display"
    /** Sliders: world-space vector from the minimum to the maximum handle position. */
    travel?: Vector3
    /** Sliders: world-space ends of the track the handle slides along. */
    trackStart?: Vector3
    trackEnd?: Vector3
    /** Value displays: viewer-right/up unit axes and world-space screen dimensions. */
    right?: Vector3
    up?: Vector3
    width?: number
    height?: number
}

export interface KnobCursorState {
    position: Vector3
    normal: Vector3
    radius: number
    snapped: boolean
    locked: boolean
    /** Cursor outline; defaults to the knob ring. */
    shape?: "ring" | "switch" | "key" | "slider" | "lamp" | "display"
    /** In-plane size and up direction for non-ring shapes. */
    width?: number
    height?: number
    up?: Vector3
}

export interface CursorGeometry {
    position: Vector3
    normal: Vector3
    up: Vector3
    width: number
    height: number
}

export class WamGui3DPane implements IContentRenderer{
    
    element = html.a`<div class="center_pane"></div>`
    container: TransformNode
    readonly camera: ArcRotateCamera
    engine: Engine
    scene: Scene
    private readonly canvas: HTMLCanvasElement
    private gizmoManager: GizmoManager
    private readonly sceneNodes = new Map<string, TransformNode>()
    private readonly primitiveMeshes = new Map<string, Mesh>()
    private readonly keyboardMeshes = new Map<number, Mesh>()
    private readonly keyboardNoteSources = new Map<number, Set<string>>()
    private readonly keyboardMidiSources = new Map<number, Set<string>>()
    private readonly controllerKeyboardNotes = new Map<string, number>()
    private readonly controllerKnobCursors = new Map<string, { mesh: Mesh; material: StandardMaterial; shape: string; width: number; height: number }>()
    private readonly controllerKnobTargets = new Map<string, string>()
    private readonly controllerKnobClips = new Map<string, { mesh: Mesh; controllers: Set<string> }>()
    private readonly visualMeshes = new Map<string, Mesh>()
    private readonly dynamicText = new Map<string, { node: SceneVisualNode; texture: DynamicTexture }>()
    private readonly valueUnsubscribers: Array<() => void> = []
    private readonly sceneComponents = new Map<string, SceneComponentRuntime>()
    private componentAdapter: SceneComponentAdapter | null = null
    private componentParameters: ReadonlyMap<string, SceneParameterMetadata> | null = null
    private midiActivityUnsubscriber: (() => void) | null = null
    private midiActivityTimeout: ReturnType<typeof setTimeout> | null = null
    private materialAssets: SceneMaterialAssets = new Map()
    private readonly wiredGizmos = new WeakSet<object>()
    private sceneDocument: WamGuiSceneDocument | null = null
    private selectedSceneNode: string | null = null
    private transformSpace: SceneTransformSpace = "local"
    private onSceneTransformStart: (() => void) | null = null
    private onSceneTransformEnd: ((nodeId: string, transform: SceneTransform) => void) | null = null
    private renderLoopStarted = false
    private sceneInteractionObserver: (() => void) | null = null
    private activeInteractionNode: string | null = null
    private activeKeyboardNote: number | null = null
    private valueDisplayRefresh = 0
    onKeyboardNoteChange: (note: number, pressed: boolean) => void = () => {}
    private interactionStartPointerX = 0
    private interactionStartPointer = 0
    private interactionStartRotation = 0
    private interactionStartValue = 0
    declare key_handler: (e:KeyboardEvent)=>void

    constructor(){
        let canvas= html.a`<canvas width=500 height=500></canvas>` as HTMLCanvasElement
        this.canvas = canvas
        this.element.appendChild(canvas)

        canvas.classList.add("container")
        canvas.style.cssText = `
            display: flex;
            width: 100%;
            height: 100%;
            min-width: 0;
            min-height: 0;
        `
        
        let ctx= canvas.getContext("webgl2");
        this.engine= new Engine(ctx);
        this.scene= new Scene(this.engine);
        this.scene.createDefaultLight();
        this.scene.clearColor = new Color4(0,0,0,0)
    
        this.camera = new ArcRotateCamera("camera", Math.PI/2, Math.PI/3, 1.7, new Vector3(0,0,0), this.scene);
        this.camera.minZ = 0.05
        this.camera.wheelPrecision = 100
        this.camera.lowerRadiusLimit = 0.25
        this.camera.upperRadiusLimit = 20
        this.camera.panningSensibility = 1000
        this.camera.attachControl(false, false, 2)
        this.camera.setTarget(Vector3.Zero())
    
        this.container = new TransformNode("node_container", this.scene)
        this.gizmoManager = new GizmoManager(this.scene)
        this.gizmoManager.usePointerToAttachGizmos = false
        this.gizmoManager.positionGizmoEnabled = true
        this.gizmoManager.rotationGizmoEnabled = false
        this.gizmoManager.scaleGizmoEnabled = false
        this.gizmoManager.onAttachedToNodeObservable.add(() => {
            const gizmos = [
                this.gizmoManager.gizmos.positionGizmo,
                this.gizmoManager.gizmos.rotationGizmo,
                this.gizmoManager.gizmos.scaleGizmo,
            ]
            for (const gizmo of gizmos) {
                if (!gizmo || this.wiredGizmos.has(gizmo)) continue
                this.wiredGizmos.add(gizmo)
                gizmo.onDragStartObservable.add(() => this.onSceneTransformStart?.())
                gizmo.onDragEndObservable.add(() => this.finishSceneTransform())
            }
        })
        this.setupSceneInteraction()
    }

    setSceneDocument(
        document: WamGuiSceneDocument | null,
        selectedNodeId: string | null,
        onTransformStart: () => void,
        onTransformEnd: (nodeId: string, transform: SceneTransform) => void,
    ): void {
        this.releaseKeyboardNote()
        this.releaseControllerKeyboardNotes()
        this.releaseControllerKnobClips()
        this.sceneDocument = document
        this.selectedSceneNode = selectedNodeId
        this.onSceneTransformStart = onTransformStart
        this.onSceneTransformEnd = onTransformEnd
        const nodes = new Set(document?.nodes.map(node => node.id) ?? [])
        for (const [id, runtimeNode] of this.sceneNodes) {
            if (!nodes.has(id)) {
                runtimeNode.dispose()
                this.sceneNodes.delete(id)
            }

        }
        for (const mesh of this.primitiveMeshes.values()) {
            mesh.material?.dispose()
            mesh.dispose()
        }
        this.primitiveMeshes.clear()
        this.keyboardMeshes.clear()
        for (const mesh of this.visualMeshes.values()) {
            mesh.material?.dispose()
            mesh.dispose()
        }
        this.visualMeshes.clear()
        this.dynamicText.clear()
        for (const node of document?.nodes ?? []) {
            let runtimeNode = this.sceneNodes.get(node.id)
            if (!runtimeNode) {
                runtimeNode = new TransformNode(`scene-editor:${node.id}`, this.scene)
                this.sceneNodes.set(node.id, runtimeNode)
            }
            runtimeNode.parent = null
        }
        for (const node of document?.nodes ?? []) {
            const runtimeNode = this.sceneNodes.get(node.id)!
            runtimeNode.parent = node.parent === null ? null : this.sceneNodes.get(node.parent) ?? null
            runtimeNode.position.set(...node.transform.position)
            runtimeNode.rotationQuaternion = Quaternion.RotationYawPitchRoll(
                node.transform.rotation[1],
                node.transform.rotation[0],
                node.transform.rotation[2],
            )
            runtimeNode.scaling.set(...node.transform.scale)
            runtimeNode.setPivotPoint(new Vector3(...node.pivot))
            runtimeNode.setEnabled(this.isEffectivelyVisible(node.id))
            if (node.kind === "primitive") {
                const mesh = createScenePrimitiveMesh(this.scene, node)
                mesh.parent = runtimeNode
                mesh.position.set(0, 0, 0)
                const keyboardNote = this.keyboardNoteForNode(node.id)
                mesh.metadata = {
                    ...(mesh.metadata ?? {}),
                    sceneInteractiveNodeId: this.findInteractiveAncestor(node.id),
                    ...(node.interaction_value === undefined
                        ? {}
                        : { sceneInteractionValue: node.interaction_value }),
                    ...(keyboardNote === null ? {} : { sceneKeyboardNote: keyboardNote }),
                }
                this.applyMaterial(mesh, node.material_refs, document?.materials ?? [])
                this.primitiveMeshes.set(node.id, mesh)
                if (keyboardNote !== null) {
                    this.keyboardMeshes.set(keyboardNote, mesh)
                    this.updateKeyboardMesh(keyboardNote)
                }
            }
            if (node.kind === "visual" && node.visual_type === "text") {
                const mesh = this.createTextMesh(node)
                mesh.parent = runtimeNode
                this.visualMeshes.set(node.id, mesh)
            }
        }
        this.attachSelectedSceneNode()
        this.refreshSceneComponents()
    }

    setSceneComponentAdapter(
        adapter: SceneComponentAdapter | null,
        parameters: ReadonlyMap<string, SceneParameterMetadata> | null = null,
    ): void {
        this.componentAdapter = adapter
        this.componentParameters = parameters
        this.refreshSceneComponents()
    }

    activateControllerControl(nodeId: string, selectedValue?: number): void {
        const node = this.sceneDocument?.nodes.find(candidate => candidate.id === nodeId)
        if (node?.kind !== "interactive") return
        const component = this.sceneComponents.get(nodeId)
        if (typeof selectedValue === "number") {
            if (component) this.setComponentValue(nodeId, component, selectedValue)
            return
        }
        if (node.interaction.behavior !== "toggle") return
        if (component) {
            const isProgramSelect = typeof node.interaction.binding?.endpoint_id === "string"
                && /^pro54:program-select-[1-8]$/.test(node.interaction.binding.endpoint_id)
            this.setComponentValue(
                nodeId,
                component,
                isProgramSelect ? 1 : (component.normalizedValue > 0.5 ? 0 : 1),
            )
            return
        }
        const runtimeNode = this.sceneNodes.get(nodeId)
        if (!runtimeNode) return
        const rotation = runtimeNode.rotationQuaternion?.toEulerAngles()
        const nextOn = (rotation?.z ?? 0) < 0
        runtimeNode.rotationQuaternion = Quaternion.RotationYawPitchRoll(0, 0, nextOn ? 0.18 : -0.18)
        this.persistInteractionRotation(nodeId, runtimeNode, nextOn ? 0.18 : -0.18)
    }

    setSceneMaterialAssets(assets: SceneMaterialAssets): void {
        this.materialAssets = assets
        if (this.sceneDocument) {
            this.setSceneDocument(
                this.sceneDocument,
                this.selectedSceneNode,
                this.onSceneTransformStart ?? (() => {}),
                this.onSceneTransformEnd ?? (() => {}),
            )
        }
    }

    setSceneTransformMode(mode: "position" | "rotation" | "scale", space: SceneTransformSpace): void {
        this.transformSpace = space
        this.gizmoManager.positionGizmoEnabled = mode === "position"
        this.gizmoManager.rotationGizmoEnabled = mode === "rotation"
        this.gizmoManager.scaleGizmoEnabled = mode === "scale"
        this.updateGizmoSpace()
    }

    setSceneSnapSettings(settings: SceneSnapSettings): void {
        const position = this.gizmoManager.gizmos.positionGizmo
        const rotation = this.gizmoManager.gizmos.rotationGizmo
        const scale = this.gizmoManager.gizmos.scaleGizmo
        if (position) position.snapDistance = settings.translation.enabled ? settings.translation.increment : 0
        if (rotation) rotation.snapDistance = settings.rotation.enabled ? settings.rotation.increment : 0
        if (scale) scale.snapDistance = settings.scale.enabled ? settings.scale.increment : 0
    }

    focusSceneNode(nodeId: string): void {
        const node = this.sceneNodes.get(nodeId)
        if (!node) throw new RangeError(`Unknown scene node ID "${nodeId}"`)
        this.camera.setTarget(node.getAbsolutePosition())
    }

    fitScene(): void {
        const meshes = [...this.primitiveMeshes.values(), ...this.visualMeshes.values()]
            .filter(mesh => mesh.isEnabled())
        if (meshes.length === 0 && this.sceneNodes.size === 0) {
            this.camera.setTarget(Vector3.Zero())
            this.camera.radius = 1.7
            return
        }
        const bounds = meshes.map(mesh => {
            mesh.computeWorldMatrix(true)
            const box = mesh.getBoundingInfo().boundingBox
            return { min: box.minimumWorld, max: box.maximumWorld }
        })
        const points = bounds.length > 0
            ? []
            : [...this.sceneNodes.values()].map(node => node.getAbsolutePosition())
        const allPoints = bounds.flatMap(box => [box.min, box.max]).concat(points)
        const min = allPoints.reduce((result, point) => Vector3.Minimize(result, point), allPoints[0].clone())
        const max = allPoints.reduce((result, point) => Vector3.Maximize(result, point), allPoints[0].clone())
        const center = min.add(max).scale(0.5)
        const boundingRadius = Vector3.Distance(min, max) / 2
        const aspectRatio = this.engine.getAspectRatio(this.camera)
        const verticalFov = this.camera.fov
        const horizontalFov = 2 * Math.atan(Math.tan(verticalFov / 2) * aspectRatio)
        const limitingFov = Math.min(verticalFov, horizontalFov)
        const idealRadius = boundingRadius > 0
            ? boundingRadius / Math.sin(limitingFov / 2) * 1.15
            : 0.5
        const maxRadius = this.camera.upperRadiusLimit ?? 20
        if (idealRadius > maxRadius) {
            this.camera.upperRadiusLimit = idealRadius
        }
        this.camera.setTarget(center)
        this.camera.radius = Math.max(this.camera.lowerRadiusLimit ?? 0.25, idealRadius)
    }

    setSceneRootTransform(position: Vector3, scale: number, rotation = Quaternion.Identity()): void {
        if (
            !Number.isFinite(position.x)
            || !Number.isFinite(position.y)
            || !Number.isFinite(position.z)
            || !Number.isFinite(scale)
            || scale <= 0
            || !Number.isFinite(rotation.x)
            || !Number.isFinite(rotation.y)
            || !Number.isFinite(rotation.z)
            || !Number.isFinite(rotation.w)
        ) {
            throw new RangeError("The scene root transform must use finite coordinates, rotation, and a positive scale");
        }
        for (const node of this.sceneDocument?.nodes ?? []) {
            if (node.parent !== null) continue;
            const runtimeNode = this.sceneNodes.get(node.id);
            if (runtimeNode && runtimeNode.parent !== this.container) runtimeNode.parent = this.container;
        }
        this.container.position.copyFrom(position);
        this.container.scaling.setAll(scale);
        if (this.container.rotationQuaternion) this.container.rotationQuaternion.copyFrom(rotation);
        else this.container.rotationQuaternion = rotation.clone();
    }

    zoomIn(): void {
        this.camera.radius = Math.max(this.camera.lowerRadiusLimit ?? 0.25, this.camera.radius / 1.2)
    }

    zoomOut(): void {
        this.camera.radius = Math.min(this.camera.upperRadiusLimit ?? 20, this.camera.radius * 1.2)
    }

    resetZoom(): void {
        this.camera.radius = 1.7
    }

    setCanvasZoom(zoom: number): void {
        const size = `${Math.max(0.5, Math.min(3, zoom)) * 100}%`
        this.element.style.width = size
        this.element.style.height = size
        this.engine.resize()
    }

    init(_: GroupPanelPartInitParameters): void {
        this.startRenderLoop()
    }

    startRenderLoop(): void {
        if(this.renderLoopStarted) return
        this.renderLoopStarted = true
        //this.key_handler = (event)=>{
        //    switch(event.key){
        //        case "z": this.container.position.x+=0.1; break
        //        case "s": this.container.position.x-=0.1; break
        //        case "q": this.container.position.z-=0.1; break
        //        case "d": this.container.position.z+=0.1; break
        //    }
        //}
        //document.addEventListener("keypress", this.key_handler)

        this.engine.runRenderLoop(()=>this.scene.render())
    }

    dispose(): void {
        document.removeEventListener("keypress", this.key_handler)
        this.releaseKeyboardNote()
        this.releaseControllerKeyboardNotes()
        this.releaseControllerKnobClips()
        this.sceneInteractionObserver?.()
        this.sceneInteractionObserver = null
        this.midiActivityUnsubscriber?.()
        this.midiActivityUnsubscriber = null
        if (this.midiActivityTimeout !== null) clearTimeout(this.midiActivityTimeout)
        this.midiActivityTimeout = null
        for (const component of this.sceneComponents.values()) component.dispose()
        this.sceneComponents.clear()
        for (const unsubscribe of this.valueUnsubscribers) unsubscribe()
        this.valueUnsubscribers.length = 0
        this.engine.stopRenderLoop()
        this.gizmoManager.dispose()
        for (const node of this.sceneNodes.values()) node.dispose()
        this.sceneNodes.clear()
        for (const mesh of this.primitiveMeshes.values()) {
            mesh.material?.dispose()
            mesh.dispose()
        }
        this.primitiveMeshes.clear()
        for (const mesh of this.visualMeshes.values()) {
            mesh.material?.dispose()
            mesh.dispose()
        }
        this.visualMeshes.clear()
        this.renderLoopStarted = false
    }

    private attachSelectedSceneNode(): void {
        const node = this.selectedSceneNode === null ? null : this.sceneNodes.get(this.selectedSceneNode) ?? null
        const selectedDocumentNode = this.sceneDocument?.nodes.find(candidate => candidate.id === this.selectedSceneNode)
        const locked = selectedDocumentNode?.locked === true
            || (selectedDocumentNode?.parent ? this.isAncestorLocked(selectedDocumentNode.parent) : false)
        this.gizmoManager.attachToNode(locked ? null : node)
        this.updateGizmoSpace()
    }

    private isAncestorLocked(nodeId: string): boolean {
        const node = this.sceneDocument?.nodes.find(candidate => candidate.id === nodeId)
        if (!node) return false
        return node.locked || (node.parent !== null && this.isAncestorLocked(node.parent))
    }

    private isEffectivelyVisible(nodeId: string): boolean {
        const node = this.sceneDocument?.nodes.find(candidate => candidate.id === nodeId)
        if (!node || !node.visible) return false
        return node.parent === null || this.isEffectivelyVisible(node.parent)
    }

    private findInteractiveAncestor(nodeId: string): string | null {
        let node = this.sceneDocument?.nodes.find(candidate => candidate.id === nodeId)
        while (node) {
            if (node.kind === "interactive") return node.id
            node = node.parent === null
                ? undefined
                : this.sceneDocument?.nodes.find(candidate => candidate.id === node!.parent)
        }
        return null
    }

    private keyboardNoteForNode(nodeId: string): number | null {
        const document = this.sceneDocument
        if (!document) return null
        const extension = document.vendor_extension
        if (!extension || typeof extension !== "object" || Array.isArray(extension)) return null
        const keyboard = (extension as Record<string, unknown>).keyboard
        if (!keyboard || typeof keyboard !== "object" || Array.isArray(keyboard)) return null
        const spec = keyboard as Record<string, unknown>
        if (typeof spec.node_id !== "string" || !Array.isArray(spec.range) || spec.range.length !== 2) return null
        const [minimum, maximum] = spec.range
        if (typeof minimum !== "number" || typeof maximum !== "number") return null
        const match = /^(?:White|Black)Key_(\d+)$/.exec(nodeId)
        if (!match) return null
        const note = Number(match[1])
        if (!Number.isInteger(note) || note < minimum || note > maximum) return null
        let current = document.nodes.find(node => node.id === nodeId)
        while (current) {
            if (current.id === spec.node_id) return note
            current = current.parent === null
                ? undefined
                : document.nodes.find(node => node.id === current!.parent)
        }
        return null
    }

    private startKeyboardNote(note: number): void {
        if (this.activeKeyboardNote === note) return
        this.releaseKeyboardNote()
        this.activeKeyboardNote = note
        this.setKeyboardNoteFromSource(note, "3d", true)
    }

    private releaseKeyboardNote(): void {
        const note = this.activeKeyboardNote
        if (note === null) return
        this.setKeyboardNoteFromSource(note, "3d", false)
        this.activeKeyboardNote = null
    }

    setKeyboardNoteFromWam(note: number, pressed: boolean): void {
        this.setKeyboardNoteVisualState(note, "wam", pressed)
    }

    setKeyboardNoteFromController(controllerId: string, note: number | null): void {
        const nextNote = note !== null && Number.isInteger(note) && note >= 0 && note <= 127
            ? note
            : null
        const previousNote = this.controllerKeyboardNotes.get(controllerId)
        if ((previousNote ?? null) === nextNote) return
        const source = `xr:${controllerId}`
        if (previousNote !== undefined) {
            this.controllerKeyboardNotes.delete(controllerId)
            this.setKeyboardNoteFromSource(previousNote, source, false)
        }
        if (nextNote !== null) {
            this.controllerKeyboardNotes.set(controllerId, nextNote)
            this.setKeyboardNoteFromSource(nextNote, source, true)
        }
    }

    releaseControllerKeyboardNotes(): void {
        for (const controllerId of [...this.controllerKeyboardNotes.keys()]) {
            this.setKeyboardNoteFromController(controllerId, null)
        }
    }

    setControllerKnobClip(controllerId: string, nodeId: string | null): void {
        const previousNodeId = this.controllerKnobTargets.get(controllerId)
        if (previousNodeId === nodeId) return
        if (previousNodeId) {
            const previousClip = this.controllerKnobClips.get(previousNodeId)
            previousClip?.controllers.delete(controllerId)
            if (previousClip?.controllers.size === 0) {
                previousClip.mesh.material?.dispose()
                previousClip.mesh.dispose()
                this.controllerKnobClips.delete(previousNodeId)
            }
            this.controllerKnobTargets.delete(controllerId)
        }
        if (!nodeId) return

        const node = this.sceneDocument?.nodes.find(candidate => candidate.id === nodeId)
        const runtimeNode = this.sceneNodes.get(nodeId)
        const body = this.sceneDocument?.nodes.find(candidate =>
            candidate.kind === "primitive" && candidate.parent === nodeId && candidate.id.endsWith("_Body"),
        )
        if (
            node?.kind !== "interactive"
            || node.interaction.behavior !== "rotary"
            || !runtimeNode
            || body?.kind !== "primitive"
        ) return
        const diameter = body.geometry.parameters.diameter
        const height = body.geometry.parameters.height
        if (!Number.isFinite(diameter) || !Number.isFinite(height) || diameter <= 0 || height <= 0) return

        let clip = this.controllerKnobClips.get(nodeId)
        if (!clip) {
            const mesh = MeshBuilder.CreateTorus(`knob-clip:${nodeId}`, {
                diameter: diameter * 1.14,
                thickness: Math.min(0.003, Math.max(0.0015, diameter * 0.06)),
                tessellation: 48,
            }, this.scene)
            mesh.parent = runtimeNode
            mesh.position.set(0, 0, body.transform.position[2] + height / 2 + 0.0015)
            mesh.isPickable = false
            const material = new StandardMaterial(`knob-clip-material:${nodeId}`, this.scene)
            material.disableLighting = true
            material.diffuseColor = new Color3(0.82, 0.82, 0.78)
            material.emissiveColor = new Color3(0.28, 0.28, 0.25)
            material.alpha = 0.88
            material.backFaceCulling = false
            mesh.material = material
            clip = { mesh, controllers: new Set() }
            this.controllerKnobClips.set(nodeId, clip)
        }
        clip.controllers.add(controllerId)
        this.controllerKnobTargets.set(controllerId, nodeId)
    }

    releaseControllerKnobClips(): void {
        for (const controllerId of [...this.controllerKnobTargets.keys()]) {
            this.setControllerKnobClip(controllerId, null)
        }
        for (const controllerId of [...this.controllerKnobCursors.keys()]) {
            this.setControllerKnobCursor(controllerId, null)
        }
    }

    /** World-space description of every rotary knob that can be dialed from a distance. */
    getRotaryKnobTargets(): RotaryKnobTarget[] {
        const targets: RotaryKnobTarget[] = []
        const document = this.sceneDocument
        if (!document) return targets
        for (const node of document.nodes) {
            if (node.kind !== "interactive" || node.interaction.behavior !== "rotary") continue
            const runtimeNode = this.sceneNodes.get(node.id)
            const body = document.nodes.find(candidate =>
                candidate.kind === "primitive" && candidate.parent === node.id && candidate.id.endsWith("_Body"),
            )
            if (!runtimeNode || body?.kind !== "primitive") continue
            const diameter = body.geometry.parameters.diameter
            const height = body.geometry.parameters.height
            if (!Number.isFinite(diameter) || !Number.isFinite(height) || diameter <= 0 || height <= 0) continue
            const parentWorld = runtimeNode.parent?.computeWorldMatrix(true) ?? Matrix.Identity()
            const local = new Vector3(
                runtimeNode.position.x + body.transform.position[0],
                runtimeNode.position.y + body.transform.position[1],
                runtimeNode.position.z + body.transform.position[2] + height / 2,
            )
            const center = Vector3.TransformCoordinates(local, parentWorld)
            const normal = Vector3.TransformNormal(new Vector3(0, 0, 1), parentWorld)
            const scale = normal.length()
            if (scale < 1e-9) continue
            normal.scaleInPlace(1 / scale)
            targets.push({ nodeId: node.id, center, normal, radius: diameter / 2 * scale })
        }
        return targets
    }

    /** World-space description of every slider (pitch, mod, ...) that can be dialed from a distance. */
    getSliderTargets(): RotaryKnobTarget[] {
        const targets: RotaryKnobTarget[] = []
        const document = this.sceneDocument
        if (!document) return targets
        for (const node of document.nodes) {
            if (node.kind !== "interactive" || node.interaction.behavior !== "slider") continue
            const runtimeNode = this.sceneNodes.get(node.id)
            const component = this.sceneComponents.get(node.id)
            const minPosition = node.interaction.min_pose?.position
            const maxPosition = node.interaction.max_pose?.position
            if (!runtimeNode || !component || !minPosition || !maxPosition) continue
            const parentWorld = runtimeNode.parent?.computeWorldMatrix(true) ?? Matrix.Identity()
            const center = Vector3.TransformCoordinates(runtimeNode.position, parentWorld)
            const travel = Vector3.TransformNormal(
                new Vector3(maxPosition[0] - minPosition[0], maxPosition[1] - minPosition[1], maxPosition[2] - minPosition[2]),
                parentWorld,
            )
            if (travel.length() < 1e-9) continue
            const normal = Vector3.TransformNormal(new Vector3(0, 0, 1), parentWorld)
            const scale = normal.length()
            if (scale < 1e-9) continue
            normal.scaleInPlace(1 / scale)
            const value = component.normalizedValue
            targets.push({
                nodeId: node.id,
                center,
                normal,
                radius: 0.02 * scale,
                kind: "slider",
                travel,
                trackStart: center.subtract(travel.scale(value)),
                trackEnd: center.add(travel.scale(1 - value)),
            })
        }
        return targets
    }

    /** World-space description of every interactive parameter value display (e.g., Voices screen). */
    getValueDisplayTargets(): RotaryKnobTarget[] {
        const targets: RotaryKnobTarget[] = []
        const document = this.sceneDocument
        if (!document) return targets
        for (const node of document.nodes) {
            if (
                node.kind !== "interactive"
                || node.interaction.behavior !== "rotary"
                || node.interaction.binding?.endpoint_type !== "parameter"
            ) continue
            const runtimeNode = this.sceneNodes.get(node.id)
            const frame = document.nodes.find(candidate =>
                candidate.kind === "primitive" && candidate.parent === node.id && candidate.id.endsWith("_ScreenFrame"),
            )
            if (!runtimeNode || frame?.kind !== "primitive") continue
            const width = frame.geometry.parameters.width
            const height = frame.geometry.parameters.height
            const depth = frame.geometry.parameters.depth ?? 0
            if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) continue
            const parentWorld = runtimeNode.parent?.computeWorldMatrix(true) ?? Matrix.Identity()
            const local = new Vector3(
                runtimeNode.position.x + frame.transform.position[0],
                runtimeNode.position.y + frame.transform.position[1],
                runtimeNode.position.z + frame.transform.position[2] + depth / 2,
            )
            const center = Vector3.TransformCoordinates(local, parentWorld)
            const normal = Vector3.TransformNormal(new Vector3(0, 0, 1), parentWorld)
            const scale = normal.length()
            if (scale < 1e-9) continue
            normal.scaleInPlace(1 / scale)
            const up = Vector3.TransformNormal(new Vector3(0, 1, 0), parentWorld).normalize()
            const right = Vector3.Cross(normal, up).normalize()
            targets.push({
                nodeId: node.id,
                center,
                normal,
                radius: Math.max(width, height) / 2 * scale,
                kind: "display",
                right,
                up,
                width: width * scale,
                height: height * scale,
            })
        }
        return targets
    }

    getKnobNormalizedValue(nodeId: string): number | null {
        const component = this.sceneComponents.get(nodeId)
        if (component) return component.normalizedValue
        const runtimeNode = this.sceneNodes.get(nodeId)
        if (!runtimeNode) return null
        const z = runtimeNode.rotationQuaternion?.toEulerAngles().z ?? runtimeNode.rotation.z
        return Math.max(0, Math.min(1, (z + 2.356194) / (2 * 2.356194)))
    }

    /** Sets a knob to a normalized value (clamped to its minimum/maximum limits). */
    setKnobNormalizedValue(nodeId: string, value: number): void {
        if (!Number.isFinite(value)) return
        const clamped = Math.max(0, Math.min(1, value))
        const component = this.sceneComponents.get(nodeId)
        if (component) {
            this.setComponentValue(nodeId, component, clamped)
            return
        }
        const runtimeNode = this.sceneNodes.get(nodeId)
        if (!runtimeNode) return
        const angle = (clamped * 2 - 1) * 2.356194
        runtimeNode.rotationQuaternion = Quaternion.RotationYawPitchRoll(0, 0, angle)
        this.persistInteractionRotation(nodeId, runtimeNode, angle)
    }

    /**
     * Shows (or hides, when `cursor` is null) the cursor of a controller laser.
     * The cursor morphs into the shape of the targeted control: a ring for knobs, a capsule with
     * arrows for sliders, a rocker outline for switches and a sharp rectangle for keyboard keys.
     */
    setControllerKnobCursor(controllerId: string, cursor: KnobCursorState | null): void {
        let entry = this.controllerKnobCursors.get(controllerId)
        if (!cursor) {
            if (entry) {
                entry.mesh.dispose()
                entry.material.dispose()
                this.controllerKnobCursors.delete(controllerId)
            }
            return
        }
        const shape = cursor.shape ?? "ring"
        const width = cursor.width ?? 0
        const height = cursor.height ?? 0
        if (!entry) {
            const material = new StandardMaterial(`knob-cursor-material:${controllerId}`, this.scene)
            material.disableLighting = true
            material.backFaceCulling = false
            material.disableDepthWrite = true
            entry = { mesh: null as unknown as Mesh, material, shape: "none", width: 0, height: 0 }
            this.controllerKnobCursors.set(controllerId, entry)
        }
        const changed = entry.shape !== shape
            || (shape !== "ring" && (Math.abs(entry.width - width) > entry.width * 0.03 || Math.abs(entry.height - height) > entry.height * 0.03))
        if (changed) {
            entry.mesh?.dispose()
            entry.mesh = shape === "ring"
                ? MeshBuilder.CreateTorus(`knob-cursor:${controllerId}`, { diameter: 1, thickness: 0.07, tessellation: 48 }, this.scene)
                : this.buildCursorShapeMesh(`knob-cursor:${controllerId}`, shape, width, height)
            entry.mesh.isPickable = false
            entry.mesh.renderingGroupId = 1
            entry.mesh.material = entry.material
            entry.shape = shape
            entry.width = width
            entry.height = height
        }
        const { mesh, material } = entry
        mesh.position.copyFrom(cursor.position)
        if (shape === "ring") {
            const diameter = cursor.snapped ? cursor.radius * 2.5 : Math.max(cursor.radius * 0.7, 0.012)
            mesh.scaling.setAll(diameter)
            // A torus lies in its local XZ plane (axis = +Y); align that axis with the knob normal.
            const axis = Vector3.Cross(new Vector3(0, 1, 0), cursor.normal)
            const axisLength = axis.length()
            const dot = Math.max(-1, Math.min(1, Vector3.Dot(new Vector3(0, 1, 0), cursor.normal)))
            mesh.rotationQuaternion = axisLength < 1e-6
                ? (dot >= 0 ? Quaternion.Identity() : Quaternion.RotationAxis(new Vector3(1, 0, 0), Math.PI))
                : Quaternion.RotationAxis(axis.scale(1 / axisLength), Math.acos(dot))
        } else {
            // Shape meshes are built in the XY plane facing +Z: orient Z to the normal and Y to `up`.
            mesh.scaling.setAll(1)
            const z = cursor.normal.normalizeToNew()
            let y = (cursor.up ?? new Vector3(0, 1, 0)).clone()
            y.subtractInPlace(z.scale(Vector3.Dot(y, z)))
            if (y.lengthSquared() < 1e-8) y = Math.abs(z.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0)
            y.normalize()
            const x = Vector3.Cross(y, z).normalize()
            const matrix = new Matrix()
            Matrix.FromXYZAxesToRef(x, y, z, matrix)
            mesh.rotationQuaternion = Quaternion.FromRotationMatrix(matrix)
        }
        const color = cursor.locked
            ? new Color3(1, 0.62, 0.1)
            : cursor.snapped
                ? new Color3(0.2, 0.9, 1)
                : new Color3(1, 1, 1)
        material.emissiveColor = color
        material.diffuseColor = color
        material.alpha = cursor.snapped ? 0.95 : 0.7
    }

    private buildCursorShapeMesh(name: string, shape: "switch" | "key" | "slider" | "lamp" | "display", width: number, height: number): Mesh {
        const thickness = Math.min(0.004, Math.max(0.0012, Math.min(width, height) * 0.07))
        const loop = (points: Vector3[]): Vector3[] => [...points, points[0]]
        const roundedRect = (w: number, h: number, radius: number): Vector3[] => {
            const r = Math.max(0, Math.min(radius, w / 2, h / 2))
            const points: Vector3[] = []
            const corners: Array<[number, number, number]> = [
                [w / 2 - r, h / 2 - r, 0],
                [-w / 2 + r, h / 2 - r, Math.PI / 2],
                [-w / 2 + r, -h / 2 + r, Math.PI],
                [w / 2 - r, -h / 2 + r, Math.PI * 1.5],
            ]
            for (const [cx, cy, start] of corners) {
                if (r < 1e-6) {
                    points.push(new Vector3(cx, cy, 0))
                    continue
                }
                for (let step = 0; step <= 6; step++) {
                    const angle = start + step / 6 * Math.PI / 2
                    points.push(new Vector3(cx + Math.cos(angle) * r, cy + Math.sin(angle) * r, 0))
                }
            }
            return loop(points)
        }
        const paths: Vector3[][] = []
        if (shape === "key") {
            paths.push(roundedRect(width, height, Math.min(width, height) * 0.06))
        } else if (shape === "switch") {
            paths.push(roundedRect(width, height, Math.min(width, height) * 0.3))
        } else if (shape === "lamp") {
            const r = Math.max(width, height) / 2
            const circle: Vector3[] = []
            for (let step = 0; step < 28; step++) {
                const angle = step / 28 * Math.PI * 2
                circle.push(new Vector3(Math.cos(angle) * r, Math.sin(angle) * r, 0))
            }
            paths.push(loop(circle))
            const inner = r * 1.25
            const outer = r * 1.75
            for (let i = 0; i < 4; i++) {
                const angle = i * Math.PI / 2
                const cos = Math.cos(angle)
                const sin = Math.sin(angle)
                paths.push([
                    new Vector3(cos * inner, sin * inner, 0),
                    new Vector3(cos * outer, sin * outer, 0),
                ])
            }
        } else if (shape === "display") {
            paths.push(roundedRect(width, height, Math.min(width, height) * 0.14))
            const arrow = Math.min(width, height) * 0.16
            const gap = Math.min(width, height) * 0.14
            paths.push([
                new Vector3(-arrow, height / 2 + gap, 0),
                new Vector3(0, height / 2 + gap + arrow, 0),
                new Vector3(arrow, height / 2 + gap, 0),
            ])
            paths.push([
                new Vector3(-arrow, -height / 2 - gap, 0),
                new Vector3(0, -height / 2 - gap - arrow, 0),
                new Vector3(arrow, -height / 2 - gap, 0),
            ])
            paths.push([
                new Vector3(width / 2 + gap, -arrow, 0),
                new Vector3(width / 2 + gap + arrow, 0, 0),
                new Vector3(width / 2 + gap, arrow, 0),
            ])
            paths.push([
                new Vector3(-width / 2 - gap, -arrow, 0),
                new Vector3(-width / 2 - gap - arrow, 0, 0),
                new Vector3(-width / 2 - gap, arrow, 0),
            ])
        } else {
            paths.push(roundedRect(width, height, width / 2))
            const arrow = width * 0.4
            const gap = width * 0.3
            paths.push([
                new Vector3(-arrow, height / 2 + gap, 0),
                new Vector3(0, height / 2 + gap + arrow, 0),
                new Vector3(arrow, height / 2 + gap, 0),
            ])
            paths.push([
                new Vector3(-arrow, -height / 2 - gap, 0),
                new Vector3(0, -height / 2 - gap - arrow, 0),
                new Vector3(arrow, -height / 2 - gap, 0),
            ])
        }
        const parts = paths.map((path, index) => MeshBuilder.CreateTube(`${name}:${index}`, {
            path,
            radius: thickness / 2,
            tessellation: 6,
            cap: Mesh.CAP_ALL,
        }, this.scene))
        const merged = Mesh.MergeMeshes(parts, true, true)
        if (!merged) throw new Error("Unable to build the controller cursor shape")
        merged.name = name
        return merged
    }

    /**
     * World-space cursor geometry around the visual parts of an interactive node (switch, slider...),
     * lying on the face turned toward `eye`.
     */
    getNodeCursorGeometry(nodeId: string, eye: Vector3): CursorGeometry | null {
        const runtimeNode = this.sceneNodes.get(nodeId)
        if (!runtimeNode) return null
        const parentWorld = runtimeNode.parent?.computeWorldMatrix(true) ?? Matrix.Identity()
        const axis = (x: number, y: number, z: number): Vector3 =>
            Vector3.TransformNormal(new Vector3(x, y, z), parentWorld).normalize()
        const meshes = runtimeNode.getChildMeshes(false).filter(mesh => mesh.isPickable)
        return this.measureCursorGeometry(meshes, axis(1, 0, 0), axis(0, 1, 0), axis(0, 0, 1), eye, 1.25)
    }

    /** World-space cursor geometry on the top face of a keyboard key mesh. */
    getKeyCursorGeometry(mesh: AbstractMesh, eye: Vector3): CursorGeometry | null {
        const world = mesh.computeWorldMatrix(true)
        const axis = (x: number, y: number, z: number): Vector3 =>
            Vector3.TransformNormal(new Vector3(x, y, z), world).normalize()
        // Key boxes: x = width, y = height (press direction), z = length.
        return this.measureCursorGeometry([mesh], axis(1, 0, 0), axis(0, 0, 1), axis(0, 1, 0), eye, 1.08)
    }

    /**
     * Precisely finds the keyboard key hovered or directly pressed by a world-space fingertip.
     * Returns signed vertical height `dy` and unpressed `halfY` so the caller can enforce strict
     * one-way top-down activation (never triggering from underneath).
     */
    findKeyboardKeyAtPoint(
        worldPoint: Vector3,
        previouslyPressedNote: number | null = null,
    ): { note: number; mesh: AbstractMesh; dy: number; halfY: number; pressed: boolean; distance: number } | null {
        const blackPitchClasses = new Set([1, 3, 6, 8, 10])
        let best: {
            note: number
            mesh: AbstractMesh
            dy: number
            halfY: number
            pressed: boolean
            isBlack: boolean
            dx: number
            distance: number
        } | null = null

        for (const [note, mesh] of this.keyboardMeshes) {
            if (!mesh.isEnabled()) continue
            const world = mesh.computeWorldMatrix(true)
            const box = mesh.getBoundingInfo().boundingBox
            const center = box.centerWorld
            const xAxis = Vector3.TransformNormal(new Vector3(1, 0, 0), world)
            const yAxis = Vector3.TransformNormal(new Vector3(0, 1, 0), world)
            const zAxis = Vector3.TransformNormal(new Vector3(0, 0, 1), world)
            const scaleX = xAxis.length()
            const scaleY = yAxis.length()
            const scaleZ = zAxis.length()
            if (scaleX < 1e-6 || scaleY < 1e-6 || scaleZ < 1e-6) continue
            xAxis.scaleInPlace(1 / scaleX)
            yAxis.scaleInPlace(1 / scaleY)
            zAxis.scaleInPlace(1 / scaleZ)

            const halfX = box.extendSize.x * scaleX
            const unpressedScaleY = this.keyboardNoteSources.has(note) ? scaleY / 0.62 : scaleY
            const halfY = box.extendSize.y * unpressedScaleY
            const halfZ = box.extendSize.z * scaleZ

            const rel = worldPoint.subtract(center)
            const dx = Vector3.Dot(rel, xAxis)
            const dy = Vector3.Dot(rel, yAxis)
            const dz = Vector3.Dot(rel, zAxis)

            const isBlack = blackPitchClasses.has(((note % 12) + 12) % 12)
            const isSamePressed = note === previouslyPressedNote
            // Full key width (no dead gaps between keys) with slight sticky margin when holding;
            // exact closest lateral center (absDx) picks the right key when near a border.
            const maxDx = isBlack
                ? halfX * (isSamePressed ? 1.10 : 1.02)
                : halfX * (isSamePressed ? 1.08 : 1.02)
            if (Math.abs(dx) > maxDx || Math.abs(dz) > halfZ * 1.04) continue

            // Cover from slightly below midline up to hover zone; DirectTopDownKeyTracker enforces
            // strict one-way top-down crossing so underside hits never activate.
            const pressTop = halfY + (isSamePressed ? 0.012 : 0.004)
            const minDy = -halfY * 0.55
            const hoverTop = halfY + 0.038
            if (dy < minDy || dy > hoverTop) continue

            const pressed = dy <= pressTop
            const absDx = Math.abs(dx)
            const distance = Math.max(0, dy - halfY)
            if (
                !best
                || (isBlack !== best.isBlack && isBlack && Math.abs(dx) <= halfX * 0.96 && dy >= -halfY * 0.1)
                || (isBlack === best.isBlack && absDx < best.dx)
            ) {
                best = { note, mesh, dy, halfY, pressed, isBlack, dx: absDx, distance }
            }
        }
        return best
            ? {
                note: best.note,
                mesh: best.mesh,
                dy: best.dy,
                halfY: best.halfY,
                pressed: best.pressed,
                distance: best.distance,
            }
            : null
    }

    /**
     * World-space oriented bounding volume of the keyboard bed used as a physical hand collision
     * barrier (prevents hands from passing through keys from above or underneath).
     */
    getKeyboardCollisionVolume(): {
        center: Vector3
        xAxis: Vector3
        yAxis: Vector3
        zAxis: Vector3
        halfX: number
        topY: number
        bottomY: number
        halfZ: number
    } | null {
        let xAxis: Vector3 | null = null
        let yAxis: Vector3 | null = null
        let zAxis: Vector3 | null = null
        let minX = Infinity
        let maxX = -Infinity
        let minY = Infinity
        let maxY = -Infinity
        let minZ = Infinity
        let maxZ = -Infinity

        for (const [note, mesh] of this.keyboardMeshes) {
            if (!mesh.isEnabled()) continue
            const world = mesh.computeWorldMatrix(true)
            if (!xAxis || !yAxis || !zAxis) {
                xAxis = Vector3.TransformNormal(new Vector3(1, 0, 0), world)
                yAxis = Vector3.TransformNormal(new Vector3(0, 1, 0), world)
                zAxis = Vector3.TransformNormal(new Vector3(0, 0, 1), world)
                if (xAxis.lengthSquared() < 1e-8 || yAxis.lengthSquared() < 1e-8 || zAxis.lengthSquared() < 1e-8) {
                    xAxis = yAxis = zAxis = null
                    continue
                }
                xAxis.normalize()
                yAxis.normalize()
                zAxis.normalize()
            }
            const box = mesh.getBoundingInfo().boundingBox
            const isBlack = new Set([1, 3, 6, 8, 10]).has(((note % 12) + 12) % 12)
            for (const corner of box.vectorsWorld) {
                const px = Vector3.Dot(corner, xAxis)
                const py = Vector3.Dot(corner, yAxis)
                const pz = Vector3.Dot(corner, zAxis)
                if (px < minX) minX = px
                if (px > maxX) maxX = px
                if (py < minY) minY = py
                // Use white-key depressed top as the physical floor so black & white keys can depress naturally.
                if (!isBlack && py > maxY) maxY = py
                if (pz < minZ) minZ = pz
                if (pz > maxZ) maxZ = pz
            }
        }
        if (!xAxis || !yAxis || !zAxis || !Number.isFinite(minX) || !Number.isFinite(maxY)) return null
        const midX = (minX + maxX) * 0.5
        const midY = (minY + maxY) * 0.5
        const midZ = (minZ + maxZ) * 0.5
        const center = xAxis.scale(midX).add(yAxis.scale(midY)).add(zAxis.scale(midZ))
        // Pressed key top sits slightly below unpressed white-key top so fingers can depress keys then stop solidly.
        const keyHeight = Math.max(0.01, maxY - minY)
        return {
            center,
            xAxis,
            yAxis,
            zAxis,
            halfX: (maxX - minX) * 0.5,
            topY: (maxY - midY) - keyHeight * 0.30,
            bottomY: minY - midY,
            halfZ: (maxZ - minZ) * 0.5,
        }
    }

    /**
     * Magnetically picks the closest keyboard key to `ray` with black-key priority and smooth
     * sticky hysteresis on `currentNote` so hand-tracked pointing doesn't flicker between keys.
     */
    pickMagneticKeyboardKey(
        ray: Ray,
        currentNote: number | null = null,
        snapRadius = 0.028,
        stickyRadius = 0.045,
    ): { note: number; mesh: AbstractMesh; geometry: CursorGeometry; distance: number } | null {
        const blackPitchClasses = new Set([1, 3, 6, 8, 10])
        const rayDir = ray.direction.clone().normalize()
        const candidates: Array<{
            note: number
            mesh: AbstractMesh
            isBlack: boolean
            dist: number
            absDx: number
        }> = []

        for (const [note, mesh] of this.keyboardMeshes) {
            if (!mesh.isEnabled()) continue
            const world = mesh.computeWorldMatrix(true)
            const box = mesh.getBoundingInfo().boundingBox
            const center = box.centerWorld
            const xAxis = Vector3.TransformNormal(new Vector3(1, 0, 0), world)
            const yAxis = Vector3.TransformNormal(new Vector3(0, 1, 0), world)
            const zAxis = Vector3.TransformNormal(new Vector3(0, 0, 1), world)
            const scaleX = xAxis.length()
            const scaleY = yAxis.length()
            const scaleZ = zAxis.length()
            if (scaleX < 1e-6 || scaleY < 1e-6 || scaleZ < 1e-6) continue
            xAxis.scaleInPlace(1 / scaleX)
            yAxis.scaleInPlace(1 / scaleY)
            zAxis.scaleInPlace(1 / scaleZ)

            const halfX = box.extendSize.x * scaleX
            const unpressedScaleY = this.keyboardNoteSources.has(note) ? scaleY / 0.62 : scaleY
            const halfY = box.extendSize.y * unpressedScaleY
            const halfZ = box.extendSize.z * scaleZ

            const denom = Vector3.Dot(rayDir, yAxis)
            if (Math.abs(denom) < 1e-4) continue
            const topCenter = center.add(yAxis.scale(halfY))
            const t = Vector3.Dot(topCenter.subtract(ray.origin), yAxis) / denom
            if (t <= 0.02) continue

            const hit = ray.origin.add(rayDir.scale(t))
            const rel = hit.subtract(topCenter)
            const dx = Vector3.Dot(rel, xAxis)
            const dz = Vector3.Dot(rel, zAxis)
            const outX = Math.max(0, Math.abs(dx) - halfX)
            const outZ = Math.max(0, Math.abs(dz) - halfZ)
            const dist = Math.hypot(outX, outZ)
            if (dist > stickyRadius) continue

            candidates.push({
                note,
                mesh,
                isBlack: blackPitchClasses.has(((note % 12) + 12) % 12),
                dist,
                absDx: Math.abs(dx),
            })
        }

        if (candidates.length === 0) return null

        const currentCandidate = currentNote !== null
            ? candidates.find(candidate => candidate.note === currentNote) ?? null
            : null

        let bestSnap: (typeof candidates)[number] | null = null
        for (const candidate of candidates) {
            if (candidate.dist > snapRadius) continue
            if (
                !bestSnap
                || (candidate.dist === 0 && bestSnap.dist > 0)
                || (candidate.dist === 0 && bestSnap.dist === 0 && candidate.isBlack && !bestSnap.isBlack)
                || (candidate.dist === 0 && bestSnap.dist === 0 && candidate.isBlack === bestSnap.isBlack && candidate.absDx < bestSnap.absDx)
                || (candidate.dist > 0 && bestSnap.dist > 0 && candidate.dist < bestSnap.dist)
            ) {
                bestSnap = candidate
            }
        }

        let winner: (typeof candidates)[number] | null = bestSnap
        if (currentCandidate) {
            const clearlyBetter = bestSnap
                && bestSnap.note !== currentCandidate.note
                && (
                    (bestSnap.dist === 0 && currentCandidate.dist > 0)
                    || (bestSnap.dist === 0 && currentCandidate.dist === 0 && bestSnap.isBlack && !currentCandidate.isBlack)
                    || (bestSnap.dist === 0 && currentCandidate.dist === 0 && bestSnap.isBlack === currentCandidate.isBlack && bestSnap.absDx < currentCandidate.absDx * 0.85)
                    || (bestSnap.dist > 0 && bestSnap.dist < currentCandidate.dist * 0.85)
                )
            winner = clearlyBetter ? bestSnap : currentCandidate
        }
        if (!winner) return null

        const geometry = this.getKeyCursorGeometry(winner.mesh, ray.origin)
        if (!geometry) return null
        return { note: winner.note, mesh: winner.mesh, geometry, distance: winner.dist }
    }

    /**
     * Magnetically picks the closest keyboard key to a world-space point on/near the keyboard
     * plane (used for multi-finger distance playing so each finger maps to its own key).
     */
    pickMagneticKeyboardKeyAtPoint(
        worldPoint: Vector3,
        eye: Vector3,
        currentNote: number | null = null,
        snapRadius = 0.024,
        stickyRadius = 0.036,
    ): { note: number; mesh: AbstractMesh; geometry: CursorGeometry; distance: number } | null {
        const blackPitchClasses = new Set([1, 3, 6, 8, 10])
        const candidates: Array<{
            note: number
            mesh: AbstractMesh
            isBlack: boolean
            dist: number
            absDx: number
        }> = []

        for (const [note, mesh] of this.keyboardMeshes) {
            if (!mesh.isEnabled()) continue
            const world = mesh.computeWorldMatrix(true)
            const box = mesh.getBoundingInfo().boundingBox
            const center = box.centerWorld
            const xAxis = Vector3.TransformNormal(new Vector3(1, 0, 0), world)
            const yAxis = Vector3.TransformNormal(new Vector3(0, 1, 0), world)
            const zAxis = Vector3.TransformNormal(new Vector3(0, 0, 1), world)
            const scaleX = xAxis.length()
            const scaleY = yAxis.length()
            const scaleZ = zAxis.length()
            if (scaleX < 1e-6 || scaleY < 1e-6 || scaleZ < 1e-6) continue
            xAxis.scaleInPlace(1 / scaleX)
            yAxis.scaleInPlace(1 / scaleY)
            zAxis.scaleInPlace(1 / scaleZ)

            const halfX = box.extendSize.x * scaleX
            const unpressedScaleY = this.keyboardNoteSources.has(note) ? scaleY / 0.62 : scaleY
            const halfY = box.extendSize.y * unpressedScaleY
            const halfZ = box.extendSize.z * scaleZ
            const topCenter = center.add(yAxis.scale(halfY))

            const rel = worldPoint.subtract(topCenter)
            const dx = Vector3.Dot(rel, xAxis)
            const dz = Vector3.Dot(rel, zAxis)
            const outX = Math.max(0, Math.abs(dx) - halfX)
            const outZ = Math.max(0, Math.abs(dz) - halfZ)
            const dist = Math.hypot(outX, outZ)
            if (dist > stickyRadius) continue

            candidates.push({
                note,
                mesh,
                isBlack: blackPitchClasses.has(((note % 12) + 12) % 12),
                dist,
                absDx: Math.abs(dx),
            })
        }

        if (candidates.length === 0) return null

        const currentCandidate = currentNote !== null
            ? candidates.find(candidate => candidate.note === currentNote) ?? null
            : null

        let bestSnap: (typeof candidates)[number] | null = null
        for (const candidate of candidates) {
            if (candidate.dist > snapRadius) continue
            if (
                !bestSnap
                || (candidate.dist === 0 && bestSnap.dist > 0)
                || (candidate.dist === 0 && bestSnap.dist === 0 && candidate.isBlack && !bestSnap.isBlack)
                || (candidate.dist === 0 && bestSnap.dist === 0 && candidate.isBlack === bestSnap.isBlack && candidate.absDx < bestSnap.absDx)
                || (candidate.dist > 0 && bestSnap.dist > 0 && candidate.dist < bestSnap.dist)
            ) {
                bestSnap = candidate
            }
        }

        let winner: (typeof candidates)[number] | null = bestSnap
        if (currentCandidate) {
            const clearlyBetter = bestSnap
                && bestSnap.note !== currentCandidate.note
                && (
                    (bestSnap.dist === 0 && currentCandidate.dist > 0)
                    || (bestSnap.dist === 0 && currentCandidate.dist === 0 && bestSnap.isBlack && !currentCandidate.isBlack)
                    || (bestSnap.dist === 0 && currentCandidate.dist === 0 && bestSnap.isBlack === currentCandidate.isBlack && bestSnap.absDx < currentCandidate.absDx * 0.85)
                    || (bestSnap.dist > 0 && bestSnap.dist < currentCandidate.dist * 0.85)
                )
            winner = clearlyBetter ? bestSnap : currentCandidate
        }
        if (!winner) return null

        const geometry = this.getKeyCursorGeometry(winner.mesh, eye)
        if (!geometry) return null
        return { note: winner.note, mesh: winner.mesh, geometry, distance: winner.dist }
    }

    /** World-space cursor geometry around a single lamp/button mesh belonging to an interactive node. */
    getLampCursorGeometry(nodeId: string, mesh: AbstractMesh, eye: Vector3): CursorGeometry | null {
        const runtimeNode = this.sceneNodes.get(nodeId)
        if (!runtimeNode) return null
        const parentWorld = runtimeNode.parent?.computeWorldMatrix(true) ?? Matrix.Identity()
        const axis = (x: number, y: number, z: number): Vector3 =>
            Vector3.TransformNormal(new Vector3(x, y, z), parentWorld).normalize()
        return this.measureCursorGeometry([mesh], axis(1, 0, 0), axis(0, 1, 0), axis(0, 0, 1), eye, 1.45)
    }

    /**
     * Picks the closest filter lamp / multi-position button intersected by `ray` using an enlarged
     * clickable zone (2.5× the visual lamp radius) so small lamps are easy to click in VR.
     */
    pickLampTarget(ray: Ray): { nodeId: string; value: number; geometry: CursorGeometry } | null {
        const document = this.sceneDocument
        if (!document) return null
        let best: { nodeId: string; value: number; geometry: CursorGeometry; offset: number } | null = null
        for (const node of document.nodes) {
            if (node.kind !== "primitive" || typeof node.interaction_value !== "number") continue
            const interactiveNodeId = this.findInteractiveAncestor(node.id)
            if (!interactiveNodeId) continue
            const runtimeNode = this.sceneNodes.get(node.id)
            const mesh = runtimeNode?.getChildMeshes(false).find(child => child.isPickable)
            if (!mesh) continue
            const geometry = this.getLampCursorGeometry(interactiveNodeId, mesh, ray.origin)
            if (!geometry) continue
            const denom = Vector3.Dot(ray.direction, geometry.normal)
            if (Math.abs(denom) < 1e-4) continue
            const t = Vector3.Dot(geometry.position.subtract(ray.origin), geometry.normal) / denom
            if (t <= 0) continue
            const hitPoint = ray.origin.add(ray.direction.scale(t))
            const offset = Vector3.Distance(hitPoint, geometry.position)
            // geometry.width is diameter * 1.45, so visual radius is geometry.width / 2.9.
            const visualRadius = Math.max(geometry.width, geometry.height) / 2.9
            const hitRadius = visualRadius * 2.5
            if (offset > hitRadius) continue
            if (!best || offset < best.offset) {
                best = { nodeId: interactiveNodeId, value: node.interaction_value, geometry, offset }
            }
        }
        return best ? { nodeId: best.nodeId, value: best.value, geometry: best.geometry } : null
    }

    /**
     * Finds the closest toggle switch or filter lamp hovered or directly touched by a world-space
     * fingertip position, using touch hysteresis so pressing a switch never double-toggles.
     */
    findSwitchAtPoint(
        worldPoint: Vector3,
        eye: Vector3,
        toggleIds: ReadonlySet<string>,
        previouslyTouchedKey: string | null = null,
    ): {
        key: string
        nodeId: string
        value?: number
        shape: "switch" | "lamp"
        geometry: CursorGeometry
        touched: boolean
        distance: number
    } | null {
        const hoverDistance = 0.060
        let best: {
            key: string
            nodeId: string
            value?: number
            shape: "switch" | "lamp"
            geometry?: CursorGeometry
            touched: boolean
            distance: number
        } | null = null

        const consider = (candidate: NonNullable<typeof best>): void => {
            if (
                !best
                || (candidate.touched !== best.touched && candidate.touched)
                || (candidate.touched === best.touched && candidate.distance < best.distance)
            ) {
                best = candidate
            }
        }

        for (const nodeId of toggleIds) {
            const runtimeNode = this.sceneNodes.get(nodeId)
            if (!runtimeNode) continue
            const meshes = runtimeNode.getChildMeshes(false).filter(mesh => mesh.isEnabled() && mesh.isPickable)
            if (meshes.length === 0) continue
            let minDist = Infinity
            for (const mesh of meshes) {
                mesh.computeWorldMatrix(true)
                const box = mesh.getBoundingInfo().boundingBox
                const clampedX = Math.max(box.minimumWorld.x, Math.min(box.maximumWorld.x, worldPoint.x))
                const clampedY = Math.max(box.minimumWorld.y, Math.min(box.maximumWorld.y, worldPoint.y))
                const clampedZ = Math.max(box.minimumWorld.z, Math.min(box.maximumWorld.z, worldPoint.z))
                const dist = Math.hypot(worldPoint.x - clampedX, worldPoint.y - clampedY, worldPoint.z - clampedZ)
                if (dist < minDist) minDist = dist
            }
            if (minDist > hoverDistance) continue
            const touchDistance = previouslyTouchedKey === nodeId ? 0.034 : 0.020
            consider({
                key: nodeId,
                nodeId,
                shape: "switch",
                touched: minDist <= touchDistance,
                distance: minDist,
            })
        }

        const document = this.sceneDocument
        if (document) {
            for (const node of document.nodes) {
                if (node.kind !== "primitive" || typeof node.interaction_value !== "number") continue
                const interactiveNodeId = this.findInteractiveAncestor(node.id)
                if (!interactiveNodeId) continue
                const runtimeNode = this.sceneNodes.get(node.id)
                const mesh = runtimeNode?.getChildMeshes(false).find(child => child.isEnabled() && child.isPickable)
                if (!mesh) continue
                const geometry = this.getLampCursorGeometry(interactiveNodeId, mesh, eye)
                if (!geometry) continue
                const rowEnd = this.getLampRowEndPoint(interactiveNodeId, node.id, geometry.position)
                const distance = rowEnd
                    ? this.distancePointToSegment(worldPoint, geometry.position, rowEnd)
                    : Vector3.Distance(worldPoint, geometry.position)
                if (distance > hoverDistance) continue
                const key = `${interactiveNodeId}:${node.interaction_value}`
                const visualRadius = Math.max(geometry.width, geometry.height) / 2.9
                const touchDistance = previouslyTouchedKey === key
                    ? Math.max(visualRadius * 2.2, 0.034)
                    : Math.max(visualRadius * 1.6, 0.020)
                consider({
                    key,
                    nodeId: interactiveNodeId,
                    value: node.interaction_value,
                    shape: "lamp",
                    geometry,
                    touched: distance <= touchDistance,
                    distance,
                })
            }
        }

        if (!best) return null
        const winner = best as NonNullable<typeof best>
        const geometry = winner.geometry ?? this.getNodeCursorGeometry(winner.nodeId, eye)
        if (!geometry) return null
        return {
            key: winner.key,
            nodeId: winner.nodeId,
            value: winner.value,
            shape: winner.shape,
            geometry,
            touched: winner.touched,
            distance: winner.distance,
        }
    }

    /**
     * Magnetically picks the closest toggle switch or filter lamp near `ray`, with sticky hysteresis
     * on `currentKey` so hand-tracked pointing attaches smoothly and doesn't diverge on small tremor.
     */
    pickMagneticSwitchTarget(
        ray: Ray,
        toggleIds: ReadonlySet<string>,
        currentKey: string | null = null,
        snapRadius = 0.045,
        stickyRadius = 0.080,
    ): {
        key: string
        nodeId: string
        value?: number
        shape: "switch" | "lamp"
        geometry: CursorGeometry
        distance: number
    } | null {
        const candidates: Array<{
            key: string
            nodeId: string
            value?: number
            shape: "switch" | "lamp"
            geometry: CursorGeometry
            distance: number
        }> = []

        const rayDir = ray.direction.clone().normalize()
        const distanceToRay = (targetPos: Vector3): number | null => {
            const toTarget = targetPos.subtract(ray.origin)
            const t = Vector3.Dot(toTarget, rayDir)
            if (t <= 0.02) return null
            const closest = ray.origin.add(rayDir.scale(t))
            return Vector3.Distance(targetPos, closest)
        }

        for (const nodeId of toggleIds) {
            const geometry = this.getNodeCursorGeometry(nodeId, ray.origin)
            if (!geometry) continue
            const distance = distanceToRay(geometry.position)
            if (distance === null || distance > stickyRadius) continue
            candidates.push({
                key: nodeId,
                nodeId,
                shape: "switch",
                geometry,
                distance,
            })
        }

        const document = this.sceneDocument
        if (document) {
            for (const node of document.nodes) {
                if (node.kind !== "primitive" || typeof node.interaction_value !== "number") continue
                const interactiveNodeId = this.findInteractiveAncestor(node.id)
                if (!interactiveNodeId) continue
                const runtimeNode = this.sceneNodes.get(node.id)
                const mesh = runtimeNode?.getChildMeshes(false).find(child => child.isEnabled() && child.isPickable)
                if (!mesh) continue
                const geometry = this.getLampCursorGeometry(interactiveNodeId, mesh, ray.origin)
                if (!geometry) continue
                const rowEnd = this.getLampRowEndPoint(interactiveNodeId, node.id, geometry.position)
                const denom = Vector3.Dot(rayDir, geometry.normal)
                let distance: number | null = null
                if (rowEnd && Math.abs(denom) >= 1e-4) {
                    const t = Vector3.Dot(geometry.position.subtract(ray.origin), geometry.normal) / denom
                    if (t > 0.02) {
                        const hitPoint = ray.origin.add(rayDir.scale(t))
                        distance = this.distancePointToSegment(hitPoint, geometry.position, rowEnd)
                    }
                } else {
                    distance = distanceToRay(geometry.position)
                }
                if (distance === null || distance > stickyRadius) continue
                candidates.push({
                    key: `${interactiveNodeId}:${node.interaction_value}`,
                    nodeId: interactiveNodeId,
                    value: node.interaction_value,
                    shape: "lamp",
                    geometry,
                    distance,
                })
            }
        }

        if (candidates.length === 0) return null

        const currentCandidate = currentKey
            ? candidates.find(candidate => candidate.key === currentKey) ?? null
            : null

        let bestSnap: (typeof candidates)[number] | null = null
        for (const candidate of candidates) {
            if (candidate.distance > snapRadius) continue
            if (!bestSnap || candidate.distance < bestSnap.distance) {
                bestSnap = candidate
            }
        }

        if (currentCandidate) {
            // Stay magnetically glued to the current switch unless a neighbor is clearly closer.
            // Stacked lamps in the same selector (NEW AA / NEW / OLD) switch smoothly near midpoint.
            const sameLampGroup = currentCandidate.shape === "lamp"
                && bestSnap?.shape === "lamp"
                && bestSnap.nodeId === currentCandidate.nodeId
            const switchFactor = sameLampGroup ? 0.90 : 0.65
            if (
                bestSnap
                && bestSnap.key !== currentCandidate.key
                && bestSnap.distance < currentCandidate.distance * switchFactor
            ) {
                return bestSnap
            }
            return currentCandidate
        }

        return bestSnap
    }

    private distancePointToSegment(point: Vector3, segStart: Vector3, segEnd: Vector3): number {
        const seg = segEnd.subtract(segStart)
        const lenSq = seg.lengthSquared()
        if (lenSq < 1e-8) return Vector3.Distance(point, segStart)
        const s = Math.max(0, Math.min(1, Vector3.Dot(point.subtract(segStart), seg) / lenSq))
        return Vector3.Distance(point, segStart.add(seg.scale(s)))
    }

    /** Finds the center of the sibling label next to a filter lamp so pointing at the label also snaps to the lamp. */
    private getLampRowEndPoint(interactiveNodeId: string, lampNodeId: string, lampWorldPos: Vector3): Vector3 | null {
        const document = this.sceneDocument
        if (!document) return null
        const lampDoc = document.nodes.find(candidate => candidate.id === lampNodeId)
        if (!lampDoc) return null
        const lampY = lampDoc.transform.position[1]
        for (const sibling of document.nodes) {
            if (sibling.parent !== interactiveNodeId || sibling.id === lampNodeId || sibling.kind !== "visual") continue
            if (Math.abs(sibling.transform.position[1] - lampY) > 0.005) continue
            const runtimeNode = this.sceneNodes.get(sibling.id)
            const mesh = runtimeNode?.getChildMeshes(false).find(child => child.isEnabled())
            if (!mesh) continue
            mesh.computeWorldMatrix(true)
            const center = mesh.getBoundingInfo().boundingBox.centerWorld.clone()
            if (Vector3.Distance(lampWorldPos, center) > 0.005) return center
        }
        return null
    }

    private measureCursorGeometry(
        meshes: AbstractMesh[],
        xAxis: Vector3,
        yAxis: Vector3,
        zAxis: Vector3,
        eye: Vector3,
        padding: number,
    ): CursorGeometry | null {
        if (meshes.length === 0) return null
        const range = { x: [Infinity, -Infinity], y: [Infinity, -Infinity], z: [Infinity, -Infinity] }
        for (const mesh of meshes) {
            mesh.computeWorldMatrix(true)
            for (const corner of mesh.getBoundingInfo().boundingBox.vectorsWorld) {
                const x = Vector3.Dot(corner, xAxis)
                const y = Vector3.Dot(corner, yAxis)
                const z = Vector3.Dot(corner, zAxis)
                range.x = [Math.min(range.x[0], x), Math.max(range.x[1], x)]
                range.y = [Math.min(range.y[0], y), Math.max(range.y[1], y)]
                range.z = [Math.min(range.z[0], z), Math.max(range.z[1], z)]
            }
        }
        if (!Number.isFinite(range.x[0])) return null
        const mid = (pair: number[]): number => (pair[0] + pair[1]) / 2
        const base = xAxis.scale(mid(range.x)).add(yAxis.scale(mid(range.y))).add(zAxis.scale(mid(range.z)))
        const facingFront = Vector3.Dot(zAxis, eye.subtract(base)) >= 0
        const normal = facingFront ? zAxis.clone() : zAxis.scale(-1)
        const faceZ = facingFront ? range.z[1] : range.z[0]
        const position = xAxis.scale(mid(range.x)).add(yAxis.scale(mid(range.y))).add(zAxis.scale(faceZ)).add(normal.scale(0.003))
        return {
            position,
            normal,
            up: yAxis.clone(),
            width: Math.max((range.x[1] - range.x[0]) * padding, 0.008),
            height: Math.max((range.y[1] - range.y[0]) * padding, 0.008),
        }
    }

    getControllerKnobAngle(nodeId: string, ray: Ray): number | null {
        const node = this.sceneDocument?.nodes.find(candidate => candidate.id === nodeId)
        const runtimeNode = this.sceneNodes.get(nodeId)
        const body = this.sceneDocument?.nodes.find(candidate =>
            candidate.kind === "primitive" && candidate.parent === nodeId && candidate.id.endsWith("_Body"),
        )
        if (
            node?.kind !== "interactive"
            || node.interaction.behavior !== "rotary"
            || !runtimeNode
            || body?.kind !== "primitive"
        ) return null
        const diameter = body.geometry.parameters.diameter
        const height = body.geometry.parameters.height
        if (!Number.isFinite(diameter) || !Number.isFinite(height) || diameter <= 0 || height <= 0) return null

        const parentWorld = runtimeNode.parent?.computeWorldMatrix(true) ?? Matrix.Identity()
        const inverseWorld = Matrix.Invert(parentWorld)
        const localOrigin = Vector3.TransformCoordinates(ray.origin, inverseWorld)
        const localDirection = Vector3.TransformNormal(ray.direction, inverseWorld)
        if (Math.abs(localDirection.z) < 1e-5) return null
        const centerX = runtimeNode.position.x + body.transform.position[0]
        const centerY = runtimeNode.position.y + body.transform.position[1]
        const planeZ = runtimeNode.position.z + body.transform.position[2] + height / 2
        const distance = (planeZ - localOrigin.z) / localDirection.z
        if (distance < 0) return null

        const x = localOrigin.x + localDirection.x * distance - centerX
        const y = localOrigin.y + localDirection.y * distance - centerY
        const radialDistance = Math.hypot(x, y)
        const radius = diameter / 2
        if (radialDistance < radius * 0.18 || radialDistance > radius * 1.35) return null
        return Math.atan2(y, x)
    }

    adjustControllerKnob(nodeId: string, angleDelta: number): void {
        const node = this.sceneDocument?.nodes.find(candidate => candidate.id === nodeId)
        if (
            node?.kind !== "interactive"
            || node.interaction.behavior !== "rotary"
            || !Number.isFinite(angleDelta)
            || Math.abs(angleDelta) < 0.003
        ) return
        const component = this.sceneComponents.get(nodeId)
        if (component) {
            const sensitivity = node.interaction.input_mapping?.sensitivity ?? 1
            this.setComponentValue(
                nodeId,
                component,
                component.normalizedValue + angleDelta / (Math.PI * 1.5) * sensitivity,
            )
            return
        }
        const runtimeNode = this.sceneNodes.get(nodeId)
        if (!runtimeNode) return
        const rotation = runtimeNode.rotationQuaternion?.toEulerAngles()
        const nextRotation = Math.max(
            -2.356194,
            Math.min(2.356194, (rotation?.z ?? 0) + angleDelta),
        )
        runtimeNode.rotationQuaternion = Quaternion.RotationYawPitchRoll(0, 0, nextRotation)
        this.persistInteractionRotation(nodeId, runtimeNode, nextRotation)
    }

    private setKeyboardNoteFromSource(note: number, source: string, pressed: boolean): void {
        if (!Number.isInteger(note) || note < 0 || note > 127) return
        let sources = this.keyboardMidiSources.get(note)
        if (pressed) {
            if (sources?.has(source)) return
            const wasHeld = (sources?.size ?? 0) > 0
            if (!sources) {
                sources = new Set()
                this.keyboardMidiSources.set(note, sources)
            }
            sources.add(source)
            this.setKeyboardNoteVisualState(note, source, true)
            if (!wasHeld) {
                this.onKeyboardNoteChange(note, true)
                this.sendKeyboardMidi([0x90, note, 100])
            }
            return
        }
        if (!sources?.delete(source)) {
            this.setKeyboardNoteVisualState(note, source, false)
            return
        }
        this.setKeyboardNoteVisualState(note, source, false)
        if (sources.size === 0) {
            this.keyboardMidiSources.delete(note)
            this.onKeyboardNoteChange(note, false)
            this.sendKeyboardMidi([0x80, note, 0])
        }
    }

    private setKeyboardNoteVisualState(note: number, source: string, pressed: boolean): void {
        if (!Number.isInteger(note) || note < 0 || note > 127) return
        let sources = this.keyboardNoteSources.get(note)
        if (!sources) {
            if (!pressed) return
            sources = new Set()
            this.keyboardNoteSources.set(note, sources)
        }
        if (pressed) sources.add(source)
        else sources.delete(source)
        if (sources.size === 0) this.keyboardNoteSources.delete(note)
        this.updateKeyboardMesh(note)
    }

    private updateKeyboardMesh(note: number): void {
        const mesh = this.keyboardMeshes.get(note)
        if (!mesh) return
        mesh.scaling.y = this.keyboardNoteSources.has(note) ? 0.62 : 1
    }

    private sendKeyboardMidi(bytes: readonly number[]): void {
        try {
            const result = this.componentAdapter?.emitMidi?.(bytes)
            if (result && typeof result.then === "function") {
                void result.catch(error => console.error("Unable to send keyboard MIDI to the loaded WAM", error))
            }
        } catch (error) {
            console.error("Unable to send keyboard MIDI to the loaded WAM", error)
        }
    }

    private setupSceneInteraction(): void {
        const observer = this.scene.onPointerObservable.add(pointerInfo => {
            const isXRPointer = Boolean(
                pointerInfo.event
                && "pointerType" in pointerInfo.event
                && pointerInfo.event.pointerType === "xr",
            )
            if (pointerInfo.type === PointerEventTypes.POINTERDOWN) {
                const mesh = this.pickMeshAtPointerEvent(
                    pointerInfo.event,
                    pointerInfo.pickInfo?.hit ? pointerInfo.pickInfo.pickedMesh : null,
                )
                const keyboardNote = mesh?.metadata?.sceneKeyboardNote
                if (typeof keyboardNote === "number" && mesh instanceof Mesh) {
                    if (isXRPointer) {
                        pointerInfo.event?.preventDefault()
                        return
                    }
                    this.capturePointer(pointerInfo.event)
                    this.startKeyboardNote(keyboardNote)
                    this.camera.detachControl()
                    pointerInfo.event?.preventDefault()
                    return
                }
                const nodeId = typeof mesh?.metadata?.sceneInteractiveNodeId === "string"
                    ? mesh.metadata.sceneInteractiveNodeId as string
                    : null
                if (!nodeId) return
                if (isXRPointer) return
                const runtimeNode = this.sceneNodes.get(nodeId)
                const node = this.sceneDocument?.nodes.find(candidate => candidate.id === nodeId)
                if (!runtimeNode || !node || node.kind !== "interactive") return

                this.capturePointer(pointerInfo.event)
                this.activeInteractionNode = nodeId
                this.interactionStartPointerX = this.scene.pointerX
                this.interactionStartPointer = this.scene.pointerY
                const rotation = runtimeNode.rotationQuaternion?.toEulerAngles()
                this.interactionStartRotation = rotation?.z ?? 0
                const component = this.sceneComponents.get(nodeId)
                this.interactionStartValue = component?.normalizedValue ?? 0
                this.camera.detachControl()

                const selectedValue = mesh?.metadata?.sceneInteractionValue
                if (component && typeof selectedValue === "number") {
                    if (!isXRPointer) this.setComponentValue(nodeId, component, selectedValue)
                } else if (component && (node.interaction.behavior === "toggle" || node.interaction.behavior === "momentary")) {
                    if (node.interaction.behavior === "momentary") {
                        this.setComponentValue(nodeId, component, 1)
                    } else if (!isXRPointer) {
                        this.setComponentValue(nodeId, component, component.normalizedValue > 0.5 ? 0 : 1)
                    }
                    if (node.interaction.behavior === "momentary") {
                        window.setTimeout(() => {
                            const current = this.sceneComponents.get(nodeId)
                            if (current) this.setComponentValue(nodeId, current, 0)
                        }, 120)
                    }
                } else if (!component && (node.interaction.behavior === "toggle" || node.interaction.behavior === "momentary")
                    && !(isXRPointer && node.interaction.behavior === "toggle")) {
                    const nextOn = node.interaction.behavior === "momentary" || this.interactionStartRotation < 0
                    runtimeNode.rotationQuaternion = Quaternion.RotationYawPitchRoll(0, 0, nextOn ? 0.18 : -0.18)
                    this.persistInteractionRotation(nodeId, runtimeNode, nextOn ? 0.18 : -0.18)
                }
                pointerInfo.event?.preventDefault()
            } else if (
                pointerInfo.type === PointerEventTypes.POINTERMOVE
                && this.activeKeyboardNote !== null
                && !isXRPointer
            ) {
                const mesh = this.pickMeshAtPointerEvent(
                    pointerInfo.event,
                    pointerInfo.pickInfo?.hit ? pointerInfo.pickInfo.pickedMesh : null,
                )
                const keyboardNote = mesh?.metadata?.sceneKeyboardNote
                if (typeof keyboardNote === "number" && keyboardNote !== this.activeKeyboardNote && mesh instanceof Mesh) {
                    this.releaseKeyboardNote()
                    this.startKeyboardNote(keyboardNote)
                }
            } else if (pointerInfo.type === PointerEventTypes.POINTERMOVE && !this.activeInteractionNode) {
                const mesh = this.pickMeshAtPointerEvent(
                    pointerInfo.event,
                    pointerInfo.pickInfo?.hit ? pointerInfo.pickInfo.pickedMesh : null,
                )
                const nodeId = typeof mesh?.metadata?.sceneInteractiveNodeId === "string"
                    ? mesh.metadata.sceneInteractiveNodeId as string
                    : null
                const node = nodeId
                    ? this.sceneDocument?.nodes.find(candidate => candidate.id === nodeId)
                    : undefined
                const binding = node?.kind === "interactive" ? node.interaction.binding : undefined
                this.canvas.title = binding
                    ? `${binding.label || node!.name} · ${binding.endpoint_id} · ${binding.mapping?.minimum ?? "?"}–${binding.mapping?.maximum ?? "?"}`
                    : ""
            } else if (pointerInfo.type === PointerEventTypes.POINTERMOVE && this.activeInteractionNode && !isXRPointer) {
                const runtimeNode = this.sceneNodes.get(this.activeInteractionNode)
                const node = this.sceneDocument?.nodes.find(candidate => candidate.id === this.activeInteractionNode)
                if (!runtimeNode || !node || node.kind !== "interactive") return
                if (node.interaction.input_mapping?.mode === "button"
                    || node.interaction.behavior === "toggle"
                    || node.interaction.behavior === "momentary") return
                const component = this.sceneComponents.get(node.id)
                if (component) {
                    const sensitivity = node.interaction.input_mapping?.sensitivity ?? 1
                    this.setComponentValue(
                        node.id,
                        component,
                        this.interactionStartValue
                            + (this.scene.pointerX - this.interactionStartPointerX
                                + this.interactionStartPointer - this.scene.pointerY) / 240 * sensitivity,
                    )
                    return
                }
                const delta = (
                    this.scene.pointerX - this.interactionStartPointerX
                    + this.interactionStartPointer - this.scene.pointerY
                ) / 240
                const nextRotation = Math.max(-2.356194, Math.min(2.356194, this.interactionStartRotation + delta))
                runtimeNode.rotationQuaternion = Quaternion.RotationYawPitchRoll(0, 0, nextRotation)
            } else if (
                pointerInfo.type === PointerEventTypes.POINTERUP
                || pointerInfo.type === PointerEventTypes.POINTERDOUBLETAP
            ) {
                if (!isXRPointer) this.releaseKeyboardNote()
                if (this.activeInteractionNode) {
                    const runtimeNode = this.sceneNodes.get(this.activeInteractionNode)
                    const node = this.sceneDocument?.nodes.find(candidate => candidate.id === this.activeInteractionNode)
                    if (runtimeNode && node?.kind === "interactive" && !this.sceneComponents.has(node.id)) {
                        const rotation = runtimeNode.rotationQuaternion?.toEulerAngles()
                        if (rotation) this.persistInteractionRotation(this.activeInteractionNode, runtimeNode, rotation.z)
                    }
                }
                this.activeInteractionNode = null
                this.camera.attachControl(false, false, 2)
            }
        })
        this.sceneInteractionObserver = () => this.scene.onPointerObservable.remove(observer)
    }

    private pickMeshAtPointerEvent(
        event: { clientX?: number; clientY?: number },
        fallback: AbstractMesh | null,
    ): AbstractMesh | null {
        if (typeof event.clientX !== "number" || typeof event.clientY !== "number") return fallback
        const bounds = this.canvas.getBoundingClientRect()
        if (bounds.width <= 0 || bounds.height <= 0) return fallback
        const pick = this.scene.pick(
            (event.clientX - bounds.left) * this.canvas.width / bounds.width,
            (event.clientY - bounds.top) * this.canvas.height / bounds.height,
        )
        return pick?.hit ? pick.pickedMesh : null
    }

    private capturePointer(event: object): void {
        if ("pointerId" in event && typeof event.pointerId === "number") {
            this.canvas.setPointerCapture(event.pointerId)
        }
    }

    private setComponentValue(nodeId: string, component: SceneComponentRuntime, value: number): void {
        void component.setNormalizedValue(value).catch(error => {
            console.error(`Unable to update Pro54 control "${nodeId}"`, error)
        })
    }

    private persistInteractionRotation(nodeId: string, runtimeNode: Mesh | TransformNode, zRotation: number): void {
        const position = runtimeNode.position
        const scale = runtimeNode.scaling
        this.onSceneTransformEnd?.(nodeId, {
            position: [position.x, position.y, position.z],
            rotation: [0, 0, zRotation],
            scale: [scale.x, scale.y, scale.z],
        })
    }

    private refreshSceneComponents(): void {
        this.midiActivityUnsubscriber?.()
        this.midiActivityUnsubscriber = null
        if (this.midiActivityTimeout !== null) clearTimeout(this.midiActivityTimeout)
        this.midiActivityTimeout = null
        this.setMidiActivityLamp(false)
        for (const component of this.sceneComponents.values()) component.dispose()
        this.sceneComponents.clear()
        for (const unsubscribe of this.valueUnsubscribers) unsubscribe()
        this.valueUnsubscribers.length = 0
        const displayRefresh = ++this.valueDisplayRefresh
        if (!this.componentAdapter || !this.sceneDocument) return
        if (this.componentAdapter.subscribeMidiActivity
            && this.sceneDocument.nodes.some(node => node.id === "MidiBlink_Lens")) {
            this.midiActivityUnsubscriber = this.componentAdapter.subscribeMidiActivity(
                () => this.flashMidiActivityLamp(),
            )
        }
        for (const node of this.sceneDocument.nodes) {
            if (node.kind !== "interactive" || !node.interaction.binding) continue
            try {
                if (node.interaction.binding.endpoint_type === "parameter" && this.componentParameters) {
                    validateSceneComponentBinding(node.interaction.binding, this.componentParameters)
                }
                const component = new SceneComponentRuntime(createSceneComponentContract(node.interaction), this.componentAdapter, {
                    onValueChange: (value, pose) => {
                        this.applyInteractivePose(node, pose)
                        this.applySwitchAppearance(node, value)
                    },
                    onUnavailable: error => console.warn(`Pro54 control ${node.name}: ${error.message}`),
                })
                this.sceneComponents.set(node.id, component)
                void component.initialize().catch(error => {
                    console.warn(`Unable to read WAM parameter for ${node.name}:`, error)
                })
            } catch (error) {
                console.warn(`Unable to bind Pro54 control ${node.name}:`, error)
            }
        }
        void this.refreshValueDisplays(displayRefresh)
    }

    private flashMidiActivityLamp(): void {
        this.setMidiActivityLamp(true)
        if (this.midiActivityTimeout !== null) clearTimeout(this.midiActivityTimeout)
        this.midiActivityTimeout = setTimeout(() => {
            this.setMidiActivityLamp(false)
            this.midiActivityTimeout = null
        }, 200)
    }

    private setMidiActivityLamp(isOn: boolean): void {
        const document = this.sceneDocument
        const mesh = this.primitiveMeshes.get("MidiBlink_Lens")
        if (!document || !mesh) return
        this.applyMaterial(
            mesh,
            [{ material_id: isOn ? "midi-lamp-on" : "midi-lamp-off" }],
            document.materials ?? [],
        )
    }

    private async refreshValueDisplays(refresh: number): Promise<void> {
        const adapter = this.componentAdapter
        if (!adapter) return
        for (const { node } of this.dynamicText.values()) {
            const binding = node.value_binding
            if (!binding) continue
            const update = (value: unknown): void => {
                if (refresh !== this.valueDisplayRefresh) return
                const display = this.dynamicText.get(node.id)
                if (!display) return
                this.drawText(display.texture, display.node, formatSceneValueDisplay(binding, value, node.id))
            }
            try {
                if (binding.source === "parameter") {
                    if (!adapter.subscribeParameter) throw new Error(`Display "${node.id}" requires parameter change subscriptions`)
                    this.valueUnsubscribers.push(adapter.subscribeParameter(binding.endpoint_id, update))
                    update(await adapter.readParameter(binding.endpoint_id))
                } else {
                    if (!adapter.subscribeStateValue || !adapter.readStateValue) {
                        throw new Error(`Display "${node.id}" requires stored-state support for "${binding.endpoint_id}"`)
                    }
                    this.valueUnsubscribers.push(adapter.subscribeStateValue(binding.endpoint_id, update))
                    update(await adapter.readStateValue(binding.endpoint_id))
                }
            } catch (error) {
                console.warn(`Unable to update 3D display ${node.name}:`, error)
            }
        }
    }

    private applyInteractivePose(node: SceneInteractiveNode, pose: import("../descriptor/WamGuiScene.ts").SceneComponentPose | undefined): void {
        const runtimeNode = this.sceneNodes.get(node.id)
        if (!runtimeNode || !pose) return
        const basePosition = node.transform.position
        const baseRotation = node.transform.rotation
        const baseScale = node.transform.scale
        const position = pose.position ?? [0, 0, 0]
        const rotation = pose.rotation ?? [0, 0, 0]
        const scale = pose.scale ?? [1, 1, 1]
        runtimeNode.position.set(
            basePosition[0] + position[0],
            basePosition[1] + position[1],
            basePosition[2] + position[2],
        )
        runtimeNode.rotationQuaternion = Quaternion.RotationYawPitchRoll(
            baseRotation[1] + rotation[1],
            baseRotation[0] + rotation[0],
            baseRotation[2] + rotation[2],
        )
        runtimeNode.scaling.set(
            baseScale[0] * scale[0],
            baseScale[1] * scale[1],
            baseScale[2] * scale[2],
        )
    }

    private applySwitchAppearance(node: SceneInteractiveNode, value: number): void {
        if (node.id === "FilterVersion_Control") {
            this.applyFilterVersionAppearance(value)
            return
        }
        if (node.interaction.behavior !== "toggle" && node.interaction.behavior !== "momentary") return
        const document = this.sceneDocument
        if (!document) return
        const isProgramControl = node.id === "ProgrammerRecord"
            || node.id === "ProgrammerFile"
            || node.id === "ProgrammerBank"
            || /^ProgramButton[1-8]$/.test(node.id)
        const materials = document.materials ?? []
        const hasMaterial = (id: string): boolean => materials.some(material => material.id === id)
        for (const visualNode of document.nodes) {
            if (
                visualNode.kind !== "primitive"
                || visualNode.parent !== node.id
                || (!visualNode.id.endsWith("_SwitchCap") && !visualNode.id.endsWith("_SwitchIndicator"))
            ) {
                continue
            }
            const isIndicator = visualNode.id.endsWith("_SwitchIndicator")
            const materialId = isProgramControl
                ? node.id === "ProgrammerRecord"
                    ? value >= 0.5 ? "record-button-on" : "record-button-off"
                    : value >= 0.5 ? "program-button-on" : "program-button-off"
                : value >= 0.5
                    ? "led-red"
                    : isIndicator && hasMaterial("switch-indicator-off")
                        ? "switch-indicator-off"
                        : hasMaterial("switch-off")
                            ? "switch-off"
                            : "panel-edge"
            if (!hasMaterial(materialId)) continue
            const mesh = this.primitiveMeshes.get(visualNode.id)
            if (mesh && mesh.material?.name !== materialId) {
                this.applyMaterial(mesh, [{ material_id: materialId }], materials)
            }
        }
    }

    private applyFilterVersionAppearance(value: number): void {
        const document = this.sceneDocument
        if (!document) return
        const lampIds = [
            "FilterVersion_Lamp_0",
            "FilterVersion_Lamp_1",
            "FilterVersion_Lamp_2",
        ]
        const materialIds = [
            "filter-lamp-new-aa-on",
            "filter-lamp-new-on",
            "filter-lamp-old-on",
        ]
        const inactiveMaterialIds = [
            "filter-lamp-new-aa-off",
            "filter-lamp-new-off",
            "filter-lamp-old-off",
        ]
        for (let index = 0; index < lampIds.length; index++) {
            const node = document.nodes.find(candidate => candidate.id === lampIds[index])
            const isSelected = node?.kind === "primitive"
                && node.interaction_value !== undefined
                && Math.abs(node.interaction_value - value) < 1e-6
            const mesh = this.primitiveMeshes.get(lampIds[index])
            const materialId = isSelected ? materialIds[index] : inactiveMaterialIds[index]
            if (mesh && mesh.material?.name !== materialId) {
                this.applyMaterial(mesh, [{ material_id: materialId }], document.materials ?? [])
            }
        }
    }

    private applyMaterial(mesh: Mesh, references: SceneVisualNode["material_refs"], materials: SceneMaterial[]): void {
        const materialId = references?.[0]?.material_id
        const material = materials.find(candidate => candidate.id === materialId)
        if (!material) return
        mesh.material?.dispose()
        mesh.material = createSceneMaterial(this.scene, material, this.materialAssets)
    }

    private createTextMesh(node: SceneVisualNode): Mesh {
        const size = node.size ?? [1, 0.3]
        const texture = new DynamicTexture(`${node.id}:text`, getSceneTextTextureSize(node), this.scene, true)
        texture.hasAlpha = true
        this.drawText(texture, node, node.text ?? "")
        if (node.value_binding) this.dynamicText.set(node.id, { node, texture })
        const mesh = MeshBuilder.CreatePlane(node.name, { width: size[0], height: size[1] }, this.scene)
        mesh.rotation.y = Math.PI
        mesh.isPickable = false
        const material = new StandardMaterial(`${node.id}:text-material`, this.scene)
        material.diffuseTexture = texture
        material.opacityTexture = texture
        material.emissiveColor.set(1, 1, 1)
        material.backFaceCulling = false
        mesh.material = material
        return mesh
    }

    private drawText(texture: DynamicTexture, node: SceneVisualNode, text: string): void {
        const { width, height } = getSceneTextTextureSize(node)
        drawSceneText(texture.getContext() as CanvasRenderingContext2D, width, height, node, text)
        texture.update()
    }

    private updateGizmoSpace(): void {
        const useLocalRotation = this.transformSpace === "local"
        if (this.gizmoManager.gizmos.positionGizmo) {
            this.gizmoManager.gizmos.positionGizmo.updateGizmoRotationToMatchAttachedMesh = useLocalRotation
        }
        if (this.gizmoManager.gizmos.rotationGizmo) {
            this.gizmoManager.gizmos.rotationGizmo.updateGizmoRotationToMatchAttachedMesh = useLocalRotation
        }
        if (this.gizmoManager.gizmos.scaleGizmo) {
            this.gizmoManager.gizmos.scaleGizmo.updateGizmoRotationToMatchAttachedMesh = useLocalRotation
        }
    }

    private finishSceneTransform(): void {
        if (this.selectedSceneNode === null) return
        const node = this.sceneNodes.get(this.selectedSceneNode)
        if (!node) return
        const rotationQuaternion = node.rotationQuaternion ?? Quaternion.Identity()
        let position = node.position
        let rotation = rotationQuaternion.toEulerAngles()
        let scale = node.scaling
        if (this.transformSpace === "world") {
            const worldRotation = Quaternion.Identity()
            const worldPosition = Vector3.Zero()
            const worldScale = Vector3.One()
            if (!node.computeWorldMatrix(true).decompose(worldScale, worldRotation, worldPosition)) {
                throw new RangeError(`Scene node "${this.selectedSceneNode}" has an invalid world transform`)
            }
            position = worldPosition
            rotation = worldRotation.toEulerAngles()
            scale = worldScale
        }
        this.onSceneTransformEnd?.(this.selectedSceneNode, {
            position: [position.x, position.y, position.z],
            rotation: [rotation.x, rotation.y, rotation.z],
            scale: [scale.x, scale.y, scale.z],
        })
    }

}
