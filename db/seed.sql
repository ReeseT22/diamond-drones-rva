-- Sample data only. Re-running this file leaves existing prices and stock alone.
BEGIN;

INSERT INTO categories (name)
VALUES ('Skyline'), ('River & Nature'), ('Landmarks')
ON CONFLICT DO NOTHING;

INSERT INTO print_sizes (short_in, long_in)
VALUES (8, 12), (12, 18), (16, 24), (20, 30)
ON CONFLICT DO NOTHING;

INSERT INTO products (product_code, title, category_id)
SELECT seed.code, seed.title, c.category_id
FROM (VALUES
    ('golden-hour', 'Richmond at Golden Hour', 'Skyline'),
    ('james',       'Above the James',         'River & Nature'),
    ('after-dark',  'River City After Dark',   'Skyline'),
    ('crossing',    'Crossing the James',      'Landmarks'),
    ('autumn',      'Virginia in Autumn',      'River & Nature'),
    ('city',        'City from Above',         'Landmarks')
) AS seed(code, title, category)
JOIN categories c ON c.name = seed.category
ON CONFLICT DO NOTHING;

-- Four sizes per image. Counts are remaining units after the sample orders below.
INSERT INTO product_variants (sku, product_code, size_id, price_cents, stock)
SELECT code || '-' || short_in || 'x' || long_in, code, size_id,
       base_cents + extra_cents, inventory[slot]
FROM (VALUES
    ('golden-hour', 6500, ARRAY[8,6,4,2]),
    ('james',       6500, ARRAY[7,5,4,2]),
    ('after-dark',  7500, ARRAY[5,4,2,1]),
    ('crossing',    6500, ARRAY[5,4,3,2]),
    ('autumn',      6500, ARRAY[6,5,3,2]),
    ('city',        7500, ARRAY[5,3,2,0])
) AS prints(code, base_cents, inventory)
CROSS JOIN (VALUES
    (8,12,1,0), (12,18,2,2400), (16,24,3,6400), (20,30,4,11400)
) AS options(short_in, long_in, slot, extra_cents)
JOIN print_sizes USING (short_in, long_in)
ON CONFLICT DO NOTHING;

INSERT INTO customers (full_name, email)
VALUES ('Sam Rivera', 'sam@example.com'), ('Casey Lee', 'casey@example.com')
ON CONFLICT DO NOTHING;

-- Seed two example receipts only when there are no orders yet.
WITH inserted AS (
    INSERT INTO orders (customer_id, status, created_at)
    SELECT customer_id, 'demo', now() - interval '1 day'
    FROM customers
    WHERE email IN ('sam@example.com', 'casey@example.com')
      AND NOT EXISTS (SELECT 1 FROM orders)
    ORDER BY customer_id
    RETURNING order_id, customer_id
)
INSERT INTO order_items (order_id, sku, quantity, unit_price_cents)
SELECT i.order_id, v.sku, example.qty, v.price_cents
FROM inserted i
JOIN customers c USING (customer_id)
JOIN (VALUES
    ('sam@example.com',   'golden-hour-12x18', 1),
    ('casey@example.com', 'james-8x12',        2),
    ('casey@example.com', 'after-dark-8x12',   1)
) AS example(email, sku, qty) USING (email)
JOIN product_variants v USING (sku);

COMMIT;
