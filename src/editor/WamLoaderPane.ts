import { GroupPanelPartInitParameters, IContentRenderer } from "dockview-core"
import { MOValue } from "../observable/collections/OValue.ts"
import { WamParameterInfoMap, WebAudioModule } from "@webaudiomodules/api"
import { html } from "../utils/doc.ts"
import { Indicator } from "./Indicator.ts"

interface GuiPatchConnection {
    sendMessageToServer: (...args: unknown[]) => unknown
}

interface GuiParameterUpdate {
    type: "send_value"
    id: string
    value: number
    normalized?: boolean
}

function isGuiPatchConnection(value: unknown): value is GuiPatchConnection {
    return typeof value === "object"
        && value !== null
        && "sendMessageToServer" in value
        && typeof value.sendMessageToServer === "function"
}

function isGuiParameterUpdate(value: unknown): value is GuiParameterUpdate {
    return typeof value === "object"
        && value !== null
        && "type" in value
        && value.type === "send_value"
        && "id" in value
        && typeof value.id === "string"
        && "value" in value
        && typeof value.value === "number"
        && Number.isFinite(value.value)
}

export class WamLoaderPane implements IContentRenderer{

    url = new MOValue("")

    wam = new MOValue(null as WebAudioModule|null)

    gui = new MOValue(null as HTMLElement|null)

    parameters_info = {} as WamParameterInfoMap

    element = html.a`<div class="menu _vertical wam-loader"></div>`

    indicator = new Indicator()
    private disposeGuiParameterBridge: (() => void) | null = null

    constructor(
        private host: string,
        private audioContext: AudioContext,
    ){
        const label = html.a`<label>WAM URL</label>`

        const input = html.a`<input type="text" />` as HTMLInputElement
        input.onchange = ()=> this.url.value=input.value

        const container = html.a`<div class="container wam-loader__gui-viewport"></div>`
        this.element.style.cssText = `
            display: flex;
            flex-direction: column;
            width: 100%;
            height: 100%;
            min-width: 0;
            min-height: 0;
            overflow: hidden;
        `
        container.style.cssText = `
            align-self: stretch;
            flex: 1 1 auto;
            min-width: 0;
            min-height: 0;
            margin: 0;
            box-sizing: border-box;
            overflow: auto;
        `
        this.element.replaceChildren(label, input, container, this.indicator.element)

        // Url to Wam
        this.url.observable.register(async({to})=>{
            input.value = to
            
            this.indicator.set("wait","Loading the WAM")
            try{
                let type = (await import(to))?.default as typeof WebAudioModule
                let instance = await type.createInstance(this.host, this.audioContext)
                this.parameters_info = await instance.audioNode.getParameterInfo()
                this.indicator.set("valid","WAM loaded")
                this.wam.value = instance
                instance.audioNode.connect(this.audioContext.destination)
            }catch(e){
                this.indicator.set("invalid","Error loading the WAM")
                console.error(e)
            }
        })

        // Wam to GUI
        this.wam.observable.register(async({from:oldwam, to:wam})=>{
            this.indicator.set("wait","Loading the GUI")
            if(oldwam){
                this.disposeGuiParameterBridge?.()
                this.disposeGuiParameterBridge = null
                oldwam.destroyGui(this.gui.value!!)
                oldwam.audioNode.destroy()
            }
            try{
                if(wam){
                    const gui = await wam.createGui() as HTMLElement
                    if(gui){
                        gui.style.flex = "0 0 auto"
                        gui.style.maxWidth = "none"
                        gui.style.maxHeight = "none"
                    }
                    container.replaceChildren(gui)
                    this.gui.value = gui
                    this.disposeGuiParameterBridge = this.bridgeGuiParameterChanges(gui, wam)
                }
                else{
                    container.replaceChildren()
                }
                this.indicator.set("valid","GUI loaded")
            }catch(e){
                this.indicator.set("invalid","Error loading the GUI")
                console.error(e)
            }
        })
    }

    init(_: GroupPanelPartInitParameters): void {
    }

    private bridgeGuiParameterChanges(gui: HTMLElement, wam: WebAudioModule): () => void {
        // Cmajor patch UIs may send values to their processor without updating the WAM node.
        const connections = new Map<GuiPatchConnection, {
            original: GuiPatchConnection["sendMessageToServer"]
            wrapped: GuiPatchConnection["sendMessageToServer"]
        }>()
        const visit = (element: Element): void => {
            const candidate = (element as Element & { patchConnection?: unknown }).patchConnection
            if (isGuiPatchConnection(candidate) && !connections.has(candidate)) {
                const original = candidate.sendMessageToServer
                const wrapped = (...args: unknown[]): unknown => {
                    const result = original.apply(candidate, args)
                    const message = args[0]
                    if (isGuiParameterUpdate(message)) {
                        const info = this.parameters_info[message.id]
                        if (info) {
                            const value = message.normalized ? info.denormalize(message.value) : message.value
                            if (value < info.minValue || value > info.maxValue) {
                                console.warn(`Ignoring out-of-range GUI value for WAM parameter "${message.id}"`)
                            } else {
                                void wam.audioNode.setParameterValues({
                                    [message.id]: { id: message.id, value, normalized: false },
                                }).catch(error => {
                                    console.error(`Unable to synchronize WAM GUI parameter "${message.id}"`, error)
                                })
                            }
                        }
                    }
                    return result
                }
                candidate.sendMessageToServer = wrapped
                connections.set(candidate, { original, wrapped })
            }
            for (const child of element.children) visit(child)
            const shadowRoot = (element as HTMLElement).shadowRoot
            if (shadowRoot) {
                for (const child of shadowRoot.children) visit(child)
            }
        }
        visit(gui)
        return () => {
            for (const [connection, { original, wrapped }] of connections) {
                if (connection.sendMessageToServer !== wrapped) continue
                connection.sendMessageToServer = original
            }
        }
    }
}