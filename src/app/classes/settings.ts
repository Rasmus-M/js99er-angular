export enum Setting {
    SOUND,
    PSG,
    SPEECH,
    RAM,
    VDP,
    PC_KEYBOARD,
    MAP_ARROW_KEYS,
    GOOGLE_DRIVE,
    GRAM,
    PIXELATED,
    PAUSE_ON_FOCUS_LOST,
    TIPI,
    TIPI_WEBSOCKET_URI,
    DEBUG_RESET,
    H264_CODEC,
    DISK,
    PCODE,
    RAM_DISK,
    SID_MASTER,
    PICO9918
}

export type PSGType = 'STANDARD' | 'FORTI';

export type RAMType = 'NONE' | '32K' | 'SAMS1M' | 'SAMS4M' | 'SAMS16M';

export type VDPType = 'TMS9918A' | 'F18A' | 'PICO9918' | 'V9938';

export type PICO9918Model = 'PICO9918' | 'PICO9918PRO';

export type PICO9918Base = 'TMS9918A' | 'V9938';

// The PICO9918 options, which apply only when the VDP is the PICO9918
export class PICO9918Options {

    model: PICO9918Model = 'PICO9918PRO';
    base: PICO9918Base = 'TMS9918A';

    constructor(options?: Partial<PICO9918Options>) {
        if (options) {
            this.copyFrom(options);
        }
    }

    equals(other: PICO9918Options): boolean {
        return this.model === other.model && this.base === other.base;
    }

    copyFrom(other: Partial<PICO9918Options>) {
        if (other.model !== undefined) {
            this.model = other.model;
        }
        if (other.base !== undefined) {
            this.base = other.base;
        }
    }
}

export type TIPIType = 'NONE' | 'MOUSE' | 'FULL';

export type DiskType = 'NONE' | 'TIFDC' | 'MYARC' | 'GENERIC';

export type RAMDiskType = 'NONE' | 'HORIZON' | 'HORIZON8M';

export class Settings {

    private enableSound: boolean;
    private psg: PSGType;
    private enableSpeech: boolean;
    private ram: RAMType;
    private vdp: VDPType;
    private pico9918: PICO9918Options;
    private enablePCKeyboard: boolean;
    private enableMapArrowKeys: boolean;
    private enableGoogleDrive: boolean;
    private enableGRAM: boolean;
    private enablePixelated: boolean;
    private enablePauseOnFocusLost: boolean;
    private tipi: TIPIType;
    private tipiWebsocketURI: string | null;
    private enableDebugReset: boolean;
    private enableH264Codec: boolean;
    private disk: DiskType;
    private enablePCode: boolean;
    private ramDisk: RAMDiskType;
    private enableSIDMaster: boolean;

    constructor() {
        this.enableSound = true;
        this.psg = 'STANDARD';
        this.enableSpeech = true;
        this.ram = '32K';
        this.vdp = 'TMS9918A';
        this.pico9918 = new PICO9918Options();
        this.enablePCKeyboard = false;
        this.enableMapArrowKeys = false;
        this.enableGoogleDrive = false;
        this.enableGRAM = false;
        this.enablePixelated = false;
        this.enablePauseOnFocusLost = false;
        this.tipi = 'NONE';
        this.tipiWebsocketURI = "ws://localhost:9901/tipi";
        this.enableDebugReset = false;
        this.enableH264Codec = false;
        this.disk = 'GENERIC';
        this.enablePCode = false;
        this.ramDisk = 'NONE';
        this.enableSIDMaster = false;
    }

    isSoundEnabled(): boolean {
        return this.enableSound;
    }

    setSoundEnabled(enabled: boolean) {
        this.enableSound = enabled;
    }

    getPSG(): PSGType {
        return this.psg;
    }

    setPSG(psg: PSGType) {
        this.psg = psg;
    }

    isSpeechEnabled(): boolean {
        return this.enableSpeech;
    }

    setSpeechEnabled(enabled: boolean) {
        this.enableSpeech = enabled;
    }

    getRAM(): RAMType {
        return this.ram;
    }

    setRAM(ram: RAMType) {
        this.ram = ram;
    }

    getVDP(): VDPType {
        return this.vdp;
    }

    setVDP(vdp: VDPType) {
        this.vdp = vdp;
    }

    getPICO9918Options(): PICO9918Options {
        return new PICO9918Options(this.pico9918);
    }

    setPICO9918Options(options: Partial<PICO9918Options>) {
        this.pico9918 = new PICO9918Options(options);
    }

    isPCKeyboardEnabled(): boolean {
        return this.enablePCKeyboard;
    }

    setPCKeyboardEnabled(enabled: boolean) {
        this.enablePCKeyboard = enabled;
    }

    isMapArrowKeysEnabled(): boolean {
        return this.enableMapArrowKeys;
    }

    setMapArrowKeysEnabled(enabled: boolean) {
        this.enableMapArrowKeys = enabled;
    }

    isGoogleDriveEnabled(): boolean {
        return false; // this.enableGoogleDrive;
    }

    setGoogleDriveEnabled(enabled: boolean) {
        this.enableGoogleDrive = enabled;
    }

    isGRAMEnabled(): boolean {
        return this.enableGRAM;
    }

    setGRAMEnabled(enabled: boolean) {
        this.enableGRAM = enabled;
    }

    isPixelatedEnabled(): boolean {
        return this.enablePixelated;
    }

    setPixelatedEnabled(enabled: boolean) {
        this.enablePixelated = enabled;
    }

    isPauseOnFocusLostEnabled(): boolean {
        return this.enablePauseOnFocusLost;
    }

    setPauseOnFocusLostEnabled(enabled: boolean) {
        this.enablePauseOnFocusLost = enabled;
    }

    getTIPI(): TIPIType {
        return this.tipi;
    }

    setTIPI(tipi: TIPIType) {
        this.tipi = tipi;
    }

    getTIPIWebsocketURI() {
        return this.tipiWebsocketURI;
    }

    setTIPIWebsocketURI(value: string | null) {
        this.tipiWebsocketURI = value;
    }

    isDebugResetEnabled() {
        return this.enableDebugReset;
    }

    setDebugResetEnabled(enabled: boolean) {
        this.enableDebugReset = enabled;
    }

    isH264CodexEnabled() {
        return this.enableH264Codec;
    }

    setH264CodecEnabled(enabled: boolean) {
        this.enableH264Codec = enabled;
    }

    getDisk() {
        return this.disk;
    }

    setDisk(disk: DiskType) {
        this.disk = disk;
    }

    isPCodeEnabled() {
        return this.enablePCode;
    }

    setPCodeEnabled(enabled: boolean) {
        this.enablePCode = enabled;
    }

    getRAMDisk() {
        return this.ramDisk;
    }

    setRAMDisk(ramDisk: RAMDiskType) {
        this.ramDisk = ramDisk;
    }

    isSIDMasterEnabled(): boolean {
        return this.enableSIDMaster;
    }

    setSIDMasterEnabled(enabled: boolean) {
        this.enableSIDMaster = enabled;
    }

    copyFrom(otherSettings: any) {
        if (otherSettings.enableSound !== undefined) {
            this.enableSound = otherSettings.enableSound;
        }
        if (otherSettings.psg !== undefined) {
            this.psg = otherSettings.psg;
        }
        if (otherSettings.enableSpeech !== undefined) {
            this.enableSpeech = otherSettings.enableSpeech;
        }
        if (otherSettings.ram !== undefined) {
            this.ram = otherSettings.ram;
        }
        if (otherSettings.vdp !== undefined) {
            this.vdp = otherSettings.vdp;
        }
        if (otherSettings.pico9918 !== undefined) {
            this.pico9918.copyFrom(otherSettings.pico9918);
        }
        if (otherSettings.enablePCKeyboard !== undefined) {
            this.enablePCKeyboard = otherSettings.enablePCKeyboard;
        }
        if (otherSettings.enableMapArrowKeys !== undefined) {
            this.enableMapArrowKeys = otherSettings.enableMapArrowKeys;
        }
        if (otherSettings.enableGoogleDrive !== undefined) {
            this.enableGoogleDrive = otherSettings.enableGoogleDrive;
        }
        if (otherSettings.enableGRAM !== undefined) {
            this.enableGRAM = otherSettings.enableGRAM;
        }
        if (otherSettings.enablePixelated !== undefined) {
            this.enablePixelated = otherSettings.enablePixelated;
        }
        if (otherSettings.enablePauseOnFocusLost !== undefined) {
            this.enablePauseOnFocusLost = otherSettings.enablePauseOnFocusLost;
        }
        if (otherSettings.tipi !== undefined) {
            this.tipi = otherSettings.tipi;
        }
        if (otherSettings.tipiWebsocketURI !== undefined) {
            this.tipiWebsocketURI = otherSettings.tipiWebsocketURI;
        }
        if (otherSettings.enableDebugReset !== undefined) {
            this.enableDebugReset = otherSettings.enableDebugReset;
        }
        if (otherSettings.enableH264Codec !== undefined) {
            this.enableH264Codec = otherSettings.enableH264Codec;
        }
        if (otherSettings.disk !== undefined) {
            this.disk = otherSettings.disk;
        }
        if (otherSettings.enablePCode !== undefined) {
            this.enablePCode = otherSettings.enablePCode;
        }
        if (otherSettings.ramDisk !== undefined) {
            this.ramDisk = otherSettings.ramDisk;
        }
        if (otherSettings.enableSIDMaster !== undefined) {
            this.enableSIDMaster = otherSettings.enableSIDMaster;
        }
    }
}
