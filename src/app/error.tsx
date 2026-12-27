"use client";

import ErrorScreen from "./ErrorScreen";

/** Not even the menu could be made. */
export default function RootError({ error }: { error: Error & { digest?: string } }) {
  return (
    <main style={{ minHeight: "100dvh", display: "grid", placeItems: "center" }}>
      <ErrorScreen error={error} retry={() => window.location.reload()} />
    </main>
  );
}
