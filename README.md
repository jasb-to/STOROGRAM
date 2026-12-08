# STOROGRAM

A warm, privacy-first photo sorting experience built with React, Vite, Tailwind CSS, Framer Motion and Lucide React.

## Run locally

```bash
npm install
npm run dev
```

## Production build

```bash
npm run build
npm run preview
```

## Sorting Theater

The first screen is an animated demonstration using 24 Unsplash placeholder images and a deterministic mock sorting sequence. Photos animate from the unsorted pile into four trays, with live counts and a completion state.

The completion button dispatches a `storogram:open-library` browser event so the actual library view can be connected when that screen is implemented.

## Important privacy distinction

This is currently a frontend prototype, not the local photo-processing engine. It does not scan, move, classify, or delete files on the user's computer. The Unsplash placeholders and Google Fonts stylesheet make external network requests. Replace them with local thumbnails and a bundled font before presenting the demo as fully offline.