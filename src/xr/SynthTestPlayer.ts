export interface SynthTestStep {
    readonly notes: readonly number[];
    /** Fraction of the step duration that the notes stay held (0 < gate <= 1). */
    readonly gate?: number;
}

export interface SynthTestTimerHost {
    setTimeout(callback: () => void, ms: number): ReturnType<typeof setTimeout>;
    clearTimeout(handle: ReturnType<typeof setTimeout>): void;
}

export interface SynthTestPlayerOptions {
    readonly stepMs?: number;
    readonly defaultGate?: number;
    readonly pattern?: readonly SynthTestStep[];
    readonly voicePrefix?: string;
    readonly timers?: SynthTestTimerHost;
    readonly onStateChange?: (playing: boolean) => void;
}

/**
 * Looping 4-bar synth arpeggio/chord pattern within the Pro54 49-key range (MIDI 36..84).
 * Designed to exercise oscillators, filter/amp envelopes, LFO, modulation, and delay
 * while animating the 3D keyboard keys as if a player were playing live.
 */
export const DEFAULT_SYNTH_TEST_PATTERN: readonly SynthTestStep[] = [
    // Bar 1: C minor
    { notes: [48, 60], gate: 0.72 },
    { notes: [55], gate: 0.65 },
    { notes: [63], gate: 0.72 },
    { notes: [55], gate: 0.65 },
    { notes: [60], gate: 0.72 },
    { notes: [63], gate: 0.65 },
    { notes: [67], gate: 0.80 },
    { notes: [63], gate: 0.65 },
    // Bar 2: Ab major
    { notes: [44, 56], gate: 0.72 },
    { notes: [51], gate: 0.65 },
    { notes: [60], gate: 0.72 },
    { notes: [51], gate: 0.65 },
    { notes: [56], gate: 0.72 },
    { notes: [60], gate: 0.65 },
    { notes: [63], gate: 0.80 },
    { notes: [60], gate: 0.65 },
    // Bar 3: F minor
    { notes: [41, 53], gate: 0.72 },
    { notes: [48], gate: 0.65 },
    { notes: [56], gate: 0.72 },
    { notes: [48], gate: 0.65 },
    { notes: [53], gate: 0.72 },
    { notes: [56], gate: 0.65 },
    { notes: [60], gate: 0.80 },
    { notes: [56], gate: 0.65 },
    // Bar 4: G7 -> resolves back to C minor
    { notes: [43, 55], gate: 0.72 },
    { notes: [50], gate: 0.65 },
    { notes: [59], gate: 0.72 },
    { notes: [50], gate: 0.65 },
    { notes: [53], gate: 0.72 },
    { notes: [59], gate: 0.65 },
    { notes: [62], gate: 0.80 },
    { notes: [59], gate: 0.65 },
];

const DEFAULT_STEP_MS = 260;
const DEFAULT_GATE = 0.7;
const DEFAULT_VOICE_PREFIX = "test-sound";

export class SynthTestPlayer {
    private readonly stepMs: number;
    private readonly defaultGate: number;
    private readonly pattern: readonly SynthTestStep[];
    private readonly voicePrefix: string;
    private readonly timers: SynthTestTimerHost;
    private readonly onStateChange?: (playing: boolean) => void;
    private playing = false;
    private stepIndex = 0;
    private activeVoiceCount = 0;
    private nextStepTimer: ReturnType<typeof setTimeout> | null = null;
    private gateOffTimer: ReturnType<typeof setTimeout> | null = null;

    constructor(
        private readonly setNote: (voiceId: string, note: number | null) => void,
        options: SynthTestPlayerOptions = {},
    ) {
        this.stepMs = Math.max(40, options.stepMs ?? DEFAULT_STEP_MS);
        this.defaultGate = Math.max(0.1, Math.min(0.95, options.defaultGate ?? DEFAULT_GATE));
        this.pattern = options.pattern && options.pattern.length > 0
            ? options.pattern
            : DEFAULT_SYNTH_TEST_PATTERN;
        this.voicePrefix = options.voicePrefix ?? DEFAULT_VOICE_PREFIX;
        this.timers = options.timers ?? {
            setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
            clearTimeout: handle => globalThis.clearTimeout(handle),
        };
        this.onStateChange = options.onStateChange;
    }

    get isPlaying(): boolean {
        return this.playing;
    }

    start(): void {
        if (this.playing) return;
        this.playing = true;
        this.stepIndex = 0;
        this.onStateChange?.(true);
        this.playCurrentStep();
    }

    stop(): void {
        if (!this.playing) return;
        this.playing = false;
        this.clearTimers();
        this.releaseActiveNotes();
        this.onStateChange?.(false);
    }

    toggle(): boolean {
        if (this.playing) this.stop();
        else this.start();
        return this.playing;
    }

    dispose(): void {
        this.stop();
    }

    private playCurrentStep(): void {
        if (!this.playing) return;
        this.clearTimers();
        this.releaseActiveNotes();

        const step = this.pattern[this.stepIndex % this.pattern.length];
        this.stepIndex = (this.stepIndex + 1) % this.pattern.length;

        const notes = step.notes;
        for (let index = 0; index < notes.length; index++) {
            this.setNote(`${this.voicePrefix}:${index}`, notes[index]);
        }
        this.activeVoiceCount = notes.length;

        const gate = Math.max(0.1, Math.min(0.95, step.gate ?? this.defaultGate));
        const gateMs = Math.max(20, Math.round(this.stepMs * gate));
        if (notes.length > 0) {
            this.gateOffTimer = this.timers.setTimeout(() => {
                this.gateOffTimer = null;
                this.releaseActiveNotes();
            }, gateMs);
        }

        this.nextStepTimer = this.timers.setTimeout(() => {
            this.nextStepTimer = null;
            this.playCurrentStep();
        }, this.stepMs);
    }

    private releaseActiveNotes(): void {
        for (let index = 0; index < this.activeVoiceCount; index++) {
            this.setNote(`${this.voicePrefix}:${index}`, null);
        }
        this.activeVoiceCount = 0;
    }

    private clearTimers(): void {
        if (this.gateOffTimer !== null) {
            this.timers.clearTimeout(this.gateOffTimer);
            this.gateOffTimer = null;
        }
        if (this.nextStepTimer !== null) {
            this.timers.clearTimeout(this.nextStepTimer);
            this.nextStepTimer = null;
        }
    }
}
