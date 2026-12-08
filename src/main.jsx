import React, { useEffect, useState } from "react";
import ReactDOM from "react-dom/client";
import StorogramTheater from "./StorogramTheater";
import StorogramLibrary from "./StorogramLibrary";
import "./index.css";

function App() {
  const [library, setLibrary] = useState(null);

  useEffect(() => {
    const openLibrary = (event) => setLibrary(event.detail ?? { photos: [], plan: {} });
    window.addEventListener("storogram:open-library", openLibrary);
    return () => window.removeEventListener("storogram:open-library", openLibrary);
  }, []);

  if (library) {
    return <StorogramLibrary photos={library.photos} plan={library.plan} onBack={() => setLibrary(null)} />;
  }
  return <StorogramTheater />;
}

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode><App /></React.StrictMode>
);
