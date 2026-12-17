import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SMC Market Analyzer | AI-Powered Smart Money Concepts Platform",
  description: "Institutional Order Flow, Market Structure, Liquidity Sweeps, FVGs, Order Blocks, and Probabilistic AI Scenario Intelligence",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className="h-full antialiased"
    >
      <body className="min-h-full flex flex-col bg-slate-50 text-slate-900">{children}</body>
    </html>
  );
}
