/**
 * The registered business behind Skedix, shown on the public pages. It must match Meta Business settings.
 * The values are set in the hosting environment, not here: this repository is public.
 * Written out in full so Next.js can read them while it builds the static pages.
 */
export const BUSINESS = {
  nameAr: process.env.BUSINESS_NAME_AR?.trim() || "Skedix",
  nameEn: (process.env.BUSINESS_LEGAL_NAME || process.env.BUSINESS_NAME_EN)?.trim() || "Skedix",
  addressAr: process.env.BUSINESS_ADDRESS_AR?.trim() || "",
  phone: process.env.BUSINESS_PHONE?.trim() || "",
};
