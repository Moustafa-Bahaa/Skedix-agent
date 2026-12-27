/**
 * The registered business behind Skedix, shown on the public pages. It must match Meta Business settings.
 * The values are set in the hosting environment, not here: this repository is public.
 * Written out in full so Next.js can read them while it builds the static pages.
 */
export const BUSINESS = {
  nameAr: process.env.BUSINESS_NAME_AR?.trim() || "Skedix",
  nameEn: process.env.BUSINESS_NAME_EN?.trim() || "Skedix",
  addressAr: process.env.BUSINESS_ADDRESS_AR?.trim() || "",
  phone: process.env.BUSINESS_PHONE?.trim() || "",
};

export function BusinessLine() {
  if (!BUSINESS.addressAr && !BUSINESS.phone) return null;
  return (
    <address style={{ fontStyle: "normal" }}>
      {BUSINESS.nameAr}
      {BUSINESS.addressAr && ` · ${BUSINESS.addressAr}`}
      {BUSINESS.phone && (
        <>
          {" · "}
          <a href={`tel:${BUSINESS.phone}`} dir="ltr">
            {BUSINESS.phone}
          </a>
        </>
      )}
    </address>
  );
}
