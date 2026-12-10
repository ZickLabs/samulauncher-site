// SamuLauncher - helpers de plataforma, regras (rules) do JSON da Mojang e coordenadas Maven
const os = require('os');

const OS_NAME = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'osx' : 'linux';
// A Mojang usa "x86" só para 32 bits; x64 não tem arch nas regras.
const OS_ARCH = process.arch === 'ia32' ? 'x86' : process.arch;

// features que o launcher declara ao avaliar rules dos argumentos
const LAUNCHER_FEATURES = {
  is_demo_user: false,
  has_custom_resolution: true,
  has_quick_plays_support: false,
  is_quick_play_singleplayer: false,
  is_quick_play_multiplayer: false,
  is_quick_play_realms: false
};

function osMatches(o) {
  if (!o) return true;
  if (o.name && o.name !== OS_NAME) return false;
  if (o.arch && o.arch !== OS_ARCH) return false;
  if (o.version) {
    try { if (!new RegExp(o.version).test(os.release())) return false; } catch { /* regex ruim: ignora */ }
  }
  return true;
}

/** Avalia o array "rules" do JSON da Mojang. Sem regras = permitido. */
function rulesAllow(rules, features = LAUNCHER_FEATURES) {
  if (!rules || !rules.length) return true;
  let allow = false;
  for (const rule of rules) {
    if (!osMatches(rule.os)) continue;
    if (rule.features) {
      const ok = Object.entries(rule.features).every(([k, v]) => Boolean(features[k]) === Boolean(v));
      if (!ok) continue;
    }
    allow = rule.action === 'allow';
  }
  return allow;
}

/** "g:a:ver[:cls][@ext]" -> { group, artifact, version, classifier, ext } */
function parseCoord(name) {
  let c = String(name || '');
  let ext = 'jar';
  const at = c.lastIndexOf('@');
  if (at >= 0) { ext = c.slice(at + 1); c = c.slice(0, at); }
  const [group, artifact, version, classifier] = c.split(':');
  return { group, artifact, version, classifier: classifier || null, ext };
}

/** caminho relativo no formato Maven (usa "/" sempre) */
function mavenPath(name) {
  const p = parseCoord(name);
  if (!p.group || !p.artifact || !p.version) throw new Error('coordenada Maven inválida: ' + name);
  const cls = p.classifier ? `-${p.classifier}` : '';
  return `${p.group.replace(/\./g, '/')}/${p.artifact}/${p.version}/${p.artifact}-${p.version}${cls}.${p.ext}`;
}

/** chave de deduplicação: group:artifact[:classifier] (sem versão) */
function libKey(name) {
  const p = parseCoord(name);
  return `${p.group}:${p.artifact}${p.classifier ? ':' + p.classifier : ''}${p.ext !== 'jar' ? '@' + p.ext : ''}`;
}

module.exports = { OS_NAME, OS_ARCH, LAUNCHER_FEATURES, osMatches, rulesAllow, parseCoord, mavenPath, libKey };
