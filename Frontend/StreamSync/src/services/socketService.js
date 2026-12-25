// services/socketService.js
import { io } from "socket.io-client";
import { BACKEND_KEY } from "./backend";

const params = new URLSearchParams(window.location.search);
const backendPort = params.get('backendPort') || '3000';
// La clave permite al panel mandar cambios (sin ella solo puede ver).
const socket = io(`http://localhost:${backendPort}`, { auth: { key: BACKEND_KEY } });

export default socket;
