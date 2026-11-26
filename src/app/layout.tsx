import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "AI GTM Engine",
  description: "Closed-loop go-to-market: ICP → discovery → knowledge graph → enrichment → HITL outreach → pipeline.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
