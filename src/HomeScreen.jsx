import { useMemo, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { ArrowRight, FolderOpen, Images, Settings, ShieldCheck, Sparkles, HardDrive, RefreshCw, X, CalendarDays, Heart } from "lucide-react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";

function anniversaryDate(now, yearsAgo) {
  const year = now.getFullYear() - yearsAgo;
  const month = now.getMonth();
  const day = Math.min(now.getDate(), new Date(year, month + 1, 0).getDate());
  return [year, String(month + 1).padStart(2, "0"), String(day).padStart(2, "0")].join("-");
}

function collectMemory(plan) {
  const records = plan?.photo_records ?? {};
  const best = new Set(plan?.buckets?.best_shots ?? []);
  const now = new Date();
  const matches = [];
  for (const yearsAgo of [1, 3, 5]) {
    const target = anniversaryDate(now, yearsAgo);
    for (const record of Object.values(records)) {
      if (record?.exif_date?.slice(0, 10) === target) {
        matches.push({ ...record, yearsAgo, isBest: best.has(record.path) });
      }
    }
  }
  if (matches.length) {
    matches.sort((a, b) => Number(b.isBest) - Number(a.isBest) || (b.sharpness || 0) - (a.sharpness || 0));
    return matches[0];
  }
  const quality = Object.values(records).filter((record) => record?.path && Number.isFinite(record.sharpness));
  if (quality.length) {
    quality.sort((a, b) => (b.sharpness || 0) - (a.sharpness || 0));
    const pool = quality.slice(0, Math.min(12, quality.length));
    return { ...pool[Math.floor(Math.random() * pool.length)], fallback: true };
  }
  // Older saved libraries may pre-date photo_records. Their Best Shots bucket
  // was already selected by the engine's sharpness heuristic.
  const legacyBest = plan?.buckets?.best_shots ?? [];
  const allPaths = [...new Set([
    ...legacyBest,
    ...Object.values(plan?.buckets?.years ?? {}).flat(),
    ...(plan?.buckets?.screenshots ?? []),
    ...(plan?.buckets?.duplicates ?? [])
  ])];
  const legacyPool = legacyBest.length ? legacyBest : allPaths;
  if (!legacyPool.length) return null;
  return { path: legacyPool[Math.floor(Math.random() * legacyPool.length)], fallback: true };
}

function getLibraryStats(plan) {
  const records = plan?.photo_records ?? {};
  const total = Object.keys(records).length || Number(plan?._library?.photo_count) || 0;
  const organized = new Set();
  Object.values(plan?.buckets?.years ?? {}).forEach((paths) => (paths ?? []).forEach((path) => organized.add(path)));
  ["best_shots", "duplicates", "screenshots"].forEach((key) => (plan?.buckets?.[key] ?? []).forEach((path) => organized.add(path)));
  return { total, percent: total ? Math.min(100, Math.round(organized.size / total * 100)) : 0 };
}

export default function HomeScreen({ library, onOpenLibrary, onImport, onRescan, onSetBackupDestination, busy = false }) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [settingsError, setSettingsError] = useState("");
  const [saving, setSaving] = useState(false);
  const stats = useMemo(() => getLibraryStats(library), [library]);
  const memory = useMemo(() => collectMemory(library), [library]);
  const hasLibrary = stats.total > 0;
  const backupDestination = library?._settings?.backup_destination || "";

  const chooseBackup = async () => {
    setSettingsError("");
    try {
      const selected = await openDialog({ directory: true, multiple: false, title: "Choose your STOROGRAM backup folder" });
      if (!selected || Array.isArray(selected)) return;
      setSaving(true);
      await onSetBackupDestination(selected);
    } catch (error) { setSettingsError(String(error)); }
    finally { setSaving(false); }
  };

  return (
    <main className="min-h-screen bg-[#F5F5F7] px-5 py-6 font-nunito text-[#30333B] sm:px-8 sm:py-8">
      <div className="mx-auto flex min-h-[calc(100vh-64px)] w-full max-w-6xl flex-col">
        <header className="flex items-center justify-between border-b border-[#E8E9EC] pb-6">
          <div className="flex items-center gap-3"><div className="relative flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-[#78A875] shadow-soft"><Images size={24}/><Sparkles className="absolute right-0 top-0 text-[#E9B94F]" size={14} fill="#E9B94F"/></div><div><div className="text-lg font-black tracking-[-.7px]">STOROGRAM</div><div className="text-[10px] font-extrabold tracking-[1.7px] text-[#A2A6AE]">YOUR MEMORY LIBRARY</div></div></div>
          <div className="flex items-center gap-2"><div className="hidden items-center gap-2 rounded-full border border-[#E5E8E3] bg-white/75 px-3.5 py-2 text-[10px] font-extrabold text-[#6F9870] sm:flex"><ShieldCheck size={14}/> PRIVATE & LOCAL</div><button type="button" aria-label="Settings" onClick={() => setSettingsOpen(true)} className="flex h-10 w-10 items-center justify-center rounded-xl border border-white bg-white text-[#87918A] shadow-sm transition hover:text-[#648F62]"><Settings size={18}/></button></div>
        </header>

        {!hasLibrary ? (
          <section className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center py-14 text-center">
            <div className="flex h-20 w-20 items-center justify-center rounded-[28px] bg-white text-[#78A875] shadow-soft"><FolderOpen size={37}/></div>
            <div className="mt-5 text-[10px] font-extrabold tracking-[1.2px] text-[#8A9290]">A LOVELY LITTLE HOME FOR YOUR PHOTOS</div>
            <h1 className="mt-2 text-3xl font-black tracking-[-1.5px] text-[#30343C] sm:text-5xl">Your memories, beautifully sorted.</h1>
            <p className="mt-3 text-sm font-semibold leading-6 text-[#969CA4]">Choose the folder with your photos and a safe destination for a backup. Your originals stay untouched.</p>
            <div className="mt-8 w-full rounded-[30px] border border-white bg-white/90 px-6 py-9 shadow-soft"><div className="mx-auto flex h-16 w-16 items-center justify-center rounded-[24px] bg-[#F0F7EC] text-[#78A875]"><HardDrive size={31}/></div><h2 className="mt-4 text-xl font-black text-[#3D424A]">Start your photo library</h2><button type="button" disabled={busy} onClick={onImport} className="mt-7 inline-flex min-h-14 w-full max-w-sm items-center justify-center gap-3 rounded-2xl bg-[#78A875] px-7 py-4 text-base font-extrabold text-white shadow-lg transition hover:-translate-y-0.5 hover:bg-[#679765] disabled:opacity-60"><FolderOpen size={20}/> Select Photo Folder <ArrowRight size={18}/></button></div>
          </section>
        ) : (
          <section className="mx-auto w-full max-w-5xl flex-1 py-8 sm:py-10">
            <div className="mb-6 flex flex-wrap items-end justify-between gap-3"><div><div className="text-[10px] font-extrabold tracking-[1.4px] text-[#9BA39A]">WELCOME BACK</div><h1 className="mt-1 text-3xl font-black tracking-[-1.2px] text-[#30343C] sm:text-4xl">Your memories, at home.</h1></div><span className="rounded-full bg-white px-4 py-2 text-[10px] font-extrabold text-[#71956D] shadow-sm">{stats.total.toLocaleString()} PHOTOS IN YOUR LIBRARY</span></div>
            {memory ? <div className="relative isolate min-h-[390px] overflow-hidden rounded-[34px] border-[5px] border-white bg-[#DDE4DA] shadow-[0_18px_55px_rgba(47,58,49,.13)] sm:min-h-[510px]">
              <img src={convertFileSrc(memory.path)} alt="A photo from your collection" className="absolute inset-0 h-full w-full object-cover" />
              <div className="absolute inset-0 bg-gradient-to-t from-[#18231E]/80 via-[#18231E]/15 to-transparent"/>
              <div className="absolute inset-x-0 bottom-0 p-6 text-white sm:p-10"><div className="mb-3 inline-flex items-center gap-2 rounded-full border border-white/25 bg-white/15 px-3 py-1.5 text-[10px] font-extrabold tracking-wide backdrop-blur"><CalendarDays size={13}/>{memory.fallback ? "A LITTLE MEMORY FROM YOUR COLLECTION" : "ON THIS DAY"}</div><h2 className="max-w-2xl text-2xl font-black leading-tight tracking-[-.7px] sm:text-4xl">{memory.fallback ? "A favourite from your photo collection." : "A memory from " + memory.yearsAgo + " " + (memory.yearsAgo === 1 ? "year" : "years") + " ago today."}</h2><p className="mt-2 text-xs font-semibold text-white/75">{memory.fallback ? "We couldn't find an exact anniversary today, so here's a lovely photo from your library." : "A little moment worth remembering."}</p></div>
            </div> : <div className="flex min-h-[280px] items-center justify-center rounded-[30px] bg-white p-8 text-center text-sm font-semibold text-[#929B90]">Your library is here, but it doesn't yet contain readable photo dates or previews.</div>}
            <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1fr_auto]">
              <div className="rounded-2xl border border-white bg-white/85 p-4"><div className="text-[9px] font-black tracking-[1px] text-[#A1A9A0]">PHOTOS IN LIBRARY</div><div className="mt-1 text-2xl font-black tabular-nums text-[#48524A]">{stats.total.toLocaleString()}</div></div>
              <div className="rounded-2xl border border-white bg-white/85 p-4"><div className="text-[9px] font-black tracking-[1px] text-[#A1A9A0]">ORGANISED INTO CATEGORIES</div><div className="mt-1 text-2xl font-black tabular-nums text-[#48524A]">{stats.percent}%</div></div>
              <button type="button" disabled={busy} onClick={onOpenLibrary} className="inline-flex min-h-[82px] items-center justify-center gap-2 rounded-2xl bg-[#78A875] px-7 py-4 text-sm font-extrabold text-white shadow-lg transition hover:-translate-y-0.5 hover:bg-[#679765] disabled:opacity-60">Open Library <ArrowRight size={17}/></button>
            </div>
            <div className="mt-4 flex flex-col justify-center gap-2 sm:flex-row"><button type="button" disabled={busy} onClick={onImport} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-white bg-white px-5 py-3 text-xs font-extrabold text-[#6D9270]"><FolderOpen size={15}/> Import New Photos</button><button type="button" disabled={busy} onClick={onRescan} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-white bg-white px-5 py-3 text-xs font-extrabold text-[#858D95]"><RefreshCw size={15}/> Rescan Current Library</button></div>
          </section>
        )}
        <div className="mt-5 w-full max-w-3xl self-center"><button type="button" onClick={() => setGuideOpen((open) => !open)} aria-expanded={guideOpen} className="mx-auto flex items-center gap-2 rounded-full border border-white bg-white px-5 py-3 text-xs font-extrabold text-[#71866D] shadow-sm"><Sparkles size={15}/> {guideOpen ? "Hide the simple guide" : "New here? Show me how STOROGRAM works"}</button>{guideOpen && <div className="mt-4 rounded-[26px] border border-white bg-white/90 p-5 text-left shadow-soft"><h2 className="text-lg font-black text-[#424A43]">The really simple guide</h2><ol className="mt-4 list-decimal space-y-3 pl-5 text-xs font-semibold leading-5 text-[#929B90]"><li>Choose the folder where your photos live now. STOROGRAM leaves it alone.</li><li>Choose a different folder where STOROGRAM can save a safe copy.</li><li>STOROGRAM reads photo details locally and sorts the copies into your library.</li><li>Moving photos or sending duplicates to Trash always needs your confirmation.</li></ol></div>}</div>
        <footer className="mt-6 flex items-center justify-center gap-2 pb-1 text-center text-[10px] font-bold text-[#A7ABB2]"><ShieldCheck size={13} className="text-[#83AE7D]"/> Photos are copied and analysed locally. Source files are never changed.</footer>
      </div>
      {settingsOpen && <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#252B32]/35 p-4 backdrop-blur-sm"><div role="dialog" aria-modal="true" className="w-full max-w-md rounded-[28px] border border-white bg-[#FFFEFC] p-6 shadow-[0_24px_80px_rgba(20,30,40,.22)]"><div className="flex items-center justify-between"><div><h2 className="text-lg font-black text-[#343943]">STOROGRAM Settings</h2><p className="mt-1 text-xs font-semibold text-[#9299A1]">Choose where imported photo backups live.</p></div><button type="button" onClick={() => setSettingsOpen(false)} className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F4F5F2] text-[#858D95]"><X size={17}/></button></div><div className="mt-5 rounded-2xl bg-[#F5F7F3] p-4"><div className="text-[9px] font-black tracking-[1.2px] text-[#9AA398]">BACKUP DESTINATION</div><p className="mt-2 break-all text-xs font-bold leading-5 text-[#687267]">{backupDestination || "Not selected yet"}</p><button type="button" disabled={saving} onClick={chooseBackup} className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-xl bg-white px-4 py-2 text-xs font-extrabold text-[#6D9270] shadow-sm"><FolderOpen size={15}/> {backupDestination ? "Change Folder" : "Choose Folder"}</button></div>{settingsError && <p className="mt-3 text-xs font-bold text-[#B56E61]">{settingsError}</p>}<button type="button" onClick={() => setSettingsOpen(false)} className="mt-5 min-h-11 w-full rounded-xl bg-[#78A875] px-4 py-3 text-sm font-extrabold text-white">Done</button></div></div>}
    </main>
  );
}
