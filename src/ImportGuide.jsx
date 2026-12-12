import { useMemo, useState } from "react";
import { ArrowRight, CheckCircle2, FolderOpen, Monitor, Smartphone, ShieldCheck } from "lucide-react";

const workflows = {
  "Mac-iPhone": {
    title: "iPhone on Mac",
    intro: "Use Apple's built-in Image Capture app. Finder can show your iPhone, but it does not normally expose the DCIM folder as a regular browseable drive.",
    steps: [
      "Connect your iPhone to your Mac with a data-capable cable. Unlock it and tap Trust This Computer if asked.",
      "On your Mac, press Command + Space, search for Image Capture and open it.",
      "Select your iPhone in the Devices list. Choose the photos or videos you want to copy.",
      "At the bottom, choose a destination folder on your Mac, then click Download. Wait for the transfer to finish.",
      "In STOROGRAM, choose that downloaded folder as the source. STOROGRAM will make its own separate library copy."
    ],
    note: "Finder does not normally show iPhone photos as an ordinary USB drive. If Image Capture cannot see the phone, unlock it, reconnect with a data cable and approve Trust. If iCloud Photos is enabled with Optimize iPhone Storage, some originals may need to download to the iPhone first. DCIM may not include every app's saved images."
  },
  "Windows-iPhone": {
    title: "iPhone on Windows",
    intro: "Use Apple's Apple Devices app and the Windows Photos importer. Windows may also expose the DCIM folder in File Explorer after the phone is trusted.",
    steps: [
      "Install or open Apple Devices from the Microsoft Store if Windows needs Apple's device support.",
      "Connect your iPhone with a data-capable USB cable, unlock it and tap Trust This Computer.",
      "Open the Windows Photos app and choose Import → From a connected device (the wording can vary by Photos version).",
      "Select the items and import them into a folder on your PC. Wait for the copy to finish before disconnecting.",
      "In STOROGRAM, choose that copied folder. STOROGRAM will make its own separate library copy."
    ],
    note: "If Photos does not find the iPhone, check Apple Devices is installed, unlock the phone and approve Trust. Some Windows setups also show Apple iPhone → Internal Storage → DCIM in File Explorer; this is not guaranteed. iCloud-only items and photos stored inside other apps may need a separate export."
  },
  "Windows-Android": {
    title: "Android on Windows",
    intro: "Android usually appears in File Explorer after you allow USB file transfer on the phone.",
    steps: [
      "Connect your Android phone to your PC with a data-capable USB cable and unlock it.",
      "Swipe down on the phone, tap the USB notification and choose File Transfer / Android Auto (sometimes called MTP).",
      "Open File Explorer → This PC → your phone → Internal shared storage.",
      "Copy DCIM to a folder on your PC. Also copy Pictures, Movies or app folders if you want those items included.",
      "Wait for the copy to finish. In STOROGRAM, choose the copied folder so it can make its separate library copy."
    ],
    note: "If the phone does not appear, unlock it, reconnect and change USB mode from Charging only to File Transfer. Menu names vary by manufacturer. DCIM is not necessarily the whole photo library; include other folders you need."
  },
  "Mac-Android": {
    title: "Android on Mac",
    intro: "macOS Finder does not normally browse Android MTP storage directly. Use a compatible Android file-transfer app, then import the copied folder.",
    steps: [
      "Install and open an Android MTP transfer app for macOS, such as OpenMTP, from its official source.",
      "Connect your Android phone with a data-capable USB cable and unlock it.",
      "On the phone, open the USB notification and choose File Transfer (MTP).",
      "In the transfer app, copy DCIM to a folder on your Mac. Also copy Pictures or app folders if you want those photos included.",
      "Wait for the copy to finish. In STOROGRAM, choose the copied folder so it can make its separate library copy."
    ],
    note: "macOS Finder does not normally browse Android MTP storage by itself. MTP app compatibility varies; if it fails, try another data cable, reconnect with the phone unlocked or use the phone manufacturer's transfer instructions. DCIM may not contain images saved by every app."
  }
};

export default function ImportGuide({ onSelectFolder, busy = false }) {
  const [device, setDevice] = useState("iPhone");
  const [computer, setComputer] = useState("Mac");
  const workflow = useMemo(() => workflows[`${computer}-${device}`], [computer, device]);

  return (
    <section className="mt-4 rounded-[26px] border border-white bg-white/95 p-5 text-left shadow-soft sm:p-6">
      <div className="flex items-center gap-2">
        <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#F0F7EC] text-[#78A875]"><ShieldCheck size={20}/></div>
        <div><h2 className="text-lg font-black text-[#424A43]">The really simple guide</h2><p className="text-[11px] font-semibold text-[#929B90]">Your originals stay where they are. STOROGRAM works with a safe copy.</p></div>
      </div>

      <ol className="mt-5 space-y-3">
        {[
          "If your photos are on a phone, use the instructions below to copy them to your Mac or PC first. Then choose that folder. STOROGRAM leaves it alone.",
          "Choose a different folder where STOROGRAM can save a safe copy. Keep the source and backup folders separate.",
          "STOROGRAM reads photo details locally and sorts the backup copies into your library.",
          "Moving library copies or sending duplicate copies to your system Trash always needs your confirmation. Your phone originals and chosen source folder are not changed."
        ].map((step, index) => (
          <li key={step} className="flex items-start gap-3 text-xs font-bold leading-5 text-[#687267]">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#EEF5EA] text-[11px] font-black text-[#71966C]">{index + 1}</span>
            <span className="pt-0.5">{step}</span>
          </li>
        ))}
      </ol>

      <div className="my-5 border-t border-[#EEF0EB]"/>
      <div>
        <h3 className="text-sm font-black text-[#424A43]">Getting photos off your phone</h3>
        <p className="mt-1 text-xs font-semibold leading-5 text-[#929B90]">Choose your phone and computer for the right step-by-step instructions.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div>
            <div className="mb-2 text-[9px] font-black tracking-[1px] text-[#9AA398]">MY PHONE</div>
            <div className="flex gap-2">
              {["iPhone", "Android"].map((value) => <button key={value} type="button" onClick={() => setDevice(value)} aria-pressed={device === value} className={`flex min-h-10 flex-1 items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-extrabold transition ${device === value ? "bg-[#78A875] text-white shadow-sm" : "bg-[#F5F7F3] text-[#71806F] hover:bg-[#EDF3E9]"}`}><Smartphone size={15}/>{value}</button>)}
            </div>
          </div>
          <div>
            <div className="mb-2 text-[9px] font-black tracking-[1px] text-[#9AA398]">MY COMPUTER</div>
            <div className="flex gap-2">
              {["Mac", "Windows"].map((value) => <button key={value} type="button" onClick={() => setComputer(value)} aria-pressed={computer === value} className={`flex min-h-10 flex-1 items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-extrabold transition ${computer === value ? "bg-[#78A875] text-white shadow-sm" : "bg-[#F5F7F3] text-[#71806F] hover:bg-[#EDF3E9]"}`}><Monitor size={15}/>{value}</button>)}
            </div>
          </div>
        </div>

        <div className="mt-4 rounded-2xl border border-[#E7ECE4] bg-[#F8FAF6] p-4">
          <h4 className="text-sm font-black text-[#424A43]">{workflow.title}</h4>
          <p className="mt-1 text-xs font-semibold leading-5 text-[#7E897B]">{workflow.intro}</p>
          <ol className="mt-3 space-y-2.5">
            {workflow.steps.map((step, index) => <li key={step} className="flex items-start gap-2.5 text-xs font-semibold leading-5 text-[#687267]"><CheckCircle2 size={15} className="mt-0.5 shrink-0 text-[#83A97D]"/><span>{step}</span></li>)}
          </ol>
          <p className="mt-3 rounded-xl bg-white/80 p-3 text-[11px] font-semibold leading-5 text-[#8B9388]">{workflow.note}</p>
        </div>
      </div>

      <div className="mt-5 flex flex-col items-start justify-between gap-3 rounded-2xl bg-[#F3F7F0] p-4 sm:flex-row sm:items-center">
        <div><div className="text-xs font-black text-[#4D654B]">Ready to bring them into STOROGRAM?</div><p className="mt-1 text-[11px] font-semibold text-[#7E897B]">Choose the folder you copied or downloaded to this computer.</p></div>
        <button type="button" disabled={busy} onClick={onSelectFolder} className="inline-flex min-h-11 w-full shrink-0 items-center justify-center gap-2 rounded-xl bg-[#78A875] px-5 py-3 text-xs font-extrabold text-white shadow-sm transition hover:bg-[#679765] disabled:opacity-60 sm:w-auto"><FolderOpen size={15}/> Select Folder <ArrowRight size={15}/></button>
      </div>
    </section>
  );
}
