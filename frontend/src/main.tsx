import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles/index.css";
import { registerSW } from "virtual:pwa-register";

registerSW({ immediate: true });

// Apaga caches antigos que guardavam fotos no celular (podiam ocupar 100 MB+).
if ("caches" in window) {
  for (const name of ["photos-cache", "api-cache"]) void caches.delete(name).catch(() => undefined);
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);