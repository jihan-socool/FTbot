// What FTbot's core needs from the platform and Hermes lacks or only half provides. Imported first, from the root layout.
import "react-native-url-polyfill/auto";
import { getRandomValues } from "expo-crypto";

type CryptoLike = { getRandomValues<T extends ArrayBufferView | null>(array: T): T };
const scope = globalThis as unknown as { crypto?: CryptoLike };
if (!scope.crypto) scope.crypto = {} as CryptoLike;
if (typeof scope.crypto.getRandomValues !== "function") {
  scope.crypto.getRandomValues = getRandomValues as unknown as CryptoLike["getRandomValues"];
}

/** A UTF-8 TextDecoder for engines without one; `stream: true` keeps a split character for the next chunk. */
class Utf8Decoder {
  #rest = new Uint8Array(0);
  readonly encoding = "utf-8";

  decode(input?: ArrayBufferView | ArrayBuffer, options?: { stream?: boolean }): string {
    const chunk = input
      ? input instanceof ArrayBuffer ? new Uint8Array(input) : new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
      : new Uint8Array(0);
    const bytes = new Uint8Array(this.#rest.length + chunk.length);
    bytes.set(this.#rest);
    bytes.set(chunk, this.#rest.length);
    let out = "";
    let index = 0;
    while (index < bytes.length) {
      const first = bytes[index]!;
      const size = first < 0x80 ? 1 : first >= 0xf0 ? 4 : first >= 0xe0 ? 3 : first >= 0xc0 ? 2 : 1;
      if (index + size > bytes.length && options?.stream) break;
      let code = size === 1 ? (first < 0x80 ? first : 0xfffd) : first & (0xff >> (size + 1));
      for (let offset = 1; offset < size; offset += 1) code = (code << 6) | ((bytes[index + offset] ?? 0) & 0x3f);
      out += String.fromCodePoint(code);
      index += size;
    }
    this.#rest = options?.stream ? bytes.slice(index) : new Uint8Array(0);
    return out;
  }
}

const text = globalThis as unknown as { TextDecoder?: unknown };
if (typeof text.TextDecoder !== "function") text.TextDecoder = Utf8Decoder;
