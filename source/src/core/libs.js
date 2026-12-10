// SamuLauncher - resolve as libraries de uma versão (já mesclada) em arquivos concretos.
// Suporta os dois formatos da Mojang:
//  - novo (1.17+/Fabric/Forge): artefato único, natives são libs separadas com classifier "natives-*"
//  - antigo (<=1.16): "natives" + downloads.classifiers (jar de natives extraído em natives_directory)
const path = require('path');
const { OS_NAME, rulesAllow, parseCoord, mavenPath, libKey } = require('./platform');

const DEFAULT_REPO = 'https://libraries.minecraft.net/';
// mirrors de fallback quando a URL original do JSON não responde (ex.: domínios antigos do Forge)
const FALLBACK_REPOS = [
  'https://libraries.minecraft.net/',
  'https://maven.minecraftforge.net/',
  'https://maven.neoforged.net/releases/',
  'https://maven.fabricmc.net/',
  'https://repo1.maven.org/maven2/'
];

function withSlash(u) { return u.endsWith('/') ? u : u + '/'; }

function mirrorsFor(relPath, primaryUrl, repoBase) {
  const urls = [];
  if (primaryUrl) urls.push(primaryUrl);
  if (repoBase) urls.push(withSlash(repoBase) + relPath);
  for (const r of FALLBACK_REPOS) urls.push(r + relPath);
  return [...new Set(urls)];
}

/** Dedup: mantém a PRIMEIRA ocorrência de cada group:artifact[:classifier] (filho antes do pai). */
function dedupeLibraries(libs) {
  const seen = new Set();
  const out = [];
  for (const lib of libs) {
    if (!lib || !lib.name) { out.push(lib); continue; }
    let k;
    try { k = libKey(lib.name); } catch { out.push(lib); continue; }
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(lib);
  }
  return out;
}

function artifactFromDownloads(lib, a) {
  return {
    rel: a.path || mavenPath(lib.name),
    url: mirrorsFor(a.path || mavenPath(lib.name), a.url || null, lib.url),
    sha1: a.sha1 || null,
    size: a.size || 0,
    // url vazia = arquivo gerado pelo instalador do Forge/NeoForge (não existe para baixar)
    generated: a.url === ''
  };
}

/**
 * @returns {{ classpath: Array, natives: Array }}
 *   classpath: [{ rel, url[], sha1, size, generated, name }]
 *   natives:   [{ rel, url[], sha1, size, exclude[] }]  (jars a extrair em natives_directory)
 */
function resolveLibraryFiles(version) {
  const classpath = [];
  const natives = [];

  for (const lib of version.libraries || []) {
    if (!lib || !lib.name) continue;
    if (!rulesAllow(lib.rules)) continue;

    const dl = lib.downloads || {};
    const nativeClassifierTpl = lib.natives && lib.natives[OS_NAME];

    // ---- natives no formato antigo ----
    if (nativeClassifierTpl) {
      const cls = String(nativeClassifierTpl).replace('${arch}', process.arch === 'ia32' ? '32' : '64');
      let art = dl.classifiers && dl.classifiers[cls];
      if (!art) {
        const p = parseCoord(lib.name);
        const rel = `${p.group.replace(/\./g, '/')}/${p.artifact}/${p.version}/${p.artifact}-${p.version}-${cls}.jar`;
        art = { path: rel, url: mirrorsFor(rel, null, lib.url)[0], sha1: null, size: 0 };
      }
      const f = artifactFromDownloads(lib, art);
      natives.push({ ...f, exclude: (lib.extract && lib.extract.exclude) || ['META-INF/'] });
      // o jar "principal" (sem classifier) da lib, se existir, vai pro classpath normalmente (abaixo)
    }

    // ---- jar principal ----
    let main = null;
    if (dl.artifact) {
      main = artifactFromDownloads(lib, dl.artifact);
    } else if (!nativeClassifierTpl) {
      // sem bloco downloads (Fabric, libs do Forge antigo): monta pelo Maven
      const rel = mavenPath(lib.name);
      main = {
        rel,
        url: mirrorsFor(rel, lib.url ? withSlash(lib.url) + rel : null, null),
        sha1: lib.sha1 || null,
        size: lib.size || 0,
        generated: false
      };
    }
    if (main) classpath.push({ ...main, name: lib.name });
  }
  return { classpath, natives };
}

module.exports = { resolveLibraryFiles, dedupeLibraries, DEFAULT_REPO, mirrorsFor };
