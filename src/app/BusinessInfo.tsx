import { BUSINESS } from "@/config/business";

/** The registered business in one line, or nothing while its details are not set. */
export function BusinessLine() {
  if (!BUSINESS.addressAr && !BUSINESS.phone) return null;
  return (
    <address style={{ fontStyle: "normal" }}>
      <span dir="ltr">{BUSINESS.nameEn}</span>
      {BUSINESS.nameAr !== BUSINESS.nameEn && ` (${BUSINESS.nameAr})`}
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
