// Атласы загружаются локально и используются и в интерфейсе, и на игровом холсте.
const GameIcons = (() => {
  const atlases = [
    { file: 'icons.webp', style: 'core', columns: 8, rows: 8, groups: [
      '☀🌞🌅🌄', '💧💦🪣', '💨🌬🌪', '🌱🌿🍀', '🔬⚗🧪🌡', '💎🔮', '🔷🔹💠', '⚡⏫⬆',
      '🌍🌐', '🔴', '🟠', '🟡', '🌑🌒🌕', '🕳', '🪐', '🌌🌀♾💫',
      '🏗', '🚀🏃', '👥🤝', '🎯📍⭕', '⚙🎛🔄♻', '🛒💼', '🔒🔐🔑🗝', '💬✉📳',
      '🏆', '🛡⚖', '📦🧺', '📅📋', '🛰📺', '☄🌠', '🔥♨', '✨🌟⭐✴🎆',
      '❄🧊🏔🗻', '🏜⛰🟨🔶', '⛓⚓', '☁🌫🌦🌧', '🌋🔺', '🌊⛲🐟⛵🚣🚢🎣🐚', '✅', '🛠⚒🔨🪚🪓',
      '🏭🔌🗜', '🌳🌴🌲🏝🪵🎋', '🏙🌆🗼🏰🏯🕌🏪🏛⛩🛕🌇', '🌉🚡🛤🚂', '🏠🏡🏘🏟⛺🛖🎪⛱', '🟩🟢🧱', '🟪🟣🔳⚫🟥', '🪙💰💸💵',
      '👑💍', '🚪🧭', '⏳⌛⏱🕰😴🛌', '💥💢🌩⛈🔫☢', '📡🔭🔦💡🏮', '⛏', '🎧🔊🎵🎹🥁🔔', '💚🌺🌈🪻🪽',
      '📜📐🎗🔢', '📖🎓', '🎁🎲🎭🎨🖼👗', '🏅', '🅾🎈🫧', '⚛🧠', '🔋🧲💾', '🧰🪞⌨🖱'
    ] },
    { file: 'icons-extra.webp', style: 'extra', columns: 6, rows: 5, groups: [
      '🥳', '🎩', '🧙', '🛸', '😇', '⛑',
      '🌸🍇🍌🍫🍉🍄', '🕶', '🪖', '🧢', '🎃', '⛄☃🛷',
      '', '', '', '', '🧳', '🦕🐉🐺🐪🐍🐑🦜🦙🐼🐒🐷',
      '🦠', '🌾', '🚙🚜🚚🚁', '🤖👾', '🕸🚦', '🪨🗿🏺',
      '🧂', '💽', '🔩', '🔓', '🎮', '📱'
    ] },
    { file: 'icons-controls.webp', style: 'controls', columns: 4, rows: 4, groups: [
      '👆', '👊', '🖐👋', '⬇',
      '🙂', '▶', '⚠', '🗑',
      '🥇', '🥈', '🥉', '⬜',
      '🔇', '🔆', '🔗', '👤'
    ] }
  ];
  const sprites = new Map();
  for (const atlas of atlases) {
    atlas.image = new Image();
    atlas.image.src = 'art/' + atlas.file;
    atlas.cells = atlas.groups.map((group, index) => {
      const cell = { atlas, x: index % atlas.columns, y: Math.floor(index / atlas.columns) };
      for (const glyph of group) sprites.set(glyph, cell);
      return cell;
    });
  }
  const extra = atlases[1].cells;
  const overrides = new Map([
    ['hat_cube_crown', extra[12]], ['hat_legend', extra[13]], ['hat_pickaxe', extra[14]], ['hat_rings', extra[15]]
  ]);
  const glyphs = Array.from(sprites.keys()).join('');
  const iconPattern = new RegExp('[' + glyphs + ']\uFE0F?(?!\uFE0E|\u200D|[\u{1F3FB}-\u{1F3FF}])', 'gu');
  const skip = '.game-icon, script, style, option, textarea, [contenteditable], [data-player-text]';

  function cellFor(glyph, id) {
    const direct = sprites.get(glyph.replace(/\uFE0F$/, ''));
    return direct && (overrides.get(id) || direct);
  }

  function html(glyph, id) {
    const cell = cellFor(glyph, id);
    return cell ? `<terra-icon class="game-icon ${cell.atlas.style}" style="--ix:${cell.x};--iy:${cell.y}" role="img" aria-label="${glyph}"><bdi hidden>${glyph}</bdi></terra-icon>` : '';
  }

  function replaceText(node) {
    const source = node.data;
    const matches = Array.from(source.matchAll(iconPattern));
    if (!matches.length || !node.parentElement || node.parentElement.closest(skip)) return;
    const fragment = document.createDocumentFragment();
    let start = 0;
    for (const match of matches) {
      const glyph = match[0];
      const cell = cellFor(glyph);
      if (match.index > start) fragment.append(source.slice(start, match.index));
      const icon = document.createElement('terra-icon');
      icon.className = 'game-icon ' + cell.atlas.style;
      icon.setAttribute('role', 'img');
      icon.setAttribute('aria-label', glyph);
      icon.style.setProperty('--ix', cell.x);
      icon.style.setProperty('--iy', cell.y);
      // textContent остаётся исходным для сравнения строк, копирования и игровых данных.
      const original = document.createElement('bdi');
      original.hidden = true;
      original.textContent = glyph;
      icon.append(original);
      fragment.append(icon);
      start = match.index + glyph.length;
    }
    if (start < source.length) fragment.append(source.slice(start));
    node.replaceWith(fragment);
  }

  function render(root) {
    if (!root.isConnected) return;
    if (root.nodeType === Node.TEXT_NODE) { replaceText(root); return; }
    if (root.nodeType !== Node.ELEMENT_NODE || root.closest(skip)) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(replaceText);
  }

  function draw(context, glyph, x, y, size, id) {
    const cell = cellFor(glyph, id);
    if (!cell || !cell.atlas.image.naturalWidth) return;
    const { image, columns, rows } = cell.atlas;
    const width = image.naturalWidth / columns, height = image.naturalHeight / rows;
    context.drawImage(image, cell.x * width, cell.y * height, width, height, x, y, size, size);
  }

  render(document.body);
  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (record.type === 'characterData') render(record.target);
      else record.addedNodes.forEach(render);
    }
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  return { draw, html };
})();
