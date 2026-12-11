"use client";

export default function WorkspaceSwitcher({ current, options }: { current: string; options: { id: string; name: string }[] }) {
  if (options.length < 2) {
    return (
      <span className="muted" style={{ fontSize: 12, display: "flex", gap: 8 }}>
        <span>{options[0]?.name}</span>
        <a href="/onboarding?new=1">مساحة جديدة</a>
      </span>
    );
  }
  return (
    <label>
      <span className="sr">مساحة الشغل</span>
      <select
        className="input"
        style={{ minHeight: 30, padding: "2px 8px", fontSize: 12 }}
        value={current}
        onChange={async (e) => {
          if (e.target.value === "__new") {
            window.location.assign("/onboarding?new=1");
            return;
          }
          await fetch("/api/workspaces/switch", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ id: e.target.value }),
          });
          window.location.assign("/inbox");
        }}
      >
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
        <option value="__new">+ مساحة جديدة</option>
      </select>
    </label>
  );
}
