// hooks/useSpeech.js
//
// Lector de chat (TTS) con voces neuronales. En vez de usar la Web Speech API
// del navegador (que en Electron/Windows solo expone voces SAPI robóticas),
// pide el audio MP3 al backend (/api/tts) generado con el motor neuronal de
// Microsoft Edge y lo reproduce con un elemento <audio>.
import { useState, useEffect, useCallback, useRef } from "react";
import socket from "../services/socketService";
import { avisar } from "../services/avisos";
import { vozInicial, elegirVoz, cargarVoces } from "../services/voces";

const params = new URLSearchParams(window.location.search);
const backendPort = params.get("backendPort") || "3000";
const BACKEND_URL = `http://localhost:${backendPort}`;

const STORAGE_KEY = "streamsync.ttsVoice";

function vozGuardada() {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}
const MAX_QUEUE = 20;

export const useSpeech = () => {
  const [voices, setVoices] = useState([]);
  // Se puede hablar desde el primer momento (con la voz guardada o Dalia),
  // aunque la lista de voces todavía no haya llegado.
  const [selectedVoice, setSelectedVoiceState] = useState(() => vozInicial(vozGuardada()));
  const [enabled, setEnabled] = useState(true);
  // ¿Está funcionando? Para «Preparar directo» y para avisar en pantalla.
  //   estado: "sin-probar" | "ok" | "mal"
  const [salud, setSalud] = useState({ estado: "sin-probar", mensaje: null, listaCargada: false });
  const fallandoRef = useRef(false);

  const queueRef = useRef([]);
  const isSpeakingRef = useRef(false);
  const audioRef = useRef(null);
  // Sube cada vez que se corta la voz: si un audio que se estaba pidiendo
  // llega después, ya no suena.
  const genRef = useRef(0);
  // Refs espejo para leer el estado actual dentro de la cola sin recrear callbacks.
  const selectedVoiceRef = useRef(selectedVoice);
  const enabledRef = useRef(true);

  useEffect(() => {
    selectedVoiceRef.current = selectedVoice;
  }, [selectedVoice]);
  useEffect(() => {
    enabledRef.current = enabled;
  }, [enabled]);

  const setSelectedVoice = useCallback((voice) => {
    setSelectedVoiceState(voice);
    if (voice?.shortName) {
      try {
        localStorage.setItem(STORAGE_KEY, voice.shortName);
      } catch {
        /* localStorage no disponible */
      }
    }
  }, []);

  // Cargar la lista de voces. Si no llega (sin internet al abrir la app), se
  // avisa una vez y se vuelve a pedir sola; mientras, la voz habla igual.
  useEffect(() => {
    return cargarVoces({
      pedir: () =>
        fetch(`${BACKEND_URL}/api/tts/voices`).then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.json();
        }),
      alCargar: (list) => {
        setVoices(list);
        setSelectedVoiceState((actual) => {
          const enLista = actual && list.find((v) => v.shortName === actual.shortName);
          return enLista || elegirVoz(list, vozGuardada()) || actual;
        });
        setSalud((s) => ({ ...s, listaCargada: true }));
      },
      alFallar: (err, intento) => {
        console.error("[tts] No se pudieron cargar las voces:", err);
        if (intento === 1) {
          avisar(
            "No llegó la lista de voces (¿sin internet?). La voz lee igual con la voz elegida y la lista se vuelve a pedir sola.",
            "warn",
            "voces-lista"
          );
        }
      },
    });
  }, []);

  const stopCurrent = useCallback(() => {
    genRef.current++;
    const audio = audioRef.current;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      if (audio.src) URL.revokeObjectURL(audio.src);
      audioRef.current = null;
    }
    isSpeakingRef.current = false;
  }, []);

  // Procesa la cola: pide el audio al backend y lo reproduce.
  const playNext = useCallback(async () => {
    if (isSpeakingRef.current || !enabledRef.current) return;
    const voice = selectedVoiceRef.current;
    if (!voice) return; // aún no hay voz; se reintenta al cargar/encolar

    const next = queueRef.current.shift();
    if (!next) return;

    isSpeakingRef.current = true;
    const gen = genRef.current;
    try {
      const res = await fetch(`${BACKEND_URL}/api/tts/speak`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: next.text,
          voice: voice.shortName,
          rate: next.rate ?? 1,
          pitch: next.pitch ?? 1,
        }),
      });
      if (!res.ok) {
        const err = new Error(`HTTP ${res.status}`);
        err.voz = "generar";
        throw err;
      }

      const blob = await res.blob();
      if (gen !== genRef.current) return; // se calló mientras llegaba el audio
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.volume = next.volume ?? 0.8;
      audioRef.current = audio;

      const done = () => {
        URL.revokeObjectURL(url);
        if (audioRef.current === audio) audioRef.current = null;
        isSpeakingRef.current = false;
        playNext();
      };
      audio.onended = done;
      audio.onerror = done;
      try {
        await audio.play();
      } catch (err) {
        err.voz = "sonar";
        throw err;
      }
      if (fallandoRef.current) avisar("La voz volvió a funcionar.", "ok", "voz-error");
      fallandoRef.current = false;
      setSalud((s) => (s.estado === "ok" ? s : { ...s, estado: "ok", mensaje: null }));
    } catch (err) {
      if (gen !== genRef.current) return;
      console.error("[tts] Error reproduciendo:", err);
      // En pantalla, no solo en la consola (un solo aviso, se reemplaza).
      const mensaje =
        err.voz === "generar"
          ? "La voz no pudo leer un mensaje: el servicio de voz no respondió (revisa tu internet). Sigue intentando con los mensajes nuevos."
          : err.voz === "sonar"
            ? "La voz no pudo sonar: revisa la salida de audio de Windows."
            : "La voz no pudo leer un mensaje: StreamSync no respondió. Sigue intentando con los mensajes nuevos.";
      fallandoRef.current = true;
      avisar(mensaje, "error", "voz-error");
      setSalud((s) => ({ ...s, estado: "mal", mensaje }));
      isSpeakingRef.current = false;
      playNext(); // no quedarse atascado por un fallo puntual
    }
  }, []);

  const enqueue = useCallback(
    (item) => {
      if (!enabledRef.current || !item?.text?.trim()) return;
      if (item.priority > 0) queueRef.current.unshift(item);
      else queueRef.current.push(item);
      if (queueRef.current.length > MAX_QUEUE) {
        queueRef.current = queueRef.current.slice(0, MAX_QUEUE);
      }
      playNext();
    },
    [playNext]
  );

  // Escuchar eventos TTS emitidos por el backend.
  useEffect(() => {
    const handleTTS = (ttsEvent) => enqueue(ttsEvent);
    socket.on("tts", handleTTS);
    return () => socket.off("tts", handleTTS);
  }, [enqueue]);

  // Botón del celular / Stream Deck: «callar la voz» (ahora y lo que faltaba).
  useEffect(() => {
    const handleControl = (orden) => {
      if (orden?.accion === "callar") {
        queueRef.current = [];
        stopCurrent();
      }
    };
    socket.on("controlVoz", handleControl);
    return () => socket.off("controlVoz", handleControl);
  }, [stopCurrent]);

  // Arrancar la cola en cuanto haya una voz seleccionada (p. ej. tras cargarlas).
  useEffect(() => {
    if (selectedVoice) playNext();
  }, [selectedVoice, playNext]);

  const speak = useCallback(
    (text) => {
      enqueue({ text, priority: 0, rate: 1, pitch: 1, volume: 0.8 });
    },
    [enqueue]
  );

  const skip = useCallback(() => {
    stopCurrent();
    playNext();
  }, [stopCurrent, playNext]);

  const clearQueue = useCallback(() => {
    queueRef.current = [];
    stopCurrent();
  }, [stopCurrent]);

  const toggleEnabled = useCallback(() => {
    setEnabled((prev) => {
      const nextEnabled = !prev;
      enabledRef.current = nextEnabled;
      if (!nextEnabled) {
        queueRef.current = [];
        stopCurrent();
      }
      return nextEnabled;
    });
  }, [stopCurrent]);

  // Botón «Probar voz» de «Preparar directo».
  const probarVoz = useCallback(() => {
    enqueue({ text: "Prueba de voz de StreamSync.", priority: 1, rate: 1, pitch: 1, volume: 0.8 });
  }, [enqueue]);

  return {
    voices,
    selectedVoice,
    setSelectedVoice,
    enabled,
    toggleEnabled,
    salud,
    probarVoz,
    speak,
    skip,
    clearQueue,
    queueLength: queueRef.current.length,
  };
};
