export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { getStorePauseConfig } from "@/lib/store-pause";
import { StorePauseClient } from "@/components/shared/tienda-web/StorePauseClient";

export default async function TiendaWebPage() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (session.role !== "admin") redirect("/dashboard");

  const initialConfig = await getStorePauseConfig();

  return <StorePauseClient initialConfig={initialConfig} />;
}
