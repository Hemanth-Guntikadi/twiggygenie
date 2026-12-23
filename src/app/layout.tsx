import type { Metadata, Viewport } from "next";
import { Archivo } from "next/font/google";
import "./globals.css";

const archivo = Archivo({ subsets: ["latin"], variable: "--font-archivo" });
export const metadata: Metadata = { title: "Twiggy Genie", description: "Order food by chat or voice, or from any AI assistant over MCP." };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0c1527" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en" className={archivo.variable}><body className="font-sans antialiased">{children}</body></html>;
}
