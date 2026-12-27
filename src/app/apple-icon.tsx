import { ImageResponse } from "next/og";
import { BRAND } from "@/ui/brand";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

/** Home-screen icon for iPhones. */
export default function Icon() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: BRAND.primary, color: BRAND.onPrimary, fontSize: 110, fontWeight: 700, fontFamily: "sans-serif" }}>
        S
      </div>
    ),
    size,
  );
}
