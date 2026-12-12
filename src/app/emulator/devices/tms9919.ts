import {Log} from '../../classes/log';
import {SN76489} from './sn76489';
import {Util} from '../../classes/util';
import {PSG} from '../interfaces/psg';
import {Tape} from "./tape";
import {CPU} from "../interfaces/cpu";

export class TMS9919 implements PSG {

    /** Gain of each sample channel, so that two channels at full volume do not clip */
    private static SAMPLE_GAIN = 0.5;

    private sn76489: SN76489;
    private cpu: CPU;
    private tape: Tape;
    private sampleRate: number;
    private sampleLevel = 0;
    private log: Log;

    constructor (cpu: CPU, tape: Tape) {
        this.cpu = cpu;
        this.tape = tape;
        this.sn76489 = new SN76489();
        this.sampleRate = SN76489.SAMPLE_FREQUENCY;
        this.log = Log.getLog();
    }

    reset() {
        this.mute();
        this.sn76489.init(SN76489.CLOCK_3_58MHZ, this.sampleRate);
    }

    setSampleRate(sampleRate: number) {
        this.sampleRate = sampleRate;
        this.reset();
    }

    writeData(addr: number, b: number) {
        // this.log.info("PSG: " + Util.toHexByte(b));
        this.sn76489.write(b);
        this.updateAudioGate(this.sn76489.isSample(b));
    }

    // The sample channels share the audio gate, so it is set to the sum of their levels.
    // Samples are always written, as the cassette port may have set the gate in between. Other
    // writes only matter if they change the level, e.g. when a channel goes back to playing a tone.
    private updateAudioGate(sample: boolean) {
        const level = this.sn76489.getSampleLevel();
        if (sample || level !== this.sampleLevel) {
            this.sampleLevel = level;
            this.tape.setAudioGate(Math.min(level * TMS9919.SAMPLE_GAIN, 1), this.cpu.getCycles());
        }
    }

    mute() {
        this.sn76489.write(0x9F);
        this.sn76489.write(0xBF);
        this.sn76489.write(0xDF);
        this.sn76489.write(0xFF);
        this.updateAudioGate(false);
    }

    setGROMClock(gromClock: number) {
        this.log.info("GROM clock set to " + Util.toHexByte(gromClock));
        let divider;
        if (gromClock === 0xD6) {
            divider = 1;
        } else {
            divider = gromClock / 112;
        }
        this.sn76489.init(SN76489.CLOCK_3_58MHZ / divider, this.sampleRate);
    }

    update(buffer: Int8Array, length: number) {
        this.sn76489.update(buffer, 0, length);
    }

    getRegsString(detailed: boolean) {
        let s = '';
        if (detailed) {
            for (const r of this.sn76489.getRegs()) {
                s += (s.length > 0 ? ' ' : '') + Util.toHexByte(r);
            }
        }
        return s;
    }

    getState(): object {
        return {
            sn76489: this.sn76489.getState()
        };
    }

    restoreState(state: any) {
        this.sn76489.restoreState(state.sn76489);
        // The audio gate is silent after a restore
        this.sampleLevel = 0;
    }
}
