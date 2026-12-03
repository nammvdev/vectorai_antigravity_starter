import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "VectorAI — Raster to SVG Floor-Plan Workbench",
  description:
    "Human-in-the-loop technical drawing raster-to-SVG conversion workbench (MVP 1).",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
