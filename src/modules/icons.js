const svg = (paths, size = 18) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

export const icons = {
  folder: (s = 18) =>
    svg('<path d="M3 6a2 2 0 0 1 2-2h4.6a2 2 0 0 1 1.5.68L12.7 6.5H19a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6Z"/>', s),
  folderPlus: (s = 18) =>
    svg('<path d="M3 6a2 2 0 0 1 2-2h4.6a2 2 0 0 1 1.5.68L12.7 6.5H19a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6Z"/><path d="M12 10.5v5"/><path d="M9.5 13h5"/>', s),
  usb: (s = 18) =>
    svg('<rect x="6" y="7" width="12" height="12" rx="2"/><path d="M9 7V4h6v3"/><path d="M10 11h4"/><path d="M10 14h2"/>', s),
  hardDrive: (s = 18) =>
    svg('<path d="M4 14h16"/><path d="M5.45 5.11 2 14v5a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-5l-3.45-8.89A2 2 0 0 0 16.7 4H7.3a2 2 0 0 0-1.85 1.11Z"/><circle cx="7" cy="17.5" r=".75" fill="currentColor"/><circle cx="10.5" cy="17.5" r=".75" fill="currentColor"/>', s),
  arrowUp: (s = 18) =>
    svg('<path d="M12 19V5"/><path d="m5 12 7-7 7 7"/>', s),
  chevronRight: (s = 16) => svg('<path d="m9 18 6-6-6-6"/>', s),
  chevronLeft: (s = 22) => svg('<path d="m15 18-6-6 6-6"/>', s),
  chevronDown: (s = 16) => svg('<path d="m6 9 6 6 6-6"/>', s),
  settings: (s = 18) =>
    svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>', s),
  menu: (s = 20) =>
    svg('<path d="M4 6h16"/><path d="M4 12h16"/><path d="M4 18h16"/>', s),
  close: (s = 20) => svg('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>', s),
  play: (s = 20) => svg('<polygon points="7 4 20 12 7 20 7 4" fill="currentColor" stroke="none"/>', s),
  externalLink: (s = 15) =>
    svg('<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>', s),
  zoomIn: (s = 18) =>
    svg('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.35-4.35"/><path d="M11 8v6"/><path d="M8 11h6"/>', s),
  zoomOut: (s = 18) =>
    svg('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.35-4.35"/><path d="M8 11h6"/>', s),
  maximize: (s = 18) =>
    svg('<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>', s),
  refresh: (s = 17) =>
    svg('<path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/>', s),
  trash: (s = 16) =>
    svg('<path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/>', s),
  download: (s = 17) =>
    svg('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>', s),
  smartphone: (s = 18) =>
    svg('<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M12 18h.01"/>', s),
  rotateCw: (s = 18) =>
    svg('<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>', s),
  scrollVertical: (s = 18) =>
    svg('<rect x="5" y="3" width="14" height="7" rx="1.5"/><rect x="5" y="14" width="14" height="7" rx="1.5"/>', s),
  swipeHorizontal: (s = 18) =>
    svg('<rect x="6" y="4" width="12" height="16" rx="1.5"/><path d="m2 12 2-2m-2 2 2 2"/><path d="m22 12-2-2m2 2-2 2"/>', s),
  image: (s = 18) =>
    svg('<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>', s),
  film: (s = 18) =>
    svg('<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M7 4v16"/><path d="M17 4v16"/><path d="M2 8h5"/><path d="M2 12h20"/><path d="M2 16h5"/><path d="M17 8h5"/><path d="M17 16h5"/>', s),
  home: (s = 16) =>
    svg('<path d="m3 10 9-7 9 7v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V10Z"/><path d="M9 22V12h6v10"/>', s),
  check: (s = 16) => svg('<path d="M20 6 9 17l-5-5"/>', s),
  plus: (s = 16) => svg('<path d="M12 5v14"/><path d="M5 12h14"/>', s),
  info: (s = 17) =>
    svg('<circle cx="12" cy="12" r="9"/><path d="M12 16v-4"/><path d="M12 8h.01"/>', s),
};
