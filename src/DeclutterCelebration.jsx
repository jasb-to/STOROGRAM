import { motion, useReducedMotion } from "framer-motion";
import { ArrowRight, Camera, Copy, Image, Sparkles } from "lucide-react";

function formatBytes(bytes) {
  if (!bytes) return "0 MB";
  const mb = bytes / (1024 * 1024);
  return mb >= 1024 ? (mb / 1024).toFixed(2) + " GB" : mb.toFixed(1) + " MB";
}

export default function DeclutterCelebration({ plan, totalPhotos, onOpenLibrary, onOrganizeBackup, organizing = false, organizeError = "", organizeProgress = null, onReplay }) {
  const reducedMotion = useReducedMotion();
  const records = plan?.photo_records ?? {};
  const duplicateBytes = Number(plan?.duplicate_stats?.identified_bytes ?? 0);
  const groups = Number(plan?.duplicate_stats?.groups_identified ?? plan?.duplicate_groups ?? 0);
  const photos = Number(totalPhotos ?? plan?.current_scan_total ?? plan?.total_found ?? plan?.total_processed ?? 0);
  const screenshots = Object.values(records).filter((record) => record?.is_screenshot).length;
  const pieces = Array.from({ length: 26 }, (_, i) => i);
  return <motion.div initial={reducedMotion ? false : { opacity: 0, y: 18, scale: .97 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ type: "spring", stiffness: 230, damping: 24 }} className="relative flex w-full max-w-3xl flex-col items-center overflow-hidden rounded-[34px] border border-white bg-white px-6 py-10 text-center shadow-soft sm:px-10 sm:py-12">
    {!reducedMotion && <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-44 overflow-hidden">{pieces.map((piece) => <motion.span key={piece} className="absolute top-0 h-2.5 w-1.5 rounded-sm" style={{ left: ((piece * 37) % 97) + "%", background: ["#8CBF83", "#E8C47A", "#D99B91", "#9EB9D4", "#B9A5CF"][piece % 5] }} initial={{ y: -16, rotate: 0, opacity: 0 }} animate={{ y: 150 + (piece % 5) * 17, rotate: 180 + piece * 23, opacity: [0, 1, 1, 0] }} transition={{ duration: 2.2 + (piece % 4) * .25, delay: (piece % 9) * .08, ease: "easeOut" }} />)}</div>}
    <div className="relative mb-5 flex h-20 w-20 items-center justify-center rounded-[28px] bg-[#F0F7EC] text-[#78A875]"><Sparkles size={37}/><span className="absolute -right-1 -top-1 text-[#E7B84D]">✦</span></div>
    <h2 className="text-3xl font-black tracking-[-1px] text-[#343943] sm:text-4xl">Beautifully done.</h2>
    <p className="mt-2 text-sm font-semibold text-[#969CA4]">Your memories are ready to explore.</p>
    <p className="mt-2 max-w-xl text-xs font-semibold leading-5 text-[#929B90]">Organise the safe copy into year folders, with separate folders for Unknown Date, Duplicates and Screenshots. Your original photo folder stays untouched.</p>
    <div className="mt-8 grid w-full grid-cols-1 gap-3 text-left sm:grid-cols-3">
      <div className="rounded-2xl bg-[#F6F8F4] p-4"><Camera size={18} className="text-[#78A875]"/><div className="mt-3 text-2xl font-black tabular-nums text-[#424A43]">{photos.toLocaleString()}</div><div className="mt-1 text-[10px] font-extrabold text-[#8D978C]">PHOTOS DISCOVERED</div></div>
      <div className="rounded-2xl bg-[#F7F5F1] p-4"><Copy size={18} className="text-[#B28D62]"/><div className="mt-3 text-2xl font-black tabular-nums text-[#424A43]">{groups.toLocaleString()}</div><div className="mt-1 text-[10px] font-extrabold text-[#8D978C]">DUPLICATE GROUPS FOUND</div><div className="mt-1 text-[10px] font-semibold text-[#A19A8D]">{formatBytes(duplicateBytes)} in extra copies identified — not reclaimed</div></div>
      <div className="rounded-2xl bg-[#F3F6F9] p-4"><Image size={18} className="text-[#829DB8]"/><div className="mt-3 text-2xl font-black tabular-nums text-[#424A43]">{screenshots.toLocaleString()}</div><div className="mt-1 text-[10px] font-extrabold text-[#8D978C]">SCREENSHOTS FOUND</div></div>
    </div>
    {onOrganizeBackup && <button type="button" disabled={organizing} onClick={onOrganizeBackup} className="mt-8 inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl bg-[#78A875] px-6 py-4 text-sm font-extrabold text-white shadow-[0_12px_24px_rgba(95,145,91,.2)] transition hover:-translate-y-0.5 hover:bg-[#679765] disabled:cursor-wait disabled:opacity-70">{organizing ? "Organising every photo…" : "Organise my backup"} <ArrowRight size={18}/></button>}
    {organizing && organizeProgress && <div className="mt-3 w-full rounded-2xl bg-[#F4F7F1] px-4 py-3 text-left"><div className="mb-2 flex justify-between text-[10px] font-extrabold text-[#789273]"><span>Organising your backup</span><span>{Number(organizeProgress.processed || 0).toLocaleString()} / {Number(organizeProgress.total || 0).toLocaleString()}</span></div><div className="h-2 overflow-hidden rounded-full bg-white"><div className="h-full rounded-full bg-[#78A875] transition-all" style={{ width: Math.max(0, Math.min(100, Number(organizeProgress.percent || 0))) + "%" }} /></div></div>}
    {organizeError && <p role="alert" className="mt-3 w-full whitespace-pre-wrap rounded-xl bg-[#FFF1ED] px-4 py-3 text-left text-xs font-bold leading-5 text-[#B56E61]">{organizeError}</p>}
    <button type="button" disabled={organizing} onClick={onOpenLibrary} className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-[#E7EAE5] bg-white px-6 py-3 text-xs font-extrabold text-[#7F8A7C] transition hover:bg-[#F8FAF6]">View Library <ArrowRight size={16}/></button>
    <button type="button" onClick={onReplay} className="mt-4 text-xs font-bold text-[#9AA0A8] transition hover:text-[#648F62]">Replay the sorting preview</button>
  </motion.div>;
}
