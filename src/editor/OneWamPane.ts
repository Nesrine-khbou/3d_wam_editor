import { GroupPanelPartInitParameters, IContentRenderer } from "dockview-core";
import { html } from "../utils/doc.ts";
import { WebAudioModule } from "@webaudiomodules/api";
import { OValue } from "../observable/collections/OValue.ts";

type MidiKeyboardElement = HTMLElement & {
    setNote: (state: number, note: number) => void;
};

type MidiKeyboardChangeEvent = Event & {
    note?: [number, number];
};

export class OneWamPane implements IContentRenderer{

    element = html.a`<div class=center_top_pane></div>`

    constructor(
        private audioContext: BaseAudioContext,
        private groupId: string,
        private url: string,
        private target_wam: OValue<WebAudioModule|null>,
    ){}

    private chain: Promise<any> = Promise.resolve()
    private gui?: Element
    private wam?: WebAudioModule
    private disposeof?: () => void
    private keyboardElement: MidiKeyboardElement | null = null
    private readonly wamKeyboardNotes = new Set<number>()
    private readonly externalKeyboardNotes = new Set<number>()
    onKeyboardNoteChange: (note: number, pressed: boolean) => void = () => {}

    private readonly onKeyboardChange = (event: Event): void => {
        const noteEvent = event as MidiKeyboardChangeEvent
        const [state, note] = noteEvent.note ?? []
        if (
            (state !== 0 && state !== 1)
            || typeof note !== "number"
            || !Number.isInteger(note)
            || note < 0
            || note > 127
        ) return
        if (state === 1) this.wamKeyboardNotes.add(note)
        else this.wamKeyboardNotes.delete(note)
        this.updateKeyboardNoteDisplay(note)
        this.onKeyboardNoteChange(note, state === 1)
    }

    private disconnectKeyboardGui(): void {
        this.keyboardElement?.removeEventListener("change", this.onKeyboardChange)
        this.keyboardElement = null
        for (const note of this.wamKeyboardNotes) this.onKeyboardNoteChange(note, false)
        this.wamKeyboardNotes.clear()
    }

    setKeyboardNoteState(note: number, pressed: boolean): void {
        if (pressed) this.externalKeyboardNotes.add(note)
        else this.externalKeyboardNotes.delete(note)
        this.updateKeyboardNoteDisplay(note)
    }

    private updateKeyboardNoteDisplay(note: number): void {
        const pressed = this.wamKeyboardNotes.has(note) || this.externalKeyboardNotes.has(note)
        this.keyboardElement?.setNote(pressed ? 1 : 0, note)
    }

    init(_: GroupPanelPartInitParameters): void {
        this.chain = this.chain.then(async()=>{
            if(this.wam && this.gui){
                this.disconnectKeyboardGui()
                this.wam.destroyGui(this.gui)
                this.wam.audioNode.destroy()
                this.wam = undefined
                this.gui = undefined
                this.element.replaceChildren()
            }
            const factory = (await import(this.url) as any).default as typeof WebAudioModule
            const wam = await factory.createInstance(this.groupId, this.audioContext)
            const gui = await wam.createGui()

            this.element.replaceChildren(gui)

            this.wam = wam
            this.gui = gui
            const keyboard = (gui as HTMLElement).shadowRoot?.querySelector("#keyboard")
            if (keyboard && typeof (keyboard as MidiKeyboardElement).setNote === "function") {
                this.keyboardElement = keyboard as MidiKeyboardElement
                this.keyboardElement.addEventListener("change", this.onKeyboardChange)
                for (const note of this.externalKeyboardNotes) this.updateKeyboardNoteDisplay(note)
            } else {
                console.warn("The WAM keyboard GUI does not expose its key display")
            }

            this.disposeof = this.target_wam.link(()=>{
                if(this.target_wam.value!=null){
                    this.wam!!.audioNode.connect(this.target_wam.value.audioNode)
                    this.wam!!.audioNode.connectEvents(this.target_wam.value.instanceId)
                }
            })   
        })    
    }

    dispose(): void {
        this.chain = this.chain.then(async()=>{
            this.disposeof?.()
            if(this.wam && this.gui){
                this.disconnectKeyboardGui()
                this.wam.destroyGui(this.gui)
                this.wam.audioNode.destroy()
                this.wam = undefined
                this.gui = undefined
                this.element.replaceChildren()
            }
        })
    }

}