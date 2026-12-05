#!/usr/bin/env node
// Run with npm run test:pico9918.
const assert = require('node:assert/strict');
const {test} = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
require('@angular/compiler');
process.env.TS_NODE_COMPILER_OPTIONS = JSON.stringify({module: 'commonjs', moduleResolution: 'node', target: 'es2020'});
require('ts-node/register/transpile-only');
const {Log} = require('../src/app/classes/log.ts');
const logged = {info: [], debug: []};
Log.getLog = () => ({info: (m) => logged.info.push(m), debug: (m) => logged.debug.push(m), warn() {}, error() {}});
const {PICO9918CoreLog} = require('../src/app/emulator/devices/pico9918-core-log.ts');

const root = path.join(__dirname, '..');
const wasmFile = path.join(root, 'src/assets/wasm/pico9918.wasm');

// pico9918_chip_t
const TMS9918A = 1;
const F18A = 2;
const PICO9918 = 3;

// The 640x480 frame PICO9918Core draws
const WIDTH = 640;
const HEIGHT = 480;

const reports = [];
const wasmModule = new WebAssembly.Module(fs.readFileSync(wasmFile));
const p9 = new WebAssembly.Instance(wasmModule, {
    env: {
        hostTimeUs: () => 0,
        flashRequest() {},
        configSave() {},
        configReload() {},
        registerChanged: (reg, oldValue, value, cpuWrite) => reports.push({reg, oldValue, value, cpuWrite: cpuWrite !== 0}),
        unlockChanged: (unlocked) => reports.push({unlocked: unlocked !== 0}),
        gpuTriggered: (pc) => reports.push({gpu: pc})
    }
}).exports;
p9._initialize();

function init(chip) {
    p9.p9_set_chip(chip, 0);
    p9.p9_init();
    reports.length = 0;
}

function writeRegister(reg, value) {
    p9.p9_write_addr(value);
    p9.p9_write_addr(0x80 | reg);
}

function writeVRAM(addr, bytes) {
    p9.p9_write_addr(addr & 0xff);
    p9.p9_write_addr(0x40 | (addr >> 8));
    bytes.forEach(b => p9.p9_write_data(b));
}

function renderFrame() {
    p9.p9_frame_begin();
    for (let y = 0; y < HEIGHT; y++) {
        p9.p9_render_line(y);
    }
    p9.p9_end_of_frame();
    return new Uint32Array(p9.memory.buffer, p9.p9_frame_ptr(), p9.p9_frame_bytes() / 4);
}

function config() {
    return new Uint8Array(p9.memory.buffer, p9.p9_config_ptr(), 256);
}

test('pico9918.wasm imports only what WasmService provides, and exports what the TypeScript calls', () => {
    const provided = ['hostTimeUs', 'flashRequest', 'configSave', 'configReload', 'registerChanged', 'unlockChanged', 'gpuTriggered'];
    for (const entry of WebAssembly.Module.imports(wasmModule)) {
        assert.equal(entry.module, 'env');
        assert.ok(provided.includes(entry.name), 'unexpected import ' + entry.name);
    }
    const exported = WebAssembly.Module.exports(wasmModule).map(entry => entry.name);
    for (const file of ['pico9918-core.ts', 'pico9918-core-gpu.ts']) {
        const source = fs.readFileSync(path.join(root, 'src/app/emulator/devices', file), 'utf8');
        for (const [, name] of source.matchAll(/\bp9\.(\w+)\(/g)) {
            assert.ok(exported.includes(name), file + ' calls ' + name + ', which pico9918.wasm does not export');
        }
    }
});

test('renders the backdrop colour of R7 across the frame', () => {
    init(TMS9918A);
    writeRegister(1, 0x80); // 16K, display blanked
    writeRegister(7, 0x04);
    let frame = renderFrame();
    const blue = frame[10 * WIDTH + 10];
    assert.equal(frame[200 * WIDTH + 320], blue);
    writeRegister(7, 0x06);
    frame = renderFrame();
    assert.notEqual(frame[200 * WIDTH + 320], blue);
});

test('the base VDP setting and the MODE1 wiring win over the stored config, and F18A mode does not', () => {
    init(PICO9918);
    p9.p9_set_board_revision(0x10);
    p9.p9_config_defaults();
    config()[22] = 1; // PICO9918_CONF_F18A_MODE = PICO9918_F18A_BLOCK
    // Stamped as the configurator saves it, which keeps validation from resetting fields newer than the stamp
    p9.p9_config_prepare_save();
    p9.p9_set_base(1);
    p9.p9_config_validate();
    p9.p9_config_apply();
    assert.equal(config()[15], 1, 'PICO9918_CONF_VDP_BASE');
    assert.equal(config()[21], 1, 'PICO9918_CONF_MDE1_MODE');
    assert.equal(config()[22], 1, 'PICO9918_CONF_F18A_MODE');
    p9.p9_set_base(0);
    p9.p9_config_apply();
    assert.equal(config()[15], 0);
    assert.equal(config()[21], 1);
});

test('reports register changes, the unlock and the GPU starting', () => {
    init(F18A);
    writeRegister(1, 0xf0);
    assert.deepEqual(reports.splice(0), [{reg: 1, oldValue: 0, value: 0xf0, cpuWrite: true}]);
    writeRegister(1, 0xf0);
    assert.deepEqual(reports.splice(0), [], 'a register written with its own value is not a change');
    writeRegister(57, 0x1c);
    writeRegister(57, 0x1c);
    assert.deepEqual(reports.splice(0), [{reg: 57, oldValue: 0, value: 0x1c, cpuWrite: true}, {unlocked: true}]);
    // >3F00: LI R1,>0500  MOVB R1,@>6007  IDLE
    writeVRAM(0x3f00, [0x02, 0x01, 0x05, 0x00, 0xd8, 0x01, 0x60, 0x07, 0x03, 0x40]);
    writeRegister(54, 0x3f);
    writeRegister(55, 0x00);
    assert.ok(reports.some(report => report.gpu === 0x3f00), 'GPU triggered at >3F00');
    reports.length = 0;
    p9.p9_gpu_step_n(10);
    assert.ok(reports.some(report => report.reg === 7 && report.value === 0x05 && !report.cpuWrite), 'the GPU wrote R7');
    writeRegister(57, 0x00);
    assert.ok(reports.some(report => report.unlocked === false));
});

test('a restored state puts VRAM back', () => {
    init(F18A);
    writeVRAM(0x1000, [0x11]);
    const state = new Uint8Array(p9.memory.buffer, p9.p9_state_ptr(), p9.p9_state_size()).slice();
    writeVRAM(0x1000, [0x22]);
    assert.equal(p9.pico9918_gpu_mem_value(0x1000), 0x22);
    new Uint8Array(p9.memory.buffer, p9.p9_state_ptr(), p9.p9_state_size()).set(state);
    p9.p9_state_restored();
    assert.equal(p9.pico9918_gpu_mem_value(0x1000), 0x11);
});

test('logs config bytes rather than the config index, and the GPU\'s writes as debug', () => {
    const log = new PICO9918CoreLog('PICO9918');
    logged.info.length = 0;
    logged.debug.length = 0;
    log.registerChanged(58, 0, 17, true, 17);
    log.registerChanged(59, 0, 1, true, 17);
    log.registerChanged(63, 0, 0x80, true, 17);
    assert.deepEqual(logged.info, ['PICO9918 config byte 17 set to >01']);
    log.registerChanged(30, 0, 8, false, 0);
    assert.deepEqual(logged.debug, ['Max scanline sprites set to 8']);
    log.registerChanged(56, 1, 0, false, 0);
    assert.equal(logged.info.length, 1, 'the GPU idling is not the GPU being stopped');
    log.registerChanged(56, 1, 0, true, 0);
    assert.equal(logged.info.at(-1), 'PICO9918 GPU stopped.');
});
