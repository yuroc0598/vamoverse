import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: ["class"],
  future: { hoverOnlyWhenSupported: true },
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/lib/calendar-day-scope.ts",
    "./src/lib/thread-frame.ts",
    "./src/lib/details-look.ts",
  ],
  theme: {
    extend: {
      colors: {
        "emerald-pearl": {
          "emerald-green": "#176B55",
          "deep-emerald": "#124B3D",
          "jade-mint": "#479B7A",
          "fresh-lime": "#B7D987",
          "pure-white": "#FFFFFF",
          "pearl-white": "#F6F4EC",
          "text-on-green": "#FFFFFF",
          "text-on-white": "#183B30",
          "secondary-text-on-white": "#71847A",
        },
        background: "#FAFAFA",
        foreground: "#19191B",
        alert: "#D52836",
        clay: {
          DEFAULT: "#9A3412",
          50: "#FFF1E8",
          100: "#FDE2D0",
          500: "#9A3412",
          600: "#7C2D12",
          700: "#6B2610",
        },
        court: {
          DEFAULT: "#9A3412",
          50: "#FFF1E8",
          500: "#9A3412",
          600: "#7C2D12",
        },
        ball: {
          DEFAULT: "#DFFF00",
          50: "#FDFFE5",
        },
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
      fontFamily: {
        sans: ["Inter", "Geist Sans", "system-ui", "sans-serif"],
      },
    },
  },
  plugins: [],
};
export default config;
