import type { Config } from "tailwindcss";

const token = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;

const config: Config = {
  darkMode: ["class"],
  future: { hoverOnlyWhenSupported: true },
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/lib/calendar-day-scope.ts",
    "./src/lib/calendar-type-color.ts",
    "./src/lib/thread-frame.ts",
  ],
  theme: {
    extend: {
      colors: {
        "emerald-pearl": {
          "emerald-green": token("ep-green"),
          "deep-emerald": token("ep-deep"),
          "jade-mint": token("ep-mint"),
          "fresh-lime": token("ep-lime"),
          "pure-white": token("ep-white"),
          "pearl-white": token("ep-pearl"),
          "text-on-green": token("ep-white"),
          "text-on-white": token("ep-ink"),
          "secondary-text-on-white": token("ep-muted"),
          "alert-red": token("ep-red"),
          "readable": "var(--ep-readable)",
          "line": token("ep-line"),
          "sage": token("ep-sage"),
          "pine": token("ep-pine"),
          "fir": token("ep-fir"),
          "page": token("ep-page"),
          "on-green-sub": "var(--ep-on-green-sub)",
          "nav-inactive": "var(--ep-nav-inactive)",
        },
        background: "#FAFAFA",
        foreground: "#19191B",
        alert: "#A7202D",
        "ep-hero": token("ep-hero"),
        clay: {
          DEFAULT: "#4F7463",
          50: "#E8F1EC",
          100: "#D7EFE2",
          500: "#4F7463",
          600: "#426D57",
          700: "#335746",
        },
        court: {
          DEFAULT: "#4F7463",
          50: "#E8F1EC",
          500: "#4F7463",
          600: "#426D57",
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
      backgroundImage: {
        "ep-hero-dark": "var(--ep-hero-dark)",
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
