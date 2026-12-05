// The Graphics tab's palette, tile and sprite views, drawn from a VDP's F18A-compatible state

export const MODE_GRAPHICS = 0;
export const MODE_TEXT = 1;
export const MODE_TEXT_80 = 2;
export const MODE_BITMAP = 3;
export const MODE_MULTICOLOR = 4;

export const COLOR_MODE_NORMAL = 0;
export const COLOR_MODE_ECM_1 = 1;
export const COLOR_MODE_ECM_2 = 2;
export const COLOR_MODE_ECM_3 = 3;

export interface SpritePatternColorMap {
    [pattern: number]: {paletteBaseIndex: number, baseColor: number};
}

export interface VDPDebugView {
    ram: Uint8Array;
    palette: number[][];
    screenMode: number;
    fgColor: number;
    bgColor: number;
    colorTable: number;
    charPatternTable: number;
    colorTableMask: number;
    patternTableMask: number;
    tileColorMode: number;
    tilePaletteSelect1: number;
    tilePlaneOffset: number;
    spritePatternTable: number;
    spriteAttributeTable: number;
    spriteColorMode: number;
    spritePaletteSelect: number;
    spritePlaneOffset: number;
    maxSprites: number;
    realSpriteYCoord: boolean;
    row30Enabled: boolean;
    drawHeight: number;
    spritePatternColorMap: SpritePatternColorMap;
}

export function drawPaletteImage(canvas: HTMLCanvasElement, view: VDPDebugView): void {
    const
        size = 16,
        width = canvas.width = 32 * size + 32,
        height = canvas.height = 2 * size + 2,
        canvasContext = canvas.getContext("2d");
    if (canvasContext) {
        canvasContext.fillStyle = "rgba(255, 255, 255, 1)";
        canvasContext.fillRect(0, 0, width, height);
        let color = 0;
        for (let y = 0; y < height; y += size + 1) {
            for (let x = 0; x < width; x += size + 1) {
                const rgbColor = view.palette[color];
                canvasContext.fillStyle = "rgba(" + rgbColor[0] + "," + rgbColor[1] + "," + rgbColor[2] + ",1)";
                canvasContext.fillRect(x, y, size, size);
                color++;
            }
        }
    }
}

export function drawTilePatternImage(canvas: HTMLCanvasElement, view: VDPDebugView, section: number, gap: boolean): void {
    const
        baseWidth = 256,
        width = canvas.width = baseWidth + (gap ? 32 : 0),
        baseHeight = 64,
        height = canvas.height = baseHeight + (gap ? 8 : 0),
        canvasContext = canvas.getContext("2d"),
        screenMode = view.screenMode,
        ram = view.ram,
        baseTableOffset = section << 11,
        colorTable = view.colorTable,
        charPatternTable = view.charPatternTable,
        colorTableMask = view.colorTableMask,
        patternTableMask = view.patternTableMask,
        tileColorMode = view.tileColorMode,
        tilePaletteSelect = view.tilePaletteSelect1,
        palette = view.palette,
        fgColor = view.fgColor,
        bgColor = view.bgColor;
    if (!canvasContext) {
        return;
    }
    const
        imageData = canvasContext.createImageData(width, height),
        imageDataData = imageData.data;
    let
        name: number,
        tableOffset: number,
        tileAttributeByte = 0,
        colorByte: number,
        bit: number,
        transparentColor0: boolean,
        patternByte: number,
        patternAddr: number,
        rowNameOffset: number,
        lineOffset: number,
        pixelOffset: number,
        color: number,
        rgbColor: number[],
        imgDataAddr = 0;
    for (let y = 0; y < baseHeight; y++) {
        rowNameOffset = (y >> 3) << 5;
        lineOffset = y & 7;
        for (let x = 0; x < baseWidth; x++) {
            color = 0;
            pixelOffset = x & 7;
            switch (screenMode) {
                case MODE_GRAPHICS:
                    name = rowNameOffset + (x >> 3);
                    if (tileColorMode !== COLOR_MODE_NORMAL) {
                        tileAttributeByte = view.ram[colorTable + name];
                        if ((tileAttributeByte & 0x40) !== 0) {
                            // Flip X
                            pixelOffset = 7 - pixelOffset;
                        }
                        if ((tileAttributeByte & 0x20) !== 0) {
                            // Flip y
                            lineOffset = 7 - lineOffset;
                        }
                        transparentColor0 = (tileAttributeByte & 0x10) !== 0;
                    }
                    bit = 0x80 >> pixelOffset;
                    patternAddr = view.charPatternTable + (name << 3) + lineOffset;
                    patternByte = view.ram[patternAddr];
                    switch (view.tileColorMode) {
                        case COLOR_MODE_NORMAL:
                            const colorSet = view.ram[colorTable + (name >> 3)];
                            color = (patternByte & bit) !== 0 ? (colorSet & 0xF0) >> 4 : (colorSet & 0x0F || bgColor) +
                                tilePaletteSelect;
                            transparentColor0 = true;
                            break;
                        case COLOR_MODE_ECM_1:
                            color = ((patternByte & bit) >> (7 - pixelOffset)) +
                                (tilePaletteSelect & 0x20) | ((tileAttributeByte & 0x0f) << 1);
                            break;
                        case COLOR_MODE_ECM_2:
                            color =
                                (((patternByte & bit) >> (7 - pixelOffset)) |
                                (((view.ram[(patternAddr + view.tilePlaneOffset) & 0x3fff] & bit) >> (7 - pixelOffset)) << 1)) +
                                ((tileAttributeByte & 0x0f) << 2);
                            break;
                        case COLOR_MODE_ECM_3:
                            color =
                                (((patternByte & bit) >> (7 - pixelOffset)) |
                                (((view.ram[(patternAddr + view.tilePlaneOffset) & 0x3fff] & bit) >> (7 - pixelOffset)) << 1) |
                                (((view.ram[(patternAddr + (view.tilePlaneOffset << 1)) & 0x3fff] & bit) >> (7 - pixelOffset)) << 2)) +
                                ((tileAttributeByte & 0x0e) << 2);
                            break;
                    }
                    break;
                case MODE_BITMAP:
                    name = rowNameOffset + (x >> 3);
                    tableOffset = baseTableOffset + (name << 3);
                    colorByte = ram[colorTable + (tableOffset & colorTableMask) + lineOffset];
                    patternByte = ram[charPatternTable + (tableOffset & patternTableMask) + lineOffset];
                    color = (patternByte & (0x80 >> (x & 7))) !== 0 ? (colorByte & 0xF0) >> 4 : colorByte & 0x0F;
                    break;
                case MODE_TEXT:
                case MODE_TEXT_80:
                    name = rowNameOffset + (x >> 3);
                    patternByte = ram[charPatternTable + (name << 3) + lineOffset];
                    if (pixelOffset < 6) {
                        color = (patternByte & (0x80 >> pixelOffset)) !== 0 ? fgColor : bgColor;
                    } else {
                        color = bgColor;
                    }
                    break;
            }
            rgbColor = palette[color];
            imageDataData[imgDataAddr++] = rgbColor[0]; // R
            imageDataData[imgDataAddr++] = rgbColor[1]; // G
            imageDataData[imgDataAddr++] = rgbColor[2]; // B
            imageDataData[imgDataAddr++] = 255; // Alpha
            if (gap && pixelOffset === 7) {
                imgDataAddr += 4;
            }
        }
        if (gap && lineOffset === 7) {
            imgDataAddr += width * 4;
        }
    }
    canvasContext.putImageData(imageData, 0, 0);
}

export function drawSpritePatternImage(canvas: HTMLCanvasElement, view: VDPDebugView, gap: boolean): void {
    const
        baseWidth = 256,
        width = canvas.width = baseWidth + (gap ? 16 : 0),
        baseHeight = 64,
        height = canvas.height = baseHeight + (gap ? 4 : 0),
        canvasContext = canvas.getContext("2d"),
        ram = view.ram,
        spritePatternTable = view.spritePatternTable,
        spriteAttributeTable = view.spriteAttributeTable,
        spriteColorMode = view.spriteColorMode,
        spritePaletteSelect = view.spritePaletteSelect,
        spritePlaneOffset = view.spritePlaneOffset,
        drawHeight = view.drawHeight - (view.realSpriteYCoord ? 0 : 1),
        maxSpriteAttrAddr = (view.maxSprites << 2),
        row30: boolean = view.row30Enabled,
        palette = view.palette,
        patternColorMap: SpritePatternColorMap = view.spritePatternColorMap;
    if (!canvasContext) {
        return;
    }
    const
        imageData = canvasContext.createImageData(width, height),
        imageDataData = imageData.data;
    let
        pattern: number,
        patternAddr: number,
        patternByte: number,
        patternByte1: number,
        patternByte2: number,
        rowPatternOffset: number,
        lineOffset: number,
        pixelOffset: number,
        bit: number,
        bitShift: number,
        baseColor: number,
        paletteBaseIndex: number,
        color: number,
        pixelOn: boolean,
        colorMapEntry: {paletteBaseIndex: number, baseColor: number},
        rgbColor: number[],
        imgDataAddr = 0;
    for (let i = 0; (row30 || ram[spriteAttributeTable + i] !== 0xd0) && i < maxSpriteAttrAddr; i += 4) {
        if (ram[spriteAttributeTable + i] < drawHeight) {
            baseColor = ram[spriteAttributeTable + i + 3] & 0x0f;
            paletteBaseIndex = 0;
            switch (spriteColorMode) {
                case COLOR_MODE_NORMAL:
                    paletteBaseIndex = spritePaletteSelect;
                    break;
                case COLOR_MODE_ECM_1:
                    paletteBaseIndex = (spritePaletteSelect & 0x20) | (baseColor << 1);
                    break;
                case COLOR_MODE_ECM_2:
                    paletteBaseIndex = (baseColor << 2);
                    break;
                case COLOR_MODE_ECM_3:
                    paletteBaseIndex = ((baseColor & 0x0e) << 2);
                    break;
            }
            pattern = ram[spriteAttributeTable + i + 2];
            patternColorMap[pattern] = {paletteBaseIndex: paletteBaseIndex, baseColor: baseColor};
        }
    }
    for (let y = 0; y < baseHeight; y++) {
        rowPatternOffset = ((y >> 4) << 6) + ((y & 8) >> 3);
        lineOffset = y & 7;
        for (let x = 0; x < baseWidth; x++) {
            pixelOffset = x & 7;
            bitShift = 7 - pixelOffset;
            bit = 0x80 >> pixelOffset;
            pattern = rowPatternOffset + ((x >> 3) << 1);
            patternAddr = spritePatternTable + (pattern << 3) + lineOffset;
            patternByte = ram[patternAddr];
            patternByte1 = ram[(patternAddr + spritePlaneOffset) & 0x3fff];
            patternByte2 = ram[(patternAddr + (spritePlaneOffset << 1)) & 0x3fff];
            color = 0;
            colorMapEntry = patternColorMap[pattern & 0xfc];
            pixelOn = false;
            switch (spriteColorMode) {
                case COLOR_MODE_NORMAL:
                    pixelOn = (patternByte & bit) !== 0;
                    if (pixelOn && colorMapEntry) {
                        color = colorMapEntry.baseColor;
                    }
                    break;
                case COLOR_MODE_ECM_1:
                    color = (patternByte & bit) >> bitShift;
                    break;
                case COLOR_MODE_ECM_2:
                    color =
                        ((patternByte & bit) >> bitShift) |
                        (((patternByte1 & bit) >> bitShift) << 1);
                    break;
                case COLOR_MODE_ECM_3:
                    color =
                        ((patternByte & bit) >> bitShift) |
                        (((patternByte1 & bit) >> bitShift) << 1) |
                        (((patternByte2 & bit) >> bitShift) << 2);
                    break;
            }
            if (color || pixelOn) {
                if (colorMapEntry) {
                    rgbColor = palette[color + colorMapEntry.paletteBaseIndex];
                } else {
                    rgbColor = palette[color + spritePaletteSelect];
                }
            } else {
               rgbColor = [224, 224, 255];
            }
            imageDataData[imgDataAddr++] = rgbColor[0]; // R
            imageDataData[imgDataAddr++] = rgbColor[1]; // G
            imageDataData[imgDataAddr++] = rgbColor[2]; // B
            imageDataData[imgDataAddr++] = 255; // Alpha
            if (gap && pixelOffset === 7 && (x & 8) === 8) {
                imgDataAddr += 4;
            }
        }
        if (gap && lineOffset === 7 && (y & 8) === 8) {
            imgDataAddr += width * 4;
        }
    }
    canvasContext.putImageData(imageData, 0, 0);
}
