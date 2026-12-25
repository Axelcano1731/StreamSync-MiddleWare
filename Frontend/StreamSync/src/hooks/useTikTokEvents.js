// hooks/useTikTokEvents.js
import { useEffect, useState, useCallback } from "react";
import socket from "../services/socketService";
import { avisar } from "../services/avisos";

const USERNAME_KEY = "tiktokUsername";

export function useTikTokEvents() {
  const [events, setEvents] = useState({
    follows: [],
    likes: [],
    gifts: [],
    chats: [],
    shares: [],
    memberJoins: [],
  });

  const [username, setUsername] = useState(
    localStorage.getItem(USERNAME_KEY) || ""
  );
  // Estado completo de la conexión: status, message (en español),
  // nextRetryMs/nextCheckMs, roomId...
  const [statusInfo, setStatusInfo] = useState({ status: "offline" });
  const status = statusInfo.status;
  // "Conectar sola" al abrir StreamSync (se guarda en el servidor).
  const [autoConnect, setAutoConnectState] = useState(true);

  const [liveStats, setLiveStats] = useState({
    likes: 0,
    comments: 0,
    followers: 0,
    shares: 0,
    gifts: 0,
    viewers: 0,
  });

  const [topDonors, setTopDonors] = useState([]);

  // Handle new events with timestamp
  const handleNewEvent = useCallback((data, key) => {
    const eventWithTime = { ...data, _time: Date.now() };
    setEvents((prev) => ({
      ...prev,
      [key]: [eventWithTime, ...prev[key]].slice(0, 50),
    }));
  }, []);

  // Socket event listeners
  useEffect(() => {
    socket.on("like", (data) => {
      handleNewEvent(data, "likes");
      setLiveStats((prev) => ({
        ...prev,
        likes: prev.likes + (data.likeCount || 1),
      }));
    });

    socket.on("chat", (data) => {
      handleNewEvent(data, "chats");
      setLiveStats((prev) => ({ ...prev, comments: prev.comments + 1 }));
    });

    socket.on("follow", (data) => {
      handleNewEvent(data, "follows");
      setLiveStats((prev) => ({ ...prev, followers: prev.followers + 1 }));
    });

    socket.on("share", (data) => {
      handleNewEvent(data, "shares");
      setLiveStats((prev) => ({ ...prev, shares: prev.shares + 1 }));
    });

    socket.on("gift", (data) => {
      handleNewEvent(data, "gifts");
      // Igual que el servidor: un combo de 10 rosas son 10 regalos.
      setLiveStats((prev) => ({ ...prev, gifts: prev.gifts + (data.repeatCount || 1) }));
    });

    socket.on("memberJoin", (data) => {
      handleNewEvent(data, "memberJoins");
    });

    socket.on("roomUser", (data) => {
      setLiveStats((prev) => ({
        ...prev,
        viewers: data.viewerCount || prev.viewers,
      }));
    });

    socket.on("status", (data) => {
      const info = data && data.status ? data : { status: "offline" };
      setStatusInfo(info);
      // Al conectar (o volver al mismo LIVE tras una caída o tras reabrir la
      // app) los números salen del servidor, que es quien los guarda.
      if (info.status === "online") {
        socket.emit("getSessionSummary", (summary) => {
          const t = summary?.totals;
          if (!t) return;
          setLiveStats((prev) => ({
            ...prev,
            likes: t.likes ?? prev.likes,
            comments: t.comments ?? prev.comments,
            followers: t.followers ?? prev.followers,
            shares: t.shares ?? prev.shares,
            gifts: t.gifts ?? prev.gifts,
            viewers: t.viewers || prev.viewers,
          }));
        });
      }
      // Si el servidor se está conectando solo, muestra con qué usuario
      // (sin pisar lo que la persona esté escribiendo).
      if (info.username) setUsername((prev) => (prev.trim() ? prev : info.username));
    });

    return () => {
      socket.off("like");
      socket.off("chat");
      socket.off("follow");
      socket.off("share");
      socket.off("gift");
      socket.off("memberJoin");
      socket.off("roomUser");
      socket.off("status");
    };
  }, [handleNewEvent]);

  // Ajustes de conexión guardados en el servidor. Antes el usuario solo vivía
  // en el panel: si el servidor aún no lo tiene, se le pasa una vez para que
  // pueda conectarse sola al abrir la app.
  useEffect(() => {
    const load = () => {
      socket.emit("getTikTokSettings", (settings) => {
        if (!settings) return;
        setAutoConnectState(settings.autoConnect !== false);
        if (settings.username) {
          setUsername(settings.username);
          return;
        }
        const local = (localStorage.getItem(USERNAME_KEY) || "").trim();
        if (!local) return;
        socket.emit("updateTikTokSettings", { username: local });
        if (settings.autoConnect !== false) socket.emit("connectToTikTok", local);
      });
    };
    if (socket.connected) load();
    socket.on("connect", load);
    return () => socket.off("connect", load);
  }, []);

  const setAutoConnect = useCallback((value) => {
    setAutoConnectState(value);
    socket.timeout(5000).emit("updateTikTokSettings", { autoConnect: value }, (err, res) => {
      if (!err && res?.ok) {
        avisar("Guardado", "ok");
        return;
      }
      setAutoConnectState(!value);
      // Si el servidor contestó con un error, ya lo mostró en pantalla.
      if (err) avisar("No se pudo guardar: StreamSync no responde.", "error");
    });
  }, []);

  // Periodically fetch top donors
  useEffect(() => {
    if (status !== "online") return;

    const fetchDonors = () => {
      socket.emit("getTopDonors", (donors) => {
        if (Array.isArray(donors)) setTopDonors(donors);
      });
    };

    fetchDonors();
    const interval = setInterval(fetchDonors, 10000);
    return () => clearInterval(interval);
  }, [status]);

  const connectToTikTok = useCallback(() => {
    if (!username.trim()) return;

    localStorage.setItem(USERNAME_KEY, username.trim());
    // El servidor cierra la conexión anterior y guarda el usuario.

    // Reset state
    setEvents({
      follows: [],
      likes: [],
      gifts: [],
      shares: [],
      chats: [],
      memberJoins: [],
    });
    setLiveStats({
      likes: 0,
      comments: 0,
      followers: 0,
      shares: 0,
      gifts: 0,
      viewers: 0,
    });
    setTopDonors([]);

    socket.emit("connectToTikTok", username.trim());
  }, [username]);

  const disconnectFromTikTok = useCallback(() => {
    socket.emit("disconnectFromTikTok");
    setStatusInfo({ status: "offline" });
    setEvents({
      follows: [],
      likes: [],
      gifts: [],
      shares: [],
      chats: [],
      memberJoins: [],
    });
    setLiveStats({
      likes: 0,
      comments: 0,
      followers: 0,
      shares: 0,
      gifts: 0,
      viewers: 0,
    });
    setTopDonors([]);
  }, []);

  return {
    username,
    setUsername,
    events,
    liveStats,
    status,
    statusInfo,
    autoConnect,
    setAutoConnect,
    topDonors,
    connectToTikTok,
    disconnectFromTikTok,
  };
}
