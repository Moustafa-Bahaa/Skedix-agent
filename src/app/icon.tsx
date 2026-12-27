import { ImageResponse } from "next/og";
import { BRAND } from "@/ui/brand";

export const size = { width: 512, height: 512 };
export const contentType = "image/png";

/** App icon: the Skedix mark on the brand green. */
export default function Icon() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: BRAND.primary, color: BRAND.onPrimary, fontSize: 300, fontWeight: 700, fontFamily: "sans-serif" }}>
        S
      </div>
    ),
    size,
  );
}
