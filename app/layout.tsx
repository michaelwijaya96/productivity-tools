import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Work Log",
  description: "Log what you did with a one-line prompt and see it on a calendar.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
