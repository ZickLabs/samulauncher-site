// SamuLauncher - gerenciador de versões. Guarda o JSON ORIGINAL da Mojang/loader em
// versions/<id>/<id>.json e resolve a herança (inheritsFrom) do mesmo jeito que o launcher oficial.
const fsp = require('fs/promises');
const path = require('path');
const net = require('./download');
const { dedupeLibraries } = require('./libs');

const MOJANG_MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';

// só usado quando o JSON não traz javaVersion (versões muito antigas)
function javaMajorFor(gameVersion) {
  const p = String(gameVersion).split('.').map(Number);
  if (p[0] > 1) return 25;                                   // versionamento novo (26.x...)
  const minor = p[1] || 0, patch = p[2] || 0;
  if (minor >= 21 || (minor === 20 && patch >= 5)) return 21;
  if (minor >= 17) return 17;
  return 8;
}

/** Descobre qual mod loader um JSON de versão representa. */
function detectLoader(json) {
  if (json.samucLoader) return json.samucLoader; // instalações da versão antiga do launcher
  const id = String(json.id || '');
  const libs = (json.libraries || []).map(l => String(l.name || ''));
  if (/^fabric-loader-/.test(id) || libs.some(n => n.startsWith('net.fabricmc:fabric-loader:'))) return 'fabric';
  if (/^quilt-loader-/.test(id) || libs.some(n => n.startsWith('org.quiltmc:quilt-loader:'))) return 'quilt';
  if (/neoforge/i.test(id) || libs.some(n => /^net\.neoforged(\.fancymodloader)?:/.test(n))) return 'neoforge';
  if (/forge/i.test(id) || libs.some(n => /^net\.minecraftforge:(forge|fmlloader):/.test(n))) return 'forge';
  return null;
}

class VersionManager {
  constructor(root) {
    this.root = root;
    this.versionsDir = path.join(root, 'versions');
    this.manifest = null;
    this.manifestAt = 0;
  }

  async getManifest() {
    if (this.manifest && Date.now() - this.manifestAt < 5 * 60 * 1000) return this.manifest;
    this.manifest = await net.fetchJson(MOJANG_MANIFEST);
    this.manifestAt = Date.now();
    return this.manifest;
  }

  /** Releases (padrão) ou releases + snapshots/versões históricas. */
  async listRemote(opts = {}) {
    const includeSnapshots = !!(opts && opts.includeSnapshots);
    const m = await this.getManifest();
    return m.versions
      .filter(v => v.type === 'release' || (includeSnapshots && v.type !== 'release'))
      .map(v => ({ id: v.id, url: v.url, type: v.type, releaseTime: v.releaseTime }));
  }

  jsonPath(id) {
    const safe = String(id || '');
    // ids de versão nunca têm separadores de caminho; evita escapar da pasta versions/
    if (!/^[\w.+\-]+$/.test(safe)) throw new Error('id de versão inválido: ' + id);
    return path.join(this.versionsDir, safe, `${safe}.json`);
  }

  async readRaw(id) {
    try { return JSON.parse(await fsp.readFile(this.jsonPath(id), 'utf8')); } catch { return null; }
  }

  async listLocal() {
    const out = [];
    let entries = [];
    try { entries = await fsp.readdir(this.versionsDir, { withFileTypes: true }); } catch { return out; }
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const meta = await this.readRaw(e.name);
      if (!meta) continue;
      out.push({
        id: e.name,
        baseGame: meta.inheritsFrom || meta.samucBaseGame || null,
        modLoader: detectLoader(meta),
        // instalações feitas pela versão 1.0 do launcher (JSON mesclado por conta própria): precisam ser refeitas
        legacy: Boolean(meta.samucLoader && !meta.inheritsFrom)
      });
    }
    out.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
    return out;
  }

  /** JSON vanilla do manifest da Mojang (texto original, para gravar sem alterar nada). */
  async fetchVanillaText(id) {
    const m = await this.getManifest();
    const entry = m.versions.find(v => v.id === id);
    if (!entry) throw new Error(`Versão "${id}" não encontrada no manifest da Mojang`);
    return (await net.fetchBuffer(entry.url)).toString('utf8');
  }

  /** Garante o JSON local de uma versão vanilla (baixa se faltar). Retorna o objeto. */
  async ensureVanillaRaw(id) {
    const local = await this.readRaw(id);
    if (local) return local;
    const text = await this.fetchVanillaText(id);
    // valida antes de gravar: uma resposta HTML/erro não pode corromper a versão
    const json = JSON.parse(text);
    await fsp.mkdir(path.dirname(this.jsonPath(id)), { recursive: true });
    await fsp.writeFile(this.jsonPath(id), text);
    return json;
  }

  /** Regrava o JSON vanilla com o texto ORIGINAL da Mojang (os instaladores do Forge/NeoForge leem esse arquivo). */
  async refreshVanillaRaw(id) {
    const text = await this.fetchVanillaText(id);
    const json = JSON.parse(text);
    await fsp.mkdir(path.dirname(this.jsonPath(id)), { recursive: true });
    await fsp.writeFile(this.jsonPath(id), text);
    return json;
  }

  /** Grava o JSON de um loader (perfil do Fabric etc.). */
  async writeRaw(id, jsonOrText) {
    if (!/^[\w.+\-]+$/.test(id)) throw new Error('id de versão inválido: ' + id);
    await fsp.mkdir(path.dirname(this.jsonPath(id)), { recursive: true });
    await fsp.writeFile(this.jsonPath(id), typeof jsonOrText === 'string' ? jsonOrText : JSON.stringify(jsonOrText, null, 2));
  }

  /**
   * Retorna a versão completa, com a herança resolvida (como o launcher oficial faz):
   *  - libraries: do filho primeiro, depois do pai; mesma lib (group:artifact[:cls]) = vale a do filho
   *  - arguments: pai + filho (concatenados)
   *  - demais campos: o filho sobrescreve o pai
   * Campos extras: rootId (versão vanilla de onde vem o client.jar), javaMajor, loader, baseGame.
   */
  async resolve(id, _depth = 0) {
    if (_depth > 5) throw new Error('herança de versões circular: ' + id);
    let raw = await this.readRaw(id);
    if (!raw) raw = await this.ensureVanillaRaw(id); // vanilla ainda não baixada

    let merged;
    let rootId = id;
    if (raw.inheritsFrom) {
      const parent = await this.resolve(raw.inheritsFrom, _depth + 1);
      rootId = parent.rootId;
      merged = this.merge(parent, raw);
    } else {
      merged = { ...raw };
    }
    merged.id = id;
    merged.rootId = rootId;
    merged.baseGame = raw.inheritsFrom ? rootId : null;
    merged.loader = detectLoader(raw);
    merged.javaMajor = (merged.javaVersion && merged.javaVersion.majorVersion) || javaMajorFor(rootId);
    merged.libraries = merged.libraries || [];
    return merged;
  }

  merge(parent, child) {
    const m = { ...parent, ...child };
    delete m.inheritsFrom;
    m.libraries = dedupeLibraries([...(child.libraries || []), ...(parent.libraries || [])]);
    if (parent.arguments || child.arguments) {
      const pa = parent.arguments || {}, ca = child.arguments || {};
      m.arguments = {
        game: [...(pa.game || []), ...(ca.game || [])],
        jvm: [...(pa.jvm || []), ...(ca.jvm || [])]
      };
    }
    // formato antigo: minecraftArguments do filho substitui o do pai
    if (child.minecraftArguments === undefined && parent.minecraftArguments !== undefined && !child.arguments) {
      m.minecraftArguments = parent.minecraftArguments;
    }
    return m;
  }

  async removeLocal(id) {
    if (!/^[\w.+\-]+$/.test(id)) throw new Error('id inválido');
    await fsp.rm(path.join(this.versionsDir, id), { recursive: true, force: true });
    await fsp.rm(path.join(this.root, 'natives', id), { recursive: true, force: true });
    return true;
  }
}

module.exports = { VersionManager, javaMajorFor, detectLoader, MOJANG_MANIFEST };
