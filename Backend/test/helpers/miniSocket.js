// test/helpers/miniSocket.js
//
// Cliente mínimo de Socket.IO (protocolo v4 sobre WebSocket) para las
// pruebas, con el WebSocket que ya trae Node: así no hace falta agregar
// socket.io-client al servidor. Permite fijar el "Origin" (de qué página
// viene la conexión) y la clave. Con keep: false no guarda lo recibido
// (para pruebas largas: solo avisa a los oyentes de .on()).
export function connectSocket(baseUrl, { origin, auth, namespace = '/', timeoutMs = 3000, keep = true } = {}) {
  const url = baseUrl.replace(/^http/, 'ws') + '/socket.io/?EIO=4&transport=websocket';
  const headers = origin ? { Origin: origin } : {};
  const ws = new WebSocket(url, { headers });
  const listeners = new Map();
  const acks = new Map();
  const received = [];
  let nextAck = 1;
  const nsp = namespace === '/' ? '' : `${namespace},`;

  const client = {
    received,
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, []);
      listeners.get(event).push(fn);
    },
    // Eventos con ese nombre que llegaron del servidor.
    got: (event) => received.filter((r) => r.event === event).map((r) => r.args[0]),
    emit(event, ...args) {
      ws.send(`42${nsp}${JSON.stringify([event, ...args])}`);
    },
    emitWithAck(event, ...args) {
      const id = nextAck++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`sin respuesta a ${event}`)), timeoutMs);
        acks.set(id, (value) => {
          clearTimeout(timer);
          resolve(value);
        });
        ws.send(`42${nsp}${id}${JSON.stringify([event, ...args])}`);
      });
    },
    close() {
      try {
        ws.close();
      } catch {
        /* noop */
      }
    },
  };

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      client.close();
      reject(new Error('sin respuesta del servidor'));
    }, timeoutMs);
    const fail = (message) => {
      clearTimeout(timer);
      reject(new Error(message));
    };

    ws.onerror = () => fail('conexión rechazada');
    ws.onclose = () => fail('conexión cerrada');
    ws.onmessage = ({ data }) => {
      const text = String(data);
      if (text === '2') return ws.send('3'); // ping -> pong
      if (text.startsWith('0{')) {
        ws.send(`40${nsp}${auth ? JSON.stringify(auth) : ''}`);
        return;
      }
      const body = text.slice(2);
      const rest = nsp && body.startsWith(nsp) ? body.slice(nsp.length) : body;
      if (text.startsWith('40')) {
        clearTimeout(timer);
        ws.onclose = null;
        ws.onerror = null;
        return resolve(client);
      }
      if (text.startsWith('44')) return fail(`conexión rechazada: ${rest}`);
      if (text.startsWith('42')) {
        const [event, ...args] = JSON.parse(rest.replace(/^\d+/, ''));
        if (keep) received.push({ event, args });
        for (const fn of listeners.get(event) || []) fn(...args);
        return;
      }
      if (text.startsWith('43')) {
        const match = rest.match(/^(\d+)(.*)$/s);
        if (!match) return;
        const fn = acks.get(Number(match[1]));
        acks.delete(Number(match[1]));
        fn?.(JSON.parse(match[2])[0]);
      }
    };
  });
}
