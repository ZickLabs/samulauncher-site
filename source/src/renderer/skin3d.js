/* SamuLauncher - 3D Minecraft skin preview
 * Software rasterizer: perspective-correct textures, z-buffer, slim/classic,
 * 64x32 legacy conversion and HD skins. No external dependencies.
 */
(function () {
  'use strict';

  const BASE = 64;
  const TEX_SIZE = BASE * BASE * 4;

  /* ---------------- texture preparation ---------------- */

  function makeCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      if (!src) return reject(new Error('empty skin source'));
      const img = new Image();
      if (/^https?:/i.test(src)) img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('failed to load skin image'));
      img.src = src;
    });
  }

  function legacyToModern(img) {
    // Skins antigas são 2:1 (64x32, 128x64, 256x128). Reduz para 64x32 antes de
    // espelhar, senão skins HD antigas usariam coordenadas erradas.
    const base = makeCanvas(BASE, 32);
    const bg = base.getContext('2d');
    bg.imageSmoothingEnabled = img.width !== BASE || img.height !== 32;
    bg.imageSmoothingQuality = 'high';
    bg.drawImage(img, 0, 0, img.width, img.height, 0, 0, BASE, 32);

    const c = makeCanvas(BASE, BASE);
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, BASE, BASE);
    g.drawImage(base, 0, 0);

    const mirror = (sx, sy, sw, sh, dx, dy) => {
      g.save();
      g.translate(dx + sw, dy);
      g.scale(-1, 1);
      g.drawImage(base, sx, sy, sw, sh, 0, 0, sw, sh);
      g.restore();
    };
    // right leg -> left leg
    mirror(0, 16, 16, 16, 16, 48);
    // right arm -> left arm
    mirror(40, 16, 16, 16, 32, 48);
    return c;
  }

  function normalizeSkin(img) {
    // 2:1 = skin antiga (inclui versões HD antigas)
    const src = (img.width === img.height * 2) ? legacyToModern(img) : img;
    const c = makeCanvas(BASE, BASE);
    const g = c.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingEnabled = src.width !== BASE || src.height !== BASE;
    g.imageSmoothingQuality = 'high';
    g.clearRect(0, 0, BASE, BASE);
    g.drawImage(src, 0, 0, src.width, src.height, 0, 0, BASE, BASE);
    const data = g.getImageData(0, 0, BASE, BASE).data;
    return { data, slim: detectSlim(data) };
  }

  function alphaAt(data, x, y) {
    return data[(y * BASE + x) * 4 + 3];
  }

  function detectSlim(data) {
    // Classic arms use the full 4px back strip (x=52..55). Slim arms leave
    // x=54..55 transparent while still painting the 3px front strip.
    let opaqueBack = 0;
    let opaqueFront = 0;
    for (let y = 20; y < 32; y++) {
      for (let x = 54; x < 56; x++) if (alphaAt(data, x, y) > 32) opaqueBack++;
      for (let x = 44; x < 47; x++) if (alphaAt(data, x, y) > 32) opaqueFront++;
    }
    return opaqueFront > 8 && opaqueBack < 8;
  }

  /* ---------------- UV layout (64x64 modern) ---------------- */

  const UV = {
    head: {
      base: { top: [8, 0, 8, 8], bottom: [16, 0, 8, 8], right: [0, 8, 8, 8], front: [8, 8, 8, 8], left: [16, 8, 8, 8], back: [24, 8, 8, 8] },
      overlay: { top: [40, 0, 8, 8], bottom: [48, 0, 8, 8], right: [32, 8, 8, 8], front: [40, 8, 8, 8], left: [48, 8, 8, 8], back: [56, 8, 8, 8] }
    },
    body: {
      base: { top: [20, 16, 8, 4], bottom: [28, 16, 8, 4], right: [16, 20, 4, 12], front: [20, 20, 8, 12], left: [28, 20, 4, 12], back: [32, 20, 8, 12] },
      overlay: { top: [20, 32, 8, 4], bottom: [28, 32, 8, 4], right: [16, 36, 4, 12], front: [20, 36, 8, 12], left: [28, 36, 4, 12], back: [32, 36, 8, 12] }
    },
    rightArm: {
      base: { top: [44, 16, 4, 4], bottom: [48, 16, 4, 4], right: [40, 20, 4, 12], front: [44, 20, 4, 12], left: [48, 20, 4, 12], back: [52, 20, 4, 12] },
      overlay: { top: [44, 32, 4, 4], bottom: [48, 32, 4, 4], right: [40, 36, 4, 12], front: [44, 36, 4, 12], left: [48, 36, 4, 12], back: [52, 36, 4, 12] }
    },
    rightArmSlim: {
      base: { top: [44, 16, 3, 4], bottom: [47, 16, 3, 4], right: [40, 20, 4, 12], front: [44, 20, 3, 12], left: [47, 20, 4, 12], back: [51, 20, 3, 12] },
      overlay: { top: [44, 32, 3, 4], bottom: [47, 32, 3, 4], right: [40, 36, 4, 12], front: [44, 36, 3, 12], left: [47, 36, 4, 12], back: [51, 36, 3, 12] }
    },
    leftArm: {
      base: { top: [36, 48, 4, 4], bottom: [40, 48, 4, 4], right: [32, 52, 4, 12], front: [36, 52, 4, 12], left: [40, 52, 4, 12], back: [44, 52, 4, 12] },
      overlay: { top: [52, 48, 4, 4], bottom: [56, 48, 4, 4], right: [48, 52, 4, 12], front: [52, 52, 4, 12], left: [56, 52, 4, 12], back: [60, 52, 4, 12] }
    },
    leftArmSlim: {
      base: { top: [36, 48, 3, 4], bottom: [39, 48, 3, 4], right: [32, 52, 4, 12], front: [36, 52, 3, 12], left: [39, 52, 4, 12], back: [43, 52, 3, 12] },
      overlay: { top: [52, 48, 3, 4], bottom: [55, 48, 3, 4], right: [48, 52, 4, 12], front: [52, 52, 3, 12], left: [55, 52, 4, 12], back: [59, 52, 3, 12] }
    },
    rightLeg: {
      base: { top: [4, 16, 4, 4], bottom: [8, 16, 4, 4], right: [0, 20, 4, 12], front: [4, 20, 4, 12], left: [8, 20, 4, 12], back: [12, 20, 4, 12] },
      overlay: { top: [4, 32, 4, 4], bottom: [8, 32, 4, 4], right: [0, 36, 4, 12], front: [4, 36, 4, 12], left: [8, 36, 4, 12], back: [12, 36, 4, 12] }
    },
    leftLeg: {
      base: { top: [20, 48, 4, 4], bottom: [24, 48, 4, 4], right: [16, 52, 4, 12], front: [20, 52, 4, 12], left: [24, 52, 4, 12], back: [28, 52, 4, 12] },
      overlay: { top: [4, 48, 4, 4], bottom: [8, 48, 4, 4], right: [0, 52, 4, 12], front: [4, 52, 4, 12], left: [8, 52, 4, 12], back: [12, 52, 4, 12] }
    }
  };

  /* ---------------- geometry ---------------- */

  // Luz fixa por face + leve escurecimento nas pernas/parte baixa. Sem isso,
  // skins de uma cor só (tipo verde) viram um bloco sem profundidade.
  const SHADE = { top: 1.06, bottom: 0.46, front: 0.93, back: 0.64, left: 0.79, right: 0.79 };
  const UV_INSET = 0.01; // evita samplear o pixel vizinho nas emendas da textura

  // Corners ordered: top-left, top-right, bottom-right, bottom-left
  // as seen from outside the box. UV origin maps to the first corner.
  // Guardamos a normal para fora de cada face: o culling não pode depender do
  // winding dos vértices (a face de baixo, por exemplo, é gerada invertida).
  function boxFaces(x0, y0, z0, x1, y1, z1, set, layer) {
    const uv = set[layer];
    const mk = (key, pts, normal) => ({ key, pts, uv: uv[key], overlay: layer === 'overlay', normal });
    return [
      mk('front', [[x0, y1, z1], [x1, y1, z1], [x1, y0, z1], [x0, y0, z1]], [0, 0, 1]),
      mk('back', [[x1, y1, z0], [x0, y1, z0], [x0, y0, z0], [x1, y0, z0]], [0, 0, -1]),
      mk('left', [[x1, y1, z1], [x1, y1, z0], [x1, y0, z0], [x1, y0, z1]], [1, 0, 0]),
      mk('right', [[x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [x0, y0, z0]], [-1, 0, 0]),
      mk('top', [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], [0, 1, 0]),
      mk('bottom', [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [0, -1, 0])
    ];
  }

  function partBoxes(set, min, size, inflate) {
    const [x, y, z] = min;
    const [w, h, d] = size;
    const i = inflate || 0;
    const out = [];
    if (set.base) out.push(...boxFaces(x, y, z, x + w, y + h, z + d, set, 'base'));
    if (set.overlay) out.push(...boxFaces(x - i, y - i, z - i, x + w + i, y + h + i, z + d + i, set, 'overlay'));
    return out;
  }

  function buildModel(slim) {
    const armW = slim ? 3 : 4;
    const rArm = slim ? UV.rightArmSlim : UV.rightArm;
    const lArm = slim ? UV.leftArmSlim : UV.leftArm;
    const faces = [];
    faces.push(...partBoxes(UV.head, [-4, 24, -4], [8, 8, 8], 0.3));
    faces.push(...partBoxes(UV.body, [-4, 12, -2], [8, 12, 4], 0.3));
    faces.push(...partBoxes(rArm, [-4 - armW, 12, -2], [armW, 12, 4], 0.3));
    faces.push(...partBoxes(lArm, [4, 12, -2], [armW, 12, 4], 0.3));
    faces.push(...partBoxes(UV.rightLeg, [-4, 0, -2], [4, 12, 4], 0.3));
    faces.push(...partBoxes(UV.leftLeg, [0, 0, -2], [4, 12, 4], 0.3));
    return { faces, slim };
  }

  /* ---------------- renderer ---------------- */

  function faceFacingCamera(face, cosY, sinY, cosP, sinP) {
    // A câmera fica no lado -Z. A face aparece quando a normal para FORA
    // aponta para ela, ou seja, depois da rotação nz < 0. Usar a normal
    // declarada evita depender da ordem dos vértices de cada face.
    const n = face.normal || [0, 0, 1];
    const nz1 = -n[0] * sinY + n[2] * cosY;
    const nz2 = n[1] * sinP + nz1 * cosP;
    return nz2 < 0;
  }

  function render(canvas, model, view) {
    const W = canvas.width;
    const H = canvas.height;
    if (!W || !H) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const yaw = view.yaw;
    const pitch = view.pitch;
    const zoom = view.zoom;
    const cosY = Math.cos(yaw), sinY = Math.sin(yaw);
    const cosP = Math.cos(pitch), sinP = Math.sin(pitch);
    const dist = 70;
    const f = (0.74 * H * dist / 32) * zoom;
    const cx = W / 2;
    const cy = H / 2;

    const project = (p) => {
      const x = p[0];
      const y = p[1] - 16;
      const z = p[2];
      const rx = x * cosY + z * sinY;
      let rz = -x * sinY + z * cosY;
      const ry = y * cosP - rz * sinP;
      rz = y * sinP + rz * cosP;
      const camZ = rz + dist;
      const inv = 1 / camZ;
      const s = f * inv;
      return [cx + rx * s, cy - ry * s, inv];
    };

    let fb = view.fb;
    if (!fb || fb.w !== W || fb.h !== H || !fb.image || fb.image.width !== W || fb.image.height !== H) {
      fb = view.fb = { w: W, h: H, image: ctx.createImageData(W, H), zbuf: new Float32Array(W * H) };
    }
    const pixels = fb.image.data;
    const zbuf = fb.zbuf;
    pixels.fill(0);
    zbuf.fill(0);

    const skin = view.skin;
    const tex = skin && skin.data;

    if (model && tex) {
      for (const face of model.faces) {
        // Back-face culling: as faces são fechadas, metade nunca aparece.
        // Além de economizar rasterização, evita que uma face interna vaze
        // nas emendas quando o modelo está quase de perfil.
        if (!faceFacingCamera(face, cosY, sinY, cosP, sinP)) continue;
        const pts = [project(face.pts[0]), project(face.pts[1]), project(face.pts[2]), project(face.pts[3])];
        const [u, v, uw, uh] = face.uv;
        // Insere meio texel virtual nas bordas: sem isso, a interpolação chega
        // em u+uw e o vizinho da textura "vaza" como uma linha branca.
        const u0 = u + UV_INSET, u1 = u + uw - UV_INSET;
        const v0 = v + UV_INSET, v1 = v + uh - UV_INSET;
        const uvs = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
        const avgY = (face.pts[0][1] + face.pts[1][1] + face.pts[2][1] + face.pts[3][1]) / 4;
        const heightShade = 0.90 + 0.10 * Math.max(0, Math.min(1, avgY / 32));
        const shade = (SHADE[face.key] || 0.8) * heightShade;
        drawTri(pixels, zbuf, W, H, pts[0], pts[1], pts[2], uvs[0], uvs[1], uvs[2], tex, shade, face.overlay);
        drawTri(pixels, zbuf, W, H, pts[0], pts[2], pts[3], uvs[0], uvs[2], uvs[3], tex, shade, face.overlay);
      }
    }

    ctx.putImageData(fb.image, 0, 0);
  }

  function drawTri(pixels, zbuf, W, H, a, b, c, ua, ub, uc, tex, shade, overlay) {
    let x0 = a[0], y0 = a[1],
      x1 = b[0], y1 = b[1],
      x2 = c[0], y2 = c[1];
    let t0 = ua, t1 = ub, t2 = uc;
    let area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
    if (Math.abs(area) < 1e-6) return;
    let invZ0 = a[2], invZ1 = b[2], invZ2 = c[2];
    if (area < 0) {
      // Normaliza o winding na tela trocando os vértices 1 e 2 junto com
      // UV e profundidade. Sem isso, faces geradas com winding invertido
      // (como a de baixo dos boxes) eram descartadas pelo teste baricêntrico.
      let tx = x1, ty = y1;
      x1 = x2; y1 = y2;
      x2 = tx; y2 = ty;
      let tt = t1; t1 = t2; t2 = tt;
      const tz = invZ1; invZ1 = invZ2; invZ2 = tz;
      area = -area;
    }
    const invArea = 1 / area;
    const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
    const maxX = Math.min(W - 1, Math.ceil(Math.max(x0, x1, x2)));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
    const maxY = Math.min(H - 1, Math.ceil(Math.max(y0, y1, y2)));
    if (minX > maxX || minY > maxY) return;

    const uz0 = t0[0] * invZ0, vz0 = t0[1] * invZ0;
    const uz1 = t1[0] * invZ1, vz1 = t1[1] * invZ1;
    const uz2 = t2[0] * invZ2, vz2 = t2[1] * invZ2;

    for (let py = minY; py <= maxY; py++) {
      const fy = py + 0.5;
      for (let px = minX; px <= maxX; px++) {
        const fx = px + 0.5;
        let w0 = (x2 - x1) * (fy - y1) - (y2 - y1) * (fx - x1);
        let w1 = (x0 - x2) * (fy - y2) - (y0 - y2) * (fx - x2);
        let w2 = (x1 - x0) * (fy - y0) - (y1 - y0) * (fx - x0);
        // A área já foi normalizada para positiva no topo do triângulo.
        w0 *= invArea; w1 *= invArea; w2 *= invArea;
        if (w0 < -0.0001 || w1 < -0.0001 || w2 < -0.0001) continue;
        if (w0 < 0) w0 = 0; if (w1 < 0) w1 = 0; if (w2 < 0) w2 = 0;

        const invZ = w0 * invZ0 + w1 * invZ1 + w2 * invZ2;
        if (!(invZ > 0)) continue;
        const idx = py * W + px;
        if (invZ <= zbuf[idx]) continue;

        const u = (w0 * uz0 + w1 * uz1 + w2 * uz2) / invZ;
        const v = (w0 * vz0 + w1 * vz1 + w2 * vz2) / invZ;
        const sx = u | 0;
        const sy = v | 0;
        if (sx < 0 || sy < 0 || sx >= BASE || sy >= BASE) continue;
        const ti = (sy * BASE + sx) * 4;
        const alpha = tex[ti + 3];
        if (alpha === 0) continue;
        const a255 = alpha / 255;

        const sr = tex[ti] * shade;
        const sg = tex[ti + 1] * shade;
        const sb = tex[ti + 2] * shade;

        zbuf[idx] = invZ;
        const pi = idx * 4;
        if (a255 >= 0.999) {
          pixels[pi] = sr;
          pixels[pi + 1] = sg;
          pixels[pi + 2] = sb;
          pixels[pi + 3] = 255;
        } else {
          const da = pixels[pi + 3] / 255;
          const outA = a255 + da * (1 - a255);
          const k = da * (1 - a255);
          pixels[pi] = (sr * a255 + pixels[pi] * k) / outA;
          pixels[pi + 1] = (sg * a255 + pixels[pi + 1] * k) / outA;
          pixels[pi + 2] = (sb * a255 + pixels[pi + 2] * k) / outA;
          pixels[pi + 3] = outA * 255;
        }
      }
    }
  }

  function outlineCanvas(canvas) {
    // Contorno de 1px na imagem final: skins com partes quase pretas (ex.:
    // pernas) sumiam no fundo escuro. Feito depois do downscale para sair
    // nítido e custar barato.
    const W = canvas.width, H = canvas.height;
    if (!W || !H) return;
    const ctx = canvas.getContext('2d');
    const img = ctx.getImageData(0, 0, W, H);
    const d = img.data;
    const solid = new Uint8Array(W * H);
    for (let i = 0, n = W * H; i < n; i++) solid[i] = d[i * 4 + 3] > 24 ? 1 : 0;
    const R = 160, G = 192, B = 220, A = 170;
    for (let y = 0; y < H; y++) {
      const row = y * W;
      for (let x = 0; x < W; x++) {
        const i = row + x;
        if (solid[i]) continue;
        const edge =
          (x > 0 && solid[i - 1]) ||
          (x < W - 1 && solid[i + 1]) ||
          (y > 0 && solid[i - W]) ||
          (y < H - 1 && solid[i + W]);
        if (!edge) continue;
        const pi = i * 4;
        d[pi] = R;
        d[pi + 1] = G;
        d[pi + 2] = B;
        d[pi + 3] = A;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  /* ---------------- public viewer ---------------- */

  function mount(canvas, options) {
    const opts = Object.assign({ autoRotate: false, rotateSpeed: 0.5, skin: '', zoom: 1 }, options || {});
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    // Valores iniciais: frente levemente de lado. O yaw antigo (-0.55)
    // mostrava as costas da skin e parecia que o modelo estava quebrado.
    const DEFAULT_YAW = Math.PI - 0.26;
    const DEFAULT_PITCH = -0.04;
    const state = {
      yaw: DEFAULT_YAW,
      pitch: DEFAULT_PITCH,
      zoom: opts.zoom,
      auto: !!opts.autoRotate,
      rotateSpeed: opts.rotateSpeed,
      dragging: false,
      lastX: 0,
      lastY: 0,
      model: null,
      skin: null,
      disposed: false,
      visible: true,
      dirty: true,
      raf: null,
      lastTime: 0,
      lastDraw: 0,
      dpr: 0,
      superCanvas: null,
      superFb: null
    };

    function resize() {
      const rect = canvas.getBoundingClientRect();
      const cssW = Math.max(80, Math.floor(rect.width || 160));
      const cssH = Math.max(120, Math.floor(rect.height || 240));
      const lowPerf = document.documentElement.dataset.perf === 'low';
      const dpr = lowPerf ? 1 : Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(80, Math.floor(cssW * dpr));
      const h = Math.max(120, Math.floor(cssH * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        state.dpr = dpr;
        state.fb = null;
        state.superFb = null;
        state.superCanvas = null;
        state.dirty = true;
      }
      return { w, h };
    }

    function draw() {
      if (state.disposed || !state.visible) return;
      resize();

      // Renderiza em 2x e reduz com smooth: as bordas do boneco ficam limpas
      // sem perder o pixel art da textura.
      let target = canvas;
      let targetW = canvas.width;
      let targetH = canvas.height;
      // Durante o giro/arraste a prioridade é fluidez; ao parar, o próximo
      // frame sai em 2x + contorno para ficar bem definido.
      const lowPerf = document.documentElement.dataset.perf === 'low';
      const fast = state.auto || state.dragging;
      const maxSide = Math.max(targetW, targetH);
      const maxSs = lowPerf ? 1.25 : 2;
      const ss = fast ? 1 : (maxSide > 0 ? Math.min(maxSs, 1600 / maxSide) : 1);
      if (ss > 1.05) {
        targetW = Math.max(1, Math.round(canvas.width * ss));
        targetH = Math.max(1, Math.round(canvas.height * ss));
        if (!state.superCanvas) state.superCanvas = makeCanvas(targetW, targetH);
        else if (state.superCanvas.width !== targetW || state.superCanvas.height !== targetH) {
          state.superCanvas.width = targetW;
          state.superCanvas.height = targetH;
          state.superFb = null;
        }
        target = state.superCanvas;
      }

      const view = {
        yaw: state.yaw,
        pitch: state.pitch,
        zoom: state.zoom,
        skin: state.skin,
        fb: target === canvas ? state.fb : state.superFb
      };
      render(target, state.model, view);

      if (target === canvas) {
        state.fb = view.fb;
      } else {
        state.superFb = view.fb;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = lowPerf ? 'low' : 'high';
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(target, 0, 0, targetW, targetH, 0, 0, canvas.width, canvas.height);
      }
      // Durante o movimento o contorno é dispensável; aplicá-lo só quando a
      // pose está parada mantém a animação fluida.
      if (!state.auto && !state.dragging) outlineCanvas(canvas);
      state.dirty = false;
    }

    function startLoop() {
      if (state.disposed || state.raf) return;
      state.lastTime = 0;
      state.raf = requestAnimationFrame(loop);
    }

    function loop(now) {
      if (state.disposed) return;
      // Fora da tela (aba/modal fechado) não há motivo para manter o RAF
      // girando; o IntersectionObserver religa quando voltar a aparecer.
      if (!state.visible) { state.raf = null; return; }
      const dt = state.lastTime ? Math.min(0.05, (now - state.lastTime) / 1000) : 0;
      state.lastTime = now;
      if (state.auto && !state.dragging) {
        state.yaw += state.rotateSpeed * dt;
        state.dirty = true;
      }
      // Em PCs fracos, redesenha no máximo ~30 fps (o giro continua suave).
      const lowPerf = document.documentElement.dataset.perf === 'low';
      if (state.dirty && (!lowPerf || !state.lastDraw || now - state.lastDraw >= 32)) {
        draw();
        state.lastDraw = now;
      }
      state.raf = requestAnimationFrame(loop);
    }

    async function setSkin(src, variant) {
      if (!src) {
        state.model = null;
        state.skin = null;
        state.dirty = true;
        return false;
      }
      try {
        const img = typeof src === 'string' ? await loadImage(src) : src;
        const skin = normalizeSkin(img);
        const slim = variant === 'slim' ? true : variant === 'classic' ? false : skin.slim;
        state.skin = { data: skin.data, slim };
        state.model = buildModel(slim);
        state.dirty = true;
        return true;
      } catch (_) {
        state.model = null;
        state.skin = null;
        state.dirty = true;
        return false;
      }
    }

    function setAutoRotate(v) {
      state.auto = !!v;
      if (!state.auto) state.dirty = true;
    }
    function getAutoRotate() { return state.auto; }
    function setAutoRotateSpeed(v) { state.rotateSpeed = Number(v) || 0.5; }
    function resetView() {
      state.yaw = DEFAULT_YAW;
      state.pitch = DEFAULT_PITCH;
      state.zoom = opts.zoom || 1;
      state.dirty = true;
    }
    function setPose(yaw, pitch, zoom) {
      if (typeof yaw === 'number') state.yaw = yaw;
      if (typeof pitch === 'number') state.pitch = clamp(pitch, -1.2, 1.2);
      if (typeof zoom === 'number') state.zoom = clamp(zoom, 0.6, 1.8);
      state.dirty = true;
    }
    function getSlim() { return !!(state.model && state.model.slim); }

    function onDown(e) {
      if (e.button !== undefined && e.button !== 0) return;
      state.dragging = true;
      state.lastX = e.clientX;
      state.lastY = e.clientY;
      try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
      canvas.classList.add('dragging');
    }
    function onMove(e) {
      if (!state.dragging) return;
      const dx = e.clientX - state.lastX;
      const dy = e.clientY - state.lastY;
      state.lastX = e.clientX;
      state.lastY = e.clientY;
      state.yaw += dx * 0.01;
      state.pitch = clamp(state.pitch + dy * 0.01, -1.2, 1.2);
      state.dirty = true;
    }
    function onUp(e) {
      if (!state.dragging) return;
      state.dragging = false;
      state.dirty = true; // redesenha em alta qualidade ao soltar
      canvas.classList.remove('dragging');
      try { canvas.releasePointerCapture(e.pointerId); } catch (_) {}
    }
    function onWheel(e) {
      e.preventDefault();
      state.zoom = clamp(state.zoom * (e.deltaY > 0 ? 0.92 : 1.08), 0.6, 1.8);
      state.dirty = true;
    }
    function onDblClick() { resetView(); }

    const interactive = opts.interactive !== false;
    if (interactive) {
      canvas.addEventListener('pointerdown', onDown);
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
      canvas.addEventListener('wheel', onWheel, { passive: false });
      canvas.addEventListener('dblclick', onDblClick);
    }

    const ro = (typeof ResizeObserver !== 'undefined') ? new ResizeObserver(() => { state.dirty = true; }) : null;
    if (ro) ro.observe(canvas);

    const io = (typeof IntersectionObserver !== 'undefined') ? new IntersectionObserver((entries) => {
      state.visible = !!(entries[0] && entries[0].isIntersecting);
      if (state.visible) {
        state.dirty = true;
        startLoop();
      }
    }, { root: null, threshold: 0 }) : null;
    if (io) io.observe(canvas);

    if (opts.skin) setSkin(opts.skin);

    startLoop();

    return {
      setSkin,
      setAutoRotate,
      getAutoRotate,
      setAutoRotateSpeed,
      resetView,
      setPose,
      resize: () => { state.dirty = true; resize(); },
      getSlim,
      draw: () => { state.dirty = true; },
      destroy() {
        state.disposed = true;
        if (state.raf) cancelAnimationFrame(state.raf);
        if (ro) ro.disconnect();
        if (io) io.disconnect();
        if (interactive) {
          canvas.removeEventListener('pointerdown', onDown);
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
          canvas.removeEventListener('wheel', onWheel);
          canvas.removeEventListener('dblclick', onDblClick);
        }
      }
    };
  }

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  window.Skin3D = { mount, loadImage, normalizeSkin };
  window.SamuSkin3D = window.Skin3D;
})();
