import type { HeaderEntry, HeaderMap } from "./types.js";

export function headersToMap(headers: Array<{ name: string; value?: string }> | HeaderMap | undefined): HeaderMap {
  if (!headers) return {};
  if (!Array.isArray(headers)) return { ...headers };

  return Object.fromEntries(headers.map(({ name, value }) => [name, value ?? ""]));
}

export function mapToHeaders(headers: HeaderMap, omitContentLength = false): HeaderEntry[] {
  return Object.entries(headers)
    .filter(([name]) => !(omitContentLength && name.toLowerCase() === "content-length"))
    .map(([name, value]) => ({ name: name.trim(), value }))
    .filter(({ name }) => Boolean(name));
}

export function utf8ToBase64(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function base64ToUtf8(value: string): string {
  const binary = atob(value);
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function getContentType(headers: HeaderMap | undefined): string {
  const entry = Object.entries(headers ?? {}).find(([name]) => name.toLowerCase() === "content-type");
  return entry?.[1].toLowerCase() ?? "";
}
