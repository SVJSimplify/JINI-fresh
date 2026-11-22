const P: Record<string, string> = {
  home: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 5a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm0-7v3m0 16v3M1 12h3m16 0h3",
  agents: "M12 2 21 7v10l-9 5-9-5V7l9-5Zm0 6a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z",
  tasks: "M4 5h16M4 12h16M4 19h10M2 5h.01M2 12h.01M2 19h.01",
  visual: "M12 3v4m0 10v4M3 12h4m10 0h4M6 6l2.5 2.5m7 7L18 18M18 6l-2.5 2.5m-7 7L6 18M12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z",
  integrations: "M8 7h11m0 0-3-3m3 3-3 3M16 17H5m0 0 3-3m-3 3 3 3",
  extensions: "M4 4h7v7H4V4Zm9 0h7v7h-7V4ZM4 13h7v7H4v-7Zm12 0v7m-3.5-3.5h7",
  browser: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM3 12h18M12 3c2.5 2.5 3.5 5.5 3.5 9S14.5 18.5 12 21c-2.5-2.5-3.5-5.5-3.5-9S9.5 5.5 12 3Z",
  desktop: "M3 4h18v12H3V4Zm6 16h6m-3-4v4",
  devices: "M7 2h10v20H7V2Zm4 17h2",
  activity: "M2 12h4l3-8 4 16 3-8h6",
  settings: "M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7ZM12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M19 5l-2 2M7 17l-2 2",
  ext: "M12 3 21 12l-9 9-9-9 9-9Z"
};

export function Icon({ id }: { id: string }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={P[id] ?? P.ext} />
    </svg>
  );
}
