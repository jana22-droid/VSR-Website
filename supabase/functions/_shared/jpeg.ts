// A photo sent from the website, checked again on the server (PUB-4). The browser already made it a JPEG of at most
// 2000 pixels a side, turned upright, without its hidden data (place, camera, date). Here the same rules are checked
// once more, and every block of hidden data that a JPEG can carry is cut out, whoever made the file:
//   * it must be a complete JPEG (start, frame, picture data, end), at most 1.5 MB, at most 2000 x 2000 pixels;
//   * kept: the picture itself and the two small blocks that say how to read it (JFIF, and Adobe's colour note);
//   * cut out: EXIF (place, camera, date, a second small picture), XMP, IPTC, ICC, comments, and anything after the
//     picture's end.

export class BadPhoto extends Error {}

export const MAX_PHOTO_BYTES = 1_572_864; // 1.5 MB
export const MAX_SIDE = 2000;

const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
const KEEP = (m: number) => !(m >= 0xe1 && m <= 0xed) && m !== 0xef && m !== 0xfe; // not APP1-APP13, APP15, COM

export interface CleanPhoto { bytes: Uint8Array; width: number; height: number }

export function cleanJpeg(input: Uint8Array): CleanPhoto {
  if (input.length > MAX_PHOTO_BYTES) throw new BadPhoto('the photo is larger than 1.5 MB');
  if (input.length < 128 || input[0] !== 0xff || input[1] !== 0xd8) throw new BadPhoto('not a JPEG photo');
  const out: Uint8Array[] = [input.subarray(0, 2)];
  let width = 0, height = 0, scans = 0;
  let i = 2;
  for (;;) {
    if (i >= input.length) throw new BadPhoto('the photo ends too early');
    if (input[i] !== 0xff) throw new BadPhoto('the photo is damaged');
    while (input[i] === 0xff && i < input.length) i++; // fill bytes
    const marker = input[i];
    const start = i - 1;
    i++;
    if (marker === 0xd9) { // the end of the picture: nothing after it is kept
      out.push(new Uint8Array([0xff, 0xd9]));
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x00 || marker === 0xd8) {
      throw new BadPhoto('the photo is damaged');
    }
    if (i + 2 > input.length) throw new BadPhoto('the photo ends too early');
    const length = (input[i] << 8) | input[i + 1];
    if (length < 2 || i + length > input.length) throw new BadPhoto('the photo is damaged');
    const end = i + length;
    if (SOF.has(marker)) {
      if (length < 8) throw new BadPhoto('the photo is damaged');
      height = (input[i + 3] << 8) | input[i + 4];
      width = (input[i + 5] << 8) | input[i + 6];
    }
    if (KEEP(marker)) out.push(input.subarray(start, end));
    i = end;
    if (marker === 0xda) { // the picture data follows, up to the next marker that is not part of it
      scans++;
      let j = i;
      while (j + 1 < input.length) {
        if (input[j] === 0xff && input[j + 1] !== 0x00 && !(input[j + 1] >= 0xd0 && input[j + 1] <= 0xd7) && input[j + 1] !== 0xff) break;
        j++;
      }
      if (j + 1 >= input.length) throw new BadPhoto('the photo ends too early');
      out.push(input.subarray(i, j));
      i = j;
    }
  }
  if (!width || !height || !scans) throw new BadPhoto('the photo has no picture in it');
  if (width > MAX_SIDE || height > MAX_SIDE) throw new BadPhoto(`the photo is larger than ${MAX_SIDE} pixels a side`);
  const size = out.reduce((n, p) => n + p.length, 0);
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const p of out) { bytes.set(p, at); at += p.length; }
  return { bytes, width, height };
}
