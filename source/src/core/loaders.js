// SamuLauncher - mod loaders: Fabric, Forge e NeoForge
//
//  Fabric   -> baixa o perfil oficial (meta.fabricmc.net .../profile/json), que usa inheritsFrom.
//  Forge    -> baixa o instalador OFICIAL e roda "java -jar installer.jar --installClient <pasta>".
//  NeoForge -> idem (mesma CLI). Rodar o instalador oficial é o que garante que funciona em
//              qualquer versão (patch do client, processors, libs...), sem reimplementar nada.
//
// Todos terminam em versions/<id>/<id>.json (formato oficial da Mojang com inheritsFrom), que o
// VersionManager/GameLauncher entendem exatamente como o launcher oficial.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { spawn } = require('child_process');
const net = require('./download');
const { readZipEntry } = require('./zip');

const FABRIC_META = 'https://meta.fabricmc.net/v2';
const QUILT_META = 'https://meta.quiltmc.org/v3';
const FORGE_MAVEN = 'https://maven.minecraftforge.net/net/minecraftforge/forge';
const FORGE_PROMOS = 'https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json';
const NEO_MAVEN = 'https://maven.neoforged.net/releases/net/neoforged';
const NEO_API = 'https://maven.neoforged.net/api/maven/versions/releases/net/neoforged';

const MAX_LIST = 25;

// ---------- utilidades de versão ----------

/** compara "47.4.10" com "47.4.9" etc. (numérico, parte a parte). >0 se a > b */
function compareVersions(a, b) {
  const pa = String(a).split(/[.\-+_]/).map(x => (/^\d+$/.test(x) ? Number(x) : -1));
  const pb = String(b).split(/[.\-+_]/).map(x => (/^\d+$/.test(x) ? Number(x) : -1));
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] === undefined ? -2 : pa[i], y = pb[i] === undefined ? -2 : pb[i];
    if (x !== y) return x - y;
  }
  return 0;
}

/**
 * Prefixo de versões do NeoForge para uma versão do Minecraft.
 *  1.20.4 -> "20.4."   1.21 -> "21.0."   1.21.1 -> "21.1."
 *  26.1 -> "26.1.0."   26.1.2 -> "26.1.2."  (versionamento novo do Minecraft)
 */
function neoPrefix(mc) {
  const p = String(mc).split('.');
  if (p[0] === '1') return `${p[1]}.${p[2] || '0'}.`;
  return `${p[0]}.${p[1] || '0'}.${p[2] || '0'}.`;
}

const isPre = (v) => /-(alpha|beta|rc|pre|snapshot)/i.test(v);

// ---------- listagens ----------

async function listFabricVersions(mc) {
  const arr = await net.fetchJson(`${FABRIC_META}/versions/loader/${encodeURIComponent(mc)}`);
  const out = arr.map(e => ({
    version: e.loader.version,
    label: e.loader.version,
    stable: Boolean(e.loader.stable)
  }));
  let firstStable = true;
  return out.slice(0, MAX_LIST).map(e => {
    let tag = e.stable ? 'estável' : 'instável';
    if (e.stable && firstStable) { tag = 'recomendada'; firstStable = false; }
    return { version: e.version, label: e.label, tag };
  });
}

async function listQuiltVersions(mc) {
  const arr = await net.fetchJson(`${QUILT_META}/versions/loader/${encodeURIComponent(mc)}`);
  const out = arr.map(e => ({
    version: e.loader.version,
    stable: !isPre(e.loader.version)
  }));
  out.sort((a, b) => compareVersions(b.version, a.version));
  const stable = out.filter(e => e.stable);
  const use = (stable.length ? stable : out).slice(0, MAX_LIST);
  return use.map((e, i) => ({
    version: e.version,
    label: e.version,
    tag: e.stable ? (i === 0 ? 'recomendada' : 'estável') : (i === 0 ? 'mais recente (beta)' : 'beta')
  }));
}

async function listForgeVersions(mc) {
  let all = [];
  try {
    const xml = (await net.fetchBuffer(`${FORGE_MAVEN}/maven-metadata.xml`)).toString('utf8');
    all = [...xml.matchAll(/<version>([^<]+)<\/version>/g)].map(m => m[1]);
  } catch { /* cai para o promotions abaixo */ }

  let promos = {};
  try { promos = (await net.fetchJson(FORGE_PROMOS)).promos || {}; } catch { /* sem tags */ }

  let mine = all.filter(v => v.startsWith(mc + '-'));
  if (!mine.length) {
    // fallback: só o que aparece no promotions_slim
    for (const k of [`${mc}-recommended`, `${mc}-latest`]) if (promos[k]) mine.push(`${mc}-${promos[k]}`);
    mine = [...new Set(mine)];
  }
  mine.sort((a, b) => compareVersions(b.slice(mc.length + 1), a.slice(mc.length + 1)));

  return mine.slice(0, MAX_LIST).map(full => {
    let label = full.slice(mc.length + 1);
    if (label.endsWith('-' + mc)) label = label.slice(0, -(mc.length + 1)); // 1.7.10-10.13.4.1614-1.7.10
    const short = label;
    let tag = '';
    if (promos[`${mc}-recommended`] === short) tag = 'recomendada';
    else if (promos[`${mc}-latest`] === short) tag = 'mais recente';
    return { version: full, label, tag };
  });
}

async function listNeoForgeVersions(mc) {
  // NeoForge 1.20.1 era um fork do Forge, publicado como net.neoforged:forge:1.20.1-47.1.x
  if (mc === '1.20.1') {
    const j = await net.fetchJson(`${NEO_API}/forge`);
    const vs = (j.versions || []).filter(v => v.startsWith('1.20.1-')).sort((a, b) => compareVersions(b, a));
    return vs.slice(0, MAX_LIST).map((v, i) => ({ version: v, label: v.slice(7), tag: i === 0 ? 'mais recente' : '' }));
  }
  const j = await net.fetchJson(`${NEO_API}/neoforge`);
  const prefix = neoPrefix(mc);
  let vs = (j.versions || []).filter(v => v.startsWith(prefix));
  const stable = vs.filter(v => !isPre(v));
  const usingBeta = stable.length === 0;
  if (!usingBeta) vs = stable;
  vs.sort((a, b) => compareVersions(b, a));
  return vs.slice(0, MAX_LIST).map((v, i) => ({
    version: v, label: v,
    tag: isPre(v) ? 'beta' : (i === 0 ? 'mais recente' : 'estável')
  }));
}

// ---------- instalador oficial (Forge / NeoForge) ----------

/** descobre o id de versão que o instalador vai criar (lendo de dentro do .jar) */
async function installerVersionId(jar) {
  try {
    const ip = await readZipEntry(jar, 'install_profile.json');
    const prof = ip ? JSON.parse(ip.toString('utf8')) : null;
    const vj = await readZipEntry(jar, 'version.json');
    if (vj) { const id = JSON.parse(vj.toString('utf8')).id; if (id) return id; }
    if (prof) return (prof.versionInfo && prof.versionInfo.id) || (prof.install && prof.install.target) || prof.version || null;
  } catch { /* usa o fallback por diff de pastas */ }
  return null;
}

class LoaderManager {
  /**
   * @param {object} deps { root, versions, installer, java, progress, log }
   */
  constructor({ root, versions, installer, java, progress, log }) {
    this.root = root;
    this.versions = versions;
    this.installer = installer;
    this.java = java;
    this.progress = progress || (() => {});
    this.log = log || (() => {});
    this.cacheDir = path.join(root, 'cache', 'installers');
  }

  emit(stage, pct, detail) { this.installer.emit(stage, pct, detail, true); }

  async list(loader, mc) {
    if (loader === 'fabric') return listFabricVersions(mc);
    if (loader === 'quilt') return listQuiltVersions(mc);
    if (loader === 'forge') return listForgeVersions(mc);
    if (loader === 'neoforge') return listNeoForgeVersions(mc);
    throw new Error('Loader desconhecido: ' + loader);
  }

  /** @returns {Promise<{id:string}>} id da versão criada */
  async install(loader, mc, loaderVersion) {
    if (!/^[\w.\-]+$/.test(mc || '')) throw new Error('Versão do Minecraft inválida');
    if (loader === 'fabric') return this.installFabric(mc, loaderVersion);
    if (loader === 'quilt') return this.installQuilt(mc, loaderVersion);
    if (loader === 'forge' || loader === 'neoforge') return this.installWithInstaller(loader, mc, loaderVersion);
    throw new Error('Loader desconhecido: ' + loader);
  }

  // ---------------- Fabric ----------------
  async installFabric(mc, loaderVersion) {
    const inst = this.installer;
    this.emit('fabric', 1, `Consultando Fabric para ${mc}...`);
    let lv = loaderVersion;
    if (!lv || lv === 'stable') {
      const list = await listFabricVersions(mc);
      if (!list.length) throw new Error(`O Fabric não tem loader disponível para o Minecraft ${mc}`);
      lv = (list.find(x => x.tag === 'recomendada') || list[0]).version;
    }
    const url = `${FABRIC_META}/versions/loader/${encodeURIComponent(mc)}/${encodeURIComponent(lv)}/profile/json`;
    const text = (await net.fetchBuffer(url)).toString('utf8');
    const json = JSON.parse(text);
    if (!json.id || !json.inheritsFrom) throw new Error('Perfil do Fabric em formato inesperado');

    await inst.withRange(0, 100, async () => {
      await this.versions.ensureVanillaRaw(json.inheritsFrom);
      await this.versions.writeRaw(json.id, text);
      await inst.withRange(5, 100, () => inst.ensureReady(json.id));
    });
    return { id: json.id };
  }

  // ---------------- Quilt ----------------
  async installQuilt(mc, loaderVersion) {
    const inst = this.installer;
    this.emit('quilt', 1, `Consultando Quilt para ${mc}...`);
    let lv = loaderVersion;
    if (!lv || lv === 'stable') {
      const list = await listQuiltVersions(mc);
      if (!list.length) throw new Error(`O Quilt não tem loader disponível para o Minecraft ${mc}`);
      lv = (list.find(x => x.tag === 'recomendada') || list[0]).version;
    }
    if (!/^[\w.\-+]+$/.test(lv)) throw new Error('Versão do loader inválida');
    const url = `${QUILT_META}/versions/loader/${encodeURIComponent(mc)}/${encodeURIComponent(lv)}/profile/json`;
    const text = (await net.fetchBuffer(url)).toString('utf8');
    const json = JSON.parse(text);
    if (!json.id || !json.inheritsFrom) throw new Error('Perfil do Quilt em formato inesperado');

    await inst.withRange(0, 100, async () => {
      await this.versions.ensureVanillaRaw(json.inheritsFrom);
      await this.versions.writeRaw(json.id, text);
      await inst.withRange(5, 100, () => inst.ensureReady(json.id));
    });
    return { id: json.id };
  }

  // ---------------- Forge / NeoForge ----------------
  installerUrl(loader, mc, full) {
    if (loader === 'forge') return `${FORGE_MAVEN}/${full}/forge-${full}-installer.jar`;
    if (mc === '1.20.1') return `${NEO_MAVEN}/forge/${full}/forge-${full}-installer.jar`;
    return `${NEO_MAVEN}/neoforge/${full}/neoforge-${full}-installer.jar`;
  }

  async installWithInstaller(loader, mc, full) {
    const inst = this.installer;
    const pretty = loader === 'forge' ? 'Forge' : 'NeoForge';
    if (!full) {
      const list = await this.list(loader, mc);
      if (!list.length) throw new Error(`${pretty} não tem versão disponível para o Minecraft ${mc}`);
      full = (list.find(x => x.tag === 'recomendada') || list[0]).version;
    }
    if (!/^[\w.\-+]+$/.test(full)) throw new Error('Versão do loader inválida');

    // 1) Minecraft vanilla (JSON original + client + libs + assets) — o instalador precisa dele
    this.emit(loader, 1, `Preparando Minecraft ${mc}...`);
    await this.versions.refreshVanillaRaw(mc);
    const vanilla = await inst.withRange(0, 45, () => inst.ensureReady(mc));

    // 2) Java para rodar o instalador (mesmo do jogo: 8 / 17 / 21 / 25)
    const javaExe = await this.java.ensureForMajor(vanilla.javaMajor);

    // 3) baixa o instalador oficial
    await fsp.mkdir(this.cacheDir, { recursive: true });
    const jar = path.join(this.cacheDir, `${loader}-${full}-installer.jar`);
    if (!fs.existsSync(jar) || fs.statSync(jar).size < 10000) {
      this.emit(loader, 46, `Baixando instalador do ${pretty} ${full}...`);
      await net.downloadFile(this.installerUrl(loader, mc, full), jar);
    }

    // 4) descobre o id que vai ser criado e prepara a pasta alvo
    const before = new Set((await this.versions.listLocal()).map(v => v.id));
    const expectedId = await installerVersionId(jar);
    await this.ensureLauncherProfiles();

    // 5) executa o instalador oficial em modo headless
    this.emit(loader, 50, `Executando instalador do ${pretty} (pode levar alguns minutos)...`);
    await this.runInstaller(javaExe, jar, loader);

    // 6) localiza a versão criada
    let newId = expectedId;
    if (!newId || !(await this.versions.readRaw(newId))) {
      const after = await this.versions.listLocal();
      const created = after.filter(v => !before.has(v.id) && v.baseGame === mc);
      newId = created.length ? created[created.length - 1].id : null;
    }
    if (!newId || !(await this.versions.readRaw(newId))) {
      throw new Error(`O instalador do ${pretty} terminou, mas a versão não foi criada. Veja o Console para detalhes.`);
    }

    // 7) completa o que faltar (libs, cópia do client.jar com o nome do loader)
    this.emit(loader, 90, 'Finalizando...');
    await inst.withRange(90, 100, () => inst.ensureReady(newId));
    return { id: newId };
  }

  /** O instalador do Forge/NeoForge exige um launcher_profiles.json na pasta alvo. */
  async ensureLauncherProfiles() {
    const p = path.join(this.root, 'launcher_profiles.json');
    if (fs.existsSync(p)) return;
    await fsp.writeFile(p, JSON.stringify({ profiles: {}, settings: {}, version: 3 }, null, 2));
  }

  runInstaller(javaExe, jar, loader) {
    return new Promise((resolve, reject) => {
      const tail = [];
      let lines = 0;
      const child = spawn(javaExe, ['-Djava.awt.headless=true', '-jar', jar, '--installClient', this.root], {
        cwd: this.cacheDir,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      const timer = setTimeout(() => { child.kill(); }, 25 * 60 * 1000);
      const onData = (d) => {
        for (const raw of String(d).split(/\r?\n/)) {
          const line = raw.trim();
          if (!line) continue;
          tail.push(line);
          if (tail.length > 40) tail.shift();
          lines++;
          this.log(`[${loader}] ${line}`);
          // barra "viva": sobe devagar de 50 a 88 conforme o instalador imprime linhas
          this.emit(loader, Math.min(88, 50 + Math.floor(lines / 6)), line.slice(0, 90));
        }
      };
      child.stdout.on('data', onData);
      child.stderr.on('data', onData);
      child.on('error', (err) => { clearTimeout(timer); reject(new Error('Não foi possível executar o Java: ' + err.message)); });
      child.on('exit', (code, sig) => {
        clearTimeout(timer);
        if (code === 0) return resolve();
        const why = sig ? `interrompido (${sig})` : `código ${code}`;
        reject(new Error(`O instalador do ${loader === 'forge' ? 'Forge' : 'NeoForge'} falhou (${why}).\n${tail.slice(-8).join('\n')}`));
      });
    });
  }
}

module.exports = { LoaderManager, compareVersions, neoPrefix, listForgeVersions, listNeoForgeVersions, listFabricVersions, listQuiltVersions };
