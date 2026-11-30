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
    if (node.text_style === "seven_segment") {
        drawSevenSegmentText(context, width, height, node, text);
        return;
    }
    const fontWorldSize = Math.min(node.font_size ?? nodeSize[1] * 0.7, nodeSize[1] * 0.8);
    const fontPixels = Math.max(1, Math.round(fontWorldSize / nodeSize[1] * height));
    context.clearRect(0, 0, width, height);
    context.fillStyle = node.text_color ?? "white";
    context.font = `600 ${fontPixels}px ${node.font_family ?? "Arial"}`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    if (node.text_color) {
        context.shadowColor = node.text_color;
        context.shadowBlur = Math.max(1, fontPixels * 0.35);
    }
    context.fillText(text, width / 2, height / 2, width * 0.94);
}

const sevenSegmentDigits: Record<string, string> = {
    "0": "abcdef",
    "1": "bc",
    "2": "abdeg",
    "3": "abcdg",
    "4": "bcfg",
    "5": "acdfg",
    "6": "acdefg",
    "7": "abc",
    "8": "abcdefg",
    "9": "abcdfg",
};

function drawSevenSegmentText(
    context: CanvasRenderingContext2D,
    width: number,
    height: number,
    node: SceneVisualNode,
    text: string,
): void {
    context.clearRect(0, 0, width, height);
    const digits = [...text].filter(character => character in sevenSegmentDigits);
    if (digits.length === 0) return;

    const cellWidth = width / digits.length;
    const digitWidth = cellWidth * 0.72;
    const digitHeight = height * 0.84;
    const thickness = Math.min(digitWidth * 0.14, digitHeight * 0.12);
    const offsetY = (height - digitHeight) / 2;
    const color = node.text_color ?? "#ff1717";
    const segments: Record<string, [number, number, number, number]> = {
        a: [0.20, 0.04, 0.60, 0.12],
        g: [0.20, 0.44, 0.60, 0.12],
        d: [0.20, 0.84, 0.60, 0.12],
        f: [0.08, 0.12, 0.14, 0.34],
        b: [0.78, 0.12, 0.14, 0.34],
        e: [0.08, 0.54, 0.14, 0.34],
        c: [0.78, 0.54, 0.14, 0.34],
    };

    context.save();
    for (let index = 0; index < digits.length; index++) {
        const x = index * cellWidth + (cellWidth - digitWidth) / 2;
        const activeSegments = new Set(sevenSegmentDigits[digits[index]]);
        for (const [segment, [left, top, segmentWidth, segmentHeight]] of Object.entries(segments)) {
            context.fillStyle = activeSegments.has(segment) ? color : "#390909";
            if (activeSegments.has(segment)) {
                context.shadowColor = color;
                context.shadowBlur = Math.max(1, thickness * 0.8);
            } else {
                context.shadowBlur = 0;
            }
            context.fillRect(
                x + left * digitWidth,
                offsetY + top * digitHeight,
                Math.max(thickness, segmentWidth * digitWidth),
                Math.max(thickness, segmentHeight * digitHeight),
            );
        }
    }
    context.restore();
}
