import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["favicon.svg", "robots.txt", "apple-touch-icon.png"],
      manifest: {
        name: "PesoVivo — Pesagem de bovinos por imagem",
        short_name: "PesoVivo",
        lang: "pt-BR",
        description: "Estimativa do peso vivo de bovinos por foto, com o celular em ponto fixo.",
        theme_color: "#2e7d32",
        background_color: "#f1f8e9",
        display: "standalone",
        scope: "/",
        start_url: "/",
        icons: [
          { src: "pwa-192.png", sizes: "192x192", type: "image/png", purpose: "any maskable" },
          { src: "pwa-512.png", sizes: "512x512", type: "image/png", purpose: "any maskable" },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,ico,png,svg,woff2}"],
        // A tela de login e a API nunca saem do cache: precisam do servidor.
        // O Painel (gráficos, ~400 KB) não fica guardado no celular: só é
        // baixado quando aberto, e ele precisa da internet de qualquer forma.
        globIgnores: ["**/login.html", "**/assets/Painel-*.js"],
        navigateFallbackDenylist: [/^\/login\.html/, /^\/api\//, /^\/photos\//],
        // Fotos NÃO ficam guardadas no celular: cada uma tem centenas de KB e
        // antes o cache podia passar de 100 MB. Só respostas pequenas da API
        // ficam (para abrir sem internet), poucas e por pouco tempo.
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.startsWith("/api/") && !url.pathname.startsWith("/api/photos/"),
            handler: "NetworkFirst",
            options: {
              cacheName: "api-cache-v2",
              expiration: { maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 * 2, purgeOnQuotaError: true },
              networkTimeoutSeconds: 10,
            },
          },
        ],
      },
    }),
  ],
  server: {
    port: 5173,
    host: true,
  },
  build: {
    // Alvo mais antigo para abrir também em Android/Chrome desatualizado.
    target: ["es2019", "chrome79", "safari13"],
    minify: "esbuild",
  },
});