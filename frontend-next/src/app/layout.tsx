import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ClaimWise — Insurance Claims & Hospital Bill Assessment",
  description:
    "ClaimWise insurance claims operations and hospital bill assessment workspace.",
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
