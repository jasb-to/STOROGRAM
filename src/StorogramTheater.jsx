import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from "framer-motion";
import { Images, Sparkles, ShieldCheck, FolderHeart, Users, Star, Trash2, ChevronRight, RotateCcw } from "lucide-react";

const TOTAL = 24;
const sources = [
  "photo-1470252649378-9c29740c9fa8","photo-1470770841072-f978cf4d019e","photo-1476514525535-07fb3b4ae5f1",
  "photo-1500530855697-b586d89ba3ee","photo-1511988617509-a57c8a288659","photo-1507525428034-b723cf961d3e",
  "photo-1464822759023-fed622ff2c3b","photo-1478720568477-152d9b164e26","photo-1490750967868-88aa4486c946",
  "photo-1500534623283-312aade485b7","photo-1518837695005-2083093ee35b","photo-1493246507139-91e8fad9978e",
  "photo-1472214103451-9374bd1c798e","photo-1501785888041-af3ef285b470","photo-1517841905240-472988babdf9",
  "photo-1511895426328-dc8714191300","photo-1519681393784-d120267933ba","photo-1490730141103-6cac27aaab94",
  "photo-1500530855697-b586d89ba3ee","photo-1518837695005-2083093ee35b","photo-1470770841072-f978cf4d019e",
  "photo-1470252649378-9c29740c9fa8","photo-1507525428034-b723cf961d3e","photo-1464822759023-fed622ff2c3b"
];
const destinations = ["year","people","best","year","cleanup","people","year","best","year","cleanup","people","year","best","year","people","cleanup","year","best","people","year","cleanup","best","year","people"];
const photos = sources.map((source, i) => ({
  id: i + 1,
  bucket: destinations[i],
  src: "https://images.unsplash.com/" + source + "?auto=format&fit=crop&w=420&q=78",
  tilt: ((i * 17) % 13) - 6,
  left: 6 + ((i * 29) % 84),
  top: 10 + ((i * 19) % 70)
}));
const definitions = [
  { id: "year", title: "2024", subtitle: "Your year in moments", Icon: FolderHeart, tone: "blue" },
  { id: "people", title: "People Found", subtitle: "Faces & familiar smiles", Icon: Users, tone: "green" },
  { id: "best", title: "Best Shots", subtitle: "The ones to treasure", Icon: Star, tone: "yellow" },
  { id: "cleanup", title: "Screenshots & Dupes", subtitle: "Neatly tucked away", Icon: Trash2, tone: "grey" }
];
const spring = { type: "spring", stiffness: 100, damping: 17, mass: 0.85 };

function Photo({ photo, compact = false, reducedMotion }) {
  return (
    <motion.div
      layoutId={"memory-" + photo.id}
      layout
      transition={reducedMotion ? { duration: 0 } : spring}
      className={compact
        ? "h-10 w-10 shrink-0 overflow-hidden rounded-lg border-2 border-white shadow-md sm:h-11 sm:w-11"
        : "absolute h-[76px] w-[94px] overflow-hidden rounded-xl border-[3px] border-white bg-white shadow-[0_8px_18px_rgba(40,48,60,.17)] sm:h-[92px] sm:w-[116px] md:h-[104px] md:w-[132px]"}
      style={!compact ? { left: photo.left + "%", top: photo.top + "%", rotate: photo.tilt } : undefined}
    >
      <img src={photo.src} alt="" draggable="false" className="h-full w-full select-none object-cover" />
    </motion.div>
  );
}

function Tray({ definition, items, active, reducedMotion }) {
  const Icon = definition.Icon;
  return (
    <motion.section
      animate={{
        scale: active && !reducedMotion ? 1.025 : 1,
        boxShadow: active
          ? "0 0 0 3px rgba(255,255,255,.95), 0 0 32px rgba(126,164,126,.35), 0 14px 30px rgba(40,50,60,.08)"
          : "0 12px 28px rgba(43,48,58,.07), inset 0 1px 0 rgba(255,255,255,.85)"
      }}
      transition={spring}
      className={"tray-" + definition.tone + " min-w-0 rounded-3xl border border-white/80 p-3 sm:p-4"}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="tray-icon flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl sm:h-10 sm:w-10"><Icon size={19} /></div>
          <div className="min-w-0">
            <h3 className="truncate text-xs font-extrabold text-[#353943] sm:text-sm">{definition.title}</h3>
            <p className="hidden truncate text-[10px] font-semibold text-[#858B95] sm:block">{definition.subtitle}</p>
          </div>
        </div>
        <motion.span key={items.length} initial={reducedMotion ? false : { y: -7, opacity: 0.3, scale: 0.8 }} animate={{ y: 0, opacity: 1, scale: 1 }} transition={{ type: "spring", stiffness: 220, damping: 14 }} className="text-xl font-black tabular-nums text-[#424852] sm:text-2xl">
          {items.length}
        </motion.span>
      </div>
      <div className="mt-3 flex min-h-12 items-center gap-1.5 overflow-hidden rounded-2xl border border-white/65 bg-white/40 p-1.5">
        <AnimatePresence initial={false}>
          {items.slice(-4).map((photo) => <Photo key={photo.id} photo={photo} compact reducedMotion={reducedMotion} />)}
        </AnimatePresence>
        <span className="ml-1 whitespace-nowrap text-[10px] font-bold text-[#858B95]">{items.length ? "Memories collected" : "Waiting for memories…"}</span>
      </div>
    </motion.section>
  );
}

export default function StorogramTheater() {
  const reducedMotion = useReducedMotion();
  const [sortedIds, setSortedIds] = useState([]);
  const [activeBucket, setActiveBucket] = useState(null);
  const [finished, setFinished] = useState(false);
  const [replay, setReplay] = useState(0);
  const sorted = useMemo(() => new Set(sortedIds), [sortedIds]);
  const unsorted = photos.filter((photo) => !sorted.has(photo.id));
  const progress = Math.round((sortedIds.length / TOTAL) * 100);
  const buckets = definitions.map((definition) => ({
    ...definition,
    items: photos.filter((photo) => photo.bucket === definition.id && sorted.has(photo.id))
  }));

  useEffect(() => {
    if (finished) return undefined;
    const timer = window.setInterval(() => {
      setSortedIds((current) => {
        if (current.length >= TOTAL) return current;
        const next = photos[current.length];
        setActiveBucket(next.bucket);
        return current.concat(next.id);
      });
    }, reducedMotion ? 180 : 500);
    return () => window.clearInterval(timer);
  }, [finished, replay, reducedMotion]);

  useEffect(() => {
    if (sortedIds.length !== TOTAL) return undefined;
    const timer = window.setTimeout(() => {
      setActiveBucket(null);
      setFinished(true);
    }, reducedMotion ? 0 : 850);
    return () => window.clearTimeout(timer);
  }, [sortedIds, reducedMotion]);

  function restart() {
    setFinished(false);
    setSortedIds([]);
    setActiveBucket(null);
    setReplay((value) => value + 1);
  }

  return (
    <main className="min-h-screen overflow-hidden bg-[#F5F5F7] px-4 pb-8 pt-5 font-nunito text-[#30333B] sm:px-7 sm:pt-8 lg:px-12">
      <div className="mx-auto flex min-h-[calc(100vh-52px)] w-full max-w-[1440px] flex-col">
        <header className="flex flex-col gap-5 border-b border-[#E8E9EC] pb-6 sm:flex-row sm:items-center sm:justify-between sm:pb-7">
          <div className="flex items-center gap-3">
            <div className="relative flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-[#78A875] shadow-soft">
              <Images size={24} />
              <Sparkles className="absolute -right-1 -top-1 text-[#E9B94F]" size={15} fill="#E9B94F" />
            </div>
            <div><div className="text-lg font-black tracking-[-.7px]">STOROGRAM</div><div className="text-[10px] font-extrabold tracking-[1.7px] text-[#A2A6AE]">YOUR MEMORIES, BEAUTIFULLY SORTED</div></div>
          </div>
          <div className="flex items-center gap-2 self-start rounded-full border border-[#E5E8E3] bg-white/75 px-3.5 py-2 text-[11px] font-extrabold text-[#6F9870] sm:self-auto"><ShieldCheck size={15} /> PRIVATE BY DESIGN</div>
        </header>

        <section className="mx-auto flex w-full max-w-4xl flex-1 flex-col pt-8 sm:pt-10">
          <div className="mb-7 text-center">
            <div className="mb-2 inline-flex items-center gap-2 rounded-full bg-white px-3.5 py-1.5 text-[10px] font-extrabold tracking-[1.2px] text-[#8A9290] shadow-sm">
              <span className="h-1.5 w-1.5 rounded-full bg-[#83B77D]" />{finished ? "ALL TIDIED UP" : "A LITTLE MAGIC IS HAPPENING"}
            </div>
            <h1 className="text-3xl font-black tracking-[-1.4px] text-[#30343C] sm:text-4xl md:text-[42px]">{finished ? "Your memories are organized." : "Sorting your memories…"}</h1>
            <p className="mt-2 text-sm font-semibold text-[#9A9FA8]">{finished ? "Every moment has found its place. Make yourself at home." : "Finding the right place for every little moment."}</p>
          </div>

          <div className="mx-auto mb-7 w-full max-w-xl">
            <div className="mb-2 flex items-center justify-between text-[11px] font-extrabold"><span className="text-[#858C95]">{sortedIds.length} of {TOTAL} photos sorted</span><span className="text-[#76A875] tabular-nums">{progress}%</span></div>
            <div className="h-3 overflow-hidden rounded-full border border-white bg-[#E8EAE9] p-[2px] shadow-inner">
              <motion.div className="h-full rounded-full bg-gradient-to-r from-[#A8CDA0] via-[#83B77D] to-[#6FA66D]" animate={{ width: progress + "%" }} transition={{ duration: reducedMotion ? 0 : 0.45, ease: "easeOut" }} />
            </div>
          </div>

          <LayoutGroup>
            <div className="relative mb-7 flex min-h-[260px] flex-1 items-center justify-center sm:min-h-[300px] md:min-h-[340px]">
              <AnimatePresence mode="wait">
                {!finished ? (
                  <motion.div key="pile" initial={reducedMotion ? false : { opacity: 0, scale: .96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: .94, y: -12 }} className="relative h-[250px] w-full max-w-[660px] overflow-hidden rounded-[32px] border border-white/90 bg-white/45 shadow-[inset_0_2px_20px_rgba(80,90,100,.035)] sm:h-[300px] md:h-[330px]">
                    <div className="absolute left-4 top-4 z-10 flex items-center gap-2 rounded-full border border-white bg-white/85 px-3 py-1.5 text-[10px] font-extrabold text-[#858B95] shadow-sm backdrop-blur"><Images size={13} className="text-[#80A97A]" /> UNSORTED PILE <span className="rounded-full bg-[#F0F2EF] px-2 py-0.5 text-[#69736A]">{unsorted.length}</span></div>
                    {unsorted.map((photo, index) => (
                      <motion.div key={photo.id} layoutId={"memory-" + photo.id} layout initial={reducedMotion ? false : { opacity: 0, scale: .65 }} animate={{ opacity: 1, scale: 1, rotate: photo.tilt }} exit={{ opacity: .95, scale: .76, rotate: 0, y: 100 }} transition={reducedMotion ? { duration: 0 } : spring} className="absolute h-[76px] w-[94px] overflow-hidden rounded-xl border-[3px] border-white bg-white shadow-[0_8px_18px_rgba(40,48,60,.17)] sm:h-[92px] sm:w-[116px] md:h-[104px] md:w-[132px]" style={{ left: photo.left + "%", top: photo.top + "%", zIndex: index + 1 }}>
                        <img src={photo.src} alt="" draggable="false" className="h-full w-full select-none object-cover" />
                      </motion.div>
                    ))}
                    <div className="pointer-events-none absolute bottom-4 left-0 right-0 flex justify-center"><span className="rounded-full bg-white/80 px-3 py-1.5 text-[10px] font-bold text-[#969CA4] shadow-sm backdrop-blur">{sortedIds.length ? "Finding each photo its perfect home" : "A whole year of memories awaits…"}</span></div>
                  </motion.div>
                ) : (
                  <motion.div key="complete" initial={reducedMotion ? false : { opacity: 0, scale: .9, y: 18 }} animate={{ opacity: 1, scale: 1, y: 0 }} transition={spring} className="flex w-full max-w-[660px] flex-col items-center rounded-[32px] border border-white bg-white px-6 py-10 text-center shadow-soft sm:px-10 sm:py-12">
                    <div className="relative mb-5 flex h-20 w-20 items-center justify-center rounded-[28px] bg-[#F0F7EC] text-[#78A875]"><FolderHeart size={38} /><Sparkles className="absolute right-0 top-0 text-[#E7B84D]" size={19} fill="#E7B84D" /></div>
                    <h2 className="text-2xl font-black tracking-[-.8px] sm:text-3xl">Your memories are organized.</h2>
                    <p className="mt-2 max-w-md text-sm font-semibold leading-6 text-[#969CA4]">24 little moments, all tucked into their happy places. Your library is ready when you are.</p>
                    <button type="button" onClick={() => window.dispatchEvent(new CustomEvent("storogram:open-library"))} className="mt-7 inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-[#78A875] px-6 py-3 text-sm font-extrabold text-white shadow-lg transition hover:-translate-y-0.5 hover:bg-[#679765] focus:outline-none focus:ring-4 focus:ring-[#78A875]/20">View Your Storogram Library <ChevronRight size={17} /></button>
                    <button type="button" onClick={restart} className="mt-4 inline-flex items-center gap-2 text-xs font-bold text-[#9AA0A8] transition hover:text-[#648F62]"><RotateCcw size={13} /> Replay the sorting demo</button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <div className="mb-3 flex items-center justify-between">
              <div><h2 className="text-sm font-black text-[#454A53]">Everything in its place</h2><p className="mt-0.5 text-[10px] font-semibold text-[#A1A6AE]">Watch your memories find their home</p></div>
              <span className="rounded-full bg-white px-3 py-1 text-[10px] font-extrabold text-[#8D949C] shadow-sm">{sortedIds.length} sorted</span>
            </div>
            <div className="grid grid-cols-2 gap-3 pb-2 lg:grid-cols-4">
              {buckets.map((bucket) => <Tray key={bucket.id} definition={bucket} items={bucket.items} active={activeBucket === bucket.id && !finished} reducedMotion={reducedMotion} />)}
            </div>
          </LayoutGroup>
        </section>

        <footer className="mt-5 flex items-center justify-center gap-2 pb-2 text-[10px] font-bold text-[#A7ABB2]"><ShieldCheck size={13} className="text-[#83AE7D]" /> Your photos stay yours. Sorting happens right here on your device.</footer>
      </div>
    </main>
  );
}
