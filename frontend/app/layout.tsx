import type { Metadata } from "next";
import { Archivo } from "next/font/google";

import { SiteNav } from "@/components/SiteNav";

import "./globals.css";
import { Providers } from "./providers";

const archivo = Archivo({
  variable: "--font-archivo",
  subsets: ["latin", "latin-ext", "vietnamese"],
  axes: ["wdth"],
});

export const metadata: Metadata = {
  title: "ViCo | Submissions",
  description: "Virtual coaching submissions",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${archivo.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <Providers>
          <SiteNav />
          {children}
        </Providers>
      </body>
    </html>
  );
}
