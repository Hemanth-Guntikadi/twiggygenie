import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "Twiggy Genie", description: "Order food by chat or voice, or from any AI assistant over MCP." };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0c1527" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
