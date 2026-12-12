import { ImageResponse } from "next/og";

export const size = { width: 512, height: 512 };
export const contentType = "image/png";

/** App icon: the Skedix mark on the brand green. */
export default function Icon() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: "#1f5f4a", color: "#f1f3ef", fontSize: 300, fontWeight: 700, fontFamily: "sans-serif" }}>
        S
      </div>
    ),
    size,
  );
}
