// SamuLauncher - processo principal
// Fechou a janela, acabou o app. Sem tray, sem segundo plano, sem "Mostrar ícones ocultos".
const { app, BrowserWindow, ipcMain, dialog, shell, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

// ---- log de diagnóstico gravado em disco (útil p/ descobrir falhas silenciosas) ----
const LOG = path.join(os.tmpdir(), 'samulauncher-boot.log');
function bootLog(msg) {
  try { fs.appendFileSync(LOG, `${new Date().toISOString()} ${msg}\n`); } catch {}
}
process.on('uncaughtException', (err) => { bootLog('UNCAUGHT: ' + (err && err.stack || err)); });
process.on('unhandledRejection', (err) => { bootLog('UNHANDLED: ' + (err && err.stack || err)); });
bootLog('--- boot: ' + process.versions.electron + ' | exe=' + process.execPath);

const { VersionManager } = require('./core/versions');
const { Installer } = require('./core/installer');
const { JavaManager } = require('./core/java');
const { GameLauncher } = require('./core/launch');
const { AccountStore } = require('./core/accounts');
const { SkinManager } = require('./core/skins');
const { SkinServer } = require('./core/skin-server');
const { LoaderManager } = require('./core/loaders');
const { InstanceStore, cleanName } = require('./core/instances');
const { ModsService } = require('./core/mods');
const { recommendResolution } = require('./core/resolution');

let win = null;

// Uma instância só: duas janelas abertas podem disputar accounts.json/settings.json e
// iniciar dois jogos ao mesmo tempo.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
app.on('second-instance', () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});

// ---- pasta de instalação (settings.json fica SEMPRE na pasta padrão, senão não dá para achá-lo de volta) ----
let customRoot = null;
function defaultRoot() {
  const base = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(base, '.samulauncher');
}
const settingsFile = () => path.join(defaultRoot(), 'settings.json');
function isDirectory(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}
const THEME_IDS = new Set(['esmeralda', 'ametista', 'oceano', 'sakura', 'ambar', 'nebula']);
const PERF_MODES = new Set(['auto', 'on', 'off']);
function readSettings() {
  try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); }
  catch { return { memoryMb: 2048, extraJvmArgs: '', installDir: null, theme: 'esmeralda' }; }
}
function normalizeSettings(input) {
  const base = readSettings();
  const s = (input && typeof input === 'object') ? input : {};
  const out = { ...base, ...s };
  out.memoryMb = Math.max(512, Math.min(32768, Math.round(Number(out.memoryMb) || 2048)));
  out.extraJvmArgs = String(out.extraJvmArgs || '').trim();
  out.width = Math.max(320, Math.min(7680, Math.round(Number(out.width) || 854)));
  out.height = Math.max(240, Math.min(4320, Math.round(Number(out.height) || 480)));
  out.closeOnLaunch = !!out.closeOnLaunch;
  out.installDir = out.installDir ? String(out.installDir) : null;
  out.theme = THEME_IDS.has(String(out.theme || '').toLowerCase()) ? String(out.theme).toLowerCase() : 'esmeralda';
  out.performanceMode = PERF_MODES.has(String(out.performanceMode || '').toLowerCase()) ? String(out.performanceMode).toLowerCase() : 'auto';
  return out;
}
function loadCustomRoot() {
  const s = readSettings();
  customRoot = (s.installDir && isDirectory(s.installDir)) ? s.installDir : null;
}
const ROOT = () => customRoot || defaultRoot();

// ---- serviços (recriados quando a pasta de instalação muda) ----
let S = null;
function sendToRenderer(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}
function sendProgress(payload) {
  if (payload && (payload.stage === 'done' || payload.pct === 100 || payload.error)) {
    bootLog(`progresso: ${payload.stage} ${payload.pct}% ${payload.detail || ''}`);
  }
  sendToRenderer('samu:progress', payload);
}
function sendLog(line) {
  sendToRenderer('samu:log', line);
}
function buildServices() {
  if (S && S.skinServer) { try { S.skinServer.stop(); } catch { /* ignora */ } }
  const root = ROOT();
  fs.mkdirSync(root, { recursive: true });
  const versions = new VersionManager(root);
  const installer = new Installer(root, versions, sendProgress);
  const java = new JavaManager(root, sendProgress);
  const loaders = new LoaderManager({ root, versions, installer, java, progress: sendProgress, log: sendLog });
  const accounts = new AccountStore(root);
  const skins = new SkinManager(root);
  const instances = new InstanceStore(root, { log: sendLog });
  const launcher = new GameLauncher({ root, log: sendLog, installer, getSettings: readSettings });
  launcher.onChange((st) => sendToRenderer('samu:game-state', st));
  const skinServer = new SkinServer(root, sendLog);
  const mods = new ModsService({
    root,
    instances,
    log: sendLog,
    onProgress: (job) => sendToRenderer('samu:mods-progress', job)
  });
  S = { root, versions, installer, java, loaders, accounts, skins, instances, launcher, skinServer, mods };
}

// uma operação pesada por vez (instalar / launch)
let busy = false;
async function exclusive(fn) {
  if (busy) throw new Error('Já existe uma instalação ou inicialização em andamento. Aguarde terminar.');
  busy = true;
  try { return await fn(); } finally { busy = false; }
}

function createWindow() {
  bootLog('createWindow chamado');
  win = new BrowserWindow({
    width: 1100,
    height: 700,
    minWidth: 900,
    minHeight: 600,
    title: 'SamuLauncher',
    icon: path.join(__dirname, '..', 'assets', 'icon.ico'),
    backgroundColor: '#0e0a17',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false
    }
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'))
    .then(() => bootLog('index.html carregado'))
    .catch(e => bootLog('ERRO loadFile: ' + e.message));
  win.on('closed', () => { win = null; });
}

// ===== IPC =====
function wire(channel, handler) {
  ipcMain.handle(channel, async (_evt, ...args) => {
    try {
      return { ok: true, data: await handler(...args) };
    } catch (err) {
      bootLog(`IPC ${channel} FALHOU: ${err && err.stack || err}`);
      return { ok: false, error: String(err && err.message || err) };
    }
  });
}

app.whenReady().then(() => {
  if (!gotLock) return;
  bootLog('whenReady disparou');
  if (process.platform === 'win32') app.setAppUserModelId('com.samu.samulauncher');
  loadCustomRoot();
  buildServices();

  /** O agente de skins só faz sentido em versões que usam authlib (1.6+). */
  function supportsSkinAgent(version) {
    return (version.libraries || []).some(l => /^com\.mojang:authlib:/.test(String(l.name || '')));
  }

  /** Resolve tudo que o jogo precisa e inicia. Usado pelo botão JOGAR e pelas instâncias. */
  async function startGame(versionId, opts = {}) {
    if (!versionId) throw new Error('Nenhuma versão selecionada.');
    const account = await S.accounts.getActive();
    if (!account) throw new Error('Nenhuma conta selecionada. Adicione um jogador na aba Contas.');
    const pre = await S.versions.resolve(versionId);
    const javaPath = await S.java.ensureForMajor(pre.javaMajor);
    const version = await S.installer.ensureReady(versionId);
    let launchAccount = account;
    let launchOpts = opts;
    const hasLocalSkin = !!(account.skin && account.skin.name);
    if (account.type !== 'msa' && hasLocalSkin && supportsSkinAgent(version)) {
      try {
        const agent = await S.skinServer.prepareForAccount(account);
        launchAccount = { ...account, accessToken: agent.accessToken };
        launchOpts = { ...opts, skinAgent: agent };
        const skinLabel = account.skin && account.skin.name ? `skin "${account.skin.name}"` : 'skin padrão';
        sendLog(`[skins] ${account.username}: ${skinLabel} via servidor local.`);
      } catch (err) {
        sendLog('[skins] aviso: ' + ((err && err.message) || err) + '. O jogo vai iniciar sem a skin personalizada.');
      }
    }
    const result = await S.launcher.launch(version, launchAccount, javaPath, launchOpts);
    if (readSettings().closeOnLaunch) {
      if (launchOpts.skinAgent) {
        // O servidor local precisa continuar vivo para o jogo baixar a skin.
        sendLog('[skins] O launcher permanece aberto para manter o servidor de skins ativo durante o jogo.');
      } else {
        // fecha só depois de confirmar que o processo do jogo continua vivo
        setTimeout(() => {
          const st = S.launcher.getState();
          if (st.running && win && !win.isDestroyed()) win.close();
        }, 2000);
      }
    }
    return result;
  }

  // ---- versões ----
  wire('versions:list', () => S.versions.listLocal());
  wire('versions:remote', (opts) => S.versions.listRemote(opts || {}));
  wire('versions:remove', async ({ id }) => {
    if (busy) throw new Error('Aguarde a instalação terminar antes de remover uma versão.');
    const st = S.launcher.getState();
    if (st.running && st.versionId === id) throw new Error('Feche o jogo antes de remover esta versão.');
    const used = (await S.instances.list()).find(i => i.versionId === id || i.baseGame === id);
    if (used) throw new Error(`A versão ${id} é usada pela instância "${used.name}". Remova a instância antes.`);
    return S.versions.removeLocal(id);
  });

  // ---- instalação (vanilla) ----
  wire('install:version', ({ id }) => exclusive(async () => { await S.installer.installVanilla(id); return true; }));

  // ---- loaders: fabric / forge / neoforge ----
  wire('loaders:list', ({ loader, gameVersion }) => S.loaders.list(loader, gameVersion));
  wire('loaders:install', ({ loader, gameVersion, loaderVersion }) =>
    exclusive(() => S.loaders.install(loader, gameVersion, loaderVersion)));

  // ---- java ----
  wire('java:status', () => S.java.status());
  wire('java:ensure', ({ major }) => S.java.ensureForMajor(major));

  // ---- contas (offline) ----
  wire('accounts:list', () => S.accounts.list());
  wire('accounts:addOffline', ({ name }) => S.accounts.addOffline(name));
  wire('accounts:remove', ({ id }) => S.accounts.remove(id));
  wire('accounts:setActive', ({ id }) => S.accounts.setActive(id));

  // ---- skins ----
  wire('skins:list', () => S.skins.listLocal());
  wire('skins:save', ({ name, pngBase64 }) => S.skins.saveLocal(name, pngBase64));
  wire('skins:remove', async ({ name }) => {
    const removed = await S.skins.removeLocal(name);
    await S.accounts.clearSkin(name);
    return removed;
  });
  wire('skins:apply', async ({ name, variant }) => {
    const account = await S.accounts.getActive();
    const local = await S.skins.listLocal();
    const skin = local.find(s => s.name === name);
    if (!skin) throw new Error('Skin não encontrada: ' + name);
    // Sem conta ativa a skin continua salva no disco. O renderer guarda a escolha
    // e aplica automaticamente depois que o usuário criar uma conta offline.
    if (!account) return { offline: true, skin: name, noAccount: true };
    if (account.type === 'msa' && account.accessToken && account.accessToken !== '0') {
      const uploaded = await S.skins.applyToMojangAccount(account.accessToken, account.uuid, skin.path, variant);
      // guarda também no launcher para o "em uso"/preview continuarem corretos
      await S.accounts.setActiveSkin(name, variant);
      return uploaded;
    }
    await S.accounts.setActiveSkin(name, variant);
    return { offline: true, skin: name };
  });
  wire('skins:fetchOf', ({ uuid }) => S.skins.fetchSkinOf(uuid));
  wire('skins:readDataUrl', async ({ filePath }) => {
    const raw = String(filePath || '');
    if (!raw) return '';
    const p = path.resolve(raw);
    const root = path.resolve(S.skins.skinsDir);
    const rel = path.relative(root, p);
    if (rel.startsWith('..') || path.isAbsolute(rel) || !/\.png$/i.test(p)) {
      throw new Error('Caminho de skin inválido');
    }
    const buf = await require('fs/promises').readFile(p);
    return 'data:image/png;base64,' + buf.toString('base64');
  });

  // ---- instâncias ----
  wire('instances:list', () => S.instances.list());
  wire('instances:create', (input) => exclusive(async () => {
    const data = (input && typeof input === 'object') ? input : {};
    const baseGame = String(data.baseGame || '').trim();
    if (!baseGame) throw new Error('Escolha a versão do Minecraft.');
    if (!/^[\w.+\-]+$/.test(baseGame)) throw new Error('Versão do Minecraft inválida.');
    const name = cleanName(data.name);
    if (!name) throw new Error('Dê um nome para a instância.');
    const existing = await S.instances.list();
    if (existing.some(i => String(i.name || '').toLowerCase() === name.toLowerCase())) {
      throw new Error('Já existe uma instância com esse nome.');
    }
    const loader = (!data.loader || data.loader === 'vanilla') ? null : String(data.loader);
    if (loader && !['fabric', 'forge', 'neoforge', 'quilt'].includes(loader)) {
      throw new Error('Mod loader inválido: ' + loader);
    }

    let versionId = baseGame;
    if (loader) {
      const installed = await S.loaders.install(loader, baseGame, data.loaderVersion || null);
      versionId = installed.id;
    } else {
      await S.installer.installVanilla(baseGame);
    }
    return S.instances.create({
      name,
      versionId,
      baseGame,
      loader,
      loaderVersion: data.loaderVersion || null,
      icon: data.icon
    });
  }));
  wire('instances:remove', async ({ id }) => {
    if (busy) throw new Error('Aguarde a instalação terminar antes de remover uma instância.');
    if (S.mods && S.mods.hasActive()) throw new Error('Aguarde os downloads da aba Mods terminarem antes de remover uma instância.');
    if (S.launcher.getState().running) throw new Error('Feche o jogo antes de remover uma instância.');
    return S.instances.remove(id);
  });
  wire('instances:launch', ({ id, ...opts } = {}) => exclusive(async () => {
    const inst = await S.instances.get(id);
    if (!inst) throw new Error('Instância não encontrada.');
    const result = await startGame(inst.versionId, { ...opts, gameDir: S.instances.gameDir(inst.id), instanceId: inst.id });
    await S.instances.touch(inst.id);
    return result;
  }));
  wire('instances:openDir', async ({ id }) => {
    const inst = await S.instances.get(id);
    if (!inst) throw new Error('Instância não encontrada.');
    const dir = S.instances.gameDir(inst.id);
    fs.mkdirSync(path.join(dir, 'mods'), { recursive: true });
    shell.openPath(dir);
    return dir;
  });

  // ---- mods / conteúdo (assíncrono no processo principal) ----
  wire('mods:search', (input) => S.mods.search(input || {}));
  wire('mods:versions', (input) => S.mods.versions(input || {}));
  wire('mods:install', (input) => {
    if (busy) throw new Error('Aguarde a instalação atual terminar antes de baixar conteúdo.');
    return S.mods.install(input || {});
  });
  wire('mods:jobs', () => S.mods.listJobs());
  wire('mods:cancel', ({ id } = {}) => S.mods.cancel(id));
  wire('mods:installed', ({ instanceId } = {}) => S.mods.installed(instanceId));
  wire('mods:remove', (input) => {
    const st = S.launcher.getState();
    if (st.running && st.instanceId && st.instanceId === (input && input.instanceId)) {
      throw new Error('Feche o jogo desta instância antes de remover conteúdo.');
    }
    return S.mods.remove(input || {});
  });
  wire('mods:openDir', async ({ instanceId } = {}) => {
    const inst = await S.instances.get(instanceId);
    if (!inst) throw new Error('Instância não encontrada.');
    const dir = path.join(S.instances.gameDir(inst.id), 'mods');
    fs.mkdirSync(dir, { recursive: true });
    shell.openPath(dir);
    return dir;
  });

  // ---- jogar ----
  wire('game:launch', (opts) => exclusive(() => startGame(opts && opts.versionId, opts || {})));
  wire('game:stop', () => S.launcher.stop());
  wire('game:state', () => S.launcher.getState());

  // ---- config ----
  wire('settings:get', () => normalizeSettings(readSettings()));
  wire('settings:set', (input) => {
    if (S.launcher.getState().running) throw new Error('Feche o jogo antes de alterar as configurações.');
    if (busy) throw new Error('Aguarde a instalação terminar antes de alterar as configurações.');
    const next = normalizeSettings(input);
    const nextCustom = (next.installDir && isDirectory(next.installDir)) ? next.installDir : null;
    const before = ROOT();
    if (S.mods && S.mods.hasActive() && (nextCustom || defaultRoot()) !== before) {
      throw new Error('Aguarde os downloads da aba Mods terminarem antes de trocar a pasta de instalação.');
    }
    fs.mkdirSync(defaultRoot(), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify(next, null, 2));
    customRoot = nextCustom;
    if (ROOT() !== before) buildServices(); // nova pasta: recria os serviços na hora, sem reiniciar
    return next;
  });
  wire('paths:pickInstallDir', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Escolha onde instalar as versões do Minecraft',
      properties: ['openDirectory', 'createDirectory']
    });
    if (r.canceled || !r.filePaths.length) return null;
    return r.filePaths[0];
  });

  wire('paths:openRoot', () => { shell.openPath(ROOT()); return true; });
  wire('paths:openGameDir', async ({ versionId }) => {
    let dir = path.join(ROOT(), 'game');
    if (versionId) {
      const owners = (await S.instances.list())
        .filter(inst => String(inst.versionId || '') === String(versionId))
        .sort((a, b) => (Number(b.lastPlayedAt) || 0) - (Number(a.lastPlayedAt) || 0)
          || (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
      if (owners.length) {
        dir = S.instances.gameDir(owners[0].id);
      } else {
        const v = await S.versions.resolve(versionId);
        dir = S.launcher.gameDirFor(v);
      }
    }
    const mods = path.join(dir, 'mods');
    fs.mkdirSync(mods, { recursive: true });
    shell.openPath(mods);
    return mods;
  });
  wire('app:info', () => ({ version: app.getVersion(), root: ROOT(), platform: process.platform }));
  wire('system:info', () => {
    const cpus = os.cpus() || [];
    return {
      totalMemMb: Math.round(os.totalmem() / 1048576),
      freeMemMb: Math.round(os.freemem() / 1048576),
      cpuCount: cpus.length,
      cpuModel: (cpus[0] && cpus[0].model) || 'CPU',
      platform: process.platform,
      arch: process.arch
    };
  });
  wire('display:info', () => {
    let target = screen.getPrimaryDisplay();
    try {
      if (win && !win.isDestroyed()) target = screen.getDisplayMatching(win.getBounds()) || target;
    } catch {}
    const size = target.size || {};
    const work = target.workAreaSize || size;
    const scale = Number(target.scaleFactor) || 1;
    const workWidth = Math.round(Number(work.width) || 0);
    const workHeight = Math.round(Number(work.height) || 0);
    const recommended = recommendResolution({ workWidth, workHeight });
    const nativeWidth = Math.round((Number(size.width) || 0) * scale);
    const nativeHeight = Math.round((Number(size.height) || 0) * scale);
    bootLog(`monitor: ${nativeWidth}x${nativeHeight} @${Math.round(scale * 100)}% · útil ${workWidth}x${workHeight}` +
      (recommended ? ` · rec ${recommended.width}x${recommended.height}` : ''));
    return {
      width: Math.round(Number(size.width) || 0),
      height: Math.round(Number(size.height) || 0),
      workWidth,
      workHeight,
      scaleFactor: scale,
      nativeWidth,
      nativeHeight,
      displayCount: screen.getAllDisplays().length,
      recommended
    };
  });

  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

// Sem tray: quando todas as janelas fecham, encerra de verdade.
app.on('window-all-closed', () => { app.quit(); });

app.on('will-quit', () => {
  try { if (S && S.skinServer) S.skinServer.stop(); } catch { /* ignora */ }
});
