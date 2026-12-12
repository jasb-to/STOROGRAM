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

    const openLibrary = async () => {
      // Load the persistent, merged library only after the user explicitly
      // chooses "View Library" on the completed scan screen.
      try {
        const saved = await invoke("load_library");
        if (mounted && saved) setLibrary(saved);
      } catch (error) {
        console.error("Could not open the saved STOROGRAM library:", error);
      }
      if (mounted) setView("library");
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
