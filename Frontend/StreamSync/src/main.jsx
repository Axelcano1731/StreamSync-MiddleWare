import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import './index.css';
import { installBackendKey } from './services/backend';

// Antes de nada: las peticiones al servidor llevan la clave del panel.
installBackendKey();

// Montaje principal de la aplicación
ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
