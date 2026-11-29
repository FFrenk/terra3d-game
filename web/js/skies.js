// Эффекты рисуются в том же холсте, что и звёзды, позади планеты и интерфейса.
const SkyFx = (() => {
  const lights = new Map();
  const fract = n => n - Math.floor(n);
  const rgba = (color, alpha) => `rgba(${color},${alpha})`;

  function glow(g, color, x, y, rx, ry, opacity) {
    let sprite = lights.get(color);
    if (!sprite) {
      sprite = document.createElement('canvas');
      sprite.width = sprite.height = 96;
      const p = sprite.getContext('2d');
      const radial = p.createRadialGradient(48, 48, 0, 48, 48, 48);
      radial.addColorStop(0, rgba(color, 1));
      radial.addColorStop(0.36, rgba(color, 0.46));
      radial.addColorStop(1, rgba(color, 0));
      p.fillStyle = radial;
      p.fillRect(0, 0, 96, 96);
      lights.set(color, sprite);
    }
    g.globalAlpha = opacity;
    g.drawImage(sprite, x - rx, y - ry, rx * 2, ry * 2);
    g.globalAlpha = 1;
  }

  function haze(g, w, h, t, { color, accent = color, bottom = false }) {
    const y = bottom ? 0.79 : 0.24;
    glow(g, color, w * (0.22 + Math.sin(t * 0.23) * 0.16), h * (y + Math.cos(t * 0.19) * 0.075), w * 0.53, h * 0.25, 0.29);
    glow(g, accent, w * (0.83 + Math.cos(t * 0.25) * 0.12), h * (bottom ? 0.91 : 0.62 + 0.13 * Math.sin(t * 0.16)),
      w * 0.46, h * 0.24, 0.23);
  }

  function deepSpace(g, w, h, t, settings) {
    haze(g, w, h, t, settings);
    for (let i = 0; i < 2; i++) {
      const phase = fract((t + 4.7 * i) / 9.4);
      const progress = phase / 0.24;
      if (progress >= 1) continue;
      const x = w * (0.13 + 0.49 * progress), y = h * (0.20 + 0.12 * i + 0.10 * progress);
      const fade = g.createLinearGradient(x - 50, y - 12, x, y);
      fade.addColorStop(0, 'rgba(158,197,245,0)');
      fade.addColorStop(1, rgba('196,225,255', 0.68 * Math.sin(progress * Math.PI)));
      g.strokeStyle = fade;
      g.lineWidth = 1.1;
      g.beginPath(); g.moveTo(x - 50, y - 12); g.lineTo(x, y); g.stroke();
    }
  }

  function aurora(g, w, h, t, { color, accent }) {
    for (let i = 0; i < 3; i++) {
      const top = i < 2, y = h * (top ? 0.17 + i * 0.08 : 0.83);
      const shift = Math.sin(t * 0.48 + i * 1.2);
      const dye = top ? color : accent;
      const fade = g.createLinearGradient(-w * 0.1, 0, w * 1.07, 0);
      fade.addColorStop(0, rgba(dye, 0));
      fade.addColorStop(top ? 0.24 : 0.54, rgba(dye, 0.67));
      fade.addColorStop(1, rgba(dye, 0));
      g.beginPath();
      g.moveTo(-w * 0.08, y + h * 0.06);
      g.bezierCurveTo(w * 0.17, y - h * (0.22 + shift * 0.075), w * 0.34, y + h * 0.18, w * 0.58, y + h * shift * 0.045);
      g.bezierCurveTo(w * 0.73, y - h * 0.13, w * 0.89, y + h * (0.055 - shift * 0.047), w * 1.08, y - h * 0.08);
      g.strokeStyle = fade;
      g.globalAlpha = 0.23;
      g.lineWidth = Math.max(10, Math.min(w, h) * 0.059);
      g.stroke();
      g.globalAlpha = 0.64;
      g.lineWidth *= 0.17;
      g.stroke();
    }
    g.globalAlpha = 1;
  }

  function dust(g, w, h, t, { color, storm = false, pixel = false }) {
    const start = storm ? 0.51 : 0.71;
    if (!pixel) glow(g, color, w * (0.5 + 0.23 * Math.sin(t * 0.51)), h * 0.87, w * 0.72, h * 0.14, 0.23);
    for (let i = 0; i < 26; i++) {
      const x = fract(i * 0.618 + t * (0.10 + (i % 4) * 0.045)) * (w + 36) - 18;
      const y = h * (start + ((i * 19) % 27) / 100) + Math.sin(i + t * 1.5) * 6;
      const opacity = (0.21 + (i % 3) * 0.10) * (0.65 + 0.35 * Math.sin(t * 2 + i));
      g.fillStyle = rgba(color, opacity);
      g.fillRect(x, y, pixel ? 2 + (i % 3) : 5 + (i % 5) * 3, pixel ? 2 : 1 + (i % 3) * 0.30);
    }
  }

  function orbit(g, w, h, t, { color, x = 0.93, y = 0.24, tilt = -0.32 }) {
    const ox = w * x, oy = h * y, ct = Math.cos(tilt), st = Math.sin(tilt);
    for (let i = 0; i < 17; i++) {
      const a = i * 2.399 + t * (0.48 - (i % 4) * 0.07);
      const rx = w * (0.23 + (i % 5) * 0.087), ry = h * (0.16 + (i % 5) * 0.067);
      g.beginPath();
      g.ellipse(ox, oy, rx, ry, tilt, a - 0.20 - (i % 3) * 0.055, a);
      g.strokeStyle = rgba(color, 0.11 + 0.11 * (0.5 + 0.5 * Math.sin(a * 2)));
      g.lineWidth = 0.85 + (i % 3) * 0.52;
      g.stroke();
      const dx = rx * Math.cos(a), dy = ry * Math.sin(a);
      g.fillStyle = rgba(color, 0.40);
      g.fillRect(ox + dx * ct - dy * st, oy + dx * st + dy * ct, 2, 2);
    }
  }

  function flares(g, w, h, t, { color, side = false }) {
    for (let i = 0; i < 13; i++) {
      const phase = fract(t * (0.19 + i * 0.010) + i * 0.271);
      const along = fract(i * 0.618);
      const x = side ? w * (1.01 - phase * 0.22) : w * (0.10 + 0.8 * along);
      const y = side ? h * (0.07 + 0.87 * along) : h * (1 - phase * 0.29);
      const fade = Math.sin(phase * Math.PI);
      g.strokeStyle = rgba(color, fade * 0.54);
      g.lineWidth = 1 + (i % 3) * 0.65;
      g.beginPath();
      g.moveTo(x, y);
      g.quadraticCurveTo(x + (side ? 6 : 15) * fade, y + 8 * fade, x + (side ? 25 : 9) * fade, y + (side ? 7 : 31) * fade);
      g.stroke();
    }
    glow(g, color, side ? w * 0.98 : w * (0.47 + Math.sin(t * 0.46) * 0.21), side ? h * 0.49 : h * 0.97,
      w * 0.45, h * 0.29, 0.21 + Math.sin(t * 0.98) * 0.08);
  }

  function beacons(g, w, h, t, { color, arena = false }) {
    for (let i = 0; i < 4; i++) {
      const left = i % 2 === 0;
      const x = w * (left ? 0.06 + i * 0.08 : 0.95 - (i - 1) * 0.06);
      const y = h * ((arena ? 0.46 : 0.17) + i * 0.085);
      const beam = w * (0.32 + Math.sin(t * 0.62 + i * 0.86) * 0.13) * (left ? 1 : -1);
      const fade = g.createLinearGradient(x, y, x + beam, y + h * 0.22);
      fade.addColorStop(0, rgba(color, 0.18));
      fade.addColorStop(0.86, rgba(color, 0));
      g.fillStyle = fade;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + beam + w * 0.10, y + h * 0.21);
      g.lineTo(x + beam - w * 0.10, y + h * 0.30);
      g.closePath();
      g.fill();
      glow(g, color, x, y, 15, 10, 0.36 + Math.sin(t * 2.7 + i * 2) * 0.18);
    }
  }

  const space = { effect: deepSpace, color: '55,96,154', accent: '97,113,181' };
  const presets = new Map(Object.entries({
    'bg-deep': space,
    'bg-nebula': { effect: haze, color: '124,102,242', accent: '240,98,191' },
    'bg-rainbow': { effect: haze, color: '104,215,209', accent: '239,134,216' },
    'bg-dawn': { effect: haze, color: '249,165,115', accent: '200,142,219', bottom: true },
    'bg-aurora': { effect: aurora, color: '94,255,183', accent: '113,168,255' },
    'bg-emerald': { effect: aurora, color: '100,245,152', accent: '159,255,198' },
    'bg-mars-sunset': { effect: dust, color: '247,169,106' },
    'bg-sandstorm': { effect: dust, color: '255,207,132', storm: true },
    'bg-pixel-sky': { effect: dust, color: '255,187,123', pixel: true },
    'bg-crimson': { effect: dust, color: '255,109,117', pixel: true, storm: true },
    'bg-blocks': { effect: dust, color: '167,223,174', pixel: true },
    'bg-blackhole': { effect: orbit, color: '255,147,85', x: 0.03, y: 0.55, tilt: 0.63 },
    'bg-void': { effect: orbit, color: '181,129,242', x: 0.03, y: 0.55, tilt: 0.63 },
    'bg-galaxy': { effect: orbit, color: '181,204,255' },
    'bg-multiverse': { effect: orbit, color: '231,173,255' },
    'bg-founder': { effect: orbit, color: '255,206,132' },
    'bg-community': { effect: orbit, color: '150,222,213' },
    'bg-supernova': { effect: flares, color: '255,122,79', side: true },
    'bg-corona': { effect: flares, color: '255,170,82' },
    'bg-gold-skin': { effect: flares, color: '255,218,118' },
    'bg-cyber': { effect: beacons, color: '94,205,241' },
    'bg-admin': { effect: beacons, color: '240,116,112' },
    'bg-arena': { effect: beacons, color: '185,224,255', arena: true },
    'bg-neon': { effect: beacons, color: '210,134,255', arena: true }
  }));

  function draw(g, id, width, height, now) {
    const settings = presets.get(id) || space;
    g.save();
    g.globalCompositeOperation = 'screen';
    settings.effect(g, width, height, now / 1000, settings);
    g.restore();
  }
  return { draw };
})();
