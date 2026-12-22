# React + Vite

## SalonSathi local startup

Run `nvm use` from the repository root in each terminal to select the version in `.nvmrc`.
Check for running services first with `curl -fsS http://localhost:5000/api/healthz/ready`
and `curl -fsS http://localhost:5173/ -o /dev/null`. Reuse healthy SalonSathi
processes. If a port is occupied, check its owner with `lsof -nP -iTCP:5173 -sTCP:LISTEN`
or the equivalent for port 5000. Keep Vite's lock in place.

When starting from a stopped state, use separate terminals at the repository root.

- **API** — `npm run dev --workspace=apps/server`. Use only an approved development
  database and Redis instance. Normal startup can create indexes and run cleanup
  and booking workers that update data. Check `/api/healthz/live` and
  `/api/healthz/ready` on port 5000.
- **Web** — `npm run dev --workspace=apps/web`. Open http://localhost:5173/.

If Nodemon reports a crash, check the first server error above that message.
After resolving it, enter `rs` in the existing Nodemon terminal to retry.
Use Ctrl+C in the owning terminal to stop either service. Nodemon can report
exit code 130 on Ctrl+C.

## SalonSathi API configuration

Set `VITE_API_BASE_URL` in the build process environment before running `npm run build --workspace=web` from the repository root. Every build requires an absolute HTTPS URL with the API path prefix used by the deployment, typically `/api`. The build reads this setting from the process environment and embeds the validated URL in browser assets. Supply a public URL free of credentials, query parameters, and fragments.

For local development, run `npm run dev --workspace=web`. With no override, the web app uses `http://localhost:5000/api`. A frontend opened at `http://localhost:5174` uses the isolated API at `http://localhost:5001/api`. Set `VITE_API_BASE_URL` to point the development frontend at a different API.

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and [`typescript-eslint`](https://typescript-eslint.io) in your project.
