// Score card for shared links: /s/<number>-<tiers> (landing page with og tags) and /og/<number>-<tiers>.png (pixel art, no dependencies).
import { HONEY, MAX_SCORE, RINGS, bandFor, memAt, memStops, pointsFor } from "../public/pure.js";

export const CARD_RE = /^(\d{1,5})-([0-5hx]{7})$/;

/** "3-342x345" -> {number, tiers (null = miss, "h" = honeypot), total, ring}, or null when it is not exactly that shape. */
export function parseCard(s: string) {
  const m = CARD_RE.exec(s);
  if (!m) return null;
  const tiers = [...m[2]].map((c) => (c === "x" ? null : c === HONEY ? HONEY : Number(c)));
  const total = tiers.reduce<number>((sum, t) => sum + pointsFor(t), 0);
  return { number: Number(m[1]), tiers, total, ring: bandFor(total).name };
}

// 5x7 glyphs, one string of 7 rows each; "#" is a lit pixel.
const G: Record<string, string> = {
  "0": "01110,10001,10011,10101,11001,10001,01110", "1": "00100,01100,00100,00100,00100,00100,01110",
  "2": "01110,10001,00001,00010,00100,01000,11111", "3": "11110,00001,00001,01110,00001,00001,11110",
  "4": "00010,00110,01010,10010,11111,00010,00010", "5": "11111,10000,11110,00001,00001,10001,01110",
  "6": "00110,01000,10000,11110,10001,10001,01110", "7": "11111,00001,00010,00100,01000,01000,01000",
  "8": "01110,10001,10001,01110,10001,10001,01110", "9": "01110,10001,10001,01111,00001,00010,01100",
  A: "01110,10001,10001,11111,10001,10001,10001", B: "11110,10001,10001,11110,10001,10001,11110",
  C: "01110,10001,10000,10000,10000,10001,01110", D: "11110,10001,10001,10001,10001,10001,11110",
  E: "11111,10000,10000,11110,10000,10000,11111", F: "11111,10000,10000,11110,10000,10000,10000",
  G: "01110,10001,10000,10111,10001,10001,01111", H: "10001,10001,10001,11111,10001,10001,10001",
  I: "01110,00100,00100,00100,00100,00100,01110", J: "00111,00010,00010,00010,00010,10010,01100",
  K: "10001,10010,10100,11000,10100,10010,10001", L: "10000,10000,10000,10000,10000,10000,11111",
  M: "10001,11011,10101,10101,10001,10001,10001", N: "10001,11001,10101,10011,10001,10001,10001",
  O: "01110,10001,10001,10001,10001,10001,01110", P: "11110,10001,10001,11110,10000,10000,10000",
  Q: "01110,10001,10001,10001,10101,10010,01101", R: "11110,10001,10001,11110,10100,10010,10001",
  S: "01111,10000,10000,01110,00001,00001,11110", T: "11111,00100,00100,00100,00100,00100,00100",
  U: "10001,10001,10001,10001,10001,10001,01110", V: "10001,10001,10001,10001,10001,01010,00100",
  W: "10001,10001,10001,10101,10101,11011,10001", X: "10001,10001,01010,00100,01010,10001,10001",
  Y: "10001,10001,01010,00100,00100,00100,00100", Z: "11111,00001,00010,00100,01000,10000,11111",
  "#": "01010,01010,11111,01010,11111,01010,01010", "-": "00000,00000,00000,11111,00000,00000,00000",
  "·": "00000,00000,00000,00100,00000,00000,00000", " ": "00000,00000,00000,00000,00000,00000,00000",
  "(": "00010,00100,01000,01000,01000,00100,00010", ")": "01000,00100,00010,00010,00010,00100,01000",
  x: "00000,00000,10001,01010,00100,01010,10001",
  ".": "00000,00000,00000,00000,00000,01100,01100", "/": "00001,00001,00010,00100,01000,10000,10000",
};

const W = 1200, H = 630;
export const STRIP = { x: 60, y: 232, w: 1080, block: 14 };
// Palette: bg, text, the six ring colours (--t0..--t5 in public/style.css), miss red.
const PAL = [0x0c0c14, 0xe8e8e8, 0xaaaaaa, 0x55ff55, 0x55ffff, 0x8c8cff, 0xff55ff, 0xffff55, 0xff5555];

/** Raw palette-index pixels, W*H. Exported so the test can check the drawing without inflating. */
export function drawCard(c: NonNullable<ReturnType<typeof parseCard>>): Uint8Array {
  const px = new Uint8Array(W * H); // 0 = bg
  const rect = (x: number, y: number, w: number, h: number, ci: number) => {
    for (let j = y; j < y + h; j++) px.fill(ci, j * W + x, j * W + x + w);
  };
  const text = (s: string, x: number, y: number, k: number) => {
    for (const ch of s) {
      (G[ch] ?? G[" "]).split(",").forEach((row, r) => [...row].forEach((on, col) => on === "1" && rect(x + col * k, y + r * k, k, k, 1)));
      x += 6 * k;
    }
  };
  text(`BUGILLION #${c.number}`, 60, 40, 10);
  text(`${c.total} · ${c.ring.toUpperCase()}`, 60, 130, 7);
  const stop = memAt(c.total, c.number);
  text(`STOPPED AT 0x${stop.address.slice(2).toUpperCase()} (${stop.segment.toUpperCase()})`, 60, 190, 4);
  // The memory strip: 0 to 700 points left to right, a block where each of the 7 answers left the cursor. Misses (red, which never move)
  // are drawn first so a hit at the same address stays visible.
  rect(STRIP.x, STRIP.y + 6, STRIP.w, 4, 2);
  const moves = memStops(c.tiers);
  for (const miss of [true, false]) c.tiers.forEach((t, i) => {
    if ((t == null) !== miss) return;
    const x = STRIP.x + Math.round((moves[i].to / MAX_SCORE) * (STRIP.w - STRIP.block));
    rect(x, STRIP.y, STRIP.block, 16, t == null ? 8 : typeof t === "string" ? 1 : t + 2);
  });
  c.tiers.forEach((t, i) => {
    const x = 96 + i * 148;
    // A honeypot is four white stripes: unlike a ring bar and unlike the miss.
    if (typeof t === "string") { for (let k = 1; k <= 4; k++) rect(x, 600 - k * 16, 120, 8, 1); return; }
    const h = t == null ? 24 : (t + 1) * 56; // depth grows the bar; a miss is a short red stub
    rect(x, 600 - h, 120, h, t == null ? 8 : t + 2);
  });
  return px;
}

const CRC_T = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b: Uint8Array) => { let c = ~0; for (const x of b) c = CRC_T[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length), dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** An 8-bit palette PNG of the card (about 10 KB: flat colours deflate well). */
export async function renderCard(c: NonNullable<ReturnType<typeof parseCard>>): Promise<Uint8Array<ArrayBuffer>> {
  const px = drawCard(c);
  const raw = new Uint8Array(H * (W + 1)); // each scanline starts with filter byte 0
  for (let y = 0; y < H; y++) raw.set(px.subarray(y * W, (y + 1) * W), y * (W + 1) + 1);
  const idat = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
  const ihdr = new Uint8Array(13), dv = new DataView(ihdr.buffer);
  dv.setUint32(0, W); dv.setUint32(4, H); ihdr[8] = 8; ihdr[9] = 3; // 8-bit, palette
  const plte = Uint8Array.from(PAL.flatMap((p) => [p >> 16, (p >> 8) & 255, p & 255]));
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("PLTE", plte), chunk("IDAT", idat), chunk("IEND", new Uint8Array())];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** The landing page of a shared link: the og tags, the sharer's card, and one button to today's run. Input is already validated,
 *  so nothing needs escaping. */
export function cardPage(id: string, c: NonNullable<ReturnType<typeof parseCard>>): string {
  const title = `Bugillion #${c.number} · ${c.total}/${MAX_SCORE} · ${c.ring}`;
  const top = c.total >= MAX_SCORE;
  const dare = "can you go deeper?";
  const png = `/og/${id}.png`;
  const bars = c.tiers.map((t, i) => `prompt ${i + 1} ${t == null ? "missed" : t === HONEY ? "honeypot" : RINGS[t as number]}`).join(", ");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<meta property="og:type" content="website"><meta property="og:site_name" content="Zero Daily">
<meta property="og:title" content="${title}"><meta property="og:description" content="${dare}">
<meta property="og:url" content="https://zero.lookit.space/s/${id}"><meta property="og:image" content="https://zero.lookit.space${png}">
<meta property="og:image:width" content="${W}"><meta property="og:image:height" content="${H}">
<meta name="twitter:card" content="summary_large_image"><link rel="icon" href="/favicon.svg">
<style>
@font-face{font-family:VT323;src:url(/fonts/vt323-400.woff2) format("woff2");font-display:swap}
body{margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:20px;padding:16px;box-sizing:border-box;background:repeating-linear-gradient(0deg,rgba(0,0,0,.28) 0 1px,transparent 1px 3px),#00001a;color:#fff;font:1.5rem/1.3 VT323,ui-monospace,monospace;text-align:center}
img{width:100%;max-width:min(960px,120vh);height:auto;border:3px solid #55ffff;box-shadow:8px 8px 0 #aa00aa}
a{display:block;width:100%;max-width:640px;box-sizing:border-box;padding:14px;background:#ffff55;color:#000;font-size:clamp(2.2rem,9vw,4rem);line-height:1;text-decoration:none;text-transform:uppercase;box-shadow:8px 8px 0 #aa00aa}
a:hover{background:#fff}a:focus-visible{outline:4px solid #55ffff;outline-offset:6px}
h1,p{margin:0;font:inherit}
</style></head>
<body><img src="${png}" width="${W}" height="${H}" alt="Bugillion run #${c.number}: ${c.total} of ${MAX_SCORE} points, ${c.ring}. ${bars}.">
<h1>${dare}</h1><a href="/#bugillion">${top ? "tie" : "beat"} this run</a></body></html>`;
}
