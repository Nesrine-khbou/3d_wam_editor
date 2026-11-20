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
