// SamuLauncher - leitor/extrator de ZIP assíncrono e leve.
// Usado por modpacks (.mrpack / .zip) sem dependências externas: lê o diretório
// central, extrai entradas em streaming e limita caminhos/tamanhos por segurança.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const zlib = require('zlib');
const { pipeline } = require('stream/promises');

const EOCD = 0x06054b50;
const CDIR = 0x02014b50;
const LOCAL = 0x04034b50;
const MAX_ENTRIES = 30000;
const MAX_JSON = 24 * 1024 * 1024;

function abortError() {
  const e = new Error('Download cancelado.');
  e.aborted = true;
  return e;
}

async function readAt(handle, position, length) {
  const buf = Buffer.alloc(length);
  const { bytesRead } = await handle.read(buf, 0, length, position);
  return buf.subarray(0, bytesRead);
}

function cleanSegment(seg) {
  const cleaned = String(seg || '')
    .replace(/[<>:"|?*\u0000-\u001f]/g, '_')
    .replace(/[. ]+$/g, '');
  return cleaned === '' ? '_' : cleaned;
}

/** Junta um caminho relativo do ZIP sem permitir escapar da pasta de destino. */
function safeJoin(base, rel) {
  const raw = String(rel || '').replace(/\\/g, '/');
  if (!raw || raw.startsWith('/') || /^[a-zA-Z]:/.test(raw)) return null;
  const parts = raw.split('/').filter(p => p && p !== '.');
  if (!parts.length || parts.includes('..')) return null;
  const dest = path.resolve(base, ...parts.map(cleanSegment));
  const check = path.relative(path.resolve(base), dest);
  if (check.startsWith('..') || path.isAbsolute(check)) return null;
  return dest;
}

/** Lê o diretório central do ZIP. Retorna [{ name, method, flags, compSize, size, localOffset }]. */
async function readCentralDirectory(file) {
  const handle = await fsp.open(file, 'r');
  try {
    const stat = await handle.stat();
    if (stat.size < 22) throw new Error('ZIP inválido: arquivo muito pequeno.');
    const tailLen = Math.min(stat.size, 22 + 65535);
    const tail = await readAt(handle, stat.size - tailLen, tailLen);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) !== EOCD) continue;
      const commentLen = tail.readUInt16LE(i + 20);
      if (i + 22 + commentLen <= tail.length) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('ZIP inválido: diretório central não encontrado.');
    const total = tail.readUInt16LE(eocd + 10);
    const cdSize = tail.readUInt32LE(eocd + 12);
    const cdOffset = tail.readUInt32LE(eocd + 16);
    if (total === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
      throw new Error('ZIP64 não é suportado para modpacks.');
    }
    if (!total || cdSize > 128 * 1024 * 1024) throw new Error('ZIP inválido: diretório central vazio ou grande demais.');
    const cd = await readAt(handle, cdOffset, cdSize);
    const entries = [];
    let p = 0;
    for (let i = 0; i < total; i++) {
      if (p + 46 > cd.length || cd.readUInt32LE(p) !== CDIR) break;
      if (entries.length >= MAX_ENTRIES) throw new Error('ZIP grande demais: entradas demais.');
      const flags = cd.readUInt16LE(p + 8);
      const method = cd.readUInt16LE(p + 10);
      const compSize = cd.readUInt32LE(p + 20);
      const size = cd.readUInt32LE(p + 24);
      const nameLen = cd.readUInt16LE(p + 28);
      const extraLen = cd.readUInt16LE(p + 30);
      const commentLen = cd.readUInt16LE(p + 32);
      const localOffset = cd.readUInt32LE(p + 42);
      if (p + 46 + nameLen > cd.length) break;
      const name = cd.subarray(p + 46, p + 46 + nameLen).toString(flags & 0x0800 ? 'utf8' : 'latin1');
      entries.push({ name: name.replace(/\\/g, '/'), method, flags, compSize, size, localOffset });
      p += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
  } finally {
    await handle.close();
  }
}

async function openEntryStream(zipPath, entry, signal) {
  if (signal && signal.aborted) throw abortError();
  if (entry.flags & 0x1) throw new Error('ZIP protegido por senha não é suportado.');
  if (entry.method !== 0 && entry.method !== 8) {
    throw new Error(`Compressão ZIP não suportada (método ${entry.method}).`);
  }
  const handle = await fsp.open(zipPath, 'r');
  let start;
  try {
    const header = await readAt(handle, entry.localOffset, 30);
    if (header.length < 30 || header.readUInt32LE(0) !== LOCAL) throw new Error('ZIP inválido: cabeçalho local.');
    const nameLen = header.readUInt16LE(26);
    const extraLen = header.readUInt16LE(28);
    start = entry.localOffset + 30 + nameLen + extraLen;
  } finally {
    await handle.close();
  }
  const end = start + entry.compSize - 1;
  const source = fs.createReadStream(zipPath, end >= start ? { start, end } : { start });
  if (entry.method === 8) {
    const inflate = zlib.createInflateRaw();
    source.on('error', (err) => inflate.destroy(err));
    if (signal) {
      const onAbort = () => { source.destroy(abortError()); inflate.destroy(abortError()); };
      signal.addEventListener('abort', onAbort, { once: true });
      inflate.on('close', () => signal.removeEventListener('abort', onAbort));
    }
    return source.pipe(inflate);
  }
  if (signal) {
    const onAbort = () => source.destroy(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    source.on('close', () => signal.removeEventListener('abort', onAbort));
  }
  return source;
}

/** Lê uma entrada do ZIP para Buffer (com limite de tamanho). */
async function readZipEntry(zipPath, wanted, { signal, maxBytes = MAX_JSON } = {}) {
  const entries = await readCentralDirectory(zipPath);
  const wantedName = String(wanted || '').toLowerCase();
  const entry = entries.find(e => e.name.toLowerCase() === wantedName)
    || entries.find(e => path.posix.basename(e.name).toLowerCase() === path.posix.basename(wantedName));
  if (!entry) return null;
  if (entry.size > maxBytes) throw new Error('Arquivo interno do modpack é grande demais.');
  const chunks = [];
  let total = 0;
  const stream = await openEntryStream(zipPath, entry, signal);
  for await (const chunk of stream) {
    total += chunk.length;
    if (total > maxBytes) { stream.destroy(); throw new Error('Arquivo interno do modpack é grande demais.'); }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readZipJson(zipPath, wanted, opts) {
  const buf = await readZipEntry(zipPath, wanted, opts);
  if (!buf) return null;
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    throw new Error(`JSON inválido dentro do modpack: ${wanted}`);
  }
}

/**
 * Extrai entradas do ZIP em streaming.
 * include(entry) => boolean decide o que extrair; mapName(entry) => caminho relativo final.
 */
async function extractZip(zipPath, destDir, {
  include = () => true,
  mapName = (e) => e.name,
  overwrite = true,
  signal,
  onEntry = null,
  maxTotalBytes = 2 * 1024 * 1024 * 1024
} = {}) {
  const entries = await readCentralDirectory(zipPath);
  let done = 0;
  let total = 0;
  let totalBytes = 0;
  for (const entry of entries) {
    if (entry.name.endsWith('/')) continue;
    if (!include(entry)) continue;
    total++;
    totalBytes += Number(entry.size) || 0;
    if (totalBytes > maxTotalBytes) throw new Error('Conteúdo descompactado grande demais no modpack.');
  }
  for (const entry of entries) {
    if (signal && signal.aborted) throw abortError();
    if (entry.name.endsWith('/')) continue;
    if (!include(entry)) continue;
    const rel = mapName(entry);
    const dest = safeJoin(destDir, rel);
    done++;
    if (!dest) continue;
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    if (!overwrite) {
      try { await fsp.access(dest); continue; } catch { /* não existe */ }
    }
    const stream = await openEntryStream(zipPath, entry, signal);
    const writer = fs.createWriteStream(dest);
    await (signal ? pipeline(stream, writer, { signal }) : pipeline(stream, writer));
    if (onEntry) onEntry(entry, done, total);
  }
  return { total };
}

async function listZipEntries(zipPath) {
  return (await readCentralDirectory(zipPath)).map(e => ({ name: e.name, size: e.size }));
}

module.exports = { readCentralDirectory, readZipEntry, readZipJson, extractZip, listZipEntries, safeJoin };
