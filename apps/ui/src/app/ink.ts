/** "dark" or "light": the picture is drawn with one such color on nothing, so it would vanish on a page of the same color. */
export function inkOf(pixels: Uint8ClampedArray): "dark" | "light" | null {
  let clear = 0, seen = 0, dark = 0, light = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3]! < 40) { clear++; continue; }
    const bright = 0.299 * pixels[i]! + 0.587 * pixels[i + 1]! + 0.114 * pixels[i + 2]!;
    seen++;
    if (bright < 70) dark++;
    if (bright > 200) light++;
  }
  if (!seen || clear < pixels.length / 4 / 6) return null; // it has a background of its own
  return dark / seen > 0.7 ? "dark" : light / seen > 0.7 ? "light" : null;
}

export function readInk(img: HTMLImageElement): "dark" | "light" | null {
  try {
    const side = 24, canvas = document.createElement("canvas");
    canvas.width = canvas.height = side;
    const paper = canvas.getContext("2d", { willReadFrequently: true });
    if (!paper) return null;
    paper.drawImage(img, 0, 0, side, side);
    return inkOf(paper.getImageData(0, 0, side, side).data);
  } catch {
    return null; // a picture from elsewhere does not let itself be read
  }
}
