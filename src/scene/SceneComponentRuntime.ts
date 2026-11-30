import type {
    SceneComponentBinding,
    SceneComponentPose,
    SceneInputMapping,
    SceneInteraction,
    SceneInteractionBehavior,
    SceneVector3,
} from "../descriptor/WamGuiScene.ts";

export interface SceneParameterMetadata {
    id: string;
    minValue: number;
    maxValue: number;
    discreteStep?: number;
    exponent?: number;
}

export interface SceneComponentAdapter {
    readParameter(id: string): Promise<number> | number;
    writeParameter(id: string, value: number): Promise<void> | void;
    subscribeParameter?(id: string, listener: (value: number) => void): () => void;
    subscribeEventValue?(id: string, listener: (value: number) => void): () => void;
    readEventValue?(id: string): Promise<number> | number;
    subscribeStateValue?(id: string, listener: (value: unknown) => void): () => void;
    readStateValue?(id: string): Promise<unknown> | unknown;
    writeStateValue?(id: string, value: unknown): Promise<void> | void;
    emitEvent?(id: string, value?: number): Promise<void> | void;
    emitMidi?(bytes: readonly number[]): Promise<void> | void;
    subscribeMidiActivity?(listener: () => void): () => void;
}

export interface SceneComponentContract {
    behavior: SceneInteractionBehavior;
    pivot: SceneVector3;
    axis: SceneVector3;
    restPose?: SceneComponentPose;
    minPose?: SceneComponentPose;
    maxPose?: SceneComponentPose;
    inputMapping?: SceneInputMapping;
    binding?: SceneComponentBinding;
}

export interface SceneComponentRuntimeOptions {
    onValueChange?: (normalizedValue: number, pose: SceneComponentPose | undefined) => void;
    onUnavailable?: (error: Error) => void;
}

export function createSceneComponentContract(interaction: SceneInteraction): SceneComponentContract {
    return {
        behavior: interaction.behavior,
        pivot: interaction.pivot,
        axis: interaction.axis,
        ...(interaction.rest_pose ? { restPose: interaction.rest_pose } : {}),
        ...(interaction.min_pose ? { minPose: interaction.min_pose } : {}),
        ...(interaction.max_pose ? { maxPose: interaction.max_pose } : {}),
        ...(interaction.input_mapping ? { inputMapping: interaction.input_mapping } : {}),
        ...(interaction.binding ? { binding: interaction.binding } : {}),
    };
}

function finite(value: number, name: string): number {
    if (!Number.isFinite(value)) throw new TypeError(`${name} must be finite`);
    return value;
}

function mappingRange(binding: SceneComponentBinding): { minimum: number; maximum: number; step: number; exponent: number; inverted: boolean; clamp: "clamp" | "reject" } {
    if (!binding.mapping) throw new TypeError("Parameter component bindings require a mapping");
    const mapping = binding.mapping;
    return {
        minimum: mapping.minimum,
        maximum: mapping.maximum,
        step: mapping.step,
        exponent: mapping.exponent ?? 1,
        inverted: mapping.inverted ?? false,
        clamp: mapping.clamp ?? "clamp",
    };
}

export function validateSceneComponentBinding(
    binding: SceneComponentBinding,
    parameters: ReadonlyMap<string, SceneParameterMetadata> | Readonly<Record<string, SceneParameterMetadata>>,
): SceneComponentBinding {
    const metadata = typeof (parameters as ReadonlyMap<string, SceneParameterMetadata>).get === "function"
        ? (parameters as ReadonlyMap<string, SceneParameterMetadata>).get(binding.endpoint_id)
        : (parameters as Readonly<Record<string, SceneParameterMetadata>>)[binding.endpoint_id];
    if (!metadata) throw new Error(`Unavailable WAM parameter "${binding.endpoint_id}"`);
    if (metadata.id !== binding.endpoint_id) throw new Error(`WAM parameter identity mismatch for "${binding.endpoint_id}"`);
    const range = mappingRange(binding);
    if (range.minimum < metadata.minValue || range.maximum > metadata.maxValue || range.minimum >= range.maximum) {
        throw new RangeError(`Mapping for "${binding.endpoint_id}" is outside the exposed WAM parameter range`);
    }
    if (range.step < 0 || (metadata.discreteStep !== undefined && range.step !== 0 && range.step < metadata.discreteStep)) {
        throw new RangeError(`Mapping step for "${binding.endpoint_id}" is incompatible with the exposed WAM step`);
    }
    if (metadata.exponent !== undefined && binding.mapping?.exponent !== undefined && binding.mapping.exponent !== metadata.exponent) {
        throw new RangeError(`Mapping exponent for "${binding.endpoint_id}" does not match the exposed WAM exponent`);
    }
    return structuredClone(binding);
}

function toParameterValue(normalized: number, binding: SceneComponentBinding): number {
    const { minimum, maximum, step, exponent, inverted, clamp } = mappingRange(binding);
    let value = finite(normalized, "normalized component value");
    if (clamp === "reject" && (value < 0 || value > 1)) throw new RangeError("Normalized component value is outside [0, 1]");
    value = Math.max(0, Math.min(1, value));
    if (inverted) value = 1 - value;
    value = Math.pow(value, exponent);
    let result = minimum + value * (maximum - minimum);
    if (step > 0) result = minimum + Math.round((result - minimum) / step) * step;
    return Math.max(minimum, Math.min(maximum, result));
}

function fromParameterValue(value: number, binding: SceneComponentBinding): number {
    const { minimum, maximum, exponent, inverted } = mappingRange(binding);
    let normalized = (finite(value, "WAM parameter value") - minimum) / (maximum - minimum);
    normalized = Math.max(0, Math.min(1, normalized));
    normalized = Math.pow(normalized, 1 / exponent);
    return inverted ? 1 - normalized : normalized;
}

function interpolatePose(component: SceneComponentContract, value: number): SceneComponentPose | undefined {
    const min = component.minPose;
    const max = component.maxPose;
    if (!min && !max) return component.restPose;
    const interpolate = (a: SceneVector3 | undefined, b: SceneVector3 | undefined, fallback: SceneVector3): SceneVector3 | undefined => {
        if (!a && !b) return undefined;
        const from = a ?? fallback;
        const to = b ?? from;
        return from.map((entry, index) => entry + (to[index] - entry) * value) as SceneVector3;
    };
    return {
        position: interpolate(min?.position, max?.position, [0, 0, 0]),
        rotation: interpolate(min?.rotation, max?.rotation, [0, 0, 0]),
        scale: interpolate(min?.scale, max?.scale, [1, 1, 1]),
    };
}

export class SceneComponentRuntime {
    private disposed = false;
    private writing = false;
    private unsubscribe?: () => void;
    private value = 0;
    private readonly binding?: SceneComponentBinding;

    constructor(
        private readonly component: SceneComponentContract,
        private readonly adapter: SceneComponentAdapter,
        private readonly options: SceneComponentRuntimeOptions = {},
    ) {
        this.binding = component.binding;
        if (this.binding?.endpoint_type === "parameter") {
            if (!adapter.subscribeParameter) {
                this.options.onUnavailable?.(new Error(`WAM parameter "${this.binding.endpoint_id}" has no change subscription`));
            } else {
                this.unsubscribe = adapter.subscribeParameter(this.binding.endpoint_id, value => {
                    if (!this.disposed && !this.writing) this.applyExternalValue(value);
                });
            }
        } else if (this.binding?.endpoint_type === "event" && adapter.subscribeEventValue) {
            this.unsubscribe = adapter.subscribeEventValue(this.binding.endpoint_id, value => {
                if (!this.disposed) this.applyExternalEventValue(value);
            });
        }
    }

    async initialize(): Promise<number> {
        if (this.disposed) throw new Error("Scene component runtime is disposed");
        if (!this.binding) return this.value;
        if (this.binding.endpoint_type === "event") {
            try {
                if (this.adapter.readEventValue) this.applyExternalEventValue(await this.adapter.readEventValue(this.binding.endpoint_id));
                return this.value;
            } catch (error) {
                const failure = error instanceof Error ? error : new Error(String(error));
                this.options.onUnavailable?.(failure);
                throw failure;
            }
        }
        try {
            this.applyExternalValue(await this.adapter.readParameter(this.binding.endpoint_id));
            return this.value;
        } catch (error) {
            const failure = error instanceof Error ? error : new Error(String(error));
            this.options.onUnavailable?.(failure);
            throw failure;
        }
    }

    get normalizedValue(): number {
        return this.value;
    }

    async setNormalizedValue(value: number): Promise<void> {
        if (this.disposed) throw new Error("Scene component runtime is disposed");
        const normalized = Math.max(0, Math.min(1, finite(value, "normalized component value")));
        if (this.component.behavior === "display") return;
        this.value = normalized;
        this.options.onValueChange?.(normalized, interpolatePose(this.component, normalized));
        if (!this.binding) return;
        if (this.binding.endpoint_type === "event") {
            if (!this.adapter.emitEvent) throw new Error(`WAM event "${this.binding.endpoint_id}" is unavailable`);
            await this.adapter.emitEvent(this.binding.endpoint_id, normalized);
            return;
        }
        this.writing = true;
        try {
            await this.adapter.writeParameter(this.binding.endpoint_id, toParameterValue(normalized, this.binding));
        } finally {
            this.writing = false;
        }
    }

    async trigger(): Promise<void> {
        if (this.component.behavior !== "momentary") return this.setNormalizedValue(1);
        await this.setNormalizedValue(1);
        await this.setNormalizedValue(0);
    }

    dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        this.unsubscribe?.();
        this.unsubscribe = undefined;
    }

    private applyExternalValue(value: number): void {
        if (!this.binding || this.binding.endpoint_type !== "parameter") return;
        const normalized = fromParameterValue(value, this.binding);
        if (Math.abs(normalized - this.value) < 1e-9) return;
        this.value = normalized;
        this.options.onValueChange?.(normalized, interpolatePose(this.component, normalized));
    }

    private applyExternalEventValue(value: number): void {
        const normalized = Math.max(0, Math.min(1, finite(value, "normalized event value")));
        if (Math.abs(normalized - this.value) < 1e-9) return;
        this.value = normalized;
        this.options.onValueChange?.(normalized, interpolatePose(this.component, normalized));
    }
}
