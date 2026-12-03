import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// Fixed port: the Supabase Site URL and allowed origins point at http://localhost:5173.
// If 5173 is busy, Vite stops with an error instead of quietly moving to 5174 (which Supabase then rejects).
export default defineConfig({ plugins: [react()], server: { port: 5173, strictPort: true } });
