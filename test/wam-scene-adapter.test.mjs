import assert from "node:assert/strict";
import { test } from "node:test";

globalThis.window ??= {};
globalThis.document ??= { fonts: { add() {} } };
globalThis.FontFace ??= class {
    async load() { return this; }
};
const { createWamSceneAdapter } = await import("../dist/index.js");

test("WAM scene adapter reads and writes values in the raw parameter range", async () => {
    const calls = [];
    const node = new EventTarget();
    node.getParameterValues = async (normalized, ...ids) => {
        calls.push({ operation: "read", normalized, ids });
        return { cutoff: { id: "cutoff", value: normalized ? 0.25 : 25, normalized } };
    };
    node.setParameterValues = async values => calls.push({ operation: "write", values });
    node.getParameterInfo = async () => ({
        cutoff: {
            minValue: 0,
            maxValue: 100,
            denormalize: value => value * 100,
        },
    });

    const adapter = createWamSceneAdapter(node);
    assert.equal(await adapter.readParameter("cutoff"), 25);
    await adapter.writeParameter("cutoff", 75);
    assert.equal(calls[0].normalized, false);
    assert.deepEqual(calls[0].ids, ["cutoff"]);
    assert.deepEqual(calls[1].values.cutoff, { id: "cutoff", value: 75, normalized: false });
});

test("WAM scene adapter converts normalized automation events to raw values", async () => {
    const node = new EventTarget();
    node.getParameterValues = async () => ({});
    node.getParameterInfo = async () => ({
        cutoff: { minValue: 20, maxValue: 220, denormalize: value => 20 + value * 200 },
    });
    const adapter = createWamSceneAdapter(node);
    const values = [];
    const unsubscribe = adapter.subscribeParameter("cutoff", value => values.push(value));

    node.dispatchEvent(new CustomEvent("wam-automation", {
        detail: { type: "wam-automation", data: { id: "cutoff", value: 0.5, normalized: true } },
    }));
    await new Promise(resolve => setTimeout(resolve, 0));
    unsubscribe();

    assert.deepEqual(values, [120]);
});

test("WAM scene adapter polls external parameter changes for subscribers", async () => {
    let value = 25;
    let reads = 0;
    const node = new EventTarget();
    node.getParameterValues = async (_normalized, ...ids) => {
        reads++;
        return Object.fromEntries(ids.map(id => [id, { id, value, normalized: false }]));
    };
    const adapter = createWamSceneAdapter(node);
    const values = [];
    const unsubscribe = adapter.subscribeParameter("cutoff", next => values.push(next));

    try {
        await new Promise(resolve => setTimeout(resolve, 120));
        value = 75;
        await new Promise(resolve => setTimeout(resolve, 120));
        assert.deepEqual(values, [25, 75]);
        const readsAtUnsubscribe = reads;
        unsubscribe();
        await new Promise(resolve => setTimeout(resolve, 120));
        assert.equal(reads, readsAtUnsubscribe);
    } finally {
        unsubscribe();
    }
});

test("WAM scene adapter sends MIDI note-on and note-off event payloads", () => {
    const events = [];
    const node = new EventTarget();
    node.scheduleEvents = event => events.push(event);
    const adapter = createWamSceneAdapter(node);

    adapter.emitMidi([0x90, 60, 100]);
    adapter.emitMidi([0x80, 60, 0]);

    assert.deepEqual(events, [
        { type: "wam-midi", data: { bytes: [0x90, 60, 100] } },
        { type: "wam-midi", data: { bytes: [0x80, 60, 0] } },
    ]);
});

test("WAM scene adapter reports incoming MIDI endpoint activity and unsubscribes", () => {
    const listeners = new Set();
    const patchConnection = {
        addEndpointListener(endpointId, listener) {
            assert.equal(endpointId, "midiIn");
            listeners.add(listener);
        },
        removeEndpointListener(endpointId, listener) {
            assert.equal(endpointId, "midiIn");
            listeners.delete(listener);
        },
    };
    const node = new EventTarget();
    node.patchConnection = patchConnection;
    const adapter = createWamSceneAdapter(node);
    const activity = [];
    const unsubscribe = adapter.subscribeMidiActivity(() => activity.push("midi"));

    for (const listener of listeners) listener({ message: 0x903c64 });
    unsubscribe();
    for (const listener of listeners) listener({ message: 0x803c00 });

    assert.deepEqual(activity, ["midi"]);
    assert.equal(listeners.size, 0);
});

test("WAM scene adapter keeps Pro54 program controls synchronized through stored state", async () => {
    const storedValues = { currentProgram: 118, patchName: "Hammer Lead" };
    const stateListeners = new Set();
    const stateWrites = [];
    const patchConnection = {
        addStoredStateValueListener(listener) { stateListeners.add(listener); },
        removeStoredStateValueListener(listener) { stateListeners.delete(listener); },
        requestStoredStateValue(key) {
            for (const listener of stateListeners) listener({ key, value: storedValues[key] });
        },
        sendStoredStateValue(key, value) {
            storedValues[key] = value;
            stateWrites.push([key, value]);
            for (const listener of stateListeners) listener({ key, value });
        },
    };
    const node = new EventTarget();
    node.patchConnection = patchConnection;
    node.getParameterValues = async () => ({});
    node.getParameterInfo = async () => ({});
    node.setParameterValues = async () => {};
    node.scheduleEvents = () => {};
    const adapter = createWamSceneAdapter(node);
    const names = [];
    const digits = [];
    const unsubscribe = adapter.subscribeStateValue("patchName", value => names.push(value));
    const unsubscribeDigit = adapter.subscribeEventValue("pro54:program-digit-ones", value => digits.push(value));

    assert.equal(await adapter.readStateValue("currentProgram"), 118);
    assert.equal(await adapter.readEventValue("pro54:program-digit-ones"), 1);
    await adapter.emitEvent("pro54:program-digit-ones", 0);
    assert.equal(storedValues.currentProgram, 111);
    assert.equal(digits.at(-1), 0);
    await adapter.emitEvent("pro54:bank-mode", 1);
    await adapter.emitEvent("pro54:program-select-2", 1);
    assert.equal(storedValues.currentProgram, 121);
    await adapter.emitEvent("pro54:file-mode", 1);
    await adapter.emitEvent("pro54:program-select-3", 1);
    assert.equal(storedValues.currentProgram, 321);
    await adapter.emitEvent("pro54:record", 1);
    assert.equal(storedValues.recordEnabled, 1);
    assert.deepEqual(stateWrites.map(([key]) => key), [
        "currentProgram",
        "currentProgram",
        "currentProgram",
        "recordEnabled",
    ]);
    assert.deepEqual(names, ["Hammer Lead"]);
    unsubscribe();
    unsubscribeDigit();
});

test("Pro54 program buttons mirror native GUI mode and button behavior", async () => {
    const storedValues = { currentProgram: 118, recordEnabled: 0 };
    const stateListeners = new Set();
    const patchConnection = {
        addStoredStateValueListener(listener) { stateListeners.add(listener); },
        removeStoredStateValueListener(listener) { stateListeners.delete(listener); },
        requestStoredStateValue(key) {
            for (const listener of stateListeners) listener({ key, value: storedValues[key] });
        },
        sendStoredStateValue(key, value) {
            storedValues[key] = value;
            if (key === "currentProgram") programBank.lastKnownProgramID = value;
            for (const listener of stateListeners) listener({ key, value });
        },
    };
    const programBank = {
        id: "ProgramBank",
        children: [],
        fileButtonValue: 0,
        bankButtonValue: 0,
        recordButtonValue: 0,
        lastKnownProgramID: 118,
        fileButton: {
            buttonPress() {
                programBank.bankButtonValue = 0;
                programBank.fileButtonValue = programBank.fileButtonValue === 0 ? 1 : 0;
            },
        },
        bankButton: {
            buttonPress() {
                programBank.bankButtonValue = programBank.bankButtonValue === 0 ? 1 : 0;
                programBank.fileButtonValue = 0;
            },
        },
        recordButton: {
            buttonPress() {
                programBank.recordButtonValue = programBank.recordButtonValue === 0 ? 1 : 0;
                patchConnection.sendStoredStateValue("recordEnabled", programBank.recordButtonValue);
            },
        },
        programButtonPressed(value) {
            const index = programBank.fileButtonValue ? 2 : programBank.bankButtonValue ? 1 : 0;
            const place = 10 ** index;
            const currentDigit = Math.floor(programBank.lastKnownProgramID / place) % 10;
            patchConnection.sendStoredStateValue(
                "currentProgram",
                programBank.lastKnownProgramID + (value - currentDigit) * place,
            );
        },
    };
    const rootListeners = new Map();
    const guiRoot = {
        id: "wam-gui",
        children: [programBank],
        addEventListener(type, listener) { rootListeners.set(type, listener); },
        removeEventListener(type) { rootListeners.delete(type); },
    };
    const node = new EventTarget();
    node.patchConnection = patchConnection;
    node.getParameterValues = async () => ({});
    node.getParameterInfo = async () => ({});
    node.setParameterValues = async () => {};
    node.scheduleEvents = () => {};

    const adapter = createWamSceneAdapter(node);
    adapter.connectProgramControlGui(guiRoot);
    const fileValues = [];
    const bankValues = [];
    const recordValues = [];
    const programValues = [];
    adapter.subscribeEventValue("pro54:file-mode", value => fileValues.push(value));
    adapter.subscribeEventValue("pro54:bank-mode", value => bankValues.push(value));
    adapter.subscribeEventValue("pro54:record", value => recordValues.push(value));
    adapter.subscribeEventValue("pro54:program-select-2", value => programValues.push(value));

    await adapter.emitEvent("pro54:file-mode", 1);
    await adapter.emitEvent("pro54:program-select-2", 1);
    assert.equal(programBank.fileButtonValue, 1);
    assert.equal(storedValues.currentProgram, 218);
    assert.equal(fileValues.at(-1), 1);
    assert.equal(programValues.at(-1), 1);
    await adapter.emitEvent("pro54:program-select-2", 0);
    assert.equal(programValues.at(-1), 1);

    programBank.bankButton.buttonPress({ preventDefault() {} });
    rootListeners.get("mousedown")({ composedPath: () => [{ id: "ProgrammerBank" }] });
    assert.equal(bankValues.at(-1), 1);
    assert.equal(fileValues.at(-1), 0);

    await adapter.emitEvent("pro54:record", 1);
    assert.equal(storedValues.recordEnabled, 1);
    assert.equal(recordValues.at(-1), 1);

    adapter.connectProgramControlGui(null);
});
