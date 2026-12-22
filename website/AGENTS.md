# Website

Public React, Vite and Tailwind marketing site (`https://droid-office.web.app`), managed as an npm workspace under the root `package-lock.json` and separate from `src/client/`.

- Run from the repository root: `npm run dev:website`, `npm run build:website`, and `npm run deploy:website` (Firebase Hosting project `droid-office`; `firebase.json` runs typecheck and build before publishing `website/dist`). Root `npm run lint` and `npm run typecheck` cover this workspace.
- Preserve the supplied design and copy unless asked to change them.
- Author custom styles in `src/styles/` (imported by `src/index.css`) and export vector path data from `src/svg/`.
- `public/images/` holds real companion screenshots copied from `docs/assets/` and `android/docs/`, and `public/og.jpg` is the social card; replace them with new captures of the running apps rather than mockups.
