import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'node_modules'] },
  js.configs.recommended,
  ...tseslint.configs.recommended, // includes no-explicit-any as an error
  {
    files: ['src/core/**/*.{ts,tsx,js,jsx,mts,cts}'],
    rules: {
      // Core algorithms must be self-contained: only relative imports allowed.
      // Every way of pulling in a module is covered: import, re-export,
      // dynamic import() and require().
      'no-restricted-syntax': [
        'error',
        ...['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration'].map((node) => ({
          selector: `${node}[source.value=/^[^.]/]`,
          message: 'src/core must not import packages (no React/DOM/libraries). Use relative imports only.',
        })),
        { selector: 'ImportExpression', message: 'No dynamic import() in src/core.' },
        { selector: "CallExpression[callee.name='require']", message: 'No require() in src/core.' },
        { selector: 'JSXElement, JSXFragment', message: 'No JSX/React in src/core.' },
      ],
    },
  },
);
