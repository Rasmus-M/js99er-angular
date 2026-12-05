# JS99'er

This is the 'new' version of js99er.net developed using Angular and TypeScript. Try it [here](https://js99er.net).

This project was originally generated with [Angular CLI](https://github.com/angular/angular-cli) version 1.7.3 (currently 18.2.7).

## Gigacart cartridges

This update adds larger Gigacart images and explicit ROM-only, separate-GROM
and CPLD boot settings. See [Gigacart loading and test results](docs/gigacart.md)
for supported files, bank selection and the limits of testing.

## Setting up the development environment

* Clone the repository to a folder on your computer
* Install [Node.js](https://nodejs.org) 
* Install Angular CLI: ``npm install -g @angular/cli``
* Change to the directory containing the source code and install the dependencies: ``npm install``
* Run js99er locally by typing: ``ng serve``
* Open a browser and enter the address: ``http://localhost:4200``

## Development server

Run `ng serve` for a dev server. Navigate to `http://localhost:4200/`. The app will automatically reload if you change any of the source files.

## Build

Run `ng build` to build the project. The build artifacts will be stored in the `dist/` directory. Use the `--configuration production` flag for a production build.

The pico9918-core video engine is built from the [pico9918-core](https://github.com/visrealm/pico9918-core) submodule into `src/assets/wasm/pico9918.wasm`, which is committed. To rebuild it, e.g. after updating the submodule, run `npm run build:pico9918`. This needs Python 3, and downloads the C toolchain (wasi-sdk, CMake and Ninja) into `node_modules/.cache/pico9918` the first time.

## Embedding into a website

First build the project. Then edit the dist/index.html file and insert a config attribute into the js99er element, e.g.:

```
<js99er config='{"sidePanelVisible": false, "toolbarVisible": false, "cartridgeURL": "my-folder/my-cart.rpk", "diskURL": "", "ramDiskDSRURL": "", "settings": {}}'></js99er>
```

The config attribute is formatted as a JSON object. Setting both sidePanelVisible and toolbarVisible to false will disable the JS99er UI, leaving only the console canvas.

Note: in the example above, `my-folder` must be a subfolder to the `assets` folder.

The settings object may contain the following properties, shown here with the defaults (note: don't include line breaks or comments in the settings attribute):

```
"settings": {
    "enableSound": true,
    "psg": "STANDARD",              // "STANDARD" | "FORTI"
    "enableSIDMaster": false,       // SID Master 99 sound card
    "enableSpeech": true,
    "ram": "32K",                   // "NONE" | "32K" | "SAMS1M" | "SAMS4M" | "SAMS16M"
    "vdpEngine": "JS99ER",          // "JS99ER" | "PICO9918CORE"
    "vdp": "TMS9918A",              // "TMS9918A" | "F18A" | "PICO9918" | "V9938" (JS99ER), "TMS9918" | "TMS9918A" | "F18A" | "PICO9918" | "PICO9918PRO" (PICO9918CORE)
    "pico9918Base": "TMS9918A",     // "TMS9918A" | "V9938" (PICO9918CORE PICO9918 and PICO9918PRO)
    "enablePCKeyboard": false,
    "enableMapArrowKeys": false,
    "enableGoogleDrive": false,
    "enableGRAM": false,
    "enablePixelated": false,
    "enablePauseOnFocusLost": false,
    "tipi": "NONE",                 // "NONE" | "MOUSE" | "FULL"
    "tipiWebsocketURI": "ws://localhost:9901/tipi",
    "enableDebugReset": false,
    "enableH264Codec": false,
    "disk": "GENERIC",              // "NONE" | "TIFDC" | "MYARC" | "GENERIC"
    "enablePCode": false,
    "ramDisk": "NONE"               // "NONE" | "HORIZON"
}
```

## URL parameters

By including URL query parameters, the emulator can load a specific cartridge and/or disk on startup:

`cartUrl` Load a cartridge image. This can either be a full URL or a URL relative to the `assets` folder. The program on menu item 2 in the cartridge will open automatically.

`diskUrl` Load a disk image. This can either be a full URL or a URL relative to the `assets` folder.

Example: https://js99er.net/#/?cartUrl=software/turboforth.rpk&diskUrl=software/turboforth.dsk

Note: The alternative way of loading a cartridge https://js99er.net/#/?cart=Parsec still works, but is likely to be removed in a future version.
