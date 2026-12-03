#!/usr/bin/env node
// Run with npm run test:speech.
const assert = require('node:assert/strict');
const {test} = require('node:test');
require('@angular/compiler');
process.env.TS_NODE_COMPILER_OPTIONS = JSON.stringify({module: 'commonjs', moduleResolution: 'node', target: 'es2020'});
require('ts-node/register/transpile-only');
const {Log} = require('../src/app/classes/log.ts');
Log.getLog = () => ({info() {}, warn() {}, debug() {}, error() {}});
const {TMS5200} = require('../src/app/emulator/devices/tms5200.ts');

const cpu = {getPc: () => 0};
const SCANLINE = 194;
const FRAME = 258 * SCANLINE;

function make() {
    const s = new TMS5200(true, cpu);
    s.reset();
    return s;
}

test('ring buffer is filled in emulated time and drained by update()', () => {
    const s = make();
    s.advance(FRAME);
    const expected = Math.floor(FRAME * 8000 / 3000000);
    assert.equal(s.getBuffered(), expected);
    const out = new Int16Array(171);
    s.update(out, out.length);
    assert.equal(s.getBuffered(), 0);
    assert.ok(out.slice(expected).every(v => v === 0));
});

test('buffer is capped when no audio callback drains it', () => {
    const s = make();
    for (let i = 0; i < 120; i++) s.advance(FRAME);
    assert.equal(s.getBuffered(), 800);
});

test('speak external stops at the stop frame, in emulated time', () => {
    const s = make();
    s.write(0x60);
    for (let i = 0; i < 8; i++) s.write(0x00); // 16 silent frames
    s.write(0xff);                               // stop frame
    assert.equal(s.read() & 0x80, 0x80, 'talking');
    let scanlines = 0;
    while ((s.read() & 0x80) && scanlines < 258 * 120) {
        s.advance(SCANLINE);
        scanlines++;
    }
    const ms = scanlines * SCANLINE / 3000;
    assert.ok(ms > 300 && ms < 600, 'stopped after ' + ms + ' ms');
});

test('command written while talking is held until the stop frame, before the CPU resumes', () => {
    // Plant silent frames and a stop frame at >7F00 in the speech ROM
    const addr = 0x7f00;
    const saved = TMS5200.ROM.slice(addr, addr + 5);
    for (let i = 0; i < 4; i++) TMS5200.ROM[addr + i] = 0x00;
    TMS5200.ROM[addr + 4] = 0xff;
    const s = make();
    const events = [];
    s.isReady().subscribe(ready => events.push(['ready', ready, s.m_pending_write]));
    for (const nibble of [0x0, 0x0, 0xf, 0x7, 0x0]) s.write(0x40 | nibble);
    s.write(0x50); // speak
    assert.equal(s.read() & 0x80, 0x80);
    s.write(0x40); // load address while talking -> pending
    assert.equal(s.m_pending_write, 0x40);
    assert.deepEqual(events.at(-1).slice(0, 2), ['ready', false]);
    let scanlines = 0;
    while (s.m_pending_write !== -1 && scanlines < 258 * 120) {
        s.advance(SCANLINE);
        scanlines++;
    }
    assert.equal(s.m_pending_write, -1, 'pending command executed');
    assert.deepEqual(events.at(-1).slice(0, 2), ['ready', true]);
    assert.equal(s.read() & 0x80, 0, 'talk status cleared');
    assert.ok(scanlines * SCANLINE / 3000 < 400);
    saved.forEach((b, i) => TMS5200.ROM[addr + i] = b);
});

test('FIFO underrun without stop frame sets BE and halts speech', () => {
    const s = make();
    s.write(0x60);
    for (let i = 0; i < 9; i++) s.write(0x5a); // non-silent frames, no stop frame
    assert.equal(s.read() & 0x80, 0x80);
    let scanlines = 0;
    while ((s.read() & 0x80) && scanlines < 258 * 120) {
        s.advance(SCANLINE);
        scanlines++;
    }
    assert.equal(s.read() & 0xa0, 0x20, 'TS clear, BE set');
    assert.ok(scanlines < 258 * 30, 'halted after ' + (scanlines * SCANLINE / 3000) + ' ms');
    for (let i = 0; i < 258 * 2; i++) s.advance(SCANLINE); // halts at the next frame boundary (<= 25 ms)
    assert.equal(s.m_speaking_now, false);
});

test('a full FIFO only holds the CPU when another byte is written', () => {
    const s = make();
    const events = [];
    s.isReady().subscribe(ready => events.push(ready));
    s.write(0x60);
    for (let i = 0; i < 16; i++) s.write(0x00); // fill the FIFO with silent frames
    assert.equal(s.m_fifo_count, 16);
    assert.ok(!events.includes(false), 'still ready with a full FIFO');
    s.write(0xff); // no room: held, /READY inactive
    assert.equal(s.m_pending_write, 0xff);
    assert.equal(events.at(-1), false);
    assert.equal(s.m_fifo_count, 16);
    let scanlines = 0;
    while (s.m_pending_write !== -1 && scanlines < 258 * 120) {
        s.advance(SCANLINE);
        scanlines++;
    }
    assert.equal(events.at(-1), true, 'ready again');
    // Released as soon as the first byte (two 4-bit silent frames) has been shifted out
    assert.ok(scanlines * SCANLINE / 3000 < 60, 'released after ' + (scanlines * SCANLINE / 3000) + ' ms');
    assert.equal(s.m_fifo_count, 16);
    assert.equal(s.m_fifo[(s.m_fifo_tail + 15) % 16], 0xff, 'held byte added to the FIFO');
});
