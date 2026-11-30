import { lazy, Suspense, useEffect, useRef, useState } from "react";
import Layout from "./components/Layout";
import Toaster from "./components/Toaster";
import NaMao from "./pages/NaMao";

// Só a tela de pesar na mão vem no carregamento inicial. As outras (o Painel
// traz a biblioteca de gráficos, que é pesada) só são baixadas quando abertas:
// o app abre mais rápido e gasta menos memória em celular simples.
const Passagem = lazy(() => import("./pages/Passagem"));
const NovaColeta = lazy(() => import("./pages/NovaColeta"));
const Painel = lazy(() => import("./pages/Painel"));
const Animais = lazy(() => import("./pages/Animais"));
const Pontos = lazy(() => import("./pages/Pontos"));
const Ajustes = lazy(() => import("./pages/Ajustes"));
const Modelo = lazy(() => import("./pages/Modelo"));
import { APP_NAME } from "./lib/brand";
import { unsavedWork, setUnsavedWork } from "./lib/navGuard";
import { localSettings } from "./lib/queue";

const PAGES: Record<string, { title: string; render: () => JSX.Element }> = {
  "/passagem": { title: "Pesar no corredor", render: () => <Passagem /> },
  "/na-mao": { title: "Pesar na mão", render: () => <NaMao /> },
  "/coletar": { title: "Coletar com balança", render: () => <NovaColeta /> },
  "/painel": { title: "Painel", render: () => <Painel /> },
  "/animais": { title: "Animais", render: () => <Animais /> },
  "/pontos": { title: "Pontos de captura", render: () => <Pontos /> },
  "/ajustes": { title: "Ajustes", render: () => <Ajustes /> },
  "/modelo": { title: "Modelo e estimativa", render: () => <Modelo /> },
};

/** Sem endereço (ou "#/"), o app abre direto no último modo de pesar usado. */
function currentRoute(): string {
  const hash = window.location.hash.replace(/^#/, "");
  return PAGES[hash] ? hash : `/${localSettings.weighMode}`;
}

export default function App() {
  const [route, setRoute] = useState<string>(currentRoute());
  const lastRoute = useRef(route);
  const firstRender = useRef(true);

  useEffect(() => {
    const onHash = () => {
      const next = currentRoute();
      if (next === lastRoute.current) return;
      const pending = unsavedWork();
      if (pending && !window.confirm(`${pending}\n\nSair mesmo assim?`)) {
        // Volta o endereço sem trocar de tela.
        window.history.replaceState(null, "", `#${lastRoute.current}`);
        return;
      }
      setUnsavedWork(null);
      lastRoute.current = next;
      setRoute(next);
      window.scrollTo({ top: 0 });
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // Título da aba + foco no título da tela ao navegar (leitores de tela).
  useEffect(() => {
    document.title = `${PAGES[route].title} · ${APP_NAME}`;
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    const h1 = document.querySelector<HTMLElement>("[data-page-title]");
    h1?.focus();
  }, [route]);

  return (
    <Layout route={route}>
      <Suspense fallback={<p role="status" style={{ padding: 16 }}>Abrindo…</p>}>
        {PAGES[route].render()}
      </Suspense>
      <Toaster />
    </Layout>
  );
}
