// SamuLauncher - monta a linha de comando do jogo exatamente como o launcher oficial e executa.
// Serve igual para vanilla, Fabric, Forge e NeoForge: o JSON da versão (com inheritsFrom já
// resolvido) traz os argumentos de JVM/jogo do próprio loader, só precisamos substituir ${vars}.
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { resolveLibraryFiles } = require('./libs');
const { rulesAllow, LAUNCHER_FEATURES } = require('./platform');

const LAUNCHER_VERSION = '1.1.0';

const DEFAULT_GC_ARGS = [
  '-XX:+UnlockExperimentalVMOptions',
  '-XX:+UseG1GC',
  '-XX:G1NewSizePercent=20',
  '-XX:G1ReservePercent=20',
  '-XX:MaxGCPauseMillis=50',
  '-XX:G1HeapRegionSize=16M'
];
const SECURITY_ARGS = ['-Dlog4j2.formatMsgNoLookups=true'];

// Windows rejeita linhas de comando > 32767 caracteres (Forge/NeoForge têm classpath enorme)
const MAX_CMDLINE = 28000;

class GameLauncher {
  /** @param {{root:string, log:Function, installer:object, getSettings:Function}} deps */
  constructor({ root, log, installer, getSettings }) {
    this.root = root;
    this.log = log || (() => {});
    this.installer = installer;
    this.getSettings = getSettings || (() => ({}));
    this.proc = null;
    this.runningVersionId = null;
    this.runningInstanceId = null;
    this.exitCode = null;
    this.lastError = null;
    this.listeners = new Set();
  }

  getState() {
    return {
      running: !!this.proc,
      pid: this.proc ? this.proc.pid : null,
      versionId: this.runningVersionId,
      instanceId: this.runningInstanceId,
      exitCode: this.exitCode,
      error: this.lastError
    };
  }

  onChange(cb) { this.listeners.add(cb); }
  emitChange() { for (const cb of this.listeners) cb(this.getState()); }

  /** Vanilla usa a pasta "game" (compatível com versões anteriores); modded usa uma pasta própria por versão. */
  gameDirFor(version) {
    return version.loader
      ? path.join(this.root, 'instances', version.id)
      : path.join(this.root, 'game');
  }

  subst(template, vars) {
    return String(template).replace(/\$\{(\w+)\}/g, (m, k) => (vars[k] !== undefined && vars[k] !== null ? vars[k] : ''));
  }

  /** processa uma lista de argumentos (strings ou {rules, value}) do JSON da versão */
  expandArgs(list, vars) {
    const out = [];
    for (const a of list || []) {
      if (typeof a === 'string') { out.push(this.subst(a, vars)); continue; }
      if (!a || !rulesAllow(a.rules, LAUNCHER_FEATURES)) continue;
      const vals = Array.isArray(a.value) ? a.value : [a.value];
      for (const v of vals) out.push(this.subst(String(v), vars));
    }
    return out;
  }

  buildClasspath(version) {
    const files = resolveLibraryFiles(version);
    const parts = files.classpath.map(f => path.join(this.root, 'libraries', ...f.rel.split('/')));
    parts.push(this.installer.clientJarPath(version));
    return [...new Set(parts)];
  }

  /** Monta { exe, args, gameDir } sem executar (também usado nos testes). */
  async buildCommand(version, account, javaPath, opts = {}) {
    const settings = this.getSettings() || {};
    // Instâncias do jogador passam uma pasta própria; o resto continua no
    // diretório padrão (game/ para vanilla, instances/<versão> para loaders).
    const gameDir = opts.gameDir || this.gameDirFor(version);
    const nativesDir = this.installer.nativesPathFor(version);
    const classpath = this.buildClasspath(version).join(path.delimiter);
    const idxId = (version.assetIndex && version.assetIndex.id) || version.assets || 'legacy';
    const logFile = version.logging && version.logging.client && version.logging.client.file;

    const vars = {
      auth_player_name: account.username,
      auth_uuid: account.uuid,
      auth_access_token: account.accessToken || '0',
      auth_session: `token:${account.accessToken || '0'}:${account.uuid}`,
      auth_xuid: account.xuid || '0',
      clientid: 'samulauncher',
      // contas offline usam "legacy"; com authlib-injector o jogo precisa de
      // "mojang" para buscar o perfil/texturas no servidor local de skins.
      user_type: opts.skinAgent ? 'mojang' : (account.type === 'msa' ? 'msa' : 'legacy'),
      version_name: version.id,
      version_type: version.type || 'release',
      game_directory: gameDir,
      assets_root: path.join(this.root, 'assets'),
      assets_index_name: idxId,
      game_assets: path.join(this.root, 'assets', 'virtual', idxId),
      natives_directory: nativesDir,
      library_directory: path.join(this.root, 'libraries'),
      classpath,
      classpath_separator: path.delimiter,
      resolution_width: String(Number(opts.width) || Number(settings.width) || 854),
      resolution_height: String(Number(opts.height) || Number(settings.height) || 480),
      launcher_name: 'SamuLauncher',
      launcher_version: LAUNCHER_VERSION,
      user_properties: '{}',
      path: logFile ? path.join(this.root, 'assets', 'log_configs', logFile.id) : ''
    };

    // ---- JVM ----
    const mem = Math.max(512, Math.round(Number(settings.memoryMb) || 2048));
    const jvm = [`-Xmx${mem}M`, `-Xms${Math.min(512, mem)}M`, ...DEFAULT_GC_ARGS, ...SECURITY_ARGS];

    const versionJvm = this.expandArgs(version.arguments && version.arguments.jvm, vars);
    jvm.push(...versionJvm);

    // skins offline: agente que redireciona o authlib para o servidor local
    if (opts.skinAgent && opts.skinAgent.jarPath && opts.skinAgent.apiRoot) {
      const already = jvm.some(a => /^-javaagent:.*authlib-injector/i.test(a));
      if (!already) {
        jvm.push(`-javaagent:${opts.skinAgent.jarPath}=${opts.skinAgent.apiRoot}`);
        jvm.push('-Dauthlibinjector.noLogFile');
      }
    }
    // versões antigas (1.12.2 e anteriores, Forge incluído) não trazem arguments.jvm
    if (!versionJvm.some(a => a.startsWith('-Djava.library.path='))) jvm.push(`-Djava.library.path=${nativesDir}`);
    if (!versionJvm.some(a => a.startsWith('-Dminecraft.launcher.brand='))) jvm.push('-Dminecraft.launcher.brand=SamuLauncher');
    if (!versionJvm.some(a => a.startsWith('-Dminecraft.launcher.version='))) jvm.push(`-Dminecraft.launcher.version=${LAUNCHER_VERSION}`);
    if (!versionJvm.includes('-cp') && !versionJvm.includes('-classpath')) jvm.push('-cp', classpath);

    if (logFile && version.logging.client.argument) {
      jvm.push(this.subst(version.logging.client.argument, vars));
    }
    if (settings.extraJvmArgs) {
      for (const a of String(settings.extraJvmArgs).split(/\s+/)) if (a) jvm.push(a);
    }

    // ---- jogo ----
    const game = this.expandArgs(version.arguments && version.arguments.game, vars);
    if (version.minecraftArguments) {
      game.push(...version.minecraftArguments.split(/\s+/).filter(Boolean).map(a => this.subst(a, vars)));
    }
    if (opts.fullscreen) game.push('--fullscreen');
    if (opts.server) {
      const [host, port] = String(opts.server).split(':');
      if (host) { game.push('--server', host); if (port) game.push('--port', port); }
    }

    return { exe: javaPath, args: [...jvm, version.mainClass, ...game], gameDir, nativesDir };
  }

  async launch(version, account, javaPath, opts = {}) {
    if (this.proc) throw new Error('Já existe um jogo rodando. Feche-o antes de iniciar outro.');
    if (!account || !account.username) throw new Error('Nenhuma conta selecionada. Adicione um jogador na aba Contas.');
    this.exitCode = null;
    this.lastError = null;

    const { exe, args, gameDir } = await this.buildCommand(version, account, javaPath, opts);
    fs.mkdirSync(gameDir, { recursive: true });
    if (version.loader) fs.mkdirSync(path.join(gameDir, 'mods'), { recursive: true });

    let finalArgs = args;
    let argFile = null;
    const approxLen = exe.length + args.reduce((s, a) => s + a.length + 3, 0);
    if (process.platform === 'win32' && approxLen > MAX_CMDLINE && version.javaMajor >= 9) {
      // @argfile (Java 9+): tudo vai para um arquivo, evitando o limite de 32k do Windows
      argFile = path.join(this.root, 'cache', `launch-${Date.now()}.args`);
      fs.mkdirSync(path.dirname(argFile), { recursive: true });
      const q = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
      fs.writeFileSync(argFile, args.map(q).join('\n'));
      finalArgs = ['@' + argFile];
      this.log(`[info] linha de comando longa (${approxLen}) -> usando argfile ${argFile}`);
    }
    const cleanupArgFile = () => {
      if (!argFile) return;
      try { fs.rmSync(argFile, { force: true }); } catch { /* ignora */ }
      argFile = null;
    };

    this.log(`Executando: ${exe} ${args.join(' ').replace(/--accessToken \S+/, '--accessToken ***').slice(0, 1500)}${approxLen > 1500 ? ' ...' : ''}`);
    const proc = spawn(exe, finalArgs, {
      cwd: gameDir,
      env: { ...process.env },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    });
    this.proc = proc;
    this.runningVersionId = version.id;
    this.runningInstanceId = opts.instanceId || null;
    this.emitChange();

    const settings = this.getSettings() || {};
    if (settings.closeOnLaunch) {
      // o launcher vai fechar; deixa o jogo independente do processo pai
      try { proc.unref(); } catch { /* ignora */ }
      for (const stream of [proc.stdout, proc.stderr]) {
        try { if (stream && typeof stream.unref === 'function') stream.unref(); } catch { /* ignora */ }
      }
    }

    const pipe = (d) => String(d).split(/\r?\n/).forEach(l => l && this.log(l));
    proc.stdout.on('data', pipe);
    proc.stderr.on('data', pipe);
    proc.on('error', (err) => {
      cleanupArgFile();
      this.lastError = err.message;
      this.log(`[ERRO] ${err.message}`);
      this.proc = null;
      this.runningInstanceId = null;
      this.emitChange();
    });
    proc.on('exit', (code) => {
      cleanupArgFile();
      this.exitCode = code;
      const why = code === null ? 'sinal' : `código ${code}${code ? ` (0x${(code >>> 0).toString(16).toUpperCase()})` : ''}`;
      this.log(`Jogo encerrou com ${why}`);
      this.proc = null;
      this.runningInstanceId = null;
      this.emitChange();
    });

    return { pid: proc.pid, gameDir };
  }

  async stop() {
    const proc = this.proc;
    if (!proc || proc.exitCode !== null) return false;
    try {
      if (process.platform === 'win32') {
        // encerra também processos filhos criados pelo loader
        await new Promise((resolve) => {
          const killer = spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
          killer.once('error', resolve);
          killer.once('exit', resolve);
        });
      } else {
        proc.kill('SIGTERM');
      }
      return true;
    } catch {
      try { proc.kill(); } catch { /* já morreu */ }
      return true;
    }
  }
}

module.exports = { GameLauncher, LAUNCHER_VERSION };
