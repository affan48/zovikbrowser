import eslint from 'typescript-eslint';
export default [
  { ignores: ['dist/**', 'dist-electron/**', '.runtime/**', '.npm-cache/**', '.electron-cache/**'] },
  ...eslint.configs.recommended,
];

