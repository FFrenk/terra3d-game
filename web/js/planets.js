// ============================================================
//  Terra 3D — облик планет (обновление «Новый космос»)
// ============================================================
// Для каждой планеты и эпохи один раз рисуется карта поверхности (текстура в проекции «долгота × широта»):
// материки, океаны, пустыни, ледяные шапки, полосы Юпитера, кратеры, кварталы карт CS2, блоки Майнкрафта.
// Шар рисует видеокарта (WebGL): свет и тень, ночная сторона с огнями городов, блики на воде,
// облака отдельным слоем (летят быстрее планеты), свечение лавы и атмосферы по краю.
// Без WebGL (очень старые телефоны) игра рисует планеты по-старому — см. drawScene в game.js.
const PlanetGfx = (() => {
  const TW = 1024, TH = 512;   // карта цвета и ночных огней
  const AW = 512, AH = 256;    // служебная карта: R — вода (блик), G — свечение, B — облака
  const PI = Math.PI, TAU = PI * 2;

  // ---------- случайность и шум ----------
  function hash(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function rng(seed) { let s = (seed >>> 0) || 1; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }
  // Шум значений в 3D: берём точку на сфере — без шва по долготе и без «стяжек» у полюсов
  function makeNoise(seed) {
    const r = rng(seed), perm = new Uint16Array(768), val = new Float32Array(256);
    for (let i = 0; i < 256; i++) { perm[i] = i; val[i] = r() * 2 - 1; }
    for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); const t = perm[i]; perm[i] = perm[j]; perm[j] = t; }
    for (let i = 256; i < 768; i++) perm[i] = perm[i - 256];
    return (x, y, z) => {
      const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
      let xf = x - xi, yf = y - yi, zf = z - zi;
      const X = xi & 255, Y = yi & 255, Z = zi & 255;
      const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
      const a = perm[X] + Y, b = perm[X + 1] + Y;
      const aa = perm[a] + Z, ab = perm[a + 1] + Z, ba = perm[b] + Z, bb = perm[b + 1] + Z;
      const x1 = val[perm[aa]] + (val[perm[ba]] - val[perm[aa]]) * u;
      const x2 = val[perm[ab]] + (val[perm[bb]] - val[perm[ab]]) * u;
      const x3 = val[perm[aa + 1]] + (val[perm[ba + 1]] - val[perm[aa + 1]]) * u;
      const x4 = val[perm[ab + 1]] + (val[perm[bb + 1]] - val[perm[ab + 1]]) * u;
      const y1 = x1 + (x2 - x1) * v, y2 = x3 + (x4 - x3) * v;
      return y1 + (y2 - y1) * w;
    };
  }
  // точки сферы для каждого пикселя служебной карты (считаются один раз)
  const SX = new Float32Array(AW * AH), SY = new Float32Array(AW * AH), SZ = new Float32Array(AW * AH), SLAT = new Float32Array(AW * AH);
  for (let j = 0; j < AH; j++) {
    const lat = ((j + 0.5) / AH - 0.5) * PI, cl = Math.cos(lat), sl = Math.sin(lat);
    for (let i = 0; i < AW; i++) {
      const lon = (i + 0.5) / AW * TAU, k = j * AW + i;
      SX[k] = cl * Math.sin(lon); SY[k] = sl; SZ[k] = cl * Math.cos(lon); SLAT[k] = lat;
    }
  }
  // фрактальный шум по всей карте; sx/sy/sz — растяжение (полосы облаков и Юпитера)
  function field(seed, freq, oct, sx = 1, sy = 1, sz = 1) {
    const n = makeNoise(seed), out = new Float32Array(AW * AH);
    for (let k = 0; k < out.length; k++) {
      let x = SX[k] * freq * sx + 11.3, y = SY[k] * freq * sy + 7.1, z = SZ[k] * freq * sz + 3.7, a = 1, s = 0, norm = 0;
      for (let o = 0; o < oct; o++) { s += n(x, y, z) * a; norm += a; a *= 0.5; x *= 2.03; y *= 2.03; z *= 2.03; }
      out[k] = s / norm;
    }
    return out;
  }
  // уровень, ниже которого лежит доля p карты (уровень моря по нужной площади суши)
  function quantiles(f) {
    const s = new Float32Array(Math.ceil(f.length / 7));
    for (let i = 0, k = 0; i < f.length; i += 7) s[k++] = f[i];
    s.sort();
    return (p) => s[Math.max(0, Math.min(s.length - 1, Math.floor(p * (s.length - 1))))];
  }
  const fields = new Map();
  function terrain(pid) {
    let t = fields.get(pid);
    if (!t) {
      const seed = hash(pid);
      const h = field(seed, 1.7, 6), m = field(seed ^ 0x9e3779b9, 2.2, 3);
      t = { h, m, q: quantiles(h), seed };
      fields.set(pid, t);
      while (fields.size > 12) fields.delete(fields.keys().next().value);   // не держим в памяти карты всех 15 планет
    }
    return t;
  }
  function extra(key, make) { let f = fields.get(key); if (!f) { f = make(); fields.set(key, f); } return f; }
  const cloudFields = new Map();
  function clouds(style) {
    let c = cloudFields.get(style);
    if (c) return c;
    const out = new Uint8Array(AW * AH);
    if (style === 'venus') {
      const f = field(777, 1.6, 5, 1, 4.5, 1), g = field(778, 3.0, 3);
      for (let k = 0; k < out.length; k++) out[k] = Math.max(0, Math.min(255, 222 + f[k] * 150 + g[k] * 50));
    } else {
      const f = field(4242, 2.4, 6, 1, 1.6, 1);
      for (let k = 0; k < out.length; k++) {
        const band = 0.12 * Math.cos(SLAT[k] * 6);   // облачные пояса средних широт
        const v = (f[k] + band - 0.1) * 6.5;
        out[k] = Math.max(0, Math.min(255, v * 255));
      }
      if (style === 'blocky') {   // квадратные облака Майнкрафта
        const B = 8;
        for (let j = 0; j < AH; j += B) for (let i = 0; i < AW; i += B) {
          const v = out[(j + B / 2) * AW + i + B / 2] > 150 ? 230 : 0;
          for (let y = j; y < j + B; y++) out.fill(v, y * AW + i, y * AW + i + B);
        }
      }
    }
    cloudFields.set(style, out);
    return out;
  }

  // ---------- цвета ----------
  const rgb = (hex) => { const v = parseInt(hex.slice(1), 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; };
  const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const sstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const css = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;

  // ---------- рисование на карте ----------
  const X = (lon) => ((((lon / TAU) % 1) + 1) % 1) * TW;
  const Y = (lat) => (lat / PI + 0.5) * TH;
  const PX = TH / PI;   // пикселей карты в одном радиане
  function wrap(x, w, fn) { fn(x); if (x - w < 0) fn(x + TW); if (x + w > TW) fn(x - TW); }
  // круг на сфере: на карте он шире у полюсов
  function blob(g, lon, lat, r, fill) {
    const x = X(lon), y = Y(lat), ry = r * PX, rx = Math.min(TW / 2, ry / Math.max(0.2, Math.cos(lat)));
    g.fillStyle = fill;
    wrap(x, rx, (xx) => { g.beginPath(); g.ellipse(xx, y, rx, ry, 0, 0, TAU); g.fill(); });
  }
  function canvas(w, h, fill) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d');
    if (fill) { g.fillStyle = fill; g.fillRect(0, 0, w, h); }
    return { c, g };
  }
  // огни городов на ночной стороне: точки с ореолом, гуще там, где accept() даёт больше
  function cityLights(g, n, rand, accept, color, big = 1) {
    const col = rgb(color);
    let placed = 0;
    for (let k = 0; k < n * 6 && placed < n; k++) {
      const u = rand(), v = 0.5 + (rand() - 0.5) * 0.86;
      const i = Math.min(AW - 1, (u * AW) | 0), j = Math.min(AH - 1, (v * AH) | 0);
      const p = accept(j * AW + i);
      if (p <= 0 || rand() > p) continue;
      placed++;
      const x = u * TW, y = v * TH, s = (0.7 + rand() * 0.9) * big;
      g.fillStyle = css(col, 0.13); g.beginPath(); g.arc(x, y, s * 3.2, 0, TAU); g.fill();
      g.fillStyle = css(mixc(col, [255, 255, 255], 0.35), 0.95); g.fillRect(x - s * 0.6, y - s * 0.6, s * 1.2, s * 1.2);
    }
  }
  // линия по поверхности между точками {lon, lat} (по короткой дуге, со швом)
  function surfLine(g, pts, scale = 1) {
    g.beginPath();
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      let dl = b.lon - a.lon; if (dl > PI) dl -= TAU; else if (dl < -PI) dl += TAU;
      const steps = 24;
      let prevX = null;
      for (let s = 0; s <= steps; s++) {
        const t = s / steps, lon = a.lon + dl * t, lat = a.lat + (b.lat - a.lat) * t;
        const x = X(lon) * scale, y = Y(lat) * scale;
        if (prevX === null || Math.abs(x - prevX) > TW * scale / 2) g.moveTo(x, y); else g.lineTo(x, y);
        prevX = x;
      }
    }
    g.stroke();
  }

  // Готовая текстура: day — цвет, night — огни, aux — вода/свечение/облака + параметры шейдера
  function makeTex(pid, era, look) {
    const P = PLANETS[pid], E = P.eras[era], kind = look ? look.kind : pid;
    const day = canvas(TW, TH), night = canvas(TW, TH, '#000');
    const base = new ImageData(AW, AH), aux = new ImageData(AW, AH), relief = new ImageData(AW, AH);
    const D = base.data, A = aux.data, B = relief.data;
    const t = terrain(pid), H = t.h, M = t.m, q = t.q, rand = rng(t.seed + era * 101);
    const grain = extra(pid + ':grain', () => field(t.seed ^ 0x4da6b3, 14, 4));
    const opt = { cloudA: 0, cloudC: [255, 255, 255], nightA: 1, spec: 0.9, emis: 0, glow: 0, glowC: [0, 0, 0], amb: 0.13, atm: rgb(E.halo || '#60a5fa'), atmK: 0.8, over: 0, pulse: 0, nearest: false, rot: 1, cloud: 'earth' };
    const put = (k, c) => { const o = k * 4; D[o] = c[0]; D[o + 1] = c[1]; D[o + 2] = c[2]; D[o + 3] = 255; };
    const spec = new Uint8Array(AW * AH), emis = new Uint8Array(AW * AH);
    let paintFeatures = null;   // чёткие детали поверх цвета (рисуются в полном разрешении)

    if (kind === 'earth') {
      const lavaWorld = era === 0;
      const landFrac = [0, 0.12, 0.22, 0.3, 0.35][Math.min(4, era)];
      const sea = q(1 - landFrac);
      const oceanSets = [['#fb923c', '#c2410c', '#1c0702'], ['#38bdf8', '#0369a1', '#082f49'], ['#38bdf8', '#0369a1', '#082f49'], ['#2dd4bf', '#0e7490', '#083344']];
      const oc = (oceanSets[era] || (era >= 13 ? ['#5eead4', '#0f766e', '#042f2e'] : era === 5 || era >= 11 ? ['#22d3ee', '#0e7490', '#082f49'] : ['#38bdf8', '#0369a1', '#082f49'])).map(rgb);
      const shallow = mixc(oc[0], oc[1], 0.55), deep = mixc(oc[2], oc[1], 0.25);
      const rock = rgb(era <= 1 ? '#4b4540' : '#6e655c'), rock2 = rgb(era <= 1 ? '#5d554e' : '#82776c');
      const grass = rgb(era === 3 ? '#5b7a2a' : era === 5 ? '#1f7a33' : '#3f8a34'), forest = rgb(era === 5 ? '#145a26' : '#2a6b2c');
      const desert = rgb('#cfa862'), mount = rgb('#7a6650'), snow = rgb('#f2f6fb'), sand = rgb('#d9c48d');
      const fieldA = rgb('#c9b04a'), fieldB = rgb('#9fbf45'), city = rgb('#8d8f93');
      const crust = rgb('#151a20'), crust2 = rgb('#525052'), lava = rgb('#ffd078'), lava2 = rgb('#e83e16');
      const pop = M;
      for (let k = 0; k < H.length; k++) {
        const h = H[k], lat = Math.abs(SLAT[k]), m = M[k];
        let c;
        if (lavaWorld) {
          const fissure = Math.abs(m + 0.15 * grain[k]);
          const vein = (1 - sstep(0.006, 0.037, fissure)) * sstep(-0.18, -0.02, h);
          const basin = 1 - sstep(q(0.02), q(0.12), h + 0.18 * grain[k]);
          const heat = Math.max(vein, basin);
          const stone = mixc(crust, crust2, sstep(-0.24, 0.46, h + grain[k] * 0.55));
          c = mixc(stone, mixc(lava2, lava, heat * heat), heat);
          emis[k] = 255 * heat;
        } else if (h < sea) {
          const d = (sea - h) / (sea - q(0) + 1e-6);
          c = mixc(shallow, deep, sstep(0, 0.45, d)); spec[k] = 255;
          if (era >= 4 && lat > 1.28 + (h - sea) * 0.3) { c = snow; spec[k] = 40; }   // морской лёд
        } else {
          const e = (h - sea) / (q(1) - sea + 1e-6);
          if (era <= 2) c = mixc(rock, rock2, sstep(0, 0.6, e));
          else if (e < 0.03) c = sand;
          else if (era >= 4 && m < -0.12 && lat < 0.62) c = mixc(desert, grass, sstep(-0.12, 0.05, m) * 0.6);
          else c = mixc(grass, forest, sstep(-0.1, 0.35, m));
          if (era >= 6 && e > 0.04 && e < 0.4 && m > -0.08 && m < 0.22 && lat < 0.95) {   // поля: лоскуты на равнинах
            const sx = ((k % AW) / 3) | 0, sy = ((k / AW) / 3) | 0;
            const cell = Math.imul(sx, 73856093) ^ Math.imul(sy, 19349663);
            if ((cell & 7) < 3) c = mixc(c, (cell & 8) ? fieldA : fieldB, 0.38);
          }
          if (era >= 8 && pop[k] > 0.18 && e < 0.5) c = mixc(c, city, sstep(0.18, 0.4, pop[k]) * 0.7);   // города днём — серые пятна
          if (e > 0.5) c = mixc(c, mount, sstep(0.5, 0.7, e));
          if (era >= 2 && e > 0.78) c = mixc(c, snow, sstep(0.78, 0.92, e));
          if (era >= 3 && lat > 1.2 + m * 0.15) c = snow;
        }
        if (era === 7) c = mixc(c, [138, 129, 112], 0.12);   // смог индустриальной эпохи
        put(k, c);
      }
      opt.cloudA = [0.45, 0.5, 0.78, 0.85, 0.85, 0.9, 0.85, 0.8, 0.8, 0.75, 0.7, 0.68, 0.65, 0.62, 0.6][era];
      if (era === 0) { opt.cloudA = 0.30; opt.cloudC = [91, 86, 88]; opt.emis = 1.1; opt.pulse = 1; opt.atm = rgb('#6fbbb5'); opt.atmK = 0.55; }
      if (era === 1) opt.cloudC = [205, 205, 210];
      const lightsN = era >= 10 ? 5200 : [0, 0, 0, 0, 0, 0, 900, 1800, 3000, 4400][era] || 0;
      paintFeatures = () => {
        if (era === 1) for (let i = 0; i < 18; i++) blob(day.g, rand() * TAU, (rand() - 0.5) * 2.2, 0.012 + rand() * 0.012, '#ff7a2a');   // последние вулканы
        if (lightsN) {
          cityLights(night.g, lightsN, rand, (k) => H[k] > sea ? sstep(-0.25, 0.35, pop[k]) : 0, era >= 9 ? '#ffd98a' : '#ffc96b');
          if (era >= 9) cityLights(night.g, 900, rand, (k) => H[k] > sea ? 0.6 : 0.02, '#bfe9ff', 0.8);   // орбитальные огни и морские станции
        }
        if (era >= 11) {   // планетарный разум: светящаяся сеть
          const g = night.g; g.strokeStyle = 'rgba(103,232,249,0.55)'; g.lineWidth = 1.3;
          for (let i = 1; i < 6; i++) { const y = Y((i / 6 - 0.5) * PI); g.beginPath(); g.moveTo(0, y); g.lineTo(TW, y); g.stroke(); }
          for (let i = 0; i < 16; i++) { const x = i * TW / 16; g.beginPath(); g.moveTo(x, Y(-1.3)); g.lineTo(x, Y(1.3)); g.stroke(); }
        }
      };
    } else if (kind === 'mars') {
      const low = rgb('#5e2614'), mid = rgb('#b04a24'), high = rgb('#d6804c'), darkAlb = rgb('#5f2716');
      const seaLvl = era >= 4 ? q(Math.min(0.34, 0.1 + 0.045 * (era - 4))) : -9;
      const iceLvl = era >= 2 && era < 4 ? q(era === 2 ? 0.05 : 0.09) : -9;
      const water = rgb('#0e7490'), water2 = rgb('#1aa0bf'), ice = rgb('#cfeefa'), green = rgb('#2f7a35'), green2 = rgb('#4f9a3a'), snow = rgb('#f8fbff');
      const capLat = 1.32 - era * 0.035;
      for (let k = 0; k < H.length; k++) {
        const h = H[k], m = M[k], lat = SLAT[k];
        let c = h < q(0.5) ? mixc(low, mid, sstep(q(0.02), q(0.5), h)) : mixc(mid, high, sstep(q(0.5), q(0.98), h));
        c = mixc(c, darkAlb, sstep(0.05, 0.4, m) * 0.55);   // тёмные равнины
        if (h < iceLvl) { c = ice; spec[k] = 170; }
        if (h < seaLvl) { c = mixc(water2, water, sstep(0, 0.4, (seaLvl - h) * 3)); spec[k] = 255; }
        else if (era >= 5) {
          const g = sstep(0.02, 0.22, seaLvl + 0.22 - h) * sstep(-0.3, 0.1, m) * Math.min(0.9, (era - 4) * 0.2);
          if (g > 0) c = mixc(c, (k & 1) ? green : green2, g);
        }
        if (Math.abs(lat) > capLat + m * 0.12 - (lat > 0 ? -0.04 : 0)) c = snow;
        put(k, c);
      }
      opt.cloudA = era < 4 ? 0.3 + era * 0.06 : era >= 9 ? 0.8 : 0.65;
      if (era < 4) opt.cloudC = [231, 160, 122];
      opt.atmK = era >= 4 ? 0.75 : 0.5;
      paintFeatures = () => {
        const g = day.g;
        // Олимп и вулканы Фарсиды
        const om = (lon, lat, r) => {
          const x = X(lon), y = Y(lat), ry = r * PX, rx = ry / Math.cos(lat);
          const gr = g.createRadialGradient(x - rx * 0.25, y - ry * 0.25, 0, x, y, rx);
          gr.addColorStop(0, '#e8a274'); gr.addColorStop(0.7, '#b65a33'); gr.addColorStop(1, 'rgba(150,60,30,0)');
          g.fillStyle = gr; g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, TAU); g.fill();
          g.fillStyle = '#5a1e0e'; g.beginPath(); g.ellipse(x, y, rx * 0.22, ry * 0.22, 0, 0, TAU); g.fill();
        };
        om(0.9, -0.42, 0.14); om(1.32, -0.18, 0.05); om(1.4, -0.02, 0.055); om(1.48, 0.14, 0.05);
        // Долины Маринер: каньон (с 4-го этапа — залив)
        g.lineCap = 'round';
        const vm = [{ lon: 1.75, lat: 0.06 }, { lon: 2.05, lat: 0.1 }, { lon: 2.35, lat: 0.04 }, { lon: 2.7, lat: 0.09 }, { lon: 2.95, lat: 0.02 }];
        g.strokeStyle = era >= 4 ? '#0e7490' : '#42140a'; g.lineWidth = 9; surfLine(g, vm);
        g.strokeStyle = era >= 4 ? '#1aa0bf' : '#7a2c14'; g.lineWidth = 3; surfLine(g, vm);
        // кратеры: тень слева сверху, светлый край справа снизу (свет падает слева сверху)
        for (let i = 0; i < 70; i++) crater(g, rand() * TAU, (rand() - 0.5) * 2.4, 0.01 + rand() * rand() * 0.06, '#7a3218', 0.55);
        if (era >= 3) for (let i = 0; i < 4 + era * 2; i++) {   // купола городов
          const lon = rand() * TAU, lat = (rand() - 0.5) * 1.6;
          blob(g, lon, lat, 0.03, 'rgba(224,242,254,0.9)'); blob(g, lon, lat, 0.018, 'rgba(147,197,253,0.95)');
          blob(night.g, lon, lat, 0.05, 'rgba(254,215,170,0.35)'); blob(night.g, lon, lat, 0.02, 'rgba(255,240,200,0.95)');
          spot(spec, lon, lat, 0.03, 200);
        }
        if (era >= 1) cityLights(night.g, era * 380, rand, (k) => H[k] < seaLvl ? 0.04 : sstep(-0.4, 0.3, -M[k] + 0.1), '#fed7aa');
      };
    } else if (kind === 'jupiter') {
      const bands = ['#fef3c7', '#d97706', '#fde68a', '#b45309', '#fef3c7', '#c2410c', '#fcd34d', '#92400e', '#fde68a', '#b45309', '#fef3c7'].map(rgb);
      const warp = extra(pid + ':warp', () => field(t.seed ^ 0x55, 2.0, 4)), streak = extra(pid + ':streak', () => field(t.seed ^ 0x77, 2.2, 4, 1, 9, 1));
      for (let k = 0; k < H.length; k++) {
        const lat = SLAT[k] + warp[k] * 0.085 + streak[k] * 0.03;
        const bp = Math.max(0, Math.min(bands.length - 1.001, (lat / PI + 0.5) * bands.length - 0.5));
        const i = Math.floor(bp), f = sstep(0.25, 0.75, bp - i);
        let c = mixc(bands[i], bands[Math.min(bands.length - 1, i + 1)], f);
        c = mixc(c, [255, 250, 240], Math.max(0, streak[k]) * 0.22);
        c = mixc(c, [90, 40, 10], Math.max(0, -streak[k]) * 0.18);
        put(k, c);
      }
      opt.spec = 0; opt.rot = 1.6; opt.atmK = 0.55; opt.amb = 0.12;
      if (era >= 8) { opt.emis = era >= 9 ? 1 : 0.45; opt.pulse = 1; opt.glow = era >= 9 ? 0.32 : 0.12; opt.glowC = [255, 150, 40]; emis.fill(era >= 9 ? 255 : 150); opt.amb = era >= 9 ? 0.55 : 0.25; }
      paintFeatures = () => {
        const g = day.g;
        // Большое красное пятно
        const x = X(1.2), y = Y(0.32), ry = 0.11 * PX, rx = 0.24 * PX / Math.cos(0.32);
        wrap(x, rx, (xx) => {
          const gr = g.createRadialGradient(xx, y, 0, xx, y, rx);
          gr.addColorStop(0, '#d9502a'); gr.addColorStop(0.55, '#b4321a'); gr.addColorStop(0.85, '#e8956a'); gr.addColorStop(1, 'rgba(240,180,130,0)');
          g.fillStyle = gr; g.beginPath(); g.ellipse(xx, y, rx, ry, 0, 0, TAU); g.fill();
          g.strokeStyle = 'rgba(255,225,190,0.55)'; g.lineWidth = 2;
          for (let s = 0.35; s < 0.9; s += 0.22) { g.beginPath(); g.ellipse(xx, y, rx * s, ry * s, 0.08, 0.3, TAU - 0.6); g.stroke(); }
        });
        // белые овалы бурь
        [[0.6, -0.42, 0.07], [1.8, 0.12, 0.06], [2.9, -0.18, 0.08], [4.0, 0.5, 0.06], [5.2, -0.55, 0.05], [3.6, 0.3, 0.05], [4.7, 0.62, 0.045], [0.2, 0.58, 0.05]].forEach(([lon, lat, r]) => {
          const xx = X(lon), yy = Y(lat), rry = r * PX * 0.7, rrx = r * PX * 1.7 / Math.cos(lat);
          wrap(xx, rrx, (x2) => { g.fillStyle = 'rgba(255,248,232,0.85)'; g.beginPath(); g.ellipse(x2, yy, rrx, rry, 0, 0, TAU); g.fill();
            g.strokeStyle = 'rgba(146,64,14,0.45)'; g.lineWidth = 1.5; g.stroke(); });
        });
        if (era >= 1) cityLights(night.g, 160 * Math.min(era, 5), rand, () => 1, '#7dd3fc', 1.1);   // парящие станции
        if (era >= 6) cityLights(night.g, 1600, rand, () => 1, '#fde047', 0.9);   // облачные города
      };
    } else if (kind === 'venus') {
      const lowC = rgb('#5a2410'), midC = rgb('#9a3c15'), highC = rgb('#c2551e');
      const seaLvl = era >= 7 ? q(0.36) : -9;
      const water = rgb('#0e6f8a'), water2 = rgb('#1593b0'), soil = rgb('#8a5a18'), soil2 = rgb('#a16207'), green = rgb('#2f8a3a');
      for (let k = 0; k < H.length; k++) {
        const h = H[k], m = M[k];
        let c = era >= 7 ? mixc(soil, soil2, sstep(q(0.4), q(0.95), h)) : h < q(0.5) ? mixc(lowC, midC, sstep(q(0.05), q(0.5), h)) : mixc(midC, highC, sstep(q(0.5), q(0.98), h));
        if (h < seaLvl) { c = mixc(water2, water, sstep(0, 0.4, (seaLvl - h) * 3)); spec[k] = 255; }
        else if (era >= 8 && m > -0.05) c = mixc(c, green, sstep(-0.05, 0.25, m) * 0.85);
        if (era < 7 && (1 - Math.abs(m * 3)) > 0.9 && h < q(0.4)) { c = mixc(c, [255, 140, 40], 0.85); emis[k] = 200; }   // лавовые реки
        put(k, c);
      }
      opt.cloud = 'venus';
      opt.cloudA = [0.96, 0.95, 0.93, 0.9, 0.86, 0.8, 0.66, 0.46, 0.34, 0.26][era];
      opt.cloudC = era >= 3 && era < 6 ? [236, 245, 178] : era >= 7 ? [255, 248, 220] : [248, 226, 160];
      opt.over = 1; opt.emis = era < 7 ? 1 : 0; opt.pulse = 1; opt.atmK = 0.95;
      paintFeatures = () => {
        if (era >= 8) for (let i = 0; i < 140; i++) blob(day.g, rand() * TAU, (rand() - 0.5) * 2, 0.006, 'rgba(244,114,182,0.9)');   // сады
        if (era >= 5 && era < 7) for (let i = 0; i < 16; i++) blob(day.g, rand() * TAU, (rand() - 0.5) * 1.8, 0.04, 'rgba(41,37,36,0.55)');   // углеродные шахты
        if (era >= 2) cityLights(night.g, 260 * (era - 1), rand, () => 1, '#fef08a', 1.1);   // парящие города над облаками
      };
    } else if (kind === 'mercury') {
      const lowC = rgb('#55504b'), highC = rgb('#bdb7b1');
      for (let k = 0; k < H.length; k++) {
        const c = mixc(lowC, highC, sstep(q(0.02), q(0.99), H[k] * 0.8 + M[k] * 0.35));
        put(k, c);
      }
      opt.spec = 0.6; opt.atmK = 0.18; opt.amb = 0.11;
      if (era >= 8) { opt.emis = 1; opt.pulse = 1; }
      paintFeatures = () => {
        const g = day.g;
        for (let i = 0; i < 120; i++) crater(g, rand() * TAU, (rand() - 0.5) * 2.6, 0.008 + rand() * rand() * 0.07, '#4a4541', 0.7);
        [[0.2, -0.3, 0.16], [1.5, -0.05, 0.22], [3.3, 0.1, 0.26], [4.6, 0.35, 0.17], [5.8, 0.2, 0.2]].forEach(([lon, lat, r], i) => {
          crater(g, lon, lat, r * 0.6, '#47423e', 0.8);
          if (i % 2 === 0) {   // светлые лучи выбросов
            g.strokeStyle = 'rgba(235,232,228,0.28)'; g.lineWidth = 2;
            for (let a = 0; a < 12; a++) { const ang = a / 12 * TAU + i, len = r * (1.2 + (a % 3) * 0.5); surfLine(g, [{ lon, lat }, { lon: lon + Math.cos(ang) * len / Math.cos(lat), lat: lat + Math.sin(ang) * len }]); }
          }
        });
        if (era >= 1) { blob(g, 0, -PI / 2, 0.22, 'rgba(224,242,254,0.9)'); blob(g, 0, PI / 2, 0.18, 'rgba(224,242,254,0.9)'); g.fillStyle = 'rgba(224,242,254,0.85)'; g.fillRect(0, 0, TW, 10); g.fillRect(0, TH - 9, TW, 9); }
        if (era >= 2) {   // рельсы по экватору
          const y = Y(0.05);
          g.fillStyle = 'rgba(70,75,85,0.9)'; g.fillRect(0, y - 3, TW, 6);
          g.fillStyle = 'rgba(203,213,225,0.95)'; g.fillRect(0, y - 2, TW, 1.2); g.fillRect(0, y + 1, TW, 1.2);
          night.g.fillStyle = 'rgba(147,197,253,0.4)'; night.g.fillRect(0, y - 1, TW, 2);
        }
        if (era >= 3) for (let i = 0; i < 6 + era * 2; i++) {   // солнечные фермы
          const lon = rand() * TAU, lat = (rand() - 0.5) * 1.5, w = (14 + rand() * 18) / Math.cos(lat), h = 10 + rand() * 10, x = X(lon), y = Y(lat);
          wrap(x, w, (xx) => {
            g.fillStyle = '#1e3a8a'; g.fillRect(xx - w / 2, y - h / 2, w, h);
            g.strokeStyle = 'rgba(147,197,253,0.75)'; g.lineWidth = 0.8;
            for (let s = 1; s < 5; s++) { g.beginPath(); g.moveTo(xx - w / 2 + w * s / 5, y - h / 2); g.lineTo(xx - w / 2 + w * s / 5, y + h / 2); g.stroke(); }
            g.beginPath(); g.moveTo(xx - w / 2, y); g.lineTo(xx + w / 2, y); g.stroke();
          });
          spot(spec, lon, lat, 0.06, 255);
        }
        if (era >= 5) cityLights(night.g, 420 * (era - 4), rand, () => 1, '#5eead4');
        if (era >= 8) {   // кузницы: раскалённые трещины
          const e = canvas(AW, AH, '#000');
          e.g.strokeStyle = '#fff'; e.g.lineWidth = 2;
          g.strokeStyle = '#fb923c'; g.lineWidth = 3;
          for (let i = 0; i < 14; i++) {
            const lon = rand() * TAU, lat = (rand() - 0.5) * 1.6, pts = [{ lon, lat }];
            for (let s = 0; s < 4; s++) pts.push({ lon: pts[s].lon + (rand() - 0.3) * 0.12, lat: pts[s].lat + (rand() - 0.5) * 0.1 });
            surfLine(g, pts); surfLine(e.g, pts, AW / TW);
          }
          const ed = e.g.getImageData(0, 0, AW, AH).data;
          for (let k = 0; k < emis.length; k++) if (ed[k * 4] > 40) emis[k] = 255;
        }
      };
    } else if (kind === 'map') {   // измерение CS2: планеты-карты
      const b0 = rgb(look.base[0]), b1 = rgb(look.base[1]), b2 = rgb(look.base[2]);
      const streak = extra(pid + ':dunes', () => field(t.seed ^ 0x33, 2.5, 3, 1, 7, 1));
      for (let k = 0; k < H.length; k++) {
        let c = mixc(b1, b0, sstep(-0.35, 0.45, H[k]));
        c = mixc(c, b2, sstep(-0.3, -0.7, H[k]) * 0.35);
        c = mixc(c, [255, 255, 255], Math.max(0, streak[k]) * 0.12);
        put(k, c);
      }
      opt.spec = 0.8; opt.atmK = 0.35;
      if (look.feat === 'crate' || era < 2) { opt.cloudA = era < 2 ? 0.45 : 0.3; opt.cloudC = [243, 220, 160]; }
      paintFeatures = () => mapFeatures(day.g, night.g, spec, look, era, rand);
    } else if (kind === 'voxel') {   // вселенная Майнкрафт: планеты из блоков
      opt.nearest = true; opt.spec = 0.7; opt.atmK = 0.35; opt.cloud = 'blocky';
      if (!look.glow && !look.snow && era >= 1) opt.cloudA = 0.6;
      if (look.glow) { opt.emis = 1; opt.pulse = 1; }
      paintFeatures = () => voxelFeatures(day.g, night.g, spec, emis, look, era, rand, t, pid);
    }

    // цвет: служебная карта → в полный размер (сглаженно), потом чёткие детали
    if (kind !== 'voxel') {
      const small = canvas(AW, AH);
      small.g.putImageData(base, 0, 0);
      day.g.imageSmoothingEnabled = true; day.g.imageSmoothingQuality = 'high';
      day.g.drawImage(small.c, 0, 0, TW, TH);
    }
    if (paintFeatures) paintFeatures();
    // служебная карта: вода, свечение, облака
    const cl = opt.cloudA > 0 ? clouds(opt.cloud) : null;
    for (let k = 0, o = 0; k < AW * AH; k++, o += 4) {
      A[o] = spec[k]; A[o + 1] = emis[k]; A[o + 2] = cl ? cl[k] : 0; A[o + 3] = 255;
      B[o] = 127 + (H[k] * 0.68 + grain[k] * 0.32) * 120;
      B[o + 1] = 128 + grain[k] * 120;
      B[o + 3] = 255;
    }
    const auxC = canvas(AW, AH); auxC.g.putImageData(aux, 0, 0);
    const reliefC = canvas(AW, AH); reliefC.g.putImageData(relief, 0, 0);
    opt.relief = opt.nearest ? 0 : kind === 'jupiter' || kind === 'venus' ? 0.28 : 1;
    return { day: day.c, night: night.c, aux: auxC.c, relief: reliefC.c, opt };
  }
  // кратер: дно, тень у верхнего левого края, светлый вал справа снизу
  function crater(g, lon, lat, r, dark, a) {
    const x = X(lon), y = Y(lat), ry = r * PX, rx = ry / Math.max(0.25, Math.cos(lat));
    wrap(x, rx, (xx) => {
      const gr = g.createLinearGradient(xx - rx, y - ry, xx + rx, y + ry);
      gr.addColorStop(0, css(rgb(dark), a)); gr.addColorStop(0.6, css(rgb(dark), a * 0.35)); gr.addColorStop(1, `rgba(255,255,255,${a * 0.18})`);
      g.fillStyle = gr; g.beginPath(); g.ellipse(xx, y, rx, ry, 0, 0, TAU); g.fill();
      const rim = g.createLinearGradient(xx - rx, y - ry, xx + rx, y + ry);
      rim.addColorStop(0, `rgba(255,240,225,${a * 0.5})`); rim.addColorStop(1, `rgba(0,0,0,${a * 0.35})`);
      g.strokeStyle = rim; g.lineWidth = Math.max(1, ry * 0.18); g.beginPath(); g.ellipse(xx, y, rx * 1.02, ry * 1.02, 0, 0, TAU); g.stroke();
    });
  }
  // пятно на служебной карте (например, блестящие панели)
  function spot(arr, lon, lat, r, v) {
    const ci = X(lon) / TW * AW, cj = Y(lat) / TH * AH, ry = r * AH / PI, rx = ry / Math.max(0.25, Math.cos(lat));
    for (let j = Math.max(0, Math.floor(cj - ry)); j <= Math.min(AH - 1, Math.ceil(cj + ry)); j++)
      for (let i = Math.floor(ci - rx); i <= Math.ceil(ci + rx); i++) {
        const dx = (i - ci) / rx, dy = (j - cj) / ry;
        if (dx * dx + dy * dy <= 1) arr[j * AW + ((i % AW) + AW) % AW] = v;
      }
  }

  // ---------- карты CS2: кварталы, коридоры, крыши, каналы, пальмы ----------
  const MAP_BLOBS = [
    { lon: 0.2, lat: -0.25, r: 0.34 }, { lon: 1.1, lat: 0.3, r: 0.3 }, { lon: 2.0, lat: -0.05, r: 0.38 }, { lon: 2.9, lat: 0.4, r: 0.26 },
    { lon: 3.7, lat: -0.35, r: 0.32 }, { lon: 4.6, lat: 0.15, r: 0.36 }, { lon: 5.5, lat: -0.15, r: 0.3 }
  ];
  const MAP_LANES = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 0], [1, 4], [2, 5], [0, 3], [3, 6], [1, 5], [2, 6]];
  function mapFeatures(g, ng, spec, L, era, rand) {
    const b2 = L.base[2];
    // радарная сетка, как на мини-карте
    g.strokeStyle = 'rgba(0,0,0,0.08)'; g.lineWidth = 1.5;
    for (let k = 0; k < 12; k++) { const x = k * TW / 12; g.beginPath(); g.moveTo(x, Y(-1.4)); g.lineTo(x, Y(1.4)); g.stroke(); }
    for (const lat of [-0.75, -0.25, 0.25, 0.75]) { g.beginPath(); g.moveTo(0, Y(lat)); g.lineTo(TW, Y(lat)); g.stroke(); }
    // каналы Анубиса
    if (L.feat === 'water' && era >= 2) for (const base of [-0.18, 0.32]) {
      const pts = []; for (let a = 0; a <= 64; a++) { const lon = a / 64 * TAU; pts.push({ lon, lat: base + Math.sin(lon * 3) * 0.08 }); }
      g.lineCap = 'round'; g.strokeStyle = '#0f766e'; g.lineWidth = 11; surfLine(g, pts);
      g.strokeStyle = '#14b8a6'; g.lineWidth = 6; surfLine(g, pts);
      pts.forEach(p => spot(spec, p.lon, p.lat, 0.03, 255));
    }
    // коридоры
    const lanes = MAP_LANES.slice(0, Math.min(MAP_LANES.length, 4 + era));
    g.lineCap = 'round';
    g.strokeStyle = b2 + '66'; g.lineWidth = 12; lanes.forEach(([a, b]) => surfLine(g, [MAP_BLOBS[a], MAP_BLOBS[b]]));
    g.strokeStyle = 'rgba(255,255,255,0.2)'; g.lineWidth = 2.5; lanes.forEach(([a, b]) => surfLine(g, [MAP_BLOBS[a], MAP_BLOBS[b]]));
    // кварталы
    const houses = Math.min(16, 4 + Math.round(era * 1.3));
    MAP_BLOBS.forEach((B, bi) => {
      const x = X(B.lon), y = Y(B.lat), ry = B.r * PX * 0.75, rx = B.r * PX / Math.cos(B.lat);
      wrap(x, rx, (xx) => {
        g.fillStyle = L.blob; g.globalAlpha = 0.6; g.beginPath(); g.ellipse(xx, y, rx, ry, 0.2, 0, TAU); g.fill(); g.globalAlpha = 1;
        g.strokeStyle = b2 + '66'; g.lineWidth = 3; g.stroke();
      });
      if (L.feat === 'jungle') for (let k = 0; k < 6; k++) blob(g, B.lon + (rand() - 0.5) * B.r * 2.4, B.lat + (rand() - 0.5) * B.r * 1.6, 0.04 + rand() * 0.05, k % 2 ? 'rgba(21,128,61,0.8)' : 'rgba(22,101,52,0.75)');
      for (let h = 0; h < houses; h++) {
        const a = rand() * TAU, d = Math.sqrt(rand()) * 0.85;
        const hx = x + Math.cos(a) * rx * d, hy = y + Math.sin(a) * ry * d, s = 7 + rand() * 6;
        wrap(hx, s, (xx) => house(g, xx, hy, s, L, h, era));
        if (era >= 6 && rand() < 0.7) { ng.fillStyle = L.feat === 'roof' ? 'rgba(251,146,60,0.9)' : 'rgba(253,224,71,0.9)'; wrap(hx, 3, (xx) => { ng.fillRect(xx - 1.5, hy - 1.5, 3, 3); ng.fillStyle = 'rgba(253,224,71,0.15)'; ng.beginPath(); ng.arc(xx, hy, 6, 0, TAU); ng.fill(); }); }
      }
      if ((L.feat === 'palm' && era >= 1) || (L.feat === 'water' && era >= 5)) for (let k = 0; k < 4; k++) {   // пальмы сверху
        const px = x + (rand() - 0.5) * rx * 1.6, py = y + (rand() - 0.5) * ry * 1.4;
        wrap(px, 8, (xx) => {
          g.fillStyle = 'rgba(0,0,0,0.25)'; g.beginPath(); g.arc(xx + 2, py + 2, 6, 0, TAU); g.fill();
          g.fillStyle = '#16a34a'; for (let f = 0; f < 5; f++) { g.beginPath(); g.ellipse(xx + Math.cos(f * 1.257) * 4, py + Math.sin(f * 1.257) * 4, 4.5, 1.8, f * 1.257, 0, TAU); g.fill(); }
          g.fillStyle = '#4ade80'; g.beginPath(); g.arc(xx - 1, py - 1, 1.6, 0, TAU); g.fill();
        });
      }
    });
  }
  // дом сверху: тень вправо-вниз (свет слева сверху), крыша со светлой половиной
  function house(g, x, y, s, L, h, era) {
    if (L.feat === 'crate' && h % 2) {   // ящики Даст 2
      g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(x - s / 2 + 2, y - s / 2 + 2, s, s);
      g.fillStyle = '#a16207'; g.fillRect(x - s / 2, y - s / 2, s, s);
      g.strokeStyle = '#713f12'; g.lineWidth = 1; g.strokeRect(x - s / 2, y - s / 2, s, s);
      g.beginPath(); g.moveTo(x - s / 2, y - s / 2); g.lineTo(x + s / 2, y + s / 2); g.moveTo(x + s / 2, y - s / 2); g.lineTo(x - s / 2, y + s / 2); g.stroke();
      return;
    }
    const w = s * 1.25, hh = s;
    g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(x - w / 2 + 2.5, y - hh / 2 + 2.5, w, hh);
    if (L.feat === 'palm' && h % 3 === 0 && era >= 3) {   // купола Миража
      const gr = g.createRadialGradient(x - s * 0.2, y - s * 0.2, 0, x, y, s * 0.6);
      gr.addColorStop(0, '#fde68a'); gr.addColorStop(1, L.roof);
      g.fillStyle = gr; g.beginPath(); g.arc(x, y, s * 0.6, 0, TAU); g.fill();
      return;
    }
    if (L.feat === 'jungle') {   // каменные ступенчатые пирамиды Древнего
      for (let k = 0; k < 3; k++) { const q = s * (1 - k * 0.3); g.fillStyle = ['#78716c', '#a8a29e', '#d6d3d1'][k]; g.fillRect(x - q / 2, y - q / 2, q, q); }
      return;
    }
    g.fillStyle = L.roof; g.fillRect(x - w / 2, y - hh / 2, w, hh);
    g.fillStyle = 'rgba(255,255,255,0.22)'; g.fillRect(x - w / 2, y - hh / 2, w, hh / 2);   // освещённый скат
    g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(x - w / 2, y - 0.5, w, 1);   // конёк
    if (L.feat === 'roof') { g.strokeStyle = 'rgba(80,10,10,0.4)'; g.lineWidth = 0.8; for (let k = 1; k < 4; k++) { g.beginPath(); g.moveTo(x - w / 2 + w * k / 4, y - hh / 2); g.lineTo(x - w / 2 + w * k / 4, y + hh / 2); g.stroke(); } }
  }

  // ---------- Майнкрафт: блоки ----------
  function voxelFeatures(g, ng, spec, emis, L, era, rand, t, pid) {
    const BC = 64, BR = 32, BW = TW / BC, BH = TH / BR, H = t.h, q = t.q;
    const waterLvl = L.water ? q(L.glow ? 0.24 : 0.3) : -9, stoneLvl = q(0.88), peakLvl = q(0.95);
    const shade = (c, k) => css([c[0] * k, c[1] * k, c[2] * k]);
    const pal = L.pal.map(rgb), water = rgb(L.water || '#3b82f6'), stone = rgb('#8a8a8a'), snow = rgb('#f8fafc');
    let seed = hash(pid) ^ (era * 7919);
    const r2 = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    for (let r = 0; r < BR; r++) for (let c = 0; c < BC; c++) {
      const ai = Math.min(AW - 1, Math.floor((c + 0.5) * AW / BC)), aj = Math.min(AH - 1, Math.floor((r + 0.5) * AH / BR));
      const h = H[aj * AW + ai], x = c * BW, y = r * BH, k1 = r2(), k2 = r2();
      let col, kind = 'land';
      if (h < waterLvl) { col = mixc(water, [255, 255, 255], k1 * 0.08); kind = 'water'; }
      else if (L.snow || (!L.glow && (r < 2 || r >= BR - 2))) col = mixc(snow, [200, 220, 235], k1 * 0.25);
      else if (h > peakLvl && !L.glow) col = snow;
      else if (h > stoneLvl) col = mixc(stone, [110, 110, 110], k1);
      else col = pal[Math.floor(k1 * 4)];
      if (kind === 'land' && k2 < era * 0.035 && h < stoneLvl) { kind = 'build'; col = rgb(era >= 7 ? (L.glow ? '#e9d5ff' : '#cbd5e1') : era >= 3 ? '#9ca3af' : '#a16207'); }
      g.fillStyle = css(col); g.fillRect(x, y, BW, BH);
      if (kind === 'water') {
        const i0 = c * AW / BC, j0 = r * AH / BR;
        for (let j = j0; j < j0 + AH / BR; j++) for (let i = i0; i < i0 + AW / BC; i++) { spec[j * AW + i] = L.glow ? 40 : 230; if (L.glow) emis[j * AW + i] = 255; }
        continue;
      }
      g.fillStyle = shade(col, 1.18); g.fillRect(x, y, BW, 2); g.fillRect(x, y, 2, BH);   // светлая грань сверху слева
      g.fillStyle = shade(col, 0.72); g.fillRect(x, y + BH - 2, BW, 2); g.fillRect(x + BW - 2, y, 2, BH);   // тёмная снизу справа
      if (kind === 'land' && !L.snow && h < stoneLvl && k1 > 0.75) { g.fillStyle = shade(col, 0.85); g.fillRect(x + 4, y + 5, 3, 3); g.fillRect(x + 9, y + 9, 3, 3); }   // травинки
      if (kind === 'build') {
        g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(x + 6, y + 6, 4, 7);   // дверь
        if (era >= 5) { ng.fillStyle = L.glow ? '#e9d5ff' : '#fde047'; ng.fillRect(x + 3, y + 4, 3, 3); ng.fillRect(x + 10, y + 4, 3, 3); ng.fillStyle = 'rgba(253,224,71,0.18)'; ng.fillRect(x - 2, y - 2, BW + 4, BH + 4); }
      }
    }
  }

  // ============================================================
  //  WebGL: шар с освещением
  // ============================================================
  const VS = `attribute vec2 aP; varying vec2 vP; void main() { vP = vec2(aP.x, -aP.y); gl_Position = vec4(aP, 0.0, 1.0); }`;
  const FS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 vP;
uniform sampler2D uDay, uNight, uAux, uRelief;
uniform float uRot, uCRot, uCloudA, uNightA, uSpec, uEmis, uGlow, uAmb, uPx, uOver, uAtmK, uReliefK, uMotion, uTime;
uniform vec3 uAtm, uCloudC, uGlowC;
void main() {
  float r2 = dot(vP, vP);
  float edge = clamp((1.0 - sqrt(r2)) / uPx, 0.0, 1.0);
  if (edge <= 0.0) discard;
  vec3 n = vec3(vP, sqrt(max(0.0, 1.0 - r2)));
  float th = atan(n.x, n.z) / 6.2831853;
  float v = asin(clamp(n.y, -1.0, 1.0)) / 3.14159265 + 0.5;
  vec2 uv = vec2(fract(th - uRot), v);
  vec3 day = texture2D(uDay, uv).rgb;
  vec3 aux = texture2D(uAux, uv).rgb;
  vec2 cuv = vec2(fract(th - uCRot + 0.005 * sin(v * 17.0 + uTime * 0.30) * uMotion), v);
  float dens = texture2D(uAux, cuv).b;
  float cloud = smoothstep(0.03, 0.92, dens) * uCloudA;
  vec3 ld = normalize(vec3(-0.70, -0.46, 0.54));
  float ndl = dot(n, ld);
  float lit = smoothstep(-0.19, 0.71, ndl);
  float reliefLight = 1.0;
  if (uReliefK > 0.0) {
    vec2 rock = texture2D(uRelief, uv).rg;
    float east = texture2D(uRelief, uv + vec2(0.003, 0.0)).r - rock.r;
    float north = texture2D(uRelief, uv + vec2(0.0, 0.005)).r - rock.r;
    vec3 tangent = normalize(vec3(max(n.z, 0.001), 0.0, -n.x));
    vec3 normal = normalize(n - (tangent * east + cross(n, tangent) * north) * uReliefK * 7.0);
    float incidence = dot(normal, ld);
    reliefLight = mix(1.0, clamp(1.0 + (incidence - ndl) * 1.9 + (rock.g - 0.5) * 0.9, 0.56, 1.43), 1.0 - aux.r * 0.87);
  }
  vec3 col = day * (uAmb + (1.0 - uAmb) * lit) * reliefLight;
  col *= mix(vec3(1.0), vec3(1.12, 0.91, 0.77), (1.0 - smoothstep(0.0, 0.32, abs(ndl - 0.04))) * 0.55);
  vec3 h = normalize(ld + vec3(0.0, 0.0, 1.0));
  float sp = pow(max(dot(n, h), 0.0), 90.0) * aux.r * uSpec * (1.0 - cloud);
  float glint = 0.82 + 0.18 * sin(th * 211.0 + v * 139.0 + uTime * 1.8) * uMotion;
  col += vec3(0.80, 0.94, 1.0) * sp * 0.88 * lit * glint;
  float surge = 0.86 + 0.14 * sin(uv.x * 39.0 + v * 26.0 - uTime * 1.25) * uMotion;
  col = max(col, day * aux.g * uEmis * surge);
  col += uGlowC * uGlow;
  if (uCloudA > 0.01 && uReliefK > 0.0) {
    float shade = texture2D(uAux, cuv + vec2(-0.006, -0.008)).b;
    col *= 1.0 - shade * uCloudA * lit * 0.25;
  }
  vec3 cc = uCloudC * (0.70 + 0.35 * dens) * (uAmb * 0.58 + lit * 1.10);
  col = mix(col, cc, cloud);
  float nightW = 1.0 - smoothstep(-0.30, 0.14, ndl);
  col += texture2D(uNight, uv).rgb * nightW * uNightA * (1.0 - cloud * (1.0 - uOver) * 0.8);
  float fres = pow(1.0 - n.z, 2.4);
  col += uAtm * fres * uAtmK * (0.10 + 1.0 * lit);
  col += uAtm * pow(1.0 - n.z, 9.0) * lit * 0.22 * uAtmK;
  gl_FragColor = vec4(col * edge, edge);
}`;
  let gl = null, glc = null, prog = null, U = {}, ok = false, failed = false, glSize = 0;
  const texCache = new Map();   // ключ pid:era → { day, night, aux (WebGL), opt }
  function init() {
    if (ok || failed) return ok;
    try {
      glc = document.createElement('canvas'); glc.width = glc.height = 256;
      gl = glc.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: false, preserveDrawingBuffer: true, powerPreference: 'low-power' });
      if (!gl) throw new Error('no webgl');
      const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
      prog = gl.createProgram();
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
      gl.useProgram(prog);
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, 'aP');
      gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      ['uDay', 'uNight', 'uAux', 'uRelief', 'uRot', 'uCRot', 'uCloudA', 'uNightA', 'uSpec', 'uEmis', 'uGlow', 'uAmb', 'uPx', 'uOver', 'uAtmK', 'uAtm', 'uCloudC', 'uGlowC', 'uReliefK', 'uMotion', 'uTime'].forEach(k => U[k] = gl.getUniformLocation(prog, k));
      gl.uniform1i(U.uDay, 0); gl.uniform1i(U.uNight, 1); gl.uniform1i(U.uAux, 2);
      gl.uniform1i(U.uRelief, 3);
      gl.clearColor(0, 0, 0, 0);
      glc.addEventListener('webglcontextlost', (e) => { e.preventDefault(); ok = false; texCache.clear(); });
      glc.addEventListener('webglcontextrestored', () => { failed = false; ok = false; init(); });
      ok = true;
    } catch (e) {
      console.warn('PlanetGfx: WebGL недоступен, планеты рисуются по-старому', e && e.message);
      failed = true; ok = false;
    }
    return ok;
  }
  function textures(m) {
    return { day: upload(m.day, m.opt.nearest), night: upload(m.night, false), aux: upload(m.aux, m.opt.nearest), relief: upload(m.relief, false), opt: m.opt };
  }
  function releaseTextures(T) {
    for (const key of ['day', 'night', 'aux', 'relief']) gl.deleteTexture(T[key]);
  }
  function upload(src, nearest) {
    const tx = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tx);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    const f = nearest ? gl.NEAREST : gl.LINEAR;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tx;
  }
  function texFor(pid, era, temp) {
    const key = pid + ':' + era;
    let T = texCache.get(key);
    if (T) { texCache.delete(key); texCache.set(key, T); return T; }   // свежий — в конец очереди
    if (temp) {   // для картинки на карте: не вытесняем из памяти текстуры текущей планеты
      const m = makeTex(pid, era, PLANETS[pid].look || null);
      return { ...textures(m), temp: true };
    }
    const P = PLANETS[pid];
    const t0 = performance.now();
    const m = makeTex(pid, era, P.look || null);
    T = { ...textures(m), ms: Math.round(performance.now() - t0) };
    texCache.set(key, T);
    while (texCache.size > 6) {   // держим в памяти видеокарты несколько последних
      const [k0, old] = texCache.entries().next().value;
      releaseTextures(old);
      texCache.delete(k0);
    }
    return T;
  }
  // Нарисовать шар планеты в 2D-холст игры. Возвращает false, если WebGL нет (тогда рисуем по-старому).
  function draw(ctx, pid, era, x, y, R, o) {
    if (!init()) return false;
    if (gl.isContextLost()) return false;
    const T = texFor(pid, era, o.temp), opt = T.opt;
    const want = Math.max(96, Math.min(o.max || 1024, Math.ceil(2 * R * (o.dpr || 1) * (o.low ? 0.6 : 1) / 32) * 32));
    if (want !== glSize) { glSize = glc.width = glc.height = want; }
    gl.viewport(0, 0, glSize, glSize);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, T.day);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, T.night);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, T.aux);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, T.relief);
    const pulse = opt.pulse ? 0.82 + 0.18 * Math.sin((o.now || 0) / 520) : 1;
    gl.uniform1f(U.uRot, ((o.rot || 0) * opt.rot) / TAU);
    gl.uniform1f(U.uCRot, (o.cloudRot || 0) / TAU);
    gl.uniform1f(U.uCloudA, opt.cloudA);
    gl.uniform1f(U.uNightA, opt.nightA);
    gl.uniform1f(U.uSpec, opt.spec);
    gl.uniform1f(U.uEmis, opt.emis * pulse);
    gl.uniform1f(U.uGlow, opt.glow * pulse);
    gl.uniform1f(U.uAmb, opt.amb);
    gl.uniform1f(U.uPx, 2.6 / glSize);
    gl.uniform1f(U.uOver, opt.over);
    gl.uniform1f(U.uAtmK, opt.atmK);
    gl.uniform1f(U.uReliefK, o.low ? 0 : opt.relief);
    gl.uniform1f(U.uMotion, o.low || o.still ? 0 : 1);
    gl.uniform1f(U.uTime, ((o.now || 0) / 1000) % 2048);
    gl.uniform3f(U.uAtm, opt.atm[0] / 255, opt.atm[1] / 255, opt.atm[2] / 255);
    gl.uniform3f(U.uCloudC, opt.cloudC[0] / 255, opt.cloudC[1] / 255, opt.cloudC[2] / 255);
    gl.uniform3f(U.uGlowC, opt.glowC[0] / 255, opt.glowC[1] / 255, opt.glowC[2] / 255);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    ctx.drawImage(glc, 0, 0, glSize, glSize, x - R, y - R, R * 2, R * 2);
    if (T.temp) releaseTextures(T);
    return true;
  }
  // маленькая картинка планеты (для карты и окна входа)
  const thumbs = new Map();
  function thumb(pid, era, size = 128) {
    const key = pid + ':' + era + ':' + size;
    if (thumbs.has(key)) return thumbs.get(key);
    if (!init()) return null;
    const c = document.createElement('canvas'); c.width = c.height = size;
    const g = c.getContext('2d');
    if (!draw(g, pid, era, size / 2, size / 2, size / 2, { dpr: 1, rot: 0.8, cloudRot: 1.3, now: 0, max: size, temp: true })) return null;
    const url = c.toDataURL('image/png');
    thumbs.set(key, url);
    return url;
  }
  const hasThumb = (pid, era, size = 128) => thumbs.has(pid + ':' + era + ':' + size);
  return { draw, thumb, hasThumb, available: () => init(), prepare: (pid, era) => { if (init()) texFor(pid, era); }, stats: () => ({ ok, failed, size: glSize, cached: [...texCache.keys()].map(k => k + ' ' + texCache.get(k).ms + 'ms') }) };
})();
