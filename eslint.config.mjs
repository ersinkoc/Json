import { oxogConfig } from './eslint.base.mjs';

export default [
  ...oxogConfig(),
  {
    files: ['src/**/*.ts'],
    rules: {
      // The public plugin API is typed with `Function` (JsonKernel#register/get,
      // JsonKernelImpl#methods); narrowing it would break plugins and callers.
      '@typescript-eslint/no-unsafe-function-type': 'off',
    },
  },
];
