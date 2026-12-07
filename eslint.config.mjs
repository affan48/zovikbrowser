import eslint from 'typescript-eslint';
export default [
  { ignores: ['dist/**', 'dist-search/**', 'dist-electron/**', '.runtime/**', '.npm-cache/**', '.electron-cache/**'] },
  ...eslint.configs.recommended,
];

