// Bare JSCore has no DOM codecs. Ghostty uses only whole UTF-8 buffers with
// ignoreBOM enabled. Decode malformed subsequences once, preserving fatal mode.
globalThis.TextEncoder ??= class {
  encode(text) {
    const bytes = new Uint8Array(text.length * 3);
    let i = 0;
    for (const char of text) {
      let cp = char.codePointAt(0);
      if (cp >= 0xd800 && cp <= 0xdfff) cp = 0xfffd;
      if (cp < 128) {
        bytes[i++] = cp;
        continue;
      }
      if (cp < 2048) bytes[i++] = 0xc0 | (cp >> 6);
      else {
        if (cp < 65536) bytes[i++] = 0xe0 | (cp >> 12);
        else {
          bytes[i++] = 0xf0 | (cp >> 18);
          bytes[i++] = 128 | ((cp >> 12) & 63);
        }
        bytes[i++] = 128 | ((cp >> 6) & 63);
      }
      bytes[i++] = 128 | (cp & 63);
    }
    return bytes.subarray(0, i);
  }
};
globalThis.TextDecoder ??= class {
  constructor(_label, opts) {
    this.fatal = opts?.fatal;
  }
  decode(bytes) {
    let text = '';
    for (let i = 0; i < bytes.length; ) {
      const lead = bytes[i++];
      if (lead < 128) {
        text += String.fromCharCode(lead);
        continue;
      }
      let need = lead < 0xc2 || lead > 0xf4 ? -1 : lead < 0xe0 ? 1 : lead < 0xf0 ? 2 : 3;
      let cp = lead & (63 >> need);
      let lower = lead === 0xe0 ? 0xa0 : lead === 0xf0 ? 0x90 : 0x80;
      let upper = lead === 0xed ? 0x9f : lead === 0xf4 ? 0x8f : 0xbf;
      while (need > 0 && bytes[i] >= lower && bytes[i] <= upper) {
        cp = (cp << 6) | (bytes[i++] & 63);
        need--;
        lower = 128;
        upper = 191;
      }
      if (need !== 0 && this.fatal) throw new TypeError('Invalid UTF-8');
      text += String.fromCodePoint(need === 0 ? cp : 0xfffd);
    }
    return text;
  }
};
