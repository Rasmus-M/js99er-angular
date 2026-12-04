// Run with npm run test:wd177x. Sector data is generated in memory; no TI ROM needed.
const assert = require('node:assert/strict');
const {test} = require('node:test');
require('@angular/compiler');
process.env.TS_NODE_COMPILER_OPTIONS = JSON.stringify({module: 'commonjs', moduleResolution: 'node', target: 'es2020'});
require('ts-node/register/transpile-only');
const {Log} = require('../src/app/classes/log.ts');
Log.getLog = () => ({debug(){}, info(){}});
const {WD177x} = require('../src/app/emulator/devices/wd177x.ts');

function controller() {
    const sectors = Array.from({length: 16}, () => new Uint8Array(256).fill(0x5a));
    const writes = [];
    const disk = {
        getSectorIndex: (_side, _track, sector) => sector - 1,
        readSector: index => sectors[index],
        writeSector(index, data) {
            writes.push(index);
            sectors[index] = Uint8Array.from(data);
        }
    };
    const wd = new WD177x([{getDiskImage: () => disk}]);
    wd.reset();
    wd.setDrive(1, true);
    wd.setTrack(0);
    wd.setSector(1);
    return {wd, sectors, writes};
}

for (const command of [0x00, 0x10, 0x20, 0x30, 0x40, 0x50, 0x60, 0x70, 0x80, 0x90, 0xc0, 0xd0, 0xe0, 0xf0]) {
    test(`data-register traffic outside WRITE SECTOR preserves disk: command 0x${command.toString(16)}`, () => {
        const {wd, sectors, writes} = controller();
        wd.setCommand(command);
        for (let i = 0; i < 512; i++) wd.setData(i & 255);
        assert.deepEqual(writes, []);
        assert.ok(sectors.every(sector => sector.every(byte => byte === 0x5a)));
    });
}

test('data-register writes still supply the seek target', () => {
    const {wd, writes} = controller();
    wd.setData(7);
    wd.setCommand(0x10);
    assert.equal(wd.getTrack(), 7);
    assert.deepEqual(writes, []);
});

for (const command of [0xa0, 0xa3]) {
    test(`WRITE SECTOR retains all 256 bytes: command 0x${command.toString(16)}`, () => {
        const {wd, sectors, writes} = controller();
        const payload = Uint8Array.from({length: 256}, (_, i) => i ^ 0xa5);
        wd.setCommand(command);
        for (const byte of payload) wd.setData(byte);
        assert.deepEqual(writes, [0]);
        assert.deepEqual(sectors[0], payload);
    });
}

test('multiple WRITE SECTOR advances to the next sector', () => {
    const {wd, sectors, writes} = controller();
    wd.setCommand(0xb0);
    for (let i = 0; i < 512; i++) wd.setData(i < 256 ? 0x12 : 0x34);
    assert.deepEqual(writes, [0, 1]);
    assert.ok(sectors[0].every(byte => byte === 0x12));
    assert.ok(sectors[1].every(byte => byte === 0x34));
});

test('register traffic after an interrupted partial write cannot commit it', () => {
    const {wd, sectors, writes} = controller();
    wd.setCommand(0xa0);
    for (let i = 0; i < 128; i++) wd.setData(0x12);
    wd.setCommand(0xd0);
    for (let i = 0; i < 512; i++) wd.setData(0x34);
    assert.deepEqual(writes, []);
    wd.setCommand(0xa0);
    for (let i = 0; i < 256; i++) wd.setData(0x56);
    assert.deepEqual(writes, [0]);
    assert.ok(sectors[0].every(byte => byte === 0x56));
});
