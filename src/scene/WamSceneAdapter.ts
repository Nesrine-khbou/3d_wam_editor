import type { WamEventType, WamNode } from "@webaudiomodules/api";
import type { SceneComponentAdapter, SceneParameterMetadata } from "./SceneComponentRuntime.ts";

export interface WamSceneAdapter extends SceneComponentAdapter {
    readonly node: WamNode;
    connectProgramControlGui(root: HTMLElement | null): void;
}

interface StoredStateEvent {
    key: string;
    value: unknown;
}

interface StoredStateConnection {
    addStoredStateValueListener(listener: (event: StoredStateEvent) => void): void;
    removeStoredStateValueListener(listener: (event: StoredStateEvent) => void): void;
    requestStoredStateValue(key: string): void;
    sendStoredStateValue(key: string, value: unknown): void;
}

interface MidiEndpointConnection {
    addEndpointListener(endpointId: string, listener: (event: { message: number }) => void): void;
    removeEndpointListener(endpointId: string, listener: (event: { message: number }) => void): void;
}

interface Pro54GuiButton {
    buttonPress(event: { preventDefault(): void }): void;
}

interface Pro54ProgramBankGui {
    fileButtonValue: number;
    bankButtonValue: number;
    recordButtonValue: number;
    lastKnownProgramID: number;
    fileButton: Pro54GuiButton;
    bankButton: Pro54GuiButton;
    recordButton: Pro54GuiButton;
    programButtonPressed(value: number): void;
}

function isPro54GuiButton(value: unknown): value is Pro54GuiButton {
    return typeof value === "object" && value !== null
        && "buttonPress" in value && typeof value.buttonPress === "function";
}

function isPro54ProgramBankGui(value: unknown): value is Pro54ProgramBankGui {
    if (typeof value !== "object" || value === null) return false;
    const bank = value as Partial<Pro54ProgramBankGui>;
    return typeof bank.fileButtonValue === "number"
        && typeof bank.bankButtonValue === "number"
        && typeof bank.recordButtonValue === "number"
        && typeof bank.lastKnownProgramID === "number"
        && isPro54GuiButton(bank.fileButton)
        && isPro54GuiButton(bank.bankButton)
        && isPro54GuiButton(bank.recordButton)
        && typeof bank.programButtonPressed === "function";
}

function findPro54ProgramBankGui(root: HTMLElement): Pro54ProgramBankGui | undefined {
    const pending: Element[] = [root];
    while (pending.length > 0) {
        const element = pending.pop()!;
        if (element.id === "ProgramBank" && isPro54ProgramBankGui(element)) return element;
        pending.push(...Array.from(element.children));
        if ("shadowRoot" in element) {
            const shadowRoot = (element as HTMLElement).shadowRoot;
            if (shadowRoot) pending.push(...Array.from(shadowRoot.children));
        }
    }
    return undefined;
}

function isStoredStateConnection(value: unknown): value is StoredStateConnection {
    if (typeof value !== "object" || value === null) return false;
    const connection = value as Partial<StoredStateConnection>;
    return typeof connection.addStoredStateValueListener === "function"
        && typeof connection.removeStoredStateValueListener === "function"
        && typeof connection.requestStoredStateValue === "function"
        && typeof connection.sendStoredStateValue === "function";
}

function isMidiEndpointConnection(value: unknown): value is MidiEndpointConnection {
    if (typeof value !== "object" || value === null) return false;
    const connection = value as Partial<MidiEndpointConnection>;
    return typeof connection.addEndpointListener === "function"
        && typeof connection.removeEndpointListener === "function";
}

export function createWamSceneAdapter(node: WamNode): WamSceneAdapter {
    const patchConnection = (node as WamNode & { patchConnection?: unknown }).patchConnection;
    const storedState = isStoredStateConnection(patchConnection) ? patchConnection : undefined;
    const midiConnection = isMidiEndpointConnection(patchConnection) ? patchConnection : undefined;
    let parameterInfo: ReturnType<WamNode["getParameterInfo"]> | null = null;
    const getParameterInfo = () => parameterInfo ??= node.getParameterInfo();
    const listeners = new Map<string, Set<(value: number) => void>>();
    const eventValueListeners = new Map<string, Set<(value: number) => void>>();
    const lastValues = new Map<string, number>();
    let programSelectionMode: "program" | "bank" | "file" = "program";
    let programBankGui: Pro54ProgramBankGui | undefined;
    let programControlGuiRoot: HTMLElement | undefined;
    let pollTimer: ReturnType<typeof setInterval> | undefined;
    let polling = false;
    let pollFailureLogged = false;

    const notifyEventValue = (id: string, value: number): void => {
        const eventListeners = eventValueListeners.get(id);
        if (!eventListeners || !Number.isFinite(value)) return;
        for (const listener of eventListeners) listener(value);
    };

    const notifyProgramButtonValues = (program: number): void => {
        if (!Number.isInteger(program) || program < 111 || program > 888) return;
        const index = programSelectionMode === "file" ? 2 : programSelectionMode === "bank" ? 1 : 0;
        const selectedDigit = Math.floor(program / (10 ** index)) % 10;
        for (let button = 1; button <= 8; button++) {
            notifyEventValue(`pro54:program-select-${button}`, selectedDigit === button ? 1 : 0);
        }
    };

    const syncProgramControlsFromGui = (): void => {
        if (!programBankGui) return;
        programSelectionMode = programBankGui.fileButtonValue >= 0.5
            ? "file"
            : programBankGui.bankButtonValue >= 0.5 ? "bank" : "program";
        notifyEventValue("pro54:file-mode", programSelectionMode === "file" ? 1 : 0);
        notifyEventValue("pro54:bank-mode", programSelectionMode === "bank" ? 1 : 0);
        notifyEventValue("pro54:record", programBankGui.recordButtonValue >= 0.5 ? 1 : 0);
        notifyProgramButtonValues(programBankGui.lastKnownProgramID);
    };

    const handleProgramControlGuiEvent = (event: Event): void => {
        if (!programBankGui) return;
        const relevantIds = new Set(["ProgrammerRecord", "ProgrammerFile", "ProgrammerBank"]);
        const control = event.composedPath().find(target =>
            typeof target === "object" && target !== null
            && "id" in target && typeof target.id === "string" && relevantIds.has(target.id),
        );
        if (control) syncProgramControlsFromGui();
    };

    const connectProgramControlGui = (root: HTMLElement | null): void => {
        if (programControlGuiRoot) {
            programControlGuiRoot.removeEventListener("mousedown", handleProgramControlGuiEvent);
            programControlGuiRoot.removeEventListener("touchstart", handleProgramControlGuiEvent);
        }
        programControlGuiRoot = root ?? undefined;
        programBankGui = root ? findPro54ProgramBankGui(root) : undefined;
        if (root) {
            root.addEventListener("mousedown", handleProgramControlGuiEvent);
            root.addEventListener("touchstart", handleProgramControlGuiEvent);
        } else {
            programSelectionMode = "program";
        }
        syncProgramControlsFromGui();
    };

    const invokeNativeGuiButton = (button: Pro54GuiButton | undefined): boolean => {
        if (!button) return false;
        button.buttonPress({ preventDefault() {} });
        syncProgramControlsFromGui();
        return true;
    };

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

    const readStoredStateValue = (id: string): Promise<unknown> => {
        if (!storedState) throw new Error(`WAM stored state "${id}" is unavailable`);
        return new Promise((resolve, reject) => {
            let settled = false;
            const finish = (error?: Error, value?: unknown): void => {
                if (settled) return;
                settled = true;
                clearTimeout(timeout);
                storedState.removeStoredStateValueListener(listener);
                if (error) reject(error);
                else resolve(value);
            };
            const listener = (event: StoredStateEvent): void => {
                if (event.key === id) finish(undefined, event.value);
            };
            const timeout = setTimeout(
                () => finish(new Error(`Timed out reading WAM stored state "${id}"`)),
                3000,
            );
            storedState.addStoredStateValueListener(listener);
            try {
                storedState.requestStoredStateValue(id);
            } catch (error) {
                finish(error instanceof Error ? error : new Error(String(error)));
            }
        });
    };

    const writeStoredStateValue = (id: string, value: unknown): void => {
        if (!storedState) throw new Error(`WAM stored state "${id}" is unavailable`);
        storedState.sendStoredStateValue(id, value);
    };

    const readProgramValue = async (): Promise<number> => {
        const value = await readStoredStateValue("currentProgram");
        if (typeof value !== "number" || !Number.isInteger(value) || value < 111 || value > 888) {
            throw new TypeError("Pro54 currentProgram stored state is not a three-digit program number");
        }
        return value;
    };

    const eventValueFromStoredState = (id: string, value: unknown): number => {
        const digitEvent = /^pro54:program-digit-(hundreds|tens|ones)$/.exec(id);
        if (digitEvent) {
            if (typeof value !== "number" || !Number.isInteger(value) || value < 111 || value > 888) {
                throw new TypeError("Pro54 currentProgram stored state is not a three-digit program number");
            }
            const index = digitEvent[1] === "hundreds" ? 2 : digitEvent[1] === "tens" ? 1 : 0;
            const digit = Math.floor(value / (10 ** index)) % 10;
            return (digit - 1) / 7;
        }
        if (id === "pro54:record") {
            if (value === undefined) return 0;
            if (typeof value !== "number" && typeof value !== "boolean") {
                throw new TypeError("Pro54 recordEnabled stored state must be a number or boolean");
            }
            return Number(value) >= 0.5 ? 1 : 0;
        }
        const selectEvent = /^pro54:program-select-([1-8])$/.exec(id);
        if (selectEvent) {
            if (typeof value !== "number" || !Number.isInteger(value) || value < 111 || value > 888) {
                throw new TypeError("Pro54 currentProgram stored state is not a three-digit program number");
            }
            const index = programSelectionMode === "file" ? 2 : programSelectionMode === "bank" ? 1 : 0;
            return Math.floor(value / (10 ** index)) % 10 === Number(selectEvent[1]) ? 1 : 0;
        }
        return 0;
    };

    const getEventValue = async (id: string): Promise<number> => {
        if (/^pro54:program-digit-(hundreds|tens|ones)$/.test(id)) {
            return eventValueFromStoredState(id, await readProgramValue());
        }
        if (/^pro54:program-select-[1-8]$/.test(id)) {
            return eventValueFromStoredState(id, await readProgramValue());
        }
        if (id === "pro54:file-mode") return programSelectionMode === "file" ? 1 : 0;
        if (id === "pro54:bank-mode") return programSelectionMode === "bank" ? 1 : 0;
        if (id === "pro54:record") return eventValueFromStoredState(id, await readStoredStateValue("recordEnabled"));
        return 0;
    };

    const subscribeEventValue = (id: string, listener: (value: number) => void): (() => void) => {
        const valueListeners = eventValueListeners.get(id) ?? new Set<(value: number) => void>();
        valueListeners.add(listener);
        eventValueListeners.set(id, valueListeners);
        const digitEvent = /^pro54:program-digit-(hundreds|tens|ones)$/.exec(id);
        const selectEvent = /^pro54:program-select-[1-8]$/.exec(id);
        const stateKey = digitEvent || selectEvent
            ? "currentProgram"
            : id === "pro54:record" ? "recordEnabled" : undefined;
        let stateListener: ((event: StoredStateEvent) => void) | undefined;
        if (storedState && stateKey) {
            stateListener = event => {
                if (event.key !== stateKey) return;
                try {
                    notifyEventValue(id, eventValueFromStoredState(id, event.value));
                } catch (error) {
                    console.error(`Unable to synchronize Pro54 control "${id}" with stored state`, error);
                }
            };
            storedState.addStoredStateValueListener(stateListener);
            storedState.requestStoredStateValue(stateKey);
        }
        return () => {
            valueListeners.delete(listener);
            if (valueListeners.size === 0) eventValueListeners.delete(id);
            if (stateListener) storedState?.removeStoredStateValueListener(stateListener);
        };
    };

    const changeProgramDigit = async (index: number, digit: number): Promise<void> => {
        if (!Number.isInteger(digit) || digit < 1 || digit > 8) {
            throw new RangeError("Pro54 program digits must be between 1 and 8");
        }
        const currentProgram = await readProgramValue();
        const place = 10 ** index;
        const currentDigit = Math.floor(currentProgram / place) % 10;
        writeStoredStateValue("currentProgram", currentProgram + (digit - currentDigit) * place);
    };

    const emitPro54Event = async (id: string, value: number | undefined): Promise<boolean> => {
        if (!id.startsWith("pro54:")) return false;
        if (value === undefined || !Number.isFinite(value)) {
            throw new TypeError(`Pro54 control "${id}" requires a finite value`);
        }
        if (id === "pro54:record") {
            if (!invokeNativeGuiButton(programBankGui?.recordButton)) {
                writeStoredStateValue("recordEnabled", value >= 0.5 ? 1 : 0);
            }
            return true;
        }
        if (id === "pro54:file-mode" || id === "pro54:bank-mode") {
            const mode = id === "pro54:file-mode" ? "file" : "bank";
            if (programBankGui) {
                invokeNativeGuiButton(mode === "file" ? programBankGui.fileButton : programBankGui.bankButton);
            } else {
                if (value >= 0.5) {
                    programSelectionMode = programSelectionMode === mode ? "program" : mode;
                } else if (programSelectionMode === mode) {
                    programSelectionMode = "program";
                }
                notifyEventValue("pro54:file-mode", programSelectionMode === "file" ? 1 : 0);
                notifyEventValue("pro54:bank-mode", programSelectionMode === "bank" ? 1 : 0);
                if (storedState) {
                    void readProgramValue().then(notifyProgramButtonValues).catch(error => {
                        console.error("Unable to update Pro54 program button selection", error);
                    });
                }
            }
            return true;
        }

        const digitEvent = /^pro54:program-digit-(hundreds|tens|ones)$/.exec(id);
        if (digitEvent) {
            const index = digitEvent[1] === "hundreds" ? 2 : digitEvent[1] === "tens" ? 1 : 0;
            await changeProgramDigit(index, Math.round(value * 7) + 1);
            return true;
        }

        const selectEvent = /^pro54:program-select-([1-8])$/.exec(id);
        if (selectEvent) {
            if (value >= 0.5) {
                if (programBankGui) {
                    programBankGui.programButtonPressed(Number(selectEvent[1]));
                    syncProgramControlsFromGui();
                } else {
                    const index = programSelectionMode === "file" ? 2 : programSelectionMode === "bank" ? 1 : 0;
                    await changeProgramDigit(index, Number(selectEvent[1]));
                }
            } else if (programBankGui) {
                syncProgramControlsFromGui();
            } else {
                notifyProgramButtonValues(await readProgramValue());
            }
            return true;
        }
        throw new Error(`Unsupported Pro54 control event "${id}"`);
    };

    return {
        node,
        connectProgramControlGui,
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
        subscribeEventValue,
        readEventValue: getEventValue,
        ...(midiConnection ? {
            subscribeMidiActivity(listener: () => void) {
                const endpointListener = (event: { message: number }): void => {
                    if (Number.isFinite(event.message)) listener();
                };
                midiConnection.addEndpointListener("midiIn", endpointListener);
                return () => midiConnection.removeEndpointListener("midiIn", endpointListener);
            },
        } : {}),
        ...(storedState ? {
            subscribeStateValue(id: string, listener: (value: unknown) => void) {
                const stateListener = (event: StoredStateEvent): void => {
                    if (event.key === id) listener(event.value);
                };
                storedState.addStoredStateValueListener(stateListener);
                storedState.requestStoredStateValue(id);
                return () => storedState.removeStoredStateValueListener(stateListener);
            },
            readStateValue: readStoredStateValue,
            writeStateValue: writeStoredStateValue,
        } : {}),
        async emitEvent(id, value) {
            if (await emitPro54Event(id, value)) return;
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
