/** NativeWind v4 config built from the Arthashastra tokens (design/tokens.json). */
const tokens = require("./design/tokens.json");

// Light values are the default; dark values are CSS variables switched by the theme provider.
const variable = (name) => `rgb(var(--c-${name}) / <alpha-value>)`;
const colors = Object.fromEntries([...Object.keys(tokens.colors.light), ...Object.keys(tokens.colors.status)].map((k) => [k, variable(k)]));

const px = (v) => String(v).replace("px", "");
module.exports = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  presets: [require("nativewind/preset")],
  darkMode: "class",
  theme: {
    extend: {
      colors,
      spacing: Object.fromEntries(Object.entries(tokens.spacing).map(([k, v]) => [k, px(v) + "px"])),
      borderRadius: Object.fromEntries(Object.entries(tokens.rounded).map(([k, v]) => [k, px(v) + "px"])),
      fontFamily: {
        manrope: ["Manrope_700Bold"],
        "manrope-semibold": ["Manrope_600SemiBold"],
        sans: ["InstrumentSans_400Regular"],
        "sans-medium": ["InstrumentSans_500Medium"],
        "sans-semibold": ["InstrumentSans_600SemiBold"],
        mono: ["FragmentMono_400Regular"],
      },
    },
  },
};
