// test/helpers/quiet.js
//
// Durante las pruebas, los mensajes del servidor (console.log) no se mezclan
// con los resultados: con mucha salida, el ejecutor de pruebas de Node a veces
// se confunde ("Unable to deserialize cloned data") y marca fallos que no
// existen. Para verlos: STREAMSYNC_TEST_LOGS=1 npm test (salen por stderr).
import { format } from 'util';

const show = process.env.STREAMSYNC_TEST_LOGS === '1';
const toStderr = (...args) => {
  process.stderr.write(format(...args) + '\n');
};
for (const method of ['log', 'info', 'warn', 'debug']) {
  console[method] = show ? toStderr : () => {};
}
