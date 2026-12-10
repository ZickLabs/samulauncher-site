// SamuLauncher - Java: detecção + download automático do Temurin (Adoptium)
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileP = promisify(execFile);
const net = require('./download');
const { extractZip } = require('./zip');

const ADOPTIUM_API = 'https://api.adoptium.net/v3';
const IS_WIN = process.platform === 'win32';

/** Java 16 (1.17) não tem build GA atual no Adoptium; o 17 roda 1.17 normalmente. */
function normalizeMajor(m) {
  const n = Number(m) || 8;
  if (n < 8) return 8;
  if (n > 8 && n < 17) return n === 11 ? 11 : 17;
  return n;
}

class JavaManager {
  constructor(root, progress) {
    this.root = root;
    this.progress = progress || (() => {});
    this.runtimeDir = path.join(root, 'runtime');
  }

  emit(stage, pct, detail) { this.progress({ stage, pct, detail: detail || '' }); }

  javaExe(home) {
    return path.join(home, 'bin', IS_WIN ? 'java.exe' : 'java');
  }

  /** { installed: {major: path}, system: path|null } */
  async status() {
    const installed = {};
    try {
      for (const e of await fsp.readdir(this.runtimeDir, { withFileTypes: true })) {
        if (e.isDirectory() && /^java-\d+$/.test(e.name)) {
          const bin = this.javaExe(path.join(this.runtimeDir, e.name));
          if (fs.existsSync(bin)) installed[Number(e.name.split('-')[1])] = bin;
        }
      }
    } catch { /* nada instalado */ }
    return { installed, system: await this.findSystemJava() };
  }

  async findSystemJava() {
    const exe = IS_WIN ? 'java.exe' : 'java';
    if (process.env.JAVA_HOME) {
      const p = path.join(process.env.JAVA_HOME, 'bin', exe);
      if (fs.existsSync(p)) return p;
    }
    try {
      const { stdout } = await execFileP(IS_WIN ? 'where' : 'which', ['java'], { timeout: 5000, windowsHide: true });
      const first = String(stdout).split(/\r?\n/).map(s => s.trim()).find(Boolean);
      if (first && fs.existsSync(first)) return first;
    } catch { /* não encontrou */ }
    return null;
  }

  /** Lê a versão major de um java (o "-version" escreve no STDERR). */
  async detectMajor(javaExe) {
    const r = await execFileP(javaExe, ['-version'], { timeout: 15000, windowsHide: true });
    const out = `${r.stderr || ''}\n${r.stdout || ''}`;
    const m = /version "(\d+)(?:\.(\d+))?/.exec(out);
    if (!m) return null;
    return m[1] === '1' && m[2] ? Number(m[2]) : Number(m[1]);
  }

  /**
   * Garante um Java adequado. Versões antigas (Forge 1.12.2 etc.) quebram em Java novo,
   * então só aceita o Java do sistema se for EXATAMENTE a major pedida; senão baixa o Temurin.
   */
  async ensureForMajor(major) {
    const want = normalizeMajor(major);
    const own = this.javaExe(path.join(this.runtimeDir, `java-${want}`));
    if (fs.existsSync(own)) return own;

    const sys = await this.findSystemJava();
    if (sys) {
      const got = await this.detectMajor(sys).catch(() => null);
      if (got === want) return sys;
    }
    return this.downloadTemurin(want);
  }

  async downloadTemurin(major) {
    this.emit('java', 0, `Procurando Temurin ${major}...`);
    const osName = IS_WIN ? 'windows' : process.platform === 'darwin' ? 'mac' : 'linux';
    // Adoptium usa "x86" para 32 bits (não "x32").
    const arch = process.arch === 'x64' ? 'x64' : process.arch === 'arm64' ? 'aarch64' : 'x86';

    let pkg = null;
    for (const imageType of ['jre', 'jdk']) {
      const url = `${ADOPTIUM_API}/assets/feature_releases/${major}/ga?architecture=${arch}&image_type=${imageType}&os=${osName}&vendor=eclipse&sort_method=DEFAULT&sort_order=DESC&page_size=1`;
      try {
        const assets = JSON.parse((await net.fetchBuffer(url)).toString('utf8'));
        const bin = assets[0] && assets[0].binaries && assets[0].binaries[0];
        if (bin && bin.package && bin.package.link) { pkg = bin.package; break; }
      } catch { /* tenta o próximo tipo */ }
    }
    if (!pkg) throw new Error(`Nenhum Java ${major} (Temurin) encontrado para ${osName}/${arch}`);

    const destDir = path.join(this.runtimeDir, `java-${major}`);
    await fsp.rm(destDir, { recursive: true, force: true });
    await fsp.mkdir(destDir, { recursive: true });
    const archive = path.join(destDir, IS_WIN ? 'runtime.zip' : 'runtime.tar.gz');

    this.emit('java', 5, `Baixando Java ${major} (${net.humanSize(pkg.size || 0)})...`);
    await net.downloadFile(pkg.link, archive, null, (r, t) =>
      this.emit('java', 5 + 80 * (r / (t || pkg.size || r)), `Java ${major}: ${net.humanSize(r)}`));

    this.emit('java', 88, 'Extraindo Java...');
    const tmp = path.join(destDir, '_x');
    await fsp.mkdir(tmp, { recursive: true });
    if (IS_WIN) await extractZip(archive, tmp);
    else await execFileP('tar', ['-xzf', archive, '-C', tmp]);

    // o pacote traz uma pasta raiz (jdk-17.0.x+y-jre); sobe o conteúdo para destDir
    let inner = (await fsp.readdir(tmp, { withFileTypes: true })).find(d => d.isDirectory());
    let src = inner ? path.join(tmp, inner.name) : tmp;
    if (process.platform === 'darwin' && fs.existsSync(path.join(src, 'Contents', 'Home'))) src = path.join(src, 'Contents', 'Home');
    for (const f of await fsp.readdir(src)) {
      await fsp.rename(path.join(src, f), path.join(destDir, f)).catch(async () => {
        await fsp.cp(path.join(src, f), path.join(destDir, f), { recursive: true });
      });
    }
    await fsp.rm(tmp, { recursive: true, force: true });
    await fsp.rm(archive, { force: true });

    const exe = this.javaExe(destDir);
    if (!fs.existsSync(exe)) throw new Error('Java extraído, mas o executável não foi encontrado: ' + exe);
    if (!IS_WIN) await fsp.chmod(exe, 0o755).catch(() => {});
    this.emit('java', 100, `Java ${major} instalado`);
    return exe;
  }
}

module.exports = { JavaManager, normalizeMajor };
