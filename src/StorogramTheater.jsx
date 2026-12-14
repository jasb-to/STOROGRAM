import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from "framer-motion";
import { Images, Sparkles, ShieldCheck, FolderHeart, Star, Trash2, ChevronRight, RotateCcw, FolderOpen, HardDrive, Image as ImageIcon, LoaderCircle, AlertCircle } from "lucide-react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import DeclutterCelebration from "./DeclutterCelebration";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

const definitions = [
  { id: "year", title: "Your Photo Years", subtitle: "Memories by capture date", Icon: FolderHeart, tone: "blue" },
  { id: "unknown_date", title: "Unknown Date", subtitle: "Photos without a reliable date", Icon: FolderOpen, tone: "grey" },
  { id: "best", title: "Best Shots", subtitle: "Standout burst moments", Icon: Star, tone: "yellow" },
  { id: "screenshots", title: "Screenshots", subtitle: "Screen captures found", Icon: ImageIcon, tone: "green" },
  { id: "duplicates", title: "Duplicates", subtitle: "Similar photos to review", Icon: Trash2, tone: "grey" }
];
const spring = { type: "spring", stiffness: 100, damping: 17, mass: 0.85 };
const BATCH_SIZE = 8;
const BATCH_INTERVAL_MS = 80;
const priority = { year: 1, best: 2, unknown_date: 2, screenshots: 3, duplicates: 4 };

function makePhotoList(plan) {
  const buckets = plan?.buckets ?? {};
  const byPath = new Map();
  const add = (paths, bucket, year = null) => {
    (Array.isArray(paths) ? paths : []).forEach((path) => {
      if (typeof path !== "string" || !path) return;
      const previous = byPath.get(path);
      if (!previous || priority[bucket] > priority[previous.bucket]) byPath.set(path, { path, bucket, year });
    });
  };
  Object.entries(buckets.years ?? {}).forEach(([year, paths]) => add(paths, "year", year));
  add(buckets.best_shots, "best");
  add(buckets.screenshots, "screenshots");
  add(buckets.duplicates, "duplicates");
  add(buckets.unknown_date, "unknown_date");
  return Array.from(byPath.values()).map((photo, index) => ({
    ...photo, id: photo.path, src: convertFileSrc(photo.path),
    tilt: ((index * 17) % 13) - 6, left: 6 + ((index * 29) % 84), top: 12 + ((index * 19) % 66)
  }));
}

function Photo({ photo, compact = false, reducedMotion }) {
  return (
    <motion.div layoutId={"memory-" + photo.id} layout transition={reducedMotion ? { duration: 0 } : spring}
      className={compact ? "h-10 w-10 shrink-0 overflow-hidden rounded-lg border-2 border-white shadow-md sm:h-11 sm:w-11" : "absolute h-[76px] w-[94px] overflow-hidden rounded-xl border-[3px] border-white bg-white shadow-[0_8px_18px_rgba(40,48,60,.17)] sm:h-[92px] sm:w-[116px] md:h-[104px] md:w-[132px]"}
      style={!compact ? { left: photo.left + "%", top: photo.top + "%", rotate: photo.tilt } : undefined}>
      <img src={photo.src} alt="" draggable="false" loading="eager" decoding="async" className="h-full w-full select-none object-cover" />
    </motion.div>
  );
}

function Tray({ definition, items, active, reducedMotion }) {
  const Icon = definition.Icon;
  return (
    <motion.section animate={{ scale: active && !reducedMotion ? 1.025 : 1, boxShadow: active ? "0 0 0 3px rgba(255,255,255,.95), 0 0 32px rgba(126,164,126,.35), 0 14px 30px rgba(40,50,60,.08)" : "0 12px 28px rgba(43,48,58,.07), inset 0 1px 0 rgba(255,255,255,.85)" }}
      transition={spring} className={"tray-" + definition.tone + " min-w-0 rounded-3xl border border-white/80 p-3 sm:p-4"}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="tray-icon flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl sm:h-10 sm:w-10"><Icon size={19} /></div>
          <div className="min-w-0"><h3 className="truncate text-xs font-extrabold text-[#353943] sm:text-sm">{definition.title}</h3><p className="hidden truncate text-[10px] font-semibold text-[#858B95] sm:block">{definition.subtitle}</p></div>
        </div>
        <motion.span key={items.length} initial={reducedMotion ? false : { y: -7, opacity: 0.3, scale: 0.8 }} animate={{ y: 0, opacity: 1, scale: 1 }} transition={{ type: "spring", stiffness: 220, damping: 14 }} className="text-xl font-black tabular-nums text-[#424852] sm:text-2xl">{items.length.toLocaleString()}</motion.span>
      </div>
      <div className="mt-3 flex min-h-12 items-center gap-1.5 overflow-hidden rounded-2xl border border-white/65 bg-white/40 p-1.5">
        <AnimatePresence initial={false}>{items.slice(-4).map((photo) => <Photo key={photo.id} photo={photo} compact reducedMotion={reducedMotion} />)}</AnimatePresence>
        <span className="ml-1 whitespace-nowrap text-[10px] font-bold text-[#858B95]">{items.length ? "Memories collected" : "Waiting for memories…"}</span>
      </div>
    </motion.section>
  );
}

export default function StorogramTheater({ mode = "import", initialFolder = "", defaultBackupDestination = "", onBack }) {
  const reducedMotion = useReducedMotion();
  const [pendingPhotos, setPendingPhotos] = useState([]);
  const [sortedIds, setSortedIds] = useState([]);
  const [activeBucket, setActiveBucket] = useState(null);
  const [phase, setPhase] = useState("idle");
  const [scan, setScan] = useState({ processed: 0, total: 0, percent: 0 });
  const [error, setError] = useState("");
  const [folderName, setFolderName] = useState("");
  const [selectedSource, setSelectedSource] = useState(mode === "rescan" ? initialFolder : "");
  const [selectedDestination, setSelectedDestination] = useState(defaultBackupDestination || (mode === "rescan" ? initialFolder : ""));
  const [planSummary, setPlanSummary] = useState(null);
  const [analysisPlan, setAnalysisPlan] = useState(null);
  const [currentScanTotal, setCurrentScanTotal] = useState(0);
  const [organizingBackup, setOrganizingBackup] = useState(false);
  const [organizeError, setOrganizeError] = useState("");
  const [organizeProgress, setOrganizeProgress] = useState(null);
  const [runKey, setRunKey] = useState(0);
  const sorted = useMemo(() => new Set(sortedIds), [sortedIds]);
  const unsorted = useMemo(() => pendingPhotos.filter((photo) => !sorted.has(photo.id)), [pendingPhotos, sorted]);
  const progress = pendingPhotos.length ? Math.round(sortedIds.length / pendingPhotos.length * 100) : Math.round(scan.percent || 0);
  const bucketItems = useMemo(() => {
    const result = Object.fromEntries(definitions.map((item) => [item.id, []]));
    pendingPhotos.forEach((photo) => { if (sorted.has(photo.id) && result[photo.bucket]) result[photo.bucket].push(photo); });
    return result;
  }, [pendingPhotos, sorted]);
  const yearDefinition = { ...definitions[0], title: planSummary?.yearLabels?.length ? planSummary.yearLabels.join(", ") : "Your Photo Years" };

  useEffect(() => {
    let unlistenProgress, unlistenComplete, unlistenError, mounted = true;
    (async () => {
      try {
        unlistenProgress = await listen("progress_update", (event) => {
          if (!mounted) return;
          const data = event.payload ?? {};
          if (data.stage === "organize_backup") {
            setOrganizeProgress(data);
            return;
          }
          if (data.type === "progress" || data.type === "start") {
            setPhase("scanning");
            setScan((old) => ({ processed: data.processed ?? 0, total: data.total ?? old.total, percent: data.percent ?? 0, stage: data.stage ?? (data.type === "start" ? "analysing" : old.stage) }));
          }
        });
        unlistenComplete = await listen("analysis_complete", (event) => {
          if (!mounted) return;
          const plan = event.payload ?? {};
          // analysis_complete is the current run's sort_plan.json only.
          // Do not read or merge library.json into the Sorting Theater.
          setAnalysisPlan(plan);
          const photos = makePhotoList(plan);
          const scanTotal = Number(plan.current_scan_total ?? plan.total_found ?? plan.total_processed ?? photos.length);
          const processedTotal = Number(plan.current_scan_processed ?? plan.total_processed ?? photos.length);
          setCurrentScanTotal(scanTotal);
          setPendingPhotos(photos);
          setSortedIds([]);
          setPlanSummary({ totalFound: scanTotal, totalProcessed: processedTotal, failed: plan.failed_count ?? 0, years: Object.keys(plan.buckets?.years ?? {}).length, yearLabels: Object.keys(plan.buckets?.years ?? {}).sort() });
          setScan({ processed: scanTotal, total: scanTotal, percent: 100 });
          setPhase(photos.length ? "sorting" : "complete");
          setRunKey((value) => value + 1);
        });
        unlistenError = await listen("analysis_error", (event) => {
          if (!mounted) return;
          setError(event.payload?.message ?? "The photo analysis could not be completed.");
          setPhase("error");
        });
      } catch {
        if (mounted) { setError("Open STOROGRAM as its Tauri desktop app to scan a local folder."); setPhase("error"); }
      }
    })();
    return () => { mounted = false; unlistenProgress?.(); unlistenComplete?.(); unlistenError?.(); };
  }, []);

  useEffect(() => {
    if (phase !== "sorting" || !pendingPhotos.length) return undefined;
    const timer = window.setInterval(() => {
      setSortedIds((current) => {
        if (current.length >= pendingPhotos.length) return current;
        const batch = pendingPhotos.slice(current.length, current.length + BATCH_SIZE);
        return current.concat(batch.map((photo) => photo.id));
      });
    }, reducedMotion ? 0 : BATCH_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [phase, pendingPhotos, reducedMotion, runKey]);

  useEffect(() => {
    if (phase !== "sorting" || !sortedIds.length) return;
    const latestPhoto = pendingPhotos[sortedIds.length - 1];
    setActiveBucket(latestPhoto?.bucket ?? null);
  }, [phase, sortedIds, pendingPhotos]);

  useEffect(() => {
    if (phase !== "sorting" || sortedIds.length !== pendingPhotos.length || !pendingPhotos.length) return undefined;
    const timer = window.setTimeout(() => { setActiveBucket(null); setPhase("complete"); }, reducedMotion ? 0 : 850);
    return () => window.clearTimeout(timer);
  }, [sortedIds, pendingPhotos.length, phase, reducedMotion]);

  const chooseSourceFolder = useCallback(async () => {
    setError("");
    try {
      const selected = await openDialog({ directory: true, multiple: false, title: "Step 1 — Choose the folder that ALREADY contains your photos" });
      if (selected && !Array.isArray(selected)) setSelectedSource(selected);
    } catch (pickerError) { setError("Could not open the photo folder picker: " + String(pickerError)); }
  }, []);

  const chooseBackupFolder = useCallback(async () => {
    setError("");
    try {
      const selected = await openDialog({ directory: true, multiple: false, title: "Step 2 — Choose where STOROGRAM should SAVE A COPY" });
      if (selected && !Array.isArray(selected)) setSelectedDestination(selected);
    } catch (pickerError) { setError("Could not open the backup folder picker: " + String(pickerError)); }
  }, []);

  const selectFolder = useCallback(async () => {
    setError("");
    const source = mode === "rescan" ? (initialFolder || selectedSource) : selectedSource;
    const destination = selectedDestination || defaultBackupDestination;
    if (mode !== "rescan" && !source) { setError("First choose the folder that contains your existing photos."); return; }
    if (mode !== "rescan" && !destination) { setError("Next choose where STOROGRAM should save your backup copy."); return; }
    if (mode !== "rescan" && source === destination) { setError("Please choose two different folders: one for your existing photos and another for the backup copy."); return; }
    const labelPath = mode === "rescan" ? source : destination;
    setFolderName(labelPath.split(/[\\/]/).filter(Boolean).pop() || labelPath);
    setPendingPhotos([]); setSortedIds([]); setPlanSummary(null); setAnalysisPlan(null); setCurrentScanTotal(0);
    setScan({ processed: 0, total: 0, percent: 0 }); setPhase("warming");
    try {
      if (mode === "rescan") await invoke("analyze_photos", { folderPath: source });
      else await invoke("import_and_analyze", { sourceFolder: source, destinationFolder: destination });
    } catch (invokeError) { setError(String(invokeError)); setPhase("error"); }
  }, [mode, initialFolder, defaultBackupDestination, selectedSource, selectedDestination]);

  const autoRescanStarted = useRef(false);
  useEffect(() => {
    if (mode === "rescan" && initialFolder && !autoRescanStarted.current) {
      autoRescanStarted.current = true;
      selectFolder();
    }
  }, [mode, initialFolder, selectFolder]);

  const organizeMyBackup = useCallback(async () => {
    let destination = selectedDestination || defaultBackupDestination || (mode === "rescan" ? initialFolder : "");
    if (!destination || (mode === "rescan" && !defaultBackupDestination && destination === initialFolder)) {
      try {
        const selected = await openDialog({ directory: true, multiple: false, title: "Choose a separate safe backup destination" });
        if (!selected || Array.isArray(selected)) return;
        if (selected === initialFolder) {
          setOrganizeError("Choose a different folder so your original photos remain untouched.");
          return;
        }
        destination = selected;
        setSelectedDestination(selected);
      } catch (pickerError) {
        setOrganizeError("Could not open the backup folder picker: " + String(pickerError));
        return;
      }
    }
    if (!destination) {
      setOrganizeError("Choose a backup destination before organising your photos.");
      return;
    }
    setOrganizeError("");
    setOrganizingBackup(true);
    setOrganizeProgress({ processed: 0, total: currentScanTotal, percent: 0 });
    try {
      const result = await invoke("execute_file_actions", {
        actionType: "organize_backup", destination, selectedPaths: [], tripName: ""
      });
      if (Number(result?.failed) > 0) {
        const failures = Array.isArray(result.errors) ? result.errors : [];
        const details = failures.slice(0, 20).map((item) => (item.path || "Unknown file") + ": " + (item.reason || "Could not organise")).join("\n");
        const remaining = failures.length > 20 ? "\n…plus " + (failures.length - 20) + " more. The complete list is saved in the library index." : "";
        setOrganizeError(result.failed + " photo(s) could not be organised. They remain listed for retry; no file was silently discarded.\n" + details + remaining);
        return;
      }
      window.dispatchEvent(new CustomEvent("storogram:open-library"));
    } catch (actionError) {
      setOrganizeError("Your backup was not marked complete: " + String(actionError));
    } finally {
      setOrganizingBackup(false);
      setOrganizeProgress(null);
    }
  }, [selectedDestination, defaultBackupDestination, mode, initialFolder, currentScanTotal]);

  function restartAnimation() {
    setSortedIds([]); setActiveBucket(null); setPhase(pendingPhotos.length ? "sorting" : "idle");
    setRunKey((value) => value + 1);
  }

  return (
    <main className="min-h-screen overflow-hidden bg-[#F5F5F7] px-4 pb-8 pt-5 font-nunito text-[#30333B] sm:px-7 sm:pt-8 lg:px-12">
      <div className="mx-auto flex min-h-[calc(100vh-52px)] w-full max-w-[1440px] flex-col">
        <header className="flex flex-col gap-5 border-b border-[#E8E9EC] pb-6 sm:flex-row sm:items-center sm:justify-between sm:pb-7">
          <button type="button" onClick={onBack} aria-label="Go to STOROGRAM home" title="Go to Home" className="flex items-center gap-3 rounded-2xl text-left transition hover:opacity-75 focus:outline-none focus:ring-2 focus:ring-[#78A875]"><div className="relative flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-[#78A875] shadow-soft"><Images size={24} /><Sparkles className="absolute -right-1 -top-1 text-[#E9B94F]" size={15} fill="#E9B94F" /></div><div><div className="text-lg font-black tracking-[-.7px]">STOROGRAM</div><div className="text-[10px] font-extrabold tracking-[1.7px] text-[#A2A6AE]">YOUR MEMORIES, BEAUTIFULLY SORTED</div><div className="text-[9px] font-bold text-[#78A875]">Click to go Home</div></div></button>
          <div className="flex items-center gap-2 self-start sm:self-auto">{onBack && phase !== "scanning" && phase !== "sorting" && <button type="button" onClick={onBack} className="rounded-xl border border-white bg-white px-3 py-2 text-xs font-extrabold text-[#858D95] shadow-sm">Back to Home</button>}<div className="flex items-center gap-2 rounded-full border border-[#E5E8E3] bg-white/75 px-3.5 py-2 text-[11px] font-extrabold text-[#6F9870]"><ShieldCheck size={15} /> PHOTOS STAY ON YOUR DEVICE</div></div>
        </header>

        <section className="mx-auto flex w-full max-w-4xl flex-1 flex-col pt-8 sm:pt-10">
          <div className="mb-7 text-center">
            <div className="mb-2 inline-flex items-center gap-2 rounded-full bg-white px-3.5 py-1.5 text-[10px] font-extrabold tracking-[1.2px] text-[#8A9290] shadow-sm"><span className="h-1.5 w-1.5 rounded-full bg-[#83B77D]" />{phase === "idle" ? "A LOVELY LITTLE HOME FOR YOUR PHOTOS" : phase === "warming" ? "GETTING THINGS READY" : phase === "scanning" ? "LOOKING THROUGH YOUR PHOTO FOLDER" : phase === "sorting" ? "A LITTLE MAGIC IS HAPPENING" : phase === "error" ? "LET'S TRY THAT AGAIN" : "ALL TIDIED UP"}</div>
            <h1 className="text-3xl font-black tracking-[-1.4px] text-[#30343C] sm:text-4xl md:text-[42px]">{phase === "idle" ? "Your memories, beautifully sorted." : phase === "warming" ? "Warming up your photo engine…" : phase === "scanning" ? "Getting to know your photos…" : phase === "sorting" ? "Finding every photo a home…" : phase === "error" ? "We hit a little snag." : "Your memories are organized."}</h1>
            <p className="mt-2 text-sm font-semibold text-[#9A9FA8]">{phase === "idle" ? (mode === "rescan" ? "Refresh the photos already in your backup folder." : "Choose your photo folder and a safe place for its backup.") : phase === "warming" ? "Starting the local photo engine. The first launch can take a little longer while it gets ready." : phase === "scanning" ? (scan.stage === "backup_copy" ? "Backing up " : "Scanning ") + scan.processed.toLocaleString() + " of " + (scan.total ? scan.total.toLocaleString() : "…") + " photos" + (folderName ? " in " + folderName : "") + "…" : phase === "sorting" ? "Watch your own photos find their perfect place." : phase === "error" ? error : "Your originals have not been moved, renamed or deleted."}</p>
          </div>

          {phase === "idle" && <div className="mx-auto mb-7 w-full max-w-2xl rounded-[32px] border border-white bg-white/90 px-5 py-7 shadow-soft sm:px-8 sm:py-9">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-[24px] bg-[#F0F7EC] text-[#78A875]"><FolderHeart size={34} /></div>
            <h2 className="text-center text-xl font-black text-[#3D424A]">{mode === "rescan" ? "Ready to refresh your library?" : "First, let's find your photos."}</h2>
            {mode === "rescan" ? <><p className="mt-2 text-center text-sm font-semibold leading-6 text-[#969CA4]">STOROGRAM will look through the photo backup already saved on this computer. It won't copy your photos again.</p><button type="button" onClick={selectFolder} className="mt-6 flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl bg-[#78A875] px-6 py-4 text-sm font-extrabold text-white">Rescan My Photo Library <ChevronRight size={18}/></button></> :
            <>
              <div className="mt-6 grid gap-3 sm:grid-cols-2">
                <div className="rounded-2xl border border-[#E7ECE4] bg-[#F8FAF6] p-4">
                  <div className="text-[10px] font-black tracking-wide text-[#79A174]">STEP 1 · YOUR EXISTING PHOTOS</div>
                  <h3 className="mt-2 text-sm font-black text-[#424A43]">Where are your photos now?</h3>
                  <p className="mt-1 min-h-12 text-xs font-semibold leading-5 text-[#929B90]">Choose the folder that already contains the photos you want STOROGRAM to organise. This is your original photo folder.</p>
                  <button type="button" onClick={chooseSourceFolder} className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-white px-3 py-2 text-xs font-extrabold text-[#648F62] shadow-sm"><FolderOpen size={15}/> {selectedSource ? "Change Photo Folder" : "Find My Photos"}</button>
                  <p className="mt-2 break-all text-[10px] font-bold leading-4 text-[#879184]">{selectedSource || "No photo folder chosen yet"}</p>
                </div>
                <div className="rounded-2xl border border-[#E7ECE4] bg-[#F8FAF6] p-4">
                  <div className="text-[10px] font-black tracking-wide text-[#79A174]">STEP 2 · YOUR SAFE COPY</div>
                  <h3 className="mt-2 text-sm font-black text-[#424A43]">Where should we save a copy?</h3>
                  <p className="mt-1 min-h-12 text-xs font-semibold leading-5 text-[#929B90]">Choose a different folder with enough free space. STOROGRAM copies your photos here before it organises them.</p>
                  <button type="button" onClick={chooseBackupFolder} className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-white px-3 py-2 text-xs font-extrabold text-[#648F62] shadow-sm"><HardDrive size={15}/> {selectedDestination ? "Change Save Location" : "Choose Where to Save"}</button>
                  <p className="mt-2 break-all text-[10px] font-bold leading-4 text-[#879184]">{selectedDestination || "No save location chosen yet"}</p>
                </div>
              </div>
              <div className="mt-4 rounded-2xl bg-[#F0F7EC] px-4 py-3 text-center text-xs font-bold leading-5 text-[#71866D]">Don't worry — your original photos stay exactly where they are. STOROGRAM works with the safe copy.</div>
              {error && <p role="alert" className="mt-3 rounded-xl bg-[#FFF1ED] px-4 py-3 text-xs font-bold leading-5 text-[#B56E61]">{error}</p>}
              <button type="button" disabled={!selectedSource || !selectedDestination || selectedSource === selectedDestination} onClick={selectFolder} className="mt-5 flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl bg-[#78A875] px-6 py-4 text-sm font-extrabold text-white shadow-lg transition hover:bg-[#679765] disabled:cursor-not-allowed disabled:bg-[#B8C8B5]">Copy My Photos & Get Started <ChevronRight size={18}/></button>
            </>}
          </div>}

          {phase === "error" && <div className="mx-auto mb-7 flex w-full max-w-xl flex-col items-center rounded-[28px] border border-[#F0DEDA] bg-white px-6 py-7 text-center shadow-soft"><AlertCircle size={30} className="text-[#C77D6D]" /><p className="mt-3 max-w-md text-sm font-semibold leading-6 text-[#8D7773]">{error}</p><button type="button" onClick={selectFolder} className="mt-5 inline-flex min-h-12 items-center gap-2 rounded-2xl bg-[#78A875] px-6 py-3 text-sm font-extrabold text-white shadow-lg hover:bg-[#679765]"><FolderOpen size={17} /> Choose a folder</button></div>}

          {(phase === "warming" || phase === "scanning" || phase === "sorting" || phase === "complete") && <>
            <div className="mx-auto mb-7 w-full max-w-xl"><div className="mb-2 flex items-center justify-between text-[11px] font-extrabold"><span className="text-[#858C95]">{phase === "warming" ? "Warming up engine…" : phase === "scanning" ? scan.processed.toLocaleString() + " of " + (scan.total ? scan.total.toLocaleString() : "…") + " photos scanned" : sortedIds.length.toLocaleString() + " of " + pendingPhotos.length.toLocaleString() + " photos sorted"}</span><span className="text-[#76A875] tabular-nums">{progress}%</span></div><div className="h-3 overflow-hidden rounded-full border border-white bg-[#E8EAE9] p-[2px] shadow-inner"><motion.div className="h-full rounded-full bg-gradient-to-r from-[#A8CDA0] via-[#83B77D] to-[#6FA66D]" animate={{ width: progress + "%" }} transition={{ duration: reducedMotion ? 0 : 0.35, ease: "easeOut" }} /></div></div>
            <LayoutGroup>
              <div className="relative mb-7 flex min-h-[260px] flex-1 items-center justify-center sm:min-h-[300px] md:min-h-[340px]">
                <AnimatePresence mode="wait">
                  {phase !== "complete" ? <motion.div key="pile" initial={reducedMotion ? false : { opacity: 0, scale: .96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: .94, y: -12 }} className="relative h-[250px] w-full max-w-[660px] overflow-hidden rounded-[32px] border border-white/90 bg-white/45 shadow-[inset_0_2px_20px_rgba(80,90,100,.035)] sm:h-[300px] md:h-[330px]">
                    <div className="absolute left-4 top-4 z-10 flex items-center gap-2 rounded-full border border-white bg-white/85 px-3 py-1.5 text-[10px] font-extrabold text-[#858B95] shadow-sm backdrop-blur"><Images size={13} className="text-[#80A97A]" />{phase === "warming" ? "GETTING READY" : phase === "scanning" ? "PHOTO FOLDER" : "UNSORTED PILE"}<span className="rounded-full bg-[#F0F2EF] px-2 py-0.5 text-[#69736A]">{phase === "warming" ? "…" : phase === "scanning" ? scan.total.toLocaleString() : unsorted.length.toLocaleString()}</span></div>
                    {phase === "warming" || phase === "scanning" ? <div className="absolute inset-0 flex flex-col items-center justify-center text-[#8DA58B]"><LoaderCircle size={34} className="animate-spin" /><span className="mt-3 text-xs font-bold text-[#969CA4]">{phase === "warming" ? "Warming up engine… this can take a moment on the first scan." : "Reading your photo details locally…"}</span></div> : unsorted.slice(0, 90).map((photo, index) => <motion.div key={photo.id} layoutId={"memory-" + photo.id} layout initial={reducedMotion ? false : { opacity: 0, scale: .65 }} animate={{ opacity: 1, scale: 1, rotate: photo.tilt }} exit={{ opacity: .95, scale: .76, rotate: 0, y: 100 }} transition={reducedMotion ? { duration: 0 } : spring} className="absolute h-[76px] w-[94px] overflow-hidden rounded-xl border-[3px] border-white bg-white shadow-[0_8px_18px_rgba(40,48,60,.17)] sm:h-[92px] sm:w-[116px] md:h-[104px] md:w-[132px]" style={{ left: photo.left + "%", top: photo.top + "%", zIndex: 100 - index }}><img src={photo.src} alt="" draggable="false" loading="eager" decoding="async" className="h-full w-full select-none object-cover" /></motion.div>)}
                    {phase === "sorting" && <div className="pointer-events-none absolute bottom-4 left-0 right-0 flex justify-center"><span className="rounded-full bg-white/80 px-3 py-1.5 text-[10px] font-bold text-[#969CA4] shadow-sm backdrop-blur">Your original photos are staying safely in place</span></div>}
                  </motion.div> : <DeclutterCelebration plan={analysisPlan} totalPhotos={currentScanTotal} onOrganizeBackup={organizeMyBackup} organizing={organizingBackup} organizeError={organizeError} organizeProgress={organizeProgress} onOpenLibrary={() => window.dispatchEvent(new CustomEvent("storogram:open-library"))} onReplay={restartAnimation} />}
                </AnimatePresence>
              </div>
              <div className="mb-3 flex items-center justify-between"><div><h2 className="text-sm font-black text-[#454A53]">Everything in its place</h2><p className="mt-0.5 text-[10px] font-semibold text-[#A1A6AE]">Categories are based on the local analysis results</p></div><span className="rounded-full bg-white px-3 py-1 text-[10px] font-extrabold text-[#8D949C] shadow-sm">{sortedIds.length.toLocaleString()} sorted</span></div>
              <div className="grid grid-cols-2 gap-3 pb-2 lg:grid-cols-5">{definitions.map((definition) => <Tray key={definition.id} definition={definition.id === "year" ? yearDefinition : definition} items={bucketItems[definition.id]} active={activeBucket === definition.id && phase === "sorting"} reducedMotion={reducedMotion} />)}</div>
            </LayoutGroup>
          </>}
          {phase === "idle" && <div className="grid grid-cols-2 gap-3 pb-2 lg:grid-cols-4">{definitions.map((definition) => <Tray key={definition.id} definition={definition} items={[]} active={false} reducedMotion={reducedMotion} />)}</div>}
        </section>
        <footer className="mt-5 flex items-center justify-center gap-2 pb-2 text-center text-[10px] font-bold text-[#A7ABB2]"><ShieldCheck size={13} className="shrink-0 text-[#83AE7D]" /> Your photos are analysed locally. STOROGRAM does not move, rename or delete originals.</footer>
      </div>
    </main>
  );
}
