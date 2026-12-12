import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "GitGuard",
  description: "Security guard proxy between AI coding agents and GitHub",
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
