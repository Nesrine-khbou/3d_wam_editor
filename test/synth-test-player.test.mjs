import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { transformWithEsbuild } from "vite";

const sourcePath = new URL("../src/xr/SynthTestPlayer.ts", import.meta.url);
const source = await readFile(sourcePath, "utf8");
const { code } = await transformWithEsbuild(source, sourcePath.pathname, { loader: "ts", format: "esm" });
const { SynthTestPlayer, DEFAULT_SYNTH_TEST_PATTERN } = await import(
    `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`
);

function createFakeTimers() {
    let nextId = 1;
    let now = 0;
    const tasks = new Map();
    return {
        timers: {
            setTimeout(callback, ms) {
                const id = nextId++;
                tasks.set(id, { callback, runAt: now + ms });
                return id;
            },
            clearTimeout(id) {
                tasks.delete(id);
            },
        },
        advanceBy(ms) {
            const target = now + ms;
            while (true) {
                let earliestId = null;
                let earliestTask = null;
                for (const [id, task] of tasks.entries()) {
                    if (task.runAt <= target && (!earliestTask || task.runAt < earliestTask.runAt)) {
                        earliestId = id;
                        earliestTask = task;
                    }
                }
                if (!earliestTask) break;
                tasks.delete(earliestId);
                now = earliestTask.runAt;
                earliestTask.callback();
            }
            now = target;
        },
        pendingCount() {
            return tasks.size;
        },
    };
}

test("DEFAULT_SYNTH_TEST_PATTERN stays within the Pro54 49-key MIDI range (36..84)", () => {
    assert.ok(DEFAULT_SYNTH_TEST_PATTERN.length >= 16);
    for (const step of DEFAULT_SYNTH_TEST_PATTERN) {
        assert.ok(step.notes.length > 0);
        for (const note of step.notes) {
            assert.ok(Number.isInteger(note) && note >= 36 && note <= 84, `Note ${note} out of Pro54 range`);
        }
    }
});

test("SynthTestPlayer toggles playback, plays gated looping notes, and releases all notes on stop", () => {
    const fake = createFakeTimers();
    const events = [];
    const states = [];
    const player = new SynthTestPlayer(
        (voiceId, note) => events.push({ voiceId, note }),
        {
            stepMs: 200,
            pattern: [
                { notes: [48, 60], gate: 0.5 },
                { notes: [55], gate: 0.5 },
            ],
            timers: fake.timers,
            onStateChange: playing => states.push(playing),
        },
    );

    assert.equal(player.isPlaying, false);
    assert.equal(player.toggle(), true);
    assert.equal(player.isPlaying, true);
    assert.deepEqual(states, [true]);
    assert.deepEqual(events, [
        { voiceId: "test-sound:0", note: 48 },
        { voiceId: "test-sound:1", note: 60 },
    ]);

    // Gate off at 100ms releases the chord
    fake.advanceBy(100);
    assert.deepEqual(events.slice(2), [
        { voiceId: "test-sound:0", note: null },
        { voiceId: "test-sound:1", note: null },
    ]);

    // Next step at 200ms plays note 55
    fake.advanceBy(100);
    assert.deepEqual(events.slice(4), [
        { voiceId: "test-sound:0", note: 55 },
    ]);

    // Stopping mid-note immediately releases held voice and cancels timers
    assert.equal(player.toggle(), false);
    assert.equal(player.isPlaying, false);
    assert.deepEqual(states, [true, false]);
    assert.deepEqual(events.slice(5), [
        { voiceId: "test-sound:0", note: null },
    ]);
    assert.equal(fake.pendingCount(), 0);

    // Advancing time after stop produces no further events
    fake.advanceBy(1000);
    assert.equal(events.length, 6);
});
