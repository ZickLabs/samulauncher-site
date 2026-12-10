// SamuLauncher - rede: download em streaming com sha1, mirrors, retry e progresso
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const https = require('https');
const { pipeline } = require('stream/promises');

const UA = 'SamuLauncher/1.1 (+minecraft launcher)';

function httpError(code, url) {
  const e = new Error(`HTTP ${code} em ${url}`);
  e.statusCode = code;
  return e;
}

function abortError() {
  const e = new Error('Download cancelado.');
  e.aborted = true;
  return e;
}

/** Abre a resposta HTTP seguindo redirects. Resolve com o IncomingMessage (status 200). */
function openStream(url, redirects = 6, signal) {
  if (signal && signal.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    let settled = false;
    let req = null;
    const cleanup = () => {
      if (signal) { try { signal.removeEventListener('abort', onAbort); } catch { /* ignora */ } }
    };
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn(value);
    };
    const onAbort = () => {
      if (req) req.destroy(abortError());
      finish(reject, abortError());
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    const mod = String(url).startsWith('https:') ? https : http;
    req = mod.get(url, { headers: { 'User-Agent': UA, 'Accept': '*/*' }, timeout: 30000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (redirects <= 0) return finish(reject, new Error('redirecionamentos demais em ' + url));
        return openStream(new URL(res.headers.location, url).toString(), redirects - 1, signal).then(
          r => finish(resolve, r),
          e => finish(reject, e)
        );
      }
      if (res.statusCode !== 200) { res.resume(); return finish(reject, httpError(res.statusCode, url)); }
      finish(resolve, res);
    });
    req.on('timeout', () => req.destroy(new Error('timeout em ' + url)));
    req.on('error', (err) => finish(reject, signal && signal.aborted ? abortError() : err));
  });
}

async function fetchBuffer(url, tries = 3, signal) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    if (signal && signal.aborted) throw abortError();
    try {
      const res = await openStream(url, 6, signal);
      const chunks = [];
      for await (const c of res) {
        if (signal && signal.aborted) { res.destroy(); throw abortError(); }
        chunks.push(c);
      }
      return Buffer.concat(chunks);
    } catch (err) {
      if ((signal && signal.aborted) || err.aborted) throw abortError();
      lastErr = err;
      if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500 && err.statusCode !== 429) break; // 404 etc: não adianta repetir
      await new Promise(r => setTimeout(r, 600 * (i + 1)));
    }
  }
  throw lastErr;
}

async function fetchJson(url) {
  return JSON.parse((await fetchBuffer(url)).toString('utf8'));
}

function sha1(buf) {
  return crypto.createHash('sha1').update(buf).digest('hex');
}

async function sha1File(file) {
  const h = crypto.createHash('sha1');
  for await (const c of fs.createReadStream(file)) h.update(c);
  return h.digest('hex');
}

function humanSize(n) {
  if (n >= 1024 * 1024 * 1024) return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
  if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
  if (n >= 1024) return (n / 1024).toFixed(0) + ' KB';
  return n + ' B';
}

async function downloadOnce(url, dest, expectedSha1, onProgress, signal) {
  const tmp = dest + '.samutmp';
  try {
    const res = await openStream(url, 6, signal);
    const total = Number(res.headers['content-length']) || 0;
    const hash = crypto.createHash('sha1');
    let got = 0;
    res.on('data', (c) => {
      hash.update(c);
      got += c.length;
      if (onProgress) onProgress(got, total);
    });
    await (signal ? pipeline(res, fs.createWriteStream(tmp), { signal }) : pipeline(res, fs.createWriteStream(tmp)));
    if (signal && signal.aborted) throw abortError();
    if (expectedSha1) {
      const have = hash.digest('hex');
      if (have !== String(expectedSha1).toLowerCase()) {
        throw new Error(`sha1 divergente em ${url}: esperado ${expectedSha1}, obtido ${have}`);
      }
    }
    await fsp.rename(tmp, dest);
  } catch (err) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw (signal && signal.aborted) ? abortError() : err;
  }
}

/**
 * Baixa para dest. `url` pode ser string ou array (mirrors, tentados em ordem).
 * onProgress(receivedBytes, totalBytes)
 * opts.signal: AbortSignal para cancelamento.
 */
async function downloadFile(url, dest, expectedSha1, onProgress, tries = 3, opts = {}) {
  const signal = opts && opts.signal;
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  const urls = Array.isArray(url) ? url : [url];
  let lastErr;
  const rounds = urls.length > 1 ? Math.min(2, tries) : tries;
  for (let round = 0; round < rounds; round++) {
    if (signal && signal.aborted) throw abortError();
    for (const u of urls) {
      if (signal && signal.aborted) throw abortError();
      try {
        await downloadOnce(u, dest, expectedSha1, onProgress, signal);
        return dest;
      } catch (err) {
        if ((signal && signal.aborted) || err.aborted) throw abortError();
        lastErr = err;
      }
    }
    await new Promise(r => setTimeout(r, 700 * (round + 1)));
  }
  throw lastErr;
}

/**
 * Baixa vários arquivos em paralelo.
 * task: { url, dest, sha1?, size? }.  onProgress({ done, total, bytes })
 * Se alguma falhar (após retries), lança um erro listando as primeiras.
 */
async function downloadAll(tasks, { concurrency = 8, onProgress, signal } = {}) {
  let idx = 0, done = 0, bytes = 0;
  const failures = [];
  const worker = async () => {
    while (idx < tasks.length) {
      if (signal && signal.aborted) throw abortError();
      const t = tasks[idx++];
      try {
        await downloadFile(t.url, t.dest, t.sha1, undefined, 3, { signal });
        bytes += t.size || 0;
      } catch (err) {
        if ((signal && signal.aborted) || err.aborted) throw abortError();
        failures.push(`${path.basename(t.dest)}: ${err.message}`);
      }
      done++;
      if (onProgress) onProgress({ done, total: tasks.length, bytes });
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, worker));
  if (signal && signal.aborted) throw abortError();
  if (failures.length) {
    throw new Error(`${failures.length} download(s) falharam: ${failures.slice(0, 3).join(' | ')}`);
  }
}

module.exports = { fetchBuffer, fetchJson, downloadFile, downloadAll, sha1, sha1File, humanSize };
