import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'public/**/*', '*.html', '*.js', '*.ts', '*.mjs'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
