import { useMemo, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { FolderOpen, Images, Settings, ShieldCheck, Sparkles, ArrowRight, HardDrive, RefreshCw, X } from "lucide-react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";

function collectRecent(plan) {
  const buckets = plan?.buckets ?? {};
  const paths = [];
  const seen = new Set();
  const years = Object.entries(buckets.years ?? {}).sort(([a], [b]) => Number(b) - Number(a));
  years.forEach(([, items]) => [...(items ?? [])].reverse().forEach((path) => {
    if (!seen.has(path)) { seen.add(path); paths.push(path); }
  }));
  ["best_shots", "screenshots", "duplicates"].forEach((key) => (buckets[key] ?? []).forEach((path) => {
    if (!seen.has(path)) { seen.add(path); paths.push(path); }
  }));
  return paths.slice(0, 4);
}

export default function HomeScreen({ library, onOpenLibrary, onImport, onRescan, onSetBackupDestination, busy = false }) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [settingsError, setSettingsError] = useState("");
  const [saving, setSaving] = useState(false);
  const recent = useMemo(() => collectRecent(library), [library]);
  const count = Number(library?._library?.photo_count) || (() => {
    const paths = new Set();
    Object.values(library?.buckets?.years ?? {}).forEach((items) => (items ?? []).forEach((path) => paths.add(path)));
    ["best_shots", "duplicates", "screenshots"].forEach((key) => (library?.buckets?.[key] ?? []).forEach((path) => paths.add(path)));
    return paths.size;
  })();
  const hasLibrary = count > 0;
  const backupDestination = library?._settings?.backup_destination || "";

  const chooseBackup = async () => {
    setSettingsError("");
    try {
      const selected = await openDialog({ directory: true, multiple: false, title: "Choose your STOROGRAM backup folder" });
      if (!selected || Array.isArray(selected)) return;
      setSaving(true);
      await onSetBackupDestination(selected);
    } catch (error) {
      setSettingsError(String(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#F5F5F7] px-5 py-6 font-nunito text-[#30333B] sm:px-8 sm:py-8">
      <div className="mx-auto flex min-h-[calc(100vh-64px)] w-full max-w-6xl flex-col">
        <header className="flex items-center justify-between border-b border-[#E8E9EC] pb-6">
          <div className="flex items-center gap-3">
            <div className="relative flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-[#78A875] shadow-soft"><Images size={24}/><Sparkles className="absolute right-0 top-0 text-[#E9B94F]" size={14} fill="#E9B94F"/></div>
            <div><div className="text-lg font-black tracking-[-.7px]">STOROGRAM</div><div className="text-[10px] font-extrabold tracking-[1.7px] text-[#A2A6AE]">YOUR MEMORY LIBRARY</div></div>
          </div>
          <div className="flex items-center gap-2">
            <div className="hidden items-center gap-2 rounded-full border border-[#E5E8E3] bg-white/75 px-3.5 py-2 text-[10px] font-extrabold text-[#6F9870] sm:flex"><ShieldCheck size={14}/> PRIVATE & LOCAL</div>
            <button type="button" aria-label="Settings" onClick={() => setSettingsOpen(true)} className="flex h-10 w-10 items-center justify-center rounded-xl border border-white bg-white text-[#87918A] shadow-sm transition hover:text-[#648F62]"><Settings size={18}/></button>
          </div>
        </header>

        <section className="mx-auto flex w-full max-w-4xl flex-1 flex-col items-center justify-center py-10 text-center">
          <div className="mb-4 flex h-20 w-20 items-center justify-center rounded-[28px] bg-white text-[#78A875] shadow-soft"><FolderOpen size={37}/></div>
          <div className="mb-2 inline-flex items-center gap-2 rounded-full bg-white px-3.5 py-1.5 text-[10px] font-extrabold tracking-[1.2px] text-[#8A9290] shadow-sm"><span className="h-1.5 w-1.5 rounded-full bg-[#83B77D]"/>{hasLibrary ? "YOUR COLLECTION IS SAFE ON THIS COMPUTER" : "A LOVELY LITTLE HOME FOR YOUR PHOTOS"}</div>
          <h1 className="max-w-3xl text-3xl font-black tracking-[-1.5px] text-[#30343C] sm:text-5xl">{hasLibrary ? "Welcome back to your memories." : "Your memories, beautifully sorted."}</h1>
          <p className="mt-3 max-w-xl text-sm font-semibold leading-6 text-[#969CA4]">{hasLibrary ? "Library loaded: " + count.toLocaleString() + " " + (count === 1 ? "photo" : "photos") + ". Your collection is ready whenever you are." : "Bring your photos home. STOROGRAM makes a local backup, then organises your collection into a beautiful library."}</p>

          {hasLibrary ? (
            <div className="mt-8 w-full max-w-3xl rounded-[30px] border border-white bg-white/85 p-4 shadow-soft sm:p-6">
              <div className="mb-4 flex items-center justify-between px-1 text-left"><div><h2 className="text-sm font-black text-[#4A5159]">A few recent memories</h2><p className="mt-0.5 text-[10px] font-semibold text-[#A1A6AE]">A little glimpse of your collection</p></div><span className="rounded-full bg-[#F0F7EC] px-3 py-1 text-[10px] font-extrabold text-[#71956D]">{count.toLocaleString()} PHOTOS</span></div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {recent.map((path) => <div key={path} className="overflow-hidden rounded-2xl border border-[#F0F1EF] bg-[#F2F3F1]"><img src={convertFileSrc(path)} alt="" className="aspect-[4/5] w-full object-cover" /><div className="truncate px-2 py-2 text-left text-[9px] font-bold text-[#8D959B]">{path.split(/[\\/]/).pop()}</div></div>)}
                {!recent.length && <div className="col-span-2 flex aspect-[4/2] items-center justify-center rounded-2xl bg-[#F5F7F3] text-xs font-semibold text-[#A0A8A0] sm:col-span-4">Your library is ready for its first photos.</div>}
              </div>
              <div className="mt-5 flex flex-col gap-2 sm:flex-row">
                <button type="button" disabled={busy} onClick={onOpenLibrary} className="inline-flex min-h-14 flex-1 items-center justify-center gap-2 rounded-2xl bg-[#78A875] px-6 py-4 text-sm font-extrabold text-white shadow-[0_12px_24px_rgba(95,145,91,.2)] transition hover:-translate-y-0.5 hover:bg-[#679765] disabled:opacity-60">Open Library <ArrowRight size={17}/></button>
                <button type="button" disabled={busy} onClick={onImport} className="inline-flex min-h-14 flex-1 items-center justify-center gap-2 rounded-2xl border border-[#E8ECE5] bg-white px-5 py-4 text-sm font-extrabold text-[#6D9270] transition hover:bg-[#F7FAF5] disabled:opacity-60"><FolderOpen size={17}/> Import New Photos</button>
                <button type="button" disabled={busy} onClick={onRescan} className="inline-flex min-h-14 items-center justify-center gap-2 rounded-2xl border border-[#E8ECE5] bg-white px-5 py-4 text-sm font-extrabold text-[#858D95] transition hover:bg-[#F7F8F7] disabled:opacity-60"><RefreshCw size={16}/> <span className="sm:hidden">Rescan</span><span className="hidden sm:inline">Rescan Current Library</span></button>
              </div>
            </div>
          ) : (
            <div className="mt-8 w-full max-w-xl rounded-[30px] border border-white bg-white/85 px-6 py-9 shadow-soft sm:px-10">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-[24px] bg-[#F0F7EC] text-[#78A875]"><HardDrive size={31}/></div>
              <h2 className="mt-4 text-xl font-black text-[#3D424A]">Start your photo library</h2>
              <p className="mt-2 text-sm font-semibold leading-6 text-[#969CA4]">Choose the folder with your photos and a safe destination for your backup. Your originals will stay untouched.</p>
              <button type="button" disabled={busy} onClick={onImport} className="mt-7 inline-flex min-h-14 w-full max-w-sm items-center justify-center gap-3 rounded-2xl bg-[#78A875] px-7 py-4 text-base font-extrabold text-white shadow-[0_12px_24px_rgba(95,145,91,.25)] transition hover:-translate-y-0.5 hover:bg-[#679765] disabled:opacity-60"><FolderOpen size={20}/> Select Photo Folder <ArrowRight size={18}/></button>
            </div>
          )}
          {busy && <p className="mt-4 text-xs font-bold text-[#85A180]">Preparing your photo collection…</p>}
        </section>
          <div className="mt-6 w-full max-w-3xl">
            <button type="button" onClick={() => setGuideOpen((open) => !open)} aria-expanded={guideOpen} className="mx-auto flex items-center gap-2 rounded-full border border-white bg-white px-5 py-3 text-xs font-extrabold text-[#71866D] shadow-sm transition hover:bg-[#F7FAF5]"><Sparkles size={15}/> {guideOpen ? "Hide the simple guide" : "New here? Show me how STOROGRAM works"}</button>
            {guideOpen && <div className="mt-4 rounded-[26px] border border-white bg-white/90 p-5 text-left shadow-soft sm:p-7">
              <h2 className="text-lg font-black text-[#424A43]">STOROGRAM — the really simple guide</h2>
              <ol className="mt-4 space-y-4">
                <li className="flex gap-3"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F0F7EC] text-sm font-black text-[#78A875]">1</span><div><div className="text-sm font-extrabold text-[#4A514A]">Find your photos</div><p className="mt-1 text-xs font-semibold leading-5 text-[#929B90]">Choose the folder where your photos live now. This is the original folder — STOROGRAM leaves it alone.</p></div></li>
                <li className="flex gap-3"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F0F7EC] text-sm font-black text-[#78A875]">2</span><div><div className="text-sm font-extrabold text-[#4A514A]">Choose where to save a copy</div><p className="mt-1 text-xs font-semibold leading-5 text-[#929B90]">Pick a different folder, ideally on a drive with plenty of space. STOROGRAM copies the photos there first.</p></div></li>
                <li className="flex gap-3"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F0F7EC] text-sm font-black text-[#78A875]">3</span><div><div className="text-sm font-extrabold text-[#4A514A]">Let STOROGRAM do its thing</div><p className="mt-1 text-xs font-semibold leading-5 text-[#929B90]">It looks for photo dates, standout shots, screenshots and possible duplicates. You can watch the Sorting Theater while it works.</p></div></li>
                <li className="flex gap-3"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F0F7EC] text-sm font-black text-[#78A875]">4</span><div><div className="text-sm font-extrabold text-[#4A514A]">Explore your library</div><p className="mt-1 text-xs font-semibold leading-5 text-[#929B90]">Browse photos by year or category. Any file-moving or duplicate-trashing action is shown for review and needs your confirmation.</p></div></li>
              </ol>
              <p className="mt-5 rounded-xl bg-[#F5F7F3] p-3 text-[11px] font-bold leading-5 text-[#788174]">Tip: keep your original photo folder as it is. Your new backup copy is the one STOROGRAM uses.</p>
            </div>}
          </div>
        <footer className="flex items-center justify-center gap-2 pb-1 text-center text-[10px] font-bold text-[#A7ABB2]"><ShieldCheck size={13} className="text-[#83AE7D]"/> Photos are copied and analysed locally. Source files are never changed.</footer>
      </div>

      {settingsOpen && <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#252B32]/35 p-4 backdrop-blur-sm">
        <div role="dialog" aria-modal="true" className="w-full max-w-md rounded-[28px] border border-white bg-[#FFFEFC] p-6 shadow-[0_24px_80px_rgba(20,30,40,.22)]">
          <div className="flex items-center justify-between"><div><h2 className="text-lg font-black text-[#343943]">STOROGRAM Settings</h2><p className="mt-1 text-xs font-semibold text-[#9299A1]">Choose where your imported photo backups live.</p></div><button type="button" onClick={() => setSettingsOpen(false)} className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F4F5F2] text-[#858D95]"><X size={17}/></button></div>
          <div className="mt-5 rounded-2xl bg-[#F5F7F3] p-4"><div className="text-[9px] font-black tracking-[1.2px] text-[#9AA398]">BACKUP DESTINATION</div><p className="mt-2 break-all text-xs font-bold leading-5 text-[#687267]">{backupDestination || "Not selected yet"}</p><button type="button" disabled={saving} onClick={chooseBackup} className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-xl bg-white px-4 py-2 text-xs font-extrabold text-[#6D9270] shadow-sm disabled:opacity-50"><FolderOpen size={15}/> {backupDestination ? "Change Folder" : "Choose Folder"}</button></div>
          {settingsError && <p className="mt-3 text-xs font-bold text-[#B56E61]">{settingsError}</p>}
          <button type="button" onClick={() => setSettingsOpen(false)} className="mt-5 min-h-11 w-full rounded-xl bg-[#78A875] px-4 py-3 text-sm font-extrabold text-white">Done</button>
        </div>
      </div>}
    </main>
  );
}
