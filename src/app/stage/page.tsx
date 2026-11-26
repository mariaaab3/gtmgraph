"use client";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { WhyNowView } from "@/components/WhyNow";
import type { LayerId } from "@/components/whynowColors";
import { installStaticApi } from "@/lib/whynow/staticApi";

if (process.env.NEXT_PUBLIC_STATIC === "1") installStaticApi();

// Full-screen demo stage: /stage  (optional ?lead=pro_harborline&inspect=inv_quillstone&color=type&order=market,capital,world,people)
function Stage() {
  const q = useSearchParams();
  const order = q.get("order")?.split(",") as LayerId[] | undefined;
  return <WhyNowView fullscreen initial={{ lead: q.get("lead") ?? undefined, inspect: q.get("inspect") ?? undefined, color: (q.get("color") as "type" | "cluster") ?? undefined, order, event: q.get("event") ?? undefined, engine: q.get("engine") ?? undefined, q: q.get("q") ?? undefined, step: q.get("step") ? Number(q.get("step")) : undefined, stacked: q.get("stacked") === "1", groups: (q.get("groups")?.split(",").filter(Boolean) as never) ?? undefined }} />;
}
export default function Page() {
  return <Suspense><Stage /></Suspense>;
}
