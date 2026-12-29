import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist", "node_modules"] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    rules: {
      "@typescript-eslint/consistent-type-imports": "error",
      // noUncheckedIndexedAccess is on, so indexing into arrays the code has
      // just bounds-checked needs `!`. Banning it would only add noise.
      "@typescript-eslint/no-non-null-assertion": "off",
      eqeqeq: ["error", "always"],
      "prefer-const": "error",
    },
  },
);
