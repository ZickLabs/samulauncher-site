// SamuLauncher - instalador: client.jar, libraries, natives, assets e logging de QUALQUER versão
// (vanilla ou loader). Idempotente: só baixa o que falta.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const net = require('./download');
const { resolveLibraryFiles } = require('./libs');
const { extractNatives } = require('./zip');

const ASSETS_BASE = 'https://resources.download.minecraft.net';

async function fileOk(file, size) {
  try {
    const st = await fsp.stat(file);
    return size ? st.size === size : st.size > 0;
  } catch { return false; }
}

class Installer {
  constructor(root, versions, progress) {
    this.root = root;
    this.versions = versions;
    this.progress = progress || (() => {});
    this.versionsDir = path.join(root, 'versions');
    this.librariesDir = path.join(root, 'libraries');
    this.assetsDir = path.join(root, 'assets');
    this.nativesDir = path.join(root, 'natives');
    this.range = [0, 100];
    this._last = { t: 0, pct: -1 };
  }

  /** executa fn com a barra de progresso confinada a [lo, hi] */
  async withRange(lo, hi, fn) {
    const prev = this.range;
    this.range = [lo, hi];
    try { return await fn(); } finally { this.range = prev; }
  }

  emit(stage, pct, detail, force) {
    const [lo, hi] = this.range;
    const abs = Math.max(0, Math.min(100, Math.round(lo + (hi - lo) * (pct / 100))));
    const now = Date.now();
    if (!force && abs === this._last.pct && now - this._last.t < 200) return;
    if (!force && now - this._last.t < 100 && abs !== 100) return;
    this._last = { t: now, pct: abs };
    this.progress({ stage, pct: abs, detail: detail || '' });
  }

  clientJarPath(v) {
    const jarId = v.jar || v.id;
    return path.join(this.versionsDir, jarId, `${jarId}.jar`);
  }

  /** Instala (ou completa) uma versão vanilla pelo id. */
  async installVanilla(id) {
    await this.versions.ensureVanillaRaw(id);
    return this.ensureReady(id);
  }

  /** Garante TUDO que a versão precisa para rodar. Retorna a versão resolvida. */
  async ensureReady(id) {
    const v = await this.versions.resolve(id);
    if (!v.downloads || !v.downloads.client) {
      throw new Error(`A versão "${id}" não tem informações de download do client (instalação antiga/corrompida). Remova e instale de novo.`);
    }

    // 1) client.jar da versão vanilla de origem (+ cópia com o nome do loader)
    await this.withRange(0, 8, () => this.ensureClientJar(v));

    // 2) libraries
    const files = resolveLibraryFiles(v);
    await this.withRange(8, 35, () => this.ensureLibraries(files, v));

    // 3) logging (log4j config)
    await this.ensureLogging(v);

    // 4) assets
    await this.withRange(35, 95, () => this.ensureAssets(v));

    // 5) natives
    await this.withRange(95, 100, () => this.ensureNatives(v, files));

    this.emit('done', 100, 'Versão pronta para jogar', true);
    return v;
  }

  async ensureClientJar(v) {
    const c = v.downloads.client;
    const rootJar = path.join(this.versionsDir, v.rootId, `${v.rootId}.jar`);
    if (!(await fileOk(rootJar, c.size))) {
      this.emit('client', 0, `Baixando Minecraft ${v.rootId} (${net.humanSize(c.size || 0)})...`, true);
      await net.downloadFile(c.url, rootJar, c.sha1, (r, t) =>
        this.emit('client', 100 * r / (t || c.size || r), `Minecraft ${v.rootId}: ${net.humanSize(r)}`));
    }
    // Forge/NeoForge/Fabric: o launcher oficial usa um client.jar com o nome da versão do loader
    // (o -DignoreList do Forge referencia "${version_name}.jar"), então copiamos o vanilla para lá.
    const mine = this.clientJarPath(v);
    if (mine !== rootJar && !(await fileOk(mine, c.size))) {
      await fsp.mkdir(path.dirname(mine), { recursive: true });
      await fsp.copyFile(rootJar, mine);
    }
  }

  async ensureLibraries(files, v) {
    const tasks = [];
    const seen = new Set();
    const missingGenerated = [];
    for (const f of [...files.classpath, ...files.natives]) {
      const dest = path.join(this.librariesDir, ...f.rel.split('/'));
      if (seen.has(dest)) continue;
      seen.add(dest);
      if (await fileOk(dest, f.size)) continue;
      if (f.generated) { missingGenerated.push(f.rel); continue; }
      tasks.push({ url: f.url, dest, sha1: f.sha1, size: f.size });
    }
    if (tasks.length) {
      this.emit('libraries', 0, `Baixando ${tasks.length} bibliotecas...`, true);
      await net.downloadAll(tasks, {
        concurrency: 10,
        onProgress: ({ done, total }) => this.emit('libraries', 100 * done / total, `Bibliotecas ${done}/${total}`)
      });
    }
    if (missingGenerated.length) {
      // arquivos que o instalador do Forge/NeoForge gera localmente; sem eles o loader não sobe
      this.progress({ stage: 'aviso', pct: this.range[0], detail: `Faltam arquivos gerados pelo instalador do loader: ${missingGenerated.slice(0, 2).join(', ')}. Reinstale o loader.` });
    }
  }

  async ensureLogging(v) {
    const lc = v.logging && v.logging.client;
    if (!lc || !lc.file || !lc.file.url) return;
    const dest = path.join(this.assetsDir, 'log_configs', lc.file.id);
    if (await fileOk(dest, lc.file.size)) return;
    try { await net.downloadFile(lc.file.url, dest, lc.file.sha1); } catch { /* não é crítico */ }
  }

  async ensureAssets(v) {
    const idx = v.assetIndex;
    if (!idx) return;
    const destIdx = path.join(this.assetsDir, 'indexes', `${idx.id}.json`);
    let indexData = null;
    try { indexData = JSON.parse(await fsp.readFile(destIdx, 'utf8')); } catch { /* baixar */ }
    if (!indexData) {
      this.emit('assets', 0, `Baixando índice de assets ${idx.id}...`, true);
      await net.downloadFile(idx.url, destIdx, idx.sha1);
      indexData = JSON.parse(await fsp.readFile(destIdx, 'utf8'));
    }
    const objects = indexData.objects || {};
    const tasks = [];
    for (const obj of Object.values(objects)) {
      const hash = obj.hash;
      const dest = path.join(this.assetsDir, 'objects', hash.slice(0, 2), hash);
      if (await fileOk(dest, obj.size)) continue;
      tasks.push({ url: `${ASSETS_BASE}/${hash.slice(0, 2)}/${hash}`, dest, sha1: hash, size: obj.size });
    }
    if (tasks.length) {
      this.emit('assets', 0, `Baixando ${tasks.length} assets...`, true);
      await net.downloadAll(tasks, {
        concurrency: 16,
        onProgress: ({ done, total }) => this.emit('assets', 100 * done / total, `Assets ${done}/${total}`)
      });
    }
    // versões antigas (index "legacy"/"pre-1.6") leem os sons de assets/virtual/<id>/<nome>
    if (indexData.virtual || indexData.map_to_resources) {
      const base = indexData.map_to_resources ? path.join(this.root, 'game', 'resources') : path.join(this.assetsDir, 'virtual', idx.id);
      for (const [name, obj] of Object.entries(objects)) {
        const target = path.join(base, ...name.split('/'));
        if (await fileOk(target, obj.size)) continue;
        await fsp.mkdir(path.dirname(target), { recursive: true });
        await fsp.copyFile(path.join(this.assetsDir, 'objects', obj.hash.slice(0, 2), obj.hash), target);
      }
    }
  }

  nativesPathFor(v) { return path.join(this.nativesDir, v.id); }

  /** Extrai os natives (formato antigo). Retorna a pasta usada em -Djava.library.path. */
  async ensureNatives(v, files) {
    files = files || resolveLibraryFiles(v);
    const dir = this.nativesPathFor(v);
    const marker = path.join(dir, '.samuok');
    const signature = files.natives.map(n => n.rel).sort().join('|');
    try {
      if ((await fsp.readFile(marker, 'utf8')) === signature) return dir;
    } catch { /* extrair */ }
    await fsp.rm(dir, { recursive: true, force: true });
    await fsp.mkdir(dir, { recursive: true });
    for (const n of files.natives) {
      const jar = path.join(this.librariesDir, ...n.rel.split('/'));
      if (!fs.existsSync(jar)) continue;
      await extractNatives(jar, dir, n.exclude);
    }
    await fsp.writeFile(marker, signature);
    return dir;
  }
}

module.exports = { Installer };
