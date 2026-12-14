-- PostgreSQL 17. Run this in a database dedicated to the class project.
BEGIN;

CREATE TABLE IF NOT EXISTS categories (
    category_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name        varchar(60) NOT NULL UNIQUE CHECK (btrim(name) <> '')
);

CREATE TABLE IF NOT EXISTS products (
    product_code varchar(40) PRIMARY KEY CHECK (product_code ~ '^[a-z0-9-]+$'),
    category_id  integer NOT NULL REFERENCES categories(category_id),
    title        varchar(120) NOT NULL CHECK (btrim(title) <> ''),
    active       boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS print_sizes (
    size_id   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    short_in  smallint NOT NULL CHECK (short_in > 0),
    long_in   smallint NOT NULL CHECK (long_in >= short_in),
    UNIQUE (short_in, long_in)
);

-- A SKU is one sellable combination of artwork and size.
CREATE TABLE IF NOT EXISTS product_variants (
    sku          varchar(60) PRIMARY KEY,
    product_code varchar(40) NOT NULL REFERENCES products(product_code),
    size_id      integer NOT NULL REFERENCES print_sizes(size_id),
    price_cents  integer NOT NULL CHECK (price_cents BETWEEN 1 AND 1000000),
    stock        integer NOT NULL DEFAULT 0 CHECK (stock >= 0),
    UNIQUE (product_code, size_id)
);

CREATE TABLE IF NOT EXISTS customers (
    customer_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    full_name   varchar(100) NOT NULL CHECK (btrim(full_name) <> ''),
    email       varchar(254) NOT NULL UNIQUE
                CHECK (email = lower(btrim(email)) AND position('@' in email) > 1)
);

CREATE TABLE IF NOT EXISTS orders (
    order_id          integer GENERATED ALWAYS AS IDENTITY (START WITH 1001) PRIMARY KEY,
    customer_id       integer NOT NULL REFERENCES customers(customer_id),
    created_at        timestamptz NOT NULL DEFAULT now(),
    status            text NOT NULL CHECK (status IN ('demo', 'pending', 'paid', 'expired')),
    stripe_session_id text UNIQUE,
    CHECK ((status = 'demo') = (stripe_session_id IS NULL))
);

-- Keep the price at checkout even after a catalog price changes.
CREATE TABLE IF NOT EXISTS order_items (
    order_id         integer NOT NULL REFERENCES orders(order_id),
    sku              varchar(60) NOT NULL REFERENCES product_variants(sku),
    quantity         integer NOT NULL CHECK (quantity BETWEEN 1 AND 10),
    unit_price_cents integer NOT NULL CHECK (unit_price_cents BETWEEN 1 AND 1000000),
    PRIMARY KEY (order_id, sku)
);

CREATE INDEX IF NOT EXISTS orders_by_customer ON orders(customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS items_by_sku ON order_items(sku);

-- One row per active print size. Show sold-out options too.
CREATE OR REPLACE VIEW catalog AS
SELECT p.product_code, p.title, c.name AS category,
       v.sku, s.short_in, s.long_in, v.price_cents, v.stock
FROM products p
JOIN categories c USING (category_id)
JOIN product_variants v USING (product_code)
JOIN print_sizes s USING (size_id)
WHERE p.active;

-- Totals are derived from the saved line prices. No tax or shipping in this demo.
CREATE OR REPLACE VIEW order_totals AS
SELECT o.order_id, o.customer_id, o.created_at, o.status,
       SUM(i.quantity) AS units, SUM(i.quantity * i.unit_price_cents) AS total_cents
FROM orders o
JOIN order_items i USING (order_id)
GROUP BY o.order_id;

COMMIT;
