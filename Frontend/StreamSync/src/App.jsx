// App.jsx
import React, { useState } from "react";
import "./App.css";
import { useTikTokEvents } from "./hooks/useTikTokEvents";
import { useSpeech } from "./hooks/useSpeech";
import Sidebar from "./components/Sidebar";
import TopBar from "./components/TopBar";
import StatsPanel from "./components/StatsPanel";
import InteractionsPanel from "./components/InteractionsPanel";
import ConnectPanel from "./components/ConnectPanel";
import AlertsPanel from "./components/AlertsPanel";
import EntrancesPanel from "./components/EntrancesPanel";
import EventLog from "./components/EventLog";
import OverlayPanel from "./components/OverlayPanel";
import SpotifyPanel from "./components/SpotifyPanel";
import AutomationPanel from "./components/AutomationPanel";
import MinecraftPanel from "./components/MinecraftPanel";
import GamesPanel from "./components/GamesPanel";
import GiftMenuPanel from "./components/GiftMenuPanel";
import { VoiceSettings } from "./components/VoiceSettings";
import WordlePanel from "./components/WordlePanel";
import ChatPanel from "./components/ChatPanel";
import KickPanel from "./components/KickPanel";
import StickerSoundsPanel from "./components/StickerSoundsPanel";
import SimulatorPanel from "./components/SimulatorPanel";
import BotonesPanel from "./components/BotonesPanel";
import MisAlertasPanel from "./components/MisAlertasPanel";
import PrepararPanel from "./components/PrepararPanel";
import MisLivesPanel from "./components/MisLivesPanel";
import { StickerSoundsProvider } from "./context/StickerSoundsContext";
import Avisos from "./components/Avisos";

const PAGE_TITLES = {
  preparar: "Preparar directo",
  dashboard: "Dashboard",
  misLives: "Mis LIVE",
  simulator: "Simulador",
  botones: "Botones para el celular / Stream Deck",
  misAlertas: "Mis alertas",
  kick: "Kick",
  chat: "Chat unido",
  stickers: "Sonidos de Stickers",
  alerts: "Alertas",
  entrances: "Entradas de Superfans",
  events: "Log de Eventos",
  overlay: "Overlays",
  automation: "Automatización",
  minecraft: "Minecraft",
  games: "Juegos (Webhooks)",
  giftMenu: "Menú de Regalos",
  spotify: "Spotify",
  wordle: "StreamWordle",
  settings: "Configuración",
};

function App() {
  // Lo primero que se ve: «Preparar directo».
  const [currentPage, setCurrentPage] = useState("preparar");

  const {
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
  } = useTikTokEvents();

  const {
    voices,
    selectedVoice,
    setSelectedVoice,
    enabled: ttsEnabled,
    toggleEnabled: toggleTTS,
    salud: vozSalud,
    probarVoz,
  } = useSpeech();

  const isLiveConnected = status === "online" || status === "reconnecting";

  const renderConnectGate = () => (
    <div
      className="main-content"
      style={{ display: "flex", alignItems: "center", justifyContent: "center" }}
    >
      <ConnectPanel
        username={username}
        setUsername={setUsername}
        connectToTikTok={connectToTikTok}
        disconnectFromTikTok={disconnectFromTikTok}
        statusInfo={statusInfo}
        autoConnect={autoConnect}
        setAutoConnect={setAutoConnect}
      />
    </div>
  );

  const renderPage = () => {
    switch (currentPage) {
      case "preparar":
        return (
          <div className="main-content">
            <PrepararPanel
              status={status}
              voz={{ enabled: ttsEnabled, toggleEnabled: toggleTTS, salud: vozSalud, probarVoz, selectedVoice }}
              onNavigate={setCurrentPage}
            />
          </div>
        );

      case "misLives":
        return (
          <div className="main-content">
            <MisLivesPanel />
          </div>
        );

      case "dashboard":
        if (!isLiveConnected) return renderConnectGate();
        return (
          <div className="main-content page-enter">
            <StatsPanel liveStats={liveStats} />
            <InteractionsPanel events={events} topDonors={topDonors} />
          </div>
        );

      case "chat":
        // El chat unido también muestra Twitch aunque TikTok no esté conectado.
        return (
          <div className="main-content">
            <ChatPanel events={events} tiktokConectado={isLiveConnected} />
          </div>
        );

      case "stickers":
        return (
          <div className="main-content">
            <StickerSoundsPanel />
          </div>
        );

      case "alerts":
        return (
          <div className="main-content">
            <AlertsPanel />
          </div>
        );

      case "entrances":
        return (
          <div className="main-content">
            <EntrancesPanel />
          </div>
        );

      case "events":
        if (!isLiveConnected) return renderConnectGate();
        return (
          <div className="main-content">
            <EventLog events={events} />
          </div>
        );

      case "overlay":
        return (
          <div className="main-content">
            <OverlayPanel />
          </div>
        );

      case "automation":
        return (
          <div className="main-content">
            <AutomationPanel />
          </div>
        );

      case "simulator":
        return (
          <div className="main-content">
            <SimulatorPanel status={status} />
          </div>
        );

      case "misAlertas":
        return (
          <div className="main-content">
            <MisAlertasPanel />
          </div>
        );

      case "botones":
        return (
          <div className="main-content">
            <BotonesPanel />
          </div>
        );

      case "minecraft":
        return (
          <div className="main-content">
            <MinecraftPanel />
          </div>
        );

      case "games":
        return (
          <div className="main-content">
            <GamesPanel />
          </div>
        );

      case "giftMenu":
        return (
          <div className="main-content">
            <GiftMenuPanel />
          </div>
        );

      case "spotify":
        return (
          <div className="main-content">
            <SpotifyPanel />
          </div>
        );

      case "wordle":
        return (
          <div className="main-content">
            <WordlePanel />
          </div>
        );

      // Kick NO pasa por renderConnectGate: es independiente de TikTok y debe
      // poder conectarse con TikTok ya en directo (que es el caso normal).
      case "kick":
        return (
          <div className="main-content">
            <KickPanel />
          </div>
        );

      case "settings":
        return (
          <div className="main-content">
            <div className="page-enter">
              <div className="panel">
                <div className="panel-header">
                  <div>
                    <div className="panel-title">⚙️ Configuración General</div>
                    <div className="panel-subtitle">
                      Ajustes de la aplicación
                    </div>
                  </div>
                </div>

                <VoiceSettings
                  voices={voices}
                  selectedVoice={selectedVoice}
                  onVoiceSelect={setSelectedVoice}
                  isMuted={!ttsEnabled}
                  onToggleMute={toggleTTS}
                />
              </div>
            </div>
          </div>
        );

      default:
        return null;
    }
  };

  return (
    <StickerSoundsProvider>
      <div className="app-container">
        <Sidebar currentPage={currentPage} onNavigate={setCurrentPage} />
        <div className="app-body">
          <TopBar
            status={status}
            username={username}
            disconnectFromTikTok={disconnectFromTikTok}
            pageTitle={PAGE_TITLES[currentPage] || "StreamSync"}
          />
          {renderPage()}
        </div>
        <Avisos />
      </div>
    </StickerSoundsProvider>
  );
}

export default App;
