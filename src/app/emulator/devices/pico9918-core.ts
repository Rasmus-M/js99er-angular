import {VDP} from '../interfaces/vdp';
import {CPU} from '../interfaces/cpu';
import {Console} from '../interfaces/console';
import {CRU} from './cru';
import {WasmService} from '../../services/wasm.service';
import {MemoryView} from '../../classes/memory-view';
import {PICO9918Base, VDPType} from '../../classes/settings';
import {Log} from '../../classes/log';
import {Util} from '../../classes/util';
import {PICO9918ConfigStore} from './pico9918-config-store';
import {PICO9918Flash} from './pico9918-flash';
import {PICO9918CoreGPU} from './pico9918-core-gpu';
import {PICO9918CoreLog} from './pico9918-core-log';
import {
    VDPDebugView, SpritePatternColorMap,
    MODE_GRAPHICS, MODE_TEXT, MODE_TEXT_80, MODE_BITMAP, MODE_MULTICOLOR,
    drawPaletteImage, drawTilePatternImage, drawSpritePatternImage
} from './vdp-debug-views';

// TMS9918, TMS9918A, F18A and PICO9918 emulated by pico9918-core (https://github.com/visrealm/pico9918-core), built to pico9918.wasm
export class PICO9918Core implements VDP {

    static WIDTH = 640;
    static HEIGHT = 480;

    // Bump when the wasm state layout changes
    static STATE_VERSION = 1;

    // pico9918_chip_t
    static CHIPS: {[vdp: string]: number} = {
        TMS9918: 0,
        TMS9918A: 1,
        F18A: 2,
        PICO9918: 3,
        PICO9918PRO: 4
    };

    static GPU_INSTRUCTIONS_PER_SECOND: {[vdp: string]: number} = {
        F18A: 8500000,
        PICO9918: 7000000,
        PICO9918PRO: 10000000
    };

    static NAMES: {[vdp: string]: string} = {
        TMS9918: "TMS9918",
        TMS9918A: "TMS9918A",
        F18A: "F18A",
        PICO9918: "PICO9918",
        PICO9918PRO: "PICO9918 PRO"
    };

    // pico9918_flash_result_t
    static FLASH_RESULT_UNSUPPORTED = 5;

    // PICO9918_REG_CONFIG_INDEX
    static REG_CONFIG_INDEX = 58;

    // PICO9918_CONF_VDP_BASE, which is 0 for the TMS9918A and 1 for the V9938
    static CONFIG_VDP_BASE = 15;

    // pico9918_display_mode() to the debug views' screen modes
    static SCREEN_MODES = [MODE_GRAPHICS, MODE_BITMAP, MODE_TEXT, MODE_MULTICOLOR, MODE_TEXT_80];

    private canvas: HTMLCanvasElement;
    private canvasContext: CanvasRenderingContext2D;
    private console: Console;
    private wasmService: WasmService;
    private type: VDPType;
    private base: PICO9918Base;
    private onBaseConfigured: (base: PICO9918Base) => void;

    private p9: any;
    private cru: CRU;
    private ram: Uint8Array;
    private imageData: ImageData;
    private gpu: CPU | undefined;
    private configStore: PICO9918ConfigStore | null;
    private flash: PICO9918Flash | null;
    private spritePatternColorMap: SpritePatternColorMap;

    private vdpLog: PICO9918CoreLog;
    private log = Log.getLog();

    constructor(canvas: HTMLCanvasElement, console: Console, wasmService: WasmService, type: VDPType, base: PICO9918Base, onBaseConfigured: (base: PICO9918Base) => void) {
        this.canvas = canvas;
        this.canvasContext = canvas.getContext('2d') as CanvasRenderingContext2D;
        this.console = console;
        this.wasmService = wasmService;
        this.type = type;
        this.base = base;
        this.onBaseConfigured = onBaseConfigured;
        this.configStore = null;
        this.flash = null;
        this.log.info(PICO9918Core.NAMES[type] + " emulation enabled (pico9918-core)");
    }

    getType(): VDPType {
        return this.type;
    }

    reset() {
        this.p9 = this.wasmService.getPICO9918Exports();
        this.cru = this.console.getCRU();
        this.spritePatternColorMap = {};
        this.wasmService.setPICO9918Handlers({
            flashRequest: (reg63: number) => this.onFlashRequest(reg63),
            configSave: () => this.onConfigSave(),
            configReload: () => this.loadConfig(),
            registerChanged: (reg: number, oldValue: number, value: number, cpuWrite: boolean) => this.onRegisterChanged(reg, oldValue, value, cpuWrite),
            unlockChanged: (unlocked: boolean) => this.onUnlockChanged(unlocked),
            gpuTriggered: (pc: number) => this.vdpLog.gpuTriggered(pc)
        });

        this.p9.p9_set_chip(PICO9918Core.CHIPS[this.type], 0);
        this.setInterrupt(this.p9.p9_init());
        this.vdpLog = new PICO9918CoreLog(PICO9918Core.NAMES[this.type]);
        this.vdpLog.reset(this.p9.pico9918_display_mode());
        this.log.info(PICO9918Core.NAMES[this.type] + " reset");
        const gpuInstructionsPerSecond = PICO9918Core.GPU_INSTRUCTIONS_PER_SECOND[this.type];
        this.gpu = gpuInstructionsPerSecond ? new PICO9918CoreGPU(this.p9, (level) => this.setInterrupt(level), gpuInstructionsPerSecond) : undefined;

        const buffer = this.wasmService.getPICO9918MemoryBuffer();
        this.viewRAM();
        this.imageData = new ImageData(new Uint8ClampedArray(buffer, this.p9.p9_frame_ptr(), this.p9.p9_frame_bytes()), PICO9918Core.WIDTH, PICO9918Core.HEIGHT);
        this.canvas.width = PICO9918Core.WIDTH;
        this.canvas.height = PICO9918Core.HEIGHT;

        if (this.isPICO9918()) {
            const pro = this.type === 'PICO9918PRO';
            this.configStore = new PICO9918ConfigStore(pro);
            this.p9.p9_set_board_revision(pro ? 0x20 : 0x10);
            this.p9.p9_set_base(this.isV9938() ? 1 : 0);
            this.loadConfig();
            if (this.flash) {
                this.flash.reset();
            } else {
                this.flash = new PICO9918Flash();
            }
        }
    }

    // Only a PICO9918 has the config, the flash, and the base VDP setting
    private isPICO9918(): boolean {
        return this.type === 'PICO9918' || this.type === 'PICO9918PRO';
    }

    private isV9938(): boolean {
        return this.isPICO9918() && this.base === 'V9938';
    }

    private isUnlocked(): boolean {
        return this.p9.pico9918_unlocked() !== 0;
    }

    private setInterrupt(level: number) {
        this.cru.setVDPInterrupt(level !== 0);
    }

    initFrame() {
        this.setInterrupt(this.p9.p9_frame_begin());
    }

    // The output has twice the scanlines of the console's frame
    drawScanline(y: number) {
        this.p9.p9_render_line(y * 2);
        this.setInterrupt(this.p9.p9_render_line(y * 2 + 1));
    }

    drawInvisibleScanline(y: number) {
        this.setInterrupt(this.p9.p9_end_of_frame());
    }

    updateCanvas() {
        this.canvasContext.putImageData(this.imageData, 0, 0);
    }

    writeAddress(i: number) {
        this.setInterrupt(this.p9.p9_write_addr(i));
    }

    writeData(i: number) {
        this.setInterrupt(this.p9.p9_write_data(i));
    }

    writePalette(i: number) {
        this.setInterrupt(this.p9.p9_write_port(2, i));
    }

    writeRegisterIndirect(i: number) {
        this.setInterrupt(this.p9.p9_write_port(3, i));
    }

    readStatus(): number {
        const value = this.p9.p9_read_status();
        this.setInterrupt(value >> 8);
        return value & 0xff;
    }

    readData(): number {
        const value = this.p9.p9_read_data();
        this.setInterrupt(value >> 8);
        return value & 0xff;
    }

    private onFlashRequest(reg63: number) {
        // Bit 6 selects the config block rather than a save block, which the library handles
        if (!this.flash || (reg63 & 0x40) !== 0) {
            this.p9.p9_flash_complete(PICO9918Core.FLASH_RESULT_UNSUPPORTED);
            return;
        }
        this.p9.p9_flash_complete(this.flash.execute(this.ram, (reg63 & 0x3f) << 8, (reg63 & 0x80) !== 0));
    }

    private onRegisterChanged(reg: number, oldValue: number, value: number, cpuWrite: boolean) {
        if (this.isV9938() && !this.isUnlocked()) {
            this.vdpLog.v9938RegisterChanged(reg, value);
        } else {
            this.vdpLog.registerChanged(reg, oldValue, value, cpuWrite, this.p9.pico9918_debug_reg(PICO9918Core.REG_CONFIG_INDEX));
        }
        this.vdpLog.modeChanged(this.p9.pico9918_display_mode(), cpuWrite);
    }

    private onUnlockChanged(unlocked: boolean) {
        this.vdpLog.unlockChanged(unlocked);
        this.vdpLog.modeChanged(this.p9.pico9918_display_mode(), true);
    }

    private viewRAM() {
        this.ram = new Uint8Array(this.wasmService.getPICO9918MemoryBuffer(), this.p9.p9_vram_ptr(), this.isV9938() ? 0x30000 : 0x10000);
    }

    // The configurator's choice of base VDP becomes the setting, so it isn't overridden at the next reset
    private onConfigSave() {
        if (this.configStore) {
            this.p9.p9_config_prepare_save();
            const config = this.getConfig();
            this.configStore.save(config);
            const base: PICO9918Base = config[PICO9918Core.CONFIG_VDP_BASE] === 1 ? 'V9938' : 'TMS9918A';
            if (base !== this.base) {
                this.base = base;
                this.p9.p9_set_base(this.isV9938() ? 1 : 0);
                this.viewRAM();
                this.onBaseConfigured(base);
            }
        }
    }

    private loadConfig() {
        if (this.configStore) {
            const config = this.configStore.load();
            if (config) {
                this.getConfig().set(config);
            } else {
                this.p9.p9_config_defaults();
            }
            this.p9.p9_config_validate();
            this.setInterrupt(this.p9.p9_config_apply());
        }
    }

    private getConfig(): Uint8Array {
        return new Uint8Array(this.wasmService.getPICO9918MemoryBuffer(), this.p9.p9_config_ptr(), PICO9918ConfigStore.CONFIG_BYTES);
    }

    getRAMAddress(): number {
        return this.p9.p9_vram_address();
    }

    getRAM(): Uint8Array {
        return this.ram;
    }

    getRegister(r: number): number {
        return this.p9.pico9918_debug_reg(r);
    }

    // With the V9938 base the console addresses 128K through R14, unless the F18A is unlocked.
    // A copy of the library's pico9918_v9938_cpu_addr.
    private getRAMIndex(addr: number): number {
        if (!this.isV9938() || this.isUnlocked()) {
            return addr;
        }
        let index = (addr & 0x3fff) | ((this.getRegister(14) & 7) << 14);
        if ((this.getRegister(0) & 0x0a) === 0x0a) {
            // Interleaved in the G6 and G7 modes
            index = ((index << 16) | (index >> 1)) & 0x1ffff;
        }
        if ((this.getRegister(45) & 0x40) !== 0) {
            // Expansion RAM
            index = 0x20000 | (index & 0xffff);
        }
        return index;
    }

    getByte(addr: number): number {
        return this.isV9938() ? this.ram[this.getRAMIndex(addr)] : this.p9.pico9918_gpu_mem_value(addr);
    }

    setByte(addr: number, i: number) {
        this.ram[this.getRAMIndex(addr)] = i;
    }

    getWord(addr: number): number {
        return addr < 0x4800 ? this.getByte(addr) << 8 | this.getByte(addr + 1) : 0;
    }

    hexView(start: number, length: number, width: number, anchorAddr: number): MemoryView {
        return MemoryView.hexView(start, length, width, anchorAddr, (addr: number) => this.isV9938() ? this.ram[addr] : this.getByte(addr));
    }

    getMemorySize(): number {
        return this.ram.length;
    }

    getGPU(): CPU | undefined {
        return this.gpu;
    }

    private get screenMode(): number {
        return PICO9918Core.SCREEN_MODES[this.p9.pico9918_display_mode()] ?? MODE_GRAPHICS;
    }

    private get nameTable(): number {
        const mask = this.screenMode !== MODE_TEXT_80 || this.isUnlocked() ? 0x0f : 0x0c;
        return (this.getRegister(2) & mask) << 10;
    }

    private get colorTable(): number {
        return this.screenMode === MODE_BITMAP ? (this.getRegister(3) & 0x80) << 6 : this.getRegister(3) << 6;
    }

    private get charPatternTable(): number {
        return this.screenMode === MODE_BITMAP ? (this.getRegister(4) & 0x04) << 11 : (this.getRegister(4) & 0x07) << 11;
    }

    private get spriteAttributeTable(): number {
        return (this.getRegister(5) & 0x7f) << 7;
    }

    private get spritePatternTable(): number {
        return (this.getRegister(6) & 0x07) << 11;
    }

    private get row30Enabled(): boolean {
        return (this.getRegister(49) & 0x40) !== 0;
    }

    getCharAt(x: number, y: number): number {
        const screenMode = this.screenMode;
        const drawHeight = this.row30Enabled ? 240 : 192;
        let drawWidth = 256;
        if (screenMode === MODE_TEXT_80) {
            x *= 2;
            drawWidth = 512;
        }
        x -= ((screenMode === MODE_TEXT_80 ? 640 : 320) - drawWidth) >> 1;
        y -= (240 - drawHeight) >> 1;
        if (x >= 0 && x < drawWidth && y >= 0 && y < drawHeight) {
            switch (screenMode) {
                case MODE_GRAPHICS:
                case MODE_BITMAP:
                    return this.getByte(this.nameTable + (x >> 3) + (y >> 3) * 32);
                case MODE_TEXT:
                    return this.getByte(this.nameTable + Math.floor((x - 8) / 6) + (y >> 3) * 40);
                case MODE_TEXT_80:
                    return this.getByte(this.nameTable + Math.floor((x - 16) / 6) + (y >> 3) * 80);
            }
        }
        return -1;
    }

    getRegsString(detailed: boolean): string {
        let s = "";
        const registers = detailed ? 58 : 8;
        for (let i = 0; i < registers; i++) {
            s += "VR" + i + ":" + Util.toHexByte(this.getRegister(i)) + (i === registers - 1 || i % 8 === 7 ? "\n" : " ");
        }
        s +=
            "NMT:" + Util.toHexWord(this.nameTable) +
            " PDT:" + Util.toHexWord(this.charPatternTable) +
            " CLT:" + Util.toHexWord(this.colorTable) +
            " SDT:" + Util.toHexWord(this.spritePatternTable) +
            " SAT:" + Util.toHexWord(this.spriteAttributeTable) + "\n" +
            "ST:" + Util.toHexByte(this.p9.pico9918_peek_status());
        return s;
    }

    private getPalette(): number[][] {
        const palette: number[][] = [];
        for (let i = 0; i < 64; i++) {
            const rgb = this.p9.pico9918_debug_palette(i);
            palette.push([((rgb >> 8) & 0x0f) * 17, ((rgb >> 4) & 0x0f) * 17, (rgb & 0x0f) * 17]);
        }
        return palette;
    }

    private getDebugView(): VDPDebugView {
        const bitmapMode = this.screenMode === MODE_BITMAP;
        const colorTableMask = bitmapMode ? ((this.getRegister(3) & 0x7f) << 6) | 0x3f : 0x3fff;
        return {
            ram: this.ram,
            palette: this.getPalette(),
            screenMode: this.screenMode,
            fgColor: (this.getRegister(7) & 0xf0) >> 4,
            bgColor: this.getRegister(7) & 0x0f,
            colorTable: this.colorTable,
            charPatternTable: this.charPatternTable,
            colorTableMask: colorTableMask,
            patternTableMask: bitmapMode ? ((this.getRegister(4) & 0x03) << 11) | (colorTableMask & 0x7ff) : 0x3fff,
            tileColorMode: (this.getRegister(49) & 0x30) >> 4,
            tilePaletteSelect1: (this.getRegister(24) & 0x03) << 4,
            tilePlaneOffset: 0x100 << (3 - ((this.getRegister(29) & 0x0c) >> 2)),
            spritePatternTable: this.spritePatternTable,
            spriteAttributeTable: this.spriteAttributeTable,
            spriteColorMode: this.getRegister(49) & 0x03,
            spritePaletteSelect: this.getRegister(24) & 0x30,
            spritePlaneOffset: 0x100 << (3 - ((this.getRegister(29) & 0xc0) >> 6)),
            maxSprites: Math.min(this.getRegister(51) & 0x3f, 32),
            realSpriteYCoord: (this.getRegister(49) & 0x08) !== 0,
            row30Enabled: this.row30Enabled,
            drawHeight: this.row30Enabled ? 240 : 192,
            spritePatternColorMap: this.spritePatternColorMap
        };
    }

    drawPaletteImage(canvas: HTMLCanvasElement): void {
        drawPaletteImage(canvas, this.getDebugView());
    }

    drawTilePatternImage(canvas: HTMLCanvasElement, section: number, gap: boolean): void {
        drawTilePatternImage(canvas, this.getDebugView(), section, gap);
    }

    drawSpritePatternImage(canvas: HTMLCanvasElement, gap: boolean): void {
        drawSpritePatternImage(canvas, this.getDebugView(), gap);
    }

    getState(): any {
        return {
            version: PICO9918Core.STATE_VERSION,
            type: this.type,
            base: this.isV9938() ? 'V9938' : 'TMS9918A',
            wasm: Uint8Array.from(this.getWasmState()),
            gpu: this.gpu ? this.gpu.getState() : null
        };
    }

    restoreState(state: any) {
        const wasm = this.getWasmState();
        const base = this.isV9938() ? 'V9938' : 'TMS9918A';
        if (state.version !== PICO9918Core.STATE_VERSION || state.type !== this.type || state.base !== base || state.wasm.length !== wasm.length) {
            this.log.warn("Ignoring a pico9918-core state saved by a different VDP or build");
            return;
        }
        wasm.set(state.wasm);
        this.setInterrupt(this.p9.p9_state_restored());
        this.vdpLog.reset(this.p9.pico9918_display_mode());
        if (this.gpu && state.gpu) {
            this.gpu.restoreState(state.gpu);
        }
    }

    private getWasmState(): Uint8Array {
        return new Uint8Array(this.wasmService.getPICO9918MemoryBuffer(), this.p9.p9_state_ptr(), this.p9.p9_state_size());
    }
}
