// Adapted from GPL-3.0 upstream derivative (PixelRunner R2.7).
const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const values = new Int16Array(128).fill(-1);
for (let n = 0; n < 64; n++) values[alphabet.charCodeAt(n)] = n;

export function decodeBinaryBase64(text) {
  const input = String(text).replace(/\s/g, "").replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  if (input.length % 4 === 1) throw Error("图片的 Base64 长度无效。");
  const bytes = new Uint8Array(Math.floor((input.length * 6) / 8));
  let acc = 0, bits = 0, index = 0;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i), value = code < 128 ? values[code] : -1;
    if (value < 0) throw Error("图片传输数据含无效字符。");
    acc = (acc << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[index++] = (acc >> bits) & 255;
    }
  }
  return bytes;
}
