import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ClaimWise — Insurance cover and claims",
  description:
    "Explore ClaimWise health, life, and motor protection. Manage verified purchases and claims in one portal.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
