# Diamond Drones RVA · Print shop

A working PostgreSQL class project with a small Node.js and Express storefront.
The catalog uses six illustrations based on the earlier Richmond print-shop concept.
Prices, inventory, customer details and orders are fictional. Use sample data only.

## Run the demo

Install Node.js 22.12 or newer with npm. Node 24 was used for testing. Extract the whole folder.
Open a terminal in the directory containing `package.json`. In WSL, work inside your Linux home directory
so PostgreSQL can set its own file permissions. Use your normal account.

```sh
npm ci
npm run demo
```

Open [the storefront](http://127.0.0.1:3000/). The first command downloads the dependencies
including the PostgreSQL 17 binary for your platform. The second starts a local server on
port 55432, creates the `diamond_drones` database and loads the schema and examples on first use.
The web server listens on the loopback interface. This mode ignores payment credentials.
No separate DB installation, Docker, Stripe account or website access is required.

**Leave the demo running.** Open a second terminal in the same folder.

```sh
npm run db:report
npm test
git log --oneline
```

The report runs the SQL in [db/queries.sql](db/queries.sql). Tests use a fresh temporary
PostgreSQL cluster on port 55439 and remove it when finished. The archive includes the local
Git history on `main` and has no configured remote. Start future work with `git switch -c your-feature`.

Press **Ctrl+C** in the first terminal to stop the app and database. Orders and inventory
persist in the ignored `.local` directory. To start a fresh demo, stop it, rename that directory
to a backup outside the project, and run `npm run demo` again. Keep its connection file private.
To inspect the database in pgAdmin while the demo runs, use host `127.0.0.1`, port `55432`,
database `diamond_drones` and user `print_shop`. The generated password is between `print_shop:`
and `@127.0.0.1` in `.local/connection`.

If a port is busy, set `PORT` or `DEMO_PG_PORT` in your terminal before starting.
If npm omits the native database package, check that development and optional dependencies
are enabled, then run `npm ci --include=dev --include=optional`. The external setup below
also works with an existing PostgreSQL server.

## Present it in class

Open the [two-page ER diagram and checkout walkthrough](docs/Database-Guide.pdf).
Fresh data consists of 3 categories, 6 artworks, 4 sizes, 24 SKUs, 2 customers and 2 demo orders.
The opening order totals are $89 and $205.

1. Pick **Richmond at Golden Hour** in 12 × 18 in for $89 and add it to the bag.
2. Choose **Continue shopping**, add **Above the James** in 8 × 12 in, and increase its quantity to two.
3. Place the $219 demo order with the fictional email. Open **Order log** to see the receipt.
4. Run `npm run db:report`. Find the new order by its number. It has two lines and three units.
   The first print's stock went from 6 to 5, the second from 7 to 5. Restart the demo to show persistence.
5. Show [the checkout transaction](src/orders.js) and the failed-order test in [test/shop.test.js](test/shop.test.js).
   If another buyer takes a print during checkout, PostgreSQL rolls back the stock changes and order together.

## Database design

| File | What to look for |
| --- | --- |
| [db/schema.sql](db/schema.sql) | Seven tables, primary and foreign keys, checks, unique constraints, indexes and two views |
| [db/seed.sql](db/seed.sql) | Four size choices per artwork, stock by SKU and sample order lines |
| [db/queries.sql](db/queries.sql) | Joins, aggregation, HAVING, NOT EXISTS and a reversible insert, read, update and delete exercise |
| [src/database.js](src/database.js) | PostgreSQL connection pool and transaction helper |
| [src/app.js](src/app.js) | Express endpoints and the local report |
| [src/orders.js](src/orders.js) | Input checks, parameterized SQL, inventory and order status transitions |
| [src/stripe.js](src/stripe.js) | Optional Stripe test checkout and signed webhook verification |
| [public/](public/) | Static HTML, CSS, client JavaScript and local sample illustrations |

Each product belongs to one category. `product_variants` links products and print sizes.
A unique constraint on the pair prevents duplicate SKUs for the same product and size.
A customer can place many orders. The app trims and lowercases email addresses and reuses
an existing customer by email, retaining the first name supplied for that address.

`order_items` connects orders to variants. Its composite primary key permits one line per SKU per order.
Line prices are historical facts, so a later price change leaves earlier receipts intact.
The `catalog` view joins the active product data and displays unavailable sizes.
The `order_totals` view multiplies line prices by quantities to calculate totals.
The sales example filters to simulated orders. The CRUD exercise rolls back and can consume an identity number.

## API

| Method and path | Purpose |
| --- | --- |
| `GET /api/health` | Query the catalog to check database connectivity |
| `GET /api/products` | Return variants, current stock, prices in cents and checkout mode |
| `POST /api/orders` | Submit guest details and a list of SKUs with quantities |
| `GET /api/demo/orders` | View the 20 latest demo receipts without names or email addresses, only in local demo mode |
| `POST /api/stripe/webhook` | Accept signed events when Stripe test mode is configured |

Example request body for `POST /api/orders`

```json
{
  "name": "Demo Customer",
  "email": "demo@example.com",
  "items": [
    { "sku": "golden-hour-12x18", "quantity": 1 },
    { "sku": "james-8x12", "quantity": 2 }
  ],
  "expectedCents": 21900
}
```

The server gets prices from PostgreSQL. The optional expected total detects stale prices.
Successful requests return HTTP 201. Invalid inputs return 400 and inventory or price conflicts return 409.

## Optional existing PostgreSQL server

Create an empty database dedicated to the project and give its user permission to create tables and views.
Copy `.env.example` to `.env`, set `DATABASE_URL` and keep credentials out of Git.
Run `npm run db:setup` to apply both schema and sample data, then `npm start`.
Use `npm run db:report -- --external` to query this database. The plain report command
always targets the separate local demo. To install the schema only, run `db/schema.sql` in a SQL client.
Rerunning setup preserves existing variants and prices. Use migrations for later schema changes.

## Optional Stripe sandbox

With the existing database setup, run the [Stripe CLI](https://docs.stripe.com/stripe-cli)
in a separate terminal using a test account.

```sh
stripe listen --events checkout.session.completed,checkout.session.expired --forward-to http://127.0.0.1:3000/api/stripe/webhook
```

Set `STRIPE_SECRET_KEY` to a test key, `STRIPE_WEBHOOK_SECRET` to the listener's signing secret,
and `APP_ORIGIN` to the local web address in `.env`. Restart `npm start`. Use [Stripe test data](https://docs.stripe.com/testing).
Live keys are rejected. The app never collects card numbers.

Checkout creates a card-only test session and reserves stock in a pending order.
Only a signed, paid completion with matching USD amount marks the order paid.
The browser return page does not change payment status. Canceled sessions hold stock
until a signed expiration event releases it, normally after one hour. Keep the listener running.
Repeated events have no additional effect. Automated tests simulate the remote session call
and exercise signature verification with the Stripe SDK. No Stripe account was used for those tests.

## Future WordPress integration

The current project is a local class demo. It makes no changes to WordPress, DNS or SiteGround.
A future option is a [separate SiteGround Node.js project](https://www.siteground.com/kb/what-is-node-js-project/)
at `shop.diamonddronesrva.com` linked from the existing site's navigation. Match the approved
WordPress header, fonts and client photography first. The store links back to the main domain.
The host must route requests to `npm start` and provide the app port, bind address and database credentials.

Keep this build private. Before public sales, add real catalog and fulfillment rules, taxes and shipping,
access controls, rate limits, checkout retry protection, payment reconciliation and backups.
Use a clean source export for hosting so Git history, local database files and secrets stay private.
