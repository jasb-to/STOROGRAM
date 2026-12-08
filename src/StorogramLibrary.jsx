import { useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Images, Star, Folder, Trash2, Check, ChevronLeft, ShieldCheck, Square, CheckSquare, AlertTriangle, Sparkles } from "lucide-react";
import { convertFileSrc } from "@tauri-apps/api/core";

const spring = { type: "spring", stiffness: 260, damping: 28 };

function buildLibraryPhotos(photos = [], plan = {}) {
  const byPath = new Map();
  const add = (paths, membership, year = null) => {
    (Array.isArray(paths) ? paths : []).forEach((path) => {
      if (typeof path !== "string" || !path) return;
      const photo = byPath.get(path) ?? { id: path, path, src: convertFileSrc(path), year: null, isBestShot: false, isScreenshot: false, isDuplicate: false };
      if (year) photo.year = year;
      if (membership === "best") photo.isBestShot = true;
      if (membership === "screenshots") photo.isScreenshot = true;
      if (membership === "duplicates") photo.isDuplicate = true;
      byPath.set(path, photo);
    });
  };
  Object.entries(plan?.buckets?.years ?? {}).forEach(([year, paths]) => add(paths, "year", year));
  add(plan?.buckets?.best_shots, "best");
  add(plan?.buckets?.screenshots, "screenshots");
  add(plan?.buckets?.duplicates, "duplicates");
  photos.forEach((photo) => {
    if (!photo?.path) return;
    const existing = byPath.get(photo.path) ?? { id: photo.path, path: photo.path, src: photo.src || convertFileSrc(photo.path), year: photo.year ?? null, isBestShot: false, isScreenshot: false, isDuplicate: false };
    if (photo.year) existing.year = photo.year;
    if (photo.bucket === "best") existing.isBestShot = true;
    if (photo.bucket === "screenshots") existing.isScreenshot = true;
    if (photo.bucket === "duplicates") existing.isDuplicate = true;
    byPath.set(photo.path, existing);
  });
  return Array.from(byPath.values()).map((photo, index) => ({ ...photo, src: photo.src || convertFileSrc(photo.path), order: index }));
}

function PhotoTile({ photo, selected, markedForReview, onToggle, onMarkReview, reducedMotion }) {
  const [loaded, setLoaded] = useState(false);
  return (
    <motion.article layout initial={reducedMotion ? false : { opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: .94 }} transition={reducedMotion ? { duration: 0 } : spring}
      className={"group relative mb-4 break-inside-avoid overflow-hidden rounded-[20px] border bg-white p-1.5 shadow-[0_5px_18px_rgba(48,55,65,.07)] transition-shadow hover:shadow-[0_12px_28px_rgba(48,55,65,.13)] " + (selected ? "border-[#81AD7A] ring-2 ring-[#81AD7A]/25" : "border-white")}>
      <div className="relative overflow-hidden rounded-[15px] bg-[#ECEEF0]">
        {!loaded && <div className="absolute inset-0 min-h-32 animate-pulse bg-[#ECEEF0]" />}
        <img src={photo.src} alt="" loading="lazy" draggable="false" onLoad={() => setLoaded(true)} onError={() => setLoaded(true)}
          className="block h-auto max-h-[520px] min-h-24 w-full select-none object-cover transition duration-500 group-hover:scale-[1.015]" />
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
    </motion.article>
  );
}

function ConfirmModal({ config, onClose }) {
  if (!config) return null;
  return (
    <AnimatePresence>
      <motion.div key="library-modal" className="fixed inset-0 z-50 flex items-center justify-center bg-[#252B32]/35 p-4 backdrop-blur-sm"
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
        <motion.div role="dialog" aria-modal="true" aria-labelledby="library-modal-title" initial={{ opacity: 0, y: 18, scale: .96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 12, scale: .97 }} transition={spring}
          className="w-full max-w-md rounded-[30px] border border-white bg-[#FFFEFC] p-7 text-center shadow-[0_24px_80px_rgba(20,30,40,.22)]">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#FFF2E8] text-[#C18A58]"><AlertTriangle size={25} /></div>
          <h2 id="library-modal-title" className="mt-4 text-xl font-black text-[#343943]">{config.title}</h2>
          <p className="mt-2 text-sm font-semibold leading-6 text-[#9299A1]">{config.message}</p>
          <p className="mt-3 rounded-2xl bg-[#F5F6F3] px-4 py-3 text-xs font-bold leading-5 text-[#788174]">This is a preview only. Your original photos have not been changed.</p>
          <button type="button" onClick={onClose} className="mt-6 inline-flex min-h-12 w-full items-center justify-center rounded-2xl bg-[#78A875] px-5 py-3 text-sm font-extrabold text-white shadow-[0_8px_18px_rgba(95,145,91,.2)] transition hover:bg-[#679765]">Got it</button>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}

export default function StorogramLibrary({ photos = [], plan = {}, onBack }) {
  const reducedMotion = useReducedMotion();
  const libraryPhotos = useMemo(() => buildLibraryPhotos(photos, plan), [photos, plan]);
  const years = useMemo(() => Object.keys(plan?.buckets?.years ?? {}).sort((a, b) => Number(b) - Number(a)), [plan]);
  const [category, setCategory] = useState("all");
  const [selectedIds, setSelectedIds] = useState([]);
  const [reviewIds, setReviewIds] = useState([]);
  const [modal, setModal] = useState(null);

  const sidebarItems = useMemo(() => [
    { id: "all", label: "All Sorted Photos", Icon: Images },
    { id: "best", label: "Best Shots", Icon: Star },
    ...years.map((year) => ({ id: "year:" + year, label: year, Icon: Folder })),
    { id: "extras", label: "Screenshots & Dupes", Icon: Trash2 }
  ], [years]);

  const visiblePhotos = useMemo(() => {
    if (category === "best") return libraryPhotos.filter((photo) => photo.isBestShot);
    if (category === "extras") return libraryPhotos.filter((photo) => photo.isScreenshot || photo.isDuplicate);
    if (category.startsWith("year:")) return libraryPhotos.filter((photo) => photo.year === category.slice(5));
    return libraryPhotos;
  }, [category, libraryPhotos]);

  const activeItem = sidebarItems.find((item) => item.id === category) ?? sidebarItems[0];
  const duplicateCount = plan?.buckets?.duplicates?.length ?? libraryPhotos.filter((photo) => photo.isDuplicate).length;
  const screenshotCount = plan?.buckets?.screenshots?.length ?? libraryPhotos.filter((photo) => photo.isScreenshot).length;
  const selectedCount = selectedIds.filter((id) => visiblePhotos.some((photo) => photo.id === id)).length;

  const toggleSelected = (id) => setSelectedIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  const selectVisible = () => setSelectedIds((current) => {
    const ids = visiblePhotos.map((photo) => photo.id);
    return ids.every((id) => current.includes(id)) ? current.filter((id) => !ids.includes(id)) : Array.from(new Set([...current, ...ids]));
  });

  const requestAction = () => {
    if (category === "extras") {
      setModal({ title: "Ready to review duplicates?", message: "STOROGRAM found " + duplicateCount.toLocaleString() + " duplicates or similar photos" + (screenshotCount ? " and " + screenshotCount.toLocaleString() + " screenshots" : "") + ". The safe deletion workflow is coming in the next phase." });
    } else if (category.startsWith("year:")) {
      setModal({ title: "Organise photos into year folders?", message: "The next phase will let you review and confirm moving " + visiblePhotos.length.toLocaleString() + " photos into a " + category.slice(5) + " folder. No files will be moved now." });
    } else if (selectedCount) {
      setModal({ title: "Selection saved for review", message: selectedCount.toLocaleString() + " photos are selected. File actions will be added in a later phase." });
    }
  };

  const actionLabel = category === "extras" ? "Delete Duplicates Safely" : category.startsWith("year:") ? "Move Photos to Year Folders" : selectedCount ? "Review " + selectedCount.toLocaleString() + " Selected Photos" : "Select photos to review";

  return (
    <main className="flex h-screen min-h-[620px] flex-col overflow-hidden bg-[#F5F5F7] font-nunito text-[#30343B]">
      <header className="z-20 flex h-[76px] shrink-0 items-center justify-between border-b border-[#E8E9EC] bg-[#F9F9FA]/95 px-4 shadow-[0_2px_12px_rgba(40,45,55,.035)] backdrop-blur sm:px-7">
        <div className="flex items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-white text-[#78A875] shadow-sm"><Images size={21} /></div><div><div className="text-base font-black tracking-[-.5px]">STOROGRAM</div><div className="text-[9px] font-extrabold tracking-[1.5px] text-[#A2A6AE]">YOUR MEMORY LIBRARY</div></div></div>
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
          <div className="flex shrink-0 items-center justify-between gap-4 px-5 pb-4 pt-6 sm:px-8 sm:pt-8">
            <div className="min-w-0"><div className="flex items-center gap-2 text-[10px] font-extrabold tracking-[1.2px] text-[#A2A8AF]"><span>LIBRARY</span><span>/</span><span className="truncate">{activeItem.label.toUpperCase()}</span></div><h1 className="mt-1 truncate text-2xl font-black tracking-[-1px] text-[#343943] sm:text-[30px]">{activeItem.label}</h1><p className="mt-1 text-xs font-semibold text-[#9AA1A9]">{visiblePhotos.length.toLocaleString()} {visiblePhotos.length === 1 ? "photo" : "photos"}</p></div>
            <div className="flex shrink-0 items-center gap-2">{onBack && <button type="button" onClick={onBack} className="inline-flex h-10 items-center gap-2 rounded-xl border border-white bg-white px-3 text-xs font-extrabold text-[#7D858E] shadow-sm transition hover:text-[#648F62]"><ChevronLeft size={16} /> Back</button>}<button type="button" onClick={selectVisible} className="inline-flex h-10 items-center gap-2 rounded-xl border border-white bg-white px-3 text-xs font-extrabold text-[#7D858E] shadow-sm transition hover:text-[#648F62]"><CheckSquare size={15} /><span className="hidden sm:inline">Select all</span></button></div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-32 sm:px-8">
            {visiblePhotos.length ? <motion.div layout className="columns-2 gap-3 sm:columns-3 sm:gap-4 xl:columns-4 2xl:columns-5">
              <AnimatePresence mode="popLayout">{visiblePhotos.map((photo) => <PhotoTile key={photo.id} photo={photo} selected={selectedIds.includes(photo.id)} markedForReview={reviewIds.includes(photo.id)} onToggle={toggleSelected} onMarkReview={(id) => setReviewIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])} reducedMotion={reducedMotion} />)}</AnimatePresence>
            </motion.div> : <div className="flex min-h-[360px] flex-col items-center justify-center text-center"><div className="flex h-16 w-16 items-center justify-center rounded-[24px] bg-white text-[#A5B69F] shadow-sm"><Images size={28} /></div><h2 className="mt-4 text-lg font-black text-[#505761]">Nothing here just yet</h2><p className="mt-1 max-w-xs text-xs font-semibold leading-5 text-[#A0A6AE]">This category doesn't contain any photos from the current scan.</p></div>}
          </div>

          <div className="absolute inset-x-0 bottom-0 z-20 border-t border-white/90 bg-white/90 px-5 py-4 shadow-[0_-8px_30px_rgba(40,45,55,.07)] backdrop-blur-xl sm:px-8">
            <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
              <div className="min-w-0"><div className="text-xs font-black text-[#4C535B]">{category === "extras" ? "You have " + duplicateCount.toLocaleString() + " duplicates." : category.startsWith("year:") ? visiblePhotos.length.toLocaleString() + " photos from " + category.slice(5) + "." : selectedCount ? selectedCount.toLocaleString() + " photos selected." : "Your memories are looking lovely."}</div><div className="mt-0.5 text-[10px] font-semibold text-[#A1A7AE]">{category === "extras" ? "Review before any deletion is enabled." : category.startsWith("year:") ? "Arrange your collection into year folders." : "Select photos to prepare a future action."}</div></div>
              <button type="button" onClick={requestAction} disabled={category !== "extras" && !category.startsWith("year:") && !selectedCount}
                className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#78A875] px-4 py-3 text-[11px] font-extrabold text-white shadow-[0_7px_16px_rgba(95,145,91,.2)] transition hover:-translate-y-0.5 hover:bg-[#679765] disabled:cursor-not-allowed disabled:bg-[#B8C8B5] disabled:shadow-none sm:px-5">
                {category === "extras" ? <Trash2 size={15} /> : <Folder size={15} />}<span>{actionLabel}</span>
              </button>
            </div>
          </div>
        </section>
      </div>
      <ConfirmModal config={modal} onClose={() => setModal(null)} />
    </main>
  );
}
