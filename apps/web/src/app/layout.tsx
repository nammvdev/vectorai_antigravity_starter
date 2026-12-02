import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "VectorAI — Technical Drawing to SVG Platform",
  description:
    "Human-in-the-loop technical drawing raster/vector conversion platform (MVP 0 Foundation).",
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
