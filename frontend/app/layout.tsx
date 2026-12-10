import type { Metadata } from "next";
import Link from "next/link";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Providers } from "./providers";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "ViCo | Submissions",
  description: "Virtual coaching submissions",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <Providers>
          <nav aria-label="Main navigation" className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b px-4 py-4 text-sm sm:px-8">
            <Link href="/submissions" className="text-lg font-semibold">ViCo</Link>
            <Link href="/submissions" className="hover:underline">Submissions</Link>
            <Link href="/upload" className="hover:underline">Standalone upload</Link>
            <Link href="/admin" className="hover:underline">Users</Link>
            <Link href="/profile" className="hover:underline">Account</Link>
          </nav>
          {children}
        </Providers>
      </body>
    </html>
  );
}
