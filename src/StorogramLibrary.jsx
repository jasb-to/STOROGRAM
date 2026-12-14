import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Images, ImageOff, Star, Folder, Trash2, Check, ChevronLeft, ShieldCheck, Square, CheckSquare, AlertTriangle, Sparkles, Undo2 } from "lucide-react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { openPath } from "@tauri-apps/plugin-opener";

const spring = { type: "spring", stiffness: 260, damping: 28 };

function buildLibraryPhotos(photos = [], plan = {}) {
  const byPath = new Map();
  const add = (paths, membership, year = null) => {
    (Array.isArray(paths) ? paths : []).forEach((path) => {
      if (typeof path !== "string" || !path) return;
      const photo = byPath.get(path) ?? { id: path, path, src: convertFileSrc(path), year: null, isBestShot: false, isScreenshot: false, isDuplicate: false, isUnknownDate: false };
      if (year) photo.year = year;
      if (membership === "best") photo.isBestShot = true;
      if (membership === "screenshots") photo.isScreenshot = true;
      if (membership === "duplicates") photo.isDuplicate = true;
      if (membership === "unknown_date") photo.isUnknownDate = true;
      byPath.set(path, photo);
    });
  };
  Object.entries(plan?.buckets?.years ?? {}).forEach(([year, paths]) => add(paths, "year", year));
  add(plan?.buckets?.best_shots, "best");
  add(plan?.buckets?.screenshots, "screenshots");
  add(plan?.buckets?.duplicates, "duplicates");
  add(plan?.buckets?.unknown_date, "unknown_date");
  photos.forEach((photo) => {
    if (!photo?.path) return;
    const existing = byPath.get(photo.path) ?? { id: photo.path, path: photo.path, src: photo.src || convertFileSrc(photo.path), year: photo.year ?? null, isBestShot: false, isScreenshot: false, isDuplicate: false };
    if (photo.year) existing.year = photo.year;
    if (photo.bucket === "best") existing.isBestShot = true;
    if (photo.bucket === "screenshots") existing.isScreenshot = true;
    if (photo.bucket === "duplicates") existing.isDuplicate = true;
    if (photo.bucket === "unknown_date") existing.isUnknownDate = true;
    byPath.set(photo.path, existing);
  });
  return Array.from(byPath.values()).map((photo, index) => ({ ...photo, src: photo.src || convertFileSrc(photo.path), order: index }));
}

function PhotoTile({ photo, selected, markedForReview, onToggle, onMarkReview, reducedMotion }) {
  const [loaded, setLoaded] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [previewSrc, setPreviewSrc] = useState(photo.src);
  const [previewRetry, setPreviewRetry] = useState(0);
  const [previewError, setPreviewError] = useState("");
  useEffect(() => {
    setLoaded(false);
    setImageFailed(false);
    setPreviewSrc(photo.src);
    setPreviewRetry(0);
    setPreviewError("");
  }, [photo.path, photo.src]);
  const retryPreview = async () => {
    if (previewRetry > 0) {
      setPreviewError("The image preview could not be loaded. The original file may be missing or in an unsupported format.");
      setLoaded(true);
      setImageFailed(true);
      return;
    }
    // Show the fallback immediately while attempting a browser-safe local preview.
    setLoaded(true);
    setImageFailed(true);
    setPreviewError("Preparing a compatible preview…");
    setPreviewRetry(1);
    try {
      const resolvedPath = await invoke("refresh_photo_preview", { path: photo.path });
      setPreviewError("");
      setImageFailed(false);
      // Keep the URL exactly as returned by convertFileSrc. Appending a cache-busting
      // query can make custom asset-protocol handlers treat the query as part of the path.
      setPreviewSrc(convertFileSrc(resolvedPath));
    } catch (error) {
      setPreviewError(String(error));
      setLoaded(true);
      setImageFailed(true);
    }
  };
  return (
    <article
      className={"group relative mb-4 break-inside-avoid overflow-hidden rounded-[20px] border bg-white p-1.5 shadow-[0_5px_18px_rgba(48,55,65,.07)] " + (selected ? "border-[#81AD7A] ring-2 ring-[#81AD7A]/25" : "border-white")}>
      <div className="relative overflow-hidden rounded-[15px] bg-[#ECEEF0]">
        {!loaded && <div className="flex min-h-40 items-center justify-center bg-[#ECEEF0]"><div className="h-7 w-7 animate-pulse rounded-full bg-[#D9DED8]" /></div>}
        <img key={previewSrc} src={previewSrc} alt="" loading={photo.order < 8 ? "eager" : "lazy"} fetchPriority={photo.order < 4 ? "high" : "auto"} decoding="async" draggable="false" onLoad={() => { setLoaded(true); setImageFailed(false); setPreviewError(""); }} onError={retryPreview}
          className={"block h-auto max-h-[520px] min-h-24 w-full select-none object-cover " + (imageFailed ? "hidden" : "")} />
        {imageFailed && <div className="flex min-h-44 flex-col items-center justify-center gap-2 bg-[#F1F3F0] px-4 py-5 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-[#9AA69A] shadow-sm"><ImageOff size={23} /></div>
          <span className="text-xs font-extrabold text-[#788477]">Missing Image</span>
          <span className="max-w-full break-all text-[10px] font-bold text-[#8B9290]">{photo.path.split(/[\\/]/).pop()}</span>
          <span className="text-[9px] font-semibold text-[#A4AAA1]">{previewError || "The photo could not be previewed."}</span>
        </div>}
        <div className={"absolute inset-x-0 top-0 flex items-center justify-between p-2 transition-opacity " + (selected ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-within:opacity-100")}>
          <button type="button" aria-label={selected ? "Deselect photo" : "Select photo"} onClick={() => onToggle(photo.id)}
            className={"flex h-8 w-8 items-center justify-center rounded-xl border shadow-sm backdrop-blur " + (selected ? "border-[#78A875] bg-[#78A875] text-white" : "border-white/90 bg-white/90 text-[#6F9870]")}>
            {selected ? <Check size={17} /> : <Square size={17} />}
          </button>
          <button type="button" aria-label={markedForReview ? "Remove review mark" : "Mark photo for later review"} title={markedForReview ? "Marked for review" : "Mark for review"} onClick={() => onMarkReview(photo.id)}
            className={"flex h-8 w-8 items-center justify-center rounded-xl border border-white/90 shadow-sm backdrop-blur " + (markedForReview ? "bg-[#A47770] text-white" : "bg-white/90 text-[#A47770] hover:bg-[#FFF2EF]")}><Trash2 size={15} /></button>
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 px-1.5 pb-1 pt-2">
        <span className="truncate text-[10px] font-bold text-[#7F8790]" title={photo.path}>{photo.path.split(/[\\/]/).pop()}</span>
        {photo.year && <span className="shrink-0 rounded-full bg-[#EFF4ED] px-2 py-0.5 text-[9px] font-extrabold text-[#779673]">{photo.year}</span>}
      </div>
    </article>
  );
}

function ConfirmModal({ config, onClose, onConfirm, onTripNameChange, busy }) {
  if (!config) return null;
  return (
    <AnimatePresence>
      <motion.div key="library-modal" className="fixed inset-0 z-50 flex items-center justify-center bg-[#252B32]/35 p-4 backdrop-blur-sm"
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
        <motion.div role="dialog" aria-modal="true" aria-labelledby="library-modal-title" initial={{ opacity: 0, y: 18, scale: .96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 12, scale: .97 }} transition={spring}
          className="w-full max-w-md rounded-[30px] border border-white bg-[#FFFEFC] p-7 text-center shadow-[0_24px_80px_rgba(20,30,40,.22)]">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#FFF2E8] text-[#C18A58]"><AlertTriangle size={25} /></div>
          <h2 id="library-modal-title" className="mt-4 text-xl font-black text-[#343943]">{config.title}</h2>
          <p className="mt-2 text-sm font-semibold leading-6 text-[#9299A1]">{config.message}</p>
          <p className="mt-3 rounded-2xl bg-[#F5F6F3] px-4 py-3 text-xs font-bold leading-5 text-[#788174]">{config.action === "trash_duplicates" ? "The identified duplicate copies will be moved to your operating system Trash/Recycle Bin. The retained copies will stay where they are." : config.action === "move_selected_to_trip" ? "Only selected library copies will move into a new subfolder inside their existing year folders. Your original source photos will not be changed. Existing files will never be overwritten." : "Photos listed in every year bucket will be moved into matching year folders inside the destination you choose. Existing files will never be overwritten."}</p>
          {config.action === "move_selected_to_trip" && <label className="mt-4 block text-left text-xs font-extrabold text-[#737B85]">Trip folder name<input autoFocus value={config.tripName || ""} onChange={(event) => onTripNameChange(event.target.value)} maxLength={80} placeholder="e.g. Dubai" className="mt-2 min-h-12 w-full rounded-xl border border-[#E5E8E3] bg-white px-4 text-sm font-bold text-[#343943] outline-none focus:border-[#78A875] focus:ring-2 focus:ring-[#78A875]/20" /></label>}
          {config.error && <p className="mt-3 text-xs font-bold text-[#B56E61]">{config.error}</p>}
          <div className="mt-6 flex gap-2">
            <button type="button" disabled={busy} onClick={onClose} className="min-h-12 flex-1 rounded-2xl border border-[#E8EAE6] bg-white px-4 py-3 text-sm font-extrabold text-[#858D95] disabled:opacity-50">Cancel</button>
            <button type="button" disabled={busy} onClick={onConfirm} className="min-h-12 flex-1 rounded-2xl bg-[#78A875] px-4 py-3 text-sm font-extrabold text-white shadow-[0_8px_18px_rgba(95,145,91,.2)] transition hover:bg-[#679765] disabled:opacity-50">{busy ? "Working…" : config.action ? "Confirm & continue" : "Done"}</button>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}

function ActionProgress({ progress }) {
  if (!progress) return null;
  const percent = Math.max(0, Math.min(100, Number(progress.percent) || 0));
  const total = Number(progress.total) || 0;
  const processed = Number(progress.processed) || 0;
  const verb = progress.stage === "organize_backup" ? "Organising every photo into your backup" : progress.stage === "move_years" ? "Moving into year folders" : progress.stage === "move_selected_to_trip" ? "Creating your trip folder" : "Sending duplicates to Trash";
  return <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#252B32]/35 p-4 backdrop-blur-sm">
    <div className="w-full max-w-md rounded-[30px] border border-white bg-[#FFFEFC] p-8 text-center shadow-[0_24px_80px_rgba(20,30,40,.22)]">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#F0F7EC] text-[#78A875]"><Folder size={26} /></div>
      <h2 className="mt-4 text-xl font-black text-[#343943]">{verb} your photos…</h2>
      <p className="mt-2 text-sm font-semibold text-[#9299A1]">{processed.toLocaleString()} of {total.toLocaleString()} photos processed</p>
      <div className="mt-5 h-3 overflow-hidden rounded-full bg-[#E8EAE9] p-[2px]"><div className="h-full rounded-full bg-[#78A875] transition-all duration-200" style={{ width: percent + "%" }} /></div>
      <p className="mt-2 text-right text-xs font-extrabold tabular-nums text-[#78A875]">{percent.toFixed(0)}%</p>
      <p className="mt-4 text-[11px] font-semibold leading-5 text-[#9AA1A9]">Please keep STOROGRAM open until this finishes.</p>
    </div>
  </div>;
}

function ActionSuccess({ result, onClose, onOpenFolder, openingError }) {
  if (!result) return null;
  const moved = Number(result.moved) || 0;
  const trashed = Number(result.trashed) || 0;
  const failed = Number(result.failed) || 0;
  const isMove = result.action_type === "move_years" || result.action_type === "organize_backup" || result.action_type === "move_selected_to_trip";
  const isTrip = result.action_type === "move_selected_to_trip";
  const isUndo = result.action_type === "undo_sort";
  return <div className="fixed inset-0 z-[70] flex items-center justify-center bg-[#252B32]/40 p-4 backdrop-blur-sm">
    <motion.div initial={{ opacity: 0, y: 18, scale: .96 }} animate={{ opacity: 1, y: 0, scale: 1 }} className="w-full max-w-lg rounded-[32px] border border-white bg-[#FFFEFC] p-8 text-center shadow-[0_24px_80px_rgba(20,30,40,.22)]">
      <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-[24px] bg-[#F0F7EC] text-[#78A875]"><ShieldCheck size={34} /></div>
      <h2 className="mt-5 text-2xl font-black tracking-[-.7px] text-[#343943]">{isUndo ? "Your photos are back where they started." : isTrip ? "Your trip folder is ready!" : isMove ? "Your photo folders are ready!" : "Duplicates safely moved to Trash."}</h2>
      <p className="mt-3 text-sm font-semibold leading-6 text-[#9299A1]">{isUndo ? Number(result.restored || 0).toLocaleString() + " photos were restored to their original locations." : isTrip ? moved.toLocaleString() + " selected photos were moved into " + (result.trip_name || "your trip") + " inside the " + (result.destination_year || "chosen") + " folder." : isMove ? "All " + moved.toLocaleString() + " photos have been safely organized into your new folders." : trashed.toLocaleString() + " duplicate copies were moved to your operating system Trash/Recycle Bin. They were not permanently deleted."}</p>
      {(Number(result.skipped) > 0 || failed > 0) && <p className="mt-3 rounded-2xl bg-[#FFF6ED] px-4 py-3 text-xs font-bold leading-5 text-[#A47D57]">{Number(result.skipped) || 0} skipped · {failed} failed. {failed ? "Some files could not be processed; check the application log." : "Files that were already missing were skipped."}</p>}
      {openingError && <p className="mt-3 text-xs font-bold text-[#B56E61]">{openingError}</p>}
      <div className="mt-7 flex flex-col gap-2">
        {isMove && result.destination && <button type="button" onClick={onOpenFolder} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-[#78A875] px-5 py-3 text-sm font-extrabold text-white shadow-lg hover:bg-[#679765]"><Folder size={17} /> Open Folder in Finder / Explorer</button>}
        <button type="button" onClick={onClose} className="min-h-12 rounded-2xl border border-[#E8EAE6] bg-white px-5 py-3 text-sm font-extrabold text-[#858D95]">Back to Library</button>
      </div>
    </motion.div>
  </div>;
}
export default function StorogramLibrary({ photos = [], plan = {}, onBack, onPlanChange }) {
  const reducedMotion = useReducedMotion();
  const [workingPlan, setWorkingPlan] = useState(plan);
  const [workingPhotos, setWorkingPhotos] = useState(photos);
  const planRef = useRef(plan);
  const workingPhotosRef = useRef(photos);
  planRef.current = workingPlan;
  workingPhotosRef.current = workingPhotos;
  const libraryPhotos = useMemo(() => buildLibraryPhotos(workingPhotos, workingPlan), [workingPhotos, workingPlan]);
  const years = useMemo(() => Object.keys(workingPlan?.buckets?.years ?? {}).sort((a, b) => Number(b) - Number(a)), [workingPlan]);
  const [category, setCategory] = useState("all");
  const [selectedIds, setSelectedIds] = useState([]);
  const [reviewIds, setReviewIds] = useState([]);
  const [modal, setModal] = useState(null);
  const [actionProgress, setActionProgress] = useState(null);
  const [actionResult, setActionResult] = useState(null);
  const [openingError, setOpeningError] = useState("");
  const [undoBusy, setUndoBusy] = useState(false);
  const [undoError, setUndoError] = useState("");
  const [relinkBusy, setRelinkBusy] = useState(false);
  const [relinkStatus, setRelinkStatus] = useState("");


  useEffect(() => {
    let unlistenProgress, unlistenComplete, unlistenError, mounted = true;
    (async () => {
      unlistenProgress = await listen("progress_update", (event) => {
        const payload = event.payload ?? {};
        if (mounted && (payload.stage === "move_years" || payload.stage === "organize_backup" || payload.stage === "move_selected_to_trip" || payload.stage === "trash_duplicates")) setActionProgress(payload);
      });
      unlistenComplete = await listen("action_complete", async (event) => {
        if (!mounted) return;
        setActionProgress(null);
        setModal(null);
        const result = event.payload ?? {};
        let nextPlan = planRef.current;
        let nextPhotos = null;
        if ((result.action_type === "move_years" || result.action_type === "move_selected_to_trip") && Array.isArray(result.moved_files)) {
          const movedMap = new Map(result.moved_files.map((item) => [item.source, item.destination]));
          const remap = (paths) => Array.isArray(paths) ? paths.map((path) => movedMap.get(path) ?? path) : paths;
          nextPlan = { ...nextPlan, buckets: {
            ...nextPlan.buckets,
            years: Object.fromEntries(Object.entries(nextPlan.buckets?.years ?? {}).map(([year, paths]) => [year, remap(paths)])),
            best_shots: remap(nextPlan.buckets?.best_shots),
            screenshots: remap(nextPlan.buckets?.screenshots),
            duplicates: remap(nextPlan.buckets?.duplicates)
          }};
          const remappedRecords = {};
          Object.entries(nextPlan.photo_records ?? {}).forEach(([path, record]) => {
            const nextPath = movedMap.get(path) ?? path;
            remappedRecords[nextPath] = { ...record, path: nextPath };
          });
          nextPlan.photo_records = remappedRecords;
          nextPlan._undo_available = Number(result.moved) > 0;
          nextPhotos = (workingPhotosRef.current ?? []).map((photo) => {
            const nextPath = movedMap.get(photo.path);
            return nextPath ? { ...photo, id: nextPath, path: nextPath, src: convertFileSrc(nextPath) } : photo;
          });
        } else if (result.action_type === "trash_duplicates" && Array.isArray(result.trashed_paths)) {
          const removed = new Set(result.trashed_paths);
          const removedBytes = (nextPlan.photo_records ? Array.from(removed).reduce((sum, path) => sum + (Number(nextPlan.photo_records[path]?.size_bytes) || 0), 0) : 0);
          const remainingRecords = Object.fromEntries(Object.entries(nextPlan.photo_records ?? {}).filter(([path]) => !removed.has(path)));
          nextPlan = { ...nextPlan, photo_records: remainingRecords, buckets: {
            ...nextPlan.buckets,
            duplicates: (nextPlan.buckets?.duplicates ?? []).filter((path) => !removed.has(path))
          }, duplicate_stats: {
            ...(nextPlan.duplicate_stats ?? {}),
            trashed_count: Number(nextPlan.duplicate_stats?.trashed_count || 0) + removed.size,
            trashed_bytes: Number(nextPlan.duplicate_stats?.trashed_bytes || 0) + removedBytes
          }};
          nextPhotos = (workingPhotosRef.current ?? []).filter((photo) => !removed.has(photo.path));
        }
        planRef.current = nextPlan;
        setWorkingPlan(nextPlan);
        if (nextPhotos) {
          workingPhotosRef.current = nextPhotos;
          setWorkingPhotos(nextPhotos);
        }
        try {
          const saved = await invoke("save_library", { plan: nextPlan });
          planRef.current = saved;
          setWorkingPlan(saved);
          onPlanChange?.(saved);
        } catch (error) {
          console.error("Could not persist the updated photo library:", error);
          setModal({ title: "Library update needs attention", message: "The file action finished, but STOROGRAM could not save the updated library index. " + String(error) });
        }
        setActionResult(result);
      });
      unlistenError = await listen("action_error", (event) => {
        if (!mounted) return;
        setActionProgress(null);
        setModal((current) => current ? { ...current, error: event.payload?.message ?? "The file action could not be completed." } : current);
      });
    })().catch((error) => { if (mounted) console.error("Could not subscribe to file action events", error); });
    return () => { mounted = false; unlistenProgress?.(); unlistenComplete?.(); unlistenError?.(); };
  }, []);

  const relinkMissingPhotos = async () => {
    setRelinkStatus("");
    let folderPath;
    try {
      folderPath = await openDialog({ directory: true, multiple: false, title: "Find the folder containing your STOROGRAM photo backups" });
      if (!folderPath || Array.isArray(folderPath)) return;
      setRelinkBusy(true);
      const result = await invoke("relink_library_paths", { folderPath });
      const nextPlan = result.plan;
      planRef.current = nextPlan;
      setWorkingPlan(nextPlan);
      workingPhotosRef.current = [];
      setWorkingPhotos([]);
      setSelectedIds([]);
      onPlanChange?.(nextPlan);
      const relinked = Number(result.relinked) || 0;
      const missing = Number(result.remaining_missing) || 0;
      const ambiguous = Number(result.ambiguous) || 0;
      setRelinkStatus("Successfully relinked " + relinked + " photos. " + missing + " photos are still missing." + (ambiguous ? " " + ambiguous + " ambiguous matches were left untouched." : ""));
    } catch (error) {
      setRelinkStatus("Could not locate photos: " + String(error));
    } finally {
      setRelinkBusy(false);
    }
  };

  const sidebarItems = useMemo(() => [
    { id: "all", label: "All Sorted Photos", Icon: Images },
    { id: "best", label: "Best Shots", Icon: Star },
    ...years.map((year) => ({ id: "year:" + year, label: year, Icon: Folder })),
    { id: "unknown_date", label: "Unknown Date", Icon: Folder },
    { id: "extras", label: "Screenshots & Dupes", Icon: Trash2 }
  ], [years]);

  const visiblePhotos = useMemo(() => {
    if (category === "best") return libraryPhotos.filter((photo) => photo.isBestShot);
    if (category === "extras") return libraryPhotos.filter((photo) => photo.isScreenshot || photo.isDuplicate);
    if (category === "unknown_date") return libraryPhotos.filter((photo) => photo.isUnknownDate);
    if (category.startsWith("year:")) return libraryPhotos.filter((photo) => photo.year === category.slice(5));
    return libraryPhotos;
  }, [category, libraryPhotos]);

  const activeItem = sidebarItems.find((item) => item.id === category) ?? sidebarItems[0];
  const duplicateCount = workingPlan?.buckets?.duplicates?.length ?? libraryPhotos.filter((photo) => photo.isDuplicate).length;
  const screenshotCount = workingPlan?.buckets?.screenshots?.length ?? libraryPhotos.filter((photo) => photo.isScreenshot).length;
  const selectedCount = selectedIds.filter((id) => visiblePhotos.some((photo) => photo.id === id)).length;
  const selectedVisiblePhotos = visiblePhotos.filter((photo) => selectedIds.includes(photo.id));
  // The engine validates that every selected file still exists and chooses
  // the majority year for the destination. Any selected main-library photo is eligible.
  const tripSelectionReady = selectedVisiblePhotos.length > 0;

  const toggleSelected = (id) => setSelectedIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  const selectVisible = () => setSelectedIds((current) => {
    const ids = visiblePhotos.map((photo) => photo.id);
    return ids.every((id) => current.includes(id)) ? current.filter((id) => !ids.includes(id)) : Array.from(new Set([...current, ...ids]));
  });

  const requestTripFolder = () => {
    const selectedPaths = visiblePhotos.filter((photo) => selectedIds.includes(photo.id)).map((photo) => photo.path);
    if (!selectedPaths.length) return;
    setModal({
      action: "move_selected_to_trip",
      title: "Create a trip subfolder?",
      message: "Move " + selectedPaths.length.toLocaleString() + " selected library copies into one named trip subfolder. All selected photos will be placed inside the year folder represented most often in your selection. Photos must still exist on disk. Your original source folder will not be changed.",
      selectedPaths,
      tripName: ""
    });
  };

  const requestAction = () => {
    if (category === "extras") {
      setModal({ action: "trash_duplicates", title: "Move duplicate copies to Trash?", message: "STOROGRAM will send " + duplicateCount.toLocaleString() + " duplicate copies from the reviewed sort plan to your operating system Trash/Recycle Bin. The retained copies and screenshots will not be touched." });
    } else if (selectedCount) {
      setModal({ title: "Selection saved for review", message: selectedCount.toLocaleString() + " photos are selected. File actions are available from the year and duplicates categories." });
    }
  };

  const confirmAction = async () => {
    if (!modal?.action) return;
    if (modal.action === "move_selected_to_trip" && !(modal.tripName || "").trim()) {
      setModal((current) => current ? { ...current, error: "Please enter a name for your trip folder." } : current);
      return;
    }
    let destination = "";
    if (modal.action === "move_years") {
      try {
        const selected = await openDialog({ directory: true, multiple: false, title: "Choose where to create your year folders" });
        if (!selected || Array.isArray(selected)) return;
        destination = selected;
      } catch (error) {
        setModal((current) => current ? { ...current, error: "Could not open the destination picker: " + String(error) } : current);
        return;
      }
    }
    const total = modal.action === "move_years"
      ? Object.values(workingPlan?.buckets?.years ?? {}).reduce((sum, paths) => sum + (Array.isArray(paths) ? paths.length : 0), 0)
      : modal.action === "move_selected_to_trip" ? (modal.selectedPaths || []).length : duplicateCount;
    setActionProgress({ stage: modal.action, processed: 0, total, percent: 0 });
    try {
      await invoke("execute_file_actions", { actionType: modal.action, destination, selectedPaths: modal.selectedPaths || [], tripName: modal.tripName || "" });
    } catch (error) {
      setActionProgress(null);
      setModal((current) => current ? { ...current, error: String(error) } : current);
    }
  };

  const undoLastSort = async () => {
    setUndoError("");
    setUndoBusy(true);
    try {
      const result = await invoke("undo_last_sort");
      const mapping = new Map((result.restored_files ?? []).map((item) => [item.source, item.destination]));
      const remap = (paths) => Array.isArray(paths) ? paths.map((path) => mapping.get(path) ?? path) : paths;
      const current = planRef.current;
      const nextRecords = {};
      Object.entries(current.photo_records ?? {}).forEach(([path, record]) => {
        const restoredPath = mapping.get(path) ?? path;
        nextRecords[restoredPath] = { ...record, path: restoredPath };
      });
      const nextPlan = { ...current, photo_records: nextRecords, _undo_available: !!result.undo_available, buckets: {
        ...current.buckets,
        years: Object.fromEntries(Object.entries(current.buckets?.years ?? {}).map(([year, paths]) => [year, remap(paths)])),
        best_shots: remap(current.buckets?.best_shots),
        screenshots: remap(current.buckets?.screenshots),
        duplicates: remap(current.buckets?.duplicates)
      }};
      const nextPhotos = (workingPhotosRef.current ?? []).map((photo) => {
        const restoredPath = mapping.get(photo.path);
        return restoredPath ? { ...photo, id: restoredPath, path: restoredPath, src: convertFileSrc(restoredPath) } : photo;
      });
      planRef.current = nextPlan;
      workingPhotosRef.current = nextPhotos;
      setWorkingPlan(nextPlan);
      setWorkingPhotos(nextPhotos);
      const saved = await invoke("save_library", { plan: nextPlan });
      planRef.current = saved;
      setWorkingPlan(saved);
      onPlanChange?.(saved);
      setActionResult({ action_type: "undo_sort", restored: result.restored, failed: result.failed, skipped: result.skipped });
    } catch (error) {
      setUndoError(String(error));
    } finally {
      setUndoBusy(false);
    }
  };

  const openDestination = async () => {
    if (!actionResult?.destination) return;
    setOpeningError("");
    try { await openPath(actionResult.destination); }
    catch (error) { setOpeningError("Could not open the destination folder: " + String(error)); }
  };

  const actionLabel = category === "extras" ? "Delete Duplicates Safely" : selectedCount ? "Review " + selectedCount.toLocaleString() + " Selected Photos" : "Select photos to review";

  return (
    <main className="flex h-screen min-h-[620px] flex-col overflow-hidden bg-[#F5F5F7] font-nunito text-[#30343B]">
      <header className="z-20 flex h-[76px] shrink-0 items-center justify-between border-b border-[#E8E9EC] bg-[#F9F9FA]/95 px-4 shadow-[0_2px_12px_rgba(40,45,55,.035)] backdrop-blur sm:px-7">
        <button type="button" onClick={onBack} aria-label="Go to STOROGRAM home" title="Go to Home" className="flex items-center gap-3 rounded-xl text-left transition hover:opacity-75 focus:outline-none focus:ring-2 focus:ring-[#78A875]"><div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-white text-[#78A875] shadow-sm"><Images size={21} /></div><div><div className="text-base font-black tracking-[-.5px]">STOROGRAM</div><div className="text-[9px] font-extrabold tracking-[1.5px] text-[#A2A6AE]">YOUR MEMORY LIBRARY</div><div className="text-[9px] font-bold text-[#78A875]">Click to go Home</div></div></button>
        <div className="flex items-center gap-2 rounded-full border border-[#E5E8E3] bg-white px-3 py-2 text-[10px] font-extrabold text-[#6F9870]"><ShieldCheck size={14} /> PRIVATE & LOCAL</div>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside className="z-10 flex w-[220px] shrink-0 flex-col border-r border-[#E8E9EC] bg-white px-3 py-5 shadow-[4px_0_20px_rgba(40,45,55,.035)] sm:w-[255px] sm:px-4">
          <div className="mb-3 px-3 text-[9px] font-black tracking-[1.6px] text-[#B0B5BC]">YOUR COLLECTION</div>
          <nav className="space-y-1">{sidebarItems.map((item) => {
            const Icon = item.Icon;
            const active = category === item.id;
            return <button key={item.id} type="button" onClick={() => { setCategory(item.id); setSelectedIds([]); }}
              className={"flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-[12px] font-extrabold transition " + (active ? "bg-[#EEF5EB] text-[#648F62] shadow-[inset_3px_0_0_#78A875]" : "text-[#737B85] hover:bg-[#F6F7F5] hover:text-[#4E5960]")}>
              <Icon size={17} className="shrink-0" /><span className="min-w-0 flex-1 truncate">{item.label}</span>
              {item.id === "all" && <span className="text-[10px] tabular-nums text-[#A5ABB1]">{libraryPhotos.length}</span>}
            </button>;
          })}</nav>
          <div className="mt-auto rounded-2xl bg-[#F5F8F2] p-3.5"><div className="flex items-center gap-2 text-[#79A174]"><Sparkles size={15} /><span className="text-[10px] font-black">A little peace of mind</span></div><p className="mt-2 text-[10px] font-semibold leading-5 text-[#929B90]">Your originals stay exactly where they are until you approve an action.</p></div>
        </aside>

        <section className="relative flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-32 sm:px-8">
            {workingPlan?._undo_available && <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E5EDE1] bg-[#F5F9F2] px-4 py-3"><div className="flex items-center gap-2 text-xs font-bold text-[#71866D]"><Undo2 size={16}/> Just moved photos? You can put them back.</div><button type="button" disabled={undoBusy} onClick={undoLastSort} className="rounded-xl bg-white px-4 py-2 text-xs font-extrabold text-[#648F62] shadow-sm disabled:opacity-50">{undoBusy ? "Undoing…" : "Undo this sort"}</button>{undoError && <p className="w-full text-xs font-bold text-[#B56E61]">{undoError}</p>}</div>}
          <div className="flex shrink-0 items-center justify-between gap-4 px-5 pb-4 pt-6 sm:px-8 sm:pt-8">
            <div className="min-w-0"><div className="flex items-center gap-2 text-[10px] font-extrabold tracking-[1.2px] text-[#A2A8AF]"><span>LIBRARY</span><span>/</span><span className="truncate">{activeItem.label.toUpperCase()}</span></div><h1 className="mt-1 truncate text-2xl font-black tracking-[-1px] text-[#343943] sm:text-[30px]">{activeItem.label}</h1><p className="mt-1 text-xs font-semibold text-[#9AA1A9]">{visiblePhotos.length.toLocaleString()} {visiblePhotos.length === 1 ? "photo" : "photos"}</p>{relinkStatus && <div role="status" aria-live="polite" className="mt-3 max-w-2xl rounded-xl border border-[#E4EBDD] bg-[#F4F8F1] px-3 py-2 text-xs font-extrabold leading-5 text-[#657D60]">{relinkStatus}</div>}</div>
            <div className="flex shrink-0 items-center gap-2">{onBack && <button type="button" onClick={onBack} className="inline-flex h-10 items-center gap-2 rounded-xl border border-white bg-white px-3 text-xs font-extrabold text-[#7D858E] shadow-sm transition hover:text-[#648F62]"><ChevronLeft size={16} /> Back</button>}<button type="button" disabled={relinkBusy} onClick={relinkMissingPhotos} title="Locate a folder containing missing library photos" className="inline-flex h-10 items-center gap-2 rounded-xl border border-white bg-white px-3 text-xs font-extrabold text-[#648F62] shadow-sm transition hover:text-[#648F62] disabled:opacity-50"><Folder size={15} /><span className="hidden sm:inline">{relinkBusy ? "Finding…" : "Relink Photos"}</span></button><button type="button" onClick={selectVisible} className="inline-flex h-10 items-center gap-2 rounded-xl border border-white bg-white px-3 text-xs font-extrabold text-[#7D858E] shadow-sm transition hover:text-[#648F62]"><CheckSquare size={15} /><span className="hidden sm:inline">Select all</span></button></div>
          </div>

          <div className="px-5 pb-4 sm:px-8">
            {visiblePhotos.length ? <div className="columns-2 gap-3 sm:columns-3 sm:gap-4 xl:columns-4 2xl:columns-5">
              {visiblePhotos.map((photo) => <PhotoTile key={photo.id} photo={photo} selected={selectedIds.includes(photo.id)} markedForReview={reviewIds.includes(photo.id)} onToggle={toggleSelected} onMarkReview={(id) => setReviewIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])} reducedMotion={reducedMotion} />)}
            </div> : <div className="flex min-h-[360px] flex-col items-center justify-center text-center"><div className="flex h-16 w-16 items-center justify-center rounded-[24px] bg-white text-[#A5B69F] shadow-sm"><Images size={28} /></div><h2 className="mt-4 text-lg font-black text-[#505761]">Nothing here just yet</h2><p className="mt-1 max-w-xs text-xs font-semibold leading-5 text-[#A0A6AE]">This category doesn't contain any photos from the current scan.</p></div>}
          </div>

          <div className="absolute inset-x-0 bottom-0 z-20 border-t border-white/90 bg-white/90 px-5 py-4 shadow-[0_-8px_30px_rgba(40,45,55,.07)] backdrop-blur-xl sm:px-8">
            <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
              <div className="min-w-0"><div className="text-xs font-black text-[#4C535B]">{category === "extras" ? "You have " + duplicateCount.toLocaleString() + " duplicates." : category.startsWith("year:") ? visiblePhotos.length.toLocaleString() + " photos from " + category.slice(5) + "." : selectedCount ? selectedCount.toLocaleString() + " photos selected." : "Your memories are looking lovely."}</div><div className="mt-0.5 text-[10px] font-semibold text-[#A1A7AE]">{category === "extras" ? "Duplicate copies go to your system Trash — never permanent deletion." : selectedCount && !tripSelectionReady ? "Select photos from your library to place them into a trip subfolder within their year." : category.startsWith("year:") ? "Select photos here to create a trip subfolder. STOROGRAM places them inside the matching year folder." : "Select photos, then create a trip subfolder such as 2025/Dubai."}</div></div>
              <div className="flex shrink-0 items-center gap-2">
                {category !== "extras" && <button type="button" onClick={requestTripFolder} disabled={!tripSelectionReady}
                  title={tripSelectionReady ? "Move selected existing library photos into a trip folder" : "Select one or more photos first"}
                  className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[#DDE8D9] bg-white px-3 py-3 text-[11px] font-extrabold text-[#648F62] shadow-sm transition hover:bg-[#F5F9F2] disabled:cursor-not-allowed disabled:opacity-40 sm:px-4">
                  <Folder size={15} /><span>Create Trip Subfolder</span>
                </button>}
                {(category === "extras" || selectedCount > 0) && <button type="button" onClick={requestAction} disabled={category !== "extras" && !selectedCount}
                  className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#78A875] px-4 py-3 text-[11px] font-extrabold text-white shadow-[0_7px_16px_rgba(95,145,91,.2)] transition hover:-translate-y-0.5 hover:bg-[#679765] disabled:cursor-not-allowed disabled:bg-[#B8C8B5] disabled:shadow-none sm:px-5">
                  {category === "extras" ? <Trash2 size={15} /> : <Folder size={15} />}<span>{actionLabel}</span>
                </button>}
              </div>
            </div>
          </div>
          </div>
        </section>
      </div>
      <ConfirmModal config={modal} onClose={() => setModal(null)} onConfirm={() => modal?.action ? confirmAction() : setModal(null)} onTripNameChange={(tripName) => setModal((current) => current ? { ...current, tripName, error: "" } : current)} busy={!!actionProgress} />
      <ActionProgress progress={actionProgress} />
      <ActionSuccess result={actionResult} onClose={() => setActionResult(null)} onOpenFolder={openDestination} openingError={openingError} />
    </main>
  );
}
