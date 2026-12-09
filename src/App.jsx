import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import HomeScreen from "./HomeScreen";
import StorogramTheater from "./StorogramTheater";
import StorogramLibrary from "./StorogramLibrary";

export default function App() {
  const [library, setLibrary] = useState(null);
  const [view, setView] = useState("home");
  const [task, setTask] = useState(null);
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    let mounted = true;
    invoke("load_library").then((saved) => {
      if (mounted && saved) setLibrary(saved);
    }).catch((error) => {
      console.error("Could not load the saved STOROGRAM library:", error);
    }).finally(() => {
      if (mounted) setBusy(false);
    });

    const openLibrary = (event) => {
      const detail = event.detail ?? {};
      if (detail.plan) setLibrary(detail.plan);
      setView("library");
    };
    const updateLibrary = (event) => {
      const plan = event.detail?.plan;
      if (plan) setLibrary(plan);
    };
    window.addEventListener("storogram:open-library", openLibrary);
    window.addEventListener("storogram:library-updated", updateLibrary);
    return () => {
      mounted = false;
      window.removeEventListener("storogram:open-library", openLibrary);
      window.removeEventListener("storogram:library-updated", updateLibrary);
    };
  }, []);

  const startImport = useCallback(() => {
    setTask({ mode: "import" });
    setView("theater");
  }, []);

  const startRescan = useCallback(() => {
    const folderPath = library?._settings?.backup_destination || library?.source_root;
    if (!folderPath) {
      startImport();
      return;
    }
    setTask({ mode: "rescan", folderPath });
    setView("theater");
  }, [library, startImport]);

  const saveBackupDestination = useCallback(async (destination) => {
    const saved = await invoke("set_backup_destination", { destination });
    setLibrary(saved);
  }, []);

  if (view === "library" && library) {
    return <StorogramLibrary
      key="persistent-library"
      photos={[]}
      plan={library}
      onBack={() => setView("home")}
      onPlanChange={setLibrary}
    />;
  }

  if (view === "theater") {
    return <StorogramTheater
      mode={task?.mode || "import"}
      initialFolder={task?.folderPath || ""}
      defaultBackupDestination={library?._settings?.backup_destination || ""}
      onBack={() => setView("home")}
    />;
  }

  return <HomeScreen
    library={library}
    busy={busy}
    onOpenLibrary={() => setView("library")}
    onImport={startImport}
    onRescan={startRescan}
    onSetBackupDestination={saveBackupDestination}
  />;
}
