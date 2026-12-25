(function () {
  'use strict';
  const socket = io();
  const MAX_ITEMS = 5;

  // Poll top donors every 5s
  function fetchDonors() {
    socket.emit('getTopDonors', (donors) => {
      if (Array.isArray(donors)) renderLeaderboard(donors);
    });
  }

  // La foto de perfil llega NULL muy a menudo. Antes se caia a un emoji 👤 que
  // sobre fondo oscuro era una mancha ilegible; la inicial se lee y ademas
  // distingue a un usuario de otro.
  function inicial(uniqueId) {
    const c = String(uniqueId || '?').trim().charAt(0).toUpperCase();
    return c.replace(/[&<>"']/g, '');
  }

  function renderLeaderboard(donors) {
    const list = document.getElementById('leaderboard');
    if (!list) return;

    const top = donors.slice(0, MAX_ITEMS);
    list.innerHTML = '';

    // Siempre se pintan los MAX_ITEMS puestos: los que faltan salen como hueco
    // ("Top 4", "Top 5"...). Asi el overlay tiene el mismo tamano desde el
    // primer segundo del directo y no va dando saltos segun llegan donaciones.
    for (let i = 0; i < MAX_ITEMS; i++) {
      const donor = top[i];
      const li = document.createElement('li');
      const rankClass = i < 3 ? `rank-${i + 1}` : 'rank-other';
      li.className = `leaderboard-item ${rankClass}${donor ? ' animate-in' : ' vacio'}`;
      if (donor) li.style.animationDelay = `${i * 0.08}s`;

      const avatar = donor
        ? (donor.profilePic ? `<img src="${donor.profilePic}" alt="">` : inicial(donor.uniqueId))
        : '<span class="silueta">&#128100;</span>';
      const nombre = donor ? `@${donor.uniqueId}` : `Top ${i + 1}`;
      const valor = donor ? donor.totalDiamonds : 0;

      li.innerHTML = `
        <div class="user-avatar">${avatar}</div>
        <div class="user-info">
          <div class="user-name">${nombre}</div>
          <div class="stat-value diamonds">${valor} 💎</div>
        </div>
      `;

      list.appendChild(li);
    }
  }

  socket.on('connect', () => {
    console.log('🏆 Top Donors widget connected');
    fetchDonors();
  });

  socket.on('topDonorsUpdate', (donors) => {
    if (Array.isArray(donors)) renderLeaderboard(donors);
  });

  setInterval(fetchDonors, 5000);
})();
