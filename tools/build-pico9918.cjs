#!/usr/bin/env node
// Rebuilds src/assets/wasm/pico9918.wasm from the pico9918-core submodule. Run with npm run build:pico9918.
//
// The output is committed, so this is only needed after changing pico9918/ or moving the submodule.
// It downloads a pinned wasi-sdk, CMake and Ninja into node_modules/.cache/pico9918 on first use,
// verifying each against its published SHA-256. Needs Python 3, which the core uses to convert its
// overlay images to C.
const {execFileSync} = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const core = path.join(root, '3rdparty', 'pico9918-core');
const glue = path.join(root, 'pico9918');
const cache = path.join(root, 'node_modules', '.cache', 'pico9918');
const build = path.join(cache, 'build');
const output = path.join(root, 'src', 'assets', 'wasm', 'pico9918.wasm');

const platform = process.platform + '-' + process.arch;

const tools = {
    wasiSdk: {
        name: 'wasi-sdk',
        version: '34.0',
        url: (asset) => 'https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-34/' + asset,
        assets: {
            'win32-x64': ['wasi-sdk-34.0-x86_64-windows.tar.gz', 'cccb5c323a9b34f0349a9b09e8804a0a7632c68c3310f4b5f437ed57d7e71d8f'],
            'win32-arm64': ['wasi-sdk-34.0-arm64-windows.tar.gz', '45e1c71f3e965621e7b98ebe1d37b0e4b1f77f3e8072113ffb4534e67b1a4b7c'],
            'linux-x64': ['wasi-sdk-34.0-x86_64-linux.tar.gz', 'b761e3a0721dbae9c09a0059e5fdb2bf917d1b4a8a7b430fb3b5aafb0984b2c4'],
            'linux-arm64': ['wasi-sdk-34.0-arm64-linux.tar.gz', 'f7e243dff54d60bcc576e94d6166b69f410f2500ae4a9ceef34315be10e77971'],
            'darwin-x64': ['wasi-sdk-34.0-x86_64-macos.tar.gz', '87d27fa8adc68dee59bfbf2e22a6d34ef717c34d6bf1d8af2a56fc929d9ce0eb'],
            'darwin-arm64': ['wasi-sdk-34.0-arm64-macos.tar.gz', '9c59398106b417f8f14913380fdf0097a8cc0ff4af9eb3ce0065a859e88d49e9']
        }
    },
    cmake: {
        name: 'cmake',
        version: '4.5.1',
        url: (asset) => 'https://github.com/Kitware/CMake/releases/download/v4.5.1/' + asset,
        assets: {
            'win32-x64': ['cmake-4.5.1-windows-x86_64.zip', 'bfe6eadb245dc8213e0d3feea316b520cb2aae92f5667ffd76059ba6b05c430c'],
            'win32-arm64': ['cmake-4.5.1-windows-arm64.zip', '6782f11382941bb85c406eb3bd32a702222d8956535ae9cec5ee77395be2cc78'],
            'linux-x64': ['cmake-4.5.1-linux-x86_64.tar.gz', '83b71181fb62b4fe8f26067a9321448572e7a43bd04ff6c7f54a24c33698f16d'],
            'linux-arm64': ['cmake-4.5.1-linux-aarch64.tar.gz', '3bec208f11ed96c173032eeaf97937c54dd246acefee22acd7794a6b4e70d536'],
            'darwin-x64': ['cmake-4.5.1-macos-universal.tar.gz', 'e1fb288543e4eb2a410e385ecebc64323bda51f0205782f2b094ccd5d572ca2d'],
            'darwin-arm64': ['cmake-4.5.1-macos-universal.tar.gz', 'e1fb288543e4eb2a410e385ecebc64323bda51f0205782f2b094ccd5d572ca2d']
        }
    },
    ninja: {
        name: 'ninja',
        version: '1.13.2',
        url: (asset) => 'https://github.com/ninja-build/ninja/releases/download/v1.13.2/' + asset,
        assets: {
            'win32-x64': ['ninja-win.zip', '07fc8261b42b20e71d1720b39068c2e14ffcee6396b76fb7a795fb460b78dc65'],
            'win32-arm64': ['ninja-winarm64.zip', 'e52f0bdef9dfb1003229dbd6508a508c4073fd017247002adc66e5e806cb0391'],
            'linux-x64': ['ninja-linux.zip', '5749cbc4e668273514150a80e387a957f933c6ed3f5f11e03fb30955e2bbead6'],
            'linux-arm64': ['ninja-linux-aarch64.zip', 'fd2cacc8050a7f12a16a2e48f9e06fca5c14fc4c2bee2babb67b58be17a607fc'],
            'darwin-x64': ['ninja-mac.zip', 'c99048673aa765960a99cf10c6ddb9f1fad506099ff0a0e137ad8960a88f321b'],
            'darwin-arm64': ['ninja-mac.zip', 'c99048673aa765960a99cf10c6ddb9f1fad506099ff0a0e137ad8960a88f321b']
        }
    }
};

// Everything the TypeScript calls. The rest of the library is dead-stripped.
const wasmExports = [
    'p9_init', 'p9_set_chip', 'p9_set_base',
    'p9_write_addr', 'p9_write_data', 'p9_write_port', 'p9_read_status', 'p9_read_data',
    'p9_frame_begin', 'p9_render_line', 'p9_end_of_frame', 'p9_v_scale',
    'p9_frame_ptr', 'p9_frame_bytes', 'p9_vram_ptr', 'p9_vram_address',
    'p9_gpu_arm_slice', 'p9_gpu_armed', 'p9_gpu_step_n', 'p9_flash_complete',
    'p9_config_ptr', 'p9_config_defaults', 'p9_config_validate', 'p9_config_prepare_save', 'p9_config_apply',
    'p9_set_board_revision', 'p9_state_ptr', 'p9_state_size', 'p9_state_restored',
    'pico9918_display_mode', 'pico9918_peek_status', 'pico9918_unlocked',
    'pico9918_debug_reg', 'pico9918_debug_palette',
    'pico9918_gpu_pc', 'pico9918_gpu_status', 'pico9918_gpu_reg_value', 'pico9918_gpu_mem_value'
];

function run(command, args, options = {}) {
    execFileSync(command, args, {stdio: 'inherit', ...options});
}

// clang runs wasm-opt after an optimised link if it finds one on the PATH. npm run puts
// node_modules/.bin there, whose wasm-opt (binaryen, from AssemblyScript) is a shim clang
// can't execute on Windows, so it's taken off the PATH to build the same way everywhere.
function envWithoutNodeBin() {
    const env = {...process.env};
    const key = Object.keys(env).find(name => name.toUpperCase() === 'PATH') || 'PATH';
    env[key] = (env[key] || '').split(path.delimiter)
        .filter(dir => path.basename(dir) !== '.bin' || path.basename(path.dirname(dir)) !== 'node_modules')
        .join(path.delimiter);
    return env;
}

function findPython() {
    const candidates = process.platform === 'win32' ?
        [['py', '-3'], ['python'], ['python3']] :
        [['python3'], ['python']];
    for (const [command, ...args] of candidates) {
        try {
            // Asking for sys.executable also rules out the Microsoft Store stub that stands in for python on Windows
            const executable = execFileSync(command, [...args, '-c', 'import sys; assert sys.version_info >= (3, 8); print(sys.executable)'], {
                stdio: ['ignore', 'pipe', 'ignore']
            }).toString().trim();
            if (executable) {
                return executable;
            }
        } catch (e) {
            // Try the next one
        }
    }
    throw new Error('Python 3.8 or later is required: install it and put it on the PATH');
}

async function download(url, file, sha256) {
    console.log('Downloading ' + url);
    const response = await fetch(url);
    if (!response.ok) {
        throw new Error(url + ': ' + response.status + ' ' + response.statusText);
    }
    const data = Buffer.from(await response.arrayBuffer());
    const actual = crypto.createHash('sha256').update(data).digest('hex');
    if (actual !== sha256) {
        throw new Error(url + ': SHA-256 is ' + actual + ', expected ' + sha256);
    }
    fs.writeFileSync(file, data);
}

function extract(archive, dir, python) {
    if (archive.endsWith('.zip') && process.platform === 'linux') {
        // GNU tar does not read zip files
        run(python, ['-m', 'zipfile', '-e', archive, dir]);
    } else {
        // On Windows, the system's bsdtar rather than any GNU tar on the PATH, which takes C: for a remote host
        const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
        run(tar, ['-xf', archive, '-C', dir]);
    }
}

// Downloads and unpacks a tool once, returning the directory it was unpacked to
async function install(tool, python) {
    const asset = tool.assets[platform];
    if (!asset) {
        throw new Error('No ' + tool.name + ' download for ' + platform);
    }
    const [file, sha256] = asset;
    const dir = path.join(cache, tool.name + '-' + tool.version);
    if (!fs.existsSync(dir)) {
        const archive = path.join(cache, file);
        const partial = dir + '.partial';
        await download(tool.url(file), archive, sha256);
        fs.rmSync(partial, {recursive: true, force: true});
        fs.mkdirSync(partial, {recursive: true});
        extract(archive, partial, python);
        fs.renameSync(partial, dir);
        fs.rmSync(archive);
    }
    return dir;
}

// The single directory an archive unpacked to, which is named after the archive
function topLevel(dir) {
    const entries = fs.readdirSync(dir, {withFileTypes: true}).filter(entry => entry.isDirectory());
    return entries.length === 1 ? path.join(dir, entries[0].name) : dir;
}

async function main() {
    if (!fs.existsSync(path.join(core, 'CMakeLists.txt'))) {
        run('git', ['submodule', 'update', '--init', '3rdparty/pico9918-core'], {cwd: root});
    }
    fs.mkdirSync(cache, {recursive: true});

    const python = findPython();
    const exe = process.platform === 'win32' ? '.exe' : '';

    const wasiSdk = topLevel(await install(tools.wasiSdk, python));
    const cmakeDir = topLevel(await install(tools.cmake, python));
    const cmake = path.join(cmakeDir, process.platform === 'darwin' ? 'CMake.app/Contents/bin' : 'bin', 'cmake' + exe);
    const ninja = path.join(await install(tools.ninja, python), 'ninja' + exe);
    if (process.platform !== 'win32') {
        fs.chmodSync(ninja, 0o755);
    }

    const hostHeader = path.join(glue, 'js99er_host.h');
    run(cmake, [
        '-S', core,
        '-B', build,
        '-G', 'Ninja',
        // The stage is a cache variable, so a build directory would keep the one it was first configured with
        '-UPICO9918_PRERELEASE',
        '-DCMAKE_MAKE_PROGRAM=' + ninja,
        '-DCMAKE_TOOLCHAIN_FILE=' + path.join(wasiSdk, 'share', 'cmake', 'wasi-sdk-p1.cmake'),
        '-DWASI_SDK_PREFIX=' + wasiSdk,
        '-DPython3_EXECUTABLE=' + python,
        '-DCMAKE_BUILD_TYPE=Release',
        '-DCMAKE_C_FLAGS=-include "' + hostHeader + '"',
        '-DPICO9918_SINGLE_INSTANCE=1',
        '-DPICO9918_RUNTIME_CHIP=ON',
        '-DPICO9918_TEXT80_8BPP=ON',
        '-DPICO9918_DEBUG_API=ON',
        '-DPICO9918_V9938_BASE=ON'
    ]);
    run(cmake, ['--build', build]);

    run(path.join(wasiSdk, 'bin', 'clang' + exe), [
        '--target=wasm32-wasip1',
        '--sysroot=' + path.join(wasiSdk, 'share', 'wasi-sysroot'),
        '-mexec-model=reactor',
        '-O3', '-std=gnu11',
        '-include', hostHeader,
        '-I' + path.join(core, 'src'),
        '-I' + path.join(build, 'src'),
        '-DPICO9918_STATIC',
        '-DPICO9918_V9938_BASE=1',
        path.join(glue, 'js99er_pico9918.c'),
        path.join(build, 'src', 'libpico9918_core.a'),
        '-Wl,--initial-memory=2097152',
        '-Wl,--max-memory=2097152',
        '-Wl,-z,stack-size=65536',
        '-Wl,--strip-all',
        ...wasmExports.map(name => '-Wl,--export=' + name),
        '-o', output
    ], {env: envWithoutNodeBin()});

    // The console provides env functions only, so a WASI import would fail at instantiation
    const imports = WebAssembly.Module.imports(new WebAssembly.Module(fs.readFileSync(output)));
    const foreign = imports.filter(entry => entry.module !== 'env');
    if (foreign.length > 0) {
        throw new Error('pico9918.wasm imports ' + foreign.map(entry => entry.module + '.' + entry.name).join(', '));
    }
    console.log('Wrote ' + path.relative(root, output) + ' (' + fs.statSync(output).size + ' bytes)');
}

main().catch(error => {
    console.error(error.message);
    process.exit(1);
});
