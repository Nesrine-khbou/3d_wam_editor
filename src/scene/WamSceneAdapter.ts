import type { WamEventType, WamNode } from "@webaudiomodules/api";
import type { SceneComponentAdapter, SceneParameterMetadata } from "./SceneComponentRuntime.ts";

export interface WamSceneAdapter extends SceneComponentAdapter {
    readonly node: WamNode;
}

export function createWamSceneAdapter(node: WamNode): WamSceneAdapter {
    let parameterInfo: ReturnType<WamNode["getParameterInfo"]> | null = null;
    const getParameterInfo = () => parameterInfo ??= node.getParameterInfo();
    const listeners = new Map<string, Set<(value: number) => void>>();
    const lastValues = new Map<string, number>();
    let pollTimer: ReturnType<typeof setInterval> | undefined;
    let polling = false;
    let pollFailureLogged = false;

    const notify = (id: string, value: number): void => {
        const parameterListeners = listeners.get(id);
        if (!parameterListeners || !Number.isFinite(value) || Object.is(lastValues.get(id), value)) return;
        lastValues.set(id, value);
        for (const listener of parameterListeners) {
            try {
                listener(value);
            } catch (error) {
                console.error(`Unable to update 3D control for WAM parameter "${id}"`, error);
            }
        }
    };

    const pollParameters = async (): Promise<void> => {
        if (polling || listeners.size === 0) return;
        polling = true;
        const ids = [...listeners.keys()];
        let values: Awaited<ReturnType<WamNode["getParameterValues"]>>;
        try {
            values = await node.getParameterValues(false, ...ids);
            pollFailureLogged = false;
        } catch (error) {
            if (!pollFailureLogged) {
                console.error("Unable to synchronize WAM parameter changes with the 3D scene", error);
                pollFailureLogged = true;
            }
            polling = false;
            return;
        }
        try {
            for (const id of ids) {
                const value = values[id]?.value;
                if (typeof value === "number") notify(id, value);
            }
        } finally {
            polling = false;
        }
    };

    const automationHandler = (event: Event): void => {
        const eventDetail = (event as CustomEvent<{
            data?: { id?: string; value?: number; normalized?: boolean };
            id?: string;
            value?: number;
            normalized?: boolean;
        }>).detail;
        const parameter = eventDetail.data ?? eventDetail;
        const { id, value } = parameter;
        if (!id || typeof value !== "number" || !Number.isFinite(value)) return;
        if (parameter.normalized) {
            void getParameterInfo().then(info => {
                const metadata = info[id];
                if (metadata) notify(id, metadata.denormalize(value));
            }).catch(error => {
                console.error(`Unable to synchronize normalized WAM parameter "${id}" with the 3D scene`, error);
            });
        } else {
            notify(id, value);
        }
    };

    const startSynchronization = (): void => {
        if (pollTimer !== undefined) return;
        node.addEventListener("wam-automation", automationHandler);
        // Parameter writes from other views aren't guaranteed to emit automation events.
        void pollParameters();
        pollTimer = setInterval(() => { void pollParameters(); }, 100);
    };

    const stopSynchronization = (): void => {
        if (pollTimer === undefined) return;
        clearInterval(pollTimer);
        pollTimer = undefined;
        node.removeEventListener("wam-automation", automationHandler);
    };

    return {
        node,
        async readParameter(id) {
            const values = await node.getParameterValues(false, id);
            const value = values[id]?.value;
            if (!Number.isFinite(value)) throw new Error(`WAM did not return parameter "${id}"`);
            return value;
        },
        async writeParameter(id, value) {
            await node.setParameterValues({ [id]: { id, value, normalized: false } });
        },
        subscribeParameter(id, listener) {
            const parameterListeners = listeners.get(id) ?? new Set<(value: number) => void>();
            parameterListeners.add(listener);
            listeners.set(id, parameterListeners);
            startSynchronization();
            return () => {
                parameterListeners.delete(listener);
                if (parameterListeners.size === 0) {
                    listeners.delete(id);
                    lastValues.delete(id);
                }
                if (listeners.size === 0) stopSynchronization();
            };
        },
        async emitEvent(id, value) {
            node.scheduleEvents({
                type: id as WamEventType,
                data: value === undefined ? {} : { value },
            } as never);
        },
        emitMidi(bytes) {
            node.scheduleEvents({
                type: "wam-midi",
                data: { bytes: [...bytes] },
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
