import type { Metadata } from "next";
import { Suspense } from "react";
import { Sidebar, SidebarSkeleton } from "@/components/sidebar";
import "./globals.css";

export const metadata: Metadata = {
  title: "Finance",
  description: "Local-first personal finance tracker",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full">
        <Suspense fallback={<SidebarSkeleton />}>
          <Sidebar />
        </Suspense>
        <main className="mx-auto w-full max-w-6xl flex-1 p-8">{children}</main>
      </body>
    </html>
  );
}
