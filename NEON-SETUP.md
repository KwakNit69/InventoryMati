# Neon setup for the MATI copy

The browser continues to use Firebase Authentication for sign-in. Business records are served by the Netlify API and stored in Neon. Keep the Neon connection string and Firebase service-account JSON on the server; never add either secret to browser JavaScript or commit them.

## One-time setup

1. Create a Neon project and copy its PostgreSQL connection string.
2. In the Neon SQL Editor, run database/schema.sql.
3. For local development, create .env from .env.example and set NEON_DATABASE_URL and FIREBASE_PROJECT_ID. The .env file is ignored by Git.
4. Use Node.js 22.13 or newer and install dependencies with npm install.
5. Run npm run db:schema to create the app's storage table in Neon.
6. For the main-project comparison, set SOURCE_FIREBASE_PROJECT_ID=inventory-89f4d and create a Firebase service-account key in that same project. Keep its downloaded JSON outside this project folder, and set FIREBASE_SERVICE_ACCOUNT_PATH in .env to its full path. The migration checks that the key project matches SOURCE_FIREBASE_PROJECT_ID. Run npm run migrate:firestore to copy top-level collections and document IDs. This reads every source document and counts toward Firestore reads. It refuses to run if the Neon table already contains records; use --replace only when overwriting matching IDs is intentional. Delete or revoke this temporary key after migration.
7. Compare record counts and key totals between Firebase and Neon before switching the app.
8. Deploy this folder through Netlify. Add NEON_DATABASE_URL and FIREBASE_PROJECT_ID as protected Netlify environment variables, then redeploy.

This first migration supports the collection and document operations used by the current screens. Real-time Firestore listeners are represented by a 10-second refresh. Verify the login, POS sale, reservation completion, stock adjustment, and reports against a test Neon database before using production data.
