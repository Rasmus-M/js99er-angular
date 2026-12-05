import {Log} from '../../classes/log';
import {Database} from '../../classes/database';

// The PICO9918's save blocks, which the device keeps in flash. A block is 256 bytes of VRAM:
// a block ID hint, a GUID that identifies the block, then the data.
export class PICO9918Flash {

    static FILE_NAME = "pico9918flash";
    static MAX_BLOCKS = 256;
    static BLOCK_SIZE = 256;
    static GUID_SIZE = 16;
    static EMPTY_BLOCK = 0xffffffff;

    // pico9918_flash_result_t
    static RESULT_OK = 0;
    static RESULT_FULL = 6;

    private storage: Uint8Array;
    private updated: boolean;
    private database: Database;
    private log = Log.getLog();

    constructor() {
        this.storage = new Uint8Array(PICO9918Flash.MAX_BLOCKS * PICO9918Flash.BLOCK_SIZE);
        for (let i = 0; i < PICO9918Flash.MAX_BLOCKS; i++) {
            this.setBlockId(i, PICO9918Flash.EMPTY_BLOCK);
        }
        this.updated = false;
        this.database = new Database((success) => {
            if (success) {
                this.restore();
            }
        });
    }

    reset() {
        if (this.updated) {
            this.updated = false;
            this.save();
        }
    }

    // Reads the block whose header is at addr into ram, or writes it from ram, returning a pico9918_flash_result_t.
    // A block that isn't found is given the ID of a free one in its header, so it can be saved there.
    execute(ram: Uint8Array, addr: number, write: boolean): number {
        const blockId = this.findBlock(ram, addr);
        const found = blockId !== -1;
        const freeBlockId = found ? blockId : this.findFreeBlock();
        if (freeBlockId === -1) {
            return PICO9918Flash.RESULT_FULL;
        }
        new DataView(ram.buffer, ram.byteOffset + addr, 4).setUint32(0, freeBlockId, true);
        const offset = freeBlockId * PICO9918Flash.BLOCK_SIZE;
        if (write) {
            this.log.info("PICO9918 flash block " + freeBlockId + " written");
            this.storage.set(ram.subarray(addr, addr + PICO9918Flash.BLOCK_SIZE), offset);
            this.updated = true;
        } else if (found) {
            this.log.info("PICO9918 flash block " + freeBlockId + " read");
            ram.set(this.storage.subarray(offset + 4, offset + PICO9918Flash.BLOCK_SIZE), addr + 4);
        }
        return PICO9918Flash.RESULT_OK;
    }

    // The block with the GUID in the header at addr, trying the header's ID hint first
    private findBlock(ram: Uint8Array, addr: number): number {
        const hint = new DataView(ram.buffer, ram.byteOffset + addr, 4).getUint32(0, true);
        const guid = ram.subarray(addr + 4, addr + 4 + PICO9918Flash.GUID_SIZE);
        if (hint < PICO9918Flash.MAX_BLOCKS && this.isBlock(hint, guid)) {
            return hint;
        }
        for (let i = 0; i < PICO9918Flash.MAX_BLOCKS; i++) {
            if (this.isBlock(i, guid)) {
                return i;
            }
        }
        return -1;
    }

    private isBlock(blockId: number, guid: Uint8Array): boolean {
        if (this.getBlockId(blockId) !== blockId) {
            return false;
        }
        const offset = blockId * PICO9918Flash.BLOCK_SIZE + 4;
        for (let i = 0; i < PICO9918Flash.GUID_SIZE; i++) {
            if (this.storage[offset + i] !== guid[i]) {
                return false;
            }
        }
        return true;
    }

    private findFreeBlock(): number {
        for (let i = 0; i < PICO9918Flash.MAX_BLOCKS; i++) {
            if (this.getBlockId(i) === PICO9918Flash.EMPTY_BLOCK) {
                return i;
            }
        }
        return -1;
    }

    private getBlockId(block: number): number {
        return new DataView(this.storage.buffer, block * PICO9918Flash.BLOCK_SIZE, 4).getUint32(0, true);
    }

    private setBlockId(block: number, blockId: number) {
        new DataView(this.storage.buffer, block * PICO9918Flash.BLOCK_SIZE, 4).setUint32(0, blockId, true);
    }

    save() {
        if (this.database.isSupported()) {
            this.database.putBinaryFile(PICO9918Flash.FILE_NAME, this.storage, (success) => {
                if (success) {
                    this.log.info("PICO9918 flash saved");
                }
            });
        }
    }

    restore() {
        this.database.getBinaryFile(PICO9918Flash.FILE_NAME, (result) => {
            if (result !== false) {
                this.storage.set(result.subarray(0, this.storage.length));
                this.log.info("PICO9918 flash restored");
            }
        });
    }
}
