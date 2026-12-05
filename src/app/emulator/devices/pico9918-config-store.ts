import {Log} from '../../classes/log';

// The PICO9918's 256-byte config block, which the device keeps in flash, kept in local storage
export class PICO9918ConfigStore {

    static STORAGE_KEY = "pico9918config";
    static PRO_STORAGE_KEY = "pico9918proconfig";
    static CONFIG_BYTES = 256;

    private key: string;
    private log = Log.getLog();

    constructor(pro: boolean) {
        this.key = pro ? PICO9918ConfigStore.PRO_STORAGE_KEY : PICO9918ConfigStore.STORAGE_KEY;
    }

    load(): Uint8Array | null {
        try {
            const stored = localStorage.getItem(this.key);
            if (!stored) {
                return null;
            }
            const decoded = atob(stored);
            if (decoded.length < PICO9918ConfigStore.CONFIG_BYTES) {
                return null;
            }
            const config = new Uint8Array(PICO9918ConfigStore.CONFIG_BYTES);
            for (let i = 0; i < config.length; i++) {
                config[i] = decoded.charCodeAt(i);
            }
            return config;
        } catch (e) {
            this.log.error("PICO9918 config read error: " + e);
            return null;
        }
    }

    save(config: Uint8Array) {
        try {
            localStorage.setItem(this.key, btoa(String.fromCharCode(...config)));
        } catch (e) {
            this.log.error("PICO9918 config write error: " + e);
        }
    }
}
