const js = require('@eslint/js')

// Flat config. Electron main/preload code is CommonJS and runs in Node; the
// renderer is ES modules running in the browser. Both share the codebase's
// house style (4-space indent, single quotes, no semicolons).
const commonRules = {
    ...js.configs.recommended.rules,
    'no-unused-vars': [
        'warn',
        {
            argsIgnorePattern: '^_',
            caughtErrors: 'none'
        }
    ],
    'no-empty': ['error', { allowEmptyCatch: true }],
    'no-console': 'off',

    // The codebase deliberately rethrows fresh, user-facing errors from a
    // caught one (a timeout, a bad status) without attaching `cause`, and
    // carries a few non-breaking spaces in comments and strings. The SMTC
    // parser matches a byte-order mark inside a regex on purpose, so regex
    // literals are left alone too.
    'preserve-caught-error': 'off',
    'no-irregular-whitespace': [
        'error',
        {
            skipStrings: true,
            skipComments: true,
            skipRegExps: true
        }
    ]
}

const commonLanguageOptions = {
    ecmaVersion: 2023,
    sourceType: 'script'
}

module.exports = [
    {
        ignores: [
            'node_modules/**',
            'dist/**',
            'out/**',
            'build/**',
            'patches/**',
            '*.patch'
        ]
    },
    {
        files: ['electron/**/*.js', 'eslint.config.js'],
        languageOptions: {
            ...commonLanguageOptions,
            globals: {
                require: 'readonly',
                module: 'writable',
                process: 'readonly',
                console: 'readonly',
                __dirname: 'readonly',
                Buffer: 'readonly',
                setTimeout: 'readonly',
                clearTimeout: 'readonly',
                setInterval: 'readonly',
                clearInterval: 'readonly',
                fetch: 'readonly',
                AbortController: 'readonly',
                AbortSignal: 'readonly',
                URLSearchParams: 'readonly',
                URL: 'readonly'
            }
        },
        rules: commonRules
    },
    {
        files: ['renderer/js/**/*.js'],
        languageOptions: {
            ...commonLanguageOptions,
            sourceType: 'module',
            globals: {
                window: 'readonly',
                document: 'readonly',
                console: 'readonly',
                performance: 'readonly',
                requestAnimationFrame: 'readonly',
                cancelAnimationFrame: 'readonly',
                setTimeout: 'readonly',
                clearTimeout: 'readonly',
                Intl: 'readonly',
                WheelEvent: 'readonly',
                KeyboardEvent: 'readonly',
                Event: 'readonly',
                getComputedStyle: 'readonly',
                Image: 'readonly'
            }
        },
        rules: commonRules
    },
    {
        files: ['tests/**/*.js'],
        languageOptions: {
            ...commonLanguageOptions,
            sourceType: 'module'
        },
        rules: commonRules
    }
]
