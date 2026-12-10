// SamuLauncher - skins: upload para contas Mojang + preview local para offline
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { fetchBuffer } = require('./download');

const MINECRAFT_SERVICES = 'https://api.minecraftservices.com';

class SkinManager {
  constructor(root) {
    this.skinsDir = path.join(root, 'skins');
    this.cacheDir = path.join(root, 'cache', 'skins');
  }

  /** Lista skins locais salvas (para contas offline / uso futuro). */
  async listLocal() {
    try {
      const files = await fsp.readdir(this.skinsDir);
      return files.filter(f => /\.(png)$/i.test(f)).map(f => ({
        name: f.replace(/\.png$/i, ''),
        path: path.join(this.skinsDir, f)
      })).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    } catch {
      return [];
    }
  }

  /** Salva uma skin (PNG 64x64, formatos classic/slim) enviada pelo usuário. */
  async saveLocal(name, pngDataBase64) {
    const b64 = String(pngDataBase64 || '').replace(/^data:image\/png;base64,/, '');
    if (!b64) throw new Error('Dados da skin vazios');
    const buf = Buffer.from(b64, 'base64');
    if (buf.length < 100 || buf.length > 10 * 1024 * 1024) throw new Error('PNG inválido ou muito grande');
    // valida assinatura PNG
    if (buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) {
      throw new Error('Arquivo não é um PNG');
    }
    await fsp.mkdir(this.skinsDir, { recursive: true });
    const safe = String(name || 'skin').replace(/[^\w\-]/g, '_').slice(0, 40) || 'skin';
    const dest = path.join(this.skinsDir, `${safe}.png`);
    await fsp.writeFile(dest, buf);
    return { name: safe, path: dest };
  }

  async removeLocal(name) {
    const raw = String(name || '').trim();
    const safe = raw.replace(/[^\w\-]/g, '_');
    let target = path.join(this.skinsDir, `${safe}.png`);
    // Nomes de arquivo podem ter espaços/acentos; remove o arquivo exato que a
    // lista mostrou em vez de tentar adivinhar pelo nome sanitizado.
    try {
      const files = await fsp.readdir(this.skinsDir);
      const byDisplay = files.find(f => f.replace(/\.png$/i, '').toLowerCase() === raw.toLowerCase());
      const byFile = files.find(f => f.toLowerCase() === `${safe}.png`.toLowerCase());
      const hit = byDisplay || byFile;
      if (hit) target = path.join(this.skinsDir, hit);
    } catch { /* pasta ainda não existe */ }
    await fsp.rm(target, { force: true });
    return true;
  }

  /**
   * Aplica skin numa conta Mojang (requer accessToken real de login Microsoft/Mojang).
   * variant: 'classic' | 'slim'
   */
  async applyToMojangAccount(accessToken, uuid, skinPath, variant = 'classic') {
    const buf = await fsp.readFile(skinPath);
    const boundary = 'SamuBoundary' + Date.now();
    const model = variant === 'slim' ? 'slim' : 'classic';
    const head = Buffer.from(
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="variant"\r\n\r\n${model}\r\n` +
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="skin.png"\r\n` +
      `Content-Type: image/png\r\n\r\n`
    );
    const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
    const body = Buffer.concat([head, buf, tail]);

    const res = await new Promise((resolve, reject) => {
      const req = require('https').request(
        `${MINECRAFT_SERVICES}/minecraft/profile/skins`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': `multipart/form-data; boundary=${boundary}`,
            'Content-Length': body.length
          },
          timeout: 30000
        },
        (res) => {
          const chunks = [];
          res.on('data', c => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
        }
      );
      req.on('error', reject);
      req.on('timeout', () => req.destroy(new Error('timeout')));
      req.write(body);
      req.end();
    });

    // A Mojang responde 200 ou 204 dependendo do endpoint/versão da API.
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Mojang recusou a skin (HTTP ${res.status}). É preciso conta original logada.`);
    }
    return true;
  }

  /** Baixa a skin de um jogador original (por uuid) para exibir no launcher. */
  async fetchSkinOf(uuid) {
    const url = `https://crafatar.com/skins/${uuid}`;
    const buf = await fetchBuffer(url);
    await fsp.mkdir(this.cacheDir, { recursive: true });
    const dest = path.join(this.cacheDir, `${uuid}.png`);
    await fsp.writeFile(dest, buf);
    return dest;
  }
}

module.exports = { SkinManager };
