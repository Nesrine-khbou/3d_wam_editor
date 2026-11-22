import type { SceneVisualNode } from "../descriptor/WamGuiScene.ts";

export function getSceneTextTextureSize(node: SceneVisualNode): { width: number; height: number } {
    const [width, height] = node.size ?? [1, 0.3];
    const aspectRatio = width / height;
    if (aspectRatio >= 4) {
        return { width: 1024, height: Math.max(32, Math.round(1024 / aspectRatio)) };
    }
    return { width: Math.max(64, Math.round(256 * aspectRatio)), height: 256 };
}

export function drawSceneText(
    context: CanvasRenderingContext2D,
    width: number,
    height: number,
    node: SceneVisualNode,
    text: string,
): void {
    const nodeSize = node.size ?? [1, 0.3];
    const fontWorldSize = Math.min(node.font_size ?? nodeSize[1] * 0.7, nodeSize[1] * 0.8);
    const fontPixels = Math.max(1, Math.round(fontWorldSize / nodeSize[1] * height));
    context.clearRect(0, 0, width, height);
    context.fillStyle = "white";
    context.font = `600 ${fontPixels}px ${node.font_family ?? "Arial"}`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(text, width / 2, height / 2, width * 0.94);
}
