import {Log} from '../../classes/log';
import {Stateful} from '../interfaces/stateful';
import {AudioBufferToWav} from '../../classes/audio-buffer-to-wav';

export class Tape implements Stateful {

    static LEVEL_CHANGE_FREQUENCY = 1379;
    static LEVEL_CHANGE_DURATION = 1 / Tape.LEVEL_CHANGE_FREQUENCY;

    static ZERO = [
        0.02942, 0.06662, 0.10464, 0.11216, 0.10729, 0.11098, 0.10819, 0.11016,
        0.10898, 0.10942, 0.10964, 0.10886, 0.11006, 0.10859, 0.11016, 0.10868,
        0.10990, 0.10909, 0.10938, 0.10956, 0.11001, 0.12289, 0.13377, 0.14345,
        0.16464, 0.20270, 0.25574, 0.35052, 0.47641, 0.60378, 0.69818, 0.66828,
        0.51514, 0.26288, 0.03446, 0.00001
    ];

    static ONE = [
        0.10538, 0.18196, 0.18171, 0.14378, 0.12331, 0.13664, 0.17567, 0.21852,
        0.26456, 0.33587, 0.42363, 0.54129, 0.65023, 0.67852, 0.58335, 0.37611,
        0.15033, -0.04245, -0.16285, -0.18843, -0.16048, -0.12770, -0.12698, -0.15790,
        -0.20117, -0.24331, -0.30351, -0.38475, -0.48914, -0.61134, -0.67988, -0.63930,
        -0.47039, -0.24116, -0.03194, -0.00001
    ];

    private static CPU_CLOCK = 3000000;
    private static AUDIO_GATE_BUFFER_LENGTH = 32768;
    // Buffered audio gate output in seconds: at least this much is aimed for, as the CPU runs a whole
    // frame at a time, and the oldest samples are dropped above the maximum, e.g. in fast mode
    private static AUDIO_GATE_MIN_LATENCY = 0.04;
    private static AUDIO_GATE_MAX_LATENCY = 0.1;
    // How far the audio gate rate may deviate from real time
    private static AUDIO_GATE_MAX_RATE_ADJUST = 0.05;

    private audioContext: AudioContext;
    private sampleRate: number;
    private samplesPerBit: number;
    private recordPressed: boolean;
    private playPressed: boolean;
    private motorOn: boolean;
    private playing: boolean;
    private recording: boolean;
    private audioBuffer: AudioBuffer;
    private sampleBuffer: number[];
    private playDelay: number;
    private paused: boolean;
    private sampleBufferOffset: number;
    private sampleBufferAudioOffset: number;
    private lastWriteValue: boolean | number | null;
    private lastWriteTime: number;
    private audioGateBuffer = new Float32Array(Tape.AUDIO_GATE_BUFFER_LENGTH);
    private audioGateBufferStart = 0;
    private audioGateBufferEnd = 0;
    private lastAudioGateTime = -1;
    // The output sample being built: how much of it has passed, in units of 1 / CPU_CLOCK, and the
    // sum of the gate values weighted by how long they lasted
    private audioGateSampleTime = 0;
    private audioGateSampleSum = 0;
    private audioGateValue = 0;
    private audioGateOutput = 0;
    private audioGateFilling = true;
    private audioGateRate = 1;
    private audioGateRateIntegral = 0;
    private audioGateError = 0;
    private zero: number[];
    private one: number[];

    private log: Log = Log.getLog();

    constructor() {
        if (AudioContext) {
            this.audioContext = new AudioContext();
        }
    }

    reset() {
        this.sampleRate = this.audioContext ? this.audioContext.sampleRate : 0;
        this.samplesPerBit = Math.floor(Tape.LEVEL_CHANGE_DURATION * this.sampleRate);
        if (this.sampleRate !== 0) {
            this.zero = this.resample(Tape.ZERO, 48000, this.sampleRate);
            this.one = this.resample(Tape.ONE, 48000, this.sampleRate);
        }
        this.recordPressed = false;
        this.playPressed = false;
        this.motorOn = false;
        this.playing = false;
        this.recording = false;
        this.sampleBuffer = [];
        this.playDelay = 0;
        this.paused = false;
        this.resetSampleBuffer();
        this.resetAudioGate();
    }

    resetSampleBuffer() {
        this.sampleBufferOffset = 0;
        this.sampleBufferAudioOffset = 0;
        this.lastWriteValue = null;
        this.lastWriteTime = -1;
    }

    loadTapeFile(fileBuffer: ArrayBuffer, callback: () => void) {
        const tape = this;
        if (this.audioContext) {
            this.audioContext.decodeAudioData(fileBuffer).then(
                function (audioBuffer: AudioBuffer) {
                    tape.audioBuffer = audioBuffer;
                    const sampleBuffer = new Float32Array(audioBuffer.length);
                    audioBuffer.copyFromChannel(sampleBuffer, 0);
                    tape.sampleBuffer = [];
                    for (let i = 0; i < audioBuffer.length; i++) {
                        tape.sampleBuffer[i] = sampleBuffer[i];
                    }
                    tape.resetSampleBuffer();
                    callback();
                },
                function (e) {
                    tape.log.error("Error decoding audio data: " + e);
                }
            );
        }
    }

    setPaused(paused: boolean) {
        this.paused = paused;
    }

    isPlayEnabled() {
        return this.sampleBufferOffset < this.sampleBuffer.length;
    }

    isRewindEnabled() {
        return this.sampleBufferOffset > 0 || this.sampleBufferAudioOffset > 0;
    }

    isRecordingAvailable() {
        return this.sampleBufferAudioOffset > 0;
    }

    record() {
        this.recordPressed = true;
        this.recording = this.motorOn;
        if (this.recording) {
            this.resetSampleBuffer();
        }
    }

    play() {
        this.playPressed = true;
        this.playing = this.motorOn;
        this.playDelay = 64;
    }

    rewind() {
        this.sampleBufferOffset = 0;
        this.sampleBufferAudioOffset = 0;
    }

    stop() {
        this.recordPressed = false;
        this.playPressed = false;
        this.recording = false;
        this.playing = false;
    }

    setMotorOn(value: boolean) {
        // this.log.info("Cassette motor " + (value ? "on" : "off"));
        this.motorOn = value;
        this.recording = this.recordPressed;
        this.playing = this.playPressed;
    }

    private resetAudioGate() {
        this.audioGateBufferStart = this.audioGateBufferEnd = 0;
        this.lastAudioGateTime = -1;
        this.audioGateSampleTime = this.audioGateSampleSum = 0;
        this.audioGateValue = this.audioGateOutput = 0;
        this.audioGateFilling = true;
        this.audioGateRate = 1;
        this.audioGateRateIntegral = this.audioGateError = 0;
    }

    /**
     * Set the audio gate level.
     * @param value On or off for the cassette audio gate, or a level for samples played by the PSG
     * @param time CPU cycle time of the change
     */
    setAudioGate(value: boolean | number, time: number) {
        this.advanceAudioGate(time);
        this.audioGateValue = typeof value === 'boolean' ? (value ? 0.75 : -0.75) : value;
    }

    /**
     * Render the audio gate output up to the given CPU cycle time into the buffer. Called at each
     * change and at the end of each frame, so the buffer is also kept filled between changes.
     * Each sample is the average level over its duration, so changes between samples aren't lost.
     */
    advanceAudioGate(time: number) {
        if (time < this.lastAudioGateTime) {
            // The cycle counter was restored or reset
            this.resetAudioGate();
        }
        if (this.lastAudioGateTime !== -1) {
            const maxBuffered = Math.round(this.sampleRate * Tape.AUDIO_GATE_MAX_LATENCY);
            let remaining = Math.min(
                (time - this.lastAudioGateTime) * this.sampleRate * this.audioGateRate,
                (maxBuffered + 1) * Tape.CPU_CLOCK
            );
            while (remaining > 0) {
                const step = Math.min(remaining, Tape.CPU_CLOCK - this.audioGateSampleTime);
                this.audioGateSampleSum += this.audioGateValue * step;
                this.audioGateSampleTime += step;
                remaining -= step;
                if (this.audioGateSampleTime >= Tape.CPU_CLOCK) {
                    this.audioGateBuffer[this.audioGateBufferEnd] = this.audioGateSampleSum / Tape.CPU_CLOCK;
                    this.audioGateBufferEnd = (this.audioGateBufferEnd + 1) % Tape.AUDIO_GATE_BUFFER_LENGTH;
                    this.audioGateSampleTime = this.audioGateSampleSum = 0;
                    if (this.getAudioGateBuffered() > maxBuffered) {
                        this.audioGateBufferStart = (this.audioGateBufferStart + 1) % Tape.AUDIO_GATE_BUFFER_LENGTH;
                    }
                }
            }
        }
        this.lastAudioGateTime = time;
    }

    private getAudioGateBuffered(): number {
        return (this.audioGateBufferEnd - this.audioGateBufferStart + Tape.AUDIO_GATE_BUFFER_LENGTH) % Tape.AUDIO_GATE_BUFFER_LENGTH;
    }

    private updateAudioGateBuffer(buffer: Float32Array) {
        const target = Math.max(buffer.length * 2, Math.round(this.sampleRate * Tape.AUDIO_GATE_MIN_LATENCY));
        // After running dry, wait for the buffer to fill up, rather than running dry again right away
        if (this.audioGateFilling && this.getAudioGateBuffered() >= target) {
            this.audioGateFilling = false;
            this.audioGateError = 0;
        }
        if (!this.audioGateFilling) {
            this.adjustAudioGateRate(target);
        }
        for (let i = 0; i < buffer.length; i++) {
            if (!this.audioGateFilling) {
                if (this.audioGateBufferStart !== this.audioGateBufferEnd) {
                    this.audioGateOutput = this.audioGateBuffer[this.audioGateBufferStart];
                    this.audioGateBufferStart = (this.audioGateBufferStart + 1) % Tape.AUDIO_GATE_BUFFER_LENGTH;
                } else {
                    this.audioGateFilling = true;
                }
            }
            buffer[i] = this.audioGateOutput;
        }
    }

    // The emulator doesn't run in lockstep with the audio clock, so the number of samples rendered per
    // CPU cycle is adjusted to keep the buffer at the target. This is a PI controller, like the one in
    // SIDMaster. The error is smoothed, because the buffer level jumps with each frame, which would
    // otherwise be heard as a wobble in pitch.
    private adjustAudioGateRate(target: number) {
        const max = Tape.AUDIO_GATE_MAX_RATE_ADJUST;
        const clamp = (x: number) => Math.max(-max, Math.min(max, x));
        this.audioGateError += ((target - this.getAudioGateBuffered()) / target - this.audioGateError) * 0.1;
        this.audioGateRateIntegral = clamp(this.audioGateRateIntegral + this.audioGateError * 0.001);
        this.audioGateRate = 1 + clamp(this.audioGateError * 0.1 + this.audioGateRateIntegral);
    }

    updateSoundBuffer(buffer: Float32Array) {
        if (!this.paused) {
            if (this.playing) {
                if (this.playDelay === 0) {
                    for (let i = 0; i < buffer.length; i++) {
                        buffer[i] = this.sampleBufferAudioOffset < this.sampleBuffer.length ? this.sampleBuffer[this.sampleBufferAudioOffset++] : 0;
                    }
                    return;
                } else {
                    this.playDelay--;
                }
            } else if (this.recording) {
                if (this.sampleBufferAudioOffset < this.sampleBuffer.length - buffer.length) {
                    for (let i = 0; i < buffer.length; i++) {
                        buffer[i] = this.sampleBuffer[this.sampleBufferAudioOffset++];
                    }
                    return;
                }
            }
        }
        this.updateAudioGateBuffer(buffer);
    }

    /*
    The reader routine is expected to work like this:
    function readBit() {
      var sign = 0;
      while (more data to read) {
        [wait for 5/8 period]
        var newSign = read();
        var bit;
        if (newSign != sign) {
          bit = 1;
        } else {
          bit = 0;
        }
        sign = newSign;
        while (sign == newSign) {
          sign = read();
        }
        return bit;
      }
    }
    */
    read(): number {
        const sampleBuffer = this.sampleBuffer;
        let readValue = 0;
        if (this.playing && sampleBuffer) {
            const samplesPerBit = this.samplesPerBit;
            const samplesPerHalfBit = samplesPerBit >> 1;
            const samplesPerQuarterBit = samplesPerBit >> 2;
            let offset = this.sampleBufferOffset;
            let posCount = 0;
            let negCount = 0;
            let zeroCount = 0;
            let sample = 0;
            // Determine if it's a positive, negative or zero run
            while (offset < sampleBuffer.length && posCount < samplesPerQuarterBit && negCount < samplesPerQuarterBit && zeroCount < samplesPerHalfBit) {
                sample = sampleBuffer[offset];
                if (sample > 0.08) {
                    posCount++;
                } else if (sample < -0.08) {
                    negCount++;
                } else {
                    zeroCount++;
                }
                offset++;
            }
            let runCount = posCount + negCount + zeroCount;
            // Read remainder of run
            if (posCount === samplesPerQuarterBit) {
                while (sample > 0 && runCount++ < samplesPerBit + 2) {
                    sample = sampleBuffer[++offset];
                }
                if (sample <= 0) {
                    runCount--;
                }
                readValue = 1;
            } else if (negCount === samplesPerQuarterBit) {
                while (sample < 0 && runCount++ < samplesPerBit + 2) {
                    sample = sampleBuffer[++offset];
                }
                if (sample >= 0) {
                    runCount--;
                }
                readValue = 0;
            }
            // console.log(runCount);
            if (runCount > samplesPerHalfBit + samplesPerQuarterBit) {
                offset -= samplesPerHalfBit;
            }
            this.sampleBufferOffset = offset;
        }

        return readValue;
    }

    // 1: 1/0, 0/1, next
    // 0: 1/0, ---, next

    write(value: boolean | number, time: number) {
        const interval = this.lastWriteTime === -1 ? 1 : time - this.lastWriteTime;
        if (interval === 1) {
            if (this.lastWriteValue !== null) {
                for (let i = 0; i < this.one.length; i++) {
                    this.sampleBuffer[this.sampleBufferOffset++] = this.lastWriteValue ? this.one[i] : -this.one[i];
                }
                this.lastWriteValue = null;
            } else {
               this.lastWriteValue = value;
            }
        } else if (interval === 2) {
            for (let i = 0; i < this.zero.length; i++) {
                this.sampleBuffer[this.sampleBufferOffset++] = this.lastWriteValue ? this.zero[i] : -this.zero[i];
            }
            this.lastWriteValue = value;
        } else {
            this.log.warn("Unsupported write interval: " + interval);
        }
        this.lastWriteTime = time;
    }

    getRecording(): ArrayBuffer {
        if (this.lastWriteValue !== null) {
            for (let i = 0; i < this.zero.length; i++) {
                this.sampleBuffer[this.sampleBufferOffset++] = this.lastWriteValue ? this.zero[i] : -this.zero[i];
            }
            this.lastWriteValue = null;
        }
        const array = new Float32Array(this.sampleBufferOffset);
        for (let i = 0; i < this.sampleBufferOffset; i++) {
            array[i] = this.sampleBuffer[i];
        }
        const audioBuffer = this.audioContext.createBuffer(1, array.length, this.sampleRate);
        audioBuffer.copyToChannel(array, 0);
        return AudioBufferToWav.convert(audioBuffer, { float32: false });
    }

    resample(signal: number[], oldSampleRate: number, newSampleRate: number): number[] {
        const oldLength = signal.length;
        const ratio = oldSampleRate / newSampleRate;
        const newLength = Math.round(oldLength / ratio);
        const newSignal: number[] = [];
        for (let i = 0; i < newLength; i++) {
            const t = i * ratio;
            const i1 = Math.floor(t);
            const i2 = Math.min(Math.ceil(t), oldLength - 1);
            newSignal[i] = signal[i1] + (signal[i2] - signal[i1]) * (t - i1);
        }
        return newSignal;
    }

    getState(): any {
        return {
            recordPressed: this.recordPressed,
            playPressed: this.playPressed,
            motorOn: this.motorOn,
            playing: this.playing,
            recording: this.recording,
            playDelay: this.playDelay,
            paused: this.paused,
            sampleBuffer: this.sampleBuffer,
            sampleBufferOffset: this.sampleBufferOffset,
            sampleBufferAudioOffset: this.sampleBufferAudioOffset,
            lastWriteValue: this.lastWriteValue,
            lastWriteTime: this.lastWriteTime
        };
    }

    restoreState(state: any) {
        this.resetAudioGate();
        this.recordPressed = state.recordPressed;
        this.playPressed = state.playPressed;
        this.motorOn = state.motorOn;
        this.playing = state.playing;
        this.recording = state.recording;
        this.playDelay = state.playDelay;
        this.paused = state.paused;
        this.sampleBuffer = state.sampleBuffer;
        this.sampleBufferOffset = state.sampleBufferOffset;
        this.sampleBufferAudioOffset = state.sampleBufferAudioOffset;
        this.lastWriteValue = state.lastWriteValue;
        this.lastWriteTime = state.lastWriteTime;
    }
}
