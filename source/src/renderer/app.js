// SamuLauncher - lógica da interface
const $ = (sel) => document.querySelector(sel);

const state = {
  localVersions: [],
  remoteVersions: [],
  remoteAll: [],
  instances: [],
  accounts: { accounts: [], activeId: null },
  installing: false,
  creatingInstance: false,
  instanceLoader: 'vanilla',
  gameRunning: false,
  gameVersionId: null,
  runningInstanceId: null,
  appInfo: null,
  systemInfo: null,
  displayInfo: null,
  performanceMode: 'auto'
};

let skinsBooted = false;
let skinsInitPromise = null;
let skinAssetsPromise = null;

const INSTANCE_ICONS = ['🧱', '⛏️', '🌿', '🔥', '⚙️', '🧪', '🐉', '🌌', '🍀', '💎'];
const LOADER_LABEL = { vanilla: 'Vanilla', fabric: 'Fabric', forge: 'Forge', neoforge: 'NeoForge', quilt: 'Quilt' };
let instanceIcon = INSTANCE_ICONS[0];

function esc(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function clampInt(value, min, max, fallback) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function setStatus(text, kind) {
  const el = $('#status-text');
  if (el) el.textContent = text;
  const dot = $('#status-dot');
  if (!dot) return;
  // o CSS usa .error (não .err)
  const cls = kind === 'err' ? 'error' : kind;
  dot.className = 'dot' + (cls ? ' ' + cls : '');
}

function setPlayButtonLabel(text) {
  const btn = $('#btn-play');
  if (!btn) return;
  const label = btn.querySelector('.btn-play-text');
  if (label) label.textContent = text;
  else btn.textContent = text;
}

function progressShow(show) {
  const el = $('#launch-progress');
  if (el) el.classList.toggle('hidden', !show);
  if (!show) {
    const fill = $('#progress-fill'); if (fill) fill.style.width = '0%';
    const pctEl = $('#progress-pct'); if (pctEl) pctEl.textContent = '0%';
    const lbl = $('#progress-label'); if (lbl) lbl.textContent = 'Preparando...';
    const txt = $('#progress-text'); if (txt) txt.textContent = 'Preparando...';
  }
}

function progressSet(pct, label) {
  const p = Math.max(0, Math.min(100, Number(pct) || 0));
  const text = label || '';
  const fill = $('#progress-fill');
  if (fill) fill.style.width = p + '%';
  const lbl = $('#progress-label');
  if (lbl) lbl.textContent = text;
  const pctEl = $('#progress-pct');
  if (pctEl) pctEl.textContent = Math.round(p) + '%';
  const txt = $('#progress-text');
  if (txt) txt.textContent = text || 'Preparando...';
}

function toast(msg, isErr) {
  // log simples no console da UI
  const el = $('#console-output');
  const time = new Date().toLocaleTimeString('pt-BR');
  if (el) {
    el.textContent += `[${time}] ${isErr ? 'ERRO: ' : ''}${msg}\n`;
    // evita crescimento infinito durante sessões longas de jogo
    if (el.textContent.length > 400000) el.textContent = el.textContent.slice(-300000);
    el.scrollTop = el.scrollHeight;
  }
}

// Alguns mouses/overlays não entregam o wheel ao container principal.
// Garante rolagem vertical mesmo quando o foco está em outro elemento.
function bindContentScrollFallback() {
  const content = $('#content');
  if (!content || content.dataset.scrollBound === '1') return;
  content.dataset.scrollBound = '1';
  content.addEventListener('wheel', (e) => {
    if (e.ctrlKey) return;
    const target = e.target instanceof Element ? e.target : null;
    if (target && target.closest('input[type="range"], textarea, .console-output')) return;
    let el = target;
    while (el && el !== content) {
      const style = window.getComputedStyle(el);
      if (/(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 1) return;
      el = el.parentElement;
    }
    if (content.scrollHeight <= content.clientHeight + 1) return;
    content.scrollTop += e.deltaY;
    e.preventDefault();
  }, { passive: false });
}

// ===== navegação =====
document.querySelectorAll('.nav-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    btn.classList.add('active');
    $('#tab-' + btn.dataset.tab).classList.add('active');
    if (btn.dataset.tab === 'versions') refreshVersions();
    if (btn.dataset.tab === 'accounts') refreshAccounts();
    if (btn.dataset.tab === 'skins') {
      if (!skinsBooted) {
        ensureSkinsInitialized();
      } else {
        syncSkinAccount(false);
        refreshSkins();
        refreshCurrentSkin().catch(console.error);
      }
    }
    if (btn.dataset.tab === 'settings') {
      refreshJavaInfo();
      refreshDisplayInfo();
    }
    if (btn.dataset.tab === 'home') refreshHome();
    if (btn.dataset.tab === 'console') refreshGameState();
    if (btn.dataset.tab === 'mods') ensureModsInitialized();
  });
});

// ===== home =====
async function refreshHome() {
  const info = await samu.appInfo();
  state.appInfo = info;
  const rootPath = $('#root-path');
  if (rootPath) rootPath.textContent = info.root;
  const versionLabel = $('#sidebar-version-label');
  if (versionLabel) versionLabel.textContent = `SamuLauncher ${info.version ? 'v' + info.version : ''}`.trim();
  await refreshLaunchSelects();
  // A verificação de Java é feita só quando o usuário abre Configurações.
}

async function refreshJavaInfo() {
  const infoEl = $('#java-info');
  const dot = $('#java-status');
  if (infoEl) infoEl.textContent = 'Verificando...';
  try {
    const st = await samu.javaStatus();
    const installedList = Object.entries(st.installed || {}).map(([mj]) => `Java ${mj}`);
    const installed = installedList.join(', ');
    const hasJava = installedList.length > 0 || !!st.system;
    if (dot) dot.className = 'dot ' + (hasJava ? 'ok' : 'warn');
    if (infoEl) {
      infoEl.innerHTML =
        `<div>Runtimes do launcher: <b>${esc(installed || 'nenhum ainda')}</b></div>` +
        `<div class="muted">Java do sistema: ${esc(st.system || 'não encontrado (será baixado quando necessário)')}</div>`;
    }
  } catch (err) {
    if (dot) dot.className = 'dot error';
    if (infoEl) infoEl.textContent = 'Falha ao verificar o Java: ' + ((err && err.message) || err);
  }
}

async function refreshLaunchSelects() {
  const [locals, accounts, instances] = await Promise.all([
    samu.listLocalVersions(),
    samu.listAccounts(),
    typeof samu.listInstances === 'function' ? samu.listInstances().catch(() => []) : Promise.resolve([])
  ]);
  state.localVersions = Array.isArray(locals) ? locals : [];
  state.instances = Array.isArray(instances) ? instances : [];
  state.accounts = accounts || { accounts: [], activeId: null };

  const vSel = $('#launch-version');
  const prevVersion = vSel ? vSel.value : '';
  if (vSel) {
    vSel.innerHTML = '';
    if (state.instances.length === 0 && state.localVersions.length === 0) {
      const o = document.createElement('option');
      o.textContent = '(crie uma instância na aba Instâncias)';
      o.value = '';
      vSel.appendChild(o);
    } else {
      if (state.instances.length) {
        const group = document.createElement('optgroup');
        group.label = 'Instâncias';
        for (const inst of state.instances) {
          const o = document.createElement('option');
          o.value = 'instance:' + inst.id;
          const loader = inst.loader ? ' · ' + (LOADER_LABEL[inst.loader] || inst.loader) : '';
          o.textContent = `${inst.icon || ''} ${inst.name} — ${inst.baseGame || inst.versionId}${loader}`.trim();
          group.appendChild(o);
        }
        vSel.appendChild(group);
      }
      if (state.localVersions.length) {
        const group = document.createElement('optgroup');
        group.label = 'Versões instaladas';
        for (const v of state.localVersions) {
          const o = document.createElement('option');
          o.value = v.id;
          o.textContent = v.id + (v.modLoader ? ` (${v.modLoader})` : '') + (v.legacy ? ' (legado)' : '');
          group.appendChild(o);
        }
        vSel.appendChild(group);
      }
      const values = [...vSel.querySelectorAll('option')].map(o => o.value);
      if (prevVersion && values.includes(prevVersion)) vSel.value = prevVersion;
      else if (state.instances.length) vSel.value = 'instance:' + state.instances[0].id;
    }
  }

  const aSel = $('#launch-account');
  const prevAccount = aSel ? aSel.value : '';
  const accList = state.accounts.accounts || [];
  if (aSel) {
    aSel.innerHTML = '';
    if (accList.length === 0) {
      const o = document.createElement('option');
      o.textContent = '(adicione uma conta)';
      o.value = '';
      aSel.appendChild(o);
    } else {
      for (const a of accList) {
        const o = document.createElement('option');
        o.value = a.id;
        o.textContent = a.username;
        aSel.appendChild(o);
      }
      // mantém a escolha do usuário; senão usa a conta ativa
      const keep = [prevAccount, state.accounts.activeId].find(id => accList.some(a => a.id === id));
      if (keep) aSel.value = keep;
    }
  }

  const hello = $('#home-hello');
  if (hello) {
    const active = accList.find(a => a.id === state.accounts.activeId) || accList[0] || null;
    hello.textContent = active ? `Conta: ${active.username}` : 'Pronto para iniciar';
  }
}

$('#btn-play').addEventListener('click', async () => {
  if (state.installing) return;
  const selected = $('#launch-version').value;
  const accountId = $('#launch-account').value;
  if (!selected) { toast('Selecione uma instância ou versão primeiro', true); return; }
  if (!accountId) { toast('Adicione uma conta em "Contas" primeiro', true); return; }
  const instanceId = selected.startsWith('instance:') ? selected.slice('instance:'.length) : null;

  if (accountId !== state.accounts.activeId) {
    try {
      await samu.setActiveAccount(accountId);
      state.accounts.activeId = accountId;
      _skinAccountId = null; // a skin da conta ativa mudou
    } catch (err) {
      toast('Não foi possível ativar a conta: ' + ((err && err.message) || err), true);
      return;
    }
  }

  const btn = $('#btn-play');
  btn.disabled = true;
  setPlayButtonLabel('Preparando...');
  setStatus('Iniciando jogo...', 'busy');
  progressShow(true);
  progressSet(0, 'Preparando...');

  try {
    // garante Java e instalação antes de jogar
    progressSet(5, 'Verificando arquivos...');
    const launchOpts = {
      fullscreen: $('#launch-fullscreen').checked,
      server: $('#launch-server').value.trim() || null
    };
    if (instanceId) await samu.launchInstance(instanceId, launchOpts);
    else await samu.launchGame({ versionId: selected, ...launchOpts });
    setPlayButtonLabel('Rodando! 🎮');
    setStatus('Jogo rodando', 'ok');
    progressSet(100, 'Jogo iniciado');
    setTimeout(() => progressShow(false), 1500);
    // se o evento de estado não chegar (ex.: jogo encerrou na hora), sincroniza
    setTimeout(() => { refreshGameState().catch(() => {}); }, 3000);
  } catch (err) {
    toast((err && err.message) || String(err), true);
    setStatus('Falha ao iniciar', 'err');
    progressShow(false);
    setPlayButtonLabel('JOGAR');
    btn.disabled = false;
  }
});

$('#btn-open-root').addEventListener('click', () => samu.openRoot());
$('#btn-open-mods').addEventListener('click', async () => {
  const selected = $('#launch-version').value || '';
  try {
    if (selected.startsWith('instance:')) {
      await samu.openInstanceContentDir(selected.slice('instance:'.length));
      return;
    }
    const owners = instancesForVersion(selected);
    const owner = latestInstanceForVersion(selected);
    if (owner) {
      if (owners.length > 1) toast(`Esta versão é usada por ${owners.length} instâncias. Abrindo a mais recente: ${owner.name}.`);
      await samu.openInstanceContentDir(owner.id);
      return;
    }
    await samu.openGameDir(selected || null);
  } catch (e) {
    toast(e.message, true);
  }
});
$('#btn-java-refresh').addEventListener('click', refreshJavaInfo);

// ===== versões =====
async function refreshVersions() {
  const locals = await samu.listLocalVersions().catch(() => []);
  let remotes = [];
  let remoteError = null;
  try {
    remotes = await samu.listRemoteVersions();
  } catch (err) {
    remoteError = (err && err.message) || String(err);
  }
  state.localVersions = Array.isArray(locals) ? locals : [];
  state.remoteVersions = Array.isArray(remotes) ? remotes : [];
  renderRemoteVersions(remoteError);
  await refreshInstances();
  renderLocalVersions();
  refreshLoaderUI();
}

async function refreshInstances() {
  let list = [];
  if (typeof samu.listInstances === 'function') {
    list = await samu.listInstances().catch(() => []);
  }
  state.instances = Array.isArray(list) ? list : [];
  renderInstances();
  if (state.localVersions.length) renderLocalVersions();
}

function renderInstances() {
  const grid = $('#instance-grid');
  const count = $('#instance-count');
  if (count) count.textContent = String(state.instances.length);
  if (!grid) return;
  grid.innerHTML = '';

  if (state.instances.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'instance-empty';
    empty.innerHTML =
      '<div class="instance-empty-icon">📦</div>' +
      '<div><div class="instance-empty-title">Nenhuma instância ainda</div>' +
      '<p class="muted small">Crie uma para escolher a versão do Minecraft e o mod loader.</p></div>' +
      '<button class="btn-secondary" type="button">Criar primeira instância</button>';
    empty.querySelector('button').addEventListener('click', openInstanceModal);
    grid.appendChild(empty);
    return;
  }

  for (const inst of state.instances) {
    const card = document.createElement('article');
    card.className = 'instance-card';
    const loader = inst.loader || 'vanilla';
    const running = state.gameRunning && state.runningInstanceId === inst.id;
    card.innerHTML =
      `<div class="instance-icon" aria-hidden="true">${esc(inst.icon || INSTANCE_ICONS[0])}</div>` +
      `<div class="instance-main">` +
        `<div class="instance-title-row"><h4 class="instance-name">${esc(inst.name)}</h4>` +
        (running ? '<span class="badge green">rodando</span>' : '') + `</div>` +
        `<div class="instance-meta">` +
          `<span class="badge blue">${esc(inst.baseGame || inst.versionId)}</span>` +
          `<span class="badge ${esc(loader)}">${esc(LOADER_LABEL[loader] || loader)}</span>` +
        `</div>` +
      `</div>` +
      `<div class="instance-actions">` +
        `<button class="btn-primary instance-play" type="button"${(state.gameRunning || state.installing || state.creatingInstance) ? ' disabled' : ''}>${running ? 'Em jogo' : 'Jogar'}</button>` +
        `<button class="btn-secondary instance-folder" type="button" title="Abrir pasta da instância: ${esc(inst.folder || inst.id)}">📂</button>` +
        `<button class="btn-danger instance-remove" type="button" title="Remover instância">Remover</button>` +
      `</div>`;
    card.querySelector('.instance-play').addEventListener('click', (e) => launchInstance(inst, e.currentTarget));
    card.querySelector('.instance-folder').addEventListener('click', () => {
      samu.openInstanceDir(inst.id).catch(err => toast(err.message, true));
    });
    card.querySelector('.instance-remove').addEventListener('click', async () => {
      if (!confirm(`Remover a instância "${inst.name}"? Os arquivos da pasta serão mantidos.`)) return;
      try {
        await samu.removeInstance(inst.id);
        toast(`Instância "${inst.name}" removida.`);
        await refreshInstances();
      } catch (err) {
        toast((err && err.message) || String(err), true);
      }
    });
    grid.appendChild(card);
  }
}

async function launchInstance(inst, btn) {
  if (state.installing || state.creatingInstance) return;
  const gs = await samu.gameState().catch(() => null);
  if (gs && gs.running) {
    toast('Feche o jogo atual antes de iniciar outra instância.', true);
    return;
  }
  const restore = btn ? btn.textContent : 'Jogar';
  if (btn) { btn.disabled = true; btn.textContent = 'Iniciando...'; }
  setStatus(`Iniciando ${inst.name}...`, 'busy');
  progressShow(true);
  progressSet(0, 'Preparando...');
  try {
    await samu.launchInstance(inst.id, { fullscreen: !!$('#launch-fullscreen')?.checked });
    if (btn) btn.textContent = 'Rodando! 🎮';
    setStatus(`${inst.name} rodando`, 'ok');
    toast(`Instância "${inst.name}" iniciada.`);
    progressSet(100, 'Jogo iniciado');
    setTimeout(() => progressShow(false), 1500);
    setTimeout(() => { refreshGameState().catch(() => {}); }, 2500);
  } catch (err) {
    toast((err && err.message) || String(err), true);
    setStatus('Falha ao iniciar', 'err');
    progressShow(false);
    if (btn) { btn.disabled = false; btn.textContent = restore; }
  }
}

function renderRemoteVersions(errorMsg) {
  const filter = ($('#version-filter')?.value || '').trim().toLowerCase();
  const list = $('#remote-list');
  if (!list) return;
  list.innerHTML = '';
  const remotes = state.remoteVersions
    .filter(v => v && v.id && (!filter || v.id.toLowerCase().includes(filter)))
    .slice(0, 60);
  for (const v of remotes) {
    const installed = state.localVersions.some(l => l.id === v.id);
    const item = document.createElement('div');
    item.className = 'list-item';
    item.innerHTML =
      `<span class="title grow">${esc(v.id)}</span>` +
      `<span class="badge blue">release</span>` +
      (installed ? `<span class="badge green">instalada</span>` : `<button class="btn-secondary btn-install">Instalar</button>`);
    if (!installed) {
      item.querySelector('.btn-install').addEventListener('click', () => installVersion(v.id, item));
    }
    list.appendChild(item);
  }
  if (remotes.length === 0) {
    list.innerHTML = `<p class="muted">${errorMsg
      ? 'Falha ao consultar a Mojang: ' + esc(String(errorMsg).slice(0, 140))
      : 'Nenhuma versão encontrada.'}</p>`;
  }
}

function instancesForVersion(versionId) {
  const wanted = String(versionId || '');
  return (state.instances || []).filter(inst => String(inst.versionId || '') === wanted);
}

function latestInstanceForVersion(versionId) {
  return instancesForVersion(versionId)
    .sort((a, b) => (Number(b.lastPlayedAt) || 0) - (Number(a.lastPlayedAt) || 0)
      || (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0))[0] || null;
}

function renderLocalVersions() {
  const list = $('#local-list');
  list.innerHTML = '';
  for (const v of state.localVersions) {
    const item = document.createElement('div');
    item.className = 'list-item';
    const title = document.createElement('span');
    title.className = 'title grow';
    title.textContent = v.id;
    item.appendChild(title);
    const badge = document.createElement('span');
    badge.className = 'badge ' + (v.modLoader || '');
    badge.textContent = v.modLoader || 'vanilla';
    item.appendChild(badge);
    if (v.legacy) {
      const w = document.createElement('span');
      w.className = 'badge warn';
      w.textContent = 'antiga: remova e reinstale';
      item.appendChild(w);
    }
    if (v.modLoader) {
      const owners = instancesForVersion(v.id);
      const owner = latestInstanceForVersion(v.id);
      const mods = document.createElement('button');
      mods.className = 'btn-secondary';
      if (owner) {
        mods.textContent = owners.length > 1 ? `📂 Mods (${owners.length})` : '📂 Mods da instância';
        mods.title = owners.length > 1
          ? `Abrir mods da instância mais recente: "${owner.name}" (${owner.folder || owner.id})`
          : `Abrir mods da instância "${owner.name}" (${owner.folder || owner.id})`;
        mods.addEventListener('click', () => {
          if (owners.length > 1) toast(`Esta versão é usada por ${owners.length} instâncias. Abrindo a mais recente: ${owner.name}.`);
          samu.openInstanceContentDir(owner.id).catch(e => toast(e.message, true));
        });
      } else {
        mods.textContent = '📂 Mods da versão';
        mods.title = 'Abrir a pasta de mods usada ao jogar esta versão diretamente (fora de uma instância)';
        mods.addEventListener('click', () => samu.openGameDir(v.id).catch(e => toast(e.message, true)));
      }
      item.appendChild(mods);
    }
    const rm = document.createElement('button');
    rm.className = 'btn-danger btn-remove';
    rm.textContent = 'Remover';
    rm.addEventListener('click', async () => {
      if (!confirm(`Remover a versão ${v.id}?`)) return;
      try { await samu.removeVersion(v.id); } catch (e) { toast(e.message, true); }
      refreshVersions();
    });
    item.appendChild(rm);
    list.appendChild(item);
  }
  if (state.localVersions.length === 0) list.innerHTML = '<p class="muted">Nenhuma versão instalada ainda.</p>';
}

// ===== mod loaders (forge / neoforge / fabric) =====
async function refreshLoaderUI() {
  const remotes = state.remoteVersions.length ? state.remoteVersions : await samu.listRemoteVersions().catch(() => []);
  state.remoteVersions = remotes;
  const sel = $('#loader-game');
  const current = sel.value;
  sel.innerHTML = '';
  for (const v of remotes) { // TODAS as releases (1.12.2 etc. também)
    const o = document.createElement('option');
    o.value = v.id;
    o.textContent = v.id;
    sel.appendChild(o);
  }
  if (current) sel.value = current;
  await refreshLoaderVersions();
}

async function refreshLoaderVersions() {
  const game = $('#loader-game').value;
  const type = $('#loader-type').value;
  const sel = $('#loader-version');
  sel.innerHTML = '<option value="">carregando...</option>';
  $('#loader-status').textContent = '';
  if (!game) { sel.innerHTML = '<option value="">—</option>'; return; }
  try {
    const versions = await samu.listLoaderVersions(type, game);
    // evita corrida: o usuário pode ter trocado o select enquanto carregava
    if ($('#loader-game').value !== game || $('#loader-type').value !== type) return;
    sel.innerHTML = '';
    if (versions.length === 0) {
      const o = document.createElement('option');
      o.value = '';
      o.textContent = `(${type} não tem versão para ${game})`;
      sel.appendChild(o);
      return;
    }
    for (const v of versions) {
      const o = document.createElement('option');
      o.value = v.version;
      o.textContent = v.label + (v.tag ? ` (${v.tag})` : '');
      sel.appendChild(o);
    }
  } catch (err) {
    sel.innerHTML = '';
    const o = document.createElement('option');
    o.value = '';
    o.textContent = 'erro ao consultar: ' + err.message.slice(0, 50);
    sel.appendChild(o);
  }
}

$('#loader-type').addEventListener('change', refreshLoaderVersions);
$('#loader-game').addEventListener('change', refreshLoaderVersions);

$('#btn-install-loader').addEventListener('click', async () => {
  const game = $('#loader-game').value;
  const type = $('#loader-type').value;
  const lv = $('#loader-version').value;
  const status = $('#loader-status');
  const btn = $('#btn-install-loader');
  if (!game) { toast('Escolha a versão do Minecraft', true); return; }
  if (!lv) { toast(`Não há versão de ${type} disponível para o Minecraft ${game}`, true); return; }
  btn.disabled = true;
  const play = $('#btn-play');
  if (play) play.disabled = true;
  status.textContent = 'Instalando... (Forge/NeoForge podem levar alguns minutos)';
  setStatus(`Instalando ${type} para ${game}...`, 'busy');
  progressShow(true);
  state.installing = true;
  try {
    const r = await samu.installLoader(type, game, lv);
    toast(`${type} instalado: ${r.id}`);
    status.textContent = `✔ Instalado: ${r.id}`;
    setStatus('Loader instalado', 'ok');
    await refreshVersions();
    await refreshLaunchSelects();
    const vSel = $('#launch-version');
    if (vSel && r && r.id) vSel.value = r.id;
  } catch (err) {
    toast(`Falha ao instalar ${type}: ${(err && err.message) || err}`, true);
    status.textContent = '✖ ' + String((err && err.message) || err).split('\n')[0].slice(0, 80);
    setStatus('Falha na instalação do loader', 'err');
  } finally {
    state.installing = false;
    btn.disabled = false;
    progressShow(false);
    refreshGameState().catch(() => {});
  }
});

async function installVersion(id, itemEl) {
  if (state.installing) return;
  state.installing = true;
  const btn = itemEl.querySelector('.btn-install');
  if (btn) { btn.disabled = true; btn.textContent = 'Baixando...'; }
  const play = $('#btn-play');
  if (play) play.disabled = true;
  setStatus(`Instalando ${id}...`, 'busy');
  progressShow(true);
  try {
    await samu.installVersion(id);
    toast(`Versão ${id} instalada com sucesso!`);
    setStatus('Versão instalada', 'ok');
    await refreshVersions();
    await refreshLaunchSelects();
    const vSel = $('#launch-version');
    if (vSel) vSel.value = id;
  } catch (err) {
    toast((err && err.message) || String(err), true);
    setStatus('Falha na instalação', 'err');
    if (btn) { btn.disabled = false; btn.textContent = 'Instalar'; }
  } finally {
    state.installing = false;
    progressShow(false);
    refreshGameState().catch(() => {});
  }
}

$('#btn-remote-refresh').addEventListener('click', refreshVersions);
$('#version-filter').addEventListener('input', () => renderRemoteVersions());

// ===== nova instância =====
function instanceModalOpen() {
  const modal = $('#instance-modal');
  return !!modal && !modal.classList.contains('hidden');
}

function nextInstanceName() {
  const used = new Set(state.instances.map(i => String(i.name || '').toLowerCase()));
  for (let i = 1; i < 1000; i++) {
    const name = `Instância ${i}`;
    if (!used.has(name.toLowerCase())) return name;
  }
  return 'Nova instância';
}

function renderInstanceIcons() {
  const wrap = $('#instance-icons');
  if (!wrap) return;
  wrap.innerHTML = '';
  for (const icon of INSTANCE_ICONS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'instance-icon-choice' + (icon === instanceIcon ? ' active' : '');
    btn.textContent = icon;
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', icon === instanceIcon ? 'true' : 'false');
    btn.setAttribute('aria-label', 'Ícone ' + icon);
    btn.addEventListener('click', () => {
      instanceIcon = icon;
      renderInstanceIcons();
    });
    wrap.appendChild(btn);
  }
}

function renderInstanceVersionOptions() {
  const sel = $('#instance-version');
  if (!sel) return;
  const keep = sel.value;
  const snapshots = !!$('#instance-snapshots')?.checked;
  const list = (state.remoteAll || []).filter(v => snapshots || v.type === 'release');
  sel.innerHTML = '';
  if (list.length === 0) {
    const o = document.createElement('option');
    o.value = '';
    o.textContent = 'Nenhuma versão encontrada';
    sel.appendChild(o);
    return;
  }
  for (const v of list) {
    const o = document.createElement('option');
    o.value = v.id;
    o.textContent = v.id + (v.type && v.type !== 'release' ? ` (${v.type})` : '');
    sel.appendChild(o);
  }
  if (keep && list.some(v => v.id === keep)) sel.value = keep;
}

async function loadInstanceVersions() {
  const sel = $('#instance-version');
  if (!sel) return;
  if (!state.remoteAll || state.remoteAll.length === 0) {
    sel.innerHTML = '<option value="">Carregando versões...</option>';
    try {
      state.remoteAll = await samu.listRemoteVersions(true) || [];
    } catch (err) {
      state.remoteAll = [];
      if (instanceModalOpen()) {
        const st = $('#instance-create-status');
        if (st) st.textContent = 'Falha ao consultar a Mojang: ' + ((err && err.message) || err);
      }
    }
  }
  renderInstanceVersionOptions();
  await refreshInstanceLoaderVersions();
}

async function refreshInstanceLoaderVersions() {
  const field = $('#instance-loader-version-field');
  const sel = $('#instance-loader-version');
  if (!field || !sel) return;
  if (state.instanceLoader === 'vanilla') {
    field.classList.add('hidden');
    return;
  }
  field.classList.remove('hidden');
  const loader = state.instanceLoader;
  const game = $('#instance-version')?.value || '';
  if (!game) {
    sel.innerHTML = '<option value="">Escolha a versão do Minecraft</option>';
    return;
  }
  sel.innerHTML = '<option value="">Carregando...</option>';
  try {
    const versions = await samu.listLoaderVersions(loader, game) || [];
    if (state.instanceLoader !== loader || $('#instance-version')?.value !== game) return;
    sel.innerHTML = '';
    if (versions.length === 0) {
      const o = document.createElement('option');
      o.value = '';
      o.textContent = `(${LOADER_LABEL[loader] || loader} não tem versão para ${game})`;
      sel.appendChild(o);
      return;
    }
    for (const v of versions) {
      const o = document.createElement('option');
      o.value = v.version;
      o.textContent = v.label + (v.tag ? ` (${v.tag})` : '');
      sel.appendChild(o);
    }
    const rec = versions.find(v => /recomendada/i.test(v.tag || '')) || versions[0];
    if (rec) sel.value = rec.version;
  } catch (err) {
    if (state.instanceLoader !== loader) return;
    sel.innerHTML = '';
    const o = document.createElement('option');
    o.value = '';
    o.textContent = 'Erro ao consultar o loader';
    sel.appendChild(o);
  }
}

function selectInstanceLoader(loader) {
  state.instanceLoader = loader;
  document.querySelectorAll('#instance-loaders .loader-chip').forEach(btn => {
    const on = btn.dataset.loader === loader;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  refreshInstanceLoaderVersions();
}

async function openInstanceModal() {
  const modal = $('#instance-modal');
  if (!modal) return;
  state.creatingInstance = false;
  state.instanceLoader = 'vanilla';
  instanceIcon = INSTANCE_ICONS[0];
  const nameInput = $('#instance-name');
  if (nameInput) nameInput.value = nextInstanceName();
  const status = $('#instance-create-status');
  if (status) status.textContent = '';
  const launchAfter = $('#instance-launch-after');
  if (launchAfter) launchAfter.checked = false;
  const snapshots = $('#instance-snapshots');
  if (snapshots) snapshots.checked = false;
  renderInstanceIcons();
  selectInstanceLoader('vanilla');
  modal.classList.remove('hidden');
  modal.setAttribute('aria-hidden', 'false');
  nameInput?.focus();
  nameInput?.select();
  await loadInstanceVersions();
}

function closeInstanceModal() {
  const modal = $('#instance-modal');
  if (!modal || state.creatingInstance) return;
  modal.classList.add('hidden');
  modal.setAttribute('aria-hidden', 'true');
}

async function createInstanceFromForm() {
  if (state.creatingInstance) return;
  const name = ($('#instance-name')?.value || '').trim();
  const baseGame = $('#instance-version')?.value || '';
  const loader = state.instanceLoader;
  const loaderVersion = loader === 'vanilla' ? null : ($('#instance-loader-version')?.value || null);
  const launchAfter = !!$('#instance-launch-after')?.checked;
  const status = $('#instance-create-status');
  const btn = $('#btn-create-instance');

  if (!name) { toast('Dê um nome para a instância.', true); $('#instance-name')?.focus(); return; }
  if (!baseGame) { toast('Escolha a versão do Minecraft.', true); return; }
  if (loader !== 'vanilla' && !loaderVersion) {
    toast(`Escolha a versão do ${LOADER_LABEL[loader] || loader}.`, true);
    return;
  }

  state.creatingInstance = true;
  if (btn) { btn.disabled = true; btn.textContent = 'Criando...'; }
  if (status) status.textContent = loader === 'vanilla' ? 'Baixando Minecraft ' + baseGame + '...' : 'Preparando ' + (LOADER_LABEL[loader] || loader) + '...';
  setStatus(`Criando instância ${name}...`, 'busy');
  progressShow(true);
  progressSet(0, 'Preparando...');

  try {
    const inst = await samu.createInstance({ name, baseGame, loader, loaderVersion, icon: instanceIcon });
    if (status) status.textContent = '✔ Instância criada: ' + inst.name;
    toast(`Instância "${inst.name}" criada.`);
    setStatus('Instância criada', 'ok');
    progressSet(100, 'Instância criada');
    state.creatingInstance = false;
    closeInstanceModal();
    await refreshVersions();
    await refreshLaunchSelects();
    if (launchAfter) await launchInstance(inst, null);
  } catch (err) {
    const msg = (err && err.message) || String(err);
    if (status) status.textContent = '✖ ' + msg.split('\n')[0].slice(0, 160);
    toast('Falha ao criar a instância: ' + msg, true);
    setStatus('Falha ao criar instância', 'err');
  } finally {
    state.creatingInstance = false;
    if (btn) { btn.disabled = false; btn.textContent = 'Criar instância'; }
    progressShow(false);
    refreshGameState().catch(() => {});
  }
}

$('#btn-new-instance')?.addEventListener('click', openInstanceModal);
$('#btn-empty-new-instance')?.addEventListener('click', openInstanceModal);
$('#btn-close-instance')?.addEventListener('click', closeInstanceModal);
$('#btn-cancel-instance')?.addEventListener('click', closeInstanceModal);
document.querySelectorAll('[data-close-instance]').forEach(el => el.addEventListener('click', closeInstanceModal));
$('#btn-create-instance')?.addEventListener('click', createInstanceFromForm);
$('#instance-snapshots')?.addEventListener('change', () => {
  renderInstanceVersionOptions();
  refreshInstanceLoaderVersions();
});
$('#instance-version')?.addEventListener('change', refreshInstanceLoaderVersions);
document.querySelectorAll('#instance-loaders .loader-chip').forEach(btn => {
  btn.addEventListener('click', () => selectInstanceLoader(btn.dataset.loader));
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && instanceModalOpen()) closeInstanceModal();
});

// ===== contas =====
async function refreshAccounts() {
  try {
    const data = await samu.listAccounts();
    state.accounts = data || { accounts: [], activeId: null };
    const list = $('#account-list');
    if (!list) return;
    list.innerHTML = '';
    for (const a of (state.accounts.accounts || [])) {
      const item = document.createElement('div');
      item.className = 'list-item';
      const active = a.id === state.accounts.activeId;
      item.innerHTML =
        `<span class="title grow">${esc(a.username)}</span>` +
        `<span class="badge">${a.type === 'msa' ? 'Microsoft' : 'offline'}</span>` +
        (active ? `<span class="badge green">ativa</span>` : `<button class="btn-secondary btn-use">Usar</button>`) +
        `<button class="btn-danger btn-del">Excluir</button>`;
      const useBtn = item.querySelector('.btn-use');
      if (useBtn) useBtn.addEventListener('click', async () => {
        try {
          await samu.setActiveAccount(a.id);
          _skinAccountId = null;
          await refreshAccounts();
        } catch (err) {
          toast((err && err.message) || String(err), true);
        }
      });
      item.querySelector('.btn-del').addEventListener('click', async () => {
        if (!confirm(`Excluir a conta ${a.username}?`)) return;
        try {
          await samu.removeAccount(a.id);
          _skinAccountId = null;
          await refreshAccounts();
        } catch (err) {
          toast((err && err.message) || String(err), true);
        }
      });
      list.appendChild(item);
    }
    if ((state.accounts.accounts || []).length === 0) {
      list.innerHTML = '<p class="muted">Nenhuma conta. Adicione acima para poder jogar.</p>';
    }
  } catch (err) {
    toast('Falha ao carregar contas: ' + ((err && err.message) || err), true);
  }
}

$('#btn-add-account').addEventListener('click', async () => {
  const input = $('#new-account-name');
  const name = input ? input.value.trim() : '';
  try {
    await samu.addOfflineAccount(name);
    if (input) input.value = '';
    _skinAccountId = null;
    toast(`Conta ${name} adicionada`);
    await refreshAccounts();
    await refreshLaunchSelects();
    await resumePendingSkinApply();
  } catch (err) {
    toast((err && err.message) || String(err), true);
  }
});

// Botão Microsoft existe no layout, mas o login MSA ainda não foi implementado.
// Sem isto o clique não fazia nada.
const msLoginBtn = $('#btn-ms-login');
if (msLoginBtn) {
  msLoginBtn.addEventListener('click', () => {
    toast('Login Microsoft ainda não está disponível nesta versão. Use uma conta offline.', true);
  });
}


// ===== skins =====
let pendingSkinData = null; // base64
let pendingSkinVariant = 'classic';
let _skinPreviewDataUrl = null;
let _skinPreviewNick = 'Steve';
let _skin3dModalCtrl = null;
let _skin3dInlineCtrl = null;
let _skin3dBound = false;
let _skinSourceIsLocal = false;
let _skinPreviewVariant = 'classic';
let _skinAccountId = null;
// Skin escolhida quando ainda nao existe conta ativa. Depois de criar a conta,
// aplicamos automaticamente em vez de deixar o usuario repetir o fluxo.
let _pendingSkinApply = null;

function _skin3dApi() {
  return window.SamuSkin3D || window.Skin3D || null;
}

function getAccountList() {
  return (state.accounts && Array.isArray(state.accounts.accounts)) ? state.accounts.accounts : [];
}

function getActiveAccount() {
  const list = getAccountList();
  const activeId = state.accounts && state.accounts.activeId;
  return list.find(a => a.id === activeId) || list[0] || null;
}

/**
 * Guarda a skin escolhida e leva o usuario para criar uma conta offline.
 * Assim que a conta for criada, `resumePendingSkinApply()` aplica a skin.
 */
function _queueSkinApplyForAccount(skin) {
  const label = String((skin && skin.label) || (skin && skin.name) || 'skin');
  _pendingSkinApply = {
    ...skin,
    label,
    variant: skin && skin.variant === 'slim' ? 'slim' : 'classic'
  };
  toast(`Skin ${label} salva. Adicione uma conta offline para aplicá-la.`);
  _setSkinStatus('Skin salva. Adicione uma conta offline na aba Conta para aplicá-la.');
  const tab = document.querySelector('[data-tab="accounts"]');
  if (tab) tab.click();
  setTimeout(() => {
    const input = $('#new-account-name');
    if (input) { try { input.focus(); } catch (_) { /* ignora */ } }
  }, 250);
}

/** Aplica a skin que ficou pendente assim que uma conta é criada. */
async function resumePendingSkinApply() {
  const pending = _pendingSkinApply;
  if (!pending) return false;
  _pendingSkinApply = null;
  try {
    const applied = await samu.applySkin(pending.name, pending.variant);
    if (applied && applied.noAccount) throw new Error('Nenhuma conta ativa');
    state.accounts = await samu.listAccounts().catch(() => state.accounts);
    toast(`Skin ${pending.label} aplicada à conta ativa. Ela aparece no jogo ao iniciar.`);
    _setSkinStatus(`Skin ${pending.label} aplicada. Inicie o jogo para vê-la.`);
    const tab = document.querySelector('[data-tab="skins"]');
    if (tab) tab.click();
    return true;
  } catch (err) {
    console.error('[skins] aplicar skin pendente falhou:', err);
    toast('Conta criada, mas a skin nao foi aplicada: ' + ((err && err.message) ? err.message : err), true);
    _setSkinStatus('Conta criada, mas a skin nao foi aplicada.');
    return false;
  }
}

function getSelectedAccount() {
  const sel = $('#launch-account');
  const id = sel && sel.value;
  const list = getAccountList();
  return list.find(a => a.id === id) || getActiveAccount();
}

function getActiveAccountName() {
  const a = getActiveAccount();
  return (a && (a.username || a.name)) || '';
}

/**
 * O campo de nick é preenchido com a conta ativa, mas não pode apagar um nick
 * digitado manualmente. Só troca quando a conta ativa muda de verdade.
 */
function syncSkinAccount(force) {
  const acc = getActiveAccount();
  const id = acc ? acc.id : '';
  const input = $('#skin-username');
  if (!input) return false;
  if (!force && _skinAccountId === id) return false;
  input.value = acc ? (acc.username || '') : '';
  _skinAccountId = id;
  return true;
}

function currentSkinNick() {
  const manual = ($('#skin-username')?.value || '').trim();
  if (manual) return manual;
  const acc = getActiveAccountName();
  if (acc) return acc;
  const cur = ($('#current-username')?.textContent || '').trim();
  if (cur && cur.toLowerCase() !== 'nenhuma') return cur;
  return 'Steve';
}

function toFileUrl(p) {
  if (!p) return '';
  const norm = String(p).replace(/\\/g, '/');
  if (/^[a-zA-Z]:\//.test(norm)) return 'file:///' + encodeURI(norm);
  if (norm.startsWith('/')) return 'file://' + encodeURI(norm);
  return '';
}

function _setSkinStatus(msg) {
  const el = $('#skin-preview-status');
  if (el) el.textContent = msg;
}
function _setSkinCaption(msg) {
  const el = $('#skin-preview-caption');
  if (el) el.textContent = msg;
}
function _setSkinModalMeta(nick, meta) {
  const nameEl = $('#skin3d-name');
  if (nameEl) nameEl.textContent = nick || 'Steve';
  const subEl = $('#skin3d-sub');
  if (subEl) subEl.textContent = meta;
}

function _normSkinName(s) {
  return String(s || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
}

async function _readLocalSkinDataUrl(nick) {
  const safeNick = String(nick || '').trim();
  if (!safeNick) return null;
  const want = safeNick.toLowerCase();
  const wantNorm = _normSkinName(safeNick);
  // 1) tente resolver pelo caminho conhecido na lista de skins
  try {
    const list = await samu.listSkins();
    const arr = Array.isArray(list) ? list : [];
    const hit = arr.find(s => {
      const n = String((s && (s.name || s.username || s.id)) || '').trim();
      const nl = n.toLowerCase();
      return nl === want || (wantNorm && _normSkinName(n) === wantNorm);
    }) || null;
    if (hit && hit.path) {
      const dataUrl = await samu.readSkinDataUrl(hit.path);
      if (dataUrl && typeof dataUrl === 'string' && dataUrl.startsWith('data:image')) {
        const resolvedName = String((hit.name || hit.username || safeNick) || safeNick).trim() || safeNick;
        return { dataUrl, source: 'local', nick: resolvedName, path: hit.path };
      }
    }
  } catch (_) { /* fallback abaixo */ }
  // 2) fallback: tenta caminho padrão (caso exista no preload)
  try {
    if (typeof samu.skinPath === 'function') {
      const p = await samu.skinPath(safeNick);
      if (p) {
        const dataUrl = await samu.readSkinDataUrl(p);
        if (dataUrl && typeof dataUrl === 'string' && dataUrl.startsWith('data:image')) {
          return { dataUrl, source: 'local', nick: safeNick, path: p };
        }
      }
    }
  } catch (_) { /* sem skin local */ }
  // 3) fallback: monta caminho direto pelo nome sanitizado (caso listSkins falhe/shape diferente)
  try {
    if (typeof samu.readSkinDataUrl === 'function' && typeof samu.skinPath === 'function') {
      const p2 = await samu.skinPath(wantNorm || safeNick);
      if (p2) {
        const dataUrl2 = await samu.readSkinDataUrl(p2);
        if (dataUrl2 && typeof dataUrl2 === 'string' && dataUrl2.startsWith('data:image')) {
          return { dataUrl: dataUrl2, source: 'local', nick: wantNorm || safeNick, path: p2 };
        }
      }
    }
  } catch (_) {}
  return null;
}

async function _findLocalSkinByName(skinName) {
  const want = String(skinName || '').trim();
  if (!want) return null;
  const wantNorm = _normSkinName(want);
  try {
    const list = await samu.listSkins();
    const arr = Array.isArray(list) ? list : [];
    const hit = arr.find(s => {
      const n = String((s && (s.name || s.username || s.id)) || '').trim();
      return n.toLowerCase() === want.toLowerCase() || (wantNorm && _normSkinName(n) === wantNorm);
    });
    if (!hit || !hit.path) return null;
    const dataUrl = await samu.readSkinDataUrl(hit.path);
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image')) return null;
    return { dataUrl, source: 'local', nick: String(hit.name || want), path: hit.path };
  } catch (_) {
    return null;
  }
}

async function detectSkinVariant(src) {
  try {
    const api = _skin3dApi();
    if (!api || typeof api.normalizeSkin !== 'function') return 'classic';
    const dataUrl = String(src || '').startsWith('data:') ? src : 'data:image/png;base64,' + String(src || '');
    const img = await api.loadImage(dataUrl);
    const normalized = api.normalizeSkin(img);
    return normalized.slim ? 'slim' : 'classic';
  } catch (_) {
    return 'classic';
  }
}

function _setPreviewMode(mode) {
  const frame = $('#skin-preview-frame');
  const canvas = $('#skin-3d-canvas');
  const flat = $('#skin-preview');
  const ph = $('#skin-preview-placeholder');
  if (frame) {
    frame.classList.toggle('has-image', mode !== 'empty');
    frame.classList.toggle('mode-3d', mode === '3d');
    frame.classList.toggle('mode-2d', mode === '2d');
  }
  if (canvas) canvas.style.display = mode === '3d' ? 'block' : 'none';
  if (flat) flat.style.display = mode === '2d' ? 'block' : 'none';
  if (ph) ph.style.display = mode === 'empty' ? '' : 'none';
}

let _skinPreviewSeq = 0;

async function showSkinPreview(dataUrl, opts) {
  opts = opts || {};
  const seq = ++_skinPreviewSeq;
  const nick = String(opts.nick || _skinPreviewNick || 'Steve').trim() || 'Steve';
  if (opts.nick) _skinPreviewNick = nick;
  _skinPreviewDataUrl = dataUrl || '';
  if (opts.source) _skinSourceIsLocal = opts.source === 'local';

  if (!dataUrl) {
    _setPreviewMode('empty');
    _setSkinStatus(opts.status || 'Nenhuma textura disponivel para preview.');
    _setSkinCaption(opts.caption || 'Sem skin para mostrar.');
    return false;
  }

  let variant = opts.variant;
  if (!variant || variant === 'auto') variant = await detectSkinVariant(dataUrl);
  if (seq !== _skinPreviewSeq) return false;
  _skinPreviewVariant = variant === 'slim' ? 'slim' : 'classic';

  let rendered3d = false;
  if (!_skin3dInlineCtrl) setupSkin3D();
  if (_skin3dInlineCtrl) {
    try {
      rendered3d = await _skin3dInlineCtrl.setSkin(dataUrl, variant);
    } catch (e) {
      console.warn('[skins] falha ao renderizar 3D inline:', e);
    }
  }
  if (seq !== _skinPreviewSeq) return false;

  if (rendered3d) {
    _setPreviewMode('3d');
    _setSkinStatus(opts.status3d || 'Preview 3D ativo. Clique no boneco para abrir em tela maior.');
  } else {
    const flat = $('#skin-preview');
    if (flat) flat.src = dataUrl;
    _setPreviewMode('2d');
    _setSkinStatus(opts.status2d || 'Preview 2D ativo (3D indisponivel).');
  }
  const sourceLabel = _skinSourceIsLocal ? 'local' : 'online';
  _setSkinCaption(opts.caption || `Preview ${sourceLabel}: ${nick}`);
  return rendered3d;
}

async function resolveSkinTexture(nick, account) {
  const safeNick = (nick || 'Steve').trim() || 'Steve';
  const remoteUrl = `https://mc-heads.net/skin/${encodeURIComponent(safeNick)}`;
  const acc = account || getActiveAccount();
  const accName = String((acc && (acc.username || acc.name)) || '').trim();
  const accSkin = acc && acc.skin && acc.skin.name ? acc.skin : null;
  const nickIsAccount = !!accName && accName.toLowerCase() === safeNick.toLowerCase();

  // 1) skin escolhida para a conta ativa
  if (accSkin && nickIsAccount) {
    const chosen = await _findLocalSkinByName(accSkin.name);
    if (chosen) {
      return {
        ...chosen,
        skinName: accSkin.name,
        variant: accSkin.variant === 'slim' ? 'slim' : 'classic'
      };
    }
  }

  // 2) skin local com o mesmo nick
  const local = await _readLocalSkinDataUrl(safeNick);
  if (local && local.dataUrl) {
    return {
      ...local,
      skinName: local.nick !== safeNick ? local.nick : null,
      variant: (accSkin && nickIsAccount) ? accSkin.variant : 'auto'
    };
  }

  // 3) perfil online (mc-heads) - apenas quando faz sentido consultar a Mojang.
  // Contas offline usam a skin local/padrao do launcher; buscar o nick na internet
  // mostraria a skin de outra pessoa, nao a que aparece no jogo.
  const allowRemote = !(nickIsAccount && acc && acc.type !== 'msa');
  if (allowRemote) {
    const controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    const timer = setTimeout(() => { try { if (controller) controller.abort(); } catch (_) {} }, 8000);
    try {
      const r = await fetch(remoteUrl, { cache: 'no-store', signal: controller ? controller.signal : undefined });
      if (r.ok) {
        const blob = await r.blob();
        const dataUrl = await new Promise((res, rej) => {
          const fr = new FileReader();
          fr.onload = () => res(fr.result);
          fr.onerror = rej;
          fr.readAsDataURL(blob);
        });
        if (typeof dataUrl === 'string' && dataUrl.startsWith('data:image')) {
          return { dataUrl, source: 'remote', nick: safeNick, variant: 'auto' };
        }
      }
    } catch (_) { /* offline/timeout: usa o padrão */ } finally {
      clearTimeout(timer);
    }
  }

  // 4) pele padrão empacotada (sempre funciona offline)
  const variant = (accSkin && nickIsAccount && accSkin.variant === 'slim') ? 'slim' : 'classic';
  const defaults = window.SamuDefaultSkins || {};
  const fallback = (variant === 'slim' ? defaults.alex : defaults.steve) || '';
  return { dataUrl: fallback, source: 'default', nick: safeNick, variant };
}

const OFFICIAL_SKINS = [
  {
    name: 'Samu Oficial',
    file: 'SamuOficial',
    variant: 'classic',
    defaultKey: 'samu',
    caption: 'Skin oficial do SamuLauncher'
  }
];

function bundledOfficialSkins() {
  const defaults = window.SamuDefaultSkins || {};
  return OFFICIAL_SKINS
    .filter(o => typeof defaults[o.defaultKey] === 'string' && defaults[o.defaultKey].startsWith('data:image'))
    .map(o => ({ ...o, dataUrl: defaults[o.defaultKey] }));
}

function renderOfficialSkins(box, activeSkin) {
  if (!box) return;
  const group = box.closest('.skin-group');
  const official = bundledOfficialSkins();
  if (!official.length) {
    box.innerHTML = '';
    if (group) group.classList.add('hidden');
    return;
  }
  if (group) group.classList.remove('hidden');
  box.innerHTML = '';
  for (const o of official) {
    const inUse = !!activeSkin
      && (_normSkinName(activeSkin) === _normSkinName(o.name) || _normSkinName(activeSkin) === _normSkinName(o.file));
    const item = document.createElement('div');
    item.className = 'list-item skin-official';
    item.title = 'Clique para visualizar em 3D';
    item.innerHTML = `
      <div class="item-head">
        <span class="skin-thumb" style="background-image:url('${o.dataUrl}')"></span>
        <span class="title grow">${o.name}</span>
        <span class="badge green">oficial</span>
        ${inUse ? '<span class="badge green">em uso</span>' : '<button class="btn-secondary btn-small btn-apply-official">Aplicar</button>'}
      </div>`;
    item.addEventListener('click', async (e) => {
      if (e.target && e.target.closest && e.target.closest('button')) return;
      try {
        _setSkinStatus(`Carregando preview 3D de ${o.name}...`);
        await showSkinPreview(o.dataUrl, {
          nick: o.name,
          source: 'official',
          variant: o.variant,
          caption: o.caption,
          status3d: o.caption
        });
      } catch (err) {
        console.error('[skins] preview oficial falhou:', err);
        toast('Nao foi possivel carregar o preview da skin oficial.', true);
      }
    });
    const applyBtn = item.querySelector('.btn-apply-official');
    if (applyBtn) applyBtn.addEventListener('click', async (e) => {
      e.preventDefault(); e.stopPropagation();
      try {
        _setSkinStatus(`Aplicando ${o.name}...`);
        if (typeof samu.saveSkin !== 'function' || typeof samu.applySkin !== 'function') {
          throw new Error('API de skins indisponivel nesta build');
        }
        const locals = await samu.listSkins().catch(() => []);
        const alreadySaved = (Array.isArray(locals) ? locals : [])
          .some(s => _normSkinName(String((s && (s.name || s.username)) || '')) === _normSkinName(o.file));
        let applyName = o.file;
        if (!alreadySaved) {
          const b64 = o.dataUrl.replace(/^data:image\/png;base64,/, '');
          const saved = await samu.saveSkin(o.file, b64);
          applyName = (saved && saved.name) || o.file;
        }
        if (!getActiveAccount()) {
          _queueSkinApplyForAccount({ name: applyName, variant: o.variant, label: o.name, dataUrl: o.dataUrl, nick: o.name, source: 'official' });
          await refreshSkins();
          return;
        }
        const applied = await samu.applySkin(applyName, o.variant);
        if (applied && applied.noAccount) {
          _queueSkinApplyForAccount({ name: applyName, variant: o.variant, label: o.name, dataUrl: o.dataUrl, nick: o.name, source: 'official' });
          await refreshSkins();
          return;
        }
        state.accounts = await samu.listAccounts().catch(() => state.accounts);
        toast(`Skin oficial ${o.name} aplicada. Ela aparece no jogo ao iniciar.`);
        await showSkinPreview(o.dataUrl, {
          nick: o.name,
          source: 'official',
          variant: o.variant,
          caption: `Skin aplicada: ${o.name}`,
          status3d: 'Skin aplicada. Inicie o jogo para vê-la.'
        });
        await refreshSkins();
      } catch (err) {
        console.error('[skins] aplicar skin oficial falhou:', err);
        const msg = (err && err.message) ? err.message : 'Falha ao aplicar a skin oficial.';
        toast(msg, true);
        _setSkinStatus('Falha ao aplicar a skin: ' + msg);
      }
    });
    box.appendChild(item);
  }
}

async function refreshSkins() {
  try {
    const box = $('#skin-list');
    if (!box) return;
    const activeAcc = getActiveAccount();
    const activeSkin = activeAcc && activeAcc.skin && activeAcc.skin.name ? activeAcc.skin.name : '';
    renderOfficialSkins($('#official-skin-list'), activeSkin);
    box.innerHTML = '<p class="muted">Carregando skins...</p>';
    if (typeof samu.listSkins !== 'function') {
      box.innerHTML = '<p class="muted">Lista de skins indisponivel nesta build.</p>';
      return;
    }
    const items = await samu.listSkins();
    box.innerHTML = '';
    const officialNames = new Set(bundledOfficialSkins()
      .flatMap(o => [_normSkinName(o.name), _normSkinName(o.file)])
      .filter(Boolean));
    const localItems = (Array.isArray(items) ? items : []).filter(s => {
      const n = String((s && (s.name || s.username)) || '').trim();
      return !n || !officialNames.has(_normSkinName(n));
    });
    if (!localItems.length) {
      box.innerHTML = '<p class="muted">Nenhuma skin pessoal salva. Envie um PNG abaixo para criar a sua.</p>';
      return;
    }

    for (const s of localItems) {
      const item = document.createElement('div');
      item.className = 'list-item';
      const name = String((s && (s.name || s.username)) || 'skin').trim() || 'skin';
      const safeName = name.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
      const safePath = String((s && s.path) || '').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
      const inUse = !!activeSkin && _normSkinName(activeSkin) === _normSkinName(name);
      item.dataset.username = name;
      item.title = 'Clique para visualizar em 3D';
      item.innerHTML = `
        <div class="item-head">
          <span class="title grow">${safeName}</span>
          ${inUse ? '<span class="badge green">em uso</span>' : ''}
          <span class="muted small">clique p/ 3D</span>
          ${inUse ? '' : `<button class="btn-secondary btn-small btn-apply-skin" data-username="${safeName}" data-skin-path="${safePath}">Aplicar</button>`}
          <button class="btn-secondary btn-small btn-remove-skin" data-username="${safeName}" data-skin-path="${safePath}">Remover</button>
        </div>`;
      item.addEventListener('click', async (e) => {
        if (e.target && e.target.closest && e.target.closest('button')) return;
        try {
          _setSkinStatus(`Carregando preview 3D de ${name}...`);
          const dataUrl = s.path ? await samu.readSkinDataUrl(s.path) : '';
          await showSkinPreview(dataUrl, {
            nick: name,
            source: 'local',
            caption: `Skin local: ${name}`
          });
        } catch (err) {
          console.error('[skins] preview da lista falhou:', err);
          toast('Nao foi possivel carregar o preview da skin.', true);
        }
      });
      const applyBtn = item.querySelector('.btn-apply-skin');
      if (applyBtn) applyBtn.addEventListener('click', async (e) => {
        e.preventDefault(); e.stopPropagation();
        const u = e.currentTarget.getAttribute('data-username') || name;
        try {
          _setSkinStatus(`Aplicando ${u}...`);
          const dataUrl = s.path ? await samu.readSkinDataUrl(s.path) : '';
          const variant = await detectSkinVariant(dataUrl);
          if (!getActiveAccount()) {
            _queueSkinApplyForAccount({ name: u, variant, label: u, dataUrl, nick: u, source: 'local' });
            return;
          }
          const applied = await samu.applySkin(u, variant);
          if (applied && applied.noAccount) {
            _queueSkinApplyForAccount({ name: u, variant, label: u, dataUrl, nick: u, source: 'local' });
            return;
          }
          state.accounts = await samu.listAccounts().catch(() => state.accounts);
          toast(`Skin ${u} aplicada. Ela aparece no jogo ao iniciar.`);
          await showSkinPreview(dataUrl, {
            nick: u,
            source: 'local',
            variant,
            caption: `Skin aplicada: ${u}`,
            status3d: 'Skin aplicada. Inicie o jogo para vê-la.'
          });
          await refreshSkins();
        } catch (err) {
          console.error('[skins] aplicar falhou:', err);
          const msg = (err && err.message) ? err.message : 'Falha ao aplicar a skin.';
          toast(msg, true);
          _setSkinStatus('Falha ao aplicar a skin: ' + msg);
        }
      });
      item.querySelector('.btn-remove-skin').addEventListener('click', async (e) => {
        e.preventDefault(); e.stopPropagation();
        const u = e.currentTarget.getAttribute('data-username') || name;
        if (!confirm(`Remover a skin "${u}"?`)) return;
        try {
          if (typeof samu.removeSkin === 'function') await samu.removeSkin(u);
          else throw new Error('API de remover skin indisponivel');
          toast(`Skin ${u} removida.`);
          const curNick = currentSkinNick();
          if (curNick && curNick.toLowerCase() === String(u).toLowerCase()) {
            _skinPreviewDataUrl = null;
            _skinSourceIsLocal = false;
          }
          // o main limpa a referência da conta se a skin removida estava em uso
          state.accounts = await samu.listAccounts().catch(() => state.accounts);
          await refreshSkins();
          await refreshCurrentSkin();
        } catch (err) {
          console.error('[skins] remover falhou:', err);
          toast((err && err.message) ? err.message : 'Falha ao remover a skin.', true);
        }
      });
      box.appendChild(item);
    }
  } catch (err) {
    console.error('[skins] refreshSkins falhou:', err);
    const box = $('#skin-list');
    if (box) box.innerHTML = `<p class="muted">Falha ao carregar skins: ${String((err && err.message) ? err.message : err).replace(/</g,'&lt;')}</p>`;
  }
}

async function refreshCurrentSkin(forNick) {
  try {
    const nick = String(forNick || currentSkinNick() || '').trim() || 'Steve';
    _skinPreviewNick = nick;
    const cu = $('#current-username');
    if (cu) cu.textContent = getActiveAccountName() || 'Nenhuma';
    const nickInput = $('#skin-username');
    if (nickInput && !nickInput.value.trim() && nick && nick !== 'Steve') nickInput.value = nick;
    _setSkinStatus('Carregando preview 3D...');

    const info = await resolveSkinTexture(nick);
    const caption = info.skinName
      ? `Skin da conta: ${info.skinName} (${nick})`
      : `Preview ${info.source === 'local' ? 'local' : (info.source === 'default' ? 'padrao' : 'online')}: ${nick}`;

    await showSkinPreview(info.dataUrl, {
      nick,
      source: info.source,
      variant: info.variant,
      caption,
      status3d: info.source === 'default'
        ? 'Preview 3D (skin padrao). Envie um PNG para personalizar.'
        : 'Preview 3D ativo. Clique no boneco para abrir em tela maior.'
    });
  } catch (err) {
    console.error('[skins] refreshCurrentSkin falhou:', err);
    _setPreviewMode('empty');
    _setSkinStatus('Erro ao carregar preview da skin.');
    _setSkinCaption('Nao foi possivel carregar o preview.');
  }
}

async function openSkin3D(forceNick) {
  try {
    const nick = (forceNick || _skinPreviewNick || currentSkinNick()).trim() || 'Steve';
    const modal = $('#skin3d-modal');
    if (!modal) return;
    modal.classList.remove('hidden');
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
    _setSkinModalMeta(nick, 'Carregando textura...');

    if (!_skinPreviewDataUrl || (forceNick && forceNick !== _skinPreviewNick)) {
      const info = await resolveSkinTexture(nick);
      _skinPreviewDataUrl = info.dataUrl || '';
      _skinPreviewNick = nick;
      _skinSourceIsLocal = info.source === 'local';
      // tambem sincroniza o preview inline
      await refreshCurrentSkin(nick);
    }

    const api = _skin3dApi();
    if (!api) {
      _setSkinModalMeta(nick, 'Modulo 3D nao carregou. O preview 2D continua disponivel na aba.');
      return;
    }
    if (!_skin3dModalCtrl) setupSkin3D();
    if (!_skin3dModalCtrl || !_skinPreviewDataUrl) {
      _setSkinModalMeta(nick, 'Nenhuma textura PNG encontrada para este nick. Salve uma skin local ou use um nick com skin online.');
      return;
    }

    // espera o layout do modal para medir o canvas corretamente
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const ok = await _skin3dModalCtrl.setSkin(_skinPreviewDataUrl, _skinPreviewVariant);
    _skin3dModalCtrl.resize();
    _skin3dModalCtrl.resetView();
    const mode = $('#skin3d-mode');
    if (mode) mode.textContent = _skin3dModalCtrl.getSlim() ? 'Modelo: slim' : 'Modelo: classic';
    const autoBtn = $('#btn-skin3d-autorotate');
    if (autoBtn) autoBtn.textContent = _skin3dModalCtrl.getAutoRotate() ? 'Pausar giro' : 'Retomar giro';
    _setSkinModalMeta(nick, ok
      ? 'Arraste para girar. Use a rodinha para zoom. Duplo clique reseta.'
      : 'Nao foi possivel renderizar esta textura em 3D.');
  } catch (err) {
    console.error('[skins] openSkin3D falhou:', err);
    _setSkinModalMeta(_skinPreviewNick || 'Steve', 'Erro ao abrir preview 3D.');
  }
}

function closeSkin3D() {
  const modal = $('#skin3d-modal');
  if (modal) {
    modal.classList.add('hidden');
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
  }
}

function setupSkin3D() {
  const api = _skin3dApi();
  const inlineCanvas = $('#skin-3d-canvas');
  if (api && inlineCanvas && !_skin3dInlineCtrl) {
    try {
      _skin3dInlineCtrl = api.mount(inlineCanvas, { autoRotate: false, interactive: false, zoom: 0.94 });
    } catch (e) {
      console.warn('[skins] mount inline falhou:', e);
    }
  }
  const modalCanvas = $('#skin-3d-canvas-large') || $('#skin3d-modal-canvas');
  if (api && modalCanvas && !_skin3dModalCtrl) {
    try {
      _skin3dModalCtrl = api.mount(modalCanvas, { autoRotate: false, interactive: true });
    } catch (e) {
      console.warn('[skins] mount modal falhou:', e);
    }
  }

  if (_skin3dBound) return;
  _skin3dBound = true;

  const open = () => { openSkin3D().catch((err) => { console.error('[skins] openSkin3D falhou:', err); }); };
  const openBtn = $('#btn-open-skin3d');
  if (openBtn) openBtn.addEventListener('click', (e) => { if (e && e.preventDefault) e.preventDefault(); open(); });
  const openBigBtn = $('#btn-open-skin-3d');
  if (openBigBtn) openBigBtn.addEventListener('click', open);

  const frame = $('#skin-preview-frame');
  if (frame) {
    frame.addEventListener('click', (e) => {
      if (e.target && e.target.closest && e.target.closest('button,input,a')) return;
      open();
    });
    frame.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
    });
  }

  const close = () => closeSkin3D();
  ['#btn-close-skin3d', '#skin3d-close'].forEach((sel) => {
    const el = $(sel);
    if (el) el.addEventListener('click', close);
  });
  const backdrop = document.querySelector('#skin3d-modal .skin3d-backdrop');
  if (backdrop) backdrop.addEventListener('click', close);
  const modal = $('#skin3d-modal');
  if (modal) modal.addEventListener('click', (e) => {
    const t = e.target;
    if (t && t.getAttribute && t.getAttribute('data-skin3d-close') === '1') closeSkin3D();
  });

  const resetBtn = $('#btn-skin3d-reset');
  if (resetBtn) resetBtn.addEventListener('click', () => { if (_skin3dModalCtrl) _skin3dModalCtrl.resetView(); });
  const autoBtn = $('#btn-skin3d-autorotate');
  if (autoBtn) autoBtn.addEventListener('click', () => {
    if (!_skin3dModalCtrl) return;
    const on = !_skin3dModalCtrl.getAutoRotate();
    _skin3dModalCtrl.setAutoRotate(on);
    autoBtn.textContent = on ? 'Pausar giro' : 'Retomar giro';
  });

  const inlineRotateBtn = $('#btn-rotate-skin');
  if (inlineRotateBtn) {
    const syncRotateBtn = () => {
      const on = !!(_skin3dInlineCtrl && _skin3dInlineCtrl.getAutoRotate());
      inlineRotateBtn.classList.toggle('active', on);
      inlineRotateBtn.setAttribute('aria-pressed', String(on));
      inlineRotateBtn.title = on ? 'Parar giro automático' : 'Girar automaticamente';
    };
    inlineRotateBtn.addEventListener('click', () => {
      if (!_skin3dInlineCtrl) return;
      _skin3dInlineCtrl.setAutoRotate(!_skin3dInlineCtrl.getAutoRotate());
      syncRotateBtn();
    });
    syncRotateBtn();
  }

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const m = $('#skin3d-modal');
    if (m && !m.classList.contains('hidden')) closeSkin3D();
  });
}

async function saveCurrentSkin() {
  const nickInput = $('#skin-username');
  const username = (nickInput ? nickInput.value : '').trim() || getActiveAccountName() || 'Steve';
  if (nickInput && !nickInput.value.trim() && username) nickInput.value = username;
  if (!pendingSkinData) {
    _setSkinStatus('Selecione um arquivo .png primeiro.');
    return toast('Selecione um arquivo .png primeiro.', true);
  }
  try {
    _setSkinStatus('Salvando skin...');
    const saved = await samu.saveSkin(username, pendingSkinData);
    const savedName = (saved && saved.name) || username;
    const variant = pendingSkinVariant === 'slim' ? 'slim' : 'classic';
    const dataUrl = 'data:image/png;base64,' + pendingSkinData;

    // associa a skin salva à conta ativa (offline: metadados locais; MSA: envia à Mojang)
    const active = getActiveAccount();
    const isActiveName = !!active && String(active.username || '').toLowerCase() === username.toLowerCase();
    if (isActiveName) {
      try {
        await samu.applySkin(savedName, variant);
        state.accounts = await samu.listAccounts().catch(() => state.accounts);
        toast(`Skin ${savedName} aplicada à conta ${active.username}.`);
      } catch (applyErr) {
        console.warn('[skins] skin salva, mas applySkin falhou:', applyErr);
        toast('Skin salva, mas nao foi aplicada: ' + ((applyErr && applyErr.message) ? applyErr.message : applyErr), true);
      }
    } else {
      toast(`Skin salva como ${savedName}.`);
    }

    const cu = $('#current-username');
    if (cu) cu.textContent = getActiveAccountName() || 'Nenhuma';
    const caption = isActiveName ? `Skin aplicada: ${savedName}` : `Skin salva localmente: ${savedName}`;
    _setSkinCaption(caption);

    await showSkinPreview(dataUrl, {
      nick: username,
      source: 'local',
      variant,
      caption,
      status3d: isActiveName ? 'Skin salva e aplicada à conta ativa.' : 'Skin salva. Use "Aplicar" na lista para usar na conta ativa.'
    });

    pendingSkinData = null;
    pendingSkinVariant = 'classic';
    const sf = $('#skin-file'); if (sf) sf.value = '';
    await refreshSkins();
  } catch (err) {
    console.error('[skins] saveCurrentSkin falhou:', err);
    toast((err && err.message) ? err.message : 'Falha ao salvar a skin.', true);
    _setSkinStatus('Falha ao salvar a skin: ' + ((err && err.message) ? err.message : err));
  }
}

function ensureSkinsInitialized() {
  if (skinsBooted) return Promise.resolve();
  if (skinsInitPromise) return skinsInitPromise;
  skinsInitPromise = loadSkinAssets()
    .then(() => initSkins())
    .then(() => { skinsBooted = true; })
    .catch((err) => {
      console.error('[skins] inicialização falhou:', err);
      if (typeof _setSkinStatus === 'function') {
        _setSkinStatus('Falha ao carregar o módulo de skins. Veja o console (Ctrl+Shift+I).');
      }
    })
    .finally(() => { skinsInitPromise = null; });
  return skinsInitPromise;
}

/** Carrega default-skins.js e skin3d.js só quando a aba Skins é aberta. */
function loadSkinAssets() {
  if (window.SamuSkin3D || window.Skin3D) return Promise.resolve();
  if (skinAssetsPromise) return skinAssetsPromise;
  const loadScript = (src) => new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = src;
    el.onload = () => resolve();
    el.onerror = () => reject(new Error(`Falha ao carregar ${src}`));
    document.body.appendChild(el);
  });
  skinAssetsPromise = loadScript('default-skins.js')
    .then(() => loadScript('skin3d.js'))
    .catch((err) => { skinAssetsPromise = null; throw err; });
  return skinAssetsPromise;
}

async function initSkins() {
  try {
    setupSkin3D();

    // Se a tela inicial falhou, ainda precisamos da conta ativa para a skin.
    if (!state.accounts || !Array.isArray(state.accounts.accounts) || state.accounts.accounts.length === 0) {
      state.accounts = await samu.listAccounts().catch(() => state.accounts);
    }
    syncSkinAccount(true);

    const cu = $('#current-username');
    if (cu) cu.textContent = getActiveAccountName() || 'Nenhuma';

    const saveBtn = $('#btn-save-skin');
    if (saveBtn) saveBtn.addEventListener('click', saveCurrentSkin);

    const refreshBtn = $('#btn-refresh-skins');
    if (refreshBtn) refreshBtn.addEventListener('click', () => {
      refreshSkins().catch(console.error);
      refreshCurrentSkin().catch(console.error);
    });

    const nickInput = $('#skin-username');
    if (nickInput) {
      let t = null;
      nickInput.addEventListener('input', () => {
        clearTimeout(t);
        t = setTimeout(() => { refreshCurrentSkin().catch(console.error); }, 450);
      });
      nickInput.addEventListener('change', () => { refreshCurrentSkin().catch(console.error); });
    }

    const fileInput = $('#skin-file');
    if (fileInput) fileInput.addEventListener('change', async (e) => {
      try {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        if (!/\.png$/i.test(file.name)) {
          toast('Selecione um arquivo .png de skin.', true);
          fileInput.value = '';
          return;
        }
        // Auto-fill nick if empty
        const nickEl = $('#skin-username');
        if (nickEl && !nickEl.value.trim()) {
          const guessed = getActiveAccountName() || (file.name.replace(/\.png$/i,'').trim()) || 'Steve';
          nickEl.value = guessed;
        }
        // Read as base64
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let bin = '';
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
        pendingSkinData = btoa(bin);

        const localUrl = URL.createObjectURL(file);
        const nickNow = ($('#skin-username')?.value || '').trim() || getActiveAccountName() || 'Steve';
        pendingSkinVariant = await detectSkinVariant(localUrl);
        _setSkinCaption(`Arquivo selecionado: ${file.name}`);
        _setSkinStatus('Renderizando preview 3D...');

        await showSkinPreview(localUrl, {
          nick: nickNow,
          source: 'local',
          variant: pendingSkinVariant,
          caption: `Arquivo selecionado: ${file.name}`,
          status3d: 'Preview 3D ativo. Clique em "Salvar skin" para guardar.'
        });
      } catch (err) {
        console.error('[skins] erro ao ler arquivo:', err);
        toast('Falha ao ler o arquivo da skin.', true);
        _setSkinStatus('Falha ao ler arquivo da skin.');
      }
    });

    // Initial load
    const initialNick = getActiveAccountName() || 'Steve';
    await refreshSkins();
    await refreshCurrentSkin(initialNick);
  } catch (err) {
    console.error('[skins] initSkins falhou:', err);
    _setSkinStatus('Falha ao inicializar modulo de skins. Veja o console (Ctrl+Shift+I).');
  }
}

// ===== mods =====
const MODS_PAGE_SIZE = 16;
const MODS_SOURCE_LABEL = { modrinth: 'Modrinth', curseforge: 'CurseForge' };
const MODS_TYPE_LABEL = { mod: 'Mod', modpack: 'Modpack', resourcepack: 'Resource pack', shader: 'Shader' };
const MODS_KIND_LABEL = { mods: 'Mods', resourcepacks: 'Resource packs', shaderpacks: 'Shaders' };

const modsState = {
  booted: false,
  initPromise: null,
  loading: false,
  seq: 0,
  source: 'modrinth',
  type: 'mod',
  sort: 'relevance',
  query: '',
  page: 0,
  results: [],
  total: 0,
  hasMore: false,
  instanceId: null,
  instances: [],
  jobs: [],
  jobStatus: new Map(),
  installed: null,
  project: null,
  versions: [],
  versionSeq: 0,
  installing: false
};
let modsSearchTimer = null;

function modsSafeUrl(value) {
  const url = String(value || '');
  return /^https?:\/\//i.test(url) ? url : '';
}

function modsFormatCount(value) {
  const n = Number(value) || 0;
  if (n >= 1e9) return (n / 1e9).toFixed(1).replace('.', ',') + ' bi';
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace('.', ',') + ' mi';
  if (n >= 1000) return (n / 1000).toFixed(1).replace('.', ',') + ' mil';
  return String(n);
}

function modsFormatBytes(value) {
  const n = Number(value) || 0;
  if (n >= 1024 * 1024 * 1024) return (n / 1024 / 1024 / 1024).toFixed(2).replace('.', ',') + ' GB';
  if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(1).replace('.', ',') + ' MB';
  if (n >= 1024) return Math.round(n / 1024) + ' KB';
  return n + ' B';
}

function modsFormatDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function modsGameLabel(instance) {
  if (!instance) return 'sem instância';
  const loader = instance.loader ? (LOADER_LABEL[instance.loader] || instance.loader) : 'Vanilla';
  return `${instance.baseGame || instance.versionId || '?'} · ${loader}`;
}

function modsCurrentInstance() {
  return modsState.instances.find(i => i.id === modsState.instanceId) || null;
}

function modsCanInstall() {
  const instance = modsCurrentInstance();
  if (!instance) return false;
  if (modsState.type === 'mod' || modsState.type === 'modpack') return !!instance.loader;
  return true;
}

function modsAvatarHtml(project, large) {
  const title = String((project && project.title) || '?').trim();
  const raw = (title.charAt(0) || '?').toUpperCase();
  const initial = /[A-Z0-9]/.test(raw) ? raw : '?';
  const icon = modsSafeUrl(project && project.iconUrl);
  if (icon) {
    return `<img src="${esc(icon)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.parentElement.textContent='${initial}'">`;
  }
  return esc(initial);
}

function renderModsFilterState() {
  document.querySelectorAll('.mods-source').forEach((btn) => {
    const active = btn.dataset.modsSource === modsState.source;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
  document.querySelectorAll('.mods-type-chip').forEach((btn) => {
    const active = btn.dataset.modsType === modsState.type;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
  const badge = $('#mods-source-badge');
  if (badge) badge.textContent = MODS_SOURCE_LABEL[modsState.source] || 'Modrinth';
  const hint = $('#mods-filter-hint');
  if (!hint) return;
  const instance = modsCurrentInstance();
  if (!instance) {
    hint.textContent = 'Navegação livre: crie uma instância para instalar.';
    return;
  }
  if ((modsState.type === 'mod' || modsState.type === 'modpack') && !instance.loader) {
    hint.textContent = `${modsGameLabel(instance)} · instância vanilla não aceita mods`;
    return;
  }
  hint.textContent = modsGameLabel(instance);
}

function renderModsJobs() {
  const box = $('#mods-jobs');
  const count = $('#mods-jobs-count');
  if (!box) return;
  const active = modsState.jobs.filter(j => j.status === 'queued' || j.status === 'running').length;
  if (count) count.textContent = String(active);
  if (!modsState.jobs.length) {
    box.innerHTML = '<div class="muted small">Nenhum download ativo.</div>';
    return;
  }
  box.innerHTML = modsState.jobs.map((job) => {
    const status = ['queued', 'running', 'done', 'error', 'canceled'].includes(job.status) ? job.status : 'running';
    const pct = Math.max(0, Math.min(100, Math.round(Number(job.pct) || 0)));
    const subtitle = [job.instanceName, job.detail].filter(Boolean).join(' · ');
    const canCancel = status === 'queued' || status === 'running';
    return `<div class="mods-job ${status}">
      <div class="mods-job-top">
        <div style="min-width:0;">
          <div class="mods-job-title">${esc(job.title || 'Download')}</div>
          <div class="mods-job-sub">${esc(subtitle)}</div>
        </div>
        <span class="mods-job-pct">${pct}%</span>
      </div>
      <div class="mods-job-track"><div class="mods-job-fill" style="width:${pct}%"></div></div>
      ${job.error ? `<div class="mods-job-sub" style="color:#ffb4ae;">${esc(job.error)}</div>` : ''}
      ${canCancel ? `<div class="mods-job-actions"><button class="mods-job-cancel" type="button" data-job-cancel="${esc(job.id)}">Cancelar</button></div>` : ''}
    </div>`;
  }).join('');
}

function renderModsInstalled() {
  const box = $('#mods-installed');
  const count = $('#mods-installed-count');
  const sub = $('#mods-installed-sub');
  if (!box) return;
  const installed = modsState.installed;
  if (!installed) {
    if (count) count.textContent = '0';
    if (sub) sub.textContent = modsState.instanceId ? 'Carregando...' : 'Selecione uma instância.';
    box.innerHTML = '<div class="muted small">—</div>';
    return;
  }
  if (sub) sub.textContent = `${installed.instance.name} · ${modsGameLabel(installed.instance)}`;
  if (count) count.textContent = String(installed.total || 0);
  const groups = ['mods', 'resourcepacks', 'shaderpacks'];
  const blocks = [];
  for (const key of groups) {
    const list = installed[key] || [];
    if (!list.length) continue;
    const rows = list.slice(0, 8).map((file) => `<div class="mods-file">
      <span class="mods-file-name" title="${esc(file.name)}">${esc(file.name)}</span>
      <span class="mods-file-size">${modsFormatBytes(file.size)}</span>
      <button class="mods-file-remove" type="button" title="Remover" aria-label="Remover ${esc(file.name)}" data-content-kind="${key}" data-content-name="${esc(file.name)}">&#10005;</button>
    </div>`).join('');
    const more = list.length > 8 ? `<div class="mods-installed-more">e mais ${list.length - 8} arquivo(s)</div>` : '';
    blocks.push(`<div class="mods-installed-group"><div class="mods-installed-label">${MODS_KIND_LABEL[key] || key} (${list.length})</div>${rows}${more}</div>`);
  }
  box.innerHTML = blocks.length ? blocks.join('') : '<div class="muted small">Nenhum conteúdo instalado ainda.</div>';
}

function modsLoadingHtml(text) {
  return `<div class="mods-loading"><span class="mods-spinner"></span><span>${esc(text || 'Buscando...')}</span></div>`;
}

function renderModsResults() {
  const box = $('#mods-results');
  const info = $('#mods-result-info');
  const more = $('#btn-mods-more');
  if (!box) return;
  renderModsFilterState();
  if (info) {
    const instance = modsCurrentInstance();
    const label = `${MODS_SOURCE_LABEL[modsState.source]} · ${MODS_TYPE_LABEL[modsState.type]}`;
    const filter = instance ? modsGameLabel(instance) : 'sem filtro de versão';
    if (modsState.loading && !modsState.results.length) info.textContent = 'Buscando...';
    else if (modsState.results.length) info.textContent = `${modsState.total || modsState.results.length} resultado(s) · ${label} · ${filter}`;
    else info.textContent = `${label} · ${filter}`;
  }
  if (more) more.classList.toggle('hidden', !modsState.hasMore || modsState.loading);
  if (modsState.loading && !modsState.results.length) {
    box.innerHTML = modsLoadingHtml('Buscando conteúdo...');
    return;
  }
  if (!modsState.results.length) {
    const noInstance = !modsState.instanceId;
    box.innerHTML = `<div class="mods-empty">
      <span class="mods-empty-icon">&#128230;</span>
      <div>
        <div class="mods-empty-title">${noInstance ? 'Crie uma instância para instalar' : 'Nenhum resultado'}</div>
        <div class="muted small">${noInstance ? 'Você pode navegar, mas a instalação precisa de uma instância.' : 'Tente outro termo, fonte ou tipo de conteúdo.'}</div>
      </div>
      ${noInstance ? '<button class="btn-secondary" type="button" data-mods-go-instances>Ir para Instâncias</button>' : '<button class="btn-secondary" type="button" data-mods-retry>Tentar de novo</button>'}
    </div>`;
    return;
  }
  const canInstall = modsCanInstall();
  const disabledTitle = !modsState.instanceId
    ? 'Crie/abra uma instância para instalar.'
    : 'Esta instância é vanilla. Use uma instância com Fabric, Forge, NeoForge ou Quilt.';
  box.innerHTML = modsState.results.map((project, index) => {
    const meta = [];
    meta.push(`&#11015; ${modsFormatCount(project.downloads)}`);
    if (project.follows) meta.push(`&#9825; ${modsFormatCount(project.follows)}`);
    if (project.gameVersions && project.gameVersions.length) meta.push(esc(project.gameVersions.slice(0, 3).join(', ')));
    if (project.categories && project.categories.length) meta.push(esc(project.categories.slice(0, 2).join(' · ')));
    return `<article class="mods-card" data-mod-index="${index}">
      <div class="mods-avatar">${modsAvatarHtml(project)}</div>
      <div class="mods-card-main">
        <div class="mods-card-top">
          <span class="mods-card-title">${esc(project.title)}</span>
          ${project.author ? `<span class="mods-card-author">por ${esc(project.author)}</span>` : ''}
        </div>
        <div class="mods-card-desc">${esc(project.description || 'Sem descrição.')}</div>
        <div class="mods-card-meta">${meta.map(x => `<span>${x}</span>`).join('')}</div>
      </div>
      <div class="mods-card-actions">
        <button class="btn-primary mods-install-btn" type="button" data-mod-install="${index}" ${canInstall ? '' : 'disabled'} title="${canInstall ? 'Escolher versão e instalar' : disabledTitle}">Instalar</button>
      </div>
    </article>`;
  }).join('');
}

async function refreshModsInstances() {
  const list = await samu.listInstances();
  modsState.instances = Array.isArray(list) ? list : [];
  let saved = '';
  try { saved = localStorage.getItem('samu-mods-instance') || ''; } catch (_) { /* ignora */ }
  const preferred = modsState.instanceId || saved;
  const chosen = modsState.instances.find(i => i.id === preferred) || modsState.instances[0] || null;
  modsState.instanceId = chosen ? chosen.id : null;
  if (chosen) {
    try { localStorage.setItem('samu-mods-instance', chosen.id); } catch (_) { /* ignora */ }
  }
  const select = $('#mods-instance');
  if (select) {
    select.innerHTML = modsState.instances.length
      ? modsState.instances.map(i => `<option value="${esc(i.id)}">${esc((i.icon || '') + ' ' + (i.name || 'Instância'))} — ${esc(modsGameLabel(i))}</option>`).join('')
      : '<option value="">Nenhuma instância criada</option>';
    select.value = modsState.instanceId || '';
    select.disabled = !modsState.instances.length;
  }
  const modalSelect = $('#mods-modal-instance');
  if (modalSelect && !modalSelect.closest('.hidden')) {
    modalSelect.innerHTML = modsState.instances.map(i => `<option value="${esc(i.id)}">${esc((i.icon || '') + ' ' + (i.name || 'Instância'))} — ${esc(modsGameLabel(i))}</option>`).join('');
    if (modsState.instanceId) modalSelect.value = modsState.instanceId;
  }
  renderModsFilterState();
}

async function refreshModsInstalled() {
  const wanted = modsState.instanceId;
  if (!wanted) {
    modsState.installed = null;
    renderModsInstalled();
    return;
  }
  try {
    const installed = await samu.listInstanceContent(wanted);
    if (wanted !== modsState.instanceId) return;
    if (installed && installed.instance && installed.instance.id === wanted) {
      modsState.installed = installed;
    } else {
      modsState.installed = null;
    }
  } catch (err) {
    if (wanted !== modsState.instanceId) return;
    console.error('[mods] falha ao listar conteúdo:', err);
    modsState.installed = null;
  }
  renderModsInstalled();
}

async function refreshModsJobs() {
  try {
    const jobs = await samu.listModJobs();
    if (Array.isArray(jobs)) {
      modsState.jobs = jobs;
      for (const job of jobs) {
        if (!modsState.jobStatus.has(job.id)) modsState.jobStatus.set(job.id, job.status);
      }
    }
  } catch (err) {
    console.error('[mods] falha ao listar downloads:', err);
  }
  renderModsJobs();
}

function upsertModsJob(job) {
  if (!job || !job.id) return;
  const previous = modsState.jobStatus.get(job.id);
  modsState.jobStatus.set(job.id, job.status);
  const index = modsState.jobs.findIndex(j => j.id === job.id);
  if (index >= 0) modsState.jobs[index] = { ...modsState.jobs[index], ...job };
  else modsState.jobs.unshift(job);
  modsState.jobs = modsState.jobs.slice(0, 12);
  if (previous && previous !== job.status) {
    if (job.status === 'done') {
      toast(`Instalado: ${job.title}`);
      if (job.instanceId === modsState.instanceId) refreshModsInstalled();
    } else if (job.status === 'error') {
      toast(`Falha em ${job.title}: ${job.error || 'erro no download'}`, true);
    } else if (job.status === 'canceled') {
      toast(`Download cancelado: ${job.title}`);
    }
  }
  renderModsJobs();
}

async function modsSearch({ append = false } = {}) {
  if (typeof samu.searchMods !== 'function') return;
  const seq = ++modsState.seq;
  modsState.loading = true;
  if (!append) {
    modsState.results = [];
    modsState.page = 0;
  }
  renderModsResults();
  try {
    const data = await samu.searchMods({
      source: modsState.source,
      type: modsState.type,
      sort: modsState.sort,
      query: modsState.query,
      page: append ? modsState.page + 1 : 0,
      limit: MODS_PAGE_SIZE,
      instanceId: modsState.instanceId
    });
    if (seq !== modsState.seq) return;
    const results = (data && Array.isArray(data.results)) ? data.results : [];
    modsState.results = append ? modsState.results.concat(results) : results;
    modsState.page = Number(data && data.page) || 0;
    modsState.total = Number(data && data.total) || modsState.results.length;
    modsState.hasMore = !!(data && data.hasMore);
  } catch (err) {
    if (seq !== modsState.seq) return;
    modsState.results = [];
    modsState.total = 0;
    modsState.hasMore = false;
    const box = $('#mods-results');
    if (box) {
      box.innerHTML = `<div class="mods-empty">
        <span class="mods-empty-icon">&#9888;&#65039;</span>
        <div>
          <div class="mods-empty-title">N&atilde;o foi poss&iacute;vel buscar</div>
          <div class="muted small">${esc((err && err.message) || String(err))}</div>
        </div>
        <button class="btn-secondary" type="button" data-mods-retry>Tentar de novo</button>
      </div>`;
    }
    toast('Busca de mods falhou: ' + ((err && err.message) || err), true);
  } finally {
    if (seq === modsState.seq) {
      modsState.loading = false;
      renderModsResults();
    }
  }
}

async function ensureModsInitialized() {
  if (modsState.initPromise) return modsState.initPromise;
  modsState.booted = true;
  modsState.initPromise = (async () => {
    const before = modsState.instanceId;
    await refreshModsInstances();
    await Promise.allSettled([refreshModsJobs(), refreshModsInstalled()]);
    if (before !== modsState.instanceId || !modsState.results.length) {
      await modsSearch();
    } else {
      renderModsResults();
    }
  })().catch((err) => {
    console.error('[mods] inicialização falhou:', err);
    toast('Falha ao carregar a aba Mods: ' + ((err && err.message) || err), true);
  }).finally(() => {
    modsState.initPromise = null;
  });
  return modsState.initPromise;
}

function populateModsModalInstances() {
  const select = $('#mods-modal-instance');
  if (!select) return;
  if (!modsState.instances.length) {
    select.innerHTML = '<option value="">Nenhuma instância</option>';
    select.disabled = true;
    return;
  }
  select.disabled = false;
  select.innerHTML = modsState.instances.map(i => `<option value="${esc(i.id)}">${esc((i.icon || '') + ' ' + (i.name || 'Instância'))} — ${esc(modsGameLabel(i))}</option>`).join('');
  select.value = modsState.instanceId || modsState.instances[0].id;
}

function openModsModal(project) {
  if (!project) return;
  if (!modsState.instances.length) {
    toast('Crie uma instância antes de instalar conteúdo.', true);
    return;
  }
  modsState.project = project;
  modsState.versions = [];
  const modal = $('#mods-modal');
  if (!modal) return;
  const title = $('#mods-modal-title');
  const sub = $('#mods-modal-sub');
  const name = $('#mods-modal-name');
  const author = $('#mods-modal-author');
  const type = $('#mods-modal-type');
  const icon = $('#mods-modal-icon');
  if (title) title.textContent = `Instalar ${MODS_TYPE_LABEL[project.type] || 'conteúdo'}`;
  if (sub) sub.textContent = 'Escolha a instância e a versão compatível.';
  if (name) name.textContent = project.title || '';
  if (author) author.textContent = project.author ? `por ${project.author}` : (MODS_SOURCE_LABEL[project.source] || '');
  if (type) type.textContent = MODS_TYPE_LABEL[project.type] || 'Conteúdo';
  if (icon) icon.innerHTML = modsAvatarHtml(project, true);
  populateModsModalInstances();
  const versionSelect = $('#mods-modal-version');
  if (versionSelect) {
    versionSelect.innerHTML = '<option value="">Carregando...</option>';
    versionSelect.disabled = true;
  }
  const status = $('#mods-modal-status');
  if (status) { status.textContent = ''; status.style.color = ''; }
  const info = $('#mods-modal-info');
  if (info) info.textContent = '';
  const install = $('#btn-install-mods');
  if (install) { install.disabled = true; install.textContent = 'Instalar'; }
  modal.classList.remove('hidden');
  modal.setAttribute('aria-hidden', 'false');
  loadModsModalVersions().catch(() => {});
}

function closeModsModal() {
  const modal = $('#mods-modal');
  if (!modal) return;
  modal.classList.add('hidden');
  modal.setAttribute('aria-hidden', 'true');
  modsState.project = null;
  modsState.versions = [];
  modsState.versionSeq++;
}

async function loadModsModalVersions() {
  const project = modsState.project;
  if (!project) return;
  const select = $('#mods-modal-version');
  const status = $('#mods-modal-status');
  const info = $('#mods-modal-info');
  const install = $('#btn-install-mods');
  const instanceId = $('#mods-modal-instance')?.value || modsState.instanceId;
  if (!instanceId) return;
  const seq = ++modsState.versionSeq;
  if (select) { select.innerHTML = '<option value="">Carregando...</option>'; select.disabled = true; }
  if (status) { status.style.color = ''; status.textContent = 'Buscando versões compatíveis...'; }
  if (info) info.textContent = '';
  if (install) install.disabled = true;
  try {
    const data = await samu.listModVersions({
      source: project.source,
      type: project.type,
      projectId: project.id,
      instanceId
    });
    if (seq !== modsState.versionSeq || !modsState.project || modsState.project.id !== project.id) return;
    const versions = (data && Array.isArray(data.versions)) ? data.versions : [];
    modsState.versions = versions;
    if (!versions.length) {
      if (select) { select.innerHTML = '<option value="">Nenhuma versão compatível</option>'; select.disabled = true; }
      if (status) status.textContent = 'Nenhuma versão compatível com a instância escolhida.';
      updateModsModalInfo();
      return;
    }
    if (select) {
      select.disabled = false;
      select.innerHTML = versions.map(v => `<option value="${esc(v.id)}">${esc(v.versionNumber || v.name || v.id)} · ${esc(v.releaseType || 'release')} · ${modsFormatBytes(v.fileSize)}</option>`).join('');
      select.value = versions[0].id;
    }
    if (status) status.textContent = versions.length === 1 ? '1 versão compatível.' : `${versions.length} versões compatíveis.`;
    updateModsModalInfo();
  } catch (err) {
    if (seq !== modsState.versionSeq) return;
    modsState.versions = [];
    if (select) { select.innerHTML = '<option value="">Falha ao carregar</option>'; select.disabled = true; }
    if (status) { status.style.color = '#ffb4ae'; status.textContent = (err && err.message) || String(err); }
    if (install) install.disabled = true;
  }
}

function updateModsModalInfo() {
  const select = $('#mods-modal-version');
  const info = $('#mods-modal-info');
  const install = $('#btn-install-mods');
  const project = modsState.project;
  const targetId = $('#mods-modal-instance')?.value || '';
  const target = modsState.instances.find(i => i.id === targetId);
  const needsLoader = project && (project.type === 'mod' || project.type === 'modpack');
  if (needsLoader && target && !target.loader) {
    if (info) info.textContent = `A instância "${target.name}" é vanilla. Crie uma instância com Fabric, Forge, NeoForge ou Quilt para instalar este conteúdo.`;
    if (install) install.disabled = true;
    return;
  }
  const version = modsState.versions.find(v => v.id === (select && select.value));
  if (!info) return;
  if (!version) {
    info.textContent = '';
    if (install) install.disabled = true;
    return;
  }
  const bits = [];
  if (version.gameVersions && version.gameVersions.length) bits.push('Minecraft ' + version.gameVersions.slice(0, 4).join(', '));
  if (version.loaders && version.loaders.length) bits.push(version.loaders.map(l => LOADER_LABEL[l] || l).join(', '));
  bits.push(modsFormatBytes(version.fileSize));
  if (version.releaseType && version.releaseType !== 'release') bits.push(version.releaseType);
  if (version.date) bits.push(modsFormatDate(version.date));
  let text = bits.filter(Boolean).join(' · ');
  if (project && project.type !== 'modpack' && version.requiredDependencies) {
    text += version.requiredDependencies === 1
      ? ' · 1 dependência obrigatória não incluída'
      : ` · ${version.requiredDependencies} dependências obrigatórias não incluídas`;
  }
  info.textContent = text;
  if (install) install.disabled = !version.downloadUrl || modsState.installing;
}

async function installSelectedMod() {
  const project = modsState.project;
  if (!project || modsState.installing) return;
  const versionId = $('#mods-modal-version')?.value || '';
  const instanceId = $('#mods-modal-instance')?.value || '';
  const status = $('#mods-modal-status');
  const install = $('#btn-install-mods');
  if (!versionId) { toast('Escolha uma versão.', true); return; }
  if (!instanceId) { toast('Escolha uma instância.', true); return; }
  const version = modsState.versions.find(v => v.id === versionId);
  if (!version || !version.downloadUrl) { toast('Esta versão não tem download disponível.', true); return; }
  const target = modsState.instances.find(i => i.id === instanceId);
  if (!target) { toast('Instância não encontrada.', true); return; }
  if ((project.type === 'mod' || project.type === 'modpack') && !target.loader) {
    toast('Esta instância é vanilla. Crie uma com mod loader para instalar.', true);
    return;
  }
  if (project.type === 'modpack') {
    const ok = window.confirm(`Instalar o modpack "${project.title}" na instância "${target.name}"?\n\nO launcher vai baixar o pacote e todos os arquivos listados. Isso pode demorar e ocupar bastante espaço.`);
    if (!ok) return;
  }
  modsState.installing = true;
  if (install) { install.disabled = true; install.textContent = 'Preparando...'; }
  if (status) { status.style.color = ''; status.textContent = 'Preparando download...'; }
  const title = project.title;
  try {
    const job = await samu.installMod({
      source: project.source,
      type: project.type,
      projectId: project.id,
      versionId,
      instanceId,
      title
    });
    upsertModsJob(job);
    closeModsModal();
    toast(`Download iniciado: ${title}`);
  } catch (err) {
    if (status) { status.style.color = '#ffb4ae'; status.textContent = (err && err.message) || String(err); }
    toast('Falha ao instalar: ' + ((err && err.message) || err), true);
  } finally {
    modsState.installing = false;
    if (install && document.contains(install)) { install.textContent = 'Instalar'; updateModsModalInfo(); }
  }
}

function bindModsEvents() {
  const search = $('#mods-search');
  if (search) {
    search.addEventListener('input', () => {
      modsState.query = search.value;
      clearTimeout(modsSearchTimer);
      modsSearchTimer = setTimeout(() => { modsState.page = 0; modsSearch(); }, 450);
    });
    search.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      clearTimeout(modsSearchTimer);
      modsState.page = 0;
      modsSearch();
    });
  }
  document.querySelectorAll('.mods-source').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (modsState.source === btn.dataset.modsSource) return;
      modsState.source = btn.dataset.modsSource;
      modsState.page = 0;
      renderModsFilterState();
      modsSearch();
    });
  });
  document.querySelectorAll('.mods-type-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (modsState.type === btn.dataset.modsType) return;
      modsState.type = btn.dataset.modsType;
      modsState.page = 0;
      renderModsFilterState();
      renderModsResults();
      modsSearch();
    });
  });
  const sort = $('#mods-sort');
  if (sort) sort.addEventListener('change', () => { modsState.sort = sort.value; modsState.page = 0; modsSearch(); });
  const instance = $('#mods-instance');
  if (instance) {
    instance.addEventListener('change', () => {
      modsState.instanceId = instance.value || null;
      try { if (modsState.instanceId) localStorage.setItem('samu-mods-instance', modsState.instanceId); } catch (_) { /* ignora */ }
      modsState.page = 0;
      renderModsFilterState();
      refreshModsInstalled();
      modsSearch();
    });
  }
  const more = $('#btn-mods-more');
  if (more) more.addEventListener('click', () => modsSearch({ append: true }));
  const refresh = $('#btn-mods-refresh');
  if (refresh) refresh.addEventListener('click', async () => {
    try {
      await refreshModsInstances();
      await Promise.allSettled([refreshModsJobs(), refreshModsInstalled()]);
      modsState.page = 0;
      modsSearch();
      toast('Lista atualizada.');
    } catch (err) {
      toast('Falha ao atualizar: ' + ((err && err.message) || err), true);
    }
  });
  const openDir = $('#btn-mods-open-dir');
  if (openDir) openDir.addEventListener('click', async () => {
    if (!modsState.instanceId) { toast('Escolha uma instância primeiro.', true); return; }
    try { await samu.openInstanceContentDir(modsState.instanceId); } catch (err) { toast((err && err.message) || String(err), true); }
  });
  const results = $('#mods-results');
  if (results) results.addEventListener('click', (e) => {
    const retry = e.target.closest('[data-mods-retry]');
    if (retry) { modsSearch(); return; }
    const go = e.target.closest('[data-mods-go-instances]');
    if (go) { document.querySelector('[data-tab="versions"]')?.click(); return; }
    const install = e.target.closest('[data-mod-install]');
    if (install) {
      e.stopPropagation();
      if (install.disabled) { toast(install.title || 'Instalação indisponível.', true); return; }
      const project = modsState.results[Number(install.dataset.modInstall)];
      if (project) openModsModal(project);
      return;
    }
    const card = e.target.closest('[data-mod-index]');
    if (card && !e.target.closest('button')) {
      const project = modsState.results[Number(card.dataset.modIndex)];
      if (project) openModsModal(project);
    }
  });
  const jobs = $('#mods-jobs');
  if (jobs) jobs.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-job-cancel]');
    if (!btn) return;
    try { await samu.cancelModJob(btn.dataset.jobCancel); toast('Cancelando download...'); } catch (err) { toast((err && err.message) || String(err), true); }
  });
  const installed = $('#mods-installed');
  if (installed) installed.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-content-kind]');
    if (!btn) return;
    const name = btn.dataset.contentName;
    const kind = btn.dataset.contentKind;
    if (!modsState.instanceId || !name) return;
    if (!window.confirm(`Remover "${name}" desta instância?`)) return;
    try {
      await samu.removeInstanceContent({ instanceId: modsState.instanceId, kind, name });
      toast('Removido: ' + name);
      await refreshModsInstalled();
    } catch (err) {
      toast('Falha ao remover: ' + ((err && err.message) || err), true);
    }
  });
  const close = $('#btn-close-mods');
  if (close) close.addEventListener('click', closeModsModal);
  const cancel = $('#btn-cancel-mods');
  if (cancel) cancel.addEventListener('click', closeModsModal);
  const backdrop = document.querySelector('[data-close-mods]');
  if (backdrop) backdrop.addEventListener('click', closeModsModal);
  const modalInstance = $('#mods-modal-instance');
  if (modalInstance) modalInstance.addEventListener('change', () => loadModsModalVersions().catch(() => {}));
  const modalVersion = $('#mods-modal-version');
  if (modalVersion) modalVersion.addEventListener('change', updateModsModalInfo);
  const install = $('#btn-install-mods');
  if (install) install.addEventListener('click', installSelectedMod);
}

bindModsEvents();

// ===== configurações =====
let currentSettings = null;
const THEME_NAMES = {
  esmeralda: 'Esmeralda',
  ametista: 'Ametista',
  oceano: 'Oceano',
  sakura: 'Sakura',
  ambar: 'Âmbar',
  nebula: 'Nebulosa'
};
let selectedTheme = 'esmeralda';

const PERFORMANCE_MODES = ['auto', 'on', 'off'];

function normalizePerformanceMode(value) {
  const key = String(value || '').toLowerCase();
  return PERFORMANCE_MODES.includes(key) ? key : 'auto';
}

function isLowEndSystem() {
  const info = state.systemInfo;
  if (!info) return false;
  const lowRam = Number(info.totalMemMb) > 0 && Number(info.totalMemMb) <= 8192;
  const lowCpu = Number(info.cpuCount) > 0 && Number(info.cpuCount) <= 4;
  return lowRam || lowCpu;
}

function applyPerformanceMode(value, persistLocal) {
  const mode = normalizePerformanceMode(value);
  state.performanceMode = mode;
  const heuristicLow = !state.systemInfo && document.documentElement.dataset.perf === 'low';
  const low = mode === 'on' || (mode === 'auto' && (isLowEndSystem() || heuristicLow));
  document.documentElement.dataset.perf = low ? 'low' : 'high';
  if (persistLocal) {
    try { localStorage.setItem('samu-perf', low ? 'low' : 'off'); } catch (_) {}
  }
  const hint = $('#perf-hint');
  if (hint) {
    if (mode === 'on') hint.textContent = 'Modo leve sempre ativo: efeitos, animações e desfoques reduzidos.';
    else if (mode === 'off') hint.textContent = 'Efeitos completos sempre ativos.';
    else if (low) hint.textContent = 'Modo leve ativado automaticamente para melhorar o desempenho.';
    else hint.textContent = 'Hardware suficiente: efeitos completos ativados.';
  }
  // Previews 3D já montados passam a usar a resolução reduzida.
  if (typeof _skin3dInlineCtrl !== 'undefined' && _skin3dInlineCtrl) { try { _skin3dInlineCtrl.resize(); } catch (_) {} }
  if (typeof _skin3dModalCtrl !== 'undefined' && _skin3dModalCtrl) { try { _skin3dModalCtrl.resize(); } catch (_) {} }
}

/** Reserva ~40% da RAM total para o Minecraft, deixando o resto para o sistema. */
function recommendMemoryMb(totalMemMb) {
  const total = Number(totalMemMb) || 0;
  if (!total) return 2048;
  const usable = Math.max(512, total - 1536);
  let rec = Math.floor((total * 0.4) / 512) * 512;
  rec = Math.max(1024, Math.min(8192, rec, usable));
  return rec;
}

function formatGb(mb) {
  const rounded = Math.round((Number(mb) / 1024) * 10) / 10;
  return `${String(rounded).replace('.', ',')} GB`;
}

function updateRamInfo() {
  const info = state.systemInfo;
  const pcEl = $('#ram-pc-label');
  const recEl = $('#ram-rec-label');
  const btn = $('#btn-use-recommended');
  const warning = $('#ram-warning');
  const memory = clampInt($('#set-memory')?.value, 512, 16384, 2048);
  if (!info || !info.totalMemMb) {
    if (pcEl) pcEl.textContent = 'RAM do PC: não detectada';
    if (recEl) recEl.textContent = 'Sugestão padrão: 2 GB (2048 MB)';
    if (btn) { btn.disabled = true; delete btn.dataset.recommended; }
    if (warning) warning.classList.add('hidden');
    return;
  }
  const rec = recommendMemoryMb(info.totalMemMb);
  const cores = Number(info.cpuCount) || 0;
  if (pcEl) pcEl.textContent = `RAM do PC: ${formatGb(info.totalMemMb)}${cores ? ` · ${cores} núcleos` : ''}`;
  if (recEl) recEl.textContent = `Recomendado para este PC: ${formatGb(rec)} (${rec} MB)`;
  if (btn) { btn.disabled = false; btn.dataset.recommended = String(rec); }
  if (warning) {
    const limit = Math.max(rec + 1024, info.totalMemMb - 1024);
    const tooHigh = memory > limit;
    warning.classList.toggle('hidden', !tooHigh);
    if (tooHigh) {
      warning.textContent = `Atenção: ${formatGb(memory)} pode ser demais para um PC com ${formatGb(info.totalMemMb)}. O recomendado é ${formatGb(rec)}.`;
    }
  }
}

function recommendResolutionFallback(workWidth, workHeight) {
  const maxWidth = Math.floor(workWidth * 0.92);
  const maxHeight = Math.floor(workHeight * 0.92);
  return {
    width: Math.min(7680, Math.max(854, Math.floor(maxWidth / 2) * 2)),
    height: Math.min(4320, Math.max(480, Math.floor(maxHeight / 2) * 2))
  };
}

function updateResolutionInfo() {
  const info = state.displayInfo;
  const displayEl = $('#resolution-display-label');
  const recEl = $('#resolution-rec-label');
  const btn = $('#btn-use-rec-resolution');
  const warning = $('#resolution-warning');
  const width = clampInt($('#set-width')?.value, 320, 7680, 854);
  const height = clampInt($('#set-height')?.value, 240, 4320, 480);
  const rec = (info && info.recommended) || (info && info.workWidth && info.workHeight
    ? recommendResolutionFallback(info.workWidth, info.workHeight)
    : null);
  if (!info || !info.workWidth || !info.workHeight || !rec) {
    if (displayEl) displayEl.textContent = 'Monitor: não detectado';
    if (recEl) recEl.textContent = 'Sugestão padrão: 854×480';
    if (btn) { btn.disabled = true; delete btn.dataset.recommended; }
    if (warning) warning.classList.add('hidden');
    return;
  }
  const scale = Number(info.scaleFactor) || 1;
  const native = (info.nativeWidth && info.nativeHeight)
    ? `${info.nativeWidth}×${info.nativeHeight}`
    : `${info.width}×${info.height}`;
  if (displayEl) {
    displayEl.textContent = `Monitor: ${native}${scale !== 1 ? ` · escala ${Math.round(scale * 100)}%` : ''}` +
      ` · área útil ${info.workWidth}×${info.workHeight}`;
  }
  const using = width === rec.width && height === rec.height;
  if (recEl) recEl.textContent = `Recomendado para este PC: ${rec.width}×${rec.height}${using ? ' (em uso)' : ''}`;
  if (btn) {
    btn.disabled = false;
    btn.dataset.recommended = `${rec.width}x${rec.height}`;
  }
  if (warning) {
    const tooWide = width > info.workWidth;
    const tooTall = height > info.workHeight;
    const monitorAspect = info.workWidth / info.workHeight;
    const currentAspect = width / height;
    const weird = Math.abs(currentAspect - monitorAspect) > 0.5;
    warning.classList.toggle('hidden', !(tooWide || tooTall || weird));
    if (tooWide || tooTall) {
      warning.textContent = `Atenção: ${width}×${height} é maior que a área útil do monitor (${info.workWidth}×${info.workHeight}). A janela pode abrir cortada.`;
    } else if (weird) {
      warning.textContent = `Atenção: a proporção ${width}×${height} é bem diferente da tela (${native}). Podem aparecer faixas pretas.`;
    }
  }
}

async function loadDisplayInfo() {
  if (state.displayInfo) return state.displayInfo;
  if (typeof samu.displayInfo !== 'function') {
    updateResolutionInfo();
    return null;
  }
  try {
    const info = await samu.displayInfo();
    state.displayInfo = (info && typeof info === 'object') ? info : null;
  } catch (err) {
    console.error('[monitor] falha ao ler a resolução da tela:', err);
    state.displayInfo = null;
  }
  updateResolutionInfo();
  return state.displayInfo;
}

/** Relê o monitor (a janela pode ter sido movida para outra tela). */
async function refreshDisplayInfo() {
  state.displayInfo = null;
  return loadDisplayInfo();
}

async function loadSystemInfo() {
  if (state.systemInfo) return state.systemInfo;
  if (typeof samu.systemInfo !== 'function') {
    updateRamInfo();
    return null;
  }
  try {
    const info = await samu.systemInfo();
    state.systemInfo = (info && typeof info === 'object') ? info : null;
  } catch (err) {
    console.error('[sistema] falha ao ler informações do PC:', err);
    state.systemInfo = null;
  }
  updateRamInfo();
  return state.systemInfo;
}

function normalizeTheme(value) {
  const key = String(value || '').toLowerCase();
  return Object.prototype.hasOwnProperty.call(THEME_NAMES, key) ? key : 'esmeralda';
}

function updateThemePreviewNote(preview) {
  const note = $('#theme-preview-note');
  if (!note) return;
  const saved = normalizeTheme(currentSettings && currentSettings.theme);
  note.classList.toggle('hidden', !(preview && selectedTheme !== saved));
}

function applyTheme(value, persistLocal, preview) {
  const theme = normalizeTheme(value);
  selectedTheme = theme;
  document.documentElement.dataset.theme = theme;
  document.querySelectorAll('.theme-option').forEach((btn) => {
    const active = btn.dataset.themeChoice === theme;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
  const label = $('#theme-label');
  if (label) label.textContent = THEME_NAMES[theme];
  if (persistLocal) {
    try { localStorage.setItem('samu-theme', theme); } catch (_) {}
  }
  updateThemePreviewNote(!!preview);
}

function previewTheme(value) {
  applyTheme(value, false, true);
}

document.querySelectorAll('.theme-option').forEach((btn) => {
  btn.addEventListener('click', () => previewTheme(btn.dataset.themeChoice));
});

function applySettingsToForm(s) {
  applyTheme(s.theme, true, false);
  const perf = normalizePerformanceMode(s.performanceMode);
  const perfSelect = $('#set-performance');
  if (perfSelect) perfSelect.value = perf;
  applyPerformanceMode(perf, true);
  const memory = Number(s.memoryMb) || 2048;
  const width = Number(s.width) || 854;
  const height = Number(s.height) || 480;
  const set = (id, value) => { const el = $('#' + id); if (el) el.value = value; };
  set('set-memory', memory);
  set('set-memory-range', memory);
  set('set-jvm', s.extraJvmArgs || '');
  set('set-width', width);
  set('set-height', height);
  const closeEl = $('#set-close');
  if (closeEl) closeEl.checked = !!s.closeOnLaunch;
  updateRamInfo();
  updateResolutionInfo();
}

/** Lê o formulário inteiro; inclui edições ainda não salvas. */
function settingsFromForm() {
  return {
    memoryMb: clampInt($('#set-memory')?.value, 512, 16384, 2048),
    extraJvmArgs: ($('#set-jvm')?.value || '').trim(),
    width: clampInt($('#set-width')?.value, 320, 7680, 854),
    height: clampInt($('#set-height')?.value, 240, 4320, 480),
    closeOnLaunch: !!$('#set-close')?.checked,
    installDir: (currentSettings && currentSettings.installDir) || null,
    theme: selectedTheme,
    performanceMode: normalizePerformanceMode($('#set-performance')?.value)
  };
}

async function loadSettings() {
  const s = await samu.getSettings();
  currentSettings = s || {};
  applySettingsToForm(currentSettings);
  const info = state.appInfo || await samu.appInfo();
  state.appInfo = info;
  const label = $('#set-installdir-label');
  if (label) label.textContent = currentSettings.installDir || info.root;
}

async function saveSettingsObject(draft) {
  const saved = await samu.saveSettings(draft);
  currentSettings = (saved && typeof saved === 'object') ? saved : draft;
  applySettingsToForm(currentSettings);
  return currentSettings;
}

async function refreshInstallDirLabel() {
  const info = await samu.appInfo();
  state.appInfo = info;
  const label = $('#set-installdir-label');
  if (label) label.textContent = currentSettings.installDir || info.root;
}

function showSettingsSaved() {
  const el = $('#settings-saved');
  if (!el) return;
  el.classList.remove('hidden');
  setTimeout(() => el.classList.add('hidden'), 2000);
}

$('#btn-pick-dir').addEventListener('click', async () => {
  try {
    const dir = await samu.pickInstallDir();
    if (!dir) return; // cancelado
    const draft = settingsFromForm();
    draft.installDir = dir;
    await saveSettingsObject(draft);
    toast(`Pasta de instalação alterada para: ${dir}`);
    await refreshInstallDirLabel();
    // recarrega listas (nova pasta = versões novas)
    await refreshVersions();
    await refreshLaunchSelects();
  } catch (err) {
    toast((err && err.message) || String(err), true);
  }
});

$('#btn-reset-dir').addEventListener('click', async () => {
  try {
    const draft = settingsFromForm();
    draft.installDir = null;
    await saveSettingsObject(draft);
    await refreshInstallDirLabel();
    toast('Pasta de instalação voltou ao padrão');
    await refreshVersions();
    await refreshLaunchSelects();
  } catch (err) {
    toast((err && err.message) || String(err), true);
  }
});

$('#set-memory-range').addEventListener('input', (e) => { $('#set-memory').value = e.target.value; updateRamInfo(); });
$('#set-memory').addEventListener('input', (e) => { $('#set-memory-range').value = e.target.value; updateRamInfo(); });
$('#btn-use-recommended').addEventListener('click', () => {
  const btn = $('#btn-use-recommended');
  const rec = Number(btn && btn.dataset.recommended);
  if (!rec) { toast('Não foi possível detectar a RAM deste PC.', true); return; }
  const memoryEl = $('#set-memory');
  const rangeEl = $('#set-memory-range');
  if (memoryEl) memoryEl.value = rec;
  if (rangeEl) rangeEl.value = rec;
  updateRamInfo();
  toast(`Memória recomendada aplicada: ${formatGb(rec)}. Clique em Salvar configurações para manter.`);
});
$('#set-width').addEventListener('input', updateResolutionInfo);
$('#set-height').addEventListener('input', updateResolutionInfo);
$('#btn-use-rec-resolution').addEventListener('click', () => {
  const btn = $('#btn-use-rec-resolution');
  const rec = String((btn && btn.dataset.recommended) || '');
  const [w, h] = rec.split('x').map(Number);
  if (!w || !h) { toast('Não foi possível detectar a resolução deste PC.', true); return; }
  const widthEl = $('#set-width');
  const heightEl = $('#set-height');
  if (widthEl) widthEl.value = w;
  if (heightEl) heightEl.value = h;
  updateResolutionInfo();
  toast(`Resolução recomendada aplicada: ${w}×${h}. Clique em Salvar configurações para manter.`);
});
$('#set-performance').addEventListener('change', (e) => {
  applyPerformanceMode(e.target.value, true);
});
$('#btn-save-settings').addEventListener('click', async () => {
  try {
    await saveSettingsObject(settingsFromForm());
    showSettingsSaved();
    toast('Configurações salvas.');
  } catch (err) {
    toast('Falha ao salvar configurações: ' + ((err && err.message) || err), true);
  }
});

// ===== console / estado do jogo =====
$('#btn-clear-console').addEventListener('click', () => { $('#console-output').textContent = ''; });
$('#btn-stop-game').addEventListener('click', async () => {
  try {
    const st = await samu.gameState();
    if (!st || !st.running) {
      toast('Nenhum jogo rodando.', true);
      refreshGameState().catch(() => {});
      return;
    }
    await samu.stopGame();
    toast('Parando o jogo...');
    setTimeout(() => { refreshGameState().catch(() => {}); }, 1500);
  } catch (err) {
    toast('Falha ao parar o jogo: ' + ((err && err.message) || err), true);
  }
});

function updateGameUI(st, announce) {
  const running = !!(st && st.running);
  state.gameRunning = running;
  state.gameVersionId = st ? (st.versionId || null) : null;
  state.runningInstanceId = st ? (st.instanceId || null) : null;
  renderInstances();
  const stateEl = $('#game-state');
  if (stateEl) {
    if (running) stateEl.textContent = `Rodando: ${st.versionId || ''}${st.pid ? ` (pid ${st.pid})` : ''}`;
    else if (st && st.exitCode !== null && st.exitCode !== undefined) stateEl.textContent = `Último código de saída: ${st.exitCode}`;
    else stateEl.textContent = 'Nenhum jogo rodando';
  }

  const play = $('#btn-play');
  if (play) {
    play.disabled = running || state.installing;
    if (!state.installing) setPlayButtonLabel(running ? 'Rodando! 🎮' : 'JOGAR');
  }
  const stop = $('#btn-stop-game');
  if (stop) stop.disabled = !running;

  if (announce) {
    if (running) {
      setStatus('Jogo rodando', 'ok');
    } else if (st && st.error) {
      setStatus('Falha ao iniciar o jogo', 'error');
      toast(st.error, true);
    } else {
      setStatus('Jogo encerrado', '');
    }
  }
}

async function refreshGameState() {
  const st = await samu.gameState();
  updateGameUI(st, false);
  return st;
}

// ===== eventos do main =====
const STAGE_LABEL = {
  client: 'Minecraft', libraries: 'Bibliotecas', assets: 'Assets', java: 'Java', fabric: 'Fabric',
  quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge', done: 'Pronto', aviso: 'Aviso', base: 'Base'
};
samu.onProgress((p) => {
  if (!p) return;
  const label = (STAGE_LABEL[p.stage] || p.stage || '') + ' — ' + (p.detail || '');
  progressShow(true);
  progressSet(p.pct || 0, label);
  if (state.creatingInstance && instanceModalOpen()) {
    const status = $('#instance-create-status');
    if (status) status.textContent = `${Math.round(Number(p.pct) || 0)}% · ${label}`;
  }
  if (p.error) setStatus('Erro: ' + p.error, 'error');
  else setStatus('Trabalhando...', 'busy');
});

samu.onLog((line) => {
  toast(line);
});

if (typeof samu.onGameState === 'function') {
  samu.onGameState((st) => updateGameUI(st, true));
}
if (typeof samu.onModsProgress === 'function') {
  samu.onModsProgress((job) => upsertModsJob(job));
}

(async () => {
  bindContentScrollFallback();
  const steps = [
    ['tela inicial', refreshHome],
    ['sistema', loadSystemInfo],
    ['monitor', loadDisplayInfo],
    ['configurações', loadSettings],
    ['estado do jogo', refreshGameState]
  ];
  for (const [name, fn] of steps) {
    try {
      await fn();
    } catch (err) {
      console.error(`[boot] ${name} falhou:`, err);
      toast(`Falha ao carregar ${name}: ` + ((err && err.message) || err), true);
    }
  }
  toast('SamuLauncher iniciado. Sem tray: fechar a janela encerra o launcher.');
})();
