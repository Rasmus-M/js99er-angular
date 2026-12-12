const assert = require('node:assert/strict');
const {test} = require('node:test');
require('@angular/compiler');
process.env.TS_NODE_COMPILER_OPTIONS = JSON.stringify({module:'commonjs',moduleResolution:'node',target:'es2020'});
require('ts-node/register/transpile-only');
const {Log} = require('../src/app/classes/log.ts');
Log.getLog = () => ({info(){},warn(){}});
const {Tape} = require('../src/app/emulator/devices/tape.ts');
const {TMS9919} = require('../src/app/emulator/devices/tms9919.ts');
function tapeAt(rate) {
    global.AudioContext = class {sampleRate = rate};
    const tape = new Tape();tape.reset();return tape;
}
const buffered=tape=>tape.getAudioGateBuffered();
const FRAME=50052;
// Playback starts when two callbacks, and at least 40 ms, are buffered: 1920 samples at 48 kHz
const fill=(tape,time)=>tape.advanceAudioGate(time+120000);
test('sample playback retains CPU time at 44.1, 48 and 96 kHz', () => {
    for (const rate of [44100,48000,96000]) {
        const tape=tapeAt(rate);
        tape.setAudioGate(.25,0);
        for(let n=1;n<=500;n++) tape.setAudioGate(n%2 ? .75 : .25,n*224);
        assert.equal(buffered(tape),Math.floor(112000*rate/3000000),`rate ${rate}`);
    }
});
test('time without changes is also rendered', () => {
    const tape=tapeAt(48000);
    tape.setAudioGate(.25,0);tape.setAudioGate(.75,30000);tape.advanceAudioGate(60000);
    assert.equal(buffered(tape),960);
});
test('a change within an output sample is averaged', () => {
    const tape=tapeAt(48000);
    // An output sample is 62.5 cycles
    tape.setAudioGate(0,0);tape.setAudioGate(1,25);tape.setAudioGate(0,50);
    fill(tape,50);
    const out=new Float32Array(2);tape.updateSoundBuffer(out);
    assert(Math.abs(out[0]-.4)<1e-6);assert.equal(out[1],0);
});
test('playback waits for the buffer to fill, also after running dry', () => {
    const tape=tapeAt(48000);
    const out=new Float32Array(960);
    tape.setAudioGate(.25,0);tape.advanceAudioGate(60000);
    tape.updateSoundBuffer(out);
    assert(out.every(x=>x===0));assert.equal(buffered(tape),960);
    tape.advanceAudioGate(120000);
    tape.updateSoundBuffer(out);assert(out.every(x=>x===.25));
    tape.updateSoundBuffer(out);assert(out.every(x=>x===.25));
    tape.setAudioGate(.75,120000);tape.advanceAudioGate(150000);
    tape.updateSoundBuffer(out);assert.equal(buffered(tape),0);
    assert(out.slice(500).every(x=>x===.75),'the last played value is held');
    tape.setAudioGate(.5,150000);tape.advanceAudioGate(180000);
    tape.updateSoundBuffer(out);assert(out.every(x=>x===.75));
    tape.advanceAudioGate(300000);
    // The first sample also has the end of the previous level
    tape.updateSoundBuffer(out);assert(out.slice(1).every(x=>x===.5));
});
test('the oldest samples are dropped when the CPU runs ahead', () => {
    const tape=tapeAt(48000);
    tape.setAudioGate(.25,0);tape.setAudioGate(.75,600000);tape.advanceAudioGate(900000);
    assert.equal(buffered(tape),4800);
    const out=new Float32Array(100);tape.updateSoundBuffer(out);
    assert(out.every(x=>x===.75));
});
test('the buffer neither runs dry nor overflows when frames are slow or irregular', () => {
    for (const rate of [44100,48000,96000]) {
        for (const frameMs of [16.4,1000/60,17,17.2]) {
            const tape=tapeAt(rate);
            let frames=0,callbacks=0,dry=0,max=0,started=false;
            while(callbacks*1024/rate<20) {
                const jitter=(frames*7%5-2)*.5;
                if(frames*frameMs+jitter<=callbacks*1024000/rate) {
                    frames++;tape.setAudioGate(frames%2/2,frames*FRAME);
                } else {
                    callbacks++;tape.updateSoundBuffer(new Float32Array(1024));
                    max=Math.max(max,buffered(tape));
                    if(!tape.audioGateFilling) started=true; else if(started&&(frameMs<=17||callbacks*1024/rate>2)) dry++; // Slower frames may run dry while the rate settles
                }
            }
            assert(started);
            assert.equal(dry,0,`${rate} Hz, ${frameMs} ms frames`);
            assert(max<rate*.1,`${rate} Hz, ${frameMs} ms frames: ${max} buffered`);
        }
    }
});
test('reset and state restoration discard old queued audio', () => {
    const tape=tapeAt(48000);
    tape.setAudioGate(.75,0);fill(tape,0);
    tape.reset();
    const out=new Float32Array(10);tape.updateSoundBuffer(out);
    assert(out.every(x=>x===0));
    const state=tape.getState();
    tape.setAudioGate(.75,0);fill(tape,0);
    tape.restoreState(state);tape.updateSoundBuffer(out);
    assert(out.every(x=>x===0));
});
test('moving the CPU clock backwards starts a fresh audio stream', () => {
    const tape=tapeAt(48000);
    tape.setAudioGate(.75,10000);fill(tape,10000);
    tape.setAudioGate(.5,0);
    assert.equal(buffered(tape),0);
    const out=new Float32Array(10);tape.updateSoundBuffer(out);
    assert(out.every(x=>x===0));
    fill(tape,0);tape.updateSoundBuffer(out);
    assert(out.every(x=>x===.5));
});
function psgAt(rate) {
    const tape=tapeAt(rate);
    const cpu={cycles:0,getCycles(){return this.cycles;}};
    const psg=new TMS9919(cpu,tape);psg.reset();
    const write=(...bytes)=>bytes.forEach(b=>{cpu.cycles+=224;psg.writeData(0x8400,b);});
    return {tape,cpu,psg,write};
}
const near=(actual,expected)=>assert(Math.abs(actual-expected)<1e-6,`${actual} is not ${expected}`);
const level=v=>v===15?0:.5*10**(-v/10);
test('samples on two channels are added, not replaced', () => {
    const {tape,write}=psgAt(48000);
    write(0x81,0x00,0xA1,0x00,0x9F,0xBF);
    write(0x93);near(tape.audioGateValue,level(3));
    write(0xB5);near(tape.audioGateValue,level(3)+level(5));
    write(0x9A);near(tape.audioGateValue,level(10)+level(5));
    write(0x90,0xB0);near(tape.audioGateValue,1);
    write(0xC1,0x00,0xD0);near(tape.audioGateValue,1);
});
test('two-channel samples reach the output buffer in order and on time', () => {
    const {tape,cpu,psg}=psgAt(48000);
    [0x81,0x00,0xA1,0x00,0x9F,0xBF].forEach(b=>psg.writeData(0x8400,b));
    // 625 cycles are 10 samples at 48 kHz
    for(const b of [0x92,0xB4,0x9F,0xBF]) {cpu.cycles+=625;psg.writeData(0x8400,b);}
    fill(tape,cpu.cycles);
    const out=new Float32Array(40);tape.updateSoundBuffer(out);
    [0,level(2),level(2)+level(4),level(4)].forEach((expected,n)=>{
        for(let i=0;i<10;i++) near(out[n*10+i],expected);
    });
});
test('a channel that goes back to a tone leaves the samples and keeps its volume', () => {
    const {tape,psg,write}=psgAt(48000);
    write(0x81,0x00,0xA1,0x00,0x92,0xB4);
    const buffer=new Int8Array(256);
    psg.update(buffer,256);
    assert(buffer.every(x=>x===0),'the PSG is silent while the channels play samples');
    write(0x8E,0x0F);near(tape.audioGateValue,level(4));
    psg.update(buffer,256);
    assert.equal(Math.max(...buffer),16);
});
test('mute silences the samples', () => {
    const {tape,psg,write}=psgAt(48000);
    write(0x81,0x00,0xA1,0x00,0x92,0xB4);
    psg.mute();assert.equal(tape.audioGateValue,0);
});
test('tones and noise do not touch the audio gate', () => {
    const {tape,write}=psgAt(48000);
    write(0x8E,0x0F,0xAE,0x0F,0xCE,0x0F);
    let calls=0;tape.setAudioGate=()=>{calls++;};
    write(0x90,0xB0,0xD0,0xE4,0xF0,0x8C,0x1A);
    assert.equal(calls,0);
});
