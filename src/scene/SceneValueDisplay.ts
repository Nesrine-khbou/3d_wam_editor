import type { SceneVisualNode } from "../descriptor/WamGuiScene.ts";

type SceneValueBinding = NonNullable<SceneVisualNode["value_binding"]>;

export function formatSceneValueDisplay(binding: SceneValueBinding, value: unknown, nodeId: string): string {
    if (binding.format === "text") {
        if (typeof value !== "string") throw new TypeError(`Display "${nodeId}" expected text state`);
        return value;
    }
    if (typeof value !== "number" || !Number.isFinite(value)) {
        throw new TypeError(`Display "${nodeId}" expected a numeric WAM value`);
    }
    if (binding.format === "integer") return String(Math.round(value));
    if (binding.format === "integer_2digit") return String(Math.round(value)).padStart(2, "0");
    const digits = String(Math.trunc(value)).padStart(3, "0");
    const digitIndex = binding.format === "program_digit_hundreds"
        ? 0
        : binding.format === "program_digit_tens" ? 1 : 2;
    return digits[digitIndex] ?? "";
}
