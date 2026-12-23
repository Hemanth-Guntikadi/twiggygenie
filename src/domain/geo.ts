import { config } from "@/lib/config";

export type LatLng = { lat: number; lng: number };

/** Default delivery points: a central address in each city the dataset covers. */
export const CITIES: Record<string, LatLng & { address: string; aliases: string[] }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946, address: "1 MG Road, Bengaluru 560001", aliases: ["bangalore", "blr", "bengalooru"] },
  Mumbai: { lat: 19.0596, lng: 72.8777, address: "1 Bandra Kurla Complex, Mumbai 400051", aliases: ["bombay", "bom"] },
  Delhi: { lat: 28.6139, lng: 77.209, address: "1 Janpath, New Delhi 110001", aliases: ["new delhi", "ncr", "dilli", "delhi ncr"] },
  Hyderabad: { lat: 17.385, lng: 78.4867, address: "1 Abids Road, Hyderabad 500001", aliases: ["hyd", "secunderabad"] },
  Chennai: { lat: 13.0827, lng: 80.2707, address: "1 Anna Salai, Chennai 600002", aliases: ["madras"] },
  Pune: { lat: 18.5204, lng: 73.8567, address: "1 FC Road, Pune 411004", aliases: ["poona"] },
};

export function normalizeCity(input: string): string | null {
  const s = input.trim().toLowerCase().replace(/\s+/g, " ");
  for (const [city, c] of Object.entries(CITIES)) if (city.toLowerCase() === s || c.aliases.includes(s)) return city;
  return null;
}

export function haversineKm(a: LatLng, b: LatLng): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** The one ETA function: slowest dish's prep time plus distance-based travel, in whole minutes. */
export function etaMinutes(prepMinutes: number, from: LatLng, to: LatLng): number {
  return Math.ceil(prepMinutes + (haversineKm(from, to) / config.travelSpeedKmph) * 60);
}
