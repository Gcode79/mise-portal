# sv

Everything you need to build a Svelte project, powered by [`sv`](https://github.com/sveltejs/cli).

## Creating a project

If you're seeing this, you've probably already done this step. Congrats!

```sh
# create a new project
npx sv create my-app
```

To recreate this project with the same configuration:

```sh
# recreate this project
npx sv@0.17.0 create --template minimal --types jsdoc --no-install mise
```

## Developing

Once you've created a project and installed dependencies with `npm install` (or `pnpm install` or `yarn`), start a development server:

```sh
npm run dev

# or start the server and open the app in a new browser tab
npm run dev -- --open
```

## Building

To create a production version of your app:

```sh
npm run build
```

You can preview the production build with `npm run preview`.

> To deploy your app, you may need to install an [adapter](https://svelte.dev/docs/kit/adapters) for your target environment.

## Local secret-scan hook

This repo carries a pre-commit hook (`.githooks/pre-commit`) that runs the pinned [gitleaks](https://github.com/gitleaks/gitleaks) **v8.30.1** — the same version CI verifies by checksum — against staged content, using the repo's `.gitleaks.toml`. It is an early catch for commits made in a local clone; the CI security job remains the enforcement of record (pushes that never pass through a local clone, such as Git Data API pushes, bypass local hooks by construction and are gated by CI alone).

One-time setup per clone:

```sh
# install gitleaks v8.30.1 (https://github.com/gitleaks/gitleaks/releases/tag/v8.30.1) on PATH, then:
git config core.hooksPath .githooks
```
