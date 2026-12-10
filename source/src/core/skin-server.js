// SamuLauncher - skins offline: servidor Yggdrasil local + authlib-injector
// O jogo (vanilla ou modded) recebe -javaagent apontando para este servidor,
// que entrega a skin PNG da conta ativa como textura assinada.
const http = require('http');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { fetchJson, downloadFile, sha1 } = require('./download');

const AUTHLIB_FALLBACK = 'https://github.com/yushijinhun/authlib-injector/releases/download/v1.2.8/authlib-injector-1.2.8.jar';
const AUTHLIB_MIN_BYTES = 100 * 1024;

function looksLikeJar(buf) {
  return buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
}

/** Baixa (uma vez) o authlib-injector para root/tools e devolve o caminho do JAR. */
async function ensureAuthlibJar(root, log) {
  const dir = path.join(root, 'tools');
  const dest = path.join(dir, 'authlib-injector.jar');
  try {
    const st = await fsp.stat(dest);
    if (st.isFile() && st.size > AUTHLIB_MIN_BYTES) return dest;
  } catch { /* ainda não existe */ }
  await fsp.mkdir(dir, { recursive: true });
  let url = AUTHLIB_FALLBACK;
  try {
    const rel = await fetchJson('https://api.github.com/repos/yushijinhun/authlib-injector/releases/latest');
    const asset = (rel.assets || []).find(a => /\.jar$/i.test(a.name || ''));
    if (asset && asset.browser_download_url) url = asset.browser_download_url;
  } catch {
    if (log) log('authlib-injector: API do GitHub indisponível, usando versão fixa v1.2.8.');
  }
  const tmp = dest + '.download';
  try {
    if (log) log('Baixando authlib-injector para as skins offline...');
    await downloadFile(url, tmp, null, null, 3);
    const buf = await fsp.readFile(tmp);
    if (!looksLikeJar(buf)) throw new Error('arquivo baixado não é um JAR válido');
    await fsp.rename(tmp, dest);
    if (log) log('authlib-injector pronto.');
    return dest;
  } catch (err) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw new Error('falha ao baixar authlib-injector: ' + err.message);
  }
}

function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('corpo grande demais'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

class SkinServer {
  constructor(root, log) {
    this.root = root;
    this.log = log || (() => {});
    this.server = null;
    this.port = 0;
    this.keys = null;
    this.profile = null;
    this.accessToken = null;
  }

  get apiRoot() {
    return `http://127.0.0.1:${this.port}/api/yggdrasil`;
  }

  async ensureStarted() {
    if (this.server && this.port) return this.port;
    this.keys = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
    });
    this.server = http.createServer((req, res) => {
      this.handle(req, res).catch((err) => {
        try { this.sendJson(res, 500, { error: 'erro interno' }); } catch { /* já respondido */ }
        if (this.log) this.log('[skins] erro no servidor local: ' + err.message);
      });
    });
    await new Promise((resolve, reject) => {
      const onError = (err) => { this.server = null; this.port = 0; reject(err); };
      this.server.once('error', onError);
      this.server.listen(0, '127.0.0.1', () => {
        this.server.off('error', onError);
        this.port = this.server.address().port;
        resolve();
      });
    });
    return this.port;
  }

  /**
   * Prepara a skin da conta ativa e devolve os dados para a JVM.
   * @returns {Promise<{apiRoot:string, jarPath:string, accessToken:string}>}
   */
  async prepareForAccount(account, opts = {}) {
    if (!account || !account.username) throw new Error('Conta inválida para skins');
    await this.ensureStarted();
    this.accessToken = crypto.randomBytes(16).toString('hex');

    let skinPath = null;
    const skinName = account.skin && account.skin.name;
    if (skinName) {
      const candidate = path.join(this.root, 'skins', `${skinName}.png`);
      try {
        const st = await fsp.stat(candidate);
        if (st.isFile() && st.size > 0) skinPath = candidate;
      } catch { /* skin removida do disco */ }
    }

    let textureHash = null;
    if (skinPath) {
      const buf = await fsp.readFile(skinPath);
      textureHash = sha1(buf).slice(0, 16);
    }

    this.profile = {
      username: String(account.username),
      uuid: String(account.uuid || '').replace(/-/g, '').toLowerCase(),
      skinPath,
      textureHash,
      variant: account.skin && account.skin.variant === 'slim' ? 'slim' : 'classic'
    };

    const jarPath = opts.jarPath || await ensureAuthlibJar(this.root, this.log);
    return { apiRoot: this.apiRoot, jarPath, accessToken: this.accessToken };
  }

  sendJson(res, status, obj) {
    const body = Buffer.from(JSON.stringify(obj));
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': 'no-store'
    });
    res.end(body);
  }

  sendEmpty(res, status = 204) {
    res.writeHead(status);
    res.end();
  }

  profileObject() {
    const p = this.profile;
    if (!p) return null;
    const out = { id: p.uuid, name: p.username, properties: [] };
    if (p.skinPath) {
      const url = `http://127.0.0.1:${this.port}/textures/${p.uuid}/${p.textureHash}.png`;
      const texture = {
        timestamp: Date.now(),
        profileId: p.uuid,
        profileName: p.username,
        textures: { SKIN: { url } }
      };
      if (p.variant === 'slim') texture.textures.SKIN.metadata = { model: 'slim' };
      const value = Buffer.from(JSON.stringify(texture)).toString('base64');
      const signature = crypto.sign('sha1', Buffer.from(value), this.keys.privateKey).toString('base64');
      out.properties.push({ name: 'textures', value, signature });
    }
    return out;
  }

  async handle(req, res) {
    const url = new URL(req.url, 'http://127.0.0.1');
    const p = decodeURIComponent(url.pathname);
    const method = req.method || 'GET';

    if (p === '/api/yggdrasil' || p === '/api/yggdrasil/') {
      return this.sendJson(res, 200, {
        meta: {
          serverName: 'SamuLauncher',
          implementationName: 'SamuLauncher',
          implementationVersion: '1.0.0'
        },
        skinDomains: ['127.0.0.1', 'localhost'],
        signaturePublickey: this.keys.publicKey
      });
    }

    if (p === '/api/yggdrasil/authserver/authenticate' && method === 'POST') {
      await readBody(req);
      const profile = this.profileObject();
      if (!profile) {
        return this.sendJson(res, 403, { error: 'ForbiddenOperationException', errorMessage: 'Nenhuma conta ativa' });
      }
      return this.sendJson(res, 200, {
        accessToken: this.accessToken,
        clientToken: this.accessToken,
        availableProfiles: [{ id: profile.id, name: profile.name }],
        selectedProfile: { id: profile.id, name: profile.name }
      });
    }

    if (p === '/api/yggdrasil/authserver/refresh' && method === 'POST') {
      await readBody(req);
      const profile = this.profileObject();
      if (!profile) {
        return this.sendJson(res, 403, { error: 'ForbiddenOperationException', errorMessage: 'Nenhuma conta ativa' });
      }
      return this.sendJson(res, 200, {
        accessToken: this.accessToken,
        clientToken: this.accessToken,
        selectedProfile: { id: profile.id, name: profile.name }
      });
    }

    if (p === '/api/yggdrasil/authserver/validate' && method === 'POST') {
      await readBody(req);
      return this.sendEmpty(res, 204);
    }

    if ((p === '/api/yggdrasil/authserver/invalidate' || p === '/api/yggdrasil/authserver/signout') && method === 'POST') {
      await readBody(req);
      return this.sendEmpty(res);
    }

    if (p === '/api/yggdrasil/sessionserver/session/minecraft/join' && method === 'POST') {
      await readBody(req);
      return this.sendEmpty(res);
    }

    const profileMatch = p.match(/^\/api\/yggdrasil\/sessionserver\/session\/minecraft\/profile\/([^/]+)$/);
    if (profileMatch && method === 'GET') {
      const profile = this.profileObject();
      if (!profile) return this.sendEmpty(res, 204);
      const want = profileMatch[1].replace(/-/g, '').toLowerCase();
      if (want !== profile.id) return this.sendEmpty(res, 204);
      return this.sendJson(res, 200, profile);
    }

    const texMatch = p.match(/^\/textures\/([^/]+)\/([^/]+)\.png$/);
    if (texMatch && method === 'GET') {
      const current = this.profile;
      const want = texMatch[1].replace(/-/g, '').toLowerCase();
      // Aceita qualquer hash do perfil: se a skin mudar com o jogo já aberto,
      // uma URL antiga ainda entrega a textura atual em vez de 404.
      if (!current || !current.skinPath || want !== current.uuid) {
        return this.sendEmpty(res, 404);
      }
      try {
        const st = await fsp.stat(current.skinPath);
        res.writeHead(200, {
          'Content-Type': 'image/png',
          'Content-Length': st.size,
          'Cache-Control': 'public, max-age=600'
        });
        fs.createReadStream(current.skinPath).pipe(res);
      } catch {
        this.sendEmpty(res, 404);
      }
      return;
    }

    return this.sendEmpty(res, 404);
  }

  async stop() {
    const server = this.server;
    this.server = null;
    this.port = 0;
    if (!server) return;
    await new Promise((resolve) => {
      try {
        server.close(() => resolve());
      } catch {
        resolve();
      }
      const timer = setTimeout(resolve, 1500);
      if (timer.unref) timer.unref();
    });
  }
}

module.exports = { SkinServer, ensureAuthlibJar };
