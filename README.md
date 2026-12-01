# Hostel Bed Tracker

Visual-first hostel room, bed, and monthly payment tracker built for hostel wardens.

## Quick Start

1. Install dependencies:
   ```bash
   npm --prefix server install
   npm --prefix client install
   ```
2. Start the backend API (`http://localhost:4000`):
   ```bash
   npm run dev:server
   ```
   If local MongoDB is not running on port 27017, the server automatically starts an in-memory MongoDB instance for the session.
3. Start the frontend (`http://localhost:5173`):
   ```bash
   npm run dev:client
   ```
4. Default warden login: `warden` / `warden123` (or create additional warden accounts from the sign-in screen).

## Tests & Build

```bash
npm test
npm run build
```
