import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { Sidebar, SidebarSkeleton } from "@/components/sidebar";
import { UndoToastProvider } from "@/components/undo-toast";
import "@fontsource-variable/archivo/wdth.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Finance",
  description: "Local-first personal finance tracker",
};

// Lets the phone's bottom bar sit above the home indicator (env(safe-area-inset-bottom)).
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col md:flex-row">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-lg focus:bg-white focus:px-3 focus:py-2 focus:shadow">
          Skip to content
        </a>
        <UndoToastProvider>
          <Suspense fallback={<SidebarSkeleton />}>
            <Sidebar />
          </Suspense>
          <main id="main" className="mx-auto min-w-0 w-full max-w-6xl flex-1 p-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:p-8">{children}</main>
        </UndoToastProvider>
      </body>
    </html>
  );
}
