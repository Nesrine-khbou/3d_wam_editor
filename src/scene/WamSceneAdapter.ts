import type { WamEventType, WamNode } from "@webaudiomodules/api";
import type { SceneComponentAdapter, SceneParameterMetadata } from "./SceneComponentRuntime.ts";

export interface WamSceneAdapter extends SceneComponentAdapter {
    readonly node: WamNode;
}

export function createWamSceneAdapter(node: WamNode): WamSceneAdapter {
    return {
        node,
        async readParameter(id) {
            const values = await node.getParameterValues(true, id);
            const value = values[id]?.value;
            if (!Number.isFinite(value)) throw new Error(`WAM did not return parameter "${id}"`);
            return value;
        },
        async writeParameter(id, value) {
            await node.setParameterValues({ [id]: { id, value, normalized: true } });
        },
        subscribeParameter(id, listener) {
            const handle = (event: CustomEvent<{ id?: string; value?: number; normalized?: boolean }>) => {
                const value = event.detail.value;
                if (event.detail.id !== id || typeof value !== "number" || !Number.isFinite(value)) return;
                listener(value);
            };
            node.addEventListener("wam-automation", handle);
            return () => node.removeEventListener("wam-automation", handle);
        },
        async emitEvent(id, value) {
            node.scheduleEvents({
                type: id as WamEventType,
                data: value === undefined ? {} : { value },
            } as never);
        },
    };
}

export async function readWamParameterMetadata(node: WamNode): Promise<ReadonlyMap<string, SceneParameterMetadata>> {
    const info = await node.getParameterInfo();
    return new Map(Object.entries(info).map(([id, parameter]) => [
        id,
        {
            id,
            minValue: parameter.minValue,
            maxValue: parameter.maxValue,
            discreteStep: parameter.discreteStep,
            exponent: parameter.exponent,
        },
    ]));
}
