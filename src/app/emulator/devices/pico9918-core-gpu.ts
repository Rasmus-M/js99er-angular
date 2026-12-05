import {CPU} from '../interfaces/cpu';
import {Breakpoint, BreakpointType} from '../../classes/breakpoint';
import {Decoder} from '../../classes/decoder';
import {Opcode} from '../../classes/opcode';
import {Util} from '../../classes/util';
import {F18AGPU} from './f18a-gpu';
import {TMS9900} from './tms9900';
import {Observable, Subject} from 'rxjs';

// The GPU inside pico9918.wasm, paced and debugged from here like the F18A GPU
export class PICO9918CoreGPU implements CPU {

    static SCANLINES_PER_FRAME = TMS9900.CYCLES_PER_FRAME / TMS9900.CYCLES_PER_SCANLINE;

    private p9: any;
    private setInt: (level: number) => void;
    private decoderTable = Decoder.getDecoderTable();

    // Instructions per scanline, which the library also runs straight after the write that triggers a program
    private slice: number;
    private cyclesPerInstruction: number;

    private breakpoints: Breakpoint[] = [];
    private auxBreakpoint: number | null = null;
    private stoppedAtBreakpoint = false;
    private suspended = false;

    private cycles = 0;
    private cycleCountStart = NaN;
    private cycleCountEnd = NaN;
    private cycleLog = new Int32Array(0x10000);
    private instructionSubject = new Subject<number>();

    private static instructionSize(instruction: number, opcode: Opcode | undefined): number {
        const extraWord = (addressingMode: number) => addressingMode === 2 ? 2 : 0;
        switch (opcode ? opcode.format : 0) {
            case 1:
                return 2 + extraWord((instruction & 0x0030) >> 4) + extraWord((instruction & 0x0c00) >> 10);
            case 3:
            case 4:
            case 6:
            case 9:
                return 2 + extraWord((instruction & 0x0030) >> 4);
            case 8:
                return opcode!.id !== 'STST' && opcode!.id !== 'STWP' ? 4 : 2;
            default:
                return 2;
        }
    }

    constructor(p9: any, setInt: (level: number) => void, instructionsPerSecond: number) {
        this.p9 = p9;
        this.setInt = setInt;
        this.slice = Math.max(1, Math.round(instructionsPerSecond / (60 * PICO9918CoreGPU.SCANLINES_PER_FRAME)));
        this.cyclesPerInstruction = F18AGPU.CYCLES_PER_SCANLINE / this.slice;
        this.applyArmSlice();
    }

    private hasBreakpoints(): boolean {
        return this.auxBreakpoint !== null ||
            this.breakpoints.some(breakpoint => breakpoint.type === BreakpointType.GPU_INSTRUCTION);
    }

    // With breakpoints, the triggering write must not run the program past one before it can be checked
    private applyArmSlice() {
        this.p9.p9_gpu_arm_slice(this.hasBreakpoints() ? 0 : this.slice);
    }

    // Returns whether the program is still running
    private stepInstructions(instructions: number): boolean {
        const result = this.p9.p9_gpu_step_n(instructions);
        this.setInt(result & 0xff);
        return (result & 0x100) !== 0;
    }

    private atInstructionBreakpoint(): boolean {
        const pc = this.getPc();
        for (const breakpoint of this.breakpoints) {
            if (breakpoint.type === BreakpointType.GPU_INSTRUCTION && pc === breakpoint.addr) {
                return true;
            }
        }
        return pc === this.auxBreakpoint;
    }

    reset(): void {
        this.auxBreakpoint = null;
        this.stoppedAtBreakpoint = false;
        this.suspended = false;
        this.cycles = 0;
        this.applyArmSlice();
    }

    run(cyclesToRun: number, skipBreakpoint?: boolean): number {
        const instructions = Math.max(1, Math.round(cyclesToRun / this.cyclesPerInstruction));
        if (!this.hasBreakpoints()) {
            this.stepInstructions(instructions);
            this.cycles += cyclesToRun;
            return 0;
        }
        for (let i = 0; i < instructions; i++) {
            if (!(i === 0 && skipBreakpoint) && this.atInstructionBreakpoint()) {
                this.stoppedAtBreakpoint = true;
                this.auxBreakpoint = null;
                this.applyArmSlice();
                return 0;
            }
            this.cycles += this.cyclesPerInstruction;
            if (!this.stepInstructions(1)) {
                break;
            }
        }
        return 0;
    }

    getPc(): number {
        return this.p9.pico9918_gpu_pc();
    }

    setPc(pc: number): void {
    }

    // The registers are a register file, as on the F18A, so there is no workspace
    getWp(): number {
        return 0;
    }

    setWp(wp: number): void {
    }

    getCycles(): number {
        return this.cycles;
    }

    addCycles(cycles: number): void {
        this.cycles += cycles;
    }

    isSuspended(): boolean {
        return this.suspended;
    }

    setSuspended(suspended: boolean): void {
        this.suspended = suspended;
    }

    isIdle(): boolean {
        return this.p9.p9_gpu_armed() === 0;
    }

    isStoppedAtBreakpoint(): boolean {
        return this.stoppedAtBreakpoint;
    }

    setStoppedAtBreakpoint(stopped: boolean): void {
        this.stoppedAtBreakpoint = stopped;
    }

    setBreakpoints(breakpoints: Breakpoint[]): void {
        this.breakpoints = breakpoints;
        this.applyArmSlice();
    }

    breakAfterNext(): void {
        const pc = this.getPc();
        const instruction = (this.p9.pico9918_gpu_mem_value(pc) << 8) | this.p9.pico9918_gpu_mem_value(pc + 1);
        this.auxBreakpoint = pc + PICO9918CoreGPU.instructionSize(instruction, this.decoderTable[instruction]);
        this.applyArmSlice();
    }

    getInternalRegsString(detailed: boolean): string {
        const st = this.p9.pico9918_gpu_status();
        return "PC :" + Util.toHexWord(this.getPc()) + " ST :" + Util.toHexWord(st) +
            ((st & 0x8000) ? ' L>' : '   ') + ((st & 0x4000) ? ' A>' : '   ') + ((st & 0x2000) ? ' EQ' : '   ') + ((st & 0x1000) ? ' C' : '  ') +
            ((st & 0x0800) ? ' OV' : '   ') + ((st & 0x0400) ? ' OP' : '   ') + ((st & 0x0200) ? ' X' : '  ');
    }

    getRegsStringFormatted(detailed: boolean): string {
        let s = "";
        for (let i = 0; i < 16; i++) {
            s += "R" + i + (i < 10 ? " " : "") + ":" + Util.toHexWord(this.p9.pico9918_gpu_reg_value(i)) + (i % 8 === 7 ? "\n" : " ");
        }
        return s;
    }

    dumpProfile(): void {
    }

    setTracing(tracing: boolean): void {
    }

    getCycleLog(): Int32Array {
        return this.cycleLog;
    }

    getCycleCount(): { start: number, end: number } {
        return {start: this.cycleCountStart, end: this.cycleCountEnd};
    }

    setCycleCount(start: number, end: number): void {
        this.cycleCountStart = start;
        this.cycleCountEnd = end;
    }

    instructionExecuting(): Observable<number> {
        return this.instructionSubject.asObservable();
    }

    getState(): any {
        return {
            auxBreakpoint: this.auxBreakpoint
        };
    }

    restoreState(state: any): void {
        this.auxBreakpoint = state.auxBreakpoint;
        this.applyArmSlice();
    }
}
