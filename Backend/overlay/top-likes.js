(function () {
  'use strict';
  const socket = io();
  const MAX_ITEMS = 5;
  const likeMap = new Map();

  socket.on('connect', () => {
    console.log('❤️ Top Likes widget connected');
  });

  socket.on('like', (data) => {
    const user = data.uniqueId || 'unknown';
    const count = data.likeCount || 1;
    const prev = likeMap.get(user) || { uniqueId: user, totalLikes: 0, profilePic: data.profilePic };
    prev.totalLikes += count;
    prev.profilePic = data.profilePic || prev.profilePic;
    likeMap.set(user, prev);
    renderLeaderboard();
  });

  // Also listen for topLikersUpdate from backend
  socket.on('topLikersUpdate', (likers) => {
    if (Array.isArray(likers)) {
      likers.forEach(l => likeMap.set(l.uniqueId, l));
      renderLeaderboard();
    }
  });

  function renderLeaderboard() {
    const list = document.getElementById('leaderboard');
    if (!list) return;

    const sorted = Array.from(likeMap.values())
      .sort((a, b) => b.totalLikes - a.totalLikes)
      .slice(0, MAX_ITEMS);

    list.innerHTML = '';

    // Siempre se pintan los MAX_ITEMS puestos: los que faltan salen como hueco
    // ("Top 4", "Top 5"...). Asi el overlay tiene el mismo tamano desde el
    // primer segundo del directo y no va dando saltos segun llegan likes.
    for (let i = 0; i < MAX_ITEMS; i++) {
      const user = sorted[i];
      const li = document.createElement('li');
      const rankClass = i < 3 ? `rank-${i + 1}` : 'rank-other';
      li.className = `leaderboard-item ${rankClass}${user ? ' animate-in' : ' vacio'}`;
      if (user) li.style.animationDelay = `${i * 0.08}s`;

      const avatar = user
        ? (user.profilePic ? `<img src="${user.profilePic}" alt="">` : inicial(user.uniqueId))
        : '<span class="silueta">&#128100;</span>';
      const nombre = user ? `@${user.uniqueId}` : `Top ${i + 1}`;
      const valor = user ? formatNumber(user.totalLikes) : 0;

      li.innerHTML = `
        <div class="user-avatar">${avatar}</div>
        <div class="user-info">
          <div class="user-name">${nombre}</div>
          <div class="stat-value likes">${valor} ❤️</div>
        </div>
      `;

      list.appendChild(li);
    }
  }

  // La foto de perfil llega NULL muy a menudo. Antes se caia a un emoji 👤 que
  // sobre fondo oscuro era una mancha ilegible; la inicial se lee y ademas
  // distingue a un usuario de otro.
  function inicial(uniqueId) {
    const c = String(uniqueId || '?').trim().charAt(0).toUpperCase();
    return c.replace(/[&<>"']/g, '');
  }

  function formatNumber(n) {
    if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
    if (n >= 1000) return (n / 1000).toFixed(1) + 'K';
    return String(n);
  }
})();
