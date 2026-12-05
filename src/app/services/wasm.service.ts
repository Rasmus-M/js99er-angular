import { Injectable } from '@angular/core';
import {ActivatedRouteSnapshot, Resolve, RouterStateSnapshot} from "@angular/router";
import {Observable} from "rxjs";

// Called from pico9918.wasm when the guest asks the PICO9918 for something only the host can do,
// and with what the guest does to it, for the log
export interface PICO9918Handlers {
    flashRequest(reg63: number): void;
    configSave(key: number): void;
    configReload(): void;
    registerChanged(reg: number, oldValue: number, value: number, cpuWrite: boolean): void;
    unlockChanged(unlocked: boolean): void;
    gpuTriggered(pc: number): void;
}

@Injectable({
    providedIn: 'root'
})
export class WasmService implements Resolve<any> {

    private exports: any;
    private buffer: ArrayBuffer;
    private pico9918Exports: any;
    private pico9918Buffer: ArrayBuffer;
    private pico9918Handlers: PICO9918Handlers | null = null;

    constructor() {}

    resolve(route: ActivatedRouteSnapshot, state: RouterStateSnapshot): Observable<any> | Promise<any> | any {
        return Promise.all([this.instantiateWasm(), this.instantiatePICO9918Wasm()]);
    }

    private instantiateWasm() {
        const memory = new WebAssembly.Memory({ initial: 21, maximum: 21 });
        return WebAssembly.instantiateStreaming(
            fetch('./assets/wasm/index.wasm'), {
                env: {
                    memory,
                    abort: (message: string, fileName: string, lineNumber: number, columnNumber: number) => {
                        console.error(message, fileName, lineNumber, columnNumber);
                    }
                }
            }
        ).then(
            (source: WebAssembly.WebAssemblyInstantiatedSource) => {
                this.exports = source.instance.exports;
                this.buffer = memory.buffer;
            }
        );
    }

    private instantiatePICO9918Wasm() {
        return WebAssembly.instantiateStreaming(
            fetch('./assets/wasm/pico9918.wasm'), {
                env: {
                    hostTimeUs: () => (performance.now() * 1000) >>> 0,
                    flashRequest: (reg63: number) => this.pico9918Handlers?.flashRequest(reg63),
                    configSave: (key: number) => this.pico9918Handlers?.configSave(key),
                    configReload: () => this.pico9918Handlers?.configReload(),
                    registerChanged: (reg: number, oldValue: number, value: number, cpuWrite: number) =>
                        this.pico9918Handlers?.registerChanged(reg, oldValue, value, cpuWrite !== 0),
                    unlockChanged: (unlocked: number) => this.pico9918Handlers?.unlockChanged(unlocked !== 0),
                    gpuTriggered: (pc: number) => this.pico9918Handlers?.gpuTriggered(pc)
                }
            }
        ).then(
            (source: WebAssembly.WebAssemblyInstantiatedSource) => {
                const exports: any = source.instance.exports;
                exports._initialize();
                this.pico9918Exports = exports;
                this.pico9918Buffer = exports.memory.buffer;
            }
        );
    }

    public getExports() {
        return this.exports;
    }

    public getMemoryBuffer(): ArrayBuffer {
        return this.buffer;
    }

    public getPICO9918Exports() {
        return this.pico9918Exports;
    }

    public getPICO9918MemoryBuffer(): ArrayBuffer {
        return this.pico9918Buffer;
    }

    public setPICO9918Handlers(handlers: PICO9918Handlers) {
        this.pico9918Handlers = handlers;
    }
}
