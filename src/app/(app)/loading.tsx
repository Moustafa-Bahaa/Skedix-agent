import { getText } from "@/i18n/server";
import { common } from "@/i18n/text/common";
import { Card } from "@/ui/Card";
import { Page } from "@/ui/Page";
import { Skeleton } from "@/ui/State";

export default async function Loading() {
  const t = await getText(common);
  return (
    <Page>
      <Skeleton lines={2} label={t.loading} />
      <Card as="div">
        <Skeleton block={96} />
        <Skeleton lines={5} />
      </Card>
    </Page>
  );
}
