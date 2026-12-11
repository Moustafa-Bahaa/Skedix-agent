"use client";

import { useState } from "react";

export default function GenerateButton() {
  const [state, setState] = useState<"idle" | "busy" | "queued" | "error">("idle");
  return (
    <div className="row" style={{ marginBottom: 16 }}>
      <button
        disabled={state === "busy"}
        onClick={async () => {
          setState("busy");
          const res = await fetch("/api/reports", { method: "POST" });
          setState(res.ok ? "queued" : "error");
        }}
      >
        اعمل تقرير دلوقتي
      </button>
      {state === "queued" && <span className="muted">اتطلب. حدّث الصفحة بعد دقيقة.</span>}
      {state === "error" && <span className="badge bad">حصل خطأ</span>}
    </div>
  );
}
