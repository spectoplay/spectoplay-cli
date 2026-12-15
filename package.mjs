// Пакет бота и вшитый бот: форматы и подписи. Из Node — только Buffer, и
// шифр — WebCrypto (globalThis.crypto.subtle), чтобы тот же код работал и
// в mpsp (Node 20+), и на сервере (Cloudflare Worker с nodejs_compat).
// См. docs/bots-and-backup.md, §2.
//
// Тело бота (формат 4, с 2026-12-04) — байты, одни и те же от автора до
// телефона:
//   [4 байта: длина заголовка][заголовок: JSON { manifest, files, iv }][шифр]
// files — [{ name, method, size, at, length }]: каждый файл сжат deflate
// (method 8) или как есть (0), лежит в [at, at + length) открытых байтов и
// разжимается в size байт. Шифр — все файлы подряд, AES-256-GCM ключом
// плагина (iv из заголовка, дополнительные данные — первые 4 байта и
// заголовок): манифест открыт, код — нет. Ключ плагина есть у автора и у
// тех, кому он его дал, и **никогда у сервера**: сервер видит только
// манифест, проверяет подпись автора и вшивает зашифрованное как есть.
// Расшифровывает и разжимает телефон, не больше size каждого файла
// (stitched_bots.dart).
//
// Ключ плагина выводится из ключа автора и id плагина (pluginKeyFor): один
// на все версии, так что человек вводит его один раз. Виден как `MPK1.…`.
//
// Пакет (`<handle>-<version>.mpspkg`) — то, что выкладывает автор:
//   { format: 4, bot: { id, handle, name, version }, author, signature, body }
// body — тело в Base64; подпись (Ed25519 ключом автора) — ровно под его
// байтами. bot — то же, что в манифесте: по нему пакет узнаётся, не
// раскрываясь. Формат 3 (код зашифрован под ключ сервера, сервер его
// раскрывал) больше не принимается.
//
// Вшитый бот (`<handle>.mpsi`) — то, что возвращает сервер владельцу
// телефона:
//   { format: 4, license: "<JSON лицензии>", licenseSignature, ephemeral, iv, sealed }
// sealed — то же тело, зашифрованное ещё раз под ключ телефона: ECDH P-256
// с разовым ключом сервера (ephemeral) → HKDF-SHA256 → AES-256-GCM, и
// лицензия — дополнительные данные шифра, её не подменить отдельно. В
// лицензии (v4) — подпись автора под телом и его SHA-256; уровней (проверен,
// частный) больше нет. Лицензию подписывает сервер (Ed25519); открытые
// ключи сервера вшиты в приложение (lib/core/sources/stitched_bots.dart).

import { Buffer } from 'node:buffer';

const subtle = globalThis.crypto.subtle;
const text = new TextEncoder();

// Buffer, а не atob/btoa по байту: на боте в мегабайт те съедали ~100 мс
// процессора, а у Worker'а на бесплатном плане 10 мс на запрос. Buffer
// пропускает чужие знаки молча, atob — нет: пропущенный знак укорачивает
// ответ, по длине это и видно (регулярное выражение по мегабайтам — само
// по 5 мс).
export const b64 = (bytes) => Buffer.from(bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes).toString('base64');
export const unb64 = (value) => {
  if (typeof value !== 'string' || value.length % 4 !== 0) throw new Error('не Base64');
  const bytes = Buffer.from(value, 'base64');
  const pad = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  if (bytes.length !== (value.length / 4) * 3 - pad) throw new Error('не Base64');
  return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length);
};
const b64url = (bytes) => b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (value) => unb64(value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4));

export async function sha256(bytes) {
  return new Uint8Array(await subtle.digest('SHA-256', bytes));
}

// --- ключи Ed25519 (автора и сервера) ----------------------------------

/** Новая пара: { publicKey, privateKey } — сырой открытый (Base64) и PKCS#8 (Base64). */
export async function newSigningKeys() {
  const pair = await subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  return {
    publicKey: b64(await subtle.exportKey('raw', pair.publicKey)),
    privateKey: b64(await subtle.exportKey('pkcs8', pair.privateKey)),
  };
}

const signer = (pkcs8) => subtle.importKey('pkcs8', unb64(pkcs8), { name: 'Ed25519' }, false, ['sign']);
const verifier = (raw) => subtle.importKey('raw', unb64(raw), { name: 'Ed25519' }, false, ['verify']);

export async function sign(pkcs8, bytes) {
  return b64(await subtle.sign({ name: 'Ed25519' }, await signer(pkcs8), bytes));
}

export async function verify(raw, signature, bytes) {
  try {
    return await subtle.verify({ name: 'Ed25519' }, await verifier(raw), unb64(signature), bytes);
  } catch {
    return false;
  }
}

// --- пакет автора --------------------------------------------------------

/** Файл бота, больше которого телефон не разжимает; столько же — всё тело. */
export const FILE_LIMIT = 5 * 1024 * 1024;
export const BODY_LIMIT = 25 * 1024 * 1024;

/** Метка AES-GCM: столько байт шифр длиннее открытого. */
const TAG = 16;

/**
 * Ключ плагина [id] автора [author] ({ privateKey } — PKCS#8 в Base64):
 * 32 байта, всегда те же — HKDF от ключа автора. Новая версия шифруется тем
 * же ключом, и телефон, которому его уже дали, второй раз не спрашивает.
 * Сервер его не знает: ключа автора у него нет.
 */
export async function pluginKeyFor(author, id) {
  const base = await subtle.importKey('raw', unb64(author.privateKey), 'HKDF', false, ['deriveBits']);
  return new Uint8Array(
    await subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: text.encode(`mpsp plugin key v1:${id}`) },
      base,
      256,
    ),
  );
}

/** Ключ плагина словами, как его вводит человек: `MPK1.<base64url>`. */
export const writePluginKey = (key) => 'MPK1.' + b64url(key);

/** Обратное writePluginKey: 32 байта или ошибка. */
export function readPluginKey(value) {
  const match = /^MPK1\.([A-Za-z0-9_-]{43})$/.exec(String(value).trim());
  if (!match) throw new Error('это не ключ плагина — он начинается с MPK1.');
  return unb64url(match[1]);
}

const aes = (key, usage) => subtle.importKey('raw', key, { name: 'AES-GCM' }, false, [usage]);

/**
 * Тело бота из манифеста и файлов [entries]: [{ name, method, size, data }],
 * data — сжатые deflate (method 8) или как есть (0) байты; файлы шифруются
 * ключом плагина [key] (32 байта).
 */
export async function makeBody(manifest, entries, key) {
  const files = [];
  let at = 0;
  for (const { name, method, size, data } of entries) {
    files.push({ name, method, size, at, length: data.length });
    at += data.length;
  }
  const plain = new Uint8Array(at);
  for (const [index, { data }] of entries.entries()) plain.set(data, files[index].at);

  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const header = text.encode(JSON.stringify({ manifest, files, iv: b64(iv) }));
  const head = new Uint8Array(4 + header.length);
  new DataView(head.buffer).setUint32(0, header.length);
  head.set(header, 4);
  const sealed = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: head }, await aes(key, 'encrypt'), plain));

  const body = new Uint8Array(head.length + sealed.length);
  body.set(head);
  body.set(sealed, head.length);
  return body;
}

/**
 * Заголовок тела: { manifest, files, iv, start } или ошибка; start — где
 * начинается шифр. Файлы не расшифровываются: ключа у сервера нет.
 */
export function readBody(body) {
  const fail = () => {
    throw new Error('это не пакет плагина');
  };
  if (!(body instanceof Uint8Array) || body.length < 4) fail();
  const length = new DataView(body.buffer, body.byteOffset, body.byteLength).getUint32(0);
  if (length > body.length - 4) fail();
  let header;
  try {
    header = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body.subarray(4, 4 + length)));
  } catch {
    fail();
  }
  const { manifest, files, iv } = header ?? {};
  if (typeof manifest !== 'object' || manifest === null || !Array.isArray(files) || typeof iv !== 'string') fail();
  let ivBytes;
  try {
    ivBytes = unb64(iv);
  } catch {
    fail();
  }
  if (ivBytes.length !== 12) fail();
  const room = body.length - 4 - length - TAG;
  if (room < 0) fail();
  let total = 0;
  for (const file of files) {
    const whole = (value) => Number.isInteger(value) && value >= 0;
    if (typeof file?.name !== 'string' || ![0, 8].includes(file.method) || !whole(file.at) || !whole(file.length)) fail();
    if (!whole(file.size) || file.size > FILE_LIMIT || file.at + file.length > room) fail();
    total += file.size;
  }
  if (total > BODY_LIMIT) throw new Error('плагин больше 25 МБ');
  return { manifest, files, iv: ivBytes, start: 4 + length };
}

/**
 * Файлы тела, расшифрованные ключом плагина [key], — ещё сжатые, как в
 * files заголовка. Это делает телефон; здесь — для mpsp и проверок.
 */
export async function openBody(body, key) {
  const { iv, start } = readBody(body);
  try {
    return new Uint8Array(
      await subtle.decrypt({ name: 'AES-GCM', iv, additionalData: body.subarray(0, start) }, await aes(key, 'decrypt'), body.subarray(start)),
    );
  } catch {
    throw new Error('ключ плагина не подходит');
  }
}

/**
 * Пакет из манифеста и файлов (как makeBody), зашифрованный ключом плагина
 * [key] и подписанный ключом автора [author].
 */
export async function makePackage(manifest, entries, author, key) {
  const body = await makeBody(manifest, entries, key);
  readBody(body);
  return {
    format: 4,
    bot: { id: manifest.id, handle: manifest.handle, name: manifest.name, version: String(manifest.version) },
    author: author.publicKey,
    signature: await sign(author.privateKey, body),
    body: b64(body),
  };
}

/** Что пакет говорит о себе открыто: { id, handle, name, version }. */
export function packageInfo(pkg) {
  if (pkg?.format !== 4 || !pkg.bot) throw new Error('это не пакет плагина — соберите его заново: spectoplay pack');
  return pkg.bot;
}

/**
 * Пакет [pkg] с проверенной подписью автора: { manifest, author, signature,
 * body } или ошибка. Код не расшифровывается — ключа плагина у сервера нет.
 */
export async function openPackage(pkg) {
  if (pkg?.format === 3) throw new Error('пакет старого вида — автору надо собрать его заново: spectoplay pack');
  if (pkg?.format !== 4) throw new Error('это не пакет плагина — соберите его заново: spectoplay pack');
  let body;
  try {
    body = unb64(pkg.body);
  } catch {
    throw new Error('пакет повреждён');
  }
  if (typeof pkg.author !== 'string' || !(await verify(pkg.author, String(pkg.signature), body))) {
    throw new Error('подпись автора не сходится — пакет изменён после подписи');
  }
  const { manifest } = readBody(body);
  const bot = pkg.bot || {};
  if (bot.id !== manifest.id || bot.handle !== manifest.handle || bot.version !== String(manifest.version)) {
    throw new Error('снаружи пакета написан другой плагин, чем внутри');
  }
  return { manifest, author: pkg.author, signature: pkg.signature, body };
}

// --- код телефона --------------------------------------------------------

/**
 * Код, который показывает телефон: `TUBE1.<base64url JSON>` —
 * { k: открытый ключ телефона P-256 (сырой, 65 байт), d: отпечаток устройства }.
 * Без срока: тот же, пока стоит приложение. Поле `s` старых кодов (окно в три
 * часа) не читается.
 */
export function readPhoneCode(code) {
  const match = /^TUBE1\.([A-Za-z0-9_-]+)$/.exec(String(code).trim());
  if (!match) throw new Error('это не код телефона — он начинается с TUBE1.');
  const value = JSON.parse(new TextDecoder().decode(unb64url(match[1])));
  if (typeof value.k !== 'string' || typeof value.d !== 'string') {
    throw new Error('код телефона повреждён');
  }
  return { phoneKey: value.k, device: value.d };
}

export function writePhoneCode({ phoneKey, device }) {
  return 'TUBE1.' + b64url(text.encode(JSON.stringify({ k: phoneKey, d: device })));
}

// --- вшитьё (сервер) -----------------------------------------------------

/**
 * Вшивает пакет под телефон: [opened] — из openPackage, [serverKey] —
 * { kid, privateKey }. Возвращает вшитого бота (объект для JSON.stringify).
 * Тело остаётся зашифрованным ключом плагина: сервер его не раскрывает.
 */
export async function stitch(opened, phoneCode, serverKey, { now = Date.now() } = {}) {
  const phone = readPhoneCode(phoneCode);
  return seal(opened, phone.phoneKey, phone.device, serverKey, now);
}

/** SHA-256 тела в Base64 — как в лицензии (hash). */
export async function bodyHash(body) {
  return b64(await sha256(body));
}

/** Сравнивает версии вида 1.2.3: a новее b. Тот же счёт, что Registry.isNewer в приложении. */
export function isNewer(a, b) {
  const x = a.split('.').map((part) => parseInt(part, 10) || 0);
  const y = b.split('.').map((part) => parseInt(part, 10) || 0);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  }
  return false;
}

/** [opened] — из openPackage: под телефон запечатывается то же тело. */
async function seal(opened, phoneKeyRaw, device, serverKey, now) {
  const { manifest, author, signature, body } = opened;
  const license = JSON.stringify({
    v: 4,
    kid: serverKey.kid,
    bot: manifest.id,
    handle: manifest.handle,
    version: manifest.version,
    author,
    signature,
    hash: await bodyHash(body),
    phone: phoneKeyRaw,
    device,
    at: now,
  });

  return {
    format: 4,
    license,
    licenseSignature: await sign(serverKey.privateKey, text.encode(license)),
    ...(await sealTo(phoneKeyRaw, 'tubebot v1', body, text.encode(license))),
  };
}

/**
 * [bytes], зашифрованные под открытый ключ P-256 [publicRaw]: разовый ключ
 * (ephemeral) → ECDH → HKDF-SHA256 с [info] → AES-256-GCM, [aad] —
 * дополнительные данные. { ephemeral, iv, sealed } в Base64.
 */
async function sealTo(publicRaw, info, bytes, aad) {
  const theirs = await subtle.importKey('raw', unb64(publicRaw), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ephemeral = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const shared = await subtle.deriveBits({ name: 'ECDH', public: theirs }, ephemeral.privateKey, 256);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const sealed = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, await aesKey(shared, info), bytes);
  return { ephemeral: b64(await subtle.exportKey('raw', ephemeral.publicKey)), iv: b64(iv), sealed: b64(sealed) };
}

/**
 * HKDF-SHA256 от общего секрета ECDH: ключ AES-256. С 'tubebot v1' — тот же
 * расчёт в PhoneKey телефона (Android и iPhone). «tubebot» здесь — старое
 * имя инструмента, оставлено: сменить — не откроются уже вшитые боты.
 */
async function aesKey(shared, info = 'tubebot v1') {
  const base = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: text.encode(info) },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Только для проверки: распечатывает вшитого бота закрытым ключом телефона (JWK) — тело. */
export async function unstitchForTest(stitched, phonePrivateJwk) {
  const phone = await subtle.importKey('jwk', phonePrivateJwk, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  const ephemeral = await subtle.importKey('raw', unb64(stitched.ephemeral), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = await subtle.deriveBits({ name: 'ECDH', public: ephemeral }, phone, 256);
  const plain = await subtle.decrypt(
    { name: 'AES-GCM', iv: unb64(stitched.iv), additionalData: text.encode(stitched.license) },
    await aesKey(shared),
    unb64(stitched.sealed),
  );
  return new Uint8Array(plain);
}
