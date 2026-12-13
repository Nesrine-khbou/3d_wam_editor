import { initializeWamHost } from "@webaudiomodules/sdk";
import { WebAudioModule } from "@webaudiomodules/api";
import { createWamSceneAdapter, readWamParameterMetadata } from "./scene/WamSceneAdapter.ts";
import { Pro54Example } from "./examples/pro54.ts";
import { WamGui3DPane } from "./editor/WamGui3DPane.ts";
import type { WamGuiSceneDocument } from "./descriptor/WamGuiScene.ts";

function getViewerElements(): { sceneHost: HTMLDivElement; status: HTMLParagraphElement } {
    const sceneHost = document.getElementById("synth-scene");
    const status = document.getElementById("synth-status");
    if (!(sceneHost instanceof HTMLDivElement) || !(status instanceof HTMLParagraphElement)) {
        throw new Error("The synth viewer page is missing its scene or status element");
    }
    return { sceneHost, status };
}

function getSceneDocument(): WamGuiSceneDocument {
    const sceneDocument = Pro54Example.scene;
    if (!sceneDocument) throw new Error("The Pro54 example does not contain a scene");
    return sceneDocument;
}

const { sceneHost, status } = getViewerElements();
const sceneDocument = getSceneDocument();

let audioContext: AudioContext | undefined;
let wamInstance: WebAudioModule | undefined;
let sceneView: WamGui3DPane | undefined;

const resumeAudio = (): void => {
    if (!audioContext || audioContext.state !== "suspended") return;
    void audioContext.resume().catch(error => {
        console.error("Unable to start synth audio after user interaction", error);
        status.hidden = false;
        status.dataset.state = "error";
        status.textContent = "Audio could not start. Check your browser audio permissions and try again.";
    });
};

const disposeViewer = (): void => {
    document.removeEventListener("pointerdown", resumeAudio, true);
    document.removeEventListener("keydown", resumeAudio, true);
    if (sceneView) {
        sceneView.dispose();
        sceneView.scene.dispose();
        sceneView.engine.dispose();
        sceneView = undefined;
    }
    if (wamInstance) {
        wamInstance.audioNode.destroy();
        wamInstance = undefined;
    }
    if (audioContext && audioContext.state !== "closed") {
        const context = audioContext;
        audioContext = undefined;
        void context.close().catch(error => console.error("Unable to close synth audio", error));
    }
};

window.addEventListener("pagehide", disposeViewer, { once: true });

async function showSynth(): Promise<void> {
    try {
        const viewer = new WamGui3DPane();
        sceneView = viewer;
        viewer.element.style.width = "100%";
        viewer.element.style.height = "100%";
        viewer.element.setAttribute("aria-label", "Interactive 3D Pro54 synthesizer");
        const canvas = viewer.element.querySelector("canvas");
        canvas?.setAttribute("aria-label", "3D Pro54 synth; drag to orbit, scroll to zoom, click keys and controls");
        sceneHost.replaceChildren(viewer.element);
        viewer.scene.clearColor.set(0.055, 0.05, 0.045, 1);
        viewer.setSceneDocument(sceneDocument, null, () => {}, () => {});
        viewer.engine.resize();
        viewer.fitScene();
        viewer.camera.radius = 1.8;
        viewer.startRenderLoop();

        status.textContent = "Loading Pro54 audio engine…";
        const context = new AudioContext();
        audioContext = context;
        document.addEventListener("pointerdown", resumeAudio, true);
        document.addEventListener("keydown", resumeAudio, true);

        const [groupId] = await initializeWamHost(context);
        const module = (await import(/* @vite-ignore */ Pro54Example.wam_url)).default as typeof WebAudioModule;
        const instance = await module.createInstance(groupId, context);
        wamInstance = instance;
        instance.audioNode.connect(context.destination);

        const adapter = createWamSceneAdapter(instance.audioNode);
        const parameters = await readWamParameterMetadata(instance.audioNode);
        viewer.setSceneComponentAdapter(adapter, parameters);
        status.hidden = true;
    } catch (error) {
        console.error("Unable to load the Pro54 synth", error);
        disposeViewer();
        status.dataset.state = "error";
        status.textContent = error instanceof Error
            ? `Unable to load Pro54 audio: ${error.message}`
            : "Unable to load Pro54 audio.";
    }
}

void showSynth();
