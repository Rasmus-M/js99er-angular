import {Log} from '../../classes/log';
import {Util} from '../../classes/util';

// What a program does to pico9918-core, logged as F18A logs it. The library reports changes,
// so a register written with the value it already holds is not logged.
export class PICO9918CoreLog {

    // pico9918_mode_t
    static MODE_NAMES = ["Graphics I", "Graphics II", "Text", "Multicolor", "Text 80", "Graphics IV", "Graphics V", "Graphics VI", "Graphics VII"];

    private name: string;
    private mode = -1;
    private log = Log.getLog();

    constructor(name: string) {
        this.name = name;
    }

    reset(mode: number) {
        this.mode = mode;
    }

    modeChanged(mode: number, cpuWrite: boolean) {
        if (mode !== this.mode) {
            this.mode = mode;
            this.logWrite(cpuWrite, this.name + " " + (PICO9918CoreLog.MODE_NAMES[mode] ?? "unknown") + " mode selected");
        }
    }

    unlockChanged(unlocked: boolean) {
        this.log.info(this.name + (unlocked ? " unlocked" : " locked"));
    }

    gpuTriggered(pc: number) {
        this.log.info(this.name + " GPU triggered at " + Util.toHexWord(pc));
    }

    // A V9938 register, while the V9938 base answers the console
    v9938RegisterChanged(reg: number, value: number) {
        // R#32-R#46 are the command engine's, written for every command
        if (reg < 32 || reg > 46) {
            this.log.debug("Write " + Util.toHexByte(value) + " to V9938 register " + reg + " (" + Util.toHexByte(reg) + ").");
        }
    }

    // The GPU's writes are logged as debug, a GPU program often writing registers every frame
    private logWrite(cpuWrite: boolean, message: string) {
        if (cpuWrite) {
            this.log.info(message);
        } else {
            this.log.debug(message);
        }
    }

    // cpuWrite is false for the GPU's writes, and for the library's own, which include R56 following the GPU.
    // configIndex is R58, the config byte R59 writes.
    registerChanged(reg: number, oldValue: number, value: number, cpuWrite: boolean, configIndex: number) {
        switch (reg) {
            // Mode, tables and colors
            case 0:
            case 1:
            case 2:
            case 3:
            case 4:
            case 5:
            case 6:
            case 7:
            case 10:
            case 11:
            case 24:
            case 25:
            case 26:
            case 31:
            case 48:
            case 54:
            case 55:
            case 57:
            // The config index, which R59 reads and writes through, and the flash, which logs its own
            case 58:
            case 63:
                break;
            case 15:
                this.log.debug(this.name + " status register " + (value & 0x0f) + " selected.");
                break;
            case 19:
                this.logWrite(cpuWrite, this.name + " interrupt scanline set to " + Util.toHexByte(value));
                break;
            case 27:
                this.log.debug("Horizontal scroll offset 1: " + Util.toHexByte(value));
                break;
            case 28:
                this.log.debug("Vertical scroll offset 1: " + Util.toHexByte(value));
                break;
            case 29:
                this.logWrite(cpuWrite, "Sprite plane offset: " + Util.toHexWord(0x100 << (3 - ((value & 0xC0) >> 6))));
                this.logWrite(cpuWrite, "Tile plane offset: " + Util.toHexWord(0x100 << (3 - ((value & 0x0C) >> 2))));
                break;
            case 30:
                this.logWrite(cpuWrite, "Max scanline sprites set to " + (value === 31 ? 32 : value));
                break;
            case 32:
                this.log.debug("Bitmap layer base set to " + Util.toHexWord(value << 6));
                break;
            case 33:
                this.log.debug("Bitmap X set to " + Util.toHexWord(value));
                break;
            case 34:
                this.log.debug("Bitmap Y set to " + Util.toHexWord(value));
                break;
            case 35:
                this.log.debug("Bitmap width set to " + Util.toHexWord(value === 0 ? 256 : value));
                break;
            case 36:
                this.log.debug("Bitmap height set to " + Util.toHexWord(value));
                break;
            case 47:
                if ((value ^ oldValue) & 0x80) {
                    this.logWrite(cpuWrite, this.name + " Data port mode " + ((value & 0x80) ? "on." : "off."));
                }
                break;
            case 49:
                if ((value ^ oldValue) & 0x40) {
                    this.logWrite(cpuWrite, "30 rows mode " + ((value & 0x40) ? "enabled" : "disabled") + ".");
                }
                if ((value ^ oldValue) & 0x30) {
                    this.logWrite(cpuWrite, this.name + " Enhanced Color Mode " + ((value & 0x30) >> 4) + " selected for tiles.");
                }
                if ((value ^ oldValue) & 0x03) {
                    this.logWrite(cpuWrite, this.name + " Enhanced Color Mode " + (value & 0x03) + " selected for sprites.");
                }
                break;
            case 50:
                if ((value & ~oldValue) & 0x40) {
                    this.log.debug(this.name + " Hsync trigger set");
                }
                if ((value & ~oldValue) & 0x20) {
                    this.logWrite(cpuWrite, this.name + " Vsync trigger set");
                }
                break;
            case 51:
                this.log.debug("Max processed sprites set to " + Math.min(value & 0x3F, 32));
                break;
            case 56:
                if (cpuWrite && (oldValue & 1) && !(value & 1)) {
                    this.logWrite(cpuWrite, this.name + " GPU stopped.");
                }
                break;
            case 59:
                this.logWrite(cpuWrite, this.name + " config byte " + configIndex + " set to " + Util.toHexByte(value));
                break;
            default:
                this.logWrite(cpuWrite, "Write " + Util.toHexByte(value) + " to " + this.name + " register " + reg + " (" + Util.toHexByte(reg) + ").");
                break;
        }
    }
}
