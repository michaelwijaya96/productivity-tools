"use client";

import dynamic from "next/dynamic";

// The planner depends on the viewer's local date/timezone ("today", month grid, due labels),
// which the server (UTC) can't know. Render it only in the browser to avoid hydration mismatches.
const Planner = dynamic(() => import("./Planner"), {
  ssr: false,
  loading: () => <div className="shell muted" style={{ padding: 40 }}>Loading…</div>,
});

export default Planner;
